import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { AuthStore, COOKIE_NAME } from "../lib/auth.js";
import { ChatMetaStore } from "../lib/chat_meta.js";
import { NodeRegistry } from "../lib/node_registry.js";
import { StateStore } from "../lib/state_store.js";
import {
  AntigravityProjectStore,
  extractProjectFolderUris,
  fsPathToFileUri,
  isEphemeralTempPath,
  isGenericSessionTitle,
  parseWorkspaceUris,
  uriToFsPath,
} from "../lib/projects.js";
import { createAppServer } from "../server.js";

function writeProjectJson(projectsDir, filename, doc) {
  fs.mkdirSync(projectsDir, { recursive: true });
  fs.writeFileSync(path.join(projectsDir, filename), JSON.stringify(doc, null, 2));
}

function createSyntheticSummaryDb(geminiRoot, rows, ftsRows = []) {
  fs.mkdirSync(geminiRoot, { recursive: true });
  const dbPath = path.join(geminiRoot, "conversation_summaries.db");
  const db = new DatabaseSync(dbPath);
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
      ins.run(
        r.cid,
        r.title || "",
        r.parentId || "",
        r.agentName || "",
        r.workspaceUris || "",
        r.projectId || "",
      );
    }
    const insFts = db.prepare("INSERT INTO conversations_fts (conversation_id, project) VALUES (?, ?)");
    for (const f of ftsRows) {
      insFts.run(f.cid, f.project || "");
    }
  } finally {
    db.close();
  }
  return dbPath;
}

test("AntigravityProjectStore helpers parse URIs and project resource shapes cleanly", () => {
  assert.deepEqual(
    parseWorkspaceUris('["file:///tmp/a/", "file:///tmp/b"]'),
    ["file:///tmp/a/", "file:///tmp/b"],
  );
  assert.deepEqual(parseWorkspaceUris("file:///tmp/x, file:///tmp/y"), [
    "file:///tmp/x",
    "file:///tmp/y",
  ]);
  assert.equal(uriToFsPath("file:///home/u/My%20Project/"), "/home/u/My Project");
  assert.deepEqual(
    extractProjectFolderUris({
      projectResources: {
        resources: [
          { folderUri: "file:///a/b/" },
          { gitFolder: { folderUri: "file:///a/c", defaultBranch: "main" } },
          { folder: { folderUri: "file:///a/b" } },
        ],
      },
    }),
    ["file:///a/b", "file:///a/c"],
  );
});

