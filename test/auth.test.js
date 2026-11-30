import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import EventEmitter from "node:events";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import {
  AuthStore,
  COOKIE_NAME,
  LoginRateLimiter,
  NATIVE_SESSION_TTL_SECONDS,
  SESSION_TTL_SECONDS,
  extractBearerToken,
  formatDeviceLabel,
  isOriginAllowed,
  parseCookies,
} from "../lib/auth.js";
import { createAppServer } from "../server.js";

function withTempDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-auth-test-"));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("AuthStore bootstrap password, session lifecycle, revocation, and scrypt rotation", () => {
  withTempDir((dir) => {
    const auth = new AuthStore({ configDir: dir, envPassword: "" });
    assert.equal(auth.usingDefaultPassword(), true);
    assert.equal(auth.verifyPassword("admin"), true);
    assert.equal(auth.verifyPassword("wrong"), false);

    // Create two sessions
    const s1 = auth.createSession({ ip: "127.0.0.1", userAgent: "Chrome/131 Linux" });
    const s2 = auth.createSession({ ip: "100.64.0.2", userAgent: "Firefox/132 iPhone" });
    assert.ok(s1.token.includes("."));
    assert.equal(auth.listSessions(s1.sid).length, 2);

    // Tampered token rejected
    const badReq = { headers: { cookie: `${COOKIE_NAME}=${s1.token.slice(0, -1)}x` } };
    assert.equal(auth.verifyRequest(badReq).authenticated, false);

    // Valid token accepted
    const goodReq1 = { headers: { cookie: `${COOKIE_NAME}=${s1.token}` }, socket: { remoteAddress: "127.0.0.1" } };
    const goodReq2 = { headers: { cookie: `${COOKIE_NAME}=${s2.token}` }, socket: { remoteAddress: "100.64.0.2" } };
    assert.equal(auth.verifyRequest(goodReq1).authenticated, true);
    assert.equal(auth.verifyRequest(goodReq2).authenticated, true);

    // Rotate password keeping s1: old pw fails with 403 (not 401 session-expired), new scrypt pw works, s2 invalidated, s1 refreshed
    assert.throws(
      () => auth.rotatePassword("bad", "new-secret-99", s1.sid),
      (err) => err?.statusCode === 403 && /Current password is incorrect/.test(err.message),
    );
    const rot = auth.rotatePassword("admin", "new-secret-99", s1.sid);
    assert.equal(rot.ok, true);
    assert.equal(auth.usingDefaultPassword(), false);
    assert.equal(auth.verifyPassword("admin"), false);
    assert.equal(auth.verifyPassword("new-secret-99"), true);
    assert.equal(auth.verifyRequest(goodReq1).authenticated, false); // old secret invalidated
    assert.equal(auth.verifyRequest(goodReq2).authenticated, false);

    const refreshedReq = {
      headers: { cookie: `${COOKIE_NAME}=${rot.refreshed.token}` },
      socket: { remoteAddress: "127.0.0.1" },
    };
    assert.equal(auth.verifyRequest(refreshedReq).authenticated, true);

    // Explicit revoke invalidates refreshed cookie
    assert.equal(auth.revokeSession(s1.sid), true);
    assert.equal(auth.verifyRequest(refreshedReq).authenticated, false);

    // Persistence across reload
    const authReloaded = new AuthStore({ configDir: dir, envPassword: "" });
    assert.equal(authReloaded.usingDefaultPassword(), false);
    assert.equal(authReloaded.verifyPassword("new-secret-99"), true);
  });
});

test("LoginRateLimiter blocks after threshold and Origin CSRF check enforces same-host", () => {
  const rl = new LoginRateLimiter({ maxFailures: 3, windowMs: 10_000 });
  const now = 1_000_000;
  assert.equal(rl.check("1.2.3.4", now).allowed, true);
  rl.recordFailure("1.2.3.4", now);
  rl.recordFailure("1.2.3.4", now + 100);
  rl.recordFailure("1.2.3.4", now + 200);
  const blocked = rl.check("1.2.3.4", now + 300);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSeconds >= 9);
  rl.reset("1.2.3.4");
  assert.equal(rl.check("1.2.3.4", now + 300).allowed, true);

  assert.equal(isOriginAllowed({ headers: { host: "127.0.0.1:5003" } }), true);
  assert.equal(isOriginAllowed({ headers: { host: "127.0.0.1:5003", origin: "http://127.0.0.1:5003" } }), true);
  assert.equal(isOriginAllowed({ headers: { host: "127.0.0.1:5003", origin: "http://evil.example" } }), false);
  assert.deepEqual(parseCookies("a=1; agyremote_session=tok.1.sig"), {
    a: "1",
    agyremote_session: "tok.1.sig",
  });
});

