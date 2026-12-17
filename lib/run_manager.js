import crypto from "node:crypto";
import fs from "node:fs";
import { matchesAllowlist } from "./acp_bridge.js";
import { NODE_ID_RE } from "./node_registry.js";
import { parseNodeScopedId } from "./node_tunnel.js";

export const RUN_PERMISSION_POLICIES = ["deny", "allowlist", "allow", "ask"];
export const RUN_QUESTION_POLICIES = ["deny", "ask"];
export const DEFAULT_RUN_TIMEOUT_MS = 5 * 60 * 1000;
export const MAX_RUN_TIMEOUT_MS = 30 * 60 * 1000;
export const MIN_RUN_TIMEOUT_MS = 1_000;
export const MAX_RETAINED_RUNS = 100;
export const RUN_TTL_MS = 60 * 60 * 1000;
export const SSE_HEARTBEAT_MS = 15_000;
const MAX_PERMISSION_EVENTS = 200;
const MAX_EARLY_SSE_EVENTS = 256;
const SILENT_SESSION_GRACE_MS = 1500;

function badRunError(message, statusCode = 400) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

/**
 * Extract plain markdown/text response from an assistant message object.
 */
export function extractAssistantResponseText(message) {
  if (!message || message.role !== "assistant") return "";
  if (Array.isArray(message.blocks)) {
    const prose = message.blocks
      .filter((b) => b?.type === "prose" && typeof b.markdown === "string" && b.markdown.length > 0)
      .map((b) => b.markdown)
      .join("\n\n")
      .trim();
    if (prose) return prose;
  }
  if (typeof message.text === "string") {
    return message.text.trim();
  }
  return "";
}

/**
 * Validate and normalize a `POST /api/run` request payload.
 */
export function normalizeRunRequest(body, { acceptHeader = "" } = {}) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw badRunError("JSON object body is required", 400);
  }
  if (body.prompt !== undefined && typeof body.prompt !== "string") {
    throw badRunError("prompt must be a string", 400);
  }
  if (body.text !== undefined && typeof body.text !== "string") {
    throw badRunError("text must be a string", 400);
  }
  const prompt = typeof body.prompt === "string" ? body.prompt : typeof body.text === "string" ? body.text : "";
  if (body.attachments !== undefined && !Array.isArray(body.attachments)) {
    throw badRunError("attachments must be an array", 400);
  }
  const attachments = Array.isArray(body.attachments) ? body.attachments : [];
  if (!prompt.trim() && attachments.length === 0) {
    throw badRunError("prompt (or attachments) is required", 400);
  }

  const permissions = typeof body.permissions === "string" ? body.permissions.trim().toLowerCase() : "";
  if (!RUN_PERMISSION_POLICIES.includes(permissions)) {
    throw badRunError(
      `permissions is required and must be one of: ${RUN_PERMISSION_POLICIES.join(", ")}`,
      400,
    );
  }

  let questions;
  if (body.questions !== undefined && body.questions !== null && body.questions !== "") {
    if (typeof body.questions !== "string") {
      throw badRunError(`questions must be one of: ${RUN_QUESTION_POLICIES.join(", ")}`, 400);
    }
    const cleanQ = body.questions.trim().toLowerCase();
    if (!RUN_QUESTION_POLICIES.includes(cleanQ)) {
      throw badRunError(`questions must be one of: ${RUN_QUESTION_POLICIES.join(", ")}`, 400);
    }
    questions = cleanQ;
  } else {
    questions = permissions === "ask" ? "ask" : "deny";
  }

  if (body.folder !== undefined && body.folder !== null && typeof body.folder !== "string") {
    throw badRunError("folder must be a string", 400);
  }
  if (body.projectName !== undefined && body.projectName !== null && typeof body.projectName !== "string") {
    throw badRunError("projectName must be a string", 400);
  }
  if (body.projectId !== undefined && body.projectId !== null && typeof body.projectId !== "string") {
    throw badRunError("projectId must be a string", 400);
  }
  const rawFolder = typeof body.folder === "string" ? body.folder : typeof body.projectName === "string" ? body.projectName : "";
  const folder = rawFolder.trim().slice(0, 120);
  const projectId = typeof body.projectId === "string" ? body.projectId.trim() : "";
  if (folder && projectId) {
    throw badRunError("Specify either folder or projectId, not both", 400);
  }

  const title = typeof body.title === "string" ? body.title.trim().slice(0, 160) : "";
  const cwd = typeof body.cwd === "string" ? body.cwd.trim() : "";
  const provider = typeof body.provider === "string" && body.provider.trim() ? body.provider.trim() : "agy";

  let nodeId = "local";
  let nodeIdExplicit = false;
  if (body.nodeId !== undefined && body.nodeId !== null && String(body.nodeId).trim() !== "") {
    if (typeof body.nodeId !== "string") {
      throw badRunError("nodeId must be a string", 400);
    }
    const cleanNode = body.nodeId.trim();
    nodeIdExplicit = true;
    if (cleanNode !== "local") {
      if (!NODE_ID_RE.test(cleanNode) || cleanNode === "all" || cleanNode === "mixed") {
        throw badRunError(`Invalid nodeId: ${cleanNode}`, 400);
      }
      nodeId = cleanNode;
    }
  }

  const sessionId = typeof body.sessionId === "string" && body.sessionId.trim() ? body.sessionId.trim() : null;
  const keepSession = typeof body.keepSession === "boolean" ? body.keepSession : Boolean(sessionId);
  const archive = typeof body.archive === "boolean" ? body.archive : !keepSession;

  const isAsync = body.async === true;
  if (body.stream === true && isAsync) {
    throw badRunError("Cannot combine stream and async", 400);
  }
  const acceptsSse = String(acceptHeader || "").toLowerCase().includes("text/event-stream");
  const stream =
    body.stream === true
      ? true
      : body.stream === false || isAsync
        ? false
        : acceptsSse;

  let timeoutMs = DEFAULT_RUN_TIMEOUT_MS;
  if (body.timeoutMs !== undefined && body.timeoutMs !== null && body.timeoutMs !== "") {
    const num = typeof body.timeoutMs === "boolean" ? NaN : Number(body.timeoutMs);
    if (!Number.isFinite(num) || num < MIN_RUN_TIMEOUT_MS || num > MAX_RUN_TIMEOUT_MS) {
      throw badRunError(`timeoutMs must be between ${MIN_RUN_TIMEOUT_MS} and ${MAX_RUN_TIMEOUT_MS}`, 400);
    }
    timeoutMs = Math.round(num);
  }

  const additionalDirectories = Array.isArray(body.additionalDirectories)
    ? body.additionalDirectories.filter((d) => typeof d === "string" && d.trim())
    : undefined;

  return {
    prompt,
    attachments,
    permissions,
    questions,
    folder,
    projectId,
    title,
    cwd,
    provider,
    nodeId,
    nodeIdExplicit,
    sessionId,
    keepSession,
    archive,
    async: isAsync,
    stream,
    timeoutMs,
    model: body.model,
    effort: body.effort,
    mode: body.mode,
    modelState: body.modelState,
    additionalDirectories,
  };
}

