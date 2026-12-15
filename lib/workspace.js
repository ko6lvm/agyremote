import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { contractHome, expandHome } from "./config.js";
import { pickModelRates } from "./pricing.js";
import { isEphemeralTempPath, isWithinDir, pathLookupKey, uriToFsPath } from "./projects.js";

export { pickModelRates };

const execFileAsync = promisify(execFile);

const SKIP_DIRS = new Set([".git", "node_modules", "__pycache__", ".venv", ".next", "dist"]);
const MAX_READ_BYTES = 512 * 1024;
const MAX_UNTRACKED_DIFF_BYTES = 200 * 1024;
export const MAX_RAW_IMAGE_BYTES = 20 * 1024 * 1024;
export const IMAGE_MIME_BY_EXT = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".svg": "image/svg+xml",
  ".bmp": "image/bmp",
  ".ico": "image/x-icon",
};

const transcriptCache = new Map();
const breakdownCache = new Map();
const BREAKDOWN_CACHE_MAX = 24;

function resolveSessionLogPath(brainDir, { preferFull = false } = {}) {
  if (!brainDir) return { logPath: null, st: null };
  const logsDir = path.join(brainDir, ".system_generated", "logs");
  const candidates = preferFull
    ? [path.join(logsDir, "transcript_full.jsonl"), path.join(logsDir, "transcript.jsonl")]
    : [path.join(logsDir, "transcript.jsonl"), path.join(logsDir, "transcript_full.jsonl")];
  for (const cand of candidates) {
    try {
      const st = fs.statSync(cand);
      if (st.isFile()) return { logPath: cand, st };
    } catch {
      // Try next candidate
    }
  }
  return { logPath: null, st: null };
}

export function getBrainSessionDir(sessionId, { geminiRoot } = {}) {
  if (!sessionId || !/^[a-zA-Z0-9._-]+$/.test(String(sessionId))) return null;
  const root = geminiRoot || path.join(os.homedir(), ".gemini", "antigravity-cli");
  return path.join(root, "brain", String(sessionId));
}

export function resolveContained(rootDir, relPath = "") {
  if (typeof relPath !== "string" || relPath.includes("\0")) {
    const err = new Error("Invalid path");
    err.statusCode = 400;
    throw err;
  }
  if (/^[a-zA-Z]:/.test(relPath) || /^\\\\/.test(relPath)) {
    const err = new Error("Absolute paths not permitted");
    err.statusCode = 403;
    throw err;
  }
  const cleanRel = relPath.replace(/^[/\\]+/, "");
  if (
    (path.isAbsolute(relPath) && !cleanRel) ||
    /^[a-zA-Z]:/.test(cleanRel) ||
    path.win32.isAbsolute(cleanRel)
  ) {
    const err = new Error("Absolute paths not permitted");
    err.statusCode = 403;
    throw err;
  }

  let realRoot;
  try {
    realRoot = fs.realpathSync(rootDir);
  } catch (e) {
    const err = new Error(`Workspace root not found: ${e.message}`);
    err.statusCode = 404;
    throw err;
  }

  const candidate = cleanRel ? path.resolve(realRoot, cleanRel) : realRoot;
  if (!isWithinDir(candidate, realRoot)) {
    const err = new Error("Path escapes workspace root");
    err.statusCode = 403;
    throw err;
  }

  let realTarget;
  try {
    realTarget = fs.realpathSync(candidate);
  } catch (e) {
    const err = new Error(e.code === "ENOENT" ? "File not found" : e.message);
    err.statusCode = e.code === "ENOENT" ? 404 : 400;
    throw err;
  }

  if (!isWithinDir(realTarget, realRoot)) {
    const err = new Error("Symlink target escapes workspace root");
    err.statusCode = 403;
    throw err;
  }

  return {
    realRoot,
    realTarget,
    relPath: path.relative(realRoot, realTarget).replace(/\\/g, "/"),
  };
}

function resolveHomeDir(homeDir) {
  if (!homeDir) return fs.realpathSync(os.homedir());
  const abs = path.resolve(homeDir);
  try {
    return fs.realpathSync(abs);
  } catch {
    return abs;
  }
}

function resolveDotGeminiDir(effectiveHome, geminiRoot = null) {
  if (geminiRoot) {
    const resolvedRoot = path.resolve(geminiRoot);
    if (path.basename(resolvedRoot) === "antigravity-cli") {
      return path.dirname(resolvedRoot);
    }
  }
  return path.join(effectiveHome, ".gemini");
}

const SKILL_NAME_RE = /^[a-zA-Z][a-zA-Z0-9_-]*$/;
const MAX_SKILL_HEADER_BYTES = 16 * 1024;
const MAX_SKILL_DESC_CHARS = 180;

function unquoteYamlScalar(raw) {
  const s = String(raw || "").trim();
  if (s.length >= 2) {
    if (s.startsWith('"') && s.endsWith('"')) {
      return s.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, "\\");
    }
    if (s.startsWith("'") && s.endsWith("'")) {
      return s.slice(1, -1).replace(/''/g, "'");
    }
  }
  return s;
}

