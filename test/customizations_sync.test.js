import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  GEMINI_BACKUP_FILENAME,
  GlobalCustomizationsWatcher,
  SYNC_MANIFEST_FILENAME,
  applyGlobalCustomizationsBundle,
  collectGlobalCustomizationsSnapshot,
  isValidCustomizationRelPath,
  readSpokeCustomizationStatus,
  rewriteMarkdownConfigPaths,
} from "../lib/customizations_sync.js";

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test("isValidCustomizationRelPath allows GEMINI.md, rules/*.md, skills/** and blocks traversal/config files", () => {
  assert.equal(isValidCustomizationRelPath("GEMINI.md"), true);
  assert.equal(isValidCustomizationRelPath("rules/engineering.md"), true);
  assert.equal(isValidCustomizationRelPath("skills/fallen-review/SKILL.md"), true);
  assert.equal(isValidCustomizationRelPath("skills/fallen-review/scripts/audit_repo.py"), true);

  assert.equal(isValidCustomizationRelPath("config.json"), false);
  assert.equal(isValidCustomizationRelPath("mcp_config.json"), false);
  assert.equal(isValidCustomizationRelPath("skills.json"), false);
  assert.equal(isValidCustomizationRelPath("plugins/demo/skills/x/SKILL.md"), false);
  assert.equal(isValidCustomizationRelPath("rules/nested/sub.md"), false);
  assert.equal(isValidCustomizationRelPath("rules/not-markdown.txt"), false);
  assert.equal(isValidCustomizationRelPath("skills/.hidden/SKILL.md"), false);
  assert.equal(isValidCustomizationRelPath("skills/fallen-review/../secrets.txt"), false);
  assert.equal(isValidCustomizationRelPath("skills\\fallen-review\\SKILL.md"), false);
  assert.equal(isValidCustomizationRelPath("/etc/passwd"), false);
  assert.equal(isValidCustomizationRelPath("C:foo"), false);
});

test("rewriteMarkdownConfigPaths rewrites Linux URIs and paths to macOS and Windows targets in one pass", () => {
  const md = [
    "Follow [subagent-check](file:///home/ryankim/.gemini/config/skills/subagent-check/SKILL.md).",
    "Inspect /home/ryankim/.gemini/config/rules/extra.md and `/home/ryankim/.gemini/config`.",
    "Do not touch /home/ryankim/.gemini/config_other or ~/relative.",
  ].join("\n");

  const macOut = rewriteMarkdownConfigPaths(md, {
    sourceConfigDir: "/home/ryankim/.gemini/config",
    sourceConfigUri: "file:///home/ryankim/.gemini/config",
    targetConfigDir: "/Users/ryan/.gemini/config",
    targetConfigUri: "file:///Users/ryan/.gemini/config",
  });
  assert.match(macOut, /file:\/\/\/Users\/ryan\/\.gemini\/config\/skills\/subagent-check\/SKILL\.md/);
  assert.match(macOut, /\/Users\/ryan\/\.gemini\/config\/rules\/extra\.md/);
  assert.match(macOut, /`\/Users\/ryan\/\.gemini\/config`/);
  assert.match(macOut, /\/home\/ryankim\/\.gemini\/config_other/);

  const winOut = rewriteMarkdownConfigPaths(md, {
    sourceConfigDir: "/home/ryankim/.gemini/config",
    sourceConfigUri: "file:///home/ryankim/.gemini/config",
    targetConfigDir: "C:\\Users\\ryan\\.gemini\\config",
    targetConfigUri: "file:///C:/Users/ryan/.gemini/config",
  });
  assert.match(winOut, /file:\/\/\/C:\/Users\/ryan\/\.gemini\/config\/skills\/subagent-check\/SKILL\.md/);
  assert.match(winOut, /C:\\Users\\ryan\\\.gemini\\config\\rules\\extra\.md/);
  assert.match(winOut, /`C:\\Users\\ryan\\\.gemini\\config`/);

  const sameOut = rewriteMarkdownConfigPaths(md, {
    sourceConfigDir: "/home/ryankim/.gemini/config",
    targetConfigDir: "/home/ryankim/.gemini/config",
  });
  assert.equal(sameOut, md);
});

