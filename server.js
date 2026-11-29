import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import {
  AuthStore,
  LoginRateLimiter,
  SESSION_TTL_SECONDS,
  buildSessionCookie,
  getClientIp,
  isOriginAllowed,
} from "./lib/auth.js";
import { AcpBridge } from "./lib/acp_bridge.js";
import { handleProxyRequest, listLocalListeners } from "./lib/browser_proxy.js";
import { ChatMetaStore } from "./lib/chat_meta.js";
import {
  expandHome,
  loadConfig,
  resetConfig,
  saveConfig,
  toPublicConfig,
} from "./lib/config.js";
import { getQuotaSnapshot, syncQuotaSnapshot } from "./lib/quota.js";
import { AntigravityProjectStore } from "./lib/projects.js";
import { DEFAULT_PAGE_LIMIT } from "./lib/model_state.js";
import { readSwarmState, SwarmWatcher } from "./lib/swarm.js";
import { readTranscriptPageFromDisk } from "./lib/transcript_reader.js";
import { TranscriptWatcher } from "./lib/transcript_watcher.js";
import { TerminalManager } from "./lib/terminal.js";
import {
  getEnvironmentInfo,
  getFileTree,
  getGitChanges,
  listWorkspaces,
  readWorkspaceFile,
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
const PROMPT_BODY_LIMIT = 10 * 1024 * 1024;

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

function servePublicFile(res, relFile) {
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
  fs.readFile(resolved, (err, content) => {
    if (err) {
      res.writeHead(err.code === "ENOENT" ? 404 : 500, {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(err.code === "ENOENT" ? "Not Found" : "Internal Server Error");
      return;
    }
    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
      "Content-Length": content.length,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(content);
  });
}

export function createAppServer(opts = {}) {
  const host = opts.host || process.env.HOST || "127.0.0.1";
  const port = opts.port !== undefined ? Number(opts.port) : Number(process.env.PORT || 5003);
  const configOpts = opts.configDir ? { configDir: opts.configDir } : {};

  let currentConfig = loadConfig(configOpts);
  const auth = opts.auth || new AuthStore({ ...configOpts, authPath: opts.authPath });
  const chatMetaStore = opts.chatMetaStore || new ChatMetaStore({ ...configOpts, metaPath: opts.metaPath });
  const projectStore =
    opts.projectStore ||
    new AntigravityProjectStore({
      geminiRoot: opts.geminiRoot,
      projectsDir: opts.projectsDir,
    });
  const rateLimiter = new LoginRateLimiter();
  const acp = opts.acpBridge || new AcpBridge(() => currentConfig);
  const terminals = opts.terminalManager || new TerminalManager();
  const transcriptWatcher = opts.transcriptWatcher || new TranscriptWatcher();
  const swarmWatcher = opts.swarmWatcher || new SwarmWatcher({ geminiRoot: opts.geminiRoot });
  const acpClients = new Set();
  const serverInfo = {
    version: APP_VERSION,
    startedAt: new Date().toISOString(),
    pid: process.pid,
  };

  function applyChatMetaToSession(s) {
    if (!s || !s.sessionId) return s;
    const meta = chatMetaStore.get(s.sessionId);
    const proj = projectStore.resolveForSession(s);
    return {
      ...s,
      cwd: proj.cwd,
      projectId: proj.projectId,
      projectName: proj.projectName,
      projectKey: proj.projectKey,
      projectCwd: proj.projectCwd,
      projectWorkspacePaths: proj.projectWorkspacePaths,
      acpTitle: s.acpTitle || s.title,
      title: meta.customTitle || s.title,
      hasCustomTitle: Boolean(meta.customTitle),
      archived: Boolean(meta.archived),
      archivedAt: meta.archivedAt || null,
    };
  }

  acp.on("session_event", (evt) => {
    for (const client of acpClients) {
      if (client.ws.closed) continue;
      client.ws.sendJson(evt);
    }
  });

  transcriptWatcher.on("disk_update", ({ sessionId, page }) => {
    // Live streaming ACP turn owns main text/tool stream, but sync mid-turn compactions & usage from disk
    const liveSess = acp.getLoadedSession(sessionId);
    if (liveSess?.busy) {
      acp.syncLiveDiskProgress(sessionId, page);
      return;
    }
    acp.syncTranscriptFromDiskPage(sessionId, page);
    const resolvedModelState =
      liveSess?.modelState ||
      acp.chatModelStore.resolve(sessionId, page?.modelHints || null, {
        defaultCfg: currentConfig,
      });
    const meta = chatMetaStore.get(sessionId);
    const proj = projectStore.resolveForSession({ sessionId, cwd: page?.cwd || "" });
    const enrichedPage = page
      ? {
          ...page,
          cwd: proj.cwd,
          projectId: proj.projectId,
          projectName: proj.projectName,
          projectKey: proj.projectKey,
          projectCwd: proj.projectCwd,
          projectWorkspacePaths: proj.projectWorkspacePaths,
          title: meta.customTitle || page.title,
          hasCustomTitle: Boolean(meta.customTitle),
          archived: Boolean(meta.archived),
          archivedAt: meta.archivedAt || null,
          modelState: resolvedModelState,
        }
      : page;
    for (const client of acpClients) {
      if (client.ws.closed) continue;
      if (client.sessionId === sessionId) {
        client.ws.sendJson({ type: "disk_update", sessionId, page: enrichedPage });
      }
    }
  });

  acp.on("status", (status) => {
    for (const client of acpClients) {
      if (!client.ws.closed) {
        client.ws.sendJson({ type: "acp_status", status, server: serverInfo });
      }
    }
  });

  swarmWatcher.on("swarm_update", ({ sessionId, swarm }) => {
    for (const client of acpClients) {
      if (client.ws.closed) continue;
      if (client.sessionId === sessionId) {
        client.ws.sendJson({ type: "swarm_update", sessionId, swarm });
      }
    }
  });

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
        acp: acp.getStatus(),
      });
      return;
    }

    if (method === "GET" && pathname === "/login") {
      if (auth.verifyRequest(req).authenticated) {
        sendRedirect(res, "/");
        return;
      }
      servePublicFile(res, "login.html");
      return;
    }

    if (pathname.startsWith("/api/") && !["GET", "HEAD"].includes(method)) {
      if (!isOriginAllowed(req)) {
        sendJson(res, 403, { error: "Origin not allowed" });
        return;
      }
    }

    if (method === "POST" && pathname === "/api/login") {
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
      const ct = (req.headers["content-type"] || "").toLowerCase();
      if (ct.includes("application/x-www-form-urlencoded")) {
        password = new URLSearchParams(rawBody).get("password") ?? "";
      } else {
        try {
          const parsed = JSON.parse(rawBody || "{}");
          password = typeof parsed?.password === "string" ? parsed.password : "";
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
      const sess = auth.createSession({
        ip: clientIp,
        userAgent: req.headers["user-agent"] || "",
      });
      const cookie = buildSessionCookie(sess.token, SESSION_TTL_SECONDS, req);
      sendJson(
        res,
        200,
        { ok: true, usingDefaultPassword: auth.usingDefaultPassword() },
        { "Set-Cookie": cookie },
      );
      return;
    }

    const authRes = auth.verifyRequest(req);

    if (method === "POST" && pathname === "/api/logout") {
      if (authRes.authenticated && authRes.sid) {
        auth.revokeSession(authRes.sid);
      }
      const clearCookie = buildSessionCookie("", 0, req);
      sendJson(res, 200, { ok: true }, { "Set-Cookie": clearCookie });
      return;
    }

    if (!authRes.authenticated) {
      const accept = (req.headers.accept || "").toLowerCase();
      const isHtmlEntry =
        pathname === "/" ||
        pathname === "/index.html" ||
        (!pathname.startsWith("/api/") && !path.extname(pathname) && accept.includes("text/html"));

      if (isHtmlEntry) {
        sendRedirect(res, "/login");
        return;
      }
      if (pathname.startsWith("/api/")) {
        sendJson(res, 401, { error: "Authentication required" });
        return;
      }
      res.writeHead(401, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
      res.end("Unauthorized");
      return;
    }

    // Authenticated Loopback Browser Proxy: /api/proxy/:port(/*)?
    const proxyMatch = /^\/api\/proxy\/(\d+)(\/.*)?$/.exec(pathname);
    if (proxyMatch) {
      const targetPort = proxyMatch[1];
      const restPath = `${proxyMatch[2] || "/"}${urlObj.search || ""}`;
      handleProxyRequest(req, res, targetPort, restPath, effectivePort);
      return;
    }

    try {
      // Bootstrap & Session routes
      if (method === "GET" && pathname === "/api/bootstrap") {
        let sessions = [];
        try {
          sessions = (await acp.listSessions()).map(applyChatMetaToSession);
        } catch {
          sessions = [];
        }
        const workspaces = listWorkspaces(currentConfig, sessions);
        const projects = projectStore.listProjects(sessions);
        sendJson(
          res,
          200,
          {
            version: APP_VERSION,
            server: serverInfo,
            bindAddr: `${host}:${effectivePort}`,
            acp: acp.getStatus(),
            usingDefaultPassword: auth.usingDefaultPassword(),
            currentSessionSid: authRes.sid,
            settings: toPublicConfig(currentConfig),
            workspaces,
            projects,
            sessions,
          },
          {},
          req,
        );
        return;
      }

      if (method === "GET" && pathname === "/api/sessions") {
        const sessions = (await acp.listSessions()).map(applyChatMetaToSession);
        const projects = projectStore.listProjects(sessions);
        sendJson(res, 200, { sessions, projects });
        return;
      }

      const sessMetaMatch = /^\/api\/sessions\/([^/]+)\/meta$/.exec(pathname);
      if (sessMetaMatch && method === "PATCH") {
        const sessionId = decodeURIComponent(sessMetaMatch[1]);
        const body = await readJsonBody(req);
        const meta = chatMetaStore.update(sessionId, body);
        if (meta.customTitle) {
          acp.setSessionLocalTitle(sessionId, meta.customTitle);
        }
        for (const client of acpClients) {
          if (!client.ws.closed) {
            client.ws.sendJson({ type: "session_meta_updated", sessionId, meta });
          }
        }
        sendJson(res, 200, { ok: true, sessionId, meta });
        return;
      }

      if (method === "POST" && pathname === "/api/sessions") {
        const body = await readJsonBody(req);
        const rawCwd = typeof body.cwd === "string" && body.cwd.trim() ? expandHome(body.cwd) : undefined;
        const rawExtraDirs = Array.isArray(body.additionalDirectories)
          ? body.additionalDirectories
              .filter((d) => typeof d === "string" && d.trim())
              .map((d) => expandHome(d))
          : undefined;
        const session = await acp.createSession({
          cwd: rawCwd,
          additionalDirectories: rawExtraDirs,
          model: body.model,
          effort: body.effort,
          mode: body.mode,
          modelState: body.modelState,
        });
        sendJson(res, 201, applyChatMetaToSession(session));
        return;
      }

      const sessHistoryMatch = /^\/api\/sessions\/([^/]+)\/history$/.exec(pathname);
      if (sessHistoryMatch && method === "GET") {
        const sessionId = decodeURIComponent(sessHistoryMatch[1]);
        const rawCwd = urlObj.searchParams.get("cwd") || "";
        const proj = projectStore.resolveForSession({ sessionId, cwd: rawCwd });
        const cwd = proj.cwd;
        const limit = Number(urlObj.searchParams.get("limit") || DEFAULT_PAGE_LIMIT);
        const before = urlObj.searchParams.get("before");
        const hasBefore = before !== null && before !== "";

        if (!hasBefore) {
          const memPage = acp.getSessionPage(sessionId, { limit });
          if (memPage) {
            sendJson(
              res,
              200,
              applyChatMetaToSession({
                source: "memory",
                hasDiskHistory: true,
                ...memPage,
              }),
              {},
              req,
            );
            return;
          }
        }

        const diskPage = readTranscriptPageFromDisk(sessionId, { cwd, limit, before });
        if (diskPage) {
          const loaded = acp.getLoadedSession(sessionId);
          const modelState =
            loaded?.modelState ||
            acp.chatModelStore.resolve(sessionId, diskPage.modelHints || null, {
              defaultCfg: currentConfig,
            });
          sendJson(
            res,
            200,
            applyChatMetaToSession({
              ...diskPage,
              acpAttached: Boolean(loaded),
              modelState,
              awaitingProceed: Boolean(loaded?.awaitingProceed),
            }),
            {},
            req,
          );
          return;
        }

        const loadedMissing = acp.getLoadedSession(sessionId);
        const missingModelState =
          loadedMissing?.modelState ||
          acp.chatModelStore.resolve(sessionId, null, { defaultCfg: currentConfig });
        sendJson(
          res,
          200,
          applyChatMetaToSession({
            source: "missing",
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
            awaitingProceed: Boolean(loadedMissing?.awaitingProceed),
          }),
        );
        return;
      }

      const swarmMatch = /^\/api\/sessions\/([^/]+)\/swarm$/.exec(pathname);
      if (swarmMatch && method === "GET") {
        const sessionId = decodeURIComponent(swarmMatch[1]);
        const swarm = readSwarmState(sessionId, { geminiRoot: opts.geminiRoot });
        sendJson(res, 200, swarm, {}, req);
        return;
      }

      const sessMatch = /^\/api\/sessions\/([^/]+)\/(resume|load|config|model-state|proceed|prompt|cancel|close)$/.exec(pathname);
      if (sessMatch && method === "POST") {
        const sessionId = decodeURIComponent(sessMatch[1]);
        const action = sessMatch[2];
        if (action === "resume") {
          const body = await readJsonBody(req);
          const meta = await acp.resumeSession({
            sessionId,
            cwd: body.cwd,
          });
          sendJson(res, 200, applyChatMetaToSession(meta));
          return;
        }
        if (action === "load") {
          const body = await readJsonBody(req);
          const session = await acp.loadSession({
            sessionId,
            cwd: body.cwd,
            force: Boolean(body.force),
            limit: Number(body.limit || DEFAULT_PAGE_LIMIT),
          });
          sendJson(res, 200, applyChatMetaToSession(session), {}, req);
          return;
        }
        if (action === "config") {
          const body = await readJsonBody(req);
          const result = await acp.setConfigOption(sessionId, body.configId, body.value);
          sendJson(res, 200, result);
          return;
        }
        if (action === "model-state") {
          const body = await readJsonBody(req);
          const result = await acp.setSessionModelState(sessionId, body);
          sendJson(res, 200, result);
          return;
        }
        if (action === "proceed") {
          const body = await readJsonBody(req);
          const result = await acp.proceedWithExecutor(sessionId, { cwd: body.cwd });
          sendJson(res, 202, result);
          return;
        }
        if (action === "prompt") {
          const body = await readJsonBody(req, PROMPT_BODY_LIMIT);
          const result = await acp.sendPrompt(sessionId, {
            text: body.text || "",
            attachments: Array.isArray(body.attachments) ? body.attachments : [],
            forcePhase: body.forcePhase || null,
          });
          sendJson(res, 202, result);
          return;
        }
        if (action === "cancel") {
          const result = await acp.cancelTurn(sessionId);
          sendJson(res, 200, result);
          return;
        }
        if (action === "close") {
          const result = await acp.closeSession(sessionId);
          sendJson(res, 200, result);
          return;
        }
      }

      const permMatch = /^\/api\/permissions\/([^/]+)$/.exec(pathname);
      if (permMatch && method === "POST") {
        const body = await readJsonBody(req);
        const result = acp.resolvePermission(decodeURIComponent(permMatch[1]), {
          optionId: body.optionId,
          cancelled: Boolean(body.cancelled),
        });
        sendJson(res, 200, result);
        return;
      }

      const qMatch = /^\/api\/questions\/([^/]+)$/.exec(pathname);
      if (qMatch && method === "POST") {
        const body = await readJsonBody(req);
        const result = acp.resolveQuestion(decodeURIComponent(qMatch[1]), {
          answers: body.answers,
          cancelled: Boolean(body.cancelled),
        });
        sendJson(res, 200, result);
        return;
      }

      // Quota (QuotaTracker HTTP API only)
      if (method === "GET" && pathname === "/api/quota") {
        const snap = await getQuotaSnapshot(currentConfig);
        sendJson(res, 200, snap);
        return;
      }
      if (method === "POST" && pathname === "/api/quota/sync") {
        const snap = await syncQuotaSnapshot(currentConfig);
        sendJson(res, 200, snap);
        return;
      }

      // Workspace inspection routes
      if (method === "GET" && pathname === "/api/workspace/environment") {
        const sessionId = urlObj.searchParams.get("sessionId") || "";
        const hasCwdParam = urlObj.searchParams.has("cwd");
        const rawCwd = urlObj.searchParams.get("cwd") || "";
        let effectiveCwd = hasCwdParam ? rawCwd : currentConfig.defaultCwd;
        let projectLabel = "";
        let noWorkspace = hasCwdParam && !rawCwd;
        if (sessionId) {
          const proj = projectStore.resolveForSession({ sessionId, cwd: rawCwd });
          effectiveCwd = hasCwdParam ? rawCwd : proj.cwd;
          projectLabel = proj.projectName || (proj.projectKey === "__unassigned__" ? "Unassigned" : "");
          noWorkspace = !effectiveCwd;
        }
        const env = await getEnvironmentInfo({
          sessionId,
          cwd: effectiveCwd,
          noWorkspace,
          projectLabel,
          acpStatus: acp.getStatus(),
          session: acp.getLoadedSession(sessionId),
          cfg: currentConfig,
          serverInfo,
        });
        sendJson(res, 200, env);
        return;
      }

      if (method === "GET" && pathname === "/api/workspace/changes") {
        const hasCwdParam = urlObj.searchParams.has("cwd");
        const rawCwd = urlObj.searchParams.get("cwd") || "";
        if (hasCwdParam && !rawCwd) {
          sendJson(res, 200, { isGitRepo: false, noWorkspace: true, branch: null, files: [] });
          return;
        }
        const cwd = rawCwd || currentConfig.defaultCwd;
        const changes = await getGitChanges(cwd);
        sendJson(res, 200, changes);
        return;
      }

      if (method === "GET" && pathname === "/api/workspace/tree") {
        const hasCwdParam = urlObj.searchParams.has("cwd");
        const cwd = hasCwdParam ? urlObj.searchParams.get("cwd") || "" : currentConfig.defaultCwd;
        const sessionId = urlObj.searchParams.get("sessionId") || "";
        const relDir = urlObj.searchParams.get("path") || "";
        const tree = await getFileTree(cwd, sessionId, relDir);
        sendJson(res, 200, tree);
        return;
      }

      if (method === "GET" && pathname === "/api/workspace/file") {
        const hasCwdParam = urlObj.searchParams.has("cwd");
        const cwd = hasCwdParam ? urlObj.searchParams.get("cwd") || "" : currentConfig.defaultCwd;
        const sessionId = urlObj.searchParams.get("sessionId") || "";
        const relPath = urlObj.searchParams.get("path") || "";
        const source = urlObj.searchParams.get("source") || "workspace";
        const fileData = readWorkspaceFile(cwd, sessionId, relPath, source);
        sendJson(res, 200, fileData);
        return;
      }

      if (method === "GET" && pathname === "/api/browser/listeners") {
        sendJson(res, 200, { listeners: listLocalListeners(effectivePort) });
        return;
      }

      // Settings routes
      if (method === "GET" && pathname === "/api/settings") {
        sendJson(res, 200, {
          ...toPublicConfig(currentConfig),
          usingDefaultPassword: auth.usingDefaultPassword(),
          bindAddr: `${host}:${effectivePort}`,
        });
        return;
      }

      if (method === "PUT" && pathname === "/api/settings") {
        const body = await readJsonBody(req);
        currentConfig = saveConfig(body, configOpts);
        await acp.restartIfNeeded(currentConfig).catch(() => {});
        sendJson(res, 200, {
          ...toPublicConfig(currentConfig),
          usingDefaultPassword: auth.usingDefaultPassword(),
          bindAddr: `${host}:${effectivePort}`,
          acp: acp.getStatus(),
        });
        return;
      }

      if (method === "POST" && pathname === "/api/settings/reset") {
        currentConfig = resetConfig(configOpts);
        await acp.restartIfNeeded(currentConfig).catch(() => {});
        sendJson(res, 200, {
          ...toPublicConfig(currentConfig),
          usingDefaultPassword: auth.usingDefaultPassword(),
          bindAddr: `${host}:${effectivePort}`,
          acp: acp.getStatus(),
        });
        return;
      }

      // Security & Auth session routes
      if (method === "POST" && pathname === "/api/auth/password") {
        const body = await readJsonBody(req, AUTH_BODY_LIMIT);
        const result = auth.rotatePassword(body.currentPassword, body.newPassword, authRes.sid);
        for (const client of acpClients) {
          if (client.sid && client.sid !== authRes.sid && !client.ws.closed) {
            client.ws.close(4401, "Session revoked");
          }
        }
        const headers = {};
        if (result.refreshed) {
          headers["Set-Cookie"] = buildSessionCookie(result.refreshed.token, SESSION_TTL_SECONDS, req);
        }
        sendJson(res, 200, { ok: true, usingDefaultPassword: false }, headers);
        return;
      }

      if (method === "GET" && pathname === "/api/auth/sessions") {
        sendJson(res, 200, { sessions: auth.listSessions(authRes.sid) });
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
        for (const client of acpClients) {
          if (client.sid === targetSid && !client.ws.closed) {
            client.ws.close(4401, "Session revoked");
          }
        }
        sendJson(res, 200, { ok: true, revokedCurrent: targetSid === authRes.sid });
        return;
      }
    } catch (err) {
      const status = err.statusCode || 500;
      sendJson(res, status, { error: err.message || "Internal Server Error" });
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
      servePublicFile(res, "index.html");
      return;
    }

    servePublicFile(res, pathname);
  });

  function updateClientSubscription(client, nextSessionId, nextCwd) {
    const cleanNext = nextSessionId || null;
    if (client.sessionId === cleanNext) return;
    if (client.sessionId) {
      transcriptWatcher.unsubscribe(client.sessionId);
      swarmWatcher.unsubscribe(client.sessionId);
    }
    client.sessionId = cleanNext;
    if (cleanNext) {
      const proj = projectStore.resolveForSession({ sessionId: cleanNext, cwd: nextCwd || "" });
      transcriptWatcher.subscribe(cleanNext, proj.cwd);
      swarmWatcher.subscribe(cleanNext);
    }
  }

  // WebSocket hub: /ws/acp and /ws/terminal
  const wsHub = attachWebSocketServer(server, {
    authorize(req) {
      if (!isOriginAllowed(req)) {
        return { ok: false, status: 403, reason: "Origin Forbidden" };
      }
      const authRes = auth.verifyRequest(req);
      if (!authRes.authenticated) {
        return { ok: false, status: 401, reason: "Unauthorized" };
      }
      const urlObj = new URL(req.url || "/", `http://${req.headers.host || `${host}:${port}`}`);
      if (urlObj.pathname !== "/ws/acp" && urlObj.pathname !== "/ws/terminal") {
        return { ok: false, status: 404, reason: "Not Found" };
      }
      return { ok: true, pathname: urlObj.pathname, urlObj, sid: authRes.sid };
    },
    onConnection(ws, _req, authInfo) {
      ws.on("error", () => {});
      if (authInfo.pathname === "/ws/acp") {
        const initSid = authInfo.urlObj.searchParams.get("sessionId") || null;
        const initCwd = authInfo.urlObj.searchParams.get("cwd") || "";
        const client = { ws, sid: authInfo.sid, sessionId: null };
        acpClients.add(client);
        updateClientSubscription(client, initSid, initCwd);
        ws.sendJson({ type: "acp_status", status: acp.getStatus(), server: serverInfo });

        ws.on("message", async (raw) => {
          let msg;
          try {
            msg = JSON.parse(String(raw));
          } catch {
            return;
          }
          if (!msg || typeof msg !== "object") return;
          if (msg.type === "subscribe") {
            updateClientSubscription(client, msg.sessionId || null, msg.cwd || "");
          } else if (msg.type === "cancel" && msg.sessionId) {
            acp.cancelTurn(msg.sessionId).catch(() => {});
          } else if (msg.type === "permission" && msg.requestId) {
            try {
              acp.resolvePermission(msg.requestId, {
                optionId: msg.optionId,
                cancelled: Boolean(msg.cancelled),
              });
            } catch {
              // Ignore
            }
          }
        });

        ws.on("close", () => {
          updateClientSubscription(client, null, "");
          acpClients.delete(client);
        });
        return;
      }

      if (authInfo.pathname === "/ws/terminal") {
        const cwd = authInfo.urlObj.searchParams.get("cwd") || currentConfig.defaultCwd;
        const cols = Number(authInfo.urlObj.searchParams.get("cols") || 100);
        const rows = Number(authInfo.urlObj.searchParams.get("rows") || 30);
        const ptySession = terminals.getOrCreate(cwd, { cols, rows });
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
          else if (msg.type === "resize") ptySession.resize(Number(msg.cols || 100), Number(msg.rows || 30));
          else if (msg.type === "signal") ptySession.signal(msg.sig || "SIGINT");
          else if (msg.type === "clear") ptySession.clearScrollback();
          else if (msg.type === "restart") ptySession.restart();
        });

        ws.on("close", () => {
          ptySession.detach(ws);
        });
      }
    },
  });

  async function shutdown() {
    transcriptWatcher.closeAll();
    swarmWatcher.closeAll();
    wsHub.closeAll();
    terminals.shutdownAll();
    await acp.shutdown();
    await new Promise((resolve) => server.close(() => resolve()));
  }

  return { server, acp, auth, terminals, shutdown };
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
  if (process.argv.includes("--set-password")) {
    await runSetPasswordCli();
    return;
  }

  const host = process.env.HOST || "127.0.0.1";
  const port = Number(process.env.PORT || 5003);
  const { server, acp, shutdown } = createAppServer({ host, port });

  // Warm up ACP in background so HTTP binds immediately
  acp.ensureStarted().catch((err) => {
    console.error(`ACP startup warning: ${err.message}`);
  });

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

const isEntrypoint =
  process.argv[1] &&
  fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));

if (isEntrypoint) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