/** Parse YAML frontmatter (`name`, `description`) from a SKILL.md string. */
export function parseSkillFrontmatter(markdownText, fallbackName = "") {
  const text = String(markdownText || "").replace(/^\uFEFF/, "");
  const fmMatch = /^---[ \t]*(?:\r?\n)([\s\S]*?)(?:\r?\n)---(?:[ \t]*(?:\r?\n|$))/.exec(text);
  const fields = new Map();

  if (fmMatch) {
    const lines = fmMatch[1].split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line.trim() || /^\s*#/.test(line)) continue;
      const kv = /^([a-zA-Z0-9_-]+)[ \t]*:[ \t]*(.*)$/.exec(line);
      if (!kv) continue;
      const key = kv[1].toLowerCase();
      const rawVal = kv[2].trim();

      if (/^[>|][+-]?$/.test(rawVal)) {
        const blockLines = [];
        let j = i + 1;
        for (; j < lines.length; j++) {
          const nxt = lines[j];
          if (nxt.trim() === "" || /^[ \t]+/.test(nxt)) {
            blockLines.push(nxt.trim());
          } else {
            break;
          }
        }
        i = j - 1;
        if (key === "name" || key === "description") {
          fields.set(key, blockLines.filter(Boolean).join(" ").replace(/\s+/g, " ").trim());
        }
      } else if (key === "name" || key === "description") {
        fields.set(key, unquoteYamlScalar(rawVal));
      }
    }
  }

  const rawName = (fields.get("name") || String(fallbackName || ""))
    .trim()
    .replace(/^["']|["']$/g, "")
    .trim();
  if (!rawName || !SKILL_NAME_RE.test(rawName)) {
    return null;
  }

  let cleanDesc = String(fields.get("description") || "")
    .replace(/\s+/g, " ")
    .trim();
  if (cleanDesc.length > MAX_SKILL_DESC_CHARS) {
    cleanDesc = `${cleanDesc.slice(0, MAX_SKILL_DESC_CHARS - 3).trimEnd()}...`;
  }

  return { name: rawName, desc: cleanDesc };
}

function readSkillHeaderUtf8(filePath) {
  const fd = fs.openSync(filePath, "r");
  try {
    const buf = Buffer.allocUnsafe(MAX_SKILL_HEADER_BYTES);
    const bytesRead = fs.readSync(fd, buf, 0, MAX_SKILL_HEADER_BYTES, 0);
    return buf.subarray(0, bytesRead).toString("utf8");
  } finally {
    fs.closeSync(fd);
  }
}

function walkWorkspaceAncestors(cwd, effectiveHome) {
  if (typeof cwd !== "string" || !cwd.trim()) return { wsCur: "", ancestors: [] };
  const expanded = expandWithHome(cwd, effectiveHome);
  let wsCur = "";
  try {
    const st = fs.statSync(expanded);
    if (st.isDirectory()) wsCur = fs.realpathSync(expanded);
  } catch {
    wsCur = "";
  }
  if (!wsCur) return { wsCur: "", ancestors: [] };
  const ancestors = [];
  let cur = wsCur;
  for (let depth = 0; depth < 12 && cur; depth++) {
    ancestors.push(cur);
    try {
      if (fs.existsSync(path.join(cur, ".git"))) break;
    } catch {
      // Ignore unreadable .git check
    }
    if (cur === effectiveHome) break;
    const parent = path.dirname(cur);
    if (!parent || parent === cur) break;
    cur = parent;
  }
  return { wsCur, ancestors };
}

const RULE_ROOT_NAMES = [".agents", ".agent", "_agents", "_agent"];

/** Discover global and workspace rule files (`GEMINI.md`, `AGENTS.md`, `.agents/rules/*.md`) read-only. */
export function discoverRuleFiles({ cwd = "", homeDir = null, geminiRoot = null, isAgy = true } = {}) {
  const effectiveHome = resolveHomeDir(homeDir);
  const dotGeminiDir = resolveDotGeminiDir(effectiveHome, geminiRoot);
  const out = [];
  const seenReal = new Set();

  const tryPushRule = (candidatePath, kind, wsCur = "") => {
    let st;
    try {
      st = fs.statSync(candidatePath);
      if (!st.isFile()) return;
    } catch {
      return;
    }
    let realPath;
    try {
      realPath = fs.realpathSync(candidatePath);
    } catch {
      realPath = path.resolve(candidatePath);
    }
    if (seenReal.has(realPath)) return;
    seenReal.add(realPath);

    let filePath = "";
    let fileSource = "";
    let label = "";
    if (wsCur) {
      const relFromWs = path.relative(wsCur, realPath);
      if (relFromWs && !relFromWs.startsWith("..") && !path.isAbsolute(relFromWs)) {
        filePath = relFromWs.replace(/\\/g, "/");
        fileSource = "workspace";
        label = filePath;
      }
    }
    if (!label) {
      label = contractWithHome(candidatePath, effectiveHome);
      filePath = realPath;
      fileSource = "external";
    }
    out.push({
      label,
      kind,
      meta: estimateTokensFromBytes(st.size),
      ...(filePath ? { filePath, source: fileSource } : {}),
    });
  };

  if (isAgy) {
    for (const globalPath of [
      path.join(dotGeminiDir, "config", "GEMINI.md"),
      path.join(dotGeminiDir, "GEMINI.md"),
    ]) {
      tryPushRule(globalPath, "Global rules");
    }
  }

  const { wsCur, ancestors } = walkWorkspaceAncestors(cwd, effectiveHome);
  if (wsCur) {
    const standaloneNames = isAgy ? ["AGENTS.md", "GEMINI.md"] : ["AGENTS.md"];
    for (const dir of ancestors) {
      for (const fname of standaloneNames) {
        tryPushRule(path.join(dir, fname), "Workspace rules", wsCur);
      }
      if (!isAgy) continue;
      for (const rootName of RULE_ROOT_NAMES) {
        const rulesDir = path.join(dir, rootName, "rules");
        let entries;
        try {
          entries = fs
            .readdirSync(rulesDir, { withFileTypes: true })
            .filter((ent) => !ent.name.startsWith(".") && ent.name.endsWith(".md"))
            .sort((a, b) => a.name.localeCompare(b.name));
        } catch {
          continue;
        }
        for (const ent of entries) {
          tryPushRule(path.join(rulesDir, ent.name), "Workspace rules", wsCur);
        }
      }
    }
  }

  return out;
}

/** Discover workspace, global, and plugin Antigravity skills read-only. */
export function discoverSkillCommands({ cwd = "", homeDir = null, geminiRoot = null } = {}) {
  const effectiveHome = resolveHomeDir(homeDir);
  const dotGeminiDir = resolveDotGeminiDir(effectiveHome, geminiRoot);
  const dirs = [];

  const { ancestors: wsAncestors } = walkWorkspaceAncestors(cwd, effectiveHome);
  for (const dir of wsAncestors) {
    for (const rootName of RULE_ROOT_NAMES) {
      dirs.push({ dir: path.join(dir, rootName, "skills"), scope: "workspace" });
    }
  }

  dirs.push(
    { dir: path.join(dotGeminiDir, "config", "skills"), scope: "global" },
    { dir: path.join(dotGeminiDir, "antigravity-cli", "skills"), scope: "global" },
    { dir: path.join(dotGeminiDir, "skills"), scope: "global" },
  );

  const pluginsDir = path.join(dotGeminiDir, "config", "plugins");
  try {
    const pluginEnts = fs
      .readdirSync(pluginsDir, { withFileTypes: true })
      .filter((ent) => !ent.name.startsWith("."))
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const ent of pluginEnts) {
      const pPath = path.join(pluginsDir, ent.name);
      try {
        if (fs.statSync(pPath).isDirectory()) {
          dirs.push({ dir: path.join(pPath, "skills"), scope: "plugin" });
        }
      } catch {
        // Ignore unreadable plugin dir
      }
    }
  } catch {
    // Absent
  }

  const seen = new Map();
  for (const { dir, scope } of dirs) {
    let entries;
    try {
      entries = fs
        .readdirSync(dir, { withFileTypes: true })
        .filter((ent) => !ent.name.startsWith("."))
        .sort((a, b) => a.name.localeCompare(b.name));
    } catch {
      continue;
    }

    for (const ent of entries) {
      const skillMd = path.join(dir, ent.name, "SKILL.md");
      try {
        if (!fs.statSync(skillMd).isFile()) continue;
        const header = readSkillHeaderUtf8(skillMd);
        const parsed = parseSkillFrontmatter(header, ent.name);
        if (!parsed) continue;
        const cmdName = `/${parsed.name}`;
        const key = cmdName.toLowerCase();
        if (!seen.has(key)) {
          seen.set(key, { name: cmdName, desc: parsed.desc, scope });
        }
      } catch {
        // Skip unreadable or broken skill entries
      }
    }
  }

  return [...seen.values()].sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
  );
}

function expandWithHome(rawPath, homeReal) {
  if (typeof rawPath !== "string") return "";
  const trimmed = rawPath.trim();
  if (!trimmed) return "";
  if (trimmed === "~") return homeReal;
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return path.join(homeReal, trimmed.slice(2));
  }
  return path.resolve(trimmed);
}

function contractWithHome(absPath, homeReal) {
  return contractHome(absPath, { homeDir: homeReal });
}

export function listWorkspaces(cfg, sessions = [], opts = {}) {
  const effectiveHome = opts?.homeDir ? resolveHomeDir(opts.homeDir) : os.homedir();
  const seen = new Map();
  const hiddenSet = new Set();
  for (const hp of Array.isArray(opts?.hiddenPaths) || opts?.hiddenPaths instanceof Set ? opts.hiddenPaths : []) {
    const k = pathLookupKey(hp);
    if (k) hiddenSet.add(k);
  }
  const addPath = (rawPath, { skipEphemeralTemp = false, checkHidden = false } = {}) => {
    if (!rawPath || typeof rawPath !== "string") return;
    const expanded = expandWithHome(rawPath, effectiveHome);
    if (skipEphemeralTemp && isEphemeralTempPath(expanded, [effectiveHome])) return;
    try {
      const st = fs.statSync(expanded);
      if (!st.isDirectory()) return;
      const canonical = fs.realpathSync(expanded);
      if (skipEphemeralTemp && isEphemeralTempPath(canonical, [effectiveHome])) return;
      if (checkHidden && hiddenSet.has(pathLookupKey(canonical))) return;
      if (!seen.has(canonical)) {
        seen.set(canonical, { path: canonical, label: contractWithHome(canonical, effectiveHome) });
      }
    } catch {
      // Skip non-existent directories
    }
  };

  for (const rp of Array.isArray(opts?.registeredPaths) ? opts.registeredPaths : []) {
    if (rp) addPath(rp);
  }

  if (cfg?.defaultCwd) addPath(cfg.defaultCwd, { checkHidden: true });

  for (const s of sessions) {
    if (s?.cwd) addPath(s.cwd, { skipEphemeralTemp: true, checkHidden: true });
  }

  for (const extra of Array.isArray(opts?.extraPaths) ? opts.extraPaths : []) {
    if (extra) addPath(extra);
  }

  return [...seen.values()].sort((a, b) => a.label.localeCompare(b.label));
}

/**
 * Safely browse immediate child directories inside `homeDir` (excluding `~/.gemini`)
 * for the explicit "Add Project" folder picker.
 */
