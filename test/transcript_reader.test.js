import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseUserInput, readTranscriptPageFromDisk } from "../lib/transcript_reader.js";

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