function findLastAssistantMessage(messages) {
  if (!Array.isArray(messages)) return null;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]?.role === "assistant") return messages[i];
  }
  return null;
}

/**
 * Orchestrates programmatic `/api/run` agent executions across local ACP bridges and paired spokes.
 */
export class RunManager {
  constructor({
    registry,
    nodeRegistry = null,
    stateStore = null,
    chatMetaStore,
    threadStore,
    getConfig,
    resolveRunProject,
    acquireRemoteRunSub = () => {},
    releaseRemoteRunSub = () => {},
    broadcastSessionMetaUpdated = () => {},
    broadcastProjectsUpdated = () => {},
    clearTitleWatch = () => {},
    expandHome = (p) => p,
    getLocalHomeDir = () => "",
  } = {}) {
    this.registry = registry;
    this.nodeRegistry = nodeRegistry;
    this.stateStore = stateStore;
    this.chatMetaStore = chatMetaStore;
    this.threadStore = threadStore;
    this.getConfig = getConfig;
    this.resolveRunProject = resolveRunProject;
    this.acquireRemoteRunSub = acquireRemoteRunSub;
    this.releaseRemoteRunSub = releaseRemoteRunSub;
    this.broadcastSessionMetaUpdated = broadcastSessionMetaUpdated;
    this.broadcastProjectsUpdated = broadcastProjectsUpdated;
    this.clearTitleWatch = clearTitleWatch;
    this.expandHome = expandHome;
    this.getLocalHomeDir = getLocalHomeDir;

    this.runs = new Map();
    this.activeBySessionKey = new Map();
    this.interactionToRunId = new Map();
    this.silentSessions = new Set();
    this._silentTimers = new Map();
    this.shuttingDown = false;
  }

  _requireOnlineNode(nodeId) {
    if (!this.nodeRegistry) {
      throw badRunError("Multi-node federation is not enabled", 400);
    }
    const node = this.nodeRegistry.getNode(nodeId);
    if (!node) {
      throw badRunError(`Node not found: ${nodeId}`, 404);
    }
    if (!node.online) {
      const err = badRunError(`${node.label || nodeId} is offline — reconnects automatically when awake`, 503);
      err.offline = true;
      err.nodeId = nodeId;
      throw err;
    }
    return node;
  }

