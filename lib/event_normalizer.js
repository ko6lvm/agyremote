import os from "node:os";
import path from "node:path";
import { contractHome } from "./config.js";
import { stripHandoffEnvelope } from "./handoff.js";
import { DEFAULT_PAGE_LIMIT, MAX_PAGE_LIMIT } from "./model_state.js";
import { isWithinDir, uriToFsPath } from "./projects.js";

const DIFF_MAX_DP_CELLS = 180_000;
const MAX_DIFF_PREVIEW_LINES = 80;
const WRITE_PREVIEW_MAX_LINES = 80;
const MAX_OUTPUT_CHARS = 4096;

export function truncateOutput(text, max = MAX_OUTPUT_CHARS) {
  const s = String(text || "");
  if (s.length <= max) return s;
  const omitted = s.length - max;
  return `${s.slice(0, max)}\n... [truncated ${omitted} chars]`;
}

export function normalizeDisplayPath(targetPath, cwd = "") {
  if (!targetPath || typeof targetPath !== "string") return "";
  const isWin = process.platform === "win32";
  const cleanTarget = path.resolve(targetPath);
  if (cwd) {
    const cleanCwd = path.resolve(cwd);
    if (isWithinDir(cleanTarget, cleanCwd)) {
      const rel = path.relative(cleanCwd, cleanTarget);
      return rel ? (isWin ? rel.replace(/\\/g, "/") : rel) : ".";
    }
  }
  const contracted = contractHome(cleanTarget, { homeDir: os.homedir() });
  if (contracted !== cleanTarget) return contracted;
  return targetPath;
}

export function formatDurationMs(ms) {
  if (!Number.isFinite(ms) || ms < 0) return "";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const mins = Math.floor(ms / 60_000);
  const secs = Math.round((ms % 60_000) / 1000);
  return `${mins}m ${secs}s`;
}

const EFFORT_DISPLAY = {
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra",
};

const MODEL_BASE_NAMES = {
  "gemini-4-neon": "Gemini 4 Neon",
  "gemini-4-carbon": "Gemini 4 Carbon",
  "gemini-4-argon": "Gemini 4 Argon",
  "gemini-4-hydrogen": "Gemini 4 Hydrogen",
  "gemini-pro-orchestrator-neon": "Orchestrator (Neon)",
  "gemini-pro-orchestrator": "Orchestrator (Carbon)",
  "gemini-pro-orchestrator-argon": "Orchestrator (Argon)",
  "gemini-flash-worker-agy": "Orchestrator Worker",
  "gemini-3.8-flash": "Gemini 3.8 Flash",
  "claude-opus-5-5": "Claude Opus 5.5",
  "claude-sonnet-5-5": "Claude Sonnet 5.5",
  "gpt-oss-120b-medium": "GPT-OSS 120B (Medium)",
};

export function formatModelIdLabel(rawModelId) {
  if (!rawModelId || typeof rawModelId !== "string") return "";
  const m = rawModelId.trim();
  if (MODEL_BASE_NAMES[m]) return MODEL_BASE_NAMES[m];
  const effMatch = /^(.*)-(low|medium|high|xhigh)$/.exec(m);
  if (effMatch && MODEL_BASE_NAMES[effMatch[1]]) {
    return `${MODEL_BASE_NAMES[effMatch[1]]} · ${EFFORT_DISPLAY[effMatch[2]]}`;
  }
  return m;
}

