import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { TranscriptWatcher } from "../lib/transcript_watcher.js";

test("TranscriptWatcher emits disk_update when transcript_full.jsonl appends a new turn and cleans up on unsubscribe", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-watch-test-"));
  const sid = "watch-sess-1";
  const logsDir = path.join(root, "brain", sid, ".system_generated", "logs");
  fs.mkdirSync(logsDir, { recursive: true });
  const logFile = path.join(logsDir, "transcript_full.jsonl");
  fs.writeFileSync(
    logFile,
    JSON.stringify({
      step_index: 0,
      type: "USER_INPUT",
      content: "<USER_REQUEST>\nInitial turn\n</USER_REQUEST>",
    }) + "\n",
  );

  const watcher = new TranscriptWatcher({ debounceMs: 40, pollMs: 120, geminiRoot: root });
  try {
    const updatePromise = new Promise((resolve) => {
      watcher.once("disk_update", (evt) => resolve(evt));
    });

    watcher.subscribe(sid, "/repo");

    // Append a new PLANNER_RESPONSE from an external CLI process
    setTimeout(() => {
      fs.appendFileSync(
        logFile,
        JSON.stringify({
          step_index: 1,
          type: "PLANNER_RESPONSE",
          model: "claude-sonnet-5-5-low",
          input_tokens: 1000,
          output_tokens: 42,
          content: "Appended live from CLI.",
        }) + "\n",
      );
    }, 60);

    const evt = await Promise.race([
      updatePromise,
      new Promise((_, rej) => setTimeout(() => rej(new Error("Timed out waiting for disk_update")), 2500)),
    ]);
    assert.equal(evt.sessionId, sid);
    assert.equal(evt.page.lastModelId, "claude-sonnet-5-5-low");
    assert.equal(evt.page.messages.length, 2);
    assert.equal(evt.page.messages[1].blocks[0].markdown, "Appended live from CLI.");

    watcher.unsubscribe(sid);
    assert.equal(watcher.entries.size, 0);
  } finally {
    watcher.closeAll();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
