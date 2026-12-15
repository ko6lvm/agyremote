import { spawn } from "node:child_process";
import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import {
  atomicWriteFileSync,
  getConfigDir,
  isExecutableFile,
  loadConfig,
  readCliSettingsSnapshot,
  resolveOpenCodeBinary,
} from "./config.js";
import { NODE_AUTH_SCHEME, isVersionBelow } from "./node_registry.js";
import {
  PriorityWsSender,
  TUNNEL_BIN_HTTP_REQ_CHUNK,
  TUNNEL_BIN_HTTP_RES_CHUNK,
  TUNNEL_BIN_TERM_OUT,
  TUNNEL_CHUNK_BYTES,
  decodeTunnelBinaryChunk,
  encodeTunnelBinaryChunk,
  isAllowedSpokeHttpRoute,
  sanitizeForwardRequestHeaders,
  sanitizeForwardResponseHeaders,
} from "./node_tunnel.js";
import { LiveQuotaStore } from "./quota.js";
import {
  SPOKE_RESTART_EXIT_CODE,
  checkAndApplySpokeUpdate,
  getRepoGitInfo,
} from "./spoke_updater.js";
import {
  applyGlobalCustomizationsBundle,
  readSpokeCustomizationStatus,
} from "./customizations_sync.js";
import { TranscriptUsageStore } from "./usage.js";
import { WsClient } from "./ws_client.js";

const SYNC_BATCH_SIZE = 25;
const MAX_SYNC_BATCH_BYTES = 2 * 1024 * 1024;
const MAX_SINGLE_TRANSCRIPT_BYTES = 12 * 1024 * 1024;
const DEFAULT_SYNC_INTERVAL_MS = 15_000;
const DEFAULT_ACK_TIMEOUT_MS = 15_000;
const TERM_COALESCE_MS = 12;
const TERM_OUT_CHUNK_BYTES = 32 * 1024;
const TERM_WINDOW_BYTES = 256 * 1024;
const TERM_DROP_CAP_BYTES = 512 * 1024;

export function getSpokeConfigPath(opts = {}) {
  return path.join(getConfigDir(opts), "spoke.json");
}

/** Convert parsed transcript + optional meta into JSON-safe wire shape (BigInt -> string/number). */
export function serializeTranscriptForSync(cid, tr, metaEntry = null) {
  return {
    cid: String(cid),
    mtimeNs: String(tr?.mtimeNs ?? "0"),
    size: Number(tr?.size ?? 0),
    firstTsMs: tr?.firstTsMs ?? null,
    steps: Array.isArray(tr?.steps) ? tr.steps : [],
    meta: metaEntry && typeof metaEntry === "object" ? { ...metaEntry, cid: String(cid) } : null,
  };
}

/** Partition serialized transcript payloads under both item-count and serialized-byte budgets. */
export function buildUsageSyncBatches(
  serializedEntries = [],
  {
    maxBatchCount = SYNC_BATCH_SIZE,
    maxBatchBytes = MAX_SYNC_BATCH_BYTES,
    maxSingleBytes = MAX_SINGLE_TRANSCRIPT_BYTES,
  } = {},
) {
  const batches = [];
  const skippedCids = [];
  let cur = [];
  let curBytes = 0;

  for (const item of serializedEntries) {
    if (!item || typeof item !== "object") continue;
    const itemBytes = Buffer.byteLength(JSON.stringify(item), "utf8");
    if (itemBytes > maxSingleBytes) {
      skippedCids.push({ cid: String(item.cid || ""), bytes: itemBytes });
      continue;
    }
    const wouldExceedCount = cur.length >= maxBatchCount;
    const wouldExceedBytes = cur.length > 0 && curBytes + itemBytes > maxBatchBytes;
    if (wouldExceedCount || wouldExceedBytes) {
      batches.push(cur);
      cur = [];
      curBytes = 0;
    }
    cur.push(item);
    curBytes += itemBytes;
  }
  if (cur.length) batches.push(cur);
  return { batches, skippedCids };
}

function normalizeHttpBaseUrl(rawUrl) {
  const trimmed = String(rawUrl || "").trim().replace(/\/+$/, "");
  if (!trimmed) throw new Error("Hub URL is required (e.g. https://agy.example.com)");
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^wss?:\/\//i.test(trimmed)) return trimmed.replace(/^ws/i, "http");
  if (/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(trimmed)) {
    return `http://${trimmed}`;
  }
  return `https://${trimmed}`;
}

function toNodeWsUrl(hubUrl) {
  const httpBase = normalizeHttpBaseUrl(hubUrl);
  const wsBase = httpBase.replace(/^http:/i, "ws:").replace(/^https:/i, "wss:");
  return `${wsBase}/ws/node`;
}

function parseCliArgValue(argv, flag) {
  for (let i = 0; i < argv.length; i++) {
    const a = String(argv[i] || "");
    if (a === flag && i + 1 < argv.length) return String(argv[i + 1] || "");
    if (a.startsWith(`${flag}=`)) return a.slice(flag.length + 1);
  }
  return "";
}

async function promptLine(promptText) {
  if (!process.stdin.isTTY) {
    return fs.readFileSync(0, "utf8").trim();
  }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(promptText, (ans) => {
      rl.close();
      resolve(String(ans || "").trim());
    });
  });
}

export function hashPairCode(code) {
  return crypto.createHash("sha256").update(String(code || "").trim()).digest("hex");
}

function loadSpokeConfig(spokePath) {
  if (!fs.existsSync(spokePath)) {
    throw new Error(
      `Not paired yet (missing ${spokePath}). Generate a code in Hub Settings -> Devices, then run: node server.js --spoke --hub "https://<your-hub>"`,
    );
  }
  const doc = JSON.parse(fs.readFileSync(spokePath, "utf8"));
  if (!doc || typeof doc !== "object" || !doc.hubUrl || !doc.token) {
    throw new Error(`Invalid spoke configuration in ${spokePath}`);
  }
  return {
    hubUrl: normalizeHttpBaseUrl(doc.hubUrl),
    nodeId: String(doc.nodeId || ""),
    label: String(doc.label || ""),
    token: String(doc.token),
    lastPairCodeHash: typeof doc.lastPairCodeHash === "string" ? doc.lastPairCodeHash : "",
    extraHeaders:
      doc.extraHeaders && typeof doc.extraHeaders === "object" ? { ...doc.extraHeaders } : {},
  };
}

/** Pair this machine with a Hub using a single-use pairing code read from env or stdin. */
export async function runPairCli(argv = [], opts = {}) {
  const label = parseCliArgValue(argv, "--label") || "";
  const configDir = parseCliArgValue(argv, "--config-dir") || opts.configDir || "";
  const spokePath = getSpokeConfigPath({ configDir: configDir || undefined });

  let hubRaw = parseCliArgValue(argv, "--hub") || process.env.AGYREMOTE_HUB_URL || "";
  if (!hubRaw && fs.existsSync(spokePath)) {
    try {
      const existing = loadSpokeConfig(spokePath);
      if (existing.hubUrl) hubRaw = existing.hubUrl;
    } catch {
      // Ignore incomplete existing config and prompt for Hub URL below
    }
  }

  const hubUrl = normalizeHttpBaseUrl(hubRaw || (await promptLine("Hub URL (e.g. https://agy.example.com): ")));
  const pairCode =
    String(process.env.AGYREMOTE_PAIR_CODE || "").trim() ||
    (await promptLine("One-time pairing code from Settings -> Devices: "));
  if (!pairCode) {
    throw new Error("Pairing code is required");
  }

  const extraHeaders = {};
  const cfId = String(process.env.AGYREMOTE_CF_ACCESS_CLIENT_ID || "").trim();
  const cfSecret = String(process.env.AGYREMOTE_CF_ACCESS_CLIENT_SECRET || "").trim();
  if (cfId && cfSecret) {
    extraHeaders["CF-Access-Client-Id"] = cfId;
    extraHeaders["CF-Access-Client-Secret"] = cfSecret;
  }

  const fetchImpl = opts.fetchFn || globalThis.fetch;
  const res = await fetchImpl(`${hubUrl}/api/nodes/pair`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...extraHeaders,
    },
    body: JSON.stringify({
      code: pairCode,
      ...(label ? { label } : {}),
      platform: process.platform,
      arch: process.arch,
      hostname: os.hostname(),
      appVersion: opts.appVersion || "",
    }),
  });

  const text = await res.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = {};
  }
  if (!res.ok || !data?.token) {
    throw new Error(data?.error || `Pairing failed (${res.status})`);
  }

  const saved = {
    version: 1,
    hubUrl,
    nodeId: data.nodeId,
    label: data.label || label || data.nodeId,
    token: data.token,
    lastPairCodeHash: hashPairCode(pairCode),
    extraHeaders,
    pairedAt: new Date().toISOString(),
  };
  atomicWriteFileSync(spokePath, JSON.stringify(saved, null, 2) + "\n", 0o600);
  return { spokePath, ...saved };
}

