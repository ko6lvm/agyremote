export const TUNNEL_BIN_HTTP_REQ_CHUNK = 1;
export const TUNNEL_BIN_HTTP_RES_CHUNK = 2;
export const TUNNEL_BIN_TERM_OUT = 3;
export const TUNNEL_CHUNK_BYTES = 64 * 1024;
export const TUNNEL_HIGH_WATER_BYTES = 256 * 1024;

export const NODE_SCOPED_RE = /^node:([a-z0-9][a-z0-9_-]{0,31}):(.*)$/;

const SAFE_FORWARD_REQ_HEADERS = new Set([
  "content-type",
  "content-length",
  "accept",
  "if-none-match",
  "if-modified-since",
  "x-agyremote-multinode",
]);

const BLOCKED_FORWARD_RES_HEADERS = new Set([
  "set-cookie",
  "set-cookie2",
  "connection",
  "keep-alive",
  "transfer-encoding",
  "upgrade",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailers",
  "content-encoding",
]);

/** Encode a multiplexed binary tunnel chunk: [typeByte(1B), streamId(uint32BE, 4B), payload]. */
export function encodeTunnelBinaryChunk(typeByte, streamId, payloadBuf) {
  const payload = Buffer.isBuffer(payloadBuf) ? payloadBuf : Buffer.from(payloadBuf || "");
  const header = Buffer.allocUnsafe(5);
  header.writeUInt8(Number(typeByte) & 0xff, 0);
  header.writeUInt32BE(Number(streamId) >>> 0, 1);
  return payload.length ? Buffer.concat([header, payload]) : header;
}

/** Decode a multiplexed binary tunnel chunk header and payload slice. */
export function decodeTunnelBinaryChunk(buf) {
  const raw = Buffer.isBuffer(buf) ? buf : Buffer.from(buf || "");
  if (raw.length < 5) return null;
  return {
    typeByte: raw.readUInt8(0),
    streamId: raw.readUInt32BE(1),
    payload: raw.subarray(5),
  };
}

/** Format a Hub-side composite ID `node:<nodeId>:<rawId>`. */
export function formatNodeScopedId(nodeId, rawId) {
  return `node:${String(nodeId || "").trim()}:${String(rawId ?? "")}`;
}

/** Parse a `node:<nodeId>:<innerId>` identifier safely even when innerId contains colons (Windows drive paths). */
export function parseNodeScopedId(raw) {
  const s = String(raw || "");
  const m = NODE_SCOPED_RE.exec(s);
  if (!m) return null;
  return { nodeId: m[1], innerId: m[2] };
}

/** Strict allowlist for HTTP routes forwarded from Hub to Spoke over /ws/node. */
export function isAllowedSpokeHttpRoute(method, pathname) {
  const m = String(method || "GET").toUpperCase();
  const p = String(pathname || "");
  if (!p.startsWith("/api/")) return false;
  if (
    p === "/api/auth" ||
    p.startsWith("/api/auth/") ||
    p === "/api/settings" ||
    p.startsWith("/api/settings/") ||
    p === "/api/nodes" ||
    p.startsWith("/api/nodes/") ||
    p === "/api/login" ||
    p === "/api/logout" ||
    p === "/api/health"
  ) {
    return false;
  }

  if ((m === "GET" || m === "POST") && p === "/api/sessions") return true;
  if (m === "DELETE" && /^\/api\/sessions\/[^/]+$/.test(p)) return true;
  if (m === "GET" && /^\/api\/sessions\/[^/]+\/(?:history|swarm)$/.test(p)) return true;
  if (
    m === "POST" &&
    /^\/api\/sessions\/[^/]+\/(?:resume|load|config|model-state|prompt|cancel|close|fork|handoff\/preview)$/.test(
      p,
    )
  ) {
    return true;
  }
  if (m === "POST" && /^\/api\/sessions\/[^/]+\/queue\/[^/]+\/send$/.test(p)) return true;
  if (m === "DELETE" && /^\/api\/sessions\/[^/]+\/queue(?:\/[^/]+)?$/.test(p)) return true;
  if (m === "GET" && /^\/api\/providers\/[^/]+\/catalog$/.test(p)) return true;
  if ((m === "GET" || m === "POST") && p === "/api/workspaces") return true;
  if (m === "GET" && p === "/api/fs/browse") return true;
  if (m === "GET" && p === "/api/storage/stats") return true;
  if (m === "POST" && /^\/api\/storage\/(?:cleanup|compact)$/.test(p)) return true;
  if (m === "GET" && /^\/api\/workspace\/(?:environment|changes|tree|file|raw)$/.test(p)) return true;
  if (m === "POST" && /^\/api\/(?:permissions|questions)\/[^/]+$/.test(p)) return true;
  if (m === "GET" && (p === "/api/mcp" || p === "/api/mcp/discover")) return true;
  if (m === "PUT" && p === "/api/mcp/settings") return true;
  if ((m === "POST" || m === "PUT" || m === "DELETE") && /^\/api\/mcp\/servers\/[^/]+$/.test(p)) return true;
  if (m === "PATCH" && /^\/api\/mcp\/servers\/[^/]+\/enabled$/.test(p)) return true;
  if (m === "PATCH" && /^\/api\/mcp\/native\/[^/]+$/.test(p)) return true;
  if (m === "PUT" && /^\/api\/mcp\/projects\/[^/]+\/servers\/[^/]+$/.test(p)) return true;
  if (
    m === "POST" &&
    /^\/api\/mcp\/servers\/[^/]+\/oauth\/(?:start|complete|sign-out)$/.test(p)
  ) {
    return true;
  }
  if (m === "GET" && /^\/api\/mcp\/servers\/[^/]+\/oauth\/status$/.test(p)) return true;
  return false;
}

