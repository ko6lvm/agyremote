import test from "node:test";
import assert from "node:assert/strict";
import {
  applySessionUpdate,
  computeLineDiff,
  createTurnTranscript,
  formatModelIdLabel,
  parseAskQuestionOutput,
  parseCommandOutput,
  reconcileDiskSyncedBlocks,
  serializeTranscript,
  sliceTranscriptPage,
  truncateOutput,
} from "../lib/event_normalizer.js";

test("applySessionUpdate normalizes live and replayed ACP events chronologically", () => {
  const tr = createTurnTranscript({
    sessionId: "sess-1",
    cwd: "/home/dev/Projects/agyremote",
    title: "Initial",
  });
  tr.configOptions = [
    { id: "model", currentValue: "gemini-4-neon", options: [{ value: "gemini-4-neon", name: "Gemini 4 Neon" }] },
    { id: "thought_level", currentValue: "high", options: [{ value: "high", name: "High" }] },
  ];

  applySessionUpdate(tr, { sessionUpdate: "user_message_chunk", content: { type: "text", text: "Fix server" } });
  applySessionUpdate(tr, { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "Checking " } });
  applySessionUpdate(tr, { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "files." } });

  applySessionUpdate(tr, {
    sessionUpdate: "tool_call",
    toolCallId: "r1",
    name: "read_file",
    kind: "read",
    status: "completed",
    args: { Path: "/home/dev/Projects/agyremote/server.js", StartLine: 1, EndLine: 50 },
  });
  applySessionUpdate(tr, {
    sessionUpdate: "tool_call",
    toolCallId: "r2",
    name: "read_file",
    kind: "read",
    status: "completed",
    args: { Path: "/home/dev/Projects/agyremote/public/app.js" },
  });

  applySessionUpdate(tr, {
    sessionUpdate: "tool_call",
    toolCallId: "e1",
    name: "edit_file",
    kind: "edit",
    status: "completed",
    args: {
      Path: "/home/dev/Projects/agyremote/server.js",
      Target: "const A = 1;\nconst B = 2;",
      Replacement: "const A = 1;\nconst B = 3;\nconst C = 4;",
    },
    content: [
      {
        type: "diff",
        path: "/home/dev/Projects/agyremote/server.js",
        oldText: "import http from 'node:http';\nconst A = 1;\nconst B = 2;\n",
        newText: "import http from 'node:http';\nconst A = 1;\nconst B = 3;\nconst C = 4;\n",
      },
    ],
  });

  applySessionUpdate(tr, {
    sessionUpdate: "tool_call",
    toolCallId: "c1",
    name: "run_command",
    kind: "execute",
    status: "completed",
    args: { CommandLine: "node --check server.js" },
    rawOutput: {
      output: "Created At: 2026-11-27T21:00:00Z\nCompleted At: 2026-11-27T21:00:01Z\nCommand exited with code 0.\n\nCommand output:\nOK",
    },
  });

  applySessionUpdate(tr, {
    sessionUpdate: "tool_call",
    toolCallId: "s1",
    name: "update_steps",
    status: "completed",
    args: {
      steps: [
        { title: "Read server", status: "done" },
        { title: "Run tests", status: "in_progress" },
      ],
    },
  });
  // Second update_steps in same turn coalesces into 1 checklist block
  applySessionUpdate(tr, {
    sessionUpdate: "tool_call",
    toolCallId: "s2",
    name: "update_steps",
    status: "completed",
    args: {
      steps: [
        { title: "Read server", status: "done" },
        { title: "Run tests", status: "done" },
      ],
    },
  });

  applySessionUpdate(tr, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Updated **server.js**." } });
  applySessionUpdate(tr, { sessionUpdate: "available_commands_update", availableCommands: [{ name: "plan", description: "Plan mode" }] });
  applySessionUpdate(tr, { sessionUpdate: "usage_update", used: 12000, size: 1048576 });

  const out = serializeTranscript(tr);
  assert.equal(out.messages.length, 2);
  assert.equal(out.messages[0].text, "Fix server");
  const asst = out.messages[1];
  assert.equal(asst.modelLabel, "Gemini 4 Neon · High");
  assert.deepEqual(
    asst.blocks.map((b) => b.type),
    ["thinking", "reads", "edit", "commands", "checklist", "prose"],
  );
  assert.equal(asst.blocks[2].open, false);
  assert.equal(asst.blocks[4].steps[1].status, "done");
  assert.equal(asst.blocks[0].text, "Checking files.");
  assert.equal(asst.blocks[1].items.length, 2);
  assert.equal(asst.blocks[1].items[0].file, "server.js");
  assert.equal(asst.blocks[2].addCount, 2);
  assert.equal(asst.blocks[2].delCount, 1);
  assert.equal(asst.blocks[2].lines[1].oldLn, 2);
  assert.equal(asst.blocks[3].items[0].exitCode, 0);
  assert.equal(asst.blocks[3].items[0].duration, "1.0s");
  assert.equal(out.liveChecklist.steps.length, 2);
  assert.equal(out.availableCommands[0].name, "/plan");
  assert.deepEqual(out.usage, { used: 12000, size: 1048576 });
});