  async startRun(spec, { authRes = null } = {}) {
    if (this.shuttingDown) {
      throw badRunError("Server is shutting down", 503);
    }

    let effNodeId = spec.nodeId || "local";
    if (!spec.nodeIdExplicit && spec.sessionId && this.nodeRegistry) {
      const resolvedNode = this.nodeRegistry.resolveSessionNode(spec.sessionId);
      if (resolvedNode) effNodeId = resolvedNode;
    }
    if (effNodeId !== "local") {
      this._requireOnlineNode(effNodeId);
    }

    const proj =
      spec.projectId || spec.folder
        ? await this.resolveRunProject({
            projectId: spec.projectId,
            folder: spec.folder,
            nodeId: effNodeId,
          })
        : null;

    let sessionId = null;
    let effProvider = spec.provider || "agy";
    let sessionCwd = spec.cwd || "";
    let createdFresh = false;
    let remoteSubAcquired = false;

    if (spec.sessionId) {
      if (effNodeId === "local") {
        const target = this.threadStore.resolveTarget(spec.sessionId, spec.provider || null);
        sessionId = target.activeSessionId;
        effProvider = target.activeProvider || spec.provider || this.registry.resolveProviderId(sessionId, null);
        if (this.activeBySessionKey.has(`local\0${sessionId}`)) {
          throw badRunError("A run is already in progress for this session", 409);
        }
        let loaded = this.registry.getLoadedSession(sessionId, effProvider);
        if (loaded?.busy) {
          throw badRunError("A turn is already in progress for this session", 409);
        }
        if (!loaded) {
          const explicitCwd = spec.cwd ? this.expandHome(spec.cwd) : "";
          const resumeCwd = explicitCwd || target.thread?.cwd || proj?.primaryCwd || undefined;
          if (effProvider !== "agy" && typeof this.registry.loadSession === "function") {
            await this.registry.loadSession({
              sessionId,
              cwd: resumeCwd,
              projectId: proj?.id || null,
              provider: effProvider,
            }).catch(() => {});
          }
          try {
            loaded = await this.registry.resumeSession({
              sessionId,
              cwd: resumeCwd,
              projectId: proj?.id || null,
              provider: effProvider,
            });
          } catch (err) {
            if (typeof this.registry.loadSession === "function" && /not supported|resume/i.test(String(err?.message || ""))) {
              loaded = await this.registry.loadSession({
                sessionId,
                cwd: resumeCwd,
                projectId: proj?.id || null,
                provider: effProvider,
              });
            } else {
              throw err;
            }
          }
        }
        sessionCwd = loaded?.cwd || sessionCwd || target.thread?.cwd || "";
      } else {
        sessionId = spec.sessionId;
        if (this.activeBySessionKey.has(`${effNodeId}\0${sessionId}`)) {
          throw badRunError("A run is already in progress for this session", 409);
        }
        const forwarded = await this.nodeRegistry.forwardJsonRequest(effNodeId, {
          method: "POST",
          path: `/api/sessions/${encodeURIComponent(sessionId)}/resume`,
          body: {
            ...(spec.cwd ? { cwd: spec.cwd } : {}),
            ...(spec.provider ? { provider: spec.provider } : {}),
          },
        });
        if (forwarded.status >= 400) {
          throw badRunError(
            forwarded.data?.error || `Failed to resume session on ${effNodeId}`,
            forwarded.status,
          );
        }
        if (forwarded.data?.busy) {
          throw badRunError("A turn is already in progress for this session", 409);
        }
        this.nodeRegistry.registerSessionIds(effNodeId, [sessionId]);
        effProvider = forwarded.data?.provider || effProvider;
        sessionCwd = forwarded.data?.cwd || sessionCwd;
      }
    } else {
      createdFresh = true;
      if (effNodeId === "local") {
        let rawCwd = spec.cwd ? this.expandHome(spec.cwd) : undefined;
        if (proj) {
          if (!rawCwd && proj.primaryCwd && fs.existsSync(proj.primaryCwd)) {
            rawCwd = proj.primaryCwd;
          } else if (!rawCwd || !fs.existsSync(rawCwd)) {
            rawCwd = this.getLocalHomeDir();
          }
        }
        const rawExtraDirs = Array.isArray(spec.additionalDirectories)
          ? spec.additionalDirectories.map((d) => this.expandHome(d))
          : undefined;
        const created = await this.registry.createSession({
          provider: effProvider,
          cwd: rawCwd,
          projectId: proj?.id || null,
          additionalDirectories: rawExtraDirs,
          model: spec.model,
          effort: spec.effort,
          mode: spec.mode,
          modelState: spec.modelState,
        });
        sessionId = created.sessionId;
        effProvider = created.provider || effProvider;
        sessionCwd = created.cwd || rawCwd || "";
      } else {
        const forwardCwd = spec.cwd ? spec.cwd : proj ? proj.primaryCwd || "~" : undefined;
        const forwardBody = {
          provider: effProvider,
          ...(forwardCwd ? { cwd: forwardCwd } : {}),
          ...(spec.additionalDirectories?.length ? { additionalDirectories: spec.additionalDirectories } : {}),
          ...(spec.model !== undefined ? { model: spec.model } : {}),
          ...(spec.effort !== undefined ? { effort: spec.effort } : {}),
          ...(spec.mode !== undefined ? { mode: spec.mode } : {}),
          ...(spec.modelState !== undefined ? { modelState: spec.modelState } : {}),
        };
        const forwarded = await this.nodeRegistry.forwardJsonRequest(effNodeId, {
          method: "POST",
          path: "/api/sessions",
          body: forwardBody,
        });
        if (forwarded.status >= 400 || !forwarded.data?.sessionId) {
          throw badRunError(
            forwarded.data?.error || `Failed to create session on ${effNodeId}`,
            forwarded.status >= 400 ? forwarded.status : 502,
          );
        }
        sessionId = forwarded.data.sessionId;
        this.nodeRegistry.registerSessionIds(effNodeId, [sessionId]);
        effProvider = forwarded.data.provider || effProvider;
        sessionCwd = forwarded.data.cwd || forwardCwd || "";
      }
    }

    if (proj || spec.title) {
      const metaPatch = {
        ...(proj ? { projectId: proj.id, nodeId: effNodeId } : {}),
        ...(spec.title ? { title: spec.title } : {}),
      };
      const meta = this.chatMetaStore.update(sessionId, metaPatch);
      if (proj && !this.chatMetaStore.stateStore && this.stateStore) {
        this.stateStore.updateChatOverride(sessionId, {
          projectId: proj.id,
          nodeId: effNodeId,
        });
      }
      if (effNodeId === "local" && spec.title) {
        this.registry.setSessionLocalTitle(sessionId, spec.title, effProvider);
      }
      if (proj) {
        this.broadcastProjectsUpdated();
      }
      this.broadcastSessionMetaUpdated(sessionId, meta, Boolean(proj));
    }

    const nowMs = Date.now();
    const runId = `run_${crypto.randomBytes(8).toString("hex")}`;
    let resolvePromise;
    const promise = new Promise((resolve) => {
      resolvePromise = resolve;
    });

    const run = {
      runId,
      ownerKeyId: authRes?.authMethod === "api_key" ? authRes.keyId : null,
      status: "running",
      sessionId,
      provider: effProvider,
      nodeId: effNodeId,
      projectId: proj?.id || null,
      folder: proj?.name || spec.folder || null,
      title: spec.title || null,
      cwd: sessionCwd,
      permissions: spec.permissions,
      questions: spec.questions,
      keepSession: spec.keepSession,
      archive: spec.archive,
      closed: false,
      archived: false,
      createdAt: nowMs,
      startedAt: nowMs,
      finishedAt: null,
      pendingPermissions: new Map(),
      pendingQuestions: new Map(),
      permissionEvents: [],
      sseClients: new Set(),
      _bufferedSse: [],
      _captureEarlySse: Boolean(spec.stream),
      _sseAttached: false,
      _finalPayload: null,
      _outcome: null,
      _lastSeenText: { prose: "", thinking: "" },
      lastTailMessage: null,
      settled: false,
      promise,
      resolvePromise,
      timeoutTimer: null,
    };

    const sessKey = `${effNodeId}\0${sessionId}`;
    this.runs.set(runId, run);
    this.activeBySessionKey.set(sessKey, runId);
    if (spec.archive) {
      this._markSilentSession(sessionId);
    }

    const permissionPolicy = {
      permissions: spec.permissions,
      questions: spec.questions,
    };

    try {
      if (effNodeId !== "local") {
        this.acquireRemoteRunSub(effNodeId, sessionId, sessionCwd, effProvider);
        remoteSubAcquired = true;
      } else {
        this.registry.setSessionPermissionPolicy?.(sessionId, permissionPolicy, effProvider);
      }

      run.timeoutTimer = setTimeout(() => {
        this.cancelRun(runId, {
          status: "timeout",
          reason: `Run timed out after ${spec.timeoutMs}ms`,
        }).catch(() => {});
      }, spec.timeoutMs);
      run.timeoutTimer.unref?.();

      if (effNodeId === "local") {
        await this.registry.sendPrompt(
          sessionId,
          {
            text: spec.prompt,
            attachments: spec.attachments,
            queueIfBusy: false,
            permissionPolicy,
          },
          effProvider,
        );
      } else {
        const forwarded = await this.nodeRegistry.forwardJsonRequest(effNodeId, {
          method: "POST",
          path: `/api/sessions/${encodeURIComponent(sessionId)}/prompt`,
          body: {
            text: spec.prompt,
            attachments: spec.attachments,
            queueIfBusy: false,
            permissionPolicy,
            provider: effProvider,
          },
        });
        if (forwarded.status >= 400) {
          throw badRunError(
            forwarded.data?.error || `Failed to start prompt on ${effNodeId}`,
            forwarded.status,
          );
        }
      }
    } catch (err) {
      if (run.timeoutTimer) {
        clearTimeout(run.timeoutTimer);
        run.timeoutTimer = null;
      }
      if (this.activeBySessionKey.get(sessKey) === runId) {
        this.activeBySessionKey.delete(sessKey);
      }
      this.runs.delete(runId);
      if (effNodeId === "local") {
        this.registry.setSessionPermissionPolicy?.(sessionId, null, effProvider);
      } else if (remoteSubAcquired) {
        this.releaseRemoteRunSub(effNodeId, sessionId);
      }
      if (createdFresh) {
        if (!spec.keepSession) {
          await this._closeTargetSession(effNodeId, sessionId, effProvider).catch(() => {});
        }
        if (spec.archive) {
          this.clearTitleWatch(sessionId);
          const meta = this.chatMetaStore.update(sessionId, {
            archived: true,
            ...(proj ? { projectId: proj.id, nodeId: effNodeId } : {}),
            ...(spec.title ? { title: spec.title } : {}),
          });
          this.broadcastSessionMetaUpdated(sessionId, meta, Boolean(proj));
          if (proj) this.broadcastProjectsUpdated();
          this._scheduleSilentCleanup(sessionId);
        }
      } else if (spec.archive) {
        this._clearSilentSessionNow(sessionId);
      }
      throw err;
    }

    return run;
  }