/**
 * Spoke daemon runtime: runs an internal loopback server (`127.0.0.1:0` + `X-Spoke-Internal`)
 * and connects outbound to the Hub's `/ws/node` WebSocket to sync usage deltas & passive quota.
 */
export class SpokeAgent extends EventEmitter {
  constructor(opts = {}) {
    super();
    this.configDir = opts.configDir || getConfigDir(opts);
    this.spokePath = opts.spokePath || getSpokeConfigPath({ configDir: this.configDir });
    this.geminiRoot = opts.geminiRoot;
    this.projectsDir = opts.projectsDir;
    this.homeDir = opts.homeDir;
    this.statuslinePaths = opts.statuslinePaths;
    this.noTerminal = Boolean(opts.noTerminal);
    this.lockMachineConfig = Boolean(opts.lockMachineConfig);
    this.autoUpdate = Boolean(opts.autoUpdate) && !this.lockMachineConfig;
    this.repoDir = opts.repoDir || undefined;
    this.updaterFn = typeof opts.updaterFn === "function" ? opts.updaterFn : checkAndApplySpokeUpdate;
    this.onRestartExit =
      typeof opts.onRestartExit === "function" ? opts.onRestartExit : (code) => process.exit(code);
    this.syncIntervalMs =
      opts.syncIntervalMs !== undefined ? Number(opts.syncIntervalMs) : DEFAULT_SYNC_INTERVAL_MS;
    this.appVersion = opts.appVersion || "";
    this.createServerFn = typeof opts.createServerFn === "function" ? opts.createServerFn : null;
    this.skipInternalServer = Boolean(opts.skipInternalServer);

    if (opts.hubUrl && opts.token) {
      this.hubUrl = normalizeHttpBaseUrl(opts.hubUrl);
      this.token = String(opts.token);
      this.nodeId = String(opts.nodeId || this.token.split(".")[0] || "");
      this.label = String(opts.label || this.nodeId);
      this.extraHeaders = opts.extraHeaders ? { ...opts.extraHeaders } : {};
    } else {
      const loaded = loadSpokeConfig(this.spokePath);
      this.hubUrl = loaded.hubUrl;
      this.token = loaded.token;
      this.nodeId = loaded.nodeId;
      this.label = loaded.label;
      this.extraHeaders = loaded.extraHeaders;
    }

    this.internalToken = crypto.randomBytes(32).toString("hex");
    this.spokeServer = null;
    this.internalPort = null;
    this.usageStore = null;
    this.liveQuotaStore = null;
    this.registry = null;
    this.ws = null;
    this._sender = null;
    this._internalWs = null;
    this._hubSupportsTailPatch = false;

    this._remoteManifest = null;
    this._lastProjectsKey = null;
    this._lastUsageScan = null;
    this._lastScanSig = null;
    this._skippedTranscriptCids = new Set();
    this._loggedInitialSync = false;
    this._lastPushedStatuslineAtMs = null;
    this._syncTimer = null;
    this._debounceTimer = null;
    this._inventoryTimer = null;
    this._syncChain = Promise.resolve();
    this._pendingAcks = new Map();
    this._incomingHttpReqs = new Map();
    this._activeSubs = new Map();
    this._termAdapters = new Map();
    this._cachedInventory = null;
    this._initialCachePushed = false;
    this._updateInFlight = false;
    this._pendingUpdateRestart = false;
    this._updateStatus = null;
    this._boundAgyCliUpdateStatus = null;
    this._customizationsStatus = this.lockMachineConfig
      ? { bundleHash: "", syncedAt: null, fileCount: 0, locked: true, error: null }
      : readSpokeCustomizationStatus({ configDir: this.configDir });
    this._gitSha = "";
    try {
      this._gitSha = getRepoGitInfo({ repoDir: this.repoDir }).gitSha || "";
    } catch {
      this._gitSha = "";
    }
    this._stopped = false;
    this._wsOpts = opts.wsOptions && typeof opts.wsOptions === "object" ? opts.wsOptions : {};
  }

