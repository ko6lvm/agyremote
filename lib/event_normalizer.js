import os from "node:os";
import path from "node:path";
import { contractHome } from "./config.js";
import { stripHandoffEnvelope } from "./handoff.js";
import { DEFAULT_PAGE_LIMIT, MAX_PAGE_LIMIT } from "./model_state.js";
import { isWithinDir, uriToFsPath } from "./projects.js";

const DIFF_MAX_DP_CELLS = 180_000;
const DIFF_MAX_MYERS_D = 800;
const DIFF_MAX_RECURSION_DEPTH = 32;
const MAX_DIFF_PREVIEW_LINES = 80;
const WRITE_PREVIEW_MAX_LINES = 80;
const MAX_OUTPUT_CHARS = 4096;
const DISK_SYNC_CLAIM_TTL_MS = 30_000;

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

function lcsOps(a, aStart, aEnd, b, bStart, bEnd) {
  const n = aEnd - aStart;
  const m = bEnd - bStart;
  const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      if (a[aStart + i] === b[bStart + j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }
  const ops = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[aStart + i] === b[bStart + j]) {
      ops.push({ kind: "ctx", text: a[aStart + i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ kind: "del", text: a[aStart + i] });
      i++;
    } else {
      ops.push({ kind: "add", text: b[bStart + j] });
      j++;
    }
  }
  while (i < n) ops.push({ kind: "del", text: a[aStart + i++] });
  while (j < m) ops.push({ kind: "add", text: b[bStart + j++] });
  return ops;
}

function patienceAnchors(a, aStart, aEnd, b, bStart, bEnd) {
  const aPos = new Map();
  for (let i = aStart; i < aEnd; i++) {
    const line = a[i];
    aPos.set(line, aPos.has(line) ? -1 : i);
  }
  const bPos = new Map();
  for (let j = bStart; j < bEnd; j++) {
    const line = b[j];
    const ai = aPos.get(line);
    if (ai === undefined || ai < 0) continue;
    bPos.set(line, bPos.has(line) ? -1 : j);
  }
  const pairs = [];
  for (let i = aStart; i < aEnd; i++) {
    const line = a[i];
    const ai = aPos.get(line);
    if (ai !== i) continue;
    const bi = bPos.get(line);
    if (bi !== undefined && bi >= 0) {
      pairs.push({ ai, bi });
    }
  }
  if (!pairs.length) return [];

  const tails = [];
  const tailIdx = [];
  const prev = new Int32Array(pairs.length).fill(-1);
  for (let p = 0; p < pairs.length; p++) {
    const bi = pairs[p].bi;
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (tails[mid] < bi) lo = mid + 1;
      else hi = mid;
    }
    tails[lo] = bi;
    tailIdx[lo] = p;
    if (lo > 0) prev[p] = tailIdx[lo - 1];
  }

  const out = [];
  let cur = tailIdx[tailIdx.length - 1];
  while (cur >= 0) {
    out.push(pairs[cur]);
    cur = prev[cur];
  }
  out.reverse();
  return out;
}

function myersOps(a, aStart, aEnd, b, bStart, bEnd, maxD = DIFF_MAX_MYERS_D) {
  const n = aEnd - aStart;
  const m = bEnd - bStart;
  const limit = Math.min(maxD, n + m);
  const offset = limit + 1;
  const v = new Int32Array(2 * offset + 2);
  const trace = [];

  for (let d = 0; d <= limit; d++) {
    trace.push(v.slice(offset - d - 1, offset + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x;
      if (k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1])) {
        x = v[offset + k + 1];
      } else {
        x = v[offset + k - 1] + 1;
      }
      let y = x - k;
      while (x < n && y < m && a[aStart + x] === b[bStart + y]) {
        x++;
        y++;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) {
        const rev = [];
        let cx = n;
        let cy = m;
        for (let step = d; step >= 1; step--) {
          const snap = trace[step];
          const base = step + 1;
          const ck = cx - cy;
          const prevK =
            ck === -step || (ck !== step && snap[base + ck - 1] < snap[base + ck + 1])
              ? ck + 1
              : ck - 1;
          const prevX = snap[base + prevK];
          const prevY = prevX - prevK;
          const midX = prevK === ck + 1 ? prevX : prevX + 1;
          const midY = prevK === ck + 1 ? prevY + 1 : prevY;
          while (cx > midX && cy > midY) {
            cx--;
            cy--;
            rev.push({ kind: "ctx", text: a[aStart + cx] });
          }
          if (prevK === ck + 1) {
            cy--;
            rev.push({ kind: "add", text: b[bStart + cy] });
          } else {
            cx--;
            rev.push({ kind: "del", text: a[aStart + cx] });
          }
        }
        while (cx > 0 && cy > 0) {
          cx--;
          cy--;
          rev.push({ kind: "ctx", text: a[aStart + cx] });
        }
        rev.reverse();
        return rev;
      }
    }
  }
  return null;
}