test("computeLineDiff strips common prefix/suffix on 2000-line files swiftly without full-file bloat", () => {
  const beforeLines = Array.from({ length: 2000 }, (_, i) => `line ${i + 1}`);
  const afterLines = [...beforeLines];
  afterLines[1200] = "line 1201 MODIFIED";

  const t0 = performance.now();
  const diff = computeLineDiff(beforeLines.join("\n"), afterLines.join("\n"));
  const elapsed = performance.now() - t0;

  assert.equal(diff.addCount, 1);
  assert.equal(diff.delCount, 1);
  assert.ok(diff.lines.length <= 12, `Expected compact hunk, got ${diff.lines.length} rows`);
  assert.ok(elapsed < 50, `Expected <50ms, took ${elapsed.toFixed(1)}ms`);
  assert.ok(diff.lines.some((l) => l.kind === "del" && l.oldLn === 1201));
  assert.ok(diff.lines.some((l) => l.kind === "add" && l.newLn === 1201));
});

test("sliceTranscriptPage, truncateOutput, parseCommandOutput, and formatModelIdLabel", () => {
  const tr = createTurnTranscript({ sessionId: "s", cwd: "/tmp" });
  for (let i = 1; i <= 50; i++) {
    tr.messages.push({ id: `m-${i}`, role: "user", text: `msg ${i}` });
  }
  const latest = sliceTranscriptPage(tr, { limit: 15 });
  assert.equal(latest.totalMessages, 50);
  assert.equal(latest.startIndex, 35);
  assert.equal(latest.endIndex, 50);
  assert.equal(latest.hasMore, true);
  assert.equal(latest.messages[0].id, "m-36");

  const earlier = sliceTranscriptPage(tr, { limit: 15, before: latest.startIndex });
  assert.equal(earlier.startIndex, 20);
  assert.equal(earlier.endIndex, 35);
  assert.equal(earlier.hasMore, true);

  assert.match(truncateOutput("x".repeat(9000), 100), /\[truncated 8900 chars\]/);
  const cmd = parseCommandOutput("Created At: x\nCommand exited with code 2.\n\nCommand output:\nerr line");
  assert.equal(cmd.exitCode, 2);
  assert.equal(cmd.output, "err line");

  assert.equal(formatModelIdLabel("gemini-pro-orchestrator-neon"), "Orchestrator (Neon)");
  assert.equal(formatModelIdLabel("claude-sonnet-5-5-low"), "Claude Sonnet 5.5 · Low");
  assert.equal(formatModelIdLabel("gpt-oss-120b-medium"), "GPT-OSS 120B (Medium)");
});

test("applySessionUpdate normalizes enter_plan_mode and exit_plan_mode into plan_mode blocks and preserves body across updates", () => {
  const tr = createTurnTranscript({ sessionId: "sess-plan", cwd: "/tmp" });

  applySessionUpdate(tr, {
    sessionUpdate: "tool_call",
    toolCallId: "pm-exit",
    name: "exit_plan_mode",
    status: "in_progress",
    args: { plan: "# Plan\n1. Do work" },
  });
  applySessionUpdate(tr, {
    sessionUpdate: "tool_call_update",
    toolCallId: "pm-exit",
    name: "exit_plan_mode",
    status: "completed",
    args: {},
  });

  applySessionUpdate(tr, {
    sessionUpdate: "tool_call",
    toolCallId: "pm-enter",
    name: "enter_plan_mode",
    status: "completed",
    args: { reason: "Review failure status report." },
  });

  const blocks = serializeTranscript(tr).messages[0].blocks;
  assert.deepEqual(
    blocks.map((b) => [b.type, b.action, b.status]),
    [
      ["plan_mode", "exit", "done"],
      ["plan_mode", "enter", "done"],
    ],
  );
  assert.equal(blocks[0].body, "# Plan\n1. Do work");
  assert.equal(blocks[1].body, "Review failure status report.");
});

