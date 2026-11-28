import fs from "node:fs";
import path from "node:path";
import {
  applySessionUpdate,
  createTurnTranscript,
  formatModelIdLabel,
  sliceTranscriptPage,
} from "./event_normalizer.js";
import { DEFAULT_PAGE_LIMIT, MAX_PAGE_LIMIT, isPresetModelId } from "./model_state.js";
import { getBrainSessionDir } from "./workspace.js";

const INDEX_CACHE_MAX = 16;
const indexCache = new Map();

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

export function parseUserInput(rawContent) {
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

  return { text, chips };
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

function buildLineAndTurnIndex(logPath, st, cwd, title) {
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
      rows.push(JSON.parse(entry.buf.toString("utf8", s, e)));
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
  const turnModels = [];

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (row.type === "USER_INPUT") {
      const parsedUser = parseUserInput(row.content);
      if (parsedUser.text || parsedUser.chips.length) {
        transcript._pendingModelLabel = null;
        applySessionUpdate(
          transcript,
          {
            sessionUpdate: "user_message_chunk",
            forceNew: true,
            chips: parsedUser.chips,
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
      if (row.input_tokens) {
        transcript.usage = {
          used: Number(row.input_tokens || 0) + Number(row.output_tokens || 0),
          size: 1048576,
        };
      }

      if (row.thinking) {
        applySessionUpdate(
          transcript,
          { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: row.thinking } },
          { cwd: entry.cwd, isReplay: true },
        );
      }

      if (Array.isArray(row.tool_calls) && row.tool_calls.length) {
        const genericRows = [];
        let j = i + 1;
        while (j < rows.length && genericRows.length < row.tool_calls.length) {
          if (rows[j].type === "GENERIC") {
            genericRows.push(rows[j]);
            j++;
          } else if (rows[j].type === "SYSTEM_MESSAGE") {
            j++;
          } else {
            break;
          }
        }
        i = j - 1;

        for (let k = 0; k < row.tool_calls.length; k++) {
          const tc = row.tool_calls[k];
          const gen = genericRows[k];
          const outStr = gen?.content || "";
          const decodedArgs = decodeToolArgs(tc.args || {});
          if (tc.name === "edit_file" && outStr) {
            const lineMatch = /starting at line (\d+)/.exec(outStr);
            if (lineMatch) {
              decodedArgs._startLine = Number(lineMatch[1]);
            }
          }
          const status = gen ? inferToolStatus(outStr) : "completed";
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

    if (row.type === "CHECKPOINT" && row.input_tokens) {
      transcript.usage = {
        used: Number(row.input_tokens || 0),
        size: 1048576,
      };
    }
  }

  // Assign globally unique stable message IDs across turns
  const messages = transcript.messages.map((m, idx) => ({
    ...m,
    id: `turn-${turnIdx}-m-${idx}`,
  }));

  const parsed = {
    messages,
    liveChecklist: transcript.liveChecklist,
    usage: transcript.usage,
    lastModelId: transcript._lastModelId || null,
    turnModels,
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
  const { logPath, st } = resolveTranscriptLogPath(sessionId, { geminiRoot });
  if (!logPath || !st) return null;
  const entry = buildLineAndTurnIndex(logPath, st, cwd, title);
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
  for (const tb of turnBatches) {
    messages.push(...tb.messages);
    if (tb.liveChecklist) liveChecklist = tb.liveChecklist;
    if (tb.usage) usage = tb.usage;
    if (tb.lastModelId) lastModelId = tb.lastModelId;
  }

  let multiModelTurnPair = null;
  for (let i = turnBatches.length - 1; i >= 0; i--) {
    const pair = extractMultiModelPair(turnBatches[i].turnModels);
    if (pair) {
      multiModelTurnPair = pair;
      break;
    }
  }

  // Always check tail turn for current usage, model & checklist if loading an older page,
  // and check up to the last 5 turns if multiModelTurnPair is not yet found.
  let tailTurnModels = [];
  if (turnCount > 0) {
    const tailTurn = parseTurnFromEntry(entry, turnCount - 1);
    if (tailTurn.liveChecklist) liveChecklist = tailTurn.liveChecklist;
    if (tailTurn.usage) usage = tailTurn.usage;
    if (tailTurn.lastModelId) lastModelId = tailTurn.lastModelId;
    tailTurnModels = [...new Set((tailTurn.turnModels || []).filter(Boolean))];
    if (!multiModelTurnPair) {
      multiModelTurnPair = extractMultiModelPair(tailTurn.turnModels);
    }
    if (!multiModelTurnPair) {
      const scanFloor = Math.max(0, turnCount - 5);
      for (let ti = Math.min(startTurn - 1, turnCount - 2); ti >= scanFloor; ti--) {
        const pair = extractMultiModelPair(parseTurnFromEntry(entry, ti).turnModels);
        if (pair) {
          multiModelTurnPair = pair;
          break;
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
    },
  };
}

export function readTranscriptFromDisk(sessionId, { cwd = "", title = "Conversation", geminiRoot } = {}) {
  const { logPath, st } = resolveTranscriptLogPath(sessionId, { geminiRoot });
  if (!logPath || !st) return null;
  const entry = buildLineAndTurnIndex(logPath, st, cwd, title);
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
