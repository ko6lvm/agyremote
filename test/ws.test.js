import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import net from "node:net";
import { attachWebSocketServer } from "../lib/ws.js";

function encodeClientFrame(opcode, payloadBuf, fin = true) {
  const maskKey = crypto.randomBytes(4);
  const len = payloadBuf.length;
  let header;
  if (len < 126) {
    header = Buffer.allocUnsafe(2);
    header[0] = (fin ? 0x80 : 0x00) | opcode;
    header[1] = 0x80 | len;
  } else {
    header = Buffer.allocUnsafe(4);
    header[0] = (fin ? 0x80 : 0x00) | opcode;
    header[1] = 0x80 | 126;
    header.writeUInt16BE(len, 2);
  }
  const masked = Buffer.allocUnsafe(len);
  for (let i = 0; i < len; i++) masked[i] = payloadBuf[i] ^ maskKey[i & 3];
  return Buffer.concat([header, maskKey, masked]);
}

function decodeServerFrames(buf) {
  const frames = [];
  let off = 0;
  while (off + 2 <= buf.length) {
    const opcode = buf[off] & 0x0f;
    let len = buf[off + 1] & 0x7f;
    let pos = off + 2;
    if (len === 126) {
      if (pos + 2 > buf.length) break;
      len = buf.readUInt16BE(pos);
      pos += 2;
    }
    if (pos + len > buf.length) break;
    frames.push({ opcode, payload: buf.subarray(pos, pos + len) });
    off = pos + len;
  }
  return { frames, rest: buf.subarray(off) };
}

