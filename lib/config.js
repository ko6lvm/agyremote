import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  clampEffortForModel,
  isPresetModelId,
  parseModelSpec,
  readCliOrchestratorDefaults,
} from "./model_state.js";

const DEFAULT_EFFORT_BY_MODEL = {
  "gemini-4-neon": "high",
  "gemini-4-carbon": "high",
  "gemini-4-argon": "high",
  "gemini-4-hydrogen": "high",
  "gemini-pro-orchestrator-neon": "high",
  "gemini-pro-orchestrator": "high",
  "gemini-pro-orchestrator-argon": "high",
  "gemini-3.8-flash": "medium",
  "claude-opus-5-5": "medium",
  "claude-sonnet-5-5": "low",
  "gpt-oss-120b-medium": "medium",
};

export function expandHome(inputPath) {
  if (typeof inputPath !== "string") return "";
  const trimmed = inputPath.trim();
  if (!trimmed) return "";
  if (trimmed === "~") return os.homedir();
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return path.join(os.homedir(), trimmed.slice(2));
  }
  return path.resolve(trimmed);
}

export function contractHome(absPath) {
  if (typeof absPath !== "string") return "";
  const home = os.homedir();
  if (absPath === home) return "~";
  if (absPath.startsWith(home + path.sep)) {
    return "~" + absPath.slice(home.length);
  }
  return absPath;
}

export function getConfigDir(opts = {}) {
  if (opts?.configDir) return path.resolve(opts.configDir);
  if (process.env.AGYREMOTE_CONFIG_DIR) {
    return path.resolve(process.env.AGYREMOTE_CONFIG_DIR);
  }
  return path.join(os.homedir(), ".config", "agyremote");
}

export function atomicWriteFileSync(filePath, content, mode = 0o600) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmpPath = path.join(
    dir,
    `.${path.basename(filePath)}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`,
  );
  fs.writeFileSync(tmpPath, content, { encoding: "utf8", mode });
  fs.chmodSync(tmpPath, mode);
  fs.renameSync(tmpPath, filePath);
}

export function resolveAgyBinary(explicit) {
  const candidates = [];
  if (explicit && typeof explicit === "string") {
    candidates.push(expandHome(explicit));
  }
  if (process.env.AGYREMOTE_AGY_BIN) {
    candidates.push(expandHome(process.env.AGYREMOTE_AGY_BIN));
  }
  const envPath = process.env.PATH || "";
  for (const dir of envPath.split(path.delimiter)) {
    if (dir) candidates.push(path.join(dir, "agy"));
  }
  candidates.push(
    path.join(os.homedir(), ".local", "bin", "agy"),
    path.join(os.homedir(), ".gemini", "bin", "agy"),
  );

  for (const cand of candidates) {
    try {
      const st = fs.statSync(cand);
      if (st.isFile()) {
        fs.accessSync(cand, fs.constants.X_OK);
        return cand;
      }
    } catch {
      // Try next candidate
    }
  }
  return "agy";
}

export function readCliSandboxDefault(opts = {}) {
  const root =
    opts?.geminiRoot || path.join(os.homedir(), ".gemini", "antigravity-cli");
  const settingsPath = path.join(root, "settings.json");
  try {
    const raw = fs.readFileSync(settingsPath, "utf8");
    const parsed = JSON.parse(raw);
    return Boolean(parsed?.enableTerminalSandbox);
  } catch {
    return false;
  }
}

export function getDefaultConfig(opts = {}) {
  const projectsAgy = path.join(os.homedir(), "Projects", "agyremote");
  const fallbackCwd = fs.existsSync(projectsAgy)
    ? projectsAgy
    : path.join(os.homedir(), "Projects");
  const defaultCwd = fs.existsSync(fallbackCwd) ? fallbackCwd : os.homedir();

  return {
    defaultCwd,
    density: "comfortable",
    expandThinking: false,
    enterToSend: true,
    defaultModel: "gemini-4-neon",
    defaultEffort: "high",
    defaultMode: "default",
    defaultOrchestrator: readCliOrchestratorDefaults(opts),
    compactThreshold: 80,
    sandbox: readCliSandboxDefault(opts),
    nonWorkspaceFiles: "ask",
    internetPolicy: "allow",
    allowlist: ["command(git status)", "command(npm test)", "read_file(src/)"],
    agyBin: resolveAgyBinary(),
    processPerSession: true,
    quotatrackerUrl: "http://127.0.0.1:5001",
    quotatrackerPassword: "",
    quotaTtl: "600",
  };
}

