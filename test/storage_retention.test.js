import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ChatMetaStore } from "../lib/chat_meta.js";
import { StateStore } from "../lib/state_store.js";
import {
  applyAutoArchive,
  inspectStorageUsage,
  previewStorageCleanup,
  runConversationCompact,
  runStorageCleanup,
} from "../lib/storage_retention.js";

function makeTempFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-storage-"));
  const homeDir = path.join(root, "home");
  const geminiRoot = path.join(homeDir, ".gemini", "antigravity-cli");
  const projectsDir = path.join(homeDir, ".gemini", "config", "projects");
  const configDir = path.join(homeDir, ".config", "agyremote");
  fs.mkdirSync(path.join(geminiRoot, "conversations"), { recursive: true });
  fs.mkdirSync(path.join(geminiRoot, "brain"), { recursive: true });
  fs.mkdirSync(projectsDir, { recursive: true });
  fs.mkdirSync(configDir, { recursive: true });
  return { root, homeDir, geminiRoot, projectsDir, configDir };
}

function writeSizedFile(filePath, contentOrBytes, mtimeMs = null) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  if (typeof contentOrBytes === "number") {
    fs.writeFileSync(filePath, Buffer.alloc(contentOrBytes, "x"));
  } else {
    fs.writeFileSync(filePath, contentOrBytes, "utf8");
  }
  if (mtimeMs !== null) {
    const dt = new Date(mtimeMs);
    fs.utimesSync(filePath, dt, dt);
  }
}

test("inspectStorageUsage accounts conversations, brain breakdown, projects, state.sqlite and ignores symlinks", (t) => {
  const fx = makeTempFixture();
  t.after(() => fs.rmSync(fx.root, { recursive: true, force: true }));

  const externalSecret = path.join(fx.root, "external-secret");
  writeSizedFile(path.join(externalSecret, "huge.bin"), 4096);

  writeSizedFile(path.join(fx.geminiRoot, "conversations", "cid-1.db"), 1000);
  writeSizedFile(path.join(fx.geminiRoot, "conversations", "cid-1.db-wal"), 250);
  writeSizedFile(path.join(fx.geminiRoot, "conversations", "cid-2.db"), 500);
  fs.symlinkSync(path.join(externalSecret, "huge.bin"), path.join(fx.geminiRoot, "conversations", "link.db"));

  writeSizedFile(path.join(fx.geminiRoot, "brain", "cid-1", "scratch", "tmp.txt"), 300);
  writeSizedFile(path.join(fx.geminiRoot, "brain", "cid-1", ".system_generated", "logs", "transcript.jsonl"), 700);
  writeSizedFile(path.join(fx.geminiRoot, "brain", "cid-1", "walkthrough.md"), 120);
  fs.symlinkSync(externalSecret, path.join(fx.geminiRoot, "brain", "cid-1", "scratch", "escape-link"));

  writeSizedFile(path.join(fx.projectsDir, "proj-a", ".project_id"), "proj-a");

  const stateStore = new StateStore({ configDir: fx.configDir });
  t.after(() => stateStore.close());

  const stats = inspectStorageUsage({
    geminiRoot: fx.geminiRoot,
    projectsDir: fx.projectsDir,
    configDir: fx.configDir,
    stateStore,
  });

  assert.equal(stats.conversationCount, 2);
  assert.equal(stats.conversationsBytes, 1750);
  assert.equal(stats.brainScratchBytes, 300);
  assert.equal(stats.brainLogsBytes, 700);
  assert.equal(stats.brainOtherBytes, 120);
  assert.equal(stats.brainTotalBytes, 1120);
  assert.equal(stats.projectsBytes, Buffer.byteLength("proj-a", "utf8"));
  assert.ok(stats.stateDbBytes > 0);
  assert.equal(
    stats.totalBytes,
    stats.conversationsBytes + stats.brainTotalBytes + stats.projectsBytes + stats.stateDbBytes,
  );
  assert.ok(stats.ledger);
  assert.equal(stats.ledger.totalTranscripts, 0);
});

