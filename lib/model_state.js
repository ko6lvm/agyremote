import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { atomicWriteFileSync, getConfigDir } from "./config.js";

export const DEFAULT_PAGE_LIMIT = 20;
export const MAX_PAGE_LIMIT = 50;

export const NATIVE_ORCHESTRATOR_PRESETS = [
  "gemini-pro-orchestrator-neon",
  "gemini-pro-orchestrator",
  "gemini-pro-orchestrator-argon",
];

export const NATIVE_PRESET_BY_PLANNER = {
  "gemini-4-neon": "gemini-pro-orchestrator-neon",
  "gemini-4-carbon": "gemini-pro-orchestrator",
  "gemini-4-argon": "gemini-pro-orchestrator-argon",
};

export const NATIVE_ORCHESTRATOR_EXECUTOR_MODELS = new Set([
  "gemini-4-hydrogen",
  "gemini-flash-worker-agy",
]);

export const INTERNAL_WORKER_MODELS = new Set([
  "gemini-flash-worker-agy",
]);

export const EFFORT_ORDER = ["low", "medium", "high", "xhigh"];

export const MODEL_EFFORTS_MAP = {
  "gemini-4-neon": ["low", "medium", "high", "xhigh"],
  "gemini-4-hydrogen": ["low", "medium", "high", "xhigh"],
  "gemini-4-carbon": ["low", "medium", "high"],
  "gemini-4-argon": ["low", "medium", "high"],
  "gemini-3.8-flash": ["low", "medium", "high"],
  "claude-opus-5-5": ["low", "medium", "high"],
  "claude-sonnet-5-5": ["low", "medium", "high"],
  "gpt-oss-120b-medium": [],
  "gemini-pro-orchestrator-neon": [],
  "gemini-pro-orchestrator": [],
  "gemini-pro-orchestrator-argon": [],
};

export const MODEL_DEFAULT_EFFORT_MAP = {
  "gemini-4-neon": "high",
  "gemini-4-hydrogen": "high",
  "gemini-4-carbon": "medium",
  "gemini-4-argon": "high",
  "gemini-3.8-flash": "medium",
  "claude-opus-5-5": "low",
  "claude-sonnet-5-5": "low",
};

const DISPLAY_TO_MODEL_ID = {
  "gemini 4 neon": "gemini-4-neon",
  "gemini 4 carbon": "gemini-4-carbon",
  "gemini 4 argon": "gemini-4-argon",
  "gemini 4 hydrogen": "gemini-4-hydrogen",
  "gemini 3.8 flash": "gemini-3.8-flash",
  "claude opus 5.5": "claude-opus-5-5",
  "claude sonnet 5.5": "claude-sonnet-5-5",
  "gpt-oss 120b": "gpt-oss-120b-medium",
  "gpt-oss 120b (medium)": "gpt-oss-120b-medium",
  "orchestrator (neon)": "gemini-pro-orchestrator-neon",
  "orchestrator (carbon)": "gemini-pro-orchestrator",
  "orchestrator (argon)": "gemini-pro-orchestrator-argon",
};

const EFFORT_ALIASES = {
  low: "low",
  medium: "medium",
  high: "high",
  xhigh: "xhigh",
  extra: "xhigh",
  max: "xhigh",
};

const DEFAULT_FALLBACK_ORCHESTRATOR = {
  planner: { model: "gemini-4-neon", effort: "high" },
  executor: { model: "gemini-4-hydrogen", effort: "high" },
};

export function isPresetModelId(id) {
  return NATIVE_ORCHESTRATOR_PRESETS.includes(String(id || "").trim());
}

export function isInternalWorkerModel(id) {
  return INTERNAL_WORKER_MODELS.has(String(id || "").trim());
}

export function matchNativeOrchestratorPreset(plannerModel, executorModel = null) {
  const p = parseModelSpec(plannerModel).model;
  const e = executorModel ? parseModelSpec(executorModel).model : null;
  if (isPresetModelId(p)) return p;
  if (Object.hasOwn(NATIVE_PRESET_BY_PLANNER, p) && (!e || NATIVE_ORCHESTRATOR_EXECUTOR_MODELS.has(e))) {
    return NATIVE_PRESET_BY_PLANNER[p];
  }
  return null;
}

