import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { atomicWriteFileSync, getConfigDir, loadConfig } from "./config.js";
import { NODE_AUTH_SCHEME } from "./node_registry.js";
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

    this._remoteManifest = null;
    this._lastProjectsKey = null;
    this._lastUsageScan = null;
    this._lastScanSig = null;
    this._loggedInitialSync = false;
    this._lastPushedStatuslineAtMs = null;
    this._syncTimer = null;
    this._debounceTimer = null;
    this._syncChain = Promise.resolve();
    this._pendingAcks = new Map();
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
      });
      this.registry.on("status", () => {
        this._sendStatusUpdate();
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

    this.ws.on("open", () => {
      this._sendHello();
      this.emit("connected");
    });

    this.ws.on("message", (raw, isBinary) => {
      if (isBinary) return;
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
        this.emit("welcome", msg);
        void this.syncNow().catch(() => {});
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
      this._rejectAllAcks(new Error("Node authentication rejected by Hub"));
      this.emit("auth_rejected", info);
    });

    this.ws.on("close", (info) => {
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

  _sendHello() {
    if (!this.ws?.connected) return;
    let machineConfig = {};
    try {
      const cfg = loadConfig({ configDir: this.configDir });
      machineConfig = {
        agyBin: cfg.agyBin || "",
        opencodeBin: cfg.opencodeBin || "",
        defaultCwd: cfg.defaultCwd || "",
        sandbox: Boolean(cfg.sandbox),
        opencodeEnabled: Boolean(cfg.opencodeEnabled),
      };
    } catch {
      machineConfig = {};
    }
    this.ws.sendJson({
      type: "node_hello",
      platform: process.platform,
      arch: process.arch,
      hostname: os.hostname(),
      appVersion: this.appVersion,
      providers: this.registry?.getProvidersStatusMap?.() || {},
      usageScan: this._buildCurrentUsageScan(),
      machineConfig,
      capabilities: {
        noTerminal: this.noTerminal,
        lockMachineConfig: this.lockMachineConfig,
      },
    });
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
    this.ws.sendJson({
      type: "node_status_update",
      providers: this.registry?.getProvidersStatusMap?.() || {},
      usageScan: this._buildCurrentUsageScan(),
    });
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
      const ok = this.ws.sendJson({
        type: "usage_sync",
        batchId,
        ...payload,
      });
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
    this._rejectAllAcks(new Error("SpokeAgent shutting down"));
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
  if (envPairCode) {
    const spokePath = getSpokeConfigPath({ configDir: configDir || undefined });
    const hasExplicitHub = Boolean(parseCliArgValue(argv, "--hub"));
    let hasSavedConfig = false;
    if (fs.existsSync(spokePath)) {
      try {
        loadSpokeConfig(spokePath);
        hasSavedConfig = true;
      } catch {
        hasSavedConfig = false;
      }
    }
    if (hasSavedConfig && !hasExplicitHub) {
      console.warn(
        `Ignoring leftover AGYREMOTE_PAIR_CODE because ${spokePath} already exists. Pass --hub to re-pair, or unset AGYREMOTE_PAIR_CODE.`,
      );
      delete process.env.AGYREMOTE_PAIR_CODE;
    } else {
      const paired = await runPairCli(argv, { ...opts, configDir: configDir || undefined });
      delete process.env.AGYREMOTE_PAIR_CODE;
      console.log(
        `Paired node "${paired.label}" (${paired.nodeId}) with ${paired.hubUrl}. Saved to ${paired.spokePath}`,
      );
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
