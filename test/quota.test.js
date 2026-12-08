import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AuthStore, COOKIE_NAME } from "../lib/auth.js";
import {
  LiveQuotaStore,
  fetchAgyQuota,
  normalizeQuotaPayload,
  parseAgyQuotaPayload,
  parseStatuslineQuotaPayload,
} from "../lib/quota.js";
import { TranscriptUsageStore } from "../lib/usage.js";
import { createAppServer } from "../server.js";

function makeFakeAgyBin(dir) {
  const binPath = path.join(dir, "agy");
  fs.writeFileSync(binPath, "#!/bin/sh\nexit 0\n");
  fs.chmodSync(binPath, 0o755);
  return binPath;
}

test("parseAgyQuotaPayload and parseStatuslineQuotaPayload validate and normalize buckets", () => {
  const rawAgy = JSON.stringify({
    status: "SUCCESS",
    command: {
      data: {
        description: "Google AI Pro",
        groups: [
          {
            name: "Gemini Models",
            description: "All Gemini",
            buckets: [
              {
                id: "gemini-5h",
                name: "Five Hour Limit Remaining",
                window: "5h",
                remaining_fraction: 0.75,
                reset_time: "2026-11-28T23:00:00Z",
              },
              {
                id: "gemini-weekly",
                name: "Weekly Limit Remaining",
                window: "weekly",
                remaining_fraction: 0.9,
                reset_time: "2026-12-03T18:00:00Z",
              },
            ],
          },
          {
            name: "Claude and GPT models",
            buckets: [
              {
                id: "3p-weekly",
                name: "Weekly Limit Remaining",
                window: "weekly",
                remaining_fraction: 1.0,
                reset_time: "2026-12-03T18:00:00Z",
              },
            ],
          },
        ],
      },
    },
  });
  const parsed = parseAgyQuotaPayload(rawAgy);
  assert.equal(parsed.description, "Google AI Pro");
  assert.equal(parsed.buckets.length, 3);
  assert.equal(parsed.buckets[0].pool, "gemini");
  assert.equal(parsed.buckets[0].window_hours, 5);
  assert.equal(parsed.buckets[2].pool, "claude");
  assert.equal(parsed.buckets[2].window_hours, 168);

  const sl = parseStatuslineQuotaPayload({
    updated_at: "2026-11-28T19:00:00+00:00",
    quota: {
      "gemini-5h": { remaining_fraction: 0.6, reset_time: "2026-11-28T23:00:00Z" },
      disabled_key: { disabled: true, remaining_fraction: 0.5 },
      "3p-5h": { remaining_fraction: 0.95, reset_in_seconds: 18000 },
    },
  });
  assert.equal(sl.buckets.length, 2);
  assert.equal(sl.buckets[0].pool, "gemini");
  assert.equal(sl.buckets[1].pool, "claude");
  assert.ok(sl.buckets[1].reset_time.startsWith("2026-11-29T00:00:00"));

  assert.throws(() => parseAgyQuotaPayload("{}"));
  assert.throws(() => parseStatuslineQuotaPayload({ updated_at: "2026-11-28T19:00:00Z", quota: {} }));
});

