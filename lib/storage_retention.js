import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildSpawnCommand, expandHome, getConfigDir, resolveAgyBinary } from "./config.js";
import { isWithinDir } from "./projects.js";

const DAY_MS = 86_400_000;
const MAX_CLEAN_CHUNK = 40;
const SAFE_SESSION_ID_RE = /^[a-zA-Z0-9_][a-zA-Z0-9._-]*$/;

function isSafeSessionId(id) {
  return typeof id === "string" && id.length > 0 && !id.includes("..") && SAFE_SESSION_ID_RE.test(id);
}

function safeLstat(targetPath) {
  try {
    return fs.lstatSync(targetPath);
  } catch {
    return null;
  }
}

function safeReaddir(dirPath) {
  try {
    return fs.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return [];
  }
}

function safeMeasureTree(rootPath, depth = 0) {
  if (!rootPath || depth > 20) return { bytes: 0, files: 0 };
  const st = safeLstat(rootPath);
  if (!st || st.isSymbolicLink()) return { bytes: 0, files: 0 };
  if (st.isFile()) return { bytes: st.size || 0, files: 1 };
  if (!st.isDirectory()) return { bytes: 0, files: 0 };

  let bytes = 0;
  let files = 0;
  for (const entry of safeReaddir(rootPath)) {
    if (!entry?.name) continue;
    const childPath = path.join(rootPath, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isFile()) {
      const cst = safeLstat(childPath);
      if (cst && !cst.isSymbolicLink() && cst.isFile()) {
        bytes += cst.size || 0;
        files += 1;
      }
    } else if (entry.isDirectory()) {
      const sub = safeMeasureTree(childPath, depth + 1);
      bytes += sub.bytes;
      files += sub.files;
    }
  }
  return { bytes, files };
}

function resolveStoragePaths({ geminiRoot, projectsDir, configDir, homeDir } = {}) {
  const home = homeDir ? expandHome(homeDir) : os.homedir();
  const gRoot = geminiRoot ? expandHome(geminiRoot) : path.join(home, ".gemini", "antigravity-cli");
  const pDir = projectsDir ? expandHome(projectsDir) : path.join(path.dirname(gRoot), "config", "projects");
  const cDir = configDir ? expandHome(configDir) : getConfigDir({ homeDir: home });
  return {
    homeDir: home,
    geminiRoot: gRoot,
    conversationsDir: path.join(gRoot, "conversations"),
    brainDir: path.join(gRoot, "brain"),
    projectsDir: pDir,
    configDir: cDir,
  };
}

function measureConversationFiles(conversationsDir, cid) {
  if (!isSafeSessionId(cid)) return { bytes: 0, hasDb: false };
  let bytes = 0;
  let hasDb = false;
  for (const suffix of [".db", ".db-wal", ".db-shm", ".db.bak"]) {
    const st = safeLstat(path.join(conversationsDir, `${cid}${suffix}`));
    if (st && !st.isSymbolicLink() && st.isFile()) {
      bytes += st.size || 0;
      if (suffix === ".db") hasDb = true;
    }
  }
  return { bytes, hasDb };
}

function measureCidDiskBytes(conversationsDir, brainDir, cid) {
  if (!isSafeSessionId(cid)) return 0;
  const conv = measureConversationFiles(conversationsDir, cid);
  const brainCidDir = path.join(brainDir, cid);
  const brain = safeMeasureTree(brainCidDir);
  return conv.bytes + brain.bytes;
}

function hasLocalTranscriptFiles(brainDir, cid) {
  if (!isSafeSessionId(cid)) return false;
  const logsDir = path.join(brainDir, cid, ".system_generated", "logs");
  for (const name of ["transcript.jsonl", "transcript_full.jsonl"]) {
    const st = safeLstat(path.join(logsDir, name));
    if (st && !st.isSymbolicLink() && st.isFile() && st.size > 0) return true;
  }
  return false;
}

