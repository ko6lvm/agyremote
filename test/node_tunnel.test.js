import test from "node:test";
import assert from "node:assert/strict";
import {
  PriorityWsSender,
  TUNNEL_BIN_HTTP_REQ_CHUNK,
  TUNNEL_BIN_HTTP_RES_CHUNK,
  TUNNEL_BIN_TERM_OUT,
  decodeTunnelBinaryChunk,
  encodeTunnelBinaryChunk,
  formatNodeScopedId,
  isAllowedSpokeHttpRoute,
  parseNodeScopedId,
  sanitizeForwardRequestHeaders,
  sanitizeForwardResponseHeaders,
} from "../lib/node_tunnel.js";

test("encodeTunnelBinaryChunk and decodeTunnelBinaryChunk round-trip binary payloads cleanly", () => {
  const payload = Buffer.from([0x00, 0x01, 0x7f, 0x80, 0xff, 0x42]);
  const encoded = encodeTunnelBinaryChunk(TUNNEL_BIN_HTTP_REQ_CHUNK, 42, payload);
  assert.equal(encoded.length, 5 + payload.length);
  const decoded = decodeTunnelBinaryChunk(encoded);
  assert.ok(decoded);
  assert.equal(decoded.typeByte, TUNNEL_BIN_HTTP_REQ_CHUNK);
  assert.equal(decoded.streamId, 42);
  assert.deepEqual(decoded.payload, payload);

  const highStreamId = 0xdeadbeef >>> 0;
  const emptyFrame = encodeTunnelBinaryChunk(TUNNEL_BIN_HTTP_RES_CHUNK, highStreamId, Buffer.alloc(0));
  const decodedEmpty = decodeTunnelBinaryChunk(emptyFrame);
  assert.equal(decodedEmpty.typeByte, TUNNEL_BIN_HTTP_RES_CHUNK);
  assert.equal(decodedEmpty.streamId, highStreamId);
  assert.equal(decodedEmpty.payload.length, 0);

  assert.equal(decodeTunnelBinaryChunk(Buffer.from([1, 2, 3, 4])), null);
});

test("formatNodeScopedId and parseNodeScopedId handle colons and Windows drive paths", () => {
  assert.equal(formatNodeScopedId("win1", "perm-99"), "node:win1:perm-99");
  assert.deepEqual(parseNodeScopedId("node:win1:perm-99"), {
    nodeId: "win1",
    innerId: "perm-99",
  });

  const winKey = formatNodeScopedId("pc_2", "cwd:C:\\Users\\dev\\Projects\\app");
  assert.deepEqual(parseNodeScopedId(winKey), {
    nodeId: "pc_2",
    innerId: "cwd:C:\\Users\\dev\\Projects\\app",
  });

  assert.equal(parseNodeScopedId("perm-99"), null);
  assert.equal(parseNodeScopedId("node::abc"), null);
  assert.equal(parseNodeScopedId("node:BadCaps:abc"), null);
});

test("isAllowedSpokeHttpRoute allows M2 session/workspace/inspector routes and blocks sensitive routes", () => {
  const allowed = [
    ["GET", "/api/sessions"],
    ["POST", "/api/sessions"],
    ["DELETE", "/api/sessions/abc-123"],
    ["GET", "/api/sessions/abc-123/history"],
    ["GET", "/api/sessions/abc-123/swarm"],
    ["POST", "/api/sessions/abc-123/prompt"],
    ["POST", "/api/sessions/abc-123/fork"],
    ["POST", "/api/sessions/abc-123/handoff/preview"],
    ["POST", "/api/sessions/abc-123/queue/q1/send"],
    ["DELETE", "/api/sessions/abc-123/queue/q1"],
    ["DELETE", "/api/sessions/abc-123/queue"],
    ["GET", "/api/providers/opencode/catalog"],
    ["GET", "/api/workspaces"],
    ["POST", "/api/workspaces"],
    ["GET", "/api/fs/browse"],
    ["GET", "/api/storage/stats"],
    ["POST", "/api/storage/cleanup"],
    ["POST", "/api/storage/compact"],
    ["GET", "/api/workspace/environment"],
    ["GET", "/api/workspace/changes"],
    ["GET", "/api/workspace/tree"],
    ["GET", "/api/workspace/file"],
    ["GET", "/api/workspace/raw"],
    ["POST", "/api/permissions/req-1"],
    ["POST", "/api/questions/q-1"],
  ];
  for (const [m, p] of allowed) {
    assert.equal(isAllowedSpokeHttpRoute(m, p), true, `Expected allowed: ${m} ${p}`);
  }

  const denied = [
    ["GET", "/api/auth/sessions"],
    ["POST", "/api/auth/password"],
    ["GET", "/api/settings"],
    ["PUT", "/api/settings"],
    ["POST", "/api/settings/reset"],
    ["GET", "/api/nodes"],
    ["POST", "/api/nodes/pair-code"],
    ["POST", "/api/login"],
    ["GET", "/api/health"],
    ["PATCH", "/api/sessions/abc-123/meta"],
    ["GET", "/api/usage"],
    ["GET", "/etc/passwd"],
    ["GET", "/api/sessions/abc/../../settings"],
  ];
  for (const [m, p] of denied) {
    assert.equal(isAllowedSpokeHttpRoute(m, p), false, `Expected blocked: ${m} ${p}`);
  }
});