function sanitizeConfig(raw, base) {
  const out = { ...base };
  if (!raw || typeof raw !== "object") return out;

  if (typeof raw.defaultCwd === "string" && raw.defaultCwd.trim()) {
    out.defaultCwd = expandHome(raw.defaultCwd);
  }
  if (raw.density === "comfortable" || raw.density === "compact") {
    out.density = raw.density;
  }
  if (typeof raw.expandThinking === "boolean") {
    out.expandThinking = raw.expandThinking;
  }
  if (typeof raw.enterToSend === "boolean") {
    out.enterToSend = raw.enterToSend;
  }
  if (typeof raw.defaultModel === "string" && raw.defaultModel.trim()) {
    out.defaultModel = raw.defaultModel.trim();
  }
  if (typeof raw.defaultEffort === "string" && raw.defaultEffort.trim()) {
    out.defaultEffort = raw.defaultEffort.trim();
  } else if (out.defaultModel !== "orchestrator" && DEFAULT_EFFORT_BY_MODEL[out.defaultModel]) {
    out.defaultEffort = clampEffortForModel(out.defaultModel, DEFAULT_EFFORT_BY_MODEL[out.defaultModel]) || out.defaultEffort;
  }
  if (raw.defaultMode === "default" || raw.defaultMode === "accept-edits" || raw.defaultMode === "plan") {
    out.defaultMode = raw.defaultMode;
  }
  if (raw.defaultOrchestrator && typeof raw.defaultOrchestrator === "object") {
    const cliOrch = readCliOrchestratorDefaults();
    const baseOrch = base.defaultOrchestrator || cliOrch;
    const sanitizeSubRole = (roleRaw, fallbackRole) => {
      let parsed = null;
      if (typeof roleRaw === "string") {
        parsed = parseModelSpec(roleRaw);
      } else if (roleRaw && typeof roleRaw === "object") {
        const baseSpec = parseModelSpec(roleRaw.model);
        parsed = { model: baseSpec.model, effort: roleRaw.effort ?? baseSpec.effort };
      }
      const fbModel = fallbackRole?.model || "gemini-4-neon";
      const model =
        parsed?.model && !isPresetModelId(parsed.model) && parsed.model !== "orchestrator"
          ? parsed.model
          : fbModel;
      const effort = clampEffortForModel(
        model,
        parsed?.effort ?? (model === fbModel ? fallbackRole?.effort : "high"),
      );
      return { model, effort };
    };
    out.defaultOrchestrator = {
      planner: sanitizeSubRole(raw.defaultOrchestrator.planner, baseOrch.planner),
      executor: sanitizeSubRole(raw.defaultOrchestrator.executor, baseOrch.executor),
    };
  }
  if (raw.compactThreshold !== undefined) {
    const n = Number(raw.compactThreshold);
    if (Number.isFinite(n)) {
      out.compactThreshold = Math.max(50, Math.min(95, Math.round(n)));
    }
  }
  if (typeof raw.sandbox === "boolean") {
    out.sandbox = raw.sandbox;
  }
  if (raw.nonWorkspaceFiles === "ask" || raw.nonWorkspaceFiles === "allow" || raw.nonWorkspaceFiles === "deny") {
    out.nonWorkspaceFiles = raw.nonWorkspaceFiles;
  }
  if (raw.internetPolicy === "ask" || raw.internetPolicy === "allow" || raw.internetPolicy === "deny") {
    out.internetPolicy = raw.internetPolicy;
  }
  if (Array.isArray(raw.allowlist)) {
    const cleaned = [];
    const seen = new Set();
    for (const item of raw.allowlist) {
      if (typeof item !== "string") continue;
      const s = item.trim();
      if (s && !seen.has(s)) {
        seen.add(s);
        cleaned.push(s);
      }
    }
    out.allowlist = cleaned;
  }
  if (typeof raw.agyBin === "string" && raw.agyBin.trim()) {
    out.agyBin = raw.agyBin.trim();
  }
  if (typeof raw.processPerSession === "boolean") {
    out.processPerSession = raw.processPerSession;
  }
  if (typeof raw.quotatrackerUrl === "string" && raw.quotatrackerUrl.trim()) {
    const u = new URL(raw.quotatrackerUrl.trim());
    if (u.protocol !== "http:" && u.protocol !== "https:") {
      throw new Error("QuotaTracker URL must use http or https");
    }
    out.quotatrackerUrl = u.toString().replace(/\/+$/, "");
  }
  if (raw.clearQuotatrackerPassword === true) {
    out.quotatrackerPassword = "";
  } else if (typeof raw.quotatrackerPassword === "string" && raw.quotatrackerPassword.length > 0) {
    out.quotatrackerPassword = raw.quotatrackerPassword;
  }
  if (raw.quotaTtl !== undefined) {
    const ttl = String(raw.quotaTtl).trim();
    if (["0", "300", "600", "1800", "3600"].includes(ttl) || /^\d+$/.test(ttl)) {
      out.quotaTtl = ttl;
    }
  }
  return out;
}

export function loadConfig(opts = {}) {
  const defaults = getDefaultConfig(opts);
  const cfgPath = path.join(getConfigDir(opts), "config.json");
  try {
    const raw = fs.readFileSync(cfgPath, "utf8");
    const parsed = JSON.parse(raw);
    return sanitizeConfig(parsed, defaults);
  } catch (err) {
    if (err.code === "ENOENT") return defaults;
    return defaults;
  }
}

export function saveConfig(patch, opts = {}) {
  const current = loadConfig(opts);
  const next = sanitizeConfig(patch, current);
  const cfgPath = path.join(getConfigDir(opts), "config.json");
  atomicWriteFileSync(cfgPath, JSON.stringify(next, null, 2) + "\n", 0o600);
  return next;
}

export function resetConfig(opts = {}) {
  const defaults = getDefaultConfig(opts);
  const cfgPath = path.join(getConfigDir(opts), "config.json");
  atomicWriteFileSync(cfgPath, JSON.stringify(defaults, null, 2) + "\n", 0o600);
  return defaults;
}

export function toPublicConfig(cfg) {
  const { quotatrackerPassword, ...rest } = cfg;
  return {
    ...rest,
    defaultCwdDisplay: contractHome(cfg.defaultCwd),
    hasQuotatrackerPassword: Boolean(quotatrackerPassword || process.env.QUOTATRACKER_PASSWORD),
    cliOrchestratorDefaults: readCliOrchestratorDefaults(),
  };
}