function parseSessionTimestampMs(session, fallbackMs = 0) {
  if (!session || typeof session !== "object") return fallbackMs;
  for (const raw of [session.updatedAt, session.lastActivityAt, session.createdAt]) {
    if (!raw) continue;
    if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) return raw;
    const parsed = Date.parse(String(raw));
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return fallbackMs;
}

function expandTargetSegments(rootId, fallbackProvider, threadStore) {
  const thread = threadStore?.getThread?.(rootId);
  if (thread && Array.isArray(thread.segments) && thread.segments.length > 0) {
    const out = [];
    const seen = new Set();
    for (const seg of thread.segments) {
      const segId = seg?.sessionId ? String(seg.sessionId).trim() : "";
      if (!segId || seen.has(segId)) continue;
      seen.add(segId);
      out.push({
        rootSessionId: rootId,
        sessionId: segId,
        provider: seg?.provider || fallbackProvider || "agy",
      });
    }
    if (out.length > 0) return out;
  }
  return [
    {
      rootSessionId: rootId,
      sessionId: rootId,
      provider: fallbackProvider || "agy",
    },
  ];
}

function defaultExecFileFn(bin, args = [], execOpts = {}) {
  const { cmd, args: finalArgs, windowsHide } = buildSpawnCommand(bin, args);
  return new Promise((resolve, reject) => {
    execFile(
      cmd,
      finalArgs,
      {
        encoding: "utf8",
        windowsHide,
        timeout: execOpts.timeout ?? 60_000,
        maxBuffer: 4 * 1024 * 1024,
      },
      (err, stdout, stderr) => {
        if (err) {
          if (!err.stdout && stdout) err.stdout = stdout;
          if (!err.stderr && stderr) err.stderr = stderr;
          reject(err);
          return;
        }
        resolve({ stdout: stdout || "", stderr: stderr || "" });
      },
    );
  });
}

/**
 * Inspect AgyRemote & Antigravity disk footprint without following symbolic links
 * or reading conversation/tool text payloads.
 */
export function inspectStorageUsage({ geminiRoot, projectsDir, configDir, homeDir, stateStore } = {}) {
  const paths = resolveStoragePaths({ geminiRoot, projectsDir, configDir, homeDir });

  let conversationsBytes = 0;
  let conversationCount = 0;
  for (const entry of safeReaddir(paths.conversationsDir)) {
    if (!entry?.name || entry.isSymbolicLink() || !entry.isFile()) continue;
    const st = safeLstat(path.join(paths.conversationsDir, entry.name));
    if (!st || st.isSymbolicLink() || !st.isFile()) continue;
    conversationsBytes += st.size || 0;
    if (entry.name.endsWith(".db")) {
      conversationCount += 1;
    }
  }

  let brainScratchBytes = 0;
  let brainLogsBytes = 0;
  let brainOtherBytes = 0;
  for (const entry of safeReaddir(paths.brainDir)) {
    if (!entry?.name || entry.isSymbolicLink()) continue;
    const entryPath = path.join(paths.brainDir, entry.name);
    const st = safeLstat(entryPath);
    if (!st || st.isSymbolicLink()) continue;
    if (st.isFile()) {
      brainOtherBytes += st.size || 0;
      continue;
    }
    if (!st.isDirectory()) continue;

    const totalTree = safeMeasureTree(entryPath);
    const scratchTree = safeMeasureTree(path.join(entryPath, "scratch"));
    const logsTree = safeMeasureTree(path.join(entryPath, ".system_generated", "logs"));

    brainScratchBytes += scratchTree.bytes;
    brainLogsBytes += logsTree.bytes;
    brainOtherBytes += Math.max(0, totalTree.bytes - scratchTree.bytes - logsTree.bytes);
  }
  const brainTotalBytes = brainScratchBytes + brainLogsBytes + brainOtherBytes;
  const projectsBytes = safeMeasureTree(paths.projectsDir).bytes;

  const stateDbBase = stateStore?.dbPath || path.join(paths.configDir, "state.sqlite");
  let stateDbBytes = 0;
  for (const suffix of ["", "-wal", "-shm"]) {
    const st = safeLstat(`${stateDbBase}${suffix}`);
    if (st && !st.isSymbolicLink() && st.isFile()) {
      stateDbBytes += st.size || 0;
    }
  }

  const totalBytes = conversationsBytes + brainTotalBytes + projectsBytes + stateDbBytes;
  const ledger = typeof stateStore?.getLedgerStats === "function" ? stateStore.getLedgerStats() : null;

  return {
    totalBytes,
    conversationsBytes,
    conversationCount,
    brainTotalBytes,
    brainScratchBytes,
    brainLogsBytes,
    brainOtherBytes,
    projectsBytes,
    stateDbBytes,
    ledger,
  };
}