test("scratch cleanup respects busy/loaded guards and blocks symlink escapes", async (t) => {
  const fx = makeTempFixture();
  t.after(() => fs.rmSync(fx.root, { recursive: true, force: true }));

  const nowMs = Date.UTC(2026, 5, 1, 12, 0, 0);
  const oldMs = nowMs - 40 * 86_400_000;
  const freshMs = nowMs - 2 * 86_400_000;

  const externalTarget = path.join(fx.root, "outside-keep");
  writeSizedFile(path.join(externalTarget, "keep.txt"), "do-not-delete");

  // Eligible old idle scratch
  const oldScratchDir = path.join(fx.geminiRoot, "brain", "cid-old", "scratch");
  writeSizedFile(path.join(oldScratchDir, "note.txt"), 512, oldMs);
  fs.utimesSync(oldScratchDir, new Date(oldMs), new Date(oldMs));

  // Recent scratch (should not qualify)
  const freshScratchDir = path.join(fx.geminiRoot, "brain", "cid-fresh", "scratch");
  writeSizedFile(path.join(freshScratchDir, "note.txt"), 512, freshMs);
  fs.utimesSync(freshScratchDir, new Date(freshMs), new Date(freshMs));

  // Busy scratch (even though old)
  const busyScratchDir = path.join(fx.geminiRoot, "brain", "cid-busy", "scratch");
  writeSizedFile(path.join(busyScratchDir, "note.txt"), 512, oldMs);
  fs.utimesSync(busyScratchDir, new Date(oldMs), new Date(oldMs));

  // Loaded scratch (even though old)
  const loadedScratchDir = path.join(fx.geminiRoot, "brain", "cid-loaded", "scratch");
  writeSizedFile(path.join(loadedScratchDir, "note.txt"), 512, oldMs);
  fs.utimesSync(loadedScratchDir, new Date(oldMs), new Date(oldMs));

  // Symlinked scratch pointing outside brain/
  fs.mkdirSync(path.join(fx.geminiRoot, "brain", "cid-symlink"), { recursive: true });
  fs.symlinkSync(externalTarget, path.join(fx.geminiRoot, "brain", "cid-symlink", "scratch"));

  const preview = previewStorageCleanup({
    geminiRoot: fx.geminiRoot,
    projectsDir: fx.projectsDir,
    configDir: fx.configDir,
    config: { scratchRetentionDays: 14, chatCleanRetentionDays: 0 },
    busySessionIds: ["cid-busy"],
    loadedSessionIds: ["cid-loaded"],
    nowMs,
  });

  assert.deepEqual(
    preview.scratchCandidates.map((c) => c.sessionId),
    ["cid-old"],
  );
  assert.equal(preview.estimatedReclaimBytes, 512);
  assert.ok(preview.skippedBusy.some((b) => b.sessionId === "cid-busy"));
  assert.ok(preview.skippedBusy.some((b) => b.sessionId === "cid-loaded"));

  const res = await runStorageCleanup({
    geminiRoot: fx.geminiRoot,
    projectsDir: fx.projectsDir,
    configDir: fx.configDir,
    config: { scratchRetentionDays: 14, chatCleanRetentionDays: 0 },
    busySessionIds: ["cid-busy"],
    loadedSessionIds: ["cid-loaded"],
    nowMs,
    options: { dryRun: false },
  });

  assert.equal(res.dryRun, false);
  assert.deepEqual(res.removedScratch, [{ sessionId: "cid-old", bytes: 512 }]);
  assert.equal(fs.existsSync(oldScratchDir), false);
  assert.equal(fs.existsSync(freshScratchDir), true);
  assert.equal(fs.existsSync(busyScratchDir), true);
  assert.equal(fs.existsSync(loadedScratchDir), true);
  assert.equal(fs.existsSync(path.join(externalTarget, "keep.txt")), true);
});

