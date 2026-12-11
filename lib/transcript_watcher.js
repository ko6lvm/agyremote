import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { DEFAULT_PAGE_LIMIT } from "./model_state.js";
import { readTranscriptPageFromDisk } from "./transcript_reader.js";
import { getBrainSessionDir } from "./workspace.js";

const DEFAULT_DEBOUNCE_MS = 600;
const DEFAULT_POLL_MS = 2500;

export class TranscriptWatcher extends EventEmitter {
  constructor({ debounceMs = DEFAULT_DEBOUNCE_MS, pollMs = DEFAULT_POLL_MS, geminiRoot } = {}) {
    super();
    this.debounceMs = debounceMs;
    this.pollMs = pollMs;
    this.geminiRoot = geminiRoot;
    this.entries = new Map(); // sessionId -> state
  }

  _computeSig(logDir) {
    for (const fname of ["transcript_full.jsonl", "transcript.jsonl"]) {
      const fpath = path.join(logDir, fname);
      try {
        const st = fs.statSync(fpath);
        if (st.isFile()) return `${fpath}:${st.mtimeMs}:${st.size}`;
      } catch {
        // Ignore missing candidate
      }
    }
    return "";
  }

  _attachFsWatch(sessionId, entry) {
    if (entry.fsWatcher) return;
    try {
      if (!fs.existsSync(entry.logDir)) return;
      const watcher = fs.watch(entry.logDir, { persistent: false }, (_eventType, filename) => {
        if (
          !filename ||
          filename === "transcript_full.jsonl" ||
          filename === "transcript.jsonl"
        ) {
          this._scheduleCheck(sessionId);
        }
      });
      watcher.on("error", () => {
        // Fallback silently to pollTimer if fs.watch fails (e.g. ENOSPC)
        try {
          watcher.close();
        } catch {
          // Ignore
        }
        if (entry.fsWatcher === watcher) entry.fsWatcher = null;
      });
      entry.fsWatcher = watcher;
    } catch {
      entry.fsWatcher = null;
    }
  }

  _scheduleCheck(sessionId) {
    const entry = this.entries.get(sessionId);
    if (!entry) return;
    if (entry.debounceTimer) clearTimeout(entry.debounceTimer);
    entry.debounceTimer = setTimeout(() => {
      entry.debounceTimer = null;
      this._check(sessionId);
    }, this.debounceMs);
    entry.debounceTimer.unref?.();
  }

  _check(sessionId) {
    const entry = this.entries.get(sessionId);
    if (!entry) return;
    if (!entry.fsWatcher) this._attachFsWatch(sessionId, entry);

    const nextSig = this._computeSig(entry.logDir);
    if (!nextSig || nextSig === entry.lastSig) return;
    entry.lastSig = nextSig;

    const page = readTranscriptPageFromDisk(sessionId, {
      cwd: entry.cwd,
      limit: DEFAULT_PAGE_LIMIT,
      geminiRoot: this.geminiRoot,
    });
    if (page) {
      this.emit("disk_update", { sessionId, page });
    }
  }

  subscribe(sessionId, cwd = "") {
    if (!sessionId) return;
    const existing = this.entries.get(sessionId);
    if (existing) {
      existing.refs++;
      if (cwd) existing.cwd = cwd;
      return;
    }

    const brainDir = getBrainSessionDir(sessionId, { geminiRoot: this.geminiRoot });
    if (!brainDir) return;
    const logDir = path.join(brainDir, ".system_generated", "logs");
    const entry = {
      sessionId,
      cwd,
      logDir,
      refs: 1,
      lastSig: this._computeSig(logDir),
      fsWatcher: null,
      debounceTimer: null,
      pollTimer: null,
    };

    this._attachFsWatch(sessionId, entry);
    entry.pollTimer = setInterval(() => this._check(sessionId), this.pollMs);
    entry.pollTimer.unref?.();
    this.entries.set(sessionId, entry);
  }

  unsubscribe(sessionId) {
    if (!sessionId) return;
    const entry = this.entries.get(sessionId);
    if (!entry) return;
    entry.refs--;
    if (entry.refs > 0) return;

    this.entries.delete(sessionId);
    if (entry.debounceTimer) clearTimeout(entry.debounceTimer);
    if (entry.pollTimer) clearInterval(entry.pollTimer);
    if (entry.fsWatcher) {
      try {
        entry.fsWatcher.close();
      } catch {
        // Ignore
      }
    }
  }

  closeAll() {
    for (const entry of this.entries.values()) {
      if (entry.debounceTimer) clearTimeout(entry.debounceTimer);
      if (entry.pollTimer) clearInterval(entry.pollTimer);
      if (entry.fsWatcher) {
        try {
          entry.fsWatcher.close();
        } catch {
          // Ignore
        }
      }
    }
    this.entries.clear();
  }
}
