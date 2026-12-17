import crypto from "node:crypto";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import {
  AuthStore,
  LoginRateLimiter,
  NATIVE_SESSION_TTL_SECONDS,
  SESSION_TTL_SECONDS,
  buildSessionCookie,
  getClientIp,
  isOriginAllowed,
} from "./lib/auth.js";
import { normalizePermissionPolicy } from "./lib/acp_bridge.js";
import { RunManager, normalizeRunRequest } from "./lib/run_manager.js";
import { ChatMetaStore } from "./lib/chat_meta.js";
import {
  SHARED_SETTINGS_KEYS,
  contractHome,
  expandHome,
  extractSharedSettings,
  extractUsageQuotaConfig,
  getConfigDir,
  isExecutableFile,
  loadConfig,
  resetConfig,
  resolveOpenCodeBinary,
  saveConfig,
  syncCliSettingsFile,
  toPublicConfig,
} from "./lib/config.js";
import { CompositeUsageStore } from "./lib/composite_usage.js";
import { LiveQuotaStore, normalizeQuotaPayload } from "./lib/quota.js";
import {
  GlobalCustomizationsWatcher,
  collectGlobalCustomizationsSnapshot,
} from "./lib/customizations_sync.js";
import { NodeRegistry } from "./lib/node_registry.js";
import { McpStore } from "./lib/mcp_store.js";
import { McpOAuthManager } from "./lib/mcp_oauth.js";
import { McpGateway } from "./lib/mcp_gateway.js";
import { formatNodeScopedId, parseNodeScopedId } from "./lib/node_tunnel.js";
import { installSpokeAutostart, uninstallSpokeAutostart } from "./lib/autostart.js";
import { AgyCliUpdater } from "./lib/agy_cli_updater.js";
import { runPairCli, runSpokeCli } from "./lib/spoke_agent.js";
import { AntigravityProjectStore, isGenericSessionTitle, isWithinDir, pathLookupKey } from "./lib/projects.js";
import { createDefaultProviderRegistry } from "./lib/provider_registry.js";
import { StateStore } from "./lib/state_store.js";
import {
  applyAutoArchive,
  inspectStorageUsage,
  runConversationCompact,
  runStorageCleanup,
} from "./lib/storage_retention.js";
import { DEFAULT_PAGE_LIMIT, MAX_PAGE_LIMIT } from "./lib/model_state.js";
import { pickModelRates } from "./lib/pricing.js";
import {
  buildHandoffBrief,
  discoverSessionArtifacts,
  estimateHandoffCost,
  estimateHandoffTokens,
  readSessionArtifactsContent,
  wrapHandoffEnvelope,
} from "./lib/handoff.js";
import { ThreadStore, computeSessionBoundary } from "./lib/threads.js";
import { readSwarmState, SwarmWatcher } from "./lib/swarm.js";
import { readTranscriptPageFromDisk } from "./lib/transcript_reader.js";
import { TranscriptWatcher } from "./lib/transcript_watcher.js";
import { TerminalManager } from "./lib/terminal.js";
import {
  SAFETY_MONITOR_UNATTRIBUTED_CID,
  TranscriptUsageStore,
  formatUsageCsv,
  getChatDetail,
  getSessionEnvUsageSummary,
  queryOverview,
  queryUsage,
} from "./lib/usage.js";
import {
  createWorkspaceFolder,
  discoverSkillCommands,
  getEnvironmentInfo,
  getFileTree,
  getGitChanges,
  getGitSummary,
  listSubdirectories,
  listWorkspaces,
  parseSessionTranscriptUsage,
  readWorkspaceFile,
  readWorkspaceImageRaw,
} from "./lib/workspace.js";
import { attachWebSocketServer } from "./lib/ws.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, "public");

function readPackageVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "package.json"), "utf8"));
    if (typeof pkg?.version === "string" && pkg.version.trim()) return pkg.version.trim();
  } catch {
    // Fall back below
  }
  return "0.2.1";
}

const APP_VERSION = readPackageVersion();

const AUTH_BODY_LIMIT = 4096;
const JSON_BODY_LIMIT = 128 * 1024;
const PROMPT_BODY_LIMIT = 16 * 1024 * 1024;

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function sendJson(res, status, data, extraHeaders = {}, req = null) {
  const rawBuf = Buffer.from(JSON.stringify(data), "utf8");
  const ae = String(req?.headers?.["accept-encoding"] || "");
  if (rawBuf.length > 4096 && /\bgzip\b/i.test(ae)) {
    const gz = zlib.gzipSync(rawBuf);
    res.writeHead(status, {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Encoding": "gzip",
      "Content-Length": gz.length,
      "Vary": "Accept-Encoding",
      "Cache-Control": "no-store",
      ...extraHeaders,
    });
    res.end(gz);
    return;
  }
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": rawBuf.length,
    "Cache-Control": "no-store",
    ...extraHeaders,
  });
  res.end(rawBuf);
}

function sendRedirect(res, location, extraHeaders = {}) {
  res.writeHead(302, {
    Location: location,
    "Cache-Control": "no-store",
    ...extraHeaders,
  });
  res.end();
}