test("runStorageCleanup enforces mandatory ledger pre-flight guard, protectUnarchived, chunking, and OpenCode delete", async (t) => {
  const fx = makeTempFixture();
  t.after(() => fs.rmSync(fx.root, { recursive: true, force: true }));

  const nowMs = Date.UTC(2026, 5, 1, 12, 0, 0);
  const oldIso = new Date(nowMs - 90 * 86_400_000).toISOString();

  const stateStore = new StateStore({ configDir: fx.configDir });
  t.after(() => stateStore.close());
  const chatMetaStore = new ChatMetaStore({ configDir: fx.configDir, stateStore });

  // Build 45 archived Agy sessions (> MAX_CLEAN_CHUNK 40):
  // - agy-uncommitted has disk transcript logs WITHOUT being committed in state.sqlite
  // - agy-0..agy-43 are committed in state.sqlite
  // - agy-unarchived is old but NOT archived -> protected when protectUnarchivedOnClean is true
  // - oc-1 is archived OpenCode
  const sessions = [];
  const createAgySession = (cid, { archived = true, commit = true, loaded = false } = {}) => {
    writeSizedFile(path.join(fx.geminiRoot, "conversations", `${cid}.db`), 2048);
    writeSizedFile(
      path.join(fx.geminiRoot, "brain", cid, ".system_generated", "logs", "transcript.jsonl"),
      '{"type":"assistant"}\n',
    );
    if (archived) {
      chatMetaStore.update(cid, { archived: true });
    }
    if (commit) {
      stateStore.upsertUsageBatch({
        nodeId: "local",
        upsertedTranscripts: [
          {
            cid,
            provider: "agy",
            steps: [{ timestamp: oldIso, model: "gemini-3-flash", inputTokens: 10, outputTokens: 5 }],
          },
        ],
      });
    }
    sessions.push({
      sessionId: cid,
      provider: "agy",
      updatedAt: oldIso,
      archived,
      busy: false,
      ...(loaded ? { loaded: true } : {}),
    });
  };

  createAgySession("agy-uncommitted", { archived: true, commit: false });
  createAgySession("agy-unarchived", { archived: false, commit: true });
  for (let i = 0; i < 44; i++) {
    createAgySession(`agy-${String(i).padStart(2, "0")}`, { archived: true, commit: true, loaded: i === 0 });
  }
  chatMetaStore.update("oc-1", { archived: true });
  sessions.push({
    sessionId: "oc-1",
    provider: "opencode",
    updatedAt: oldIso,
    archived: true,
    busy: false,
  });

  const execCalls = [];
  const closed = [];
  const deletedOpenCode = [];
  let refreshCount = 0;

  const mockExecFile = async (bin, args) => {
    execCalls.push({ bin, args });
    return { stdout: "cleaned", stderr: "" };
  };
  const mockRegistry = {
    closeSession: async (sid, provider) => {
      closed.push({ sid, provider });
    },
    deleteSession: async (sid, provider) => {
      deletedOpenCode.push({ sid, provider });
      return { ok: true };
    },
  };
  // Note: mock usageStore refresh DOES NOT commit "agy-uncommitted" so we test pre-flight blocking!
  const mockUsageStore = {
    refresh: async () => {
      refreshCount += 1;
    },
  };

  const dryPreview = await runStorageCleanup({
    geminiRoot: fx.geminiRoot,
    projectsDir: fx.projectsDir,
    configDir: fx.configDir,
    config: { chatCleanRetentionDays: 30, protectUnarchivedOnClean: true, scratchRetentionDays: 0 },
    stateStore,
    usageStore: mockUsageStore,
    registry: mockRegistry,
    sessions,
    chatMetaStore,
    loadedSessionIds: ["agy-00"],
    agyBin: "/usr/local/bin/agy",
    execFileFn: mockExecFile,
    nowMs,
    options: { dryRun: true },
  });
  assert.equal(dryPreview.dryRun, true);
  assert.equal(execCalls.length, 0);
  assert.equal(dryPreview.skippedProtected.length, 1);
  assert.equal(dryPreview.skippedProtected[0].sessionId, "agy-unarchived");

  const execRes = await runStorageCleanup({
    geminiRoot: fx.geminiRoot,
    projectsDir: fx.projectsDir,
    configDir: fx.configDir,
    config: { chatCleanRetentionDays: 30, protectUnarchivedOnClean: true, scratchRetentionDays: 0 },
    stateStore,
    usageStore: mockUsageStore,
    registry: mockRegistry,
    sessions,
    chatMetaStore,
    loadedSessionIds: ["agy-00"],
    agyBin: "/usr/local/bin/agy",
    execFileFn: mockExecFile,
    nowMs,
    options: { dryRun: false },
  });

  assert.equal(execRes.dryRun, false);
  assert.equal(refreshCount, 2); // pre-flight + post-cleanup
  assert.deepEqual(execRes.skippedUncommitted, [{ sessionId: "agy-uncommitted", reason: "uncommitted_transcript" }]);
  assert.equal(execRes.deletedAgy.length, 44);
  assert.ok(!execRes.deletedAgy.includes("agy-uncommitted"));
  assert.deepEqual(execRes.deletedOpencode, ["oc-1"]);
  assert.deepEqual(closed, [{ sid: "agy-00", provider: "agy" }]);
  assert.deepEqual(deletedOpenCode, [{ sid: "oc-1", provider: "opencode" }]);

  // 44 verified IDs chunked into batches of <= 40: [40 IDs, 4 IDs]
  assert.equal(execCalls.length, 2);
  assert.equal(execCalls[0].bin, "/usr/local/bin/agy");
  assert.deepEqual(execCalls[0].args.slice(0, 3), ["conversations", "clean", "--yes"]);
  assert.equal(execCalls[0].args.length, 43);
  assert.equal(execCalls[1].args.length, 7);

  // Without stateStore, conversation deletion is completely refused
  const noLedgerCalls = [];
  const blockedRes = await runStorageCleanup({
    geminiRoot: fx.geminiRoot,
    projectsDir: fx.projectsDir,
    configDir: fx.configDir,
    config: { chatCleanRetentionDays: 30, protectUnarchivedOnClean: false },
    stateStore: null,
    sessions: [sessions[0]],
    execFileFn: async (bin, args) => {
      noLedgerCalls.push({ bin, args });
      return { stdout: "", stderr: "" };
    },
    nowMs,
    options: { dryRun: false },
  });
  assert.equal(noLedgerCalls.length, 0);
  assert.equal(blockedRes.skippedUncommitted[0].reason, "missing_state_store");
});

