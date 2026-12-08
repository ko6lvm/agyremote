import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import http from "node:http";
import https from "node:https";

const WS_MAGIC = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const DEFAULT_MAX_FRAME_BYTES = 16 * 1024 * 1024;
const DEFAULT_HANDSHAKE_TIMEOUT_MS = 15_000;
const DEFAULT_PING_INTERVAL_MS = 25_000;
const DEFAULT_SLEEP_CHECK_MS = 5_000;
const DEFAULT_SLEEP_JUMP_MS = 15_000;
const DEFAULT_MIN_BACKOFF_MS = 1_000;
const DEFAULT_MAX_BACKOFF_MS = 30_000;

function normalizeWsUrl(rawUrl) {
  const s = String(rawUrl || "").trim();
  if (!s) throw new Error("WebSocket URL is required");
  if (s.startsWith("http://")) return `ws://${s.slice(7)}`;
  if (s.startsWith("https://")) return `wss://${s.slice(8)}`;
  return s;
}

function truncateUtf8Bytes(raw, maxBytes = 123) {
  const buf = Buffer.from(String(raw || ""), "utf8");
  if (buf.length <= maxBytes) return buf;
  let cut = maxBytes;
  while (cut > 0 && (buf[cut] & 0xc0) === 0x80) {
    cut -= 1;
  }
  return buf.subarray(0, cut);
}

/**
 * Zero-dependency RFC 6455 WebSocket client with custom upgrade headers,
 * binary/text frames, ping/pong + sleep-wake detection, and jittered reconnects.
 */
export class WsClient extends EventEmitter {
  constructor(url, opts = {}) {
    super();
    this.url = normalizeWsUrl(url);
    this.headers = opts.headers && typeof opts.headers === "object" ? { ...opts.headers } : {};
    this.handshakeTimeoutMs = Number(opts.handshakeTimeoutMs) || DEFAULT_HANDSHAKE_TIMEOUT_MS;
    this.pingIntervalMs =
      opts.pingIntervalMs !== undefined ? Number(opts.pingIntervalMs) : DEFAULT_PING_INTERVAL_MS;
    this.sleepCheckIntervalMs =
      opts.sleepCheckIntervalMs !== undefined
        ? Number(opts.sleepCheckIntervalMs)
        : DEFAULT_SLEEP_CHECK_MS;
    this.sleepJumpThresholdMs =
      opts.sleepJumpThresholdMs !== undefined
        ? Number(opts.sleepJumpThresholdMs)
        : DEFAULT_SLEEP_JUMP_MS;
    this.minBackoffMs = Number(opts.minBackoffMs) || DEFAULT_MIN_BACKOFF_MS;
    this.maxBackoffMs = Number(opts.maxBackoffMs) || DEFAULT_MAX_BACKOFF_MS;
    this.autoReconnect = opts.autoReconnect !== false;
    this.maxFrameBytes = Number(opts.maxFrameBytes) || DEFAULT_MAX_FRAME_BYTES;
    this.tlsOptions = opts.tlsOptions && typeof opts.tlsOptions === "object" ? opts.tlsOptions : {};

    this.socket = null;
    this.req = null;
    this.connected = false;
    this.stopped = false;
    this.connecting = false;
    this.attempt = 0;

    this.buffer = Buffer.alloc(0);
    this.fragOpcode = null;
    this.fragChunks = [];
    this.fragBytes = 0;
    this.awaitingPong = false;
    this.closeReceived = false;
    this.lastCloseCode = null;
    this.lastCloseReason = "";

    this.pingTimer = null;
    this.sleepTimer = null;
    this.reconnectTimer = null;
    this._lastSleepTick = Date.now();
  }

  get writableLength() {
    if (!this.connected || !this.socket || this.socket.destroyed) return 0;
    return Number(this.socket.writableLength || 0);
  }

  onceDrain(cb) {
    if (typeof cb === "function" && this.connected && this.socket && !this.socket.destroyed) {
      this.socket.once("drain", cb);
    }
  }

  connect() {
    this.stopped = false;
    this._clearReconnectTimer();
    if (this.connected || this.connecting) return this;
    this._dial();
    return this;
  }

