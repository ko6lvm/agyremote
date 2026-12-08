import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { atomicWriteFileSync, getConfigDir } from "./config.js";
import { isWithinDir } from "./projects.js";

export const SYNC_MANIFEST_FILENAME = "synced_customizations.json";
export const GEMINI_BACKUP_FILENAME = "GEMINI.md.pre-sync.bak";
export const MAX_CUSTOMIZATION_FILE_BYTES = 1 * 1024 * 1024;
export const MAX_CUSTOMIZATION_BUNDLE_BYTES = 4 * 1024 * 1024;
export const MAX_CUSTOMIZATION_FILES = 200;

const SKIP_DIR_NAMES = new Set([".git", "node_modules", "__pycache__", ".venv"]);
const SKILL_DIR_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/;
const MAX_SKILL_WALK_DEPTH = 8;

function resolveHomeDir(homeDir = null) {
  if (!homeDir) {
    const raw = os.homedir();
    try {
      return fs.realpathSync(raw);
    } catch {
      return path.resolve(raw);
    }
  }
  const abs = path.resolve(homeDir);
  try {
    return fs.realpathSync(abs);
  } catch {
    return abs;
  }
}

/** Resolve ~/.gemini/config matching lib/workspace.js `resolveDotGeminiDir()`. */
export function resolveDotGeminiConfigDir({ homeDir = null, geminiRoot = null } = {}) {
  if (geminiRoot) {
    const resolvedRoot = path.resolve(geminiRoot);
    if (path.basename(resolvedRoot) === "antigravity-cli") {
      return path.join(path.dirname(resolvedRoot), "config");
    }
  }
  const effectiveHome = resolveHomeDir(homeDir);
  return path.join(effectiveHome, ".gemini", "config");
}

export function getCustomizationManifestPath({ configDir = "" } = {}) {
  return path.join(getConfigDir(configDir ? { configDir } : {}), SYNC_MANIFEST_FILENAME);
}

export function readSpokeCustomizationStatus({ configDir = "" } = {}) {
  const manifestPath = getCustomizationManifestPath({ configDir });
  try {
    const raw = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const filesObj = raw.files && typeof raw.files === "object" && !Array.isArray(raw.files) ? raw.files : {};
    return {
      bundleHash: typeof raw.bundleHash === "string" ? raw.bundleHash.slice(0, 64) : "",
      syncedAt: typeof raw.syncedAt === "string" ? raw.syncedAt.slice(0, 64) : null,
      fileCount: Number.isFinite(Number(raw.fileCount))
        ? Math.max(0, Math.trunc(Number(raw.fileCount)))
        : Object.keys(filesObj).length,
      written: Number.isFinite(Number(raw.written)) ? Math.max(0, Math.trunc(Number(raw.written))) : 0,
      deleted: Number.isFinite(Number(raw.deleted)) ? Math.max(0, Math.trunc(Number(raw.deleted))) : 0,
      backedUpGeminiMd: Boolean(raw.backedUpGeminiMd),
      locked: false,
      error: null,
    };
  } catch {
    return null;
  }
}

/** Validate normalized POSIX relative customization path (`GEMINI.md`, `rules/*.md`, `skills/<name>/**`). */
export function isValidCustomizationRelPath(relPath) {
  if (typeof relPath !== "string" || !relPath) return false;
  if (relPath.includes("\0") || relPath.includes("\\") || /[\x00-\x1f\x7f]/.test(relPath)) {
    return false;
  }
  if (relPath.startsWith("/") || /^[a-zA-Z]:/.test(relPath)) {
    return false;
  }
  const parts = relPath.split("/");
  for (const seg of parts) {
    if (!seg || seg === "." || seg === ".." || seg.startsWith(".") || SKIP_DIR_NAMES.has(seg)) {
      return false;
    }
  }
  if (relPath === "GEMINI.md") return true;
  if (parts.length === 2 && parts[0] === "rules" && parts[1].toLowerCase().endsWith(".md")) {
    return true;
  }
  if (parts.length >= 3 && parts[0] === "skills" && SKILL_DIR_NAME_RE.test(parts[1])) {
    return true;
  }
  return false;
}

