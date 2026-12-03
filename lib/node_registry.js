import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { atomicWriteFileSync, getConfigDir } from "./config.js";

export const NODE_ID_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
export const NODE_AUTH_SCHEME = "AgyNode";
export const PAIR_CODE_TTL_MS = 10 * 60 * 1000;
const MAX_ACTIVE_PAIR_CODES = 32;
const AUTH_HEADER_RE = /^\s*AgyNode\s+([a-z0-9][a-z0-9_-]{0,31})\.([0-9a-f]{32,128})\s*$/i;

function defaultLocalLabel() {
  if (process.platform === "linux") return "Linux";
  if (process.platform === "darwin") return "Mac";
  if (process.platform === "win32") return "Win";
  const host = String(os.hostname() || "").split(".")[0].trim();
  return host ? host.slice(0, 32) : "Hub";
}

function sanitizeLabel(raw, fallback = "Device") {
  const clean = String(raw || "").trim().replace(/\s+/g, " ").slice(0, 32);
  return clean || fallback;
}

function slugifyNodeId(label) {
  const slug = String(label || "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^[^a-z0-9]+/, "")
    .replace(/-+/g, "-")
    .slice(0, 24)
    .replace(/-+$/, "");
  return slug && NODE_ID_RE.test(slug) ? slug : "node";
}

function sanitizeMachineConfig(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out = {};
  if (typeof raw.agyBin === "string") out.agyBin = raw.agyBin.trim().slice(0, 512);
  if (typeof raw.opencodeBin === "string") out.opencodeBin = raw.opencodeBin.trim().slice(0, 512);
  if (typeof raw.defaultCwd === "string") out.defaultCwd = raw.defaultCwd.trim().slice(0, 512);
  if (raw.sandbox !== undefined) out.sandbox = Boolean(raw.sandbox);
  if (raw.opencodeEnabled !== undefined) out.opencodeEnabled = Boolean(raw.opencodeEnabled);
  return out;
}

function sanitizeCapabilities(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out = {};
  if (raw.noTerminal !== undefined) out.noTerminal = Boolean(raw.noTerminal);
  if (raw.lockMachineConfig !== undefined) out.lockMachineConfig = Boolean(raw.lockMachineConfig);
  return out;
}

function sanitizeProviders(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out = {};
  for (const key of ["agy", "opencode"]) {
    const p = raw[key];
    if (!p || typeof p !== "object" || Array.isArray(p)) continue;
    out[key] = {
      enabled: Boolean(p.enabled),
      connected: Boolean(p.connected),
      version: typeof p.version === "string" ? p.version.slice(0, 32) : "",
      name: typeof p.name === "string" ? p.name.slice(0, 64) : "",
      lastError: typeof p.lastError === "string" && p.lastError ? p.lastError.slice(0, 160) : null,
    };
  }
  return out;
}

function sanitizeUsageScan(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const toInt = (v) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.trunc(Number(v)) : 0);
  return {
    geminiRoot: typeof raw.geminiRoot === "string" ? raw.geminiRoot.slice(0, 512) : "",
    brainRoot: typeof raw.brainRoot === "string" ? raw.brainRoot.slice(0, 512) : "",
    brainExists: Boolean(raw.brainExists),
    brainEntries: toInt(raw.brainEntries),
    transcriptCount: toInt(raw.transcriptCount),
    metaCount: toInt(raw.metaCount),
    readError: typeof raw.readError === "string" && raw.readError ? raw.readError.slice(0, 160) : null,
  };
}

function badNodeError(msg, statusCode = 400) {
  const err = new Error(msg);
  err.statusCode = statusCode;
  return err;
}

function assertValidNodeId(nodeId) {
  const id = String(nodeId || "").trim();
  if (!NODE_ID_RE.test(id) || id === "local" || id === "all" || id === "mixed") {
    throw badNodeError(`Invalid nodeId: ${nodeId}`, 400);
  }
  return id;
}

/**
 * Hub-side registry for paired spoke nodes, pairing codes, /ws/node connections,
 * and per-node SQLite usage caches under ~/.config/agyremote/nodes/<nodeId>/usage.sqlite.
 */
