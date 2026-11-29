import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import readline from "node:readline";
import { AcpBridge, matchesAllowlist } from "../lib/acp_bridge.js";
import { ChatModelStore } from "../lib/model_state.js";
import { readTranscriptPageFromDisk } from "../lib/transcript_reader.js";

function createFakeAcpChild() {
  const child = new EventEmitter();
  child.pid = 42424;
  child.killed = false;
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.kill = () => {
    child.killed = true;
    child.emit("exit", 0, "SIGTERM");
  };

  let curModel = "gemini-4-neon";
  let curEffort = "high";
  let curMode = "default";
  const buildConfigOptions = () => {
    const opts = [
      { id: "model", currentValue: curModel, options: [] },
      { id: "mode", currentValue: curMode, options: [] },
    ];
    if (!curModel.startsWith("gemini-pro-orchestrator") && curModel !== "gpt-oss-120b-medium") {
      opts.splice(1, 0, {
        id: "thought_level",
        currentValue: curEffort,
        options: [
          { value: "low", name: "Low" },
          { value: "medium", name: "Medium" },
          { value: "high", name: "High" },
        ],
      });
    }
    return opts;
  };

  const sentToChild = [];
  const rl = readline.createInterface({ input: child.stdin });
  rl.on("line", (line) => {
    if (!line.trim()) return;
    const msg = JSON.parse(line);
    sentToChild.push(msg);
    if (msg.method === "initialize") {
      child.stdout.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id: msg.id,
          result: { protocolVersion: 1, agentInfo: { name: "Mock ACP", version: "1.5.19" } },
        }) + "\n",
      );
    } else if (msg.method === "session/new") {
      curModel = "gemini-4-neon";
      curEffort = "high";
      curMode = "default";
      child.stdout.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            sessionId: `fake-sess-${msg.id}`,
            configOptions: buildConfigOptions(),
          },
        }) + "\n",
      );
    } else if (msg.method === "session/resume") {
      // Simulate upstream agy acp 1.5.19 resetting resumed chats to gemini-4-neon / high / default
      curModel = "gemini-4-neon";
      curEffort = "high";
      curMode = "default";
      child.stdout.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            sessionId: msg.params.sessionId,
            configOptions: buildConfigOptions(),
          },
        }) + "\n",
      );
    } else if (msg.method === "session/set_config_option") {
      if (msg.params.configId === "model") curModel = msg.params.value;
      if (msg.params.configId === "thought_level") curEffort = msg.params.value;
      if (msg.params.configId === "mode") curMode = msg.params.value;
      if (msg.params.configId === "thought_level" && curModel.startsWith("gemini-pro-orchestrator")) {
        child.stdout.write(
          JSON.stringify({
            jsonrpc: "2.0",
            id: msg.id,
            error: { code: -32602, message: "thought_level not offered for Orchestrator" },
          }) + "\n",
        );
        return;
      }
      child.stdout.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id: msg.id,
          result: { configOptions: buildConfigOptions() },
        }) + "\n",
      );
    } else if (msg.method === "session/prompt") {
      const promptText = msg.params?.prompt?.[0]?.text || "";
      if (promptText.startsWith("NoPerm:") || promptText.startsWith("/plan NoPerm:")) {
        child.stdout.write(
          JSON.stringify({
            jsonrpc: "2.0",
            method: "session/update",
            params: {
              sessionId: msg.params.sessionId,
              update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `Reply:${curModel}:${curEffort}:${curMode}` } },
            },
          }) + "\n",
        );
        const promptResult = { stopReason: "end_turn" };
        if (promptText.includes("WithAcpUsage")) {
          promptResult.usage = {
            inputTokens: 12000,
            cachedReadTokens: 8000,
            outputTokens: 350,
            totalTokens: 20350,
          };
        }
        child.stdout.write(
          JSON.stringify({
            jsonrpc: "2.0",
            id: msg.id,
            result: promptResult,
          }) + "\n",
        );
        return;
      }
      child.stdout.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 9001,
          method: "session/request_permission",
          params: {
            sessionId: msg.params.sessionId,
            toolCall: {
              toolCallId: "tc-perm",
              name: "run_command",
              kind: "execute",
              args: { CommandLine: "echo hi" },
            },
            options: [
              { optionId: "allow_once", name: "Allow once", kind: "allow_once" },
              { optionId: "reject_once", name: "Deny", kind: "reject_once" },
            ],
          },
        }) + "\n",
      );
      child._activePromptRpcId = msg.id;
      child._activeSessId = msg.params.sessionId;
    } else if (msg.id === 9001) {
      child.stdout.write(
        JSON.stringify({
          jsonrpc: "2.0",
          method: "session/update",
          params: {
            sessionId: child._activeSessId,
            update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Done." } },
          },
        }) + "\n",
      );
      child.stdout.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id: child._activePromptRpcId,
          result: { stopReason: "end_turn" },
        }) + "\n",
      );
    }
  });

  child.stdin.on("finish", () => {
    setImmediate(() => child.emit("exit", 0, null));
  });

  return { child, sentToChild };
}