  stop(code = 1000, reason = "Client stopping") {
    this.stopped = true;
    this._clearReconnectTimer();
    this._clearWatchdogs();
    if (this.req && !this.connected) {
      try {
        this.req.destroy();
      } catch {
        // Ignore
      }
      this.req = null;
    }
    if (this.socket && !this.socket.destroyed) {
      this.close(code, reason);
    } else {
      this.connected = false;
      this.connecting = false;
    }
  }

  _clearReconnectTimer() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  _clearWatchdogs() {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.sleepTimer) {
      clearInterval(this.sleepTimer);
      this.sleepTimer = null;
    }
  }

  _emitError(err) {
    if (this.listenerCount("error") > 0) {
      this.emit("error", err);
    }
  }

  _scheduleReconnect() {
    if (this.stopped || !this.autoReconnect || this.reconnectTimer) return;
    const base = Math.min(this.maxBackoffMs, this.minBackoffMs * 2 ** Math.min(this.attempt, 6));
    const jitter = 0.75 + Math.random() * 0.5;
    const delayMs = Math.max(50, Math.round(base * jitter));
    this.attempt += 1;
    this.emit("reconnecting", { attempt: this.attempt, delayMs });
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.stopped && !this.connected && !this.connecting) {
        this._dial();
      }
    }, delayMs);
    this.reconnectTimer.unref?.();
  }

  _dial() {
    if (this.stopped || this.connecting || this.connected) return;
    let parsed;
    try {
      parsed = new URL(this.url);
    } catch (err) {
      this._emitError(err);
      return;
    }
    const isTls = parsed.protocol === "wss:";
    if (!isTls && parsed.protocol !== "ws:") {
      this._emitError(new Error(`Unsupported WebSocket protocol: ${parsed.protocol}`));
      return;
    }

    this.connecting = true;
    this.buffer = Buffer.alloc(0);
    this.fragOpcode = null;
    this.fragChunks = [];
    this.fragBytes = 0;
    this.awaitingPong = false;
    this.closeReceived = false;
    this.lastCloseCode = null;
    this.lastCloseReason = "";

    const secKey = crypto.randomBytes(16).toString("base64");
    const expectedAccept = crypto
      .createHash("sha1")
      .update(secKey + WS_MAGIC, "utf8")
      .digest("base64");

    const port = parsed.port ? Number(parsed.port) : isTls ? 443 : 80;
    const reqHeaders = {
      Connection: "Upgrade",
      Upgrade: "websocket",
      "Sec-WebSocket-Version": "13",
      "Sec-WebSocket-Key": secKey,
      ...this.headers,
    };

    const transport = isTls ? https : http;
    let settled = false;

    const reqOpts = {
      hostname: parsed.hostname,
      port,
      path: `${parsed.pathname || "/"}${parsed.search || ""}`,
      method: "GET",
      headers: reqHeaders,
      ...(isTls ? this.tlsOptions : {}),
    };

    const req = transport.request(reqOpts);
    this.req = req;

    const handshakeTimer = setTimeout(() => {
      if (settled) return;
      settled = true;
      this.connecting = false;
      this.req = null;
      const err = new Error("WebSocket handshake timed out");
      try {
        req.destroy(err);
      } catch {
        // Ignore
      }
      this._emitError(err);
      this._scheduleReconnect();
    }, this.handshakeTimeoutMs);
    handshakeTimer.unref?.();

    req.on("upgrade", (res, socket, head) => {
      if (settled) {
        socket.destroy();
        return;
      }
      settled = true;
      clearTimeout(handshakeTimer);
      this.req = null;

      const accept = String(res.headers["sec-websocket-accept"] || "").trim();
      if (accept !== expectedAccept) {
        socket.destroy();
        this.connecting = false;
        const err = new Error("Invalid Sec-WebSocket-Accept header");
        this._emitError(err);
        this._scheduleReconnect();
        return;
      }

      this.connecting = false;
      this.connected = true;
      this.attempt = 0;
      this.socket = socket;
      if (head?.length) {
        this.buffer = Buffer.from(head);
      }
      this._startWatchdogs();

      socket.on("data", (chunk) => {
        this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;
        this._drainFrames();
      });
      socket.on("end", () => {
        if (!socket.destroyed) socket.end();
      });
      socket.on("error", (err) => {
        this._emitError(err);
        if (!socket.destroyed) socket.destroy();
      });
      socket.on("close", () => {
        const wasConnected = this.connected;
        this.connected = false;
        this.connecting = false;
        this._clearWatchdogs();
        if (this.socket === socket) this.socket = null;
        const code = this.lastCloseCode ?? (wasConnected ? 1006 : 1000);
        const reason = this.lastCloseReason || "";
        this.emit("close", { code, reason });
        if (code === 4401 || code === 4403) {
          this.stopped = true;
          this.emit("auth_rejected", { code, reason });
          return;
        }
        this._scheduleReconnect();
      });

      this.emit("open");
      if (this.buffer.length) {
        queueMicrotask(() => this._drainFrames());
      }
    });

    req.on("response", (res) => {
      if (settled) return;
      settled = true;
      clearTimeout(handshakeTimer);
      this.connecting = false;
      this.req = null;
      const statusCode = Number(res.statusCode || 0);
      res.resume();
      const err = new Error(`WebSocket upgrade rejected (${statusCode})`);
      err.statusCode = statusCode;
      this._emitError(err);
      if (statusCode === 401 || statusCode === 403) {
        this.stopped = true;
        this.emit("auth_rejected", { statusCode, reason: res.statusMessage || "" });
        return;
      }
      this._scheduleReconnect();
    });

    req.on("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(handshakeTimer);
      this.connecting = false;
      this.req = null;
      this._emitError(err);
      this._scheduleReconnect();
    });

    req.end();
  }

  _startWatchdogs() {
    this._clearWatchdogs();
    if (this.pingIntervalMs > 0) {
      this.pingTimer = setInterval(() => {
        if (!this.connected || !this.socket || this.socket.destroyed) return;
        if (this.awaitingPong) {
          this.terminate();
          return;
        }
        this.awaitingPong = true;
        this._sendFrame(0x9, Buffer.alloc(0));
      }, this.pingIntervalMs);
      this.pingTimer.unref?.();
    }
    if (this.sleepCheckIntervalMs > 0 && this.sleepJumpThresholdMs > 0) {
      this._lastSleepTick = Date.now();
      this.sleepTimer = setInterval(() => {
        const now = Date.now();
        const delta = now - this._lastSleepTick;
        this._lastSleepTick = now;
        if (delta > this.sleepCheckIntervalMs + this.sleepJumpThresholdMs) {
          this.emit("sleep_wake", { deltaMs: delta });
          this.terminate();
        }
      }, this.sleepCheckIntervalMs);
      this.sleepTimer.unref?.();
    }
  }

  _sendFrame(opcode, payloadBuf) {
    if (!this.connected || !this.socket || this.socket.destroyed) return false;
    const len = payloadBuf.length;
    let header;
    if (len < 126) {
      header = Buffer.allocUnsafe(2);
      header[0] = 0x80 | opcode;
      header[1] = 0x80 | len;
    } else if (len < 65536) {
      header = Buffer.allocUnsafe(4);
      header[0] = 0x80 | opcode;
      header[1] = 0x80 | 126;
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.allocUnsafe(10);
      header[0] = 0x80 | opcode;
      header[1] = 0x80 | 127;
      header.writeBigUInt64BE(BigInt(len), 2);
    }
    const maskKey = crypto.randomBytes(4);
    const masked = Buffer.allocUnsafe(len);
    for (let i = 0; i < len; i++) {
      masked[i] = payloadBuf[i] ^ maskKey[i & 3];
    }
    try {
      return Boolean(this.socket.write(Buffer.concat([header, maskKey, masked])));
    } catch {
      this.terminate();
      return false;
    }
  }

  sendText(text) {
    return this._sendFrame(0x1, Buffer.from(String(text), "utf8"));
  }

  sendJson(obj) {
    return this.sendText(JSON.stringify(obj));
  }

  sendBinary(buf) {
    const payload = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
    return this._sendFrame(0x2, payload);
  }

  close(code = 1000, reason = "") {
    if (!this.socket || this.socket.destroyed) return;
    const reasonBuf = truncateUtf8Bytes(reason, 123);
    const buf = Buffer.allocUnsafe(2 + reasonBuf.length);
    buf.writeUInt16BE(code, 0);
    reasonBuf.copy(buf, 2);
    if (this.connected) {
      this._sendFrame(0x8, buf);
    }
    this.connected = false;
    this._clearWatchdogs();
    this.socket.end();
  }

  terminate() {
    this.connected = false;
    this.connecting = false;
    this._clearWatchdogs();
    if (this.socket && !this.socket.destroyed) {
      this.socket.destroy();
    }
  }

  _drainFrames() {
    while (this.socket && !this.socket.destroyed && this.buffer.length >= 2) {
      const b0 = this.buffer[0];
      const b1 = this.buffer[1];
      const fin = (b0 & 0x80) !== 0;
      const rsv = b0 & 0x70;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (rsv !== 0 || masked) {
        this.close(1002, "Protocol error");
        return;
      }

      if (payloadLen === 126) {
        if (this.buffer.length < offset + 2) return;
        payloadLen = this.buffer.readUInt16BE(offset);
        offset += 2;
      } else if (payloadLen === 127) {
        if (this.buffer.length < offset + 8) return;
        const bigLen = this.buffer.readBigUInt64BE(offset);
        offset += 8;
        if (bigLen > BigInt(this.maxFrameBytes)) {
          this.close(1009, "Frame too large");
          return;
        }
        payloadLen = Number(bigLen);
      }

      if (payloadLen > this.maxFrameBytes) {
        this.close(1009, "Frame too large");
        return;
      }

      if (this.buffer.length < offset + payloadLen) return;
      const payload = this.buffer.subarray(offset, offset + payloadLen);
      this.buffer = this.buffer.subarray(offset + payloadLen);

      if (opcode >= 0x8) {
        if (!fin || payloadLen > 125) {
          this.close(1002, "Invalid control frame");
          return;
        }
        if (opcode === 0x8) {
          this.awaitingPong = false;
          this.closeReceived = true;
          if (payloadLen >= 2) {
            this.lastCloseCode = payload.readUInt16BE(0);
            this.lastCloseReason = payload.subarray(2).toString("utf8");
          } else {
            this.lastCloseCode = 1005;
            this.lastCloseReason = "";
          }
          this.close(this.lastCloseCode >= 1000 ? this.lastCloseCode : 1000, this.lastCloseReason);
          return;
        }
        if (opcode === 0x9) {
          this.awaitingPong = false;
          this._sendFrame(0xa, payload);
          continue;
        }
        if (opcode === 0xa) {
          this.awaitingPong = false;
          continue;
        }
        this.close(1002, "Unsupported control opcode");
        return;
      }

      if (opcode === 0x0) {
        if (this.fragOpcode === null) {
          this.close(1002, "Unexpected continuation");
          return;
        }
        this.fragBytes += payload.length;
        if (this.fragBytes > this.maxFrameBytes) {
          this.close(1009, "Message too large");
          return;
        }
        this.awaitingPong = false;
        this.fragChunks.push(payload);
        if (fin) {
          const full = Buffer.concat(this.fragChunks);
          const origOpcode = this.fragOpcode;
          this.fragOpcode = null;
          this.fragChunks = [];
          this.fragBytes = 0;
          this._dispatchMessage(origOpcode, full);
        }
      } else if (opcode === 0x1 || opcode === 0x2) {
        if (this.fragOpcode !== null) {
          this.close(1002, "Interrupted fragment");
          return;
        }
        this.awaitingPong = false;
        if (!fin) {
          this.fragOpcode = opcode;
          this.fragChunks = [payload];
          this.fragBytes = payload.length;
        } else {
          this._dispatchMessage(opcode, payload);
        }
      } else {
        this.close(1003, "Unsupported opcode");
        return;
      }
    }
  }

  _dispatchMessage(opcode, buf) {
    if (opcode === 0x1) {
      this.emit("message", buf.toString("utf8"), false);
    } else {
      this.emit("message", buf, true);
    }
  }
}

export function connectWebSocket(url, opts = {}) {
  return new WsClient(url, opts).connect();
}
