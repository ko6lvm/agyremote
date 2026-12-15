import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const DEFAULT_PROTOCOL_VERSION = "2025-06-18";

function safeParseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function parseEnvHeaders(env = process.env) {
  const out = {};
  const rawJson = env.AGYREMOTE_MCP_HEADERS_JSON;
  if (typeof rawJson === "string" && rawJson.trim()) {
    const parsed = safeParseJson(rawJson);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      for (const [k, v] of Object.entries(parsed)) {
        if (k && v !== undefined && v !== null) {
          out[k] = String(v);
        }
      }
    }
  }
  if (typeof env.AGYREMOTE_MCP_AUTHORIZATION === "string" && env.AGYREMOTE_MCP_AUTHORIZATION.trim()) {
    out.authorization = env.AGYREMOTE_MCP_AUTHORIZATION.trim();
  }
  return out;
}

function extractSsePayloads(sseText) {
  const payloads = [];
  let dataLines = [];
  const flush = () => {
    if (dataLines.length === 0) return;
    const joined = dataLines.join("\n").trim();
    dataLines = [];
    if (!joined || joined === "[DONE]") return;
    const parsed = safeParseJson(joined);
    if (parsed !== null) {
      if (Array.isArray(parsed)) payloads.push(...parsed);
      else payloads.push(parsed);
    }
  };
  for (const rawLine of String(sseText || "").split(/\r?\n/)) {
    if (rawLine === "") {
      flush();
      continue;
    }
    if (rawLine.startsWith(":")) continue;
    if (rawLine.startsWith("data:")) {
      dataLines.push(rawLine.slice(5).replace(/^ /, ""));
    }
  }
  flush();
  return payloads;
}

export async function runStdioBridge({
  endpoint = process.env.AGYREMOTE_MCP_ENDPOINT || "",
  headers = parseEnvHeaders(process.env),
  input = process.stdin,
  output = process.stdout,
  fetchFn = fetch,
} = {}) {
  if (!endpoint) {
    throw new Error("AGYREMOTE_MCP_ENDPOINT is required");
  }

  let sessionId = null;
  let protocolVersion = null;
  let closed = false;

  const baseHeaders = {};
  for (const [k, v] of Object.entries(headers || {})) {
    const lk = String(k || "").toLowerCase();
    if (!lk || lk === "content-type" || lk === "accept" || lk === "mcp-session-id" || lk === "mcp-protocol-version") {
      continue;
    }
    baseHeaders[k] = String(v);
  }

  const writeMsg = (msg) => {
    if (!msg || typeof msg !== "object") return;
    output.write(`${JSON.stringify(msg)}\n`);
  };

  const buildHeaders = (extra = {}) => ({
    ...baseHeaders,
    accept: "application/json, text/event-stream",
    ...(sessionId ? { "mcp-session-id": sessionId } : {}),
    ...(protocolVersion ? { "mcp-protocol-version": protocolVersion } : {}),
    ...extra,
  });

  const handleIncomingPayload = (msg) => {
    if (!msg || typeof msg !== "object") return;
    if (typeof msg.result?.protocolVersion === "string" && msg.result.protocolVersion) {
      protocolVersion = msg.result.protocolVersion;
    }
    if (msg.method && msg.id !== undefined) {
      // Server-initiated JSON-RPC request inside response stream: answer gracefully
      return;
    }
    writeMsg(msg);
  };

  const sendMessage = async (envelope) => {
    const isReq = envelope && typeof envelope === "object" && envelope.id !== undefined;
    try {
      const res = await fetchFn(endpoint, {
        method: "POST",
        headers: buildHeaders({ "content-type": "application/json" }),
        body: JSON.stringify(envelope),
      });
      const sid = res.headers?.get?.("mcp-session-id");
      if (sid) sessionId = sid;

      if (!res.ok) {
        const errBody = await res.text().catch(() => "");
        const parsedErr = safeParseJson(errBody);
        const errMsg = parsedErr?.message || parsedErr?.error || `HTTP ${res.status}`;
        if (isReq) {
          writeMsg({
            jsonrpc: "2.0",
            id: envelope.id,
            error: { code: -32000, message: errMsg },
          });
        }
        return;
      }

      if (res.status === 202 || res.status === 204) {
        return;
      }

      const contentType = String(res.headers?.get?.("content-type") || "").toLowerCase();
      const text = await res.text().catch(() => "");
      if (!text.trim()) return;

      if (contentType.includes("text/event-stream")) {
        for (const item of extractSsePayloads(text)) {
          handleIncomingPayload(item);
        }
        return;
      }

      const parsed = safeParseJson(text);
      if (Array.isArray(parsed)) {
        for (const item of parsed) handleIncomingPayload(item);
      } else if (parsed && typeof parsed === "object") {
        handleIncomingPayload(parsed);
      }
    } catch (err) {
      if (isReq) {
        writeMsg({
          jsonrpc: "2.0",
          id: envelope.id,
          error: { code: -32000, message: err?.message || "MCP HTTP bridge error" },
        });
      }
    }
  };

  const closeSession = async () => {
    if (closed) return;
    closed = true;
    if (!sessionId) return;
    try {
      const res = await fetchFn(endpoint, {
        method: "DELETE",
        headers: buildHeaders({
          ...(protocolVersion ? {} : { "mcp-protocol-version": DEFAULT_PROTOCOL_VERSION }),
        }),
      });
      await res.body?.cancel?.().catch(() => {});
    } catch {
      // Best-effort disconnect
    }
  };

  const rl = readline.createInterface({ input, crlfDelay: Infinity });
  const inflight = new Set();

  await new Promise((resolve) => {
    rl.on("line", (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      const msg = safeParseJson(trimmed);
      if (!msg || typeof msg !== "object") return;
      const p = sendMessage(msg).finally(() => inflight.delete(p));
      inflight.add(p);
    });
    rl.on("close", async () => {
      await Promise.allSettled([...inflight]);
      await closeSession();
      resolve();
    });
  });
}

function isMainEntry() {
  if (!process.argv[1]) return false;
  try {
    const selfPath = fs.realpathSync(fileURLToPath(import.meta.url));
    const argPath = fs.realpathSync(path.resolve(process.argv[1]));
    return selfPath === argPath;
  } catch {
    return false;
  }
}

if (isMainEntry()) {
  runStdioBridge().catch((err) => {
    process.stderr.write(`${err?.message || err}\n`);
    process.exitCode = 1;
  });
}
