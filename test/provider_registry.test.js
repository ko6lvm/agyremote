import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AuthStore, COOKIE_NAME } from "../lib/auth.js";
import { ChatMetaStore } from "../lib/chat_meta.js";
import { ProviderRegistry } from "../lib/provider_registry.js";
import { createAppServer } from "../server.js";

function makeMockBridge(id, opts = {}) {
  const bridge = new EventEmitter();
  bridge.providerId = id;
  bridge.loadedSessions = new Map();
  bridge.pendingPermissions = new Map();
  bridge.pendingQuestions = new Map();
  bridge.calls = [];
  bridge.enabled = opts.enabled ?? true;
  bridge.connected = opts.connected ?? true;
  bridge.canDelete = opts.canDelete ?? (id === "opencode");
  bridge.version = opts.version ?? (id === "opencode" ? "2.4.2" : "1.5.19");
  bridge.sessions = opts.sessions ? [...opts.sessions] : [];
  bridge.listError = opts.listError || null;
  bridge.catalog = opts.catalog || {
    provider: id,
    enabled: bridge.enabled,
    connected: bridge.connected,
    configOptions: [],
    capabilities: { delete: bridge.canDelete },
  };
  bridge.chatModelStore = {
    resolve: () => ({ kind: "single", model: "gemini-4-neon", effort: "high", userMode: "default" }),
  };

  bridge.isEnabled = () => bridge.enabled;
  bridge.getStatus = () => ({
    provider: id,
    enabled: bridge.enabled,
    connected: bridge.connected,
    version: bridge.version,
    name: opts.name || (id === "opencode" ? "OpenCode" : "Antigravity ACP Server"),
    canDelete: bridge.canDelete,
    capabilities: { delete: bridge.canDelete, loadSession: true },
  });
  bridge.ensureStarted = async () => {
    bridge.calls.push({ fn: "ensureStarted" });
  };
  bridge.listSessions = async () => {
    bridge.calls.push({ fn: "listSessions" });
    if (bridge.listError) throw bridge.listError;
    return bridge.sessions;
  };
  bridge.createSession = async (createOpts) => {
    bridge.calls.push({ fn: "createSession", args: createOpts });
    const sessionId =
      Array.isArray(opts.sessionIdQueue) && opts.sessionIdQueue.length
        ? opts.sessionIdQueue.shift()
        : opts.nextSessionId || `${id}-new-1`;
    const sess = {
      sessionId,
      provider: id,
      cwd: createOpts.cwd || "",
      title: "New chat",
      acpTitle: "New chat",
      updatedAt: "2026-11-29T10:00:00Z",
      messages: opts.initialMessages || [],
      configOptions: bridge.catalog.configOptions || [],
      availableCommands: [],
      acpAttached: true,
      usage: opts.defaultUsage || null,
    };
    bridge.loadedSessions.set(sessionId, {
      ...sess,
      transcript: {
        sessionId,
        cwd: sess.cwd,
        title: sess.title,
        provider: id,
        messages: [...sess.messages],
        usage: sess.usage,
        configOptions: sess.configOptions,
      },
      modelState: id === "agy" ? bridge.chatModelStore.resolve() : null,
      awaitingProceed: false,
      busy: false,
      messageQueue: [],
    });
    bridge.sessions.unshift({
      sessionId,
      provider: id,
      cwd: sess.cwd,
      title: sess.title,
      updatedAt: sess.updatedAt,
    });
    return sess;
  };
  bridge.loadSession = async ({ sessionId, cwd, force, limit }) => {
    bridge.calls.push({ fn: "loadSession", args: { sessionId, cwd, force, limit } });
    const loaded = bridge.loadedSessions.get(sessionId);
    return (
      loaded || {
        sessionId,
        provider: id,
        cwd,
        messages: [],
        totalMessages: 0,
        startIndex: 0,
        endIndex: 0,
        nextBefore: 0,
        hasMore: false,
        acpAttached: true,
      }
    );
  };
  bridge.resumeSession = async ({ sessionId, cwd }) => {
    bridge.calls.push({ fn: "resumeSession", args: { sessionId, cwd } });
    return { sessionId, provider: id, cwd, acpAttached: true };
  };
  bridge.getLoadedSession = (sessionId) => bridge.loadedSessions.get(sessionId) || null;
  bridge.getSessionPage = (sessionId, { limit = 20 } = {}) => {
    const loaded = bridge.loadedSessions.get(sessionId);
    if (!loaded) return null;
    const msgs = loaded.transcript?.messages || loaded.messages || [];
    return {
      sessionId,
      provider: id,
      cwd: loaded.cwd,
      title: loaded.title,
      messages: msgs.slice(-limit),
      totalMessages: msgs.length,
      startIndex: Math.max(0, msgs.length - limit),
      endIndex: msgs.length,
      nextBefore: 0,
      hasMore: false,
      acpAttached: true,
      configOptions: loaded.configOptions || [],
      usage: loaded.usage || null,
    };
  };
  bridge.sendPrompt = async (sessionId, promptOpts) => {
    bridge.calls.push({ fn: "sendPrompt", args: { sessionId, promptOpts } });
    if (typeof opts.onSendPrompt === "function") {
      await opts.onSendPrompt(bridge, sessionId, promptOpts);
    }
    return { ok: true, provider: id, sessionId };
  };
  bridge.setConfigOption = async (sessionId, configId, value) => {
    bridge.calls.push({ fn: "setConfigOption", args: { sessionId, configId, value } });
    return { configOptions: [{ id: configId, currentValue: value, options: [] }] };
  };
  bridge.setSessionLocalTitle = (sessionId, title) => {
    bridge.calls.push({ fn: "setSessionLocalTitle", args: { sessionId, title } });
    return bridge.loadedSessions.has(sessionId);
  };
  bridge.syncTranscriptFromDiskPage = () => false;
  if (bridge.canDelete) {
    bridge.deleteSession = async (sessionId) => {
      bridge.calls.push({ fn: "deleteSession", args: { sessionId } });
      bridge.loadedSessions.delete(sessionId);
      bridge.sessions = bridge.sessions.filter((s) => s.sessionId !== sessionId);
      bridge.emit("session_event", { type: "session_deleted", sessionId, provider: id });
      return { ok: true, deleted: true, sessionId };
    };
  }
  bridge.resolvePermission = (requestId, resOpts) => {
    bridge.calls.push({ fn: "resolvePermission", args: { requestId, resOpts } });
    bridge.pendingPermissions.delete(requestId);
    return { ok: true, provider: id, requestId };
  };
  bridge.resolveQuestion = (requestId, resOpts) => {
    bridge.calls.push({ fn: "resolveQuestion", args: { requestId, resOpts } });
    bridge.pendingQuestions.delete(requestId);
    return { ok: true, provider: id, requestId };
  };
  bridge.getCatalog = async (cwd) => {
    bridge.calls.push({ fn: "getCatalog", args: { cwd } });
    return { ...bridge.catalog, provider: id };
  };
  bridge.restartIfNeeded = async (newCfg) => {
    bridge.calls.push({ fn: "restartIfNeeded", args: newCfg });
  };
  bridge.shutdown = async () => {
    bridge.calls.push({ fn: "shutdown" });
  };
  return bridge;
}

