import fs from "node:fs";
import path from "node:path";
import { atomicWriteFileSync, getConfigDir } from "./config.js";

const VALID_ID_RE = /^[a-zA-Z0-9._-]+$/;

function assertValidId(id, label = "id") {
  const s = String(id || "").trim();
  if (!s || !VALID_ID_RE.test(s)) {
    const err = new Error(`Invalid ${label}`);
    err.statusCode = 400;
    throw err;
  }
  return s;
}

function normalizeHandoffMeta(raw) {
  if (!raw || typeof raw !== "object") return null;
  return {
    mode: typeof raw.mode === "string" && raw.mode.trim() ? raw.mode.trim() : "balanced",
    fromProvider: raw.fromProvider === "opencode" ? "opencode" : "agy",
    fromModelLabel: typeof raw.fromModelLabel === "string" ? raw.fromModelLabel : "",
    toProvider: raw.toProvider === "opencode" ? "opencode" : "agy",
    toModelLabel: typeof raw.toModelLabel === "string" ? raw.toModelLabel : "",
    estTokens: Number.isFinite(Number(raw.estTokens)) ? Number(raw.estTokens) : 0,
    actualTokens:
      raw.actualTokens !== null && raw.actualTokens !== undefined && Number.isFinite(Number(raw.actualTokens))
        ? Number(raw.actualTokens)
        : null,
    estCostUsd:
      raw.estCostUsd !== null && raw.estCostUsd !== undefined && Number.isFinite(Number(raw.estCostUsd))
        ? Number(raw.estCostUsd)
        : null,
    actualCostUsd:
      raw.actualCostUsd !== null && raw.actualCostUsd !== undefined && Number.isFinite(Number(raw.actualCostUsd))
        ? Number(raw.actualCostUsd)
        : null,
    costKind:
      raw.costKind === "free" || raw.costKind === "estimated_api" || raw.costKind === "pending_live"
        ? raw.costKind
        : "pending_live",
    costRecorded: Boolean(raw.costRecorded),
    file: typeof raw.file === "string" && VALID_ID_RE.test(raw.file) ? raw.file : null,
  };
}