  async start() {
    this._stopped = false;
    if (!this.skipInternalServer) {
      const factory = this.createServerFn || (await import("../server.js")).createAppServer;
      this.spokeServer = factory({
        spokeMode: true,
        host: "127.0.0.1",
        port: 0,
        internalToken: this.internalToken,
        noTerminal: this.noTerminal,
        lockMachineConfig: this.lockMachineConfig,
        configDir: this.configDir,
        geminiRoot: this.geminiRoot,
        projectsDir: this.projectsDir,
        homeDir: this.homeDir,
        statuslinePaths: this.statuslinePaths,
      });
      await new Promise((resolve, reject) => {
        const srv = this.spokeServer.server;
        const onErr = (err) => reject(err);
        srv.once("error", onErr);
        srv.listen(0, "127.0.0.1", () => {
          srv.off("error", onErr);
          resolve();
        });
      });
      this.internalPort = this.spokeServer.server.address()?.port || null;
      this.usageStore = this.spokeServer.usageStore;
      this.liveQuotaStore = this.spokeServer.liveQuotaStore;
      this.registry = this.spokeServer.registry;
      if (typeof this.spokeServer.getSpokeInventory === "function") {
        this._cachedInventory = await this.spokeServer.getSpokeInventory().catch(() => null);
      }
      this._startInternalWs();
      if (this.spokeServer?.agyCliUpdater && typeof this.spokeServer.agyCliUpdater.on === "function") {
        this._boundAgyCliUpdateStatus = (st) => {
          this._sendStatusUpdate();
          if (st?.status === "updated") {
            this._scheduleInventoryPush(200);
          }
        };
        this.spokeServer.agyCliUpdater.on("status", this._boundAgyCliUpdateStatus);
      }
    } else {
      this.usageStore = new TranscriptUsageStore({
        geminiRoot: this.geminiRoot,
        projectsDir: this.projectsDir,
      });
      this.liveQuotaStore = new LiveQuotaStore({
        configDir: this.configDir,
        statuslinePaths: this.statuslinePaths,
        disableCliPolling: true,
      });
    }

    if (this.registry) {
      this.registry.on("session_event", (evt) => {
        if (evt?.type === "turn_done") {
          this.scheduleSync(200);
        }
        if (
          evt?.type === "turn_done" ||
          evt?.type === "session_deleted" ||
          evt?.type === "thread_switched" ||
          evt?.type === "session_started" ||
          evt?.type === "session_loaded" ||
          evt?.type === "permission_request" ||
          evt?.type === "permission_resolved" ||
          evt?.type === "permission_auto_approved" ||
          evt?.type === "question_request" ||
          evt?.type === "question_resolved"
        ) {
          this._scheduleInventoryPush(150);
          if (evt?.type === "turn_done" && evt.sessionId && !this.skipInternalServer) {
            void this._pushSessionTranscriptCache(evt.sessionId).catch(() => {});
          }
        }
        if (
          this._pendingUpdateRestart &&
          (evt?.type === "turn_done" || evt?.type === "turn_error" || evt?.type === "session_deleted")
        ) {
          setTimeout(() => void this._maybeApplyPendingUpdateRestart(), 50).unref?.();
        }
      });
      this.registry.on("status", () => {
        this._sendStatusUpdate();
        this._scheduleInventoryPush(200);
      });
    }

    const wsUrl = toNodeWsUrl(this.hubUrl);
    this.ws = new WsClient(wsUrl, {
      headers: {
        ...this.extraHeaders,
        Authorization: `${NODE_AUTH_SCHEME} ${this.token}`,
      },
      ...this._wsOpts,
    });
    this._sender = new PriorityWsSender(this.ws);

    this.ws.on("open", () => {
      this._sendHello();
      this.emit("connected");
    });

    this.ws.on("message", (raw, isBinary) => {
      if (isBinary) {
        const chunk = decodeTunnelBinaryChunk(raw);
        if (chunk && chunk.typeByte === TUNNEL_BIN_HTTP_REQ_CHUNK) {
          const entry = this._incomingHttpReqs.get(chunk.streamId);
          if (entry && !entry.aborted && entry.clientReq && !entry.clientReq.destroyed) {
            entry.clientReq.write(chunk.payload);
          }
        }
        return;
      }
      let msg;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (!msg || typeof msg !== "object") return;

      if (msg.type === "hub_welcome") {
        this._hubSupportsTailPatch = Boolean(msg.hubCapabilities?.tailPatch);
        if (this._internalWs?.connected) {
          this._internalWs.sendJson({
            type: "set_options",
            deltas: this._hubSupportsTailPatch,
          });
        }
        this._remoteManifest =
          msg.usageManifest && typeof msg.usageManifest === "object"
            ? { ...msg.usageManifest }
            : {};
        this._lastProjectsKey = null;
        if (msg.sharedSettings && typeof msg.sharedSettings === "object") {
          this.spokeServer?.applyHubSharedSettings?.(msg.sharedSettings);
        }
        this.emit("welcome", msg);
        void this.syncNow().catch(() => {});
        if (!this._cachedInventory?.sessions?.length) {
          this._scheduleInventoryPush(100);
        }
        if (!this._initialCachePushed && !this.skipInternalServer) {
          void this._pushInitialTranscriptCaches().catch(() => {});
        }
        if (
          this.autoUpdate &&
          !this.lockMachineConfig &&
          (msg.updateRecommended === true ||
            (msg.hubVersion && this.appVersion && isVersionBelow(this.appVersion, msg.hubVersion)))
        ) {
          void this._handleUpdateCheck({ forceRestart: false, reason: "hub_outdated" });
        }
        if (
          !this.lockMachineConfig &&
          msg.latestAgyVersion &&
          this.spokeServer?.triggerAgyCliUpdate
        ) {
          const st = this.spokeServer.getAgyCliUpdateStatus?.();
          const curVer =
            st?.diskVersion || st?.runningVersion || this.registry?.getPrimaryStatus?.()?.version || "";
          if (
            (st?.intervalHours ?? 6) > 0 &&
            !st?.envDisabled &&
            (!curVer || isVersionBelow(curVer, msg.latestAgyVersion))
          ) {
            void this.spokeServer
              .triggerAgyCliUpdate({ manual: false, apply: true, reason: "hub_welcome" })
              .catch(() => {});
          }
        }
        return;
      }

      if (msg.type === "node_update_check") {
        if (this.autoUpdate && !this.lockMachineConfig) {
          void this._handleUpdateCheck({
            forceRestart: Boolean(msg.forceRestart),
            reason: "hub_manual",
          });
        }
        return;
      }

      if (msg.type === "node_acp_restart") {
        void this._handleNodeAcpRestart(msg);
        return;
      }

      if (msg.type === "node_agy_update") {
        if (!this._stopped && !this.lockMachineConfig && this.spokeServer?.triggerAgyCliUpdate) {
          void this.spokeServer
            .triggerAgyCliUpdate({
              manual: msg.manual !== false,
              apply: true,
              forceRestart: Boolean(msg.forceRestart),
              reason: msg.manual === false ? "hub_broadcast" : "hub_manual",
            })
            .catch(() => {});
        }
        return;
      }

      if (msg.type === "customizations_sync") {
        void this._handleCustomizationsSync(msg);
        return;
      }

      if (msg.type === "http_req_head") {
        this._handleHttpReqHead(msg);
        return;
      }

      if (msg.type === "http_req_end") {
        this._handleHttpReqEnd(msg);
        return;
      }

      if (msg.type === "http_abort") {
        this._handleHttpAbort(msg);
        return;
      }

      if (msg.type === "settings_sync" && msg.settings && typeof msg.settings === "object") {
        this.spokeServer?.applyHubSharedSettings?.(msg.settings);
        this._sendStatusUpdate();
        return;
      }

      if (msg.type === "machine_config_update") {
        const mcPatch =
          msg.patch && typeof msg.patch === "object"
            ? msg.patch
            : msg.machineConfig && typeof msg.machineConfig === "object"
              ? msg.machineConfig
              : null;
        if (mcPatch) {
          void this._handleMachineConfigUpdate(mcPatch);
        }
        return;
      }

      if (msg.type === "node_subscribe") {
        this._handleNodeSubscribe(msg);
        return;
      }

      if (msg.type === "term_open") {
        this._handleTermOpen(msg);
        return;
      }

      if (msg.type === "term_in") {
        this._handleTermIn(msg);
        return;
      }

      if (msg.type === "term_resize") {
        this._handleTermResize(msg);
        return;
      }

      if (msg.type === "term_signal") {
        this._handleTermSignal(msg);
        return;
      }

      if (msg.type === "term_clear") {
        this._handleTermClear(msg);
        return;
      }

      if (msg.type === "term_restart") {
        this._handleTermRestart(msg);
        return;
      }

      if (msg.type === "term_close") {
        this._handleTermClose(msg);
        return;
      }

      if (msg.type === "term_ack") {
        this._handleTermAck(msg);
        return;
      }

      if (msg.type === "usage_sync_ack" && msg.batchId) {
        const pending = this._pendingAcks.get(msg.batchId);
        if (pending) {
          this._pendingAcks.delete(msg.batchId);
          clearTimeout(pending.timer);
          if (msg.ok) pending.resolve(msg);
          else pending.reject(new Error(msg.error || "usage_sync rejected"));
        }
      }
    });

    this.ws.on("auth_rejected", (info) => {
      this._sender?.clear();
      this._detachAllTermAdapters();
      this._abortAllIncomingHttpReqs("Node authentication rejected by Hub", 401);
      this._rejectAllAcks(new Error("Node authentication rejected by Hub"));
      this.emit("auth_rejected", info);
    });

    this.ws.on("close", (info) => {
      this._sender?.clear();
      this._detachAllTermAdapters();
      this._abortAllIncomingHttpReqs("Node tunnel disconnected", 502);
      this._rejectAllAcks(new Error("Node tunnel disconnected"));
      this.emit("disconnected", info);
    });

    this.ws.on("error", (err) => {
      this.emit("tunnel_error", err);
    });

    this.ws.connect();

    if (this.syncIntervalMs > 0) {
      this._syncTimer = setInterval(() => {
        if (!this._stopped && this.ws?.connected && this._remoteManifest !== null) {
          void this.syncNow().catch(() => {});
        }
      }, this.syncIntervalMs);
      this._syncTimer.unref?.();
    }

    return this;
  }

  _buildMachineConfig() {
    try {
      const cfg = loadConfig({ configDir: this.configDir });
      const cliSnap = readCliSettingsSnapshot({ geminiRoot: this.geminiRoot });
      return {
        agyBin: cfg.agyBin || "",
        opencodeBin: cfg.opencodeBin || "",
        defaultCwd: cfg.defaultCwd || "",
        sandbox: Boolean(cfg.sandbox),
        opencodeEnabled: Boolean(cfg.opencodeEnabled),
        opencodeDetected: isExecutableFile(resolveOpenCodeBinary(cfg.opencodeBin)),
        cliToolPermission: cliSnap.parseError ? "" : cliSnap.toolPermission,
        allowNonWorkspaceAccess: Boolean(cliSnap.allowNonWorkspaceAccess),
        useG1Credits: Boolean(cliSnap.useG1Credits),
        disableTelemetry: Boolean(cfg.disableTelemetry),
        dangerouslySkipPermissions: Boolean(cfg.dangerouslySkipPermissions),
      };
    } catch {
      return {};
    }
  }

  _sendHello() {
    if (!this.ws?.connected) return;
    const helloPayload = {
      type: "node_hello",
      platform: process.platform,
      arch: process.arch,
      hostname: os.hostname(),
      appVersion: this.appVersion,
      gitSha: this._gitSha,
      providers: this.registry?.getProvidersStatusMap?.() || {},
      usageScan: this._buildCurrentUsageScan(),
      machineConfig: this._buildMachineConfig(),
      updateStatus: this._updateStatus,
      agyCliUpdateStatus: this.spokeServer?.getAgyCliUpdateStatus?.() || null,
      ...(this._customizationsStatus ? { customizationsStatus: this._customizationsStatus } : {}),
      capabilities: {
        noTerminal: this.noTerminal,
        lockMachineConfig: this.lockMachineConfig,
        terminalMux: true,
        autoUpdate: this.autoUpdate,
        customizationsSync: true,
        agyCliUpdate: true,
        mcpManagement: true,
      },
      ...(this._cachedInventory ? { inventory: this._cachedInventory } : {}),
    };
    if (this._sender) this._sender.sendRealtime(helloPayload);
    else this.ws.sendJson(helloPayload);
    if (!this._cachedInventory && typeof this.spokeServer?.getSpokeInventory === "function") {
      this._scheduleInventoryPush(10);
    }
  }

