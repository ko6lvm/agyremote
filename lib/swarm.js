import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { formatModelIdLabel } from "./event_normalizer.js";
import { getBrainSessionDir } from "./workspace.js";

const DEFAULT_DEBOUNCE_MS = 100;
const DEFAULT_POLL_MS = 2500;
const MENTION_RE = /(?:^|[\s([{"'`])@([a-zA-Z0-9][a-zA-Z0-9_-]{0,31})/g;

const STATUS_RANK = {
  working: 0,
  waiting: 1,
  stopped: 2,
  killed: 3,
};

function safeReadJson(filePath) {
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    if (!raw.trim()) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

export function extractMentions(text) {
  const src = String(text || "");
  if (!src.includes("@")) return [];
  const seen = new Set();
  const out = [];
  MENTION_RE.lastIndex = 0;
  let m;
  while ((m = MENTION_RE.exec(src)) !== null) {
    const name = m[1];
    if (name && !seen.has(name)) {
      seen.add(name);
      out.push(name);
    }
  }
  return out;
}

function emptySwarmState(sessionId) {
  return {
    available: false,
    swarmId: sessionId || null,
    title: "",
    backend: null,
    createdAt: null,
    latestSeq: 0,
    activeCount: 0,
    workingCount: 0,
    waitingCount: 0,
    killedCount: 0,
    members: [],
    messages: [],
  };
}

function deriveMemberStatus({ killed, phase, wakeMode }) {
  if (killed) return "killed";
  if (phase === "RUNNING") {
    if (wakeMode === "working") return "working";
    if (wakeMode === "mentions" || wakeMode === "anything" || wakeMode === "any") {
      return "waiting";
    }
    return "working";
  }
  return "stopped";
}

export function readSwarmState(sessionId, { geminiRoot } = {}) {
  const brainDir = getBrainSessionDir(sessionId, { geminiRoot });
  if (!brainDir) return emptySwarmState(sessionId);

  const swarmDir = path.join(brainDir, ".system_generated", "swarm");
  const swarmJsonPath = path.join(swarmDir, "swarm.json");
  const membersJsonPath = path.join(swarmDir, "members.json");
  const boardJsonlPath = path.join(swarmDir, "board.jsonl");

  const hasAny =
    fs.existsSync(swarmJsonPath) || fs.existsSync(membersJsonPath) || fs.existsSync(boardJsonlPath);
  if (!hasAny) {
    return emptySwarmState(sessionId);
  }

  const swarmMeta = safeReadJson(swarmJsonPath) || {};
  const membersMeta = safeReadJson(membersJsonPath) || {};

  const rawMessages = [];
  try {
    const rawBoard = fs.readFileSync(boardJsonlPath, "utf8");
    for (const line of rawBoard.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let row;
      try {
        row = JSON.parse(trimmed);
      } catch {
        continue;
      }
      if (!row || typeof row !== "object") continue;
      rawMessages.push(row);
    }
  } catch {
    // Missing or temporarily unreadable board.jsonl
  }

  rawMessages.sort((a, b) => Number(a.seq || 0) - Number(b.seq || 0));

  let latestSeq = 0;
  const statsByAgent = new Map();
  for (const row of rawMessages) {
    const seq = Number(row.seq || 0);
    if (seq > latestSeq) latestSeq = seq;
    const agent = String(row.agent || "");
    if (!agent) continue;
    let st = statsByAgent.get(agent);
    if (!st) {
      st = { postCount: 0, lastPostSeq: 0, lastPostTime: "" };
      statsByAgent.set(agent, st);
    }
    st.postCount += 1;
    if (seq >= st.lastPostSeq) {
      st.lastPostSeq = seq;
      st.lastPostTime = String(row.time || "");
    }
  }

  const membersObj =
    membersMeta.members && typeof membersMeta.members === "object" ? membersMeta.members : {};
  const memberByName = new Map();
  const members = [];

  for (const [name, m] of Object.entries(membersObj)) {
    if (!m || typeof m !== "object") continue;
    const role = String(m.role || (name === "coordinator" ? "coordinator" : "worker"));
    const modelId = String(m.applied_model || m.model || m.desired_model || "");
    const phase = String(m.phase || "");
    const desiredState = String(m.desired_state || "");
    const wakeMode = String(m.wake_mode || "");
    const killed = Boolean(m.killed || phase === "KILLED" || desiredState === "KILLED");
    const status = deriveMemberStatus({ killed, phase, wakeMode });
    const lastReadSeq = Number(m.last_read_seq || 0);
    const agentStats = statsByAgent.get(name) || { postCount: 0, lastPostSeq: 0, lastPostTime: "" };

    const normalized = {
      name,
      conversationId: String(m.conversation_id || ""),
      role,
      modelId,
      modelLabel: formatModelIdLabel(modelId) || modelId,
      workspaceMode: String(m.workspace_mode || "inherit"),
      phase,
      desiredState,
      wakeMode,
      killed,
      status,
      lastReadSeq,
      waitSince: Number(m.wait_since || 0),
      unreadCount: killed ? 0 : Math.max(0, latestSeq - lastReadSeq),
      postCount: agentStats.postCount,
      lastPostSeq: agentStats.lastPostSeq,
      lastPostTime: agentStats.lastPostTime,
    };
    members.push(normalized);
    memberByName.set(name, normalized);
  }

  const hasWorkers = members.some((m) => m.role !== "coordinator");
  const hasLiveWorkers = members.some((m) => m.role !== "coordinator" && !m.killed);
  if (hasWorkers && !hasLiveWorkers) {
    for (const m of members) {
      if (m.role === "coordinator" && !m.killed) {
        m.status = "stopped";
      }
    }
  }

  members.sort((a, b) => {
    const aCoord = a.role === "coordinator" ? 0 : 1;
    const bCoord = b.role === "coordinator" ? 0 : 1;
    if (aCoord !== bCoord) return aCoord - bCoord;
    const aRank = STATUS_RANK[a.status] ?? 9;
    const bRank = STATUS_RANK[b.status] ?? 9;
    if (aRank !== bRank) return aRank - bRank;
    return a.name.localeCompare(b.name);
  });

  let workingCount = 0;
  let waitingCount = 0;
  let killedCount = 0;
  for (const m of members) {
    if (m.status === "working") workingCount += 1;
    else if (m.status === "waiting") waitingCount += 1;
    else if (m.status === "killed") killedCount += 1;
  }

  const messages = rawMessages.map((row) => {
    const agent = String(row.agent || "");
    const member = memberByName.get(agent);
    const text = String(row.text || "");
    return {
      seq: Number(row.seq || 0),
      agent,
      role: member?.role || (agent === "coordinator" ? "coordinator" : "worker"),
      modelLabel: member?.modelLabel || "",
      text,
      time: String(row.time || ""),
      kind: row.kind ? String(row.kind) : null,
      requestId: row.request_id ? String(row.request_id) : null,
      mentions: extractMentions(text),
    };
  });

  return {
    available: true,
    swarmId: String(swarmMeta.swarm_id || sessionId || ""),
    title: String(membersMeta.title || ""),
    backend: swarmMeta.backend ? String(swarmMeta.backend) : null,
    createdAt: swarmMeta.created_at ? String(swarmMeta.created_at) : null,
    latestSeq,
    activeCount: workingCount + waitingCount,
    workingCount,
    waitingCount,
    killedCount,
    members,
    messages,
  };
}

export class SwarmWatcher extends EventEmitter {
  constructor({ debounceMs = DEFAULT_DEBOUNCE_MS, pollMs = DEFAULT_POLL_MS, geminiRoot } = {}) {
    super();
    this.debounceMs = debounceMs;
    this.pollMs = pollMs;
    this.geminiRoot = geminiRoot;
    this.entries = new Map();
  }

  _computeSig(swarmDir) {
    const parts = [];
    for (const fname of ["swarm.json", "members.json", "board.jsonl"]) {
      const fpath = path.join(swarmDir, fname);
      try {
        const st = fs.statSync(fpath);
        if (st.isFile()) parts.push(`${fname}:${st.mtimeMs}:${st.size}`);
      } catch {
        // Missing candidate
      }
    }
    return parts.join("|");
  }

  _closeWatcher(watcher) {
    if (!watcher) return;
    try {
      watcher.close();
    } catch {
      // Ignore
    }
  }

  _closeParentWatch(entry) {
    if (entry.parentWatcher) {
      this._closeWatcher(entry.parentWatcher);
      entry.parentWatcher = null;
      entry.parentWatchDir = null;
    }
  }

  _attachParentWatch(sessionId, entry) {
    if (entry.fsWatcher) {
      this._closeParentWatch(entry);
      return;
    }
    const sysGenDir = path.join(entry.brainDir, ".system_generated");
    const brainParentDir = path.dirname(entry.brainDir);
    const sessionBase = path.basename(entry.brainDir);
    const candidates = [
      { dir: sysGenDir, expected: "swarm" },
      { dir: entry.brainDir, expected: ".system_generated" },
      { dir: brainParentDir, expected: sessionBase },
    ];

    let picked = null;
    for (const cand of candidates) {
      try {
        if (fs.existsSync(cand.dir)) {
          picked = cand;
          break;
        }
      } catch {
        // Ignore stat error
      }
    }
    if (!picked) {
      this._closeParentWatch(entry);
      return;
    }
    if (entry.parentWatcher && entry.parentWatchDir === picked.dir) return;
    this._closeParentWatch(entry);

    try {
      const watcher = fs.watch(picked.dir, { persistent: false }, (_eventType, filename) => {
        if (filename && filename !== picked.expected) return;
        const cur = this.entries.get(sessionId);
        if (!cur) return;
        if (this._attachFsWatch(sessionId, cur)) {
          this._check(sessionId);
          this._scheduleCheck(sessionId);
        } else {
          this._attachParentWatch(sessionId, cur);
        }
      });
      watcher.on("error", () => {
        if (entry.parentWatcher === watcher) {
          this._closeParentWatch(entry);
        }
      });
      entry.parentWatcher = watcher;
      entry.parentWatchDir = picked.dir;
      // Close the tiny TOCTOU window if swarmDir was created right before parent fs.watch attached
      if (fs.existsSync(entry.swarmDir)) {
        if (this._attachFsWatch(sessionId, entry)) {
          this._scheduleCheck(sessionId);
        }
      }
    } catch {
      entry.parentWatcher = null;
      entry.parentWatchDir = null;
    }
  }

  _attachFsWatch(sessionId, entry) {
    if (entry.fsWatcher) return true;
    try {
      if (!fs.existsSync(entry.swarmDir)) {
        this._attachParentWatch(sessionId, entry);
        return false;
      }
      const watcher = fs.watch(entry.swarmDir, { persistent: false }, (_eventType, filename) => {
        if (
          !filename ||
          filename === "swarm.json" ||
          filename === "members.json" ||
          filename === "board.jsonl"
        ) {
          this._scheduleCheck(sessionId);
        }
      });
      watcher.on("error", () => {
        this._closeWatcher(watcher);
        if (entry.fsWatcher === watcher) entry.fsWatcher = null;
      });
      entry.fsWatcher = watcher;
      this._closeParentWatch(entry);
      return true;
    } catch {
      entry.fsWatcher = null;
      return false;
    }
  }

  _scheduleCheck(sessionId, delayMs = this.debounceMs) {
    const entry = this.entries.get(sessionId);
    if (!entry) return;
    if (entry.debounceTimer) clearTimeout(entry.debounceTimer);
    entry.debounceTimer = setTimeout(() => {
      entry.debounceTimer = null;
      this._check(sessionId);
    }, delayMs);
    entry.debounceTimer.unref?.();
  }

  scheduleCheck(sessionId, delayMs = this.debounceMs) {
    this._scheduleCheck(sessionId, delayMs);
  }

  checkNow(sessionId) {
    this._check(sessionId);
  }

  _check(sessionId) {
    const entry = this.entries.get(sessionId);
    if (!entry) return;
    if (!entry.fsWatcher) this._attachFsWatch(sessionId, entry);

    const nextSig = this._computeSig(entry.swarmDir);
    if (nextSig === entry.lastSig) return;
    entry.lastSig = nextSig;

    const swarm = readSwarmState(sessionId, { geminiRoot: this.geminiRoot });
    this.emit("swarm_update", { sessionId, swarm });
  }

  subscribe(sessionId) {
    if (!sessionId) return;
    const existing = this.entries.get(sessionId);
    if (existing) {
      existing.refs += 1;
      return;
    }

    const brainDir = getBrainSessionDir(sessionId, { geminiRoot: this.geminiRoot });
    if (!brainDir) return;
    const swarmDir = path.join(brainDir, ".system_generated", "swarm");
    const entry = {
      sessionId,
      brainDir,
      swarmDir,
      refs: 1,
      lastSig: this._computeSig(swarmDir),
      fsWatcher: null,
      parentWatcher: null,
      parentWatchDir: null,
      debounceTimer: null,
      pollTimer: null,
    };

    this.entries.set(sessionId, entry);
    this._attachFsWatch(sessionId, entry);
    entry.pollTimer = setInterval(() => this._check(sessionId), this.pollMs);
    entry.pollTimer.unref?.();
  }

  unsubscribe(sessionId) {
    if (!sessionId) return;
    const entry = this.entries.get(sessionId);
    if (!entry) return;
    entry.refs -= 1;
    if (entry.refs > 0) return;

    this.entries.delete(sessionId);
    if (entry.debounceTimer) clearTimeout(entry.debounceTimer);
    if (entry.pollTimer) clearInterval(entry.pollTimer);
    this._closeWatcher(entry.fsWatcher);
    this._closeParentWatch(entry);
  }

  closeAll() {
    for (const entry of this.entries.values()) {
      if (entry.debounceTimer) clearTimeout(entry.debounceTimer);
      if (entry.pollTimer) clearInterval(entry.pollTimer);
      this._closeWatcher(entry.fsWatcher);
      this._closeParentWatch(entry);
    }
    this.entries.clear();
  }
}
