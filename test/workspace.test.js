import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import {
  createWorkspaceFolder,
  discoverRuleFiles,
  discoverSkillCommands,
  getEnvironmentInfo,
  getFileTree,
  listSubdirectories,
  listWorkspaces,
  parseActiveContextBreakdown,
  parseSessionTranscriptUsage,
  parseSkillFrontmatter,
  parseUnifiedDiff,
  pickModelRates,
  readWorkspaceFile,
  readWorkspaceImageRaw,
  resolveContained,
} from "../lib/workspace.js";
import { AuthStore, COOKIE_NAME } from "../lib/auth.js";
import {
  SHARED_SETTINGS_KEYS,
  getDefaultConfig,
  loadConfig,
  readCliSandboxDefault,
  readCliSettingsSnapshot,
  saveConfig,
  syncCliSettingsFile,
} from "../lib/config.js";
import { createAppServer } from "../server.js";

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

    // Normal read succeeds (not external)
    const good = readWorkspaceFile(root, "", "ok.js", "workspace");
    assert.equal(good.kind, "code");
    assert.equal(good.external, false);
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
    assert.equal(uriRes.external, false);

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
    assert.equal(artRes.external, false);

    // file:/// pointing outside both cwd and brainDir opens cleanly tagged as external
    const extRes = readWorkspaceFile(
      root,
      "sess-abc",
      `file://${path.join(outsideDir, "secret.txt")}`,
      "workspace",
      { geminiRoot },
    );
    assert.equal(extRes.source, "external");
    assert.equal(extRes.external, true);
    assert.equal(extRes.content, "top-secret");

    // External absolute file also opens when chat has no workspace folder (cwd === "")
    const extNoCwd = readWorkspaceFile("", "sess-abc", path.join(outsideDir, "secret.txt"), "workspace", { geminiRoot });
    assert.equal(extNoCwd.source, "external");
    assert.equal(extNoCwd.external, true);
    assert.equal(extNoCwd.content, "top-secret");

    // Symlink and relative path pointing outside workspace open as external in readWorkspaceFile
    const extSymlink = readWorkspaceFile(root, "", "escape.txt", "workspace");
    assert.equal(extSymlink.source, "external");
    assert.equal(extSymlink.external, true);
    assert.equal(extSymlink.content, "top-secret");

    const relOutside = path.relative(root, path.join(outsideDir, "secret.txt"));
    const extRel = readWorkspaceFile(root, "", relOutside, "workspace");
    assert.equal(extRel.source, "external");
    assert.equal(extRel.external, true);
    assert.equal(extRel.content, "top-secret");

    // Binary detection
    const bin = readWorkspaceFile(root, "", "bin.dat", "workspace");
    assert.equal(bin.binary, true);

    // resolveContained itself still strictly rejects traversal and symlink escapes (403)
    assert.throws(
      () => resolveContained(root, "../../etc/passwd"),
      (err) => err.statusCode === 403,
    );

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

test("createWorkspaceFolder validates names, enforces home/.gemini boundaries, supports git init, and rejects duplicates", async () => {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-home-"));
  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-outside-parent-"));
  try {
    // 1. Default ~/Projects is auto-created if absent
    const createdDefault = await createWorkspaceFolder({ name: "alpha-app" }, { homeDir });
    assert.equal(createdDefault.name, "alpha-app");
    assert.equal(createdDefault.label, "~/Projects/alpha-app");
    assert.equal(createdDefault.gitInitialized, false);
    assert.equal(fs.statSync(createdDefault.path).isDirectory(), true);

    // 2. Custom subdirectory inside homeDir with git init
    const customParent = path.join(homeDir, "work");
    fs.mkdirSync(customParent, { recursive: true });
    const createdGit = await createWorkspaceFolder(
      { parentDir: "~/work", name: "beta-repo", initGit: true },
      { homeDir },
    );
    assert.equal(createdGit.label, "~/work/beta-repo");
    assert.equal(createdGit.gitInitialized, true);
    assert.equal(createdGit.gitError, null);
    assert.equal(fs.statSync(path.join(createdGit.path, ".git")).isDirectory(), true);

    // listWorkspaces honors homeDir + extraPaths and skips ephemeral /tmp session CWDs outside homeDir
    const ephemeralTmp = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-ephemeral-sess-"));
    try {
      const listed = listWorkspaces(
        {},
        [{ cwd: ephemeralTmp }, { cwd: createdDefault.path }],
        { homeDir, extraPaths: [createdGit.path] },
      );
      assert.deepEqual(
        listed.map((w) => w.label),
        ["~/Projects/alpha-app", "~/work/beta-repo"],
      );
    } finally {
      fs.rmSync(ephemeralTmp, { recursive: true, force: true });
    }

    // 3. Reject duplicates (409)
    await assert.rejects(
      () => createWorkspaceFolder({ name: "alpha-app" }, { homeDir }),
      (err) => err.statusCode === 409,
    );

    // 4. Reject invalid names (400)
    for (const badName of ["", "   ", ".", "..", "a/b", "a\\b", "bad\nname"]) {
      await assert.rejects(
        () => createWorkspaceFolder({ name: badName }, { homeDir }),
        (err) => err.statusCode === 400,
      );
    }

    // 5. Reject missing custom parent (404)
    await assert.rejects(
      () => createWorkspaceFolder({ parentDir: "~/does-not-exist", name: "x" }, { homeDir }),
      (err) => err.statusCode === 404,
    );

    // 6. Reject parent outside homeDir and symlink escape (403)
    await assert.rejects(
      () => createWorkspaceFolder({ parentDir: outsideDir, name: "escape" }, { homeDir }),
      (err) => err.statusCode === 403,
    );
    const linkParent = path.join(homeDir, "escape-link");
    fs.symlinkSync(outsideDir, linkParent);
    await assert.rejects(
      () => createWorkspaceFolder({ parentDir: linkParent, name: "escape2" }, { homeDir }),
      (err) => err.statusCode === 403,
    );

    // 7. Reject creating ~/.gemini or inside ~/.gemini (403)
    await assert.rejects(
      () => createWorkspaceFolder({ parentDir: "~", name: ".gemini" }, { homeDir }),
      (err) => err.statusCode === 403,
    );
    fs.mkdirSync(path.join(homeDir, ".gemini", "config"), { recursive: true });
    await assert.rejects(
      () => createWorkspaceFolder({ parentDir: "~/.gemini", name: "hack" }, { homeDir }),
      (err) => err.statusCode === 403,
    );
    await assert.rejects(
      () => createWorkspaceFolder({ parentDir: "~/.gemini/config", name: "hack" }, { homeDir }),
      (err) => err.statusCode === 403,
    );
  } finally {
    fs.rmSync(homeDir, { recursive: true, force: true });
    fs.rmSync(outsideDir, { recursive: true, force: true });
  }
});

