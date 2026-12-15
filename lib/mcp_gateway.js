import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import { MCP_SERVER_NAME_RE } from "./mcp_store.js";

const MAX_GATEWAY_REQUEST_BYTES = 8 * 1024 * 1024;
const DEFAULT_LIVENESS_WINDOW_MS = 24 * 60 * 60 * 1000;
const SESSION_HEADER = "mcp-session-id";

function sha256Hex(text) {
  return crypto.createHash("sha256").update(String(text || ""), "utf8").digest("hex");
}

function sendGatewayJson(res, status, data, extraHeaders = {}) {
  if (res.headersSent || res.writableEnded) return;
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    ...extraHeaders,
  });
  res.end(body);
}

function sendGatewayEmpty(res, status, extraHeaders = {}) {
  if (res.headersSent || res.writableEnded) return;
  res.writeHead(status, {
    "cache-control": "no-store",
    ...extraHeaders,
  });
  res.end();
}

function parseBearerHeader(req) {
  const raw = req?.headers?.authorization;
  if (typeof raw !== "string") return "";
  const m = /^Bearer\s+(.+)$/i.exec(raw.trim());
  return m ? m[1].trim() : "";
}

function isForwardedRequestHeader(name) {
  const ln = String(name || "").toLowerCase();
  return (
    ln === "accept" ||
    ln === "content-type" ||
    ln === "last-event-id" ||
    (ln.startsWith("mcp-") && ln !== SESSION_HEADER)
  );
}

function isForwardedResponseHeader(name) {
  const ln = String(name || "").toLowerCase();
  return ln === "content-type" || ln.startsWith("mcp-");
}

function isHandshakeBody(method, bodyBuf) {
  if (method !== "POST") return true;
  if (!bodyBuf || bodyBuf.length === 0) return true;
  try {
    const parsed = JSON.parse(bodyBuf.toString("utf8"));
    return parsed?.method === "initialize" || parsed?.method === "server/discover";
  } catch {
    return false;
  }
}

class BodyTooLargeError extends Error {
  constructor() {
    super("Request body too large");
    this.statusCode = 413;
  }
}

async function readBoundedBody(req, maxBytes = MAX_GATEWAY_REQUEST_BYTES) {
  const declared = Number(req.headers?.["content-length"] || 0);
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new BodyTooLargeError();
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new BodyTooLargeError();
    }
    chunks.push(buf);
  }
  return chunks.length ? Buffer.concat(chunks, total) : Buffer.alloc(0);
}

function splitSessionKey(sessionKey) {
  const s = String(sessionKey || "");
  const idx = s.indexOf(":");
  if (idx === -1) return { provider: "agy", sessionId: s };
  return { provider: s.slice(0, idx), sessionId: s.slice(idx + 1) };
}

export class McpGateway extends EventEmitter {
  constructor({
    mcpStore,
    mcpOAuth,
    getLoopbackBaseUrl = () => "http://127.0.0.1:5003",
    fetchFn = fetch,
    livenessWindowMs = DEFAULT_LIVENESS_WINDOW_MS,
    nowFn = null,
    env = process.env,
  } = {}) {
    super();
    if (!mcpStore) throw new Error("McpGateway requires mcpStore");
    if (!mcpOAuth) throw new Error("McpGateway requires mcpOAuth");
    this.mcpStore = mcpStore;
    this.mcpOAuth = mcpOAuth;
    this.getLoopbackBaseUrl = getLoopbackBaseUrl;
    this.fetchFn = fetchFn;
    this.livenessWindowMs = livenessWindowMs;
    this.nowFn = typeof nowFn === "function" ? nowFn : null;
    this.env = env || process.env;
    this._byTokenHash = new Map();
    this._bySessionKey = new Map();
  }

  _aliveMark() {
    if (this.nowFn) {
      const t = this.nowFn();
      return { wallMs: t, monoMs: t };
    }
    return {
      wallMs: Date.now(),
      monoMs: Number(process.hrtime.bigint() / 1_000_000n),
    };
  }

