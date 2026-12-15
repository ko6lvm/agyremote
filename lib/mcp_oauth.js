import crypto from "node:crypto";

const DISCOVERY_TTL_MS = 5 * 60 * 1000;
const FLOW_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_FLOWS = 32;
const HTTP_TIMEOUT_MS = 15_000;
const TOKEN_SKEW_MS = 60_000;

const TERMINAL_OAUTH_ERRORS = new Set([
  "invalid_grant",
  "invalid_client",
  "unauthorized_client",
]);

const KNOWN_OAUTH_ERRORS = new Set([
  "invalid_request",
  "invalid_client",
  "invalid_grant",
  "unauthorized_client",
  "unsupported_grant_type",
  "invalid_scope",
  "access_denied",
  "server_error",
  "temporarily_unavailable",
]);

function makeOAuthError(message, statusCode = 400, extra = {}) {
  const err = new Error(message);
  err.statusCode = statusCode;
  Object.assign(err, extra);
  return err;
}

function isLoopbackHost(rawHost) {
  const host = String(rawHost || "")
    .replace(/^\[|\]$/g, "")
    .toLowerCase();
  return host === "127.0.0.1" || host === "localhost" || host === "::1";
}

function isForbiddenHost(rawHost) {
  const host = String(rawHost || "")
    .replace(/^\[|\]$/g, "")
    .toLowerCase();
  if (!host) return true;
  if (host === "0.0.0.0" || host === "::") return true;
  if (host.startsWith("169.254.")) return true;
  if (/^::ffff:(?:169\.254\.|a9fe:|0\.0\.0\.0$|0:0$)/i.test(host)) return true;
  if (host.startsWith("fe80:") || host.startsWith("fe80")) {
    if (/^fe[89ab][0-9a-f]:/i.test(host)) return true;
  }
  return false;
}

/**
 * Validate an OAuth resource, metadata, or endpoint URL against SSRF rules:
 * allows `https:` (excluding link-local/unspecified) and `http:` only for loopback.
 */
export function validateOAuthUrl(rawUrl, { allowLoopbackHttp = true } = {}) {
  const text = typeof rawUrl === "string" ? rawUrl.trim() : "";
  if (!text) {
    throw makeOAuthError("OAuth URL is required", 400);
  }
  let parsed;
  try {
    parsed = new URL(text);
  } catch {
    throw makeOAuthError("Invalid OAuth URL", 400);
  }
  if (parsed.username || parsed.password) {
    throw makeOAuthError("OAuth URL must not contain embedded credentials", 400);
  }
  if (isForbiddenHost(parsed.hostname)) {
    throw makeOAuthError("OAuth URL points to a disallowed link-local or unspecified address", 400);
  }
  if (parsed.protocol === "https:") {
    return parsed.toString();
  }
  if (parsed.protocol === "http:") {
    if (allowLoopbackHttp && isLoopbackHost(parsed.hostname)) {
      return parsed.toString();
    }
    throw makeOAuthError("OAuth URL must use https:// (http:// is allowed only for loopback)", 400);
  }
  throw makeOAuthError(`Unsupported OAuth URL scheme: ${parsed.protocol}`, 400);
}

function parseResourceMetadataHeader(headerVal) {
  if (typeof headerVal !== "string" || !headerVal) return null;
  const m = /\bresource_metadata="([^"]+)"/i.exec(headerVal);
  return m ? m[1] : null;
}

function sanitizeOAuthErrorCode(raw) {
  const s = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return KNOWN_OAUTH_ERRORS.has(s) ? s : "";
}

function toBase64Url(buf) {
  return Buffer.from(buf).toString("base64url");
}

function pkceChallengeS256(verifier) {
  return crypto.createHash("sha256").update(verifier, "utf8").digest("base64url");
}

export class McpOAuthManager {
  constructor({
    mcpStore,
    fetchFn = fetch,
    nowFn = () => Date.now(),
    onTokenChanged = null,
    allowLoopbackHttp = true,
  } = {}) {
    if (!mcpStore) throw new Error("McpOAuthManager requires mcpStore");
    this.mcpStore = mcpStore;
    this.fetchFn = fetchFn;
    this.nowFn = nowFn;
    this.onTokenChanged = onTokenChanged;
    this.allowLoopbackHttp = allowLoopbackHttp;
    this._discoveryCache = new Map();
    this._pendingFlows = new Map();
    this._refreshPromises = new Map();
  }

