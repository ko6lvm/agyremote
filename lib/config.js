import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  clampEffortForModel,
  isPresetModelId,
  parseModelSpec,
  readCliOrchestratorDefaults,
} from "./model_state.js";

const TRANSIENT_RENAME_ERRS = new Set(["EPERM", "EACCES", "EBUSY"]);
const DEFAULT_WIN_PATHEXT = [".com", ".exe", ".bat", ".cmd"];

const DEFAULT_EFFORT_BY_MODEL = {
  "gemini-4-neon": "high",
  "gemini-4-carbon": "high",
  "gemini-4-argon": "high",
  "gemini-4-hydrogen": "high",
  "gemini-pro-orchestrator-neon": "high",
  "gemini-pro-orchestrator": "high",
  "gemini-pro-orchestrator-argon": "high",
  "gemini-3.8-flash": "medium",
  "claude-opus-5-5": "medium",
  "claude-sonnet-5-5": "low",
  "gpt-oss-120b-medium": "medium",
};

export function expandHome(inputPath) {
  if (typeof inputPath !== "string") return "";
  const trimmed = inputPath.trim();
  if (!trimmed) return "";
  if (trimmed === "~") return os.homedir();
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return path.join(os.homedir(), trimmed.slice(2));
  }
  return path.resolve(trimmed);
}

export function contractHome(
  absPath,
  { platform = process.platform, homeDir = os.homedir() } = {},
) {
  if (typeof absPath !== "string") return "";
  const home = String(homeDir || "");
  if (!home) return absPath;
  const pathMod = platform === "win32" ? path.win32 : path.posix;
  const normAbs = platform === "win32" ? absPath.replace(/\//g, "\\").toLowerCase() : absPath;
  const normHome = platform === "win32" ? home.replace(/\//g, "\\").toLowerCase() : home;
  if (normAbs === normHome) return "~";
  const sep = pathMod.sep;
  const hasTrailingSep = home.endsWith("/") || home.endsWith("\\");
  const normPrefix = hasTrailingSep ? normHome : normHome + (platform === "win32" ? "\\" : "/");
  if (normAbs.startsWith(normPrefix)) {
    const rest = absPath.slice(home.length);
    return "~" + (rest.startsWith("/") || rest.startsWith("\\") ? rest : sep + rest);
  }
  return absPath;
}

export function getConfigDir(opts = {}) {
  if (opts?.configDir) return path.resolve(opts.configDir);
  if (process.env.AGYREMOTE_CONFIG_DIR) {
    return path.resolve(process.env.AGYREMOTE_CONFIG_DIR);
  }
  return path.join(os.homedir(), ".config", "agyremote");
}

function sleepSyncMs(ms) {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      // Fallback busy wait
    }
  }
}

export function atomicWriteFileSync(
  filePath,
  content,
  mode = 0o600,
  { renameFn = fs.renameSync, platform = process.platform } = {},
) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmpPath = path.join(
    dir,
    `.${path.basename(filePath)}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`,
  );
  try {
    fs.writeFileSync(tmpPath, content, { encoding: "utf8", mode });
    if (platform !== "win32") {
      fs.chmodSync(tmpPath, mode);
    }
    const maxAttempts = platform === "win32" ? 5 : 1;
    for (let attempt = 1; ; attempt++) {
      try {
        renameFn(tmpPath, filePath);
        return;
      } catch (err) {
        if (attempt >= maxAttempts || !TRANSIENT_RENAME_ERRS.has(err?.code)) {
          throw err;
        }
        sleepSyncMs(15 * attempt);
      }
    }
  } catch (err) {
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup failure
    }
    throw err;
  }
}

function getWinPathextList(env = process.env) {
  const raw = String(env?.PATHEXT || DEFAULT_WIN_PATHEXT.join(";"));
  const out = [];
  const seen = new Set();
  for (const part of raw.split(";")) {
    const clean = part.trim().toLowerCase();
    if (!clean) continue;
    const dotted = clean.startsWith(".") ? clean : `.${clean}`;
    if (!seen.has(dotted)) {
      seen.add(dotted);
      out.push(dotted);
    }
  }
  for (const reqExt of [".exe", ".cmd", ".bat", ".com"]) {
    if (!seen.has(reqExt)) {
      seen.add(reqExt);
      out.push(reqExt);
    }
  }
  return out;
}

