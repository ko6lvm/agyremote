import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

/** Normalize a URI or folder string by trimming whitespace and trailing slashes. */
export function normalizeUri(uri) {
  return String(uri || "").trim().replace(/\/+$/, "");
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

export function isWithinDir(child, parent) {
  return Boolean(child && parent) && (child === parent || child.startsWith(parent + path.sep));
}

function pickGitChildOrSelf(basePath, candidates) {
  if (!hasGitMarker(basePath)) {
    const gitChild = candidates.find(
      (p) => p !== basePath && isWithinDir(p, basePath) && hasGitMarker(p),
    );
    if (gitChild) return gitChild;
  }
  return basePath;
}

/** Normalize a filesystem path while preserving root "/". */
export function normalizeFsPath(p) {
  const s = String(p || "").trim();
  if (!s) return "";
  return s.length > 1 ? s.replace(/\/+$/, "") : s;
}

/** Convert a file:// URI (or raw path) into a normalized filesystem path. */
export function uriToFsPath(uri) {
  const cleaned = normalizeUri(uri);
  if (!cleaned) return "";
  if (cleaned.startsWith("file://")) {
    try {
      return normalizeFsPath(fileURLToPath(cleaned));
    } catch {
      try {
        const parsed = new URL(cleaned);
        return normalizeFsPath(decodeURIComponent(parsed.pathname || ""));
      } catch {
        return normalizeFsPath(cleaned.slice(7));
      }
    }
  }
  return normalizeFsPath(cleaned);
}

/** Convert a normalized filesystem path into a file:// URI. */
export function fsPathToFileUri(fsPath) {
  const norm = normalizeFsPath(fsPath);
  return norm ? normalizeUri(`file://${encodeURI(norm)}`) : "";
}

/** Return a human-readable basename from a file:// URI or filesystem path. */
export function uriBasename(uri) {
  const cleaned = normalizeUri(uri);
  if (!cleaned) return "";
  const fsPath = uriToFsPath(cleaned);
  if (fsPath) return path.basename(fsPath) || fsPath;
  return path.basename(cleaned) || cleaned;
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
  constructor({ geminiRoot, projectsDir } = {}) {
    this.geminiRoot = geminiRoot
      ? path.resolve(geminiRoot)
      : path.join(os.homedir(), ".gemini", "antigravity-cli");
    this.projectsDir = projectsDir
      ? path.resolve(projectsDir)
      : path.join(path.dirname(this.geminiRoot), "config", "projects");
    this._projectsById = new Map();
    this._projectByUri = new Map();
    this._projectByPath = new Map();
    this._projectsSig = null;
    this._metaByCid = new Map();
    this._dbSig = null;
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
        byPath.set(p, info);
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
        (fsPath ? this._projectByPath.get(fsPath) : null) ||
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
  }

  resolveForSession(session, { processCwd = process.cwd() } = {}) {
    this.refresh();
    const sid = session?.sessionId ? String(session.sessionId) : "";
    const isAgy = !session?.provider || session.provider === "agy";
    const row = isAgy && sid ? this._metaByCid.get(sid) || null : null;
    void processCwd;
    const rawCwd = normalizeFsPath(session?.cwd || "");

    if (row) {
      const projectId = row.projectId || "";
      const projectName = row.projectName || "";
      const pinfo = projectId ? this._projectsById.get(projectId) || null : null;
      const projectWorkspacePaths = pinfo?.workspacePaths?.length
        ? [...pinfo.workspacePaths]
        : [...row.workspacePaths];
      const projectCwd = pinfo?.workspacePaths?.[0] || row.workspacePaths?.[0] || "";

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
          resolvedCwd = pickGitChildOrSelf(rawCwd, existingRowPaths);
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
          resolvedCwd = pickGitChildOrSelf(rawCwd, existingRowPaths);
        } else {
          resolvedCwd = pickGitChildOrSelf(primaryRowPath, existingRowPaths);
        }
      } else {
        resolvedCwd = "";
      }

      return {
        cwd: resolvedCwd,
        projectId,
        projectName,
        projectKey,
        projectCwd,
        projectWorkspacePaths,
      };
    }

    const matched = rawCwd
      ? this._projectByPath.get(rawCwd) || this._projectByUri.get(fsPathToFileUri(rawCwd)) || null
      : null;
    if (matched) {
      return {
        cwd: session?.cwd || matched.workspacePaths[0] || "",
        projectId: matched.id,
        projectName: matched.name,
        projectKey: matched.id,
        projectCwd: matched.workspacePaths[0] || rawCwd,
        projectWorkspacePaths: [...matched.workspacePaths],
      };
    }

    if (rawCwd) {
      return {
        cwd: session.cwd,
        projectId: "",
        projectName: uriBasename(rawCwd),
        projectKey: `ws:${rawCwd}`,
        projectCwd: rawCwd,
        projectWorkspacePaths: [rawCwd],
      };
    }

    return {
      cwd: "",
      projectId: "",
      projectName: "",
      projectKey: "__unassigned__",
      projectCwd: "",
      projectWorkspacePaths: [],
    };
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

    for (const pinfo of this._projectsById.values()) {
      if (pinfo.id === "default-cli-project" && !hasDefaultCliProject) continue;
      const st = statsByKey.get(pinfo.id);
      byKey.set(pinfo.id, {
        id: pinfo.id,
        key: pinfo.id,
        name: pinfo.name,
        cwd: pinfo.workspacePaths[0] || "",
        workspacePaths: [...pinfo.workspacePaths],
        count: st ? st.count : 0,
        _latestTs: st ? st.latestTs : 0,
      });
    }

    for (const [key, st] of statsByKey.entries()) {
      if (byKey.has(key)) continue;
      const s = st.session;
      const isUnassigned = key === "__unassigned__";
      byKey.set(key, {
        id: s.projectId || "",
        key,
        name: s.projectName || (isUnassigned ? "Unassigned" : key),
        cwd: typeof s.projectCwd === "string" ? s.projectCwd : "",
        workspacePaths: Array.isArray(s.projectWorkspacePaths) ? [...s.projectWorkspacePaths] : [],
        count: st.count,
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
