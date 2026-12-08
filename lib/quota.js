import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  atomicWriteFileSync,
  buildSpawnCommand,
  expandHome,
  findExecutableBinary,
  getConfigDir,
} from "./config.js";
import { parseIsoUtc, queryWindowSummary } from "./usage.js";

const execFileAsync = promisify(execFile);

export const DEFAULT_TTL_SECONDS = 600;
// The turn that opens a window is logged ~1s before agy's derived window start; include it.
export const WINDOW_GRACE_SECONDS = 5;
// Below this used fraction, % is too coarse/noisy to derive a $ cap.
export const MIN_CALIBRATION_FRACTION = 0.02;

function toIsoUtc(ms) {
  return new Date(ms).toISOString().replace(/Z$/, "+00:00");
}

function roundTo(val, digits) {
  const factor = 10 ** digits;
  return Math.round(Number(val || 0) * factor) / factor || 0;
}

function formatResetSeconds(secondsUntilReset) {
  const sec = Number(secondsUntilReset);
  if (!Number.isFinite(sec) || sec <= 0) return "Resets soon";
  const totalMins = Math.round(sec / 60);
  const days = Math.floor(totalMins / (24 * 60));
  const hours = Math.floor((totalMins % (24 * 60)) / 60);
  const mins = totalMins % 60;
  if (days > 0) return `Resets in ${days}d ${hours}h`;
  if (hours > 0) return `Resets in ${hours}h ${mins}m`;
  return `Resets in ${Math.max(1, mins)}m`;
}

function formatBucketLabel(b) {
  const poolLabel = b.pool === "gemini" ? "Gemini" : "Claude / 3P";
  const winLabel = b.window === "5h" ? "5h" : b.window === "weekly" ? "Weekly" : b.window || "";
  return winLabel ? `${poolLabel} ${winLabel}` : b.name || b.id;
}

function parseWindowHours(windowStr) {
  const w = String(windowStr || "").trim().toLowerCase();
  if (w === "daily") return 24;
  if (w === "weekly") return 168;
  if (w === "monthly") return 720;
  let m = /^(\d+)\s*h$/.exec(w);
  if (m && Number(m[1]) > 0) return Number(m[1]);
  m = /^(\d+)\s*d$/.exec(w);
  if (m && Number(m[1]) > 0) return Number(m[1]) * 24;
  m = /^(\d+)\s*w$/.exec(w);
  if (m && Number(m[1]) > 0) return Number(m[1]) * 168;
  return 168;
}

function formatBurnLabel(b) {
  if (b.window_expired) return "Rolled over";
  if (!b.window_active) return "Idle";
  const burned = Number(b.burned_usd || 0);
  const cap = b.implied_cap_usd != null ? Number(b.implied_cap_usd) : null;
  if (cap && cap > 0) {
    return `$${burned.toFixed(2)} / ~$${cap.toFixed(0)}`;
  }
  return `$${burned.toFixed(2)} burned`;
}

/** Normalize raw LiveQuotaStore payload for lightweight Environment panel status bars while attaching raw. */
export function normalizeQuotaPayload(raw) {
  if (!raw || typeof raw !== "object") {
    return { available: false, buckets: [], raw: null };
  }
  const buckets = Array.isArray(raw.buckets)
    ? raw.buckets.map((b) => ({
        id: b.id,
        label: formatBucketLabel(b),
        pool: b.pool,
        window: b.window,
        remainingPct: Math.max(0, Math.min(100, Math.round(Number(b.remaining_pct ?? 100)))),
        resetTime: b.reset_time || null,
        resetLabel: formatResetSeconds(b.seconds_until_reset),
        burnLabel: formatBurnLabel(b),
        burnedUsd: Number(b.burned_usd || 0),
        monitorBurnedUsd: Number(b.monitor_burned_usd || 0),
        monitorCalls: Number(b.monitor_calls || 0),
        monitorS3Calls: Number(b.monitor_s3_calls || 0),
        impliedCapUsd: b.implied_cap_usd != null ? Number(b.implied_cap_usd) : null,
        windowActive: Boolean(b.window_active),
        windowExpired: Boolean(b.window_expired),
      }))
    : [];

  return {
    available: Boolean(raw.available && buckets.length > 0),
    agyInstalled: Boolean(raw.agy_installed),
    stale: Boolean(raw.stale),
    refreshing: Boolean(raw.refreshing),
    fetchedAt: raw.fetched_at || null,
    source: raw.source || null,
    ttlSeconds: raw.ttl_seconds ?? null,
    lastError: raw.last_error || null,
    error: raw.refresh_error || raw.last_error || null,
    description: raw.description || "",
    calibrationPartial: Boolean(raw.calibration_partial),
    staleNodes: Array.isArray(raw.stale_nodes) ? raw.stale_nodes : [],
    buckets,
    raw,
  };
}