  _prunePendingFlows() {
    const now = this.nowFn();
    for (const [state, flow] of this._pendingFlows.entries()) {
      if (now - flow.createdAt > FLOW_TTL_MS) {
        this._pendingFlows.delete(state);
      }
    }
    while (this._pendingFlows.size >= MAX_PENDING_FLOWS) {
      const oldestKey = this._pendingFlows.keys().next().value;
      if (oldestKey === undefined) break;
      this._pendingFlows.delete(oldestKey);
    }
  }

  _clearPendingFlowsForServer(serverName) {
    for (const [state, flow] of this._pendingFlows.entries()) {
      if (flow.serverName === serverName) {
        this._pendingFlows.delete(state);
      }
    }
  }

  async _fetchJson(url, init = {}) {
    validateOAuthUrl(url, { allowLoopbackHttp: this.allowLoopbackHttp });
    const signal = AbortSignal.timeout(HTTP_TIMEOUT_MS);
    const res = await this.fetchFn(url, {
      ...init,
      redirect: "manual",
      signal,
    });
    const text = await res.text().catch(() => "");
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { res, json };
  }

  async discover(serverUrl, { force = false } = {}) {
    const cleanServerUrl = validateOAuthUrl(serverUrl, {
      allowLoopbackHttp: this.allowLoopbackHttp,
    });
    const now = this.nowFn();
    if (!force) {
      const cached = this._discoveryCache.get(cleanServerUrl);
      if (cached && now - cached.at < DISCOVERY_TTL_MS) {
        return cached.value;
      }
    }

    const parsedServer = new URL(cleanServerUrl);
    const origin = parsedServer.origin;
    const serverPath = parsedServer.pathname === "/" ? "" : parsedServer.pathname.replace(/\/+$/, "");

    // Step 1: RFC 9728 Protected Resource Metadata
    const prmCandidates = [];
    try {
      const probeRes = await this.fetchFn(cleanServerUrl, {
        method: "GET",
        headers: { accept: "application/json, text/event-stream" },
        redirect: "manual",
        signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
      });
      await probeRes.body?.cancel?.().catch(() => {});
      if (probeRes.status === 401) {
        const metaUrl = parseResourceMetadataHeader(probeRes.headers?.get?.("www-authenticate"));
        if (metaUrl) {
          try {
            prmCandidates.push(new URL(metaUrl, cleanServerUrl).toString());
          } catch {
            // Ignore malformed resource_metadata URI
          }
        }
      }
    } catch {
      // Fall through to well-known PRM URLs
    }

    if (serverPath) {
      prmCandidates.push(`${origin}/.well-known/oauth-protected-resource${serverPath}`);
    }
    prmCandidates.push(`${origin}/.well-known/oauth-protected-resource`);

    let prm = null;
    for (const candidate of prmCandidates) {
      try {
        const { res, json } = await this._fetchJson(candidate, {
          method: "GET",
          headers: { accept: "application/json" },
        });
        if (res.ok && json && typeof json === "object" && !Array.isArray(json)) {
          prm = json;
          break;
        }
      } catch {
        // Try next PRM candidate
      }
    }

    let issuer = origin;
    if (Array.isArray(prm?.authorization_servers) && typeof prm.authorization_servers[0] === "string") {
      issuer = validateOAuthUrl(prm.authorization_servers[0], {
        allowLoopbackHttp: this.allowLoopbackHttp,
      });
    }
    const scopesSupported = Array.isArray(prm?.scopes_supported)
      ? prm.scopes_supported.map((s) => String(s || "").trim()).filter(Boolean)
      : [];

    // Step 2: RFC 8414 / OIDC Authorization Server Metadata
    const asCandidates = [];
    const addAsCandidatesFor = (baseStr) => {
      const u = new URL(baseStr);
      const p = u.pathname === "/" ? "" : u.pathname.replace(/\/+$/, "");
      if (p) {
        asCandidates.push(`${u.origin}/.well-known/oauth-authorization-server${p}`);
        asCandidates.push(`${u.origin}/.well-known/openid-configuration${p}`);
        asCandidates.push(`${u.origin}${p}/.well-known/openid-configuration`);
      } else {
        asCandidates.push(`${u.origin}/.well-known/oauth-authorization-server`);
        asCandidates.push(`${u.origin}/.well-known/openid-configuration`);
      }
    };
    addAsCandidatesFor(issuer);
    if (new URL(issuer).origin !== origin) {
      addAsCandidatesFor(origin);
    }

    let asMeta = null;
    const triedAs = new Set();
    for (const candidate of asCandidates) {
      if (triedAs.has(candidate)) continue;
      triedAs.add(candidate);
      try {
        const { res, json } = await this._fetchJson(candidate, {
          method: "GET",
          headers: { accept: "application/json" },
        });
        if (
          res.ok &&
          json &&
          typeof json === "object" &&
          typeof json.authorization_endpoint === "string" &&
          typeof json.token_endpoint === "string"
        ) {
          asMeta = json;
          break;
        }
      } catch {
        // Try next AS metadata candidate
      }
    }

    if (!asMeta) {
      throw makeOAuthError("MCP server did not advertise OAuth 2.1 authorization metadata", 400);
    }

    const authorizationEndpoint = validateOAuthUrl(asMeta.authorization_endpoint, {
      allowLoopbackHttp: this.allowLoopbackHttp,
    });
    const tokenEndpoint = validateOAuthUrl(asMeta.token_endpoint, {
      allowLoopbackHttp: this.allowLoopbackHttp,
    });
    const registrationEndpoint =
      typeof asMeta.registration_endpoint === "string" && asMeta.registration_endpoint.trim()
        ? validateOAuthUrl(asMeta.registration_endpoint, {
            allowLoopbackHttp: this.allowLoopbackHttp,
          })
        : null;
    const resolvedIssuer =
      typeof asMeta.issuer === "string" && asMeta.issuer.trim()
        ? validateOAuthUrl(asMeta.issuer, { allowLoopbackHttp: this.allowLoopbackHttp })
        : issuer;
    const metaScopes = Array.isArray(asMeta.scopes_supported)
      ? asMeta.scopes_supported.map((s) => String(s || "").trim()).filter(Boolean)
      : [];

    const result = {
      serverUrl: cleanServerUrl,
      issuer: resolvedIssuer,
      authorizationEndpoint,
      tokenEndpoint,
      registrationEndpoint,
      scopesSupported: scopesSupported.length > 0 ? scopesSupported : metaScopes,
    };
    this._discoveryCache.set(cleanServerUrl, { at: now, value: result });
    return result;
  }