/** Return true when `filePath` is an existing executable regular file. */
export function isExecutableFile(
  filePath,
  { platform = process.platform, env = process.env } = {},
) {
  if (!filePath || typeof filePath !== "string") return false;
  try {
    const st = fs.statSync(filePath);
    if (!st.isFile()) return false;
    if (platform === "win32") {
      const ext = path.extname(filePath).toLowerCase();
      if (!ext) return false;
      return getWinPathextList(env).includes(ext);
    }
    fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function expandHomeWithPlatform(raw, homeDir, pathMod) {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "";
  if (trimmed === "~") return homeDir;
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return pathMod.join(homeDir, trimmed.slice(2));
  }
  return pathMod.resolve(trimmed);
}

function pushBinaryProbeCandidates(candidates, rawValue, { pathMod, platform, pathext, pathDirs, homeDir }) {
  const trimmed = String(rawValue || "").trim();
  if (!trimmed) return;
  const hasPathSep =
    trimmed.includes("/") || trimmed.includes("\\") || trimmed.startsWith("~") || /^[a-zA-Z]:/.test(trimmed);
  if (hasPathSep) {
    const resolved = expandHomeWithPlatform(trimmed, homeDir, pathMod);
    if (platform === "win32" && !pathMod.extname(resolved)) {
      for (const ext of pathext) candidates.push(`${resolved}${ext}`);
    }
    candidates.push(resolved);
    return;
  }
  for (const dir of pathDirs) {
    if (!dir) continue;
    const base = pathMod.join(dir, trimmed);
    if (platform === "win32" && !pathMod.extname(trimmed)) {
      for (const ext of pathext) candidates.push(`${base}${ext}`);
    }
    candidates.push(base);
  }
}

export function findExecutableBinary(
  name,
  {
    explicit = "",
    envVars = [],
    extraDirs = [],
    platform = process.platform,
    env = process.env,
    homeDir = os.homedir(),
    fallback = name,
  } = {},
) {
  const pathMod = path;
  const pathext = platform === "win32" ? getWinPathextList(env) : [];
  const rawPath = String(env?.PATH || env?.Path || "");
  const pathDelim =
    platform === "win32" ? (rawPath.includes(";") || !rawPath.includes(":") ? ";" : ":") : path.delimiter;
  const pathDirs = rawPath ? rawPath.split(pathDelim).filter(Boolean) : [];
  const candidates = [];

  if (explicit && typeof explicit === "string" && explicit.trim()) {
    pushBinaryProbeCandidates(candidates, explicit, {
      pathMod,
      platform,
      pathext,
      pathDirs,
      homeDir,
    });
  }
  for (const envName of envVars) {
    const val = env?.[envName];
    if (val && typeof val === "string" && val.trim()) {
      pushBinaryProbeCandidates(candidates, val, {
        pathMod,
        platform,
        pathext,
        pathDirs,
        homeDir,
      });
    }
  }
  pushBinaryProbeCandidates(candidates, name, {
    pathMod,
    platform,
    pathext,
    pathDirs,
    homeDir,
  });

  const winExtraDirs = [];
  if (platform === "win32") {
    if (env?.LOCALAPPDATA) {
      winExtraDirs.push(
        pathMod.join(env.LOCALAPPDATA, "Programs", name),
        pathMod.join(env.LOCALAPPDATA, "Programs"),
      );
    }
    if (env?.APPDATA) {
      winExtraDirs.push(pathMod.join(env.APPDATA, "npm"));
    }
  }

  for (const dir of [...extraDirs, ...winExtraDirs]) {
    if (!dir) continue;
    const base = pathMod.join(dir, name);
    if (platform === "win32" && !pathMod.extname(name)) {
      for (const ext of pathext) candidates.push(`${base}${ext}`);
    }
    candidates.push(base);
  }

  const seen = new Set();
  for (const cand of candidates) {
    if (!cand) continue;
    const dedupeKey = platform === "win32" ? cand.toLowerCase() : cand;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    if (isExecutableFile(cand, { platform, env })) {
      return cand;
    }
  }
  return fallback;
}

export function buildSpawnCommand(
  bin,
  args = [],
  { platform = process.platform, env = process.env } = {},
) {
  const cleanBin = String(bin || "");
  const cleanArgs = Array.isArray(args) ? [...args] : [];
  if (platform === "win32") {
    if (/\.(cmd|bat)$/i.test(cleanBin)) {
      return {
        cmd: env?.ComSpec || "cmd.exe",
        args: ["/d", "/s", "/c", cleanBin, ...cleanArgs],
        windowsHide: true,
      };
    }
    return {
      cmd: cleanBin,
      args: cleanArgs,
      windowsHide: true,
    };
  }
  return {
    cmd: cleanBin,
    args: cleanArgs,
    windowsHide: false,
  };
}

export function killProcessTree(
  child,
  signal = "SIGTERM",
  { platform = process.platform, forceAfterMs = 0 } = {},
) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  if (platform === "win32" && child.pid) {
    try {
      const killer = spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
        stdio: "ignore",
        windowsHide: true,
      });
      killer.on("error", () => {
        try {
          child.kill();
        } catch {
          // Ignore kill error
        }
      });
      killer.unref?.();
      return;
    } catch {
      // Fall through to child.kill
    }
  }

  let killedGroup = false;
  if (platform !== "win32" && child._detachedProcessGroup === true && child.pid) {
    try {
      process.kill(-child.pid, signal);
      killedGroup = true;
    } catch {
      killedGroup = false;
    }
  }
  if (!killedGroup) {
    try {
      child.kill(signal);
    } catch {
      // Ignore kill error
    }
  }

  if (forceAfterMs > 0 && signal !== "SIGKILL" && platform !== "win32") {
    let settled = Boolean(child._exited) || child.exitCode !== null || child.signalCode !== null;
    if (!settled) {
      const forceTimer = setTimeout(() => {
        if (!child._exited && child.exitCode === null && child.signalCode === null) {
          killProcessTree(child, "SIGKILL", { platform });
        }
      }, forceAfterMs);
      forceTimer.unref?.();
      child.once?.("exit", () => {
        clearTimeout(forceTimer);
      });
    }
  }
}

