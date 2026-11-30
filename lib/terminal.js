import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { StringDecoder } from "node:string_decoder";
import { fileURLToPath } from "node:url";
import { expandHome } from "./config.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HELPER_PATH = path.join(__dirname, "pty_helper.py");
const MAX_TERMINALS = 4;
const SCROLLBACK_LIMIT_BYTES = 64 * 1024;
const IDLE_TIMEOUT_MS = 30 * 60 * 1000;

class PtySession {
  constructor(key, cwd, { cols = 100, rows = 30 } = {}) {
    this.key = key;
    this.cwd = cwd;
    this.cols = cols;
    this.rows = rows;
    this.clients = new Set();
    this.scrollback = "";
    this.exited = false;
    this.exitCode = null;
    this.lastActivity = Date.now();
    this.proc = null;
    this.rl = null;
    this.decoder = new StringDecoder("utf8");
    this._start();
  }

  _start() {
    this.exited = false;
    this.exitCode = null;
    this.decoder = new StringDecoder("utf8");
    const child = spawn("python3", [HELPER_PATH, this.cwd, String(this.cols), String(this.rows)], {
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env },
    });
    this.proc = child;
    const rl = readline.createInterface({ input: child.stdout });
    this.rl = rl;

    rl.on("line", (line) => {
      if (this.proc !== child) return;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        return;
      }
      if (msg.type === "output" && typeof msg.data === "string") {
        const chunk = this.decoder.write(Buffer.from(msg.data, "base64"));
        if (!chunk) return;
        this.scrollback += chunk;
        if (this.scrollback.length > SCROLLBACK_LIMIT_BYTES) {
          this.scrollback = this.scrollback.slice(-SCROLLBACK_LIMIT_BYTES);
        }
        this.lastActivity = Date.now();
        this._broadcast({ type: "output", data: chunk });
      } else if (msg.type === "exit") {
        const rem = this.decoder.end();
        if (rem) {
          this.scrollback += rem;
          if (this.scrollback.length > SCROLLBACK_LIMIT_BYTES) {
            this.scrollback = this.scrollback.slice(-SCROLLBACK_LIMIT_BYTES);
          }
          this._broadcast({ type: "output", data: rem });
        }
        this.exited = true;
        this.exitCode = msg.code ?? 0;
        this._broadcast({ type: "exit", code: this.exitCode });
      }
    });

    child.on("exit", (code) => {
      if (this.proc !== child) return;
      if (!this.exited) {
        const rem = this.decoder.end();
        if (rem) {
          this.scrollback += rem;
          if (this.scrollback.length > SCROLLBACK_LIMIT_BYTES) {
            this.scrollback = this.scrollback.slice(-SCROLLBACK_LIMIT_BYTES);
          }
          this._broadcast({ type: "output", data: rem });
        }
        this.exited = true;
        this.exitCode = code ?? 0;
        this._broadcast({ type: "exit", code: this.exitCode });
      }
    });
  }

  _broadcast(obj) {
    for (const ws of this.clients) {
      if (!ws.closed) ws.sendJson(obj);
    }
  }

  _sendToHelper(obj) {
    if (!this.proc?.stdin || this.proc.stdin.destroyed || this.exited) return;
    this.proc.stdin.write(JSON.stringify(obj) + "\n");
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
    });
  }

  detach(ws) {
    this.clients.delete(ws);
    this.lastActivity = Date.now();
  }

  write(data) {
    this.lastActivity = Date.now();
    this._sendToHelper({ type: "input", data: String(data || "") });
  }

  resize(cols, rows) {
    this.cols = cols;
    this.rows = rows;
    this._sendToHelper({ type: "resize", cols, rows });
  }

  signal(sig = "SIGINT") {
    this.lastActivity = Date.now();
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
        oldProc.kill("SIGTERM");
      } catch {
        // Ignore
      }
    }
  }
}

export class TerminalManager {
  constructor() {
    this.sessions = new Map();
    this.reapTimer = setInterval(() => this._reapIdle(), 5 * 60 * 1000);
    this.reapTimer.unref?.();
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

  getOrCreate(cwd, opts = {}) {
    const expanded = expandHome(cwd || process.cwd());
    const validCwd = fs.existsSync(expanded) ? expanded : process.cwd();
    const existing = this.sessions.get(validCwd);
    if (existing) {
      this.sessions.delete(validCwd);
      this.sessions.set(validCwd, existing);
      if (existing.exited) {
        existing.restart();
      }
      return existing;
    }

    if (this.sessions.size >= MAX_TERMINALS) {
      for (const [oldKey, oldSess] of this.sessions) {
        if (oldSess.clients.size === 0) {
          oldSess.kill();
          this.sessions.delete(oldKey);
          break;
        }
      }
    }

    const session = new PtySession(validCwd, validCwd, opts);
    this.sessions.set(validCwd, session);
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