test("collectGlobalCustomizationsSnapshot collects portable files, excludes private config/symlinks, and enforces caps", () => {
  const root = makeTempDir("agy-cust-snap-");
  try {
    const homeDir = path.join(root, "home");
    const cfgRoot = path.join(homeDir, ".gemini", "config");
    fs.mkdirSync(path.join(cfgRoot, "rules"), { recursive: true });
    fs.mkdirSync(path.join(cfgRoot, "skills", "subagent-check"), { recursive: true });
    fs.mkdirSync(path.join(cfgRoot, "skills", "fallen-review", "scripts"), { recursive: true });
    fs.mkdirSync(path.join(cfgRoot, "skills", "fallen-review", "__pycache__"), { recursive: true });
    fs.mkdirSync(path.join(cfgRoot, "plugins", "demo", "skills", "p1"), { recursive: true });
    fs.mkdirSync(path.join(cfgRoot, "projects", "p"), { recursive: true });

    fs.writeFileSync(path.join(cfgRoot, "GEMINI.md"), "# Global Rules\n", "utf8");
    fs.writeFileSync(path.join(cfgRoot, "config.json"), '{"secret":true}\n', "utf8");
    fs.writeFileSync(path.join(cfgRoot, "mcp_config.json"), '{"mcp":true}\n', "utf8");
    fs.writeFileSync(path.join(cfgRoot, "skills.json"), '{"entries":[]}\n', "utf8");
    fs.writeFileSync(path.join(cfgRoot, "rules", "alpha.md"), "# Alpha Rule\n", "utf8");
    fs.writeFileSync(path.join(cfgRoot, "rules", ".hidden.md"), "skip\n", "utf8");
    fs.writeFileSync(path.join(cfgRoot, "rules", "notes.txt"), "skip\n", "utf8");
    fs.writeFileSync(path.join(cfgRoot, "skills", "subagent-check", "SKILL.md"), "---\nname: subagent-check\n---\n", "utf8");
    const scriptPath = path.join(cfgRoot, "skills", "fallen-review", "scripts", "audit_repo.py");
    fs.writeFileSync(scriptPath, "#!/usr/bin/env python3\nprint('ok')\n", { mode: 0o755 });
    fs.writeFileSync(path.join(cfgRoot, "skills", "fallen-review", "__pycache__", "audit.pyc"), "bin", "utf8");
    fs.writeFileSync(path.join(cfgRoot, "plugins", "demo", "skills", "p1", "SKILL.md"), "plugin", "utf8");
    fs.writeFileSync(path.join(cfgRoot, "projects", "p", "state.txt"), "proj", "utf8");

    const externalTarget = path.join(root, "secret.txt");
    fs.writeFileSync(externalTarget, "top-secret", "utf8");
    fs.symlinkSync(externalTarget, path.join(cfgRoot, "skills", "subagent-check", "leak.md"));

    const snap = collectGlobalCustomizationsSnapshot({ homeDir });
    const rels = snap.files.map((f) => f.relPath);
    assert.deepEqual(rels, [
      "GEMINI.md",
      "rules/alpha.md",
      "skills/fallen-review/scripts/audit_repo.py",
      "skills/subagent-check/SKILL.md",
    ]);
    assert.equal(snap.counts.hasGeminiMd, true);
    assert.equal(snap.counts.ruleFiles, 2);
    assert.deepEqual(snap.counts.skillNames, ["fallen-review", "subagent-check"]);
    assert.equal(snap.counts.skills, 2);
    assert.equal(snap.counts.files, 4);
    assert.equal(snap.truncated, false);

    const scriptEntry = snap.files.find((f) => f.relPath.endsWith("audit_repo.py"));
    assert.equal(scriptEntry.executable, true);

    const capped = collectGlobalCustomizationsSnapshot({ homeDir, maxFiles: 2 });
    assert.equal(capped.files.length, 2);
    assert.equal(capped.truncated, true);
    assert.equal(capped.skippedCount, 2);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("applyGlobalCustomizationsBundle handles backup, Hub wins, spoke-local preservation, deletions, idempotency & symlink safety", () => {
  const root = makeTempDir("agy-cust-apply-");
  try {
    const hubHome = path.join(root, "hub-home");
    const spokeHome = path.join(root, "spoke-home");
    const spokeCfgDir = path.join(root, "spoke-agyremote-cfg");
    const hubCfgRoot = path.join(hubHome, ".gemini", "config");
    const spokeCfgRoot = path.join(spokeHome, ".gemini", "config");

    fs.mkdirSync(path.join(hubCfgRoot, "skills", "subagent-check"), { recursive: true });
    fs.mkdirSync(path.join(hubCfgRoot, "skills", "fallen-review", "scripts"), { recursive: true });
    fs.mkdirSync(path.join(spokeCfgRoot, "skills", "subagent-check"), { recursive: true });
    fs.mkdirSync(path.join(spokeCfgRoot, "skills", "spoke-only"), { recursive: true });

    // Pre-existing spoke files
    fs.writeFileSync(path.join(spokeCfgRoot, "GEMINI.md"), "# Old Spoke Rules\n", "utf8");
    fs.writeFileSync(path.join(spokeCfgRoot, "skills", "subagent-check", "SKILL.md"), "old spoke version\n", "utf8");
    fs.writeFileSync(path.join(spokeCfgRoot, "skills", "spoke-only", "SKILL.md"), "local only skill\n", "utf8");

    // Hub files containing Hub home path in .md and python script
    const hubMd = `# Hub Rules\nUse [subagent](file://${hubCfgRoot}/skills/subagent-check/SKILL.md) and ${hubCfgRoot}/rules/r.md\n`;
    fs.writeFileSync(path.join(hubCfgRoot, "GEMINI.md"), hubMd, "utf8");
    fs.writeFileSync(path.join(hubCfgRoot, "skills", "subagent-check", "SKILL.md"), "# Hub Subagent\n", "utf8");
    fs.writeFileSync(
      path.join(hubCfgRoot, "skills", "fallen-review", "scripts", "audit_repo.py"),
      `#!/usr/bin/env python3\nHUB = "${hubCfgRoot}"\n`,
      { mode: 0o755 },
    );

    const bundle1 = collectGlobalCustomizationsSnapshot({ homeDir: hubHome });
    const res1 = applyGlobalCustomizationsBundle(bundle1, { homeDir: spokeHome, configDir: spokeCfgDir });
    assert.equal(res1.ok, true);
    assert.equal(res1.written, 3);
    assert.equal(res1.deleted, 0);
    assert.equal(res1.backedUpGeminiMd, true);

    // One-time backup created, Hub wins on shared files, non-.md left verbatim, spoke-only preserved, +x preserved
    assert.equal(
      fs.readFileSync(path.join(spokeCfgRoot, GEMINI_BACKUP_FILENAME), "utf8"),
      "# Old Spoke Rules\n",
    );
    const syncedGemini = fs.readFileSync(path.join(spokeCfgRoot, "GEMINI.md"), "utf8");
    assert.match(syncedGemini, new RegExp(`file://${spokeCfgRoot.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/skills/subagent-check/SKILL\\.md`));
    assert.equal(
      fs.readFileSync(path.join(spokeCfgRoot, "skills", "subagent-check", "SKILL.md"), "utf8"),
      "# Hub Subagent\n",
    );
    const syncedPy = fs.readFileSync(
      path.join(spokeCfgRoot, "skills", "fallen-review", "scripts", "audit_repo.py"),
      "utf8",
    );
    assert.match(syncedPy, new RegExp(hubCfgRoot.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    const pyStat = fs.statSync(path.join(spokeCfgRoot, "skills", "fallen-review", "scripts", "audit_repo.py"));
    assert.equal((pyStat.mode & 0o111) !== 0, true);
    assert.equal(
      fs.readFileSync(path.join(spokeCfgRoot, "skills", "spoke-only", "SKILL.md"), "utf8"),
      "local only skill\n",
    );

    assert.equal(fs.existsSync(path.join(spokeCfgDir, SYNC_MANIFEST_FILENAME)), true);
    const status = readSpokeCustomizationStatus({ configDir: spokeCfgDir });
    assert.equal(status?.bundleHash, bundle1.bundleHash);
    assert.equal(status?.fileCount, 3);

    // Second apply of identical bundle is idempotent and does not touch .pre-sync.bak
    const res2 = applyGlobalCustomizationsBundle(bundle1, { homeDir: spokeHome, configDir: spokeCfgDir });
    assert.equal(res2.written, 0);
    assert.equal(res2.deleted, 0);
    assert.equal(res2.unchanged, 3);

    // Delete Hub's fallen-review skill -> removed cleanly on spoke (and empty dirs pruned), spoke-only intact
    fs.rmSync(path.join(hubCfgRoot, "skills", "fallen-review"), { recursive: true, force: true });
    const bundle2 = collectGlobalCustomizationsSnapshot({ homeDir: hubHome });
    const res3 = applyGlobalCustomizationsBundle(bundle2, { homeDir: spokeHome, configDir: spokeCfgDir });
    assert.equal(res3.deleted, 1);
    assert.equal(fs.existsSync(path.join(spokeCfgRoot, "skills", "fallen-review")), false);
    assert.equal(fs.existsSync(path.join(spokeCfgRoot, "skills", "spoke-only", "SKILL.md")), true);

    // Reject path traversal & symlink targets
    assert.throws(
      () =>
        applyGlobalCustomizationsBundle(
          {
            version: 1,
            bundleHash: "bad",
            files: [{ relPath: "../escape.md", contentBase64: Buffer.from("x").toString("base64") }],
          },
          { homeDir: spokeHome, configDir: spokeCfgDir },
        ),
      /Invalid customization path/,
    );

    fs.symlinkSync(path.join(root, "outside"), path.join(spokeCfgRoot, "rules"));
    assert.throws(
      () =>
        applyGlobalCustomizationsBundle(
          {
            version: 1,
            bundleHash: "sym",
            files: [{ relPath: "rules/test.md", contentBase64: Buffer.from("x").toString("base64") }],
          },
          { homeDir: spokeHome, configDir: spokeCfgDir },
        ),
      /symlink/i,
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("GlobalCustomizationsWatcher emits changed when Hub rule or skill files change", async () => {
  const root = makeTempDir("agy-cust-watch-");
  const homeDir = path.join(root, "home");
  const cfgRoot = path.join(homeDir, ".gemini", "config");
  fs.mkdirSync(path.join(cfgRoot, "skills"), { recursive: true });
  fs.writeFileSync(path.join(cfgRoot, "GEMINI.md"), "# Initial\n", "utf8");

  const watcher = new GlobalCustomizationsWatcher({ homeDir, debounceMs: 50 });
  const events = [];
  watcher.on("changed", (snap) => events.push(snap));
  try {
    watcher.start();
    const skillDir = path.join(cfgRoot, "skills", "quick-test");
    fs.mkdirSync(skillDir, { recursive: true });
    fs.writeFileSync(path.join(skillDir, "SKILL.md"), "---\nname: quick-test\ndesc: d\n---\n", "utf8");

    const deadline = Date.now() + 3000;
    while (events.length === 0 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.ok(events.length >= 1);
    const latest = events[events.length - 1];
    assert.ok(latest.files.some((f) => f.relPath === "skills/quick-test/SKILL.md"));
  } finally {
    watcher.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
