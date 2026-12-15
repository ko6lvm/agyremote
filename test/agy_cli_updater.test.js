import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  AGY_CLI_UPDATE_COOLDOWN_MS,
  AgyCliUpdater,
  DEFAULT_AGY_AUTO_UPDATE_HOURS,
  fetchLatestAgyVersion,
  getAgyCliUpdateStatePath,
  getDiskAgyVersion,
  isEnvAutoUpdateDisabled,
  isSemverBelow,
  isWindowsBusyBinaryError,
  parseAgyVersionOutput,
  readAgyCliUpdateState,
  resolveAgyManifestPlatform,
  runAgyCliUpdate,
  stripAnsiAndControls,
  writeAgyCliUpdateState,
} from "../lib/agy_cli_updater.js";
import { SHARED_SETTINGS_KEYS, getDefaultConfig, loadConfig, saveConfig } from "../lib/config.js";
import { SpokeAgent, runPairCli } from "../lib/spoke_agent.js";
import { WsClient } from "../lib/ws_client.js";
import { createAppServer } from "../server.js";

const PKG_VERSION = JSON.parse(
  fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"),
).version;

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeFakeAcpBridge({ version = "1.5.30", busy = false, connected = true } = {}) {
  const b = new EventEmitter();
  b._version = version;
  b._busy = busy;
  b._connected = connected;
  b._pendingRestartAfterIdle = false;
  b.inFlightAttach = new Map();
  b.pendingPermissions = new Map();
  b.pendingQuestions = new Map();
  b.loadedSessions = new Map();
  b.catalogRefreshes = 0;
  b.shutdownCalls = 0;
  b.ensureStartedCalls = 0;
  b.restartCalls = 0;
  b.getStatus = () => ({
    provider: "agy",
    enabled: true,
    connected: b._connected,
    version: b._version,
    pendingRestart: b._pendingRestartAfterIdle,
    lastError: null,
  });
  b.listSessions = async () => [];
  b.getSessionPage = () => null;
  b.getLoadedSession = () => null;
  b.hasBusySessions = () => b._busy;
  b.getSessionPendingCounts = () => ({ pendingPermissionCount: 0, pendingQuestionCount: 0 });
  b.refreshCliModelsCatalog = async () => {
    b.catalogRefreshes += 1;
    return null;
  };
  b.shutdown = async () => {
    b.shutdownCalls += 1;
    b._connected = false;
  };
  b.ensureStarted = async () => {
    b.ensureStartedCalls += 1;
    b._connected = true;
    b.emit("status", b.getStatus());
    return b.getStatus();
  };
  b.restartIfNeeded = async (_cfg, opts = {}) => {
    b.restartCalls += 1;
    if (opts.deferIfBusy && b._busy) {
      b._pendingRestartAfterIdle = true;
      return;
    }
    b._pendingRestartAfterIdle = false;
    b.emit("status", b.getStatus());
  };
  return b;
}

