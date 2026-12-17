import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { atomicWriteFileSync, getConfigDir } from "./config.js";

export const COOKIE_NAME = "agyremote_session";
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
export const NATIVE_SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;
export const API_KEY_PREFIX = "agyk_";
export const API_KEY_SCOPES = ["run", "full"];
const MAX_STORED_SESSIONS = 50;
const MAX_API_KEYS = 50;
const LAST_SEEN_THROTTLE_MS = 60 * 1000;
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 };
const API_KEY_RE = /^agyk_([0-9a-f]{16})_([0-9a-f]{64})$/i;

export function extractBearerToken(req) {
  const header = req?.headers?.authorization;
  if (!header || typeof header !== "string") return null;
  const match = /^\s*Bearer\s+(\S+)\s*$/i.exec(header);
  return match ? match[1] : null;
}

export function extractApiKeyHeader(req) {
  const header = req?.headers?.["x-api-key"];
  if (!header || typeof header !== "string") return null;
  const trimmed = header.trim();
  return trimmed.length ? trimmed : null;
}

export function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader || typeof cookieHeader !== "string") return out;
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (key) out[key] = val;
  }
  return out;
}

export function formatDeviceLabel(userAgent = "") {
  const ua = String(userAgent || "");
  if (!ua) return "Unknown client";
  let browser = "Browser";
  if (ua.includes("AgyRemote-Android")) browser = "AgyRemote App";
  else if (ua.includes("AgyRemote-Desktop")) browser = "AgyRemote Desktop";
  else if (ua.includes("Edg/")) browser = "Edge";
  else if (ua.includes("Chrome/") || ua.includes("CriOS/")) browser = "Chrome";
  else if (ua.includes("Firefox/") || ua.includes("FxiOS/")) browser = "Firefox";
  else if (ua.includes("Safari/")) browser = "Safari";
  else if (ua.includes("curl/")) browser = "curl";
  else if (ua.includes("Python")) browser = "Python client";

  let os = "";
  if (ua.includes("iPhone")) os = "iPhone";
  else if (ua.includes("iPad")) os = "iPad";
  else if (ua.includes("Android")) os = "Android";
  else if (ua.includes("Mac OS X") || ua.includes("macOS")) os = "macOS";
  else if (ua.includes("Windows")) os = "Windows";
  else if (ua.includes("Linux")) os = "Linux";

  return os ? `${browser} · ${os}` : browser;
}

export function getClientIp(req, { trustProxy = process.env.AGYREMOTE_TRUST_PROXY === "1" } = {}) {
  const remote = String(req?.socket?.remoteAddress || "unknown").replace(/^::ffff:/, "");
  if (trustProxy && (remote === "127.0.0.1" || remote === "::1")) {
    const cfIpRaw = req?.headers?.["cf-connecting-ip"];
    if (typeof cfIpRaw === "string" && cfIpRaw.trim()) {
      const candidate = cfIpRaw.split(",")[0].trim().replace(/^::ffff:/, "");
      if (net.isIP(candidate) !== 0) {
        return candidate;
      }
    }
  }
  return remote;
}

export function isOriginAllowed(req) {
  const origin = req?.headers?.origin;
  if (!origin) return true;
  let originHost;
  try {
    originHost = new URL(origin).host.toLowerCase();
  } catch {
    return false;
  }
  const forwardedHost = (req.headers["x-forwarded-host"] || "").split(",")[0].trim().toLowerCase();
  const host = (req.headers.host || "").trim().toLowerCase();
  if (forwardedHost && originHost === forwardedHost) return true;
  if (host && originHost === host) return true;
  return false;
}

export function buildSessionCookie(token, maxAgeSeconds, req) {
  const proto = String(req?.headers?.["x-forwarded-proto"] || "").toLowerCase();
  const secure = proto === "https" || process.env.AGYREMOTE_SECURE_COOKIE === "1";
  return `${COOKIE_NAME}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSeconds}${secure ? "; Secure" : ""}`;
}

export class LoginRateLimiter {
  constructor({ maxFailures = 10, windowMs = 15 * 60 * 1000 } = {}) {
    this.maxFailures = maxFailures;
    this.windowMs = windowMs;
    this.failures = new Map();
  }

  _prune(ip, now = Date.now()) {
    const arr = this.failures.get(ip);
    if (!arr) return [];
    const cutoff = now - this.windowMs;
    while (arr.length && arr[0] <= cutoff) arr.shift();
    if (!arr.length) this.failures.delete(ip);
    return arr;
  }