export function computeLineDiff(oldText, newText, { baseOldLine = 1, baseNewLine = 1, context = 3 } = {}) {
  const oldLines = oldText ? String(oldText).replace(/\r\n/g, "\n").split("\n") : [];
  const newLines = newText ? String(newText).replace(/\r\n/g, "\n").split("\n") : [];

  if (!oldLines.length && !newLines.length) {
    return { lines: [], addCount: 0, delCount: 0 };
  }

  // O(n) common prefix & suffix trimming before diff DP
  const minLen = Math.min(oldLines.length, newLines.length);
  let prefix = 0;
  while (prefix < minLen && oldLines[prefix] === newLines[prefix]) {
    prefix++;
  }
  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) {
    suffix++;
  }

  if (prefix === oldLines.length && prefix === newLines.length) {
    return { lines: [], addCount: 0, delCount: 0 };
  }

  const ctxBefore = Math.min(prefix, context);
  const ctxAfter = Math.min(suffix, context);
  const oldStartIdx = prefix - ctxBefore;
  const newStartIdx = prefix - ctxBefore;
  const oldEndIdx = oldLines.length - suffix + ctxAfter;
  const newEndIdx = newLines.length - suffix + ctxAfter;

  const midOld = oldLines.slice(oldStartIdx, oldEndIdx);
  const midNew = newLines.slice(newStartIdx, newEndIdx);
  const effOldBase = baseOldLine + oldStartIdx;
  const effNewBase = baseNewLine + newStartIdx;

  let ops;
  if (midOld.length * midNew.length > DIFF_MAX_DP_CELLS) {
    ops = [
      ...midOld.map((text) => ({ kind: "del", text })),
      ...midNew.map((text) => ({ kind: "add", text })),
    ];
  } else {
    const n = midOld.length;
    const m = midNew.length;
    const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        if (midOld[i] === midNew[j]) {
          dp[i][j] = dp[i + 1][j + 1] + 1;
        } else {
          dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
        }
      }
    }
    ops = [];
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (midOld[i] === midNew[j]) {
        ops.push({ kind: "ctx", text: midOld[i] });
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        ops.push({ kind: "del", text: midOld[i] });
        i++;
      } else {
        ops.push({ kind: "add", text: midNew[j] });
        j++;
      }
    }
    while (i < n) ops.push({ kind: "del", text: midOld[i++] });
    while (j < m) ops.push({ kind: "add", text: midNew[j++] });
  }

  let oldLn = effOldBase;
  let newLn = effNewBase;
  let addCount = 0;
  let delCount = 0;
  const numbered = ops.map((op) => {
    if (op.kind === "ctx") {
      const row = { kind: "ctx", oldLn, newLn, sig: " ", text: op.text };
      oldLn++;
      newLn++;
      return row;
    }
    if (op.kind === "del") {
      delCount++;
      const row = { kind: "del", oldLn, newLn: "", sig: "-", text: op.text };
      oldLn++;
      return row;
    }
    addCount++;
    const row = { kind: "add", oldLn: "", newLn, sig: "+", text: op.text };
    newLn++;
    return row;
  });

  const changedIndices = [];
  numbered.forEach((r, idx) => {
    if (r.kind !== "ctx") changedIndices.push(idx);
  });

  if (!changedIndices.length) {
    return { lines: numbered.slice(0, 12), addCount: 0, delCount: 0 };
  }

  const keep = new Uint8Array(numbered.length);
  for (const idx of changedIndices) {
    const lo = Math.max(0, idx - context);
    const hi = Math.min(numbered.length - 1, idx + context);
    for (let k = lo; k <= hi; k++) keep[k] = 1;
  }

  const lines = [];
  let inHunk = false;
  const flushHunkHeader = (slice) => {
    const firstOld = slice.find((r) => r.oldLn !== "")?.oldLn || effOldBase;
    const firstNew = slice.find((r) => r.newLn !== "")?.newLn || effNewBase;
    const oldCnt = slice.filter((r) => r.kind !== "add").length;
    const newCnt = slice.filter((r) => r.kind !== "del").length;
    lines.push({
      kind: "hunk",
      oldLn: "",
      newLn: "",
      sig: "@@",
      text: ` -${firstOld},${oldCnt} +${firstNew},${newCnt} @@`,
    });
    lines.push(...slice);
  };

  let curSlice = [];
  for (let k = 0; k < numbered.length; k++) {
    if (keep[k]) {
      if (!inHunk) {
        inHunk = true;
        curSlice = [];
      }
      curSlice.push(numbered[k]);
    } else if (inHunk) {
      flushHunkHeader(curSlice);
      inHunk = false;
      curSlice = [];
    }
  }
  if (inHunk && curSlice.length) {
    flushHunkHeader(curSlice);
  }

  if (lines.length > MAX_DIFF_PREVIEW_LINES) {
    const omitted = lines.length - MAX_DIFF_PREVIEW_LINES;
    const trimmed = lines.slice(0, MAX_DIFF_PREVIEW_LINES);
    trimmed.push({
      kind: "ctx",
      oldLn: "",
      newLn: "",
      sig: " ",
      text: `... (${omitted} more diff lines truncated — open in Changes)`,
    });
    return { lines: trimmed, addCount, delCount };
  }

  return { lines, addCount, delCount };
}

export function parseCommandOutput(rawText) {
  const text = String(rawText || "");
  let exitCode = null;
  const exitMatch = /Command exited with code (\d+)/.exec(text);
  if (exitMatch) {
    exitCode = Number(exitMatch[1]);
  }

  let duration = "";
  const createdMatch = /Created At:\s*([^\r\n]+)/.exec(text);
  const completedMatch = /Completed At:\s*([^\r\n]+)/.exec(text);
  if (createdMatch && completedMatch) {
    const t0 = Date.parse(createdMatch[1].trim());
    const t1 = Date.parse(completedMatch[1].trim());
    if (Number.isFinite(t0) && Number.isFinite(t1) && t1 >= t0) {
      duration = formatDurationMs(t1 - t0);
    }
  }

  let body = text;
  const marker = "\nCommand output:\n";
  const markerCrLf = "\r\nCommand output:\r\n";
  if (text.includes(markerCrLf)) {
    body = text.slice(text.indexOf(markerCrLf) + markerCrLf.length);
  } else if (text.includes(marker)) {
    body = text.slice(text.indexOf(marker) + marker.length);
  }

  return {
    exitCode,
    duration,
    output: truncateOutput(body.replace(/\r\n/g, "\n").trimEnd()),
  };
}

