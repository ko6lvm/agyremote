import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { atomicWriteFileSync, getConfigDir } from "./config.js";

export const SPOKE_RESTART_EXIT_CODE = 75;
export const UPDATE_COOLDOWN_MS = 15 * 60 * 1000;
export const DEFAULT_REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

const CRITICAL_SYNTAX_FILES = [
  "server.js",
  "lib/spoke_agent.js",
  "lib/spoke_updater.js",
  "lib/agy_cli_updater.js",
  "lib/node_registry.js",
  "lib/node_tunnel.js",
  "lib/terminal.js",
  "lib/config.js",
  "lib/ws_client.js",
  "lib/ws.js",
  "lib/autostart.js",
];

function cleanGitError(err) {
  const stderr = err?.stderr ? String(err.stderr).trim() : "";
  const msg = stderr || String(err?.message || err || "Update error");
  return msg.replace(/\s+/g, " ").slice(0, 200);
}

function gitRun(repoDir, args, { execFileSyncFn = execFileSync, timeoutMs = 15_000 } = {}) {
  const out = execFileSyncFn("git", ["-C", repoDir, ...args], {
    encoding: "utf8",
    timeout: timeoutMs,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: "0",
      GIT_ASKPASS: "",
      GCM_INTERACTIVE: "never",
    },
  });
  return String(out || "").trim();
}

export function getSpokeUpdateStatePath(opts = {}) {
  return path.join(getConfigDir(opts), "spoke_update.json");
}

export function readUpdateState(opts = {}) {
  const filePath = typeof opts === "string" ? path.join(opts, "spoke_update.json") : getSpokeUpdateStatePath(opts);
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writeUpdateState(state, opts = {}) {
  const filePath = typeof opts === "string" ? path.join(opts, "spoke_update.json") : getSpokeUpdateStatePath(opts);
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
    atomicWriteFileSync(filePath, JSON.stringify(state, null, 2) + "\n", 0o600);
  } catch {
    // Best-effort state persistence
  }
}

export function getRepoGitInfo({
  repoDir = DEFAULT_REPO_ROOT,
  execFileSyncFn = execFileSync,
} = {}) {
  const dir = path.resolve(repoDir || DEFAULT_REPO_ROOT);
  if (!fs.existsSync(path.join(dir, ".git"))) {
    return { isGitRepo: false, gitSha: "", branch: "", upstream: "" };
  }
  try {
    const gitSha = gitRun(dir, ["rev-parse", "--short", "HEAD"], { execFileSyncFn, timeoutMs: 5000 });
    const branch = gitRun(dir, ["rev-parse", "--abbrev-ref", "HEAD"], { execFileSyncFn, timeoutMs: 5000 });
    let upstream = "";
    try {
      upstream = gitRun(dir, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"], {
        execFileSyncFn,
        timeoutMs: 5000,
      });
    } catch {
      upstream = "";
    }
    return { isGitRepo: true, gitSha, branch, upstream };
  } catch {
    return { isGitRepo: false, gitSha: "", branch: "", upstream: "" };
  }
}

/**
 * Safely fast-forward a paired spoke's local git checkout against its own existing upstream.
 * Never alters remotes/branches, refuses dirty trees, verifies syntax after pulling, and rolls
 * back automatically (`git reset --hard <prevSha>`) if validation fails.
 */
