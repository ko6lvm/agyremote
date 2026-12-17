import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import readline from "node:readline";
import {
  AcpBridge,
  PERMISSION_POLICY_VALUES,
  QUESTION_POLICY_VALUES,
  isPlanApprovalRequest,
  matchesAllowlist,
  normalizePermissionPolicy,
  parseElicitationForm,
} from "../lib/acp_bridge.js";
import { ChatModelStore } from "../lib/model_state.js";
import { McpStore } from "../lib/mcp_store.js";
import { McpOAuthManager } from "../lib/mcp_oauth.js";
import { McpGateway } from "../lib/mcp_gateway.js";
import { makeLiveMessageId } from "../lib/event_normalizer.js";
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
    defaultCwd: "/home/dev/Projects/agyremote",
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
    defaultCwd: "/home/dev/Projects/agyremote",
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

test("AcpBridge recalls per-chat model across resume, switches preset/single models, and enforces Plan mode guard", async () => {
  const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-acptest-3-"));
  const geminiRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-gemini-3-"));
  const store = new ChatModelStore({ configDir: cfgDir });
  const { child, sentToChild } = createFakeAcpChild();
  const cfg = {
    agyBin: "agy",
    processPerSession: true,
    sandbox: true,
    defaultCwd: "/home/dev/Projects/agyremote",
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

    // 2. Switch to single model in Plan mode (blocks allowlisted run_command("echo hi") from auto-approving)
    const planRes = await bridge.setSessionModelState("recall-sess", {
      kind: "single",
      model: "gemini-4-carbon",
      effort: "medium",
      userMode: "plan",
    });
    assert.equal(planRes.modelState.kind, "single");
    assert.equal(planRes.modelState.userMode, "plan");
    assert.equal(planRes.configOptions.find((o) => o.id === "model").currentValue, "gemini-4-carbon");
    assert.equal(planRes.configOptions.find((o) => o.id === "thought_level").currentValue, "medium");
    assert.equal(planRes.configOptions.find((o) => o.id === "mode").currentValue, "plan");
    assert.equal(store.get("recall-sess").kind, "single");
    assert.equal(store.get("recall-sess").userMode, "plan");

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
    assert.equal("awaitingProceed" in evDone1, false);
    assert.equal(events.some((e) => e.type === "permission_auto_approved"), false);

    // 3. Switch to native Orchestrator preset + accept-edits mode; allowlisted command auto-approves again
    const presetRes = await bridge.setSessionModelState("recall-sess", {
      kind: "preset",
      model: "gemini-pro-orchestrator-neon",
      userMode: "accept-edits",
    });
    assert.equal(presetRes.modelState.kind, "preset");
    assert.equal(presetRes.modelState.model, "gemini-pro-orchestrator-neon");
    assert.equal(presetRes.modelState.userMode, "accept-edits");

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
    await bridge.sendPrompt("recall-sess", { text: "Run command under preset" });
    const autoEv = await autoApprovedP;
    assert.equal(autoEv.rule, "command(echo hi)");
    await done2;
    assert.equal(bridge.getLoadedSession("recall-sess").configOptions.find((o) => o.id === "model").currentValue, "gemini-pro-orchestrator-neon");
    assert.equal(bridge.getLoadedSession("recall-sess").configOptions.find((o) => o.id === "mode").currentValue, "accept-edits");
    assert.equal(sentToChild.filter((m) => m.method === "session/prompt").length, 2);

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
    defaultCwd: "/home/dev/Projects/agyremote",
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
    defaultCwd: "/home/dev/Projects/agyremote",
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

test("AcpBridge negotiates elicitation capability and handles elicitation/create accept/cancel", async () => {
  const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-acptest-elicit-"));
  const { child, sentToChild } = createFakeAcpChild();
  const cfg = {
    agyBin: "agy",
    processPerSession: false,
    sandbox: false,
    defaultCwd: "/home/dev/Projects/agyremote",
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

    await bridge.sendPrompt(sess.sessionId, { text: "GrillMe: design" });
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

    await bridge.sendPrompt(sess.sessionId, { text: "GrillMe: again" });
    const qReq2 = await qReq2Promise;
    await bridge.cancelTurn(sess.sessionId);
    const cancelledDone = await turnCancelPromise;
    assert.equal(cancelledDone.stopReason, "cancelled");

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
    defaultCwd: "/home/dev/Projects/agyremote",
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

  // Without sessionCapabilities.fork, canFork is false and forkSession throws 400
  assert.equal(status.canFork, false);
  await assert.rejects(
    () => bridge.forkSession({ sessionId: created.sessionId, cwd: "/repo" }),
    (err) => err.statusCode === 400,
  );

  await bridge.shutdown();
});

test("AcpBridge advertises canFork when sessionCapabilities.fork is present, calls session/fork + session/load, and handles errors", async () => {
  const child = new EventEmitter();
  child.pid = 42426;
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.kill = () => child.emit("exit", 0, "SIGTERM");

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
              sessionCapabilities: { list: {}, resume: {}, delete: {}, fork: {} },
            },
          },
        }) + "\n",
      );
    } else if (msg.method === "session/fork") {
      if (msg.params.sessionId === "ses_empty") {
        child.stdout.write(
          JSON.stringify({
            jsonrpc: "2.0",
            id: msg.id,
            error: { code: -32602, message: "Invalid params: Cannot fork empty session: ses_empty" },
          }) + "\n",
        );
        return;
      }
      child.stdout.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            sessionId: "ses_fork_1",
            configOptions: [
              { id: "model", category: "model", currentValue: "openrouter/x-ai/grok-4", options: [] },
            ],
          },
        }) + "\n",
      );
    } else if (msg.method === "session/load") {
      const sid = msg.params.sessionId;
      child.stdout.write(
        JSON.stringify({
          jsonrpc: "2.0",
          method: "session/update",
          params: {
            sessionId: sid,
            update: { sessionUpdate: "user_message_chunk", content: { type: "text", text: "Prior prompt" } },
          },
        }) + "\n",
      );
      child.stdout.write(
        JSON.stringify({
          jsonrpc: "2.0",
          method: "session/update",
          params: {
            sessionId: sid,
            update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Prior reply" } },
          },
        }) + "\n",
      );
      child.stdout.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id: msg.id,
          result: { configOptions: [] },
        }) + "\n",
      );
    } else if (msg.method === "session/list") {
      child.stdout.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            sessions: [{ sessionId: "ses_orig", cwd: "/repo", title: "Original OpenCode Chat" }],
          },
        }) + "\n",
      );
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
    buildLaunchSpecFn: (c) => ({ bin: c.opencodeBin || "opencode", args: ["acp"], fingerprint: "opencode" }),
    idleSessionTtlMs: 0,
  });

  await bridge.ensureStarted();
  assert.equal(bridge.getStatus().canFork, true);

  const forked = await bridge.forkSession({ sessionId: "ses_orig", cwd: "/repo" });
  assert.equal(forked.sessionId, "ses_fork_1");
  assert.equal(forked.provider, "opencode");
  assert.equal(forked.forkMode, "native");
  assert.equal(forked.forkedFromSessionId, "ses_orig");
  assert.equal(forked.canFork, true);
  assert.equal(forked.messages.length, 2);
  assert.equal(forked.messages[0].text, "Prior prompt");
  assert.equal(forked.configOptions[0].currentValue, "openrouter/x-ai/grok-4");
  assert.ok(sentToChild.some((m) => m.method === "session/fork" && m.params.sessionId === "ses_orig"));
  assert.ok(sentToChild.some((m) => m.method === "session/load" && m.params.sessionId === "ses_fork_1"));

  await assert.rejects(
    () => bridge.forkSession({ sessionId: "ses_empty", cwd: "/repo" }),
    (err) => err.statusCode === 400 && /empty conversation/i.test(err.message),
  );

  await bridge.shutdown();
});

function createControlledPromptChild(onPrompt) {
  const child = new EventEmitter();
  child.pid = 51515;
  child.killed = false;
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.kill = () => {
    child.killed = true;
    child.emit("exit", 0, "SIGTERM");
  };

  const sentToChild = [];
  const serverReplyListeners = new Map();
  const rl = readline.createInterface({ input: child.stdin });
  rl.on("line", (line) => {
    if (!line.trim()) return;
    const msg = JSON.parse(line);
    sentToChild.push(msg);
    if (msg.id !== undefined && !msg.method) {
      const cb = serverReplyListeners.get(msg.id);
      if (cb) {
        serverReplyListeners.delete(msg.id);
        cb(msg);
      }
      return;
    }
    if (msg.method === "initialize") {
      child.stdout.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id: msg.id,
          result: { protocolVersion: 1, agentInfo: { name: "Controlled Mock ACP", version: "1.5.20" } },
        }) + "\n",
      );
    } else if (msg.method === "session/new") {
      child.stdout.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id: msg.id,
          result: { sessionId: `ctrl-sess-${msg.id}`, configOptions: [] },
        }) + "\n",
      );
    } else if (msg.method === "session/prompt") {
      onPrompt(msg, {
        send: (obj) => child.stdout.write(JSON.stringify(obj) + "\n"),
        onReply: (rpcId, cb) => serverReplyListeners.set(rpcId, cb),
      });
    }
  });

  return { child, sentToChild };
}

test("session/prompt sliding inactivity timeout resets on tool_call updates and stays isolated per session", async () => {
  const timers = [];
  const { child } = createControlledPromptChild((msg, io) => {
    const text = msg.params?.prompt?.[0]?.text || "";
    const sid = msg.params.sessionId;
    if (text === "ActiveLong") {
      const updates = [
        { sessionUpdate: "tool_call", toolCallId: "tc-1", name: "run_command", title: "npm test", status: "in_progress" },
        { sessionUpdate: "tool_call_update", toolCallId: "tc-1", status: "completed" },
        { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "Still working..." } },
        { sessionUpdate: "tool_call", toolCallId: "tc-2", name: "edit_file", title: "a.js", status: "in_progress" },
        { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "All done" } },
      ];
      updates.forEach((update, idx) => {
        const t = setTimeout(() => {
          io.send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: sid, update } });
        }, (idx + 1) * 55);
        timers.push(t);
      });
      const finish = setTimeout(() => {
        io.send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
      }, (updates.length + 1) * 55);
      timers.push(finish);
    } else if (text === "NoisyOther") {
      for (let i = 1; i <= 5; i++) {
        timers.push(
          setTimeout(() => {
            io.send({
              jsonrpc: "2.0",
              method: "session/update",
              params: {
                sessionId: sid,
                update: { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: `tick ${i}` } },
              },
            });
          }, i * 45),
        );
      }
      timers.push(
        setTimeout(() => {
          io.send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
        }, 260),
      );
    }
    // "SilentStall" intentionally sends nothing
  });

  const bridge = new AcpBridge(
    () => ({ defaultCwd: "/tmp", agyBin: "/bin/echo", allowlist: [] }),
    {
      spawnFn: () => child,
      useDiskTranscripts: false,
      useAntigravityModelState: false,
      idleSessionTtlMs: 0,
      maxLoadedSessions: 4,
      promptIdleTimeoutMs: 140,
    },
  );

  const events = [];
  bridge.on("session_event", (evt) => events.push(evt));

  try {
    const s1 = await bridge.createSession({ cwd: "/tmp" });
    await bridge.sendPrompt(s1.sessionId, { text: "ActiveLong" });

    // Wait for ActiveLong (> 2x promptIdleTimeoutMs) to finish cleanly
    await new Promise((resolve, reject) => {
      const check = (evt) => {
        if (evt.sessionId !== s1.sessionId) return;
        if (evt.type === "turn_done") {
          bridge.off("session_event", check);
          resolve();
        } else if (evt.type === "turn_error") {
          bridge.off("session_event", check);
          reject(new Error(`Unexpected turn_error: ${evt.error}`));
        }
      };
      bridge.on("session_event", check);
    });

    // Now test per-session isolation: s1 stalls silently while s2 streams updates
    const s2 = await bridge.createSession({ cwd: "/tmp" });
    const s1ErrPromise = new Promise((resolve) => {
      const onEvt = (evt) => {
        if (evt.sessionId === s1.sessionId && evt.type === "turn_error") {
          bridge.off("session_event", onEvt);
          resolve(evt);
        }
      };
      bridge.on("session_event", onEvt);
    });
    const s2DonePromise = new Promise((resolve, reject) => {
      const onEvt = (evt) => {
        if (evt.sessionId !== s2.sessionId) return;
        if (evt.type === "turn_done") {
          bridge.off("session_event", onEvt);
          resolve(evt);
        } else if (evt.type === "turn_error") {
          bridge.off("session_event", onEvt);
          reject(new Error(`Unexpected s2 turn_error: ${evt.error}`));
        }
      };
      bridge.on("session_event", onEvt);
    });

    await bridge.sendPrompt(s1.sessionId, { text: "SilentStall" });
    await bridge.sendPrompt(s2.sessionId, { text: "NoisyOther" });

    const [s1Err, s2Done] = await Promise.all([s1ErrPromise, s2DonePromise]);
    assert.match(s1Err.error, /ACP RPC inactivity timeout calling session\/prompt/);
    assert.equal(s2Done.stopReason, "end_turn");
    assert.ok(events.some((e) => e.sessionId === s1.sessionId && e.type === "turn_done"));
  } finally {
    for (const t of timers) clearTimeout(t);
    await bridge.shutdown();
  }
});