/** Locate an executable `agy` CLI binary on disk, returning null if none exists. */
export function findExecutableAgyBinary(explicit, opts = {}) {
  const platform = opts.platform || process.platform;
  const homeDir = opts.homeDir || os.homedir();
  const pathMod =
    platform === process.platform ? path : platform === "win32" ? path.win32 : path.posix;
  return findExecutableBinary("agy", {
    explicit,
    envVars: ["AGYREMOTE_AGY_BIN", "QUOTATRACKER_AGY_BIN"],
    extraDirs: [
      pathMod.join(homeDir, ".local", "bin"),
      pathMod.join(homeDir, ".gemini", "bin"),
    ],
    fallback: null,
    ...opts,
  });
}

function poolForGroup(groupName, bucketId) {
  const g = String(groupName || "").toLowerCase();
  const b = String(bucketId || "").toLowerCase();
  return g.includes("gemini") || b.startsWith("gemini") ? "gemini" : "claude";
}

function classifyStatuslineBucket(bucketId) {
  const lk = String(bucketId || "").trim().toLowerCase();
  const pool = lk.includes("gemini") ? "gemini" : "claude";
  const groupName = pool === "gemini" ? "Gemini Models" : "Claude and GPT models";

  if (["5h", "5-h", "5_h", "five", "short"].some((tok) => lk.includes(tok))) {
    return { pool, groupName, window: "5h", windowHours: 5, name: "Five Hour Limit Remaining" };
  }
  if (lk.includes("week") || lk.includes("7d")) {
    return { pool, groupName, window: "weekly", windowHours: 168, name: "Weekly Limit Remaining" };
  }
  return { pool, groupName, window: "weekly", windowHours: 168, name: bucketId };
}

/** Parse a statusline_quota.json object into { updatedAtMs, buckets }. */
export function parseStatuslineQuotaPayload(doc) {
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) {
    throw new Error("Unexpected statusline quota format (expected JSON object)");
  }
  const updatedRaw = doc.updated_at;
  if (typeof updatedRaw !== "string" || !updatedRaw.trim()) {
    throw new Error("Missing updated_at in statusline quota payload");
  }
  const updatedAtMs = parseIsoUtc(updatedRaw);

  const quotaMap = doc.quota;
  if (!quotaMap || typeof quotaMap !== "object" || Array.isArray(quotaMap) || !Object.keys(quotaMap).length) {
    throw new Error("Missing quota map in statusline quota payload");
  }

  const buckets = [];
  for (const [rawBid, info] of Object.entries(quotaMap)) {
    const bid = String(rawBid || "").trim();
    if (!bid || !info || typeof info !== "object" || info.disabled) continue;
    const rawFrac = info.remaining_fraction;
    if (rawFrac == null || typeof rawFrac === "boolean") continue;
    const remNum = Number(rawFrac);
    if (!Number.isFinite(remNum)) continue;
    const rem = Math.max(0, Math.min(1, remNum));

    let resetTime = null;
    if (typeof info.reset_time === "string" && info.reset_time.trim()) {
      const cand = info.reset_time.trim();
      try {
        parseIsoUtc(cand);
        resetTime = cand;
      } catch {
        resetTime = null;
      }
    }

    if (resetTime === null && info.reset_in_seconds != null && typeof info.reset_in_seconds !== "boolean") {
      const secs = Number(info.reset_in_seconds);
      if (Number.isFinite(secs) && secs >= 0) {
        resetTime = new Date(updatedAtMs + secs * 1000).toISOString();
      }
    }

    const cls = classifyStatuslineBucket(bid);
    buckets.push({
      id: bid,
      group_name: cls.groupName,
      group_description: "",
      pool: cls.pool,
      name: cls.name,
      description: "",
      window: cls.window,
      window_hours: cls.windowHours,
      remaining_fraction: rem,
      reset_time: resetTime,
    });
  }

  if (!buckets.length) {
    throw new Error("No active quota buckets in statusline payload");
  }
  return { updatedAtMs, buckets };
}

