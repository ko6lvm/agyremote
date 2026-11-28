import { spawn } from "node:child_process";
import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import readline from "node:readline";
import path from "node:path";
import {
  applySessionUpdate,
  createTurnTranscript,
  serializeTranscript,
  sliceTranscriptPage,
} from "./event_normalizer.js";
import {
  DEFAULT_PAGE_LIMIT,
  ChatModelStore,
  computeEffectiveAcpTarget,
  isPresetModelId,
  normalizeModelState,
  parseModelSpec,
  readCliOrchestratorDefaults,
} from "./model_state.js";
import { cloneTranscriptForLive, readTranscriptPageFromDisk } from "./transcript_reader.js";
import { getBrainSessionDir } from "./workspace.js";

const DEFAULT_MAX_LOADED_SESSIONS = 2;
const DEFAULT_IDLE_SESSION_TTL_MS = 10 * 60 * 1000;
const IDLE_REAPER_INTERVAL_MS = 60 * 1000;
const STDERR_RING_LIMIT = 100;
const SHELL_META_RE = /[;&|`$<>()\n\r]/;

export function matchesAllowlist(toolCall, allowlist = [], cwd = "") {
  if (!toolCall || !Array.isArray(allowlist) || !allowlist.length) return false;
  const name = toolCall.name || "";
  const args = toolCall.args || toolCall.rawInput || {};
  const kind = toolCall.kind || "";

  for (const rawRule of allowlist) {
    if (typeof rawRule !== "string") continue;
    const m = /^([a-zA-Z0-9_]+)\((.+)\)$/.exec(rawRule.trim());
    if (!m) continue;
    const [, ruleTool, ruleArg] = m;

    if (ruleTool === "command" && (name === "run_command" || kind === "execute")) {
      const cmd = String(args.CommandLine || toolCall.title || "").trim();
      if (!cmd || SHELL_META_RE.test(cmd)) continue;
      if (cmd === ruleArg || cmd.startsWith(ruleArg + " ")) {
        return rawRule;
      }
    }

    if ((ruleTool === "read_file" || ruleTool === "edit_file") && name === ruleTool) {
      const targetPath = String(args.Path || toolCall.locations?.[0]?.path || "").trim();
      if (!targetPath) continue;
      const rel = cwd && path.resolve(targetPath).startsWith(path.resolve(cwd) + path.sep)
        ? path.resolve(targetPath).slice(path.resolve(cwd).length + 1)
        : targetPath;
      if (rel === ruleArg || rel.startsWith(ruleArg)) {
        return rawRule;
      }
    }
  }
  return false;
}

export class AcpBridge extends EventEmitter {
  constructor(
    getConfigFn,
    {
      spawnFn = spawn,
      geminiRoot,
      chatModelStore = null,
      maxLoadedSessions = DEFAULT_MAX_LOADED_SESSIONS,
      idleSessionTtlMs = DEFAULT_IDLE_SESSION_TTL_MS,
      reapIntervalMs = IDLE_REAPER_INTERVAL_MS,
    } = {},
  ) {
    super();
    this.getConfig = getConfigFn;
    this.spawnFn = spawnFn;
    this.geminiRoot = geminiRoot;
    this.chatModelStore = chatModelStore || new ChatModelStore();
    this.maxLoadedSessions = Math.max(1, Number(maxLoadedSessions) || DEFAULT_MAX_LOADED_SESSIONS);
    this.idleSessionTtlMs = Math.max(0, Number(idleSessionTtlMs) ?? DEFAULT_IDLE_SESSION_TTL_MS);
    this.proc = null;
    this.rl = null;
    this.nextId = 1;
    this.pendingRpc = new Map();
    this.loadedSessions = new Map();
    this.inFlightAttach = new Map();
    this.pendingPermissions = new Map();
    this.pendingQuestions = new Map();
    this.stderrRing = [];
    this._lastSessions = [];
    this.connected = false;
    this.starting = false;
    this.shuttingDown = false;
    this.agentInfo = null;
    this.agentCapabilities = null;
    this.lastError = null;
    this.reconnectAttempts = 0;
    this.reconnectTimer = null;
    this.startPromise = null;
    this.launchSpec = null;

    this.reapTimer =
      this.idleSessionTtlMs > 0
        ? setInterval(() => this._reapIdleSessions(), reapIntervalMs)
        : null;
    this.reapTimer?.unref?.();
  }

  _pushStderr(line) {
    if (!line) return;
    this.stderrRing.push(`[${new Date().toISOString()}] ${line}`);
    if (this.stderrRing.length > STDERR_RING_LIMIT) {
      this.stderrRing.shift();
    }
  }

  getStatus() {
    return {
      connected: this.connected,
      version: this.agentInfo?.version || null,
      name: this.agentInfo?.name || "Antigravity ACP Server",
      pid: this.proc?.pid || null,
      processPerSession: Boolean(this.launchSpec?.processPerSession ?? this.getConfig().processPerSession),
      sandbox: Boolean(this.launchSpec?.sandbox ?? this.getConfig().sandbox),
      lastError: this.lastError,
      stderrTail: this.stderrRing.slice(-15),
    };
  }

  async ensureStarted() {
    if (this.connected && this.proc && !this.proc.killed) {
      return this.getStatus();
    }
    if (this.startPromise) {
      return this.startPromise;
    }
    this.startPromise = this._startInternal();
    try {
      return await this.startPromise;
    } finally {
      this.startPromise = null;
    }
  }

  async restartIfNeeded(newConfig) {
    if (!this.launchSpec) return;
    const changed =
      this.launchSpec.agyBin !== newConfig.agyBin ||
      this.launchSpec.processPerSession !== newConfig.processPerSession ||
      this.launchSpec.sandbox !== newConfig.sandbox;
    if (changed) {
      await this.restart();
    }
  }

  async restart() {
    await this.shutdown({ keepAlive: true });
    this.shuttingDown = false;
    return this.ensureStarted();
  }

  async _startInternal() {
    const cfg = this.getConfig();
    const args = ["acp", "--stdio"];
    if (cfg.processPerSession) args.push("--process-per-session");
    if (cfg.sandbox) args.push("--sandbox");
    this.launchSpec = {
      agyBin: cfg.agyBin,
      processPerSession: Boolean(cfg.processPerSession),
      sandbox: Boolean(cfg.sandbox),
    };

    this.starting = true;
    this.lastError = null;
    const child = this.spawnFn(cfg.agyBin, args, {
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env },
    });
    this.proc = child;

    const errRl = readline.createInterface({ input: child.stderr });
    errRl.on("line", (line) => this._pushStderr(line));

    const outRl = readline.createInterface({ input: child.stdout });
    this.rl = outRl;
    outRl.on("line", (line) => this._handleStdoutLine(line));

    child.on("error", (err) => {
      this.lastError = err.message;
      this._pushStderr(`spawn error: ${err.message}`);
    });

    child.on("exit", (code, signal) => {
      const wasConnected = this.connected;
      this.connected = false;
      this.starting = false;
      this.proc = null;
      errRl.close();
      outRl.close();
      for (const [, p] of this.pendingRpc) {
        clearTimeout(p.timer);
        p.reject(new Error(`agy acp exited (code=${code}, signal=${signal})`));
      }
      this.pendingRpc.clear();
      this.loadedSessions.clear();
      this.inFlightAttach.clear();
      this.pendingPermissions.clear();
      this.pendingQuestions.clear();

      if (!this.shuttingDown) {
        this.lastError = `ACP exited (code=${code}, signal=${signal || "none"})`;
        this.emit("status", this.getStatus());
        if (wasConnected || this.reconnectAttempts < 5) {
          this._scheduleReconnect();
        }
      }
    });

    try {
      const initRes = await this._rpc(
        "initialize",
        {
          protocolVersion: 1,
          clientInfo: { name: "agyremote", version: "0.2.0" },
          clientCapabilities: {},
        },
        15_000,
      );
      this.agentInfo = initRes?.agentInfo || { name: "Antigravity ACP Server", version: "unknown" };
      this.agentCapabilities = initRes?.agentCapabilities || {};
      this.connected = true;
      this.starting = false;
      this.reconnectAttempts = 0;
      this.lastError = null;
      this.emit("status", this.getStatus());
      return this.getStatus();
    } catch (err) {
      this.lastError = err.message;
      this.starting = false;
      this.emit("status", this.getStatus());
      throw err;
    }
  }

  _scheduleReconnect() {
    if (this.reconnectTimer || this.shuttingDown) return;
    const delays = [1000, 2000, 3000, 5000, 5000];
    const delay = delays[Math.min(this.reconnectAttempts, delays.length - 1)];
    this.reconnectAttempts++;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.shuttingDown) {
        this.ensureStarted().catch(() => {});
      }
    }, delay);
    this.reconnectTimer.unref?.();
  }

  _writeRpc(obj) {
    if (!this.proc?.stdin || this.proc.stdin.destroyed) {
      throw new Error("ACP stdin unavailable");
    }
    this.proc.stdin.write(JSON.stringify(obj) + "\n");
  }

  _rpc(method, params, timeoutMs = 30_000) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingRpc.delete(id);
        reject(new Error(`ACP RPC timeout calling ${method}`));
      }, timeoutMs);
      timer.unref?.();
      this.pendingRpc.set(id, { resolve, reject, timer, method });
      try {
        this._writeRpc({ jsonrpc: "2.0", id, method, params });
      } catch (err) {
        clearTimeout(timer);
        this.pendingRpc.delete(id);
        reject(err);
      }
    });
  }

  _notify(method, params) {
    this._writeRpc({ jsonrpc: "2.0", method, params });
  }

  _handleStdoutLine(line) {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      this._pushStderr(`Malformed ACP stdout: ${trimmed.slice(0, 120)}`);
      return;
    }

    if (msg.id !== undefined && !msg.method) {
      const pending = this.pendingRpc.get(msg.id);
      if (!pending) return;
      this.pendingRpc.delete(msg.id);
      clearTimeout(pending.timer);
      if (msg.error) {
        const err = new Error(msg.error.message || `ACP error (${msg.error.code})`);
        err.rpcCode = msg.error.code;
        pending.reject(err);
      } else {
        pending.resolve(msg.result);
      }
      return;
    }

    if (msg.id !== undefined && typeof msg.method === "string") {
      this._handleServerRequest(msg);
      return;
    }

    if (msg.method === "session/update" && msg.params?.sessionId) {
      this._handleSessionUpdate(msg.params.sessionId, msg.params.update);
    }
  }

  _handleServerRequest(msg) {
    const { id, method, params } = msg;

    if (method === "session/request_permission") {
      const sessionId = params?.sessionId;
      const toolCall = params?.toolCall || {};
      const options = Array.isArray(params?.options) ? params.options : [];
      const cfg = this.getConfig();
      const session = this.loadedSessions.get(sessionId);

      const matchedRule = matchesAllowlist(toolCall, cfg.allowlist, session?.cwd || "");
      let planPhaseBlocked = false;
      if (matchedRule && session?.modelState && computeEffectiveAcpTarget(session.modelState).isTwoPhasePlan) {
        const tcName = toolCall.name || "";
        const tcKind = toolCall.kind || "";
        const mutating =
          tcName === "edit_file" ||
          tcName === "write_file" ||
          tcName === "run_command" ||
          tcKind === "edit" ||
          tcKind === "write" ||
          tcKind === "execute";
        if (mutating) {
          let insideBrain = false;
          if (tcName === "edit_file" || tcName === "write_file" || tcKind === "edit" || tcKind === "write") {
            const brainDir = getBrainSessionDir(sessionId, { geminiRoot: this.geminiRoot });
            const rawTarget = String(
              toolCall.args?.Path || toolCall.rawInput?.Path || toolCall.locations?.[0]?.path || "",
            ).trim();
            if (brainDir && rawTarget) {
              const resolvedTarget = path.resolve(session.cwd || ".", rawTarget);
              const resolvedBrain = path.resolve(brainDir);
              if (
                resolvedTarget === resolvedBrain ||
                resolvedTarget.startsWith(resolvedBrain + path.sep)
              ) {
                insideBrain = true;
              }
            }
          }
          if (!insideBrain) planPhaseBlocked = true;
        }
      }
      if (matchedRule && !planPhaseBlocked) {
        const allowOpt =
          options.find((o) => o.kind === "allow_once") ||
          options.find((o) => o.kind?.startsWith("allow"));
        if (allowOpt) {
          this._writeRpc({
            jsonrpc: "2.0",
            id,
            result: { outcome: { outcome: "selected", optionId: allowOpt.optionId } },
          });
          this.emit("session_event", {
            sessionId,
            type: "permission_auto_approved",
            rule: matchedRule,
            toolCallId: toolCall.toolCallId,
          });
          return;
        }
      }

      const requestId = crypto.randomUUID();
      const entry = {
        requestId,
        rpcId: id,
        sessionId,
        toolCall,
        options,
        createdAt: Date.now(),
      };
      this.pendingPermissions.set(requestId, entry);
      if (session) {
        session.pendingPermissions.set(requestId, entry);
      }
      this.emit("session_event", {
        sessionId,
        type: "permission_request",
        request: {
          requestId,
          sessionId,
          toolCallId: toolCall.toolCallId,
          title: toolCall.title || toolCall.name || "Permission requested",
          command: toolCall.args?.CommandLine || toolCall.rawInput?.CommandLine || toolCall.title || "",
          kind: toolCall.kind || "other",
          options,
        },
      });
      return;
    }

    this._pushStderr(
      `Unhandled ACP server request ${method} keys=${Object.keys(params || {}).join(",")}`,
    );
    if (Array.isArray(params?.questions) && params?.sessionId) {
      const qSession = this.loadedSessions.get(params.sessionId);
      if (qSession) qSession._hadPendingQuestionThisTurn = true;
      const requestId = crypto.randomUUID();
      this.pendingQuestions.set(requestId, {
        requestId,
        rpcId: id,
        sessionId: params.sessionId,
        questions: params.questions,
      });
      this.emit("session_event", {
        sessionId: params.sessionId,
        type: "question_request",
        request: { requestId, sessionId: params.sessionId, questions: params.questions },
      });
      return;
    }

    this._writeRpc({
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not supported: ${method}` },
    });
  }

  resolvePermission(requestId, { optionId, cancelled = false } = {}) {
    const entry = this.pendingPermissions.get(requestId);
    if (!entry) {
      const err = new Error("Permission request not found or already resolved");
      err.statusCode = 404;
      throw err;
    }
    this.pendingPermissions.delete(requestId);
    const session = this.loadedSessions.get(entry.sessionId);
    session?.pendingPermissions.delete(requestId);

    const outcome =
      cancelled || !optionId
        ? { outcome: "cancelled" }
        : { outcome: "selected", optionId };
    this._writeRpc({
      jsonrpc: "2.0",
      id: entry.rpcId,
      result: { outcome },
    });

    const chosenLabel =
      cancelled || !optionId
        ? "Denied"
        : entry.options.find((o) => o.optionId === optionId)?.name || optionId;
    this.emit("session_event", {
      sessionId: entry.sessionId,
      type: "permission_resolved",
      requestId,
      decision: chosenLabel,
    });
    return { ok: true, requestId, decision: chosenLabel };
  }

  resolveQuestion(requestId, { answers, cancelled = false } = {}) {
    const entry = this.pendingQuestions.get(requestId);
    if (!entry) {
      const err = new Error("Question request not found");
      err.statusCode = 404;
      throw err;
    }
    this.pendingQuestions.delete(requestId);
    if (cancelled) {
      this._writeRpc({
        jsonrpc: "2.0",
        id: entry.rpcId,
        error: { code: -32800, message: "Cancelled by user" },
      });
    } else {
      this._writeRpc({
        jsonrpc: "2.0",
        id: entry.rpcId,
        result: { answers },
      });
    }
    return { ok: true, requestId };
  }

  _handleSessionUpdate(sessionId, update) {
    const session = this.loadedSessions.get(sessionId);
    if (!session) return;
    session.lastActivityAt = Date.now();
    const outcome = applySessionUpdate(session.transcript, update, { cwd: session.cwd });

    if (session.replaying) return;

    const msgs = session.transcript.messages;
    const tailMessage = msgs.length ? msgs[msgs.length - 1] : null;
    this.emit("session_event", {
      sessionId,
      type: "session_update",
      updateKind: outcome.type,
      edited: Boolean(outcome.edited),
      tailMessage,
      messageCount: msgs.length,
      liveChecklist: session.transcript.liveChecklist,
      usage: session.transcript.usage,
      title: session.transcript.title,
      busy: session.busy,
      configOptions: outcome.type === "config" ? session.transcript.configOptions : undefined,
      availableCommands: outcome.type === "commands_list" ? session.transcript.availableCommands : undefined,
    });
  }

  _touchLru(sessionId) {
    const s = this.loadedSessions.get(sessionId);
    if (!s) return;
    s.lastActivityAt = Date.now();
    this.loadedSessions.delete(sessionId);
    this.loadedSessions.set(sessionId, s);
  }

  _evictSession(sid, session, reason) {
    this.loadedSessions.delete(sid);
    if (this.connected) {
      this._rpc("session/close", { sessionId: sid }, 5000).catch(() => {});
    }
    this.emit("session_event", {
      sessionId: sid,
      type: "session_detached",
      reason,
      cwd: session?.cwd || "",
    });
  }

  _reapIdleSessions(nowMs = Date.now()) {
    if (!this.idleSessionTtlMs) return;
    for (const [sid, session] of [...this.loadedSessions.entries()]) {
      if (!session.busy && nowMs - (session.lastActivityAt || 0) >= this.idleSessionTtlMs) {
        this._evictSession(sid, session, "idle_timeout");
      }
    }
  }

  async _evictIfNeeded() {
    while (this.loadedSessions.size >= this.maxLoadedSessions) {
      let evicted = false;
      for (const [sid, session] of this.loadedSessions) {
        if (!session.busy) {
          this._evictSession(sid, session, "lru_evicted");
          evicted = true;
          break;
        }
      }
      if (!evicted) break;
    }
  }

  _serializeSessionMeta(session) {
    const dc = session.transcript._diskCursor;
    return {
      sessionId: session.sessionId,
      cwd: session.cwd,
      title: session.transcript.title,
      configOptions: session.transcript.configOptions,
      models: session.transcript.models,
      modes: session.transcript.modes,
      tier: session.transcript.tier,
      availableCommands: session.transcript.availableCommands,
      usage: session.transcript.usage,
      liveChecklist: session.transcript.liveChecklist,
      totalMessages: session.transcript.messages.length,
      hasMore: Boolean(dc?.hasMore),
      nextBefore: dc?.nextBefore ?? 0,
      remainingTurns: dc?.remainingTurns ?? 0,
      totalTurns: dc?.totalTurns ?? null,
      busy: session.busy,
      acpAttached: true,
      modelState: session.modelState || null,
      awaitingProceed: Boolean(session.awaitingProceed),
      additionalDirectories: session.additionalDirectories || [],
      pendingPermissions: [...session.pendingPermissions.values()].map((p) => ({
        requestId: p.requestId,
        toolCallId: p.toolCall?.toolCallId,
        title: p.toolCall?.title || p.toolCall?.name || "Permission requested",
        command: p.toolCall?.args?.CommandLine || p.toolCall?.title || "",
        options: p.options,
      })),
    };
  }

  _serializeSessionPage(session, { limit = DEFAULT_PAGE_LIMIT, before = null } = {}) {
    const page = sliceTranscriptPage(session.transcript, { limit, before });
    const dc = session.transcript._diskCursor;
    const hasMore = page.hasMore || Boolean(dc?.hasMore);
    const nextBefore = page.startIndex > 0 ? page.startIndex : (dc?.nextBefore ?? 0);
    return {
      ...this._serializeSessionMeta(session),
      ...page,
      hasMore,
      nextBefore,
      remainingTurns: dc?.remainingTurns ?? 0,
    };
  }

  async _setConfigOptionInternal(session, configId, value) {
    const res = await this._rpc(
      "session/set_config_option",
      { sessionId: session.sessionId, configId, value },
      15_000,
    );
    if (Array.isArray(res?.configOptions)) {
      session.transcript.configOptions = res.configOptions;
    }
    return res;
  }

  async _applyEffectiveModelState(session, modelState, { skipIfBusy = false } = {}) {
    if (!session || !modelState || (skipIfBusy && session.busy)) return;
    session.modelState = modelState;
    const target = computeEffectiveAcpTarget(modelState);
    const getVal = (id) =>
      session.transcript.configOptions?.find((o) => o.id === id)?.currentValue;

    if (target.model && getVal("model") !== target.model) {
      await this._setConfigOptionInternal(session, "model", target.model).catch(() => {});
    }

    const thoughtOpt = session.transcript.configOptions?.find((o) => o.id === "thought_level");
    if (thoughtOpt && target.effort && Array.isArray(thoughtOpt.options) && thoughtOpt.options.length) {
      const validVals = thoughtOpt.options.map((o) => o.value);
      let chosenEffort = validVals.includes(target.effort) ? target.effort : null;
      if (!chosenEffort && target.effort === "xhigh" && validVals.includes("high")) {
        chosenEffort = "high";
      }
      if (!chosenEffort) {
        chosenEffort = validVals.includes("high") ? "high" : validVals[0];
      }
      if (chosenEffort && chosenEffort !== thoughtOpt.currentValue) {
        await this._setConfigOptionInternal(session, "thought_level", chosenEffort).catch(() => {});
      }
    }

    if (target.mode && getVal("mode") !== target.mode) {
      await this._setConfigOptionInternal(session, "mode", target.mode).catch(() => {});
    }
  }

  async _resolveSessionCwdAndTitle(sessionId, explicitCwd) {
    let resolvedCwd = explicitCwd;
    let listTitle = "Conversation";
    if (!resolvedCwd) {
      const list = await this.listSessions();
      const match = list.find((s) => s.sessionId === sessionId);
      if (match) {
        resolvedCwd = match.cwd;
        listTitle = match.title || listTitle;
      } else {
        resolvedCwd = this.getConfig().defaultCwd;
      }
    }
    return { resolvedCwd, listTitle };
  }

  async listSessions() {
    await this.ensureStarted();
    const timeoutMs = this._lastSessions.length ? 5_000 : 12_000;
    try {
      const res = await this._rpc("session/list", {}, timeoutMs);
      const sessions = Array.isArray(res?.sessions) ? res.sessions : [];
      const sorted = sessions
        .slice()
        .sort((a, b) => Date.parse(b.updatedAt || 0) - Date.parse(a.updatedAt || 0));
      this._lastSessions = sorted;
      return sorted;
    } catch (err) {
      if (this._lastSessions.length) {
        return this._lastSessions;
      }
      throw err;
    }
  }

  async createSession({ cwd, additionalDirectories = [], model, effort, mode, modelState } = {}) {
    await this.ensureStarted();
    const cfg = this.getConfig();
    const targetCwd = cwd || cfg.defaultCwd;
    await this._evictIfNeeded();

    const params = {
      cwd: targetCwd,
      mcpServers: [],
    };
    if (Array.isArray(additionalDirectories) && additionalDirectories.length) {
      params.additionalDirectories = additionalDirectories;
    }

    const res = await this._rpc("session/new", params, 20_000);
    const sessionId = res.sessionId;
    const transcript = createTurnTranscript({ sessionId, cwd: targetCwd, title: "New conversation" });
    transcript.configOptions = res.configOptions || [];
    transcript.models = res.models || null;
    transcript.modes = res.modes || null;
    transcript.tier = res._meta?.antigravity?.tier || null;

    const session = {
      sessionId,
      cwd: targetCwd,
      transcript,
      busy: false,
      replaying: false,
      awaitingProceed: false,
      _hadPendingQuestionThisTurn: false,
      modelState: null,
      lastActivityAt: Date.now(),
      additionalDirectories: [...additionalDirectories],
      pendingPermissions: new Map(),
    };
    this.loadedSessions.set(sessionId, session);

    const cliOrch = readCliOrchestratorDefaults({ geminiRoot: this.geminiRoot });
    let initialRaw;
    if (modelState && typeof modelState === "object") {
      initialRaw = modelState;
    } else {
      const desiredModel = model || cfg.defaultModel;
      const desiredEffort = effort !== undefined ? effort : cfg.defaultEffort;
      const desiredMode = mode || cfg.defaultMode;
      initialRaw = {
        kind:
          desiredModel === "orchestrator"
            ? "orchestrator"
            : isPresetModelId(desiredModel)
              ? "preset"
              : "single",
        model: desiredModel,
        effort: desiredEffort,
        userMode: desiredMode,
        orchestrator:
          desiredModel === "orchestrator"
            ? { ...(cfg.defaultOrchestrator || cliOrch), phase: "plan" }
            : null,
      };
    }

    const savedState = this.chatModelStore.set(sessionId, initialRaw, {
      defaultCfg: cfg,
      geminiRoot: this.geminiRoot,
    });
    await this._applyEffectiveModelState(session, savedState);

    return this._serializeSessionPage(session, { limit: DEFAULT_PAGE_LIMIT });
  }

  async resumeSession({ sessionId, cwd } = {}) {
    await this.ensureStarted();
    const existing = this.loadedSessions.get(sessionId);
    if (existing) {
      this._touchLru(sessionId);
      return this._serializeSessionMeta(existing);
    }

    if (this.inFlightAttach.has(sessionId)) {
      await this.inFlightAttach.get(sessionId);
      const after = this.loadedSessions.get(sessionId);
      if (after) return this._serializeSessionMeta(after);
    }

    const p = (async () => {
      const { resolvedCwd, listTitle } = await this._resolveSessionCwdAndTitle(sessionId, cwd);
      await this._evictIfNeeded();

      const diskPage = readTranscriptPageFromDisk(sessionId, {
        cwd: resolvedCwd,
        title: listTitle,
        limit: DEFAULT_PAGE_LIMIT,
        geminiRoot: this.geminiRoot,
      });
      const transcript = createTurnTranscript({
        sessionId,
        cwd: resolvedCwd,
        title: diskPage?.title || listTitle,
      });
      if (diskPage) {
        transcript.messages = diskPage.messages.map((m) => ({
          ...m,
          attachments: m.attachments ? [...m.attachments] : undefined,
          chips: m.chips ? [...m.chips] : undefined,
          blocks: m.blocks ? [...m.blocks] : undefined,
        }));
        transcript.liveChecklist = diskPage.liveChecklist
          ? structuredClone(diskPage.liveChecklist)
          : null;
        transcript.usage = diskPage.usage ? { ...diskPage.usage } : null;
        transcript._diskCursor = {
          nextBefore: diskPage.nextBefore,
          hasMore: Boolean(diskPage.hasMore),
          remainingTurns: diskPage.remainingTurns || 0,
          totalTurns: diskPage.totalTurns || 0,
        };
      }
      void cloneTranscriptForLive;

      const session = {
        sessionId,
        cwd: resolvedCwd,
        transcript,
        busy: false,
        replaying: false,
        awaitingProceed: false,
        _hadPendingQuestionThisTurn: false,
        modelState: null,
        lastActivityAt: Date.now(),
        additionalDirectories: [],
        pendingPermissions: new Map(),
      };
      this.loadedSessions.set(sessionId, session);

      try {
        const res = await this._rpc(
          "session/resume",
          { sessionId, cwd: resolvedCwd, mcpServers: [] },
          20_000,
        );
        transcript.configOptions = res.configOptions || [];
        transcript.models = res.models || null;
        transcript.modes = res.modes || null;
        transcript.tier = res._meta?.antigravity?.tier || null;
        const recalled = this.chatModelStore.resolve(sessionId, diskPage?.modelHints || null, {
          defaultCfg: this.getConfig(),
          geminiRoot: this.geminiRoot,
        });
        await this._applyEffectiveModelState(session, recalled, { skipIfBusy: true });
        await new Promise((r) => setTimeout(r, 100));
        return this._serializeSessionMeta(session);
      } catch (err) {
        this.loadedSessions.delete(sessionId);
        throw err;
      }
    })();

    this.inFlightAttach.set(sessionId, p);
    try {
      return await p;
    } finally {
      this.inFlightAttach.delete(sessionId);
    }
  }

  async loadSession({ sessionId, cwd, force = false, limit = DEFAULT_PAGE_LIMIT } = {}) {
    await this.ensureStarted();
    const existing = this.loadedSessions.get(sessionId);
    if (existing && !force) {
      this._touchLru(sessionId);
      return this._serializeSessionPage(existing, { limit });
    }

    if (this.inFlightAttach.has(sessionId) && !force) {
      await this.inFlightAttach.get(sessionId);
      const after = this.loadedSessions.get(sessionId);
      if (after) return this._serializeSessionPage(after, { limit });
    }

    const p = (async () => {
      const { resolvedCwd, listTitle } = await this._resolveSessionCwdAndTitle(sessionId, cwd);
      await this._evictIfNeeded();
      const diskHintPage = readTranscriptPageFromDisk(sessionId, {
        cwd: resolvedCwd,
        title: listTitle,
        limit: 1,
        geminiRoot: this.geminiRoot,
      });
      const transcript = createTurnTranscript({ sessionId, cwd: resolvedCwd, title: listTitle });
      const session = {
        sessionId,
        cwd: resolvedCwd,
        transcript,
        busy: false,
        replaying: true,
        awaitingProceed: false,
        _hadPendingQuestionThisTurn: false,
        modelState: null,
        lastActivityAt: Date.now(),
        additionalDirectories: [],
        pendingPermissions: new Map(),
      };
      this.loadedSessions.set(sessionId, session);

      try {
        const res = await this._rpc("session/load", { sessionId, cwd: resolvedCwd, mcpServers: [] }, 25_000);
        transcript.configOptions = res.configOptions || [];
        transcript.models = res.models || null;
        transcript.modes = res.modes || null;
        transcript.tier = res._meta?.antigravity?.tier || null;
        const recalled = this.chatModelStore.resolve(sessionId, diskHintPage?.modelHints || null, {
          defaultCfg: this.getConfig(),
          geminiRoot: this.geminiRoot,
        });
        await this._applyEffectiveModelState(session, recalled, { skipIfBusy: true });
        await new Promise((r) => setTimeout(r, 120));
        session.replaying = false;
        return this._serializeSessionPage(session, { limit });
      } catch (err) {
        this.loadedSessions.delete(sessionId);
        throw err;
      }
    })();

    this.inFlightAttach.set(sessionId, p);
    try {
      return await p;
    } finally {
      this.inFlightAttach.delete(sessionId);
    }
  }

  getSessionPage(sessionId, { limit = DEFAULT_PAGE_LIMIT, before = null } = {}) {
    const s = this.loadedSessions.get(sessionId);
    if (!s) return null;
    this._touchLru(sessionId);
    return this._serializeSessionPage(s, { limit, before });
  }

  getLoadedSession(sessionId) {
    const s = this.loadedSessions.get(sessionId);
    return s ? this._serializeSessionMeta(s) : null;
  }

  async setSessionModelState(sessionId, patch = {}) {
    const cfg = this.getConfig();
    const session = this.loadedSessions.get(sessionId) || null;
    const diskPage =
      !session
        ? readTranscriptPageFromDisk(sessionId, {
            cwd: patch.cwd || cfg.defaultCwd,
            limit: 1,
            geminiRoot: this.geminiRoot,
          })
        : null;
    const cliOrch = readCliOrchestratorDefaults({ geminiRoot: this.geminiRoot });
    const current =
      session?.modelState ||
      this.chatModelStore.resolve(sessionId, diskPage?.modelHints || null, {
        defaultCfg: cfg,
        geminiRoot: this.geminiRoot,
      });

    let merged;
    if (patch.kind === "orchestrator" || patch.model === "orchestrator") {
      const prevOrch = current.orchestrator || cfg.defaultOrchestrator || cliOrch;
      const patchOrch = patch.orchestrator || {};
      merged = {
        kind: "orchestrator",
        model: "orchestrator",
        effort: null,
        userMode: patch.userMode ?? patch.mode ?? current.userMode ?? cfg.defaultMode,
        orchestrator: {
          planner: patchOrch.planner || prevOrch.planner,
          executor: patchOrch.executor || prevOrch.executor,
          phase: patchOrch.phase || prevOrch.phase || "plan",
        },
      };
    } else if (
      patch.kind === "preset" ||
      (typeof patch.model === "string" && isPresetModelId(patch.model))
    ) {
      merged = {
        kind: "preset",
        model: patch.model || current.model,
        effort: null,
        userMode: patch.userMode ?? patch.mode ?? current.userMode ?? cfg.defaultMode,
        orchestrator: null,
      };
    } else if (patch.kind === "single" || (typeof patch.model === "string" && patch.model)) {
      const nextModel = patch.model || current.model;
      merged = {
        kind: "single",
        model: nextModel,
        effort: patch.effort !== undefined ? patch.effort : current.effort || cfg.defaultEffort,
        userMode: patch.userMode ?? patch.mode ?? current.userMode ?? cfg.defaultMode,
        orchestrator: null,
      };
    } else {
      merged = {
        ...current,
        userMode: patch.userMode ?? patch.mode ?? current.userMode,
        effort: patch.effort !== undefined ? patch.effort : current.effort,
        orchestrator:
          current.kind === "orchestrator"
            ? {
                ...(current.orchestrator || cfg.defaultOrchestrator || cliOrch),
                ...(patch.orchestrator || {}),
              }
            : current.orchestrator,
      };
    }

    const saved = this.chatModelStore.set(sessionId, merged, {
      defaultCfg: cfg,
      geminiRoot: this.geminiRoot,
    });

    if (session) {
      if (saved.kind !== "orchestrator" || saved.orchestrator?.phase !== "plan") {
        session.awaitingProceed = false;
      }
      await this.ensureStarted();
      this._touchLru(sessionId);
      await this._applyEffectiveModelState(session, saved, { skipIfBusy: true });
      const meta = this._serializeSessionMeta(session);
      this.emit("session_event", {
        sessionId,
        type: "config_updated",
        configOptions: meta.configOptions,
        models: meta.models,
        modes: meta.modes,
        modelState: meta.modelState,
        awaitingProceed: meta.awaitingProceed,
      });
      return {
        modelState: saved,
        configOptions: meta.configOptions,
        meta,
      };
    }

    return {
      modelState: saved,
      configOptions: null,
      meta: null,
    };
  }

  async setConfigOption(sessionId, configId, value) {
    await this.ensureStarted();
    const session = this.loadedSessions.get(sessionId);
    if (!session) {
      const err = new Error("Session is not loaded");
      err.statusCode = 404;
      throw err;
    }
    this._touchLru(sessionId);
    if (configId === "mode") {
      return this.setSessionModelState(sessionId, { userMode: value });
    }
    if (configId === "model") {
      return this.setSessionModelState(sessionId, { model: value });
    }
    if (configId === "thought_level") {
      if (!session.modelState || session.modelState.kind === "single") {
        return this.setSessionModelState(sessionId, { effort: value });
      }
      if (session.modelState.kind === "orchestrator" && session.modelState.orchestrator) {
        const phase = session.modelState.orchestrator.phase === "execute" ? "executor" : "planner";
        return this.setSessionModelState(sessionId, {
          orchestrator: {
            [phase]: {
              ...session.modelState.orchestrator[phase],
              effort: value,
            },
          },
        });
      }
    }

    await this._setConfigOptionInternal(session, configId, value);
    const meta = this._serializeSessionMeta(session);
    this.emit("session_event", {
      sessionId,
      type: "config_updated",
      configOptions: meta.configOptions,
      models: meta.models,
      modes: meta.modes,
      modelState: meta.modelState,
      awaitingProceed: meta.awaitingProceed,
    });
    return {
      configOptions: meta.configOptions,
      meta,
    };
  }

  async sendPrompt(sessionId, { text = "", attachments = [], forcePhase = null } = {}) {
    await this.ensureStarted();
    const session = this.loadedSessions.get(sessionId);
    if (!session) {
      const err = new Error("Session is not loaded");
      err.statusCode = 404;
      throw err;
    }
    if (session.busy) {
      const err = new Error("A turn is already in progress for this session");
      err.statusCode = 409;
      throw err;
    }
    this._touchLru(sessionId);

    const trimmed = String(text || "");

    if (!session.modelState) {
      session.modelState = this.chatModelStore.resolve(sessionId, null, {
        defaultCfg: this.getConfig(),
        geminiRoot: this.geminiRoot,
      });
    }
    if (session.modelState?.kind === "orchestrator" && session.modelState.orchestrator) {
      let nextPhase = session.modelState.orchestrator.phase || "plan";
      let phaseChanged = false;
      if (forcePhase === "plan" || forcePhase === "execute") {
        if (nextPhase !== forcePhase) {
          nextPhase = forcePhase;
          phaseChanged = true;
        }
      } else if (/^\s*\/plan\b/i.test(trimmed) && nextPhase !== "plan") {
        nextPhase = "plan";
        phaseChanged = true;
      }
      if (phaseChanged) {
        session.modelState = this.chatModelStore.set(
          sessionId,
          {
            ...session.modelState,
            orchestrator: {
              ...session.modelState.orchestrator,
              phase: nextPhase,
            },
          },
          { defaultCfg: this.getConfig(), geminiRoot: this.geminiRoot },
        );
      }
      await this._applyEffectiveModelState(session, session.modelState);
      if (session.busy) {
        const err = new Error("A turn is already in progress for this session");
        err.statusCode = 409;
        throw err;
      }
    }

    const promptBlocks = [];
    const displayAttachments = [];
    for (const att of attachments) {
      if (att?.kind === "image" && typeof att.data === "string" && att.data.length) {
        promptBlocks.push({
          type: "image",
          mimeType: att.mimeType || "image/png",
          data: att.data,
        });
        displayAttachments.push(att.name || "image.png");
      } else if (att?.kind === "file" && att.path) {
        promptBlocks.push({
          type: "resource",
          resource: {
            uri: att.path.startsWith("file://") ? att.path : `file://${att.path}`,
            mimeType: att.mimeType || "text/plain",
            text: typeof att.text === "string" ? att.text : "",
          },
        });
        displayAttachments.push(att.name || path.basename(att.path));
      }
    }

    if (trimmed) {
      promptBlocks.push({ type: "text", text: trimmed });
    }
    if (!promptBlocks.length) {
      const err = new Error("Prompt message or attachment is required");
      err.statusCode = 400;
      throw err;
    }

    const userMsg = {
      id: `msg-${session.transcript.messages.length + 1}`,
      role: "user",
      text: trimmed || "(Attached context)",
      attachments: displayAttachments,
    };
    session.transcript.messages.push(userMsg);
    session.transcript._pendingUserEchoText = trimmed || null;
    session.awaitingProceed = false;
    session._hadPendingQuestionThisTurn = false;
    session.busy = true;

    this.emit("session_event", {
      sessionId,
      type: "session_update",
      updateKind: "user_message",
      tailMessage: userMsg,
      messageCount: session.transcript.messages.length,
      modelState: session.modelState,
      awaitingProceed: false,
      busy: true,
    });

    this._rpc("session/prompt", { sessionId, prompt: promptBlocks }, 30 * 60 * 1000)
      .then((res) => {
        session.busy = false;
        session.transcript._pendingUserEchoText = null;
        const stopReason = res?.stopReason || "end_turn";
        const effTarget = session.modelState ? computeEffectiveAcpTarget(session.modelState) : null;
        session.awaitingProceed = Boolean(
          effTarget?.isTwoPhasePlan &&
            !session._hadPendingQuestionThisTurn &&
            stopReason === "end_turn",
        );
        const msgs = session.transcript.messages;
        this.emit("session_event", {
          sessionId,
          type: "turn_done",
          stopReason,
          usage: res?.usage || null,
          tailMessage: msgs.length ? msgs[msgs.length - 1] : null,
          messageCount: msgs.length,
          liveChecklist: session.transcript.liveChecklist,
          modelState: session.modelState,
          awaitingProceed: session.awaitingProceed,
          busy: false,
        });
      })
      .catch((err) => {
        session.busy = false;
        session.transcript._pendingUserEchoText = null;
        session.awaitingProceed = false;
        const msgs = session.transcript.messages;
        this.emit("session_event", {
          sessionId,
          type: "turn_error",
          error: err.message,
          tailMessage: msgs.length ? msgs[msgs.length - 1] : null,
          messageCount: msgs.length,
          modelState: session.modelState,
          awaitingProceed: false,
          busy: false,
        });
      });

    return { ok: true, sessionId };
  }

  async proceedWithExecutor(sessionId, { cwd } = {}) {
    if (!this.loadedSessions.has(sessionId)) {
      await this.resumeSession({ sessionId, cwd });
    }
    const session = this.loadedSessions.get(sessionId);
    if (!session) {
      const err = new Error("Session is not loaded");
      err.statusCode = 404;
      throw err;
    }
    if (session.busy) {
      const err = new Error("A turn is already in progress for this session");
      err.statusCode = 409;
      throw err;
    }
    if (!session.modelState) {
      session.modelState = this.chatModelStore.resolve(sessionId, null, {
        defaultCfg: this.getConfig(),
        geminiRoot: this.geminiRoot,
      });
    }
    if (session.modelState?.kind !== "orchestrator" || !session.modelState.orchestrator) {
      const err = new Error("Session is not in Orchestrator mode");
      err.statusCode = 400;
      throw err;
    }
    session.awaitingProceed = false;
    await this.setSessionModelState(sessionId, {
      orchestrator: { phase: "execute" },
    });
    return this.sendPrompt(sessionId, {
      text: "Proceed with executing the approved plan.",
      forcePhase: "execute",
    });
  }

  async cancelTurn(sessionId) {
    await this.ensureStarted();
    const session = this.loadedSessions.get(sessionId);
    this._notify("session/cancel", { sessionId });

    for (const [reqId, entry] of this.pendingPermissions) {
      if (entry.sessionId === sessionId) {
        try {
          this.resolvePermission(reqId, { cancelled: true });
        } catch {
          // Ignore
        }
      }
    }
    if (session) {
      this.emit("session_event", {
        sessionId,
        type: "turn_cancelling",
        busy: session.busy,
      });
    }
    return { ok: true };
  }

  async closeSession(sessionId) {
    this.loadedSessions.delete(sessionId);
    if (this.connected) {
      await this._rpc("session/close", { sessionId }, 5000).catch(() => {});
    }
    return { ok: true };
  }

  async shutdown({ keepAlive = false } = {}) {
    if (!keepAlive) {
      this.shuttingDown = true;
      if (this.reapTimer) {
        clearInterval(this.reapTimer);
        this.reapTimer = null;
      }
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.proc) {
      const child = this.proc;
      try {
        child.stdin?.end();
      } catch {
        // Ignore
      }
      await new Promise((resolve) => {
        const t = setTimeout(() => {
          try {
            child.kill("SIGTERM");
          } catch {
            // Ignore
          }
          resolve();
        }, 1200);
        child.once("exit", () => {
          clearTimeout(t);
          resolve();
        });
      });
      this.proc = null;
    }
    this.connected = false;
  }
}