test("matchesAllowlist safely permits configured prefixes and blocks shell chaining", () => {
  const rules = ["command(npm test)", "read_file(src/)"];
  assert.ok(
    matchesAllowlist(
      { name: "run_command", kind: "execute", args: { CommandLine: "npm test -- --watch" } },
      rules,
      "/repo",
    ),
  );
  assert.equal(
    matchesAllowlist(
      { name: "run_command", kind: "execute", args: { CommandLine: "npm test && rm -rf /" } },
      rules,
      "/repo",
    ),
    false,
  );
  assert.ok(
    matchesAllowlist(
      { name: "read_file", kind: "read", args: { Path: "/repo/src/index.js" } },
      rules,
      "/repo",
    ),
  );
});

test("AcpBridge handles session/new, session/resume, orchestrator effort skip, and delta streaming", async () => {
  const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-acptest-1-"));
  const { child, sentToChild } = createFakeAcpChild();
  const cfg = {
    agyBin: "agy",
    processPerSession: true,
    sandbox: true,
    defaultCwd: "/home/ryankim/Projects/agyremote",
    defaultModel: "gemini-pro-orchestrator-neon",
    defaultEffort: "xhigh",
    defaultMode: "default",
    allowlist: [],
  };
  const bridge = new AcpBridge(() => cfg, {
    spawnFn: () => child,
    chatModelStore: new ChatModelStore({ configDir: cfgDir }),
  });

  try {
    // 1. Creating an Orchestrator session does NOT send thought_level RPC and omits thought_level
    const sess = await bridge.createSession({ cwd: cfg.defaultCwd });
    assert.ok(sess.sessionId.startsWith("fake-sess-"));
    assert.equal(
      sess.configOptions.some((o) => o.id === "thought_level"),
      false,
    );
    assert.equal(
      sentToChild.some(
        (m) => m.method === "session/set_config_option" && m.params.configId === "thought_level",
      ),
      false,
    );

    // 2. Switching to resumeSession works cleanly
    const resumed = await bridge.resumeSession({ sessionId: "existing-sess", cwd: cfg.defaultCwd });
    assert.equal(resumed.acpAttached, true);

    // 3. Delta streaming emits tailMessage cleanly
    const permPromise = new Promise((resolve) => {
      bridge.on("session_event", (ev) => {
        if (ev.type === "permission_request") resolve(ev.request);
      });
    });
    const donePromise = new Promise((resolve) => {
      bridge.on("session_event", (ev) => {
        if (ev.type === "turn_done") resolve(ev);
      });
    });

    await bridge.sendPrompt(sess.sessionId, { text: "Run echo" });
    const permReq = await permPromise;
    bridge.resolvePermission(permReq.requestId, { optionId: "allow_once" });
    const doneEv = await donePromise;

    assert.equal(doneEv.stopReason, "end_turn");
    assert.equal(doneEv.messageCount, 2);
    assert.equal(doneEv.tailMessage.blocks[0].markdown, "Done.");

    await bridge.shutdown();
  } finally {
    fs.rmSync(cfgDir, { recursive: true, force: true });
  }
});