test("session/prompt timeout pauses during pending ask_question and resumes after answer", async () => {
  let srvReqId = 500;
  const { child } = createControlledPromptChild((msg, io) => {
    const text = msg.params?.prompt?.[0]?.text || "";
    const sid = msg.params.sessionId;
    const reqId = srvReqId++;
    io.send({
      jsonrpc: "2.0",
      id: reqId,
      method: "elicitation/create",
      params: {
        sessionId: sid,
        mode: "form",
        message: "Pick an option",
        requestedSchema: {
          type: "object",
          properties: {
            q0: { type: "string", title: "Origin?", enum: ["A", "B"] },
          },
          required: ["q0"],
        },
      },
    });
    if (text === "AskAndComplete") {
      io.onReply(reqId, () => {
        io.send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
      });
    }
    // "AskThenHang" intentionally ignores reply so post-answer inactivity timeout fires
  });

  const bridge = new AcpBridge(
    () => ({ defaultCwd: "/tmp", agyBin: "/bin/echo", allowlist: [] }),
    {
      spawnFn: () => child,
      useDiskTranscripts: false,
      useAntigravityModelState: false,
      idleSessionTtlMs: 0,
      promptIdleTimeoutMs: 110,
    },
  );

  try {
    const s = await bridge.createSession({ cwd: "/tmp" });

    // Case 1: waits > 2.4x timeout on ask_question, then completes cleanly once answered
    const q1Promise = new Promise((resolve) => {
      const onEvt = (evt) => {
        if (evt.sessionId === s.sessionId && evt.type === "question_request") {
          bridge.off("session_event", onEvt);
          resolve(evt.request);
        }
      };
      bridge.on("session_event", onEvt);
    });
    const unexpectedErrors = [];
    const errRecorder = (evt) => {
      if (evt.sessionId === s.sessionId && evt.type === "turn_error") unexpectedErrors.push(evt);
    };
    bridge.on("session_event", errRecorder);

    await bridge.sendPrompt(s.sessionId, { text: "AskAndComplete" });
    const q1 = await q1Promise;

    await new Promise((r) => setTimeout(r, 260));
    assert.equal(unexpectedErrors.length, 0, "Should not time out while awaiting ask_question");
    assert.equal(bridge.loadedSessions.get(s.sessionId)?.busy, true);

    const done1 = new Promise((resolve) => {
      const onEvt = (evt) => {
        if (evt.sessionId === s.sessionId && evt.type === "turn_done") {
          bridge.off("session_event", onEvt);
          resolve(evt);
        }
      };
      bridge.on("session_event", onEvt);
    });
    bridge.resolveQuestion(q1.requestId, { action: "accept", answers: ["A"] });
    const doneEvt = await done1;
    assert.equal(doneEvt.stopReason, "end_turn");
    assert.equal(unexpectedErrors.length, 0);
    bridge.off("session_event", errRecorder);

    // Case 2: pauses while ask_question is open, then resumes watchdog and times out if agent hangs after answer
    const q2Promise = new Promise((resolve) => {
      const onEvt = (evt) => {
        if (evt.sessionId === s.sessionId && evt.type === "question_request") {
          bridge.off("session_event", onEvt);
          resolve(evt.request);
        }
      };
      bridge.on("session_event", onEvt);
    });
    let earlyErr = null;
    const earlyCheck = (evt) => {
      if (evt.sessionId === s.sessionId && evt.type === "turn_error") earlyErr = evt;
    };
    bridge.on("session_event", earlyCheck);

    await bridge.sendPrompt(s.sessionId, { text: "AskThenHang" });
    const q2 = await q2Promise;
    await new Promise((r) => setTimeout(r, 240));
    assert.equal(earlyErr, null, "Watchdog must remain paused until user answers");
    bridge.off("session_event", earlyCheck);

    const postAnswerErrPromise = new Promise((resolve, reject) => {
      const guard = setTimeout(() => {
        bridge.off("session_event", onEvt);
        reject(new Error("Timed out waiting for post-answer turn_error"));
      }, 2000);
      const onEvt = (evt) => {
        if (evt.sessionId === s.sessionId && evt.type === "turn_error") {
          clearTimeout(guard);
          bridge.off("session_event", onEvt);
          resolve(evt);
        }
      };
      bridge.on("session_event", onEvt);
    });
    bridge.resolveQuestion(q2.requestId, { action: "accept", answers: ["B"] });
    const postErr = await postAnswerErrPromise;
    assert.match(postErr.error, /ACP RPC inactivity timeout calling session\/prompt/);
  } finally {
    await bridge.shutdown();
  }
});

test("session/prompt timeout pauses for pending permissions and resets on auto-approved permissions", async () => {
  let srvReqId = 700;
  const timers = [];
  const { child } = createControlledPromptChild((msg, io) => {
    const text = msg.params?.prompt?.[0]?.text || "";
    const sid = msg.params.sessionId;
    if (text === "PermWait") {
      const reqId = srvReqId++;
      io.send({
        jsonrpc: "2.0",
        id: reqId,
        method: "session/request_permission",
        params: {
          sessionId: sid,
          toolCall: { toolCallId: "p-1", name: "run_command", kind: "execute", args: { CommandLine: "rm -rf /tmp/x" } },
          options: [
            { optionId: "allow_once", kind: "allow_once", name: "Allow once" },
            { optionId: "deny", kind: "reject_once", name: "Deny" },
          ],
        },
      });
      io.onReply(reqId, () => {
        io.send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
      });
    } else if (text === "AutoPermChain") {
      for (let i = 1; i <= 4; i++) {
        timers.push(
          setTimeout(() => {
            io.send({
              jsonrpc: "2.0",
              id: srvReqId++,
              method: "session/request_permission",
              params: {
                sessionId: sid,
                toolCall: { toolCallId: `ap-${i}`, name: "run_command", kind: "execute", args: { CommandLine: "echo ok" } },
                options: [{ optionId: "allow_once", kind: "allow_once", name: "Allow once" }],
              },
            });
          }, i * 55),
        );
      }
      timers.push(
        setTimeout(() => {
          io.send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
        }, 275),
      );
    }
  });

  const bridge = new AcpBridge(
    () => ({
      defaultCwd: "/tmp",
      agyBin: "/bin/echo",
      allowlist: ["command(echo)"],
    }),
    {
      spawnFn: () => child,
      useDiskTranscripts: false,
      useAntigravityModelState: false,
      idleSessionTtlMs: 0,
      promptIdleTimeoutMs: 120,
    },
  );

  try {
    const s = await bridge.createSession({ cwd: "/tmp" });

    // Queued permission pauses timeout
    const permPromise = new Promise((resolve, reject) => {
      const guard = setTimeout(() => {
        bridge.off("session_event", onEvt);
        reject(new Error("Timed out waiting for permission_request"));
      }, 2000);
      const onEvt = (evt) => {
        if (evt.sessionId === s.sessionId && evt.type === "permission_request") {
          clearTimeout(guard);
          bridge.off("session_event", onEvt);
          resolve(evt.request);
        }
      };
      bridge.on("session_event", onEvt);
    });
    const errors = [];
    let autoApprovedCount = 0;
    const onErr = (evt) => {
      if (evt.sessionId === s.sessionId && evt.type === "turn_error") errors.push(evt);
      if (evt.sessionId === s.sessionId && evt.type === "permission_auto_approved") autoApprovedCount++;
    };
    bridge.on("session_event", onErr);

    await bridge.sendPrompt(s.sessionId, { text: "PermWait" });
    const perm = await permPromise;

    await new Promise((r) => setTimeout(r, 260));
    assert.equal(errors.length, 0, "Should not time out while waiting for permission approval");

    const donePerm = new Promise((resolve, reject) => {
      const guard = setTimeout(() => {
        bridge.off("session_event", onEvt);
        reject(new Error("Timed out waiting for PermWait turn_done"));
      }, 2000);
      const onEvt = (evt) => {
        if (evt.sessionId === s.sessionId && evt.type === "turn_done") {
          clearTimeout(guard);
          bridge.off("session_event", onEvt);
          resolve(evt);
        }
      };
      bridge.on("session_event", onEvt);
    });
    bridge.resolvePermission(perm.requestId, { optionId: "allow_once" });
    assert.equal((await donePerm).stopReason, "end_turn");

    // Auto-approved permissions reset sliding timeout across > 2x promptIdleTimeoutMs
    const doneAuto = new Promise((resolve, reject) => {
      const guard = setTimeout(() => {
        bridge.off("session_event", onEvt);
        reject(new Error("Timed out waiting for AutoPermChain turn_done"));
      }, 2000);
      const onEvt = (evt) => {
        if (evt.sessionId !== s.sessionId) return;
        if (evt.type === "turn_done") {
          clearTimeout(guard);
          bridge.off("session_event", onEvt);
          resolve(evt);
        } else if (evt.type === "turn_error") {
          clearTimeout(guard);
          bridge.off("session_event", onEvt);
          reject(new Error(`Unexpected turn_error: ${evt.error}`));
        }
      };
      bridge.on("session_event", onEvt);
    });
    await bridge.sendPrompt(s.sessionId, { text: "AutoPermChain" });
    assert.equal((await doneAuto).stopReason, "end_turn");
    assert.equal(autoApprovedCount, 4);
    assert.equal(errors.length, 0);
  } finally {
    for (const t of timers) clearTimeout(t);
    await bridge.shutdown();
  }
});

test("AcpBridge spawns ACP processes with a neutral cwd (os.homedir() by default) and respects spawnCwd / buildLaunchSpecFn overrides", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-spawncwd-"));
  const customSpawnDir = path.join(tmp, "custom-spawn");
  const customSpecDir = path.join(tmp, "custom-spec");
  fs.mkdirSync(customSpawnDir, { recursive: true });
  fs.mkdirSync(customSpecDir, { recursive: true });

  const makeImmediateBridge = (extraOpts = {}) => {
    const capturedSpawns = [];
    const bridge = new AcpBridge(
      () => ({
        defaultCwd: path.join(tmp, "agyremote-workspace"),
        agyBin: "/bin/echo",
        allowlist: [],
      }),
      {
        spawnFn: (bin, args, spawnOpts) => {
          capturedSpawns.push({ bin, args, spawnOpts });
          return createFakeAcpChild().child;
        },
        useDiskTranscripts: false,
        useAntigravityModelState: false,
        idleSessionTtlMs: 0,
        ...extraOpts,
      },
    );
    return { bridge, capturedSpawns };
  };

  try {
    const def = makeImmediateBridge();
    await def.bridge.ensureStarted();
    assert.equal(def.capturedSpawns.length, 1);
    assert.equal(def.capturedSpawns[0].spawnOpts.cwd, os.homedir());
    await def.bridge.shutdown();

    const withSpawnCwd = makeImmediateBridge({ spawnCwd: customSpawnDir });
    await withSpawnCwd.bridge.ensureStarted();
    assert.equal(withSpawnCwd.capturedSpawns[0].spawnOpts.cwd, customSpawnDir);
    await withSpawnCwd.bridge.shutdown();

    const withSpecOverride = makeImmediateBridge({
      spawnCwd: customSpawnDir,
      buildLaunchSpecFn: () => ({
        bin: "/bin/echo",
        args: ["acp"],
        cwd: customSpecDir,
      }),
    });
    await withSpecOverride.bridge.ensureStarted();
    assert.equal(withSpecOverride.capturedSpawns[0].spawnOpts.cwd, customSpecDir);
    await withSpecOverride.bridge.shutdown();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("AcpBridge.listSessions follows nextCursor pagination, deduplicates IDs, and sorts by updatedAt", async () => {
  const seenParams = [];
  const bridge = new AcpBridge(
    () => ({ defaultCwd: os.homedir(), agyBin: "/bin/echo", allowlist: [] }),
    {
      providerId: "opencode",
      useDiskTranscripts: false,
      useAntigravityModelState: false,
      idleSessionTtlMs: 0,
      spawnFn: () => {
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
        const rl = readline.createInterface({ input: child.stdin });
        rl.on("line", (line) => {
          if (!line.trim()) return;
          const msg = JSON.parse(line);
          if (msg.method === "initialize") {
            child.stdout.write(
              JSON.stringify({
                jsonrpc: "2.0",
                id: msg.id,
                result: { protocolVersion: 1, agentInfo: { name: "Mock OpenCode", version: "2.4.2" } },
              }) + "\n",
            );
          } else if (msg.method === "session/list") {
            seenParams.push(msg.params || {});
            const cursor = msg.params?.cursor || null;
            let result;
            if (!cursor) {
              result = {
                sessions: [
                  { sessionId: "s-2", cwd: "/repo", title: "Middle", updatedAt: "2026-12-01T10:00:00Z" },
                  { sessionId: "s-1", cwd: "/repo", title: "Oldest", updatedAt: "2026-12-01T08:00:00Z" },
                ],
                nextCursor: "cur-2",
              };
            } else if (cursor === "cur-2") {
              result = {
                sessions: [
                  { sessionId: "s-2", cwd: "/repo", title: "Duplicate", updatedAt: "2026-12-01T10:00:00Z" },
                  { sessionId: "s-3", cwd: "/repo", title: "Newest", updatedAt: "2026-12-01T12:00:00Z" },
                ],
                nextCursor: "cur-3",
              };
            } else {
              result = { sessions: [] };
            }
            child.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result }) + "\n");
          }
        });
        return child;
      },
    },
  );

  try {
    const listed = await bridge.listSessions();
    assert.deepEqual(seenParams, [{}, { cursor: "cur-2" }, { cursor: "cur-3" }]);
    assert.deepEqual(
      listed.map((s) => s.sessionId),
      ["s-3", "s-2", "s-1"],
    );
    assert.ok(listed.every((s) => s.provider === "opencode"));
  } finally {
    await bridge.shutdown();
  }
});