export function resolveAgyBinary(explicit, opts = {}) {
  const platform = opts.platform || process.platform;
  const homeDir = opts.homeDir || os.homedir();
  const pathMod = platform === process.platform ? path : platform === "win32" ? path.win32 : path.posix;
  return findExecutableBinary("agy", {
    explicit,
    envVars: ["AGYREMOTE_AGY_BIN"],
    extraDirs: [
      pathMod.join(homeDir, ".local", "bin"),
      pathMod.join(homeDir, ".gemini", "bin"),
    ],
    fallback: "agy",
    ...opts,
  });
}

/** Resolve the `opencode` binary path from explicit config, env, PATH, or default install locations. */
export function resolveOpenCodeBinary(explicit, opts = {}) {
  const platform = opts.platform || process.platform;
  const homeDir = opts.homeDir || os.homedir();
  const pathMod = platform === process.platform ? path : platform === "win32" ? path.win32 : path.posix;
  return findExecutableBinary("opencode", {
    explicit,
    envVars: ["AGYREMOTE_OPENCODE_BIN"],
    extraDirs: [
      pathMod.join(homeDir, ".opencode", "bin"),
      pathMod.join(homeDir, ".local", "bin"),
    ],
    fallback: "opencode",
    ...opts,
  });
}

export const CLI_TOOL_PERMISSIONS = [
  "always-proceed",
  "proceed-in-sandbox",
  "request-review",
  "strict",
];

export function resolveCliSettingsPath(opts = {}) {
  const root =
    opts?.geminiRoot ||
    process.env.AGYREMOTE_GEMINI_ROOT ||
    path.join(os.homedir(), ".gemini", "antigravity-cli");
  return path.join(root, "settings.json");
}

export function readCliSandboxDefault(opts = {}) {
  const settingsPath = resolveCliSettingsPath(opts);
  try {
    const raw = fs.readFileSync(settingsPath, "utf8");
    const parsed = JSON.parse(raw);
    return Boolean(parsed?.enableTerminalSandbox);
  } catch {
    return false;
  }
}

export function readCliSettingsSnapshot(opts = {}) {
  const settingsPath = resolveCliSettingsPath(opts);
  const fallback = {
    exists: false,
    parseError: null,
    toolPermission: "request-review",
    allowNonWorkspaceAccess: false,
    artifactReviewPolicy: "asks-for-review",
    enableTerminalSandbox: false,
    useG1Credits: false,
  };
  let raw = "";
  try {
    raw = fs.readFileSync(settingsPath, "utf8");
  } catch (err) {
    if (err?.code === "ENOENT") return fallback;
    return {
      ...fallback,
      exists: true,
      parseError: err?.message || "Failed to read settings.json",
    };
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {
      ...fallback,
      exists: true,
      parseError: "Invalid JSON in settings.json",
    };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {
      ...fallback,
      exists: true,
      parseError: "Invalid JSON in settings.json",
    };
  }
  return {
    exists: true,
    parseError: null,
    toolPermission: CLI_TOOL_PERMISSIONS.includes(parsed.toolPermission)
      ? parsed.toolPermission
      : "request-review",
    allowNonWorkspaceAccess: Boolean(parsed.allowNonWorkspaceAccess),
    artifactReviewPolicy:
      typeof parsed.artifactReviewPolicy === "string" && parsed.artifactReviewPolicy
        ? parsed.artifactReviewPolicy
        : "asks-for-review",
    enableTerminalSandbox: Boolean(parsed.enableTerminalSandbox),
    useG1Credits: Boolean(parsed.useG1Credits),
  };
}