  _markSilentSession(sessionId) {
    if (!sessionId) return;
    const prev = this._silentTimers.get(sessionId);
    if (prev) {
      clearTimeout(prev);
      this._silentTimers.delete(sessionId);
    }
    this.silentSessions.add(sessionId);
  }

  _scheduleSilentCleanup(sessionId) {
    if (!sessionId || !this.silentSessions.has(sessionId)) return;
    const prev = this._silentTimers.get(sessionId);
    if (prev) clearTimeout(prev);
    const t = setTimeout(() => {
      this._silentTimers.delete(sessionId);
      this.silentSessions.delete(sessionId);
    }, SILENT_SESSION_GRACE_MS);
    t.unref?.();
    this._silentTimers.set(sessionId, t);
  }

  _clearSilentSessionNow(sessionId) {
    const prev = this._silentTimers.get(sessionId);
    if (prev) {
      clearTimeout(prev);
      this._silentTimers.delete(sessionId);
    }
    this.silentSessions.delete(sessionId);
  }

  isSilentHeadlessSession(sessionId) {
    return Boolean(sessionId && this.silentSessions.has(sessionId));
  }

  getRun(runId) {
    return runId ? this.runs.get(runId) || null : null;
  }

  canAccessRun(authRes, run) {
    if (!run) return false;
    if (authRes?.authMethod === "api_key" && authRes.scope === "run") {
      return run.ownerKeyId === authRes.keyId;
    }
    return true;
  }

