import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { AuthStore, COOKIE_NAME } from "../lib/auth.js";
import { ChatMetaStore } from "../lib/chat_meta.js";
import { StateStore } from "../lib/state_store.js";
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