export function syncCliSettingsFile(cfg = {}, opts = {}) {
  const settingsPath = resolveCliSettingsPath(opts);
  const desiredToolPerm =
    typeof cfg?.cliToolPermission === "string" ? cfg.cliToolPermission.trim() : "";
  const hasToolPerm = Boolean(desiredToolPerm && CLI_TOOL_PERMISSIONS.includes(desiredToolPerm));
  const hasG1Credits = typeof cfg?.useG1Credits === "boolean";
  if (!hasToolPerm && !hasG1Credits) {
    return { ok: true, changed: false, skipped: true, path: settingsPath };
  }
  const allowNonWorkspace = cfg?.nonWorkspaceFiles === "allow";
  try {
    let existing = {};
    let fileExisted = false;
    try {
      const raw = fs.readFileSync(settingsPath, "utf8");
      fileExisted = true;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return {
          ok: false,
          changed: false,
          skipped: false,
          error: "Existing ~/.gemini/antigravity-cli/settings.json is not valid JSON; skipped update",
          path: settingsPath,
        };
      }
      existing = parsed;
    } catch (err) {
      if (err?.code !== "ENOENT") {
        const msg =
          err instanceof SyntaxError
            ? "Existing ~/.gemini/antigravity-cli/settings.json is not valid JSON; skipped update"
            : err?.message || "Failed to read settings.json";
        return {
          ok: false,
          changed: false,
          skipped: false,
          error: msg,
          path: settingsPath,
        };
      }
    }

    const next = { ...existing };
    if (hasToolPerm) {
      if (desiredToolPerm === "request-review") {
        delete next.toolPermission;
      } else {
        next.toolPermission = desiredToolPerm;
      }
      if (allowNonWorkspace) {
        next.allowNonWorkspaceAccess = true;
      } else {
        delete next.allowNonWorkspaceAccess;
      }
      // Keep artifactReviewPolicy at CLI default ("asks-for-review") sparsely so plans never auto-approve.
      delete next.artifactReviewPolicy;
    }
    if (hasG1Credits) {
      if (cfg.useG1Credits) {
        next.useG1Credits = true;
      } else {
        delete next.useG1Credits;
      }
    }

    const sameToolPerm =
      Object.hasOwn(existing, "toolPermission") === Object.hasOwn(next, "toolPermission") &&
      existing.toolPermission === next.toolPermission;
    const sameNonWs =
      Object.hasOwn(existing, "allowNonWorkspaceAccess") ===
        Object.hasOwn(next, "allowNonWorkspaceAccess") &&
      existing.allowNonWorkspaceAccess === next.allowNonWorkspaceAccess;
    const sameArtifactReview =
      Object.hasOwn(existing, "artifactReviewPolicy") ===
        Object.hasOwn(next, "artifactReviewPolicy") &&
      existing.artifactReviewPolicy === next.artifactReviewPolicy;
    const sameG1Credits =
      Object.hasOwn(existing, "useG1Credits") === Object.hasOwn(next, "useG1Credits") &&
      existing.useG1Credits === next.useG1Credits;

    if (fileExisted && sameToolPerm && sameNonWs && sameArtifactReview && sameG1Credits) {
      return {
        ok: true,
        changed: false,
        skipped: false,
        path: settingsPath,
        ...(hasToolPerm
          ? {
              toolPermission: desiredToolPerm,
              allowNonWorkspaceAccess: allowNonWorkspace,
              artifactReviewPolicy: "asks-for-review",
            }
          : {}),
        ...(hasG1Credits ? { useG1Credits: Boolean(cfg.useG1Credits) } : {}),
      };
    }

    atomicWriteFileSync(settingsPath, JSON.stringify(next, null, 2) + "\n", 0o600);
    return {
      ok: true,
      changed: true,
      skipped: false,
      path: settingsPath,
      ...(hasToolPerm
        ? {
            toolPermission: desiredToolPerm,
            allowNonWorkspaceAccess: allowNonWorkspace,
            artifactReviewPolicy: "asks-for-review",
          }
        : {}),
      ...(hasG1Credits ? { useG1Credits: Boolean(cfg.useG1Credits) } : {}),
    };
  } catch (err) {
    return {
      ok: false,
      changed: false,
      skipped: false,
      error: err?.message || "Failed to update settings.json",
      path: settingsPath,
    };
  }
}

function badConfigError(msg) {
  const err = new Error(msg);
  err.statusCode = 400;
  return err;
}

/** Normalize collapsed project/title rules: trim, drop blanks, case-insensitive dedupe keeping first. */
export function normalizeCollapsedProjects(raw, { strict = false } = {}) {
  if (raw == null) return [];
  if (!Array.isArray(raw)) {
    if (strict) throw badConfigError("collapsed_projects must be a list of strings");
    return [];
  }
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    if (typeof item !== "string") {
      if (strict) throw badConfigError("collapsed_projects entries must be strings");
      continue;
    }
    const cleaned = item.trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
  }
  return out;
}