export function listSubdirectories(rawDir = "", { homeDir } = {}) {
  const homeReal = resolveHomeDir(homeDir);
  const geminiDir = path.join(homeReal, ".gemini");
  const trimmed = typeof rawDir === "string" ? rawDir.trim() : "";
  const expanded = trimmed ? expandWithHome(trimmed, homeReal) : homeReal;

  if (!isWithinDir(expanded, homeReal)) {
    const err = new Error("Directory must be inside your home folder");
    err.statusCode = 403;
    throw err;
  }
  if (isWithinDir(expanded, geminiDir)) {
    const err = new Error("Cannot browse inside ~/.gemini");
    err.statusCode = 403;
    throw err;
  }

  let realDir;
  try {
    const st = fs.statSync(expanded);
    if (!st.isDirectory()) {
      const err = new Error("Path is not a directory");
      err.statusCode = 400;
      throw err;
    }
    realDir = fs.realpathSync(expanded);
  } catch (e) {
    if (e?.statusCode) throw e;
    const err = new Error(e?.code === "ENOENT" ? "Directory not found" : e?.message || "Invalid directory");
    err.statusCode = e?.code === "ENOENT" ? 404 : 400;
    throw err;
  }

  if (!isWithinDir(realDir, homeReal)) {
    const err = new Error("Directory target escapes home folder");
    err.statusCode = 403;
    throw err;
  }
  if (isWithinDir(realDir, geminiDir)) {
    const err = new Error("Cannot browse inside ~/.gemini");
    err.statusCode = 403;
    throw err;
  }

  let entries;
  try {
    entries = fs.readdirSync(realDir, { withFileTypes: true });
  } catch (e) {
    const err = new Error(e?.message || "Failed to read directory");
    err.statusCode = 400;
    throw err;
  }

  const dirs = [];
  for (const ent of entries) {
    if (!ent?.name || ent.name.startsWith(".")) continue;
    const childPath = path.join(realDir, ent.name);
    let childReal;
    try {
      const cst = fs.statSync(childPath);
      if (!cst.isDirectory()) continue;
      childReal = fs.realpathSync(childPath);
    } catch {
      continue;
    }
    if (!isWithinDir(childReal, homeReal) || isWithinDir(childReal, geminiDir)) continue;
    let hasGit = false;
    try {
      hasGit = fs.existsSync(path.join(childReal, ".git"));
    } catch {
      hasGit = false;
    }
    dirs.push({
      name: ent.name,
      path: childReal,
      label: contractWithHome(childReal, homeReal),
      hasGit,
    });
  }
  dirs.sort((a, b) => a.name.localeCompare(b.name));

  const parentCand = realDir === homeReal ? null : path.dirname(realDir);
  const parentPath = parentCand && isWithinDir(parentCand, homeReal) ? parentCand : null;

  return {
    currentPath: realDir,
    displayPath: contractWithHome(realDir, homeReal),
    parentPath,
    parentDisplayPath: parentPath ? contractWithHome(parentPath, homeReal) : null,
    dirs,
  };
}

export async function createWorkspaceFolder(
  { parentDir, name, initGit = false } = {},
  { homeDir } = {},
) {
  const homeReal = resolveHomeDir(homeDir);
  const geminiDir = path.join(homeReal, ".gemini");

  const cleanName = typeof name === "string" ? name.trim() : "";
  if (!cleanName) {
    const err = new Error("Folder name is required");
    err.statusCode = 400;
    throw err;
  }
  if (cleanName.length > 120) {
    const err = new Error("Folder name must be 120 characters or fewer");
    err.statusCode = 400;
    throw err;
  }
  if (cleanName === "." || cleanName === "..") {
    const err = new Error("Invalid folder name");
    err.statusCode = 400;
    throw err;
  }
  if (cleanName.includes("/") || cleanName.includes("\\") || /[\x00-\x1f\x7f]/.test(cleanName)) {
    const err = new Error("Folder name cannot contain path separators or control characters");
    err.statusCode = 400;
    throw err;
  }

  const defaultProjectsDir = path.join(homeReal, "Projects");
  const rawParent =
    typeof parentDir === "string" && parentDir.trim() ? parentDir.trim() : defaultProjectsDir;
  if (rawParent.includes("\0")) {
    const err = new Error("Invalid parent directory");
    err.statusCode = 400;
    throw err;
  }

  const resolvedParent = expandWithHome(rawParent, homeReal);
  if (!isWithinDir(resolvedParent, homeReal)) {
    const err = new Error("Parent directory must be inside your home directory");
    err.statusCode = 403;
    throw err;
  }
  if (isWithinDir(resolvedParent, geminiDir)) {
    const err = new Error("Cannot create folders inside ~/.gemini");
    err.statusCode = 403;
    throw err;
  }

  let parentReal;
  try {
    parentReal = fs.realpathSync(resolvedParent);
  } catch (e) {
    if (e?.code === "ENOENT" && resolvedParent === defaultProjectsDir) {
      try {
        fs.mkdirSync(defaultProjectsDir, { recursive: false });
        parentReal = fs.realpathSync(defaultProjectsDir);
      } catch (mkErr) {
        const err = new Error(mkErr?.message || "Failed to initialize ~/Projects");
        err.statusCode = 400;
        throw err;
      }
    } else if (e?.code === "ENOENT") {
      const err = new Error("Parent directory does not exist");
      err.statusCode = 404;
      throw err;
    } else {
      const err = new Error(e?.message || "Invalid parent directory");
      err.statusCode = 400;
      throw err;
    }
  }

  if (!isWithinDir(parentReal, homeReal)) {
    const err = new Error("Parent directory escapes home directory");
    err.statusCode = 403;
    throw err;
  }
  if (isWithinDir(parentReal, geminiDir)) {
    const err = new Error("Cannot create folders inside ~/.gemini");
    err.statusCode = 403;
    throw err;
  }

  let parentStat;
  try {
    parentStat = fs.statSync(parentReal);
  } catch (e) {
    const err = new Error(e?.message || "Invalid parent directory");
    err.statusCode = 400;
    throw err;
  }
  if (!parentStat.isDirectory()) {
    const err = new Error("Parent path is not a directory");
    err.statusCode = 400;
    throw err;
  }

  if (parentReal === homeReal && cleanName === ".gemini") {
    const err = new Error("Cannot create ~/.gemini");
    err.statusCode = 403;
    throw err;
  }

  const targetPath = path.join(parentReal, cleanName);
  if (!isWithinDir(targetPath, parentReal) || targetPath === parentReal) {
    const err = new Error("Invalid folder path");
    err.statusCode = 403;
    throw err;
  }

  let exists = false;
  try {
    fs.lstatSync(targetPath);
    exists = true;
  } catch (e) {
    if (e?.code !== "ENOENT") {
      const err = new Error(e?.message || "Cannot inspect target path");
      err.statusCode = 400;
      throw err;
    }
  }
  if (exists) {
    const err = new Error(`Folder already exists: ${contractWithHome(targetPath, homeReal)}`);
    err.statusCode = 409;
    throw err;
  }

  try {
    fs.mkdirSync(targetPath, { recursive: false });
  } catch (e) {
    const err = new Error(
      e?.code === "EEXIST"
        ? `Folder already exists: ${contractWithHome(targetPath, homeReal)}`
        : e?.message || "Failed to create folder",
    );
    err.statusCode = e?.code === "EEXIST" ? 409 : 400;
    throw err;
  }

  const realPath = fs.realpathSync(targetPath);
  let gitInitialized = false;
  let gitError = null;
  if (Boolean(initGit)) {
    try {
      await execFileAsync("git", ["init"], { cwd: realPath, timeout: 10_000 });
      gitInitialized = true;
    } catch (e) {
      gitError = (e?.stderr && String(e.stderr).trim()) || e?.message || "git init failed";
    }
  }

  return {
    path: realPath,
    label: contractWithHome(realPath, homeReal),
    name: path.basename(realPath),
    parentDir: parentReal,
    parentLabel: contractWithHome(parentReal, homeReal),
    gitInitialized,
    gitError,
  };
}

