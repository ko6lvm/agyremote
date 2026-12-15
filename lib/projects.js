import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath, pathToFileURL } from "node:url";

/** Normalize a URI or folder string by trimming whitespace and trailing slashes. */
export function normalizeUri(uri) {
  return String(uri || "").trim().replace(/\/+$/, "");
}

/** Return true when a title is empty or a generic placeholder that should not overwrite a real title. */
export function isGenericSessionTitle(title) {
  const clean = String(title || "").trim().toLowerCase();
  return (
    !clean ||
    clean === "new conversation" ||
    clean === "conversation" ||
    clean === "untitled" ||
    clean === "untitled conversation" ||
    clean === "untitled chat" ||
    clean === "new chat" ||
    clean === "loading..."
  );
}

function isExistingDir(p) {
  try {
    return Boolean(p) && fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function hasGitMarker(p) {
  try {
    return Boolean(p) && fs.existsSync(path.join(p, ".git"));
  } catch {
    return false;
  }
}

export function pathLookupKey(p, platform = process.platform) {
  const norm = normalizeFsPath(p);
  if (!norm) return "";
  return platform === "win32" ? norm.replace(/\//g, "\\").toLowerCase() : norm;
}

export function isWithinDir(child, parent, platform = process.platform) {
  if (!child || !parent) return false;
  const c = platform === "win32" ? String(child).replace(/\//g, "\\").toLowerCase() : String(child);
  const p = platform === "win32" ? String(parent).replace(/\//g, "\\").toLowerCase() : String(parent);
  if (c === p) return true;
  const sep = platform === "win32" ? "\\" : path.sep;
  const prefix = p.endsWith(sep) || p.endsWith("/") ? p : p + sep;
  return c.startsWith(prefix);
}

const SYSTEM_TEMP_ROOTS = ["/tmp", "/private/tmp", "/var/tmp", "/private/var/tmp"];

function canonicalOrResolved(p) {
  const norm = normalizeFsPath(p);
  if (!norm) return "";
  const abs = path.resolve(norm);
  try {
    return normalizeFsPath(fs.realpathSync(abs));
  } catch {
    return normalizeFsPath(abs);
  }
}

function getSystemTempRoots() {
  const roots = new Set();
  for (const raw of [...SYSTEM_TEMP_ROOTS, os.tmpdir()]) {
    const n = normalizeFsPath(raw);
    if (!n) continue;
    const lex = normalizeFsPath(path.resolve(n));
    const canon = canonicalOrResolved(lex);
    if (lex) roots.add(lex);
    if (canon) roots.add(canon);
  }
  return [...roots];
}

function isStrictSubdirOfTempRoot(rawPath) {
  const lex = normalizeFsPath(rawPath);
  if (!lex) return false;
  const abs = normalizeFsPath(path.resolve(lex));
  if (!abs || abs === "/") return false;
  for (const tr of getSystemTempRoots()) {
    if (abs !== tr && isWithinDir(abs, tr)) return true;
  }
  return false;
}

/** Return true if a path lies inside a system temp dir (e.g. /tmp, /var/tmp) outside safeRoots. */
export function isEphemeralTempPath(rawPath, safeRoots = []) {
  const lex = normalizeFsPath(rawPath);
  if (!lex) return false;
  const absLex = normalizeFsPath(path.resolve(lex));
  const canon = canonicalOrResolved(absLex);
  const candidates = canon && canon !== absLex ? [absLex, canon] : [absLex];

  const expandedSafe = [];
  for (const root of Array.isArray(safeRoots) ? safeRoots : [safeRoots]) {
    const r = normalizeFsPath(root);
    if (!r) continue;
    const rLex = normalizeFsPath(path.resolve(r));
    const rCanon = canonicalOrResolved(rLex);
    if (rLex) expandedSafe.push(rLex);
    if (rCanon && rCanon !== rLex) expandedSafe.push(rCanon);
  }
  for (const safe of expandedSafe) {
    if (candidates.some((c) => isWithinDir(c, safe))) {
      return false;
    }
  }

  for (const tr of getSystemTempRoots()) {
    if (candidates.some((c) => isWithinDir(c, tr))) {
      return true;
    }
  }
  return false;
}

function pickGitChildOrSelf(basePath, candidates, homeDir = os.homedir()) {
  const baseKey = pathLookupKey(basePath);
  const homeKey = pathLookupKey(homeDir);
  if (!basePath || basePath === "/" || (homeKey && baseKey === homeKey)) {
    return basePath;
  }
  if (!hasGitMarker(basePath)) {
    const gitChild = candidates.find(
      (p) => p !== basePath && isWithinDir(p, basePath) && hasGitMarker(p),
    );
    if (gitChild) return gitChild;
  }
  return basePath;
}

/** Normalize a filesystem path while preserving "/" and Windows drive roots. */
export function normalizeFsPath(p) {
  const s = String(p || "").trim();
  if (!s) return "";
  if (s === "/" || s === "\\") return s;
  const driveRootMatch = /^([a-zA-Z]:)([\\/])[\\/]*$/.exec(s);
  if (driveRootMatch) return `${driveRootMatch[1]}${driveRootMatch[2]}`;
  return s.replace(/[\\/]+$/, "");
}

/** Convert a file:// URI (or raw path) into a normalized filesystem path. */
export function uriToFsPath(uri, { platform = process.platform } = {}) {
  const cleaned = normalizeUri(uri);
  if (!cleaned) return "";
  if (cleaned.startsWith("file://")) {
    let normalized = cleaned;
    const legacyWinDrive = /^file:\/\/([a-zA-Z])(?::|%3[aA])(?:([\\/]|%5[cC])(.*))?$/.exec(
      normalized,
    );
    if (legacyWinDrive) {
      normalized = `file:///${legacyWinDrive[1]}:/${legacyWinDrive[3] || ""}`;
    } else {
      const bareWinDrive = /^file:\/\/\/([a-zA-Z])(?::|%3[aA])$/.exec(normalized);
      if (bareWinDrive) {
        normalized = `file:///${bareWinDrive[1]}:/`;
      }
    }
    const isWinUri =
      platform === "win32" ||
      /^file:\/\/\/[a-zA-Z](?::|%3[aA])(?:[\\/]|%5[cC]|$)/.test(normalized);
    let urlInput = isWinUri
      ? normalized
          .replace(/^file:\/\/\/([a-zA-Z])%3[aA]/, "file:///$1:")
          .replace(/%5[cC]/g, "/")
      : normalized;
    urlInput = urlInput
      .replace(/#/g, "%23")
      .replace(/\?/g, "%3F")
      .replace(/%(?![0-9a-fA-F]{2})/g, "%25");
    try {
      return normalizeFsPath(fileURLToPath(urlInput, { windows: isWinUri }));
    } catch {
      try {
        const parsed = new URL(urlInput);
        let p = decodeURIComponent(parsed.pathname || "");
        if (isWinUri && /^\/[a-zA-Z]:/.test(p)) p = p.slice(1);
        return normalizeFsPath(p);
      } catch {
        return normalizeFsPath(normalized.slice(7));
      }
    }
  }
  return normalizeFsPath(cleaned);
}

/** Convert a normalized filesystem path into a file:// URI. */
export function fsPathToFileUri(fsPath, { platform = process.platform } = {}) {
  const norm = normalizeFsPath(fsPath);
  if (!norm) return "";
  const isWinPath = platform === "win32" || /^[a-zA-Z]:/.test(norm) || norm.startsWith("\\\\");
  try {
    if (isWinPath || norm.startsWith("/")) {
      return normalizeUri(pathToFileURL(norm, { windows: isWinPath }).href);
    }
  } catch {
    // Fall back below
  }
  return normalizeUri(`file://${encodeURI(norm).replace(/#/g, "%23").replace(/\?/g, "%3F")}`);
}

/** Return a human-readable basename from a file:// URI or filesystem path. */
export function uriBasename(uri) {
  const cleaned = normalizeUri(uri);
  if (!cleaned) return "";
  const fsPath = uriToFsPath(cleaned);
  const target = fsPath || cleaned;
  const pathMod = /^[a-zA-Z]:/.test(target) || target.includes("\\") ? path.win32 : path;
  return pathMod.basename(target) || target;
}

/** Parse SQLite conversation_summaries.workspace_uris (JSON array or comma-separated). */
export function parseWorkspaceUris(raw) {
  const text = String(raw || "").trim();
  if (!text) return [];
  if (text.startsWith("[")) {
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) {
        return parsed.filter((u) => typeof u === "string" && u.trim()).map((u) => u.trim());
      }
    } catch {
      // Fall back to comma splitting
    }
  }
  return text
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

/** Extract ordered unique folder URIs from an Antigravity project config JSON object. */
export function extractProjectFolderUris(doc) {
  const out = [];
  const seen = new Set();
  const resources = doc?.projectResources?.resources;
  if (!Array.isArray(resources)) return out;
  for (const res of resources) {
    if (!res || typeof res !== "object") continue;
    const candidates = [
      res.folderUri,
      res.gitFolder && typeof res.gitFolder === "object" ? res.gitFolder.folderUri : null,
      res.folder && typeof res.folder === "object" ? res.folder.folderUri : null,
    ];
    for (const cand of candidates) {
      if (typeof cand !== "string" || !cand.trim()) continue;
      const norm = normalizeUri(cand);
      if (norm && !seen.has(norm)) {
        seen.add(norm);
        out.push(norm);
      }
    }
  }
  return out;
}

/** Read-only incremental resolver for Antigravity projects and conversation assignments. */
export class AntigravityProjectStore {
  constructor({ geminiRoot, projectsDir, homeDir, stateStore = null, localNodeLabel = "" } = {}) {
    this.homeDir = homeDir ? path.resolve(homeDir) : os.homedir();
    this.geminiRoot = geminiRoot
      ? path.resolve(geminiRoot)
      : path.join(this.homeDir, ".gemini", "antigravity-cli");
    this.projectsDir = projectsDir
      ? path.resolve(projectsDir)
      : path.join(path.dirname(this.geminiRoot), "config", "projects");
    this.stateStore = stateStore || null;
    this.localNodeLabel = String(localNodeLabel || "");
    this._projectsById = new Map();
    this._projectByUri = new Map();
    this._projectByPath = new Map();
    this._projectsSig = null;
    this._metaByCid = new Map();
    this._dbSig = null;
  }

  getExternalProjects() {
    return [...this._projectsById.values()]
      .filter((p) => p && p.id && p.id !== "default-cli-project" && p.id !== "outside-of-project")
      .map((p) => ({
        id: p.id,
        name: p.name,
        workspacePaths: [...p.workspacePaths],
      }));
  }

  _getSafeTempRoots() {
    const roots = [this.homeDir];
    const gParent = path.dirname(this.geminiRoot);
    if (isStrictSubdirOfTempRoot(gParent)) roots.push(gParent);
    const pGrandParent = path.dirname(path.dirname(this.projectsDir));
    if (isStrictSubdirOfTempRoot(pGrandParent)) roots.push(pGrandParent);
    else if (isStrictSubdirOfTempRoot(this.projectsDir)) roots.push(this.projectsDir);
    return roots;
  }

  _refreshProjects() {
    let entries;
    try {
      entries = fs.readdirSync(this.projectsDir, { withFileTypes: true });
    } catch {
      const changed = this._projectsById.size > 0 || this._projectsSig !== null;
      this._projectsById.clear();
      this._projectByUri.clear();
      this._projectByPath.clear();
      this._projectsSig = null;
      return changed;
    }

    const files = entries
      .filter((ent) => ent.isFile() && ent.name.endsWith(".json"))
      .map((ent) => ent.name)
      .sort();

    const sigParts = [];
    const filePaths = [];
    for (const name of files) {
      const full = path.join(this.projectsDir, name);
      try {
        const st = fs.statSync(full);
        sigParts.push(`${name}:${st.mtimeMs}:${st.size}`);
        filePaths.push({ full, name });
      } catch {
        // Ignore transient vanished files
      }
    }

    const sig = sigParts.join("|");
    if (sig === this._projectsSig) return false;

    const byId = new Map();
    const byUri = new Map();
    const byPath = new Map();

    for (const { full, name } of filePaths) {
      let doc;
      try {
        doc = JSON.parse(fs.readFileSync(full, "utf8"));
      } catch {
        continue;
      }
      if (!doc || typeof doc !== "object") continue;
      const fallbackId = path.basename(name, ".json");
      const id = String(doc.id || fallbackId).trim();
      if (!id) continue;
      const projName = String(doc.name || "").trim() || id;
      const workspaceUris = extractProjectFolderUris(doc);
      const workspacePaths = [];
      const seenPaths = new Set();
      for (const u of workspaceUris) {
        const p = uriToFsPath(u);
        if (p && !seenPaths.has(p)) {
          seenPaths.add(p);
          workspacePaths.push(p);
        }
      }
      const info = { id, name: projName, workspaceUris, workspacePaths };
      byId.set(id, info);
      for (const u of workspaceUris) {
        byUri.set(u, info);
      }
      for (const p of workspacePaths) {
        const key = pathLookupKey(p);
        if (key) byPath.set(key, info);
      }
    }

    this._projectsById = byId;
    this._projectByUri = byUri;
    this._projectByPath = byPath;
    this._projectsSig = sig;
    return true;
  }

  _matchProjectForUris(uris = []) {
    const primaryPath = uris.length ? uriToFsPath(uris[0]) : "";
    let best = null;
    for (let i = 0; i < uris.length; i++) {
      const u = uris[i];
      const normUri = normalizeUri(u);
      const fsPath = uriToFsPath(u);
      // Only let a secondary URI match if it is nested under the primary workspace path,
      // preventing a leaked daemon CWD (e.g., agyremote) from hijacking an unregistered folder.
      if (i > 0 && primaryPath && !(fsPath && isWithinDir(fsPath, primaryPath))) {
        continue;
      }
      const info =
        (normUri ? this._projectByUri.get(normUri) : null) ||
        (fsPath ? this._projectByPath.get(pathLookupKey(fsPath)) : null) ||
        null;
      if (!info || info.id === "default-cli-project") continue;
      if (!best || (fsPath && best.fsPath && fsPath !== best.fsPath && isWithinDir(fsPath, best.fsPath))) {
        best = { info, fsPath };
      }
    }
    return best ? best.info : null;
  }

  _refreshDb(force = false) {
    const dbPath = path.join(this.geminiRoot, "conversation_summaries.db");
    const walPath = `${dbPath}-wal`;

    let dbSt;
    try {
      dbSt = fs.statSync(dbPath);
    } catch {
      const changed = this._metaByCid.size > 0 || this._dbSig !== null;
      this._metaByCid.clear();
      this._dbSig = null;
      return changed;
    }

    let walSt = null;
    try {
      walSt = fs.statSync(walPath);
    } catch {
      walSt = null;
    }

    const sig = `${dbSt.mtimeMs}:${dbSt.size}:${walSt?.mtimeMs || 0}:${walSt?.size || 0}`;
    if (!force && sig === this._dbSig) return false;

    const rawMeta = new Map();
    let db = null;
    try {
      db = new DatabaseSync(dbPath, { readOnly: true, timeout: 1000 });
      const cols = new Set(
        db
          .prepare("PRAGMA table_info(conversation_summaries)")
          .all()
          .map((r) => String(r.name || "")),
      );
      const hasProjectId = cols.has("project_id");

      const ftsProjectByCid = new Map();
      const hasFts = Boolean(
        db
          .prepare("SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name='conversations_fts'")
          .get(),
      );
      if (hasFts) {
        try {
          const ftsRows = db
            .prepare("SELECT conversation_id, project FROM conversations_fts WHERE project != ''")
            .all();
          for (const fr of ftsRows) {
            const cStr = String(fr.conversation_id || "");
            const pStr = String(fr.project || "").trim();
            if (!cStr || !pStr) continue;
            const prev = ftsProjectByCid.get(cStr);
            if (!prev || (prev === "CLI Project" && pStr !== "CLI Project")) {
              ftsProjectByCid.set(cStr, pStr);
            }
          }
        } catch {
          // Ignore FTS read errors
        }
      }

      const selectSql = hasProjectId
        ? "SELECT conversation_id, title, parent_conversation_id, agent_name, workspace_uris, project_id FROM conversation_summaries"
        : "SELECT conversation_id, title, parent_conversation_id, agent_name, workspace_uris, '' AS project_id FROM conversation_summaries";
      const rows = db.prepare(selectSql).all();

      for (const r of rows) {
        const cid = String(r.conversation_id || "");
        if (!cid) continue;
        const uris = parseWorkspaceUris(r.workspace_uris);
        const workspacePaths = [];
        const seenPaths = new Set();
        for (const u of uris) {
          const p = uriToFsPath(u);
          if (p && !seenPaths.has(p)) {
            seenPaths.add(p);
            workspacePaths.push(p);
          }
        }

        let pid = String(r.project_id || "").trim();
        if (pid === "outside-of-project") pid = "";

        let pname = "";
        if ((pid === "default-cli-project" || !pid) && uris.length > 0) {
          const matchedInfo = this._matchProjectForUris(uris);
          if (matchedInfo) {
            pid = matchedInfo.id;
            pname = matchedInfo.name;
          } else if (pid === "default-cli-project") {
            pid = "";
            pname = uriBasename(uris[0]);
          }
        }

        if (!pname && pid) {
          const pinfo = this._projectsById.get(pid);
          if (pinfo) {
            pname = pinfo.name;
          } else if (ftsProjectByCid.has(cid)) {
            pname = ftsProjectByCid.get(cid);
          } else if (uris.length) {
            pname = uriBasename(uris[0]);
          } else {
            pname = pid;
          }
        } else if (!pname && uris.length) {
          pname = uriBasename(uris[0]);
        }

        rawMeta.set(cid, {
          cid,
          title: String(r.title || ""),
          parentId: String(r.parent_conversation_id || ""),
          agentName: String(r.agent_name || ""),
          workspaceUris: uris,
          workspacePaths,
          projectId: pid,
          projectName: pname,
        });
      }
    } catch {
      return false;
    } finally {
      if (db) {
        try {
          db.close();
        } catch {
          // Ignore close error
        }
      }
    }

    // Second pass: inherit project metadata from nearest ancestor/root for child sessions
    const resolved = new Map();
    for (const [cid, row] of rawMeta.entries()) {
      const isGenericCli = row.projectId === "default-cli-project";
      if ((!isGenericCli && (row.projectId || row.projectName)) || !row.parentId) {
        resolved.set(cid, row);
        continue;
      }
      const visited = new Set([cid]);
      let cur = row.parentId;
      let inherited = null;
      while (cur && !visited.has(cur)) {
        visited.add(cur);
        const anc = rawMeta.get(cur);
        if (!anc) break;
        if (
          (anc.projectId && anc.projectId !== "default-cli-project") ||
          (anc.projectName && anc.projectName !== "CLI Project")
        ) {
          inherited = anc;
          break;
        }
        cur = anc.parentId;
      }
      if (inherited) {
        resolved.set(cid, {
          ...row,
          projectId: inherited.projectId,
          projectName: inherited.projectName,
          workspacePaths: row.workspacePaths.length
            ? row.workspacePaths
            : [...inherited.workspacePaths],
        });
      } else {
        resolved.set(cid, row);
      }
    }

    this._metaByCid = resolved;
    this._dbSig = sig;
    return true;
  }

  refresh() {
    const pChanged = this._refreshProjects();
    this._refreshDb(pChanged);
    if (this.stateStore) {
      this.stateStore.syncExternalProjects("local", this.localNodeLabel, this.getExternalProjects());
    }
  }

  getSessionTitle(sessionId) {
    const sid = String(sessionId || "").trim();
    if (!sid) return "";
    this.refresh();
    const row = this._metaByCid.get(sid);
    return row && typeof row.title === "string" ? row.title.trim() : "";
  }

  getProjectById(projectId) {
    this.refresh();
    const id = String(projectId || "").trim();
    if (!id || id === "default-cli-project") return null;
    if (this.stateStore) {
      const canonId = this.stateStore.resolveCanonicalProjectId(id, { nodeId: "local" }) || id;
      const sp = this.stateStore.getProject(canonId);
      if (sp) {
        return {
          id: sp.id,
          name: sp.name,
          workspacePaths: [...(sp.workspacePaths || [])],
        };
      }
    }
    const info = this._projectsById.get(id) || null;
    if (!info) return null;
    return {
      id: info.id,
      name: info.name,
      workspacePaths: [...info.workspacePaths],
    };
  }

  resolveForSession(session, { processCwd = process.cwd() } = {}) {
    this.refresh();
    const sid = session?.sessionId ? String(session.sessionId) : "";
    const isAgy = !session?.provider || session.provider === "agy";
    const row = isAgy && sid ? this._metaByCid.get(sid) || null : null;
    void processCwd;
    const rawCwd = normalizeFsPath(session?.cwd || "");
    const homeKey = pathLookupKey(this.homeDir);
    const normalizeFolderlessCwd = (candCwd, isFolderless) =>
      isFolderless && candCwd && homeKey && pathLookupKey(candCwd) === homeKey ? "" : candCwd;
    const extractSqlProjectFolders = (p) => {
      const ws =
        Array.isArray(p?.workspacePaths) && p.workspacePaths.length
          ? [...p.workspacePaths]
          : p?.primaryCwd
            ? [p.primaryCwd]
            : [];
      const pc = p?.primaryCwd || ws[0] || "";
      return {
        projectCwd: pc,
        projectWorkspacePaths: ws,
        isFolderless: !pc && ws.length === 0,
      };
    };

    const applyStateOverride = (base) => {
      if (!this.stateStore) return base;
      const ov = sid ? this.stateStore.getChatOverride?.(sid) : null;
      if (ov?.projectOverrideId) {
        const canonId =
          this.stateStore.resolveCanonicalProjectId(ov.projectOverrideId, { nodeId: "local" }) ||
          ov.projectOverrideId;
        const proj = this.stateStore.getProject(canonId);
        if (proj && !proj.hidden && !proj.mergedIntoId) {
          const { projectCwd, projectWorkspacePaths, isFolderless } =
            extractSqlProjectFolders(proj);
          const preservedCwd = normalizeFolderlessCwd(base.cwd || rawCwd || "", isFolderless);
          return {
            cwd: preservedCwd,
            projectId: proj.id,
            projectName: proj.name,
            projectKey: proj.id,
            projectCwd,
            projectWorkspacePaths,
            projectOverridden: true,
          };
        }
      }

      const matched = this.stateStore.resolveProjectForLookup?.({
        nodeId: "local",
        projectId: base.projectId,
        projectKey: base.projectKey,
        cwd: base.projectCwd || base.cwd,
      })?.project;
      if (matched && !matched.hidden && !matched.mergedIntoId) {
        const { projectCwd, projectWorkspacePaths, isFolderless } =
          extractSqlProjectFolders(matched);
        return {
          ...base,
          cwd: normalizeFolderlessCwd(base.cwd, isFolderless), // Never alter a session's real non-home filesystem cwd
          projectId: matched.id,
          projectName: matched.name,
          projectKey: matched.id,
          projectCwd,
          projectWorkspacePaths,
        };
      }
      return base;
    };

    if (row) {
      const projectId = row.projectId || "";
      const projectName = row.projectName || "";
      const pinfo = projectId ? this._projectsById.get(projectId) || null : null;
      const projectWorkspacePaths = pinfo ? [...pinfo.workspacePaths] : [...row.workspacePaths];
      const projectCwd = pinfo ? pinfo.workspacePaths[0] || "" : row.workspacePaths?.[0] || "";

      let projectKey = "__unassigned__";
      if (projectId) {
        projectKey = projectId;
      } else if (projectName) {
        projectKey = row.workspacePaths[0] ? `ws:${row.workspacePaths[0]}` : `name:${projectName}`;
      }

      const existingProjPaths = (pinfo?.workspacePaths || []).filter(isExistingDir);
      const existingRowPaths = row.workspacePaths.filter(isExistingDir);

      let resolvedCwd = session?.cwd || "";
      if (existingProjPaths.length > 0) {
        if (rawCwd && isExistingDir(rawCwd) && existingProjPaths.some((p) => isWithinDir(rawCwd, p))) {
          resolvedCwd = pickGitChildOrSelf(rawCwd, existingRowPaths, this.homeDir);
        } else {
          const matchingRowPaths = existingRowPaths.filter((p) =>
            existingProjPaths.some((pp) => isWithinDir(p, pp)),
          );
          if (matchingRowPaths.length > 0) {
            resolvedCwd = matchingRowPaths.find(hasGitMarker) || matchingRowPaths[0];
          } else {
            resolvedCwd = existingProjPaths.find(hasGitMarker) || existingProjPaths[0];
          }
        }
      } else if (existingRowPaths.length > 0) {
        const primaryRowPath = existingRowPaths[0];
        if (
          rawCwd &&
          existingRowPaths.includes(rawCwd) &&
          isWithinDir(rawCwd, primaryRowPath)
        ) {
          resolvedCwd = pickGitChildOrSelf(rawCwd, existingRowPaths, this.homeDir);
        } else {
          resolvedCwd = pickGitChildOrSelf(primaryRowPath, existingRowPaths, this.homeDir);
        }
      } else {
        resolvedCwd = "";
      }
      if (pinfo && pinfo.workspacePaths.length === 0) {
        resolvedCwd = normalizeFolderlessCwd(resolvedCwd, true);
      }

      return applyStateOverride({
        cwd: resolvedCwd,
        projectId,
        projectName,
        projectKey,
        projectCwd,
        projectWorkspacePaths,
      });
    }

    const matched = rawCwd
      ? this._projectByPath.get(pathLookupKey(rawCwd)) || this._projectByUri.get(fsPathToFileUri(rawCwd)) || null
      : null;
    if (matched) {
      return applyStateOverride({
        cwd: session?.cwd || matched.workspacePaths[0] || "",
        projectId: matched.id,
        projectName: matched.name,
        projectKey: matched.id,
        projectCwd: matched.workspacePaths[0] || rawCwd,
        projectWorkspacePaths: [...matched.workspacePaths],
      });
    }

    if (rawCwd) {
      return applyStateOverride({
        cwd: session.cwd,
        projectId: "",
        projectName: uriBasename(rawCwd),
        projectKey: `ws:${rawCwd}`,
        projectCwd: rawCwd,
        projectWorkspacePaths: [rawCwd],
      });
    }

    return applyStateOverride({
      cwd: "",
      projectId: "",
      projectName: "",
      projectKey: "__unassigned__",
      projectCwd: "",
      projectWorkspacePaths: [],
    });
  }

  listProjects(enrichedSessions = []) {
    this.refresh();
    const byKey = new Map();
    const statsByKey = new Map();
    let hasDefaultCliProject = false;

    for (const s of enrichedSessions || []) {
      if (!s) continue;
      if (s.projectId === "default-cli-project") hasDefaultCliProject = true;
      const key = s.projectKey || "__unassigned__";
      const ts = Date.parse(s.updatedAt || 0) || 0;
      const st = statsByKey.get(key) || { count: 0, latestTs: 0, session: s };
      st.count += 1;
      if (ts > st.latestTs) {
        st.latestTs = ts;
        st.session = s;
      }
      statsByKey.set(key, st);
    }

    const safeTempRoots = this._getSafeTempRoots();

    if (this.stateStore) {
      for (const sp of this.stateStore.listProjects({ nodeId: "local", includeHidden: false })) {
        const st = statsByKey.get(sp.id);
        const cwd = sp.primaryCwd || sp.workspacePaths[0] || "";
        const updatedAt = st?.latestTs
          ? new Date(st.latestTs).toISOString()
          : sp.updatedAt || "";
        byKey.set(sp.id, {
          id: sp.id,
          key: sp.id,
          name: sp.name,
          cwd,
          cwdExists: Boolean(cwd && isExistingDir(cwd)),
          isTemp: Boolean(cwd && isEphemeralTempPath(cwd, safeTempRoots)),
          workspacePaths: [...sp.workspacePaths],
          source: sp.source,
          count: st ? st.count : 0,
          updatedAt,
          _latestTs: st ? st.latestTs : 0,
        });
      }
      if (hasDefaultCliProject && this._projectsById.has("default-cli-project")) {
        const defP = this._projectsById.get("default-cli-project");
        const st = statsByKey.get(defP.id);
        const cwd = defP.workspacePaths[0] || "";
        const updatedAt = st?.latestTs ? new Date(st.latestTs).toISOString() : "";
        byKey.set(defP.id, {
          id: defP.id,
          key: defP.id,
          name: defP.name,
          cwd,
          cwdExists: Boolean(cwd && isExistingDir(cwd)),
          isTemp: Boolean(cwd && isEphemeralTempPath(cwd, safeTempRoots)),
          workspacePaths: [...defP.workspacePaths],
          count: st ? st.count : 0,
          updatedAt,
          _latestTs: st ? st.latestTs : 0,
        });
      }
    } else {
      for (const pinfo of this._projectsById.values()) {
        if (pinfo.id === "outside-of-project") continue;
        if (pinfo.id === "default-cli-project" && !hasDefaultCliProject) continue;
        const st = statsByKey.get(pinfo.id);
        const cwd = pinfo.workspacePaths[0] || "";
        const updatedAt = st?.latestTs ? new Date(st.latestTs).toISOString() : "";
        byKey.set(pinfo.id, {
          id: pinfo.id,
          key: pinfo.id,
          name: pinfo.name,
          cwd,
          cwdExists: Boolean(cwd && isExistingDir(cwd)),
          isTemp: Boolean(cwd && isEphemeralTempPath(cwd, safeTempRoots)),
          workspacePaths: [...pinfo.workspacePaths],
          count: st ? st.count : 0,
          updatedAt,
          _latestTs: st ? st.latestTs : 0,
        });
      }
    }

    for (const [key, st] of statsByKey.entries()) {
      if (byKey.has(key)) continue;
      const s = st.session;
      if (this.stateStore) {
        const hiddenCheck = this.stateStore.resolveProjectForLookup({
          nodeId: "local",
          projectId: s.projectId || "",
          projectKey: key,
          cwd: s.projectCwd || "",
        });
        if (hiddenCheck?.project?.hidden) continue;
      }
      const isUnassigned = key === "__unassigned__";
      const cwd = typeof s.projectCwd === "string" ? s.projectCwd : "";
      const updatedAt = st?.latestTs ? new Date(st.latestTs).toISOString() : "";
      byKey.set(key, {
        id: s.projectId || "",
        key,
        name: s.projectName || (isUnassigned ? "Unassigned" : key),
        cwd,
        cwdExists: Boolean(cwd && isExistingDir(cwd)),
        isTemp: Boolean(cwd && isEphemeralTempPath(cwd, safeTempRoots)),
        workspacePaths: Array.isArray(s.projectWorkspacePaths) ? [...s.projectWorkspacePaths] : [],
        count: st.count,
        updatedAt,
        _latestTs: st.latestTs,
      });
    }

    return [...byKey.values()]
      .sort((a, b) => {
        if (b._latestTs !== a._latestTs) return b._latestTs - a._latestTs;
        const aUn = a.key === "__unassigned__" ? 1 : 0;
        const bUn = b.key === "__unassigned__" ? 1 : 0;
        if (aUn !== bUn) return aUn - bUn;
        return a.name.localeCompare(b.name);
      })
      .map(({ _latestTs, ...item }) => item);
  }
}