  _abortRecordStreams(record, serverName = null) {
    if (!record) return;
    if (serverName) {
      const route = record.routes.get(serverName);
      if (!route) return;
      for (const ac of [...route.activeControllers]) {
        try {
          ac.abort();
        } catch {
          // ignore
        }
      }
      route.activeControllers.clear();
      return;
    }
    for (const ac of [...record.abortControllers]) {
      try {
        ac.abort();
      } catch {
        // ignore
      }
    }
    record.abortControllers.clear();
    for (const route of record.routes.values()) {
      route.activeControllers.clear();
    }
  }

  _revokeRecord(record) {
    if (!record) return;
    record.revoked = true;
    this._abortRecordStreams(record);
    this._byTokenHash.delete(record.tokenHash);
    if (this._bySessionKey.get(record.sessionKey) === record) {
      this._bySessionKey.delete(record.sessionKey);
    }
  }

  revokeSession(sessionKey) {
    const rec = this._bySessionKey.get(sessionKey);
    if (rec) this._revokeRecord(rec);
  }

  revokeProvider(providerId) {
    for (const rec of [...this._bySessionKey.values()]) {
      if (rec.providerId === providerId) {
        this._revokeRecord(rec);
      }
    }
  }

  revokeAll() {
    for (const rec of [...this._byTokenHash.values()]) {
      this._revokeRecord(rec);
    }
    this._byTokenHash.clear();
    this._bySessionKey.clear();
  }

  rebindSessionKey(oldKey, newKey) {
    if (!oldKey || !newKey || oldKey === newKey) return;
    const existingNew = this._bySessionKey.get(newKey);
    if (existingNew) {
      this._revokeRecord(existingNew);
    }
    const rec = this._bySessionKey.get(oldKey);
    if (!rec) return;
    this._bySessionKey.delete(oldKey);
    rec.sessionKey = newKey;
    this._bySessionKey.set(newKey, rec);
  }

  touchSession(sessionKey) {
    const rec = this._bySessionKey.get(sessionKey);
    if (!rec || rec.revoked) return;
    const mark = this._aliveMark();
    rec.lastAliveWallMs = mark.wallMs;
    rec.lastAliveMonoMs = mark.monoMs;
    rec.expired = false;
  }

  policyChanged() {
    for (const rec of this._byTokenHash.values()) {
      this._abortRecordStreams(rec);
    }
  }

  serverChanged(serverName) {
    for (const rec of this._byTokenHash.values()) {
      this._abortRecordStreams(rec, serverName);
    }
  }

  getSignInRequiredMap() {
    const out = {};
    for (const rec of this._byTokenHash.values()) {
      if (rec.revoked) continue;
      for (const route of rec.routes.values()) {
        if (route.signInRequired) {
          out[route.name] = true;
        }
      }
    }
    return out;
  }