function diffLineRange(a, aStart, aEnd, b, bStart, bEnd, out, depth = 0) {
  let sa = aStart;
  let sb = bStart;
  while (sa < aEnd && sb < bEnd && a[sa] === b[sb]) {
    out.push({ kind: "ctx", text: a[sa] });
    sa++;
    sb++;
  }
  let ea = aEnd;
  let eb = bEnd;
  const suffixCtx = [];
  while (ea > sa && eb > sb && a[ea - 1] === b[eb - 1]) {
    ea--;
    eb--;
    suffixCtx.push(a[ea]);
  }

  const n = ea - sa;
  const m = eb - sb;
  if (n === 0 && m === 0) {
    // Only matching lines in this slice
  } else if (n === 0) {
    for (let j = sb; j < eb; j++) out.push({ kind: "add", text: b[j] });
  } else if (m === 0) {
    for (let i = sa; i < ea; i++) out.push({ kind: "del", text: a[i] });
  } else if (n * m <= DIFF_MAX_DP_CELLS) {
    out.push(...lcsOps(a, sa, ea, b, sb, eb));
  } else {
    const anchors = depth < DIFF_MAX_RECURSION_DEPTH ? patienceAnchors(a, sa, ea, b, sb, eb) : [];
    if (anchors.length > 0) {
      let curA = sa;
      let curB = sb;
      for (const anc of anchors) {
        if (anc.ai > curA || anc.bi > curB) {
          diffLineRange(a, curA, anc.ai, b, curB, anc.bi, out, depth + 1);
        }
        out.push({ kind: "ctx", text: a[anc.ai] });
        curA = anc.ai + 1;
        curB = anc.bi + 1;
      }
      if (ea > curA || eb > curB) {
        diffLineRange(a, curA, ea, b, curB, eb, out, depth + 1);
      }
    } else {
      const myers = myersOps(a, sa, ea, b, sb, eb);
      if (myers) {
        out.push(...myers);
      } else {
        for (let i = sa; i < ea; i++) out.push({ kind: "del", text: a[i] });
        for (let j = sb; j < eb; j++) out.push({ kind: "add", text: b[j] });
      }
    }
  }

  for (let s = suffixCtx.length - 1; s >= 0; s--) {
    out.push({ kind: "ctx", text: suffixCtx[s] });
  }
}

function truncateDiffLines(lines, maxLines = MAX_DIFF_PREVIEW_LINES) {
  if (!Number.isFinite(maxLines) || lines.length <= maxLines) return lines;
  const omitted = lines.length - maxLines;
  const trimmed = lines.slice(0, maxLines);
  trimmed.push({
    kind: "ctx",
    oldLn: "",
    newLn: "",
    sig: " ",
    text: `... (${omitted} more diff lines truncated — open in Changes)`,
  });
  return trimmed;
}