export class NodeRegistry extends EventEmitter {
  constructor(opts = {}) {
    super();
    this.configDir = getConfigDir(opts);
    this.nodesPath = opts.nodesPath
      ? path.resolve(opts.nodesPath)
      : path.join(this.configDir, "nodes.json");
    this.nodesDir = path.join(this.configDir, "nodes");
    this.externalHmacSecret =
      typeof opts.hmacSecret === "string" && /^[0-9a-f]{64}$/i.test(opts.hmacSecret)
        ? opts.hmacSecret
        : null;

    this.state = this._loadOrInit();
    this.liveSockets = new Map();
    this.pairCodes = new Map();
    this._dbs = new Map();
    this._nodeUsageMemory = new Map();
    this.usageVersion = 0;
    this.nodesVersion = 0;
  }

  _hmacKey() {
    return Buffer.from(this.externalHmacSecret || this.state.hmacSecret, "hex");
  }

  _hashSecretHex(secret) {
    return crypto.createHmac("sha256", this._hmacKey()).update(String(secret), "utf8").digest("hex");
  }

  _loadOrInit() {
    let parsed = null;
    try {
      parsed = JSON.parse(fs.readFileSync(this.nodesPath, "utf8"));
    } catch {
      parsed = null;
    }

    const fallbackHmac =
      this.externalHmacSecret ||
      (typeof parsed?.hmacSecret === "string" && /^[0-9a-f]{64}$/i.test(parsed.hmacSecret)
        ? parsed.hmacSecret
        : crypto.randomBytes(32).toString("hex"));

    const nodes = [];
    const seenIds = new Set();
    if (Array.isArray(parsed?.nodes)) {
      for (const raw of parsed.nodes) {
        if (!raw || typeof raw !== "object") continue;
        const id = String(raw.id || "").trim();
        if (!NODE_ID_RE.test(id) || id === "local" || id === "all" || id === "mixed") continue;
        if (seenIds.has(id)) continue;
        seenIds.add(id);
        nodes.push({
          id,
          label: sanitizeLabel(raw.label, id),
          tokenHash: typeof raw.tokenHash === "string" ? raw.tokenHash : "",
          createdAt: typeof raw.createdAt === "string" ? raw.createdAt : new Date().toISOString(),
          lastSeenAt: typeof raw.lastSeenAt === "string" ? raw.lastSeenAt : null,
          lastUsageSyncAt: typeof raw.lastUsageSyncAt === "string" ? raw.lastUsageSyncAt : null,
          platform: typeof raw.platform === "string" ? raw.platform : "",
          arch: typeof raw.arch === "string" ? raw.arch : "",
          hostname: typeof raw.hostname === "string" ? raw.hostname : "",
          appVersion: typeof raw.appVersion === "string" ? raw.appVersion : "",
          machineConfig: sanitizeMachineConfig(raw.machineConfig),
          capabilities: sanitizeCapabilities(raw.capabilities),
          providers: sanitizeProviders(raw.providers),
          usageScan: sanitizeUsageScan(raw.usageScan),
        });
      }
    }

    const state = {
      version: 1,
      localLabel: sanitizeLabel(parsed?.localLabel, defaultLocalLabel()),
      hmacSecret: fallbackHmac,
      nodes,
    };

    if (!parsed) {
      this._persist(state);
    }
    return state;
  }

  _persist(nextState = this.state) {
    atomicWriteFileSync(this.nodesPath, JSON.stringify(nextState, null, 2) + "\n", 0o600);
  }

  _findNode(nodeId) {
    return this.state.nodes.find((n) => n.id === nodeId) || null;
  }

  getLocalLabel() {
    return this.state.localLabel || defaultLocalLabel();
  }

  setLocalLabel(label) {
    this.state.localLabel = sanitizeLabel(label, defaultLocalLabel());
    this.nodesVersion += 1;
    this._persist();
    this.emit("nodes_updated", { nodes: this.listNodes(), localLabel: this.getLocalLabel() });
    return this.getLocalLabel();
  }