function parseNonNegIntOrNull(val) {
  if (val === null || val === undefined || val === "") return null;
  const n = Number(val);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

const CANONICAL_TURN_ID_RE = /^turn-(\d+)-m-\d+$/;

export function computeSessionBoundary(messages = [], page = null) {
  const list = Array.isArray(messages) ? messages : [];
  const hasMemOffset =
    page &&
    page.source !== "disk" &&
    Number.isFinite(Number(page.startIndex)) &&
    Number(page.startIndex) > 0 &&
    Number(page.totalMessages) >= Number(page.startIndex) + list.length;
  const messageCount = hasMemOffset ? Number(page.totalMessages) : list.length;

  let maxTurn = -1;
  let lastCanonIdx = -1;
  for (let i = 0; i < list.length; i++) {
    const m = CANONICAL_TURN_ID_RE.exec(String(list[i]?.id || ""));
    if (m) {
      const t = Number(m[1]);
      if (t > maxTurn) maxTurn = t;
      lastCanonIdx = i;
    }
  }
  let trailingUserTurns = 0;
  for (let i = lastCanonIdx + 1; i < list.length; i++) {
    if (list[i]?.role === "user") trailingUserTurns += 1;
  }

  let turnCount = null;
  const pageTotalTurns =
    page && page.totalTurns !== null && page.totalTurns !== undefined && Number.isFinite(Number(page.totalTurns))
      ? Number(page.totalTurns)
      : null;
  if (maxTurn >= 0) {
    turnCount = Math.max(maxTurn + 1, pageTotalTurns || 0) + trailingUserTurns;
  } else if (page?.source === "disk" && pageTotalTurns !== null) {
    turnCount = pageTotalTurns + trailingUserTurns;
  }

  return { messageCount, turnCount };
}

function normalizeSegment(raw) {
  if (!raw || typeof raw !== "object" || !raw.sessionId) return null;
  const sid = String(raw.sessionId).trim();
  if (!VALID_ID_RE.test(sid)) return null;
  return {
    sessionId: sid,
    provider: raw.provider === "opencode" ? "opencode" : "agy",
    modelId: typeof raw.modelId === "string" && raw.modelId.trim() ? raw.modelId.trim() : null,
    modelLabel: typeof raw.modelLabel === "string" ? raw.modelLabel : "",
    cwd: typeof raw.cwd === "string" ? raw.cwd : "",
    createdAt: typeof raw.createdAt === "string" && raw.createdAt ? raw.createdAt : new Date().toISOString(),
    switchedAt: typeof raw.switchedAt === "string" && raw.switchedAt ? raw.switchedAt : null,
    startMessageIndex: parseNonNegIntOrNull(raw.startMessageIndex) ?? 0,
    endMessageIndex: parseNonNegIntOrNull(raw.endMessageIndex),
    startTurnIndex: parseNonNegIntOrNull(raw.startTurnIndex),
    endTurnIndex: parseNonNegIntOrNull(raw.endTurnIndex),
    reusedSession: Boolean(raw.reusedSession),
    handoff: normalizeHandoffMeta(raw.handoff),
  };
}

function normalizeThread(raw, fallbackThreadId = "") {
  if (!raw || typeof raw !== "object") return null;
  const threadId = String(raw.threadId || fallbackThreadId).trim();
  if (!threadId || !VALID_ID_RE.test(threadId)) return null;
  const segments = Array.isArray(raw.segments) ? raw.segments.map(normalizeSegment).filter(Boolean) : [];
  if (!segments.length) return null;
  const maxIdx = segments.length - 1;
  const rawIdx = Number(raw.activeSegmentIndex);
  const activeSegmentIndex = Number.isInteger(rawIdx) && rawIdx >= 0 && rawIdx <= maxIdx ? rawIdx : maxIdx;
  return {
    threadId,
    cwd: typeof raw.cwd === "string" ? raw.cwd : "",
    additionalDirectories: Array.isArray(raw.additionalDirectories)
      ? raw.additionalDirectories.filter((d) => typeof d === "string" && d.trim())
      : [],
    activeSegmentIndex,
    updatedAt: typeof raw.updatedAt === "string" && raw.updatedAt ? raw.updatedAt : new Date().toISOString(),
    segments,
  };
}

function normalizeForkRecord(raw, fallbackId = "") {
  if (!raw || typeof raw !== "object") return null;
  const sessionId = String(raw.sessionId || fallbackId).trim();
  if (!sessionId || !VALID_ID_RE.test(sessionId)) return null;
  const parentSessionId = String(raw.parentSessionId || "").trim();
  if (!parentSessionId || !VALID_ID_RE.test(parentSessionId)) return null;
  const forkMode = raw.forkMode === "native" ? "native" : "context_seeded";
  return {
    sessionId,
    provider: raw.provider === "opencode" ? "opencode" : "agy",
    parentSessionId,
    parentTitle: typeof raw.parentTitle === "string" ? raw.parentTitle.slice(0, 160) : "",
    parentProvider: raw.parentProvider === "opencode" ? "opencode" : "agy",
    cwd: typeof raw.cwd === "string" ? raw.cwd : "",
    projectId: typeof raw.projectId === "string" ? raw.projectId.trim() : "",
    projectName: typeof raw.projectName === "string" ? raw.projectName.trim() : "",
    projectKey: typeof raw.projectKey === "string" ? raw.projectKey.trim() : "",
    projectCwd: typeof raw.projectCwd === "string" ? raw.projectCwd : "",
    projectWorkspacePaths: Array.isArray(raw.projectWorkspacePaths)
      ? raw.projectWorkspacePaths.filter((p) => typeof p === "string" && p.trim())
      : [],
    mode: typeof raw.mode === "string" && raw.mode.trim() ? raw.mode.trim() : "balanced",
    forkMode,
    estTokens: Number.isFinite(Number(raw.estTokens)) ? Number(raw.estTokens) : 0,
    seedConsumed: raw.seedConsumed !== undefined ? Boolean(raw.seedConsumed) : forkMode === "native",
    briefFile: typeof raw.briefFile === "string" && VALID_ID_RE.test(raw.briefFile) ? raw.briefFile : null,
    snapshotFile:
      typeof raw.snapshotFile === "string" && VALID_ID_RE.test(raw.snapshotFile) ? raw.snapshotFile : null,
    forkedAt: typeof raw.forkedAt === "string" && raw.forkedAt ? raw.forkedAt : new Date().toISOString(),
  };
}

/**
 * Persistent AgyRemote store for multi-segment stitched threads (`threads.json`),
 * conversation forks (`forks`), and cached handoff/fork briefs & snapshots (`handoffs/`).
 */
export class ThreadStore {
  constructor(opts = {}) {
    const cfgDir = opts.threadsPath ? path.dirname(path.resolve(opts.threadsPath)) : getConfigDir(opts);
    this.filePath = opts.threadsPath ? path.resolve(opts.threadsPath) : path.join(cfgDir, "threads.json");
    this.handoffsDir = opts.handoffsDir ? path.resolve(opts.handoffsDir) : path.join(cfgDir, "handoffs");
    this.data = this._load();
    this.sessionToThreadId = new Map();
    this._rebuildIndex();
  }

  _load() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
      const threadsIn = raw?.threads && typeof raw.threads === "object" ? raw.threads : {};
      const clean = {};
      for (const [tid, t] of Object.entries(threadsIn)) {
        const norm = normalizeThread(t, tid);
        if (norm) clean[norm.threadId] = norm;
      }
      const forksIn = raw?.forks && typeof raw.forks === "object" ? raw.forks : {};
      const cleanForks = {};
      for (const [fid, f] of Object.entries(forksIn)) {
        const norm = normalizeForkRecord(f, fid);
        if (norm) cleanForks[norm.sessionId] = norm;
      }
      return { version: 1, threads: clean, forks: cleanForks };
    } catch {
      return { version: 1, threads: {}, forks: {} };
    }
  }

  _rebuildIndex() {
    this.sessionToThreadId.clear();
    for (const thread of Object.values(this.data.threads)) {
      this.sessionToThreadId.set(thread.threadId, thread.threadId);
      for (const seg of thread.segments) {
        this.sessionToThreadId.set(seg.sessionId, thread.threadId);
      }
    }
  }

  _save() {
    this._rebuildIndex();
    atomicWriteFileSync(this.filePath, JSON.stringify(this.data, null, 2) + "\n", 0o600);
  }

  getThread(id) {
    if (!id) return null;
    const key = String(id).trim();
    if (this.data.threads[key]) return this.data.threads[key];
    const mapped = this.sessionToThreadId.get(key);
    return mapped ? this.data.threads[mapped] || null : null;
  }

  getThreadId(sessionId) {
    const t = this.getThread(sessionId);
    return t ? t.threadId : sessionId;
  }

  getSegmentIndex(sessionId) {
    const t = this.getThread(sessionId);
    if (!t || !t.segments.length) return 0;
    const activeIdx = Math.max(0, Math.min(t.activeSegmentIndex, t.segments.length - 1));
    if (t.segments[activeIdx]?.sessionId === sessionId) return activeIdx;
    for (let i = t.segments.length - 1; i >= 0; i--) {
      if (t.segments[i].sessionId === sessionId) return i;
    }
    return 0;
  }

  getActiveSegment(id) {
    const t = this.getThread(id);
    if (!t || !t.segments.length) return null;
    const idx = Math.max(0, Math.min(t.activeSegmentIndex, t.segments.length - 1));
    return { ...t.segments[idx], segmentIndex: idx };
  }

  getLatestSegmentForProvider(id, provider) {
    const t = this.getThread(id);
    if (!t) return null;
    for (let i = t.segments.length - 1; i >= 0; i--) {
      if (t.segments[i].provider === provider) {
        return { ...t.segments[i], segmentIndex: i };
      }
    }
    return null;
  }

  resolveTarget(id, fallbackProvider = null) {
    const thread = this.getThread(id);
    if (!thread) {
      return {
        thread: null,
        threadId: id,
        activeSessionId: id,
        activeProvider: fallbackProvider || null,
        segmentIndex: 0,
      };
    }
    const idx = Math.max(0, Math.min(thread.activeSegmentIndex, thread.segments.length - 1));
    const seg = thread.segments[idx];
    return {
      thread,
      threadId: thread.threadId,
      activeSessionId: seg.sessionId,
      activeProvider: seg.provider,
      segmentIndex: idx,
    };
  }

  writeHandoffMarkdown(fileKey, markdown) {
    const cleanId = assertValidId(fileKey, "fileKey");
    const file = cleanId.endsWith(".md") ? cleanId : `${cleanId}.md`;
    atomicWriteFileSync(path.join(this.handoffsDir, file), String(markdown || ""), 0o600);
    return file;
  }

  readHandoffFile(filename) {
    const clean = String(filename || "").trim();
    if (!clean || !VALID_ID_RE.test(clean)) return "";
    try {
      return fs.readFileSync(path.join(this.handoffsDir, clean), "utf8");
    } catch {
      return "";
    }
  }

  readHandoffMarkdown(segmentSessionId) {
    if (!segmentSessionId || !VALID_ID_RE.test(String(segmentSessionId))) return "";
    const key = String(segmentSessionId);
    return this.readHandoffFile(key.endsWith(".md") ? key : `${key}.md`);
  }

  sliceSegmentMessages(messages = [], seg = null, { page = null } = {}) {
    const list = Array.isArray(messages) ? messages : [];
    if (!list.length || !seg) return list;
    const startMsg = parseNonNegIntOrNull(seg.startMessageIndex) ?? 0;
    const endMsg = parseNonNegIntOrNull(seg.endMessageIndex);
    const startTurn = parseNonNegIntOrNull(seg.startTurnIndex);
    const endTurn = parseNonNegIntOrNull(seg.endTurnIndex);
    if (startMsg === 0 && endMsg === null && startTurn === null && endTurn === null) {
      return list;
    }

    const hasMemOffset =
      page &&
      page.source !== "disk" &&
      Number.isFinite(Number(page.startIndex)) &&
      Number(page.startIndex) > 0 &&
      Number(page.totalMessages) >= Number(page.startIndex) + list.length;
    const baseOffset = hasMemOffset ? Number(page.startIndex) : 0;

    let lastCanonIdx = -1;
    for (let i = 0; i < list.length; i++) {
      if (CANONICAL_TURN_ID_RE.test(String(list[i]?.id || ""))) {
        lastCanonIdx = i;
      }
    }

    if (lastCanonIdx >= 0 && (startTurn !== null || endTurn !== null)) {
      const out = [];
      for (let i = 0; i < list.length; i++) {
        const msg = list[i];
        const m = CANONICAL_TURN_ID_RE.exec(String(msg?.id || ""));
        if (m) {
          const turnIdx = Number(m[1]);
          if ((startTurn === null || turnIdx >= startTurn) && (endTurn === null || turnIdx < endTurn)) {
            out.push(msg);
          }
        } else if (endTurn === null) {
          // Open active segment owns trailing live ephemeral messages after canonical disk turns
          if (i > lastCanonIdx || baseOffset + i >= startMsg) {
            out.push(msg);
          }
        } else if (i <= lastCanonIdx) {
          const globalIdx = baseOffset + i;
          if (globalIdx >= startMsg && (endMsg === null || globalIdx < endMsg)) {
            out.push(msg);
          }
        }
      }
      return out;
    }

    const relStart = Math.max(0, startMsg - baseOffset);
    const relEnd = endMsg !== null ? Math.max(relStart, endMsg - baseOffset) : undefined;
    return list.slice(relStart, relEnd);
  }

  saveSegmentSnapshot(segmentSessionId, messages) {
    if (!segmentSessionId || !VALID_ID_RE.test(String(segmentSessionId))) return false;
    if (!Array.isArray(messages)) return false;
    const snapPath = path.join(this.handoffsDir, `seg_${String(segmentSessionId)}.json`);
    atomicWriteFileSync(snapPath, JSON.stringify(messages, null, 2) + "\n", 0o600);
    return true;
  }

  loadSegmentSnapshot(segmentSessionId) {
    if (!segmentSessionId || !VALID_ID_RE.test(String(segmentSessionId))) return null;
    const snapPath = path.join(this.handoffsDir, `seg_${String(segmentSessionId)}.json`);
    try {
      const parsed = JSON.parse(fs.readFileSync(snapPath, "utf8"));
      return Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }

  appendSegment({
    rootSessionId,
    rootProvider = "agy",
    rootModelId = null,
    rootModelLabel = "",
    rootCreatedAt = null,
    cwd = "",
    additionalDirectories = [],
    newSessionId,
    newProvider,
    newModelId = null,
    newModelLabel = "",
    prevEndMessageIndex = null,
    prevEndTurnIndex = null,
    newStartMessageIndex = 0,
    newStartTurnIndex = null,
    reusedSession = false,
    handoff = null,
    handoffMarkdown = "",
  }) {
    const rootId = assertValidId(rootSessionId, "rootSessionId");
    const nextId = assertValidId(newSessionId, "newSessionId");
    const now = new Date().toISOString();
    let thread = this.getThread(rootId);
    if (!thread) {
      thread = {
        threadId: rootId,
        cwd: typeof cwd === "string" ? cwd : "",
        additionalDirectories: Array.isArray(additionalDirectories) ? [...additionalDirectories] : [],
        activeSegmentIndex: 0,
        updatedAt: now,
        segments: [
          {
            sessionId: rootId,
            provider: rootProvider === "opencode" ? "opencode" : "agy",
            modelId: rootModelId || null,
            modelLabel: rootModelLabel || "",
            cwd: typeof cwd === "string" ? cwd : "",
            createdAt: rootCreatedAt || now,
            switchedAt: null,
            startMessageIndex: 0,
            endMessageIndex: null,
            startTurnIndex: null,
            endTurnIndex: null,
            reusedSession: false,
            handoff: null,
          },
        ],
      };
      this.data.threads[rootId] = thread;
    } else if (!thread.cwd && cwd) {
      thread.cwd = cwd;
    }

    const prevSeg = thread.segments[thread.activeSegmentIndex] || thread.segments[thread.segments.length - 1];
    if (prevSeg) {
      const endMsg = parseNonNegIntOrNull(prevEndMessageIndex);
      const endTurn = parseNonNegIntOrNull(prevEndTurnIndex);
      if (endMsg !== null) prevSeg.endMessageIndex = endMsg;
      if (endTurn !== null) prevSeg.endTurnIndex = endTurn;
    }

    const newSegIdx = thread.segments.length;
    const isReusedId = Boolean(reusedSession) || thread.segments.some((s) => s.sessionId === nextId);
    const startMsg = parseNonNegIntOrNull(newStartMessageIndex) ?? 0;
    const startTurn = parseNonNegIntOrNull(newStartTurnIndex);
    // Backfill open end bounds on any legacy prior segment sharing the same sessionId
    if (isReusedId) {
      for (let i = thread.segments.length - 1; i >= 0; i--) {
        const earlier = thread.segments[i];
        if (earlier.sessionId !== nextId) continue;
        if (earlier.endMessageIndex === null) earlier.endMessageIndex = startMsg;
        if (earlier.endTurnIndex === null && startTurn !== null) earlier.endTurnIndex = startTurn;
        break;
      }
    }
    const briefKey = isReusedId ? `${nextId}_seg${newSegIdx}` : nextId;
    const file = handoffMarkdown ? this.writeHandoffMarkdown(briefKey, handoffMarkdown) : null;
    const normHandoff = handoff
      ? normalizeHandoffMeta({ ...handoff, file: file || handoff.file || null })
      : null;

    thread.segments.push({
      sessionId: nextId,
      provider: newProvider === "opencode" ? "opencode" : "agy",
      modelId: newModelId || null,
      modelLabel: newModelLabel || "",
      cwd: typeof cwd === "string" ? cwd : thread.cwd || "",
      createdAt: now,
      switchedAt: now,
      startMessageIndex: startMsg,
      endMessageIndex: null,
      startTurnIndex: startTurn,
      endTurnIndex: null,
      reusedSession: isReusedId,
      handoff: normHandoff,
    });
    thread.activeSegmentIndex = thread.segments.length - 1;
    thread.updatedAt = now;
    this._save();
    return thread;
  }

  updateSegmentHandoffCost(segmentSessionId, { actualCostUsd = null, actualTokens = null, segmentIndex = null } = {}) {
    const thread = this.getThread(segmentSessionId);
    if (!thread) return null;
    let seg = null;
    if (Number.isInteger(segmentIndex) && segmentIndex >= 0 && segmentIndex < thread.segments.length) {
      seg = thread.segments[segmentIndex];
    } else {
      const idx = this.getSegmentIndex(segmentSessionId);
      seg = thread.segments[idx] || null;
    }
    if (!seg || !seg.handoff) return thread;
    if (actualCostUsd !== null && actualCostUsd !== undefined && Number.isFinite(Number(actualCostUsd))) {
      seg.handoff.actualCostUsd = Number(actualCostUsd);
    }
    if (actualTokens !== null && actualTokens !== undefined && Number.isFinite(Number(actualTokens))) {
      seg.handoff.actualTokens = Number(actualTokens);
    }
    seg.handoff.costRecorded = true;
    thread.updatedAt = new Date().toISOString();
    this._save();
    return thread;
  }

  prefixSegmentMessages(messages, segIndex) {
    if (!Array.isArray(messages)) return [];
    if (!segIndex || segIndex <= 0) {
      return messages.map((m) => (m && typeof m === "object" ? { ...m, segmentIndex: 0 } : m));
    }
    const prefix = `seg${segIndex}:`;
    return messages.map((m, i) => {
      if (!m || typeof m !== "object") return m;
      const rawId = String(m.id || `m-${i}`);
      const id = rawId.startsWith(prefix) ? rawId : `${prefix}${rawId}`;
      return { ...m, id, segmentIndex: segIndex };
    });
  }

  buildSwitchBannerMessage(seg, segIndex) {
    if (!seg || !seg.handoff) return null;
    const h = seg.handoff;
    return {
      id: `switch-${segIndex}`,
      role: "provider_switch",
      segmentIndex: segIndex,
      segmentSessionId: seg.sessionId,
      fromProvider: h.fromProvider,
      toProvider: h.toProvider,
      fromModelLabel: h.fromModelLabel || "",
      toModelLabel: h.toModelLabel || seg.modelLabel || "",
      switchedAt: seg.switchedAt || seg.createdAt,
      mode: h.mode,
      estTokens: h.estTokens,
      actualTokens: h.actualTokens,
      estCostUsd: h.estCostUsd,
      actualCostUsd: h.actualCostUsd,
      costKind: h.costKind,
      costRecorded: Boolean(h.costRecorded),
      reusedSession: Boolean(seg.reusedSession),
      briefMarkdown: h.file ? this.readHandoffFile(h.file) : this.readHandoffMarkdown(seg.sessionId),
    };
  }

  serializePublicThread(thread) {
    if (!thread) return null;
    const idx = Math.max(0, Math.min(thread.activeSegmentIndex, thread.segments.length - 1));
    const active = thread.segments[idx];
    const providers = [];
    for (const s of thread.segments) {
      if (!providers.includes(s.provider)) providers.push(s.provider);
    }
    return {
      threadId: thread.threadId,
      activeSessionId: active.sessionId,
      activeProvider: active.provider,
      activeSegmentIndex: idx,
      segmentCount: thread.segments.length,
      providers,
      canDelete: thread.segments.every((s) => s.provider === "opencode"),
      segments: thread.segments.map((s, i) => ({
        index: i,
        sessionId: s.sessionId,
        provider: s.provider,
        modelId: s.modelId,
        modelLabel: s.modelLabel,
        switchedAt: s.switchedAt,
        reusedSession: Boolean(s.reusedSession),
        startMessageIndex: s.startMessageIndex ?? 0,
        endMessageIndex: s.endMessageIndex ?? null,
        handoff: s.handoff ? { ...s.handoff } : null,
      })),
    };
  }

  collapseSessionList(rawSessions = []) {
    const rawList = Array.isArray(rawSessions) ? rawSessions : [];
    const byId = new Map();
    for (const s of rawList) {
      if (s?.sessionId) byId.set(s.sessionId, s);
    }

    const childSegmentIds = new Set();
    for (const thread of Object.values(this.data.threads)) {
      for (let i = 1; i < thread.segments.length; i++) {
        const sid = thread.segments[i].sessionId;
        if (sid && sid !== thread.threadId) {
          childSegmentIds.add(sid);
        }
      }
    }

    const out = [];
    const seenRootIds = new Set();

    for (const s of rawList) {
      if (!s?.sessionId || childSegmentIds.has(s.sessionId)) continue;
      const thread = this.getThread(s.sessionId);
      if (!thread) {
        out.push(s);
        continue;
      }
      seenRootIds.add(thread.threadId);
      out.push(this._buildCollapsedSessionRow(thread, s, byId));
    }

    // If a root segment wasn't listed directly by its provider, emit the collapsed thread if any child segment exists
    for (const thread of Object.values(this.data.threads)) {
      if (seenRootIds.has(thread.threadId)) continue;
      const anySeg = thread.segments.map((seg) => byId.get(seg.sessionId)).find(Boolean);
      if (!anySeg) continue;
      seenRootIds.add(thread.threadId);
      out.push(this._buildCollapsedSessionRow(thread, anySeg, byId));
    }

    out.sort((a, b) => Date.parse(b.updatedAt || 0) - Date.parse(a.updatedAt || 0));
    return out;
  }

  _buildCollapsedSessionRow(thread, baseRow, byId) {
    const active = this.getActiveSegment(thread.threadId);
    const activeRaw = active ? byId.get(active.sessionId) : null;
    const rootRaw = byId.get(thread.threadId);
    const providers = [];
    let bestTs = Date.parse(thread.updatedAt || 0) || 0;
    let bestUpdatedAt = thread.updatedAt || baseRow.updatedAt;
    for (const seg of thread.segments) {
      if (!providers.includes(seg.provider)) providers.push(seg.provider);
      const r = byId.get(seg.sessionId);
      const t = Date.parse(r?.updatedAt || 0) || 0;
      if (t > bestTs) {
        bestTs = t;
        bestUpdatedAt = r.updatedAt;
      }
    }
    return {
      ...(rootRaw || baseRow),
      sessionId: thread.threadId,
      cwd: rootRaw?.cwd || thread.cwd || baseRow.cwd || "",
      title: rootRaw?.title || baseRow.title || activeRaw?.title || "Conversation",
      updatedAt: bestUpdatedAt,
      provider: active?.provider || baseRow.provider || "agy",
      activeSessionId: active?.sessionId || thread.threadId,
      providers,
      segmentCount: thread.segments.length,
      isStitched: true,
      canDelete: thread.segments.every((s) => s.provider === "opencode"),
    };
  }

  deleteThread(id) {
    const thread = this.getThread(id);
    if (!thread) return false;
    const filesToDelete = new Set();
    for (const seg of thread.segments) {
      if (seg.handoff?.file && VALID_ID_RE.test(seg.handoff.file)) {
        filesToDelete.add(seg.handoff.file);
      }
      filesToDelete.add(`${seg.sessionId}.md`);
      filesToDelete.add(`seg_${seg.sessionId}.json`);
    }
    for (const fname of filesToDelete) {
      try {
        fs.unlinkSync(path.join(this.handoffsDir, fname));
      } catch {
        // Ignore missing files
      }
    }
    delete this.data.threads[thread.threadId];
    this._save();
    return true;
  }

  prefixForkSnapshotMessages(messages = []) {
    return (Array.isArray(messages) ? messages : [])
      .filter((m) => m && typeof m === "object")
      .map((m, i) => {
        const rawId = m.id ? String(m.id) : `snap-${i}`;
        return {
          ...m,
          id: rawId.startsWith("fork:") ? rawId : `fork:${rawId}`,
          fromForkSnapshot: true,
        };
      });
  }

  saveFork({
    sessionId,
    provider = "agy",
    parentSessionId,
    parentTitle = "",
    parentProvider = "agy",
    cwd = "",
    projectId = "",
    projectName = "",
    projectKey = "",
    projectCwd = "",
    projectWorkspacePaths = [],
    mode = "balanced",
    forkMode = "context_seeded",
    briefMarkdown = "",
    snapshotMessages = null,
    estTokens = 0,
  } = {}) {
    const cleanId = assertValidId(sessionId, "sessionId");
    const cleanParentId = assertValidId(parentSessionId, "parentSessionId");
    fs.mkdirSync(this.handoffsDir, { recursive: true });

    let briefFile = null;
    const cleanBrief = String(briefMarkdown || "").trim();
    if (cleanBrief) {
      briefFile = `fork_${cleanId}.md`;
      atomicWriteFileSync(path.join(this.handoffsDir, briefFile), `${cleanBrief}\n`, 0o600);
    }

    let snapshotFile = null;
    if (Array.isArray(snapshotMessages) && snapshotMessages.length) {
      snapshotFile = `fork_snap_${cleanId}.json`;
      const prefixed = this.prefixForkSnapshotMessages(snapshotMessages);
      atomicWriteFileSync(
        path.join(this.handoffsDir, snapshotFile),
        JSON.stringify(prefixed, null, 2) + "\n",
        0o600,
      );
    }

    const rec = normalizeForkRecord(
      {
        sessionId: cleanId,
        provider,
        parentSessionId: cleanParentId,
        parentTitle,
        parentProvider,
        cwd,
        projectId,
        projectName,
        projectKey,
        projectCwd,
        projectWorkspacePaths,
        mode,
        forkMode,
        estTokens,
        seedConsumed: forkMode === "native",
        briefFile,
        snapshotFile,
        forkedAt: new Date().toISOString(),
      },
      cleanId,
    );
    if (!this.data.forks || typeof this.data.forks !== "object") {
      this.data.forks = {};
    }
    this.data.forks[cleanId] = rec;
    this._save();
    return rec;
  }

  getFork(sessionId) {
    if (!sessionId) return null;
    return this.data.forks?.[String(sessionId).trim()] || null;
  }

  readForkBrief(sessionId) {
    const rec = this.getFork(sessionId);
    const filename = rec?.briefFile || (sessionId && VALID_ID_RE.test(String(sessionId)) ? `fork_${sessionId}.md` : "");
    return filename ? this.readHandoffFile(filename) : "";
  }

  readForkSnapshot(sessionId) {
    const rec = this.getFork(sessionId);
    const filename =
      rec?.snapshotFile || (sessionId && VALID_ID_RE.test(String(sessionId)) ? `fork_snap_${sessionId}.json` : "");
    if (!filename || !VALID_ID_RE.test(filename)) return [];
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(this.handoffsDir, filename), "utf8"));
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  consumeForkSeed(sessionId) {
    const rec = this.getFork(sessionId);
    if (!rec) return null;
    if (!rec.seedConsumed) {
      rec.seedConsumed = true;
      this._save();
    }
    return rec;
  }

  buildForkBannerMessage(forkRec) {
    if (!forkRec) return null;
    return {
      id: "fork:banner",
      role: "fork_banner",
      parentSessionId: forkRec.parentSessionId,
      parentTitle: forkRec.parentTitle || "Previous conversation",
      parentProvider: forkRec.parentProvider || "agy",
      provider: forkRec.provider || "agy",
      forkMode: forkRec.forkMode || "context_seeded",
      estTokens: forkRec.estTokens || 0,
      seedConsumed: Boolean(forkRec.seedConsumed),
      forkedAt: forkRec.forkedAt,
      briefMarkdown: this.readForkBrief(forkRec.sessionId),
    };
  }

  deleteFork(sessionId) {
    const cleanId = String(sessionId || "").trim();
    const rec = this.getFork(cleanId);
    const filesToDelete = new Set();
    if (rec?.briefFile && VALID_ID_RE.test(rec.briefFile)) filesToDelete.add(rec.briefFile);
    if (rec?.snapshotFile && VALID_ID_RE.test(rec.snapshotFile)) filesToDelete.add(rec.snapshotFile);
    if (cleanId && VALID_ID_RE.test(cleanId)) {
      filesToDelete.add(`fork_${cleanId}.md`);
      filesToDelete.add(`fork_snap_${cleanId}.json`);
    }
    for (const fname of filesToDelete) {
      try {
        fs.unlinkSync(path.join(this.handoffsDir, fname));
      } catch {
        // Ignore missing files
      }
    }
    if (rec && this.data.forks) {
      delete this.data.forks[cleanId];
      this._save();
      return true;
    }
    return false;
  }
}