export function getValidEffortsForModel(modelId) {
  const id = String(modelId || "").trim();
  if (id === "orchestrator" || isPresetModelId(id)) return [];
  if (Object.hasOwn(MODEL_EFFORTS_MAP, id)) {
    return MODEL_EFFORTS_MAP[id];
  }
  return ["low", "medium", "high"];
}

export function getDefaultEffortForModel(modelId, modelDefaultEfforts = null) {
  const id = String(modelId || "").trim();
  const valid = getValidEffortsForModel(id);
  if (!valid.length) return null;
  const fromCatalog =
    modelDefaultEfforts && typeof modelDefaultEfforts === "object"
      ? String(modelDefaultEfforts[id] || "").trim().toLowerCase()
      : "";
  if (fromCatalog && valid.includes(fromCatalog)) return fromCatalog;
  const fromMap = String(MODEL_DEFAULT_EFFORT_MAP[id] || "").trim().toLowerCase();
  if (fromMap && valid.includes(fromMap)) return fromMap;
  return valid.includes("high") ? "high" : valid[0];
}

export function clampEffortForModel(modelId, effort) {
  const valid = getValidEffortsForModel(modelId);
  if (!valid.length) return null;
  const raw = String(effort || "").trim().toLowerCase();
  const normalized = EFFORT_ALIASES[raw] || raw;
  if (normalized && valid.includes(normalized)) {
    return normalized;
  }
  if (normalized === "xhigh" && valid.includes("high")) {
    return "high";
  }
  return valid.includes("high") ? "high" : valid[0];
}

export function parseModelSpec(raw) {
  const str = String(raw || "").trim();
  if (!str) return { model: "", effort: null };

  const lower = str.toLowerCase();
  if (Object.hasOwn(DISPLAY_TO_MODEL_ID, lower)) {
    return { model: DISPLAY_TO_MODEL_ID[lower], effort: null };
  }

  if (Object.hasOwn(MODEL_EFFORTS_MAP, str)) {
    return { model: str, effort: null };
  }

  // CLI display format e.g. "Gemini 4 Neon (XHigh)" or "Claude Opus 5.5 (High)"
  const parenMatch = /^(.*?)\s*\((low|medium|high|xhigh|extra|max)\)\s*$/i.exec(str);
  if (parenMatch) {
    const baseName = parenMatch[1].trim().toLowerCase();
    const mappedBase = DISPLAY_TO_MODEL_ID[baseName] || baseName.replace(/\s+/g, "-");
    const effort = clampEffortForModel(mappedBase, parenMatch[2]);
    return { model: mappedBase, effort };
  }

  // Raw ACP/transcript model ID with suffix e.g. "gemini-4-neon-xhigh"
  const suffixMatch = /^(.*)-(low|medium|high|xhigh|extra|max)$/i.exec(str);
  if (suffixMatch) {
    const baseId = suffixMatch[1].trim();
    const effort = clampEffortForModel(baseId, suffixMatch[2]);
    return { model: baseId, effort };
  }

  return { model: str, effort: null };
}

function getDefaultGeminiRoot(geminiRoot) {
  if (geminiRoot) return path.resolve(geminiRoot);
  if (process.env.AGYREMOTE_GEMINI_ROOT) {
    return path.resolve(process.env.AGYREMOTE_GEMINI_ROOT);
  }
  return path.join(os.homedir(), ".gemini", "antigravity-cli");
}