test("runConversationCompact and applyAutoArchive invoke sanctioned flags and skip busy sessions", async (t) => {
  const fx = makeTempFixture();
  t.after(() => fs.rmSync(fx.root, { recursive: true, force: true }));

  const compactCalls = [];
  const dryCompact = await runConversationCompact({
    agyBin: "/bin/agy",
    dryRun: true,
    deleteBackups: true,
    execFileFn: async (bin, args) => {
      compactCalls.push({ bin, args });
      return { stdout: "1.6 GB reclaimable", stderr: "" };
    },
  });
  assert.deepEqual(dryCompact.args, ["conversations", "compact", "--dry-run"]);

  const realCompact = await runConversationCompact({
    agyBin: "/bin/agy",
    dryRun: false,
    deleteBackups: true,
    execFileFn: async (bin, args) => {
      compactCalls.push({ bin, args });
      return { stdout: "compacted", stderr: "" };
    },
  });
  assert.deepEqual(realCompact.args, ["conversations", "compact", "--yes", "--delete-backups"]);
  assert.equal(compactCalls.length, 2);

  const stateStore = new StateStore({ configDir: fx.configDir });
  t.after(() => stateStore.close());
  const chatMetaStore = new ChatMetaStore({ configDir: fx.configDir, stateStore });

  const nowMs = Date.UTC(2026, 5, 1, 12, 0, 0);
  const oldIso = new Date(nowMs - 45 * 86_400_000).toISOString();
  const newIso = new Date(nowMs - 5 * 86_400_000).toISOString();

  const archived = applyAutoArchive({
    autoArchiveDays: 30,
    nowMs,
    chatMetaStore,
    busySessionIds: ["s-old-busy"],
    sessions: [
      { sessionId: "s-old-idle", updatedAt: oldIso, archived: false, busy: false },
      { sessionId: "s-old-busy", updatedAt: oldIso, archived: false, busy: true },
      { sessionId: "s-old-done", updatedAt: oldIso, archived: true, busy: false },
      { sessionId: "s-new-idle", updatedAt: newIso, archived: false, busy: false },
    ],
  });
  assert.deepEqual(archived.archivedSessionIds, ["s-old-idle"]);
  assert.equal(chatMetaStore.get("s-old-idle").archived, true);
  assert.equal(chatMetaStore.get("s-old-busy").archived, false);
});