function readBodyLimited(req, limitBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;

    req.on("data", (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > limitBytes) {
        settled = true;
        const err = new Error("Payload too large");
        err.statusCode = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
    req.on("error", (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

async function readJsonBody(req, limitBytes = JSON_BODY_LIMIT) {
  const raw = await readBodyLimited(req, limitBytes);
  if (!raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      const err = new Error("JSON body must be an object");
      err.statusCode = 400;
      throw err;
    }
    return parsed;
  } catch (err) {
    if (err.statusCode) throw err;
    const e = new Error("Malformed JSON body");
    e.statusCode = 400;
    throw e;
  }
}

const COMPRESSIBLE_PUBLIC_EXTS = new Set([".html", ".css", ".js", ".json", ".svg"]);
const publicAssetCache = new Map();

function ifNoneMatchMatches(headerVal, etag) {
  if (!headerVal || !etag) return false;
  const cleanTarget = String(etag).replace(/^W\//, "");
  const raw = String(headerVal).trim();
  if (raw === "*") return true;
  for (const part of raw.split(",")) {
    const token = part.trim().replace(/^W\//, "");
    if (token && token === cleanTarget) return true;
  }
  return false;
}

function servePublicFile(req, res, relFile) {
  let decoded;
  try {
    decoded = decodeURIComponent(relFile);
  } catch {
    res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
    res.end("Bad Request");
    return;
  }
  const cleanRel = decoded.replace(/^\/+/, "");
  const resolved = path.resolve(PUBLIC_DIR, cleanRel);
  if (resolved !== PUBLIC_DIR && !resolved.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
    res.end("Forbidden");
    return;
  }

  const sendCachedEntry = (entry, contentType) => {
    const isHead = req?.method === "HEAD";
    if (ifNoneMatchMatches(req?.headers?.["if-none-match"], entry.etag)) {
      res.writeHead(304, {
        ETag: entry.etag,
        "Cache-Control": "no-cache",
        Vary: "Accept-Encoding",
        "X-Content-Type-Options": "nosniff",
      });
      res.end();
      return;
    }
    const ae = String(req?.headers?.["accept-encoding"] || "");
    const useGzip = Boolean(entry.gz) && /\bgzip\b/i.test(ae);
    const bodyBuf = useGzip ? entry.gz : entry.raw;
    const headers = {
      "Content-Type": contentType,
      "Content-Length": bodyBuf.length,
      ETag: entry.etag,
      "Cache-Control": "no-cache",
      Vary: "Accept-Encoding",
      "X-Content-Type-Options": "nosniff",
    };
    if (useGzip) {
      headers["Content-Encoding"] = "gzip";
    }
    res.writeHead(200, headers);
    res.end(isHead ? undefined : bodyBuf);
  };

  fs.stat(resolved, (statErr, st) => {
    if (statErr || !st.isFile()) {
      const code = statErr?.code === "ENOENT" || (st && !st.isFile()) ? 404 : 500;
      res.writeHead(code, {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(code === 404 ? "Not Found" : "Internal Server Error");
      return;
    }
    const ext = path.extname(resolved).toLowerCase();
    const contentType = MIME_TYPES[ext] || "application/octet-stream";
    const cached = publicAssetCache.get(resolved);
    if (
      cached &&
      cached.mtimeMs === st.mtimeMs &&
      cached.ctimeMs === st.ctimeMs &&
      cached.size === st.size
    ) {
      sendCachedEntry(cached, contentType);
      return;
    }
    fs.readFile(resolved, (err, content) => {
      if (err) {
        res.writeHead(err.code === "ENOENT" ? 404 : 500, {
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "no-store",
        });
        res.end(err.code === "ENOENT" ? "Not Found" : "Internal Server Error");
        return;
      }
      const etag = `"${crypto.createHash("sha1").update(content).digest("hex").slice(0, 16)}"`;
      const gz =
        COMPRESSIBLE_PUBLIC_EXTS.has(ext) && content.length > 1024
          ? zlib.gzipSync(content)
          : null;
      const entry = {
        mtimeMs: st.mtimeMs,
        ctimeMs: st.ctimeMs,
        size: st.size,
        etag,
        raw: content,
        gz,
      };
      publicAssetCache.set(resolved, entry);
      sendCachedEntry(entry, contentType);
    });
  });
}

export function createAppServer(opts = {}) {
  const host = opts.host || process.env.HOST || "127.0.0.1";
  const port = opts.port !== undefined ? Number(opts.port) : Number(process.env.PORT || 5003);
  const configOpts = {
    ...(opts.configDir ? { configDir: opts.configDir } : {}),
    ...(opts.geminiRoot ? { geminiRoot: opts.geminiRoot } : {}),
  };
  const spokeMode = Boolean(opts.spokeMode);
  const internalToken = spokeMode ? String(opts.internalToken || "") : null;
  const noTerminal = Boolean(opts.noTerminal);
  const lockMachineConfig = Boolean(opts.lockMachineConfig);

  let currentConfig = loadConfig(configOpts);
  const auth = spokeMode ? null : opts.auth || new AuthStore({ ...configOpts, authPath: opts.authPath });
  const stateStore = spokeMode
    ? opts.stateStore || null
    : opts.stateStore ||
      new StateStore({
        configDir: configOpts.configDir,
        stateDbPath: opts.stateDbPath,
      });
  if (!spokeMode && stateStore && !opts.chatMetaStore) {
    stateStore.migrateLegacyChatMeta(
      opts.metaPath || path.join(getConfigDir(configOpts), "chat_meta.json"),
    );
  }
  const chatMetaStore =
    opts.chatMetaStore ||
    (spokeMode
      ? {
          get: () => ({ title: null, customTitle: null, archived: false, archivedAt: null, updatedAt: null }),
          update: () => ({}),
        }
      : new ChatMetaStore({ ...configOpts, metaPath: opts.metaPath, stateStore }));
  const threadStore = opts.threadStore || new ThreadStore(configOpts);
  const projectStore =
    opts.projectStore ||
    new AntigravityProjectStore({
      geminiRoot: opts.geminiRoot,
      projectsDir: opts.projectsDir,
      homeDir: opts.homeDir,
      stateStore,
      localNodeLabel: opts.localLabel || os.hostname(),
    });
  const rawUsageStore =
    opts.usageStore ||
    new TranscriptUsageStore({
      geminiRoot: opts.geminiRoot,
      projectsDir: opts.projectsDir,
      chatMetaStore,
      stateStore: spokeMode ? null : stateStore,
      localLabel: opts.localLabel || os.hostname(),
    });
  let httpServerRef = null;
  const getLoopbackBaseUrl = () => {
    const addr = httpServerRef?.address?.();
    const listenPort = (addr && typeof addr === "object" && addr.port) || port || 5003;
    return `http://127.0.0.1:${listenPort}`;
  };
  let mcpGateway = null;
  const mcpStore =
    opts.mcpStore ||
    new McpStore({
      configDir: getConfigDir(configOpts),
      homeDir: opts.homeDir,
      geminiRoot: opts.geminiRoot,
      getAgyBin: () => currentConfig.agyBin,
      ...(opts.mcpExecFileFn || opts.execFileFn
        ? { execFileFn: opts.mcpExecFileFn || opts.execFileFn }
        : {}),
    });
  const mcpOAuth =
    opts.mcpOAuth ||
    new McpOAuthManager({
      mcpStore,
      ...(opts.oauthFetchFn ? { fetchFn: opts.oauthFetchFn } : {}),
      onTokenChanged: (serverName) => {
        mcpGateway?.serverChanged?.(serverName);
      },
    });
  mcpGateway =
    opts.mcpGateway ||
    new McpGateway({
      mcpStore,
      mcpOAuth,
      getLoopbackBaseUrl,
      ...(opts.gatewayFetchFn ? { fetchFn: opts.gatewayFetchFn } : {}),
    });
  const registry =
    opts.providerRegistry ||
    createDefaultProviderRegistry(() => currentConfig, {
      ...opts,
      configDir: getConfigDir(configOpts),
      mcpResolver: mcpGateway,
    });
  const acp = registry.getPrimary();
  const agyCliUpdater =
    opts.agyCliUpdater ||
    new AgyCliUpdater({
      getConfig: () => currentConfig,
      acpBridge: acp,
      restartAgyAcp: async ({ force = false } = {}) => {
        await registry.restartIfNeeded(currentConfig, {
          provider: "agy",
          force: true,
          deferIfBusy: !force,
        });
      },
      configDir: getConfigDir(configOpts),
      homeDir: opts.homeDir,
      lockMachineConfig,
      disableTimer: Boolean(opts.disableAgyAutoUpdateTimer || (opts.acpBridge && !opts.agyCliUpdater)),
      initialDelayMs: opts.agyUpdateInitialDelayMs ?? (spokeMode ? 25_000 : 45_000),
    });
  const nodeRegistry = spokeMode
    ? null
    : opts.nodeRegistry ||
      new NodeRegistry({
        configDir: configOpts.configDir,
        hmacSecret: auth.state.hmacSecret,
        appVersion: APP_VERSION,
        stateStore,
        onBeforeRevokeArchive: (nodeId, nodeLabel, cache) =>
          stateStore.promoteSpokeUsageToHub(nodeId, nodeLabel, cache),
        getSharedSettings: () => extractSharedSettings(currentConfig),
        getLatestAgyVersionFn: () => agyCliUpdater.getStatus().latestVersion,
        isLocalSessionFn: (sid) => isLocalSessionId(sid),
      });
  const usageStore =
    spokeMode || opts.usageStore
      ? rawUsageStore
      : new CompositeUsageStore({
          localStore: rawUsageStore,
          nodeRegistry,
          chatMetaStore,
          stateStore,
        });
  const liveQuotaStore =
    opts.liveQuotaStore ||
    new LiveQuotaStore({
      configDir: configOpts.configDir,
      statuslinePaths: opts.statuslinePaths,
      disableCliPolling: spokeMode,
      getAgyBin: () => currentConfig.agyBin,
      getTtlSeconds: () => {
        const n = Number(currentConfig.quotaTtl);
        return Number.isFinite(n) && n > 0 ? n : 600;
      },
    });
  const rateLimiter = new LoginRateLimiter();
  const nodeRateLimiter = new LoginRateLimiter();

  function verifyInternalRequest(req) {
    if (!internalToken) return { authenticated: false };
    const provided = String(req?.headers?.["x-spoke-internal"] || "");
    const a = Buffer.from(provided, "utf8");
    const b = Buffer.from(internalToken, "utf8");
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return { authenticated: false };
    }
    return { authenticated: true, sid: "spoke-internal", authMethod: "internal" };
  }

  function isLocalSessionId(sid) {
    const clean = String(sid || "").trim();
    if (!clean || clean === SAFETY_MONITOR_UNATTRIBUTED_CID) return false;
    if (threadStore.getThread(clean) || threadStore.getFork(clean)) return true;
    if (registry.sessionProviders?.has(clean)) return true;
    for (const bridge of registry.providers.values()) {
      if (bridge?.loadedSessions?.has?.(clean)) return true;
    }
    try {
      if (typeof rawUsageStore.hasLocalTranscript === "function") {
        if (rawUsageStore.hasLocalTranscript(clean)) return true;
      } else if (rawUsageStore.getRawState?.().rawTranscripts?.has?.(clean)) {
        return true;
      }
    } catch {
      // Ignore early lookup failure
    }
    return false;
  }

  function isMultiNodeRequest(req, urlObj) {
    return (
      !spokeMode &&
      Boolean(nodeRegistry) &&
      (req.headers["x-agyremote-multinode"] === "1" || urlObj.searchParams.get("nodes") === "1")
    );
  }

  function resolveTargetNodeId(_req, urlObj, { sessionId = null, explicitNodeId = null } = {}) {
    if (spokeMode || !nodeRegistry) return null;
    for (const raw of [explicitNodeId, urlObj?.searchParams?.get("nodeId")]) {
      const clean = typeof raw === "string" ? raw.trim() : "";
      if (clean && clean !== "local") return clean;
    }
    if (sessionId) {
      return nodeRegistry.resolveSessionNode(sessionId);
    }
    return null;
  }

  function stripNodeIdFromQuery(urlObj) {
    const qs = new URLSearchParams(urlObj.search);
    qs.delete("nodeId");
    const q = qs.toString();
    return q ? `${urlObj.pathname}?${q}` : urlObj.pathname;
  }

  function getLocalHomeDir() {
    return opts.homeDir ? path.resolve(opts.homeDir) : os.homedir();
  }

  function isFolderlessSqlProject(proj) {
    return Boolean(
      proj &&
        !proj.primaryCwd &&
        !(Array.isArray(proj.workspacePaths) && proj.workspacePaths.length),
    );
  }

  function resolveSqlProjectForNode(
    rawPid,
    nodeId = "local",
    { allowInactive = false, refreshLocal = true } = {},
  ) {
    if (!stateStore) return null;
    const clean = typeof rawPid === "string" ? rawPid.trim() : "";
    if (!clean) return null;
    const effNodeId = nodeId || "local";
    if (refreshLocal && effNodeId === "local") {
      try {
        projectStore.refresh();
      } catch {
        // Ignore transient scan error
      }
    }
    let resolvedId =
      stateStore.resolveCanonicalProjectId(clean, { nodeId: effNodeId }) ||
      stateStore.resolveProjectForLookup({
        nodeId: effNodeId,
        projectId: clean,
        projectKey: clean,
      })?.project?.id ||
      "";
    if (!resolvedId) {
      const direct = stateStore.getProject(clean);
      if (direct && direct.nodeId === effNodeId) {
        resolvedId = direct.id;
      }
    }
    const proj = resolvedId ? stateStore.getProject(resolvedId) : null;
    if (!proj || proj.nodeId !== effNodeId) return null;
    if (!allowInactive && (proj.hidden || proj.mergedIntoId)) return null;
    return proj;
  }

  function enrichSingleRemoteSession(nodeId, node, obj) {
    if (!obj || typeof obj !== "object") return obj;
    const sid = obj.sessionId ? String(obj.sessionId) : "";
    const meta = sid ? chatMetaStore.get(sid) : null;
    const out = {
      ...obj,
      nodeId,
      nodeLabel: node?.label || nodeId,
      nodeOnline: Boolean(node?.online),
      offline: !node?.online,
    };
    const rawKey =
      obj.projectKey ||
      (obj.projectId ? `id:${obj.projectId}` : obj.cwd ? `cwd:${obj.cwd}` : "__unassigned__");
    out.projectKey = String(rawKey).startsWith(`node:${nodeId}:`)
      ? String(rawKey)
      : formatNodeScopedId(nodeId, rawKey);
    const ovProjId =
      meta?.projectOverrideId || (sid && stateStore?.getChatOverride?.(sid)?.projectOverrideId) || "";
    if (ovProjId && stateStore) {
      const proj = resolveSqlProjectForNode(ovProjId, nodeId, { refreshLocal: false });
      if (proj) {
        const spokePrefix = `node:${nodeId}:`;
        const displayId =
          proj.externalId && proj.id === `${spokePrefix}${proj.externalId}`
            ? proj.externalId
            : proj.id;
        const projWsPaths =
          Array.isArray(proj.workspacePaths) && proj.workspacePaths.length
            ? [...proj.workspacePaths]
            : proj.primaryCwd
              ? [proj.primaryCwd]
              : [];
        const projCwd = proj.primaryCwd || projWsPaths[0] || "";
        const spokeHome = nodeRegistry?.getNodeHomeDir?.(nodeId) || "";
        if (
          !projCwd &&
          projWsPaths.length === 0 &&
          spokeHome &&
          out.cwd &&
          pathLookupKey(out.cwd, node?.platform) === pathLookupKey(spokeHome, node?.platform)
        ) {
          out.cwd = "";
        }
        out.projectId = displayId;
        out.projectName = proj.name;
        out.projectCwd = projCwd;
        out.projectWorkspacePaths = projWsPaths;
        const rawProjKey = displayId.startsWith(spokePrefix)
          ? displayId.slice(spokePrefix.length)
          : displayId;
        out.projectKey = formatNodeScopedId(nodeId, rawProjKey);
      }
    }
    if (meta?.customTitle) {
      out.title = meta.customTitle;
      out.hasCustomTitle = true;
    }
    if (meta) {
      out.archived = Boolean(meta.archived);
      out.archivedAt = meta.archivedAt || null;
    }
    if (Array.isArray(obj.pendingPermissions)) {
      out.pendingPermissions = obj.pendingPermissions.map((p) =>
        p && typeof p === "object" && p.requestId && !parseNodeScopedId(p.requestId)
          ? { ...p, requestId: formatNodeScopedId(nodeId, p.requestId) }
          : p,
      );
    }
    if (Array.isArray(obj.pendingQuestions)) {
      out.pendingQuestions = obj.pendingQuestions.map((q) =>
        q && typeof q === "object" && q.requestId && !parseNodeScopedId(q.requestId)
          ? { ...q, requestId: formatNodeScopedId(nodeId, q.requestId) }
          : q,
      );
    }
    return out;
  }

  function enrichRemoteSessionPayload(nodeId, data) {
    if (!data || typeof data !== "object") return data;
    const node = nodeRegistry?.getNode?.(nodeId) || null;
    const out = data.sessionId ? enrichSingleRemoteSession(nodeId, node, data) : { ...data };
    if (data.session && typeof data.session === "object") {
      out.session = enrichSingleRemoteSession(nodeId, node, data.session);
    }
    return out;
  }

  function isUsingDefaultPassword() {
    return Boolean(auth?.usingDefaultPassword?.());
  }
  const terminals = opts.terminalManager || new TerminalManager({ configDir: opts.configDir });
  const transcriptWatcher = opts.transcriptWatcher || new TranscriptWatcher({ geminiRoot: opts.geminiRoot });
  const swarmWatcher = opts.swarmWatcher || new SwarmWatcher({ geminiRoot: opts.geminiRoot });
  const acpClients = new Set();
  const terminalClients = new Set();
  let runManager = null;

  function closeClientsForSession({ targetSid = null, excludeSid = null } = {}) {
    for (const group of [acpClients, terminalClients]) {
      for (const client of group) {
        if (!client?.ws || client.ws.closed) continue;
        if (targetSid && client.sid !== targetSid) continue;
        if (excludeSid && (!client.sid || client.sid === excludeSid)) continue;
        try {
          client.ws.close(4401, "Session revoked");
        } catch {
          // Ignore close error
        }
      }
    }
  }
  function resolveUserPath(rawPath) {
    const trimmed = String(rawPath || "").trim();
    if (!trimmed) return "";
    if (opts.homeDir && (trimmed === "~" || trimmed.startsWith("~/") || trimmed.startsWith("~\\"))) {
      return path.resolve(expandHome(opts.homeDir), trimmed.slice(2));
    }
    return expandHome(trimmed);
  }

  const createdWorkspaces = new Set();
  const workspaceListOpts = () => ({
    homeDir: opts.homeDir,
    extraPaths: [...createdWorkspaces],
    registeredPaths: stateStore
      ? stateStore.listProjects({ nodeId: "local" }).flatMap((p) => p.workspacePaths || [])
      : [],
    hiddenPaths: stateStore ? stateStore.getHiddenWorkspacePaths("local") : new Set(),
  });
  const defaultParentDirLabel = () =>
    currentConfig.defaultProjectsDir
      ? contractHome(currentConfig.defaultProjectsDir, { homeDir: opts.homeDir })
      : "~/Projects";
  function broadcastProjectsUpdated() {
    for (const client of acpClients) {
      if (!client.ws.closed && !client.notificationsOnly) {
        client.ws.sendJson({ type: "projects_updated" });
      }
    }
  }
  function broadcastSessionMetaUpdated(sessionId, meta, projectUpdated = false) {
    for (const client of acpClients) {
      if (!client.ws.closed && !client.notificationsOnly) {
        client.ws.sendJson({
          type: "session_meta_updated",
          sessionId,
          meta,
          ...(projectUpdated ? { projectUpdated: true } : {}),
        });
      }
    }
  }
  function resolveOrCreateRunProject({ projectId = "", folder = "", nodeId = "local" } = {}) {
    const cleanPid = typeof projectId === "string" ? projectId.trim() : "";
    const cleanFolder = typeof folder === "string" ? folder.trim() : "";
    const effNodeId = nodeId || "local";
    if (cleanPid && cleanFolder) {
      const err = new Error("Specify either folder or projectId, not both");
      err.statusCode = 400;
      throw err;
    }
    if (cleanPid) {
      const proj = resolveSqlProjectForNode(cleanPid, effNodeId);
      if (!stateStore || !proj) {
        const err = new Error(`Unknown or inactive project: ${cleanPid}`);
        err.statusCode = 400;
        throw err;
      }
      return proj;
    }
    if (cleanFolder) {
      if (!stateStore) {
        const err = new Error("SQLite project registry is unavailable");
        err.statusCode = 400;
        throw err;
      }
      if (effNodeId === "local") {
        try {
          projectStore.refresh();
        } catch {
          // Ignore transient scan error
        }
      }
      const activeProjects = stateStore.listProjects({
        nodeId: effNodeId,
        includeHidden: false,
        includeMerged: false,
      });
      const lower = cleanFolder.toLowerCase();
      const match =
        activeProjects.find((p) => isFolderlessSqlProject(p) && p.name.toLowerCase() === lower) ||
        activeProjects.find((p) => p.name.toLowerCase() === lower);
      if (match) return match;

      const nodeLabel =
        effNodeId === "local"
          ? nodeRegistry?.getLocalLabel?.() || opts.localLabel || os.hostname()
          : nodeRegistry?.getNode?.(effNodeId)?.label || effNodeId;
      const reg = stateStore.registerProject({
        nodeId: effNodeId,
        nodeLabel,
        name: cleanFolder,
        workspacePaths: [],
        source: "manual",
        allowExisting: true,
      });
      broadcastProjectsUpdated();
      return reg.project;
    }
    return null;
  }
  function collectBusyAndLoadedIds() {
    const busySessionIds = new Set();
    const loadedSessionIds = new Set();
    for (const bridge of registry.providers?.values?.() || []) {
      for (const sid of bridge?.loadedSessions?.keys?.() || []) {
        const clean = sid ? String(sid).trim() : "";
        if (!clean) continue;
        loadedSessionIds.add(clean);
        const loaded = bridge?.getLoadedSession?.(clean) || bridge?.loadedSessions?.get?.(clean);
        if (loaded?.busy) busySessionIds.add(clean);
      }
    }
    return { busySessionIds, loadedSessionIds };
  }
  const serverInfo = {
    version: APP_VERSION,
    startedAt: new Date().toISOString(),
    pid: process.pid,
  };

  function recordOpenCodeModelSelection(modelId) {
    const clean = typeof modelId === "string" ? modelId.trim() : "";
    if (!clean) return;
    const prevRecent = Array.isArray(currentConfig.opencodeRecentModels)
      ? currentConfig.opencodeRecentModels
      : [];
    const nextRecent = [clean, ...prevRecent.filter((m) => m !== clean)].slice(0, 8);
    try {
      currentConfig = saveConfig(
        { opencodeLastModel: clean, opencodeRecentModels: nextRecent },
        configOpts,
      );
    } catch {
      // Never block session creation or config update on preference save failure
    }
  }

  function resolveSessionProject(session, _visited = null) {
    const sid = session?.sessionId ? String(session.sessionId) : "";
    const ovId = sid ? stateStore?.getChatOverride?.(sid)?.projectOverrideId || "" : "";
    const forkRec = sid ? threadStore.getFork(sid) : null;
    if (ovId && (!forkRec || ovId !== (forkRec.projectId || ""))) {
      return projectStore.resolveForSession(session);
    }
    if (forkRec && (!_visited || !_visited.has(sid))) {
      const visited = _visited || new Set();
      visited.add(sid);
      const storedKey = forkRec.projectKey || forkRec.projectId || "";
      if (storedKey === "__unassigned__") {
        return {
          cwd: "",
          projectId: "",
          projectName: "",
          projectKey: "__unassigned__",
          projectCwd: "",
          projectWorkspacePaths: [],
        };
      }
      if (forkRec.projectId) {
        const liveProj = projectStore.getProjectById?.(forkRec.projectId) || null;
        const wsPaths = liveProj
          ? [...liveProj.workspacePaths]
          : [...(forkRec.projectWorkspacePaths || [])];
        const projectCwd = wsPaths[0] || (liveProj ? "" : forkRec.projectCwd || "");
        const cwd = wsPaths.length === 0 && !projectCwd ? "" : forkRec.cwd || projectCwd || "";
        const canonicalId = liveProj?.id || forkRec.projectId;
        return {
          cwd,
          projectId: canonicalId,
          projectName: liveProj?.name || forkRec.projectName || "",
          projectKey: canonicalId,
          projectCwd,
          projectWorkspacePaths: wsPaths,
        };
      }
      if (storedKey) {
        const forkCwd = forkRec.cwd || forkRec.projectCwd || "";
        const byCwd = projectStore.resolveForSession({
          sessionId: "",
          cwd: forkCwd,
          provider: forkRec.provider || session?.provider || "agy",
        });
        if (byCwd.projectKey && byCwd.projectKey !== "__unassigned__") {
          return {
            ...byCwd,
            cwd: forkCwd || byCwd.cwd || "",
          };
        }
        return {
          cwd: forkCwd,
          projectId: "",
          projectName: forkRec.projectName || "",
          projectKey: storedKey,
          projectCwd: forkRec.projectCwd || "",
          projectWorkspacePaths: [...(forkRec.projectWorkspacePaths || [])],
        };
      }

      if (forkRec.parentSessionId && !visited.has(forkRec.parentSessionId)) {
        const parentThread = threadStore.getThread(forkRec.parentSessionId);
        const parentRootId = parentThread ? parentThread.threadId : forkRec.parentSessionId;
        if (!visited.has(parentRootId)) {
          const parentProvider = parentThread
            ? parentThread.segments[0]?.provider || "agy"
            : forkRec.parentProvider || session?.provider || "agy";
          const parentProj = resolveSessionProject(
            {
              sessionId: parentRootId,
              cwd: forkRec.cwd || parentThread?.cwd || "",
              provider: parentProvider,
            },
            visited,
          );
          if (parentProj.projectKey === "__unassigned__") {
            return {
              cwd: "",
              projectId: "",
              projectName: "",
              projectKey: "__unassigned__",
              projectCwd: "",
              projectWorkspacePaths: [],
            };
          }
          const hasParentFolder = Boolean(
            parentProj.projectWorkspacePaths?.length || parentProj.projectCwd,
          );
          return {
            ...parentProj,
            cwd: hasParentFolder ? forkRec.cwd || parentProj.cwd || "" : "",
          };
        }
      }
    }
    return projectStore.resolveForSession(session);
  }

  function applyChatMetaToSession(s) {
    if (!s || !s.sessionId) return s;
    const thread = threadStore.getThread(s.sessionId);
    const rootId = thread ? thread.threadId : s.sessionId;
    const activeSeg = thread ? threadStore.getActiveSegment(rootId) : null;
    const provider = activeSeg?.provider || s.provider || registry.resolveProviderId(rootId);
    const rootProvider = thread ? thread.segments[0]?.provider || "agy" : provider;
    const meta = chatMetaStore.get(rootId);
    const proj = resolveSessionProject({
      ...s,
      sessionId: rootId,
      cwd: s.cwd || thread?.cwd || "",
      provider: rootProvider,
    });
    const forkRec = threadStore.getFork(rootId);
    const activeSid = activeSeg?.sessionId || rootId;
    const liveLoaded = registry.getLoadedSession(activeSid, provider);
    const pendingCounts = registry.getSessionPendingCounts?.(activeSid, provider) || {
      pendingPermissionCount: 0,
      pendingQuestionCount: 0,
    };
    const effBusy = typeof s.busy === "boolean" ? s.busy : Boolean(liveLoaded?.busy);
    const effBusyStartedAt = effBusy ? (s.busyStartedAt ?? liveLoaded?.busyStartedAt ?? null) : null;
    const rawTitle = typeof s.title === "string" ? s.title.trim() : "";
    const dbTitle = rootProvider === "agy" ? projectStore.getSessionTitle(rootId) : "";
    const loadedTitle =
      typeof liveLoaded?.title === "string" && !isGenericSessionTitle(liveLoaded.title)
        ? liveLoaded.title.trim()
        : "";
    const resolvedAcpTitle = !isGenericSessionTitle(rawTitle)
      ? rawTitle
      : !isGenericSessionTitle(dbTitle)
        ? dbTitle
        : loadedTitle || s.acpTitle || rawTitle || "Conversation";
    return {
      ...s,
      sessionId: rootId,
      provider,
      busy: effBusy,
      busyStartedAt: effBusyStartedAt,
      pendingPermissionCount: Number(pendingCounts.pendingPermissionCount || 0),
      pendingQuestionCount: Number(pendingCounts.pendingQuestionCount || 0),
      ...(forkRec
        ? {
            forkMode: forkRec.forkMode,
            forkedFrom: {
              sessionId: forkRec.parentSessionId,
              title: forkRec.parentTitle,
              provider: forkRec.parentProvider,
              forkMode: forkRec.forkMode,
              estTokens: forkRec.estTokens || 0,
              seedConsumed: Boolean(forkRec.seedConsumed),
              forkedAt: forkRec.forkedAt,
            },
          }
        : {}),
      ...(thread
        ? {
            activeSessionId: activeSeg?.sessionId || rootId,
            providers: threadStore.serializePublicThread(thread)?.providers || [provider],
            segmentCount: thread.segments.length,
            isStitched: true,
            canDelete: thread.segments.every((seg) => seg.provider === "opencode"),
            thread: threadStore.serializePublicThread(thread),
          }
        : {}),
      cwd: proj.cwd,
      projectId: proj.projectId,
      projectName: proj.projectName,
      projectKey: proj.projectKey,
      projectCwd: proj.projectCwd,
      projectWorkspacePaths: proj.projectWorkspacePaths,
      acpTitle: resolvedAcpTitle,
      title: meta.customTitle || resolvedAcpTitle,
      hasCustomTitle: Boolean(meta.customTitle),
      archived: Boolean(meta.archived),
      archivedAt: meta.archivedAt || null,
    };
  }

  function compareSessionsByUpdatedAtDesc(a, b) {
    return (Date.parse(b?.updatedAt || 0) || 0) - (Date.parse(a?.updatedAt || 0) || 0);
  }

  async function listCollapsedSessions() {
    const raw = await registry.listSessions();
    return threadStore.collapseSessionList(raw).map(applyChatMetaToSession);
  }

  function resolveSessionModelDisplay({ loaded, provider, modelState } = {}) {
    const optsList = loaded?.transcript?.configOptions || loaded?.configOptions || [];
    const modelOpt = optsList.find((o) => o.category === "model" || o.id === "model");
    const thoughtOpt = optsList.find(
      (o) => o.category === "thought_level" || o.id === "thought_level" || o.id === "effort",
    );
    const baseName =
      modelOpt?.options?.find((x) => x.value === modelOpt.currentValue)?.name ||
      modelOpt?.currentValue ||
      modelState?.model ||
      (provider === "opencode" ? "OpenCode" : "Antigravity");
    const effVal = String(thoughtOpt?.currentValue || modelState?.effort || "").trim();
    const effName =
      effVal && effVal.toLowerCase() !== "default"
        ? thoughtOpt?.options?.find((x) => x.value === effVal)?.name || effVal
        : "";
    return effName ? `${baseName} · ${effName}` : baseName;
  }

  async function collectSegmentMessages(seg, { limit = MAX_PAGE_LIMIT, loadIfMissing = false, before = null } = {}) {
    if (!seg?.sessionId) return { messages: [], page: null, loaded: null };
    const loaded = registry.getLoadedSession(seg.sessionId, seg.provider);
    if (seg.provider === "agy") {
      const memPage =
        before === null || before === undefined
          ? registry.getSessionPage(seg.sessionId, { limit, before: null, provider: "agy" })
          : null;
      const diskPage = readTranscriptPageFromDisk(seg.sessionId, {
        cwd: seg.cwd || "",
        limit,
        before,
        geminiRoot: opts.geminiRoot,
      });
      if (memPage && (!diskPage || memPage.messages.length >= diskPage.messages.length)) {
        return { messages: memPage.messages || [], page: memPage, loaded };
      }
      if (diskPage) {
        const diskMessages =
          acp.applyLiveTurnDurations?.(seg.sessionId, diskPage.messages || []) ||
          diskPage.messages ||
          [];
        return {
          messages: diskMessages,
          page: diskMessages === diskPage.messages ? diskPage : { ...diskPage, messages: diskMessages },
          loaded,
        };
      }
      return { messages: memPage?.messages || [], page: memPage || null, loaded };
    }

    const fullLoadedMsgs = Array.isArray(loaded?.transcript?.messages)
      ? loaded.transcript.messages
      : Array.isArray(loaded?.messages)
        ? loaded.messages
        : null;
    if (fullLoadedMsgs && fullLoadedMsgs.length) {
      threadStore.saveSegmentSnapshot(seg.sessionId, fullLoadedMsgs);
      return {
        messages: fullLoadedMsgs,
        page: { messages: fullLoadedMsgs, totalMessages: fullLoadedMsgs.length, startIndex: 0 },
        loaded,
      };
    }

    const memPage = registry.getSessionPage(seg.sessionId, { limit, before: null, provider: seg.provider });
    if (memPage && Array.isArray(memPage.messages) && memPage.messages.length) {
      threadStore.saveSegmentSnapshot(seg.sessionId, memPage.messages);
      return { messages: memPage.messages, page: memPage, loaded };
    }
    const snap = threadStore.loadSegmentSnapshot(seg.sessionId);
    if (snap) {
      return { messages: snap, page: { messages: snap, totalMessages: snap.length, startIndex: 0 }, loaded };
    }
    if (loadIfMissing) {
      try {
        const segProj = resolveSessionProject({
          sessionId: seg.sessionId,
          cwd: seg.cwd || "",
          provider: seg.provider,
        });
        const loadedPage = await registry.loadSession({
          sessionId: seg.sessionId,
          cwd: seg.cwd || currentConfig.defaultCwd,
          projectId: segProj?.projectId || null,
          provider: seg.provider,
          limit,
        });
        const afterLoaded = registry.getLoadedSession(seg.sessionId, seg.provider);
        const bestMsgs =
          Array.isArray(afterLoaded?.transcript?.messages) && afterLoaded.transcript.messages.length
            ? afterLoaded.transcript.messages
            : loadedPage?.messages || [];
        if (bestMsgs.length) {
          threadStore.saveSegmentSnapshot(seg.sessionId, bestMsgs);
        }
        return {
          messages: bestMsgs,
          page: loadedPage,
          loaded: afterLoaded,
        };
      } catch {
        return { messages: [], page: null, loaded };
      }
    }
    return { messages: memPage?.messages || [], page: memPage || null, loaded };
  }

  async function fetchSlicedSegment(seg, { limit = MAX_PAGE_LIMIT, loadIfMissing = false, rawCache = null } = {}) {
    const cacheKey = `${seg.provider}:${seg.sessionId}`;
    let fetched = rawCache?.get(cacheKey) || null;
    if (!fetched) {
      fetched = await collectSegmentMessages(seg, { limit, loadIfMissing });
      if (rawCache) rawCache.set(cacheKey, fetched);
    }
    // If a closed Antigravity disk segment sits before the tail page window, fetch directly up to seg.endTurnIndex
    if (
      seg.provider === "agy" &&
      seg.endTurnIndex !== null &&
      seg.endTurnIndex !== undefined &&
      fetched?.page?.source === "disk" &&
      Number(fetched.page.startIndex || 0) > Number(seg.startTurnIndex || 0)
    ) {
      fetched = await collectSegmentMessages(seg, {
        limit,
        loadIfMissing: false,
        before: seg.endTurnIndex,
      });
    }
    const sliced = threadStore.sliceSegmentMessages(fetched.messages, seg, { page: fetched.page });
    return { ...fetched, messages: sliced };
  }

  async function resumeOrCreateTargetSession({
    priorTargetSeg = null,
    targetProv,
    switchCwd,
    projectId = null,
    extraDirs = [],
    targetModel = "",
    targetEffort = "",
    targetMode = "",
    targetModelState = undefined,
  }) {
    if (priorTargetSeg?.sessionId) {
      try {
        const sid = priorTargetSeg.sessionId;
        if (targetProv === "agy") {
          let meta = await registry.resumeSession({ sessionId: sid, cwd: switchCwd, projectId, provider: "agy" });
          if (targetModelState && typeof targetModelState === "object") {
            const msRes = await registry.setSessionModelState(sid, targetModelState, "agy").catch(() => null);
            if (msRes) {
              meta = {
                ...meta,
                ...(msRes.meta || {}),
                configOptions: msRes.configOptions || meta.configOptions || [],
                modelState: msRes.modelState || meta.modelState || null,
              };
            }
          } else if (targetModel || targetEffort || targetMode) {
            const patch = {};
            if (targetModel) patch.model = targetModel;
            if (targetEffort) patch.effort = targetEffort;
            if (targetMode) patch.userMode = targetMode;
            const msRes = await registry.setSessionModelState(sid, patch, "agy").catch(() => null);
            if (msRes) {
              meta = {
                ...meta,
                ...(msRes.meta || {}),
                configOptions: msRes.configOptions || meta.configOptions || [],
                modelState: msRes.modelState || meta.modelState || null,
              };
            } else {
              const optsList = meta.configOptions || [];
              if (targetModel) {
                const mOpt = optsList.find((o) => o.category === "model" || o.id === "model");
                if (mOpt && mOpt.currentValue !== targetModel) {
                  await registry.setConfigOption(sid, mOpt.id, targetModel, "agy").catch(() => {});
                }
              }
              if (targetEffort) {
                const eOpt = optsList.find((o) => o.category === "thought_level" || o.id === "thought_level" || o.id === "effort");
                if (eOpt && eOpt.currentValue !== targetEffort) {
                  await registry.setConfigOption(sid, eOpt.id, targetEffort, "agy").catch(() => {});
                }
              }
              if (targetMode) {
                const modeOpt = optsList.find((o) => o.category === "mode" || o.id === "mode");
                if (modeOpt && modeOpt.currentValue !== targetMode) {
                  await registry.setConfigOption(sid, modeOpt.id, targetMode, "agy").catch(() => {});
                }
              }
            }
          }
          const targetLoaded = registry.getLoadedSession(sid, "agy");
          const { messages: curTargetMsgs, page: curTargetPage } = await collectSegmentMessages(
            { sessionId: sid, provider: "agy", cwd: switchCwd },
            { limit: MAX_PAGE_LIMIT, loadIfMissing: false },
          );
          const boundary = computeSessionBoundary(curTargetMsgs, curTargetPage);
          const refreshedMeta = {
            ...meta,
            sessionId: sid,
            configOptions: targetLoaded?.transcript?.configOptions || meta.configOptions || [],
            availableCommands: targetLoaded?.transcript?.availableCommands || meta.availableCommands || [],
            modelState: targetLoaded?.modelState || meta.modelState || null,
          };
          return {
            session: refreshedMeta,
            reusedSession: true,
            startMessageIndex: boundary.messageCount,
            startTurnIndex: boundary.turnCount,
          };
        }

        // OpenCode reuse: ensure session is loaded via loadSession and apply requested model/effort/mode
        const loadedPage = await registry.loadSession({
          sessionId: sid,
          cwd: switchCwd,
          projectId,
          provider: targetProv,
          limit: MAX_PAGE_LIMIT,
        });
        let targetLoaded = registry.getLoadedSession(sid, targetProv);
        let optsList = targetLoaded?.transcript?.configOptions || loadedPage?.configOptions || [];
        const applyOpt = async (cat, altId, val) => {
          if (!val) return;
          const opt = optsList.find((o) => o.category === cat || o.id === cat || (altId && o.id === altId));
          const cfgId = opt?.id || cat;
          if (!opt || opt.currentValue !== val) {
            const res = await registry.setConfigOption(sid, cfgId, val, targetProv).catch(() => null);
            if (Array.isArray(res?.configOptions)) {
              optsList = res.configOptions;
            }
          }
        };
        await applyOpt("model", null, targetModel);
        await applyOpt("thought_level", "effort", targetEffort);
        await applyOpt("mode", null, targetMode);
        targetLoaded = registry.getLoadedSession(sid, targetProv) || targetLoaded;
        const curTargetMsgs =
          Array.isArray(targetLoaded?.transcript?.messages) && targetLoaded.transcript.messages.length
            ? targetLoaded.transcript.messages
            : Array.isArray(loadedPage?.messages)
              ? loadedPage.messages
              : threadStore.loadSegmentSnapshot(sid) || [];
        if (curTargetMsgs.length) {
          threadStore.saveSegmentSnapshot(sid, curTargetMsgs);
        }
        const boundary = computeSessionBoundary(curTargetMsgs, loadedPage);
        const refreshedMeta = {
          ...(loadedPage || {}),
          sessionId: sid,
          configOptions: targetLoaded?.transcript?.configOptions || optsList || [],
          availableCommands: targetLoaded?.transcript?.availableCommands || loadedPage?.availableCommands || [],
          modelState: null,
        };
        return {
          session: refreshedMeta,
          reusedSession: true,
          startMessageIndex: boundary.messageCount,
          startTurnIndex: boundary.turnCount,
        };
      } catch {
        // Prior session could not be resumed (e.g., deleted externally); fall back to creating a fresh session
      }
    }

    const created = await registry.createSession({
      provider: targetProv,
      cwd: switchCwd,
      projectId,
      additionalDirectories: extraDirs,
      model: targetModel || undefined,
      effort: targetEffort || undefined,
      mode: targetMode || undefined,
      modelState: targetModelState,
    });
    return {
      session: created,
      reusedSession: false,
      startMessageIndex: 0,
      startTurnIndex: null,
    };
  }

  function formatForkTitle(sourceTitle = "") {
    const base = String(sourceTitle || "").trim() || "Conversation";
    const out = /\(fork\)$/i.test(base) ? base : `${base} (fork)`;
    return out.slice(0, 160);
  }

  function prependForkHistoryIfAny(sessionId, page, { hasBefore = false } = {}) {
    if (!page || !sessionId) return page;
    const forkRec = threadStore.getFork(sessionId);
    if (!forkRec) return page;
    const forkedFrom = {
      sessionId: forkRec.parentSessionId,
      title: forkRec.parentTitle,
      provider: forkRec.parentProvider,
      forkMode: forkRec.forkMode,
      estTokens: forkRec.estTokens || 0,
      seedConsumed: Boolean(forkRec.seedConsumed),
      forkedAt: forkRec.forkedAt,
    };
    if (forkRec.forkMode !== "context_seeded" || hasBefore) {
      return { ...page, forkMode: forkRec.forkMode, forkedFrom };
    }
    const existing = Array.isArray(page.messages) ? page.messages : [];
    if (existing.length && String(existing[0]?.id || "").startsWith("fork:")) {
      return { ...page, forkMode: forkRec.forkMode, forkedFrom };
    }
    const snap = threadStore.readForkSnapshot(sessionId);
    const banner = threadStore.buildForkBannerMessage(forkRec);
    const prefix = banner ? [...snap, banner] : [...snap];
    const combined = [...prefix, ...existing];
    return {
      ...page,
      messages: combined,
      totalMessages: Math.max(Number(page.totalMessages || 0), combined.length),
      forkMode: forkRec.forkMode,
      forkedFrom,
    };
  }

  async function buildUnifiedHistoryPage(thread, { rawCwd = "", limit = DEFAULT_PAGE_LIMIT } = {}) {
    const activeSeg = threadStore.getActiveSegment(thread.threadId);
    const stitchedMessages = [];
    const rawCache = new Map();
    for (let i = 0; i < thread.segments.length; i++) {
      const seg = thread.segments[i];
      if (i > 0) {
        const banner = threadStore.buildSwitchBannerMessage(seg, i);
        if (banner) stitchedMessages.push(banner);
      }
      const { messages: segMsgs } = await fetchSlicedSegment(seg, {
        limit: Math.max(limit, MAX_PAGE_LIMIT),
        loadIfMissing: seg.sessionId === activeSeg.sessionId,
        rawCache,
      });
      stitchedMessages.push(...threadStore.prefixSegmentMessages(segMsgs, i));
    }

    const activeLoaded = registry.getLoadedSession(activeSeg.sessionId, activeSeg.provider);
    const rootProvider = thread.segments[0]?.provider || "agy";
    const proj = resolveSessionProject({
      sessionId: thread.threadId,
      cwd: rawCwd || thread.cwd || "",
      provider: rootProvider,
    });
    const activeModelState =
      activeSeg.provider === "agy"
        ? activeLoaded?.modelState ||
          acp.chatModelStore?.resolve?.(activeSeg.sessionId, null, { defaultCfg: currentConfig }) ||
          null
        : null;

    const pendingPermissions = activeLoaded?.pendingPermissions
      ? [...activeLoaded.pendingPermissions.values()].map((p) => p.payload)
      : [];
    const pendingQuestions = activeLoaded?.pendingQuestions
      ? [...activeLoaded.pendingQuestions.values()].map((q) => q.payload)
      : [];
    const queuedMessages = Array.isArray(activeLoaded?.messageQueue)
      ? activeLoaded.messageQueue.map((item) => ({
          id: item.id,
          text: item.text || "",
          displayAttachments: Array.isArray(item.displayAttachments) ? item.displayAttachments : [],
          attachmentCount: Array.isArray(item.attachments) ? item.attachments.length : 0,
        }))
      : [];

    return applyChatMetaToSession(
      prependForkHistoryIfAny(thread.threadId, {
        source: activeLoaded ? "memory" : "stitched",
        hasDiskHistory: true,
        acpAttached: Boolean(activeLoaded),
        sessionId: thread.threadId,
        activeSessionId: activeSeg.sessionId,
        provider: activeSeg.provider,
        activeProvider: activeSeg.provider,
        activeModelId: activeSeg.modelId || null,
        cwd: proj.cwd,
        title: activeLoaded?.transcript?.title || "Conversation",
        messages: stitchedMessages,
        totalMessages: stitchedMessages.length,
        startIndex: 0,
        endIndex: stitchedMessages.length,
        nextBefore: 0,
        hasMore: false,
        configOptions: activeLoaded?.transcript?.configOptions || [],
        availableCommands: activeLoaded?.transcript?.availableCommands || [],
        usage: activeLoaded?.transcript?.usage || null,
        modelState: activeModelState,
        busy: Boolean(activeLoaded?.busy),
        busyStartedAt: activeLoaded?.busy ? activeLoaded.busyStartedAt : null,
        pendingPermissions,
        pendingQuestions,
        queuedMessages,
        thread: threadStore.serializePublicThread(thread),
      }),
    );
  }

  function computeAgyStepCostForHandoff(sessionId, evt, seg, loaded) {
    const tu = parseSessionTranscriptUsage(sessionId, { geminiRoot: opts.geminiRoot });
    if (tu?.available && Number.isFinite(tu.estCostUsd) && tu.estCostUsd > 0) {
      return { actualCostUsd: tu.estCostUsd, actualTokens: tu.totalPromptTokens || null };
    }
    const modelId = seg?.modelId || loaded?.modelState?.model || evt?.modelState?.model || "gemini-4-neon";
    const rates = pickModelRates(modelId);
    const inTok = Number(evt?.usage?.inputTokens || 0);
    const cacheTok = Number(evt?.usage?.cachedReadTokens || 0);
    const outTok = Number(evt?.usage?.outputTokens || 0);
    if (rates && (inTok > 0 || cacheTok > 0 || outTok > 0)) {
      const usd =
        (inTok * rates.input + cacheTok * rates.cacheRead + outTok * rates.output) / 1_000_000;
      return { actualCostUsd: usd, actualTokens: Number(evt?.usage?.totalTokens || inTok + cacheTok + outTok) || null };
    }
    return {
      actualCostUsd: seg?.handoff?.estCostUsd ?? null,
      actualTokens: seg?.handoff?.estTokens ?? null,
    };
  }

  const titleWatchTimers = new Map();
  const lastBroadcastTitles = new Map();
  const lastBroadcastBusy = new Map();
  let serverShuttingDown = false;

  function hashJsonValue(val) {
    return crypto.createHash("sha1").update(JSON.stringify(val)).digest("hex");
  }

  function buildDiffedDiskUpdateForClient(client, sessionKey, page) {
    if (!client?.deltas || !page || !Array.isArray(page.messages)) {
      return page;
    }
    if (!client.diskMsgHashes) client.diskMsgHashes = new Map();
    const prev = client.diskMsgHashes.get(sessionKey) || null;
    const msgHashes = new Map();
    const changedMessages = [];
    for (const m of page.messages) {
      if (!m?.id) {
        changedMessages.push(m);
        continue;
      }
      const h = hashJsonValue(m);
      msgHashes.set(m.id, h);
      if (prev && prev.msgHashes.get(m.id) !== h) {
        changedMessages.push(m);
      }
    }
    const metaSig = hashJsonValue({
      title: page.title ?? null,
      usage: page.usage ?? null,
      liveChecklist: page.liveChecklist ?? null,
      lastModelId: page.lastModelId ?? null,
      modelState: page.modelState ?? null,
    });
    client.diskMsgHashes.set(sessionKey, { msgHashes, metaSig });
    if (!prev) {
      return page;
    }
    if (changedMessages.length === 0 && metaSig === prev.metaSig) {
      return null;
    }
    return {
      ...page,
      messages: changedMessages,
    };
  }

  function buildNotificationOnlyEvent(evt) {
    if (!evt || typeof evt !== "object") return null;
    const t = evt.type;
    if (t === "permission_request") {
      const reqObj = evt.request && typeof evt.request === "object" ? evt.request : null;
      const out = {
        type: "permission_request",
        ...(evt.sessionId ? { sessionId: evt.sessionId } : {}),
        ...(evt.requestId ? { requestId: evt.requestId } : {}),
        ...(evt.nodeId ? { nodeId: evt.nodeId } : {}),
        ...(evt.nodeLabel ? { nodeLabel: evt.nodeLabel } : {}),
      };
      if (reqObj) {
        out.request = {
          requestId: reqObj.requestId,
          ...(reqObj.sessionId ? { sessionId: reqObj.sessionId } : {}),
          ...(reqObj.title ? { title: reqObj.title } : {}),
          ...(reqObj.toolTitle ? { toolTitle: reqObj.toolTitle } : {}),
          ...(reqObj.command ? { command: reqObj.command } : {}),
          ...(reqObj.description ? { description: reqObj.description } : {}),
          ...(Array.isArray(reqObj.options)
            ? {
                options: reqObj.options.map((o) => ({
                  optionId: o.optionId,
                  name: o.name,
                  kind: o.kind,
                })),
              }
            : {}),
        };
      }
      return out;
    }
    if (t === "permission_resolved") {
      return {
        type: "permission_resolved",
        requestId: evt.requestId,
        ...(evt.sessionId ? { sessionId: evt.sessionId } : {}),
        ...(evt.nodeId ? { nodeId: evt.nodeId } : {}),
        ...(evt.nodeLabel ? { nodeLabel: evt.nodeLabel } : {}),
      };
    }
    if (t === "question_request") {
      const reqObj = evt.request && typeof evt.request === "object" ? evt.request : null;
      const out = {
        type: "question_request",
        ...(evt.sessionId ? { sessionId: evt.sessionId } : {}),
        ...(evt.requestId ? { requestId: evt.requestId } : {}),
        ...(evt.nodeId ? { nodeId: evt.nodeId } : {}),
        ...(evt.nodeLabel ? { nodeLabel: evt.nodeLabel } : {}),
      };
      if (reqObj) {
        out.request = {
          requestId: reqObj.requestId,
          ...(reqObj.sessionId ? { sessionId: reqObj.sessionId } : {}),
          ...(reqObj.prompt ? { prompt: reqObj.prompt } : {}),
          ...(Array.isArray(reqObj.questions)
            ? {
                questions: reqObj.questions.slice(0, 1).map((q) => ({
                  ...(q?.question ? { question: q.question } : {}),
                })),
              }
            : {}),
        };
      }
      return out;
    }
    if (t === "question_resolved") {
      return {
        type: "question_resolved",
        requestId: evt.requestId,
        ...(evt.sessionId ? { sessionId: evt.sessionId } : {}),
        ...(evt.nodeId ? { nodeId: evt.nodeId } : {}),
        ...(evt.nodeLabel ? { nodeLabel: evt.nodeLabel } : {}),
      };
    }
    if (t === "turn_done") {
      return {
        type: "turn_done",
        sessionId: evt.sessionId,
        ...(evt.title ? { title: evt.title } : {}),
        ...(evt.nodeId ? { nodeId: evt.nodeId } : {}),
        ...(evt.nodeLabel ? { nodeLabel: evt.nodeLabel } : {}),
      };
    }
    if (t === "turn_error") {
      return {
        type: "turn_error",
        ...(evt.sessionId ? { sessionId: evt.sessionId } : {}),
        ...(evt.title ? { title: evt.title } : {}),
        ...(evt.error ? { error: evt.error } : {}),
        ...(evt.nodeId ? { nodeId: evt.nodeId } : {}),
        ...(evt.nodeLabel ? { nodeLabel: evt.nodeLabel } : {}),
      };
    }
    return null;
  }

  function buildUnsubscribedMetadataEvent(evt, { busyChanged = false } = {}) {
    if (!evt || typeof evt !== "object") return null;
    const t = evt.type;
    if (t === "disk_update" || t === "swarm_update" || t === "config_updated") {
      return null;
    }
    if (t === "session_update") {
      const isUserMsg = evt.updateKind === "user_message";
      const isSessionInfo = evt.updateKind === "session_info";
      if (!isUserMsg && !isSessionInfo && !busyChanged) {
        return null;
      }
      const out = {
        type: "session_update",
        updateKind: isUserMsg || isSessionInfo ? evt.updateKind : "status",
        sessionId: evt.sessionId,
      };
      if (evt.segmentSessionId) out.segmentSessionId = evt.segmentSessionId;
      if (evt.provider) out.provider = evt.provider;
      if (evt.activeProvider) out.activeProvider = evt.activeProvider;
      if (evt.nodeId) out.nodeId = evt.nodeId;
      if (evt.nodeLabel) out.nodeLabel = evt.nodeLabel;
      if (evt.nodeOnline !== undefined) out.nodeOnline = evt.nodeOnline;
      if (typeof evt.busy === "boolean") out.busy = evt.busy;
      if (evt.busyStartedAt !== undefined) out.busyStartedAt = evt.busyStartedAt;
      if (typeof evt.compacting === "boolean") out.compacting = evt.compacting;
      if (typeof evt.title === "string" && evt.title) out.title = evt.title;
      return out;
    }
    if (t === "turn_done" || t === "turn_error" || t === "turn_cancelling") {
      const out = {
        type: t,
        sessionId: evt.sessionId,
      };
      if (evt.segmentSessionId) out.segmentSessionId = evt.segmentSessionId;
      if (evt.provider) out.provider = evt.provider;
      if (evt.activeProvider) out.activeProvider = evt.activeProvider;
      if (evt.nodeId) out.nodeId = evt.nodeId;
      if (evt.nodeLabel) out.nodeLabel = evt.nodeLabel;
      if (evt.nodeOnline !== undefined) out.nodeOnline = evt.nodeOnline;
      if (typeof evt.busy === "boolean") out.busy = evt.busy;
      if (evt.busyStartedAt !== undefined) out.busyStartedAt = evt.busyStartedAt;
      if (typeof evt.compacting === "boolean") out.compacting = evt.compacting;
      if (typeof evt.title === "string" && evt.title) out.title = evt.title;
      if (evt.error !== undefined) out.error = evt.error;
      if (evt.stopReason !== undefined) out.stopReason = evt.stopReason;
      if (evt.durationMs !== undefined) out.durationMs = evt.durationMs;
      if (evt.ttftMs !== undefined) out.ttftMs = evt.ttftMs;
      return out;
    }
    return evt;
  }

  function buildSubscribedClientEvent(evt, { useDeltas }) {
    if (!evt || typeof evt !== "object") return evt;
    if (!useDeltas) {
      if (evt.tailPatch === undefined) return evt;
      const out = { ...evt };
      delete out.tailPatch;
      return out;
    }
    if (evt.type === "session_update" && !evt.messagesReconciled) {
      if (evt.tailPatch) {
        const out = { ...evt };
        delete out.tailMessage;
        return out;
      }
      if (
        evt.updateKind === "usage" ||
        evt.updateKind === "session_info" ||
        evt.updateKind === "commands_list" ||
        evt.updateKind === "config"
      ) {
        if (evt.tailMessage !== undefined) {
          const out = { ...evt };
          delete out.tailMessage;
          return out;
        }
        return evt;
      }
    }
    if (evt.tailPatch !== undefined) {
      const out = { ...evt };
      delete out.tailPatch;
      return out;
    }
    return evt;
  }

  function broadcastSessionEvent(evt, { nodeId = null, rawSessionId = null } = {}) {
    if (!evt || typeof evt !== "object") return;
    const busyKey = `${nodeId || "local"}:${evt.sessionId || ""}`;
    let busyChanged = false;
    if (evt.sessionId) {
      if (evt.type === "session_deleted" || evt.type === "session_detached") {
        lastBroadcastBusy.delete(busyKey);
      } else if (typeof evt.busy === "boolean") {
        const prevBusy = Boolean(lastBroadcastBusy.get(busyKey));
        if (prevBusy !== evt.busy) {
          busyChanged = true;
          lastBroadcastBusy.set(busyKey, evt.busy);
        }
      } else if (evt.type === "turn_done" || evt.type === "turn_error") {
        lastBroadcastBusy.set(busyKey, false);
      }
    }

    let rawSubDelta;
    let objSubDelta;
    let rawSubLegacy;
    let objSubLegacy;
    let rawUnsubMeta;
    let objUnsubMeta;
    let unsubChecked = false;
    let rawNotifOnly;
    let objNotifOnly;
    let notifChecked = false;

    const sendPayload = (client, getObj, getRaw) => {
      if (typeof client.ws.sendText === "function") {
        client.ws.sendText(getRaw());
      } else {
        client.ws.sendJson(getObj());
      }
    };

    for (const client of acpClients) {
      if (client.ws.closed) continue;
      if (nodeId !== null && !client.multiNode) continue;

      if (client.notificationsOnly) {
        if (
          runManager?.isSilentHeadlessSession?.(evt.sessionId) &&
          (evt.type === "turn_done" || evt.type === "turn_error")
        ) {
          continue;
        }
        if (!notifChecked) {
          notifChecked = true;
          objNotifOnly = buildNotificationOnlyEvent(evt);
        }
        if (!objNotifOnly) continue;
        sendPayload(
          client,
          () => objNotifOnly,
          () => {
            if (rawNotifOnly === undefined) rawNotifOnly = JSON.stringify(objNotifOnly);
            return rawNotifOnly;
          },
        );
        continue;
      }

      let isSubscribed = spokeMode;
      if (!isSubscribed) {
        if (nodeId !== null) {
          isSubscribed = Boolean(
            client.remoteSub?.nodeId === nodeId &&
              ((evt.sessionId && client.remoteSub?.sessionId === evt.sessionId) ||
                (rawSessionId && client.remoteSub?.sessionId === rawSessionId)),
          );
        } else {
          isSubscribed = Boolean(
            (evt.sessionId && getClientSubscribedMatch(client, evt.sessionId)) ||
              (rawSessionId && getClientSubscribedMatch(client, rawSessionId)),
          );
        }
      }

      if (isSubscribed) {
        if (client.deltas) {
          sendPayload(
            client,
            () => {
              if (objSubDelta === undefined) objSubDelta = buildSubscribedClientEvent(evt, { useDeltas: true });
              return objSubDelta;
            },
            () => {
              if (rawSubDelta === undefined) {
                if (objSubDelta === undefined) objSubDelta = buildSubscribedClientEvent(evt, { useDeltas: true });
                rawSubDelta = JSON.stringify(objSubDelta);
              }
              return rawSubDelta;
            },
          );
        } else {
          sendPayload(
            client,
            () => {
              if (objSubLegacy === undefined) objSubLegacy = buildSubscribedClientEvent(evt, { useDeltas: false });
              return objSubLegacy;
            },
            () => {
              if (rawSubLegacy === undefined) {
                if (objSubLegacy === undefined) objSubLegacy = buildSubscribedClientEvent(evt, { useDeltas: false });
                rawSubLegacy = JSON.stringify(objSubLegacy);
              }
              return rawSubLegacy;
            },
          );
        }
        continue;
      }

      if (!unsubChecked) {
        unsubChecked = true;
        objUnsubMeta = buildUnsubscribedMetadataEvent(evt, { busyChanged });
      }
      if (!objUnsubMeta) continue;
      sendPayload(
        client,
        () => objUnsubMeta,
        () => {
          if (rawUnsubMeta === undefined) rawUnsubMeta = JSON.stringify(objUnsubMeta);
          return rawUnsubMeta;
        },
      );
    }
  }

  function clearTitleWatch(rootId) {
    const entry = titleWatchTimers.get(rootId);
    if (entry?.timer) clearTimeout(entry.timer);
    titleWatchTimers.delete(rootId);
  }

  function clearAllTitleWatches() {
    for (const entry of titleWatchTimers.values()) {
      if (entry?.timer) clearTimeout(entry.timer);
    }
    titleWatchTimers.clear();
    lastBroadcastBusy.clear();
  }

  function broadcastJsonToAcpClients(payload, filterFn = null) {
    let raw = null;
    for (const client of acpClients) {
      if (client.ws.closed) continue;
      if (filterFn && !filterFn(client)) continue;
      if (typeof client.ws.sendText === "function") {
        if (raw === null) raw = JSON.stringify(payload);
        client.ws.sendText(raw);
      } else {
        client.ws.sendJson(payload);
      }
    }
  }

  function broadcastSessionTitleUpdate(rootId, activeSessionId, provider, title) {
    const clean = String(title || "").trim();
    if (!clean || isGenericSessionTitle(clean)) return false;
    if (chatMetaStore.get(rootId).customTitle) {
      clearTitleWatch(rootId);
      return true;
    }
    const prevBroadcast = lastBroadcastTitles.get(rootId);
    const liveLoaded = registry.getLoadedSession(activeSessionId, provider);
    const prevLocal = liveLoaded?.title || "";
    if (prevBroadcast === clean && prevLocal === clean) {
      clearTitleWatch(rootId);
      return true;
    }
    registry.setSessionLocalTitle(activeSessionId, clean, provider);
    lastBroadcastTitles.set(rootId, clean);
    clearTitleWatch(rootId);
    const payload = {
      type: "session_update",
      updateKind: "session_info",
      sessionId: rootId,
      ...(activeSessionId !== rootId ? { segmentSessionId: activeSessionId } : {}),
      provider,
      title: clean,
      busy: Boolean(liveLoaded?.busy),
      busyStartedAt: liveLoaded?.busy ? (liveLoaded.busyStartedAt || null) : null,
    };
    for (const client of acpClients) {
      if (!client.ws.closed && !client.notificationsOnly) {
        client.ws.sendJson(payload);
      }
    }
    return true;
  }

  function checkAndBroadcastSessionTitle(rootId, activeSessionId, provider) {
    if (!rootId || serverShuttingDown) return false;
    if (chatMetaStore.get(rootId).customTitle) {
      clearTitleWatch(rootId);
      return true;
    }
    if (provider === "agy") {
      const dbTitle = projectStore.getSessionTitle(rootId);
      if (!isGenericSessionTitle(dbTitle)) {
        return broadcastSessionTitleUpdate(rootId, activeSessionId, "agy", dbTitle);
      }
    }
    return false;
  }

  function scheduleTitleWatch(rootId, activeSessionId, provider) {
    if (!rootId || serverShuttingDown) return;
    if (chatMetaStore.get(rootId).customTitle) {
      clearTitleWatch(rootId);
      return;
    }
    if (checkAndBroadcastSessionTitle(rootId, activeSessionId, provider)) return;
    if (titleWatchTimers.has(rootId)) return;

    const delays = provider === "agy" ? [1500, 4000, 9000, 16000] : [1500];
    let step = 0;

    const scheduleNext = () => {
      if (serverShuttingDown || step >= delays.length) {
        titleWatchTimers.delete(rootId);
        return;
      }
      const waitMs = delays[step++];
      const timer = setTimeout(() => {
        if (serverShuttingDown) {
          titleWatchTimers.delete(rootId);
          return;
        }
        if (chatMetaStore.get(rootId).customTitle) {
          titleWatchTimers.delete(rootId);
          return;
        }
        if (provider === "agy") {
          if (checkAndBroadcastSessionTitle(rootId, activeSessionId, "agy")) return;
          scheduleNext();
          return;
        }
        titleWatchTimers.delete(rootId);
        const bridge = registry.getProvider?.(provider);
        if (bridge && typeof bridge.listSessions === "function") {
          bridge
            .listSessions()
            .then((list) => {
              if (serverShuttingDown) return;
              const match = (list || []).find((item) => item?.sessionId === activeSessionId);
              if (match && !isGenericSessionTitle(match.title)) {
                broadcastSessionTitleUpdate(rootId, activeSessionId, provider, match.title);
              }
            })
            .catch(() => {});
        }
      }, waitMs);
      timer.unref?.();
      titleWatchTimers.set(rootId, { timer, step });
    };

    scheduleNext();
  }

  registry.on("session_event", (evt) => {
    runManager?.handleLocalEvent(evt);
    const thread = evt?.sessionId ? threadStore.getThread(evt.sessionId) : null;
    if (!thread) {
      const evtSid = evt?.sessionId || "";
      const evtProv = evt?.provider || (evtSid ? registry.resolveProviderId(evtSid) : "agy");
      if (evtSid && evt.updateKind === "session_info" && !isGenericSessionTitle(evt.title)) {
        lastBroadcastTitles.set(evtSid, String(evt.title).trim());
        clearTitleWatch(evtSid);
      }
      broadcastSessionEvent(evt);
      if (
        evtSid &&
        ((evt.type === "session_update" && evt.updateKind === "user_message") || evt.type === "turn_done")
      ) {
        const curTitle = evt.title || registry.getLoadedSession(evtSid, evtProv)?.title || "";
        if (isGenericSessionTitle(curTitle) && !chatMetaStore.get(evtSid).customTitle) {
          if (evtProv === "agy" || evt.type === "turn_done") {
            scheduleTitleWatch(evtSid, evtSid, evtProv);
          }
        }
      }
      return;
    }

    const segIdx = threadStore.getSegmentIndex(evt.sessionId);
    const seg = thread.segments[segIdx];
    const segProvider = evt.provider || seg?.provider || "agy";
    const rootProv = thread.segments[0]?.provider || segProvider;
    let updatedBanner = null;
    let updatedThreadPublic = null;

    if (evt.updateKind === "session_info" && !isGenericSessionTitle(evt.title)) {
      lastBroadcastTitles.set(thread.threadId, String(evt.title).trim());
      clearTitleWatch(thread.threadId);
    }

    if (evt.type === "turn_done") {
      const loaded = registry.getLoadedSession(evt.sessionId, segProvider);
      if (segProvider === "opencode" && Array.isArray(loaded?.transcript?.messages)) {
        threadStore.saveSegmentSnapshot(evt.sessionId, loaded.transcript.messages);
      }
      if (seg?.handoff && !seg.handoff.costRecorded) {
        let actualCostUsd = null;
        let actualTokens = Number(evt?.usage?.totalTokens || evt?.usage?.used || 0) || null;
        if (segProvider === "opencode") {
          const liveUsd = Number(evt?.usage?.cost?.amount);
          if (Number.isFinite(liveUsd)) {
            actualCostUsd = liveUsd;
          } else if (seg.handoff.costKind === "free") {
            actualCostUsd = 0;
          }
        } else {
          const agyRes = computeAgyStepCostForHandoff(evt.sessionId, evt, seg, loaded);
          actualCostUsd = agyRes.actualCostUsd;
          if (!actualTokens && agyRes.actualTokens) actualTokens = agyRes.actualTokens;
        }
        if (actualCostUsd !== null) {
          const updatedThread = threadStore.updateSegmentHandoffCost(evt.sessionId, {
            actualCostUsd,
            actualTokens,
            segmentIndex: segIdx,
          });
          const updatedSeg = updatedThread?.segments?.[segIdx];
          updatedBanner = updatedSeg ? threadStore.buildSwitchBannerMessage(updatedSeg, segIdx) : null;
          updatedThreadPublic = updatedThread ? threadStore.serializePublicThread(updatedThread) : null;
        }
      }
    }

    const outEvt = {
      ...evt,
      sessionId: thread.threadId,
      segmentSessionId: evt.sessionId,
      activeProvider: segProvider,
    };
    if (segIdx > 0) {
      const pref = `seg${segIdx}:`;
      outEvt.segmentPrefix = pref;
      if (evt.tailMessage && typeof evt.tailMessage === "object") {
        const rawTailId = String(evt.tailMessage.id || "tail");
        outEvt.tailMessage = {
          ...evt.tailMessage,
          id: rawTailId.startsWith(pref) ? rawTailId : `${pref}${rawTailId}`,
          segmentIndex: segIdx,
        };
      }
      if (evt.tailPatch && typeof evt.tailPatch === "object") {
        const rawMsgId = String(evt.tailPatch.messageId || "tail");
        outEvt.tailPatch = {
          ...evt.tailPatch,
          messageId: rawMsgId.startsWith(pref) ? rawMsgId : `${pref}${rawMsgId}`,
        };
      }
      if (evt.messagesReconciled && Array.isArray(evt.reconciledMessages)) {
        const sliced = threadStore.sliceSegmentMessages(evt.reconciledMessages, seg);
        outEvt.reconciledMessages = threadStore.prefixSegmentMessages(sliced, segIdx);
      }
    }

    broadcastSessionEvent(outEvt, { rawSessionId: evt.sessionId });
    if (updatedBanner) {
      broadcastJsonToAcpClients(
        {
          type: "thread_updated",
          sessionId: thread.threadId,
          banner: updatedBanner,
          thread: updatedThreadPublic,
        },
        (client) => !client.notificationsOnly,
      );
    }
    if (segProvider === "agy" && (evt.swarmTool || evt.type === "turn_done")) {
      swarmWatcher.checkNow?.(evt.sessionId);
      if (evt.swarmTool) {
        swarmWatcher.scheduleCheck?.(evt.sessionId, 300);
      }
    }

    if ((evt.type === "session_update" && evt.updateKind === "user_message") || evt.type === "turn_done") {
      const curTitle = evt.title || registry.getLoadedSession(evt.sessionId, segProvider)?.title || "";
      if (isGenericSessionTitle(curTitle) && !chatMetaStore.get(thread.threadId).customTitle) {
        if (rootProv === "agy") {
          scheduleTitleWatch(thread.threadId, thread.threadId, "agy");
        } else if (evt.type === "turn_done") {
          scheduleTitleWatch(thread.threadId, evt.sessionId, segProvider);
        }
      }
    }
  });

  transcriptWatcher.on("disk_update", ({ sessionId, page }) => {
    // Live streaming ACP turn owns main text/tool stream, but sync mid-turn compactions, titles & usage from disk
    const thread = threadStore.getThread(sessionId);
    const activeSeg = thread ? threadStore.getActiveSegment(thread.threadId) : null;
    if (thread && activeSeg && activeSeg.sessionId !== sessionId) {
      return;
    }
    const segIdx = activeSeg ? activeSeg.segmentIndex : 0;
    const outSessionId = thread ? thread.threadId : sessionId;
    checkAndBroadcastSessionTitle(outSessionId, sessionId, "agy");
    const liveSess = acp.getLoadedSession(sessionId);
    if (liveSess?.busy) {
      acp.syncLiveDiskProgress(sessionId, page);
      return;
    }
    acp.syncTranscriptFromDiskPage(sessionId, page);
    const resolvedModelState =
      liveSess?.modelState ||
      acp.chatModelStore?.resolve?.(sessionId, page?.modelHints || null, {
        defaultCfg: currentConfig,
      }) ||
      null;
    const meta = chatMetaStore.get(outSessionId);
    const proj = resolveSessionProject({ sessionId: outSessionId, cwd: page?.cwd || thread?.cwd || "", provider: "agy" });
    const dbTitle = projectStore.getSessionTitle(outSessionId);
    const resolvedTitle =
      meta.customTitle ||
      (!isGenericSessionTitle(dbTitle)
        ? dbTitle
        : !isGenericSessionTitle(liveSess?.title)
          ? liveSess.title
          : page?.title || "Conversation");
    if (!meta.customTitle && !isGenericSessionTitle(dbTitle)) {
      acp.setSessionLocalTitle(sessionId, dbTitle);
    }
    const rawPageMessages =
      acp.applyLiveTurnDurations?.(sessionId, Array.isArray(page?.messages) ? page.messages : []) ||
      (Array.isArray(page?.messages) ? page.messages : []);
    const slicedPageMessages = activeSeg ? threadStore.sliceSegmentMessages(rawPageMessages, activeSeg, { page }) : rawPageMessages;
    const prefixedMessages = segIdx > 0 ? threadStore.prefixSegmentMessages(slicedPageMessages, segIdx) : slicedPageMessages;
    const enrichedPage = page
      ? {
          ...page,
          sessionId: outSessionId,
          segmentPrefix: segIdx > 0 ? `seg${segIdx}:` : "",
          messages: prefixedMessages,
          provider: "agy",
          cwd: proj.cwd,
          projectId: proj.projectId,
          projectName: proj.projectName,
          projectKey: proj.projectKey,
          projectCwd: proj.projectCwd,
          projectWorkspacePaths: proj.projectWorkspacePaths,
          title: resolvedTitle,
          hasCustomTitle: Boolean(meta.customTitle),
          archived: Boolean(meta.archived),
          archivedAt: meta.archivedAt || null,
          modelState: resolvedModelState,
        }
      : page;
    for (const client of acpClients) {
      if (client.ws.closed || client.notificationsOnly) continue;
      const match = getClientSubscribedMatch(client, sessionId);
      if (match) {
        const outSid = match.threadId || outSessionId;
        const payloadPage = spokeMode
          ? enrichedPage
          : buildDiffedDiskUpdateForClient(client, `local:${outSid}`, enrichedPage);
        if (payloadPage) {
          client.ws.sendJson({ type: "disk_update", sessionId: outSid, page: payloadPage });
        }
      }
    }
  });

  registry.on("status", ({ primary, providers }) => {
    const providerCatalogs =
      typeof registry.getCachedCatalogsMap === "function" ? registry.getCachedCatalogsMap() : {};
    const agyCliUpdate = agyCliUpdater.getStatus();
    for (const client of acpClients) {
      if (!client.ws.closed && !client.notificationsOnly) {
        client.ws.sendJson({
          type: "acp_status",
          status: primary,
          providers,
          providerCatalogs,
          agyCliUpdate,
          server: serverInfo,
        });
      }
    }
  });

  agyCliUpdater.on("status", (agyCliUpdate) => {
    for (const client of acpClients) {
      if (!client.ws.closed && !client.notificationsOnly) {
        client.ws.sendJson({
          type: "agy_cli_update_status",
          agyCliUpdate,
        });
      }
    }
  });

  if (!spokeMode && nodeRegistry) {
    agyCliUpdater.on("update_available", ({ latestVersion }) => {
      if (Number(currentConfig.agyAutoUpdateIntervalHours || 0) > 0 && latestVersion) {
        nodeRegistry.broadcastAgyCliUpdateCheck({ latestVersion });
      }
    });
  }

  agyCliUpdater.start();

  swarmWatcher.on("swarm_update", ({ sessionId, swarm }) => {
    const thread = threadStore.getThread(sessionId);
    const activeSeg = thread ? threadStore.getActiveSegment(thread.threadId) : null;
    if (thread && activeSeg && activeSeg.sessionId !== sessionId) {
      return;
    }
    const outSessionId = thread ? thread.threadId : sessionId;
    for (const client of acpClients) {
      if (client.ws.closed || client.notificationsOnly) continue;
      const match = getClientSubscribedMatch(client, sessionId) || getClientSubscribedMatch(client, outSessionId);
      if (match) {
        client.ws.sendJson({ type: "swarm_update", sessionId: match.threadId || outSessionId, swarm });
      }
    }
  });

  const remoteSubCounts = new Map();

  function acquireRemoteSessionSub(nodeId, sessionId, cwd = "", provider = null) {
    if (!nodeId || !sessionId) return;
    const key = `${nodeId}\0${sessionId}`;
    const existing = remoteSubCounts.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      remoteSubCounts.set(key, { count: 1 });
      nodeRegistry?.sendNodeSubscribe?.(nodeId, {
        action: "add",
        sessionId,
        cwd: cwd || "",
        provider: provider || null,
      });
    }
  }

  function releaseRemoteSessionSub(nodeId, sessionId) {
    if (!nodeId || !sessionId) return;
    const key = `${nodeId}\0${sessionId}`;
    const entry = remoteSubCounts.get(key);
    if (!entry) return;
    entry.count -= 1;
    if (entry.count <= 0) {
      remoteSubCounts.delete(key);
      nodeRegistry?.sendNodeSubscribe?.(nodeId, { action: "remove", sessionId });
    }
  }

  function releaseRemoteSub(client) {
    if (!client?.remoteSub) return;
    const { nodeId, sessionId } = client.remoteSub;
    client.remoteSub = null;
    client.diskMsgHashes?.delete(`${nodeId}:${sessionId}`);
    releaseRemoteSessionSub(nodeId, sessionId);
  }

  function acquireRemoteSub(client, nodeId, sessionId, cwd = "", provider = null) {
    if (!client || !nodeId || !sessionId) return;
    if (
      client.remoteSub?.nodeId === nodeId &&
      client.remoteSub?.sessionId === sessionId &&
      (client.remoteSub?.provider || null) === (provider || null)
    ) {
      return;
    }
    releaseRemoteSub(client);
    client.remoteSub = { nodeId, sessionId, provider: provider || null };
    acquireRemoteSessionSub(nodeId, sessionId, cwd, provider);
  }

  let customizationsWatcher = null;

  function getCustomizationsSummary() {
    try {
      const snap = collectGlobalCustomizationsSnapshot({
        homeDir: opts.homeDir,
        geminiRoot: opts.geminiRoot,
        includeContent: false,
      });
      return {
        enabled: Boolean(currentConfig.syncGlobalCustomizations),
        bundleHash: snap.bundleHash,
        counts: snap.counts,
        truncated: Boolean(snap.truncated),
        skippedCount: Number(snap.skippedCount || 0),
        generatedAt: snap.generatedAt,
      };
    } catch {
      return {
        enabled: Boolean(currentConfig.syncGlobalCustomizations),
        bundleHash: "",
        counts: { hasGeminiMd: false, ruleFiles: 0, skills: 0, skillNames: [], files: 0, totalBytes: 0 },
        truncated: false,
        skippedCount: 0,
        generatedAt: new Date().toISOString(),
      };
    }
  }

  function syncCustomizationsWatcherState({ pushIfEnabled = false } = {}) {
    if (spokeMode || !nodeRegistry) return;
    if (currentConfig.syncGlobalCustomizations) {
      if (!customizationsWatcher) {
        customizationsWatcher = new GlobalCustomizationsWatcher({
          homeDir: opts.homeDir,
          geminiRoot: opts.geminiRoot,
        });
        customizationsWatcher.on("changed", (snapshot) => {
          if (!currentConfig.syncGlobalCustomizations || serverShuttingDown) return;
          try {
            nodeRegistry.broadcastCustomizationsSync(snapshot, { force: false });
          } catch {
            // Ignore broadcast errors
          }
        });
        customizationsWatcher.start();
      }
      if (pushIfEnabled) {
        try {
          const snapshot = collectGlobalCustomizationsSnapshot({
            homeDir: opts.homeDir,
            geminiRoot: opts.geminiRoot,
            includeContent: true,
          });
          nodeRegistry.broadcastCustomizationsSync(snapshot, { force: false });
        } catch {
          // Ignore push errors
        }
      }
    } else if (customizationsWatcher) {
      customizationsWatcher.close();
      customizationsWatcher = null;
    }
  }

  if (nodeRegistry) {
    nodeRegistry.on("quota_push", ({ nodeId, snapshot }) => {
      liveQuotaStore.ingestRemoteStatusline(nodeId, snapshot);
    });
    nodeRegistry.on("node_revoked", ({ nodeId }) => {
      liveQuotaStore.removeRemoteStatusline(nodeId);
    });
    nodeRegistry.on("node_status", (evt) => {
      if (evt?.nodeId && evt.online === false) {
        runManager?.handleNodeStatus(evt.nodeId, false);
      }
      for (const client of acpClients) {
        if (!client.ws.closed && !client.notificationsOnly) {
          client.ws.sendJson({ type: "node_status", ...evt });
        }
      }
    });
    nodeRegistry.on("node_hello", ({ nodeId }) => {
      if (!currentConfig.syncGlobalCustomizations || serverShuttingDown) return;
      try {
        const snapshot = collectGlobalCustomizationsSnapshot({
          homeDir: opts.homeDir,
          geminiRoot: opts.geminiRoot,
          includeContent: true,
        });
        nodeRegistry.syncNodeCustomizations(nodeId, snapshot, { force: false });
      } catch {
        // Ignore expected skips (locked/unsupported/offline)
      }
    });
    nodeRegistry.on("node_event", ({ nodeId, event }) => {
      if (!event || typeof event !== "object") return;
      let outEvent = event;
      if (event.updateKind === "session_info" && event.sessionId) {
        const meta = chatMetaStore.get(event.sessionId);
        if (meta?.customTitle) {
          outEvent = { ...event, title: meta.customTitle };
        }
      }
      runManager?.handleNodeEvent(nodeId, outEvent);
      if (outEvent.type === "disk_update") {
        for (const client of acpClients) {
          if (client.ws.closed || client.notificationsOnly || !client.multiNode) continue;
          if (
            client.remoteSub?.nodeId === nodeId &&
            client.remoteSub?.sessionId === outEvent.sessionId
          ) {
            const payloadPage = buildDiffedDiskUpdateForClient(
              client,
              `${nodeId}:${outEvent.sessionId}`,
              outEvent.page,
            );
            if (payloadPage) {
              client.ws.sendJson({ ...outEvent, page: payloadPage });
            }
          }
        }
        return;
      }
      if (outEvent.type === "swarm_update") {
        broadcastJsonToAcpClients(
          outEvent,
          (client) =>
            !client.notificationsOnly &&
            client.multiNode &&
            client.remoteSub?.nodeId === nodeId &&
            client.remoteSub?.sessionId === outEvent.sessionId,
        );
        return;
      }
      broadcastSessionEvent(outEvent, {
        nodeId,
        rawSessionId: outEvent.segmentSessionId || outEvent.activeSessionId || null,
      });
    });
    nodeRegistry.on("inventory_updated", ({ nodeId, label, online }) => {
      for (const client of acpClients) {
        if (!client.ws.closed && !client.notificationsOnly && client.multiNode) {
          client.ws.sendJson({ type: "inventory_updated", nodeId, label, online });
        }
      }
    });
    syncCustomizationsWatcherState({ pushIfEnabled: false });
  }

  runManager = spokeMode
    ? null
    : new RunManager({
        registry,
        nodeRegistry,
        stateStore,
        chatMetaStore,
        threadStore,
        getConfig: () => currentConfig,
        resolveRunProject: resolveOrCreateRunProject,
        acquireRemoteRunSub: acquireRemoteSessionSub,
        releaseRemoteRunSub: releaseRemoteSessionSub,
        broadcastSessionMetaUpdated,
        broadcastProjectsUpdated,
        clearTitleWatch,
        expandHome,
        getLocalHomeDir,
      });

  const pendingSpokeOAuth = new Map();
  const SPOKE_OAUTH_TTL_MS = 10 * 60 * 1000;
  function prunePendingSpokeOAuth() {
    const now = Date.now();
    for (const [st, entry] of pendingSpokeOAuth.entries()) {
      if (now - entry.createdAt > SPOKE_OAUTH_TTL_MS) {
        pendingSpokeOAuth.delete(st);
      }
    }
    while (pendingSpokeOAuth.size >= 32) {
      const oldest = pendingSpokeOAuth.keys().next().value;
      if (oldest === undefined) break;
      pendingSpokeOAuth.delete(oldest);
    }
  }

  function escapeHtmlText(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function resolveHubRequestOrigin(req, currentEffectivePort) {
    const rawOrigin = typeof req?.headers?.origin === "string" ? req.headers.origin.trim() : "";
    if (rawOrigin && isOriginAllowed(req)) {
      try {
        return new URL(rawOrigin).origin;
      } catch {
        // Fall through
      }
    }
    const xfProto = String(req?.headers?.["x-forwarded-proto"] || "")
      .split(",")[0]
      .trim()
      .toLowerCase();
    const xfHost = String(req?.headers?.["x-forwarded-host"] || "")
      .split(",")[0]
      .trim();
    const hdrHost = xfHost || String(req?.headers?.host || `${host}:${currentEffectivePort}`).trim();
    const proto = xfProto === "https" || xfProto === "http" ? xfProto : "http";
    return `${proto}://${hdrHost}`;
  }

  function buildMcpPublicState() {
    const snap = mcpStore.getPublicSnapshot();
    const signInReq = mcpGateway.getSignInRequiredMap();
    const nativeShadows =
      typeof mcpStore.getNativeShadowMap === "function" ? mcpStore.getNativeShadowMap() : {};
    const enrichedServers = {};
    for (const [name, srv] of Object.entries(snap.servers)) {
      const shadowMeta = nativeShadows[name] ? { nativeShadow: nativeShadows[name] } : {};
      if (srv.transport?.type === "http") {
        const tok = mcpStore.getOAuthToken(name);
        const now = Date.now();
        let oauthStatus = "signed_out";
        if (tok && tok.accessToken && tok.serverUrl === srv.transport.url) {
          const expired = Boolean(tok.expiresAt && tok.expiresAt <= now);
          oauthStatus = !expired || tok.refreshToken ? "signed_in" : "expired";
        }
        enrichedServers[name] = {
          ...srv,
          oauthStatus,
          oauthExpiresAt: tok?.expiresAt ?? null,
          oauthHasRefresh: Boolean(tok?.refreshToken),
          signInRequired: Boolean(signInReq[name]),
          ...shadowMeta,
        };
      } else {
        enrichedServers[name] = {
          ...srv,
          ...shadowMeta,
        };
      }
    }
    return {
      ...snap,
      servers: enrichedServers,
      locked: Boolean(lockMachineConfig),
    };
  }

  function buildMcpOAuthCallbackHtml({
    ok = false,
    title = "",
    detail = "",
    nodeId = "local",
    serverName = "",
    error = "",
    manualCallbackUrl = "",
  } = {}) {
    const payloadJson = JSON.stringify({
      type: "agyremote:mcp_oauth_complete",
      ok: Boolean(ok),
      nodeId: String(nodeId || "local"),
      serverName: String(serverName || ""),
      error: String(error || ""),
    }).replace(/</g, "\\u003c");
    const safeTitle = escapeHtmlText(title || (ok ? "OAuth sign-in complete" : "OAuth sign-in error"));
    const safeDetail = escapeHtmlText(detail || error || "");
    const manualHtml = manualCallbackUrl
      ? `<p class="hint">Copy this callback URL and paste it into AgyRemote's OAuth sign-in dialog:</p><input id="cb-url" type="text" readonly value="${escapeHtmlText(manualCallbackUrl)}">`
      : "";
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${safeTitle}</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 0; padding: 32px 20px; background: #141413; color: #f4f2ee; display: flex; justify-content: center; }
  .card { max-width: 440px; width: 100%; border: 1px solid #2e2d2a; border-radius: 12px; padding: 20px 22px; background: #1c1b19; }
  h1 { font-size: 16px; font-weight: 500; margin: 0 0 8px; color: ${ok ? "#79c087" : "#e57373"}; }
  p { font-size: 13px; line-height: 1.5; margin: 0 0 12px; color: #c7c3ba; }
  .hint { font-size: 12px; color: #9c978d; }
  input { width: 100%; box-sizing: border-box; padding: 8px 10px; border-radius: 8px; border: 1px solid #35332f; background: #121210; color: #f4f2ee; font-family: monospace; font-size: 12px; }
</style>
</head>
<body>
  <div class="card">
    <h1>${safeTitle}</h1>
    <p>${safeDetail}</p>
    ${manualHtml}
  </div>
  <script>
    (function(){
      var data = ${payloadJson};
      try {
        if (window.opener && !window.opener.closed) {
          window.opener.postMessage(data, window.location.origin);
          if (data.ok) { setTimeout(function(){ window.close(); }, 350); }
        }
      } catch (e) {}
    })();
  </script>
</body>
</html>`;
  }

  if (typeof mcpGateway?.on === "function") {
    mcpGateway.on("sign_in_required", ({ sessionId, provider, serverName }) => {
      if (serverShuttingDown || !sessionId) return;
      const thread = threadStore.getThread(sessionId);
      const mappedId = thread?.threadId || sessionId;
      broadcastSessionEvent(
        {
          type: "mcp_sign_in_required",
          sessionId: mappedId,
          segmentSessionId: sessionId,
          provider: provider || "agy",
          serverName: serverName || "",
        },
        { rawSessionId: sessionId },
      );
    });
  }

  const server = http.createServer(async (req, res) => {
    const method = (req.method || "GET").toUpperCase();
    const reqHost = req.headers.host || `${host}:${port}`;
    let urlObj;
    try {
      urlObj = new URL(req.url || "/", `http://${reqHost}`);
    } catch {
      sendJson(res, 400, { error: "Bad URL" });
      return;
    }
    const pathname = urlObj.pathname;
    const effectivePort = server.address()?.port || port;

    if (method === "GET" && pathname === "/api/health") {
      sendJson(res, 200, {
        status: "ok",
        version: APP_VERSION,
        server: serverInfo,
        bind: `${host}:${effectivePort}`,
        acp: registry.getPrimaryStatus(),
        providers: registry.getProvidersStatusMap(),
      });
      return;
    }

    if (pathname.startsWith("/mcp/up/")) {
      await mcpGateway.handleHttpRequest(req, res, urlObj);
      return;
    }

    if (method === "GET" && pathname === "/login") {
      if (spokeMode) {
        sendJson(res, 404, { error: "Not Found" });
        return;
      }
      if (auth.verifyRequest(req).authenticated) {
        sendRedirect(res, "/");
        return;
      }
      servePublicFile(req, res, "login.html");
      return;
    }

    if (pathname.startsWith("/api/") && !["GET", "HEAD"].includes(method)) {
      if (!isOriginAllowed(req)) {
        sendJson(res, 403, { error: "Origin not allowed" });
        return;
      }
    }

    if (!spokeMode && method === "POST" && pathname === "/api/nodes/pair") {
      const clientIp = getClientIp(req);
      const rl = nodeRateLimiter.check(clientIp);
      if (!rl.allowed) {
        sendJson(
          res,
          429,
          { error: `Too many pairing attempts. Retry in ${rl.retryAfterSeconds}s.` },
          { "Retry-After": String(rl.retryAfterSeconds) },
        );
        return;
      }

      let rawBody;
      try {
        rawBody = await readBodyLimited(req, AUTH_BODY_LIMIT);
      } catch (err) {
        sendJson(res, err.statusCode || 400, { error: err.message || "Invalid request" });
        return;
      }
      let parsed;
      try {
        parsed = rawBody ? JSON.parse(rawBody) : {};
      } catch {
        sendJson(res, 400, { error: "Malformed JSON body" });
        return;
      }
      try {
        const result = nodeRegistry.redeemPairCode(parsed);
        nodeRateLimiter.reset(clientIp);
        sendJson(res, 200, { ok: true, ...result });
      } catch (err) {
        nodeRateLimiter.recordFailure(clientIp);
        sendJson(res, err.statusCode || 401, { error: err.message || "Invalid pairing code" });
      }
      return;
    }

    if (method === "POST" && pathname === "/api/login") {
      if (spokeMode) {
        sendJson(res, 404, { error: "Not Found" });
        return;
      }
      const clientIp = getClientIp(req);
      const rl = rateLimiter.check(clientIp);
      if (!rl.allowed) {
        sendJson(
          res,
          429,
          { error: `Too many failed login attempts. Retry in ${rl.retryAfterSeconds}s.` },
          { "Retry-After": String(rl.retryAfterSeconds) },
        );
        return;
      }

      let rawBody;
      try {
        rawBody = await readBodyLimited(req, AUTH_BODY_LIMIT);
      } catch (err) {
        sendJson(res, err.statusCode || 400, { error: err.message || "Invalid request" });
        return;
      }

      let password = "";
      let returnToken = false;
      let deviceName = "";
      const ct = (req.headers["content-type"] || "").toLowerCase();
      if (ct.includes("application/x-www-form-urlencoded")) {
        password = new URLSearchParams(rawBody).get("password") ?? "";
      } else {
        try {
          const parsed = JSON.parse(rawBody || "{}");
          password = typeof parsed?.password === "string" ? parsed.password : "";
          returnToken = parsed?.returnToken === true;
          deviceName = typeof parsed?.deviceName === "string" ? parsed.deviceName : "";
        } catch {
          sendJson(res, 400, { error: "Malformed JSON body" });
          return;
        }
      }

      if (!auth.verifyPassword(password)) {
        rateLimiter.recordFailure(clientIp);
        sendJson(res, 401, { error: "Invalid password" });
        return;
      }

      rateLimiter.reset(clientIp);
      if (returnToken) {
        const sess = auth.createSession({
          ip: clientIp,
          userAgent: req.headers["user-agent"] || "",
          deviceName,
          authType: "bearer",
          ttlSeconds: NATIVE_SESSION_TTL_SECONDS,
        });
        sendJson(res, 200, {
          ok: true,
          usingDefaultPassword: isUsingDefaultPassword(),
          token: sess.token,
          sid: sess.sid,
          expiresAt: sess.expSeconds,
          authType: "bearer",
        });
        return;
      }

      const sess = auth.createSession({
        ip: clientIp,
        userAgent: req.headers["user-agent"] || "",
      });
      const cookie = buildSessionCookie(sess.token, SESSION_TTL_SECONDS, req);
      sendJson(
        res,
        200,
        { ok: true, usingDefaultPassword: isUsingDefaultPassword() },
        { "Set-Cookie": cookie },
      );
      return;
    }

    const authRes = spokeMode ? verifyInternalRequest(req) : auth.verifyRequest(req);

    if (!spokeMode && method === "GET" && pathname === "/mcp/oauth/callback") {
      const sendCallbackPage = (statusCode, htmlOpts) => {
        res.writeHead(statusCode, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'",
        });
        res.end(buildMcpOAuthCallbackHtml(htmlOpts));
      };
      if (!authRes.authenticated) {
        sendCallbackPage(401, {
          ok: false,
          title: "AgyRemote sign-in required",
          detail: "Sign in to AgyRemote in this browser first, or paste the callback URL below into the OAuth dialog.",
          error: "Authentication required",
          manualCallbackUrl: urlObj.toString(),
        });
        return;
      }
      const state = urlObj.searchParams.get("state")?.trim() || "";
      const code = urlObj.searchParams.get("code")?.trim() || "";
      const oauthErr = urlObj.searchParams.get("error")?.trim() || "";
      prunePendingSpokeOAuth();
      if (state && mcpOAuth.hasPendingState(state)) {
        try {
          const result = await mcpOAuth.completeSignIn({
            code,
            state,
            callbackUrl: urlObj.toString(),
          });
          mcpGateway.serverChanged(result.serverName);
          sendCallbackPage(200, {
            ok: true,
            nodeId: "local",
            serverName: result.serverName,
            title: `Signed in to ${result.serverName}`,
            detail: "You can return to AgyRemote now.",
          });
        } catch (err) {
          sendCallbackPage(err?.statusCode || 400, {
            ok: false,
            nodeId: "local",
            title: "OAuth sign-in failed",
            error: err?.message || "OAuth sign-in failed",
          });
        }
        return;
      }
      if (state && pendingSpokeOAuth.has(state)) {
        const entry = pendingSpokeOAuth.get(state);
        pendingSpokeOAuth.delete(state);
        try {
          const forwarded = await nodeRegistry.forwardJsonRequest(entry.nodeId, {
            method: "POST",
            path: `/api/mcp/servers/${encodeURIComponent(entry.serverName)}/oauth/complete`,
            body: {
              code,
              state,
              callbackUrl: urlObj.toString(),
            },
          });
          if (forwarded.status >= 200 && forwarded.status < 300) {
            sendCallbackPage(200, {
              ok: true,
              nodeId: entry.nodeId,
              serverName: entry.serverName,
              title: `Signed in to ${entry.serverName}`,
              detail: "You can return to AgyRemote now.",
            });
          } else {
            sendCallbackPage(forwarded.status || 400, {
              ok: false,
              nodeId: entry.nodeId,
              serverName: entry.serverName,
              title: "OAuth sign-in failed",
              error: forwarded.data?.error || "Spoke OAuth completion failed",
            });
          }
        } catch (err) {
          sendCallbackPage(err?.statusCode || 502, {
            ok: false,
            nodeId: entry.nodeId,
            serverName: entry.serverName,
            title: "OAuth sign-in failed",
            error: err?.message || "Failed to relay OAuth completion to spoke",
          });
        }
        return;
      }
      sendCallbackPage(400, {
        ok: false,
        title: "OAuth sign-in failed",
        error: oauthErr
          ? `Authorization rejected (${oauthErr}).`
          : "OAuth sign-in state is invalid or expired. Start sign-in again in AgyRemote.",
      });
      return;
    }

    if (method === "POST" && pathname === "/api/logout") {
      if (spokeMode) {
        sendJson(res, 404, { error: "Not Found" });
        return;
      }
      if (authRes.authenticated && authRes.sid) {
        auth.revokeSession(authRes.sid);
        closeClientsForSession({ targetSid: authRes.sid });
      }
      const clearCookie = buildSessionCookie("", 0, req);
      sendJson(res, 200, { ok: true }, { "Set-Cookie": clearCookie });
      return;
    }

    if (!authRes.authenticated) {
      if (!spokeMode) {
        const accept = (req.headers.accept || "").toLowerCase();
        const isHtmlEntry =
          pathname === "/" ||
          pathname === "/index.html" ||
          (!pathname.startsWith("/api/") && !path.extname(pathname) && accept.includes("text/html"));

        if (isHtmlEntry) {
          sendRedirect(res, "/login");
          return;
        }
      }
      if (pathname.startsWith("/api/")) {
        sendJson(res, 401, { error: "Authentication required" });
        return;
      }
      res.writeHead(401, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
      res.end("Unauthorized");
      return;
    }

    if (spokeMode && (pathname.startsWith("/api/auth/") || pathname === "/api/nodes" || pathname.startsWith("/api/nodes/"))) {
      sendJson(res, 404, { error: "Not Found" });
      return;
    }

    if (authRes.authMethod === "api_key") {
      if (pathname === "/api/auth" || pathname.startsWith("/api/auth/")) {
        sendJson(res, 403, { error: "API keys cannot manage authentication or keys" });
        return;
      }
      if (authRes.scope === "run") {
        const permDirectMatch = /^\/api\/permissions\/([^/]+)$/.exec(pathname);
        const qDirectMatch = /^\/api\/questions\/([^/]+)$/.exec(pathname);
        const allowedRunScope =
          (method === "POST" && pathname === "/api/run") ||
          (method === "GET" && pathname === "/api/runs") ||
          (method === "GET" && /^\/api\/runs\/[^/]+$/.test(pathname)) ||
          (method === "POST" && /^\/api\/runs\/[^/]+\/cancel$/.test(pathname)) ||
          (method === "POST" && /^\/api\/runs\/[^/]+\/(?:permissions|questions)\/[^/]+$/.test(pathname)) ||
          (method === "GET" && /^\/api\/providers\/[^/]+\/catalog$/.test(pathname)) ||
          (method === "GET" && pathname === "/api/nodes") ||
          (method === "GET" && pathname === "/api/projects") ||
          (method === "POST" &&
            permDirectMatch &&
            Boolean(runManager?.canResolveInteraction(authRes, decodeURIComponent(permDirectMatch[1])))) ||
          (method === "POST" &&
            qDirectMatch &&
            Boolean(runManager?.canResolveInteraction(authRes, decodeURIComponent(qDirectMatch[1]))));
        if (!allowedRunScope) {
          sendJson(res, 403, { error: "API key scope 'run' does not permit this endpoint" });
          return;
        }
      }
    }

    try {
      // Bootstrap & Session routes
      if (method === "GET" && pathname === "/api/bootstrap") {
        let sessions = [];
        try {
          sessions = await listCollapsedSessions();
        } catch {
          sessions = [];
        }
        let workspaces = listWorkspaces(currentConfig, sessions, workspaceListOpts());
        let projects = projectStore.listProjects(sessions);
        const skillCommands = discoverSkillCommands({
          cwd: "",
          homeDir: opts.homeDir,
          geminiRoot: opts.geminiRoot,
        });
        const includeNodes = isMultiNodeRequest(req, urlObj);
        let extraBootstrap = {};
        if (includeNodes && nodeRegistry) {
          const remote = nodeRegistry.listRemoteInventory({ chatMetaStore });
          sessions = [...sessions, ...remote.sessions].sort(compareSessionsByUpdatedAtDesc);
          workspaces = [...workspaces, ...remote.workspaces];
          projects = [...projects, ...remote.projects];
          extraBootstrap = {
            localNodeLabel: nodeRegistry.getLocalLabel(),
            nodes: nodeRegistry.listNodes(),
            nodeDefaults: {
              local: {
                label: nodeRegistry.getLocalLabel(),
                online: true,
                platform: process.platform,
                defaultParentDir: defaultParentDirLabel(),
                pathSep: path.sep,
              },
              ...remote.nodeDefaults,
            },
            skillCommandsByNode: {
              local: skillCommands,
              ...remote.skillCommandsByNode,
            },
          };
        }
        sendJson(
          res,
          200,
          {
            version: APP_VERSION,
            server: serverInfo,
            bindAddr: `${host}:${effectivePort}`,
            acp: registry.getPrimaryStatus(),
            providers: registry.getProvidersStatusMap(),
            agyCliUpdate: agyCliUpdater.getStatus(),
            providerCatalogs:
              typeof registry.getCachedCatalogsMap === "function" ? registry.getCachedCatalogsMap() : {},
            usingDefaultPassword: isUsingDefaultPassword(),
            currentSessionSid: authRes.sid,
            settings: toPublicConfig(currentConfig, configOpts),
            workspaces,
            projects,
            skillCommands,
            sessions,
            ...extraBootstrap,
          },
          {},
          req,
        );
        return;
      }

      const providerCatalogMatch = /^\/api\/providers\/([^/]+)\/catalog$/.exec(pathname);
      if (providerCatalogMatch && method === "GET") {
        const targetNodeId = resolveTargetNodeId(req, urlObj);
        if (targetNodeId) {
          const forwarded = await nodeRegistry.forwardJsonRequest(targetNodeId, {
            method: "GET",
            path: stripNodeIdFromQuery(urlObj),
          });
          sendJson(res, forwarded.status, forwarded.data, {}, req);
          return;
        }
        const providerId = decodeURIComponent(providerCatalogMatch[1]);
        const rawCwd = urlObj.searchParams.get("cwd") || "";
        const cwd = rawCwd && fs.existsSync(rawCwd) ? rawCwd : currentConfig.defaultCwd;
        const catalog = await registry.getProviderCatalog(providerId, cwd);
        sendJson(res, 200, catalog, {}, req);
        return;
      }

      if (method === "GET" && pathname === "/api/sessions") {
        let sessions = await listCollapsedSessions();
        let projects = projectStore.listProjects(sessions);
        if (isMultiNodeRequest(req, urlObj)) {
          const remote = nodeRegistry.listRemoteInventory({ chatMetaStore });
          sessions = [...sessions, ...remote.sessions].sort(compareSessionsByUpdatedAtDesc);
          projects = [...projects, ...remote.projects];
        }
        sendJson(res, 200, { sessions, projects }, {}, req);
        return;
      }

      const sessDeleteMatch = /^\/api\/sessions\/([^/]+)$/.exec(pathname);
      if (sessDeleteMatch && method === "DELETE") {
        const sessionId = decodeURIComponent(sessDeleteMatch[1]);
        const targetNodeId = resolveTargetNodeId(req, urlObj, { sessionId });
        if (targetNodeId) {
          const forwarded = await nodeRegistry.forwardJsonRequest(targetNodeId, {
            method: "DELETE",
            path: stripNodeIdFromQuery(urlObj),
          });
          if (forwarded.status < 400) {
            nodeRegistry.unregisterSessionIds(targetNodeId, [sessionId]);
            nodeRegistry.deleteCachedSession(targetNodeId, sessionId);
            try {
              clearTitleWatch(sessionId);
              lastBroadcastTitles.delete(sessionId);
              chatMetaStore.update(sessionId, { title: null, archived: false });
            } catch {
              // Ignore metadata cleanup failure
            }
          }
          sendJson(res, forwarded.status, forwarded.data);
          return;
        }
        const hintProvider = urlObj.searchParams.get("provider") || null;
        if (!spokeMode) {
          try {
            rawUsageStore?.refresh?.({ force: true });
          } catch {
            // Non-fatal pre-delete ledger refresh
          }
        }
        const thread = threadStore.getThread(sessionId);
        let result;
        if (thread) {
          if (thread.segments.some((seg) => seg.provider !== "opencode")) {
            const err = new Error("Mixed threads containing Antigravity chats cannot be deleted; archive instead");
            err.statusCode = 400;
            throw err;
          }
          const uniqueSegIds = [...new Set(thread.segments.map((seg) => seg.sessionId))].reverse();
          for (const sid of uniqueSegIds) {
            await registry.deleteSession(sid, "opencode");
          }
          threadStore.deleteThread(thread.threadId);
          result = { ok: true, sessionId: thread.threadId, provider: "opencode" };
        } else {
          result = await registry.deleteSession(sessionId, hintProvider);
        }
        if (!spokeMode) {
          try {
            rawUsageStore?.refresh?.({ force: true });
          } catch {
            // Non-fatal post-delete ledger refresh
          }
        }
        try {
          const cleanId = thread?.threadId || sessionId;
          clearTitleWatch(cleanId);
          lastBroadcastTitles.delete(cleanId);
          chatMetaStore.update(cleanId, { title: null, archived: false });
          threadStore.deleteFork(cleanId);
        } catch {
          // Ignore if no AgyRemote metadata entry or ID format differs
        }
        sendJson(res, 200, result);
        return;
      }

      const sessMetaMatch = /^\/api\/sessions\/([^/]+)\/meta$/.exec(pathname);
      if (sessMetaMatch && method === "PATCH") {
        const sessionId = decodeURIComponent(sessMetaMatch[1]);
        const body = await readJsonBody(req);
        const patch = { ...(body && typeof body === "object" ? body : {}) };
        const hasProjectPatch = Object.hasOwn(patch, "projectId");
        const reqNodeId =
          resolveTargetNodeId(req, urlObj, {
            sessionId,
            explicitNodeId: typeof patch.nodeId === "string" ? patch.nodeId : null,
          }) || "local";
        if (hasProjectPatch) {
          const rawPid = patch.projectId;
          if (rawPid === null || rawPid === "") {
            patch.projectId = null;
          } else {
            const targetPid = String(rawPid).trim();
            const proj = resolveSqlProjectForNode(targetPid, reqNodeId);
            if (!stateStore || !proj) {
              sendJson(res, 400, { error: `Unknown or inactive project: ${targetPid}` });
              return;
            }
            patch.projectId = proj.id;
            patch.nodeId = reqNodeId;
          }
        }
        const meta = chatMetaStore.update(sessionId, patch);
        if (hasProjectPatch && !chatMetaStore.stateStore && stateStore) {
          stateStore.updateChatOverride(sessionId, {
            projectId: patch.projectId,
            nodeId: reqNodeId,
          });
        }
        if (meta.customTitle) {
          registry.setSessionLocalTitle(sessionId, meta.customTitle);
        }
        if (patch.archived === true) {
          const thread = threadStore.getThread(sessionId);
          const idsToClose = new Set([sessionId]);
          if (thread) {
            if (thread.activeSessionId) idsToClose.add(thread.activeSessionId);
            for (const seg of thread.segments || []) {
              if (seg?.sessionId) idsToClose.add(seg.sessionId);
            }
          }
          for (const sid of idsToClose) {
            clearTitleWatch(sid);
          }
          if (reqNodeId === "local") {
            for (const sid of idsToClose) {
              const loaded = registry.getLoadedSession(sid);
              if (loaded) {
                await registry
                  .closeSession(sid, loaded.provider || null, { cancelIfBusy: true })
                  .catch(() => {});
              }
            }
          } else if (nodeRegistry?.liveSockets?.has?.(reqNodeId)) {
            for (const sid of idsToClose) {
              await nodeRegistry
                .forwardJsonRequest(reqNodeId, {
                  method: "POST",
                  path: `/api/sessions/${encodeURIComponent(sid)}/close`,
                  body: { cancelIfBusy: true },
                  timeoutMs: 5000,
                })
                .catch(() => {});
            }
          }
        }
        broadcastSessionMetaUpdated(sessionId, meta, hasProjectPatch);
        if (hasProjectPatch) {
          broadcastProjectsUpdated();
        }
        sendJson(res, 200, { ok: true, sessionId, meta });
        return;
      }

      if (method === "POST" && pathname === "/api/sessions") {
        const body = await readJsonBody(req);
        const targetNodeId = resolveTargetNodeId(req, urlObj, { explicitNodeId: body.nodeId });
        const requestedProjectId =
          typeof body.projectId === "string" ? body.projectId.trim() : "";
        const effNodeId = targetNodeId || "local";
        let validSqlProj = null;
        if (stateStore && requestedProjectId) {
          validSqlProj = resolveSqlProjectForNode(requestedProjectId, effNodeId);
          if (!validSqlProj) {
            sendJson(res, 400, { error: `Unknown or inactive project: ${requestedProjectId}` });
            return;
          }
        }
        if (targetNodeId) {
          const forwardBody = { ...body };
          delete forwardBody.nodeId;
          delete forwardBody.projectId;
          if (!forwardBody.cwd && validSqlProj) {
            forwardBody.cwd = validSqlProj.primaryCwd || "~";
          }
          const forwarded = await nodeRegistry.forwardJsonRequest(targetNodeId, {
            method: "POST",
            path: "/api/sessions",
            body: forwardBody,
          });
          if (forwarded.status < 400 && forwarded.data?.sessionId) {
            nodeRegistry.registerSessionIds(targetNodeId, [forwarded.data.sessionId]);
            let outData = enrichRemoteSessionPayload(targetNodeId, forwarded.data);
            if (validSqlProj) {
              chatMetaStore.update(forwarded.data.sessionId, {
                projectId: validSqlProj.id,
                nodeId: targetNodeId,
              });
              if (!chatMetaStore.stateStore && stateStore) {
                stateStore.updateChatOverride(forwarded.data.sessionId, {
                  projectId: validSqlProj.id,
                  nodeId: targetNodeId,
                });
              }
              outData = enrichRemoteSessionPayload(targetNodeId, forwarded.data);
              broadcastProjectsUpdated();
              if (isFolderlessSqlProject(validSqlProj) && !body.cwd) {
                outData.cwd = "";
                outData.projectCwd = "";
                outData.projectWorkspacePaths = [];
              }
            }
            sendJson(res, forwarded.status, outData);
          } else {
            sendJson(res, forwarded.status, forwarded.data);
          }
          return;
        }
        const provider = typeof body.provider === "string" && body.provider.trim()
          ? body.provider.trim()
          : "agy";
        let rawCwd = typeof body.cwd === "string" && body.cwd.trim() ? expandHome(body.cwd) : undefined;
        if (validSqlProj) {
          if (!rawCwd && validSqlProj.primaryCwd && fs.existsSync(validSqlProj.primaryCwd)) {
            rawCwd = validSqlProj.primaryCwd;
          } else if (!rawCwd || !fs.existsSync(rawCwd)) {
            rawCwd = getLocalHomeDir();
          }
        }
        const rawExtraDirs = Array.isArray(body.additionalDirectories)
          ? body.additionalDirectories
              .filter((d) => typeof d === "string" && d.trim())
              .map((d) => expandHome(d))
          : undefined;
        const session = await registry.createSession({
          provider,
          cwd: rawCwd,
          projectId: validSqlProj?.id || null,
          additionalDirectories: rawExtraDirs,
          model: body.model,
          effort: body.effort,
          mode: body.mode,
          modelState: body.modelState,
        });
        if (provider === "opencode" && typeof body.model === "string" && body.model.trim()) {
          recordOpenCodeModelSelection(body.model);
        }
        if (validSqlProj) {
          chatMetaStore.update(session.sessionId, { projectId: validSqlProj.id, nodeId: "local" });
          if (!chatMetaStore.stateStore && stateStore) {
            stateStore.updateChatOverride(session.sessionId, {
              projectId: validSqlProj.id,
              nodeId: "local",
            });
          }
          broadcastProjectsUpdated();
        }
        sendJson(res, 201, applyChatMetaToSession(session));
        return;
      }

      const sessHistoryMatch = /^\/api\/sessions\/([^/]+)\/history$/.exec(pathname);
      if (sessHistoryMatch && method === "GET") {
        const sessionId = decodeURIComponent(sessHistoryMatch[1]);
        const rawCwd = urlObj.searchParams.get("cwd") || "";
        const hintProvider = urlObj.searchParams.get("provider") || null;
        const limit = Number(urlObj.searchParams.get("limit") || DEFAULT_PAGE_LIMIT);
        const before = urlObj.searchParams.get("before");
        const hasBefore = before !== null && before !== "";
        const targetNodeId = resolveTargetNodeId(req, urlObj, { sessionId });
        if (targetNodeId) {
          const node = nodeRegistry.getNode(targetNodeId);
          if (node?.online) {
            try {
              const forwarded = await nodeRegistry.forwardJsonRequest(targetNodeId, {
                method: "GET",
                path: stripNodeIdFromQuery(urlObj),
              });
              if (forwarded.status === 200 && forwarded.data && !hasBefore) {
                nodeRegistry.saveTranscriptCache(targetNodeId, sessionId, forwarded.data);
              }
              const outData =
                forwarded.status < 400
                  ? enrichRemoteSessionPayload(targetNodeId, forwarded.data)
                  : forwarded.data;
              sendJson(res, forwarded.status, outData, {}, req);
              return;
            } catch (err) {
              const status = err?.statusCode || 502;
              if (status !== 502 && status !== 503 && status !== 504) throw err;
            }
          }
          const cached = nodeRegistry.getCachedTranscript(targetNodeId, sessionId, { chatMetaStore });
          if (cached) {
            sendJson(res, 200, cached, {}, req);
            return;
          }
          const err = new Error(
            `${node?.label || targetNodeId} is offline — no cached transcript available`,
          );
          err.statusCode = 503;
          err.offline = true;
          err.nodeId = targetNodeId;
          throw err;
        }
        const thread = threadStore.getThread(sessionId);
        if (thread) {
          const unifiedPage = await buildUnifiedHistoryPage(thread, { rawCwd, limit });
          sendJson(res, 200, unifiedPage, {}, req);
          return;
        }
        const provider = registry.resolveProviderId(sessionId, hintProvider);
        const proj = resolveSessionProject({ sessionId, cwd: rawCwd, provider });
        const cwd = proj.cwd;

        if (!hasBefore || provider !== "agy") {
          const memPage = registry.getSessionPage(sessionId, {
            limit,
            before: hasBefore ? Number(before) : null,
            provider,
          });
          if (memPage) {
            sendJson(
              res,
              200,
              applyChatMetaToSession(
                prependForkHistoryIfAny(
                  sessionId,
                  {
                    source: "memory",
                    hasDiskHistory: true,
                    provider,
                    ...memPage,
                  },
                  { hasBefore },
                ),
              ),
              {},
              req,
            );
            return;
          }
        }

        if (provider !== "agy") {
          const loadedOther = registry.getLoadedSession(sessionId, provider);
          sendJson(
            res,
            200,
            applyChatMetaToSession(
              prependForkHistoryIfAny(
                sessionId,
                {
                  source: "missing",
                  provider,
                  acpAttached: Boolean(loadedOther),
                  hasDiskHistory: false,
                  sessionId,
                  cwd,
                  messages: [],
                  totalMessages: 0,
                  startIndex: 0,
                  endIndex: 0,
                  nextBefore: 0,
                  hasMore: false,
                  modelState: null,
                },
                { hasBefore },
              ),
            ),
            {},
            req,
          );
          return;
        }

        const loadedBeforeDisk = acp.getLoadedSession(sessionId);
        const diskDbTitle = projectStore.getSessionTitle(sessionId);
        const resolvedDiskTitle = !isGenericSessionTitle(diskDbTitle)
          ? diskDbTitle
          : !isGenericSessionTitle(loadedBeforeDisk?.title)
            ? loadedBeforeDisk.title
            : undefined;
        const diskPage = readTranscriptPageFromDisk(sessionId, {
          cwd,
          ...(resolvedDiskTitle ? { title: resolvedDiskTitle } : {}),
          geminiRoot: opts.geminiRoot,
          limit,
          before,
        });
        if (diskPage) {
          const loaded = loadedBeforeDisk;
          const modelState =
            loaded?.modelState ||
            acp.chatModelStore?.resolve?.(sessionId, diskPage.modelHints || null, {
              defaultCfg: currentConfig,
            }) ||
            null;
          const diskMessages =
            acp.applyLiveTurnDurations?.(sessionId, diskPage.messages || []) ||
            diskPage.messages ||
            [];
          sendJson(
            res,
            200,
            applyChatMetaToSession(
              prependForkHistoryIfAny(
                sessionId,
                {
                  ...diskPage,
                  messages: diskMessages,
                  provider: "agy",
                  acpAttached: Boolean(loaded),
                  modelState,
                },
                { hasBefore },
              ),
            ),
            {},
            req,
          );
          return;
        }

        const loadedMissing = acp.getLoadedSession(sessionId);
        const missingModelState =
          loadedMissing?.modelState ||
          acp.chatModelStore?.resolve?.(sessionId, null, { defaultCfg: currentConfig }) ||
          null;
        sendJson(
          res,
          200,
          applyChatMetaToSession(
            prependForkHistoryIfAny(
              sessionId,
              {
                source: "missing",
                provider: "agy",
                acpAttached: Boolean(loadedMissing),
                hasDiskHistory: false,
                sessionId,
                cwd,
                messages: [],
                totalMessages: 0,
                startIndex: 0,
                endIndex: 0,
                nextBefore: 0,
                hasMore: false,
                modelState: missingModelState,
              },
              { hasBefore },
            ),
          ),
        );
        return;
      }

      const handoffPreviewMatch = /^\/api\/sessions\/([^/]+)\/handoff\/preview$/.exec(pathname);
      if (handoffPreviewMatch && method === "POST") {
        const reqSessionId = decodeURIComponent(handoffPreviewMatch[1]);
        const body = await readJsonBody(req);
        const targetNodeId = resolveTargetNodeId(req, urlObj, {
          sessionId: reqSessionId,
          explicitNodeId: body.nodeId,
        });
        if (targetNodeId) {
          const forwardBody = { ...body };
          delete forwardBody.nodeId;
          const forwarded = await nodeRegistry.forwardJsonRequest(targetNodeId, {
            method: "POST",
            path: stripNodeIdFromQuery(urlObj),
            body: forwardBody,
          });
          sendJson(res, forwarded.status, forwarded.data, {}, req);
          return;
        }
        const target = threadStore.resolveTarget(reqSessionId, body.fromProvider || null);
        const existingThread = target.thread;
        const activeSeg = existingThread ? threadStore.getActiveSegment(existingThread.threadId) : null;
        const fromProvider = activeSeg?.provider || registry.resolveProviderId(target.activeSessionId, body.fromProvider || null);
        const targetProvider = body.targetProvider === "opencode" ? "opencode" : "agy";
        const targetBridge = registry.getProvider(targetProvider);
        if (!targetBridge || (typeof targetBridge.isEnabled === "function" && !targetBridge.isEnabled())) {
          const err = new Error(
            `${targetProvider === "opencode" ? "OpenCode" : "Antigravity"} ACP is not available on this host`,
          );
          err.statusCode = 503;
          throw err;
        }
        const mode = typeof body.mode === "string" && body.mode.trim() ? body.mode.trim() : "balanced";
        const rawCwd = typeof body.cwd === "string" && body.cwd.trim() ? expandHome(body.cwd) : "";
        const proj = resolveSessionProject({
          sessionId: target.threadId,
          cwd: rawCwd || existingThread?.cwd || "",
          provider: existingThread ? existingThread.segments[0]?.provider || "agy" : fromProvider,
        });
        const effCwd = rawCwd || proj.cwd || existingThread?.cwd || "";

        const priorTargetSeg = existingThread
          ? threadStore.getLatestSegmentForProvider(existingThread.threadId, targetProvider)
          : null;
        const willReuseSession = Boolean(priorTargetSeg);

        let messages = [];
        if (existingThread) {
          const sourceSegments = willReuseSession
            ? existingThread.segments.slice(priorTargetSeg.segmentIndex + 1)
            : existingThread.segments;
          const rawCache = new Map();
          for (const seg of sourceSegments) {
            const { messages: segMsgs } = await fetchSlicedSegment(seg, {
              limit: MAX_PAGE_LIMIT,
              loadIfMissing: true,
              rawCache,
            });
            messages.push(...segMsgs);
          }
        } else {
          const { messages: segMsgs } = await collectSegmentMessages(
            { sessionId: target.activeSessionId, provider: fromProvider, cwd: effCwd },
            { limit: MAX_PAGE_LIMIT, loadIfMissing: true },
          );
          messages = segMsgs;
        }

        const activeLoaded = registry.getLoadedSession(target.activeSessionId, fromProvider);
        const activeModelState =
          fromProvider === "agy"
            ? activeLoaded?.modelState ||
              acp.chatModelStore?.resolve?.(target.activeSessionId, null, { defaultCfg: currentConfig }) ||
              null
            : null;
        const fromModelLabel = resolveSessionModelDisplay({
          loaded: activeLoaded,
          provider: fromProvider,
          modelState: activeModelState,
        });

        const latestAgySeg = existingThread
          ? threadStore.getLatestSegmentForProvider(existingThread.threadId, "agy")
          : fromProvider === "agy"
            ? { sessionId: target.activeSessionId }
            : null;
        const artifacts = latestAgySeg
          ? discoverSessionArtifacts(latestAgySeg.sessionId, { geminiRoot: opts.geminiRoot })
          : [];
        const selectedNames = Array.isArray(body.artifactNames)
          ? body.artifactNames
          : willReuseSession && targetProvider === "agy"
            ? []
            : artifacts.filter((a) => a.defaultSelected).map((a) => a.name);
        const selectedArtifactsContent = latestAgySeg
          ? readSessionArtifactsContent(latestAgySeg.sessionId, selectedNames, { geminiRoot: opts.geminiRoot })
          : [];
        const gitSummary = effCwd ? await getGitSummary(effCwd) : null;
        const targetModel = typeof body.targetModel === "string" ? body.targetModel.trim() : "";
        const targetEffort = typeof body.targetEffort === "string" ? body.targetEffort.trim() : "";
        const toModelLabel =
          typeof body.toModelLabel === "string" && body.toModelLabel.trim()
            ? body.toModelLabel.trim()
            : targetModel && targetEffort && targetEffort.toLowerCase() !== "default"
              ? `${targetModel} · ${targetEffort}`
              : targetModel || (targetProvider === "opencode" ? "OpenCode" : "Antigravity");

        const brief = buildHandoffBrief({
          fromProvider,
          toProvider: targetProvider,
          fromModelLabel,
          toModelLabel,
          cwd: effCwd,
          additionalDirectories: existingThread?.additionalDirectories || [],
          gitSummary,
          messages,
          artifacts: selectedArtifactsContent,
          mode,
          isDelta: willReuseSession,
        });
        const costEstimate = estimateHandoffCost({
          targetProvider,
          targetModel,
          estTokens: brief.stats.estTokens,
        });
        sendJson(res, 200, {
          ...brief,
          costEstimate,
          artifacts,
          selectedArtifactNames: selectedNames,
          fromProvider,
          fromModelLabel,
          toProvider: targetProvider,
          toModelLabel,
          cwd: effCwd,
          willReuseSession,
          isDelta: willReuseSession,
          needsWorkspacePick: !effCwd && targetProvider === "opencode",
        });
        return;
      }

      const swarmMatch = /^\/api\/sessions\/([^/]+)\/swarm$/.exec(pathname);
      if (swarmMatch && method === "GET") {
        const sessionId = decodeURIComponent(swarmMatch[1]);
        const targetNodeId = resolveTargetNodeId(req, urlObj, { sessionId });
        if (targetNodeId) {
          const node = nodeRegistry.getNode(targetNodeId);
          if (!node?.online) {
            sendJson(
              res,
              200,
              { active: false, sessionId, offline: true, nodeId: targetNodeId, members: [], messages: [] },
              {},
              req,
            );
            return;
          }
          try {
            const forwarded = await nodeRegistry.forwardJsonRequest(targetNodeId, {
              method: "GET",
              path: stripNodeIdFromQuery(urlObj),
            });
            if (forwarded.status < 400 && Array.isArray(forwarded.data?.members)) {
              nodeRegistry.registerSessionIds(
                targetNodeId,
                forwarded.data.members.map((m) => m?.conversationId).filter(Boolean),
              );
            }
            sendJson(res, forwarded.status, forwarded.data, {}, req);
            return;
          } catch (err) {
            const status = err?.statusCode || 502;
            if (status === 502 || status === 503 || status === 504) {
              sendJson(
                res,
                200,
                { active: false, sessionId, offline: true, nodeId: targetNodeId, members: [], messages: [] },
                {},
                req,
              );
              return;
            }
            throw err;
          }
        }
        const hintProvider = urlObj.searchParams.get("provider") || null;
        const latestAgy = threadStore.getLatestSegmentForProvider(sessionId, "agy");
        if (latestAgy) {
          const swarm = readSwarmState(latestAgy.sessionId, { geminiRoot: opts.geminiRoot });
          sendJson(res, 200, swarm, {}, req);
          return;
        }
        if (registry.resolveProviderId(sessionId, hintProvider) !== "agy") {
          sendJson(res, 200, { active: false, sessionId, members: [], messages: [] }, {}, req);
          return;
        }
        const swarm = readSwarmState(sessionId, { geminiRoot: opts.geminiRoot });
        sendJson(res, 200, swarm, {}, req);
        return;
      }

      const sessMatch = /^\/api\/sessions\/([^/]+)\/(resume|load|config|model-state|prompt|cancel|close|fork)$/.exec(pathname);
      if (sessMatch && method === "POST") {
        const reqSessionId = decodeURIComponent(sessMatch[1]);
        const action = sessMatch[2];
        const targetNodeId = resolveTargetNodeId(req, urlObj, { sessionId: reqSessionId });
        if (targetNodeId) {
          const body = await readJsonBody(req, action === "prompt" ? PROMPT_BODY_LIMIT : JSON_BODY_LIMIT);
          const forwardBody = { ...body };
          delete forwardBody.nodeId;
          const hasBody = Object.keys(forwardBody).length > 0;
          const forwarded = await nodeRegistry.forwardJsonRequest(targetNodeId, {
            method: "POST",
            path: stripNodeIdFromQuery(urlObj),
            ...(hasBody ? { body: forwardBody } : {}),
          });
          if (forwarded.status < 400 && forwarded.data && typeof forwarded.data === "object") {
            if (action === "fork") {
              const forkedIds = [forwarded.data.sessionId, forwarded.data.session?.sessionId].filter(Boolean);
              nodeRegistry.registerSessionIds(targetNodeId, forkedIds);
              if (stateStore) {
                const parentOvId =
                  chatMetaStore.get(reqSessionId)?.projectOverrideId ||
                  stateStore.getChatOverride(reqSessionId)?.projectOverrideId ||
                  "";
                const forkSqlProj = parentOvId
                  ? resolveSqlProjectForNode(parentOvId, targetNodeId, { refreshLocal: false })
                  : null;
                if (forkSqlProj) {
                  for (const fid of new Set(forkedIds)) {
                    chatMetaStore.update(fid, { projectId: forkSqlProj.id, nodeId: targetNodeId });
                    if (!chatMetaStore.stateStore) {
                      stateStore.updateChatOverride(fid, {
                        projectId: forkSqlProj.id,
                        nodeId: targetNodeId,
                      });
                    }
                  }
                  broadcastProjectsUpdated();
                }
              }
            } else if (action === "load") {
              nodeRegistry.saveTranscriptCache(targetNodeId, reqSessionId, forwarded.data);
            } else if (action === "prompt" && forwarded.data.switched) {
              nodeRegistry.registerSessionIds(
                targetNodeId,
                [forwarded.data.sessionId, forwarded.data.activeSessionId].filter(Boolean),
              );
            }
            sendJson(res, forwarded.status, enrichRemoteSessionPayload(targetNodeId, forwarded.data), {}, req);
          } else {
            sendJson(res, forwarded.status, forwarded.data, {}, req);
          }
          return;
        }
        const target = threadStore.resolveTarget(reqSessionId, null);
        const sessionId = target.activeSessionId;
        const resolveActionCwd = (explicitCwd, targetObj, provider = "agy") => {
          const cleanExplicit =
            typeof explicitCwd === "string" && explicitCwd.trim() ? expandHome(explicitCwd) : "";
          if (cleanExplicit) return cleanExplicit;
          if (targetObj.thread?.cwd) return targetObj.thread.cwd;
          const proj = resolveSessionProject({
            sessionId: targetObj.threadId,
            cwd: "",
            provider: targetObj.thread ? targetObj.thread.segments[0]?.provider || "agy" : provider,
          });
          if (proj.cwd) return proj.cwd;
          if (
            proj.projectKey === "__unassigned__" ||
            (Boolean(proj.projectId) && !proj.projectCwd && !(proj.projectWorkspacePaths?.length))
          ) {
            return getLocalHomeDir();
          }
          return undefined;
        };
        if (action === "resume") {
          const body = await readJsonBody(req);
          const resolvedProv = target.activeProvider || body.provider || registry.resolveProviderId(sessionId, null);
          const resumeCwd = resolveActionCwd(body.cwd, target, resolvedProv);
          const resumeProjId =
            resolveSessionProject({
              sessionId: target.threadId,
              cwd: target.thread?.cwd || resumeCwd || "",
              provider: resolvedProv,
            })?.projectId || null;
          if (resolvedProv !== "agy" && !registry.getLoadedSession(sessionId, resolvedProv)) {
            await registry.loadSession({
              sessionId,
              cwd: resumeCwd,
              projectId: resumeProjId,
              limit: MAX_PAGE_LIMIT,
              provider: resolvedProv,
            });
          }
          const meta = await registry.resumeSession({
            sessionId,
            cwd: resumeCwd,
            projectId: resumeProjId,
            provider: resolvedProv,
          });
          const outMeta = applyChatMetaToSession({
            ...meta,
            sessionId: target.threadId,
            activeSessionId: sessionId,
          });
          sendJson(res, 200, outMeta, {}, req);
          return;
        }
        if (action === "load") {
          const body = await readJsonBody(req);
          const resolvedProv = target.activeProvider || body.provider || null;
          const loadCwd = resolveActionCwd(body.cwd, target, resolvedProv || "agy");
          const loadProjId =
            resolveSessionProject({
              sessionId: target.threadId,
              cwd: target.thread?.cwd || loadCwd || "",
              provider: resolvedProv || "agy",
            })?.projectId || null;
          const session = await registry.loadSession({
            sessionId,
            cwd: loadCwd,
            projectId: loadProjId,
            force: Boolean(body.force),
            limit: Number(body.limit || DEFAULT_PAGE_LIMIT),
            provider: resolvedProv,
          });
          if (target.thread) {
            const unifiedPage = await buildUnifiedHistoryPage(target.thread, {
              rawCwd: body.cwd || target.thread.cwd || "",
              limit: Number(body.limit || DEFAULT_PAGE_LIMIT),
            });
            sendJson(res, 200, unifiedPage, {}, req);
            return;
          }
          sendJson(res, 200, applyChatMetaToSession(session), {}, req);
          return;
        }
        if (action === "config") {
          const body = await readJsonBody(req);
          const resolvedProv = target.activeProvider || body.provider || registry.resolveProviderId(sessionId, null);
          if (resolvedProv !== "agy" && !registry.getLoadedSession(sessionId, resolvedProv)) {
            const cfgCwd = resolveActionCwd(body.cwd, target, resolvedProv);
            const cfgProjId =
              resolveSessionProject({
                sessionId: target.threadId,
                cwd: target.thread?.cwd || cfgCwd || "",
                provider: resolvedProv,
              })?.projectId || null;
            await registry.loadSession({
              sessionId,
              cwd: cfgCwd,
              projectId: cfgProjId,
              limit: MAX_PAGE_LIMIT,
              provider: resolvedProv,
            });
          }
          const result = await registry.setConfigOption(
            sessionId,
            body.configId,
            body.value,
            resolvedProv,
          );
          if (
            result?.provider === "opencode" &&
            body.configId === "model" &&
            typeof body.value === "string" &&
            body.value.trim()
          ) {
            recordOpenCodeModelSelection(body.value);
          }
          sendJson(res, 200, result);
          return;
        }
        if (action === "model-state") {
          const body = await readJsonBody(req);
          const result = await registry.setSessionModelState(
            sessionId,
            body,
            target.activeProvider || body.provider || null,
          );
          sendJson(res, 200, result);
          return;
        }
        if (action === "prompt") {
          const body = await readJsonBody(req, PROMPT_BODY_LIMIT);
          const pendingSwitch = body.pendingSwitch && typeof body.pendingSwitch === "object" ? body.pendingSwitch : null;
          if (pendingSwitch) {
            const curProv = target.activeProvider || registry.resolveProviderId(sessionId, body.provider || null);
            const targetProv = pendingSwitch.targetProvider === "opencode" ? "opencode" : "agy";
            const targetBridge = registry.getProvider(targetProv);
            if (!targetBridge || (typeof targetBridge.isEnabled === "function" && !targetBridge.isEnabled())) {
              const err = new Error(
                `${targetProv === "opencode" ? "OpenCode" : "Antigravity"} ACP is not available on this host`,
              );
              err.statusCode = 503;
              throw err;
            }
            const curLoaded = registry.getLoadedSession(sessionId, curProv);
            if (curLoaded?.busy) {
              const err = new Error("Wait for the active turn to finish before switching backends");
              err.statusCode = 409;
              throw err;
            }

            const existingThread = target.thread;
            const rootProj = resolveSessionProject({
              sessionId: target.threadId,
              cwd: pendingSwitch.cwd || existingThread?.cwd || "",
              provider: existingThread ? existingThread.segments[0]?.provider || "agy" : curProv,
            });
            const switchCwd =
              (typeof pendingSwitch.cwd === "string" && pendingSwitch.cwd.trim() ? expandHome(pendingSwitch.cwd) : "") ||
              existingThread?.cwd ||
              rootProj.cwd ||
              currentConfig.defaultCwd;
            const extraDirs = existingThread?.additionalDirectories?.length
              ? existingThread.additionalDirectories
              : rootProj.projectWorkspacePaths?.slice(1) || [];

            const curModelState =
              curProv === "agy"
                ? curLoaded?.modelState ||
                  acp.chatModelStore?.resolve?.(sessionId, null, { defaultCfg: currentConfig }) ||
                  null
                : null;
            const fromModelLabel = resolveSessionModelDisplay({
              loaded: curLoaded,
              provider: curProv,
              modelState: curModelState,
            });
            const curModelOpt = curLoaded?.transcript?.configOptions?.find((o) => o.category === "model" || o.id === "model");
            const curModelId = curModelOpt?.currentValue || curModelState?.model || null;

            if (curProv === "opencode" && Array.isArray(curLoaded?.transcript?.messages)) {
              threadStore.saveSegmentSnapshot(sessionId, curLoaded.transcript.messages);
            }

            // Capture outgoing session boundary BEFORE switching so reusing this session later slices cleanly
            const { messages: outgoingMsgs, page: outgoingPage } = await collectSegmentMessages(
              { sessionId, provider: curProv, cwd: switchCwd },
              { limit: MAX_PAGE_LIMIT, loadIfMissing: false },
            );
            const outgoingBoundary = computeSessionBoundary(outgoingMsgs, outgoingPage);

            let handoffMarkdown =
              typeof pendingSwitch.handoffMarkdown === "string" ? pendingSwitch.handoffMarkdown.trim() : "";
            const mode = typeof pendingSwitch.mode === "string" && pendingSwitch.mode.trim() ? pendingSwitch.mode.trim() : "balanced";
            const targetModel = typeof pendingSwitch.model === "string" ? pendingSwitch.model.trim() : "";
            const targetEffort = typeof pendingSwitch.effort === "string" ? pendingSwitch.effort.trim() : "";
            const targetMode = typeof pendingSwitch.userMode === "string" ? pendingSwitch.userMode.trim() : "";
            const targetModelState = pendingSwitch.modelState && typeof pendingSwitch.modelState === "object" ? pendingSwitch.modelState : undefined;
            const toModelLabel =
              typeof pendingSwitch.toModelLabel === "string" && pendingSwitch.toModelLabel.trim()
                ? pendingSwitch.toModelLabel.trim()
                : targetModel || targetModelState?.model || (targetProv === "opencode" ? "OpenCode" : "Antigravity");

            const priorTargetSeg = existingThread
              ? threadStore.getLatestSegmentForProvider(existingThread.threadId, targetProv)
              : null;

            const {
              session: targetSession,
              reusedSession,
              startMessageIndex: newStartMessageIndex,
              startTurnIndex: newStartTurnIndex,
            } = await resumeOrCreateTargetSession({
              priorTargetSeg,
              targetProv,
              switchCwd,
              projectId: rootProj?.projectId || null,
              extraDirs,
              targetModel,
              targetEffort,
              targetMode,
              targetModelState,
            });
            if (targetProv === "opencode" && targetModel) {
              recordOpenCodeModelSelection(targetModel);
            }

            // If preview generated a delta brief expecting reuse, but resume fell back to a fresh session, regenerate full brief
            const fallbackRequiredFullBrief = Boolean(priorTargetSeg) && !reusedSession;
            if (!handoffMarkdown || fallbackRequiredFullBrief) {
              const collected = [];
              if (existingThread) {
                const sourceSegments =
                  reusedSession && priorTargetSeg
                    ? existingThread.segments.slice(priorTargetSeg.segmentIndex + 1)
                    : existingThread.segments;
                const rawCache = new Map();
                for (const seg of sourceSegments) {
                  const { messages: segMsgs } = await fetchSlicedSegment(seg, {
                    limit: MAX_PAGE_LIMIT,
                    loadIfMissing: true,
                    rawCache,
                  });
                  collected.push(...segMsgs);
                }
              } else {
                collected.push(...outgoingMsgs);
              }
              const latestAgySeg = existingThread
                ? threadStore.getLatestSegmentForProvider(existingThread.threadId, "agy")
                : curProv === "agy"
                  ? { sessionId }
                  : null;
              const artifacts = latestAgySeg
                ? discoverSessionArtifacts(latestAgySeg.sessionId, { geminiRoot: opts.geminiRoot })
                : [];
              const artNames = Array.isArray(pendingSwitch.artifactNames)
                ? pendingSwitch.artifactNames
                : reusedSession && targetProv === "agy"
                  ? []
                  : artifacts.filter((a) => a.defaultSelected).map((a) => a.name);
              const artContents = latestAgySeg
                ? readSessionArtifactsContent(latestAgySeg.sessionId, artNames, { geminiRoot: opts.geminiRoot })
                : [];
              const gitSummary = switchCwd ? await getGitSummary(switchCwd) : null;
              const built = buildHandoffBrief({
                fromProvider: curProv,
                toProvider: targetProv,
                fromModelLabel,
                toModelLabel,
                cwd: switchCwd,
                additionalDirectories: extraDirs,
                gitSummary,
                messages: collected,
                artifacts: artContents,
                mode,
                isDelta: reusedSession,
              });
              handoffMarkdown = built.markdown;
            }

            const estTokens = estimateHandoffTokens(handoffMarkdown);
            const costEstimate = estimateHandoffCost({
              targetProvider: targetProv,
              targetModel: targetModel || targetModelState?.model || "",
              estTokens,
            });

            const targetLoaded = registry.getLoadedSession(targetSession.sessionId, targetProv);
            const resolvedToModelLabel = resolveSessionModelDisplay({
              loaded: targetLoaded,
              provider: targetProv,
              modelState: targetSession.modelState,
            }) || toModelLabel;

            const updatedThread = threadStore.appendSegment({
              rootSessionId: existingThread ? existingThread.threadId : sessionId,
              rootProvider: curProv,
              rootModelId: curModelId,
              rootModelLabel: fromModelLabel,
              cwd: switchCwd,
              additionalDirectories: extraDirs,
              newSessionId: targetSession.sessionId,
              newProvider: targetProv,
              newModelId: targetModel || targetSession.modelState?.model || null,
              newModelLabel: resolvedToModelLabel,
              prevEndMessageIndex: outgoingBoundary.messageCount,
              prevEndTurnIndex: outgoingBoundary.turnCount,
              newStartMessageIndex,
              newStartTurnIndex,
              reusedSession,
              handoffMarkdown,
              handoff: {
                mode,
                fromProvider: curProv,
                fromModelLabel,
                toProvider: targetProv,
                toModelLabel: resolvedToModelLabel,
                estTokens,
                estCostUsd: costEstimate.estCostUsd,
                actualCostUsd: null,
                costKind: costEstimate.costKind,
                costRecorded: false,
              },
            });

            const newSegIdx = updatedThread.segments.length - 1;
            const newSeg = updatedThread.segments[newSegIdx];
            const banner = threadStore.buildSwitchBannerMessage(newSeg, newSegIdx);
            const publicThread = threadStore.serializePublicThread(updatedThread);

            for (const client of acpClients) {
              if (client.ws.closed || client.notificationsOnly) continue;
              if (client.threadId === updatedThread.threadId || client.sessionId === sessionId) {
                updateClientSubscription(client, updatedThread.threadId, switchCwd, targetProv);
              }
              client.ws.sendJson({
                type: "thread_switched",
                sessionId: updatedThread.threadId,
                activeSessionId: targetSession.sessionId,
                provider: targetProv,
                reusedSession,
                banner,
                thread: publicThread,
                configOptions: targetSession.configOptions || [],
                availableCommands: targetSession.availableCommands || [],
                modelState: targetSession.modelState || null,
              });
            }

            const envelope = wrapHandoffEnvelope(handoffMarkdown, {
              fromProvider: curProv,
              toProvider: targetProv,
            });
            const promptRes = await registry.sendPrompt(
              targetSession.sessionId,
              {
                text: body.text || "",
                attachments: Array.isArray(body.attachments) ? body.attachments : [],
                queueIfBusy: false,
                handoffEnvelope: envelope,
              },
              targetProv,
            );
            const outPromptRes =
              newSegIdx > 0 && promptRes?.userMessage && typeof promptRes.userMessage === "object"
                ? {
                    ...promptRes,
                    userMessage: {
                      ...promptRes.userMessage,
                      id: String(promptRes.userMessage.id || "").startsWith(`seg${newSegIdx}:`)
                        ? promptRes.userMessage.id
                        : `seg${newSegIdx}:${promptRes.userMessage.id || "tail"}`,
                      segmentIndex: newSegIdx,
                    },
                  }
                : promptRes;
            sendJson(res, 202, {
              ...outPromptRes,
              switched: true,
              reusedSession,
              sessionId: updatedThread.threadId,
              activeSessionId: targetSession.sessionId,
              provider: targetProv,
              banner,
              configOptions: targetSession.configOptions || [],
              availableCommands: targetSession.availableCommands || [],
              modelState: targetSession.modelState || null,
              thread: publicThread,
            });
            return;
          }

          const forkRec = threadStore.getFork(sessionId);
          let forkEnvelope = null;
          if (forkRec && forkRec.forkMode === "context_seeded" && !forkRec.seedConsumed) {
            const brief = threadStore.readForkBrief(sessionId);
            if (brief) {
              forkEnvelope = wrapHandoffEnvelope(brief, {
                fromProvider: forkRec.parentProvider || "agy",
                toProvider: forkRec.provider || "agy",
              });
            }
          }
          const runPermPolicy = normalizePermissionPolicy(body.permissionPolicy);
          const result = await registry.sendPrompt(
            sessionId,
            {
              text: body.text || "",
              attachments: Array.isArray(body.attachments) ? body.attachments : [],
              queueIfBusy: Boolean(body.queueIfBusy),
              ...(forkEnvelope ? { handoffEnvelope: forkEnvelope } : {}),
              ...(runPermPolicy ? { permissionPolicy: runPermPolicy } : {}),
            },
            target.activeProvider || body.provider || null,
          );
          if (forkEnvelope) {
            threadStore.consumeForkSeed(sessionId);
          }
          sendJson(res, 202, result);
          return;
        }
        if (action === "fork") {
          const body = await readJsonBody(req);
          const existingThread = target.thread;
          const activeSeg = existingThread ? threadStore.getActiveSegment(existingThread.threadId) : null;
          const sourceProv =
            activeSeg?.provider ||
            body.provider ||
            registry.resolveProviderId(sessionId, null);
          const loadedSrc = registry.getLoadedSession(sessionId, sourceProv);
          if (loadedSrc?.busy) {
            sendJson(res, 409, { error: "Wait for the current turn to finish before forking" });
            return;
          }

          const rawCwd = typeof body.cwd === "string" && body.cwd.trim() ? expandHome(body.cwd) : "";
          const proj = resolveSessionProject({
            sessionId: target.threadId,
            cwd: rawCwd || existingThread?.cwd || loadedSrc?.cwd || "",
            provider: existingThread ? existingThread.segments[0]?.provider || "agy" : sourceProv,
          });
          const isFolderlessParent =
            !rawCwd &&
            !proj.cwd &&
            (proj.projectKey === "__unassigned__" ||
              (Boolean(proj.projectId) && !proj.projectCwd && !(proj.projectWorkspacePaths?.length)));
          const forkCwd = isFolderlessParent
            ? ""
            : rawCwd || proj.cwd || existingThread?.cwd || loadedSrc?.cwd || "";
          const srcMeta = chatMetaStore.get(target.threadId);
          const rawSrcTitle =
            srcMeta.customTitle ||
            loadedSrc?.title ||
            loadedSrc?.transcript?.title ||
            (typeof body.sourceTitle === "string" ? body.sourceTitle.trim() : "");
          const sourceTitle = rawSrcTitle || "Conversation";
          const forkTitle =
            typeof body.title === "string" && body.title.trim()
              ? body.title.trim().slice(0, 160)
              : formatForkTitle(sourceTitle);
          const extraDirs = Array.isArray(existingThread?.additionalDirectories)
            ? existingThread.additionalDirectories
            : Array.isArray(loadedSrc?.additionalDirectories)
              ? loadedSrc.additionalDirectories
              : [];
          const spawnForkCwd = isFolderlessParent ? getLocalHomeDir() : forkCwd || undefined;
          const forkSqlProj = proj.projectId
            ? resolveSqlProjectForNode(proj.projectId, "local", { refreshLocal: false })
            : null;
          const forkMetaPatch = {
            title: forkTitle,
            ...(forkSqlProj ? { projectId: forkSqlProj.id, nodeId: "local" } : {}),
          };

          if (!existingThread && registry.canProviderFork(sourceProv)) {
            const forked = await registry.forkSession({
              sessionId,
              cwd: spawnForkCwd,
              projectId: forkSqlProj?.id || proj?.projectId || null,
              provider: sourceProv,
            });
            chatMetaStore.update(forked.sessionId, forkMetaPatch);
            if (!chatMetaStore.stateStore && stateStore && forkSqlProj) {
              stateStore.updateChatOverride(forked.sessionId, {
                projectId: forkSqlProj.id,
                nodeId: "local",
              });
            }
            registry.setSessionLocalTitle(forked.sessionId, forkTitle, sourceProv);
            const effSrcTitle = rawSrcTitle || forked.title || "Conversation";
            const savedForkCwd = isFolderlessParent ? "" : forkCwd || forked.cwd || "";
            threadStore.saveFork({
              sessionId: forked.sessionId,
              provider: sourceProv,
              parentSessionId: target.threadId,
              parentTitle: effSrcTitle,
              parentProvider: sourceProv,
              cwd: savedForkCwd,
              projectId: proj.projectId,
              projectName: proj.projectName,
              projectKey: proj.projectKey,
              projectCwd: proj.projectCwd,
              projectWorkspacePaths: proj.projectWorkspacePaths,
              forkMode: "native",
            });
            sendJson(
              res,
              201,
              applyChatMetaToSession(
                prependForkHistoryIfAny(forked.sessionId, {
                  ...forked,
                  cwd: savedForkCwd,
                  title: forkTitle,
                  provider: sourceProv,
                  forkMode: "native",
                }),
              ),
            );
            return;
          }

          let sourceMessages = [];
          if (existingThread) {
            const rawCache = new Map();
            for (let i = 0; i < existingThread.segments.length; i++) {
              const seg = existingThread.segments[i];
              if (i > 0) {
                const banner = threadStore.buildSwitchBannerMessage(seg, i);
                if (banner) sourceMessages.push(banner);
              }
              const { messages: segMsgs } = await fetchSlicedSegment(seg, {
                limit: MAX_PAGE_LIMIT,
                loadIfMissing: true,
                rawCache,
              });
              sourceMessages.push(...segMsgs);
            }
          } else {
            const collected = await collectSegmentMessages(
              { sessionId, provider: sourceProv, cwd: forkCwd },
              { limit: MAX_PAGE_LIMIT, loadIfMissing: true },
            );
            sourceMessages = collected.messages || [];
          }

          if (!sourceMessages.length) {
            sendJson(res, 400, { error: "Cannot fork an empty conversation" });
            return;
          }

          let sourceModelState = null;
          let sourceOpenCodeModel;
          let sourceOpenCodeEffort;
          let sourceOpenCodeMode;
          if (sourceProv === "agy") {
            sourceModelState =
              loadedSrc?.modelState ||
              acp.chatModelStore?.resolve?.(sessionId, null, { defaultCfg: currentConfig }) ||
              null;
          } else {
            const ocOpts = loadedSrc?.transcript?.configOptions || loadedSrc?.configOptions || [];
            const findOpt = (cat, alt) =>
              ocOpts.find((o) => o.category === cat || o.id === cat || (alt && o.id === alt))?.currentValue;
            sourceOpenCodeModel = findOpt("model") || undefined;
            sourceOpenCodeEffort = findOpt("thought_level", "effort") || undefined;
            sourceOpenCodeMode = findOpt("mode") || undefined;
          }

          const latestAgySeg = existingThread
            ? threadStore.getLatestSegmentForProvider(existingThread.threadId, "agy")
            : sourceProv === "agy"
              ? { sessionId }
              : null;
          const artifacts = latestAgySeg
            ? discoverSessionArtifacts(latestAgySeg.sessionId, { geminiRoot: opts.geminiRoot })
            : [];
          const defaultArtNames = artifacts.filter((a) => a.defaultSelected).map((a) => a.name);
          const artContents = latestAgySeg
            ? readSessionArtifactsContent(latestAgySeg.sessionId, defaultArtNames, { geminiRoot: opts.geminiRoot })
            : [];
          const gitSummary = forkCwd ? await getGitSummary(forkCwd) : null;
          const fromModelLabel = resolveSessionModelDisplay({
            loaded: loadedSrc,
            provider: sourceProv,
            modelState: sourceModelState,
          });
          const mode = typeof body.mode === "string" && body.mode.trim() ? body.mode.trim() : "balanced";
          const built = buildHandoffBrief({
            fromProvider: sourceProv,
            toProvider: sourceProv,
            fromModelLabel,
            toModelLabel: fromModelLabel,
            cwd: forkCwd,
            additionalDirectories: extraDirs,
            gitSummary,
            messages: sourceMessages,
            artifacts: artContents,
            mode,
            isFork: true,
            sourceTitle,
          });

          const created = await registry.createSession({
            provider: sourceProv,
            cwd: spawnForkCwd,
            projectId: forkSqlProj?.id || proj?.projectId || null,
            additionalDirectories: extraDirs,
            modelState: sourceModelState,
            model: sourceOpenCodeModel,
            effort: sourceOpenCodeEffort,
            mode: sourceOpenCodeMode,
          });
          chatMetaStore.update(created.sessionId, forkMetaPatch);
          if (!chatMetaStore.stateStore && stateStore && forkSqlProj) {
            stateStore.updateChatOverride(created.sessionId, {
              projectId: forkSqlProj.id,
              nodeId: "local",
            });
          }
          registry.setSessionLocalTitle(created.sessionId, forkTitle, sourceProv);
          threadStore.saveFork({
            sessionId: created.sessionId,
            provider: sourceProv,
            parentSessionId: target.threadId,
            parentTitle: sourceTitle,
            parentProvider: sourceProv,
            cwd: forkCwd,
            projectId: proj.projectId,
            projectName: proj.projectName,
            projectKey: proj.projectKey,
            projectCwd: proj.projectCwd,
            projectWorkspacePaths: proj.projectWorkspacePaths,
            mode,
            forkMode: "context_seeded",
            briefMarkdown: built.markdown,
            snapshotMessages: sourceMessages,
            estTokens: built.stats.estTokens,
          });
          const combinedPage = prependForkHistoryIfAny(created.sessionId, {
            ...created,
            cwd: isFolderlessParent ? "" : forkCwd || created.cwd,
            title: forkTitle,
            provider: sourceProv,
            forkMode: "context_seeded",
          });
          sendJson(res, 201, applyChatMetaToSession(combinedPage));
          return;
        }
        if (action === "cancel") {
          const result = await registry.cancelTurn(sessionId, target.activeProvider || null);
          sendJson(res, 200, result);
          return;
        }
        if (action === "close") {
          const body = await readJsonBody(req).catch(() => ({}));
          const result = await registry.closeSession(sessionId, target.activeProvider || null, {
            cancelIfBusy: Boolean(body?.cancelIfBusy),
          });
          sendJson(res, 200, result);
          return;
        }
      }

      const queueItemSendMatch = /^\/api\/sessions\/([^/]+)\/queue\/([^/]+)\/send$/.exec(pathname);
      if (queueItemSendMatch && method === "POST") {
        const reqSessionId = decodeURIComponent(queueItemSendMatch[1]);
        const itemId = decodeURIComponent(queueItemSendMatch[2]);
        const targetNodeId = resolveTargetNodeId(req, urlObj, { sessionId: reqSessionId });
        if (targetNodeId) {
          const forwarded = await nodeRegistry.forwardJsonRequest(targetNodeId, {
            method: "POST",
            path: stripNodeIdFromQuery(urlObj),
          });
          sendJson(res, forwarded.status, forwarded.data);
          return;
        }
        const target = threadStore.resolveTarget(reqSessionId, null);
        const result = await registry.sendQueuedMessageNow(target.activeSessionId, itemId, target.activeProvider);
        sendJson(res, 202, result);
        return;
      }

      const queueItemMatch = /^\/api\/sessions\/([^/]+)\/queue\/([^/]+)$/.exec(pathname);
      if (queueItemMatch && method === "DELETE") {
        const reqSessionId = decodeURIComponent(queueItemMatch[1]);
        const itemId = decodeURIComponent(queueItemMatch[2]);
        const targetNodeId = resolveTargetNodeId(req, urlObj, { sessionId: reqSessionId });
        if (targetNodeId) {
          const forwarded = await nodeRegistry.forwardJsonRequest(targetNodeId, {
            method: "DELETE",
            path: stripNodeIdFromQuery(urlObj),
          });
          sendJson(res, forwarded.status, forwarded.data);
          return;
        }
        const target = threadStore.resolveTarget(reqSessionId, null);
        const result = registry.removeQueuedMessage(target.activeSessionId, itemId, target.activeProvider);
        sendJson(res, 200, result);
        return;
      }

      const queueMatch = /^\/api\/sessions\/([^/]+)\/queue$/.exec(pathname);
      if (queueMatch && method === "DELETE") {
        const reqSessionId = decodeURIComponent(queueMatch[1]);
        const targetNodeId = resolveTargetNodeId(req, urlObj, { sessionId: reqSessionId });
        if (targetNodeId) {
          const forwarded = await nodeRegistry.forwardJsonRequest(targetNodeId, {
            method: "DELETE",
            path: stripNodeIdFromQuery(urlObj),
          });
          sendJson(res, forwarded.status, forwarded.data);
          return;
        }
        const target = threadStore.resolveTarget(reqSessionId, null);
        const result = registry.clearQueuedMessages(target.activeSessionId, target.activeProvider);
        sendJson(res, 200, result);
        return;
      }

      async function dispatchInteractionResolution(kind, rawReqId, body, { explicitNodeId = null } = {}) {
        const isPerm = kind === "permission";
        const scoped = !spokeMode && nodeRegistry ? parseNodeScopedId(rawReqId) : null;
        const targetNodeId =
          scoped?.nodeId || resolveTargetNodeId(req, urlObj, { explicitNodeId });
        if (targetNodeId) {
          const innerReqId = scoped ? scoped.innerId : rawReqId;
          const forwardBody = { ...body };
          delete forwardBody.nodeId;
          return nodeRegistry.forwardJsonRequest(targetNodeId, {
            method: "POST",
            path: `/api/${isPerm ? "permissions" : "questions"}/${encodeURIComponent(innerReqId)}`,
            body: forwardBody,
          });
        }
        const data = isPerm
          ? registry.resolvePermission(rawReqId, {
              optionId: body.optionId,
              cancelled: Boolean(body.cancelled),
            })
          : registry.resolveQuestion(rawReqId, {
              action: body.action,
              content: body.content,
              answers: body.answers,
              cancelled: Boolean(body.cancelled),
            });
        return { status: 200, data };
      }

      if (pathname === "/api/run" || pathname === "/api/runs" || pathname.startsWith("/api/runs/")) {
        if (spokeMode || !runManager) {
          sendJson(res, 404, { error: "Not Found" });
          return;
        }
        if (method === "POST" && pathname === "/api/run") {
          const body = await readJsonBody(req, PROMPT_BODY_LIMIT);
          const spec = normalizeRunRequest(body, { acceptHeader: req.headers.accept });
          const run = await runManager.startRun(spec, { authRes });
          if (res.writableEnded || res.destroyed) {
            if (!run.settled) {
              runManager.cancelRun(run.runId, { reason: "Client disconnected" }).catch(() => {});
            }
            return;
          }
          if (spec.async) {
            sendJson(res, 202, runManager.serializeRun(run));
            return;
          }
          if (spec.stream) {
            runManager.attachSseStream(run, res);
            return;
          }
          const onClose = () => {
            if (!res.writableEnded && !run.settled) {
              runManager.cancelRun(run.runId, { reason: "Client disconnected" }).catch(() => {});
            }
          };
          res.on("close", onClose);
          try {
            const result = await run.promise;
            if (res.writableEnded || res.destroyed) return;
            const statusCode =
              result.status === "completed"
                ? 200
                : result.status === "timeout"
                  ? 504
                  : result.status === "cancelled"
                    ? 409
                    : 502;
            sendJson(res, statusCode, result, {}, req);
          } finally {
            res.off?.("close", onClose);
          }
          return;
        }
        if (method === "GET" && pathname === "/api/runs") {
          sendJson(res, 200, { runs: runManager.listRuns(authRes) }, {}, req);
          return;
        }
        const runActionMatch = /^\/api\/runs\/([^/]+)\/(cancel|(?:permissions|questions)\/([^/]+))$/.exec(pathname);
        if (runActionMatch && method === "POST") {
          const runId = decodeURIComponent(runActionMatch[1]);
          const run = runManager.getRun(runId);
          if (!run || !runManager.canAccessRun(authRes, run)) {
            sendJson(res, 404, { error: `Run not found: ${runId}` });
            return;
          }
          if (runActionMatch[2] === "cancel") {
            const result = await runManager.cancelRun(runId);
            sendJson(res, 200, result, {}, req);
            return;
          }
          const kind = runActionMatch[2].startsWith("permissions/") ? "permission" : "question";
          const rawReqId = decodeURIComponent(runActionMatch[3]);
          if (!runManager.hasInteraction(run, rawReqId)) {
            sendJson(res, 404, { error: "Interaction request not found for this run" });
            return;
          }
          const body = await readJsonBody(req);
          const resolved = await dispatchInteractionResolution(kind, rawReqId, body, {
            explicitNodeId: body.nodeId || (run.nodeId !== "local" ? run.nodeId : null),
          });
          sendJson(res, resolved.status, resolved.data);
          return;
        }
        const runMatch = /^\/api\/runs\/([^/]+)$/.exec(pathname);
        if (runMatch && method === "GET") {
          const runId = decodeURIComponent(runMatch[1]);
          const run = runManager.getRun(runId);
          if (!run || !runManager.canAccessRun(authRes, run)) {
            sendJson(res, 404, { error: `Run not found: ${runId}` });
            return;
          }
          sendJson(res, 200, runManager.serializeRun(run), {}, req);
          return;
        }
      }

      const permMatch = /^\/api\/permissions\/([^/]+)$/.exec(pathname);
      if (permMatch && method === "POST") {
        const rawReqId = decodeURIComponent(permMatch[1]);
        const body = await readJsonBody(req);
        const resolved = await dispatchInteractionResolution("permission", rawReqId, body, {
          explicitNodeId: body.nodeId,
        });
        sendJson(res, resolved.status, resolved.data);
        return;
      }

      const qMatch = /^\/api\/questions\/([^/]+)$/.exec(pathname);
      if (qMatch && method === "POST") {
        const rawReqId = decodeURIComponent(qMatch[1]);
        const body = await readJsonBody(req);
        const resolved = await dispatchInteractionResolution("question", rawReqId, body, {
          explicitNodeId: body.nodeId,
        });
        sendJson(res, resolved.status, resolved.data);
        return;
      }

      // Native Live Quota & Usage Analytics API
      const runUsageOp = (fn) => {
        try {
          return fn();
        } catch (err) {
          if (!err.statusCode) err.statusCode = 400;
          throw err;
        }
      };

      if (method === "GET" && pathname === "/api/quota") {
        const refreshIfStale = urlObj.searchParams.get("refresh") === "1";
        const usageCfg = extractUsageQuotaConfig(currentConfig);
        const raw = liveQuotaStore.getSnapshot(usageStore, usageCfg, { refreshIfStale });
        sendJson(res, 200, { ...normalizeQuotaPayload(raw), raw }, {}, req);
        return;
      }
      if (method === "POST" && pathname === "/api/quota/sync") {
        const usageCfg = extractUsageQuotaConfig(currentConfig);
        let raw;
        try {
          raw = await liveQuotaStore.refreshNow(usageStore, usageCfg);
        } catch (err) {
          if (!err.statusCode) err.statusCode = 503;
          throw err;
        }
        sendJson(
          res,
          200,
          {
            ...normalizeQuotaPayload(raw),
            error: raw.refresh_error || raw.last_error || null,
            raw,
          },
          {},
          req,
        );
        return;
      }

      if (method === "GET" && pathname === "/api/usage/overview") {
        const group = urlObj.searchParams.get("group") || "grouped";
        const device = urlObj.searchParams.get("device") || "all";
        const usageCfg = extractUsageQuotaConfig(currentConfig);
        const overview = runUsageOp(() => queryOverview(usageStore, { group, device, config: usageCfg }));
        sendJson(res, 200, overview, {}, req);
        return;
      }

      if (method === "GET" && pathname === "/api/usage") {
        const usageCfg = extractUsageQuotaConfig(currentConfig);
        const data = runUsageOp(() =>
          queryUsage(usageStore, {
            since: urlObj.searchParams.get("since") || "24h",
            until: urlObj.searchParams.get("until") || null,
            group: urlObj.searchParams.get("group") || "grouped",
            pool: urlObj.searchParams.get("pool") || "all",
            project: urlObj.searchParams.get("project") || "all",
            device: urlObj.searchParams.get("device") || "all",
            query: urlObj.searchParams.get("q") || "",
            sortBy: urlObj.searchParams.get("sort") || "cost",
            sortDir: urlObj.searchParams.get("dir") || "desc",
            config: usageCfg,
          }),
        );
        sendJson(res, 200, data, {}, req);
        return;
      }

      const usageChatMatch = /^\/api\/usage\/chats\/([^/]+)$/.exec(pathname);
      if (usageChatMatch && method === "GET") {
        let cid;
        try {
          cid = decodeURIComponent(usageChatMatch[1]);
        } catch {
          sendJson(res, 400, { error: "Invalid chat ID encoding" });
          return;
        }
        const usageCfg = extractUsageQuotaConfig(currentConfig);
        const group = urlObj.searchParams.get("group") || "grouped";
        if (group !== "grouped" && group !== "flat") {
          sendJson(res, 400, { error: "group must be 'grouped' or 'flat'" });
          return;
        }
        const detail = runUsageOp(() =>
          getChatDetail(usageStore, cid, {
            since: urlObj.searchParams.get("since") || "24h",
            until: urlObj.searchParams.get("until") || null,
            includeSubagents: group !== "flat",
            pool: urlObj.searchParams.get("pool") || "all",
            device: urlObj.searchParams.get("device") || "all",
            config: usageCfg,
          }),
        );
        if (!detail) {
          sendJson(res, 404, { error: `Chat not found: ${cid}` });
          return;
        }
        sendJson(res, 200, detail, {}, req);
        return;
      }

      if (method === "GET" && pathname === "/api/usage/export") {
        const fmt = (urlObj.searchParams.get("format") || "json").toLowerCase();
        if (fmt !== "csv" && fmt !== "json") {
          sendJson(res, 400, { error: "format must be 'json' or 'csv'" });
          return;
        }
        const since = urlObj.searchParams.get("since") || "24h";
        const usageCfg = extractUsageQuotaConfig(currentConfig);
        const data = runUsageOp(() =>
          queryUsage(usageStore, {
            since,
            until: urlObj.searchParams.get("until") || null,
            group: urlObj.searchParams.get("group") || "grouped",
            pool: urlObj.searchParams.get("pool") || "all",
            project: urlObj.searchParams.get("project") || "all",
            device: urlObj.searchParams.get("device") || "all",
            query: urlObj.searchParams.get("q") || "",
            sortBy: urlObj.searchParams.get("sort") || "cost",
            sortDir: urlObj.searchParams.get("dir") || "desc",
            config: usageCfg,
          }),
        );
        const safeTag = since.replace(/[^A-Za-z0-9._-]+/g, "_");
        if (fmt === "csv") {
          const rawBuf = Buffer.from(formatUsageCsv(data), "utf8");
          res.writeHead(200, {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Length": rawBuf.length,
            "Cache-Control": "no-store",
            "Content-Disposition": `attachment; filename="agyremote-usage-${safeTag}.csv"`,
          });
          res.end(rawBuf);
          return;
        }
        const rawBuf = Buffer.from(JSON.stringify(data, null, 2), "utf8");
        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Length": rawBuf.length,
          "Cache-Control": "no-store",
          "Content-Disposition": `attachment; filename="agyremote-usage-${safeTag}.json"`,
        });
        res.end(rawBuf);
        return;
      }

      if (method === "POST" && pathname === "/api/usage/snapshot") {
        if (spokeMode || !stateStore) {
          sendJson(res, 404, { error: "Not Found" });
          return;
        }
        runUsageOp(() => usageStore.refresh({ force: true }));
        sendJson(res, 200, { ok: true, ledger: stateStore.getLedgerStats() });
        return;
      }

      if (method === "DELETE" && pathname === "/api/usage/ledger") {
        if (spokeMode || !stateStore) {
          sendJson(res, 404, { error: "Not Found" });
          return;
        }
        const body = await readJsonBody(req).catch(() => ({}));
        const confirmed = body?.confirm === true || urlObj.searchParams.get("confirm") === "1";
        if (!confirmed) {
          sendJson(res, 400, {
            error: "Explicit confirmation (confirm: true) is required to purge deleted usage history",
          });
          return;
        }
        const cid =
          (typeof body?.cid === "string" && body.cid.trim()) ||
          urlObj.searchParams.get("cid") ||
          null;
        const projectId =
          (typeof body?.projectId === "string" && body.projectId.trim()) ||
          urlObj.searchParams.get("projectId") ||
          null;
        const targetNodeId =
          (typeof body?.nodeId === "string" && body.nodeId.trim()) ||
          urlObj.searchParams.get("nodeId") ||
          null;

        const hubPurge = stateStore.purgeDeletedUsage({ cid, projectId });
        let nodePurged = 0;
        if (nodeRegistry && targetNodeId !== "local") {
          const targetNodes =
            targetNodeId && targetNodeId !== "all"
              ? [targetNodeId]
              : nodeRegistry.listNodes().map((n) => n.id);
          for (const nid of targetNodes) {
            const nRes = nodeRegistry.purgeNodeDeletedUsage(nid, { cid, projectId });
            nodePurged += Number(nRes?.purgedTranscripts || 0);
          }
        }
        broadcastProjectsUpdated();
        sendJson(res, 200, {
          ok: true,
          ...hubPurge,
          nodePurged,
          ledger: stateStore.getLedgerStats(),
        });
        return;
      }

      if (pathname === "/api/usage/config") {
        if (method === "GET") {
          sendJson(res, 200, extractUsageQuotaConfig(currentConfig));
          return;
        }
        if (method === "PUT" || method === "POST") {
          const body = await readJsonBody(req);
          currentConfig = saveConfig(body, { ...configOpts, strictUsage: true });
          sendJson(res, 200, extractUsageQuotaConfig(currentConfig));
          return;
        }
      }

      if (method === "GET" && pathname === "/api/workspaces") {
        let sessions = [];
        try {
          sessions = await listCollapsedSessions();
        } catch {
          sessions = [];
        }
        let workspaces = listWorkspaces(currentConfig, sessions, workspaceListOpts());
        let extraNodeDefaults = null;
        if (isMultiNodeRequest(req, urlObj)) {
          const remote = nodeRegistry.listRemoteInventory({ chatMetaStore });
          workspaces = [...workspaces, ...remote.workspaces];
          extraNodeDefaults = {
            local: {
              label: nodeRegistry.getLocalLabel(),
              online: true,
              platform: process.platform,
              defaultParentDir: defaultParentDirLabel(),
              pathSep: path.sep,
            },
            ...remote.nodeDefaults,
          };
        }
        sendJson(
          res,
          200,
          {
            workspaces,
            defaultParentDir: defaultParentDirLabel(),
            ...(extraNodeDefaults ? { nodeDefaults: extraNodeDefaults } : {}),
          },
          {},
          req,
        );
        return;
      }

      if (method === "POST" && pathname === "/api/workspaces") {
        const body = await readJsonBody(req);
        const targetNodeId = resolveTargetNodeId(req, urlObj, { explicitNodeId: body.nodeId });
        if (targetNodeId) {
          const forwarded = await nodeRegistry.forwardJsonRequest(targetNodeId, {
            method: "POST",
            path: "/api/workspaces",
            body: {
              parentDir: body.parentDir,
              name: body.name,
              initGit: Boolean(body.initGit),
            },
          });
          if (forwarded.status >= 400) {
            sendJson(res, forwarded.status, forwarded.data);
            return;
          }
          const node = nodeRegistry.getNode(targetNodeId);
          const createdWs = forwarded.data?.workspace
            ? {
                ...forwarded.data.workspace,
                nodeId: targetNodeId,
                nodeLabel: node?.label || targetNodeId,
                nodeOnline: true,
              }
            : null;
          if (stateStore && (createdWs?.path || createdWs?.cwd)) {
            const fp = createdWs.path || createdWs.cwd;
            stateStore.registerProject({
              nodeId: targetNodeId,
              nodeLabel: node?.label || targetNodeId,
              name:
                (typeof body.name === "string" && body.name.trim()) ||
                createdWs.name ||
                path.basename(fp),
              workspacePaths: [fp],
              source: "manual",
              allowExisting: true,
            });
            broadcastProjectsUpdated();
          }
          let localSessions = [];
          try {
            localSessions = await listCollapsedSessions();
          } catch {
            localSessions = [];
          }
          const localWorkspaces = listWorkspaces(currentConfig, localSessions, workspaceListOpts());
          const remote = nodeRegistry.listRemoteInventory({ chatMetaStore });
          const mergedWorkspaces = [...localWorkspaces, ...remote.workspaces];
          if (
            createdWs?.cwd &&
            !mergedWorkspaces.some((w) => (w.nodeId || "local") === targetNodeId && w.cwd === createdWs.cwd)
          ) {
            mergedWorkspaces.unshift({
              cwd: createdWs.cwd,
              name: createdWs.name || path.basename(createdWs.path || createdWs.cwd),
              path: createdWs.path || createdWs.cwd,
              sessionCount: 0,
              lastUsed: new Date().toISOString(),
              nodeId: targetNodeId,
              nodeLabel: node?.label || targetNodeId,
              nodeOnline: true,
            });
          }
          sendJson(res, forwarded.status, {
            ok: true,
            workspace: createdWs,
            workspaces: mergedWorkspaces,
          });
          return;
        }
        const created = await createWorkspaceFolder(
          {
            parentDir: body.parentDir,
            name: body.name,
            initGit: Boolean(body.initGit),
          },
          { homeDir: opts.homeDir },
        );
        createdWorkspaces.add(created.path);
        if (stateStore) {
          stateStore.registerProject({
            nodeId: "local",
            nodeLabel: nodeRegistry?.getLocalLabel?.() || opts.localLabel || os.hostname(),
            name: (typeof body.name === "string" && body.name.trim()) || path.basename(created.path),
            workspacePaths: [created.path],
            source: "manual",
            allowExisting: true,
          });
          broadcastProjectsUpdated();
        }
        let sessions = [];
        try {
          sessions = await listCollapsedSessions();
        } catch {
          sessions = [];
        }
        const workspaces = listWorkspaces(currentConfig, sessions, workspaceListOpts());
        sendJson(res, 201, { ok: true, workspace: created, workspaces });
        return;
      }

      // Hub-verified remote cleanup helper shared by /api/storage/cleanup and DELETE /api/projects/:id
      async function runRemoteVerifiedCleanup(targetNodeId, cleanupBody = {}) {
        const cleanBody = { ...(cleanupBody && typeof cleanupBody === "object" ? cleanupBody : {}) };
        delete cleanBody.nodeId;
        const previewRes = await nodeRegistry.forwardJsonRequest(targetNodeId, {
          method: "POST",
          path: "/api/storage/cleanup",
          body: { ...cleanBody, dryRun: true },
        });
        if (previewRes.status >= 400) {
          return { status: previewRes.status, data: previewRes.data };
        }
        const previewData = previewRes.data || {};
        const manifest = nodeRegistry.getUsageManifest(targetNodeId) || {};
        const skippedUncommitted = [];
        const hubVerifiedConversationIds = [];

        for (const cand of previewData.agyCandidates || []) {
          if (cand.hasDiskTranscript && !Object.hasOwn(manifest, cand.sessionId)) {
            skippedUncommitted.push({ sessionId: cand.sessionId, reason: "uncommitted_transcript" });
          } else {
            hubVerifiedConversationIds.push(cand.sessionId);
          }
        }
        for (const oc of previewData.opencodeCandidates || []) {
          hubVerifiedConversationIds.push(oc.sessionId);
        }

        const hasScratchWork = (previewData.scratchCandidates || []).length > 0;
        const hasConvWork = hubVerifiedConversationIds.length > 0;
        if (!hasScratchWork && !hasConvWork) {
          return {
            status: 200,
            data: {
              dryRun: false,
              removedScratch: [],
              freedScratchBytes: 0,
              deletedAgy: [],
              deletedOpencode: [],
              skippedBusy: previewData.skippedBusy || [],
              skippedProtected: previewData.skippedProtected || [],
              skippedUncommitted,
              errors: [],
              totalFreedBytes: 0,
            },
          };
        }

        const execRes = await nodeRegistry.forwardJsonRequest(targetNodeId, {
          method: "POST",
          path: "/api/storage/cleanup",
          body: {
            ...cleanBody,
            dryRun: false,
            sessionIds: hasScratchWork
              ? cleanBody.sessionIds
              : hubVerifiedConversationIds,
            includeConversations: hasConvWork,
            hubLedgerVerified: true,
            hubVerifiedConversationIds,
          },
        });
        if (execRes.status < 400 && execRes.data && typeof execRes.data === "object") {
          execRes.data.skippedUncommitted = [
            ...(execRes.data.skippedUncommitted || []),
            ...skippedUncommitted,
          ];
        }
        return execRes;
      }

      // Explicit SQLite Project Registry & Browser routes
      if (method === "GET" && pathname === "/api/projects") {
        if (spokeMode || !stateStore) {
          sendJson(res, 404, { error: "Not Found" });
          return;
        }
        try {
          projectStore.refresh();
        } catch {
          // Ignore transient scan error
        }
        const filterNodeId = urlObj.searchParams.get("nodeId") || null;
        const includeHidden = urlObj.searchParams.get("includeHidden") === "1";
        const includeMerged = urlObj.searchParams.get("includeMerged") === "1";
        const projects = stateStore.listProjects({
          nodeId: filterNodeId,
          includeHidden,
          includeMerged,
        });
        sendJson(res, 200, {
          projects,
          defaultParentDir: defaultParentDirLabel(),
        }, {}, req);
        return;
      }

      if (method === "POST" && pathname === "/api/projects") {
        if (spokeMode || !stateStore) {
          sendJson(res, 404, { error: "Not Found" });
          return;
        }
        const body = await readJsonBody(req);
        const mode =
          body.mode === "create" ? "create" : body.mode === "folderless" ? "folderless" : "existing";
        const targetNodeId = resolveTargetNodeId(req, urlObj, { explicitNodeId: body.nodeId }) || "local";
        const nodeLabel =
          targetNodeId === "local"
            ? nodeRegistry?.getLocalLabel?.() || opts.localLabel || os.hostname()
            : nodeRegistry?.getNode?.(targetNodeId)?.label || targetNodeId;

        if (mode === "folderless") {
          const cleanName = typeof body.name === "string" ? body.name.trim() : "";
          if (!cleanName) {
            sendJson(res, 400, { error: "Project name is required" });
            return;
          }
          const reg = stateStore.registerProject({
            nodeId: targetNodeId,
            nodeLabel,
            name: cleanName,
            workspacePaths: [],
            source: "manual",
            allowExisting: true,
          });
          broadcastProjectsUpdated();
          sendJson(res, reg.created ? 201 : 200, {
            ok: true,
            project: reg.project,
            created: reg.created,
            restored: reg.restored,
            workspacePath: "",
          });
          return;
        }

        let folderPath = "";
        if (mode === "create") {
          if (targetNodeId !== "local") {
            const forwarded = await nodeRegistry.forwardJsonRequest(targetNodeId, {
              method: "POST",
              path: "/api/workspaces",
              body: {
                parentDir: body.parentDir,
                name: body.name,
                initGit: Boolean(body.initGit),
              },
            });
            if (forwarded.status >= 400) {
              sendJson(res, forwarded.status, forwarded.data);
              return;
            }
            folderPath = forwarded.data?.workspace?.path || forwarded.data?.workspace?.cwd || "";
          } else {
            const created = await createWorkspaceFolder(
              {
                parentDir: body.parentDir,
                name: body.name,
                initGit: Boolean(body.initGit),
              },
              { homeDir: opts.homeDir },
            );
            createdWorkspaces.add(created.path);
            folderPath = created.path;
          }
        } else {
          const rawPath = typeof body.path === "string" ? body.path.trim() : "";
          if (!rawPath) {
            sendJson(res, 400, { error: "Project folder path is required" });
            return;
          }
          if (targetNodeId !== "local") {
            const check = await nodeRegistry.forwardJsonRequest(targetNodeId, {
              method: "GET",
              path: `/api/fs/browse?path=${encodeURIComponent(rawPath)}`,
            });
            if (check.status >= 400) {
              sendJson(res, check.status, check.data);
              return;
            }
            folderPath = check.data?.path || rawPath;
          } else {
            const expanded = resolveUserPath(rawPath);
            let realTarget;
            try {
              realTarget = fs.realpathSync(expanded);
            } catch (err) {
              const e = new Error(
                err?.code === "ENOENT"
                  ? `Directory not found: ${rawPath}`
                  : err?.message || "Invalid directory",
              );
              e.statusCode = err?.code === "ENOENT" ? 404 : 400;
              throw e;
            }
            if (!fs.statSync(realTarget).isDirectory()) {
              const e = new Error(`Path is not a directory: ${rawPath}`);
              e.statusCode = 400;
              throw e;
            }
            const homeBase = opts.homeDir ? resolveUserPath(opts.homeDir) : os.homedir();
            const homeReal = fs.existsSync(homeBase) ? fs.realpathSync(homeBase) : path.resolve(homeBase);
            const geminiBase = path.join(homeReal, ".gemini");
            const geminiReal = fs.existsSync(geminiBase) ? fs.realpathSync(geminiBase) : geminiBase;
            if (!isWithinDir(realTarget, homeReal) || isWithinDir(realTarget, geminiReal)) {
              const e = new Error(
                "Project folder must be inside your home directory and outside ~/.gemini",
              );
              e.statusCode = 403;
              throw e;
            }
            folderPath = realTarget;
          }
        }

        const reg = stateStore.registerProject({
          nodeId: targetNodeId,
          nodeLabel,
          name: (typeof body.name === "string" && body.name.trim()) || path.basename(folderPath),
          workspacePaths: [folderPath],
          source: "manual",
          allowExisting: true,
        });
        broadcastProjectsUpdated();
        sendJson(res, reg.created ? 201 : 200, {
          ok: true,
          project: reg.project,
          created: reg.created,
          restored: reg.restored,
          workspacePath: folderPath,
        });
        return;
      }

      if (method === "POST" && pathname === "/api/projects/merge") {
        if (spokeMode || !stateStore) {
          sendJson(res, 404, { error: "Not Found" });
          return;
        }
        try {
          projectStore.refresh();
        } catch {
          // Ignore transient scan error
        }
        const body = await readJsonBody(req);
        const rawSources = Array.isArray(body.sourceIds) ? body.sourceIds : [];
        const rawTarget = typeof body.targetId === "string" ? body.targetId.trim() : "";

        const resolveSqlProjectId = (rawId, hintNodeId = null) => {
          const clean = String(rawId || "").trim();
          if (!clean) return "";
          const hint = hintNodeId || null;
          const byNode = hint ? stateStore.resolveCanonicalProjectId(clean, { nodeId: hint }) : "";
          if (byNode && stateStore.getProject(byNode)) return byNode;
          const localCanon = stateStore.resolveCanonicalProjectId(clean, { nodeId: "local" });
          if (localCanon && stateStore.getProject(localCanon)) return localCanon;
          const anyCanon = stateStore.resolveCanonicalProjectId(clean);
          if (anyCanon && stateStore.getProject(anyCanon)) return anyCanon;
          const lookup = stateStore.resolveProjectForLookup({
            nodeId: hint || "local",
            projectId: clean,
            projectKey: clean,
          });
          if (lookup?.project?.id) return lookup.project.id;
          const direct = stateStore.getProject(clean);
          if (direct) return direct.id;
          return clean;
        };

        const localSessions = await listCollapsedSessions().catch(() => []);
        const remoteSessions = nodeRegistry
          ? nodeRegistry.listRemoteInventory({ chatMetaStore }).sessions
          : [];
        const liveSessionCountsByProject = new Map();
        for (const s of [...localSessions, ...remoteSessions]) {
          const nid = s.nodeId || "local";
          const ovId = stateStore.getChatOverride(s.sessionId)?.projectOverrideId;
          let proj = ovId ? stateStore.getProject(ovId) : null;
          if (!proj) {
            proj =
              stateStore.resolveProjectForLookup({
                nodeId: nid,
                projectId: s.projectId,
                projectKey: s.projectKey,
                cwd: s.cwd || s.projectCwd,
              })?.project || null;
          }
          if (proj?.id) {
            liveSessionCountsByProject.set(
              proj.id,
              (liveSessionCountsByProject.get(proj.id) || 0) + 1,
            );
          }
        }

        const sourceIds = rawSources.map((id) => resolveSqlProjectId(id, body.sourceNodeId));
        const targetId = resolveSqlProjectId(rawTarget, body.targetNodeId || body.nodeId);
        const merged = stateStore.mergeProjects({
          sourceIds,
          targetId,
          targetName: typeof body.targetName === "string" ? body.targetName : null,
          liveSessionCountsByProject,
        });
        broadcastProjectsUpdated();
        sendJson(res, 200, { ok: true, project: merged });
        return;
      }

      const projectItemMatch = /^\/api\/projects\/([^/]+)$/.exec(pathname);
      if (projectItemMatch && (method === "PATCH" || method === "DELETE")) {
        if (spokeMode || !stateStore) {
          sendJson(res, 404, { error: "Not Found" });
          return;
        }
        try {
          projectStore.refresh();
        } catch {
          // Ignore transient scan error
        }
        const rawPid = decodeURIComponent(projectItemMatch[1]);
        const targetNodeHint = resolveTargetNodeId(req, urlObj) || "local";
        const resolvedId =
          stateStore.resolveCanonicalProjectId(rawPid, { nodeId: targetNodeHint }) ||
          stateStore.resolveCanonicalProjectId(rawPid, { nodeId: "local" }) ||
          stateStore.resolveCanonicalProjectId(rawPid) ||
          stateStore.resolveProjectForLookup({
            nodeId: targetNodeHint,
            projectId: rawPid,
            projectKey: rawPid,
          })?.project?.id ||
          stateStore.getProject(rawPid)?.id ||
          rawPid;
        const proj = stateStore.getProject(resolvedId);
        if (!proj) {
          sendJson(res, 404, { error: `Project not found: ${rawPid}` });
          return;
        }

        if (method === "PATCH") {
          const body = await readJsonBody(req);
          const updated = stateStore.updateProject(proj.id, body || {});
          broadcastProjectsUpdated();
          sendJson(res, 200, { ok: true, project: updated });
          return;
        }

        // DELETE /api/projects/:id -> hide project, optionally archive/clean chats, keep token history
        const body = await readJsonBody(req).catch(() => ({}));
        const archiveChats = body?.archiveChats !== false;
        const cleanConversations = body?.cleanConversations === true;

        const allSessions =
          proj.nodeId === "local"
            ? await listCollapsedSessions().catch(() => [])
            : nodeRegistry
              ? nodeRegistry.listRemoteInventory({ chatMetaStore }).sessions.filter((s) => s.nodeId === proj.nodeId)
              : [];

        const matchingIds = [];
        for (const s of allSessions) {
          if ((s.nodeId || "local") !== proj.nodeId) continue;
          const ovId = stateStore.getChatOverride(s.sessionId)?.projectOverrideId;
          let matchedId = ovId ? stateStore.getProject(ovId)?.id : null;
          if (!matchedId) {
            matchedId =
              stateStore.resolveProjectForLookup({
                nodeId: proj.nodeId,
                projectId: s.projectId,
                projectKey: s.projectKey,
                cwd: s.cwd || s.projectCwd,
              })?.project?.id || null;
          }
          if (
            matchedId === proj.id ||
            s.projectId === proj.id ||
            (proj.externalId && s.projectId === proj.externalId)
          ) {
            matchingIds.push(s.sessionId);
          }
        }

        const archiveIds = archiveChats ? matchingIds : [];
        const removed = stateStore.removeProject(proj.id, {
          archiveSessionIds: archiveIds,
          markDeletedOnDisk: cleanConversations,
        });

        let cleanup = null;
        if (cleanConversations && matchingIds.length > 0) {
          if (proj.nodeId === "local") {
            const { busySessionIds, loadedSessionIds } = collectBusyAndLoadedIds();
            cleanup = await runStorageCleanup({
              geminiRoot: opts.geminiRoot,
              projectsDir: opts.projectsDir,
              configDir: configOpts.configDir,
              homeDir: opts.homeDir,
              config: currentConfig,
              stateStore,
              usageStore: rawUsageStore,
              registry,
              sessions: allSessions,
              chatMetaStore,
              threadStore,
              busySessionIds,
              loadedSessionIds,
              agyBin: currentConfig.agyBin,
              execFileFn: opts.execFileFn,
              options: {
                dryRun: false,
                includeScratch: false,
                includeConversations: true,
                protectUnarchived: false,
                sessionIds: matchingIds,
              },
            });
          } else if (nodeRegistry) {
            const remoteCleanup = await runRemoteVerifiedCleanup(proj.nodeId, {
              dryRun: false,
              includeScratch: false,
              includeConversations: true,
              protectUnarchived: false,
              sessionIds: matchingIds,
            });
            cleanup = remoteCleanup.data || null;
          }
        }

        broadcastProjectsUpdated();
        sendJson(res, 200, {
          ok: true,
          project: removed,
          archivedSessionIds: archiveIds,
          cleanup,
        });
        return;
      }

      if (method === "GET" && pathname === "/api/fs/browse") {
        const targetNodeId = resolveTargetNodeId(req, urlObj);
        if (targetNodeId) {
          const forwarded = await nodeRegistry.forwardJsonRequest(targetNodeId, {
            method: "GET",
            path: stripNodeIdFromQuery(urlObj),
          });
          sendJson(res, forwarded.status, forwarded.data, {}, req);
          return;
        }
        const listing = listSubdirectories(urlObj.searchParams.get("path") || "", {
          homeDir: opts.homeDir,
        });
        sendJson(res, 200, listing, {}, req);
        return;
      }

      if (method === "GET" && pathname === "/api/storage/stats") {
        const targetNodeId = resolveTargetNodeId(req, urlObj);
        if (targetNodeId) {
          const forwarded = await nodeRegistry.forwardJsonRequest(targetNodeId, {
            method: "GET",
            path: stripNodeIdFromQuery(urlObj),
          });
          sendJson(res, forwarded.status, forwarded.data, {}, req);
          return;
        }
        const stats = inspectStorageUsage({
          geminiRoot: opts.geminiRoot,
          projectsDir: opts.projectsDir,
          configDir: configOpts.configDir,
          homeDir: opts.homeDir,
          stateStore,
        });
        sendJson(res, 200, stats, {}, req);
        return;
      }

      if (method === "POST" && pathname === "/api/storage/cleanup") {
        const body = await readJsonBody(req).catch(() => ({}));
        const targetNodeId = resolveTargetNodeId(req, urlObj, { explicitNodeId: body.nodeId });
        if (targetNodeId) {
          if (body.dryRun !== false) {
            const cleanBody = { ...body };
            delete cleanBody.nodeId;
            const forwarded = await nodeRegistry.forwardJsonRequest(targetNodeId, {
              method: "POST",
              path: "/api/storage/cleanup",
              body: { ...cleanBody, dryRun: true },
            });
            sendJson(res, forwarded.status, forwarded.data);
            return;
          }
          const remoteRes = await runRemoteVerifiedCleanup(targetNodeId, body);
          sendJson(res, remoteRes.status, remoteRes.data);
          return;
        }

        let effectiveStateStore = stateStore;
        if (spokeMode) {
          if (body.hubLedgerVerified === true && Array.isArray(body.hubVerifiedConversationIds)) {
            const verifiedSet = new Set(body.hubVerifiedConversationIds.map((x) => String(x || "").trim()));
            effectiveStateStore = {
              hasCommittedTranscript: (cid) => verifiedSet.has(String(cid || "").trim()),
            };
          } else {
            effectiveStateStore = null;
          }
        }
        const sessions = await listCollapsedSessions().catch(() => []);
        const { busySessionIds, loadedSessionIds } = collectBusyAndLoadedIds();
        const result = await runStorageCleanup({
          geminiRoot: opts.geminiRoot,
          projectsDir: opts.projectsDir,
          configDir: configOpts.configDir,
          homeDir: opts.homeDir,
          config: currentConfig,
          stateStore: effectiveStateStore,
          usageStore: rawUsageStore,
          registry,
          sessions,
          chatMetaStore,
          threadStore,
          busySessionIds,
          loadedSessionIds,
          agyBin: currentConfig.agyBin,
          execFileFn: opts.execFileFn,
          options: body,
        });
        if (!spokeMode && result.dryRun === false && ((result.deletedAgy?.length || 0) > 0 || (result.deletedOpencode?.length || 0) > 0)) {
          broadcastProjectsUpdated();
        }
        sendJson(res, 200, result);
        return;
      }

      if (method === "POST" && pathname === "/api/storage/compact") {
        const body = await readJsonBody(req).catch(() => ({}));
        const targetNodeId = resolveTargetNodeId(req, urlObj, { explicitNodeId: body.nodeId });
        if (targetNodeId) {
          const forwarded = await nodeRegistry.forwardJsonRequest(targetNodeId, {
            method: "POST",
            path: "/api/storage/compact",
            body: {
              dryRun: body.dryRun !== false,
              deleteBackups: Boolean(body.deleteBackups),
            },
          });
          sendJson(res, forwarded.status, forwarded.data);
          return;
        }
        const result = await runConversationCompact({
          agyBin: currentConfig.agyBin,
          config: currentConfig,
          homeDir: opts.homeDir,
          dryRun: body.dryRun !== false,
          deleteBackups: Boolean(body.deleteBackups),
          execFileFn: opts.execFileFn,
        });
        sendJson(res, 200, result);
        return;
      }

      // Workspace inspection routes
      if (method === "GET" && pathname === "/api/workspace/environment") {
        const reqSessionId = urlObj.searchParams.get("sessionId") || "";
        const targetNodeId = resolveTargetNodeId(req, urlObj, { sessionId: reqSessionId });
        if (targetNodeId) {
          const forwarded = await nodeRegistry.forwardJsonRequest(targetNodeId, {
            method: "GET",
            path: stripNodeIdFromQuery(urlObj),
          });
          if (forwarded.status < 400 && forwarded.data && typeof forwarded.data === "object") {
            const node = nodeRegistry.getNode(targetNodeId);
            const out = {
              ...forwarded.data,
              nodeId: targetNodeId,
              nodeLabel: node?.label || targetNodeId,
              nodeOnline: Boolean(node?.online),
            };
            if (reqSessionId) {
              const hubUsage = getSessionEnvUsageSummary(usageStore, reqSessionId, {
                config: extractUsageQuotaConfig(currentConfig),
              });
              if (hubUsage) out.usageSummary = hubUsage;
              const ovId =
                chatMetaStore.get(reqSessionId)?.projectOverrideId ||
                stateStore?.getChatOverride?.(reqSessionId)?.projectOverrideId ||
                "";
              const ovProj = ovId
                ? resolveSqlProjectForNode(ovId, targetNodeId, { refreshLocal: false })
                : null;
              if (ovProj) {
                const envRows = Array.isArray(out.environment) ? [...out.environment] : [];
                const projIdx = envRows.findIndex((r) => Array.isArray(r) && r[0] === "Project");
                if (projIdx >= 0) {
                  envRows[projIdx] = ["Project", ovProj.name];
                } else {
                  const runtimeIdx = envRows.findIndex((r) => Array.isArray(r) && r[0] === "Runtime");
                  envRows.splice(runtimeIdx >= 0 ? runtimeIdx + 1 : 0, 0, ["Project", ovProj.name]);
                }
                if (isFolderlessSqlProject(ovProj)) {
                  const wsIdx = envRows.findIndex((r) => Array.isArray(r) && r[0] === "Workspace");
                  const spokeHome = nodeRegistry?.getNodeHomeDir?.(targetNodeId) || "";
                  if (
                    wsIdx >= 0 &&
                    spokeHome &&
                    pathLookupKey(urlObj.searchParams.get("cwd") || "", node?.platform) ===
                      pathLookupKey(spokeHome, node?.platform)
                  ) {
                    envRows[wsIdx] = ["Workspace", "None"];
                  }
                }
                out.environment = envRows;
              }
            }
            sendJson(res, forwarded.status, out, {}, req);
          } else {
            sendJson(res, forwarded.status, forwarded.data, {}, req);
          }
          return;
        }
        const hintProvider = urlObj.searchParams.get("provider") || null;
        const target = reqSessionId
          ? threadStore.resolveTarget(reqSessionId, hintProvider)
          : { thread: null, threadId: "", activeSessionId: "", activeProvider: hintProvider || "agy" };
        const sessionId = target.activeSessionId;
        const provider = sessionId
          ? target.activeProvider || registry.resolveProviderId(sessionId, hintProvider)
          : (hintProvider || "agy");
        const hasCwdParam = urlObj.searchParams.has("cwd");
        const rawCwd = urlObj.searchParams.get("cwd") || "";
        let effectiveCwd = hasCwdParam ? rawCwd : currentConfig.defaultCwd;
        let projectLabel = "";
        let noWorkspace = hasCwdParam && !rawCwd;
        if (target.threadId) {
          const proj = resolveSessionProject({
            sessionId: target.threadId,
            cwd: rawCwd || target.thread?.cwd || "",
            provider: target.thread ? target.thread.segments[0]?.provider || "agy" : provider,
          });
          effectiveCwd = proj.cwd;
          projectLabel = proj.projectName || (proj.projectKey === "__unassigned__" ? "Unassigned" : "");
          noWorkspace = !effectiveCwd;
        }
        const providerBridge = registry.getProvider(provider);
        const loadedSession = registry.getLoadedSession(sessionId, provider);
        const env = await getEnvironmentInfo({
          sessionId,
          cwd: effectiveCwd,
          noWorkspace,
          projectLabel,
          acpStatus: providerBridge?.getStatus?.() || registry.getPrimaryStatus(),
          session: loadedSession,
          cfg: currentConfig,
          geminiRoot: opts.geminiRoot,
          homeDir: opts.homeDir,
          serverInfo,
          provider,
          threadSummary: target.thread ? threadStore.serializePublicThread(target.thread) : null,
          forkInfo: target.threadId ? threadStore.getFork(target.threadId) : null,
          managedMcpServers: loadedSession?.mcpAppliedServers || [],
        });
        env.usageSummary =
          sessionId && provider === "agy"
            ? getSessionEnvUsageSummary(usageStore, sessionId, {
                config: extractUsageQuotaConfig(currentConfig),
              })
            : null;
        sendJson(res, 200, env, {}, req);
        return;
      }

      if (method === "GET" && pathname === "/api/workspace/changes") {
        const reqSessionId = urlObj.searchParams.get("sessionId") || "";
        const targetNodeId = resolveTargetNodeId(req, urlObj, { sessionId: reqSessionId });
        if (targetNodeId) {
          const forwarded = await nodeRegistry.forwardJsonRequest(targetNodeId, {
            method: "GET",
            path: stripNodeIdFromQuery(urlObj),
          });
          sendJson(res, forwarded.status, forwarded.data, {}, req);
          return;
        }
        const hasCwdParam = urlObj.searchParams.has("cwd");
        const rawCwd = urlObj.searchParams.get("cwd") || "";
        if (hasCwdParam && !rawCwd) {
          sendJson(res, 200, { isGitRepo: false, noWorkspace: true, branch: null, files: [] });
          return;
        }
        const cwd = rawCwd || currentConfig.defaultCwd;
        const changes = await getGitChanges(cwd);
        sendJson(res, 200, changes, {}, req);
        return;
      }

      if (method === "GET" && pathname === "/api/workspace/tree") {
        const sessionId = urlObj.searchParams.get("sessionId") || "";
        const targetNodeId = resolveTargetNodeId(req, urlObj, { sessionId });
        if (targetNodeId) {
          const forwarded = await nodeRegistry.forwardJsonRequest(targetNodeId, {
            method: "GET",
            path: stripNodeIdFromQuery(urlObj),
          });
          sendJson(res, forwarded.status, forwarded.data, {}, req);
          return;
        }
        const hasCwdParam = urlObj.searchParams.has("cwd");
        const cwd = hasCwdParam ? urlObj.searchParams.get("cwd") || "" : currentConfig.defaultCwd;
        const relDir = urlObj.searchParams.get("path") || "";
        const tree = await getFileTree(cwd, sessionId, relDir, { geminiRoot: opts.geminiRoot });
        sendJson(res, 200, tree, {}, req);
        return;
      }

      if (method === "GET" && pathname === "/api/workspace/file") {
        const sessionId = urlObj.searchParams.get("sessionId") || "";
        const targetNodeId = resolveTargetNodeId(req, urlObj, { sessionId });
        if (targetNodeId) {
          const forwarded = await nodeRegistry.forwardJsonRequest(targetNodeId, {
            method: "GET",
            path: stripNodeIdFromQuery(urlObj),
          });
          sendJson(res, forwarded.status, forwarded.data, {}, req);
          return;
        }
        const hasCwdParam = urlObj.searchParams.has("cwd");
        const cwd = hasCwdParam ? urlObj.searchParams.get("cwd") || "" : currentConfig.defaultCwd;
        const relPath = urlObj.searchParams.get("path") || "";
        const source = urlObj.searchParams.get("source") || "workspace";
        const fileData = readWorkspaceFile(cwd, sessionId, relPath, source, {
          geminiRoot: opts.geminiRoot,
        });
        sendJson(res, 200, fileData, {}, req);
        return;
      }

      if (method === "GET" && pathname === "/api/workspace/raw") {
        const sessionId = urlObj.searchParams.get("sessionId") || "";
        const targetNodeId = resolveTargetNodeId(req, urlObj, { sessionId });
        if (targetNodeId) {
          await nodeRegistry.forwardHttpRequest(targetNodeId, {
            method: "GET",
            path: stripNodeIdFromQuery(urlObj),
            headers: req.headers,
            res,
          });
          return;
        }
        const hasCwdParam = urlObj.searchParams.has("cwd");
        const cwd = hasCwdParam ? urlObj.searchParams.get("cwd") || "" : currentConfig.defaultCwd;
        const relPath = urlObj.searchParams.get("path") || "";
        const source = urlObj.searchParams.get("source") || "workspace";
        const thread = sessionId ? threadStore.getThread(sessionId) : null;
        const artSessionId = thread
          ? threadStore.getLatestSegmentForProvider(thread.threadId, "agy")?.sessionId || sessionId
          : sessionId;
        const img = readWorkspaceImageRaw(cwd, artSessionId, relPath, source, {
          geminiRoot: opts.geminiRoot,
        });
        const headers = {
          "Content-Type": img.mimeType,
          "Content-Length": img.data.length,
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        };
        if (img.mimeType === "image/svg+xml") {
          headers["Content-Security-Policy"] = "default-src 'none'; sandbox";
        }
        res.writeHead(200, headers);
        res.end(img.data);
        return;
      }

      // Settings routes
      if (method === "GET" && pathname === "/api/settings") {
        sendJson(res, 200, {
          ...toPublicConfig(currentConfig, configOpts),
          agyCliUpdate: agyCliUpdater.getStatus(),
          usingDefaultPassword: isUsingDefaultPassword(),
          bindAddr: `${host}:${effectivePort}`,
        });
        return;
      }

      if (method === "PUT" && pathname === "/api/settings") {
        const body = await readJsonBody(req);
        if (spokeMode && lockMachineConfig && body && typeof body === "object") {
          delete body.agyBin;
          delete body.agyAutoUpdateIntervalHours;
          delete body.opencodeBin;
          delete body.defaultCwd;
          delete body.sandbox;
          delete body.opencodeEnabled;
          delete body.cliToolPermission;
          delete body.useG1Credits;
          delete body.disableTelemetry;
          delete body.dangerouslySkipPermissions;
        }
        const prevSyncCustom = Boolean(currentConfig.syncGlobalCustomizations);
        currentConfig = saveConfig(body, configOpts);
        agyCliUpdater.syncSchedule();
        const cliSettingsSync =
          !spokeMode || !lockMachineConfig
            ? syncCliSettingsFile(currentConfig, configOpts)
            : { ok: true, changed: false, skipped: true };
        await registry
          .restartIfNeeded(currentConfig, {
            forceAgyRestart: Boolean(cliSettingsSync.changed),
            deferIfBusy: true,
          })
          .catch(() => {});
        if (!spokeMode && nodeRegistry) {
          nodeRegistry.broadcastSharedSettings(extractSharedSettings(currentConfig));
          syncCustomizationsWatcherState({
            pushIfEnabled: Boolean(currentConfig.syncGlobalCustomizations) && !prevSyncCustom,
          });
        }
        sendJson(res, 200, {
          ...toPublicConfig(currentConfig, configOpts),
          cliSettingsSync,
          agyCliUpdate: agyCliUpdater.getStatus(),
          usingDefaultPassword: isUsingDefaultPassword(),
          bindAddr: `${host}:${effectivePort}`,
          acp: registry.getPrimaryStatus(),
          providers: registry.getProvidersStatusMap(),
        });
        return;
      }

      if (method === "POST" && pathname === "/api/settings/reset") {
        const prevSyncCustom = Boolean(currentConfig.syncGlobalCustomizations);
        currentConfig = resetConfig(configOpts);
        agyCliUpdater.syncSchedule();
        await registry.restartIfNeeded(currentConfig, { deferIfBusy: true }).catch(() => {});
        if (!spokeMode && nodeRegistry) {
          nodeRegistry.broadcastSharedSettings(extractSharedSettings(currentConfig));
          syncCustomizationsWatcherState({
            pushIfEnabled: Boolean(currentConfig.syncGlobalCustomizations) && !prevSyncCustom,
          });
        }
        sendJson(res, 200, {
          ...toPublicConfig(currentConfig, configOpts),
          agyCliUpdate: agyCliUpdater.getStatus(),
          usingDefaultPassword: isUsingDefaultPassword(),
          bindAddr: `${host}:${effectivePort}`,
          acp: registry.getPrimaryStatus(),
          providers: registry.getProvidersStatusMap(),
        });
        return;
      }

      if (method === "POST" && pathname === "/api/acp/restart") {
        const body = await readJsonBody(req).catch(() => ({}));
        const targetProv =
          body?.provider === "agy" || body?.provider === "opencode" ? body.provider : "all";
        const force = Boolean(body?.force);
        await registry.restartIfNeeded(currentConfig, {
          provider: targetProv,
          force: true,
          deferIfBusy: !force,
        });
        sendJson(res, 200, {
          ok: true,
          provider: targetProv,
          acp: registry.getPrimaryStatus(),
          providers: registry.getProvidersStatusMap(),
        });
        return;
      }

      if (pathname === "/api/acp/agy-update") {
        if (method === "GET") {
          sendJson(res, 200, {
            ok: true,
            agyCliUpdate: agyCliUpdater.getStatus(),
            acp: registry.getPrimaryStatus(),
          });
          return;
        }
        if (method === "POST") {
          if (spokeMode && lockMachineConfig) {
            sendJson(res, 403, { error: "agy CLI updates are disabled (--lock-machine-config)" });
            return;
          }
          const body = await readJsonBody(req).catch(() => ({}));
          const apply = body?.apply !== false;
          const forceRestart = Boolean(body?.forceRestart);
          if (body?.wait === true) {
            const result = await agyCliUpdater.checkAndUpdate({
              manual: true,
              apply,
              forceRestart,
              reason: "manual_api",
            });
            sendJson(res, 200, {
              ok: Boolean(result?.ok),
              result,
              agyCliUpdate: agyCliUpdater.getStatus(),
              acp: registry.getPrimaryStatus(),
            });
            return;
          }
          void agyCliUpdater
            .checkAndUpdate({
              manual: true,
              apply,
              forceRestart,
              reason: "manual_api",
            })
            .catch(() => {});
          sendJson(res, 202, {
            ok: true,
            started: true,
            agyCliUpdate: agyCliUpdater.getStatus(),
          });
          return;
        }
      }

      // Paired Nodes (Hub Devices) routes
      if (nodeRegistry && method === "GET" && pathname === "/api/nodes") {
        sendJson(
          res,
          200,
          {
            localLabel: nodeRegistry.getLocalLabel(),
            nodes: nodeRegistry.listNodes(),
            customizationsSummary: getCustomizationsSummary(),
          },
          {},
          req,
        );
        return;
      }

      if (nodeRegistry && method === "POST" && pathname === "/api/nodes/pair-code") {
        const body = await readJsonBody(req, AUTH_BODY_LIMIT);
        const created = nodeRegistry.createPairCode({
          label: typeof body?.label === "string" ? body.label : "",
          nodeId: typeof body?.nodeId === "string" ? body.nodeId : "",
        });
        sendJson(res, 201, created);
        return;
      }

      if (nodeRegistry && method === "POST" && pathname === "/api/nodes/sync-customizations") {
        const body = await readJsonBody(req).catch(() => ({}));
        const force = body?.force !== false;
        const targetNodeId = typeof body?.nodeId === "string" ? body.nodeId.trim() : "";
        const snapshot = collectGlobalCustomizationsSnapshot({
          homeDir: opts.homeDir,
          geminiRoot: opts.geminiRoot,
          includeContent: true,
        });
        const result = targetNodeId
          ? nodeRegistry.syncNodeCustomizations(targetNodeId, snapshot, { force })
          : nodeRegistry.broadcastCustomizationsSync(snapshot, { force });
        sendJson(res, 202, {
          ...result,
          customizationsSummary: getCustomizationsSummary(),
        });
        return;
      }

      const nodeUpdateMatch = /^\/api\/nodes\/([^/]+)\/update$/.exec(pathname);
      if (nodeRegistry && nodeUpdateMatch && method === "POST") {
        const targetNodeId = decodeURIComponent(nodeUpdateMatch[1]);
        const body = await readJsonBody(req).catch(() => ({}));
        const result = nodeRegistry.triggerNodeUpdate(targetNodeId, {
          forceRestart: Boolean(body?.forceRestart),
        });
        sendJson(res, 202, result);
        return;
      }

      const nodeAcpRestartMatch = /^\/api\/nodes\/([^/]+)\/acp\/restart$/.exec(pathname);
      if (nodeRegistry && nodeAcpRestartMatch && method === "POST") {
        const targetNodeId = decodeURIComponent(nodeAcpRestartMatch[1]);
        const body = await readJsonBody(req).catch(() => ({}));
        const result = nodeRegistry.restartNodeAcp(targetNodeId, {
          provider: typeof body?.provider === "string" ? body.provider : "all",
          force: Boolean(body?.force),
        });
        sendJson(res, 202, result);
        return;
      }

      const nodeAgyUpdateMatch = /^\/api\/nodes\/([^/]+)\/agy-update$/.exec(pathname);
      if (nodeRegistry && nodeAgyUpdateMatch && method === "POST") {
        const targetNodeId = decodeURIComponent(nodeAgyUpdateMatch[1]);
        const body = await readJsonBody(req).catch(() => ({}));
        const result = nodeRegistry.triggerNodeAgyUpdate(targetNodeId, {
          forceRestart: Boolean(body?.forceRestart),
        });
        sendJson(res, 202, result);
        return;
      }

      const nodeRotateMatch = /^\/api\/nodes\/([^/]+)\/rotate$/.exec(pathname);
      if (nodeRegistry && nodeRotateMatch && method === "POST") {
        const targetNodeId = decodeURIComponent(nodeRotateMatch[1]);
        const pair = nodeRegistry.rotateNodeToken(targetNodeId);
        sendJson(res, 200, { ok: true, ...pair });
        return;
      }

      const nodeMatch = /^\/api\/nodes\/([^/]+)$/.exec(pathname);
      if (nodeRegistry && nodeMatch) {
        const targetNodeId = decodeURIComponent(nodeMatch[1]);
        if (method === "PATCH") {
          const body = await readJsonBody(req);
          const updated = nodeRegistry.updateNode(targetNodeId, body || {});
          sendJson(res, 200, { ok: true, node: updated, localLabel: nodeRegistry.getLocalLabel() });
          return;
        }
        if (method === "DELETE") {
          const preserveUsage = urlObj.searchParams.get("preserveUsage") === "1";
          nodeRegistry.revokeNode(targetNodeId, { preserveUsage });
          broadcastProjectsUpdated();
          sendJson(res, 200, { ok: true, revoked: targetNodeId, preserveUsage });
          return;
        }
      }

      // Security & Auth session routes
      if (method === "POST" && pathname === "/api/auth/refresh") {
        const refreshed = auth.refreshSession(authRes.sid);
        if (!refreshed) {
          sendJson(res, 401, { error: "Session expired" });
          return;
        }
        if (authRes.authMethod === "bearer") {
          sendJson(res, 200, {
            ok: true,
            token: refreshed.token,
            sid: refreshed.sid,
            expiresAt: refreshed.expSeconds,
            authType: refreshed.authType,
          });
          return;
        }
        const cookie = buildSessionCookie(refreshed.token, SESSION_TTL_SECONDS, req);
        sendJson(
          res,
          200,
          { ok: true, sid: refreshed.sid, expiresAt: refreshed.expSeconds, authType: refreshed.authType },
          { "Set-Cookie": cookie },
        );
        return;
      }

      if (method === "POST" && pathname === "/api/auth/password") {
        const body = await readJsonBody(req, AUTH_BODY_LIMIT);
        const result = auth.rotatePassword(body.currentPassword, body.newPassword, authRes.sid);
        closeClientsForSession({ excludeSid: authRes.sid });
        if (authRes.authMethod === "bearer") {
          const payload = { ok: true, usingDefaultPassword: false };
          if (result.refreshed) {
            payload.token = result.refreshed.token;
            payload.sid = result.refreshed.sid;
            payload.expiresAt = result.refreshed.expSeconds;
          }
          sendJson(res, 200, payload);
          return;
        }
        const headers = {};
        if (result.refreshed) {
          headers["Set-Cookie"] = buildSessionCookie(result.refreshed.token, SESSION_TTL_SECONDS, req);
        }
        sendJson(res, 200, { ok: true, usingDefaultPassword: false }, headers);
        return;
      }

      if (method === "GET" && pathname === "/api/auth/sessions") {
        sendJson(res, 200, { sessions: auth.listSessions(authRes.sid) }, {}, req);
        return;
      }

      const sessDelMatch = /^\/api\/auth\/sessions\/([^/]+)$/.exec(pathname);
      if (sessDelMatch && method === "DELETE") {
        const targetSid = decodeURIComponent(sessDelMatch[1]);
        const removed = auth.revokeSession(targetSid);
        if (!removed) {
          sendJson(res, 404, { error: "Session not found" });
          return;
        }
        closeClientsForSession({ targetSid });
        sendJson(res, 200, { ok: true, revokedCurrent: targetSid === authRes.sid });
        return;
      }

      if (method === "GET" && pathname === "/api/auth/api-keys") {
        sendJson(res, 200, { apiKeys: auth.listApiKeys() }, {}, req);
        return;
      }

      if (method === "POST" && pathname === "/api/auth/api-keys") {
        const body = await readJsonBody(req, AUTH_BODY_LIMIT);
        const created = auth.createApiKey({
          name: body?.name,
          scope: body?.scope !== undefined ? body.scope : "run",
          expiresInDays: body?.expiresInDays,
        });
        sendJson(res, 201, { ok: true, ...created });
        return;
      }

      const apiKeyDelMatch = /^\/api\/auth\/api-keys\/([^/]+)$/.exec(pathname);
      if (apiKeyDelMatch && method === "DELETE") {
        const targetId = decodeURIComponent(apiKeyDelMatch[1]);
        const removed = auth.revokeApiKey(targetId);
        if (!removed) {
          sendJson(res, 404, { error: "API key not found" });
          return;
        }
        closeClientsForSession({ targetSid: `apikey:${targetId}` });
        sendJson(res, 200, { ok: true });
        return;
      }

      // Per-Device Self-Managed MCP Server & OAuth Gateway routes
      if (pathname === "/api/mcp" || pathname.startsWith("/api/mcp/")) {
        const ensureNodeSupportsMcp = (nodeId) => {
          const node = nodeRegistry?.listNodes?.().find((n) => n.id === nodeId) || null;
          if (!node) {
            const err = new Error(`Node not found: ${nodeId}`);
            err.statusCode = 404;
            throw err;
          }
          if (!node.online) {
            const err = new Error(`${node.label || nodeId} is offline — reconnects automatically when awake`);
            err.statusCode = 503;
            err.offline = true;
            err.nodeId = nodeId;
            throw err;
          }
          if (!node.capabilities?.mcpManagement) {
            sendJson(res, 400, {
              error: `Update ${node.label || nodeId} to v0.4.14.a+ to manage MCP servers on this device`,
              unsupported: true,
              nodeId,
            });
            return false;
          }
          return true;
        };

        const forwardMcpToSpoke = async (nodeId, forwardMethod, forwardBody = undefined) => {
          if (!ensureNodeSupportsMcp(nodeId)) return null;
          return nodeRegistry.forwardJsonRequest(nodeId, {
            method: forwardMethod,
            path: stripNodeIdFromQuery(urlObj),
            ...(forwardBody !== undefined ? { body: forwardBody } : {}),
          });
        };

        const assertUnlockedMcp = () => {
          if (lockMachineConfig) {
            const err = new Error("MCP configuration is locked on this device (--lock-machine-config)");
            err.statusCode = 403;
            throw err;
          }
        };

        const decodeMcpPathParam = (raw) => {
          try {
            return decodeURIComponent(raw);
          } catch {
            const err = new Error("Invalid URL encoding");
            err.statusCode = 400;
            throw err;
          }
        };

        if (method === "GET" && pathname === "/api/mcp") {
          const targetNodeId = resolveTargetNodeId(req, urlObj);
          if (targetNodeId) {
            const forwarded = await forwardMcpToSpoke(targetNodeId, "GET");
            if (forwarded) sendJson(res, forwarded.status, forwarded.data, {}, req);
            return;
          }
          sendJson(res, 200, buildMcpPublicState(), {}, req);
          return;
        }

        if (method === "GET" && pathname === "/api/mcp/discover") {
          const targetNodeId = resolveTargetNodeId(req, urlObj);
          if (targetNodeId) {
            const forwarded = await forwardMcpToSpoke(targetNodeId, "GET");
            if (forwarded) sendJson(res, forwarded.status, forwarded.data, {}, req);
            return;
          }
          sendJson(res, 200, { discovered: mcpStore.discoverNativeServers() }, {}, req);
          return;
        }

        if (method === "PUT" && pathname === "/api/mcp/settings") {
          const body = await readJsonBody(req);
          const targetNodeId = resolveTargetNodeId(req, urlObj, { explicitNodeId: body?.nodeId });
          if (targetNodeId) {
            const forwarded = await forwardMcpToSpoke(targetNodeId, "PUT", {
              gatewayEnabled: Boolean(body?.gatewayEnabled),
            });
            if (forwarded) sendJson(res, forwarded.status, forwarded.data, {}, req);
            return;
          }
          assertUnlockedMcp();
          mcpStore.setGatewayEnabled(Boolean(body?.gatewayEnabled));
          mcpGateway.policyChanged();
          sendJson(res, 200, buildMcpPublicState(), {}, req);
          return;
        }

        const mcpProjMatch = /^\/api\/mcp\/projects\/([^/]+)\/servers\/([^/]+)$/.exec(pathname);
        if (mcpProjMatch && method === "PUT") {
          const projKey = decodeMcpPathParam(mcpProjMatch[1]);
          const srvName = decodeMcpPathParam(mcpProjMatch[2]);
          const body = await readJsonBody(req);
          const targetNodeId = resolveTargetNodeId(req, urlObj, { explicitNodeId: body?.nodeId });
          if (targetNodeId) {
            const forwarded = await forwardMcpToSpoke(targetNodeId, "PUT", {
              enabled: body?.enabled ?? null,
            });
            if (forwarded) sendJson(res, forwarded.status, forwarded.data, {}, req);
            return;
          }
          assertUnlockedMcp();
          const nextEnabled =
            body?.enabled === null || body?.enabled === undefined ? null : Boolean(body.enabled);
          mcpStore.setProjectOverride(projKey, srvName, nextEnabled);
          mcpGateway.policyChanged();
          sendJson(res, 200, { ok: true, state: buildMcpPublicState() }, {}, req);
          return;
        }

        const mcpNativeMatch = /^\/api\/mcp\/native\/([^/]+)$/.exec(pathname);
        if (mcpNativeMatch && method === "PATCH") {
          const nativeName = decodeMcpPathParam(mcpNativeMatch[1]);
          const body = await readJsonBody(req);
          const targetNodeId = resolveTargetNodeId(req, urlObj, { explicitNodeId: body?.nodeId });
          if (targetNodeId) {
            const forwarded = await forwardMcpToSpoke(targetNodeId, "PATCH", {
              provider: body?.provider || "agy",
              enabled: Boolean(body?.enabled),
            });
            if (forwarded) sendJson(res, forwarded.status, forwarded.data, {}, req);
            return;
          }
          assertUnlockedMcp();
          const provider = String(body?.provider || "agy").trim().toLowerCase();
          if (provider !== "agy") {
            sendJson(
              res,
              400,
              { error: "Only Antigravity native MCP servers can be toggled via agy CLI" },
              {},
              req,
            );
            return;
          }
          const nativeResult = await mcpStore.setNativeAntigravityMcpEnabled({
            name: nativeName,
            enabled: Boolean(body?.enabled),
            agyBin: currentConfig.agyBin,
          });
          mcpGateway.serverChanged(nativeName);
          mcpGateway.policyChanged();
          sendJson(
            res,
            200,
            {
              ok: true,
              native: nativeResult,
              state: buildMcpPublicState(),
              discovered: mcpStore.discoverNativeServers(),
            },
            {},
            req,
          );
          return;
        }

        const mcpEnabledMatch = /^\/api\/mcp\/servers\/([^/]+)\/enabled$/.exec(pathname);
        if (mcpEnabledMatch && method === "PATCH") {
          const srvName = decodeMcpPathParam(mcpEnabledMatch[1]);
          const body = await readJsonBody(req);
          const targetNodeId = resolveTargetNodeId(req, urlObj, { explicitNodeId: body?.nodeId });
          if (targetNodeId) {
            const forwarded = await forwardMcpToSpoke(targetNodeId, "PATCH", {
              enabled: Boolean(body?.enabled),
            });
            if (forwarded) sendJson(res, forwarded.status, forwarded.data, {}, req);
            return;
          }
          assertUnlockedMcp();
          const serverEntry = mcpStore.setServerEnabled(srvName, Boolean(body?.enabled));
          mcpGateway.serverChanged(srvName);
          mcpGateway.policyChanged();
          sendJson(res, 200, { ok: true, server: serverEntry, state: buildMcpPublicState() }, {}, req);
          return;
        }

        const mcpOAuthStatusMatch = /^\/api\/mcp\/servers\/([^/]+)\/oauth\/status$/.exec(pathname);
        if (mcpOAuthStatusMatch && method === "GET") {
          const srvName = decodeMcpPathParam(mcpOAuthStatusMatch[1]);
          const targetNodeId = resolveTargetNodeId(req, urlObj);
          if (targetNodeId) {
            const forwarded = await forwardMcpToSpoke(targetNodeId, "GET");
            if (forwarded) sendJson(res, forwarded.status, forwarded.data, {}, req);
            return;
          }
          const probe = urlObj.searchParams.get("probe") === "1";
          const status = await mcpOAuth.getStatus(srvName, { probe });
          sendJson(res, 200, status, {}, req);
          return;
        }

        const mcpOAuthActionMatch = /^\/api\/mcp\/servers\/([^/]+)\/oauth\/(start|complete|sign-out)$/.exec(
          pathname,
        );
        if (mcpOAuthActionMatch && method === "POST") {
          const srvName = decodeMcpPathParam(mcpOAuthActionMatch[1]);
          const oauthAction = mcpOAuthActionMatch[2];
          const body = await readJsonBody(req).catch(() => ({}));
          const targetNodeId = resolveTargetNodeId(req, urlObj, { explicitNodeId: body?.nodeId });
          const defaultCallback = `${resolveHubRequestOrigin(req, effectivePort)}/mcp/oauth/callback`;
          if (targetNodeId) {
            if (oauthAction === "start") {
              const forwarded = await forwardMcpToSpoke(targetNodeId, "POST", {
                ...(body && typeof body === "object" ? body : {}),
                redirectUri: body?.redirectUri || defaultCallback,
              });
              if (!forwarded) return;
              if (forwarded.status >= 200 && forwarded.status < 300 && forwarded.data?.state) {
                prunePendingSpokeOAuth();
                pendingSpokeOAuth.set(forwarded.data.state, {
                  nodeId: targetNodeId,
                  serverName: srvName,
                  createdAt: Date.now(),
                });
              }
              sendJson(res, forwarded.status, forwarded.data, {}, req);
              return;
            }
            if (oauthAction === "complete" && typeof body?.state === "string" && body.state) {
              pendingSpokeOAuth.delete(body.state);
            }
            const forwarded = await forwardMcpToSpoke(targetNodeId, "POST", body || {});
            if (forwarded) sendJson(res, forwarded.status, forwarded.data, {}, req);
            return;
          }
          assertUnlockedMcp();
          if (oauthAction === "start") {
            const started = await mcpOAuth.startSignIn({
              serverName: srvName,
              redirectUri: body?.redirectUri || defaultCallback,
            });
            sendJson(res, 200, started, {}, req);
            return;
          }
          if (oauthAction === "complete") {
            const completed = await mcpOAuth.completeSignIn({
              serverName: srvName,
              callbackUrl: body?.callbackUrl || "",
              code: body?.code || "",
              state: body?.state || "",
            });
            mcpGateway.serverChanged(srvName);
            sendJson(res, 200, { ...completed, state: buildMcpPublicState() }, {}, req);
            return;
          }
          if (oauthAction === "sign-out") {
            mcpOAuth.signOut(srvName);
            mcpGateway.serverChanged(srvName);
            mcpGateway.policyChanged();
            sendJson(res, 200, { ok: true, state: buildMcpPublicState() }, {}, req);
            return;
          }
        }

        const mcpServerMatch = /^\/api\/mcp\/servers\/([^/]+)$/.exec(pathname);
        if (mcpServerMatch) {
          const srvName = decodeMcpPathParam(mcpServerMatch[1]);
          if (method === "POST" || method === "PUT") {
            const body = await readJsonBody(req);
            const targetNodeId = resolveTargetNodeId(req, urlObj, { explicitNodeId: body?.nodeId });
            if (targetNodeId) {
              const forwarded = await forwardMcpToSpoke(targetNodeId, method, body);
              if (forwarded) sendJson(res, forwarded.status, forwarded.data, {}, req);
              return;
            }
            assertUnlockedMcp();
            const saved = mcpStore.saveServer(srvName, body, {
              renameFrom: typeof body?.renameFrom === "string" ? body.renameFrom : "",
              requireNew: method === "POST",
            });
            mcpGateway.serverChanged(srvName);
            if (body?.renameFrom && body.renameFrom !== srvName) {
              mcpGateway.serverChanged(body.renameFrom);
            }
            mcpGateway.policyChanged();
            let nativeAction = null;
            if (
              method === "POST" &&
              body?.disableNative &&
              typeof body.disableNative === "object" &&
              String(body.disableNative.provider || "agy").trim().toLowerCase() === "agy" &&
              typeof body.disableNative.name === "string" &&
              body.disableNative.name.trim()
            ) {
              const targetNativeName = body.disableNative.name.trim();
              try {
                await mcpStore.setNativeAntigravityMcpEnabled({
                  name: targetNativeName,
                  enabled: false,
                  agyBin: currentConfig.agyBin,
                });
                mcpGateway.serverChanged(targetNativeName);
                mcpGateway.policyChanged();
                nativeAction = { action: "disable", name: targetNativeName, ok: true };
              } catch (err) {
                nativeAction = {
                  action: "disable",
                  name: targetNativeName,
                  ok: false,
                  error: err?.message || "Failed to disable native MCP server",
                };
              }
            }
            sendJson(
              res,
              method === "POST" ? 201 : 200,
              {
                ok: true,
                server: saved,
                state: buildMcpPublicState(),
                discovered: mcpStore.discoverNativeServers(),
                ...(nativeAction ? { nativeAction } : {}),
              },
              {},
              req,
            );
            return;
          }
          if (method === "DELETE") {
            const targetNodeId = resolveTargetNodeId(req, urlObj);
            if (targetNodeId) {
              const forwarded = await forwardMcpToSpoke(targetNodeId, "DELETE");
              if (forwarded) sendJson(res, forwarded.status, forwarded.data, {}, req);
              return;
            }
            assertUnlockedMcp();
            mcpOAuth.signOut(srvName);
            mcpStore.deleteServer(srvName);
            mcpGateway.serverChanged(srvName);
            mcpGateway.policyChanged();
            sendJson(
              res,
              200,
              {
                ok: true,
                state: buildMcpPublicState(),
                discovered: mcpStore.discoverNativeServers(),
              },
              {},
              req,
            );
            return;
          }
        }
      }
    } catch (err) {
      if (res.headersSent || res.writableEnded) {
        if (!res.destroyed) res.destroy();
        return;
      }
      const status = err.statusCode || 500;
      sendJson(res, status, {
        error: err.message || "Internal Server Error",
        ...(err.offline ? { offline: true, nodeId: err.nodeId } : {}),
      });
      return;
    }

    if (pathname.startsWith("/api/")) {
      sendJson(res, 404, { error: `Unknown API route: ${method} ${pathname}` });
      return;
    }

    if (method !== "GET" && method !== "HEAD") {
      sendJson(res, 405, { error: "Method not allowed" });
      return;
    }

    if (pathname === "/" || pathname === "/index.html") {
      servePublicFile(req, res, "index.html");
      return;
    }

    servePublicFile(req, res, pathname);
  });
  httpServerRef = server;

  function updateClientSubscription(client, nextSessionId, nextCwd, nextProvider = null) {
    releaseRemoteSub(client);
    const cleanInput = nextSessionId || null;
    const target = cleanInput
      ? threadStore.resolveTarget(cleanInput, nextProvider)
      : { threadId: null, activeSessionId: null, activeProvider: null, segmentIndex: 0 };
    const cleanNext = target.activeSessionId;
    const resolvedProvider = cleanNext
      ? target.activeProvider || registry.resolveProviderId(cleanNext, nextProvider)
      : null;
    if (
      client.threadId === target.threadId &&
      client.sessionId === cleanNext &&
      client.provider === resolvedProvider
    ) {
      return;
    }
    if (client.threadId) {
      client.diskMsgHashes?.delete(`local:${client.threadId}`);
    }
    if (client.sessionId) {
      client.diskMsgHashes?.delete(`local:${client.sessionId}`);
      transcriptWatcher.unsubscribe(client.sessionId);
      swarmWatcher.unsubscribe(client.sessionId);
    }
    client.threadId = target.threadId;
    client.sessionId = cleanNext;
    client.provider = resolvedProvider;
    client.segmentIndex = target.segmentIndex || 0;
    if (cleanNext && resolvedProvider === "agy") {
      const proj = resolveSessionProject({
        sessionId: target.threadId || cleanNext,
        cwd: nextCwd || target.thread?.cwd || "",
        provider: resolvedProvider,
      });
      transcriptWatcher.subscribe(cleanNext, proj.cwd);
      swarmWatcher.subscribe(cleanNext);
    }
  }

  function clearClientExtraSubs(client) {
    if (!client?.extraSubs?.size) return;
    for (const sub of client.extraSubs.values()) {
      if (sub?.sessionId) {
        transcriptWatcher.unsubscribe(sub.sessionId);
        swarmWatcher.unsubscribe(sub.sessionId);
      }
    }
    client.extraSubs.clear();
  }

  function addClientExtraSub(client, rawSessionId, nextCwd = "", nextProvider = null) {
    const cleanInput = rawSessionId ? String(rawSessionId) : "";
    if (!cleanInput || !client?.extraSubs) return;
    const target = threadStore.resolveTarget(cleanInput, nextProvider);
    const cleanNext = target.activeSessionId || cleanInput;
    const resolvedProvider = target.activeProvider || registry.resolveProviderId(cleanNext, nextProvider);
    const subKey = target.threadId || cleanInput;
    if (client.threadId === subKey && client.sessionId === cleanNext) return;
    const existing = client.extraSubs.get(subKey);
    if (existing && existing.sessionId === cleanNext && existing.provider === resolvedProvider) {
      return;
    }
    if (existing?.sessionId) {
      transcriptWatcher.unsubscribe(existing.sessionId);
      swarmWatcher.unsubscribe(existing.sessionId);
    }
    const entry = {
      threadId: subKey,
      sessionId: cleanNext,
      cwd: nextCwd || target.thread?.cwd || "",
      provider: resolvedProvider,
      segmentIndex: target.segmentIndex || 0,
    };
    client.extraSubs.set(subKey, entry);
    if (cleanNext && resolvedProvider === "agy") {
      const proj = resolveSessionProject({
        sessionId: subKey,
        cwd: entry.cwd,
        provider: resolvedProvider,
      });
      transcriptWatcher.subscribe(cleanNext, proj.cwd);
      swarmWatcher.subscribe(cleanNext);
    }
  }

  function removeClientExtraSub(client, rawSessionId) {
    const cleanInput = rawSessionId ? String(rawSessionId) : "";
    if (!cleanInput || !client?.extraSubs?.size) return;
    const target = threadStore.resolveTarget(cleanInput, null);
    const keys = new Set([cleanInput, target.threadId].filter(Boolean));
    for (const key of keys) {
      const existing = client.extraSubs.get(key);
      if (!existing) continue;
      client.extraSubs.delete(key);
      client.diskMsgHashes?.delete(`local:${key}`);
      if (existing.sessionId) {
        client.diskMsgHashes?.delete(`local:${existing.sessionId}`);
        transcriptWatcher.unsubscribe(existing.sessionId);
        swarmWatcher.unsubscribe(existing.sessionId);
      }
    }
  }

  function getClientSubscribedMatch(client, sessionId) {
    if (!client || !sessionId) return null;
    if (client.sessionId === sessionId || client.threadId === sessionId) {
      return {
        threadId: client.threadId || null,
        segmentIndex: client.segmentIndex || 0,
      };
    }
    if (client.extraSubs?.size) {
      for (const sub of client.extraSubs.values()) {
        if (sub.sessionId === sessionId || sub.threadId === sessionId) {
          return {
            threadId: sub.threadId || null,
            segmentIndex: sub.segmentIndex || 0,
          };
        }
      }
    }
    return null;
  }

  // WebSocket hub: /ws/acp, /ws/terminal, and /ws/node
  const wsHub = attachWebSocketServer(server, {
    authorize(req) {
      if (!isOriginAllowed(req)) {
        return { ok: false, status: 403, reason: "Origin Forbidden" };
      }
      const urlObj = new URL(req.url || "/", `http://${req.headers.host || `${host}:${port}`}`);
      if (spokeMode) {
        if (!verifyInternalRequest(req).authenticated) {
          return { ok: false, status: 401, reason: "Unauthorized" };
        }
        if (noTerminal && urlObj.pathname === "/ws/terminal") {
          return { ok: false, status: 403, reason: "Terminal Disabled" };
        }
        if (urlObj.pathname !== "/ws/acp" && urlObj.pathname !== "/ws/terminal") {
          return { ok: false, status: 404, reason: "Not Found" };
        }
        return { ok: true, pathname: urlObj.pathname, urlObj, sid: "spoke-internal" };
      }

      if (urlObj.pathname === "/ws/node") {
        const clientIp = getClientIp(req);
        const rl = nodeRateLimiter.check(clientIp);
        if (!rl.allowed) {
          return { ok: false, status: 429, reason: "Too Many Requests" };
        }
        const nodeAuth = nodeRegistry.verifyNodeRequest(req);
        if (!nodeAuth.authenticated) {
          nodeRateLimiter.recordFailure(clientIp);
          return { ok: false, status: 401, reason: "Unauthorized" };
        }
        nodeRateLimiter.reset(clientIp);
        return { ok: true, pathname: "/ws/node", urlObj, nodeId: nodeAuth.nodeId };
      }

      const authRes = auth.verifyRequest(req);
      if (!authRes.authenticated) {
        return { ok: false, status: 401, reason: "Unauthorized" };
      }
      if (authRes.authMethod === "api_key" && authRes.scope !== "full") {
        return { ok: false, status: 403, reason: "API key scope insufficient" };
      }
      if (urlObj.pathname !== "/ws/acp" && urlObj.pathname !== "/ws/terminal") {
        return { ok: false, status: 404, reason: "Not Found" };
      }
      return { ok: true, pathname: urlObj.pathname, urlObj, sid: authRes.sid };
    },
    onConnection(ws, _req, authInfo) {
      ws.on("error", () => {});
      if (authInfo.pathname === "/ws/node") {
        nodeRegistry.attachNodeSocket(authInfo.nodeId, ws);
        return;
      }
      if (authInfo.pathname === "/ws/acp") {
        const initSid = authInfo.urlObj.searchParams.get("sessionId") || null;
        const initCwd = authInfo.urlObj.searchParams.get("cwd") || "";
        const initProvider = authInfo.urlObj.searchParams.get("provider") || null;
        const notificationsOnly =
          !spokeMode && authInfo.urlObj.searchParams.get("mode") === "notifications";
        const deltas = authInfo.urlObj.searchParams.get("deltas") === "1";
        const client = {
          ws,
          sid: authInfo.sid,
          threadId: null,
          sessionId: null,
          provider: null,
          segmentIndex: 0,
          extraSubs: new Map(),
          remoteSub: null,
          multiNode: !spokeMode && authInfo.urlObj.searchParams.get("nodes") === "1",
          notificationsOnly,
          deltas,
          diskMsgHashes: new Map(),
        };
        acpClients.add(client);
        if (notificationsOnly) {
          ws.sendJson({
            type: "acp_status",
            mode: "notifications",
            status: { connected: Boolean(registry.getPrimaryStatus()?.connected) },
          });
        } else {
          const initNodeId =
            !spokeMode && nodeRegistry && initSid
              ? resolveTargetNodeId(null, authInfo.urlObj, { sessionId: initSid })
              : null;
          if (initNodeId && initSid) {
            acquireRemoteSub(client, initNodeId, initSid, initCwd, initProvider);
          } else {
            updateClientSubscription(client, initSid, initCwd, initProvider);
          }
          ws.sendJson({
            type: "acp_status",
            status: registry.getPrimaryStatus(),
            providers: registry.getProvidersStatusMap(),
            providerCatalogs:
              typeof registry.getCachedCatalogsMap === "function" ? registry.getCachedCatalogsMap() : {},
            agyCliUpdate: agyCliUpdater.getStatus(),
            server: serverInfo,
          });
        }

        ws.on("message", async (raw) => {
          let msg;
          try {
            msg = JSON.parse(String(raw));
          } catch {
            return;
          }
          if (!msg || typeof msg !== "object") return;
          if (msg.type === "set_options") {
            if (typeof msg.deltas === "boolean") {
              client.deltas = msg.deltas;
            }
          } else if (msg.type === "subscribe") {
            if (client.notificationsOnly) return;
            const subSid = msg.sessionId || null;
            const subNodeId =
              !spokeMode && nodeRegistry && subSid
                ? (typeof msg.nodeId === "string" && msg.nodeId.trim() && msg.nodeId.trim() !== "local"
                    ? msg.nodeId.trim()
                    : nodeRegistry.resolveSessionNode(subSid))
                : null;
            if (subNodeId && subSid) {
              updateClientSubscription(client, null, "", null);
              acquireRemoteSub(client, subNodeId, subSid, msg.cwd || "", msg.provider || null);
            } else {
              updateClientSubscription(
                client,
                subSid,
                msg.cwd || "",
                msg.provider || null,
              );
            }
          } else if (spokeMode && msg.type === "subscribe_add") {
            addClientExtraSub(client, msg.sessionId || null, msg.cwd || "", msg.provider || null);
          } else if (spokeMode && msg.type === "subscribe_remove") {
            removeClientExtraSub(client, msg.sessionId || null);
          } else if (msg.type === "cancel" && msg.sessionId) {
            const cancelNodeId =
              !spokeMode && nodeRegistry
                ? (typeof msg.nodeId === "string" && msg.nodeId.trim() && msg.nodeId.trim() !== "local"
                    ? msg.nodeId.trim()
                    : nodeRegistry.resolveSessionNode(msg.sessionId))
                : null;
            if (cancelNodeId) {
              nodeRegistry
                .forwardJsonRequest(cancelNodeId, {
                  method: "POST",
                  path: `/api/sessions/${encodeURIComponent(String(msg.sessionId))}/cancel`,
                })
                .catch(() => {});
              return;
            }
            const target = threadStore.resolveTarget(msg.sessionId, msg.provider || null);
            registry.cancelTurn(target.activeSessionId, target.activeProvider || msg.provider || null).catch(() => {});
          } else if (msg.type === "permission" && msg.requestId) {
            const scoped = !spokeMode && nodeRegistry ? parseNodeScopedId(msg.requestId) : null;
            if (scoped) {
              nodeRegistry
                .forwardJsonRequest(scoped.nodeId, {
                  method: "POST",
                  path: `/api/permissions/${encodeURIComponent(scoped.innerId)}`,
                  body: {
                    optionId: msg.optionId,
                    cancelled: Boolean(msg.cancelled),
                  },
                })
                .catch(() => {});
              return;
            }
            try {
              registry.resolvePermission(msg.requestId, {
                optionId: msg.optionId,
                cancelled: Boolean(msg.cancelled),
              });
            } catch {
              // Ignore
            }
          }
        });

        ws.on("close", () => {
          releaseRemoteSub(client);
          updateClientSubscription(client, null, "", null);
          clearClientExtraSubs(client);
          client.diskMsgHashes?.clear();
          acpClients.delete(client);
        });
        return;
      }

      if (authInfo.pathname === "/ws/terminal") {
        const termClient = { ws, sid: authInfo.sid, nodeId: "local" };
        terminalClients.add(termClient);
        const clampInt = (raw, min, max, fallback) => {
          const n = Math.round(Number(raw));
          return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
        };
        const cols = clampInt(authInfo.urlObj.searchParams.get("cols"), 20, 500, 100);
        const rows = clampInt(authInfo.urlObj.searchParams.get("rows"), 5, 500, 30);
        const rawCwd = authInfo.urlObj.searchParams.get("cwd") || "";
        const targetNodeId = !spokeMode && nodeRegistry ? resolveTargetNodeId(null, authInfo.urlObj) : null;

        if (targetNodeId) {
          termClient.nodeId = targetNodeId;
          let channel = null;
          try {
            channel = nodeRegistry.openRemoteTerminal(targetNodeId, ws, { cwd: rawCwd, cols, rows });
          } catch (err) {
            const wsCode = Number(
              err?.wsCode ||
                (err?.statusCode === 404 || err?.statusCode === 400
                  ? 4404
                  : err?.statusCode === 403
                    ? 4403
                    : 4503),
            );
            const errMsg = String(err?.message || "Remote terminal unavailable");
            try {
              ws.sendJson({ type: "error", code: wsCode, error: errMsg });
            } catch {
              // Ignore send failure
            }
            ws.close(wsCode, errMsg.slice(0, 120));
            terminalClients.delete(termClient);
            return;
          }

          ws.on("message", (raw) => {
            let msg;
            try {
              msg = JSON.parse(String(raw));
            } catch {
              return;
            }
            if (!msg || typeof msg !== "object") return;
            if (msg.type === "input") {
              const dataStr = typeof msg.data === "string" ? msg.data : String(msg.data || "");
              if (dataStr && dataStr.length <= 256 * 1024) {
                nodeRegistry.sendRemoteTerminalControl(targetNodeId, channel.channelId, "term_in", { data: dataStr });
              }
            } else if (msg.type === "resize") {
              nodeRegistry.sendRemoteTerminalControl(targetNodeId, channel.channelId, "term_resize", {
                cols: clampInt(msg.cols, 20, 500, 100),
                rows: clampInt(msg.rows, 5, 500, 30),
              });
            } else if (msg.type === "signal") {
              nodeRegistry.sendRemoteTerminalControl(targetNodeId, channel.channelId, "term_signal", {
                sig: String(msg.sig || "SIGINT"),
              });
            } else if (msg.type === "clear") {
              nodeRegistry.sendRemoteTerminalControl(targetNodeId, channel.channelId, "term_clear", {});
            } else if (msg.type === "restart") {
              nodeRegistry.sendRemoteTerminalControl(targetNodeId, channel.channelId, "term_restart", {});
            }
          });

          ws.on("close", () => {
            terminalClients.delete(termClient);
            nodeRegistry.closeRemoteTerminal(targetNodeId, channel.channelId);
          });
          return;
        }

        if (noTerminal) {
          const msgText = "Terminal is disabled on this node (--no-terminal)";
          try {
            ws.sendJson({ type: "error", code: 4403, error: msgText });
          } catch {
            // Ignore send failure
          }
          ws.close(4403, msgText);
          terminalClients.delete(termClient);
          return;
        }

        const cwd = rawCwd || currentConfig.defaultCwd;
        let ptySession;
        try {
          ptySession = terminals.getOrCreate(cwd, { cols, rows });
        } catch (err) {
          const wsCode = Number(err?.wsCode || (err?.statusCode === 429 ? 4429 : 4500));
          const errMsg = String(err?.message || "Failed to start terminal");
          try {
            ws.sendJson({ type: "error", code: wsCode, error: errMsg });
          } catch {
            // Ignore send failure
          }
          ws.close(wsCode, errMsg.slice(0, 120));
          terminalClients.delete(termClient);
          return;
        }
        ptySession.attach(ws, { cols, rows });

        ws.on("message", (raw) => {
          let msg;
          try {
            msg = JSON.parse(String(raw));
          } catch {
            return;
          }
          if (!msg || typeof msg !== "object") return;
          if (msg.type === "input") ptySession.write(msg.data || "");
          else if (msg.type === "resize") {
            ptySession.resize(clampInt(msg.cols, 20, 500, 100), clampInt(msg.rows, 5, 500, 30));
          } else if (msg.type === "signal") ptySession.signal(msg.sig || "SIGINT");
          else if (msg.type === "clear") ptySession.clearScrollback();
          else if (msg.type === "restart") ptySession.restart();
        });

        ws.on("close", () => {
          terminalClients.delete(termClient);
          ptySession.detach(ws);
        });
      }
    },
  });

  function hasAnyBusySession() {
    for (const bridge of registry.providers.values()) {
      if (typeof bridge?.hasBusySessions === "function" && bridge.hasBusySessions()) {
        return true;
      }
      if (!bridge?.loadedSessions?.values) continue;
      for (const s of bridge.loadedSessions.values()) {
        if (s?.busy) return true;
      }
    }
    return false;
  }

  async function getSpokeInventory() {
    let sessions = [];
    try {
      sessions = await listCollapsedSessions();
    } catch {
      sessions = [];
    }
    const projects = projectStore.listProjects(sessions);
    const workspaces = listWorkspaces(currentConfig, sessions, workspaceListOpts());
    const defaultParentDir = defaultParentDirLabel();

    const loadedSet = new Set();
    for (const s of sessions) {
      const tid = s?.sessionId ? String(s.sessionId) : "";
      if (!tid) continue;
      const target = threadStore.resolveTarget(tid, s.provider);
      const segSid = target?.activeSessionId || tid;
      const bridge = registry.getProvider?.(target?.activeProvider || s.provider || "agy");
      if (bridge?.loadedSessions?.has?.(segSid) || bridge?.getLoadedSession?.(segSid)) {
        loadedSet.add(tid);
        loadedSet.add(segSid);
      }
    }
    for (const bridge of registry.providers?.values?.() || []) {
      for (const sid of bridge?.loadedSessions?.keys?.() || []) {
        if (sid) loadedSet.add(String(sid));
      }
    }

    const cwdCandidates = [];
    const seenCwds = new Set();
    const pushCwd = (c) => {
      const clean = c ? String(c).trim() : "";
      if (!clean || seenCwds.has(clean)) return;
      seenCwds.add(clean);
      cwdCandidates.push(clean);
    };
    pushCwd(currentConfig.defaultCwd);
    for (const w of workspaces) {
      pushCwd(w?.cwd);
      if (cwdCandidates.length >= 6) break;
    }
    for (const s of sessions) {
      pushCwd(s?.cwd);
      if (cwdCandidates.length >= 10) break;
    }
    if (cwdCandidates.length === 0) cwdCandidates.push("");

    const skillCommands = [];
    const seenSkills = new Set();
    for (const c of cwdCandidates) {
      try {
        const found = discoverSkillCommands({
          cwd: c,
          homeDir: opts.homeDir,
          geminiRoot: opts.geminiRoot,
        });
        for (const cmd of found) {
          const key = `${cmd?.name || ""}:${cmd?.source || ""}:${cmd?.path || ""}`;
          if (seenSkills.has(key)) continue;
          seenSkills.add(key);
          skillCommands.push(cmd);
        }
      } catch {
        // Ignore spoke skill discovery errors
      }
    }

    return {
      sessions,
      projects,
      workspaces,
      defaultParentDir,
      homeDir: getLocalHomeDir(),
      pathSep: path.sep,
      skillCommands,
      loadedSessions: [...loadedSet],
    };
  }

  function applyHubSharedSettings(sharedSettings = {}) {
    if (!sharedSettings || typeof sharedSettings !== "object") {
      return toPublicConfig(currentConfig, configOpts);
    }
    const patch = {};
    for (const key of SHARED_SETTINGS_KEYS) {
      if (
        lockMachineConfig &&
        (key === "cliToolPermission" ||
          key === "useG1Credits" ||
          key === "disableTelemetry" ||
          key === "dangerouslySkipPermissions" ||
          key === "agyAutoUpdateIntervalHours")
      ) {
        continue;
      }
      if (Object.hasOwn(sharedSettings, key)) {
        patch[key] = sharedSettings[key];
      }
    }
    if (Object.keys(patch).length > 0) {
      const prevSkip = Boolean(currentConfig.dangerouslySkipPermissions);
      const prevDisableTelemetry = Boolean(currentConfig.disableTelemetry);
      currentConfig = saveConfig(patch, configOpts);
      agyCliUpdater.syncSchedule();
      const nextSkip = Boolean(currentConfig.dangerouslySkipPermissions);
      const nextDisableTelemetry = Boolean(currentConfig.disableTelemetry);
      if (!lockMachineConfig) {
        const cliSync = syncCliSettingsFile(currentConfig, configOpts);
        if (cliSync.changed || nextSkip !== prevSkip || nextDisableTelemetry !== prevDisableTelemetry) {
          void registry
            .restartIfNeeded(currentConfig, {
              forceAgyRestart: Boolean(cliSync.changed),
              deferIfBusy: true,
            })
            .catch(() => {});
        }
      }
    }
    return toPublicConfig(currentConfig, configOpts);
  }

  async function applyHubMachineConfig(patch = {}) {
    if (lockMachineConfig) {
      const err = new Error("Machine config is locked on this spoke (--lock-machine-config)");
      err.statusCode = 403;
      throw err;
    }
    const cleanPatch = {};
    if (patch && typeof patch === "object") {
      for (const key of ["agyBin", "opencodeBin", "opencodeEnabled", "defaultCwd", "sandbox"]) {
        if (Object.hasOwn(patch, key)) {
          cleanPatch[key] = patch[key];
        }
      }
    }
    if (Object.keys(cleanPatch).length > 0) {
      currentConfig = saveConfig(cleanPatch, configOpts);
      await registry.restartIfNeeded(currentConfig, { deferIfBusy: true }).catch(() => {});
    }
    return {
      agyBin: currentConfig.agyBin || "",
      opencodeBin: currentConfig.opencodeBin || "",
      opencodeEnabled: Boolean(currentConfig.opencodeEnabled),
      opencodeDetected: isExecutableFile(resolveOpenCodeBinary(currentConfig.opencodeBin)),
      defaultCwd: currentConfig.defaultCwd || "",
      sandbox: Boolean(currentConfig.sandbox),
    };
  }

  let bootSnapshotTimer = null;
  let retentionTimer = null;
  if (!spokeMode && !opts.disableBootSnapshot) {
    bootSnapshotTimer = setTimeout(() => {
      try {
        rawUsageStore.refresh();
      } catch {
        // Ignore best-effort startup ledger snapshot error
      }
    }, 1500);
    bootSnapshotTimer.unref?.();
  }
  if (!spokeMode && !opts.disableRetentionTimer) {
    retentionTimer = setInterval(async () => {
      if (serverShuttingDown) return;
      const hasAutoArchive = Number(currentConfig.autoArchiveDays || 0) > 0;
      const hasScratch = Number(currentConfig.scratchRetentionDays || 0) > 0;
      const hasClean = Number(currentConfig.chatCleanRetentionDays || 0) > 0;
      if (!hasAutoArchive && !hasScratch && !hasClean) return;
      try {
        const sessions = await listCollapsedSessions();
        const { busySessionIds, loadedSessionIds } = collectBusyAndLoadedIds();
        if (hasAutoArchive) {
          applyAutoArchive({
            sessions,
            chatMetaStore,
            threadStore,
            busySessionIds,
            autoArchiveDays: currentConfig.autoArchiveDays,
          });
        }
        if (hasScratch || hasClean) {
          await runStorageCleanup({
            geminiRoot: opts.geminiRoot,
            projectsDir: opts.projectsDir,
            configDir: configOpts.configDir,
            homeDir: opts.homeDir,
            config: currentConfig,
            stateStore,
            usageStore: rawUsageStore,
            registry,
            sessions: await listCollapsedSessions(),
            chatMetaStore,
            threadStore,
            busySessionIds,
            loadedSessionIds,
            agyBin: currentConfig.agyBin,
            execFileFn: opts.execFileFn,
            options: { dryRun: false },
          });
        }
      } catch {
        // Ignore non-fatal periodic retention sweep failure
      }
    }, 6 * 3600 * 1000);
    retentionTimer.unref?.();
  }

  async function shutdown() {
    serverShuttingDown = true;
    runManager?.shutdown?.();
    agyCliUpdater.stop();
    if (bootSnapshotTimer) {
      clearTimeout(bootSnapshotTimer);
      bootSnapshotTimer = null;
    }
    if (retentionTimer) {
      clearInterval(retentionTimer);
      retentionTimer = null;
    }
    clearAllTitleWatches();
    transcriptWatcher.closeAll();
    swarmWatcher.closeAll();
    customizationsWatcher?.close?.();
    customizationsWatcher = null;
    nodeRegistry?.closeAll();
    wsHub.closeAll();
    mcpGateway.revokeAll();
    terminalClients.clear();
    terminals.shutdownAll();
    await registry.shutdownAll();
    await new Promise((resolve) => server.close(() => resolve()));
    try {
      stateStore?.close?.();
    } catch {
      // Ignore SQLite close error during teardown
    }
  }

  async function restartAcpProviders({ provider = "all", force = false } = {}) {
    const cleanProv = provider === "agy" || provider === "opencode" ? provider : "all";
    await registry.restartIfNeeded(currentConfig, {
      provider: cleanProv,
      force: true,
      deferIfBusy: !force,
    });
    return {
      ok: true,
      provider: cleanProv,
      acp: registry.getPrimaryStatus(),
      providers: registry.getProvidersStatusMap(),
    };
  }

  return {
    server,
    acp,
    registry,
    auth,
    stateStore,
    nodeRegistry,
    agyCliUpdater,
    getAgyCliUpdateStatus: () => agyCliUpdater.getStatus(),
    triggerAgyCliUpdate: (p) => agyCliUpdater.checkAndUpdate(p),
    terminals,
    usageStore,
    liveQuotaStore,
    threadStore,
    mcpStore,
    mcpOAuth,
    mcpGateway,
    runManager,
    getSpokeInventory,
    hasAnyBusySession,
    restartAcpProviders,
    getDefaultTerminalCwd: () => currentConfig.defaultCwd || os.homedir(),
    applyHubSharedSettings,
    applyHubMachineConfig,
    shutdown,
  };
}

async function runSetPasswordCli() {
  const auth = new AuthStore();
  let newPw = "";
  if (!process.stdin.isTTY) {
    newPw = fs.readFileSync(0, "utf8").trimEnd();
  } else {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    newPw = await new Promise((resolve) => {
      rl.question("New AgyRemote access password (min 4 chars): ", (ans) => {
        rl.close();
        resolve(ans.trim());
      });
    });
  }
  auth.setPasswordDirect(newPw);
  console.log(`Updated password in ${auth.authPath} and invalidated previous sessions.`);
}

async function main() {
  const cliArgs = process.argv.slice(2);
  if (cliArgs.includes("--set-password")) {
    await runSetPasswordCli();
    return;
  }
  if (cliArgs.includes("--pair")) {
    const res = await runPairCli(cliArgs, { appVersion: APP_VERSION });
    console.log(`Paired node "${res.label}" (${res.nodeId}) with ${res.hubUrl}. Saved to ${res.spokePath}`);
    console.log(
      "Next time, just run: node server.js --spoke  (re-running this command also reconnects with saved credentials).",
    );
    return;
  }
  if (cliArgs.includes("--install-autostart")) {
    const res = installSpokeAutostart({
      argv: cliArgs,
      scriptPath: fileURLToPath(import.meta.url),
    });
    for (const w of res.warnings || []) console.warn(`Autostart warning: ${w}`);
    console.log(
      `Installed AgyRemote spoke autostart (${res.backend}${res.targetPath ? `: ${res.targetPath}` : res.taskName ? `: ${res.taskName}` : ""}).`,
    );
    if (res.logFile) console.log(`Spoke log file: ${res.logFile}`);
    return;
  }
  if (cliArgs.includes("--uninstall-autostart")) {
    const res = uninstallSpokeAutostart();
    console.log(
      `Removed AgyRemote spoke autostart (${res.backend}${res.targetPath ? `: ${res.targetPath}` : res.taskName ? `: ${res.taskName}` : ""}).`,
    );
    return;
  }
  if (cliArgs.includes("--spoke")) {
    await runSpokeCli(cliArgs, { createServerFn: createAppServer, appVersion: APP_VERSION });
    return;
  }

  const host = process.env.HOST || "127.0.0.1";
  const port = Number(process.env.PORT || 5003);
  const { server, registry, shutdown } = createAppServer({
    host,
    port,
    noTerminal: cliArgs.includes("--no-terminal"),
  });

  // Warm up enabled ACP providers in background so HTTP binds immediately
  registry.ensureStartedAll().then((results) => {
    for (const r of results) {
      if (r.status === "rejected") {
        console.error(`ACP startup warning: ${r.reason?.message || r.reason}`);
      }
    }
  }).catch((err) => {
    console.error(`ACP startup warning: ${err.message}`);
  });
  registry.getProvider("agy")?.refreshCliModelsCatalog?.().catch(() => {});

  server.listen(port, host, () => {
    console.log(`AgyRemote listening at http://${host}:${port}`);
  });

  let exiting = false;
  const onSignal = async () => {
    if (exiting) return;
    exiting = true;
    await shutdown();
    process.exit(0);
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
}

const isEntrypoint = (() => {
  if (!process.argv[1]) return false;
  try {
    const real = fs.realpathSync.native || fs.realpathSync;
    const argPath = real(process.argv[1]);
    const selfPath = real(fileURLToPath(import.meta.url));
    if (process.platform === "win32") {
      return argPath.toLowerCase() === selfPath.toLowerCase();
    }
    return argPath === selfPath;
  } catch {
    return false;
  }
})();

if (isEntrypoint) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