export function parseSessionTranscriptUsage(sessionId, opts = {}) {
  const brainDir = getBrainSessionDir(sessionId, opts);
  const empty = {
    available: false,
    calls: 0,
    checkpoints: 0,
    inputTokens: 0,
    cacheReadTokens: 0,
    uncachedInputTokens: 0,
    totalPromptTokens: 0,
    outputTokens: 0,
    lastActiveTokens: 0,
    estCostUsd: 0,
    lastModel: null,
  };
  const { logPath, st } = resolveSessionLogPath(brainDir, { preferFull: false });
  if (!logPath || !st) return empty;

  const hasExplicitNow = Number.isFinite(opts?.nowMs);
  const fallbackNowMs = hasExplicitNow ? opts.nowMs : Date.now();
  const sig = hasExplicitNow ? `${st.mtimeMs}:${st.size}:${opts.nowMs}` : `${st.mtimeMs}:${st.size}`;
  const cached = transcriptCache.get(logPath);
  if (cached && cached.sig === sig) {
    return cached.data;
  }

  let calls = 0;
  let checkpoints = 0;
  let inputTokens = 0;
  let cacheReadTokens = 0;
  let outputTokens = 0;
  let lastActiveTokens = 0;
  let estCostUsd = 0;
  let lastModel = null;
  const seenSteps = new Set();

  try {
    const raw = fs.readFileSync(logPath, "utf8");
    for (const line of raw.split("\n")) {
      if (!line.trim()) continue;
      let obj;
      try {
        obj = JSON.parse(line);
      } catch {
        continue;
      }
      if (obj.type !== "PLANNER_RESPONSE" && obj.type !== "CHECKPOINT") continue;
      if (obj.input_tokens == null && obj.cache_read_tokens == null && obj.output_tokens == null) {
        if (obj.model) lastModel = obj.model;
        continue;
      }
      if (obj.step_index !== undefined && obj.step_index !== null) {
        const stepSig = `${obj.step_index}|${obj.type}|${obj.created_at || obj.timestamp || ""}|${obj.input_tokens ?? ""}|${obj.output_tokens ?? ""}`;
        if (seenSteps.has(stepSig)) continue;
        seenSteps.add(stepSig);
      }

      calls++;
      if (obj.type === "CHECKPOINT") checkpoints++;
      const inp = Number(obj.input_tokens || 0);
      const cr = Number(obj.cache_read_tokens || 0);
      const out = Number(obj.output_tokens || 0);
      const mdl = obj.model || (obj.type === "CHECKPOINT" ? lastModel : "") || "";
      if (obj.model) lastModel = obj.model;

      inputTokens += inp;
      cacheReadTokens += cr;
      outputTokens += out;

      if (obj.type === "PLANNER_RESPONSE" && (inp || cr || out)) {
        lastActiveTokens = inp + cr + out;
      } else if (obj.type === "CHECKPOINT") {
        lastActiveTokens = out || Math.max(1, Math.round(String(obj.content || "").length / 4));
      }

      // In Antigravity transcript logs, input_tokens is already uncached input; cache_read_tokens is cached prefix.
      const uncached = Math.max(0, inp);
      const parsedTs = Date.parse(obj.created_at || obj.timestamp || "");
      const stepTsMs = Number.isFinite(parsedTs) ? parsedTs : fallbackNowMs;
      const rates = pickModelRates(mdl, stepTsMs);
      if (rates) {
        estCostUsd +=
          (uncached * rates.input + cr * rates.cacheRead + out * rates.output) / 1_000_000;
      }
    }
  } catch {
    return empty;
  }

  const data = {
    available: true,
    calls,
    checkpoints,
    inputTokens,
    cacheReadTokens,
    uncachedInputTokens: inputTokens,
    totalPromptTokens: inputTokens + cacheReadTokens,
    outputTokens,
    lastActiveTokens,
    estCostUsd: Math.round(estCostUsd * 100) / 100,
    lastModel,
  };
  transcriptCache.set(logPath, { sig, data });
  return data;
}

function summarizeConsumerLabel(toolName, rawArgs, cwd = "") {
  let args = {};
  if (rawArgs && typeof rawArgs === "object") {
    for (const [k, v] of Object.entries(rawArgs)) {
      if (typeof v === "string") {
        try {
          args[k] = JSON.parse(v);
        } catch {
          args[k] = v;
        }
      } else {
        args[k] = v;
      }
    }
  }
  const cleanName = String(toolName || "tool");
  if (args.Path && typeof args.Path === "string") {
    let p = args.Path;
    if (cwd && p.startsWith(cwd + path.sep)) p = p.slice(cwd.length + 1);
    else p = contractHome(p);
    if (p.length > 42) p = `…${p.slice(-41)}`;
    return `${cleanName} · ${p}`;
  }
  if (args.CommandLine && typeof args.CommandLine === "string") {
    const cmd = args.CommandLine.trim().replace(/\s+/g, " ");
    return `${cleanName} · ${cmd.length > 38 ? cmd.slice(0, 37) + "…" : cmd}`;
  }
  if (args.query && typeof args.query === "string") {
    const q = args.query.trim();
    return `${cleanName} · ${q.length > 36 ? q.slice(0, 35) + "…" : q}`;
  }
  return cleanName;
}

