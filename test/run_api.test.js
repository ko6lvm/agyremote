import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AuthStore } from "../lib/auth.js";
import { SpokeAgent } from "../lib/spoke_agent.js";
import { WsClient } from "../lib/ws_client.js";
import { createAppServer } from "../server.js";

function waitFor(predicate, timeoutMs = 4000, intervalMs = 15) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const check = async () => {
      try {
        const val = await predicate();
        if (val) return resolve(val);
      } catch (err) {
        return reject(err);
      }
      if (Date.now() - start > timeoutMs) {
        return reject(new Error("Timed out waiting for condition"));
      }
      const t = setTimeout(check, intervalMs);
      t.unref?.();
    };
    check();
  });
}

function parseSseFrames(rawText) {
  const frames = [];
  const blocks = String(rawText || "").split(/\r?\n\r?\n/);
  for (const blk of blocks) {
    if (!blk.trim() || blk.trim().startsWith(":")) continue;
    let event = "message";
    const dataLines = [];
    for (const line of blk.split(/\r?\n/)) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
    }
    if (!dataLines.length) continue;
    const rawData = dataLines.join("\n");
    let data = rawData;
    try {
      data = JSON.parse(rawData);
    } catch {
      // Keep raw string
    }
    frames.push({ event, data });
  }
  return frames;
}