  prepareSessionServers({
    sessionKey,
    providerId = "agy",
    cwd = "",
    projectId = null,
    supportsHttp = true,
    stdioBridgeScriptPath = "",
    env = this.env,
  } = {}) {
    if (sessionKey) {
      this.revokeSession(sessionKey);
    }

    const { servers: resolvedServers, omitted, fingerprint } = this.mcpStore.resolveEffectiveServers({
      projectId,
      cwd,
      env,
    });
    const omittedOut = [...omitted];
    const profileNames =
      providerId === "agy" ? this.mcpStore.getAntigravityProfileMcpNames() : new Set();

    const filtered = [];
    for (const srv of resolvedServers) {
      if (providerId === "agy" && profileNames.has(srv.name)) {
        omittedOut.push({ name: srv.name, reason: "native_profile_duplicate" });
        continue;
      }
      filtered.push(srv);
    }

    const gatewayEnabled = this.mcpStore.isGatewayEnabled();
    const baseUrl = String(this.getLoopbackBaseUrl() || "http://127.0.0.1:5003").replace(/\/+$/, "");

    let record = null;
    let rawToken = "";
    const ensureRecord = () => {
      if (record) return record;
      rawToken = crypto.randomBytes(32).toString("base64url");
      const tokenHash = sha256Hex(rawToken);
      const mark = this._aliveMark();
      record = {
        tokenHash,
        sessionKey: sessionKey || `${providerId}:ephemeral:${tokenHash.slice(0, 8)}`,
        providerId,
        cwd,
        projectId: projectId || null,
        lastAliveWallMs: mark.wallMs,
        lastAliveMonoMs: mark.monoMs,
        expired: false,
        revoked: false,
        routes: new Map(),
        abortControllers: new Set(),
      };
      this._byTokenHash.set(tokenHash, record);
      if (sessionKey) {
        this._bySessionKey.set(sessionKey, record);
      }
      return record;
    };

    const mcpServers = [];
    const appliedServers = [];

    for (const srv of filtered) {
      if (srv.transport.type === "stdio") {
        mcpServers.push({
          name: srv.name,
          command: srv.transport.command,
          args: [...srv.transport.args],
          env: srv.transport.env.map((v) => ({ name: v.name, value: v.value })),
        });
        appliedServers.push({ name: srv.name, type: "stdio", viaGateway: false });
        continue;
      }

      if (srv.transport.type === "http") {
        const holdsToken = this.mcpOAuth.holdsToken(srv.name, srv.transport.url);
        const viaGateway = gatewayEnabled && (holdsToken || srv.transport.oauth?.enabled === true);

        let targetUrl = srv.transport.url;
        let targetHeaders = srv.transport.headers.map((v) => ({ name: v.name, value: v.value }));

        if (viaGateway) {
          const rec = ensureRecord();
          rec.routes.set(srv.name, {
            name: srv.name,
            upstreamUrl: srv.transport.url,
            upstreamSessionIds: new Set(),
            signInRequired: false,
            activeControllers: new Set(),
          });
          targetUrl = `${baseUrl}/mcp/up/${encodeURIComponent(srv.name)}`;
          targetHeaders = [{ name: "Authorization", value: `Bearer ${rawToken}` }];
        }

        if (supportsHttp) {
          mcpServers.push({
            type: "http",
            name: srv.name,
            url: targetUrl,
            headers: targetHeaders,
          });
          appliedServers.push({ name: srv.name, type: "http", viaGateway });
        } else if (stdioBridgeScriptPath) {
          const headerRecord = Object.fromEntries(targetHeaders.map((h) => [h.name, h.value]));
          mcpServers.push({
            name: srv.name,
            command: process.execPath,
            args: [stdioBridgeScriptPath],
            env: [
              { name: "AGYREMOTE_MCP_ENDPOINT", value: targetUrl },
              { name: "AGYREMOTE_MCP_HEADERS_JSON", value: JSON.stringify(headerRecord) },
            ],
          });
          appliedServers.push({ name: srv.name, type: "http", viaGateway, bridgedStdio: true });
        } else {
          omittedOut.push({ name: srv.name, reason: "http_unsupported" });
        }
      }
    }

    return {
      mcpServers,
      appliedServers,
      omitted: omittedOut,
      fingerprint,
    };
  }

  _resolveActiveCredential(rawToken) {
    if (!rawToken) return null;
    const tokenHash = sha256Hex(rawToken);
    const rec = this._byTokenHash.get(tokenHash);
    if (!rec || rec.revoked || rec.expired) return null;
    const now = this._aliveMark();
    const idleMs = Math.max(now.wallMs - rec.lastAliveWallMs, now.monoMs - rec.lastAliveMonoMs);
    if (idleMs > this.livenessWindowMs) {
      rec.expired = true;
      return null;
    }
    rec.lastAliveWallMs = now.wallMs;
    rec.lastAliveMonoMs = now.monoMs;
    return rec;
  }

  _resolveLiveUpstream(record, route) {
    if (!this.mcpStore.isGatewayEnabled()) return null;
    const { servers } = this.mcpStore.resolveEffectiveServers({
      projectId: record.projectId,
      cwd: record.cwd,
      env: this.env,
    });
    const srv = servers.find((s) => s.name === route.name);
    if (!srv || srv.transport.type !== "http") return null;
    if (srv.transport.url !== route.upstreamUrl) return null;
    return srv;
  }

