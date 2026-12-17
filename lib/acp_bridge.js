import { spawn } from "node:child_process";
import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import readline from "node:readline";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  applySessionUpdate,
  createTurnTranscript,
  formatModelIdLabel,
  makeLiveMessageId,
  reconcileDiskSyncedBlocks,
  serializeTranscript,
  sliceTranscriptPage,
} from "./event_normalizer.js";
import {
  DEFAULT_PAGE_LIMIT,
  ChatModelStore,
  clampEffortForModel,
  computeEffectiveAcpTarget,
  getDefaultEffortForModel,
  isPresetModelId,
  normalizeModelState,
  parseAgyModelsOutput,
  parseModelSpec,
} from "./model_state.js";
import { buildSpawnCommand, getConfigDir, killProcessTree, resolveAgyBinary, atomicWriteFileSync } from "./config.js";
import { cloneTranscriptForLive, readTranscriptPageFromDisk } from "./transcript_reader.js";
import { fsPathToFileUri, isGenericSessionTitle, isWithinDir } from "./projects.js";
import { getBrainSessionDir } from "./workspace.js";

const DEFAULT_MAX_LOADED_SESSIONS = 2;
const DEFAULT_IDLE_SESSION_TTL_MS = 10 * 60 * 1000;
const DEFAULT_PROMPT_IDLE_TIMEOUT_MS = 30 * 60 * 1000;
const IDLE_REAPER_INTERVAL_MS = 60 * 1000;
const DEFAULT_STREAM_COALESCE_MS = 50;
const STDIO_BRIDGE_SCRIPT_PATH = fileURLToPath(new URL("./mcp_stdio_bridge.js", import.meta.url));
const STDERR_RING_LIMIT = 100;
const MAX_QUEUED_MESSAGES = 20;
const MAX_ATTACHMENT_BYTES = 6 * 1024 * 1024;
const MAX_INLINE_TEXT_ATTACHMENT_BYTES = 256 * 1024;
const LARGE_TEXT_EXCERPT_BYTES = 16 * 1024;
const SHELL_META_RE = /[;&|`$<>()\n\r]/;

export const PERMISSION_POLICY_VALUES = ["deny", "allowlist", "allow", "ask"];
export const QUESTION_POLICY_VALUES = ["deny", "ask"];

export function normalizePermissionPolicy(raw) {
  if (!raw || typeof raw !== "object") return null;
  const rawPerm = typeof raw.permissions === "string" ? raw.permissions.trim().toLowerCase() : "";
  if (!PERMISSION_POLICY_VALUES.includes(rawPerm)) return null;
  const rawQ = typeof raw.questions === "string" ? raw.questions.trim().toLowerCase() : "";
  const questions = QUESTION_POLICY_VALUES.includes(rawQ)
    ? rawQ
    : rawPerm === "ask"
      ? "ask"
      : "deny";
  return { permissions: rawPerm, questions };
}

function resolveNeutralSpawnCwd(preferred = null) {
  for (const raw of [preferred, os.homedir(), os.tmpdir()]) {
    const candidate = typeof raw === "string" ? raw.trim() : "";
    if (!candidate) continue;
    try {
      if (fs.statSync(candidate).isDirectory()) {
        return candidate;
      }
    } catch {
      // Ignore missing or inaccessible directory
    }
  }
  return undefined;
}

function mapSchemaOptions(items) {
  if (!Array.isArray(items)) return [];
  return items
    .map((opt) => {
      if (typeof opt === "string") return { value: opt, label: opt };
      if (!opt || typeof opt !== "object") return null;
      const val = opt.const ?? opt.value ?? opt.title ?? opt.label;
      if (val === undefined || val === null) return null;
      return {
        value: String(val),
        label: String(opt.title ?? opt.label ?? val),
      };
    })
    .filter(Boolean);
}

export function parseElicitationForm(params) {
  const schema =
    params?.requestedSchema && typeof params.requestedSchema === "object"
      ? params.requestedSchema
      : {};
  const props =
    schema.properties && typeof schema.properties === "object" ? schema.properties : {};
  const requiredSet = new Set(Array.isArray(schema.required) ? schema.required : []);
  const keys = Object.keys(props);
  const consumed = new Set();
  const questions = [];

  for (const key of keys) {
    if (consumed.has(key)) continue;
    if (key.endsWith("_other") && Object.hasOwn(props, key.slice(0, -6))) continue;
    const prop = props[key];
    if (!prop || typeof prop !== "object") continue;

    let otherKey = null;
    let otherPlaceholder = "Type your own answer...";
    const candOther = `${key}_other`;
    if (Object.hasOwn(props, candOther) && props[candOther]?.type === "string") {
      consumed.add(candOther);
      otherKey = candOther;
      otherPlaceholder =
        String(props[candOther].description || props[candOther].title || "").trim() ||
        otherPlaceholder;
    }

    let multiSelect = false;
    let options = [];
    if (prop.type === "array") {
      multiSelect = true;
      const itemSchema = prop.items && typeof prop.items === "object" ? prop.items : {};
      options = mapSchemaOptions(itemSchema.anyOf || itemSchema.oneOf || itemSchema.enum);
    } else {
      options = mapSchemaOptions(prop.oneOf || prop.anyOf || prop.enum);
    }

    let fieldType = "text";
    if (multiSelect && options.length) fieldType = "multi";
    else if (options.length) fieldType = "single";
    else if (prop.type === "boolean") fieldType = "boolean";
    else if (prop.type === "number" || prop.type === "integer") fieldType = "number";

    questions.push({
      key,
      otherKey,
      prompt: String(prop.title || prop.description || key),
      description: String(prop.description || ""),
      multiSelect,
      options,
      allowOther: Boolean(otherKey),
      otherPlaceholder,
      required: requiredSet.has(key),
      fieldType,
    });
  }

  return {
    message: String(params?.message || ""),
    questions,
  };
}

function sanitizeElicitationContent(requestedSchema, rawContent, fallbackAnswers) {
  const schema =
    requestedSchema && typeof requestedSchema === "object" ? requestedSchema : {};
  const props =
    schema.properties && typeof schema.properties === "object" ? schema.properties : null;
  const clean = {};

  if (rawContent && typeof rawContent === "object" && !Array.isArray(rawContent)) {
    for (const [k, v] of Object.entries(rawContent)) {
      if (props && !Object.hasOwn(props, k)) continue;
      const prop = props ? props[k] : null;
      if (prop?.type === "array" || (!prop && Array.isArray(v))) {
        const rawArr = Array.isArray(v) ? v : v != null ? [v] : [];
        const itemSchema = prop?.items && typeof prop.items === "object" ? prop.items : {};
        const opts = mapSchemaOptions(itemSchema.anyOf || itemSchema.oneOf || itemSchema.enum);
        const allowed = opts.length ? new Set(opts.map((o) => o.value)) : null;
        const arr = rawArr
          .map((item) => String(item ?? "").trim())
          .filter((s) => s && (!allowed || allowed.has(s)));
        if (arr.length) clean[k] = arr;
      } else if (prop?.type === "boolean") {
        if (typeof v === "boolean") clean[k] = v;
      } else if (prop?.type === "number" || prop?.type === "integer") {
        const n = typeof v === "number" ? v : Number(v);
        if (Number.isFinite(n)) clean[k] = prop.type === "integer" ? Math.trunc(n) : n;
      } else {
        const s = typeof v === "string" ? v.trim() : v != null ? String(v).trim() : "";
        if (s) clean[k] = s;
      }
    }
    return clean;
  }

  if (Array.isArray(fallbackAnswers) && fallbackAnswers.length) {
    const parsed = parseElicitationForm({ requestedSchema: schema });
    parsed.questions.forEach((q, idx) => {
      const rawAns = fallbackAnswers[idx];
      if (rawAns === undefined || rawAns === null) return;
      if (q.multiSelect) {
        const vals = (Array.isArray(rawAns) ? rawAns : [rawAns])
          .map((x) => String(x ?? "").trim())
          .filter(Boolean);
        const picked = [];
        const extras = [];
        for (const v of vals) {
          const hit = q.options.find((o) => o.value === v || o.label === v);
          if (hit) picked.push(hit.value);
          else extras.push(v);
        }
        if (picked.length) clean[q.key] = picked;
        if (extras.length && q.otherKey) clean[q.otherKey] = extras.join(", ");
      } else if (q.options.length) {
        const s = String(rawAns).trim();
        if (!s) return;
        const hit = q.options.find((o) => o.value === s || o.label === s);
        if (hit) clean[q.key] = hit.value;
        else if (q.otherKey) clean[q.otherKey] = s;
      } else {
        const s = String(rawAns).trim();
        if (s) clean[q.key] = s;
      }
    });
  }
  return clean;
}

function formatElicitationSummaryAnswers(questions, cleanContent, action) {
  if (action === "cancel" || action === "decline") return ["Skipped"];
  return (questions || []).map((q) => {
    const valToLabel = new Map((q.options || []).map((o) => [o.value, o.label]));
    const parts = [];
    const mainVal = cleanContent?.[q.key];
    if (Array.isArray(mainVal)) {
      for (const v of mainVal) {
        parts.push(valToLabel.get(String(v)) || String(v));
      }
    } else if (mainVal !== undefined && mainVal !== null && mainVal !== "") {
      parts.push(valToLabel.get(String(mainVal)) || String(mainVal));
    }
    if (q.otherKey && cleanContent?.[q.otherKey]) {
      parts.push(String(cleanContent[q.otherKey]));
    }
    return parts.join(", ") || "Skipped";
  });
}

function normalizeLegacyQuestions(questions) {
  return (Array.isArray(questions) ? questions : []).map((q, idx) => {
    const multi = Boolean(q?.is_multi_select ?? q?.multiSelect);
    return {
      key: q?.key || `q${idx + 1}`,
      otherKey: null,
      prompt: String(q?.question || q?.prompt || ""),
      description: String(q?.description || ""),
      multiSelect: multi,
      options: mapSchemaOptions(q?.options),
      allowOther: true,
      otherPlaceholder: "Type your own answer...",
      required: false,
      fieldType: multi ? "multi" : "single",
    };
  });
}

const MAX_ELICITATION_TOOL_ARGS_CHARS = 8192;

function extractElicitationToolContext(session, params) {
  const toolEntry = params?.toolCallId
    ? session?.transcript?._toolIndex?.get(params.toolCallId)
    : null;
  const toolName = String(
    params?.toolName ||
      params?._meta?.toolName ||
      toolEntry?.toolCall?.name ||
      toolEntry?.toolCall?.title ||
      "",
  )
    .trim()
    .slice(0, 120);
  const rawArgs =
    params?.toolArguments ??
    params?.arguments ??
    params?._meta?.toolArguments ??
    params?._meta?.arguments ??
    toolEntry?.toolCall?.args ??
    toolEntry?.toolCall?.rawInput ??
    null;

  if (rawArgs === null || rawArgs === undefined || rawArgs === "") {
    return { toolName, toolArgsText: "" };
  }
  if (typeof rawArgs === "object" && !Array.isArray(rawArgs)) {
    const keys = Object.keys(rawArgs);
    if (keys.length === 0) {
      return { toolName, toolArgsText: "" };
    }
    if (
      /^ask_?(?:user_?)?question$/i.test(toolName) &&
      keys.length === 1 &&
      keys[0] === "questions"
    ) {
      return { toolName, toolArgsText: "" };
    }
  }
  let formatted = "";
  try {
    formatted = typeof rawArgs === "string" ? rawArgs.trim() : JSON.stringify(rawArgs, null, 2);
  } catch {
    formatted = String(rawArgs || "").trim();
  }
  if (!formatted) return { toolName, toolArgsText: "" };
  const toolArgsText =
    formatted.length > MAX_ELICITATION_TOOL_ARGS_CHARS
      ? `${formatted.slice(0, MAX_ELICITATION_TOOL_ARGS_CHARS)}\n… (truncated)`
      : formatted;
  return { toolName, toolArgsText };
}

function serializePendingQuestion(entry) {
  return {
    requestId: entry.requestId,
    sessionId: entry.sessionId,
    toolCallId: entry.toolCallId || "",
    isElicitation: Boolean(entry.isElicitation),
    message: entry.message || "",
    questions: entry.questions || [],
    ...(entry.toolName ? { toolName: entry.toolName } : {}),
    ...(entry.toolArgsText ? { toolArgsText: entry.toolArgsText } : {}),
  };
}

function normalizeUsageObject(raw, fallbackSize = 1048576) {
  if (!raw || typeof raw !== "object") return null;
  const size = Number(raw.size) > 0 ? Number(raw.size) : fallbackSize;
  if (typeof raw.used === "number" && Number.isFinite(raw.used)) {
    return { used: Math.max(0, raw.used), size };
  }
  const hasTokenFields = [raw.inputTokens, raw.cachedReadTokens, raw.outputTokens].some(
    (v) => typeof v === "number" && Number.isFinite(v),
  );
  if (hasTokenFields) {
    return {
      used: Math.max(
        0,
        Number(raw.inputTokens || 0) +
          Number(raw.cachedReadTokens || 0) +
          Number(raw.outputTokens || 0),
      ),
      size,
    };
  }
  return null;
}

function extractRawTurnUsage(raw, { hadToolCalls = false } = {}) {
  if (!raw || typeof raw !== "object") return null;
  const hasFields = [raw.inputTokens, raw.cachedReadTokens, raw.outputTokens, raw.totalTokens].some(
    (v) => typeof v === "number" && Number.isFinite(v),
  );
  if (!hasFields) return null;
  const inputTokens = Math.max(0, Number(raw.inputTokens || 0));
  const cacheReadTokens = Math.max(0, Number(raw.cachedReadTokens || 0));
  const outputTokens = Math.max(0, Number(raw.outputTokens || 0));
  const computedTotal = inputTokens + cacheReadTokens + outputTokens;
  const totalTokens =
    typeof raw.totalTokens === "number" && Number.isFinite(raw.totalTokens) && raw.totalTokens > 0
      ? Math.max(computedTotal, Math.round(raw.totalTokens))
      : computedTotal;
  if (!(totalTokens > 0)) return null;
  const promptTokens = inputTokens + cacheReadTokens;
  return {
    inputTokens,
    cacheReadTokens,
    outputTokens,
    totalTokens,
    contextTokens: totalTokens,
    steps: 1,
    ...(promptTokens > 0 ? { cacheHitPct: Math.round((cacheReadTokens / promptTokens) * 100) } : {}),
    hasToolCalls: Boolean(hadToolCalls),
  };
}

function buildCombinedTurnMetrics({
  diskMetrics = null,
  rawUsageMetrics = null,
  ttftMs = null,
  durationMs = null,
  hadToolCalls = false,
  opencodeCostDelta = null,
} = {}) {
  const base = diskMetrics || rawUsageMetrics ? { ...(diskMetrics || rawUsageMetrics) } : null;
  if (!base && ttftMs === null && !(opencodeCostDelta > 0)) return null;
  const out = base ? { ...base } : {};
  if (typeof ttftMs === "number" && Number.isFinite(ttftMs) && ttftMs > 0) {
    out.ttftMs = Math.round(ttftMs);
  }
  const hasTools = Boolean(out.hasToolCalls || hadToolCalls);
  if (hasTools) out.hasToolCalls = true;
  if (
    typeof out.ttftMs === "number" &&
    typeof durationMs === "number" &&
    durationMs > out.ttftMs &&
    typeof out.outputTokens === "number" &&
    out.outputTokens > 0 &&
    (out.steps || 1) <= 1 &&
    !hasTools
  ) {
    const genMs = durationMs - out.ttftMs;
    if (genMs >= 200) {
      out.outputTokPerSec = Math.max(1, Math.round((out.outputTokens * 1000) / genMs));
    }
  }
  if (
    out.estCostUsd === undefined &&
    typeof opencodeCostDelta === "number" &&
    Number.isFinite(opencodeCostDelta) &&
    opencodeCostDelta > 0
  ) {
    out.estCostUsd = Number(opencodeCostDelta.toFixed(6));
    out.costCurrency = "USD";
  }
  return Object.keys(out).length ? out : null;
}

function extractTailTurnMetricsFromDiskPage(diskPage, liveMessages = []) {
  const diskMsgs = Array.isArray(diskPage?.messages) ? diskPage.messages : [];
  if (!diskMsgs.length) return null;
  if (liveMessages.length && !isDiskTurnMatchingLive(liveMessages, diskMsgs)) return null;
  for (let i = diskMsgs.length - 1; i >= 0; i--) {
    const m = diskMsgs[i];
    if (!m) continue;
    if (m.role === "user") break;
    if (m.role === "assistant") {
      return m.turnMetrics ? { ...m.turnMetrics } : null;
    }
  }
  return null;
}

function extractTurnCompactionBlocks(messages = []) {
  if (!Array.isArray(messages) || !messages.length) return [];
  let lastUserIdx = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]?.role === "user") {
      lastUserIdx = i;
      break;
    }
  }
  const tailSlice = lastUserIdx >= 0 ? messages.slice(lastUserIdx) : messages.slice(-2);
  const compactions = [];
  for (const m of tailSlice) {
    if (!m) continue;
    if (m.role === "compaction") {
      compactions.push({
        type: "compaction",
        manual: m.manual !== false,
        oldTokens: Number(m.oldTokens || 0),
        newTokens: Number(m.newTokens || 0),
        newTokensEstimated: Boolean(m.newTokensEstimated),
        summaryTokens: Number(m.summaryTokens || 0),
        timestamp: m.timestamp || null,
      });
    } else if (m.role === "assistant" && Array.isArray(m.blocks)) {
      for (const blk of m.blocks) {
        if (blk?.type === "compaction") {
          compactions.push(blk);
        }
      }
    }
  }
  return compactions;
}

const CANONICAL_TURN_ID_RE = /^turn-(\d+)-m-\d+$/;

function isEmptyPromptUserText(raw) {
  const t = String(raw || "").trim();
  return !t || t === "(Attached context)";
}

function userHasAttachmentsOrMedia(msg) {
  return Boolean(
    (Array.isArray(msg?.attachments) && msg.attachments.length > 0) ||
      (Array.isArray(msg?.media) && msg.media.length > 0),
  );
}

function isDiskTurnMatchingLive(sessionMessages = [], diskMessages = []) {
  const lastMemUser = [...sessionMessages].reverse().find((m) => m?.role === "user");
  const lastDiskUser = [...diskMessages].reverse().find((m) => m?.role === "user");
  if (lastMemUser && !lastDiskUser) {
    return false;
  }
  if (lastMemUser && lastDiskUser) {
    const memTxt = String(lastMemUser.text || "").trim();
    const diskTxt = String(lastDiskUser.text || "").trim();
    const memEmpty = isEmptyPromptUserText(memTxt);
    const diskEmpty = isEmptyPromptUserText(diskTxt);
    if (memEmpty !== diskEmpty) {
      return false;
    }
    if (!memEmpty && !diskEmpty) {
      if (!diskTxt.includes(memTxt) && !memTxt.includes(diskTxt)) {
        return false;
      }
    } else {
      if (userHasAttachmentsOrMedia(lastMemUser) && !userHasAttachmentsOrMedia(lastDiskUser)) {
        return false;
      }
      const memId = String(lastMemUser.id || "");
      if (!CANONICAL_TURN_ID_RE.test(memId)) {
        let maxLiveCanonTurn = -1;
        for (const m of sessionMessages) {
          const tm = CANONICAL_TURN_ID_RE.exec(String(m?.id || ""));
          if (tm) maxLiveCanonTurn = Math.max(maxLiveCanonTurn, Number(tm[1]));
        }
        const diskTurnMatch = CANONICAL_TURN_ID_RE.exec(String(lastDiskUser.id || ""));
        if (maxLiveCanonTurn >= 0 && diskTurnMatch && Number(diskTurnMatch[1]) <= maxLiveCanonTurn) {
          return false;
        }
        if (maxLiveCanonTurn < 0 && diskTurnMatch) {
          const liveEmptyUsers = sessionMessages.filter(
            (m) => m?.role === "user" && isEmptyPromptUserText(m.text),
          ).length;
          const diskEmptyUsers = diskMessages.filter(
            (m) => m?.role === "user" && isEmptyPromptUserText(m.text),
          ).length;
          if (liveEmptyUsers > diskEmptyUsers) {
            return false;
          }
        }
      }
    }
  }
  return true;
}

function clearSessionTimers(session) {
  if (session?._postTurnReconcileTimer) {
    clearTimeout(session._postTurnReconcileTimer);
    session._postTurnReconcileTimer = null;
  }
}

function findCurrentTurnAssistantMessage(messages = []) {
  if (!Array.isArray(messages)) return null;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (!m) continue;
    if (m.role === "user") break;
    if (m.role === "assistant") return m;
  }
  return null;
}

function countAssistantToolItems(msg) {
  const blocks = Array.isArray(msg?.blocks) ? msg.blocks : [];
  let total = 0;
  for (const blk of blocks) {
    if (!blk || typeof blk !== "object") continue;
    if (blk.type === "reads" || blk.type === "commands" || blk.type === "subagents") {
      total += Array.isArray(blk.items) ? blk.items.length : 0;
    } else if (
      blk.type === "edit" ||
      blk.type === "tool" ||
      blk.type === "plan_mode" ||
      blk.type === "question"
    ) {
      total += 1;
    }
  }
  return total;
}

function mergeLiveTextTail(nextBlocks, prevTail) {
  if (!prevTail || (prevTail.type !== "prose" && prevTail.type !== "thinking")) return;
  const getText = (b) =>
    String(b?.type === "prose" ? b.markdown || "" : b?.text || "").trim();
  const setText = (target, src) => {
    if (src.type === "prose") target.markdown = src.markdown;
    else target.text = src.text;
  };
  const prevText = getText(prevTail);
  if (!prevText) return;

  const nextTail = nextBlocks[nextBlocks.length - 1] || null;
  const nextText = nextTail && nextTail.type === prevTail.type ? getText(nextTail) : "";
  if (nextText && (nextText.includes(prevText) || prevText.includes(nextText))) {
    if (prevText.length > nextText.length && prevText.includes(nextText)) {
      setText(nextTail, prevTail);
    }
    return;
  }

  for (let i = nextBlocks.length - 1; i >= 0; i--) {
    const nb = nextBlocks[i];
    if (!nb || nb.type !== prevTail.type) continue;
    const nbText = getText(nb);
    if (
      nbText &&
      (nbText === prevText ||
        (prevText.length >= 16 && nbText.startsWith(prevText)) ||
        (nbText.length >= 16 && prevText.startsWith(nbText)))
    ) {
      if (prevText.length > nbText.length && prevText.startsWith(nbText)) {
        setText(nb, prevTail);
      }
      return;
    }
  }

  nextBlocks.push(structuredClone(prevTail));
}

export function matchesAllowlist(toolCall, allowlist = [], cwd = "") {
  if (!toolCall || !Array.isArray(allowlist) || !allowlist.length) return false;
  const name = toolCall.name || "";
  const args = toolCall.args || toolCall.rawInput || {};
  const kind = toolCall.kind || "";

  for (const rawRule of allowlist) {
    if (typeof rawRule !== "string") continue;
    const m = /^([a-zA-Z0-9_]+)\((.+)\)$/.exec(rawRule.trim());
    if (!m) continue;
    const [, ruleTool, ruleArg] = m;

    if (ruleTool === "command" && (name === "run_command" || name === "bash" || kind === "execute")) {
      const cmd = String(args.CommandLine || args.command || args.cmd || toolCall.title || "").trim();
      if (!cmd || SHELL_META_RE.test(cmd)) continue;
      if (cmd === ruleArg || cmd.startsWith(ruleArg + " ")) {
        return rawRule;
      }
    }

    const matchesFileRule =
      name === ruleTool ||
      (ruleTool === "read_file" && (name === "read" || kind === "read")) ||
      (ruleTool === "edit_file" && (name === "edit" || name === "write" || kind === "edit"));
    if ((ruleTool === "read_file" || ruleTool === "edit_file") && matchesFileRule) {
      const targetPath = String(
        args.Path || args.path || args.filePath || toolCall.locations?.[0]?.path || "",
      ).trim();
      if (!targetPath) continue;
      const resolvedTarget = cwd ? path.resolve(cwd, targetPath) : path.resolve(targetPath);
      const resolvedCwd = cwd ? path.resolve(cwd) : "";
      const relRaw =
        resolvedCwd && isWithinDir(resolvedTarget, resolvedCwd)
          ? path.relative(resolvedCwd, resolvedTarget) || "."
          : targetPath;
      const rel = relRaw.replace(/\\/g, "/");
      const normRuleArg = ruleArg.replace(/\\/g, "/");
      const relCmp = process.platform === "win32" ? rel.toLowerCase() : rel;
      const ruleCmp = process.platform === "win32" ? normRuleArg.toLowerCase() : normRuleArg;
      if (relCmp === ruleCmp || relCmp.startsWith(ruleCmp)) {
        return rawRule;
      }
    }
  }
  return false;
}

export function isPlanApprovalRequest(toolCall, options = []) {
  if (!toolCall || typeof toolCall !== "object") return false;
  const args = toolCall.args || {};
  const rawInput = toolCall.rawInput || {};
  const name = String(toolCall.name || "").trim().toLowerCase();
  const kind = String(toolCall.kind || "").trim().toLowerCase();
  const title = String(toolCall.title || "");
  const desc = String(toolCall.description || "");

  if (
    args?.ArtifactMetadata?.RequestFeedback === true ||
    args?.ArtifactMetadata?.requestFeedback === true ||
    rawInput?.ArtifactMetadata?.RequestFeedback === true ||
    rawInput?.ArtifactMetadata?.requestFeedback === true ||
    args?.RequestFeedback === true ||
    args?.requestFeedback === true ||
    rawInput?.RequestFeedback === true ||
    rawInput?.requestFeedback === true
  ) {
    return true;
  }

  if (
    name === "exit_plan_mode" ||
    name === "plan_review" ||
    name === "artifact_review" ||
    name === "review_plan" ||
    name === "request_artifact_review"
  ) {
    return true;
  }

  if (
    kind === "plan" ||
    kind === "plan_review" ||
    kind === "artifact_review" ||
    kind === "review"
  ) {
    return true;
  }

  const targetPath = String(
    args.Path ||
      rawInput.Path ||
      args.path ||
      rawInput.path ||
      toolCall.locations?.[0]?.path ||
      "",
  ).trim();
  if (/(^|[\\/])implementation_plan\.md$/i.test(targetPath)) {
    return true;
  }

  const text = `${title}\n${desc}`;
  if (
    /\b(implementation\s+plan|plan\s+review|review\s+(this\s+|the\s+)?plan|approve\s+(this\s+|the\s+)?plan|proceed\s+with\s+(this\s+|the\s+)?plan|artifact\s+review|plan\s+approval|exit\s+plan\s+mode)\b/i.test(
      text,
    )
  ) {
    return true;
  }

  if (Array.isArray(options)) {
    for (const opt of options) {
      const optText = `${opt?.name || ""} ${opt?.optionId || ""}`;
      if (
        /\b(proceed\s+with\s+plan|approve\s+plan|reject\s+plan|request\s+changes)\b/i.test(optText)
      ) {
        return true;
      }
    }
  }

  return false;
}

export class AcpBridge extends EventEmitter {
  constructor(
    getConfigFn,
    {
      spawnFn = spawn,
      geminiRoot,
      chatModelStore = null,
      maxLoadedSessions = DEFAULT_MAX_LOADED_SESSIONS,
      idleSessionTtlMs = DEFAULT_IDLE_SESSION_TTL_MS,
      promptIdleTimeoutMs = DEFAULT_PROMPT_IDLE_TIMEOUT_MS,
      diskToolSyncLagMs = 2500,
      streamCoalesceMs = DEFAULT_STREAM_COALESCE_MS,
      reapIntervalMs = IDLE_REAPER_INTERVAL_MS,
      providerId = "agy",
      displayName = "Antigravity ACP Server",
      useDiskTranscripts = true,
      useAntigravityModelState = true,
      isEnabledFn = null,
      buildLaunchSpecFn = null,
      spawnCwd = null,
      configDir = null,
      persistCatalog = null,
      fetchCliModelsFn = null,
      mcpResolver = null,
    } = {},
  ) {
    super();
    this.getConfig = getConfigFn;
    this.spawnFn = spawnFn;
    this.geminiRoot = geminiRoot;
    this.configDir = configDir || null;
    this.mcpResolver = mcpResolver || null;
    this.chatModelStore = chatModelStore || new ChatModelStore();
    this.providerId = providerId;
    this.displayName = displayName;
    this.useDiskTranscripts = Boolean(useDiskTranscripts);
    this.useAntigravityModelState = Boolean(useAntigravityModelState);
    this.isEnabledFn = typeof isEnabledFn === "function" ? isEnabledFn : () => true;
    this.buildLaunchSpecFn = typeof buildLaunchSpecFn === "function" ? buildLaunchSpecFn : null;
    this.fetchCliModelsFn = typeof fetchCliModelsFn === "function" ? fetchCliModelsFn : null;
    this.spawnCwd = typeof spawnCwd === "string" && spawnCwd.trim() ? spawnCwd.trim() : null;
    this.maxLoadedSessions = Math.max(1, Number(maxLoadedSessions) || DEFAULT_MAX_LOADED_SESSIONS);
    this.idleSessionTtlMs = Math.max(0, Number(idleSessionTtlMs) ?? DEFAULT_IDLE_SESSION_TTL_MS);
    this.promptIdleTimeoutMs = Number.isFinite(Number(promptIdleTimeoutMs))
      ? Math.max(0, Number(promptIdleTimeoutMs))
      : DEFAULT_PROMPT_IDLE_TIMEOUT_MS;
    this.diskToolSyncLagMs = Number.isFinite(Number(diskToolSyncLagMs))
      ? Math.max(0, Number(diskToolSyncLagMs))
      : 2500;
    this.streamCoalesceMs = Number.isFinite(Number(streamCoalesceMs))
      ? Math.max(0, Number(streamCoalesceMs))
      : DEFAULT_STREAM_COALESCE_MS;
    this._streamCoalesce = new Map();
    this.proc = null;
    this.rl = null;
    this.nextId = 1;
    this.pendingRpc = new Map();
    this.loadedSessions = new Map();
    this.inFlightAttach = new Map();
    this.pendingPermissions = new Map();
    this.pendingQuestions = new Map();
    this.sessionPermissionPolicies = new Map();
    this.stderrRing = [];
    this._lastSessions = [];
    this._cachedCatalogConfigOptions = null;
    this._cachedModelEfforts = null;
    this._cachedModelDefaultEfforts = null;
    this._catalogPromise = null;
    this._cliCatalogPromise = null;
    this._catalogCachePath =
      this.providerId === "agy" && persistCatalog !== false && this.configDir
        ? path.join(this.configDir, "provider_catalogs.json")
        : null;
    this._lastKnownEnabled = null;
    this.connected = false;
    this.starting = false;
    this.shuttingDown = false;
    this.agentInfo = null;
    this.agentCapabilities = null;
    this.lastError = null;
    this.reconnectAttempts = 0;
    this.reconnectTimer = null;
    this.startPromise = null;
    this.launchSpec = null;
    this._pendingRestartAfterIdle = false;
    this._loadCatalogCacheFromDisk();

    this.reapTimer =
      this.idleSessionTtlMs > 0
        ? setInterval(() => this._reapIdleSessions(), reapIntervalMs)
        : null;
    this.reapTimer?.unref?.();
  }

  isEnabled(cfg = null) {
    return Boolean(this.isEnabledFn(cfg || this.getConfig()));
  }

  _clearStreamCoalesce(sessionId = undefined) {
    if (sessionId !== undefined) {
      const entry = this._streamCoalesce.get(sessionId);
      if (entry?.timer) clearTimeout(entry.timer);
      this._streamCoalesce.delete(sessionId);
      return;
    }
    for (const entry of this._streamCoalesce.values()) {
      if (entry?.timer) clearTimeout(entry.timer);
    }
    this._streamCoalesce.clear();
  }

  _flushPendingStreamEvent(sessionId) {
    const entry = this._streamCoalesce.get(sessionId);
    if (!entry) return;
    if (entry.timer) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    const pending = entry.pendingEvt;
    entry.pendingEvt = null;
    if (!pending) return;
    entry.lastEmitAt = Date.now();
    entry.lastUpdateKind = pending.updateKind || pending.type;
    this.emit("session_event", {
      provider: this.providerId,
      ...pending,
    });
  }

  _mergeCoalescedTailPatch(prevPatch, nextPatch) {
    if (!prevPatch && !nextPatch) return null;
    if (!prevPatch || !nextPatch) return undefined;
    if (prevPatch.messageId !== nextPatch.messageId || prevPatch.blockIndex !== nextPatch.blockIndex) {
      return undefined;
    }
    if (
      prevPatch.op === "append_text" &&
      nextPatch.op === "append_text" &&
      prevPatch.blockType === nextPatch.blockType &&
      prevPatch.prevLen + prevPatch.text.length === nextPatch.prevLen
    ) {
      return {
        op: "append_text",
        messageId: nextPatch.messageId,
        blockIndex: nextPatch.blockIndex,
        blockCount: nextPatch.blockCount,
        blockType: nextPatch.blockType,
        prevLen: prevPatch.prevLen,
        text: prevPatch.text + nextPatch.text,
      };
    }
    if (
      prevPatch.op === "set_block" &&
      nextPatch.op === "append_text" &&
      prevPatch.block &&
      prevPatch.block.type === nextPatch.blockType
    ) {
      if (nextPatch.blockType === "thinking") {
        const curText = String(prevPatch.block.text || "");
        if (curText.length !== nextPatch.prevLen) return undefined;
        return {
          op: "set_block",
          messageId: nextPatch.messageId,
          blockIndex: nextPatch.blockIndex,
          blockCount: nextPatch.blockCount,
          block: { ...prevPatch.block, text: curText + nextPatch.text },
        };
      }
      if (nextPatch.blockType === "prose") {
        const curMd = String(prevPatch.block.markdown || "");
        if (curMd.length !== nextPatch.prevLen) return undefined;
        return {
          op: "set_block",
          messageId: nextPatch.messageId,
          blockIndex: nextPatch.blockIndex,
          blockCount: nextPatch.blockCount,
          block: { ...prevPatch.block, markdown: curMd + nextPatch.text },
        };
      }
    }
    return undefined;
  }

  _emitSessionEvent(evt) {
    if (!evt || typeof evt !== "object") return;
    const sid = evt.sessionId || "";
    const isCoalesceable =
      this.streamCoalesceMs > 0 &&
      Boolean(sid) &&
      evt.type === "session_update" &&
      (evt.updateKind === "thinking" || evt.updateKind === "prose") &&
      !evt.edited &&
      !evt.swarmTool &&
      !evt.configOptions &&
      !evt.availableCommands &&
      !evt.messagesReconciled;

    if (isCoalesceable) {
      let entry = this._streamCoalesce.get(sid);
      if (!entry) {
        entry = { timer: null, lastEmitAt: 0, lastUpdateKind: "", pendingEvt: null };
        this._streamCoalesce.set(sid, entry);
      }
      const now = Date.now();
      if (entry.lastUpdateKind !== evt.updateKind) {
        if (entry.pendingEvt) {
          this._flushPendingStreamEvent(sid);
        } else if (entry.timer) {
          clearTimeout(entry.timer);
          entry.timer = null;
        }
        entry.lastEmitAt = now;
        entry.lastUpdateKind = evt.updateKind;
        this.emit("session_event", {
          provider: this.providerId,
          ...evt,
        });
        return;
      }
      if (!entry.timer && !entry.pendingEvt && now - entry.lastEmitAt >= this.streamCoalesceMs) {
        entry.lastEmitAt = now;
        entry.lastUpdateKind = evt.updateKind;
        this.emit("session_event", {
          provider: this.providerId,
          ...evt,
        });
        return;
      }
      if (entry.pendingEvt) {
        const mergedPatch = this._mergeCoalescedTailPatch(entry.pendingEvt.tailPatch, evt.tailPatch);
        if (mergedPatch === undefined) {
          this._flushPendingStreamEvent(sid);
          entry.lastEmitAt = now;
          entry.lastUpdateKind = evt.updateKind;
          this.emit("session_event", {
            provider: this.providerId,
            ...evt,
          });
          return;
        }
        entry.pendingEvt = {
          ...evt,
          ...(mergedPatch ? { tailPatch: mergedPatch } : {}),
        };
      } else {
        entry.pendingEvt = evt;
      }
      if (!entry.timer) {
        const delay = Math.max(1, this.streamCoalesceMs - (now - entry.lastEmitAt));
        entry.timer = setTimeout(() => this._flushPendingStreamEvent(sid), delay);
        entry.timer.unref?.();
      }
      return;
    }

    if (sid && this._streamCoalesce.has(sid)) {
      if (
        evt.type === "session_detached" ||
        evt.type === "session_deleted" ||
        evt.type === "turn_done" ||
        evt.type === "turn_error" ||
        evt.messagesReconciled
      ) {
        this._clearStreamCoalesce(sid);
      } else {
        const entry = this._streamCoalesce.get(sid);
        if (entry?.pendingEvt) {
          this._flushPendingStreamEvent(sid);
        } else if (entry?.timer) {
          clearTimeout(entry.timer);
          entry.timer = null;
        }
        if (entry && (evt.tailPatch || evt.tailMessage?.role === "assistant")) {
          entry.lastUpdateKind = evt.updateKind || evt.type;
          entry.lastEmitAt = Date.now();
        }
      }
    }

    this.emit("session_event", {
      provider: this.providerId,
      ...evt,
    });
  }

  _loadCatalogCacheFromDisk() {
    if (!this._catalogCachePath) return;
    try {
      if (!fs.existsSync(this._catalogCachePath)) return;
      const parsed = JSON.parse(fs.readFileSync(this._catalogCachePath, "utf8"));
      const entry = parsed && typeof parsed === "object" ? parsed[this.providerId] : null;
      if (Array.isArray(entry?.configOptions) && entry.configOptions.length > 0) {
        this._cachedCatalogConfigOptions = structuredClone(entry.configOptions);
      }
      if (entry?.modelEfforts && typeof entry.modelEfforts === "object" && !Array.isArray(entry.modelEfforts)) {
        this._cachedModelEfforts = structuredClone(entry.modelEfforts);
      }
      if (
        entry?.modelDefaultEfforts &&
        typeof entry.modelDefaultEfforts === "object" &&
        !Array.isArray(entry.modelDefaultEfforts)
      ) {
        this._cachedModelDefaultEfforts = structuredClone(entry.modelDefaultEfforts);
      }
    } catch {
      // ignore missing or corrupt cache files
    }
  }

  _persistCatalogCacheToDisk() {
    if (!this._catalogCachePath || !this._cachedCatalogConfigOptions?.length) return;
    try {
      let existing = {};
      if (fs.existsSync(this._catalogCachePath)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(this._catalogCachePath, "utf8"));
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            existing = parsed;
          }
        } catch {
          existing = {};
        }
      }
      existing[this.providerId] = {
        configOptions: this._cachedCatalogConfigOptions,
        ...(this._cachedModelEfforts ? { modelEfforts: this._cachedModelEfforts } : {}),
        ...(this._cachedModelDefaultEfforts
          ? { modelDefaultEfforts: this._cachedModelDefaultEfforts }
          : {}),
        updatedAt: new Date().toISOString(),
      };
      atomicWriteFileSync(this._catalogCachePath, JSON.stringify(existing, null, 2) + "\n", 0o600);
    } catch {
      // non-fatal cache write failure
    }
  }

  _cacheCatalogFromConfigOptions(configOptions, modelEfforts = null, modelDefaultEfforts = null) {
    if (Array.isArray(configOptions) && configOptions.length) {
      this._cachedCatalogConfigOptions = structuredClone(configOptions);
      if (modelEfforts && typeof modelEfforts === "object" && !Array.isArray(modelEfforts)) {
        this._cachedModelEfforts = structuredClone(modelEfforts);
      }
      if (
        modelDefaultEfforts &&
        typeof modelDefaultEfforts === "object" &&
        !Array.isArray(modelDefaultEfforts)
      ) {
        this._cachedModelDefaultEfforts = structuredClone(modelDefaultEfforts);
      }
      this._persistCatalogCacheToDisk();
    }
  }

  getCachedCatalog() {
    if (!this._cachedCatalogConfigOptions?.length) return null;
    return {
      provider: this.providerId,
      enabled: this.isEnabled(),
      connected: this.connected,
      configOptions: structuredClone(this._cachedCatalogConfigOptions),
      ...(this._cachedModelEfforts ? { modelEfforts: structuredClone(this._cachedModelEfforts) } : {}),
      ...(this._cachedModelDefaultEfforts
        ? { modelDefaultEfforts: structuredClone(this._cachedModelDefaultEfforts) }
        : {}),
      capabilities: this.agentCapabilities || {},
    };
  }

  async _readCliModelsStdout(cfg) {
    if (this.fetchCliModelsFn) {
      return await this.fetchCliModelsFn(cfg);
    }
    if (this.buildLaunchSpecFn || this.spawnFn !== spawn) {
      return null;
    }
    const agyBin = resolveAgyBinary(cfg?.agyBin);
    const launchCmd = buildSpawnCommand(agyBin, ["models"]);
    const cwd = resolveNeutralSpawnCwd(this.spawnCwd);
    return await new Promise((resolve) => {
      let child;
      try {
        child = this.spawnFn(launchCmd.cmd, launchCmd.args, {
          cwd,
          env: { ...process.env },
          stdio: ["ignore", "pipe", "pipe"],
          windowsHide: Boolean(launchCmd.windowsHide),
        });
      } catch {
        resolve(null);
        return;
      }
      const chunks = [];
      let settled = false;
      const done = (val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(val);
      };
      const timer = setTimeout(() => {
        try {
          killProcessTree(child);
        } catch {
          // ignore
        }
        done(null);
      }, 15_000);
      timer.unref?.();
      child.stdout?.on("data", (d) => chunks.push(d));
      child.on("error", () => done(null));
      child.on("close", (code) => {
        if (code !== 0) {
          done(null);
          return;
        }
        done(Buffer.concat(chunks).toString("utf8"));
      });
    });
  }

  async refreshCliModelsCatalog({ force = false } = {}) {
    if (this.providerId !== "agy" || !this.isEnabled()) return null;
    if (this._cliCatalogPromise && !force) return this._cliCatalogPromise;
    const promise = (async () => {
      try {
        const cfg = this.getConfig();
        const rawOut = await this._readCliModelsStdout(cfg);
        if (!rawOut) return null;
        const parsed = parseAgyModelsOutput(rawOut);
        if (!parsed?.configOptions?.length) return null;
        const prevSig = JSON.stringify({
          configOptions: this._cachedCatalogConfigOptions || null,
          modelEfforts: this._cachedModelEfforts || null,
          modelDefaultEfforts: this._cachedModelDefaultEfforts || null,
        });
        const nextSig = JSON.stringify({
          configOptions: parsed.configOptions,
          modelEfforts: parsed.modelEfforts,
          modelDefaultEfforts: parsed.modelDefaultEfforts,
        });
        this._cacheCatalogFromConfigOptions(
          parsed.configOptions,
          parsed.modelEfforts,
          parsed.modelDefaultEfforts,
        );
        if (prevSig !== nextSig) {
          this.emit("status", this.getStatus());
        }
        return this.getCachedCatalog();
      } catch {
        return null;
      }
    })();
    this._cliCatalogPromise = promise;
    try {
      return await promise;
    } finally {
      if (this._cliCatalogPromise === promise) this._cliCatalogPromise = null;
    }
  }

  _resolveLaunchSpec(cfg) {
    if (this.buildLaunchSpecFn) {
      const spec = this.buildLaunchSpecFn(cfg) || {};
      const bin = spec.bin || "";
      const args = Array.isArray(spec.args) ? spec.args : [];
      const env = spec.env ? { ...process.env, ...spec.env } : { ...process.env };
      const cwd = resolveNeutralSpawnCwd(spec.cwd || this.spawnCwd);
      const fingerprint =
        spec.fingerprint || JSON.stringify({ bin, args, extraEnv: spec.env || null });
      return { bin, args, env, cwd, fingerprint };
    }
    const args = ["acp", "--stdio"];
    if (cfg.processPerSession) args.push("--process-per-session");
    if (cfg.sandbox) args.push("--sandbox");
    if (cfg.dangerouslySkipPermissions) args.push("--dangerously-skip-permissions");
    if (cfg.disableTelemetry) args.push("--disable-telemetry");
    return {
      bin: cfg.agyBin,
      args,
      env: { ...process.env },
      cwd: resolveNeutralSpawnCwd(this.spawnCwd),
      processPerSession: Boolean(cfg.processPerSession),
      sandbox: Boolean(cfg.sandbox),
      dangerouslySkipPermissions: Boolean(cfg.dangerouslySkipPermissions),
      disableTelemetry: Boolean(cfg.disableTelemetry),
      fingerprint: JSON.stringify({ bin: cfg.agyBin, args }),
    };
  }

  _pushStderr(line) {
    if (!line) return;
    this.stderrRing.push(`[${new Date().toISOString()}] ${line}`);
    if (this.stderrRing.length > STDERR_RING_LIMIT) {
      this.stderrRing.shift();
    }
  }

  getStatus() {
    const cfg = this.getConfig();
    return {
      provider: this.providerId,
      enabled: this.isEnabled(cfg),
      connected: this.connected,
      version: this.agentInfo?.version || null,
      name: this.agentInfo?.name || this.displayName,
      pid: this.proc?.pid || null,
      processPerSession:
        this.providerId === "agy"
          ? Boolean(this.launchSpec?.processPerSession ?? cfg.processPerSession)
          : false,
      sandbox:
        this.providerId === "agy"
          ? Boolean(this.launchSpec?.sandbox ?? cfg.sandbox)
          : false,
      dangerouslySkipPermissions:
        this.providerId === "agy"
          ? Boolean(this.launchSpec?.dangerouslySkipPermissions ?? cfg.dangerouslySkipPermissions)
          : false,
      disableTelemetry:
        this.providerId === "agy"
          ? Boolean(this.launchSpec?.disableTelemetry ?? cfg.disableTelemetry)
          : false,
      pendingRestart: Boolean(this._pendingRestartAfterIdle),
      canDelete: Boolean(this.agentCapabilities?.sessionCapabilities?.delete !== undefined),
      canFork: Boolean(this.agentCapabilities?.sessionCapabilities?.fork !== undefined),
      capabilities: this.agentCapabilities || {},
      lastError: this.lastError,
      stderrTail: this.stderrRing.slice(-15),
    };
  }

  async ensureStarted() {
    const cfg = this.getConfig();
    if (!this.isEnabled(cfg)) {
      this._lastKnownEnabled = false;
      return this.getStatus();
    }
    if (this.connected && this.proc && !this.proc.killed) {
      return this.getStatus();
    }
    if (this.startPromise) {
      return this.startPromise;
    }
    this.startPromise = this._startInternal();
    try {
      return await this.startPromise;
    } finally {
      this.startPromise = null;
    }
  }

  hasBusySessions() {
    for (const s of this.loadedSessions.values()) {
      if (s?.busy) return true;
    }
    return false;
  }

  _maybeRunPendingRestart() {
    if (!this._pendingRestartAfterIdle || this.shuttingDown || this.hasBusySessions()) {
      return;
    }
    this._pendingRestartAfterIdle = false;
    void this.restart().catch(() => {});
  }

  async restartIfNeeded(newConfig, { force = false, deferIfBusy = false } = {}) {
    const enabledNow = this.isEnabled(newConfig);
    const running = Boolean(this.proc && !this.proc.killed);
    if (!enabledNow) {
      this._lastKnownEnabled = false;
      this._pendingRestartAfterIdle = false;
      if (running || this.connected || this.launchSpec) {
        this.launchSpec = null;
        this._cachedCatalogConfigOptions = null;
        this._cachedModelEfforts = null;
        await this.shutdown({ keepAlive: true });
        this.emit("status", this.getStatus());
      }
      return;
    }
    const nextSpec = this._resolveLaunchSpec(newConfig);
    if (this.launchSpec) {
      this._lastKnownEnabled = true;
      const needsRestart = Boolean(force) || this.launchSpec.fingerprint !== nextSpec.fingerprint;
      if (needsRestart) {
        if (deferIfBusy && this.hasBusySessions()) {
          this._pendingRestartAfterIdle = true;
          return;
        }
        this._pendingRestartAfterIdle = false;
        await this.restart();
      }
      return;
    }
    if (this._lastKnownEnabled === false) {
      this._lastKnownEnabled = true;
      this.shuttingDown = false;
      await this.ensureStarted().catch(() => {});
    }
  }

  async restart() {
    await this.shutdown({ keepAlive: true });
    this.shuttingDown = false;
    return this.ensureStarted();
  }

  async _startInternal() {
    const cfg = this.getConfig();
    if (!this.isEnabled(cfg)) {
      this._lastKnownEnabled = false;
      this.connected = false;
      this.starting = false;
      this.lastError = null;
      this.emit("status", this.getStatus());
      return this.getStatus();
    }
    this._lastKnownEnabled = true;
    const spec = this._resolveLaunchSpec(cfg);
    this.launchSpec = spec;

    this.starting = true;
    this.lastError = null;
    const launchCmd =
      this.spawnFn === spawn || (process.platform === "win32" && /\.(cmd|bat)$/i.test(String(spec.bin || "")))
        ? buildSpawnCommand(spec.bin, spec.args)
        : { cmd: spec.bin, args: spec.args, windowsHide: false };
    const spawnOpts = {
      stdio: ["pipe", "pipe", "pipe"],
      env: spec.env,
    };
    if (launchCmd.windowsHide) spawnOpts.windowsHide = true;
    if (spec.cwd) spawnOpts.cwd = spec.cwd;
    if (this.spawnFn === spawn && process.platform !== "win32") {
      spawnOpts.detached = true;
    }
    const child = this.spawnFn(launchCmd.cmd, launchCmd.args, spawnOpts);
    if (spawnOpts.detached) child._detachedProcessGroup = true;
    this.proc = child;
    let initFailed = false;

    const errRl = readline.createInterface({ input: child.stderr });
    errRl.on("line", (line) => this._pushStderr(line));

    const outRl = readline.createInterface({ input: child.stdout });
    this.rl = outRl;
    outRl.on("line", (line) => this._handleStdoutLine(line));

    child.on("error", (err) => {
      this.lastError = err.message;
      this._pushStderr(`spawn error: ${err.message}`);
    });

    child.on("exit", (code, signal) => {
      child._exited = true;
      errRl.close();
      outRl.close();
      if (initFailed || (this.proc && this.proc !== child)) {
        return;
      }
      const wasConnected = this.connected;
      this.connected = false;
      this.starting = false;
      if (this.proc === child) this.proc = null;
      for (const [, p] of this.pendingRpc) {
        if (p.timer) clearTimeout(p.timer);
        p.timer = null;
        p.reject(new Error(`${this.providerId} acp exited (code=${code}, signal=${signal})`));
      }
      this.pendingRpc.clear();
      const detachedSessions = [...this.loadedSessions.entries()];
      for (const [, s] of detachedSessions) {
        clearSessionTimers(s);
        s.busy = false;
        s.busyStartedAt = null;
        s.compacting = false;
      }
      this.loadedSessions.clear();
      this.inFlightAttach.clear();
      this.pendingPermissions.clear();
      this.pendingQuestions.clear();
      this._clearStreamCoalesce();
      this.mcpResolver?.revokeProvider?.(this.providerId);
      for (const [sid, s] of detachedSessions) {
        this._emitSessionEvent({
          sessionId: sid,
          type: "session_detached",
          reason: "acp_exited",
          cwd: s?.cwd || "",
        });
      }

      if (!this.shuttingDown && this.isEnabled()) {
        this.lastError = `ACP exited (code=${code}, signal=${signal || "none"})`;
        this.emit("status", this.getStatus());
        if (wasConnected || this.reconnectAttempts < 5) {
          this._scheduleReconnect();
        }
      }
    });

    try {
      const initRes = await this._rpc(
        "initialize",
        {
          protocolVersion: 1,
          clientInfo: { name: "agyremote", version: "0.3.3" },
          clientCapabilities: this.useAntigravityModelState
            ? { elicitation: { form: {} } }
            : {},
        },
        15_000,
      );
      this.agentInfo = initRes?.agentInfo || { name: this.displayName, version: "unknown" };
      this.agentCapabilities = initRes?.agentCapabilities || {};
      this.connected = true;
      this.starting = false;
      this.reconnectAttempts = 0;
      this.lastError = null;
      this.emit("status", this.getStatus());
      return this.getStatus();
    } catch (err) {
      initFailed = true;
      this.starting = false;
      if (this.proc === child) this.proc = null;
      errRl.close();
      outRl.close();
      for (const [id, p] of this.pendingRpc.entries()) {
        if (p.timer) clearTimeout(p.timer);
        p.timer = null;
        this.pendingRpc.delete(id);
        p.reject(err);
      }
      if (!child._exited) {
        this.connected = false;
        this.lastError = err.message;
        try {
          child.stdin?.end();
        } catch {
          // Ignore
        }
        killProcessTree(child, "SIGTERM", { forceAfterMs: 1500 });
        this.emit("status", this.getStatus());
      }
      throw err;
    }
  }

  _scheduleReconnect() {
    if (this.reconnectTimer || this.shuttingDown) return;
    const delays = [1000, 2000, 3000, 5000, 5000];
    const delay = delays[Math.min(this.reconnectAttempts, delays.length - 1)];
    this.reconnectAttempts++;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.shuttingDown) {
        this.ensureStarted().catch(() => {});
      }
    }, delay);
    this.reconnectTimer.unref?.();
  }

  _writeRpc(obj) {
    if (!this.proc?.stdin || this.proc.stdin.destroyed) {
      throw new Error("ACP stdin unavailable");
    }
    this.proc.stdin.write(JSON.stringify(obj) + "\n");
  }

  _hasPendingUserInteraction(sessionId) {
    const counts = this.getSessionPendingCounts(sessionId);
    return counts.pendingPermissionCount > 0 || counts.pendingQuestionCount > 0;
  }

  getSessionPendingCounts(sessionId) {
    if (!sessionId) return { pendingPermissionCount: 0, pendingQuestionCount: 0 };
    let pendingPermissionCount = 0;
    let pendingQuestionCount = 0;
    for (const entry of this.pendingPermissions.values()) {
      if (entry?.sessionId === sessionId) pendingPermissionCount += 1;
    }
    for (const entry of this.pendingQuestions.values()) {
      if (entry?.sessionId === sessionId) pendingQuestionCount += 1;
    }
    return { pendingPermissionCount, pendingQuestionCount };
  }

  _armRpcTimer(entry) {
    if (!entry) return;
    if (entry.timer) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    if (!entry.timeoutMs || entry.timeoutMs <= 0) return;
    if (entry.sliding && entry.sessionId && this._hasPendingUserInteraction(entry.sessionId)) {
      return;
    }
    entry.timer = setTimeout(() => {
      if (entry.sliding && entry.sessionId && this._hasPendingUserInteraction(entry.sessionId)) {
        entry.timer = null;
        return;
      }
      if (this.pendingRpc.get(entry.id) !== entry) return;
      this.pendingRpc.delete(entry.id);
      entry.timer = null;
      const errMsg = entry.sliding
        ? `ACP RPC inactivity timeout calling ${entry.method}`
        : `ACP RPC timeout calling ${entry.method}`;
      entry.reject(new Error(errMsg));
    }, entry.timeoutMs);
    entry.timer.unref?.();
  }

  _touchSessionPromptRpc(sessionId) {
    if (!sessionId) return;
    for (const entry of this.pendingRpc.values()) {
      if (entry.sliding && entry.sessionId === sessionId) {
        this._armRpcTimer(entry);
      }
    }
  }

  _rpc(method, params, timeoutMs = 30_000, options = null) {
    const id = this.nextId++;
    const effectiveTimeoutMs = Number.isFinite(Number(timeoutMs)) ? Math.max(0, Number(timeoutMs)) : 30_000;
    return new Promise((resolve, reject) => {
      const entry = {
        id,
        resolve,
        reject,
        timer: null,
        method,
        timeoutMs: effectiveTimeoutMs,
        sessionId: options?.sessionId || null,
        sliding: Boolean(options?.sliding),
      };
      this.pendingRpc.set(id, entry);
      this._armRpcTimer(entry);
      try {
        this._writeRpc({ jsonrpc: "2.0", id, method, params });
      } catch (err) {
        if (entry.timer) {
          clearTimeout(entry.timer);
          entry.timer = null;
        }
        this.pendingRpc.delete(id);
        reject(err);
      }
    });
  }

  _notify(method, params) {
    this._writeRpc({ jsonrpc: "2.0", method, params });
  }

  _handleStdoutLine(line) {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      this._pushStderr(`Malformed ACP stdout: ${trimmed.slice(0, 120)}`);
      return;
    }

    if (msg.id !== undefined && !msg.method) {
      const pending = this.pendingRpc.get(msg.id);
      if (!pending) return;
      this.pendingRpc.delete(msg.id);
      if (pending.timer) {
        clearTimeout(pending.timer);
        pending.timer = null;
      }
      if (msg.error) {
        const err = new Error(msg.error.message || `ACP error (${msg.error.code})`);
        err.rpcCode = msg.error.code;
        pending.reject(err);
      } else {
        pending.resolve(msg.result);
      }
      return;
    }

    if (msg.id !== undefined && typeof msg.method === "string") {
      this._handleServerRequest(msg);
      return;
    }

    if (msg.method === "session/update" && msg.params?.sessionId) {
      this._handleSessionUpdate(msg.params.sessionId, msg.params.update);
    } else if (msg.params?.sessionId) {
      this._touchSessionPromptRpc(msg.params.sessionId);
    }
  }

  setSessionPermissionPolicy(sessionId, policy) {
    if (!sessionId) return null;
    if (!policy) {
      this.sessionPermissionPolicies.delete(sessionId);
      return null;
    }
    const norm = normalizePermissionPolicy(policy);
    if (!norm) {
      this.sessionPermissionPolicies.delete(sessionId);
      return null;
    }
    this.sessionPermissionPolicies.set(sessionId, norm);
    return norm;
  }

  _handleServerRequest(msg) {
    try {
      this._handleServerRequestInternal(msg);
    } finally {
      if (msg?.params?.sessionId) {
        this._touchSessionPromptRpc(msg.params.sessionId);
      }
    }
  }

  _handleServerRequestInternal(msg) {
    const { id, method, params } = msg;

    if (method === "session/request_permission") {
      const sessionId = params?.sessionId;
      const toolCall = params?.toolCall || {};
      const options = Array.isArray(params?.options) ? params.options : [];
      const cfg = this.getConfig();
      const session = this.loadedSessions.get(sessionId);
      const policyOverride = this.sessionPermissionPolicies.get(sessionId) || null;
      const title = toolCall.title || toolCall.name || "Permission requested";
      const command =
        toolCall.args?.CommandLine ||
        toolCall.args?.command ||
        toolCall.args?.cmd ||
        toolCall.rawInput?.CommandLine ||
        toolCall.rawInput?.command ||
        toolCall.title ||
        "";

      const isAllowlistOverride = policyOverride?.permissions === "allowlist";
      const allowOpt =
        options.find((o) => o.kind === "allow_once") ||
        options.find((o) => o.kind?.startsWith("allow")) ||
        (policyOverride && policyOverride.permissions !== "ask" ? options[0] : null) ||
        null;
      const rejectOpt =
        options.find((o) => o.kind === "reject_once") ||
        options.find((o) => o.kind?.startsWith("reject")) ||
        null;

      const replyAllow = (rule) => {
        if (!allowOpt) return false;
        this._writeRpc({
          jsonrpc: "2.0",
          id,
          result: { outcome: { outcome: "selected", optionId: allowOpt.optionId } },
        });
        this._emitSessionEvent({
          sessionId,
          type: "permission_auto_approved",
          rule,
          toolCallId: toolCall.toolCallId,
          title,
          command,
        });
        return true;
      };

      const replyDeny = (rule) => {
        this._writeRpc({
          jsonrpc: "2.0",
          id,
          result: {
            outcome: rejectOpt ? { outcome: "selected", optionId: rejectOpt.optionId } : { outcome: "cancelled" },
          },
        });
        this._emitSessionEvent({
          sessionId,
          type: "permission_auto_denied",
          rule,
          toolCallId: toolCall.toolCallId,
          title,
          command,
        });
      };

      if (policyOverride?.permissions === "allow") {
        if (!replyAllow("run(allow)")) {
          replyDeny("run(allow)");
        }
        return;
      }
      if (policyOverride?.permissions === "deny") {
        replyDeny("run(deny)");
        return;
      }

      const effectiveTarget = session?.modelState ? computeEffectiveAcpTarget(session.modelState) : null;
      const isPlanApproval = isPlanApprovalRequest(toolCall, options);
      const isPlanMode = Boolean(
        effectiveTarget?.mode === "plan" ||
          session?.modelState?.userMode === "plan",
      );
      const isTurboMode =
        !isAllowlistOverride &&
        Boolean(
          !isPlanApproval &&
            !isPlanMode &&
            (session?.modelState?.userMode === "turbo" ||
              (!session?.modelState && cfg.defaultMode === "turbo")),
        );
      const matchedRule = isPlanApproval
        ? null
        : isTurboMode
          ? "mode(turbo)"
          : matchesAllowlist(toolCall, cfg.allowlist, session?.cwd || "");
      let planPhaseBlocked = false;
      if (matchedRule && isPlanMode) {
        const tcName = toolCall.name || "";
        const tcKind = toolCall.kind || "";
        const mutating =
          tcName === "edit_file" ||
          tcName === "write_file" ||
          tcName === "run_command" ||
          tcKind === "edit" ||
          tcKind === "write" ||
          tcKind === "execute";
        if (mutating) {
          let insideBrain = false;
          if (tcName === "edit_file" || tcName === "write_file" || tcKind === "edit" || tcKind === "write") {
            const brainDir = getBrainSessionDir(sessionId, { geminiRoot: this.geminiRoot });
            const rawTarget = String(
              toolCall.args?.Path || toolCall.rawInput?.Path || toolCall.locations?.[0]?.path || "",
            ).trim();
            if (brainDir && rawTarget) {
              const resolvedTarget = path.resolve(session?.cwd || ".", rawTarget);
              const resolvedBrain = path.resolve(brainDir);
              if (isWithinDir(resolvedTarget, resolvedBrain)) {
                insideBrain = true;
              }
            }
          }
          if (!insideBrain) planPhaseBlocked = true;
        }
      }
      if (matchedRule && !planPhaseBlocked && replyAllow(matchedRule)) {
        return;
      }
      if (isAllowlistOverride) {
        replyDeny("run(allowlist)");
        return;
      }

      const requestId = crypto.randomUUID();
      const entry = {
        requestId,
        rpcId: id,
        sessionId,
        toolCall,
        options,
        createdAt: Date.now(),
      };
      this.pendingPermissions.set(requestId, entry);
      if (session) {
        session.pendingPermissions.set(requestId, entry);
      }
      this._emitSessionEvent({
        sessionId,
        type: "permission_request",
        request: {
          requestId,
          sessionId,
          toolCallId: toolCall.toolCallId,
          title,
          command,
          kind: toolCall.kind || "other",
          options,
        },
      });
      return;
    }

    if (method === "elicitation/create") {
      if (params?.mode && params.mode !== "form") {
        this._writeRpc({
          jsonrpc: "2.0",
          id,
          error: { code: -32602, message: "Only form elicitation is supported" },
        });
        return;
      }
      if (!params?.sessionId || !params?.requestedSchema || typeof params.requestedSchema !== "object") {
        this._writeRpc({
          jsonrpc: "2.0",
          id,
          error: { code: -32602, message: "Missing sessionId or requestedSchema" },
        });
        return;
      }
      const policyOverride = this.sessionPermissionPolicies.get(params.sessionId) || null;
      if (policyOverride?.questions === "deny") {
        this._writeRpc({
          jsonrpc: "2.0",
          id,
          result: { action: "decline" },
        });
        this._emitSessionEvent({
          sessionId: params.sessionId,
          type: "question_auto_declined",
          rule: "run(deny)",
          toolCallId: params.toolCallId || "",
          message: params.message || "",
        });
        return;
      }
      const qSession = this.loadedSessions.get(params.sessionId);
      const parsedForm = parseElicitationForm(params);
      const { toolName, toolArgsText } = extractElicitationToolContext(qSession, params);
      const requestId = crypto.randomUUID();
      const entry = {
        requestId,
        rpcId: id,
        sessionId: params.sessionId,
        toolCallId: params.toolCallId || "",
        isElicitation: true,
        message: parsedForm.message,
        requestedSchema: params.requestedSchema,
        questions: parsedForm.questions,
        toolName,
        toolArgsText,
      };
      this.pendingQuestions.set(requestId, entry);
      if (qSession) qSession.pendingQuestions?.set(requestId, entry);
      this._emitSessionEvent({
        sessionId: params.sessionId,
        type: "question_request",
        request: serializePendingQuestion(entry),
      });
      return;
    }

    this._pushStderr(
      `Unhandled ACP server request ${method} keys=${Object.keys(params || {}).join(",")}`,
    );
    if (Array.isArray(params?.questions) && params?.sessionId) {
      const policyOverride = this.sessionPermissionPolicies.get(params.sessionId) || null;
      if (policyOverride?.questions === "deny") {
        this._writeRpc({
          jsonrpc: "2.0",
          id,
          error: { code: -32800, message: "Headless run declined interactive question" },
        });
        this._emitSessionEvent({
          sessionId: params.sessionId,
          type: "question_auto_declined",
          rule: "run(deny)",
          toolCallId: params.toolCallId || "",
          message: params.message || "",
        });
        return;
      }
      const qSession = this.loadedSessions.get(params.sessionId);
      const requestId = crypto.randomUUID();
      const entry = {
        requestId,
        rpcId: id,
        sessionId: params.sessionId,
        toolCallId: params.toolCallId || "",
        isElicitation: false,
        message: params.message || "",
        questions: normalizeLegacyQuestions(params.questions),
      };
      this.pendingQuestions.set(requestId, entry);
      if (qSession) qSession.pendingQuestions?.set(requestId, entry);
      this._emitSessionEvent({
        sessionId: params.sessionId,
        type: "question_request",
        request: serializePendingQuestion(entry),
      });
      return;
    }

    this._writeRpc({
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not supported: ${method}` },
    });
  }

  resolvePermission(requestId, { optionId, cancelled = false } = {}) {
    const entry = this.pendingPermissions.get(requestId);
    if (!entry) {
      const err = new Error("Permission request not found or already resolved");
      err.statusCode = 404;
      throw err;
    }
    this.pendingPermissions.delete(requestId);
    const session = this.loadedSessions.get(entry.sessionId);
    session?.pendingPermissions.delete(requestId);

    const outcome =
      cancelled || !optionId
        ? { outcome: "cancelled" }
        : { outcome: "selected", optionId };
    this._writeRpc({
      jsonrpc: "2.0",
      id: entry.rpcId,
      result: { outcome },
    });
    this._touchSessionPromptRpc(entry.sessionId);

    const chosenLabel =
      cancelled || !optionId
        ? "Denied"
        : entry.options.find((o) => o.optionId === optionId)?.name || optionId;
    this._emitSessionEvent({
      sessionId: entry.sessionId,
      type: "permission_resolved",
      requestId,
      decision: chosenLabel,
    });
    return { ok: true, requestId, decision: chosenLabel };
  }

  resolveQuestion(requestId, { action, content, answers, cancelled = false } = {}) {
    const entry = this.pendingQuestions.get(requestId);
    if (!entry) {
      const err = new Error("Question request not found");
      err.statusCode = 404;
      throw err;
    }
    this.pendingQuestions.delete(requestId);
    const session = this.loadedSessions.get(entry.sessionId);
    session?.pendingQuestions?.delete(requestId);

    let effAction = "accept";
    let summaryAnswers = Array.isArray(answers) ? answers.map((a) => String(a ?? "")) : [];
    if (entry.isElicitation) {
      effAction =
        cancelled || action === "cancel"
          ? "cancel"
          : action === "decline"
            ? "decline"
            : "accept";
      if (effAction === "cancel" || effAction === "decline") {
        this._writeRpc({
          jsonrpc: "2.0",
          id: entry.rpcId,
          result: { action: effAction },
        });
        summaryAnswers = ["Skipped"];
      } else {
        const cleanContent = sanitizeElicitationContent(
          entry.requestedSchema,
          content,
          answers,
        );
        this._writeRpc({
          jsonrpc: "2.0",
          id: entry.rpcId,
          result: { action: "accept", content: cleanContent },
        });
        summaryAnswers = formatElicitationSummaryAnswers(
          entry.questions,
          cleanContent,
          "accept",
        );
      }
    } else if (cancelled || action === "cancel" || action === "decline") {
      effAction = action === "decline" ? "decline" : "cancel";
      this._writeRpc({
        jsonrpc: "2.0",
        id: entry.rpcId,
        error: { code: -32800, message: "Cancelled by user" },
      });
      summaryAnswers = ["Skipped"];
    } else {
      this._writeRpc({
        jsonrpc: "2.0",
        id: entry.rpcId,
        result: { answers: summaryAnswers },
      });
    }

    const summaryText =
      summaryAnswers.length > 1
        ? summaryAnswers.map((a, idx) => `Q${idx + 1}: ${a || "Skipped"}`).join(" · ")
        : summaryAnswers[0] || "";
    if (session?.transcript?.messages) {
      let targetBlk = null;
      for (let mi = session.transcript.messages.length - 1; mi >= 0 && !targetBlk; mi--) {
        const m = session.transcript.messages[mi];
        if (m?.role !== "assistant" || !Array.isArray(m.blocks)) continue;
        for (let bi = m.blocks.length - 1; bi >= 0; bi--) {
          const b = m.blocks[bi];
          if (b?.type !== "question") continue;
          if ((entry.toolCallId && b.toolCallId === entry.toolCallId) || (!entry.toolCallId && !b.resolved)) {
            targetBlk = b;
            break;
          }
        }
      }
      if (targetBlk) {
        targetBlk.resolved = true;
        targetBlk.status = effAction === "accept" ? "completed" : "failed";
        targetBlk.answerText = summaryText;
        targetBlk.answers = summaryAnswers;
        if (Array.isArray(targetBlk.questions)) {
          targetBlk.questions.forEach((qItem, idx) => {
            qItem.resolved = true;
            qItem.answerText = summaryAnswers[idx] || summaryText;
          });
        }
      }
    }

    this._touchSessionPromptRpc(entry.sessionId);
    this._emitSessionEvent({
      sessionId: entry.sessionId,
      type: "question_resolved",
      requestId,
      toolCallId: entry.toolCallId || "",
      action: effAction,
      answers: summaryAnswers,
    });
    return { ok: true, requestId, action: effAction, answers: summaryAnswers };
  }

  _handleSessionUpdate(sessionId, update) {
    this._touchSessionPromptRpc(sessionId);
    const session = this.loadedSessions.get(sessionId);
    if (!session) return;
    session.lastActivityAt = Date.now();
    const prevTitle = session.transcript?.title || "";
    const outcome = applySessionUpdate(session.transcript, update, { cwd: session.cwd });
    if (
      outcome.type === "session_info" &&
      isGenericSessionTitle(session.transcript?.title) &&
      !isGenericSessionTitle(prevTitle)
    ) {
      session.transcript.title = prevTitle;
    }
    if (outcome.type === "config") {
      this._cacheCatalogFromConfigOptions(session.transcript.configOptions);
    }

    if (session.replaying) return;

    if (session.busy) {
      if (
        session._turnFirstTokenAt === null &&
        (outcome.type === "thinking" || outcome.type === "prose" || outcome.type === "tool")
      ) {
        session._turnFirstTokenAt = Date.now();
      }
      if (outcome.type === "tool") {
        session._turnHadToolCall = true;
        session._lastAcpToolAt = Date.now();
      }
    }

    const msgs = session.transcript.messages;
    const tailMessage = msgs.length ? msgs[msgs.length - 1] : null;
    let tailPatch = null;
    if (
      (outcome.type === "thinking" || outcome.type === "prose") &&
      outcome.messageId &&
      outcome.blockIndex >= 0
    ) {
      if (outcome.isNewBlock) {
        tailPatch = {
          op: "set_block",
          messageId: outcome.messageId,
          blockIndex: outcome.blockIndex,
          blockCount: outcome.blockCount,
          block:
            outcome.type === "thinking"
              ? { type: "thinking", text: outcome.delta }
              : { type: "prose", markdown: outcome.delta },
        };
      } else {
        tailPatch = {
          op: "append_text",
          messageId: outcome.messageId,
          blockIndex: outcome.blockIndex,
          blockCount: outcome.blockCount,
          blockType: outcome.type,
          prevLen: outcome.prevLen,
          text: outcome.delta,
        };
      }
    } else if (outcome.type === "tool" && outcome.block && outcome.blockIndex >= 0 && outcome.messageId) {
      tailPatch = {
        op: "set_block",
        messageId: outcome.messageId,
        blockIndex: outcome.blockIndex,
        blockCount: outcome.blockCount,
        block: structuredClone(outcome.block),
      };
    }
    const rawToolName = String(outcome.toolCall?.name || "").toLowerCase();
    const rawToolTitle = String(outcome.toolCall?.title || "").toLowerCase();
    const isSwarmTool =
      outcome.type === "tool" &&
      (rawToolName === "swarm" ||
        rawToolName === "post_message" ||
        rawToolName === "read_board" ||
        rawToolName === "swarm_wait" ||
        /\bswarm\b/.test(rawToolName) ||
        /\bswarm\b/.test(rawToolTitle));
    this._emitSessionEvent({
      sessionId,
      type: "session_update",
      updateKind: outcome.type,
      edited: Boolean(outcome.edited),
      ...(isSwarmTool ? { swarmTool: true } : {}),
      ...(rawToolName ? { toolName: rawToolName } : {}),
      tailMessage,
      ...(tailPatch ? { tailPatch } : {}),
      messageCount: msgs.length,
      ...(outcome.mode === "checklist" ? { liveChecklist: session.transcript.liveChecklist } : {}),
      usage: session.transcript.usage,
      title: session.transcript.title,
      busy: session.busy,
      busyStartedAt: session.busy ? (session.busyStartedAt || null) : null,
      configOptions: outcome.type === "config" ? session.transcript.configOptions : undefined,
      availableCommands: outcome.type === "commands_list" ? session.transcript.availableCommands : undefined,
    });
  }

  _touchLru(sessionId) {
    const s = this.loadedSessions.get(sessionId);
    if (!s) return;
    s.lastActivityAt = Date.now();
    this.loadedSessions.delete(sessionId);
    this.loadedSessions.set(sessionId, s);
  }

  _clearSessionPendingQuestions(sessionId) {
    const session = this.loadedSessions.get(sessionId);
    session?.pendingQuestions?.clear();
    for (const [reqId, entry] of [...this.pendingQuestions.entries()]) {
      if (entry.sessionId === sessionId) {
        this.pendingQuestions.delete(reqId);
      }
    }
  }

  _mcpSessionKey(sessionId) {
    return `${this.providerId}:${sessionId}`;
  }

  _prepareMcpForSession({ sessionKey, cwd, projectId = null } = {}) {
    if (!this.mcpResolver || typeof this.mcpResolver.prepareSessionServers !== "function") {
      return { mcpServers: [], appliedServers: [], omitted: [], fingerprint: "" };
    }
    return this.mcpResolver.prepareSessionServers({
      sessionKey,
      providerId: this.providerId,
      cwd: cwd || "",
      projectId: projectId || null,
      supportsHttp: Boolean(this.agentCapabilities?.mcpCapabilities?.http === true),
      stdioBridgeScriptPath: STDIO_BRIDGE_SCRIPT_PATH,
    });
  }

  _evictSession(sid, session, reason) {
    this._clearStreamCoalesce(sid);
    clearSessionTimers(session);
    this._clearSessionPendingQuestions(sid);
    this.sessionPermissionPolicies.delete(sid);
    this.mcpResolver?.revokeSession?.(this._mcpSessionKey(sid));
    this.loadedSessions.delete(sid);
    if (this.connected) {
      this._rpc("session/close", { sessionId: sid }, 5000).catch(() => {});
    }
    this._emitSessionEvent({
      sessionId: sid,
      type: "session_detached",
      reason,
      cwd: session?.cwd || "",
    });
  }

  _isSessionIdleEvictable(session) {
    return (
      !session.busy &&
      !(session.pendingPermissions?.size > 0) &&
      !(session.pendingQuestions?.size > 0) &&
      !(session.messageQueue?.length > 0)
    );
  }

  _reapIdleSessions(nowMs = Date.now()) {
    if (!this.idleSessionTtlMs) return;
    for (const [sid, session] of [...this.loadedSessions.entries()]) {
      if (this._isSessionIdleEvictable(session) && nowMs - (session.lastActivityAt || 0) >= this.idleSessionTtlMs) {
        this._evictSession(sid, session, "idle_timeout");
      }
    }
  }

  async _evictIfNeeded() {
    while (this.loadedSessions.size >= this.maxLoadedSessions) {
      let evicted = false;
      for (const [sid, session] of this.loadedSessions) {
        if (this._isSessionIdleEvictable(session)) {
          this._evictSession(sid, session, "lru_evicted");
          evicted = true;
          break;
        }
      }
      if (!evicted) break;
    }
  }

  _serializeQueue(session) {
    return (session?.messageQueue || []).map((item) => ({
      id: item.id,
      text: item.text,
      attachmentCount: Array.isArray(item.attachments) ? item.attachments.length : 0,
      displayAttachments: Array.isArray(item.displayAttachments) ? [...item.displayAttachments] : [],
      createdAt: item.createdAt,
    }));
  }

  _emitQueueUpdated(session) {
    if (!session) return;
    this._emitSessionEvent({
      sessionId: session.sessionId,
      type: "queue_updated",
      queuedMessages: this._serializeQueue(session),
    });
  }

  _serializeSessionMeta(session) {
    const dc = session.transcript._diskCursor;
    return {
      sessionId: session.sessionId,
      provider: this.providerId,
      canDelete: Boolean(this.agentCapabilities?.sessionCapabilities?.delete !== undefined),
      canFork: Boolean(this.agentCapabilities?.sessionCapabilities?.fork !== undefined),
      cwd: session.cwd,
      title: session.transcript.title,
      configOptions: session.transcript.configOptions,
      models: session.transcript.models,
      modes: session.transcript.modes,
      tier: session.transcript.tier,
      availableCommands: session.transcript.availableCommands,
      usage: session.transcript.usage,
      liveChecklist: session.transcript.liveChecklist,
      totalMessages: session.transcript.messages.length,
      hasMore: Boolean(dc?.hasMore),
      nextBefore: dc?.nextBefore ?? 0,
      remainingTurns: dc?.remainingTurns ?? 0,
      totalTurns: dc?.totalTurns ?? null,
      busy: session.busy,
      busyStartedAt: session.busy ? (session.busyStartedAt || null) : null,
      compacting: Boolean(session.compacting),
      acpAttached: true,
      modelState: session.modelState || null,
      additionalDirectories: session.additionalDirectories || [],
      pendingPermissions: [...session.pendingPermissions.values()].map((p) => ({
        requestId: p.requestId,
        toolCallId: p.toolCall?.toolCallId,
        title: p.toolCall?.title || p.toolCall?.name || "Permission requested",
        command:
          p.toolCall?.args?.CommandLine ||
          p.toolCall?.args?.command ||
          p.toolCall?.args?.cmd ||
          p.toolCall?.title ||
          "",
        options: p.options,
      })),
      pendingQuestions: [...(session.pendingQuestions?.values() || [])].map(serializePendingQuestion),
      queuedMessages: this._serializeQueue(session),
    };
  }

  _serializeSessionPage(session, { limit = DEFAULT_PAGE_LIMIT, before = null } = {}) {
    const page = sliceTranscriptPage(session.transcript, { limit, before });
    const dc = session.transcript._diskCursor;
    const hasMore = page.hasMore || Boolean(dc?.hasMore);
    const nextBefore = page.startIndex > 0 ? page.startIndex : (dc?.nextBefore ?? 0);
    return {
      ...this._serializeSessionMeta(session),
      ...page,
      hasMore,
      nextBefore,
      remainingTurns: dc?.remainingTurns ?? 0,
    };
  }

  async _setConfigOptionInternal(session, configId, value) {
    const res = await this._rpc(
      "session/set_config_option",
      { sessionId: session.sessionId, configId, value },
      15_000,
    );
    if (Array.isArray(res?.configOptions)) {
      session.transcript.configOptions = res.configOptions;
    }
    return res;
  }

  async _applyEffectiveModelState(
    session,
    modelState,
    { skipIfBusy = false, preferServerDefaultEffort = false } = {},
  ) {
    if (!session || !modelState) return;
    session.modelState = modelState;
    if (skipIfBusy && session.busy) return;
    const target = computeEffectiveAcpTarget(modelState);
    const getVal = (id) =>
      session.transcript.configOptions?.find((o) => o.id === id)?.currentValue;

    if (target.model && getVal("model") !== target.model) {
      await this._setConfigOptionInternal(session, "model", target.model).catch(() => {});
    }

    const thoughtOpt = session.transcript.configOptions?.find((o) => o.id === "thought_level");
    if (preferServerDefaultEffort && target.engine === "single") {
      const serverEffort = thoughtOpt?.currentValue;
      const validVals = Array.isArray(thoughtOpt?.options)
        ? thoughtOpt.options.map((o) => o.value)
        : [];
      if (serverEffort && (!validVals.length || validVals.includes(serverEffort))) {
        const syncedEffort = clampEffortForModel(target.model, serverEffort);
        if (syncedEffort && syncedEffort !== session.modelState.effort) {
          session.modelState = { ...session.modelState, effort: syncedEffort };
        }
      }
    } else if (thoughtOpt && target.effort && Array.isArray(thoughtOpt.options) && thoughtOpt.options.length) {
      const validVals = thoughtOpt.options.map((o) => o.value);
      let chosenEffort = validVals.includes(target.effort) ? target.effort : null;
      if (!chosenEffort && target.effort === "xhigh" && validVals.includes("high")) {
        chosenEffort = "high";
      }
      if (!chosenEffort) {
        chosenEffort = validVals.includes("high") ? "high" : validVals[0];
      }
      if (chosenEffort && chosenEffort !== thoughtOpt.currentValue) {
        await this._setConfigOptionInternal(session, "thought_level", chosenEffort).catch(() => {});
      }
    }

    if (target.mode && getVal("mode") !== target.mode) {
      await this._setConfigOptionInternal(session, "mode", target.mode).catch(() => {});
    }
  }

  async _resolveSessionCwdAndTitle(sessionId, explicitCwd) {
    let resolvedCwd = explicitCwd;
    const cachedMatch = (this._lastSessions || []).find((s) => s.sessionId === sessionId) || null;
    let listTitle =
      cachedMatch && !isGenericSessionTitle(cachedMatch.title)
        ? cachedMatch.title.trim()
        : "Conversation";
    if (!resolvedCwd) {
      const list = await this.listSessions();
      const match = list.find((s) => s.sessionId === sessionId);
      if (match) {
        resolvedCwd = match.cwd;
        if (!isGenericSessionTitle(match.title)) {
          listTitle = match.title.trim();
        }
      } else {
        resolvedCwd = this.getConfig().defaultCwd;
      }
    }
    return { resolvedCwd, listTitle };
  }

  _assertEnabled() {
    if (!this.isEnabled()) {
      const err = new Error(`${this.displayName} is disabled`);
      err.statusCode = 503;
      throw err;
    }
  }

  async getCatalog(cwd = null) {
    if (!this.isEnabled()) {
      return {
        provider: this.providerId,
        enabled: false,
        connected: false,
        configOptions: [],
        capabilities: {},
      };
    }
    const cached = this.getCachedCatalog();
    if (cached?.configOptions?.length) {
      return cached;
    }
    for (const s of this.loadedSessions.values()) {
      if (Array.isArray(s.transcript?.configOptions) && s.transcript.configOptions.length) {
        this._cacheCatalogFromConfigOptions(s.transcript.configOptions);
        return this.getCachedCatalog();
      }
    }
    if (this.providerId === "agy") {
      const cliCat = await this.refreshCliModelsCatalog();
      if (cliCat?.configOptions?.length) {
        return cliCat;
      }
    }
    await this.ensureStarted();
    if (this._catalogPromise) return this._catalogPromise;

    this._catalogPromise = (async () => {
      const targetCwd = cwd || this.getConfig().defaultCwd;
      const res = await this._rpc("session/new", { cwd: targetCwd, mcpServers: [] }, 20_000);
      const configOptions = Array.isArray(res?.configOptions) ? res.configOptions : [];
      this._cacheCatalogFromConfigOptions(configOptions);
      if (res?.sessionId && this.connected) {
        if (this.agentCapabilities?.sessionCapabilities?.delete !== undefined) {
          await this._rpc("session/delete", { sessionId: res.sessionId }, 5000).catch(() => {});
        } else {
          await this._rpc("session/close", { sessionId: res.sessionId }, 5000).catch(() => {});
        }
      }
      return {
        provider: this.providerId,
        enabled: true,
        connected: this.connected,
        configOptions: structuredClone(configOptions),
        ...(this._cachedModelEfforts ? { modelEfforts: structuredClone(this._cachedModelEfforts) } : {}),
        capabilities: this.agentCapabilities || {},
      };
    })();
    try {
      return await this._catalogPromise;
    } finally {
      this._catalogPromise = null;
    }
  }

  async _applyGenericConfigSelections(session, { model, effort, mode } = {}) {
    const findOpt = (catOrId, altId = null) =>
      session.transcript.configOptions?.find(
        (o) => o.category === catOrId || o.id === catOrId || (altId && o.id === altId),
      );
    const modelOpt = findOpt("model");
    if (model && modelOpt && modelOpt.currentValue !== model) {
      await this._setConfigOptionInternal(session, modelOpt.id, model).catch(() => {});
    }
    const effortOpt = findOpt("thought_level", "effort");
    if (effort && effortOpt && effortOpt.currentValue !== effort) {
      await this._setConfigOptionInternal(session, effortOpt.id, effort).catch(() => {});
    }
    const modeOpt = findOpt("mode");
    if (mode && modeOpt && modeOpt.currentValue !== mode) {
      await this._setConfigOptionInternal(session, modeOpt.id, mode).catch(() => {});
    }
    this._cacheCatalogFromConfigOptions(session.transcript.configOptions);
  }

  async listSessions() {
    if (!this.isEnabled()) return [];
    await this.ensureStarted();
    const timeoutMs = this._lastSessions.length ? 5_000 : 12_000;
    try {
      const MAX_PAGES = 20;
      const byKey = new Map();
      const seenCursors = new Set();
      let cursor = null;

      for (let page = 0; page < MAX_PAGES; page++) {
        const params = cursor ? { cursor } : {};
        const res = await this._rpc("session/list", params, timeoutMs);
        const sessions = Array.isArray(res?.sessions) ? res.sessions : [];
        sessions.forEach((s, idx) => {
          if (!s || typeof s !== "object") return;
          const key = s.sessionId || `__p${page}_${idx}`;
          if (!byKey.has(key)) {
            byKey.set(key, { ...s, provider: this.providerId });
          }
        });
        const next =
          typeof res?.nextCursor === "string" && res.nextCursor.trim()
            ? res.nextCursor.trim()
            : null;
        if (!next || !sessions.length || seenCursors.has(next)) {
          break;
        }
        seenCursors.add(next);
        cursor = next;
      }

      const sorted = [...byKey.values()].sort(
        (a, b) => Date.parse(b.updatedAt || 0) - Date.parse(a.updatedAt || 0),
      );
      this._lastSessions = sorted;
      return sorted;
    } catch (err) {
      if (this._lastSessions.length) {
        return this._lastSessions;
      }
      throw err;
    }
  }

  async createSession({ cwd, projectId = null, additionalDirectories = [], model, effort, mode, modelState } = {}) {
    this._assertEnabled();
    await this.ensureStarted();
    const cfg = this.getConfig();
    const targetCwd = cwd || cfg.defaultCwd;
    await this._evictIfNeeded();

    const provisionalKey = `${this.providerId}:pending:${crypto.randomUUID()}`;
    const mcpPrep = this._prepareMcpForSession({
      sessionKey: provisionalKey,
      cwd: targetCwd,
      projectId,
    });

    const params = {
      cwd: targetCwd,
      mcpServers: mcpPrep.mcpServers,
    };
    if (Array.isArray(additionalDirectories) && additionalDirectories.length) {
      params.additionalDirectories = additionalDirectories;
    }

    let res;
    try {
      res = await this._rpc("session/new", params, 20_000);
    } catch (err) {
      this.mcpResolver?.revokeSession?.(provisionalKey);
      throw err;
    }
    const sessionId = res?.sessionId;
    if (!sessionId) {
      this.mcpResolver?.revokeSession?.(provisionalKey);
      throw new Error("ACP session/new did not return a sessionId");
    }
    this.mcpResolver?.rebindSessionKey?.(provisionalKey, this._mcpSessionKey(sessionId));
    const transcript = createTurnTranscript({
      sessionId,
      cwd: targetCwd,
      title: "New conversation",
      provider: this.providerId,
    });
    transcript.configOptions = res.configOptions || [];
    transcript.models = res.models || null;
    transcript.modes = res.modes || null;
    transcript.tier = res._meta?.antigravity?.tier || null;
    this._cacheCatalogFromConfigOptions(transcript.configOptions);

    const session = {
      sessionId,
      cwd: targetCwd,
      mcpProjectId: projectId || null,
      mcpAppliedServers: mcpPrep.appliedServers,
      transcript,
      busy: false,
      busyStartedAt: null,
      compacting: false,
      replaying: false,
      _liveCompactionKeys: new Map(),
      _hadLiveCompactionThisTurn: false,
      _postTurnReconcileTimer: null,
      modelState: null,
      lastActivityAt: Date.now(),
      additionalDirectories: [...additionalDirectories],
      pendingPermissions: new Map(),
      pendingQuestions: new Map(),
      messageQueue: [],
    };
    this.loadedSessions.set(sessionId, session);

    try {
      if (this.useAntigravityModelState) {
        let initialRaw;
        let preferServerDefaultEffort = false;
        if (modelState && typeof modelState === "object") {
          initialRaw = modelState;
        } else {
          const desiredModel = model || cfg.defaultModel;
          const isExplicitOtherModel = Boolean(model) && desiredModel !== cfg.defaultModel;
          preferServerDefaultEffort = isExplicitOtherModel && effort === undefined;
          const desiredEffort =
            effort !== undefined
              ? effort
              : isExplicitOtherModel
                ? getDefaultEffortForModel(desiredModel, this._cachedModelDefaultEfforts)
                : cfg.defaultEffort;
          const desiredMode = mode || cfg.defaultMode;
          initialRaw = {
            kind: isPresetModelId(desiredModel) ? "preset" : "single",
            model: desiredModel,
            effort: desiredEffort,
            userMode: desiredMode,
          };
        }

        const savedState = this.chatModelStore.set(sessionId, initialRaw, {
          defaultCfg: cfg,
          geminiRoot: this.geminiRoot,
          modelDefaultEfforts: this._cachedModelDefaultEfforts,
        });
        await this._applyEffectiveModelState(session, savedState, {
          preferServerDefaultEffort,
        });
        if (session.modelState?.effort !== savedState.effort) {
          this.chatModelStore.set(sessionId, session.modelState, {
            defaultCfg: cfg,
            geminiRoot: this.geminiRoot,
            modelDefaultEfforts: this._cachedModelDefaultEfforts,
          });
        }
      } else {
        await this._applyGenericConfigSelections(session, { model, effort, mode });
      }
    } catch (err) {
      clearSessionTimers(session);
      this._clearSessionPendingQuestions(sessionId);
      this.mcpResolver?.revokeSession?.(this._mcpSessionKey(sessionId));
      this.loadedSessions.delete(sessionId);
      if (this.connected) {
        this._rpc("session/close", { sessionId }, 5000).catch(() => {});
      }
      throw err;
    }

    return this._serializeSessionPage(session, { limit: DEFAULT_PAGE_LIMIT });
  }

  async resumeSession({ sessionId, cwd, projectId = null } = {}) {
    this._assertEnabled();
    await this.ensureStarted();
    const existing = this.loadedSessions.get(sessionId);
    if (existing) {
      this._touchLru(sessionId);
    this.mcpResolver?.touchSession?.(this._mcpSessionKey(sessionId));
      return this._serializeSessionMeta(existing);
    }

    if (this.inFlightAttach.has(sessionId)) {
      await this.inFlightAttach.get(sessionId);
      const after = this.loadedSessions.get(sessionId);
      if (after) return this._serializeSessionMeta(after);
    }

    const p = (async () => {
      const { resolvedCwd, listTitle } = await this._resolveSessionCwdAndTitle(sessionId, cwd);
      await this._evictIfNeeded();

      const diskPage = this.useDiskTranscripts
        ? readTranscriptPageFromDisk(sessionId, {
            cwd: resolvedCwd,
            title: listTitle,
            limit: DEFAULT_PAGE_LIMIT,
            geminiRoot: this.geminiRoot,
          })
        : null;
      const transcript = createTurnTranscript({
        sessionId,
        cwd: resolvedCwd,
        title: diskPage?.title || listTitle,
        provider: this.providerId,
      });
      if (diskPage) {
        transcript.messages = diskPage.messages.map((m) => ({
          ...m,
          attachments: m.attachments ? [...m.attachments] : undefined,
          ...(m.media?.length ? { media: m.media.map((x) => ({ ...x })) } : {}),
          chips: m.chips ? [...m.chips] : undefined,
          blocks: m.blocks ? [...m.blocks] : undefined,
        }));
        transcript.liveChecklist = diskPage.liveChecklist
          ? structuredClone(diskPage.liveChecklist)
          : null;
        transcript.usage = diskPage.usage ? { ...diskPage.usage } : null;
        transcript._diskCursor = {
          nextBefore: diskPage.nextBefore,
          hasMore: Boolean(diskPage.hasMore),
          remainingTurns: diskPage.remainingTurns || 0,
          totalTurns: diskPage.totalTurns || 0,
        };
      }
      void cloneTranscriptForLive;

      const mcpKey = this._mcpSessionKey(sessionId);
      const mcpPrep = this._prepareMcpForSession({
        sessionKey: mcpKey,
        cwd: resolvedCwd,
        projectId,
      });

      const session = {
        sessionId,
        cwd: resolvedCwd,
        mcpProjectId: projectId || null,
        mcpAppliedServers: mcpPrep.appliedServers,
        transcript,
        busy: false,
        busyStartedAt: null,
        compacting: false,
        replaying: false,
        _liveCompactionKeys: new Map(),
        _hadLiveCompactionThisTurn: false,
        _postTurnReconcileTimer: null,
        modelState: null,
        lastActivityAt: Date.now(),
        additionalDirectories: [],
        pendingPermissions: new Map(),
        pendingQuestions: new Map(),
        messageQueue: [],
      };
      this.loadedSessions.set(sessionId, session);

      try {
        const res = await this._rpc(
          "session/resume",
          { sessionId, cwd: resolvedCwd, mcpServers: mcpPrep.mcpServers },
          20_000,
        );
        transcript.configOptions = res.configOptions || [];
        transcript.models = res.models || null;
        transcript.modes = res.modes || null;
        transcript.tier = res._meta?.antigravity?.tier || null;
        this._cacheCatalogFromConfigOptions(transcript.configOptions);
        if (this.useAntigravityModelState) {
          const recalled = this.chatModelStore.resolve(sessionId, diskPage?.modelHints || null, {
            defaultCfg: this.getConfig(),
            geminiRoot: this.geminiRoot,
          });
          await this._applyEffectiveModelState(session, recalled, { skipIfBusy: true });
        }
        await new Promise((r) => setTimeout(r, 100));
        return this._serializeSessionMeta(session);
      } catch (err) {
        clearSessionTimers(session);
        this._clearSessionPendingQuestions(sessionId);
        this.mcpResolver?.revokeSession?.(mcpKey);
        this.loadedSessions.delete(sessionId);
        if (this.connected) {
          this._rpc("session/close", { sessionId }, 5000).catch(() => {});
        }
        throw err;
      }
    })();

    this.inFlightAttach.set(sessionId, p);
    try {
      return await p;
    } finally {
      this.inFlightAttach.delete(sessionId);
    }
  }

  async loadSession({ sessionId, cwd, projectId = null, force = false, limit = DEFAULT_PAGE_LIMIT, preserveMcpOnError = false } = {}) {
    this._assertEnabled();
    await this.ensureStarted();
    const existing = this.loadedSessions.get(sessionId);
    if (existing && !force) {
      this._touchLru(sessionId);
    this.mcpResolver?.touchSession?.(this._mcpSessionKey(sessionId));
      return this._serializeSessionPage(existing, { limit });
    }

    if (this.inFlightAttach.has(sessionId) && !force) {
      await this.inFlightAttach.get(sessionId);
      const after = this.loadedSessions.get(sessionId);
      if (after) return this._serializeSessionPage(after, { limit });
    }

    const p = (async () => {
      const { resolvedCwd, listTitle } = await this._resolveSessionCwdAndTitle(sessionId, cwd);
      await this._evictIfNeeded();
      const diskHintPage = this.useDiskTranscripts
        ? readTranscriptPageFromDisk(sessionId, {
            cwd: resolvedCwd,
            title: listTitle,
            limit: 1,
            geminiRoot: this.geminiRoot,
          })
        : null;
      const transcript = createTurnTranscript({
        sessionId,
        cwd: resolvedCwd,
        title: listTitle,
        provider: this.providerId,
      });
      const mcpKey = this._mcpSessionKey(sessionId);
      const mcpPrep = this._prepareMcpForSession({
        sessionKey: mcpKey,
        cwd: resolvedCwd,
        projectId,
      });
      const session = {
        sessionId,
        cwd: resolvedCwd,
        mcpProjectId: projectId || null,
        mcpAppliedServers: mcpPrep.appliedServers,
        transcript,
        busy: false,
        busyStartedAt: null,
        compacting: false,
        replaying: true,
        _liveCompactionKeys: new Map(),
        _hadLiveCompactionThisTurn: false,
        _postTurnReconcileTimer: null,
        modelState: null,
        lastActivityAt: Date.now(),
        additionalDirectories: [],
        pendingPermissions: new Map(),
        pendingQuestions: new Map(),
        messageQueue: [],
      };
      this.loadedSessions.set(sessionId, session);

      try {
        const res = await this._rpc("session/load", { sessionId, cwd: resolvedCwd, mcpServers: mcpPrep.mcpServers }, 25_000);
        transcript.configOptions = res.configOptions || [];
        transcript.models = res.models || null;
        transcript.modes = res.modes || null;
        transcript.tier = res._meta?.antigravity?.tier || null;
        this._cacheCatalogFromConfigOptions(transcript.configOptions);
        if (this.useAntigravityModelState) {
          const recalled = this.chatModelStore.resolve(sessionId, diskHintPage?.modelHints || null, {
            defaultCfg: this.getConfig(),
            geminiRoot: this.geminiRoot,
          });
          await this._applyEffectiveModelState(session, recalled, { skipIfBusy: true });
        }
        await new Promise((r) => setTimeout(r, 120));
        session.replaying = false;
        return this._serializeSessionPage(session, { limit });
      } catch (err) {
        clearSessionTimers(session);
        this._clearSessionPendingQuestions(sessionId);
        if (!preserveMcpOnError) {
          this.mcpResolver?.revokeSession?.(mcpKey);
        }
        this.loadedSessions.delete(sessionId);
        if (this.connected) {
          this._rpc("session/close", { sessionId }, 5000).catch(() => {});
        }
        throw err;
      }
    })();

    this.inFlightAttach.set(sessionId, p);
    try {
      return await p;
    } finally {
      this.inFlightAttach.delete(sessionId);
    }
  }

  getSessionPage(sessionId, { limit = DEFAULT_PAGE_LIMIT, before = null } = {}) {
    const s = this.loadedSessions.get(sessionId);
    if (!s) return null;
    this._touchLru(sessionId);
    this.mcpResolver?.touchSession?.(this._mcpSessionKey(sessionId));
    return this._serializeSessionPage(s, { limit, before });
  }

  getLoadedSession(sessionId) {
    const s = this.loadedSessions.get(sessionId);
    return s ? this._serializeSessionMeta(s) : null;
  }

  setSessionLocalTitle(sessionId, title) {
    const s = this.loadedSessions.get(sessionId);
    if (!s || !s.transcript || typeof title !== "string" || !title.trim()) return false;
    const next = title.trim();
    if (isGenericSessionTitle(next) && !isGenericSessionTitle(s.transcript.title)) {
      return false;
    }
    s.transcript.title = next;
    return true;
  }

  applyLiveTurnDurations(sessionId, messages = []) {
    const s = this.loadedSessions.get(sessionId);
    if (!s || !Array.isArray(messages) || !messages.length) return messages;
    if (!s._turnDurations) s._turnDurations = new Map();
    if (!s._turnMetrics) s._turnMetrics = new Map();

    const mergeMetricsIntoMsg = (msg, liveInfo) => {
      if (!msg || !liveInfo) return msg;
      let nextMsg = msg;
      let msgChanged = false;
      const durMs = liveInfo.durationMs;
      if (typeof durMs === "number" && durMs > (Number(nextMsg.durationMs) || 0)) {
        nextMsg = { ...nextMsg, durationMs: durMs };
        msgChanged = true;
      }
      const liveTtft = liveInfo.ttftMs;
      if (typeof liveTtft === "number" && liveTtft > 0 && !(Number(nextMsg.ttftMs) > 0)) {
        nextMsg = { ...nextMsg, ttftMs: liveTtft };
        msgChanged = true;
      }
      const existingTm = nextMsg.turnMetrics && typeof nextMsg.turnMetrics === "object" ? nextMsg.turnMetrics : null;
      const liveTm = liveInfo.turnMetrics && typeof liveInfo.turnMetrics === "object" ? liveInfo.turnMetrics : null;
      if (liveTm || (typeof liveTtft === "number" && liveTtft > 0)) {
        const mergedTm = buildCombinedTurnMetrics({
          diskMetrics: existingTm,
          rawUsageMetrics: liveTm,
          ttftMs: existingTm?.ttftMs ?? liveTtft ?? liveTm?.ttftMs ?? null,
          durationMs: nextMsg.durationMs ?? durMs ?? null,
          hadToolCalls: Boolean(existingTm?.hasToolCalls || liveTm?.hasToolCalls),
          opencodeCostDelta: existingTm?.estCostUsd === undefined ? liveTm?.estCostUsd ?? null : null,
        });
        if (mergedTm && JSON.stringify(mergedTm) !== JSON.stringify(existingTm)) {
          nextMsg = { ...nextMsg, turnMetrics: mergedTm };
          msgChanged = true;
        }
      }
      return msgChanged ? nextMsg : msg;
    };

    const out = [...messages];
    let changed = false;

    const pending = !s.busy ? s._lastCompletedTurn : null;
    if (
      pending &&
      ((Number.isFinite(pending.durationMs) && pending.durationMs > 0) ||
        (Number.isFinite(pending.ttftMs) && pending.ttftMs > 0) ||
        pending.turnMetrics)
    ) {
      let lastUserIdx = -1;
      for (let i = out.length - 1; i >= 0; i--) {
        if (out[i]?.role === "user") {
          lastUserIdx = i;
          break;
        }
      }
      let tailAsstIdx = -1;
      for (let i = out.length - 1; i > lastUserIdx; i--) {
        if (out[i]?.role === "assistant") {
          tailAsstIdx = i;
          break;
        }
      }
      if (tailAsstIdx >= 0) {
        const lastUser = lastUserIdx >= 0 ? out[lastUserIdx] : null;
        const tailAsst = out[tailAsstIdx];
        const matchesPendingUser = pending.attachmentOnly
          ? isEmptyPromptUserText(lastUser?.text) && userHasAttachmentsOrMedia(lastUser)
          : !pending.userText || (lastUser?.text || "").trim() === pending.userText;
        if (matchesPendingUser) {
          const tm = /^turn-(\d+)-m-\d+$/.exec(String(tailAsst.id || ""));
          if (tm) {
            const turnIdx = Number(tm[1]);
            if (typeof pending.durationMs === "number" && pending.durationMs > 0) {
              const prev = s._turnDurations.get(turnIdx) || 0;
              s._turnDurations.set(turnIdx, Math.max(prev, pending.durationMs));
            }
            const prevInfo = s._turnMetrics.get(turnIdx) || {};
            s._turnMetrics.set(turnIdx, {
              durationMs: Math.max(prevInfo.durationMs || 0, pending.durationMs || 0) || null,
              ttftMs: prevInfo.ttftMs || pending.ttftMs || null,
              turnMetrics: pending.turnMetrics || prevInfo.turnMetrics || null,
            });
          }
          const updated = mergeMetricsIntoMsg(tailAsst, pending);
          if (updated !== tailAsst) {
            out[tailAsstIdx] = updated;
            changed = true;
          }
        }
      }
    }

    if (s._turnDurations.size || s._turnMetrics.size) {
      const seenTurns = new Set();
      for (let i = out.length - 1; i >= 0; i--) {
        const msg = out[i];
        if (!msg || msg.role !== "assistant") continue;
        const tm = /^turn-(\d+)-m-\d+$/.exec(String(msg.id || ""));
        if (!tm) continue;
        const turnIdx = Number(tm[1]);
        if (seenTurns.has(turnIdx)) continue;
        seenTurns.add(turnIdx);
        const info = s._turnMetrics.get(turnIdx) || {
          durationMs: s._turnDurations.get(turnIdx) || null,
        };
        const updated = mergeMetricsIntoMsg(msg, info);
        if (updated !== msg) {
          out[i] = updated;
          changed = true;
        }
      }
    }

    return changed ? out : messages;
  }

  syncTranscriptFromDiskPage(sessionId, diskPage) {
    const s = this.loadedSessions.get(sessionId);
    if (!s || s.busy || !diskPage || diskPage.source !== "disk") return false;
    const diskMsgs = Array.isArray(diskPage.messages) ? diskPage.messages : [];
    if (!diskMsgs.length) return false;

    if (!isDiskTurnMatchingLive(s.transcript.messages || [], diskMsgs)) {
      // Disk snapshot may be lagging behind a freshly submitted prompt; do not overwrite newer live turns.
      return false;
    }

    s.transcript.messages = this.applyLiveTurnDurations(
      sessionId,
      diskMsgs.map((m) => ({
        ...m,
        attachments: m.attachments ? [...m.attachments] : undefined,
        ...(m.media?.length ? { media: m.media.map((x) => ({ ...x })) } : {}),
        chips: m.chips ? [...m.chips] : undefined,
        blocks: m.blocks ? structuredClone(m.blocks) : undefined,
      })),
    );
    s.transcript._toolIndex?.clear();
    s.transcript._unclaimedDiskTools = [];
    if (diskPage.liveChecklist !== undefined) {
      s.transcript.liveChecklist = diskPage.liveChecklist
        ? structuredClone(diskPage.liveChecklist)
        : null;
    }
    if (diskPage.usage) {
      s.transcript.usage = { ...diskPage.usage };
    }
    s.transcript._diskCursor = {
      nextBefore: diskPage.nextBefore,
      hasMore: Boolean(diskPage.hasMore),
      remainingTurns: diskPage.remainingTurns || 0,
      totalTurns: diskPage.totalTurns || 0,
    };
    return true;
  }

  syncLiveDiskProgress(sessionId, diskPage) {
    const session = this.loadedSessions.get(sessionId);
    if (!session || !session.busy || !diskPage || diskPage.source !== "disk") return false;
    const diskMsgs = Array.isArray(diskPage.messages) ? diskPage.messages : [];
    const msgs = session.transcript?.messages;
    if (!msgs) return false;

    if (!isDiskTurnMatchingLive(msgs, diskMsgs)) {
      return false;
    }

    if (!session._liveCompactionKeys) {
      session._liveCompactionKeys = new Map();
    }

    let compactionChanged = false;
    const turnCompactions = extractTurnCompactionBlocks(diskMsgs).filter((c) => !c.manual);
    if (turnCompactions.length) {
      let lastUserIdx = -1;
      for (let i = msgs.length - 1; i >= 0; i--) {
        if (msgs[i]?.role === "user") {
          lastUserIdx = i;
          break;
        }
      }
      let liveAsst = null;
      for (let i = msgs.length - 1; i > lastUserIdx; i--) {
        if (msgs[i]?.role === "assistant") {
          liveAsst = msgs[i];
          break;
        }
      }

      for (const c of turnCompactions) {
        const key = `${c.timestamp || ""}|${Number(c.oldTokens || 0)}|${Number(c.summaryTokens || 0)}`;
        const existing = session._liveCompactionKeys.get(key);
        if (!existing) {
          if (!liveAsst) {
            liveAsst = {
              id: makeLiveMessageId(),
              role: "assistant",
              modelLabel:
                formatModelIdLabel(diskPage.lastModelId || session.modelState?.model || "") ||
                "Antigravity",
              blocks: [],
            };
            msgs.push(liveAsst);
          }
          if (!Array.isArray(liveAsst.blocks)) liveAsst.blocks = [];
          const block = {
            type: "compaction",
            manual: false,
            oldTokens: Number(c.oldTokens || 0),
            newTokens: Number(c.newTokens || 0),
            newTokensEstimated: Boolean(c.newTokensEstimated),
            summaryTokens: Number(c.summaryTokens || 0),
            timestamp: c.timestamp || null,
          };
          liveAsst.blocks.push(block);
          session._liveCompactionKeys.set(key, { block });
          session._hadLiveCompactionThisTurn = true;
          compactionChanged = true;
        } else if (
          Number(c.newTokens || 0) !== Number(existing.block.newTokens || 0) ||
          Boolean(c.newTokensEstimated) !== Boolean(existing.block.newTokensEstimated)
        ) {
          existing.block.newTokens = Number(c.newTokens || 0);
          existing.block.newTokensEstimated = Boolean(c.newTokensEstimated);
          compactionChanged = true;
        }
      }
    }

    let toolSyncChanged = false;
    const diskTailAsst = findCurrentTurnAssistantMessage(diskMsgs);
    let liveAsst = findCurrentTurnAssistantMessage(msgs);
    const diskTools = countAssistantToolItems(diskTailAsst);
    const liveTools = countAssistantToolItems(liveAsst);
    if (
      diskTailAsst &&
      diskTools > liveTools &&
      Date.now() - Number(session._lastAcpToolAt || 0) >= this.diskToolSyncLagMs
    ) {
      if (!liveAsst) {
        liveAsst = {
          id: makeLiveMessageId(),
          role: "assistant",
          modelLabel:
            diskTailAsst.modelLabel ||
            formatModelIdLabel(diskPage.lastModelId || session.modelState?.model || "") ||
            "Antigravity",
          blocks: [],
        };
        msgs.push(liveAsst);
      }
      const prevBlocks = Array.isArray(liveAsst.blocks) ? liveAsst.blocks : [];
      const prevTail = prevBlocks[prevBlocks.length - 1] || null;
      const nextBlocks = Array.isArray(diskTailAsst.blocks)
        ? structuredClone(diskTailAsst.blocks)
        : [];
      for (const b of prevBlocks) {
        if (b?.type !== "compaction" || b.manual) continue;
        const bKey = `${b.timestamp || ""}|${Number(b.oldTokens || 0)}|${Number(b.summaryTokens || 0)}`;
        const matchIdx = nextBlocks.findIndex(
          (nb) =>
            nb?.type === "compaction" &&
            !nb.manual &&
            `${nb.timestamp || ""}|${Number(nb.oldTokens || 0)}|${Number(nb.summaryTokens || 0)}` === bKey,
        );
        if (matchIdx === -1) {
          nextBlocks.push(structuredClone(b));
        } else {
          session._liveCompactionKeys.set(bKey, { block: nextBlocks[matchIdx] });
        }
      }
      mergeLiveTextTail(nextBlocks, prevTail);
      reconcileDiskSyncedBlocks(session.transcript, prevBlocks, nextBlocks);
      liveAsst.blocks = nextBlocks;
      session._hadLiveDiskToolSync = true;
      toolSyncChanged = true;
    }

    let usageChanged = false;
    const prevSize = Number(session.transcript.usage?.size || 1048576);
    const nextDiskUsage =
      diskPage.usage && Number(diskPage.usage.used) > 0
        ? {
            used: Number(diskPage.usage.used),
            size: Number(diskPage.usage.size) > 0 ? Number(diskPage.usage.size) : prevSize,
          }
        : null;
    if (
      nextDiskUsage &&
      (nextDiskUsage.used !== session.transcript.usage?.used ||
        nextDiskUsage.size !== session.transcript.usage?.size)
    ) {
      session.transcript.usage = nextDiskUsage;
      usageChanged = true;
    }

    if (compactionChanged || toolSyncChanged) {
      this._emitSessionEvent({
        sessionId,
        type: "session_update",
        updateKind: compactionChanged ? "compaction" : "disk_sync",
        tailMessage: msgs.length ? msgs[msgs.length - 1] : null,
        messageCount: msgs.length,
        liveChecklist: session.transcript.liveChecklist,
        usage: session.transcript.usage || null,
        title: session.transcript.title,
        busy: true,
        busyStartedAt: session.busyStartedAt || null,
        compacting: Boolean(session.compacting),
      });
      return true;
    }

    if (usageChanged) {
      this._emitSessionEvent({
        sessionId,
        type: "session_update",
        updateKind: "usage",
        usage: session.transcript.usage || null,
        busy: true,
        busyStartedAt: session.busyStartedAt || null,
        compacting: Boolean(session.compacting),
      });
      return true;
    }

    return false;
  }

  async setSessionModelState(sessionId, patch = {}) {
    if (!this.useAntigravityModelState) {
      const err = new Error("Model state presets are only supported for Antigravity sessions");
      err.statusCode = 400;
      throw err;
    }
    const cfg = this.getConfig();
    const session = this.loadedSessions.get(sessionId) || null;
    const diskPage =
      !session && this.useDiskTranscripts
        ? readTranscriptPageFromDisk(sessionId, {
            cwd: patch.cwd || cfg.defaultCwd,
            limit: 1,
            geminiRoot: this.geminiRoot,
          })
        : null;
    const current =
      session?.modelState ||
      this.chatModelStore.resolve(sessionId, diskPage?.modelHints || null, {
        defaultCfg: cfg,
        geminiRoot: this.geminiRoot,
      });

    const isModelSwitchWithoutExplicitEffort = Boolean(
      typeof patch.model === "string" &&
        patch.model &&
        patch.model !== current.model &&
        patch.effort === undefined,
    );

    let merged;
    if (patch.kind === "orchestrator" || patch.model === "orchestrator") {
      merged = {
        ...patch,
        userMode: patch.userMode ?? patch.mode ?? current.userMode ?? cfg.defaultMode,
      };
    } else if (
      patch.kind === "preset" ||
      (typeof patch.model === "string" && isPresetModelId(patch.model))
    ) {
      merged = {
        kind: "preset",
        model: patch.model || current.model,
        effort: null,
        userMode: patch.userMode ?? patch.mode ?? current.userMode ?? cfg.defaultMode,
      };
    } else if (patch.kind === "single" || (typeof patch.model === "string" && patch.model)) {
      const nextModel = patch.model || current.model;
      const nextEffort =
        patch.effort !== undefined
          ? patch.effort
          : isModelSwitchWithoutExplicitEffort
            ? getDefaultEffortForModel(nextModel, this._cachedModelDefaultEfforts)
            : current.effort || getDefaultEffortForModel(nextModel, this._cachedModelDefaultEfforts);
      merged = {
        kind: "single",
        model: nextModel,
        effort: nextEffort,
        userMode: patch.userMode ?? patch.mode ?? current.userMode ?? cfg.defaultMode,
      };
    } else {
      merged = {
        ...current,
        userMode: patch.userMode ?? patch.mode ?? current.userMode,
        effort: patch.effort !== undefined ? patch.effort : current.effort,
      };
    }

    let saved = this.chatModelStore.set(sessionId, merged, {
      defaultCfg: cfg,
      geminiRoot: this.geminiRoot,
      modelDefaultEfforts: this._cachedModelDefaultEfforts,
    });

    if (session) {
      await this.ensureStarted();
      this._touchLru(sessionId);
    this.mcpResolver?.touchSession?.(this._mcpSessionKey(sessionId));
      await this._applyEffectiveModelState(session, saved, {
        skipIfBusy: true,
        preferServerDefaultEffort: isModelSwitchWithoutExplicitEffort,
      });
      if (session.modelState?.effort !== saved.effort) {
        saved = this.chatModelStore.set(sessionId, session.modelState, {
          defaultCfg: cfg,
          geminiRoot: this.geminiRoot,
          modelDefaultEfforts: this._cachedModelDefaultEfforts,
        });
      }
      const meta = this._serializeSessionMeta(session);
      this._emitSessionEvent({
        sessionId,
        type: "config_updated",
        configOptions: meta.configOptions,
        models: meta.models,
        modes: meta.modes,
        modelState: meta.modelState,
      });
      return {
        modelState: saved,
        configOptions: meta.configOptions,
        meta,
      };
    }

    return {
      modelState: saved,
      configOptions: null,
      meta: null,
    };
  }

  async setConfigOption(sessionId, configId, value) {
    this._assertEnabled();
    await this.ensureStarted();
    const session = this.loadedSessions.get(sessionId);
    if (!session) {
      const err = new Error("Session is not loaded");
      err.statusCode = 404;
      throw err;
    }
    this._touchLru(sessionId);
    this.mcpResolver?.touchSession?.(this._mcpSessionKey(sessionId));

    if (this.useAntigravityModelState) {
      if (configId === "mode") {
        return this.setSessionModelState(sessionId, { userMode: value });
      }
      if (configId === "model") {
        return this.setSessionModelState(sessionId, { model: value });
      }
      if (configId === "thought_level") {
        if (!session.modelState || session.modelState.kind === "single") {
          return this.setSessionModelState(sessionId, { effort: value });
        }
      }
    }

    const matchedOpt = session.transcript.configOptions?.find(
      (o) => o.id === configId || o.category === configId,
    );
    const actualConfigId = matchedOpt?.id || configId;
    await this._setConfigOptionInternal(session, actualConfigId, value);
    this._cacheCatalogFromConfigOptions(session.transcript.configOptions);
    const meta = this._serializeSessionMeta(session);
    this._emitSessionEvent({
      sessionId,
      type: "config_updated",
      configOptions: meta.configOptions,
      models: meta.models,
      modes: meta.modes,
      modelState: meta.modelState,
    });
    return {
      provider: this.providerId,
      configOptions: meta.configOptions,
      modelState: meta.modelState || null,
      meta,
    };
  }

  removeQueuedMessage(sessionId, itemId) {
    const session = this.loadedSessions.get(sessionId);
    if (!session) {
      const err = new Error("Session is not loaded");
      err.statusCode = 404;
      throw err;
    }
    const idx = (session.messageQueue || []).findIndex((x) => x.id === itemId);
    if (idx < 0) {
      const err = new Error("Queued message not found");
      err.statusCode = 404;
      throw err;
    }
    const [removed] = session.messageQueue.splice(idx, 1);
    this._emitQueueUpdated(session);
    return {
      ok: true,
      removed: {
        id: removed.id,
        text: removed.text,
        attachments: removed.attachments,
        displayAttachments: removed.displayAttachments,
      },
      queuedMessages: this._serializeQueue(session),
    };
  }

  clearQueuedMessages(sessionId) {
    const session = this.loadedSessions.get(sessionId);
    if (!session) {
      const err = new Error("Session is not loaded");
      err.statusCode = 404;
      throw err;
    }
    session.messageQueue = [];
    this._emitQueueUpdated(session);
    return { ok: true, queuedMessages: [] };
  }

  async sendQueuedMessageNow(sessionId, itemId) {
    const session = this.loadedSessions.get(sessionId);
    if (!session) {
      const err = new Error("Session is not loaded");
      err.statusCode = 404;
      throw err;
    }
    if (session.busy) {
      const err = new Error("A turn is already in progress for this session");
      err.statusCode = 409;
      throw err;
    }
    const idx = (session.messageQueue || []).findIndex((x) => x.id === itemId);
    if (idx < 0) {
      const err = new Error("Queued message not found");
      err.statusCode = 404;
      throw err;
    }
    const [item] = session.messageQueue.splice(idx, 1);
    this._emitQueueUpdated(session);
    return this.sendPrompt(sessionId, {
      text: item.text,
      attachments: item.attachments,
      handoffEnvelope: item.handoffEnvelope || null,
    });
  }

  async _drainNextQueuedMessage(sessionId) {
    if (this.shuttingDown) return;
    const session = this.loadedSessions.get(sessionId);
    if (!session || session.busy || !session.messageQueue?.length) return;
    const nextItem = session.messageQueue.shift();
    this._emitQueueUpdated(session);
    try {
      await this.sendPrompt(sessionId, {
        text: nextItem.text,
        attachments: nextItem.attachments,
        handoffEnvelope: nextItem.handoffEnvelope || null,
      });
    } catch (err) {
      const msgs = session.transcript?.messages || [];
      this._emitSessionEvent({
        sessionId,
        type: "turn_error",
        error: err?.message || "Failed to send queued message",
        tailMessage: msgs.length ? msgs[msgs.length - 1] : null,
        messageCount: msgs.length,
        modelState: session.modelState,
        busy: Boolean(session.busy),
        busyStartedAt: session.busy ? (session.busyStartedAt || null) : null,
        compacting: Boolean(session.compacting),
      });
    }
  }

  _saveUploadedAttachment(sessionId, rawName, buf) {
    if (!Buffer.isBuffer(buf)) {
      const err = new Error("Invalid attachment buffer");
      err.statusCode = 400;
      throw err;
    }
    if (buf.length > MAX_ATTACHMENT_BYTES) {
      const err = new Error("Attachment must be under 6 MB");
      err.statusCode = 400;
      throw err;
    }
    const cfgDir = getConfigDir(this.configDir ? { configDir: this.configDir } : {});
    const safeSession = String(sessionId || "session")
      .replace(/[^A-Za-z0-9._-]/g, "_")
      .slice(0, 64) || "session";
    const base = path.basename(String(rawName || "attachment"));
    const safeName =
      base.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 80) || "attachment";
    const dir = path.join(cfgDir, "attachments", safeSession);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const dest = path.join(dir, `${crypto.randomUUID().slice(0, 8)}-${safeName}`);
    fs.writeFileSync(dest, buf, { mode: 0o600 });
    return { savedPath: dest, safeName };
  }

  async sendPrompt(
    sessionId,
    { text = "", attachments = [], queueIfBusy = false, handoffEnvelope = null, permissionPolicy = null } = {},
  ) {
    this._assertEnabled();
    await this.ensureStarted();
    const session = this.loadedSessions.get(sessionId);
    if (!session) {
      const err = new Error("Session is not loaded");
      err.statusCode = 404;
      throw err;
    }
    this._touchLru(sessionId);
    this.mcpResolver?.touchSession?.(this._mcpSessionKey(sessionId));

    const trimmed = String(text || "");
    const cleanEnvelope = typeof handoffEnvelope === "string" && handoffEnvelope.trim() ? handoffEnvelope.trim() : null;
    const wireText = cleanEnvelope ? (trimmed ? `${cleanEnvelope}\n\n${trimmed}` : cleanEnvelope) : trimmed;
    const attList = Array.isArray(attachments) ? attachments : [];
    const preparedAttachments = [];
    const displayAttachments = [];
    const displayMedia = [];
    const queueDisplayAttachments = [];

    for (const att of attList) {
      if (att?.kind === "image" && typeof att.data === "string" && att.data.length) {
        const imgBuf = Buffer.from(att.data, "base64");
        if (imgBuf.length > MAX_ATTACHMENT_BYTES) {
          const err = new Error("Attachment must be under 6 MB");
          err.statusCode = 400;
          throw err;
        }
        const imgName = att.name || "image.png";
        preparedAttachments.push({ kind: "image", att });
        displayMedia.push({
          kind: "image",
          mimeType: att.mimeType || "image/png",
          name: imgName,
        });
        queueDisplayAttachments.push(imgName);
      } else if (att?.kind === "file" && att.path) {
        const lbl = att.name || path.basename(att.path);
        preparedAttachments.push({ kind: "workspace_file", att });
        displayAttachments.push(lbl);
        queueDisplayAttachments.push(lbl);
      } else if (att?.kind === "file" && typeof att.text === "string") {
        const buf = Buffer.from(att.text, "utf8");
        if (buf.length > MAX_ATTACHMENT_BYTES) {
          const err = new Error("Attachment must be under 6 MB");
          err.statusCode = 400;
          throw err;
        }
        const lbl = att.name || "attachment.txt";
        preparedAttachments.push({ kind: "uploaded_text", att, buf });
        displayAttachments.push(lbl);
        queueDisplayAttachments.push(lbl);
      } else if (att?.kind === "file" && typeof att.data === "string" && att.data.length) {
        const buf = Buffer.from(att.data, "base64");
        if (buf.length > MAX_ATTACHMENT_BYTES) {
          const err = new Error("Attachment must be under 6 MB");
          err.statusCode = 400;
          throw err;
        }
        const lbl = att.name || "attachment.bin";
        preparedAttachments.push({ kind: "uploaded_binary", att, buf });
        displayAttachments.push(lbl);
        queueDisplayAttachments.push(lbl);
      }
    }

    if (!preparedAttachments.length && !wireText) {
      const err = new Error("Prompt message or attachment is required");
      err.statusCode = 400;
      throw err;
    }

    if (session.busy) {
      if (!queueIfBusy) {
        const err = new Error("A turn is already in progress for this session");
        err.statusCode = 409;
        throw err;
      }
      if (!Array.isArray(session.messageQueue)) session.messageQueue = [];
      if (session.messageQueue.length >= MAX_QUEUED_MESSAGES) {
        const err = new Error("Message queue is full");
        err.statusCode = 409;
        throw err;
      }
      const queueItem = {
        id: crypto.randomUUID(),
        text: trimmed,
        attachments: attList.map((a) => (a && typeof a === "object" ? { ...a } : a)),
        displayAttachments: queueDisplayAttachments,
        handoffEnvelope: cleanEnvelope,
        createdAt: new Date().toISOString(),
      };
      session.messageQueue.push(queueItem);
      this._emitQueueUpdated(session);
      const serializedList = this._serializeQueue(session);
      return {
        ok: true,
        sessionId,
        queued: true,
        queueItem: serializedList[serializedList.length - 1],
        queuedMessages: serializedList,
      };
    }

    const promptBlocks = [];
    for (const item of preparedAttachments) {
      const { att } = item;
      if (item.kind === "image") {
        promptBlocks.push({
          type: "image",
          mimeType: att.mimeType || "image/png",
          data: att.data,
        });
      } else if (item.kind === "workspace_file") {
        promptBlocks.push({
          type: "resource",
          resource: {
            uri: att.path.startsWith("file://") ? att.path : fsPathToFileUri(att.path),
            mimeType: att.mimeType || "text/plain",
            text: typeof att.text === "string" ? att.text : "",
          },
        });
      } else if (item.kind === "uploaded_text") {
        const { savedPath, safeName } = this._saveUploadedAttachment(sessionId, att.name || "attachment.txt", item.buf);
        let inlineText = att.text;
        if (item.buf.length > MAX_INLINE_TEXT_ATTACHMENT_BYTES) {
          const excerpt = item.buf.subarray(0, LARGE_TEXT_EXCERPT_BYTES).toString("utf8");
          inlineText =
            `Attached large text file: ${att.name || safeName} (${item.buf.length} bytes; full file saved to ${savedPath}).\n` +
            `Showing first ${excerpt.length} characters:\n\n${excerpt}\n\n[Truncated inline preview — read ${savedPath} for the complete file]`;
        }
        promptBlocks.push({
          type: "resource",
          resource: {
            uri: fsPathToFileUri(savedPath),
            mimeType: att.mimeType || "text/plain",
            text: inlineText,
          },
        });
      } else if (item.kind === "uploaded_binary") {
        const { savedPath, safeName } = this._saveUploadedAttachment(sessionId, att.name || "attachment.bin", item.buf);
        promptBlocks.push({
          type: "resource",
          resource: {
            uri: fsPathToFileUri(savedPath),
            mimeType: "text/plain",
            text: `Attached file: ${att.name || safeName}\nMIME type: ${att.mimeType || "application/octet-stream"}\nSize: ${item.buf.length} bytes\nSaved path: ${savedPath}\nInspect this file directly with file or shell tools if needed.`,
          },
        });
      }
    }
    if (wireText) {
      promptBlocks.push({ type: "text", text: wireText });
    }

    const isCompactCommand = /^\s*\/compact\b/i.test(trimmed);
    const userMsg = {
      id: makeLiveMessageId(),
      role: "user",
      text: trimmed,
      attachments: displayAttachments,
      ...(displayMedia.length ? { media: displayMedia } : {}),
    };
    clearSessionTimers(session);
    session._liveCompactionKeys = new Map();
    session._hadLiveCompactionThisTurn = false;
    session._hadLiveDiskToolSync = false;
    session._lastAcpToolAt = 0;
    session._turnFirstTokenAt = null;
    session._turnHadToolCall = false;
    session._turnStartCostUsd = Number(session.transcript.usage?.cost?.amount || 0);
    session.transcript._unclaimedDiskTools = [];
    const turnPromptText = trimmed.trim();
    const turnAttachmentOnly =
      !turnPromptText && (displayAttachments.length > 0 || displayMedia.length > 0);
    session.transcript.messages.push(userMsg);
    session.transcript._pendingUserEchoText = wireText || null;
    session.transcript._pendingUserEchoImageCount = displayMedia.length;
    session.busy = true;
    session.busyStartedAt = Date.now();
    session.compacting = isCompactCommand;
    const activePolicy = normalizePermissionPolicy(permissionPolicy);
    if (activePolicy) {
      this.sessionPermissionPolicies.set(sessionId, activePolicy);
    }

    this._emitSessionEvent({
      sessionId,
      type: "session_update",
      updateKind: "user_message",
      tailMessage: userMsg,
      messageCount: session.transcript.messages.length,
      title: session.transcript.title,
      modelState: session.modelState,
      busy: true,
      busyStartedAt: session.busyStartedAt,
      compacting: session.compacting,
    });

    this._rpc("session/prompt", { sessionId, prompt: promptBlocks }, this.promptIdleTimeoutMs, {
      sessionId,
      sliding: true,
    })
      .then((res) => {
        if (activePolicy && this.sessionPermissionPolicies.get(sessionId) === activePolicy) {
          this.sessionPermissionPolicies.delete(sessionId);
        }
        const turnStartedAt = session.busyStartedAt;
        const turnDurationMs =
          typeof turnStartedAt === "number" && turnStartedAt > 0
            ? Math.max(1, Date.now() - turnStartedAt)
            : null;
        const turnTtftMs =
          typeof turnStartedAt === "number" &&
          turnStartedAt > 0 &&
          typeof session._turnFirstTokenAt === "number" &&
          session._turnFirstTokenAt >= turnStartedAt
            ? Math.max(1, session._turnFirstTokenAt - turnStartedAt)
            : null;
        const turnHadTools = Boolean(session._turnHadToolCall);
        const turnStartCost = Number(session._turnStartCostUsd || 0);
        session.busy = false;
        session.busyStartedAt = null;
        session._turnFirstTokenAt = null;
        session._turnHadToolCall = false;
        session.compacting = false;
        session.transcript._pendingUserEchoText = null;
        session.transcript._pendingUserEchoImageCount = 0;
        this._clearSessionPendingQuestions(sessionId);
        if (this.loadedSessions.get(sessionId) !== session) {
          clearSessionTimers(session);
          if (this._pendingRestartAfterIdle && !this.hasBusySessions() && !this.shuttingDown) {
            this._maybeRunPendingRestart();
          }
          return;
        }
        const stopReason = res?.stopReason || "end_turn";
        const hasQueuedNext =
          stopReason !== "cancelled" &&
          Array.isArray(session.messageQueue) &&
          session.messageQueue.length > 0;

        let messagesReconciled = false;
        const pageLimit = Math.max(DEFAULT_PAGE_LIMIT, session.transcript.messages.length + 2);
        const diskPage = this.useDiskTranscripts
          ? readTranscriptPageFromDisk(sessionId, {
              cwd: session.cwd,
              title: session.transcript.title,
              limit: pageLimit,
              geminiRoot: this.geminiRoot,
            })
          : null;
        const diskMatchesLiveTurn = diskPage?.messages?.length
          ? isDiskTurnMatchingLive(session.transcript.messages || [], diskPage.messages)
          : false;
        const prevSize = Number(session.transcript.usage?.size || 1048576);
        const prevCost = session.transcript.usage?.cost || null;
        if (
          diskPage?.usage &&
          Number(diskPage.usage.used) > 0 &&
          (diskMatchesLiveTurn || isCompactCommand || !(session.transcript.usage?.used > 0))
        ) {
          session.transcript.usage = {
            used: Number(diskPage.usage.used),
            size: Number(diskPage.usage.size) > 0 ? Number(diskPage.usage.size) : prevSize,
          };
        } else if (this.useDiskTranscripts || !(session.transcript.usage?.used > 0)) {
          const normResUsage = normalizeUsageObject(res?.usage, prevSize);
          if (normResUsage && normResUsage.used > 0) {
            session.transcript.usage = {
              ...normResUsage,
              ...(prevCost ? { cost: prevCost } : {}),
            };
          }
        }
        const curCostAmt = Number(session.transcript.usage?.cost?.amount || 0);
        const opencodeCostDelta =
          !this.useDiskTranscripts && curCostAmt > turnStartCost ? curCostAmt - turnStartCost : null;
        const turnAsstMsg = findCurrentTurnAssistantMessage(session.transcript.messages || []);
        const diskTailMetrics = extractTailTurnMetricsFromDiskPage(diskPage, session.transcript.messages || []);
        const rawUsageMetrics = extractRawTurnUsage(res?.usage, { hadToolCalls: turnHadTools });
        const turnMetrics = buildCombinedTurnMetrics({
          diskMetrics: diskTailMetrics,
          rawUsageMetrics,
          ttftMs: turnTtftMs,
          durationMs: turnDurationMs,
          hadToolCalls: turnHadTools,
          opencodeCostDelta,
        });
        if (turnAsstMsg) {
          if (turnDurationMs !== null) turnAsstMsg.durationMs = turnDurationMs;
          if (turnTtftMs !== null) turnAsstMsg.ttftMs = turnTtftMs;
          if (turnMetrics) turnAsstMsg.turnMetrics = turnMetrics;
          session._lastCompletedTurn = {
            userText: turnPromptText,
            attachmentOnly: turnAttachmentOnly,
            durationMs: turnDurationMs,
            ttftMs: turnTtftMs,
            turnMetrics,
          };
        }
        if (diskPage?.messages?.length) {
          const hasTailCompaction =
            diskMatchesLiveTurn && extractTurnCompactionBlocks(diskPage.messages).length > 0;
          const diskTailTools = diskMatchesLiveTurn
            ? countAssistantToolItems(findCurrentTurnAssistantMessage(diskPage.messages))
            : 0;
          const liveTailTools = countAssistantToolItems(turnAsstMsg);
          if (
            isCompactCommand ||
            hasTailCompaction ||
            session._hadLiveCompactionThisTurn ||
            session._hadLiveDiskToolSync ||
            diskTailTools > liveTailTools
          ) {
            messagesReconciled = this.syncTranscriptFromDiskPage(sessionId, diskPage);
          }
        }

        const msgs = session.transcript.messages;
        this._emitSessionEvent({
          sessionId,
          type: "turn_done",
          stopReason,
          durationMs: turnDurationMs,
          ttftMs: turnTtftMs,
          turnMetrics,
          title: session.transcript.title,
          usage: session.transcript.usage || null,
          tailMessage: msgs.length ? msgs[msgs.length - 1] : null,
          messageCount: msgs.length,
          messagesReconciled,
          reconciledMessages: messagesReconciled ? msgs : undefined,
          liveChecklist: session.transcript.liveChecklist,
          modelState: session.modelState,
          busy: false,
          busyStartedAt: null,
          compacting: false,
          queuedMessages: this._serializeQueue(session),
        });

        clearSessionTimers(session);
        if (hasQueuedNext && this.loadedSessions.get(sessionId) === session && !this.shuttingDown) {
          queueMicrotask(() => {
            this._drainNextQueuedMessage(sessionId);
          });
          return;
        }
        if (this._pendingRestartAfterIdle && !this.hasBusySessions() && !this.shuttingDown) {
          this._maybeRunPendingRestart();
          return;
        }
        if (
          this.useDiskTranscripts &&
          this.loadedSessions.get(sessionId) === session &&
          !this.shuttingDown
        ) {
          session._postTurnReconcileTimer = setTimeout(() => {
            session._postTurnReconcileTimer = null;
            if (session.busy || this.loadedSessions.get(sessionId) !== session || this.shuttingDown) {
              return;
            }
            const latePage = readTranscriptPageFromDisk(sessionId, {
              cwd: session.cwd,
              title: session.transcript.title,
              limit: Math.max(DEFAULT_PAGE_LIMIT, session.transcript.messages.length + 2),
              geminiRoot: this.geminiRoot,
            });
            if (!latePage?.messages?.length) return;

            const lateMatchesLiveTurn = isDiskTurnMatchingLive(
              session.transcript.messages || [],
              latePage.messages,
            );
            const hasLateCompaction =
              lateMatchesLiveTurn && extractTurnCompactionBlocks(latePage.messages).length > 0;
            const diskTailTools = lateMatchesLiveTurn
              ? countAssistantToolItems(findCurrentTurnAssistantMessage(latePage.messages))
              : 0;
            const liveTailTools = countAssistantToolItems(
              findCurrentTurnAssistantMessage(session.transcript.messages || []),
            );
            const curSize = Number(session.transcript.usage?.size || 1048576);
            const lateUsed = Number(latePage.usage?.used || 0);
            const usageChanged =
              (lateMatchesLiveTurn || isCompactCommand) &&
              lateUsed > 0 &&
              lateUsed !== Number(session.transcript.usage?.used || 0);

            if (
              (hasLateCompaction || isCompactCommand || diskTailTools > liveTailTools) &&
              !messagesReconciled
            ) {
              const didSync = this.syncTranscriptFromDiskPage(sessionId, latePage);
              if (didSync) {
                const updatedMsgs = session.transcript.messages;
                this._emitSessionEvent({
                  sessionId,
                  type: "session_update",
                  updateKind: hasLateCompaction || isCompactCommand ? "compaction" : "disk_sync",
                  tailMessage: updatedMsgs.length ? updatedMsgs[updatedMsgs.length - 1] : null,
                  messageCount: updatedMsgs.length,
                  messagesReconciled: true,
                  reconciledMessages: updatedMsgs,
                  usage: session.transcript.usage || null,
                  busy: false,
                  compacting: false,
                });
                return;
              }
            }

            const lateDiskMetrics = extractTailTurnMetricsFromDiskPage(
              latePage,
              session.transcript.messages || [],
            );
            const curAsst = findCurrentTurnAssistantMessage(session.transcript.messages || []);
            let metricsUpdated = false;
            if (lateDiskMetrics && curAsst) {
              const nextMetrics = buildCombinedTurnMetrics({
                diskMetrics: lateDiskMetrics,
                rawUsageMetrics: curAsst.turnMetrics || null,
                ttftMs: curAsst.ttftMs ?? turnTtftMs,
                durationMs: curAsst.durationMs ?? turnDurationMs,
                hadToolCalls: Boolean(lateDiskMetrics.hasToolCalls || turnHadTools),
              });
              if (nextMetrics && JSON.stringify(nextMetrics) !== JSON.stringify(curAsst.turnMetrics || null)) {
                curAsst.turnMetrics = nextMetrics;
                if (session._lastCompletedTurn) {
                  session._lastCompletedTurn.turnMetrics = nextMetrics;
                }
                metricsUpdated = true;
              }
            }

            if (usageChanged || metricsUpdated) {
              if (usageChanged) {
                session.transcript.usage = {
                  used: lateUsed,
                  size: Number(latePage.usage?.size) > 0 ? Number(latePage.usage.size) : curSize,
                };
              }
              const liveMsgs = session.transcript.messages;
              this._emitSessionEvent({
                sessionId,
                type: "session_update",
                updateKind: metricsUpdated ? "metrics" : "usage",
                ...(metricsUpdated
                  ? {
                      tailMessage: liveMsgs.length ? liveMsgs[liveMsgs.length - 1] : null,
                      messageCount: liveMsgs.length,
                      turnMetrics: curAsst?.turnMetrics || null,
                    }
                  : {}),
                usage: session.transcript.usage,
                busy: false,
                compacting: false,
              });
            }
          }, 400);
          session._postTurnReconcileTimer.unref?.();
        }
      })
      .catch((err) => {
        if (activePolicy && this.sessionPermissionPolicies.get(sessionId) === activePolicy) {
          this.sessionPermissionPolicies.delete(sessionId);
        }
        const turnStartedAt = session.busyStartedAt;
        const turnDurationMs =
          typeof turnStartedAt === "number" && turnStartedAt > 0
            ? Math.max(1, Date.now() - turnStartedAt)
            : null;
        const turnTtftMs =
          typeof turnStartedAt === "number" &&
          turnStartedAt > 0 &&
          typeof session._turnFirstTokenAt === "number" &&
          session._turnFirstTokenAt >= turnStartedAt
            ? Math.max(1, session._turnFirstTokenAt - turnStartedAt)
            : null;
        session.busy = false;
        session.busyStartedAt = null;
        session._turnFirstTokenAt = null;
        session._turnHadToolCall = false;
        session.compacting = false;
        session.transcript._pendingUserEchoText = null;
        session.transcript._pendingUserEchoImageCount = 0;
        if (/timeout/i.test(String(err?.message || "")) && this.connected) {
          try {
            this._notify("session/cancel", { sessionId });
          } catch {
            // Ignore cancel failure after timeout
          }
        }
        for (const [reqId, entry] of [...this.pendingPermissions.entries()]) {
          if (entry.sessionId === sessionId) {
            try {
              this.resolvePermission(reqId, { cancelled: true });
            } catch {
              this.pendingPermissions.delete(reqId);
            }
          }
        }
        session.pendingPermissions?.clear?.();
        for (const [reqId, entry] of [...this.pendingQuestions.entries()]) {
          if (entry.sessionId === sessionId) {
            try {
              this.resolveQuestion(reqId, { cancelled: true });
            } catch {
              this.pendingQuestions.delete(reqId);
            }
          }
        }
        this._clearSessionPendingQuestions(sessionId);
        if (this.loadedSessions.get(sessionId) !== session) {
          clearSessionTimers(session);
          this._maybeRunPendingRestart();
          return;
        }
        const turnAsstMsg = findCurrentTurnAssistantMessage(session.transcript.messages || []);
        const turnMetrics = turnTtftMs !== null ? { ttftMs: Math.round(turnTtftMs) } : null;
        if (turnAsstMsg && (turnDurationMs !== null || turnTtftMs !== null)) {
          if (turnDurationMs !== null) turnAsstMsg.durationMs = turnDurationMs;
          if (turnTtftMs !== null) turnAsstMsg.ttftMs = turnTtftMs;
          if (turnMetrics) turnAsstMsg.turnMetrics = { ...(turnAsstMsg.turnMetrics || {}), ...turnMetrics };
          session._lastCompletedTurn = {
            userText: turnPromptText,
            attachmentOnly: turnAttachmentOnly,
            durationMs: turnDurationMs,
            ttftMs: turnTtftMs,
            turnMetrics: turnAsstMsg.turnMetrics || turnMetrics,
          };
        }
        let messagesReconciled = false;
        if (this.useDiskTranscripts) {
          const diskPage = readTranscriptPageFromDisk(sessionId, {
            cwd: session.cwd,
            title: session.transcript.title,
            limit: Math.max(DEFAULT_PAGE_LIMIT, (session.transcript.messages?.length || 0) + 2),
            geminiRoot: this.geminiRoot,
          });
          if (diskPage?.messages?.length) {
            const diskMatchesLiveTurn = isDiskTurnMatchingLive(
              session.transcript.messages || [],
              diskPage.messages,
            );
            const hasTailCompaction =
              diskMatchesLiveTurn && extractTurnCompactionBlocks(diskPage.messages).length > 0;
            const diskTailTools = diskMatchesLiveTurn
              ? countAssistantToolItems(findCurrentTurnAssistantMessage(diskPage.messages))
              : 0;
            const liveTailTools = countAssistantToolItems(turnAsstMsg);
            if (
              hasTailCompaction ||
              session._hadLiveCompactionThisTurn ||
              session._hadLiveDiskToolSync ||
              diskTailTools > liveTailTools
            ) {
              messagesReconciled = this.syncTranscriptFromDiskPage(sessionId, diskPage);
            }
          }
        }
        const msgs = session.transcript.messages;
        this._emitSessionEvent({
          sessionId,
          type: "turn_error",
          error: err.message,
          durationMs: turnDurationMs,
          ttftMs: turnTtftMs,
          turnMetrics: turnAsstMsg?.turnMetrics || turnMetrics,
          title: session.transcript.title,
          tailMessage: msgs.length ? msgs[msgs.length - 1] : null,
          messageCount: msgs.length,
          messagesReconciled,
          reconciledMessages: messagesReconciled ? msgs : undefined,
          modelState: session.modelState,
          busy: false,
          busyStartedAt: null,
          compacting: false,
        });
        this._maybeRunPendingRestart();
      });

    return {
      ok: true,
      sessionId,
      provider: this.providerId,
      userMessage: userMsg,
      messageCount: session.transcript.messages.length,
      busy: true,
      busyStartedAt: session.busyStartedAt,
      compacting: session.compacting,
    };
  }

  _cancelPendingSessionInteractions(sessionId, session = null) {
    const sess = session || this.loadedSessions.get(sessionId);
    for (const [reqId, entry] of [...this.pendingPermissions.entries()]) {
      if (entry.sessionId === sessionId) {
        try {
          this.resolvePermission(reqId, { cancelled: true });
        } catch {
          this.pendingPermissions.delete(reqId);
          sess?.pendingPermissions?.delete(reqId);
          this._emitSessionEvent({
            sessionId,
            type: "permission_resolved",
            requestId: reqId,
            decision: "Denied",
          });
        }
      }
    }
    sess?.pendingPermissions?.clear?.();
    for (const [reqId, entry] of [...this.pendingQuestions.entries()]) {
      if (entry.sessionId === sessionId) {
        try {
          this.resolveQuestion(reqId, { cancelled: true });
        } catch {
          this.pendingQuestions.delete(reqId);
          sess?.pendingQuestions?.delete(reqId);
        }
      }
    }
  }

  async cancelTurn(sessionId) {
    this._assertEnabled();
    await this.ensureStarted();
    const session = this.loadedSessions.get(sessionId);
    this._notify("session/cancel", { sessionId });
    this._cancelPendingSessionInteractions(sessionId, session);
    if (session) {
      this._emitSessionEvent({
        sessionId,
        type: "turn_cancelling",
        busy: session.busy,
      });
    }
    return { ok: true };
  }

  async closeSession(sessionId, { cancelIfBusy = false } = {}) {
    this.sessionPermissionPolicies.delete(sessionId);
    const existing = this.loadedSessions.get(sessionId);
    if (existing) {
      if (Array.isArray(existing.messageQueue) && existing.messageQueue.length) {
        existing.messageQueue = [];
        this._emitQueueUpdated(existing);
      }
      if (
        cancelIfBusy &&
        (existing.busy ||
          existing.pendingPermissions?.size > 0 ||
          existing.pendingQuestions?.size > 0) &&
        this.connected
      ) {
        await this.cancelTurn(sessionId).catch(() => {});
      }
      this._cancelPendingSessionInteractions(sessionId, existing);
      clearSessionTimers(existing);
      this._clearStreamCoalesce(sessionId);
      this._clearSessionPendingQuestions(sessionId);
      existing.busy = false;
      existing.busyStartedAt = null;
      this.loadedSessions.delete(sessionId);
      this._emitSessionEvent({
        sessionId,
        type: "session_detached",
        reason: "closed",
        cwd: existing.cwd || "",
      });
    } else {
      this._clearSessionPendingQuestions(sessionId);
    }
    if (this.connected && (existing || !cancelIfBusy)) {
      await this._rpc("session/close", { sessionId }, 5000).catch(() => {});
    }
    this.mcpResolver?.revokeSession?.(this._mcpSessionKey(sessionId));
    return { ok: true };
  }

  async deleteSession(sessionId) {
    this._assertEnabled();
    await this.ensureStarted();
    if (this.agentCapabilities?.sessionCapabilities?.delete === undefined) {
      const err = new Error(`Delete is not supported by ${this.displayName}`);
      err.statusCode = 400;
      throw err;
    }
    await this._rpc("session/delete", { sessionId }, 15_000);
    const existing = this.loadedSessions.get(sessionId);
    clearSessionTimers(existing);
    for (const [reqId, entry] of [...this.pendingPermissions.entries()]) {
      if (entry.sessionId === sessionId) {
        this.pendingPermissions.delete(reqId);
      }
    }
    this._clearSessionPendingQuestions(sessionId);
    this.mcpResolver?.revokeSession?.(this._mcpSessionKey(sessionId));
    this.loadedSessions.delete(sessionId);
    this._lastSessions = this._lastSessions.filter((s) => s.sessionId !== sessionId);
    this._emitSessionEvent({
      sessionId,
      type: "session_deleted",
    });
    return { ok: true, sessionId, provider: this.providerId };
  }

  async forkSession({ sessionId, cwd, projectId = null } = {}) {
    this._assertEnabled();
    await this.ensureStarted();
    if (this.agentCapabilities?.sessionCapabilities?.fork === undefined) {
      const err = new Error(`Fork is not supported by ${this.displayName}`);
      err.statusCode = 400;
      throw err;
    }

    const { resolvedCwd, listTitle } = await this._resolveSessionCwdAndTitle(sessionId, cwd);
    await this._evictIfNeeded();

    const provisionalKey = `${this.providerId}:pending:${crypto.randomUUID()}`;
    const mcpPrep = this._prepareMcpForSession({
      sessionKey: provisionalKey,
      cwd: resolvedCwd,
      projectId,
    });

    let res;
    try {
      res = await this._rpc(
        "session/fork",
        { sessionId, cwd: resolvedCwd, mcpServers: mcpPrep.mcpServers },
        20_000,
      );
    } catch (err) {
      this.mcpResolver?.revokeSession?.(provisionalKey);
      if (/cannot fork empty session/i.test(String(err?.message || ""))) {
        const cleanErr = new Error("Cannot fork an empty conversation");
        cleanErr.statusCode = 400;
        throw cleanErr;
      }
      throw err;
    }

    const newSessionId = res?.sessionId;
    if (!newSessionId) {
      this.mcpResolver?.revokeSession?.(provisionalKey);
      throw new Error("ACP session/fork did not return a sessionId");
    }
    this.mcpResolver?.rebindSessionKey?.(provisionalKey, this._mcpSessionKey(newSessionId));

    const forkTitle =
      typeof res.title === "string" && res.title.trim()
        ? res.title.trim()
        : listTitle && listTitle !== "New conversation" && !/\(fork\)$/i.test(listTitle)
          ? `${listTitle} (fork)`
          : listTitle || "Forked conversation";
    const forkConfigOptions = Array.isArray(res.configOptions) ? res.configOptions : [];
    const forkModels = res.models || null;
    const forkModes = res.modes || null;
    const forkTier = res._meta?.antigravity?.tier || null;

    const transcript = createTurnTranscript({
      sessionId: newSessionId,
      cwd: resolvedCwd,
      title: forkTitle,
      provider: this.providerId,
    });
    transcript.configOptions = forkConfigOptions;
    transcript.models = forkModels;
    transcript.modes = forkModes;
    transcript.tier = forkTier;
    this._cacheCatalogFromConfigOptions(transcript.configOptions);

    const session = {
      sessionId: newSessionId,
      cwd: resolvedCwd,
      mcpProjectId: projectId || null,
      mcpAppliedServers: mcpPrep.appliedServers,
      transcript,
      busy: false,
      busyStartedAt: null,
      compacting: false,
      replaying: false,
      _liveCompactionKeys: new Map(),
      _hadLiveCompactionThisTurn: false,
      _postTurnReconcileTimer: null,
      modelState: null,
      lastActivityAt: Date.now(),
      additionalDirectories: [],
      pendingPermissions: new Map(),
      pendingQuestions: new Map(),
      messageQueue: [],
    };
    this.loadedSessions.set(newSessionId, session);

    if (this.agentCapabilities?.loadSession !== false) {
      try {
        await this.loadSession({
          sessionId: newSessionId,
          cwd: resolvedCwd,
          projectId,
          force: true,
          limit: DEFAULT_PAGE_LIMIT,
          preserveMcpOnError: true,
        });
        const reloaded = this.loadedSessions.get(newSessionId);
        if (reloaded) {
          if (!reloaded.transcript.configOptions?.length && forkConfigOptions.length) {
            reloaded.transcript.configOptions = forkConfigOptions;
            this._cacheCatalogFromConfigOptions(forkConfigOptions);
          }
          if (!reloaded.transcript.models && forkModels) reloaded.transcript.models = forkModels;
          if (!reloaded.transcript.modes && forkModes) reloaded.transcript.modes = forkModes;
          if (!reloaded.transcript.tier && forkTier) reloaded.transcript.tier = forkTier;
          if (!reloaded.transcript.title || reloaded.transcript.title === "Conversation") {
            reloaded.transcript.title = forkTitle;
          }
          const page = this._serializeSessionPage(reloaded, { limit: DEFAULT_PAGE_LIMIT });
          return {
            ...page,
            forkMode: "native",
            forkedFromSessionId: sessionId,
            provider: this.providerId,
          };
        }
      } catch {
        this.loadedSessions.set(newSessionId, session);
      }
    }

    return {
      ...this._serializeSessionPage(session, { limit: DEFAULT_PAGE_LIMIT }),
      forkMode: "native",
      forkedFromSessionId: sessionId,
      provider: this.providerId,
    };
  }

  async shutdown({ keepAlive = false } = {}) {
    this._pendingRestartAfterIdle = false;
    this._clearStreamCoalesce();
    this.sessionPermissionPolicies.clear();
    for (const s of this.loadedSessions.values()) {
      clearSessionTimers(s);
    }
    if (!keepAlive) {
      this.shuttingDown = true;
      if (this.reapTimer) {
        clearInterval(this.reapTimer);
        this.reapTimer = null;
      }
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.proc) {
      const child = this.proc;
      try {
        child.stdin?.end();
      } catch {
        // Ignore
      }
      await new Promise((resolve) => {
        const t = setTimeout(() => {
          killProcessTree(child, "SIGTERM", { forceAfterMs: 1500 });
          resolve();
        }, 1200);
        child.once("exit", () => {
          clearTimeout(t);
          resolve();
        });
      });
      this.proc = null;
    }
    this.mcpResolver?.revokeProvider?.(this.providerId);
    this.connected = false;
  }
}
