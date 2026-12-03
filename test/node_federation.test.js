import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { LoginRateLimiter, getClientIp } from "../lib/auth.js";
import {
  atomicWriteFileSync,
  buildSpawnCommand,
  contractHome,
  findExecutableBinary,
  isExecutableFile,
} from "../lib/config.js";
import {
  fsPathToFileUri,
  isWithinDir,
  normalizeFsPath,
  pathLookupKey,
  uriBasename,
  uriToFsPath,
} from "../lib/projects.js";
import {
  SpokeAgent,
  buildUsageSyncBatches,
  getSpokeConfigPath,
  runPairCli,
  runSpokeCli,
  serializeTranscriptForSync,
} from "../lib/spoke_agent.js";
import { TranscriptUsageStore } from "../lib/usage.js";
import { resolveContained } from "../lib/workspace.js";
import { WsClient } from "../lib/ws_client.js";
import { createAppServer } from "../server.js";

function writeSummaryDb(geminiRoot, rows) {
  fs.mkdirSync(geminiRoot, { recursive: true });
  const db = new DatabaseSync(path.join(geminiRoot, "conversation_summaries.db"));
  try {
    db.exec(`
      PRAGMA journal_mode=WAL;
      CREATE TABLE conversation_summaries (
        conversation_id TEXT PRIMARY KEY,
        title TEXT NOT NULL DEFAULT '',
        parent_conversation_id TEXT NOT NULL DEFAULT '',
        agent_name TEXT NOT NULL DEFAULT '',
        workspace_uris TEXT NOT NULL DEFAULT '',
        project_id TEXT NOT NULL DEFAULT ''
      );
      CREATE TABLE conversations_fts (
        conversation_id TEXT NOT NULL,
        project TEXT NOT NULL DEFAULT ''
      );
    `);
    const ins = db.prepare(
      "INSERT INTO conversation_summaries (conversation_id, title, parent_conversation_id, agent_name, workspace_uris, project_id) VALUES (?, ?, ?, ?, ?, ?)",
    );
    for (const r of rows) {
      ins.run(r.cid, r.title || "", r.parentId || "", r.agentName || "", r.workspaceUris || "", r.projectId || "");
    }
  } finally {
    db.close();
  }
}

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeTranscriptJsonl(geminiRoot, cid, steps) {
  const logsDir = path.join(geminiRoot, "brain", cid, ".system_generated", "logs");
  fs.mkdirSync(logsDir, { recursive: true });
  const lines = steps.map((s) => JSON.stringify(s)).join("\n") + "\n";
  fs.writeFileSync(path.join(logsDir, "transcript.jsonl"), lines, "utf8");
}

function makeModelStep({
  ts,
  stepIndex = 1,
  model = "gemini-4-neon-high",
  input = 1000,
  cache = 0,
  output = 500,
}) {
  return {
    type: "MODEL_CALL",
    step_index: stepIndex,
    created_at: ts,
    model,
    input_tokens: input,
    cache_read_tokens: cache,
    output_tokens: output,
  };
}