  async handleHttpRequest(req, res, urlObj) {
    // Reject browser Origin headers before touching credentials, per MCP HTTP spec.
    if (req.headers?.origin !== undefined) {
      sendGatewayEmpty(res, 403);
      return;
    }

    const method = String(req.method || "GET").toUpperCase();
    if (method !== "POST" && method !== "GET" && method !== "DELETE") {
      sendGatewayEmpty(res, 405, { allow: "GET, POST, DELETE" });
      return;
    }

    const pathname = urlObj?.pathname || "";
    const rawSeg = pathname.startsWith("/mcp/up/") ? pathname.slice("/mcp/up/".length) : "";
    if (!rawSeg || rawSeg.includes("/")) {
      sendGatewayEmpty(res, 404);
      return;
    }
    let serverName = "";
    try {
      serverName = decodeURIComponent(rawSeg);
    } catch {
      sendGatewayEmpty(res, 404);
      return;
    }
    if (!MCP_SERVER_NAME_RE.test(serverName)) {
      sendGatewayEmpty(res, 404);
      return;
    }

    const bearer = parseBearerHeader(req);
    const record = this._resolveActiveCredential(bearer);
    if (!record) {
      sendGatewayJson(
        res,
        401,
        {
          error: "invalid_mcp_credential",
          message: "A valid AgyRemote MCP credential is required.",
        },
        { "www-authenticate": 'Bearer error="invalid_token"' },
      );
      return;
    }

    const route = record.routes.get(serverName);
    let liveServer = route ? this._resolveLiveUpstream(record, route) : null;
    if (!route || !liveServer) {
      sendGatewayEmpty(res, 404);
      return;
    }

    const clientSessionId = req.headers?.[SESSION_HEADER];
    if (clientSessionId !== undefined && !route.upstreamSessionIds.has(String(clientSessionId))) {
      sendGatewayEmpty(res, 404);
      return;
    }

    let bodyBuf = null;
    if (method === "POST") {
      try {
        bodyBuf = await readBoundedBody(req);
      } catch (err) {
        if (err instanceof BodyTooLargeError) {
          sendGatewayEmpty(res, 413);
          return;
        }
        sendGatewayEmpty(res, 400);
        return;
      }
    }

    const handshake = isHandshakeBody(method, bodyBuf);
    const sendSignInRequired = () => {
      route.signInRequired = true;
      if (!handshake) {
        const { provider, sessionId } = splitSessionKey(record.sessionKey);
        this.emit("sign_in_required", {
          sessionId,
          provider,
          serverName,
        });
      }
      sendGatewayJson(res, 401, {
        error: "mcp_sign_in_required",
        server: serverName,
        message: `Sign in to ${serverName} in AgyRemote Settings -> MCP Servers, then try again.`,
      });
    };

    const isStillAuthorized = () => {
      const cur = this._resolveActiveCredential(bearer);
      if (!cur || cur !== record) return null;
      return this._resolveLiveUpstream(record, route);
    };

    const forwardedHeaders = {};
    for (const [k, v] of Object.entries(req.headers || {})) {
      if (v !== undefined && isForwardedRequestHeader(k)) {
        forwardedHeaders[k.toLowerCase()] = Array.isArray(v) ? v.join(", ") : String(v);
      }
    }
    if (clientSessionId !== undefined) {
      forwardedHeaders[SESSION_HEADER] = String(clientSessionId);
    }

    let clientClosed = false;
    let resFinished = false;
    const ac = new AbortController();
    record.abortControllers.add(ac);
    route.activeControllers.add(ac);

    const onFinish = () => {
      resFinished = true;
    };
    const onClientAbort = () => {
      if (!resFinished) {
        clientClosed = true;
        ac.abort();
      }
    };
    res.once("finish", onFinish);
    res.once("close", onClientAbort);
    req.once("aborted", onClientAbort);

    const cleanupController = () => {
      record.abortControllers.delete(ac);
      route.activeControllers.delete(ac);
      res.off("finish", onFinish);
      res.off("close", onClientAbort);
      req.off("aborted", onClientAbort);
    };

    const sendUpstream = async (token, currentServer) => {
      const configuredHeaders = {};
      for (const h of currentServer.transport.headers || []) {
        if (!h?.name) continue;
        if (h.name.toLowerCase() === "authorization") continue;
        configuredHeaders[h.name] = h.value;
      }
      const headers = {
        ...configuredHeaders,
        ...forwardedHeaders,
        authorization: `Bearer ${token}`,
      };
      if (bodyBuf !== null && !headers["content-type"]) {
        headers["content-type"] = "application/json";
      }
      return this.fetchFn(route.upstreamUrl, {
        method,
        headers,
        ...(bodyBuf !== null ? { body: bodyBuf } : {}),
        redirect: "manual",
        signal: ac.signal,
      });
    };

    try {
      const token = await this.mcpOAuth.getAccessToken(serverName);
      if (ac.signal.aborted || clientClosed) {
        sendGatewayEmpty(res, 404);
        return;
      }
      liveServer = isStillAuthorized();
      if (!liveServer) {
        sendGatewayEmpty(res, 404);
        return;
      }
      if (!token) {
        sendSignInRequired();
        return;
      }

      let upRes = await sendUpstream(token, liveServer);
      if (upRes.status === 401) {
        await upRes.body?.cancel?.().catch(() => {});
        const nextToken = await this.mcpOAuth.getAccessToken(serverName, {
          forceRefresh: true,
          refusedToken: token,
        });
        if (ac.signal.aborted || clientClosed) {
          sendGatewayEmpty(res, 404);
          return;
        }
        liveServer = isStillAuthorized();
        if (!liveServer) {
          sendGatewayEmpty(res, 404);
          return;
        }
        if (!nextToken || nextToken === token) {
          sendSignInRequired();
          return;
        }
        upRes = await sendUpstream(nextToken, liveServer);
        if (upRes.status === 401) {
          await upRes.body?.cancel?.().catch(() => {});
          sendSignInRequired();
          return;
        }
      }

      if (upRes.status >= 300 && upRes.status < 400) {
        await upRes.body?.cancel?.().catch(() => {});
        sendGatewayJson(res, 502, {
          error: "mcp_upstream_redirect",
          message: `${serverName} answered with a redirect.`,
        });
        return;
      }

      const issuedSid = upRes.headers?.get?.(SESSION_HEADER);
      if (issuedSid && upRes.status < 300) {
        route.upstreamSessionIds.add(issuedSid);
      }
      if (upRes.status < 300) {
        route.signInRequired = false;
      }
      if (method === "DELETE" && clientSessionId !== undefined && upRes.status < 300) {
        route.upstreamSessionIds.delete(String(clientSessionId));
      }

      const outHeaders = {
        "cache-control": "no-store, no-transform",
      };
      if (upRes.headers && typeof upRes.headers.forEach === "function") {
        upRes.headers.forEach((value, name) => {
          if (isForwardedResponseHeader(name)) {
            outHeaders[name.toLowerCase()] = value;
          }
        });
      }

      if (res.headersSent || res.writableEnded) {
        await upRes.body?.cancel?.().catch(() => {});
        return;
      }
      res.writeHead(upRes.status, outHeaders);
      if (typeof res.flushHeaders === "function") {
        res.flushHeaders();
      }

      if (!upRes.body) {
        res.end();
        return;
      }

      const reader = upRes.body.getReader();
      try {
        while (true) {
          if (ac.signal.aborted || res.writableEnded || res.destroyed) {
            await reader.cancel().catch(() => {});
            break;
          }
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.byteLength > 0 && !res.writableEnded && !res.destroyed) {
            const ok = res.write(value);
            if (!ok) {
              await new Promise((resolve) => {
                const doneDrain = () => {
                  res.off("drain", doneDrain);
                  res.off("close", doneDrain);
                  resolve();
                };
                res.once("drain", doneDrain);
                res.once("close", doneDrain);
              });
            }
          }
        }
      } finally {
        reader.releaseLock?.();
      }

      if (!res.writableEnded && !res.destroyed) {
        res.end();
      }
    } catch {
      if (ac.signal.aborted || clientClosed) {
        if (!res.headersSent && !res.writableEnded) {
          sendGatewayEmpty(res, 404);
        } else if (!res.writableEnded && !res.destroyed) {
          res.end();
        }
        return;
      }
      if (!res.headersSent && !res.writableEnded) {
        sendGatewayJson(res, 502, {
          error: "mcp_upstream_unreachable",
          message: `The MCP server "${serverName}" couldn't be reached.`,
        });
      } else if (!res.writableEnded && !res.destroyed) {
        res.end();
      }
    } finally {
      cleanupController();
    }
  }
}