  _prunePairCodes(nowMs = Date.now()) {
    for (const [code, entry] of this.pairCodes.entries()) {
      if (!entry || entry.expiresAtMs <= nowMs) {
        this.pairCodes.delete(code);
      }
    }
    while (this.pairCodes.size >= MAX_ACTIVE_PAIR_CODES) {
      const oldest = this.pairCodes.keys().next().value;
      if (!oldest) break;
      this.pairCodes.delete(oldest);
    }
  }

  _allocateUniqueNodeId(baseLabel) {
    const base = slugifyNodeId(baseLabel);
    const existing = new Set(this.state.nodes.map((n) => n.id));
    for (const p of this.pairCodes.values()) {
      if (p?.nodeId) existing.add(p.nodeId);
    }
    if (!existing.has(base) && base !== "local" && base !== "all" && base !== "mixed") {
      return base;
    }
    for (let i = 2; i < 1000; i++) {
      const suffix = `-${i}`;
      const cand = `${base.slice(0, 32 - suffix.length)}${suffix}`;
      if (!existing.has(cand) && NODE_ID_RE.test(cand)) return cand;
    }
    return `node-${crypto.randomBytes(4).toString("hex")}`;
  }

  createPairCode({ label = "", nodeId = "" } = {}, nowMs = Date.now()) {
    this._prunePairCodes(nowMs);
    const cleanLabel = sanitizeLabel(label, "Device");
    let targetId;
    if (nodeId) {
      targetId = assertValidNodeId(nodeId);
    } else {
      targetId = this._allocateUniqueNodeId(cleanLabel);
    }
    const code = `agy_pair_${crypto.randomBytes(16).toString("hex")}`;
    const expiresAtMs = nowMs + PAIR_CODE_TTL_MS;
    this.pairCodes.set(code, {
      code,
      nodeId: targetId,
      label: cleanLabel,
      expiresAtMs,
    });
    return {
      code,
      nodeId: targetId,
      label: cleanLabel,
      expiresAt: new Date(expiresAtMs).toISOString(),
    };
  }

  redeemPairCode(
    { code, label = "", platform = "", arch = "", hostname = "", appVersion = "" } = {},
    nowMs = Date.now(),
  ) {
    this._prunePairCodes(nowMs);
    const rawCode = String(code || "").trim();
    if (!rawCode) {
      throw badNodeError("Pairing code is required", 401);
    }
    const rawBuf = Buffer.from(rawCode, "utf8");
    let matchedKey = null;
    for (const candidateKey of this.pairCodes.keys()) {
      const candBuf = Buffer.from(candidateKey, "utf8");
      if (candBuf.length === rawBuf.length && crypto.timingSafeEqual(candBuf, rawBuf)) {
        matchedKey = candidateKey;
      }
    }
    if (!matchedKey) {
      throw badNodeError("Invalid or expired pairing code", 401);
    }
    const entry = this.pairCodes.get(matchedKey);
    this.pairCodes.delete(matchedKey); // Strictly single-use
    if (!entry || entry.expiresAtMs <= nowMs) {
      throw badNodeError("Pairing code has expired", 401);
    }

    const secret = crypto.randomBytes(32).toString("hex");
    const tokenHash = this._hashSecretHex(secret);
    const nowIso = new Date(nowMs).toISOString();
    const existing = this._findNode(entry.nodeId);

    if (existing) {
      if (label && label.trim()) existing.label = sanitizeLabel(label, existing.label);
      existing.tokenHash = tokenHash;
      existing.lastSeenAt = nowIso;
      if (platform) existing.platform = String(platform).slice(0, 32);
      if (arch) existing.arch = String(arch).slice(0, 32);
      if (hostname) existing.hostname = String(hostname).slice(0, 128);
      if (appVersion) existing.appVersion = String(appVersion).slice(0, 32);
    } else {
      this.state.nodes.push({
        id: entry.nodeId,
        label: sanitizeLabel(label || entry.label, entry.nodeId),
        tokenHash,
        createdAt: nowIso,
        lastSeenAt: nowIso,
        lastUsageSyncAt: null,
        platform: String(platform || "").slice(0, 32),
        arch: String(arch || "").slice(0, 32),
        hostname: String(hostname || "").slice(0, 128),
        appVersion: String(appVersion || "").slice(0, 32),
        machineConfig: {},
        capabilities: {},
        providers: {},
        usageScan: null,
      });
    }

    this.nodesVersion += 1;
    this._persist();
    const saved = this._findNode(entry.nodeId);
    this.emit("nodes_updated", { nodes: this.listNodes(), localLabel: this.getLocalLabel() });
    if (saved) {
      this.emit("node_status", { ...this._buildNodeStatusEvent(saved), paired: true });
    }

    return {
      nodeId: entry.nodeId,
      label: saved?.label || entry.label,
      token: `${entry.nodeId}.${secret}`,
      hubLabel: this.getLocalLabel(),
    };
  }