test("ProviderRegistry merges/sorts sessions, isolates failures, and routes session/permission/question calls", async () => {
  const agy = makeMockBridge("agy", {
    sessions: [
      { sessionId: "agy-older", cwd: "/repo/a", title: "Older Agy", updatedAt: "2026-11-29T08:00:00Z" },
      { sessionId: "agy-newest", cwd: "/repo/a", title: "Newest Agy", updatedAt: "2026-11-29T10:00:00Z" },
    ],
  });
  const opencode = makeMockBridge("opencode", {
    nextSessionId: "ses_oc_created",
    sessions: [
      { sessionId: "ses_oc_mid", cwd: "/repo/a", title: "Middle OC", updatedAt: "2026-11-29T09:00:00Z" },
    ],
  });

  const registry = new ProviderRegistry({
    primaryId: "agy",
    providers: [
      { id: "agy", bridge: agy },
      { id: "opencode", bridge: opencode },
    ],
  });

  const merged = await registry.listSessions();
  assert.deepEqual(
    merged.map((s) => `${s.provider}:${s.sessionId}`),
    ["agy:agy-newest", "opencode:ses_oc_mid", "agy:agy-older"],
  );

  // Partial failure isolation: secondary provider rejection does not fail listSessions()
  opencode.listError = new Error("opencode acp unavailable");
  const resilient = await registry.listSessions();
  assert.deepEqual(
    resilient.map((s) => `${s.provider}:${s.sessionId}`),
    ["agy:agy-newest", "agy:agy-older"],
  );
  opencode.listError = null;

  const statusMap = registry.getProvidersStatusMap();
  assert.equal(statusMap.agy.connected, true);
  assert.equal(statusMap.opencode.canDelete, true);

  // Provider routing + ses_* heuristic fallback
  assert.equal(registry.resolveProviderId("ses_unknown_by_prefix"), "opencode");
  assert.equal(registry.resolveProviderId("agy-older"), "agy");

  const created = await registry.createSession({ provider: "opencode", cwd: "/repo/a", model: "openrouter/x-ai/grok-4" });
  assert.equal(created.provider, "opencode");
  assert.equal(created.sessionId, "ses_oc_created");
  assert.equal(registry.resolveProviderId("ses_oc_created"), "opencode");

  await registry.loadSession({ sessionId: "ses_oc_mid", cwd: "/repo/a", limit: 20 });
  assert.ok(opencode.calls.some((c) => c.fn === "loadSession" && c.args.sessionId === "ses_oc_mid"));

  await registry.resumeSession({ sessionId: "agy-older", cwd: "/repo/a" });
  assert.ok(agy.calls.some((c) => c.fn === "resumeSession" && c.args.sessionId === "agy-older"));

  await registry.sendPrompt("ses_oc_created", { text: "hello" });
  await registry.setConfigOption("ses_oc_created", "effort", "high");
  assert.ok(opencode.calls.some((c) => c.fn === "sendPrompt" && c.args.sessionId === "ses_oc_created"));
  assert.ok(opencode.calls.some((c) => c.fn === "setConfigOption" && c.args.configId === "effort"));

  // Permission and question resolution routes to the provider holding the pending ID
  opencode.pendingPermissions.set("perm-oc-1", { sessionId: "ses_oc_created" });
  agy.pendingQuestions.set("q-agy-1", { sessionId: "agy-older" });

  const pRes = registry.resolvePermission("perm-oc-1", { optionId: "allow_once" });
  assert.equal(pRes.provider, "opencode");
  assert.ok(opencode.calls.some((c) => c.fn === "resolvePermission" && c.args.requestId === "perm-oc-1"));

  const qRes = registry.resolveQuestion("q-agy-1", { action: "accept" });
  assert.equal(qRes.provider, "agy");
  assert.ok(agy.calls.some((c) => c.fn === "resolveQuestion" && c.args.requestId === "q-agy-1"));

  // Catalog + restart + delete routing
  await registry.getProviderCatalog("opencode", "/repo/a");
  assert.ok(opencode.calls.some((c) => c.fn === "getCatalog" && c.args.cwd === "/repo/a"));

  await registry.restartIfNeeded({ opencodeEnabled: false });
  assert.ok(agy.calls.some((c) => c.fn === "restartIfNeeded"));
  assert.ok(opencode.calls.some((c) => c.fn === "restartIfNeeded"));

  const delRes = await registry.deleteSession("ses_oc_created");
  assert.equal(delRes.deleted, true);
  assert.equal(registry.sessionProviders.has("ses_oc_created"), false);

  await assert.rejects(() => registry.deleteSession("agy-older"), (err) => err.statusCode === 400);
});

