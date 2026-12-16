import fs from "node:fs";
import path from "node:path";
import {
  applySessionUpdate,
  createTurnTranscript,
  formatModelIdLabel,
  sliceTranscriptPage,
} from "./event_normalizer.js";
import { DEFAULT_PAGE_LIMIT, MAX_PAGE_LIMIT, isPresetModelId } from "./model_state.js";
import { computeStepCost } from "./pricing.js";
import { stripHandoffEnvelope } from "./handoff.js";
import { isWithinDir, uriToFsPath } from "./projects.js";
import { getBrainSessionDir } from "./workspace.js";

const INDEX_CACHE_MAX = 16;
const indexCache = new Map();

function parseIsoTimestampMs(raw) {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const ms = Date.parse(raw.trim());
  return Number.isFinite(ms) ? ms : null;
}

function extractGenericCompletedAtMs(content) {
  if (typeof content !== "string" || !content) return null;
  const head = content.slice(0, 320);
  const m = /^Completed At:\s*([^\r\n]+)$/m.exec(head);
  return m ? parseIsoTimestampMs(m[1]) : null;
}

function decodeToolArgs(rawArgs) {
  if (!rawArgs || typeof rawArgs !== "object") return {};
  const decoded = {};
  for (const [k, v] of Object.entries(rawArgs)) {
    if (typeof v !== "string") {
      decoded[k] = v;
      continue;
    }
    try {
      decoded[k] = JSON.parse(v);
    } catch {
      decoded[k] = v;
    }
  }
  return decoded;
}

const IMAGE_MEDIA_MIME_RE = /^image\/(?:png|jpeg|jpg|gif|webp|avif|bmp|svg\+xml|x-icon|vnd\.microsoft\.icon)$/i;
const IMAGE_MEDIA_EXT_RE = /\.(?:png|jpe?g|gif|webp|avif|bmp|svg|ico)$/i;
const MEDIA_MIME_BY_EXT = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".bmp": "image/bmp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

function inferMimeFromFilename(name) {
  const ext = path.extname(String(name || "").trim()).toLowerCase();
  return MEDIA_MIME_BY_EXT[ext] || "";
}

function resolveArtifactMediaPath(rawUri, brainDir) {
  const raw = String(rawUri || "").trim();
  if (!raw || raw.includes("\0")) return "";
  let fsPath = raw.startsWith("file://") ? uriToFsPath(raw) : raw;
  if (!fsPath || fsPath.includes("\0")) return "";
  if (/^\/[a-zA-Z]:[\\/]/.test(fsPath)) {
    fsPath = fsPath.slice(1);
  }
  const normSegs = fsPath.replace(/\\/g, "/").split("/");
  if (normSegs.includes("..")) return "";

  if (brainDir) {
    const cleanBrain = path.resolve(String(brainDir));
    const cleanTarget = path.resolve(fsPath);
    let matchRel = "";
    if (isWithinDir(cleanTarget, cleanBrain)) {
      matchRel = path.relative(cleanBrain, cleanTarget).replace(/\\/g, "/");
    } else {
      try {
        const realBrain = fs.realpathSync(cleanBrain);
        const realTarget = fs.realpathSync(cleanTarget);
        if (isWithinDir(realTarget, realBrain)) {
          matchRel = path.relative(realBrain, realTarget).replace(/\\/g, "/");
        }
      } catch {
        // Ignore missing path on disk
      }
    }
    if (
      matchRel &&
      matchRel !== "." &&
      matchRel !== ".system_generated" &&
      !matchRel.startsWith(".system_generated/") &&
      !matchRel.split("/").includes("..")
    ) {
      return `artifacts/${matchRel}`;
    }
  }

  const uploadedMatch = /(?:^|[/\\])\.user_uploaded[/\\]([^/\\\0]+)$/.exec(fsPath);
  if (uploadedMatch && uploadedMatch[1] && uploadedMatch[1] !== "." && uploadedMatch[1] !== "..") {
    return `artifacts/.user_uploaded/${uploadedMatch[1]}`;
  }
  return "";
}

