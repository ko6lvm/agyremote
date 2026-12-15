import { execFile, spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  atomicWriteFileSync,
  buildSpawnCommand,
  findExecutableBinary,
  getConfigDir,
  killProcessTree,
} from "./config.js";

const execFileAsync = promisify(execFile);

export const AGY_CLI_UPDATE_COOLDOWN_MS = 30 * 60 * 1000;
export const DEFAULT_AGY_AUTO_UPDATE_HOURS = 6;
export const ALLOWED_AGY_AUTO_UPDATE_HOURS = [0, 1, 6, 12, 24];
export const AGY_MANIFEST_BASE_URL =
  "https://antigravity-cli-auto-updater-974169037036.us-central1.run.app";
export const AGY_GITHUB_LATEST_URL =
  "https://github.com/google-antigravity/antigravity-cli/releases/latest";

const MAX_CAPTURED_OUTPUT_BYTES = 8 * 1024;
const ANSI_OSC_RE = /\x1B\][^\x07\x1B]*(?:\x07|\x1B\\)/g;
const ANSI_CSI_RE = /\x1B\[[0-?]*[ -/]*[@-~]/g;
const ANSI_ESC_RE = /\x1B[@-Z\\-_]/g;
const CTRL_CHARS_RE = /[\x00-\x1F\x7F-\x9F]/g;

export function getAgyCliUpdateStatePath(opts = {}) {
  return path.join(getConfigDir(opts), "agy_cli_update.json");
}

export function readAgyCliUpdateState(opts = {}) {
  const filePath =
    typeof opts === "string"
      ? path.join(opts, "agy_cli_update.json")
      : getAgyCliUpdateStatePath(opts);
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function writeAgyCliUpdateState(state, opts = {}) {
  const filePath =
    typeof opts === "string"
      ? path.join(opts, "agy_cli_update.json")
      : getAgyCliUpdateStatePath(opts);
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
    atomicWriteFileSync(filePath, JSON.stringify(state || {}, null, 2) + "\n", 0o600);
  } catch {
    // Best-effort state persistence
  }
}

export function stripAnsiAndControls(text) {
  return String(text || "")
    .replace(ANSI_OSC_RE, "")
    .replace(ANSI_CSI_RE, "")
    .replace(ANSI_ESC_RE, "")
    .replace(CTRL_CHARS_RE, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseAgyVersionOutput(raw) {
  const clean = stripAnsiAndControls(raw);
  if (!clean) return "";
  const m = /(\d+\.\d+\.\d+)/.exec(clean);
  return m ? m[1] : "";
}

function parseSemverParts(versionStr) {
  const clean = String(versionStr || "")
    .trim()
    .replace(/^v/i, "")
    .split("-")[0];
  if (!clean) return null;
  const parts = clean.split(".").map((n) => Number.parseInt(n, 10));
  if (parts.length === 0 || parts.some((n) => !Number.isFinite(n))) return null;
  return [parts[0] || 0, parts[1] || 0, parts[2] || 0];
}

export function isSemverBelow(versionStr, minStr) {
  const a = parseSemverParts(versionStr);
  const b = parseSemverParts(minStr);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) {
    if (a[i] < b[i]) return true;
    if (a[i] > b[i]) return false;
  }
  return false;
}

export function isEnvAutoUpdateDisabled(env = process.env) {
  if (!env || typeof env !== "object") return false;
  for (const key of ["AGY_CLI_DISABLE_AUTO_UPDATE", "AGYREMOTE_DISABLE_AGY_AUTO_UPDATE"]) {
    const val = String(env[key] ?? "")
      .trim()
      .toLowerCase();
    if (val === "1" || val === "true" || val === "yes") return true;
  }
  return false;
}

export function isWindowsBusyBinaryError(errText) {
  return /EBUSY|EACCES|Access is denied|being used by another process|sharing violation|text file busy/i.test(
    String(errText || ""),
  );
}

function defaultIsMusl() {
  try {
    if (
      fs.existsSync("/lib/libc.musl-x86_64.so.1") ||
      fs.existsSync("/lib/libc.musl-aarch64.so.1")
    ) {
      return true;
    }
    if (typeof process.report?.getReport === "function") {
      const rep = process.report.getReport();
      if (rep?.header && !rep.header.glibcVersionRuntime) {
        return true;
      }
    }
  } catch {
    // Fall back to glibc assumption
  }
  return false;
}

export function resolveAgyManifestPlatform({
  platform = process.platform,
  arch = process.arch,
  isMuslFn = null,
} = {}) {
  if (platform === "darwin") {
    if (arch === "arm64") return "darwin_arm64";
    if (arch === "x64") return "darwin_amd64";
    return null;
  }
  if (platform === "win32") {
    if (arch === "arm64") return "windows_arm64";
    if (arch === "x64") return "windows_amd64";
    return null;
  }
  if (platform === "linux") {
    const mappedArch = arch === "arm64" ? "arm64" : arch === "x64" ? "amd64" : null;
    if (!mappedArch) return null;
    const isMusl = typeof isMuslFn === "function" ? Boolean(isMuslFn()) : defaultIsMusl();
    return isMusl ? `linux_${mappedArch}_musl` : `linux_${mappedArch}`;
  }
  return null;
}

export async function getDiskAgyVersion(
  agyBin,
  { execFileFn = null, timeoutMs = 8000, platform = process.platform, env = process.env } = {},
) {
  if (!agyBin || typeof agyBin !== "string") return "";
  const runExec = execFileFn || execFileAsync;
  try {
    const launch = buildSpawnCommand(agyBin, ["--version"], { platform, env });
    const res = await runExec(launch.cmd, launch.args, {
      cwd: os.tmpdir(),
      env,
      timeout: timeoutMs,
      maxBuffer: 256 * 1024,
      windowsHide: Boolean(launch.windowsHide),
    });
    return parseAgyVersionOutput(res?.stdout ?? res ?? "");
  } catch {
    return "";
  }
}

export async function fetchLatestAgyVersion({
  platform = process.platform,
  arch = process.arch,
  isMuslFn = null,
  fetchFn = globalThis.fetch,
  timeoutMs = 10_000,
} = {}) {
  if (typeof fetchFn !== "function") {
    throw new Error("Fetch API unavailable");
  }
  const errors = [];
  const manifestPlatform = resolveAgyManifestPlatform({ platform, arch, isMuslFn });

  if (manifestPlatform) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    timer.unref?.();
    try {
      const res = await fetchFn(`${AGY_MANIFEST_BASE_URL}/manifests/${manifestPlatform}.json`, {
        method: "GET",
        headers: { Accept: "application/json" },
        signal: controller.signal,
      });
      if (!res?.ok) {
        throw new Error(`HTTP ${res?.status || "error"}`);
      }
      const data = await res.json();
      const version = parseAgyVersionOutput(data?.version || "");
      if (!version) {
        throw new Error("Missing version in release manifest");
      }
      return { version, source: "manifest" };
    } catch (err) {
      errors.push(`manifest: ${stripAnsiAndControls(err?.message || err)}`);
    } finally {
      clearTimeout(timer);
    }
  }

  const ghController = new AbortController();
  const ghTimer = setTimeout(() => ghController.abort(), timeoutMs);
  ghTimer.unref?.();
  try {
    const res = await fetchFn(AGY_GITHUB_LATEST_URL, {
      method: "HEAD",
      redirect: "manual",
      signal: ghController.signal,
    });
    const loc =
      (typeof res?.headers?.get === "function"
        ? res.headers.get("location")
        : res?.headers?.location) ||
      res?.url ||
      "";
    const match = /\/tag\/v?(\d+\.\d+\.\d+)/i.exec(String(loc));
    if (!match) {
      throw new Error(`HTTP ${res?.status || "error"} without release tag location`);
    }
    return { version: match[1], source: "github" };
  } catch (err) {
    errors.push(`github: ${stripAnsiAndControls(err?.message || err)}`);
  } finally {
    clearTimeout(ghTimer);
  }

  throw new Error(`Failed to check latest agy version (${errors.join("; ")})`.slice(0, 240));
}

function appendBounded(bufStr, chunk) {
  const next = bufStr + chunk.toString("utf8");
  return next.length > MAX_CAPTURED_OUTPUT_BYTES
    ? next.slice(next.length - MAX_CAPTURED_OUTPUT_BYTES)
    : next;
}

export async function runAgyCliUpdate(
  agyBin,
  { spawnFn = spawn, timeoutMs = 180_000, platform = process.platform, env = process.env } = {},
) {
  if (!agyBin || typeof agyBin !== "string") {
    throw new Error("agy binary path is required");
  }
  const launch = buildSpawnCommand(agyBin, ["update"], { platform, env });
  const spawnOpts = {
    cwd: os.tmpdir(),
    env: { ...env },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: Boolean(launch.windowsHide),
  };
  if (spawnFn === spawn && platform !== "win32") {
    spawnOpts.detached = true;
  }

  return await new Promise((resolve, reject) => {
    let child;
    try {
      child = spawnFn(launch.cmd, launch.args, spawnOpts);
    } catch (err) {
      reject(new Error(`Failed to launch agy update: ${stripAnsiAndControls(err?.message || err)}`));
      return;
    }
    if (spawnOpts.detached) {
      child._detachedProcessGroup = true;
    }

    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let settled = false;

    const timer = setTimeout(() => {
      timedOut = true;
      try {
        killProcessTree(child, "SIGTERM", { platform, forceAfterMs: 1500 });
      } catch {
        // Ignore kill error
      }
    }, timeoutMs);
    timer.unref?.();

    const finish = (err, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) reject(err);
      else resolve(result);
    };

    child.stdout?.on("data", (d) => {
      stdout = appendBounded(stdout, d);
    });
    child.stderr?.on("data", (d) => {
      stderr = appendBounded(stderr, d);
    });
    child.on("error", (err) => {
      finish(new Error(`agy update error: ${stripAnsiAndControls(err?.message || err)}`.slice(0, 240)));
    });
    child.on("close", (code, signal) => {
      const combined = stripAnsiAndControls([stderr, stdout].filter(Boolean).join(" "));
      if (timedOut) {
        finish(new Error(`agy update timed out after ${Math.round(timeoutMs / 1000)}s`));
        return;
      }
      if (code === 0) {
        finish(null, { ok: true, output: combined });
        return;
      }
      const detail = combined || `exit code ${code ?? signal ?? "unknown"}`;
      finish(new Error(`agy update failed: ${detail}`.slice(0, 240)));
    });
  });
}