test("createAppServer integrates multi-provider bootstrap, catalog, session creation, history, environment, and delete", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-multi-acp-http-"));
  let app = null;
  try {
    const cfgDir = path.join(tmp, "cfg");
    const geminiRoot = path.join(tmp, "gemini-cli");
    const projectsDir = path.join(tmp, "projects");
    const workDir = path.join(tmp, "repo");
    fs.mkdirSync(workDir, { recursive: true });

    const auth = new AuthStore({ configDir: cfgDir, envPassword: "secret" });
    const { token } = auth.createSession({ ip: "127.0.0.1", userAgent: "node-test" });
    const chatMetaStore = new ChatMetaStore({ configDir: cfgDir });
    // Pre-populate metadata using a valid ID format allowed by ChatMetaStore (ses_oc_http)
    chatMetaStore.update("ses_oc_http", { title: "Grok investigation" });

    const mockAgy = makeMockBridge("agy", {
      canDelete: false,
      sessions: [
        { sessionId: "agy-sess-1", cwd: workDir, title: "Agy chat", updatedAt: "2026-11-29T08:00:00Z" },
      ],
    });
    const mockOpenCode = makeMockBridge("opencode", {
      nextSessionId: "ses_oc_http",
      canDelete: true,
      initialMessages: [
        { id: "oc-u1", role: "user", text: "Check cost" },
        { id: "oc-a1", role: "assistant", blocks: [{ type: "prose", markdown: "Checked." }] },
      ],
      defaultUsage: { used: 4200, size: 128000, cost: { amount: 0.025, currency: "USD" } },
      catalog: {
        provider: "opencode",
        enabled: true,
        connected: true,
        capabilities: { delete: true, loadSession: true },
        configOptions: [
          {
            id: "model",
            category: "model",
            currentValue: "opencode/seaglass-alpha-free",
            options: [
              { value: "opencode/seaglass-alpha-free", name: "Seaglass Alpha (free)" },
              { value: "openrouter/x-ai/grok-4", name: "Grok 4 (OpenRouter)" },
            ],
          },
          {
            id: "effort",
            category: "thought_level",
            currentValue: "default",
            options: [
              { value: "default", name: "Default" },
              { value: "high", name: "High" },
            ],
          },
          {
            id: "mode",
            category: "mode",
            currentValue: "build",
            options: [
              { value: "build", name: "Build" },
              { value: "plan", name: "Plan" },
            ],
          },
        ],
      },
      sessions: [
        { sessionId: "ses_oc_pre", cwd: workDir, title: "Existing OC", updatedAt: "2026-11-29T09:00:00Z" },
      ],
    });

    const fakeWatcher = new EventEmitter();
    fakeWatcher.subscribe = () => {};
    fakeWatcher.unsubscribe = () => {};
    fakeWatcher.closeAll = () => {};

    app = createAppServer({
      host: "127.0.0.1",
      port: 0,
      configDir: cfgDir,
      geminiRoot,
      projectsDir,
      auth,
      chatMetaStore,
      acpBridge: mockAgy,
      opencodeBridge: mockOpenCode,
      enableOpenCodeInTest: true,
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

    // 1. /api/bootstrap exposes providers map, merged sessions, and OpenCode settings
    const bootRes = await fetch(`${base}/api/bootstrap`, { headers });
    assert.equal(bootRes.status, 200);
    const boot = await bootRes.json();
    assert.equal(boot.providers.agy.connected, true);
    assert.equal(boot.providers.opencode.connected, true);
    assert.equal(boot.providers.opencode.canDelete, true);
    assert.ok("opencodeEnabled" in boot.settings);
    assert.ok("opencodeBin" in boot.settings);
    assert.ok("opencodeDetected" in boot.settings);
    assert.ok("opencodeDefaultModel" in boot.settings);
    assert.ok("opencodeLastModel" in boot.settings);
    assert.ok(Array.isArray(boot.settings.opencodePinnedModels));
    assert.ok(Array.isArray(boot.settings.opencodeRecentModels));
    assert.deepEqual(
      boot.sessions.map((s) => `${s.provider}:${s.sessionId}`),
      ["opencode:ses_oc_pre", "agy:agy-sess-1"],
    );

    // 2. /api/providers/opencode/catalog
    const catRes = await fetch(`${base}/api/providers/opencode/catalog?cwd=${encodeURIComponent(workDir)}`, { headers });
    assert.equal(catRes.status, 200);
    const cat = await catRes.json();
    assert.equal(cat.provider, "opencode");
    assert.equal(cat.configOptions.find((c) => c.id === "model").options.length, 2);

    // 3. POST /api/sessions for opencode updates opencodeLastModel & opencodeRecentModels
    const createRes = await fetch(`${base}/api/sessions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        provider: "opencode",
        cwd: workDir,
        model: "openrouter/x-ai/grok-4",
        effort: "high",
        mode: "build",
      }),
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.equal(created.sessionId, "ses_oc_http");
    assert.equal(created.provider, "opencode");
    assert.equal(created.title, "Grok investigation");

    const createCall = mockOpenCode.calls.find((c) => c.fn === "createSession");
    assert.equal(createCall.args.model, "openrouter/x-ai/grok-4");
    assert.equal(createCall.args.effort, "high");
    assert.equal(createCall.args.mode, "build");

    const cfgAfter = await (await fetch(`${base}/api/settings`, { headers })).json();
    assert.equal(cfgAfter.opencodeLastModel, "openrouter/x-ai/grok-4");
    assert.ok(cfgAfter.opencodeRecentModels.includes("openrouter/x-ai/grok-4"));

    // 4. GET /api/sessions/:id/history?provider=opencode serves memory transcript
    const histRes = await fetch(
      `${base}/api/sessions/ses_oc_http/history?provider=opencode&cwd=${encodeURIComponent(workDir)}`,
      { headers },
    );
    assert.equal(histRes.status, 200);
    const hist = await histRes.json();
    assert.equal(hist.source, "memory");
    assert.equal(hist.provider, "opencode");
    assert.equal(hist.messages.length, 2);

    // 5. GET /api/workspace/environment for opencode shows Session cost and omits Sandbox
    const envRes = await fetch(
      `${base}/api/workspace/environment?sessionId=ses_oc_http&provider=opencode&cwd=${encodeURIComponent(workDir)}`,
      { headers },
    );
    assert.equal(envRes.status, 200);
    const env = await envRes.json();
    assert.equal(env.provider, "opencode");
    assert.deepEqual(
      env.environment.find((r) => r[0] === "Session cost"),
      ["Session cost", "$0.03"],
    );
    assert.equal(env.environment.some((r) => r[0] === "Sandbox"), false);

    // 6. DELETE /api/sessions/:id deletes OpenCode session and prunes chat_meta, rejects Agy delete
    const delOcRes = await fetch(`${base}/api/sessions/ses_oc_http`, { method: "DELETE", headers });
    assert.equal(delOcRes.status, 200);
    const delOc = await delOcRes.json();
    assert.equal(delOc.deleted, true);
    assert.equal(chatMetaStore.get("ses_oc_http").customTitle, null);

    const delAgyRes = await fetch(`${base}/api/sessions/agy-sess-1`, { method: "DELETE", headers });
    assert.equal(delAgyRes.status, 400);
  } finally {
    if (app) await app.shutdown();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("createAppServer supports unified single-chat bidirectional handoff (agy -> opencode -> agy) with inline banners and live cost", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-unified-handoff-"));
  let app = null;
  try {
    const cfgDir = path.join(tmp, "cfg");
    const geminiRoot = path.join(tmp, "gemini-cli");
    const projectsDir = path.join(tmp, "projects");
    const workDir = path.join(tmp, "repo");
    fs.mkdirSync(workDir, { recursive: true });

    const auth = new AuthStore({ configDir: cfgDir, envPassword: "secret" });
    const { token } = auth.createSession({ ip: "127.0.0.1", userAgent: "node-test" });

    const mockAgy = makeMockBridge("agy", {
      canDelete: false,
      sessionIdQueue: ["agy-seg-0", "agy-seg-2"],
      onSendPrompt: async (b, sid, promptOpts) => {
        const loaded = b.loadedSessions.get(sid);
        if (loaded) {
          loaded.transcript.messages.push(
            { id: `msg-${loaded.transcript.messages.length + 1}`, role: "user", text: promptOpts.text },
            {
              id: `msg-${loaded.transcript.messages.length + 2}`,
              role: "assistant",
              blocks: [{ type: "prose", markdown: `Agy handled: ${promptOpts.text}` }],
            },
          );
          b.emit("session_event", {
            type: "turn_done",
            sessionId: sid,
            provider: "agy",
            stopReason: "end_turn",
            usage: { inputTokens: 1500, cachedReadTokens: 0, outputTokens: 200, totalTokens: 1700 },
          });
        }
      },
    });

    const mockOpenCode = makeMockBridge("opencode", {
      canDelete: true,
      sessionIdQueue: ["ses_oc_seg_1"],
      catalog: {
        provider: "opencode",
        enabled: true,
        connected: true,
        capabilities: { delete: true, loadSession: true },
        configOptions: [
          {
            id: "model",
            category: "model",
            currentValue: "openrouter/x-ai/grok-4",
            options: [{ value: "openrouter/x-ai/grok-4", name: "Grok 4" }],
          },
        ],
      },
      onSendPrompt: async (b, sid, promptOpts) => {
        const loaded = b.loadedSessions.get(sid);
        if (loaded) {
          loaded.transcript.messages.push(
            { id: `msg-${loaded.transcript.messages.length + 1}`, role: "user", text: promptOpts.text },
            {
              id: `msg-${loaded.transcript.messages.length + 2}`,
              role: "assistant",
              blocks: [{ type: "prose", markdown: `Grok replied: ${promptOpts.text}` }],
            },
          );
          b.emit("session_event", {
            type: "turn_done",
            sessionId: sid,
            provider: "opencode",
            stopReason: "end_turn",
            usage: { used: 3000, size: 128000, cost: { amount: 0.014, currency: "USD" } },
          });
        }
      },
    });

    const fakeWatcher = new EventEmitter();
    fakeWatcher.subscribe = () => {};
    fakeWatcher.unsubscribe = () => {};
    fakeWatcher.closeAll = () => {};

    app = createAppServer({
      host: "127.0.0.1",
      port: 0,
      configDir: cfgDir,
      geminiRoot,
      projectsDir,
      auth,
      acpBridge: mockAgy,
      opencodeBridge: mockOpenCode,
      enableOpenCodeInTest: true,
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

    // 1. Start initial Antigravity session with one turn
    const cRes = await fetch(`${base}/api/sessions`, {
      method: "POST",
      headers,
      body: JSON.stringify({ provider: "agy", cwd: workDir }),
    });
    assert.equal(cRes.status, 201);
    const createdRoot = await cRes.json();
    assert.equal(createdRoot.sessionId, "agy-seg-0");

    const p0Res = await fetch(`${base}/api/sessions/agy-seg-0/prompt`, {
      method: "POST",
      headers,
      body: JSON.stringify({ text: "Initial Gemini analysis" }),
    });
    assert.equal(p0Res.status, 202);

    // 2. Preview handoff to OpenCode Grok 4
    const prevRes = await fetch(`${base}/api/sessions/agy-seg-0/handoff/preview`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        targetProvider: "opencode",
        targetModel: "openrouter/x-ai/grok-4",
        toModelLabel: "Grok 4",
        mode: "balanced",
      }),
    });
    assert.equal(prevRes.status, 200);
    const prev = await prevRes.json();
    assert.match(prev.markdown, /Initial Gemini analysis/);
    assert.ok(prev.stats.estTokens > 0);
    assert.equal(prev.costEstimate.costKind, "pending_live");

    // 3. Switch to OpenCode on next prompt -> creates segment 1, sends envelope, collapses sidebar to 1 row
    const sw1Res = await fetch(`${base}/api/sessions/agy-seg-0/prompt`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        text: "Continue on Grok",
        pendingSwitch: {
          targetProvider: "opencode",
          model: "openrouter/x-ai/grok-4",
          toModelLabel: "Grok 4",
          mode: "balanced",
        },
      }),
    });
    assert.equal(sw1Res.status, 202);
    const sw1 = await sw1Res.json();
    assert.equal(sw1.switched, true);
    assert.equal(sw1.sessionId, "agy-seg-0");
    assert.equal(sw1.activeSessionId, "ses_oc_seg_1");
    assert.equal(sw1.provider, "opencode");
    assert.equal(sw1.banner.role, "provider_switch");

    const ocPromptCall = mockOpenCode.calls.find((c) => c.fn === "sendPrompt");
    assert.equal(ocPromptCall.args.promptOpts.text, "Continue on Grok");
    assert.match(ocPromptCall.args.promptOpts.handoffEnvelope, /^<agyremote_handoff from="agy" to="opencode">/);

    // Sidebar lists ONE collapsed thread row (NOT 2 separate sessions)
    const list1 = await (await fetch(`${base}/api/sessions`, { headers })).json();
    assert.equal(list1.sessions.length, 1);
    assert.equal(list1.sessions[0].sessionId, "agy-seg-0");
    assert.equal(list1.sessions[0].provider, "opencode");
    assert.equal(list1.sessions[0].segmentCount, 2);
    assert.equal(list1.sessions[0].canDelete, false);

    // Unified history has seg0 turns + switch-1 banner (with live $0.014 cost) + seg1 turns
    const hist1 = await (await fetch(`${base}/api/sessions/agy-seg-0/history`, { headers })).json();
    const banner1 = hist1.messages.find((m) => m.id === "switch-1");
    assert.equal(banner1.role, "provider_switch");
    assert.equal(banner1.costRecorded, true);
    assert.equal(banner1.actualCostUsd, 0.014);
    assert.ok(hist1.messages.some((m) => m.id === "seg1:msg-1" && m.text === "Continue on Grok"));

    // Simulate idle TTL eviction on active OpenCode segment: /history returns activeModelId & loaded configOptions,
    // /resume & /config auto-load the evicted segment, and /catalog falls back when cwd does not exist on disk
    const evictedSampleOpts = [
      {
        id: "model",
        category: "model",
        currentValue: "openrouter/x-ai/grok-4",
        options: [{ value: "openrouter/x-ai/grok-4", name: "Grok 4" }],
      },
    ];
    mockOpenCode.loadSession = async ({ sessionId, cwd, force, limit }) => {
      mockOpenCode.calls.push({ fn: "loadSession", args: { sessionId, cwd, force, limit } });
      const reloaded = {
        sessionId,
        provider: "opencode",
        cwd: cwd || workDir,
        title: "Reloaded OpenCode Segment",
        messages: [
          { id: "msg-1", role: "user", text: "Continue on Grok" },
          { id: "msg-2", role: "assistant", blocks: [{ type: "prose", markdown: "Grok replied: Continue on Grok" }] },
        ],
        configOptions: evictedSampleOpts,
        transcript: {
          sessionId,
          cwd: cwd || workDir,
          title: "Reloaded OpenCode Segment",
          provider: "opencode",
          messages: [
            { id: "msg-1", role: "user", text: "Continue on Grok" },
            { id: "msg-2", role: "assistant", blocks: [{ type: "prose", markdown: "Grok replied: Continue on Grok" }] },
          ],
          configOptions: evictedSampleOpts,
        },
        acpAttached: true,
        busy: false,
        awaitingProceed: false,
        messageQueue: [],
      };
      mockOpenCode.loadedSessions.set(sessionId, reloaded);
      return mockOpenCode.getSessionPage(sessionId, { limit });
    };

    mockOpenCode.loadedSessions.delete("ses_oc_seg_1");
    mockOpenCode.calls.length = 0;
    const evictedHistSnap = await (await fetch(`${base}/api/sessions/agy-seg-0/history`, { headers })).json();
    assert.equal(evictedHistSnap.activeModelId, "openrouter/x-ai/grok-4");
    assert.equal(evictedHistSnap.acpAttached, false);

    // Without snapshot on disk, collectSegmentMessages loads the evicted active segment and buildUnifiedHistoryPage picks up its configOptions
    fs.unlinkSync(path.join(cfgDir, "handoffs", "seg_ses_oc_seg_1.json"));
    mockOpenCode.calls.length = 0;
    const evictedHistLoaded = await (await fetch(`${base}/api/sessions/agy-seg-0/history`, { headers })).json();
    assert.equal(evictedHistLoaded.activeModelId, "openrouter/x-ai/grok-4");
    assert.equal(evictedHistLoaded.acpAttached, true);
    assert.equal(evictedHistLoaded.configOptions.length, 1);
    assert.equal(evictedHistLoaded.configOptions[0].currentValue, "openrouter/x-ai/grok-4");

    mockOpenCode.loadedSessions.delete("ses_oc_seg_1");
    mockOpenCode.calls.length = 0;
    const evictedResumeRes = await fetch(`${base}/api/sessions/agy-seg-0/resume`, {
      method: "POST",
      headers,
      body: JSON.stringify({ provider: "opencode" }),
    });
    assert.equal(evictedResumeRes.status, 200);
    assert.deepEqual(
      mockOpenCode.calls.map((c) => c.fn),
      ["loadSession", "resumeSession"],
    );

    mockOpenCode.loadedSessions.delete("ses_oc_seg_1");
    mockOpenCode.calls.length = 0;
    const evictedCfgRes = await fetch(`${base}/api/sessions/agy-seg-0/config`, {
      method: "POST",
      headers,
      body: JSON.stringify({ configId: "model", value: "openrouter/x-ai/grok-4", provider: "opencode" }),
    });
    assert.equal(evictedCfgRes.status, 200);
    assert.deepEqual(
      mockOpenCode.calls.map((c) => c.fn),
      ["loadSession", "setConfigOption"],
    );

    mockOpenCode.calls.length = 0;
    const badCwdCatRes = await fetch(
      `${base}/api/providers/opencode/catalog?cwd=${encodeURIComponent(path.join(tmp, "does-not-exist"))}`,
      { headers },
    );
    assert.equal(badCwdCatRes.status, 200);
    const catCall = mockOpenCode.calls.find((c) => c.fn === "getCatalog");
    assert.ok(catCall);
    assert.notEqual(catCall.args.cwd, path.join(tmp, "does-not-exist"));

    // 4. Preview switching back OpenCode -> Antigravity: expects reuse + delta brief (only OpenCode turns)
    const prev2Res = await fetch(`${base}/api/sessions/agy-seg-0/handoff/preview`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        targetProvider: "agy",
        targetModel: "gemini-4-neon",
        targetEffort: "high",
        toModelLabel: "Gemini 4 Neon",
        mode: "compact",
      }),
    });
    assert.equal(prev2Res.status, 200);
    const prev2 = await prev2Res.json();
    assert.equal(prev2.willReuseSession, true);
    assert.equal(prev2.isDelta, true);
    assert.match(prev2.markdown, /Delta Update/);
    assert.match(prev2.markdown, /Continue on Grok/);
    assert.equal(prev2.markdown.includes("Initial Gemini analysis"), false);

    // 5. Switch back OpenCode -> Antigravity -> REUSES agy-seg-0 (no second agy session created!)
    mockAgy.calls.length = 0;
    const sw2Res = await fetch(`${base}/api/sessions/agy-seg-0/prompt`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        text: "Back to Gemini",
        pendingSwitch: {
          targetProvider: "agy",
          model: "gemini-4-neon",
          effort: "high",
          toModelLabel: "Gemini 4 Neon",
          mode: "compact",
        },
      }),
    });
    assert.equal(sw2Res.status, 202);
    const sw2 = await sw2Res.json();
    assert.equal(sw2.activeSessionId, "agy-seg-0");
    assert.equal(sw2.reusedSession, true);
    assert.equal(sw2.provider, "agy");
    assert.equal(mockAgy.calls.some((c) => c.fn === "createSession"), false);
    assert.equal(mockAgy.calls.some((c) => c.fn === "resumeSession" && c.args.sessionId === "agy-seg-0"), true);
    const agyReusePrompt = mockAgy.calls.find((c) => c.fn === "sendPrompt");
    assert.match(agyReusePrompt.args.promptOpts.handoffEnvelope, /Delta Update/);
    assert.match(agyReusePrompt.args.promptOpts.handoffEnvelope, /Continue on Grok/);
    assert.equal(agyReusePrompt.args.promptOpts.handoffEnvelope.includes("Initial Gemini analysis"), false);

    const list2 = await (await fetch(`${base}/api/sessions`, { headers })).json();
    assert.equal(list2.sessions.length, 1);
    assert.equal(list2.sessions[0].sessionId, "agy-seg-0");
    assert.equal(list2.sessions[0].activeSessionId, "agy-seg-0");
    assert.equal(list2.sessions[0].provider, "agy");
    assert.equal(list2.sessions[0].segmentCount, 3);
    assert.deepEqual(list2.sessions[0].providers, ["agy", "opencode"]);

    const hist2 = await (await fetch(`${base}/api/sessions/agy-seg-0/history`, { headers })).json();
    assert.deepEqual(
      hist2.messages.map((m) => m.role),
      ["user", "assistant", "provider_switch", "user", "assistant", "provider_switch", "user", "assistant"],
    );
    assert.equal(hist2.messages[0].text, "Initial Gemini analysis");
    assert.equal(hist2.messages[3].text, "Continue on Grok");
    assert.equal(hist2.messages[5].id, "switch-2");
    assert.equal(hist2.messages[5].reusedSession, true);
    assert.equal(hist2.messages[5].costRecorded, true);
    assert.ok(hist2.messages[5].actualCostUsd > 0);
    assert.ok(hist2.messages[6].id.startsWith("seg2:"));
    assert.equal(hist2.messages[6].text, "Back to Gemini");

    // 6. Hop 3: Antigravity -> OpenCode again REUSES ses_oc_seg_1 (still only 1 agy + 1 opencode session!)
    mockOpenCode.calls.length = 0;
    const sw3Res = await fetch(`${base}/api/sessions/agy-seg-0/prompt`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        text: "Back to Grok again",
        pendingSwitch: {
          targetProvider: "opencode",
          model: "openrouter/x-ai/grok-4",
          toModelLabel: "Grok 4",
          mode: "compact",
        },
      }),
    });
    assert.equal(sw3Res.status, 202);
    const sw3 = await sw3Res.json();
    assert.equal(sw3.activeSessionId, "ses_oc_seg_1");
    assert.equal(sw3.reusedSession, true);
    assert.equal(mockOpenCode.calls.some((c) => c.fn === "createSession"), false);
    const ocReusePrompt = mockOpenCode.calls.find((c) => c.fn === "sendPrompt");
    assert.match(ocReusePrompt.args.promptOpts.handoffEnvelope, /Delta Update/);
    assert.match(ocReusePrompt.args.promptOpts.handoffEnvelope, /Back to Gemini/);
    assert.equal(ocReusePrompt.args.promptOpts.handoffEnvelope.includes("Continue on Grok"), false);

    const hist3 = await (await fetch(`${base}/api/sessions/agy-seg-0/history`, { headers })).json();
    assert.deepEqual(
      hist3.messages.map((m) => m.role),
      [
        "user",
        "assistant",
        "provider_switch",
        "user",
        "assistant",
        "provider_switch",
        "user",
        "assistant",
        "provider_switch",
        "user",
        "assistant",
      ],
    );
    assert.equal(hist3.messages[8].id, "switch-3");
    assert.equal(hist3.messages[8].reusedSession, true);
    assert.ok(hist3.messages[9].id.startsWith("seg3:"));
    assert.equal(hist3.messages[9].text, "Back to Grok again");

    // 7. Fallback safety: if resuming prior agy session throws, createSession is called with a FULL (non-delta) brief
    mockAgy.resumeSession = async () => {
      throw new Error("Prior session missing");
    };
    mockAgy.calls.length = 0;
    const sw4Res = await fetch(`${base}/api/sessions/agy-seg-0/prompt`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        text: "Fallback to fresh Gemini",
        pendingSwitch: {
          targetProvider: "agy",
          model: "gemini-4-neon",
          effort: "high",
          toModelLabel: "Gemini 4 Neon",
          mode: "balanced",
          handoffMarkdown: "# Conversation Handoff Brief (Delta Update)\nStale preview delta",
        },
      }),
    });
    assert.equal(sw4Res.status, 202);
    const sw4 = await sw4Res.json();
    assert.equal(sw4.activeSessionId, "agy-seg-2");
    assert.equal(sw4.reusedSession, false);
    assert.equal(mockAgy.calls.some((c) => c.fn === "createSession"), true);
    const agyFallbackPrompt = mockAgy.calls.find((c) => c.fn === "sendPrompt");
    assert.equal(agyFallbackPrompt.args.promptOpts.handoffEnvelope.includes("Delta Update"), false);
    assert.match(agyFallbackPrompt.args.promptOpts.handoffEnvelope, /Initial Gemini analysis/);
    assert.match(agyFallbackPrompt.args.promptOpts.handoffEnvelope, /Back to Grok again/);

    // Mixed thread cannot be hard-deleted (returns 400)
    const delMixedRes = await fetch(`${base}/api/sessions/agy-seg-0`, { method: "DELETE", headers });
    assert.equal(delMixedRes.status, 400);
  } finally {
    if (app) await app.shutdown();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("server.js main() boots cleanly via registry.getProvider('agy') and spoke_agent uses getProvider", async () => {
  const serverPath = fileURLToPath(new URL("../server.js", import.meta.url));
  const spokeAgentPath = fileURLToPath(new URL("../lib/spoke_agent.js", import.meta.url));

  const serverSrc = fs.readFileSync(serverPath, "utf8");
  const spokeSrc = fs.readFileSync(spokeAgentPath, "utf8");
  assert.equal(serverSrc.includes(".getBridge"), false);
  assert.equal(spokeSrc.includes(".getBridge"), false);
  assert.match(serverSrc, /registry\.getProvider\("agy"\)\?\.refreshCliModelsCatalog\?\.\(\)/);
  assert.match(spokeSrc, /agent\.registry\?\.getProvider\?\.\("agy"\)\?\.refreshCliModelsCatalog\?\.\(\)/);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-main-"));
  const cfgDir = path.join(tmp, "config");
  fs.mkdirSync(cfgDir, { recursive: true });
  fs.writeFileSync(
    path.join(cfgDir, "config.json"),
    JSON.stringify({ agyBin: "/nonexistent-agy-bin", opencodeEnabled: false }),
    "utf8",
  );

  let child = null;
  try {
    let stdout = "";
    let stderr = "";
    child = spawn(process.execPath, [serverPath], {
      env: {
        ...process.env,
        HOME: tmp,
        AGYREMOTE_CONFIG_DIR: cfgDir,
        AGYREMOTE_AGY_BIN: "/nonexistent-agy-bin",
        HOST: "127.0.0.1",
        PORT: "0",
        ...(process.platform !== "win32" ? { PATH: "" } : {}),
      },
      stdio: ["ignore", "pipe", "pipe"],
    });

    const listeningMarker = "AgyRemote listening at http://127.0.0.1:";
    const exitPromise = new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", (code, signal) => resolve({ code, signal }));
    });

    await new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new Error(`Timed out waiting for server.js startup.\nstdout:\n${stdout}\nstderr:\n${stderr}`));
      }, 10_000);

      child.stdout.on("data", (chunk) => {
        stdout += chunk.toString("utf8");
        if (!settled && stdout.includes(listeningMarker)) {
          settled = true;
          clearTimeout(timer);
          resolve();
        }
      });
      child.stderr.on("data", (chunk) => {
        stderr += chunk.toString("utf8");
      });
      exitPromise.then(
        ({ code, signal }) => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            reject(new Error(`server.js exited prematurely (code=${code}, signal=${signal}).\nstdout:\n${stdout}\nstderr:\n${stderr}`));
          }
        },
        (err) => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            reject(err);
          }
        },
      );
    });

    assert.equal(stderr.includes("TypeError"), false);
    assert.equal(stderr.includes("getBridge"), false);

    child.kill("SIGTERM");
    const { code } = await exitPromise;
    assert.equal(code, 0);
    child = null;
  } finally {
    if (child && child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
    }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
