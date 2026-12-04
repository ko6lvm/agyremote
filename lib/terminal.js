import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { StringDecoder } from "node:string_decoder";
import { fileURLToPath } from "node:url";
import {
  buildSpawnCommand,
  expandHome,
  findExecutableBinary,
  getConfigDir,
  isExecutableFile,
  killProcessTree,
} from "./config.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const POSIX_HELPER_PATH = path.join(__dirname, "pty_helper.py");
const WIN_PY_HELPER_PATH = path.join(__dirname, "win_conpty_helper.py");
const WIN_PS_HELPER_PATH = path.join(__dirname, "win_conpty_helper.ps1");

export const MAX_TERMINALS = 8;
const SCROLLBACK_LIMIT_BYTES = 64 * 1024;
const IDLE_TIMEOUT_MS = 30 * 60 * 1000;

function isExistingDirectory(targetPath) {
  if (!targetPath || typeof targetPath !== "string") return false;
  try {
    return fs.statSync(targetPath).isDirectory();
  } catch {
    return false;
  }
}

export function normalizeTerminalCwdKey(cwdPath, { platform = process.platform } = {}) {
  const pathMod = platform === "win32" ? path.win32 : path.posix;
  const resolved = pathMod.resolve(String(cwdPath || ""));
  if (platform === "win32") {
    const stripped = /^[A-Za-z]:\\?$/.test(resolved)
      ? `${resolved[0].toUpperCase()}:\\`
      : resolved.replace(/[\\/]+$/, "");
    return stripped.toLowerCase();
  }
  return resolved === "/" ? "/" : resolved.replace(/\/+$/, "");
}

function resolvePosixShell({
  platform = process.platform,
  env = process.env,
  isExecutableFn = isExecutableFile,
  findBinaryFn = findExecutableBinary,
} = {}) {
  const envShell = String(env?.SHELL || "").trim();
  const candidates = [];
  if (envShell) {
    if (envShell.includes("/")) candidates.push(envShell);
    else {
      const found = findBinaryFn(envShell, { platform, env, fallback: "" });
      if (found) candidates.push(found);
    }
  }
  if (platform === "darwin") {
    candidates.push("/bin/zsh", "/bin/bash", "/bin/sh");
  } else {
    candidates.push("/bin/bash", "/bin/zsh", "/bin/sh");
  }
  for (const cand of candidates) {
    if (cand && isExecutableFn(cand, { platform, env })) {
      return cand;
    }
  }
  return "/bin/sh";
}

function resolvePosixPython3({
  platform = process.platform,
  env = process.env,
  isExecutableFn = isExecutableFile,
  findBinaryFn = findExecutableBinary,
  fsExistsSyncFn = fs.existsSync,
} = {}) {
  if (platform === "darwin") {
    const hasClt =
      fsExistsSyncFn("/Library/Developer/CommandLineTools/usr/bin/python3") ||
      fsExistsSyncFn("/Applications/Xcode.app/Contents/Developer/usr/bin/python3");
    const macCands = ["/opt/homebrew/bin/python3", "/usr/local/bin/python3"];
    for (const c of macCands) {
      if (isExecutableFn(c, { platform, env })) return c;
    }
    const found = findBinaryFn("python3", { platform, env, fallback: "" });
    if (found && isExecutableFn(found, { platform, env })) {
      if (found === "/usr/bin/python3" && !hasClt) {
        return "";
      }
      return found;
    }
    return hasClt && isExecutableFn("/usr/bin/python3", { platform, env }) ? "/usr/bin/python3" : "";
  }
  const found = findBinaryFn("python3", {
    platform,
    env,
    extraDirs: ["/usr/bin", "/usr/local/bin"],
    fallback: "",
  });
  return found && isExecutableFn(found, { platform, env }) ? found : "";
}