test("AcpBridge evicts oldest idle session beyond maxLoadedSessions and expires idle TTL", async () => {
  const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-acptest-2-"));
  const { child } = createFakeAcpChild();
  const cfg = {
    agyBin: "agy",
    processPerSession: true,
    sandbox: true,
    defaultCwd: "/home/ryankim/Projects/agyremote",
    defaultModel: "gemini-4-neon",
    defaultEffort: "high",
    defaultMode: "default",
    allowlist: [],
  };
  const bridge = new AcpBridge(() => cfg, {
    spawnFn: () => child,
    chatModelStore: new ChatModelStore({ configDir: cfgDir }),
    maxLoadedSessions: 2,
    idleSessionTtlMs: 80,
    reapIntervalMs: 30,
  });

  try {
    const detached = [];
    bridge.on("session_event", (ev) => {
      if (ev.type === "session_detached") detached.push(ev);
    });

    const s1 = await bridge.createSession({ cwd: cfg.defaultCwd });
    const s2 = await bridge.createSession({ cwd: cfg.defaultCwd });
    assert.equal(bridge.loadedSessions.size, 2);

    // 3rd session evicts oldest idle (s1) via LRU
    const s3 = await bridge.createSession({ cwd: cfg.defaultCwd });
    assert.equal(bridge.loadedSessions.size, 2);
    assert.ok(!bridge.loadedSessions.has(s1.sessionId));
    assert.ok(detached.some((d) => d.sessionId === s1.sessionId && d.reason === "lru_evicted"));

    // Wait for idle timeout reaper to evict s2 & s3
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(bridge.loadedSessions.size, 0);
    assert.ok(detached.some((d) => d.sessionId === s2.sessionId && d.reason === "idle_timeout"));
    assert.ok(detached.some((d) => d.sessionId === s3.sessionId && d.reason === "idle_timeout"));

    await bridge.shutdown();
  } finally {
    fs.rmSync(cfgDir, { recursive: true, force: true });
  }
});