function sanitizeRoleSpec(rawRole, fallbackRole) {
  const fbModel = fallbackRole?.model || "gemini-4-neon";
  const fbEffort = clampEffortForModel(fbModel, fallbackRole?.effort || "high");
  let parsed = null;
  if (typeof rawRole === "string") {
    parsed = parseModelSpec(rawRole);
  } else if (rawRole && typeof rawRole === "object") {
    const base = parseModelSpec(rawRole.model);
    parsed = {
      model: base.model,
      effort: rawRole.effort ?? base.effort,
    };
  }
  const model =
    parsed?.model && !isPresetModelId(parsed.model) && parsed.model !== "orchestrator"
      ? parsed.model
      : fbModel;
  const rawEff = parsed?.effort ?? (model === fbModel ? fbEffort : "high");
  const effort = clampEffortForModel(model, rawEff);
  return { model, effort };
}

export function readCliOrchestratorDefaults({ geminiRoot } = {}) {
  const root = getDefaultGeminiRoot(geminiRoot);
  const settingsPath = path.join(root, "settings.json");
  const fallback = {
    planner: { ...DEFAULT_FALLBACK_ORCHESTRATOR.planner },
    executor: { ...DEFAULT_FALLBACK_ORCHESTRATOR.executor },
  };
  try {
    const raw = fs.readFileSync(settingsPath, "utf8");
    const parsed = JSON.parse(raw);
    const orch = parsed?.orchestrator;
    if (!orch || typeof orch !== "object") return fallback;
    return {
      planner: sanitizeRoleSpec(orch.planner, fallback.planner),
      executor: sanitizeRoleSpec(orch.executor, fallback.executor),
    };
  } catch {
    return fallback;
  }
}

export function readPlanExecuteAnnotation(sessionId, { geminiRoot } = {}) {
  const cleanId = String(sessionId || "").trim();
  if (!cleanId || !/^[a-zA-Z0-9._-]+$/.test(cleanId)) return false;
  const root = getDefaultGeminiRoot(geminiRoot);
  const annPath = path.join(root, "annotations", `${cleanId}.pbtxt`);
  try {
    const text = fs.readFileSync(annPath, "utf8");
    return /\bplan_execute\s*:\s*true\b/.test(text);
  } catch {
    return false;
  }
}

function sanitizeMode(rawMode, fallbackMode = "default") {
  if (
    rawMode === "default" ||
    rawMode === "accept-edits" ||
    rawMode === "plan" ||
    rawMode === "turbo"
  ) {
    return rawMode;
  }
  if (
    fallbackMode === "default" ||
    fallbackMode === "accept-edits" ||
    fallbackMode === "plan" ||
    fallbackMode === "turbo"
  ) {
    return fallbackMode;
  }
  return "default";
}

function parseExplicitRoleSpec(rawRole) {
  let parsed = null;
  if (typeof rawRole === "string") {
    parsed = parseModelSpec(rawRole);
  } else if (rawRole && typeof rawRole === "object") {
    const base = parseModelSpec(rawRole.model);
    parsed = {
      model: base.model,
      effort: rawRole.effort ?? base.effort,
    };
  }
  const model = String(parsed?.model || "").trim();
  if (!model || isPresetModelId(model) || model === "orchestrator" || isInternalWorkerModel(model)) {
    return null;
  }
  return {
    model,
    effort: clampEffortForModel(model, parsed?.effort),
  };
}