  check(ip, now = Date.now()) {
    const arr = this._prune(ip, now);
    if (arr.length >= this.maxFailures) {
      const retryAfterSeconds = Math.max(1, Math.ceil((arr[0] + this.windowMs - now) / 1000));
      return { allowed: false, retryAfterSeconds };
    }
    return { allowed: true, retryAfterSeconds: 0 };
  }

  recordFailure(ip, now = Date.now()) {
    const arr = this._prune(ip, now);
    arr.push(now);
    if (this.failures.has(ip)) this.failures.delete(ip);
    this.failures.set(ip, arr);
    if (this.failures.size > 4096) {
      for (const k of this.failures.keys()) {
        this._prune(k, now);
      }
      for (const k of this.failures.keys()) {
        if (this.failures.size <= 4096) break;
        this.failures.delete(k);
      }
    }
  }

  reset(ip) {
    this.failures.delete(ip);
  }
}

export class AuthStore {
  constructor(opts = {}) {
    this.authPath = opts.authPath || path.join(getConfigDir(opts), "auth.json");
    this.envPassword = opts.envPassword ?? process.env.AGYREMOTE_PASSWORD ?? "";
    this.defaultPassword = opts.defaultPassword || "admin";
    this.state = this._loadOrInit();
  }

  _loadOrInit() {
    let parsed = null;
    try {
      parsed = JSON.parse(fs.readFileSync(this.authPath, "utf8"));
    } catch {
      parsed = null;
    }
    const valid =
      parsed &&
      typeof parsed === "object" &&
      typeof parsed.hmacSecret === "string" &&
      /^[0-9a-f]{64}$/i.test(parsed.hmacSecret);

    if (valid) {
      const sessions = Array.isArray(parsed.sessions) ? parsed.sessions : [];
      const apiKeys = Array.isArray(parsed.apiKeys)
        ? parsed.apiKeys.filter((k) => k && typeof k === "object" && typeof k.id === "string" && typeof k.secretHash === "string")
        : [];
      const cleaned = this._pruneSessions(sessions);
      const state = {
        version: 1,
        passwordHash: parsed.passwordHash || null,
        hmacSecret: parsed.hmacSecret,
        sessions: cleaned,
        apiKeys,
      };
      if (cleaned.length !== sessions.length) {
        this._persist(state);
      }
      return state;
    }

    const fresh = {
      version: 1,
      passwordHash: null,
      hmacSecret: crypto.randomBytes(32).toString("hex"),
      sessions: [],
      apiKeys: [],
    };
    this._persist(fresh);
    return fresh;
  }

  _persist(state = this.state) {
    atomicWriteFileSync(this.authPath, JSON.stringify(state, null, 2) + "\n", 0o600);
  }

  _pruneSessions(sessions, nowSec = Math.floor(Date.now() / 1000)) {
    return sessions
      .filter(
        (s) =>
          s &&
          typeof s.sid === "string" &&
          typeof s.expiresAt === "number" &&
          s.expiresAt > nowSec,
      )
      .slice(-MAX_STORED_SESSIONS);
  }

  usingDefaultPassword() {
    return !this.state.passwordHash && !this.envPassword;
  }

  verifyPassword(candidate) {
    if (typeof candidate !== "string" || !candidate.length) return false;
    const ph = this.state.passwordHash;
    if (ph && typeof ph.salt === "string" && typeof ph.hash === "string") {
      try {
        const expected = Buffer.from(ph.hash, "hex");
        const derived = crypto.scryptSync(
          candidate,
          Buffer.from(ph.salt, "hex"),
          expected.length,
          { N: ph.N || SCRYPT_PARAMS.N, r: ph.r || SCRYPT_PARAMS.r, p: ph.p || SCRYPT_PARAMS.p },
        );
        return expected.length === derived.length && crypto.timingSafeEqual(derived, expected);
      } catch {
        return false;
      }
    }
    const target = this.envPassword || this.defaultPassword;
    const a = crypto.createHash("sha256").update(candidate, "utf8").digest();
    const b = crypto.createHash("sha256").update(target, "utf8").digest();
    return crypto.timingSafeEqual(a, b);
  }

  _signToken(sid, expSeconds) {
    const payload = `${sid}.${expSeconds}`;
    const sigHex = crypto
      .createHmac("sha256", Buffer.from(this.state.hmacSecret, "hex"))
      .update(payload, "utf8")
      .digest("hex");
    return `${payload}.${sigHex}`;
  }

