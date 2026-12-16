import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { AuthStore } from "../lib/auth.js";
import { saveConfig } from "../lib/config.js";
import { McpStore } from "../lib/mcp_store.js";
import { McpOAuthManager, validateOAuthUrl } from "../lib/mcp_oauth.js";
import { McpGateway } from "../lib/mcp_gateway.js";
import { runStdioBridge } from "../lib/mcp_stdio_bridge.js";
import { createAppServer } from "../server.js";

function makeTempDir(prefix = "agyremote-mcp-oauth-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return Buffer.concat(chunks).toString("utf8");
}

function startHttpServer(handler) {
  return new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      Promise.resolve(handler(req, res)).catch((err) => {
        if (!res.headersSent) res.writeHead(500);
        res.end(err?.message || "err");
      });
    });
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      resolve({
        server: srv,
        baseUrl: `http://127.0.0.1:${addr.port}`,
        close: () =>
          new Promise((resClose) => {
            srv.closeAllConnections?.();
            srv.close(() => resClose());
          }),
      });
    });
  });
}

test("validateOAuthUrl enforces HTTPS and loopback-only HTTP while blocking SSRF targets", () => {
  assert.equal(validateOAuthUrl("https://mcp.example.com/oauth"), "https://mcp.example.com/oauth");
  assert.equal(validateOAuthUrl("http://127.0.0.1:4100/cb"), "http://127.0.0.1:4100/cb");
  assert.equal(validateOAuthUrl("http://localhost:5003/cb"), "http://localhost:5003/cb");
  assert.equal(validateOAuthUrl("http://[::1]:5003/cb"), "http://[::1]:5003/cb");

  for (const bad of [
    "",
    "not-a-url",
    "http://example.com/oauth",
    "file:///etc/passwd",
    "javascript:alert(1)",
    "https://user:pass@mcp.example.com/oauth",
    "https://169.254.169.254/latest/meta-data",
    "https://[fe80::1]/oauth",
    "https://[::ffff:169.254.169.254]/oauth",
    "https://0.0.0.0/oauth",
    "https://[::]/oauth",
  ]) {
    assert.throws(() => validateOAuthUrl(bad), (err) => err?.statusCode === 400, `Expected 400 for ${bad}`);
  }
});