test("AcpBridge.sendPrompt returns userMessage + busy, measures live TTFT/turnMetrics, and preserves cached title on resume", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-ttft-"));
  const bridge = new AcpBridge(
    () => ({ defaultCwd: "/repo", allowlist: [] }),
    {
      providerId: "opencode",
      displayName: "Mock OpenCode",
      useAntigravityModelState: false,
      useDiskTranscripts: false,
      configDir: tmpDir,
      spawnFn() {
        const child = new EventEmitter();
        child.stdin = new PassThrough();
        child.stdout = new PassThrough();
        child.stderr = new PassThrough();
        child.killed = false;
        child.kill = () => {
          child.killed = true;
        };
        const rl = readline.createInterface({ input: child.stdout });
        void rl;
        const inRl = readline.createInterface({ input: child.stdin });
        inRl.on("line", (line) => {
          const msg = JSON.parse(line);
          if (msg.method === "initialize") {
            child.stdout.write(
              JSON.stringify({
                jsonrpc: "2.0",
                id: msg.id,
                result: { protocolVersion: 1, agentInfo: { name: "Mock", version: "1.0" } },
              }) + "\n",
            );
          } else if (msg.method === "session/list") {
            child.stdout.write(
              JSON.stringify({
                jsonrpc: "2.0",
                id: msg.id,
                result: {
                  sessions: [{ sessionId: "ses_keep", cwd: "/repo", title: "Saved Real Title" }],
                },
              }) + "\n",
            );
          } else if (msg.method === "session/new") {
            child.stdout.write(
              JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "ses_live", configOptions: [] } }) + "\n",
            );
          } else if (msg.method === "session/resume") {
            child.stdout.write(
              JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { configOptions: [] } }) + "\n",
            );
          } else if (msg.method === "session/prompt") {
            setTimeout(() => {
              child.stdout.write(
                JSON.stringify({
                  jsonrpc: "2.0",
                  method: "session/update",
                  params: {
                    sessionId: msg.params.sessionId,
                    update: {
                      sessionUpdate: "agent_message_chunk",
                      content: { type: "text", text: "Fast answer" },
                    },
                  },
                }) + "\n",
              );
              setTimeout(() => {
                child.stdout.write(
                  JSON.stringify({
                    jsonrpc: "2.0",
                    id: msg.id,
                    result: {
                      stopReason: "end_turn",
                      usage: { inputTokens: 1000, cachedReadTokens: 3000, outputTokens: 150, totalTokens: 4150 },
                    },
                  }) + "\n",
                );
              }, 220);
            }, 35);
          }
        });
        return child;
      },
    },
  );

  try {
    const events = [];
    bridge.on("session_event", (evt) => events.push(evt));

    // Populate _lastSessions cache, then resume WITH explicit cwd -> title must stay "Saved Real Title"
    await bridge.listSessions();
    const resumed = await bridge.resumeSession({ sessionId: "ses_keep", cwd: "/repo" });
    assert.equal(resumed.title, "Saved Real Title");
    assert.equal(bridge.setSessionLocalTitle("ses_keep", "Conversation"), false);
    assert.equal(bridge.getLoadedSession("ses_keep").title, "Saved Real Title");

    // New session sendPrompt returns userMessage + busy + busyStartedAt immediately and measures live TTFT + tok/s
    const created = await bridge.createSession({ cwd: "/repo" });
    const promptRes = await bridge.sendPrompt(created.sessionId, { text: "Measure metrics" });
    assert.equal(promptRes.ok, true);
    assert.equal(promptRes.busy, true);
    assert.equal(typeof promptRes.busyStartedAt, "number");
    assert.equal(promptRes.userMessage?.role, "user");
    assert.equal(promptRes.userMessage?.text, "Measure metrics");
    assert.equal(promptRes.messageCount, 1);

    await new Promise((r) => setTimeout(r, 340));
    const doneEvt = events.find((e) => e.type === "turn_done" && e.sessionId === created.sessionId);
    assert.ok(doneEvt);
    assert.ok(doneEvt.durationMs >= 200);
    assert.ok(doneEvt.ttftMs >= 20 && doneEvt.ttftMs < doneEvt.durationMs);
    assert.equal(doneEvt.turnMetrics?.totalTokens, 4150);
    assert.equal(doneEvt.turnMetrics?.outputTokens, 150);
    assert.equal(doneEvt.turnMetrics?.cacheHitPct, 75);
    assert.ok(doneEvt.turnMetrics?.outputTokPerSec > 0);

    // applyLiveTurnDurations preserves live ttftMs & turnMetrics when disk transcript reloads
    const diskReloaded = bridge.applyLiveTurnDurations(created.sessionId, [
      { id: "turn-0-m-0", role: "user", text: "Measure metrics" },
      { id: "turn-0-m-1", role: "assistant", blocks: [{ type: "prose", markdown: "Fast answer" }] },
    ]);
    assert.equal(diskReloaded[1].durationMs, doneEvt.durationMs);
    assert.equal(diskReloaded[1].ttftMs, doneEvt.ttftMs);
    assert.equal(diskReloaded[1].turnMetrics?.totalTokens, 4150);
    assert.equal(diskReloaded[1].turnMetrics?.ttftMs, doneEvt.ttftMs);
  } finally {
    await bridge.shutdown();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("AcpBridge terminates child on initialize failure, cleans up failed createSession, and cancels timed-out prompt", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-term-"));

  try {
    // 1. Initialize failure terminates spawned child and clears this.proc cleanly
    let initFailChild = null;
    let initFailExitCount = 0;
    const initFailBridge = new AcpBridge(
      () => ({ defaultCwd: tmpDir, agyBin: "/bin/echo", allowlist: [] }),
      {
        providerId: "opencode",
        useAntigravityModelState: false,
        useDiskTranscripts: false,
        configDir: tmpDir,
        idleSessionTtlMs: 0,
        spawnFn() {
          const child = new EventEmitter();
          initFailChild = child;
          child.pid = 91919;
          child.killed = false;
          child.exitCode = null;
          child.signalCode = null;
          child.stdin = new PassThrough();
          child.stdout = new PassThrough();
          child.stderr = new PassThrough();
          child.kill = (sig = "SIGTERM") => {
            child.killed = true;
            setTimeout(() => {
              child.signalCode = sig;
              child.emit("exit", null, sig);
            }, 10);
          };
          const inRl = readline.createInterface({ input: child.stdin });
          inRl.on("line", (line) => {
            const msg = JSON.parse(line);
            if (msg.method === "initialize") {
              child.stdout.write(
                JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code: -32000, message: "Init boom" } }) + "\n",
              );
            }
          });
          return child;
        },
      },
    );
    let initStatuses = [];
    initFailBridge.on("status", (st) => initStatuses.push(st));
    await assert.rejects(() => initFailBridge.ensureStarted(), /Init boom/);
    assert.equal(initFailChild?.killed, true);
    assert.equal(initFailBridge.proc, null);
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(initStatuses.length, 1);
    initStatuses = initStatuses.filter(Boolean);
    void initFailExitCount;
    await initFailBridge.shutdown();

    // 2. Failed post-create config rolls back loadedSessions and sends session/close
    const sentMsgs = [];
    let permOutcomeSent = null;
    const turnBridge = new AcpBridge(
      () => ({ defaultCwd: tmpDir, agyBin: "/bin/echo", allowlist: [] }),
      {
        providerId: "opencode",
        useAntigravityModelState: false,
        useDiskTranscripts: false,
        configDir: tmpDir,
        promptIdleTimeoutMs: 45,
        idleSessionTtlMs: 0,
        spawnFn() {
          const child = new EventEmitter();
          child.pid = 92929;
          child.killed = false;
          child.stdin = new PassThrough();
          child.stdout = new PassThrough();
          child.stderr = new PassThrough();
          child.kill = () => {
            child.killed = true;
            child.emit("exit", 0, "SIGTERM");
          };
          const inRl = readline.createInterface({ input: child.stdin });
          inRl.on("line", (line) => {
            if (!line.trim()) return;
            const msg = JSON.parse(line);
            sentMsgs.push(msg);
            if (msg.id !== undefined && !msg.method && msg.result?.outcome) {
              permOutcomeSent = msg.result.outcome;
              return;
            }
            if (msg.method === "initialize") {
              child.stdout.write(
                JSON.stringify({
                  jsonrpc: "2.0",
                  id: msg.id,
                  result: { protocolVersion: 1, agentInfo: { name: "Mock", version: "1.0" } },
                }) + "\n",
              );
            } else if (msg.method === "session/new") {
              child.stdout.write(
                JSON.stringify({
                  jsonrpc: "2.0",
                  id: msg.id,
                  result: {
                    sessionId: `ses-new-${msg.id}`,
                    configOptions: [{ id: "model", category: "model", currentValue: "m1", options: [{ value: "m1" }, { value: "m2" }] }],
                  },
                }) + "\n",
              );
            } else if (msg.method === "session/set_config_option") {
              if (msg.params?.value === "bad-model") {
                child.stdout.write(
                  JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code: -32602, message: "Bad model" } }) + "\n",
                );
              } else {
                child.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: {} }) + "\n");
              }
            } else if (msg.method === "session/close") {
              child.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: {} }) + "\n");
            }
          });
          return child;
        },
      },
    );

    try {
      await turnBridge.ensureStarted();
      const origApply = turnBridge._applyGenericConfigSelections.bind(turnBridge);
      let failOnce = true;
      turnBridge._applyGenericConfigSelections = async (sess, opts) => {
        if (failOnce) {
          failOnce = false;
          throw new Error("Config apply boom");
        }
        return origApply(sess, opts);
      };
      await assert.rejects(
        () => turnBridge.createSession({ cwd: tmpDir, model: "bad-model" }),
        /Config apply boom/,
      );
      assert.equal(turnBridge.loadedSessions.size, 0);
      assert.ok(sentMsgs.some((m) => m.method === "session/close"));

      // 3. Inactivity timeout on sendPrompt notifies session/cancel and clears lingering permissions on error
      const okSess = await turnBridge.createSession({ cwd: tmpDir });
      const turnEvents = [];
      turnBridge.on("session_event", (ev) => turnEvents.push(ev));
      const permPromiseErr = { sessionId: okSess.sessionId, rpcId: 991, options: [] };
      await turnBridge.sendPrompt(okSess.sessionId, { text: "hang on timeout" });
      await waitFor(() => turnEvents.some((e) => e.type === "turn_error"));
      assert.ok(sentMsgs.some((m) => m.method === "session/cancel" && m.params?.sessionId === okSess.sessionId));
      // Simulate a prompt turn that fails while a permission entry was left open -> cleaned up on catch
      turnBridge.pendingPermissions.set("stale-perm-1", permPromiseErr);
      turnBridge._writeRpc = (obj) => {
        sentMsgs.push(obj);
        if (obj.method === "session/prompt") {
          setTimeout(() => {
            const entry = [...turnBridge.pendingRpc.values()].find((p) => p.method === "session/prompt");
            if (entry) {
              turnBridge.pendingRpc.delete(entry.id);
              clearTimeout(entry.timer);
              entry.reject(new Error("Worker crashed mid-turn"));
            }
          }, 15);
        }
      };
      await turnBridge.sendPrompt(okSess.sessionId, { text: "fail with open perm" });
      await waitFor(() => turnEvents.some((e) => e.type === "turn_error" && /Worker crashed/.test(e.error || "")));
      assert.equal(turnBridge.pendingPermissions.has("stale-perm-1"), false);
      void permOutcomeSent;
    } finally {
      await turnBridge.shutdown();
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("AcpBridge Turbo mode auto-approves session/request_permission while Plan mode still blocks out-of-brain writes", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-turbo-test-"));
  try {
    const written = [];
    const emitted = [];
    const bridge = new AcpBridge(
      () => ({ defaultMode: "turbo", allowlist: [] }),
      { configDir: tmpDir, geminiRoot: tmpDir },
    );
    bridge._writeRpc = (obj) => written.push(obj);
    bridge.on("session_event", (ev) => emitted.push(ev));

    bridge.loadedSessions.set("s-turbo", {
      sessionId: "s-turbo",
      cwd: tmpDir,
      busy: false,
      modelState: { kind: "single", model: "gemini-4-neon", effort: "high", userMode: "turbo" },
      transcript: { messages: [] },
      pendingPermissions: new Map(),
      pendingQuestions: new Map(),
    });
    bridge._handleServerRequestInternal({
      id: 101,
      method: "session/request_permission",
      params: {
        sessionId: "s-turbo",
        toolCall: { toolCallId: "tc-1", name: "run_command", kind: "execute", args: { CommandLine: "rm -rf /tmp/x" } },
        options: [{ optionId: "allow_once", kind: "allow_once" }],
      },
    });
    assert.equal(written.length, 1);
    assert.equal(written[0].result?.outcome?.optionId, "allow_once");
    assert.equal(emitted.some((e) => e.type === "permission_auto_approved" && e.rule === "mode(turbo)"), true);
    assert.equal(bridge.pendingPermissions.size, 0);

    // Plan mode must still ask permission for edits outside brain dir
    bridge.loadedSessions.set("s-plan-turbo", {
      sessionId: "s-plan-turbo",
      cwd: tmpDir,
      busy: false,
      modelState: {
        kind: "single",
        model: "gemini-4-neon",
        effort: "high",
        userMode: "plan",
      },
      transcript: { messages: [] },
      pendingPermissions: new Map(),
      pendingQuestions: new Map(),
    });
    bridge._handleServerRequestInternal({
      id: 102,
      method: "session/request_permission",
      params: {
        sessionId: "s-plan-turbo",
        toolCall: { toolCallId: "tc-2", name: "edit_file", kind: "edit", args: { Path: path.join(tmpDir, "app.js") } },
        options: [{ optionId: "allow_once", kind: "allow_once" }],
      },
    });
    assert.equal(bridge.pendingPermissions.size, 1);
    assert.equal(emitted.some((e) => e.type === "permission_request" && e.sessionId === "s-plan-turbo"), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("AcpBridge passes --dangerously-skip-permissions only when enabled and defers restarts until active turns go idle", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-skip-defer-"));
  const bridge = new AcpBridge(
    () => ({ agyBin: "agy", processPerSession: false, sandbox: false, dangerouslySkipPermissions: false }),
    { configDir: tmpDir, geminiRoot: tmpDir },
  );
  try {
    const specOff = bridge._resolveLaunchSpec({
      agyBin: "agy",
      processPerSession: false,
      sandbox: false,
      dangerouslySkipPermissions: false,
    });
    assert.equal(specOff.args.includes("--dangerously-skip-permissions"), false);
    assert.equal(specOff.dangerouslySkipPermissions, false);

    const specOn = bridge._resolveLaunchSpec({
      agyBin: "agy",
      processPerSession: false,
      sandbox: false,
      dangerouslySkipPermissions: true,
      disableTelemetry: true,
    });
    assert.equal(specOn.args.includes("--dangerously-skip-permissions"), true);
    assert.equal(specOn.dangerouslySkipPermissions, true);
    assert.equal(specOn.args.includes("--disable-telemetry"), true);
    assert.equal(specOn.disableTelemetry, true);
    assert.equal(specOff.args.includes("--disable-telemetry"), false);
    assert.equal(specOff.disableTelemetry, false);

    // Simulate active connected bridge with a busy turn in flight
    bridge.launchSpec = specOff;
    bridge.connected = true;
    bridge.proc = { killed: false };
    let restartCalls = 0;
    bridge.restart = async () => {
      restartCalls++;
      return bridge.getStatus();
    };
    let resolvePromptRpc = null;
    bridge._rpc = (method) => {
      if (method === "session/prompt") {
        return new Promise((resolve) => {
          resolvePromptRpc = resolve;
        });
      }
      return Promise.resolve({});
    };

    const sess = {
      sessionId: "s-busy-defer",
      cwd: tmpDir,
      busy: false,
      busyStartedAt: null,
      modelState: { kind: "single", model: "gemini-4-neon", effort: "high", userMode: "default" },
      transcript: {
        messages: [],
        appendUserMessage: (text) => {
          const msg = { id: "u-1", role: "user", text };
          sess.transcript.messages.push(msg);
          return msg;
        },
        setTitle: () => {},
      },
      pendingPermissions: new Map(),
      pendingQuestions: new Map(),
      messageQueue: [],
    };
    bridge.loadedSessions.set(sess.sessionId, sess);
    await bridge.sendPrompt(sess.sessionId, { text: "Hold busy" });
    assert.equal(sess.busy, true);

    // Force-restart request while busy defers instead of interrupting
    await bridge.restartIfNeeded(
      { agyBin: "agy", processPerSession: false, sandbox: false, dangerouslySkipPermissions: false },
      { force: true, deferIfBusy: true },
    );
    assert.equal(restartCalls, 0);
    assert.equal(bridge.getStatus().pendingRestart, true);

    // Finish turn -> deferred restart triggers automatically once idle
    resolvePromptRpc({ stopReason: "end_turn" });
    await waitFor(() => restartCalls === 1);
    assert.equal(bridge.getStatus().pendingRestart, false);
  } finally {
    bridge.proc = null;
    bridge.loadedSessions.clear();
    await bridge.shutdown();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("AcpBridge never auto-approves implementation plans under Turbo or allowlist and blocks single-model Plan mutating workspace tools", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-plan-guard-"));
  const written = [];
  const emitted = [];
  const bridge = new AcpBridge(
    () => ({
      defaultMode: "turbo",
      allowlist: ["edit_file(src.js)", "edit_file(brain/)", "command(npm test)", "command(git status)"],
    }),
    { configDir: tmpDir, geminiRoot: tmpDir },
  );
  bridge._writeRpc = (obj) => written.push(obj);
  bridge.on("session_event", (ev) => emitted.push(ev));

  try {
    // 1. Direct unit checks for isPlanApprovalRequest()
    assert.equal(
      isPlanApprovalRequest({ name: "write_file", args: { ArtifactMetadata: { RequestFeedback: true } } }),
      true,
    );
    assert.equal(
      isPlanApprovalRequest({ name: "write_file", args: { Path: "/tmp/brain/implementation_plan.md" } }),
      true,
    );
    assert.equal(isPlanApprovalRequest({ name: "exit_plan_mode", args: {} }), true);
    assert.equal(
      isPlanApprovalRequest({ name: "review", title: "Review implementation plan" }),
      true,
    );
    assert.equal(
      isPlanApprovalRequest(
        { name: "tool", title: "Draft outline" },
        [{ optionId: "proceed", name: "Proceed with plan", kind: "allow_once" }],
      ),
      true,
    );
    assert.equal(isPlanApprovalRequest({ name: "run_command", args: { CommandLine: "git status" } }), false);

    // 2. Under userMode: "turbo" + matching allowlist, plan/artifact review requests still prompt the user
    bridge.loadedSessions.set("s-turbo-plan-check", {
      sessionId: "s-turbo-plan-check",
      cwd: tmpDir,
      busy: false,
      modelState: { kind: "single", model: "gemini-4-neon", effort: "high", userMode: "turbo" },
      transcript: { messages: [] },
      pendingPermissions: new Map(),
      pendingQuestions: new Map(),
    });
    const planPermCalls = [
      {
        id: 201,
        toolCall: {
          toolCallId: "tc-p1",
          name: "write_file",
          kind: "write",
          args: {
            Path: path.join(tmpDir, "brain", "s-turbo-plan-check", "plan.md"),
            ArtifactMetadata: { RequestFeedback: true },
          },
        },
      },
      {
        id: 202,
        toolCall: {
          toolCallId: "tc-p2",
          name: "write_file",
          kind: "write",
          args: { Path: path.join(tmpDir, "brain", "s-turbo-plan-check", "implementation_plan.md") },
        },
      },
      {
        id: 203,
        toolCall: { toolCallId: "tc-p3", name: "exit_plan_mode", kind: "other", args: {} },
      },
      {
        id: 204,
        toolCall: { toolCallId: "tc-p4", name: "custom", title: "Review implementation plan", kind: "other" },
      },
    ];
    for (const c of planPermCalls) {
      bridge._handleServerRequestInternal({
        id: c.id,
        method: "session/request_permission",
        params: {
          sessionId: "s-turbo-plan-check",
          toolCall: c.toolCall,
          options: [{ optionId: "allow_once", kind: "allow_once" }],
        },
      });
    }
    assert.equal(written.length, 0);
    assert.equal(bridge.pendingPermissions.size, 4);
    assert.equal(emitted.some((e) => e.type === "permission_auto_approved"), false);

    // 3. Under single-model userMode: "plan", mutating workspace tools are blocked even when allowlisted,
    //    while non-feedback brain notes inside brain/<sessionId>/ are permitted by allowlist.
    bridge.loadedSessions.set("s-single-plan", {
      sessionId: "s-single-plan",
      cwd: tmpDir,
      busy: false,
      modelState: { kind: "single", model: "gemini-4-neon", effort: "high", userMode: "plan" },
      transcript: { messages: [] },
      pendingPermissions: new Map(),
      pendingQuestions: new Map(),
    });
    bridge._handleServerRequestInternal({
      id: 301,
      method: "session/request_permission",
      params: {
        sessionId: "s-single-plan",
        toolCall: { toolCallId: "tc-sp1", name: "edit_file", kind: "edit", args: { Path: path.join(tmpDir, "src.js") } },
        options: [{ optionId: "allow_once", kind: "allow_once" }],
      },
    });
    bridge._handleServerRequestInternal({
      id: 302,
      method: "session/request_permission",
      params: {
        sessionId: "s-single-plan",
        toolCall: { toolCallId: "tc-sp2", name: "run_command", kind: "execute", args: { CommandLine: "npm test" } },
        options: [{ optionId: "allow_once", kind: "allow_once" }],
      },
    });
    assert.equal(written.length, 0);
    assert.equal(bridge.pendingPermissions.size, 6);

    const brainDir = path.join(tmpDir, "brain", "s-single-plan");
    fs.mkdirSync(brainDir, { recursive: true });
    bridge._handleServerRequestInternal({
      id: 303,
      method: "session/request_permission",
      params: {
        sessionId: "s-single-plan",
        toolCall: {
          toolCallId: "tc-sp3",
          name: "edit",
          kind: "edit",
          args: { Path: path.join(brainDir, "scratch.md") },
        },
        options: [{ optionId: "allow_once", kind: "allow_once" }],
      },
    });
    assert.equal(written.length, 1);
    assert.equal(written[0].id, 303);
    assert.equal(written[0].result?.outcome?.optionId, "allow_once");
  } finally {
    await bridge.shutdown();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

async function waitFor(pred, timeoutMs = 2000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await pred()) return true;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error("Timed out in acp_bridge test");
}

test("makeLiveMessageId generates unique msg-N IDs and AcpBridge backfills missing live tool calls from disk", async () => {
  const seenIds = new Set();
  for (let i = 0; i < 20; i++) {
    const id = makeLiveMessageId();
    assert.match(id, /^msg-\d+$/);
    assert.equal(seenIds.has(id), false);
    seenIds.add(id);
  }

  const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-acptest-toolsync-cfg-"));
  const geminiRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-acptest-toolsync-gem-"));
  const { child } = createFakeAcpChild();

  const cfg = {
    agyBin: "agy",
    processPerSession: true,
    sandbox: false,
    defaultCwd: "/home/dev/Projects/agyremote",
    defaultModel: "gemini-4-neon",
    defaultEffort: "high",
    defaultMode: "default",
    allowlist: [],
  };
  const bridge = new AcpBridge(() => cfg, {
    spawnFn: () => child,
    chatModelStore: new ChatModelStore({ configDir: cfgDir }),
    geminiRoot,
    diskToolSyncLagMs: 0,
  });

  try {
    const created = await bridge.createSession({ cwd: cfg.defaultCwd });
    const sid = created.sessionId;
    const logDir = path.join(geminiRoot, "brain", sid, ".system_generated", "logs");
    fs.mkdirSync(logDir, { recursive: true });
    const logPath = path.join(logDir, "transcript_full.jsonl");

    const events = [];
    bridge.on("session_event", (e) => events.push(e));

    const promptText = "Slow: check disk tool backfill";
    await bridge.sendPrompt(sid, { text: promptText });
    await waitFor(() => Boolean(child._activePromptRpcId));

    child.stdout.write(
      JSON.stringify({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: sid,
          update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Tail note..." } },
        },
      }) + "\n",
    );
    await waitFor(() => events.some((e) => e.updateKind === "prose"));

    // Disk log has a PLANNER_RESPONSE with a run_command tool call that agy acp never emitted over ACP
    const rows = [
      { type: "USER_INPUT", content: `<USER_REQUEST>\n${promptText}\n</USER_REQUEST>` },
      {
        type: "PLANNER_RESPONSE",
        model: "gemini-pro-orchestrator-neon",
        thinking: "Checking repo state",
        tool_calls: [
          {
            id: "tc-disk-1",
            name: "run_command",
            args: { CommandLine: "git status -s" },
          },
        ],
      },
      {
        type: "GENERIC",
        content: "Command exited with code 0\n\nCommand output:\nM server.js",
      },
    ];
    fs.writeFileSync(logPath, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
    const diskPage = readTranscriptPageFromDisk(sid, { cwd: cfg.defaultCwd, geminiRoot });
    assert.equal(bridge.syncLiveDiskProgress(sid, diskPage), true);

    const diskSyncEv = events.find((e) => e.type === "session_update" && e.updateKind === "disk_sync");
    assert.ok(diskSyncEv);
    assert.ok((diskSyncEv.tailMessage?.blocks || []).some((b) => b.type === "commands"));
    assert.ok((diskSyncEv.tailMessage?.blocks || []).some((b) => b.type === "prose" && b.markdown.includes("Tail note...")));

    // Also verify turn_error reconciles additional disk tool calls missed during a failing/interrupted turn
    const rows2 = [
      ...rows,
      {
        type: "PLANNER_RESPONSE",
        tool_calls: [
          { id: "tc-disk-2", name: "read_file", args: { Path: "/home/dev/Projects/agyremote/package.json" } },
        ],
      },
      { type: "GENERIC", content: "File contents OK" },
    ];
    fs.writeFileSync(logPath, rows2.map((r) => JSON.stringify(r)).join("\n") + "\n");

    const turnErrP = new Promise((resolve) => {
      const h = (e) => {
        if (e.type === "turn_error") {
          bridge.off("session_event", h);
          resolve(e);
        }
      };
      bridge.on("session_event", h);
    });
    const rpcId = child._activePromptRpcId;
    child._activePromptRpcId = null;
    child.stdout.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: rpcId,
        error: { code: -32000, message: "Upstream interrupted" },
      }) + "\n",
    );
    const errEv = await turnErrP;
    assert.equal(errEv.messagesReconciled, true);
    assert.ok(
      errEv.reconciledMessages.some((m) =>
        (m.blocks || []).some((b) => b.type === "reads"),
      ),
    );
  } finally {
    await bridge.shutdown();
    fs.rmSync(cfgDir, { recursive: true, force: true });
    fs.rmSync(geminiRoot, { recursive: true, force: true });
  }
});

test("AcpBridge syncLiveDiskProgress avoids duplicating trailing thinking and lagged exit_plan_mode banners", async () => {
  const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-acptest-planrace-cfg-"));
  const geminiRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-acptest-planrace-gem-"));
  const { child } = createFakeAcpChild();

  const cfg = {
    agyBin: "agy",
    processPerSession: true,
    sandbox: false,
    defaultCwd: "/home/dev/Projects/agyremote",
    defaultModel: "gemini-4-neon",
    defaultEffort: "high",
    defaultMode: "default",
    allowlist: [],
  };
  const bridge = new AcpBridge(() => cfg, {
    spawnFn: () => child,
    chatModelStore: new ChatModelStore({ configDir: cfgDir }),
    geminiRoot,
    diskToolSyncLagMs: 0,
  });

  try {
    const created = await bridge.createSession({ cwd: cfg.defaultCwd });
    const sid = created.sessionId;
    const logDir = path.join(geminiRoot, "brain", sid, ".system_generated", "logs");
    fs.mkdirSync(logDir, { recursive: true });
    const logPath = path.join(logDir, "transcript_full.jsonl");

    const events = [];
    bridge.on("session_event", (e) => events.push(e));

    const promptText = "0.5.0 and approved";
    await bridge.sendPrompt(sid, { text: promptText });
    await waitFor(() => Boolean(child._activePromptRpcId));

    const thoughtText = "PermissionActionReceiver.kt already handles proper URL encoding for request identifiers.";
    child.stdout.write(
      JSON.stringify({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: sid,
          update: { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: thoughtText } },
        },
      }) + "\n",
    );
    await waitFor(() => events.some((e) => e.updateKind === "thinking"));

    // Disk flushes the thinking + exit_plan_mode before ACP delivers tool_call
    const planBody = "## Native Parity Implementation Plan\n1. Update BackNavigation.kt\n2. Add tests";
    const rows = [
      { type: "USER_INPUT", content: `<USER_REQUEST>\n${promptText}\n</USER_REQUEST>` },
      {
        type: "PLANNER_RESPONSE",
        model: "gemini-pro-orchestrator-neon",
        thinking: thoughtText,
        tool_calls: [
          {
            name: "exit_plan_mode",
            args: { plan: planBody },
          },
        ],
      },
      {
        type: "GENERIC",
        content: "Created At: 2026-12-07T19:14:44-08:00\nCompleted At: 2026-12-07T19:14:44-08:00\nPlan mode is off.",
      },
    ];
    fs.writeFileSync(logPath, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
    const diskPage = readTranscriptPageFromDisk(sid, { cwd: cfg.defaultCwd, geminiRoot });
    assert.equal(bridge.syncLiveDiskProgress(sid, diskPage), true);

    const afterDiskBlocks = bridge.loadedSessions.get(sid).transcript.messages.at(-1).blocks;
    assert.equal(afterDiskBlocks.filter((b) => b.type === "thinking").length, 1);
    assert.equal(afterDiskBlocks.filter((b) => b.type === "plan_mode").length, 1);

    // Late ACP exit_plan_mode (in_progress with empty args -> completed) must claim the disk-synced banner
    const beforeLagCount = events.filter((e) => e.type === "session_update" && e.updateKind === "tool").length;
    child.stdout.write(
      JSON.stringify({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: sid,
          update: {
            sessionUpdate: "tool_call",
            toolCallId: "acp-exit-1",
            name: "exit_plan_mode",
            status: "in_progress",
            args: {},
          },
        },
      }) +
        "\n" +
        JSON.stringify({
          jsonrpc: "2.0",
          method: "session/update",
          params: {
            sessionId: sid,
            update: {
              sessionUpdate: "tool_call_update",
              toolCallId: "acp-exit-1",
              status: "completed",
            },
          },
        }) +
        "\n",
    );
    await waitFor(
      () => events.filter((e) => e.type === "session_update" && e.updateKind === "tool").length >= beforeLagCount + 2,
    );

    const midBlocks = bridge.loadedSessions.get(sid).transcript.messages.at(-1).blocks;
    assert.equal(midBlocks.filter((b) => b.type === "thinking").length, 1);
    const midPlans = midBlocks.filter((b) => b.type === "plan_mode");
    assert.equal(midPlans.length, 1);
    assert.equal(midPlans[0].action, "exit");
    assert.equal(midPlans[0].status, "done");
    assert.equal(midPlans[0].body, planBody);

    // Subsequent enter_plan_mode and genuine second exit_plan_mode in the same turn must still appear
    const beforePhase2 = events.filter((e) => e.type === "session_update" && e.updateKind === "tool").length;
    child.stdout.write(
      JSON.stringify({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: sid,
          update: { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "Need plan review." } },
        },
      }) +
        "\n" +
        JSON.stringify({
          jsonrpc: "2.0",
          method: "session/update",
          params: {
            sessionId: sid,
            update: {
              sessionUpdate: "tool_call",
              toolCallId: "acp-enter-1",
              name: "enter_plan_mode",
              status: "completed",
              args: { reason: "Checkpoint reached" },
            },
          },
        }) +
        "\n" +
        JSON.stringify({
          jsonrpc: "2.0",
          method: "session/update",
          params: {
            sessionId: sid,
            update: {
              sessionUpdate: "tool_call",
              toolCallId: "acp-exit-2",
              name: "exit_plan_mode",
              status: "completed",
              args: { plan: "## Phase 2 Plan\nContinue execution" },
            },
          },
        }) +
        "\n",
    );
    await waitFor(
      () => events.filter((e) => e.type === "session_update" && e.updateKind === "tool").length >= beforePhase2 + 2,
    );

    const finalBlocks = bridge.loadedSessions.get(sid).transcript.messages.at(-1).blocks;
    assert.deepEqual(
      finalBlocks.filter((b) => b.type === "plan_mode").map((b) => b.action),
      ["exit", "enter", "exit"],
    );
  } finally {
    await bridge.shutdown();
    fs.rmSync(cfgDir, { recursive: true, force: true });
    fs.rmSync(geminiRoot, { recursive: true, force: true });
  }
});