test("parseAskQuestionOutput strips timestamps and normalizer preserves answers across empty updates", () => {
  const single = parseAskQuestionOutput(
    "Created At: 2026-11-29T08:00:00Z\nCompleted At: 2026-11-29T08:00:05Z\n\nA1: Option A\n",
  );
  assert.deepEqual(single, { answers: ["Option A"], summary: "Option A" });

  const multi = parseAskQuestionOutput(
    "Created At: 2026-11-29T08:00:00Z\nCompleted At: 2026-11-29T08:00:12Z\nA1: SQLite\nA2: Auth, CLI\n",
  );
  assert.deepEqual(multi, {
    answers: ["SQLite", "Auth, CLI"],
    summary: "Q1: SQLite · Q2: Auth, CLI",
  });

  const tr = createTurnTranscript({ sessionId: "sess-q", cwd: "/repo", title: "Q" });
  applySessionUpdate(tr, {
    sessionUpdate: "tool_call",
    toolCallId: "tc-q",
    name: "ask_question",
    status: "in_progress",
    args: {
      questions: [
        { question: "DB?", options: ["SQLite", "Postgres"], is_multi_select: false },
        { question: "Features?", options: ["Auth", "Queue"], is_multi_select: true },
      ],
    },
    rawOutput: {
      output: "Created At: 2026-11-29T08:00:00Z\nCompleted At: 2026-11-29T08:00:12Z\nA1: SQLite\nA2: Auth, CLI",
    },
  });

  // Follow-up completion update with empty rawOutput must not wipe prior parsed answers
  applySessionUpdate(tr, {
    sessionUpdate: "tool_call_update",
    toolCallId: "tc-q",
    status: "completed",
  });

  const qBlk = serializeTranscript(tr).messages[0].blocks[0];
  assert.equal(qBlk.type, "question");
  assert.equal(qBlk.resolved, true);
  assert.equal(qBlk.answerText, "Q1: SQLite · Q2: Auth, CLI");
  assert.deepEqual(qBlk.answers, ["SQLite", "Auth, CLI"]);
  assert.equal(qBlk.questions[0].multiSelect, false);
  assert.equal(qBlk.questions[0].answerText, "SQLite");
  assert.equal(qBlk.questions[1].multiSelect, true);
  assert.equal(qBlk.questions[1].answerText, "Auth, CLI");
});