  createSession(
    { ip = "127.0.0.1", userAgent = "", deviceName = "", authType = "cookie", ttlSeconds = null } = {},
    nowMs = Date.now(),
  ) {
    const nowSec = Math.floor(nowMs / 1000);
    const sid = crypto.randomBytes(16).toString("hex");
    const cleanAuthType = authType === "bearer" ? "bearer" : "cookie";
    const defaultTtl = cleanAuthType === "bearer" ? NATIVE_SESSION_TTL_SECONDS : SESSION_TTL_SECONDS;
    const ttl = Number.isFinite(ttlSeconds) && ttlSeconds > 0 ? Math.floor(ttlSeconds) : defaultTtl;
    const expSeconds = nowSec + ttl;
    const cleanDevice = typeof deviceName === "string" ? deviceName.trim().slice(0, 80) : "";
    const entry = {
      sid,
      createdAt: nowMs,
      lastSeenAt: nowMs,
      expiresAt: expSeconds,
      ip,
      userAgent: String(userAgent || "").slice(0, 200),
      device: cleanDevice || formatDeviceLabel(userAgent),
      authType: cleanAuthType,
    };
    this.state.sessions = this._pruneSessions([...this.state.sessions, entry], nowSec);
    this._persist();
    return {
      sid,
      expSeconds,
      token: this._signToken(sid, expSeconds),
      authType: cleanAuthType,
    };
  }

  verifyToken(rawToken, nowMs = Date.now()) {
    if (!rawToken || typeof rawToken !== "string") return null;
    const parts = rawToken.split(".");
    if (parts.length !== 3) return null;
    const [sid, expStr, sigHex] = parts;
    if (!/^[0-9a-f]{32}$/i.test(sid) || !/^\d+$/.test(expStr) || !/^[0-9a-f]{64}$/i.test(sigHex)) {
      return null;
    }
    const expSeconds = Number(expStr);
    const nowSec = Math.floor(nowMs / 1000);
    if (!Number.isSafeInteger(expSeconds) || expSeconds <= nowSec) {
      return null;
    }
    const expectedSig = crypto
      .createHmac("sha256", Buffer.from(this.state.hmacSecret, "hex"))
      .update(`${sid}.${expStr}`, "utf8")
      .digest();
    const actualSig = Buffer.from(sigHex, "hex");
    if (actualSig.length !== expectedSig.length || !crypto.timingSafeEqual(actualSig, expectedSig)) {
      return null;
    }
    const session = this.state.sessions.find((s) => s.sid === sid && s.expiresAt > nowSec);
    if (!session) return null;
    return { sid, expSeconds, session };
  }

  _serializeApiKey(k, nowSec = Math.floor(Date.now() / 1000)) {
    return {
      id: k.id,
      name: k.name,
      scope: k.scope,
      prefix: k.prefix,
      createdAt: k.createdAt,
      lastUsedAt: k.lastUsedAt ?? null,
      lastIp: k.lastIp || "",
      expiresAt: k.expiresAt ?? null,
      expired: Boolean(k.expiresAt && k.expiresAt <= nowSec),
    };
  }

  createApiKey({ name, scope = "run", expiresInDays = null } = {}, nowMs = Date.now()) {
    const cleanName = typeof name === "string" ? name.trim().slice(0, 80) : "";
    if (!cleanName) {
      const err = new Error("API key name is required");
      err.statusCode = 400;
      throw err;
    }
    const cleanScope = typeof scope === "string" ? scope.trim() : "";
    if (!API_KEY_SCOPES.includes(cleanScope)) {
      const err = new Error(`Invalid API key scope: ${scope}`);
      err.statusCode = 400;
      throw err;
    }
    let expiresAt = null;
    if (
      expiresInDays !== null &&
      expiresInDays !== undefined &&
      expiresInDays !== "" &&
      expiresInDays !== 0 &&
      expiresInDays !== "0"
    ) {
      const days = typeof expiresInDays === "boolean" ? NaN : Number(expiresInDays);
      if (!Number.isFinite(days) || days <= 0 || days > 3650) {
        const err = new Error("expiresInDays must be between 1 and 3650");
        err.statusCode = 400;
        throw err;
      }
      expiresAt = Math.floor(nowMs / 1000) + Math.round(days * 86400);
    }
    if (!Array.isArray(this.state.apiKeys)) {
      this.state.apiKeys = [];
    }
    if (this.state.apiKeys.length >= MAX_API_KEYS) {
      const err = new Error("Maximum number of API keys reached");
      err.statusCode = 400;
      throw err;
    }

    const id = crypto.randomBytes(8).toString("hex");
    const secret = crypto.randomBytes(32).toString("hex");
    const salt = crypto.randomBytes(16).toString("hex");
    const secretHash = crypto
      .createHash("sha256")
      .update(`${salt}:${secret}`, "utf8")
      .digest("hex");
    const rawKey = `${API_KEY_PREFIX}${id}_${secret}`;
    const prefix = `${API_KEY_PREFIX}${id.slice(0, 8)}...`;
    const entry = {
      id,
      name: cleanName,
      scope: cleanScope,
      prefix,
      salt,
      secretHash,
      createdAt: nowMs,
      lastUsedAt: null,
      lastIp: "",
      expiresAt,
    };
    this.state.apiKeys.push(entry);
    this._persist();
    return {
      key: rawKey,
      apiKey: this._serializeApiKey(entry, Math.floor(nowMs / 1000)),
    };
  }