  _buildCurrentUsageScan() {
    if (this._lastUsageScan) return this._lastUsageScan;
    try {
      const state = this.usageStore?.getRawState?.();
      if (state?.usageScan) {
        this._lastUsageScan = state.usageScan;
      }
    } catch {
      // Ignore scan error during early hello
    }
    return this._lastUsageScan;
  }

  _sendStatusUpdate() {
    if (this._stopped || !this.ws?.connected) return;
    const payload = {
      type: "node_status_update",
      gitSha: this._gitSha,
      providers: this.registry?.getProvidersStatusMap?.() || {},
      usageScan: this._buildCurrentUsageScan(),
      machineConfig: this._buildMachineConfig(),
      updateStatus: this._updateStatus,
      agyCliUpdateStatus: this.spokeServer?.getAgyCliUpdateStatus?.() || null,
      ...(this._customizationsStatus ? { customizationsStatus: this._customizationsStatus } : {}),
    };
    if (this._sender) this._sender.sendRealtime(payload);
    else this.ws.sendJson(payload);
  }

  _isBusyForRestart() {
    if (this.spokeServer?.hasAnyBusySession?.()) return true;
    if (this._termAdapters.size > 0) return true;
    if (this._incomingHttpReqs.size > 0) return true;
    return false;
  }

  async _performUpdateRestart() {
    if (this._stopped) return;
    this._pendingUpdateRestart = false;
    this._updateStatus = {
      ...(this._updateStatus || {}),
      status: "restarting",
      checkedAt: new Date().toISOString(),
    };
    this._sendStatusUpdate();
    await new Promise((r) => setTimeout(r, 60));
    await this.shutdown();
    this.onRestartExit(SPOKE_RESTART_EXIT_CODE);
  }

  async _maybeApplyPendingUpdateRestart() {
    if (!this._pendingUpdateRestart || this._stopped) return;
    if (this._isBusyForRestart()) return;
    await this._performUpdateRestart();
  }

  async _handleUpdateCheck({ forceRestart = false } = {}) {
    if (this._stopped || !this.autoUpdate || this.lockMachineConfig) return null;
    if (this._updateInFlight) return null;
    this._updateInFlight = true;
    this._updateStatus = {
      ...(this._updateStatus || {}),
      status: "checking",
      checkedAt: new Date().toISOString(),
      error: null,
    };
    this._sendStatusUpdate();

    let res = null;
    try {
      res = await Promise.resolve(
        this.updaterFn({ repoDir: this.repoDir, configDir: this.configDir }),
      );
    } catch (err) {
      res = {
        ok: false,
        updated: false,
        status: "error",
        error: String(err?.message || err || "Update failed"),
        checkedAt: new Date().toISOString(),
      };
    } finally {
      this._updateInFlight = false;
    }

    if (this._stopped) return res;
    if (res?.shortSha || res?.currentSha) {
      this._gitSha = String(res.shortSha || res.currentSha).slice(0, 7);
    }
    this._updateStatus = {
      status: String(res?.status || (res?.updated ? "updated_pending_restart" : "up_to_date")),
      checkedAt: res?.checkedAt || new Date().toISOString(),
      currentSha: String(res?.currentSha || ""),
      targetSha: String(res?.targetSha || ""),
      error: res?.error ? String(res.error) : null,
    };
    this.emit("update_result", res);

    if (res?.updated) {
      if (!forceRestart && this._isBusyForRestart()) {
        this._pendingUpdateRestart = true;
        this._updateStatus.status = "updated_pending_restart";
        this._sendStatusUpdate();
      } else {
        await this._performUpdateRestart();
      }
    } else {
      this._sendStatusUpdate();
    }
    return res;
  }

  async _handleNodeAcpRestart(msg) {
    if (this._stopped || !this.spokeServer?.restartAcpProviders) return;
    const provider = msg?.provider === "agy" || msg?.provider === "opencode" ? msg.provider : "all";
    const force = Boolean(msg?.force);
    try {
      await this.spokeServer.restartAcpProviders({ provider, force });
    } catch {
      // Errors surface via provider status event
    }
    this._sendStatusUpdate();
    this._scheduleInventoryPush(100);
  }

  async _handleCustomizationsSync(msg) {
    if (this._stopped) return null;
    if (this.lockMachineConfig) {
      this._customizationsStatus = {
        ...(this._customizationsStatus || {}),
        locked: true,
        error: "Blocked by --lock-machine-config",
      };
      this._sendStatusUpdate();
      return null;
    }
    try {
      const res = applyGlobalCustomizationsBundle(msg?.bundle, {
        homeDir: this.homeDir,
        geminiRoot: this.geminiRoot,
        configDir: this.configDir,
      });
      this._customizationsStatus = {
        bundleHash: res.bundleHash,
        syncedAt: res.syncedAt,
        fileCount: res.fileCount,
        written: res.written,
        deleted: res.deleted,
        backedUpGeminiMd: Boolean(res.backedUpGeminiMd),
        locked: false,
        error: null,
      };
      this.emit("customizations_synced", res);
      this._sendStatusUpdate();
      if (res.written > 0 || res.deleted > 0) {
        this._scheduleInventoryPush(150);
      }
      return res;
    } catch (err) {
      this._customizationsStatus = {
        ...(this._customizationsStatus || {}),
        locked: false,
        error: String(err?.message || err || "Sync failed").slice(0, 200),
      };
      this._sendStatusUpdate();
      return null;
    }
  }

