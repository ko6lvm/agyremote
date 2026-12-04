import crypto from "node:crypto";
import { EventEmitter } from "node:events";

const WS_MAGIC = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const MAX_FRAME_BYTES = 16 * 1024 * 1024;
const PING_INTERVAL_MS = 30_000;

function truncateUtf8Bytes(raw, maxBytes = 123) {
  const buf = Buffer.from(String(raw || ""), "utf8");
  if (buf.length <= maxBytes) return buf;
  let cut = maxBytes;
  while (cut > 0 && (buf[cut] & 0xc0) === 0x80) {
    cut -= 1;
  }
  return buf.subarray(0, cut);
}

export class WsConnection extends EventEmitter {
  constructor(socket, req, initialHead) {
    super();
    this.socket = socket;
    this.req = req;
    this.closed = false;
    this.buffer = initialHead?.length ? Buffer.from(initialHead) : Buffer.alloc(0);
    this.fragOpcode = null;
    this.fragChunks = [];
    this.fragBytes = 0;
    this.awaitingPong = false;

    this.pingTimer = setInterval(() => {
      if (this.closed) return;
      if (this.awaitingPong) {
        this.terminate();
        return;
      }
      this.awaitingPong = true;
      this._sendFrame(0x9, Buffer.alloc(0));
    }, PING_INTERVAL_MS);
    this.pingTimer.unref?.();

    socket.on("data", (chunk) => {
      this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;
      this._drainFrames();
    });

    socket.on("close", () => this._cleanup());
    socket.on("end", () => {
      this._cleanup();
      if (!this.socket.destroyed) this.socket.end();
    });
    socket.on("error", (err) => {
      if (this.listenerCount("error") > 0) {
        this.emit("error", err);
      }
      this._cleanup();
      if (!this.socket.destroyed) this.socket.destroy();
    });

    if (this.buffer.length) {
      queueMicrotask(() => this._drainFrames());
    }
  }

  _cleanup() {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.pingTimer);
    this.emit("close");
  }

  terminate() {
    this._cleanup();
    if (!this.socket.destroyed) this.socket.destroy();
  }

  get writableLength() {
    if (this.closed || this.socket.destroyed) return 0;
    return Number(this.socket.writableLength || 0);
  }

  onceDrain(cb) {
    if (typeof cb === "function" && !this.closed && !this.socket.destroyed) {
      this.socket.once("drain", cb);
    }
  }

  _sendFrame(opcode, payloadBuf) {
    if (this.closed || this.socket.destroyed) return false;
    const len = payloadBuf.length;
    let header;
    if (len < 126) {
      header = Buffer.allocUnsafe(2);
      header[0] = 0x80 | opcode;
      header[1] = len;
    } else if (len < 65536) {
      header = Buffer.allocUnsafe(4);
      header[0] = 0x80 | opcode;
      header[1] = 126;
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.allocUnsafe(10);
      header[0] = 0x80 | opcode;
      header[1] = 127;
      header.writeBigUInt64BE(BigInt(len), 2);
    }
    try {
      return Boolean(this.socket.write(Buffer.concat([header, payloadBuf])));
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
    if (this.closed || this.socket.destroyed) return;
    const reasonBuf = truncateUtf8Bytes(reason, 123);
    const buf = Buffer.allocUnsafe(2 + reasonBuf.length);
    buf.writeUInt16BE(code, 0);
    reasonBuf.copy(buf, 2);
    this._sendFrame(0x8, buf);
    this._cleanup();
    this.socket.end();
  }

  _drainFrames() {
    while (!this.closed && this.buffer.length >= 2) {
      const b0 = this.buffer[0];
      const b1 = this.buffer[1];
      const fin = (b0 & 0x80) !== 0;
      const rsv = b0 & 0x70;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (rsv !== 0 || !masked) {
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
        if (bigLen > BigInt(MAX_FRAME_BYTES)) {
          this.close(1009, "Frame too large");
          return;
        }
        payloadLen = Number(bigLen);
      }

      if (payloadLen > MAX_FRAME_BYTES) {
        this.close(1009, "Frame too large");
        return;
      }

      if (this.buffer.length < offset + 4 + payloadLen) return;

      const maskKey = this.buffer.subarray(offset, offset + 4);
      offset += 4;
      const maskedData = this.buffer.subarray(offset, offset + payloadLen);
      const unmasked = Buffer.allocUnsafe(payloadLen);
      for (let i = 0; i < payloadLen; i++) {
        unmasked[i] = maskedData[i] ^ maskKey[i & 3];
      }
      this.buffer = this.buffer.subarray(offset + payloadLen);

      if (opcode >= 0x8) {
        if (!fin || payloadLen > 125) {
          this.close(1002, "Invalid control frame");
          return;
        }
        if (opcode === 0x8) {
          this.awaitingPong = false;
          this.close(1000, "Normal closure");
          return;
        }
        if (opcode === 0x9) {
          this.awaitingPong = false;
          this._sendFrame(0xa, unmasked);
          this.emit("ping", unmasked);
          continue;
        }
        if (opcode === 0xa) {
          this.awaitingPong = false;
          this.emit("pong", unmasked);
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
        this.fragBytes += unmasked.length;
        if (this.fragBytes > MAX_FRAME_BYTES) {
          this.close(1009, "Message too large");
          return;
        }
        this.awaitingPong = false;
        this.fragChunks.push(unmasked);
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
          this.fragChunks = [unmasked];
          this.fragBytes = unmasked.length;
        } else {
          this._dispatchMessage(opcode, unmasked);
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

function rejectUpgrade(socket, status, reason) {
  try {
    socket.write(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  } catch {
    // Ignore socket write error
  }
  socket.destroy();
}

export function attachWebSocketServer(httpServer, { authorize, onConnection }) {
  const clients = new Set();

  httpServer.on("upgrade", async (req, socket, head) => {
    const onEarlyError = () => {
      if (!socket.destroyed) socket.destroy();
    };
    socket.on("error", onEarlyError);

    const key = req.headers["sec-websocket-key"];
    const upgradeHdr = String(req.headers.upgrade || "").toLowerCase();
    if (!key || upgradeHdr !== "websocket" || req.headers["sec-websocket-version"] !== "13") {
      socket.off("error", onEarlyError);
      rejectUpgrade(socket, 400, "Bad Request");
      return;
    }

    let authResult;
    try {
      authResult = await authorize(req);
    } catch {
      socket.off("error", onEarlyError);
      rejectUpgrade(socket, 500, "Internal Server Error");
      return;
    }

    if (socket.destroyed) return;

    if (!authResult?.ok) {
      socket.off("error", onEarlyError);
      rejectUpgrade(socket, authResult?.status || 401, authResult?.reason || "Unauthorized");
      return;
    }

    const accept = crypto
      .createHash("sha1")
      .update(String(key).trim() + WS_MAGIC, "utf8")
      .digest("base64");

    socket.off("error", onEarlyError);
    try {
      socket.write(
        [
          "HTTP/1.1 101 Switching Protocols",
          "Upgrade: websocket",
          "Connection: Upgrade",
          `Sec-WebSocket-Accept: ${accept}`,
          "",
          "",
        ].join("\r\n"),
      );
    } catch {
      if (!socket.destroyed) socket.destroy();
      return;
    }

    const conn = new WsConnection(socket, req, head);
    clients.add(conn);
    conn.on("close", () => clients.delete(conn));
    onConnection(conn, req, authResult);
  });

  return {
    closeAll() {
      for (const c of clients) {
        c.close(1001, "Server shutting down");
      }
      clients.clear();
    },
  };
}