/** Parse stdout JSON from `agy -p /quota --output-format json` into { description, buckets }. */
export function parseAgyQuotaPayload(rawJson) {
  const doc = typeof rawJson === "string" ? JSON.parse(rawJson) : rawJson;
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) {
    throw new Error("Unexpected agy output format (expected JSON object)");
  }
  if (doc.status != null && doc.status !== "SUCCESS") {
    throw new Error(`agy /quota returned status=${JSON.stringify(doc.status)}`);
  }

  const data = doc.command && typeof doc.command === "object" ? doc.command.data : null;
  if (!data || typeof data !== "object" || !Array.isArray(data.groups)) {
    throw new Error("Missing command.data.groups in agy /quota output");
  }

  const buckets = [];
  for (const grp of data.groups) {
    if (!grp || typeof grp !== "object") continue;
    const groupName = String(grp.name || "");
    const groupDesc = String(grp.description || "");
    for (const b of grp.buckets || []) {
      if (!b || typeof b !== "object") continue;
      const bid = String(b.id || "");
      const window = String(b.window || "");
      const resetRaw = String(b.reset_time || "");
      if (!bid || !resetRaw) continue;
      parseIsoUtc(resetRaw);
      const rawRem = b.remaining_fraction === undefined ? 1.0 : Number(b.remaining_fraction);
      const rem = Number.isFinite(rawRem) ? Math.max(0, Math.min(1, rawRem)) : 1.0;
      const winHours = parseWindowHours(window);
      buckets.push({
        id: bid,
        group_name: groupName,
        group_description: groupDesc,
        pool: poolForGroup(groupName, bid),
        name: String(b.name || bid),
        description: String(b.description || ""),
        window,
        window_hours: winHours,
        remaining_fraction: rem,
        reset_time: resetRaw,
      });
    }
  }

  if (!buckets.length) {
    throw new Error("No quota buckets found in agy /quota output");
  }
  return {
    description: String(data.description || ""),
    buckets,
  };
}

/**
 * Execute `agy usage --json` (v1.5.22+) with automatic fallback to `agy -p /quota --output-format json`
 * for older CLI builds, without creating chats or log clutter.
 */
export async function fetchAgyQuota(agyBin, { timeoutMs = 15000, execFileFn = null } = {}) {
  const runExec = execFileFn || execFileAsync;
  const attempts = [
    ["usage", "--json"],
    ["-p", "/quota", "--output-format", "json", "--log-file", os.devNull],
  ];
  let lastErr = null;
  for (const rawArgs of attempts) {
    try {
      const launch = buildSpawnCommand(agyBin, rawArgs);
      const { stdout } = await runExec(launch.cmd, launch.args, {
        cwd: os.tmpdir(),
        timeout: timeoutMs,
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: launch.windowsHide,
      });
      return parseAgyQuotaPayload(stdout);
    } catch (err) {
      lastErr = err;
    }
  }
  const detail = (lastErr?.stderr || lastErr?.stdout || lastErr?.message || `exit code ${lastErr?.code}`)
    .toString()
    .trim();
  throw new Error(`agy usage /quota failed: ${detail.slice(0, 240)}`);
}