function createMockRunAcp({ defaultCwd = "/tmp", idPrefix = "run-ses-", simulateLegacySpokeAsk = false } = {}) {
  const bridge = new EventEmitter();
  let seq = 1;
  const knownSessions = new Map();
  const loadedSessions = new Map();
  const pendingPermissions = new Map();
  const pendingQuestions = new Map();
  const sessionPermissionPolicies = new Map();
  const closedSessions = [];
  const cancelledSessions = [];
  const resumedSessions = [];
  const createCalls = [];
  const timers = new Set();

  const trackTimer = (fn, ms) => {
    const t = setTimeout(() => {
      timers.delete(t);
      fn();
    }, ms);
    t.unref?.();
    timers.add(t);
    return t;
  };

  const makeAssistantMsg = (text) => ({
    id: `asst-${seq++}`,
    role: "assistant",
    blocks: [{ type: "prose", markdown: text }],
  });

  const emitDone = (sid, text, extra = {}) => {
    const sess = loadedSessions.get(sid);
    if (!sess) return;
    sess.busy = false;
    const asstMsg = makeAssistantMsg(text);
    sess.transcript.messages.push(asstMsg);
    bridge.emit("session_event", {
      sessionId: sid,
      type: "turn_done",
      stopReason: "end_turn",
      durationMs: 42,
      ttftMs: 12,
      turnMetrics: { inputTokens: 100, outputTokens: 25 },
      usage: { used: 125, size: 1000000 },
      tailMessage: asstMsg,
      messageCount: sess.transcript.messages.length,
      busy: false,
      ...extra,
    });
  };

  Object.assign(bridge, {
    connected: true,
    loadedSessions,
    pendingPermissions,
    pendingQuestions,
    sessionPermissionPolicies,
    closedSessions,
    cancelledSessions,
    resumedSessions,
    createCalls,
    getStatus: () => ({ connected: true, running: true, version: "1.0.0", name: "Mock Run ACP" }),
    getCatalog: async () => ({ provider: "agy", enabled: true, connected: true, configOptions: [], capabilities: {} }),
    getCachedCatalog: () => ({ configOptions: [] }),
    listSessions: async () => [...knownSessions.values()],
    getLoadedSession: (sid) => loadedSessions.get(sid) || null,
    getSessionPage: (sid) => {
      const s = loadedSessions.get(sid);
      return s ? { ...s, messages: [...s.transcript.messages] } : null;
    },
    setSessionLocalTitle: (sid, title) => {
      const s = loadedSessions.get(sid) || knownSessions.get(sid);
      if (s) s.title = title;
      return true;
    },
    setSessionPermissionPolicy: (sid, policy) => {
      if (!policy) sessionPermissionPolicies.delete(sid);
      else sessionPermissionPolicies.set(sid, policy);
      return policy || null;
    },
    hasBusySessions: () => [...loadedSessions.values()].some((s) => s.busy),
    syncTranscriptFromDiskPage: () => false,
    chatModelStore: {
      resolve: () => ({ kind: "single", model: "gemini-4-neon", effort: "high", userMode: "default" }),
    },
    createSession: async ({ cwd, projectId = null } = {}) => {
      const sessionId = `${idPrefix}${seq++}`;
      createCalls.push({ sessionId, cwd, projectId });
      const sess = {
        sessionId,
        provider: "agy",
        cwd: cwd || defaultCwd,
        title: "New conversation",
        busy: false,
        updatedAt: new Date().toISOString(),
        transcript: { messages: [] },
        pendingPermissions: new Map(),
        pendingQuestions: new Map(),
      };
      knownSessions.set(sessionId, {
        sessionId,
        provider: "agy",
        cwd: sess.cwd,
        title: sess.title,
        updatedAt: sess.updatedAt,
      });
      loadedSessions.set(sessionId, sess);
      return { sessionId, provider: "agy", cwd: sess.cwd, title: sess.title };
    },
    resumeSession: async ({ sessionId, cwd } = {}) => {
      resumedSessions.push(sessionId);
      let sess = loadedSessions.get(sessionId);
      if (!sess) {
        const known = knownSessions.get(sessionId);
        sess = {
          sessionId,
          provider: "agy",
          cwd: cwd || known?.cwd || defaultCwd,
          title: known?.title || "Resumed conversation",
          busy: false,
          updatedAt: new Date().toISOString(),
          transcript: { messages: [] },
          pendingPermissions: new Map(),
          pendingQuestions: new Map(),
        };
        loadedSessions.set(sessionId, sess);
      }
      return { sessionId, provider: "agy", cwd: sess.cwd, busy: sess.busy };
    },
    sendPrompt: async (sid, { text = "", permissionPolicy = null } = {}) => {
      const sess = loadedSessions.get(sid);
      if (!sess) {
        const err = new Error("Session is not loaded");
        err.statusCode = 404;
        throw err;
      }
      const effPolicy = permissionPolicy || sessionPermissionPolicies.get(sid) || null;
      sess.busy = true;
      const userMsg = { id: `usr-${seq++}`, role: "user", text };
      sess.transcript.messages.push(userMsg);
      bridge.emit("session_event", {
        sessionId: sid,
        type: "session_update",
        updateKind: "user_message",
        tailMessage: userMsg,
        busy: true,
      });

      if (text.startsWith("Stream:")) {
        trackTimer(() => {
          bridge.emit("session_event", {
            sessionId: sid,
            type: "session_update",
            updateKind: "tool",
            tailPatch: {
              op: "set_block",
              messageId: "m-stream",
              blockIndex: 0,
              blockCount: 1,
              block: { type: "tool", name: "read_file", status: "completed", title: "Read file" },
            },
            busy: true,
          });
          bridge.emit("session_event", {
            sessionId: sid,
            type: "permission_auto_denied",
            rule: effPolicy?.permissions ? `run(${effPolicy.permissions})` : "run(deny)",
            toolCallId: "tc-stream-1",
            title: "Run shell",
            command: "echo no",
          });
          bridge.emit("session_event", {
            sessionId: sid,
            type: "session_update",
            updateKind: "prose",
            tailPatch: {
              op: "set_block",
              messageId: "m-stream",
              blockIndex: 1,
              blockCount: 2,
              block: { type: "prose", markdown: "Hello " },
            },
            busy: true,
          });
          bridge.emit("session_event", {
            sessionId: sid,
            type: "session_update",
            updateKind: "prose",
            tailPatch: {
              op: "append_text",
              messageId: "m-stream",
              blockIndex: 1,
              blockCount: 2,
              blockType: "prose",
              prevLen: 6,
              text: "world!",
            },
            busy: true,
          });
          emitDone(sid, "Hello world!");
        }, 20);
      } else if (text.startsWith("AskPerm:") || (simulateLegacySpokeAsk && text.startsWith("LegacySpoke:"))) {
        trackTimer(() => {
          const reqId = `perm-${crypto.randomBytes(4).toString("hex")}`;
          const entry = {
            requestId: reqId,
            sessionId: sid,
            text,
          };
          pendingPermissions.set(reqId, entry);
          sess.pendingPermissions.set(reqId, entry);
          bridge.emit("session_event", {
            sessionId: sid,
            type: "permission_request",
            request: {
              requestId: reqId,
              sessionId: sid,
              toolCallId: "tc-ask-1",
              title: "Run command",
              command: "git status",
              kind: "execute",
              options: [
                { optionId: "allow_once", kind: "allow_once", name: "Allow once" },
                { optionId: "reject_once", kind: "reject_once", name: "Deny" },
              ],
            },
          });
        }, 20);
      } else if (text.startsWith("Slow:")) {
        // Hold busy until cancelled or timed out
      } else {
        trackTimer(() => {
          emitDone(sid, `Reply:${text}`);
        }, 20);
      }
      return { ok: true, sessionId: sid, provider: "agy", busy: true };
    },
    resolvePermission: (reqId, { optionId, cancelled = false } = {}) => {
      const entry = pendingPermissions.get(reqId);
      if (!entry) {
        const err = new Error("Permission request not found");
        err.statusCode = 404;
        throw err;
      }
      pendingPermissions.delete(reqId);
      const sess = loadedSessions.get(entry.sessionId);
      sess?.pendingPermissions.delete(reqId);
      const decision = cancelled || !optionId || optionId === "reject_once" ? "Denied" : "Allow once";
      bridge.emit("session_event", {
        sessionId: entry.sessionId,
        type: "permission_resolved",
        requestId: reqId,
        decision,
      });
      trackTimer(() => {
        emitDone(entry.sessionId, `AfterPerm:${decision}`);
      }, 15);
      return { ok: true, requestId: reqId, decision };
    },
    cancelTurn: async (sid) => {
      cancelledSessions.push(sid);
      const sess = loadedSessions.get(sid);
      if (sess) {
        sess.busy = false;
        bridge.emit("session_event", { sessionId: sid, type: "turn_cancelling", busy: false });
      }
      return { ok: true };
    },
    closeSession: async (sid) => {
      closedSessions.push(sid);
      const sess = loadedSessions.get(sid);
      if (sess) {
        sess.busy = false;
        loadedSessions.delete(sid);
      }
      bridge.emit("session_event", { sessionId: sid, type: "session_detached", reason: "closed" });
      return { ok: true };
    },
    shutdown: async () => {
      for (const t of timers) clearTimeout(t);
      timers.clear();
    },
  });

  return bridge;
}

