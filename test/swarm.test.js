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
import { extractMentions, readSwarmState, SwarmWatcher } from "../lib/swarm.js";
import { ThreadStore } from "../lib/threads.js";
import { createAppServer } from "../server.js";

function writeSwarmFixture(geminiRoot, sessionId, { swarmJson, membersJson, boardLines }) {
  const swarmDir = path.join(geminiRoot, "brain", sessionId, ".system_generated", "swarm");
  fs.mkdirSync(swarmDir, { recursive: true });
  if (swarmJson !== undefined) {
    fs.writeFileSync(path.join(swarmDir, "swarm.json"), JSON.stringify(swarmJson), "utf8");
  }
  if (membersJson !== undefined) {
    fs.writeFileSync(path.join(swarmDir, "members.json"), JSON.stringify(membersJson), "utf8");
  }
  if (boardLines !== undefined) {
    fs.writeFileSync(path.join(swarmDir, "board.jsonl"), boardLines.join("\n"), "utf8");
  }
  return swarmDir;
}

test("readSwarmState parses active swarm roster, board messages, @mentions, and tolerates malformed trailing lines", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-swarm-"));
  try {
    const missing = readSwarmState("nonexistent-session", { geminiRoot: tmpRoot });
    assert.equal(missing.available, false);
    assert.deepEqual(missing.members, []);
    assert.deepEqual(missing.messages, []);

    writeSwarmFixture(tmpRoot, "sess-active", {
      swarmJson: {
        version: 1,
        backend: "local",
        swarm_id: "sess-active",
        created_at: "2026-11-28T20:00:00Z",
      },
      membersJson: {
        title: "UI fixes swarm",
        members: {
          "worker-b": {
            conversation_id: "cid-wb",
            role: "worker",
            applied_model: "claude-opus-5-5-high",
            workspace_mode: "inherit",
            phase: "RUNNING",
            desired_state: "RUNNING",
            wake_mode: "mentions",
            last_read_seq: 1,
            killed: false,
          },
          "worker-a": {
            conversation_id: "cid-wa",
            role: "worker",
            applied_model: "gemini-4-carbon-high",
            workspace_mode: "share",
            phase: "RUNNING",
            desired_state: "RUNNING",
            wake_mode: "working",
            last_read_seq: 2,
            killed: false,
          },
          "worker-done": {
            conversation_id: "cid-wd",
            role: "worker",
            applied_model: "gemini-3.8-flash",
            workspace_mode: "inherit",
            phase: "KILLED",
            desired_state: "KILLED",
            wake_mode: "working",
            last_read_seq: 2,
            killed: true,
          },
          coordinator: {
            conversation_id: "sess-active",
            role: "coordinator",
            applied_model: "gemini-4-neon-xhigh",
            workspace_mode: "inherit",
            phase: "RUNNING",
            desired_state: "RUNNING",
            wake_mode: "working",
            last_read_seq: 3,
            killed: false,
          },
        },
      },
      boardLines: [
        JSON.stringify({
          seq: 1,
          agent: "coordinator",
          text: "@worker-a @worker-b Start auditing (`foo@bar.com` excluded).",
          time: "2026-11-28 20:00:10",
          kind: "brief",
        }),
        JSON.stringify({
          seq: 2,
          agent: "worker-a",
          text: "@coordinator Verified files.",
          time: "2026-11-28 20:01:00",
        }),
        JSON.stringify({
          seq: 3,
          agent: "worker-done",
          text: "@coordinator Finished.",
          time: "2026-11-28 20:01:30",
        }),
        "{partial-corrupt-line",
      ],
    });

    const st = readSwarmState("sess-active", { geminiRoot: tmpRoot });
    assert.equal(st.available, true);
    assert.equal(st.title, "UI fixes swarm");
    assert.equal(st.latestSeq, 3);
    assert.equal(st.workingCount, 2); // coordinator + worker-a
    assert.equal(st.waitingCount, 1); // worker-b
    assert.equal(st.killedCount, 1); // worker-done
    assert.equal(st.activeCount, 3);

    // Coordinator first, then working, waiting, killed
    assert.deepEqual(
      st.members.map((m) => [m.name, m.status]),
      [
        ["coordinator", "working"],
        ["worker-a", "working"],
        ["worker-b", "waiting"],
        ["worker-done", "killed"],
      ],
    );

    const wa = st.members.find((m) => m.name === "worker-a");
    assert.equal(wa.modelLabel, "Gemini 4 Carbon · High");
    assert.equal(wa.workspaceMode, "share");
    assert.equal(wa.postCount, 1);
    assert.equal(wa.unreadCount, 1);

    assert.equal(st.messages.length, 3);
    assert.equal(st.messages[0].kind, "brief");
    assert.deepEqual(st.messages[0].mentions, ["worker-a", "worker-b"]);
    assert.deepEqual(extractMentions("ping @alice and @bob twice @alice"), ["alice", "bob"]);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("readSwarmState marks completed swarm coordinator as stopped when all workers are killed", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-swarm-done-"));
  try {
    writeSwarmFixture(tmpRoot, "sess-done", {
      swarmJson: { version: 1, backend: "local", swarm_id: "sess-done" },
      membersJson: {
        title: "Completed check",
        members: {
          coordinator: {
            conversation_id: "sess-done",
            role: "coordinator",
            applied_model: "gemini-4-neon-xhigh",
            phase: "RUNNING",
            wake_mode: "working",
            killed: false,
            last_read_seq: 2,
          },
          "check-opus-high": {
            conversation_id: "cid-opus",
            role: "worker",
            applied_model: "claude-opus-5-5-high",
            phase: "KILLED",
            desired_state: "KILLED",
            killed: true,
            last_read_seq: 2,
          },
        },
      },
      boardLines: [
        JSON.stringify({ seq: 1, agent: "coordinator", text: "@check-opus-high Check", time: "20:00" }),
        JSON.stringify({ seq: 2, agent: "check-opus-high", text: "@coordinator [agree]", time: "20:01" }),
      ],
    });

    const st = readSwarmState("sess-done", { geminiRoot: tmpRoot });
    assert.equal(st.available, true);
    assert.equal(st.workingCount, 0);
    assert.equal(st.activeCount, 0);
    assert.equal(st.killedCount, 1);
    assert.equal(st.members[0].status, "stopped");
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("SwarmWatcher emits live updates and GET /api/sessions/:id/swarm serves swarm JSON", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-swarm-srv-"));
  const cfgDir = path.join(tmpRoot, "cfg");
  fs.mkdirSync(cfgDir, { recursive: true });

  const watcher = new SwarmWatcher({ debounceMs: 20, pollMs: 60, geminiRoot: tmpRoot });
  const events = [];
  watcher.on("swarm_update", (evt) => events.push(evt));

  let app = null;
  try {
    watcher.subscribe("s-watch");
    assert.equal(events.length, 0);

    const swarmDir = writeSwarmFixture(tmpRoot, "s-watch", {
      swarmJson: { version: 1, backend: "local", swarm_id: "s-watch" },
      membersJson: {
        title: "Watched Swarm",
        members: {
          coordinator: { role: "coordinator", phase: "RUNNING", wake_mode: "working", killed: false },
          w1: { role: "worker", phase: "RUNNING", wake_mode: "working", killed: false },
        },
      },
      boardLines: [JSON.stringify({ seq: 1, agent: "coordinator", text: "@w1 go", time: "20:05" })],
    });

    await new Promise((r) => setTimeout(r, 140));
    assert.ok(events.length >= 1);
    assert.equal(events[events.length - 1].swarm.available, true);
    assert.equal(events[events.length - 1].swarm.messages.length, 1);

    fs.appendFileSync(
      path.join(swarmDir, "board.jsonl"),
      "\n" + JSON.stringify({ seq: 2, agent: "w1", text: "@coordinator done", time: "20:06" }),
      "utf8",
    );
    await new Promise((r) => setTimeout(r, 140));
    assert.equal(events[events.length - 1].swarm.messages.length, 2);

    const auth = new AuthStore({ configDir: cfgDir, envPassword: "pw" });
    const { token } = auth.createSession({ ip: "127.0.0.1", userAgent: "node-test" });
    const fakeAcp = new EventEmitter();
    fakeAcp.getStatus = () => ({ connected: true, version: "1.5.19", name: "Mock" });
    fakeAcp.listSessions = async () => [];
    fakeAcp.shutdown = async () => {};
    fakeAcp.chatModelStore = { resolve: () => ({ kind: "single", model: "gemini-4-neon", effort: "high", userMode: "default" }) };

    app = createAppServer({
      host: "127.0.0.1",
      port: 0,
      configDir: cfgDir,
      geminiRoot: tmpRoot,
      auth,
      chatMetaStore: new ChatMetaStore({ configDir: cfgDir }),
      acpBridge: fakeAcp,
      transcriptWatcher: { on() {}, subscribe() {}, unsubscribe() {}, closeAll() {} },
      swarmWatcher: watcher,
      terminalManager: { shutdownAll() {} },
    });

    await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
    const { port } = app.server.address();
    const res = await fetch(`http://127.0.0.1:${port}/api/sessions/s-watch/swarm`, {
      headers: { Cookie: `${COOKIE_NAME}=${token}` },
    });
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.available, true);
    assert.equal(json.title, "Watched Swarm");
    assert.equal(json.messages.length, 2);

    const resMissing = await fetch(`http://127.0.0.1:${port}/api/sessions/no-swarm/swarm`, {
      headers: { Cookie: `${COOKIE_NAME}=${token}` },
    });
    assert.equal(resMissing.status, 200);
    assert.equal((await resMissing.json()).available, false);
  } finally {
    watcher.closeAll();
    if (app) await app.shutdown();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("SwarmWatcher detects newly created swarm directory immediately via parent fs.watch and checkNow()", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-swarm-instant-"));
  const sysGenDir = path.join(tmpRoot, "brain", "s-instant", ".system_generated");
  fs.mkdirSync(sysGenDir, { recursive: true });

  // Huge pollMs (60s) proves discovery happens via parent fs.watch, not polling
  const watcher = new SwarmWatcher({ debounceMs: 25, pollMs: 60_000, geminiRoot: tmpRoot });
  const events = [];
  watcher.on("swarm_update", (evt) => events.push(evt));

  try {
    watcher.subscribe("s-instant");
    assert.equal(events.length, 0);

    const swarmDir = writeSwarmFixture(tmpRoot, "s-instant", {
      swarmJson: { version: 1, backend: "local", swarm_id: "s-instant" },
      membersJson: {
        title: "Instant Swarm",
        members: {
          coordinator: { role: "coordinator", phase: "RUNNING", wake_mode: "working", killed: false },
          w1: { role: "worker", phase: "RUNNING", wake_mode: "working", killed: false },
        },
      },
      boardLines: [JSON.stringify({ seq: 1, agent: "coordinator", text: "@w1 start", time: "20:10" })],
    });

    const deadline = Date.now() + 800;
    while (events.length === 0 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.ok(events.length >= 1, "Expected instant swarm_update via parent fs.watch without waiting for 60s poll");
    assert.equal(events[events.length - 1].swarm.available, true);
    assert.equal(events[events.length - 1].swarm.title, "Instant Swarm");

    // checkNow() emits synchronously after a new board post without waiting for poll or debounce
    const prevCount = events.length;
    fs.appendFileSync(
      path.join(swarmDir, "board.jsonl"),
      "\n" + JSON.stringify({ seq: 2, agent: "w1", text: "@coordinator ready", time: "20:11" }),
      "utf8",
    );
    watcher.checkNow("s-instant");
    assert.equal(events.length, prevCount + 1);
    assert.equal(events[events.length - 1].swarm.messages.length, 2);
  } finally {
    watcher.closeAll();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("server pokes SwarmWatcher on live swarmTool events and remaps stitched-thread swarm_update sessionId to root threadId", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-swarm-stitch-"));
  const cfgDir = path.join(tmpRoot, "cfg");
  fs.mkdirSync(cfgDir, { recursive: true });

  const threadStore = new ThreadStore({ configDir: cfgDir });
  threadStore.appendSegment({
    rootSessionId: "ses_oc_root",
    rootProvider: "opencode",
    cwd: "/repo/app",
    newSessionId: "agy-seg-2",
    newProvider: "agy",
    handoffMarkdown: "# Brief\nContinue on agy.",
  });

  const watcher = new EventEmitter();
  const checkNowCalls = [];
  const scheduleCheckCalls = [];
  watcher.subscribe = () => {};
  watcher.unsubscribe = () => {};
  watcher.closeAll = () => {};
  watcher.checkNow = (sid) => checkNowCalls.push(sid);
  watcher.scheduleCheck = (sid, delayMs) => scheduleCheckCalls.push([sid, delayMs]);

  const auth = new AuthStore({ configDir: cfgDir, envPassword: "pw" });
  const { token } = auth.createSession({ ip: "127.0.0.1", userAgent: "node-test" });
  const fakeAcp = new EventEmitter();
  fakeAcp.getStatus = () => ({ connected: true, version: "1.5.19", name: "Mock" });
  fakeAcp.listSessions = async () => [];
  fakeAcp.shutdown = async () => {};
  fakeAcp.chatModelStore = { resolve: () => ({ kind: "single", model: "gemini-4-neon", effort: "high", userMode: "default" }) };

  let app = null;
  try {
    app = createAppServer({
      host: "127.0.0.1",
      port: 0,
      configDir: cfgDir,
      geminiRoot: tmpRoot,
      auth,
      threadStore,
      chatMetaStore: new ChatMetaStore({ configDir: cfgDir }),
      acpBridge: fakeAcp,
      transcriptWatcher: { on() {}, subscribe() {}, unsubscribe() {}, closeAll() {} },
      swarmWatcher: watcher,
      terminalManager: { shutdownAll() {} },
    });

    await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
    const { port } = app.server.address();
    const base = `http://127.0.0.1:${port}`;

    const swarmWsMsg = await new Promise((resolve, reject) => {
      const sock = net.connect(port, "127.0.0.1", () => {
        const key = crypto.randomBytes(16).toString("base64");
        sock.write(
          `GET /ws/acp?sessionId=ses_oc_root HTTP/1.1\r\n` +
            `Host: 127.0.0.1:${port}\r\n` +
            `Origin: ${base}\r\n` +
            `Cookie: ${COOKIE_NAME}=${token}\r\n` +
            `Upgrade: websocket\r\nConnection: Upgrade\r\n` +
            `Sec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`,
        );
      });
      let upgraded = false;
      let rawBuf = Buffer.alloc(0);
      let triggered = false;
      const timer = setTimeout(() => {
        sock.destroy();
        reject(new Error("Timed out waiting for stitched swarm_update WS message"));
      }, 3000);
      sock.on("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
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
            if (msg.type === "acp_status" && !triggered) {
              triggered = true;
              fakeAcp.emit("session_event", {
                sessionId: "agy-seg-2",
                type: "session_update",
                updateKind: "tool",
                swarmTool: true,
                toolName: "swarm",
              });
              watcher.emit("swarm_update", {
                sessionId: "agy-seg-2",
                swarm: { available: true, title: "Stitched Swarm", members: [], messages: [] },
              });
            } else if (msg.type === "swarm_update") {
              clearTimeout(timer);
              sock.destroy();
              resolve(msg);
              return;
            }
          }
        }
      });
    });

    assert.deepEqual(checkNowCalls, ["agy-seg-2"]);
    assert.deepEqual(scheduleCheckCalls, [["agy-seg-2", 300]]);
    assert.equal(swarmWsMsg.sessionId, "ses_oc_root");
    assert.equal(swarmWsMsg.swarm?.title, "Stitched Swarm");
  } finally {
    if (app) await app.shutdown();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