test("sanitizeForwardRequestHeaders and sanitizeForwardResponseHeaders strip sensitive headers", () => {
  const reqHeaders = sanitizeForwardRequestHeaders({
    "Content-Type": "application/json",
    "Content-Length": "42",
    "Accept": "application/json",
    "X-AgyRemote-MultiNode": "1",
    Cookie: "agy_sess=secret",
    Authorization: "Bearer topsecret",
    "X-Spoke-Internal": "forged",
    Host: "evil.example",
  });
  assert.deepEqual(reqHeaders, {
    "content-type": "application/json",
    "content-length": "42",
    accept: "application/json",
    "x-agyremote-multinode": "1",
  });

  const resHeaders = sanitizeForwardResponseHeaders({
    "Content-Type": "image/svg+xml",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "X-Content-Type-Options": "nosniff",
    "Set-Cookie": "pwn=1",
    "Transfer-Encoding": "chunked",
    "Content-Encoding": "gzip",
    Connection: "keep-alive",
  });
  assert.deepEqual(resHeaders, {
    "content-type": "image/svg+xml",
    "content-security-policy": "default-src 'none'; sandbox",
    "x-content-type-options": "nosniff",
  });
});

test("PriorityWsSender preempts Lane 1 bulk queue with Lane 0 realtime frames and obeys backpressure", () => {
  const sent = [];
  let drainCb = null;
  const fakeWs = {
    closed: false,
    connected: true,
    writableLength: 0,
    sendJson(obj) {
      sent.push({ kind: "json", payload: obj });
      return true;
    },
    sendBinary(buf) {
      sent.push({ kind: "bin", payload: Buffer.from(buf) });
      // Simulate socket backpressure above highWaterBytes after first bulk frame
      fakeWs.writableLength = 512 * 1024;
      return false;
    },
    onceDrain(cb) {
      drainCb = cb;
    },
  };

  const sender = new PriorityWsSender(fakeWs, { highWaterBytes: 1024 });
  sender.sendBulkBinary(Buffer.from("chunk-1"));
  sender.sendBulkJson({ type: "http_res_end", streamId: 1 });
  // Second bulk item must wait for drain because writableLength > 1024
  assert.equal(sent.length, 1);
  assert.equal(typeof drainCb, "function");

  // Realtime event must jump ahead immediately despite bulk backpressure
  sender.sendRealtime({ type: "node_event", event: { type: "turn_done" } });
  assert.equal(sent.length, 2);
  assert.equal(sent[1].kind, "json");
  assert.equal(sent[1].payload.type, "node_event");

  // Drain frees bulk lane
  fakeWs.writableLength = 0;
  drainCb();
  assert.equal(sent.length, 3);
  assert.equal(sent[2].payload.type, "http_res_end");
});

