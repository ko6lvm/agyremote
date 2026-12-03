import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  computeStepCost,
  computeStepCostExclCache,
  describeRateCard,
  splitModelEffort,
  switchPenaltyUsd,
} from "./pricing.js";
import {
  extractProjectFolderUris,
  isWithinDir,
  normalizeUri,
  parseWorkspaceUris,
  pathLookupKey,
  uriBasename,
  uriToFsPath,
} from "./projects.js";

export const COLLAPSED_PROJECT_PREFIX = "project:";
export const COLLAPSED_GROUP_PREFIX = "collapsed:";
export const UNASSIGNED_PROJECT_FILTER = "__none__";
export const OVERVIEW_WINDOWS = ["30m", "1h", "5h", "24h", "7d"];

const REL_DURATION_RE = /^(\d+)\s*([smhdw])$/i;
const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const LOCAL_ISO_RE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?$/;
const TZ_OFFSET_NO_COLON_RE = /([+-]\d{2})(\d{2})$/;
const MODEL_SETTINGS_CHANGE_RE = /<USER_SETTINGS_CHANGE>[\s\S]*?Model Selection/;
const PLAN_OFF_MARKER = "<SYSTEM_MESSAGE>\nPlan mode is off:";
const PLAN_ON_MARKERS = [
  "<SYSTEM_MESSAGE>\n[plan review]",
  "<SYSTEM_MESSAGE>\nPlan mode is on:",
];

const REL_UNIT_MS = {
  s: 1000,
  m: 60 * 1000,
  h: 3600 * 1000,
  d: 86400 * 1000,
  w: 7 * 86400 * 1000,
};

function roundUsd(v) {
  return Math.round(Number(v || 0) * 1_000_000) / 1_000_000 || 0;
}

function toIsoUtc(ms) {
  return new Date(ms).toISOString().replace(/Z$/, "+00:00");
}

function validateCalendarParts(d, y, m, day, h, min, sec) {
  return (
    Number.isFinite(d.getTime()) &&
    d.getFullYear() === y &&
    d.getMonth() === m - 1 &&
    d.getDate() === day &&
    d.getHours() === h &&
    d.getMinutes() === min &&
    d.getSeconds() === sec
  );
}

/** Parse an ISO-8601 timestamp string into UTC epoch milliseconds (naive strings use local tz). */
export function parseIsoUtc(raw) {
  if (typeof raw !== "string") throw new Error("Invalid timestamp");
  let cleaned = raw.trim();
  if (!cleaned) throw new Error("Empty timestamp");

  let m = DATE_ONLY_RE.exec(cleaned);
  if (m) {
    const [, ys, ms, ds] = m;
    const y = Number(ys);
    const mo = Number(ms);
    const day = Number(ds);
    const d = new Date(y, mo - 1, day, 0, 0, 0, 0);
    if (!validateCalendarParts(d, y, mo, day, 0, 0, 0)) {
      throw new Error(`Invalid date: ${raw}`);
    }
    return d.getTime();
  }

  m = LOCAL_ISO_RE.exec(cleaned);
  if (m) {
    const [, ys, ms, ds, hs, mins, ss, fsStr] = m;
    const y = Number(ys);
    const mo = Number(ms);
    const day = Number(ds);
    const h = Number(hs);
    const min = Number(mins);
    const sec = Number(ss || 0);
    const msPart = fsStr ? Number((fsStr + "000").slice(0, 3)) : 0;
    const d = new Date(y, mo - 1, day, h, min, sec, msPart);
    if (!validateCalendarParts(d, y, mo, day, h, min, sec)) {
      throw new Error(`Invalid timestamp: ${raw}`);
    }
    return d.getTime();
  }

  if (cleaned.endsWith("Z") || cleaned.endsWith("z")) {
    cleaned = cleaned.slice(0, -1) + "+00:00";
  } else {
    cleaned = cleaned.replace(TZ_OFFSET_NO_COLON_RE, "$1:$2");
  }
  const spaceFixed = cleaned.replace(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})/, "$1T$2");
  const parsed = Date.parse(spaceFixed);
  if (!Number.isFinite(parsed)) {
    throw new Error(`Invalid ISO timestamp: ${raw}`);
  }
  return parsed;
}

/** Parse relative ('30m', '1h', '5h', '24h', '7d', '1w') or ISO time expression into UTC ms. */
export function parseSince(expr, nowMs = Date.now()) {
  const ref = Number.isFinite(nowMs) ? nowMs : Date.now();
  const text = String(expr ?? "").trim();
  if (!text) throw new Error("Empty time expression");
  const m = REL_DURATION_RE.exec(text);
  if (m) {
    const amount = Number(m[1]);
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new Error("Relative duration must be positive");
    }
    const unit = m[2].toLowerCase();
    return ref - amount * REL_UNIT_MS[unit];
  }
  return parseIsoUtc(text);
}

function isLegacyAutoSwitch(prevModel, currModel) {
  const prevL = prevModel.toLowerCase();
  const currL = currModel.toLowerCase();
  return (
    (prevL.includes("orchestrator") && currL.includes("worker")) ||
    (prevL.includes("worker") && currL.includes("orchestrator"))
  );
}

function rowHasToolCall(row, toolName) {
  const toolCalls = row?.tool_calls;
  if (!Array.isArray(toolCalls)) return false;
  return toolCalls.some((tc) => tc && typeof tc === "object" && tc.name === toolName);
}

class SwitchStats {
  constructor() {
    this.count = 0;
    this.reUncachedTokens = 0;
    this.penaltyUsd = 0;
  }

  add(tokens, penaltyUsd) {
    this.count += 1;
    this.reUncachedTokens += tokens;
    this.penaltyUsd += penaltyUsd;
  }

  merge(other) {
    this.count += other.count;
    this.reUncachedTokens += other.reUncachedTokens;
    this.penaltyUsd += other.penaltyUsd;
  }

  toFields(prefix) {
    return {
      [`${prefix}_count`]: this.count,
      [`${prefix}_re_uncached_tokens`]: this.reUncachedTokens,
      [`${prefix}_penalty_usd`]: roundUsd(this.penaltyUsd),
    };
  }

  toDetailFields(prefix) {
    return {
      [`${prefix}_count`]: this.count,
      [`${prefix}_penalty_usd`]: roundUsd(this.penaltyUsd),
    };
  }
}

function chooseBucketSeconds(spanSeconds) {
  if (spanSeconds <= 45 * 60) return 120;
  if (spanSeconds <= 3 * 3600) return 300;
  if (spanSeconds <= 8 * 3600) return 900;
  if (spanSeconds <= 36 * 3600) return 3600;
  if (spanSeconds <= 10 * 86400) return 6 * 3600;
  return 86400;
}