export class AgyCliUpdater extends EventEmitter {
  constructor({
    getConfig = () => ({}),
    acpBridge = null,
    restartAgyAcp = async () => {},
    configDir = null,
    lockMachineConfig = false,
    disableTimer = false,
    initialDelayMs = 45_000,
    cooldownMs = AGY_CLI_UPDATE_COOLDOWN_MS,
    platform = process.platform,
    arch = process.arch,
    env = process.env,
    homeDir = null,
    findAgyBinFn = null,
    getDiskVersionFn = null,
    fetchLatestVersionFn = null,
    runUpdateFn = null,
    nowFn = () => Date.now(),
  } = {}) {
    super();
    this.getConfig = typeof getConfig === "function" ? getConfig : () => ({});
    this.acpBridge = acpBridge;
    this.restartAgyAcp = typeof restartAgyAcp === "function" ? restartAgyAcp : async () => {};
    this.configDir = configDir || null;
    this._cfgOpts = this.configDir ? { configDir: this.configDir } : {};
    this.lockMachineConfig = Boolean(lockMachineConfig);
    this.disableTimer = Boolean(disableTimer);
    this.initialDelayMs = Math.max(0, Number(initialDelayMs) || 0);
    const parsedCooldown = Number(cooldownMs);
    this.cooldownMs =
      Number.isFinite(parsedCooldown) && parsedCooldown >= 0
        ? parsedCooldown
        : AGY_CLI_UPDATE_COOLDOWN_MS;
    this.platform = platform;
    this.arch = arch;
    this.env = env || process.env;
    this.homeDir = homeDir || os.homedir();
    this.findAgyBinFn = typeof findAgyBinFn === "function" ? findAgyBinFn : null;
    this.getDiskVersionFn = typeof getDiskVersionFn === "function" ? getDiskVersionFn : null;
    this.fetchLatestVersionFn =
      typeof fetchLatestVersionFn === "function" ? fetchLatestVersionFn : null;
    this.runUpdateFn = typeof runUpdateFn === "function" ? runUpdateFn : null;
    this.nowFn = typeof nowFn === "function" ? nowFn : () => Date.now();

    const persisted = readAgyCliUpdateState(this._cfgOpts);
    this._status = this.lockMachineConfig ? "locked" : "idle";
    this._diskVersion = parseAgyVersionOutput(persisted.diskVersion || "");
    this._latestVersion = parseAgyVersionOutput(persisted.latestVersion || "");
    this._checkedAt = typeof persisted.checkedAt === "string" ? persisted.checkedAt : null;
    this._updatedAt = typeof persisted.updatedAt === "string" ? persisted.updatedAt : null;
    this._updatedFrom = parseAgyVersionOutput(persisted.updatedFrom || "");
    this._updatedTo = parseAgyVersionOutput(persisted.updatedTo || "");
    this._error = typeof persisted.error === "string" && persisted.error ? persisted.error : null;
    this._lastFailedVersion = parseAgyVersionOutput(persisted.lastFailedVersion || "");
    this._lastFailedAt = Number.isFinite(Number(persisted.lastFailedAt))
      ? Number(persisted.lastFailedAt)
      : 0;

    this._inFlight = null;
    this._pendingApply = null;
    this._awaitingRestartComplete = false;
    this._lastAnnouncedUpdateVersion = "";
    this._initialTimer = null;
    this._intervalTimer = null;
    this._resumeTimer = null;
    this._started = false;
    this._stopped = false;
    this._boundOnSessionEvent = null;
    this._boundOnAcpStatus = null;
  }

