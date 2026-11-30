import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  createWorkspaceFolder,
  discoverSkillCommands,
  getEnvironmentInfo,
  getFileTree,
  listWorkspaces,
  parseActiveContextBreakdown,
  parseSessionTranscriptUsage,
  parseSkillFrontmatter,
  parseUnifiedDiff,
  pickModelRates,
  readWorkspaceFile,
  resolveContained,
} from "../lib/workspace.js";
import { AuthStore, COOKIE_NAME } from "../lib/auth.js";
import { getDefaultConfig, readCliSandboxDefault } from "../lib/config.js";
import { listLocalListeners } from "../lib/browser_proxy.js";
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

    // listWorkspaces honors homeDir + extraPaths
    const listed = listWorkspaces({}, [], { homeDir, extraPaths: [createdGit.path] });
    assert.deepEqual(
      listed.map((w) => w.label),
      ["~/Projects/alpha-app", "~/work/beta-repo"],
    );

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