test("AcpBridge.sendPrompt persists arbitrary text/binary uploads under configDir/attachments, bounds large inline text, and avoids queued duplicates", async () => {
  const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-acptest-att-cfg-"));
  const geminiRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-acptest-att-gem-"));

  const promptMsgs = [];
  let pendingRpcId = null;
  const child = new EventEmitter();
  child.pid = 43434;
  child.killed = false;
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.kill = () => {
    child.killed = true;
    child.emit("exit", 0, "SIGTERM");
  };
  const rl = readline.createInterface({ input: child.stdin });
  rl.on("line", (line) => {
    if (!line.trim()) return;
    const msg = JSON.parse(line);
    if (msg.method === "initialize") {
      child.stdout.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id: msg.id,
          result: { protocolVersion: 1, agentInfo: { name: "Mock ACP", version: "1.5.25" } },
        }) + "\n",
      );
    } else if (msg.method === "session/new") {
      child.stdout.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id: msg.id,
          result: { sessionId: `att-sess-${msg.id}`, configOptions: [] },
        }) + "\n",
      );
    } else if (msg.method === "session/set_config_option") {
      child.stdout.write(
        JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { configOptions: [] } }) + "\n",
      );
    } else if (msg.method === "session/prompt") {
      promptMsgs.push(msg);
      const lastText = [...(msg.params?.prompt || [])].reverse().find((b) => b.type === "text")?.text || "";
      if (lastText.startsWith("HoldTurn:")) {
        pendingRpcId = msg.id;
      } else {
        child.stdout.write(
          JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } }) + "\n",
        );
      }
    }
  });

  const cfg = {
    agyBin: "agy",
    processPerSession: true,
    sandbox: false,
    defaultCwd: os.tmpdir(),
    defaultModel: "gemini-4-neon",
    defaultEffort: "high",
    defaultMode: "default",
    allowlist: [],
  };
  const bridge = new AcpBridge(() => cfg, {
    spawnFn: () => child,
    chatModelStore: new ChatModelStore({ configDir: cfgDir }),
    configDir: cfgDir,
    geminiRoot,
    useDiskTranscripts: false,
    useAntigravityModelState: false,
  });

  try {
    const created = await bridge.createSession({ cwd: os.tmpdir() });
    const sid = created.sessionId;
    const attDir = path.join(cfgDir, "attachments", sid);

    // 1. Small text (.log) + binary (.pdf) attachment while idle
    const binaryPayload = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x00, 0x01, 0x02]);
    await bridge.sendPrompt(sid, {
      text: "Check logs & pdf",
      attachments: [
        { kind: "file", name: "../evil/app.log", mimeType: "text/plain", text: "2026 ERR boom\n" },
        { kind: "file", name: "report.pdf", mimeType: "application/pdf", data: binaryPayload.toString("base64") },
      ],
    });
    await waitFor(() => promptMsgs.length === 1 && !bridge.loadedSessions.get(sid)?.busy);

    const files1 = fs.readdirSync(attDir).sort();
    assert.equal(files1.length, 2);
    const savedLogName = files1.find((f) => f.endsWith("-app.log"));
    const savedPdfName = files1.find((f) => f.endsWith("-report.pdf"));
    assert.ok(savedLogName);
    assert.ok(savedPdfName);
    assert.equal(fs.readFileSync(path.join(attDir, savedLogName), "utf8"), "2026 ERR boom\n");
    assert.deepEqual(fs.readFileSync(path.join(attDir, savedPdfName)), binaryPayload);
    if (process.platform !== "win32") {
      assert.equal(fs.statSync(path.join(attDir, savedLogName)).mode & 0o777, 0o600);
      assert.equal(fs.statSync(path.join(attDir, savedPdfName)).mode & 0o777, 0o600);
    }

    const blocks1 = promptMsgs[0].params.prompt;
    assert.equal(blocks1.length, 3);
    assert.equal(blocks1[0].type, "resource");
    assert.ok(blocks1[0].resource.uri.endsWith(savedLogName));
    assert.equal(blocks1[0].resource.text, "2026 ERR boom\n");
    assert.equal(blocks1[1].type, "resource");
    assert.match(blocks1[1].resource.text, /application\/pdf/);
    assert.ok(blocks1[1].resource.text.includes(path.join(attDir, savedPdfName)));
    assert.equal(blocks1[2].type, "text");

    // 2. Large text file (> 256 KiB) writes full content to disk but caps inline ACP text with excerpt + path
    const largeText = "LOGLINE_".repeat(40000); // ~320 KB
    await bridge.sendPrompt(sid, {
      text: "HoldTurn: large log + queue check",
      attachments: [{ kind: "file", name: "huge.log", mimeType: "text/plain", text: largeText }],
    });
    await waitFor(() => promptMsgs.length === 2 && Boolean(pendingRpcId));

    const filesAfterLarge = fs.readdirSync(attDir);
    assert.equal(filesAfterLarge.length, 3);
    const savedHugeName = filesAfterLarge.find((f) => f.endsWith("-huge.log"));
    assert.ok(savedHugeName);
    assert.equal(fs.readFileSync(path.join(attDir, savedHugeName), "utf8").length, largeText.length);
    const hugeBlock = promptMsgs[1].params.prompt[0];
    assert.ok(hugeBlock.resource.text.length < 32 * 1024);
    assert.match(hugeBlock.resource.text, /\[Truncated inline preview/);
    assert.ok(hugeBlock.resource.text.includes(path.join(attDir, savedHugeName)));

    // 3. Queuing a prompt with an uploaded file does NOT write to disk before drain
    const queuedRes = await bridge.sendPrompt(sid, {
      text: "Queued follow-up",
      queueIfBusy: true,
      attachments: [{ kind: "file", name: "queued.txt", mimeType: "text/plain", text: "from queue" }],
    });
    assert.equal(queuedRes.queued, true);
    assert.deepEqual(queuedRes.queueItem.displayAttachments, ["queued.txt"]);
    assert.equal(fs.readdirSync(attDir).length, 3);

    // Release active turn so queue drains and writes queued.txt once
    const rpcToFinish = pendingRpcId;
    pendingRpcId = null;
    child.stdout.write(
      JSON.stringify({ jsonrpc: "2.0", id: rpcToFinish, result: { stopReason: "end_turn" } }) + "\n",
    );
    await waitFor(() => promptMsgs.length === 3 && !bridge.loadedSessions.get(sid)?.busy);
    const filesFinal = fs.readdirSync(attDir);
    assert.equal(filesFinal.length, 4);
    assert.ok(filesFinal.some((f) => f.endsWith("-queued.txt")));

    // 4. Reject attachments > 6 MiB with statusCode 400
    await assert.rejects(
      () =>
        bridge.sendPrompt(sid, {
          text: "",
          attachments: [
            { kind: "file", name: "too-big.log", mimeType: "text/plain", text: "a".repeat(6 * 1024 * 1024 + 5) },
          ],
        }),
      (err) => err?.statusCode === 400 && /6 MB/i.test(err.message),
    );
  } finally {
    await bridge.shutdown();
    fs.rmSync(cfgDir, { recursive: true, force: true });
    fs.rmSync(geminiRoot, { recursive: true, force: true });
  }
});

