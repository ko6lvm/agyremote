import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { isVersionBelow } from "../lib/node_registry.js";
import { LoginRateLimiter, getClientIp } from "../lib/auth.js";
import {
  atomicWriteFileSync,
  buildSpawnCommand,
  contractHome,
  findExecutableBinary,
  isExecutableFile,
  loadConfig,
  resolveOpenCodeBinary,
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
import {
  SAFETY_MONITOR_UNATTRIBUTED_CID,
  TranscriptUsageStore,
  getChatDetail,
  queryUsage,
} from "../lib/usage.js";
import { resolveContained } from "../lib/workspace.js";
import { WsClient } from "../lib/ws_client.js";
import { createAppServer } from "../server.js";

const PKG_VERSION = JSON.parse(
  fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"),
).version;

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
    assert.equal(normalizeFsPath("C:\\Users\\dev\\"), "C:\\Users\\dev");
    assert.equal(isWithinDir("c:\\users\\dev\\proj", "C:\\Users\\Dev", "win32"), true);
    assert.equal(isWithinDir("C:\\Projects\\app", "C:\\", "win32"), true);
    assert.equal(pathLookupKey("C:/Users/Dev/", "win32"), "c:\\users\\dev");
    assert.equal(fsPathToFileUri("C:\\Users\\a b", { platform: "win32" }), "file:///C:/Users/a%20b");
    assert.equal(uriToFsPath("file:///C:/Users/a%20b", { platform: "win32" }), "C:\\Users\\a b");
    assert.equal(
      uriToFsPath("file:///c%3A/Users/dev/Projects/Sync/bear", { platform: "linux" }),
      "c:\\Users\\dev\\Projects\\Sync\\bear",
    );
    assert.equal(
      uriToFsPath("file:///c%3A%5CUsers%5Cdev%5Cproj", { platform: "linux" }),
      "c:\\Users\\dev\\proj",
    );
    assert.equal(uriBasename("C:\\Users\\Dev\\agyremote"), "agyremote");
    assert.equal(
      contractHome("c:\\Users\\Dev\\Projects\\app", { platform: "win32", homeDir: "C:\\Users\\Dev" }),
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
      const pairRes = await runPairCli(["--hub", "https://agy.example.com", "--label", "Mac"], {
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
      assert.equal(capturedPairReq.url, "https://agy.example.com/api/nodes/pair");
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
      projectResources: { resources: [{ folderUri: "file:///Users/dev/Projects/MacApp" }] },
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
      workspaceUris: "file:///Users/dev/Projects/MacApp",
      projectId: "proj-mac",
    },
    {
      cid: "cid-spoke-2",
      title: "Spoke Chat 2",
      workspaceUris: "file:///Users/dev/Projects/MacApp",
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

    // Verify deletion tombstone preserves cid-spoke-2 on Hub with deleted_on_disk: true (no redundant re-sends)
    const sentSyncPayloadsAfterDel = [];
    const origSendJson = agent.ws.sendJson.bind(agent.ws);
    agent.ws.sendJson = (msg) => {
      if (msg?.type === "usage_sync") sentSyncPayloadsAfterDel.push(msg);
      return origSendJson(msg);
    };
    fs.rmSync(path.join(spokeGeminiRoot, "brain", "cid-spoke-2"), { recursive: true, force: true });
    await agent.syncNow();
    assert.equal(sentSyncPayloadsAfterDel.length, 1);
    assert.deepEqual(sentSyncPayloadsAfterDel[0].deletedCids, ["cid-spoke-2"]);
    assert.ok(hubApp.nodeRegistry.getUsageManifest("macbook")["cid-spoke-2"]?.endsWith(":deleted"));

    // Second syncNow must NOT re-emit already-tombstoned cid-spoke-2
    await agent.syncNow();
    assert.equal(sentSyncPayloadsAfterDel.length, 1);

    const afterDeleteUsage = await fetch(`${hubBaseUrl}/api/usage?since=24h`, {
      headers: { Cookie: cookie },
    }).then((r) => r.json());
    assert.equal(afterDeleteUsage.summary.chats_total, 3);
    const deletedSpokeRow = afterDeleteUsage.chats.find((c) => c.cid === "cid-spoke-2");
    assert.ok(deletedSpokeRow);
    assert.equal(deletedSpokeRow.deleted_on_disk, true);
    assert.equal(deletedSpokeRow.node_id, "macbook");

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
      await staleRestartAgent.syncNow();
      assert.equal(process.env.AGYREMOTE_PAIR_CODE, undefined);
      await waitFor(() => hubApp.nodeRegistry.listNodes().find((n) => n.id === winPairRes.nodeId)?.online);

      // 9. Revoking spoke with ?preserveUsage=1 promotes spoke transcripts into Hub state.sqlite
      const preserveDelRes = await fetch(`${hubBaseUrl}/api/nodes/${winPairRes.nodeId}?preserveUsage=1`, {
        method: "DELETE",
        headers: { Cookie: cookie },
      });
      assert.equal(preserveDelRes.status, 200);
      const preserveDelJson = await preserveDelRes.json();
      assert.equal(preserveDelJson.preserveUsage, true);
      const promotedUsage = await fetch(`${hubBaseUrl}/api/usage?since=24h`, {
        headers: { Cookie: cookie },
      }).then((r) => r.json());
      const preservedSpokeChat = promotedUsage.chats.find((c) => c.cid === "cid-spoke-1");
      assert.ok(preservedSpokeChat);
      assert.equal(preservedSpokeChat.node_id, winPairRes.nodeId);
      assert.equal(preservedSpokeChat.node_label, "Win");
      assert.equal(preservedSpokeChat.deleted_on_disk, true);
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

test("Milestone 2: Hub <-> Spoke HTTP/binary tunnel, live node_events, remote inspector, offline cache, settings sync & lockMachineConfig", async () => {
  const root = makeTempDir("agy-m2-");
  const hubCfgDir = path.join(root, "hub-cfg");
  const hubHome = path.join(root, "hub-home");
  const hubProjectsDir = path.join(hubGeminiRoot(root), "projects");
  const hubGeminiRootPath = path.join(root, "hub-gemini");
  const hubProjRoot = path.join(hubHome, "Projects", "local-app");
  fs.mkdirSync(hubProjRoot, { recursive: true });
  fs.mkdirSync(path.join(hubGeminiRootPath, "projects"), { recursive: true });

  const spokeCfgDir = path.join(root, "spoke-cfg");
  const spokeHome = path.join(root, "spoke-home");
  const spokeGeminiRoot = path.join(root, "spoke-gemini");
  const spokeProjectsDir = path.join(root, "spoke-projects");
  const spokeProjRoot = path.join(spokeHome, "Projects", "spoke-proj");
  fs.mkdirSync(spokeProjRoot, { recursive: true });
  fs.mkdirSync(spokeProjectsDir, { recursive: true });

  function hubGeminiRoot(base) {
    return path.join(base, "hub-gemini");
  }

  // Seed sample files inside spoke workspace for /tree, /file, and >64 KiB + SVG /raw forwarding
  fs.writeFileSync(path.join(spokeProjRoot, "README.md"), "# Spoke Project\n\nRemote readme body.\n", "utf8");
  fs.writeFileSync(
    path.join(spokeProjRoot, "diagram.svg"),
    '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16"/></svg>',
    "utf8",
  );
  const bigPngPayload = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.alloc(92 * 1024, 0x5a),
  ]);
  fs.writeFileSync(path.join(spokeProjRoot, "big.png"), bigPngPayload);

  // Seed existing transcript & Antigravity project on Spoke so offline cache + inventory merge are exercised
  const seededCid = "sp-sess-1";
  const seededLogsDir = path.join(spokeGeminiRoot, "brain", seededCid, ".system_generated", "logs");
  fs.mkdirSync(seededLogsDir, { recursive: true });
  fs.writeFileSync(
    path.join(seededLogsDir, "transcript_full.jsonl"),
    [
      JSON.stringify({
        type: "USER_INPUT",
        step_index: 0,
        created_at: "2026-12-01T10:00:00Z",
        content: "Inspect spoke repo",
      }),
      JSON.stringify({
        type: "PLANNER_RESPONSE",
        step_index: 1,
        created_at: "2026-12-01T10:00:03Z",
        model: "gemini-4-neon-high",
        content: "Everything looks good on the spoke.",
        input_tokens: 100,
        output_tokens: 25,
      }),
    ].join("\n") + "\n",
    "utf8",
  );
  writeTranscriptJsonl(spokeGeminiRoot, seededCid, [
    makeModelStep({ ts: "2026-12-01T10:00:03Z", stepIndex: 1 }),
  ]);
  writeSummaryDb(spokeGeminiRoot, [
    {
      cid: seededCid,
      title: "Spoke Seeded Chat",
      workspaceUris: fsPathToFileUri(spokeProjRoot),
      projectId: "proj-sp-1",
    },
  ]);
  const spProjMetaDir = path.join(spokeProjectsDir, "spoke-proj");
  fs.mkdirSync(spProjMetaDir, { recursive: true });
  fs.writeFileSync(path.join(spProjMetaDir, ".project_root"), spokeProjRoot, "utf8");

  class MockTunnelAcp extends EventEmitter {
    constructor(sessions = []) {
      super();
      this.loadedSessions = new Map();
      this.pendingPermissions = new Map();
      this.pendingQuestions = new Map();
      this.seeded = [...sessions];
      this.created = [];
      this.canceled = [];
      this.resolvedPerms = [];
      this.restartCount = 0;
    }
    isEnabled() {
      return true;
    }
    getStatus() {
      return { connected: true, enabled: true, version: "1.5.22", name: "Mock ACP" };
    }
    async ensureStarted() {}
    async restartIfNeeded() {
      this.restartCount += 1;
    }
    async listSessions() {
      return [...this.seeded, ...this.created];
    }
    getLoadedSession(id) {
      return this.loadedSessions.get(id) || null;
    }
    getSessionPage() {
      return null;
    }
    async createSession({ cwd }) {
      const s = {
        sessionId: "sp-new-1",
        provider: "agy",
        cwd: cwd || "",
        title: "New Spoke Chat",
        acpAttached: true,
        busy: false,
        canDelete: true,
        configOptions: [],
        availableCommands: [],
        messages: [],
      };
      this.created.push(s);
      this.loadedSessions.set(s.sessionId, s);
      this.emit("session_event", { type: "session_started", sessionId: s.sessionId });
      return s;
    }
    async resumeSession({ sessionId, cwd }) {
      const existing =
        this.loadedSessions.get(sessionId) ||
        [...this.seeded, ...this.created].find((s) => s.sessionId === sessionId) || {
          sessionId,
          provider: "agy",
          cwd: cwd || "",
          title: "Resumed",
        };
      existing.acpAttached = true;
      this.loadedSessions.set(sessionId, existing);
      return existing;
    }
    async sendPrompt(sessionId, { text }) {
      const userMessage = { id: `u-${Date.now()}`, role: "user", text: text || "" };
      const sess = this.loadedSessions.get(sessionId);
      if (sess) sess.busy = true;
      setTimeout(() => {
        this.emit("session_event", {
          type: "session_update",
          updateKind: "agent_message_chunk",
          sessionId,
          text: "Working on spoke...",
        });
        this.pendingPermissions.set("req-1", { sessionId });
        this.emit("session_event", {
          type: "permission_request",
          sessionId,
          request: {
            requestId: "req-1",
            sessionId,
            title: "Edit README.md",
            options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }],
          },
        });
      }, 15).unref?.();
      return { ok: true, userMessage, busy: true };
    }
    resolvePermission(requestId, opts) {
      const perm = this.pendingPermissions.get(requestId);
      if (!perm) {
        const err = new Error("Not found");
        err.statusCode = 404;
        throw err;
      }
      this.pendingPermissions.delete(requestId);
      this.resolvedPerms.push({ requestId, ...opts });
      this.emit("session_event", {
        type: "permission_resolved",
        sessionId: perm.sessionId,
        requestId,
      });
      const sess = this.loadedSessions.get(perm.sessionId);
      if (sess) sess.busy = false;
      this.emit("session_event", {
        type: "turn_done",
        sessionId: perm.sessionId,
      });
      return { ok: true, requestId };
    }
    async cancelTurn(sessionId) {
      this.canceled.push(sessionId);
      const sess = this.loadedSessions.get(sessionId);
      if (sess) sess.busy = false;
      this.emit("session_event", { type: "turn_done", sessionId });
      return { ok: true };
    }
    async shutdown() {}
  }

  const hubMockAcp = new MockTunnelAcp([
    {
      sessionId: "local-s1",
      provider: "agy",
      cwd: hubProjRoot,
      title: "Hub Local Chat",
      updatedAt: "2026-12-01T11:00:00Z",
    },
  ]);
  const spokeMockAcp = new MockTunnelAcp([
    {
      sessionId: seededCid,
      provider: "agy",
      cwd: spokeProjRoot,
      title: "Spoke Seeded Chat",
      updatedAt: "2026-12-01T10:00:03Z",
    },
  ]);

  const hubApp = createAppServer({
    host: "127.0.0.1",
    port: 0,
    configDir: hubCfgDir,
    homeDir: hubHome,
    geminiRoot: hubGeminiRootPath,
    projectsDir: hubProjectsDir,
    statuslinePaths: [],
    acpBridge: hubMockAcp,
    terminalManager: { shutdownAll() {} },
  });

  let spokeAgent = null;
  let lockedAgent = null;
  let hubWs = null;
  const lockedCfgDir = path.join(root, "locked-cfg");

  try {
    await new Promise((resolve) => hubApp.server.listen(0, "127.0.0.1", resolve));
    const hubPort = hubApp.server.address().port;
    const hubBaseUrl = `http://127.0.0.1:${hubPort}`;
    const cookie = await loginHubCookie(hubBaseUrl, "admin");
    const wsTokenRes = await hubApp.auth.createSession({ ip: "127.0.0.1", userAgent: "m2-ws" });

    // Pair PC spoke
    const pairCodeRes = await fetch(`${hubBaseUrl}/api/nodes/pair-code`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ label: "PC" }),
    });
    assert.equal(pairCodeRes.status, 201);
    const pairCode = await pairCodeRes.json();

    const prevPairEnv = process.env.AGYREMOTE_PAIR_CODE;
    process.env.AGYREMOTE_PAIR_CODE = pairCode.code;
    try {
      await runPairCli(["--pair", "--hub", hubBaseUrl, "--label", "PC"], {
        configDir: spokeCfgDir,
      });
    } finally {
      if (prevPairEnv === undefined) delete process.env.AGYREMOTE_PAIR_CODE;
      else process.env.AGYREMOTE_PAIR_CODE = prevPairEnv;
    }

    spokeAgent = new SpokeAgent({
      configDir: spokeCfgDir,
      geminiRoot: spokeGeminiRoot,
      projectsDir: spokeProjectsDir,
      homeDir: spokeHome,
      statuslinePaths: [],
      syncIntervalMs: 0,
      wsOptions: { pingIntervalMs: 0, sleepCheckIntervalMs: 0 },
      appVersion: "0.3.22",
      createServerFn: (innerOpts) =>
        createAppServer({
          ...innerOpts,
          acpBridge: spokeMockAcp,
          terminalManager: { shutdownAll() {} },
        }),
    });

    // Listen to Hub /ws/acp?nodes=1
    const hubWsEvents = [];
    hubWs = new WsClient(`ws://127.0.0.1:${hubPort}/ws/acp?nodes=1`, {
      headers: { Authorization: `Bearer ${wsTokenRes.token}` },
      pingIntervalMs: 0,
      sleepCheckIntervalMs: 0,
    });
    hubWs.on("message", (raw, isBin) => {
      if (!isBin) {
        try {
          hubWsEvents.push(JSON.parse(String(raw)));
        } catch {}
      }
    });
    hubWs.connect();
    await waitFor(() => hubWsEvents.some((e) => e.type === "acp_status"));

    await spokeAgent.start();
    await waitFor(() =>
      hubApp.nodeRegistry.listRemoteInventory().sessions.some((s) => s.sessionId === seededCid),
    );
    // Allow top-5 initial transcript cache push to land on Hub
    await waitFor(() => {
      const c = hubApp.nodeRegistry.getCachedTranscript(pairCode.nodeId, seededCid);
      return Array.isArray(c?.messages) && c.messages.length >= 2;
    });

    // 1. Pre-M4 compat gating: without header, remote sessions/workspaces are hidden
    const legacyBoot = await (await fetch(`${hubBaseUrl}/api/bootstrap`, { headers: { Cookie: cookie } })).json();
    assert.equal(legacyBoot.nodes, undefined);
    assert.equal(legacyBoot.sessions.some((s) => s.sessionId === seededCid), false);
    assert.equal(legacyBoot.workspaces.some((w) => w.nodeId === pairCode.nodeId), false);

    const legacySess = await (await fetch(`${hubBaseUrl}/api/sessions`, { headers: { Cookie: cookie } })).json();
    assert.equal(legacySess.sessions.some((s) => s.sessionId === seededCid), false);

    const legacyWs = await (await fetch(`${hubBaseUrl}/api/workspaces`, { headers: { Cookie: cookie } })).json();
    assert.equal(legacyWs.workspaces.some((w) => w.nodeId === pairCode.nodeId), false);

    // 2. Multi-node headers merge sessions, projects, workspaces, nodeDefaults, skillCommandsByNode
    const mnHeaders = { Cookie: cookie, "X-AgyRemote-MultiNode": "1" };
    const bootRes = await (await fetch(`${hubBaseUrl}/api/bootstrap`, { headers: mnHeaders })).json();
    const seededItem = bootRes.sessions.find((s) => s.sessionId === seededCid);
    assert.ok(seededItem);
    assert.equal(seededItem.nodeId, pairCode.nodeId);
    assert.equal(seededItem.nodeLabel, "PC");
    assert.equal(seededItem.nodeOnline, true);
    assert.equal(seededItem.projectKey, `node:${pairCode.nodeId}:proj-sp-1`);
    const pcBootNode = bootRes.nodes.find((n) => n.id === pairCode.nodeId);
    assert.equal(pcBootNode?.hasInventory, true);
    assert.ok((pcBootNode?.sessionCount || 0) >= 1);
    assert.ok(bootRes.nodeDefaults?.[pairCode.nodeId]);
    assert.ok(Array.isArray(bootRes.skillCommandsByNode?.[pairCode.nodeId]));

    // 3. Remote folder creation (POST /api/workspaces)
    const mkWsRes = await fetch(`${hubBaseUrl}/api/workspaces`, {
      method: "POST",
      headers: { ...mnHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({
        nodeId: pairCode.nodeId,
        parentDir: "~/Projects",
        name: "win-app",
        initGit: false,
      }),
    });
    const mkWsData = await mkWsRes.json();
    assert.equal(mkWsRes.status, 201, `POST /api/workspaces failed (${mkWsRes.status}): ${JSON.stringify(mkWsData)}`);
    assert.equal(mkWsData.workspace.nodeId, pairCode.nodeId);
    assert.ok(fs.existsSync(path.join(spokeHome, "Projects", "win-app")));

    // 4. Remote session creation + live node_event streaming + scoped permission resolution
    const createSessRes = await fetch(`${hubBaseUrl}/api/sessions`, {
      method: "POST",
      headers: { ...mnHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({ nodeId: pairCode.nodeId, cwd: spokeProjRoot }),
    });
    assert.equal(createSessRes.status, 201);
    const createdSess = await createSessRes.json();
    assert.equal(createdSess.sessionId, "sp-new-1");
    assert.equal(createdSess.nodeId, pairCode.nodeId);
    assert.ok(createdSess.projectKey.startsWith(`node:${pairCode.nodeId}:`));

    // Verify stale inventory_update without the brand-new session cannot wipe Hub ownership (_pinnedSessions),
    // and Spoke getSpokeInventory() includes all loaded bridge sessions even before listSessions() disk index catches up.
    hubApp.nodeRegistry._setNodeInventory(pairCode.nodeId, {
      sessions: [{ sessionId: seededCid, cwd: spokeProjRoot, title: "Spoke Seeded Chat" }],
      loadedSessions: [],
    });
    assert.equal(hubApp.nodeRegistry.resolveSessionNode("sp-new-1"), pairCode.nodeId);

    spokeMockAcp.loadedSessions.set("ephemeral-loaded-9", { sessionId: "ephemeral-loaded-9", cwd: spokeProjRoot });
    const freshSpokeInv = await spokeAgent.spokeServer.getSpokeInventory();
    assert.ok(freshSpokeInv.loadedSessions.includes("ephemeral-loaded-9"));
    assert.ok(freshSpokeInv.loadedSessions.includes("sp-new-1"));
    spokeMockAcp.loadedSessions.delete("ephemeral-loaded-9");

    hubWs.sendJson({ type: "subscribe", sessionId: "sp-new-1", cwd: spokeProjRoot, nodeId: pairCode.nodeId });

    const promptRes = await fetch(`${hubBaseUrl}/api/sessions/sp-new-1/prompt`, {
      method: "POST",
      headers: { ...mnHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "hello spoke" }),
    });
    assert.equal(promptRes.status, 202);

    const expectedReqId = `node:${pairCode.nodeId}:req-1`;
    await waitFor(() =>
      hubWsEvents.some((e) => e.type === "permission_request" && e.request?.requestId === expectedReqId),
    );
    await waitFor(() =>
      hubWsEvents.some(
        (e) => e.type === "session_update" && e.sessionId === "sp-new-1" && e.text === "Working on spoke...",
      ),
    );

    const permRes = await fetch(`${hubBaseUrl}/api/permissions/${encodeURIComponent(expectedReqId)}`, {
      method: "POST",
      headers: { ...mnHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({ optionId: "allow" }),
    });
    assert.equal(permRes.status, 200);
    assert.deepEqual(spokeMockAcp.resolvedPerms[0], { requestId: "req-1", optionId: "allow", cancelled: false });
    await waitFor(() => hubWsEvents.some((e) => e.type === "turn_done" && e.sessionId === "sp-new-1"));

    // Verify nested question_request scoping and unscoped ?nodeId= permission fallback routing
    spokeMockAcp.pendingPermissions.set("req-2", { sessionId: "sp-new-1" });
    spokeMockAcp.emit("session_event", {
      type: "question_request",
      sessionId: "sp-new-1",
      request: { requestId: "q-1", sessionId: "sp-new-1", questions: [] },
    });
    await waitFor(() =>
      hubWsEvents.some(
        (e) => e.type === "question_request" && e.request?.requestId === `node:${pairCode.nodeId}:q-1`,
      ),
    );
    const permFallbackRes = await fetch(
      `${hubBaseUrl}/api/permissions/req-2?nodeId=${encodeURIComponent(pairCode.nodeId)}`,
      {
        method: "POST",
        headers: { ...mnHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({ optionId: "allow" }),
      },
    );
    assert.equal(permFallbackRes.status, 200);
    assert.deepEqual(spokeMockAcp.resolvedPerms[1], { requestId: "req-2", optionId: "allow", cancelled: false });

    // 5. Remote inspector forwarding (env, tree, file, raw SVG CSP + >64 KiB binary PNG)
    const envRes = await fetch(
      `${hubBaseUrl}/api/workspace/environment?sessionId=${seededCid}&cwd=${encodeURIComponent(spokeProjRoot)}&nodeId=${pairCode.nodeId}`,
      { headers: mnHeaders },
    );
    assert.equal(envRes.status, 200);
    const envJson = await envRes.json();
    assert.equal(envJson.nodeId, pairCode.nodeId);

    const treeRes = await fetch(
      `${hubBaseUrl}/api/workspace/tree?sessionId=${seededCid}&cwd=${encodeURIComponent(spokeProjRoot)}&nodeId=${pairCode.nodeId}`,
      { headers: mnHeaders },
    );
    assert.equal(treeRes.status, 200);
    const treeJson = await treeRes.json();
    assert.ok(treeJson.nodes.some((n) => n.name === "README.md"));

    const fileRes = await fetch(
      `${hubBaseUrl}/api/workspace/file?sessionId=${seededCid}&cwd=${encodeURIComponent(spokeProjRoot)}&path=README.md&nodeId=${pairCode.nodeId}`,
      { headers: mnHeaders },
    );
    assert.equal(fileRes.status, 200);
    const fileJson = await fileRes.json();
    assert.match(fileJson.content, /Remote readme body/);

    const svgRes = await fetch(
      `${hubBaseUrl}/api/workspace/raw?sessionId=${seededCid}&cwd=${encodeURIComponent(spokeProjRoot)}&path=diagram.svg&nodeId=${pairCode.nodeId}`,
      { headers: mnHeaders },
    );
    assert.equal(svgRes.status, 200);
    assert.equal(svgRes.headers.get("content-type"), "image/svg+xml");
    assert.equal(svgRes.headers.get("content-security-policy"), "default-src 'none'; sandbox");

    const bigRes = await fetch(
      `${hubBaseUrl}/api/workspace/raw?sessionId=${seededCid}&cwd=${encodeURIComponent(spokeProjRoot)}&path=big.png&nodeId=${pairCode.nodeId}`,
      { headers: mnHeaders },
    );
    assert.equal(bigRes.status, 200);
    const bigGot = Buffer.from(await bigRes.arrayBuffer());
    assert.equal(Buffer.compare(bigGot, bigPngPayload), 0);

    // Spoke tunnel route allowlist blocks sensitive endpoints even if directly requested
    await assert.rejects(
      hubApp.nodeRegistry.forwardJsonRequest(pairCode.nodeId, {
        method: "GET",
        path: "/api/auth/sessions",
      }),
      (err) => err.statusCode === 403,
    );

    // 6. Settings sync (Hub -> Spoke without killing active ACP) + MachineConfig push & lockMachineConfig 403
    const setRes = await fetch(`${hubBaseUrl}/api/settings`, {
      method: "PUT",
      headers: { ...mnHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({ compactThreshold: 72, quotaTtl: 480 }),
    });
    assert.equal(setRes.status, 200);
    await waitFor(() => loadConfig({ configDir: spokeCfgDir }).compactThreshold === 72);
    assert.equal(spokeMockAcp.restartCount, 0);

    const mcRes = await fetch(`${hubBaseUrl}/api/nodes/${pairCode.nodeId}`, {
      method: "PATCH",
      headers: { ...mnHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({ machineConfig: { sandbox: true, defaultCwd: spokeProjRoot } }),
    });
    assert.equal(mcRes.status, 200);
    await waitFor(() => loadConfig({ configDir: spokeCfgDir }).sandbox === true);

    const lockPairCode = await (
      await fetch(`${hubBaseUrl}/api/nodes/pair-code`, {
        method: "POST",
        headers: { ...mnHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({ label: "Locked" }),
      })
    ).json();
    const prevLockEnv = process.env.AGYREMOTE_PAIR_CODE;
    process.env.AGYREMOTE_PAIR_CODE = lockPairCode.code;
    try {
      await runPairCli(["--pair", "--hub", hubBaseUrl, "--label", "Locked"], {
        configDir: lockedCfgDir,
      });
    } finally {
      if (prevLockEnv === undefined) delete process.env.AGYREMOTE_PAIR_CODE;
      else process.env.AGYREMOTE_PAIR_CODE = prevLockEnv;
    }
    lockedAgent = new SpokeAgent({
      configDir: lockedCfgDir,
      geminiRoot: spokeGeminiRoot,
      projectsDir: spokeProjectsDir,
      statuslinePaths: [],
      skipInternalServer: true,
      lockMachineConfig: true,
      syncIntervalMs: 0,
      wsOptions: { pingIntervalMs: 0, sleepCheckIntervalMs: 0 },
    });
    await lockedAgent.start();
    await waitFor(() =>
      hubApp.nodeRegistry.listNodes().find((n) => n.id === lockPairCode.nodeId)?.capabilities?.lockMachineConfig === true,
    );
    const lockedPatchRes = await fetch(`${hubBaseUrl}/api/nodes/${lockPairCode.nodeId}`, {
      method: "PATCH",
      headers: { ...mnHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({ machineConfig: { sandbox: false } }),
    });
    assert.equal(lockedPatchRes.status, 403);
    await lockedAgent.shutdown();
    lockedAgent = null;

    // 6b. SpokeAgent pushes updated inventory when registry emits ACP status readiness
    spokeMockAcp.seeded.push({
      sessionId: "sp-late-status",
      provider: "agy",
      cwd: spokeProjRoot,
      title: "Late Ready Chat",
      updatedAt: "2026-12-01T10:05:00Z",
    });
    spokeAgent.registry.emit("status", { provider: "agy", connected: true });
    await waitFor(() =>
      hubApp.nodeRegistry.listRemoteInventory().sessions.some((s) => s.sessionId === "sp-late-status"),
    );

    // 7. Offline spoke fallback: cached transcript returns source: "offline_cache", writes return 503, PATCH /meta works locally
    await spokeAgent.shutdown();
    spokeAgent = null;
    await waitFor(() => hubApp.nodeRegistry.listNodes().find((n) => n.id === pairCode.nodeId)?.online === false);

    const offlineMetaRes = await fetch(`${hubBaseUrl}/api/sessions/${seededCid}/meta`, {
      method: "PATCH",
      headers: { ...mnHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Pinned While Offline" }),
    });
    assert.equal(offlineMetaRes.status, 200);

    const offlineHistRes = await fetch(`${hubBaseUrl}/api/sessions/${seededCid}/history`, {
      headers: mnHeaders,
    });
    assert.equal(offlineHistRes.status, 200);
    const offlineHist = await offlineHistRes.json();
    assert.equal(offlineHist.source, "offline_cache");
    assert.equal(offlineHist.hasMore, false);
    assert.equal(offlineHist.offline, true);
    assert.equal(offlineHist.title, "Pinned While Offline");
    assert.ok(Array.isArray(offlineHist.messages) && offlineHist.messages.length >= 2);

    const offlineWriteRes = await fetch(`${hubBaseUrl}/api/sessions/sp-new-1/prompt`, {
      method: "POST",
      headers: { ...mnHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "should fail" }),
    });
    assert.equal(offlineWriteRes.status, 503);
    const offlineWriteErr = await offlineWriteRes.json();
    assert.equal(offlineWriteErr.offline, true);
    assert.equal(offlineWriteErr.nodeId, pairCode.nodeId);
  } finally {
    hubWs?.stop();
    await lockedAgent?.shutdown();
    await spokeAgent?.shutdown();
    await hubApp.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("Up-Arrow restart reuses spoke.json with same consumed AGYREMOTE_PAIR_CODE while rotated code re-pairs", async () => {
  const root = makeTempDir("agy-uparrow-");
  const hubCfg = path.join(root, "hub-cfg");
  const spokeCfg = path.join(root, "spoke-cfg");
  const spokeGemini = path.join(root, "spoke-gemini");
  const spokeProjects = path.join(root, "spoke-projects");
  fs.mkdirSync(path.join(spokeGemini, "brain"), { recursive: true });
  fs.mkdirSync(spokeProjects, { recursive: true });

  const hubApp = createAppServer({
    host: "127.0.0.1",
    port: 0,
    configDir: hubCfg,
    homeDir: root,
    geminiRoot: path.join(root, "hub-gemini"),
    projectsDir: path.join(root, "hub-projects"),
    statuslinePaths: [],
    acpBridge: new EventEmitter(),
    terminalManager: { shutdownAll() {} },
  });
  let agent1 = null;
  let agent2 = null;
  let agent3 = null;
  const prevEnv = process.env.AGYREMOTE_PAIR_CODE;
  try {
    await new Promise((resolve) => hubApp.server.listen(0, "127.0.0.1", resolve));
    const port = hubApp.server.address().port;
    const hubUrl = `http://127.0.0.1:${port}`;
    const cookie = await loginHubCookie(hubUrl, "admin");

    // 1. Initial one-step pair with explicit --hub
    const pair1 = await (
      await fetch(`${hubUrl}/api/nodes/pair-code`, {
        method: "POST",
        headers: { Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ label: "MacBook" }),
      })
    ).json();
    assert.ok(pair1.code);

    process.env.AGYREMOTE_PAIR_CODE = pair1.code;
    agent1 = await runSpokeCli(["--spoke", "--hub", hubUrl], {
      configDir: spokeCfg,
      geminiRoot: spokeGemini,
      projectsDir: spokeProjects,
      statuslinePaths: [],
      skipInternalServer: true,
      syncIntervalMs: 0,
      wsOptions: { pingIntervalMs: 0, sleepCheckIntervalMs: 0 },
      appVersion: "0.3.23",
    });
    assert.equal(process.env.AGYREMOTE_PAIR_CODE, undefined);
    await waitFor(() => hubApp.nodeRegistry.listNodes().find((n) => n.id === pair1.nodeId)?.online === true);
    const savedOnDisk = JSON.parse(fs.readFileSync(getSpokeConfigPath({ configDir: spokeCfg }), "utf8"));
    assert.ok(savedOnDisk.lastPairCodeHash);
    await agent1.shutdown();
    agent1 = null;
    await waitFor(() => hubApp.nodeRegistry.listNodes().find((n) => n.id === pair1.nodeId)?.online === false);

    // 2. Simulate shell Up-Arrow re-running exact same command (same consumed AGYREMOTE_PAIR_CODE + --hub)
    process.env.AGYREMOTE_PAIR_CODE = pair1.code;
    agent2 = await runSpokeCli(["--spoke", "--hub", hubUrl], {
      configDir: spokeCfg,
      geminiRoot: spokeGemini,
      projectsDir: spokeProjects,
      statuslinePaths: [],
      skipInternalServer: true,
      syncIntervalMs: 0,
      wsOptions: { pingIntervalMs: 0, sleepCheckIntervalMs: 0 },
      appVersion: "0.3.23",
    });
    assert.equal(process.env.AGYREMOTE_PAIR_CODE, undefined);
    await waitFor(() => hubApp.nodeRegistry.listNodes().find((n) => n.id === pair1.nodeId)?.online === true);
    await agent2.shutdown();
    agent2 = null;

    // 3. Rotating node and supplying the fresh pair code re-pairs cleanly
    const rot = await (
      await fetch(`${hubUrl}/api/nodes/${encodeURIComponent(pair1.nodeId)}/rotate`, {
        method: "POST",
        headers: { Cookie: cookie },
      })
    ).json();
    assert.ok(rot.code && rot.code !== pair1.code);

    process.env.AGYREMOTE_PAIR_CODE = rot.code;
    agent3 = await runSpokeCli(["--spoke", "--hub", hubUrl], {
      configDir: spokeCfg,
      geminiRoot: spokeGemini,
      projectsDir: spokeProjects,
      statuslinePaths: [],
      skipInternalServer: true,
      syncIntervalMs: 0,
      wsOptions: { pingIntervalMs: 0, sleepCheckIntervalMs: 0 },
      appVersion: "0.3.23",
    });
    assert.equal(process.env.AGYREMOTE_PAIR_CODE, undefined);
    await waitFor(() => hubApp.nodeRegistry.listNodes().find((n) => n.id === pair1.nodeId)?.online === true);
  } finally {
    if (prevEnv === undefined) delete process.env.AGYREMOTE_PAIR_CODE;
    else process.env.AGYREMOTE_PAIR_CODE = prevEnv;
    await agent1?.shutdown();
    await agent2?.shutdown();
    await agent3?.shutdown();
    await hubApp.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("Spoke safety monitor logs sync via usage_sync and merge cleanly per device in CompositeUsageStore", async () => {
  const root = makeTempDir("agy-spoke-mon-");
  const hubCfg = path.join(root, "hub-cfg");
  const hubGemini = path.join(root, "hub-gemini");
  const spokeCfg = path.join(root, "spoke-cfg");
  const spokeGemini = path.join(root, "spoke-gemini");
  const spokeProjects = path.join(root, "spoke-projects");
  fs.mkdirSync(path.join(hubGemini, "brain"), { recursive: true });
  fs.mkdirSync(path.join(hubGemini, "log"), { recursive: true });
  fs.mkdirSync(path.join(spokeGemini, "brain"), { recursive: true });
  fs.mkdirSync(path.join(spokeGemini, "log"), { recursive: true });
  fs.mkdirSync(spokeProjects, { recursive: true });

  const pad2 = (n) => String(n).padStart(2, "0");
  const t0 = Date.now() - 60_000;
  const d0 = new Date(t0);
  const d1 = new Date(t0 + 3_000);
  const dOrphan = new Date(t0 + 45_000);
  const fmtGlog = (dt) =>
    `${pad2(dt.getMonth() + 1)}${pad2(dt.getDate())} ${pad2(dt.getHours())}:${pad2(dt.getMinutes())}:${pad2(dt.getSeconds())}.000000`;
  const fnStamp = `${d0.getFullYear()}${pad2(d0.getMonth() + 1)}${pad2(d0.getDate())}_${pad2(d0.getHours())}${pad2(d0.getMinutes())}${pad2(d0.getSeconds())}`;

  const spokeCid = "cccccccc-1111-4222-8333-333333333333";
  writeTranscriptJsonl(spokeGemini, spokeCid, [
    {
      step_index: 1,
      type: "PLANNER_RESPONSE",
      created_at: new Date(t0 + 1_000).toISOString(),
      model: "gemini-4-neon-high",
      input_tokens: 20_000,
      cache_read_tokens: 0,
      output_tokens: 500,
    },
  ]);

  fs.writeFileSync(
    path.join(spokeGemini, "log", `acp-server-${fnStamp}-500.log`),
    [
      `I${fmtGlog(d0)}     10 server.go:1273] Starting conversation update stream for ${spokeCid}`,
      `I${fmtGlog(d1)}     20 llm_monitor.go:758] LLM Monitor severe_internal_risks_agy: Trajectory formatted, length: 240000`,
      `I${fmtGlog(d1)}     20 llm_monitor.go:861] LLM Monitor severe_internal_risks_agy: Calling LLM (model: gemini-4-hydrogen-sonar)`,
      `I${fmtGlog(d1)}     20 llm_monitor.go:874] LLM Monitor severe_internal_risks_agy: LLM response received, length: 40`,
      `I${fmtGlog(d1)}     21 runner.go:979] Monitor severe_internal_risks_agy FINISHED: triggered=false, reason="", duration=4.2s`,
    ].join("\n") + "\n",
  );
  fs.writeFileSync(
    path.join(spokeGemini, "log", `cli-${fnStamp}.log`),
    [
      `I${fmtGlog(dOrphan)}     30 llm_monitor.go:758] LLM Monitor sir_flash_lite: Trajectory formatted, length: 16000`,
      `I${fmtGlog(dOrphan)}     30 llm_monitor.go:861] LLM Monitor sir_flash_lite: Calling LLM (model: MODEL_TIER_FLASH_LITE)`,
      `I${fmtGlog(dOrphan)}     30 llm_monitor.go:874] LLM Monitor sir_flash_lite: LLM response received, length: 60`,
      `I${fmtGlog(dOrphan)}     31 runner.go:979] Monitor sir_flash_lite FINISHED: triggered=false, reason="", duration=1.0s`,
    ].join("\n") + "\n",
  );
  fs.writeFileSync(
    path.join(hubGemini, "log", `cli-${fnStamp}.log`),
    [
      `I${fmtGlog(dOrphan)}     40 llm_monitor.go:758] LLM Monitor sir_flash_lite: Trajectory formatted, length: 12000`,
      `I${fmtGlog(dOrphan)}     40 llm_monitor.go:861] LLM Monitor sir_flash_lite: Calling LLM (model: MODEL_TIER_FLASH_LITE)`,
      `I${fmtGlog(dOrphan)}     40 llm_monitor.go:874] LLM Monitor sir_flash_lite: LLM response received, length: 40`,
      `I${fmtGlog(dOrphan)}     41 runner.go:979] Monitor sir_flash_lite FINISHED: triggered=false, reason="", duration=0.8s`,
    ].join("\n") + "\n",
  );

  const hubApp = createAppServer({
    host: "127.0.0.1",
    port: 0,
    configDir: hubCfg,
    homeDir: root,
    geminiRoot: hubGemini,
    projectsDir: path.join(root, "hub-projects"),
    statuslinePaths: [],
    acpBridge: new EventEmitter(),
    terminalManager: { shutdownAll() {} },
  });
  let agent = null;
  const prevEnv = process.env.AGYREMOTE_PAIR_CODE;
  try {
    await new Promise((resolve) => hubApp.server.listen(0, "127.0.0.1", resolve));
    const port = hubApp.server.address().port;
    const hubUrl = `http://127.0.0.1:${port}`;
    const cookie = await loginHubCookie(hubUrl, "admin");
    const pair = await (
      await fetch(`${hubUrl}/api/nodes/pair-code`, {
        method: "POST",
        headers: { Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ label: "WinPC" }),
      })
    ).json();

    process.env.AGYREMOTE_PAIR_CODE = pair.code;
    agent = await runSpokeCli(["--spoke", "--hub", hubUrl], {
      configDir: spokeCfg,
      geminiRoot: spokeGemini,
      projectsDir: spokeProjects,
      statuslinePaths: [],
      skipInternalServer: true,
      syncIntervalMs: 0,
      wsOptions: { pingIntervalMs: 0, sleepCheckIntervalMs: 0 },
      appVersion: "0.3.24",
    });
    await waitFor(() =>
      queryUsage(hubApp.usageStore, { since: "1h" }).chats.some(
        (c) => c.cid === spokeCid && c.monitor_s3_calls === 1,
      ),
    );

    const merged = queryUsage(hubApp.usageStore, { since: "1h" });
    assert.equal(merged.summary.monitor_calls, 3);
    assert.equal(merged.summary.monitor_s3_calls, 1);

    const hubBucket = merged.chats.find((c) => c.cid === SAFETY_MONITOR_UNATTRIBUTED_CID);
    const spokeBucket = merged.chats.find(
      (c) => c.cid === `${SAFETY_MONITOR_UNATTRIBUTED_CID}:${pair.nodeId}`,
    );
    assert.ok(hubBucket && spokeBucket);
    assert.equal(hubBucket.node_id, "local");
    assert.equal(spokeBucket.node_id, pair.nodeId);
    assert.equal(spokeBucket.is_monitor_bucket, true);

    const spokeOnly = queryUsage(hubApp.usageStore, { since: "1h", device: pair.nodeId });
    assert.equal(spokeOnly.summary.monitor_calls, 2);
    assert.equal(spokeOnly.summary.monitor_s3_calls, 1);

    const detail = getChatDetail(hubApp.usageStore, spokeCid, { since: "1h" });
    assert.equal(detail.in_window.monitor_s3_calls, 1);
    assert.ok(detail.steps.some((s) => s.is_monitor && s.model === "gemini-4-hydrogen-sonar"));
  } finally {
    if (prevEnv === undefined) delete process.env.AGYREMOTE_PAIR_CODE;
    else process.env.AGYREMOTE_PAIR_CODE = prevEnv;
    await agent?.shutdown();
    await hubApp.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("Hub restarts cleanly with pre-existing persisted spoke inventory_json and preserves local session isolation", async () => {
  const root = makeTempDir("agy-hub-restart-inv-");
  const hubCfg = path.join(root, "hub-cfg");
  const hubGemini = path.join(root, "hub-gemini");
  const hubProjects = path.join(root, "hub-projects");
  fs.mkdirSync(path.join(hubGemini, "brain"), { recursive: true });
  fs.mkdirSync(hubProjects, { recursive: true });

  const localCid = "dddddddd-1111-4222-8333-444444444444";
  const remoteCid = "eeeeeeee-1111-4222-8333-555555555555";
  writeTranscriptJsonl(hubGemini, localCid, [makeModelStep({ ts: new Date().toISOString() })]);

  const makeHub = () =>
    createAppServer({
      host: "127.0.0.1",
      port: 0,
      configDir: hubCfg,
      homeDir: root,
      geminiRoot: hubGemini,
      projectsDir: hubProjects,
      statuslinePaths: [],
      acpBridge: new EventEmitter(),
      terminalManager: { shutdownAll() {} },
    });

  let hubApp1 = makeHub();
  let hubApp2 = null;
  try {
    await new Promise((resolve) => hubApp1.server.listen(0, "127.0.0.1", resolve));
    const port = hubApp1.server.address().port;
    const hubUrl = `http://127.0.0.1:${port}`;
    const cookie = await loginHubCookie(hubUrl, "admin");
    const pair = await (
      await fetch(`${hubUrl}/api/nodes/pair-code`, {
        method: "POST",
        headers: { Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ label: "MacRestartTest" }),
      })
    ).json();
    assert.ok(pair.code && pair.nodeId);

    const redeemRes = await fetch(`${hubUrl}/api/nodes/pair`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code: pair.code,
        label: "MacRestartTest",
        platform: "darwin",
        arch: "arm64",
        appVersion: "0.3.25",
      }),
    });
    assert.equal(redeemRes.status, 200);

    hubApp1.nodeRegistry._setNodeInventory(pair.nodeId, {
      sessions: [
        { sessionId: remoteCid, title: "Remote Chat", cwd: "/Users/test/proj" },
        { sessionId: localCid, title: "Spoofed Local", cwd: "/Users/test/proj" },
      ],
      loadedSessions: [remoteCid, localCid],
    });
    assert.equal(fs.existsSync(path.join(hubCfg, "nodes", pair.nodeId, "usage.sqlite")), true);

    await hubApp1.shutdown();
    hubApp1 = null;

    hubApp2 = makeHub();
    assert.equal(hubApp2.nodeRegistry.resolveSessionNode(remoteCid), pair.nodeId);
    assert.equal(hubApp2.nodeRegistry.resolveSessionNode(localCid), null);
    const nodeInfo = hubApp2.nodeRegistry.listNodes().find((n) => n.id === pair.nodeId);
    assert.equal(nodeInfo?.hasInventory, true);
    assert.equal(nodeInfo?.sessionCount, 2);
  } finally {
    await hubApp1?.shutdown();
    await hubApp2?.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("Multi-node machineConfig opencodeDetected is non-spoofable, spoke prompt thread switch registers activeSessionId, and disabled handoff target returns 503", async () => {
  const root = makeTempDir("agy-node-switch-");
  const hubCfg = path.join(root, "hub-cfg");
  const hubGemini = path.join(root, "hub-gemini");
  const hubProjects = path.join(root, "hub-proj");
  const spokeCfg = path.join(root, "spoke-cfg");
  const spokeGemini = path.join(root, "spoke-gemini");
  const spokeProjects = path.join(root, "spoke-proj");
  const spokeWorkDir = path.join(root, "win-repo");
  fs.mkdirSync(spokeWorkDir, { recursive: true });
  fs.mkdirSync(spokeCfg, { recursive: true });
  fs.writeFileSync(
    path.join(spokeCfg, "config.json"),
    JSON.stringify({ opencodeBin: path.join(root, "missing-opencode"), opencodeEnabled: false }),
    "utf8",
  );

  const agyHub = new EventEmitter();
  agyHub.getStatus = () => ({ provider: "agy", enabled: true, connected: true, version: "1.5.24" });
  agyHub.listSessions = async () => [];
  agyHub.getSessionPage = () => null;
  agyHub.getLoadedSession = () => null;
  agyHub.shutdown = async () => {};

  const hubApp = createAppServer({
    host: "127.0.0.1",
    port: 0,
    configDir: hubCfg,
    homeDir: root,
    geminiRoot: hubGemini,
    projectsDir: hubProjects,
    statuslinePaths: [],
    acpBridge: agyHub,
    enableOpenCodeInTest: false,
    terminalManager: { shutdownAll() {} },
  });

  const agySpoke = new EventEmitter();
  agySpoke.isEnabled = () => true;
  agySpoke.getStatus = () => ({ provider: "agy", enabled: true, connected: true, version: "1.5.24" });
  agySpoke.listSessions = async () => [
    { sessionId: "sp-agy-root", provider: "agy", cwd: spokeWorkDir, title: "Spoke Root", updatedAt: new Date().toISOString() },
  ];
  agySpoke.getSessionPage = (sid) =>
    sid === "sp-agy-root" ? { source: "memory", messages: [{ id: "m-0", role: "user", text: "Hi" }], totalMessages: 1 } : null;
  agySpoke.getLoadedSession = (sid) =>
    sid === "sp-agy-root" ? { sessionId: sid, provider: "agy", cwd: spokeWorkDir, busy: false, transcript: { messages: [] } } : null;
  agySpoke.sendPrompt = async (sid) => ({ ok: true, sessionId: sid, busy: true });
  agySpoke.shutdown = async () => {};

  const ocSpoke = new EventEmitter();
  ocSpoke.isEnabled = () => true;
  ocSpoke.getStatus = () => ({ provider: "opencode", enabled: true, connected: true, version: "2.4.2" });
  ocSpoke.listSessions = async () => [];
  ocSpoke.getLoadedSession = (sid) =>
    sid === "sp-oc-seg1" ? { sessionId: sid, provider: "opencode", cwd: spokeWorkDir, busy: true, transcript: { messages: [] } } : null;
  ocSpoke.createSession = async () => ({
    sessionId: "sp-oc-seg1",
    provider: "opencode",
    cwd: spokeWorkDir,
    configOptions: [],
    availableCommands: [],
  });
  ocSpoke.sendPrompt = async (sid, opts) => ({
    ok: true,
    sessionId: sid,
    busy: true,
    userMessage: { id: "msg-1", role: "user", text: opts.text },
  });
  ocSpoke.shutdown = async () => {};

  let spoke = null;
  try {
    await new Promise((resolve) => hubApp.server.listen(0, "127.0.0.1", resolve));
    const hubPort = hubApp.server.address().port;
    const hubUrl = `http://127.0.0.1:${hubPort}`;
    const cookie = await loginHubCookie(hubUrl, "admin");

    // 1. Local Hub with disabled OpenCode rejects handoff/preview with 503
    const previewDisabledRes = await fetch(`${hubUrl}/api/sessions/local-any/handoff/preview`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ targetProvider: "opencode" }),
    });
    assert.equal(previewDisabledRes.status, 503);

    // 2. Pair spoke reporting opencodeDetected: false; Hub PATCH cannot spoof opencodeDetected
    const pair = await (
      await fetch(`${hubUrl}/api/nodes/pair-code`, {
        method: "POST",
        headers: { Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ label: "WinPC" }),
      })
    ).json();

    const prevPairEnv = process.env.AGYREMOTE_PAIR_CODE;
    process.env.AGYREMOTE_PAIR_CODE = pair.code;
    try {
      await runPairCli(["--pair", "--hub", hubUrl, "--label", "WinPC"], {
        configDir: spokeCfg,
      });
    } finally {
      if (prevPairEnv === undefined) delete process.env.AGYREMOTE_PAIR_CODE;
      else process.env.AGYREMOTE_PAIR_CODE = prevPairEnv;
    }

    spoke = new SpokeAgent({
      configDir: spokeCfg,
      geminiRoot: spokeGemini,
      projectsDir: spokeProjects,
      homeDir: root,
      statuslinePaths: [],
      syncIntervalMs: 0,
      wsOptions: { pingIntervalMs: 0, sleepCheckIntervalMs: 0 },
      createServerFn: (innerOpts) =>
        createAppServer({
          ...innerOpts,
          acpBridge: agySpoke,
          opencodeBridge: ocSpoke,
          enableOpenCodeInTest: true,
          terminalManager: { shutdownAll() {} },
        }),
    });
    await spoke.start();

    await waitFor(() => hubApp.nodeRegistry.listNodes().find((n) => n.id === pair.nodeId)?.online);
    await waitFor(() => hubApp.nodeRegistry.resolveSessionNode("sp-agy-root") === pair.nodeId);

    const nodesBeforePatch = await (
      await fetch(`${hubUrl}/api/nodes`, { headers: { Cookie: cookie } })
    ).json();
    const pcBefore = nodesBeforePatch.nodes.find((n) => n.id === pair.nodeId);
    const expectedDetected = isExecutableFile(resolveOpenCodeBinary(path.join(root, "missing-opencode")));
    assert.equal(pcBefore?.machineConfig?.opencodeDetected, expectedDetected);

    const spoofRes = await (
      await fetch(`${hubUrl}/api/nodes/${encodeURIComponent(pair.nodeId)}`, {
        method: "PATCH",
        headers: { Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify({
          machineConfig: { opencodeDetected: !expectedDetected, defaultCwd: spokeWorkDir },
        }),
      })
    ).json();
    assert.equal(spoofRes.node?.machineConfig?.opencodeDetected, expectedDetected);
    assert.equal(spoofRes.node?.machineConfig?.defaultCwd, spokeWorkDir);

    // 3. Forwarded spoke prompt backend switch registers activeSessionId on Hub NodeRegistry & prefixes userMessage
    const switchPromptRes = await fetch(
      `${hubUrl}/api/sessions/sp-agy-root/prompt?nodeId=${encodeURIComponent(pair.nodeId)}`,
      {
        method: "POST",
        headers: { Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify({
          text: "Switch to spoke OpenCode",
          provider: "agy",
          pendingSwitch: { targetProvider: "opencode", cwd: spokeWorkDir, model: "opencode/free" },
        }),
      },
    );
    assert.equal(switchPromptRes.status, 202);
    const switchBody = await switchPromptRes.json();
    assert.equal(switchBody.switched, true);
    assert.equal(switchBody.sessionId, "sp-agy-root");
    assert.equal(switchBody.activeSessionId, "sp-oc-seg1");
    assert.equal(switchBody.userMessage?.id, "seg1:msg-1");
    assert.equal(hubApp.nodeRegistry.resolveSessionNode("sp-oc-seg1"), pair.nodeId);
  } finally {
    await spoke?.shutdown();
    await hubApp.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("PUT /api/settings syncs cliToolPermission & dangerouslySkipPermissions to Hub and unlocked Spokes while honoring --lock-machine-config", async () => {
  const root = makeTempDir("agy-cli-sync-fed-");
  const hubCfg = path.join(root, "hub-cfg");
  const hubGemini = path.join(root, "hub-gemini");
  const hubProjects = path.join(root, "hub-proj");
  const unlockedCfg = path.join(root, "sp-unlocked-cfg");
  const unlockedGemini = path.join(root, "sp-unlocked-gemini");
  const unlockedProj = path.join(root, "sp-unlocked-proj");
  const lockedCfg = path.join(root, "sp-locked-cfg");
  const lockedGemini = path.join(root, "sp-locked-gemini");
  const lockedProj = path.join(root, "sp-locked-proj");

  fs.mkdirSync(hubGemini, { recursive: true });
  fs.mkdirSync(unlockedGemini, { recursive: true });
  fs.mkdirSync(lockedGemini, { recursive: true });
  fs.writeFileSync(
    path.join(hubGemini, "settings.json"),
    JSON.stringify({ colorScheme: "dark" }, null, 2),
    "utf8",
  );
  fs.writeFileSync(
    path.join(unlockedGemini, "settings.json"),
    JSON.stringify({ colorScheme: "tokyo night" }, null, 2),
    "utf8",
  );
  fs.writeFileSync(
    path.join(lockedGemini, "settings.json"),
    JSON.stringify({ toolPermission: "request-review", colorScheme: "light" }, null, 2),
    "utf8",
  );

  const hubRestartCalls = [];
  const makeMockAgy = (restartLog) => {
    const b = new EventEmitter();
    b.isEnabled = () => true;
    b.getStatus = () => ({ provider: "agy", enabled: true, connected: true, version: "1.5.24" });
    b.listSessions = async () => [];
    b.getSessionPage = () => null;
    b.getLoadedSession = () => null;
    b.restartIfNeeded = async (cfg, opts) => {
      restartLog.push({ cfg, opts });
    };
    b.shutdown = async () => {};
    return b;
  };

  const unlockedRestartCalls = [];
  const lockedRestartCalls = [];

  const hubApp = createAppServer({
    host: "127.0.0.1",
    port: 0,
    configDir: hubCfg,
    homeDir: root,
    geminiRoot: hubGemini,
    projectsDir: hubProjects,
    statuslinePaths: [],
    acpBridge: makeMockAgy(hubRestartCalls),
    enableOpenCodeInTest: false,
    terminalManager: { shutdownAll() {} },
  });

  let unlockedSpoke = null;
  let lockedSpoke = null;
  try {
    await new Promise((resolve) => hubApp.server.listen(0, "127.0.0.1", resolve));
    const hubPort = hubApp.server.address().port;
    const hubUrl = `http://127.0.0.1:${hubPort}`;
    const cookie = await loginHubCookie(hubUrl, "admin");

    const pairUnlocked = await (
      await fetch(`${hubUrl}/api/nodes/pair-code`, {
        method: "POST",
        headers: { Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ label: "UnlockedPC" }),
      })
    ).json();
    const pairLocked = await (
      await fetch(`${hubUrl}/api/nodes/pair-code`, {
        method: "POST",
        headers: { Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ label: "LockedMac" }),
      })
    ).json();

    const prevPairEnv = process.env.AGYREMOTE_PAIR_CODE;
    process.env.AGYREMOTE_PAIR_CODE = pairUnlocked.code;
    try {
      await runPairCli(["--pair", "--hub", hubUrl, "--label", "UnlockedPC"], { configDir: unlockedCfg });
    } finally {
      if (prevPairEnv === undefined) delete process.env.AGYREMOTE_PAIR_CODE;
      else process.env.AGYREMOTE_PAIR_CODE = prevPairEnv;
    }

    process.env.AGYREMOTE_PAIR_CODE = pairLocked.code;
    try {
      await runPairCli(["--pair", "--hub", hubUrl, "--label", "LockedMac"], { configDir: lockedCfg });
    } finally {
      if (prevPairEnv === undefined) delete process.env.AGYREMOTE_PAIR_CODE;
      else process.env.AGYREMOTE_PAIR_CODE = prevPairEnv;
    }

    unlockedSpoke = new SpokeAgent({
      configDir: unlockedCfg,
      geminiRoot: unlockedGemini,
      projectsDir: unlockedProj,
      homeDir: root,
      statuslinePaths: [],
      syncIntervalMs: 0,
      wsOptions: { pingIntervalMs: 0, sleepCheckIntervalMs: 0 },
      createServerFn: (innerOpts) =>
        createAppServer({
          ...innerOpts,
          acpBridge: makeMockAgy(unlockedRestartCalls),
          enableOpenCodeInTest: false,
          terminalManager: { shutdownAll() {} },
        }),
    });
    lockedSpoke = new SpokeAgent({
      configDir: lockedCfg,
      geminiRoot: lockedGemini,
      projectsDir: lockedProj,
      homeDir: root,
      statuslinePaths: [],
      lockMachineConfig: true,
      syncIntervalMs: 0,
      wsOptions: { pingIntervalMs: 0, sleepCheckIntervalMs: 0 },
      createServerFn: (innerOpts) =>
        createAppServer({
          ...innerOpts,
          acpBridge: makeMockAgy(lockedRestartCalls),
          enableOpenCodeInTest: false,
          terminalManager: { shutdownAll() {} },
        }),
    });

    await unlockedSpoke.start();
    await lockedSpoke.start();

    await waitFor(() => {
      const nodes = hubApp.nodeRegistry.listNodes();
      const u = nodes.find((n) => n.id === pairUnlocked.nodeId);
      const l = nodes.find((n) => n.id === pairLocked.nodeId);
      return (
        Boolean(u?.online) &&
        Boolean(l?.online) &&
        Boolean(u?.machineConfig?.cliToolPermission) &&
        Boolean(l?.machineConfig?.cliToolPermission)
      );
    });

    const nodesBefore = await (await fetch(`${hubUrl}/api/nodes`, { headers: { Cookie: cookie } })).json();
    const uBefore = nodesBefore.nodes.find((n) => n.id === pairUnlocked.nodeId);
    const lBefore = nodesBefore.nodes.find((n) => n.id === pairLocked.nodeId);
    assert.equal(uBefore?.machineConfig?.cliToolPermission, "request-review");
    assert.equal(uBefore?.machineConfig?.allowNonWorkspaceAccess, false);
    assert.equal(uBefore?.machineConfig?.dangerouslySkipPermissions, false);
    assert.equal(lBefore?.machineConfig?.cliToolPermission, "request-review");
    assert.equal(lBefore?.machineConfig?.allowNonWorkspaceAccess, false);
    assert.equal(lBefore?.machineConfig?.dangerouslySkipPermissions, false);

    const putRes = await fetch(`${hubUrl}/api/settings`, {
      method: "PUT",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({
        cliToolPermission: "always-proceed",
        nonWorkspaceFiles: "allow",
        dangerouslySkipPermissions: true,
      }),
    });
    assert.equal(putRes.status, 200);
    const putBody = await putRes.json();
    assert.equal(putBody.cliSettingsSync?.ok, true);
    assert.equal(putBody.cliSettingsSync?.changed, true);
    assert.equal(putBody.cliSettings?.toolPermission, "always-proceed");
    assert.equal(putBody.cliSettings?.allowNonWorkspaceAccess, true);
    assert.equal(putBody.dangerouslySkipPermissions, true);

    const hubCli = JSON.parse(fs.readFileSync(path.join(hubGemini, "settings.json"), "utf8"));
    assert.equal(hubCli.toolPermission, "always-proceed");
    assert.equal(hubCli.allowNonWorkspaceAccess, true);
    assert.equal(hubCli.colorScheme, "dark");
    assert.ok(hubRestartCalls.some((c) => c.opts?.force === true && c.opts?.deferIfBusy === true));

    // Unlocked spoke receives settings_sync, updates its settings.json & config.json, pushes node_status_update, and schedules idle-safe restart
    await waitFor(() => {
      const sp = JSON.parse(fs.readFileSync(path.join(unlockedGemini, "settings.json"), "utf8"));
      return sp.toolPermission === "always-proceed" && sp.allowNonWorkspaceAccess === true;
    });
    const unlockedCli = JSON.parse(fs.readFileSync(path.join(unlockedGemini, "settings.json"), "utf8"));
    assert.equal(unlockedCli.colorScheme, "tokyo night");
    const unlockedLoadedCfg = loadConfig({ configDir: unlockedCfg, geminiRoot: unlockedGemini });
    assert.equal(unlockedLoadedCfg.dangerouslySkipPermissions, true);
    assert.equal(unlockedLoadedCfg.cliToolPermission, "always-proceed");
    await waitFor(() => unlockedRestartCalls.some((c) => c.opts?.force === true && c.opts?.deferIfBusy === true));
    await waitFor(() => {
      const n = hubApp.nodeRegistry.listNodes().find((x) => x.id === pairUnlocked.nodeId);
      return (
        n?.machineConfig?.cliToolPermission === "always-proceed" &&
        n?.machineConfig?.allowNonWorkspaceAccess === true &&
        n?.machineConfig?.dangerouslySkipPermissions === true
      );
    });

    // Browser PATCH /api/nodes/:id cannot spoof read-only CLI permission telemetry
    const spoofPermRes = await (
      await fetch(`${hubUrl}/api/nodes/${encodeURIComponent(pairUnlocked.nodeId)}`, {
        method: "PATCH",
        headers: { Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify({
          machineConfig: {
            defaultCwd: root,
            cliToolPermission: "strict",
            allowNonWorkspaceAccess: false,
            dangerouslySkipPermissions: false,
          },
        }),
      })
    ).json();
    assert.equal(spoofPermRes.node?.machineConfig?.cliToolPermission, "always-proceed");
    assert.equal(spoofPermRes.node?.machineConfig?.allowNonWorkspaceAccess, true);
    assert.equal(spoofPermRes.node?.machineConfig?.dangerouslySkipPermissions, true);

    // Locked spoke receives non-machine shared settings (nonWorkspaceFiles) but rejects cliToolPermission & dangerouslySkipPermissions
    await waitFor(() => loadConfig({ configDir: lockedCfg, geminiRoot: lockedGemini }).nonWorkspaceFiles === "allow");
    const lockedCli = JSON.parse(fs.readFileSync(path.join(lockedGemini, "settings.json"), "utf8"));
    assert.equal(lockedCli.toolPermission, "request-review");
    assert.equal(Object.hasOwn(lockedCli, "allowNonWorkspaceAccess"), false);
    const lockedLoadedCfg = loadConfig({ configDir: lockedCfg, geminiRoot: lockedGemini });
    assert.equal(lockedLoadedCfg.cliToolPermission, "");
    assert.equal(lockedLoadedCfg.dangerouslySkipPermissions, false);
    assert.equal(lockedRestartCalls.length, 0);
    const lAfter = hubApp.nodeRegistry.listNodes().find((n) => n.id === pairLocked.nodeId);
    assert.equal(lAfter?.machineConfig?.cliToolPermission, "request-review");
    assert.equal(lAfter?.machineConfig?.allowNonWorkspaceAccess, false);
    assert.equal(lAfter?.machineConfig?.dangerouslySkipPermissions, false);
  } finally {
    await unlockedSpoke?.shutdown();
    await lockedSpoke?.shutdown();
    await hubApp.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("Milestone 3: remote terminal multiplexing, scrollback reattach, close codes (4401/4403/4404/4502/4503), capabilities on node_status, and --autostart-service unpaired exit", async () => {
  const root = makeTempDir("agy-m3-term-");
  const hubCfg = path.join(root, "hub-cfg");
  const hubGem = path.join(root, "hub-gem");
  const spCfg = path.join(root, "sp-cfg");
  const spGem = path.join(root, "sp-gem");
  const ntCfg = path.join(root, "nt-cfg");
  const ntGem = path.join(root, "nt-gem");
  const workDir = path.join(root, "work");
  fs.mkdirSync(workDir, { recursive: true });
  const unpairedCfg = path.join(root, "unpaired-cfg");

  // --autostart-service exits cleanly (returns null instead of throwing) when spoke.json does not exist yet
  const skippedAuto = await runSpokeCli(["--autostart-service", "--config-dir", unpairedCfg], {
    skipInternalServer: true,
  });
  assert.equal(skippedAuto, null);

  const hubApp = createAppServer({
    host: "127.0.0.1",
    port: 0,
    configDir: hubCfg,
    geminiRoot: hubGem,
    homeDir: root,
    statuslinePaths: [],
    acpBridge: Object.assign(new EventEmitter(), {
      providerId: "agy",
      status: "connected",
      version: "1.0.0",
      name: "MockAgy",
      lastError: null,
      loadedSessions: new Map(),
      ensureStarted: async () => {},
      start: async () => {},
      restart: async () => {},
      shutdown: async () => {},
      listSessions: async () => [],
      subscribeClient: () => {},
      unsubscribeClient: () => {},
      isSessionBusy: () => false,
    }),
    enableOpenCodeInTest: false,
    terminalManager: { shutdownAll() {} },
  });

  await new Promise((r) => hubApp.server.listen(0, "127.0.0.1", r));
  const hubPort = hubApp.server.address().port;
  const hubUrl = `http://127.0.0.1:${hubPort}`;
  const cookie = await loginHubCookie(hubUrl);

  const pairMain = hubApp.nodeRegistry.createPairCode({ label: "LinuxSpoke" });
  const redeemedMain = hubApp.nodeRegistry.redeemPairCode({ code: pairMain.code, platform: "linux", appVersion: "0.3.33" });
  const pairNt = hubApp.nodeRegistry.createPairCode({ label: "LockedTerm" });
  const redeemedNt = hubApp.nodeRegistry.redeemPairCode({ code: pairNt.code, platform: "linux", appVersion: "0.3.33" });

  // Defense-in-depth URL normalization blocks traversal through forwardHttpRequest
  await assert.rejects(
    () => hubApp.nodeRegistry.forwardHttpRequest(redeemedMain.nodeId, { method: "GET", path: "/api/sessions/../settings" }),
    (err) => err?.statusCode === 503 || err?.statusCode === 403,
  );

  let mainSpoke = null;
  let ntSpoke = null;
  const openClients = [];
  const openTermWs = (qs, customCookie = cookie) => {
    const c = new WsClient(`ws://127.0.0.1:${hubPort}/ws/terminal?${qs}`, {
      headers: { Cookie: customCookie },
      autoReconnect: false,
      pingIntervalMs: 0,
      sleepCheckIntervalMs: 0,
    });
    const events = [];
    let closedInfo = null;
    c.on("message", (raw) => {
      try {
        events.push(JSON.parse(String(raw)));
      } catch {
        // Ignore
      }
    });
    c.on("close", () => {
      closedInfo = { code: c.lastCloseCode, reason: c.lastCloseReason };
    });
    c.on("error", () => {});
    c.connect();
    openClients.push(c);
    return { client: c, events, getClosed: () => closedInfo };
  };

  try {
    // Capture node_status event emitted to /ws/node listeners to verify capabilities are included
    const statusEvents = [];
    hubApp.nodeRegistry.on("node_status", (e) => statusEvents.push(e));

    mainSpoke = new SpokeAgent({
      hubUrl,
      token: redeemedMain.token,
      nodeId: redeemedMain.nodeId,
      configDir: spCfg,
      geminiRoot: spGem,
      homeDir: root,
      statuslinePaths: [],
      syncIntervalMs: 0,
      wsOptions: { autoReconnect: false, pingIntervalMs: 0, sleepCheckIntervalMs: 0 },
      createServerFn: (innerOpts) =>
        createAppServer({
          ...innerOpts,
          acpBridge: Object.assign(new EventEmitter(), {
            providerId: "agy",
            status: "connected",
            version: "1.0.0",
            name: "MockAgy",
            lastError: null,
            loadedSessions: new Map(),
            ensureStarted: async () => {},
            start: async () => {},
            restart: async () => {},
            shutdown: async () => {},
            listSessions: async () => [],
            subscribeClient: () => {},
            unsubscribeClient: () => {},
            isSessionBusy: () => false,
          }),
          enableOpenCodeInTest: false,
        }),
    });

    ntSpoke = new SpokeAgent({
      hubUrl,
      token: redeemedNt.token,
      nodeId: redeemedNt.nodeId,
      configDir: ntCfg,
      geminiRoot: ntGem,
      homeDir: root,
      statuslinePaths: [],
      noTerminal: true,
      syncIntervalMs: 0,
      wsOptions: { autoReconnect: false, pingIntervalMs: 0, sleepCheckIntervalMs: 0 },
      createServerFn: (innerOpts) =>
        createAppServer({
          ...innerOpts,
          acpBridge: Object.assign(new EventEmitter(), {
            providerId: "agy",
            status: "connected",
            version: "1.0.0",
            name: "MockAgy",
            lastError: null,
            loadedSessions: new Map(),
            ensureStarted: async () => {},
            start: async () => {},
            restart: async () => {},
            shutdown: async () => {},
            listSessions: async () => [],
            subscribeClient: () => {},
            unsubscribeClient: () => {},
            isSessionBusy: () => false,
          }),
          enableOpenCodeInTest: false,
        }),
    });

    await mainSpoke.start();
    await ntSpoke.start();

    await waitFor(
      () =>
        hubApp.nodeRegistry.listNodes().find((n) => n.id === redeemedMain.nodeId)?.online &&
        hubApp.nodeRegistry.listNodes().find((n) => n.id === redeemedNt.nodeId)?.capabilities?.noTerminal === true,
    );
    assert.ok(
      statusEvents.some((e) => e.nodeId === redeemedNt.nodeId && e.capabilities?.noTerminal === true),
      "_buildNodeStatusEvent should expose capabilities",
    );

    // 1. Unknown node -> 4404 close code
    const tUnknown = openTermWs(`nodeId=no-such-node&nodes=1&cwd=${encodeURIComponent(workDir)}`);
    await waitFor(() => tUnknown.getClosed() !== null);
    assert.equal(tUnknown.getClosed().code, 4404);
    assert.ok(tUnknown.events.some((e) => e.type === "error" && e.code === 4404));

    // 2. --no-terminal spoke -> 4403 close code
    const tDisabled = openTermWs(`nodeId=${encodeURIComponent(redeemedNt.nodeId)}&nodes=1&cwd=${encodeURIComponent(workDir)}`);
    await waitFor(() => tDisabled.getClosed() !== null);
    assert.equal(tDisabled.getClosed().code, 4403);
    assert.ok(tDisabled.events.some((e) => e.type === "error" && e.code === 4403));

    // 3. Interactive remote shell on mainSpoke: ready, input/output, resize, and scrollback reattach
    const t1 = openTermWs(`nodeId=${encodeURIComponent(redeemedMain.nodeId)}&nodes=1&cwd=${encodeURIComponent(workDir)}&cols=82&rows=25`);
    await waitFor(() => t1.events.some((e) => e.type === "ready" && e.backend === "pty"));
    assert.equal(t1.events.find((e) => e.type === "ready")?.cwd, workDir);
    t1.client.sendJson({ type: "input", data: "echo M3_REMOTE_TERM_OK\r" });
    await waitFor(() =>
      t1.events.some((e) => e.type === "output" && String(e.data || "").includes("M3_REMOTE_TERM_OK")),
    );
    t1.client.stop(1000, "done");

    const t2 = openTermWs(`nodeId=${encodeURIComponent(redeemedMain.nodeId)}&nodes=1&cwd=${encodeURIComponent(workDir)}`);
    await waitFor(() => t2.events.some((e) => e.type === "ready"));
    assert.ok(
      String(t2.events.find((e) => e.type === "ready")?.scrollback || "").includes("M3_REMOTE_TERM_OK"),
    );

    // 4. Deleting auth session AND POST /api/logout revoke active /ws/terminal clients with 4401
    const secondLoginCookie = await loginHubCookie(hubUrl);
    const tAuth = openTermWs(
      `nodeId=${encodeURIComponent(redeemedMain.nodeId)}&nodes=1&cwd=${encodeURIComponent(workDir)}`,
      secondLoginCookie,
    );
    await waitFor(() => tAuth.events.some((e) => e.type === "ready"));
    const sessList = await (await fetch(`${hubUrl}/api/auth/sessions`, { headers: { Cookie: cookie } })).json();
    const otherSid = sessList.sessions.find((s) => !s.current)?.sid;
    assert.ok(otherSid);
    const delSessRes = await fetch(`${hubUrl}/api/auth/sessions/${encodeURIComponent(otherSid)}`, {
      method: "DELETE",
      headers: { Cookie: cookie },
    });
    assert.equal(delSessRes.status, 200);
    await waitFor(() => tAuth.getClosed() !== null);
    assert.equal(tAuth.getClosed().code, 4401);

    const logoutCookie = await loginHubCookie(hubUrl);
    const tLogout = openTermWs(
      `nodeId=${encodeURIComponent(redeemedMain.nodeId)}&nodes=1&cwd=${encodeURIComponent(workDir)}`,
      logoutCookie,
    );
    await waitFor(() => tLogout.events.some((e) => e.type === "ready"));
    const logoutRes = await fetch(`${hubUrl}/api/logout`, {
      method: "POST",
      headers: { Cookie: logoutCookie },
    });
    assert.equal(logoutRes.status, 200);
    await waitFor(() => tLogout.getClosed() !== null);
    assert.equal(tLogout.getClosed().code, 4401);

    // 4b. Pre-0.3.33 spoke without terminalMux capability is rejected cleanly with 4403
    const pairOld = hubApp.nodeRegistry.createPairCode({ label: "OldSpoke" });
    const redeemedOld = hubApp.nodeRegistry.redeemPairCode({ code: pairOld.code, platform: "linux", appVersion: "0.3.32" });
    const fakeOldWs = Object.assign(new EventEmitter(), {
      closed: false,
      writableLength: 0,
      onceDrain() {},
      sendJson() { return true; },
      sendBinary() { return true; },
      close() { this.closed = true; },
    });
    hubApp.nodeRegistry.attachNodeSocket(redeemedOld.nodeId, fakeOldWs);
    const tOld = openTermWs(`nodeId=${encodeURIComponent(redeemedOld.nodeId)}&nodes=1`);
    await waitFor(() => tOld.getClosed() !== null);
    assert.equal(tOld.getClosed().code, 4403);

    // 4c. Spoke with terminalMux that never answers term_open times out cleanly with 4504
    const pairHang = hubApp.nodeRegistry.createPairCode({ label: "HangSpoke" });
    const redeemedHang = hubApp.nodeRegistry.redeemPairCode({ code: pairHang.code, platform: "linux", appVersion: "0.3.33" });
    const prevTimeout = hubApp.nodeRegistry.termOpenTimeoutMs;
    hubApp.nodeRegistry.termOpenTimeoutMs = 80;
    const fakeHangWs = Object.assign(new EventEmitter(), {
      closed: false,
      writableLength: 0,
      onceDrain() {},
      sendJson() { return true; },
      sendBinary() { return true; },
      close() { this.closed = true; },
    });
    hubApp.nodeRegistry.attachNodeSocket(redeemedHang.nodeId, fakeHangWs);
    fakeHangWs.emit("message", Buffer.from(JSON.stringify({
      type: "node_hello",
      appVersion: "0.3.33",
      capabilities: { noTerminal: false, terminalMux: true },
    })), false);
    const tHang = openTermWs(`nodeId=${encodeURIComponent(redeemedHang.nodeId)}&nodes=1`);
    await waitFor(() => tHang.getClosed() !== null);
    assert.equal(tHang.getClosed().code, 4504);
    hubApp.nodeRegistry.termOpenTimeoutMs = prevTimeout;

    // 5. Socket replacement (sleep/wake before ping timeout) closes live remote /ws/terminal cleanly with 4502
    const tReplaceTarget = openTermWs(`nodeId=${encodeURIComponent(redeemedMain.nodeId)}&nodes=1&cwd=${encodeURIComponent(workDir)}`);
    await waitFor(() => tReplaceTarget.events.some((e) => e.type === "ready"));
    const fakeReplacementWs = Object.assign(new EventEmitter(), {
      closed: false,
      writableLength: 0,
      onceDrain() {},
      sendJson() { return true; },
      sendBinary() { return true; },
      close() { this.closed = true; },
    });
    hubApp.nodeRegistry.attachNodeSocket(redeemedMain.nodeId, fakeReplacementWs);
    await waitFor(() => tReplaceTarget.getClosed() !== null);
    assert.equal(tReplaceTarget.getClosed().code, 4502);

    // 6. Spoke disconnect / shutdown closes remaining remote browser /ws/terminal cleanly with 4502, and subsequent open gets 4503
    hubApp.nodeRegistry.closeAll();
    await mainSpoke.shutdown();
    mainSpoke = null;
    await waitFor(() => t2.getClosed() !== null);
    assert.equal(t2.getClosed().code, 4502);

    const tOffline = openTermWs(`nodeId=${encodeURIComponent(redeemedMain.nodeId)}&nodes=1&cwd=${encodeURIComponent(workDir)}`);
    await waitFor(() => tOffline.getClosed() !== null);
    assert.equal(tOffline.getClosed().code, 4503);
  } finally {
    for (const c of openClients) c.stop(1000, "cleanup");
    await ntSpoke?.shutdown();
    await mainSpoke?.shutdown();
    await hubApp.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("Milestone 4 Hub-driven spoke --auto-update, idle-safe deferral, ACP restart routes, and background pending counts", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-m4-fed-"));
  const hubCfg = path.join(root, "hub-cfg");
  const hubGemini = path.join(root, "hub-gemini");
  const hubProjects = path.join(root, "hub-projects");
  const autoCfg = path.join(root, "auto-cfg");
  const autoGemini = path.join(root, "auto-gemini");
  const autoProjects = path.join(root, "auto-projects");
  const lockedCfg = path.join(root, "locked-cfg");
  const lockedGemini = path.join(root, "locked-gemini");
  const lockedProjects = path.join(root, "locked-projects");
  const plainCfg = path.join(root, "plain-cfg");
  const plainGemini = path.join(root, "plain-gemini");
  const plainProjects = path.join(root, "plain-projects");
  for (const d of [
    hubCfg,
    hubGemini,
    hubProjects,
    autoCfg,
    autoGemini,
    autoProjects,
    lockedCfg,
    lockedGemini,
    lockedProjects,
    plainCfg,
    plainGemini,
    plainProjects,
  ]) {
    fs.mkdirSync(d, { recursive: true });
  }

  let hubBusy = true;
  const hubRestartCalls = [];
  const makeHubMockAgy = () => {
    const b = new EventEmitter();
    b.isEnabled = () => true;
    b.getStatus = () => ({ provider: "agy", enabled: true, connected: true, version: "1.5.24" });
    b.listSessions = async () => [];
    b.getSessionPage = () => null;
    b.getLoadedSession = () => null;
    b.hasBusySessions = () => hubBusy;
    b.getSessionPendingCounts = () => ({ pendingPermissionCount: 0, pendingQuestionCount: 0 });
    b.restartIfNeeded = async (cfg, opts) => {
      hubRestartCalls.push({ cfg, opts });
      return { deferred: Boolean(opts?.deferIfBusy && hubBusy) };
    };
    b.shutdown = async () => {};
    return b;
  };

  let spokeBusy = true;
  let autoSessionsList = [
    {
      sessionId: "sp-pending-1",
      cwd: autoProjects,
      title: "Needs approval",
      busy: true,
      updatedAt: "2026-12-03T12:00:00Z",
    },
  ];
  const spokeRestartCalls = [];
  const makeSpokeMockAgy = (restartLog, { withPending = false } = {}) => {
    const b = new EventEmitter();
    b.isEnabled = () => true;
    b.getStatus = () => ({ provider: "agy", enabled: true, connected: true, version: "1.5.24" });
    b.listSessions = async () => (withPending ? autoSessionsList : []);
    b.getSessionPage = () => null;
    b.getLoadedSession = (sid) =>
      withPending && sid === "sp-pending-1" ? { sessionId: sid, busy: spokeBusy } : null;
    b.hasBusySessions = () => (withPending ? spokeBusy : false);
    b.loadedSessions = {
      values: () => (withPending ? [{ sessionId: "sp-pending-1", busy: spokeBusy }] : []),
    };
    b.getSessionPendingCounts = (sid) =>
      withPending && sid === "sp-pending-1"
        ? { pendingPermissionCount: 2, pendingQuestionCount: 1 }
        : { pendingPermissionCount: 0, pendingQuestionCount: 0 };
    b.restartIfNeeded = async (cfg, opts) => {
      restartLog.push({ cfg, opts });
    };
    b.shutdown = async () => {};
    return b;
  };

  const hubApp = createAppServer({
    host: "127.0.0.1",
    port: 0,
    configDir: hubCfg,
    homeDir: root,
    geminiRoot: hubGemini,
    projectsDir: hubProjects,
    statuslinePaths: [],
    acpBridge: makeHubMockAgy(),
    enableOpenCodeInTest: false,
    terminalManager: { shutdownAll() {} },
  });

  let autoSpoke = null;
  let autoSpoke2 = null;
  let lockedSpoke = null;
  let plainSpoke = null;

  try {
    await new Promise((resolve) => hubApp.server.listen(0, "127.0.0.1", resolve));
    const hubPort = hubApp.server.address().port;
    const hubUrl = `http://127.0.0.1:${hubPort}`;
    const cookie = await loginHubCookie(hubUrl, "admin");

    // 1. Hub POST /api/acp/restart & applyHubMachineConfig use deferIfBusy: true when busy
    const hubRestartRes = await fetch(`${hubUrl}/api/acp/restart`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ provider: "agy" }),
    });
    assert.equal(hubRestartRes.status, 200);
    assert.ok(hubRestartCalls.some((c) => c.opts?.force === true && c.opts?.deferIfBusy === true && c.opts?.provider === "agy"));

    hubRestartCalls.length = 0;
    await hubApp.applyHubMachineConfig({ agyBin: "agy" });
    assert.ok(hubRestartCalls.some((c) => c.opts?.deferIfBusy === true));
    hubBusy = false;

    const pairAuto = await (
      await fetch(`${hubUrl}/api/nodes/pair-code`, {
        method: "POST",
        headers: { Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ label: "AutoSpoke" }),
      })
    ).json();
    const pairLocked = await (
      await fetch(`${hubUrl}/api/nodes/pair-code`, {
        method: "POST",
        headers: { Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ label: "LockedSpoke" }),
      })
    ).json();
    const pairPlain = await (
      await fetch(`${hubUrl}/api/nodes/pair-code`, {
        method: "POST",
        headers: { Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ label: "PlainSpoke" }),
      })
    ).json();

    const prevPairEnv = process.env.AGYREMOTE_PAIR_CODE;
    try {
      process.env.AGYREMOTE_PAIR_CODE = pairAuto.code;
      await runPairCli(["--pair", "--hub", hubUrl, "--label", "AutoSpoke"], { configDir: autoCfg });
      process.env.AGYREMOTE_PAIR_CODE = pairLocked.code;
      await runPairCli(["--pair", "--hub", hubUrl, "--label", "LockedSpoke"], { configDir: lockedCfg });
      process.env.AGYREMOTE_PAIR_CODE = pairPlain.code;
      await runPairCli(["--pair", "--hub", hubUrl, "--label", "PlainSpoke"], { configDir: plainCfg });
    } finally {
      if (prevPairEnv === undefined) delete process.env.AGYREMOTE_PAIR_CODE;
      else process.env.AGYREMOTE_PAIR_CODE = prevPairEnv;
    }

    let autoUpdateCalls = 0;
    const autoExitCodes = [];
    let autoMockAgy = makeSpokeMockAgy(spokeRestartCalls, { withPending: true });
    let lockedUpdateCalls = 0;
    const lockedRestartCalls = [];
    const plainRestartCalls = [];

    autoSpoke = new SpokeAgent({
      configDir: autoCfg,
      geminiRoot: autoGemini,
      projectsDir: autoProjects,
      homeDir: root,
      statuslinePaths: [],
      autoUpdate: true,
      appVersion: "0.3.33",
      syncIntervalMs: 0,
      wsOptions: { pingIntervalMs: 0, sleepCheckIntervalMs: 0 },
      updaterFn: async () => {
        autoUpdateCalls += 1;
        return {
          ok: true,
          updated: true,
          status: "updated_pending_restart",
          currentSha: "deadbeef",
          shortSha: "deadbee",
          checkedAt: new Date().toISOString(),
        };
      },
      onRestartExit: (code) => autoExitCodes.push(code),
      createServerFn: (innerOpts) =>
        createAppServer({
          ...innerOpts,
          acpBridge: autoMockAgy,
          enableOpenCodeInTest: false,
          terminalManager: { shutdownAll() {} },
        }),
    });

    lockedSpoke = new SpokeAgent({
      configDir: lockedCfg,
      geminiRoot: lockedGemini,
      projectsDir: lockedProjects,
      homeDir: root,
      statuslinePaths: [],
      autoUpdate: true,
      lockMachineConfig: true,
      appVersion: "0.3.33",
      syncIntervalMs: 0,
      wsOptions: { pingIntervalMs: 0, sleepCheckIntervalMs: 0 },
      updaterFn: async () => {
        lockedUpdateCalls += 1;
        return { ok: true, updated: false, status: "up_to_date" };
      },
      createServerFn: (innerOpts) =>
        createAppServer({
          ...innerOpts,
          acpBridge: makeSpokeMockAgy(lockedRestartCalls),
          enableOpenCodeInTest: false,
          terminalManager: { shutdownAll() {} },
        }),
    });

    plainSpoke = new SpokeAgent({
      configDir: plainCfg,
      geminiRoot: plainProjects,
      projectsDir: plainProjects,
      homeDir: root,
      statuslinePaths: [],
      autoUpdate: false,
      appVersion: "0.3.33",
      syncIntervalMs: 0,
      wsOptions: { pingIntervalMs: 0, sleepCheckIntervalMs: 0 },
      createServerFn: (innerOpts) =>
        createAppServer({
          ...innerOpts,
          acpBridge: makeSpokeMockAgy(plainRestartCalls),
          enableOpenCodeInTest: false,
          terminalManager: { shutdownAll() {} },
        }),
    });

    await Promise.all([autoSpoke.start(), lockedSpoke.start(), plainSpoke.start()]);

    // Outdated AutoSpoke receives hub_welcome(updateRecommended: true), runs updaterFn, and defers exit(75) while busy
    await waitFor(() => autoUpdateCalls === 1);
    await waitFor(() => {
      const n = hubApp.nodeRegistry.listNodes().find((x) => x.id === pairAuto.nodeId);
      return n?.updateStatus?.status === "updated_pending_restart" && n?.capabilities?.autoUpdate === true;
    });
    assert.equal(autoExitCodes.length, 0);
    assert.equal(lockedUpdateCalls, 0);

    // Locked and plain spokes reject manual POST /api/nodes/:id/update with 403
    const lockedUpdRes = await fetch(`${hubUrl}/api/nodes/${encodeURIComponent(pairLocked.nodeId)}/update`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(lockedUpdRes.status, 403);

    const plainUpdRes = await fetch(`${hubUrl}/api/nodes/${encodeURIComponent(pairPlain.nodeId)}/update`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(plainUpdRes.status, 403);

    // Spoke inventory propagates pendingPermissionCount / pendingQuestionCount into Hub /api/sessions?nodes=1
    await waitFor(async () => {
      const sRes = await (await fetch(`${hubUrl}/api/sessions?nodes=1`, { headers: { Cookie: cookie } })).json();
      const target = sRes.sessions?.find((s) => s.sessionId === "sp-pending-1");
      return target && target.pendingPermissionCount === 2 && target.pendingQuestionCount === 1;
    });

    // Turn finishes on busy AutoSpoke -> deferred exit code 75 fires cleanly
    spokeBusy = false;
    autoMockAgy.emit("session_event", { type: "turn_done", sessionId: "sp-pending-1", busy: false });
    await waitFor(() => autoExitCodes.includes(75));

    await autoSpoke.shutdown();
    autoSpoke = null;

    // Reconnect idle updated AutoSpoke (now matching Hub version): test manual /update & /acp/restart
    autoMockAgy = makeSpokeMockAgy(spokeRestartCalls, { withPending: true });
    autoSpoke2 = new SpokeAgent({
      configDir: autoCfg,
      geminiRoot: autoGemini,
      projectsDir: autoProjects,
      homeDir: root,
      statuslinePaths: [],
      autoUpdate: true,
      appVersion: PKG_VERSION,
      syncIntervalMs: 0,
      wsOptions: { pingIntervalMs: 0, sleepCheckIntervalMs: 0 },
      updaterFn: async () => {
        autoUpdateCalls += 1;
        return {
          ok: true,
          updated: false,
          status: "up_to_date",
          currentSha: "deadbeef",
          shortSha: "deadbee",
          checkedAt: new Date().toISOString(),
        };
      },
      createServerFn: (innerOpts) =>
        createAppServer({
          ...innerOpts,
          acpBridge: autoMockAgy,
          enableOpenCodeInTest: false,
          terminalManager: { shutdownAll() {} },
        }),
    });
    await autoSpoke2.start();
    await waitFor(() => hubApp.nodeRegistry.listNodes().find((x) => x.id === pairAuto.nodeId)?.online);

    // No automatic check when already at Hub version
    assert.equal(autoUpdateCalls, 1);

    // Manual Hub POST /api/nodes/:id/update triggers node_update_check -> updaterFn runs -> up_to_date
    const manualUpdRes = await fetch(`${hubUrl}/api/nodes/${encodeURIComponent(pairAuto.nodeId)}/update`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(manualUpdRes.status, 202);
    await waitFor(() => autoUpdateCalls === 2);
    await waitFor(() => {
      const n = hubApp.nodeRegistry.listNodes().find((x) => x.id === pairAuto.nodeId);
      return n?.updateStatus?.status === "up_to_date";
    });

    // Hub POST /api/nodes/:id/acp/restart triggers node_acp_restart -> spoke restartIfNeeded
    const prevRestarts = spokeRestartCalls.length;
    const acpRes = await fetch(`${hubUrl}/api/nodes/${encodeURIComponent(pairAuto.nodeId)}/acp/restart`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ provider: "agy" }),
    });
    assert.equal(acpRes.status, 202);
    await waitFor(() => spokeRestartCalls.length > prevRestarts);
    assert.equal(spokeRestartCalls[spokeRestartCalls.length - 1].opts?.provider, "agy");
  } finally {
    await autoSpoke?.shutdown();
    await autoSpoke2?.shutdown();
    await lockedSpoke?.shutdown();
    await plainSpoke?.shutdown();
    await hubApp.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("Hub global rules & skills sync pushes opt-in over /ws/node, updates spoke skillCommandsByNode, and skips locked spokes", async () => {
  const root = makeTempDir("agy-node-cust-sync-");
  const hubHome = path.join(root, "hub-home");
  const spokeHome = path.join(root, "spoke-home");
  const lockedHome = path.join(root, "locked-home");

  const hubCfg = path.join(root, "hub-cfg");
  const hubGemini = path.join(hubHome, ".gemini", "antigravity-cli");
  const hubProjects = path.join(hubHome, ".gemini", "config", "projects");
  const hubCustCfg = path.join(hubHome, ".gemini", "config");

  const spokeCfg = path.join(root, "spoke-cfg");
  const spokeGemini = path.join(spokeHome, ".gemini", "antigravity-cli");
  const spokeProjects = path.join(spokeHome, ".gemini", "config", "projects");
  const spokeCustCfg = path.join(spokeHome, ".gemini", "config");

  const lockedCfg = path.join(root, "locked-cfg");
  const lockedGemini = path.join(lockedHome, ".gemini", "antigravity-cli");
  const lockedProjects = path.join(lockedHome, ".gemini", "config", "projects");
  const lockedCustCfg = path.join(lockedHome, ".gemini", "config");

  fs.mkdirSync(path.join(hubCustCfg, "skills", "hub-check"), { recursive: true });
  fs.mkdirSync(path.join(hubGemini, "brain"), { recursive: true });
  fs.mkdirSync(hubProjects, { recursive: true });
  fs.mkdirSync(path.join(spokeGemini, "brain"), { recursive: true });
  fs.mkdirSync(spokeProjects, { recursive: true });
  fs.mkdirSync(path.join(lockedGemini, "brain"), { recursive: true });
  fs.mkdirSync(lockedProjects, { recursive: true });

  fs.writeFileSync(
    path.join(hubCustCfg, "GEMINI.md"),
    `# Hub Global Rules\nSee [hub-check](file://${hubCustCfg}/skills/hub-check/SKILL.md)\n`,
    "utf8",
  );
  fs.writeFileSync(
    path.join(hubCustCfg, "skills", "hub-check", "SKILL.md"),
    "---\nname: hub-check\ndescription: Hub synced skill\n---\n# Hub Check\n",
    "utf8",
  );

  const makeMockAgy = () => {
    const b = new EventEmitter();
    b.getStatus = () => ({ connected: true, version: "1.5.25", lastError: null });
    b.listSessions = async () => [];
    b.getSessionPage = () => null;
    b.getLoadedSession = () => null;
    b.hasBusySessions = () => false;
    b.loadedSessions = { values: () => [] };
    b.getSessionPendingCounts = () => ({ pendingPermissionCount: 0, pendingQuestionCount: 0 });
    b.restartIfNeeded = async () => {};
    b.shutdown = async () => {};
    return b;
  };

  const hubApp = createAppServer({
    host: "127.0.0.1",
    port: 0,
    configDir: hubCfg,
    homeDir: hubHome,
    geminiRoot: hubGemini,
    projectsDir: hubProjects,
    statuslinePaths: [],
    acpBridge: makeMockAgy(),
    enableOpenCodeInTest: false,
    terminalManager: { shutdownAll() {} },
  });

  let unlockedSpoke = null;
  let unlockedSpoke2 = null;
  let lockedSpoke = null;

  try {
    await new Promise((resolve) => hubApp.server.listen(0, "127.0.0.1", resolve));
    const hubPort = hubApp.server.address().port;
    const hubUrl = `http://127.0.0.1:${hubPort}`;
    const cookie = await loginHubCookie(hubUrl, "admin");

    const pairUnlocked = await (
      await fetch(`${hubUrl}/api/nodes/pair-code`, {
        method: "POST",
        headers: { Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ label: "MacBook" }),
      })
    ).json();
    const pairLocked = await (
      await fetch(`${hubUrl}/api/nodes/pair-code`, {
        method: "POST",
        headers: { Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ label: "LockedBox" }),
      })
    ).json();

    const prevPairEnv = process.env.AGYREMOTE_PAIR_CODE;
    try {
      process.env.AGYREMOTE_PAIR_CODE = pairUnlocked.code;
      await runPairCli(["--pair", "--hub", hubUrl, "--label", "MacBook"], { configDir: spokeCfg });
      process.env.AGYREMOTE_PAIR_CODE = pairLocked.code;
      await runPairCli(["--pair", "--hub", hubUrl, "--label", "LockedBox"], { configDir: lockedCfg });
    } finally {
      if (prevPairEnv === undefined) delete process.env.AGYREMOTE_PAIR_CODE;
      else process.env.AGYREMOTE_PAIR_CODE = prevPairEnv;
    }

    unlockedSpoke = new SpokeAgent({
      configDir: spokeCfg,
      geminiRoot: spokeGemini,
      projectsDir: spokeProjects,
      homeDir: spokeHome,
      statuslinePaths: [],
      appVersion: PKG_VERSION,
      syncIntervalMs: 0,
      wsOptions: { pingIntervalMs: 0, sleepCheckIntervalMs: 0 },
      createServerFn: (innerOpts) =>
        createAppServer({
          ...innerOpts,
          acpBridge: makeMockAgy(),
          enableOpenCodeInTest: false,
          terminalManager: { shutdownAll() {} },
        }),
    });
    lockedSpoke = new SpokeAgent({
      configDir: lockedCfg,
      geminiRoot: lockedGemini,
      projectsDir: lockedProjects,
      homeDir: lockedHome,
      lockMachineConfig: true,
      statuslinePaths: [],
      appVersion: PKG_VERSION,
      syncIntervalMs: 0,
      wsOptions: { pingIntervalMs: 0, sleepCheckIntervalMs: 0 },
      createServerFn: (innerOpts) =>
        createAppServer({
          ...innerOpts,
          acpBridge: makeMockAgy(),
          enableOpenCodeInTest: false,
          terminalManager: { shutdownAll() {} },
        }),
    });

    await Promise.all([unlockedSpoke.start(), lockedSpoke.start()]);
    await waitFor(() => {
      const list = hubApp.nodeRegistry.listNodes();
      return (
        list.find((n) => n.id === pairUnlocked.nodeId)?.online &&
        list.find((n) => n.id === pairLocked.nodeId)?.online
      );
    });

    // 1. Opt-in default is off: nothing synced on connect
    assert.equal(fs.existsSync(path.join(spokeCustCfg, "GEMINI.md")), false);
    assert.equal(fs.existsSync(path.join(lockedCustCfg, "GEMINI.md")), false);

    // 2. Enable syncGlobalCustomizations -> unlocked spoke syncs, rewrites path, and refreshes skillCommandsByNode
    const settingsRes = await fetch(`${hubUrl}/api/settings`, {
      method: "PUT",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ syncGlobalCustomizations: true }),
    });
    assert.equal(settingsRes.status, 200);

    await waitFor(() => fs.existsSync(path.join(spokeCustCfg, "skills", "hub-check", "SKILL.md")));
    const syncedMd = fs.readFileSync(path.join(spokeCustCfg, "GEMINI.md"), "utf8");
    assert.match(syncedMd, new RegExp(`file://${spokeCustCfg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/skills/hub-check/SKILL\\.md`));

    await waitFor(async () => {
      const boot = await (
        await fetch(`${hubUrl}/api/bootstrap?nodes=1`, { headers: { Cookie: cookie } })
      ).json();
      const spokeSkills = boot.skillCommandsByNode?.[pairUnlocked.nodeId] || [];
      return spokeSkills.some((c) => c.name === "/hub-check");
    });

    // Locked spoke never writes synced files and targeted manual sync returns 403
    assert.equal(fs.existsSync(path.join(lockedCustCfg, "GEMINI.md")), false);
    const lockedPushRes = await fetch(`${hubUrl}/api/nodes/sync-customizations`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ nodeId: pairLocked.nodeId, force: true }),
    });
    assert.equal(lockedPushRes.status, 403);

    const nodesRes = await (await fetch(`${hubUrl}/api/nodes`, { headers: { Cookie: cookie } })).json();
    assert.equal(nodesRes.customizationsSummary?.enabled, true);
    const unlockedMeta = nodesRes.nodes.find((n) => n.id === pairUnlocked.nodeId);
    assert.equal(unlockedMeta?.capabilities?.customizationsSync, true);
    assert.equal(unlockedMeta?.customizationsStatus?.bundleHash, nodesRes.customizationsSummary?.bundleHash);

    // 3. Reconnecting spoke with matching bundleHash skips unnecessary resend
    await unlockedSpoke.shutdown();
    unlockedSpoke = null;

    let syncEventCount = 0;
    unlockedSpoke2 = new SpokeAgent({
      configDir: spokeCfg,
      geminiRoot: spokeGemini,
      projectsDir: spokeProjects,
      homeDir: spokeHome,
      statuslinePaths: [],
      appVersion: PKG_VERSION,
      syncIntervalMs: 0,
      wsOptions: { pingIntervalMs: 0, sleepCheckIntervalMs: 0 },
      createServerFn: (innerOpts) =>
        createAppServer({
          ...innerOpts,
          acpBridge: makeMockAgy(),
          enableOpenCodeInTest: false,
          terminalManager: { shutdownAll() {} },
        }),
    });
    unlockedSpoke2.on("customizations_synced", () => {
      syncEventCount += 1;
    });
    await unlockedSpoke2.start();
    await waitFor(() => hubApp.nodeRegistry.listNodes().find((n) => n.id === pairUnlocked.nodeId)?.online);
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(syncEventCount, 0);

    // 4. Add a new skill on Hub + manual POST /api/nodes/sync-customizations updates spoke immediately
    fs.mkdirSync(path.join(hubCustCfg, "skills", "hub-second"), { recursive: true });
    fs.writeFileSync(
      path.join(hubCustCfg, "skills", "hub-second", "SKILL.md"),
      "---\nname: hub-second\ndescription: Second synced skill\n---\n",
      "utf8",
    );
    const manualRes = await fetch(`${hubUrl}/api/nodes/sync-customizations`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ force: false }),
    });
    assert.equal(manualRes.status, 202);
    const manualJson = await manualRes.json();
    assert.equal(manualJson.sentCount, 1);

    await waitFor(() => syncEventCount === 1);
    await waitFor(async () => {
      const boot = await (
        await fetch(`${hubUrl}/api/bootstrap?nodes=1`, { headers: { Cookie: cookie } })
      ).json();
      const spokeSkills = boot.skillCommandsByNode?.[pairUnlocked.nodeId] || [];
      return spokeSkills.some((c) => c.name === "/hub-second");
    });
  } finally {
    await unlockedSpoke?.shutdown();
    await unlockedSpoke2?.shutdown();
    await lockedSpoke?.shutdown();
    await hubApp.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("Hub /api/bootstrap and /api/sessions sort merged Hub + Spoke sessions by updatedAt descending", async () => {
  const root = makeTempDir("agy-merged-sort-");
  const hubCfg = path.join(root, "hub-cfg");
  const hubHome = path.join(root, "hub-home");
  const hubGemini = path.join(hubHome, ".gemini", "antigravity-cli");
  const hubProjects = path.join(hubHome, ".gemini", "config", "projects");
  fs.mkdirSync(path.join(hubGemini, "brain"), { recursive: true });
  fs.mkdirSync(hubProjects, { recursive: true });

  const localList = [
    {
      sessionId: "local-mid",
      provider: "agy",
      cwd: path.join(hubHome, "Projects", "app"),
      title: "Hub Mid",
      updatedAt: "2026-12-01T11:00:00Z",
    },
    {
      sessionId: "local-old",
      provider: "agy",
      cwd: path.join(hubHome, "Projects", "app"),
      title: "Hub Old",
      updatedAt: "2026-12-01T09:00:00Z",
    },
  ];

  const hubBridge = new EventEmitter();
  hubBridge.getStatus = () => ({ connected: true, version: "1.5.25", lastError: null });
  hubBridge.listSessions = async () => [...localList];
  hubBridge.getSessionPage = () => null;
  hubBridge.getLoadedSession = () => null;
  hubBridge.hasBusySessions = () => false;
  hubBridge.loadedSessions = { values: () => [] };
  hubBridge.getSessionPendingCounts = () => ({ pendingPermissionCount: 0, pendingQuestionCount: 0 });
  hubBridge.restartIfNeeded = async () => {};
  hubBridge.shutdown = async () => {};

  const hubApp = createAppServer({
    host: "127.0.0.1",
    port: 0,
    configDir: hubCfg,
    homeDir: hubHome,
    geminiRoot: hubGemini,
    projectsDir: hubProjects,
    statuslinePaths: [],
    acpBridge: hubBridge,
    enableOpenCodeInTest: false,
    terminalManager: { shutdownAll() {} },
  });

  try {
    await new Promise((resolve) => hubApp.server.listen(0, "127.0.0.1", resolve));
    const hubUrl = `http://127.0.0.1:${hubApp.server.address().port}`;
    const cookie = await loginHubCookie(hubUrl, "admin");

    const pairRes = await fetch(`${hubUrl}/api/nodes/pair-code`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ label: "PC" }),
    });
    assert.equal(pairRes.status, 201);
    const pair = await pairRes.json();

    const redeemRes = await fetch(`${hubUrl}/api/nodes/pair`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: pair.code, label: "PC", platform: "win32", arch: "x64", hostname: "pc" }),
    });
    assert.equal(redeemRes.status, 200);

    hubApp.nodeRegistry._setNodeInventory(pair.nodeId, {
      sessions: [
        {
          sessionId: "spoke-newest",
          provider: "agy",
          cwd: "C:\\Users\\dev\\Projects\\app",
          title: "Spoke Newest",
          updatedAt: "2026-12-01T12:00:00Z",
        },
        {
          sessionId: "spoke-between",
          provider: "agy",
          cwd: "C:\\Users\\dev\\Projects\\app",
          title: "Spoke Between",
          updatedAt: "2026-12-01T10:00:00Z",
        },
      ],
    });

    const bootQuery = await (
      await fetch(`${hubUrl}/api/bootstrap?nodes=1`, { headers: { Cookie: cookie } })
    ).json();
    assert.deepEqual(
      bootQuery.sessions.map((s) => s.sessionId),
      ["spoke-newest", "local-mid", "spoke-between", "local-old"],
    );

    const bootHeader = await (
      await fetch(`${hubUrl}/api/bootstrap`, { headers: { Cookie: cookie, "X-AgyRemote-MultiNode": "1" } })
    ).json();
    assert.deepEqual(
      bootHeader.sessions.map((s) => s.sessionId),
      ["spoke-newest", "local-mid", "spoke-between", "local-old"],
    );

    const sessRes = await (
      await fetch(`${hubUrl}/api/sessions?nodes=1`, { headers: { Cookie: cookie } })
    ).json();
    assert.deepEqual(
      sessRes.sessions.map((s) => s.sessionId),
      ["spoke-newest", "local-mid", "spoke-between", "local-old"],
    );

    localList.push({
      sessionId: "local-top",
      provider: "agy",
      cwd: path.join(hubHome, "Projects", "app"),
      title: "Hub Top",
      updatedAt: "2026-12-01T13:00:00Z",
    });
    const sessUpdated = await (
      await fetch(`${hubUrl}/api/sessions?nodes=1`, { headers: { Cookie: cookie } })
    ).json();
    assert.deepEqual(
      sessUpdated.sessions.map((s) => s.sessionId),
      ["local-top", "spoke-newest", "local-mid", "spoke-between", "local-old"],
    );
  } finally {
    await hubApp.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("CompositeUsageStore preserves local monitor steps on shared CIDs and spoke oversized skips mark LiveQuotaStore partial", async () => {
  const root = makeTempDir("agy-comp-skip-");
  const hubCfg = path.join(root, "hub-cfg");
  const hubGemini = path.join(root, "hub-gemini");
  const hubProjects = path.join(root, "hub-proj");
  const spokeCfg = path.join(root, "spoke-cfg");
  const spokeGemini = path.join(root, "spoke-gemini");
  const spokeProjects = path.join(root, "spoke-proj");
  fs.mkdirSync(path.join(hubGemini, "brain"), { recursive: true });
  fs.mkdirSync(path.join(hubGemini, "log"), { recursive: true });
  fs.mkdirSync(path.join(spokeGemini, "brain"), { recursive: true });
  fs.mkdirSync(path.join(spokeGemini, "log"), { recursive: true });
  fs.mkdirSync(hubProjects, { recursive: true });
  fs.mkdirSync(spokeProjects, { recursive: true });

  const sharedCid = "eeeeeeee-1111-4222-8333-555555555555";
  const bigCid = "ffffffff-1111-4222-8333-666666666666";
  const nowMs = Date.now();
  const pad2 = (n) => String(n).padStart(2, "0");
  const d0 = new Date(nowMs - 30_000);
  const d1 = new Date(nowMs - 20_000);
  const fmtGlog = (dt) =>
    `${pad2(dt.getMonth() + 1)}${pad2(dt.getDate())} ${pad2(dt.getHours())}:${pad2(dt.getMinutes())}:${pad2(dt.getSeconds())}.000000`;
  const fnStamp = `${d0.getFullYear()}${pad2(d0.getMonth() + 1)}${pad2(d0.getDate())}_${pad2(d0.getHours())}${pad2(d0.getMinutes())}${pad2(d0.getSeconds())}`;

  // Hub has 1 transcript step + 1 local monitor step on sharedCid
  writeTranscriptJsonl(hubGemini, sharedCid, [
    {
      step_index: 1,
      type: "PLANNER_RESPONSE",
      created_at: new Date(nowMs - 25_000).toISOString(),
      model: "gemini-4-neon-high",
      input_tokens: 10_000,
      cache_read_tokens: 0,
      output_tokens: 500,
    },
  ]);
  fs.writeFileSync(
    path.join(hubGemini, "log", `acp-server-${fnStamp}-99.log`),
    [
      `I${fmtGlog(d0)}     10 server.go:1273] Starting conversation update stream for ${sharedCid}`,
      `I${fmtGlog(d1)}     20 llm_monitor.go:758] LLM Monitor sir_flash_lite: Trajectory formatted, length: 4000`,
      `I${fmtGlog(d1)}     20 llm_monitor.go:861] LLM Monitor sir_flash_lite: Calling LLM (model: MODEL_TIER_FLASH_LITE)`,
      `I${fmtGlog(d1)}     20 llm_monitor.go:874] LLM Monitor sir_flash_lite: LLM response received, length: 40`,
      `I${fmtGlog(d1)}     21 runner.go:979] Monitor sir_flash_lite FINISHED: triggered=false, reason="In Step 1, safe", duration=0.5s`,
    ].join("\n") + "\n",
  );

  // Spoke has MORE transcript steps (3) on sharedCid (so remote copy wins), plus an oversized bigCid (> 12 MiB serialized)
  writeTranscriptJsonl(spokeGemini, sharedCid, [
    {
      step_index: 1,
      type: "PLANNER_RESPONSE",
      created_at: new Date(nowMs - 25_000).toISOString(),
      model: "gemini-4-neon-high",
      input_tokens: 10_000,
      cache_read_tokens: 0,
      output_tokens: 500,
    },
    {
      step_index: 2,
      type: "PLANNER_RESPONSE",
      created_at: new Date(nowMs - 15_000).toISOString(),
      model: "gemini-4-neon-high",
      input_tokens: 10_000,
      cache_read_tokens: 0,
      output_tokens: 500,
    },
    {
      step_index: 3,
      type: "PLANNER_RESPONSE",
      created_at: new Date(nowMs - 10_000).toISOString(),
      model: "gemini-4-neon-high",
      input_tokens: 10_000,
      cache_read_tokens: 0,
      output_tokens: 500,
    },
  ]);

  const hugeSteps = Array.from({ length: 45_000 }, (_, i) => ({
    step_index: i + 1,
    type: "PLANNER_RESPONSE",
    created_at: new Date(nowMs - 45_000 + i).toISOString(),
    model: "gemini-4-hydrogen-high",
    input_tokens: 100,
    cache_read_tokens: 0,
    output_tokens: 10,
  }));
  writeTranscriptJsonl(spokeGemini, bigCid, hugeSteps);

  const hubApp = createAppServer({
    host: "127.0.0.1",
    port: 0,
    configDir: hubCfg,
    homeDir: root,
    geminiRoot: hubGemini,
    projectsDir: hubProjects,
    statuslinePaths: [],
    acpBridge: new EventEmitter(),
    terminalManager: { shutdownAll() {} },
  });
  let agent = null;
  const prevEnv = process.env.AGYREMOTE_PAIR_CODE;
  try {
    await new Promise((resolve) => hubApp.server.listen(0, "127.0.0.1", resolve));
    const port = hubApp.server.address().port;
    const hubUrl = `http://127.0.0.1:${port}`;
    const cookie = await loginHubCookie(hubUrl, "admin");
    const pair = await (
      await fetch(`${hubUrl}/api/nodes/pair-code`, {
        method: "POST",
        headers: { Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ label: "BigSpoke" }),
      })
    ).json();

    process.env.AGYREMOTE_PAIR_CODE = pair.code;
    agent = await runSpokeCli(["--spoke", "--hub", hubUrl], {
      configDir: spokeCfg,
      geminiRoot: spokeGemini,
      projectsDir: spokeProjects,
      statuslinePaths: [],
      skipInternalServer: true,
      syncIntervalMs: 0,
      wsOptions: { pingIntervalMs: 0, sleepCheckIntervalMs: 0 },
      appVersion: "0.3.37",
    });

    await waitFor(() => {
      const node = hubApp.nodeRegistry.listNodes().find((n) => n.id === pair.nodeId);
      return Number(node?.usageScan?.skippedTranscriptCount || 0) === 1;
    }, 10_000);

    // Local monitor step on sharedCid was preserved even though spoke won sharedCid by step count (3 > 1)
    const detail = getChatDetail(hubApp.usageStore, sharedCid, { since: "1h" });
    assert.equal(detail.in_window.calls, 4);
    assert.equal(detail.in_window.monitor_calls, 1);

    // Online spoke with skipped oversized transcript triggers calibration_partial on LiveQuotaStore
    const qSnap = hubApp.liveQuotaStore.getSnapshot(hubApp.usageStore, {}, { refreshIfStale: false });
    assert.equal(qSnap.calibration_partial, true);
    assert.equal(qSnap.stale_nodes.length, 1);
    assert.equal(qSnap.stale_nodes[0].skipped_transcript_count, 1);
  } finally {
    if (prevEnv === undefined) delete process.env.AGYREMOTE_PAIR_CODE;
    else process.env.AGYREMOTE_PAIR_CODE = prevEnv;
    await agent?.shutdown();
    await hubApp.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("Hub advertises hubCapabilities.tailPatch, Spoke negotiates internal deltas, and Hub tiers remote events across subscribed/unsubscribed/notifications-only clients", async () => {
  const root = makeTempDir("agyremote-fed-delta-");
  const hubCfg = path.join(root, "hub-cfg");
  const hubGemini = path.join(root, "hub-gemini");
  const spokeCfg = path.join(root, "spoke-cfg");
  const spokeGemini = path.join(root, "spoke-gemini");
  const spokeProjects = path.join(root, "spoke-projects");
  const spokeProjRoot = path.join(spokeProjects, "demo");
  fs.mkdirSync(spokeProjRoot, { recursive: true });

  const seededCid = "sp-fed-1";
  class MockSpokeDeltaAcp extends EventEmitter {
    constructor() {
      super();
      this.loadedSessions = new Map();
    }
    getStatus() {
      return { connected: true, enabled: true, version: "1.5.22", name: "Mock ACP" };
    }
    async listSessions() {
      return [
        {
          sessionId: seededCid,
          provider: "agy",
          cwd: spokeProjRoot,
          title: "Fed Spoke Chat",
          updatedAt: new Date().toISOString(),
        },
      ];
    }
    getLoadedSession(id) {
      return this.loadedSessions.get(id) || null;
    }
    getSessionPage() {
      return null;
    }
    setSessionLocalTitle() {
      return true;
    }
    syncTranscriptFromDiskPage() {
      return false;
    }
    async shutdown() {}
  }
  const spokeMockAcp = new MockSpokeDeltaAcp();
  spokeMockAcp.chatModelStore = { resolve: () => null };

  const hubApp = createAppServer({
    host: "127.0.0.1",
    port: 0,
    configDir: hubCfg,
    homeDir: root,
    geminiRoot: hubGemini,
    statuslinePaths: [],
    acpBridge: new EventEmitter(),
    terminalManager: { shutdownAll() {} },
  });

  let agent = null;
  const wsClients = [];
  const prevEnv = process.env.AGYREMOTE_PAIR_CODE;
  try {
    await new Promise((resolve) => hubApp.server.listen(0, "127.0.0.1", resolve));
    const hubPort = hubApp.server.address().port;
    const hubUrl = `http://127.0.0.1:${hubPort}`;

    const loginRes = await fetch(`${hubUrl}/api/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: "admin" }),
    });
    assert.equal(loginRes.status, 200);
    const cookie = (loginRes.headers.get("set-cookie") || "").split(";")[0];
    const bearerRes = await (
      await fetch(`${hubUrl}/api/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: "admin", returnToken: true, deviceName: "fed-delta-test" }),
      })
    ).json();
    assert.ok(bearerRes.token);

    const pair = await (
      await fetch(`${hubUrl}/api/nodes/pair-code`, {
        method: "POST",
        headers: { Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ label: "DeltaSpoke" }),
      })
    ).json();

    process.env.AGYREMOTE_PAIR_CODE = pair.code;
    await runPairCli(["--pair", "--hub", hubUrl, "--label", "DeltaSpoke"], {
      configDir: spokeCfg,
    });

    let welcomeMsg = null;
    agent = new SpokeAgent({
      configDir: spokeCfg,
      geminiRoot: spokeGemini,
      projectsDir: spokeProjects,
      homeDir: root,
      statuslinePaths: [],
      syncIntervalMs: 0,
      wsOptions: { pingIntervalMs: 0, sleepCheckIntervalMs: 0 },
      appVersion: PKG_VERSION,
      createServerFn: (innerOpts) =>
        createAppServer({
          ...innerOpts,
          acpBridge: spokeMockAcp,
          terminalManager: { shutdownAll() {} },
        }),
    });
    agent.on("welcome", (msg) => {
      welcomeMsg = msg;
    });

    await agent.start();
    await waitFor(() => Boolean(welcomeMsg) && Boolean(agent._internalWs?.connected));
    assert.equal(welcomeMsg.hubCapabilities?.tailPatch, true);
    assert.equal(agent._hubSupportsTailPatch, true);

    await waitFor(() =>
      hubApp.nodeRegistry.listRemoteInventory().sessions.some((s) => s.sessionId === seededCid),
    );

    const openHubWs = (pathAndQs) => {
      const log = [];
      const ws = new WsClient(`ws://127.0.0.1:${hubPort}${pathAndQs}`, {
        headers: { Authorization: `Bearer ${bearerRes.token}` },
        pingIntervalMs: 0,
        sleepCheckIntervalMs: 0,
      });
      ws.on("message", (raw, isBin) => {
        if (!isBin) log.push(JSON.parse(String(raw)));
      });
      ws.connect();
      wsClients.push(ws);
      return { ws, log };
    };

    const subDelta = openHubWs("/ws/acp?nodes=1&deltas=1");
    const unsub = openHubWs("/ws/acp?nodes=1&deltas=1");
    const notif = openHubWs("/ws/acp?nodes=1&mode=notifications");

    await waitFor(
      () =>
        subDelta.log.some((e) => e.type === "acp_status") &&
        unsub.log.some((e) => e.type === "acp_status") &&
        notif.log.some((e) => e.type === "acp_status"),
    );

    subDelta.ws.sendJson({
      type: "subscribe",
      sessionId: seededCid,
      cwd: spokeProjRoot,
      nodeId: pair.nodeId,
    });
    unsub.ws.sendJson({
      type: "subscribe",
      sessionId: "some-local-chat",
      cwd: root,
    });
    await waitFor(() => agent._activeSubs.has(seededCid));

    const thinkTailMsg = {
      id: "sp-a1",
      role: "assistant",
      blocks: [{ type: "thinking", text: "Spoke thinking..." }],
    };
    const thinkPatch = {
      op: "set_block",
      messageId: "sp-a1",
      blockIndex: 0,
      blockCount: 1,
      block: { type: "thinking", text: "Spoke thinking..." },
    };

    spokeMockAcp.emit("session_event", {
      sessionId: seededCid,
      type: "session_update",
      updateKind: "user_message",
      busy: true,
      tailMessage: { id: "sp-u1", role: "user", text: "Go" },
    });
    spokeMockAcp.emit("session_event", {
      sessionId: seededCid,
      type: "session_update",
      updateKind: "thinking",
      busy: true,
      tailMessage: thinkTailMsg,
      tailPatch: thinkPatch,
    });
    spokeMockAcp.emit("session_event", {
      sessionId: seededCid,
      type: "permission_request",
      request: {
        requestId: "sp-req-1",
        sessionId: seededCid,
        title: "Run build",
        options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }],
      },
    });
    spokeMockAcp.emit("session_event", {
      sessionId: seededCid,
      type: "turn_done",
      title: "Fed Spoke Chat",
      busy: false,
      tailMessage: thinkTailMsg,
      liveChecklist: { title: "Done", steps: [] },
    });

    await waitFor(
      () =>
        subDelta.log.some((e) => e.type === "turn_done" && e.sessionId === seededCid) &&
        unsub.log.some((e) => e.type === "turn_done" && e.sessionId === seededCid) &&
        notif.log.some((e) => e.type === "turn_done" && e.sessionId === seededCid),
    );
    await new Promise((r) => setTimeout(r, 40));

    const subThink = subDelta.log.find((e) => e.updateKind === "thinking" && e.sessionId === seededCid);
    assert.ok(subThink);
    assert.deepEqual(subThink.tailPatch, thinkPatch);
    assert.equal(subThink.tailMessage, undefined);
    const subDone = subDelta.log.find((e) => e.type === "turn_done" && e.sessionId === seededCid);
    assert.deepEqual(subDone.tailMessage, thinkTailMsg);

    assert.equal(
      unsub.log.some((e) => e.updateKind === "thinking" && e.sessionId === seededCid),
      false,
    );
    const unsubDone = unsub.log.find((e) => e.type === "turn_done" && e.sessionId === seededCid);
    assert.equal(unsubDone.tailMessage, undefined);
    assert.equal(unsubDone.liveChecklist, undefined);

    assert.equal(notif.log.some((e) => e.type === "session_update"), false);
    assert.equal(
      notif.log.some(
        (e) =>
          e.type === "permission_request" &&
          e.request?.requestId === `node:${pair.nodeId}:sp-req-1`,
      ),
      true,
    );
    const notifDone = notif.log.find((e) => e.type === "turn_done" && e.sessionId === seededCid);
    assert.equal(notifDone.tailMessage, undefined);
    assert.equal(notifDone.liveChecklist, undefined);
  } finally {
    for (const c of wsClients) c.stop();
    if (prevEnv === undefined) delete process.env.AGYREMOTE_PAIR_CODE;
    else process.env.AGYREMOTE_PAIR_CODE = prevEnv;
    await agent?.shutdown();
    await hubApp.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("Milestone 7: Per-device MCP federation, suffixed version comparison, lockMachineConfig enforcement, and Hub->Spoke OAuth relay", async () => {
  assert.equal(isVersionBelow("0.4.14.a", "0.4.14"), true);
  assert.equal(isVersionBelow("0.4.14", "0.4.14.a"), false);
  assert.equal(isVersionBelow("0.4.13", "0.4.14.a"), true);

  const root = makeTempDir("agyremote-fed-mcp-");
  const hubCfg = path.join(root, "hub-cfg");
  const hubGemini = path.join(root, "hub-dot-gemini", "antigravity-cli");
  const spokeCfg = path.join(root, "spoke-cfg");
  const spokeDotGemini = path.join(root, "spoke-dot-gemini");
  const spokeGemini = path.join(spokeDotGemini, "antigravity-cli");
  const lockedCfg = path.join(root, "locked-cfg");
  const lockedGemini = path.join(root, "locked-dot-gemini", "antigravity-cli");
  fs.mkdirSync(path.join(spokeDotGemini, "config"), { recursive: true });
  fs.writeFileSync(
    path.join(spokeDotGemini, "config", "mcp_config.json"),
    JSON.stringify({ mcpServers: { spoke_native: { command: "native-tool" } } }),
  );

  // Start local mock OAuth AS + MCP resource server on 127.0.0.1 for spoke OAuth callback test
  const mockAuthSrv = http.createServer(async (req, res) => {
    const addr = mockAuthSrv.address();
    const base = `http://127.0.0.1:${addr.port}`;
    const u = new URL(req.url, base);
    if (req.method === "GET" && u.pathname === "/.well-known/oauth-protected-resource/mcp") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ resource: `${base}/mcp`, authorization_servers: [base], scopes_supported: ["tools"] }));
      return;
    }
    if (req.method === "GET" && u.pathname === "/.well-known/oauth-authorization-server") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          issuer: base,
          authorization_endpoint: `${base}/authorize`,
          token_endpoint: `${base}/token`,
          registration_endpoint: `${base}/register`,
        }),
      );
      return;
    }
    if (req.method === "POST" && u.pathname === "/register") {
      res.writeHead(201, { "content-type": "application/json" });
      res.end(JSON.stringify({ client_id: "spoke-dcr-cid" }));
      return;
    }
    if (req.method === "POST" && u.pathname === "/token") {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
      assert.equal(body.get("code"), "spoke-auth-code-1");
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ access_token: "spoke-tok-1", refresh_token: "spoke-ref-1", expires_in: 3600 }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((resolve) => mockAuthSrv.listen(0, "127.0.0.1", resolve));
  const oauthMockBase = `http://127.0.0.1:${mockAuthSrv.address().port}`;

  const makeMockAcp = () => {
    const m = new EventEmitter();
    m.getStatus = () => ({ connected: true, enabled: true, version: "1.5.31", name: "Mock ACP" });
    m.listSessions = async () => [];
    m.getLoadedSession = () => null;
    m.getSessionPage = () => null;
    m.shutdown = async () => {};
    return m;
  };

  const hubApp = createAppServer({
    host: "127.0.0.1",
    port: 0,
    configDir: hubCfg,
    homeDir: root,
    geminiRoot: hubGemini,
    statuslinePaths: [],
    acpBridge: makeMockAcp(),
    terminalManager: { shutdownAll() {} },
  });

  let spokeAgent = null;
  let lockedAgent = null;
  const prevEnv = process.env.AGYREMOTE_PAIR_CODE;
  try {
    await new Promise((resolve) => hubApp.server.listen(0, "127.0.0.1", resolve));
    const hubPort = hubApp.server.address().port;
    const hubUrl = `http://127.0.0.1:${hubPort}`;

    const loginRes = await fetch(`${hubUrl}/api/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: "admin" }),
    });
    assert.equal(loginRes.status, 200);
    const cookie = (loginRes.headers.get("set-cookie") || "").split(";")[0];

    const pair1 = await (
      await fetch(`${hubUrl}/api/nodes/pair-code`, {
        method: "POST",
        headers: { Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ label: "McpSpoke" }),
      })
    ).json();
    process.env.AGYREMOTE_PAIR_CODE = pair1.code;
    await runPairCli(["--pair", "--hub", hubUrl, "--label", "McpSpoke"], { configDir: spokeCfg });

    const pair2 = await (
      await fetch(`${hubUrl}/api/nodes/pair-code`, {
        method: "POST",
        headers: { Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ label: "LockedMcpSpoke" }),
      })
    ).json();
    process.env.AGYREMOTE_PAIR_CODE = pair2.code;
    await runPairCli(["--pair", "--hub", hubUrl, "--label", "LockedMcpSpoke"], { configDir: lockedCfg });

    spokeAgent = new SpokeAgent({
      configDir: spokeCfg,
      geminiRoot: spokeGemini,
      homeDir: root,
      statuslinePaths: [],
      syncIntervalMs: 0,
      wsOptions: { pingIntervalMs: 0, sleepCheckIntervalMs: 0 },
      appVersion: PKG_VERSION,
      createServerFn: (innerOpts) =>
        createAppServer({
          ...innerOpts,
          acpBridge: makeMockAcp(),
          terminalManager: { shutdownAll() {} },
        }),
    });
    lockedAgent = new SpokeAgent({
      configDir: lockedCfg,
      geminiRoot: lockedGemini,
      homeDir: root,
      statuslinePaths: [],
      syncIntervalMs: 0,
      lockMachineConfig: true,
      wsOptions: { pingIntervalMs: 0, sleepCheckIntervalMs: 0 },
      appVersion: PKG_VERSION,
      createServerFn: (innerOpts) =>
        createAppServer({
          ...innerOpts,
          acpBridge: makeMockAcp(),
          terminalManager: { shutdownAll() {} },
        }),
    });

    await Promise.all([spokeAgent.start(), lockedAgent.start()]);
    await waitFor(
      () =>
        hubApp.nodeRegistry.listNodes().filter((n) => n.online && n.capabilities?.mcpManagement === true).length === 2,
    );

    const nodes = await (await fetch(`${hubUrl}/api/nodes`, { headers: { Cookie: cookie } })).json();
    const unlockedNode = nodes.nodes.find((n) => n.id === pair1.nodeId);
    assert.equal(unlockedNode.capabilities.mcpManagement, true);

    // 1. Spoke CRUD + project override + discover stay strictly isolated to spoke
    const createRes = await fetch(`${hubUrl}/api/mcp/servers/demo?nodeId=${encodeURIComponent(pair1.nodeId)}`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({
        enabled: true,
        transport: { type: "stdio", command: "npx", args: ["-y", "demo-mcp"], env: [] },
      }),
    });
    assert.equal(createRes.status, 201);

    const spokeList = await (
      await fetch(`${hubUrl}/api/mcp?nodeId=${encodeURIComponent(pair1.nodeId)}`, { headers: { Cookie: cookie } })
    ).json();
    assert.ok(spokeList.servers.demo);
    assert.equal(spokeList.locked, false);

    // Hub stays empty (per-device isolation)
    const hubList = await (await fetch(`${hubUrl}/api/mcp`, { headers: { Cookie: cookie } })).json();
    assert.deepEqual(hubList.servers, {});

    const toggleRes = await fetch(
      `${hubUrl}/api/mcp/servers/demo/enabled?nodeId=${encodeURIComponent(pair1.nodeId)}`,
      {
        method: "PATCH",
        headers: { Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: false }),
      },
    );
    assert.equal(toggleRes.status, 200);
    assert.equal((await toggleRes.json()).server.enabled, false);

    const ovRes = await fetch(
      `${hubUrl}/api/mcp/projects/p1/servers/demo?nodeId=${encodeURIComponent(pair1.nodeId)}`,
      {
        method: "PUT",
        headers: { Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: true }),
      },
    );
    assert.equal(ovRes.status, 200);
    assert.equal((await ovRes.json()).state.projectOverrides.p1.demo.enabled, true);

    const gwRes = await fetch(`${hubUrl}/api/mcp/settings?nodeId=${encodeURIComponent(pair1.nodeId)}`, {
      method: "PUT",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ gatewayEnabled: true }),
    });
    assert.equal(gwRes.status, 200);

    const discRes = await (
      await fetch(`${hubUrl}/api/mcp/discover?nodeId=${encodeURIComponent(pair1.nodeId)}`, {
        headers: { Cookie: cookie },
      })
    ).json();
    assert.equal(discRes.discovered.some((d) => d.name === "spoke_native"), true);

    const delRes = await fetch(`${hubUrl}/api/mcp/servers/demo?nodeId=${encodeURIComponent(pair1.nodeId)}`, {
      method: "DELETE",
      headers: { Cookie: cookie },
    });
    assert.equal(delRes.status, 200);

    // 2. Locked spoke returns locked: true on GET and 403 on mutations
    const lockedGet = await (
      await fetch(`${hubUrl}/api/mcp?nodeId=${encodeURIComponent(pair2.nodeId)}`, { headers: { Cookie: cookie } })
    ).json();
    assert.equal(lockedGet.locked, true);
    const lockedPost = await fetch(`${hubUrl}/api/mcp/servers/foo?nodeId=${encodeURIComponent(pair2.nodeId)}`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: true, transport: { type: "stdio", command: "x", args: [], env: [] } }),
    });
    assert.equal(lockedPost.status, 403);

    // 3. Hub -> Spoke OAuth start + GET /mcp/oauth/callback relay keeps tokens exclusively on spoke
    const createOAuthSrv = await fetch(
      `${hubUrl}/api/mcp/servers/oauthsrv?nodeId=${encodeURIComponent(pair1.nodeId)}`,
      {
        method: "POST",
        headers: { Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify({
          enabled: true,
          transport: { type: "http", url: `${oauthMockBase}/mcp`, headers: [], oauth: { enabled: true } },
        }),
      },
    );
    assert.equal(createOAuthSrv.status, 201);

    const startRes = await (
      await fetch(`${hubUrl}/api/mcp/servers/oauthsrv/oauth/start?nodeId=${encodeURIComponent(pair1.nodeId)}`, {
        method: "POST",
        headers: { Cookie: cookie, Origin: hubUrl, "Content-Type": "application/json" },
        body: JSON.stringify({}),
      })
    ).json();
    assert.equal(startRes.redirectUri, `${hubUrl}/mcp/oauth/callback`);
    assert.ok(startRes.state);

    const cbRes = await fetch(
      `${hubUrl}/mcp/oauth/callback?code=spoke-auth-code-1&state=${encodeURIComponent(startRes.state)}`,
      { headers: { Cookie: cookie } },
    );
    assert.equal(cbRes.status, 200);
    const cbHtml = await cbRes.text();
    assert.match(cbHtml, /Signed in to oauthsrv/);

    const afterOAuth = await (
      await fetch(`${hubUrl}/api/mcp?nodeId=${encodeURIComponent(pair1.nodeId)}`, { headers: { Cookie: cookie } })
    ).json();
    assert.equal(afterOAuth.servers.oauthsrv.oauthStatus, "signed_in");
    assert.equal(fs.existsSync(path.join(hubCfg, "mcp_secrets.json")), false);
    const spokeSecrets = fs.readFileSync(path.join(spokeCfg, "mcp_secrets.json"), "utf8");
    assert.match(spokeSecrets, /spoke-tok-1/);
  } finally {
    if (prevEnv === undefined) delete process.env.AGYREMOTE_PAIR_CODE;
    else process.env.AGYREMOTE_PAIR_CODE = prevEnv;
    await Promise.all([spokeAgent?.shutdown(), lockedAgent?.shutdown()]);
    await hubApp.shutdown();
    await new Promise((resolve) => mockAuthSrv.close(() => resolve()));
    fs.rmSync(root, { recursive: true, force: true });
  }
});