function findBlockLineRange(lines, startLine = 1) {
  let minNew = Infinity;
  let maxNew = 0;
  for (const l of lines) {
    if (typeof l.newLn === "number") {
      if (l.newLn < minNew) minNew = l.newLn;
      if (l.newLn > maxNew) maxNew = l.newLn;
    }
  }
  if (maxNew > 0 && Number.isFinite(minNew)) {
    return minNew === maxNew ? `L${minNew}` : `L${minNew}–L${maxNew}`;
  }
  return startLine ? `L${startLine}` : "";
}

function buildEditDiffData(toolCall) {
  const args = toolCall.args || {};
  const contentList = Array.isArray(toolCall.content) ? toolCall.content : [];
  const diffItem = contentList.find((c) => c && c.type === "diff");
  const fullNewText = typeof diffItem?.newText === "string" ? diffItem.newText : null;
  const fullOldText = typeof diffItem?.oldText === "string" ? diffItem.oldText : null;

  const oldSnippet =
    typeof args.Target === "string"
      ? args.Target
      : typeof args.oldString === "string"
        ? args.oldString
        : typeof args.old_string === "string"
          ? args.old_string
          : null;
  const newSnippet =
    typeof args.Replacement === "string"
      ? args.Replacement
      : typeof args.newString === "string"
        ? args.newString
        : typeof args.new_string === "string"
          ? args.new_string
          : null;

  // Prefer targeted snippet first so edits don't diff entire huge files needlessly
  if (oldSnippet !== null && newSnippet !== null) {
    let baseLine = Number(args._startLine) || 1;
    if (fullNewText && newSnippet) {
      const idx = fullNewText.indexOf(newSnippet);
      if (idx !== -1) {
        baseLine = fullNewText.slice(0, idx).split("\n").length;
      }
    }
    const res = computeLineDiff(oldSnippet, newSnippet, {
      baseOldLine: baseLine,
      baseNewLine: baseLine,
    });
    return { ...res, range: findBlockLineRange(res.lines, baseLine) };
  }

  if (fullOldText != null && fullNewText != null) {
    const res = computeLineDiff(fullOldText, fullNewText);
    return { ...res, range: findBlockLineRange(res.lines) };
  }

  const written =
    typeof fullNewText === "string"
      ? fullNewText
      : typeof args.Content === "string"
        ? args.Content
        : typeof args.content === "string"
          ? args.content
          : "";
  if (written) {
    const rawLines = written.replace(/\r\n/g, "\n").split("\n");
    const capped = rawLines.slice(0, WRITE_PREVIEW_MAX_LINES);
    const lines = [
      { kind: "hunk", oldLn: "", newLn: "", sig: "@@", text: ` -0,0 +1,${rawLines.length} @@ new file` },
      ...capped.map((t, idx) => ({ kind: "add", oldLn: "", newLn: idx + 1, sig: "+", text: t })),
    ];
    if (rawLines.length > WRITE_PREVIEW_MAX_LINES) {
      lines.push({
        kind: "ctx",
        oldLn: "",
        newLn: "",
        sig: " ",
        text: `... (${rawLines.length - WRITE_PREVIEW_MAX_LINES} more lines truncated — open in Files or Changes)`,
      });
    }
    return {
      lines,
      addCount: rawLines.length,
      delCount: 0,
      range: rawLines.length > 1 ? `L1–L${rawLines.length}` : "L1",
    };
  }

  return { lines: [], addCount: 0, delCount: 0, range: "" };
}

function extractTextFromContent(content) {
  if (!content) return "";
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((item) => {
        if (item?.type === "content" && item.content?.type === "text") return item.content.text || "";
        if (item?.type === "text") return item.text || "";
        return "";
      })
      .filter(Boolean)
      .join("\n");
  }
  if (content.type === "text") return content.text || "";
  if (content.type === "content" && content.content?.type === "text") return content.content.text || "";
  return "";
}

function extractToolPath(toolCall, fallback = "file") {
  const args = toolCall?.args || {};
  const contentList = Array.isArray(toolCall?.content) ? toolCall.content : [];
  const diffItem = contentList.find((c) => c && c.type === "diff");
  return (
    args.Path ||
    args.path ||
    args.filePath ||
    diffItem?.path ||
    toolCall?.locations?.[0]?.path ||
    toolCall?.title ||
    fallback
  );
}

function extractCommandText(toolCall) {
  const args = toolCall.args || {};
  return args.CommandLine || args.command || args.cmd || toolCall.title || "command";
}

