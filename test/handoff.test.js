import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  buildHandoffBrief,
  discoverSessionArtifacts,
  estimateHandoffCost,
  estimateHandoffTokens,
  readSessionArtifactsContent,
  stripHandoffEnvelope,
  wrapHandoffEnvelope,
} from "../lib/handoff.js";
import { applySessionUpdate, createTurnTranscript, serializeTranscript } from "../lib/event_normalizer.js";
import { parseUserInput } from "../lib/transcript_reader.js";

test("wrapHandoffEnvelope and stripHandoffEnvelope round-trip cleanly without mangling normal prompts", () => {
  const brief = "# Conversation Handoff Brief\nKeep working on auth.";
  const env = wrapHandoffEnvelope(brief, { fromProvider: "agy", toProvider: "opencode" });
  assert.match(env, /^<agyremote_handoff from="agy" to="opencode">/);
  assert.match(env, /<\/agyremote_handoff>$/);

  const combined = `${env}\n\nImplement the unit test next.`;
  assert.equal(stripHandoffEnvelope(combined), "Implement the unit test next.");
  assert.equal(stripHandoffEnvelope("Regular user question"), "Regular user question");
  assert.equal(wrapHandoffEnvelope("   "), "");
});

test("estimateHandoffCost prices Antigravity input tokens, OpenCode free models at $0, and paid OpenRouter as pending", () => {
  const tokens = estimateHandoffTokens("x".repeat(4000));
  assert.equal(tokens, 1000);

  const agyNeon = estimateHandoffCost({
    targetProvider: "agy",
    targetModel: "gemini-4-neon",
    estTokens: 1_000_000,
  });
  assert.equal(agyNeon.costKind, "estimated_api");
  assert.equal(agyNeon.estCostUsd, 3.0);

  const ocFree = estimateHandoffCost({
    targetProvider: "opencode",
    targetModel: "opencode/seaglass-alpha-free",
    estTokens: 8000,
  });
  assert.equal(ocFree.costKind, "free");
  assert.equal(ocFree.estCostUsd, 0);

  const ocPaid = estimateHandoffCost({
    targetProvider: "opencode",
    targetModel: "openrouter/x-ai/grok-4",
    estTokens: 8000,
  });
  assert.equal(ocPaid.costKind, "pending_live");
  assert.equal(ocPaid.estCostUsd, null);
});