test("PriorityWsSender 3-lane scheduler fair-interleaves laneTerm with lane1 while letting lane0 preempt both", () => {
  const termFrame = encodeTunnelBinaryChunk(TUNNEL_BIN_TERM_OUT, 7, Buffer.from("term-hello"));
  const decodedTerm = decodeTunnelBinaryChunk(termFrame);
  assert.equal(decodedTerm.typeByte, TUNNEL_BIN_TERM_OUT);
  assert.equal(decodedTerm.streamId, 7);
  assert.equal(decodedTerm.payload.toString("utf8"), "term-hello");

  const sent = [];
  let drainCb = null;
  const fakeWs = {
    closed: false,
    connected: true,
    writableLength: 512 * 1024, // Start backpressured so queues build before drain
    sendJson(obj) {
      sent.push({ kind: "json", payload: obj });
      return true;
    },
    sendBinary(buf) {
      sent.push({ kind: "bin", decoded: decodeTunnelBinaryChunk(buf) });
      return true;
    },
    onceDrain(cb) {
      drainCb = cb;
    },
  };

  const sender = new PriorityWsSender(fakeWs, { highWaterBytes: 1024 });
  sender.sendBulkBinary(encodeTunnelBinaryChunk(TUNNEL_BIN_HTTP_RES_CHUNK, 1, Buffer.from("b1")));
  sender.sendBulkBinary(encodeTunnelBinaryChunk(TUNNEL_BIN_HTTP_RES_CHUNK, 1, Buffer.from("b2")));
  sender.sendTermBinary(encodeTunnelBinaryChunk(TUNNEL_BIN_TERM_OUT, 9, Buffer.from("t1")));
  sender.sendTermBinary(encodeTunnelBinaryChunk(TUNNEL_BIN_TERM_OUT, 9, Buffer.from("t2")));
  sender.sendTermJson({ type: "term_exit", channelId: 9, code: 0 });
  // Neither lower lane should send while backpressured
  assert.equal(sent.length, 0);
  assert.equal(typeof drainCb, "function");

  // Lane 0 realtime preempts even during backpressure
  sender.sendRealtime({ type: "term_signal", channelId: 9, sig: "SIGINT" });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].payload.type, "term_signal");

  // Unblock socket: laneTerm and lane1 interleave 1:1 and term_exit stays FIFO behind t1 & t2
  fakeWs.writableLength = 0;
  drainCb();
  assert.equal(sent.length, 6);
  assert.deepEqual(
    sent.slice(1).map((x) =>
      x.kind === "json" ? `json:${x.payload.type}` : `${x.decoded.typeByte}:${x.decoded.payload.toString("utf8")}`,
    ),
    [
      `${TUNNEL_BIN_TERM_OUT}:t1`,
      `${TUNNEL_BIN_HTTP_RES_CHUNK}:b1`,
      `${TUNNEL_BIN_TERM_OUT}:t2`,
      `${TUNNEL_BIN_HTTP_RES_CHUNK}:b2`,
      "json:term_exit",
    ],
  );
});

test("isAllowedSpokeHttpRoute allows per-device MCP management routes and blocks Hub-only gateway/callback paths", () => {
  for (const [method, allowed] of [
    ["GET", "/api/mcp"],
    ["GET", "/api/mcp/discover"],
    ["PUT", "/api/mcp/settings"],
    ["POST", "/api/mcp/servers/linear"],
    ["PUT", "/api/mcp/servers/linear"],
    ["DELETE", "/api/mcp/servers/linear"],
    ["PATCH", "/api/mcp/servers/linear/enabled"],
    ["PATCH", "/api/mcp/native/kicad"],
    ["PUT", "/api/mcp/projects/proj_1/servers/linear"],
    ["POST", "/api/mcp/servers/linear/oauth/start"],
    ["POST", "/api/mcp/servers/linear/oauth/complete"],
    ["POST", "/api/mcp/servers/linear/oauth/sign-out"],
    ["GET", "/api/mcp/servers/linear/oauth/status"],
  ]) {
    assert.equal(isAllowedSpokeHttpRoute(method, allowed), true, `Expected allowed route: ${method} ${allowed}`);
  }

  for (const [method, blocked] of [
    ["POST", "/mcp/up/linear"],
    ["GET", "/mcp/oauth/callback"],
    ["GET", "/api/mcp/settings"],
    ["DELETE", "/api/mcp"],
    ["GET", "/api/mcp/servers/linear/extra/segment"],
    ["GET", "/api/mcp/native/kicad"],
    ["PATCH", "/api/mcp/native/kicad/extra"],
    ["POST", "/api/mcp/servers/linear/oauth/unknown"],
  ]) {
    assert.equal(isAllowedSpokeHttpRoute(method, blocked), false, `Expected blocked route: ${method} ${blocked}`);
  }
});