/** Probe the fastest working interactive terminal backend for the current OS without blocking on store stubs. */
export function resolveTerminalBackend({
  platform = process.platform,
  env = process.env,
  configDir = "",
  execFileSyncFn = execFileSync,
  isExecutableFn = isExecutableFile,
  findBinaryFn = findExecutableBinary,
  fsExistsSyncFn = fs.existsSync,
} = {}) {
  const effectiveConfigDir = configDir || getConfigDir();

  if (platform === "win32") {
    // 1. Prefer Python 3 ctypes ConPTY (verified via -c import ctypes to dodge Microsoft Store WindowsApps stub)
    const pyProbes = [
      { bin: "py", prefixArgs: ["-3"] },
      { bin: "python", prefixArgs: [] },
      { bin: "python3", prefixArgs: [] },
    ];
    for (const probe of pyProbes) {
      try {
        const out = execFileSyncFn(
          probe.bin,
          [...probe.prefixArgs, "-c", "import ctypes; print(1)"],
          { encoding: "utf8", timeout: 1000, windowsHide: true, env },
        );
        if (String(out || "").trim() === "1") {
          return {
            backend: "conpty-py",
            kind: "helper",
            command: probe.bin,
            argsFor: (cwd, cols, rows) => [
              ...probe.prefixArgs,
              WIN_PY_HELPER_PATH,
              cwd,
              String(cols),
              String(rows),
            ],
          };
        }
      } catch {
        // Try next candidate
      }
    }

    // 2. PowerShell + cached .NET C# ConPTY helper
    const psCandidates = ["pwsh.exe", "powershell.exe"];
    for (const psBin of psCandidates) {
      try {
        const out = execFileSyncFn(
          psBin,
          [
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            "if ($ExecutionContext.SessionState.LanguageMode -eq 'FullLanguage') { Write-Output 'OK' }",
          ],
          { encoding: "utf8", timeout: 1000, windowsHide: true, env },
        );
        if (String(out || "").trim() === "OK") {
          const cacheDir = path.win32.join(effectiveConfigDir, "cache");
          return {
            backend: "conpty-ps",
            kind: "helper",
            command: psBin,
            argsFor: (cwd, cols, rows) => [
              "-NoProfile",
              "-NonInteractive",
              "-ExecutionPolicy",
              "Bypass",
              "-File",
              WIN_PS_HELPER_PATH,
              cwd,
              String(cols),
              String(rows),
              cacheDir,
            ],
          };
        }
      } catch {
        // Try next candidate
      }
    }

    // 3. Degraded pure-Node piped Windows shell fallback
    const winShell =
      findBinaryFn("pwsh", { platform: "win32", env, fallback: "" }) ||
      findBinaryFn("powershell", { platform: "win32", env, fallback: "" }) ||
      env?.COMSPEC ||
      "cmd.exe";
    const isCmd = /(?:^|[\\/])cmd(?:\.exe)?$/i.test(winShell);
    return {
      backend: "pipe",
      kind: "pipe",
      command: winShell,
      argsFor: () => (isCmd ? ["/Q"] : ["-NoLogo", "-NoProfile"]),
    };
  }

  // POSIX (Linux / macOS)
  const pyBin = resolvePosixPython3({
    platform,
    env,
    isExecutableFn,
    findBinaryFn,
    fsExistsSyncFn,
  });
  if (pyBin && fsExistsSyncFn(POSIX_HELPER_PATH)) {
    return {
      backend: "pty",
      kind: "helper",
      command: pyBin,
      argsFor: (cwd, cols, rows) => [POSIX_HELPER_PATH, cwd, String(cols), String(rows)],
    };
  }

  // Degraded pure-Node piped shell fallback if Python 3 / Xcode CLT is unavailable
  const shellBin = resolvePosixShell({ platform, env, isExecutableFn, findBinaryFn });
  return {
    backend: "pipe",
    kind: "pipe",
    command: shellBin,
    argsFor: () => ["-i"],
  };
}

