import test from "node:test";
import assert from "node:assert/strict";
import {
  applySessionUpdate,
  computeLineDiff,
  createTurnTranscript,
  formatModelIdLabel,
  parseCommandOutput,
  serializeTranscript,
  sliceTranscriptPage,
  truncateOutput,
} from "../lib/event_normalizer.js";

test("applySessionUpdate normalizes live and replayed ACP events chronologically", () => {
  const tr = createTurnTranscript({
    sessionId: "sess-1",
    cwd: "/home/ryankim/Projects/agyremote",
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
    args: { Path: "/home/ryankim/Projects/agyremote/server.js", StartLine: 1, EndLine: 50 },
  });
  applySessionUpdate(tr, {
    sessionUpdate: "tool_call",
    toolCallId: "r2",
    name: "read_file",
    kind: "read",
    status: "completed",
    args: { Path: "/home/ryankim/Projects/agyremote/public/app.js" },
  });

  applySessionUpdate(tr, {
    sessionUpdate: "tool_call",
    toolCallId: "e1",
    name: "edit_file",
    kind: "edit",
    status: "completed",
    args: {
      Path: "/home/ryankim/Projects/agyremote/server.js",
      Target: "const A = 1;\nconst B = 2;",
      Replacement: "const A = 1;\nconst B = 3;\nconst C = 4;",
    },
    content: [
      {
        type: "diff",
        path: "/home/ryankim/Projects/agyremote/server.js",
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