  _startInternalWs() {
    if (this._stopped || !this.internalPort || this.skipInternalServer) return;
    if (this._internalWs) {
      this._internalWs.stop(1000, "Restarting internal WS");
      this._internalWs = null;
    }
    const internalWs = new WsClient(`ws://127.0.0.1:${this.internalPort}/ws/acp`, {
      headers: {
        "x-spoke-internal": this.internalToken,
      },
    });
    internalWs.on("open", () => {
      if (this._hubSupportsTailPatch) {
        internalWs.sendJson({
          type: "set_options",
          deltas: true,
        });
      }
      for (const sub of this._activeSubs.values()) {
        internalWs.sendJson({
          type: "subscribe_add",
          sessionId: sub.sessionId,
          cwd: sub.cwd || "",
          provider: sub.provider || null,
        });
      }
    });
    internalWs.on("message", (raw, isBinary) => {
      if (isBinary) return;
      let evt;
      try {
        evt = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (!evt || typeof evt !== "object" || typeof evt.type !== "string" || !evt.type) return;
      if (evt.type === "acp_status") return;

      if (this.ws?.connected && this._sender) {
        this._sender.sendRealtime({ type: "node_event", event: evt });
      }
      if (
        evt.type === "turn_done" ||
        evt.type === "turn_error" ||
        evt.type === "session_deleted" ||
        evt.type === "thread_switched" ||
        evt.type === "thread_updated" ||
        evt.type === "session_started" ||
        evt.type === "session_loaded" ||
        evt.type === "permission_request" ||
        evt.type === "permission_resolved" ||
        evt.type === "permission_auto_approved" ||
        evt.type === "question_request" ||
        evt.type === "question_resolved" ||
        (evt.type === "session_update" && evt.updateKind === "session_info")
      ) {
        this._scheduleInventoryPush(150);
        if (evt.type === "turn_done" && evt.sessionId) {
          void this._pushSessionTranscriptCache(evt.sessionId).catch(() => {});
        }
      }
      if (
        this._pendingUpdateRestart &&
        (evt.type === "turn_done" || evt.type === "turn_error" || evt.type === "session_deleted")
      ) {
        setTimeout(() => void this._maybeApplyPendingUpdateRestart(), 50).unref?.();
      }
    });
    internalWs.on("error", () => {});
    internalWs.connect();
    this._internalWs = internalWs;
  }

  _scheduleInventoryPush(delayMs = 150) {
    if (this._stopped || this.skipInternalServer || typeof this.spokeServer?.getSpokeInventory !== "function") {
      return;
    }
    if (this._inventoryTimer) clearTimeout(this._inventoryTimer);
    this._inventoryTimer = setTimeout(() => {
      this._inventoryTimer = null;
      void this._pushInventory().catch(() => {});
    }, delayMs);
    this._inventoryTimer.unref?.();
  }

  async _pushInventory({ triggerCache = true } = {}) {
    if (this._stopped || typeof this.spokeServer?.getSpokeInventory !== "function") return null;
    const inv = await this.spokeServer.getSpokeInventory();
    this._cachedInventory = inv;
    if (this.ws?.connected && this._sender) {
      this._sender.sendRealtime({ type: "inventory_update", inventory: inv });
    }
    if (
      triggerCache &&
      !this._initialCachePushed &&
      !this.skipInternalServer &&
      Array.isArray(inv?.sessions) &&
      inv.sessions.length > 0
    ) {
      void this._pushInitialTranscriptCaches().catch(() => {});
    }
    return inv;
  }

  async _fetchInternalJson(reqPath, maxBytes = 4 * 1024 * 1024) {
    if (!this.internalPort) return null;
    return new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: "127.0.0.1",
          port: this.internalPort,
          method: "GET",
          path: reqPath,
          headers: {
            "x-spoke-internal": this.internalToken,
          },
        },
        (res) => {
          const chunks = [];
          let total = 0;
          res.on("data", (c) => {
            total += c.length;
            if (total > maxBytes) {
              req.destroy(new Error("Internal JSON too large"));
              return;
            }
            chunks.push(c);
          });
          res.on("end", () => {
            if ((res.statusCode || 0) >= 400) {
              resolve(null);
              return;
            }
            try {
              resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
            } catch {
              resolve(null);
            }
          });
          res.on("error", reject);
        },
      );
      req.on("error", reject);
      req.end();
    });
  }

  async _pushSessionTranscriptCache(sessionId) {
    if (this._stopped || !this.ws?.connected || !this._sender || !this.internalPort || !sessionId) return;
    const payload = await this._fetchInternalJson(
      `/api/sessions/${encodeURIComponent(String(sessionId))}/history?limit=50`,
    );
    if (!payload || typeof payload !== "object" || payload.source === "offline_cache") return;
    if (this.ws?.connected && this._sender) {
      this._sender.sendBulkJson({
        type: "transcript_cache_push",
        sessionId: String(sessionId),
        payload,
      });
    }
  }

  async _pushInitialTranscriptCaches() {
    if (this._stopped || !this.ws?.connected || !this.internalPort) return;
    const inv = this._cachedInventory?.sessions?.length
      ? this._cachedInventory
      : await this._pushInventory({ triggerCache: false }).catch(() => null);
    const list = Array.isArray(inv?.sessions) ? inv.sessions : [];
    if (!list.length) return;
    this._initialCachePushed = true;
    const topFive = list
      .filter((s) => s?.sessionId && !s.archived)
      .sort(
        (a, b) =>
          (Number(b.updatedAtMs) || Date.parse(b.updatedAt || 0) || 0) -
          (Number(a.updatedAtMs) || Date.parse(a.updatedAt || 0) || 0),
      )
      .slice(0, 5);
    for (const s of topFive) {
      if (this._stopped || !this.ws?.connected) break;
      await this._pushSessionTranscriptCache(s.sessionId).catch(() => {});
    }
  }

  async _handleMachineConfigUpdate(patch) {
    if (this.lockMachineConfig || typeof this.spokeServer?.applyHubMachineConfig !== "function") {
      return;
    }
    try {
      await this.spokeServer.applyHubMachineConfig(patch);
      this._sendStatusUpdate();
      this._scheduleInventoryPush(150);
    } catch {
      // Locked or invalid patch — status stays authoritative
    }
  }

  _handleNodeSubscribe(msg) {
    const sid = msg?.sessionId ? String(msg.sessionId) : "";
    if (!sid) return;
    if (msg.action === "remove") {
      this._activeSubs.delete(sid);
      if (this._internalWs?.connected) {
        this._internalWs.sendJson({ type: "subscribe_remove", sessionId: sid });
      }
      return;
    }
    const sub = {
      sessionId: sid,
      cwd: msg.cwd ? String(msg.cwd) : "",
      provider: msg.provider ? String(msg.provider) : null,
    };
    this._activeSubs.set(sid, sub);
    if (this._internalWs?.connected) {
      this._internalWs.sendJson({ type: "subscribe_add", ...sub });
    }
  }

  _abortAllIncomingHttpReqs(reason = "Tunnel aborted", status = 502) {
    for (const [streamId, entry] of this._incomingHttpReqs.entries()) {
      this._incomingHttpReqs.delete(streamId);
      entry.aborted = true;
      try {
        entry.clientReq?.destroy(new Error(reason));
      } catch {
        // Ignore destroy failure
      }
    }
    void status;
  }

  _handleHttpReqHead(msg) {
    const streamId = Number(msg?.streamId || 0);
    if (!streamId) return;
    if (!this.internalPort || this.skipInternalServer) {
      this._sender?.sendRealtime({
        type: "http_abort",
        streamId,
        status: 503,
        error: "Spoke internal HTTP server is unavailable",
      });
      return;
    }
    const method = String(msg.method || "GET").toUpperCase();
    const rawPath = String(msg.path || "/");
    let parsedPath = "/";
    try {
      parsedPath = new URL(rawPath, "http://127.0.0.1").pathname;
    } catch {
      parsedPath = rawPath.split("?")[0];
    }
    if (!isAllowedSpokeHttpRoute(method, parsedPath)) {
      this._sender?.sendRealtime({
        type: "http_abort",
        streamId,
        status: 403,
        error: `Route forbidden across node tunnel: ${method} ${parsedPath}`,
      });
      return;
    }

    const reqHeaders = sanitizeForwardRequestHeaders(msg.headers || {});
    reqHeaders["x-spoke-internal"] = this.internalToken;

    const entry = { streamId, method, path: parsedPath, clientReq: null, aborted: false };
    this._incomingHttpReqs.set(streamId, entry);

    const clientReq = http.request(
      {
        host: "127.0.0.1",
        port: this.internalPort,
        method,
        path: rawPath,
        headers: reqHeaders,
      },
      (inRes) => {
        if (entry.aborted) {
          inRes.resume();
          return;
        }
        const status = Number(inRes.statusCode || 200);
        this._sender?.sendRealtime({
          type: "http_res_head",
          streamId,
          status,
          headers: sanitizeForwardResponseHeaders(inRes.headers),
        });
        inRes.on("data", (chunk) => {
          if (entry.aborted || !this.ws?.connected) return;
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          for (let off = 0; off < buf.length; off += TUNNEL_CHUNK_BYTES) {
            const slice = buf.subarray(off, Math.min(off + TUNNEL_CHUNK_BYTES, buf.length));
            this._sender?.sendBulkBinary(encodeTunnelBinaryChunk(TUNNEL_BIN_HTTP_RES_CHUNK, streamId, slice));
          }
        });
        inRes.on("end", () => {
          this._incomingHttpReqs.delete(streamId);
          if (!entry.aborted) {
            this._sender?.sendBulkJson({ type: "http_res_end", streamId });
            if (
              status < 400 &&
              (method === "POST" || method === "DELETE" || method === "PATCH") &&
              (parsedPath === "/api/workspaces" || parsedPath.startsWith("/api/sessions"))
            ) {
              this._scheduleInventoryPush(150);
            }
          }
          if (this._pendingUpdateRestart) {
            setTimeout(() => void this._maybeApplyPendingUpdateRestart(), 50).unref?.();
          }
        });
        inRes.on("error", (err) => {
          this._incomingHttpReqs.delete(streamId);
          if (!entry.aborted) {
            entry.aborted = true;
            this._sender?.sendRealtime({
              type: "http_abort",
              streamId,
              status: 502,
              error: err?.message || "Spoke response stream failed",
            });
          }
        });
      },
    );
    entry.clientReq = clientReq;
    clientReq.on("error", (err) => {
      this._incomingHttpReqs.delete(streamId);
      if (!entry.aborted) {
        entry.aborted = true;
        this._sender?.sendRealtime({
          type: "http_abort",
          streamId,
          status: 502,
          error: err?.message || "Spoke internal request failed",
        });
      }
    });
  }

  _handleHttpReqEnd(msg) {
    const streamId = Number(msg?.streamId || 0);
    const entry = this._incomingHttpReqs.get(streamId);
    if (entry && !entry.aborted && entry.clientReq && !entry.clientReq.destroyed) {
      entry.clientReq.end();
    }
  }

  _handleHttpAbort(msg) {
    const streamId = Number(msg?.streamId || 0);
    const entry = this._incomingHttpReqs.get(streamId);
    if (entry) {
      entry.aborted = true;
      this._incomingHttpReqs.delete(streamId);
      try {
        entry.clientReq?.destroy(new Error(msg.reason || "Aborted by Hub"));
      } catch {
        // Ignore
      }
    }
  }

  _detachTermAdapter(channelId) {
    const entry = this._termAdapters.get(channelId);
    if (!entry) return;
    this._termAdapters.delete(channelId);
    if (entry.flushTimer) {
      clearTimeout(entry.flushTimer);
      entry.flushTimer = null;
    }
    entry.outBuf = Buffer.alloc(0);
    if (entry.adapter) {
      entry.adapter.closed = true;
      try {
        entry.session?.detach?.(entry.adapter);
      } catch {
        // Ignore detach failure
      }
    }
    if (this._pendingUpdateRestart) {
      setTimeout(() => void this._maybeApplyPendingUpdateRestart(), 50).unref?.();
    }
  }

  _detachAllTermAdapters() {
    for (const cid of [...this._termAdapters.keys()]) {
      this._detachTermAdapter(cid);
    }
  }

  _queueTermOutput(entry, chunk) {
    if (!chunk?.length || entry.adapter?.closed) return;
    entry.outBuf = entry.outBuf.length ? Buffer.concat([entry.outBuf, chunk]) : chunk;
    if (entry.outBuf.length > TERM_DROP_CAP_BYTES) {
      const excess = entry.outBuf.length - TERM_DROP_CAP_BYTES;
      let cut = excess;
      // Align cut index onto a valid UTF-8 leading byte to avoid splitting codepoints at the drop seam
      while (cut < entry.outBuf.length && (entry.outBuf[cut] & 0xc0) === 0x80) {
        cut += 1;
      }
      entry.outBuf = entry.outBuf.subarray(cut);
      entry.droppedBytes += cut;
    }
    if (
      !entry.flushTimer &&
      entry.inFlightBytes < TERM_WINDOW_BYTES &&
      entry.outBuf.length < 1024 &&
      entry.droppedBytes === 0
    ) {
      this._flushTermOutput(entry);
      return;
    }
    if (entry.outBuf.length >= TERM_OUT_CHUNK_BYTES && entry.inFlightBytes < TERM_WINDOW_BYTES) {
      if (entry.flushTimer) {
        clearTimeout(entry.flushTimer);
        entry.flushTimer = null;
      }
      this._flushTermOutput(entry);
      return;
    }
    if (!entry.flushTimer) {
      entry.flushTimer = setTimeout(() => {
        entry.flushTimer = null;
        this._flushTermOutput(entry);
      }, TERM_COALESCE_MS);
      entry.flushTimer.unref?.();
    }
  }

  _flushTermOutput(entry, { drainWindow = false } = {}) {
    if (!entry || entry.adapter?.closed || this._stopped || this._sender !== entry.sender || !this.ws?.connected) {
      return;
    }
    if (entry.flushTimer) {
      clearTimeout(entry.flushTimer);
      entry.flushTimer = null;
    }
    if (entry.droppedBytes > 0 && (drainWindow || entry.inFlightBytes < TERM_WINDOW_BYTES)) {
      const notice = Buffer.from(
        `\r\n\x1b[33m[output truncated: ${entry.droppedBytes} bytes dropped under backpressure]\x1b[0m\r\n`,
        "utf8",
      );
      entry.droppedBytes = 0;
      entry.sender.sendTermBinary(encodeTunnelBinaryChunk(TUNNEL_BIN_TERM_OUT, entry.channelId, notice));
      entry.inFlightBytes += notice.length;
    }
    while (entry.outBuf.length > 0 && (drainWindow || entry.inFlightBytes < TERM_WINDOW_BYTES)) {
      const end = Math.min(TERM_OUT_CHUNK_BYTES, entry.outBuf.length);
      const slice = entry.outBuf.subarray(0, end);
      entry.outBuf = entry.outBuf.subarray(end);
      entry.sender.sendTermBinary(encodeTunnelBinaryChunk(TUNNEL_BIN_TERM_OUT, entry.channelId, slice));
      entry.inFlightBytes += slice.length;
    }
  }

  _handleTermOpen(msg) {
    const channelId = Number(msg?.channelId || 0);
    if (!channelId) return;
    this._detachTermAdapter(channelId);
    const sender = this._sender;
    if (!sender || !this.ws?.connected) return;

    if (this.noTerminal) {
      sender.sendRealtime({
        type: "term_error",
        channelId,
        code: 4403,
        status: 403,
        error: "Terminal is disabled on this spoke (--no-terminal)",
      });
      return;
    }
    if (this.skipInternalServer || !this.spokeServer?.terminals) {
      sender.sendRealtime({
        type: "term_error",
        channelId,
        code: 4503,
        status: 503,
        error: "Spoke terminal manager unavailable",
      });
      return;
    }

    const clampInt = (raw, min, max, fallback) => {
      const n = Math.round(Number(raw));
      return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
    };
    const cols = clampInt(msg.cols, 20, 500, 100);
    const rows = clampInt(msg.rows, 5, 500, 30);
    const rawCwd = typeof msg.cwd === "string" ? msg.cwd.trim() : "";
    const resolvedCwd = rawCwd || this.spokeServer.getDefaultTerminalCwd?.() || os.homedir();

    let ptySession;
    try {
      ptySession = this.spokeServer.terminals.getOrCreate(resolvedCwd, { cols, rows });
    } catch (err) {
      sender.sendRealtime({
        type: "term_error",
        channelId,
        code: Number(err?.wsCode || (err?.statusCode === 429 ? 4429 : 4500)),
        status: Number(err?.statusCode || 500),
        error: String(err?.message || "Failed to start spoke terminal"),
      });
      return;
    }

    const entry = {
      channelId,
      session: ptySession,
      sender,
      outBuf: Buffer.alloc(0),
      flushTimer: null,
      inFlightBytes: 0,
      droppedBytes: 0,
      adapter: null,
    };
    const agent = this;
    const adapter = {
      closed: false,
      sendJson(obj) {
        if (adapter.closed || agent._stopped || agent._sender !== sender || !agent.ws?.connected) {
          return false;
        }
        if (!obj || typeof obj !== "object") return false;
        if (obj.type === "ready") {
          sender.sendTermJson({
            type: "term_ready",
            channelId,
            cwd: String(obj.cwd || ""),
            cols: Number(obj.cols || cols),
            rows: Number(obj.rows || rows),
            scrollback: typeof obj.scrollback === "string" ? obj.scrollback : "",
            exited: Boolean(obj.exited),
            exitCode: obj.exitCode ?? null,
            backend: typeof obj.backend === "string" ? obj.backend : "pty",
          });
          return true;
        }
        if (obj.type === "output") {
          const chunk = Buffer.from(String(obj.data || ""), "utf8");
          if (chunk.length) agent._queueTermOutput(entry, chunk);
          return true;
        }
        if (obj.type === "exit") {
          agent._flushTermOutput(entry, { drainWindow: true });
          sender.sendTermJson({
            type: "term_exit",
            channelId,
            code: obj.code ?? 0,
          });
          return true;
        }
        if (obj.type === "error") {
          agent._flushTermOutput(entry, { drainWindow: true });
          agent._detachTermAdapter(channelId);
          sender.sendTermJson({
            type: "term_error",
            channelId,
            code: Number(obj.code || 4500),
            error: String(obj.error || "Terminal process error"),
          });
          return true;
        }
        return false;
      },
    };
    entry.adapter = adapter;
    this._termAdapters.set(channelId, entry);
    ptySession.attach(adapter, { cols, rows });
  }

  _handleTermIn(msg) {
    const entry = this._termAdapters.get(Number(msg?.channelId || 0));
    if (!entry || entry.adapter?.closed) return;
    entry.session.write(msg.data || "");
  }

  _handleTermResize(msg) {
    const entry = this._termAdapters.get(Number(msg?.channelId || 0));
    if (!entry || entry.adapter?.closed) return;
    const cols = Math.max(20, Math.min(500, Math.round(Number(msg.cols || 100)) || 100));
    const rows = Math.max(5, Math.min(500, Math.round(Number(msg.rows || 30)) || 30));
    entry.session.resize(cols, rows);
  }

  _handleTermSignal(msg) {
    const entry = this._termAdapters.get(Number(msg?.channelId || 0));
    if (!entry || entry.adapter?.closed) return;
    entry.session.signal(msg.sig || "SIGINT");
  }

  _handleTermClear(msg) {
    const entry = this._termAdapters.get(Number(msg?.channelId || 0));
    if (!entry || entry.adapter?.closed) return;
    entry.session.clearScrollback();
  }

  _handleTermRestart(msg) {
    const entry = this._termAdapters.get(Number(msg?.channelId || 0));
    if (!entry || entry.adapter?.closed) return;
    if (entry.flushTimer) {
      clearTimeout(entry.flushTimer);
      entry.flushTimer = null;
    }
    entry.outBuf = Buffer.alloc(0);
    entry.droppedBytes = 0;
    entry.session.restart();
  }

  _handleTermClose(msg) {
    const cid = Number(msg?.channelId || 0);
    if (cid) this._detachTermAdapter(cid);
  }

  _handleTermAck(msg) {
    const entry = this._termAdapters.get(Number(msg?.channelId || 0));
    if (!entry || entry.adapter?.closed) return;
    const acked = Math.max(0, Number(msg?.bytes || 0));
    entry.inFlightBytes = Math.max(0, entry.inFlightBytes - acked);
    if (entry.outBuf.length > 0 || entry.droppedBytes > 0) {
      this._flushTermOutput(entry);
    }
  }

  _rejectAllAcks(err) {
    for (const [id, pending] of this._pendingAcks.entries()) {
      clearTimeout(pending.timer);
      this._pendingAcks.delete(id);
      pending.reject(err);
    }
  }

  _sendUsageSyncBatch(payload) {
    if (!this.ws?.connected) {
      return Promise.reject(new Error("Node tunnel is not connected"));
    }
    const batchId = `b_${crypto.randomBytes(6).toString("hex")}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this._pendingAcks.delete(batchId);
        reject(new Error("usage_sync ack timed out"));
      }, DEFAULT_ACK_TIMEOUT_MS);
      timer.unref?.();
      this._pendingAcks.set(batchId, { resolve, reject, timer });
      const msg = {
        type: "usage_sync",
        batchId,
        ...payload,
      };
      const ok = this._sender ? this._sender.sendBulkJson(msg) : this.ws.sendJson(msg);
      if (!ok) {
        clearTimeout(timer);
        this._pendingAcks.delete(batchId);
        reject(new Error("Failed to write usage_sync frame"));
      }
    });
  }

  scheduleSync(delayMs = 200) {
    if (this._stopped) return;
    if (this._debounceTimer) clearTimeout(this._debounceTimer);
    this._debounceTimer = setTimeout(() => {
      this._debounceTimer = null;
      void this.syncNow().catch(() => {});
    }, delayMs);
    this._debounceTimer.unref?.();
  }

  syncNow() {
    this._syncChain = this._syncChain
      .catch(() => {})
      .then(() => this._performSync());
    return this._syncChain;
  }

  async _performSync() {
    if (this._stopped || !this.ws?.connected || !this.usageStore) return null;
    const manifest = this._remoteManifest || {};
    const { rawTranscripts, meta, projectsById, usageScan } = this.usageStore.getRawState();

    if (!this._loggedInitialSync) {
      this._loggedInitialSync = true;
      const rootDesc = usageScan?.brainRoot || this.usageStore.geminiRoot;
      if (usageScan?.readError) {
        console.warn(`Usage scan warning in ${rootDesc}: ${usageScan.readError}`);
      } else {
        console.log(`Synced ${rawTranscripts.size} chat(s) from ${rootDesc}`);
      }
    }

    const changedEntries = [];
    const sigByCid = new Map();
    for (const [cid, tr] of rawTranscripts.entries()) {
      const sig = `${String(tr.mtimeNs)}:${Number(tr.size)}`;
      if (manifest[cid] !== sig) {
        changedEntries.push([cid, tr, sig]);
        sigByCid.set(cid, sig);
      }
    }

    // Never emit destructive deletions when brain readdir hit a transient read error;
    // skip CIDs already marked :deleted in Hub manifest so tombstones are only sent once.
    const deletedCids = [];
    if (!usageScan?.readError) {
      for (const oldCid of Object.keys(manifest)) {
        if (String(manifest[oldCid] || "").endsWith(":deleted")) continue;
        if (!rawTranscripts.has(oldCid)) {
          deletedCids.push(oldCid);
        }
      }
      for (const skipCid of [...this._skippedTranscriptCids]) {
        if (!rawTranscripts.has(skipCid)) {
          this._skippedTranscriptCids.delete(skipCid);
        }
      }
    }

    const projectsList = [...projectsById.values()].map((p) => ({
      id: p.id,
      name: p.name,
      workspace_uris: Array.isArray(p.workspace_uris) ? p.workspace_uris : [],
    }));
    const projectsKey = JSON.stringify(projectsList);
    const projectsChanged = projectsKey !== this._lastProjectsKey;

    const serializedEntries = changedEntries.map(([cid, tr]) =>
      serializeTranscriptForSync(cid, tr, meta.get(cid) || null),
    );
    const { batches, skippedCids } = buildUsageSyncBatches(serializedEntries);
    const includedCids = new Set();
    for (const b of batches) {
      for (const item of b) includedCids.add(item.cid);
    }
    for (const cid of includedCids) {
      this._skippedTranscriptCids.delete(cid);
    }
    for (const skip of skippedCids) {
      console.warn(
        `Skipping oversized transcript ${skip.cid} (${skip.bytes} bytes > ${MAX_SINGLE_TRANSCRIPT_BYTES} byte limit)`,
      );
      if (skip.cid) this._skippedTranscriptCids.add(skip.cid);
      if (sigByCid.has(skip.cid)) {
        manifest[skip.cid] = sigByCid.get(skip.cid);
      }
    }

    this._lastUsageScan =
      usageScan && typeof usageScan === "object"
        ? { ...usageScan, skippedTranscriptCount: this._skippedTranscriptCids.size }
        : this._skippedTranscriptCids.size > 0
          ? { skippedTranscriptCount: this._skippedTranscriptCids.size }
          : null;
    const scanSig = JSON.stringify(this._lastUsageScan);
    const scanChanged = scanSig !== this._lastScanSig;
    const metaExtras = [];
    const seenExtraMeta = new Set();
    for (const cid of includedCids) {
      let cur = meta.get(cid)?.parent_id;
      const visited = new Set([cid]);
      while (cur && !visited.has(cur)) {
        visited.add(cur);
        if (!includedCids.has(cur) && !seenExtraMeta.has(cur) && meta.has(cur)) {
          seenExtraMeta.add(cur);
          metaExtras.push({ ...meta.get(cur), cid: cur });
        }
        cur = meta.get(cur)?.parent_id;
      }
    }

    if (batches.length || deletedCids.length || projectsChanged || metaExtras.length || scanChanged) {
      const totalBatches = Math.max(1, batches.length);
      for (let i = 0; i < totalBatches; i++) {
        const slice = batches[i] || [];
        const batchPayload = {
          transcripts: slice,
          deletedCids: i === 0 ? deletedCids : [],
          ...(i === 0 && projectsChanged ? { projects: projectsList } : {}),
          ...(i === 0 && metaExtras.length ? { metaExtras } : {}),
          ...(i === 0 && scanChanged ? { usageScan: this._lastUsageScan } : {}),
        };
        await this._sendUsageSyncBatch(batchPayload);
        for (const item of slice) {
          if (sigByCid.has(item.cid)) {
            manifest[item.cid] = sigByCid.get(item.cid);
          }
        }
        if (i === 0) {
          for (const delCid of deletedCids) {
            const baseSig = String(manifest[delCid] || "0:0").replace(/:deleted$/, "");
            manifest[delCid] = `${baseSig}:deleted`;
          }
          if (projectsChanged) {
            this._lastProjectsKey = projectsKey;
          }
          if (scanChanged) {
            this._lastScanSig = scanSig;
          }
        }
      }
      this._remoteManifest = manifest;
    }

    // Push passive statusline ONLY after usage_sync completes so implied cap sees spend first
    const localSnap = this.liveQuotaStore?.getLocalStatuslineSnapshot?.();
    if (
      localSnap &&
      localSnap.buckets?.length &&
      (this._lastPushedStatuslineAtMs === null ||
        localSnap.updatedAtMs > this._lastPushedStatuslineAtMs)
    ) {
      if (this.ws?.connected) {
        this.ws.sendJson({
          type: "quota_push",
          snapshot: localSnap,
        });
        this._lastPushedStatuslineAtMs = localSnap.updatedAtMs;
      }
    }

    this.emit("synced", {
      updatedCount: changedEntries.length,
      deletedCount: deletedCids.length,
    });
    return {
      updatedCount: changedEntries.length,
      deletedCount: deletedCids.length,
    };
  }

  async shutdown() {
    this._stopped = true;
    if (this._syncTimer) {
      clearInterval(this._syncTimer);
      this._syncTimer = null;
    }
    if (this._debounceTimer) {
      clearTimeout(this._debounceTimer);
      this._debounceTimer = null;
    }
    if (this._inventoryTimer) {
      clearTimeout(this._inventoryTimer);
      this._inventoryTimer = null;
    }
    this._detachAllTermAdapters();
    this._abortAllIncomingHttpReqs("SpokeAgent shutting down", 503);
    this._rejectAllAcks(new Error("SpokeAgent shutting down"));
    if (this._sender) {
      this._sender.clear();
      this._sender = null;
    }
    if (this._internalWs) {
      this._internalWs.stop(1000, "Spoke shutting down");
      this._internalWs = null;
    }
    this._hubSupportsTailPatch = false;
    if (this.ws) {
      this.ws.stop(1000, "Spoke shutting down");
      this.ws = null;
    }
    if (this._boundAgyCliUpdateStatus && this.spokeServer?.agyCliUpdater?.off) {
      this.spokeServer.agyCliUpdater.off("status", this._boundAgyCliUpdateStatus);
      this._boundAgyCliUpdateStatus = null;
    }
    if (this.spokeServer) {
      await this.spokeServer.shutdown();
      this.spokeServer = null;
    }
  }
}

export function installSpokeLogFile(logPath) {
  const clean = String(logPath || "").trim();
  if (!clean) return () => {};
  const absPath = path.resolve(clean);
  const MAX_LOG_BYTES = 2 * 1024 * 1024;
  try {
    fs.mkdirSync(path.dirname(absPath), { recursive: true, mode: 0o700 });
  } catch {
    return () => {};
  }
  const origLog = console.log;
  const origWarn = console.warn;
  const origError = console.error;
  const append = (level, args) => {
    try {
      const st = fs.existsSync(absPath) ? fs.statSync(absPath) : null;
      if (st && st.size > MAX_LOG_BYTES) {
        try {
          fs.renameSync(absPath, `${absPath}.1`);
        } catch {
          // Ignore rotation failure
        }
      }
      const line = args
        .map((a) => (a instanceof Error ? a.stack || a.message : typeof a === "string" ? a : JSON.stringify(a)))
        .join(" ");
      fs.appendFileSync(absPath, `${new Date().toISOString()} [${level}] ${line}\n`, { mode: 0o600 });
    } catch {
      // Never throw from logger
    }
  };
  console.log = (...args) => {
    append("INFO", args);
    origLog.apply(console, args);
  };
  console.warn = (...args) => {
    append("WARN", args);
    origWarn.apply(console, args);
  };
  console.error = (...args) => {
    append("ERROR", args);
    origError.apply(console, args);
  };
  return () => {
    console.log = origLog;
    console.warn = origWarn;
    console.error = origError;
  };
}

async function runSupervisedSpokeLoop(argv = []) {
  const entryScript = process.argv[1];
  let child = null;
  let stopping = false;
  const forwardSig = (sig) => {
    stopping = true;
    try {
      child?.kill?.(sig);
    } catch {
      // Ignore
    }
  };
  process.on("SIGINT", () => forwardSig("SIGINT"));
  process.on("SIGTERM", () => forwardSig("SIGTERM"));

  while (!stopping) {
    const exitCode = await new Promise((resolve) => {
      child = spawn(process.execPath, [entryScript, ...argv], {
        stdio: "inherit",
        env: { ...process.env, AGYREMOTE_SUPERVISED: "1" },
        windowsHide: true,
      });
      child.on("exit", (code) => resolve(code ?? 0));
      child.on("error", () => resolve(1));
    });
    child = null;
    if (stopping || exitCode !== SPOKE_RESTART_EXIT_CODE) {
      process.exit(exitCode);
      return null;
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  return null;
}

export async function runSpokeCli(argv = [], opts = {}) {
  const configDir = parseCliArgValue(argv, "--config-dir") || opts.configDir || "";
  const geminiRoot =
    parseCliArgValue(argv, "--gemini-root") || process.env.AGYREMOTE_GEMINI_ROOT || opts.geminiRoot || undefined;
  const logFile = parseCliArgValue(argv, "--log-file") || process.env.AGYREMOTE_LOG_FILE || opts.logFile || "";
  const noTerminal = argv.includes("--no-terminal");
  const lockMachineConfig = argv.includes("--lock-machine-config");
  const autoUpdate = argv.includes("--auto-update") && !lockMachineConfig;
  const autostartService = argv.includes("--autostart-service");

  if (
    autoUpdate &&
    !opts.disableSupervisor &&
    process.env.AGYREMOTE_SUPERVISED !== "1" &&
    (process.platform === "win32" || !autostartService)
  ) {
    return runSupervisedSpokeLoop(argv);
  }

  const restoreConsole = logFile ? installSpokeLogFile(logFile) : () => {};

  const spokePath = getSpokeConfigPath({ configDir: configDir || undefined });
  const envPairCode = String(process.env.AGYREMOTE_PAIR_CODE || "").trim();
  const forceRePair = argv.includes("--re-pair") || argv.includes("--force-pair");

  if (autostartService && !envPairCode && !fs.existsSync(spokePath)) {
    console.log(
      `AgyRemote spoke is not paired yet (missing ${spokePath}). Skipping autostart until paired.`,
    );
    restoreConsole();
    return null;
  }

  if (envPairCode) {
    const explicitHubRaw = parseCliArgValue(argv, "--hub");
    const explicitHub = explicitHubRaw ? normalizeHttpBaseUrl(explicitHubRaw) : "";
    let savedConfig = null;
    if (fs.existsSync(spokePath)) {
      try {
        savedConfig = loadSpokeConfig(spokePath);
      } catch {
        savedConfig = null;
      }
    }
    const sameHub = Boolean(savedConfig) && (!explicitHub || explicitHub === savedConfig.hubUrl);
    const sameCode =
      Boolean(savedConfig?.lastPairCodeHash) &&
      hashPairCode(envPairCode) === savedConfig.lastPairCodeHash;

    if (savedConfig && !forceRePair && sameHub && (sameCode || !explicitHub)) {
      console.log(
        `Already paired as "${savedConfig.label || savedConfig.nodeId}" (${savedConfig.nodeId}) with ${savedConfig.hubUrl}; connecting with saved credentials (pass --re-pair to replace).`,
      );
      delete process.env.AGYREMOTE_PAIR_CODE;
    } else {
      try {
        const paired = await runPairCli(argv, { ...opts, configDir: configDir || undefined });
        delete process.env.AGYREMOTE_PAIR_CODE;
        console.log(
          `Paired node "${paired.label}" (${paired.nodeId}) with ${paired.hubUrl}. Saved to ${paired.spokePath}`,
        );
        console.log(
          "Next time, just run: node server.js --spoke  (re-running this command also reconnects with saved credentials).",
        );
      } catch (err) {
        if (
          savedConfig &&
          !forceRePair &&
          sameHub &&
          /invalid or expired pairing code/i.test(String(err?.message || ""))
        ) {
          console.warn(
            `Pairing code was already used or expired, but ${spokePath} is already paired with ${savedConfig.hubUrl}; connecting with saved credentials (generate a new code and pass --re-pair to replace).`,
          );
          delete process.env.AGYREMOTE_PAIR_CODE;
        } else {
          throw err;
        }
      }
    }
  }

  const agent = new SpokeAgent({
    ...opts,
    configDir: configDir || undefined,
    geminiRoot,
    noTerminal,
    lockMachineConfig,
    autoUpdate,
  });

  await agent.start();
  agent.registry?.ensureStartedAll?.().catch(() => {});
  agent.registry?.getProvider?.("agy")?.refreshCliModelsCatalog?.().catch(() => {});
  console.log(
    `AgyRemote spoke started (node=${agent.nodeId}, hub=${agent.hubUrl}, internal=127.0.0.1:${agent.internalPort})`,
  );

  agent.on("auth_rejected", () => {
    console.error("Hub rejected spoke token (revoked or rotated). Re-pair using `node server.js --pair`.");
  });

  let exiting = false;
  const onSignal = async () => {
    if (exiting) return;
    exiting = true;
    await agent.shutdown();
    process.exit(0);
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
  return agent;
}