test("AcpBridge agy getCatalog uses agy models without spawning session/new, persists provider_catalogs.json (0600), and reloads on cold boot", async () => {
  const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-acptest-cat-cfg-"));
  const geminiRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-acptest-cat-gem-"));
  const cfg = {
    agyBin: "agy",
    processPerSession: false,
    sandbox: false,
    defaultCwd: os.tmpdir(),
    defaultModel: "gemini-4-neon",
    defaultEffort: "high",
    defaultMode: "default",
    allowlist: [],
  };

  let spawnCount = 0;
  let cliCalls = 0;
  let cliPayload = [
    "gemini-4-neon-high\tGemini 4 Neon (High)",
    "gemini-4-neon-xhigh\tGemini 4 Neon (XHigh)",
    "gemini-4-neon-low\tGemini 4 Neon (Low)",
    "claude-opus-5-5-high\tClaude Opus 5.5 (High)",
    "claude-opus-5-5-low\tClaude Opus 5.5 (Low)",
  ].join("\n");

  const bridge1 = new AcpBridge(() => cfg, {
    providerId: "agy",
    configDir: cfgDir,
    geminiRoot,
    chatModelStore: new ChatModelStore({ configDir: cfgDir }),
    spawnFn: () => {
      spawnCount += 1;
      throw new Error("should not spawn ACP worker for agy models catalog");
    },
    fetchCliModelsFn: async () => {
      cliCalls += 1;
      return cliPayload;
    },
  });

  try {
    assert.equal(bridge1.getCachedCatalog(), null);
    const statusEvents = [];
    bridge1.on("status", (st) => statusEvents.push(st));

    const cat1 = await bridge1.getCatalog();
    assert.equal(spawnCount, 0);
    assert.equal(cliCalls, 1);
    assert.equal(statusEvents.length, 1);
    assert.deepEqual(
      cat1.configOptions.find((o) => o.id === "model").options,
      [
        { value: "gemini-4-neon", name: "Gemini 4 Neon" },
        { value: "claude-opus-5-5", name: "Claude Opus 5.5" },
      ],
    );
    assert.deepEqual(cat1.modelEfforts["gemini-4-neon"], ["low", "high", "xhigh"]);

    const cacheFile = path.join(cfgDir, "provider_catalogs.json");
    assert.equal(fs.existsSync(cacheFile), true);
    if (process.platform !== "win32") {
      assert.equal(fs.statSync(cacheFile).mode & 0o777, 0o600);
    }

    // Subsequent refresh with identical output should NOT emit redundant status event
    await bridge1.refreshCliModelsCatalog();
    assert.equal(cliCalls, 2);
    assert.equal(statusEvents.length, 1);

    // Changed CLI output updates disk cache and emits "status"
    cliPayload += "\ngemini-5-beta-low\tGemini 5 Beta (Low)\ngemini-5-beta-high\tGemini 5 Beta (High)\n";
    await bridge1.refreshCliModelsCatalog();
    assert.equal(cliCalls, 3);
    assert.equal(statusEvents.length, 2);

    // Cold boot of a new AcpBridge loads provider_catalogs.json immediately without spawning CLI or ACP
    let coldCliCalls = 0;
    const bridge2 = new AcpBridge(() => cfg, {
      providerId: "agy",
      configDir: cfgDir,
      geminiRoot,
      chatModelStore: new ChatModelStore({ configDir: cfgDir }),
      spawnFn: () => {
        throw new Error("should not spawn on cold cache hit");
      },
      fetchCliModelsFn: async () => {
        coldCliCalls += 1;
        return "";
      },
    });
    const coldCached = bridge2.getCachedCatalog();
    assert.ok(coldCached);
    assert.ok(
      coldCached.configOptions
        .find((o) => o.id === "model")
        .options.some((o) => o.value === "gemini-5-beta"),
    );
    const coldCat = await bridge2.getCatalog();
    assert.equal(coldCliCalls, 0);
    assert.deepEqual(coldCat.modelEfforts["gemini-5-beta"], ["low", "high"]);
    await bridge2.shutdown();
  } finally {
    await bridge1.shutdown();
    fs.rmSync(cfgDir, { recursive: true, force: true });
    fs.rmSync(geminiRoot, { recursive: true, force: true });
  }
});

test("AcpBridge coalesces rapid thinking/prose bursts while flushing transitions and clearing timers on turn_done", async () => {
  const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-acptest-coalesce-cfg-"));
  const geminiRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-acptest-coalesce-gem-"));
  const { child, finishSlowTurn } = createFakeAcpChild();

  const cfg = {
    agyBin: "agy",
    processPerSession: true,
    sandbox: false,
    defaultCwd: "/home/dev/Projects/agyremote",
    defaultModel: "gemini-4-neon",
    defaultEffort: "high",
    defaultMode: "default",
    allowlist: [],
  };
  const bridge = new AcpBridge(() => cfg, {
    spawnFn: () => child,
    chatModelStore: new ChatModelStore({ configDir: cfgDir }),
    geminiRoot,
    streamCoalesceMs: 50,
  });

  try {
    const created = await bridge.createSession({ cwd: cfg.defaultCwd });
    const sid = created.sessionId;
    const events = [];
    bridge.on("session_event", (e) => events.push(e));

    await bridge.sendPrompt(sid, { text: "Slow: burst test" });
    await waitFor(() => Boolean(child._activePromptRpcId));

    // 1. Burst 40 agent_thought_chunk updates: leading edge emits immediately, rest coalesce
    const lines = [];
    for (let i = 0; i < 40; i++) {
      lines.push(
        JSON.stringify({
          jsonrpc: "2.0",
          method: "session/update",
          params: {
            sessionId: sid,
            update: { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: `t${i} ` } },
          },
        }),
      );
    }
    child.stdout.write(lines.join("\n") + "\n");

    await waitFor(() => {
      const th = events.filter((e) => e.type === "session_update" && e.updateKind === "thinking");
      const last = th[th.length - 1];
      return Boolean(last?.tailMessage?.blocks?.some((b) => b.type === "thinking" && b.text.includes("t39 ")));
    });
    const thinkEvents = events.filter((e) => e.type === "session_update" && e.updateKind === "thinking");
    assert.ok(thinkEvents.length >= 1 && thinkEvents.length <= 4, `expected 1..4 coalesced events, got ${thinkEvents.length}`);
    assert.ok(thinkEvents[0].tailMessage.blocks[0].text.startsWith("t0 "));

    // 2. Transitioning thinking -> prose emits prose immediately with accumulated thinking intact
    const beforeBurst2 = events.length;
    child.stdout.write(
      [
        JSON.stringify({
          jsonrpc: "2.0",
          method: "session/update",
          params: {
            sessionId: sid,
            update: { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "pending-thought " } },
          },
        }),
        JSON.stringify({
          jsonrpc: "2.0",
          method: "session/update",
          params: {
            sessionId: sid,
            update: { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "tail-thought" } },
          },
        }),
        JSON.stringify({
          jsonrpc: "2.0",
          method: "session/update",
          params: {
            sessionId: sid,
            update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Prose start. " } },
          },
        }),
      ].join("\n") + "\n",
    );

    await waitFor(() => events.slice(beforeBurst2).some((e) => e.updateKind === "prose"));
    const proseEv = events.slice(beforeBurst2).find((e) => e.updateKind === "prose");
    assert.ok(proseEv);
    const thBlk = proseEv.tailMessage.blocks.find((b) => b.type === "thinking");
    assert.ok(thBlk.text.includes("tail-thought"));

    // 3. Burst followed by tool_call emits tool_call immediately with buffered prose included
    const beforeToolBurst = events.length;
    child.stdout.write(
      [
        JSON.stringify({
          jsonrpc: "2.0",
          method: "session/update",
          params: {
            sessionId: sid,
            update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "More prose. " } },
          },
        }),
        JSON.stringify({
          jsonrpc: "2.0",
          method: "session/update",
          params: {
            sessionId: sid,
            update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Before tool." } },
          },
        }),
        JSON.stringify({
          jsonrpc: "2.0",
          method: "session/update",
          params: {
            sessionId: sid,
            update: {
              sessionUpdate: "tool_call",
              toolCallId: "tc-c1",
              name: "shell",
              kind: "execute",
              status: "in_progress",
              args: { command: "ls" },
            },
          },
        }),
      ].join("\n") + "\n",
    );
    await waitFor(() => events.slice(beforeToolBurst).some((e) => e.updateKind === "tool"));
    const toolEv = events.slice(beforeToolBurst).find((e) => e.updateKind === "tool");
    assert.ok(toolEv.tailMessage.blocks.some((b) => b.type === "prose" && b.markdown.includes("Before tool.")));

    // 4. Buffered prose before turn_done clears pending timer so no trailing session_update fires after turn_done
    child.stdout.write(
      [
        JSON.stringify({
          jsonrpc: "2.0",
          method: "session/update",
          params: {
            sessionId: sid,
            update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Final buffered 1. " } },
          },
        }),
        JSON.stringify({
          jsonrpc: "2.0",
          method: "session/update",
          params: {
            sessionId: sid,
            update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Final buffered 2." } },
          },
        }),
      ].join("\n") + "\n",
    );
    finishSlowTurn(" Done.");
    await waitFor(() => events.some((e) => e.type === "turn_done"));
    const doneIdx = events.findIndex((e) => e.type === "turn_done");
    assert.ok(
      events[doneIdx].tailMessage.blocks.some((b) => b.type === "prose" && b.markdown.includes("Final buffered 2.")),
    );
    await new Promise((r) => setTimeout(r, 80));
    const afterDoneUpdates = events.slice(doneIdx + 1).filter((e) => e.type === "session_update");
    assert.equal(afterDoneUpdates.length, 0);
    assert.equal(bridge._streamCoalesce.size, 0);
  } finally {
    await bridge.shutdown();
    fs.rmSync(cfgDir, { recursive: true, force: true });
    fs.rmSync(geminiRoot, { recursive: true, force: true });
  }
});