export function parseActiveContextBreakdown(
  sessionId,
  { usedTokens = 0, totalWindow = 1048576, cwd = "", geminiRoot } = {},
) {
  const win = totalWindow > 0 ? totalWindow : 1048576;
  const empty = {
    used: Math.max(0, Number(usedTokens || 0)),
    freeTokens: Math.max(0, win - Math.max(0, Number(usedTokens || 0))),
    breakdown: [],
    topConsumers: [],
    activeStepsCount: 0,
  };
  const brainDir = getBrainSessionDir(sessionId, { geminiRoot });
  const { logPath, st } = resolveSessionLogPath(brainDir, { preferFull: true });
  if (!logPath || !st) return empty;

  const cacheKey = `${logPath}:${st.mtimeMs}:${st.size}:${Number(usedTokens || 0)}:${win}`;
  if (breakdownCache.has(cacheKey)) {
    return breakdownCache.get(cacheKey);
  }

  let rows = [];
  try {
    const raw = fs.readFileSync(logPath, "utf8");
    for (const line of raw.split("\n")) {
      if (!line.trim()) continue;
      try {
        rows.push(JSON.parse(line));
      } catch {
        // Ignore malformed row
      }
    }
  } catch {
    return empty;
  }

  let startIdx = 0;
  for (let i = rows.length - 1; i >= 0; i--) {
    if (rows[i].type === "CHECKPOINT") {
      startIdx = i;
      break;
    }
  }

  const chars = {
    checkpoint: 0,
    user: 0,
    assistant: 0,
    thinking: 0,
    tool_calls: 0,
    tool_outputs: 0,
    system_msgs: 0,
  };
  const rawConsumers = [];
  let lastPlannerTokens = 0;
  let firstBasePromptTokens = null;
  let firstUserTok = 0;
  let activeStepsCount = 0;

  for (let i = startIdx; i < rows.length; i++) {
    const r = rows[i];
    activeStepsCount++;
    if (r.type === "CHECKPOINT") {
      const cLen = String(r.content || "").length;
      chars.checkpoint += cLen;
      if (cLen >= 400) {
        rawConsumers.push({ label: "Compaction checkpoint", kind: "checkpoint", tokens: Math.round(cLen / 4) });
      }
      continue;
    }
    if (r.type === "USER_INPUT") {
      const uLen = String(r.content || "").length;
      chars.user += uLen;
      if (firstBasePromptTokens === null) firstUserTok += Math.round(uLen / 4);
      if (uLen >= 1600) {
        const snippet = String(r.content || "")
          .replace(/<[^>]+>/g, " ")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 36);
        rawConsumers.push({
          label: snippet ? `User · ${snippet}…` : "User prompt",
          kind: "user",
          tokens: Math.round(uLen / 4),
        });
      }
      continue;
    }
    if (r.type === "SYSTEM_MESSAGE") {
      chars.system_msgs += String(r.content || "").length;
      continue;
    }
    if (r.type === "PLANNER_RESPONSE") {
      const inp = Number(r.input_tokens || 0);
      const cr = Number(r.cache_read_tokens || 0);
      const out = Number(r.output_tokens || 0);
      if (inp || cr || out) {
        lastPlannerTokens = inp + cr + out;
      }
      if (firstBasePromptTokens === null && (inp || cr)) {
        firstBasePromptTokens = inp + cr;
      }
      chars.assistant += String(r.content || "").length;
      chars.thinking += String(r.thinking || "").length;
      if (Array.isArray(r.tool_calls) && r.tool_calls.length) {
        chars.tool_calls += JSON.stringify(r.tool_calls).length;
        const generics = [];
        let j = i + 1;
        while (j < rows.length && generics.length < r.tool_calls.length) {
          if (rows[j].type === "GENERIC") {
            generics.push(rows[j]);
            j++;
          } else if (rows[j].type === "SYSTEM_MESSAGE") {
            chars.system_msgs += String(rows[j].content || "").length;
            j++;
          } else {
            break;
          }
        }
        i = j - 1;
        for (let k = 0; k < r.tool_calls.length; k++) {
          const tc = r.tool_calls[k];
          const gen = generics[k];
          const outLen = String(gen?.content || "").length;
          chars.tool_outputs += outLen;
          if (outLen >= 400) {
            rawConsumers.push({
              label: summarizeConsumerLabel(tc?.name, tc?.args, cwd),
              kind: tc?.name || "tool",
              tokens: Math.round(outLen / 4),
            });
          }
        }
      }
      continue;
    }
    if (r.type === "GENERIC") {
      const gLen = String(r.content || "").length;
      chars.tool_outputs += gLen;
      if (gLen >= 400) {
        rawConsumers.push({ label: "Tool output", kind: "tool_output", tokens: Math.round(gLen / 4) });
      }
    }
  }

  const rawTokens = {
    checkpoint: Math.round(chars.checkpoint / 4),
    user: Math.round(chars.user / 4),
    assistant: Math.round(chars.assistant / 4),
    thinking: Math.round(chars.thinking / 4),
    tool_calls: Math.round(chars.tool_calls / 4),
    tool_outputs: Math.round(chars.tool_outputs / 4),
    system_msgs: Math.round(chars.system_msgs / 4),
  };
  const rawSum = Object.values(rawTokens).reduce((acc, v) => acc + v, 0);
  const effectiveUsed = Math.max(0, Number(usedTokens || 0) || lastPlannerTokens || rawSum);

  let systemOverhead = 0;
  let scale = 1;
  if (effectiveUsed > 0) {
    const baselineFromFirst =
      firstBasePromptTokens !== null
        ? Math.max(0, firstBasePromptTokens - rawTokens.checkpoint - (startIdx === 0 ? firstUserTok : 0))
        : 0;
    if (effectiveUsed > rawSum) {
      const gap = effectiveUsed - rawSum;
      if (baselineFromFirst > 0 && gap > baselineFromFirst * 2 && rawSum > 0) {
        systemOverhead = Math.min(gap, baselineFromFirst);
        scale = (effectiveUsed - systemOverhead) / rawSum;
      } else if (gap > 32_000 && rawSum > 0) {
        systemOverhead = Math.min(gap, 18_000);
        scale = (effectiveUsed - systemOverhead) / rawSum;
      } else {
        systemOverhead = gap;
      }
    } else if (rawSum > 0) {
      systemOverhead =
        baselineFromFirst > 0
          ? Math.min(baselineFromFirst, Math.round(effectiveUsed * 0.25))
          : Math.round(effectiveUsed * 0.08);
      scale = Math.max(0, effectiveUsed - systemOverhead) / rawSum;
    }
  }

  const defs = [
    ["tool_outputs", "Tool outputs", Math.round(rawTokens.tool_outputs * scale)],
    ["system", "System, tools & rules", Math.round(systemOverhead)],
    ["tool_calls", "Tool calls & args", Math.round(rawTokens.tool_calls * scale)],
    ["thinking", "Thinking & reasoning", Math.round(rawTokens.thinking * scale)],
    ["checkpoint", "Compaction summary", Math.round(rawTokens.checkpoint * scale)],
    ["assistant", "Agent responses", Math.round(rawTokens.assistant * scale)],
    ["user", "User messages", Math.round(rawTokens.user * scale)],
    ["system_msgs", "System messages", Math.round(rawTokens.system_msgs * scale)],
  ];

  const nonZero = defs.filter(([, , tok]) => tok > 0).map(([id, label, tokens]) => ({ id, label, tokens }));
  if (effectiveUsed > 0 && nonZero.length) {
    const curSum = nonZero.reduce((a, b) => a + b.tokens, 0);
    const diff = effectiveUsed - curSum;
    if (diff !== 0) {
      let maxIdx = 0;
      for (let i = 1; i < nonZero.length; i++) {
        if (nonZero[i].tokens > nonZero[maxIdx].tokens) maxIdx = i;
      }
      nonZero[maxIdx].tokens = Math.max(0, nonZero[maxIdx].tokens + diff);
    }
  }

  const breakdown = nonZero
    .filter((item) => item.tokens > 0)
    .sort((a, b) => b.tokens - a.tokens)
    .map((item) => ({
      ...item,
      pct: win > 0 ? Math.round((item.tokens / win) * 1000) / 10 : 0,
      estimated: true,
    }));

  const topConsumers = rawConsumers
    .map((c) => ({ ...c, tokens: Math.max(1, Math.round(c.tokens * scale)) }))
    .filter((c) => c.tokens >= 100)
    .sort((a, b) => b.tokens - a.tokens)
    .slice(0, 5);

  const result = {
    used: effectiveUsed,
    freeTokens: Math.max(0, win - effectiveUsed),
    breakdown,
    topConsumers,
    activeStepsCount,
  };

  if (breakdownCache.size >= BREAKDOWN_CACHE_MAX) {
    const oldest = breakdownCache.keys().next().value;
    breakdownCache.delete(oldest);
  }
  breakdownCache.set(cacheKey, result);
  return result;
}

async function runGit(cwd, args, timeoutMs = 5000) {
  const { stdout } = await execFileAsync("git", ["-C", cwd, ...args], {
    timeout: timeoutMs,
    maxBuffer: 4 * 1024 * 1024,
  });
  return stdout;
}

export async function getGitSummary(cwd) {
  try {
    const inside = (await runGit(cwd, ["rev-parse", "--is-inside-work-tree"])).trim();
    if (inside !== "true") return { isGitRepo: false, branch: null, dirtyCount: 0, modifiedFiles: new Set() };
    let branch = "HEAD";
    try {
      branch = (await runGit(cwd, ["rev-parse", "--abbrev-ref", "HEAD"])).trim();
    } catch {
      branch = "HEAD";
    }
    const statusOut = await runGit(cwd, ["status", "--porcelain=v1", "-uall"]);
    const lines = statusOut.split("\n").filter((l) => l.length >= 4);
    const modifiedFiles = new Set();
    for (const l of lines) {
      let f = l.slice(3).trim();
      const arrow = f.indexOf(" -> ");
      if (arrow !== -1) f = f.slice(arrow + 4);
      modifiedFiles.add(f);
    }
    return { isGitRepo: true, branch, dirtyCount: lines.length, modifiedFiles };
  } catch {
    return { isGitRepo: false, branch: null, dirtyCount: 0, modifiedFiles: new Set() };
  }
}

export function parseUnifiedDiff(diffText) {
  const out = [];
  if (!diffText || !diffText.trim()) return out;
  const lines = diffText.replace(/\r\n/g, "\n").split("\n");
  let current = null;
  let oldLn = 0;
  let newLn = 0;

  for (const line of lines) {
    if (line.startsWith("diff --git ")) {
      if (current) out.push(current);
      const m = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
      const filePath = m ? m[2] : line.slice("diff --git ".length);
      current = {
        id: filePath,
        name: filePath,
        addCount: 0,
        delCount: 0,
        lines: [],
        rawLines: [line],
      };
      continue;
    }
    if (!current) continue;
    current.rawLines.push(line);

    if (
      line.startsWith("index ") ||
      line.startsWith("--- ") ||
      line.startsWith("+++ ") ||
      line.startsWith("new file mode") ||
      line.startsWith("deleted file mode")
    ) {
      continue;
    }

    const hunkMatch = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(line);
    if (hunkMatch) {
      oldLn = Number(hunkMatch[1]);
      newLn = Number(hunkMatch[2]);
      current.lines.push({
        kind: "hunk",
        oldLn: "",
        newLn: "",
        sig: "@@",
        text: ` -${hunkMatch[1]} +${hunkMatch[2]} @@${hunkMatch[3] || ""}`,
      });
      continue;
    }

    if (line.startsWith("+")) {
      current.addCount++;
      current.lines.push({ kind: "add", oldLn: "", newLn: newLn++, sig: "+", text: line.slice(1) });
    } else if (line.startsWith("-")) {
      current.delCount++;
      current.lines.push({ kind: "del", oldLn: oldLn++, newLn: "", sig: "-", text: line.slice(1) });
    } else if (line.startsWith(" ")) {
      current.lines.push({ kind: "ctx", oldLn: oldLn++, newLn: newLn++, sig: " ", text: line.slice(1) });
    }
  }
  if (current) out.push(current);

  return out.map((c) => ({
    id: c.id,
    name: c.name,
    updated: "Uncommitted",
    addCount: c.addCount,
    delCount: c.delCount,
    lines: c.lines,
    raw: c.rawLines.join("\n"),
  }));
}