  _resolveConfiguredServer(serverName) {
    const resolved = this.mcpStore.getResolvedServer(serverName);
    if (!resolved) {
      throw makeOAuthError(`Unknown MCP server: ${serverName}`, 404);
    }
    if (resolved.omitted || !resolved.server) {
      const missing = resolved.omitted?.missingVars?.join(", ") || "environment variable";
      throw makeOAuthError(`Server "${serverName}" has unset environment variable (${missing})`, 400);
    }
    if (resolved.server.transport?.type !== "http") {
      throw makeOAuthError(`Server "${serverName}" is not an HTTP MCP server`, 400);
    }
    return resolved.server;
  }

  async _resolveOAuthClient(server, discovery, redirectUri) {
    const cfgOAuth = server.transport.oauth || {};
    if (cfgOAuth.clientId) {
      return {
        clientId: cfgOAuth.clientId,
        clientSecret: cfgOAuth.clientSecret?.value || "",
      };
    }

    const cacheKey = `${server.name}:${discovery.issuer}:${redirectUri}`;
    const cached = this.mcpStore.getOAuthClient(cacheKey);
    if (cached && cached.serverUrl === discovery.serverUrl && cached.clientId) {
      return {
        clientId: cached.clientId,
        clientSecret: cached.clientSecret || "",
      };
    }

    if (!discovery.registrationEndpoint) {
      throw makeOAuthError(
        `Server "${server.name}" does not support dynamic client registration; enter an OAuth Client ID in settings`,
        400,
      );
    }

    const { res, json } = await this._fetchJson(discovery.registrationEndpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({
        client_name: "AgyRemote",
        redirect_uris: [redirectUri],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
      }),
    });

