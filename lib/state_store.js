import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { getConfigDir } from "./config.js";
import { normalizeFsPath, pathLookupKey, uriToFsPath } from "./projects.js";

const VALID_SESSION_ID_RE = /^[a-zA-Z0-9._-]+$/;
const MAX_CUSTOM_TITLE_LEN = 160;

function badStateError(msg, statusCode = 400) {
  const err = new Error(msg);
  err.statusCode = statusCode;
  return err;
}

function normalizePathList(rawPaths, fallbackCwd = "") {
  const arr = Array.isArray(rawPaths) ? rawPaths : rawPaths ? [rawPaths] : [];
  if (fallbackCwd) arr.unshift(fallbackCwd);
  const out = [];
  const seen = new Set();
  for (const item of arr) {
    if (typeof item !== "string" || !item.trim()) continue;
    const fsPath = uriToFsPath(item) || normalizeFsPath(item);
    if (!fsPath) continue;
    const key = pathLookupKey(fsPath);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(fsPath);
  }
  return out;
}

function sanitizeNodeId(nodeId) {
  const clean = String(nodeId || "local").trim();
  return clean || "local";
}

function stripProjectLookupPrefixes(rawIdOrAlias, nodeId = null) {
  const raw = String(rawIdOrAlias || "").trim();
  if (!raw) return { raw: "", stripped: "" };
  let stripped = raw;
  if (nodeId) {
    const nid = sanitizeNodeId(nodeId);
    const nodePrefix = `node:${nid}:`;
    if (stripped.startsWith(nodePrefix)) {
      stripped = stripped.slice(nodePrefix.length);
    }
  }
  if (stripped.startsWith("id:")) {
    stripped = stripped.slice(3);
  }
  return { raw, stripped };
}

/** Build a normalized alias key for `project_aliases`. */
export function makeProjectAliasKey(nodeId, kind, value) {
  const nid = sanitizeNodeId(nodeId);
  const k = String(kind || "").trim();
  if (!k) return "";
  let v = String(value || "").trim();
  if (!v) return "";
  if (k === "path" || k === "merge_path") {
    const fsPath = uriToFsPath(v) || normalizeFsPath(v);
    v = pathLookupKey(fsPath);
    if (!v) return "";
  }
  return `${nid}:${k}:${v}`;
}

function hydrateProjectRow(row) {
  if (!row) return null;
  let workspacePaths = [];
  try {
    const parsed = JSON.parse(String(row.workspace_paths_json || "[]"));
    if (Array.isArray(parsed)) {
      workspacePaths = parsed.filter((x) => typeof x === "string" && x);
    }
  } catch {
    workspacePaths = [];
  }
  const primaryCwd = String(row.primary_cwd || workspacePaths[0] || "");
  if (primaryCwd && !workspacePaths.length) {
    workspacePaths = [primaryCwd];
  }
  return {
    id: String(row.id),
    nodeId: String(row.node_id || "local"),
    nodeLabel: String(row.node_label || ""),
    name: String(row.name || row.id),
    primaryCwd,
    workspacePaths,
    source: String(row.source || "manual"),
    externalId: String(row.external_id || ""),
    nameCustomized: Boolean(row.name_customized),
    hidden: Boolean(row.hidden),
    deletedOnDiskAt: row.deleted_on_disk_at || null,
    mergedIntoId: row.merged_into_id || null,
    createdAt: String(row.created_at || ""),
    updatedAt: String(row.updated_at || ""),
  };
}

function hydrateChatOverrideRow(row) {
  if (!row) {
    return {
      customTitle: null,
      archived: false,
      archivedAt: null,
      projectOverrideId: null,
      updatedAt: null,
    };
  }
  const archived = Boolean(row.archived);
  return {
    customTitle:
      typeof row.custom_title === "string" && row.custom_title.trim()
        ? row.custom_title.trim().slice(0, MAX_CUSTOM_TITLE_LEN)
        : null,
    archived,
    archivedAt: archived && row.archived_at ? String(row.archived_at) : null,
    projectOverrideId:
      typeof row.project_override_id === "string" && row.project_override_id.trim()
        ? row.project_override_id.trim()
        : null,
    updatedAt: row.updated_at ? String(row.updated_at) : null,
  };
}

function stripMonitorSteps(steps) {
  if (!Array.isArray(steps)) return [];
  return steps.filter((s) => s && typeof s === "object" && !s.is_monitor && s.step_type !== "SAFETY_MONITOR");
}

/**
 * Unified WAL-mode SQLite store (`~/.config/agyremote/state.sqlite`) for:
 *  - Explicit per-device & retired-merged Project Registry (`projects`, `project_aliases`)
 *  - Per-chat overrides (`chat_overrides`: custom title, archive flag, project move override)
 *  - Non-destructive step-level Usage Ledger (`usage_transcripts`, `usage_meta`, `usage_monitor_events`)
 */
export class StateStore {
  constructor(opts = {}) {
    this.configDir = getConfigDir(opts);
    this.dbPath = opts.stateDbPath
      ? path.resolve(opts.stateDbPath)
      : path.join(this.configDir, "state.sqlite");
    fs.mkdirSync(path.dirname(this.dbPath), { recursive: true, mode: 0o700 });

    this.db = new DatabaseSync(this.dbPath, { timeout: 2000 });
    this._closed = false;
    this._inTx = false;
    this._readCache = null;
    this._retiredNodesCache = null;
    this._lastExternalSyncSig = new Map();
    this.version = 0;
    this.purgeVersion = 0;
    this._initSchema();

    if (process.platform !== "win32") {
      try {
        fs.chmodSync(this.dbPath, 0o600);
      } catch {
        // Ignore chmod errors
      }
    }
  }