test("applySessionUpdate normalizes OpenCode tool names, incremental rawInput, diff items, effort label, and usage cost", () => {
  const tr = createTurnTranscript({
    sessionId: "ses_oc_1",
    cwd: "/repo",
    title: "OC",
    provider: "opencode",
  });
  tr.configOptions = [
    {
      id: "model",
      category: "model",
      currentValue: "openrouter/x-ai/grok-4",
      options: [{ value: "openrouter/x-ai/grok-4", name: "Grok 4" }],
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
  ];

  // Start assistant response under "default" effort -> omits "Default" suffix
  applySessionUpdate(tr, {
    sessionUpdate: "agent_message_chunk",
    content: { type: "text", text: "Starting..." },
  });
  assert.equal(serializeTranscript(tr).messages[0].modelLabel, "Grok 4");

  // Incremental OpenCode read tool_call: empty rawInput -> populated -> completion without rawInput
  applySessionUpdate(tr, {
    sessionUpdate: "tool_call",
    toolCallId: "oc-r1",
    name: "read",
    kind: "read",
    status: "pending",
    rawInput: {},
  });
  applySessionUpdate(tr, {
    sessionUpdate: "tool_call_update",
    toolCallId: "oc-r1",
    status: "in_progress",
    rawInput: { path: "/repo/package.json", offset: 1, limit: 20 },
  });
  applySessionUpdate(tr, {
    sessionUpdate: "tool_call_update",
    toolCallId: "oc-r1",
    status: "completed",
  });

  // OpenCode bash -> commands block
  applySessionUpdate(tr, {
    sessionUpdate: "tool_call",
    toolCallId: "oc-b1",
    name: "bash",
    kind: "execute",
    status: "completed",
    rawInput: { command: "npm test" },
    rawOutput: { output: "Exit code: 0\nDuration: 0.5s\nok" },
  });

  // OpenCode edit + ACP diff item -> edit block
  applySessionUpdate(tr, {
    sessionUpdate: "tool_call",
    toolCallId: "oc-e1",
    name: "edit",
    kind: "edit",
    status: "completed",
    rawInput: { filePath: "/repo/a.js", oldString: "old\n", newString: "new\n" },
    content: [{ type: "diff", path: "/repo/a.js", oldText: "old\n", newText: "new\n" }],
  });

  // Explicit non-default effort adds label on next assistant message
  tr.configOptions[1].currentValue = "high";
  tr._pendingModelLabel = null;
  applySessionUpdate(tr, { sessionUpdate: "user_message_chunk", content: { type: "text", text: "Next" } });
  applySessionUpdate(tr, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Done" } });

  // OpenCode usage_update includes USD cost object
  applySessionUpdate(tr, {
    sessionUpdate: "usage_update",
    used: 1200,
    size: 128000,
    cost: { amount: 0.0123, currency: "USD" },
  });

  const ser = serializeTranscript(tr);
  assert.equal(ser.provider, "opencode");
  const firstAsst = ser.messages[0];
  const readsBlk = firstAsst.blocks.find((b) => b.type === "reads");
  assert.equal(readsBlk.items[0].file, "package.json");
  assert.equal(readsBlk.items[0].range, "L1–L20");
  assert.equal(readsBlk.items[0].status, "completed");

  const cmdBlk = firstAsst.blocks.find((b) => b.type === "commands");
  assert.equal(cmdBlk.items[0].command, "npm test");
  assert.equal(cmdBlk.items[0].exitCode, 0);

  const editBlk = firstAsst.blocks.find((b) => b.type === "edit");
  assert.equal(editBlk.file, "a.js");
  assert.equal(editBlk.addCount, 1);
  assert.equal(editBlk.delCount, 1);
  assert.ok(editBlk.lines.some((l) => l.kind === "del" && l.text === "old"));
  assert.ok(editBlk.lines.some((l) => l.kind === "add" && l.text === "new"));

  const secondAsst = ser.messages[2];
  assert.equal(secondAsst.modelLabel, "Grok 4 · High");
  assert.deepEqual(ser.usage, {
    used: 1200,
    size: 128000,
    cost: { amount: 0.0123, currency: "USD" },
  });
});

test("computeLineDiff produces small accurate hunks across 5,000-line multi-hunk edits without full-slice fallback", () => {
  const base = Array.from({ length: 5000 }, (_, i) => `const line_${i} = ${i}; // unique token_${i}`);
  const edited = [...base];
  // 3 widely separated hunks across >4,800 lines (> DIFF_MAX_DP_CELLS in one span)
  edited[100] = "const line_100 = 10001; // edited hunk 1";
  edited.splice(2500, 1, "const line_2500 = 25001; // edited hunk 2a", "const inserted_2500b = true;");
  edited[4901] = "const line_4900 = 49001; // edited hunk 3";

  const t0 = Date.now();
  const diff = computeLineDiff(base.join("\n"), edited.join("\n"));
  const elapsedMs = Date.now() - t0;

  assert.equal(diff.delCount, 3);
  assert.equal(diff.addCount, 4);
  const hunkRows = diff.lines.filter((r) => r.kind === "hunk");
  assert.equal(hunkRows.length, 3);
  assert.ok(diff.lines.length < 40, `Expected compact multi-hunk diff, got ${diff.lines.length} lines`);
  assert.ok(elapsedMs < 2000, `Expected fast Patience/Myers diff, took ${elapsedMs}ms`);

  // Identical files produce empty diff
  assert.deepEqual(computeLineDiff(base.join("\n"), base.join("\n")), {
    lines: [],
    addCount: 0,
    delCount: 0,
  });
});

test("buildEditDiffData handles multi-edit args.Edits, preview truncation, ACP diff preference, and rawOutput stat fallback", () => {
  const tr = createTurnTranscript({ sessionId: "sess-multi-edit", cwd: "/repo" });

  // 1. Multi-edit args.Edits without ACP diff payload (e.g. disk replay or artifact edit)
  applySessionUpdate(tr, {
    sessionUpdate: "tool_call",
    toolCallId: "me-1",
    name: "edit_file",
    kind: "edit",
    status: "completed",
    args: {
      Path: "/home/user/.gemini/antigravity-cli/brain/abc/plan.md",
      Edits: [
        { Target: "alpha\nbeta", Replacement: "alpha\nbeta-updated\ngamma" },
        { Target: "remove-me\nkeep-me", Replacement: "keep-me" },
        { Target: "delete-all", Replacement: "" },
      ],
    },
    rawOutput: { output: "Applied 3 edits (3 replacements) in plan.md (+2/-2 lines)." },
  });

  // 2. Large multi-edit args.Edits truncates combined preview lines once while keeping exact totals
  const bigTarget = Array.from({ length: 50 }, (_, i) => `old_${i}`).join("\n");
  const bigRepl = Array.from({ length: 50 }, (_, i) => `new_${i}`).join("\n");
  applySessionUpdate(tr, {
    sessionUpdate: "tool_call",
    toolCallId: "me-2",
    name: "edit_file",
    kind: "edit",
    status: "completed",
    args: {
      Path: "/repo/big.js",
      Edits: [
        { Target: bigTarget, Replacement: bigRepl },
        { Target: "tail_old", Replacement: "tail_new_1\ntail_new_2" },
      ],
    },
  });

  // 3. When ACP diff content is also provided alongside Edits, prefer full diff for true file line numbers
  applySessionUpdate(tr, {
    sessionUpdate: "tool_call",
    toolCallId: "me-3",
    name: "edit_file",
    kind: "edit",
    status: "completed",
    args: {
      Path: "/repo/anchored.js",
      Edits: [{ Target: "const x = 1;", Replacement: "const x = 2;" }],
    },
    content: [
      {
        type: "diff",
        path: "/repo/anchored.js",
        oldText: "l1\nl2\nl3\nl4\nconst x = 1;\nl6\n",
        newText: "l1\nl2\nl3\nl4\nconst x = 2;\nl6\n",
      },
    ],
  });

  // 4. Truncated compact-transcript args (non-array Edits string) falls back to rawOutput (+N/-M lines)
  applySessionUpdate(tr, {
    sessionUpdate: "tool_call",
    toolCallId: "me-4",
    name: "edit_file",
    kind: "edit",
    status: "completed",
    args: {
      Path: "/repo/compact.md",
      Edits: "[{\"Target\":\"truncated...",
    },
    rawOutput: { output: "Applied 2 edits (2 replacements) in /repo/compact.md (+36/-22 lines)." },
  });

  const blocks = serializeTranscript(tr).messages[0].blocks;
  assert.equal(blocks.length, 4);

  assert.equal(blocks[0].range, "3 edits");
  assert.equal(blocks[0].addCount, 2);
  assert.equal(blocks[0].delCount, 3);
  assert.equal(blocks[0].lines.filter((l) => l.kind === "hunk").length, 3);

  assert.equal(blocks[1].addCount, 52);
  assert.equal(blocks[1].delCount, 51);
  assert.equal(blocks[1].lines.length, 81); // 80 preview lines + 1 truncation notice
  assert.match(blocks[1].lines[80].text, /more diff lines truncated/);

  assert.equal(blocks[2].addCount, 1);
  assert.equal(blocks[2].delCount, 1);
  assert.ok(blocks[2].lines.some((l) => l.kind === "del" && l.oldLn === 5));
  assert.ok(blocks[2].lines.some((l) => l.kind === "add" && l.newLn === 5));

  assert.equal(blocks[3].addCount, 36);
  assert.equal(blocks[3].delCount, 22);
  assert.deepEqual(blocks[3].lines, []);
});

test("reconcileDiskSyncedBlocks rebinds live tools, claims late ACP plan_mode, and clears frontier on new text/tools", () => {
  const tr = createTurnTranscript({
    sessionId: "sess-disk-reconcile",
    cwd: "/repo",
    title: "Reconcile",
  });

  applySessionUpdate(tr, { sessionUpdate: "user_message_chunk", content: { type: "text", text: "Ship fix" } });
  applySessionUpdate(tr, {
    sessionUpdate: "agent_thought_chunk",
    content: { type: "text", text: "Reading file first" },
  });
  applySessionUpdate(tr, {
    sessionUpdate: "tool_call",
    toolCallId: "acp-r1",
    name: "read_file",
    kind: "read",
    status: "in_progress",
    args: { Path: "/repo/package.json", StartLine: 1, EndLine: 20 },
  });

  const liveMsg = tr.messages[1];
  const prevBlocks = liveMsg.blocks;

  // Cloned disk blocks: includes the live read (now completed with synthetic disk ID) plus an unseen exit_plan_mode
  const nextBlocks = [
    { type: "thinking", text: "Reading file first" },
    {
      type: "reads",
      open: false,
      items: [
        {
          toolCallId: "t0-tc-1",
          file: "package.json",
          path: "/repo/package.json",
          range: "L1–L20",
          status: "completed",
          duration: "12ms",
        },
      ],
    },
    {
      type: "plan_mode",
      toolCallId: "t0-tc-2",
      action: "exit",
      status: "done",
      duration: "4.2s",
      body: "## Approved Plan\n1. Fix live disk sync race\n2. Add regression tests",
    },
  ];

  reconcileDiskSyncedBlocks(tr, prevBlocks, nextBlocks);
  liveMsg.blocks = nextBlocks;

  // 1. Existing live read entry was rebound onto cloned disk item while preserving ACP toolCallId
  assert.equal(nextBlocks[1].items[0].toolCallId, "acp-r1");
  applySessionUpdate(tr, {
    sessionUpdate: "tool_call_update",
    toolCallId: "acp-r1",
    status: "completed",
  });
  assert.equal(liveMsg.blocks[1].items[0].status, "completed");
  assert.equal(liveMsg.blocks[1].items[0].range, "L1–L20");

  // 2. Lagged ACP exit_plan_mode (initially in_progress with empty args) claims the disk-synced plan_mode block
  applySessionUpdate(tr, {
    sessionUpdate: "tool_call",
    toolCallId: "acp-pm-1",
    name: "exit_plan_mode",
    status: "in_progress",
    args: {},
  });
  let planBlocks = liveMsg.blocks.filter((b) => b.type === "plan_mode");
  assert.equal(planBlocks.length, 1);
  assert.equal(planBlocks[0].status, "done");
  assert.match(planBlocks[0].body, /Approved Plan/);

  applySessionUpdate(tr, {
    sessionUpdate: "tool_call_update",
    toolCallId: "acp-pm-1",
    status: "completed",
    args: { plan: "## Approved Plan\n1. Fix live disk sync race\n2. Add regression tests" },
  });
  planBlocks = liveMsg.blocks.filter((b) => b.type === "plan_mode");
  assert.equal(planBlocks.length, 1);
  assert.equal(planBlocks[0].toolCallId, "acp-pm-1");
  assert.equal(planBlocks[0].status, "done");

  // 3. Re-sync another unclaimed disk command, then push past the frontier with a new thinking block + new tool
  const prev2 = liveMsg.blocks;
  const next2 = [
    ...structuredClone(prev2),
    {
      type: "commands",
      open: false,
      items: [
        {
          toolCallId: "t0-tc-3",
          command: "npm test",
          exitCode: 0,
          duration: "2.0s",
          output: "ok",
          status: "completed",
        },
      ],
    },
  ];
  reconcileDiskSyncedBlocks(tr, prev2, next2);
  liveMsg.blocks = next2;
  assert.equal(tr._unclaimedDiskTools.length, 1);

  // Pushing a new thinking block clears _unclaimedDiskTools so a subsequent identical command or exit_plan_mode is NOT swallowed
  applySessionUpdate(tr, {
    sessionUpdate: "agent_thought_chunk",
    content: { type: "text", text: "Re-running tests after final edit" },
  });
  assert.equal(tr._unclaimedDiskTools.length, 0);

  applySessionUpdate(tr, {
    sessionUpdate: "tool_call",
    toolCallId: "acp-cmd-2",
    name: "run_command",
    kind: "execute",
    status: "completed",
    args: { CommandLine: "npm test" },
  });
  const cmdBlocks = liveMsg.blocks.filter((b) => b.type === "commands");
  assert.equal(cmdBlocks.length, 2);

  // Also check genuine second exit_plan_mode after enter_plan_mode
  applySessionUpdate(tr, {
    sessionUpdate: "tool_call",
    toolCallId: "acp-pm-enter",
    name: "enter_plan_mode",
    status: "completed",
    args: { reason: "Review needed" },
  });
  applySessionUpdate(tr, {
    sessionUpdate: "tool_call",
    toolCallId: "acp-pm-2",
    name: "exit_plan_mode",
    status: "completed",
    args: { plan: "## Phase 2 Plan\nProceed" },
  });
  assert.deepEqual(
    liveMsg.blocks.filter((b) => b.type === "plan_mode").map((b) => b.action),
    ["exit", "enter", "exit"],
  );
});

test("applySessionUpdate preserves user media, attachments, multi-image replay chunks, and suppresses live image echoes", () => {
  const tr = createTurnTranscript({ sessionId: "sess-media", cwd: "/repo" });

  // 1. Empty-media user_message_chunk omits media property
  applySessionUpdate(tr, {
    sessionUpdate: "user_message_chunk",
    forceNew: true,
    content: { type: "text", text: "Plain text" },
  });
  assert.equal(Object.hasOwn(tr.messages[0], "media"), false);

  // 2. Explicit media + attachments merge cleanly onto a new user message
  applySessionUpdate(tr, {
    sessionUpdate: "user_message_chunk",
    forceNew: true,
    media: [
      { kind: "image", mimeType: "image/png", name: "Image 1", path: "artifacts/.user_uploaded/a.png" },
      { kind: "image", mimeType: "image/png", name: "Image 1", path: "artifacts/.user_uploaded/a.png" },
    ],
    attachments: ["notes.txt", "notes.txt"],
    content: { type: "text", text: "" },
  });
  assert.equal(tr.messages.length, 2);
  assert.equal(tr.messages[1].text, "");
  assert.deepEqual(tr.messages[1].attachments, ["notes.txt"]);
  assert.deepEqual(tr.messages[1].media, [
    { kind: "image", mimeType: "image/png", name: "Image 1", path: "artifacts/.user_uploaded/a.png" },
  ]);

  // 3. Multiple replay { type: "image" } chunks stay distinct without collapsing to 1 chip
  applySessionUpdate(tr, {
    sessionUpdate: "user_message_chunk",
    forceNew: true,
    content: { type: "image", mimeType: "image/png" },
  });
  applySessionUpdate(tr, {
    sessionUpdate: "user_message_chunk",
    content: { type: "image", mimeType: "image/jpeg" },
  });
  assert.equal(tr.messages.length, 3);
  assert.deepEqual(tr.messages[2].attachments, []);
  assert.deepEqual(tr.messages[2].media, [
    { kind: "image", mimeType: "image/png", name: "Image 1" },
    { kind: "image", mimeType: "image/jpeg", name: "Image 2" },
  ]);

  // 4. _pendingUserEchoImageCount suppresses live ACP image echoes before next non-echo turn
  tr._pendingUserEchoImageCount = 2;
  applySessionUpdate(tr, {
    sessionUpdate: "user_message_chunk",
    content: { type: "image", mimeType: "image/png" },
  });
  applySessionUpdate(tr, {
    sessionUpdate: "user_message_chunk",
    content: { type: "image", mimeType: "image/png" },
  });
  assert.equal(tr._pendingUserEchoImageCount, 0);
  assert.equal(tr.messages.length, 3);
  assert.equal(tr.messages[2].media.length, 2);

  // Subsequent non-echo image chunk renders normally
  applySessionUpdate(tr, {
    sessionUpdate: "user_message_chunk",
    forceNew: true,
    content: { type: "image", mimeType: "image/webp" },
  });
  assert.equal(tr.messages.length, 4);
  assert.deepEqual(tr.messages[3].media, [
    { kind: "image", mimeType: "image/webp", name: "Image 1" },
  ]);
});