    if (!res.ok || !json || typeof json.client_id !== "string" || !json.client_id.trim()) {
      throw makeOAuthError(`Dynamic OAuth client registration failed (HTTP ${res.status})`, 502);
    }

    const clientObj = {
      serverName: server.name,
      serverUrl: discovery.serverUrl,
      issuer: discovery.issuer,
      registrationEndpoint: discovery.registrationEndpoint,
      redirectUri,
      clientId: json.client_id.trim(),
      ...(typeof json.client_secret === "string" && json.client_secret
        ? { clientSecret: json.client_secret }
        : {}),
      createdAt: new Date(this.nowFn()).toISOString(),
    };
    this.mcpStore.setOAuthClient(cacheKey, clientObj);
    return {
      clientId: clientObj.clientId,
      clientSecret: clientObj.clientSecret || "",
    };
  }

  async startSignIn({ serverName, redirectUri } = {}) {
    const server = this._resolveConfiguredServer(serverName);
    const effectiveRedirect = String(server.transport.oauth?.redirectUri || redirectUri || "").trim();
    if (!effectiveRedirect) {
      throw makeOAuthError("OAuth redirect URI is required", 400);
    }
    validateOAuthUrl(effectiveRedirect, { allowLoopbackHttp: this.allowLoopbackHttp });

    const discovery = await this.discover(server.transport.url);
    const client = await this._resolveOAuthClient(server, discovery, effectiveRedirect);

    this._prunePendingFlows();
    const codeVerifier = toBase64Url(crypto.randomBytes(32));
    const codeChallenge = pkceChallengeS256(codeVerifier);
    const state = toBase64Url(crypto.randomBytes(24));

    const configuredScopes = Array.isArray(server.transport.oauth?.scopes)
      ? server.transport.oauth.scopes
      : [];
    const scopes = configuredScopes.length > 0 ? configuredScopes : discovery.scopesSupported;

    this._pendingFlows.set(state, {
      serverName: server.name,
      serverUrl: discovery.serverUrl,
      issuer: discovery.issuer,
      tokenEndpoint: discovery.tokenEndpoint,
      clientId: client.clientId,
      clientSecret: client.clientSecret,
      redirectUri: effectiveRedirect,
      codeVerifier,
      scopes,
      createdAt: this.nowFn(),
    });

    const authUrl = new URL(discovery.authorizationEndpoint);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("client_id", client.clientId);
    authUrl.searchParams.set("redirect_uri", effectiveRedirect);
    authUrl.searchParams.set("code_challenge", codeChallenge);
    authUrl.searchParams.set("code_challenge_method", "S256");
    authUrl.searchParams.set("state", state);
    authUrl.searchParams.set("resource", discovery.serverUrl);
    if (scopes.length > 0) {
      authUrl.searchParams.set("scope", scopes.join(" "));
    }

    return {
      authorizationUrl: authUrl.toString(),
      state,
      redirectUri: effectiveRedirect,
      issuer: discovery.issuer,
    };
  }

  hasPendingState(state) {
    if (typeof state !== "string" || !state) return false;
    this._prunePendingFlows();
    return this._pendingFlows.has(state);
  }

  async completeSignIn({ serverName = null, callbackUrl = "", code = "", state = "" } = {}) {
    let resolvedCode = typeof code === "string" ? code.trim() : "";
    let resolvedState = typeof state === "string" ? state.trim() : "";
    let oauthError = "";

    if (typeof callbackUrl === "string" && callbackUrl.trim()) {
      const rawCb = callbackUrl.trim();
      let parsed;
      try {
        parsed = rawCb.startsWith("?")
          ? new URL(`http://127.0.0.1/callback${rawCb}`)
          : new URL(rawCb);
      } catch {
        throw makeOAuthError("Invalid OAuth callback URL", 400);
      }
      oauthError = sanitizeOAuthErrorCode(parsed.searchParams.get("error"));
      resolvedCode = parsed.searchParams.get("code")?.trim() || resolvedCode;
      resolvedState = parsed.searchParams.get("state")?.trim() || resolvedState;
    }

    this._prunePendingFlows();
    const flow = resolvedState ? this._pendingFlows.get(resolvedState) : null;
    if (flow) {
      this._pendingFlows.delete(resolvedState);
    }

    if (oauthError) {
      throw makeOAuthError(`OAuth authorization failed (${oauthError})`, 400);
    }
    if (!flow) {
      throw makeOAuthError("OAuth sign-in state is invalid or expired; start sign-in again", 400);
    }
    if (serverName && flow.serverName !== serverName) {
      throw makeOAuthError("OAuth sign-in state belongs to a different MCP server", 400);
    }
    if (!resolvedCode) {
      throw makeOAuthError("OAuth callback is missing authorization code", 400);
    }

    const bodyParams = new URLSearchParams({
      grant_type: "authorization_code",
      code: resolvedCode,
      redirect_uri: flow.redirectUri,
      client_id: flow.clientId,
      code_verifier: flow.codeVerifier,
      resource: flow.serverUrl,
    });
    if (flow.clientSecret) {
      bodyParams.set("client_secret", flow.clientSecret);
    }

    const { res, json } = await this._fetchJson(flow.tokenEndpoint, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        accept: "application/json",
      },
      body: bodyParams.toString(),
    });

    if (!res.ok || !json || typeof json.access_token !== "string" || !json.access_token) {
      const errCode = sanitizeOAuthErrorCode(json?.error);
      throw makeOAuthError(
        errCode ? `Token exchange failed (${errCode})` : `Token exchange failed (HTTP ${res.status})`,
        502,
      );
    }

    const expiresIn =
      typeof json.expires_in === "number" && Number.isFinite(json.expires_in) && json.expires_in > 0
        ? json.expires_in
        : null;
    const expiresAt = expiresIn ? this.nowFn() + expiresIn * 1000 : null;
    const tokenRecord = {
      serverUrl: flow.serverUrl,
      issuer: flow.issuer,
      tokenEndpoint: flow.tokenEndpoint,
      clientId: flow.clientId,
      ...(flow.clientSecret ? { clientSecret: flow.clientSecret } : {}),
      accessToken: json.access_token,
      ...(typeof json.refresh_token === "string" && json.refresh_token
        ? { refreshToken: json.refresh_token }
        : {}),
      ...(expiresAt !== null ? { expiresAt } : {}),
      ...(typeof json.scope === "string" && json.scope ? { scope: json.scope } : {}),
      updatedAt: new Date(this.nowFn()).toISOString(),
    };
    this.mcpStore.setOAuthToken(flow.serverName, tokenRecord);
    if (typeof this.onTokenChanged === "function") {
      this.onTokenChanged(flow.serverName);
    }

    return {
      ok: true,
      serverName: flow.serverName,
      expiresAt,
      hasRefreshToken: Boolean(tokenRecord.refreshToken),
    };
  }

  holdsToken(serverName, serverUrl = null) {
    const tok = this.mcpStore.getOAuthToken(serverName);
    if (!tok || !tok.accessToken) return false;
    if (serverUrl && tok.serverUrl !== serverUrl) return false;
    if (!tok.refreshToken && tok.expiresAt && tok.expiresAt <= this.nowFn()) {
      return false;
    }
    return true;
  }

  async _refreshToken(serverName, token) {
    if (!token?.refreshToken || !token?.tokenEndpoint || !token?.clientId) {
      return null;
    }
    let clientSecret = token.clientSecret || "";
    try {
      const srv = this._resolveConfiguredServer(serverName);
      if (srv.transport.oauth?.clientSecret?.value) {
        clientSecret = srv.transport.oauth.clientSecret.value;
      }
    } catch {
      // Use stored clientSecret if any
    }

    const bodyParams = new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: token.refreshToken,
      client_id: token.clientId,
      resource: token.serverUrl,
    });
    if (clientSecret) {
      bodyParams.set("client_secret", clientSecret);
    }

    let res;
    let json;
    try {
      ({ res, json } = await this._fetchJson(token.tokenEndpoint, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          accept: "application/json",
        },
        body: bodyParams.toString(),
      }));
    } catch {
      return null;
    }

    if (res.status === 200 && json && typeof json.access_token === "string" && json.access_token) {
      const expiresIn =
        typeof json.expires_in === "number" && Number.isFinite(json.expires_in) && json.expires_in > 0
          ? json.expires_in
          : null;
      const expiresAt = expiresIn ? this.nowFn() + expiresIn * 1000 : null;
      const updated = {
        ...token,
        accessToken: json.access_token,
        ...(typeof json.refresh_token === "string" && json.refresh_token
          ? { refreshToken: json.refresh_token }
          : {}),
        ...(expiresAt !== null ? { expiresAt } : { expiresAt: undefined }),
        updatedAt: new Date(this.nowFn()).toISOString(),
      };
      if (updated.expiresAt === undefined) delete updated.expiresAt;
      this.mcpStore.setOAuthToken(serverName, updated);
      return updated.accessToken;
    }

    const errCode = sanitizeOAuthErrorCode(json?.error);
    if ((res.status === 400 || res.status === 401) && TERMINAL_OAUTH_ERRORS.has(errCode)) {
      this.mcpStore.deleteOAuthToken(serverName);
      if (typeof this.onTokenChanged === "function") {
        this.onTokenChanged(serverName);
      }
      return null;
    }
    return null;
  }

  async getAccessToken(serverName, { forceRefresh = false, refusedToken = "" } = {}) {
    let server;
    try {
      server = this._resolveConfiguredServer(serverName);
    } catch {
      return null;
    }
    const token = this.mcpStore.getOAuthToken(serverName);
    if (!token || !token.accessToken || token.serverUrl !== server.transport.url) {
      return null;
    }

    const now = this.nowFn();
    const freshEnough = !token.expiresAt || token.expiresAt - now > TOKEN_SKEW_MS;
    const tokenAlreadyRotated = Boolean(refusedToken) && token.accessToken !== refusedToken;
    if ((!forceRefresh || tokenAlreadyRotated) && token.accessToken !== refusedToken && freshEnough) {
      return token.accessToken;
    }

    if (!token.refreshToken) {
      if (token.accessToken === refusedToken || (token.expiresAt && token.expiresAt <= now)) {
        this.mcpStore.deleteOAuthToken(serverName);
        if (typeof this.onTokenChanged === "function") {
          this.onTokenChanged(serverName);
        }
      }
      return null;
    }

    let inflight = this._refreshPromises.get(serverName);
    if (!inflight) {
      inflight = this._refreshToken(serverName, token).finally(() => {
        if (this._refreshPromises.get(serverName) === inflight) {
          this._refreshPromises.delete(serverName);
        }
      });
      this._refreshPromises.set(serverName, inflight);
    }
    return await inflight;
  }

  async getStatus(serverName, { probe = false } = {}) {
    const server = this._resolveConfiguredServer(serverName);
    const tok = this.mcpStore.getOAuthToken(serverName);
    const now = this.nowFn();
    let status = "signed_out";
    if (tok && tok.accessToken && tok.serverUrl === server.transport.url) {
      const expired = Boolean(tok.expiresAt && tok.expiresAt <= now);
      if (!expired || tok.refreshToken) {
        status = "signed_in";
      } else {
        status = "expired";
      }
    }

    const out = {
      status,
      expiresAt: tok?.expiresAt ?? null,
      hasRefreshToken: Boolean(tok?.refreshToken),
      issuer: tok?.issuer || null,
    };

    if (probe) {
      try {
        const d = await this.discover(server.transport.url);
        out.discovery = {
          reachable: true,
          issuer: d.issuer,
          supportsDcr: Boolean(d.registrationEndpoint),
          scopesSupported: d.scopesSupported,
        };
      } catch (err) {
        out.discovery = {
          reachable: false,
          error: err?.message || "Discovery failed",
        };
      }
    }
    return out;
  }

  signOut(serverName) {
    this._clearPendingFlowsForServer(serverName);
    const resolved = this.mcpStore.getResolvedServer(serverName);
    if (resolved?.server?.transport?.type === "http") {
      this._discoveryCache.delete(resolved.server.transport.url);
    }
    const deleted = this.mcpStore.deleteOAuthToken(serverName);
    if (typeof this.onTokenChanged === "function") {
      this.onTokenChanged(serverName);
    }
    return deleted;
  }
}