export function checkAndApplySpokeUpdate({
  repoDir = DEFAULT_REPO_ROOT,
  configDir = "",
  nodeExecPath = process.execPath,
  execFileSyncFn = execFileSync,
  nowMs = Date.now(),
  cooldownMs = UPDATE_COOLDOWN_MS,
} = {}) {
  const dir = path.resolve(repoDir || DEFAULT_REPO_ROOT);
  const cfgOpts = configDir ? { configDir } : {};
  const checkedAt = new Date(nowMs).toISOString();

  if (!fs.existsSync(path.join(dir, ".git"))) {
    return { ok: false, updated: false, status: "non_git", checkedAt };
  }

  let currentSha = "";
  try {
    currentSha = gitRun(dir, ["rev-parse", "HEAD"], { execFileSyncFn, timeoutMs: 5000 });
  } catch (err) {
    return { ok: false, updated: false, status: "error", error: cleanGitError(err), checkedAt };
  }

  let porcelain = "";
  try {
    porcelain = gitRun(dir, ["status", "--porcelain"], { execFileSyncFn, timeoutMs: 5000 });
  } catch (err) {
    return {
      ok: false,
      updated: false,
      status: "error",
      currentSha,
      error: cleanGitError(err),
      checkedAt,
    };
  }
  if (porcelain) {
    const dirtyCount = porcelain.split(/\r?\n/).filter((l) => l.trim().length > 0).length;
    return {
      ok: false,
      updated: false,
      status: "dirty",
      dirtyCount,
      currentSha,
      error: `Working tree has ${dirtyCount} uncommitted change${dirtyCount === 1 ? "" : "s"}`,
      checkedAt,
    };
  }

  let branch = "";
  try {
    branch = gitRun(dir, ["rev-parse", "--abbrev-ref", "HEAD"], { execFileSyncFn, timeoutMs: 5000 });
  } catch {
    branch = "";
  }
  if (!branch || branch === "HEAD") {
    return {
      ok: false,
      updated: false,
      status: "detached_head",
      currentSha,
      error: "Git HEAD is detached",
      checkedAt,
    };
  }

  try {
    gitRun(dir, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"], {
      execFileSyncFn,
      timeoutMs: 5000,
    });
  } catch {
    return {
      ok: false,
      updated: false,
      status: "no_upstream",
      currentSha,
      error: `Branch "${branch}" has no configured upstream`,
      checkedAt,
    };
  }

  try {
    gitRun(dir, ["fetch", "--quiet"], { execFileSyncFn, timeoutMs: 25_000 });
  } catch (err) {
    return {
      ok: false,
      updated: false,
      status: "error",
      currentSha,
      error: `git fetch failed: ${cleanGitError(err)}`,
      checkedAt,
    };
  }

  let aheadCount = 0;
  let targetSha = currentSha;
  try {
    const cntStr = gitRun(dir, ["rev-list", "--count", "HEAD..@{u}"], {
      execFileSyncFn,
      timeoutMs: 5000,
    });
    aheadCount = Number.parseInt(cntStr, 10) || 0;
    targetSha = gitRun(dir, ["rev-parse", "@{u}"], { execFileSyncFn, timeoutMs: 5000 });
  } catch (err) {
    return {
      ok: false,
      updated: false,
      status: "error",
      currentSha,
      error: cleanGitError(err),
      checkedAt,
    };
  }

  if (aheadCount <= 0) {
    return {
      ok: true,
      updated: false,
      status: "up_to_date",
      currentSha,
      shortSha: currentSha.slice(0, 7),
      checkedAt,
    };
  }

  const prevState = readUpdateState(cfgOpts);
  if (
    prevState.lastFailedSha === targetSha &&
    Number.isFinite(Number(prevState.lastFailedAt)) &&
    nowMs - Number(prevState.lastFailedAt) < cooldownMs
  ) {
    return {
      ok: false,
      updated: false,
      status: "cooldown",
      currentSha,
      targetSha,
      error: prevState.lastError || "Recent update failure in cooldown",
      checkedAt,
    };
  }

  try {
    gitRun(dir, ["pull", "--ff-only", "--quiet"], { execFileSyncFn, timeoutMs: 30_000 });
  } catch (err) {
    const msg = `git pull --ff-only failed: ${cleanGitError(err)}`;
    writeUpdateState(
      { ...prevState, lastFailedSha: targetSha, lastFailedAt: nowMs, lastError: msg },
      cfgOpts,
    );
    return {
      ok: false,
      updated: false,
      status: "error",
      currentSha,
      targetSha,
      error: msg,
      checkedAt,
    };
  }

  let nextSha = targetSha;
  try {
    nextSha = gitRun(dir, ["rev-parse", "HEAD"], { execFileSyncFn, timeoutMs: 5000 });
  } catch {
    nextSha = targetSha;
  }

  try {
    for (const rel of CRITICAL_SYNTAX_FILES) {
      const abs = path.join(dir, rel);
      const required = rel === "server.js" || rel === "lib/spoke_agent.js";
      if (!fs.existsSync(abs)) {
        if (required) throw new Error(`Missing critical file after update: ${rel}`);
        continue;
      }
      execFileSyncFn(nodeExecPath, ["--check", abs], {
        encoding: "utf8",
        timeout: 10_000,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
    }
  } catch (err) {
    const msg = `Syntax validation failed after pull: ${cleanGitError(err)}`;
    try {
      gitRun(dir, ["reset", "--hard", currentSha], { execFileSyncFn, timeoutMs: 10_000 });
    } catch {
      // Best-effort rollback
    }
    writeUpdateState(
      { ...prevState, lastFailedSha: targetSha, lastFailedAt: nowMs, lastError: msg },
      cfgOpts,
    );
    return {
      ok: false,
      updated: false,
      status: "rollback",
      currentSha,
      targetSha,
      error: msg,
      checkedAt,
    };
  }

  writeUpdateState(
    {
      lastUpdatedFrom: currentSha,
      lastUpdatedTo: nextSha,
      lastUpdatedAt: nowMs,
      lastFailedSha: "",
      lastFailedAt: 0,
      lastError: "",
    },
    cfgOpts,
  );

  return {
    ok: true,
    updated: true,
    status: "updated_pending_restart",
    prevSha: currentSha,
    currentSha: nextSha,
    shortSha: nextSha.slice(0, 7),
    checkedAt,
  };
}