  canResolveInteraction(authRes, requestId) {
    if (!requestId) return false;
    const runId = this.interactionToRunId.get(requestId);
    if (!runId) return false;
    const run = this.runs.get(runId);
    return this.canAccessRun(authRes, run);
  }

  hasInteraction(run, requestId) {
    if (!run || !requestId) return false;
    return run.pendingPermissions.has(requestId) || run.pendingQuestions.has(requestId);
  }

  serializeRun(run) {
    if (!run) return null;
    if (run._finalPayload) return run._finalPayload;
    return {
      ok: run.settled ? Boolean(run._outcome?.ok) : true,
      runId: run.runId,
      status: run.status,
      sessionId: run.sessionId,
      provider: run.provider,
      nodeId: run.nodeId,
      projectId: run.projectId,
      folder: run.folder,
      title: run.title,
      cwd: run.cwd,
      permissions: run.permissions,
      questions: run.questions,
      keepSession: run.keepSession,
      closed: run.closed,
      archived: run.archived,
      text: run._outcome?.text ?? "",
      message: run._outcome?.message ?? null,
      stopReason: run._outcome?.stopReason ?? null,
      ...(run._outcome?.error ? { error: run._outcome.error } : {}),
      durationMs:
        run._outcome?.durationMs ??
        (run.finishedAt ? Math.max(1, run.finishedAt - run.startedAt) : Math.max(0, Date.now() - run.startedAt)),
      ttftMs: run._outcome?.ttftMs ?? null,
      turnMetrics: run._outcome?.turnMetrics ?? null,
      usage: run._outcome?.usage ?? null,
      permissionEvents: run.permissionEvents,
      pendingPermissions: [...run.pendingPermissions.values()],
      pendingQuestions: [...run.pendingQuestions.values()],
      createdAt: run.createdAt,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
    };
  }

  listRuns(authRes = null) {
    return [...this.runs.values()]
      .filter((r) => this.canAccessRun(authRes, r))
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
      .map((r) => this.serializeRun(r));
  }

  _recordPermissionEvent(run, eventName, entry) {
    if (run.permissionEvents.length >= MAX_PERMISSION_EVENTS) {
      run.permissionEvents.shift();
    }
    run.permissionEvents.push(entry);
    this._emitSse(run, eventName, entry);
  }

  _emitSse(run, eventName, data) {
    const chunk = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
    if (run.sseClients.size > 0) {
      for (const client of [...run.sseClients]) {
        if (client.res.writableEnded || client.res.destroyed) {
          this._detachSseClient(run, client);
          continue;
        }
        try {
          client.res.write(chunk);
        } catch {
          this._detachSseClient(run, client);
        }
      }
      return;
    }
    if (run._captureEarlySse && !run._sseAttached && run._bufferedSse.length < MAX_EARLY_SSE_EVENTS) {
      run._bufferedSse.push({ eventName, data });
    }
  }

  _detachSseClient(run, client) {
    if (!run.sseClients.delete(client)) return;
    if (client.heartbeat) {
      clearInterval(client.heartbeat);
      client.heartbeat = null;
    }
  }

