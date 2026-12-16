import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  cloneTranscriptForLive,
  parseUserInput,
  readTranscriptPageFromDisk,
} from "../lib/transcript_reader.js";

test("readTranscriptPageFromDisk prefers transcript_full.jsonl, paginates by turn, keeps turns separate, and parses chips", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-tr-test-"));
  try {
    const sid = "disk-sess-1";
    const logDir = path.join(root, "brain", sid, ".system_generated", "logs");
    fs.mkdirSync(logDir, { recursive: true });

    // Write compact transcript.jsonl WITH <truncated 52 bytes> so we verify transcript_full.jsonl is preferred!
    fs.writeFileSync(
      path.join(logDir, "transcript.jsonl"),
      JSON.stringify({
        step_index: 0,
        type: "USER_INPUT",
        content: "<USER_REQUEST>\ncompact <truncated 52 bytes>\n</USER_REQUEST>",
      }) + "\n",
    );

    const rows = [
      {
        step_index: 0,
        type: "USER_INPUT",
        content:
          "<USER_REQUEST>\n/compact\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\n/compact is a [Slash Command]:\n</ADDITIONAL_METADATA>",
      },
      {
        step_index: 1,
        type: "USER_INPUT",
        content:
          "<USER_REQUEST>\nRefactor @server.js using /plan /plan\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\n`/repo/server.js` is a File\n/plan is a [Slash Command]:\n</ADDITIONAL_METADATA>",
      },
      {
        step_index: 2,
        type: "PLANNER_RESPONSE",
        model: "gemini-pro-orchestrator-neon",
        input_tokens: 12000,
        output_tokens: 350,
        thinking: "Checking server.js line numbers.",
        tool_calls: [
          {
            name: "read_file",
            args: { Path: JSON.stringify("/repo/server.js"), StartLine: "1", EndLine: "20" },
          },
          {
            name: "edit_file",
            args: {
              Path: JSON.stringify("/repo/server.js"),
              Target: JSON.stringify("const PORT = 5003;"),
              Replacement: JSON.stringify("const PORT = 5004;"),
            },
          },
          {
            name: "run_command",
            args: { CommandLine: JSON.stringify("node --check server.js") },
          },
        ],
        content: "Updated port to `5004` with zero truncation.",
      },
      {
        step_index: 3,
        type: "GENERIC",
        content: "Created At: 2026-11-27T21:00:00Z\nCompleted At: 2026-11-27T21:00:01Z\nShowing lines 1-20",
      },
      {
        step_index: 4,
        type: "GENERIC",
        content: "Created At: 2026-11-27T21:00:01Z\nCompleted At: 2026-11-27T21:00:02Z\nMade 1 replacement in /repo/server.js starting at line 42 (+1/-1 lines).",
      },
      {
        step_index: 5,
        type: "GENERIC",
        content: "Created At: 2026-11-27T21:00:02Z\nCompleted At: 2026-11-27T21:00:03Z\nCommand exited with code 0.\n\nCommand output:\nOK",
      },
      {
        step_index: 6,
        type: "SYSTEM_MESSAGE",
        content: "<SYSTEM_MESSAGE>internal reminder</SYSTEM_MESSAGE>",
      },
    ];
    fs.writeFileSync(
      path.join(logDir, "transcript_full.jsonl"),
      rows.map((r) => JSON.stringify(r)).join("\n") + "\n",
    );

    // Request latest page with limit=2 (turn 1 -> 2 messages, leaving turn 0 for earlier page)
    const p1 = readTranscriptPageFromDisk(sid, { cwd: "/repo", title: "Port Update", limit: 2, geminiRoot: root });
    assert.ok(p1);
    assert.equal(p1.hasMore, true);
    assert.equal(p1.nextBefore, 1);
    assert.equal(p1.messages.length, 2);
    assert.equal(p1.messages[0].role, "user");
    assert.equal(p1.messages[0].text, "Refactor @server.js using /plan");
    assert.ok(p1.messages[0].chips.some((c) => c.kind === "command" && c.label === "/plan"));
    assert.ok(p1.messages[0].chips.some((c) => c.label === "/repo/server.js"));

    const asst = p1.messages[1];
    assert.equal(asst.modelLabel, "Orchestrator (Neon)");
    assert.deepEqual(
      asst.blocks.map((b) => b.type),
      ["thinking", "reads", "edit", "commands", "prose"],
    );
    assert.equal(asst.blocks[2].open, false); // Historical edits collapsed
    assert.equal(asst.blocks[2].range, "L42");
    assert.equal(asst.blocks[4].markdown, "Updated port to `5004` with zero truncation.");

    // Load older turn 0 (/compact) — verify not concatenated with turn 1!
    const p0 = readTranscriptPageFromDisk(sid, {
      cwd: "/repo",
      title: "Port Update",
      limit: 2,
      before: p1.nextBefore,
      geminiRoot: root,
    });
    assert.equal(p0.hasMore, false);
    assert.equal(p0.messages.length, 1);
    assert.equal(p0.messages[0].text, "/compact");
    assert.ok(p0.messages[0].chips.some((c) => c.kind === "command" && c.label === "/compact"));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("parseUserInput leaves standalone text intact when no metadata matches", () => {
  const res = parseUserInput("<USER_REQUEST>\nJust hello\n</USER_REQUEST>");
  assert.equal(res.text, "Just hello");
  assert.deepEqual(res.chips, []);
});

test("readTranscriptPageFromDisk extracts multi-model turn hints and enforces MAX_PAGE_LIMIT = 50", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-tr-hints-"));
  try {
    const sid = "disk-hints-1";
    const logDir = path.join(root, "brain", sid, ".system_generated", "logs");
    fs.mkdirSync(logDir, { recursive: true });

    const lines = [];
    // Turn 0: multi-model planner -> executor turn
    lines.push(JSON.stringify({ type: "USER_INPUT", content: "<USER_REQUEST>\nBuild plan\n</USER_REQUEST>" }));
    lines.push(JSON.stringify({ type: "PLANNER_RESPONSE", model: "gemini-4-neon-xhigh", content: "Plan ready." }));
    lines.push(JSON.stringify({ type: "PLANNER_RESPONSE", model: "gemini-4-hydrogen-xhigh", content: "Implemented." }));
    // Turns 1..60: single-model short turns (exceeding MAX_PAGE_LIMIT=50)
    for (let t = 1; t <= 60; t++) {
      lines.push(JSON.stringify({ type: "USER_INPUT", content: `<USER_REQUEST>\nTurn ${t}\n</USER_REQUEST>` }));
      lines.push(JSON.stringify({ type: "PLANNER_RESPONSE", model: "gemini-4-neon-xhigh", content: `Done ${t}` }));
    }
    fs.writeFileSync(path.join(logDir, "transcript_full.jsonl"), lines.join("\n") + "\n");

    const capped = readTranscriptPageFromDisk(sid, { cwd: "/repo", limit: 999, geminiRoot: root });
    assert.ok(capped);
    assert.equal(capped.hasMore, true);
    // 50 messages = 25 turns of 2 messages each
    assert.equal(capped.messages.length, 50);
    assert.deepEqual(capped.modelHints.tailTurnModels, ["gemini-4-neon-xhigh"]);

    // When multi-model turn is within last 5 turns, modelHints catches it even if tail turn had only 1 model
    const smallSid = "disk-hints-2";
    const smallDir = path.join(root, "brain", smallSid, ".system_generated", "logs");
    fs.mkdirSync(smallDir, { recursive: true });
    const smallLines = [
      JSON.stringify({ type: "USER_INPUT", content: "<USER_REQUEST>\nPlan it\n</USER_REQUEST>" }),
      JSON.stringify({ type: "PLANNER_RESPONSE", model: "gemini-4-neon-xhigh", content: "Plan" }),
      JSON.stringify({ type: "PLANNER_RESPONSE", model: "gemini-4-hydrogen-xhigh", content: "Exec" }),
      JSON.stringify({ type: "USER_INPUT", content: "<USER_REQUEST>\nQuestion\n</USER_REQUEST>" }),
      JSON.stringify({ type: "PLANNER_RESPONSE", model: "gemini-4-neon-xhigh", content: "Answer" }),
    ];
    fs.writeFileSync(path.join(smallDir, "transcript_full.jsonl"), smallLines.join("\n") + "\n");
    const smallPage = readTranscriptPageFromDisk(smallSid, { cwd: "/repo", limit: 2, geminiRoot: root });
    assert.deepEqual(smallPage.modelHints.tailTurnModels, ["gemini-4-neon-xhigh"]);
    assert.equal(smallPage.modelHints.multiModelTurnHasPlanExit, false);
    assert.deepEqual(smallPage.modelHints.multiModelTurnPair, {
      first: "gemini-4-neon-xhigh",
      last: "gemini-4-hydrogen-xhigh",
    });

    // Trailing /compact turn (no PLANNER_RESPONSE) + exit_plan_mode in previous turn + preset worker lookback
    const compactSid = "disk-hints-compact";
    const compactDir = path.join(root, "brain", compactSid, ".system_generated", "logs");
    fs.mkdirSync(compactDir, { recursive: true });
    const compactLines = [
      JSON.stringify({ type: "USER_INPUT", content: "<USER_REQUEST>\nLegacy preset\n</USER_REQUEST>" }),
      JSON.stringify({
        type: "PLANNER_RESPONSE",
        model: "gemini-pro-orchestrator",
        tool_calls: [{ name: "exit_plan_mode", args: {} }],
      }),
      JSON.stringify({ type: "PLANNER_RESPONSE", model: "gemini-flash-worker-agy", content: "Done." }),
      JSON.stringify({ type: "USER_INPUT", content: "<USER_REQUEST>\nPlan it\n</USER_REQUEST>" }),
      JSON.stringify({
        type: "PLANNER_RESPONSE",
        model: "gemini-4-neon-xhigh",
        tool_calls: [{ name: "exit_plan_mode", args: {} }],
      }),
      JSON.stringify({ type: "PLANNER_RESPONSE", model: "gemini-4-hydrogen-xhigh", content: "Implemented" }),
      JSON.stringify({ type: "USER_INPUT", content: "<USER_REQUEST>\n/compact\n</USER_REQUEST>" }),
      JSON.stringify({ type: "CHECKPOINT", input_tokens: 4000, content: "Compacted" }),
    ];
    fs.writeFileSync(path.join(compactDir, "transcript_full.jsonl"), compactLines.join("\n") + "\n");
    const compactPage = readTranscriptPageFromDisk(compactSid, { cwd: "/repo", limit: 2, geminiRoot: root });
    assert.equal(compactPage.modelHints.lastModelId, "gemini-4-hydrogen-xhigh");
    assert.deepEqual(compactPage.modelHints.tailTurnModels, ["gemini-4-neon-xhigh", "gemini-4-hydrogen-xhigh"]);
    assert.equal(compactPage.modelHints.multiModelTurnHasPlanExit, true);
    assert.equal(compactPage.modelHints.lastPresetModelId, "gemini-pro-orchestrator");
    assert.deepEqual(compactPage.modelHints.multiModelTurnPair, {
      first: "gemini-4-neon-xhigh",
      last: "gemini-4-hydrogen-xhigh",
    });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("readTranscriptPageFromDisk renders manual /compact banners, mid-turn auto-compaction blocks, and includes cache_read_tokens in usage", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-tr-compact-test-"));
  try {
    const sid = "disk-compact-1";
    const logDir = path.join(root, "brain", sid, ".system_generated", "logs");
    fs.mkdirSync(logDir, { recursive: true });

    const lines = [
      // Turn 0: Auto-compaction mid-turn inside assistant reply
      JSON.stringify({ type: "USER_INPUT", content: "<USER_REQUEST>\nRefactor\n</USER_REQUEST>" }),
      JSON.stringify({
        type: "PLANNER_RESPONSE",
        model: "gemini-4-neon-xhigh",
        input_tokens: 4000,
        cache_read_tokens: 180000,
        output_tokens: 500,
        content: "Checking files.",
      }),
      JSON.stringify({
        type: "CHECKPOINT",
        input_tokens: 2000,
        cache_read_tokens: 240000,
        output_tokens: 3200,
        created_at: "2026-11-28T20:00:00Z",
        content: "Auto summary",
      }),
      JSON.stringify({
        type: "PLANNER_RESPONSE",
        model: "gemini-4-neon-xhigh",
        input_tokens: 1500,
        cache_read_tokens: 19000,
        output_tokens: 400,
        content: "Finished after compaction.",
      }),
      // Turn 1: Manual /compact with a following turn measuring exact newTokens
      JSON.stringify({
        type: "USER_INPUT",
        content:
          "<USER_REQUEST>\n/compact\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\n/compact is a [Slash Command]:\n</ADDITIONAL_METADATA>",
      }),
      JSON.stringify({
        type: "CHECKPOINT",
        input_tokens: 2171,
        cache_read_tokens: 265075,
        output_tokens: 4338,
        created_at: "2026-11-28T22:50:12Z",
        content: "Manual compaction checkpoint",
      }),
      // Turn 2: Follow-up measuring newTokens = 20590
      JSON.stringify({ type: "USER_INPUT", content: "<USER_REQUEST>\nNext question\n</USER_REQUEST>" }),
      JSON.stringify({
        type: "PLANNER_RESPONSE",
        model: "gemini-4-neon-xhigh",
        input_tokens: 20590,
        cache_read_tokens: 0,
        output_tokens: 800,
        content: "Answer on compacted context.",
      }),
    ];
    fs.writeFileSync(path.join(logDir, "transcript_full.jsonl"), lines.join("\n") + "\n");

    const page = readTranscriptPageFromDisk(sid, { cwd: "/repo", limit: 10, geminiRoot: root });
    assert.ok(page);
    // Usage includes input + cache_read + output from latest PLANNER_RESPONSE
    assert.equal(page.usage.used, 20590 + 0 + 800);

    // Turn 0 assistant has inline mid-turn auto-compaction block: 242000 -> 20500
    const asst0 = page.messages.find((m) => m.id === "turn-0-m-1");
    assert.ok(asst0);
    const inlineComp = asst0.blocks.find((b) => b.type === "compaction");
    assert.ok(inlineComp);
    assert.equal(inlineComp.manual, false);
    assert.equal(inlineComp.oldTokens, 242000);
    assert.equal(inlineComp.newTokens, 20500);
    assert.equal(inlineComp.newTokensEstimated, false);

    // Turn 1 emits standalone manual compaction message: 267246 -> 20590
    const manualMsg = page.messages.find((m) => m.role === "compaction");
    assert.ok(manualMsg);
    assert.equal(manualMsg.manual, true);
    assert.equal(manualMsg.oldTokens, 267246);
    assert.equal(manualMsg.newTokens, 20590);
    assert.equal(manualMsg.newTokensEstimated, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("readTranscriptPageFromDisk marks only trailing unanswered ask_question as pending", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-tr-qpending-"));
  try {
    const sid = "disk-sess-q";
    const logDir = path.join(root, "brain", sid, ".system_generated", "logs");
    fs.mkdirSync(logDir, { recursive: true });

    const qArgs = (q) => ({
      questions: JSON.stringify([{ question: q, options: ["Yes", "No"], is_multi_select: false }]),
    });

    const rows = [
      // Historical turn with an unanswered ask_question (followed by next turn & no GENERIC result)
      { step_index: 0, type: "USER_INPUT", content: "<USER_REQUEST>\nFirst\n</USER_REQUEST>" },
      {
        step_index: 1,
        type: "PLANNER_RESPONSE",
        tool_calls: [{ name: "ask_question", args: qArgs("Old question?") }],
      },
      // Trailing turn: first ask_question is followed by another PLANNER_RESPONSE (-> completed),
      // while the second ask_question is trailing with no GENERIC result and no later PLANNER_RESPONSE (-> pending)
      { step_index: 2, type: "USER_INPUT", content: "<USER_REQUEST>\n/grill-me\n</USER_REQUEST>" },
      {
        step_index: 3,
        type: "PLANNER_RESPONSE",
        tool_calls: [{ name: "ask_question", args: qArgs("Superseded question?") }],
      },
      {
        step_index: 4,
        type: "PLANNER_RESPONSE",
        tool_calls: [{ name: "ask_question", args: qArgs("Live question?") }],
      },
    ];
    fs.writeFileSync(
      path.join(logDir, "transcript_full.jsonl"),
      rows.map((r) => JSON.stringify(r)).join("\n") + "\n",
    );

    const page = readTranscriptPageFromDisk(sid, { cwd: "/repo", limit: 10, geminiRoot: root });
    const asstMsgs = page.messages.filter((m) => m.role === "assistant");
    assert.equal(asstMsgs.length, 2);

    const oldQ = asstMsgs[0].blocks.find((b) => b.type === "question");
    assert.equal(oldQ.status, "completed");
    assert.equal(oldQ.resolved, true);

    const qBlocksLast = asstMsgs[1].blocks.filter((b) => b.type === "question");
    assert.equal(qBlocksLast.length, 2);
    assert.equal(qBlocksLast[0].status, "completed");
    assert.equal(qBlocksLast[0].resolved, true);
    assert.equal(qBlocksLast[1].status, "pending");
    assert.equal(qBlocksLast[1].resolved, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("readTranscriptPageFromDisk computes durationMs on multi-step turns and omits equal/missing timestamps", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-tr-dur-"));
  try {
    const sid = "disk-sess-dur";
    const logDir = path.join(root, "brain", sid, ".system_generated", "logs");
    fs.mkdirSync(logDir, { recursive: true });

    const rows = [
      // Turn 0: Multi-step turn ending on PLANNER_RESPONSE (+12.5s)
      {
        step_index: 0,
        type: "USER_INPUT",
        created_at: "2026-11-29T10:00:00Z",
        content: "<USER_REQUEST>\nInspect file\n</USER_REQUEST>",
      },
      {
        step_index: 1,
        type: "PLANNER_RESPONSE",
        created_at: "2026-11-29T10:00:02Z",
        model: "gemini-4-neon",
        tool_calls: [{ name: "read_file", args: { Path: JSON.stringify("/repo/a.js") } }],
      },
      {
        step_index: 2,
        type: "GENERIC",
        created_at: "2026-11-29T10:00:03Z",
        content: "Created At: 2026-11-29T10:00:03Z\nCompleted At: 2026-11-29T10:00:05Z\nOK",
      },
      {
        step_index: 3,
        type: "PLANNER_RESPONSE",
        created_at: "2026-11-29T10:00:12.500Z",
        model: "gemini-4-neon",
        content: "All checked.",
      },
      // Turn 1: Turn ending on GENERIC whose Completed At exceeds row.created_at (+9s)
      {
        step_index: 4,
        type: "USER_INPUT",
        created_at: "2026-11-29T10:01:00Z",
        content: "<USER_REQUEST>\nRun check\n</USER_REQUEST>",
      },
      {
        step_index: 5,
        type: "PLANNER_RESPONSE",
        created_at: "2026-11-29T10:01:01Z",
        model: "gemini-4-neon",
        tool_calls: [{ name: "run_command", args: { CommandLine: JSON.stringify("echo ok") } }],
      },
      {
        step_index: 6,
        type: "GENERIC",
        created_at: "2026-11-29T10:01:02Z",
        content: "Created At: 2026-11-29T10:01:02Z\nCompleted At: 2026-11-29T10:01:09Z\nCommand exited with code 0.\n\nCommand output:\nok",
      },
      // Turn 2: Single-step turn with identical created_at -> omit durationMs (no bogus 0s)
      {
        step_index: 7,
        type: "USER_INPUT",
        created_at: "2026-11-29T10:02:00Z",
        content: "<USER_REQUEST>\nInstant reply\n</USER_REQUEST>",
      },
      {
        step_index: 8,
        type: "PLANNER_RESPONSE",
        created_at: "2026-11-29T10:02:00Z",
        model: "gemini-4-neon",
        content: "Instant answer.",
      },
      // Turn 3: Missing USER_INPUT created_at -> omit durationMs
      {
        step_index: 9,
        type: "USER_INPUT",
        content: "<USER_REQUEST>\nNo timestamp prompt\n</USER_REQUEST>",
      },
      {
        step_index: 10,
        type: "PLANNER_RESPONSE",
        created_at: "2026-11-29T10:03:05Z",
        model: "gemini-4-neon",
        content: "Missing start ts.",
      },
    ];
    fs.writeFileSync(
      path.join(logDir, "transcript_full.jsonl"),
      rows.map((r) => JSON.stringify(r)).join("\n") + "\n",
    );

    const page = readTranscriptPageFromDisk(sid, { cwd: "/repo", limit: 12, geminiRoot: root });
    const assts = page.messages.filter((m) => m.role === "assistant");
    assert.equal(assts.length, 4);
    assert.equal(assts[0].durationMs, 12500);
    assert.equal(assts[1].durationMs, 9000);
    assert.equal(assts[2].durationMs, undefined);
    assert.equal(assts[3].durationMs, undefined);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("readTranscriptPageFromDisk aggregates per-turn turnMetrics across single- and multi-step turns", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-tr-metrics-"));
  try {
    const sid = "disk-sess-metrics";
    const logDir = path.join(root, "brain", sid, ".system_generated", "logs");
    fs.mkdirSync(logDir, { recursive: true });

    const rows = [
      {
        step_index: 0,
        type: "USER_INPUT",
        created_at: "2026-12-01T10:00:00Z",
        content: "<USER_REQUEST>\nAudit build\n</USER_REQUEST>",
      },
      {
        step_index: 1,
        type: "PLANNER_RESPONSE",
        created_at: "2026-12-01T10:00:01Z",
        model: "gemini-4-neon",
        input_tokens: 4000,
        cache_read_tokens: 6000,
        output_tokens: 200,
        tool_calls: [{ name: "read_file", args: { Path: JSON.stringify("/repo/a.js") } }],
      },
      {
        step_index: 2,
        type: "GENERIC",
        created_at: "2026-12-01T10:00:02Z",
        content: "Created At: 2026-12-01T10:00:02Z\nCompleted At: 2026-12-01T10:00:03Z\nOK",
      },
      {
        step_index: 3,
        type: "PLANNER_RESPONSE",
        created_at: "2026-12-01T10:00:05Z",
        model: "gemini-4-neon",
        input_tokens: 1000,
        cache_read_tokens: 11000,
        output_tokens: 300,
        content: "Build looks good.",
      },
      {
        step_index: 4,
        type: "USER_INPUT",
        created_at: "2026-12-01T10:01:00Z",
        content: "<USER_REQUEST>\nSay hi\n</USER_REQUEST>",
      },
      {
        step_index: 5,
        type: "PLANNER_RESPONSE",
        created_at: "2026-12-01T10:01:02Z",
        model: "gemini-4-hydrogen",
        input_tokens: 500,
        cache_read_tokens: 9500,
        output_tokens: 120,
        content: "Hi!",
      },
    ];
    fs.writeFileSync(
      path.join(logDir, "transcript_full.jsonl"),
      rows.map((r) => JSON.stringify(r)).join("\n") + "\n",
    );

    const page = readTranscriptPageFromDisk(sid, { cwd: "/repo", limit: 10, geminiRoot: root });
    const assts = page.messages.filter((m) => m.role === "assistant");
    assert.equal(assts.length, 2);

    const m0 = assts[0].turnMetrics;
    assert.ok(m0);
    assert.equal(m0.inputTokens, 5000);
    assert.equal(m0.cacheReadTokens, 17000);
    assert.equal(m0.outputTokens, 500);
    assert.equal(m0.totalTokens, 22500);
    assert.equal(m0.contextTokens, 12300); // last step: 1000 + 11000 + 300
    assert.equal(m0.steps, 2);
    assert.equal(m0.cacheHitPct, 77); // 17000 / 22000 = 77.27%
    assert.equal(m0.hasToolCalls, true);
    assert.ok(m0.estCostUsd > 0);

    const m1 = assts[1].turnMetrics;
    assert.ok(m1);
    assert.equal(m1.totalTokens, 10120);
    assert.equal(m1.outputTokens, 120);
    assert.equal(m1.steps, 1);
    assert.equal(m1.cacheHitPct, 95);
    assert.equal(m1.hasToolCalls, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("readTranscriptPageFromDisk and parseUserInput handle image-only turns, multi-image media, non-image media, metadata fallback, and live cloning", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-tr-media-"));
  try {
    const sid = "disk-sess-media";
    const brainDir = path.join(root, "brain", sid);
    const logDir = path.join(brainDir, ".system_generated", "logs");
    const uploadDir = path.join(brainDir, ".user_uploaded");
    fs.mkdirSync(logDir, { recursive: true });
    fs.mkdirSync(uploadDir, { recursive: true });

    const img0 = path.join(uploadDir, "uploaded_media_0_1797450165012.png");
    const img1 = path.join(uploadDir, "uploaded_media_1_1797450165012.png");
    const img2 = path.join(uploadDir, "uploaded_media_2_1797450165012.png");
    const pdfPath = path.join(uploadDir, "uploaded_media_0_1797450169000.pdf");
    const audioPath = path.join(uploadDir, "uploaded_media_1_1797450169000.webm");

    const rows = [
      // Turn 0: Empty <USER_REQUEST> with 3 uploaded PNG images
      {
        step_index: 0,
        type: "USER_INPUT",
        content: `<USER_REQUEST>\n\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe user has uploaded 3 image(s):\n- ${img0}\n- ${img1}\n- ${img2}\nYou can embed these images in an artifact if you need the USER to review them.\n</ADDITIONAL_METADATA>`,
        media: [
          { mime_type: "image/png", uri: img0 },
          { mime_type: "image/png", uri: img1 },
          { mime_type: "image/png", uri: img2 },
        ],
      },
      {
        step_index: 1,
        type: "PLANNER_RESPONSE",
        model: "gemini-pro-orchestrator-neon",
        content: "Saw all 3 screenshots.",
      },
      // Turn 1: Text + 2 PNG images
      {
        step_index: 2,
        type: "USER_INPUT",
        content: "<USER_REQUEST>\nCheck these screenshots\n</USER_REQUEST>",
        media: [
          { mime_type: "image/png", uri: img0 },
          { mime_type: "image/jpeg", uri: path.join(uploadDir, "custom-shot.jpg") },
        ],
      },
      {
        step_index: 3,
        type: "PLANNER_RESPONSE",
        model: "gemini-4-neon",
        content: "Checked both images.",
      },
      // Turn 2: Empty <USER_REQUEST> with non-image media attachments (PDF + Opus audio)
      {
        step_index: 4,
        type: "USER_INPUT",
        content: "<USER_REQUEST>\n\n</USER_REQUEST>",
        media: [
          { mime_type: "application/pdf", uri: pdfPath },
          { mime_type: "audio/webm;codecs=opus", uri: audioPath },
        ],
      },
      {
        step_index: 5,
        type: "PLANNER_RESPONSE",
        model: "gemini-4-neon",
        content: "Reviewed PDF and voice memo.",
      },
    ];
    fs.writeFileSync(
      path.join(logDir, "transcript_full.jsonl"),
      rows.map((r) => JSON.stringify(r)).join("\n") + "\n",
    );

    const page = readTranscriptPageFromDisk(sid, { cwd: "/repo", limit: 20, geminiRoot: root });
    assert.ok(page);
    assert.equal(page.messages.length, 6);

    // Turn 0: image-only user turn preserved + assistant turn follows
    assert.equal(page.messages[0].id, "turn-0-m-0");
    assert.equal(page.messages[0].role, "user");
    assert.equal(page.messages[0].text, "");
    assert.deepEqual(page.messages[0].attachments, []);
    assert.deepEqual(page.messages[0].media, [
      {
        kind: "image",
        mimeType: "image/png",
        name: "Image 1",
        path: "artifacts/.user_uploaded/uploaded_media_0_1797450165012.png",
      },
      {
        kind: "image",
        mimeType: "image/png",
        name: "Image 2",
        path: "artifacts/.user_uploaded/uploaded_media_1_1797450165012.png",
      },
      {
        kind: "image",
        mimeType: "image/png",
        name: "Image 3",
        path: "artifacts/.user_uploaded/uploaded_media_2_1797450165012.png",
      },
    ]);
    assert.equal(page.messages[1].id, "turn-0-m-1");
    assert.equal(page.messages[1].role, "assistant");

    // Turn 1: text + images
    assert.equal(page.messages[2].text, "Check these screenshots");
    assert.equal(page.messages[2].media.length, 2);
    assert.equal(page.messages[2].media[0].name, "Image 1");
    assert.equal(page.messages[2].media[1].name, "custom-shot.jpg");
    assert.equal(page.messages[2].media[1].path, "artifacts/.user_uploaded/custom-shot.jpg");

    // Turn 2: non-image media-only user turn emits attachment chips and keeps message
    assert.equal(page.messages[4].id, "turn-2-m-0");
    assert.equal(page.messages[4].role, "user");
    assert.equal(page.messages[4].text, "");
    assert.deepEqual(page.messages[4].attachments, ["PDF attachment", "Audio attachment"]);
    assert.equal(page.messages[4].media, undefined);

    // Secondary <ADDITIONAL_METADATA> fallback when row.media is omitted
    const fallbackParsed = parseUserInput(
      `<USER_REQUEST>\n\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe user has uploaded 2 image(s):\n- ${img0}\n- ${img1}\nYou can embed these images in an artifact if you need the USER to review them.\n</ADDITIONAL_METADATA>`,
      null,
      { brainDir },
    );
    assert.equal(fallbackParsed.text, "");
    assert.equal(fallbackParsed.media.length, 2);
    assert.equal(fallbackParsed.media[0].path, "artifacts/.user_uploaded/uploaded_media_0_1797450165012.png");
    assert.equal(fallbackParsed.media[1].path, "artifacts/.user_uploaded/uploaded_media_1_1797450165012.png");

    // cloneTranscriptForLive deep-clones media array
    const cloned = cloneTranscriptForLive({
      sessionId: sid,
      cwd: "/repo",
      title: "Media",
      messages: page.messages,
    });
    assert.deepEqual(cloned.messages[0].media, page.messages[0].media);
    assert.notEqual(cloned.messages[0].media, page.messages[0].media);
    assert.notEqual(cloned.messages[0].media[0], page.messages[0].media[0]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