  _getIntervalHours() {
    const raw = Number(this.getConfig?.()?.agyAutoUpdateIntervalHours);
    if (Number.isFinite(raw) && raw >= 0) {
      return Math.min(168, Math.floor(raw));
    }
    return DEFAULT_AGY_AUTO_UPDATE_HOURS;
  }

  _getRunningVersion() {
    const st = this.acpBridge?.getStatus?.();
    return parseAgyVersionOutput(st?.version || this.acpBridge?.agentInfo?.version || "");
  }

  _isAgyBusy() {
    return Boolean(
      this.acpBridge?.hasBusySessions?.() ||
        (this.acpBridge?.inFlightAttach?.size || 0) > 0 ||
        (this.acpBridge?.pendingPermissions?.size || 0) > 0 ||
        (this.acpBridge?.pendingQuestions?.size || 0) > 0,
    );
  }

  _persistState() {
    writeAgyCliUpdateState(
      {
        diskVersion: this._diskVersion,
        latestVersion: this._latestVersion,
        checkedAt: this._checkedAt,
        updatedAt: this._updatedAt,
        updatedFrom: this._updatedFrom,
        updatedTo: this._updatedTo,
        error: this._error,
        lastFailedVersion: this._lastFailedVersion,
        lastFailedAt: this._lastFailedAt,
      },
      this._cfgOpts,
    );
  }