test("buildHandoffBrief includes plan, checklist, artifacts, edited files, excludes thinking, and obeys budget modes", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-handoff-"));
  try {
    const geminiRoot = path.join(tmp, "gemini");
    const brainDir = path.join(geminiRoot, "brain", "sess-src-1");
    fs.mkdirSync(brainDir, { recursive: true });
    fs.writeFileSync(path.join(brainDir, "implementation_plan.md"), "# Plan\nSwitch router to ThreadStore.");
    fs.writeFileSync(path.join(brainDir, "notes.md"), "Auxiliary note.");

    const discovered = discoverSessionArtifacts("sess-src-1", { geminiRoot });
    assert.deepEqual(
      discovered.map((a) => ({ name: a.name, defaultSelected: a.defaultSelected })),
      [
        { name: "implementation_plan.md", defaultSelected: true },
        { name: "notes.md", defaultSelected: false },
      ],
    );
    const artContents = readSessionArtifactsContent("sess-src-1", ["implementation_plan.md"], { geminiRoot });
    assert.equal(artContents.length, 1);

    const messages = [
      { id: "m-1", role: "user", text: "Check bug in auth.js" },
      {
        id: "m-2",
        role: "assistant",
        blocks: [
          { type: "thinking", text: "SECRET_INTERNAL_THINKING_SHOULD_BE_EXCLUDED" },
          { type: "reads", items: [{ file: "lib/auth.js" }] },
          { type: "edit", file: "lib/auth.js", addCount: 4, delCount: 1 },
          { type: "commands", items: [{ command: "npm test", exitCode: 0 }] },
          { type: "checklist", steps: [{ title: "Fix cookie check", status: "done" }] },
          { type: "plan_mode", action: "exit", body: "1. Harden cookie parser\n2. Add test" },
          { type: "prose", markdown: "Fixed cookie parsing and ran tests." },
        ],
      },
      { id: "sw-1", role: "provider_switch", fromProvider: "agy", toProvider: "opencode" },
      { id: "m-3", role: "user", text: "Now verify deployment." },
      {
        id: "m-4",
        role: "assistant",
        blocks: [{ type: "prose", markdown: "Checked config and deployment unit." }],
      },
    ];

    const balanced = buildHandoffBrief({
      fromProvider: "agy",
      toProvider: "opencode",
      fromModelLabel: "Gemini 4 Neon",
      toModelLabel: "Grok 4",
      cwd: "/repo/agyremote",
      gitSummary: { isGitRepo: true, branch: "beta", dirtyCount: 1, modifiedFiles: new Set(["lib/auth.js"]) },
      messages,
      artifacts: artContents,
      mode: "balanced",
    });

    assert.match(balanced.markdown, /Conversation Handoff Brief/);
    assert.match(balanced.markdown, /Active Checklist/);
    assert.match(balanced.markdown, /Harden cookie parser/);
    assert.match(balanced.markdown, /implementation_plan\.md/);
    assert.match(balanced.markdown, /lib\/auth\.js/);
    assert.match(balanced.markdown, /Now verify deployment\./);
    assert.equal(balanced.markdown.includes("SECRET_INTERNAL_THINKING_SHOULD_BE_EXCLUDED"), false);
    assert.deepEqual(balanced.stats.filesEdited, ["lib/auth.js"]);
    assert.deepEqual(balanced.stats.artifactsIncluded, ["implementation_plan.md"]);

    const strictBudget = buildHandoffBrief({
      messages: Array.from({ length: 20 }, (_, i) => ({
        id: `u-${i}`,
        role: i % 2 === 0 ? "user" : "assistant",
        text: `Turn ${i} prompt ` + "abc ".repeat(120),
        blocks: [{ type: "prose", markdown: `Turn ${i} reply ` + "def ".repeat(120) }],
      })),
      mode: "compact",
      maxChars: 1200,
    });
    assert.ok(strictBudget.markdown.length <= 1200);
    assert.ok(strictBudget.stats.omittedTurns > 0);

    const delta = buildHandoffBrief({
      fromProvider: "opencode",
      toProvider: "agy",
      fromModelLabel: "Grok 4",
      toModelLabel: "Gemini 4 Neon",
      cwd: "/repo/agyremote",
      messages: messages.slice(3),
      mode: "compact",
      isDelta: true,
    });
    assert.match(delta.markdown, /# Conversation Handoff Brief \(Delta Update\)/);
    assert.match(delta.markdown, /Resuming existing Antigravity session/);
    assert.equal(delta.stats.isDelta, true);
    assert.equal(delta.markdown.includes("Check bug in auth.js"), false);
    assert.match(delta.markdown, /Now verify deployment\./);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("parseUserInput and applySessionUpdate strip handoff envelopes across disk and split live chunks", () => {
  const env = wrapHandoffEnvelope("# Brief\nContext here", { fromProvider: "agy", toProvider: "opencode" });
  const diskParsed = parseUserInput(`<USER_REQUEST>\n${env}\n\nContinue task\n</USER_REQUEST>`);
  assert.equal(diskParsed.text, "Continue task");

  const tr = createTurnTranscript({ sessionId: "ses_oc_h1", cwd: "/repo", provider: "opencode" });
  const fullWire = `${env}\n\nSplit chunk prompt`;
  const splitAt = Math.floor(env.length / 2);
  applySessionUpdate(tr, { sessionUpdate: "user_message_chunk", content: { type: "text", text: fullWire.slice(0, splitAt) } });
  applySessionUpdate(tr, { sessionUpdate: "user_message_chunk", content: { type: "text", text: fullWire.slice(splitAt) } });

  const ser = serializeTranscript(tr);
  assert.equal(ser.messages.length, 1);
  assert.equal(ser.messages[0].text, "Split chunk prompt");
});
