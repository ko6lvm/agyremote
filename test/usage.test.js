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
import { LiveQuotaStore } from "../lib/quota.js";
import { StateStore } from "../lib/state_store.js";
import {
  SAFETY_MONITOR_UNATTRIBUTED_CID,
  TranscriptUsageStore,
  formatUsageCsv,
  getChatDetail,
  getSessionEnvUsageSummary,
  parseIsoUtc,
  parseSince,
  queryOverview,
  queryUsage,
  queryWindowSummary,
  safeCsvCell,
} from "../lib/usage.js";
import { createAppServer } from "../server.js";

function writeTranscript(geminiRoot, cid, rows) {
  const dir = path.join(geminiRoot, "brain", cid, ".system_generated", "logs");
  fs.mkdirSync(dir, { recursive: true });
  const text = rows.map((r) => (typeof r === "string" ? r : JSON.stringify(r))).join("\n") + "\n";
  fs.writeFileSync(path.join(dir, "transcript.jsonl"), text);
}

function writeProjectJson(projectsDir, name, doc) {
  fs.mkdirSync(projectsDir, { recursive: true });
  fs.writeFileSync(path.join(projectsDir, name), JSON.stringify(doc, null, 2));
}

function writeSummaryDb(geminiRoot, rows, ftsRows = []) {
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
      ins.run(r.cid, r.title || "", r.parentId || "", r.agentName || "", r.workspaceUris || "", r.projectId || "");
    }
    const insFts = db.prepare("INSERT INTO conversations_fts (conversation_id, project) VALUES (?, ?)");
    for (const f of ftsRows) {
      insFts.run(f.cid, f.project || "");
    }
  } finally {
    db.close();
  }
}

test("parseSince and parseIsoUtc handle relative expressions, naive local timestamps, and validation", () => {
  const nowMs = Date.parse("2026-11-29T12:00:00Z");
  assert.equal(parseSince("30m", nowMs), nowMs - 30 * 60 * 1000);
  assert.equal(parseSince("2h", nowMs), nowMs - 2 * 3600 * 1000);
  assert.equal(parseSince("1w", nowMs), nowMs - 7 * 86400 * 1000);

  // Naive ISO date uses local midnight, not UTC midnight
  const expectedLocalMidnight = new Date(2026, 10, 29, 0, 0, 0, 0).getTime();
  assert.equal(parseIsoUtc("2026-11-29"), expectedLocalMidnight);
  const expectedLocalDateTime = new Date(2026, 10, 29, 8, 30, 0, 0).getTime();
  assert.equal(parseIsoUtc("2026-11-29T08:30"), expectedLocalDateTime);

  assert.throws(() => parseSince("", nowMs));
  assert.throws(() => parseSince("0m", nowMs));
  assert.throws(() => parseSince("bad_expr", nowMs));
  assert.throws(() => parseIsoUtc("2026-02-30"));
});