/** Single-flight cache for `agy /quota` snapshots merged with passive statusline feeds. */
export class LiveQuotaStore {
  constructor(opts = {}) {
    this._explicitBin = opts.agyBin || null;
    this._getAgyBin = typeof opts.getAgyBin === "function" ? opts.getAgyBin : null;
    this._hasExplicitConfigDir = Boolean(opts.configDir);
    this._hasExplicitCachePath = Boolean(opts.cachePath);
    this.configDir = opts.configDir ? path.resolve(opts.configDir) : getConfigDir();
    this.cachePath = opts.cachePath
      ? path.resolve(opts.cachePath)
      : path.join(this.configDir, "live_quota.json");

    if (Array.isArray(opts.statuslinePaths)) {
      this._statuslinePaths = opts.statuslinePaths.map((p) => path.resolve(p));
    } else if (opts.cachePath || opts.configDir) {
      this._statuslinePaths = [path.join(path.dirname(this.cachePath), "statusline_quota.json")];
    } else {
      const paths = [];
      if (process.env.QUOTATRACKER_STATUSLINE_PATH) {
        paths.push(expandHome(process.env.QUOTATRACKER_STATUSLINE_PATH));
      }
      paths.push(
        path.join(this.configDir, "statusline_quota.json"),
        path.join(os.homedir(), ".config", "quotatracker", "statusline_quota.json"),
      );
      this._statuslinePaths = [...new Set(paths)];
    }

    this._ttlSeconds = opts.ttlSeconds !== undefined ? Number(opts.ttlSeconds) : DEFAULT_TTL_SECONDS;
    this._getTtlSeconds = typeof opts.getTtlSeconds === "function" ? opts.getTtlSeconds : null;
    this._fetcher = typeof opts.fetcher === "function" ? opts.fetcher : fetchAgyQuota;
    this.disableCliPolling = Boolean(opts.disableCliPolling);

    this._refreshPromise = null;
    this._lastError = null;
    this._fetchedAtMs = null;
    this._rawSnapshot = null;
    this._statuslineSigs = new Map();
    this._localStatuslineUpdatedAtMs = null;
    this._localStatuslineBuckets = null;
    this._remoteStatuslines = new Map();

    this._loadDiskCache();
    this._syncStatusline();
  }

  get ttlSeconds() {
    const dynamic = this._getTtlSeconds ? Number(this._getTtlSeconds()) : this._ttlSeconds;
    return Number.isFinite(dynamic) && dynamic > 0 ? dynamic : DEFAULT_TTL_SECONDS;
  }

  _resolveAgyBin() {
    const explicit = this._getAgyBin ? this._getAgyBin() : this._explicitBin;
    return findExecutableAgyBinary(explicit);
  }

  _readCacheFile(filePath) {
    try {
      const raw = fs.readFileSync(filePath, "utf8");
      const doc = JSON.parse(raw);
      if (!doc || typeof doc !== "object" || !doc.snapshot || typeof doc.snapshot !== "object") {
        return false;
      }
      let fetchedAtMs = null;
      if (doc.fetched_at) {
        try {
          fetchedAtMs = parseIsoUtc(String(doc.fetched_at));
        } catch {
          fetchedAtMs = null;
        }
      }
      this._rawSnapshot = doc.snapshot;
      this._fetchedAtMs = fetchedAtMs;
      return true;
    } catch {
      return false;
    }
  }

  _loadDiskCache() {
    if (this._readCacheFile(this.cachePath)) return;
    if (!this._hasExplicitCachePath && !this._hasExplicitConfigDir) {
      const legacyCache = path.join(os.homedir(), ".config", "quotatracker", "live_quota.json");
      this._readCacheFile(legacyCache);
    }
  }

