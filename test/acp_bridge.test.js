import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import readline from "node:readline";
import { AcpBridge, matchesAllowlist, parseElicitationForm } from "../lib/acp_bridge.js";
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
      if (promptText.startsWith("GrillMe:")) {
        child._activePromptRpcId = msg.id;
        child._activeSessId = msg.params.sessionId;
        child.stdout.write(
          JSON.stringify({
            jsonrpc: "2.0",
            method: "session/update",
            params: {
              sessionId: msg.params.sessionId,
              update: {
                sessionUpdate: "tool_call",
                toolCallId: "tc-q1",
                name: "ask_question",
                status: "in_progress",
                args: {
                  questions: [
                    { question: "Choose DB", options: ["SQLite (Recommended)", "Postgres"], is_multi_select: false },
                    { question: "Features", options: ["Auth", "Queue"], is_multi_select: true },
                  ],
                },
              },
            },
          }) + "\n",
        );
        child.stdout.write(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 9100,
            method: "elicitation/create",
            params: {
              sessionId: msg.params.sessionId,
              toolCallId: "tc-q1",
              mode: "form",
              message: "Answer questions",
              requestedSchema: {
                type: "object",
                properties: {
                  q1: {
                    type: "string",
                    title: "Choose DB",
                    oneOf: [
                      { const: "1", title: "SQLite (Recommended)" },
                      { const: "2", title: "Postgres" },
                    ],
                  },
                  q1_other: { type: "string", title: "Other" },
                  q2: {
                    type: "array",
                    title: "Features",
                    items: {
                      anyOf: [
                        { const: "1", title: "Auth" },
                        { const: "2", title: "Queue" },
                      ],
                    },
                  },
                  q2_other: { type: "string", title: "Other features" },
                },
              },
            },
          }) + "\n",
        );
        return;
      }
      if (promptText.startsWith("Slow:")) {
        child._activePromptRpcId = msg.id;
        child._activeSessId = msg.params.sessionId;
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
    } else if (msg.method === "session/cancel") {
      if (child._activePromptRpcId) {
        const rpcId = child._activePromptRpcId;
        child._activePromptRpcId = null;
        child.stdout.write(
          JSON.stringify({
            jsonrpc: "2.0",
            id: rpcId,
            result: { stopReason: "cancelled" },
          }) + "\n",
        );
      }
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
    } else if (msg.id === 9100) {
      child._lastElicitationResponse = msg;
      if (child._activePromptRpcId) {
        const rpcId = child._activePromptRpcId;
        const sid = child._activeSessId;
        child._activePromptRpcId = null;
        child.stdout.write(
          JSON.stringify({
            jsonrpc: "2.0",
            method: "session/update",
            params: {
              sessionId: sid,
              update: {
                sessionUpdate: "tool_call_update",
                toolCallId: "tc-q1",
                status: "completed",
              },
            },
          }) + "\n",
        );
        child.stdout.write(
          JSON.stringify({
            jsonrpc: "2.0",
            method: "session/update",
            params: {
              sessionId: sid,
              update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Plan ready." } },
            },
          }) + "\n",
        );
        child.stdout.write(
          JSON.stringify({
            jsonrpc: "2.0",
            id: rpcId,
            result: { stopReason: "end_turn" },
          }) + "\n",
        );
      }
    }
  });

  const finishSlowTurn = (replyText = "Slow done.") => {
    if (!child._activePromptRpcId) return false;
    const rpcId = child._activePromptRpcId;
    const sid = child._activeSessId;
    child._activePromptRpcId = null;
    child.stdout.write(
      JSON.stringify({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: sid,
          update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: replyText } },
        },
      }) + "\n",
    );
    child.stdout.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: rpcId,
        result: { stopReason: "end_turn" },
      }) + "\n",
    );
    return true;
  };

  child.stdin.on("finish", () => {
    setImmediate(() => child.emit("exit", 0, null));
  });

  return { child, sentToChild, finishSlowTurn };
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
    assert.equal(typeof doneEv.durationMs, "number");
    assert.ok(doneEv.durationMs > 0);
    assert.equal(doneEv.tailMessage.durationMs, doneEv.durationMs);

    // applyLiveTurnDurations binds live durationMs to canonical turn-* disk messages without mutating cached inputs
    const cachedDiskTurn = [
      { id: "turn-0-m-0", role: "user", text: "Run echo" },
      { id: "turn-0-m-1", role: "assistant", blocks: [{ type: "prose", markdown: "Done." }] },
    ];
    const enrichedTurn = bridge.applyLiveTurnDurations(sess.sessionId, cachedDiskTurn);
    assert.equal(enrichedTurn[1].durationMs, doneEv.durationMs);
    assert.equal("durationMs" in cachedDiskTurn[1], false);

    // Bound turn-0 duration remains preserved even after another turn appears on disk without durationMs
    const twoTurns = [
      ...cachedDiskTurn,
      { id: "turn-1-m-0", role: "user", text: "Follow up" },
      { id: "turn-1-m-1", role: "assistant", blocks: [{ type: "prose", markdown: "Ok." }] },
    ];
    const enrichedTwo = bridge.applyLiveTurnDurations(sess.sessionId, twoTurns);
    assert.equal(enrichedTwo[1].durationMs, doneEv.durationMs);
    assert.equal(enrichedTwo[3].durationMs, undefined);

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