function buildStateSets({ sessions = [], threadStore, busySessionIds, loadedSessionIds } = {}) {
  const busySet = new Set();
  const loadedSet = new Set();
  const sessionByAnyId = new Map();

  for (const id of busySessionIds || []) {
    if (id) busySet.add(String(id).trim());
  }
  for (const id of loadedSessionIds || []) {
    if (id) loadedSet.add(String(id).trim());
  }

  for (const s of sessions || []) {
    const sid = s?.sessionId ? String(s.sessionId).trim() : "";
    if (!sid) continue;
    sessionByAnyId.set(sid, s);
    if (s.activeSessionId) {
      sessionByAnyId.set(String(s.activeSessionId).trim(), s);
    }
    const segs = expandTargetSegments(sid, s.provider, threadStore);
    for (const seg of segs) {
      if (!sessionByAnyId.has(seg.sessionId)) {
        sessionByAnyId.set(seg.sessionId, s);
      }
    }
    if (s.busy) {
      busySet.add(sid);
      for (const seg of segs) busySet.add(seg.sessionId);
    }
  }

  for (const bid of [...busySet]) {
    loadedSet.add(bid);
    const segs = expandTargetSegments(bid, sessionByAnyId.get(bid)?.provider, threadStore);
    for (const seg of segs) {
      busySet.add(seg.sessionId);
      loadedSet.add(seg.sessionId);
    }
  }
  for (const lid of [...loadedSet]) {
    const segs = expandTargetSegments(lid, sessionByAnyId.get(lid)?.provider, threadStore);
    for (const seg of segs) loadedSet.add(seg.sessionId);
  }

  return { busySet, loadedSet, sessionByAnyId };
}

/**
 * Preview eligible scratch directory and idle conversation cleanup targets without mutating disk.
 */