function formatMediaDisplayName(baseName, mimeType, isImage, imageIdx) {
  const cleanBase = String(baseName || "").trim();
  const mime = String(mimeType || "").trim().toLowerCase();
  if (/^uploaded_media_\d+_\d+\.[a-z0-9]+$/i.test(cleanBase)) {
    if (isImage) return `Image ${imageIdx}`;
    if (mime === "application/pdf") return "PDF attachment";
    if (mime.startsWith("audio/")) return "Audio attachment";
    if (mime === "text/csv") return "CSV attachment";
    return cleanBase;
  }
  if (cleanBase) return cleanBase;
  return isImage ? `Image ${imageIdx}` : String(mimeType || "").trim() || "Attachment";
}

export function parseUserInput(rawContent, rawMedia = null, { brainDir = null } = {}) {
  const str = String(rawContent || "");
  const reqMatch = /<USER_REQUEST>\r?\n?([\s\S]*?)\r?\n?<\/USER_REQUEST>/.exec(str);
  let text = reqMatch
    ? reqMatch[1].trim()
    : str
        .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/g, "")
        .replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/g, "")
        .trim();

  const metaMatch = /<ADDITIONAL_METADATA>([\s\S]*?)<\/ADDITIONAL_METADATA>/.exec(str);
  const metaText = metaMatch ? metaMatch[1] : "";
  text = stripHandoffEnvelope(text);
  const chips = [];
  const seen = new Set();

  const addChip = (kind, label) => {
    const clean = String(label || "").trim();
    if (!clean) return;
    const key = `${kind}:${clean}`;
    if (!seen.has(key)) {
      seen.add(key);
      chips.push({ kind, label: clean });
    }
  };

  // Detect expanded slash commands from ADDITIONAL_METADATA (e.g. "/plan is a [Slash Command]:")
  const slashMetaRe = /^(\/[a-zA-Z0-9_-]+)\s+is a \[Slash Command\]:/gim;
  let sm;
  while ((sm = slashMetaRe.exec(metaText)) !== null) {
    const cmd = sm[1].toLowerCase();
    addChip("command", cmd);
    // Clean duplicated trailing slash marker left by Antigravity autocomplete
    if (text === cmd) {
      text = cmd;
    } else {
      const escaped = cmd.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      text = text.replace(new RegExp(`\\s*${escaped}$`), "").trim();
    }
  }

  // Fallback leading slash command on text if not in metadata
  const leadingSlash = /^(\/(?:plan|compact|swarm|goal|boost|schedule|browser|learn|teamwork|grill-me|subagent-check|swarm-check))\b/i.exec(
    text,
  );
  if (leadingSlash) {
    addChip("command", leadingSlash[1].toLowerCase());
  }

  // Parse explicit file/item mentions from ADDITIONAL_METADATA or inline @path
  const itemMetaRe = /`([^`\n]+)`\s+is\s+(?:a|an)\s+(?:File|Directory|Folder|Workflow|Skill|Rule)/gi;
  let im;
  while ((im = itemMetaRe.exec(metaText)) !== null) {
    addChip("mention", im[1]);
  }
  const inlineAtRe = /(?:^|\s)@([^\s,;:]+)/g;
  let am;
  while ((am = inlineAtRe.exec(text)) !== null) {
    if (am[1] !== "[ITEM]") {
      addChip("mention", `@${am[1]}`);
    }
  }

  const media = [];
  const attachments = [];
  const seenMediaKeys = new Set();
  let imageIdx = 0;

  const addMediaEntry = (rawEntry) => {
    if (!rawEntry || typeof rawEntry !== "object") return;
    const rawUri = String(rawEntry.uri || rawEntry.path || "").trim();
    const artifactPath = rawUri ? resolveArtifactMediaPath(rawUri, brainDir) : "";
    const dedupKey = artifactPath || rawUri;
    if (dedupKey) {
      if (seenMediaKeys.has(dedupKey)) return;
      seenMediaKeys.add(dedupKey);
    }
    const cleanForBase = (artifactPath || rawUri).split(/[?#]/)[0].replace(/\\/g, "/");
    const rawBase = cleanForBase ? path.basename(cleanForBase) : "";
    const rawMime = String(rawEntry.mime_type || rawEntry.mimeType || "").trim();
    const baseMime = rawMime.split(";")[0].trim() || inferMimeFromFilename(rawBase);
    const isImage = IMAGE_MEDIA_MIME_RE.test(baseMime) || (!baseMime && IMAGE_MEDIA_EXT_RE.test(rawBase));
    if (isImage) {
      imageIdx += 1;
      const mimeType = baseMime || "image/png";
      const name = formatMediaDisplayName(rawBase, mimeType, true, imageIdx);
      media.push({
        kind: "image",
        mimeType,
        name,
        ...(artifactPath ? { path: artifactPath } : {}),
      });
    } else {
      const label = formatMediaDisplayName(rawBase, rawMime || baseMime, false, imageIdx);
      if (label && !attachments.includes(label)) {
        attachments.push(label);
      }
    }
  };

  if (Array.isArray(rawMedia) && rawMedia.length) {
    for (const item of rawMedia) {
      addMediaEntry(item);
    }
  } else if (metaText) {
    const uploadHeaderRe =
      /The user has uploaded \d+ image\(s\):[ \t]*\r?\n((?:[ \t]*-[ \t]+[^\r\n]+(?:\r?\n|$))*)/i;
    const um = uploadHeaderRe.exec(metaText);
    if (um && um[1]) {
      for (const line of um[1].split(/\r?\n/)) {
        const lm = /^[ \t]*-[ \t]+(.+)$/.exec(line);
        if (!lm) break;
        const candidate = lm[1].trim();
        if (candidate) {
          addMediaEntry({ uri: candidate, mime_type: inferMimeFromFilename(candidate) });
        }
      }
    }
  }

  return { text, chips, media, attachments };
}

function inferToolStatus(genericContent) {
  const text = String(genericContent || "");
  if (
    text.includes("Encountered error in step execution:") ||
    text.includes("tool call denied")
  ) {
    return "failed";
  }
  const exitM = /Command exited with code (\d+)/.exec(text);
  if (exitM && Number(exitM[1]) !== 0) {
    return "failed";
  }
  return "completed";
}

function resolveTranscriptLogPath(sessionId, { geminiRoot } = {}) {
  const brainDir = getBrainSessionDir(sessionId, { geminiRoot });
  if (!brainDir) return { brainDir: null, logPath: null, st: null };
  const logsDir = path.join(brainDir, ".system_generated", "logs");
  const fullPath = path.join(logsDir, "transcript_full.jsonl");
  const compactPath = path.join(logsDir, "transcript.jsonl");
  for (const candidate of [fullPath, compactPath]) {
    try {
      const st = fs.statSync(candidate);
      if (st.isFile()) return { brainDir, logPath: candidate, st };
    } catch {
      // Try fallback
    }
  }
  return { brainDir, logPath: null, st: null };
}

function buildLineAndTurnIndex(logPath, st, cwd, title, brainDir = null) {
  const cacheKey = `${logPath}:${cwd}`;
  const sig = `${st.mtimeMs}:${st.size}`;
  const cached = indexCache.get(cacheKey);
  if (cached && cached.sig === sig) {
    indexCache.delete(cacheKey);
    indexCache.set(cacheKey, cached);
    return cached;
  }

  let buf;
  try {
    buf = fs.readFileSync(logPath);
  } catch {
    return null;
  }

  // O(n) single pass to record line byte slices & locate USER_INPUT turn boundaries
  const lines = []; // [startByte, endByte]
  const turnLines = [];
  const userNeedle = Buffer.from('"USER_INPUT"', "utf8");
  let pos = 0;
  while (pos < buf.length) {
    const nl = buf.indexOf(0x0a, pos);
    const end = nl === -1 ? buf.length : nl;
    if (end > pos) {
      // Trim trailing CR
      const cleanEnd = buf[end - 1] === 0x0d ? end - 1 : end;
      if (cleanEnd > pos) {
        const lineIdx = lines.length;
        lines.push([pos, cleanEnd]);
        // Fast prefilter in first 320 bytes before parsing type field
        const hit = buf.indexOf(userNeedle, pos);
        if (hit !== -1 && hit < Math.min(cleanEnd, pos + 320)) {
          try {
            const obj = JSON.parse(buf.toString("utf8", pos, cleanEnd));
            if (obj.type === "USER_INPUT") {
              turnLines.push(lineIdx);
            }
          } catch {
            // Ignore malformed line
          }
        }
      }
    }
    pos = nl === -1 ? buf.length : nl + 1;
  }

  if (lines.length && (!turnLines.length || turnLines[0] > 0)) {
    turnLines.unshift(0);
  }

  const entry = {
    sig,
    logPath,
    brainDir,
    cwd,
    title,
    buf,
    lines,
    turnLines,
    parsedTurns: new Map(), // turnIdx -> { messages, liveChecklist, usage }
  };

  if (indexCache.size >= INDEX_CACHE_MAX) {
    const oldest = indexCache.keys().next().value;
    indexCache.delete(oldest);
  }
  indexCache.set(cacheKey, entry);
  return entry;
}

function findNextPlannerPromptTokens(entry, afterAbsLineIdx) {
  const limit = Math.min(entry.lines.length, afterAbsLineIdx + 40);
  for (let li = afterAbsLineIdx + 1; li < limit; li++) {
    const [s, e] = entry.lines[li];
    let obj;
    try {
      obj = JSON.parse(entry.buf.toString("utf8", s, e));
    } catch {
      continue;
    }
    if (obj.type === "CHECKPOINT") break;
    if (
      obj.type === "PLANNER_RESPONSE" &&
      (obj.input_tokens !== undefined || obj.cache_read_tokens !== undefined)
    ) {
      return Number(obj.input_tokens || 0) + Number(obj.cache_read_tokens || 0);
    }
  }
  return null;
}

function appendCheckpointToTurnTranscript(
  transcript,
  entry,
  row,
  absLineIdx,
  { isManualCompactTurn, emittedManualCompact },
) {
  const oldTokens = Number(row.input_tokens || 0) + Number(row.cache_read_tokens || 0);
  const summaryTokens =
    Number(row.output_tokens || 0) ||
    Math.max(1, Math.round(String(row.content || "").length / 4));
  const nextMeasured = findNextPlannerPromptTokens(entry, absLineIdx);
  const newTokens = nextMeasured !== null ? nextMeasured : summaryTokens;
  const newTokensEstimated = nextMeasured === null;

  transcript.usage = {
    used: newTokens || summaryTokens,
    size: 1048576,
  };

  if (isManualCompactTurn && !emittedManualCompact) {
    transcript.messages.push({
      id: `msg-${transcript.messages.length + 1}`,
      role: "compaction",
      manual: true,
      oldTokens,
      newTokens,
      newTokensEstimated,
      summaryTokens,
      timestamp: row.created_at || null,
    });
    return true;
  }

  let asst = transcript.messages[transcript.messages.length - 1];
  if (!asst || asst.role !== "assistant") {
    asst = {
      id: `msg-${transcript.messages.length + 1}`,
      role: "assistant",
      modelLabel: transcript._pendingModelLabel || "Antigravity",
      blocks: [],
    };
    transcript.messages.push(asst);
  }
  asst.blocks.push({
    type: "compaction",
    manual: false,
    oldTokens,
    newTokens,
    newTokensEstimated,
    summaryTokens,
    timestamp: row.created_at || null,
  });
  return false;
}

function parseTurnFromEntry(entry, turnIdx) {
  const hit = entry.parsedTurns.get(turnIdx);
  if (hit) return hit;

  const startLineIdx = entry.turnLines[turnIdx];
  const endLineIdx =
    turnIdx + 1 < entry.turnLines.length ? entry.turnLines[turnIdx + 1] : entry.lines.length;

  const rows = [];
  for (let li = startLineIdx; li < endLineIdx; li++) {
    const [s, e] = entry.lines[li];
    try {
      rows.push({ absLineIdx: li, row: JSON.parse(entry.buf.toString("utf8", s, e)) });
    } catch {
      // Skip malformed line
    }
  }

  const transcript = createTurnTranscript({
    sessionId: "turn",
    cwd: entry.cwd,
    title: entry.title,
  });
  let toolCounter = 0;
  let hasExitPlanMode = false;
  let isManualCompactTurn = false;
  let emittedManualCompact = false;
  const turnModels = [];
  let sumInputTokens = 0;
  let sumCacheReadTokens = 0;
  let sumOutputTokens = 0;
  let lastStepContextTokens = 0;
  let tokenSteps = 0;
  let sumEstCostUsd = 0;
  let hasPricedCost = false;
  let turnHadToolCalls = false;

  let hasUserInput = false;
  let turnStartMs = null;
  let turnEndMs = null;
  for (const { row } of rows) {
    const rowTs = parseIsoTimestampMs(row?.created_at);
    if (row?.type === "USER_INPUT") {
      hasUserInput = true;
      if (turnStartMs === null && rowTs !== null) turnStartMs = rowTs;
      continue;
    }
    if (!hasUserInput && turnStartMs === null && rowTs !== null) {
      turnStartMs = rowTs;
    }
    if (rowTs !== null && (turnEndMs === null || rowTs > turnEndMs)) {
      turnEndMs = rowTs;
    }
    if (row?.type === "GENERIC") {
      const compMs = extractGenericCompletedAtMs(row.content);
      if (compMs !== null && (turnEndMs === null || compMs > turnEndMs)) {
        turnEndMs = compMs;
      }
    }
  }
  const turnDurationMs =
    turnStartMs !== null && turnEndMs !== null && turnEndMs > turnStartMs
      ? turnEndMs - turnStartMs
      : null;

  for (let i = 0; i < rows.length; i++) {
    const { row, absLineIdx } = rows[i];
    if (row.type === "USER_INPUT") {
      const parsedUser = parseUserInput(row.content, row.media, { brainDir: entry.brainDir });
      if (/^\s*\/compact\b/i.test(parsedUser.text || "")) {
        isManualCompactTurn = true;
      }
      if (
        parsedUser.text ||
        parsedUser.chips.length ||
        parsedUser.media.length ||
        parsedUser.attachments.length
      ) {
        transcript._pendingModelLabel = null;
        applySessionUpdate(
          transcript,
          {
            sessionUpdate: "user_message_chunk",
            forceNew: true,
            chips: parsedUser.chips,
            media: parsedUser.media,
            attachments: parsedUser.attachments,
            content: { type: "text", text: parsedUser.text },
          },
          { cwd: entry.cwd, isReplay: true },
        );
      }
      continue;
    }

    if (row.type === "PLANNER_RESPONSE") {
      if (row.model && typeof row.model === "string") {
        const trimmedModel = row.model.trim();
        transcript._lastModelId = trimmedModel;
        if (trimmedModel && turnModels[turnModels.length - 1] !== trimmedModel) {
          turnModels.push(trimmedModel);
        }
      }
      transcript._pendingModelLabel =
        formatModelIdLabel(row.model || "") || transcript._pendingModelLabel;
      if (
        row.input_tokens !== undefined ||
        row.cache_read_tokens !== undefined ||
        row.output_tokens !== undefined
      ) {
        const stepIn = Math.max(0, Number(row.input_tokens || 0));
        const stepCache = Math.max(0, Number(row.cache_read_tokens || 0));
        const stepOut = Math.max(0, Number(row.output_tokens || 0));
        const stepTotal = stepIn + stepCache + stepOut;
        transcript.usage = {
          used: stepTotal,
          size: 1048576,
        };
        sumInputTokens += stepIn;
        sumCacheReadTokens += stepCache;
        sumOutputTokens += stepOut;
        lastStepContextTokens = stepTotal;
        tokenSteps += 1;
        const stepTsMs = parseIsoTimestampMs(row.created_at) ?? turnEndMs ?? turnStartMs ?? Date.now();
        const costRes = computeStepCost(row.model || "", stepTsMs, stepIn, stepCache, stepOut);
        if (costRes.rate) {
          sumEstCostUsd += costRes.usd;
          hasPricedCost = true;
        }
      }

      if (row.thinking) {
        applySessionUpdate(
          transcript,
          { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: row.thinking } },
          { cwd: entry.cwd, isReplay: true },
        );
      }

      if (Array.isArray(row.tool_calls) && row.tool_calls.length) {
        turnHadToolCalls = true;
        const genericRows = [];
        let j = i + 1;
        while (j < rows.length && genericRows.length < row.tool_calls.length) {
          const nextRow = rows[j].row;
          if (nextRow.type === "GENERIC") {
            genericRows.push(nextRow);
            j++;
          } else if (nextRow.type === "SYSTEM_MESSAGE") {
            j++;
          } else {
            break;
          }
        }
        i = j - 1;

        for (let k = 0; k < row.tool_calls.length; k++) {
          const tc = row.tool_calls[k];
          if (tc.name === "exit_plan_mode") hasExitPlanMode = true;
          const gen = genericRows[k];
          const outStr = gen?.content || "";
          const decodedArgs = decodeToolArgs(tc.args || {});
          if (tc.name === "edit_file" && outStr) {
            const lineMatch = /starting at line (\d+)/.exec(outStr);
            if (lineMatch) {
              decodedArgs._startLine = Number(lineMatch[1]);
            }
          }
          const isLastTurn = turnIdx === entry.turnLines.length - 1;
          const hasLaterPlanner = rows
            .slice(i + 1)
            .some((r) => r.row?.type === "PLANNER_RESPONSE");
          const status = gen
            ? inferToolStatus(outStr)
            : tc.name === "ask_question" && isLastTurn && !hasLaterPlanner
              ? "pending"
              : "completed";
          toolCounter++;
          applySessionUpdate(
            transcript,
            {
              sessionUpdate: "tool_call",
              toolCallId: `t${turnIdx}-tc-${toolCounter}`,
              name: tc.name || "tool",
              args: decodedArgs,
              status,
              rawOutput: outStr ? { output: outStr } : {},
            },
            { cwd: entry.cwd, isReplay: true },
          );
        }
      }

      if (row.content) {
        applySessionUpdate(
          transcript,
          { sessionUpdate: "agent_message_chunk", content: { type: "text", text: row.content } },
          { cwd: entry.cwd, isReplay: true },
        );
      }
      continue;
    }

    if (row.type === "CHECKPOINT") {
      const wasManual = appendCheckpointToTurnTranscript(transcript, entry, row, absLineIdx, {
        isManualCompactTurn,
        emittedManualCompact,
      });
      if (wasManual) emittedManualCompact = true;
    }
  }

  const totalTokens = sumInputTokens + sumCacheReadTokens + sumOutputTokens;
  const promptTokens = sumInputTokens + sumCacheReadTokens;
  const turnMetrics =
    tokenSteps > 0 && totalTokens > 0
      ? {
          inputTokens: sumInputTokens,
          cacheReadTokens: sumCacheReadTokens,
          outputTokens: sumOutputTokens,
          totalTokens,
          contextTokens: lastStepContextTokens,
          steps: tokenSteps,
          ...(promptTokens > 0 ? { cacheHitPct: Math.round((sumCacheReadTokens / promptTokens) * 100) } : {}),
          ...(hasPricedCost ? { estCostUsd: Number(sumEstCostUsd.toFixed(6)) } : {}),
          hasToolCalls: turnHadToolCalls,
        }
      : null;

  // Assign globally unique stable message IDs across turns
  const messages = transcript.messages.map((m, idx) => ({
    ...m,
    id: `turn-${turnIdx}-m-${idx}`,
  }));
  if (turnDurationMs !== null || turnMetrics) {
    for (let mi = messages.length - 1; mi >= 0; mi--) {
      if (messages[mi].role === "assistant") {
        if (turnDurationMs !== null) messages[mi].durationMs = turnDurationMs;
        if (turnMetrics) messages[mi].turnMetrics = turnMetrics;
        break;
      }
    }
  }

  const parsed = {
    messages,
    liveChecklist: transcript.liveChecklist,
    usage: transcript.usage,
    lastModelId: transcript._lastModelId || null,
    turnModels,
    hasExitPlanMode,
  };
  entry.parsedTurns.set(turnIdx, parsed);
  return parsed;
}

function extractMultiModelPair(turnModels = []) {
  const uniq = [];
  for (const m of turnModels) {
    if (m && !isPresetModelId(m) && !uniq.includes(m)) {
      uniq.push(m);
    }
  }
  return uniq.length >= 2 ? { first: uniq[0], last: uniq[uniq.length - 1] } : null;
}

export function cloneTranscriptForLive(sourceTranscript) {
  if (!sourceTranscript) return null;
  const clone = createTurnTranscript({
    sessionId: sourceTranscript.sessionId,
    cwd: sourceTranscript.cwd,
    title: sourceTranscript.title,
  });
  clone.messages = sourceTranscript.messages.map((m) => ({
    ...m,
    attachments: m.attachments ? [...m.attachments] : undefined,
    ...(m.media?.length ? { media: m.media.map((x) => ({ ...x })) } : {}),
    chips: m.chips ? [...m.chips] : undefined,
    blocks: m.blocks ? [...m.blocks] : undefined,
  }));
  clone.liveChecklist = sourceTranscript.liveChecklist
    ? structuredClone(sourceTranscript.liveChecklist)
    : null;
  clone.availableCommands = [...(sourceTranscript.availableCommands || [])];
  clone.usage = sourceTranscript.usage ? { ...sourceTranscript.usage } : null;
  clone.configOptions = sourceTranscript.configOptions
    ? structuredClone(sourceTranscript.configOptions)
    : [];
  clone.models = sourceTranscript.models ? structuredClone(sourceTranscript.models) : null;
  clone.modes = sourceTranscript.modes ? structuredClone(sourceTranscript.modes) : null;
  clone.tier = sourceTranscript.tier || null;
  clone._diskCursor = sourceTranscript._diskCursor || null;
  return clone;
}

export function readTranscriptPageFromDisk(
  sessionId,
  { cwd = "", title = "Conversation", limit = DEFAULT_PAGE_LIMIT, before = null, geminiRoot } = {},
) {
  const { brainDir, logPath, st } = resolveTranscriptLogPath(sessionId, { geminiRoot });
  if (!logPath || !st) return null;
  const entry = buildLineAndTurnIndex(logPath, st, cwd, title, brainDir);
  if (!entry) return null;

  const turnCount = entry.turnLines.length;
  const endTurn =
    before !== null && before !== undefined && before !== "" && Number.isFinite(Number(before))
      ? Math.max(0, Math.min(turnCount, Math.floor(Number(before))))
      : turnCount;
  const msgLimit = Math.max(1, Math.min(MAX_PAGE_LIMIT, Math.floor(Number(limit) || DEFAULT_PAGE_LIMIT)));

  const turnBatches = [];
  let collectedCount = 0;
  let startTurn = endTurn;

  while (startTurn > 0 && (collectedCount < msgLimit || startTurn === endTurn)) {
    startTurn--;
    const parsedTurn = parseTurnFromEntry(entry, startTurn);
    turnBatches.unshift(parsedTurn);
    collectedCount += parsedTurn.messages.length;
  }

  const messages = [];
  let liveChecklist = null;
  let usage = null;
  let lastModelId = null;
  let lastPresetModelId = null;
  for (const tb of turnBatches) {
    messages.push(...tb.messages);
    if (tb.liveChecklist) liveChecklist = tb.liveChecklist;
    if (tb.usage) usage = tb.usage;
    if (tb.lastModelId) lastModelId = tb.lastModelId;
    for (const m of tb.turnModels || []) {
      if (isPresetModelId(m)) lastPresetModelId = m;
    }
  }

  let multiModelTurnPair = null;
  let multiModelTurnHasPlanExit = false;
  for (let i = turnBatches.length - 1; i >= 0; i--) {
    const tb = turnBatches[i];
    const pair = extractMultiModelPair(tb.turnModels);
    if (pair) {
      if (tb.hasExitPlanMode) {
        multiModelTurnPair = pair;
        multiModelTurnHasPlanExit = true;
        break;
      }
      if (!multiModelTurnPair) {
        multiModelTurnPair = pair;
        multiModelTurnHasPlanExit = false;
      }
    }
  }

  // Always check tail turns for current usage, model & checklist (skipping empty trailing turns like /compact),
  // and check up to the last 10 turns if multiModelTurnPair (or a plan-exit pair) is not yet found.
  let tailTurnModels = [];
  if (turnCount > 0) {
    const tailTurn = parseTurnFromEntry(entry, turnCount - 1);
    if (tailTurn.liveChecklist) liveChecklist = tailTurn.liveChecklist;
    if (tailTurn.usage) usage = tailTurn.usage;

    const scanFloor = Math.max(0, turnCount - 10);
    let foundTailModels = false;
    for (let ti = turnCount - 1; ti >= scanFloor; ti--) {
      const tb = ti === turnCount - 1 ? tailTurn : parseTurnFromEntry(entry, ti);
      if (!foundTailModels && tb.turnModels?.length) {
        foundTailModels = true;
        tailTurnModels = [...new Set(tb.turnModels.filter(Boolean))];
        if (tb.lastModelId) lastModelId = tb.lastModelId;
      }
      if (!lastPresetModelId && tb.turnModels?.length) {
        for (let k = tb.turnModels.length - 1; k >= 0; k--) {
          if (isPresetModelId(tb.turnModels[k])) {
            lastPresetModelId = tb.turnModels[k];
            break;
          }
        }
      }
      if (!multiModelTurnHasPlanExit) {
        const pair = extractMultiModelPair(tb.turnModels);
        if (pair) {
          if (tb.hasExitPlanMode) {
            multiModelTurnPair = pair;
            multiModelTurnHasPlanExit = true;
          } else if (!multiModelTurnPair) {
            multiModelTurnPair = pair;
            multiModelTurnHasPlanExit = false;
          }
        }
      }
    }
  }

  return {
    source: "disk",
    acpAttached: false,
    hasDiskHistory: true,
    sessionId,
    cwd,
    title,
    messages,
    totalMessages: messages.length,
    startIndex: startTurn,
    endIndex: endTurn,
    nextBefore: startTurn,
    remainingTurns: startTurn,
    totalTurns: turnCount,
    hasMore: startTurn > 0,
    liveChecklist,
    usage,
    lastModelId,
    modelHints: {
      lastModelId,
      tailTurnModels,
      multiModelTurnPair,
      multiModelTurnHasPlanExit,
      lastPresetModelId,
    },
  };
}

export function readTranscriptFromDisk(sessionId, { cwd = "", title = "Conversation", geminiRoot } = {}) {
  const { brainDir, logPath, st } = resolveTranscriptLogPath(sessionId, { geminiRoot });
  if (!logPath || !st) return null;
  const entry = buildLineAndTurnIndex(logPath, st, cwd, title, brainDir);
  if (!entry) return null;

  const transcript = createTurnTranscript({ sessionId, cwd, title });
  for (let t = 0; t < entry.turnLines.length; t++) {
    const tb = parseTurnFromEntry(entry, t);
    transcript.messages.push(...tb.messages);
    if (tb.liveChecklist) transcript.liveChecklist = tb.liveChecklist;
    if (tb.usage) transcript.usage = tb.usage;
  }
  void sliceTranscriptPage;
  return transcript;
}