test("parseElicitationForm parses single-select, multi-select, and paired _other fields", () => {
  const parsed = parseElicitationForm({
    message: "Pick preferences",
    requestedSchema: {
      type: "object",
      required: ["q1"],
      properties: {
        q1: {
          type: "string",
          title: "Choose DB",
          oneOf: [
            { const: "1", title: "SQLite (Recommended)" },
            { const: "2", title: "Postgres" },
          ],
        },
        q1_other: { type: "string", title: "Custom DB", description: "Specify DB engine" },
        q2: {
          type: "array",
          title: "Features",
          items: {
            anyOf: [
              { const: "1", title: "Auth" },
              { const: "2", title: "Queue" },
            ],
          },
        },
        q2_other: { type: "string", title: "Other features" },
        q3: { type: "string", title: "Extra notes" },
      },
    },
  });

  assert.equal(parsed.message, "Pick preferences");
  assert.equal(parsed.questions.length, 3);

  assert.equal(parsed.questions[0].key, "q1");
  assert.equal(parsed.questions[0].otherKey, "q1_other");
  assert.equal(parsed.questions[0].multiSelect, false);
  assert.equal(parsed.questions[0].fieldType, "single");
  assert.equal(parsed.questions[0].required, true);
  assert.equal(parsed.questions[0].otherPlaceholder, "Specify DB engine");
  assert.deepEqual(parsed.questions[0].options, [
    { value: "1", label: "SQLite (Recommended)" },
    { value: "2", label: "Postgres" },
  ]);

  assert.equal(parsed.questions[1].key, "q2");
  assert.equal(parsed.questions[1].otherKey, "q2_other");
  assert.equal(parsed.questions[1].multiSelect, true);
  assert.equal(parsed.questions[1].fieldType, "multi");
  assert.deepEqual(parsed.questions[1].options, [
    { value: "1", label: "Auth" },
    { value: "2", label: "Queue" },
  ]);

  assert.equal(parsed.questions[2].key, "q3");
  assert.equal(parsed.questions[2].otherKey, null);
  assert.equal(parsed.questions[2].fieldType, "text");
});