  verifyApiKey(rawKey, nowMs = Date.now()) {
    if (!rawKey || typeof rawKey !== "string") return null;
    const match = API_KEY_RE.exec(rawKey.trim());
    if (!match) return null;
    const keyId = match[1].toLowerCase();
    const secret = match[2].toLowerCase();
    const entry = Array.isArray(this.state.apiKeys)
      ? this.state.apiKeys.find((k) => k && k.id === keyId)
      : null;
    if (!entry || !entry.salt || !entry.secretHash) return null;
    const nowSec = Math.floor(nowMs / 1000);
    if (entry.expiresAt && entry.expiresAt <= nowSec) {
      return null;
    }
    const candidateHash = crypto
      .createHash("sha256")
      .update(`${entry.salt}:${secret}`, "utf8")
      .digest();
    const storedHash = Buffer.from(entry.secretHash, "hex");
    if (candidateHash.length !== storedHash.length || !crypto.timingSafeEqual(candidateHash, storedHash)) {
      return null;
    }
    return { id: entry.id, entry };
  }

  listApiKeys(nowMs = Date.now()) {
    const nowSec = Math.floor(nowMs / 1000);
    const list = Array.isArray(this.state.apiKeys) ? this.state.apiKeys : [];
    return list
      .slice()
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
      .map((k) => this._serializeApiKey(k, nowSec));
  }

  revokeApiKey(id) {
    if (!id || typeof id !== "string" || !Array.isArray(this.state.apiKeys)) return false;
    const before = this.state.apiKeys.length;
    this.state.apiKeys = this.state.apiKeys.filter((k) => k && k.id !== id);
    const changed = this.state.apiKeys.length !== before;
    if (changed) this._persist();
    return changed;
  }

  _finalizeApiKeyAuth(apiHit, req, nowMs = Date.now()) {
    if (!apiHit) return { authenticated: false };
    const ip = getClientIp(req);
    if (nowMs - (apiHit.entry.lastUsedAt || 0) > LAST_SEEN_THROTTLE_MS || apiHit.entry.lastIp !== ip) {
      apiHit.entry.lastUsedAt = nowMs;
      apiHit.entry.lastIp = ip;
      this._persist();
    }
    return {
      authenticated: true,
      sid: `apikey:${apiHit.id}`,
      keyId: apiHit.id,
      keyName: apiHit.entry.name,
      scope: apiHit.entry.scope,
      authMethod: "api_key",
    };
  }

  verifyRequest(req, nowMs = Date.now()) {
    const rawApiKeyHeader = extractApiKeyHeader(req);
    if (rawApiKeyHeader) {
      return this._finalizeApiKeyAuth(this.verifyApiKey(rawApiKeyHeader, nowMs), req, nowMs);
    }

    const hasAuthHeader = typeof req?.headers?.authorization === "string" && req.headers.authorization.trim().length > 0;
    let rawToken = null;
    let authMethod = "cookie";
    if (hasAuthHeader) {
      rawToken = extractBearerToken(req);
      authMethod = "bearer";
      if (!rawToken) return { authenticated: false };
      if (rawToken.startsWith(API_KEY_PREFIX)) {
        return this._finalizeApiKeyAuth(this.verifyApiKey(rawToken, nowMs), req, nowMs);
      }
    } else {
      const cookies = parseCookies(req?.headers?.cookie);
      rawToken = cookies[COOKIE_NAME];
    }

    const hit = this.verifyToken(rawToken, nowMs);
    if (!hit) return { authenticated: false };

    const ip = getClientIp(req);
    if (nowMs - (hit.session.lastSeenAt || 0) > LAST_SEEN_THROTTLE_MS || hit.session.ip !== ip) {
      hit.session.lastSeenAt = nowMs;
      hit.session.ip = ip;
      this._persist();
    }
    return { authenticated: true, sid: hit.sid, session: hit.session, authMethod };
  }