function formatBucketLabel(tsMs, bucketSec) {
  const d = new Date(tsMs);
  const pad = (n) => String(n).padStart(2, "0");
  const mmdd = `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  if (bucketSec >= 86400) return mmdd;
  const hhmm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (bucketSec >= 3600) return `${mmdd} ${hhmm}`;
  return hhmm;
}

export function crossStepSignature(step) {
  return [
    step.step_index === null ? "" : step.step_index,
    step.ts_str,
    step.step_type,
    step.input_tokens,
    step.cache_read_tokens,
    step.output_tokens,
    step.raw_model ?? "",
  ].join("\u0000");
}

export function ancestryDepth(cid, metaByCid) {
  let depth = 0;
  let cur = cid;
  const visited = new Set([cur]);
  while (true) {
    const info = metaByCid.get(cur);
    if (!info || !info.parent_id) return depth;
    const nxt = info.parent_id;
    if (visited.has(nxt)) return depth;
    visited.add(nxt);
    cur = nxt;
    depth += 1;
  }
}

/** Deduplicate identical step signatures across chats, preferring root sessions and earlier timestamps. */
export function dedupeRawTranscripts(rawTranscripts, meta) {
  const orderedCids = [...rawTranscripts.keys()].sort((a, b) => {
    const da = ancestryDepth(a, meta);
    const db = ancestryDepth(b, meta);
    if (da !== db) return da - db;
    const ta = rawTranscripts.get(a).firstTsMs ?? Infinity;
    const tb = rawTranscripts.get(b).firstTsMs ?? Infinity;
    if (ta !== tb) return ta - tb;
    return a < b ? -1 : a > b ? 1 : 0;
  });

  const claimed = new Set();
  const deduped = new Map();
  let dropped = 0;

  for (const cid of orderedCids) {
    const tr = rawTranscripts.get(cid);
    const owned = [];
    for (const s of tr.steps) {
      const sig = crossStepSignature(s);
      if (claimed.has(sig)) {
        dropped += 1;
        continue;
      }
      claimed.add(sig);
      owned.push(s);
    }
    if (owned.length === tr.steps.length) {
      deduped.set(cid, tr);
    } else {
      deduped.set(cid, {
        ...tr,
        firstTsMs: owned.length ? owned[0].ts_ms : null,
        lastTsMs: owned.length ? owned[owned.length - 1].ts_ms : null,
        steps: owned,
      });
    }
  }

  return { deduped, dropped };
}

export function resolveRootCid(cid, metaByCid) {
  let cur = cid;
  const visited = new Set([cur]);
  while (true) {
    const info = metaByCid.get(cur);
    if (!info || !info.parent_id) return cur;
    const nxt = info.parent_id;
    if (visited.has(nxt)) return cur;
    visited.add(nxt);
    cur = nxt;
  }
}

function resolveChatProject(cid, metaByCid) {
  const cm = metaByCid.get(cid);
  if (cm && (cm.project_id || cm.project_name)) {
    return [cm.project_id, cm.project_name];
  }
  const rootCid = resolveRootCid(cid, metaByCid);
  if (rootCid !== cid) {
    const rm = metaByCid.get(rootCid);
    if (rm && (rm.project_id || rm.project_name)) {
      return [rm.project_id, rm.project_name];
    }
  }
  return ["", ""];
}

function knownProjectTokens(projectsById, metaByCid) {
  const tokens = new Set();
  for (const pinfo of projectsById.values()) {
    if (pinfo.id) tokens.add(pinfo.id.toLowerCase());
    if (pinfo.name) tokens.add(pinfo.name.toLowerCase());
  }
  for (const cm of metaByCid.values()) {
    if (cm.project_id) tokens.add(cm.project_id.toLowerCase());
    if (cm.project_name) tokens.add(cm.project_name.toLowerCase());
  }
  return tokens;
}

function resolveEffectiveTitle(cid, metaByCid) {
  const cm = metaByCid.get(cid);
  if (cm && cm.title.trim()) return cm.title.trim();
  const rootCid = resolveRootCid(cid, metaByCid);
  if (rootCid !== cid) {
    const rm = metaByCid.get(rootCid);
    if (rm && rm.title.trim()) return rm.title.trim();
  }
  return "";
}

function lookupCollapsedNickname(nicknamesCi, ...keys) {
  if (!nicknamesCi || nicknamesCi.size === 0) return "";
  for (const k of keys) {
    if (k) {
      const nick = nicknamesCi.get(String(k).toLowerCase());
      if (nick) return nick;
    }
  }
  return "";
}

function matchCollapseRule(cid, metaByCid, collapsedRules, knownProjTokens, nicknamesCi) {
  if (!collapsedRules.length) return null;
  const [projId, projName] = resolveChatProject(cid, metaByCid);
  const projIdL = projId.toLowerCase();
  const projNameL = projName.toLowerCase();

  for (const rule of collapsedRules) {
    const rl = rule.toLowerCase();
    if ((projIdL && projIdL === rl) || (projNameL && projNameL === rl)) {
      const nick = lookupCollapsedNickname(nicknamesCi, rule, projName, projId);
      return {
        syntheticCid: `${COLLAPSED_PROJECT_PREFIX}${projId || projName}`,
        displayTitle: nick || projName || projId,
        projectId: projId,
        projectName: projName,
      };
    }
  }

  const title = resolveEffectiveTitle(cid, metaByCid);
  if (title) {
    const titleL = title.toLowerCase();
    for (const rule of collapsedRules) {
      const rl = rule.toLowerCase();
      if (knownProjTokens.has(rl)) continue;
      if (titleL.includes(rl)) {
        const nick = lookupCollapsedNickname(nicknamesCi, rule);
        return {
          syntheticCid: `${COLLAPSED_GROUP_PREFIX}${rule}`,
          displayTitle: nick || rule,
          projectId: projId,
          projectName: projName,
        };
      }
    }
  }
  return null;
}

function matchesProjectFilter(projectId, projectName, projectFilter) {
  const norm = projectFilter.trim();
  if (!norm || norm.toLowerCase() === "all") return true;
  if (norm === UNASSIGNED_PROJECT_FILTER) return !projectId && !projectName;
  const target = norm.toLowerCase();
  return (
    (Boolean(projectId) && projectId.toLowerCase() === target) ||
    (Boolean(projectName) && projectName.toLowerCase() === target)
  );
}

/** Parse one transcript.jsonl file cleanly with rewind, switch/autoswitch, and checkpoint inference. */
export function parseTranscriptFile(cid, filePath, mtimeNs, size) {
  const raw = fs.readFileSync(filePath, "utf8");
  const steps = [];
  let firstTsMs = null;
  let lastTsMs = null;
  let lastModel = null;
  let prevExplicitModel = null;
  let prevPromptTokens = 0;
  let inExecPhase = false;
  let plannerModel = null;
  let sawExitPlan = false;
  let sawEnterPlan = false;
  let sawUserInput = false;
  let sawModelSettingChange = false;
  let branchStates = [];
  let lastTokenStepIndex = null;
  let lastTokenTsMs = null;
  let pendingRewind = null;
  let postRewindExitPlan = false;
  let postRewindEnterPlan = false;
  let postRewindModelSettingChange = false;
  const seen = new Set();

  for (const line of raw.split("\n")) {
    const stripped = line.trim();
    if (!stripped) continue;
    let row;
    try {
      row = JSON.parse(stripped);
    } catch {
      continue;
    }
    if (!row || typeof row !== "object") continue;

    const tsStr = row.created_at;
    if (!tsStr || typeof tsStr !== "string") continue;
    let tsMs;
    try {
      tsMs = parseIsoUtc(tsStr);
    } catch {
      continue;
    }
    if (firstTsMs === null || tsMs < firstTsMs) firstTsMs = tsMs;
    if (lastTsMs === null || tsMs > lastTsMs) lastTsMs = tsMs;

    const stepIdx = row.step_index;
    const isIntStepIdx = Number.isInteger(stepIdx);
    const stepType = String(row.type || "UNKNOWN");
    const contentStr = typeof row.content === "string" ? row.content : "";

    if (stepType === "USER_INPUT") {
      sawUserInput = true;
      const hasModelChange = Boolean(contentStr && MODEL_SETTINGS_CHANGE_RE.test(contentStr));
      if (hasModelChange) sawModelSettingChange = true;
      if (
        isIntStepIdx &&
        lastTokenStepIndex !== null &&
        (lastTokenTsMs === null || tsMs >= lastTokenTsMs)
      ) {
        const anchorFrom = pendingRewind !== null ? pendingRewind[0] : lastTokenStepIndex;
        if (stepIdx < anchorFrom) {
          pendingRewind = [anchorFrom, stepIdx];
          postRewindExitPlan = false;
          postRewindEnterPlan = false;
          postRewindModelSettingChange = hasModelChange;
        } else {
          pendingRewind = null;
        }
      }
    } else if (stepType === "SYSTEM_MESSAGE" && contentStr) {
      if (contentStr.includes(PLAN_OFF_MARKER)) {
        sawExitPlan = true;
        if (pendingRewind !== null) postRewindExitPlan = true;
      }
      if (PLAN_ON_MARKERS.some((marker) => contentStr.includes(marker))) {
        sawEnterPlan = true;
        if (pendingRewind !== null) postRewindEnterPlan = true;
      }
    }

    const rawModel = row.model;
    const inTok = row.input_tokens;
    const cacheTok = row.cache_read_tokens;
    const outTok = row.output_tokens;
    if (inTok == null && cacheTok == null && outTok == null) {
      if (rawModel && pendingRewind === null) {
        lastModel = String(rawModel);
      }
      continue;
    }

    const sig = `${stepIdx ?? "null"}|${stepType}|${tsStr}|${inTok ?? "null"}|${outTok ?? "null"}`;
    if (seen.has(sig)) continue;
    seen.add(sig);

    let rewoundFromStep = null;
    if (pendingRewind !== null) {
      const [fromIdx, uiIdx] = pendingRewind;
      pendingRewind = null;
      if (
        isIntStepIdx &&
        uiIdx < stepIdx &&
        stepIdx <= uiIdx + 4 &&
        (lastTokenTsMs === null || tsMs >= lastTokenTsMs)
      ) {
        rewoundFromStep = fromIdx;
        branchStates = branchStates.filter(([bIdx]) => bIdx < uiIdx);
        if (branchStates.length > 0) {
          const restored = branchStates[branchStates.length - 1][1];
          lastModel = restored.lastModel;
          prevExplicitModel = restored.prevExplicitModel;
          prevPromptTokens = restored.prevPromptTokens;
          inExecPhase = restored.inExecPhase;
          plannerModel = restored.plannerModel;
        } else {
          lastModel = null;
          prevExplicitModel = null;
          prevPromptTokens = 0;
          inExecPhase = false;
          plannerModel = null;
        }
        sawExitPlan = postRewindExitPlan;
        sawEnterPlan = postRewindEnterPlan;
        sawModelSettingChange = postRewindModelSettingChange;
        sawUserInput = true;
      }
    }

    const prevPromptBeforeStep = prevPromptTokens;
    let modelInferred = false;
    let effectiveModel = null;
    if (rawModel) {
      effectiveModel = String(rawModel);
      lastModel = effectiveModel;
    } else if (stepType === "CHECKPOINT" && lastModel) {
      effectiveModel = lastModel;
      modelInferred = true;
    }

    const inI = Number(inTok || 0);
    const cacheI = Number(cacheTok || 0);
    const outI = Number(outTok || 0);

    let switchedFrom = null;
    let autoSwitch = false;
    let reUncached = 0;

    if (rawModel) {
      const rawMStr = String(rawModel);
      const modelChanged = prevExplicitModel !== null && rawMStr !== prevExplicitModel;
      if (modelChanged && prevExplicitModel !== null) {
        switchedFrom = prevExplicitModel;
        if (sawModelSettingChange) {
          autoSwitch = false;
        } else if (sawExitPlan || sawEnterPlan) {
          autoSwitch = true;
        } else if (
          inExecPhase &&
          sawUserInput &&
          (plannerModel === null || rawMStr === plannerModel)
        ) {
          autoSwitch = true;
        } else if (isLegacyAutoSwitch(prevExplicitModel, rawMStr)) {
          autoSwitch = true;
        }
        reUncached = Math.max(0, Math.min(inI, prevPromptTokens - cacheI));
      }

      if (sawModelSettingChange) {
        inExecPhase = false;
        plannerModel = null;
      } else if (sawExitPlan && modelChanged) {
        inExecPhase = true;
        plannerModel = prevExplicitModel;
      } else if (sawEnterPlan || sawUserInput) {
        inExecPhase = false;
      } else if (modelChanged && prevExplicitModel !== null) {
        const prevL = prevExplicitModel.toLowerCase();
        const currL = rawMStr.toLowerCase();
        if (prevL.includes("orchestrator") && currL.includes("worker")) {
          inExecPhase = true;
          plannerModel = prevExplicitModel;
        } else if (prevL.includes("worker") && currL.includes("orchestrator")) {
          inExecPhase = false;
        }
      }

      sawExitPlan = rowHasToolCall(row, "exit_plan_mode");
      sawEnterPlan = rowHasToolCall(row, "enter_plan_mode");
      sawUserInput = false;
      sawModelSettingChange = false;
      prevExplicitModel = rawMStr;
      prevPromptTokens = inI + cacheI;
    } else if (stepType === "CHECKPOINT") {
      prevPromptTokens = outI;
    } else {
      prevPromptTokens = inI + cacheI;
    }

    let rewindReUncached = 0;
    if (rewoundFromStep !== null && switchedFrom === null) {
      rewindReUncached = Math.max(0, Math.min(inI, prevPromptBeforeStep - cacheI));
    }

    steps.push({
      step_index: isIntStepIdx ? stepIdx : null,
      step_type: stepType,
      ts_ms: tsMs,
      ts_str: tsStr,
      raw_model: rawModel ? String(rawModel) : null,
      effective_model: effectiveModel,
      model_inferred: modelInferred,
      input_tokens: inI,
      cache_read_tokens: cacheI,
      output_tokens: outI,
      total_tokens: inI + cacheI + outI,
      switched_from: switchedFrom,
      auto_switch: autoSwitch,
      re_uncached_tokens: reUncached,
      rewound_from_step: rewoundFromStep,
      rewind_re_uncached_tokens: rewindReUncached,
    });

    if (isIntStepIdx) {
      branchStates.push([
        stepIdx,
        { lastModel, prevExplicitModel, prevPromptTokens, inExecPhase, plannerModel },
      ]);
      lastTokenStepIndex = stepIdx;
      lastTokenTsMs = tsMs;
    }
  }

  return { cid, path: filePath, mtimeNs, size, firstTsMs, lastTsMs, steps };
}

function accumulateModelRow(acc, mLabel, effectiveModel, sPool, sRate, step, sUsd) {
  let entry = acc.get(mLabel);
  if (!entry) {
    const [baseModel, effort] = splitModelEffort(effectiveModel);
    entry = {
      model: mLabel,
      base_model: baseModel || mLabel,
      effort,
      family: sRate ? sRate.family : "Untagged / Legacy",
      pool: sPool,
      priced: sRate !== null,
      calls: 0,
      input_tokens: 0,
      cache_read_tokens: 0,
      output_tokens: 0,
      total_tokens: 0,
      cost_usd: 0,
    };
    acc.set(mLabel, entry);
  }
  entry.calls += 1;
  entry.input_tokens += step.input_tokens;
  entry.cache_read_tokens += step.cache_read_tokens;
  entry.output_tokens += step.output_tokens;
  entry.total_tokens += step.total_tokens;
  entry.cost_usd += sUsd;
}

function finalizeModelRows(acc) {
  return [...acc.values()]
    .map((m) => ({ ...m, cost_usd: roundUsd(m.cost_usd) }))
    .sort((a, b) => (b.cost_usd - a.cost_usd) || (b.total_tokens - a.total_tokens));
}

function buildProjectsCatalog(transcriptsMap, metaByCid, projectsById, collapsedSet) {
  const countsByKey = new Map();
  const namesByKey = new Map();

  for (const cid of transcriptsMap.keys()) {
    const [projId, projName] = resolveChatProject(cid, metaByCid);
    const key = projId || projName;
    if (!key) continue;
    countsByKey.set(key, (countsByKey.get(key) || 0) + 1);
    if (!namesByKey.has(key)) namesByKey.set(key, projName || projId);
  }

  const catalog = new Map();
  for (const pinfo of projectsById.values()) {
    const cnt = countsByKey.get(pinfo.id) || 0;
    const isCollapsed = Boolean(
      collapsedSet.has(pinfo.id.toLowerCase()) ||
        (pinfo.name && collapsedSet.has(pinfo.name.toLowerCase())),
    );
    if (pinfo.id === "default-cli-project" && cnt === 0 && !isCollapsed) continue;
    catalog.set(pinfo.id, {
      id: pinfo.id,
      name: pinfo.name,
      collapsed: isCollapsed,
      transcript_count: cnt,
    });
  }

  for (const [key, cnt] of countsByKey.entries()) {
    if (catalog.has(key)) continue;
    const pname = namesByKey.get(key) || key;
    const isCollapsed = Boolean(
      collapsedSet.has(key.toLowerCase()) ||
        (pname && collapsedSet.has(pname.toLowerCase())),
    );
    catalog.set(key, {
      id: key,
      name: pname,
      collapsed: isCollapsed,
      transcript_count: cnt,
    });
  }

  return [...catalog.values()].sort((a, b) => {
    const na = a.name.toLowerCase();
    const nb = b.name.toLowerCase();
    if (na !== nb) return na < nb ? -1 : 1;
    const ia = a.id.toLowerCase();
    const ib = b.id.toLowerCase();
    return ia < ib ? -1 : ia > ib ? 1 : 0;
  });
}

function buildQuotaSummaryObj(cfg) {
  return {
    gemini_5h_cap_usd: cfg.gemini_5h_cap_usd ?? 100.0,
    gemini_weekly_cap_usd: cfg.gemini_weekly_cap_usd ?? 160.0,
    claude_weekly_cap_usd: cfg.claude_weekly_cap_usd ?? null,
    pricing_mode: cfg.pricing_mode || "auto",
    collapsed_projects: [...(cfg.collapsed_projects || [])],
    collapsed_nicknames: { ...(cfg.collapsed_nicknames || {}) },
  };
}

function normalizeUsageCfg(cfg) {
  const c = cfg || {};
  return {
    gemini_5h_cap_usd: c.gemini_5h_cap_usd ?? c.gemini5hCapUsd ?? 100.0,
    gemini_weekly_cap_usd: c.gemini_weekly_cap_usd ?? c.geminiWeeklyCapUsd ?? 160.0,
    claude_weekly_cap_usd: c.claude_weekly_cap_usd ?? c.claudeWeeklyCapUsd ?? null,
    pricing_mode: c.pricing_mode || c.pricingMode || "auto",
    collapsed_projects: Array.isArray(c.collapsed_projects)
      ? c.collapsed_projects
      : Array.isArray(c.collapsedProjects)
        ? c.collapsedProjects
        : [],
    collapsed_nicknames:
      c.collapsed_nicknames && typeof c.collapsed_nicknames === "object"
        ? c.collapsed_nicknames
        : c.collapsedNicknames && typeof c.collapsedNicknames === "object"
          ? c.collapsedNicknames
          : {},
  };
}

/** Read-only incremental scanner over Antigravity transcript logs, SQLite metadata, and project configs. */
export class TranscriptUsageStore {
  constructor({ geminiRoot, projectsDir, chatMetaStore = null, promoteDefaultCliProject = true, readdirSyncFn = null } = {}) {
    const rawRoot = geminiRoot || process.env.AGYREMOTE_GEMINI_ROOT || "";
    this.geminiRoot = rawRoot
      ? path.resolve(rawRoot)
      : path.join(os.homedir(), ".gemini", "antigravity-cli");
    this.projectsDir = projectsDir
      ? path.resolve(projectsDir)
      : path.join(path.dirname(this.geminiRoot), "config", "projects");
    this.chatMetaStore = chatMetaStore || null;
    this.promoteDefaultCliProject = Boolean(promoteDefaultCliProject);
    this._readdirSync = typeof readdirSyncFn === "function" ? readdirSyncFn : fs.readdirSync;
    this._lastScanDiag = null;

    this._projectsById = new Map();
    this._projectByUri = new Map();
    this._projectByPath = new Map();
    this._projectsSig = null;

    this._meta = new Map();
    this._dbSig = null;

    this._rawTranscripts = new Map();
    this._dedupedTranscripts = new Map();
    this._dedupedStepCount = 0;
    this._dedupReady = false;
    this._rawVersion = 0;
  }

  getProjects() {
    return new Map(this._projectsById);
  }

  _matchProjectForUris(uris = []) {
    const primaryPath = uris.length ? uriToFsPath(uris[0]) : "";
    let best = null;
    for (let i = 0; i < uris.length; i++) {
      const u = uris[i];
      const normUri = normalizeUri(u);
      const fsPath = uriToFsPath(u);
      if (
        this.promoteDefaultCliProject &&
        i > 0 &&
        primaryPath &&
        !(fsPath && isWithinDir(fsPath, primaryPath))
      ) {
        continue;
      }
      const info =
        (normUri ? this._projectByUri.get(normUri) : null) ||
        (fsPath ? this._projectByPath.get(pathLookupKey(fsPath)) : null) ||
        null;
      if (!info) continue;
      if (this.promoteDefaultCliProject && info.id === "default-cli-project") continue;
      if (
        !best ||
        (this.promoteDefaultCliProject &&
          fsPath &&
          best.fsPath &&
          fsPath !== best.fsPath &&
          isWithinDir(fsPath, best.fsPath))
      ) {
        best = { info, fsPath };
        if (!this.promoteDefaultCliProject) break;
      }
    }
    return best ? best.info : null;
  }

  _refreshProjects() {
    let entries;
    try {
      entries = fs.readdirSync(this.projectsDir, { withFileTypes: true });
    } catch {
      const changed = this._projectsById.size > 0 || this._projectsSig !== null;
      this._projectsById.clear();
      this._projectByUri.clear();
      this._projectByPath.clear();
      this._projectsSig = null;
      return changed;
    }

    const names = entries
      .filter((ent) => ent.isFile() && ent.name.endsWith(".json"))
      .map((ent) => ent.name)
      .sort();

    const sigParts = [];
    const fileList = [];
    for (const name of names) {
      const full = path.join(this.projectsDir, name);
      try {
        const st = fs.statSync(full, { bigint: true });
        sigParts.push(`${name}:${st.mtimeNs}:${st.size}`);
        fileList.push({ full, name });
      } catch {
        // Ignore vanished file
      }
    }

    const sig = sigParts.join("|");
    if (sig === this._projectsSig) return false;

    const byId = new Map();
    const byUri = new Map();
    const byPath = new Map();

    for (const { full, name } of fileList) {
      let doc;
      try {
        doc = JSON.parse(fs.readFileSync(full, "utf8"));
      } catch {
        continue;
      }
      if (!doc || typeof doc !== "object") continue;
      const pid = String(doc.id || path.basename(name, ".json")).trim();
      if (!pid) continue;
      const pname = String(doc.name || "").trim() || pid;
      const wsUris = extractProjectFolderUris(doc);
      const info = { id: pid, name: pname, workspace_uris: wsUris };
      byId.set(pid, info);
      for (const u of wsUris) {
        byUri.set(u, info);
        const fsPath = uriToFsPath(u);
        const key = fsPath ? pathLookupKey(fsPath) : "";
        if (key) byPath.set(key, info);
      }
    }

    this._projectsById = byId;
    this._projectByUri = byUri;
    this._projectByPath = byPath;
    this._projectsSig = sig;
    return true;
  }

  _refreshMeta(force = false) {
    const dbPath = path.join(this.geminiRoot, "conversation_summaries.db");
    const walPath = `${dbPath}-wal`;

    let dbSt;
    try {
      dbSt = fs.statSync(dbPath, { bigint: true });
    } catch {
      const changed = this._meta.size > 0 || this._dbSig !== null;
      this._meta.clear();
      this._dbSig = null;
      return changed;
    }

    let walSt = null;
    try {
      walSt = fs.statSync(walPath, { bigint: true });
    } catch {
      walSt = null;
    }

    const sig = `${dbSt.mtimeNs}:${dbSt.size}:${walSt?.mtimeNs || 0n}:${walSt?.size || 0n}`;
    if (!force && sig === this._dbSig) return false;

    const rawMeta = new Map();
    let db = null;
    try {
      db = new DatabaseSync(dbPath, { readOnly: true, timeout: 1000 });
      const cols = new Set(
        db
          .prepare("PRAGMA table_info(conversation_summaries)")
          .all()
          .map((r) => String(r.name || "")),
      );
      const hasProjectId = cols.has("project_id");

      const ftsProjectByCid = new Map();
      const hasFts = Boolean(
        db
          .prepare("SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name='conversations_fts'")
          .get(),
      );
      if (hasFts) {
        try {
          const ftsRows = db
            .prepare("SELECT conversation_id, project FROM conversations_fts WHERE project != ''")
            .all();
          for (const fr of ftsRows) {
            const cStr = String(fr.conversation_id || "");
            const pStr = String(fr.project || "").trim();
            if (!cStr || !pStr) continue;
            const prev = ftsProjectByCid.get(cStr);
            if (!prev || (prev === "CLI Project" && pStr !== "CLI Project")) {
              ftsProjectByCid.set(cStr, pStr);
            }
          }
        } catch {
          // Ignore FTS read errors
        }
      }

      const selectSql = hasProjectId
        ? "SELECT conversation_id, title, parent_conversation_id, agent_name, workspace_uris, project_id FROM conversation_summaries"
        : "SELECT conversation_id, title, parent_conversation_id, agent_name, workspace_uris, '' AS project_id FROM conversation_summaries";
      const rows = db.prepare(selectSql).all();

      for (const r of rows) {
        const cid = String(r.conversation_id || "");
        if (!cid) continue;
        const wsStr = String(r.workspace_uris || "");
        const uris = parseWorkspaceUris(wsStr);

        let pid = String(r.project_id || "").trim();
        if (pid === "outside-of-project") pid = "";

        let pname = "";
        const shouldMatchUris =
          (this.promoteDefaultCliProject ? pid === "default-cli-project" || !pid : !pid) &&
          uris.length > 0;
        if (shouldMatchUris) {
          const matchedInfo = this._matchProjectForUris(uris);
          if (matchedInfo) {
            pid = matchedInfo.id;
            pname = matchedInfo.name;
          } else if (this.promoteDefaultCliProject && pid === "default-cli-project") {
            pid = "";
            pname = uriBasename(uris[0]);
          }
        }

        if (!pname && pid) {
          const pinfo = this._projectsById.get(pid);
          if (pinfo) {
            pname = pinfo.name;
          } else if (ftsProjectByCid.has(cid)) {
            pname = ftsProjectByCid.get(cid);
          } else if (uris.length) {
            pname = uriBasename(uris[0]);
          } else {
            pname = pid;
          }
        } else if (!pname && uris.length) {
          pname = uriBasename(uris[0]);
        }

        rawMeta.set(cid, {
          cid,
          title: String(r.title || ""),
          parent_id: String(r.parent_conversation_id || ""),
          agent_name: String(r.agent_name || ""),
          workspace_uris: wsStr,
          project_id: pid,
          project_name: pname,
        });
      }
    } catch {
      return false;
    } finally {
      if (db) {
        try {
          db.close();
        } catch {
          // Ignore close error
        }
      }
    }

    const resolvedMeta = new Map();
    for (const [cid, cm] of rawMeta.entries()) {
      const isGenericCli = this.promoteDefaultCliProject && cm.project_id === "default-cli-project";
      if ((!isGenericCli && (cm.project_id || cm.project_name)) || !cm.parent_id) {
        resolvedMeta.set(cid, cm);
        continue;
      }
      const root = resolveRootCid(cid, rawMeta);
      const rm = rawMeta.get(root);
      const validAnc =
        rm &&
        (!this.promoteDefaultCliProject
          ? Boolean(rm.project_id || rm.project_name)
          : (rm.project_id && rm.project_id !== "default-cli-project") ||
            (rm.project_name && rm.project_name !== "CLI Project"));
      if (validAnc) {
        resolvedMeta.set(cid, {
          ...cm,
          project_id: rm.project_id,
          project_name: rm.project_name,
        });
      } else {
        resolvedMeta.set(cid, cm);
      }
    }

    this._meta = resolvedMeta;
    this._dbSig = sig;
    return true;
  }

  _refreshTranscripts() {
    const brainRoot = path.join(this.geminiRoot, "brain");
    let entries;
    try {
      entries = this._readdirSync(brainRoot, { withFileTypes: true });
    } catch (err) {
      if (err?.code === "ENOENT") {
        const changed = this._rawTranscripts.size > 0;
        this._rawTranscripts.clear();
        this._lastScanDiag = {
          geminiRoot: this.geminiRoot,
          brainRoot,
          brainExists: false,
          brainEntries: 0,
          transcriptCount: 0,
          metaCount: this._meta.size,
          readError: null,
        };
        return changed;
      }
      this._lastScanDiag = {
        geminiRoot: this.geminiRoot,
        brainRoot,
        brainExists: true,
        brainEntries: 0,
        transcriptCount: this._rawTranscripts.size,
        metaCount: this._meta.size,
        readError: String(err?.code || err?.message || "readdir failed").slice(0, 160),
      };
      return false;
    }

    const brainEntries = entries.filter((e) => e?.name && !e.name.startsWith(".")).length;
    const seenCids = new Set();
    let changed = false;

    for (const ent of entries) {
      if (!ent.name || ent.name.startsWith(".")) continue;
      const cid = ent.name;
      const logsDir = path.join(brainRoot, cid, ".system_generated", "logs");
      let logPath = path.join(logsDir, "transcript.jsonl");
      let st;
      try {
        st = fs.statSync(logPath, { bigint: true });
      } catch {
        logPath = path.join(logsDir, "transcript_full.jsonl");
        try {
          st = fs.statSync(logPath, { bigint: true });
        } catch {
          continue;
        }
      }
      if (!st.isFile()) continue;
      seenCids.add(cid);

      const cached = this._rawTranscripts.get(cid);
      if (cached && cached.mtimeNs === st.mtimeNs && cached.size === st.size) {
        continue;
      }
      try {
        this._rawTranscripts.set(cid, parseTranscriptFile(cid, logPath, st.mtimeNs, st.size));
        changed = true;
      } catch {
        // Skip unreadable log
      }
    }

    for (const cid of [...this._rawTranscripts.keys()]) {
      if (!seenCids.has(cid)) {
        this._rawTranscripts.delete(cid);
        changed = true;
      }
    }
    this._lastScanDiag = {
      geminiRoot: this.geminiRoot,
      brainRoot,
      brainExists: true,
      brainEntries,
      transcriptCount: this._rawTranscripts.size,
      metaCount: this._meta.size,
      readError: null,
    };
    return changed;
  }

  _rebuildDeduped() {
    const { deduped, dropped } = dedupeRawTranscripts(this._rawTranscripts, this._meta);
    this._dedupedTranscripts = deduped;
    this._dedupedStepCount = dropped;
  }

  getRawState() {
    const t0 = performance.now();
    const projChanged = this._refreshProjects();
    const metaChanged = this._refreshMeta(projChanged);
    const trChanged = this._refreshTranscripts();
    if (this._rawVersion === 0 || projChanged || metaChanged || trChanged) {
      this._rawVersion += 1;
    }
    const scanMs = Math.round((performance.now() - t0) * 100) / 100;
    return {
      rawTranscripts: this._rawTranscripts,
      meta: this._meta,
      projectsById: this._projectsById,
      usageScan: this._lastScanDiag ? { ...this._lastScanDiag, metaCount: this._meta.size } : null,
      rawVersion: this._rawVersion,
      scanMs,
    };
  }

  refresh() {
    const t0 = performance.now();
    const projChanged = this._refreshProjects();
    const metaChanged = this._refreshMeta(projChanged);
    const trChanged = this._refreshTranscripts();
    if (projChanged || metaChanged || trChanged || this._rawVersion === 0) {
      this._rawVersion += 1;
    }
    if (!this._dedupReady || metaChanged || trChanged) {
      this._rebuildDeduped();
      this._dedupReady = true;
    }
    const scanMs = Math.round((performance.now() - t0) * 100) / 100;
    return {
      transcripts: this._dedupedTranscripts,
      meta: this._meta,
      scanInfo: {
        scan_ms: scanMs,
        scanned_at: toIsoUtc(Date.now()),
        transcript_count: this._dedupedTranscripts.size,
        metadata_count: this._meta.size,
        deduped_steps: this._dedupedStepCount,
      },
    };
  }
}

function getDisplayTitleOverride(store, cid, fallbackTitle) {
  if (!store?.chatMetaStore) return fallbackTitle;
  const cm = store.chatMetaStore.get(cid);
  return cm?.customTitle ? cm.customTitle : fallbackTitle;
}

/** Compute step-filtered token and quota usage over [since, until]. */
export function queryUsage(
  store,
  {
    since = "24h",
    until = null,
    group = "grouped",
    pool = "all",
    project = "all",
    device = "all",
    query = "",
    sortBy = "cost",
    sortDir = "desc",
    config = null,
    nowMs = Date.now(),
  } = {},
) {
  const refNow = Number.isFinite(nowMs) ? nowMs : Date.now();
  const cfg = normalizeUsageCfg(config);
  const cutoffMs = parseSince(since, refNow);
  const upperMs = until ? parseSince(until, refNow) : refNow;
  if (cutoffMs > upperMs) {
    throw new Error("'since' must be earlier than or equal to 'until'");
  }
  if (group !== "grouped" && group !== "flat") {
    throw new Error("group must be 'grouped' or 'flat'");
  }
  if (!["all", "gemini", "claude", "untagged"].includes(pool)) {
    throw new Error("pool must be 'all', 'gemini', 'claude', or 'untagged'");
  }

  const { transcripts, meta, scanInfo } = store.refresh();
  const projectsById = store.getProjects();
  const mode = cfg.pricing_mode;
  const deviceFilter = String(device || "all").trim() || "all";
  const collapsedRules = (cfg.collapsed_projects || []).map((p) => String(p).trim()).filter(Boolean);
  const collapsedSet = new Set(collapsedRules.map((p) => p.toLowerCase()));
  const nicknamesCi = new Map();
  for (const [k, v] of Object.entries(cfg.collapsed_nicknames || {})) {
    const ck = String(k).trim().toLowerCase();
    const cv = String(v).trim();
    if (ck && cv) nicknamesCi.set(ck, cv);
  }
  const knownProjTokens = knownProjectTokens(projectsById, meta);
  const projectsCatalog = buildProjectsCatalog(transcripts, meta, projectsById, collapsedSet);
  const projFilter = String(project || "all").trim() || "all";

  let nodeSyncSummaries = null;
  if (typeof store?.getNodeSyncMetadata === "function") {
    const nodeAcc = new Map();
    for (const metaNode of store.getNodeSyncMetadata() || []) {
      if (!metaNode?.nodeId) continue;
      nodeAcc.set(metaNode.nodeId, {
        node_id: metaNode.nodeId,
        label: metaNode.label || metaNode.nodeId,
        online: Boolean(metaNode.online),
        synced_at: metaNode.syncedAt || null,
        cost_usd: 0,
        cost_excl_cache_usd: 0,
        calls: 0,
        chatsSet: new Set(),
      });
    }
    for (const [cid, tr] of transcripts.entries()) {
      const nid = meta.get(cid)?.node_id || "local";
      const nLabel = meta.get(cid)?.node_label || (nid === "local" ? store.localLabel || "Linux" : nid);
      let entry = nodeAcc.get(nid);
      if (!entry) {
        entry = {
          node_id: nid,
          label: nLabel,
          online: nid === "local",
          synced_at: null,
          cost_usd: 0,
          cost_excl_cache_usd: 0,
          calls: 0,
          chatsSet: new Set(),
        };
        nodeAcc.set(nid, entry);
      }
      for (const s of tr.steps) {
        if (s.ts_ms < cutoffMs || s.ts_ms > upperMs) continue;
        const { pool: sPool, rate: sRate, usd: sUsd } = computeStepCost(
          s.effective_model,
          s.ts_ms,
          s.input_tokens,
          s.cache_read_tokens,
          s.output_tokens,
          mode,
        );
        if (pool !== "all" && sPool !== pool) continue;
        entry.cost_usd += sUsd;
        entry.cost_excl_cache_usd += computeStepCostExclCache(sRate, s.input_tokens, s.output_tokens);
        entry.calls += 1;
        entry.chatsSet.add(cid);
      }
    }
    nodeSyncSummaries = [...nodeAcc.values()].map(({ chatsSet, cost_usd, cost_excl_cache_usd, ...rest }) => ({
      ...rest,
      cost_usd: roundUsd(cost_usd),
      cost_excl_cache_usd: roundUsd(cost_excl_cache_usd),
      chats: chatsSet.size,
    }));
  }

  let childrenByRoot = new Map();
  const collapsedGroupTitle = new Map();
  const collapsedGroupProjects = new Map();

  for (const cid of transcripts.keys()) {
    const cidNodeId = meta.get(cid)?.node_id || "local";
    if (deviceFilter !== "all" && cidNodeId !== deviceFilter) {
      continue;
    }
    const [projId, projName] = resolveChatProject(cid, meta);
    if (projFilter.toLowerCase() !== "all" && !matchesProjectFilter(projId, projName, projFilter)) {
      continue;
    }
    const matched = matchCollapseRule(cid, meta, collapsedRules, knownProjTokens, nicknamesCi);
    let root;
    if (matched) {
      root = matched.syntheticCid;
      if (!collapsedGroupTitle.has(root)) collapsedGroupTitle.set(root, matched.displayTitle);
      if (matched.projectId || matched.projectName) {
        let pairSet = collapsedGroupProjects.get(root);
        if (!pairSet) {
          pairSet = new Map();
          collapsedGroupProjects.set(root, pairSet);
        }
        pairSet.set(`${matched.projectId}\u0000${matched.projectName}`, [
          matched.projectId,
          matched.projectName,
        ]);
      }
    } else {
      root = group === "grouped" ? resolveRootCid(cid, meta) : cid;
    }
    let arr = childrenByRoot.get(root);
    if (!arr) {
      arr = [];
      childrenByRoot.set(root, arr);
    }
    arr.push(cid);
  }

  const collapsedGroupInfo = new Map();
  for (const [root, dispTitle] of collapsedGroupTitle.entries()) {
    const projPairs = collapsedGroupProjects.get(root);
    if (projPairs && projPairs.size === 1) {
      const [onlyPid, onlyPname] = [...projPairs.values()][0];
      collapsedGroupInfo.set(root, [dispTitle, onlyPid, onlyPname]);
    } else {
      collapsedGroupInfo.set(root, [dispTitle, "", ""]);
    }
  }

  const qNorm = String(query || "").trim().toLowerCase();
  if (qNorm) {
    const filtered = new Map();
    for (const [rootCid, memberCids] of childrenByRoot.entries()) {
      const cInfo = collapsedGroupInfo.get(rootCid);
      const parts = [];
      if (cInfo) {
        const [cTitle, cPid, cPname] = cInfo;
        parts.push(rootCid.toLowerCase(), cTitle.toLowerCase(), cPid.toLowerCase(), cPname.toLowerCase());
        for (const cid of memberCids) {
          for (const s of transcripts.get(cid).steps) {
            if (cutoffMs <= s.ts_ms && s.ts_ms <= upperMs && s.effective_model) {
              if (pool === "all" || computeStepCost(s.effective_model, s.ts_ms, 0, 0, 0, mode).pool === pool) {
                parts.push(s.effective_model.toLowerCase());
              }
            }
          }
        }
      } else {
        const rm = meta.get(rootCid);
        const [gPid, gPname] = resolveChatProject(rootCid, meta);
        const rootCustomTitle = getDisplayTitleOverride(store, rootCid, "");
        parts.push(
          rootCid.toLowerCase(),
          (rm ? rm.title : "").toLowerCase(),
          rootCustomTitle.toLowerCase(),
          (rm ? rm.agent_name : "").toLowerCase(),
          (rm ? rm.parent_id : "").toLowerCase(),
          (rm ? rm.workspace_uris : "").toLowerCase(),
          gPid.toLowerCase(),
          gPname.toLowerCase(),
        );
        for (const cid of memberCids) {
          const cm = meta.get(cid);
          const customTitle = getDisplayTitleOverride(store, cid, "");
          parts.push(cid.toLowerCase());
          if (customTitle) parts.push(customTitle.toLowerCase());
          if (cm) {
            parts.push(
              cm.agent_name.toLowerCase(),
              cm.title.toLowerCase(),
              cm.project_name.toLowerCase(),
              cm.project_id.toLowerCase(),
            );
          }
          for (const s of transcripts.get(cid).steps) {
            if (cutoffMs <= s.ts_ms && s.ts_ms <= upperMs && s.effective_model) {
              if (pool === "all" || computeStepCost(s.effective_model, s.ts_ms, 0, 0, 0, mode).pool === pool) {
                parts.push(s.effective_model.toLowerCase());
              }
            }
          }
        }
      }
      if (parts.join(" ").includes(qNorm)) {
        filtered.set(rootCid, memberCids);
      }
    }
    childrenByRoot = filtered;
  }

  let totInput = 0;
  let totCache = 0;
  let totOutput = 0;
  let totCalls = 0;
  let totGeminiCost = 0;
  let totClaudeCost = 0;
  let totGeminiCostExcl = 0;
  let totClaudeCostExcl = 0;
  let totUnpricedTokens = 0;
  let totGeminiTokens = 0;
  let totClaudeTokens = 0;
  let totUntaggedTokens = 0;
  const totSw = new SwitchStats();
  const totAutoSw = new SwitchStats();
  const totRw = new SwitchStats();
  const modelAcc = new Map();

  const cutoffSec = cutoffMs / 1000;
  const upperSec = upperMs / 1000;
  const spanSec = Math.max(60, upperSec - cutoffSec);
  let bucketSec = chooseBucketSeconds(spanSec);
  let nBuckets = Math.max(1, Math.floor((upperSec - cutoffSec + bucketSec - 1) / bucketSec));
  if (nBuckets > 96) {
    bucketSec = Math.max(bucketSec, Math.floor((upperSec - cutoffSec) / 48) + 1);
    nBuckets = Math.max(1, Math.floor((upperSec - cutoffSec + bucketSec - 1) / bucketSec));
  }

  const buckets = Array.from({ length: nBuckets }, (_, idx) => {
    const bStartMs = Math.round((cutoffSec + idx * bucketSec) * 1000);
    const bEndMs = Math.round(Math.min(upperSec, cutoffSec + (idx + 1) * bucketSec) * 1000);
    return {
      index: idx,
      start: toIsoUtc(bStartMs),
      end: toIsoUtc(bEndMs),
      label: formatBucketLabel(bStartMs, bucketSec),
      gemini_cost: 0,
      claude_cost: 0,
      input_tokens: 0,
      cache_read_tokens: 0,
      output_tokens: 0,
      total_tokens: 0,
      calls: 0,
    };
  });

  const groupRows = [];

  for (const [rootCid, memberCids] of childrenByRoot.entries()) {
    const isCollapsedProject = collapsedGroupInfo.has(rootCid);
    let groupFirstTs = null;
    let groupLastActive = null;
    let groupCallsTotal = 0;
    let groupCallsWin = 0;
    let gIn = 0;
    let gCache = 0;
    let gOut = 0;
    let gGemCost = 0;
    let gClaudeCost = 0;
    let gGemExcl = 0;
    let gClaudeExcl = 0;
    let gUnpriced = 0;
    const gSw = new SwitchStats();
    const gAutoSw = new SwitchStats();
    const gRw = new SwitchStats();
    const gModels = new Set();
    const gModelAcc = new Map();
    const subagentEntries = [];

    for (const cid of memberCids) {
      const tr = transcripts.get(cid);
      if (tr.firstTsMs !== null && (groupFirstTs === null || tr.firstTsMs < groupFirstTs)) {
        groupFirstTs = tr.firstTsMs;
      }

      const cStepsAll = tr.steps.filter(
        (s) => pool === "all" || computeStepCost(s.effective_model, s.ts_ms, 0, 0, 0, mode).pool === pool,
      );
      const cStepsWin = cStepsAll.filter((s) => cutoffMs <= s.ts_ms && s.ts_ms <= upperMs);
      groupCallsTotal += cStepsAll.length;
      if (!cStepsWin.length) continue;

      let cIn = 0;
      let cCache = 0;
      let cOut = 0;
      let cGem = 0;
      let cClaude = 0;
      let cGemExcl = 0;
      let cClaudeExcl = 0;
      let cUnpriced = 0;
      const cSw = new SwitchStats();
      const cAutoSw = new SwitchStats();
      const cRw = new SwitchStats();
      const cModels = new Set();
      let cLastTs = null;

      for (const s of cStepsWin) {
        const { pool: sPool, usd: sUsd, rate: sRate } = computeStepCost(
          s.effective_model,
          s.ts_ms,
          s.input_tokens,
          s.cache_read_tokens,
          s.output_tokens,
          mode,
        );
        const sUsdExcl = computeStepCostExclCache(sRate, s.input_tokens, s.output_tokens);
        cIn += s.input_tokens;
        cCache += s.cache_read_tokens;
        cOut += s.output_tokens;
        if (sRate === null) {
          cUnpriced += s.total_tokens;
        } else if (sPool === "gemini") {
          cGem += sUsd;
          cGemExcl += sUsdExcl;
        } else if (sPool === "claude") {
          cClaude += sUsd;
          cClaudeExcl += sUsdExcl;
        }

        if (s.switched_from) {
          const swPen = switchPenaltyUsd(sRate, s.re_uncached_tokens);
          (s.auto_switch ? cAutoSw : cSw).add(s.re_uncached_tokens, swPen);
        }
        if (s.rewound_from_step !== null) {
          const rwPen = switchPenaltyUsd(sRate, s.rewind_re_uncached_tokens);
          cRw.add(s.rewind_re_uncached_tokens, rwPen);
        }

        const mLabel = s.effective_model || `untagged (${s.step_type})`;
        cModels.add(mLabel);
        if (cLastTs === null || s.ts_ms > cLastTs) cLastTs = s.ts_ms;

        accumulateModelRow(modelAcc, mLabel, s.effective_model, sPool, sRate, s, sUsd);
        accumulateModelRow(gModelAcc, mLabel, s.effective_model, sPool, sRate, s, sUsd);

        const bIdx = Math.min(
          nBuckets - 1,
          Math.max(0, Math.floor((s.ts_ms / 1000 - cutoffSec) / bucketSec)),
        );
        const b = buckets[bIdx];
        b.calls += 1;
        b.input_tokens += s.input_tokens;
        b.cache_read_tokens += s.cache_read_tokens;
        b.output_tokens += s.output_tokens;
        b.total_tokens += s.total_tokens;
        if (sPool === "gemini") b.gemini_cost += sUsd;
        else if (sPool === "claude") b.claude_cost += sUsd;

        if (sPool === "gemini") totGeminiTokens += s.total_tokens;
        else if (sPool === "claude") totClaudeTokens += s.total_tokens;
        else totUntaggedTokens += s.total_tokens;
      }

      groupCallsWin += cStepsWin.length;
      gIn += cIn;
      gCache += cCache;
      gOut += cOut;
      gGemCost += cGem;
      gClaudeCost += cClaude;
      gGemExcl += cGemExcl;
      gClaudeExcl += cClaudeExcl;
      gUnpriced += cUnpriced;
      gSw.merge(cSw);
      gAutoSw.merge(cAutoSw);
      gRw.merge(cRw);
      for (const ml of cModels) gModels.add(ml);
      if (cLastTs !== null && (groupLastActive === null || cLastTs > groupLastActive)) {
        groupLastActive = cLastTs;
      }

      if (!isCollapsedProject && group === "grouped" && cid !== rootCid) {
        const cm = meta.get(cid);
        const subStartedBefore = tr.firstTsMs !== null && tr.firstTsMs < cutoffMs;
        subagentEntries.push({
          cid,
          agent_name: cm ? cm.agent_name : "",
          title: getDisplayTitleOverride(store, cid, cm ? cm.title : ""),
          status: subStartedBefore ? "PARTIAL" : "NEW",
          calls_in_window: cStepsWin.length,
          calls_total: cStepsAll.length,
          input_tokens: cIn,
          cache_read_tokens: cCache,
          output_tokens: cOut,
          total_tokens: cIn + cCache + cOut,
          gemini_cost: roundUsd(cGem),
          claude_cost: roundUsd(cClaude),
          total_cost: roundUsd(cGem + cClaude),
          ...cSw.toFields("switch"),
          ...cAutoSw.toFields("auto_switch"),
          ...cRw.toFields("rewind"),
          models: [...cModels].sort(),
          last_active: cLastTs !== null ? toIsoUtc(cLastTs) : null,
        });
      }
    }

    if (groupCallsWin === 0) continue;

    let title;
    let gProjId;
    let gProjName;
    let parentId;
    let agentName;
    if (isCollapsedProject) {
      const [cTitle, cpId, cpName] = collapsedGroupInfo.get(rootCid);
      gProjId = cpId;
      gProjName = cpName;
      title = cTitle || gProjName || gProjId || rootCid;
      parentId = "";
      agentName = "";
    } else {
      const rm = meta.get(rootCid);
      [gProjId, gProjName] = resolveChatProject(rootCid, meta);
      if (!gProjId && !gProjName && memberCids.length) {
        [gProjId, gProjName] = resolveChatProject(memberCids[0], meta);
      }
      const fallbackTitle =
        rm && rm.title
          ? rm.title
          : rm && rm.agent_name
            ? `Subagent (${rm.agent_name})`
            : rootCid.slice(0, 8);
      title = getDisplayTitleOverride(store, rootCid, fallbackTitle);
      parentId = group === "flat" && rm ? rm.parent_id : "";
      agentName = group === "flat" && rm ? rm.agent_name : "";
    }

    totInput += gIn;
    totCache += gCache;
    totOutput += gOut;
    totCalls += groupCallsWin;
    totGeminiCost += gGemCost;
    totClaudeCost += gClaudeCost;
    totGeminiCostExcl += gGemExcl;
    totClaudeCostExcl += gClaudeExcl;
    totUnpricedTokens += gUnpriced;
    totSw.merge(gSw);
    totAutoSw.merge(gAutoSw);
    totRw.merge(gRw);

    const startedBefore = groupFirstTs !== null && groupFirstTs < cutoffMs;
    subagentEntries.sort(
      (a, b) => (b.total_cost || b.total_tokens) - (a.total_cost || a.total_tokens),
    );
    const memberNodeIds = new Set();
    let singleNodeLabel = "";
    for (const mcid of memberCids) {
      const mMeta = meta.get(mcid);
      const nid = mMeta?.node_id || "local";
      memberNodeIds.add(nid);
      if (!singleNodeLabel) {
        singleNodeLabel = mMeta?.node_label || (nid === "local" ? store?.localLabel || "Linux" : nid);
      }
    }
    const rowNodeId = memberNodeIds.size === 1 ? [...memberNodeIds][0] : "mixed";
    const rowNodeLabel = memberNodeIds.size === 1 ? singleNodeLabel : "";

    const gBreakdown = finalizeModelRows(gModelAcc);
    groupRows.push({
      cid: rootCid,
      title,
      project_id: gProjId,
      project_name: gProjName,
      node_id: rowNodeId,
      node_label: rowNodeLabel,
      is_collapsed_project: isCollapsedProject,
      status: startedBefore ? "PARTIAL" : "NEW",
      first_ts: groupFirstTs !== null ? toIsoUtc(groupFirstTs) : null,
      last_active: groupLastActive !== null ? toIsoUtc(groupLastActive) : null,
      parent_id: parentId,
      agent_name: agentName,
      calls_in_window: groupCallsWin,
      calls_total: groupCallsTotal,
      input_tokens: gIn,
      cache_read_tokens: gCache,
      output_tokens: gOut,
      total_tokens: gIn + gCache + gOut,
      unpriced_tokens: gUnpriced,
      gemini_cost: roundUsd(gGemCost),
      claude_cost: roundUsd(gClaudeCost),
      total_cost: roundUsd(gGemCost + gClaudeCost),
      ...gSw.toFields("switch"),
      ...gAutoSw.toFields("auto_switch"),
      ...gRw.toFields("rewind"),
      models: [...gModels].sort(),
      base_models: [...new Set(gBreakdown.map((m) => m.base_model))].sort(),
      model_breakdown: gBreakdown,
      subagent_count: subagentEntries.length,
      subagents: subagentEntries,
    });
  }

  const desc = String(sortDir || "desc").toLowerCase() !== "asc";
  const sign = desc ? -1 : 1;
  groupRows.sort((a, b) => {
    let cmp = 0;
    switch (sortBy) {
      case "tokens":
        cmp = a.total_tokens - b.total_tokens || a.total_cost - b.total_cost;
        break;
      case "input":
        cmp = a.input_tokens - b.input_tokens;
        break;
      case "cache":
        cmp = a.cache_read_tokens - b.cache_read_tokens;
        break;
      case "output":
        cmp = a.output_tokens - b.output_tokens;
        break;
      case "calls":
        cmp = a.calls_in_window - b.calls_in_window;
        break;
      case "recent": {
        const la = a.last_active || "";
        const lb = b.last_active || "";
        cmp = la < lb ? -1 : la > lb ? 1 : 0;
        break;
      }
      case "title": {
        const ta = a.title.toLowerCase();
        const tb = b.title.toLowerCase();
        cmp = ta < tb ? -1 : ta > tb ? 1 : 0;
        break;
      }
      case "cost":
      default:
        cmp = a.total_cost - b.total_cost || a.total_tokens - b.total_tokens;
        break;
    }
    return cmp * sign;
  });

  for (const b of buckets) {
    b.gemini_cost = roundUsd(b.gemini_cost);
    b.claude_cost = roundUsd(b.claude_cost);
  }

  const partialCount = groupRows.filter((r) => r.status === "PARTIAL").length;
  const newCount = groupRows.length - partialCount;
  const totalAllTokens = totInput + totCache + totOutput;
  const promptTotal = totInput + totCache;

  return {
    window: {
      since,
      until: until || null,
      cutoff: toIsoUtc(cutoffMs),
      upper: toIsoUtc(upperMs),
      span_seconds: Math.floor((upperMs - cutoffMs) / 1000),
      bucket_seconds: bucketSec,
    },
    filters: {
      group,
      pool,
      project: projFilter,
      device: deviceFilter,
      query: query || "",
      sort: sortBy,
      dir: sortDir,
    },
    summary: {
      chats_total: groupRows.length,
      chats_partial: partialCount,
      chats_new: newCount,
      calls: totCalls,
      input_tokens: totInput,
      cache_read_tokens: totCache,
      output_tokens: totOutput,
      total_tokens: totalAllTokens,
      cache_hit_ratio:
        promptTotal > 0 ? Math.round((totCache / promptTotal) * 10000) / 10000 : 0,
      gemini_cost_usd: roundUsd(totGeminiCost),
      claude_cost_usd: roundUsd(totClaudeCost),
      total_cost_usd: roundUsd(totGeminiCost + totClaudeCost),
      gemini_cost_excl_cache_usd: roundUsd(totGeminiCostExcl),
      claude_cost_excl_cache_usd: roundUsd(totClaudeCostExcl),
      total_cost_excl_cache_usd: roundUsd(totGeminiCostExcl + totClaudeCostExcl),
      gemini_tokens: totGeminiTokens,
      claude_tokens: totClaudeTokens,
      untagged_tokens: totUntaggedTokens,
      unpriced_tokens: totUnpricedTokens,
      ...totSw.toFields("switch"),
      ...totAutoSw.toFields("auto_switch"),
      ...totRw.toFields("rewind"),
    },
    quota: buildQuotaSummaryObj(cfg),
    projects: projectsCatalog,
    chats: groupRows,
    models: finalizeModelRows(modelAcc),
    buckets,
    ...(nodeSyncSummaries ? { nodes: nodeSyncSummaries } : {}),
    rate_cards: describeRateCard(refNow, mode),
    scan: scanInfo,
  };
}

/** Compute compact summary KPIs across standard windows (30m, 1h, 5h, 24h, 7d). */
export function queryOverview(
  store,
  { group = "grouped", device = "all", config = null, nowMs = Date.now() } = {},
) {
  const refNow = Number.isFinite(nowMs) ? nowMs : Date.now();
  const cfg = normalizeUsageCfg(config);
  const windows = {};
  let scanInfo = {};

  for (const w of OVERVIEW_WINDOWS) {
    const res = queryUsage(store, {
      since: w,
      group,
      pool: "all",
      device,
      config: cfg,
      nowMs: refNow,
    });
    scanInfo = res.scan;
    windows[w] = {
      since: w,
      cutoff: res.window.cutoff,
      ...res.summary,
    };
  }

  return {
    windows,
    quota: buildQuotaSummaryObj(cfg),
    scan: scanInfo,
  };
}

/** Return full window vs all-time drill-down for one conversation or collapsed project/group. */
export function getChatDetail(
  store,
  cid,
  {
    since = "24h",
    until = null,
    includeSubagents = true,
    pool = "all",
    device = "all",
    config = null,
    nowMs = Date.now(),
    maxSteps = 400,
  } = {},
) {
  const refNow = Number.isFinite(nowMs) ? nowMs : Date.now();
  const cfg = normalizeUsageCfg(config);
  const deviceFilter = String(device || "all").trim() || "all";
  const cutoffMs = parseSince(since, refNow);
  const upperMs = until ? parseSince(until, refNow) : refNow;
  if (cutoffMs > upperMs) {
    throw new Error("'since' must be earlier than or equal to 'until'");
  }
  const mode = cfg.pricing_mode;

  const { transcripts, meta, scanInfo } = store.refresh();
  const projectsById = store.getProjects();
  const collapsedRules = (cfg.collapsed_projects || []).map((p) => String(p).trim()).filter(Boolean);
  const nicknamesCi = new Map();
  for (const [k, v] of Object.entries(cfg.collapsed_nicknames || {})) {
    const ck = String(k).trim().toLowerCase();
    const cv = String(v).trim();
    if (ck && cv) nicknamesCi.set(ck, cv);
  }
  const knownProjTokens = knownProjectTokens(projectsById, meta);

  const isCollapsedProject =
    cid.startsWith(COLLAPSED_PROJECT_PREFIX) || cid.startsWith(COLLAPSED_GROUP_PREFIX);
  let detailProjId = "";
  let detailProjName = "";
  let detailCollapsedTitle = "";
  let memberCids = [];

  if (isCollapsedProject) {
    const cidL = cid.toLowerCase();
    const projPairs = new Map();
    for (const cand of transcripts.keys()) {
      const candNodeId = meta.get(cand)?.node_id || "local";
      if (deviceFilter !== "all" && candNodeId !== deviceFilter) continue;
      const matched = matchCollapseRule(cand, meta, collapsedRules, knownProjTokens, nicknamesCi);
      if (!matched) continue;
      if (matched.syntheticCid.toLowerCase() === cidL) {
        memberCids.push(cand);
        if (!detailCollapsedTitle && matched.displayTitle) {
          detailCollapsedTitle = matched.displayTitle;
        }
        if (matched.projectId || matched.projectName) {
          projPairs.set(`${matched.projectId}\u0000${matched.projectName}`, [
            matched.projectId,
            matched.projectName,
          ]);
        }
      }
    }
    if (!memberCids.length) return null;
    if (projPairs.size === 1) {
      [detailProjId, detailProjName] = [...projPairs.values()][0];
    }
  } else {
    if (!transcripts.has(cid) && !meta.has(cid)) return null;
    if (matchCollapseRule(cid, meta, collapsedRules, knownProjTokens, nicknamesCi)) {
      return null;
    }
    const cidNodeId = meta.get(cid)?.node_id || "local";
    if (deviceFilter !== "all" && cidNodeId !== deviceFilter) {
      return null;
    }
    [detailProjId, detailProjName] = resolveChatProject(cid, meta);
    memberCids = transcripts.has(cid) ? [cid] : [];
    if (includeSubagents) {
      for (const cand of transcripts.keys()) {
        const candNodeId = meta.get(cand)?.node_id || "local";
        if (deviceFilter !== "all" && candNodeId !== deviceFilter) continue;
        if (cand !== cid && resolveRootCid(cand, meta) === cid) {
          if (!matchCollapseRule(cand, meta, collapsedRules, knownProjTokens, nicknamesCi)) {
            memberCids.push(cand);
          }
        }
      }
    }
    if (!memberCids.length) return null;
  }

  let firstTsMs = null;
  let lastTsMs = null;
  let allIn = 0;
  let allCache = 0;
  let allOut = 0;
  let allCalls = 0;
  let winIn = 0;
  let winCache = 0;
  let winOut = 0;
  let winCalls = 0;
  let winGem = 0;
  let winClaude = 0;
  let allGem = 0;
  let allClaude = 0;
  let winGemExcl = 0;
  let winClaudeExcl = 0;
  let allGemExcl = 0;
  let allClaudeExcl = 0;
  const winSw = new SwitchStats();
  const allSw = new SwitchStats();
  const winAutoSw = new SwitchStats();
  const allAutoSw = new SwitchStats();
  const winRw = new SwitchStats();
  const allRw = new SwitchStats();
  let excludedBefore = 0;
  let excludedAfter = 0;
  const modelRows = new Map();
  let stepRows = [];

  for (const mcid of memberCids) {
    const tr = transcripts.get(mcid);
    const cm = meta.get(mcid);
    if (tr.firstTsMs !== null && (firstTsMs === null || tr.firstTsMs < firstTsMs)) {
      firstTsMs = tr.firstTsMs;
    }
    if (tr.lastTsMs !== null && (lastTsMs === null || tr.lastTsMs > lastTsMs)) {
      lastTsMs = tr.lastTsMs;
    }

    for (const s of tr.steps) {
      const { pool: sPool, usd: sUsd, rate: sRate } = computeStepCost(
        s.effective_model,
        s.ts_ms,
        s.input_tokens,
        s.cache_read_tokens,
        s.output_tokens,
        mode,
      );
      if (pool !== "all" && sPool !== pool) continue;

      const sUsdExcl = computeStepCostExclCache(sRate, s.input_tokens, s.output_tokens);
      allCalls += 1;
      allIn += s.input_tokens;
      allCache += s.cache_read_tokens;
      allOut += s.output_tokens;
      if (sPool === "gemini") {
        allGem += sUsd;
        allGemExcl += sUsdExcl;
      } else if (sPool === "claude") {
        allClaude += sUsd;
        allClaudeExcl += sUsdExcl;
      }

      const swPen = s.switched_from ? switchPenaltyUsd(sRate, s.re_uncached_tokens) : 0;
      if (s.switched_from) {
        (s.auto_switch ? allAutoSw : allSw).add(s.re_uncached_tokens, swPen);
      }
      const rwPen =
        s.rewound_from_step !== null ? switchPenaltyUsd(sRate, s.rewind_re_uncached_tokens) : 0;
      if (s.rewound_from_step !== null) {
        allRw.add(s.rewind_re_uncached_tokens, rwPen);
      }

      if (s.ts_ms < cutoffMs) {
        excludedBefore += 1;
        continue;
      }
      if (s.ts_ms > upperMs) {
        excludedAfter += 1;
        continue;
      }

      winCalls += 1;
      winIn += s.input_tokens;
      winCache += s.cache_read_tokens;
      winOut += s.output_tokens;
      if (sPool === "gemini") {
        winGem += sUsd;
        winGemExcl += sUsdExcl;
      } else if (sPool === "claude") {
        winClaude += sUsd;
        winClaudeExcl += sUsdExcl;
      }
      if (s.switched_from) {
        (s.auto_switch ? winAutoSw : winSw).add(s.re_uncached_tokens, swPen);
      }
      if (s.rewound_from_step !== null) {
        winRw.add(s.rewind_re_uncached_tokens, rwPen);
      }

      const mLabel = s.effective_model || `untagged (${s.step_type})`;
      accumulateModelRow(modelRows, mLabel, s.effective_model, sPool, sRate, s, sUsd);
      const [baseModel, effort] = splitModelEffort(s.effective_model);

      stepRows.push({
        cid: isCollapsedProject ? cid : mcid,
        is_subagent: isCollapsedProject ? false : mcid !== cid,
        agent_name: isCollapsedProject ? "" : cm ? cm.agent_name : "",
        step_index: s.step_index,
        type: s.step_type,
        ts: toIsoUtc(s.ts_ms),
        _ts_ms: s.ts_ms,
        model: s.effective_model,
        base_model: baseModel,
        effort,
        model_inferred: s.model_inferred,
        pool: sPool,
        input_tokens: s.input_tokens,
        cache_read_tokens: s.cache_read_tokens,
        output_tokens: s.output_tokens,
        total_tokens: s.total_tokens,
        cost_usd: roundUsd(sUsd),
        switched_from: s.switched_from,
        auto_switch: s.auto_switch,
        re_uncached_tokens: s.re_uncached_tokens,
        switch_penalty_usd: roundUsd(swPen),
        rewound_from_step: s.rewound_from_step,
        rewind_re_uncached_tokens: s.rewind_re_uncached_tokens,
        rewind_penalty_usd: roundUsd(rwPen),
      });
    }
  }

  // Reverse before stable sort so equal-timestamp steps order newest-log-line first
  stepRows.reverse();
  stepRows.sort((a, b) => b._ts_ms - a._ts_ms);
  const truncated = stepRows.length > maxSteps;
  if (truncated) stepRows = stepRows.slice(0, maxSteps);
  for (const r of stepRows) delete r._ts_ms;

  const cmRoot = isCollapsedProject ? null : meta.get(cid);
  const startedBefore = firstTsMs !== null && firstTsMs < cutoffMs;
  const detailTitle = isCollapsedProject
    ? detailCollapsedTitle || detailProjName || detailProjId || cid
    : getDisplayTitleOverride(store, cid, cmRoot && cmRoot.title ? cmRoot.title : cid.slice(0, 8));

  const detailNodeId = cmRoot?.node_id || "local";
  const detailNodeLabel =
    cmRoot?.node_label || (detailNodeId === "local" ? store?.localLabel || "Linux" : detailNodeId);

  return {
    cid,
    title: detailTitle,
    project_id: detailProjId,
    project_name: detailProjName,
    node_id: detailNodeId,
    node_label: detailNodeLabel,
    is_collapsed_project: isCollapsedProject,
    parent_id: cmRoot ? cmRoot.parent_id : "",
    agent_name: cmRoot ? cmRoot.agent_name : "",
    status: startedBefore ? "PARTIAL" : "NEW",
    first_ts: firstTsMs !== null ? toIsoUtc(firstTsMs) : null,
    last_ts: lastTsMs !== null ? toIsoUtc(lastTsMs) : null,
    window: {
      since,
      until: until || null,
      cutoff: toIsoUtc(cutoffMs),
      upper: toIsoUtc(upperMs),
    },
    in_window: {
      calls: winCalls,
      input_tokens: winIn,
      cache_read_tokens: winCache,
      output_tokens: winOut,
      total_tokens: winIn + winCache + winOut,
      gemini_cost_usd: roundUsd(winGem),
      claude_cost_usd: roundUsd(winClaude),
      total_cost_usd: roundUsd(winGem + winClaude),
      gemini_cost_excl_cache_usd: roundUsd(winGemExcl),
      claude_cost_excl_cache_usd: roundUsd(winClaudeExcl),
      total_cost_excl_cache_usd: roundUsd(winGemExcl + winClaudeExcl),
      ...winSw.toDetailFields("switch"),
      ...winAutoSw.toDetailFields("auto_switch"),
      ...winRw.toDetailFields("rewind"),
    },
    all_time: {
      calls: allCalls,
      input_tokens: allIn,
      cache_read_tokens: allCache,
      output_tokens: allOut,
      total_tokens: allIn + allCache + allOut,
      gemini_cost_usd: roundUsd(allGem),
      claude_cost_usd: roundUsd(allClaude),
      total_cost_usd: roundUsd(allGem + allClaude),
      gemini_cost_excl_cache_usd: roundUsd(allGemExcl),
      claude_cost_excl_cache_usd: roundUsd(allClaudeExcl),
      total_cost_excl_cache_usd: roundUsd(allGemExcl + allClaudeExcl),
      ...allSw.toDetailFields("switch"),
      ...allAutoSw.toDetailFields("auto_switch"),
      ...allRw.toDetailFields("rewind"),
    },
    excluded_steps_before: excludedBefore,
    excluded_steps_after: excludedAfter,
    models: finalizeModelRows(modelRows),
    steps: stepRows,
    steps_truncated: truncated,
    scan: scanInfo,
  };
}

/** Return compact all-time usage summary for one session (including direct/descendant subagents) for Environment. */
export function getSessionEnvUsageSummary(store, sessionId, { config = null } = {}) {
  if (!store || !sessionId) return null;
  const cfg = normalizeUsageCfg(config);
  const mode = cfg.pricing_mode;
  const { transcripts, meta } = store.refresh();
  if (!transcripts.has(sessionId) && !meta.has(sessionId)) return null;

  const memberCids = transcripts.has(sessionId) ? [sessionId] : [];
  let subagentCount = 0;
  for (const cand of transcripts.keys()) {
    if (cand !== sessionId && resolveRootCid(cand, meta) === sessionId) {
      memberCids.push(cand);
      subagentCount += 1;
    }
  }
  if (!memberCids.length) return null;

  let calls = 0;
  let totalCost = 0;
  let totalCostExcl = 0;
  const sw = new SwitchStats();
  const autoSw = new SwitchStats();
  const rw = new SwitchStats();

  for (const mcid of memberCids) {
    const tr = transcripts.get(mcid);
    for (const s of tr.steps) {
      const { usd, rate } = computeStepCost(
        s.effective_model,
        s.ts_ms,
        s.input_tokens,
        s.cache_read_tokens,
        s.output_tokens,
        mode,
      );
      calls += 1;
      totalCost += usd;
      totalCostExcl += computeStepCostExclCache(rate, s.input_tokens, s.output_tokens);
      if (s.switched_from) {
        (s.auto_switch ? autoSw : sw).add(s.re_uncached_tokens, switchPenaltyUsd(rate, s.re_uncached_tokens));
      }
      if (s.rewound_from_step !== null) {
        rw.add(s.rewind_re_uncached_tokens, switchPenaltyUsd(rate, s.rewind_re_uncached_tokens));
      }
    }
  }

  return {
    calls,
    subagent_count: subagentCount,
    total_cost_usd: roundUsd(totalCost),
    total_cost_excl_cache_usd: roundUsd(totalCostExcl),
    ...sw.toDetailFields("switch"),
    ...autoSw.toDetailFields("auto_switch"),
    ...rw.toDetailFields("rewind"),
  };
}

/** Neutralize spreadsheet formula triggers before CSV export. */
export function safeCsvCell(value) {
  if (typeof value === "string" && /^[=+\-@]/.test(value)) {
    return `'${value}`;
  }
  return value;
}