function formatReadRange(args) {
  if (!args) return "";
  if (args.StartLine != null || args.EndLine != null) {
    const s = args.StartLine ?? 1;
    const e = args.EndLine ?? "";
    return e ? `L${s}–L${e}` : `L${s}+`;
  }
  if (args.offset != null || args.limit != null) {
    const s = Number(args.offset) > 0 ? Number(args.offset) : 1;
    const lim = Number(args.limit);
    if (Number.isFinite(lim) && lim > 0) {
      return `L${s}–L${s + lim - 1}`;
    }
    return `L${s}+`;
  }
  return "";
}

function resolveCurrentModelLabel(transcript) {
  const opts = transcript.configOptions || [];
  const modelOpt = opts.find((o) => o.category === "model" || o.id === "model");
  const thoughtOpt = opts.find(
    (o) => o.category === "thought_level" || o.id === "thought_level" || o.id === "effort",
  );
  const fallbackName = transcript.provider === "opencode" ? "OpenCode" : "Antigravity";
  const modelName =
    modelOpt?.options?.find((x) => x.value === modelOpt.currentValue)?.name ||
    modelOpt?.currentValue ||
    fallbackName;
  const rawThoughtVal = String(thoughtOpt?.currentValue || "").trim();
  const thoughtName =
    rawThoughtVal && rawThoughtVal.toLowerCase() !== "default"
      ? thoughtOpt?.options?.find((x) => x.value === thoughtOpt.currentValue)?.name || rawThoughtVal
      : "";
  return thoughtName ? `${modelName} · ${thoughtName}` : modelName;
}

export function createTurnTranscript({ sessionId, cwd, title = "Conversation", provider = "agy" } = {}) {
  return {
    sessionId,
    cwd,
    title,
    provider,
    messages: [],
    liveChecklist: null,
    availableCommands: [],
    usage: null,
    configOptions: [],
    models: null,
    modes: null,
    tier: null,
    _toolIndex: new Map(),
    _pendingUserEchoText: null,
    _pendingModelLabel: null,
  };
}

function ensureAssistantMessage(transcript) {
  const last = transcript.messages[transcript.messages.length - 1];
  if (last && last.role === "assistant") {
    if (transcript._pendingModelLabel && !last.modelLabel) {
      last.modelLabel = transcript._pendingModelLabel;
    }
    return last;
  }
  const msg = {
    id: `msg-${transcript.messages.length + 1}`,
    role: "assistant",
    modelLabel: transcript._pendingModelLabel || resolveCurrentModelLabel(transcript),
    blocks: [],
  };
  transcript.messages.push(msg);
  return msg;
}

function stripPartialOrFullHandoff(rawText) {
  const cleaned = stripHandoffEnvelope(rawText);
  const idx = cleaned.indexOf("<agyremote_handoff");
  if (idx !== -1 && !cleaned.includes("</agyremote_handoff>", idx)) {
    return cleaned.slice(0, idx).trim();
  }
  return cleaned;
}

function appendUserContentChunk(transcript, content, { forceNew = false, chips = [] } = {}) {
  const textPart = content?.type === "text" ? String(content.text || "") : "";
  const attachLabel =
    content?.type === "image"
      ? `image (${content.mimeType || "image"})`
      : content?.type === "resource"
        ? normalizeDisplayPath(uriToFsPath(content.resource?.uri || ""), transcript.cwd)
        : null;

  if (transcript._pendingUserEchoText !== null && textPart) {
    const strippedPending = stripHandoffEnvelope(transcript._pendingUserEchoText);
    if (
      transcript._pendingUserEchoText.startsWith(textPart) ||
      textPart === transcript._pendingUserEchoText
    ) {
      transcript._pendingUserEchoText =
        textPart.length >= transcript._pendingUserEchoText.length
          ? null
          : transcript._pendingUserEchoText.slice(textPart.length);
      return;
    }
    if (
      strippedPending &&
      (strippedPending.startsWith(textPart) || rawEchoMatches(strippedPending, textPart))
    ) {
      transcript._pendingUserEchoText =
        textPart.length >= strippedPending.length ? null : strippedPending.slice(textPart.length);
      return;
    }
    transcript._pendingUserEchoText = null;
  }

  const last = transcript.messages[transcript.messages.length - 1];
  if (!forceNew && last && last.role === "user") {
    if (textPart) {
      const nextRaw = `${last._rawUserText ?? last.text}${textPart}`;
      Object.defineProperty(last, "_rawUserText", {
        value: nextRaw,
        writable: true,
        configurable: true,
        enumerable: false,
      });
      last.text = stripPartialOrFullHandoff(nextRaw);
    }
    if (attachLabel && !last.attachments.includes(attachLabel)) {
      last.attachments.push(attachLabel);
    }
    if (chips.length) {
      last.chips = dedupeChips([...(last.chips || []), ...chips]);
    }
    return;
  }

  const msg = {
    id: `msg-${transcript.messages.length + 1}`,
    role: "user",
    text: stripPartialOrFullHandoff(textPart),
    attachments: attachLabel ? [attachLabel] : [],
    chips: dedupeChips(chips),
  };
  if (textPart.includes("<agyremote_handoff")) {
    Object.defineProperty(msg, "_rawUserText", {
      value: textPart,
      writable: true,
      configurable: true,
      enumerable: false,
    });
  }
  transcript.messages.push(msg);
}