test("AuthStore Bearer token sessions, 30-day TTL, refreshSession, and native device labels", () => {
  withTempDir((dir) => {
    const auth = new AuthStore({ configDir: dir, envPassword: "secret" });
    const t0 = 1_700_000_000_000;

    assert.equal(formatDeviceLabel("AgyRemote-Android/1.0 (Android 15)"), "AgyRemote App · Android");
    assert.equal(formatDeviceLabel("AgyRemote-Desktop/1.0 (Linux)"), "AgyRemote Desktop · Linux");
    assert.equal(extractBearerToken({ headers: { authorization: "Bearer abc.123.def" } }), "abc.123.def");
    assert.equal(extractBearerToken({ headers: { authorization: "Basic dXNlcjpwYXNz" } }), null);

    const nativeSess = auth.createSession(
      {
        ip: "100.64.0.9",
        userAgent: "AgyRemote-Android/1.0 (Android 15)",
        deviceName: "Pixel 9 Pro",
        authType: "bearer",
      },
      t0,
    );
    assert.equal(nativeSess.authType, "bearer");
    assert.equal(nativeSess.expSeconds, Math.floor(t0 / 1000) + NATIVE_SESSION_TTL_SECONDS);

    const cookieSess = auth.createSession({ ip: "127.0.0.1", userAgent: "Chrome/131 Linux" }, t0);
    assert.equal(cookieSess.expSeconds, Math.floor(t0 / 1000) + SESSION_TTL_SECONDS);

    // Bearer header verifies cleanly
    const bearerReq = {
      headers: { authorization: `Bearer ${nativeSess.token}` },
      socket: { remoteAddress: "100.64.0.9" },
    };
    const vBearer = auth.verifyRequest(bearerReq, t0 + 1000);
    assert.equal(vBearer.authenticated, true);
    assert.equal(vBearer.authMethod, "bearer");
    assert.equal(vBearer.sid, nativeSess.sid);

    // Invalid Bearer header must NOT fall back to cookie
    const badBearerWithGoodCookie = {
      headers: {
        authorization: "Bearer invalid.token.here",
        cookie: `${COOKIE_NAME}=${cookieSess.token}`,
      },
      socket: { remoteAddress: "127.0.0.1" },
    };
    assert.equal(auth.verifyRequest(badBearerWithGoodCookie, t0 + 1000).authenticated, false);

    // Session list surfaces deviceName and authType
    const listed = auth.listSessions(nativeSess.sid, t0 + 1000);
    const nativeEntry = listed.find((s) => s.sid === nativeSess.sid);
    assert.equal(nativeEntry.device, "Pixel 9 Pro");
    assert.equal(nativeEntry.authType, "bearer");

    // Refresh extends 30-day TTL from current timestamp
    const t1 = t0 + 5 * 24 * 60 * 60 * 1000;
    const refreshed = auth.refreshSession(nativeSess.sid, {}, t1);
    assert.ok(refreshed);
    assert.equal(refreshed.expSeconds, Math.floor(t1 / 1000) + NATIVE_SESSION_TTL_SECONDS);
    assert.equal(
      auth.verifyRequest({ headers: { authorization: `Bearer ${refreshed.token}` } }, t1 + 1000).authenticated,
      true,
    );
  });
});

