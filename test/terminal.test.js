import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import { TerminalManager } from "../lib/terminal.js";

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