export function normalizeModelState(raw, { defaultCfg, modelDefaultEfforts = null } = {}) {
  const userMode = sanitizeMode(raw?.userMode ?? raw?.mode, defaultCfg?.defaultMode || "default");
  const updatedAt = typeof raw?.updatedAt === "string" && raw.updatedAt
    ? raw.updatedAt
    : new Date().toISOString();

  const rawModel = String(raw?.model || "").trim();
  let kind = raw?.kind;
  if (rawModel === "orchestrator" || kind === "orchestrator") {
    const orchRaw = raw?.orchestrator || defaultCfg?.defaultOrchestrator || {};
    const planner = parseExplicitRoleSpec(orchRaw.planner);
    const executor = parseExplicitRoleSpec(orchRaw.executor);
    const matchedPreset = matchNativeOrchestratorPreset(planner?.model, executor?.model);
    if (matchedPreset) {
      return {
        kind: "preset",
        model: matchedPreset,
        effort: null,
        userMode,
        updatedAt,
      };
    }
    const activeRole = orchRaw.phase === "execute" ? executor || planner : planner || executor;
    if (activeRole) {
      return {
        kind: "single",
        model: activeRole.model,
        effort: clampEffortForModel(activeRole.model, activeRole.effort),
        userMode,
        updatedAt,
      };
    }
    return {
      kind: "preset",
      model: NATIVE_ORCHESTRATOR_PRESETS[0],
      effort: null,
      userMode,
      updatedAt,
    };
  }
  if (isPresetModelId(rawModel) || kind === "preset") {
    kind = "preset";
  } else {
    kind = "single";
  }

  if (kind === "preset") {
    const presetModel = isPresetModelId(rawModel) ? rawModel : NATIVE_ORCHESTRATOR_PRESETS[0];
    return {
      kind: "preset",
      model: presetModel,
      effort: null,
      userMode,
      updatedAt,
    };
  }

  const parsedSingle = parseModelSpec(rawModel);
  const fallbackSingleModel =
    defaultCfg?.defaultModel &&
    !isPresetModelId(defaultCfg.defaultModel) &&
    defaultCfg.defaultModel !== "orchestrator"
      ? defaultCfg.defaultModel
      : "gemini-4-neon";
  const singleModel =
    parsedSingle.model &&
    !isPresetModelId(parsedSingle.model) &&
    parsedSingle.model !== "orchestrator"
      ? parsedSingle.model
      : fallbackSingleModel;
  const effSeed =
    raw?.effort ??
    parsedSingle.effort ??
    (singleModel === fallbackSingleModel
      ? defaultCfg?.defaultEffort
      : getDefaultEffortForModel(singleModel, modelDefaultEfforts)) ??
    defaultCfg?.defaultEffort ??
    "high";
  return {
    kind: "single",
    model: singleModel,
    effort: clampEffortForModel(singleModel, effSeed),
    userMode,
    updatedAt,
  };
}

export function computeEffectiveAcpTarget(modelState) {
  if (!modelState || typeof modelState !== "object") {
    return {
      model: "gemini-4-neon",
      effort: "high",
      mode: "default",
      engine: "single",
    };
  }
  const effectiveState =
    modelState.kind === "orchestrator" || modelState.model === "orchestrator"
      ? normalizeModelState(modelState)
      : modelState;
  const userMode = sanitizeMode(effectiveState.userMode, "default");
  const acpMode = userMode === "turbo" ? "accept-edits" : userMode;
  if (effectiveState.kind === "preset" || isPresetModelId(effectiveState.model)) {
    return {
      model: effectiveState.model,
      effort: null,
      mode: acpMode,
      engine: "native_preset",
    };
  }
  return {
    model: effectiveState.model,
    effort: clampEffortForModel(effectiveState.model, effectiveState.effort),
    mode: acpMode,
    engine: "single",
  };
}