test("AcpBridge negotiates elicitation capability, handles elicitation/create accept/cancel, and preserves awaitingProceed", async () => {
  const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-acptest-elicit-"));
  const { child, sentToChild } = createFakeAcpChild();
  const cfg = {
    agyBin: "agy",
    processPerSession: false,
    sandbox: false,
    defaultCwd: "/home/ryankim/Projects/agyremote",
    defaultModel: "gemini-pro-orchestrator-neon",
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
    const events = [];
    bridge.on("session_event", (ev) => events.push(ev));

    const sess = await bridge.createSession({ cwd: cfg.defaultCwd });
    const initRpc = sentToChild.find((m) => m.method === "initialize");
    assert.deepEqual(initRpc?.params?.clientCapabilities, { elicitation: { form: {} } });

    await bridge.setSessionModelState(sess.sessionId, {
      kind: "orchestrator",
      orchestrator: {
        planner: { model: "gemini-4-carbon", effort: "medium" },
        executor: { model: "claude-opus-5-5", effort: "high" },
        phase: "plan",
      },
    });

    const qReqPromise = new Promise((resolve) => {
      bridge.on("session_event", (ev) => {
        if (ev.type === "question_request") resolve(ev.request);
      });
    });
    const turnDonePromise = new Promise((resolve) => {
      bridge.on("session_event", (ev) => {
        if (ev.type === "turn_done") resolve(ev);
      });
    });

    await bridge.sendPrompt(sess.sessionId, { text: "GrillMe: design", forcePhase: "plan" });
    const qReq = await qReqPromise;
    assert.equal(qReq.isElicitation, true);
    assert.equal(qReq.toolCallId, "tc-q1");
    assert.equal(qReq.questions.length, 2);

    const loaded = bridge.loadedSessions.get(sess.sessionId);
    const metaBefore = bridge._serializeSessionMeta(loaded);
    assert.equal(metaBefore.pendingQuestions.length, 1);
    assert.equal(metaBefore.pendingQuestions[0].requestId, qReq.requestId);

    const resQ = bridge.resolveQuestion(qReq.requestId, {
      action: "accept",
      content: { q1: "1", q2: ["1", "2"], q2_other: "CLI" },
    });
    assert.equal(resQ.action, "accept");
    assert.deepEqual(resQ.answers, ["SQLite (Recommended)", "Auth, Queue, CLI"]);

    const rpcReply = sentToChild.find((m) => m.id === 9100);
    assert.deepEqual(rpcReply?.result, {
      action: "accept",
      content: { q1: "1", q2: ["1", "2"], q2_other: "CLI" },
    });

    const turnDone = await turnDonePromise;
    assert.equal(turnDone.stopReason, "end_turn");
    assert.equal(turnDone.awaitingProceed, true);

    const resolvedEv = events.find((e) => e.type === "question_resolved" && e.requestId === qReq.requestId);
    assert.ok(resolvedEv);
    assert.deepEqual(resolvedEv.answers, ["SQLite (Recommended)", "Auth, Queue, CLI"]);

    const asstMsgs = loaded.transcript.messages.filter((m) => m.role === "assistant");
    const qBlk = asstMsgs[0].blocks.find((b) => b.type === "question");
    assert.equal(qBlk.resolved, true);
    assert.equal(qBlk.answerText, "Q1: SQLite (Recommended) · Q2: Auth, Queue, CLI");
    assert.equal(bridge._serializeSessionMeta(loaded).pendingQuestions.length, 0);

    // Second turn: cancelTurn cancels pending elicitation/create with { action: "cancel" }
    const qReq2Promise = new Promise((resolve) => {
      bridge.on("session_event", (ev) => {
        if (ev.type === "question_request" && ev.request.requestId !== qReq.requestId) {
          resolve(ev.request);
        }
      });
    });
    const turnCancelPromise = new Promise((resolve) => {
      bridge.on("session_event", (ev) => {
        if (ev.type === "turn_done" && ev.stopReason === "cancelled") resolve(ev);
      });
    });

    await bridge.sendPrompt(sess.sessionId, { text: "GrillMe: again", forcePhase: "plan" });
    const qReq2 = await qReq2Promise;
    await bridge.cancelTurn(sess.sessionId);
    const cancelledDone = await turnCancelPromise;
    assert.equal(cancelledDone.awaitingProceed, false);

    const rpcReplies = sentToChild.filter((m) => m.id === 9100);
    assert.equal(rpcReplies.length, 2);
    assert.deepEqual(rpcReplies[1].result, { action: "cancel" });
    assert.ok(qReq2.requestId);

    await bridge.shutdown();
  } finally {
    fs.rmSync(cfgDir, { recursive: true, force: true });
  }
});