test("AntigravityProjectStore separates folderless projects, unassigned chats, multi-folder projects, FTS fallback, parent inheritance, and cache invalidation", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-proj-store-"));
  try {
    const projectsDir = path.join(tmp, "config", "projects");
    const geminiRoot = path.join(tmp, "antigravity-cli");
    const wsRoot = path.join(tmp, "Projects");
    const dirAgy = path.join(wsRoot, "agyremote");
    const dirPhone = path.join(wsRoot, "demo-mobile-app");
    const dirEv = path.join(wsRoot, "demo-companion-app");
    const dirOther = path.join(wsRoot, "unregistered-app");
    for (const d of [wsRoot, dirAgy, dirPhone, dirEv, dirOther]) {
      fs.mkdirSync(d, { recursive: true });
    }
    fs.mkdirSync(path.join(dirAgy, ".git"), { recursive: true });

    writeProjectJson(projectsDir, "proj-agy.json", {
      id: "proj-agy",
      name: "agyremote",
      projectResources: { resources: [{ folderUri: pathToFileURL(dirAgy).href }] },
    });
    writeProjectJson(projectsDir, "proj-ci.json", {
      id: "proj-ci",
      name: "ci-runner",
      projectResources: {},
    });
    writeProjectJson(projectsDir, "proj-gen.json", {
      id: "proj-gen",
      name: "general",
      projectResources: {},
    });
    writeProjectJson(projectsDir, "proj-demo-suite.json", {
      id: "proj-demo-suite",
      name: "demo-suite",
      projectResources: {
        resources: [
          { gitFolder: { folderUri: pathToFileURL(dirPhone).href, defaultBranch: "main" } },
          { gitFolder: { folderUri: pathToFileURL(dirEv).href } },
        ],
      },
    });
    writeProjectJson(projectsDir, "proj-ksf.json", {
      id: "proj-ksf",
      name: "ksf",
      projectResources: { resources: [{ folderUri: pathToFileURL(wsRoot).href }] },
    });
    writeProjectJson(projectsDir, "default-cli-project.json", {
      id: "default-cli-project",
      name: "CLI Project",
      projectResources: {},
    });

    const dbPath = createSyntheticSummaryDb(
      geminiRoot,
      [
        { cid: "c-agy", title: "AgyRemote bug", projectId: "proj-agy", workspaceUris: JSON.stringify([pathToFileURL(dirAgy).href]) },
        { cid: "c-ci", title: "CI nightly", projectId: "proj-ci", workspaceUris: "" },
        { cid: "c-gen", title: "General chat", projectId: "proj-gen", workspaceUris: "" },
        { cid: "c-unassigned", title: "Scratch", projectId: "outside-of-project", workspaceUris: "" },
        { cid: "c-demo-1", title: "Phone profile", projectId: "proj-demo-suite", workspaceUris: pathToFileURL(dirPhone).href },
        { cid: "c-demo-2", title: "EV route", projectId: "", workspaceUris: pathToFileURL(dirEv).href },
        { cid: "c-ksf", title: "Workspace root", projectId: "proj-ksf", workspaceUris: pathToFileURL(wsRoot).href },
        { cid: "c-fts", title: "Deleted project JSON", projectId: "proj-removed", workspaceUris: "" },
        { cid: "c-child", title: "Subtask", parentId: "c-gen", agentName: "sub", workspaceUris: "", projectId: "" },
        { cid: "c-cli-agy", title: "CLI agy", projectId: "default-cli-project", workspaceUris: pathToFileURL(dirAgy).href },
        { cid: "c-cli-nested-parent", title: "CLI parent+child", projectId: "default-cli-project", workspaceUris: JSON.stringify([pathToFileURL(wsRoot).href, pathToFileURL(dirAgy).href]) },
        { cid: "c-cli-nested-child", title: "CLI child+parent", projectId: "default-cli-project", workspaceUris: JSON.stringify([pathToFileURL(dirAgy).href, pathToFileURL(wsRoot).href]) },
        { cid: "c-cli-siblings", title: "CLI siblings", projectId: "default-cli-project", workspaceUris: JSON.stringify([pathToFileURL(dirAgy).href, pathToFileURL(dirEv).href]) },
        { cid: "c-cli-other", title: "CLI unreg", projectId: "default-cli-project", workspaceUris: pathToFileURL(dirOther).href },
        { cid: "c-cli-leaked-cwd", title: "CLI leaked cwd", projectId: "default-cli-project", workspaceUris: JSON.stringify([pathToFileURL(dirOther).href, pathToFileURL(dirAgy).href]) },
        { cid: "c-cli-empty", title: "CLI empty", projectId: "default-cli-project", workspaceUris: "" },
        { cid: "c-cli-child", title: "CLI sub", parentId: "c-agy", agentName: "sub", workspaceUris: "", projectId: "default-cli-project" },
        // Cycle guard check
        { cid: "c-cyc-a", title: "Cycle A", parentId: "c-cyc-b", workspaceUris: "", projectId: "" },
        { cid: "c-cyc-b", title: "Cycle B", parentId: "c-cyc-a", workspaceUris: "", projectId: "" },
      ],
      [
        { cid: "c-fts", project: "CLI Project" },
        { cid: "c-fts", project: "legacy-fts-name" },
      ],
    );

    const store = new AntigravityProjectStore({ geminiRoot, projectsDir });

    // 1. Folderless projects must NOT lump into fallback processCwd (agyremote)
    const rCi = store.resolveForSession({ sessionId: "c-ci", cwd: dirAgy }, { processCwd: dirAgy });
    assert.equal(rCi.cwd, "");
    assert.equal(rCi.projectId, "proj-ci");
    assert.equal(rCi.projectName, "ci-runner");
    assert.equal(rCi.projectKey, "proj-ci");
    assert.equal(rCi.projectCwd, "");

    const rGen = store.resolveForSession({ sessionId: "c-gen", cwd: dirAgy }, { processCwd: dirAgy });
    assert.equal(rGen.cwd, "");
    assert.equal(rGen.projectName, "general");
    assert.equal(rGen.projectKey, "proj-gen");
    assert.equal(rGen.projectCwd, "");

    // 2. outside-of-project with no workspace URIs -> __unassigned__ and no daemon cwd leak
    const rUnassigned = store.resolveForSession({ sessionId: "c-unassigned", cwd: dirAgy }, { processCwd: dirAgy });
    assert.equal(rUnassigned.cwd, "");
    assert.equal(rUnassigned.projectId, "");
    assert.equal(rUnassigned.projectName, "");
    assert.equal(rUnassigned.projectKey, "__unassigned__");
    assert.equal(rUnassigned.projectCwd, "");

    // 3. Multi-folder demo-suite resolves both via project_id and workspace_uri fallback while preserving sub-folder cwd
    const rDemo1 = store.resolveForSession({ sessionId: "c-demo-1", cwd: dirAgy }, { processCwd: dirAgy });
    assert.equal(rDemo1.projectId, "proj-demo-suite");
    assert.equal(rDemo1.projectName, "demo-suite");
    assert.equal(rDemo1.cwd, dirPhone);
    assert.deepEqual(rDemo1.projectWorkspacePaths, [dirPhone, dirEv]);

    const rDemo2 = store.resolveForSession({ sessionId: "c-demo-2", cwd: dirEv }, { processCwd: dirAgy });
    assert.equal(rDemo2.projectId, "proj-demo-suite");
    assert.equal(rDemo2.projectName, "demo-suite");
    assert.equal(rDemo2.projectKey, "proj-demo-suite");
    assert.equal(rDemo2.cwd, dirEv);

    // 4. Parent folder (ksf = wsRoot) does NOT steal subdirectories
    const rKsf = store.resolveForSession({ sessionId: "c-ksf", cwd: wsRoot }, { processCwd: dirAgy });
    assert.equal(rKsf.projectId, "proj-ksf");
    assert.equal(rKsf.projectName, "ksf");

    const rNewUnreg = store.resolveForSession({ sessionId: "brand-new-unreg", cwd: dirOther }, { processCwd: dirAgy });
    assert.equal(rNewUnreg.projectId, "");
    assert.equal(rNewUnreg.projectName, "unregistered-app");
    assert.equal(rNewUnreg.projectKey, `ws:${dirOther}`);

    const rNewAgy = store.resolveForSession({ sessionId: "brand-new-agy", cwd: dirAgy }, { processCwd: dirAgy });
    assert.equal(rNewAgy.projectId, "proj-agy");
    assert.equal(rNewAgy.projectName, "agyremote");
    assert.equal(rNewAgy.projectKey, "proj-agy");

    // 5. FTS fallback prefers non-"CLI Project"
    const rFts = store.resolveForSession({ sessionId: "c-fts", cwd: dirAgy }, { processCwd: dirAgy });
    assert.equal(rFts.projectId, "proj-removed");
    assert.equal(rFts.projectName, "legacy-fts-name");

    // 6. Parent inheritance + cycle safety
    const rChild = store.resolveForSession({ sessionId: "c-child", cwd: dirAgy }, { processCwd: dirAgy });
    assert.equal(rChild.projectId, "proj-gen");
    assert.equal(rChild.projectName, "general");

    const rCycle = store.resolveForSession({ sessionId: "c-cyc-a", cwd: dirAgy }, { processCwd: dirAgy });
    assert.equal(rCycle.projectKey, "__unassigned__");

    // 7. Cache invalidates automatically when new project JSON & DB row appear
    writeProjectJson(projectsDir, "proj-added.json", {
      id: "proj-added",
      name: "added-project",
      projectResources: {},
    });
    const rwDb = new DatabaseSync(dbPath);
    try {
      rwDb
        .prepare("INSERT INTO conversation_summaries (conversation_id, title, parent_conversation_id, agent_name, workspace_uris, project_id) VALUES (?, ?, '', '', '', ?)")
        .run("c-added", "Added Chat", "proj-added");
    } finally {
      rwDb.close();
    }
    const rAdded = store.resolveForSession({ sessionId: "c-added", cwd: dirAgy }, { processCwd: dirAgy });
    assert.equal(rAdded.projectId, "proj-added");
    assert.equal(rAdded.projectName, "added-project");
    assert.equal(rAdded.projectKey, "proj-added");

    // 8. default-cli-project excluded from listProjects unless a session actually uses it
    const rAgy = store.resolveForSession({ sessionId: "c-agy", cwd: dirAgy }, { processCwd: dirAgy });
    const rCliAgy = store.resolveForSession({ sessionId: "c-cli-agy", cwd: dirAgy }, { processCwd: dirAgy });
    assert.equal(rCliAgy.projectId, "proj-agy");
    assert.equal(rCliAgy.projectName, "agyremote");
    assert.equal(rCliAgy.cwd, dirAgy);

    const rCliNestedParent = store.resolveForSession({ sessionId: "c-cli-nested-parent", cwd: wsRoot }, { processCwd: dirAgy });
    assert.equal(rCliNestedParent.projectId, "proj-agy");
    assert.equal(rCliNestedParent.projectName, "agyremote");
    assert.equal(rCliNestedParent.cwd, dirAgy);

    const rCliNestedChild = store.resolveForSession({ sessionId: "c-cli-nested-child", cwd: wsRoot }, { processCwd: dirAgy });
    assert.equal(rCliNestedChild.projectId, "proj-agy");
    assert.equal(rCliNestedChild.projectName, "agyremote");
    assert.equal(rCliNestedChild.cwd, dirAgy);

    const rCliSiblings = store.resolveForSession({ sessionId: "c-cli-siblings", cwd: dirAgy }, { processCwd: dirAgy });
    assert.equal(rCliSiblings.projectId, "proj-agy");
    assert.equal(rCliSiblings.projectName, "agyremote");

    const rCliOther = store.resolveForSession({ sessionId: "c-cli-other", cwd: dirOther }, { processCwd: dirAgy });
    assert.equal(rCliOther.projectId, "");
    assert.equal(rCliOther.projectName, "unregistered-app");
    assert.equal(rCliOther.projectKey, `ws:${dirOther}`);
    assert.equal(rCliOther.cwd, dirOther);

    const rCliLeaked = store.resolveForSession({ sessionId: "c-cli-leaked-cwd", cwd: dirAgy }, { processCwd: dirAgy });
    assert.equal(rCliLeaked.projectId, "");
    assert.equal(rCliLeaked.projectName, "unregistered-app");
    assert.equal(rCliLeaked.projectKey, `ws:${dirOther}`);
    assert.equal(rCliLeaked.cwd, dirOther);

    const rCliEmpty = store.resolveForSession({ sessionId: "c-cli-empty", cwd: dirAgy }, { processCwd: dirAgy });
    assert.equal(rCliEmpty.projectId, "default-cli-project");
    assert.equal(rCliEmpty.projectName, "CLI Project");
    assert.equal(rCliEmpty.cwd, "");

    const rCliChild = store.resolveForSession({ sessionId: "c-cli-child", cwd: dirAgy }, { processCwd: dirAgy });
    assert.equal(rCliChild.projectId, "proj-agy");
    assert.equal(rCliChild.projectName, "agyremote");

    const enriched = [
      { ...rCi, sessionId: "c-ci", updatedAt: "2026-11-28T10:00:00Z" },
      { ...rAgy, sessionId: "c-agy", updatedAt: "2026-11-28T12:00:00Z" },
      { ...rCliAgy, sessionId: "c-cli-agy", updatedAt: "2026-11-28T11:30:00Z" },
      { ...rCliNestedParent, sessionId: "c-cli-nested-parent", updatedAt: "2026-11-28T11:20:00Z" },
      { ...rCliNestedChild, sessionId: "c-cli-nested-child", updatedAt: "2026-11-28T11:10:00Z" },
      { ...rCliSiblings, sessionId: "c-cli-siblings", updatedAt: "2026-11-28T11:05:00Z" },
      { ...rCliChild, sessionId: "c-cli-child", updatedAt: "2026-11-28T11:00:00Z" },
      { ...rUnassigned, sessionId: "c-unassigned", updatedAt: "2026-11-28T09:00:00Z" },
    ];
    const catalog = store.listProjects(enriched);
    assert.equal(catalog.some((p) => p.id === "default-cli-project"), false);
    assert.equal(catalog[0].name, "agyremote");
    assert.ok(catalog.some((p) => p.key === "__unassigned__" && p.name === "Unassigned"));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("createAppServer enriches /api/bootstrap, /api/sessions, and POST /api/sessions with project catalog & resolved metadata", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-srv-proj-"));
  let app = null;
  try {
    const cfgDir = path.join(tmp, "cfg");
    const projectsDir = path.join(tmp, "config", "projects");
    const geminiRoot = path.join(tmp, "antigravity-cli");
    const dirAgy = path.join(tmp, "Projects", "agyremote");
    const dirPhone = path.join(tmp, "Projects", "demo-mobile-app");
    const dirEv = path.join(tmp, "Projects", "demo-companion-app");
    const dirOther = path.join(tmp, "Projects", "unregistered-app");
    for (const d of [dirAgy, dirPhone, dirEv, dirOther]) fs.mkdirSync(d, { recursive: true });
    fs.mkdirSync(path.join(dirAgy, ".git"), { recursive: true });

    writeProjectJson(projectsDir, "proj-agy.json", {
      id: "proj-agy",
      name: "agyremote",
      projectResources: { resources: [{ folderUri: pathToFileURL(dirAgy).href }] },
    });
    writeProjectJson(projectsDir, "proj-gen.json", {
      id: "proj-gen",
      name: "general",
      projectResources: {},
    });
    writeProjectJson(projectsDir, "proj-demo-suite.json", {
      id: "proj-demo-suite",
      name: "demo-suite",
      projectResources: {
        resources: [
          { gitFolder: { folderUri: pathToFileURL(dirPhone).href } },
          { gitFolder: { folderUri: pathToFileURL(dirEv).href } },
        ],
      },
    });
    writeProjectJson(projectsDir, "default-cli-project.json", {
      id: "default-cli-project",
      name: "CLI Project",
      projectResources: {},
    });

    createSyntheticSummaryDb(geminiRoot, [
      { cid: "s-agy", title: "Fix server", projectId: "proj-agy", workspaceUris: pathToFileURL(dirAgy).href },
      { cid: "s-cli-agy", title: "CLI wrapper", projectId: "default-cli-project", workspaceUris: pathToFileURL(dirAgy).href },
      { cid: "s-cli-leaked", title: "Fallen review", projectId: "default-cli-project", workspaceUris: JSON.stringify([pathToFileURL(dirOther).href, pathToFileURL(dirAgy).href]) },
      { cid: "s-gen", title: "Quick note", projectId: "proj-gen", workspaceUris: "" },
      { cid: "s-demo", title: "CAN check", projectId: "proj-demo-suite", workspaceUris: pathToFileURL(dirEv).href },
      { cid: "s-un", title: "Random", projectId: "outside-of-project", workspaceUris: "" },
    ]);

    const auth = new AuthStore({ configDir: cfgDir, envPassword: "secret" });
    const { token } = auth.createSession({ ip: "127.0.0.1", userAgent: "node-test" });
    const chatMetaStore = new ChatMetaStore({ configDir: cfgDir });

    const fakeAcp = new EventEmitter();
    fakeAcp.getStatus = () => ({ connected: true, version: "1.5.19", name: "Mock ACP" });
    fakeAcp.listSessions = async () => [
      { sessionId: "s-agy", cwd: dirAgy, title: "Fix server", updatedAt: "2026-11-28T22:00:00Z" },
      { sessionId: "s-cli-agy", cwd: dirAgy, title: "CLI wrapper", updatedAt: "2026-11-28T21:30:00Z" },
      { sessionId: "s-cli-leaked", cwd: dirAgy, title: "Fallen review", updatedAt: "2026-11-28T21:15:00Z" },
      // Simulate agy acp fallback returning dirAgy for folderless/unassigned/wrongly-seeded sessions
      { sessionId: "s-gen", cwd: dirAgy, title: "Quick note", updatedAt: "2026-11-28T21:00:00Z" },
      { sessionId: "s-demo", cwd: dirEv, title: "CAN check", updatedAt: "2026-11-28T20:00:00Z" },
      { sessionId: "s-un", cwd: dirAgy, title: "Random", updatedAt: "2026-11-28T19:00:00Z" },
    ];
    fakeAcp.createSession = async ({ cwd }) => ({
      sessionId: "s-new",
      cwd,
      title: "New conversation",
    });
    fakeAcp.getSessionPage = () => null;
    fakeAcp.getLoadedSession = () => null;
    fakeAcp.syncTranscriptFromDiskPage = () => false;
    fakeAcp.setSessionLocalTitle = () => true;
    fakeAcp.chatModelStore = { resolve: () => ({ kind: "single", model: "gemini-4-neon", effort: "high", userMode: "default" }) };
    fakeAcp.shutdown = async () => {};

    const fakeWatcher = new EventEmitter();
    fakeWatcher.subscribe = () => {};
    fakeWatcher.unsubscribe = () => {};
    fakeWatcher.closeAll = () => {};

    app = createAppServer({
      host: "127.0.0.1",
      port: 0,
      configDir: cfgDir,
      geminiRoot,
      projectsDir,
      auth,
      chatMetaStore,
      acpBridge: fakeAcp,
      transcriptWatcher: fakeWatcher,
      terminalManager: { shutdownAll() {} },
    });

    await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
    const { port } = app.server.address();
    const base = `http://127.0.0.1:${port}`;
    const headers = {
      "Content-Type": "application/json",
      Origin: base,
      Cookie: `${COOKIE_NAME}=${token}`,
    };

    const bootRes = await fetch(`${base}/api/bootstrap`, { headers });
    assert.equal(bootRes.status, 200);
    const boot = await bootRes.json();

    assert.equal(boot.projects.some((p) => p.id === "default-cli-project"), false);
    assert.ok(boot.projects.some((p) => p.id === "proj-gen" && p.name === "general" && p.cwd === ""));
    assert.ok(boot.projects.some((p) => p.key === "__unassigned__" && p.name === "Unassigned"));

    const byId = Object.fromEntries(boot.sessions.map((s) => [s.sessionId, s]));
    assert.equal(byId["s-cli-agy"].projectId, "proj-agy");
    assert.equal(byId["s-cli-agy"].projectName, "agyremote");
    assert.equal(byId["s-cli-agy"].cwd, dirAgy);
    assert.equal(byId["s-cli-leaked"].projectId, "");
    assert.equal(byId["s-cli-leaked"].projectName, "unregistered-app");
    assert.equal(byId["s-cli-leaked"].projectKey, `ws:${dirOther}`);
    assert.equal(byId["s-cli-leaked"].cwd, dirOther);
    assert.equal(byId["s-gen"].cwd, "");
    assert.equal(byId["s-gen"].projectKey, "proj-gen");
    assert.equal(byId["s-gen"].projectName, "general");
    assert.equal(byId["s-gen"].projectCwd, "");
    assert.equal(byId["s-un"].cwd, "");
    assert.equal(byId["s-un"].projectKey, "__unassigned__");
    assert.equal(byId["s-demo"].projectName, "demo-suite");
    assert.equal(byId["s-demo"].cwd, dirEv);
    assert.deepEqual(byId["s-demo"].projectWorkspacePaths, [dirPhone, dirEv]);

    const envCliAgyRes = await fetch(
      `${base}/api/workspace/environment?sessionId=s-cli-agy&cwd=${encodeURIComponent(dirAgy)}`,
      { headers },
    );
    assert.equal(envCliAgyRes.status, 200);
    const envCliAgy = await envCliAgyRes.json();
    assert.deepEqual(
      envCliAgy.environment.find((r) => r[0] === "Project"),
      ["Project", "agyremote"],
    );

    const envLeakedRes = await fetch(
      `${base}/api/workspace/environment?sessionId=s-cli-leaked&cwd=${encodeURIComponent(dirAgy)}`,
      { headers },
    );
    assert.equal(envLeakedRes.status, 200);
    const envLeaked = await envLeakedRes.json();
    assert.deepEqual(
      envLeaked.environment.find((r) => r[0] === "Project"),
      ["Project", "unregistered-app"],
    );
    assert.deepEqual(
      envLeaked.environment.find((r) => r[0] === "Workspace"),
      ["Workspace", dirOther],
    );

    const histUnRes = await fetch(`${base}/api/sessions/s-un/history?cwd=`, { headers });
    assert.equal(histUnRes.status, 200);
    const histUn = await histUnRes.json();
    assert.equal(histUn.cwd, "");
    assert.equal(histUn.projectKey, "__unassigned__");

    const chUnRes = await fetch(`${base}/api/workspace/changes?cwd=`, { headers });
    assert.equal(chUnRes.status, 200);
    const chUn = await chUnRes.json();
    assert.equal(chUn.noWorkspace, true);
    assert.equal(chUn.isGitRepo, false);
    assert.deepEqual(chUn.files, []);

    const envUnRes = await fetch(`${base}/api/workspace/environment?sessionId=s-un&cwd=`, { headers });
    assert.equal(envUnRes.status, 200);
    const envUn = await envUnRes.json();
    assert.deepEqual(
      envUn.environment.find((r) => r[0] === "Project"),
      ["Project", "Unassigned"],
    );
    assert.deepEqual(
      envUn.environment.find((r) => r[0] === "Workspace"),
      ["Workspace", "None"],
    );
    assert.equal(envUn.environment.some((r) => r[0] === "Git branch"), false);
    assert.equal(
      envUn.environment.some((r) => String(r[1] || "").includes(dirAgy)),
      false,
    );

    const sessRes = await fetch(`${base}/api/sessions`, { headers });
    assert.equal(sessRes.status, 200);
    const sessJson = await sessRes.json();
    assert.ok(Array.isArray(sessJson.projects));
    assert.equal(sessJson.sessions.find((s) => s.sessionId === "s-gen").projectName, "general");

    const createRes = await fetch(`${base}/api/sessions`, {
      method: "POST",
      headers,
      body: JSON.stringify({ cwd: dirPhone }),
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.equal(created.projectId, "proj-demo-suite");
    assert.equal(created.projectName, "demo-suite");
    assert.equal(created.projectKey, "proj-demo-suite");
    assert.deepEqual(created.projectWorkspacePaths, [dirPhone, dirEv]);
  } finally {
    if (app) await app.shutdown();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("AntigravityProjectStore prefers project git repo cwd over non-git parent container cwd", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-proj-git-"));
  try {
    const projectsDir = path.join(tmp, "config", "projects");
    const geminiRoot = path.join(tmp, "antigravity-cli");
    const wsRoot = path.join(tmp, "Projects");
    const dirAgy = path.join(wsRoot, "agyremote");
    const dirKsf = path.join(wsRoot, "ksf");
    const dirPhone = path.join(wsRoot, "demo-mobile-app");
    const dirEv = path.join(wsRoot, "demo-companion-app");
    for (const d of [wsRoot, dirAgy, dirKsf, dirPhone, dirEv]) {
      fs.mkdirSync(d, { recursive: true });
    }
    // Mark git repos (wsRoot intentionally has NO .git)
    fs.mkdirSync(path.join(dirAgy, ".git"));
    fs.mkdirSync(path.join(dirKsf, ".git"));
    fs.mkdirSync(path.join(dirPhone, ".git"));
    fs.mkdirSync(path.join(dirEv, ".git"));

    writeProjectJson(projectsDir, "proj-agy.json", {
      id: "proj-agy",
      name: "agyremote",
      projectResources: { resources: [{ folderUri: pathToFileURL(dirAgy).href }] },
    });
    writeProjectJson(projectsDir, "proj-ksf.json", {
      id: "proj-ksf",
      name: "ksf",
      projectResources: { resources: [{ folderUri: pathToFileURL(wsRoot).href }] },
    });
    writeProjectJson(projectsDir, "proj-demo-suite.json", {
      id: "proj-demo-suite",
      name: "demo-suite",
      projectResources: {
        resources: [
          { gitFolder: { folderUri: pathToFileURL(dirPhone).href } },
          { gitFolder: { folderUri: pathToFileURL(dirEv).href } },
        ],
      },
    });

    createSyntheticSummaryDb(geminiRoot, [
      {
        cid: "s-multi-ws",
        title: "Working in agyremote",
        projectId: "proj-agy",
        workspaceUris: JSON.stringify([pathToFileURL(wsRoot).href, pathToFileURL(dirAgy).href]),
      },
      {
        cid: "s-ksf-ws",
        title: "Working in ksf",
        projectId: "proj-ksf",
        workspaceUris: JSON.stringify([pathToFileURL(wsRoot).href, pathToFileURL(dirKsf).href]),
      },
      {
        cid: "s-demo-ev",
        title: "EV repo",
        projectId: "proj-demo-suite",
        workspaceUris: JSON.stringify([pathToFileURL(dirPhone).href, pathToFileURL(dirEv).href]),
      },
    ]);

    const store = new AntigravityProjectStore({ geminiRoot, projectsDir });

    const agyRes = store.resolveForSession({ sessionId: "s-multi-ws", cwd: wsRoot });
    assert.equal(agyRes.cwd, dirAgy);
    assert.equal(agyRes.projectName, "agyremote");

    const ksfRes = store.resolveForSession({ sessionId: "s-ksf-ws", cwd: wsRoot });
    assert.equal(ksfRes.cwd, dirKsf);
    assert.equal(ksfRes.projectName, "ksf");

    const evRes = store.resolveForSession({ sessionId: "s-demo-ev", cwd: dirEv });
    assert.equal(evRes.cwd, dirEv);
    assert.equal(evRes.projectName, "demo-suite");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("AntigravityProjectStore resolves non-agy provider sessions via workspace folder without SQLite CID collision", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-proj-oc-"));
  try {
    const projectsDir = path.join(tmp, "config", "projects");
    const geminiRoot = path.join(tmp, "antigravity-cli");
    const dirAgy = path.join(tmp, "Projects", "agyremote");
    fs.mkdirSync(dirAgy, { recursive: true });

    writeProjectJson(projectsDir, "proj-agy.json", {
      id: "proj-agy",
      name: "agyremote",
      projectResources: { resources: [{ folderUri: pathToFileURL(dirAgy).href }] },
    });
    writeProjectJson(projectsDir, "proj-wrong.json", {
      id: "proj-wrong",
      name: "wrong-folderless",
      projectResources: {},
    });
    createSyntheticSummaryDb(geminiRoot, [
      { cid: "ses_opencode_1", title: "Colliding CID", projectId: "proj-wrong", workspaceUris: "" },
    ]);

    const store = new AntigravityProjectStore({ geminiRoot, projectsDir });
    const res = store.resolveForSession({ sessionId: "ses_opencode_1", cwd: dirAgy, provider: "opencode" });
    assert.equal(res.projectId, "proj-agy");
    assert.equal(res.projectName, "agyremote");
    assert.equal(res.cwd, dirAgy);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("AntigravityProjectStore.getProjectById returns live defensive copies and excludes default-cli-project", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-proj-by-id-"));
  try {
    const projectsDir = path.join(tmp, "config", "projects");
    const geminiRoot = path.join(tmp, "antigravity-cli");
    const dirKsf = path.join(tmp, "Projects");
    const dirSub = path.join(dirKsf, "sub");
    fs.mkdirSync(dirSub, { recursive: true });

    writeProjectJson(projectsDir, "proj-ksf.json", {
      id: "proj-ksf",
      name: "ksf",
      projectResources: { resources: [{ folderUri: pathToFileURL(dirKsf).href }] },
    });
    writeProjectJson(projectsDir, "default-cli-project.json", {
      id: "default-cli-project",
      name: "CLI Project",
      projectResources: {},
    });

    const store = new AntigravityProjectStore({ geminiRoot, projectsDir });
    const p1 = store.getProjectById("proj-ksf");
    assert.deepEqual(p1, { id: "proj-ksf", name: "ksf", workspacePaths: [dirKsf] });

    // Mutating returned array does not mutate store cache
    p1.workspacePaths.push("/tmp/mutated");
    assert.deepEqual(store.getProjectById("proj-ksf").workspacePaths, [dirKsf]);

    // Excludes default-cli-project and unknown/empty IDs
    assert.equal(store.getProjectById("default-cli-project"), null);
    assert.equal(store.getProjectById("unknown-id"), null);
    assert.equal(store.getProjectById(""), null);

    // Automatically reflects updated project JSON on disk
    writeProjectJson(projectsDir, "proj-ksf.json", {
      id: "proj-ksf",
      name: "ksf-renamed",
      projectResources: { resources: [{ folderUri: pathToFileURL(dirKsf).href }, { folderUri: pathToFileURL(dirSub).href }] },
    });
    assert.deepEqual(store.getProjectById("proj-ksf"), {
      id: "proj-ksf",
      name: "ksf-renamed",
      workspacePaths: [dirKsf, dirSub],
    });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("isEphemeralTempPath and listProjects annotate cwdExists and isTemp accurately", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-proj-tmp-"));
  const outsideTmp = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-ext-probe-"));
  try {
    const fakeHome = path.join(tmp, "home");
    const projectsDir = path.join(fakeHome, ".gemini", "config", "projects");
    const geminiRoot = path.join(fakeHome, ".gemini", "antigravity-cli");
    const dirAgy = path.join(fakeHome, "Projects", "agyremote");
    const missingTmp = path.join(os.tmpdir(), "agy-elicit-probe-vanished-9999");
    fs.mkdirSync(dirAgy, { recursive: true });

    assert.equal(isEphemeralTempPath(outsideTmp, [fakeHome]), true);
    assert.equal(isEphemeralTempPath(missingTmp, [fakeHome]), true);
    assert.equal(isEphemeralTempPath(dirAgy, [fakeHome]), false);
    assert.equal(isEphemeralTempPath("/var/tmp/ephemeral-dir", ["/home/example"]), true);

    writeProjectJson(projectsDir, "proj-agy.json", {
      id: "proj-agy",
      name: "agyremote",
      projectResources: { resources: [{ folderUri: pathToFileURL(dirAgy).href }] },
    });
    writeProjectJson(projectsDir, "proj-ci.json", {
      id: "proj-ci",
      name: "ci-runner",
      projectResources: {},
    });

    const store = new AntigravityProjectStore({ geminiRoot, projectsDir, homeDir: fakeHome });
    const catalog = store.listProjects([
      {
        sessionId: "s-agy",
        projectId: "proj-agy",
        projectKey: "proj-agy",
        projectName: "agyremote",
        projectCwd: dirAgy,
        projectWorkspacePaths: [dirAgy],
        updatedAt: "2026-12-01T10:00:00Z",
      },
      {
        sessionId: "s-tmp-missing",
        projectId: "",
        projectKey: `ws:${missingTmp}`,
        projectName: "agy-elicit-probe-vanished-9999",
        projectCwd: missingTmp,
        projectWorkspacePaths: [missingTmp, dirAgy],
        updatedAt: "2026-12-01T09:00:00Z",
      },
      {
        sessionId: "s-tmp-live",
        projectId: "",
        projectKey: `ws:${outsideTmp}`,
        projectName: path.basename(outsideTmp),
        projectCwd: outsideTmp,
        projectWorkspacePaths: [outsideTmp],
        updatedAt: "2026-12-01T08:00:00Z",
      },
    ]);

    const byKey = new Map(catalog.map((p) => [p.key, p]));
    assert.equal(byKey.get("proj-agy").cwdExists, true);
    assert.equal(byKey.get("proj-agy").isTemp, false);
    assert.equal(byKey.get("proj-ci").cwdExists, false);
    assert.equal(byKey.get("proj-ci").isTemp, false);
    assert.equal(byKey.get(`ws:${missingTmp}`).cwdExists, false);
    assert.equal(byKey.get(`ws:${missingTmp}`).isTemp, true);
    assert.equal(byKey.get(`ws:${outsideTmp}`).cwdExists, true);
    assert.equal(byKey.get(`ws:${outsideTmp}`).isTemp, true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.rmSync(outsideTmp, { recursive: true, force: true });
  }
});

test("isGenericSessionTitle and getSessionTitle resolve live SQLite conversation titles and detect updates", () => {
  assert.equal(isGenericSessionTitle(""), true);
  assert.equal(isGenericSessionTitle("New conversation"), true);
  assert.equal(isGenericSessionTitle("Conversation"), true);
  assert.equal(isGenericSessionTitle("Untitled conversation"), true);
  assert.equal(isGenericSessionTitle("Fix sidebar pulsing dot"), false);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-proj-title-"));
  try {
    const geminiRoot = path.join(tmp, "antigravity-cli");
    const projectsDir = path.join(tmp, "projects");
    createSyntheticSummaryDb(geminiRoot, [
      { cid: "cid-new", title: "", workspaceUris: "[]", projectId: "" },
      { cid: "cid-named", title: "Initial Title", workspaceUris: "[]", projectId: "" },
    ]);
    const store = new AntigravityProjectStore({ geminiRoot, projectsDir });
    assert.equal(store.getSessionTitle("cid-new"), "");
    assert.equal(store.getSessionTitle("cid-named"), "Initial Title");

    // Simulate Antigravity writing an auto-generated title into conversation_summaries.db
    const db = new DatabaseSync(path.join(geminiRoot, "conversation_summaries.db"));
    db.prepare("UPDATE conversation_summaries SET title = ? WHERE conversation_id = ?").run(
      "Generated Sidebar Title",
      "cid-new",
    );
    db.close();
    const dbPath = path.join(geminiRoot, "conversation_summaries.db");
    const future = new Date(Date.now() + 2000);
    fs.utimesSync(dbPath, future, future);

    assert.equal(store.getSessionTitle("cid-new"), "Generated Sidebar Title");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("createAppServer enriches /api/sessions with live busy/busyStartedAt and DB-resolved title", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-srv-busy-title-"));
  let app = null;
  try {
    const cfgDir = path.join(tmp, "cfg");
    const geminiRoot = path.join(tmp, "antigravity-cli");
    const projectsDir = path.join(tmp, "projects");
    const dirAgy = path.join(tmp, "Projects", "agyremote");
    fs.mkdirSync(dirAgy, { recursive: true });
    createSyntheticSummaryDb(geminiRoot, [
      { cid: "s-busy", title: "Live SQLite Title", workspaceUris: JSON.stringify([pathToFileURL(dirAgy).href]), projectId: "" },
    ]);

    const auth = new AuthStore({ configDir: cfgDir });
    const { token } = auth.createSession("test");
    const chatMetaStore = new ChatMetaStore({ configDir: cfgDir });
    const fakeAcp = new EventEmitter();
    fakeAcp.getStatus = () => ({ connected: true, running: true });
    fakeAcp.listSessions = async () => [
      { sessionId: "s-busy", cwd: dirAgy, title: "New conversation", updatedAt: "2026-12-01T12:00:00Z" },
    ];
    fakeAcp.getSessionPage = () => null;
    fakeAcp.getLoadedSession = (sid) =>
      sid === "s-busy"
        ? { sessionId: "s-busy", title: "New conversation", busy: true, busyStartedAt: 1764538800000 }
        : null;
    fakeAcp.syncTranscriptFromDiskPage = () => false;
    fakeAcp.setSessionLocalTitle = () => true;
    fakeAcp.chatModelStore = { resolve: () => ({ kind: "single", model: "gemini-4-neon", effort: "high", userMode: "default" }) };
    fakeAcp.shutdown = async () => {};

    const fakeWatcher = new EventEmitter();
    fakeWatcher.subscribe = () => {};
    fakeWatcher.unsubscribe = () => {};
    fakeWatcher.closeAll = () => {};

    app = createAppServer({
      host: "127.0.0.1",
      port: 0,
      configDir: cfgDir,
      geminiRoot,
      projectsDir,
      auth,
      chatMetaStore,
      acpBridge: fakeAcp,
      transcriptWatcher: fakeWatcher,
      terminalManager: { shutdownAll() {} },
    });
    await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
    const { port } = app.server.address();
    const base = `http://127.0.0.1:${port}`;
    const res = await fetch(`${base}/api/sessions`, {
      headers: { Cookie: `${COOKIE_NAME}=${token}` },
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    const row = data.sessions.find((s) => s.sessionId === "s-busy");
    assert.ok(row);
    assert.equal(row.busy, true);
    assert.equal(row.busyStartedAt, 1764538800000);
    assert.equal(row.title, "Live SQLite Title");
  } finally {
    if (app) await app.shutdown();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("AntigravityProjectStore with StateStore supports explicit projects, move overrides preserving real cwd, merges, and hidden suppression", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-proj-state-"));
  let stateStore = null;
  try {
    const cfgDir = path.join(tmp, "cfg");
    const projectsDir = path.join(tmp, "config", "projects");
    const geminiRoot = path.join(tmp, "antigravity-cli");
    const dirA = path.join(tmp, "repos", "alpha");
    const dirB = path.join(tmp, "repos", "beta");
    const dirManual = path.join(tmp, "custom", "manual-proj");
    fs.mkdirSync(dirA, { recursive: true });
    fs.mkdirSync(dirB, { recursive: true });
    fs.mkdirSync(dirManual, { recursive: true });

    writeProjectJson(projectsDir, "uuid-alpha.json", {
      id: "uuid-alpha",
      name: "Alpha",
      projectResources: { resources: [{ folderUri: pathToFileURL(dirA).href }] },
    });
    writeProjectJson(projectsDir, "uuid-beta.json", {
      id: "uuid-beta",
      name: "Beta",
      projectResources: { resources: [{ folderUri: pathToFileURL(dirB).href }] },
    });
    createSyntheticSummaryDb(geminiRoot, [
      { cid: "s-alpha", title: "Alpha Chat", projectId: "uuid-alpha", workspaceUris: JSON.stringify([pathToFileURL(dirA).href]) },
      { cid: "s-beta", title: "Beta Chat", projectId: "uuid-beta", workspaceUris: JSON.stringify([pathToFileURL(dirB).href]) },
    ]);

    stateStore = new StateStore({ configDir: cfgDir });
    const store = new AntigravityProjectStore({ geminiRoot, projectsDir, homeDir: tmp, stateStore, localNodeLabel: "Linux" });
    store.refresh();

    // Register explicit manual project
    const manualProj = stateStore.registerProject({
      nodeId: "local",
      name: "Manual Target",
      workspacePaths: [dirManual],
    }).project;

    // Move s-alpha into Manual Target -> project changes, real cwd (dirA) stays preserved!
    stateStore.moveChatsToProject(["s-alpha"], manualProj.id);
    const movedRes = store.resolveForSession({ sessionId: "s-alpha", cwd: dirA });
    assert.equal(movedRes.projectId, manualProj.id);
    assert.equal(movedRes.projectName, "Manual Target");
    assert.equal(movedRes.cwd, dirA);

    // Hide uuid-beta -> omitted from listProjects even though uuid-beta.json is still on disk
    stateStore.removeProject("uuid-beta");
    const listed = store.listProjects([
      { sessionId: "s-alpha", ...movedRes, updatedAt: "2026-12-01T10:00:00Z" },
    ]);
    assert.equal(listed.some((p) => p.id === "uuid-beta"), false);
    assert.equal(listed.some((p) => p.id === manualProj.id), true);
    assert.equal(listed.some((p) => p.id === "uuid-alpha"), true);

    // Merge Manual Target into uuid-alpha -> moved chat and workspaces roll into uuid-alpha
    stateStore.mergeProjects({ sourceIds: [manualProj.id], targetId: "uuid-alpha" });
    const mergedRes = store.resolveForSession({ sessionId: "s-alpha", cwd: dirA });
    assert.equal(mergedRes.projectId, "uuid-alpha");
    assert.equal(mergedRes.projectName, "Alpha");
    assert.ok(mergedRes.projectWorkspacePaths.includes(dirManual));
    assert.equal(mergedRes.cwd, dirA);
  } finally {
    stateStore?.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("AntigravityProjectStore never substitutes git child of homeDir and filters outside-of-project", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-proj-home-guard-"));
  try {
    const homeDir = path.join(tmp, "home");
    const projectsDir = path.join(homeDir, ".gemini", "config", "projects");
    const geminiRoot = path.join(homeDir, ".gemini", "antigravity-cli");
    const repoChild = path.join(homeDir, "dotfiles");
    fs.mkdirSync(path.join(repoChild, ".git"), { recursive: true });

    writeProjectJson(projectsDir, "uuid-home.json", {
      id: "uuid-home",
      name: "home",
      projectResources: {
        resources: [{ folderUri: pathToFileURL(homeDir).href }],
      },
    });
    writeProjectJson(projectsDir, "outside-of-project.json", {
      id: "outside-of-project",
      name: "outside-of-project",
      projectResources: {},
    });
    createSyntheticSummaryDb(geminiRoot, [
      { cid: "s-home-cwd", title: "Home CWD", projectId: "uuid-home", workspaceUris: JSON.stringify([pathToFileURL(homeDir).href]) },
    ]);

    const store = new AntigravityProjectStore({ geminiRoot, projectsDir, homeDir, localNodeLabel: "Linux" });
    const resolved = store.resolveForSession({ sessionId: "s-home-cwd", cwd: homeDir });
    assert.equal(resolved.cwd, homeDir, "homeDir cwd must not jump into homeDir/dotfiles git child");

    const listed = store.listProjects([{ sessionId: "s-home-cwd", cwd: homeDir, updatedAt: "2026-12-01T10:00:00Z" }]);
    assert.equal(listed.some((p) => p.id === "outside-of-project"), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("POST /api/sessions supports folderless SQL projectId in homeDir without leaking defaultCwd", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-proj-folderless-"));
  let app = null;
  try {
    const homeDir = path.join(tmp, "home");
    const cfgDir = path.join(tmp, "cfg");
    const projectsDir = path.join(tmp, "config", "projects");
    const geminiRoot = path.join(tmp, "antigravity-cli");
    const defaultCwd = path.join(tmp, "Projects", "agyremote");
    fs.mkdirSync(homeDir, { recursive: true });
    fs.mkdirSync(cfgDir, { recursive: true });
    fs.mkdirSync(defaultCwd, { recursive: true });

    writeProjectJson(projectsDir, "proj-agy.json", {
      id: "proj-agy",
      name: "agyremote",
      projectResources: { resources: [{ folderUri: pathToFileURL(defaultCwd).href }] },
    });
    writeProjectJson(projectsDir, "proj-gen.json", {
      id: "proj-gen",
      name: "general",
      projectResources: {},
    });
    createSyntheticSummaryDb(geminiRoot, []);

    const auth = new AuthStore({ configDir: cfgDir, envPassword: "secret" });
    const { token } = auth.createSession({ ip: "127.0.0.1", userAgent: "node-test" });
    const createCalls = [];
    const createdById = new Map();

    const fakeAcp = new EventEmitter();
    fakeAcp.getStatus = () => ({ connected: true, version: "1.5.25", name: "Mock ACP" });
    fakeAcp.listSessions = async () => [...createdById.values()];
    fakeAcp.createSession = async ({ cwd }) => {
      createCalls.push({ cwd });
      const sess = {
        sessionId: "s-gen-new",
        cwd,
        title: "New conversation",
        updatedAt: "2026-12-08T10:00:00Z",
      };
      createdById.set(sess.sessionId, sess);
      return sess;
    };
    const resumeCalls = [];
    const forkCalls = [];
    fakeAcp.resumeSession = async ({ sessionId, cwd }) => {
      resumeCalls.push({ sessionId, cwd });
      return { sessionId, cwd, title: "Resumed" };
    };
    fakeAcp.agentCapabilities = { sessionCapabilities: { fork: {} } };
    fakeAcp.forkSession = async ({ sessionId, cwd }) => {
      forkCalls.push({ sessionId, cwd });
      const forked = {
        sessionId: `${sessionId}-fork`,
        cwd,
        title: "Fork (general)",
        updatedAt: "2026-12-08T10:05:00Z",
      };
      createdById.set(forked.sessionId, forked);
      return forked;
    };
    fakeAcp.getSessionPage = () => null;
    fakeAcp.getLoadedSession = () => null;
    fakeAcp.syncTranscriptFromDiskPage = () => false;
    fakeAcp.setSessionLocalTitle = () => true;
    fakeAcp.chatModelStore = { resolve: () => ({ kind: "single", model: "gemini-4-neon", effort: "high", userMode: "default" }) };
    fakeAcp.shutdown = async () => {};

    const fakeWatcher = new EventEmitter();
    fakeWatcher.subscribe = () => {};
    fakeWatcher.unsubscribe = () => {};
    fakeWatcher.closeAll = () => {};

    app = createAppServer({
      host: "127.0.0.1",
      port: 0,
      homeDir,
      configDir: cfgDir,
      geminiRoot,
      projectsDir,
      auth,
      acpBridge: fakeAcp,
      transcriptWatcher: fakeWatcher,
      terminalManager: { shutdownAll() {} },
      defaultConfigOverrides: { defaultCwd },
    });

    await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
    const { port } = app.server.address();
    const base = `http://127.0.0.1:${port}`;
    const headers = {
      "Content-Type": "application/json",
      Origin: base,
      Cookie: `${COOKIE_NAME}=${token}`,
    };

    const createRes = await fetch(`${base}/api/sessions`, {
      method: "POST",
      headers,
      body: JSON.stringify({ projectId: "proj-gen", additionalDirectories: [] }),
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    assert.equal(createCalls.length, 1);
    assert.equal(createCalls[0].cwd, path.resolve(homeDir));
    assert.notEqual(createCalls[0].cwd, defaultCwd);
    assert.equal(created.cwd, "");
    assert.equal(created.projectId, "proj-gen");
    assert.equal(created.projectName, "general");
    assert.equal(created.projectKey, "proj-gen");
    assert.equal(created.projectCwd, "");
    assert.deepEqual(created.projectWorkspacePaths, []);

    const envGenRes = await fetch(
      `${base}/api/workspace/environment?sessionId=s-gen-new&cwd=`,
      { headers },
    );
    assert.equal(envGenRes.status, 200);
    const envGen = await envGenRes.json();
    assert.deepEqual(envGen.environment.find((r) => r[0] === "Project"), ["Project", "general"]);
    assert.deepEqual(envGen.environment.find((r) => r[0] === "Workspace"), ["Workspace", "None"]);

    // Even after Antigravity writes conversation_summaries.db with default-cli-project + homeDir URI, s-gen-new stays in general without ~ cwd leakage
    const sumDb = new DatabaseSync(path.join(geminiRoot, "conversation_summaries.db"));
    sumDb
      .prepare(
        "INSERT INTO conversation_summaries (conversation_id, title, parent_conversation_id, agent_name, workspace_uris, project_id) VALUES (?, ?, '', '', ?, ?)",
      )
      .run("s-gen-new", "Gen DB Title", JSON.stringify([pathToFileURL(homeDir).href]), "default-cli-project");
    sumDb.close();
    const bumpDb = new Date(Date.now() + 2000);
    fs.utimesSync(path.join(geminiRoot, "conversation_summaries.db"), bumpDb, bumpDb);

    const sessRes = await fetch(`${base}/api/sessions`, { headers });
    assert.equal(sessRes.status, 200);
    const sessJson = await sessRes.json();
    const fetched = sessJson.sessions.find((s) => s.sessionId === "s-gen-new");
    assert.ok(fetched);
    assert.equal(fetched.cwd, "");
    assert.equal(fetched.projectId, "proj-gen");
    assert.equal(fetched.projectName, "general");
    assert.equal(fetched.projectKey, "proj-gen");
    assert.equal(fetched.projectCwd, "");
    assert.deepEqual(fetched.projectWorkspacePaths, []);
    assert.ok(
      sessJson.projects.some(
        (p) => p.id === "proj-gen" && p.name === "general" && p.cwd === "" && typeof p.updatedAt === "string",
      ),
    );

    // Resume and fork on folderless chat pass homeDir (never defaultCwd) and pin fork in general
    const resGen = await fetch(`${base}/api/sessions/s-gen-new/resume`, {
      method: "POST",
      headers,
      body: JSON.stringify({ cwd: "" }),
    });
    assert.equal(resGen.status, 200);
    assert.equal(resumeCalls.at(-1).cwd, path.resolve(homeDir));

    const forkGenRes = await fetch(`${base}/api/sessions/s-gen-new/fork`, {
      method: "POST",
      headers,
      body: JSON.stringify({ cwd: "" }),
    });
    assert.equal(forkGenRes.status, 201);
    const forkGen = await forkGenRes.json();
    assert.equal(forkCalls.at(-1).cwd, path.resolve(homeDir));
    assert.equal(forkGen.cwd, "");
    assert.equal(forkGen.projectId, "proj-gen");
    assert.equal(forkGen.projectName, "general");
    assert.equal(forkGen.projectCwd, "");

    // Unknown/inactive projectId returns 400 rather than silently creating in defaultCwd
    const badCreateRes = await fetch(`${base}/api/sessions`, {
      method: "POST",
      headers,
      body: JSON.stringify({ projectId: "does-not-exist" }),
    });
    assert.equal(badCreateRes.status, 400);

    // Create + deduplicate a folderless manual project via POST /api/projects { mode: "folderless" }
    const flProjRes = await fetch(`${base}/api/projects`, {
      method: "POST",
      headers,
      body: JSON.stringify({ mode: "folderless", name: "Ops Notes" }),
    });
    assert.equal(flProjRes.status, 201);
    const flProjJson = await flProjRes.json();
    assert.equal(flProjJson.project.primaryCwd, "");
    const flDupRes = await fetch(`${base}/api/projects`, {
      method: "POST",
      headers,
      body: JSON.stringify({ mode: "folderless", name: "ops notes" }),
    });
    assert.equal(flDupRes.status, 200);
    assert.equal(flDupRes.json ? (await flDupRes.json()).project.id : "", flProjJson.project.id);

    // Moving a repo chat into general preserves repo cwd while keeping general folderless
    createdById.set("s-repo-1", {
      sessionId: "s-repo-1",
      cwd: defaultCwd,
      title: "Repo Chat",
      updatedAt: "2026-12-08T10:02:00Z",
    });
    const moveToGen = await fetch(`${base}/api/sessions/s-repo-1/meta`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ projectId: "proj-gen" }),
    });
    assert.equal(moveToGen.status, 200);
    const afterMoveJson = await (await fetch(`${base}/api/sessions`, { headers })).json();
    const movedRepo = afterMoveJson.sessions.find((s) => s.sessionId === "s-repo-1");
    assert.equal(movedRepo.projectId, "proj-gen");
    assert.equal(movedRepo.projectName, "general");
    assert.equal(movedRepo.cwd, defaultCwd);
    assert.equal(movedRepo.projectCwd, "");
    assert.deepEqual(movedRepo.projectWorkspacePaths, []);
    const genCatalogAfterMove = afterMoveJson.projects.find((p) => p.id === "proj-gen");
    assert.equal(genCatalogAfterMove.cwd, "");
    assert.deepEqual(genCatalogAfterMove.workspacePaths, []);

    // Moving via a merged source project ID resolves canonical target, and projectId: null restores default grouping
    app.stateStore.mergeProjects({ sourceIds: [flProjJson.project.id], targetId: "proj-gen" });
    const moveViaMerged = await fetch(`${base}/api/sessions/s-repo-1/meta`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ projectId: flProjJson.project.id }),
    });
    assert.equal(moveViaMerged.status, 200);
    assert.equal((await moveViaMerged.json()).meta.projectOverrideId, "proj-gen");

    const resetMove = await fetch(`${base}/api/sessions/s-repo-1/meta`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ projectId: null }),
    });
    assert.equal(resetMove.status, 200);
    const afterResetJson = await (await fetch(`${base}/api/sessions`, { headers })).json();
    const resetRepo = afterResetJson.sessions.find((s) => s.sessionId === "s-repo-1");
    assert.equal(resetRepo.projectId, "proj-agy");
    assert.equal(resetRepo.projectName, "agyremote");
  } finally {
    if (app) await app.shutdown();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("NodeRegistry.listRemoteInventory emits SQL projects including folderless entries when !inv and isolates folderless sessions", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-proj-remote-sql-"));
  let stateStore = null;
  let nodeRegistry = null;
  let chatMetaStore = null;
  try {
    stateStore = new StateStore({ configDir: tmp });
    chatMetaStore = new ChatMetaStore({ configDir: tmp, stateStore });
    nodeRegistry = new NodeRegistry({ configDir: tmp, stateStore });
    const pairedCode = nodeRegistry.createPairCode({ label: "PC" });
    nodeRegistry.redeemPairCode({
      code: pairedCode.code,
      label: "PC",
      platform: "win32",
      arch: "x64",
      hostname: "win-pc",
      appVersion: "0.4.6",
    });

    stateStore.syncExternalProjects(pairedCode.nodeId, "PC", [
      { id: "pc-proj-1", name: "win-app", workspacePaths: ["C:\\Users\\dev\\Projects\\win-app"] },
      { id: "pc-proj-folderless", name: "swarm/swarm_board", workspacePaths: [] },
    ]);

    const inv = nodeRegistry.listRemoteInventory({ chatMetaStore });
    const pcFolder = inv.projects.find((p) => p.name === "win-app");
    const pcFolderless = inv.projects.find((p) => p.name === "swarm/swarm_board");
    assert.ok(pcFolder);
    assert.equal(pcFolder.nodeId, pairedCode.nodeId);
    assert.equal(pcFolder.cwd, "C:\\Users\\dev\\Projects\\win-app");
    assert.equal(pcFolder.cwdExists, true);
    assert.ok(pcFolderless);
    assert.equal(pcFolderless.nodeId, pairedCode.nodeId);
    assert.equal(pcFolderless.cwd, "");
    assert.equal(pcFolderless.cwdExists, false);
    assert.equal(pcFolderless.key, `node:${pairedCode.nodeId}:pc-proj-folderless`);

    // Simulate live remote inventory with a session in spoke homeDir assigned to folderless swarm/swarm_board, and another repo session moved to it
    nodeRegistry._setNodeInventory(pairedCode.nodeId, {
      homeDir: "C:\\Users\\dev",
      defaultParentDir: "~\\Projects",
      pathSep: "\\",
      projects: [
        { id: "pc-proj-1", key: "pc-proj-1", name: "win-app", cwd: "C:\\Users\\dev\\Projects\\win-app", workspacePaths: ["C:\\Users\\dev\\Projects\\win-app"] },
        { id: "pc-proj-folderless", key: "pc-proj-folderless", name: "swarm/swarm_board", cwd: "", cwdExists: false, workspacePaths: [] },
      ],
      sessions: [
        {
          sessionId: "pc-sess-home-fl",
          cwd: "c:\\users\\dev",
          projectId: "pc-proj-folderless",
          projectKey: "pc-proj-folderless",
          projectName: "swarm/swarm_board",
          projectCwd: "C:\\Users\\dev",
          projectWorkspacePaths: ["C:\\Users\\dev"],
          title: "Folderless remote",
          updatedAt: "2026-12-08T10:10:00Z",
        },
        {
          sessionId: "pc-sess-moved-repo",
          cwd: "C:\\Users\\dev\\Projects\\win-app",
          projectId: "pc-proj-1",
          projectKey: "pc-proj-1",
          projectName: "win-app",
          projectCwd: "C:\\Users\\dev\\Projects\\win-app",
          projectWorkspacePaths: ["C:\\Users\\dev\\Projects\\win-app"],
          title: "Repo moved to folderless",
          updatedAt: "2026-12-08T10:05:00Z",
        },
      ],
      workspaces: [],
      skillCommands: [],
      loadedSessions: [],
    });
    chatMetaStore.update("pc-sess-moved-repo", {
      projectId: "node:" + pairedCode.nodeId + ":pc-proj-folderless",
      nodeId: pairedCode.nodeId,
    });
    nodeRegistry.saveTranscriptCache(pairedCode.nodeId, "pc-sess-moved-repo", {
      sessionId: "pc-sess-moved-repo",
      cwd: "C:\\Users\\dev\\Projects\\win-app",
      projectId: "pc-proj-1",
      projectCwd: "C:\\Users\\dev\\Projects\\win-app",
      projectWorkspacePaths: ["C:\\Users\\dev\\Projects\\win-app"],
      messages: [],
    });

    const liveInv = nodeRegistry.listRemoteInventory({ chatMetaStore });
    const flRemote = liveInv.sessions.find((s) => s.sessionId === "pc-sess-home-fl");
    assert.equal(flRemote.cwd, "");
    assert.equal(flRemote.projectCwd, "");
    assert.deepEqual(flRemote.projectWorkspacePaths, []);

    const movedRemote = liveInv.sessions.find((s) => s.sessionId === "pc-sess-moved-repo");
    assert.equal(movedRemote.cwd, "C:\\Users\\dev\\Projects\\win-app");
    assert.equal(movedRemote.projectId, "pc-proj-folderless");
    assert.equal(movedRemote.projectName, "swarm/swarm_board");
    assert.equal(movedRemote.projectCwd, "");
    assert.deepEqual(movedRemote.projectWorkspacePaths, []);

    const cachedMoved = nodeRegistry.getCachedTranscript(pairedCode.nodeId, "pc-sess-moved-repo", {
      chatMetaStore,
    });
    assert.equal(cachedMoved.projectId, "pc-proj-folderless");
    assert.equal(cachedMoved.projectName, "swarm/swarm_board");
    assert.equal(cachedMoved.projectCwd, "");
    assert.deepEqual(cachedMoved.projectWorkspacePaths, []);
  } finally {
    nodeRegistry?.closeAll?.();
    stateStore?.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("uriToFsPath normalizes legacy two-slash Windows URIs and preserves #, ?, and % in file:// URIs", () => {
  for (const platform of ["win32", "linux"]) {
    assert.equal(uriToFsPath("file://C:/Users/foo", { platform }), "C:\\Users\\foo");
    assert.equal(uriToFsPath("file://c:/Users/foo", { platform }), "c:\\Users\\foo");
    assert.equal(uriToFsPath("file://C%3A/Users/foo", { platform }), "C:\\Users\\foo");
    assert.equal(uriToFsPath("file://C:", { platform }), "C:\\");
    assert.equal(uriToFsPath("file:///C:", { platform }), "C:\\");
  }

  assert.equal(
    uriToFsPath("file:///home/u/c#/100%/q?1/SKILL.md", { platform: "linux" }),
    "/home/u/c#/100%/q?1/SKILL.md",
  );
  assert.equal(
    uriToFsPath("file:///home/u/c%23/q%3F1/foo%2520bar/SKILL.md", { platform: "linux" }),
    "/home/u/c#/q?1/foo%20bar/SKILL.md",
  );
  assert.equal(fsPathToFileUri("/home/u/c#/q?1/SKILL.md", { platform: "linux" }), "file:///home/u/c%23/q%3F1/SKILL.md");
});

test("POST /api/projects allows sharing folder across ksf and ko6lvm-mcp, and POST /api/sessions + /fork pin chat_overrides", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-proj-shared-folder-"));
  let app = null;
  try {
    const homeDir = path.join(tmp, "home");
    const cfgDir = path.join(tmp, "cfg");
    const projectsDir = path.join(tmp, "config", "projects");
    const geminiRoot = path.join(tmp, "antigravity-cli");
    const projectsRoot = path.join(homeDir, "Projects");
    fs.mkdirSync(projectsRoot, { recursive: true });
    fs.mkdirSync(cfgDir, { recursive: true });

    writeProjectJson(projectsDir, "0a53cb9e-e12f-4a4c-b15e-2526849a8f7e.json", {
      id: "0a53cb9e-e12f-4a4c-b15e-2526849a8f7e",
      name: "ksf",
      projectResources: { resources: [{ folderUri: pathToFileURL(projectsRoot).href }] },
    });
    createSyntheticSummaryDb(geminiRoot, [
      {
        cid: "s-ksf-existing",
        title: "ksfgfn main",
        projectId: "0a53cb9e-e12f-4a4c-b15e-2526849a8f7e",
        workspaceUris: JSON.stringify([pathToFileURL(projectsRoot).href]),
      },
    ]);

    const auth = new AuthStore({ configDir: cfgDir, envPassword: "secret" });
    const { token } = auth.createSession({ ip: "127.0.0.1", userAgent: "node-test" });
    let nextSeq = 1;
    const createdById = new Map([
      [
        "s-ksf-existing",
        {
          sessionId: "s-ksf-existing",
          cwd: projectsRoot,
          title: "ksfgfn main",
          updatedAt: "2026-12-01T05:40:16Z",
        },
      ],
    ]);

    const fakeAcp = new EventEmitter();
    fakeAcp.getStatus = () => ({ connected: true, version: "1.5.25", name: "Mock ACP" });
    fakeAcp.listSessions = async () => [...createdById.values()];
    fakeAcp.createSession = async ({ cwd }) => {
      const sess = {
        sessionId: `s-created-${nextSeq++}`,
        cwd,
        title: "New conversation",
        updatedAt: new Date(Date.UTC(2026, 11, 16, 12, nextSeq)).toISOString(),
      };
      createdById.set(sess.sessionId, sess);
      return sess;
    };
    fakeAcp.agentCapabilities = { sessionCapabilities: { fork: {} } };
    fakeAcp.forkSession = async ({ sessionId, cwd }) => {
      const forked = {
        sessionId: `${sessionId}-fork`,
        cwd,
        title: "Forked chat",
        updatedAt: new Date(Date.UTC(2026, 11, 16, 13, 0)).toISOString(),
      };
      createdById.set(forked.sessionId, forked);
      return forked;
    };
    fakeAcp.getSessionPage = () => null;
    fakeAcp.getLoadedSession = () => null;
    fakeAcp.syncTranscriptFromDiskPage = () => false;
    fakeAcp.setSessionLocalTitle = () => true;
    fakeAcp.chatModelStore = { resolve: () => ({ kind: "single", model: "gemini-4-neon", effort: "high", userMode: "default" }) };
    fakeAcp.shutdown = async () => {};

    const fakeWatcher = new EventEmitter();
    fakeWatcher.subscribe = () => {};
    fakeWatcher.unsubscribe = () => {};
    fakeWatcher.closeAll = () => {};

    app = createAppServer({
      host: "127.0.0.1",
      port: 0,
      homeDir,
      configDir: cfgDir,
      geminiRoot,
      projectsDir,
      auth,
      acpBridge: fakeAcp,
      transcriptWatcher: fakeWatcher,
      terminalManager: { shutdownAll() {} },
    });

    await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
    const { port } = app.server.address();
    const base = `http://127.0.0.1:${port}`;
    const headers = {
      "Content-Type": "application/json",
      Origin: base,
      Cookie: `${COOKIE_NAME}=${token}`,
    };

    // Register ko6lvm-mcp sharing projectsRoot with existing Antigravity project ksf
    const regRes = await fetch(`${base}/api/projects`, {
      method: "POST",
      headers,
      body: JSON.stringify({ mode: "existing", path: projectsRoot, name: "ko6lvm-mcp" }),
    });
    assert.equal(regRes.status, 201);
    const regJson = await regRes.json();
    assert.equal(regJson.created, true);
    const ko6lvmProj = regJson.project;
    assert.equal(ko6lvmProj.name, "ko6lvm-mcp");
    assert.notEqual(ko6lvmProj.id, "0a53cb9e-e12f-4a4c-b15e-2526849a8f7e");

    const listedProjs = await fetch(`${base}/api/projects`, { headers }).then((r) => r.json());
    assert.equal(listedProjs.projects.find((p) => p.id === "0a53cb9e-e12f-4a4c-b15e-2526849a8f7e")?.name, "ksf");
    assert.equal(listedProjs.projects.find((p) => p.id === ko6lvmProj.id)?.name, "ko6lvm-mcp");

    // Start a chat inside ko6lvm-mcp -> pinned in chat_overrides even after conversation_summaries writes default-cli-project
    const mcpChatRes = await fetch(`${base}/api/sessions`, {
      method: "POST",
      headers,
      body: JSON.stringify({ projectId: ko6lvmProj.id, cwd: projectsRoot }),
    });
    assert.equal(mcpChatRes.status, 201);
    const mcpChat = await mcpChatRes.json();
    assert.equal(mcpChat.projectId, ko6lvmProj.id);
    assert.equal(mcpChat.projectName, "ko6lvm-mcp");
    assert.equal(app.stateStore.getChatOverride(mcpChat.sessionId)?.projectOverrideId, ko6lvmProj.id);

    const sumDb = new DatabaseSync(path.join(geminiRoot, "conversation_summaries.db"));
    sumDb
      .prepare(
        "INSERT INTO conversation_summaries (conversation_id, title, parent_conversation_id, agent_name, workspace_uris, project_id) VALUES (?, ?, '', '', ?, ?)",
      )
      .run(mcpChat.sessionId, "Barebones Test MCP Server", JSON.stringify([pathToFileURL(projectsRoot).href]), "default-cli-project");
    sumDb.close();
    const bump = new Date(Date.now() + 2000);
    fs.utimesSync(path.join(geminiRoot, "conversation_summaries.db"), bump, bump);

    // Start a chat inside external project ksf -> ALSO pins chat_overrides.project_override_id
    const ksfChatRes = await fetch(`${base}/api/sessions`, {
      method: "POST",
      headers,
      body: JSON.stringify({ projectId: "0a53cb9e-e12f-4a4c-b15e-2526849a8f7e", cwd: projectsRoot }),
    });
    assert.equal(ksfChatRes.status, 201);
    const ksfChat = await ksfChatRes.json();
    assert.equal(ksfChat.projectId, "0a53cb9e-e12f-4a4c-b15e-2526849a8f7e");
    assert.equal(
      app.stateStore.getChatOverride(ksfChat.sessionId)?.projectOverrideId,
      "0a53cb9e-e12f-4a4c-b15e-2526849a8f7e",
    );

    const sessAfterRes = await fetch(`${base}/api/sessions`, { headers }).then((r) => r.json());
    assert.equal(sessAfterRes.sessions.find((s) => s.sessionId === mcpChat.sessionId)?.projectId, ko6lvmProj.id);
    assert.equal(
      sessAfterRes.sessions.find((s) => s.sessionId === "s-ksf-existing")?.projectId,
      "0a53cb9e-e12f-4a4c-b15e-2526849a8f7e",
    );

    // Forking the ko6lvm-mcp chat also pins chat_overrides.project_override_id on the fork
    const forkRes = await fetch(`${base}/api/sessions/${encodeURIComponent(mcpChat.sessionId)}/fork`, {
      method: "POST",
      headers,
      body: JSON.stringify({ cwd: projectsRoot }),
    });
    assert.equal(forkRes.status, 201);
    const forked = await forkRes.json();
    assert.equal(forked.projectId, ko6lvmProj.id);
    assert.equal(app.stateStore.getChatOverride(forked.sessionId)?.projectOverrideId, ko6lvmProj.id);
  } finally {
    if (app) await app.shutdown();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