export async function getGitChanges(cwd) {
  const expandedCwd = expandHome(cwd);
  const summary = await getGitSummary(expandedCwd);
  if (!summary.isGitRepo) {
    return { isGitRepo: false, branch: null, files: [] };
  }

  const [unstagedRaw, stagedRaw, statusOut] = await Promise.all([
    runGit(expandedCwd, ["diff", "--no-color", "-U3"]).catch(() => ""),
    runGit(expandedCwd, ["diff", "--cached", "--no-color", "-U3"]).catch(() => ""),
    runGit(expandedCwd, ["status", "--porcelain=v1", "-uall"]).catch(() => ""),
  ]);

  const byPath = new Map();
  for (const ch of parseUnifiedDiff(stagedRaw)) {
    byPath.set(ch.name, { ...ch, status: "staged" });
  }
  for (const ch of parseUnifiedDiff(unstagedRaw)) {
    const prev = byPath.get(ch.name);
    if (prev) {
      byPath.set(ch.name, {
        ...ch,
        status: "modified",
        addCount: prev.addCount + ch.addCount,
        delCount: prev.delCount + ch.delCount,
        lines: [...prev.lines, ...ch.lines],
        raw: `${prev.raw}\n\n${ch.raw}`,
      });
    } else {
      byPath.set(ch.name, { ...ch, status: "modified" });
    }
  }

  for (const line of statusOut.split("\n")) {
    if (!line.startsWith("?? ")) continue;
    const rel = line.slice(3).trim();
    if (!rel || byPath.has(rel)) continue;
    try {
      const { realTarget } = resolveContained(expandedCwd, rel);
      const st = fs.statSync(realTarget);
      if (!st.isFile() || st.size > MAX_UNTRACKED_DIFF_BYTES) continue;
      const buf = fs.readFileSync(realTarget);
      if (buf.subarray(0, 4096).includes(0)) continue;
      const textLines = buf.toString("utf8").replace(/\r\n/g, "\n").split("\n");
      const capped = textLines.slice(0, 200);
      byPath.set(rel, {
        id: rel,
        name: rel,
        updated: "Untracked",
        status: "untracked",
        addCount: textLines.length,
        delCount: 0,
        lines: [
          { kind: "hunk", oldLn: "", newLn: "", sig: "@@", text: ` -0,0 +1,${textLines.length} @@ new file` },
          ...capped.map((t, idx) => ({ kind: "add", oldLn: "", newLn: idx + 1, sig: "+", text: t })),
        ],
        raw: `--- /dev/null\n+++ b/${rel}\n@@ -0,0 +1,${textLines.length} @@\n${capped.map((t) => `+${t}`).join("\n")}`,
      });
    } catch {
      // Skip unreadable untracked entries
    }
  }

  return {
    isGitRepo: true,
    branch: summary.branch,
    files: [...byPath.values()].sort((a, b) => a.name.localeCompare(b.name)),
  };
}