class PtySession {
  constructor(key, cwd, { cols = 100, rows = 30, backendSpec = null, platform = process.platform } = {}) {
    this.key = key;
    this.cwd = cwd;
    this.cols = cols;
    this.rows = rows;
    this.platform = platform;
    this.backendSpec = backendSpec || resolveTerminalBackend({ platform });
    this.backend = this.backendSpec.backend || "pty";
    this.clients = new Set();
    this.scrollback = "";
    this.exited = false;
    this.exitCode = null;
    this.lastActivity = Date.now();
    this.proc = null;
    this.rl = null;
    this.decoder = new StringDecoder("utf8");
    this.errDecoder = new StringDecoder("utf8");
    this._start();
  }

  _appendAndBroadcastOutput(chunk) {
    if (!chunk) return;
    this.scrollback += chunk;
    if (this.scrollback.length > SCROLLBACK_LIMIT_BYTES) {
      this.scrollback = this.scrollback.slice(-SCROLLBACK_LIMIT_BYTES);
    }
    this.lastActivity = Date.now();
    this._broadcast({ type: "output", data: chunk });
  }

  _start() {
    this.exited = false;
    this.exitCode = null;
    this.decoder = new StringDecoder("utf8");
    this.errDecoder = new StringDecoder("utf8");

    const cmd = this.backendSpec.command;
    const rawArgs = typeof this.backendSpec.argsFor === "function"
      ? this.backendSpec.argsFor(this.cwd, this.cols, this.rows)
      : [POSIX_HELPER_PATH, this.cwd, String(this.cols), String(this.rows)];
    const isPipe = this.backendSpec.kind === "pipe";
    const launch = buildSpawnCommand(cmd, rawArgs, { platform: this.platform });

    let child;
    try {
      child = spawn(launch.cmd, launch.args, {
        stdio: ["pipe", "pipe", "pipe"],
        ...(isPipe ? { cwd: this.cwd } : {}),
        windowsHide: launch.windowsHide,
        env: {
          ...process.env,
          TERM: process.env.TERM || "xterm-256color",
          COLORTERM: process.env.COLORTERM || "truecolor",
        },
      });
    } catch (err) {
      this.exited = true;
      this.exitCode = 1;
      const errMsg = `Terminal failed to spawn (${this.backend}): ${err?.message || "spawn failed"}`;
      queueMicrotask(() => {
        this._broadcast({ type: "error", code: 4500, error: errMsg });
      });
      return;
    }

    this.proc = child;
    let settled = false;

    child.stdin?.on("error", () => {
      // Ignore EPIPE / write-after-end when child exits mid-write
    });

    child.on("error", (err) => {
      if (this.proc !== child || settled) return;
      settled = true;
      this.exited = true;
      this.exitCode = 1;
      const errMsg = `Terminal failed to start (${this.backend}): ${err?.message || "unknown error"}`;
      this._broadcast({ type: "error", code: 4500, error: errMsg });
    });

    if (isPipe) {
      this.rl = null;
      child.stdout?.on("data", (buf) => {
        if (this.proc !== child) return;
        const text = this.decoder.write(Buffer.isBuffer(buf) ? buf : Buffer.from(buf));
        this._appendAndBroadcastOutput(text.replace(/\r?\n/g, "\r\n"));
      });
      child.stderr?.on("data", (buf) => {
        if (this.proc !== child) return;
        const text = this.errDecoder.write(Buffer.isBuffer(buf) ? buf : Buffer.from(buf));
        this._appendAndBroadcastOutput(text.replace(/\r?\n/g, "\r\n"));
      });
    } else {
      const rl = readline.createInterface({ input: child.stdout });
      this.rl = rl;

      rl.on("line", (rawLine) => {
        if (this.proc !== child) return;
        const line = rawLine.replace(/^\uFEFF/, "");
        if (!line.trim()) return;
        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          return;
        }
        if (msg.type === "output" && typeof msg.data === "string") {
          const chunk = this.decoder.write(Buffer.from(msg.data, "base64"));
          this._appendAndBroadcastOutput(chunk);
        } else if (msg.type === "exit") {
          settled = true;
          const rem = this.decoder.end();
          this._appendAndBroadcastOutput(rem);
          this.exited = true;
          this.exitCode = msg.code ?? 0;
          this._broadcast({ type: "exit", code: this.exitCode });
        }
      });
    }