test("RFC 6455 WebSocket handshake, 7-bit, 16-bit, fragmented frames, and auth rejection", async () => {
  const server = http.createServer((_req, res) => res.end("ok"));
  const received = [];
  const hub = attachWebSocketServer(server, {
    authorize(req) {
      if (req.url === "/ws/denied") return { ok: false, status: 401, reason: "Unauthorized" };
      return { ok: true, pathname: req.url };
    },
    onConnection(ws) {
      ws.on("message", (msg) => {
        received.push(msg);
        ws.sendText(`echo:${msg.length}`);
      });
    },
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  try {
    // 1. Unauthorized upgrade is rejected cleanly
    const deniedRes = await new Promise((resolve) => {
      const sock = net.connect(port, "127.0.0.1", () => {
        const key = crypto.randomBytes(16).toString("base64");
        sock.write(
          `GET /ws/denied HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`,
        );
      });
      const chunks = [];
      sock.on("data", (c) => chunks.push(c));
      sock.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    });
    assert.ok(deniedRes.startsWith("HTTP/1.1 401 "));

    // 2. Authorized upgrade + short + >126 + fragmented message
    await new Promise((resolve, reject) => {
      const sock = net.connect(port, "127.0.0.1", () => {
        const key = crypto.randomBytes(16).toString("base64");
        sock.write(
          `GET /ws/acp HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`,
        );
      });

      let upgraded = false;
      let rawBuf = Buffer.alloc(0);
      const serverTexts = [];

      sock.on("data", (chunk) => {
        rawBuf = Buffer.concat([rawBuf, chunk]);
        if (!upgraded) {
          const hdrEnd = rawBuf.indexOf("\r\n\r\n");
          if (hdrEnd === -1) return;
          const hdr = rawBuf.subarray(0, hdrEnd).toString("utf8");
          assert.ok(hdr.startsWith("HTTP/1.1 101 "));
          rawBuf = rawBuf.subarray(hdrEnd + 4);
          upgraded = true;

          // Send short frame + 300-byte 16-bit frame + 2-part fragmented frame
          sock.write(encodeClientFrame(0x1, Buffer.from("hello", "utf8"), true));
          sock.write(encodeClientFrame(0x1, Buffer.from("x".repeat(300), "utf8"), true));
          sock.write(encodeClientFrame(0x1, Buffer.from("part1-", "utf8"), false));
          sock.write(encodeClientFrame(0x0, Buffer.from("part2", "utf8"), true));
        }
        const parsed = decodeServerFrames(rawBuf);
        rawBuf = parsed.rest;
        for (const f of parsed.frames) {
          if (f.opcode === 0x1) serverTexts.push(f.payload.toString("utf8"));
        }
        if (serverTexts.length === 3) {
          sock.end();
          resolve(serverTexts);
        }
      });
      sock.on("error", reject);
    });

    assert.deepEqual(received, ["hello", "x".repeat(300), "part1-part2"]);

    // 3. Abrupt TCP reset does not crash WsConnection / server
    await new Promise((resolve, reject) => {
      const sock2 = net.connect(port, "127.0.0.1", () => {
        const key = crypto.randomBytes(16).toString("base64");
        sock2.write(
          `GET /ws/acp HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`,
        );
      });
      sock2.on("error", () => {});
      let buf2 = Buffer.alloc(0);
      sock2.on("data", (chunk) => {
        buf2 = Buffer.concat([buf2, chunk]);
        const hdrEnd = buf2.indexOf("\r\n\r\n");
        if (hdrEnd === -1) return;
        const hdr = buf2.subarray(0, hdrEnd).toString("utf8");
        if (!hdr.startsWith("HTTP/1.1 101 ")) {
          reject(new Error(`Unexpected upgrade response: ${hdr}`));
          return;
        }
        sock2.removeAllListeners("data");
        sock2.resetAndDestroy?.() || sock2.destroy();
        setTimeout(resolve, 50);
      });
    });

    // Verify server still serves HTTP after abrupt WebSocket reset
    const healthText = await new Promise((resolve, reject) => {
      http
        .get(`http://127.0.0.1:${port}/`, { agent: false }, (res) => {
          assert.equal(res.statusCode, 200);
          const chunks = [];
          res.on("data", (c) => chunks.push(c));
          res.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
        })
        .on("error", reject);
    });
    assert.equal(healthText, "ok");
  } finally {
    hub.closeAll();
    await new Promise((r) => server.close(r));
  }
});

test("WsConnection.close truncates multi-byte UTF-8 close reasons to <= 123 bytes", async () => {
  const server = http.createServer((_req, res) => res.end("ok"));
  const closeReason = "🎉".repeat(60); // 240 UTF-8 bytes
  const hub = attachWebSocketServer(server, {
    authorize: () => ({ ok: true, pathname: "/ws/test" }),
    onConnection(ws) {
      ws.close(4503, closeReason);
    },
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  try {
    const closePayload = await new Promise((resolve, reject) => {
      const sock = net.connect(port, "127.0.0.1", () => {
        const key = crypto.randomBytes(16).toString("base64");
        sock.write(
          `GET /ws/test HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`,
        );
      });
      let upgraded = false;
      let rawBuf = Buffer.alloc(0);
      sock.on("data", (chunk) => {
        rawBuf = Buffer.concat([rawBuf, chunk]);
        if (!upgraded) {
          const idx = rawBuf.indexOf("\r\n\r\n");
          if (idx === -1) return;
          rawBuf = rawBuf.subarray(idx + 4);
          upgraded = true;
        }
        const parsed = decodeServerFrames(rawBuf);
        const closeFrame = parsed.frames.find((f) => f.opcode === 0x8);
        if (closeFrame) {
          sock.destroy();
          resolve(closeFrame.payload);
        }
      });
      sock.on("error", reject);
    });
    assert.ok(closePayload.length <= 125);
    assert.equal(closePayload.readUInt16BE(0), 4503);
    const decodedReason = closePayload.subarray(2).toString("utf8");
    assert.equal(decodedReason.includes("\uFFFD"), false);
    assert.ok(Buffer.byteLength(decodedReason, "utf8") <= 123);
  } finally {
    hub.closeAll();
    await new Promise((r) => server.close(r));
  }
});