function encodeCsvField(val) {
  const s = val === null || val === undefined ? "" : String(val);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/** Serialize UsageResponse chats into QuotaTracker's exact 16-column RFC-4180 CSV. */
export function formatUsageCsv(usageData) {
  const header = [
    "conversation_id",
    "title",
    "project",
    "status",
    "calls_in_window",
    "calls_total",
    "input_tokens",
    "cache_read_tokens",
    "output_tokens",
    "total_tokens",
    "gemini_cost_usd",
    "claude_cost_usd",
    "total_cost_usd",
    "models",
    "subagent_count",
    "last_active",
  ];
  const lines = [header.join(",")];
  for (const row of usageData?.chats || []) {
    const cells = [
      row.cid,
      safeCsvCell(row.title),
      safeCsvCell(row.project_name || ""),
      row.status,
      row.calls_in_window,
      row.calls_total,
      row.input_tokens,
      row.cache_read_tokens,
      row.output_tokens,
      row.total_tokens,
      row.gemini_cost,
      row.claude_cost,
      row.total_cost,
      Array.isArray(row.models) ? row.models.join(";") : "",
      row.subagent_count,
      row.last_active || "",
    ];
    lines.push(cells.map(encodeCsvField).join(","));
  }
  return lines.join("\r\n") + "\r\n";
}