test("AcpBridge emits incremental tailPatch deltas that coalesce cleanly and reconstruct exact tailMessage across thinking, prose, and tool calls", async () => {
  const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-acptest-patch-cfg-"));
  const geminiRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-acptest-patch-gem-"));
  const { child, finishSlowTurn } = createFakeAcpChild();

  const cfg = {
    agyBin: "agy",
    processPerSession: true,
    sandbox: false,
    defaultCwd: "/home/dev/Projects/agyremote",
    defaultModel: "gemini-4-neon",
    defaultEffort: "high",
    defaultMode: "default",
    allowlist: [],
  };
  const bridge = new AcpBridge(() => cfg, {
    spawnFn: () => child,
    chatModelStore: new ChatModelStore({ configDir: cfgDir }),
    geminiRoot,
    streamCoalesceMs: 50,
  });

  try {
    const created = await bridge.createSession({ cwd: cfg.defaultCwd });
    const sid = created.sessionId;
    const events = [];
    bridge.on("session_event", (e) => events.push(e));

    await bridge.sendPrompt(sid, { text: "Slow: tailPatch test" });
    await waitFor(() => Boolean(child._activePromptRpcId));

    // 1. Burst 20 thinking chunks
    const thinkBurst = Array.from({ length: 20 }, (_, i) =>
      JSON.stringify({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: sid,
          update: { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: `th${i} ` } },
        },
      }),
    );
    child.stdout.write(thinkBurst.join("\n") + "\n");
    await waitFor(() =>
      events.some((e) => e.updateKind === "thinking" && e.tailMessage?.blocks?.[0]?.text?.includes("th19 ")),
    );

    // 2. Buffered thinking -> prose transition + buffered prose -> tool_call -> update -> trailing prose
    child.stdout.write(
      [
        JSON.stringify({
          jsonrpc: "2.0",
          method: "session/update",
          params: { sessionId: sid, update: { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "buf-th-1 " } } },
        }),
        JSON.stringify({
          jsonrpc: "2.0",
          method: "session/update",
          params: { sessionId: sid, update: { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "buf-th-2" } } },
        }),
        JSON.stringify({
          jsonrpc: "2.0",
          method: "session/update",
          params: { sessionId: sid, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Prose A " } } },
        }),
      ].join("\n") + "\n",
    );
    await waitFor(() => events.some((e) => e.updateKind === "prose"));

    child.stdout.write(
      [
        JSON.stringify({
          jsonrpc: "2.0",
          method: "session/update",
          params: { sessionId: sid, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Prose B " } } },
        }),
        JSON.stringify({
          jsonrpc: "2.0",
          method: "session/update",
          params: { sessionId: sid, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Prose C" } } },
        }),
        JSON.stringify({
          jsonrpc: "2.0",
          method: "session/update",
          params: {
            sessionId: sid,
            update: {
              sessionUpdate: "tool_call",
              toolCallId: "tc-p1",
              name: "read_file",
              kind: "read",
              status: "in_progress",
              args: { path: "server.js" },
            },
          },
        }),
        JSON.stringify({
          jsonrpc: "2.0",
          method: "session/update",
          params: {
            sessionId: sid,
            update: {
              sessionUpdate: "tool_call_update",
              toolCallId: "tc-p1",
              name: "read_file",
              kind: "read",
              status: "completed",
              args: { path: "server.js" },
            },
          },
        }),
        JSON.stringify({
          jsonrpc: "2.0",
          method: "session/update",
          params: { sessionId: sid, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "End." } } },
        }),
      ].join("\n") + "\n",
    );
    await waitFor(() =>
      events.some((e) => e.updateKind === "prose" && e.tailPatch?.block?.markdown === "End."),
    );

    finishSlowTurn("");
    await waitFor(() => events.some((e) => e.type === "turn_done"));

    // Reconstruct assistant message solely from tailPatch deltas
    let reconstructed = null;
    const patchEvents = events.filter((e) => e.type === "session_update" && e.tailPatch);
    assert.ok(patchEvents.length >= 5);
    assert.equal(patchEvents[0].tailPatch.op, "set_block");
    assert.ok(patchEvents.some((e) => e.tailPatch.op === "append_text"));

    for (const ev of patchEvents) {
      assert.equal(ev.liveChecklist, undefined);
      const p = ev.tailPatch;
      if (p.op === "set_block") {
        if (!reconstructed) {
          assert.equal(p.blockIndex, 0);
          assert.equal(p.blockCount, 1);
          reconstructed = { id: p.messageId, role: "assistant", blocks: [structuredClone(p.block)] };
        } else {
          assert.equal(reconstructed.id, p.messageId);
          if (p.blockIndex === reconstructed.blocks.length) {
            assert.equal(p.blockCount, reconstructed.blocks.length + 1);
            reconstructed.blocks.push(structuredClone(p.block));
          } else {
            assert.equal(p.blockCount, reconstructed.blocks.length);
            reconstructed.blocks[p.blockIndex] = structuredClone(p.block);
          }
        }
      } else if (p.op === "append_text") {
        assert.ok(reconstructed);
        assert.equal(reconstructed.id, p.messageId);
        assert.equal(reconstructed.blocks.length, p.blockCount);
        const blk = reconstructed.blocks[p.blockIndex];
        assert.equal(blk.type, p.blockType);
        if (p.blockType === "thinking") {
          assert.equal(blk.text.length, p.prevLen);
          blk.text += p.text;
        } else {
          assert.equal(blk.markdown.length, p.prevLen);
          blk.markdown += p.text;
        }
      }
    }

    const doneEv = events.find((e) => e.type === "turn_done");
    assert.ok(doneEv.liveChecklist !== undefined);
    assert.deepEqual(reconstructed.blocks, doneEv.tailMessage.blocks);
  } finally {
    await bridge.shutdown();
    fs.rmSync(cfgDir, { recursive: true, force: true });
    fs.rmSync(geminiRoot, { recursive: true, force: true });
  }
});

function createFake1531AcpChild() {
  const child = new EventEmitter();
  child.pid = 53100;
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
  const familyDefaultEffort = {
    "gemini-4-neon": "high",
    "gemini-4-carbon": "medium",
    "gemini-4-hydrogen": "high",
    "claude-opus-5-5": "low",
    "claude-sonnet-5-5": "low",
  };
  const buildConfigOptions = () => [
    { id: "model", currentValue: curModel, options: [] },
    {
      id: "thought_level",
      currentValue: curEffort,
      options: [
        { value: "low", name: "Low" },
        { value: "medium", name: "Medium" },
        { value: "high", name: "High" },
      ],
    },
    { id: "mode", currentValue: curMode, options: [] },
  ];

  const sentToChild = [];
  let pendingSlowPrompt = null;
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
          result: { protocolVersion: 1, agentInfo: { name: "Mock ACP", version: "1.5.31" } },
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
          result: { sessionId: `fake-1531-${msg.id}`, configOptions: buildConfigOptions() },
        }) + "\n",
      );
    } else if (msg.method === "session/set_config_option") {
      if (msg.params.configId === "model") {
        curModel = msg.params.value;
        curEffort = familyDefaultEffort[curModel] || "high";
      } else if (msg.params.configId === "thought_level") {
        curEffort = msg.params.value;
      } else if (msg.params.configId === "mode") {
        curMode = msg.params.value;
      }
      child.stdout.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id: msg.id,
          result: { configOptions: buildConfigOptions() },
        }) + "\n",
      );
    } else if (msg.method === "session/close") {
      child.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: {} }) + "\n");
    } else if (msg.method === "session/prompt") {
      const promptText = msg.params?.prompt?.[0]?.text || "";
      const sid = msg.params.sessionId;
      if (promptText.trim() === "/usage") {
        child.stdout.write(
          JSON.stringify({
            jsonrpc: "2.0",
            method: "session/update",
            params: {
              sessionId: sid,
              update: { sessionUpdate: "usage_update", used: 42000, size: 1048576 },
            },
          }) + "\n",
        );
        child.stdout.write(
          JSON.stringify({
            jsonrpc: "2.0",
            method: "session/update",
            params: {
              sessionId: sid,
              update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Context: 42k / 1M" } },
            },
          }) + "\n",
        );
        child.stdout.write(
          JSON.stringify({
            jsonrpc: "2.0",
            id: msg.id,
            result: { stopReason: "end_turn" },
          }) + "\n",
        );
      } else if (promptText.startsWith("BusyAll:")) {
        pendingSlowPrompt = { rpcId: msg.id, sid };
        child.stdout.write(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 9011,
            method: "session/request_permission",
            params: {
              sessionId: sid,
              toolCall: { toolCallId: "tc-b1", name: "run_command", kind: "execute", args: { CommandLine: "sleep 5" } },
              options: [
                { optionId: "allow_once", name: "Allow once", kind: "allow_once" },
                { optionId: "reject_once", name: "Deny", kind: "reject_once" },
              ],
            },
          }) + "\n",
        );
        child.stdout.write(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 9012,
            method: "elicitation/create",
            params: {
              sessionId: sid,
              toolCallId: "tc-b2",
              mode: "form",
              message: "Need input",
              requestedSchema: {
                type: "object",
                properties: { q1: { type: "string", title: "Pick" } },
              },
            },
          }) + "\n",
        );
      } else if (promptText.startsWith("McpElicit:")) {
        pendingSlowPrompt = { rpcId: msg.id, sid, toolCallId: "tc-mcp-1", elicitId: 9013 };
        child.stdout.write(
          JSON.stringify({
            jsonrpc: "2.0",
            method: "session/update",
            params: {
              sessionId: sid,
              update: {
                sessionUpdate: "tool_call",
                toolCallId: "tc-mcp-1",
                name: "mcp__github__create_issue",
                status: "in_progress",
                args: { repo: "a/b", title: "Bug" },
              },
            },
          }) + "\n",
        );
        child.stdout.write(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 9013,
            method: "elicitation/create",
            params: {
              sessionId: sid,
              toolCallId: "tc-mcp-1",
              mode: "form",
              message: "Confirm GitHub issue creation",
              requestedSchema: {
                type: "object",
                properties: { ok: { type: "string", oneOf: [{ const: "y", title: "Yes" }] } },
              },
            },
          }) + "\n",
        );
      } else if (promptText.startsWith("AskQOnly:")) {
        pendingSlowPrompt = { rpcId: msg.id, sid, toolCallId: "tc-aq-only", elicitId: 9014 };
        child.stdout.write(
          JSON.stringify({
            jsonrpc: "2.0",
            method: "session/update",
            params: {
              sessionId: sid,
              update: {
                sessionUpdate: "tool_call",
                toolCallId: "tc-aq-only",
                name: "ask_question",
                status: "in_progress",
                args: { questions: [{ question: "Q1" }] },
              },
            },
          }) + "\n",
        );
        child.stdout.write(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 9014,
            method: "elicitation/create",
            params: {
              sessionId: sid,
              toolCallId: "tc-aq-only",
              mode: "form",
              message: "Answer",
              requestedSchema: {
                type: "object",
                properties: { q1: { type: "string", title: "Q1" } },
              },
            },
          }) + "\n",
        );
      }
    } else if (pendingSlowPrompt && pendingSlowPrompt.elicitId != null && msg.id === pendingSlowPrompt.elicitId) {
      const { rpcId, sid, toolCallId } = pendingSlowPrompt;
      pendingSlowPrompt = null;
      child.stdout.write(
        JSON.stringify({
          jsonrpc: "2.0",
          method: "session/update",
          params: {
            sessionId: sid,
            update: { sessionUpdate: "tool_call_update", toolCallId, status: "completed" },
          },
        }) + "\n",
      );
      child.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: rpcId, result: { stopReason: "end_turn" } }) + "\n");
    }
  });

  const resolvePendingPrompt = (stopReason = "cancelled") => {
    if (!pendingSlowPrompt) return false;
    const { rpcId } = pendingSlowPrompt;
    pendingSlowPrompt = null;
    child.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: rpcId, result: { stopReason } }) + "\n");
    return true;
  };

  child.stdin.on("finish", () => {
    setImmediate(() => child.emit("exit", 0, null));
  });

  return { child, sentToChild, resolvePendingPrompt };
}

test("AcpBridge preserves ACP family default effort on model-only switch and sends explicit effort changes", async () => {
  const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-1531-effort-"));
  const { child, sentToChild } = createFake1531AcpChild();
  const store = new ChatModelStore({ configDir: cfgDir });
  const cfg = {
    agyBin: "agy",
    processPerSession: false,
    sandbox: false,
    defaultCwd: "/home/dev/Projects/agyremote",
    defaultModel: "gemini-4-neon",
    defaultEffort: "high",
    defaultMode: "default",
    allowlist: [],
  };
  const bridge = new AcpBridge(() => cfg, {
    spawnFn: () => child,
    chatModelStore: store,
    idleSessionTtlMs: 0,
  });

  try {
    const sess = await bridge.createSession({ cwd: cfg.defaultCwd });
    const baseRpcCount = sentToChild.length;

    const switched = await bridge.setSessionModelState(sess.sessionId, { model: "claude-opus-5-5" });
    const switchSetRpcs = sentToChild
      .slice(baseRpcCount)
      .filter((m) => m.method === "session/set_config_option");
    assert.deepEqual(
      switchSetRpcs.map((m) => m.params),
      [{ sessionId: sess.sessionId, configId: "model", value: "claude-opus-5-5" }],
    );
    assert.equal(switched.modelState.model, "claude-opus-5-5");
    assert.equal(switched.modelState.effort, "low");
    assert.equal(store.get(sess.sessionId).effort, "low");

    const explicitRpcStart = sentToChild.length;
    const explicit = await bridge.setSessionModelState(sess.sessionId, {
      model: "claude-opus-5-5",
      effort: "high",
    });
    const explicitSetRpcs = sentToChild
      .slice(explicitRpcStart)
      .filter((m) => m.method === "session/set_config_option");
    assert.deepEqual(
      explicitSetRpcs.map((m) => m.params),
      [{ sessionId: sess.sessionId, configId: "thought_level", value: "high" }],
    );
    assert.equal(explicit.modelState.effort, "high");
    assert.equal(store.get(sess.sessionId).effort, "high");
  } finally {
    await bridge.shutdown();
    fs.rmSync(cfgDir, { recursive: true, force: true });
  }
});

test("AcpBridge protects ephemeral /usage replies from being wiped by prior disk turns", async () => {
  const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-1531-usage-cfg-"));
  const geminiRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-1531-usage-gem-"));
  const { child } = createFake1531AcpChild();
  const cfg = {
    agyBin: "agy",
    processPerSession: false,
    sandbox: false,
    defaultCwd: "/home/dev/Projects/agyremote",
    defaultModel: "gemini-4-neon",
    defaultEffort: "high",
    defaultMode: "default",
    allowlist: [],
  };
  const bridge = new AcpBridge(() => cfg, {
    spawnFn: () => child,
    chatModelStore: new ChatModelStore({ configDir: cfgDir }),
    geminiRoot,
    idleSessionTtlMs: 0,
  });

  try {
    const sess = await bridge.createSession({ cwd: cfg.defaultCwd });
    const sid = sess.sessionId;
    const logDir = path.join(geminiRoot, "brain", sid, ".system_generated", "logs");
    fs.mkdirSync(logDir, { recursive: true });
    fs.writeFileSync(
      path.join(logDir, "transcript_full.jsonl"),
      [
        { type: "USER_INPUT", content: "<USER_REQUEST>\nEarlier real turn\n</USER_REQUEST>" },
        { type: "CODE_ACTION", name: "run_command", command: "npm test", exit_code: 0, output: "ok" },
        {
          type: "CHECKPOINT",
          input_tokens: 140000,
          cache_read_tokens: 0,
          output_tokens: 1000,
          created_at: "2026-12-15T09:00:00Z",
          content: "Prior compaction",
        },
        {
          type: "PLANNER_RESPONSE",
          model: "gemini-4-neon",
          input_tokens: 150000,
          cache_read_tokens: 0,
          output_tokens: 500,
          content: "Earlier answer",
        },
      ]
        .map((r) => JSON.stringify(r))
        .join("\n") + "\n",
    );

    const events = [];
    bridge.on("session_event", (ev) => events.push(ev));
    const turnDoneP = new Promise((resolve) => {
      const h = (ev) => {
        if (ev.type === "turn_done" && ev.sessionId === sid) {
          bridge.off("session_event", h);
          resolve(ev);
        }
      };
      bridge.on("session_event", h);
    });

    await bridge.sendPrompt(sid, { text: "/usage" });
    const doneEv = await turnDoneP;
    assert.equal(doneEv.messagesReconciled, false);
    assert.equal(doneEv.usage?.used, 42000);
    assert.equal(
      doneEv.tailMessage?.blocks?.some((b) => b.type === "prose" && b.markdown.includes("Context: 42k / 1M")),
      true,
    );

    await new Promise((r) => setTimeout(r, 500));
    const lateClobbers = events.filter(
      (e) => e.type === "session_update" && (e.updateKind === "disk_sync" || e.updateKind === "compaction"),
    );
    assert.equal(lateClobbers.length, 0);
    const loaded = bridge.loadedSessions.get(sid);
    assert.equal(loaded.transcript.usage.used, 42000);
    assert.equal(loaded.transcript.messages[loaded.transcript.messages.length - 1].id, doneEv.tailMessage.id);
  } finally {
    await bridge.shutdown();
    fs.rmSync(cfgDir, { recursive: true, force: true });
    fs.rmSync(geminiRoot, { recursive: true, force: true });
  }
});