export function toFileUriCrossPlatform(fsPath) {
  const norm = String(fsPath || "").trim().replace(/[\\/]+$/, "");
  if (!norm) return "";
  const isWin = /^[a-zA-Z]:/.test(norm) || norm.startsWith("\\\\");
  try {
    return pathToFileURL(norm, { windows: isWin }).href.replace(/\/+$/, "");
  } catch {
    const clean = norm.replace(/\\/g, "/");
    return clean.startsWith("/") ? `file://${clean}` : `file:///${clean}`;
  }
}

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Rewrite Hub ~/.gemini/config absolute paths and file:// URIs in synced Markdown to the spoke path. */
export function rewriteMarkdownConfigPaths(
  text,
  { sourceConfigDir = "", sourceConfigUri = "", targetConfigDir = "", targetConfigUri = "" } = {},
) {
  const srcText = String(text ?? "");
  const sourceDir = String(sourceConfigDir || "").replace(/[\\/]+$/, "");
  const targetDir = String(targetConfigDir || "").replace(/[\\/]+$/, "");
  if (!sourceDir || !targetDir || sourceDir === targetDir) {
    return srcText;
  }

  const srcUri = String(sourceConfigUri || toFileUriCrossPlatform(sourceDir)).replace(/\/+$/, "");
  const dstUri = String(targetConfigUri || toFileUriCrossPlatform(targetDir)).replace(/\/+$/, "");
  const targetSep = /^[a-zA-Z]:/.test(targetDir) ? "\\" : "/";

  const uriCandidates = new Set();
  if (srcUri) uriCandidates.add(srcUri);
  const slashSource = sourceDir.replace(/\\/g, "/");
  if (slashSource) {
    uriCandidates.add(slashSource.startsWith("/") ? `file://${slashSource}` : `file:///${slashSource}`);
  }
  const sortedUris = [...uriCandidates].filter(Boolean).sort((a, b) => b.length - a.length);

  const dirCandidates = new Set([sourceDir]);
  if (slashSource && slashSource !== sourceDir) {
    dirCandidates.add(slashSource);
  }
  const sortedDirs = [...dirCandidates].filter(Boolean).sort((a, b) => b.length - a.length);

  const branches = [];
  if (sortedUris.length) branches.push(`(?<uri>${sortedUris.map(escapeRegex).join("|")})`);
  if (sortedDirs.length) branches.push(`(?<dir>${sortedDirs.map(escapeRegex).join("|")})`);
  if (!branches.length) return srcText;

  const pattern = new RegExp(
    `(?:${branches.join("|")})(?<tail>[/\\\\][^\\s"'\\x60)\\]>#?]*|(?=$|[\\s"'\\x60)\\]>#?]))`,
    "g",
  );

  return srcText.replace(pattern, (...args) => {
    const groups = args[args.length - 1];
    const tail = groups?.tail || "";
    if (groups?.uri) {
      return tail ? `${dstUri}${tail.replace(/\\/g, "/")}` : dstUri;
    }
    if (!tail) return targetDir;
    const normTail = targetSep === "\\" ? tail.replace(/\//g, "\\") : tail.replace(/\\/g, "/");
    return `${targetDir}${normTail}`;
  });
}

function sha256Hex(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function lstatSafe(targetPath) {
  try {
    return fs.lstatSync(targetPath);
  } catch {
    return null;
  }
}

/** Collect portable global rules (`GEMINI.md`, `rules/*.md`) and `skills/<name>/**` read-only. */
export function collectGlobalCustomizationsSnapshot({
  homeDir = null,
  geminiRoot = null,
  includeContent = true,
  maxFileBytes = MAX_CUSTOMIZATION_FILE_BYTES,
  maxBundleBytes = MAX_CUSTOMIZATION_BUNDLE_BYTES,
  maxFiles = MAX_CUSTOMIZATION_FILES,
} = {}) {
  const sourceConfigDir = resolveDotGeminiConfigDir({ homeDir, geminiRoot });
  const sourceConfigUri = toFileUriCrossPlatform(sourceConfigDir);
  const candidates = [];

  const pushCandidate = (absPath, relPath, st) => {
    if (!isValidCustomizationRelPath(relPath)) return;
    candidates.push({ absPath, relPath, st });
  };

  const configSt = lstatSafe(sourceConfigDir);
  if (configSt && !configSt.isSymbolicLink() && configSt.isDirectory()) {
    const geminiPath = path.join(sourceConfigDir, "GEMINI.md");
    const geminiSt = lstatSafe(geminiPath);
    if (geminiSt && !geminiSt.isSymbolicLink() && geminiSt.isFile()) {
      pushCandidate(geminiPath, "GEMINI.md", geminiSt);
    }

    const rulesDir = path.join(sourceConfigDir, "rules");
    const rulesSt = lstatSafe(rulesDir);
    if (rulesSt && !rulesSt.isSymbolicLink() && rulesSt.isDirectory()) {
      let entries = [];
      try {
        entries = fs.readdirSync(rulesDir, { withFileTypes: true });
      } catch {
        entries = [];
      }
      for (const ent of entries) {
        if (!ent.name || ent.name.startsWith(".") || !ent.name.toLowerCase().endsWith(".md")) continue;
        const abs = path.join(rulesDir, ent.name);
        const st = lstatSafe(abs);
        if (st && !st.isSymbolicLink() && st.isFile()) {
          pushCandidate(abs, `rules/${ent.name}`, st);
        }
      }
    }

    const skillsDir = path.join(sourceConfigDir, "skills");
    const skillsSt = lstatSafe(skillsDir);
    if (skillsSt && !skillsSt.isSymbolicLink() && skillsSt.isDirectory()) {
      const walkSkillDir = (dirAbs, relPrefix, depth) => {
        if (depth > MAX_SKILL_WALK_DEPTH) return;
        let entries = [];
        try {
          entries = fs.readdirSync(dirAbs, { withFileTypes: true });
        } catch {
          return;
        }
        for (const ent of entries) {
          if (!ent.name || ent.name.startsWith(".") || SKIP_DIR_NAMES.has(ent.name)) continue;
          const childAbs = path.join(dirAbs, ent.name);
          const childRel = `${relPrefix}/${ent.name}`;
          const st = lstatSafe(childAbs);
          if (!st || st.isSymbolicLink()) continue;
          if (st.isDirectory()) {
            walkSkillDir(childAbs, childRel, depth + 1);
          } else if (st.isFile()) {
            pushCandidate(childAbs, childRel, st);
          }
        }
      };

      let skillDirs = [];
      try {
        skillDirs = fs.readdirSync(skillsDir, { withFileTypes: true });
      } catch {
        skillDirs = [];
      }
      for (const ent of skillDirs) {
        if (!ent.name || ent.name.startsWith(".") || SKIP_DIR_NAMES.has(ent.name)) continue;
        if (!SKILL_DIR_NAME_RE.test(ent.name)) continue;
        const skillAbs = path.join(skillsDir, ent.name);
        const st = lstatSafe(skillAbs);
        if (st && !st.isSymbolicLink() && st.isDirectory()) {
          walkSkillDir(skillAbs, `skills/${ent.name}`, 1);
        }
      }
    }
  }

  candidates.sort((a, b) => a.relPath.localeCompare(b.relPath));

  const files = [];
  let totalBytes = 0;
  let truncated = false;
  let skippedCount = 0;

  for (const item of candidates) {
    if (files.length >= maxFiles) {
      truncated = true;
      skippedCount += 1;
      continue;
    }
    if (item.st.size > maxFileBytes) {
      truncated = true;
      skippedCount += 1;
      continue;
    }
    let buf;
    try {
      buf = fs.readFileSync(item.absPath);
    } catch {
      skippedCount += 1;
      continue;
    }
    if (buf.length > maxFileBytes) {
      truncated = true;
      skippedCount += 1;
      continue;
    }
    if (totalBytes + buf.length > maxBundleBytes) {
      truncated = true;
      skippedCount += 1;
      continue;
    }

    const sha256 = sha256Hex(buf);
    const executable = process.platform !== "win32" ? (item.st.mode & 0o111) !== 0 : false;
    totalBytes += buf.length;
    files.push({
      relPath: item.relPath,
      sha256,
      size: buf.length,
      executable,
      ...(includeContent ? { contentBase64: buf.toString("base64") } : {}),
    });
  }

  const digestInput = files.map((f) => [f.relPath, f.sha256, Boolean(f.executable)]);
  const bundleHash = sha256Hex(Buffer.from(JSON.stringify(digestInput), "utf8"));
  const skillNamesSet = new Set();
  let ruleFiles = 0;
  let hasGeminiMd = false;
  for (const f of files) {
    if (f.relPath === "GEMINI.md") {
      hasGeminiMd = true;
      ruleFiles += 1;
    } else if (f.relPath.startsWith("rules/")) {
      ruleFiles += 1;
    } else if (f.relPath.startsWith("skills/")) {
      const name = f.relPath.split("/")[1];
      if (name) skillNamesSet.add(name);
    }
  }
  const skillNames = [...skillNamesSet].sort((a, b) => a.localeCompare(b));

  return {
    version: 1,
    bundleHash,
    generatedAt: new Date().toISOString(),
    sourceConfigDir,
    sourceConfigUri,
    counts: {
      hasGeminiMd,
      ruleFiles,
      skills: skillNames.length,
      skillNames,
      files: files.length,
      totalBytes,
    },
    truncated,
    skippedCount,
    files,
  };
}

function assertNoSymlinkAlongRelPath(realTargetRoot, relPath) {
  const parts = relPath.split("/");
  let cur = realTargetRoot;
  for (const seg of parts) {
    cur = path.join(cur, seg);
    try {
      const st = fs.lstatSync(cur);
      if (st.isSymbolicLink()) {
        throw new Error(`Refusing symlink customization path: ${relPath}`);
      }
    } catch (err) {
      if (err?.code === "ENOENT") return;
      throw err;
    }
  }
}

/** Apply a Hub customizations bundle onto this spoke's ~/.gemini/config directory cleanly and idempotently. */
export function applyGlobalCustomizationsBundle(
  bundle,
  {
    homeDir = null,
    geminiRoot = null,
    configDir = "",
    platform = process.platform,
    maxFileBytes = MAX_CUSTOMIZATION_FILE_BYTES,
    maxBundleBytes = MAX_CUSTOMIZATION_BUNDLE_BYTES,
    maxFiles = MAX_CUSTOMIZATION_FILES,
  } = {},
) {
  if (!bundle || typeof bundle !== "object" || !Array.isArray(bundle.files)) {
    throw new Error("Invalid customizations bundle payload");
  }
  if (bundle.files.length > maxFiles) {
    throw new Error(`Customizations bundle exceeds file limit (${bundle.files.length} > ${maxFiles})`);
  }

  const targetConfigDir = resolveDotGeminiConfigDir({ homeDir, geminiRoot });
  const targetConfigUri = toFileUriCrossPlatform(targetConfigDir);
  const existingRootSt = lstatSafe(targetConfigDir);
  if (existingRootSt?.isSymbolicLink()) {
    throw new Error(`Refusing symlink target config directory: ${targetConfigDir}`);
  }
  fs.mkdirSync(targetConfigDir, { recursive: true });
  const realTargetRoot = fs.realpathSync(targetConfigDir);

  const manifestPath = getCustomizationManifestPath({ configDir });
  let prevManifest = {
    version: 1,
    bundleHash: "",
    syncedAt: null,
    backedUpGeminiMd: false,
    files: {},
  };
  try {
    const rawPrev = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    if (rawPrev && typeof rawPrev === "object" && !Array.isArray(rawPrev)) {
      prevManifest = {
        ...prevManifest,
        ...rawPrev,
        files:
          rawPrev.files && typeof rawPrev.files === "object" && !Array.isArray(rawPrev.files)
            ? rawPrev.files
            : {},
      };
    }
  } catch {
    // No previous manifest yet
  }

  const validated = [];
  const seenPaths = new Set();
  let totalBytes = 0;

  for (const item of bundle.files) {
    if (!item || typeof item !== "object") continue;
    const relPath = typeof item.relPath === "string" ? item.relPath : "";
    if (!isValidCustomizationRelPath(relPath)) {
      throw new Error(`Invalid customization path: ${relPath}`);
    }
    if (seenPaths.has(relPath)) {
      throw new Error(`Duplicate customization path in bundle: ${relPath}`);
    }
    seenPaths.add(relPath);
    if (typeof item.contentBase64 !== "string") {
      throw new Error(`Missing contentBase64 for ${relPath}`);
    }

    const rawBuf = Buffer.from(item.contentBase64, "base64");
    if (rawBuf.length > maxFileBytes) {
      throw new Error(`Customization file too large (${relPath}: ${rawBuf.length} bytes)`);
    }

    let finalBuf = rawBuf;
    if (relPath.toLowerCase().endsWith(".md")) {
      const rewritten = rewriteMarkdownConfigPaths(rawBuf.toString("utf8"), {
        sourceConfigDir: typeof bundle.sourceConfigDir === "string" ? bundle.sourceConfigDir : "",
        sourceConfigUri: typeof bundle.sourceConfigUri === "string" ? bundle.sourceConfigUri : "",
        targetConfigDir: realTargetRoot,
        targetConfigUri: toFileUriCrossPlatform(realTargetRoot) || targetConfigUri,
      });
      finalBuf = Buffer.from(rewritten, "utf8");
    }

    if (finalBuf.length > maxFileBytes) {
      throw new Error(`Rewritten customization file too large (${relPath}: ${finalBuf.length} bytes)`);
    }
    totalBytes += finalBuf.length;
    if (totalBytes > maxBundleBytes) {
      throw new Error(`Customizations bundle exceeds total byte cap (${totalBytes} > ${maxBundleBytes})`);
    }

    const absPath = path.resolve(realTargetRoot, ...relPath.split("/"));
    if (!isWithinDir(absPath, realTargetRoot)) {
      throw new Error(`Customization path escapes config directory: ${relPath}`);
    }
    assertNoSymlinkAlongRelPath(realTargetRoot, relPath);

    validated.push({
      relPath,
      absPath,
      sourceSha256: typeof item.sha256 === "string" ? item.sha256 : sha256Hex(rawBuf),
      writtenSha256: sha256Hex(finalBuf),
      buf: finalBuf,
      executable: platform !== "win32" && Boolean(item.executable),
    });
  }

  let backedUpGeminiMd = false;
  const incomingGemini = validated.find((f) => f.relPath === "GEMINI.md") || null;
  if (incomingGemini && !Object.hasOwn(prevManifest.files, "GEMINI.md")) {
    const geminiPath = incomingGemini.absPath;
    const backupPath = path.join(realTargetRoot, GEMINI_BACKUP_FILENAME);
    const existingSt = lstatSafe(geminiPath);
    const backupSt = lstatSafe(backupPath);
    if (existingSt && !existingSt.isSymbolicLink() && existingSt.isFile() && !backupSt) {
      const existingBuf = fs.readFileSync(geminiPath);
      if (sha256Hex(existingBuf) !== incomingGemini.writtenSha256) {
        atomicWriteFileSync(backupPath, existingBuf, 0o644, { platform });
        backedUpGeminiMd = true;
      }
    }
  }

  let written = 0;
  let unchanged = 0;
  let deleted = 0;
  const nextFiles = {};

  for (const item of validated) {
    const desiredMode = item.executable ? 0o755 : 0o644;
    const existingSt = lstatSafe(item.absPath);
    let matches = false;
    if (existingSt && !existingSt.isSymbolicLink() && existingSt.isFile()) {
      try {
        const diskBuf = fs.readFileSync(item.absPath);
        const modeMatches =
          platform === "win32" || ((existingSt.mode & 0o111) !== 0) === item.executable;
        if (modeMatches && sha256Hex(diskBuf) === item.writtenSha256) {
          matches = true;
        }
      } catch {
        matches = false;
      }
    }

    if (matches) {
      unchanged += 1;
    } else {
      fs.mkdirSync(path.dirname(item.absPath), { recursive: true });
      atomicWriteFileSync(item.absPath, item.buf, desiredMode, { platform });
      written += 1;
    }

    nextFiles[item.relPath] = {
      sourceSha256: item.sourceSha256,
      writtenSha256: item.writtenSha256,
      executable: item.executable,
    };
  }

  const skillsRoot = path.join(realTargetRoot, "skills");
  const rulesRoot = path.join(realTargetRoot, "rules");

  for (const prevRel of Object.keys(prevManifest.files || {})) {
    if (Object.hasOwn(nextFiles, prevRel)) continue;
    if (!isValidCustomizationRelPath(prevRel)) continue;
    const absPath = path.resolve(realTargetRoot, ...prevRel.split("/"));
    if (!isWithinDir(absPath, realTargetRoot)) continue;
    const st = lstatSafe(absPath);
    if (!st || st.isSymbolicLink() || !st.isFile()) continue;
    fs.unlinkSync(absPath);
    deleted += 1;

    let dir = path.dirname(absPath);
    while (
      dir !== realTargetRoot &&
      dir !== skillsRoot &&
      dir !== rulesRoot &&
      (isWithinDir(dir, skillsRoot) || isWithinDir(dir, rulesRoot))
    ) {
      try {
        const remaining = fs.readdirSync(dir);
        if (remaining.length > 0) break;
        fs.rmdirSync(dir);
      } catch {
        break;
      }
      dir = path.dirname(dir);
    }
  }

  const syncedAt = new Date().toISOString();
  const nextManifest = {
    version: 1,
    bundleHash: String(bundle.bundleHash || ""),
    syncedAt,
    fileCount: Object.keys(nextFiles).length,
    written,
    deleted,
    backedUpGeminiMd: Boolean(backedUpGeminiMd || prevManifest.backedUpGeminiMd),
    files: nextFiles,
  };
  atomicWriteFileSync(manifestPath, JSON.stringify(nextManifest, null, 2) + "\n", 0o600, {
    platform,
  });

  return {
    ok: true,
    bundleHash: nextManifest.bundleHash,
    syncedAt,
    fileCount: nextManifest.fileCount,
    written,
    unchanged,
    deleted,
    backedUpGeminiMd: nextManifest.backedUpGeminiMd,
    error: null,
  };
}

/** Hub-side debounced directory watcher for ~/.gemini/config/ global rules & skills. */
export class GlobalCustomizationsWatcher extends EventEmitter {
  constructor({ homeDir = null, geminiRoot = null, debounceMs = 400 } = {}) {
    super();
    this.homeDir = homeDir;
    this.geminiRoot = geminiRoot;
    this.debounceMs = Number.isFinite(Number(debounceMs)) && Number(debounceMs) >= 50
      ? Number(debounceMs)
      : 400;
    this._watchers = new Map();
    this._debounceTimer = null;
    this._started = false;
    this._closed = false;
    this._lastBundleHash = "";
  }

  start() {
    if (this._closed || this._started) return this;
    this._started = true;
    try {
      const snap = collectGlobalCustomizationsSnapshot({
        homeDir: this.homeDir,
        geminiRoot: this.geminiRoot,
        includeContent: false,
      });
      this._lastBundleHash = snap.bundleHash;
    } catch {
      this._lastBundleHash = "";
    }
    this._refreshWatches();
    return this;
  }

  _collectWatchDirs() {
    const configDir = resolveDotGeminiConfigDir({
      homeDir: this.homeDir,
      geminiRoot: this.geminiRoot,
    });
    const desired = new Set();
    const cfgSt = lstatSafe(configDir);
    if (!cfgSt || cfgSt.isSymbolicLink() || !cfgSt.isDirectory()) {
      const dotGemini = path.dirname(configDir);
      const dgSt = lstatSafe(dotGemini);
      if (dgSt && !dgSt.isSymbolicLink() && dgSt.isDirectory()) {
        desired.add(dotGemini);
      }
      return desired;
    }

    desired.add(configDir);
    const rulesDir = path.join(configDir, "rules");
    const rulesSt = lstatSafe(rulesDir);
    if (rulesSt && !rulesSt.isSymbolicLink() && rulesSt.isDirectory()) {
      desired.add(rulesDir);
    }

    const skillsDir = path.join(configDir, "skills");
    const skillsSt = lstatSafe(skillsDir);
    if (skillsSt && !skillsSt.isSymbolicLink() && skillsSt.isDirectory()) {
      desired.add(skillsDir);
      const walkSubdirs = (dirAbs, depth) => {
        if (depth > 6) return;
        let entries = [];
        try {
          entries = fs.readdirSync(dirAbs, { withFileTypes: true });
        } catch {
          return;
        }
        for (const ent of entries) {
          if (!ent.name || ent.name.startsWith(".") || SKIP_DIR_NAMES.has(ent.name)) continue;
          const childAbs = path.join(dirAbs, ent.name);
          const st = lstatSafe(childAbs);
          if (st && !st.isSymbolicLink() && st.isDirectory()) {
            desired.add(childAbs);
            walkSubdirs(childAbs, depth + 1);
          }
        }
      };
      walkSubdirs(skillsDir, 1);
    }
    return desired;
  }

  _refreshWatches() {
    if (this._closed) return;
    const desired = this._collectWatchDirs();
    for (const [dir, w] of this._watchers.entries()) {
      if (!desired.has(dir)) {
        this._watchers.delete(dir);
        try {
          w.close();
        } catch {
          // Ignore close error
        }
      }
    }
    for (const dir of desired) {
      if (this._watchers.has(dir)) continue;
      try {
        const w = fs.watch(dir, { persistent: false }, () => {
          this._scheduleCheck();
        });
        w.on("error", () => {
          this._watchers.delete(dir);
          try {
            w.close();
          } catch {
            // Ignore close error
          }
        });
        this._watchers.set(dir, w);
      } catch {
        // Skip unwatchable directory
      }
    }
  }

  _scheduleCheck() {
    if (this._closed || !this._started) return;
    if (this._debounceTimer) clearTimeout(this._debounceTimer);
    this._debounceTimer = setTimeout(() => {
      this._debounceTimer = null;
      this.checkNow();
    }, this.debounceMs);
    this._debounceTimer.unref?.();
  }

  checkNow() {
    if (this._closed || !this._started) return null;
    this._refreshWatches();
    try {
      const snap = collectGlobalCustomizationsSnapshot({
        homeDir: this.homeDir,
        geminiRoot: this.geminiRoot,
        includeContent: true,
      });
      if (snap.bundleHash !== this._lastBundleHash) {
        this._lastBundleHash = snap.bundleHash;
        this.emit("changed", snap);
        return snap;
      }
    } catch {
      // Ignore transient read failure while files are being edited
    }
    return null;
  }

  close() {
    this._closed = true;
    this._started = false;
    if (this._debounceTimer) {
      clearTimeout(this._debounceTimer);
      this._debounceTimer = null;
    }
    for (const w of this._watchers.values()) {
      try {
        w.close();
      } catch {
        // Ignore close error
      }
    }
    this._watchers.clear();
  }

  stop() {
    this.close();
  }
}
