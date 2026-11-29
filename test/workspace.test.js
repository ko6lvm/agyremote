import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  getEnvironmentInfo,
  getFileTree,
  parseActiveContextBreakdown,
  parseSessionTranscriptUsage,
  parseUnifiedDiff,
  pickModelRates,
  readWorkspaceFile,
  resolveContained,
} from "../lib/workspace.js";
import { getDefaultConfig, readCliSandboxDefault } from "../lib/config.js";
import { listLocalListeners } from "../lib/browser_proxy.js";

test("resolveContained and readWorkspaceFile reject traversal and symlink escapes while supporting file:// URIs", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-ws-test-"));
  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-outside-"));
  const geminiRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-gemini-"));
  try {
    fs.writeFileSync(path.join(root, "ok.js"), "console.log('hi');\n");
    fs.writeFileSync(path.join(outsideDir, "secret.txt"), "top-secret");
    fs.symlinkSync(path.join(outsideDir, "secret.txt"), path.join(root, "escape.txt"));
    fs.writeFileSync(path.join(root, "bin.dat"), Buffer.from([0x01, 0x00, 0x02]));

    const brainArtDir = path.join(geminiRoot, "brain", "sess-abc");
    fs.mkdirSync(brainArtDir, { recursive: true });
    fs.writeFileSync(path.join(brainArtDir, "walkthrough.md"), "# Walkthrough\n");

    // Normal read succeeds
    const good = readWorkspaceFile(root, "", "ok.js", "workspace");
    assert.equal(good.kind, "code");
    assert.match(good.content, /console\.log/);

    // file:/// URL inside workspace with #Lx-Ly hash fragment succeeds
    const uriRes = readWorkspaceFile(
      root,
      "sess-abc",
      `file://${path.join(root, "ok.js")}#L1-L2`,
      "workspace",
      { geminiRoot },
    );
    assert.equal(uriRes.path, "ok.js");
    assert.equal(uriRes.source, "workspace");

    // file:/// URL pointing to session brain artifact succeeds
    const artRes = readWorkspaceFile(
      root,
      "sess-abc",
      `file://${path.join(brainArtDir, "walkthrough.md")}`,
      "workspace",
      { geminiRoot },
    );
    assert.equal(artRes.path, "artifacts/walkthrough.md");
    assert.equal(artRes.source, "artifacts");

    // file:/// pointing outside both cwd and brainDir is forbidden (403)
    assert.throws(
      () =>
        readWorkspaceFile(
          root,
          "sess-abc",
          `file://${path.join(outsideDir, "secret.txt")}`,
          "workspace",
          { geminiRoot },
        ),
      (err) => err.statusCode === 403,
    );

    // Binary detection
    const bin = readWorkspaceFile(root, "", "bin.dat", "workspace");
    assert.equal(bin.binary, true);

    // Traversal rejected (403)
    assert.throws(
      () => resolveContained(root, "../../etc/passwd"),
      (err) => err.statusCode === 403,
    );

    // Symlink escape rejected (403)
    assert.throws(
      () => resolveContained(root, "escape.txt"),
      (err) => err.statusCode === 403,
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outsideDir, { recursive: true, force: true });
    fs.rmSync(geminiRoot, { recursive: true, force: true });
  }
});

test("parseUnifiedDiff extracts line numbers and counts cleanly", () => {
  const sample = [
    "diff --git a/server.js b/server.js",
    "index 111..222 100644",
    "--- a/server.js",
    "+++ b/server.js",
    "@@ -10,3 +10,4 @@ function boot()",
    " const x = 1;",
    "-const y = 2;",
    "+const y = 3;",
    "+const z = 4;",
    " return x;",
  ].join("\n");

  const files = parseUnifiedDiff(sample);
  assert.equal(files.length, 1);
  assert.equal(files[0].name, "server.js");
  assert.equal(files[0].addCount, 2);
  assert.equal(files[0].delCount, 1);
  assert.equal(files[0].lines[0].kind, "hunk");
  assert.equal(files[0].lines[2].oldLn, 11);
  assert.equal(files[0].lines[3].newLn, 11);
});

test("listLocalListeners excludes server port", () => {
  const listeners = listLocalListeners(5003);
  assert.ok(Array.isArray(listeners));
  assert.ok(listeners.every((l) => l.port !== 5003));
});