async function loginCookie(baseUrl, password = "admin") {
  const res = await fetch(`${baseUrl}/api/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password }),
  });
  assert.equal(res.status, 200);
  const raw = res.headers.get("set-cookie") || "";
  return raw.split(";")[0];
}

async function waitFor(predicate, timeoutMs = 4000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await predicate()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("Timed out waiting for condition");
}

test("pure helpers parse versions, map platforms, check env disable, and persist atomic state", async () => {
  assert.equal(DEFAULT_AGY_AUTO_UPDATE_HOURS, 6);
  assert.equal(AGY_CLI_UPDATE_COOLDOWN_MS, 30 * 60 * 1000);
  assert.equal(stripAnsiAndControls("\x1b[32m1.5.31\x1b[0m\r\n"), "1.5.31");
  assert.equal(parseAgyVersionOutput("\x1b[1magy version v1.5.31\x1b[0m\n"), "1.5.31");
  assert.equal(parseAgyVersionOutput("invalid"), "");
  assert.equal(isSemverBelow("1.5.30", "1.5.31"), true);
  assert.equal(isSemverBelow("1.5.31", "1.5.31"), false);
  assert.equal(isSemverBelow("1.6.0", "1.5.31"), false);

  assert.equal(isEnvAutoUpdateDisabled({}), false);
  assert.equal(isEnvAutoUpdateDisabled({ AGY_CLI_DISABLE_AUTO_UPDATE: "1" }), true);
  assert.equal(isEnvAutoUpdateDisabled({ AGYREMOTE_DISABLE_AGY_AUTO_UPDATE: "true" }), true);

  assert.equal(isWindowsBusyBinaryError("EBUSY: resource busy or locked"), true);
  assert.equal(isWindowsBusyBinaryError("The process cannot access the file because it is being used by another process."), true);
  assert.equal(isWindowsBusyBinaryError("network timeout"), false);

  assert.equal(resolveAgyManifestPlatform({ platform: "darwin", arch: "arm64" }), "darwin_arm64");
  assert.equal(resolveAgyManifestPlatform({ platform: "darwin", arch: "x64" }), "darwin_amd64");
  assert.equal(resolveAgyManifestPlatform({ platform: "win32", arch: "x64" }), "windows_amd64");
  assert.equal(resolveAgyManifestPlatform({ platform: "win32", arch: "arm64" }), "windows_arm64");
  assert.equal(resolveAgyManifestPlatform({ platform: "linux", arch: "x64", isMuslFn: () => false }), "linux_amd64");
  assert.equal(resolveAgyManifestPlatform({ platform: "linux", arch: "arm64", isMuslFn: () => true }), "linux_arm64_musl");
  assert.equal(resolveAgyManifestPlatform({ platform: "freebsd", arch: "x64" }), null);

  const tmp = makeTempDir("agy-cli-upd-helpers-");
  try {
    const stPath = getAgyCliUpdateStatePath({ configDir: tmp });
    assert.equal(stPath, path.join(tmp, "agy_cli_update.json"));
    writeAgyCliUpdateState({ diskVersion: "1.5.31", latestVersion: "1.5.31" }, { configDir: tmp });
    assert.deepEqual(readAgyCliUpdateState({ configDir: tmp }), {
      diskVersion: "1.5.31",
      latestVersion: "1.5.31",
    });

    const ver = await getDiskAgyVersion("/usr/bin/agy", {
      execFileFn: async () => ({ stdout: "\x1b[36m1.5.31\x1b[0m\n" }),
    });
    assert.equal(ver, "1.5.31");

    // Primary manifest success
    const manifestFetch = await fetchLatestAgyVersion({
      platform: "linux",
      arch: "x64",
      isMuslFn: () => false,
      fetchFn: async (url) => {
        assert.match(url, /\/manifests\/linux_amd64\.json$/);
        return { ok: true, json: async () => ({ version: "1.5.31" }) };
      },
    });
    assert.deepEqual(manifestFetch, { version: "1.5.31", source: "manifest" });

    // Manifest failure falls back to GitHub HEAD Location redirect
    const ghFetch = await fetchLatestAgyVersion({
      platform: "linux",
      arch: "x64",
      isMuslFn: () => false,
      fetchFn: async (url) => {
        if (url.includes("manifests")) return { ok: false, status: 503 };
        return {
          ok: false,
          status: 302,
          headers: new Headers({ location: "https://github.com/google-antigravity/antigravity-cli/releases/tag/1.5.32" }),
        };
      },
    });
    assert.deepEqual(ghFetch, { version: "1.5.32", source: "github" });

    await assert.rejects(
      () =>
        fetchLatestAgyVersion({
          platform: "linux",
          arch: "x64",
          isMuslFn: () => false,
          fetchFn: async () => ({ ok: false, status: 500, headers: new Headers() }),
        }),
      /Failed to check latest agy version/,
    );

    // runAgyCliUpdate success & ANSI-sanitized failure
    const okRun = await runAgyCliUpdate("agy", {
      platform: "linux",
      spawnFn: () => {
        const child = new EventEmitter();
        child.stdout = new EventEmitter();
        child.stderr = new EventEmitter();
        queueMicrotask(() => {
          child.stdout.emit("data", Buffer.from("Updated to 1.5.31\n"));
          child.emit("close", 0, null);
        });
        return child;
      },
    });
    assert.equal(okRun.ok, true);

    await assert.rejects(
      () =>
        runAgyCliUpdate("agy", {
          platform: "linux",
          spawnFn: () => {
            const child = new EventEmitter();
            child.stdout = new EventEmitter();
            child.stderr = new EventEmitter();
            queueMicrotask(() => {
              child.stderr.emit("data", Buffer.from("\x1b[31mNetwork unreachable\x1b[0m\n"));
              child.emit("close", 1, null);
            });
            return child;
          },
        }),
      /agy update failed: Network unreachable/,
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("AgyCliUpdater handles up_to_date, idle update + ACP restart, disk-ahead restart, and busy deferral", async () => {
  const tmp = makeTempDir("agy-cli-upd-flow-");
  try {
    let diskVer = "1.5.31";
    let latestVer = "1.5.31";
    let runCount = 0;
    let restartCount = 0;
    const bridge = makeFakeAcpBridge({ version: "1.5.31" });
    const events = [];
    const availableEvents = [];

    const updater = new AgyCliUpdater({
      getConfig: () => ({ agyBin: "agy", agyAutoUpdateIntervalHours: 6 }),
      acpBridge: bridge,
      restartAgyAcp: async ({ force }) => {
        restartCount += 1;
        bridge._version = diskVer;
        await bridge.restartIfNeeded({}, { provider: "agy", force: true, deferIfBusy: !force });
      },
      configDir: tmp,
      disableTimer: true,
      findAgyBinFn: () => "/usr/local/bin/agy",
      getDiskVersionFn: async () => diskVer,
      fetchLatestVersionFn: async () => ({ version: latestVer, source: "manifest" }),
      runUpdateFn: async () => {
        runCount += 1;
        diskVer = latestVer;
        return { ok: true };
      },
    });
    updater.on("status", (s) => events.push(s.status));
    updater.on("update_available", (e) => availableEvents.push(e));
    updater.start();

    // 1. Already up to date
    const r1 = await updater.checkAndUpdate({ manual: false, apply: true });
    assert.equal(r1.status, "up_to_date");
    assert.equal(runCount, 0);
    assert.equal(restartCount, 0);

    // 2. Idle update: 1.5.31 -> 1.5.32
    latestVer = "1.5.32";
    const r2 = await updater.checkAndUpdate({ manual: false, apply: true });
    assert.equal(r2.status, "updated");
    assert.equal(runCount, 1);
    assert.equal(restartCount, 1);
    assert.equal(bridge.catalogRefreshes, 1);
    assert.equal(availableEvents.length, 1);
    assert.equal(availableEvents[0].latestVersion, "1.5.32");
    assert.equal(updater.getStatus().updatedTo, "1.5.32");

    // 3. External disk update (disk 1.5.33 > running 1.5.32, latest 1.5.33) restarts ACP without running agy update
    diskVer = "1.5.33";
    latestVer = "1.5.33";
    const r3 = await updater.checkAndUpdate({ manual: true, apply: true });
    assert.equal(r3.status, "updated");
    assert.equal(runCount, 1);
    assert.equal(restartCount, 2);
    assert.equal(updater.getStatus().runningVersion, "1.5.33");

    // 4. Busy deferral -> pending_idle -> resumes cleanly on turn_done
    latestVer = "1.5.34";
    bridge._busy = true;
    const r4 = await updater.checkAndUpdate({ manual: false, apply: true });
    assert.equal(r4.status, "pending_idle");
    assert.equal(runCount, 1);
    assert.equal(restartCount, 2);

    bridge._busy = false;
    bridge.emit("session_event", { type: "turn_done", sessionId: "s-1" });
    await waitFor(() => updater.getStatus().status === "updated" && updater.getStatus().runningVersion === "1.5.34");
    assert.equal(runCount, 2);
    assert.equal(restartCount, 3);
    assert.ok(events.includes("pending_idle"));
    assert.ok(events.includes("updating"));
    updater.stop();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("AgyCliUpdater supports Windows locked-exe shutdown/retry/ensureStarted, cooldown, lockMachineConfig, and env disable", async () => {
  const tmpWin = makeTempDir("agy-cli-upd-win-");
  const tmpCool = makeTempDir("agy-cli-upd-cool-");
  try {
    // 1. Windows locked exe retry + ensureStarted in finally
    let diskVer = "1.5.30";
    let winAttempts = 0;
    const winBridge = makeFakeAcpBridge({ version: "1.5.30" });
    const winUpdater = new AgyCliUpdater({
      getConfig: () => ({ agyBin: "agy.exe", agyAutoUpdateIntervalHours: 6 }),
      acpBridge: winBridge,
      configDir: tmpWin,
      disableTimer: true,
      platform: "win32",
      arch: "x64",
      findAgyBinFn: () => "C:\\Users\\dev\\AppData\\Local\\agy\\bin\\agy.exe",
      getDiskVersionFn: async () => diskVer,
      fetchLatestVersionFn: async () => ({ version: "1.5.31", source: "manifest" }),
      runUpdateFn: async () => {
        winAttempts += 1;
        if (winAttempts === 1) {
          throw new Error("EBUSY: resource busy or locked");
        }
        diskVer = "1.5.31";
        winBridge._version = "1.5.31";
        return { ok: true };
      },
    });
    const winRes = await winUpdater.checkAndUpdate({ manual: true, apply: true });
    assert.equal(winRes.status, "updated");
    assert.equal(winAttempts, 2);
    assert.equal(winBridge.shutdownCalls, 1);
    assert.equal(winBridge.ensureStartedCalls, 1);
    assert.equal(winBridge.catalogRefreshes, 1);

    // 2. Cooldown after failure & manual bypass
    let nowMs = 1_000_000;
    let coolDisk = "1.5.30";
    let shouldFail = true;
    let coolRuns = 0;
    const coolBridge = makeFakeAcpBridge({ version: "1.5.30" });
    const coolUpdater = new AgyCliUpdater({
      getConfig: () => ({ agyBin: "agy", agyAutoUpdateIntervalHours: 6 }),
      acpBridge: coolBridge,
      restartAgyAcp: async () => {
        coolBridge._version = coolDisk;
      },
      configDir: tmpCool,
      disableTimer: true,
      cooldownMs: 30 * 60 * 1000,
      nowFn: () => nowMs,
      findAgyBinFn: () => "/usr/bin/agy",
      getDiskVersionFn: async () => coolDisk,
      fetchLatestVersionFn: async () => ({ version: "1.5.31", source: "manifest" }),
      runUpdateFn: async () => {
        coolRuns += 1;
        if (shouldFail) throw new Error("network reset");
        coolDisk = "1.5.31";
        return { ok: true };
      },
    });

    const failRes = await coolUpdater.checkAndUpdate({ manual: false, apply: true });
    assert.equal(failRes.status, "error");
    assert.equal(coolRuns, 1);

    nowMs += 5 * 60 * 1000;
    const cdRes = await coolUpdater.checkAndUpdate({ manual: false, apply: true });
    assert.equal(cdRes.status, "cooldown");
    assert.equal(coolRuns, 1);

    // Manual trigger bypasses cooldown
    shouldFail = false;
    const manRes = await coolUpdater.checkAndUpdate({ manual: true, apply: true });
    assert.equal(manRes.status, "updated");
    assert.equal(coolRuns, 2);

    // 3. --lock-machine-config & env disable
    const lockedUpdater = new AgyCliUpdater({
      getConfig: () => ({ agyAutoUpdateIntervalHours: 6 }),
      acpBridge: makeFakeAcpBridge({ version: "1.5.30" }),
      configDir: tmpCool,
      lockMachineConfig: true,
    });
    assert.equal(lockedUpdater.getStatus().locked, true);
    assert.equal(lockedUpdater.getStatus().enabled, false);
    assert.equal((await lockedUpdater.checkAndUpdate({ manual: false, apply: true })).status, "locked");
    await assert.rejects(
      () => lockedUpdater.checkAndUpdate({ manual: true, apply: true }),
      (err) => err.statusCode === 403,
    );

    let envRunCalls = 0;
    const envDisabledUpdater = new AgyCliUpdater({
      getConfig: () => ({ agyAutoUpdateIntervalHours: 6 }),
      acpBridge: makeFakeAcpBridge({ version: "1.5.30" }),
      configDir: tmpCool,
      env: { AGY_CLI_DISABLE_AUTO_UPDATE: "1" },
      findAgyBinFn: () => "/usr/bin/agy",
      getDiskVersionFn: async () => "1.5.30",
      fetchLatestVersionFn: async () => ({ version: "1.5.31", source: "manifest" }),
      runUpdateFn: async () => {
        envRunCalls += 1;
        return { ok: true };
      },
    });
    assert.equal(envDisabledUpdater.getStatus().envDisabled, true);
    assert.equal(envDisabledUpdater.getStatus().enabled, false);
    const envSkipRes = await envDisabledUpdater.checkAndUpdate({ manual: false, apply: true });
    assert.deepEqual(envSkipRes, {
      ok: true,
      updated: false,
      status: envDisabledUpdater.getStatus().status,
      skipped: true,
    });
    assert.equal(envRunCalls, 0);

    // Manual-only interval (0 hours) skips non-manual checks, allows explicit manual updates
    let manOnlyDisk = "1.5.30";
    let manOnlyRuns = 0;
    const manOnlyBridge = makeFakeAcpBridge({ version: "1.5.30" });
    const manOnlyUpdater = new AgyCliUpdater({
      getConfig: () => ({ agyAutoUpdateIntervalHours: 0 }),
      acpBridge: manOnlyBridge,
      restartAgyAcp: async () => {
        manOnlyBridge._version = manOnlyDisk;
      },
      configDir: tmpCool,
      disableTimer: true,
      findAgyBinFn: () => "/usr/bin/agy",
      getDiskVersionFn: async () => manOnlyDisk,
      fetchLatestVersionFn: async () => ({ version: "1.5.31", source: "manifest" }),
      runUpdateFn: async () => {
        manOnlyRuns += 1;
        manOnlyDisk = "1.5.31";
        return { ok: true };
      },
    });
    assert.equal(manOnlyUpdater.getStatus().enabled, false);
    const manOnlyAutoRes = await manOnlyUpdater.checkAndUpdate({ manual: false, apply: true });
    assert.equal(manOnlyAutoRes.skipped, true);
    assert.equal(manOnlyRuns, 0);
    const manOnlyManualRes = await manOnlyUpdater.checkAndUpdate({ manual: true, apply: true });
    assert.equal(manOnlyManualRes.status, "updated");
    assert.equal(manOnlyRuns, 1);
  } finally {
    fs.rmSync(tmpWin, { recursive: true, force: true });
    fs.rmSync(tmpCool, { recursive: true, force: true });
  }
});

test("createAppServer exposes /api/acp/agy-update, settings interval persistence, WS broadcasts, and Hub/Spoke triggers", async () => {
  const root = makeTempDir("agy-cli-upd-srv-");
  const hubCfg = path.join(root, "hub-cfg");
  const hubHome = path.join(root, "hub-home");
  const hubGemini = path.join(hubHome, ".gemini", "antigravity-cli");
  const hubProjects = path.join(hubHome, ".gemini", "config", "projects");
  const spokeCfg = path.join(root, "spoke-cfg");
  const spokeHome = path.join(root, "spoke-home");
  const spokeGemini = path.join(spokeHome, ".gemini", "antigravity-cli");
  const spokeProjects = path.join(spokeHome, ".gemini", "config", "projects");
  const lockedCfg = path.join(root, "locked-cfg");
  const lockedHome = path.join(root, "locked-home");
  const lockedGemini = path.join(lockedHome, ".gemini", "antigravity-cli");
  const lockedProjects = path.join(lockedHome, ".gemini", "config", "projects");

  for (const dir of [hubGemini, hubProjects, spokeGemini, spokeProjects, lockedGemini, lockedProjects]) {
    fs.mkdirSync(dir, { recursive: true });
  }

  // Config default + SHARED_SETTINGS_KEYS coverage
  assert.ok(SHARED_SETTINGS_KEYS.includes("agyAutoUpdateIntervalHours"));
  assert.equal(getDefaultConfig({ configDir: hubCfg, geminiRoot: hubGemini }).agyAutoUpdateIntervalHours, 6);
  saveConfig({ agyAutoUpdateIntervalHours: 12 }, { configDir: hubCfg, geminiRoot: hubGemini });
  assert.equal(loadConfig({ configDir: hubCfg, geminiRoot: hubGemini }).agyAutoUpdateIntervalHours, 12);

  let hubDiskVer = "1.5.30";
  let hubLatestVer = "1.5.31";
  const hubBridge = makeFakeAcpBridge({ version: "1.5.30" });
  const hubUpdater = new AgyCliUpdater({
    getConfig: () => loadConfig({ configDir: hubCfg, geminiRoot: hubGemini }),
    acpBridge: hubBridge,
    restartAgyAcp: async () => {
      hubBridge._version = hubDiskVer;
      hubBridge.emit("status", hubBridge.getStatus());
    },
    configDir: hubCfg,
    disableTimer: true,
    findAgyBinFn: () => "/usr/bin/agy",
    getDiskVersionFn: async () => hubDiskVer,
    fetchLatestVersionFn: async () => ({ version: hubLatestVer, source: "manifest" }),
    runUpdateFn: async () => {
      hubDiskVer = hubLatestVer;
      return { ok: true };
    },
  });

  const hubApp = createAppServer({
    host: "127.0.0.1",
    port: 0,
    configDir: hubCfg,
    homeDir: hubHome,
    geminiRoot: hubGemini,
    projectsDir: hubProjects,
    statuslinePaths: [],
    acpBridge: hubBridge,
    agyCliUpdater: hubUpdater,
    enableOpenCodeInTest: false,
    terminalManager: { shutdownAll() {} },
  });

  let unlockedSpoke = null;
  let lockedSpoke = null;
  let normalWs = null;
  let notifWs = null;

  try {
    await new Promise((resolve) => hubApp.server.listen(0, "127.0.0.1", resolve));
    const hubPort = hubApp.server.address().port;
    const hubUrl = `http://127.0.0.1:${hubPort}`;
    const cookie = await loginCookie(hubUrl, "admin");

    // 1. /api/bootstrap & /api/acp/agy-update & PUT /api/settings
    const bootRes = await (await fetch(`${hubUrl}/api/bootstrap`, { headers: { Cookie: cookie } })).json();
    assert.equal(bootRes.settings.agyAutoUpdateIntervalHours, 12);
    assert.equal(bootRes.agyCliUpdate.runningVersion, "1.5.30");

    const putRes = await (
      await fetch(`${hubUrl}/api/settings`, {
        method: "PUT",
        headers: { Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ agyAutoUpdateIntervalHours: 24 }),
      })
    ).json();
    assert.equal(putRes.agyAutoUpdateIntervalHours, 24);
    assert.equal(putRes.agyCliUpdate.intervalHours, 24);

    // 2. /ws/acp receives agy_cli_update_status while mode=notifications ignores it
    const normalEvents = [];
    const notifEvents = [];
    normalWs = new WsClient(`ws://127.0.0.1:${hubPort}/ws/acp`, {
      headers: { Cookie: cookie, Origin: hubUrl },
      pingIntervalMs: 0,
      sleepCheckIntervalMs: 0,
    });
    notifWs = new WsClient(`ws://127.0.0.1:${hubPort}/ws/acp?mode=notifications`, {
      headers: { Cookie: cookie, Origin: hubUrl },
      pingIntervalMs: 0,
      sleepCheckIntervalMs: 0,
    });
    normalWs.on("message", (raw) => normalEvents.push(JSON.parse(String(raw))));
    notifWs.on("message", (raw) => notifEvents.push(JSON.parse(String(raw))));
    normalWs.connect();
    notifWs.connect();
    await waitFor(() => normalEvents.some((e) => e.type === "acp_status") && notifEvents.some((e) => e.type === "acp_status"));

    const updWaitRes = await (
      await fetch(`${hubUrl}/api/acp/agy-update`, {
        method: "POST",
        headers: { Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ wait: true }),
      })
    ).json();
    assert.equal(updWaitRes.ok, true);
    assert.equal(updWaitRes.agyCliUpdate.status, "updated");
    assert.equal(updWaitRes.agyCliUpdate.updatedTo, "1.5.31");
    await waitFor(() => normalEvents.some((e) => e.type === "agy_cli_update_status" && e.agyCliUpdate?.status === "updated"));
    assert.equal(notifEvents.some((e) => e.type === "agy_cli_update_status"), false);

    // 3. Pair unlocked & locked spokes, verify capability + node_agy_update + SHARED_SETTINGS_KEYS
    const pairUnlocked = await (
      await fetch(`${hubUrl}/api/nodes/pair-code`, {
        method: "POST",
        headers: { Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ label: "LinuxSpoke" }),
      })
    ).json();
    const pairLocked = await (
      await fetch(`${hubUrl}/api/nodes/pair-code`, {
        method: "POST",
        headers: { Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ label: "LockedSpoke" }),
      })
    ).json();

    const prevPairEnv = process.env.AGYREMOTE_PAIR_CODE;
    try {
      process.env.AGYREMOTE_PAIR_CODE = pairUnlocked.code;
      await runPairCli(["--pair", "--hub", hubUrl, "--label", "LinuxSpoke"], { configDir: spokeCfg });
      process.env.AGYREMOTE_PAIR_CODE = pairLocked.code;
      await runPairCli(["--pair", "--hub", hubUrl, "--label", "LockedSpoke"], { configDir: lockedCfg });
    } finally {
      if (prevPairEnv === undefined) delete process.env.AGYREMOTE_PAIR_CODE;
      else process.env.AGYREMOTE_PAIR_CODE = prevPairEnv;
    }

    let spokeDiskVer = "1.5.30";
    let spokeUpdateRuns = 0;
    const spokeBridge = makeFakeAcpBridge({ version: "1.5.30" });
    unlockedSpoke = new SpokeAgent({
      configDir: spokeCfg,
      geminiRoot: spokeGemini,
      projectsDir: spokeProjects,
      homeDir: spokeHome,
      statuslinePaths: [],
      appVersion: PKG_VERSION,
      syncIntervalMs: 0,
      wsOptions: { pingIntervalMs: 0, sleepCheckIntervalMs: 0 },
      createServerFn: (innerOpts) => {
        const spokeUpd = new AgyCliUpdater({
          getConfig: () => loadConfig({ configDir: spokeCfg, geminiRoot: spokeGemini }),
          acpBridge: spokeBridge,
          restartAgyAcp: async () => {
            spokeBridge._version = spokeDiskVer;
            spokeBridge.emit("status", spokeBridge.getStatus());
          },
          configDir: spokeCfg,
          disableTimer: true,
          findAgyBinFn: () => "/usr/bin/agy",
          getDiskVersionFn: async () => spokeDiskVer,
          fetchLatestVersionFn: async () => ({ version: "1.5.31", source: "manifest" }),
          runUpdateFn: async () => {
            spokeUpdateRuns += 1;
            spokeDiskVer = "1.5.31";
            return { ok: true };
          },
        });
        return createAppServer({
          ...innerOpts,
          acpBridge: spokeBridge,
          agyCliUpdater: spokeUpd,
          enableOpenCodeInTest: false,
          terminalManager: { shutdownAll() {} },
        });
      },
    });

    const lockedBridge = makeFakeAcpBridge({ version: "1.5.30" });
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
          acpBridge: lockedBridge,
          disableAgyAutoUpdateTimer: true,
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

    // Unlocked spoke auto-updates on hub_welcome because hub knew latestVersion = 1.5.31 > spoke 1.5.30
    await waitFor(() => spokeUpdateRuns >= 1);
    await waitFor(() => {
      const n = hubApp.nodeRegistry.listNodes().find((x) => x.id === pairUnlocked.nodeId);
      return n?.agyCliUpdateStatus?.status === "updated" && n?.agyCliUpdateStatus?.updatedTo === "1.5.31";
    });

    // Manual POST /api/nodes/:id/agy-update works on unlocked spoke and returns 403 on locked spoke
    const unlockedTrigRes = await fetch(`${hubUrl}/api/nodes/${pairUnlocked.nodeId}/agy-update`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(unlockedTrigRes.status, 202);

    const lockedTrigRes = await fetch(`${hubUrl}/api/nodes/${pairLocked.nodeId}/agy-update`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(lockedTrigRes.status, 403);

    // Spoke local loopback POST /api/acp/agy-update blocked by --lock-machine-config
    const lockedSelfRes = await fetch(`http://127.0.0.1:${lockedSpoke.internalPort}/api/acp/agy-update`, {
      method: "POST",
      headers: { "x-spoke-internal": lockedSpoke.internalToken, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(lockedSelfRes.status, 403);

    // Hub SHARED_SETTINGS_KEYS syncs agyAutoUpdateIntervalHours to unlocked spoke, NOT locked spoke
    await waitFor(
      () => loadConfig({ configDir: spokeCfg, geminiRoot: spokeGemini }).agyAutoUpdateIntervalHours === 24,
    );
    assert.equal(loadConfig({ configDir: lockedCfg, geminiRoot: lockedGemini }).agyAutoUpdateIntervalHours, 6);
  } finally {
    normalWs?.stop?.(1000, "test done");
    notifWs?.stop?.(1000, "test done");
    await unlockedSpoke?.shutdown();
    await lockedSpoke?.shutdown();
    await hubApp.shutdown();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