    child.on("exit", (code) => {
      if (this.proc !== child) return;
      if (!this.exited) {
        settled = true;
        const rem = this.decoder.end() + (isPipe ? this.errDecoder.end() : "");
        this._appendAndBroadcastOutput(rem);
        this.exited = true;
        this.exitCode = code ?? 0;
        this._broadcast({ type: "exit", code: this.exitCode });
      }
    });
  }

  _broadcast(obj) {
    for (const ws of [...this.clients]) {
      if (!ws.closed) ws.sendJson(obj);
    }
  }

  _sendToHelper(obj) {
    if (!this.proc?.stdin || this.proc.stdin.destroyed || this.exited) return;
    try {
      this.proc.stdin.write(JSON.stringify(obj) + "\n");
    } catch {
      // Ignore write failure on closing pipe
    }
  }

  attach(ws, { cols, rows } = {}) {
    const nextCols = Number(cols);
    const nextRows = Number(rows);
    if (
      Number.isFinite(nextCols) &&
      Number.isFinite(nextRows) &&
      nextCols >= 20 &&
      nextRows >= 5 &&
      (nextCols !== this.cols || nextRows !== this.rows)
    ) {
      this.resize(Math.round(nextCols), Math.round(nextRows));
    }
    this.clients.add(ws);
    this.lastActivity = Date.now();
    ws.sendJson({
      type: "ready",
      cwd: this.cwd,
      cols: this.cols,
      rows: this.rows,
      scrollback: this.scrollback,
      exited: this.exited,
      exitCode: this.exitCode,
      backend: this.backend,
    });
  }

  detach(ws) {
    this.clients.delete(ws);
    this.lastActivity = Date.now();
  }

  write(data) {
    this.lastActivity = Date.now();
    const str = String(data || "");
    if (this.backendSpec.kind === "pipe") {
      if (this.proc?.stdin && !this.proc.stdin.destroyed && !this.exited) {
        try {
          this.proc.stdin.write(str.replace(/\r/g, "\n"));
        } catch {
          // Ignore pipe error
        }
      }
      return;
    }
    this._sendToHelper({ type: "input", data: str });
  }

  resize(cols, rows) {
    this.cols = Math.max(20, Math.min(500, Math.round(Number(cols) || 100)));
    this.rows = Math.max(5, Math.min(500, Math.round(Number(rows) || 30)));
    if (this.backendSpec.kind === "pipe") return;
    this._sendToHelper({ type: "resize", cols: this.cols, rows: this.rows });
  }

  signal(sig = "SIGINT") {
    this.lastActivity = Date.now();
    if (this.backendSpec.kind === "pipe") {
      if (this.proc && !this.exited) {
        if (sig === "SIGINT" && this.proc.stdin && !this.proc.stdin.destroyed) {
          try {
            this.proc.stdin.write("\x03\n");
          } catch {
            // Ignore
          }
        }
        if (sig !== "SIGINT") {
          killProcessTree(this.proc, sig, { platform: this.platform, forceAfterMs: 1000 });
        }
      }
      return;
    }
    this._sendToHelper({ type: "signal", sig });
  }

  clearScrollback() {
    this.scrollback = "";
  }

  restart() {
    this.kill();
    this.scrollback = "";
    this._start();
    this._broadcast({
      type: "ready",
      cwd: this.cwd,
      cols: this.cols,
      rows: this.rows,
      scrollback: "",
      exited: false,
      exitCode: null,
      backend: this.backend,
    });
  }

  kill() {
    const oldRl = this.rl;
    const oldProc = this.proc;
    this.rl = null;
    this.proc = null;
    try {
      oldRl?.close();
    } catch {
      // Ignore
    }
    if (oldProc) {
      try {
        oldProc.stdin?.end();
      } catch {
        // Ignore
      }
      if (this.backendSpec.kind === "pipe") {
        killProcessTree(oldProc, "SIGTERM", { platform: this.platform, forceAfterMs: 500 });
      } else {
        // Brief grace lets helper see stdin EOF (SIGHUP / ClosePseudoConsole) before escalating to tree-kill
        const timer = setTimeout(() => {
          if (oldProc.exitCode !== null || oldProc.signalCode !== null) return;
          killProcessTree(oldProc, "SIGTERM", { platform: this.platform, forceAfterMs: 1500 });
        }, 120);
        timer.unref?.();
        oldProc.once?.("exit", () => clearTimeout(timer));
      }
    }
  }
}