  _emitStatus() {
    const snap = this.getStatus();
    this.emit("status", snap);
    return snap;
  }

  _resolveAgyBin(cfg) {
    if (this.findAgyBinFn) {
      return this.findAgyBinFn(cfg?.agyBin, {
        platform: this.platform,
        env: this.env,
        homeDir: this.homeDir,
      });
    }
    const pathMod = this.platform === "win32" ? path.win32 : path.posix;
    return findExecutableBinary("agy", {
      explicit: cfg?.agyBin,
      envVars: ["AGYREMOTE_AGY_BIN", "QUOTATRACKER_AGY_BIN"],
      extraDirs: [
        pathMod.join(this.homeDir, ".local", "bin"),
        pathMod.join(this.homeDir, ".gemini", "bin"),
      ],
      fallback: null,
      platform: this.platform,
      env: this.env,
      homeDir: this.homeDir,
    });
  }

  async _readDiskVersion(agyBin) {
    const raw = this.getDiskVersionFn
      ? await this.getDiskVersionFn(agyBin, { platform: this.platform, env: this.env })
      : await getDiskAgyVersion(agyBin, { platform: this.platform, env: this.env });
    return parseAgyVersionOutput(raw);
  }

  async _fetchLatest() {
    const res = this.fetchLatestVersionFn
      ? await this.fetchLatestVersionFn({ platform: this.platform, arch: this.arch })
      : await fetchLatestAgyVersion({ platform: this.platform, arch: this.arch });
    const rawVer = typeof res === "string" ? res : res?.version || "";
    const version = parseAgyVersionOutput(rawVer);
    if (!version) {
      throw new Error("Could not parse latest agy version");
    }
    return { version, source: (typeof res === "object" && res?.source) || "manifest" };
  }

