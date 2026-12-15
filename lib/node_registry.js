import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { StringDecoder } from "node:string_decoder";
import { CLI_TOOL_PERMISSIONS, atomicWriteFileSync, getConfigDir } from "./config.js";
import { pathLookupKey, uriToFsPath } from "./projects.js";
import {
  TUNNEL_BIN_HTTP_REQ_CHUNK,
  TUNNEL_BIN_HTTP_RES_CHUNK,
  TUNNEL_BIN_TERM_OUT,
  TUNNEL_CHUNK_BYTES,
  PriorityWsSender,
  decodeTunnelBinaryChunk,
  encodeTunnelBinaryChunk,
  formatNodeScopedId,
  isAllowedSpokeHttpRoute,
  parseNodeScopedId,
  sanitizeForwardRequestHeaders,
  sanitizeForwardResponseHeaders,
} from "./node_tunnel.js";

export const NODE_ID_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
export const NODE_AUTH_SCHEME = "AgyNode";
export const PAIR_CODE_TTL_MS = 10 * 60 * 1000;
const MAX_ACTIVE_PAIR_CODES = 32;
const MAX_CACHED_TRANSCRIPTS_PER_NODE = 40;
const MAX_CACHED_MESSAGES_PER_SESSION = 20;
const DEFAULT_HTTP_FORWARD_TIMEOUT_MS = 30_000;
const MAX_BUFFERED_FORWARD_BYTES = 25 * 1024 * 1024;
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

function sanitizeMachineConfig(raw, { includeReadOnly = true } = {}) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out = {};
  if (typeof raw.agyBin === "string") out.agyBin = raw.agyBin.trim().slice(0, 512);
  if (typeof raw.opencodeBin === "string") out.opencodeBin = raw.opencodeBin.trim().slice(0, 512);
  if (typeof raw.defaultCwd === "string") out.defaultCwd = raw.defaultCwd.trim().slice(0, 512);
  if (raw.sandbox !== undefined) out.sandbox = Boolean(raw.sandbox);
  if (raw.opencodeEnabled !== undefined) out.opencodeEnabled = Boolean(raw.opencodeEnabled);
  if (includeReadOnly) {
    if (raw.opencodeDetected !== undefined) {
      out.opencodeDetected = Boolean(raw.opencodeDetected);
    }
    if (typeof raw.cliToolPermission === "string") {
      const cleanPerm = raw.cliToolPermission.trim();
      if (cleanPerm === "" || CLI_TOOL_PERMISSIONS.includes(cleanPerm)) {
        out.cliToolPermission = cleanPerm;
      }
    }
    if (raw.allowNonWorkspaceAccess !== undefined) {
      out.allowNonWorkspaceAccess = Boolean(raw.allowNonWorkspaceAccess);
    }
    if (raw.useG1Credits !== undefined) {
      out.useG1Credits = Boolean(raw.useG1Credits);
    }
    if (raw.disableTelemetry !== undefined) {
      out.disableTelemetry = Boolean(raw.disableTelemetry);
    }
    if (raw.dangerouslySkipPermissions !== undefined) {
      out.dangerouslySkipPermissions = Boolean(raw.dangerouslySkipPermissions);
    }
  }
  return out;
}

function sanitizeCapabilities(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out = {};
  if (raw.noTerminal !== undefined) out.noTerminal = Boolean(raw.noTerminal);
  if (raw.lockMachineConfig !== undefined) out.lockMachineConfig = Boolean(raw.lockMachineConfig);
  if (raw.terminalMux !== undefined) out.terminalMux = Boolean(raw.terminalMux);
  if (raw.autoUpdate !== undefined) out.autoUpdate = Boolean(raw.autoUpdate);
  if (raw.customizationsSync !== undefined) out.customizationsSync = Boolean(raw.customizationsSync);
  if (raw.agyCliUpdate !== undefined) out.agyCliUpdate = Boolean(raw.agyCliUpdate);
  if (raw.mcpManagement !== undefined) out.mcpManagement = Boolean(raw.mcpManagement);
  return out;
}

function sanitizeAgyCliUpdateStatus(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const status = typeof raw.status === "string" ? raw.status.trim().slice(0, 48) : "";
  if (!status) return null;
  const hoursRaw = Number(raw.intervalHours);
  const intervalHours =
    Number.isFinite(hoursRaw) && hoursRaw >= 0 ? Math.min(168, Math.floor(hoursRaw)) : 6;
  return {
    status,
    enabled: Boolean(raw.enabled),
    intervalHours,
    locked: Boolean(raw.locked),
    envDisabled: Boolean(raw.envDisabled),
    runningVersion: typeof raw.runningVersion === "string" ? raw.runningVersion.slice(0, 32) : "",
    diskVersion: typeof raw.diskVersion === "string" ? raw.diskVersion.slice(0, 32) : "",
    latestVersion: typeof raw.latestVersion === "string" ? raw.latestVersion.slice(0, 32) : "",
    updateAvailable: Boolean(raw.updateAvailable),
    checkedAt: typeof raw.checkedAt === "string" ? raw.checkedAt.slice(0, 64) : null,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt.slice(0, 64) : null,
    updatedFrom: typeof raw.updatedFrom === "string" ? raw.updatedFrom.slice(0, 32) : "",
    updatedTo: typeof raw.updatedTo === "string" ? raw.updatedTo.slice(0, 32) : "",
    error: typeof raw.error === "string" && raw.error ? raw.error.slice(0, 240) : null,
  };
}

function sanitizeUpdateStatus(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const status = typeof raw.status === "string" ? raw.status.trim().slice(0, 48) : "";
  if (!status) return null;
  return {
    status,
    checkedAt: typeof raw.checkedAt === "string" ? raw.checkedAt.slice(0, 64) : null,
    currentSha: typeof raw.currentSha === "string" ? raw.currentSha.slice(0, 40) : "",
    targetSha: typeof raw.targetSha === "string" ? raw.targetSha.slice(0, 40) : "",
    error: typeof raw.error === "string" && raw.error ? raw.error.slice(0, 200) : null,
  };
}

function sanitizeCustomizationsStatus(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const toInt = (v) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.trunc(Number(v)) : 0);
  const bundleHash = typeof raw.bundleHash === "string" ? raw.bundleHash.trim().slice(0, 64) : "";
  const syncedAt = typeof raw.syncedAt === "string" ? raw.syncedAt.slice(0, 64) : null;
  const error = typeof raw.error === "string" && raw.error ? raw.error.slice(0, 200) : null;
  const locked = Boolean(raw.locked);
  if (!bundleHash && !syncedAt && !error && !locked) return null;
  return {
    bundleHash,
    syncedAt,
    fileCount: toInt(raw.fileCount),
    written: toInt(raw.written),
    deleted: toInt(raw.deleted),
    backedUpGeminiMd: Boolean(raw.backedUpGeminiMd),
    locked,
    error,
  };
}

export function isVersionBelow(versionStr, minStr) {
  const parse = (s) => {
    const clean = String(s || "").trim();
    const m = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:[.-]([0-9a-zA-Z._-]+))?$/.exec(clean);
    if (!m) return null;
    return {
      nums: [Number(m[1] || 0), Number(m[2] || 0), Number(m[3] || 0)],
      suffix: m[4] || "",
    };
  };
  const a = parse(versionStr);
  const b = parse(minStr);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) {
    if (a.nums[i] < b.nums[i]) return true;
    if (a.nums[i] > b.nums[i]) return false;
  }
  if (!a.suffix && !b.suffix) return false;
  if (a.suffix && !b.suffix) return true;
  if (!a.suffix && b.suffix) return false;
  const sa = a.suffix.split(".");
  const sb = b.suffix.split(".");
  const len = Math.max(sa.length, sb.length);
  for (let i = 0; i < len; i++) {
    const pa = sa[i];
    const pb = sb[i];
    if (pa === undefined) return true;
    if (pb === undefined) return false;
    const na = /^\d+$/.test(pa) ? Number(pa) : null;
    const nb = /^\d+$/.test(pb) ? Number(pb) : null;
    if (na !== null && nb !== null) {
      if (na < nb) return true;
      if (na > nb) return false;
    } else if (na !== null) {
      return true;
    } else if (nb !== null) {
      return false;
    } else if (pa !== pb) {
      return pa < pb;
    }
  }
  return false;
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
    monitorLogCount: toInt(raw.monitorLogCount),
    monitorCallCount: toInt(raw.monitorCallCount),
    skippedTranscriptCount: toInt(raw.skippedTranscriptCount),
    readError: typeof raw.readError === "string" && raw.readError ? raw.readError.slice(0, 160) : null,
  };
}