export function previewStorageCleanup({
  geminiRoot,
  projectsDir,
  configDir,
  homeDir,
  config = {},
  sessions = [],
  chatMetaStore,
  threadStore,
  busySessionIds,
  loadedSessionIds,
  nowMs = Date.now(),
  options = {},
} = {}) {
  const paths = resolveStoragePaths({ geminiRoot, projectsDir, configDir, homeDir });
  const explicitIds = Array.isArray(options.sessionIds)
    ? new Set(options.sessionIds.map((x) => String(x || "").trim()).filter(Boolean))
    : null;
  const hasExplicitIds = Boolean(explicitIds && explicitIds.size > 0);

  const scratchDaysRaw =
    options.scratchRetentionDays !== undefined
      ? Number(options.scratchRetentionDays)
      : Number(config?.scratchRetentionDays || 0);
  const scratchDays = Number.isFinite(scratchDaysRaw) && scratchDaysRaw > 0 ? scratchDaysRaw : 0;

  const cleanDaysRaw =
    options.chatCleanRetentionDays !== undefined
      ? Number(options.chatCleanRetentionDays)
      : Number(config?.chatCleanRetentionDays || 0);
  const cleanDays = Number.isFinite(cleanDaysRaw) && cleanDaysRaw > 0 ? cleanDaysRaw : 0;

  const includeScratch =
    options.includeScratch !== undefined ? Boolean(options.includeScratch) : scratchDays > 0;
  const includeConversations =
    options.includeConversations !== undefined
      ? Boolean(options.includeConversations)
      : cleanDays > 0 || hasExplicitIds;

  const protectUnarchived =
    options.protectUnarchived !== undefined
      ? Boolean(options.protectUnarchived)
      : config?.protectUnarchivedOnClean !== false;

  const { busySet, loadedSet, sessionByAnyId } = buildStateSets({
    sessions,
    threadStore,
    busySessionIds,
    loadedSessionIds,
  });

  const scratchCandidates = [];
  const agyCandidates = [];
  const opencodeCandidates = [];
  const skippedBusy = [];
  const skippedProtected = [];
  const seenBusy = new Set();
  const seenProtected = new Set();

  const recordBusy = (sessionId, scope) => {
    const key = `${scope}:${sessionId}`;
    if (seenBusy.has(key)) return;
    seenBusy.add(key);
    skippedBusy.push({ sessionId, reason: "busy", scope });
  };
  const recordProtected = (sessionId) => {
    if (seenProtected.has(sessionId)) return;
    seenProtected.add(sessionId);
    skippedProtected.push({ sessionId, reason: "unarchived" });
  };

  if (includeScratch && (hasExplicitIds || scratchDays > 0)) {
    const scratchCutoffMs = hasExplicitIds ? Infinity : nowMs - scratchDays * DAY_MS;
    for (const entry of safeReaddir(paths.brainDir)) {
      const cid = entry?.name;
      if (!cid || cid.startsWith(".") || !isSafeSessionId(cid) || entry.isSymbolicLink()) continue;
      if (hasExplicitIds && !explicitIds.has(cid)) continue;

      const cidDir = path.join(paths.brainDir, cid);
      const cidStat = safeLstat(cidDir);
      if (!cidStat || cidStat.isSymbolicLink() || !cidStat.isDirectory()) continue;

      const scratchPath = path.join(cidDir, "scratch");
      if (!isWithinDir(scratchPath, paths.brainDir)) continue;
      const scratchStat = safeLstat(scratchPath);
      if (!scratchStat || scratchStat.isSymbolicLink() || !scratchStat.isDirectory()) continue;

      if (busySet.has(cid) || loadedSet.has(cid)) {
        recordBusy(cid, "scratch");
        continue;
      }

      const sess = sessionByAnyId.get(cid);
      const sessMs = parseSessionTimestampMs(sess, 0);
      const effectiveMs = Math.max(scratchStat.mtimeMs || 0, sessMs);
      if (!hasExplicitIds && effectiveMs > scratchCutoffMs) continue;

      const { bytes } = safeMeasureTree(scratchPath);
      scratchCandidates.push({
        sessionId: cid,
        scratchPath,
        bytes,
        mtimeMs: Math.round(effectiveMs),
      });
    }
  }

  if (includeConversations && (hasExplicitIds || cleanDays > 0)) {
    const cleanCutoffMs = hasExplicitIds ? Infinity : nowMs - cleanDays * DAY_MS;
    const seenAgy = new Set();
    const seenOpenCode = new Set();

    const addCandidateTarget = ({ sessionId, rootSessionId, provider, updatedAtMs }) => {
      if (provider === "opencode") {
        if (!sessionId || seenOpenCode.has(sessionId)) return;
        seenOpenCode.add(sessionId);
        opencodeCandidates.push({
          sessionId,
          rootSessionId,
          provider: "opencode",
          wasLoaded: loadedSet.has(sessionId) || loadedSet.has(rootSessionId),
          bytes: 0,
          updatedAtMs,
        });
        return;
      }
      if (!isSafeSessionId(sessionId) || seenAgy.has(sessionId)) return;
      seenAgy.add(sessionId);
      const bytes = measureCidDiskBytes(paths.conversationsDir, paths.brainDir, sessionId);
      agyCandidates.push({
        sessionId,
        rootSessionId,
        provider: "agy",
        wasLoaded: loadedSet.has(sessionId) || loadedSet.has(rootSessionId),
        hasDiskTranscript: hasLocalTranscriptFiles(paths.brainDir, sessionId),
        bytes,
        updatedAtMs,
      });
    };

    if (hasExplicitIds) {
      for (const rawId of explicitIds) {
        const sess = sessionByAnyId.get(rawId);
        const rootId = sess?.sessionId || rawId;
        const segments = expandTargetSegments(rootId, sess?.provider || "agy", threadStore);
        const anyBusy = busySet.has(rootId) || segments.some((seg) => busySet.has(seg.sessionId));
        if (anyBusy) {
          recordBusy(rootId, "conversation");
          continue;
        }
        const updatedAtMs = parseSessionTimestampMs(sess, 0);
        for (const seg of segments) {
          if (seg.provider === "agy" && !sess) {
            const diskBytes = measureCidDiskBytes(paths.conversationsDir, paths.brainDir, seg.sessionId);
            if (diskBytes === 0 && !safeLstat(path.join(paths.brainDir, seg.sessionId))) continue;
          }
          addCandidateTarget({
            sessionId: seg.sessionId,
            rootSessionId: seg.rootSessionId,
            provider: seg.provider,
            updatedAtMs,
          });
        }
      }
    } else {
      for (const sess of sessions || []) {
        const sid = sess?.sessionId ? String(sess.sessionId).trim() : "";
        if (!sid) continue;
        const updatedAtMs = parseSessionTimestampMs(sess, 0);
        if (updatedAtMs <= 0 || updatedAtMs > cleanCutoffMs) continue;

        const segments = expandTargetSegments(sid, sess.provider || "agy", threadStore);
        if (busySet.has(sid) || sess.busy || segments.some((seg) => busySet.has(seg.sessionId))) {
          recordBusy(sid, "conversation");
          continue;
        }

        const isArchived = Boolean(sess.archived || chatMetaStore?.get?.(sid)?.archived);
        if (protectUnarchived && !isArchived) {
          recordProtected(sid);
          continue;
        }

        for (const seg of segments) {
          addCandidateTarget({
            sessionId: seg.sessionId,
            rootSessionId: seg.rootSessionId,
            provider: seg.provider,
            updatedAtMs,
          });
        }
      }
    }
  }

  const agyScratchDedupe = new Map(scratchCandidates.map((c) => [c.sessionId, c.bytes]));
  let estimatedReclaimBytes = 0;
  for (const s of scratchCandidates) estimatedReclaimBytes += s.bytes || 0;
  for (const a of agyCandidates) {
    const overlapScratch = agyScratchDedupe.get(a.sessionId) || 0;
    estimatedReclaimBytes += Math.max(0, (a.bytes || 0) - overlapScratch);
  }

  return {
    dryRun: true,
    scratchCandidates,
    agyCandidates,
    opencodeCandidates,
    skippedBusy,
    skippedProtected,
    estimatedReclaimBytes,
  };
}