export function computeLineDiff(
  oldText,
  newText,
  { baseOldLine = 1, baseNewLine = 1, context = 3, maxLines = MAX_DIFF_PREVIEW_LINES } = {},
) {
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

  const ops = [];
  diffLineRange(midOld, 0, midOld.length, midNew, 0, midNew.length, ops, 0);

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

  return { lines: truncateDiffLines(lines, maxLines), addCount, delCount };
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

function extractEditPair(obj) {
  if (!obj || typeof obj !== "object") return { oldStr: null, newStr: null };
  const oldStr =
    typeof obj.Target === "string"
      ? obj.Target
      : typeof obj.target === "string"
        ? obj.target
        : typeof obj.oldString === "string"
          ? obj.oldString
          : typeof obj.old_string === "string"
            ? obj.old_string
            : typeof obj.oldText === "string"
              ? obj.oldText
              : null;
  const newStr =
    typeof obj.Replacement === "string"
      ? obj.Replacement
      : typeof obj.replacement === "string"
        ? obj.replacement
        : typeof obj.newString === "string"
          ? obj.newString
          : typeof obj.new_string === "string"
            ? obj.new_string
            : typeof obj.newText === "string"
              ? obj.newText
              : null;
  return { oldStr, newStr };
}

function buildEditDiffData(toolCall) {
  const args = toolCall.args || {};
  const contentList = Array.isArray(toolCall.content) ? toolCall.content : [];
  const diffItem = contentList.find((c) => c && c.type === "diff");
  const fullNewText = typeof diffItem?.newText === "string" ? diffItem.newText : null;
  const fullOldText = typeof diffItem?.oldText === "string" ? diffItem.oldText : null;

  const { oldStr: oldSnippet, newStr: newSnippet } = extractEditPair(args);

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

  // Multi-edit tool calls (edit_file with Edits: [{ Target, Replacement }, ...])
  const rawEdits = Array.isArray(args.Edits)
    ? args.Edits
    : Array.isArray(args.edits)
      ? args.edits
      : null;
  if (rawEdits && rawEdits.length > 0) {
    const pairs = rawEdits
      .map((item) => extractEditPair(item))
      .filter((p) => p.oldStr !== null && p.newStr !== null);
    if (pairs.length > 0) {
      const fallbackBase = Number(args._startLine) || 1;
      const allLines = [];
      let addCount = 0;
      let delCount = 0;
      let anchoredCount = 0;
      for (const { oldStr, newStr } of pairs) {
        let baseLine = fallbackBase;
        if (fullNewText && newStr) {
          const idx = fullNewText.indexOf(newStr);
          if (idx !== -1) {
            baseLine = fullNewText.slice(0, idx).split("\n").length;
            anchoredCount++;
          }
        }
        const res = computeLineDiff(oldStr, newStr, {
          baseOldLine: baseLine,
          baseNewLine: baseLine,
          maxLines: Infinity,
        });
        addCount += res.addCount;
        delCount += res.delCount;
        if (res.lines.length) allLines.push(...res.lines);
      }
      const lines = truncateDiffLines(allLines, MAX_DIFF_PREVIEW_LINES);
      const range =
        pairs.length > 1 && anchoredCount === 0
          ? `${pairs.length} edits`
          : findBlockLineRange(lines, fallbackBase);
      return { lines, addCount, delCount, range };
    }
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

  // Last-resort stat fallback when edit args were truncated (e.g. compact transcript without diff)
  const outText =
    typeof toolCall.rawOutput === "string"
      ? toolCall.rawOutput
      : typeof toolCall.rawOutput?.output === "string"
        ? toolCall.rawOutput.output
        : "";
  const statMatch = /\(\+(\d+)\/-(\d+)\s+lines?\)/i.exec(outText);
  if (statMatch) {
    return {
      lines: [],
      addCount: Number(statMatch[1]),
      delCount: Number(statMatch[2]),
      range: "",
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
    _unclaimedDiskTools: [],
    _pendingUserEchoText: null,
    _pendingUserEchoImageCount: 0,
    _pendingModelLabel: null,
  };
}

let liveMsgSeq = 0;

export function makeLiveMessageId() {
  liveMsgSeq = (liveMsgSeq + 1) % 10000;
  return `msg-${Date.now()}${String(liveMsgSeq).padStart(4, "0")}`;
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
    id: makeLiveMessageId(),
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

function mergeMediaLists(existing = [], incoming = []) {
  const out = Array.isArray(existing) ? existing.map((m) => ({ ...m })) : [];
  const seenPaths = new Set(out.map((m) => (m?.path ? String(m.path) : "")).filter(Boolean));
  for (const item of incoming) {
    if (!item || typeof item !== "object") continue;
    const p = item.path ? String(item.path) : "";
    if (p) {
      if (seenPaths.has(p)) continue;
      seenPaths.add(p);
    }
    out.push({ ...item });
  }
  return out;
}

function appendUserContentChunk(
  transcript,
  content,
  { forceNew = false, chips = [], media = [], attachments = [] } = {},
) {
  if (content?.type === "image" && Number(transcript._pendingUserEchoImageCount || 0) > 0) {
    transcript._pendingUserEchoImageCount -= 1;
    return;
  }

  const textPart = content?.type === "text" ? String(content.text || "") : "";
  const resourceLabel =
    content?.type === "resource"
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

  const extraMedia = Array.isArray(media)
    ? media.filter((m) => m && typeof m === "object").map((m) => ({ ...m }))
    : [];
  const extraAttachments = [];
  if (Array.isArray(attachments)) {
    for (const a of attachments) {
      const clean = String(a || "").trim();
      if (clean && !extraAttachments.includes(clean)) extraAttachments.push(clean);
    }
  }
  if (resourceLabel && !extraAttachments.includes(resourceLabel)) {
    extraAttachments.push(resourceLabel);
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
    if (content?.type === "image") {
      const existingLen = Array.isArray(last.media) ? last.media.length : 0;
      extraMedia.push({
        kind: "image",
        mimeType: String(content.mimeType || "image/png"),
        name: `Image ${existingLen + extraMedia.length + 1}`,
      });
    }
    if (extraMedia.length) {
      last.media = mergeMediaLists(last.media, extraMedia);
    }
    if (extraAttachments.length) {
      if (!Array.isArray(last.attachments)) last.attachments = [];
      for (const lbl of extraAttachments) {
        if (!last.attachments.includes(lbl)) {
          last.attachments.push(lbl);
        }
      }
    }
    if (chips.length) {
      last.chips = dedupeChips([...(last.chips || []), ...chips]);
    }
    return;
  }

  if (content?.type === "image") {
    extraMedia.push({
      kind: "image",
      mimeType: String(content.mimeType || "image/png"),
      name: `Image ${extraMedia.length + 1}`,
    });
  }
  const mergedMedia = mergeMediaLists([], extraMedia);
  const msg = {
    id: makeLiveMessageId(),
    role: "user",
    text: stripPartialOrFullHandoff(textPart),
    attachments: extraAttachments,
    ...(mergedMedia.length ? { media: mergedMedia } : {}),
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

function normalizeCommandForMatch(cmd) {
  return String(cmd || "").trim().replace(/\s+/g, " ");
}

function planBodyMatches(a, b) {
  const ta = String(a || "").trim();
  const tb = String(b || "").trim();
  if (!ta || !tb) return true;
  if (ta === tb) return true;
  if (ta.length >= 32 && tb.length >= 32) {
    return ta.startsWith(tb) || tb.startsWith(ta);
  }
  return false;
}

function extractDiskToolSlots(blocks) {
  const slots = [];
  if (!Array.isArray(blocks)) return slots;
  for (const blk of blocks) {
    if (!blk || typeof blk !== "object") continue;
    if (blk.type === "reads" || blk.type === "commands" || blk.type === "subagents") {
      const items = Array.isArray(blk.items) ? blk.items : [];
      for (const item of items) {
        if (!item || typeof item !== "object") continue;
        slots.push({ mode: blk.type, block: blk, item, claimed: false });
      }
    } else if (
      blk.type === "edit" ||
      blk.type === "plan_mode" ||
      blk.type === "question" ||
      blk.type === "checklist" ||
      blk.type === "tool"
    ) {
      slots.push({ mode: blk.type, block: blk, item: null, claimed: false });
    }
  }
  return slots;
}

function slotMatchesDescriptor(slot, mode, desc) {
  if (!slot || slot.mode !== mode) return false;
  if (mode === "checklist") return true;
  if (mode === "plan_mode") {
    return (
      slot.block?.action === desc.action &&
      planBodyMatches(slot.block?.body, desc.body)
    );
  }
  if (mode === "reads") {
    const pathMatch =
      Boolean(slot.item?.path && desc.path && slot.item.path === desc.path) ||
      Boolean(slot.item?.file && slot.item.file === desc.file);
    const rangeMatch = !slot.item?.range || !desc.range || slot.item.range === desc.range;
    return pathMatch && rangeMatch;
  }
  if (mode === "commands") {
    const a = normalizeCommandForMatch(slot.item?.command);
    const b = normalizeCommandForMatch(desc.command);
    return Boolean(a && a === b);
  }
  if (mode === "edit") {
    return (
      Boolean(slot.block?.path && desc.path && slot.block.path === desc.path) ||
      Boolean(slot.block?.file && slot.block.file === desc.file)
    );
  }
  if (mode === "subagents") {
    const a = String(slot.item?.role || "").trim();
    const b = String(desc.role || "").trim();
    return Boolean(a && a === b);
  }
  if (mode === "question") {
    return !slot.block?.prompt || !desc.prompt || slot.block.prompt === desc.prompt;
  }
  if (mode === "tool") {
    return (
      slot.block?.name === desc.name &&
      (!slot.block?.detail || !desc.detail || slot.block.detail === desc.detail)
    );
  }
  return false;
}

function slotMatchesLiveEntry(slot, entry) {
  if (!slot || !entry || slot.mode !== entry.mode) return false;
  const mode = entry.mode;
  const b = entry.block || {};
  const it = entry.item || {};
  if (mode === "checklist") return true;
  if (mode === "plan_mode") return slotMatchesDescriptor(slot, mode, { action: b.action, body: b.body });
  if (mode === "reads") return slotMatchesDescriptor(slot, mode, { path: it.path, file: it.file, range: it.range });
  if (mode === "commands") return slotMatchesDescriptor(slot, mode, { command: it.command });
  if (mode === "edit") return slotMatchesDescriptor(slot, mode, { path: b.path, file: b.file });
  if (mode === "subagents") return slotMatchesDescriptor(slot, mode, { role: it.role });
  if (mode === "question") return slotMatchesDescriptor(slot, mode, { prompt: b.prompt });
  if (mode === "tool") return slotMatchesDescriptor(slot, mode, { name: b.name, detail: b.detail });
  return false;
}

function slotMatchesIncomingTool(slot, mode, merged, cwd) {
  if (!slot || slot.mode !== mode) return false;
  const name = merged.name;
  if (mode === "checklist") return true;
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
    return slotMatchesDescriptor(slot, mode, {
      action,
      body: rawBody ? truncateOutput(rawBody, 16384) : "",
    });
  }
  if (mode === "reads") {
    const rawPath = extractToolPath(merged, "file");
    return slotMatchesDescriptor(slot, mode, {
      path: rawPath,
      file: normalizeDisplayPath(rawPath, cwd),
      range: formatReadRange(merged.args),
    });
  }
  if (mode === "commands") {
    return slotMatchesDescriptor(slot, mode, { command: extractCommandText(merged) });
  }
  if (mode === "edit") {
    const rawPath = extractToolPath(merged, "file");
    return slotMatchesDescriptor(slot, mode, {
      path: rawPath,
      file: normalizeDisplayPath(rawPath, cwd),
    });
  }
  if (mode === "subagents") {
    return slotMatchesDescriptor(slot, mode, {
      role: merged.args?.Role || merged.args?.name || merged.title || merged.name,
    });
  }
  if (mode === "question") {
    const qs = Array.isArray(merged.args?.questions) ? merged.args.questions : [];
    const firstQ = qs[0] || {};
    return slotMatchesDescriptor(slot, mode, {
      prompt: firstQ.question || firstQ.prompt || merged.title || "",
    });
  }
  if (mode === "tool") {
    const detailPath =
      merged.args?.Path || merged.args?.path || merged.args?.filePath || "";
    const detailText = detailPath
      ? normalizeDisplayPath(detailPath, cwd)
      : merged.args?.query || merged.args?.pattern || merged.title || "";
    return slotMatchesDescriptor(slot, mode, {
      name: merged.name,
      detail: String(detailText).slice(0, 140),
    });
  }
  return false;
}

function getDiskSlotTerminalStatus(mode, block, item) {
  const st = item ? item.status : block?.status;
  if (mode === "reads" || mode === "commands" || mode === "edit") {
    return st === "completed" || st === "failed" ? st : null;
  }
  if (mode === "subagents" || mode === "plan_mode" || mode === "tool") {
    if (st === "done") return "completed";
    if (st === "failed") return "failed";
    return null;
  }
  if (mode === "question") {
    if (st === "failed") return "failed";
    if (block?.resolved || st === "completed") return "completed";
    return null;
  }
  return null;
}

/** Rebind live ACP _toolIndex entries onto cloned disk-synced blocks and queue unclaimed disk tools for late ACP arrival. */
export function reconcileDiskSyncedBlocks(transcript, prevBlocks = [], nextBlocks = [], { nowMs = Date.now() } = {}) {
  if (!transcript || !transcript._toolIndex) return;
  const prevBlockSet = new Set(Array.isArray(prevBlocks) ? prevBlocks : []);
  const diskSlots = extractDiskToolSlots(nextBlocks);

  for (const [acpId, entry] of [...transcript._toolIndex.entries()]) {
    if (!entry || !prevBlockSet.has(entry.block)) continue;
    const matched = diskSlots.find((slot) => !slot.claimed && slotMatchesLiveEntry(slot, entry));
    if (matched) {
      matched.claimed = true;
      if (matched.item) matched.item.toolCallId = acpId;
      else matched.block.toolCallId = acpId;
      entry.block = matched.block;
      if (matched.item) entry.item = matched.item;
      else delete entry.item;
    } else {
      transcript._toolIndex.delete(acpId);
    }
  }

  transcript._unclaimedDiskTools = diskSlots
    .filter((slot) => !slot.claimed && slot.mode !== "checklist")
    .map((slot) => ({
      mode: slot.mode,
      block: slot.block,
      item: slot.item,
      syncedAt: nowMs,
    }));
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

  if (
    !entry &&
    !isReplay &&
    mode !== "checklist" &&
    Array.isArray(transcript._unclaimedDiskTools) &&
    transcript._unclaimedDiskTools.length
  ) {
    const nowMs = Date.now();
    transcript._unclaimedDiskTools = transcript._unclaimedDiskTools.filter(
      (c) => c && nowMs - c.syncedAt <= DISK_SYNC_CLAIM_TTL_MS,
    );
    const matchIdx = transcript._unclaimedDiskTools.findIndex((cand) =>
      slotMatchesIncomingTool(cand, mode, merged, cwd),
    );
    if (matchIdx !== -1) {
      const [cand] = transcript._unclaimedDiskTools.splice(matchIdx, 1);
      const diskTerm = getDiskSlotTerminalStatus(mode, cand.block, cand.item);
      if (diskTerm && merged.status !== "completed" && merged.status !== "failed") {
        merged.status = diskTerm;
      }
      entry = {
        mode,
        block: cand.block,
        ...(cand.item ? { item: cand.item } : {}),
        toolCall: merged,
      };
      transcript._toolIndex.set(toolCallId, entry);
    } else {
      transcript._unclaimedDiskTools = [];
    }
  }

  const withBlockMeta = (modeVal, editedVal, targetBlock) => {
    const blockIndex = targetBlock ? msg.blocks.indexOf(targetBlock) : -1;
    return {
      mode: modeVal,
      edited: editedVal,
      toolCall: merged,
      block: blockIndex >= 0 ? targetBlock : null,
      blockIndex,
      blockCount: msg.blocks.length,
      messageId: msg.id,
    };
  };

  if (mode === "reads") {
    const rawPath = extractToolPath(merged, "file");
    const itemData = {
      toolCallId,
      file: normalizeDisplayPath(rawPath, cwd),
      path: rawPath,
      range: formatReadRange(merged.args) || entry?.item?.range || "",
      status: merged.status === "completed" || merged.status === "failed" ? merged.status : "in_progress",
      duration: formatDurationMs(merged.updatedAt - merged.startedAt) || entry?.item?.duration || "",
    };
    if (entry?.item) {
      Object.assign(entry.item, itemData);
      entry.toolCall = merged;
      return withBlockMeta(mode, false, entry.block);
    }
    const lastBlock = msg.blocks[msg.blocks.length - 1];
    let block = lastBlock && lastBlock.type === "reads" ? lastBlock : null;
    if (!block) {
      block = { type: "reads", items: [], open: false };
      msg.blocks.push(block);
    }
    block.items.push(itemData);
    transcript._toolIndex.set(toolCallId, { mode, block, item: itemData, toolCall: merged });
    return withBlockMeta(mode, false, block);
  }

  if (mode === "commands") {
    const outRaw = merged.rawOutput?.output || extractTextFromContent(merged.content) || "";
    const parsedOut = parseCommandOutput(outRaw);
    const done = merged.status === "completed" || merged.status === "failed";
    const fallbackOut = typeof merged.rawOutput === "string" ? truncateOutput(merged.rawOutput) : "";
    const preservedDuration =
      !parsedOut.duration && entry?.item?.duration && entry.item.duration !== "running"
        ? entry.item.duration
        : "";
    const itemData = {
      toolCallId,
      command: extractCommandText(merged),
      exitCode:
        parsedOut.exitCode ??
        (entry?.item?.exitCode != null ? entry.item.exitCode : merged.status === "failed" ? 1 : done ? 0 : null),
      duration:
        parsedOut.duration ||
        preservedDuration ||
        (done ? formatDurationMs(merged.updatedAt - merged.startedAt) : "running"),
      output: parsedOut.output || fallbackOut || entry?.item?.output || "",
      status: merged.status,
    };
    if (entry?.item) {
      Object.assign(entry.item, itemData);
      entry.toolCall = merged;
      return withBlockMeta(mode, false, entry.block);
    }
    const lastBlock = msg.blocks[msg.blocks.length - 1];
    let block = lastBlock && lastBlock.type === "commands" ? lastBlock : null;
    if (!block) {
      block = { type: "commands", items: [], open: false };
      msg.blocks.push(block);
    }
    block.items.push(itemData);
    transcript._toolIndex.set(toolCallId, { mode, block, item: itemData, toolCall: merged });
    return withBlockMeta(mode, false, block);
  }

  if (mode === "edit") {
    const rawPath = extractToolPath(merged, "file");
    const diffData = buildEditDiffData(merged);
    const keepExistingDiff =
      diffData.lines.length === 0 && Array.isArray(entry?.block?.lines) && entry.block.lines.length > 0;
    const blockData = {
      type: "edit",
      toolCallId,
      file: normalizeDisplayPath(rawPath, cwd),
      path: rawPath,
      range: keepExistingDiff ? entry.block.range : diffData.range,
      addCount: keepExistingDiff ? entry.block.addCount : diffData.addCount,
      delCount: keepExistingDiff ? entry.block.delCount : diffData.delCount,
      lines: keepExistingDiff ? entry.block.lines : diffData.lines,
      status: merged.status,
      open: false,
    };
    let targetBlock;
    if (entry?.block) {
      Object.assign(entry.block, blockData);
      entry.toolCall = merged;
      targetBlock = entry.block;
    } else {
      msg.blocks.push(blockData);
      transcript._toolIndex.set(toolCallId, { mode, block: blockData, toolCall: merged });
      targetBlock = blockData;
    }
    return withBlockMeta(mode, true, targetBlock);
  }

  if (mode === "checklist") {
    const steps = Array.isArray(merged.args?.steps)
      ? merged.args.steps.map((s) => ({
          title: String(s.title || ""),
          status: String(s.status || "pending"),
        }))
      : [];
    let targetBlock = null;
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
        targetBlock = existingChecklist;
      } else {
        msg.blocks.push(blockData);
        transcript._toolIndex.set(toolCallId, { mode, block: blockData, toolCall: merged });
        targetBlock = blockData;
      }
    }
    return withBlockMeta(mode, false, targetBlock);
  }

  if (mode === "subagents") {
    const itemData = {
      toolCallId,
      role: merged.args?.Role || merged.args?.name || merged.title || merged.name,
      model: merged.args?.Model || merged.args?.model || "inherit",
      status: merged.status === "completed" ? "done" : merged.status === "failed" ? "failed" : "running",
      elapsed: formatDurationMs(merged.updatedAt - merged.startedAt) || entry?.item?.elapsed || "0ms",
    };
    if (entry?.item) {
      Object.assign(entry.item, itemData);
      entry.toolCall = merged;
      return withBlockMeta(mode, false, entry.block);
    }
    const lastBlock = msg.blocks[msg.blocks.length - 1];
    let block = lastBlock && lastBlock.type === "subagents" ? lastBlock : null;
    if (!block) {
      block = { type: "subagents", items: [], open: true };
      msg.blocks.push(block);
    }
    block.items.push(itemData);
    transcript._toolIndex.set(toolCallId, { mode, block, item: itemData, toolCall: merged });
    return withBlockMeta(mode, false, block);
  }

  if (mode === "question") {
    const qs = Array.isArray(merged.args?.questions) ? merged.args.questions : [];
    const firstQ = qs[0] || {};
    const existingBlock = entry?.block || null;
    const resolved =
      merged.status === "completed" || merged.status === "failed" || Boolean(existingBlock?.resolved);
    const rawOut =
      typeof merged.rawOutput === "string"
        ? merged.rawOutput
        : merged.rawOutput?.output || extractTextFromContent(merged.content) || "";
    const parsed = parseAskQuestionOutput(rawOut);
    const cleanSummary = truncateOutput(parsed.summary, 2048);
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
    let targetBlock;
    if (entry?.block) {
      Object.assign(entry.block, blockData);
      entry.toolCall = merged;
      targetBlock = entry.block;
    } else {
      msg.blocks.push(blockData);
      transcript._toolIndex.set(toolCallId, { mode, block: blockData, toolCall: merged });
      targetBlock = blockData;
    }
    return withBlockMeta(mode, false, targetBlock);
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
      duration:
        merged.status === "completed"
          ? formatDurationMs(merged.updatedAt - merged.startedAt) || entry?.block?.duration || ""
          : "",
      body: bodyText ? truncateOutput(bodyText, 16384) : "",
    };
    let targetBlock;
    if (entry?.block) {
      Object.assign(entry.block, blockData);
      entry.toolCall = merged;
      targetBlock = entry.block;
    } else {
      msg.blocks.push(blockData);
      transcript._toolIndex.set(toolCallId, { mode, block: blockData, toolCall: merged });
      targetBlock = blockData;
    }
    return withBlockMeta(mode, false, targetBlock);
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
        ? formatDurationMs(merged.updatedAt - merged.startedAt) || entry?.block?.stat || "done"
        : merged.status,
    status: merged.status === "completed" ? "done" : merged.status === "failed" ? "failed" : "pending",
    output: truncateOutput(rawOutStr) || entry?.block?.output || "",
  };
  let targetBlock;
  if (entry?.block) {
    Object.assign(entry.block, blockData);
    entry.toolCall = merged;
    targetBlock = entry.block;
  } else {
    msg.blocks.push(blockData);
    transcript._toolIndex.set(toolCallId, { mode, block: blockData, toolCall: merged });
    targetBlock = blockData;
  }
  return withBlockMeta(mode, false, targetBlock);
}

export function applySessionUpdate(transcript, update, { cwd, isReplay = false } = {}) {
  if (!update || typeof update !== "object") return { type: "noop" };
  const activeCwd = cwd || transcript.cwd || "";
  const kind = update.sessionUpdate;

  if (kind === "user_message_chunk") {
    transcript._unclaimedDiskTools = [];
    appendUserContentChunk(transcript, update.content, {
      forceNew: Boolean(update.forceNew),
      chips: update.chips || [],
      media: update.media || [],
      attachments: update.attachments || [],
    });
    return { type: "user_message" };
  }

  if (kind === "agent_thought_chunk") {
    const text = update.content?.type === "text" ? String(update.content.text || "") : "";
    if (!text) return { type: "noop" };
    const msg = ensureAssistantMessage(transcript);
    const last = msg.blocks[msg.blocks.length - 1];
    if (last && last.type === "thinking") {
      const prevLen = last.text.length;
      last.text += text;
      return {
        type: "thinking",
        delta: text,
        prevLen,
        blockIndex: msg.blocks.length - 1,
        blockCount: msg.blocks.length,
        isNewBlock: false,
        messageId: msg.id,
      };
    }
    if (!isReplay) transcript._unclaimedDiskTools = [];
    const newBlock = { type: "thinking", text };
    msg.blocks.push(newBlock);
    return {
      type: "thinking",
      delta: text,
      prevLen: 0,
      blockIndex: msg.blocks.length - 1,
      blockCount: msg.blocks.length,
      isNewBlock: true,
      block: newBlock,
      messageId: msg.id,
    };
  }

  if (kind === "agent_message_chunk") {
    const text = update.content?.type === "text" ? String(update.content.text || "") : "";
    if (!text) return { type: "noop" };
    const msg = ensureAssistantMessage(transcript);
    const last = msg.blocks[msg.blocks.length - 1];
    if (last && last.type === "prose") {
      const prevLen = last.markdown.length;
      last.markdown += text;
      return {
        type: "prose",
        delta: text,
        prevLen,
        blockIndex: msg.blocks.length - 1,
        blockCount: msg.blocks.length,
        isNewBlock: false,
        messageId: msg.id,
      };
    }
    if (!isReplay) transcript._unclaimedDiskTools = [];
    const newBlock = { type: "prose", markdown: text };
    msg.blocks.push(newBlock);
    return {
      type: "prose",
      delta: text,
      prevLen: 0,
      blockIndex: msg.blocks.length - 1,
      blockCount: msg.blocks.length,
      isNewBlock: true,
      block: newBlock,
      messageId: msg.id,
    };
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