export function inferModelStateFromDisk(sessionId, modelHints, { defaultCfg, geminiRoot } = {}) {
  const cliOrch = readCliOrchestratorDefaults({ geminiRoot });
  const hints = modelHints || {};
  const lastModelId = String(hints.lastModelId || "").trim();
  const lastPresetModelId = String(hints.lastPresetModelId || "").trim();
  const tailTurnModels = Array.isArray(hints.tailTurnModels) ? hints.tailTurnModels : [];
  const multiPair = hints.multiModelTurnPair || null;
  const multiModelTurnHasPlanExit = hints.multiModelTurnHasPlanExit;
  const userMode = sanitizeMode(defaultCfg?.defaultMode, "default");

  // 1. Legacy/native ACP preset recorded directly in transcript (or ending on internal worker)
  if (lastModelId && isPresetModelId(lastModelId)) {
    return normalizeModelState({ kind: "preset", model: lastModelId, userMode }, { defaultCfg });
  }
  if (isInternalWorkerModel(lastModelId)) {
    let foundPreset = null;
    for (let i = tailTurnModels.length - 1; i >= 0; i--) {
      if (isPresetModelId(tailTurnModels[i])) {
        foundPreset = String(tailTurnModels[i]).trim();
        break;
      }
    }
    if (!foundPreset && isPresetModelId(lastPresetModelId)) {
      foundPreset = lastPresetModelId;
    }
    if (foundPreset) {
      return normalizeModelState({ kind: "preset", model: foundPreset, userMode }, { defaultCfg });
    }
  }

  // 2. Plan-execute annotation or genuine plan-execute multi-model turn -> resolve native preset if matched
  const hasPlanExecuteAnn = readPlanExecuteAnnotation(sessionId, { geminiRoot });
  const hasPlanMultiPair = Boolean(
    multiPair && (hasPlanExecuteAnn || multiModelTurnHasPlanExit !== false),
  );
  if (hasPlanExecuteAnn || hasPlanMultiPair) {
    const obsPlanner = multiPair?.first ? parseModelSpec(multiPair.first) : null;
    const obsExecutor = multiPair?.last ? parseModelSpec(multiPair.last) : null;
    const nonWorkerTail = tailTurnModels.filter((m) => m && !isInternalWorkerModel(m));
    const tailSpec = nonWorkerTail.length === 1 ? parseModelSpec(nonWorkerTail[0]) : null;

    // Conflict rule: if tail turn's sole model belongs to neither expected role, treat as switched single model
    if (tailSpec?.model && !isPresetModelId(tailSpec.model)) {
      const expectedModels = new Set(
        [
          obsPlanner?.model,
          obsExecutor?.model,
          cliOrch.planner?.model,
          cliOrch.executor?.model,
          ...(!multiPair ? [...Object.keys(NATIVE_PRESET_BY_PLANNER), "gemini-4-hydrogen"] : []),
        ].filter(Boolean),
      );
      if (!expectedModels.has(tailSpec.model)) {
        return normalizeModelState(
          {
            kind: "single",
            model: tailSpec.model,
            effort: tailSpec.effort || defaultCfg?.defaultEffort || "high",
            userMode,
          },
          { defaultCfg },
        );
      }
    }

    const fallbackPlanner = cliOrch.planner;
    const fallbackExecutor = cliOrch.executor;

    const planner =
      obsPlanner?.model && !isPresetModelId(obsPlanner.model) && !isInternalWorkerModel(obsPlanner.model)
        ? {
            model: obsPlanner.model,
            effort: clampEffortForModel(obsPlanner.model, obsPlanner.effort || cliOrch.planner.effort),
          }
        : !multiPair &&
            tailSpec?.model &&
            !isPresetModelId(tailSpec.model) &&
            !NATIVE_ORCHESTRATOR_EXECUTOR_MODELS.has(tailSpec.model)
          ? {
              model: tailSpec.model,
              effort: clampEffortForModel(tailSpec.model, tailSpec.effort || cliOrch.planner.effort),
            }
          : { ...fallbackPlanner };

    let executor;
    if (obsExecutor?.model && !isPresetModelId(obsExecutor.model)) {
      executor = isInternalWorkerModel(obsExecutor.model)
        ? { model: obsExecutor.model, effort: null }
        : {
            model: obsExecutor.model,
            effort: clampEffortForModel(obsExecutor.model, obsExecutor.effort || cliOrch.executor.effort),
          };
    } else if (
      !multiPair &&
      Object.hasOwn(NATIVE_PRESET_BY_PLANNER, planner.model) &&
      planner.model !== fallbackPlanner?.model
    ) {
      executor = { model: "gemini-4-hydrogen", effort: "high" };
    } else {
      executor = { ...fallbackExecutor };
    }

    const matchedPreset = matchNativeOrchestratorPreset(planner.model, executor.model);
    if (matchedPreset) {
      return normalizeModelState({ kind: "preset", model: matchedPreset, userMode }, { defaultCfg });
    }
    if (isInternalWorkerModel(lastModelId)) {
      return normalizeModelState(
        {
          kind: "single",
          model: planner.model,
          effort: planner.effort || defaultCfg?.defaultEffort || "high",
          userMode,
        },
        { defaultCfg },
      );
    }
  }

  // 3. Regular single-model transcript
  if (lastModelId && !isInternalWorkerModel(lastModelId)) {
    const spec = parseModelSpec(lastModelId);
    return normalizeModelState(
      {
        kind: "single",
        model: spec.model || lastModelId,
        effort: spec.effort || defaultCfg?.defaultEffort || "high",
        userMode,
      },
      { defaultCfg },
    );
  }

  // 4. Fresh default from config
  const defModel = defaultCfg?.defaultModel || "gemini-4-neon";
  return normalizeModelState(
    {
      kind: isPresetModelId(defModel) ? "preset" : "single",
      model: defModel,
      effort: defaultCfg?.defaultEffort || "high",
      userMode,
    },
    { defaultCfg },
  );
}