function sanitizeInventory(raw) {
  const empty = {
    sessions: [],
    projects: [],
    workspaces: [],
    defaultParentDir: "~/Projects",
    homeDir: "",
    pathSep: "/",
    skillCommands: [],
    loadedSessions: [],
  };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return empty;
  const cleanSessions = Array.isArray(raw.sessions)
    ? raw.sessions
        .filter((s) => s && typeof s === "object" && typeof s.sessionId === "string" && s.sessionId)
        .slice(0, 2000)
        .map((s) => ({ ...s }))
    : [];
  const cleanProjects = Array.isArray(raw.projects)
    ? raw.projects
        .filter((p) => p && typeof p === "object" && (p.key || p.cwd))
        .slice(0, 500)
        .map((p) => {
          const cleanCwd = typeof p.cwd === "string" ? p.cwd : "";
          return {
            id: typeof p.id === "string" ? p.id : "",
            key: typeof p.key === "string" ? p.key : "",
            name: typeof p.name === "string" ? p.name : "",
            cwd: cleanCwd,
            cwdExists: Boolean(cleanCwd) && p.cwdExists !== false,
            isTemp: Boolean(p.isTemp),
            workspacePaths: Array.isArray(p.workspacePaths) ? p.workspacePaths.filter((x) => typeof x === "string") : [],
            count: Number.isFinite(Number(p.count)) ? Number(p.count) : 0,
            updatedAt: typeof p.updatedAt === "string" ? p.updatedAt : "",
          };
        })
    : [];
  const cleanWorkspaces = Array.isArray(raw.workspaces)
    ? raw.workspaces
        .filter((w) => w && typeof w === "object" && typeof w.path === "string" && w.path)
        .slice(0, 500)
        .map((w) => ({
          path: w.path,
          label: typeof w.label === "string" ? w.label : w.path,
          projectKey: typeof w.projectKey === "string" ? w.projectKey : "",
        }))
    : [];
  const cleanSkills = Array.isArray(raw.skillCommands)
    ? raw.skillCommands
        .filter((c) => c && typeof c === "object" && typeof c.name === "string" && c.name)
        .slice(0, 250)
        .map((c) => ({
          name: String(c.name).slice(0, 128),
          desc: typeof c.desc === "string" ? c.desc.slice(0, 256) : "",
          scope: typeof c.scope === "string" ? c.scope.slice(0, 32) : "global",
        }))
    : [];
  const cleanLoaded = Array.isArray(raw.loadedSessions)
    ? raw.loadedSessions.filter((id) => typeof id === "string" && id).slice(0, 128)
    : [];
  return {
    sessions: cleanSessions,
    projects: cleanProjects,
    workspaces: cleanWorkspaces,
    defaultParentDir:
      typeof raw.defaultParentDir === "string" && raw.defaultParentDir.trim()
        ? raw.defaultParentDir.trim().slice(0, 512)
        : "~/Projects",
    homeDir:
      typeof raw.homeDir === "string" && raw.homeDir.trim()
        ? raw.homeDir.trim().slice(0, 512)
        : "",
    pathSep: raw.pathSep === "\\" ? "\\" : "/",
    skillCommands: cleanSkills,
    loadedSessions: cleanLoaded,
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
    this.appVersion = typeof opts.appVersion === "string" ? opts.appVersion.trim().slice(0, 32) : "";
    this.getSharedSettings = typeof opts.getSharedSettings === "function" ? opts.getSharedSettings : null;
    this.getLatestAgyVersionFn =
      typeof opts.getLatestAgyVersionFn === "function" ? opts.getLatestAgyVersionFn : null;
    this.isLocalSessionFn = typeof opts.isLocalSessionFn === "function" ? opts.isLocalSessionFn : null;
    this.stateStore = opts.stateStore || null;
    this.onBeforeRevokeArchive =
      typeof opts.onBeforeRevokeArchive === "function" ? opts.onBeforeRevokeArchive : null;
    this.liveSockets = new Map();
    this.senders = new Map();
    this.pairCodes = new Map();
    this._dbs = new Map();
    this._nodeUsageMemory = new Map();
    this._inventories = new Map();
    this._sessionIndex = new Map();
    this._pinnedSessions = new Map();
    this._activeRemoteSubs = new Map();
    this._httpStreams = new Map();
    this._nextStreamId = 1;
    this._termChannels = new Map();
    this._nextTermChannelId = 1;
    this.termOpenTimeoutMs = Number(opts.termOpenTimeoutMs || 10_000);
    this.usageVersion = 0;
    this.nodesVersion = 0;
    this._loadAllSavedInventories();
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
          gitSha: typeof raw.gitSha === "string" ? raw.gitSha.slice(0, 40) : "",
          machineConfig: sanitizeMachineConfig(raw.machineConfig),
          capabilities: sanitizeCapabilities(raw.capabilities),
          providers: sanitizeProviders(raw.providers),
          usageScan: sanitizeUsageScan(raw.usageScan),
          updateStatus: sanitizeUpdateStatus(raw.updateStatus),
          agyCliUpdateStatus: sanitizeAgyCliUpdateStatus(raw.agyCliUpdateStatus),
          customizationsStatus: sanitizeCustomizationsStatus(raw.customizationsStatus),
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

  _serializePublicNode(n) {
    const cache = this._loadNodeUsageMemory(n.id);
    const inv = this._inventories.get(n.id);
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
      gitSha: n.gitSha || "",
      machineConfig: { ...(n.machineConfig || {}) },
      capabilities: { ...(n.capabilities || {}) },
      providers: n.providers ? { ...n.providers } : {},
      usageScan: n.usageScan ? { ...n.usageScan } : null,
      updateStatus: n.updateStatus ? { ...n.updateStatus } : null,
      agyCliUpdateStatus: n.agyCliUpdateStatus ? { ...n.agyCliUpdateStatus } : null,
      customizationsStatus: n.customizationsStatus ? { ...n.customizationsStatus } : null,
      transcriptCount: cache.rawTranscripts.size,
      hasInventory: Boolean(inv),
      sessionCount: Array.isArray(inv?.sessions) ? inv.sessions.length : 0,
    };
  }

  listNodes() {
    return this.state.nodes.map((n) => this._serializePublicNode(n));
  }

  getNode(nodeId) {
    if (nodeId === "local") {
      return { id: "local", label: this.getLocalLabel(), online: true };
    }
    const clean = String(nodeId || "").trim().toLowerCase();
    if (!NODE_ID_RE.test(clean)) return null;
    const node = this._findNode(clean);
    return node ? this._serializePublicNode(node) : null;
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
      return this.pushMachineConfig(id, patch.machineConfig, { extraLabelPatch: patch.label });
    }
    this.nodesVersion += 1;
    this.usageVersion += 1;
    this._persist();
    this.emit("nodes_updated", { nodes: this.listNodes(), localLabel: this.getLocalLabel() });
    this.emit("node_status", this._buildNodeStatusEvent(node));
    return this.listNodes().find((n) => n.id === id);
  }

  pushMachineConfig(nodeId, machinePatch = {}, opts = {}) {
    const id = assertValidNodeId(nodeId);
    const node = this._findNode(id);
    if (!node) throw badNodeError(`Node not found: ${id}`, 404);
    if (node.capabilities?.lockMachineConfig) {
      throw badNodeError(`Machine config is locked by --lock-machine-config on ${node.label}`, 403);
    }
    if (opts.extraLabelPatch !== undefined) {
      node.label = sanitizeLabel(opts.extraLabelPatch, node.label);
    }
    const cleanPatch = sanitizeMachineConfig(machinePatch, { includeReadOnly: false });
    node.machineConfig = {
      ...node.machineConfig,
      ...cleanPatch,
    };
    this.nodesVersion += 1;
    this.usageVersion += 1;
    this._persist();
    const sender = this.senders.get(id);
    if (sender) {
      sender.sendRealtime({
        type: "machine_config_update",
        patch: { ...node.machineConfig },
        machineConfig: { ...node.machineConfig },
      });
    }
    this.emit("nodes_updated", { nodes: this.listNodes(), localLabel: this.getLocalLabel() });
    this.emit("node_status", this._buildNodeStatusEvent(node));
    return this.listNodes().find((n) => n.id === id);
  }

  broadcastSharedSettings(sharedSettings = {}) {
    if (!sharedSettings || typeof sharedSettings !== "object") return;
    for (const sender of this.senders.values()) {
      sender.sendRealtime({ type: "settings_sync", settings: sharedSettings });
    }
  }

  sendNodeSubscribe(nodeId, { sessionId, cwd = "", provider = null, action = "add" } = {}) {
    const id = String(nodeId || "").trim();
    const sid = String(sessionId || "").trim();
    if (!id || id === "local" || !sid) return;
    let map = this._activeRemoteSubs.get(id);
    if (!map) {
      map = new Map();
      this._activeRemoteSubs.set(id, map);
    }
    if (action === "remove") {
      map.delete(sid);
    } else {
      map.set(sid, { sessionId: sid, cwd: String(cwd || ""), provider: provider || null });
    }
    const sender = this.senders.get(id);
    if (sender) {
      sender.sendRealtime({
        type: "node_subscribe",
        action: action === "remove" ? "remove" : "add",
        sessionId: sid,
        cwd: String(cwd || ""),
        provider: provider || null,
      });
    }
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
      this.senders.delete(id);
      try {
        liveWs.close(4401, "Node token rotated");
      } catch {
        // Ignore close error
      }
    }
    this._abortNodeStreams(id, `Node "${node.label || id}" token rotated`, 502);
    const pair = this.createPairCode({ label: node.label, nodeId: id }, nowMs);
    this.emit("node_status", this._buildNodeStatusEvent(node));
    return pair;
  }

  revokeNode(nodeId, { preserveUsage = false } = {}) {
    const id = assertValidNodeId(nodeId);
    const idx = this.state.nodes.findIndex((n) => n.id === id);
    if (idx === -1) throw badNodeError(`Node not found: ${id}`, 404);

    const [removed] = this.state.nodes.splice(idx, 1);
    for (const [code, entry] of this.pairCodes.entries()) {
      if (entry?.nodeId === id) this.pairCodes.delete(code);
    }

    if (preserveUsage && this.onBeforeRevokeArchive) {
      try {
        const cache = this._loadNodeUsageMemory(id);
        this.onBeforeRevokeArchive(id, removed?.label || id, cache);
      } catch {
        // Non-fatal archive failure
      }
    }

    const liveWs = this.liveSockets.get(id);
    if (liveWs) {
      this.liveSockets.delete(id);
      this.senders.delete(id);
      try {
        liveWs.close(4401, "Node revoked");
      } catch {
        // Ignore close error
      }
    }
    this._abortNodeStreams(id, `Node "${removed?.label || id}" revoked`, 502);
    this._inventories.delete(id);
    this._pinnedSessions.delete(id);
    this._activeRemoteSubs.delete(id);
    this._rebuildSessionIndex();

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
        meta_json TEXT NOT NULL,
        deleted_on_disk_at TEXT
      );
      CREATE TABLE IF NOT EXISTS meta_entries (
        cid TEXT PRIMARY KEY,
        meta_json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS transcript_cache (
        session_id TEXT PRIMARY KEY,
        payload_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
    const tCols = new Set(
      db.prepare("PRAGMA table_info(transcripts)").all().map((r) => String(r.name || "")),
    );
    if (!tCols.has("deleted_on_disk_at")) {
      db.exec("ALTER TABLE transcripts ADD COLUMN deleted_on_disk_at TEXT");
    }
    this._dbs.set(id, db);
    return db;
  }

  _loadAllSavedInventories() {
    for (const node of this.state.nodes) {
      const dbPath = path.join(this.nodesDir, node.id, "usage.sqlite");
      if (!fs.existsSync(dbPath)) continue;
      try {
        const db = this._getNodeDb(node.id);
        const row = db.prepare("SELECT value FROM kv WHERE key = 'inventory_json'").get();
        if (row?.value) {
          this._inventories.set(node.id, sanitizeInventory(JSON.parse(String(row.value))));
        }
      } catch {
        // Ignore corrupt saved inventory
      }
    }
    this._rebuildSessionIndex();
  }

  _setNodeInventory(nodeId, rawInv) {
    const id = assertValidNodeId(nodeId);
    const clean = sanitizeInventory(rawInv);
    this._inventories.set(id, clean);
    this._rebuildSessionIndex();
    try {
      const db = this._getNodeDb(id);
      db.prepare(`
        INSERT INTO kv (key, value) VALUES ('inventory_json', ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
      `).run(JSON.stringify(clean));
    } catch {
      // Non-fatal persistence failure
    }
    return clean;
  }

  _rebuildSessionIndex() {
    const next = new Map();
    const now = Date.now();
    for (const node of this.state.nodes) {
      const inv = this._inventories.get(node.id);
      if (inv) {
        for (const s of inv.sessions) {
          this._indexSessionObject(node.id, s, next);
        }
        for (const lid of inv.loadedSessions || []) {
          if (this._canAssign(node.id, lid, next)) next.set(lid, node.id);
        }
      }
      const pinned = this._pinnedSessions.get(node.id);
      if (pinned) {
        for (const [sid, exp] of pinned.entries()) {
          if (exp <= now) {
            pinned.delete(sid);
            continue;
          }
          if (this._canAssign(node.id, sid, next)) {
            next.set(sid, node.id);
          }
        }
        if (pinned.size === 0) this._pinnedSessions.delete(node.id);
      }
    }
    this._sessionIndex = next;
  }

  _canAssign(nodeId, rawId, targetMap = this._sessionIndex) {
    const sid = String(rawId || "").trim();
    if (!sid) return false;
    if (this.isLocalSessionFn && this.isLocalSessionFn(sid)) return false;
    const owner = targetMap.get(sid);
    if (owner && owner !== nodeId) return false;
    return true;
  }

  _indexSessionObject(nodeId, s, targetMap = this._sessionIndex) {
    if (!s || typeof s !== "object") return;
    for (const rawId of [s.sessionId, s.activeSessionId]) {
      if (this._canAssign(nodeId, rawId, targetMap)) {
        targetMap.set(String(rawId).trim(), nodeId);
      }
    }
    if (Array.isArray(s.thread?.segments)) {
      for (const seg of s.thread.segments) {
        if (seg?.sessionId && this._canAssign(nodeId, seg.sessionId, targetMap)) {
          targetMap.set(String(seg.sessionId).trim(), nodeId);
        }
      }
    }
  }

  canNodeOwnSession(nodeId, sid) {
    return this._canAssign(nodeId, sid, this._sessionIndex);
  }

  registerSessionIds(nodeId, ids = []) {
    const id = assertValidNodeId(nodeId);
    let pinned = this._pinnedSessions.get(id);
    if (!pinned) {
      pinned = new Map();
      this._pinnedSessions.set(id, pinned);
    }
    const expiresAt = Date.now() + 10 * 60_000;
    for (const rawId of ids || []) {
      if (this._canAssign(id, rawId, this._sessionIndex)) {
        const clean = String(rawId).trim();
        this._sessionIndex.set(clean, id);
        pinned.set(clean, expiresAt);
      }
    }
  }

  unregisterSessionIds(nodeId, ids = []) {
    const id = assertValidNodeId(nodeId);
    const pinned = this._pinnedSessions.get(id);
    for (const rawId of ids || []) {
      const clean = String(rawId || "").trim();
      if (!clean) continue;
      if (this._sessionIndex.get(clean) === id) {
        this._sessionIndex.delete(clean);
      }
      pinned?.delete(clean);
    }
    if (pinned && pinned.size === 0) this._pinnedSessions.delete(id);
  }

  resolveSessionNode(sessionId) {
    const sid = String(sessionId || "").trim();
    if (!sid) return null;
    if (this.isLocalSessionFn && this.isLocalSessionFn(sid)) return null;
    return this._sessionIndex.get(sid) || null;
  }

  saveTranscriptCache(nodeId, sessionId, payload) {
    const id = assertValidNodeId(nodeId);
    const sid = String(sessionId || "").trim();
    if (!sid || !payload || typeof payload !== "object") return;
    if (!this.canNodeOwnSession(id, sid)) return;
    const trimmed = {
      ...payload,
      sessionId: sid,
      messages: Array.isArray(payload.messages) ? payload.messages.slice(-MAX_CACHED_MESSAGES_PER_SESSION) : [],
      hasMore: false,
    };
    try {
      const db = this._getNodeDb(id);
      const nowIso = new Date().toISOString();
      db.prepare(`
        INSERT INTO transcript_cache (session_id, payload_json, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(session_id) DO UPDATE SET
          payload_json = excluded.payload_json,
          updated_at = excluded.updated_at
      `).run(sid, JSON.stringify(trimmed), nowIso);
      const excess = db
        .prepare("SELECT session_id FROM transcript_cache ORDER BY updated_at DESC LIMIT -1 OFFSET ?")
        .all(MAX_CACHED_TRANSCRIPTS_PER_NODE);
      if (excess.length) {
        const del = db.prepare("DELETE FROM transcript_cache WHERE session_id = ?");
        for (const row of excess) del.run(row.session_id);
      }
    } catch {
      // Ignore cache persistence error
    }
  }

  getNodeHomeDir(nodeId) {
    const id = String(nodeId || "").trim();
    if (!id) return "";
    return this._inventories.get(id)?.homeDir || "";
  }

  getCachedTranscript(nodeId, sessionId, { chatMetaStore = null } = {}) {
    const id = assertValidNodeId(nodeId);
    const node = this._findNode(id);
    if (!node) return null;
    const sid = String(sessionId || "").trim();
    if (!sid) return null;
    const online = this.liveSockets.has(id);
    const meta = chatMetaStore ? chatMetaStore.get(sid) : null;
    const inv = this._inventories.get(id) || null;
    const invSess = inv?.sessions?.find((s) => s.sessionId === sid) || null;

    let cached = null;
    try {
      const db = this._getNodeDb(id);
      const row = db.prepare("SELECT payload_json FROM transcript_cache WHERE session_id = ?").get(sid);
      if (row?.payload_json) {
        cached = JSON.parse(String(row.payload_json));
      }
    } catch {
      cached = null;
    }

    if (!cached && !invSess) return null;
    const base = cached || {
      sessionId: sid,
      provider: invSess?.provider || "agy",
      cwd: invSess?.cwd || "",
      projectId: invSess?.projectId || "",
      projectName: invSess?.projectName || "",
      projectKey: invSess?.projectKey || "",
      projectCwd: invSess?.projectCwd || "",
      projectWorkspacePaths: invSess?.projectWorkspacePaths || [],
      title: invSess?.title || "Conversation",
      messages: [],
    };
    const out = {
      ...base,
      sessionId: sid,
      hasDiskHistory: true,
      acpAttached: false,
      busy: false,
      busyStartedAt: null,
      source: "offline_cache",
      hasMore: false,
      offline: true,
      nodeId: id,
      nodeLabel: node.label,
      nodeOnline: online,
      ...(meta?.customTitle ? { title: meta.customTitle, hasCustomTitle: true } : {}),
      ...(meta ? { archived: Boolean(meta.archived), archivedAt: meta.archivedAt || null } : {}),
    };
    let rawKey =
      base.projectKey ||
      (base.projectId ? `id:${base.projectId}` : base.cwd ? `cwd:${base.cwd}` : "__unassigned__");
    if (this.stateStore) {
      const ovId = meta?.projectOverrideId || this.stateStore.getChatOverride?.(sid)?.projectOverrideId || "";
      if (ovId) {
        const canonId = this.stateStore.resolveCanonicalProjectId(ovId, { nodeId: id }) || ovId;
        const proj = canonId ? this.stateStore.getProject(canonId) : null;
        if (proj && !proj.hidden && !proj.mergedIntoId && proj.nodeId === id) {
          const spokePrefix = `node:${id}:`;
          const displayId =
            proj.externalId && proj.id === `${spokePrefix}${proj.externalId}`
              ? proj.externalId
              : proj.id;
          const projWsPaths =
            Array.isArray(proj.workspacePaths) && proj.workspacePaths.length
              ? [...proj.workspacePaths]
              : proj.primaryCwd
                ? [proj.primaryCwd]
                : [];
          const projCwd = proj.primaryCwd || projWsPaths[0] || "";
          const nodeHomeDir = inv?.homeDir || "";
          if (
            !projCwd &&
            projWsPaths.length === 0 &&
            nodeHomeDir &&
            out.cwd &&
            pathLookupKey(out.cwd, node.platform) === pathLookupKey(nodeHomeDir, node.platform)
          ) {
            out.cwd = "";
          }
          out.projectId = displayId;
          out.projectName = proj.name;
          out.projectCwd = projCwd;
          out.projectWorkspacePaths = projWsPaths;
          rawKey = displayId.startsWith(spokePrefix) ? displayId.slice(spokePrefix.length) : displayId;
        }
      }
    }
    const safeRawKey = String(rawKey || "").startsWith(`node:${id}:`)
      ? String(rawKey).slice(`node:${id}:`.length)
      : String(rawKey || "");
    out.projectKey = formatNodeScopedId(id, safeRawKey);
    return out;
  }

  deleteCachedSession(nodeId, sessionId) {
    const id = assertValidNodeId(nodeId);
    const sid = String(sessionId || "").trim();
    if (!sid) return;
    const inv = this._inventories.get(id);
    if (inv) {
      inv.sessions = inv.sessions.filter((s) => s.sessionId !== sid);
      try {
        const db = this._getNodeDb(id);
        db.prepare(`
          INSERT INTO kv (key, value) VALUES ('inventory_json', ?)
          ON CONFLICT(key) DO UPDATE SET value = excluded.value
        `).run(JSON.stringify(inv));
      } catch {
        // ignore
      }
    }
    try {
      const db = this._getNodeDb(id);
      db.prepare("DELETE FROM transcript_cache WHERE session_id = ?").run(sid);
    } catch {
      // ignore
    }
    if (this._sessionIndex.get(sid) === id) {
      this._sessionIndex.delete(sid);
    }
  }

  listRemoteInventory({ chatMetaStore = null } = {}) {
    const sessions = [];
    const projects = [];
    const workspaces = [];
    const nodeDefaults = {};
    const skillCommandsByNode = {};

    for (const node of this.state.nodes) {
      const inv = this._inventories.get(node.id);
      const online = this.liveSockets.has(node.id);
      const pathSep = inv?.pathSep || (node.platform === "win32" ? "\\" : "/");
      nodeDefaults[node.id] = {
        label: node.label,
        online,
        platform: node.platform || "",
        defaultParentDir: inv?.defaultParentDir || "~/Projects",
        pathSep,
      };
      if (!inv) {
        skillCommandsByNode[node.id] = [];
        if (this.stateStore) {
          const spokePrefix = `node:${node.id}:`;
          for (const sp of this.stateStore.listProjects({ nodeId: node.id, includeHidden: false })) {
            const rawSpId =
              sp.externalId && sp.id === `${spokePrefix}${sp.externalId}`
                ? sp.externalId
                : sp.id.startsWith(spokePrefix)
                  ? sp.id.slice(spokePrefix.length)
                  : sp.id;
            const cwd = sp.primaryCwd || sp.workspacePaths?.[0] || "";
            projects.push({
              id: sp.id,
              rawKey: rawSpId,
              key: formatNodeScopedId(node.id, rawSpId),
              name: sp.name,
              cwd,
              cwdExists: Boolean(cwd),
              isTemp: false,
              source: sp.source || "antigravity",
              workspacePaths: [...(sp.workspacePaths || [])],
              count: 0,
              updatedAt: sp.updatedAt || "",
              nodeId: node.id,
              nodeLabel: node.label,
              nodeOnline: online,
            });
          }
        }
        continue;
      }
      skillCommandsByNode[node.id] = inv.skillCommands || [];

      if (this.stateStore) {
        const extSpokeProjects = (inv.projects || [])
          .filter((p) => p && p.id && p.id !== "default-cli-project" && p.id !== "outside-of-project")
          .map((p) => ({
            id: p.id,
            name: p.name || p.id,
            workspacePaths: Array.isArray(p.workspacePaths) ? p.workspacePaths : p.cwd ? [p.cwd] : [],
          }));
        if (extSpokeProjects.length) {
          this.stateStore.syncExternalProjects(node.id, node.label, extSpokeProjects);
        }
      }

      const hiddenSqlPaths = this.stateStore ? this.stateStore.getHiddenWorkspacePaths(node.id) : new Set();

      for (const s of inv.sessions) {
        const meta = chatMetaStore ? chatMetaStore.get(s.sessionId) : null;
        let effCwd = s.cwd || "";
        let effProjId = s.projectId || "";
        let effProjName = s.projectName || "";
        let effProjCwd = s.projectCwd || "";
        let effProjWsPaths = Array.isArray(s.projectWorkspacePaths) ? [...s.projectWorkspacePaths] : [];
        let rawKey =
          s.projectKey ||
          (effProjId ? `id:${effProjId}` : effCwd ? `cwd:${effCwd}` : "__unassigned__");

        if (this.stateStore) {
          const ovId = meta?.projectOverrideId || this.stateStore.getChatOverride(s.sessionId)?.projectOverrideId;
          let matchedProj = null;
          if (ovId) {
            const canonId = this.stateStore.resolveCanonicalProjectId(ovId, { nodeId: node.id }) || ovId;
            matchedProj = this.stateStore.getProject(canonId);
          } else {
            matchedProj =
              this.stateStore.resolveProjectForLookup({
                nodeId: node.id,
                projectId: effProjId,
                projectKey: rawKey,
                cwd: effCwd || effProjCwd,
              })?.project || null;
          }
          if (matchedProj && !matchedProj.hidden && !matchedProj.mergedIntoId && matchedProj.nodeId === node.id) {
            const spokeScopedPrefix = `node:${node.id}:`;
            const displayProjId =
              matchedProj.nodeId === node.id &&
              matchedProj.externalId &&
              matchedProj.id === `${spokeScopedPrefix}${matchedProj.externalId}`
                ? matchedProj.externalId
                : matchedProj.id;
            const projWsPaths =
              Array.isArray(matchedProj.workspacePaths) && matchedProj.workspacePaths.length
                ? [...matchedProj.workspacePaths]
                : matchedProj.primaryCwd
                  ? [matchedProj.primaryCwd]
                  : [];
            const projCwd = matchedProj.primaryCwd || projWsPaths[0] || "";
            if (
              !projCwd &&
              projWsPaths.length === 0 &&
              inv.homeDir &&
              effCwd &&
              pathLookupKey(effCwd, node.platform) === pathLookupKey(inv.homeDir, node.platform)
            ) {
              effCwd = "";
            }
            effProjId = displayProjId;
            effProjName = matchedProj.name;
            rawKey = displayProjId.startsWith(spokeScopedPrefix)
              ? displayProjId.slice(spokeScopedPrefix.length)
              : displayProjId;
            effProjCwd = projCwd;
            effProjWsPaths = projWsPaths;
          }
        }

        const safeRawKey = String(rawKey || "").startsWith(`node:${node.id}:`)
          ? String(rawKey).slice(`node:${node.id}:`.length)
          : String(rawKey || "");
        sessions.push({
          ...s,
          cwd: effCwd,
          projectId: effProjId,
          projectName: effProjName,
          projectCwd: effProjCwd,
          projectWorkspacePaths: effProjWsPaths,
          nodeId: node.id,
          nodeLabel: node.label,
          nodeOnline: online,
          offline: !online,
          busy: online ? Boolean(s.busy) : false,
          busyStartedAt: online && s.busy ? s.busyStartedAt || null : null,
          projectKey: formatNodeScopedId(node.id, safeRawKey),
          ...(meta?.customTitle ? { title: meta.customTitle, hasCustomTitle: true } : {}),
          ...(meta ? { archived: Boolean(meta.archived), archivedAt: meta.archivedAt || null } : {}),
        });
      }

      const seenProjRawKeys = new Set();
      const spokePrefix = `node:${node.id}:`;
      const stripNodeScope = (val) => {
        const str = String(val || "");
        return str.startsWith(spokePrefix) ? str.slice(spokePrefix.length) : str;
      };
      for (const p of inv.projects) {
        const rawKey = stripNodeScope(
          p.key || (p.id ? `id:${p.id}` : p.cwd ? `cwd:${p.cwd}` : "__unassigned__"),
        );
        let outProj = { ...p };
        if (this.stateStore) {
          const matched = this.stateStore.resolveProjectForLookup({
            nodeId: node.id,
            projectId: p.id || "",
            projectKey: rawKey,
            cwd: p.cwd || "",
          })?.project;
          if (matched) {
            if (matched.hidden || matched.mergedIntoId) continue;
            const outId =
              matched.nodeId === node.id &&
              matched.externalId &&
              matched.id === `${spokePrefix}${matched.externalId}`
                ? matched.externalId
                : matched.id;
            const projWsPaths =
              Array.isArray(matched.workspacePaths) && matched.workspacePaths.length
                ? [...matched.workspacePaths]
                : matched.primaryCwd
                  ? [matched.primaryCwd]
                  : [];
            const projCwd = matched.primaryCwd || projWsPaths[0] || "";
            outProj = {
              ...outProj,
              id: outId,
              name: matched.name,
              cwd: projCwd,
              cwdExists: Boolean(projCwd) && outProj.cwdExists !== false,
              source: matched.source || outProj.source || "",
              updatedAt: outProj.updatedAt || matched.updatedAt || "",
              workspacePaths: projWsPaths,
            };
          }
        }
        const finalRawKey = stripNodeScope(outProj.id || rawKey);
        if (seenProjRawKeys.has(finalRawKey)) continue;
        seenProjRawKeys.add(finalRawKey);
        projects.push({
          ...outProj,
          rawKey: finalRawKey,
          key: formatNodeScopedId(node.id, finalRawKey),
          nodeId: node.id,
          nodeLabel: node.label,
          nodeOnline: online,
        });
      }

      if (this.stateStore) {
        for (const sp of this.stateStore.listProjects({ nodeId: node.id, includeHidden: false })) {
          const rawSpId = stripNodeScope(
            sp.externalId && sp.id === `${spokePrefix}${sp.externalId}` ? sp.externalId : sp.id,
          );
          if (seenProjRawKeys.has(rawSpId)) continue;
          seenProjRawKeys.add(rawSpId);
          const cwd = sp.primaryCwd || sp.workspacePaths?.[0] || "";
          projects.push({
            id: sp.id,
            rawKey: rawSpId,
            key: formatNodeScopedId(node.id, rawSpId),
            name: sp.name,
            cwd,
            cwdExists: Boolean(cwd),
            isTemp: false,
            source: sp.source || "antigravity",
            workspacePaths: [...(sp.workspacePaths || [])],
            count: 0,
            updatedAt: sp.updatedAt || "",
            nodeId: node.id,
            nodeLabel: node.label,
            nodeOnline: online,
          });
        }
      }

      const seenWsPaths = new Set();
      for (const w of inv.workspaces) {
        const lp = w?.path ? pathLookupKey(uriToFsPath(w.path) || w.path) : "";
        if (lp && hiddenSqlPaths.has(lp)) continue;
        if (lp) seenWsPaths.add(lp);
        const cleanWsProjKey = w.projectKey ? stripNodeScope(w.projectKey) : "";
        workspaces.push({
          ...w,
          projectKey: cleanWsProjKey ? formatNodeScopedId(node.id, cleanWsProjKey) : "",
          nodeId: node.id,
          nodeLabel: node.label,
          nodeOnline: online,
        });
      }
      if (this.stateStore) {
        for (const sp of this.stateStore.listProjects({ nodeId: node.id, includeHidden: false })) {
          const rawSpKey = stripNodeScope(
            sp.externalId && sp.id === `${spokePrefix}${sp.externalId}` ? sp.externalId : sp.id,
          );
          for (const wp of sp.workspacePaths || []) {
            const lp = pathLookupKey(wp);
            if (!lp || seenWsPaths.has(lp)) continue;
            seenWsPaths.add(lp);
            workspaces.push({
              path: wp,
              label: wp,
              projectKey: formatNodeScopedId(node.id, rawSpKey),
              nodeId: node.id,
              nodeLabel: node.label,
              nodeOnline: online,
            });
          }
        }
      }
    }

    return { sessions, projects, workspaces, nodeDefaults, skillCommandsByNode };
  }

  _closeNodeTerminals(nodeId, closeCode = 4502, reason = "Spoke disconnected") {
    for (const [key, ch] of this._termChannels.entries()) {
      if (ch.nodeId !== nodeId) continue;
      this._termChannels.delete(key);
      if (ch.readyTimer) {
        clearTimeout(ch.readyTimer);
        ch.readyTimer = null;
      }
      ch.closed = true;
      if (ch.ws && !ch.ws.closed) {
        try {
          ch.ws.sendJson({ type: "error", code: closeCode, error: reason });
        } catch {
          // Ignore send error
        }
        try {
          ch.ws.close(closeCode, String(reason || "Spoke disconnected").slice(0, 120));
        } catch {
          // Ignore close error
        }
      }
    }
  }

  _abortNodeStreams(nodeId, reason = "Spoke disconnected", statusCode = 502) {
    for (const [streamId, st] of this._httpStreams.entries()) {
      if (st.nodeId !== nodeId) continue;
      this._httpStreams.delete(streamId);
      clearTimeout(st.timer);
      const err = badNodeError(reason, statusCode);
      st.reject(err);
    }
    this._closeNodeTerminals(nodeId, 4502, reason);
  }

  _allocTermChannelId(nodeId) {
    for (let i = 0; i < 65536; i++) {
      const cand = this._nextTermChannelId;
      this._nextTermChannelId = cand >= 0xffffffff ? 1 : cand + 1;
      if (!this._termChannels.has(`${nodeId}:${cand}`)) return cand;
    }
    return (Date.now() >>> 0) || 1;
  }

  openRemoteTerminal(nodeId, browserWs, { cwd = "", cols = 100, rows = 30 } = {}) {
    const id = assertValidNodeId(nodeId);
    const node = this._findNode(id);
    if (!node) {
      const err = badNodeError(`Node not found: ${id}`, 404);
      err.wsCode = 4404;
      throw err;
    }
    const sender = this.senders.get(id);
    if (!sender || !this.liveSockets.has(id)) {
      const err = badNodeError(`${node.label} is offline — reconnects automatically when awake`, 503);
      err.offline = true;
      err.nodeId = id;
      err.wsCode = 4503;
      throw err;
    }
    if (node.capabilities?.noTerminal) {
      const err = badNodeError(`Terminal is disabled on ${node.label} (--no-terminal)`, 403);
      err.wsCode = 4403;
      throw err;
    }
    if (!node.capabilities?.terminalMux && node.appVersion && isVersionBelow(node.appVersion, "0.3.33")) {
      const err = badNodeError(
        `Remote terminal requires ${node.label} v0.3.33+ (running v${node.appVersion})`,
        403,
      );
      err.wsCode = 4403;
      throw err;
    }
    const channelId = this._allocTermChannelId(id);
    const key = `${id}:${channelId}`;
    const entry = {
      nodeId: id,
      channelId,
      key,
      ws: browserWs,
      decoder: new StringDecoder("utf8"),
      pendingAckBytes: 0,
      waitingDrain: false,
      closed: false,
      readyTimer: null,
    };
    const timeoutMs = Number.isFinite(this.termOpenTimeoutMs) && this.termOpenTimeoutMs > 0
      ? this.termOpenTimeoutMs
      : 10_000;
    entry.readyTimer = setTimeout(() => {
      const cur = this._termChannels.get(key);
      if (!cur || cur !== entry || cur.closed) return;
      this._termChannels.delete(key);
      cur.closed = true;
      cur.readyTimer = null;
      const s = this.senders.get(id);
      if (s && this.liveSockets.has(id)) {
        s.sendRealtime({ type: "term_close", channelId });
      }
      const errMsg = `Remote terminal timed out waiting for ${node.label}`;
      if (cur.ws && !cur.ws.closed) {
        try {
          cur.ws.sendJson({ type: "error", code: 4504, error: errMsg });
        } catch {
          // Ignore send failure
        }
        try {
          cur.ws.close(4504, errMsg);
        } catch {
          // Ignore close failure
        }
      }
    }, timeoutMs);
    entry.readyTimer.unref?.();
    this._termChannels.set(key, entry);
    sender.sendRealtime({
      type: "term_open",
      channelId,
      cwd: String(cwd || ""),
      cols,
      rows,
    });
    return { nodeId: id, channelId };
  }

  sendRemoteTerminalControl(nodeId, channelId, type, payload = {}) {
    const key = `${nodeId}:${channelId}`;
    const entry = this._termChannels.get(key);
    if (!entry || entry.closed) return false;
    const sender = this.senders.get(nodeId);
    if (!sender || !this.liveSockets.has(nodeId)) return false;
    return sender.sendRealtime({
      ...payload,
      type,
      channelId,
    });
  }

  closeRemoteTerminal(nodeId, channelId, { notifySpoke = true } = {}) {
    const key = `${nodeId}:${channelId}`;
    const entry = this._termChannels.get(key);
    if (!entry) return;
    this._termChannels.delete(key);
    if (entry.readyTimer) {
      clearTimeout(entry.readyTimer);
      entry.readyTimer = null;
    }
    entry.closed = true;
    if (notifySpoke) {
      const sender = this.senders.get(nodeId);
      if (sender && this.liveSockets.has(nodeId)) {
        sender.sendRealtime({ type: "term_close", channelId });
      }
    }
  }

  async forwardHttpRequest(
    nodeId,
    {
      method = "GET",
      path: reqPath = "/",
      headers = {},
      bodyStream = null,
      bodyBuffer = null,
      timeoutMs = DEFAULT_HTTP_FORWARD_TIMEOUT_MS,
      signal = null,
      res = null,
    } = {},
  ) {
    const id = assertValidNodeId(nodeId);
    const node = this._findNode(id);
    if (!node) throw badNodeError(`Node not found: ${id}`, 404);
    const sender = this.senders.get(id);
    if (!sender || !this.liveSockets.has(id)) {
      const err = badNodeError(`${node.label} is offline — reconnects automatically when awake`, 503);
      err.offline = true;
      err.nodeId = id;
      throw err;
    }

    let pathnameOnly = "/";
    try {
      pathnameOnly = new URL(String(reqPath || "/"), "http://127.0.0.1").pathname;
    } catch {
      pathnameOnly = String(reqPath || "/").split("?")[0];
    }
    if (!isAllowedSpokeHttpRoute(method, pathnameOnly)) {
      throw badNodeError(`Route not allowed across node tunnel: ${method} ${pathnameOnly}`, 403);
    }

    const streamId = (this._nextStreamId++ >>> 0) || 1;
    const chunks = [];
    let bufferedBytes = 0;
    let resHead = null;
    let headersSentToRes = false;

    const resultPromise = new Promise((resolve, reject) => {
      const cleanup = () => {
        this._httpStreams.delete(streamId);
        clearTimeout(entry.timer);
        if (signal && onAbort) {
          try {
            signal.removeEventListener("abort", onAbort);
          } catch {
            // ignore
          }
        }
        if (res && onResClose) {
          try {
            res.off("close", onResClose);
          } catch {
            // ignore
          }
        }
      };

      const resetTimer = () => {
        clearTimeout(entry.timer);
        entry.timer = setTimeout(() => {
          cleanup();
          sender.sendRealtime({ type: "http_abort", streamId, reason: "timeout" });
          const err = badNodeError(`Request to ${node.label} timed out`, 504);
          if (res && !headersSentToRes) {
            reject(err);
          } else {
            if (res && !res.writableEnded) res.destroy(err);
            reject(err);
          }
        }, timeoutMs);
        entry.timer.unref?.();
      };

      const entry = {
        nodeId: id,
        timer: null,
        resetTimer,
        onHead(head) {
          resetTimer();
          const status = Number(head?.status || 200);
          const cleanHeaders = sanitizeForwardResponseHeaders(head?.headers || {});
          resHead = { status, headers: cleanHeaders };
          if (res && !headersSentToRes) {
            headersSentToRes = true;
            res.writeHead(status, cleanHeaders);
          }
        },
        onChunk(buf) {
          resetTimer();
          if (!buf?.length) return;
          if (res) {
            res.write(buf);
          } else {
            bufferedBytes += buf.length;
            if (bufferedBytes > MAX_BUFFERED_FORWARD_BYTES) {
              cleanup();
              sender.sendRealtime({ type: "http_abort", streamId, reason: "response_too_large" });
              reject(badNodeError("Forwarded response exceeded 25 MiB limit", 502));
              return;
            }
            chunks.push(buf);
          }
        },
        onEnd() {
          cleanup();
          if (!resHead) {
            resHead = { status: 200, headers: {} };
            if (res && !headersSentToRes) {
              headersSentToRes = true;
              res.writeHead(200, {});
            }
          }
          if (res) {
            if (!res.writableEnded) res.end();
            resolve({ status: resHead.status, headers: resHead.headers, streamed: true });
          } else {
            resolve({
              status: resHead.status,
              headers: resHead.headers,
              body: Buffer.concat(chunks),
            });
          }
        },
        reject(err) {
          cleanup();
          if (res && headersSentToRes && !res.writableEnded) {
            res.destroy(err);
          }
          reject(err);
        },
      };

      const onAbort = () => {
        cleanup();
        sender.sendRealtime({ type: "http_abort", streamId, reason: "client_abort" });
        reject(badNodeError("Client aborted request", 499));
      };
      const onResClose = () => {
        if (this._httpStreams.has(streamId) && !res.writableEnded) {
          onAbort();
        }
      };

      if (signal) {
        if (signal.aborted) {
          reject(badNodeError("Client aborted request", 499));
          return;
        }
        signal.addEventListener("abort", onAbort, { once: true });
      }
      if (res) {
        res.on("close", onResClose);
      }

      this._httpStreams.set(streamId, entry);
      resetTimer();
    });

    sender.sendRealtime({
      type: "http_req_head",
      streamId,
      method: String(method || "GET").toUpperCase(),
      path: String(reqPath || "/"),
      headers: sanitizeForwardRequestHeaders(headers),
    });

    try {
      if (bodyBuffer !== null && bodyBuffer !== undefined) {
        const buf = Buffer.isBuffer(bodyBuffer) ? bodyBuffer : Buffer.from(bodyBuffer);
        for (let off = 0; off < buf.length; off += TUNNEL_CHUNK_BYTES) {
          const slice = buf.subarray(off, Math.min(off + TUNNEL_CHUNK_BYTES, buf.length));
          sender.sendBulkBinary(encodeTunnelBinaryChunk(TUNNEL_BIN_HTTP_REQ_CHUNK, streamId, slice));
        }
      } else if (bodyStream) {
        for await (const chunk of bodyStream) {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          for (let off = 0; off < buf.length; off += TUNNEL_CHUNK_BYTES) {
            const slice = buf.subarray(off, Math.min(off + TUNNEL_CHUNK_BYTES, buf.length));
            sender.sendBulkBinary(encodeTunnelBinaryChunk(TUNNEL_BIN_HTTP_REQ_CHUNK, streamId, slice));
          }
        }
      }
      sender.sendBulkJson({ type: "http_req_end", streamId });
    } catch (err) {
      const pending = this._httpStreams.get(streamId);
      if (pending) pending.reject(err);
    }

    return resultPromise;
  }

  async forwardJsonRequest(
    nodeId,
    { method = "GET", path: reqPath = "/", headers = {}, body = undefined, timeoutMs = DEFAULT_HTTP_FORWARD_TIMEOUT_MS, signal = null } = {},
  ) {
    const reqHeaders = {};
    for (const [k, v] of Object.entries(headers || {})) {
      if (String(k || "").toLowerCase() === "content-length") continue;
      reqHeaders[k] = v;
    }
    let bodyBuffer = null;
    if (body !== undefined) {
      bodyBuffer = Buffer.from(typeof body === "string" ? body : JSON.stringify(body), "utf8");
      reqHeaders["content-length"] = String(bodyBuffer.length);
      if (!reqHeaders["content-type"] && !reqHeaders["Content-Type"]) {
        reqHeaders["content-type"] = "application/json";
      }
    }
    const resp = await this.forwardHttpRequest(nodeId, {
      method,
      path: reqPath,
      headers: reqHeaders,
      bodyBuffer,
      timeoutMs,
      signal,
    });
    const text = resp.body.toString("utf8");
    let data = null;
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { rawText: text };
    }
    return { status: resp.status, headers: resp.headers, data };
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
                ...(p.deletedOnDisk || p.deleted_on_disk_at || p.deletedOnDiskAt
                  ? {
                      deletedOnDisk: true,
                      deletedOnDiskAt: p.deleted_on_disk_at || p.deletedOnDiskAt || null,
                    }
                  : {}),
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
      .prepare("SELECT cid, mtime_ns, size, first_ts_ms, steps_json, meta_json, deleted_on_disk_at FROM transcripts")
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
          deletedOnDisk: Boolean(r.deleted_on_disk_at),
          deletedOnDiskAt: r.deleted_on_disk_at || null,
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
      manifest[cid] = `${String(tr.mtimeNs)}:${Number(tr.size || 0)}${tr.deletedOnDisk ? ":deleted" : ""}`;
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
      INSERT INTO transcripts (cid, mtime_ns, size, first_ts_ms, steps_json, meta_json, deleted_on_disk_at)
      VALUES (?, ?, ?, ?, ?, ?, NULL)
      ON CONFLICT(cid) DO UPDATE SET
        mtime_ns = excluded.mtime_ns,
        size = excluded.size,
        first_ts_ms = excluded.first_ts_ms,
        steps_json = excluded.steps_json,
        meta_json = excluded.meta_json,
        deleted_on_disk_at = NULL
    `);
    const tombstoneTranscript = db.prepare(`
      UPDATE transcripts
      SET deleted_on_disk_at = COALESCE(deleted_on_disk_at, ?)
      WHERE cid = ?
    `);
    const upsertMeta = db.prepare(`
      INSERT INTO meta_entries (cid, meta_json)
      VALUES (?, ?)
      ON CONFLICT(cid) DO UPDATE SET meta_json = excluded.meta_json
    `);
    const upsertKv = db.prepare(`
      INSERT INTO kv (key, value) VALUES (?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `);

    db.exec("BEGIN");
    try {
      for (const rawCid of deletedCids) {
        const cid = String(rawCid || "").trim();
        if (!cid) continue;
        tombstoneTranscript.run(syncedAt, cid);
        const curTr = cache.rawTranscripts.get(cid);
        if (curTr) {
          curTr.deletedOnDisk = true;
          curTr.deletedOnDiskAt = curTr.deletedOnDiskAt || syncedAt;
        }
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
          deletedOnDisk: false,
          deletedOnDiskAt: null,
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
        const mergedById = new Map();
        const seenIncomingIds = new Set();
        for (const p of projects) {
          if (!p || typeof p !== "object" || !p.id) continue;
          const pid = String(p.id);
          seenIncomingIds.add(pid);
          mergedById.set(pid, {
            id: pid,
            name: String(p.name || pid),
            workspace_uris: Array.isArray(p.workspace_uris) ? p.workspace_uris : [],
            deletedOnDisk: false,
            deletedOnDiskAt: null,
          });
        }
        // Preserve previously synced projects on this spoke after deletion on disk
        for (const [oldPid, oldProj] of cache.projectsById.entries()) {
          if (!oldPid || seenIncomingIds.has(oldPid)) continue;
          mergedById.set(oldPid, {
            id: oldProj.id,
            name: oldProj.name || oldPid,
            workspace_uris: Array.isArray(oldProj.workspace_uris) ? oldProj.workspace_uris : [],
            deletedOnDisk: true,
            deletedOnDiskAt: oldProj.deletedOnDiskAt || syncedAt,
          });
        }
        const mergedList = [...mergedById.values()];
        upsertKv.run("projects_json", JSON.stringify(mergedList));
        cache.projectsById = mergedById;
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

  /** Purge tombstoned (`deleted_on_disk_at IS NOT NULL`) rows from a spoke cache. */
  purgeNodeDeletedUsage(nodeId, { cid = null, projectId = null } = {}) {
    const id = assertValidNodeId(nodeId);
    const db = this._getNodeDb(id);
    const cache = this._loadNodeUsageMemory(id);
    let purgedTranscripts = 0;

    if (cid) {
      const cleanCid = String(cid).trim();
      const tr = cache.rawTranscripts.get(cleanCid);
      if (!tr) return { purgedTranscripts: 0 };
      if (!tr.deletedOnDisk) {
        throw badNodeError(`Cannot purge live transcript ${cleanCid} on ${id}`, 400);
      }
      db.exec("BEGIN");
      try {
        db.prepare("DELETE FROM transcripts WHERE cid = ? AND deleted_on_disk_at IS NOT NULL").run(cleanCid);
        db.prepare("DELETE FROM meta_entries WHERE cid = ?").run(cleanCid);
        db.exec("COMMIT");
      } catch (err) {
        try {
          db.exec("ROLLBACK");
        } catch {}
        throw err;
      }
      cache.rawTranscripts.delete(cleanCid);
      cache.meta.delete(cleanCid);
      this.usageVersion += 1;
      return { purgedTranscripts: 1 };
    }

    if (projectId) {
      const targetPid = String(projectId).trim();
      const rawPid = targetPid.startsWith(`node:${id}:`) ? targetPid.slice(`node:${id}:`.length) : targetPid;
      const toDelete = [];
      for (const [tCid, tr] of cache.rawTranscripts.entries()) {
        if (!tr?.deletedOnDisk) continue;
        const cm = cache.meta.get(tCid);
        if (
          cm &&
          (cm.project_id === rawPid ||
            cm.project_id === targetPid ||
            cm.project_name === targetPid ||
            cm.project_name === rawPid)
        ) {
          toDelete.push(tCid);
        }
      }
      db.exec("BEGIN");
      try {
        const delTr = db.prepare("DELETE FROM transcripts WHERE cid = ? AND deleted_on_disk_at IS NOT NULL");
        const delMeta = db.prepare("DELETE FROM meta_entries WHERE cid = ?");
        for (const dCid of toDelete) {
          const info = delTr.run(dCid);
          if (info?.changes > 0) purgedTranscripts += 1;
          delMeta.run(dCid);
          cache.rawTranscripts.delete(dCid);
          cache.meta.delete(dCid);
        }
        db.exec("COMMIT");
      } catch (err) {
        try {
          db.exec("ROLLBACK");
        } catch {}
        throw err;
      }
      if (purgedTranscripts > 0) this.usageVersion += 1;
    }
    return { purgedTranscripts };
  }

  _buildNodeStatusEvent(node) {
    const cache = this._loadNodeUsageMemory(node.id);
    const inv = this._inventories.get(node.id);
    return {
      nodeId: node.id,
      label: node.label,
      online: this.liveSockets.has(node.id),
      platform: node.platform,
      arch: node.arch,
      hostname: node.hostname,
      appVersion: node.appVersion,
      gitSha: node.gitSha || "",
      lastSeenAt: node.lastSeenAt,
      lastUsageSyncAt: node.lastUsageSyncAt || cache.syncedAt || null,
      transcriptCount: cache.rawTranscripts.size,
      hasInventory: Boolean(inv),
      sessionCount: Array.isArray(inv?.sessions) ? inv.sessions.length : 0,
      capabilities: { ...(node.capabilities || {}) },
      machineConfig: { ...(node.machineConfig || {}) },
      providers: node.providers ? { ...node.providers } : {},
      usageScan: node.usageScan ? { ...node.usageScan } : null,
      updateStatus: node.updateStatus ? { ...node.updateStatus } : null,
      agyCliUpdateStatus: node.agyCliUpdateStatus ? { ...node.agyCliUpdateStatus } : null,
      customizationsStatus: node.customizationsStatus ? { ...node.customizationsStatus } : null,
    };
  }

  triggerNodeUpdate(nodeId, { forceRestart = false } = {}) {
    const id = assertValidNodeId(nodeId);
    const node = this._findNode(id);
    if (!node) throw badNodeError(`Node not found: ${id}`, 404);
    const sender = this.senders.get(id);
    if (!sender || !this.liveSockets.has(id)) {
      const err = badNodeError(`${node.label} is offline — cannot trigger update`, 503);
      err.offline = true;
      err.nodeId = id;
      throw err;
    }
    if (node.capabilities?.lockMachineConfig) {
      throw badNodeError(`Remote updates are blocked on ${node.label} (--lock-machine-config)`, 403);
    }
    if (!node.capabilities?.autoUpdate) {
      throw badNodeError(
        `${node.label} is not running with --auto-update enabled`,
        403,
      );
    }
    node.updateStatus = {
      status: "checking",
      checkedAt: new Date().toISOString(),
      currentSha: node.gitSha || "",
      targetSha: "",
      error: null,
    };
    this.emit("node_status", this._buildNodeStatusEvent(node));
    sender.sendRealtime({
      type: "node_update_check",
      forceRestart: Boolean(forceRestart),
    });
    return { ok: true, nodeId: id };
  }

  restartNodeAcp(nodeId, { provider = "all", force = false } = {}) {
    const id = assertValidNodeId(nodeId);
    const node = this._findNode(id);
    if (!node) throw badNodeError(`Node not found: ${id}`, 404);
    const sender = this.senders.get(id);
    if (!sender || !this.liveSockets.has(id)) {
      const err = badNodeError(`${node.label} is offline — cannot restart ACP`, 503);
      err.offline = true;
      err.nodeId = id;
      throw err;
    }
    const cleanProv = provider === "agy" || provider === "opencode" ? provider : "all";
    sender.sendRealtime({
      type: "node_acp_restart",
      provider: cleanProv,
      force: Boolean(force),
    });
    return { ok: true, nodeId: id, provider: cleanProv };
  }

  triggerNodeAgyUpdate(nodeId, { forceRestart = false } = {}) {
    const id = assertValidNodeId(nodeId);
    const node = this._findNode(id);
    if (!node) throw badNodeError(`Node not found: ${id}`, 404);
    const sender = this.senders.get(id);
    if (!sender || !this.liveSockets.has(id)) {
      const err = badNodeError(`${node.label} is offline — cannot trigger agy CLI update`, 503);
      err.offline = true;
      err.nodeId = id;
      throw err;
    }
    if (node.capabilities?.lockMachineConfig) {
      throw badNodeError(
        `Remote agy CLI updates are blocked on ${node.label} (--lock-machine-config)`,
        403,
      );
    }
    if (!node.capabilities?.agyCliUpdate) {
      throw badNodeError(
        `${node.label} does not support agy CLI auto-update yet (update spoke to v0.4.12+)`,
        400,
      );
    }
    node.agyCliUpdateStatus = {
      ...(node.agyCliUpdateStatus || {}),
      status: "checking",
      checkedAt: new Date().toISOString(),
      error: null,
    };
    this.emit("node_status", this._buildNodeStatusEvent(node));
    sender.sendRealtime({
      type: "node_agy_update",
      manual: true,
      forceRestart: Boolean(forceRestart),
    });
    return { ok: true, nodeId: id };
  }

  broadcastAgyCliUpdateCheck({ latestVersion = "" } = {}) {
    const cleanLatest = typeof latestVersion === "string" ? latestVersion.trim() : "";
    let sentCount = 0;
    let skippedCount = 0;
    for (const node of this.state.nodes) {
      const sender = this.senders.get(node.id);
      if (
        !sender ||
        !this.liveSockets.has(node.id) ||
        node.capabilities?.lockMachineConfig ||
        !node.capabilities?.agyCliUpdate
      ) {
        skippedCount += 1;
        continue;
      }
      const spokeVer =
        node.agyCliUpdateStatus?.diskVersion ||
        node.agyCliUpdateStatus?.runningVersion ||
        node.providers?.agy?.version ||
        "";
      if (!cleanLatest || !spokeVer || isVersionBelow(spokeVer, cleanLatest)) {
        sender.sendRealtime({
          type: "node_agy_update",
          manual: false,
          forceRestart: false,
          ...(cleanLatest ? { latestVersion: cleanLatest } : {}),
        });
        sentCount += 1;
      } else {
        skippedCount += 1;
      }
    }
    return { ok: true, sentCount, skippedCount };
  }

  syncNodeCustomizations(nodeId, bundle, { force = false } = {}) {
    const id = assertValidNodeId(nodeId);
    const node = this._findNode(id);
    if (!node) throw badNodeError(`Node not found: ${id}`, 404);
    const sender = this.senders.get(id);
    if (!sender || !this.liveSockets.has(id)) {
      const err = badNodeError(`${node.label} is offline — cannot sync rules & skills`, 503);
      err.offline = true;
      err.nodeId = id;
      throw err;
    }
    if (node.capabilities?.lockMachineConfig) {
      throw badNodeError(
        `Global rules & skills sync is blocked on ${node.label} (--lock-machine-config)`,
        403,
      );
    }
    if (!node.capabilities?.customizationsSync) {
      throw badNodeError(
        `${node.label} does not support rules & skills sync yet (update spoke to v0.3.35+)`,
        400,
      );
    }
    const targetHash = String(bundle?.bundleHash || "");
    if (
      !force &&
      targetHash &&
      node.customizationsStatus?.bundleHash === targetHash &&
      !node.customizationsStatus?.error
    ) {
      return { ok: true, nodeId: id, status: "already_synced", bundleHash: targetHash };
    }
    sender.sendBulkJson({
      type: "customizations_sync",
      bundle,
    });
    return { ok: true, nodeId: id, status: "sent", bundleHash: targetHash };
  }

  broadcastCustomizationsSync(bundle, { force = false } = {}) {
    const targetHash = String(bundle?.bundleHash || "");
    const results = [];
    let sentCount = 0;
    let skippedCount = 0;
    for (const node of this.state.nodes) {
      const sender = this.senders.get(node.id);
      if (!sender || !this.liveSockets.has(node.id)) {
        skippedCount += 1;
        results.push({ nodeId: node.id, label: node.label, ok: false, status: "offline" });
        continue;
      }
      if (node.capabilities?.lockMachineConfig) {
        skippedCount += 1;
        results.push({ nodeId: node.id, label: node.label, ok: false, status: "locked" });
        continue;
      }
      if (!node.capabilities?.customizationsSync) {
        skippedCount += 1;
        results.push({ nodeId: node.id, label: node.label, ok: false, status: "unsupported" });
        continue;
      }
      if (
        !force &&
        targetHash &&
        node.customizationsStatus?.bundleHash === targetHash &&
        !node.customizationsStatus?.error
      ) {
        skippedCount += 1;
        results.push({ nodeId: node.id, label: node.label, ok: true, status: "already_synced" });
        continue;
      }
      sender.sendBulkJson({
        type: "customizations_sync",
        bundle,
      });
      sentCount += 1;
      results.push({ nodeId: node.id, label: node.label, ok: true, status: "sent" });
    }
    return { ok: true, bundleHash: targetHash, results, sentCount, skippedCount };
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
      this.senders.delete(id);
      this._abortNodeStreams(id, `Connection to ${node.label} replaced`, 502);
      try {
        prevWs.close(4000, "Replaced by newer connection");
      } catch {
        // Ignore close error
      }
    }

    const sender = new PriorityWsSender(ws);
    this.liveSockets.set(id, ws);
    this.senders.set(id, sender);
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
      if (isBinary) {
        const chunk = decodeTunnelBinaryChunk(raw);
        if (chunk && chunk.typeByte === TUNNEL_BIN_HTTP_RES_CHUNK) {
          const st = this._httpStreams.get(chunk.streamId);
          if (st && st.nodeId === id) {
            st.onChunk(chunk.payload);
          }
        } else if (chunk && chunk.typeByte === TUNNEL_BIN_TERM_OUT) {
          const ch = this._termChannels.get(`${id}:${chunk.streamId}`);
          if (ch && !ch.closed && ch.ws && !ch.ws.closed) {
            const text = ch.decoder.write(chunk.payload);
            if (text) {
              ch.ws.sendJson({ type: "output", data: text });
            }
            const byteCount = chunk.payload.length;
            if (byteCount > 0) {
              ch.pendingAckBytes += byteCount;
              const writable = Number(ch.ws.writableLength || 0);
              if (writable <= 256 * 1024) {
                const toAck = ch.pendingAckBytes;
                ch.pendingAckBytes = 0;
                sender.sendRealtime({ type: "term_ack", channelId: ch.channelId, bytes: toAck });
              } else if (!ch.waitingDrain && typeof ch.ws.onceDrain === "function") {
                ch.waitingDrain = true;
                ch.ws.onceDrain(() => {
                  ch.waitingDrain = false;
                  if (ch.closed) return;
                  const toAck = ch.pendingAckBytes;
                  ch.pendingAckBytes = 0;
                  if (toAck > 0 && this.senders.get(id) === sender) {
                    sender.sendRealtime({ type: "term_ack", channelId: ch.channelId, bytes: toAck });
                  }
                });
              }
            }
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

      if (msg.type === "http_res_head") {
        const st = this._httpStreams.get(msg.streamId);
        if (st && st.nodeId === id) st.onHead(msg);
        return;
      }

      if (msg.type === "http_res_end") {
        const st = this._httpStreams.get(msg.streamId);
        if (st && st.nodeId === id) st.onEnd();
        return;
      }

      if (msg.type === "http_abort") {
        const st = this._httpStreams.get(msg.streamId);
        if (st && st.nodeId === id) {
          st.reject(badNodeError(msg.error || "Forwarded request aborted", Number(msg.status || 502)));
        }
        return;
      }

      if (msg.type === "term_ready") {
        const ch = this._termChannels.get(`${id}:${Number(msg.channelId || 0)}`);
        if (ch && !ch.closed && ch.ws && !ch.ws.closed) {
          if (ch.readyTimer) {
            clearTimeout(ch.readyTimer);
            ch.readyTimer = null;
          }
          ch.ws.sendJson({
            type: "ready",
            cwd: String(msg.cwd || ""),
            cols: Number(msg.cols || 100),
            rows: Number(msg.rows || 30),
            scrollback: typeof msg.scrollback === "string" ? msg.scrollback : "",
            exited: Boolean(msg.exited),
            exitCode: msg.exitCode ?? null,
            backend: typeof msg.backend === "string" ? msg.backend : "pty",
          });
        }
        return;
      }

      if (msg.type === "term_exit") {
        const ch = this._termChannels.get(`${id}:${Number(msg.channelId || 0)}`);
        if (ch && !ch.closed && ch.ws && !ch.ws.closed) {
          const rem = ch.decoder.end();
          if (rem) ch.ws.sendJson({ type: "output", data: rem });
          ch.ws.sendJson({ type: "exit", code: msg.code ?? 0 });
        }
        return;
      }

      if (msg.type === "term_error" || msg.type === "term_close") {
        const cidNum = Number(msg.channelId || 0);
        const key = `${id}:${cidNum}`;
        const ch = this._termChannels.get(key);
        if (ch) {
          this._termChannels.delete(key);
          if (ch.readyTimer) {
            clearTimeout(ch.readyTimer);
            ch.readyTimer = null;
          }
          ch.closed = true;
          const rawCode = msg.type === "term_error" ? Number(msg.code || msg.status || 4500) : Number(msg.code || 4502);
          const wsCode =
            rawCode >= 4000 && rawCode <= 4999
              ? rawCode
              : rawCode === 403
                ? 4403
                : rawCode === 404
                  ? 4404
                  : rawCode === 429
                    ? 4429
                    : 4500;
          const errMsg = String(msg.error || msg.reason || "Remote terminal closed");
          if (ch.ws && !ch.ws.closed) {
            if (msg.type === "term_error") {
              try {
                ch.ws.sendJson({ type: "error", code: wsCode, error: errMsg });
              } catch {
                // Ignore send failure
              }
            }
            try {
              ch.ws.close(wsCode, errMsg.slice(0, 120));
            } catch {
              // Ignore close failure
            }
          }
        }
        return;
      }

      if (msg.type === "node_hello") {
        node.lastSeenAt = new Date().toISOString();
        if (typeof msg.platform === "string") node.platform = msg.platform.slice(0, 32);
        if (typeof msg.arch === "string") node.arch = msg.arch.slice(0, 32);
        if (typeof msg.hostname === "string") node.hostname = msg.hostname.slice(0, 128);
        if (typeof msg.appVersion === "string") node.appVersion = msg.appVersion.slice(0, 32);
        if (typeof msg.gitSha === "string") node.gitSha = msg.gitSha.slice(0, 40);
        if (msg.machineConfig && typeof msg.machineConfig === "object") {
          node.machineConfig = sanitizeMachineConfig(msg.machineConfig);
          this._persist();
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
        if (msg.updateStatus !== undefined) {
          node.updateStatus = sanitizeUpdateStatus(msg.updateStatus);
        }
        if (msg.agyCliUpdateStatus !== undefined) {
          node.agyCliUpdateStatus = sanitizeAgyCliUpdateStatus(msg.agyCliUpdateStatus);
        }
        if (msg.customizationsStatus !== undefined) {
          node.customizationsStatus = sanitizeCustomizationsStatus(msg.customizationsStatus);
        }
        if (msg.inventory && typeof msg.inventory === "object") {
          this._setNodeInventory(id, msg.inventory);
          this.emit("inventory_updated", { nodeId: id, label: node.label, online: true });
        }
        this.nodesVersion += 1;
        this._persist();
        this.emit("node_status", this._buildNodeStatusEvent(node));

        const updateRecommended = Boolean(
          node.capabilities?.autoUpdate &&
            !node.capabilities?.lockMachineConfig &&
            this.appVersion &&
            node.appVersion &&
            isVersionBelow(node.appVersion, this.appVersion),
        );
        const latestAgyVersion = this.getLatestAgyVersionFn
          ? String(this.getLatestAgyVersionFn() || "").trim()
          : "";
        sender.sendRealtime({
          type: "hub_welcome",
          nodeId: node.id,
          label: node.label,
          hubLabel: this.getLocalLabel(),
          hubVersion: this.appVersion,
          hubCapabilities: { tailPatch: true },
          updateRecommended,
          ...(latestAgyVersion ? { latestAgyVersion } : {}),
          usageManifest: this.getUsageManifest(node.id),
          ...(this.getSharedSettings ? { sharedSettings: this.getSharedSettings() } : {}),
        });
        this.emit("node_hello", { nodeId: id, node: this._serializePublicNode(node) });

        const activeSubs = this._activeRemoteSubs.get(id);
        if (activeSubs) {
          for (const sub of activeSubs.values()) {
            sender.sendRealtime({
              type: "node_subscribe",
              action: "add",
              sessionId: sub.sessionId,
              cwd: sub.cwd || "",
              provider: sub.provider || null,
            });
          }
        }
        return;
      }

      if (msg.type === "inventory_update" && msg.inventory && typeof msg.inventory === "object") {
        node.lastSeenAt = new Date().toISOString();
        this._setNodeInventory(id, msg.inventory);
        this.emit("inventory_updated", { nodeId: id, label: node.label, online: true });
        return;
      }

      if (msg.type === "transcript_cache_push" && msg.sessionId && msg.payload) {
        if (this.canNodeOwnSession(id, msg.sessionId)) {
          this.saveTranscriptCache(id, msg.sessionId, msg.payload);
        }
        return;
      }

      if (msg.type === "node_event" && msg.event && typeof msg.event === "object") {
        const rawEvt = msg.event;
        if (rawEvt.sessionId && !this.canNodeOwnSession(id, rawEvt.sessionId)) {
          return;
        }
        if (rawEvt.sessionId) {
          this.registerSessionIds(id, [rawEvt.sessionId, rawEvt.segmentSessionId, rawEvt.activeSessionId]);
        }
        if (rawEvt.type === "swarm_update" && Array.isArray(rawEvt.swarm?.members)) {
          this.registerSessionIds(
            id,
            rawEvt.swarm.members.map((m) => m?.conversationId).filter(Boolean),
          );
        }
        const outEvt = {
          ...rawEvt,
          nodeId: id,
          nodeLabel: node.label,
          nodeOnline: true,
        };
        if (
          outEvt.type === "permission_request" ||
          outEvt.type === "permission_resolved" ||
          outEvt.type === "permission_auto_approved" ||
          outEvt.type === "question_request" ||
          outEvt.type === "question_resolved"
        ) {
          if (outEvt.requestId && !parseNodeScopedId(outEvt.requestId)) {
            outEvt.requestId = formatNodeScopedId(id, outEvt.requestId);
          }
          if (outEvt.request && typeof outEvt.request === "object" && outEvt.request.requestId) {
            const scopedReqId = parseNodeScopedId(outEvt.request.requestId)
              ? outEvt.request.requestId
              : formatNodeScopedId(id, outEvt.request.requestId);
            outEvt.request = { ...outEvt.request, requestId: scopedReqId };
          }
        }
        if (outEvt.type === "disk_update" && outEvt.sessionId && outEvt.page) {
          this.saveTranscriptCache(id, outEvt.sessionId, outEvt.page);
        }
        node.lastSeenAt = new Date().toISOString();
        this.emit("node_event", { nodeId: id, event: outEvt });
        return;
      }

      if (msg.type === "node_status_update") {
        node.lastSeenAt = new Date().toISOString();
        if (typeof msg.gitSha === "string") node.gitSha = msg.gitSha.slice(0, 40);
        if (msg.providers && typeof msg.providers === "object") {
          node.providers = sanitizeProviders(msg.providers);
        }
        if (msg.usageScan !== undefined) {
          node.usageScan = sanitizeUsageScan(msg.usageScan);
        }
        if (msg.updateStatus !== undefined) {
          node.updateStatus = sanitizeUpdateStatus(msg.updateStatus);
        }
        if (msg.agyCliUpdateStatus !== undefined) {
          node.agyCliUpdateStatus = sanitizeAgyCliUpdateStatus(msg.agyCliUpdateStatus);
        }
        if (msg.customizationsStatus !== undefined) {
          node.customizationsStatus = sanitizeCustomizationsStatus(msg.customizationsStatus);
          this._persist();
        }
        if (msg.machineConfig && typeof msg.machineConfig === "object") {
          node.machineConfig = sanitizeMachineConfig(msg.machineConfig);
          this._persist();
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
          sender.sendRealtime({
            type: "usage_sync_ack",
            batchId: msg.batchId || null,
            ok: true,
            syncedAt: res.syncedAt,
          });
          this.emit("node_status", this._buildNodeStatusEvent(node));
        } catch (err) {
          sender.sendRealtime({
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
        sender.sendRealtime({ type: "node_heartbeat_ack", now: Date.now() });
      }
    });

    ws.on("close", () => {
      if (this.liveSockets.get(id) === ws) {
        this.liveSockets.delete(id);
        this.senders.delete(id);
        sender.clear();
        node.lastSeenAt = new Date().toISOString();
        this.nodesVersion += 1;
        this._persist();
        this._abortNodeStreams(id, `Connection to ${node.label} lost`, 502);
        this.emit("node_status", this._buildNodeStatusEvent(node));
      }
    });
  }

  closeAll() {
    for (const [id] of this.liveSockets.entries()) {
      this._abortNodeStreams(id, "Hub shutting down", 502);
    }
    for (const s of this.senders.values()) {
      s.clear();
    }
    this.senders.clear();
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