export class TerminalManager {
  constructor(opts = {}) {
    this.platform = opts.platform || process.platform;
    this.configDir = opts.configDir || getConfigDir(opts);
    this.defaultCwd = opts.defaultCwd || "";
    this.backendSpec = opts.backendSpec || null;
    this.probeBackendFn = typeof opts.probeBackendFn === "function" ? opts.probeBackendFn : null;
    this.maxTerminals = Number(opts.maxTerminals || MAX_TERMINALS);
    this.sessions = new Map();
    this.reapTimer = setInterval(() => this._reapIdle(), 5 * 60 * 1000);
    this.reapTimer.unref?.();
  }

  _getBackendSpec() {
    if (!this.backendSpec) {
      this.backendSpec = this.probeBackendFn
        ? this.probeBackendFn()
        : resolveTerminalBackend({ platform: this.platform, configDir: this.configDir });
    }
    return this.backendSpec;
  }

  _reapIdle() {
    const cutoff = Date.now() - IDLE_TIMEOUT_MS;
    for (const [key, sess] of this.sessions) {
      if (sess.clients.size === 0 && sess.lastActivity < cutoff) {
        sess.kill();
        this.sessions.delete(key);
      }
    }
  }

  _resolveValidCwd(cwd) {
    const home = os.homedir();
    const fallbackExpanded = expandHome(this.defaultCwd || home) || home;
    const fallbackCwd = isExistingDirectory(fallbackExpanded) ? fallbackExpanded : home;
    if (!cwd || typeof cwd !== "string" || !cwd.trim()) return fallbackCwd;
    const expanded = expandHome(cwd);
    return isExistingDirectory(expanded) ? expanded : fallbackCwd;
  }

  getOrCreate(cwd, opts = {}) {
    const validCwd = this._resolveValidCwd(cwd);
    const key = normalizeTerminalCwdKey(validCwd, { platform: this.platform });
    const existing = this.sessions.get(key);
    if (existing) {
      this.sessions.delete(key);
      this.sessions.set(key, existing);
      if (existing.exited) {
        existing.restart();
      }
      return existing;
    }

    if (this.sessions.size >= this.maxTerminals) {
      for (const [oldKey, oldSess] of this.sessions) {
        if (oldSess.clients.size === 0) {
          oldSess.kill();
          this.sessions.delete(oldKey);
          break;
        }
      }
    }

    if (this.sessions.size >= this.maxTerminals) {
      const err = new Error(`Maximum of ${this.maxTerminals} active terminals reached. Close an unused terminal first.`);
      err.statusCode = 429;
      err.wsCode = 4429;
      throw err;
    }

    const session = new PtySession(key, validCwd, {
      ...opts,
      platform: this.platform,
      backendSpec: opts.backendSpec || this._getBackendSpec(),
    });
    this.sessions.set(key, session);
    return session;
  }

  shutdownAll() {
    clearInterval(this.reapTimer);
    for (const sess of this.sessions.values()) {
      sess.kill();
    }
    this.sessions.clear();
  }
}
