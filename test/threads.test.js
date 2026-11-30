import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ThreadStore, computeSessionBoundary } from "../lib/threads.js";

test("ThreadStore stitches multi-hop segments, collapses sidebar list, snapshots non-disk segments, and cleans up on delete", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-threads-"));
  try {
    const store = new ThreadStore({ configDir: tmp });

    // Hop 1: agy -> opencode
    store.appendSegment({
      rootSessionId: "agy-root-1",
      rootProvider: "agy",
      rootModelId: "gemini-4-neon",
      rootModelLabel: "Gemini 4 Neon",
      cwd: "/repo/app",
      additionalDirectories: ["/repo/shared"],
      newSessionId: "ses_oc_1",
      newProvider: "opencode",
      newModelId: "openrouter/x-ai/grok-4",
      newModelLabel: "Grok 4",
      handoffMarkdown: "# Brief 1\nUse Grok for triage.",
      handoff: {
        mode: "balanced",
        fromProvider: "agy",
        fromModelLabel: "Gemini 4 Neon",
        toProvider: "opencode",
        toModelLabel: "Grok 4",
        estTokens: 1200,
        estCostUsd: null,
        actualCostUsd: null,
        costKind: "pending_live",
        costRecorded: false,
      },
    });

    // Save snapshot for opencode segment before hop 2
    store.saveSegmentSnapshot("ses_oc_1", [
      { id: "msg-1", role: "user", text: "Triage bug" },
      { id: "msg-2", role: "assistant", blocks: [{ type: "prose", markdown: "Found root cause." }] },
    ]);
    store.updateSegmentHandoffCost("ses_oc_1", { actualCostUsd: 0.014, actualTokens: 1250 });

    // Hop 2: opencode -> agy
    store.appendSegment({
      rootSessionId: "agy-root-1",
      cwd: "/repo/app",
      newSessionId: "agy-seg-2",
      newProvider: "agy",
      newModelId: "gemini-4-hydrogen",
      newModelLabel: "Gemini 4 Hydrogen",
      handoffMarkdown: "# Brief 2\nFix with Hydrogen.",
      handoff: {
        mode: "compact",
        fromProvider: "opencode",
        fromModelLabel: "Grok 4",
        toProvider: "agy",
        toModelLabel: "Gemini 4 Hydrogen",
        estTokens: 800,
        estCostUsd: 0.0012,
        actualCostUsd: null,
        costKind: "estimated_api",
        costRecorded: false,
      },
    });

    // Lookup by root OR child session ID resolves to same thread and active segment
    assert.equal(store.getThread("ses_oc_1").threadId, "agy-root-1");
    assert.equal(store.getThread("agy-seg-2").threadId, "agy-root-1");
    assert.equal(store.getActiveSegment("agy-root-1").sessionId, "agy-seg-2");
    assert.equal(store.getLatestSegmentForProvider("agy-root-1", "agy").sessionId, "agy-seg-2");
    assert.equal(store.getLatestSegmentForProvider("agy-root-1", "opencode").sessionId, "ses_oc_1");

    // Prefixing & switch banner
    const seg1Prefixed = store.prefixSegmentMessages(store.loadSegmentSnapshot("ses_oc_1"), 1);
    assert.deepEqual(
      seg1Prefixed.map((m) => [m.id, m.segmentIndex]),
      [
        ["seg1:msg-1", 1],
        ["seg1:msg-2", 1],
      ],
    );
    const thread = store.getThread("agy-root-1");
    const banner1 = store.buildSwitchBannerMessage(thread.segments[1], 1);
    assert.equal(banner1.role, "provider_switch");
    assert.equal(banner1.actualCostUsd, 0.014);
    assert.equal(banner1.costRecorded, true);
    assert.match(banner1.briefMarkdown, /# Brief 1/);

    // Collapsing sidebar hides ses_oc_1 and agy-seg-2 and surfaces 1 unified row
    const collapsed = store.collapseSessionList([
      { sessionId: "agy-seg-2", provider: "agy", cwd: "/repo/app", title: "Seg 2", updatedAt: "2026-11-29T10:05:00Z" },
      { sessionId: "ses_oc_1", provider: "opencode", cwd: "/repo/app", title: "Seg 1", updatedAt: "2026-11-29T10:02:00Z" },
      { sessionId: "agy-root-1", provider: "agy", cwd: "/repo/app", title: "Main Thread", updatedAt: "2026-11-29T10:00:00Z" },
      { sessionId: "standalone-oc", provider: "opencode", cwd: "/repo/app", title: "Solo OC", updatedAt: "2026-11-29T09:00:00Z" },
    ]);
    assert.equal(collapsed.length, 2);
    assert.equal(collapsed[0].sessionId, "agy-root-1");
    assert.equal(collapsed[0].activeSessionId, "agy-seg-2");
    assert.equal(collapsed[0].segmentCount, 3);
    assert.equal(collapsed[0].canDelete, false);
    assert.deepEqual(collapsed[0].providers, ["agy", "opencode"]);

    // Persistence across reload
    const reloaded = new ThreadStore({ configDir: tmp });
    assert.equal(reloaded.getActiveSegment("ses_oc_1").sessionId, "agy-seg-2");

    // Pure opencode thread allows delete & removes handoff files on deleteThread
    reloaded.appendSegment({
      rootSessionId: "ses_pure_1",
      rootProvider: "opencode",
      cwd: "/repo/app",
      newSessionId: "ses_pure_2",
      newProvider: "opencode",
      handoffMarkdown: "Pure brief",
      handoff: { fromProvider: "opencode", toProvider: "opencode", estTokens: 100, costKind: "free" },
    });
    const pureList = reloaded.collapseSessionList([
      { sessionId: "ses_pure_1", provider: "opencode", cwd: "/repo/app", title: "Pure 1", updatedAt: "2026-11-29T11:00:00Z" },
      { sessionId: "ses_pure_2", provider: "opencode", cwd: "/repo/app", title: "Pure 2", updatedAt: "2026-11-29T11:01:00Z" },
    ]);
    assert.equal(pureList[0].canDelete, true);
    assert.ok(fs.existsSync(path.join(tmp, "handoffs", "ses_pure_2.md")));
    reloaded.deleteThread("ses_pure_1");
    assert.equal(fs.existsSync(path.join(tmp, "handoffs", "ses_pure_2.md")), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("ThreadStore reuses sessions across segments with non-overlapping message & turn slices, unique briefs, and sidebar collapse", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-threads-reuse-"));
  try {
    const store = new ThreadStore({ configDir: tmp });

    // Segment 0: agy-1 runs 2 disk turns (4 messages), then switches to ses_oc_1
    store.appendSegment({
      rootSessionId: "agy-1",
      rootProvider: "agy",
      rootModelLabel: "Gemini 4 Neon",
      cwd: "/repo/app",
      newSessionId: "ses_oc_1",
      newProvider: "opencode",
      newModelLabel: "Grok 4",
      prevEndMessageIndex: 4,
      prevEndTurnIndex: 2,
      newStartMessageIndex: 0,
      newStartTurnIndex: null,
      reusedSession: false,
      handoffMarkdown: "# Brief seg1",
      handoff: { fromProvider: "agy", toProvider: "opencode", estTokens: 500, costKind: "pending_live" },
    });

    // Segment 1 (ses_oc_1) runs 1 turn (2 messages), then switches BACK to reused agy-1!
    store.appendSegment({
      rootSessionId: "agy-1",
      cwd: "/repo/app",
      newSessionId: "agy-1",
      newProvider: "agy",
      newModelLabel: "Gemini 4 Neon",
      prevEndMessageIndex: 2,
      prevEndTurnIndex: null,
      newStartMessageIndex: 4,
      newStartTurnIndex: 2,
      reusedSession: true,
      handoffMarkdown: "# Delta Brief seg2",
      handoff: { fromProvider: "opencode", toProvider: "agy", estTokens: 200, costKind: "estimated_api" },
    });

    // Active segment index & cost updates target segment 2 (NOT segment 0!)
    assert.equal(store.getSegmentIndex("agy-1"), 2);
    store.updateSegmentHandoffCost("agy-1", { actualCostUsd: 0.002, actualTokens: 310 });
    const tAfterSeg2 = store.getThread("agy-1");
    assert.equal(tAfterSeg2.segments[0].handoff, null);
    assert.equal(tAfterSeg2.segments[2].reusedSession, true);
    assert.equal(tAfterSeg2.segments[2].handoff.actualCostUsd, 0.002);
    assert.equal(tAfterSeg2.segments[2].handoff.file, "agy-1_seg2.md");
    assert.match(store.buildSwitchBannerMessage(tAfterSeg2.segments[2], 2).briefMarkdown, /Delta Brief seg2/);

    // Sidebar collapse MUST NOT hide root agy-1 even though agy-1 appears in segments[2]
    const collapsed = store.collapseSessionList([
      { sessionId: "agy-1", provider: "agy", cwd: "/repo/app", title: "Root Agy", updatedAt: "2026-11-29T10:10:00Z" },
      { sessionId: "ses_oc_1", provider: "opencode", cwd: "/repo/app", title: "OC Side", updatedAt: "2026-11-29T10:05:00Z" },
    ]);
    assert.equal(collapsed.length, 1);
    assert.equal(collapsed[0].sessionId, "agy-1");
    assert.equal(collapsed[0].activeSessionId, "agy-1");
    assert.equal(collapsed[0].segmentCount, 3);

    // Canonical disk slicing across seg 0 [turns 0..2) and seg 2 [turns 2..end) including trailing live msg-*
    const fullDiskAndLive = [
      { id: "turn-0-m-0", role: "user", text: "T0" },
      { id: "turn-0-m-1", role: "assistant", blocks: [] },
      { id: "turn-1-m-0", role: "user", text: "T1" },
      { id: "turn-1-m-1", role: "assistant", blocks: [] },
      { id: "turn-2-m-0", role: "user", text: "T2" },
      { id: "turn-2-m-1", role: "assistant", blocks: [] },
      { id: "msg-7", role: "user", text: "Live T3" },
    ];
    assert.deepEqual(
      store.sliceSegmentMessages(fullDiskAndLive, tAfterSeg2.segments[0]).map((m) => m.id),
      ["turn-0-m-0", "turn-0-m-1", "turn-1-m-0", "turn-1-m-1"],
    );
    assert.deepEqual(
      store.sliceSegmentMessages(fullDiskAndLive, tAfterSeg2.segments[2]).map((m) => m.id),
      ["turn-2-m-0", "turn-2-m-1", "msg-7"],
    );
    // Paginated disk tail (only turns 1..2 present) still slices cleanly by turn index
    const tailDiskPage = { source: "disk", startIndex: 1, totalTurns: 3 };
    assert.deepEqual(
      store.sliceSegmentMessages(fullDiskAndLive.slice(2, 6), tAfterSeg2.segments[2], { page: tailDiskPage }).map((m) => m.id),
      ["turn-2-m-0", "turn-2-m-1"],
    );

    // computeSessionBoundary handles canonical disk turns + unflushed trailing live user turn
    assert.deepEqual(
      computeSessionBoundary(fullDiskAndLive, { source: "disk", totalTurns: 3 }),
      { messageCount: 7, turnCount: 4 },
    );

    // Backfill legacy thread (pre-upgrade segment 0 with endMessageIndex: null) when reusing session
    store.appendSegment({
      rootSessionId: "legacy-1",
      rootProvider: "opencode",
      cwd: "/repo/app",
      newSessionId: "legacy-2",
      newProvider: "opencode",
      handoffMarkdown: "Legacy hop 1",
      handoff: { fromProvider: "opencode", toProvider: "opencode", estTokens: 50, costKind: "free" },
    });
    assert.equal(store.getThread("legacy-1").segments[0].endMessageIndex, null);
    store.appendSegment({
      rootSessionId: "legacy-1",
      cwd: "/repo/app",
      newSessionId: "legacy-1",
      newProvider: "opencode",
      prevEndMessageIndex: 2,
      newStartMessageIndex: 4,
      reusedSession: true,
      handoffMarkdown: "Legacy hop 2 reuse",
      handoff: { fromProvider: "opencode", toProvider: "opencode", estTokens: 60, costKind: "free" },
    });
    const legThread = store.getThread("legacy-1");
    assert.equal(legThread.segments[0].endMessageIndex, 4);
    assert.equal(legThread.segments[2].startMessageIndex, 4);
    assert.ok(fs.existsSync(path.join(tmp, "handoffs", "legacy-1_seg2.md")));
    store.deleteThread("legacy-1");
    assert.equal(fs.existsSync(path.join(tmp, "handoffs", "legacy-1_seg2.md")), false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