test("POST /api/workspaces and GET /api/workspaces create folders, update workspace list, and enforce auth/Origin", async () => {
  const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-ws-srv-cfg-"));
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-ws-srv-home-"));
  const geminiRoot = path.join(homeDir, ".gemini", "antigravity-cli");
  const projectsDir = path.join(homeDir, ".gemini", "config", "projects");
  fs.mkdirSync(geminiRoot, { recursive: true });
  fs.mkdirSync(projectsDir, { recursive: true });
  fs.mkdirSync(path.join(homeDir, "sandbox"), { recursive: true });

  let app = null;
  try {
    const auth = new AuthStore({ configDir: cfgDir, envPassword: "secret" });
    const { token } = auth.createSession({ ip: "127.0.0.1", userAgent: "node-test" });

    const fakeAcp = new EventEmitter();
    fakeAcp.getStatus = () => ({ connected: true, version: "1.5.19", name: "Mock ACP" });
    fakeAcp.listSessions = async () => [];
    fakeAcp.getLoadedSession = () => null;
    fakeAcp.shutdown = async () => {};

    const fakeWatcher = new EventEmitter();
    fakeWatcher.subscribe = () => {};
    fakeWatcher.unsubscribe = () => {};
    fakeWatcher.closeAll = () => {};

    app = createAppServer({
      host: "127.0.0.1",
      port: 0,
      configDir: cfgDir,
      homeDir,
      geminiRoot,
      projectsDir,
      auth,
      acpBridge: fakeAcp,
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

    // Unauthenticated rejected
    const unauthRes = await fetch(`${base}/api/workspaces`);
    assert.equal(unauthRes.status, 401);

    // Create folder under custom parent inside homeDir
    const createRes = await fetch(`${base}/api/workspaces`, {
      method: "POST",
      headers,
      body: JSON.stringify({ parentDir: "~/sandbox", name: "new-proj", initGit: false }),
    });
    assert.equal(createRes.status, 201);
    const createdJson = await createRes.json();
    assert.equal(createdJson.ok, true);
    assert.equal(createdJson.workspace.label, "~/sandbox/new-proj");
    assert.ok(createdJson.workspaces.some((w) => w.label === "~/sandbox/new-proj"));
    assert.equal(fs.statSync(path.join(homeDir, "sandbox", "new-proj")).isDirectory(), true);

    // GET /api/workspaces retains newly created folder outside ~/Projects
    const listRes = await fetch(`${base}/api/workspaces`, { headers });
    assert.equal(listRes.status, 200);
    const listJson = await listRes.json();
    assert.equal(listJson.defaultParentDir, "~/Projects");
    assert.ok(listJson.workspaces.some((w) => w.label === "~/sandbox/new-proj"));

    // Duplicate -> 409
    const dupRes = await fetch(`${base}/api/workspaces`, {
      method: "POST",
      headers,
      body: JSON.stringify({ parentDir: "~/sandbox", name: "new-proj" }),
    });
    assert.equal(dupRes.status, 409);

    // ~/.gemini -> 403
    const gemRes = await fetch(`${base}/api/workspaces`, {
      method: "POST",
      headers,
      body: JSON.stringify({ parentDir: "~/.gemini", name: "bad" }),
    });
    assert.equal(gemRes.status, 403);

    // Disallowed Origin -> 403
    const originRes = await fetch(`${base}/api/workspaces`, {
      method: "POST",
      headers: { ...headers, Origin: "https://evil.example" },
      body: JSON.stringify({ parentDir: "~/sandbox", name: "csrf" }),
    });
    assert.equal(originRes.status, 403);
  } finally {
    await app?.shutdown();
    fs.rmSync(cfgDir, { recursive: true, force: true });
    fs.rmSync(homeDir, { recursive: true, force: true });
  }
});

test("parseSkillFrontmatter parses single-line, quoted, folded, and literal scalars cleanly", () => {
  const simple = parseSkillFrontmatter("---\nname: \"my-skill\"\ndescription: 'Single quoted ''desc''.'\n---\nBody");
  assert.deepEqual(simple, { name: "my-skill", desc: "Single quoted 'desc'." });

  const folded = parseSkillFrontmatter(
    "---\r\nname: fallen-review\r\ndescription: >-\r\n  First line\r\n  second line.\r\n---\r\n",
  );
  assert.deepEqual(folded, { name: "fallen-review", desc: "First line second line." });

  const literal = parseSkillFrontmatter(
    "---\ndescription: |\n  Alpha\n\n  Beta\n---\n",
    "fallback-dir",
  );
  assert.deepEqual(literal, { name: "fallback-dir", desc: "Alpha Beta" });

  assert.equal(parseSkillFrontmatter("---\nname: invalid name with spaces\n---\n"), null);
});

test("discoverSkillCommands, /api/bootstrap, and /api/workspace/environment discover global, plugin, and workspace skills by precedence", async () => {
  const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-skill-cfg-"));
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-skill-home-"));
  const geminiRoot = path.join(homeDir, ".gemini", "antigravity-cli");
  const projectsDir = path.join(homeDir, ".gemini", "config", "projects");
  const repoRoot = path.join(homeDir, "Projects", "sample-repo");
  const subDir = path.join(repoRoot, "packages", "sub");

  let app = null;
  try {
    fs.mkdirSync(geminiRoot, { recursive: true });
    fs.mkdirSync(projectsDir, { recursive: true });
    fs.mkdirSync(path.join(repoRoot, ".git"), { recursive: true });
    fs.mkdirSync(subDir, { recursive: true });

    // Global skill: fallen-review
    const globalFallenDir = path.join(homeDir, ".gemini", "config", "skills", "fallen-review");
    fs.mkdirSync(globalFallenDir, { recursive: true });
    fs.writeFileSync(
      path.join(globalFallenDir, "SKILL.md"),
      "---\nname: fallen-review\ndescription: >-\n  Global Fallen audit.\n---\n# Fallen\n",
    );

    // Plugin skill: plug-audit
    const plugSkillDir = path.join(homeDir, ".gemini", "config", "plugins", "demo-plugin", "skills", "plug-audit");
    fs.mkdirSync(plugSkillDir, { recursive: true });
    fs.writeFileSync(
      path.join(plugSkillDir, "SKILL.md"),
      "---\nname: plug-audit\ndescription: Plugin helper check.\n---\n",
    );

    // Workspace skill at repo root + override for fallen-review
    const wsLocalDir = path.join(repoRoot, ".agents", "skills", "local-audit");
    const wsOverrideDir = path.join(repoRoot, ".agents", "skills", "fallen-review");
    fs.mkdirSync(wsLocalDir, { recursive: true });
    fs.mkdirSync(wsOverrideDir, { recursive: true });
    fs.writeFileSync(
      path.join(wsLocalDir, "SKILL.md"),
      "---\nname: local-audit\ndescription: Workspace audit skill.\n---\n",
    );
    fs.writeFileSync(
      path.join(wsOverrideDir, "SKILL.md"),
      "---\nname: fallen-review\ndescription: Workspace overridden Fallen audit.\n---\n",
    );

    const globalOnly = discoverSkillCommands({ cwd: "", homeDir, geminiRoot });
    assert.deepEqual(globalOnly, [
      { name: "/fallen-review", desc: "Global Fallen audit.", scope: "global" },
      { name: "/plug-audit", desc: "Plugin helper check.", scope: "plugin" },
    ]);

    const withWs = discoverSkillCommands({ cwd: subDir, homeDir, geminiRoot });
    assert.deepEqual(withWs, [
      { name: "/fallen-review", desc: "Workspace overridden Fallen audit.", scope: "workspace" },
      { name: "/local-audit", desc: "Workspace audit skill.", scope: "workspace" },
      { name: "/plug-audit", desc: "Plugin helper check.", scope: "plugin" },
    ]);

    const auth = new AuthStore({ configDir: cfgDir, envPassword: "secret" });
    const { token } = auth.createSession({ ip: "127.0.0.1", userAgent: "node-test" });
    const fakeAcp = new EventEmitter();
    fakeAcp.getStatus = () => ({ connected: true, version: "1.5.20", name: "Mock ACP" });
    fakeAcp.listSessions = async () => [];
    fakeAcp.getLoadedSession = () => null;
    fakeAcp.shutdown = async () => {};

    app = createAppServer({
      host: "127.0.0.1",
      port: 0,
      configDir: cfgDir,
      homeDir,
      geminiRoot,
      projectsDir,
      auth,
      acpBridge: fakeAcp,
      transcriptWatcher: { subscribe() {}, unsubscribe() {}, closeAll() {}, on() {} },
      swarmWatcher: { subscribe() {}, unsubscribe() {}, closeAll() {}, on() {} },
      terminalManager: { shutdownAll() {} },
    });
    await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
    const { port } = app.server.address();
    const base = `http://127.0.0.1:${port}`;
    const headers = { Cookie: `${COOKIE_NAME}=${token}` };

    const bootRes = await fetch(`${base}/api/bootstrap`, { headers });
    assert.equal(bootRes.status, 200);
    const boot = await bootRes.json();
    assert.deepEqual(boot.skillCommands, globalOnly);

    const envRes = await fetch(
      `${base}/api/workspace/environment?cwd=${encodeURIComponent(subDir)}&provider=agy`,
      { headers },
    );
    assert.equal(envRes.status, 200);
    const env = await envRes.json();
    assert.deepEqual(env.skillCommands, withWs);
    assert.ok(env.loaded.some((x) => x.label === "local-audit" && x.kind === "Workspace skill"));
  } finally {
    await app?.shutdown();
    fs.rmSync(cfgDir, { recursive: true, force: true });
    fs.rmSync(homeDir, { recursive: true, force: true });
  }
});

test("getFileTree, readWorkspaceFile, readWorkspaceImageRaw, and GET /api/workspace/raw serve images with strict containment filtering", async () => {
  const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-img-cfg-"));
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-img-cwd-"));
  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-img-out-"));
  const geminiRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-img-gem-"));
  const projectsDir = path.join(geminiRoot, "config", "projects");
  let app = null;

  try {
    const sid = "img-sess-1";
    const pngBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]);
    const artPngBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);
    const svgText = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>\n';

    fs.mkdirSync(path.join(cwd, "docs"), { recursive: true });
    fs.writeFileSync(path.join(cwd, "docs", "pic.png"), pngBytes);
    fs.writeFileSync(path.join(cwd, "icon.svg"), svgText);
    fs.writeFileSync(path.join(cwd, "secret.txt"), "plain text");
    fs.writeFileSync(path.join(outsideDir, "secret.png"), pngBytes);
    fs.symlinkSync(path.join(outsideDir, "secret.png"), path.join(cwd, "leak.png"));

    const brainDir = path.join(geminiRoot, "brain", sid);
    const sysGenDir = path.join(brainDir, ".system_generated");
    fs.mkdirSync(sysGenDir, { recursive: true });
    fs.writeFileSync(path.join(brainDir, "diagram.png"), artPngBytes);
    fs.writeFileSync(path.join(brainDir, "diagram.png.metadata.json"), "{}");
    fs.writeFileSync(path.join(sysGenDir, "hidden.png"), pngBytes);
    fs.mkdirSync(projectsDir, { recursive: true });

    const tree = await getFileTree(cwd, sid, "", { geminiRoot });
    const artFolder = tree.nodes.find((n) => n.path === "artifacts");
    assert.ok(artFolder);
    assert.ok(artFolder.children.some((c) => c.path === "artifacts/diagram.png" && c.kind === "image"));
    assert.equal(artFolder.children.some((c) => c.name.endsWith(".metadata.json")), false);
    assert.ok(tree.nodes.some((n) => n.path === "icon.svg" && n.kind === "image"));

    const pngMeta = readWorkspaceFile(cwd, sid, "docs/pic.png", "workspace", { geminiRoot });
    assert.equal(pngMeta.kind, "image");
    assert.equal(pngMeta.mimeType, "image/png");
    assert.equal(pngMeta.binary, true);

    const svgMeta = readWorkspaceFile(cwd, sid, "icon.svg", "workspace", { geminiRoot });
    assert.equal(svgMeta.kind, "image");
    assert.equal(svgMeta.mimeType, "image/svg+xml");
    assert.equal(svgMeta.binary, false);
    assert.equal(svgMeta.content, svgText);

    assert.throws(
      () => readWorkspaceImageRaw(cwd, sid, "secret.txt", "workspace", { geminiRoot }),
      (e) => e.statusCode === 415,
    );
    assert.throws(
      () => readWorkspaceImageRaw(cwd, sid, "leak.png", "workspace", { geminiRoot }),
      (e) => e.statusCode === 403,
    );
    assert.throws(
      () => readWorkspaceImageRaw(cwd, sid, ".system_generated/hidden.png", "artifacts", { geminiRoot }),
      (e) => e.statusCode === 403,
    );

    const auth = new AuthStore({ configDir: cfgDir, envPassword: "secret" });
    const { token } = auth.createSession({ ip: "127.0.0.1", userAgent: "node-test" });
    const fakeAcp = new EventEmitter();
    fakeAcp.getStatus = () => ({ connected: true, version: "1.5.20", name: "Mock ACP" });
    fakeAcp.listSessions = async () => [];
    fakeAcp.getLoadedSession = () => null;
    fakeAcp.shutdown = async () => {};

    app = createAppServer({
      host: "127.0.0.1",
      port: 0,
      configDir: cfgDir,
      homeDir: os.homedir(),
      geminiRoot,
      projectsDir,
      auth,
      acpBridge: fakeAcp,
      transcriptWatcher: { subscribe() {}, unsubscribe() {}, closeAll() {}, on() {} },
      swarmWatcher: { subscribe() {}, unsubscribe() {}, closeAll() {}, on() {} },
      terminalManager: { shutdownAll() {} },
    });
    await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
    const { port } = app.server.address();
    const base = `http://127.0.0.1:${port}`;
    const headers = { Cookie: `${COOKIE_NAME}=${token}` };

    // Unauthenticated request blocked
    const unauth = await fetch(`${base}/api/workspace/raw?cwd=${encodeURIComponent(cwd)}&path=docs/pic.png`);
    assert.equal(unauth.status, 401);

    // Workspace image (relative & repo-root-relative)
    const wsRes = await fetch(
      `${base}/api/workspace/raw?cwd=${encodeURIComponent(cwd)}&sessionId=${sid}&path=docs/pic.png&source=workspace`,
      { headers },
    );
    assert.equal(wsRes.status, 200);
    assert.equal(wsRes.headers.get("content-type"), "image/png");
    assert.equal(wsRes.headers.get("x-content-type-options"), "nosniff");
    assert.deepEqual(Buffer.from(await wsRes.arrayBuffer()), pngBytes);

    const repoRootRes = await fetch(
      `${base}/api/workspace/raw?cwd=${encodeURIComponent(cwd)}&sessionId=${sid}&path=${encodeURIComponent("/docs/pic.png")}&source=workspace`,
      { headers },
    );
    assert.equal(repoRootRes.status, 200);
    assert.deepEqual(Buffer.from(await repoRootRes.arrayBuffer()), pngBytes);

    // Artifact image (artifacts/ relative & absolute path)
    const artRes = await fetch(
      `${base}/api/workspace/raw?cwd=${encodeURIComponent(cwd)}&sessionId=${sid}&path=${encodeURIComponent("artifacts/diagram.png")}&source=artifacts`,
      { headers },
    );
    assert.equal(artRes.status, 200);
    assert.deepEqual(Buffer.from(await artRes.arrayBuffer()), artPngBytes);

    const absArtRes = await fetch(
      `${base}/api/workspace/raw?cwd=${encodeURIComponent(cwd)}&sessionId=${sid}&path=${encodeURIComponent(path.join(brainDir, "diagram.png"))}&source=workspace`,
      { headers },
    );
    assert.equal(absArtRes.status, 200);
    assert.deepEqual(Buffer.from(await absArtRes.arrayBuffer()), artPngBytes);

    // SVG carries strict sandboxed CSP
    const svgRes = await fetch(
      `${base}/api/workspace/raw?cwd=${encodeURIComponent(cwd)}&sessionId=${sid}&path=icon.svg&source=workspace`,
      { headers },
    );
    assert.equal(svgRes.status, 200);
    assert.equal(svgRes.headers.get("content-type"), "image/svg+xml");
    assert.equal(svgRes.headers.get("content-security-policy"), "default-src 'none'; sandbox");

    // Non-image, traversal, symlink, and /etc/passwd rejected
    const badExt = await fetch(
      `${base}/api/workspace/raw?cwd=${encodeURIComponent(cwd)}&sessionId=${sid}&path=secret.txt`,
      { headers },
    );
    assert.equal(badExt.status, 415);

    for (const badPath of ["leak.png", "../outside.png", "/etc/passwd"]) {
      const escRes = await fetch(
        `${base}/api/workspace/raw?cwd=${encodeURIComponent(cwd)}&sessionId=${sid}&path=${encodeURIComponent(badPath)}`,
        { headers },
      );
      assert.equal(escRes.status, 403);
    }

    // Explicit source=external allows inspecting an external image while keeping extension checks (415)
    const extImgRes = await fetch(
      `${base}/api/workspace/raw?cwd=${encodeURIComponent(cwd)}&sessionId=${sid}&path=${encodeURIComponent(path.join(outsideDir, "secret.png"))}&source=external`,
      { headers },
    );
    assert.equal(extImgRes.status, 200);
    assert.equal(extImgRes.headers.get("content-type"), "image/png");
    assert.equal(extImgRes.headers.get("x-content-type-options"), "nosniff");
    assert.deepEqual(Buffer.from(await extImgRes.arrayBuffer()), pngBytes);

    const extNonImgRes = await fetch(
      `${base}/api/workspace/raw?cwd=${encodeURIComponent(cwd)}&sessionId=${sid}&path=${encodeURIComponent(path.join(cwd, "secret.txt"))}&source=external`,
      { headers },
    );
    assert.equal(extNonImgRes.status, 415);
  } finally {
    await app?.shutdown();
    fs.rmSync(cfgDir, { recursive: true, force: true });
    fs.rmSync(cwd, { recursive: true, force: true });
    fs.rmSync(outsideDir, { recursive: true, force: true });
    fs.rmSync(geminiRoot, { recursive: true, force: true });
  }
});