  _initSchema() {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 2000;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS schema_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        node_id TEXT NOT NULL DEFAULT 'local',
        node_label TEXT NOT NULL DEFAULT '',
        name TEXT NOT NULL,
        primary_cwd TEXT NOT NULL DEFAULT '',
        workspace_paths_json TEXT NOT NULL DEFAULT '[]',
        source TEXT NOT NULL DEFAULT 'manual',
        external_id TEXT NOT NULL DEFAULT '',
        name_customized INTEGER NOT NULL DEFAULT 0,
        hidden INTEGER NOT NULL DEFAULT 0,
        deleted_on_disk_at TEXT,
        merged_into_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_projects_node ON projects(node_id, hidden);

      CREATE TABLE IF NOT EXISTS project_aliases (
        alias_key TEXT PRIMARY KEY,
        target_project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_project_aliases_target ON project_aliases(target_project_id);

      CREATE TABLE IF NOT EXISTS chat_overrides (
        session_id TEXT PRIMARY KEY,
        custom_title TEXT,
        archived INTEGER NOT NULL DEFAULT 0,
        archived_at TEXT,
        project_override_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_chat_overrides_project ON chat_overrides(project_override_id);

      CREATE TABLE IF NOT EXISTS usage_transcripts (
        cid TEXT PRIMARY KEY,
        node_id TEXT NOT NULL DEFAULT 'local',
        node_label TEXT NOT NULL DEFAULT '',
        mtime_ns TEXT NOT NULL,
        size INTEGER NOT NULL,
        first_ts_ms INTEGER,
        last_ts_ms INTEGER,
        steps_json TEXT NOT NULL,
        deleted_on_disk_at TEXT,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_usage_transcripts_node ON usage_transcripts(node_id);

      CREATE TABLE IF NOT EXISTS usage_meta (
        cid TEXT PRIMARY KEY,
        node_id TEXT NOT NULL DEFAULT 'local',
        node_label TEXT NOT NULL DEFAULT '',
        meta_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS usage_monitor_events (
        monitor_id TEXT PRIMARY KEY,
        node_id TEXT NOT NULL DEFAULT 'local',
        ts_ms INTEGER NOT NULL,
        event_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_usage_monitor_ts ON usage_monitor_events(ts_ms);
    `);

    // Forward-compatible column guard in case an older schema existed
    const cols = new Set(
      this.db.prepare("PRAGMA table_info(projects)").all().map((r) => String(r.name || "")),
    );
    if (!cols.has("name_customized")) {
      this.db.exec("ALTER TABLE projects ADD COLUMN name_customized INTEGER NOT NULL DEFAULT 0");
    }
    if (!cols.has("node_label")) {
      this.db.exec("ALTER TABLE projects ADD COLUMN node_label TEXT NOT NULL DEFAULT ''");
    }

    if (!this._getSchemaMeta("hide_outside_of_project_v1")) {
      const nowIso = new Date().toISOString();
      this.db
        .prepare(
          `UPDATE projects
           SET hidden = 1, updated_at = ?
           WHERE hidden = 0 AND (
             external_id = 'outside-of-project'
             OR id = 'outside-of-project'
             OR id LIKE '%:outside-of-project'
           )`,
        )
        .run(nowIso);
      this._setSchemaMeta("hide_outside_of_project_v1", nowIso);
    }
  }

  _invalidateReadCache() {
    this._readCache = null;
    this._retiredNodesCache = null;
  }

  _ensureReadCache() {
    if (this._readCache && !this._inTx) {
      return this._readCache;
    }
    const projRows = this.db
      .prepare("SELECT * FROM projects ORDER BY node_id ASC, name COLLATE NOCASE ASC, id ASC")
      .all();
    const aliasRows = this.db.prepare("SELECT alias_key, target_project_id FROM project_aliases").all();
    const overrideRows = this.db.prepare("SELECT * FROM chat_overrides").all();

    const sortedProjects = [];
    const projectsById = new Map();
    const scopedProjId = new Map();
    const activeProjectsByPathKey = new Map();
    for (const row of projRows) {
      const p = hydrateProjectRow(row);
      if (!p) continue;
      sortedProjects.push(p);
      projectsById.set(p.id, p);
      scopedProjId.set(`${p.nodeId}\0${p.id}`, p.id);
      if (!p.hidden && !p.mergedIntoId) {
        const seenPathKeys = new Set();
        const candidatePaths = [...p.workspacePaths];
        if (p.primaryCwd) candidatePaths.push(p.primaryCwd);
        for (const wp of candidatePaths) {
          const pk = makeProjectAliasKey(p.nodeId, "path", wp);
          if (!pk || seenPathKeys.has(pk)) continue;
          seenPathKeys.add(pk);
          let bucket = activeProjectsByPathKey.get(pk);
          if (!bucket) {
            bucket = [];
            activeProjectsByPathKey.set(pk, bucket);
          }
          bucket.push(p);
        }
      }
    }

    const aliasToTargetId = new Map();
    for (const ar of aliasRows) {
      if (ar?.alias_key && ar?.target_project_id) {
        aliasToTargetId.set(String(ar.alias_key), String(ar.target_project_id));
      }
    }

    const chatOverridesBySid = new Map();
    for (const orow of overrideRows) {
      const sid = String(orow?.session_id || "");
      if (!sid) continue;
      const hydrated = hydrateChatOverrideRow(orow);
      if (hydrated.customTitle || hydrated.archived || hydrated.projectOverrideId) {
        chatOverridesBySid.set(sid, hydrated);
      }
    }

    const cache = {
      sortedProjects,
      projectsById,
      scopedProjId,
      activeProjectsByPathKey,
      aliasToTargetId,
      chatOverridesBySid,
    };
    if (!this._inTx) {
      this._readCache = cache;
    }
    return cache;
  }

  close() {
    if (this._closed) return;
    this._closed = true;
    this._invalidateReadCache();
    try {
      this.db.close();
    } catch {
      // Ignore close error
    }
  }

  _withTx(fn) {
    this.db.exec("BEGIN");
    const prevInTx = this._inTx;
    this._inTx = true;
    this._invalidateReadCache();
    try {
      const res = fn();
      this.db.exec("COMMIT");
      return res;
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // Ignore rollback failure
      }
      throw err;
    } finally {
      this._inTx = prevInTx;
      this._invalidateReadCache();
    }
  }

  _getSchemaMeta(key) {
    const row = this.db.prepare("SELECT value FROM schema_meta WHERE key = ?").get(String(key));
    return row ? String(row.value) : null;
  }

  _setSchemaMeta(key, value) {
    this.db
      .prepare(
        `INSERT INTO schema_meta (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      )
      .run(String(key), String(value));
  }

  /**
   * One-time non-destructive import of legacy `~/.config/agyremote/chat_meta.json` into `chat_overrides`.
   * Reads `chat_meta.json` read-only and leaves it on disk as a backup.
   */
  migrateLegacyChatMeta(chatMetaPath = null) {
    if (this._getSchemaMeta("migrated_chat_meta_v1")) {
      return { migrated: false, count: 0 };
    }
    const targetPath = chatMetaPath
      ? path.resolve(chatMetaPath)
      : path.join(this.configDir, "chat_meta.json");
    let parsed = null;
    try {
      const raw = fs.readFileSync(targetPath, "utf8");
      parsed = JSON.parse(raw);
    } catch {
      parsed = null;
    }

    let imported = 0;
    const nowIso = new Date().toISOString();
    this._withTx(() => {
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const upsert = this.db.prepare(`
          INSERT INTO chat_overrides (session_id, custom_title, archived, archived_at, project_override_id, updated_at)
          VALUES (?, ?, ?, ?, NULL, ?)
          ON CONFLICT(session_id) DO NOTHING
        `);
        for (const [sid, rawVal] of Object.entries(parsed)) {
          if (!VALID_SESSION_ID_RE.test(sid) || !rawVal || typeof rawVal !== "object") continue;
          const customTitle =
            typeof rawVal.customTitle === "string" && rawVal.customTitle.trim()
              ? rawVal.customTitle.trim().slice(0, MAX_CUSTOM_TITLE_LEN)
              : null;
          const archived = rawVal.archived ? 1 : 0;
          const archivedAt =
            archived && typeof rawVal.archivedAt === "string" && rawVal.archivedAt.trim()
              ? rawVal.archivedAt.trim()
              : archived
                ? nowIso
                : null;
          if (!customTitle && !archived) continue;
          const updatedAt =
            typeof rawVal.updatedAt === "string" && rawVal.updatedAt.trim()
              ? rawVal.updatedAt.trim()
              : nowIso;
          const info = upsert.run(sid, customTitle, archived, archivedAt, updatedAt);
          if (info?.changes > 0) imported += 1;
        }
      }
      this._setSchemaMeta("migrated_chat_meta_v1", nowIso);
    });
    return { migrated: true, count: imported };
  }

  getProject(id) {
    const clean = String(id || "").trim();
    if (!clean) return null;
    if (this._inTx) {
      const row = this.db.prepare("SELECT * FROM projects WHERE id = ?").get(clean);
      return hydrateProjectRow(row);
    }
    const p = this._ensureReadCache().projectsById.get(clean);
    return p ? { ...p, workspacePaths: [...p.workspacePaths] } : null;
  }

  listProjects({ nodeId = null, includeHidden = false, includeMerged = false } = {}) {
    if (this._inTx) {
      const clauses = [];
      const params = [];
      if (nodeId) {
        clauses.push("node_id = ?");
        params.push(sanitizeNodeId(nodeId));
      }
      if (!includeHidden) {
        clauses.push("hidden = 0");
      }
      if (!includeMerged) {
        clauses.push("merged_into_id IS NULL");
      }
      const whereSql = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
      const rows = this.db
        .prepare(`SELECT * FROM projects ${whereSql} ORDER BY node_id ASC, name COLLATE NOCASE ASC, id ASC`)
        .all(...params);
      return rows.map(hydrateProjectRow);
    }
    const nidFilter = nodeId ? sanitizeNodeId(nodeId) : null;
    const out = [];
    for (const p of this._ensureReadCache().sortedProjects) {
      if (nidFilter && p.nodeId !== nidFilter) continue;
      if (!includeHidden && p.hidden) continue;
      if (!includeMerged && p.mergedIntoId) continue;
      out.push({ ...p, workspacePaths: [...p.workspacePaths] });
    }
    return out;
  }

  _findProjectsForPath(nodeId = "local", fsPath = "", { includeHidden = false } = {}) {
    const nid = sanitizeNodeId(nodeId);
    const targetKey = makeProjectAliasKey(nid, "path", fsPath);
    if (!targetKey) return [];
    if (!this._inTx && !includeHidden) {
      return (this._ensureReadCache().activeProjectsByPathKey.get(targetKey) || []).map((p) => ({
        ...p,
        workspacePaths: [...p.workspacePaths],
      }));
    }
    const sql = includeHidden
      ? "SELECT * FROM projects WHERE node_id = ? AND merged_into_id IS NULL ORDER BY hidden ASC, updated_at DESC, id ASC"
      : "SELECT * FROM projects WHERE node_id = ? AND merged_into_id IS NULL AND hidden = 0 ORDER BY name COLLATE NOCASE ASC, id ASC";
    const rows = this.db.prepare(sql).all(nid);
    const matches = [];
    for (const row of rows) {
      const p = hydrateProjectRow(row);
      if (!p) continue;
      const candPaths = [...p.workspacePaths];
      if (p.primaryCwd) candPaths.push(p.primaryCwd);
      if (candPaths.some((wp) => makeProjectAliasKey(nid, "path", wp) === targetKey)) {
        matches.push(p);
      }
    }
    return matches;
  }

  getHiddenWorkspacePaths(nodeId = "local") {
    const nid = sanitizeNodeId(nodeId);
    const rows = this.db
      .prepare("SELECT primary_cwd, workspace_paths_json FROM projects WHERE node_id = ? AND hidden = 1")
      .all(nid);
    const hidden = new Set();
    for (const r of rows) {
      if (r.primary_cwd) {
        const k = pathLookupKey(r.primary_cwd);
        if (k) hidden.add(k);
      }
      try {
        const list = JSON.parse(String(r.workspace_paths_json || "[]"));
        if (Array.isArray(list)) {
          for (const p of list) {
            const k = pathLookupKey(p);
            if (k) hidden.add(k);
          }
        }
      } catch {
        // Ignore corrupt json
      }
    }
    // Never suppress a folder that is still used by another active project on this device.
    for (const ap of this.listProjects({ nodeId: nid, includeHidden: false })) {
      const activePaths = [...(ap.workspacePaths || [])];
      if (ap.primaryCwd) activePaths.push(ap.primaryCwd);
      for (const p of activePaths) {
        const k = pathLookupKey(p);
        if (k) hidden.delete(k);
      }
    }
    return hidden;
  }

  /** Follow `project_aliases` and `merged_into_id` chains with a cycle guard. */
  resolveCanonicalProjectId(rawIdOrAlias, { nodeId = null } = {}) {
    const { raw, stripped: cleanRaw } = stripProjectLookupPrefixes(rawIdOrAlias, nodeId);
    if (!raw || raw === "__unassigned__" || cleanRaw === "__unassigned__") return null;

    if (this._inTx) {
      let startId = null;
      if (nodeId) {
        const nid = sanitizeNodeId(nodeId);
        const scopedProj = this.db
          .prepare("SELECT id FROM projects WHERE id IN (?, ?, ?) AND node_id = ?")
          .get(raw, cleanRaw, `node:${nid}:${cleanRaw}`, nid);
        if (scopedProj?.id) {
          startId = String(scopedProj.id);
        }
      }
      if (!startId) {
        const directProj = this.db.prepare("SELECT id, node_id FROM projects WHERE id = ?").get(raw);
        if (
          directProj?.id &&
          (!nodeId || directProj.node_id === sanitizeNodeId(nodeId) || raw.startsWith("node:"))
        ) {
          startId = String(directProj.id);
        }
      }
      if (!startId) {
        const candidates = [raw];
        if (nodeId) {
          const nid = sanitizeNodeId(nodeId);
          for (const cand of new Set([raw, cleanRaw].filter(Boolean))) {
            candidates.push(
              makeProjectAliasKey(nid, "id", cand),
              makeProjectAliasKey(nid, "external_id", cand),
              makeProjectAliasKey(nid, "merge", cand),
              makeProjectAliasKey(nid, "key", cand),
            );
          }
        }
        const getAlias = this.db.prepare("SELECT target_project_id FROM project_aliases WHERE alias_key = ?");
        for (const ak of candidates) {
          if (!ak) continue;
          const aRow = getAlias.get(ak);
          if (aRow?.target_project_id) {
            startId = String(aRow.target_project_id);
            break;
          }
        }
      }
      if (!startId) return null;

      let cur = startId;
      const visited = new Set([cur]);
      const getMerge = this.db.prepare("SELECT id, merged_into_id FROM projects WHERE id = ?");
      while (cur) {
        const row = getMerge.get(cur);
        if (!row) return null;
        if (!row.merged_into_id) return String(row.id);
        const nxt = String(row.merged_into_id);
        if (visited.has(nxt)) return String(row.id);
        visited.add(nxt);
        cur = nxt;
      }
      return null;
    }

    const cache = this._ensureReadCache();
    let startId = null;
    if (nodeId) {
      const nid = sanitizeNodeId(nodeId);
      startId =
        cache.scopedProjId.get(`${nid}\0${raw}`) ||
        cache.scopedProjId.get(`${nid}\0${cleanRaw}`) ||
        cache.scopedProjId.get(`${nid}\0node:${nid}:${cleanRaw}`) ||
        null;
    }
    if (!startId && cache.projectsById.has(raw)) {
      const directProj = cache.projectsById.get(raw);
      if (directProj && (!nodeId || directProj.nodeId === sanitizeNodeId(nodeId) || raw.startsWith("node:"))) {
        startId = raw;
      }
    }
    if (!startId) {
      const candidates = [raw];
      if (nodeId) {
        const nid = sanitizeNodeId(nodeId);
        for (const cand of new Set([raw, cleanRaw].filter(Boolean))) {
          candidates.push(
            makeProjectAliasKey(nid, "id", cand),
            makeProjectAliasKey(nid, "external_id", cand),
            makeProjectAliasKey(nid, "merge", cand),
            makeProjectAliasKey(nid, "key", cand),
          );
        }
      }
      for (const ak of candidates) {
        if (!ak) continue;
        const target = cache.aliasToTargetId.get(ak);
        if (target) {
          startId = target;
          break;
        }
      }
    }
    if (!startId) return null;

    let cur = startId;
    const visited = new Set([cur]);
    while (cur) {
      const proj = cache.projectsById.get(cur);
      if (!proj) return null;
      if (!proj.mergedIntoId) return proj.id;
      const nxt = String(proj.mergedIntoId);
      if (visited.has(nxt)) return proj.id;
      visited.add(nxt);
      cur = nxt;
    }
    return null;
  }

  /**
   * Resolve a session's Antigravity ID / workspace key / path to a canonical SQLite project.
   * Returns `{ project, matchedBy }` or `null`.
   */
  resolveProjectForLookup({ nodeId = "local", projectId = "", projectKey = "", cwd = "" } = {}) {
    const nid = sanitizeNodeId(nodeId);
    const idCandidates = [];
    const seenVals = new Set();
    const pushCand = (val, by) => {
      if (!val || seenVals.has(val)) return;
      seenVals.add(val);
      idCandidates.push({ val, by });
    };
    const pathCandidates = [];
    const seenPathKeys = new Set();
    const pushPathCand = (fsPath, by, mergeBy) => {
      const ak = makeProjectAliasKey(nid, "path", fsPath);
      if (!ak || seenPathKeys.has(ak)) return;
      seenPathKeys.add(ak);
      pathCandidates.push({ fsPath, ak, by, mergeBy });
    };

    const { raw: rawPid, stripped: cleanPid } = stripProjectLookupPrefixes(projectId, nid);
    if (
      cleanPid &&
      cleanPid !== "default-cli-project" &&
      cleanPid !== "outside-of-project" &&
      cleanPid !== "__unassigned__"
    ) {
      for (const cand of new Set([rawPid, cleanPid].filter(Boolean))) {
        pushCand(cand, "id");
        pushCand(makeProjectAliasKey(nid, "id", cand), "alias_id");
        pushCand(makeProjectAliasKey(nid, "external_id", cand), "alias_ext");
        pushCand(makeProjectAliasKey(nid, "merge", cand), "alias_merge");
      }
    }
    const { raw: rawKey, stripped: cleanKey } = stripProjectLookupPrefixes(projectKey, nid);
    if (cleanKey && cleanKey !== "__unassigned__") {
      for (const cand of new Set([rawKey, cleanKey].filter(Boolean))) {
        pushCand(cand, "key");
        pushCand(makeProjectAliasKey(nid, "key", cand), "alias_key");
        pushCand(makeProjectAliasKey(nid, "id", cand), "alias_key_id");
        pushCand(makeProjectAliasKey(nid, "merge", cand), "alias_key_merge");
      }
      if (cleanKey.startsWith("ws:") || cleanKey.startsWith("cwd:")) {
        const keyPath = cleanKey.startsWith("ws:") ? cleanKey.slice(3) : cleanKey.slice(4);
        if (keyPath) {
          pushPathCand(keyPath, "key_path", "key_merge_path");
        }
      }
    }
    if (cwd) {
      pushPathCand(cwd, "path", "merge_path");
    }

    // Phase 1: exact ID / key / merge lookups
    for (const c of idCandidates) {
      if (!c.val) continue;
      const canonId = this.resolveCanonicalProjectId(c.val, { nodeId: nid });
      if (canonId) {
        const proj = this.getProject(canonId);
        if (proj) return { project: proj, matchedBy: c.by };
      }
    }

    // Phase 2: unambiguous path fallback (never guess when 2+ active projects share a path)
    for (const pc of pathCandidates) {
      const activeMatches = this._findProjectsForPath(nid, pc.fsPath, { includeHidden: false });
      if (activeMatches.length === 1) {
        return { project: activeMatches[0], matchedBy: pc.by };
      }
      if (activeMatches.length > 1) {
        continue;
      }
      for (const [ak, by] of [
        [pc.ak, pc.by],
        [makeProjectAliasKey(nid, "merge_path", pc.fsPath), pc.mergeBy],
      ]) {
        if (!ak) continue;
        const canonId = this.resolveCanonicalProjectId(ak, { nodeId: nid });
        if (canonId) {
          const proj = this.getProject(canonId);
          if (proj) return { project: proj, matchedBy: by };
        }
      }
    }
    return null;
  }

  _upsertAlias(aliasKey, targetProjectId, kind, nowIso) {
    if (!aliasKey || !targetProjectId) return;
    this.db
      .prepare(
        `INSERT INTO project_aliases (alias_key, target_project_id, kind, created_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(alias_key) DO UPDATE SET
           target_project_id = excluded.target_project_id,
           kind = excluded.kind`,
      )
      .run(aliasKey, targetProjectId, kind, nowIso);
  }

  _insertMissingAlias(aliasKey, targetProjectId, kind, nowIso) {
    if (!aliasKey || !targetProjectId) return;
    this.db
      .prepare(
        `INSERT INTO project_aliases (alias_key, target_project_id, kind, created_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(alias_key) DO NOTHING`,
      )
      .run(aliasKey, targetProjectId, kind, nowIso);
  }

  /**
   * Seed/sync external Antigravity projects into `projects` without ever resurrecting
   * user-hidden or merged projects, and without deleting vanished external projects.
   */
  syncExternalProjects(nodeId = "local", nodeLabel = "", externalProjects = []) {
    const nid = sanitizeNodeId(nodeId);
    const nLabel = String(nodeLabel || "");
    const normalizedExt = [];
    for (const ep of Array.isArray(externalProjects) ? externalProjects : []) {
      if (!ep || typeof ep !== "object") continue;
      const extId = String(ep.id || "").trim();
      if (!extId || extId === "default-cli-project" || extId === "outside-of-project") continue;
      const wsPaths = normalizePathList(ep.workspacePaths || ep.workspace_uris || []);
      const name = String(ep.name || "").trim() || extId;
      normalizedExt.push({ id: extId, name, wsPaths });
    }

    const sig = JSON.stringify({ nLabel, normalizedExt });
    if (this._lastExternalSyncSig.get(nid) === sig) {
      return { changed: false };
    }

    const nowIso = new Date().toISOString();
    let changed = false;

    this._withTx(() => {
      const seenExtIds = new Set();
      for (const ext of normalizedExt) {
        seenExtIds.add(ext.id);
        const storedId = nid === "local" ? ext.id : `node:${nid}:${ext.id}`;

        // Check existing row scoped to node_id or via alias (never collide with another device's UUID)
        let existingRow = this.db
          .prepare("SELECT * FROM projects WHERE (id = ? AND node_id = ?) OR (id = ? AND node_id = ?) OR (node_id = ? AND external_id = ?)")
          .get(storedId, nid, ext.id, nid, nid, ext.id);

        if (!existingRow) {
          const idAk = makeProjectAliasKey(nid, "id", ext.id);
          const extAk = makeProjectAliasKey(nid, "external_id", ext.id);
          for (const ak of [idAk, extAk]) {
            if (!ak) continue;
            const aRow = this.db.prepare("SELECT target_project_id FROM project_aliases WHERE alias_key = ?").get(ak);
            if (aRow?.target_project_id) {
              existingRow = this.db.prepare("SELECT * FROM projects WHERE id = ?").get(aRow.target_project_id);
              if (existingRow) break;
            }
          }
        }
        if (!existingRow) {
          for (const p of ext.wsPaths) {
            const pathMatches = this._findProjectsForPath(nid, p, { includeHidden: true });
            const manualMatch = pathMatches.find(
              (cand) =>
                cand.source === "manual" &&
                !cand.externalId &&
                !cand.mergedIntoId &&
                (cand.name.toLowerCase() === ext.name.toLowerCase() || !cand.nameCustomized),
            );
            if (manualMatch) {
              existingRow = this.db.prepare("SELECT * FROM projects WHERE id = ?").get(manualMatch.id);
              if (existingRow) break;
            }
            const ak = makeProjectAliasKey(nid, "path", p);
            if (!ak) continue;
            const aRow = this.db.prepare("SELECT target_project_id FROM project_aliases WHERE alias_key = ?").get(ak);
            if (aRow?.target_project_id) {
              const aliasRow = this.db.prepare("SELECT * FROM projects WHERE id = ?").get(aRow.target_project_id);
              if (
                aliasRow &&
                aliasRow.source === "manual" &&
                !aliasRow.external_id &&
                !aliasRow.merged_into_id &&
                (String(aliasRow.name || "").toLowerCase() === ext.name.toLowerCase() || !aliasRow.name_customized)
              ) {
                existingRow = aliasRow;
                break;
              }
            }
          }
        }

        if (!existingRow) {
          const primaryCwd = ext.wsPaths[0] || "";
          this.db
            .prepare(
              `INSERT INTO projects (
                 id, node_id, node_label, name, primary_cwd, workspace_paths_json,
                 source, external_id, name_customized, hidden, deleted_on_disk_at, merged_into_id,
                 created_at, updated_at
               ) VALUES (?, ?, ?, ?, ?, ?, 'antigravity', ?, 0, 0, NULL, NULL, ?, ?)`,
            )
            .run(storedId, nid, nLabel, ext.name, primaryCwd, JSON.stringify(ext.wsPaths), ext.id, nowIso, nowIso);
          this._insertMissingAlias(makeProjectAliasKey(nid, "id", ext.id), storedId, "id", nowIso);
          this._insertMissingAlias(makeProjectAliasKey(nid, "external_id", ext.id), storedId, "external_id", nowIso);
          if (storedId !== ext.id) {
            this._insertMissingAlias(makeProjectAliasKey(nid, "id", storedId), storedId, "id", nowIso);
          }
          for (const p of ext.wsPaths) {
            this._insertMissingAlias(makeProjectAliasKey(nid, "path", p), storedId, "path", nowIso);
          }
          changed = true;
          continue;
        }

        const targetId = this.resolveCanonicalProjectId(existingRow.id, { nodeId: nid }) || existingRow.id;
        // Never overwrite hidden/merged or manually hidden projects
        if (existingRow.hidden || existingRow.merged_into_id) {
          if (existingRow.deleted_on_disk_at) {
            this.db
              .prepare("UPDATE projects SET deleted_on_disk_at = NULL, updated_at = ? WHERE id = ?")
              .run(nowIso, existingRow.id);
            changed = true;
          }
          this._insertMissingAlias(makeProjectAliasKey(nid, "id", ext.id), targetId, "id", nowIso);
          this._insertMissingAlias(makeProjectAliasKey(nid, "external_id", ext.id), targetId, "external_id", nowIso);
          continue;
        }

        if (existingRow.source === "antigravity" || existingRow.external_id === ext.id) {
          const prevPaths = hydrateProjectRow(existingRow)?.workspacePaths || [];
          const mergedPaths = normalizePathList([...prevPaths, ...ext.wsPaths]);
          const nextName = existingRow.name_customized ? existingRow.name : ext.name;
          const nextPrimary = mergedPaths[0] || existingRow.primary_cwd || "";
          const nextPathsJson = JSON.stringify(mergedPaths);
          if (
            existingRow.name !== nextName ||
            existingRow.primary_cwd !== nextPrimary ||
            existingRow.workspace_paths_json !== nextPathsJson ||
            existingRow.deleted_on_disk_at !== null ||
            (nLabel && existingRow.node_label !== nLabel)
          ) {
            this.db
              .prepare(
                `UPDATE projects
                 SET name = ?, node_label = ?, primary_cwd = ?, workspace_paths_json = ?,
                     deleted_on_disk_at = NULL, updated_at = ?
                 WHERE id = ?`,
              )
              .run(nextName, nLabel || existingRow.node_label, nextPrimary, nextPathsJson, nowIso, existingRow.id);
            changed = true;
          }
          for (const p of mergedPaths) {
            this._insertMissingAlias(makeProjectAliasKey(nid, "path", p), targetId, "path", nowIso);
          }
        } else {
          // Manual project sharing the same workspace folder: link external UUID alias without overriding custom config
          this._insertMissingAlias(makeProjectAliasKey(nid, "id", ext.id), targetId, "id", nowIso);
          this._insertMissingAlias(makeProjectAliasKey(nid, "external_id", ext.id), targetId, "external_id", nowIso);
        }
      }

      // Mark vanished antigravity projects as deleted_on_disk_at without removing their rows
      const existingExtRows = this.db
        .prepare(
          "SELECT id, external_id, deleted_on_disk_at FROM projects WHERE node_id = ? AND source = 'antigravity' AND external_id != ''",
        )
        .all(nid);
      for (const row of existingExtRows) {
        if (!seenExtIds.has(row.external_id) && !row.deleted_on_disk_at) {
          this.db
            .prepare("UPDATE projects SET deleted_on_disk_at = ?, updated_at = ? WHERE id = ?")
            .run(nowIso, nowIso, row.id);
          changed = true;
        }
      }
    });

    this._lastExternalSyncSig.set(nid, sig);
    if (changed) this.version += 1;
    return { changed };
  }

  /**
   * Explicitly register a project (existing folder, newly created folder, or folderless).
   * Allows distinct named projects to share a folder while restoring hidden projects cleanly.
   */
  registerProject({
    id = null,
    nodeId = "local",
    nodeLabel = "",
    name = "",
    workspacePaths = [],
    source = "manual",
    allowExisting = true,
  } = {}) {
    const nid = sanitizeNodeId(nodeId);
    const nLabel = String(nodeLabel || "");
    const cleanPaths = normalizePathList(workspacePaths);
    const explicitName = typeof name === "string" ? name.trim() : "";
    const fallbackName = cleanPaths.length ? path.basename(cleanPaths[0]) || cleanPaths[0] : "";
    const cleanName = explicitName || fallbackName;
    if (!cleanName) {
      throw badStateError("Project name or workspace path is required", 400);
    }

    const nowIso = new Date().toISOString();
    return this._withTx(() => {
      // Check explicit id match first
      let existing = id ? this.getProject(String(id).trim()) : null;
      if (!existing && cleanPaths.length) {
        const pathMatches = this._findProjectsForPath(nid, cleanPaths[0], { includeHidden: true });
        const ak = makeProjectAliasKey(nid, "path", cleanPaths[0]);
        if (ak) {
          const aRow = this.db.prepare("SELECT target_project_id FROM project_aliases WHERE alias_key = ?").get(ak);
          if (aRow?.target_project_id) {
            const ap = this.getProject(aRow.target_project_id);
            if (ap && ap.hidden && !ap.mergedIntoId && !pathMatches.some((x) => x.id === ap.id)) {
              pathMatches.push(ap);
            }
          }
        }
        const samePathActive = pathMatches.filter((p) => !p.hidden);
        const samePathHidden = pathMatches.filter((p) => p.hidden);
        const cleanLower = cleanName.toLowerCase();
        existing =
          samePathActive.find((p) => p.name.toLowerCase() === cleanLower) ||
          samePathHidden.find((p) => p.name.toLowerCase() === cleanLower) ||
          (samePathActive.length === 0 && samePathHidden.length === 1 ? samePathHidden[0] : null);
      }
      if (!existing && cleanPaths.length === 0) {
        const row = this.db
          .prepare(
            `SELECT * FROM projects
             WHERE node_id = ? AND primary_cwd = '' AND workspace_paths_json = '[]'
               AND merged_into_id IS NULL AND lower(name) = lower(?)
             ORDER BY hidden ASC, updated_at DESC
             LIMIT 1`,
          )
          .get(nid, cleanName);
        if (row) {
          existing = hydrateProjectRow(row);
        }
      }

      if (existing) {
        if (!allowExisting && !existing.hidden) {
          throw badStateError(`Project already exists: ${existing.name}`, 409);
        }
        const mergedPaths = normalizePathList([...(existing.workspacePaths || []), ...cleanPaths]);
        const nextPrimary = mergedPaths[0] || existing.primaryCwd || "";
        const nextName = explicitName ? explicitName : existing.name;
        const wasHidden = existing.hidden;
        this.db
          .prepare(
            `UPDATE projects
             SET name = ?, node_label = ?, primary_cwd = ?, workspace_paths_json = ?,
                 name_customized = ?, hidden = 0, deleted_on_disk_at = NULL, updated_at = ?
             WHERE id = ?`,
          )
          .run(
            nextName,
            nLabel || existing.nodeLabel,
            nextPrimary,
            JSON.stringify(mergedPaths),
            explicitName && explicitName !== existing.name ? 1 : existing.nameCustomized ? 1 : 0,
            nowIso,
            existing.id,
          );
        for (const p of mergedPaths) {
          this._insertMissingAlias(makeProjectAliasKey(nid, "path", p), existing.id, "path", nowIso);
        }
        this.version += 1;
        return {
          project: this.getProject(existing.id),
          created: false,
          restored: wasHidden,
        };
      }

      const newId =
        id && String(id).trim()
          ? String(id).trim()
          : `proj_${crypto.randomBytes(6).toString("hex")}`;
      const primaryCwd = cleanPaths[0] || "";
      this.db
        .prepare(
          `INSERT INTO projects (
             id, node_id, node_label, name, primary_cwd, workspace_paths_json,
             source, external_id, name_customized, hidden, deleted_on_disk_at, merged_into_id,
             created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, '', ?, 0, NULL, NULL, ?, ?)`,
        )
        .run(
          newId,
          nid,
          nLabel,
          cleanName,
          primaryCwd,
          JSON.stringify(cleanPaths),
          String(source || "manual"),
          explicitName ? 1 : 0,
          nowIso,
          nowIso,
        );
      this._upsertAlias(makeProjectAliasKey(nid, "id", newId), newId, "id", nowIso);
      for (const p of cleanPaths) {
        this._insertMissingAlias(makeProjectAliasKey(nid, "path", p), newId, "path", nowIso);
      }
      this.version += 1;
      return {
        project: this.getProject(newId),
        created: true,
        restored: false,
      };
    });
  }

  updateProject(id, patch = {}) {
    const cleanId = String(id || "").trim();
    if (!cleanId) throw badStateError("Project ID is required", 400);
    const existing = this.getProject(cleanId);
    if (!existing) throw badStateError(`Project not found: ${cleanId}`, 404);
    if (!patch || typeof patch !== "object") throw badStateError("Invalid project patch", 400);

    const nowIso = new Date().toISOString();
    return this._withTx(() => {
      let nextName = existing.name;
      let nextNameCust = existing.nameCustomized ? 1 : 0;
      if (patch.name !== undefined) {
        const cleanName = String(patch.name || "").trim().slice(0, 120);
        if (!cleanName) throw badStateError("Project name cannot be empty", 400);
        nextName = cleanName;
        nextNameCust = 1;
      }

      let nextPaths = existing.workspacePaths;
      if (patch.workspacePaths !== undefined) {
        nextPaths = normalizePathList(patch.workspacePaths);
      }
      const nextPrimary = nextPaths[0] || "";
      const nextHidden =
        patch.hidden !== undefined ? (patch.hidden ? 1 : 0) : existing.hidden ? 1 : 0;
      const nextMergedInto = nextHidden === 0 ? null : existing.mergedIntoId;

      this.db
        .prepare(
          `UPDATE projects
           SET name = ?, primary_cwd = ?, workspace_paths_json = ?, name_customized = ?,
               hidden = ?, merged_into_id = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          nextName,
          nextPrimary,
          JSON.stringify(nextPaths),
          nextNameCust,
          nextHidden,
          nextMergedInto,
          nowIso,
          cleanId,
        );

      if (patch.workspacePaths !== undefined) {
        this.db
          .prepare("DELETE FROM project_aliases WHERE target_project_id = ? AND kind = 'path'")
          .run(cleanId);
        for (const p of nextPaths) {
          this._insertMissingAlias(makeProjectAliasKey(existing.nodeId, "path", p), cleanId, "path", nowIso);
        }
      }
      this.version += 1;
      return this.getProject(cleanId);
    });
  }

  /**
   * Hide/remove a project from AgyRemote's live UI while preserving its Usage ledger rows
   * and aliases (so external `~/.gemini/config/projects/*.json` never resurrects it).
   */
  removeProject(id, { archiveSessionIds = [], markDeletedOnDisk = false } = {}) {
    const cleanId = String(id || "").trim();
    if (!cleanId) throw badStateError("Project ID is required", 400);
    const existing = this.getProject(cleanId);
    if (!existing) throw badStateError(`Project not found: ${cleanId}`, 404);

    const nowIso = new Date().toISOString();
    return this._withTx(() => {
      this.db
        .prepare(
          `UPDATE projects
           SET hidden = 1,
               deleted_on_disk_at = CASE WHEN ? THEN COALESCE(deleted_on_disk_at, ?) ELSE deleted_on_disk_at END,
               updated_at = ?
           WHERE id = ?`,
        )
        .run(markDeletedOnDisk ? 1 : 0, nowIso, nowIso, cleanId);

      for (const rawSid of Array.isArray(archiveSessionIds) ? archiveSessionIds : []) {
        const sid = String(rawSid || "").trim();
        if (!sid || !VALID_SESSION_ID_RE.test(sid)) continue;
        const cur = this.getChatOverride(sid);
        if (!cur.archived) {
          this.updateChatOverride(sid, { archived: true });
        }
      }
      this.version += 1;
      return this.getProject(cleanId);
    });
  }

  /**
   * Atomically merge one or more source projects into `targetId`.
   * Live projects (visible or with live chats) must share `nodeId`; deleted/retired projects
   * may be merged across devices to roll up historical Usage totals while preserving per-chat `node_id`.
   */
  mergeProjects({
    sourceIds = [],
    targetId,
    targetName = null,
    liveSessionCountsByProject = null,
  } = {}) {
    const cleanTargetId = this.resolveCanonicalProjectId(targetId) || String(targetId || "").trim();
    if (!cleanTargetId) throw badStateError("Target project ID is required", 400);
    const target = this.getProject(cleanTargetId);
    if (!target) throw badStateError(`Target project not found: ${targetId}`, 404);
    if (target.hidden || target.mergedIntoId) {
      throw badStateError(`Target project "${target.name}" is hidden or already merged`, 400);
    }

    const uniqueSources = [];
    const seen = new Set([cleanTargetId]);
    for (const rawSrc of Array.isArray(sourceIds) ? sourceIds : []) {
      const cleanSrc = String(rawSrc || "").trim();
      if (!cleanSrc || seen.has(cleanSrc)) continue;
      seen.add(cleanSrc);
      const srcProj = this.getProject(cleanSrc);
      if (!srcProj) throw badStateError(`Source project not found: ${cleanSrc}`, 404);
      const liveCnt =
        liveSessionCountsByProject instanceof Map
          ? Number(liveSessionCountsByProject.get(srcProj.id) || 0)
          : Number(liveSessionCountsByProject?.[srcProj.id] || 0);
      const isLive = (!srcProj.hidden && !srcProj.deletedOnDiskAt) || liveCnt > 0;
      if (isLive && srcProj.nodeId !== target.nodeId) {
        throw badStateError(
          `Cannot merge live project "${srcProj.name}" (${srcProj.nodeId}) into "${target.name}" (${target.nodeId}); remove or clean its chats first to merge historical Usage across devices`,
          400,
        );
      }
      uniqueSources.push(srcProj);
    }
    if (!uniqueSources.length) {
      throw badStateError("At least one valid source project distinct from target is required", 400);
    }

    const nowIso = new Date().toISOString();
    return this._withTx(() => {
      let combinedPaths = [...target.workspacePaths];
      const nextName =
        typeof targetName === "string" && targetName.trim() ? targetName.trim().slice(0, 120) : target.name;
      const nextNameCust =
        typeof targetName === "string" && targetName.trim() ? 1 : target.nameCustomized ? 1 : 0;

      const excludedIds = new Set([target.id, ...uniqueSources.map((s) => s.id)]);
      const hasOtherActiveAtPath = (nid, fsPath) =>
        this._findProjectsForPath(nid, fsPath, { includeHidden: false }).some((p) => !excludedIds.has(p.id));

      for (const src of uniqueSources) {
        if (src.nodeId === target.nodeId) {
          combinedPaths = normalizePathList([...combinedPaths, ...(src.workspacePaths || [])]);
        }

        // Flatten any projects that previously merged into this source
        this.db
          .prepare("UPDATE projects SET merged_into_id = ?, updated_at = ? WHERE merged_into_id = ?")
          .run(target.id, nowIso, src.id);

        // Repoint existing aliases and chat overrides
        this.db
          .prepare("UPDATE project_aliases SET target_project_id = ? WHERE target_project_id = ?")
          .run(target.id, src.id);
        this.db
          .prepare("UPDATE chat_overrides SET project_override_id = ?, updated_at = ? WHERE project_override_id = ?")
          .run(target.id, nowIso, src.id);

        // Register merge aliases for source ID, external ID, and (same-device) paths
        this._upsertAlias(makeProjectAliasKey(src.nodeId, "merge", src.id), target.id, "merge", nowIso);
        if (src.externalId) {
          this._upsertAlias(
            makeProjectAliasKey(src.nodeId, "external_id", src.externalId),
            target.id,
            "merge",
            nowIso,
          );
        }
        for (const sp of src.workspacePaths || []) {
          const mergePathAk = makeProjectAliasKey(src.nodeId, "merge_path", sp);
          if (hasOtherActiveAtPath(src.nodeId, sp)) {
            this._insertMissingAlias(mergePathAk, target.id, "merge_path", nowIso);
          } else {
            this._upsertAlias(mergePathAk, target.id, "merge_path", nowIso);
          }
        }

        this.db
          .prepare("UPDATE projects SET hidden = 1, merged_into_id = ?, updated_at = ? WHERE id = ?")
          .run(target.id, nowIso, src.id);
      }

      const nextPrimary = combinedPaths[0] || target.primaryCwd || "";
      this.db
        .prepare(
          `UPDATE projects
           SET name = ?, name_customized = ?, primary_cwd = ?, workspace_paths_json = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(nextName, nextNameCust, nextPrimary, JSON.stringify(combinedPaths), nowIso, target.id);

      for (const p of combinedPaths) {
        const pathAk = makeProjectAliasKey(target.nodeId, "path", p);
        if (hasOtherActiveAtPath(target.nodeId, p)) {
          this._insertMissingAlias(pathAk, target.id, "path", nowIso);
        } else {
          this._upsertAlias(pathAk, target.id, "path", nowIso);
        }
      }

      this.version += 1;
      return this.getProject(target.id);
    });
  }

  getChatOverride(sessionId) {
    const sid = String(sessionId || "").trim();
    if (!sid || !VALID_SESSION_ID_RE.test(sid)) {
      return hydrateChatOverrideRow(null);
    }
    if (this._inTx) {
      const row = this.db.prepare("SELECT * FROM chat_overrides WHERE session_id = ?").get(sid);
      return hydrateChatOverrideRow(row);
    }
    const ov = this._ensureReadCache().chatOverridesBySid.get(sid);
    return ov ? { ...ov } : hydrateChatOverrideRow(null);
  }

  getAllChatOverrides() {
    if (this._inTx) {
      const rows = this.db.prepare("SELECT * FROM chat_overrides").all();
      const out = {};
      for (const row of rows) {
        const sid = String(row.session_id || "");
        if (!sid) continue;
        const hydrated = hydrateChatOverrideRow(row);
        if (hydrated.customTitle || hydrated.archived || hydrated.projectOverrideId) {
          out[sid] = hydrated;
        }
      }
      return out;
    }
    const out = {};
    for (const [sid, hydrated] of this._ensureReadCache().chatOverridesBySid.entries()) {
      out[sid] = { ...hydrated };
    }
    return out;
  }

  updateChatOverride(sessionId, patch = {}) {
    const sid = String(sessionId || "").trim();
    if (!sid || !VALID_SESSION_ID_RE.test(sid)) {
      throw badStateError("Invalid sessionId", 400);
    }
    if (!patch || typeof patch !== "object") {
      throw badStateError("Invalid metadata patch", 400);
    }

    const cur = this.getChatOverride(sid);
    let customTitle = cur.customTitle;
    let archived = cur.archived;
    let archivedAt = cur.archivedAt;
    let projectOverrideId = cur.projectOverrideId;

    if (patch.title !== undefined) {
      if (patch.title === null) {
        customTitle = null;
      } else if (typeof patch.title === "string") {
        const clean = patch.title.trim().slice(0, MAX_CUSTOM_TITLE_LEN);
        customTitle = clean || null;
      } else {
        throw badStateError("title must be a string or null", 400);
      }
    }

    if (patch.archived !== undefined) {
      archived = Boolean(patch.archived);
      archivedAt = archived ? cur.archivedAt || new Date().toISOString() : null;
    }

    if (patch.projectId !== undefined) {
      if (patch.projectId === null || patch.projectId === "") {
        projectOverrideId = null;
      } else if (typeof patch.projectId === "string") {
        const canonId = this.resolveCanonicalProjectId(patch.projectId, {
          nodeId:
            typeof patch.nodeId === "string" && patch.nodeId.trim() ? patch.nodeId.trim() : null,
        });
        const target = canonId ? this.getProject(canonId) : null;
        if (!target || target.hidden || target.mergedIntoId) {
          throw badStateError(`Target project not found or hidden: ${patch.projectId}`, 404);
        }
        projectOverrideId = target.id;
      } else {
        throw badStateError("projectId must be a string or null", 400);
      }
    }

    const nowIso = new Date().toISOString();
    if (!customTitle && !archived && !projectOverrideId) {
      this.db.prepare("DELETE FROM chat_overrides WHERE session_id = ?").run(sid);
    } else {
      this.db
        .prepare(
          `INSERT INTO chat_overrides (session_id, custom_title, archived, archived_at, project_override_id, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(session_id) DO UPDATE SET
             custom_title = excluded.custom_title,
             archived = excluded.archived,
             archived_at = excluded.archived_at,
             project_override_id = excluded.project_override_id,
             updated_at = excluded.updated_at`,
        )
        .run(sid, customTitle, archived ? 1 : 0, archivedAt, projectOverrideId, nowIso);
    }

    this.version += 1;
    this._invalidateReadCache();
    return this.getChatOverride(sid);
  }

  moveChatsToProject(sessionIds = [], targetProjectId = null) {
    const cleanIds = [];
    for (const rawSid of Array.isArray(sessionIds) ? sessionIds : [sessionIds]) {
      const sid = String(rawSid || "").trim();
      if (!sid) continue;
      if (!VALID_SESSION_ID_RE.test(sid)) {
        throw badStateError(`Invalid sessionId: ${sid}`, 400);
      }
      cleanIds.push(sid);
    }
    if (!cleanIds.length) return [];
    return this._withTx(() => {
      const updated = [];
      for (const sid of cleanIds) {
        updated.push({
          sessionId: sid,
          override: this.updateChatOverride(sid, { projectId: targetProjectId }),
        });
      }
      return updated;
    });
  }

  /** Load persisted step-level usage transcripts, metadata, monitor events, and projects. */
  loadUsageLedger({ nodeId = null } = {}) {
    const nidFilter = nodeId ? sanitizeNodeId(nodeId) : null;
    const tSql = nidFilter
      ? "SELECT * FROM usage_transcripts WHERE node_id = ?"
      : "SELECT * FROM usage_transcripts";
    const mSql = nidFilter
      ? "SELECT * FROM usage_meta WHERE node_id = ?"
      : "SELECT * FROM usage_meta";
    const monSql = nidFilter
      ? "SELECT * FROM usage_monitor_events WHERE node_id = ? ORDER BY ts_ms ASC"
      : "SELECT * FROM usage_monitor_events ORDER BY ts_ms ASC";

    const tRows = nidFilter ? this.db.prepare(tSql).all(nidFilter) : this.db.prepare(tSql).all();
    const mRows = nidFilter ? this.db.prepare(mSql).all(nidFilter) : this.db.prepare(mSql).all();
    const monRows = nidFilter ? this.db.prepare(monSql).all(nidFilter) : this.db.prepare(monSql).all();

    const transcripts = new Map();
    for (const r of tRows) {
      const cid = String(r.cid || "");
      if (!cid) continue;
      let steps = [];
      try {
        const parsed = JSON.parse(String(r.steps_json || "[]"));
        if (Array.isArray(parsed)) steps = stripMonitorSteps(parsed);
      } catch {
        steps = [];
      }
      const firstTsMs =
        r.first_ts_ms !== null && r.first_ts_ms !== undefined
          ? Number(r.first_ts_ms)
          : steps.length
            ? steps[0].ts_ms ?? null
            : null;
      const lastTsMs =
        r.last_ts_ms !== null && r.last_ts_ms !== undefined
          ? Number(r.last_ts_ms)
          : steps.length
            ? steps[steps.length - 1].ts_ms ?? null
            : null;
      transcripts.set(cid, {
        cid,
        nodeId: String(r.node_id || "local"),
        nodeLabel: String(r.node_label || ""),
        path: "",
        mtimeNs: String(r.mtime_ns || "0"),
        size: Number(r.size || 0),
        firstTsMs,
        lastTsMs,
        steps,
        deletedOnDisk: Boolean(r.deleted_on_disk_at),
        deletedOnDiskAt: r.deleted_on_disk_at || null,
      });
    }

    const meta = new Map();
    for (const r of mRows) {
      const cid = String(r.cid || "");
      if (!cid) continue;
      try {
        const parsed = JSON.parse(String(r.meta_json || "{}"));
        if (parsed && typeof parsed === "object") {
          meta.set(cid, {
            ...parsed,
            cid,
            node_id: parsed.node_id || String(r.node_id || "local"),
            node_label: parsed.node_label || String(r.node_label || ""),
          });
        }
      } catch {
        // Ignore corrupt meta entry
      }
    }

    const monitorEvents = [];
    for (const r of monRows) {
      try {
        const ev = JSON.parse(String(r.event_json || "null"));
        if (ev && typeof ev === "object" && ev.monitor_id) {
          monitorEvents.push({
            ...ev,
            node_id: ev.node_id || String(r.node_id || "local"),
          });
        }
      } catch {
        // Ignore corrupt monitor row
      }
    }

    const projRows = nidFilter
      ? this.db.prepare("SELECT * FROM projects WHERE node_id = ?").all(nidFilter)
      : this.db.prepare("SELECT * FROM projects").all();
    const projects = new Map();
    for (const pr of projRows) {
      const p = hydrateProjectRow(pr);
      if (p) projects.set(p.id, p);
    }

    return { transcripts, meta, monitorEvents, projects };
  }

  /** Atomically commit step-level usage upserts, disk tombstones, metadata, and monitor events. */
  upsertUsageBatch({
    nodeId = "local",
    nodeLabel = "",
    upsertedTranscripts = [],
    tombstonedCids = [],
    metaEntries = [],
    monitorEvents = [],
    nowMs = Date.now(),
  } = {}) {
    if (
      !upsertedTranscripts.length &&
      !tombstonedCids.length &&
      !metaEntries.length &&
      !monitorEvents.length
    ) {
      return { upserted: 0, tombstoned: 0, metaCount: 0, monitorCount: 0 };
    }
    const nid = sanitizeNodeId(nodeId);
    const nLabel = String(nodeLabel || "");
    const nowIso = new Date(nowMs).toISOString();

    return this._withTx(() => {
      const upsertTr = this.db.prepare(`
        INSERT INTO usage_transcripts (
          cid, node_id, node_label, mtime_ns, size, first_ts_ms, last_ts_ms, steps_json, deleted_on_disk_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(cid) DO UPDATE SET
          node_id = excluded.node_id,
          node_label = CASE WHEN excluded.node_label != '' THEN excluded.node_label ELSE usage_transcripts.node_label END,
          mtime_ns = excluded.mtime_ns,
          size = excluded.size,
          first_ts_ms = excluded.first_ts_ms,
          last_ts_ms = excluded.last_ts_ms,
          steps_json = excluded.steps_json,
          deleted_on_disk_at = excluded.deleted_on_disk_at,
          updated_at = excluded.updated_at
      `);
      const tombstoneTr = this.db.prepare(`
        UPDATE usage_transcripts
        SET deleted_on_disk_at = COALESCE(deleted_on_disk_at, ?), updated_at = ?
        WHERE cid = ?
      `);
      const upsertMeta = this.db.prepare(`
        INSERT INTO usage_meta (cid, node_id, node_label, meta_json, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(cid) DO UPDATE SET
          node_id = excluded.node_id,
          node_label = CASE WHEN excluded.node_label != '' THEN excluded.node_label ELSE usage_meta.node_label END,
          meta_json = excluded.meta_json,
          updated_at = excluded.updated_at
      `);
      const upsertMon = this.db.prepare(`
        INSERT INTO usage_monitor_events (monitor_id, node_id, ts_ms, event_json)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(monitor_id) DO UPDATE SET
          node_id = excluded.node_id,
          ts_ms = excluded.ts_ms,
          event_json = excluded.event_json
      `);

      let upserted = 0;
      for (const tr of upsertedTranscripts) {
        if (!tr || !tr.cid) continue;
        const cleanSteps = stripMonitorSteps(tr.steps);
        const firstTs = cleanSteps.length ? cleanSteps[0].ts_ms ?? tr.firstTsMs ?? null : tr.firstTsMs ?? null;
        const lastTs = cleanSteps.length
          ? cleanSteps[cleanSteps.length - 1].ts_ms ?? tr.lastTsMs ?? null
          : tr.lastTsMs ?? null;
        const trNid = sanitizeNodeId(tr.nodeId || nid);
        const trLabel = String(tr.nodeLabel || nLabel || "");
        const delAt = tr.deletedOnDisk ? tr.deletedOnDiskAt || nowIso : null;
        upsertTr.run(
          String(tr.cid),
          trNid,
          trLabel,
          String(tr.mtimeNs ?? "0"),
          Number(tr.size || 0),
          firstTs,
          lastTs,
          JSON.stringify(cleanSteps),
          delAt,
          nowIso,
        );
        upserted += 1;
      }

      let tombstoned = 0;
      for (const rawCid of tombstonedCids) {
        const cid = String(rawCid || "").trim();
        if (!cid) continue;
        const info = tombstoneTr.run(nowIso, nowIso, cid);
        if (info?.changes > 0) tombstoned += 1;
      }

      let metaCount = 0;
      for (const m of metaEntries) {
        if (!m || !m.cid) continue;
        const mNid = sanitizeNodeId(m.node_id || m.nodeId || nid);
        const mLabel = String(m.node_label || m.nodeLabel || nLabel || "");
        upsertMeta.run(String(m.cid), mNid, mLabel, JSON.stringify(m), nowIso);
        metaCount += 1;
      }

      let monitorCount = 0;
      for (const ev of monitorEvents) {
        if (!ev || !ev.monitor_id) continue;
        const evNid = sanitizeNodeId(ev.node_id || nid);
        upsertMon.run(String(ev.monitor_id), evNid, Number(ev.ts_ms || 0), JSON.stringify(ev));
        monitorCount += 1;
      }

      return { upserted, tombstoned, metaCount, monitorCount };
    });
  }

  hasCommittedTranscript(cid) {
    const clean = String(cid || "").trim();
    if (!clean) return false;
    const row = this.db.prepare("SELECT 1 AS ok FROM usage_transcripts WHERE cid = ?").get(clean);
    return Boolean(row?.ok);
  }

  getCommittedTranscriptCids() {
    const rows = this.db.prepare("SELECT cid FROM usage_transcripts").all();
    const cids = new Set();
    for (const r of rows) {
      if (r?.cid) cids.add(String(r.cid));
    }
    return cids;
  }

  getRetiredNodeSummaries() {
    if (!this._inTx && this._retiredNodesCache) {
      return this._retiredNodesCache.map((x) => ({ ...x }));
    }
    const rows = this.db
      .prepare(
        `SELECT node_id, MAX(node_label) AS node_label, MAX(deleted_on_disk_at) AS deleted_on_disk_at
         FROM usage_transcripts
         GROUP BY node_id`,
      )
      .all();
    const list = [];
    for (const r of rows) {
      const nid = String(r?.node_id || "").trim();
      if (!nid) continue;
      list.push({
        nodeId: nid,
        nodeLabel: String(r.node_label || ""),
        deletedOnDiskAt: r.deleted_on_disk_at ? String(r.deleted_on_disk_at) : null,
      });
    }
    if (!this._inTx) {
      this._retiredNodesCache = list;
    }
    return list.map((x) => ({ ...x }));
  }

  getLedgerStats() {
    const counts = this.db
      .prepare(
        `SELECT
           COUNT(*) AS total_transcripts,
           SUM(CASE WHEN deleted_on_disk_at IS NULL THEN 1 ELSE 0 END) AS live_transcripts,
           SUM(CASE WHEN deleted_on_disk_at IS NOT NULL THEN 1 ELSE 0 END) AS deleted_transcripts
         FROM usage_transcripts`,
      )
      .get();
    const monRow = this.db.prepare("SELECT COUNT(*) AS cnt FROM usage_monitor_events").get();
    const projRow = this.db
      .prepare(
        `SELECT
           COUNT(*) AS total_projects,
           SUM(CASE WHEN hidden = 0 AND merged_into_id IS NULL THEN 1 ELSE 0 END) AS active_projects,
           SUM(CASE WHEN deleted_on_disk_at IS NOT NULL THEN 1 ELSE 0 END) AS deleted_projects
         FROM projects`,
      )
      .get();
    let dbBytes = 0;
    for (const p of [this.dbPath, `${this.dbPath}-wal`]) {
      try {
        dbBytes += fs.statSync(p).size;
      } catch {
        // Ignore missing WAL
      }
    }
    return {
      totalTranscripts: Number(counts?.total_transcripts || 0),
      liveTranscripts: Number(counts?.live_transcripts || 0),
      deletedTranscripts: Number(counts?.deleted_transcripts || 0),
      monitorEvents: Number(monRow?.cnt || 0),
      totalProjects: Number(projRow?.total_projects || 0),
      activeProjects: Number(projRow?.active_projects || 0),
      deletedProjects: Number(projRow?.deleted_projects || 0),
      dbBytes,
    };
  }

  /**
   * Copy a spoke's cached usage transcripts, metadata, and projects into the Hub SQLite ledger
   * before revoking/retiring that spoke, preserving `node_id` and `node_label`.
   */
  promoteSpokeUsageToHub(nodeId, nodeLabel, cache) {
    if (!cache) return { promotedTranscripts: 0, promotedProjects: 0 };
    const nid = sanitizeNodeId(nodeId);
    const nLabel = String(nodeLabel || nid);
    const nowIso = new Date().toISOString();

    const upsertedTranscripts = [];
    const monitorEvents = [];
    if (cache.rawTranscripts instanceof Map) {
      for (const [cid, tr] of cache.rawTranscripts.entries()) {
        if (!tr) continue;
        for (const s of tr.steps || []) {
          if (s && (s.is_monitor || s.step_type === "SAFETY_MONITOR") && s.monitor_id) {
            monitorEvents.push({
              monitor_id: String(s.monitor_id).startsWith(`${nid}:`) ? s.monitor_id : `${nid}:${s.monitor_id}`,
              node_id: nid,
              monitor_name: s.monitor_name || "",
              monitor_stage: s.monitor_stage || 2,
              raw_model: s.raw_model || s.effective_model || "",
              ts_ms: s.ts_ms || 0,
              ts_str: s.ts_str || "",
              in_chars: s.monitor_chars || 0,
              out_chars: s.monitor_out_chars || 0,
              input_tokens: s.input_tokens || 0,
              output_tokens: s.output_tokens || 0,
              total_tokens: s.total_tokens || 0,
              triggered: Boolean(s.monitor_triggered),
              trigger_reason: s.monitor_reason || "",
              candidate_cids: [cid],
              last_active_cid: cid,
            });
          }
        }
        upsertedTranscripts.push({
          ...tr,
          cid,
          nodeId: nid,
          nodeLabel: nLabel,
          deletedOnDisk: true,
          deletedOnDiskAt: tr.deletedOnDiskAt || nowIso,
        });
      }
    }

    const metaEntries = [];
    if (cache.meta instanceof Map) {
      for (const [cid, cm] of cache.meta.entries()) {
        if (!cm) continue;
        metaEntries.push({
          ...cm,
          cid,
          node_id: nid,
          node_label: nLabel,
        });
      }
    }

    let promotedProjects = 0;
    this._withTx(() => {
      if (cache.projectsById instanceof Map) {
        for (const [rawPid, rp] of cache.projectsById.entries()) {
          if (!rawPid || !rp) continue;
          const projId =
            rawPid === "default-cli-project"
              ? `node:${nid}:default-cli-project`
              : rawPid.startsWith(`node:${nid}:`)
                ? rawPid
                : `node:${nid}:${rawPid}`;
          const wsPaths = normalizePathList(rp.workspace_uris || rp.workspacePaths || []);
          const existing = this.getProject(projId);
          if (!existing) {
            this.db
              .prepare(
                `INSERT INTO projects (
                   id, node_id, node_label, name, primary_cwd, workspace_paths_json,
                   source, external_id, name_customized, hidden, deleted_on_disk_at, merged_into_id,
                   created_at, updated_at
                 ) VALUES (?, ?, ?, ?, ?, ?, 'retired', ?, 0, 1, ?, NULL, ?, ?)`,
              )
              .run(
                projId,
                nid,
                nLabel,
                String(rp.name || rawPid),
                wsPaths[0] || "",
                JSON.stringify(wsPaths),
                rawPid,
                nowIso,
                nowIso,
                nowIso,
              );
            this._insertMissingAlias(makeProjectAliasKey(nid, "id", rawPid), projId, "id", nowIso);
            this._insertMissingAlias(makeProjectAliasKey(nid, "external_id", rawPid), projId, "external_id", nowIso);
            promotedProjects += 1;
          } else if (!existing.deletedOnDiskAt) {
            this.db
              .prepare("UPDATE projects SET deleted_on_disk_at = COALESCE(deleted_on_disk_at, ?), hidden = 1, updated_at = ? WHERE id = ?")
              .run(nowIso, nowIso, projId);
          }
        }
      }
    });

    const batchRes = this.upsertUsageBatch({
      nodeId: nid,
      nodeLabel: nLabel,
      upsertedTranscripts,
      metaEntries,
      monitorEvents,
    });
    this.version += 1;
    return {
      promotedTranscripts: batchRes.upserted,
      promotedProjects,
    };
  }

  _purgeMonitorEventsForCids(targetCids) {
    if (!targetCids || targetCids.size === 0) return;
    const monRows = this.db.prepare("SELECT monitor_id, event_json FROM usage_monitor_events").all();
    const delMon = this.db.prepare("DELETE FROM usage_monitor_events WHERE monitor_id = ?");
    for (const mr of monRows) {
      try {
        const ev = JSON.parse(String(mr.event_json || "{}"));
        const cands = Array.isArray(ev.candidate_cids) ? ev.candidate_cids : [];
        if (
          (ev.last_active_cid && targetCids.has(ev.last_active_cid)) ||
          (cands.length > 0 && cands.every((c) => targetCids.has(c)))
        ) {
          delMon.run(mr.monitor_id);
        }
      } catch {
        // Ignore corrupt monitor row
      }
    }
  }

  /**
   * Explicitly purge deleted-on-disk usage rows (never deletes live on-disk transcripts).
   */
  purgeDeletedUsage({ cid = null, projectId = null } = {}) {
    if (!cid && !projectId) {
      throw badStateError("Either cid or projectId is required to purge deleted usage", 400);
    }

    return this._withTx(() => {
      if (cid) {
        const cleanCid = String(cid).trim();
        const row = this.db
          .prepare("SELECT cid, deleted_on_disk_at FROM usage_transcripts WHERE cid = ?")
          .get(cleanCid);
        if (!row) {
          return { purgedTranscripts: 0, purgedProjects: 0 };
        }
        if (!row.deleted_on_disk_at) {
          throw badStateError(`Cannot purge live transcript ${cleanCid} while it still exists on disk`, 400);
        }

        // Also include deleted-on-disk descendant subagents whose root is cleanCid
        const allRows = this.db
          .prepare(
            `SELECT t.cid, t.deleted_on_disk_at, m.meta_json
             FROM usage_transcripts t
             LEFT JOIN usage_meta m ON m.cid = t.cid`,
          )
          .all();
        const metaByCid = new Map();
        for (const r of allRows) {
          if (r.meta_json) {
            try {
              metaByCid.set(r.cid, JSON.parse(String(r.meta_json)));
            } catch {}
          }
        }
        const rootOf = (id) => {
          let cur = id;
          const seen = new Set([cur]);
          while (true) {
            const m = metaByCid.get(cur);
            if (!m || !m.parent_id) return cur;
            const nxt = String(m.parent_id);
            if (seen.has(nxt)) return cur;
            seen.add(nxt);
            cur = nxt;
          }
        };
        const targetCids = new Set([cleanCid]);
        for (const r of allRows) {
          if (r.deleted_on_disk_at && rootOf(r.cid) === cleanCid) {
            targetCids.add(r.cid);
          }
        }

        const delTr = this.db.prepare("DELETE FROM usage_transcripts WHERE cid = ? AND deleted_on_disk_at IS NOT NULL");
        const delMeta = this.db.prepare("DELETE FROM usage_meta WHERE cid = ?");
        let purgedTranscripts = 0;
        for (const tCid of targetCids) {
          const info = delTr.run(tCid);
          if (info?.changes > 0) purgedTranscripts += 1;
          delMeta.run(tCid);
        }

        this._purgeMonitorEventsForCids(targetCids);

        this._lastExternalSyncSig.clear();
        this.version += 1;
        this.purgeVersion += 1;
        return { purgedTranscripts, purgedProjects: 0 };
      }

      const rawPid = String(projectId).trim();
      const targetCanonId = this.resolveCanonicalProjectId(rawPid) || rawPid;
      const candidateProjectIds = new Set([rawPid, targetCanonId]);
      const allProjRows = this.db.prepare("SELECT id, external_id, merged_into_id FROM projects").all();
      for (const pr of allProjRows) {
        const c = this.resolveCanonicalProjectId(pr.id);
        if (c === targetCanonId || pr.merged_into_id === targetCanonId) {
          candidateProjectIds.add(pr.id);
          if (pr.external_id) candidateProjectIds.add(pr.external_id);
        }
      }

      // Build lookup across usage_meta (including parent_id inheritance) and chat_overrides
      const tRows = this.db
        .prepare(
          `SELECT t.cid, t.deleted_on_disk_at, m.meta_json, o.project_override_id
           FROM usage_transcripts t
           LEFT JOIN usage_meta m ON m.cid = t.cid
           LEFT JOIN chat_overrides o ON o.session_id = t.cid`,
        )
        .all();

      const parsedMetaByCid = new Map();
      const overrideByCid = new Map();
      for (const r of tRows) {
        if (r.project_override_id) overrideByCid.set(r.cid, String(r.project_override_id));
        if (r.meta_json) {
          try {
            const m = JSON.parse(String(r.meta_json));
            if (m && typeof m === "object") parsedMetaByCid.set(r.cid, m);
          } catch {
            // Ignore corrupt meta
          }
        }
      }
      const resolveRootOf = (cid) => {
        let cur = cid;
        const visited = new Set([cur]);
        while (true) {
          const m = parsedMetaByCid.get(cur);
          if (!m || !m.parent_id) return cur;
          const nxt = String(m.parent_id);
          if (visited.has(nxt)) return cur;
          visited.add(nxt);
          cur = nxt;
        }
      };

      const rowMatchesProject = (cid) => {
        const root = resolveRootOf(cid);
        const ovRaw = overrideByCid.get(cid) || overrideByCid.get(root) || "";
        const ovId = ovRaw ? this.resolveCanonicalProjectId(ovRaw) || ovRaw : "";
        if (ovId && candidateProjectIds.has(ovId)) return true;
        for (const checkCid of [cid, root]) {
          const meta = parsedMetaByCid.get(checkCid);
          if (!meta) continue;
          const mPid = meta.project_id ? String(meta.project_id) : "";
          const mPname = meta.project_name ? String(meta.project_name) : "";
          const resolved = this.resolveProjectForLookup({
            nodeId: meta.node_id || "local",
            projectId: mPid,
            projectKey: mPid,
          });
          if (
            (mPid && candidateProjectIds.has(mPid)) ||
            (mPname && candidateProjectIds.has(mPname)) ||
            (resolved?.project && candidateProjectIds.has(resolved.project.id))
          ) {
            return true;
          }
        }
        return false;
      };

      const cidsToDelete = [];
      let remainingLiveForProject = 0;
      for (const r of tRows) {
        if (!rowMatchesProject(r.cid)) continue;
        if (r.deleted_on_disk_at) {
          cidsToDelete.push(r.cid);
        } else {
          remainingLiveForProject += 1;
        }
      }

      const delTr = this.db.prepare("DELETE FROM usage_transcripts WHERE cid = ? AND deleted_on_disk_at IS NOT NULL");
      const delMeta = this.db.prepare("DELETE FROM usage_meta WHERE cid = ?");
      let purgedTranscripts = 0;
      for (const delCid of cidsToDelete) {
        const info = delTr.run(delCid);
        if (info?.changes > 0) purgedTranscripts += 1;
        delMeta.run(delCid);
      }
      this._purgeMonitorEventsForCids(new Set(cidsToDelete));

      // Remove retired/deleted-on-disk project row only when zero live transcripts remain for it
      let purgedProjects = 0;
      const projRow = this.getProject(targetCanonId);
      if (projRow && projRow.deletedOnDiskAt && remainingLiveForProject === 0) {
        this.db.prepare("UPDATE chat_overrides SET project_override_id = NULL WHERE project_override_id = ?").run(targetCanonId);
        const delP = this.db
          .prepare("DELETE FROM projects WHERE id = ? AND deleted_on_disk_at IS NOT NULL")
          .run(targetCanonId);
        if (delP?.changes > 0) purgedProjects += 1;
      }

      this._lastExternalSyncSig.clear();
      this.version += 1;
      this.purgeVersion += 1;
      return { purgedTranscripts, purgedProjects };
    });
  }
}