test("AcpBridge recalls per-chat model across resume and orchestrates two-phase plan/proceed lifecycle", async () => {
  const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-acptest-3-"));
  const geminiRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-gemini-3-"));
  const store = new ChatModelStore({ configDir: cfgDir });
  const { child, sentToChild } = createFakeAcpChild();
  const cfg = {
    agyBin: "agy",
    processPerSession: true,
    sandbox: true,
    defaultCwd: "/home/ryankim/Projects/agyremote",
    defaultModel: "gemini-4-neon",
    defaultEffort: "high",
    defaultMode: "default",
    allowlist: ["command(echo hi)"],
  };

  try {
    // Pre-persist single model selection for recall-sess
    store.set("recall-sess", {
      kind: "single",
      model: "claude-sonnet-5-5",
      effort: "low",
      userMode: "accept-edits",
    }, { geminiRoot });

    const bridge = new AcpBridge(() => cfg, {
      spawnFn: () => child,
      geminiRoot,
      chatModelStore: store,
    });

    // 1. resumeSession re-applies recalled modelState inside inFlightAttach before resolving
    const resumed = await bridge.resumeSession({ sessionId: "recall-sess", cwd: cfg.defaultCwd });
    assert.equal(resumed.modelState.kind, "single");
    assert.equal(resumed.configOptions.find((o) => o.id === "model").currentValue, "claude-sonnet-5-5");
    assert.equal(resumed.configOptions.find((o) => o.id === "thought_level").currentValue, "low");
    assert.equal(resumed.configOptions.find((o) => o.id === "mode").currentValue, "accept-edits");

    // 2. Switch to Two-Phase Orchestrator (keeps userMode = "accept-edits", forces ACP mode="plan" in plan phase)
    const orchRes = await bridge.setSessionModelState("recall-sess", {
      kind: "orchestrator",
      orchestrator: {
        planner: { model: "gemini-4-carbon", effort: "medium" },
        executor: { model: "claude-opus-5-5", effort: "high" },
        phase: "plan",
      },
    });
    assert.equal(orchRes.modelState.kind, "orchestrator");
    assert.equal(orchRes.modelState.userMode, "accept-edits");
    assert.equal(orchRes.configOptions.find((o) => o.id === "model").currentValue, "gemini-4-carbon");
    assert.equal(orchRes.configOptions.find((o) => o.id === "thought_level").currentValue, "medium");
    assert.equal(orchRes.configOptions.find((o) => o.id === "mode").currentValue, "plan");
    // Sidecar must preserve kind=orchestrator & userMode=accept-edits despite internal mode="plan"
    assert.equal(store.get("recall-sess").kind, "orchestrator");
    assert.equal(store.get("recall-sess").userMode, "accept-edits");

    // 3. In plan phase, matching allowlist run_command("echo hi") is NOT auto-approved (prompts user instead)
    const events = [];
    const done1 = new Promise((resolve) => {
      const h = (ev) => {
        events.push(ev);
        if (ev.type === "turn_done") {
          bridge.off("session_event", h);
          resolve(ev);
        }
      };
      bridge.on("session_event", h);
    });
    const permReqP = new Promise((resolve) => {
      const h = (ev) => {
        if (ev.type === "permission_request") {
          bridge.off("session_event", h);
          resolve(ev.request);
        }
      };
      bridge.on("session_event", h);
    });
    await bridge.sendPrompt("recall-sess", { text: "Check plan phase guard" });
    const req1 = await permReqP;
    bridge.resolvePermission(req1.requestId, { optionId: "allow_once" });
    const evDone1 = await done1;
    assert.equal(evDone1.awaitingProceed, true);
    assert.equal(events.some((e) => e.type === "permission_auto_approved"), false);

    // Wait briefly to verify zero blind auto-send prompts fired after turn_done
    await new Promise((r) => setTimeout(r, 40));
    const promptsSoFar = sentToChild.filter((m) => m.method === "session/prompt").length;
    assert.equal(promptsSoFar, 1);

    // 4. proceedWithExecutor switches to executor + userMode ("accept-edits") + sends Proceed prompt
    const done2 = new Promise((resolve) => {
      const h = (ev) => {
        if (ev.type === "turn_done") {
          bridge.off("session_event", h);
          resolve(ev);
        }
      };
      bridge.on("session_event", h);
    });
    const autoApprovedP = new Promise((resolve) => {
      const h = (ev) => {
        if (ev.type === "permission_auto_approved") {
          bridge.off("session_event", h);
          resolve(ev);
        }
      };
      bridge.on("session_event", h);
    });
    await bridge.proceedWithExecutor("recall-sess", { cwd: cfg.defaultCwd });
    const autoEv = await autoApprovedP; // execute phase allows allowlisted command again!
    assert.equal(autoEv.rule, "command(echo hi)");
    const evDone2 = await done2;
    assert.equal(evDone2.awaitingProceed, false);
    assert.equal(evDone2.modelState.orchestrator.phase, "execute");
    assert.equal(bridge.getLoadedSession("recall-sess").configOptions.find((o) => o.id === "model").currentValue, "claude-opus-5-5");
    assert.equal(bridge.getLoadedSession("recall-sess").configOptions.find((o) => o.id === "mode").currentValue, "accept-edits");

    // 5. Sticky execute phase persists on follow-up, and /plan switches back to planner
    const done3 = new Promise((resolve) => {
      const h = (ev) => {
        if (ev.type === "turn_done") {
          bridge.off("session_event", h);
          resolve(ev);
        }
      };
      bridge.on("session_event", h);
    });
    await bridge.sendPrompt("recall-sess", { text: "NoPerm: Follow up fix" });
    const evDone3 = await done3;
    assert.equal(evDone3.modelState.orchestrator.phase, "execute");
    assert.equal(evDone3.awaitingProceed, false);

    const done4 = new Promise((resolve) => {
      const h = (ev) => {
        if (ev.type === "turn_done") {
          bridge.off("session_event", h);
          resolve(ev);
        }
      };
      bridge.on("session_event", h);
    });
    await bridge.sendPrompt("recall-sess", { text: "/plan NoPerm: next feature" });
    const evDone4 = await done4;
    assert.equal(evDone4.modelState.orchestrator.phase, "plan");
    assert.equal(store.get("recall-sess").orchestrator.phase, "plan");
    assert.equal(bridge.getLoadedSession("recall-sess").configOptions.find((o) => o.id === "model").currentValue, "gemini-4-carbon");
    assert.equal(bridge.getLoadedSession("recall-sess").configOptions.find((o) => o.id === "mode").currentValue, "plan");
    assert.equal(evDone4.awaitingProceed, true);

    await bridge.shutdown();
  } finally {
    fs.rmSync(cfgDir, { recursive: true, force: true });
    fs.rmSync(geminiRoot, { recursive: true, force: true });
  }
});