  async _executeUpdate(agyBin) {
    if (this.runUpdateFn) {
      return await this.runUpdateFn(agyBin, { platform: this.platform, env: this.env });
    }
    return await runAgyCliUpdate(agyBin, { platform: this.platform, env: this.env });
  }

  getStatus() {
    const intervalHours = this._getIntervalHours();
    const envDisabled = isEnvAutoUpdateDisabled(this.env);
    const locked = Boolean(this.lockMachineConfig);
    const enabled = !locked && !envDisabled && intervalHours > 0;
    const runningVersion = this._getRunningVersion();
    const diskVersion = this._diskVersion || "";
    const latestVersion = this._latestVersion || "";
    const updateAvailable = Boolean(
      (latestVersion && runningVersion && isSemverBelow(runningVersion, latestVersion)) ||
        (diskVersion && runningVersion && isSemverBelow(runningVersion, diskVersion)) ||
        (latestVersion && diskVersion && isSemverBelow(diskVersion, latestVersion)),
    );
    const status = locked && this._status === "idle" ? "locked" : this._status;
    return {
      status,
      enabled,
      intervalHours,
      locked,
      envDisabled,
      runningVersion,
      diskVersion,
      latestVersion,
      updateAvailable,
      checkedAt: this._checkedAt,
      updatedAt: this._updatedAt,
      updatedFrom: this._updatedFrom,
      updatedTo: this._updatedTo,
      error: this._error,
    };
  }

  async _finalizeAcpRestart({
    fromVersion,
    toVersion,
    forceRestart = false,
    alreadyRestarted = false,
  } = {}) {
    const nowIso = new Date(this.nowFn()).toISOString();
    this._updatedFrom = fromVersion || this._updatedFrom;
    this._updatedTo = toVersion || this._updatedTo;
    this._updatedAt = nowIso;
    this._error = null;
    this._lastFailedVersion = "";
    this._lastFailedAt = 0;

    if (alreadyRestarted) {
      await this.acpBridge?.refreshCliModelsCatalog?.({ force: true })?.catch?.(() => {});
      this._awaitingRestartComplete = false;
      this._status = "updated";
      this._persistState();
      this._emitStatus();
      return { ok: true, updated: true, status: "updated", fromVersion, toVersion };
    }

    const willDefer = !forceRestart && this._isAgyBusy();
    this._status = willDefer ? "pending_restart" : "restarting";
    this._awaitingRestartComplete = willDefer;
    this._persistState();
    this._emitStatus();

    try {
      await this.restartAgyAcp({ force: Boolean(forceRestart) });
    } catch (err) {
      this._awaitingRestartComplete = false;
      this._status = "error";
      this._error = stripAnsiAndControls(err?.message || err || "Failed to restart agy acp").slice(
        0,
        240,
      );
      this._persistState();
      this._emitStatus();
      return { ok: false, updated: true, status: "error", error: this._error };
    }

    if (this.acpBridge?._pendingRestartAfterIdle || (!forceRestart && this._isAgyBusy())) {
      this._awaitingRestartComplete = true;
      this._status = "pending_restart";
      this._persistState();
      this._emitStatus();
      return { ok: true, updated: true, status: "pending_restart", fromVersion, toVersion };
    }

    this._awaitingRestartComplete = false;
    await this.acpBridge?.refreshCliModelsCatalog?.({ force: true })?.catch?.(() => {});
    this._status = "updated";
    this._persistState();
    this._emitStatus();
    return { ok: true, updated: true, status: "updated", fromVersion, toVersion };
  }

