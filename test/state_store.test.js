import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { StateStore, makeProjectAliasKey } from "../lib/state_store.js";
import { atomicWriteFileSync } from "../lib/config.js";

function mkTempDir(prefix = "agyremote-statestore-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test("StateStore creates WAL sqlite (0600) and performs one-time read-only migration of chat_meta.json", () => {
  const dir = mkTempDir();
  try {
    const legacyPath = path.join(dir, "chat_meta.json");
    const legacyData = {
      "sess-a": {
        customTitle: "Migrated Title",
        archived: true,
        archivedAt: "2026-11-20T10:00:00.000Z",
        updatedAt: "2026-11-20T10:00:00.000Z",
      },
      "../bad": { customTitle: "Ignored" },
    };
    atomicWriteFileSync(legacyPath, JSON.stringify(legacyData), 0o600);

    const store = new StateStore({ configDir: dir });
    if (process.platform !== "win32") {
      assert.equal(fs.statSync(store.dbPath).mode & 0o777, 0o600);
    }

    const res1 = store.migrateLegacyChatMeta(legacyPath);
    assert.equal(res1.migrated, true);
    assert.equal(res1.count, 1);

    // Original chat_meta.json remains untouched on disk as backup
    assert.equal(fs.existsSync(legacyPath), true);

    const ov = store.getChatOverride("sess-a");
    assert.equal(ov.customTitle, "Migrated Title");
    assert.equal(ov.archived, true);
    assert.equal(ov.archivedAt, "2026-11-20T10:00:00.000Z");
    assert.equal(ov.projectOverrideId, null);

    // Second migration call is a no-op and won't overwrite newer edits
    store.updateChatOverride("sess-a", { title: "Updated In SQLite" });
    const res2 = store.migrateLegacyChatMeta(legacyPath);
    assert.equal(res2.migrated, false);
    assert.equal(store.getChatOverride("sess-a").customTitle, "Updated In SQLite");

    store.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("StateStore manages explicit projects, suppresses resurrection of hidden projects, and merges safely", () => {
  const dir = mkTempDir();
  try {
    const store = new StateStore({ configDir: dir });

    // Seed external Antigravity projects
    store.syncExternalProjects("local", "Linux", [
      { id: "uuid-alpha", name: "alpha", workspacePaths: ["/home/u/code/alpha"] },
      { id: "uuid-beta", name: "beta", workspacePaths: ["/home/u/code/beta"] },
    ]);

    assert.equal(store.listProjects({ nodeId: "local" }).length, 2);
    assert.equal(store.getProject("uuid-alpha").externalId, "uuid-alpha");

    // Register manual project outside ~/Projects
    const manual = store.registerProject({
      nodeId: "local",
      nodeLabel: "Linux",
      name: "Custom Repo",
      workspacePaths: ["/opt/repos/custom"],
    });
    assert.equal(manual.created, true);
    assert.equal(manual.project.name, "Custom Repo");

    // Remove uuid-beta with archiveSessionIds -> hidden = 1, chat archived, external sync never resurrects it
    store.removeProject("uuid-beta", { archiveSessionIds: ["sess-b1"] });
    assert.equal(store.getChatOverride("sess-b1").archived, true);
    assert.equal(
      store.listProjects({ nodeId: "local" }).some((p) => p.id === "uuid-beta"),
      false,
    );
    store._lastExternalSyncSig.clear();
    store.syncExternalProjects("local", "Linux", [
      { id: "uuid-alpha", name: "alpha", workspacePaths: ["/home/u/code/alpha"] },
      { id: "uuid-beta", name: "beta", workspacePaths: ["/home/u/code/beta"] },
    ]);
    assert.equal(
      store.listProjects({ nodeId: "local" }).some((p) => p.id === "uuid-beta"),
      false,
    );

    // Restoring by path unhides hidden project instead of duplicating
    const restored = store.registerProject({
      nodeId: "local",
      name: "Beta Restored",
      workspacePaths: ["/home/u/code/beta"],
    });
    assert.equal(restored.restored, true);
    assert.equal(restored.project.id, "uuid-beta");
    assert.equal(restored.project.hidden, false);

    // Move chat across projects & merge transitive chain
    store.moveChatsToProject(["sess-m1"], "uuid-beta");
    assert.equal(store.getChatOverride("sess-m1").projectOverrideId, "uuid-beta");

    const merged1 = store.mergeProjects({
      sourceIds: ["uuid-beta"],
      targetId: manual.project.id,
    });
    assert.ok(merged1.workspacePaths.includes("/home/u/code/beta"));
    assert.equal(store.getChatOverride("sess-m1").projectOverrideId, manual.project.id);
    assert.equal(store.resolveCanonicalProjectId("uuid-beta"), manual.project.id);
    assert.equal(
      store.resolveProjectForLookup({ nodeId: "local", projectId: "uuid-beta" })?.project?.id,
      manual.project.id,
    );

    // Second merge flattens transitive merged_into_id chain
    const merged2 = store.mergeProjects({
      sourceIds: [manual.project.id],
      targetId: "uuid-alpha",
      targetName: "Alpha Unified",
    });
    assert.equal(merged2.name, "Alpha Unified");
    assert.ok(merged2.workspacePaths.includes("/home/u/code/beta"));
    assert.ok(merged2.workspacePaths.includes("/opt/repos/custom"));
    assert.equal(store.resolveCanonicalProjectId("uuid-beta"), "uuid-alpha");
    assert.equal(store.getChatOverride("sess-m1").projectOverrideId, "uuid-alpha");

    // Live cross-device merge rejected; deleted cross-device merge allowed
    const macLive = store.registerProject({
      nodeId: "mac",
      nodeLabel: "Mac",
      name: "Mac Project",
      workspacePaths: ["/Users/u/mac-proj"],
    }).project;
    assert.throws(
      () => store.mergeProjects({ sourceIds: [macLive.id], targetId: "uuid-alpha" }),
      (err) => err.statusCode === 400,
    );

    store.removeProject(macLive.id, { markDeletedOnDisk: true });
    const crossMerged = store.mergeProjects({
      sourceIds: [macLive.id],
      targetId: "uuid-alpha",
    });
    // Cross-device merge does NOT pollute Linux target's workspacePaths with Mac path
    assert.equal(crossMerged.workspacePaths.includes("/Users/u/mac-proj"), false);
    assert.equal(store.resolveCanonicalProjectId(macLive.id), "uuid-alpha");

    store.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("StateStore usage ledger strips monitor steps from transcripts, supports tombstones, spoke promotion, and safe purge", () => {
  const dir = mkTempDir();
  try {
    const store = new StateStore({ configDir: dir });

    store.upsertUsageBatch({
      nodeId: "local",
      nodeLabel: "Linux",
      upsertedTranscripts: [
        {
          cid: "cid-1",
          mtimeNs: "100",
          size: 512,
          firstTsMs: 1000,
          lastTsMs: 2000,
          steps: [
            { step_index: 1, step_type: "PLANNER_RESPONSE", ts_ms: 1000, input_tokens: 100, output_tokens: 50, total_tokens: 150 },
            { step_index: 2, step_type: "SAFETY_MONITOR", is_monitor: true, monitor_id: "m1", ts_ms: 1500, input_tokens: 40, output_tokens: 5, total_tokens: 45 },
          ],
        },
      ],
      metaEntries: [
        { cid: "cid-1", title: "Live Chat", parent_id: "", agent_name: "", workspace_uris: "", project_id: "p1", project_name: "proj-1" },
      ],
      monitorEvents: [
        { monitor_id: "m1", ts_ms: 1500, monitor_name: "sir_flash_lite", monitor_stage: 2, input_tokens: 40, output_tokens: 5, total_tokens: 45 },
      ],
    });

    assert.equal(store.hasCommittedTranscript("cid-1"), true);
    assert.equal(store.hasCommittedTranscript("missing-cid"), false);

    // Purging a live transcript is refused
    assert.throws(
      () => store.purgeDeletedUsage({ cid: "cid-1" }),
      (err) => err.statusCode === 400,
    );

    const ledger1 = store.loadUsageLedger();
    assert.equal(ledger1.transcripts.get("cid-1").steps.length, 1); // monitor step stripped
    assert.equal(ledger1.transcripts.get("cid-1").deletedOnDisk, false);
    assert.equal(ledger1.monitorEvents.length, 1);

    // Tombstone on disk deletion preserves steps & meta
    store.upsertUsageBatch({ nodeId: "local", tombstonedCids: ["cid-1"] });
    const ledger2 = store.loadUsageLedger();
    assert.equal(ledger2.transcripts.get("cid-1").deletedOnDisk, true);
    assert.equal(ledger2.transcripts.get("cid-1").steps.length, 1);

    // Reappearance clears deleted_on_disk_at
    store.upsertUsageBatch({
      nodeId: "local",
      upsertedTranscripts: [
        {
          cid: "cid-1",
          mtimeNs: "200",
          size: 600,
          firstTsMs: 1000,
          lastTsMs: 3000,
          steps: [{ step_index: 1, step_type: "PLANNER_RESPONSE", ts_ms: 1000, input_tokens: 100, output_tokens: 50, total_tokens: 150 }],
        },
      ],
    });
    assert.equal(store.loadUsageLedger().transcripts.get("cid-1").deletedOnDisk, false);

    // Spoke promotion preserves nodeId and nodeLabel
    const spokeCache = {
      projectsById: new Map([["sp1", { id: "sp1", name: "MacApp", workspace_uris: ["file:///Users/u/MacApp"] }]]),
      rawTranscripts: new Map([
        [
          "cid-mac-1",
          {
            cid: "cid-mac-1",
            mtimeNs: "50",
            size: 120,
            firstTsMs: 5000,
            lastTsMs: 6000,
            steps: [
              { step_index: 1, step_type: "PLANNER_RESPONSE", ts_ms: 5000, input_tokens: 20, output_tokens: 10, total_tokens: 30 },
            ],
          },
        ],
      ]),
      meta: new Map([
        ["cid-mac-1", { cid: "cid-mac-1", title: "Mac Chat", project_id: "sp1", project_name: "MacApp" }],
      ]),
    };
    const prom = store.promoteSpokeUsageToHub("mac", "MacBook", spokeCache);
    assert.equal(prom.promotedTranscripts, 1);
    assert.equal(prom.promotedProjects, 1);
    const macLedger = store.loadUsageLedger({ nodeId: "mac" });
    assert.equal(macLedger.transcripts.get("cid-mac-1").nodeLabel, "MacBook");
    assert.equal(macLedger.transcripts.get("cid-mac-1").deletedOnDisk, true);

    // Explicit purge removes promoted deleted Mac project & transcript, leaving live cid-1 intact
    const purged = store.purgeDeletedUsage({ projectId: "node:mac:sp1" });
    assert.equal(purged.purgedTranscripts, 1);
    assert.equal(purged.purgedProjects, 1);
    assert.equal(store.hasCommittedTranscript("cid-1"), true);
    assert.equal(store.hasCommittedTranscript("cid-mac-1"), false);

    assert.ok(makeProjectAliasKey("local", "path", "/tmp/A").startsWith("local:path:"));
    const stats = store.getLedgerStats();
    assert.equal(stats.liveTranscripts, 1);
    assert.ok(stats.dbBytes > 0);

    store.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("StateStore read-cache invalidates across writes/rollback, returns retired node summaries & committed CIDs, and hides outside-of-project", () => {
  const dir = mkTempDir("agyremote-statestore-cache-");
  try {
    const store = new StateStore({ configDir: dir });

    // syncExternalProjects excludes outside-of-project, and hide_outside_of_project_v1 hides pre-existing sentinel rows
    const regKeep = store.registerProject({
      nodeId: "local",
      name: "KeepApp",
      workspacePaths: ["/tmp/keep-app"],
    });
    const keepId = regKeep.project.id;
    store.syncExternalProjects("local", "Linux", [
      { id: "outside-of-project", name: "outside-of-project", workspacePaths: [] },
    ]);

    const listedBefore = store.listProjects();
    assert.equal(listedBefore.some((p) => p.id === keepId), true);
    assert.equal(listedBefore.some((p) => p.id === "outside-of-project"), false);

    // Simulate legacy pre-v0.4.1 unhidden outside-of-project row -> reopen hides it cleanly
    store.db
      .prepare(
        `INSERT INTO projects (id, external_id, node_id, node_label, name, primary_cwd, workspace_paths_json, source, hidden, created_at, updated_at)
         VALUES ('outside-of-project', 'outside-of-project', 'local', 'Linux', 'outside-of-project', '', '[]', 'agy', 0, '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z')`,
      )
      .run();
    store.db.prepare("DELETE FROM schema_meta WHERE key = 'hide_outside_of_project_v1'").run();
    store.close();
    const reopened = new StateStore({ configDir: dir });
    assert.equal(reopened.listProjects().some((p) => p.id === "outside-of-project"), false);

    // Override read cache hits and invalidates cleanly across move & tx rollback (bypassing cache while _inTx=true)
    reopened.moveChatsToProject(["cid-r1"], keepId);
    assert.equal(reopened.getChatOverride("cid-r1")?.projectOverrideId, keepId);
    assert.throws(() => {
      reopened._withTx(() => {
        reopened.db.prepare("UPDATE projects SET name = 'RolledBack' WHERE id = ?").run(keepId);
        assert.equal(reopened.getProject(keepId)?.name, "RolledBack");
        throw new Error("abort");
      });
    }, /abort/);
    assert.equal(reopened.getProject(keepId)?.name, "KeepApp");

    // Promote retired spoke usage -> getRetiredNodeSummaries + getCommittedTranscriptCids
    reopened.promoteSpokeUsageToHub("spoke-retired", "OldMac", {
      projectsById: new Map(),
      rawTranscripts: new Map([
        [
          "cid-ret-1",
          {
            cid: "cid-ret-1",
            mtimeNs: "10",
            size: 50,
            firstTsMs: 100,
            lastTsMs: 200,
            steps: [{ step_index: 1, step_type: "PLANNER_RESPONSE", ts_ms: 100, input_tokens: 1, output_tokens: 1, total_tokens: 2 }],
          },
        ],
      ]),
      meta: new Map([["cid-ret-1", { cid: "cid-ret-1", title: "Old" }]]),
    });
    const retired = reopened.getRetiredNodeSummaries();
    assert.equal(retired.some((r) => r.nodeId === "spoke-retired" && r.nodeLabel === "OldMac"), true);
    const committed = reopened.getCommittedTranscriptCids();
    assert.equal(committed.has("cid-ret-1"), true);

    // Prefix-stripped & node-scoped canonical lookups + folderless deduplication
    const fl1 = reopened.registerProject({
      nodeId: "local",
      name: "General",
      workspacePaths: [],
      source: "manual",
    });
    assert.equal(fl1.created, true);
    const flDup = reopened.registerProject({
      nodeId: "local",
      name: "general",
      workspacePaths: [],
      source: "manual",
    });
    assert.equal(flDup.created, false);
    assert.equal(flDup.project.id, fl1.project.id);
    assert.equal(reopened.resolveCanonicalProjectId(`id:${fl1.project.id}`, { nodeId: "local" }), fl1.project.id);
    assert.equal(reopened.resolveProjectForLookup({ nodeId: "local", projectKey: `id:${fl1.project.id}` })?.project?.id, fl1.project.id);
    const keepWsLookup = reopened.resolveProjectForLookup({
      nodeId: "local",
      projectKey: "ws:/tmp/keep-app",
    });
    assert.equal(keepWsLookup?.project?.id, keepId);

    const pcSwarm = reopened.registerProject({
      id: "node:pc:swarm-ext",
      nodeId: "pc",
      nodeLabel: "PC",
      name: "swarm/swarm_board",
      workspacePaths: [],
      source: "antigravity",
    }).project;
    assert.equal(
      reopened.resolveCanonicalProjectId("node:pc:id:node:pc:swarm-ext", { nodeId: "pc" }),
      pcSwarm.id,
    );

    reopened.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("StateStore allows multiple distinct projects to share a folder without hijacking or leaking aliases", () => {
  const dir = mkTempDir("agyremote-statestore-shared-");
  try {
    const store = new StateStore({ configDir: dir });

    // 1. Registering two different names on the same folder creates two distinct rows without renaming ksf
    const ksfReg = store.registerProject({
      nodeId: "local",
      nodeLabel: "Linux",
      name: "ksf",
      workspacePaths: ["/home/u/Projects"],
      source: "manual",
    });
    assert.equal(ksfReg.created, true);

    const mcpReg = store.registerProject({
      nodeId: "local",
      nodeLabel: "Linux",
      name: "ko6lvm-mcp",
      workspacePaths: ["/home/u/Projects"],
      source: "manual",
    });
    assert.equal(mcpReg.created, true);
    assert.notEqual(mcpReg.project.id, ksfReg.project.id);
    assert.equal(store.getProject(ksfReg.project.id).name, "ksf");
    assert.equal(store.getProject(mcpReg.project.id).name, "ko6lvm-mcp");

    const pathAk = makeProjectAliasKey("local", "path", "/home/u/Projects");
    assert.equal(
      store.db.prepare("SELECT target_project_id FROM project_aliases WHERE alias_key = ?").get(pathAk)?.target_project_id,
      ksfReg.project.id,
    );

    // 2. Re-registering same folder + same name deduplicates cleanly and throws 409 when allowExisting=false
    const mcpDup = store.registerProject({
      nodeId: "local",
      nodeLabel: "Linux",
      name: "ko6lvm-mcp",
      workspacePaths: ["/home/u/Projects"],
      source: "manual",
    });
    assert.equal(mcpDup.created, false);
    assert.equal(mcpDup.project.id, mcpReg.project.id);
    assert.throws(
      () =>
        store.registerProject({
          nodeId: "local",
          name: "ko6lvm-mcp",
          workspacePaths: ["/home/u/Projects"],
          allowExisting: false,
        }),
      (err) => err.statusCode === 409,
    );

    // 3 + 4. Ambiguous shared path returns null when 2+ active projects share it, resolves to sole remaining active, and doesn't get hidden while one is active
    assert.equal(store.resolveProjectForLookup({ nodeId: "local", cwd: "/home/u/Projects" }), null);

    store.removeProject(mcpReg.project.id);
    assert.equal(
      store.getHiddenWorkspacePaths("local").has("/home/u/Projects"),
      false,
      "hiding one shared-folder project must not hide the folder from ksf",
    );
    assert.equal(
      store.resolveProjectForLookup({ nodeId: "local", cwd: "/home/u/Projects" })?.project?.id,
      ksfReg.project.id,
    );

    store.removeProject(ksfReg.project.id);
    assert.equal(store.getHiddenWorkspacePaths("local").has("/home/u/Projects"), true);
    const hiddenResolved = store.resolveProjectForLookup({ nodeId: "local", cwd: "/home/u/Projects" });
    assert.equal(hiddenResolved?.project?.hidden, true);
    assert.equal(hiddenResolved?.project?.id, ksfReg.project.id);

    // Restore both via exact name for remaining checks
    const ksfRestored = store.registerProject({
      nodeId: "local",
      name: "ksf",
      workspacePaths: ["/home/u/Projects"],
    });
    assert.equal(ksfRestored.restored, true);
    assert.equal(ksfRestored.project.id, ksfReg.project.id);

    // 6. Hiding ko6lvm-mcp while ksf is still active and registering third-proj creates a third row; re-registering ko6lvm-mcp restores it
    const thirdReg = store.registerProject({
      nodeId: "local",
      name: "third-proj",
      workspacePaths: ["/home/u/Projects"],
    });
    assert.equal(thirdReg.created, true);
    assert.notEqual(thirdReg.project.id, mcpReg.project.id);
    assert.notEqual(thirdReg.project.id, ksfReg.project.id);
    assert.equal(store.getProject(mcpReg.project.id).hidden, true);

    const mcpRestored = store.registerProject({
      nodeId: "local",
      name: "ko6lvm-mcp",
      workspacePaths: ["/home/u/Projects"],
    });
    assert.equal(mcpRestored.restored, true);
    assert.equal(mcpRestored.project.id, mcpReg.project.id);
    assert.equal(mcpRestored.project.hidden, false);

    // 5. syncExternalProjects does not collapse an external project into a differently named manual project or another external project
    store.registerProject({
      nodeId: "local",
      nodeLabel: "Linux",
      name: "manual-custom",
      workspacePaths: ["/home/u/SharedManual"],
      source: "manual",
    });
    store.syncExternalProjects("local", "Linux", [
      { id: "uuid-ext-1", name: "ksf", workspacePaths: ["/home/u/SharedManual"] },
      { id: "uuid-ext-2", name: "ext-two", workspacePaths: ["/home/u/SharedManual"] },
    ]);
    const sharedManualProjs = store.listProjects({ nodeId: "local" }).filter((p) => p.primaryCwd === "/home/u/SharedManual");
    assert.equal(sharedManualProjs.length, 3);
    assert.equal(store.getProject("uuid-ext-1")?.name, "ksf");
    assert.equal(store.getProject("uuid-ext-2")?.name, "ext-two");

    store.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