test("AcpBridge syncLiveDiskProgress streams mid-turn compaction & usage and normalizes turn_done usage", async () => {
  const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-acptest-live-cfg-"));
  const geminiRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-acptest-live-gem-"));
  const { child } = createFakeAcpChild();
  const cfg = {
    agyBin: "agy",
    processPerSession: true,
    sandbox: false,
    defaultCwd: "/home/ryankim/Projects/agyremote",
    defaultModel: "gemini-4-neon",
    defaultEffort: "high",
    defaultMode: "default",
    allowlist: [],
  };
  const bridge = new AcpBridge(() => cfg, {
    spawnFn: () => child,
    chatModelStore: new ChatModelStore({ configDir: cfgDir }),
    geminiRoot,
  });

  try {
    const created = await bridge.createSession({ cwd: cfg.defaultCwd });
    const sid = created.sessionId;
    const logDir = path.join(geminiRoot, "brain", sid, ".system_generated", "logs");
    fs.mkdirSync(logDir, { recursive: true });
    const logPath = path.join(logDir, "transcript_full.jsonl");

    // 1. Verify ACP res.usage shape { inputTokens, cachedReadTokens, outputTokens } normalizes to { used, size }
    const doneNormP = new Promise((resolve) => {
      const h = (ev) => {
        if (ev.type === "turn_done") {
          bridge.off("session_event", h);
          resolve(ev);
        }
      };
      bridge.on("session_event", h);
    });
    await bridge.sendPrompt(sid, { text: "NoPerm: WithAcpUsage check" });
    const doneNorm = await doneNormP;
    assert.deepEqual(doneNorm.usage, { used: 20350, size: 1048576 });

    // 2. While busy on next turn, simulate disk flushing step usage -> compaction -> post-compaction step
    const events = [];
    const onEvt = (ev) => events.push(ev);
    bridge.on("session_event", onEvt);

    const turnPrompt = "Run diagnostics and fix";
    await bridge.sendPrompt(sid, { text: turnPrompt });
    const sess = bridge.loadedSessions.get(sid);
    assert.equal(sess.busy, true);

    const baseRows = [
      {
        type: "USER_INPUT",
        content: `<USER_REQUEST>\n${turnPrompt}\n</USER_REQUEST>`,
      },
      {
        type: "PLANNER_RESPONSE",
        model: "gemini-pro-orchestrator-neon",
        input_tokens: 50000,
        cache_read_tokens: 490000,
        output_tokens: 1200,
        content: "Checking...",
      },
    ];
    fs.writeFileSync(logPath, baseRows.map((r) => JSON.stringify(r)).join("\n") + "\n");
    const page1 = readTranscriptPageFromDisk(sid, { cwd: cfg.defaultCwd, geminiRoot });
    assert.equal(bridge.syncLiveDiskProgress(sid, page1), true);
    const usageEv = events.find((e) => e.type === "session_update" && e.updateKind === "usage");
    assert.ok(usageEv);
    assert.deepEqual(usageEv.usage, { used: 541200, size: 1048576 });

    // Mid-turn CHECKPOINT before post-compaction PLANNER_RESPONSE -> estimated newTokens + inline block
    const rowsWithCheckpoint = [
      ...baseRows,
      {
        type: "CHECKPOINT",
        input_tokens: 8774,
        cache_read_tokens: 539946,
        output_tokens: 5560,
        created_at: "2026-11-29T01:49:08Z",
        content: "Mid-turn compaction summary",
      },
    ];
    fs.writeFileSync(logPath, rowsWithCheckpoint.map((r) => JSON.stringify(r)).join("\n") + "\n");
    const page2 = readTranscriptPageFromDisk(sid, { cwd: cfg.defaultCwd, geminiRoot });
    assert.equal(bridge.syncLiveDiskProgress(sid, page2), true);
    const compEv1 = events.find((e) => e.type === "session_update" && e.updateKind === "compaction");
    assert.ok(compEv1);
    const compBlks1 = (compEv1.tailMessage.blocks || []).filter((b) => b.type === "compaction");
    assert.equal(compBlks1.length, 1);
    assert.equal(compBlks1[0].manual, false);
    assert.equal(compBlks1[0].oldTokens, 548720);
    assert.equal(compBlks1[0].newTokens, 5560);
    assert.equal(compBlks1[0].newTokensEstimated, true);

    // Next PLANNER_RESPONSE writes -> updates exact measured newTokens in place without duplicating block
    const rowsPostCompaction = [
      ...rowsWithCheckpoint,
      {
        type: "PLANNER_RESPONSE",
        model: "gemini-pro-orchestrator-neon",
        input_tokens: 5948,
        cache_read_tokens: 15349,
        output_tokens: 872,
        content: "Resumed after compaction.",
      },
    ];
    fs.writeFileSync(logPath, rowsPostCompaction.map((r) => JSON.stringify(r)).join("\n") + "\n");
    const page3 = readTranscriptPageFromDisk(sid, { cwd: cfg.defaultCwd, geminiRoot });
    assert.equal(bridge.syncLiveDiskProgress(sid, page3), true);
    const compEvts = events.filter((e) => e.type === "session_update" && e.updateKind === "compaction");
    assert.equal(compEvts.length, 2);
    const compBlks2 = (compEvts[1].tailMessage.blocks || []).filter((b) => b.type === "compaction");
    assert.equal(compBlks2.length, 1);
    assert.equal(compBlks2[0].newTokens, 21297);
    assert.equal(compBlks2[0].newTokensEstimated, false);
    assert.equal(compEvts[1].usage.used, 5948 + 15349 + 872);

    // Finish pending permission so shutdown is clean
    const perm = [...bridge.pendingPermissions.values()][0];
    if (perm) bridge.resolvePermission(perm.requestId, { optionId: "allow_once" });
    await new Promise((r) => setTimeout(r, 30));
    bridge.off("session_event", onEvt);
    await bridge.shutdown();
  } finally {
    fs.rmSync(cfgDir, { recursive: true, force: true });
    fs.rmSync(geminiRoot, { recursive: true, force: true });
  }
});