function rawEchoMatches(strippedPending, textPart) {
  return textPart === strippedPending;
}

function dedupeChips(chips) {
  if (!Array.isArray(chips) || !chips.length) return [];
  const seen = new Set();
  const out = [];
  for (const c of chips) {
    if (!c || !c.label) continue;
    const key = `${c.kind || "mention"}:${c.label}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push({ kind: c.kind || "mention", label: String(c.label) });
    }
  }
  return out;
}

export function parseAskQuestionOutput(rawText) {
  const norm = String(rawText || "").replace(/\r\n/g, "\n").trim();
  if (!norm) return { answers: [], summary: "" };

  const lines = norm.split("\n");
  const kept = [];
  for (const line of lines) {
    if (/^(?:Created At|Completed At):\s+/i.test(line.trim())) continue;
    kept.push(line);
  }
  const cleanBody = kept.join("\n").trim();
  if (!cleanBody) return { answers: [], summary: "" };

  const answers = [];
  let curIdx = -1;
  let foundStructured = false;
  for (const line of cleanBody.split("\n")) {
    const m = /^A(\d+):\s*(.*)$/.exec(line);
    if (m) {
      foundStructured = true;
      curIdx = Math.max(0, Number(m[1]) - 1);
      answers[curIdx] = m[2].trim();
    } else if (curIdx >= 0) {
      answers[curIdx] = answers[curIdx] ? `${answers[curIdx]}\n${line}` : line;
    }
  }

  if (foundStructured) {
    const normalized = answers.map((a) => String(a || "").trim());
    const summary = normalized
      .map((a, idx) => (normalized.length > 1 ? `Q${idx + 1}: ${a || "Skipped"}` : a))
      .filter(Boolean)
      .join(" · ");
    return { answers: normalized, summary };
  }
  return { answers: [cleanBody], summary: cleanBody };
}

function normalizeQuestionItem(rawQ, existing = {}) {
  return {
    id: rawQ.id || existing.id || Math.random().toString(36).slice(2, 9),
    prompt: rawQ.question || rawQ.prompt || "",
    multiSelect: Boolean(rawQ.is_multi_select ?? rawQ.multiSelect ?? existing.multiSelect),
    options: Array.isArray(rawQ.options)
      ? rawQ.options.map((o) =>
          typeof o === "string" ? o : String(o?.label || o?.title || o?.value || ""),
        )
      : [],
    selected: 0,
    customAnswer: "",
    resolved: Boolean(existing.resolved),
    answerText: existing.answerText || "",
  };
}

function upsertToolCall(transcript, update, { cwd, isReplay = false }) {
  const toolCallId = update.toolCallId || `tc-${transcript._toolIndex.size + 1}`;
  let entry = transcript._toolIndex.get(toolCallId);

  const prevArgs =
    entry?.toolCall?.args && typeof entry.toolCall.args === "object" ? entry.toolCall.args : {};
  const nextArgs =
    update.args && typeof update.args === "object" && Object.keys(update.args).length
      ? update.args
      : update.rawInput && typeof update.rawInput === "object" && Object.keys(update.rawInput).length
        ? update.rawInput
        : null;
  const mergedArgs = nextArgs ? { ...prevArgs, ...nextArgs } : prevArgs;
  const merged = {
    toolCallId,
    name: update.name || entry?.toolCall?.name || update.kind || "tool",
    kind: update.kind || entry?.toolCall?.kind || "other",
    title: update.title || entry?.toolCall?.title || "",
    status: update.status || entry?.toolCall?.status || "in_progress",
    args: mergedArgs,
    locations:
      Array.isArray(update.locations) && update.locations.length
        ? update.locations
        : entry?.toolCall?.locations || [],
    content: update.content || entry?.toolCall?.content || null,
    rawOutput: update.rawOutput !== undefined ? update.rawOutput : entry?.toolCall?.rawOutput,
    startedAt: entry?.toolCall?.startedAt || Date.now(),
    updatedAt: Date.now(),
  };

  const name = merged.name;
  const kind = merged.kind;
  const msg = ensureAssistantMessage(transcript);

  let mode = entry?.mode;
  if (!mode) {
    if (name === "read_file" || name === "read" || kind === "read") mode = "reads";
    else if (name === "run_command" || name === "bash" || kind === "execute") mode = "commands";
    else if (
      name === "edit_file" ||
      name === "write_file" ||
      name === "edit" ||
      name === "write" ||
      kind === "edit"
    ) {
      mode = "edit";
    } else if (name === "update_steps") mode = "checklist";
    else if (name === "invoke_subagent" || name === "swarm") mode = "subagents";
    else if (name === "ask_question") mode = "question";
    else if (
      name === "exit_plan_mode" ||
      name === "enter_plan_mode" ||
      /^(?:exit|enter)[\s_-]+plan[\s_-]+mode$/i.test(merged.title || "")
    ) {
      mode = "plan_mode";
    } else mode = "tool";
  }

  if (mode === "reads") {
    const rawPath = extractToolPath(merged, "file");
    const itemData = {
      toolCallId,
      file: normalizeDisplayPath(rawPath, cwd),
      path: rawPath,
      range: formatReadRange(merged.args),
      status: merged.status === "completed" || merged.status === "failed" ? merged.status : "in_progress",
      duration: formatDurationMs(merged.updatedAt - merged.startedAt),
    };
    if (entry?.item) {
      Object.assign(entry.item, itemData);
      entry.toolCall = merged;
      return { mode, edited: false, toolCall: merged };
    }
    const lastBlock = msg.blocks[msg.blocks.length - 1];
    let block = lastBlock && lastBlock.type === "reads" ? lastBlock : null;
    if (!block) {
      block = { type: "reads", items: [], open: false };
      msg.blocks.push(block);
    }
    block.items.push(itemData);
    transcript._toolIndex.set(toolCallId, { mode, block, item: itemData, toolCall: merged });
    return { mode, edited: false, toolCall: merged };
  }

  if (mode === "commands") {
    const outRaw = merged.rawOutput?.output || extractTextFromContent(merged.content) || "";
    const parsedOut = parseCommandOutput(outRaw);
    const done = merged.status === "completed" || merged.status === "failed";
    const fallbackOut = typeof merged.rawOutput === "string" ? truncateOutput(merged.rawOutput) : "";
    const itemData = {
      toolCallId,
      command: extractCommandText(merged),
      exitCode: parsedOut.exitCode ?? (merged.status === "failed" ? 1 : done ? 0 : null),
      duration: parsedOut.duration || (done ? formatDurationMs(merged.updatedAt - merged.startedAt) : "running"),
      output: parsedOut.output || fallbackOut,
      status: merged.status,
    };
    if (entry?.item) {
      Object.assign(entry.item, itemData);
      entry.toolCall = merged;
      return { mode, edited: false, toolCall: merged };
    }
    const lastBlock = msg.blocks[msg.blocks.length - 1];
    let block = lastBlock && lastBlock.type === "commands" ? lastBlock : null;
    if (!block) {
      block = { type: "commands", items: [], open: false };
      msg.blocks.push(block);
    }
    block.items.push(itemData);
    transcript._toolIndex.set(toolCallId, { mode, block, item: itemData, toolCall: merged });
    return { mode, edited: false, toolCall: merged };
  }

  if (mode === "edit") {
    const rawPath = extractToolPath(merged, "file");
    const diffData = buildEditDiffData(merged);
    const blockData = {
      type: "edit",
      toolCallId,
      file: normalizeDisplayPath(rawPath, cwd),
      path: rawPath,
      range: diffData.range,
      addCount: diffData.addCount,
      delCount: diffData.delCount,
      lines: diffData.lines,
      status: merged.status,
      open: false,
    };
    if (entry?.block) {
      Object.assign(entry.block, blockData);
      entry.toolCall = merged;
    } else {
      msg.blocks.push(blockData);
      transcript._toolIndex.set(toolCallId, { mode, block: blockData, toolCall: merged });
    }
    return { mode, edited: true, toolCall: merged };
  }

  if (mode === "checklist") {
    const steps = Array.isArray(merged.args?.steps)
      ? merged.args.steps.map((s) => ({
          title: String(s.title || ""),
          status: String(s.status || "pending"),
        }))
      : [];
    if (steps.length) {
      const hasInProg = steps.some((s) => s.status === "in_progress");
      transcript.liveChecklist = {
        title: "Current Turn Plan",
        expanded: hasInProg || steps.some((s) => s.status === "pending"),
        steps,
      };
      // Coalesce repeated update_steps within the same assistant turn into one checklist block
      const existingChecklist =
        entry?.block || msg.blocks.findLast?.((b) => b.type === "checklist") ||
        [...msg.blocks].reverse().find((b) => b.type === "checklist");
      const blockData = {
        type: "checklist",
        toolCallId,
        title: "Turn Plan",
        expanded: !isReplay && hasInProg,
        steps,
      };
      if (existingChecklist) {
        Object.assign(existingChecklist, blockData);
        transcript._toolIndex.set(toolCallId, { mode, block: existingChecklist, toolCall: merged });
      } else {
        msg.blocks.push(blockData);
        transcript._toolIndex.set(toolCallId, { mode, block: blockData, toolCall: merged });
      }
    }
    return { mode, edited: false, toolCall: merged };
  }

  if (mode === "subagents") {
    const itemData = {
      toolCallId,
      role: merged.args?.Role || merged.args?.name || merged.title || merged.name,
      model: merged.args?.Model || merged.args?.model || "inherit",
      status: merged.status === "completed" ? "done" : merged.status === "failed" ? "failed" : "running",
      elapsed: formatDurationMs(merged.updatedAt - merged.startedAt) || "0ms",
    };
    if (entry?.item) {
      Object.assign(entry.item, itemData);
      entry.toolCall = merged;
      return { mode, edited: false, toolCall: merged };
    }
    const lastBlock = msg.blocks[msg.blocks.length - 1];
    let block = lastBlock && lastBlock.type === "subagents" ? lastBlock : null;
    if (!block) {
      block = { type: "subagents", items: [], open: true };
      msg.blocks.push(block);
    }
    block.items.push(itemData);
    transcript._toolIndex.set(toolCallId, { mode, block, item: itemData, toolCall: merged });
    return { mode, edited: false, toolCall: merged };
  }

  if (mode === "question") {
    const qs = Array.isArray(merged.args?.questions) ? merged.args.questions : [];
    const firstQ = qs[0] || {};
    const resolved = merged.status === "completed" || merged.status === "failed";
    const rawOut =
      typeof merged.rawOutput === "string"
        ? merged.rawOutput
        : merged.rawOutput?.output || extractTextFromContent(merged.content) || "";
    const parsed = parseAskQuestionOutput(rawOut);
    const cleanSummary = truncateOutput(parsed.summary, 2048);
    const existingBlock = entry?.block || null;
    const effectiveAnswers = parsed.answers.length
      ? parsed.answers
      : Array.isArray(existingBlock?.answers)
        ? existingBlock.answers
        : [];
    const effectiveSummary = cleanSummary || existingBlock?.answerText || "";
    const blockData = {
      type: "question",
      toolCallId,
      questions: qs.map((q, idx) =>
        normalizeQuestionItem(q, {
          resolved,
          answerText:
            effectiveAnswers[idx] ??
            existingBlock?.questions?.[idx]?.answerText ??
            (qs.length === 1 ? effectiveSummary : ""),
        }),
      ),
      prompt: firstQ.question || firstQ.prompt || merged.title || "Agent question",
      options: Array.isArray(firstQ.options)
        ? firstQ.options.map((o) =>
            typeof o === "string" ? o : String(o?.label || o?.title || o?.value || ""),
          )
        : [],
      status: merged.status,
      resolved,
      answerText: effectiveSummary,
      answers: effectiveAnswers,
    };
    if (entry?.block) {
      Object.assign(entry.block, blockData);
      entry.toolCall = merged;
    } else {
      msg.blocks.push(blockData);
      transcript._toolIndex.set(toolCallId, { mode, block: blockData, toolCall: merged });
    }
    return { mode, edited: false, toolCall: merged };
  }

  if (mode === "plan_mode") {
    const isEnter = `${name} ${merged.title || ""}`.toLowerCase().includes("enter");
    const action = isEnter ? "enter" : "exit";
    const rawBody =
      action === "exit"
        ? typeof merged.args?.plan === "string"
          ? merged.args.plan
          : ""
        : typeof merged.args?.reason === "string"
          ? merged.args.reason
          : "";
    const bodyText = rawBody || entry?.block?.body || "";
    const blockData = {
      type: "plan_mode",
      toolCallId,
      action,
      status: merged.status === "completed" ? "done" : merged.status === "failed" ? "failed" : "pending",
      duration: merged.status === "completed" ? formatDurationMs(merged.updatedAt - merged.startedAt) || "" : "",
      body: bodyText ? truncateOutput(bodyText, 16384) : "",
    };
    if (entry?.block) {
      Object.assign(entry.block, blockData);
      entry.toolCall = merged;
    } else {
      msg.blocks.push(blockData);
      transcript._toolIndex.set(toolCallId, { mode, block: blockData, toolCall: merged });
    }
    return { mode, edited: false, toolCall: merged };
  }

  // Fallback generic tool block
  const detailPath =
    merged.args?.Path || merged.args?.path || merged.args?.filePath || "";
  const detailText = detailPath
    ? normalizeDisplayPath(detailPath, cwd)
    : merged.args?.query || merged.args?.pattern || merged.title || "";
  const rawOutStr =
    merged.rawOutput?.output ||
    extractTextFromContent(merged.content) ||
    (merged.rawOutput && typeof merged.rawOutput === "object" && Object.keys(merged.rawOutput).length
      ? JSON.stringify(merged.rawOutput, null, 2)
      : "");
  const blockData = {
    type: "tool",
    toolCallId,
    name: merged.name,
    detail: String(detailText).slice(0, 140),
    stat:
      merged.status === "completed"
        ? formatDurationMs(merged.updatedAt - merged.startedAt) || "done"
        : merged.status,
    status: merged.status === "completed" ? "done" : merged.status === "failed" ? "failed" : "pending",
    output: truncateOutput(rawOutStr),
  };
  if (entry?.block) {
    Object.assign(entry.block, blockData);
    entry.toolCall = merged;
  } else {
    msg.blocks.push(blockData);
    transcript._toolIndex.set(toolCallId, { mode, block: blockData, toolCall: merged });
  }
  return { mode, edited: false, toolCall: merged };
}

export function applySessionUpdate(transcript, update, { cwd, isReplay = false } = {}) {
  if (!update || typeof update !== "object") return { type: "noop" };
  const activeCwd = cwd || transcript.cwd || "";
  const kind = update.sessionUpdate;

  if (kind === "user_message_chunk") {
    appendUserContentChunk(transcript, update.content, {
      forceNew: Boolean(update.forceNew),
      chips: update.chips || [],
    });
    return { type: "user_message" };
  }

  if (kind === "agent_thought_chunk") {
    const text = update.content?.type === "text" ? String(update.content.text || "") : "";
    if (!text) return { type: "noop" };
    const msg = ensureAssistantMessage(transcript);
    const last = msg.blocks[msg.blocks.length - 1];
    if (last && last.type === "thinking") {
      last.text += text;
    } else {
      msg.blocks.push({ type: "thinking", text });
    }
    return { type: "thinking" };
  }

  if (kind === "agent_message_chunk") {
    const text = update.content?.type === "text" ? String(update.content.text || "") : "";
    if (!text) return { type: "noop" };
    const msg = ensureAssistantMessage(transcript);
    const last = msg.blocks[msg.blocks.length - 1];
    if (last && last.type === "prose") {
      last.markdown += text;
    } else {
      msg.blocks.push({ type: "prose", markdown: text });
    }
    return { type: "prose" };
  }

  if (kind === "tool_call" || kind === "tool_call_update") {
    const res = upsertToolCall(transcript, update, { cwd: activeCwd, isReplay });
    return { type: "tool", ...res };
  }

  if (kind === "available_commands_update") {
    const rawCmds = Array.isArray(update.availableCommands) ? update.availableCommands : [];
    transcript.availableCommands = rawCmds.map((c) => {
      const n = String(c.name || "").trim();
      return {
        name: n.startsWith("/") ? n : `/${n}`,
        desc: String(c.description || ""),
      };
    });
    return { type: "commands_list" };
  }

  if (kind === "usage_update") {
    transcript.usage = {
      used: Number(update.used || 0),
      size: Number(update.size || 0),
      ...(update.cost && typeof update.cost === "object"
        ? {
            cost: {
              amount: Number(update.cost.amount || 0),
              currency: String(update.cost.currency || "USD"),
            },
          }
        : {}),
    };
    return { type: "usage" };
  }

  if (kind === "session_info_update") {
    if (typeof update.title === "string" && update.title.trim()) {
      transcript.title = update.title.trim();
    }
    return { type: "session_info" };
  }

  if (kind === "current_mode_update" && update.currentModeId) {
    if (transcript.modes) {
      transcript.modes.currentModeId = update.currentModeId;
    }
    const modeOpt = transcript.configOptions?.find((o) => o.category === "mode" || o.id === "mode");
    if (modeOpt) modeOpt.currentValue = update.currentModeId;
    return { type: "config" };
  }

  if (kind === "config_option_update" && Array.isArray(update.configOptions)) {
    transcript.configOptions = update.configOptions;
    return { type: "config" };
  }

  return { type: "unknown", kind };
}

export function sliceTranscriptPage(transcript, { limit = DEFAULT_PAGE_LIMIT, before = null } = {}) {
  const msgs = transcript?.messages || [];
  const totalMessages = msgs.length;
  const endIndex =
    before !== null && before !== undefined && before !== "" && Number.isFinite(Number(before))
      ? Math.max(0, Math.min(totalMessages, Math.floor(Number(before))))
      : totalMessages;
  const lim = Math.max(1, Math.min(MAX_PAGE_LIMIT, Math.floor(Number(limit) || DEFAULT_PAGE_LIMIT)));
  const startIndex = Math.max(0, endIndex - lim);
  return {
    messages: msgs.slice(startIndex, endIndex),
    totalMessages,
    startIndex,
    endIndex,
    hasMore: startIndex > 0,
  };
}

export function serializeTranscript(transcript, { limit = DEFAULT_PAGE_LIMIT, before = null } = {}) {
  const page = sliceTranscriptPage(transcript, { limit, before });
  return {
    sessionId: transcript.sessionId,
    provider: transcript.provider || "agy",
    cwd: transcript.cwd,
    title: transcript.title,
    configOptions: transcript.configOptions,
    models: transcript.models,
    modes: transcript.modes,
    tier: transcript.tier,
    availableCommands: transcript.availableCommands,
    usage: transcript.usage,
    liveChecklist: transcript.liveChecklist,
    ...page,
  };
}