function scanArtifactNodes(brainDir, relPrefix = "") {
  if (!brainDir || !fs.existsSync(brainDir)) return [];
  const dirPath = relPrefix ? path.join(brainDir, relPrefix) : brainDir;
  let entries;
  try {
    entries = fs.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return [];
  }
  const nodes = [];
  for (const ent of entries) {
    if (ent.name === ".system_generated" || ent.name === ".user_uploaded") continue;
    if (ent.name.startsWith(".")) continue;
    const rel = relPrefix ? `${relPrefix}/${ent.name}` : ent.name;
    if (ent.isDirectory()) {
      const children = scanArtifactNodes(brainDir, rel);
      if (children.length) {
        nodes.push({
          type: "folder",
          name: ent.name,
          path: `artifacts/${rel}`,
          source: "artifacts",
          children,
        });
      }
    } else if (ent.isFile()) {
      const ext = path.extname(ent.name).toLowerCase();
      if (!relPrefix && ext !== ".md" && !IMAGE_MIME_BY_EXT[ext]) continue;
      nodes.push({
        type: "file",
        name: ent.name,
        path: `artifacts/${rel}`,
        source: "artifacts",
        kind: ext === ".md" ? "markdown" : IMAGE_MIME_BY_EXT[ext] ? "image" : "code",
      });
    }
  }
  return nodes.sort((a, b) => {
    if (a.type !== b.type) return a.type === "folder" ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

export async function getFileTree(cwd, sessionId, relDir = "", { geminiRoot } = {}) {
  if (!cwd || !String(cwd).trim()) {
    const children = [];
    if (!relDir) {
      const brainDir = getBrainSessionDir(sessionId, { geminiRoot });
      const artifactChildren = scanArtifactNodes(brainDir);
      if (artifactChildren.length) {
        children.unshift({
          type: "folder",
          name: "artifacts",
          path: "artifacts",
          source: "artifacts",
          children: artifactChildren,
        });
      }
    }
    return { path: "", nodes: children, noWorkspace: true };
  }

  const expandedCwd = expandHome(cwd);
  const { realTarget, relPath } = resolveContained(expandedCwd, relDir);
  const gitSummary = await getGitSummary(expandedCwd);

  let entries = [];
  try {
    entries = fs.readdirSync(realTarget, { withFileTypes: true });
  } catch {
    entries = [];
  }

  const children = [];
  for (const ent of entries) {
    if (ent.isDirectory() && SKIP_DIRS.has(ent.name)) continue;
    const childRel = relPath ? `${relPath}/${ent.name}` : ent.name;
    if (ent.isDirectory()) {
      children.push({
        type: "folder",
        name: ent.name,
        path: childRel,
        source: "workspace",
        children: null, // lazy loaded
      });
    } else if (ent.isFile()) {
      const ext = path.extname(ent.name).toLowerCase();
      children.push({
        type: "file",
        name: ent.name,
        path: childRel,
        source: "workspace",
        kind: ext === ".md" ? "markdown" : IMAGE_MIME_BY_EXT[ext] ? "image" : "code",
        modified: gitSummary.modifiedFiles.has(childRel),
      });
    }
  }

  children.sort((a, b) => {
    if (a.type !== b.type) return a.type === "folder" ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  if (!relDir) {
    const brainDir = getBrainSessionDir(sessionId, { geminiRoot });
    const artifactChildren = scanArtifactNodes(brainDir);
    if (artifactChildren.length) {
      children.unshift({
        type: "folder",
        name: "artifacts",
        path: "artifacts",
        source: "artifacts",
        children: artifactChildren,
      });
    }
  }

  return { path: relPath, nodes: children };
}

function resolveWorkspaceFileTarget(cwd, sessionId, relPath, source = "workspace", opts = {}) {
  const allowExternal = Boolean(opts.allowExternal);
  const rawInput = String(relPath || "").trim();
  if (!rawInput || rawInput.includes("\0")) {
    const err = new Error("Invalid path");
    err.statusCode = 400;
    throw err;
  }
  const rawStripped = rawInput.replace(/#L\d+(?:-L?\d+)?$/i, "");
  const wasFileUri = rawStripped.startsWith("file://");
  const primaryInput = wasFileUri
    ? uriToFsPath(rawStripped) || rawStripped.slice(7)
    : rawStripped;
  if (!primaryInput || primaryInput.includes("\0")) {
    const err = new Error("Invalid path");
    err.statusCode = 400;
    throw err;
  }

  const brainDir = getBrainSessionDir(sessionId, opts);
  const expandedCwd = cwd && String(cwd).trim() ? expandHome(cwd) : "";

  let realRoot = null;
  if (expandedCwd) {
    try {
      realRoot = fs.realpathSync(expandedCwd);
    } catch {
      realRoot = null;
    }
  }
  let realBrain = null;
  if (brainDir && fs.existsSync(brainDir)) {
    try {
      realBrain = fs.realpathSync(brainDir);
    } catch {
      realBrain = null;
    }
  }

  const resolveCandidate = (rawCand, isUriCandidate) => {
    let cleanCand = String(rawCand || "").trim();
    if (!cleanCand || cleanCand.includes("\0")) {
      const err = new Error("Invalid path");
      err.statusCode = 400;
      throw err;
    }
    const wasHomeTilde =
      cleanCand.startsWith("~/") || cleanCand.startsWith("~\\") || cleanCand === "~";
    if (wasHomeTilde) {
      cleanCand = expandHome(cleanCand);
    }

    let effectiveSource = source;
    let external = false;
    let targetInfo = null;

    const classifyResolvedTarget = (realTarget) => {
      if (realRoot && isWithinDir(realTarget, realRoot)) {
        effectiveSource = "workspace";
        external = false;
        targetInfo = {
          realRoot,
          realTarget,
          relPath: path.relative(realRoot, realTarget).replace(/\\/g, "/"),
        };
        return;
      }
      const relFromBrain = realBrain ? path.relative(realBrain, realTarget).replace(/\\/g, "/") : "";
      if (
        realBrain &&
        isWithinDir(realTarget, realBrain) &&
        realTarget !== realBrain &&
        relFromBrain !== ".system_generated" &&
        !relFromBrain.startsWith(".system_generated/")
      ) {
        effectiveSource = "artifacts";
        external = false;
        targetInfo = { realRoot: realBrain, realTarget, relPath: relFromBrain };
        return;
      }
      if (allowExternal) {
        effectiveSource = "external";
        external = true;
        targetInfo = {
          realRoot: path.dirname(realTarget),
          realTarget,
          relPath: contractHome(realTarget),
        };
        return;
      }
      const err = new Error("Path escapes workspace root");
      err.statusCode = 403;
      throw err;
    };

    const isAbsInput =
      path.isAbsolute(cleanCand) || /^[a-zA-Z]:[\\/]/.test(cleanCand) || cleanCand.startsWith("\\\\");
    if (isAbsInput) {
      let realTarget = null;
      try {
        realTarget = fs.realpathSync(cleanCand);
      } catch (e) {
        if (e.code === "ENOENT" && !isUriCandidate && !wasHomeTilde && expandedCwd) {
          effectiveSource = "workspace";
          targetInfo = resolveContained(expandedCwd, cleanCand.replace(/^[/\\]+/, ""));
        } else {
          const err = new Error(e.code === "ENOENT" ? "File not found" : e.message);
          err.statusCode = e.code === "ENOENT" ? 404 : 400;
          throw err;
        }
      }

      if (!targetInfo) {
        classifyResolvedTarget(realTarget);
      }
    } else {
      const useArtifacts =
        source === "artifacts" ||
        cleanCand === "artifacts" ||
        cleanCand.startsWith("artifacts/") ||
        cleanCand.startsWith("artifacts\\");
      if (useArtifacts) {
        effectiveSource = "artifacts";
        if (!brainDir) {
          const err = new Error("No session artifacts directory");
          err.statusCode = 404;
          throw err;
        }
        const trimmed = cleanCand.replace(/^artifacts[/\\]?/, "");
        if (trimmed.includes(".system_generated")) {
          const err = new Error("Forbidden artifact path");
          err.statusCode = 403;
          throw err;
        }
        targetInfo = resolveContained(brainDir, trimmed);
      } else {
        if (!expandedCwd) {
          const err = new Error("No workspace folder for this chat");
          err.statusCode = 404;
          throw err;
        }
        if (allowExternal) {
          if (!realRoot) {
            const err = new Error("Workspace root not found");
            err.statusCode = 404;
            throw err;
          }
          const candidate = path.resolve(realRoot, cleanCand);
          let realTarget;
          try {
            realTarget = fs.realpathSync(candidate);
          } catch (e) {
            const err = new Error(e.code === "ENOENT" ? "File not found" : e.message);
            err.statusCode = e.code === "ENOENT" ? 404 : 400;
            throw err;
          }
          classifyResolvedTarget(realTarget);
        } else {
          effectiveSource = "workspace";
          targetInfo = resolveContained(expandedCwd, cleanCand);
        }
      }
    }

    return { targetInfo, effectiveSource, external };
  };

  let resolved;
  try {
    resolved = resolveCandidate(primaryInput, wasFileUri);
  } catch (err) {
    if (err.statusCode !== 404) throw err;
    const fallbacks = [];
    if (wasFileUri && /%[0-9a-fA-F]{2}/.test(rawStripped)) {
      let literalPath = rawStripped.slice(7);
      if (/^\/[a-zA-Z]:/.test(literalPath)) literalPath = literalPath.slice(1);
      if (literalPath && literalPath !== primaryInput) fallbacks.push(literalPath);
    }
    const lastSep = Math.max(primaryInput.lastIndexOf("/"), primaryInput.lastIndexOf("\\"));
    const lastHash = primaryInput.lastIndexOf("#");
    if (lastHash > lastSep) {
      const strippedAnchor = primaryInput.slice(0, lastHash);
      if (strippedAnchor) fallbacks.push(strippedAnchor);
    }
    for (const fb of fallbacks) {
      try {
        resolved = resolveCandidate(fb, wasFileUri);
        break;
      } catch (fbErr) {
        if (fbErr.statusCode !== 404) throw fbErr;
      }
    }
    if (!resolved) throw err;
  }

  const { targetInfo, effectiveSource, external } = resolved;
  const st = fs.statSync(targetInfo.realTarget);
  if (!st.isFile()) {
    const err = new Error("Path is not a file");
    err.statusCode = 400;
    throw err;
  }

  const displayPath =
    effectiveSource === "artifacts"
      ? `artifacts/${targetInfo.relPath}`
      : effectiveSource === "external"
        ? contractHome(targetInfo.realTarget)
        : targetInfo.relPath;
  const ext = path.extname(displayPath).toLowerCase();
  const kind = ext === ".md" ? "markdown" : IMAGE_MIME_BY_EXT[ext] ? "image" : "code";

  return { targetInfo, effectiveSource, external, displayPath, ext, kind, st };
}

export function readWorkspaceFile(cwd, sessionId, relPath, source = "workspace", opts = {}) {
  const { targetInfo, effectiveSource, external, displayPath, ext, kind, st } =
    resolveWorkspaceFileTarget(cwd, sessionId, relPath, source, {
      ...opts,
      allowExternal: opts.allowExternal !== false,
    });
  const mimeType = IMAGE_MIME_BY_EXT[ext] || null;

  if (kind === "image" && ext !== ".svg") {
    return {
      path: displayPath,
      source: effectiveSource,
      external,
      kind,
      mimeType,
      size: st.size,
      binary: true,
      content: "",
    };
  }

  let buf;
  let truncated = false;
  if (st.size > MAX_READ_BYTES) {
    const fd = fs.openSync(targetInfo.realTarget, "r");
    try {
      const slice = Buffer.allocUnsafe(MAX_READ_BYTES);
      const read = fs.readSync(fd, slice, 0, MAX_READ_BYTES, 0);
      buf = slice.subarray(0, read);
      truncated = true;
    } finally {
      fs.closeSync(fd);
    }
  } else {
    buf = fs.readFileSync(targetInfo.realTarget);
  }

  if (buf.subarray(0, 4096).includes(0)) {
    return {
      path: displayPath,
      source: effectiveSource,
      external,
      kind,
      ...(mimeType ? { mimeType } : {}),
      size: st.size,
      binary: true,
      content: "",
    };
  }

  return {
    path: displayPath,
    source: effectiveSource,
    external,
    kind,
    ...(mimeType ? { mimeType } : {}),
    size: st.size,
    ...(kind === "image" ? { binary: false } : {}),
    truncated,
    content: buf.toString("utf8"),
  };
}

export function readWorkspaceImageRaw(cwd, sessionId, relPath, source = "workspace", opts = {}) {
  const { targetInfo, effectiveSource, external, displayPath, ext, st } =
    resolveWorkspaceFileTarget(cwd, sessionId, relPath, source, {
      ...opts,
      allowExternal: source === "external",
    });
  const mimeType = IMAGE_MIME_BY_EXT[ext];
  if (!mimeType) {
    const err = new Error("Unsupported image type");
    err.statusCode = 415;
    throw err;
  }
  if (st.size > MAX_RAW_IMAGE_BYTES) {
    const err = new Error("Image too large");
    err.statusCode = 413;
    throw err;
  }
  return {
    path: displayPath,
    source: effectiveSource,
    external,
    mimeType,
    size: st.size,
    data: fs.readFileSync(targetInfo.realTarget),
  };
}

function estimateTokensFromBytes(bytes) {
  const k = Math.max(0.1, bytes / 4000);
  return k >= 10 ? `${Math.round(k)}K tokens` : `${k.toFixed(1)}K tokens`;
}

function formatCostUsdEnv(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n) || n < 0) return "";
  if (n === 0) return "$0.00";
  if (n < 0.01) return `$${n.toFixed(4)}`;
  return `$${n.toFixed(2)}`;
}

export async function getEnvironmentInfo({
  sessionId,
  cwd,
  noWorkspace = false,
  projectLabel = "",
  acpStatus,
  session,
  cfg,
  geminiRoot,
  homeDir = null,
  serverInfo,
  provider = "agy",
  threadSummary = null,
  forkInfo = null,
  managedMcpServers = [],
} = {}) {
  const isAgy = !provider || provider === "agy";
  const hasWorkspace = !noWorkspace && (cwd === undefined || Boolean(String(cwd).trim()));
  const expandedCwd = hasWorkspace ? expandHome(cwd || cfg?.defaultCwd || os.homedir()) : "";
  const git = hasWorkspace ? await getGitSummary(expandedCwd) : { isGitRepo: false, branch: "", dirtyCount: 0 };
  const emptyTranscriptUsage = {
    available: false,
    inputTokens: 0,
    cacheReadTokens: 0,
    uncachedInputTokens: 0,
    totalPromptTokens: 0,
    outputTokens: 0,
    estCostUsd: 0,
    calls: 0,
    checkpoints: 0,
    lastActiveTokens: 0,
  };
  const transcriptUsage = isAgy
    ? parseSessionTranscriptUsage(sessionId, { geminiRoot })
    : emptyTranscriptUsage;

  const acpUsed = Number(session?.usage?.used || 0);
  const acpSize = Number(session?.usage?.size || 1048576);
  const totalWindow = acpSize > 0 ? acpSize : 1048576;
  const diskUsed = transcriptUsage.available ? Number(transcriptUsage.lastActiveTokens || 0) : 0;
  const usedWindow = diskUsed > 0 ? diskUsed : acpUsed;
  const usedPct = totalWindow > 0 ? Math.min(100, Math.round((usedWindow / totalWindow) * 100)) : 0;
  const activeBreakdown = isAgy
    ? parseActiveContextBreakdown(sessionId, {
        usedTokens: usedWindow,
        totalWindow,
        cwd: hasWorkspace ? expandedCwd : "",
        geminiRoot,
      })
    : { freeTokens: Math.max(0, totalWindow - usedWindow), breakdown: [], topConsumers: [] };

  const branchVal = git.isGitRepo
    ? `${git.branch}${git.dirtyCount > 0 ? ` (${git.dirtyCount} modified)` : " (clean)"}`
    : "Not a git repository";

  const environmentRows = [
    ["Runtime", acpStatus?.connected ? `${acpStatus.name} ${acpStatus.version || ""}`.trim() : "ACP disconnected"],
    ...(serverInfo?.version
      ? [["Server", serverInfo.pid ? `AgyRemote v${serverInfo.version} (pid ${serverInfo.pid})` : `AgyRemote v${serverInfo.version}`]]
      : []),
    ...(hasWorkspace
      ? [
          ...(projectLabel ? [["Project", projectLabel]] : []),
          ["Workspace", contractHome(expandedCwd)],
          ["Git branch", branchVal],
        ]
      : [
          ["Project", projectLabel || "Unassigned"],
          ["Workspace", "None"],
        ]),
    ...(isAgy ? [["Sandbox", cfg?.sandbox ? "Enabled" : "Disabled"]] : []),
  ];
  if (isAgy && session?.tier?.name) {
    environmentRows.push(["Account tier", session.tier.name]);
  }
  const acpCostAmount = Number(session?.usage?.cost?.amount);
  if (!isAgy && Number.isFinite(acpCostAmount) && acpCostAmount >= 0) {
    environmentRows.push(["Session cost", formatCostUsdEnv(acpCostAmount)]);
  }
  if (threadSummary && Number(threadSummary.segmentCount) > 1) {
    const provLabels = (threadSummary.providers || [])
      .map((p) => (p === "opencode" ? "OpenCode" : "Antigravity"))
      .join(" + ");
    environmentRows.push(["Thread", `${threadSummary.segmentCount} segments (${provLabels})`]);
  }
  if (forkInfo?.parentTitle) {
    environmentRows.push([
      "Forked from",
      `${forkInfo.parentTitle} (${forkInfo.forkMode === "native" ? "native" : "context seeded"})`,
    ]);
  }

  // Real loaded context items on disk (rules across providers; Antigravity MCP, skills, plugins & artifacts)
  const loaded = [];
  const effectiveHome = resolveHomeDir(homeDir);
  const dotGeminiDir = resolveDotGeminiDir(effectiveHome, geminiRoot);
  loaded.push(
    ...discoverRuleFiles({
      cwd: hasWorkspace ? expandedCwd : "",
      homeDir: effectiveHome,
      geminiRoot,
      isAgy,
    }),
  );
  let skillCommands = [];
  if (isAgy) {
    skillCommands = discoverSkillCommands({
      cwd: hasWorkspace ? expandedCwd : "",
      homeDir: effectiveHome,
      geminiRoot,
    });

    const mcpDir = path.join(dotGeminiDir, "antigravity-cli", "mcp");
    const seenMcpNames = new Set();
    try {
      for (const ent of fs.readdirSync(mcpDir, { withFileTypes: true })) {
        if (ent.isDirectory() && !ent.name.startsWith(".")) {
          seenMcpNames.add(ent.name);
          loaded.push({ label: `MCP · ${ent.name}`, kind: "Configured", meta: "MCP server" });
        }
      }
    } catch {
      // Absent
    }
    try {
      const nativeCfgPath = path.join(dotGeminiDir, "config", "mcp_config.json");
      const nativeCfg = JSON.parse(fs.readFileSync(nativeCfgPath, "utf8"));
      if (nativeCfg?.mcpServers && typeof nativeCfg.mcpServers === "object") {
        for (const [name, entry] of Object.entries(nativeCfg.mcpServers)) {
          if (!entry || typeof entry !== "object") continue;
          if (entry.disabled === true || entry.enabled === false) continue;
          if (seenMcpNames.has(name)) continue;
          seenMcpNames.add(name);
          loaded.push({ label: `MCP · ${name}`, kind: "Configured", meta: "Antigravity MCP" });
        }
      }
    } catch {
      // Absent
    }

    for (const sub of [
      { dir: path.join(dotGeminiDir, "config", "skills"), kind: "Skill" },
      { dir: path.join(dotGeminiDir, "config", "plugins"), kind: "Plugin" },
    ]) {
      try {
        for (const ent of fs.readdirSync(sub.dir, { withFileTypes: true })) {
          if ((ent.isDirectory() || ent.isFile()) && !ent.name.startsWith(".")) {
            loaded.push({ label: ent.name, kind: sub.kind, meta: sub.kind });
          }
        }
      } catch {
        // Absent
      }
    }

    const seenSkillLabels = new Set(
      loaded.filter((x) => x.kind === "Skill").map((x) => x.label.toLowerCase()),
    );
    for (const sk of skillCommands) {
      if (sk.scope !== "workspace") continue;
      const lbl = sk.name.slice(1);
      if (!seenSkillLabels.has(lbl.toLowerCase())) {
        seenSkillLabels.add(lbl.toLowerCase());
        loaded.push({ label: lbl, kind: "Workspace skill", meta: "Workspace skill" });
      }
    }

    const brainDir = getBrainSessionDir(sessionId, { geminiRoot });
    if (brainDir) {
      for (const node of scanArtifactNodes(brainDir)) {
        if (node.type === "file") {
          loaded.push({
            label: node.path,
            kind: "Artifact",
            meta: "Artifact",
            filePath: node.path,
            source: "artifacts",
          });
        }
      }
    }
  }

  if (Array.isArray(managedMcpServers) && managedMcpServers.length > 0) {
    const existingLabels = new Set(loaded.map((x) => x.label));
    for (const srv of managedMcpServers) {
      if (!srv?.name) continue;
      const lbl = `MCP · ${srv.name}`;
      if (existingLabels.has(lbl)) continue;
      existingLabels.add(lbl);
      loaded.push({
        label: lbl,
        kind: srv.viaGateway ? "AgyRemote · Gateway" : "AgyRemote",
        meta: srv.type || "mcp",
      });
    }
  }

  return {
    provider: isAgy ? "agy" : provider,
    environment: environmentRows,
    context: {
      used: usedWindow,
      size: totalWindow,
      usedPct,
      inputTokens: transcriptUsage.inputTokens,
      cacheReadTokens: transcriptUsage.cacheReadTokens,
      uncachedInputTokens: transcriptUsage.uncachedInputTokens,
      totalPromptTokens: transcriptUsage.totalPromptTokens,
      outputTokens: transcriptUsage.outputTokens,
      estCostUsd:
        !isAgy && Number.isFinite(acpCostAmount)
          ? acpCostAmount
          : transcriptUsage.estCostUsd,
      calls: transcriptUsage.calls,
      checkpoints: transcriptUsage.checkpoints,
      freeTokens: activeBreakdown.freeTokens,
      breakdown: activeBreakdown.breakdown,
      topConsumers: activeBreakdown.topConsumers,
    },
    loaded,
    skillCommands,
  };
}