  verifyNodeRequest(req) {
    const header = req?.headers?.authorization;
    if (!header || typeof header !== "string") return { authenticated: false };
    const m = AUTH_HEADER_RE.exec(header);
    if (!m) return { authenticated: false };
    const [, rawNodeId, secret] = m;
    const nodeId = rawNodeId.toLowerCase();
    if (!NODE_ID_RE.test(nodeId) || nodeId === "local" || nodeId === "all" || nodeId === "mixed") {
      return { authenticated: false };
    }
    const node = this._findNode(nodeId);
    if (!node || !node.tokenHash || !/^[0-9a-f]{64}$/i.test(node.tokenHash)) {
      return { authenticated: false };
    }
    const expected = Buffer.from(node.tokenHash, "hex");
    const actual = crypto.createHmac("sha256", this._hmacKey()).update(secret, "utf8").digest();
    if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) {
      return { authenticated: false };
    }
    return { authenticated: true, nodeId: node.id, node };
  }

  listNodes() {
    return this.state.nodes.map((n) => {
      const cache = this._loadNodeUsageMemory(n.id);
      return {
        id: n.id,
        label: n.label,
        online: this.liveSockets.has(n.id),
        createdAt: n.createdAt,
        lastSeenAt: n.lastSeenAt,
        lastUsageSyncAt: n.lastUsageSyncAt || cache.syncedAt || null,
        platform: n.platform,
        arch: n.arch,
        hostname: n.hostname,
        appVersion: n.appVersion,
        machineConfig: { ...(n.machineConfig || {}) },
        capabilities: { ...(n.capabilities || {}) },
        providers: n.providers ? { ...n.providers } : {},
        usageScan: n.usageScan ? { ...n.usageScan } : null,
        transcriptCount: cache.rawTranscripts.size,
      };
    });
  }

  updateNode(nodeId, patch = {}) {
    if (nodeId === "local") {
      if (patch.label !== undefined) {
        this.setLocalLabel(patch.label);
      }
      return { id: "local", label: this.getLocalLabel(), online: true };
    }
    const id = assertValidNodeId(nodeId);
    const node = this._findNode(id);
    if (!node) throw badNodeError(`Node not found: ${id}`, 404);
    if (patch.label !== undefined) {
      node.label = sanitizeLabel(patch.label, node.label);
    }
    if (patch.machineConfig !== undefined) {
      node.machineConfig = {
        ...node.machineConfig,
        ...sanitizeMachineConfig(patch.machineConfig),
      };
    }
    this.nodesVersion += 1;
    this.usageVersion += 1;
    this._persist();
    this.emit("nodes_updated", { nodes: this.listNodes(), localLabel: this.getLocalLabel() });
    this.emit("node_status", this._buildNodeStatusEvent(node));
    return this.listNodes().find((n) => n.id === id);
  }

  rotateNodeToken(nodeId, nowMs = Date.now()) {
    const id = assertValidNodeId(nodeId);
    const node = this._findNode(id);
    if (!node) throw badNodeError(`Node not found: ${id}`, 404);

    // Immediately invalidate existing token and drop active tunnel
    node.tokenHash = "";
    this.nodesVersion += 1;
    this._persist();

    const liveWs = this.liveSockets.get(id);
    if (liveWs) {
      this.liveSockets.delete(id);
      try {
        liveWs.close(4401, "Node token rotated");
      } catch {
        // Ignore close error
      }
    }
    const pair = this.createPairCode({ label: node.label, nodeId: id }, nowMs);
    this.emit("node_status", this._buildNodeStatusEvent(node));
    return pair;
  }

  revokeNode(nodeId) {
    const id = assertValidNodeId(nodeId);
    const idx = this.state.nodes.findIndex((n) => n.id === id);
    if (idx === -1) throw badNodeError(`Node not found: ${id}`, 404);

    const [removed] = this.state.nodes.splice(idx, 1);
    for (const [code, entry] of this.pairCodes.entries()) {
      if (entry?.nodeId === id) this.pairCodes.delete(code);
    }

    const liveWs = this.liveSockets.get(id);
    if (liveWs) {
      this.liveSockets.delete(id);
      try {
        liveWs.close(4401, "Node revoked");
      } catch {
        // Ignore close error
      }
    }

    const db = this._dbs.get(id);
    if (db) {
      this._dbs.delete(id);
      try {
        db.close();
      } catch {
        // Ignore close error
      }
    }
    this._nodeUsageMemory.delete(id);

    const nodeCacheDir = path.join(this.nodesDir, id);
    try {
      fs.rmSync(nodeCacheDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup failure
    }

    this.nodesVersion += 1;
    this.usageVersion += 1;
    this._persist();
    this.emit("node_revoked", { nodeId: id, label: removed?.label || id });
    this.emit("node_status", {
      nodeId: id,
      label: removed?.label || id,
      online: false,
      revoked: true,
      lastSeenAt: removed?.lastSeenAt || null,
      lastUsageSyncAt: removed?.lastUsageSyncAt || null,
    });
    this.emit("nodes_updated", { nodes: this.listNodes(), localLabel: this.getLocalLabel() });
    return true;
  }

  _getNodeDb(nodeId) {
    const id = assertValidNodeId(nodeId);
    if (this._dbs.has(id)) return this._dbs.get(id);
    const nodeDir = path.join(this.nodesDir, id);
    fs.mkdirSync(nodeDir, { recursive: true, mode: 0o700 });
    const dbPath = path.join(nodeDir, "usage.sqlite");
    const db = new DatabaseSync(dbPath, { timeout: 1000 });
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 1000;
      CREATE TABLE IF NOT EXISTS kv (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS transcripts (
        cid TEXT PRIMARY KEY,
        mtime_ns TEXT NOT NULL,
        size INTEGER NOT NULL,
        first_ts_ms INTEGER,
        steps_json TEXT NOT NULL,
        meta_json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS meta_entries (
        cid TEXT PRIMARY KEY,
        meta_json TEXT NOT NULL
      );
    `);
    this._dbs.set(id, db);
    return db;
  }

  _loadNodeUsageMemory(nodeId) {
    const id = assertValidNodeId(nodeId);
    if (this._nodeUsageMemory.has(id)) return this._nodeUsageMemory.get(id);

    const dbPath = path.join(this.nodesDir, id, "usage.sqlite");
    const empty = {
      syncedAt: null,
      projectsById: new Map(),
      rawTranscripts: new Map(),
      meta: new Map(),
    };
    if (!fs.existsSync(dbPath)) {
      this._nodeUsageMemory.set(id, empty);
      return empty;
    }

    const db = this._getNodeDb(id);
    const syncedRow = db.prepare("SELECT value FROM kv WHERE key = 'synced_at'").get();
    if (syncedRow?.value) empty.syncedAt = String(syncedRow.value);

    const projRow = db.prepare("SELECT value FROM kv WHERE key = 'projects_json'").get();
    if (projRow?.value) {
      try {
        const arr = JSON.parse(String(projRow.value));
        if (Array.isArray(arr)) {
          for (const p of arr) {
            if (p && typeof p === "object" && p.id) {
              empty.projectsById.set(String(p.id), {
                id: String(p.id),
                name: String(p.name || p.id),
                workspace_uris: Array.isArray(p.workspace_uris) ? p.workspace_uris : [],
              });
            }
          }
        }
      } catch {
        // Ignore corrupt projects_json
      }
    }

    const mRows = db.prepare("SELECT cid, meta_json FROM meta_entries").all();
    for (const r of mRows) {
      const cid = String(r.cid || "");
      if (!cid) continue;
      try {
        const parsed = JSON.parse(String(r.meta_json || "{}"));
        if (parsed && typeof parsed === "object") {
          empty.meta.set(cid, parsed);
        }
      } catch {
        // Skip corrupt meta row
      }
    }

    const tRows = db
      .prepare("SELECT cid, mtime_ns, size, first_ts_ms, steps_json, meta_json FROM transcripts")
      .all();
    for (const r of tRows) {
      const cid = String(r.cid || "");
      if (!cid) continue;
      try {
        const steps = JSON.parse(String(r.steps_json || "[]"));
        const firstTsMs =
          r.first_ts_ms !== null && r.first_ts_ms !== undefined ? Number(r.first_ts_ms) : null;
        empty.rawTranscripts.set(cid, {
          cid,
          path: "",
          mtimeNs: String(r.mtime_ns || "0"),
          size: Number(r.size || 0),
          firstTsMs,
          lastTsMs: steps.length ? steps[steps.length - 1]?.ts_ms ?? null : null,
          steps: Array.isArray(steps) ? steps : [],
        });
        if (!empty.meta.has(cid) && r.meta_json) {
          const m = JSON.parse(String(r.meta_json || "null"));
          if (m && typeof m === "object") empty.meta.set(cid, m);
        }
      } catch {
        // Skip corrupt transcript row
      }
    }

    this._nodeUsageMemory.set(id, empty);
    return empty;
  }

  getUsageManifest(nodeId) {
    const cache = this._loadNodeUsageMemory(nodeId);
    const manifest = {};
    for (const [cid, tr] of cache.rawTranscripts.entries()) {
      manifest[cid] = `${String(tr.mtimeNs)}:${Number(tr.size || 0)}`;
    }
    return manifest;
  }

  getAllCachedNodeUsage() {
    const result = [];
    for (const node of this.state.nodes) {
      const cache = this._loadNodeUsageMemory(node.id);
      result.push({
        nodeId: node.id,
        label: node.label,
        online: this.liveSockets.has(node.id),
        syncedAt: node.lastUsageSyncAt || cache.syncedAt || null,
        projectsById: cache.projectsById,
        rawTranscripts: cache.rawTranscripts,
        meta: cache.meta,
      });
    }
    return result;
  }

  applyUsageSync(nodeId, payload = {}, nowMs = Date.now()) {
    const id = assertValidNodeId(nodeId);
    const node = this._findNode(id);
    if (!node) throw badNodeError(`Node not found: ${id}`, 404);

    const db = this._getNodeDb(id);
    const cache = this._loadNodeUsageMemory(id);
    const syncedAt = new Date(nowMs).toISOString();

    const transcripts = Array.isArray(payload.transcripts) ? payload.transcripts : [];
    const deletedCids = Array.isArray(payload.deletedCids) ? payload.deletedCids : [];
    const projects = Array.isArray(payload.projects) ? payload.projects : null;
    const metaExtras = Array.isArray(payload.metaExtras) ? payload.metaExtras : [];

    const upsertTranscript = db.prepare(`
      INSERT INTO transcripts (cid, mtime_ns, size, first_ts_ms, steps_json, meta_json)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(cid) DO UPDATE SET
        mtime_ns = excluded.mtime_ns,
        size = excluded.size,
        first_ts_ms = excluded.first_ts_ms,
        steps_json = excluded.steps_json,
        meta_json = excluded.meta_json
    `);
    const deleteTranscript = db.prepare("DELETE FROM transcripts WHERE cid = ?");
    const upsertMeta = db.prepare(`
      INSERT INTO meta_entries (cid, meta_json)
      VALUES (?, ?)
      ON CONFLICT(cid) DO UPDATE SET meta_json = excluded.meta_json
    `);
    const deleteMeta = db.prepare("DELETE FROM meta_entries WHERE cid = ?");
    const upsertKv = db.prepare(`
      INSERT INTO kv (key, value) VALUES (?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `);

    db.exec("BEGIN");
    try {
      for (const rawCid of deletedCids) {
        const cid = String(rawCid || "").trim();
        if (!cid) continue;
        deleteTranscript.run(cid);
        deleteMeta.run(cid);
        cache.rawTranscripts.delete(cid);
        cache.meta.delete(cid);
      }

      for (const item of transcripts) {
        if (!item || typeof item !== "object") continue;
        const cid = String(item.cid || "").trim();
        if (!cid) continue;
        const mtimeNs = String(item.mtimeNs ?? "0");
        const size = Number(item.size || 0);
        const steps = Array.isArray(item.steps) ? item.steps : [];
        const firstTsMs =
          item.firstTsMs !== null && item.firstTsMs !== undefined ? Number(item.firstTsMs) : null;
        const metaObj = item.meta && typeof item.meta === "object" ? item.meta : null;

        upsertTranscript.run(
          cid,
          mtimeNs,
          size,
          firstTsMs,
          JSON.stringify(steps),
          JSON.stringify(metaObj),
        );
        cache.rawTranscripts.set(cid, {
          cid,
          path: "",
          mtimeNs,
          size,
          firstTsMs,
          lastTsMs: steps.length ? steps[steps.length - 1]?.ts_ms ?? null : null,
          steps,
        });
        if (metaObj) {
          upsertMeta.run(cid, JSON.stringify(metaObj));
          cache.meta.set(cid, metaObj);
        }
      }

      for (const m of metaExtras) {
        if (!m || typeof m !== "object") continue;
        const cid = String(m.cid || "").trim();
        if (!cid) continue;
        upsertMeta.run(cid, JSON.stringify(m));
        cache.meta.set(cid, m);
      }

      if (projects !== null) {
        const normalizedProjects = projects
          .filter((p) => p && typeof p === "object" && p.id)
          .map((p) => ({
            id: String(p.id),
            name: String(p.name || p.id),
            workspace_uris: Array.isArray(p.workspace_uris) ? p.workspace_uris : [],
          }));
        upsertKv.run("projects_json", JSON.stringify(normalizedProjects));
        cache.projectsById = new Map(normalizedProjects.map((p) => [p.id, p]));
      }

      upsertKv.run("synced_at", syncedAt);
      db.exec("COMMIT");
    } catch (err) {
      try {
        db.exec("ROLLBACK");
      } catch {
        // Ignore rollback error
      }
      throw err;
    }

    cache.syncedAt = syncedAt;
    node.lastUsageSyncAt = syncedAt;
    node.lastSeenAt = syncedAt;
    this.usageVersion += 1;
    this._persist();
    this.emit("usage_updated", {
      nodeId: id,
      syncedAt,
      updatedCount: transcripts.length,
      deletedCount: deletedCids.length,
    });
    return { syncedAt, transcriptCount: cache.rawTranscripts.size };
  }

  _buildNodeStatusEvent(node) {
    const cache = this._loadNodeUsageMemory(node.id);
    return {
      nodeId: node.id,
      label: node.label,
      online: this.liveSockets.has(node.id),
      platform: node.platform,
      arch: node.arch,
      hostname: node.hostname,
      appVersion: node.appVersion,
      lastSeenAt: node.lastSeenAt,
      lastUsageSyncAt: node.lastUsageSyncAt || cache.syncedAt || null,
      transcriptCount: cache.rawTranscripts.size,
      machineConfig: { ...(node.machineConfig || {}) },
      providers: node.providers ? { ...node.providers } : {},
      usageScan: node.usageScan ? { ...node.usageScan } : null,
    };
  }

  attachNodeSocket(nodeId, ws) {
    const id = assertValidNodeId(nodeId);
    const node = this._findNode(id);
    if (!node) {
      ws.close(4401, "Unknown node");
      return;
    }

    const prevWs = this.liveSockets.get(id);
    if (prevWs && prevWs !== ws) {
      this.liveSockets.delete(id);
      try {
        prevWs.close(4000, "Replaced by newer connection");
      } catch {
        // Ignore close error
      }
    }

    this.liveSockets.set(id, ws);
    node.lastSeenAt = new Date().toISOString();
    this.nodesVersion += 1;
    this._persist();
    this.emit("node_status", this._buildNodeStatusEvent(node));

    const touchAlive = () => {
      node.lastSeenAt = new Date().toISOString();
    };
    ws.on("ping", touchAlive);
    ws.on("pong", touchAlive);

    ws.on("message", (raw, isBinary) => {
      if (isBinary) return; // Binary channel reserved for Milestone 2 bulk lanes
      let msg;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (!msg || typeof msg !== "object") return;

      if (msg.type === "node_hello") {
        node.lastSeenAt = new Date().toISOString();
        if (typeof msg.platform === "string") node.platform = msg.platform.slice(0, 32);
        if (typeof msg.arch === "string") node.arch = msg.arch.slice(0, 32);
        if (typeof msg.hostname === "string") node.hostname = msg.hostname.slice(0, 128);
        if (typeof msg.appVersion === "string") node.appVersion = msg.appVersion.slice(0, 32);
        if (msg.machineConfig && typeof msg.machineConfig === "object") {
          node.machineConfig = sanitizeMachineConfig(msg.machineConfig);
        }
        if (msg.capabilities && typeof msg.capabilities === "object") {
          node.capabilities = sanitizeCapabilities(msg.capabilities);
        }
        if (msg.providers && typeof msg.providers === "object") {
          node.providers = sanitizeProviders(msg.providers);
        }
        if (msg.usageScan !== undefined) {
          node.usageScan = sanitizeUsageScan(msg.usageScan);
        }
        this.nodesVersion += 1;
        this._persist();
        this.emit("node_status", this._buildNodeStatusEvent(node));

        ws.sendJson({
          type: "hub_welcome",
          nodeId: node.id,
          label: node.label,
          hubLabel: this.getLocalLabel(),
          usageManifest: this.getUsageManifest(node.id),
        });
        return;
      }

      if (msg.type === "node_status_update") {
        node.lastSeenAt = new Date().toISOString();
        if (msg.providers && typeof msg.providers === "object") {
          node.providers = sanitizeProviders(msg.providers);
        }
        if (msg.usageScan !== undefined) {
          node.usageScan = sanitizeUsageScan(msg.usageScan);
        }
        if (msg.machineConfig && typeof msg.machineConfig === "object") {
          node.machineConfig = sanitizeMachineConfig(msg.machineConfig);
        }
        this.emit("node_status", this._buildNodeStatusEvent(node));
        return;
      }

      if (msg.type === "usage_sync") {
        try {
          if (msg.usageScan !== undefined) {
            node.usageScan = sanitizeUsageScan(msg.usageScan);
          }
          const res = this.applyUsageSync(id, msg);
          ws.sendJson({
            type: "usage_sync_ack",
            batchId: msg.batchId || null,
            ok: true,
            syncedAt: res.syncedAt,
          });
          this.emit("node_status", this._buildNodeStatusEvent(node));
        } catch (err) {
          ws.sendJson({
            type: "usage_sync_ack",
            batchId: msg.batchId || null,
            ok: false,
            error: err.message,
          });
        }
        return;
      }

      if (msg.type === "quota_push" && msg.snapshot && typeof msg.snapshot === "object") {
        node.lastSeenAt = new Date().toISOString();
        this.emit("quota_push", { nodeId: id, snapshot: msg.snapshot });
        return;
      }

      if (msg.type === "node_heartbeat") {
        node.lastSeenAt = new Date().toISOString();
        ws.sendJson({ type: "node_heartbeat_ack", now: Date.now() });
      }
    });

    ws.on("close", () => {
      if (this.liveSockets.get(id) === ws) {
        this.liveSockets.delete(id);
        node.lastSeenAt = new Date().toISOString();
        this.nodesVersion += 1;
        this._persist();
        this.emit("node_status", this._buildNodeStatusEvent(node));
      }
    });
  }

  closeAll() {
    for (const ws of this.liveSockets.values()) {
      try {
        ws.close(1001, "Server shutting down");
      } catch {
        // Ignore
      }
    }
    this.liveSockets.clear();
    for (const db of this._dbs.values()) {
      try {
        db.close();
      } catch {
        // Ignore
      }
    }
    this._dbs.clear();
  }
}
