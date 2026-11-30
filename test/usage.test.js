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
import {
  TranscriptUsageStore,
  formatUsageCsv,
  getChatDetail,
  getSessionEnvUsageSummary,
  parseIsoUtc,
  parseSince,
  queryOverview,
  queryUsage,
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
    const wsCi = path.join(tmp, "Projects", "gclc");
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
      name: "gclc",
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

    // Configure collapsed rules ("gclc", "bear" must NOT collapse s-bear-title!)
    const cfgRes = await fetch(`${base}/api/usage/config`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        pricing_mode: "auto",
        collapsed_projects: ["gclc", "bear"],
        collapsed_nicknames: { gclc: "Work CI" },
      }),
    });
    assert.equal(cfgRes.status, 200);
    const cfgJson = await cfgRes.json();
    assert.deepEqual(cfgJson.collapsed_projects, ["gclc", "bear"]);
    assert.deepEqual(cfgJson.collapsed_nicknames, { gclc: "Work CI" });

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

    // "gclc" collapsed cleanly under nickname "Work CI" and hides individual cid/title from search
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