  _syncStatusline() {
    const currentSigs = new Map();
    let anyChanged = false;

    for (const p of this._statuslinePaths) {
      let sig = null;
      try {
        const st = fs.statSync(p, { bigint: true });
        sig = `${st.mtimeNs}:${st.size}`;
      } catch {
        sig = null;
      }
      currentSigs.set(p, sig);
      if (this._statuslineSigs.get(p) !== sig) {
        anyChanged = true;
      }
    }

    if (!anyChanged && currentSigs.size === this._statuslineSigs.size) {
      return;
    }
    this._statuslineSigs = currentSigs;

    let newestUpdatedAtMs = null;
    let newestBuckets = null;
    for (const p of this._statuslinePaths) {
      if (!currentSigs.get(p)) continue;
      try {
        const doc = JSON.parse(fs.readFileSync(p, "utf8"));
        const parsed = parseStatuslineQuotaPayload(doc);
        if (newestUpdatedAtMs === null || parsed.updatedAtMs > newestUpdatedAtMs) {
          newestUpdatedAtMs = parsed.updatedAtMs;
          newestBuckets = parsed.buckets;
        }
      } catch {
        // Ignore corrupt/partial statusline file
      }
    }

    if (newestBuckets) {
      this._localStatuslineUpdatedAtMs = newestUpdatedAtMs;
      this._localStatuslineBuckets = newestBuckets;
      this._lastError = null;
    } else {
      this._localStatuslineUpdatedAtMs = null;
      this._localStatuslineBuckets = null;
    }
  }

  getLocalStatuslineSnapshot() {
    this._syncStatusline();
    if (
      this._localStatuslineUpdatedAtMs === null ||
      !Array.isArray(this._localStatuslineBuckets) ||
      !this._localStatuslineBuckets.length
    ) {
      return null;
    }
    return {
      updatedAtMs: this._localStatuslineUpdatedAtMs,
      buckets: this._localStatuslineBuckets.map((b) => ({ ...b })),
    };
  }

  ingestRemoteStatusline(nodeId, payload, nowMs = Date.now()) {
    const cleanNodeId = String(nodeId || "").trim();
    if (!cleanNodeId || !payload || typeof payload !== "object") return null;

    let parsed = null;
    if (
      Number.isFinite(Number(payload.updatedAtMs)) &&
      Array.isArray(payload.buckets) &&
      payload.buckets.length
    ) {
      const buckets = payload.buckets
        .filter((b) => b && typeof b === "object" && typeof b.id === "string" && b.id)
        .map((b) => ({
          id: b.id,
          group_name: b.group_name || (b.pool === "gemini" ? "Gemini Models" : "Claude and GPT models"),
          pool: b.pool === "gemini" ? "gemini" : "claude",
          name: b.name || b.id,
          window: typeof b.window === "string" && b.window.trim() ? b.window.trim() : "weekly",
          window_hours: Number(b.window_hours) > 0 ? Number(b.window_hours) : parseWindowHours(b.window),
          reset_time: b.reset_time || null,
          remaining_fraction: Math.max(0, Math.min(1, Number(b.remaining_fraction ?? 1))),
        }));
      if (buckets.length) {
        parsed = { updatedAtMs: Number(payload.updatedAtMs), buckets };
      }
    } else {
      try {
        parsed = parseStatuslineQuotaPayload(payload);
      } catch {
        parsed = null;
      }
    }
    if (!parsed || !parsed.buckets?.length) return null;

    const clampedUpdatedAtMs = Math.min(parsed.updatedAtMs, nowMs + 5000);
    const prev = this._remoteStatuslines.get(cleanNodeId);
    if (prev && prev.updatedAtMs > clampedUpdatedAtMs) {
      return prev;
    }
    const entry = { updatedAtMs: clampedUpdatedAtMs, buckets: parsed.buckets };
    this._remoteStatuslines.set(cleanNodeId, entry);
    return entry;
  }

  removeRemoteStatusline(nodeId) {
    const cleanNodeId = String(nodeId || "").trim();
    if (!cleanNodeId) return false;
    return this._remoteStatuslines.delete(cleanNodeId);
  }