test("AcpBridge emits session_detached for loaded sessions when child process exits", async () => {
  const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-acptest-exit-"));
  const { child } = createFakeAcpChild();
  const cfg = {
    agyBin: "agy",
    processPerSession: false,
    sandbox: false,
    defaultCwd: "/home/ryankim/Projects/agyremote",
    defaultModel: "gemini-4-neon",
    defaultEffort: "high",
    defaultMode: "default",
    allowlist: [],
  };
  const bridge = new AcpBridge(() => cfg, {
    spawnFn: () => child,
    chatModelStore: new ChatModelStore({ configDir: cfgDir }),
    idleSessionTtlMs: 0,
  });

  try {
    const detached = [];
    bridge.on("session_event", (ev) => {
      if (ev.type === "session_detached") detached.push(ev);
    });

    const sess = await bridge.createSession({ cwd: cfg.defaultCwd });
    const loaded = bridge.loadedSessions.get(sess.sessionId);
    loaded.busy = true;

    // Prevent auto-reconnect respawn inside test cleanup
    bridge.shuttingDown = true;
    child.emit("exit", 1, null);

    assert.equal(bridge.loadedSessions.size, 0);
    assert.ok(
      detached.some(
        (ev) => ev.sessionId === sess.sessionId && ev.reason === "acp_exited" && ev.cwd === cfg.defaultCwd,
      ),
    );
    await bridge.shutdown();
  } finally {
    fs.rmSync(cfgDir, { recursive: true, force: true });
  }
});