/** Normalize rule->nickname map: trim keys & values, drop blanks, case-insensitive key dedupe keeping last. */
export function normalizeCollapsedNicknames(raw, { strict = false } = {}) {
  if (raw == null) return {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    if (strict) throw badConfigError("collapsed_nicknames must be an object mapping strings to strings");
    return {};
  }
  const out = {};
  const seenLower = new Map();
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v !== "string") {
      if (strict) throw badConfigError("collapsed_nicknames keys and values must be strings");
      continue;
    }
    const ck = k.trim();
    const cv = v.trim();
    if (!ck || !cv) continue;
    const kl = ck.toLowerCase();
    const prevKey = seenLower.get(kl);
    if (prevKey !== undefined && Object.hasOwn(out, prevKey)) {
      delete out[prevKey];
    }
    seenLower.set(kl, ck);
    out[ck] = cv;
  }
  return out;
}

/** Extract QuotaTracker-compatible snake_case usage & pricing configuration from AgyRemote config. */
export function extractUsageQuotaConfig(cfg) {
  const c = cfg || {};
  const g5h = Number(c.gemini5hCapUsd);
  const gwk = Number(c.geminiWeeklyCapUsd);
  const cwk = c.claudeWeeklyCapUsd == null || c.claudeWeeklyCapUsd === "" ? null : Number(c.claudeWeeklyCapUsd);
  const mode = ["auto", "intro", "standard"].includes(c.pricingMode) ? c.pricingMode : "auto";
  return {
    gemini_5h_cap_usd: Number.isFinite(g5h) && g5h > 0 ? g5h : 100.0,
    gemini_weekly_cap_usd: Number.isFinite(gwk) && gwk > 0 ? gwk : 160.0,
    claude_weekly_cap_usd: cwk !== null && Number.isFinite(cwk) && cwk > 0 ? cwk : null,
    pricing_mode: mode,
    collapsed_projects: Array.isArray(c.collapsedProjects) ? [...c.collapsedProjects] : [],
    collapsed_nicknames:
      c.collapsedNicknames && typeof c.collapsedNicknames === "object"
        ? { ...c.collapsedNicknames }
        : {},
  };
}