test("LiveQuotaStore merges statusline, calibrates implied caps, coalesces concurrent syncs, and wires /api/quota", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-quota-native-"));
  let app = null;
  try {
    const cfgDir = path.join(tmp, "cfg");
    const geminiRoot = path.join(tmp, "gemini");
    const projectsDir = path.join(tmp, "config", "projects");
    fs.mkdirSync(cfgDir, { recursive: true });
    fs.mkdirSync(projectsDir, { recursive: true });

    const agyBin = makeFakeAgyBin(tmp);
    const sid = "quota-chat-1";
    const logDir = path.join(geminiRoot, "brain", sid, ".system_generated", "logs");
    fs.mkdirSync(logDir, { recursive: true });
    fs.writeFileSync(
      path.join(logDir, "transcript.jsonl"),
      [
        {
          step_index: 1,
          type: "PLANNER_RESPONSE",
          created_at: "2026-11-28T18:30:00Z",
          model: "gemini-4-neon-xhigh",
          input_tokens: 1_000_000,
          cache_read_tokens: 0,
          output_tokens: 100_000,
        },
        {
          step_index: 2,
          type: "PLANNER_RESPONSE",
          created_at: "2026-11-28T18:45:00Z",
          model: "gemini-4-carbon",
          input_tokens: 1_000_000,
          cache_read_tokens: 0,
          output_tokens: 100_000,
        },
      ]
        .map((r) => JSON.stringify(r))
        .join("\n") + "\n",
    );

    const usageStore = new TranscriptUsageStore({ geminiRoot, projectsDir });
    const slPath = path.join(cfgDir, "statusline_quota.json");
    let fetchCalls = 0;
    let resolveFetch;
    const store = new LiveQuotaStore({
      agyBin,
      configDir: cfgDir,
      ttlSeconds: 600,
      fetcher: async () => {
        fetchCalls += 1;
        await new Promise((r) => {
          resolveFetch = r;
        });
        return {
          description: "Google AI Pro",
          buckets: [
            {
              id: "gemini-5h",
              group_name: "Gemini Models",
              group_description: "",
              pool: "gemini",
              name: "Five Hour Limit Remaining",
              description: "",
              window: "5h",
              window_hours: 5,
              remaining_fraction: 0.75, // 25% used => $7.50 / 0.25 = $30 cap
              reset_time: "2026-11-28T23:00:00Z",
            },
            {
              id: "3p-weekly",
              group_name: "Claude and GPT models",
              group_description: "",
              pool: "claude",
              name: "Weekly Limit Remaining",
              description: "",
              window: "weekly",
              window_hours: 168,
              remaining_fraction: 0.99, // < 2% used => calibrating
              reset_time: "2026-12-03T18:00:00Z",
            },
          ],
        };
      },
    });

    const nowMs = Date.parse("2026-11-28T19:00:00Z");
    const p1 = store.refreshNow(usageStore, { pricing_mode: "auto" }, { nowMs });
    const p2 = store.refreshNow(usageStore, { pricing_mode: "auto" }, { nowMs });
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(fetchCalls, 1); // single-flight coalesced
    resolveFetch();
    const [snap1, snap2] = await Promise.all([p1, p2]);
    assert.equal(snap1.source, "agy_quota");
    assert.equal(snap2.source, "agy_quota");
    assert.equal(fs.existsSync(path.join(cfgDir, "live_quota.json")), true);

    const g5h = snap1.buckets.find((b) => b.id === "gemini-5h");
    assert.equal(g5h.burned_usd, 7.5);
    assert.equal(g5h.implied_cap_usd, 30);
    // Standard pricing: carbon standard ($4/$20) -> 4.50 neon + 6.00 carbon = $10.50 / 0.25 = $42
    assert.equal(g5h.burned_standard_usd, 10.5);
    assert.equal(g5h.implied_cap_standard_usd, 42);
    assert.equal(g5h.calibrating, false);

    const norm = normalizeQuotaPayload(snap1);
    assert.equal(norm.available, true);
    assert.equal(norm.buckets[0].burnLabel, "$7.50 / ~$30");
    assert.equal(norm.raw, snap1);

    // Statusline file newer than fetched_at overlays remaining_fraction and sets source = "statusline"
    fs.writeFileSync(
      slPath,
      JSON.stringify({
        updated_at: new Date(Date.now() + 60_000).toISOString(),
        quota: {
          "gemini-5h": { remaining_fraction: 0.5, reset_time: "2026-11-28T23:00:00Z" },
        },
      }),
    );
    const overlaid = store.getSnapshot(usageStore, { pricing_mode: "auto" }, { refreshIfStale: false, nowMs });
    assert.equal(overlaid.source, "statusline");
    assert.equal(overlaid.buckets[0].remaining_pct, 50);
    assert.equal(overlaid.buckets[0].implied_cap_usd, 15);

    // Disk cache survives reconstruct
    const reloaded = new LiveQuotaStore({
      agyBin,
      configDir: cfgDir,
      statuslinePaths: [path.join(cfgDir, "missing_sl.json")],
    });
    const fromDisk = reloaded.getSnapshot(usageStore, { pricing_mode: "auto" }, { refreshIfStale: false, nowMs });
    assert.equal(fromDisk.available, true);
    assert.equal(fromDisk.buckets.length, 2);

    // HTTP integration on createAppServer (/api/quota + /api/quota/sync)
    const auth = new AuthStore({ configDir: cfgDir, envPassword: "secret" });
    const { token } = auth.createSession({ ip: "127.0.0.1", userAgent: "node-test" });
    const fakeAcp = new EventEmitter();
    fakeAcp.getStatus = () => ({ connected: true, version: "1.5.20", name: "Mock ACP" });
    fakeAcp.listSessions = async () => [];
    fakeAcp.getLoadedSession = () => null;
    fakeAcp.shutdown = async () => {};

    app = createAppServer({
      host: "127.0.0.1",
      port: 0,
      configDir: cfgDir,
      geminiRoot,
      projectsDir,
      auth,
      usageStore,
      liveQuotaStore: reloaded,
      acpBridge: fakeAcp,
      transcriptWatcher: { subscribe() {}, unsubscribe() {}, closeAll() {}, on() {} },
      swarmWatcher: { subscribe() {}, unsubscribe() {}, closeAll() {}, on() {} },
      terminalManager: { shutdownAll() {} },
    });
    await new Promise((r) => app.server.listen(0, "127.0.0.1", r));
    const { port } = app.server.address();
    const base = `http://127.0.0.1:${port}`;
    const headers = { Cookie: `${COOKIE_NAME}=${token}`, Origin: base };

    const getRes = await fetch(`${base}/api/quota`, { headers });
    assert.equal(getRes.status, 200);
    const getJson = await getRes.json();
    assert.equal(getJson.available, true);
    assert.equal(getJson.raw.buckets[0].id, "gemini-5h");

    // Trigger sync via POST /api/quota/sync (fetcher awaits resolveFetch)
    let syncResJson;
    reloaded._fetcher = async () => ({
      description: "Google AI Pro",
      buckets: [
        {
          id: "gemini-5h",
          group_name: "Gemini Models",
          pool: "gemini",
          name: "5h",
          window: "5h",
          window_hours: 5,
          remaining_fraction: 0.8,
          reset_time: "2099-01-01T00:00:00Z",
        },
      ],
    });
    const postRes = await fetch(`${base}/api/quota/sync`, { method: "POST", headers });
    assert.equal(postRes.status, 200);
    syncResJson = await postRes.json();
    assert.equal(syncResJson.available, true);
    assert.equal(syncResJson.buckets[0].remainingPct, 80);
  } finally {
    if (app) await app.shutdown();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("LiveQuotaStore parses dynamic windows, bounds burn to fetched_at, expires rolled-over buckets, and flags skipped spoke transcripts", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-quota-guards-"));
  try {
    const dynamicAgy = parseAgyQuotaPayload({
      status: "SUCCESS",
      command: {
        data: {
          description: "Dynamic",
          groups: [
            {
              name: "Gemini Models",
              buckets: [
                {
                  id: "g-24h",
                  window: "24h",
                  remaining_fraction: 0.5,
                  reset_time: "2026-12-09T00:00:00Z",
                },
                {
                  id: "g-3d",
                  window: "3d",
                  remaining_fraction: 0.8,
                  reset_time: "2026-12-10T00:00:00Z",
                },
              ],
            },
          ],
        },
      },
    });
    assert.equal(dynamicAgy.buckets[0].window_hours, 24);
    assert.equal(dynamicAgy.buckets[1].window_hours, 72);

    const geminiRoot = path.join(tmp, "gemini");
    const projectsDir = path.join(tmp, "projects");
    const logDir = path.join(geminiRoot, "brain", "q-stale-chat", ".system_generated", "logs");
    fs.mkdirSync(logDir, { recursive: true });
    fs.mkdirSync(projectsDir, { recursive: true });

    const fetchedMs = Date.parse("2026-12-07T18:00:00Z");
    const refNowMs = Date.parse("2026-12-07T18:30:00Z");
    const resetFuture = "2026-12-07T22:00:00Z";
    const resetPast = "2026-12-07T18:10:00Z";

    // Step 1 at 17:45Z ($3.00: 1M neon input), Step 2 at 18:15Z AFTER fetched_at ($3.00)
    fs.writeFileSync(
      path.join(logDir, "transcript.jsonl"),
      [
        {
          step_index: 1,
          type: "PLANNER_RESPONSE",
          created_at: "2026-12-07T17:45:00Z",
          model: "gemini-4-neon-high",
          input_tokens: 1_000_000,
          cache_read_tokens: 0,
          output_tokens: 0,
        },
        {
          step_index: 2,
          type: "PLANNER_RESPONSE",
          created_at: "2026-12-07T18:15:00Z",
          model: "gemini-4-neon-high",
          input_tokens: 1_000_000,
          cache_read_tokens: 0,
          output_tokens: 0,
        },
      ]
        .map((r) => JSON.stringify(r))
        .join("\n") + "\n",
    );

    const usageStore = new TranscriptUsageStore({ geminiRoot, projectsDir });
    const fakeComposite = {
      refresh: () => usageStore.refresh(),
      getProjects: () => usageStore.getProjects(),
      getNodeSyncMetadata: () => [
        { nodeId: "local", label: "Linux", online: true, syncedAt: new Date(refNowMs).toISOString() },
        {
          nodeId: "spoke-big",
          label: "WinPC",
          online: true,
          syncedAt: new Date(refNowMs).toISOString(),
          skippedTranscriptCount: 1,
        },
      ],
    };

    const qStore = new LiveQuotaStore({
      configDir: tmp,
      statuslinePaths: [],
      disableCliPolling: true,
    });
    qStore._rawSnapshot = {
      description: "Test",
      buckets: [
        {
          id: "gemini-5h",
          group_name: "Gemini Models",
          pool: "gemini",
          name: "Five Hour Limit Remaining",
          window: "5h",
          window_hours: 5,
          remaining_fraction: 0.9, // 10% used; at fetch ($3.00) => cap $30, NOT $60
          reset_time: resetFuture,
        },
        {
          id: "gemini-expired",
          group_name: "Gemini Models",
          pool: "gemini",
          name: "Expired Bucket",
          window: "5h",
          window_hours: 5,
          remaining_fraction: 0.5,
          reset_time: resetPast,
        },
      ],
    };
    qStore._fetchedAtMs = fetchedMs;

    const snap = qStore.getSnapshot(fakeComposite, {}, { refreshIfStale: false, nowMs: refNowMs });
    const bLive = snap.buckets.find((b) => b.id === "gemini-5h");
    assert.equal(bLive.window_active, true);
    assert.equal(bLive.window_expired, false);
    assert.equal(bLive.burned_usd, 3);
    assert.equal(bLive.implied_cap_usd, 30);

    const bExp = snap.buckets.find((b) => b.id === "gemini-expired");
    assert.equal(bExp.window_active, false);
    assert.equal(bExp.window_expired, true);
    assert.equal(bExp.burned_usd, 0);
    assert.equal(bExp.implied_cap_usd, null);

    const norm = normalizeQuotaPayload(snap);
    assert.equal(norm.buckets[1].windowExpired, true);
    assert.equal(norm.buckets[1].burnLabel, "Rolled over");

    assert.equal(snap.calibration_partial, true);
    assert.equal(snap.stale_nodes.length, 1);
    assert.equal(snap.stale_nodes[0].skipped_transcript_count, 1);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("fetchAgyQuota uses agy usage --json primary and falls back to agy -p /quota on failure", async () => {
  const samplePayload = JSON.stringify({
    status: "SUCCESS",
    command: {
      data: {
        description: "Google AI Pro",
        groups: [
          {
            name: "Gemini Models",
            buckets: [
              { id: "gemini-5h", name: "5h", window: "5h", remaining_fraction: 0.8, reset_time: "2026-12-08T05:00:00Z" },
            ],
          },
        ],
      },
    },
  });

  // 1. Primary path: agy usage --json succeeds on first try
  const primaryCalls = [];
  const primaryRes = await fetchAgyQuota("agy", {
    execFileFn: async (cmd, args) => {
      primaryCalls.push({ cmd, args });
      return { stdout: samplePayload, stderr: "" };
    },
  });
  assert.equal(primaryCalls.length, 1);
  assert.deepEqual(primaryCalls[0].args.slice(-2), ["usage", "--json"]);
  assert.equal(primaryRes.buckets.length, 1);

  // 2. Fallback path: agy usage --json fails -> automatic fallback to -p /quota --output-format json --log-file
  const fallbackCalls = [];
  const fallbackRes = await fetchAgyQuota("agy", {
    execFileFn: async (cmd, args) => {
      fallbackCalls.push({ cmd, args });
      if (args.includes("usage")) {
        throw new Error("unknown subcommand: usage");
      }
      return { stdout: samplePayload, stderr: "" };
    },
  });
  assert.equal(fallbackCalls.length, 2);
  assert.ok(fallbackCalls[1].args.includes("-p"));
  assert.ok(fallbackCalls[1].args.includes("/quota"));
  assert.ok(fallbackCalls[1].args.includes("--output-format"));
  assert.ok(fallbackCalls[1].args.includes("json"));
  assert.equal(fallbackRes.buckets.length, 1);
});