test("AcpBridge closeSession({ cancelIfBusy: true }) clears queue, cancels turn & interactions, closes RPC, and ignores late prompt completion", async () => {
  const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-1531-close-"));
  const { child, sentToChild, resolvePendingPrompt } = createFake1531AcpChild();
  const cfg = {
    agyBin: "agy",
    processPerSession: false,
    sandbox: false,
    defaultCwd: "/home/dev/Projects/agyremote",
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
    const sid = sess.sessionId;
    const bothAskedP = new Promise((resolve) => {
      let sawPerm = false;
      let sawQ = false;
      const h = (ev) => {
        if (ev.type === "permission_request") sawPerm = true;
        if (ev.type === "question_request") sawQ = true;
        if (sawPerm && sawQ) {
          bridge.off("session_event", h);
          resolve();
        }
      };
      bridge.on("session_event", h);
    });

    await bridge.sendPrompt(sid, { text: "BusyAll: test" });
    await bothAskedP;
    const queued = await bridge.sendPrompt(sid, { text: "Follow-up queued", queueIfBusy: true });
    assert.equal(queued.queued, true);

    await bridge.closeSession(sid, { cancelIfBusy: true });

    assert.equal(bridge.loadedSessions.has(sid), false);
    assert.equal(bridge.pendingPermissions.size, 0);
    assert.equal(bridge.pendingQuestions.size, 0);
    assert.equal(sentToChild.some((m) => m.method === "session/cancel" && m.params?.sessionId === sid), true);
    assert.equal(sentToChild.some((m) => m.method === "session/close" && m.params?.sessionId === sid), true);
    assert.equal(events.some((e) => e.type === "queue_updated" && e.queuedMessages.length === 0), true);
    assert.equal(events.some((e) => e.type === "permission_resolved" && e.decision === "Denied"), true);
    assert.equal(events.some((e) => e.type === "question_resolved"), true);
    assert.equal(events.some((e) => e.type === "session_detached" && e.sessionId === sid && e.reason === "closed"), true);

    const countBeforeLate = events.length;
    assert.equal(resolvePendingPrompt("cancelled"), true);
    await new Promise((r) => setTimeout(r, 30));
    const lateEvents = events.slice(countBeforeLate).filter((e) => e.type === "turn_done" || e.type === "turn_error");
    assert.equal(lateEvents.length, 0);
  } finally {
    await bridge.shutdown();
    fs.rmSync(cfgDir, { recursive: true, force: true });
  }
});

test("AcpBridge includes toolName and formatted toolArgsText on non-ask_question elicitation/create while omitting ask_question", async () => {
  const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-1531-toolargs-"));
  const { child } = createFake1531AcpChild();
  const cfg = {
    agyBin: "agy",
    processPerSession: false,
    sandbox: false,
    defaultCwd: "/home/dev/Projects/agyremote",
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
    const sess = await bridge.createSession({ cwd: cfg.defaultCwd });

    const waitNext = (type, pred = () => true) =>
      new Promise((resolve) => {
        const h = (ev) => {
          if (ev.type === type && pred(ev)) {
            bridge.off("session_event", h);
            resolve(ev);
          }
        };
        bridge.on("session_event", h);
      });

    const qReq1P = waitNext("question_request");
    const done1P = waitNext("turn_done");
    await bridge.sendPrompt(sess.sessionId, { text: "McpElicit: create issue" });
    const req1 = (await qReq1P).request;
    assert.equal(req1.toolName, "mcp__github__create_issue");
    assert.deepEqual(JSON.parse(req1.toolArgsText), { repo: "a/b", title: "Bug" });
    bridge.resolveQuestion(req1.requestId, { action: "accept", content: { ok: "y" } });
    await done1P;

    const qReq2P = waitNext("question_request");
    const done2P = waitNext("turn_done");
    await bridge.sendPrompt(sess.sessionId, { text: "AskQOnly: ask question" });
    const req2 = (await qReq2P).request;
    assert.equal(req2.toolName, "ask_question");
    assert.equal(req2.toolArgsText, undefined);
    bridge.resolveQuestion(req2.requestId, { action: "accept", content: { q1: "yes" } });
    await done2P;
  } finally {
    await bridge.shutdown();
    fs.rmSync(cfgDir, { recursive: true, force: true });
  }
});

test("AcpBridge injects per-device MCPs across new/resume/load/fork, dedupes native Antigravity names, bridges non-HTTP ACP via stdio, keeps getCatalog probe empty, and revokes on close/shutdown", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-acp-mcp-"));
  const homeDir = path.join(tmpDir, "home");
  const cfgDir = path.join(tmpDir, "cfg");
  const agyRepo = path.join(tmpDir, "repo");
  fs.mkdirSync(path.join(homeDir, ".gemini", "config"), { recursive: true });
  fs.mkdirSync(agyRepo, { recursive: true });
  fs.writeFileSync(
    path.join(homeDir, ".gemini", "config", "mcp_config.json"),
    JSON.stringify({ mcpServers: { native_one: { command: "native-bin" } } }),
  );

  const store = new McpStore({ configDir: cfgDir, homeDir });
  store.saveServer("native_one", {
    enabled: true,
    transport: { type: "stdio", command: "dup-cmd", args: [], env: [] },
  });
  store.saveServer("local_tool", {
    enabled: true,
    transport: {
      type: "stdio",
      command: process.execPath,
      args: ["-e", "process.exit(0)"],
      env: [{ name: "DEMO_KEY", value: "demo-val", sensitive: false }],
    },
  });
  store.saveServer("remote_oauth", {
    enabled: true,
    transport: {
      type: "http",
      url: "https://mcp.example.com/mcp",
      headers: [],
      oauth: { enabled: true },
    },
  });
  store.setOAuthToken("remote_oauth", {
    serverUrl: "https://mcp.example.com/mcp",
    accessToken: "tok-1",
  });

  const oauth = new McpOAuthManager({ mcpStore: store });
  const gateway = new McpGateway({
    mcpStore: store,
    mcpOAuth: oauth,
    getLoopbackBaseUrl: () => "http://127.0.0.1:5999",
  });

  const makeMockChild = ({ supportsHttp }) => {
    const child = new EventEmitter();
    child.pid = supportsHttp ? 61001 : 61002;
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    const sent = [];
    let seq = 1;
    const rl = readline.createInterface({ input: child.stdin });
    child.kill = () => {
      rl.close();
      child.emit("exit", 0, "SIGTERM");
    };
    rl.on("line", (line) => {
      if (!line.trim()) return;
      const msg = JSON.parse(line);
      sent.push(msg);
      if (msg.method === "initialize") {
        child.stdout.write(
          JSON.stringify({
            jsonrpc: "2.0",
            id: msg.id,
            result: {
              protocolVersion: 1,
              agentInfo: { name: supportsHttp ? "MockAgy" : "MockNoHttp", version: "1.5.31" },
              agentCapabilities: {
                loadSession: true,
                mcpCapabilities: { http: supportsHttp },
                sessionCapabilities: { list: {}, resume: {}, fork: {}, delete: {} },
              },
            },
          }) + "\n",
        );
      } else if (msg.method === "session/new") {
        child.stdout.write(
          JSON.stringify({
            jsonrpc: "2.0",
            id: msg.id,
            result: {
              sessionId: `mcp-sess-${seq++}`,
              configOptions: [{ id: "model", category: "model", currentValue: "m1", options: [{ value: "m1", name: "M1" }] }],
            },
          }) + "\n",
        );
      } else if (msg.method === "session/resume" || msg.method === "session/load") {
        child.stdout.write(
          JSON.stringify({
            jsonrpc: "2.0",
            id: msg.id,
            result: { sessionId: msg.params.sessionId, configOptions: [] },
          }) + "\n",
        );
      } else if (msg.method === "session/fork") {
        child.stdout.write(
          JSON.stringify({
            jsonrpc: "2.0",
            id: msg.id,
            result: { sessionId: "mcp-forked-1", configOptions: [] },
          }) + "\n",
        );
      } else if (msg.method === "session/list") {
        child.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { sessions: [] } }) + "\n");
      } else if (msg.method === "session/set_config_option") {
        child.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { configOptions: [] } }) + "\n");
      } else if (msg.method === "session/close" || msg.method === "session/delete") {
        child.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: {} }) + "\n");
      }
    });
    return { child, sent };
  };

  try {
    // 1. Antigravity bridge with http capability + profile dedupe
    const agyMock = makeMockChild({ supportsHttp: true });
    const agyBridge = new AcpBridge(
      () => ({
        agyBin: "agy",
        processPerSession: false,
        sandbox: false,
        defaultCwd: agyRepo,
        defaultModel: "gemini-4-neon",
        defaultEffort: "high",
        defaultMode: "default",
        allowlist: [],
      }),
      {
        spawnFn: () => agyMock.child,
        useDiskTranscripts: false,
        chatModelStore: new ChatModelStore({ configDir: cfgDir }),
        mcpResolver: gateway,
        idleSessionTtlMs: 0,
      },
    );

    const created = await agyBridge.createSession({ cwd: agyRepo });
    const newRpc = agyMock.sent.find((m) => m.method === "session/new");
    assert.ok(Array.isArray(newRpc.params.mcpServers));
    assert.deepEqual(
      newRpc.params.mcpServers.map((s) => s.name),
      ["local_tool", "remote_oauth"],
    );
    assert.equal(newRpc.params.mcpServers[0].type, undefined);
    assert.equal(newRpc.params.mcpServers[0].command, process.execPath);
    assert.equal(newRpc.params.mcpServers[1].type, "http");
    assert.equal(newRpc.params.mcpServers[1].url, "http://127.0.0.1:5999/mcp/up/remote_oauth");
    assert.match(newRpc.params.mcpServers[1].headers[0].value, /^Bearer /);
    assert.equal(gateway._bySessionKey.has(`agy:${created.sessionId}`), true);

    await agyBridge.resumeSession({ sessionId: "res-sid-1", cwd: agyRepo });
    const resRpc = agyMock.sent.find((m) => m.method === "session/resume" && m.params.sessionId === "res-sid-1");
    assert.equal(resRpc.params.mcpServers.length, 2);

    await agyBridge.loadSession({ sessionId: "load-sid-1", cwd: agyRepo, force: true });
    const loadRpc = agyMock.sent.find((m) => m.method === "session/load" && m.params.sessionId === "load-sid-1");
    assert.equal(loadRpc.params.mcpServers.length, 2);

    await agyBridge.closeSession(created.sessionId, { cancelIfBusy: true });
    assert.equal(gateway._bySessionKey.has(`agy:${created.sessionId}`), false);
    await agyBridge.shutdown();
    assert.equal(gateway._bySessionKey.has("agy:res-sid-1"), false);
    assert.equal(gateway._bySessionKey.has("agy:load-sid-1"), false);

    // 2. Non-HTTP ACP provider: probe getCatalog keeps mcpServers: [], fork passes bridged stdio entry, shutdown revokes
    const ocMock = makeMockChild({ supportsHttp: false });
    const ocBridge = new AcpBridge(
      () => ({
        defaultCwd: agyRepo,
        opencodeEnabled: true,
        opencodeBin: "opencode",
        allowlist: [],
      }),
      {
        spawnFn: () => ocMock.child,
        providerId: "opencode",
        displayName: "OpenCode",
        useDiskTranscripts: false,
        useAntigravityModelState: false,
        isEnabledFn: (c) => Boolean(c.opencodeEnabled),
        buildLaunchSpecFn: () => ({ bin: "opencode", args: ["acp"], fingerprint: "opencode" }),
        mcpResolver: gateway,
        idleSessionTtlMs: 0,
      },
    );

    await ocBridge.getCatalog(agyRepo);
    const catalogProbeNew = ocMock.sent.find((m) => m.method === "session/new");
    assert.deepEqual(catalogProbeNew.params.mcpServers, []);

    await ocBridge.forkSession({ sessionId: "orig-oc", cwd: agyRepo });
    const forkRpc = ocMock.sent.find((m) => m.method === "session/fork");
    assert.deepEqual(
      forkRpc.params.mcpServers.map((s) => s.name),
      ["local_tool", "native_one", "remote_oauth"],
    );
    const bridged = forkRpc.params.mcpServers.find((s) => s.name === "remote_oauth");
    assert.equal(bridged.type, undefined);
    assert.equal(bridged.command, process.execPath);
    assert.match(bridged.args[0], /mcp_stdio_bridge\.js$/);
    const envObj = Object.fromEntries(bridged.env.map((e) => [e.name, e.value]));
    assert.equal(envObj.AGYREMOTE_MCP_ENDPOINT, "http://127.0.0.1:5999/mcp/up/remote_oauth");
    assert.match(JSON.parse(envObj.AGYREMOTE_MCP_HEADERS_JSON).Authorization, /^Bearer /);

    assert.equal(gateway._bySessionKey.has("opencode:mcp-forked-1"), true);
    await ocBridge.shutdown();
    assert.equal(gateway._bySessionKey.size, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("AcpBridge handles image-only sendPrompt, blocks stale disk sync across image-only turns, and reconciles media + durations cleanly", async () => {
  const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-acptest-imgonly-cfg-"));
  const geminiRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-acptest-imgonly-gem-"));

  const child = new EventEmitter();
  child.pid = 48484;
  child.killed = false;
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.kill = () => {
    child.killed = true;
    child.emit("exit", 0, "SIGTERM");
  };

  let pendingPromptRpcId = null;
  let activePromptSid = null;
  const promptCalls = [];
  const rl = readline.createInterface({ input: child.stdin });
  rl.on("line", (line) => {
    if (!line.trim()) return;
    const msg = JSON.parse(line);
    if (msg.method === "initialize") {
      child.stdout.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id: msg.id,
          result: { protocolVersion: 1, agentInfo: { name: "Mock ACP", version: "1.5.31" } },
        }) + "\n",
      );
    } else if (msg.method === "session/new") {
      child.stdout.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            sessionId: "img-only-sess-1",
            configOptions: [
              { id: "model", currentValue: "gemini-4-neon", options: [{ value: "gemini-4-neon", name: "Gemini 4 Neon" }] },
              { id: "thought_level", currentValue: "high", options: [{ value: "high", name: "High" }] },
              { id: "mode", currentValue: "default", options: [{ value: "default", name: "Default" }] },
            ],
          },
        }) + "\n",
      );
    } else if (msg.method === "session/set_config_option") {
      child.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { configOptions: [] } }) + "\n");
    } else if (msg.method === "session/prompt") {
      promptCalls.push(msg.params.prompt);
      const hasImage = msg.params.prompt.some((b) => b.type === "image");
      if (!hasImage) {
        child.stdout.write(
          JSON.stringify({
            jsonrpc: "2.0",
            method: "session/update",
            params: {
              sessionId: msg.params.sessionId,
              update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Ack yes" } },
            },
          }) + "\n",
        );
        child.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } }) + "\n");
      } else {
        pendingPromptRpcId = msg.id;
        activePromptSid = msg.params.sessionId;
      }
    }
  });

  const cfg = {
    agyBin: "agy",
    processPerSession: true,
    sandbox: false,
    defaultCwd: "/home/dev/Projects/agyremote",
    defaultModel: "gemini-4-neon",
    defaultEffort: "high",
    defaultMode: "default",
    allowlist: [],
  };
  const bridge = new AcpBridge(() => cfg, {
    spawnFn: () => child,
    chatModelStore: new ChatModelStore({ configDir: cfgDir }),
    geminiRoot,
    diskToolSyncLagMs: 0,
  });

  const waitFor = async (pred) => {
    const start = Date.now();
    while (!pred()) {
      if (Date.now() - start > 2000) throw new Error("Timed out waiting for condition");
      await new Promise((r) => setTimeout(r, 15));
    }
  };

  try {
    const created = await bridge.createSession({ cwd: cfg.defaultCwd });
    const sid = created.sessionId;
    const brainDir = path.join(geminiRoot, "brain", sid);
    const logDir = path.join(brainDir, ".system_generated", "logs");
    const uploadDir = path.join(brainDir, ".user_uploaded");
    fs.mkdirSync(logDir, { recursive: true });
    fs.mkdirSync(uploadDir, { recursive: true });
    const logPath = path.join(logDir, "transcript_full.jsonl");

    // 1. Complete Turn 0 ("yes") and flush to disk with commands
    const events = [];
    bridge.on("session_event", (e) => events.push(e));
    await bridge.sendPrompt(sid, { text: "yes" });
    await waitFor(() => !bridge.loadedSessions.get(sid)?.busy);

    const turn0Rows = [
      {
        step_index: 0,
        type: "USER_INPUT",
        created_at: "2026-12-16T19:00:00Z",
        content: "<USER_REQUEST>\nyes\n</USER_REQUEST>",
      },
      {
        step_index: 1,
        type: "PLANNER_RESPONSE",
        created_at: "2026-12-16T19:00:05Z",
        model: "gemini-pro-orchestrator-neon",
        tool_calls: [{ name: "run_command", args: { CommandLine: "echo prev-turn" } }],
      },
      {
        step_index: 2,
        type: "GENERIC",
        created_at: "2026-12-16T19:00:06Z",
        content: "Command exited with code 0\n\nCommand output:\nprev-turn",
      },
    ];
    fs.writeFileSync(logPath, turn0Rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
    const page0 = readTranscriptPageFromDisk(sid, { cwd: cfg.defaultCwd, geminiRoot });
    assert.equal(bridge.syncTranscriptFromDiskPage(sid, page0), true);

    // 2. Send image-only Turn 1 (no text, 2 PNG attachments)
    const imgBase64 = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString("base64");
    const sendRes = await bridge.sendPrompt(sid, {
      text: "",
      attachments: [
        { kind: "image", name: "a.png", mimeType: "image/png", data: imgBase64 },
        { kind: "image", name: "b.png", mimeType: "image/png", data: imgBase64 },
      ],
    });
    assert.equal(sendRes.userMessage.text, "");
    assert.deepEqual(sendRes.userMessage.attachments, []);
    assert.deepEqual(sendRes.userMessage.media, [
      { kind: "image", mimeType: "image/png", name: "a.png" },
      { kind: "image", mimeType: "image/png", name: "b.png" },
    ]);
    assert.equal("data" in sendRes.userMessage.media[0], false);
    assert.equal("dataUrl" in sendRes.userMessage.media[0], false);

    // Queueing an image-only follow-up preserves image filename in queueItem.displayAttachments
    const queued = await bridge.sendPrompt(sid, {
      text: "",
      queueIfBusy: true,
      attachments: [{ kind: "image", name: "queued.png", mimeType: "image/png", data: imgBase64 }],
    });
    assert.equal(queued.queued, true);
    assert.deepEqual(queued.queueItem.displayAttachments, ["queued.png"]);
    bridge.clearQueuedMessages(sid);

    await waitFor(() => Boolean(pendingPromptRpcId));

    // Lagged disk sync with Turn 0 ("yes") must be REJECTED so Turn 0's blocks never bleed into Turn 1
    assert.equal(bridge.syncLiveDiskProgress(sid, page0), false);
    const liveSess = bridge.loadedSessions.get(sid);
    assert.equal(liveSess.transcript.messages.filter((m) => m.role === "assistant").length, 1);

    // Now disk writes Turn 1 (empty <USER_REQUEST> + 2 media entries + 1 command)
    const img0Path = path.join(uploadDir, "uploaded_media_0_1001.png");
    const img1Path = path.join(uploadDir, "uploaded_media_1_1001.png");
    const turn1Rows = [
      ...turn0Rows,
      {
        step_index: 3,
        type: "USER_INPUT",
        created_at: "2026-12-16T19:01:00Z",
        content: `<USER_REQUEST>\n\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe user has uploaded 2 image(s):\n- ${img0Path}\n- ${img1Path}\n</ADDITIONAL_METADATA>`,
        media: [
          { mime_type: "image/png", uri: img0Path },
          { mime_type: "image/png", uri: img1Path },
        ],
      },
      {
        step_index: 4,
        type: "PLANNER_RESPONSE",
        created_at: "2026-12-16T19:01:02Z",
        model: "gemini-pro-orchestrator-neon",
        tool_calls: [{ name: "run_command", args: { CommandLine: "echo turn1-cmd" } }],
      },
      {
        step_index: 5,
        type: "GENERIC",
        created_at: "2026-12-16T19:01:03Z",
        content: "Command exited with code 0\n\nCommand output:\nturn1-cmd",
      },
    ];
    fs.writeFileSync(logPath, turn1Rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
    const page1 = readTranscriptPageFromDisk(sid, { cwd: cfg.defaultCwd, geminiRoot });
    assert.equal(bridge.syncLiveDiskProgress(sid, page1), true);
    const liveTailAsst = liveSess.transcript.messages.at(-1);
    assert.equal(liveTailAsst.role, "assistant");
    assert.equal(liveTailAsst.blocks.some((b) => b.type === "commands" && b.items[0].command === "echo turn1-cmd"), true);

    // Finish Turn 1 and verify reconciliation & live duration preservation
    child.stdout.write(
      JSON.stringify({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: activePromptSid,
          update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Analyzed both images." } },
        },
      }) + "\n",
    );
    const finishRpcId = pendingPromptRpcId;
    pendingPromptRpcId = null;
    child.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: finishRpcId, result: { stopReason: "end_turn" } }) + "\n");
    await waitFor(() => !bridge.loadedSessions.get(sid)?.busy);

    const diskReconciled = bridge.applyLiveTurnDurations(sid, page1.messages);
    const reconciledTurn1User = diskReconciled.find((m) => m.id === "turn-1-m-0");
    const reconciledTurn1Asst = diskReconciled.find((m) => m.id === "turn-1-m-1");
    assert.equal(reconciledTurn1User.text, "");
    assert.equal(reconciledTurn1User.media.length, 2);
    assert.ok(reconciledTurn1Asst.durationMs > 0);

    // 3. Consecutive image-only Turn 2 must NOT match lagged Turn 1 on disk
    await bridge.sendPrompt(sid, {
      text: "",
      attachments: [{ kind: "image", name: "c.png", mimeType: "image/png", data: imgBase64 }],
    });
    await waitFor(() => Boolean(pendingPromptRpcId));
    assert.equal(bridge.syncLiveDiskProgress(sid, page1), false);

    // Clean up held prompt before shutdown
    const rpc2 = pendingPromptRpcId;
    pendingPromptRpcId = null;
    child.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: rpc2, result: { stopReason: "end_turn" } }) + "\n");
    await waitFor(() => !bridge.loadedSessions.get(sid)?.busy);

    await bridge.shutdown();
  } finally {
    fs.rmSync(cfgDir, { recursive: true, force: true });
    fs.rmSync(geminiRoot, { recursive: true, force: true });
  }
});