test("McpOAuthManager completes discovery (PRM WWW-Authenticate & well-known), DCR, PKCE S256, coalesced/rotated refresh, and terminal errors", async () => {
  const tmpDir = makeTempDir();
  const seenChallenges = new Map();
  let tokenPostCount = 0;
  let dcrPostCount = 0;
  let issuedSeq = 0;
  let nextRefreshMode = "rotate"; // "rotate" | "invalid_grant"
  let mcpBaseUrl = "";
  let asBaseUrl = "";

  const asSrv = await startHttpServer(async (req, res) => {
    const u = new URL(req.url, asBaseUrl);
    if (req.method === "GET" && u.pathname === "/.well-known/oauth-authorization-server/tenant") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          issuer: `${asBaseUrl}/tenant`,
          authorization_endpoint: `${asBaseUrl}/authorize`,
          token_endpoint: `${asBaseUrl}/token`,
          registration_endpoint: `${asBaseUrl}/register`,
          scopes_supported: ["read", "write"],
        }),
      );
      return;
    }
    if (req.method === "POST" && u.pathname === "/register") {
      dcrPostCount += 1;
      const body = JSON.parse(await readBody(req));
      res.writeHead(201, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          client_id: `dcr-client-${dcrPostCount}`,
          redirect_uris: body.redirect_uris,
        }),
      );
      return;
    }
    if (req.method === "POST" && u.pathname === "/token") {
      tokenPostCount += 1;
      const params = new URLSearchParams(await readBody(req));
      const grantType = params.get("grant_type");
      if (grantType === "authorization_code") {
        const expectedHash = seenChallenges.get(params.get("code"));
        const actualHash = crypto
          .createHash("sha256")
          .update(params.get("code_verifier") || "", "utf8")
          .digest("base64url");
        assert.equal(actualHash, expectedHash);
        assert.equal(params.get("resource"), `${mcpBaseUrl}/mcp`);
        issuedSeq += 1;
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            access_token: `access-${issuedSeq}`,
            refresh_token: `refresh-${issuedSeq}`,
            expires_in: 3600,
            scope: "read",
          }),
        );
        return;
      }
      if (grantType === "refresh_token") {
        if (nextRefreshMode === "invalid_grant") {
          res.writeHead(400, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: "invalid_grant" }));
          return;
        }
        issuedSeq += 1;
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            access_token: `access-${issuedSeq}`,
            refresh_token: `refresh-${issuedSeq}`,
            expires_in: 3600,
          }),
        );
        return;
      }
    }
    res.writeHead(404);
    res.end();
  });
  asBaseUrl = asSrv.baseUrl;

  let prmViaHeader = true;
  const mcpSrv = await startHttpServer(async (req, res) => {
    const u = new URL(req.url, mcpBaseUrl);
    if (req.method === "GET" && u.pathname === "/mcp") {
      if (prmViaHeader) {
        res.writeHead(401, {
          "www-authenticate": `Bearer resource_metadata="${mcpBaseUrl}/custom-prm.json"`,
        });
      } else {
        res.writeHead(200, { "content-type": "application/json" });
      }
      res.end();
      return;
    }
    if (req.method === "GET" && (u.pathname === "/custom-prm.json" || u.pathname === "/.well-known/oauth-protected-resource/mcp")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          resource: `${mcpBaseUrl}/mcp`,
          authorization_servers: [`${asBaseUrl}/tenant`],
          scopes_supported: ["mcp:tools"],
        }),
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });
  mcpBaseUrl = mcpSrv.baseUrl;

  try {
    let fakeNow = 1_700_000_000_000;
    const tokenChangedEvents = [];
    const store = new McpStore({ configDir: path.join(tmpDir, "cfg"), homeDir: tmpDir });
    store.saveServer("demo", {
      enabled: true,
      transport: { type: "http", url: `${mcpBaseUrl}/mcp`, headers: [], oauth: { enabled: true } },
    });

    const oauth = new McpOAuthManager({
      mcpStore: store,
      nowFn: () => fakeNow,
      onTokenChanged: (srv) => tokenChangedEvents.push(srv),
    });

    // PRM discovery via WWW-Authenticate header, then well-known fallback when forced
    const d1 = await oauth.discover(`${mcpBaseUrl}/mcp`);
    assert.equal(d1.issuer, `${asBaseUrl}/tenant`);
    assert.deepEqual(d1.scopesSupported, ["mcp:tools"]);

    prmViaHeader = false;
    const d2 = await oauth.discover(`${mcpBaseUrl}/mcp`, { force: true });
    assert.equal(d2.tokenEndpoint, `${asBaseUrl}/token`);

    // Start + Complete PKCE flow triggers 1 DCR call and persists tokens in mcp_secrets.json
    const start1 = await oauth.startSignIn({
      serverName: "demo",
      redirectUri: "http://127.0.0.1:5003/mcp/oauth/callback",
    });
    const authUrl = new URL(start1.authorizationUrl);
    assert.equal(authUrl.searchParams.get("code_challenge_method"), "S256");
    assert.equal(authUrl.searchParams.get("scope"), "mcp:tools");
    assert.equal(oauth.hasPendingState(start1.state), true);

    seenChallenges.set("code-1", authUrl.searchParams.get("code_challenge"));
    const done1 = await oauth.completeSignIn({
      serverName: "demo",
      code: "code-1",
      state: start1.state,
    });
    assert.equal(done1.ok, true);
    assert.equal(oauth.hasPendingState(start1.state), false);
    assert.equal(dcrPostCount, 1);
    assert.equal(await oauth.getAccessToken("demo"), "access-1");

    // Starting again reuses cached DCR client without another /register POST
    const start2 = await oauth.startSignIn({
      serverName: "demo",
      redirectUri: "http://127.0.0.1:5003/mcp/oauth/callback",
    });
    assert.equal(new URL(start2.authorizationUrl).searchParams.get("client_id"), "dcr-client-1");
    assert.equal(dcrPostCount, 1);
    oauth.signOut("demo");
    assert.equal(oauth.hasPendingState(start2.state), false);
    assert.equal(oauth.holdsToken("demo"), false);

    // Custom clientId bypasses DCR completely
    store.saveServer("demo", {
      enabled: true,
      transport: {
        type: "http",
        url: `${mcpBaseUrl}/mcp`,
        headers: [],
        oauth: {
          enabled: true,
          clientId: "custom-cid",
          clientSecret: { value: "custom-csec", sensitive: true },
        },
      },
    });
    const start3 = await oauth.startSignIn({
      serverName: "demo",
      redirectUri: "http://127.0.0.1:5003/mcp/oauth/callback",
    });
    const auth3 = new URL(start3.authorizationUrl);
    assert.equal(auth3.searchParams.get("client_id"), "custom-cid");
    assert.equal(dcrPostCount, 1);

    seenChallenges.set("code-2", auth3.searchParams.get("code_challenge"));
    await oauth.completeSignIn({ code: "code-2", state: start3.state });
    const countBeforeRefresh = tokenPostCount;

    // Advance near expiry: two concurrent getAccessToken() calls coalesce into 1 refresh POST
    fakeNow += 3590 * 1000;
    const [r1, r2] = await Promise.all([
      oauth.getAccessToken("demo"),
      oauth.getAccessToken("demo"),
    ]);
    assert.equal(r1, r2);
    assert.equal(tokenPostCount, countBeforeRefresh + 1);
    const rotatedToken = r1;

    // Sequential second 401 with old refusedToken after rotation returns new token with ZERO extra POST
    const postCountAfterCoalesced = tokenPostCount;
    const afterRotate = await oauth.getAccessToken("demo", {
      forceRefresh: true,
      refusedToken: "access-2",
    });
    assert.equal(afterRotate, rotatedToken);
    assert.equal(tokenPostCount, postCountAfterCoalesced);

    // Terminal invalid_grant clears stored token and notifies listener
    nextRefreshMode = "invalid_grant";
    const changedBeforeInvalid = tokenChangedEvents.length;
    const afterInvalid = await oauth.getAccessToken("demo", {
      forceRefresh: true,
      refusedToken: rotatedToken,
    });
    assert.equal(afterInvalid, null);
    assert.equal(oauth.holdsToken("demo"), false);
    assert.ok(tokenChangedEvents.length > changedBeforeInvalid);
  } finally {
    await Promise.all([mcpSrv.close(), asSrv.close()]);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("McpGateway enforces Origin/auth/idle/404/3xx checks, streams SSE verbatim, aborts on revocation/policy, and emits sign_in_required selectively", async () => {
  const tmpDir = makeTempDir();
  let upstreamMode = "ok"; // "ok" | "redirect" | "401" | "sse"
  let openUpstreamSseRes = null;
  let upstreamBaseUrl = "";

  const upstreamSrv = await startHttpServer(async (req, res) => {
    const auth = req.headers.authorization || "";
    if (upstreamMode === "redirect") {
      res.writeHead(302, { location: "http://127.0.0.1:9999/evil" });
      res.end();
      return;
    }
    if (upstreamMode === "401") {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "unauthorized" }));
      return;
    }
    if (upstreamMode === "sse" && req.method === "GET") {
      res.writeHead(200, {
        "content-type": "text/event-stream",
        "mcp-session-id": "up-sid-1",
      });
      res.write('data: {"jsonrpc":"2.0","method":"ping"}\n\n');
      openUpstreamSseRes = res;
      req.on("close", () => {
        if (!res.writableEnded) res.end();
      });
      return;
    }
    if (req.method === "DELETE") {
      res.writeHead(200, { "mcp-session-id": req.headers["mcp-session-id"] || "" });
      res.end();
      return;
    }
    const body = await readBody(req);
    res.writeHead(200, {
      "content-type": "application/json",
      "mcp-session-id": req.headers["mcp-session-id"] || "up-sid-1",
    });
    res.end(
      JSON.stringify({
        ok: true,
        auth,
        customHeader: req.headers["x-custom"] || "",
        echo: JSON.parse(body || "{}"),
      }),
    );
  });
  upstreamBaseUrl = upstreamSrv.baseUrl;

  let gwSrv = null;
  try {
    let fakeNow = 1_700_000_000_000;
    const store = new McpStore({ configDir: path.join(tmpDir, "cfg"), homeDir: tmpDir });
    store.saveServer("demo", {
      enabled: true,
      transport: {
        type: "http",
        url: `${upstreamBaseUrl}/mcp`,
        headers: [{ name: "X-Custom", value: "from-cfg", sensitive: false }],
        oauth: { enabled: true },
      },
    });
    store.setOAuthToken("demo", {
      serverUrl: `${upstreamBaseUrl}/mcp`,
      accessToken: "upstream-tok-1",
    });

    const oauth = new McpOAuthManager({ mcpStore: store, nowFn: () => fakeNow });
    const signInEvents = [];
    const gw = new McpGateway({
      mcpStore: store,
      mcpOAuth: oauth,
      getLoopbackBaseUrl: () => gwSrv.baseUrl,
      livenessWindowMs: 5000,
      nowFn: () => fakeNow,
    });
    gw.on("sign_in_required", (evt) => signInEvents.push(evt));

    gwSrv = await startHttpServer((req, res) => gw.handleHttpRequest(req, res, new URL(req.url, gwSrv.baseUrl)));

    const prep = gw.prepareSessionServers({
      sessionKey: "agy:sess-1",
      providerId: "agy",
      supportsHttp: true,
    });
    assert.equal(prep.mcpServers.length, 1);
    const ep = prep.mcpServers[0].url;
    const gwBearer = prep.mcpServers[0].headers[0].value;
    assert.equal(ep, `${gwSrv.baseUrl}/mcp/up/demo`);

    // 1. Origin header blocked with 403
    const originRes = await fetch(ep, {
      method: "POST",
      headers: { origin: "https://evil.example", authorization: gwBearer },
      body: "{}",
    });
    assert.equal(originRes.status, 403);

    // 2. Invalid bearer returns 401
    const badAuthRes = await fetch(ep, {
      method: "POST",
      headers: { authorization: "Bearer wrong" },
      body: "{}",
    });
    assert.equal(badAuthRes.status, 401);
    assert.match(badAuthRes.headers.get("www-authenticate") || "", /invalid_token/);

    // 3. Unrecognized mcp-session-id returns 404 before issuing upstream session
    const badSidRes = await fetch(ep, {
      method: "POST",
      headers: { authorization: gwBearer, "mcp-session-id": "unknown-sid" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
    });
    assert.equal(badSidRes.status, 404);

    // 4. Initialize relays JSON, injects upstream Bearer + configured headers, tracks mcp-session-id
    const initRes = await fetch(ep, {
      method: "POST",
      headers: { authorization: gwBearer, "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
    });
    assert.equal(initRes.status, 200);
    assert.equal(initRes.headers.get("mcp-session-id"), "up-sid-1");
    const initJson = await initRes.json();
    assert.equal(initJson.auth, "Bearer upstream-tok-1");
    assert.equal(initJson.customHeader, "from-cfg");

    // 5. Upstream 3xx redirect rejected with 502
    upstreamMode = "redirect";
    const redirRes = await fetch(ep, {
      method: "POST",
      headers: { authorization: gwBearer, "mcp-session-id": "up-sid-1", "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
    });
    assert.equal(redirRes.status, 502);

    // 6. Upstream 401 on initialize/GET does NOT emit sign_in_required; tool call DOES emit sign_in_required
    upstreamMode = "401";
    const unauthInit = await fetch(ep, {
      method: "POST",
      headers: { authorization: gwBearer, "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "initialize" }),
    });
    assert.equal(unauthInit.status, 401);
    assert.equal(signInEvents.length, 0);

    // Restore token without refresh so second unauth check hits tools/call cleanly
    store.setOAuthToken("demo", { serverUrl: `${upstreamBaseUrl}/mcp`, accessToken: "upstream-tok-2" });
    const unauthTool = await fetch(ep, {
      method: "POST",
      headers: { authorization: gwBearer, "mcp-session-id": "up-sid-1", "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 4, method: "tools/call" }),
    });
    assert.equal(unauthTool.status, 401);
    assert.equal(signInEvents.length, 1);
    assert.deepEqual(signInEvents[0], { sessionId: "sess-1", provider: "agy", serverName: "demo" });
    assert.equal(gw.getSignInRequiredMap().demo, true);

    // 7. Re-sign-in + SSE stream relays chunk verbatim and aborts on policyChanged()
    store.setOAuthToken("demo", { serverUrl: `${upstreamBaseUrl}/mcp`, accessToken: "upstream-tok-3" });
    upstreamMode = "sse";
    const sseRes = await fetch(ep, {
      method: "GET",
      headers: { authorization: gwBearer, accept: "text/event-stream" },
    });
    assert.equal(sseRes.status, 200);
    const reader = sseRes.body.getReader();
    const firstChunk = await reader.read();
    const firstText = Buffer.from(firstChunk.value).toString("utf8");
    assert.match(firstText, /"method":"ping"/);

    gw.policyChanged();
    const afterAbort = await reader.read().catch(() => ({ done: true }));
    assert.equal(afterAbort.done, true);
    openUpstreamSseRes?.end?.();

    // 8. DELETE removes tracked mcp-session-id
    upstreamMode = "ok";
    const delRes = await fetch(ep, {
      method: "DELETE",
      headers: { authorization: gwBearer, "mcp-session-id": "up-sid-1" },
    });
    assert.equal(delRes.status, 200);
    const staleAfterDel = await fetch(ep, {
      method: "POST",
      headers: { authorization: gwBearer, "mcp-session-id": "up-sid-1" },
      body: "{}",
    });
    assert.equal(staleAfterDel.status, 404);

    // 9. URL change causes 404 on old route
    store.saveServer("demo", {
      enabled: true,
      transport: { type: "http", url: `${upstreamBaseUrl}/mcp-v2`, headers: [] },
    });
    const changedRes = await fetch(ep, {
      method: "POST",
      headers: { authorization: gwBearer },
      body: "{}",
    });
    assert.equal(changedRes.status, 404);

    // 10. Restore URL & check idle expiration after livenessWindowMs + revokeSession
    store.saveServer("demo", {
      enabled: true,
      transport: { type: "http", url: `${upstreamBaseUrl}/mcp`, headers: [] },
    });
    store.setOAuthToken("demo", { serverUrl: `${upstreamBaseUrl}/mcp`, accessToken: "upstream-tok-4" });
    const prep2 = gw.prepareSessionServers({
      sessionKey: "agy:sess-2",
      providerId: "agy",
      supportsHttp: true,
    });
    const gwBearer2 = prep2.mcpServers[0].headers[0].value;
    fakeNow += 6000;
    const expiredRes = await fetch(ep, {
      method: "POST",
      headers: { authorization: gwBearer2 },
      body: "{}",
    });
    assert.equal(expiredRes.status, 401);

    const prep3 = gw.prepareSessionServers({
      sessionKey: "agy:sess-3",
      providerId: "agy",
      supportsHttp: true,
    });
    gw.revokeSession("agy:sess-3");
    const revokedRes = await fetch(ep, {
      method: "POST",
      headers: { authorization: prep3.mcpServers[0].headers[0].value },
      body: "{}",
    });
    assert.equal(revokedRes.status, 401);
  } finally {
    await Promise.all([upstreamSrv.close(), gwSrv?.close?.()]);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("runStdioBridge round-trips JSON and SSE responses, forwards protocol/session headers, and sends DELETE on stdin close", async () => {
  const seenRequests = [];
  let baseUrl = "";
  const srv = await startHttpServer(async (req, res) => {
    const body = await readBody(req);
    seenRequests.push({
      method: req.method,
      auth: req.headers.authorization,
      sid: req.headers["mcp-session-id"] || null,
      proto: req.headers["mcp-protocol-version"] || null,
      body: body ? JSON.parse(body) : null,
    });
    if (req.method === "DELETE") {
      res.writeHead(204);
      res.end();
      return;
    }
    const parsed = JSON.parse(body);
    if (parsed.method === "initialize") {
      res.writeHead(200, {
        "content-type": "application/json",
        "mcp-session-id": "bridge-sid-99",
      });
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: parsed.id,
          result: { protocolVersion: "2025-06-18" },
        }),
      );
      return;
    }
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write(`data: ${JSON.stringify({ jsonrpc: "2.0", id: parsed.id, result: { ok: "sse" } })}\n\n`);
    res.end();
  });
  baseUrl = srv.baseUrl;

  try {
    const input = new PassThrough();
    const output = new PassThrough();
    let outText = "";
    output.on("data", (d) => {
      outText += d.toString("utf8");
    });

    const donePromise = runStdioBridge({
      endpoint: `${baseUrl}/mcp/up/demo`,
      headers: { Authorization: "Bearer bridge-tok" },
      input,
      output,
    });

    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" })}\n`);
    // Wait briefly so initialize returns mcp-session-id + protocolVersion before second message
    await new Promise((r) => setTimeout(r, 40));
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" })}\n`);
    await new Promise((r) => setTimeout(r, 40));
    input.end();

    await donePromise;

    const lines = outText
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    assert.equal(lines.length, 2);
    assert.equal(lines[0].result.protocolVersion, "2025-06-18");
    assert.equal(lines[1].result.ok, "sse");

    assert.equal(seenRequests.length, 3);
    assert.equal(seenRequests[0].method, "POST");
    assert.equal(seenRequests[0].auth, "Bearer bridge-tok");
    assert.equal(seenRequests[1].sid, "bridge-sid-99");
    assert.equal(seenRequests[1].proto, "2025-06-18");
    assert.equal(seenRequests[2].method, "DELETE");
    assert.equal(seenRequests[2].sid, "bridge-sid-99");
  } finally {
    await srv.close();
  }
});

test("HTTP API handles Import native takeover (disableNative), PATCH /api/mcp/native/:name, DELETE, and --lock-machine-config", async () => {
  const tmpDir = makeTempDir("agyremote-mcp-http-");
  let unlockedApp = null;
  let lockedApp = null;
  try {
    const geminiConfig = path.join(tmpDir, ".gemini", "config");
    const cfgDir = path.join(tmpDir, ".config", "agyremote");
    fs.mkdirSync(geminiConfig, { recursive: true });
    fs.mkdirSync(cfgDir, { recursive: true });
    const agyCfgPath = path.join(geminiConfig, "mcp_config.json");
    fs.writeFileSync(
      agyCfgPath,
      JSON.stringify(
        {
          mcpServers: {
            kicad: { command: "node", args: ["kicad.js"] },
            broken: { command: "node", args: ["broken.js"] },
          },
        },
        null,
        2,
      ),
    );
    saveConfig({ agyBin: process.execPath }, { configDir: cfgDir, geminiRoot: path.join(tmpDir, ".gemini", "antigravity-cli") });

    const execCalls = [];
    const mockExec = async (_cmd, args) => {
      execCalls.push(args);
      if (args[2] === "broken") {
        const err = new Error("exit 1");
        err.stderr = "mock cli failure";
        throw err;
      }
      const raw = JSON.parse(fs.readFileSync(agyCfgPath, "utf8"));
      raw.mcpServers[args[2]].disabled = args[1] === "disable";
      fs.writeFileSync(agyCfgPath, JSON.stringify(raw, null, 2));
      return { stdout: "", stderr: "" };
    };

    const noopUpdater = {
      start() {},
      stop() {},
      getStatus: () => ({ status: "idle" }),
      on() {},
      removeAllListeners() {},
    };
    const fakeAuth = new AuthStore({ configDir: cfgDir, envPassword: "pw" });

    unlockedApp = createAppServer({
      host: "127.0.0.1",
      port: 0,
      configDir: cfgDir,
      homeDir: tmpDir,
      geminiRoot: path.join(tmpDir, ".gemini", "antigravity-cli"),
      statuslinePaths: [],
      auth: fakeAuth,
      enableOpenCodeInTest: false,
      agyCliUpdater: noopUpdater,
      terminalManager: { shutdownAll() {} },
      mcpExecFileFn: mockExec,
    });
    await new Promise((resolve) => unlockedApp.server.listen(0, "127.0.0.1", resolve));
    const baseUrl = `http://127.0.0.1:${unlockedApp.server.address().port}`;
    const loginRes = await fetch(`${baseUrl}/api/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: "pw", returnToken: true }),
    });
    assert.equal(loginRes.status, 200);
    const { token } = await loginRes.json();
    assert.ok(token);
    const hdrs = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

    // 1. POST /api/mcp/servers/kicad with disableNative succeeds and disables native entry
    const impRes = await fetch(`${baseUrl}/api/mcp/servers/kicad`, {
      method: "POST",
      headers: hdrs,
      body: JSON.stringify({
        enabled: true,
        transport: { type: "stdio", command: "node", args: ["kicad.js"] },
        disableNative: { provider: "agy", name: "kicad" },
      }),
    });
    assert.equal(impRes.status, 201);
    const impJson = await impRes.json();
    assert.equal(impJson.nativeAction?.ok, true);
    assert.equal(impJson.nativeAction?.name, "kicad");
    assert.equal(impJson.state?.servers?.kicad?.nativeShadow?.enabled, false);
    assert.equal(impJson.discovered?.find((d) => d.name === "kicad")?.disabled, true);
    assert.deepEqual(execCalls.at(-1), ["mcp", "disable", "kicad"]);

    // 2. POST with failing native disable still saves server (201) and reports nativeAction.ok === false
    const failImpRes = await fetch(`${baseUrl}/api/mcp/servers/broken`, {
      method: "POST",
      headers: hdrs,
      body: JSON.stringify({
        enabled: true,
        transport: { type: "stdio", command: "node", args: ["broken.js"] },
        disableNative: { provider: "agy", name: "broken" },
      }),
    });
    assert.equal(failImpRes.status, 201);
    const failImpJson = await failImpRes.json();
    assert.equal(failImpJson.nativeAction?.ok, false);
    assert.match(failImpJson.nativeAction?.error || "", /mock cli failure/);
    assert.equal(failImpJson.state?.servers?.broken?.nativeShadow?.enabled, true);

    // 3. PATCH /api/mcp/native/kicad re-enables and disables cleanly, and rejects non-agy provider
    const badProv = await fetch(`${baseUrl}/api/mcp/native/kicad`, {
      method: "PATCH",
      headers: hdrs,
      body: JSON.stringify({ provider: "opencode", enabled: false }),
    });
    assert.equal(badProv.status, 400);

    const enRes = await fetch(`${baseUrl}/api/mcp/native/kicad`, {
      method: "PATCH",
      headers: hdrs,
      body: JSON.stringify({ provider: "agy", enabled: true }),
    });
    assert.equal(enRes.status, 200);
    const enJson = await enRes.json();
    assert.equal(enJson.native?.enabled, true);
    assert.equal(enJson.state?.servers?.kicad?.nativeShadow?.enabled, true);

    const disRes = await fetch(`${baseUrl}/api/mcp/native/kicad`, {
      method: "PATCH",
      headers: hdrs,
      body: JSON.stringify({ provider: "agy", enabled: false }),
    });
    assert.equal(disRes.status, 200);
    const disJson = await disRes.json();
    assert.equal(disJson.state?.servers?.kicad?.nativeShadow?.enabled, false);

    // 4. DELETE returns updated state and discovered
    const delRes = await fetch(`${baseUrl}/api/mcp/servers/broken`, {
      method: "DELETE",
      headers: hdrs,
    });
    assert.equal(delRes.status, 200);
    const delJson = await delRes.json();
    assert.equal(Boolean(delJson.state?.servers?.broken), false);
    assert.ok(Array.isArray(delJson.discovered));

    // 5. --lock-machine-config blocks PATCH /api/mcp/native/:name with 403
    lockedApp = createAppServer({
      host: "127.0.0.1",
      port: 0,
      configDir: cfgDir,
      homeDir: tmpDir,
      geminiRoot: path.join(tmpDir, ".gemini", "antigravity-cli"),
      statuslinePaths: [],
      auth: fakeAuth,
      lockMachineConfig: true,
      enableOpenCodeInTest: false,
      agyCliUpdater: noopUpdater,
      terminalManager: { shutdownAll() {} },
      mcpExecFileFn: mockExec,
    });
    await new Promise((resolve) => lockedApp.server.listen(0, "127.0.0.1", resolve));
    const lockedUrl = `http://127.0.0.1:${lockedApp.server.address().port}`;
    const lockedPatch = await fetch(`${lockedUrl}/api/mcp/native/kicad`, {
      method: "PATCH",
      headers: hdrs,
      body: JSON.stringify({ provider: "agy", enabled: true }),
    });
    assert.equal(lockedPatch.status, 403);
  } finally {
    await lockedApp?.shutdown?.();
    await unlockedApp?.shutdown?.();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