test("discoverRuleFiles and getEnvironmentInfo surface Global and Workspace rules read-only and include Forked from", async () => {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-rules-home-"));
  const dotGemini = path.join(homeDir, ".gemini");
  const geminiRoot = path.join(dotGemini, "antigravity-cli");
  const repoRoot = path.join(homeDir, "Projects", "demo");
  const subDir = path.join(repoRoot, "packages", "web");
  try {
    fs.mkdirSync(path.join(dotGemini, "config"), { recursive: true });
    fs.mkdirSync(geminiRoot, { recursive: true });
    fs.mkdirSync(path.join(repoRoot, ".git"), { recursive: true });
    fs.mkdirSync(path.join(subDir, ".agents", "rules"), { recursive: true });

    fs.writeFileSync(path.join(dotGemini, "config", "GEMINI.md"), "# Global Config Rules\n");
    fs.writeFileSync(path.join(dotGemini, "GEMINI.md"), "# Legacy Global Rules\n");
    fs.writeFileSync(path.join(repoRoot, "GEMINI.md"), "# Repo Root Rules\n");
    fs.writeFileSync(path.join(subDir, "AGENTS.md"), "# Subpackage Agents Rules\n");
    fs.writeFileSync(path.join(subDir, ".agents", "rules", "style.md"), "# Style Rule\n");

    const agyRules = discoverRuleFiles({ cwd: subDir, homeDir, geminiRoot, isAgy: true });
    const globalCfgRule = agyRules.find((r) => r.label === "~/.gemini/config/GEMINI.md" && r.kind === "Global rules");
    assert.ok(globalCfgRule);
    assert.equal(globalCfgRule.source, "external");
    assert.ok(globalCfgRule.filePath);
    const openedGlobal = readWorkspaceFile(subDir, "fork-env-sess", globalCfgRule.filePath, globalCfgRule.source, { geminiRoot });
    assert.equal(openedGlobal.external, true);
    assert.match(openedGlobal.content, /Global Config Rules/);
    assert.ok(agyRules.some((r) => r.label === "~/.gemini/GEMINI.md" && r.kind === "Global rules" && r.source === "external"));
    assert.ok(
      agyRules.some(
        (r) =>
          r.label === "AGENTS.md" &&
          r.kind === "Workspace rules" &&
          r.filePath === "AGENTS.md" &&
          r.source === "workspace",
      ),
    );
    assert.ok(
      agyRules.some(
        (r) =>
          r.label === ".agents/rules/style.md" &&
          r.kind === "Workspace rules" &&
          r.filePath === ".agents/rules/style.md",
      ),
    );
    assert.ok(agyRules.some((r) => r.label === "~/Projects/demo/GEMINI.md" && r.kind === "Workspace rules"));

    // Non-agy (OpenCode) discovers workspace AGENTS.md without Antigravity GEMINI.md rules
    const ocRules = discoverRuleFiles({ cwd: subDir, homeDir, geminiRoot, isAgy: false });
    assert.deepEqual(
      ocRules.map((r) => r.label),
      ["AGENTS.md"],
    );

    const env = await getEnvironmentInfo({
      sessionId: "fork-env-sess",
      cwd: subDir,
      acpStatus: { connected: true, name: "agy", version: "1.5.20" },
      cfg: { defaultCwd: subDir, sandbox: false },
      geminiRoot,
      homeDir,
      forkInfo: { parentTitle: "Parent Discussion", forkMode: "context_seeded" },
    });
    assert.deepEqual(
      env.environment.find((r) => r[0] === "Forked from"),
      ["Forked from", "Parent Discussion (context seeded)"],
    );
    assert.ok(env.loaded.some((r) => r.kind === "Global rules" && r.label === "~/.gemini/config/GEMINI.md"));
    assert.ok(env.loaded.some((r) => r.kind === "Workspace rules" && r.label === "AGENTS.md"));
  } finally {
    fs.rmSync(homeDir, { recursive: true, force: true });
  }
});