/**
 * Execute opt-in scratch pruning and sanctioned conversation cleanup.
 * Enforces mandatory StateStore ledger commit verification before deleting any conversation.
 */
export async function runStorageCleanup({
  geminiRoot,
  projectsDir,
  configDir,
  homeDir,
  config = {},
  stateStore,
  usageStore,
  registry,
  sessions = [],
  chatMetaStore,
  threadStore,
  busySessionIds,
  loadedSessionIds,
  agyBin,
  execFileFn,
  nowMs = Date.now(),
  options = {},
} = {}) {
  const preview = previewStorageCleanup({
    geminiRoot,
    projectsDir,
    configDir,
    homeDir,
    config,
    sessions,
    chatMetaStore,
    threadStore,
    busySessionIds,
    loadedSessionIds,
    nowMs,
    options,
  });
  if (options?.dryRun !== false) {
    return preview;
  }

  const paths = resolveStoragePaths({ geminiRoot, projectsDir, configDir, homeDir });
  const runExec = typeof execFileFn === "function" ? execFileFn : defaultExecFileFn;

  const removedScratch = [];
  const removedScratchBytesByCid = new Map();
  let freedScratchBytes = 0;
  const errors = [];

  for (const cand of preview.scratchCandidates) {
    try {
      const cid = cand.sessionId;
      if (!isSafeSessionId(cid)) continue;
      const cidDir = path.join(paths.brainDir, cid);
      const cidStat = safeLstat(cidDir);
      if (!cidStat || cidStat.isSymbolicLink() || !cidStat.isDirectory()) continue;

      const scratchPath = path.join(cidDir, "scratch");
      if (!isWithinDir(scratchPath, paths.brainDir)) continue;
      const scratchStat = safeLstat(scratchPath);
      if (!scratchStat || scratchStat.isSymbolicLink() || !scratchStat.isDirectory()) continue;

      fs.rmSync(scratchPath, { recursive: true, force: true });
      removedScratch.push({ sessionId: cid, bytes: cand.bytes });
      removedScratchBytesByCid.set(cid, cand.bytes || 0);
      freedScratchBytes += cand.bytes || 0;
    } catch (err) {
      errors.push({ scope: "scratch", sessionId: cand.sessionId, message: err?.message || String(err) });
    }
  }

  const skippedUncommitted = [];
  const verifiedAgy = [];
  let verifiedOpenCode = [];

  const totalConvTargets = preview.agyCandidates.length + preview.opencodeCandidates.length;
  if (totalConvTargets > 0) {
    if (!stateStore || typeof stateStore.hasCommittedTranscript !== "function") {
      for (const a of preview.agyCandidates) {
        skippedUncommitted.push({ sessionId: a.sessionId, reason: "missing_state_store" });
      }
      for (const o of preview.opencodeCandidates) {
        skippedUncommitted.push({ sessionId: o.sessionId, reason: "missing_state_store" });
      }
    } else {
      let refreshFailed = false;
      try {
        await usageStore?.refresh?.({ force: true });
      } catch (err) {
        refreshFailed = true;
        errors.push({ scope: "ledger_refresh", message: err?.message || String(err) });
      }

      for (const a of preview.agyCandidates) {
        const hasDiskLogs = hasLocalTranscriptFiles(paths.brainDir, a.sessionId);
        if (hasDiskLogs && !stateStore.hasCommittedTranscript(a.sessionId)) {
          skippedUncommitted.push({
            sessionId: a.sessionId,
            reason: refreshFailed ? "ledger_refresh_failed" : "uncommitted_transcript",
          });
          continue;
        }
        verifiedAgy.push(a);
      }
      verifiedOpenCode = [...preview.opencodeCandidates];
    }
  }

  // Close idle loaded sessions gracefully before deleting
  if (registry && typeof registry.closeSession === "function") {
    for (const c of [...verifiedAgy, ...verifiedOpenCode]) {
      if (!c.wasLoaded) continue;
      try {
        await registry.closeSession(c.sessionId, c.provider);
      } catch {
        // Ignore non-fatal close failures before CLI/ACP cleanup
      }
    }
  }

  const deletedAgy = [];
  let freedConvBytes = 0;
  if (verifiedAgy.length > 0) {
    const resolvedBin = agyBin || resolveAgyBinary(config?.agyBin, { homeDir: paths.homeDir });
    for (let i = 0; i < verifiedAgy.length; i += MAX_CLEAN_CHUNK) {
      const chunk = verifiedAgy.slice(i, i + MAX_CLEAN_CHUNK);
      const ids = chunk.map((c) => c.sessionId);
      try {
        await runExec(resolvedBin, ["conversations", "clean", "--yes", ...ids], { timeout: 60_000 });
        for (const c of chunk) {
          deletedAgy.push(c.sessionId);
          const alreadyFreedScratch = removedScratchBytesByCid.get(c.sessionId) || 0;
          freedConvBytes += Math.max(0, (c.bytes || 0) - alreadyFreedScratch);
        }
      } catch (err) {
        errors.push({
          scope: "agy_clean",
          sessionIds: ids,
          message: err?.message || String(err),
        });
      }
    }
  }

  const deletedOpencode = [];
  for (const c of verifiedOpenCode) {
    if (!registry || typeof registry.deleteSession !== "function") {
      errors.push({
        scope: "opencode_delete",
        sessionId: c.sessionId,
        message: "Provider registry unavailable for OpenCode deletion",
      });
      continue;
    }
    try {
      await registry.deleteSession(c.sessionId, "opencode");
      deletedOpencode.push(c.sessionId);
    } catch (err) {
      errors.push({
        scope: "opencode_delete",
        sessionId: c.sessionId,
        message: err?.message || String(err),
      });
    }
  }

  if (deletedAgy.length > 0 || deletedOpencode.length > 0) {
    try {
      await usageStore?.refresh?.({ force: true });
    } catch (err) {
      errors.push({ scope: "post_refresh", message: err?.message || String(err) });
    }
  }

  return {
    dryRun: false,
    removedScratch,
    freedScratchBytes,
    deletedAgy,
    deletedOpencode,
    skippedBusy: preview.skippedBusy,
    skippedProtected: preview.skippedProtected,
    skippedUncommitted,
    errors,
    totalFreedBytes: freedScratchBytes + freedConvBytes,
  };
}