export class ChatModelStore {
  constructor({ configDir, maxEntries = 500 } = {}) {
    this.configDir = configDir;
    this.maxEntries = maxEntries;
    this.lastSig = "";
    this.data = {};
  }

  get filePath() {
    return path.join(getConfigDir({ configDir: this.configDir }), "chat_models.json");
  }

  _load() {
    try {
      const st = fs.statSync(this.filePath);
      const sig = `${st.mtimeMs}:${st.size}`;
      if (sig === this.lastSig) return this.data;
      const parsed = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
      this.data = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
      this.lastSig = sig;
    } catch {
      this.data = {};
      this.lastSig = "";
    }
    return this.data;
  }

  _save() {
    const entries = Object.entries(this.data);
    if (entries.length > this.maxEntries) {
      entries.sort((a, b) => String(b[1]?.updatedAt || "").localeCompare(String(a[1]?.updatedAt || "")));
      this.data = Object.fromEntries(entries.slice(0, this.maxEntries));
    }
    atomicWriteFileSync(this.filePath, JSON.stringify(this.data, null, 2) + "\n", 0o600);
    try {
      const st = fs.statSync(this.filePath);
      this.lastSig = `${st.mtimeMs}:${st.size}`;
    } catch {
      this.lastSig = "";
    }
  }

  get(sessionId) {
    if (!sessionId) return null;
    const map = this._load();
    return map[sessionId] || null;
  }

  set(sessionId, state, { defaultCfg, geminiRoot, modelDefaultEfforts = null } = {}) {
    if (!sessionId) return null;
    this._load();
    const cliOrch = readCliOrchestratorDefaults({ geminiRoot });
    const normalized = normalizeModelState(
      { ...state, updatedAt: new Date().toISOString() },
      { defaultCfg, cliOrchestrator: cliOrch, modelDefaultEfforts },
    );
    this.data[sessionId] = normalized;
    this._save();
    return normalized;
  }

  delete(sessionId) {
    if (!sessionId) return false;
    this._load();
    if (!Object.hasOwn(this.data, sessionId)) return false;
    delete this.data[sessionId];
    this._save();
    return true;
  }

  resolve(sessionId, modelHints = null, { defaultCfg, geminiRoot, modelDefaultEfforts = null } = {}) {
    const cliOrch = readCliOrchestratorDefaults({ geminiRoot });
    const saved = this.get(sessionId);
    if (saved) {
      return normalizeModelState(saved, { defaultCfg, cliOrchestrator: cliOrch, modelDefaultEfforts });
    }
    return inferModelStateFromDisk(sessionId, modelHints, { defaultCfg, geminiRoot });
  }
}

const EFFORT_DISPLAY_NAME = {
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra",
};

/**
 * Parse `agy models` stdout (`<id>\t<Display Name>`) into ACP `configOptions`
 * and per-model valid effort lists without spawning an interactive ACP session.
 */