test("AcpBridge per-session permissionPolicy in sendPrompt (deny, allow, allowlist, ask, questions: deny, and post-turn cleanup)", async () => {
  assert.deepEqual(PERMISSION_POLICY_VALUES, ["deny", "allowlist", "allow", "ask"]);
  assert.deepEqual(QUESTION_POLICY_VALUES, ["deny", "ask"]);
  assert.deepEqual(normalizePermissionPolicy({ permissions: "DENY" }), { permissions: "deny", questions: "deny" });
  assert.deepEqual(normalizePermissionPolicy({ permissions: "ask" }), { permissions: "ask", questions: "ask" });
  assert.equal(normalizePermissionPolicy({ permissions: "bogus" }), null);

  let srvReqId = 900;
  const replies = [];
  const { child } = createControlledPromptChild((msg, io) => {
    const text = msg.params?.prompt?.[0]?.text || "";
    const sid = msg.params.sessionId;
    if (text === "DoDeny" || text === "DoAllow" || text === "DoAsk") {
      const reqId = srvReqId++;
      io.send({
        jsonrpc: "2.0",
        id: reqId,
        method: "session/request_permission",
        params: {
          sessionId: sid,
          toolCall: { toolCallId: `tc-${reqId}`, name: "run_command", kind: "execute", args: { CommandLine: "ls -la" } },
          options: [
            { optionId: "allow_once", kind: "allow_once", name: "Allow once" },
            { optionId: "reject_once", kind: "reject_once", name: "Deny" },
          ],
        },
      });
      io.onReply(reqId, (replyMsg) => {
        replies.push({ text, result: replyMsg.result });
        io.send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
      });
    } else if (text === "DoAllowlist") {
      const r1 = srvReqId++;
      const r2 = srvReqId++;
      io.send({
        jsonrpc: "2.0",
        id: r1,
        method: "session/request_permission",
        params: {
          sessionId: sid,
          toolCall: { toolCallId: "tc-git", name: "run_command", kind: "execute", args: { CommandLine: "git status" } },
          options: [
            { optionId: "allow_once", kind: "allow_once", name: "Allow once" },
            { optionId: "reject_once", kind: "reject_once", name: "Deny" },
          ],
        },
      });
      io.onReply(r1, (reply1) => {
        replies.push({ text: "DoAllowlist:git", result: reply1.result });
        io.send({
          jsonrpc: "2.0",
          id: r2,
          method: "session/request_permission",
          params: {
            sessionId: sid,
            toolCall: { toolCallId: "tc-rm", name: "run_command", kind: "execute", args: { CommandLine: "rm -rf /tmp/z" } },
            options: [
              { optionId: "allow_once", kind: "allow_once", name: "Allow once" },
              { optionId: "reject_once", kind: "reject_once", name: "Deny" },
            ],
          },
        });
        io.onReply(r2, (reply2) => {
          replies.push({ text: "DoAllowlist:rm", result: reply2.result });
          io.send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
        });
      });
    } else if (text === "DoQuestionDeny") {
      const reqId = srvReqId++;
      io.send({
        jsonrpc: "2.0",
        id: reqId,
        method: "elicitation/create",
        params: {
          sessionId: sid,
          mode: "form",
          message: "Pick a target",
          requestedSchema: {
            type: "object",
            properties: { target: { type: "string", title: "Target?" } },
            required: ["target"],
          },
        },
      });
      io.onReply(reqId, (replyMsg) => {
        replies.push({ text, result: replyMsg.result });
        io.send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
      });
    }
  });

  const bridge = new AcpBridge(
    () => ({ defaultCwd: "/tmp", agyBin: "/bin/echo", allowlist: ["command(git status)"], defaultMode: "default" }),
    { spawnFn: () => child, useDiskTranscripts: false, useAntigravityModelState: false, idleSessionTtlMs: 0 },
  );
  const events = [];
  bridge.on("session_event", (evt) => events.push(evt));

  const waitForTurnDone = (sid, minCount) =>
    waitFor(() => events.filter((e) => e.sessionId === sid && e.type === "turn_done").length >= minCount);

  try {
    const s = await bridge.createSession({ cwd: "/tmp" });

    // 1. deny -> selects reject_once and emits permission_auto_denied
    await bridge.sendPrompt(s.sessionId, { text: "DoDeny", permissionPolicy: { permissions: "deny" } });
    await waitForTurnDone(s.sessionId, 1);
    assert.deepEqual(replies.find((r) => r.text === "DoDeny").result, {
      outcome: { outcome: "selected", optionId: "reject_once" },
    });
    assert.ok(events.some((e) => e.type === "permission_auto_denied" && e.rule === "run(deny)"));

    // 2. allow -> selects allow_once and emits permission_auto_approved with rule: "run(allow)"
    await bridge.sendPrompt(s.sessionId, { text: "DoAllow", permissionPolicy: { permissions: "allow" } });
    await waitForTurnDone(s.sessionId, 2);
    assert.deepEqual(replies.find((r) => r.text === "DoAllow").result, {
      outcome: { outcome: "selected", optionId: "allow_once" },
    });
    assert.ok(events.some((e) => e.type === "permission_auto_approved" && e.rule === "run(allow)"));

    // 3. allowlist -> approves allowlisted git status, denies rm -rf
    await bridge.sendPrompt(s.sessionId, { text: "DoAllowlist", permissionPolicy: { permissions: "allowlist" } });
    await waitForTurnDone(s.sessionId, 3);
    assert.deepEqual(replies.find((r) => r.text === "DoAllowlist:git").result, {
      outcome: { outcome: "selected", optionId: "allow_once" },
    });
    assert.deepEqual(replies.find((r) => r.text === "DoAllowlist:rm").result, {
      outcome: { outcome: "selected", optionId: "reject_once" },
    });
    assert.ok(events.some((e) => e.type === "permission_auto_approved" && e.rule === "command(git status)"));
    assert.ok(events.some((e) => e.type === "permission_auto_denied" && e.rule === "run(allowlist)"));

    // 4. questions: "deny" -> declines elicitation/create and emits question_auto_declined
    await bridge.sendPrompt(s.sessionId, { text: "DoQuestionDeny", permissionPolicy: { permissions: "allow", questions: "deny" } });
    await waitForTurnDone(s.sessionId, 4);
    assert.deepEqual(replies.find((r) => r.text === "DoQuestionDeny").result, { action: "decline" });
    assert.ok(events.some((e) => e.type === "question_auto_declined" && e.rule === "run(deny)"));

    // 5. Policy cleared after turn ends -> ask (and subsequent turn without policy) emits permission_request
    assert.equal(bridge.sessionPermissionPolicies.has(s.sessionId), false);
    await bridge.sendPrompt(s.sessionId, { text: "DoAsk", permissionPolicy: { permissions: "ask" } });
    await waitFor(() => events.find((e) => e.sessionId === s.sessionId && e.type === "permission_request"));
    const permReqEvt = events.find((e) => e.sessionId === s.sessionId && e.type === "permission_request");
    bridge.resolvePermission(permReqEvt.request.requestId, { optionId: "allow_once" });
    await waitForTurnDone(s.sessionId, 5);
    assert.equal(bridge.sessionPermissionPolicies.has(s.sessionId), false);
  } finally {
    await bridge.shutdown();
  }
});