  async checkAndUpdate({ manual = false, apply = true, forceRestart = false, reason = "" } = {}) {
    if (this.lockMachineConfig) {
      if (manual && apply) {
        const err = new Error("agy CLI updates are disabled (--lock-machine-config)");
        err.statusCode = 403;
        throw err;
      }
      this._status = "locked";
      this._emitStatus();
      return { ok: false, updated: false, status: "locked" };
    }

    if (!manual && (isEnvAutoUpdateDisabled(this.env) || this._getIntervalHours() <= 0)) {
      return { ok: true, updated: false, status: this._status, skipped: true };
    }

    if (this._inFlight) {
      return this._inFlight;
    }

    const run = (async () => {
      const cfg = this.getConfig?.() || {};
      const agyBin = this._resolveAgyBin(cfg);
      if (!agyBin) {
        this._diskVersion = "";
        this._checkedAt = new Date(this.nowFn()).toISOString();
        this._status = "not_installed";
        this._error = manual ? "agy binary not found" : null;
        this._persistState();
        this._emitStatus();
        return {
          ok: false,
          updated: false,
          status: "not_installed",
          error: this._error,
        };
      }

      this._status = "checking";
      this._error = null;
      this._emitStatus();

      const diskVersion = await this._readDiskVersion(agyBin);
      this._diskVersion = diskVersion;
      const runningVersion = this._getRunningVersion();

      let latestVersion = "";
      let fetchError = null;
      try {
        const fetched = await this._fetchLatest();
        latestVersion = fetched.version;
        this._latestVersion = latestVersion;
        this._checkedAt = new Date(this.nowFn()).toISOString();
      } catch (err) {
        fetchError = stripAnsiAndControls(err?.message || err || "Version check failed").slice(0, 240);
        this._checkedAt = new Date(this.nowFn()).toISOString();
      }

      const effectiveInstalled = diskVersion || runningVersion;
      if (
        latestVersion &&
        (!effectiveInstalled || isSemverBelow(effectiveInstalled, latestVersion)) &&
        this._lastAnnouncedUpdateVersion !== latestVersion
      ) {
        this._lastAnnouncedUpdateVersion = latestVersion;
        this.emit("update_available", {
          latestVersion,
          runningVersion,
          diskVersion,
        });
      }

      if (fetchError && (!manual || !apply)) {
        this._status = "error";
        this._error = fetchError;
        this._persistState();
        this._emitStatus();
        return { ok: false, updated: false, status: "error", error: fetchError };
      }

      // Case 1: Disk was updated externally ahead of running ACP (and is already >= latest)
      const diskAheadOfRunning = Boolean(
        diskVersion && runningVersion && isSemverBelow(runningVersion, diskVersion),
      );
      const diskBehindLatest = Boolean(
        latestVersion && (!diskVersion || isSemverBelow(diskVersion, latestVersion)),
      );

      if (diskAheadOfRunning && !diskBehindLatest && !fetchError) {
        if (!apply) {
          this._status = "idle";
          this._error = null;
          this._persistState();
          this._emitStatus();
          return {
            ok: true,
            updated: false,
            status: "idle",
            updateAvailable: true,
            needsRestart: true,
          };
        }
        if (!forceRestart && this._isAgyBusy()) {
          this._pendingApply = { manual, forceRestart, reason: reason || "disk_ahead" };
          this._status = "pending_idle";
          this._persistState();
          this._emitStatus();
          return { ok: true, updated: false, status: "pending_idle", needsRestart: true };
        }
        this._pendingApply = null;
        return await this._finalizeAcpRestart({
          fromVersion: runningVersion,
          toVersion: diskVersion,
          forceRestart,
        });
      }

      // Case 2: Already up to date
      if (!fetchError && latestVersion && effectiveInstalled && !isSemverBelow(effectiveInstalled, latestVersion)) {
        this._pendingApply = null;
        this._status = "up_to_date";
        this._error = null;
        this._lastFailedVersion = "";
        this._lastFailedAt = 0;
        this._persistState();
        this._emitStatus();
        return { ok: true, updated: false, status: "up_to_date" };
      }

      // Case 3: Update needed (or manual fallback when fetch failed)
      if (!apply) {
        this._status = "idle";
        this._error = null;
        this._persistState();
        this._emitStatus();
        return { ok: true, updated: false, status: "idle", updateAvailable: true };
      }

      const nowMs = this.nowFn();
      if (
        !manual &&
        latestVersion &&
        this._lastFailedVersion === latestVersion &&
        this._lastFailedAt > 0 &&
        nowMs - this._lastFailedAt < this.cooldownMs
      ) {
        this._status = "cooldown";
        this._persistState();
        this._emitStatus();
        return { ok: false, updated: false, status: "cooldown", error: this._error };
      }

      if (!forceRestart && this._isAgyBusy()) {
        this._pendingApply = { manual, forceRestart, reason: reason || "busy" };
        this._status = "pending_idle";
        this._persistState();
        this._emitStatus();
        return { ok: true, updated: false, status: "pending_idle" };
      }

      this._pendingApply = null;
      this._status = "updating";
      this._error = null;
      this._emitStatus();

      let restartedDuringWinRetry = false;
      try {
        await this._executeUpdate(agyBin);
      } catch (err) {
        const msg = stripAnsiAndControls(err?.message || err || "agy update failed").slice(0, 240);
        if (this.platform === "win32" && isWindowsBusyBinaryError(msg)) {
          if (!forceRestart && this._isAgyBusy()) {
            this._pendingApply = { manual, forceRestart, reason: "win32_busy" };
            this._status = "pending_idle";
            this._persistState();
            this._emitStatus();
            return { ok: true, updated: false, status: "pending_idle" };
          }
          try {
            await this.acpBridge?.shutdown?.({ keepAlive: true });
            try {
              await this._executeUpdate(agyBin);
              restartedDuringWinRetry = true;
            } finally {
              await this.acpBridge?.ensureStarted?.().catch(() => {});
            }
          } catch (retryErr) {
            const retryMsg = stripAnsiAndControls(
              retryErr?.message || retryErr || "agy update failed",
            ).slice(0, 240);
            this._lastFailedVersion = latestVersion || "";
            this._lastFailedAt = this.nowFn();
            this._status = "error";
            this._error = retryMsg;
            this._persistState();
            this._emitStatus();
            return { ok: false, updated: false, status: "error", error: retryMsg };
          }
        } else {
          this._lastFailedVersion = latestVersion || "";
          this._lastFailedAt = this.nowFn();
          this._status = "error";
          this._error = msg;
          this._persistState();
          this._emitStatus();
          return { ok: false, updated: false, status: "error", error: msg };
        }
      }

      const afterDiskVersion = await this._readDiskVersion(agyBin);
      if (afterDiskVersion) {
        this._diskVersion = afterDiskVersion;
      }

      if (
        latestVersion &&
        afterDiskVersion &&
        isSemverBelow(afterDiskVersion, latestVersion)
      ) {
        const mismatchMsg = `agy update completed on v${afterDiskVersion} (expected v${latestVersion})`;
        this._lastFailedVersion = latestVersion;
        this._lastFailedAt = this.nowFn();
        this._status = "error";
        this._error = mismatchMsg;
        this._persistState();
        this._emitStatus();
        return { ok: false, updated: false, status: "error", error: mismatchMsg };
      }

      const didChange =
        Boolean(afterDiskVersion && diskVersion && afterDiskVersion !== diskVersion) ||
        Boolean(afterDiskVersion && runningVersion && isSemverBelow(runningVersion, afterDiskVersion)) ||
        Boolean(!diskVersion && afterDiskVersion);

      if (!didChange && (!latestVersion || (afterDiskVersion && !isSemverBelow(afterDiskVersion, latestVersion)))) {
        this._status = "up_to_date";
        this._error = null;
        this._lastFailedVersion = "";
        this._lastFailedAt = 0;
        this._persistState();
        this._emitStatus();
        return { ok: true, updated: false, status: "up_to_date" };
      }

      return await this._finalizeAcpRestart({
        fromVersion: runningVersion || diskVersion,
        toVersion: afterDiskVersion || latestVersion,
        forceRestart,
        alreadyRestarted: restartedDuringWinRetry,
      });
    })().finally(() => {
      this._inFlight = null;
    });

    this._inFlight = run;
    return run;
  }