function readLegacyQuotaTrackerSeed(opts = {}) {
  if (opts?.configDir || process.env.AGYREMOTE_CONFIG_DIR) return null;
  const legacyPath = path.join(os.homedir(), ".config", "quotatracker", "config.json");
  try {
    const parsed = JSON.parse(fs.readFileSync(legacyPath, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function getDefaultConfig(opts = {}) {
  const projectsAgy = path.join(os.homedir(), "Projects", "agyremote");
  const fallbackCwd = fs.existsSync(projectsAgy)
    ? projectsAgy
    : path.join(os.homedir(), "Projects");
  const defaultCwd = fs.existsSync(fallbackCwd) ? fallbackCwd : os.homedir();

  const legacy = readLegacyQuotaTrackerSeed(opts);
  const posOr = (val, fb) => {
    const n = Number(val);
    return Number.isFinite(n) && n > 0 ? n : fb;
  };
  const optPos = (val) => {
    if (val == null || val === "") return null;
    const n = Number(val);
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const legacyMode =
    legacy && ["auto", "intro", "standard"].includes(legacy.pricing_mode)
      ? legacy.pricing_mode
      : "auto";

  const resolvedOpenCodeBin = resolveOpenCodeBinary();

  return {
    defaultCwd,
    density: "comfortable",
    expandThinking: false,
    enterToSend: true,
    defaultModel: "gemini-4-neon",
    defaultEffort: "high",
    defaultMode: "default",
    defaultOrchestrator: readCliOrchestratorDefaults(opts),
    compactThreshold: 80,
    sandbox: readCliSandboxDefault(opts),
    cliToolPermission: "",
    useG1Credits: null,
    disableTelemetry: false,
    dangerouslySkipPermissions: false,
    syncGlobalCustomizations: false,
    nonWorkspaceFiles: "ask",
    internetPolicy: "allow",
    allowlist: ["command(git status)", "command(npm test)", "read_file(src/)"],
    agyBin: resolveAgyBinary(),
    processPerSession: true,
    opencodeEnabled: isExecutableFile(resolvedOpenCodeBin),
    opencodeBin: resolvedOpenCodeBin,
    opencodeDefaultModel: "",
    opencodeLastModel: "",
    opencodePinnedModels: [],
    opencodeRecentModels: [],
    quotatrackerUrl: "http://127.0.0.1:5001",
    quotatrackerPassword: "",
    quotaTtl: "600",
    pricingMode: legacyMode,
    collapsedProjects: normalizeCollapsedProjects(legacy?.collapsed_projects, { strict: false }),
    collapsedNicknames: normalizeCollapsedNicknames(legacy?.collapsed_nicknames, { strict: false }),
    gemini5hCapUsd: posOr(legacy?.gemini_5h_cap_usd, 100.0),
    geminiWeeklyCapUsd: posOr(legacy?.gemini_weekly_cap_usd, 160.0),
    claudeWeeklyCapUsd: optPos(legacy?.claude_weekly_cap_usd),
    defaultProjectsDir: "",
    scratchRetentionDays: 0,
    chatCleanRetentionDays: 0,
    protectUnarchivedOnClean: true,
    autoArchiveDays: 0,
  };
}

function sanitizeStringList(rawList, maxItems = Infinity) {
  const cleaned = [];
  const seen = new Set();
  for (const item of rawList) {
    if (typeof item !== "string") continue;
    const s = item.trim();
    if (s && !seen.has(s)) {
      seen.add(s);
      cleaned.push(s);
      if (cleaned.length >= maxItems) break;
    }
  }
  return cleaned;
}

function sanitizeConfig(raw, base, { strictUsage = false } = {}) {
  const out = { ...base };
  if (!raw || typeof raw !== "object") return out;

  if (typeof raw.defaultCwd === "string" && raw.defaultCwd.trim()) {
    out.defaultCwd = expandHome(raw.defaultCwd);
  }
  if (raw.density === "comfortable" || raw.density === "compact") {
    out.density = raw.density;
  }
  if (typeof raw.expandThinking === "boolean") {
    out.expandThinking = raw.expandThinking;
  }
  if (typeof raw.enterToSend === "boolean") {
    out.enterToSend = raw.enterToSend;
  }
  if (typeof raw.defaultModel === "string" && raw.defaultModel.trim()) {
    out.defaultModel = raw.defaultModel.trim();
  }
  if (typeof raw.defaultEffort === "string" && raw.defaultEffort.trim()) {
    out.defaultEffort = raw.defaultEffort.trim();
  } else if (out.defaultModel !== "orchestrator" && DEFAULT_EFFORT_BY_MODEL[out.defaultModel]) {
    out.defaultEffort = clampEffortForModel(out.defaultModel, DEFAULT_EFFORT_BY_MODEL[out.defaultModel]) || out.defaultEffort;
  }
  if (
    raw.defaultMode === "default" ||
    raw.defaultMode === "accept-edits" ||
    raw.defaultMode === "plan" ||
    raw.defaultMode === "turbo"
  ) {
    out.defaultMode = raw.defaultMode;
  }
  if (raw.defaultOrchestrator && typeof raw.defaultOrchestrator === "object") {
    const cliOrch = readCliOrchestratorDefaults();
    const baseOrch = base.defaultOrchestrator || cliOrch;
    const sanitizeSubRole = (roleRaw, fallbackRole) => {
      let parsed = null;
      if (typeof roleRaw === "string") {
        parsed = parseModelSpec(roleRaw);
      } else if (roleRaw && typeof roleRaw === "object") {
        const baseSpec = parseModelSpec(roleRaw.model);
        parsed = { model: baseSpec.model, effort: roleRaw.effort ?? baseSpec.effort };
      }
      const fbModel = fallbackRole?.model || "gemini-4-neon";
      const model =
        parsed?.model && !isPresetModelId(parsed.model) && parsed.model !== "orchestrator"
          ? parsed.model
          : fbModel;
      const effort = clampEffortForModel(
        model,
        parsed?.effort ?? (model === fbModel ? fallbackRole?.effort : "high"),
      );
      return { model, effort };
    };
    out.defaultOrchestrator = {
      planner: sanitizeSubRole(raw.defaultOrchestrator.planner, baseOrch.planner),
      executor: sanitizeSubRole(raw.defaultOrchestrator.executor, baseOrch.executor),
    };
  }
  if (raw.compactThreshold !== undefined) {
    const n = Number(raw.compactThreshold);
    if (Number.isFinite(n)) {
      out.compactThreshold = Math.max(50, Math.min(95, Math.round(n)));
    }
  }
  if (typeof raw.sandbox === "boolean") {
    out.sandbox = raw.sandbox;
  }
  if (raw.cliToolPermission === "" || CLI_TOOL_PERMISSIONS.includes(raw.cliToolPermission)) {
    out.cliToolPermission = raw.cliToolPermission;
  }
  if (raw.useG1Credits === null) {
    out.useG1Credits = null;
  } else if (typeof raw.useG1Credits === "boolean") {
    out.useG1Credits = raw.useG1Credits;
  }
  if (typeof raw.disableTelemetry === "boolean") {
    out.disableTelemetry = raw.disableTelemetry;
  }
  if (typeof raw.dangerouslySkipPermissions === "boolean") {
    out.dangerouslySkipPermissions = raw.dangerouslySkipPermissions;
  }
  if (typeof raw.syncGlobalCustomizations === "boolean") {
    out.syncGlobalCustomizations = raw.syncGlobalCustomizations;
  }
  if (raw.nonWorkspaceFiles === "ask" || raw.nonWorkspaceFiles === "allow" || raw.nonWorkspaceFiles === "deny") {
    out.nonWorkspaceFiles = raw.nonWorkspaceFiles;
  }
  if (raw.internetPolicy === "ask" || raw.internetPolicy === "allow" || raw.internetPolicy === "deny") {
    out.internetPolicy = raw.internetPolicy;
  }
  if (Array.isArray(raw.allowlist)) {
    out.allowlist = sanitizeStringList(raw.allowlist);
  }
  if (typeof raw.agyBin === "string" && raw.agyBin.trim()) {
    out.agyBin = raw.agyBin.trim();
  }
  if (typeof raw.processPerSession === "boolean") {
    out.processPerSession = raw.processPerSession;
  }
  if (typeof raw.opencodeEnabled === "boolean") {
    out.opencodeEnabled = raw.opencodeEnabled;
  }
  if (typeof raw.opencodeBin === "string" && raw.opencodeBin.trim()) {
    const trimmedBin = raw.opencodeBin.trim();
    out.opencodeBin =
      trimmedBin === "~" || trimmedBin.startsWith("~/") || trimmedBin.startsWith("~\\")
        ? expandHome(trimmedBin)
        : trimmedBin;
  }
  if (typeof raw.opencodeDefaultModel === "string") {
    out.opencodeDefaultModel = raw.opencodeDefaultModel.trim();
  }
  if (typeof raw.opencodeLastModel === "string") {
    out.opencodeLastModel = raw.opencodeLastModel.trim();
  }
  if (Array.isArray(raw.opencodePinnedModels)) {
    out.opencodePinnedModels = sanitizeStringList(raw.opencodePinnedModels, 50);
  }
  if (Array.isArray(raw.opencodeRecentModels)) {
    out.opencodeRecentModels = sanitizeStringList(raw.opencodeRecentModels, 8);
  }
  if (typeof raw.quotatrackerUrl === "string" && raw.quotatrackerUrl.trim()) {
    const u = new URL(raw.quotatrackerUrl.trim());
    if (u.protocol !== "http:" && u.protocol !== "https:") {
      throw new Error("QuotaTracker URL must use http or https");
    }
    out.quotatrackerUrl = u.toString().replace(/\/+$/, "");
  }
  if (raw.clearQuotatrackerPassword === true) {
    out.quotatrackerPassword = "";
  } else if (typeof raw.quotatrackerPassword === "string" && raw.quotatrackerPassword.length > 0) {
    out.quotatrackerPassword = raw.quotatrackerPassword;
  }
  if (raw.quotaTtl !== undefined) {
    const ttl = String(raw.quotaTtl).trim();
    if (["0", "300", "600", "1800", "3600"].includes(ttl) || /^\d+$/.test(ttl)) {
      out.quotaTtl = ttl;
    }
  }

  for (const [camelKey, snakeKey] of [
    ["gemini5hCapUsd", "gemini_5h_cap_usd"],
    ["geminiWeeklyCapUsd", "gemini_weekly_cap_usd"],
  ]) {
    const hasCamel = Object.hasOwn(raw, camelKey);
    const hasSnake = Object.hasOwn(raw, snakeKey);
    if (hasCamel || hasSnake) {
      const valRaw = hasCamel ? raw[camelKey] : raw[snakeKey];
      const num = typeof valRaw === "boolean" || valRaw === "" || valRaw === null ? NaN : Number(valRaw);
      if (!Number.isFinite(num) || num <= 0) {
        if (strictUsage) {
          throw badConfigError(
            !Number.isFinite(num)
              ? `${snakeKey} must be a positive number`
              : `${snakeKey} must be greater than 0`,
          );
        }
      } else {
        out[camelKey] = Math.round(num * 10000) / 10000;
      }
    }
  }

  if (Object.hasOwn(raw, "claudeWeeklyCapUsd") || Object.hasOwn(raw, "claude_weekly_cap_usd")) {
    const valRaw = Object.hasOwn(raw, "claudeWeeklyCapUsd")
      ? raw.claudeWeeklyCapUsd
      : raw.claude_weekly_cap_usd;
    if (valRaw === null || valRaw === "") {
      out.claudeWeeklyCapUsd = null;
    } else {
      const num = typeof valRaw === "boolean" ? NaN : Number(valRaw);
      if (!Number.isFinite(num) || num <= 0) {
        if (strictUsage) {
          throw badConfigError(
            !Number.isFinite(num)
              ? "claude_weekly_cap_usd must be a positive number or null"
              : "claude_weekly_cap_usd must be greater than 0",
          );
        }
      } else {
        out.claudeWeeklyCapUsd = Math.round(num * 10000) / 10000;
      }
    }
  }

  if (Object.hasOwn(raw, "pricingMode") || Object.hasOwn(raw, "pricing_mode")) {
    const mode = Object.hasOwn(raw, "pricingMode") ? raw.pricingMode : raw.pricing_mode;
    if (mode === "auto" || mode === "intro" || mode === "standard") {
      out.pricingMode = mode;
    } else if (strictUsage) {
      throw badConfigError("pricing_mode must be 'auto', 'intro', or 'standard'");
    }
  }

  if (Object.hasOwn(raw, "collapsedProjects") || Object.hasOwn(raw, "collapsed_projects")) {
    const valRaw = Object.hasOwn(raw, "collapsedProjects")
      ? raw.collapsedProjects
      : raw.collapsed_projects;
    out.collapsedProjects = normalizeCollapsedProjects(valRaw, { strict: strictUsage });
  }

  if (Object.hasOwn(raw, "collapsedNicknames") || Object.hasOwn(raw, "collapsed_nicknames")) {
    const valRaw = Object.hasOwn(raw, "collapsedNicknames")
      ? raw.collapsedNicknames
      : raw.collapsed_nicknames;
    out.collapsedNicknames = normalizeCollapsedNicknames(valRaw, { strict: strictUsage });
  }

  if (Object.hasOwn(raw, "defaultProjectsDir")) {
    if (raw.defaultProjectsDir === "" || raw.defaultProjectsDir === null) {
      out.defaultProjectsDir = "";
    } else if (typeof raw.defaultProjectsDir === "string" && raw.defaultProjectsDir.trim()) {
      out.defaultProjectsDir = expandHome(raw.defaultProjectsDir);
    }
  }
  for (const daysKey of ["scratchRetentionDays", "chatCleanRetentionDays", "autoArchiveDays"]) {
    if (Object.hasOwn(raw, daysKey)) {
      const n = Number(raw[daysKey]);
      if (Number.isFinite(n) && n >= 0) {
        out[daysKey] = Math.min(3650, Math.floor(n));
      }
    }
  }
  if (typeof raw.protectUnarchivedOnClean === "boolean") {
    out.protectUnarchivedOnClean = raw.protectUnarchivedOnClean;
  }

  return out;
}

export function loadConfig(opts = {}) {
  const defaults = getDefaultConfig(opts);
  const cfgPath = path.join(getConfigDir(opts), "config.json");
  try {
    const raw = fs.readFileSync(cfgPath, "utf8");
    const parsed = JSON.parse(raw);
    return sanitizeConfig(parsed, defaults);
  } catch (err) {
    if (err.code === "ENOENT") return defaults;
    return defaults;
  }
}

export function saveConfig(patch, opts = {}) {
  const current = loadConfig(opts);
  const next = sanitizeConfig(patch, current, { strictUsage: Boolean(opts?.strictUsage) });
  const cfgPath = path.join(getConfigDir(opts), "config.json");
  atomicWriteFileSync(cfgPath, JSON.stringify(next, null, 2) + "\n", 0o600);
  return next;
}

export function resetConfig(opts = {}) {
  const defaults = getDefaultConfig(opts);
  const cfgPath = path.join(getConfigDir(opts), "config.json");
  atomicWriteFileSync(cfgPath, JSON.stringify(defaults, null, 2) + "\n", 0o600);
  return defaults;
}

export function toPublicConfig(cfg, opts = {}) {
  const { quotatrackerPassword, ...rest } = cfg;
  return {
    ...rest,
    defaultCwdDisplay: contractHome(cfg.defaultCwd),
    hasQuotatrackerPassword: Boolean(quotatrackerPassword || process.env.QUOTATRACKER_PASSWORD),
    cliOrchestratorDefaults: readCliOrchestratorDefaults(opts),
    cliSettings: readCliSettingsSnapshot(opts),
    opencodeDetected: isExecutableFile(resolveOpenCodeBinary(cfg.opencodeBin)),
  };
}

export const SHARED_SETTINGS_KEYS = [
  "density",
  "expandThinking",
  "enterToSend",
  "defaultModel",
  "defaultEffort",
  "defaultMode",
  "defaultOrchestrator",
  "compactThreshold",
  "cliToolPermission",
  "useG1Credits",
  "disableTelemetry",
  "dangerouslySkipPermissions",
  "nonWorkspaceFiles",
  "internetPolicy",
  "allowlist",
  "opencodeDefaultModel",
  "opencodePinnedModels",
  "opencodeRecentModels",
  "quotaTtl",
  "pricingMode",
  "collapsedProjects",
  "collapsedNicknames",
  "gemini5hCapUsd",
  "geminiWeeklyCapUsd",
  "claudeWeeklyCapUsd",
];

/** Return only user preference keys safe to auto-sync Hub -> Spokes (never machine paths/binaries). */
export function extractSharedSettings(cfg = {}) {
  const out = {};
  if (!cfg || typeof cfg !== "object") return out;
  for (const key of SHARED_SETTINGS_KEYS) {
    if (cfg[key] !== undefined) {
      out[key] = structuredClone(cfg[key]);
    }
  }
  return out;
}