test("AcpBridge queues follow-up prompts FIFO, drains on end_turn, pauses on cancel, and supports remove/clear/send-now", async () => {
  const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-acptest-queue-"));
  const { child, finishSlowTurn } = createFakeAcpChild();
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
    const events = [];
    bridge.on("session_event", (ev) => events.push(ev));

    const sess = await bridge.createSession({ cwd: cfg.defaultCwd });
    await bridge.sendPrompt(sess.sessionId, { text: "Slow: first" });

    // Queue 3 items while busy
    const q1 = await bridge.sendPrompt(sess.sessionId, { text: "NoPerm: second", queueIfBusy: true });
    assert.equal(q1.queued, true);
    assert.equal(q1.queuedMessages.length, 1);

    const q2 = await bridge.sendPrompt(sess.sessionId, { text: "NoPerm: removable", queueIfBusy: true });
    assert.equal(q2.queuedMessages.length, 2);

    const q3 = await bridge.sendPrompt(sess.sessionId, { text: "NoPerm: third", queueIfBusy: true });
    assert.equal(q3.queuedMessages.length, 3);

    // Removing the middle item preserves FIFO order
    const rmRes = bridge.removeQueuedMessage(sess.sessionId, q2.queueItem.id);
    assert.equal(rmRes.removed.text, "NoPerm: removable");
    assert.deepEqual(
      rmRes.queuedMessages.map((x) => x.text),
      ["NoPerm: second", "NoPerm: third"],
    );

    // Wait for initial Slow turn + BOTH auto-drained turns (3 turn_done events total)
    const threeDone = new Promise((resolve) => {
      let count = 0;
      bridge.on("session_event", (ev) => {
        if (ev.type === "turn_done") {
          count += 1;
          if (count === 3) resolve();
        }
      });
    });

    assert.equal(finishSlowTurn("First finished."), true);
    await threeDone;

    const loaded = bridge.loadedSessions.get(sess.sessionId);
    assert.equal(loaded.busy, false);
    assert.equal(loaded.messageQueue.length, 0);
    const userTexts = loaded.transcript.messages.filter((m) => m.role === "user").map((m) => m.text);
    assert.deepEqual(userTexts, ["Slow: first", "NoPerm: second", "NoPerm: third"]);

    // Cancelling a turn pauses remaining queued messages instead of draining them automatically
    await bridge.sendPrompt(sess.sessionId, { text: "Slow: to cancel" });
    const paused1 = await bridge.sendPrompt(sess.sessionId, { text: "NoPerm: send-now target", queueIfBusy: true });
    await bridge.sendPrompt(sess.sessionId, { text: "NoPerm: clear target", queueIfBusy: true });

    const cancelledDoneP = new Promise((resolve) => {
      bridge.on("session_event", (ev) => {
        if (ev.type === "turn_done" && ev.stopReason === "cancelled") resolve(ev);
      });
    });
    await bridge.cancelTurn(sess.sessionId);
    await cancelledDoneP;
    await new Promise((r) => setTimeout(r, 20));

    assert.equal(loaded.messageQueue.length, 2);

    // sendQueuedMessageNow pops item 1 and runs it, then end_turn auto-drains or wait — clearing second first tests clearQueuedMessages!
    const clearBeforeRes = bridge.clearQueuedMessages(sess.sessionId);
    assert.deepEqual(clearBeforeRes.queuedMessages, []);

    // Re-queue on Slow and cancel, then test sendQueuedMessageNow explicitly
    await bridge.sendPrompt(sess.sessionId, { text: "Slow: cancel2" });
    const singlePaused = await bridge.sendPrompt(sess.sessionId, { text: "NoPerm: manual send", queueIfBusy: true });
    const cancelledDone2P = new Promise((resolve) => {
      bridge.on("session_event", (ev) => {
        if (ev.type === "turn_done" && ev.stopReason === "cancelled") {
          resolve(ev);
        }
      });
    });
    await bridge.cancelTurn(sess.sessionId);
    await cancelledDone2P;

    const manualDoneP = new Promise((resolve) => {
      bridge.on("session_event", (ev) => {
        if (ev.type === "turn_done" && ev.tailMessage?.blocks?.some((b) => (b.markdown || "").includes("Reply:"))) {
          const allUsers = loaded.transcript.messages.filter((m) => m.role === "user").map((m) => m.text);
          if (allUsers.includes("NoPerm: manual send")) resolve(ev);
        }
      });
    });
    await bridge.sendQueuedMessageNow(sess.sessionId, singlePaused.queueItem.id);
    await manualDoneP;
    assert.equal(loaded.messageQueue.length, 0);
    assert.ok(events.some((e) => e.type === "queue_updated"));

    await bridge.shutdown();
  } finally {
    fs.rmSync(cfgDir, { recursive: true, force: true });
  }
});