  _pickNewestStatusline() {
    let bestUpdatedAtMs = this._localStatuslineUpdatedAtMs;
    let bestBuckets =
      Array.isArray(this._localStatuslineBuckets) && this._localStatuslineBuckets.length
        ? this._localStatuslineBuckets
        : null;

    for (const remote of this._remoteStatuslines.values()) {
      if (!remote || !Array.isArray(remote.buckets) || !remote.buckets.length) continue;
      if (bestUpdatedAtMs === null || remote.updatedAtMs > bestUpdatedAtMs || !bestBuckets) {
        bestUpdatedAtMs = remote.updatedAtMs;
        bestBuckets = remote.buckets;
      }
    }
    return bestBuckets && bestUpdatedAtMs !== null
      ? { updatedAtMs: bestUpdatedAtMs, buckets: bestBuckets }
      : null;
  }

  _effectiveSnapshot() {
    const statusline = this._pickNewestStatusline();
    if (
      statusline &&
      (this._fetchedAtMs === null || statusline.updatedAtMs > this._fetchedAtMs)
    ) {
      const baseBuckets = Array.isArray(this._rawSnapshot?.buckets) ? this._rawSnapshot.buckets : [];
      const mergedById = new Map();
      for (const b of baseBuckets) {
        if (b && typeof b === "object" && typeof b.id === "string" && b.id) {
          mergedById.set(b.id, { ...b });
        }
      }
      for (const sb of statusline.buckets) {
        const existing = mergedById.get(sb.id);
        if (existing) {
          existing.remaining_fraction = sb.remaining_fraction;
          if (sb.reset_time) existing.reset_time = sb.reset_time;
        } else if (sb.reset_time) {
          mergedById.set(sb.id, { ...sb });
        }
      }
      const mergedBuckets = [...mergedById.values()].filter((b) => Boolean(b.reset_time));
      if (mergedBuckets.length) {
        return {
          snap: {
            description: typeof this._rawSnapshot?.description === "string" ? this._rawSnapshot.description : "",
            buckets: mergedBuckets,
          },
          fetchedAtMs: statusline.updatedAtMs,
          source: "statusline",
        };
      }
    }

    if (this._rawSnapshot) {
      return {
        snap: this._rawSnapshot,
        fetchedAtMs: this._fetchedAtMs,
        source: "agy_quota",
      };
    }

    return { snap: null, fetchedAtMs: null, source: null };
  }

  _saveDiskCache(fetchedAtMs, snapshot) {
    try {
      const payload = {
        fetched_at: toIsoUtc(fetchedAtMs),
        snapshot,
      };
      atomicWriteFileSync(this.cachePath, JSON.stringify(payload, null, 2) + "\n", 0o600);
    } catch {
      // Ignore disk cache write errors
    }
  }

  _isEffectiveStale(nowMs) {
    const { snap, fetchedAtMs } = this._effectiveSnapshot();
    if (!snap || fetchedAtMs === null) return true;
    return (nowMs - fetchedAtMs) / 1000 >= this.ttlSeconds;
  }

  isStale(nowMs = Date.now()) {
    this._syncStatusline();
    return this._isEffectiveStale(nowMs);
  }

  _startRefreshPromise(agyBin) {
    if (this._refreshPromise) return this._refreshPromise;
    this._refreshPromise = Promise.resolve()
      .then(() => this._fetcher(agyBin))
      .then((snap) => {
        const nowMs = Date.now();
        this._saveDiskCache(nowMs, snap);
        this._rawSnapshot = snap;
        this._fetchedAtMs = nowMs;
        this._lastError = null;
      })
      .catch((err) => {
        this._lastError = err?.message || String(err);
      })
      .finally(() => {
        this._refreshPromise = null;
      });
    return this._refreshPromise;
  }

  triggerBackgroundRefresh({ onlyIfStale = false, nowMs = Date.now() } = {}) {
    if (this.disableCliPolling) return false;
    const agyBin = this._resolveAgyBin();
    if (!agyBin) return false;
    if (this._refreshPromise) return false;
    if (onlyIfStale) {
      this._syncStatusline();
      if (!this._isEffectiveStale(nowMs)) return false;
    }
    this._startRefreshPromise(agyBin);
    return true;
  }