  refreshSession(sid, { ttlSeconds = null } = {}, nowMs = Date.now()) {
    if (!sid || typeof sid !== "string") return null;
    const nowSec = Math.floor(nowMs / 1000);
    const session = this.state.sessions.find((s) => s.sid === sid && s.expiresAt > nowSec);
    if (!session) return null;
    const defaultTtl = session.authType === "bearer" ? NATIVE_SESSION_TTL_SECONDS : SESSION_TTL_SECONDS;
    const ttl = Number.isFinite(ttlSeconds) && ttlSeconds > 0 ? Math.floor(ttlSeconds) : defaultTtl;
    session.lastSeenAt = nowMs;
    session.expiresAt = nowSec + ttl;
    this._persist();
    return {
      sid: session.sid,
      expSeconds: session.expiresAt,
      token: this._signToken(session.sid, session.expiresAt),
      authType: session.authType || "cookie",
    };
  }

  listSessions(currentSid = null, nowMs = Date.now()) {
    const nowSec = Math.floor(nowMs / 1000);
    const pruned = this._pruneSessions(this.state.sessions, nowSec);
    if (pruned.length !== this.state.sessions.length) {
      this.state.sessions = pruned;
      this._persist();
    }
    return pruned
      .slice()
      .sort((a, b) => (b.lastSeenAt || 0) - (a.lastSeenAt || 0))
      .map((s) => ({
        sid: s.sid,
        device: s.device || formatDeviceLabel(s.userAgent),
        ip: s.ip || "127.0.0.1",
        createdAt: s.createdAt,
        lastSeenAt: s.lastSeenAt,
        expiresAt: s.expiresAt,
        authType: s.authType || "cookie",
        current: s.sid === currentSid,
      }));
  }

  revokeSession(sid) {
    const before = this.state.sessions.length;
    this.state.sessions = this.state.sessions.filter((s) => s.sid !== sid);
    const changed = this.state.sessions.length !== before;
    if (changed) this._persist();
    return changed;
  }

  _hashPassword(password) {
    const salt = crypto.randomBytes(16);
    const derived = crypto.scryptSync(password, salt, 64, SCRYPT_PARAMS);
    return {
      salt: salt.toString("hex"),
      hash: derived.toString("hex"),
      ...SCRYPT_PARAMS,
    };
  }

  rotatePassword(currentPassword, newPassword, keepSid = null, nowMs = Date.now()) {
    if (!this.verifyPassword(currentPassword)) {
      const err = new Error("Current password is incorrect");
      err.statusCode = 403;
      throw err;
    }
    if (typeof newPassword !== "string" || newPassword.length < 4) {
      const err = new Error("New password must be at least 4 characters");
      err.statusCode = 400;
      throw err;
    }

    const nowSec = Math.floor(nowMs / 1000);
    this.state.passwordHash = this._hashPassword(newPassword);
    this.state.hmacSecret = crypto.randomBytes(32).toString("hex");

    const kept = keepSid
      ? this.state.sessions.find((s) => s.sid === keepSid && s.expiresAt > nowSec)
      : null;

    let refreshed = null;
    if (kept) {
      const keptTtl = kept.authType === "bearer" ? NATIVE_SESSION_TTL_SECONDS : SESSION_TTL_SECONDS;
      kept.lastSeenAt = nowMs;
      kept.expiresAt = nowSec + keptTtl;
      this.state.sessions = [kept];
      refreshed = {
        sid: kept.sid,
        expSeconds: kept.expiresAt,
        token: this._signToken(kept.sid, kept.expiresAt),
        authType: kept.authType || "cookie",
      };
    } else {
      this.state.sessions = [];
    }

    this._persist();
    return {
      ok: true,
      usingDefaultPassword: false,
      refreshed,
    };
  }

  setPasswordDirect(newPassword) {
    if (typeof newPassword !== "string" || newPassword.length < 4) {
      throw new Error("Password must be at least 4 characters");
    }
    this.state.passwordHash = this._hashPassword(newPassword);
    this.state.hmacSecret = crypto.randomBytes(32).toString("hex");
    this.state.sessions = [];
    this._persist();
  }
}