export function parseAgyModelsOutput(rawOutput) {
  const text = String(rawOutput || "");
  if (!text.trim()) return null;

  const groups = [];
  const groupByKey = new Map();

  for (const rawLine of text.split(/\r?\n/)) {
    // Handle carriage-return spinner fragments if captured
    const line = (rawLine.includes("\r") ? rawLine.split("\r").pop() : rawLine).trim();
    if (!line || /^fetching\b/i.test(line) || /^error:/i.test(line)) continue;

    let rawId = "";
    let rawName = "";
    const tabIdx = line.indexOf("\t");
    if (tabIdx > 0) {
      rawId = line.slice(0, tabIdx).trim();
      rawName = line.slice(tabIdx + 1).trim();
    } else {
      const spaceMatch = /^(\S+)\s{2,}(.+)$/.exec(line);
      if (!spaceMatch) continue;
      rawId = spaceMatch[1].trim();
      rawName = spaceMatch[2].trim();
    }
    if (!rawId || !rawName) continue;

    const effMatch = /^(.*)-(low|medium|high|xhigh)$/i.exec(rawId);
    const key = effMatch ? effMatch[1] : rawId;
    const effort = effMatch ? effMatch[2].toLowerCase() : null;

    let group = groupByKey.get(key);
    if (!group) {
      group = {
        key,
        entries: [],
        efforts: new Set(),
      };
      groupByKey.set(key, group);
      groups.push(group);
    }
    group.entries.push({ rawId, rawName, effort });
    if (effort && EFFORT_ORDER.includes(effort)) {
      group.efforts.add(effort);
    }
  }

  if (!groups.length) return null;

  const modelOptions = [];
  const modelEfforts = {};
  const modelDefaultEfforts = {};
  const allEfforts = new Set();

  for (const group of groups) {
    const hasUnsuffixed = group.entries.some((e) => !e.effort);
    if (group.efforts.size >= 2 || (hasUnsuffixed && group.efforts.size >= 1)) {
      const sortedEffs = EFFORT_ORDER.filter((e) => group.efforts.has(e));
      for (const e of sortedEffs) allEfforts.add(e);
      const first = group.entries[0];
      const cleanName =
        first.rawName.replace(/\s*\((?:Low|Medium|High|XHigh|Extra)\)\s*$/i, "").trim() ||
        group.key;
      modelOptions.push({ value: group.key, name: cleanName });
      modelEfforts[group.key] = sortedEffs;
      const firstEff = group.entries.find((e) => e.effort && EFFORT_ORDER.includes(e.effort))?.effort || null;
      if (firstEff) {
        modelDefaultEfforts[group.key] = firstEff;
      }
    } else {
      for (const entry of group.entries) {
        modelOptions.push({ value: entry.rawId, name: entry.rawName });
        modelEfforts[entry.rawId] = [];
      }
    }
  }

  if (!modelOptions.length) return null;

  const sortedUnionEfforts = EFFORT_ORDER.filter((e) => allEfforts.has(e));
  const defaultModel = modelOptions.some((o) => o.value === "gemini-4-neon")
    ? "gemini-4-neon"
    : modelOptions[0].value;
  const defaultEffort =
    modelDefaultEfforts[defaultModel] ||
    (sortedUnionEfforts.includes("high") ? "high" : sortedUnionEfforts[0] || "high");

  const configOptions = [
    {
      id: "model",
      name: "Model",
      category: "model",
      type: "select",
      currentValue: defaultModel,
      options: modelOptions,
    },
    ...(sortedUnionEfforts.length
      ? [
          {
            id: "thought_level",
            name: "Thinking Level",
            category: "thought_level",
            type: "select",
            currentValue: defaultEffort,
            options: sortedUnionEfforts.map((v) => ({
              value: v,
              name: EFFORT_DISPLAY_NAME[v] || v,
            })),
          },
        ]
      : []),
    {
      id: "mode",
      name: "Mode",
      category: "mode",
      type: "select",
      currentValue: "default",
      options: [
        {
          value: "default",
          name: "Default",
          description: "Ask before edits and commands, per your permission settings.",
        },
        {
          value: "accept-edits",
          name: "Accept edits",
          description: "Approve file edits in the workspace without asking.",
        },
        {
          value: "plan",
          name: "Plan",
          description: "Plan carefully before executing a task.",
        },
      ],
    },
  ];

  return { configOptions, modelEfforts, modelDefaultEfforts };
}