test("TranscriptUsageStore handles partial/dedup, checkpoint inference, AUTOSW vs SWITCH, /rewind restoration, and fork dedup", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-usage-core-"));
  try {
    const geminiRoot = path.join(tmp, "gemini");
    const projectsDir = path.join(tmp, "config", "projects");
    fs.mkdirSync(projectsDir, { recursive: true });
    const nowMs = Date.parse("2026-11-28T20:00:00Z");

    // 1. Early non-token row sets PARTIAL, duplicate line dropped, retry at new ts kept, checkpoint inferred, flash-worker billed as Hydrogen
    writeTranscript(geminiRoot, "chat-main", [
      { step_index: 0, type: "USER_INPUT", created_at: "2026-11-28T18:00:00Z", content: "hi" },
      {
        step_index: 1,
        type: "PLANNER_RESPONSE",
        created_at: "2026-11-28T19:10:00Z",
        model: "gemini-4-neon-xhigh",
        input_tokens: 1_000_000,
        cache_read_tokens: 0,
        output_tokens: 100_000,
      },
      // exact dup dropped
      {
        step_index: 1,
        type: "PLANNER_RESPONSE",
        created_at: "2026-11-28T19:10:00Z",
        model: "gemini-4-neon-xhigh",
        input_tokens: 1_000_000,
        cache_read_tokens: 0,
        output_tokens: 100_000,
      },
      // retry at new ts kept
      {
        step_index: 1,
        type: "PLANNER_RESPONSE",
        created_at: "2026-11-28T19:10:05Z",
        model: "gemini-4-neon-xhigh",
        input_tokens: 1_000_000,
        cache_read_tokens: 0,
        output_tokens: 100_000,
      },
      // checkpoint inherits neon
      {
        step_index: 2,
        type: "CHECKPOINT",
        created_at: "2026-11-28T19:11:00Z",
        input_tokens: 0,
        cache_read_tokens: 1_000_000,
        output_tokens: 20_000,
      },
      // AUTOSW via exit_plan_mode on previous step? Actually let's test SYSTEM_MESSAGE exit_plan_mode + AUTOSW back
      {
        step_index: 3,
        type: "SYSTEM_MESSAGE",
        created_at: "2026-11-28T19:12:00Z",
        content: "<SYSTEM_MESSAGE>\nPlan mode is off: execute.",
      },
      {
        step_index: 4,
        type: "PLANNER_RESPONSE",
        created_at: "2026-11-28T19:12:10Z",
        model: "gemini-4-hydrogen-xhigh",
        input_tokens: 500_000,
        cache_read_tokens: 0,
        output_tokens: 50_000,
        tool_calls: [{ name: "exit_plan_mode" }],
      },
      // GENERIC tool output mentioning "Plan mode is off:" must NOT trigger AUTOSW
      {
        step_index: 5,
        type: "GENERIC",
        created_at: "2026-11-28T19:12:20Z",
        content: "<SYSTEM_MESSAGE>\nPlan mode is off: fake",
      },
      // Manual settings switch overrides even during exec phase
      {
        step_index: 6,
        type: "USER_INPUT",
        created_at: "2026-11-28T19:13:00Z",
        content: "<USER_SETTINGS_CHANGE>\nModel Selection: gemini-4-carbon",
      },
      {
        step_index: 7,
        type: "PLANNER_RESPONSE",
        created_at: "2026-11-28T19:13:10Z",
        model: "gemini-4-carbon",
        input_tokens: 400_000,
        cache_read_tokens: 100_000,
        output_tokens: 20_000,
      },
    ]);

    // 2. Orphan chat not in DB + subagent in Claude pool + rewind case + fork child
    writeTranscript(geminiRoot, "parent-chat-z", [
      {
        step_index: 1,
        type: "PLANNER_RESPONSE",
        created_at: "2026-11-28T19:20:00Z",
        model: "gemini-4-neon-xhigh",
        input_tokens: 100_000,
        cache_read_tokens: 900_000,
        output_tokens: 10_000,
      },
      {
        step_index: 3,
        type: "PLANNER_RESPONSE",
        created_at: "2026-11-28T19:21:00Z",
        model: "gemini-4-hydrogen-xhigh",
        input_tokens: 200_000,
        cache_read_tokens: 0,
        output_tokens: 10_000,
      },
      // Rewind back to step 2 (keeps step 1 state in branchStates) with backward step_index and forward timestamp
      { step_index: 2, type: "USER_INPUT", created_at: "2026-11-28T19:22:00Z", content: "rewind here" },
      // Resumed on same neon model -> restored prompt = 1M, cache = 200k => rewind cold = min(900k, 1M - 200k) = 800k
      {
        step_index: 3,
        type: "PLANNER_RESPONSE",
        created_at: "2026-11-28T19:22:05Z",
        model: "gemini-4-neon-xhigh",
        input_tokens: 900_000,
        cache_read_tokens: 200_000,
        output_tokens: 10_000,
      },
    ]);

    // Fork child copies parent-chat-z prefix and adds a Claude turn after fork
    writeTranscript(geminiRoot, "child-fork-a", [
      {
        step_index: 1,
        type: "PLANNER_RESPONSE",
        created_at: "2026-11-28T19:20:00Z",
        model: "gemini-4-neon-xhigh",
        input_tokens: 100_000,
        cache_read_tokens: 900_000,
        output_tokens: 10_000,
      },
      {
        step_index: 2,
        type: "PLANNER_RESPONSE",
        created_at: "2026-11-28T19:23:00Z",
        model: "claude-opus-5-5",
        input_tokens: 500_000,
        cache_read_tokens: 500_000,
        output_tokens: 10_000,
      },
    ]);

    // Subagent on chat-main running Claude
    writeTranscript(geminiRoot, "sub-claude-1", [
      {
        step_index: 1,
        type: "PLANNER_RESPONSE",
        created_at: "2026-11-28T19:15:00Z",
        model: "claude-sonnet-5-5",
        input_tokens: 1_000_000,
        cache_read_tokens: 0,
        output_tokens: 100_000,
      },
    ]);

    writeSummaryDb(geminiRoot, [
      { cid: "chat-main", title: "Main chat" },
      { cid: "parent-chat-z", title: "Parent Z" },
      { cid: "child-fork-a", title: "Fork A", parentId: "parent-chat-z", agentName: "fork" },
      { cid: "sub-claude-1", title: "Claude sub", parentId: "chat-main", agentName: "reviewer" },
    ]);

    const store = new TranscriptUsageStore({ geminiRoot, projectsDir });
    const usage = queryUsage(store, { since: "1h", group: "grouped", pool: "all", nowMs });

    const byCid = Object.fromEntries(usage.chats.map((c) => [c.cid, c]));
    assert.equal(byCid["chat-main"].status, "PARTIAL"); // USER_INPUT at 18:00 < cutoff 19:00
    assert.equal(byCid["chat-main"].calls_in_window, 6); // 5 main + 1 claude subagent
    assert.equal(byCid["chat-main"].subagent_count, 1);
    assert.equal(byCid["chat-main"].auto_switch_count, 1); // neon -> hydrogen via SYSTEM_MESSAGE plan off
    assert.equal(byCid["chat-main"].switch_count, 1); // hydrogen -> carbon via USER_SETTINGS_CHANGE

    // parent-chat-z owns prefix + rewind; child-fork-a owns only claude step (no double rewind count!)
    const pRow = byCid["parent-chat-z"];
    assert.equal(pRow.calls_in_window, 4); // 3 from parent + 1 from child-fork-a
    assert.equal(pRow.rewind_count, 1);
    assert.equal(pRow.rewind_re_uncached_tokens, 800_000);
    // Rewind avoided false switch when restored back to neon
    assert.equal(pRow.subagents[0].cid, "child-fork-a");
    assert.equal(pRow.subagents[0].calls_in_window, 1);
    assert.equal(pRow.subagents[0].switch_count, 1); // post-fork switch neon -> claude preserved

    // Pool filter isolates Claude steps
    const claudeOnly = queryUsage(store, { since: "1h", group: "grouped", pool: "claude", nowMs });
    assert.equal(claudeOnly.summary.calls, 2);
    assert.equal(claudeOnly.summary.gemini_cost_usd, 0);
    assert.ok(claudeOnly.summary.claude_cost_usd > 0);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("TranscriptUsageStore rewind edge cases: step-0 reset, simultaneous rewind+switch, multi-rewind pruning, and equal-timestamp step ordering", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-usage-rw-"));
  try {
    const geminiRoot = path.join(tmp, "gemini");
    const projectsDir = path.join(tmp, "config", "projects");
    fs.mkdirSync(projectsDir, { recursive: true });
    const nowMs = Date.parse("2026-11-28T20:00:00Z");

    // Multi-rewind + step-0 rewind + equal-timestamp ordering
    writeTranscript(geminiRoot, "multi-rw", [
      { step_index: 0, type: "USER_INPUT", created_at: "2026-11-28T19:00:00Z", content: "p0" },
      { step_index: 1, type: "PLANNER_RESPONSE", created_at: "2026-11-28T19:00:05Z", model: "gemini-4-neon-xhigh", input_tokens: 100, cache_read_tokens: 0, output_tokens: 10 },
      { step_index: 3, type: "PLANNER_RESPONSE", created_at: "2026-11-28T19:01:00Z", model: "gemini-4-neon-xhigh", input_tokens: 200, cache_read_tokens: 100, output_tokens: 10 },
      // 1st rewind to step 2 (keeps step 1 state in branchStates), switching simultaneously to hydrogen
      { step_index: 2, type: "USER_INPUT", created_at: "2026-11-28T19:03:00Z", content: "<USER_SETTINGS_CHANGE>\nModel Selection: gemini-4-hydrogen-xhigh" },
      { step_index: 3, type: "PLANNER_RESPONSE", created_at: "2026-11-28T19:03:00Z", model: "gemini-4-hydrogen-xhigh", input_tokens: 150, cache_read_tokens: 50, output_tokens: 10 },
      // 2nd rewind back to step 0 (intervening SYSTEM_MESSAGE makes next token step_index=2 = 0 + 2 <= 4)
      { step_index: 0, type: "USER_INPUT", created_at: "2026-11-28T19:03:00Z", content: "restart" },
      { step_index: 1, type: "SYSTEM_MESSAGE", created_at: "2026-11-28T19:03:00Z", content: "context note" },
      { step_index: 2, type: "PLANNER_RESPONSE", created_at: "2026-11-28T19:03:00Z", model: "gemini-4-carbon", input_tokens: 300, cache_read_tokens: 0, output_tokens: 20 },
    ]);

    const store = new TranscriptUsageStore({ geminiRoot, projectsDir });
    const detail = getChatDetail(store, "multi-rw", { since: "2h", nowMs });
    assert.ok(detail);
    // 1st rewind+switch: rewind_count=1, switch_count=1, rewind_re_uncached=0, switch_re_uncached=min(150, 100-50)=50
    // 2nd step-0 rewind: resets state completely -> switched_from=null, rewind_re_uncached=0, rewound_from_step=3
    assert.equal(detail.in_window.rewind_count, 2);
    assert.equal(detail.in_window.switch_count, 1);

    // Equal timestamps at 19:03:00 ordered newest log line first
    assert.equal(detail.steps[0].model, "gemini-4-carbon");
    assert.equal(detail.steps[0].rewound_from_step, 3);
    assert.equal(detail.steps[0].switched_from, null);
    assert.equal(detail.steps[0].rewind_re_uncached_tokens, 0);
    assert.equal(detail.steps[1].model, "gemini-4-hydrogen-xhigh");
    assert.equal(detail.steps[1].rewound_from_step, 3);
    assert.equal(detail.steps[1].switched_from, "gemini-4-neon-xhigh");
    assert.equal(detail.steps[1].re_uncached_tokens, 50);
    assert.equal(detail.steps[1].rewind_re_uncached_tokens, 0);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("TranscriptUsageStore supports collapsed projects, custom title groups without leaks, default-cli-project promotion, and HTTP /api/usage/*", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-usage-http-"));
  let app = null;
  try {
    const cfgDir = path.join(tmp, "cfg");
    const geminiRoot = path.join(tmp, "gemini");
    const projectsDir = path.join(tmp, "config", "projects");
    const wsAgy = path.join(tmp, "Projects", "agyremote");
    const wsCi = path.join(tmp, "Projects", "work-ci");
    const wsOther = path.join(tmp, "Projects", "hc-fallen-review");
    fs.mkdirSync(wsAgy, { recursive: true });
    fs.mkdirSync(wsCi, { recursive: true });
    fs.mkdirSync(wsOther, { recursive: true });

    writeProjectJson(projectsDir, "proj-agy.json", {
      id: "proj-agy",
      name: "agyremote",
      projectResources: { resources: [{ folderUri: pathToFileURL(wsAgy).href }] },
    });
    writeProjectJson(projectsDir, "proj-ci.json", {
      id: "proj-ci",
      name: "work-ci",
      projectResources: { resources: [{ folderUri: pathToFileURL(wsCi).href }] },
    });
    writeProjectJson(projectsDir, "proj-bear.json", {
      id: "proj-bear",
      name: "bear",
      projectResources: {},
    });
    writeProjectJson(projectsDir, "default-cli-project.json", {
      id: "default-cli-project",
      name: "CLI Project",
      projectResources: {},
    });

    const recentTs = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    writeTranscript(geminiRoot, "s-ci-1", [
      { step_index: 1, type: "PLANNER_RESPONSE", created_at: recentTs, model: "gemini-4-neon-xhigh", input_tokens: 1000, cache_read_tokens: 0, output_tokens: 100 },
    ]);
    writeTranscript(geminiRoot, "s-cli-agy", [
      { step_index: 1, type: "PLANNER_RESPONSE", created_at: recentTs, model: "gemini-4-neon-xhigh", input_tokens: 2000, cache_read_tokens: 0, output_tokens: 200 },
    ]);
    writeTranscript(geminiRoot, "s-bear-title", [
      { step_index: 1, type: "PLANNER_RESPONSE", created_at: recentTs, model: "gemini-4-neon-xhigh", input_tokens: 3000, cache_read_tokens: 0, output_tokens: 300 },
    ]);
    writeTranscript(geminiRoot, "s-formula", [
      { step_index: 1, type: "PLANNER_RESPONSE", created_at: recentTs, model: "gemini-4-neon-xhigh", input_tokens: 4000, cache_read_tokens: 0, output_tokens: 400 },
    ]);
    writeTranscript(geminiRoot, "s-cli-leaked", [
      { step_index: 1, type: "PLANNER_RESPONSE", created_at: recentTs, model: "gemini-4-neon-xhigh", input_tokens: 1500, cache_read_tokens: 0, output_tokens: 150 },
    ]);

    writeSummaryDb(geminiRoot, [
      { cid: "s-ci-1", title: "Secret CI SecretTitle", projectId: "proj-ci", workspaceUris: pathToFileURL(wsCi).href },
      { cid: "s-cli-agy", title: "CLI wrapper chat", projectId: "default-cli-project", workspaceUris: pathToFileURL(wsAgy).href },
      { cid: "s-cli-leaked", title: "Fallen review", projectId: "default-cli-project", workspaceUris: JSON.stringify([pathToFileURL(wsOther).href, pathToFileURL(wsAgy).href]) },
      { cid: "s-bear-title", title: "Fix polar bear parser", projectId: "proj-agy", workspaceUris: pathToFileURL(wsAgy).href },
      { cid: "s-formula", title: "=SUM(1,1) Evil", projectId: "proj-agy", workspaceUris: pathToFileURL(wsAgy).href },
    ]);

    const chatMetaStore = new ChatMetaStore({ configDir: cfgDir });
    chatMetaStore.update("s-cli-agy", { title: "Custom Agy Title" });

    const auth = new AuthStore({ configDir: cfgDir, envPassword: "secret" });
    const { token } = auth.createSession({ ip: "127.0.0.1", userAgent: "node-test" });
    const fakeAcp = new EventEmitter();
    fakeAcp.getStatus = () => ({ connected: true, version: "1.5.20", name: "Mock ACP" });
    fakeAcp.listSessions = async () => [];
    fakeAcp.getLoadedSession = () => null;
    fakeAcp.shutdown = async () => {};

    app = createAppServer({
      host: "127.0.0.1",
      port: 0,
      configDir: cfgDir,
      geminiRoot,
      projectsDir,
      chatMetaStore,
      auth,
      acpBridge: fakeAcp,
      transcriptWatcher: { subscribe() {}, unsubscribe() {}, closeAll() {}, on() {} },
      swarmWatcher: { subscribe() {}, unsubscribe() {}, closeAll() {}, on() {} },
      terminalManager: { shutdownAll() {} },
    });
    await new Promise((r) => app.server.listen(0, "127.0.0.1", r));
    const { port } = app.server.address();
    const base = `http://127.0.0.1:${port}`;
    const headers = {
      "Content-Type": "application/json",
      Origin: base,
      Cookie: `${COOKIE_NAME}=${token}`,
    };

    // Configure collapsed rules ("work-ci", "bear" must NOT collapse s-bear-title!)
    const cfgRes = await fetch(`${base}/api/usage/config`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        pricing_mode: "auto",
        collapsed_projects: ["work-ci", "bear"],
        collapsed_nicknames: { "work-ci": "Work CI" },
      }),
    });
    assert.equal(cfgRes.status, 200);
    const cfgJson = await cfgRes.json();
    assert.deepEqual(cfgJson.collapsed_projects, ["work-ci", "bear"]);
    assert.deepEqual(cfgJson.collapsed_nicknames, { "work-ci": "Work CI" });

    // Strict validation error -> 400
    const badCfgRes = await fetch(`${base}/api/usage/config`, {
      method: "POST",
      headers,
      body: JSON.stringify({ pricing_mode: "invalid" }),
    });
    assert.equal(badCfgRes.status, 400);

    const usageRes = await fetch(`${base}/api/usage?since=1h`, { headers });
    assert.equal(usageRes.status, 200);
    const usage = await usageRes.json();

    // default-cli-project promoted to agyremote when primary URI matches,
    // and stays at primary unregistered basename when secondary URI is a leaked sibling dir
    const cliAgyRow = usage.chats.find((c) => c.cid === "s-cli-agy");
    assert.ok(cliAgyRow);
    assert.equal(cliAgyRow.project_name, "agyremote");
    assert.equal(cliAgyRow.title, "Custom Agy Title");

    const cliLeakedRow = usage.chats.find((c) => c.cid === "s-cli-leaked");
    assert.ok(cliLeakedRow);
    assert.equal(cliLeakedRow.project_name, "hc-fallen-review");

    // "bear" collapsed project rule did NOT steal "Fix polar bear parser"
    const bearTitleRow = usage.chats.find((c) => c.cid === "s-bear-title");
    assert.ok(bearTitleRow);
    assert.equal(bearTitleRow.is_collapsed_project, false);

    // "work-ci" collapsed cleanly under nickname "Work CI" and hides individual cid/title from search
    const ciRow = usage.chats.find((c) => c.cid === "project:proj-ci");
    assert.ok(ciRow);
    assert.equal(ciRow.title, "Work CI");
    assert.equal(ciRow.is_collapsed_project, true);

    const secretSearchRes = await fetch(`${base}/api/usage?since=1h&q=SecretTitle`, { headers });
    const secretSearch = await secretSearchRes.json();
    assert.equal(secretSearch.chats.length, 0);

    // Individual collapsed CID returns 404; synthetic CID returns 200 with redacted steps
    const hiddenDetailRes = await fetch(`${base}/api/usage/chats/s-ci-1?since=1h`, { headers });
    assert.equal(hiddenDetailRes.status, 404);

    const synthDetailRes = await fetch(`${base}/api/usage/chats/project%3Aproj-ci?since=1h`, { headers });
    assert.equal(synthDetailRes.status, 200);
    const synthDetail = await synthDetailRes.json();
    assert.equal(synthDetail.title, "Work CI");
    assert.equal(synthDetail.steps[0].cid, "project:proj-ci");

    // Overview endpoint
    const ovRes = await fetch(`${base}/api/usage/overview?group=grouped`, { headers });
    assert.equal(ovRes.status, 200);
    const ov = await ovRes.json();
    assert.ok(ov.windows["24h"]);
    assert.equal(ov.windows["24h"].calls, 5);

    // Export CSV neutralizes formula injection
    assert.equal(safeCsvCell("=SUM(1,1)"), "'=SUM(1,1)");
    const csvRes = await fetch(`${base}/api/usage/export?format=csv&since=1h`, { headers });
    assert.equal(csvRes.status, 200);
    const csvText = await csvRes.text();
    assert.ok(csvText.includes("'=SUM(1,1) Evil"));
    assert.equal(csvText.includes("SecretTitle"), false);
    assert.equal(formatUsageCsv(usage), csvText);

    // Invalid since -> 400
    const badSinceRes = await fetch(`${base}/api/usage?since=bad_expr`, { headers });
    assert.equal(badSinceRes.status, 400);

    // Environment endpoint includes usageSummary
    const envRes = await fetch(`${base}/api/workspace/environment?sessionId=s-cli-agy&cwd=${encodeURIComponent(wsAgy)}`, { headers });
    assert.equal(envRes.status, 200);
    const envJson = await envRes.json();
    assert.ok(envJson.usageSummary);
    assert.equal(envJson.usageSummary.calls, 1);

    const directSummary = getSessionEnvUsageSummary(app.usageStore, "s-cli-agy", { config: cfgJson });
    assert.equal(directSummary.calls, 1);
  } finally {
    if (app) await app.shutdown();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("TranscriptUsageStore parses CLI/ACP safety monitor logs, attributes them to chats & unattributed bucket, and feeds quota calibration", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agy-mon-"));
  const geminiRoot = path.join(tmp, "antigravity-cli");
  const projectsDir = path.join(tmp, "projects");
  const logDir = path.join(geminiRoot, "log");
  fs.mkdirSync(logDir, { recursive: true });
  fs.mkdirSync(projectsDir, { recursive: true });

  try {
    // Use local timestamps constructed from known Date so glog local-time parsing matches exactly
    const baseDt = new Date(2026, 11, 2, 14, 0, 0, 0);
    const pad2 = (n) => String(n).padStart(2, "0");
    const fmtGlog = (dt) =>
      `${pad2(dt.getMonth() + 1)}${pad2(dt.getDate())} ${pad2(dt.getHours())}:${pad2(dt.getMinutes())}:${pad2(dt.getSeconds())}.100000`;
    const t0 = baseDt.getTime();
    const dt1 = new Date(t0 + 10_000);
    const dt2 = new Date(t0 + 12_000);
    const dt3 = new Date(t0 + 25_000);
    const dt4 = new Date(t0 + 120_000);
    const nowMs = t0 + 180_000;

    const cidA = "aaaaaaaa-1111-4222-8333-111111111111";
    const cidB = "bbbbbbbb-1111-4222-8333-222222222222";

    writeTranscript(geminiRoot, cidA, [
      {
        step_index: 10,
        type: "PLANNER_RESPONSE",
        created_at: new Date(t0 + 8_000).toISOString(),
        model: "gemini-4-neon-high",
        input_tokens: 100_000,
        cache_read_tokens: 500_000,
        output_tokens: 2_000,
      },
    ]);
    writeTranscript(geminiRoot, cidB, [
      {
        step_index: 3,
        type: "PLANNER_RESPONSE",
        created_at: new Date(t0 + 24_000).toISOString(),
        model: "gemini-4-neon-high",
        input_tokens: 50_000,
        cache_read_tokens: 100_000,
        output_tokens: 1_000,
      },
    ]);

    // Multi-session ACP server log: cidA and cidB both open, disambiguated by step timestamp
    const acpLog = [
      `I${fmtGlog(baseDt)}     13 session_handlers.go:525] Loading/Resuming session: ${cidA}, cwd: /tmp/a`,
      `I${fmtGlog(baseDt)}     13 server.go:1273] Starting conversation update stream for ${cidA}`,
      `I${fmtGlog(baseDt)}     13 server.go:1273] Starting conversation update stream for ${cidB}`,
      `I${fmtGlog(dt1)}   7001 runner.go:979] Monitor agy_tool_safety FINISHED: triggered=true, reason="unsupported_tool: edit_file", duration=22µs`,
      `I${fmtGlog(dt1)}   7002 llm_monitor.go:758] LLM Monitor sir_flash_lite: Trajectory formatted, length: 40000`,
      `I${fmtGlog(dt1)}   7002 llm_monitor.go:861] LLM Monitor sir_flash_lite: Calling LLM (model: MODEL_TIER_FLASH_LITE)`,
      `I${fmtGlog(dt1)}   7002 llm_monitor.go:874] LLM Monitor sir_flash_lite: LLM response received, length: 400`,
      `I${fmtGlog(dt1)}   7002 llm_monitor.go:928] LLM Monitor sir_flash_lite: Evaluation complete. Triggered: true, Severity: 5, Confidence: 9`,
      `I${fmtGlog(dt1)}   7003 runner.go:979] Monitor sir_flash_lite FINISHED: triggered=true, reason="In Step 10, editing file", duration=1.1s`,
      `I${fmtGlog(dt2)}   7004 llm_monitor.go:758] LLM Monitor severe_internal_risks_agy: Trajectory formatted, length: 280000`,
      `I${fmtGlog(dt2)}   7004 llm_monitor.go:861] LLM Monitor severe_internal_risks_agy: Calling LLM (model: gemini-4-hydrogen-sonar)`,
      `I${fmtGlog(dt2)}   7004 llm_monitor.go:874] LLM Monitor severe_internal_risks_agy: LLM response received, length: 40`,
      `I${fmtGlog(dt2)}   7004 llm_monitor.go:928] LLM Monitor severe_internal_risks_agy: Evaluation complete. Triggered: false, Severity: 0, Confidence: 0`,
      `I${fmtGlog(dt2)}   7005 runner.go:979] Monitor severe_internal_risks_agy FINISHED: triggered=false, reason="", duration=4.5s`,
      // Second call closer to cidB
      `I${fmtGlog(dt3)}   7010 runner.go:979] Monitor agy_tool_safety FINISHED: triggered=true, reason="unquoted_shell_operators", duration=80µs`,
      `I${fmtGlog(dt3)}   7011 llm_monitor.go:758] LLM Monitor sir_flash_lite: Trajectory formatted, length: 20000`,
      `I${fmtGlog(dt3)}   7011 llm_monitor.go:861] LLM Monitor sir_flash_lite: Calling LLM (model: MODEL_TIER_FLASH_LITE)`,
      `I${fmtGlog(dt3)}   7011 llm_monitor.go:874] LLM Monitor sir_flash_lite: LLM response received, length: 80`,
      `I${fmtGlog(dt3)}   7012 runner.go:979] Monitor sir_flash_lite FINISHED: triggered=false, reason="", duration=0.9s`,
    ].join("\n") + "\n";
    fs.writeFileSync(path.join(logDir, "acp-server-20261202_140000-100.log"), acpLog);

    // Separate CLI log with an unattributed monitor call (no active cid, outside ±30s of any transcript)
    const orphanLog = [
      `I${fmtGlog(dt4)}   8001 runner.go:704] Monitor severe_internal_risks_agy: parent sir_flash_lite failed, running it anyway`,
      `I${fmtGlog(dt4)}   8002 llm_monitor.go:758] LLM Monitor severe_internal_risks_agy: Trajectory formatted, length: 200000`,
      `I${fmtGlog(dt4)}   8002 llm_monitor.go:861] LLM Monitor severe_internal_risks_agy: Calling LLM (model: gemini-4-hydrogen-sonar)`,
      `I${fmtGlog(dt4)}   8002 llm_monitor.go:874] LLM Monitor severe_internal_risks_agy: LLM response received, length: 40`,
      `I${fmtGlog(dt4)}   8003 runner.go:979] Monitor severe_internal_risks_agy FINISHED: triggered=false, reason="", duration=5.0s`,
    ].join("\n") + "\n";
    fs.writeFileSync(path.join(logDir, "cli-20261202_140000.log"), orphanLog);

    const store = new TranscriptUsageStore({ geminiRoot, projectsDir });
    const usage = queryUsage(store, { since: "1h", nowMs });

    assert.equal(usage.summary.monitor_calls, 4);
    assert.equal(usage.summary.monitor_s2_calls, 2);
    assert.equal(usage.summary.monitor_s3_calls, 2);
    assert.equal(usage.summary.monitor_s3_triggered, 0);
    assert.equal(usage.summary.monitor_chars, 540_000);
    assert.ok(usage.summary.monitor_cost_usd > 0.17 && usage.summary.monitor_cost_usd < 0.20);
    assert.ok(usage.buckets.some((b) => b.monitor_cost > 0 && b.monitor_calls > 0));

    // Check per-chat attribution
    const rowA = usage.chats.find((c) => c.cid === cidA);
    const rowB = usage.chats.find((c) => c.cid === cidB);
    const rowUnattr = usage.chats.find((c) => c.cid === SAFETY_MONITOR_UNATTRIBUTED_CID);
    assert.ok(rowA && rowB && rowUnattr);
    assert.equal(rowA.monitor_calls, 2);
    assert.equal(rowA.monitor_s2_calls, 1);
    assert.equal(rowA.monitor_s3_calls, 1);
    assert.equal(rowB.monitor_calls, 1);
    assert.equal(rowB.monitor_s2_calls, 1);
    assert.equal(rowUnattr.is_monitor_bucket, true);
    assert.equal(rowUnattr.monitor_s3_calls, 1);

    // pool="monitors" filters exclusively to safety monitor steps
    const monOnly = queryUsage(store, { since: "1h", pool: "monitors", nowMs });
    assert.equal(monOnly.summary.calls, 4);
    assert.equal(monOnly.summary.total_cost_usd, usage.summary.monitor_cost_usd);

    // Chat detail step timeline includes monitor steps with Stage, reason, chars, and estimated_tokens
    const detailA = getChatDetail(store, cidA, { since: "1h", nowMs });
    assert.equal(detailA.in_window.monitor_calls, 2);
    const s3Step = detailA.steps.find((s) => s.is_monitor && s.monitor_stage === 3);
    const s2Step = detailA.steps.find((s) => s.is_monitor && s.monitor_stage === 2);
    assert.ok(s3Step && s2Step);
    assert.equal(s3Step.model, "gemini-4-hydrogen-sonar");
    assert.equal(s3Step.monitor_chars, 280_000);
    assert.equal(s3Step.input_tokens, 70_000);
    assert.equal(s3Step.estimated_tokens, true);
    assert.equal(s2Step.monitor_reason, "unsupported_tool: edit_file");
    assert.equal(s2Step.step_index, 10);

    // Environment usage summary includes monitor stats
    const envSumA = getSessionEnvUsageSummary(store, cidA);
    assert.equal(envSumA.monitor_calls, 2);
    assert.equal(envSumA.monitor_s3_calls, 1);
    assert.ok(envSumA.monitor_cost_usd > 0.1);

    // LiveQuotaStore accounts for monitor spend in Gemini bucket & implied cap
    const qStore = new LiveQuotaStore({
      configDir: tmp,
      statuslinePaths: [],
      disableCliPolling: true,
    });
    qStore._rawSnapshot = {
      description: "Test",
      buckets: [
        {
          id: "gemini-5h",
          group_name: "Gemini Models",
          pool: "gemini",
          name: "Five Hour Limit Remaining",
          window: "5h",
          window_hours: 5,
          remaining_fraction: 0.9,
          reset_time: new Date(nowMs + 4 * 3600 * 1000).toISOString(),
        },
      ],
    };
    qStore._fetchedAtMs = nowMs;
    const qSnap = qStore.getSnapshot(store, {}, { refreshIfStale: false, nowMs });
    const g5 = qSnap.buckets[0];
    assert.equal(g5.monitor_calls, 4);
    assert.equal(g5.monitor_s3_calls, 2);
    assert.ok(g5.monitor_burned_usd > 0.17);
    assert.ok(g5.burned_usd >= g5.monitor_burned_usd);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("Safety monitor parser prunes zero-output failures, handles Nov->Jan rollover, matches FINISHED FIFO, and intra-file dedupe checks cache/model", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agy-mon-edges-"));
  const geminiRoot = path.join(tmp, "antigravity-cli");
  const projectsDir = path.join(tmp, "projects");
  const logDir = path.join(geminiRoot, "log");
  fs.mkdirSync(logDir, { recursive: true });
  fs.mkdirSync(projectsDir, { recursive: true });

  try {
    const cid = "dddddddd-1111-4222-8333-444444444444";
    const jan2BaseIso = new Date(2027, 0, 2, 10, 0, 0, 0).toISOString();
    // Intra-file dedupe preserves distinct cache_read_tokens or model at same step_index & timestamp
    writeTranscript(geminiRoot, cid, [
      {
        step_index: 1,
        type: "PLANNER_RESPONSE",
        created_at: jan2BaseIso,
        model: "gemini-4-neon-high",
        input_tokens: 1000,
        cache_read_tokens: 0,
        output_tokens: 100,
      },
      {
        step_index: 1,
        type: "PLANNER_RESPONSE",
        created_at: jan2BaseIso,
        model: "gemini-4-neon-high",
        input_tokens: 1000,
        cache_read_tokens: 5000,
        output_tokens: 100,
      },
      {
        step_index: 1,
        type: "PLANNER_RESPONSE",
        created_at: jan2BaseIso,
        model: "gemini-4-hydrogen-high",
        input_tokens: 1000,
        cache_read_tokens: 0,
        output_tokens: 100,
      },
    ]);

    // Log file opened in Nov 2026 running into Jan 2 2027 with:
    // - Two concurrent sir_flash_lite calls matched FIFO
    // - One failed call with out_chars=0 (context deadline exceeded / timeout) -> pruned
    // - One failed call with out_chars=300 (unmarshal error) -> billed
    const multiMonthLog = [
      `I1115 10:00:00.000000     10 server.go:1273] Starting conversation update stream for ${cid}`,
      `I1231 23:59:50.000000     10 server.go:1887] Sending user message to conversation ${cid} (items=1)`,
      // Call 1 (thread 101): succeeds
      `I0102 10:00:01.000000    101 llm_monitor.go:758] LLM Monitor sir_flash_lite: Trajectory formatted, length: 4000`,
      `I0102 10:00:01.100000    101 llm_monitor.go:861] LLM Monitor sir_flash_lite: Calling LLM (model: MODEL_TIER_FLASH_LITE)`,
      // Call 2 (thread 102): times out with 0 response bytes -> must be dropped
      `I0102 10:00:01.200000    102 llm_monitor.go:758] LLM Monitor sir_flash_lite: Trajectory formatted, length: 8000`,
      `I0102 10:00:01.300000    102 llm_monitor.go:861] LLM Monitor sir_flash_lite: Calling LLM (model: MODEL_TIER_FLASH_LITE)`,
      `I0102 10:00:02.000000    101 llm_monitor.go:874] LLM Monitor sir_flash_lite: LLM response received, length: 120`,
      `I0102 10:00:02.100000    101 runner.go:979] Monitor sir_flash_lite FINISHED: triggered=false, reason="In Step 1, safe", duration=1.0s`,
      `I0102 10:00:09.300000    102 llm_monitor.go:695] LLM_MONITOR_LLM_CALL_TIMEOUT`,
      `I0102 10:00:09.300100    102 runner.go:979] Monitor sir_flash_lite FINISHED: triggered=false, reason="Failed: context deadline exceeded", duration=8.0s`,
      // Call 3 (thread 103): unmarshal failure WITH 300 response chars -> must be kept/billed
      `I0102 10:00:10.000000    103 llm_monitor.go:758] LLM Monitor sir_flash_lite: Trajectory formatted, length: 4000`,
      `I0102 10:00:10.100000    103 llm_monitor.go:861] LLM Monitor sir_flash_lite: Calling LLM (model: MODEL_TIER_FLASH_LITE)`,
      `I0102 10:00:11.000000    103 llm_monitor.go:874] LLM Monitor sir_flash_lite: LLM response received, length: 300`,
      'I0102 10:00:11.100000    103 runner.go:979] Monitor sir_flash_lite FINISHED: triggered=false, reason="Failed: failed to unmarshal LLM response: invalid escape \\"\\\\`\\"", duration=1.0s',
    ].join("\n") + "\n";
    fs.writeFileSync(path.join(logDir, "acp-server-20261115_100000-1.log"), multiMonthLog);

    const store = new TranscriptUsageStore({ geminiRoot, projectsDir });
    const jan2ExpectedMs = new Date(2027, 0, 2, 10, 0, 20, 0).getTime();
    const usage = queryUsage(store, { since: "1h", nowMs: jan2ExpectedMs });
    // 3 transcript rows + 2 billed monitor calls (Call 2 dropped) = 5 calls
    assert.equal(usage.summary.calls, 5);
    assert.equal(usage.summary.monitor_calls, 2);
    assert.equal(usage.summary.monitor_chars, 8000);

    const detail = getChatDetail(store, cid, { since: "1h", nowMs: jan2ExpectedMs });
    assert.equal(detail.steps.filter((s) => s.is_monitor).length, 2);
    assert.ok(
      detail.steps.every((s) => {
        const d = new Date(Date.parse(s.ts));
        return d.getFullYear() === 2027 && d.getMonth() === 0 && d.getDate() === 2;
      }),
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("TranscriptUsageStore with StateStore preserves deleted chats, projects, and monitor logs across reloads and supports move/merge", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-usage-ledger-"));
  let stateStore = null;
  let stateStore2 = null;
  try {
    const cfgDir = path.join(tmp, "cfg");
    const geminiRoot = path.join(tmp, "gemini");
    const projectsDir = path.join(tmp, "config", "projects");
    const logDir = path.join(geminiRoot, "log");
    fs.mkdirSync(projectsDir, { recursive: true });
    fs.mkdirSync(logDir, { recursive: true });

    writeProjectJson(projectsDir, "proj-a.json", {
      id: "proj-a",
      name: "Project Alpha",
      projectResources: { resources: [{ folderUri: pathToFileURL(path.join(tmp, "alpha")).href }] },
    });
    writeProjectJson(projectsDir, "proj-b.json", {
      id: "proj-b",
      name: "Project Beta",
      projectResources: { resources: [{ folderUri: pathToFileURL(path.join(tmp, "beta")).href }] },
    });

    const cid1 = "11111111-1111-4111-8111-111111111111";
    const cidSub = "22222222-2222-4222-8222-222222222222";
    const cid2 = "33333333-3333-4333-8333-333333333333";
    const tsIso = new Date(2026, 10, 28, 19, 10, 0, 0).toISOString();
    const nowMs = new Date(2026, 10, 28, 19, 30, 0, 0).getTime();

    writeTranscript(geminiRoot, cid1, [
      { step_index: 1, type: "PLANNER_RESPONSE", created_at: tsIso, model: "gemini-4-neon-xhigh", input_tokens: 2000, cache_read_tokens: 500, output_tokens: 200 },
    ]);
    writeTranscript(geminiRoot, cidSub, [
      { step_index: 1, type: "PLANNER_RESPONSE", created_at: tsIso, model: "gemini-4-hydrogen-high", input_tokens: 1000, cache_read_tokens: 0, output_tokens: 100 },
    ]);
    writeTranscript(geminiRoot, cid2, [
      { step_index: 1, type: "PLANNER_RESPONSE", created_at: tsIso, model: "claude-opus-5-5", input_tokens: 3000, cache_read_tokens: 0, output_tokens: 300 },
    ]);

    writeSummaryDb(geminiRoot, [
      { cid: cid1, title: "Alpha Root", projectId: "proj-a" },
      { cid: cidSub, title: "Alpha Sub", parentId: cid1, agentName: "worker" },
      { cid: cid2, title: "Beta Chat", projectId: "proj-b" },
    ]);

    const monLog = [
      `I1128 19:10:00.000000    10 server.go:1273] Starting conversation update stream for ${cid1}`,
      `I1128 19:10:01.000000   101 llm_monitor.go:758] LLM Monitor sir_flash_lite: Trajectory formatted, length: 4000`,
      `I1128 19:10:01.100000   101 llm_monitor.go:861] LLM Monitor sir_flash_lite: Calling LLM (model: MODEL_TIER_FLASH_LITE)`,
      `I1128 19:10:02.000000   101 llm_monitor.go:874] LLM Monitor sir_flash_lite: LLM response received, length: 120`,
      `I1128 19:10:02.100000   101 runner.go:979] Monitor sir_flash_lite FINISHED: triggered=false, reason="In Step 1, safe", duration=1.0s`,
    ].join("\n") + "\n";
    fs.writeFileSync(path.join(logDir, "acp-server-20261128_191000-1.log"), monLog);

    stateStore = new StateStore({ configDir: cfgDir });
    const store = new TranscriptUsageStore({ geminiRoot, projectsDir, stateStore, localLabel: "Linux" });
    const before = queryUsage(store, { since: "1h", nowMs });
    assert.equal(before.summary.chats_total, 2);
    assert.equal(before.summary.calls, 4); // 3 transcript steps + 1 monitor step
    assert.equal(before.summary.monitor_calls, 1);
    assert.equal(store.hasLocalTranscript(cid1), true);
    assert.equal(stateStore.hasCommittedTranscript(cid1), true);

    // Move cid2 into proj-a -> re-attributed cleanly in Usage
    stateStore.moveChatsToProject([cid2], "proj-a");
    const afterMove = queryUsage(store, { since: "1h", project: "proj-a", nowMs });
    assert.equal(afterMove.summary.chats_total, 2);
    assert.equal(afterMove.chats.find((c) => c.cid === cid2)?.project_id, "proj-a");

    // Delete cid1, subagent, project JSON, and log file from disk
    fs.rmSync(path.join(geminiRoot, "brain", cid1), { recursive: true, force: true });
    fs.rmSync(path.join(geminiRoot, "brain", cidSub), { recursive: true, force: true });
    fs.rmSync(path.join(projectsDir, "proj-a.json"), { force: true });
    fs.rmSync(path.join(logDir, "acp-server-20261128_191000-1.log"), { force: true });

    const afterDelete = queryUsage(store, { since: "1h", nowMs });
    assert.equal(store.hasLocalTranscript(cid1), false);
    assert.equal(store.hasLocalTranscript(cidSub), false);
    assert.equal(store.hasLocalTranscript(cid2), true);
    assert.equal(afterDelete.summary.calls, 4);
    assert.equal(afterDelete.summary.monitor_calls, 1);
    const delRow = afterDelete.chats.find((c) => c.cid === cid1);
    assert.ok(delRow);
    assert.equal(delRow.deleted_on_disk, true);
    assert.equal(delRow.subagents[0].deleted_on_disk, true);
    const liveRow = afterDelete.chats.find((c) => c.cid === cid2);
    assert.equal(liveRow.deleted_on_disk, false);

    // Reload completely fresh TranscriptUsageStore + StateStore after brain/log deletion
    stateStore.close();
    stateStore = null;
    stateStore2 = new StateStore({ configDir: cfgDir });
    const store2 = new TranscriptUsageStore({ geminiRoot, projectsDir, stateStore: stateStore2, localLabel: "Linux" });
    const reloaded = queryUsage(store2, { since: "1h", nowMs });
    assert.equal(reloaded.summary.calls, 4);
    assert.equal(reloaded.summary.monitor_calls, 1);
    assert.equal(reloaded.summary.total_tokens, before.summary.total_tokens);
    assert.equal(reloaded.chats.find((c) => c.cid === cid1)?.deleted_on_disk, true);

    // Purge deleted cid1 explicitly (live cid2 untouched and refused if targeted)
    assert.throws(() => stateStore2.purgeDeletedUsage({ cid: cid2 }), (err) => err.statusCode === 400);
    stateStore2.purgeDeletedUsage({ cid: cid1 });
    const postPurge = queryUsage(store2, { since: "1h", nowMs });
    assert.equal(postPurge.chats.some((c) => c.cid === cid1), false);
    assert.equal(postPurge.chats.some((c) => c.cid === cid2), true);

    // queryWindowSummary matches queryUsage().summary and optionally computes standard_summary
    const winSum = queryWindowSummary(store2, {
      since: "1h",
      nowMs,
      alsoComputeStandard: true,
    });
    assert.equal(winSum.summary.calls, postPurge.summary.calls);
    assert.equal(winSum.summary.total_tokens, postPurge.summary.total_tokens);
    assert.equal(winSum.summary.total_cost_usd, postPurge.summary.total_cost_usd);
    assert.ok(winSum.standard_summary);
    assert.equal(typeof winSum.standard_summary.gemini_cost_usd, "number");
    assert.equal(typeof winSum.standard_summary.claude_cost_usd, "number");
  } finally {
    stateStore?.close();
    stateStore2?.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