async function loginHubCookie(baseUrl, password = "admin") {
  const res = await fetch(`${baseUrl}/api/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password }),
  });
  assert.equal(res.status, 200);
  const setCookie = res.headers.get("set-cookie") || "";
  return setCookie.split(";")[0];
}

async function waitFor(pred, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await pred()) return true;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("Timed out waiting for condition");
}

test("Cross-platform config, path, auth proxy, and rate-limiter helpers", async () => {
  const tmpDir = makeTempDir("agy-xplat-");
  try {
    // 1. PATHEXT-first resolution on win32 ignores extensionless npm POSIX shims
    const winBinDir = path.join(tmpDir, "winbin");
    fs.mkdirSync(winBinDir, { recursive: true });
    const bareShim = path.join(winBinDir, "agy");
    const cmdShim = path.join(winBinDir, "agy.cmd");
    fs.writeFileSync(bareShim, "#!/bin/sh\necho posix\n", "utf8");
    fs.writeFileSync(cmdShim, "@echo off\r\n", "utf8");

    assert.equal(isExecutableFile(bareShim, { platform: "win32" }), false);
    assert.equal(isExecutableFile(cmdShim, { platform: "win32" }), true);
    const resolvedWin = findExecutableBinary("agy", {
      platform: "win32",
      env: { Path: winBinDir, PATHEXT: ".COM;.EXE;.BAT;.CMD" },
      homeDir: tmpDir,
    });
    assert.equal(path.basename(resolvedWin), "agy.cmd");

    // 2. buildSpawnCommand wraps .cmd/.bat on win32
    const cmdLaunch = buildSpawnCommand("C:\\npm\\agy.cmd", ["acp", "--stdio"], {
      platform: "win32",
      env: { ComSpec: "C:\\Windows\\System32\\cmd.exe" },
    });
    assert.equal(cmdLaunch.cmd, "C:\\Windows\\System32\\cmd.exe");
    assert.deepEqual(cmdLaunch.args.slice(0, 4), ["/d", "/s", "/c", "C:\\npm\\agy.cmd"]);
    assert.equal(cmdLaunch.windowsHide, true);

    const posixLaunch = buildSpawnCommand("/usr/bin/agy", ["acp", "--stdio"], { platform: "linux" });
    assert.equal(posixLaunch.cmd, "/usr/bin/agy");
    assert.equal(posixLaunch.windowsHide, false);

    // 3. Windows path normalization, URIs, and resolveContained
    assert.equal(normalizeFsPath("C:\\"), "C:\\");
    assert.equal(normalizeFsPath("C:\\Users\\ryan\\"), "C:\\Users\\ryan");
    assert.equal(isWithinDir("c:\\users\\ryan\\proj", "C:\\Users\\Ryan", "win32"), true);
    assert.equal(isWithinDir("C:\\Projects\\app", "C:\\", "win32"), true);
    assert.equal(pathLookupKey("C:/Users/Ryan/", "win32"), "c:\\users\\ryan");
    assert.equal(fsPathToFileUri("C:\\Users\\a b", { platform: "win32" }), "file:///C:/Users/a%20b");
    assert.equal(uriToFsPath("file:///C:/Users/a%20b", { platform: "win32" }), "C:\\Users\\a b");
    assert.equal(
      uriToFsPath("file:///c%3A/Users/ryanj/Projects/Sync/bear", { platform: "linux" }),
      "c:\\Users\\ryanj\\Projects\\Sync\\bear",
    );
    assert.equal(
      uriToFsPath("file:///c%3A%5CUsers%5Cryanj%5Cproj", { platform: "linux" }),
      "c:\\Users\\ryanj\\proj",
    );
    assert.equal(uriBasename("C:\\Users\\Ryan\\agyremote"), "agyremote");
    assert.equal(
      contractHome("c:\\Users\\Ryan\\Projects\\app", { platform: "win32", homeDir: "C:\\Users\\Ryan" }),
      "~\\Projects\\app",
    );

    assert.throws(() => resolveContained(tmpDir, "C:\\etc\\passwd"), (e) => e.statusCode === 403);
    assert.throws(() => resolveContained(tmpDir, "\\\\server\\share\\x"), (e) => e.statusCode === 403);
    const subDir = path.join(tmpDir, "sub");
    fs.mkdirSync(subDir);
    fs.writeFileSync(path.join(subDir, "ok.js"), "1;\n");
    const contained = resolveContained(tmpDir, "sub/ok.js");
    assert.equal(contained.relPath, "sub/ok.js");

    // 4. atomicWriteFileSync retries transient EPERM/EBUSY on win32 and cleans up on error
    let attempts = 0;
    const targetFile = path.join(tmpDir, "atomic.json");
    atomicWriteFileSync(targetFile, '{"ok":true}\n', 0o600, {
      platform: "win32",
      renameFn(src, dst) {
        attempts += 1;
        if (attempts < 3) {
          const err = new Error("locked");
          err.code = attempts === 1 ? "EPERM" : "EBUSY";
          throw err;
        }
        fs.renameSync(src, dst);
      },
    });
    assert.equal(attempts, 3);
    assert.equal(fs.readFileSync(targetFile, "utf8"), '{"ok":true}\n');

    assert.throws(() => {
      atomicWriteFileSync(targetFile, "bad", 0o600, {
        platform: "win32",
        renameFn() {
          const err = new Error("fatal");
          err.code = "EINVAL";
          throw err;
        },
      });
    });
    const leftoverTemps = fs.readdirSync(tmpDir).filter((n) => n.startsWith(".atomic.json.tmp."));
    assert.equal(leftoverTemps.length, 0);

    // 5. AGYREMOTE_TRUST_PROXY=1 strips ::ffff: and validates CF-Connecting-IP
    assert.equal(
      getClientIp(
        { socket: { remoteAddress: "::ffff:127.0.0.1" }, headers: { "cf-connecting-ip": "203.0.113.9, 10.0.0.1" } },
        { trustProxy: true },
      ),
      "203.0.113.9",
    );
    assert.equal(
      getClientIp(
        { socket: { remoteAddress: "::ffff:127.0.0.1" }, headers: { "cf-connecting-ip": "not-an-ip" } },
        { trustProxy: true },
      ),
      "127.0.0.1",
    );
    assert.equal(
      getClientIp(
        { socket: { remoteAddress: "198.51.100.7" }, headers: { "cf-connecting-ip": "203.0.113.9" } },
        { trustProxy: true },
      ),
      "198.51.100.7",
    );

    // 6. LoginRateLimiter caps failures map at 4096 entries
    const rl = new LoginRateLimiter();
    const now = Date.now();
    for (let i = 0; i < 4200; i++) {
      rl.recordFailure(`10.0.${Math.floor(i / 250)}.${i % 250}`, now);
    }
    assert.ok(rl.failures.size <= 4096);

    // 6b. Byte-budgeted buildUsageSyncBatches splits by serialized byte size & skips oversized transcripts
    const smallSteps = [{ type: "MODEL_CALL", text: "a".repeat(120) }];
    const e1 = serializeTranscriptForSync("c1", { mtimeNs: 1n, size: 10, steps: smallSteps });
    const e2 = serializeTranscriptForSync("c2", { mtimeNs: 2n, size: 10, steps: smallSteps });
    const e3 = serializeTranscriptForSync("c3", { mtimeNs: 3n, size: 10, steps: smallSteps });
    const huge = serializeTranscriptForSync("huge", {
      mtimeNs: 4n,
      size: 2000,
      steps: [{ type: "MODEL_CALL", text: "z".repeat(1500) }],
    });
    const packed = buildUsageSyncBatches([e1, e2, huge, e3], {
      maxBatchCount: 25,
      maxBatchBytes: 350,
      maxSingleBytes: 1000,
    });
    assert.equal(packed.batches.length, 3);
    assert.deepEqual(
      packed.skippedCids.map((s) => s.cid),
      ["huge"],
    );

    // 6c. TranscriptUsageStore preserves _rawTranscripts and records readError on transient brain readdir failure
    const gRoot = path.join(tmpDir, "gem-diag");
    writeTranscriptJsonl(gRoot, "cid-ok", [makeModelStep({ ts: new Date().toISOString() })]);
    let throwPerm = false;
    const diagStore = new TranscriptUsageStore({
      geminiRoot: gRoot,
      readdirSyncFn: (dir, opts) => {
        if (throwPerm) {
          throw Object.assign(new Error("EPERM"), { code: "EPERM" });
        }
        return fs.readdirSync(dir, opts);
      },
    });
    const firstRaw = diagStore.getRawState();
    assert.equal(firstRaw.rawTranscripts.size, 1);
    assert.equal(firstRaw.usageScan?.brainExists, true);
    assert.equal(firstRaw.usageScan?.readError, null);
    throwPerm = true;
    const errRaw = diagStore.getRawState();
    assert.equal(errRaw.rawTranscripts.size, 1);
    assert.equal(errRaw.usageScan?.readError, "EPERM");

    // 6d. SpokeAgent._performSync never emits deletedCids when usageScan.readError is set
    const sentSyncPayloads = [];
    const mockSpokeAgent = new SpokeAgent({
      hubUrl: "https://hub.example.test",
      token: "pc.abc123",
      configDir: tmpDir,
      geminiRoot: gRoot,
      syncIntervalMs: 0,
      skipInternalServer: true,
    });
    mockSpokeAgent.usageStore = diagStore;
    mockSpokeAgent.ws = {
      connected: true,
      sendJson(msg) {
        sentSyncPayloads.push(msg);
        if (msg.type === "usage_sync" && msg.batchId) {
          queueMicrotask(() => {
            const p = mockSpokeAgent._pendingAcks.get(msg.batchId);
            if (p) {
              mockSpokeAgent._pendingAcks.delete(msg.batchId);
              clearTimeout(p.timer);
              p.resolve({ ok: true });
            }
          });
        }
        return true;
      },
    };
    mockSpokeAgent._remoteManifest = { "cid-ok": "1:10", "cid-remote-only": "2:20" };
    await mockSpokeAgent._performSync();
    const errSyncFrame = sentSyncPayloads.find((m) => m.type === "usage_sync");
    assert.ok(errSyncFrame);
    assert.deepEqual(errSyncFrame.deletedCids, []);
    assert.equal(errSyncFrame.usageScan?.readError, "EPERM");

    // 7. runPairCli reads pairing code + CF Access headers from env (never argv) and writes 0600 spoke.json
    const pairCfgDir = path.join(tmpDir, "pair-cfg");
    const prevEnv = {
      AGYREMOTE_PAIR_CODE: process.env.AGYREMOTE_PAIR_CODE,
      AGYREMOTE_CF_ACCESS_CLIENT_ID: process.env.AGYREMOTE_CF_ACCESS_CLIENT_ID,
      AGYREMOTE_CF_ACCESS_CLIENT_SECRET: process.env.AGYREMOTE_CF_ACCESS_CLIENT_SECRET,
    };
    process.env.AGYREMOTE_PAIR_CODE = "agy_pair_secret123";
    process.env.AGYREMOTE_CF_ACCESS_CLIENT_ID = "cf-id";
    process.env.AGYREMOTE_CF_ACCESS_CLIENT_SECRET = "cf-sec";
    let capturedPairReq = null;
    try {
      const pairRes = await runPairCli(["--hub", "https://agy.ko6lvm.org", "--label", "Mac"], {
        configDir: pairCfgDir,
        appVersion: "0.3.18",
        async fetchFn(url, init) {
          capturedPairReq = { url, headers: init.headers, body: JSON.parse(init.body) };
          return {
            ok: true,
            status: 200,
            async text() {
              return JSON.stringify({ ok: true, nodeId: "mac", label: "Mac", token: "mac.abc123" });
            },
          };
        },
      });
      assert.equal(capturedPairReq.url, "https://agy.ko6lvm.org/api/nodes/pair");
      assert.equal(capturedPairReq.headers["CF-Access-Client-Id"], "cf-id");
      assert.equal(capturedPairReq.headers["CF-Access-Client-Secret"], "cf-sec");
      assert.equal(capturedPairReq.body.code, "agy_pair_secret123");
      const spokeDoc = JSON.parse(fs.readFileSync(getSpokeConfigPath({ configDir: pairCfgDir }), "utf8"));
      assert.equal(spokeDoc.nodeId, "mac");
      assert.equal(spokeDoc.token, "mac.abc123");
      assert.equal(pairRes.nodeId, "mac");
    } finally {
      for (const [k, v] of Object.entries(prevEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Hub <-> Spoke pairing, /ws/node usage/quota sync, dedup, offline calibration, and 4401 revocation", async () => {
  const root = makeTempDir("agy-fed-");
  const hubConfigDir = path.join(root, "hub-cfg");
  const hubGeminiRoot = path.join(root, "hub-gemini");
  const hubProjectsDir = path.join(hubGeminiRoot, "config", "projects");
  const spokeConfigDir = path.join(root, "spoke-cfg");
  const spokeGeminiRoot = path.join(root, "spoke-gemini");
  const spokeProjectsDir = path.join(spokeGeminiRoot, "config", "projects");

  fs.mkdirSync(hubProjectsDir, { recursive: true });
  fs.mkdirSync(spokeProjectsDir, { recursive: true });

  const now = Date.now();
  const ts1 = new Date(now - 30 * 60 * 1000).toISOString();
  const ts2 = new Date(now - 20 * 60 * 1000).toISOString();
  const ts3 = new Date(now - 10 * 60 * 1000).toISOString();
  const resetIso = new Date(now + 4 * 3600 * 1000).toISOString();

  // Hub local project sharing the same project name "MacApp" under a different ID + local transcript
  fs.writeFileSync(
    path.join(hubProjectsDir, "proj-linux-dup.json"),
    JSON.stringify({
      id: "proj-linux-dup",
      name: "MacApp",
      projectResources: { resources: [{ folderUri: `file://${path.join(root, "local-macapp")}` }] },
    }),
  );
  writeTranscriptJsonl(hubGeminiRoot, "cid-local-1", [
    makeModelStep({ ts: ts1, stepIndex: 1, input: 1_000_000, cache: 0, output: 0 }),
  ]);
  writeSummaryDb(hubGeminiRoot, [
    {
      cid: "cid-local-1",
      title: "Local MacApp Chat",
      workspaceUris: `file://${path.join(root, "local-macapp")}`,
      projectId: "proj-linux-dup",
    },
  ]);

  // Spoke projects + transcripts (including BigInt mtimeNs & a shared step signature + unique step)
  fs.writeFileSync(
    path.join(spokeProjectsDir, "proj-mac.json"),
    JSON.stringify({
      id: "proj-mac",
      name: "MacApp",
      projectResources: { resources: [{ folderUri: "file:///Users/ryan/Projects/MacApp" }] },
    }),
  );
  writeTranscriptJsonl(spokeGeminiRoot, "cid-spoke-1", [
    makeModelStep({ ts: ts1, stepIndex: 1, input: 1_000_000, cache: 0, output: 0 }), // duplicates cid-local-1
    makeModelStep({ ts: ts2, stepIndex: 2, input: 1_000_000, cache: 0, output: 0 }), // unique spoke step
  ]);
  writeTranscriptJsonl(spokeGeminiRoot, "cid-spoke-2", [
    makeModelStep({ ts: ts3, stepIndex: 1, input: 500_000, cache: 0, output: 0 }),
  ]);
  writeSummaryDb(spokeGeminiRoot, [
    {
      cid: "cid-spoke-1",
      title: "Spoke Chat 1",
      workspaceUris: "file:///Users/ryan/Projects/MacApp",
      projectId: "proj-mac",
    },
    {
      cid: "cid-spoke-2",
      title: "Spoke Chat 2",
      workspaceUris: "file:///Users/ryan/Projects/MacApp",
      projectId: "proj-mac",
    },
  ]);

  // Spoke passive statusline with fast +10min clock (Hub must clamp to receive time + 5s)
  const spokeStatuslinePath = path.join(spokeConfigDir, "statusline_quota.json");
  fs.mkdirSync(spokeConfigDir, { recursive: true });
  fs.writeFileSync(
    spokeStatuslinePath,
    JSON.stringify({
      updated_at: new Date(now + 10 * 60 * 1000).toISOString(),
      quota: {
        "gemini-5h": {
          reset_time: resetIso,
          remaining_fraction: 0.9, // 10% used
        },
      },
    }),
  );

  // Verify serializeTranscriptForSync never leaves BigInt in JSON
  const sampleJson = JSON.stringify(
    serializeTranscriptForSync("x", { mtimeNs: 1234567890123456789n, size: 42n, firstTsMs: now, steps: [] }),
  );
  assert.ok(sampleJson.includes('"mtimeNs":"1234567890123456789"'));

  const hubApp = createAppServer({
    host: "127.0.0.1",
    port: 0,
    configDir: hubConfigDir,
    geminiRoot: hubGeminiRoot,
    projectsDir: hubProjectsDir,
    homeDir: root,
  });

  // Hub custom title for spoke chat cid-spoke-1 (Hub owns chat_meta.json)
  hubApp.server.listen(0, "127.0.0.1");
  await new Promise((resolve) => hubApp.server.once("listening", resolve));
  const { port: hubPort } = hubApp.server.address();
  const hubBaseUrl = `http://127.0.0.1:${hubPort}`;
  const cookie = await loginHubCookie(hubBaseUrl);

  let agent = null;
  let agent2 = null;
  try {
    // Set custom title for cid-spoke-1 on Hub and save collapsed rule
    await fetch(`${hubBaseUrl}/api/sessions/cid-spoke-1/meta`, {
      method: "PATCH",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Custom Mac Title" }),
    });

    // 1. Bootstrap omits nodes without multi-node header and includes them with X-AgyRemote-MultiNode: 1
    const legacyBoot = await fetch(`${hubBaseUrl}/api/bootstrap`, { headers: { Cookie: cookie } }).then((r) =>
      r.json(),
    );
    assert.equal("nodes" in legacyBoot, false);

    const multiBoot = await fetch(`${hubBaseUrl}/api/bootstrap`, {
      headers: { Cookie: cookie, "X-AgyRemote-MultiNode": "1" },
    }).then((r) => r.json());
    assert.ok(Array.isArray(multiBoot.nodes));

    // 2. Single-use pairing code + rate-limit on bad code + replay rejection
    const pairCodeRes = await fetch(`${hubBaseUrl}/api/nodes/pair-code`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ label: "MacBook" }),
    });
    assert.equal(pairCodeRes.status, 201);
    const pairCodeData = await pairCodeRes.json();
    assert.equal(pairCodeData.nodeId, "macbook");

    const badPair = await fetch(`${hubBaseUrl}/api/nodes/pair`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: "agy_pair_wrong" }),
    });
    assert.equal(badPair.status, 401);

    const goodPair = await fetch(`${hubBaseUrl}/api/nodes/pair`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: pairCodeData.code, platform: "darwin", arch: "arm64" }),
    }).then((r) => r.json());
    assert.equal(goodPair.ok, true);
    assert.ok(goodPair.token.startsWith("macbook."));

    const replayPair = await fetch(`${hubBaseUrl}/api/nodes/pair`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: pairCodeData.code }),
    });
    assert.equal(replayPair.status, 401);

    const nodesDisk = JSON.parse(fs.readFileSync(path.join(hubConfigDir, "nodes.json"), "utf8"));
    const storedSecretLeak = JSON.stringify(nodesDisk).includes(goodPair.token.split(".")[1]);
    assert.equal(storedSecretLeak, false);

    // 3. Privilege separation: AgyNode token rejected on /api/bootstrap, user Bearer rejected on /ws/node
    const nodeOnUserApi = await fetch(`${hubBaseUrl}/api/bootstrap`, {
      headers: { Authorization: `AgyNode ${goodPair.token}` },
    });
    assert.equal(nodeOnUserApi.status, 401);

    const bearerLogin = await fetch(`${hubBaseUrl}/api/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: "admin", returnToken: true, deviceName: "TestPhone" }),
    }).then((r) => r.json());
    const userTokenOnWsNode = new WsClient(`ws://127.0.0.1:${hubPort}/ws/node`, {
      headers: { Authorization: `Bearer ${bearerLogin.token}` },
      pingIntervalMs: 0,
      sleepCheckIntervalMs: 0,
    });
    let rejectedStatus = null;
    await new Promise((resolve) => {
      userTokenOnWsNode.once("auth_rejected", (info) => {
        rejectedStatus = info.statusCode;
        resolve();
      });
      userTokenOnWsNode.connect();
    });
    assert.equal(rejectedStatus, 401);
    userTokenOnWsNode.stop();

    // Watch /ws/acp for node_status without clobbering acp_status
    const acpEvents = [];
    const acpWs = new WsClient(`ws://127.0.0.1:${hubPort}/ws/acp`, {
      headers: { Cookie: cookie },
      pingIntervalMs: 0,
      sleepCheckIntervalMs: 0,
    });
    await new Promise((resolve) => {
      acpWs.once("open", resolve);
      acpWs.connect();
    });
    acpWs.on("message", (raw) => {
      try {
        acpEvents.push(JSON.parse(String(raw)));
      } catch {
        // ignore
      }
    });

    // 4. Boot SpokeAgent and wait for initial sync
    agent = new SpokeAgent({
      hubUrl: hubBaseUrl,
      token: goodPair.token,
      nodeId: "macbook",
      label: "MacBook",
      configDir: spokeConfigDir,
      geminiRoot: spokeGeminiRoot,
      projectsDir: spokeProjectsDir,
      statuslinePaths: [spokeStatuslinePath],
      createServerFn: createAppServer,
      syncIntervalMs: 0,
      wsOptions: { pingIntervalMs: 0, sleepCheckIntervalMs: 0 },
    });
    await agent.start();

    await waitFor(async () => {
      const nodes = hubApp.nodeRegistry.listNodes();
      if (!nodes[0]?.online || nodes[0]?.transcriptCount !== 2) return false;
      const q = await fetch(`${hubBaseUrl}/api/quota`, { headers: { Cookie: cookie } }).then((r) =>
        r.json(),
      );
      return Boolean(q.available);
    });

    // Verify usage merged across local + spoke, deduped shared step once, and preserved Hub custom title
    const mergedUsage = await fetch(`${hubBaseUrl}/api/usage?since=24h`, {
      headers: { Cookie: cookie },
    }).then((r) => r.json());

    assert.equal(mergedUsage.summary.chats_total, 3);
    assert.equal(mergedUsage.summary.calls, 3); // 1 local + 1 unique on spoke-1 + 1 on spoke-2 (shared step deduped!)
    assert.ok(mergedUsage.scan.deduped_steps >= 1);
    assert.equal(mergedUsage.nodes.length, 2);
    const spokeChatRow = mergedUsage.chats.find((c) => c.cid === "cid-spoke-1");
    assert.equal(spokeChatRow?.title, "Custom Mac Title");
    assert.equal(spokeChatRow?.node_id, "macbook");
    assert.equal(spokeChatRow?.node_label, "MacBook");

    // Verify device filter isolates only macbook chats and filters BEFORE collapsed_projects grouping
    const macOnlyUsage = await fetch(`${hubBaseUrl}/api/usage?since=24h&device=macbook`, {
      headers: { Cookie: cookie },
    }).then((r) => r.json());
    assert.equal(macOnlyUsage.summary.chats_total, 2);
    assert.equal(macOnlyUsage.summary.calls, 2);
    assert.equal(macOnlyUsage.nodes.length, 2);

    await fetch(`${hubBaseUrl}/api/usage/config`, {
      method: "PUT",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ collapsed_projects: ["MacApp"] }),
    });
    const collapsedMac = await fetch(`${hubBaseUrl}/api/usage?since=24h&device=macbook`, {
      headers: { Cookie: cookie },
    }).then((r) => r.json());
    assert.equal(collapsedMac.chats.length, 1);
    assert.equal(collapsedMac.chats[0].is_collapsed_project, true);
    assert.equal(collapsedMac.chats[0].project_id, "proj-mac");
    assert.equal(collapsedMac.chats[0].project_name, "MacApp");
    await fetch(`${hubBaseUrl}/api/usage/config`, {
      method: "PUT",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ collapsed_projects: [] }),
    });

    // Verify LiveQuotaStore clamped fast clock & calibrated implied cap across all devices
    const quotaOnline = await fetch(`${hubBaseUrl}/api/quota`, {
      headers: { Cookie: cookie },
    }).then((r) => r.json());
    assert.equal(quotaOnline.available, true);
    assert.equal(quotaOnline.calibrationPartial, false);
    assert.ok(Date.parse(quotaOnline.fetchedAt) <= Date.now() + 5500);
    const g5hOnline = quotaOnline.buckets.find((b) => b.id === "gemini-5h");
    assert.ok(g5hOnline.burnedUsd > 0);
    assert.ok(Math.abs(g5hOnline.impliedCapUsd - g5hOnline.burnedUsd / 0.1) < 0.25);

    // Verify deletion tombstone removes cid-spoke-2 on Hub
    fs.rmSync(path.join(spokeGeminiRoot, "brain", "cid-spoke-2"), { recursive: true, force: true });
    await agent.syncNow();
    const afterDeleteUsage = await fetch(`${hubBaseUrl}/api/usage?since=24h`, {
      headers: { Cookie: cookie },
    }).then((r) => r.json());
    assert.equal(afterDeleteUsage.summary.chats_total, 2);

    // 5. Disconnect Spoke -> Hub retains SQLite usage cache for calibration & sets calibrationPartial: true
    await agent.shutdown();
    agent = null;
    await waitFor(() => !hubApp.nodeRegistry.listNodes()[0]?.online);
    await waitFor(() => acpEvents.some((e) => e.type === "node_status" && e.nodeId === "macbook" && !e.online));
    assert.equal(
      acpEvents.some((e) => e.type === "acp_status" && e.status?.connected === false && e.nodeId === "macbook"),
      false,
    );

    const quotaOffline = await fetch(`${hubBaseUrl}/api/quota`, {
      headers: { Cookie: cookie },
    }).then((r) => r.json());
    assert.equal(quotaOffline.calibrationPartial, true);
    assert.equal(quotaOffline.staleNodes.length, 1);
    assert.equal(quotaOffline.staleNodes[0].node_id, "macbook");
    const g5hOffline = quotaOffline.buckets.find((b) => b.id === "gemini-5h");
    assert.equal(g5hOffline.burnedUsd, afterDeleteUsage.summary.gemini_cost_usd);

    // 6. Revoke node closes live WS with 4401 and removes node usage + quota slot
    agent2 = new SpokeAgent({
      hubUrl: hubBaseUrl,
      token: goodPair.token,
      nodeId: "macbook",
      label: "MacBook",
      configDir: spokeConfigDir,
      geminiRoot: spokeGeminiRoot,
      projectsDir: spokeProjectsDir,
      statuslinePaths: [spokeStatuslinePath],
      skipInternalServer: true,
      syncIntervalMs: 0,
      wsOptions: { pingIntervalMs: 0, sleepCheckIntervalMs: 0 },
    });
    await agent2.start();
    await waitFor(() => hubApp.nodeRegistry.listNodes()[0]?.online);

    let revokedOnSpoke = false;
    agent2.once("auth_rejected", () => {
      revokedOnSpoke = true;
    });

    const delRes = await fetch(`${hubBaseUrl}/api/nodes/macbook`, {
      method: "DELETE",
      headers: { Cookie: cookie },
    });
    assert.equal(delRes.status, 200);
    await waitFor(() => revokedOnSpoke);

    const postRevokeUsage = await fetch(`${hubBaseUrl}/api/usage?since=24h`, {
      headers: { Cookie: cookie },
    }).then((r) => r.json());
    assert.equal(postRevokeUsage.summary.chats_total, 1);
    assert.equal(postRevokeUsage.nodes.length, 1);

    // 7. Unpaired --spoke gives actionable error; --spoke with AGYREMOTE_PAIR_CODE auto-pairs, clears env, and broadcasts paired + online
    const unpairedDir = path.join(root, "unpaired-cfg");
    await assert.rejects(
      () => runSpokeCli(["--spoke"], { configDir: unpairedDir, skipInternalServer: true }),
      /Not paired yet/,
    );

    const winPairRes = await fetch(`${hubBaseUrl}/api/nodes/pair-code`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ label: "Win" }),
    }).then((r) => r.json());
    assert.ok(winPairRes.code && winPairRes.nodeId);

    acpEvents.length = 0;
    const winCfgDir = path.join(root, "win-auto-cfg");
    const prevAutoCode = process.env.AGYREMOTE_PAIR_CODE;
    process.env.AGYREMOTE_PAIR_CODE = winPairRes.code;
    let autoAgent = null;
    try {
      autoAgent = await runSpokeCli(["--spoke", "--hub", hubBaseUrl, "--label", "Win"], {
        configDir: winCfgDir,
        geminiRoot: spokeGeminiRoot,
        projectsDir: spokeProjectsDir,
        statuslinePaths: [],
        skipInternalServer: true,
        syncIntervalMs: 0,
        wsOptions: { pingIntervalMs: 0, sleepCheckIntervalMs: 0 },
        appVersion: "0.3.19",
      });
      assert.equal(process.env.AGYREMOTE_PAIR_CODE, undefined);
      assert.ok(fs.existsSync(getSpokeConfigPath({ configDir: winCfgDir })));
      await waitFor(() =>
        acpEvents.some((e) => e.type === "node_status" && e.nodeId === winPairRes.nodeId && e.paired === true),
      );
      await waitFor(() =>
        acpEvents.some((e) => e.type === "node_status" && e.nodeId === winPairRes.nodeId && e.online === true),
      );

      // Verify node_status_update propagates providers + usageScan and sanitizes unknown capabilities
      autoAgent.ws.sendJson({
        type: "node_hello",
        platform: "win32",
        arch: "x64",
        capabilities: { noTerminal: false, bogusExtra: "drop-me" },
        providers: { agy: { enabled: true, connected: true, version: "1.5.22", name: "Antigravity ACP" } },
      });
      await waitFor(() =>
        acpEvents.some(
          (e) => e.type === "node_status" && e.nodeId === winPairRes.nodeId && e.providers?.agy?.connected,
        ),
      );
      const winNode = hubApp.nodeRegistry.listNodes().find((n) => n.id === winPairRes.nodeId);
      assert.equal(winNode?.providers?.agy?.version, "1.5.22");
      assert.equal(winNode?.capabilities?.bogusExtra, undefined);
      assert.equal(winNode?.usageScan?.brainExists, true);

      // Verify rate limiter isolation: exhausting /api/login must NOT block /api/nodes/pair, and vice versa
      for (let i = 0; i < 12; i++) {
        await fetch(`${hubBaseUrl}/api/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ password: "wrong" }),
        });
      }
      const blockedLogin = await fetch(`${hubBaseUrl}/api/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: "admin" }),
      });
      assert.equal(blockedLogin.status, 429);
      const pairStillAllowed = await fetch(`${hubBaseUrl}/api/nodes/pair`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: "agy_pair_wrong" }),
      });
      assert.equal(pairStillAllowed.status, 401);
    } finally {
      if (prevAutoCode === undefined) delete process.env.AGYREMOTE_PAIR_CODE;
      else process.env.AGYREMOTE_PAIR_CODE = prevAutoCode;
      await autoAgent?.shutdown();
    }

    // 8. Restarting `node server.js --spoke` with stale AGYREMOTE_PAIR_CODE (and no --hub) ignores it when spoke.json exists
    let staleRestartAgent = null;
    const prevStaleCode = process.env.AGYREMOTE_PAIR_CODE;
    process.env.AGYREMOTE_PAIR_CODE = "agy_pair_stale_leftover";
    try {
      await waitFor(() => !hubApp.nodeRegistry.listNodes().find((n) => n.id === winPairRes.nodeId)?.online);
      staleRestartAgent = await runSpokeCli(["--spoke"], {
        configDir: winCfgDir,
        geminiRoot: spokeGeminiRoot,
        projectsDir: spokeProjectsDir,
        statuslinePaths: [],
        skipInternalServer: true,
        syncIntervalMs: 0,
        wsOptions: { pingIntervalMs: 0, sleepCheckIntervalMs: 0 },
        appVersion: "0.3.21",
      });
      assert.equal(process.env.AGYREMOTE_PAIR_CODE, undefined);
      await waitFor(() => hubApp.nodeRegistry.listNodes().find((n) => n.id === winPairRes.nodeId)?.online);
    } finally {
      if (prevStaleCode === undefined) delete process.env.AGYREMOTE_PAIR_CODE;
      else process.env.AGYREMOTE_PAIR_CODE = prevStaleCode;
      await staleRestartAgent?.shutdown();
    }

    acpWs.stop();
  } finally {
    await agent?.shutdown();
    await agent2?.shutdown();
    await hubApp.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