  async refreshNow(usageStore, quotaConfig = null, { nowMs = Date.now() } = {}) {
    if (this.disableCliPolling) {
      throw new Error("CLI quota polling is disabled in spoke mode");
    }
    const agyBin = this._resolveAgyBin();
    if (!agyBin && !this._refreshPromise) {
      throw new Error("agy binary not found on PATH or ~/.local/bin/agy");
    }
    await (this._refreshPromise || this._startRefreshPromise(agyBin));
    const err = this._lastError;
    const payload = this.getSnapshot(usageStore, quotaConfig, {
      refreshIfStale: false,
      nowMs,
    });
    if (err) payload.refresh_error = err;
    return payload;
  }

  getSnapshot(usageStore, quotaConfig = null, { refreshIfStale = true, nowMs = Date.now() } = {}) {
    const refNow = Number.isFinite(nowMs) ? nowMs : Date.now();
    const cfg = quotaConfig || {};
    const agyBin = this._resolveAgyBin();

    this._syncStatusline();
    const { snap, fetchedAtMs, source } = this._effectiveSnapshot();
    const stale =
      !snap || fetchedAtMs === null || (refNow - fetchedAtMs) / 1000 >= this.ttlSeconds;

    if (!this.disableCliPolling && stale && refreshIfStale && !this._refreshPromise && agyBin) {
      this.triggerBackgroundRefresh({ onlyIfStale: true, nowMs: refNow });
    }

    const refreshing = Boolean(this._refreshPromise);
    const enrichedBuckets = [];
    let preRefreshed = null;
    let projResolveCache = null;
    const isStdPricing = (cfg.pricing_mode || cfg.pricingMode) === "standard";

    if (snap && Array.isArray(snap.buckets)) {
      for (const b of snap.buckets) {
        const resetMs = parseIsoUtc(b.reset_time);
        const winHours = Number(b.window_hours) || parseWindowHours(b.window);
        const winStartMs = resetMs - winHours * 3600 * 1000;
        const querySinceMs = winStartMs - WINDOW_GRACE_SECONDS * 1000;
        const querySinceStr = toIsoUtc(querySinceMs);
        const queryUpperMs =
          fetchedAtMs !== null && Number.isFinite(fetchedAtMs) && fetchedAtMs >= querySinceMs
            ? Math.min(refNow, fetchedAtMs + WINDOW_GRACE_SECONDS * 1000)
            : refNow;
        const queryUntilStr = toIsoUtc(queryUpperMs);

        const rem = Math.max(0, Math.min(1, Number(b.remaining_fraction ?? 1)));
        const used = Math.max(0, Math.min(1, 1 - rem));
        const windowExpired = refNow >= resetMs;
        const active = rem < 0.999999 && winStartMs <= refNow && !windowExpired;
        const secLeft = Math.max(0, Math.floor((resetMs - refNow) / 1000));

        let burnedUsd = 0;
        let burnedExclCacheUsd = 0;
        let burnedStandardUsd = 0;
        let monitorBurnedUsd = 0;
        let monitorCalls = 0;
        let monitorS2Calls = 0;
        let monitorS3Calls = 0;
        let monitorTokens = 0;
        let totalTokens = 0;
        let calls = 0;
        let impliedCap = null;
        let impliedCapExclCache = null;
        let impliedCapStandard = null;
        let calibrating = false;

        if (active && usageStore) {
          if (!preRefreshed && typeof usageStore.refresh === "function") {
            preRefreshed = usageStore.refresh();
          }
          if (!projResolveCache) projResolveCache = new Map();
          const usage = queryWindowSummary(usageStore, {
            since: querySinceStr,
            until: queryUntilStr,
            group: "grouped",
            pool: b.pool,
            device: "all",
            config: cfg,
            nowMs: queryUpperMs,
            preRefreshed,
            alsoComputeStandard: !isStdPricing,
            projResolveCache,
          });
          const summary = usage.summary;
          burnedUsd = b.pool === "gemini" ? summary.gemini_cost_usd : summary.claude_cost_usd;
          burnedExclCacheUsd =
            b.pool === "gemini"
              ? summary.gemini_cost_excl_cache_usd
              : summary.claude_cost_excl_cache_usd;
          monitorBurnedUsd = Number(summary.monitor_cost_usd || 0);
          monitorCalls = Number(summary.monitor_calls || 0);
          monitorS2Calls = Number(summary.monitor_s2_calls || 0);
          monitorS3Calls = Number(summary.monitor_s3_calls || 0);
          monitorTokens = Number(summary.monitor_tokens || 0);

          if (isStdPricing) {
            burnedStandardUsd = burnedUsd;
          } else {
            const stdSummary = usage.standard_summary || summary;
            burnedStandardUsd =
              b.pool === "gemini" ? stdSummary.gemini_cost_usd : stdSummary.claude_cost_usd;
          }

          totalTokens = summary.total_tokens;
          calls = summary.calls;

          if (used >= MIN_CALIBRATION_FRACTION && burnedUsd > 0) {
            impliedCap = roundTo(burnedUsd / used, 2);
            if (burnedExclCacheUsd > 0) {
              impliedCapExclCache = roundTo(burnedExclCacheUsd / used, 2);
            }
            if (burnedStandardUsd > 0) {
              impliedCapStandard = roundTo(burnedStandardUsd / used, 2);
            }
          } else {
            calibrating = true;
          }
        }

        enrichedBuckets.push({
          id: b.id,
          group_name: b.group_name,
          group_description: b.group_description || "",
          pool: b.pool,
          name: b.name,
          description: b.description || "",
          window: b.window,
          window_hours: winHours,
          window_active: active,
          window_expired: windowExpired,
          window_start: toIsoUtc(winStartMs),
          query_since: querySinceStr,
          query_until: queryUntilStr,
          reset_time: toIsoUtc(resetMs),
          seconds_until_reset: secLeft,
          remaining_fraction: rem,
          used_fraction: used,
          remaining_pct: roundTo(rem * 100, 2),
          used_pct: roundTo(used * 100, 2),
          burned_usd: roundTo(burnedUsd, 4),
          burned_excl_cache_usd: roundTo(burnedExclCacheUsd, 4),
          burned_standard_usd: roundTo(burnedStandardUsd, 4),
          monitor_burned_usd: roundTo(monitorBurnedUsd, 4),
          monitor_calls: monitorCalls,
          monitor_s2_calls: monitorS2Calls,
          monitor_s3_calls: monitorS3Calls,
          monitor_tokens: monitorTokens,
          total_tokens: totalTokens,
          calls,
          implied_cap_usd: impliedCap,
          implied_cap_excl_cache_usd: impliedCapExclCache,
          implied_cap_standard_usd: impliedCapStandard,
          calibrating,
        });
      }
    }

    const staleNodes = [];
    if (typeof usageStore?.getNodeSyncMetadata === "function") {
      for (const n of usageStore.getNodeSyncMetadata() || []) {
        if (!n || n.nodeId === "local") continue;
        const syncMs = n.syncedAt ? Date.parse(n.syncedAt) : NaN;
        const syncStale = !Number.isFinite(syncMs) || refNow - syncMs > 15 * 60 * 1000;
        const skippedCount = Number(n.skippedTranscriptCount || 0);
        if (!n.online || syncStale || skippedCount > 0) {
          staleNodes.push({
            node_id: n.nodeId,
            label: n.label || n.nodeId,
            online: Boolean(n.online),
            synced_at: n.syncedAt || null,
            ...(skippedCount > 0 ? { skipped_transcript_count: skippedCount } : {}),
          });
        }
      }
    }

    return {
      available: Boolean(snap),
      agy_installed: agyBin !== null,
      stale,
      refreshing,
      fetched_at: fetchedAtMs !== null ? toIsoUtc(fetchedAtMs) : null,
      source,
      ttl_seconds: this.ttlSeconds,
      last_error: this._lastError,
      description: snap?.description || "",
      calibration_partial: staleNodes.length > 0,
      stale_nodes: staleNodes,
      buckets: enrichedBuckets,
    };
  }
}