/**
 * Run `agy conversations compact` (`--dry-run` or `--yes` with optional `--delete-backups`).
 */
export async function runConversationCompact({
  agyBin,
  config = {},
  homeDir,
  dryRun = true,
  deleteBackups = false,
  execFileFn,
} = {}) {
  const resolvedBin = agyBin || resolveAgyBinary(config?.agyBin, { homeDir });
  const args = ["conversations", "compact", dryRun ? "--dry-run" : "--yes"];
  if (!dryRun && deleteBackups) {
    args.push("--delete-backups");
  }
  const runExec = typeof execFileFn === "function" ? execFileFn : defaultExecFileFn;
  const out = await runExec(resolvedBin, args, { timeout: 120_000 });
  return {
    ok: true,
    dryRun: Boolean(dryRun),
    deleteBackups: Boolean(!dryRun && deleteBackups),
    bin: resolvedBin,
    args,
    stdout: String(out?.stdout || ""),
    stderr: String(out?.stderr || ""),
  };
}

/**
 * Archive idle unarchived sessions older than `autoArchiveDays` via `chatMetaStore`.
 */
export function applyAutoArchive({
  sessions = [],
  chatMetaStore,
  threadStore,
  busySessionIds,
  autoArchiveDays = 0,
  nowMs = Date.now(),
} = {}) {
  const days = Number(autoArchiveDays || 0);
  if (!Number.isFinite(days) || days <= 0 || !chatMetaStore || typeof chatMetaStore.update !== "function") {
    return { archivedSessionIds: [], count: 0 };
  }
  const cutoffMs = nowMs - days * DAY_MS;
  const { busySet } = buildStateSets({ sessions, threadStore, busySessionIds });

  const archivedSessionIds = [];
  for (const s of sessions || []) {
    const sid = s?.sessionId ? String(s.sessionId).trim() : "";
    if (!sid) continue;
    if (s.busy || busySet.has(sid)) continue;
    const isArchived = Boolean(s.archived || chatMetaStore.get?.(sid)?.archived);
    if (isArchived) continue;
    const segments = expandTargetSegments(sid, s.provider, threadStore);
    if (segments.some((seg) => busySet.has(seg.sessionId))) continue;
    const tsMs = parseSessionTimestampMs(s, 0);
    if (tsMs <= 0 || tsMs > cutoffMs) continue;

    chatMetaStore.update(sid, { archived: true });
    archivedSessionIds.push(sid);
  }

  return {
    archivedSessionIds,
    count: archivedSessionIds.length,
  };
}
