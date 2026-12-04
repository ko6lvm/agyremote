import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  TerminalManager,
  normalizeTerminalCwdKey,
  resolveTerminalBackend,
} from "../lib/terminal.js";

async function waitFor(predicate, timeoutMs = 5000, label = "condition") {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for ${label}`);
}

function stripAnsi(text) {
  return String(text || "")
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "");
}

function collectOutput(events, fromIndex = 0) {
  return stripAnsi(
    events
      .slice(fromIndex)
      .filter((e) => e.type === "output")
      .map((e) => e.data)
      .join(""),
  );
}

test("PtySession.restart() ignores delayed exit from killed helper and keeps restarted shell alive", async () => {
  const tm = new TerminalManager();
  try {
    const sess = tm.getOrCreate(os.tmpdir(), { cols: 68, rows: 24 });
    const events = [];
    const mockWs = { closed: false, sendJson(obj) { events.push(obj); } };
    sess.attach(mockWs, { cols: 68, rows: 24 });

    await waitFor(
      () => events.some((e) => e.type === "output"),
      5000,
      "initial shell output",
    );

    const beforeRestartLen = events.length;
    sess.restart();

    await waitFor(
      () =>
        events.filter((e) => e.type === "ready").length >= 2 &&
        events.slice(beforeRestartLen).some((e) => e.type === "output"),
      5000,
      "restarted ready and shell output",
    );

    // Allow the killed helper process to finish exiting and confirm stale exit events are ignored.
    await new Promise((r) => setTimeout(r, 300));

    assert.equal(sess.exited, false);
    assert.equal(sess.exitCode, null);

    const readyEvents = events.filter((e) => e.type === "ready");
    assert.equal(readyEvents.length, 2);
    assert.equal(readyEvents[1].cols, 68);
    assert.equal(readyEvents[1].rows, 24);
    assert.equal(events.filter((e) => e.type === "exit").length, 0);

    const markerStart = events.length;
    sess.write("echo RESTART_OK_MARKER\r");
    await waitFor(
      () => /(?:^|\r|\n)RESTART_OK_MARKER(?=\r|\n)/.test(collectOutput(events, markerStart)),
      5000,
      "RESTART_OK_MARKER output",
    );

    sess.write("exit\r");
    await waitFor(
      () => events.some((e) => e.type === "exit"),
      5000,
      "clean shell exit event",
    );

    assert.equal(sess.exited, true);
    assert.equal(sess.exitCode, 0);
  } finally {
    tm.shutdownAll();
  }
});

test("PtySession supports Ctrl+C SIGINT on foreground jobs and multi-line large pastes without truncation", async () => {
  const tm = new TerminalManager();
  try {
    const sess = tm.getOrCreate(os.tmpdir(), { cols: 80, rows: 24 });
    const events = [];
    const mockWs = { closed: false, sendJson(obj) { events.push(obj); } };
    sess.attach(mockWs, { cols: 80, rows: 24 });
    await waitFor(() => events.some((e) => e.type === "output"), 5000, "initial output");

    // 1. Ctrl+C (^C to PTY line discipline) interrupts foreground sleep well before 5s elapses
    const sigStartIdx = events.length;
    const t0 = Date.now();
    sess.write("sleep 5; echo AFTER_SIGINT\r");
    await new Promise((r) => setTimeout(r, 150));
    sess.signal("SIGINT");
    sess.write("echo INTERRUPTED_NOW\r");
    await waitFor(
      () => /(?:^|\r|\n)INTERRUPTED_NOW(?=\r|\n)/.test(collectOutput(events, sigStartIdx)),
      3000,
      "INTERRUPTED_NOW after SIGINT",
    );
    assert.ok(Date.now() - t0 < 2500, "SIGINT should interrupt sleep 5 immediately");

    // 2. Large multi-line paste (> 6 KiB) writes incrementally without silent truncation
    const pasteStartIdx = events.length;
    const lines = [];
    for (let i = 0; i < 400; i++) {
      lines.push(`echo PASTE_${String(i).padStart(3, "0")}_OK`);
    }
    const bigPayload = lines.join("\r") + "\r";
    assert.ok(bigPayload.length > 6000);
    sess.write(bigPayload);
    await waitFor(() => {
      const out = collectOutput(events, pasteStartIdx);
      return out.includes("PASTE_000_OK") && out.includes("PASTE_399_OK");
    }, 6000, "multi-line paste markers 000..399");
  } finally {
    tm.shutdownAll();
  }
});

test("TerminalManager handles ENOENT errors safely, validates directories, enforces MAX_TERMINALS, and runs piped fallback", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-term-test-"));
  const filePath = path.join(tmpDir, "not-a-dir.txt");
  fs.writeFileSync(filePath, "hello", "utf8");

  const tmErr = new TerminalManager({
    maxTerminals: 2,
    probeBackendFn: () => ({
      backend: "pty",
      kind: "helper",
      command: "/nonexistent/agyremote-missing-python3",
      argsFor: () => [],
    }),
  });
  try {
    const s1 = tmErr.getOrCreate(filePath, { cols: 80, rows: 24 });
    // Non-directory path falls back to os.homedir()
    assert.equal(s1.cwd, os.homedir());
    const ev1 = [];
    s1.attach({ closed: false, sendJson(o) { ev1.push(o); } }, { cols: 80, rows: 24 });
    await waitFor(() => ev1.some((e) => e.type === "error"), 3000, "ENOENT error event");
    assert.equal(ev1.find((e) => e.type === "error")?.code, 4500);

    // Enforce hard cap when all terminal slots have active clients
    const subA = path.join(tmpDir, "a");
    fs.mkdirSync(subA);
    const s2 = tmErr.getOrCreate(subA);
    s2.attach({ closed: false, sendJson() {} });
    const subB = path.join(tmpDir, "b");
    fs.mkdirSync(subB);
    assert.throws(() => tmErr.getOrCreate(subB), (e) => e.statusCode === 429 && e.wsCode === 4429);
  } finally {
    tmErr.shutdownAll();
  }

  // Pure-Node piped fallback works cleanly even without python3 helper
  const pipeTm = new TerminalManager({
    probeBackendFn: () => ({
      backend: "pipe",
      kind: "pipe",
      command: "/bin/sh",
      argsFor: () => [],
    }),
  });
  try {
    const ps = pipeTm.getOrCreate(tmpDir);
    const events = [];
    ps.attach({ closed: false, sendJson(o) { events.push(o); } });
    assert.equal(events[0].type, "ready");
    assert.equal(events[0].backend, "pipe");
    ps.write("echo PIPE_FALLBACK_OK\rexit 0\r");
    await waitFor(
      () => collectOutput(events).includes("PIPE_FALLBACK_OK") && events.some((e) => e.type === "exit"),
      4000,
      "pipe fallback output and exit",
    );
  } finally {
    pipeTm.shutdownAll();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("resolveTerminalBackend detects Win32 ConPTY (py -> ps -> pipe) and macOS python3 without CLT stub popup", () => {
  assert.equal(normalizeTerminalCwdKey("C:\\Users\\Ryan\\", { platform: "win32" }), "c:\\users\\ryan");
  assert.equal(normalizeTerminalCwdKey("C:\\", { platform: "win32" }), "c:\\");

  const winPy = resolveTerminalBackend({
    platform: "win32",
    configDir: "C:\\cfg",
    execFileSyncFn: (bin) => {
      if (bin === "py") return "1\r\n";
      throw new Error("unexpected");
    },
  });
  assert.equal(winPy.backend, "conpty-py");

  const winPs = resolveTerminalBackend({
    platform: "win32",
    configDir: "C:\\cfg",
    execFileSyncFn: (bin) => {
      if (bin === "pwsh.exe") return "OK\r\n";
      throw new Error("no python");
    },
  });
  assert.equal(winPs.backend, "conpty-ps");
  assert.ok(winPs.argsFor("C:\\work", 100, 30).some((a) => String(a).endsWith("win_conpty_helper.ps1")));

  const winPipe = resolveTerminalBackend({
    platform: "win32",
    configDir: "C:\\cfg",
    env: { COMSPEC: "C:\\Windows\\System32\\cmd.exe" },
    execFileSyncFn: () => {
      throw new Error("blocked");
    },
    findBinaryFn: () => "",
  });
  assert.equal(winPipe.backend, "pipe");

  // macOS skips /usr/bin/python3 stub when Xcode CLT is absent to avoid GUI dialog
  const macNoClt = resolveTerminalBackend({
    platform: "darwin",
    env: { SHELL: "/bin/zsh" },
    isExecutableFn: (p) => p === "/usr/bin/python3" || p === "/bin/zsh",
    findBinaryFn: (name) => (name === "python3" ? "/usr/bin/python3" : ""),
    fsExistsSyncFn: () => false,
  });
  assert.equal(macNoClt.backend, "pipe");

  const macHomebrew = resolveTerminalBackend({
    platform: "darwin",
    isExecutableFn: (p) => p === "/opt/homebrew/bin/python3",
    findBinaryFn: () => "",
    fsExistsSyncFn: () => true,
  });
  assert.equal(macHomebrew.backend, "pty");
  assert.equal(macHomebrew.command, "/opt/homebrew/bin/python3");
});

test("pty_helper.py starts an interactive login shell matching SSH", async () => {
  const prevShell = process.env.SHELL;
  if (fs.existsSync("/bin/bash")) {
    process.env.SHELL = "/bin/bash";
  }
  const tm = new TerminalManager();
  try {
    const sess = tm.getOrCreate(os.tmpdir(), { cols: 80, rows: 24 });
    const events = [];
    const mockWs = { closed: false, sendJson(obj) { events.push(obj); } };
    sess.attach(mockWs, { cols: 80, rows: 24 });

    await waitFor(
      () => events.some((e) => e.type === "output"),
      5000,
      "initial login shell output",
    );

    const cmdStart = events.length;
    sess.write("shopt -q login_shell && echo LOGIN_SHELL_OK || echo LOGIN_SHELL_NO\r");
    sess.write("case $- in *i*) echo INTERACTIVE_OK;; esac\r");

    await waitFor(() => {
      const out = collectOutput(events, cmdStart);
      return (
        /(?:^|\r|\n)LOGIN_SHELL_OK(?=\r|\n)/.test(out) &&
        /(?:^|\r|\n)INTERACTIVE_OK(?=\r|\n)/.test(out)
      );
    }, 5000, "LOGIN_SHELL_OK and INTERACTIVE_OK output");
  } finally {
    if (prevShell === undefined) delete process.env.SHELL;
    else process.env.SHELL = prevShell;
    tm.shutdownAll();
  }
});

test("Windows ConPTY helpers satisfy .NET Framework 4.x and Job Object safety constraints", () => {
  const psSrc = fs.readFileSync(
    path.join(path.dirname(new URL(import.meta.url).pathname), "..", "lib", "win_conpty_helper.ps1"),
    "utf8",
  );
  assert.equal(psSrc.includes("ArraySegment<byte>"), false);
  assert.ok(psSrc.includes("Buffer.BlockCopy"));
  assert.ok(psSrc.includes('"AgyRemote.WinConPtyBridge" -as [type]'));

  const pySrc = fs.readFileSync(
    path.join(path.dirname(new URL(import.meta.url).pathname), "..", "lib", "win_conpty_helper.py"),
    "utf8",
  );
  assert.ok(pySrc.includes("CREATE_SUSPENDED"));
  assert.ok(pySrc.includes("ResumeThread"));
  assert.ok(pySrc.includes("hpcon_lock"));
});
