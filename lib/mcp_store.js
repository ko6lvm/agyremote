import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  atomicWriteFileSync,
  buildSpawnCommand,
  findExecutableBinary,
  getConfigDir,
} from "./config.js";
import { resolveDotGeminiConfigDir } from "./customizations_sync.js";
import { pathLookupKey } from "./projects.js";

const execFileAsync = promisify(execFile);
const NATIVE_MCP_NAME_UNSAFE_RE = /[\x00-\x1f\x7f&|<>^%!"'`$;()]/;

export const MCP_SERVERS_FILENAME = "mcp_servers.json";
export const MCP_SECRETS_FILENAME = "mcp_secrets.json";
export const MCP_SERVER_NAME_RE = /^[a-z][a-z0-9_-]{0,47}$/;
export const RESERVED_MCP_SERVER_NAMES = new Set(["agyremote", "t3-code", "t3-code-direct"]);

const ENV_REF_RE = /\$\{(?:env:)?([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g;
const PLAIN_REF_RE = /^(?:(?:Bearer|Basic|Token)\s+)?\$\{(?:env:)?[A-Za-z_][A-Za-z0-9_]*\}$/;

function resolveHomeDir(homeDir = null) {
  if (!homeDir) {
    const raw = os.homedir();
    try {
      return fs.realpathSync(raw);
    } catch {
      return path.resolve(raw);
    }
  }
  const abs = path.resolve(homeDir);
  try {
    return fs.realpathSync(abs);
  } catch {
    return abs;
  }
}

function expandHomePath(raw, homeDir, platform = process.platform) {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "";
  const effectiveHome = resolveHomeDir(homeDir);
  const pathMod = platform === "win32" ? path.win32 : path.posix;
  if (trimmed === "~") return effectiveHome;
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return pathMod.join(effectiveHome, trimmed.slice(2));
  }
  return trimmed;
}

function makeBadRequestError(message, statusCode = 400) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

export function validateMcpServerName(rawName) {
  const name = typeof rawName === "string" ? rawName.trim() : "";
  if (!MCP_SERVER_NAME_RE.test(name)) {
    throw makeBadRequestError(
      "Server name must start with a lowercase letter and use only lowercase letters, digits, '-' and '_' (1-48 chars)",
      400,
    );
  }
  if (RESERVED_MCP_SERVER_NAMES.has(name)) {
    throw makeBadRequestError(`Server name "${name}" is reserved`, 400);
  }
  return name;
}

export function suggestMcpServerName(rawName) {
  const cleaned = String(rawName || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^[^a-z]+/, "")
    .slice(0, 48);
  if (!cleaned || RESERVED_MCP_SERVER_NAMES.has(cleaned)) {
    return "mcp-server";
  }
  return cleaned;
}

export function validateMcpServerUrl(rawUrl) {
  const text = typeof rawUrl === "string" ? rawUrl.trim() : "";
  if (!text) {
    throw makeBadRequestError("HTTP MCP server URL is required", 400);
  }
  let parsed;
  try {
    parsed = new URL(text);
  } catch {
    throw makeBadRequestError("Invalid HTTP MCP server URL", 400);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw makeBadRequestError("MCP server URL must use http:// or https://", 400);
  }
  return text;
}

function secretVarKey(serverName, kind, varName) {
  return `srv:${serverName}:${kind}:${varName}`;
}

function normalizeVariableList(rawList) {
  if (!Array.isArray(rawList)) return [];
  const out = [];
  const seen = new Set();
  for (const item of rawList) {
    if (!item || typeof item !== "object") continue;
    const name = typeof item.name === "string" ? item.name.trim() : "";
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const sensitive = Boolean(item.sensitive);
    const value = item.value === undefined || item.value === null ? "" : String(item.value);
    const entry = {
      name,
      value,
      sensitive,
      ...(sensitive && item.valueRedacted ? { valueRedacted: true } : {}),
    };
    out.push(entry);
  }
  return out;
}

function normalizeOAuthConfig(rawOauth) {
  if (!rawOauth || typeof rawOauth !== "object") return undefined;
  const enabled = Boolean(rawOauth.enabled);
  const clientId = typeof rawOauth.clientId === "string" ? rawOauth.clientId.trim() : "";
  const scopes = Array.isArray(rawOauth.scopes)
    ? rawOauth.scopes.map((s) => String(s || "").trim()).filter(Boolean)
    : typeof rawOauth.scopes === "string"
      ? rawOauth.scopes
          .split(/[\s,]+/)
          .map((s) => s.trim())
          .filter(Boolean)
      : [];
  const redirectUri = typeof rawOauth.redirectUri === "string" ? rawOauth.redirectUri.trim() : "";
  let clientSecret = null;
  if (rawOauth.clientSecret && typeof rawOauth.clientSecret === "object") {
    const val =
      rawOauth.clientSecret.value === undefined || rawOauth.clientSecret.value === null
        ? ""
        : String(rawOauth.clientSecret.value);
    clientSecret = {
      value: val,
      sensitive: true,
      ...(rawOauth.clientSecret.valueRedacted ? { valueRedacted: true } : {}),
    };
  } else if (typeof rawOauth.clientSecret === "string" && rawOauth.clientSecret) {
    clientSecret = { value: rawOauth.clientSecret, sensitive: true };
  }
  if (!enabled && !clientId && !clientSecret && scopes.length === 0 && !redirectUri) {
    return undefined;
  }
  return {
    enabled,
    ...(clientId ? { clientId } : {}),
    ...(clientSecret ? { clientSecret } : {}),
    ...(scopes.length ? { scopes } : {}),
    ...(redirectUri ? { redirectUri } : {}),
  };
}

function normalizeServerInput(rawEntry) {
  if (!rawEntry || typeof rawEntry !== "object" || Array.isArray(rawEntry)) {
    throw makeBadRequestError("Invalid MCP server configuration", 400);
  }
  const enabled = rawEntry.enabled !== false;
  const tr = rawEntry.transport;
  if (!tr || typeof tr !== "object" || Array.isArray(tr)) {
    throw makeBadRequestError("Server transport configuration is required", 400);
  }
  if (tr.type === "stdio") {
    const command = typeof tr.command === "string" ? tr.command.trim() : "";
    if (!command) {
      throw makeBadRequestError("Stdio command is required", 400);
    }
    const args = Array.isArray(tr.args)
      ? tr.args.map((a) => String(a ?? "")).filter((a) => a.length > 0)
      : typeof tr.args === "string"
        ? tr.args
            .split(/\r?\n/)
            .map((a) => a.trim())
            .filter(Boolean)
        : [];
    return {
      enabled,
      transport: {
        type: "stdio",
        command,
        args,
        env: normalizeVariableList(tr.env),
      },
    };
  }
  if (tr.type === "http") {
    const url = validateMcpServerUrl(tr.url);
    const oauth = normalizeOAuthConfig(tr.oauth);
    return {
      enabled,
      transport: {
        type: "http",
        url,
        headers: normalizeVariableList(tr.headers),
        ...(oauth ? { oauth } : {}),
      },
    };
  }
  throw makeBadRequestError(`Unsupported MCP transport type: ${String(tr.type || "")}`, 400);
}

function readJsonFileSafe(filePath) {
  try {
    const text = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Parse JSON or JSONC (comments + trailing commas) safely for read-only native configs.
 */
function parseJsoncSafe(text) {
  try {
    const direct = JSON.parse(text);
    return direct && typeof direct === "object" && !Array.isArray(direct) ? direct : null;
  } catch {
    // Strip // line comments, /* */ block comments (outside strings), and trailing commas
    let out = "";
    let inStr = false;
    let esc = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      const next = text[i + 1];
      if (inStr) {
        out += ch;
        if (esc) {
          esc = false;
        } else if (ch === "\\") {
          esc = true;
        } else if (ch === '"') {
          inStr = false;
        }
        continue;
      }
      if (ch === '"') {
        inStr = true;
        out += ch;
        continue;
      }
      if (ch === "/" && next === "/") {
        while (i < text.length && text[i] !== "\n") i++;
        out += "\n";
        continue;
      }
      if (ch === "/" && next === "*") {
        i += 2;
        while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i++;
        i++;
        continue;
      }
      out += ch;
    }
    const noTrailing = out.replace(/,\s*([}\]])/g, "$1");
    try {
      const parsed = JSON.parse(noTrailing);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
}

const SENSITIVE_VAR_NAME_RE =
  /(?:^|[-_])(token|secret|key|apikey|pass|password|passwd|pwd|auth|authorization|cookie|credential|creds|bearer|private|pat|cert|signature|signing)(?:$|[-_])/i;
const SENSITIVE_HEADER_NAME_RE =
  /^(?:authorization|proxy-authorization|cookie|set-cookie|x-api-key|api-key|x-auth-token)$/i;
const SENSITIVE_VALUE_PREFIX_RE =
  /^(?:bearer\s+|basic\s+|token\s+|sk-[a-z0-9]|gh[pousr]_|github_pat_|xox[baprs]-|AIza[0-9A-Za-z_-]{20}|eyJ[A-Za-z0-9_-]{10,}\.)/i;

function isLikelySensitiveVar(key, value, { isHeader = false } = {}) {
  const k = String(key || "").trim();
  const v = String(value || "").trim();
  if (isHeader && SENSITIVE_HEADER_NAME_RE.test(k)) return true;
  if (SENSITIVE_VAR_NAME_RE.test(k)) return true;
  if (v && SENSITIVE_VALUE_PREFIX_RE.test(v)) return true;
  return false;
}

function normalizeMcpLookupKey(raw) {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/(?:[-_])plugin$/, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function extractDiscoveredVars(record, valuesToEnter, labelFn = (k) => k, { isHeader = false } = {}) {
  if (!record || typeof record !== "object" || Array.isArray(record)) return [];
  const out = [];
  for (const [k, v] of Object.entries(record)) {
    if (typeof v !== "string") continue;
    const trimmed = v.trim();
    if (PLAIN_REF_RE.test(trimmed)) {
      out.push({ name: k, value: trimmed, sensitive: false });
    } else if (isLikelySensitiveVar(k, trimmed, { isHeader })) {
      valuesToEnter.push(labelFn(k));
      out.push({ name: k, value: "", sensitive: true });
    } else {
      out.push({ name: k, value: v, sensitive: false });
    }
  }
  return out;
}

/**
 * Expand `${NAME}`, `${NAME:-default}`, and `${env:NAME}` references across resolved servers.
 * Any server referencing an unset variable without a default is omitted.
 */
export function expandMcpEnvironmentReferences(
  servers = [],
  lookupFn = () => undefined,
  { resolveBinaries = false, homeDir = null, platform = process.platform, env = process.env } = {},
) {
  const expanded = [];
  const omitted = [];

  for (const server of servers) {
    if (!server || !server.transport) continue;
    const missingSet = new Set();
    const expandStr = (str) =>
      String(str ?? "").replace(ENV_REF_RE, (_m, varName, fallback) => {
        const val = lookupFn(varName);
        if (fallback !== undefined) {
          return val === undefined || val === "" ? fallback : String(val);
        }
        if (val === undefined) {
          missingSet.add(varName);
          return "";
        }
        return String(val);
      });

    const expandVars = (list) =>
      (Array.isArray(list) ? list : []).map((v) => ({
        ...v,
        value: expandStr(v.value),
      }));

    let nextTransport;
    if (server.transport.type === "stdio") {
      let command = expandStr(server.transport.command);
      if (command === "~" || command.startsWith("~/") || command.startsWith("~\\")) {
        command = expandHomePath(command, homeDir, platform);
      }
      const args = (server.transport.args || []).map((a) => expandStr(a));
      const envList = expandVars(server.transport.env);

      if (missingSet.size > 0) {
        omitted.push({
          name: server.name,
          reason: "missing_env",
          missingVars: [...missingSet],
        });
        continue;
      }

      if (resolveBinaries) {
        const mergedEnv = { ...(env || {}) };
        for (const item of envList) {
          if (item.name) mergedEnv[item.name] = item.value;
        }
        command = findExecutableBinary(command, {
          env: mergedEnv,
          platform,
          homeDir: resolveHomeDir(homeDir),
          fallback: command,
        });
      }

      nextTransport = {
        type: "stdio",
        command,
        args,
        env: envList,
      };
    } else if (server.transport.type === "http") {
      const url = expandStr(server.transport.url);
      const headers = expandVars(server.transport.headers);
      let oauth = server.transport.oauth;
      if (oauth && typeof oauth === "object") {
        oauth = {
          ...oauth,
          ...(oauth.clientId !== undefined ? { clientId: expandStr(oauth.clientId) } : {}),
          ...(oauth.clientSecret
            ? {
                clientSecret: {
                  ...oauth.clientSecret,
                  value: expandStr(oauth.clientSecret.value),
                },
              }
            : {}),
        };
      }

      if (missingSet.size > 0) {
        omitted.push({
          name: server.name,
          reason: "missing_env",
          missingVars: [...missingSet],
        });
        continue;
      }

      nextTransport = {
        type: "http",
        url,
        headers,
        ...(oauth ? { oauth } : {}),
      };
    } else {
      continue;
    }

    expanded.push({
      name: server.name,
      enabled: server.enabled !== false,
      transport: nextTransport,
    });
  }

  return { servers: expanded, omitted };
}

/**
 * Read-only map of user Antigravity `mcp_config.json` server names -> `{ exists: true, disabled }`.
 */
export function readAntigravityUserMcpStatuses({ homeDir = null, geminiRoot = null } = {}) {
  const statuses = new Map();
  const configDir = resolveDotGeminiConfigDir({ homeDir, geminiRoot });
  const mainCfg = readJsonFileSafe(path.join(configDir, "mcp_config.json"));
  if (mainCfg?.mcpServers && typeof mainCfg.mcpServers === "object" && !Array.isArray(mainCfg.mcpServers)) {
    for (const [name, entry] of Object.entries(mainCfg.mcpServers)) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      statuses.set(name, {
        exists: true,
        disabled: entry.disabled === true || entry.enabled === false,
      });
    }
  }
  return statuses;
}

function readOpenCodeEnabledMcpNames({ homeDir = null } = {}) {
  const names = new Set();
  const effectiveHome = resolveHomeDir(homeDir);
  for (const filePath of [
    path.join(effectiveHome, ".config", "opencode", "opencode.json"),
    path.join(effectiveHome, ".config", "opencode", "config.json"),
  ]) {
    let rawText;
    try {
      rawText = fs.readFileSync(filePath, "utf8");
    } catch {
      continue;
    }
    const parsed = parseJsoncSafe(rawText);
    const map = parsed?.mcp;
    if (!map || typeof map !== "object" || Array.isArray(map)) continue;
    for (const [name, entry] of Object.entries(map)) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      if (entry.enabled === false) continue;
      names.add(name);
    }
  }
  return names;
}

/**
 * Enable or disable a native user Antigravity MCP server via `agy mcp enable|disable <name>`.
 */
export async function setNativeAntigravityMcpEnabled({
  name,
  enabled,
  homeDir = null,
  geminiRoot = null,
  agyBin = "",
  platform = process.platform,
  env = process.env,
  execFileFn = null,
  timeoutMs = 15_000,
} = {}) {
  const cleanName = typeof name === "string" ? name.trim() : "";
  if (
    !cleanName ||
    cleanName.length > 128 ||
    cleanName.startsWith("-") ||
    NATIVE_MCP_NAME_UNSAFE_RE.test(cleanName)
  ) {
    throw makeBadRequestError("Invalid native MCP server name", 400);
  }

  const statuses = readAntigravityUserMcpStatuses({ homeDir, geminiRoot });
  if (!statuses.has(cleanName)) {
    throw makeBadRequestError(
      `Native Antigravity MCP server not found in mcp_config.json: ${cleanName}`,
      404,
    );
  }

  const effectiveHome = resolveHomeDir(homeDir);
  const pathMod = platform === "win32" ? path.win32 : path.posix;
  const resolvedBin = findExecutableBinary("agy", {
    explicit: agyBin,
    envVars: ["AGYREMOTE_AGY_BIN", "QUOTATRACKER_AGY_BIN"],
    extraDirs: [
      pathMod.join(effectiveHome, ".local", "bin"),
      pathMod.join(effectiveHome, ".gemini", "bin"),
    ],
    fallback: null,
    platform,
    env,
    homeDir: effectiveHome,
  });
  if (!resolvedBin) {
    throw makeBadRequestError("Could not find the agy CLI binary on this device", 500);
  }

  const action = enabled ? "enable" : "disable";
  const launch = buildSpawnCommand(resolvedBin, ["mcp", action, cleanName], { platform, env });
  const runExec = typeof execFileFn === "function" ? execFileFn : execFileAsync;

  try {
    await runExec(launch.cmd, launch.args, {
      timeout: timeoutMs,
      maxBuffer: 512 * 1024,
      windowsHide: launch.windowsHide,
      env,
    });
  } catch (err) {
    const stderr = typeof err?.stderr === "string" ? err.stderr.trim() : "";
    const stdout = typeof err?.stdout === "string" ? err.stdout.trim() : "";
    const detail = stderr || stdout || err?.message || `agy mcp ${action} failed`;
    const wrapped = new Error(`Failed to ${action} native Antigravity MCP server "${cleanName}": ${detail}`);
    wrapped.statusCode = 502;
    throw wrapped;
  }

  const updated = readAntigravityUserMcpStatuses({ homeDir, geminiRoot }).get(cleanName);
  return {
    ok: true,
    name: cleanName,
    enabled: !updated?.disabled,
    disabled: Boolean(updated?.disabled),
  };
}

/**
 * Read-only set of native Antigravity profile & enabled plugin MCP server names,
 * used by AcpBridge to skip duplicate entries when injecting managed servers.
 */
export function readAntigravityProfileMcpNames({ homeDir = null, geminiRoot = null } = {}) {
  const names = new Set();
  const configDir = resolveDotGeminiConfigDir({ homeDir, geminiRoot });
  const mainCfg = readJsonFileSafe(path.join(configDir, "mcp_config.json"));
  if (mainCfg?.mcpServers && typeof mainCfg.mcpServers === "object" && !Array.isArray(mainCfg.mcpServers)) {
    for (const [name, entry] of Object.entries(mainCfg.mcpServers)) {
      if (!entry || typeof entry !== "object") continue;
      if (entry.disabled === true || entry.enabled === false) continue;
      names.add(name);
    }
  }

  const pluginsDir = path.join(configDir, "plugins");
  let pluginEnts = [];
  try {
    pluginEnts = fs.readdirSync(pluginsDir, { withFileTypes: true }).filter((e) => !e.name.startsWith("."));
  } catch {
    pluginEnts = [];
  }
  if (pluginEnts.length === 0) return names;

  const prefs = readJsonFileSafe(path.join(configDir, "config.json"));
  const pluginPrefs = prefs?.plugins && typeof prefs.plugins === "object" ? prefs.plugins : {};

  for (const ent of pluginEnts) {
    if (!ent.isDirectory()) continue;
    const pluginPref = pluginPrefs[ent.name];
    if (pluginPref && pluginPref.enabled === false) continue;
    const pluginDir = path.join(pluginsDir, ent.name);
    const manifest =
      readJsonFileSafe(path.join(pluginDir, ".claude-plugin", "plugin.json")) ||
      readJsonFileSafe(path.join(pluginDir, "plugin.json"));
    if (manifest && manifest.disabled === true && pluginPref?.enabled !== true) continue;
    const pluginMcp = readJsonFileSafe(path.join(pluginDir, "mcp_config.json"));
    if (pluginMcp?.mcpServers && typeof pluginMcp.mcpServers === "object") {
      for (const [srvName, entry] of Object.entries(pluginMcp.mcpServers)) {
        if (!entry || typeof entry !== "object") continue;
        if (entry.disabled === true || entry.enabled === false) continue;
        names.add(`${ent.name}_${srvName}`);
      }
    }
  }
  return names;
}

/**
 * Read-only scan of native MCP configurations (Antigravity, enabled plugins, OpenCode).
 * Strips literal secrets while preserving plain `${ENV}` references.
 */
export function discoverNativeMcpServers({ homeDir = null, geminiRoot = null } = {}) {
  const effectiveHome = resolveHomeDir(homeDir);
  const dotGeminiConfigDir = resolveDotGeminiConfigDir({ homeDir: effectiveHome, geminiRoot });
  const dotGeminiDir = path.dirname(dotGeminiConfigDir);

  const sources = [
    {
      agent: "Antigravity",
      provider: "agy",
      sourceKind: "agy_user",
      file: path.join(dotGeminiConfigDir, "mcp_config.json"),
      format: "mcpServers",
    },
    {
      agent: "Antigravity (legacy)",
      provider: "agy",
      file: path.join(dotGeminiDir, "antigravity", "mcp_config.json"),
      format: "mcpServers",
    },
    {
      agent: "OpenCode",
      provider: "opencode",
      file: path.join(effectiveHome, ".config", "opencode", "opencode.json"),
      format: "opencode",
    },
    {
      agent: "OpenCode",
      provider: "opencode",
      file: path.join(effectiveHome, ".config", "opencode", "config.json"),
      format: "opencode",
    },
  ];

  const pluginsDir = path.join(dotGeminiConfigDir, "plugins");
  const pluginByNormKey = new Map();
  try {
    const prefs = readJsonFileSafe(path.join(dotGeminiConfigDir, "config.json"));
    const pluginPrefs = prefs?.plugins && typeof prefs.plugins === "object" ? prefs.plugins : {};
    for (const ent of fs.readdirSync(pluginsDir, { withFileTypes: true })) {
      if (!ent.isDirectory() || ent.name.startsWith(".")) continue;
      const pluginPref = pluginPrefs[ent.name];
      if (pluginPref?.enabled === false) continue;
      const pluginDir = path.join(pluginsDir, ent.name);
      const manifest =
        readJsonFileSafe(path.join(pluginDir, ".claude-plugin", "plugin.json")) ||
        readJsonFileSafe(path.join(pluginDir, "plugin.json"));
      if (manifest && manifest.disabled === true && pluginPref?.enabled !== true) continue;
      const meta = {
        dirName: ent.name,
        name: typeof manifest?.name === "string" ? manifest.name.trim() : "",
        displayName:
          (typeof manifest?.displayName === "string" && manifest.displayName.trim()) ||
          (typeof manifest?.name === "string" && manifest.name.trim()) ||
          ent.name,
      };
      for (const k of [ent.name, meta.name]) {
        const nk = normalizeMcpLookupKey(k);
        if (nk && !pluginByNormKey.has(nk)) pluginByNormKey.set(nk, meta);
      }
      sources.push({
        agent: meta.displayName || ent.name,
        pluginDisplayName: meta.displayName,
        provider: "agy",
        file: path.join(pluginDir, "mcp_config.json"),
        format: "mcpServers",
      });
    }
  } catch {
    // Absent
  }

  const discovered = [];
  const seenKeys = new Set();

  for (const src of sources) {
    let rawText;
    try {
      rawText = fs.readFileSync(src.file, "utf8");
    } catch {
      continue;
    }
    const parsed = parseJsoncSafe(rawText);
    if (!parsed) continue;

    if (src.format === "mcpServers") {
      const map = parsed.mcpServers;
      if (!map || typeof map !== "object" || Array.isArray(map)) continue;
      for (const [rawName, entry] of Object.entries(map)) {
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
        const disabled = entry.disabled === true || entry.enabled === false;
        const valuesToEnter = [];
        let transport = null;
        let unsupported = null;

        if (typeof entry.command === "string" && entry.command.trim()) {
          transport = {
            type: "stdio",
            command: entry.command.trim(),
            args: Array.isArray(entry.args) ? entry.args.map((a) => String(a ?? "")) : [],
            env: extractDiscoveredVars(entry.env, valuesToEnter),
          };
        } else {
          const url = entry.url || entry.serverUrl || entry.httpUrl || "";
          if (typeof url !== "string" || !url.trim()) continue;
          if (entry.type === "sse") {
            unsupported = "sse";
          } else {
            transport = {
              type: "http",
              url: url.trim(),
              headers: extractDiscoveredVars(entry.headers, valuesToEnter, (k) => `${k} header`, {
                isHeader: true,
              }),
            };
          }
        }

        const dedupeKey = `${src.provider}:${rawName}:${transport?.type || unsupported}:${transport?.command || transport?.url || ""}`;
        if (seenKeys.has(dedupeKey)) continue;
        seenKeys.add(dedupeKey);

        discovered.push({
          name: rawName,
          suggestedName: suggestMcpServerName(rawName),
          agent: src.agent,
          provider: src.provider,
          file: src.file,
          disabled,
          ...(src.sourceKind === "agy_user" ? { canToggleNative: true } : {}),
          ...(unsupported ? { unsupported } : { transport }),
          valuesToEnter,
        });
      }
    } else if (src.format === "opencode") {
      const map = parsed.mcp;
      if (!map || typeof map !== "object" || Array.isArray(map)) continue;
      for (const [rawName, entry] of Object.entries(map)) {
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
        const disabled = entry.enabled === false;
        const valuesToEnter = [];
        let transport = null;
        let unsupported = null;

        if (entry.type === "local" && Array.isArray(entry.command) && entry.command.length > 0) {
          transport = {
            type: "stdio",
            command: String(entry.command[0] || "").trim(),
            args: entry.command.slice(1).map((a) => String(a ?? "")),
            env: extractDiscoveredVars(entry.environment || entry.env, valuesToEnter),
          };
        } else if (entry.type === "remote" && typeof entry.url === "string" && entry.url.trim()) {
          transport = {
            type: "http",
            url: entry.url.trim(),
            headers: extractDiscoveredVars(entry.headers, valuesToEnter, (k) => `${k} header`, {
              isHeader: true,
            }),
          };
        } else if (entry.type === "sse") {
          unsupported = "sse";
        } else {
          continue;
        }

        const dedupeKey = `${src.provider}:${rawName}:${transport?.type || unsupported}:${transport?.command || transport?.url || ""}`;
        if (seenKeys.has(dedupeKey)) continue;
        seenKeys.add(dedupeKey);

        discovered.push({
          name: rawName,
          suggestedName: suggestMcpServerName(rawName),
          agent: src.agent,
          provider: src.provider,
          file: src.file,
          disabled,
          ...(src.sourceKind === "agy_user" ? { canToggleNative: true } : {}),
          ...(unsupported ? { unsupported } : { transport }),
          valuesToEnter,
        });
      }
    }
  }

  // Include built-in/plugin runtime MCP tool caches under antigravity-cli/mcp/ (read-only).
  const agyMcpCacheDir = geminiRoot
    ? path.join(path.resolve(geminiRoot), "mcp")
    : path.join(dotGeminiDir, "antigravity-cli", "mcp");
  try {
    for (const ent of fs.readdirSync(agyMcpCacheDir, { withFileTypes: true })) {
      if (!ent.isDirectory() || ent.name.startsWith(".")) continue;
      const dirPath = path.join(agyMcpCacheDir, ent.name);
      let toolCount = 0;
      try {
        toolCount = fs
          .readdirSync(dirPath, { withFileTypes: true })
          .filter((f) => f.isFile() && f.name.endsWith(".json")).length;
      } catch {
        toolCount = 0;
      }
      const norm = normalizeMcpLookupKey(ent.name);
      const matchedPlugin = pluginByNormKey.get(norm) || null;
      const existingItem = discovered.find(
        (d) => d.provider === "agy" && normalizeMcpLookupKey(d.name) === norm,
      );
      if (existingItem) {
        if (toolCount > 0) existingItem.toolCount = toolCount;
        if (!existingItem.displayName && matchedPlugin?.displayName) {
          existingItem.displayName = matchedPlugin.displayName;
        }
        continue;
      }
      discovered.push({
        name: ent.name,
        displayName: matchedPlugin?.displayName || null,
        suggestedName: suggestMcpServerName(ent.name),
        agent: matchedPlugin ? "Antigravity plugin" : "Antigravity",
        provider: "agy",
        file: dirPath,
        disabled: false,
        readOnlyNative: true,
        toolCount,
        valuesToEnter: [],
      });
    }
  } catch {
    // Absent
  }

  return discovered.sort((a, b) => (a.displayName || a.name).localeCompare(b.displayName || b.name));
}

export class McpStore {
  constructor({
    configDir = "",
    homeDir = null,
    geminiRoot = null,
    env = process.env,
    platform = process.platform,
    getAgyBin = null,
    execFileFn = null,
  } = {}) {
    this.configDir = getConfigDir(configDir ? { configDir } : {});
    this.homeDir = resolveHomeDir(homeDir);
    this.geminiRoot = geminiRoot || null;
    this.env = env || process.env;
    this.platform = platform;
    this.getAgyBin = typeof getAgyBin === "function" ? getAgyBin : null;
    this.execFileFn = typeof execFileFn === "function" ? execFileFn : null;
    this.serversPath = path.join(this.configDir, MCP_SERVERS_FILENAME);
    this.secretsPath = path.join(this.configDir, MCP_SECRETS_FILENAME);
    this._serversState = this._loadServersState();
    this._secretsState = this._loadSecretsState();
  }

  _loadServersState() {
    const raw = readJsonFileSafe(this.serversPath);
    const out = {
      version: 1,
      gatewayEnabled: raw?.gatewayEnabled !== false,
      servers: {},
      projectOverrides: {},
    };
    if (raw?.servers && typeof raw.servers === "object" && !Array.isArray(raw.servers)) {
      for (const [rawName, entry] of Object.entries(raw.servers)) {
        try {
          const name = validateMcpServerName(rawName);
          out.servers[name] = normalizeServerInput(entry);
        } catch {
          // Skip invalid entries
        }
      }
    }
    if (
      raw?.projectOverrides &&
      typeof raw.projectOverrides === "object" &&
      !Array.isArray(raw.projectOverrides)
    ) {
      for (const [projKey, srvMap] of Object.entries(raw.projectOverrides)) {
        if (!projKey || !srvMap || typeof srvMap !== "object" || Array.isArray(srvMap)) continue;
        const cleanMap = {};
        for (const [srvName, ov] of Object.entries(srvMap)) {
          if (!MCP_SERVER_NAME_RE.test(srvName) || !ov || typeof ov !== "object") continue;
          if (typeof ov.enabled === "boolean") {
            cleanMap[srvName] = { enabled: ov.enabled };
          }
        }
        if (Object.keys(cleanMap).length > 0) {
          out.projectOverrides[projKey] = cleanMap;
        }
      }
    }
    return out;
  }

  _loadSecretsState() {
    const raw = readJsonFileSafe(this.secretsPath);
    const variables = {};
    if (raw?.variables && typeof raw.variables === "object" && !Array.isArray(raw.variables)) {
      for (const [k, v] of Object.entries(raw.variables)) {
        if (typeof k === "string" && typeof v === "string") {
          variables[k] = v;
        }
      }
    }
    const oauthTokens = {};
    if (raw?.oauthTokens && typeof raw.oauthTokens === "object" && !Array.isArray(raw.oauthTokens)) {
      for (const [k, v] of Object.entries(raw.oauthTokens)) {
        if (typeof k === "string" && v && typeof v === "object" && typeof v.accessToken === "string") {
          oauthTokens[k] = { ...v };
        }
      }
    }
    const oauthClients = {};
    if (raw?.oauthClients && typeof raw.oauthClients === "object" && !Array.isArray(raw.oauthClients)) {
      for (const [k, v] of Object.entries(raw.oauthClients)) {
        if (typeof k === "string" && v && typeof v === "object" && typeof v.clientId === "string") {
          oauthClients[k] = { ...v };
        }
      }
    }
    return { version: 1, variables, oauthTokens, oauthClients };
  }

  _persistServers() {
    atomicWriteFileSync(
      this.serversPath,
      JSON.stringify(this._serversState, null, 2) + "\n",
      0o600,
      { platform: this.platform },
    );
  }

  _persistSecrets() {
    atomicWriteFileSync(
      this.secretsPath,
      JSON.stringify(this._secretsState, null, 2) + "\n",
      0o600,
      { platform: this.platform },
    );
  }

  _redactServer(name, entry) {
    const vars = this._secretsState.variables;
    const redactVarList = (list, kind) =>
      (list || []).map((v) => {
        if (!v.sensitive) {
          return { name: v.name, value: v.value, sensitive: false };
        }
        const hasSecret = Boolean(vars[secretVarKey(name, kind, v.name)]);
        return {
          name: v.name,
          value: "",
          sensitive: true,
          ...(hasSecret ? { valueRedacted: true } : {}),
        };
      });

    if (entry.transport.type === "stdio") {
      return {
        enabled: entry.enabled !== false,
        transport: {
          type: "stdio",
          command: entry.transport.command,
          args: [...entry.transport.args],
          env: redactVarList(entry.transport.env, "env"),
        },
      };
    }

    const oauth = entry.transport.oauth
      ? {
          enabled: Boolean(entry.transport.oauth.enabled),
          ...(entry.transport.oauth.clientId ? { clientId: entry.transport.oauth.clientId } : {}),
          ...(entry.transport.oauth.clientSecret
            ? {
                clientSecret: {
                  value: "",
                  sensitive: true,
                  ...(vars[secretVarKey(name, "oauth", "clientSecret")]
                    ? { valueRedacted: true }
                    : {}),
                },
              }
            : {}),
          ...(entry.transport.oauth.scopes?.length
            ? { scopes: [...entry.transport.oauth.scopes] }
            : {}),
          ...(entry.transport.oauth.redirectUri
            ? { redirectUri: entry.transport.oauth.redirectUri }
            : {}),
        }
      : undefined;

    return {
      enabled: entry.enabled !== false,
      transport: {
        type: "http",
        url: entry.transport.url,
        headers: redactVarList(entry.transport.headers, "header"),
        ...(oauth ? { oauth } : {}),
      },
    };
  }

  _materializeServer(name, entry) {
    const vars = this._secretsState.variables;
    const fillVarList = (list, kind) =>
      (list || []).map((v) => {
        if (!v.sensitive) {
          return { name: v.name, value: v.value, sensitive: false };
        }
        const secretVal = v.value
          ? v.value
          : v.valueRedacted
            ? vars[secretVarKey(name, kind, v.name)] ?? ""
            : "";
        return { name: v.name, value: secretVal, sensitive: true };
      });

    if (entry.transport.type === "stdio") {
      return {
        name,
        enabled: entry.enabled !== false,
        transport: {
          type: "stdio",
          command: entry.transport.command,
          args: [...entry.transport.args],
          env: fillVarList(entry.transport.env, "env"),
        },
      };
    }

    let oauth;
    if (entry.transport.oauth) {
      const cs = entry.transport.oauth.clientSecret;
      const secretVal = cs
        ? cs.value
          ? cs.value
          : cs.valueRedacted
            ? vars[secretVarKey(name, "oauth", "clientSecret")] ?? ""
            : ""
        : "";
      oauth = {
        ...entry.transport.oauth,
        ...(entry.transport.oauth.scopes ? { scopes: [...entry.transport.oauth.scopes] } : {}),
        ...(cs ? { clientSecret: { value: secretVal, sensitive: true } } : {}),
      };
    }

    return {
      name,
      enabled: entry.enabled !== false,
      transport: {
        type: "http",
        url: entry.transport.url,
        headers: fillVarList(entry.transport.headers, "header"),
        ...(oauth ? { oauth } : {}),
      },
    };
  }

  _deleteSecretsForServer(name, { keepOAuth = false } = {}) {
    const prefix = `srv:${name}:`;
    let changed = false;
    for (const k of Object.keys(this._secretsState.variables)) {
      if (k.startsWith(prefix)) {
        delete this._secretsState.variables[k];
        changed = true;
      }
    }
    if (!keepOAuth) {
      if (this._secretsState.oauthTokens[name]) {
        delete this._secretsState.oauthTokens[name];
        changed = true;
      }
      for (const k of Object.keys(this._secretsState.oauthClients)) {
        const entry = this._secretsState.oauthClients[k];
        if (k === name || k.startsWith(`${name}:`) || entry?.serverName === name) {
          delete this._secretsState.oauthClients[k];
          changed = true;
        }
      }
    }
    return changed;
  }

  isGatewayEnabled() {
    return this._serversState.gatewayEnabled !== false;
  }

  setGatewayEnabled(enabled) {
    this._serversState.gatewayEnabled = Boolean(enabled);
    this._persistServers();
    return this.isGatewayEnabled();
  }

  getPublicSnapshot() {
    const servers = {};
    for (const name of Object.keys(this._serversState.servers).sort()) {
      servers[name] = this._redactServer(name, this._serversState.servers[name]);
    }
    return {
      gatewayEnabled: this.isGatewayEnabled(),
      servers,
      projectOverrides: structuredClone(this._serversState.projectOverrides),
    };
  }

  getMaterializedServer(rawName) {
    const name = typeof rawName === "string" ? rawName.trim() : "";
    const entry = this._serversState.servers[name];
    if (!entry) return null;
    return this._materializeServer(name, entry);
  }

  getResolvedServer(rawName, { env = this.env } = {}) {
    const mat = this.getMaterializedServer(rawName);
    if (!mat) return null;
    const lookupEnv = env || this.env || process.env;
    const { servers, omitted } = expandMcpEnvironmentReferences(
      [mat],
      (varName) => lookupEnv[varName],
      {
        resolveBinaries: false,
        homeDir: this.homeDir,
        platform: this.platform,
        env: lookupEnv,
      },
    );
    if (servers.length === 0) {
      return { server: null, omitted: omitted[0] || null };
    }
    return { server: servers[0], omitted: null };
  }

  saveServer(rawName, rawEntry, { renameFrom = "", requireNew = false } = {}) {
    const name = validateMcpServerName(rawName);
    const oldName = typeof renameFrom === "string" ? renameFrom.trim() : "";
    if (oldName && oldName !== name) {
      validateMcpServerName(oldName);
    }
    if (requireNew && this._serversState.servers[name]) {
      throw makeBadRequestError(`MCP server "${name}" already exists`, 409);
    }

    const normalized = normalizeServerInput(rawEntry);
    const sourceName = oldName && oldName !== name ? oldName : name;
    const prevEntry = this._serversState.servers[sourceName] || null;
    const prevVars = { ...this._secretsState.variables };

    // Determine next secrets for target server name
    const nextVarsForName = {};
    const processVarList = (list, kind) =>
      list.map((v) => {
        if (!v.sensitive) {
          return { name: v.name, value: v.value, sensitive: false };
        }
        const dstKey = secretVarKey(name, kind, v.name);
        const srcKey = secretVarKey(sourceName, kind, v.name);
        if (v.value.length > 0) {
          nextVarsForName[dstKey] = v.value;
          return { name: v.name, value: "", sensitive: true, valueRedacted: true };
        }
        if (v.valueRedacted && prevVars[srcKey]) {
          nextVarsForName[dstKey] = prevVars[srcKey];
          return { name: v.name, value: "", sensitive: true, valueRedacted: true };
        }
        return { name: v.name, value: "", sensitive: true };
      });

    let storedEntry;
    if (normalized.transport.type === "stdio") {
      storedEntry = {
        enabled: normalized.enabled,
        transport: {
          type: "stdio",
          command: normalized.transport.command,
          args: normalized.transport.args,
          env: processVarList(normalized.transport.env, "env"),
        },
      };
    } else {
      const headers = processVarList(normalized.transport.headers, "header");
      let oauth = normalized.transport.oauth;
      if (oauth?.clientSecret) {
        const cs = oauth.clientSecret;
        const dstKey = secretVarKey(name, "oauth", "clientSecret");
        const srcKey = secretVarKey(sourceName, "oauth", "clientSecret");
        if (cs.value.length > 0) {
          nextVarsForName[dstKey] = cs.value;
          oauth = { ...oauth, clientSecret: { value: "", sensitive: true, valueRedacted: true } };
        } else if (cs.valueRedacted && prevVars[srcKey]) {
          nextVarsForName[dstKey] = prevVars[srcKey];
          oauth = { ...oauth, clientSecret: { value: "", sensitive: true, valueRedacted: true } };
        } else {
          oauth = { ...oauth, clientSecret: { value: "", sensitive: true } };
        }
      }
      storedEntry = {
        enabled: normalized.enabled,
        transport: {
          type: "http",
          url: normalized.transport.url,
          headers,
          ...(oauth ? { oauth } : {}),
        },
      };
    }

    const prevUrl = prevEntry?.transport?.type === "http" ? prevEntry.transport.url : null;
    const nextUrl = storedEntry.transport.type === "http" ? storedEntry.transport.url : null;
    const urlChanged = prevUrl !== nextUrl;

    // Migrate OAuth state if renaming with identical URL
    let keptToken = null;
    let keptClients = [];
    if (!urlChanged && nextUrl) {
      if (this._secretsState.oauthTokens[sourceName]?.serverUrl === nextUrl) {
        keptToken = { ...this._secretsState.oauthTokens[sourceName] };
      }
      for (const [ck, cv] of Object.entries(this._secretsState.oauthClients)) {
        if (
          (ck === sourceName || ck.startsWith(`${sourceName}:`) || cv?.serverName === sourceName) &&
          cv?.serverUrl === nextUrl
        ) {
          keptClients.push([ck, cv]);
        }
      }
    }

    // Clear old secrets for both target and source
    this._deleteSecretsForServer(name);
    if (oldName && oldName !== name) {
      this._deleteSecretsForServer(oldName);
      delete this._serversState.servers[oldName];
      for (const overrides of Object.values(this._serversState.projectOverrides)) {
        if (overrides[oldName] !== undefined) {
          if (overrides[name] === undefined) {
            overrides[name] = overrides[oldName];
          }
          delete overrides[oldName];
        }
      }
    }

    for (const [k, v] of Object.entries(nextVarsForName)) {
      this._secretsState.variables[k] = v;
    }
    if (keptToken) {
      this._secretsState.oauthTokens[name] = keptToken;
    }
    if (keptClients.length > 0) {
      for (const [ck, cv] of keptClients) {
        const suffix = ck.startsWith(`${sourceName}:`) ? ck.slice(sourceName.length) : "";
        const nextKey = suffix ? `${name}${suffix}` : name;
        this._secretsState.oauthClients[nextKey] = { ...cv, serverName: name };
      }
    }

    this._serversState.servers[name] = storedEntry;
    this._persistSecrets();
    this._persistServers();
    return this._redactServer(name, storedEntry);
  }

  setServerEnabled(rawName, enabled) {
    const name = validateMcpServerName(rawName);
    const entry = this._serversState.servers[name];
    if (!entry) {
      throw makeBadRequestError(`Unknown MCP server: ${name}`, 404);
    }
    entry.enabled = Boolean(enabled);
    this._persistServers();
    return this._redactServer(name, entry);
  }

  deleteServer(rawName) {
    const name = validateMcpServerName(rawName);
    const existed = Boolean(this._serversState.servers[name]);
    delete this._serversState.servers[name];
    for (const [projKey, overrides] of Object.entries(this._serversState.projectOverrides)) {
      delete overrides[name];
      if (Object.keys(overrides).length === 0) {
        delete this._serversState.projectOverrides[projKey];
      }
    }
    const secretsChanged = this._deleteSecretsForServer(name);
    if (secretsChanged) this._persistSecrets();
    if (existed) this._persistServers();
    return existed;
  }

  setProjectOverride(projectKey, rawServerName, enabledOrNull) {
    const key = typeof projectKey === "string" ? projectKey.trim() : "";
    if (!key) {
      throw makeBadRequestError("Project key is required", 400);
    }
    const name = validateMcpServerName(rawServerName);
    if (enabledOrNull === null || enabledOrNull === undefined) {
      if (this._serversState.projectOverrides[key]) {
        delete this._serversState.projectOverrides[key][name];
        if (Object.keys(this._serversState.projectOverrides[key]).length === 0) {
          delete this._serversState.projectOverrides[key];
        }
        this._persistServers();
      }
      return this.getPublicSnapshot();
    }
    if (!this._serversState.servers[name]) {
      throw makeBadRequestError(`Unknown MCP server: ${name}`, 404);
    }
    this._serversState.projectOverrides[key] ||= {};
    this._serversState.projectOverrides[key][name] = { enabled: Boolean(enabledOrNull) };
    this._persistServers();
    return this.getPublicSnapshot();
  }

  getOAuthToken(rawName) {
    const name = typeof rawName === "string" ? rawName.trim() : "";
    const tok = this._secretsState.oauthTokens[name];
    return tok ? { ...tok } : null;
  }

  setOAuthToken(rawName, tokenObj) {
    const name = validateMcpServerName(rawName);
    if (!tokenObj || typeof tokenObj !== "object" || typeof tokenObj.accessToken !== "string") {
      throw makeBadRequestError("Invalid OAuth token payload", 400);
    }
    this._secretsState.oauthTokens[name] = { ...tokenObj };
    this._persistSecrets();
  }

  deleteOAuthToken(rawName) {
    const name = typeof rawName === "string" ? rawName.trim() : "";
    if (!this._secretsState.oauthTokens[name]) return false;
    delete this._secretsState.oauthTokens[name];
    this._persistSecrets();
    return true;
  }

  getOAuthClient(cacheKey) {
    const entry = this._secretsState.oauthClients[cacheKey];
    return entry ? { ...entry } : null;
  }

  setOAuthClient(cacheKey, clientObj) {
    if (!cacheKey || !clientObj || typeof clientObj.clientId !== "string") return;
    this._secretsState.oauthClients[cacheKey] = { ...clientObj };
    this._persistSecrets();
  }

  resolveEffectiveServers({ projectId = null, cwd = "", env = this.env } = {}) {
    const overridesByKey = this._serversState.projectOverrides;
    let projectOverrides = null;
    if (projectId && overridesByKey[projectId]) {
      projectOverrides = overridesByKey[projectId];
    } else if (cwd) {
      const norm = pathLookupKey(cwd, this.platform);
      if (norm && overridesByKey[norm]) {
        projectOverrides = overridesByKey[norm];
      } else if (overridesByKey[cwd]) {
        projectOverrides = overridesByKey[cwd];
      }
    }

    const candidateList = [];
    for (const name of Object.keys(this._serversState.servers).sort()) {
      const entry = this._serversState.servers[name];
      const override = projectOverrides?.[name];
      const effectiveEnabled =
        override && typeof override.enabled === "boolean" ? override.enabled : entry.enabled !== false;
      if (!effectiveEnabled) continue;
      candidateList.push(this._materializeServer(name, entry));
    }

    const lookupEnv = env || this.env || process.env;
    const { servers, omitted } = expandMcpEnvironmentReferences(
      candidateList,
      (varName) => lookupEnv[varName],
      {
        resolveBinaries: true,
        homeDir: this.homeDir,
        platform: this.platform,
        env: lookupEnv,
      },
    );

    const fingerprint =
      servers.length === 0
        ? ""
        : crypto.createHash("sha256").update(JSON.stringify(servers)).digest("hex");

    return { servers, omitted, fingerprint };
  }

  discoverNativeServers() {
    return discoverNativeMcpServers({
      homeDir: this.homeDir,
      geminiRoot: this.geminiRoot,
    });
  }

  getAntigravityProfileMcpNames() {
    return readAntigravityProfileMcpNames({
      homeDir: this.homeDir,
      geminiRoot: this.geminiRoot,
    });
  }

  getNativeShadowMap() {
    const agyUserStatuses = readAntigravityUserMcpStatuses({
      homeDir: this.homeDir,
      geminiRoot: this.geminiRoot,
    });
    const agyProfileNames = readAntigravityProfileMcpNames({
      homeDir: this.homeDir,
      geminiRoot: this.geminiRoot,
    });
    const openCodeNames = readOpenCodeEnabledMcpNames({
      homeDir: this.homeDir,
    });

    const suggestedToAgyKey = new Map();
    for (const key of agyUserStatuses.keys()) {
      const suggested = suggestMcpServerName(key);
      if (!suggested) continue;
      if (suggestedToAgyKey.has(suggested)) {
        suggestedToAgyKey.set(suggested, null);
      } else {
        suggestedToAgyKey.set(suggested, key);
      }
    }

    const shadows = {};
    for (const name of Object.keys(this._serversState.servers)) {
      if (agyUserStatuses.has(name)) {
        const st = agyUserStatuses.get(name);
        shadows[name] = {
          provider: "agy",
          agent: "Antigravity",
          name,
          enabled: !st.disabled,
          canToggleNative: true,
        };
      } else if (suggestedToAgyKey.get(name)) {
        const orig = suggestedToAgyKey.get(name);
        const st = agyUserStatuses.get(orig);
        shadows[name] = {
          provider: "agy",
          agent: "Antigravity",
          name: orig,
          enabled: !st.disabled,
          canToggleNative: true,
        };
      } else if (agyProfileNames.has(name)) {
        shadows[name] = {
          provider: "agy",
          agent: "Antigravity plugin",
          name,
          enabled: true,
          canToggleNative: false,
        };
      } else if (openCodeNames.has(name)) {
        shadows[name] = {
          provider: "opencode",
          agent: "OpenCode",
          name,
          enabled: true,
          canToggleNative: false,
        };
      }
    }
    return shadows;
  }

  async setNativeAntigravityMcpEnabled({ name, enabled, agyBin = "" } = {}) {
    const explicitBin = agyBin || (this.getAgyBin ? this.getAgyBin() : "");
    return setNativeAntigravityMcpEnabled({
      name,
      enabled,
      homeDir: this.homeDir,
      geminiRoot: this.geminiRoot,
      agyBin: explicitBin,
      platform: this.platform,
      env: this.env,
      execFileFn: this.execFileFn,
    });
  }
}