test("createAppServer supports Bearer login, refresh, password rotation, and /ws/acp Bearer upgrade", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-srv-bearer-"));
  let app = null;
  try {
    const auth = new AuthStore({ configDir: dir, envPassword: "secret" });
    const fakeAcp = new EventEmitter();
    fakeAcp.getStatus = () => ({ connected: true, version: "1.0.0", name: "Mock ACP" });
    fakeAcp.listSessions = async () => [];
    fakeAcp.getSessionPage = () => null;
    fakeAcp.getLoadedSession = () => null;
    fakeAcp.syncTranscriptFromDiskPage = () => false;
    fakeAcp.chatModelStore = { resolve: () => ({ kind: "single", model: "gemini-4-neon", effort: "high", userMode: "default" }) };
    fakeAcp.shutdown = async () => {};

    const fakeWatcher = new EventEmitter();
    fakeWatcher.subscribe = () => {};
    fakeWatcher.unsubscribe = () => {};
    fakeWatcher.closeAll = () => {};

    app = createAppServer({
      host: "127.0.0.1",
      port: 0,
      configDir: dir,
      auth,
      acpBridge: fakeAcp,
      transcriptWatcher: fakeWatcher,
      terminalManager: { shutdownAll() {} },
    });
    await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
    const addr = app.server.address();
    const base = `http://127.0.0.1:${addr.port}`;

    // 1. Standard web login sets cookie and omits raw token
    const webLogin = await fetch(`${base}/api/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: "secret" }),
    });
    assert.equal(webLogin.status, 200);
    const webJson = await webLogin.json();
    assert.equal(webJson.ok, true);
    assert.equal(webJson.token, undefined);
    assert.ok((webLogin.headers.get("set-cookie") || "").includes(`${COOKIE_NAME}=`));

    // 2. Native login returns 30-day Bearer token and sets no cookie
    const nativeLogin = await fetch(`${base}/api/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": "AgyRemote-Android/0.1 (Android 15)" },
      body: JSON.stringify({ password: "secret", returnToken: true, deviceName: "My Pixel" }),
    });
    assert.equal(nativeLogin.status, 200);
    assert.equal(nativeLogin.headers.get("set-cookie"), null);
    const nativeJson = await nativeLogin.json();
    assert.equal(nativeJson.ok, true);
    assert.equal(nativeJson.authType, "bearer");
    assert.ok(typeof nativeJson.token === "string" && nativeJson.token.split(".").length === 3);

    // 3. Authenticated GET /api/auth/sessions with Bearer token
    const sessRes = await fetch(`${base}/api/auth/sessions`, {
      headers: { Authorization: `Bearer ${nativeJson.token}` },
    });
    assert.equal(sessRes.status, 200);
    const sessData = await sessRes.json();
    const me = sessData.sessions.find((s) => s.current);
    assert.equal(me.device, "My Pixel");
    assert.equal(me.authType, "bearer");

    // 4. POST /api/auth/refresh returns refreshed Bearer token
    const refRes = await fetch(`${base}/api/auth/refresh`, {
      method: "POST",
      headers: { Authorization: `Bearer ${nativeJson.token}` },
    });
    assert.equal(refRes.status, 200);
    const refJson = await refRes.json();
    assert.equal(refJson.ok, true);
    assert.ok(typeof refJson.token === "string" && refJson.expiresAt >= nativeJson.expiresAt);

    // 5. WebSocket /ws/acp upgrade succeeds with Authorization: Bearer
    const wsOk = await new Promise((resolve, reject) => {
      const key = crypto.randomBytes(16).toString("base64");
      const req = http.request({
        host: "127.0.0.1",
        port: addr.port,
        path: "/ws/acp",
        headers: {
          Connection: "Upgrade",
          Upgrade: "websocket",
          "Sec-WebSocket-Version": "13",
          "Sec-WebSocket-Key": key,
          Authorization: `Bearer ${refJson.token}`,
        },
      });
      req.on("upgrade", (_res, socket) => {
        socket.destroy();
        resolve(true);
      });
      req.on("response", (res) => {
        res.resume();
        resolve(false);
      });
      req.on("error", reject);
      req.end();
    });
    assert.equal(wsOk, true);

    // 6. Password rotation returns a fresh Bearer token for the active native client
    const rotRes = await fetch(`${base}/api/auth/password`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${refJson.token}`,
      },
      body: JSON.stringify({ currentPassword: "secret", newPassword: "new-password-42" }),
    });
    assert.equal(rotRes.status, 200);
    const rotJson = await rotRes.json();
    assert.equal(rotJson.ok, true);
    assert.ok(typeof rotJson.token === "string" && rotJson.token !== refJson.token);
    const afterRot = await fetch(`${base}/api/auth/sessions`, {
      headers: { Authorization: `Bearer ${rotJson.token}` },
    });
    assert.equal(afterRot.status, 200);
  } finally {
    if (app) await app.shutdown();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