test("AcpBridge supports parameterized generic/opencode provider with getCatalog probe cleanup, category config mapping, deleteSession, and lowercase allowlist", async () => {
  const child = new EventEmitter();
  child.pid = 52525;
  child.killed = false;
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.kill = () => {
    child.killed = true;
    child.emit("exit", 0, "SIGTERM");
  };

  let curModel = "opencode/seaglass-alpha-free";
  let curEffort = "default";
  let curMode = "build";
  let nextNewId = 1;
  const buildConfigOptions = () => [
    {
      id: "model",
      category: "model",
      currentValue: curModel,
      options: [
        { value: "opencode/seaglass-alpha-free", name: "Seaglass Alpha (free)" },
        { value: "openrouter/x-ai/grok-4", name: "Grok 4" },
      ],
    },
    {
      id: "effort",
      category: "thought_level",
      currentValue: curEffort,
      options: [
        { value: "default", name: "Default" },
        { value: "high", name: "High" },
      ],
    },
    {
      id: "mode",
      category: "mode",
      currentValue: curMode,
      options: [
        { value: "build", name: "Build" },
        { value: "plan", name: "Plan" },
      ],
    },
  ];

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
          result: {
            protocolVersion: 1,
            agentInfo: { name: "OpenCode", version: "2.4.2" },
            agentCapabilities: {
              loadSession: true,
              sessionCapabilities: { list: {}, resume: {}, delete: {} },
            },
          },
        }) + "\n",
      );
    } else if (msg.method === "session/new") {
      const sid = `ses_fake_${nextNewId++}`;
      child.stdout.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id: msg.id,
          result: { sessionId: sid, configOptions: buildConfigOptions() },
        }) + "\n",
      );
    } else if (msg.method === "session/set_config_option") {
      if (msg.params.configId === "model") curModel = msg.params.value;
      if (msg.params.configId === "effort") curEffort = msg.params.value;
      if (msg.params.configId === "mode") curMode = msg.params.value;
      child.stdout.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id: msg.id,
          result: { configOptions: buildConfigOptions() },
        }) + "\n",
      );
    } else if (msg.method === "session/delete") {
      child.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: {} }) + "\n");
    }
  });

  const cfg = {
    defaultCwd: "/repo",
    opencodeEnabled: true,
    opencodeBin: "/usr/local/bin/opencode",
    allowlist: [],
  };
  const bridge = new AcpBridge(() => cfg, {
    spawnFn: () => child,
    providerId: "opencode",
    displayName: "OpenCode",
    useDiskTranscripts: false,
    useAntigravityModelState: false,
    isEnabledFn: (c) => Boolean(c.opencodeEnabled),
    buildLaunchSpecFn: (c) => ({
      bin: c.opencodeBin || "opencode",
      args: ["acp"],
      fingerprint: `opencode:${c.opencodeBin || "opencode"}`,
    }),
    idleSessionTtlMs: 0,
  });

  await bridge.ensureStarted();
  const status = bridge.getStatus();
  assert.equal(status.provider, "opencode");
  assert.equal(status.canDelete, true);
  assert.ok(status.capabilities.sessionCapabilities?.delete);

  // getCatalog runs a probe session/new and cleans it up with session/delete
  const catalog = await bridge.getCatalog("/repo");
  assert.equal(catalog.provider, "opencode");
  assert.equal(catalog.configOptions.find((o) => o.id === "model").options.length, 2);
  const probeNewIdx = sentToChild.findIndex((m) => m.method === "session/new");
  const probeDel = sentToChild.find((m, idx) => idx > probeNewIdx && m.method === "session/delete");
  assert.equal(probeDel?.params?.sessionId, "ses_fake_1");

  // createSession maps effort -> configId "effort" via category "thought_level" without ChatModelStore
  const created = await bridge.createSession({
    cwd: "/repo",
    model: "openrouter/x-ai/grok-4",
    effort: "high",
    mode: "plan",
  });
  assert.equal(created.provider, "opencode");
  assert.equal(created.sessionId, "ses_fake_2");
  const setCalls = sentToChild.filter((m) => m.method === "session/set_config_option");
  assert.deepEqual(
    setCalls.map((c) => [c.params.configId, c.params.value]),
    [
      ["model", "openrouter/x-ai/grok-4"],
      ["effort", "high"],
      ["mode", "plan"],
    ],
  );

  // deleteSession issues session/delete and removes loaded session
  const deletedEvents = [];
  bridge.on("session_event", (ev) => {
    if (ev.type === "session_deleted") deletedEvents.push(ev);
  });
  const delRes = await bridge.deleteSession(created.sessionId);
  assert.equal(delRes.ok, true);
  assert.equal(bridge.loadedSessions.has(created.sessionId), false);
  assert.ok(sentToChild.some((m) => m.method === "session/delete" && m.params.sessionId === created.sessionId));
  assert.equal(deletedEvents.length, 1);

  // matchesAllowlist supports OpenCode lowercase command/path and read/bash aliases
  assert.equal(
    matchesAllowlist({ name: "bash", kind: "execute", rawInput: { command: "git status" } }, ["command(git status)"], "/repo"),
    "command(git status)",
  );
  assert.equal(
    matchesAllowlist({ name: "read", kind: "read", rawInput: { path: "/repo/lib/server.js" } }, ["read_file(lib/)"], "/repo"),
    "read_file(lib/)",
  );

  await bridge.shutdown();
});
