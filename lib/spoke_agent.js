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
import { NODE_AUTH_SCHEME } from "./node_registry.js";
import {
  PriorityWsSender,
  TUNNEL_BIN_HTTP_REQ_CHUNK,
  TUNNEL_BIN_HTTP_RES_CHUNK,
  TUNNEL_CHUNK_BYTES,
  decodeTunnelBinaryChunk,
  encodeTunnelBinaryChunk,
  isAllowedSpokeHttpRoute,
  sanitizeForwardRequestHeaders,
  sanitizeForwardResponseHeaders,
} from "./node_tunnel.js";
import { LiveQuotaStore } from "./quota.js";
import { TranscriptUsageStore } from "./usage.js";
import { WsClient } from "./ws_client.js";

const SYNC_BATCH_SIZE = 25;
const MAX_SYNC_BATCH_BYTES = 2 * 1024 * 1024;
const MAX_SINGLE_TRANSCRIPT_BYTES = 12 * 1024 * 1024;
const DEFAULT_SYNC_INTERVAL_MS = 15_000;
const DEFAULT_ACK_TIMEOUT_MS = 15_000;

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
  if (!trimmed) throw new Error("Hub URL is required (e.g. https://agy.ko6lvm.org)");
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

  const hubUrl = normalizeHttpBaseUrl(hubRaw || (await promptLine("Hub URL (e.g. https://agy.ko6lvm.org): ")));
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

    this._remoteManifest = null;
    this._lastProjectsKey = null;
    this._lastUsageScan = null;
    this._lastScanSig = null;
    this._loggedInitialSync = false;
    this._lastPushedStatuslineAtMs = null;
    this._syncTimer = null;
    this._debounceTimer = null;
    this._inventoryTimer = null;
    this._syncChain = Promise.resolve();
    this._pendingAcks = new Map();
    this._incomingHttpReqs = new Map();
    this._activeSubs = new Map();
    this._cachedInventory = null;
    this._initialCachePushed = false;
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
          evt?.type === "session_loaded"
        ) {
          this._scheduleInventoryPush(150);
          if (evt?.type === "turn_done" && evt.sessionId && !this.skipInternalServer) {
            void this._pushSessionTranscriptCache(evt.sessionId).catch(() => {});
          }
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
      this._abortAllIncomingHttpReqs("Node authentication rejected by Hub", 401);
      this._rejectAllAcks(new Error("Node authentication rejected by Hub"));
      this.emit("auth_rejected", info);
    });

    this.ws.on("close", (info) => {
      this._sender?.clear();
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
      providers: this.registry?.getProvidersStatusMap?.() || {},
      usageScan: this._buildCurrentUsageScan(),
      machineConfig: this._buildMachineConfig(),
      capabilities: {
        noTerminal: this.noTerminal,
        lockMachineConfig: this.lockMachineConfig,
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
      providers: this.registry?.getProvidersStatusMap?.() || {},
      usageScan: this._buildCurrentUsageScan(),
      machineConfig: this._buildMachineConfig(),
    };
    if (this._sender) this._sender.sendRealtime(payload);
    else this.ws.sendJson(payload);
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
        evt.type === "session_deleted" ||
        evt.type === "thread_switched" ||
        evt.type === "thread_updated" ||
        evt.type === "session_started" ||
        evt.type === "session_loaded" ||
        (evt.type === "session_update" && evt.updateKind === "session_info")
      ) {
        this._scheduleInventoryPush(150);
        if (evt.type === "turn_done" && evt.sessionId) {
          void this._pushSessionTranscriptCache(evt.sessionId).catch(() => {});
        }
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
    this._lastUsageScan = usageScan || null;
    const scanSig = JSON.stringify(this._lastUsageScan);
    const scanChanged = scanSig !== this._lastScanSig;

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

    // Never emit destructive deletions when brain readdir hit a transient read error
    const deletedCids = [];
    if (!usageScan?.readError) {
      for (const oldCid of Object.keys(manifest)) {
        if (!rawTranscripts.has(oldCid)) {
          deletedCids.push(oldCid);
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
    for (const skip of skippedCids) {
      console.warn(
        `Skipping oversized transcript ${skip.cid} (${skip.bytes} bytes > ${MAX_SINGLE_TRANSCRIPT_BYTES} byte limit)`,
      );
      if (sigByCid.has(skip.cid)) {
        manifest[skip.cid] = sigByCid.get(skip.cid);
      }
    }

    const includedCids = new Set();
    for (const b of batches) {
      for (const item of b) includedCids.add(item.cid);
    }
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
            delete manifest[delCid];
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
    if (this.ws) {
      this.ws.stop(1000, "Spoke shutting down");
      this.ws = null;
    }
    if (this.spokeServer) {
      await this.spokeServer.shutdown();
      this.spokeServer = null;
    }
  }
}

export async function runSpokeCli(argv = [], opts = {}) {
  const configDir = parseCliArgValue(argv, "--config-dir") || opts.configDir || "";
  const geminiRoot =
    parseCliArgValue(argv, "--gemini-root") || process.env.AGYREMOTE_GEMINI_ROOT || opts.geminiRoot || undefined;
  const noTerminal = argv.includes("--no-terminal");
  const lockMachineConfig = argv.includes("--lock-machine-config");

  const envPairCode = String(process.env.AGYREMOTE_PAIR_CODE || "").trim();
  const forceRePair = argv.includes("--re-pair") || argv.includes("--force-pair");
  if (envPairCode) {
    const spokePath = getSpokeConfigPath({ configDir: configDir || undefined });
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
  });

  await agent.start();
  agent.registry?.ensureStartedAll?.().catch(() => {});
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
