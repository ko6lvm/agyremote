import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { attachWebSocketServer } from "../lib/ws.js";
import { WsClient } from "../lib/ws_client.js";

test("WsClient round-trips text, JSON, binary, fragmented frames, custom headers, and awaitingPong reset", async () => {
  let seenHeaders = null;
  let serverWs = null;
  const received = [];

  const server = http.createServer((_req, res) => res.end("ok"));
  const hub = attachWebSocketServer(server, {
    authorize(req) {
      seenHeaders = req.headers;
      if (req.url === "/ws/node" && req.headers.authorization === "AgyNode testnode.secret") {
        return { ok: true, pathname: req.url };
      }
      return { ok: false, status: 401, reason: "Unauthorized" };
    },
    onConnection(ws) {
      serverWs = ws;
      ws.on("message", (payload, isBinary) => {
        received.push({ isBinary, payload: isBinary ? Buffer.from(payload) : String(payload) });
        if (isBinary) {
          ws.sendBinary(payload);
        } else {
          ws.sendText(`echo:${payload}`);
        }
      });
    },
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  let client = null;
  try {
    client = new WsClient(`ws://127.0.0.1:${port}/ws/node`, {
      headers: {
        Authorization: "AgyNode testnode.secret",
        "CF-Access-Client-Id": "cf-id-1",
      },
      pingIntervalMs: 0,
      sleepCheckIntervalMs: 0,
    });

    const messages = [];
    await new Promise((resolve, reject) => {
      client.once("open", resolve);
      client.once("error", reject);
      client.connect();
    });

    assert.equal(seenHeaders["cf-access-client-id"], "cf-id-1");

    client.on("message", (payload, isBinary) => {
      messages.push({ isBinary, payload: isBinary ? Buffer.from(payload) : String(payload) });
    });

    // Simulate server awaitingPong before incoming data frame; valid data frame must clear awaitingPong
    serverWs.awaitingPong = true;
    client.sendText("hello-text");
    client.sendJson({ type: "ping_test", n: 42 });
    const bigBin = Buffer.alloc(100 * 1024, 0xab);
    client.sendBinary(bigBin);

    const deadline = Date.now() + 3000;
    while (messages.length < 3 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 15));
    }

    assert.equal(serverWs.awaitingPong, false);
    assert.equal(messages.length, 3);
    assert.equal(messages[0].isBinary, false);
    assert.equal(messages[0].payload, "echo:hello-text");
    assert.equal(messages[1].isBinary, false);
    assert.equal(messages[1].payload, 'echo:{"type":"ping_test","n":42}');
    assert.equal(messages[2].isBinary, true);
    assert.equal(Buffer.compare(messages[2].payload, bigBin), 0);

    // Fatal 4401 close stops auto-reconnect
    let authRejected = null;
    let reconnectCount = 0;
    client.on("reconnecting", () => {
      reconnectCount += 1;
    });
    const closedPromise = new Promise((resolve) => {
      client.once("auth_rejected", (info) => {
        authRejected = info;
        resolve();
      });
    });
    serverWs.close(4401, "Node revoked");
    await closedPromise;
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(authRejected?.code, 4401);
    assert.equal(reconnectCount, 0);

    // HTTP 401 upgrade rejection stops cleanly without throwing unhandled error
    const badClient = new WsClient(`ws://127.0.0.1:${port}/ws/node`, {
      headers: { Authorization: "AgyNode testnode.wrong" },
      minBackoffMs: 20,
      maxBackoffMs: 50,
    });
    let badAuthInfo = null;
    let badReconnects = 0;
    badClient.on("reconnecting", () => {
      badReconnects += 1;
    });
    await new Promise((resolve) => {
      badClient.once("auth_rejected", (info) => {
        badAuthInfo = info;
        resolve();
      });
      badClient.connect();
    });
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(badAuthInfo?.statusCode, 401);
    assert.equal(badReconnects, 0);
    badClient.stop();
  } finally {
    client?.stop();
    hub.closeAll();
    await new Promise((resolve) => server.close(resolve));
  }
});
