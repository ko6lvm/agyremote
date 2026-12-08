import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { AuthStore, COOKIE_NAME } from "../lib/auth.js";
import { createAppServer } from "../server.js";

function makeTempApiFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-proj-api-"));
  const homeDir = path.join(root, "home");
  const configDir = path.join(homeDir, ".config", "agyremote");
  const geminiRoot = path.join(homeDir, ".gemini", "antigravity-cli");
  const projectsDir = path.join(homeDir, ".gemini", "config", "projects");
  fs.mkdirSync(configDir, { recursive: true });
  fs.mkdirSync(path.join(geminiRoot, "conversations"), { recursive: true });
  fs.mkdirSync(path.join(geminiRoot, "brain"), { recursive: true });
  fs.mkdirSync(projectsDir, { recursive: true });
  return { root, homeDir, configDir, geminiRoot, projectsDir };
}

function writeTranscript(geminiRoot, cid, tsIso, tokens = 100) {
  const logsDir = path.join(geminiRoot, "brain", cid, ".system_generated", "logs");
  fs.mkdirSync(logsDir, { recursive: true });
  const rows = [
    { step_index: 0, type: "USER_INPUT", created_at: tsIso, content: "hi" },
    {
      step_index: 1,
      type: "PLANNER_RESPONSE",
      created_at: tsIso,
      model: "gemini-4-neon-xhigh",
      input_tokens: tokens,
      cache_read_tokens: 0,
      output_tokens: 25,
    },
  ];
  fs.writeFileSync(
    path.join(logsDir, "transcript.jsonl"),
    rows.map((r) => JSON.stringify(r)).join("\n") + "\n",
    "utf8",
  );
  fs.writeFileSync(path.join(geminiRoot, "conversations", `${cid}.db`), Buffer.alloc(1024, "d"));
}

function createFakeAcp(sessions = []) {
  const state = {
    sessions: sessions.map((s) => ({ ...s })),
    closed: [],
    deleted: [],
  };
  const bridge = new EventEmitter();
  Object.assign(bridge, {
    connected: true,
    loadedSessions: new Map(),
    getStatus: () => ({ connected: true, running: true }),
    getLoadedSession: (id) => bridge.loadedSessions.get(id) || null,
    listSessions: async () => state.sessions.map((s) => ({ ...s })),
    setSessionLocalTitle: () => {},
    hasBusySessions: () => state.sessions.some((s) => s.busy),
    closeSession: async (id) => {
      state.closed.push(id);
      bridge.loadedSessions.delete(id);
    },
    deleteSession: async (id) => {
      state.deleted.push(id);
      state.sessions = state.sessions.filter((s) => s.sessionId !== id);
      return { ok: true, sessionId: id };
    },
    shutdown: async () => {},
  });
  return { bridge, state };
}

