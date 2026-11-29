import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { getQuotaSnapshot, syncQuotaSnapshot } from "../lib/quota.js";

test("lib/quota talks strictly to QuotaTracker HTTP API and maps 200 & 401 cleanly", async () => {
  const calls = [];
  const server = http.createServer((req, res) => {
    calls.push({ method: req.method, url: req.url, auth: req.headers.authorization || "" });
    if (req.headers.authorization !== "Bearer secret-qt") {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Authentication required" }));
      return;
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        available: true,
        agy_installed: true,
        stale: false,
        refreshing: false,
        fetched_at: "2026-11-28T05:00:00Z",
        source: req.method === "POST" ? "agy_quota" : "statusline",
        ttl_seconds: 600,
        buckets: [
          {
            id: "gemini-5h",
            pool: "gemini",
            window: "5h",
            window_active: true,
            remaining_pct: 87.3,
            seconds_until_reset: 7300,
            burned_usd: 4.18,
            implied_cap_usd: 32,
          },
        ],
      }),
    );
  });

  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Missing/wrong password returns authRequired: true
    const unauth = await getQuotaSnapshot({ quotatrackerUrl: baseUrl, quotatrackerPassword: "" });
    assert.equal(unauth.available, false);
    assert.equal(unauth.authRequired, true);

    // 2. Valid Bearer password fetches passive GET refresh=0
    const passSnap = await getQuotaSnapshot({
      quotatrackerUrl: baseUrl,
      quotatrackerPassword: "secret-qt",
    });
    assert.equal(passSnap.available, true);
    assert.equal(passSnap.source, "statusline");
    assert.equal(passSnap.buckets[0].remainingPct, 87);
    assert.equal(passSnap.buckets[0].burnLabel, "$4.18 / ~$32");

    // 3. Manual Sync calls POST /api/live-quota/refresh
    const syncSnap = await syncQuotaSnapshot({
      quotatrackerUrl: baseUrl,
      quotatrackerPassword: "secret-qt",
    });
    assert.equal(syncSnap.available, true);
    assert.equal(syncSnap.source, "agy_quota");
    assert.deepEqual(
      calls.map((c) => `${c.method} ${c.url}`),
      [
        "GET /api/live-quota?refresh=0",
        "GET /api/live-quota?refresh=0",
        "POST /api/live-quota/refresh",
      ],
    );
  } finally {
    await new Promise((r) => server.close(r));
  }
});
