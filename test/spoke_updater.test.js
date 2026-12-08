import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  SPOKE_RESTART_EXIT_CODE,
  checkAndApplySpokeUpdate,
  getRepoGitInfo,
  getSpokeUpdateStatePath,
  readUpdateState,
} from "../lib/spoke_updater.js";

function git(cwd, args) {
  return execFileSync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: "0",
      GIT_CONFIG_NOSYSTEM: "1",
    },
  }).trim();
}

test("getRepoGitInfo and checkAndApplySpokeUpdate support fast-forward pull, dirty refusal, syntax rollback, cooldown, and non-git", () => {
  assert.equal(SPOKE_RESTART_EXIT_CODE, 75);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agy-spoke-updater-"));
  const remoteBare = path.join(root, "remote.git");
  const workDir = path.join(root, "work");
  const spokeRepo = path.join(root, "spoke");
  const cfgDir = path.join(root, "cfg");
  const nonGitDir = path.join(root, "non-git");
  fs.mkdirSync(nonGitDir, { recursive: true });

  try {
    // Non-git directory returns non_git safely
    const nonGitRes = checkAndApplySpokeUpdate({ repoDir: nonGitDir, configDir: cfgDir });
    assert.equal(nonGitRes.ok, false);
    assert.equal(nonGitRes.updated, false);
    assert.equal(nonGitRes.status, "non_git");
    assert.equal(getRepoGitInfo({ repoDir: nonGitDir }).isGitRepo, false);

    // Bootstrap bare upstream repo + initial commit with valid JS files
    execFileSync("git", ["init", "--bare", remoteBare], { encoding: "utf8" });
    execFileSync("git", ["clone", remoteBare, workDir], { encoding: "utf8" });
    git(workDir, ["config", "user.name", "Test"]);
    git(workDir, ["config", "user.email", "test@example.com"]);
    fs.mkdirSync(path.join(workDir, "lib"), { recursive: true });
    fs.writeFileSync(
      path.join(workDir, "package.json"),
      JSON.stringify({ name: "agyremote", version: "0.3.33", type: "module" }) + "\n",
    );
    fs.writeFileSync(path.join(workDir, "server.js"), 'export const VER = "0.3.33";\n');
    fs.writeFileSync(path.join(workDir, "lib", "spoke_agent.js"), 'export const OK = true;\n');
    git(workDir, ["add", "-A"]);
    git(workDir, ["commit", "-m", "initial"]);
    git(workDir, ["push", "-u", "origin", "HEAD"]);

    execFileSync("git", ["clone", remoteBare, spokeRepo], { encoding: "utf8" });
    const info = getRepoGitInfo({ repoDir: spokeRepo });
    assert.equal(info.isGitRepo, true);
    assert.ok(info.gitSha.length >= 7);
    assert.ok(info.branch);
    assert.ok(info.upstream.includes("origin/"));

    // 1. Already up to date
    const upToDateRes = checkAndApplySpokeUpdate({ repoDir: spokeRepo, configDir: cfgDir, nowMs: 1_000_000 });
    assert.equal(upToDateRes.ok, true);
    assert.equal(upToDateRes.updated, false);
    assert.equal(upToDateRes.status, "up_to_date");

    // 2. Push valid fast-forward commit -> updated_pending_restart & state persisted
    fs.writeFileSync(path.join(workDir, "server.js"), 'export const VER = "0.3.34";\n');
    git(workDir, ["add", "server.js"]);
    git(workDir, ["commit", "-m", "bump 0.3.34"]);
    git(workDir, ["push"]);
    const sha34 = git(workDir, ["rev-parse", "HEAD"]);

    const ffRes = checkAndApplySpokeUpdate({ repoDir: spokeRepo, configDir: cfgDir, nowMs: 2_000_000 });
    assert.equal(ffRes.ok, true);
    assert.equal(ffRes.updated, true);
    assert.equal(ffRes.status, "updated_pending_restart");
    assert.equal(ffRes.currentSha, sha34);
    assert.ok(fs.readFileSync(path.join(spokeRepo, "server.js"), "utf8").includes("0.3.34"));
    const stAfterFf = readUpdateState({ configDir: cfgDir });
    assert.equal(stAfterFf.lastUpdatedTo, sha34);
    assert.equal(stAfterFf.lastFailedSha, "");
    assert.ok(fs.existsSync(getSpokeUpdateStatePath({ configDir: cfgDir })));

    // 3. Dirty working tree refuses pull
    fs.writeFileSync(path.join(workDir, "server.js"), 'export const VER = "0.3.35";\n');
    git(workDir, ["add", "server.js"]);
    git(workDir, ["commit", "-m", "bump 0.3.35"]);
    git(workDir, ["push"]);

    fs.writeFileSync(path.join(spokeRepo, "server.js"), '// dirty local edit\nexport const VER = "0.3.34";\n');
    const dirtyRes = checkAndApplySpokeUpdate({ repoDir: spokeRepo, configDir: cfgDir, nowMs: 3_000_000 });
    assert.equal(dirtyRes.ok, false);
    assert.equal(dirtyRes.updated, false);
    assert.equal(dirtyRes.status, "dirty");
    assert.equal(dirtyRes.dirtyCount, 1);
    assert.equal(git(spokeRepo, ["rev-parse", "HEAD"]), sha34);

    // Clean dirty tree and allow fast-forward to 0.3.35
    git(spokeRepo, ["checkout", "--", "server.js"]);
    const ff35Res = checkAndApplySpokeUpdate({ repoDir: spokeRepo, configDir: cfgDir, nowMs: 3_100_000 });
    assert.equal(ff35Res.ok, true);
    assert.equal(ff35Res.updated, true);
    const sha35 = git(spokeRepo, ["rev-parse", "HEAD"]);

    // 4. Commit invalid JS syntax -> node --check fails -> rolls back to sha35 & enters cooldown
    fs.writeFileSync(path.join(workDir, "server.js"), "const BROKEN = ;\n");
    git(workDir, ["add", "server.js"]);
    git(workDir, ["commit", "-m", "broken syntax"]);
    git(workDir, ["push"]);
    const brokenSha = git(workDir, ["rev-parse", "HEAD"]);

    const rollbackRes = checkAndApplySpokeUpdate({ repoDir: spokeRepo, configDir: cfgDir, nowMs: 4_000_000 });
    assert.equal(rollbackRes.ok, false);
    assert.equal(rollbackRes.updated, false);
    assert.equal(rollbackRes.status, "rollback");
    assert.equal(rollbackRes.currentSha, sha35);
    assert.equal(rollbackRes.targetSha, brokenSha);
    assert.equal(git(spokeRepo, ["rev-parse", "HEAD"]), sha35);
    assert.ok(fs.readFileSync(path.join(spokeRepo, "server.js"), "utf8").includes("0.3.35"));

    // Immediate retry hits cooldown without touching HEAD
    const coolRes = checkAndApplySpokeUpdate({ repoDir: spokeRepo, configDir: cfgDir, nowMs: 4_005_000 });
    assert.equal(coolRes.ok, false);
    assert.equal(coolRes.updated, false);
    assert.equal(coolRes.status, "cooldown");
    assert.equal(coolRes.targetSha, brokenSha);
    assert.equal(git(spokeRepo, ["rev-parse", "HEAD"]), sha35);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