test("explicit projects, folder browser, move/merge, storage cleanup/compact, and ledger snapshot/purge APIs work end to end", async (t) => {
  const fx = makeTempApiFixture();
  const repoExisting = path.join(fx.homeDir, "code", "existing-repo");
  const repoTarget = path.join(fx.homeDir, "code", "merge-target");
  const outsideDir = path.join(fx.root, "outside-home");
  fs.mkdirSync(path.join(repoExisting, ".git"), { recursive: true });
  fs.mkdirSync(repoTarget, { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });

  const tsRecent = new Date(Date.now() - 2 * 3600_000).toISOString();
  const tsOld = new Date(Date.now() - 90 * 86_400_000).toISOString();
  writeTranscript(fx.geminiRoot, "cid-live-1", tsRecent, 200);
  writeTranscript(fx.geminiRoot, "cid-old-1", tsOld, 400);
  const scratchOldDir = path.join(fx.geminiRoot, "brain", "cid-old-1", "scratch");
  fs.mkdirSync(scratchOldDir, { recursive: true });
  fs.writeFileSync(path.join(scratchOldDir, "tmp.txt"), Buffer.alloc(600, "s"));
  const oldDate = new Date(Date.now() - 90 * 86_400_000);
  fs.utimesSync(path.join(scratchOldDir, "tmp.txt"), oldDate, oldDate);
  fs.utimesSync(scratchOldDir, oldDate, oldDate);

  // Also seed conversation_summaries.db so AntigravityProjectStore discovers proj-ext
  const db = new DatabaseSync(path.join(fx.geminiRoot, "conversation_summaries.db"));
  db.exec(`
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
  db.prepare(
    "INSERT INTO conversation_summaries (conversation_id, title, parent_conversation_id, agent_name, workspace_uris, project_id) VALUES (?, ?, '', '', ?, ?)",
  ).run("cid-old-1", "Old Work", pathToFileURL(repoExisting).href, "proj-ext");
  db.close();

  const auth = new AuthStore({ configDir: fx.configDir, defaultPassword: "admin" });
  const { token } = auth.createSession({ clientLabel: "test" });
  const execCalls = [];
  const fakeAcp = createFakeAcp([
    {
      sessionId: "cid-live-1",
      provider: "agy",
      title: "Live Work",
      cwd: repoExisting,
      updatedAt: tsRecent,
    },
    {
      sessionId: "cid-old-1",
      provider: "agy",
      title: "Old Work",
      cwd: repoExisting,
      updatedAt: tsOld,
    },
  ]);

  const app = createAppServer({
    host: "127.0.0.1",
    port: 0,
    configDir: fx.configDir,
    homeDir: fx.homeDir,
    geminiRoot: fx.geminiRoot,
    projectsDir: fx.projectsDir,
    auth,
    acpBridge: fakeAcp.bridge,
    transcriptWatcher: Object.assign(new EventEmitter(), { watch() {}, unwatch() {}, closeAll() {} }),
    swarmWatcher: Object.assign(new EventEmitter(), { watch() {}, unwatch() {}, checkNow() {}, closeAll() {} }),
    terminalManager: { shutdownAll() {} },
    disableBootSnapshot: true,
    disableRetentionTimer: true,
    execFileFn: async (bin, args) => {
      execCalls.push({ bin, args });
      if (args[1] === "clean") {
        for (const id of args.slice(3)) {
          fs.rmSync(path.join(fx.geminiRoot, "conversations", `${id}.db`), { force: true });
          fs.rmSync(path.join(fx.geminiRoot, "brain", id), { recursive: true, force: true });
        }
      }
      return { stdout: "ok", stderr: "" };
    },
  });

  t.after(async () => {
    await app.shutdown();
    fs.rmSync(fx.root, { recursive: true, force: true });
  });

  await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  const { port } = app.server.address();
  const base = `http://127.0.0.1:${port}`;
  const headers = {
    "Content-Type": "application/json",
    Origin: base,
    Cookie: `${COOKIE_NAME}=${token}`,
  };

  // 1. Folder browser lists homeDir subdirectories, flags git repos, and blocks outside-home & ~/.gemini
  const browseRoot = await fetch(`${base}/api/fs/browse`, { headers }).then((r) => r.json());
  assert.ok(browseRoot.dirs.some((d) => d.name === "code"));
  assert.equal(browseRoot.dirs.some((d) => d.name === ".gemini"), false);

  const browseCode = await fetch(`${base}/api/fs/browse?path=${encodeURIComponent("~/code")}`, { headers }).then((r) => r.json());
  assert.equal(browseCode.dirs.find((d) => d.name === "existing-repo")?.hasGit, true);

  const browseBad = await fetch(`${base}/api/fs/browse?path=${encodeURIComponent(outsideDir)}`, { headers });
  assert.equal(browseBad.status, 403);

  // 2. Register existing folder + create new folder via /api/projects
  const addExistingRes = await fetch(`${base}/api/projects`, {
    method: "POST",
    headers,
    body: JSON.stringify({ mode: "existing", path: repoTarget, name: "Merge Target" }),
  });
  assert.equal(addExistingRes.status, 201);
  const targetProj = (await addExistingRes.json()).project;

  const createProjRes = await fetch(`${base}/api/projects`, {
    method: "POST",
    headers,
    body: JSON.stringify({ mode: "create", parentDir: "~/code", name: "created-proj", initGit: false }),
  });
  assert.equal(createProjRes.status, 201);
  const createdProj = (await createProjRes.json()).project;
  assert.equal(fs.statSync(path.join(fx.homeDir, "code", "created-proj")).isDirectory(), true);

  // Register a third project outside ~/Projects to verify rename, move, merge
  const addExisting2 = await fetch(`${base}/api/projects`, {
    method: "POST",
    headers,
    body: JSON.stringify({ mode: "existing", path: repoExisting, name: "Existing Source" }),
  });
  const sourceProj = (await addExisting2.json()).project;

  // Rename created project
  const renameRes = await fetch(`${base}/api/projects/${encodeURIComponent(createdProj.id)}`, {
    method: "PATCH",
    headers,
    body: JSON.stringify({ name: "Renamed Proj" }),
  });
  assert.equal(renameRes.status, 200);
  assert.equal((await renameRes.json()).project.name, "Renamed Proj");

  // Move live chat across projects preserving real fs cwd
  const moveRes = await fetch(`${base}/api/sessions/cid-live-1/meta`, {
    method: "PATCH",
    headers,
    body: JSON.stringify({ projectId: createdProj.id }),
  });
  assert.equal(moveRes.status, 200);
  const sessList = await fetch(`${base}/api/sessions`, { headers }).then((r) => r.json());
  const movedLive = sessList.sessions.find((s) => s.sessionId === "cid-live-1");
  assert.equal(movedLive.projectId, createdProj.id);
  assert.equal(movedLive.projectName, "Renamed Proj");
  assert.equal(movedLive.cwd, repoExisting);

  // Invalid project move fails cleanly
  const badMove = await fetch(`${base}/api/sessions/cid-live-1/meta`, {
    method: "PATCH",
    headers,
    body: JSON.stringify({ projectId: "does-not-exist" }),
  });
  assert.equal(badMove.status, 400);

  // 3. Usage snapshot commits ledger & DELETE /api/usage/ledger protects live transcripts
  const snapRes = await fetch(`${base}/api/usage/snapshot`, { method: "POST", headers });
  assert.equal(snapRes.status, 200);
  const snapJson = await snapRes.json();
  assert.equal(snapJson.ledger.totalTranscripts, 2);
  assert.equal(snapJson.ledger.liveTranscripts, 2);

  // Merge createdProj into targetProj -> live moved chat follows targetProj
  const mergeRes = await fetch(`${base}/api/projects/merge`, {
    method: "POST",
    headers,
    body: JSON.stringify({ sourceIds: [createdProj.id], targetId: targetProj.id }),
  });
  assert.equal(mergeRes.status, 200);
  const sessAfterMerge = await fetch(`${base}/api/sessions`, { headers }).then((r) => r.json());
  assert.equal(sessAfterMerge.sessions.find((s) => s.sessionId === "cid-live-1")?.projectId, targetProj.id);

  // Cross-device merge blocked when source is live, allowed once retired & hidden
  app.stateStore.registerProject({
    id: "remote-deleted-proj",
    nodeId: "mac",
    nodeLabel: "Mac",
    name: "Remote Proj",
    workspacePaths: ["/Users/x/r"],
    source: "usage",
  });
  const blockedCrossMerge = await fetch(`${base}/api/projects/merge`, {
    method: "POST",
    headers,
    body: JSON.stringify({ sourceIds: ["remote-deleted-proj"], targetId: targetProj.id }),
  });
  assert.equal(blockedCrossMerge.status, 400);
  app.stateStore.removeProject("remote-deleted-proj", { markDeletedOnDisk: true });
  const allowedCrossMerge = await fetch(`${base}/api/projects/merge`, {
    method: "POST",
    headers,
    body: JSON.stringify({ sourceIds: ["remote-deleted-proj"], targetId: targetProj.id }),
  });
  assert.equal(allowedCrossMerge.status, 200);

  // 4. Storage stats, preview, live cleanup (archives & deletes cid-old-1 while keeping usage!) & compact
  const statsRes = await fetch(`${base}/api/storage/stats`, { headers }).then((r) => r.json());
  assert.equal(statsRes.conversationCount, 2);
  assert.equal(statsRes.brainScratchBytes, 600);

  await fetch(`${base}/api/sessions/cid-old-1/meta`, {
    method: "PATCH",
    headers,
    body: JSON.stringify({ archived: true }),
  });

  const cleanPreview = await fetch(`${base}/api/storage/cleanup`, {
    method: "POST",
    headers,
    body: JSON.stringify({ dryRun: true, scratchRetentionDays: 30, chatCleanRetentionDays: 30 }),
  }).then((r) => r.json());
  assert.equal(cleanPreview.dryRun, true);
  assert.deepEqual(cleanPreview.scratchCandidates.map((c) => c.sessionId), ["cid-old-1"]);
  assert.deepEqual(cleanPreview.agyCandidates.map((c) => c.sessionId), ["cid-old-1"]);

  const cleanExec = await fetch(`${base}/api/storage/cleanup`, {
    method: "POST",
    headers,
    body: JSON.stringify({ dryRun: false, scratchRetentionDays: 30, chatCleanRetentionDays: 30 }),
  }).then((r) => r.json());
  assert.equal(cleanExec.dryRun, false);
  assert.deepEqual(cleanExec.deletedAgy, ["cid-old-1"]);
  assert.equal(execCalls.some((c) => c.args[0] === "conversations" && c.args[1] === "clean" && c.args.includes("cid-old-1")), true);

  // cid-old-1 remains in /api/usage with deleted_on_disk: true!
  const usageAll = await fetch(`${base}/api/usage?since=365d`, { headers }).then((r) => r.json());
  assert.equal(usageAll.summary.chats_total, 2);
  const oldUsage = usageAll.chats.find((c) => c.cid === "cid-old-1");
  assert.equal(oldUsage.deleted_on_disk, true);

  // Compact endpoint invokes mocked CLI
  const compactRes = await fetch(`${base}/api/storage/compact`, {
    method: "POST",
    headers,
    body: JSON.stringify({ dryRun: false, deleteBackups: true }),
  }).then((r) => r.json());
  assert.deepEqual(compactRes.args, ["conversations", "compact", "--yes", "--delete-backups"]);

  // Remove sourceProj -> hides project from sidebar list, leaves code folder intact on disk
  const delProjRes = await fetch(`${base}/api/projects/${encodeURIComponent(sourceProj.id)}`, {
    method: "DELETE",
    headers,
    body: JSON.stringify({ archiveChats: true, cleanConversations: false }),
  });
  assert.equal(delProjRes.status, 200);
  assert.equal(fs.existsSync(repoExisting), true);
  const visibleProjs = await fetch(`${base}/api/projects`, { headers }).then((r) => r.json());
  assert.equal(visibleProjs.projects.some((p) => p.id === sourceProj.id), false);

  // Purge usage ledger requires confirm:true, blocks live CID, purges deleted CID
  const unconfPurge = await fetch(`${base}/api/usage/ledger`, {
    method: "DELETE",
    headers,
    body: JSON.stringify({ cid: "cid-old-1" }),
  });
  assert.equal(unconfPurge.status, 400);

  const livePurge = await fetch(`${base}/api/usage/ledger`, {
    method: "DELETE",
    headers,
    body: JSON.stringify({ confirm: true, cid: "cid-live-1" }),
  });
  assert.equal(livePurge.status, 400);

  const okPurge = await fetch(`${base}/api/usage/ledger`, {
    method: "DELETE",
    headers,
    body: JSON.stringify({ confirm: true, cid: "cid-old-1" }),
  });
  assert.equal(okPurge.status, 200);
  const okPurgeJson = await okPurge.json();
  assert.equal(okPurgeJson.purgedTranscripts, 1);
});