  _clearTimers() {
    if (this._initialTimer) {
      clearTimeout(this._initialTimer);
      this._initialTimer = null;
    }
    if (this._intervalTimer) {
      clearInterval(this._intervalTimer);
      this._intervalTimer = null;
    }
    if (this._resumeTimer) {
      clearTimeout(this._resumeTimer);
      this._resumeTimer = null;
    }
  }

  syncSchedule() {
    if (this._initialTimer) {
      clearTimeout(this._initialTimer);
      this._initialTimer = null;
    }
    if (this._intervalTimer) {
      clearInterval(this._intervalTimer);
      this._intervalTimer = null;
    }
    if (
      this._stopped ||
      this.disableTimer ||
      this.lockMachineConfig ||
      isEnvAutoUpdateDisabled(this.env)
    ) {
      return;
    }
    const hours = this._getIntervalHours();
    if (hours <= 0) return;
    const intervalMs = hours * 3600 * 1000;
    this._intervalTimer = setInterval(() => {
      if (this._stopped) return;
      void this.checkAndUpdate({ manual: false, apply: true, reason: "scheduled" }).catch(() => {});
    }, intervalMs);
    this._intervalTimer.unref?.();
  }

  start() {
    if (this._started) return;
    this._started = true;
    this._stopped = false;

    if (this.acpBridge && typeof this.acpBridge.on === "function") {
      this._boundOnSessionEvent = (evt) => {
        if (
          this._pendingApply &&
          (evt?.type === "turn_done" ||
            evt?.type === "turn_error" ||
            evt?.type === "session_detached")
        ) {
          if (this._resumeTimer) clearTimeout(this._resumeTimer);
          this._resumeTimer = setTimeout(() => {
            this._resumeTimer = null;
            if (this._stopped || !this._pendingApply || this._isAgyBusy()) return;
            const pending = this._pendingApply;
            this._pendingApply = null;
            void this.checkAndUpdate({
              ...pending,
              reason: "idle_resume",
            }).catch(() => {});
          }, 50);
          this._resumeTimer.unref?.();
        }
      };

      this._boundOnAcpStatus = (st) => {
        if (this._awaitingRestartComplete && st?.connected && !st?.pendingRestart) {
          this._awaitingRestartComplete = false;
          this._status = "updated";
          this._error = null;
          this._persistState();
          void this.acpBridge?.refreshCliModelsCatalog?.({ force: true })?.catch?.(() => {});
          this._emitStatus();
        }
      };

      this.acpBridge.on("session_event", this._boundOnSessionEvent);
      this.acpBridge.on("status", this._boundOnAcpStatus);
    }

    this.syncSchedule();
    if (
      !this._stopped &&
      !this.disableTimer &&
      !this.lockMachineConfig &&
      !isEnvAutoUpdateDisabled(this.env) &&
      this._getIntervalHours() > 0
    ) {
      this._initialTimer = setTimeout(() => {
        this._initialTimer = null;
        if (this._stopped) return;
        void this.checkAndUpdate({ manual: false, apply: true, reason: "startup" }).catch(() => {});
      }, this.initialDelayMs);
      this._initialTimer.unref?.();
    }
  }

  stop() {
    this._stopped = true;
    this._pendingApply = null;
    this._clearTimers();
    if (this.acpBridge && typeof this.acpBridge.off === "function") {
      if (this._boundOnSessionEvent) {
        this.acpBridge.off("session_event", this._boundOnSessionEvent);
        this._boundOnSessionEvent = null;
      }
      if (this._boundOnAcpStatus) {
        this.acpBridge.off("status", this._boundOnAcpStatus);
        this._boundOnAcpStatus = null;
      }
    }
  }
}
