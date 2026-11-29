import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  AuthStore,
  COOKIE_NAME,
  LoginRateLimiter,
  isOriginAllowed,
  parseCookies,
} from "../lib/auth.js";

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