test("POST /api/sessions/:id/fork supports OpenCode native fork and Antigravity context-seeded fork", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-fork-http-"));
  const cfgDir = path.join(tmp, "cfg");
  const geminiRoot = path.join(tmp, "gemini");
  const projectsDir = path.join(tmp, "projects");
  const cwd = path.join(tmp, "repo");
  fs.mkdirSync(cfgDir, { recursive: true });
  fs.mkdirSync(geminiRoot, { recursive: true });
  fs.mkdirSync(projectsDir, { recursive: true });
  fs.mkdirSync(cwd, { recursive: true });
  fs.writeFileSync(path.join(cwd, "AGENTS.md"), "# Repo Rules\n");

  let app = null;
  try {
    const auth = new AuthStore({ configDir: cfgDir, envPassword: "secret" });
    const { token } = auth.createSession({ ip: "127.0.0.1", userAgent: "node-test" });

    const agySessions = new Map();
    const sentToAgy = [];
    agySessions.set("agy_parent", {
      sessionId: "agy_parent",
      provider: "agy",
      cwd,
      title: "Agy Parent",
      busy: false,
      modelState: { kind: "single", model: "gemini-4-neon", effort: "high", userMode: "default" },
      configOptions: [{ id: "model", category: "model", currentValue: "gemini-4-neon", options: [] }],
      messages: [
        { id: "m-1", role: "user", text: "Summarize auth module" },
        { id: "m-2", role: "assistant", blocks: [{ type: "prose", markdown: "Auth uses scrypt + HMAC." }] },
      ],
    });
    agySessions.set("agy_empty", {
      sessionId: "agy_empty",
      provider: "agy",
      cwd,
      title: "Empty Agy",
      busy: false,
      configOptions: [],
      messages: [],
    });
    agySessions.set("agy_busy", {
      sessionId: "agy_busy",
      provider: "agy",
      cwd,
      title: "Busy Agy",
      busy: true,
      configOptions: [],
      messages: [{ id: "m-b", role: "user", text: "Working..." }],
    });

    let agyCreatedSeq = 0;
    const mockAgyBridge = Object.assign(new EventEmitter(), {
      agentCapabilities: { sessionCapabilities: { list: {}, resume: {}, load: {} } },
      isEnabled: () => true,
      getStatus: () => ({ connected: true, enabled: true, version: "1.5.20", name: "Mock Agy", canDelete: false, canFork: false }),
      listSessions: async () =>
        [...agySessions.values()].map((s) => ({
          sessionId: s.sessionId,
          provider: "agy",
          cwd: s.cwd,
          title: s.title,
          updatedAt: "2026-11-30T10:00:00Z",
        })),
      getLoadedSession: (sid) => agySessions.get(sid) || null,
      getSessionPage: (sid) => {
        const s = agySessions.get(sid);
        return s ? { ...s, totalMessages: s.messages.length, startIndex: 0, endIndex: s.messages.length } : null;
      },
      setSessionLocalTitle: (sid, t) => {
        const s = agySessions.get(sid);
        if (s) s.title = t;
        return Boolean(s);
      },
      createSession: async (opts) => {
        const sid = `agy_seed_${++agyCreatedSeq}`;
        const rec = {
          sessionId: sid,
          provider: "agy",
          cwd: opts.cwd || cwd,
          title: "New conversation",
          busy: false,
          modelState: opts.modelState || null,
          configOptions: [{ id: "model", category: "model", currentValue: "gemini-4-neon", options: [] }],
          messages: [],
        };
        agySessions.set(sid, rec);
        return { ...rec, totalMessages: 0, startIndex: 0, endIndex: 0 };
      },
      sendPrompt: async (sid, opts) => {
        sentToAgy.push({ sid, ...opts });
        return { ok: true, sessionId: sid };
      },
      chatModelStore: { resolve: () => null },
      applyLiveTurnDurations: (_sid, msgs) => msgs,
      shutdown: async () => {},
    });

    const ocSessions = new Map();
    const deletedOc = [];
    ocSessions.set("ses_oc_parent", {
      sessionId: "ses_oc_parent",
      provider: "opencode",
      cwd,
      title: "OC Parent",
      busy: false,
      canDelete: true,
      canFork: true,
      configOptions: [{ id: "model", category: "model", currentValue: "openrouter/x-ai/grok-4", options: [] }],
      messages: [
        { id: "oc-1", role: "user", text: "Check route" },
        { id: "oc-2", role: "assistant", blocks: [{ type: "prose", markdown: "Checked." }] },
      ],
    });

    const mockOcBridge = Object.assign(new EventEmitter(), {
      agentCapabilities: { loadSession: true, sessionCapabilities: { list: {}, resume: {}, delete: {}, fork: {} } },
      isEnabled: () => true,
      getStatus: () => ({ connected: true, enabled: true, version: "2.4.2", name: "OpenCode", canDelete: true, canFork: true }),
      listSessions: async () =>
        [...ocSessions.values()].map((s) => ({
          sessionId: s.sessionId,
          provider: "opencode",
          cwd: s.cwd,
          title: s.title,
          canDelete: true,
          canFork: true,
          updatedAt: "2026-11-30T10:05:00Z",
        })),
      getLoadedSession: (sid) => ocSessions.get(sid) || null,
      getSessionPage: (sid) => {
        const s = ocSessions.get(sid);
        return s ? { ...s, totalMessages: s.messages.length, startIndex: 0, endIndex: s.messages.length } : null;
      },
      setSessionLocalTitle: (sid, t) => {
        const s = ocSessions.get(sid);
        if (s) s.title = t;
        return Boolean(s);
      },
      forkSession: async ({ sessionId, cwd: forkCwd }) => {
        const src = ocSessions.get(sessionId);
        const newId = "ses_oc_fork_1";
        const cloned = {
          sessionId: newId,
          provider: "opencode",
          cwd: forkCwd || src.cwd,
          title: `${src.title} (fork)`,
          busy: false,
          canDelete: true,
          canFork: true,
          configOptions: src.configOptions,
          messages: src.messages.map((m) => ({ ...m })),
        };
        ocSessions.set(newId, cloned);
        return { ...cloned, forkMode: "native", forkedFromSessionId: sessionId, totalMessages: 2 };
      },
      deleteSession: async (sid) => {
        deletedOc.push(sid);
        ocSessions.delete(sid);
        return { ok: true, sessionId: sid, provider: "opencode" };
      },
      shutdown: async () => {},
    });

    app = createAppServer({
      host: "127.0.0.1",
      port: 0,
      configDir: cfgDir,
      homeDir: tmp,
      geminiRoot,
      projectsDir,
      auth,
      acpBridge: mockAgyBridge,
      opencodeBridge: mockOcBridge,
      enableOpenCodeInTest: true,
      transcriptWatcher: { subscribe() {}, unsubscribe() {}, closeAll() {}, on() {} },
      swarmWatcher: { subscribe() {}, unsubscribe() {}, closeAll() {}, on() {} },
      terminalManager: { shutdownAll() {} },
    });
    await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
    const { port } = app.server.address();
    const base = `http://127.0.0.1:${port}`;
    const headers = {
      Cookie: `${COOKIE_NAME}=${token}`,
      Origin: base,
      Host: `127.0.0.1:${port}`,
      "Content-Type": "application/json",
    };

    // 1. OpenCode native fork
    const ocForkRes = await fetch(`${base}/api/sessions/ses_oc_parent/fork`, {
      method: "POST",
      headers,
      body: JSON.stringify({ provider: "opencode", cwd }),
    });
    assert.equal(ocForkRes.status, 201);
    const ocFork = await ocForkRes.json();
    assert.equal(ocFork.sessionId, "ses_oc_fork_1");
    assert.equal(ocFork.forkMode, "native");
    assert.equal(ocFork.title, "OC Parent (fork)");
    assert.equal(ocFork.messages.length, 2);
    assert.equal(ocFork.forkedFrom?.sessionId, "ses_oc_parent");

    // Deleting forked OpenCode session succeeds & cleans up fork metadata
    const ocDelRes = await fetch(`${base}/api/sessions/ses_oc_fork_1?provider=opencode`, {
      method: "DELETE",
      headers,
    });
    assert.equal(ocDelRes.status, 200);
    assert.deepEqual(deletedOc, ["ses_oc_fork_1"]);

    // 2. Empty & busy conversation rejection
    const emptyForkRes = await fetch(`${base}/api/sessions/agy_empty/fork`, {
      method: "POST",
      headers,
      body: JSON.stringify({ provider: "agy", cwd }),
    });
    assert.equal(emptyForkRes.status, 400);

    const busyForkRes = await fetch(`${base}/api/sessions/agy_busy/fork`, {
      method: "POST",
      headers,
      body: JSON.stringify({ provider: "agy", cwd }),
    });
    assert.equal(busyForkRes.status, 409);

    // 3. Antigravity synthetic context-seeded fork
    const agyForkRes = await fetch(`${base}/api/sessions/agy_parent/fork`, {
      method: "POST",
      headers,
      body: JSON.stringify({ provider: "agy", cwd }),
    });
    assert.equal(agyForkRes.status, 201);
    const agyFork = await agyForkRes.json();
    assert.equal(agyFork.sessionId, "agy_seed_1");
    assert.equal(agyFork.forkMode, "context_seeded");
    assert.equal(agyFork.title, "Agy Parent (fork)");
    assert.deepEqual(agyFork.modelState, agySessions.get("agy_parent").modelState);
    assert.equal(agyFork.messages.length, 3);
    assert.equal(agyFork.messages[0].id, "fork:m-1");
    assert.equal(agyFork.messages[2].role, "fork_banner");

    // Reloading history preserves snapshot + fork_banner
    const histRes = await fetch(`${base}/api/sessions/agy_seed_1/history`, { headers });
    assert.equal(histRes.status, 200);
    const hist = await histRes.json();
    assert.equal(hist.messages.length, 3);
    assert.equal(hist.messages[2].role, "fork_banner");

    // Environment shows Forked from + workspace AGENTS.md rule
    const envRes = await fetch(
      `${base}/api/workspace/environment?sessionId=agy_seed_1&cwd=${encodeURIComponent(cwd)}`,
      { headers },
    );
    assert.equal(envRes.status, 200);
    const env = await envRes.json();
    assert.deepEqual(
      env.environment.find((r) => r[0] === "Forked from"),
      ["Forked from", "Agy Parent (context seeded)"],
    );
    assert.ok(env.loaded.some((r) => r.label === "AGENTS.md" && r.kind === "Workspace rules"));

    // First prompt injects <agyremote_handoff> envelope; second prompt does not
    const p1 = await fetch(`${base}/api/sessions/agy_seed_1/prompt`, {
      method: "POST",
      headers,
      body: JSON.stringify({ text: "Try alternative approach", provider: "agy" }),
    });
    assert.equal(p1.status, 202);
    assert.equal(sentToAgy.length, 1);
    assert.match(sentToAgy[0].handoffEnvelope || "", /<agyremote_handoff/);
    assert.match(sentToAgy[0].handoffEnvelope || "", /# Conversation Fork Context/);

    const p2 = await fetch(`${base}/api/sessions/agy_seed_1/prompt`, {
      method: "POST",
      headers,
      body: JSON.stringify({ text: "Next follow-up", provider: "agy" }),
    });
    assert.equal(p2.status, 202);
    assert.equal(sentToAgy.length, 2);
    assert.equal(sentToAgy[1].handoffEnvelope, undefined);
  } finally {
    await app?.shutdown();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("Forks and legacy fork records inherit parent project metadata even when SQLite workspace_uris leak nested agyremote CWD", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-fork-proj-"));
  const cfgDir = path.join(tmp, "cfg");
  const geminiRoot = path.join(tmp, "gemini");
  const projectsDir = path.join(tmp, "projects");
  const wsRoot = path.join(tmp, "Projects");
  const dirAgy = path.join(wsRoot, "agyremote");
  fs.mkdirSync(cfgDir, { recursive: true });
  fs.mkdirSync(geminiRoot, { recursive: true });
  fs.mkdirSync(projectsDir, { recursive: true });
  fs.mkdirSync(dirAgy, { recursive: true });

  fs.writeFileSync(
    path.join(projectsDir, "proj-ksf.json"),
    JSON.stringify({
      id: "proj-ksf",
      name: "ksf",
      projectResources: { resources: [{ folderUri: pathToFileURL(wsRoot).href }] },
    }),
  );
  fs.writeFileSync(
    path.join(projectsDir, "proj-agy.json"),
    JSON.stringify({
      id: "proj-agy",
      name: "agyremote",
      projectResources: { resources: [{ folderUri: pathToFileURL(dirAgy).href }] },
    }),
  );
  fs.writeFileSync(
    path.join(projectsDir, "proj-gen.json"),
    JSON.stringify({
      id: "proj-gen",
      name: "general",
      projectResources: {},
    }),
  );
  fs.writeFileSync(
    path.join(projectsDir, "default-cli-project.json"),
    JSON.stringify({
      id: "default-cli-project",
      name: "CLI Project",
      projectResources: {},
    }),
  );

  // Pre-seed legacy fork record in threads.json without persisted projectId/projectKey
  fs.writeFileSync(
    path.join(cfgDir, "threads.json"),
    JSON.stringify(
      {
        version: 1,
        threads: {},
        forks: {
          ksf_legacy_fork: {
            sessionId: "ksf_legacy_fork",
            provider: "agy",
            parentSessionId: "ksf_parent",
            parentTitle: "ksfgfn main",
            parentProvider: "agy",
            cwd: wsRoot,
            mode: "balanced",
            forkMode: "context_seeded",
            estTokens: 120,
            seedConsumed: true,
          },
        },
      },
      null,
      2,
    ),
  );

  const dbPath = path.join(geminiRoot, "conversation_summaries.db");
  const db = new DatabaseSync(dbPath);
  const insertSummary = (cid, title, workspaceUris, projectId) => {
    db.prepare(
      "INSERT INTO conversation_summaries (conversation_id, title, parent_conversation_id, agent_name, workspace_uris, project_id) VALUES (?, ?, '', '', ?, ?)",
    ).run(cid, title, workspaceUris, projectId);
  };
  try {
    db.exec(`
      PRAGMA journal_mode=WAL;
      CREATE TABLE conversation_summaries (
        conversation_id TEXT PRIMARY KEY,
        title TEXT NOT NULL DEFAULT '',
        parent_conversation_id TEXT NOT NULL DEFAULT '',
        agent_name TEXT NOT NULL DEFAULT '',
        workspace_uris TEXT NOT NULL DEFAULT '',
        project_id TEXT NOT NULL DEFAULT ''
      );
      CREATE TABLE conversations_fts (
        conversation_id TEXT NOT NULL,
        project TEXT NOT NULL DEFAULT ''
      );
    `);
    insertSummary("ksf_parent", "ksfgfn main", pathToFileURL(wsRoot).href, "proj-ksf");
    insertSummary(
      "ksf_legacy_fork",
      "ksfgfn main (fork)",
      JSON.stringify([pathToFileURL(wsRoot).href, pathToFileURL(dirAgy).href]),
      "default-cli-project",
    );
    insertSummary("gen_parent", "General scratch", "", "proj-gen");
    insertSummary("unassigned_parent", "Unassigned scratch", "", "outside-of-project");

    let app = null;
    try {
      const auth = new AuthStore({ configDir: cfgDir, envPassword: "secret" });
      const { token } = auth.createSession({ ip: "127.0.0.1", userAgent: "node-test" });

      const agySessions = new Map([
        [
          "ksf_parent",
          {
            sessionId: "ksf_parent",
            provider: "agy",
            cwd: wsRoot,
            title: "ksfgfn main",
            busy: false,
            configOptions: [],
            messages: [
              { id: "m-1", role: "user", text: "Check ksf server" },
              { id: "m-2", role: "assistant", blocks: [{ type: "prose", markdown: "Checked ksf." }] },
            ],
          },
        ],
        [
          "ksf_legacy_fork",
          {
            sessionId: "ksf_legacy_fork",
            provider: "agy",
            cwd: wsRoot,
            title: "ksfgfn main (fork)",
            busy: false,
            configOptions: [],
            messages: [
              { id: "m-1", role: "user", text: "Follow up in ksf" },
              { id: "m-2", role: "assistant", blocks: [{ type: "prose", markdown: "Updated ksf." }] },
            ],
          },
        ],
        [
          "gen_parent",
          {
            sessionId: "gen_parent",
            provider: "agy",
            cwd: "",
            title: "General scratch",
            busy: false,
            configOptions: [],
            messages: [
              { id: "m-1", role: "user", text: "General question" },
              { id: "m-2", role: "assistant", blocks: [{ type: "prose", markdown: "General answer." }] },
            ],
          },
        ],
        [
          "unassigned_parent",
          {
            sessionId: "unassigned_parent",
            provider: "agy",
            cwd: "",
            title: "Unassigned scratch",
            busy: false,
            configOptions: [],
            messages: [
              { id: "m-1", role: "user", text: "Unassigned question" },
              { id: "m-2", role: "assistant", blocks: [{ type: "prose", markdown: "Unassigned answer." }] },
            ],
          },
        ],
      ]);

      let seedSeq = 0;
      const mockAgyBridge = Object.assign(new EventEmitter(), {
        agentCapabilities: { sessionCapabilities: { list: {}, resume: {}, load: {} } },
        isEnabled: () => true,
        getStatus: () => ({ connected: true, enabled: true, version: "1.5.20", name: "Mock Agy", canDelete: false, canFork: false }),
        listSessions: async () =>
          [...agySessions.values()].map((s) => ({
            sessionId: s.sessionId,
            provider: "agy",
            cwd: s.cwd,
            title: s.title,
            updatedAt: "2026-11-30T11:00:00Z",
          })),
        getLoadedSession: (sid) => agySessions.get(sid) || null,
        getSessionPage: (sid) => {
          const s = agySessions.get(sid);
          return s ? { ...s, totalMessages: s.messages.length, startIndex: 0, endIndex: s.messages.length } : null;
        },
        setSessionLocalTitle: (sid, t) => {
          const s = agySessions.get(sid);
          if (s) s.title = t;
          return Boolean(s);
        },
        createSession: async (opts) => {
          const sid = `agy_seed_${++seedSeq}`;
          const spawnedCwd = opts.cwd || dirAgy;
          const uris = opts.cwd
            ? [pathToFileURL(opts.cwd).href, pathToFileURL(dirAgy).href]
            : [pathToFileURL(dirAgy).href];
          insertSummary(sid, "New conversation", JSON.stringify(uris), "default-cli-project");
          const rec = {
            sessionId: sid,
            provider: "agy",
            cwd: spawnedCwd,
            title: "New conversation",
            busy: false,
            configOptions: [],
            messages: [],
          };
          agySessions.set(sid, rec);
          return { ...rec, totalMessages: 0, startIndex: 0, endIndex: 0 };
        },
        chatModelStore: { resolve: () => null },
        applyLiveTurnDurations: (_sid, msgs) => msgs,
        shutdown: async () => {},
      });

      app = createAppServer({
        host: "127.0.0.1",
        port: 0,
        configDir: cfgDir,
        homeDir: tmp,
        geminiRoot,
        projectsDir,
        auth,
        acpBridge: mockAgyBridge,
        transcriptWatcher: { subscribe() {}, unsubscribe() {}, closeAll() {}, on() {} },
        swarmWatcher: { subscribe() {}, unsubscribe() {}, closeAll() {}, on() {} },
        terminalManager: { shutdownAll() {} },
      });
      await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
      const { port } = app.server.address();
      const base = `http://127.0.0.1:${port}`;
      const headers = {
        Cookie: `${COOKIE_NAME}=${token}`,
        Origin: base,
        Host: `127.0.0.1:${port}`,
        "Content-Type": "application/json",
      };

      // 1. Fork ksf_parent: DB gets default-cli-project + [wsRoot, dirAgy], yet fork stays in ksf
      const ksfForkRes = await fetch(`${base}/api/sessions/ksf_parent/fork`, {
        method: "POST",
        headers,
        body: JSON.stringify({ provider: "agy", cwd: wsRoot }),
      });
      assert.equal(ksfForkRes.status, 201);
      const ksfFork = await ksfForkRes.json();
      assert.equal(ksfFork.sessionId, "agy_seed_1");
      assert.equal(ksfFork.projectId, "proj-ksf");
      assert.equal(ksfFork.projectName, "ksf");
      assert.equal(ksfFork.projectKey, "proj-ksf");
      assert.equal(ksfFork.cwd, wsRoot);

      // 2. Fork-of-a-fork (agy_seed_1 -> agy_seed_2) after a turn in agy_seed_1 also preserves ksf
      agySessions.get("agy_seed_1").messages.push(
        { id: "m-3", role: "user", text: "Branch prompt in fork 1" },
        { id: "m-4", role: "assistant", blocks: [{ type: "prose", markdown: "Fork 1 response." }] },
      );
      const ksfFork2Res = await fetch(`${base}/api/sessions/agy_seed_1/fork`, {
        method: "POST",
        headers,
        body: JSON.stringify({ provider: "agy" }),
      });
      assert.equal(ksfFork2Res.status, 201);
      const ksfFork2 = await ksfFork2Res.json();
      assert.equal(ksfFork2.sessionId, "agy_seed_2");
      assert.equal(ksfFork2.projectId, "proj-ksf");
      assert.equal(ksfFork2.projectName, "ksf");
      assert.equal(ksfFork2.cwd, wsRoot);

      // 3. Folderless (general) and Unassigned forks keep cwd="" without leaking dirAgy
      const genForkRes = await fetch(`${base}/api/sessions/gen_parent/fork`, {
        method: "POST",
        headers,
        body: JSON.stringify({ provider: "agy", cwd: "" }),
      });
      assert.equal(genForkRes.status, 201);
      const genFork = await genForkRes.json();
      assert.equal(genFork.projectId, "proj-gen");
      assert.equal(genFork.projectName, "general");
      assert.equal(genFork.cwd, "");

      const unForkRes = await fetch(`${base}/api/sessions/unassigned_parent/fork`, {
        method: "POST",
        headers,
        body: JSON.stringify({ provider: "agy", cwd: "" }),
      });
      assert.equal(unForkRes.status, 201);
      const unFork = await unForkRes.json();
      assert.equal(unFork.projectId, "");
      assert.equal(unFork.projectKey, "__unassigned__");
      assert.equal(unFork.cwd, "");

      // 4. GET /api/sessions resolves legacy fork, new fork, fork-of-fork, general fork, and unassigned fork accurately
      const listRes = await fetch(`${base}/api/sessions`, { headers });
      assert.equal(listRes.status, 200);
      const { sessions: listed } = await listRes.json();
      const byId = new Map(listed.map((s) => [s.sessionId, s]));
      for (const ksfSid of ["ksf_legacy_fork", "agy_seed_1", "agy_seed_2"]) {
        assert.equal(byId.get(ksfSid).projectId, "proj-ksf", `${ksfSid} should belong to ksf`);
        assert.equal(byId.get(ksfSid).projectName, "ksf");
        assert.equal(byId.get(ksfSid).cwd, wsRoot);
      }
      assert.equal(byId.get(genFork.sessionId).projectName, "general");
      assert.equal(byId.get(genFork.sessionId).cwd, "");
      assert.equal(byId.get(unFork.sessionId).projectKey, "__unassigned__");
      assert.equal(byId.get(unFork.sessionId).cwd, "");

      // 5. GET /api/sessions/:id/history and /api/workspace/environment agree for both new & legacy forks
      for (const sid of ["ksf_legacy_fork", "agy_seed_1"]) {
        const histRes = await fetch(`${base}/api/sessions/${sid}/history`, { headers });
        assert.equal(histRes.status, 200);
        const hist = await histRes.json();
        assert.equal(hist.projectId, "proj-ksf");
        assert.equal(hist.projectName, "ksf");
        assert.equal(hist.cwd, wsRoot);

        const envRes = await fetch(`${base}/api/workspace/environment?sessionId=${sid}`, { headers });
        assert.equal(envRes.status, 200);
        const env = await envRes.json();
        assert.deepEqual(
          env.environment.find((r) => r[0] === "Project"),
          ["Project", "ksf"],
        );
        assert.deepEqual(
          env.environment.find((r) => r[0] === "Workspace"),
          ["Workspace", wsRoot],
        );
      }

      const genEnvRes = await fetch(`${base}/api/workspace/environment?sessionId=${genFork.sessionId}`, { headers });
      assert.equal(genEnvRes.status, 200);
      const genEnv = await genEnvRes.json();
      assert.deepEqual(
        genEnv.environment.find((r) => r[0] === "Project"),
        ["Project", "general"],
      );
      assert.deepEqual(
        genEnv.environment.find((r) => r[0] === "Workspace"),
        ["Workspace", "None"],
      );
    } finally {
      await app?.shutdown();
    }
  } finally {
    db.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("readCliSettingsSnapshot and syncCliSettingsFile surgically merge sparse settings and refuse malformed JSON", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-cli-settings-sync-"));
  try {
    const settingsPath = path.join(root, "settings.json");

    // 1. Missing settings.json -> clean defaults
    const snapMissing = readCliSettingsSnapshot({ geminiRoot: root });
    assert.deepEqual(snapMissing, {
      exists: false,
      parseError: null,
      toolPermission: "request-review",
      allowNonWorkspaceAccess: false,
      artifactReviewPolicy: "asks-for-review",
      enableTerminalSandbox: false,
      useG1Credits: false,
    });

    // 2. Opt-out / empty cliToolPermission is a strict no-op (never creates file)
    const noopRes = syncCliSettingsFile({ cliToolPermission: "", nonWorkspaceFiles: "allow" }, { geminiRoot: root });
    assert.equal(noopRes.ok, true);
    assert.equal(noopRes.skipped, true);
    assert.equal(noopRes.changed, false);
    assert.equal(fs.existsSync(settingsPath), false);

    // 3. Seed user settings with unrelated keys & always-proceed artifactReviewPolicy, and merge toolPermission + allowNonWorkspaceAccess
    const initial = {
      artifactReviewPolicy: "always-proceed",
      colorScheme: "colorblind-friendly dark",
      orchestrator: { planner: "Gemini 4 Neon (XHigh)", executor: "Gemini 4 Hydrogen (XHigh)" },
      trustedWorkspaces: ["/home/u/Projects/agyremote"],
      unknownFutureKey: { keep: true },
    };
    fs.writeFileSync(settingsPath, JSON.stringify(initial, null, 2) + "\n", "utf8");

    const apply1 = syncCliSettingsFile(
      { cliToolPermission: "always-proceed", nonWorkspaceFiles: "allow" },
      { geminiRoot: root },
    );
    assert.equal(apply1.ok, true);
    assert.equal(apply1.changed, true);
    assert.equal(apply1.skipped, false);
    assert.equal(apply1.artifactReviewPolicy, "asks-for-review");
    const after1 = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
    assert.equal(after1.toolPermission, "always-proceed");
    assert.equal(after1.allowNonWorkspaceAccess, true);
    assert.equal(Object.hasOwn(after1, "artifactReviewPolicy"), false);
    assert.equal(after1.colorScheme, "colorblind-friendly dark");
    assert.deepEqual(after1.orchestrator, initial.orchestrator);
    assert.deepEqual(after1.trustedWorkspaces, initial.trustedWorkspaces);
    assert.deepEqual(after1.unknownFutureKey, initial.unknownFutureKey);

    // Repeating with identical effective values must report changed: false
    const applyRepeat = syncCliSettingsFile(
      { cliToolPermission: "always-proceed", nonWorkspaceFiles: "allow" },
      { geminiRoot: root },
    );
    assert.equal(applyRepeat.ok, true);
    assert.equal(applyRepeat.changed, false);

    const snapLoaded = readCliSettingsSnapshot({ geminiRoot: root });
    assert.equal(snapLoaded.exists, true);
    assert.equal(snapLoaded.parseError, null);
    assert.equal(snapLoaded.toolPermission, "always-proceed");
    assert.equal(snapLoaded.allowNonWorkspaceAccess, true);
    assert.equal(snapLoaded.artifactReviewPolicy, "asks-for-review");

    // 4. Setting CLI system defaults (request-review + ask) removes keys sparsely while preserving others
    const resetSparse = syncCliSettingsFile(
      { cliToolPermission: "request-review", nonWorkspaceFiles: "ask" },
      { geminiRoot: root },
    );
    assert.equal(resetSparse.ok, true);
    assert.equal(resetSparse.changed, true);
    const afterReset = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
    assert.equal(Object.hasOwn(afterReset, "toolPermission"), false);
    assert.equal(Object.hasOwn(afterReset, "allowNonWorkspaceAccess"), false);
    assert.equal(afterReset.colorScheme, "colorblind-friendly dark");

    // 4b. Sparse useG1Credits sync: null skips, true writes, false deletes while preserving unrelated keys
    const g1True = syncCliSettingsFile(
      { cliToolPermission: "always-proceed", nonWorkspaceFiles: "allow", useG1Credits: true },
      { geminiRoot: root },
    );
    assert.equal(g1True.ok, true);
    assert.equal(g1True.useG1Credits, true);
    const afterG1True = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
    assert.equal(afterG1True.useG1Credits, true);
    assert.equal(afterG1True.colorScheme, "colorblind-friendly dark");
    assert.equal(readCliSettingsSnapshot({ geminiRoot: root }).useG1Credits, true);

    const g1False = syncCliSettingsFile(
      { cliToolPermission: "always-proceed", nonWorkspaceFiles: "allow", useG1Credits: false },
      { geminiRoot: root },
    );
    assert.equal(g1False.ok, true);
    assert.equal(g1False.useG1Credits, false);
    const afterG1False = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
    assert.equal(Object.hasOwn(afterG1False, "useG1Credits"), false);
    assert.equal(readCliSettingsSnapshot({ geminiRoot: root }).useG1Credits, false);

    // 4c. disableTelemetry & useG1Credits config persistence + SHARED_SETTINGS_KEYS propagation
    assert.equal(SHARED_SETTINGS_KEYS.includes("disableTelemetry"), true);
    const prevCfgDir = process.env.AGYREMOTE_CONFIG_DIR;
    process.env.AGYREMOTE_CONFIG_DIR = root;
    try {
      const initCfg = loadConfig();
      assert.equal(initCfg.disableTelemetry, false);
      assert.equal(initCfg.useG1Credits, null);
      const savedCfg = saveConfig({ disableTelemetry: true, useG1Credits: true });
      assert.equal(savedCfg.disableTelemetry, true);
      assert.equal(savedCfg.useG1Credits, true);
      const cfgReload = loadConfig();
      assert.equal(cfgReload.disableTelemetry, true);
      assert.equal(cfgReload.useG1Credits, true);
    } finally {
      if (prevCfgDir === undefined) delete process.env.AGYREMOTE_CONFIG_DIR;
      else process.env.AGYREMOTE_CONFIG_DIR = prevCfgDir;
    }

    // 5. Malformed JSON is never overwritten
    fs.writeFileSync(settingsPath, "{ broken json", "utf8");
    const snapBad = readCliSettingsSnapshot({ geminiRoot: root });
    assert.equal(snapBad.exists, true);
    assert.ok(snapBad.parseError);
    const badSync = syncCliSettingsFile(
      { cliToolPermission: "always-proceed", nonWorkspaceFiles: "allow" },
      { geminiRoot: root },
    );
    assert.equal(badSync.ok, false);
    assert.equal(badSync.changed, false);
    assert.ok(badSync.error);
    assert.equal(fs.readFileSync(settingsPath, "utf8"), "{ broken json");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("listWorkspaces stops auto-scanning ~/Projects and honors registeredPaths/hiddenPaths; listSubdirectories enforces boundaries", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-ws-list-"));
  const homeDir = path.join(tmp, "home");
  const outsideDir = path.join(tmp, "outside");
  try {
    const untrackedInProjects = path.join(homeDir, "Projects", "untracked-folder");
    const registeredRepo = path.join(homeDir, "code", "my-repo");
    const hiddenRepo = path.join(homeDir, "code", "hidden-repo");
    const dotDir = path.join(homeDir, ".hidden-dir");
    const geminiDir = path.join(homeDir, ".gemini", "antigravity-cli");
    fs.mkdirSync(untrackedInProjects, { recursive: true });
    fs.mkdirSync(path.join(registeredRepo, ".git"), { recursive: true });
    fs.mkdirSync(hiddenRepo, { recursive: true });
    fs.mkdirSync(dotDir, { recursive: true });
    fs.mkdirSync(geminiDir, { recursive: true });
    fs.mkdirSync(outsideDir, { recursive: true });

    // listWorkspaces does NOT auto-include ~/Projects/untracked-folder; excludes hiddenPaths from sessions
    const listed = listWorkspaces(
      {},
      [{ cwd: hiddenRepo }],
      { homeDir, registeredPaths: [registeredRepo], hiddenPaths: [hiddenRepo] },
    );
    assert.deepEqual(
      listed.map((w) => w.label),
      ["~/code/my-repo"],
    );

    // listSubdirectories returns non-hidden child dirs, flags hasGit, and blocks ~/.gemini or outside homeDir
    const homeList = listSubdirectories("", { homeDir });
    assert.equal(homeList.displayPath, "~");
    assert.equal(homeList.parentPath, null);
    assert.deepEqual(
      homeList.dirs.map((d) => d.name),
      ["code", "Projects"],
    );
    const codeList = listSubdirectories("~/code", { homeDir });
    assert.equal(codeList.parentDisplayPath, "~");
    assert.equal(codeList.dirs.find((d) => d.name === "my-repo")?.hasGit, true);
    assert.equal(codeList.dirs.find((d) => d.name === "hidden-repo")?.hasGit, false);

    assert.throws(() => listSubdirectories("~/.gemini", { homeDir }), (err) => err.statusCode === 403);
    assert.throws(() => listSubdirectories(outsideDir, { homeDir }), (err) => err.statusCode === 403);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("readWorkspaceFile resolves file:// URIs containing #, ?, literal %20, #L ranges, and #heading anchors", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-ws-special-"));
  const ws = path.join(tmp, "repo");
  const outside = path.join(tmp, "outside");
  try {
    fs.mkdirSync(path.join(ws, "c#"), { recursive: true });
    fs.mkdirSync(path.join(ws, "q?1"), { recursive: true });
    fs.mkdirSync(path.join(ws, "dir%20lit"), { recursive: true });
    fs.mkdirSync(outside, { recursive: true });

    fs.writeFileSync(path.join(ws, "c#", "SKILL.md"), "# CSharp\nLine2\nLine3\n", "utf8");
    fs.writeFileSync(path.join(ws, "q?1", "SKILL.md"), "Query dir content\n", "utf8");
    fs.writeFileSync(path.join(ws, "dir%20lit", "SKILL.md"), "Literal percent content\n", "utf8");
    fs.writeFileSync(path.join(ws, "README.md"), "# Overview\nDocs\n", "utf8");
    fs.writeFileSync(path.join(outside, "secret.txt"), "top-secret\n", "utf8");

    const rawHash = readWorkspaceFile(ws, "s1", `file://${ws}/c#/SKILL.md`, "workspace", {
      allowExternal: false,
    });
    assert.equal(rawHash.path, "c#/SKILL.md");
    assert.match(rawHash.content, /^# CSharp/);

    const rawHashLines = readWorkspaceFile(ws, "s1", `file://${ws}/c#/SKILL.md#L1-L2`, "workspace", {
      allowExternal: false,
    });
    assert.equal(rawHashLines.path, "c#/SKILL.md");

    const encHash = readWorkspaceFile(ws, "s1", `file://${ws}/c%23/SKILL.md`, "workspace", {
      allowExternal: false,
    });
    assert.equal(encHash.path, "c#/SKILL.md");

    const rawQuery = readWorkspaceFile(ws, "s1", `file://${ws}/q?1/SKILL.md`, "workspace", {
      allowExternal: false,
    });
    assert.equal(rawQuery.path, "q?1/SKILL.md");

    const encQuery = readWorkspaceFile(ws, "s1", `file://${ws}/q%3F1/SKILL.md`, "workspace", {
      allowExternal: false,
    });
    assert.equal(encQuery.path, "q?1/SKILL.md");

    const litPct = readWorkspaceFile(ws, "s1", `file://${ws}/dir%20lit/SKILL.md`, "workspace", {
      allowExternal: false,
    });
    assert.equal(litPct.path, "dir%20lit/SKILL.md");
    assert.equal(litPct.content, "Literal percent content\n");

    const encPct = readWorkspaceFile(ws, "s1", `file://${ws}/dir%2520lit/SKILL.md`, "workspace", {
      allowExternal: false,
    });
    assert.equal(encPct.path, "dir%20lit/SKILL.md");

    const headingFallback = readWorkspaceFile(ws, "s1", "README.md#overview", "workspace", {
      allowExternal: false,
    });
    assert.equal(headingFallback.path, "README.md");

    assert.throws(
      () => readWorkspaceFile(ws, "s1", `file://${ws}/c#/../../outside/secret.txt`, "workspace", { allowExternal: false }),
      (err) => err.statusCode === 403,
    );
    assert.throws(
      () => readWorkspaceFile(ws, "s1", `file://${outside}/secret.txt`, "workspace", { allowExternal: false }),
      (err) => err.statusCode === 403,
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
