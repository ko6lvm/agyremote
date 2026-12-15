import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { AuthStore, COOKIE_NAME } from "../lib/auth.js";
import { ChatMetaStore } from "../lib/chat_meta.js";
import { StateStore } from "../lib/state_store.js";
import { WsClient } from "../lib/ws_client.js";
import { createAppServer } from "../server.js";

test("ChatMetaStore persists custom titles, archive flags, resets, prunes empty entries, and validates IDs", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-chatmeta-"));
  try {
    const store = new ChatMetaStore({ configDir: dir });
    assert.deepEqual(store.get("sess-1"), {
      customTitle: null,
      archived: false,
      archivedAt: null,
      updatedAt: null,
    });

    const renamed = store.update("sess-1", { title: "  Auth Refactor  " });
    assert.equal(renamed.customTitle, "Auth Refactor");
    assert.equal(renamed.archived, false);

    const archived = store.update("sess-1", { archived: true });
    assert.equal(archived.customTitle, "Auth Refactor");
    assert.equal(archived.archived, true);
    assert.ok(archived.archivedAt);

    // Reload from disk with 0o600 permissions preserved
    const metaPath = path.join(dir, "chat_meta.json");
    const mode = fs.statSync(metaPath).mode & 0o777;
    assert.equal(mode, 0o600);
    const store2 = new ChatMetaStore({ configDir: dir });
    assert.equal(store2.get("sess-1").customTitle, "Auth Refactor");
    assert.equal(store2.get("sess-1").archived, true);

    // Reset title with empty string and unarchive -> entry pruned from disk map
    store2.update("sess-1", { title: "   ", archived: false });
    const store3 = new ChatMetaStore({ configDir: dir });
    assert.deepEqual(store3.getAll(), {});

    // Rejects invalid session IDs
    assert.throws(() => store3.update("../bad", { title: "x" }), (err) => err.statusCode === 400);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("createAppServer merges chat_meta into /api/bootstrap and /api/sessions and serves PATCH /api/sessions/:id/meta", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-srv-meta-"));
  let app = null;
  try {
    const auth = new AuthStore({ configDir: dir, envPassword: "secret" });
    const { token } = auth.createSession({ ip: "127.0.0.1", userAgent: "node-test" });
    const chatMetaStore = new ChatMetaStore({ configDir: dir });

    const localTitles = new Map();
    const fakeAcp = new EventEmitter();
    fakeAcp.getStatus = () => ({ connected: true, version: "1.5.19", name: "Mock ACP" });
    fakeAcp.listSessions = async () => [
      { sessionId: "s-1", cwd: "/tmp/p1", title: "Original ACP Title", updatedAt: "2026-11-28T20:00:00Z" },
      { sessionId: "s-2", cwd: "/tmp/p2", title: "Second Chat", updatedAt: "2026-11-28T19:00:00Z" },
    ];
    fakeAcp.getSessionPage = () => null;
    fakeAcp.getLoadedSession = () => null;
    fakeAcp.syncTranscriptFromDiskPage = () => false;
    fakeAcp.setSessionLocalTitle = (sid, title) => {
      localTitles.set(sid, title);
      return true;
    };
    fakeAcp.chatModelStore = { resolve: () => ({ kind: "single", model: "gemini-4-neon", effort: "high", userMode: "default" }) };
    fakeAcp.shutdown = async () => {};

    const fakeWatcher = new EventEmitter();
    fakeWatcher.subscribe = () => {};
    fakeWatcher.unsubscribe = () => {};
    fakeWatcher.closeAll = () => {};

    const fakeTerminals = { shutdownAll() {} };

    app = createAppServer({
      host: "127.0.0.1",
      port: 0,
      configDir: dir,
      auth,
      chatMetaStore,
      acpBridge: fakeAcp,
      transcriptWatcher: fakeWatcher,
      terminalManager: fakeTerminals,
    });

    await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
    const { port } = app.server.address();
    const base = `http://127.0.0.1:${port}`;
    const headers = {
      "Content-Type": "application/json",
      Origin: base,
      Cookie: `${COOKIE_NAME}=${token}`,
    };

    // PATCH rename + archive
    const patchRes = await fetch(`${base}/api/sessions/s-1/meta`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ title: "Renamed Feature Thread", archived: true }),
    });
    assert.equal(patchRes.status, 200);
    const patchJson = await patchRes.json();
    assert.equal(patchJson.ok, true);
    assert.equal(patchJson.meta.customTitle, "Renamed Feature Thread");
    assert.equal(patchJson.meta.archived, true);
    assert.equal(localTitles.get("s-1"), "Renamed Feature Thread");

    // GET /api/sessions merges custom title & archived while preserving acpTitle
    const listRes = await fetch(`${base}/api/sessions`, { headers });
    assert.equal(listRes.status, 200);
    const listJson = await listRes.json();
    const s1 = listJson.sessions.find((s) => s.sessionId === "s-1");
    assert.equal(s1.title, "Renamed Feature Thread");
    assert.equal(s1.acpTitle, "Original ACP Title");
    assert.equal(s1.hasCustomTitle, true);
    assert.equal(s1.archived, true);

    // GET /api/bootstrap merges identically and includes live server version & boot metadata
    const pkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    const bootRes = await fetch(`${base}/api/bootstrap`, { headers });
    assert.equal(bootRes.status, 200);
    const bootJson = await bootRes.json();
    assert.equal(bootJson.version, pkg.version);
    assert.equal(bootJson.server?.version, pkg.version);
    assert.ok(typeof bootJson.server?.startedAt === "string" && !Number.isNaN(Date.parse(bootJson.server.startedAt)));
    assert.equal(typeof bootJson.server?.pid, "number");
    const bs1 = bootJson.sessions.find((s) => s.sessionId === "s-1");
    assert.equal(bs1.title, "Renamed Feature Thread");
    assert.equal(bs1.archived, true);

    // /ws/acp delivers initial server info on acp_status and session_event for background session s-2 even while subscribed to s-1
    let initAcpStatusMsg = null;
    const bgEvent = await new Promise((resolve, reject) => {
      const sock = net.connect(port, "127.0.0.1", () => {
        const key = crypto.randomBytes(16).toString("base64");
        sock.write(
          `GET /ws/acp?sessionId=s-1 HTTP/1.1\r\n` +
            `Host: 127.0.0.1:${port}\r\n` +
            `Origin: ${base}\r\n` +
            `Cookie: ${COOKIE_NAME}=${token}\r\n` +
            `Upgrade: websocket\r\nConnection: Upgrade\r\n` +
            `Sec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`,
        );
      });
      let upgraded = false;
      let rawBuf = Buffer.alloc(0);
      let emitted = false;
      sock.on("data", (chunk) => {
        rawBuf = Buffer.concat([rawBuf, chunk]);
        if (!upgraded) {
          const hdrEnd = rawBuf.indexOf("\r\n\r\n");
          if (hdrEnd === -1) return;
          rawBuf = rawBuf.subarray(hdrEnd + 4);
          upgraded = true;
        }
        while (rawBuf.length >= 2) {
          const opcode = rawBuf[0] & 0x0f;
          let len = rawBuf[1] & 0x7f;
          let pos = 2;
          if (len === 126) {
            if (rawBuf.length < 4) break;
            len = rawBuf.readUInt16BE(2);
            pos = 4;
          }
          if (rawBuf.length < pos + len) break;
          const payload = rawBuf.subarray(pos, pos + len);
          rawBuf = rawBuf.subarray(pos + len);
          if (opcode === 0x1) {
            const msg = JSON.parse(payload.toString("utf8"));
            if (msg.type === "acp_status" && !emitted) {
              initAcpStatusMsg = msg;
              emitted = true;
              fakeAcp.emit("session_event", {
                sessionId: "s-2",
                type: "turn_done",
                busy: false,
                stopReason: "end_turn",
              });
            } else if (msg.type === "turn_done" && msg.sessionId === "s-2") {
              sock.end();
              resolve(msg);
              return;
            }
          }
        }
      });
      sock.on("error", reject);
      setTimeout(() => reject(new Error("Timed out waiting for background s-2 turn_done")), 3000).unref();
    });
    assert.equal(initAcpStatusMsg?.server?.version, pkg.version);
    assert.ok(typeof initAcpStatusMsg?.server?.startedAt === "string" && !Number.isNaN(Date.parse(initAcpStatusMsg.server.startedAt)));
    assert.equal(bgEvent.sessionId, "s-2");
    assert.equal(bgEvent.type, "turn_done");
    assert.equal(bgEvent.busy, false);
  } finally {
    if (app) await app.shutdown();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("ChatMetaStore delegates to StateStore and persists projectId overrides and resets", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-chatmeta-sql-"));
  let stateStore = null;
  try {
    stateStore = new StateStore({ configDir: dir });
    const proj = stateStore.registerProject({
      nodeId: "local",
      name: "Target Project",
      workspacePaths: ["/tmp/target-proj"],
    }).project;

    const meta = new ChatMetaStore({ configDir: dir, stateStore });
    const moved = meta.update("sess-move", { title: "Moved Chat", projectId: proj.id });
    assert.equal(moved.customTitle, "Moved Chat");
    assert.equal(moved.projectOverrideId, proj.id);
    assert.equal(meta.get("sess-move").projectOverrideId, proj.id);

    // Clearing projectId keeps title while resetting project override
    const clearedProj = meta.update("sess-move", { projectId: null });
    assert.equal(clearedProj.customTitle, "Moved Chat");
    assert.equal(clearedProj.projectOverrideId, undefined);

    // Clearing title as well prunes the entry
    meta.update("sess-move", { title: "" });
    assert.deepEqual(meta.getAll(), {});
  } finally {
    stateStore?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("createAppServer enforces /ws/acp mode=notifications, session-scoped filtering, deltas=1 tailPatch/disk_update diffing, and gzip+ETag caching", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-bw-srv-"));
  const workDir = path.join(dir, "workspace");
  fs.mkdirSync(workDir, { recursive: true });
  fs.writeFileSync(path.join(workDir, "big.txt"), "hello-bandwidth-test\n".repeat(400), "utf8");

  let app = null;
  const clients = [];
  const waitFor = async (pred, timeoutMs = 4000) => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (pred()) return;
      await new Promise((r) => setTimeout(r, 15));
    }
    throw new Error("Timed out waiting for condition");
  };
  const httpRawGet = (urlStr, headers = {}) =>
    new Promise((resolve, reject) => {
      http
        .get(urlStr, { agent: false, headers }, (res) => {
          const chunks = [];
          res.on("data", (c) => chunks.push(c));
          res.on("end", () =>
            resolve({
              status: res.statusCode,
              headers: res.headers,
              body: Buffer.concat(chunks),
            }),
          );
        })
        .on("error", reject);
    });

  try {
    const auth = new AuthStore({ configDir: dir, envPassword: "secret" });
    const { token } = auth.createSession({ ip: "127.0.0.1", userAgent: "node-test" });

    const fakeAcp = new EventEmitter();
    fakeAcp.getStatus = () => ({ connected: true, version: "1.5.19", name: "Mock ACP" });
    fakeAcp.listSessions = async () => [
      { sessionId: "s-1", cwd: workDir, title: "Active Chat", updatedAt: "2026-12-10T10:00:00Z" },
      { sessionId: "s-other", cwd: workDir, title: "Other Chat", updatedAt: "2026-12-10T09:00:00Z" },
    ];
    fakeAcp.getSessionPage = () => null;
    fakeAcp.getLoadedSession = () => null;
    fakeAcp.syncTranscriptFromDiskPage = () => false;
    fakeAcp.setSessionLocalTitle = () => true;
    fakeAcp.chatModelStore = {
      resolve: () => ({ kind: "single", model: "gemini-4-neon", effort: "high", userMode: "default" }),
    };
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
    const { port } = app.server.address();
    const base = `http://127.0.0.1:${port}`;
    const cookieHdr = `${COOKIE_NAME}=${token}`;

    // 1. Static asset gzip + ETag + 304 Not Modified
    const cssRes = await httpRawGet(`${base}/styles.css`, {
      Cookie: cookieHdr,
      "Accept-Encoding": "gzip",
    });
    assert.equal(cssRes.status, 200);
    assert.equal(cssRes.headers["content-encoding"], "gzip");
    assert.equal(cssRes.headers["cache-control"], "no-cache");
    assert.ok(cssRes.headers.etag);
    assert.match(String(cssRes.headers.vary || ""), /Accept-Encoding/i);
    const inflatedCss = zlib.gunzipSync(cssRes.body).toString("utf8");
    assert.ok(inflatedCss.includes("--font-sans"));

    const css304 = await httpRawGet(`${base}/styles.css`, {
      Cookie: cookieHdr,
      "Accept-Encoding": "gzip",
      "If-None-Match": cssRes.headers.etag,
    });
    assert.equal(css304.status, 304);
    assert.equal(css304.body.length, 0);

    // 2. Large workspace JSON response compresses via gzip
    const fileRes = await httpRawGet(
      `${base}/api/workspace/file?cwd=${encodeURIComponent(workDir)}&path=big.txt`,
      {
        Cookie: cookieHdr,
        "Accept-Encoding": "gzip",
      },
    );
    assert.equal(fileRes.status, 200);
    assert.equal(fileRes.headers["content-encoding"], "gzip");
    const parsedFile = JSON.parse(zlib.gunzipSync(fileRes.body).toString("utf8"));
    assert.ok(parsedFile.content.includes("hello-bandwidth-test"));

    // 3. Connect 4 /ws/acp clients: notificationsOnly, unsubscribed, subscribed delta, subscribed legacy
    const openWs = (pathAndQs) => {
      const log = [];
      const ws = new WsClient(`ws://127.0.0.1:${port}${pathAndQs}`, {
        headers: { Cookie: cookieHdr, Origin: base },
        pingIntervalMs: 0,
        sleepCheckIntervalMs: 0,
      });
      ws.on("message", (raw, isBin) => {
        if (!isBin) log.push(JSON.parse(String(raw)));
      });
      ws.connect();
      clients.push(ws);
      return { ws, log };
    };

    const notif = openWs("/ws/acp?nodes=1&mode=notifications");
    const unsub = openWs("/ws/acp?sessionId=s-other&deltas=1");
    const delta = openWs("/ws/acp?sessionId=s-1&deltas=1");
    const legacy = openWs("/ws/acp?sessionId=s-1");

    await waitFor(
      () =>
        notif.log.some((e) => e.type === "acp_status") &&
        unsub.log.some((e) => e.type === "acp_status") &&
        delta.log.some((e) => e.type === "acp_status") &&
        legacy.log.some((e) => e.type === "acp_status"),
    );

    // Notifications client gets minimal handshake without providerCatalogs and ignores subscribe
    assert.equal(notif.log[0].mode, "notifications");
    assert.equal(notif.log[0].providerCatalogs, undefined);
    notif.ws.sendJson({ type: "subscribe", sessionId: "s-1" });
    await new Promise((r) => setTimeout(r, 30));

    // Emit user_message (busy: true), streaming thinking chunks, permission_request, and turn_done
    const largeTailMsg = {
      id: "msg-a1",
      role: "assistant",
      blocks: [{ type: "thinking", text: "Step 1. Step 2." }],
    };
    const thinkPatch1 = {
      op: "set_block",
      messageId: "msg-a1",
      blockIndex: 0,
      blockCount: 1,
      block: { type: "thinking", text: "Step 1. " },
    };
    const thinkPatch2 = {
      op: "append_text",
      messageId: "msg-a1",
      blockIndex: 0,
      blockCount: 1,
      blockType: "thinking",
      prevLen: 8,
      text: "Step 2.",
    };

    fakeAcp.emit("session_event", {
      sessionId: "s-1",
      type: "session_update",
      updateKind: "user_message",
      busy: true,
      tailMessage: { id: "msg-u1", role: "user", text: "Go" },
    });
    fakeAcp.emit("session_event", {
      sessionId: "s-1",
      type: "session_update",
      updateKind: "thinking",
      busy: true,
      tailMessage: { id: "msg-a1", role: "assistant", blocks: [{ type: "thinking", text: "Step 1. " }] },
      tailPatch: thinkPatch1,
    });
    fakeAcp.emit("session_event", {
      sessionId: "s-1",
      type: "session_update",
      updateKind: "thinking",
      busy: true,
      tailMessage: largeTailMsg,
      tailPatch: thinkPatch2,
    });
    fakeAcp.emit("session_event", {
      sessionId: "s-1",
      type: "permission_request",
      request: {
        requestId: "req-n1",
        sessionId: "s-1",
        title: "Run ls",
        options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }],
      },
    });
    fakeAcp.emit("session_event", {
      sessionId: "s-1",
      type: "turn_done",
      title: "Active Chat",
      busy: false,
      tailMessage: largeTailMsg,
      liveChecklist: { title: "Done", steps: [] },
    });

    // Also emit projects_updated which notifications client must ignore
    await fetch(`${base}/api/sessions/s-1/meta`, {
      method: "PATCH",
      headers: { Cookie: cookieHdr, Origin: base, "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Custom Chat Name" }),
    });

    await waitFor(
      () =>
        delta.log.some((e) => e.type === "turn_done") &&
        legacy.log.some((e) => e.type === "turn_done") &&
        unsub.log.some((e) => e.type === "turn_done") &&
        notif.log.some((e) => e.type === "turn_done"),
    );
    await new Promise((r) => setTimeout(r, 40));

    // Verify notificationsOnly client
    assert.equal(notif.log.some((e) => e.type === "session_update"), false);
    assert.equal(notif.log.some((e) => e.type === "session_meta_updated"), false);
    assert.equal(notif.log.some((e) => e.type === "permission_request" && e.request?.requestId === "req-n1"), true);
    const notifDone = notif.log.find((e) => e.type === "turn_done");
    assert.equal(notifDone.title, "Active Chat");
    assert.equal(notifDone.tailMessage, undefined);
    assert.equal(notifDone.liveChecklist, undefined);

    // Verify unsubscribed UI client received stripped user_message + turn_done and ZERO thinking updates
    assert.equal(unsub.log.some((e) => e.updateKind === "thinking"), false);
    const unsubUser = unsub.log.find((e) => e.updateKind === "user_message");
    assert.ok(unsubUser);
    assert.equal(unsubUser.tailMessage, undefined);
    const unsubDone = unsub.log.find((e) => e.type === "turn_done");
    assert.equal(unsubDone.tailMessage, undefined);
    assert.equal(unsubDone.liveChecklist, undefined);

    // Verify subscribed delta client got tailPatch (no tailMessage) during thinking, and full tailMessage on turn_done
    const deltaThinks = delta.log.filter((e) => e.updateKind === "thinking");
    assert.equal(deltaThinks.length, 2);
    assert.deepEqual(deltaThinks[0].tailPatch, thinkPatch1);
    assert.equal(deltaThinks[0].tailMessage, undefined);
    assert.deepEqual(deltaThinks[1].tailPatch, thinkPatch2);
    assert.equal(deltaThinks[1].tailMessage, undefined);
    const deltaDone = delta.log.find((e) => e.type === "turn_done");
    assert.deepEqual(deltaDone.tailMessage, largeTailMsg);
    assert.equal(deltaDone.tailPatch, undefined);

    // Verify subscribed legacy client got full tailMessage (no tailPatch) during thinking
    const legacyThinks = legacy.log.filter((e) => e.updateKind === "thinking");
    assert.equal(legacyThinks.length, 2);
    assert.equal(legacyThinks[0].tailPatch, undefined);
    assert.ok(legacyThinks[0].tailMessage);

    // 4. Verify disk_update diffing for ?deltas=1 vs legacy
    const m1 = { id: "turn-0-m-0", role: "user", text: "Hi" };
    const m2v1 = { id: "turn-0-m-1", role: "assistant", blocks: [{ type: "prose", markdown: "v1" }] };
    const m2v2 = { id: "turn-0-m-1", role: "assistant", blocks: [{ type: "prose", markdown: "v2" }] };

    fakeWatcher.emit("disk_update", {
      sessionId: "s-1",
      page: { sessionId: "s-1", title: "Active Chat", messages: [m1, m2v1] },
    });
    await waitFor(
      () =>
        delta.log.filter((e) => e.type === "disk_update").length === 1 &&
        legacy.log.filter((e) => e.type === "disk_update").length === 1,
    );
    assert.equal(delta.log.find((e) => e.type === "disk_update").page.messages.length, 2);

    fakeWatcher.emit("disk_update", {
      sessionId: "s-1",
      page: { sessionId: "s-1", title: "Active Chat", messages: [m1, m2v2] },
    });
    await waitFor(
      () =>
        delta.log.filter((e) => e.type === "disk_update").length === 2 &&
        legacy.log.filter((e) => e.type === "disk_update").length === 2,
    );
    const secondDeltaDisk = delta.log.filter((e) => e.type === "disk_update")[1];
    assert.equal(secondDeltaDisk.page.messages.length, 1);
    assert.equal(secondDeltaDisk.page.messages[0].id, "turn-0-m-1");
    assert.equal(legacy.log.filter((e) => e.type === "disk_update")[1].page.messages.length, 2);

    // Identical third disk_update is suppressed for delta client, still sent for legacy
    fakeWatcher.emit("disk_update", {
      sessionId: "s-1",
      page: { sessionId: "s-1", title: "Active Chat", messages: [m1, m2v2] },
    });
    await waitFor(() => legacy.log.filter((e) => e.type === "disk_update").length === 3);
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(delta.log.filter((e) => e.type === "disk_update").length, 2);
    assert.equal(notif.log.some((e) => e.type === "disk_update"), false);
    assert.equal(unsub.log.some((e) => e.type === "disk_update"), false);
  } finally {
    for (const c of clients) c.stop();
    if (app) await app.shutdown();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("PATCH /api/sessions/:id/meta with archived:true cancels and closes loaded sessions without failing on unloaded sessions", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-arch-close-"));
  let app = null;
  try {
    const auth = new AuthStore({ configDir: dir, envPassword: "secret" });
    const { token } = auth.createSession({ ip: "127.0.0.1", userAgent: "node-test" });
    const chatMetaStore = new ChatMetaStore({ configDir: dir });

    const loadedSessions = new Map([
      ["s-loaded", { sessionId: "s-loaded", provider: "agy", busy: true, cwd: "/tmp/p1" }],
    ]);
    const closeCalls = [];

    const fakeAcp = new EventEmitter();
    fakeAcp.getStatus = () => ({ connected: true, version: "1.5.31", name: "Mock ACP" });
    fakeAcp.listSessions = async () => [
      { sessionId: "s-loaded", cwd: "/tmp/p1", title: "Loaded Busy Chat", updatedAt: "2026-12-15T10:00:00Z" },
      { sessionId: "s-unloaded", cwd: "/tmp/p2", title: "Unloaded Chat", updatedAt: "2026-12-15T09:00:00Z" },
    ];
    fakeAcp.getSessionPage = () => null;
    fakeAcp.getLoadedSession = (sid) => loadedSessions.get(sid) || null;
    fakeAcp.closeSession = async (sid, opts = {}) => {
      closeCalls.push({ sid, opts });
      loadedSessions.delete(sid);
      return { ok: true };
    };
    fakeAcp.syncTranscriptFromDiskPage = () => false;
    fakeAcp.setSessionLocalTitle = () => true;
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
      chatMetaStore,
      acpBridge: fakeAcp,
      transcriptWatcher: fakeWatcher,
      terminalManager: { shutdownAll() {} },
    });

    await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
    const { port } = app.server.address();
    const base = `http://127.0.0.1:${port}`;
    const headers = {
      "Content-Type": "application/json",
      Origin: base,
      Cookie: `${COOKIE_NAME}=${token}`,
    };

    const archLoadedRes = await fetch(`${base}/api/sessions/s-loaded/meta`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ archived: true }),
    });
    assert.equal(archLoadedRes.status, 200);
    assert.equal(loadedSessions.has("s-loaded"), false);
    assert.deepEqual(closeCalls, [{ sid: "s-loaded", opts: { cancelIfBusy: true } }]);

    const archUnloadedRes = await fetch(`${base}/api/sessions/s-unloaded/meta`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ archived: true }),
    });
    assert.equal(archUnloadedRes.status, 200);
    assert.equal(closeCalls.length, 1);

    const closeRes = await fetch(`${base}/api/sessions/s-unloaded/close`, {
      method: "POST",
      headers,
      body: JSON.stringify({ cancelIfBusy: true }),
    });
    assert.equal(closeRes.status, 200);
    assert.deepEqual(closeCalls[1], { sid: "s-unloaded", opts: { cancelIfBusy: true } });
  } finally {
    if (app) await app.shutdown();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