/** Allowlist incoming HTTP request headers safe to forward to a spoke. */
export function sanitizeForwardRequestHeaders(headers = {}) {
  const out = {};
  if (!headers || typeof headers !== "object") return out;
  for (const [k, v] of Object.entries(headers)) {
    const lk = String(k || "").toLowerCase();
    if (!SAFE_FORWARD_REQ_HEADERS.has(lk)) continue;
    if (v === undefined || v === null) continue;
    out[lk] = Array.isArray(v) ? v.join(", ") : String(v);
  }
  return out;
}

/** Strip Set-Cookie, hop-by-hop, and encoding headers from spoke HTTP responses. */
export function sanitizeForwardResponseHeaders(headers = {}) {
  const out = {};
  if (!headers || typeof headers !== "object") return out;
  for (const [k, v] of Object.entries(headers)) {
    const lk = String(k || "").toLowerCase();
    if (!lk || BLOCKED_FORWARD_RES_HEADERS.has(lk)) continue;
    if (v === undefined || v === null) continue;
    out[lk] = Array.isArray(v) ? v.join(", ") : String(v);
  }
  return out;
}

/**
 * 3-Lane Priority WebSocket Scheduler:
 * - Lane 0 (realtime: control, ACP/Swarm events, HTTP headers, terminal input/resize/ack) always preempts.
 * - Lane Term (interactive terminal output) & Lane 1 (bulk HTTP/usage/transcripts) obey highWaterBytes backpressure
 *   and fair-interleave 1:1 so runaway terminal output never starves control or HTTP transfers.
 */
export class PriorityWsSender {
  constructor(ws, { highWaterBytes = TUNNEL_HIGH_WATER_BYTES } = {}) {
    this.ws = ws;
    this.highWaterBytes = highWaterBytes;
    this.lane0 = [];
    this.laneTerm = [];
    this.lane1 = [];
    this._lastLowerLane = "bulk";
    this._flushing = false;
    this._waitingDrain = false;
  }

  _isWritable() {
    if (!this.ws || this.ws.closed) return false;
    if (typeof this.ws.connected === "boolean" && !this.ws.connected) return false;
    return true;
  }

  sendRealtime(obj) {
    if (!this._isWritable()) return false;
    this.lane0.push({ kind: "json", payload: obj });
    this._flush();
    return true;
  }

  sendTermJson(obj) {
    if (!this._isWritable()) return false;
    this.laneTerm.push({ kind: "json", payload: obj });
    this._flush();
    return true;
  }

  sendTermBinary(buf) {
    if (!this._isWritable()) return false;
    this.laneTerm.push({ kind: "bin", payload: buf });
    this._flush();
    return true;
  }

  sendBulkJson(obj) {
    if (!this._isWritable()) return false;
    this.lane1.push({ kind: "json", payload: obj });
    this._flush();
    return true;
  }

  sendBulkBinary(buf) {
    if (!this._isWritable()) return false;
    this.lane1.push({ kind: "bin", payload: buf });
    this._flush();
    return true;
  }

  clear() {
    this.lane0.length = 0;
    this.laneTerm.length = 0;
    this.lane1.length = 0;
    this._waitingDrain = false;
  }

  _dispatchItem(item) {
    if (item.kind === "bin") {
      return typeof this.ws.sendBinary === "function" ? this.ws.sendBinary(item.payload) : false;
    }
    return typeof this.ws.sendJson === "function" ? this.ws.sendJson(item.payload) : false;
  }

  _flush() {
    if (this._flushing) return;
    if (!this._isWritable()) {
      this.clear();
      return;
    }
    this._flushing = true;
    try {
      while (this.lane0.length || this.laneTerm.length || this.lane1.length) {
        if (!this._isWritable()) {
          this.clear();
          break;
        }
        if (this.lane0.length) {
          const item = this.lane0.shift();
          this._dispatchItem(item);
          continue;
        }
        const writableLen = Number(this.ws.writableLength || 0);
        if (writableLen > this.highWaterBytes) {
          if (!this._waitingDrain && typeof this.ws.onceDrain === "function") {
            this._waitingDrain = true;
            this.ws.onceDrain(() => {
              this._waitingDrain = false;
              this._flush();
            });
          }
          break;
        }
        let item = null;
        if (this.laneTerm.length && this.lane1.length) {
          if (this._lastLowerLane === "term") {
            item = this.lane1.shift();
            this._lastLowerLane = "bulk";
          } else {
            item = this.laneTerm.shift();
            this._lastLowerLane = "term";
          }
        } else if (this.laneTerm.length) {
          item = this.laneTerm.shift();
          this._lastLowerLane = "term";
        } else {
          item = this.lane1.shift();
          this._lastLowerLane = "bulk";
        }
        this._dispatchItem(item);
      }
    } finally {
      this._flushing = false;
    }
  }
}