test("/api/run validation, API key scopes, folder pinning, session reuse, SSE, async/cancel, interactive ask, timeout, notification silence, and spoke execution", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-run-api-"));
  const homeDir = path.join(root, "home");
  const configDir = path.join(homeDir, ".config", "agyremote");
  const geminiRoot = path.join(homeDir, ".gemini", "antigravity-cli");
  const projectsDir = path.join(homeDir, ".gemini", "config", "projects");
  const repoDir = path.join(homeDir, "Projects", "gclc-sample");
  const spokeCfgDir = path.join(root, "spoke-cfg");
  const spokeGeminiRoot = path.join(root, "spoke-gem");
  const spokeProjectsDir = path.join(root, "spoke-proj");
  fs.mkdirSync(configDir, { recursive: true });
  fs.mkdirSync(path.join(geminiRoot, "conversations"), { recursive: true });
  fs.mkdirSync(path.join(geminiRoot, "brain"), { recursive: true });
  fs.mkdirSync(projectsDir, { recursive: true });
  fs.mkdirSync(repoDir, { recursive: true });
  fs.mkdirSync(spokeCfgDir, { recursive: true });
  fs.mkdirSync(path.join(spokeGeminiRoot, "conversations"), { recursive: true });
  fs.mkdirSync(path.join(spokeGeminiRoot, "brain"), { recursive: true });
  fs.mkdirSync(spokeProjectsDir, { recursive: true });

  let hubApp = null;
  let spokeAgent = null;
  let notifWs = null;
  try {
    const auth = new AuthStore({ configDir, envPassword: "secret" });
    const fakeAcp = createMockRunAcp({ defaultCwd: homeDir, idPrefix: "hub-ses-" });
    const fakeWatcher = new EventEmitter();
    fakeWatcher.subscribe = () => {};
    fakeWatcher.unsubscribe = () => {};
    fakeWatcher.closeAll = () => {};

    hubApp = createAppServer({
      host: "127.0.0.1",
      port: 0,
      homeDir,
      configDir,
      geminiRoot,
      projectsDir,
      auth,
      acpBridge: fakeAcp,
      transcriptWatcher: fakeWatcher,
      terminalManager: { shutdownAll() {} },
    });
    await new Promise((resolve) => hubApp.server.listen(0, "127.0.0.1", resolve));
    const port = hubApp.server.address().port;
    const base = `http://127.0.0.1:${port}`;

    const runKeyA = auth.createApiKey({ name: "gclc-ci", scope: "run" }).key;
    const runKeyB = auth.createApiKey({ name: "other-ci", scope: "run" }).key;
    const fullKey = auth.createApiKey({ name: "admin-cli", scope: "full" }).key;
    const { token: userBearer } = auth.createSession({ ip: "127.0.0.1", authType: "bearer", deviceName: "TestUser" });

    // 1. Validation checks
    for (const badBody of [
      { prompt: "hi" }, // missing permissions
      { prompt: "hi", permissions: "yolo" }, // invalid permissions
      { prompt: "   ", permissions: "deny" }, // empty prompt
      { prompt: "hi", permissions: "deny", folder: "gclc-ci-auto", projectId: "proj_1" }, // both folder & projectId
      { prompt: "hi", permissions: "deny", stream: true, async: true }, // stream + async
      { prompt: "hi", permissions: "deny", timeoutMs: 100 }, // below MIN_RUN_TIMEOUT_MS
      { prompt: "hi", permissions: "deny", nodeId: "bad node!" }, // invalid nodeId
    ]) {
      const r = await fetch(`${base}/api/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-API-Key": runKeyA },
        body: JSON.stringify(badBody),
      });
      assert.equal(r.status, 400, `Expected 400 for ${JSON.stringify(badBody)}`);
    }

    // 2. Scope checks (`run` vs `full`)
    assert.equal(
      (await fetch(`${base}/api/settings`, { headers: { "X-API-Key": runKeyA } })).status,
      403,
    );
    assert.equal(
      (await fetch(`${base}/api/sessions`, { headers: { "X-API-Key": runKeyA } })).status,
      403,
    );
    assert.equal(
      (await fetch(`${base}/api/auth/api-keys`, { headers: { "X-API-Key": runKeyA } })).status,
      403,
    );
    assert.equal(
      (await fetch(`${base}/api/auth/api-keys`, { headers: { "X-API-Key": fullKey } })).status,
      403,
    );
    assert.equal(
      (await fetch(`${base}/api/settings`, { headers: { "X-API-Key": fullKey } })).status,
      200,
    );
    assert.equal(
      (await fetch(`${base}/api/projects`, { headers: { "X-API-Key": runKeyA } })).status,
      200,
    );
    assert.equal(
      (await fetch(`${base}/api/nodes`, { headers: { "X-API-Key": runKeyA } })).status,
      200,
    );
    assert.equal(
      (await fetch(`${base}/api/providers/agy/catalog`, { headers: { "X-API-Key": runKeyA } })).status,
      200,
    );

    // Connect `?mode=notifications` WS for notification silence check + verify run-scoped WS rejection
    const runWsDenied = await new Promise((resolve) => {
      const ws = new WsClient(`ws://127.0.0.1:${port}/ws/acp`, {
        headers: { "X-API-Key": runKeyA },
        pingIntervalMs: 0,
        sleepCheckIntervalMs: 0,
      });
      ws.once("auth_rejected", (info) => {
        ws.stop();
        resolve(info.statusCode);
      });
      ws.connect();
    });
    assert.equal(runWsDenied, 403);

    const notifEvents = [];
    notifWs = new WsClient(`ws://127.0.0.1:${port}/ws/acp?mode=notifications&nodes=1`, {
      headers: { Authorization: `Bearer ${userBearer}` },
      pingIntervalMs: 0,
      sleepCheckIntervalMs: 0,
    });
    await new Promise((resolve) => {
      notifWs.once("open", resolve);
      notifWs.connect();
    });
    notifWs.on("message", (raw) => {
      try {
        notifEvents.push(JSON.parse(String(raw)));
      } catch {
        // ignore
      }
    });

    // 3. Blocking JSON + folder auto-create ("gclc-ci-auto") + close & auto-archive + notification silence
    const run1Res = await fetch(`${base}/api/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${runKeyA}` },
      body: JSON.stringify({
        prompt: "Review Lab 1",
        cwd: repoDir,
        folder: "gclc-ci-auto",
        title: "Lab 1 Review",
        permissions: "deny",
      }),
    });
    assert.equal(run1Res.status, 200);
    const run1 = await run1Res.json();
    assert.equal(run1.ok, true);
    assert.equal(run1.status, "completed");
    assert.equal(run1.text, "Reply:Review Lab 1");
    assert.equal(run1.message.role, "assistant");
    assert.equal(run1.usage.used, 125);
    assert.equal(run1.turnMetrics.outputTokens, 25);
    assert.equal(run1.closed, true);
    assert.equal(run1.archived, true);
    assert.equal(run1.folder, "gclc-ci-auto");
    assert.equal(run1.cwd, repoDir);
    assert.ok(fakeAcp.closedSessions.includes(run1.sessionId));

    const projectsAfter1 = hubApp.stateStore.listProjects({ nodeId: "local" });
    const ciProj = projectsAfter1.find((p) => p.name === "gclc-ci-auto");
    assert.ok(ciProj);
    assert.equal(ciProj.primaryCwd, "");
    assert.deepEqual(ciProj.workspacePaths, []);
    assert.equal(hubApp.stateStore.getChatOverride(run1.sessionId).projectOverrideId, ciProj.id);
    assert.equal(hubApp.stateStore.getChatOverride(run1.sessionId).archived, true);

    // Run 2 in same folder reuses project without duplicating
    const run2 = await fetch(`${base}/api/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-API-Key": runKeyA },
      body: JSON.stringify({
        prompt: "Review Lab 2",
        folder: "gclc-ci-auto",
        permissions: "deny",
      }),
    }).then((r) => r.json());
    assert.equal(run2.projectId, ciProj.id);
    assert.equal(
      hubApp.stateStore.listProjects({ nodeId: "local" }).filter((p) => p.name === "gclc-ci-auto").length,
      1,
    );

    // Verify `?mode=notifications` did NOT receive turn_done for silent archived runs
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(
      notifEvents.some((e) => (e.sessionId === run1.sessionId || e.sessionId === run2.sessionId) && e.type === "turn_done"),
      false,
    );

    // Run Key B cannot read Key A's run, while Full Key can
    assert.equal(
      (await fetch(`${base}/api/runs/${encodeURIComponent(run1.runId)}`, { headers: { "X-API-Key": runKeyB } })).status,
      404,
    );
    assert.equal(
      (await fetch(`${base}/api/runs/${encodeURIComponent(run1.runId)}`, { headers: { "X-API-Key": fullKey } })).status,
      200,
    );

    // 4. Session reuse (`keepSession: true` -> follow-up `sessionId` -> final close/archive)
    const keep1 = await fetch(`${base}/api/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-API-Key": runKeyA },
      body: JSON.stringify({
        prompt: "Turn A",
        permissions: "allow",
        keepSession: true,
      }),
    }).then((r) => r.json());
    assert.equal(keep1.closed, false);
    assert.equal(keep1.archived, false);
    assert.equal(Boolean(fakeAcp.getLoadedSession(keep1.sessionId)), true);

    const keep2 = await fetch(`${base}/api/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-API-Key": runKeyA },
      body: JSON.stringify({
        sessionId: keep1.sessionId,
        prompt: "Turn B",
        permissions: "allow",
        keepSession: false,
      }),
    }).then((r) => r.json());
    assert.equal(keep2.sessionId, keep1.sessionId);
    assert.equal(keep2.text, "Reply:Turn B");
    assert.equal(keep2.closed, true);
    assert.equal(keep2.archived, true);
    assert.equal(Boolean(fakeAcp.getLoadedSession(keep1.sessionId)), false);

    // 5. SSE streaming (`stream: true` and `Accept: text/event-stream`)
    const sseRes = await fetch(`${base}/api/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-API-Key": runKeyA },
      body: JSON.stringify({
        prompt: "Stream:Test",
        permissions: "deny",
        stream: true,
      }),
    });
    assert.equal(sseRes.status, 200);
    assert.match(sseRes.headers.get("content-type") || "", /text\/event-stream/);
    const sseFrames = parseSseFrames(await sseRes.text());
    assert.equal(sseFrames[0].event, "start");
    assert.ok(sseFrames.some((f) => f.event === "tool" && f.data.tool?.name === "read_file"));
    assert.ok(sseFrames.some((f) => f.event === "permission" && f.data.outcome === "denied"));
    const deltas = sseFrames.filter((f) => f.event === "delta").map((f) => f.data.delta).join("");
    assert.equal(deltas, "Hello world!");
    const doneFrame = sseFrames.find((f) => f.event === "done");
    assert.ok(doneFrame);
    assert.equal(doneFrame.data.text, "Hello world!");
    assert.equal(doneFrame.data.closed, true);
    assert.equal(doneFrame.data.archived, true);

    // Accept: text/event-stream without body.stream also streams SSE
    const sseAcceptRes = await fetch(`${base}/api/run`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
        "X-API-Key": runKeyA,
      },
      body: JSON.stringify({ prompt: "Stream:Accept", permissions: "deny" }),
    });
    assert.match(sseAcceptRes.headers.get("content-type") || "", /text\/event-stream/);
    const sseAcceptFrames = parseSseFrames(await sseAcceptRes.text());
    assert.ok(sseAcceptFrames.some((f) => f.event === "done"));

    // 6. Async polling + cancel
    const asyncStartRes = await fetch(`${base}/api/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-API-Key": runKeyA },
      body: JSON.stringify({ prompt: "AsyncFast", permissions: "deny", async: true }),
    });
    assert.equal(asyncStartRes.status, 202);
    const asyncRun = await asyncStartRes.json();
    assert.equal(asyncRun.status, "running");

    const polled = await waitFor(async () => {
      const d = await fetch(`${base}/api/runs/${encodeURIComponent(asyncRun.runId)}`, {
        headers: { "X-API-Key": runKeyA },
      }).then((r) => r.json());
      return d.status === "completed" ? d : null;
    });
    assert.equal(polled.text, "Reply:AsyncFast");
    assert.equal(polled.closed, true);
    assert.equal(polled.archived, true);

    const slowAsync = await fetch(`${base}/api/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-API-Key": runKeyA },
      body: JSON.stringify({ prompt: "Slow:CancelMe", permissions: "deny", async: true }),
    }).then((r) => r.json());
    const cancelRes = await fetch(`${base}/api/runs/${encodeURIComponent(slowAsync.runId)}/cancel`, {
      method: "POST",
      headers: { "X-API-Key": runKeyA },
    });
    assert.equal(cancelRes.status, 200);
    const cancelled = await cancelRes.json();
    assert.equal(cancelled.status, "cancelled");
    assert.equal(cancelled.closed, true);
    assert.equal(cancelled.archived, true);

    // 7. Interactive `permissions: "ask"` (via run route & direct owned /api/permissions/:id + notif WS)
    const askRun = await fetch(`${base}/api/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-API-Key": runKeyA },
      body: JSON.stringify({ prompt: "AskPerm:One", permissions: "ask", async: true }),
    }).then((r) => r.json());
    const askDetails = await waitFor(async () => {
      const d = await fetch(`${base}/api/runs/${encodeURIComponent(askRun.runId)}`, {
        headers: { "X-API-Key": runKeyA },
      }).then((r) => r.json());
      return d.pendingPermissions?.length ? d : null;
    });
    const permReqId = askDetails.pendingPermissions[0].requestId;
    // Key B must get 403 on direct /api/permissions and 404 on /api/runs/:id/permissions
    assert.equal(
      (
        await fetch(`${base}/api/permissions/${encodeURIComponent(permReqId)}`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-API-Key": runKeyB },
          body: JSON.stringify({ optionId: "allow_once" }),
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await fetch(
          `${base}/api/runs/${encodeURIComponent(askRun.runId)}/permissions/${encodeURIComponent(permReqId)}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-API-Key": runKeyB },
            body: JSON.stringify({ optionId: "allow_once" }),
          },
        )
      ).status,
      404,
    );
    // Notification WS SHOULD receive permission_request for permissions: "ask"
    await waitFor(() =>
      notifEvents.some((e) => e.type === "permission_request" && e.request?.requestId === permReqId),
    );
    const resolveRes = await fetch(
      `${base}/api/runs/${encodeURIComponent(askRun.runId)}/permissions/${encodeURIComponent(permReqId)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-API-Key": runKeyA },
        body: JSON.stringify({ optionId: "allow_once" }),
      },
    );
    assert.equal(resolveRes.status, 200);
    const askDone = await waitFor(async () => {
      const d = await fetch(`${base}/api/runs/${encodeURIComponent(askRun.runId)}`, {
        headers: { "X-API-Key": runKeyA },
      }).then((r) => r.json());
      return d.status === "completed" ? d : null;
    });
    assert.equal(askDone.text, "AfterPerm:Allow once");

    // Key A can also resolve its own run's permission directly via POST /api/permissions/:requestId
    const askRunDirect = await fetch(`${base}/api/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-API-Key": runKeyA },
      body: JSON.stringify({ prompt: "AskPerm:Direct", permissions: "ask", async: true }),
    }).then((r) => r.json());
    const askDirectDetails = await waitFor(async () => {
      const d = await fetch(`${base}/api/runs/${encodeURIComponent(askRunDirect.runId)}`, {
        headers: { "X-API-Key": runKeyA },
      }).then((r) => r.json());
      return d.pendingPermissions?.length ? d : null;
    });
    const directPermId = askDirectDetails.pendingPermissions[0].requestId;
    const directResolveRes = await fetch(`${base}/api/permissions/${encodeURIComponent(directPermId)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-API-Key": runKeyA },
      body: JSON.stringify({ optionId: "allow_once" }),
    });
    assert.equal(directResolveRes.status, 200);
    const askDirectDone = await waitFor(async () => {
      const d = await fetch(`${base}/api/runs/${encodeURIComponent(askRunDirect.runId)}`, {
        headers: { "X-API-Key": runKeyA },
      }).then((r) => r.json());
      return d.status === "completed" ? d : null;
    });
    assert.equal(askDirectDone.text, "AfterPerm:Allow once");

    // 8. Timeout -> 504 + close & archive
    const timeoutRes = await fetch(`${base}/api/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-API-Key": runKeyA },
      body: JSON.stringify({ prompt: "Slow:Hang", permissions: "deny", timeoutMs: 1000 }),
    });
    assert.equal(timeoutRes.status, 504);
    const timedOut = await timeoutRes.json();
    assert.equal(timedOut.status, "timeout");
    assert.equal(timedOut.closed, true);
    assert.equal(timedOut.archived, true);

    // 9. Paired spoke execution via SpokeAgent + Hub fallback permission denial
    const pairCode = await fetch(`${base}/api/nodes/pair-code`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${userBearer}` },
      body: JSON.stringify({ label: "GPU Box", nodeId: "gpu-1" }),
    }).then((r) => r.json());
    const paired = await fetch(`${base}/api/nodes/pair`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: pairCode.code, platform: "linux", arch: "x64" }),
    }).then((r) => r.json());

    const spokeAcp = createMockRunAcp({
      defaultCwd: spokeCfgDir,
      idPrefix: "spoke-ses-",
      simulateLegacySpokeAsk: true,
    });
    spokeAgent = new SpokeAgent({
      hubUrl: base,
      token: paired.token,
      nodeId: "gpu-1",
      label: "GPU Box",
      configDir: spokeCfgDir,
      geminiRoot: spokeGeminiRoot,
      projectsDir: spokeProjectsDir,
      createServerFn: (srvOpts) =>
        createAppServer({
          ...srvOpts,
          acpBridge: spokeAcp,
          transcriptWatcher: fakeWatcher,
          terminalManager: { shutdownAll() {} },
        }),
      syncIntervalMs: 0,
      wsOptions: { pingIntervalMs: 0, sleepCheckIntervalMs: 0 },
    });
    await spokeAgent.start();
    await waitFor(() => hubApp.nodeRegistry.getNode("gpu-1")?.online && spokeAgent._internalWs?.connected);

    const spokeRunRes = await fetch(`${base}/api/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-API-Key": runKeyA },
      body: JSON.stringify({
        nodeId: "gpu-1",
        folder: "gclc-ci-auto",
        prompt: "LegacySpoke:Audit",
        permissions: "deny",
      }),
    });
    assert.equal(spokeRunRes.status, 200);
    const spokeRun = await spokeRunRes.json();
    assert.equal(spokeRun.ok, true);
    assert.equal(spokeRun.nodeId, "gpu-1");
    assert.equal(spokeRun.text, "AfterPerm:Denied");
    assert.equal(spokeRun.permissionEvents[0].outcome, "denied");
    assert.equal(spokeRun.permissionEvents[0].rule, "run(deny)");
    assert.equal(spokeRun.closed, true);
    assert.equal(spokeRun.archived, true);
    assert.ok(spokeAcp.closedSessions.includes(spokeRun.sessionId));
    const spokeCiProj = hubApp.stateStore.listProjects({ nodeId: "gpu-1" }).find((p) => p.name === "gclc-ci-auto");
    assert.ok(spokeCiProj);
    assert.equal(hubApp.stateStore.getChatOverride(spokeRun.sessionId).projectOverrideId, spokeCiProj.id);
    assert.equal(hubApp.stateStore.getChatOverride(spokeRun.sessionId).archived, true);
  } finally {
    if (notifWs) notifWs.stop();
    if (spokeAgent) await spokeAgent.shutdown().catch(() => {});
    if (hubApp) await hubApp.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