  attachSseStream(run, res) {
    if (!run || !res || res.writableEnded || res.destroyed) return;
    run._sseAttached = true;
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });

    const startPayload = {
      runId: run.runId,
      sessionId: run.sessionId,
      provider: run.provider,
      nodeId: run.nodeId,
      projectId: run.projectId,
      folder: run.folder,
      status: run.status,
    };
    res.write(`event: start\ndata: ${JSON.stringify(startPayload)}\n\n`);

    if (run._bufferedSse.length) {
      const buffered = run._bufferedSse.splice(0, run._bufferedSse.length);
      for (const item of buffered) {
        if (res.writableEnded || res.destroyed) break;
        res.write(`event: ${item.eventName}\ndata: ${JSON.stringify(item.data)}\n\n`);
      }
    }

    if (run._finalPayload) {
      const finalEvent = run._finalPayload.ok ? "done" : "error";
      if (!res.writableEnded && !res.destroyed) {
        res.write(`event: ${finalEvent}\ndata: ${JSON.stringify(run._finalPayload)}\n\n`);
        res.end();
      }
      return;
    }

    const client = { res, heartbeat: null };
    client.heartbeat = setInterval(() => {
      if (res.writableEnded || res.destroyed) {
        this._detachSseClient(run, client);
        return;
      }
      try {
        res.write(": ping\n\n");
      } catch {
        this._detachSseClient(run, client);
      }
    }, SSE_HEARTBEAT_MS);
    client.heartbeat.unref?.();
    run.sseClients.add(client);

    res.on("close", () => {
      this._detachSseClient(run, client);
      if (!res.writableEnded && !run.settled) {
        this.cancelRun(run.runId, { reason: "Client disconnected" }).catch(() => {});
      }
    });
  }

  handleLocalEvent(evt) {
    this._handleSessionEvent("local", evt);
  }

  handleNodeEvent(nodeId, evt) {
    if (!nodeId) return;
    this._handleSessionEvent(nodeId, evt);
  }

  handleNodeStatus(nodeId, online) {
    if (online) return;
    for (const run of [...this.runs.values()]) {
      if (!run.settled && run.nodeId === nodeId) {
        this._settleRun(run, {
          status: "error",
          ok: false,
          error: "Target node disconnected",
          durationMs: Math.max(1, Date.now() - run.startedAt),
        });
      }
    }
  }

  _resolveAssistantMessage(run, evt) {
    if (evt?.tailMessage?.role === "assistant") {
      return evt.tailMessage;
    }
    const fromReconciled = findLastAssistantMessage(evt?.reconciledMessages);
    if (fromReconciled) return fromReconciled;
    if (run.lastTailMessage?.role === "assistant") {
      return run.lastTailMessage;
    }
    if (run.nodeId === "local" && typeof this.registry?.getSessionPage === "function") {
      const page = this.registry.getSessionPage(run.sessionId, { limit: 10, provider: run.provider });
      const fromMem = findLastAssistantMessage(page?.messages);
      if (fromMem) return fromMem;
    }
    return null;
  }

  _emitFallbackMessageDeltas(run, updateKind, tailMsg) {
    if (!tailMsg || tailMsg.role !== "assistant" || !Array.isArray(tailMsg.blocks)) return;
    if (updateKind === "prose") {
      const full = tailMsg.blocks
        .filter((b) => b?.type === "prose" && typeof b.markdown === "string")
        .map((b) => b.markdown)
        .join("");
      const prev = run._lastSeenText.prose;
      if (full.length > prev.length && full.startsWith(prev)) {
        const delta = full.slice(prev.length);
        run._lastSeenText.prose = full;
        this._emitSse(run, "delta", { kind: "prose", delta });
      }
    } else if (updateKind === "thinking") {
      const full = tailMsg.blocks
        .filter((b) => b?.type === "thinking" && typeof b.text === "string")
        .map((b) => b.text)
        .join("");
      const prev = run._lastSeenText.thinking;
      if (full.length > prev.length && full.startsWith(prev)) {
        const delta = full.slice(prev.length);
        run._lastSeenText.thinking = full;
        this._emitSse(run, "delta", { kind: "thinking", delta });
      }
    }
  }

  _handleSessionEvent(nodeId, evt) {
    if (!evt || typeof evt !== "object" || !evt.sessionId) return;
    const runId = this.activeBySessionKey.get(`${nodeId}\0${evt.sessionId}`);
    if (!runId) return;
    const run = this.runs.get(runId);
    if (!run || run.settled) return;

    const t = evt.type;
    if (t === "session_update") {
      if (evt.tailMessage && evt.tailMessage.role === "assistant") {
        run.lastTailMessage = evt.tailMessage;
      }
      const tp = evt.tailPatch;
      if (tp && typeof tp === "object") {
        if (tp.op === "append_text" && (tp.blockType === "prose" || tp.blockType === "thinking")) {
          if (typeof tp.text === "string" && tp.text.length > 0) {
            this._emitSse(run, "delta", {
              kind: tp.blockType,
              delta: tp.text,
              blockIndex: tp.blockIndex,
            });
          }
        } else if (tp.op === "set_block" && tp.block && typeof tp.block === "object") {
          if (tp.block.type === "prose") {
            if (typeof tp.block.markdown === "string" && tp.block.markdown.length > 0) {
              this._emitSse(run, "delta", {
                kind: "prose",
                delta: tp.block.markdown,
                blockIndex: tp.blockIndex,
              });
            }
          } else if (tp.block.type === "thinking") {
            if (typeof tp.block.text === "string" && tp.block.text.length > 0) {
              this._emitSse(run, "delta", {
                kind: "thinking",
                delta: tp.block.text,
                blockIndex: tp.blockIndex,
              });
            }
          } else if (tp.block.type === "tool" || tp.block.type === "plan_mode" || tp.block.type === "question") {
            this._emitSse(run, "tool", { tool: tp.block });
          }
        }
      } else if (evt.tailMessage) {
        this._emitFallbackMessageDeltas(run, evt.updateKind, evt.tailMessage);
      }
      return;
    }

    if (t === "permission_auto_approved" || t === "permission_auto_denied") {
      this._recordPermissionEvent(run, "permission", {
        outcome: t === "permission_auto_approved" ? "approved" : "denied",
        rule: evt.rule || "",
        toolCallId: evt.toolCallId || "",
        title: evt.title || "",
        command: evt.command || "",
        at: Date.now(),
      });
      return;
    }

    if (t === "question_auto_declined") {
      this._recordPermissionEvent(run, "question", {
        outcome: "declined",
        rule: evt.rule || "run(deny)",
        toolCallId: evt.toolCallId || "",
        message: evt.message || "",
        at: Date.now(),
      });
      return;
    }

    if (t === "permission_request") {
      const reqObj = evt.request && typeof evt.request === "object" ? evt.request : evt;
      const reqId = reqObj.requestId || evt.requestId || "";
      if (!reqId) return;
      if (nodeId !== "local" && run.permissions !== "ask") {
        this._handleSpokePermissionFallback(run, nodeId, reqObj, reqId);
        return;
      }
      run.pendingPermissions.set(reqId, reqObj);
      this.interactionToRunId.set(reqId, run.runId);
      this._emitSse(run, "permission_request", { request: reqObj });
      return;
    }

    if (t === "permission_resolved") {
      const reqId = evt.requestId || "";
      if (reqId) {
        run.pendingPermissions.delete(reqId);
        this.interactionToRunId.delete(reqId);
      }
      this._emitSse(run, "permission_resolved", {
        requestId: reqId,
        decision: evt.decision || "",
      });
      return;
    }

    if (t === "question_request") {
      const reqObj = evt.request && typeof evt.request === "object" ? evt.request : evt;
      const reqId = reqObj.requestId || evt.requestId || "";
      if (!reqId) return;
      if (nodeId !== "local" && run.questions === "deny") {
        this._handleSpokeQuestionFallback(run, nodeId, reqObj, reqId);
        return;
      }
      run.pendingQuestions.set(reqId, reqObj);
      this.interactionToRunId.set(reqId, run.runId);
      this._emitSse(run, "question_request", { request: reqObj });
      return;
    }

    if (t === "question_resolved") {
      const reqId = evt.requestId || "";
      if (reqId) {
        run.pendingQuestions.delete(reqId);
        this.interactionToRunId.delete(reqId);
      }
      this._emitSse(run, "question_resolved", {
        requestId: reqId,
        action: evt.action || "",
      });
      return;
    }

    if (t === "turn_done") {
      const message = this._resolveAssistantMessage(run, evt);
      this._settleRun(run, {
        status: "completed",
        ok: true,
        message,
        text: extractAssistantResponseText(message),
        stopReason: evt.stopReason || "end_turn",
        durationMs: evt.durationMs ?? Math.max(1, Date.now() - run.startedAt),
        ttftMs: evt.ttftMs ?? null,
        turnMetrics: evt.turnMetrics || null,
        usage: evt.usage || null,
      });
      return;
    }

    if (t === "turn_error") {
      const message = this._resolveAssistantMessage(run, evt);
      this._settleRun(run, {
        status: "error",
        ok: false,
        error: evt.error || "Turn failed",
        message,
        text: extractAssistantResponseText(message),
        durationMs: evt.durationMs ?? Math.max(1, Date.now() - run.startedAt),
        ttftMs: evt.ttftMs ?? null,
        turnMetrics: evt.turnMetrics || null,
      });
      return;
    }

    if (t === "session_detached" || t === "session_deleted") {
      this._settleRun(run, {
        status: "error",
        ok: false,
        error: t === "session_deleted" ? "Session deleted" : "Session detached",
        durationMs: Math.max(1, Date.now() - run.startedAt),
      });
    }
  }

  _handleSpokePermissionFallback(run, nodeId, reqObj, reqId) {
    const parsed = parseNodeScopedId(reqId);
    const innerId = parsed ? parsed.innerId : reqId;
    const options = Array.isArray(reqObj.options) ? reqObj.options : [];
    const allowOpt =
      options.find((o) => o.kind === "allow_once") ||
      options.find((o) => o.kind?.startsWith("allow")) ||
      options[0] ||
      null;
    const rejectOpt =
      options.find((o) => o.kind === "reject_once") ||
      options.find((o) => o.kind?.startsWith("reject")) ||
      null;

    let approve = false;
    let rule = "run(deny)";
    if (run.permissions === "allow") {
      approve = Boolean(allowOpt);
      rule = "run(allow)";
    } else if (run.permissions === "allowlist") {
      const cfg = this.getConfig?.() || {};
      const toolCall = {
        ...reqObj,
        name: reqObj.name || (reqObj.kind === "execute" ? "run_command" : ""),
        args: reqObj.args || { CommandLine: reqObj.command || "" },
      };
      const matched = matchesAllowlist(toolCall, cfg.allowlist || [], run.cwd || "");
      if (matched && allowOpt) {
        approve = true;
        rule = matched;
      } else {
        approve = false;
        rule = "run(allowlist)";
      }
    }

    this._recordPermissionEvent(run, "permission", {
      outcome: approve ? "approved" : "denied",
      rule,
      toolCallId: reqObj.toolCallId || "",
      title: reqObj.title || "",
      command: reqObj.command || "",
      at: Date.now(),
    });

    const body = approve
      ? { optionId: allowOpt.optionId, cancelled: false }
      : rejectOpt
        ? { optionId: rejectOpt.optionId, cancelled: false }
        : { cancelled: true };

    this.nodeRegistry
      ?.forwardJsonRequest?.(nodeId, {
        method: "POST",
        path: `/api/permissions/${encodeURIComponent(innerId)}`,
        body,
      })
      ?.catch(() => {});
  }

  _handleSpokeQuestionFallback(run, nodeId, reqObj, reqId) {
    const parsed = parseNodeScopedId(reqId);
    const innerId = parsed ? parsed.innerId : reqId;
    this._recordPermissionEvent(run, "question", {
      outcome: "declined",
      rule: "run(deny)",
      toolCallId: reqObj.toolCallId || "",
      message: reqObj.message || "",
      at: Date.now(),
    });
    this.nodeRegistry
      ?.forwardJsonRequest?.(nodeId, {
        method: "POST",
        path: `/api/questions/${encodeURIComponent(innerId)}`,
        body: { action: "decline", cancelled: true },
      })
      ?.catch(() => {});
  }

  async _closeTargetSession(nodeId, sessionId, provider) {
    if (nodeId === "local") {
      await this.registry.closeSession(sessionId, provider || null, { cancelIfBusy: true });
      return;
    }
    if (this.nodeRegistry?.liveSockets?.has?.(nodeId)) {
      await this.nodeRegistry.forwardJsonRequest(nodeId, {
        method: "POST",
        path: `/api/sessions/${encodeURIComponent(sessionId)}/close`,
        body: { cancelIfBusy: true },
        timeoutMs: 5_000,
      });
    }
  }

  _settleRun(run, outcome) {
    if (!run || run.settled) return;
    run.settled = true;
    run.status = outcome.status || (outcome.ok ? "completed" : "error");
    run._outcome = outcome;
    if (run.timeoutTimer) {
      clearTimeout(run.timeoutTimer);
      run.timeoutTimer = null;
    }
    const sessKey = `${run.nodeId}\0${run.sessionId}`;
    if (this.activeBySessionKey.get(sessKey) === run.runId) {
      this.activeBySessionKey.delete(sessKey);
    }
    for (const reqId of run.pendingPermissions.keys()) {
      this.interactionToRunId.delete(reqId);
    }
    for (const reqId of run.pendingQuestions.keys()) {
      this.interactionToRunId.delete(reqId);
    }
    run.pendingPermissions.clear();
    run.pendingQuestions.clear();

    void this._finalizeRun(run);
  }

  async _finalizeRun(run) {
    if (this.shuttingDown) {
      run.finishedAt = Date.now();
      run._finalPayload = this.serializeRun(run);
      run._bufferedSse.length = 0;
      for (const client of [...run.sseClients]) {
        this._detachSseClient(run, client);
        if (!client.res.writableEnded && !client.res.destroyed) {
          client.res.end();
        }
      }
      run.resolvePromise(run._finalPayload);
      return;
    }

    if (run.nodeId === "local") {
      this.registry?.setSessionPermissionPolicy?.(run.sessionId, null, run.provider);
    } else {
      this.releaseRemoteRunSub(run.nodeId, run.sessionId);
    }

    if (!run.keepSession) {
      await this._closeTargetSession(run.nodeId, run.sessionId, run.provider).catch(() => {});
      run.closed = true;
    }

    if (run.archive) {
      this.clearTitleWatch(run.sessionId);
      const meta = this.chatMetaStore.update(run.sessionId, {
        archived: true,
        ...(run.projectId ? { projectId: run.projectId, nodeId: run.nodeId } : {}),
        ...(run.title ? { title: run.title } : {}),
      });
      this.broadcastSessionMetaUpdated(run.sessionId, meta, Boolean(run.projectId));
      if (run.projectId) {
        this.broadcastProjectsUpdated();
      }
      run.archived = true;
      this._scheduleSilentCleanup(run.sessionId);
    }

    run.finishedAt = Date.now();
    const finalPayload = this.serializeRun(run);
    run._finalPayload = finalPayload;
    run._bufferedSse.length = 0;

    const finalEvent = finalPayload.ok ? "done" : "error";
    const chunk = `event: ${finalEvent}\ndata: ${JSON.stringify(finalPayload)}\n\n`;
    for (const client of [...run.sseClients]) {
      this._detachSseClient(run, client);
      if (!client.res.writableEnded && !client.res.destroyed) {
        try {
          client.res.write(chunk);
          client.res.end();
        } catch {
          // Ignore broken pipe
        }
      }
    }

    run.resolvePromise(finalPayload);
    this._pruneCompletedRuns();
  }

  _pruneCompletedRuns(nowMs = Date.now()) {
    for (const [id, r] of [...this.runs.entries()]) {
      if (!r.settled) continue;
      if (nowMs - (r.finishedAt || r.createdAt) > RUN_TTL_MS) {
        this.runs.delete(id);
      }
    }
    if (this.runs.size <= MAX_RETAINED_RUNS) return;
    for (const [id, r] of [...this.runs.entries()]) {
      if (this.runs.size <= MAX_RETAINED_RUNS) break;
      if (r.settled) {
        this.runs.delete(id);
      }
    }
  }

  async cancelRun(runId, { status = "cancelled", reason = "Run cancelled" } = {}) {
    const run = this.runs.get(runId);
    if (!run) {
      throw badRunError(`Run not found: ${runId}`, 404);
    }
    if (run.settled) {
      return run.promise;
    }

    if (run.nodeId === "local") {
      await this.registry.cancelTurn(run.sessionId, run.provider || null).catch(() => {});
    } else if (this.nodeRegistry?.liveSockets?.has?.(run.nodeId)) {
      await this.nodeRegistry
        .forwardJsonRequest(run.nodeId, {
          method: "POST",
          path: `/api/sessions/${encodeURIComponent(run.sessionId)}/cancel`,
          timeoutMs: 5_000,
        })
        .catch(() => {});
    }

    this._settleRun(run, {
      status,
      ok: false,
      error: reason,
      durationMs: Math.max(1, Date.now() - run.startedAt),
    });
    return run.promise;
  }

  shutdown() {
    this.shuttingDown = true;
    for (const timer of this._silentTimers.values()) {
      clearTimeout(timer);
    }
    this._silentTimers.clear();
    this.silentSessions.clear();

    for (const run of this.runs.values()) {
      if (run.timeoutTimer) {
        clearTimeout(run.timeoutTimer);
        run.timeoutTimer = null;
      }
      if (!run.settled) {
        this._settleRun(run, {
          status: "error",
          ok: false,
          error: "Server shutting down",
          durationMs: Math.max(1, Date.now() - run.startedAt),
        });
      } else {
        for (const client of [...run.sseClients]) {
          this._detachSseClient(run, client);
          if (!client.res.writableEnded && !client.res.destroyed) {
            try {
              client.res.end();
            } catch {
              // Ignore
            }
          }
        }
      }
    }
    this.activeBySessionKey.clear();
    this.interactionToRunId.clear();
  }
}