test("parseSessionTranscriptUsage keeps uncached input_tokens non-zero and parseActiveContextBreakdown computes categories & top consumers", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-ctx-test-"));
  try {
    const sid = "ctx-sess-1";
    const logDir = path.join(root, "brain", sid, ".system_generated", "logs");
    fs.mkdirSync(logDir, { recursive: true });

    const bigFileOut = "const x = 1;\n".repeat(1200); // ~15600 chars -> ~3900 est tokens
    const rows = [
      {
        type: "USER_INPUT",
        content: "<USER_REQUEST>\nEarlier turn\n</USER_REQUEST>",
      },
      {
        type: "PLANNER_RESPONSE",
        model: "gemini-4-neon-xhigh",
        input_tokens: 15000,
        cache_read_tokens: 0,
        output_tokens: 500,
        content: "Old answer",
      },
      {
        type: "CHECKPOINT",
        input_tokens: 5000,
        cache_read_tokens: 200000,
        output_tokens: 4000,
        content: "Summary checkpoint content ".repeat(150),
      },
      {
        type: "USER_INPUT",
        content: "<USER_REQUEST>\nInspect app.js\n</USER_REQUEST>",
      },
      {
        type: "PLANNER_RESPONSE",
        model: "gemini-4-neon-xhigh",
        input_tokens: 20590,
        cache_read_tokens: 0,
        output_tokens: 250,
        tool_calls: [{ name: "read_file", args: { Path: JSON.stringify("/repo/app.js") } }],
        thinking: "Checking app structure",
        content: "",
      },
      {
        type: "GENERIC",
        content: bigFileOut,
      },
      {
        type: "PLANNER_RESPONSE",
        model: "gemini-4-neon-xhigh",
        input_tokens: 9000,
        cache_read_tokens: 28000,
        output_tokens: 600,
        content: "Looked at app.js",
      },
    ];
    const jsonl = rows.map((r) => JSON.stringify(r)).join("\n") + "\n";
    fs.writeFileSync(path.join(logDir, "transcript.jsonl"), jsonl);
    fs.writeFileSync(path.join(logDir, "transcript_full.jsonl"), jsonl);

    const usage = parseSessionTranscriptUsage(sid, { geminiRoot: root });
    assert.equal(usage.available, true);
    assert.equal(usage.checkpoints, 1);
    // input_tokens total = 15000 + 5000 + 20590 + 9000 = 49590 (NOT clamped to 0 by cache_read_tokens=228000)
    assert.equal(usage.uncachedInputTokens, 49590);
    assert.equal(usage.cacheReadTokens, 228000);
    assert.equal(usage.lastActiveTokens, 9000 + 28000 + 600);
    assert.ok(usage.estCostUsd > 0);

    const bd = parseActiveContextBreakdown(sid, {
      usedTokens: 37600,
      totalWindow: 1048576,
      cwd: "/repo",
      geminiRoot: root,
    });
    assert.equal(bd.used, 37600);
    assert.equal(bd.freeTokens, 1048576 - 37600);
    const sumBreakdown = bd.breakdown.reduce((acc, item) => acc + item.tokens, 0);
    assert.equal(sumBreakdown, 37600);
    assert.ok(bd.breakdown.some((b) => b.id === "tool_outputs" && b.tokens > 0));
    assert.ok(bd.breakdown.some((b) => b.id === "system" && b.tokens > 0));
    assert.ok(bd.topConsumers.some((c) => c.label.includes("read_file") && c.label.includes("app.js")));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("readCliSandboxDefault and getDefaultConfig align sandbox with agy CLI settings.json", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-sandbox-cfg-"));
  try {
    // Missing settings.json -> false (matches agy CLI default)
    assert.equal(readCliSandboxDefault({ geminiRoot: root }), false);
    assert.equal(getDefaultConfig({ geminiRoot: root }).sandbox, false);

    // Explicitly false / absent enableTerminalSandbox -> false
    fs.writeFileSync(path.join(root, "settings.json"), JSON.stringify({ toolPermission: "always-proceed" }));
    assert.equal(readCliSandboxDefault({ geminiRoot: root }), false);

    // Explicitly true -> true
    fs.writeFileSync(path.join(root, "settings.json"), JSON.stringify({ enableTerminalSandbox: true }));
    assert.equal(readCliSandboxDefault({ geminiRoot: root }), true);
    assert.equal(getDefaultConfig({ geminiRoot: root }).sandbox, true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("getEnvironmentInfo prefers fresh post-compaction transcript usage over stale session.usage and falls back to acpUsed when transcript is empty", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-env-ctx-"));
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-env-cwd-"));
  try {
    const sid = "env-compaction-sess";
    const logDir = path.join(root, "brain", sid, ".system_generated", "logs");
    fs.mkdirSync(logDir, { recursive: true });

    // No transcript yet -> falls back to session.usage.used
    const preEnv = await getEnvironmentInfo({
      sessionId: "no-disk-sess",
      cwd,
      acpStatus: { connected: true, name: "agy", version: "1.5.19" },
      session: { usage: { used: 42000, size: 1048576 } },
      cfg: { defaultCwd: cwd, sandbox: false },
      geminiRoot: root,
    });
    assert.equal(preEnv.context.used, 42000);
    assert.equal(preEnv.context.usedPct, 4);
    assert.deepEqual(
      preEnv.environment.find((r) => r[0] === "Sandbox"),
      ["Sandbox", "Disabled"],
    );

    const sandboxOnEnv = await getEnvironmentInfo({
      sessionId: "no-disk-sess",
      cwd,
      acpStatus: { connected: true, name: "agy", version: "1.5.19" },
      session: { usage: { used: 42000, size: 1048576 } },
      cfg: { defaultCwd: cwd, sandbox: true },
      geminiRoot: root,
    });
    assert.deepEqual(
      sandboxOnEnv.environment.find((r) => r[0] === "Sandbox"),
      ["Sandbox", "Enabled"],
    );

    // Post-compaction transcript shows 21297 while stale ACP session.usage still reports 548720
    const rows = [
      {
        type: "USER_INPUT",
        content: "<USER_REQUEST>\nCompact me\n</USER_REQUEST>",
      },
      {
        type: "PLANNER_RESPONSE",
        model: "gemini-pro-orchestrator-neon",
        input_tokens: 540000,
        cache_read_tokens: 0,
        output_tokens: 1000,
        content: "Checking...",
      },
      {
        type: "CHECKPOINT",
        input_tokens: 8774,
        cache_read_tokens: 539946,
        output_tokens: 5560,
        content: "Summary checkpoint",
      },
      {
        type: "PLANNER_RESPONSE",
        model: "gemini-pro-orchestrator-neon",
        input_tokens: 5948,
        cache_read_tokens: 15349,
        output_tokens: 872,
        content: "Continued on fresh context.",
      },
    ];
    const jsonl = rows.map((r) => JSON.stringify(r)).join("\n") + "\n";
    fs.writeFileSync(path.join(logDir, "transcript.jsonl"), jsonl);
    fs.writeFileSync(path.join(logDir, "transcript_full.jsonl"), jsonl);

    const env = await getEnvironmentInfo({
      sessionId: sid,
      cwd,
      acpStatus: { connected: true, name: "agy", version: "1.5.19" },
      session: { usage: { used: 548720, size: 1048576 } },
      cfg: { defaultCwd: cwd, sandbox: false },
      geminiRoot: root,
    });
    assert.equal(env.context.used, 5948 + 15349 + 872);
    assert.equal(env.context.usedPct, 2);
    assert.equal(env.context.freeTokens, 1048576 - (5948 + 15349 + 872));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test("getFileTree lists workspace files without ReferenceError and includes session artifacts when geminiRoot is provided", async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-tree-cwd-"));
  const geminiRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-tree-gem-"));
  try {
    const sid = "tree-test-sess";
    fs.writeFileSync(path.join(cwd, "hello.txt"), "hello world\n");
    const brainDir = path.join(geminiRoot, "brain", sid);
    fs.mkdirSync(brainDir, { recursive: true });
    fs.writeFileSync(path.join(brainDir, "plan.md"), "# Plan\n");

    const defTree = await getFileTree(cwd, sid, "");
    assert.equal(defTree.path, "");
    assert.ok(defTree.nodes.some((n) => n.name === "hello.txt" && n.type === "file"));

    const artTree = await getFileTree(cwd, sid, "", { geminiRoot });
    assert.equal(artTree.path, "");
    assert.equal(artTree.nodes[0]?.name, "artifacts");
    assert.equal(artTree.nodes[0]?.type, "folder");
    assert.ok(
      artTree.nodes[0]?.children?.some((c) => c.path === "artifacts/plan.md" && c.source === "artifacts"),
    );
    assert.ok(artTree.nodes.some((n) => n.name === "hello.txt" && n.type === "file"));

    const emptyWsTree = await getFileTree("", sid, "", { geminiRoot });
    assert.equal(emptyWsTree.noWorkspace, true);
    assert.equal(emptyWsTree.path, "");
    assert.equal(emptyWsTree.nodes.length, 1);
    assert.equal(emptyWsTree.nodes[0]?.name, "artifacts");
    const artFile = readWorkspaceFile("", sid, "artifacts/plan.md", "artifacts", { geminiRoot });
    assert.equal(artFile.content, "# Plan\n");

    const unassignedEnv = await getEnvironmentInfo({
      sessionId: sid,
      cwd: "",
      noWorkspace: true,
      projectLabel: "Unassigned",
      acpStatus: { connected: true, name: "agy", version: "1.5.19" },
      session: { usage: { used: 12000, size: 1048576 } },
      cfg: { defaultCwd: cwd, sandbox: false },
      geminiRoot,
    });
    assert.deepEqual(
      unassignedEnv.environment.find((r) => r[0] === "Project"),
      ["Project", "Unassigned"],
    );
    assert.deepEqual(
      unassignedEnv.environment.find((r) => r[0] === "Workspace"),
      ["Workspace", "None"],
    );
    assert.equal(unassignedEnv.environment.some((r) => r[0] === "Git branch"), false);
    assert.equal(unassignedEnv.context.used, 12000);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
    fs.rmSync(geminiRoot, { recursive: true, force: true });
  }
});

test("pickModelRates and parseSessionTranscriptUsage align with QuotaTracker per-model and date-aware rates", () => {
  const preDec = Date.parse("2026-11-28T20:00:00Z");
  const postDec = Date.parse("2026-12-01T00:00:00Z");
  const postJan = Date.parse("2027-01-01T00:00:00Z");

  assert.deepEqual(pickModelRates("gemini-4-neon-xhigh", preDec), { input: 3.0, cacheRead: 0.15, output: 15.0 });
  assert.deepEqual(pickModelRates("gemini-pro-orchestrator-neon", preDec), { input: 3.0, cacheRead: 0.15, output: 15.0 });
  assert.deepEqual(pickModelRates("gemini-4-hydrogen-xhigh", preDec), { input: 1.5, cacheRead: 0.075, output: 7.5 });
  assert.deepEqual(pickModelRates("gemini-flash-worker-agy", preDec), { input: 1.5, cacheRead: 0.075, output: 7.5 });
  assert.deepEqual(pickModelRates("gemini-4-carbon", preDec), { input: 2.0, cacheRead: 0.1, output: 10.0 });
  assert.deepEqual(pickModelRates("gemini-4-carbon", postDec), { input: 4.0, cacheRead: 0.2, output: 20.0 });
  assert.deepEqual(pickModelRates("gemini-3.8-flash", postDec), { input: 0.75, cacheRead: 0.075, output: 3.75 });
  assert.deepEqual(pickModelRates("gemini-3.8-flash", postJan), { input: 1.5, cacheRead: 0.15, output: 7.5 });
  assert.deepEqual(pickModelRates("claude-opus-5-5", preDec), { input: 4.0, cacheRead: 0.2, output: 20.0 });
  assert.deepEqual(pickModelRates("claude-sonnet-5-5", preDec), { input: 2.0, cacheRead: 0.1, output: 10.0 });
  assert.equal(pickModelRates("gpt-oss-120b-medium", preDec), null);

  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-pricing-test-"));
  try {
    const sid = "pricing-sess-1";
    const logDir = path.join(root, "brain", sid, ".system_generated", "logs");
    fs.mkdirSync(logDir, { recursive: true });
    const rows = [
      {
        step_index: 1,
        type: "PLANNER_RESPONSE",
        created_at: "2026-11-28T20:00:00Z",
        model: "gemini-4-neon-xhigh",
        input_tokens: 1_000_000,
        cache_read_tokens: 10_000_000,
        output_tokens: 100_000,
      },
      // Duplicate step_index should be deduplicated
      {
        step_index: 1,
        type: "PLANNER_RESPONSE",
        created_at: "2026-11-28T20:00:00Z",
        model: "gemini-4-neon-xhigh",
        input_tokens: 1_000_000,
        cache_read_tokens: 10_000_000,
        output_tokens: 100_000,
      },
      // Checkpoint inherits last model (gemini-4-neon-xhigh)
      {
        step_index: 2,
        type: "CHECKPOINT",
        created_at: "2026-11-28T20:01:00Z",
        input_tokens: 0,
        cache_read_tokens: 2_000_000,
        output_tokens: 20_000,
      },
      {
        step_index: 3,
        type: "PLANNER_RESPONSE",
        created_at: "2026-11-28T20:02:00Z",
        model: "gemini-flash-worker-agy",
        input_tokens: 1_000_000,
        cache_read_tokens: 10_000_000,
        output_tokens: 100_000,
      },
      {
        step_index: 4,
        type: "PLANNER_RESPONSE",
        created_at: "2026-11-30T23:00:00Z",
        model: "gemini-4-carbon",
        input_tokens: 1_000_000,
        cache_read_tokens: 10_000_000,
        output_tokens: 100_000,
      },
      {
        step_index: 5,
        type: "PLANNER_RESPONSE",
        created_at: "2026-12-01T01:00:00Z",
        model: "gemini-4-carbon",
        input_tokens: 1_000_000,
        cache_read_tokens: 10_000_000,
        output_tokens: 100_000,
      },
    ];
    fs.writeFileSync(
      path.join(logDir, "transcript.jsonl"),
      rows.map((r) => JSON.stringify(r)).join("\n") + "\n",
    );
    const usage = parseSessionTranscriptUsage(sid, { geminiRoot: root });
    assert.equal(usage.calls, 5);
    assert.equal(usage.checkpoints, 1);
    assert.equal(usage.estCostUsd, 21.6);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
