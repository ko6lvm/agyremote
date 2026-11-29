import fs from "node:fs";
import path from "node:path";
import { atomicWriteFileSync, getConfigDir } from "./config.js";

const VALID_SESSION_ID_RE = /^[a-zA-Z0-9._-]+$/;
const MAX_CUSTOM_TITLE_LEN = 160;

function normalizeEntry(raw) {
  const customTitle =
    typeof raw?.customTitle === "string" && raw.customTitle.trim()
      ? raw.customTitle.trim().slice(0, MAX_CUSTOM_TITLE_LEN)
      : null;
  const archived = Boolean(raw?.archived);
  const archivedAt = archived
    ? (typeof raw?.archivedAt === "string" && raw.archivedAt.trim() ? raw.archivedAt.trim() : null)
    : null;
  const updatedAt =
    typeof raw?.updatedAt === "string" && raw.updatedAt.trim() ? raw.updatedAt.trim() : null;
  return { customTitle, archived, archivedAt, updatedAt };
}

/** Persistent store for per-conversation AgyRemote metadata (custom title and archive flag). */
export class ChatMetaStore {
  constructor(opts = {}) {
    this.filePath = opts.metaPath
      ? path.resolve(opts.metaPath)
      : path.join(getConfigDir(opts), "chat_meta.json");
    this.data = this._load();
  }

  _load() {
    try {
      const raw = fs.readFileSync(this.filePath, "utf8");
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
      const out = {};
      for (const [sid, val] of Object.entries(parsed)) {
        if (!VALID_SESSION_ID_RE.test(sid)) continue;
        const clean = normalizeEntry(val);
        if (clean.customTitle || clean.archived) {
          out[sid] = clean;
        }
      }
      return out;
    } catch {
      return {};
    }
  }

  _save() {
    atomicWriteFileSync(this.filePath, JSON.stringify(this.data, null, 2) + "\n", 0o600);
  }

  get(sessionId) {
    if (!sessionId || !VALID_SESSION_ID_RE.test(String(sessionId))) {
      return normalizeEntry(null);
    }
    return normalizeEntry(this.data[String(sessionId)]);
  }

  getAll() {
    const out = {};
    for (const [sid, val] of Object.entries(this.data)) {
      out[sid] = normalizeEntry(val);
    }
    return out;
  }

  update(sessionId, patch = {}) {
    const sid = String(sessionId || "").trim();
    if (!sid || !VALID_SESSION_ID_RE.test(sid)) {
      const err = new Error("Invalid sessionId");
      err.statusCode = 400;
      throw err;
    }
    if (!patch || typeof patch !== "object") {
      const err = new Error("Invalid metadata patch");
      err.statusCode = 400;
      throw err;
    }

    const cur = this.get(sid);
    let customTitle = cur.customTitle;
    let archived = cur.archived;
    let archivedAt = cur.archivedAt;

    if (patch.title !== undefined) {
      if (patch.title === null) {
        customTitle = null;
      } else if (typeof patch.title === "string") {
        const clean = patch.title.trim().slice(0, MAX_CUSTOM_TITLE_LEN);
        customTitle = clean || null;
      } else {
        const err = new Error("title must be a string or null");
        err.statusCode = 400;
        throw err;
      }
    }

    if (patch.archived !== undefined) {
      archived = Boolean(patch.archived);
      archivedAt = archived ? (cur.archivedAt || new Date().toISOString()) : null;
    }

    const next = {
      customTitle,
      archived,
      archivedAt,
      updatedAt: new Date().toISOString(),
    };

    if (!next.customTitle && !next.archived) {
      delete this.data[sid];
    } else {
      this.data[sid] = next;
    }
    this._save();
    return this.get(sid);
  }
}
