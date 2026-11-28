import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  ChatModelStore,
  computeEffectiveAcpTarget,
  inferModelStateFromDisk,
  parseModelSpec,
  readCliOrchestratorDefaults,
  readPlanExecuteAnnotation,
} from "../lib/model_state.js";

test("parseModelSpec parses CLI display names and raw ACP model IDs", () => {
  assert.deepEqual(parseModelSpec("Gemini 4 Neon (XHigh)"), {
    model: "gemini-4-neon",
    effort: "xhigh",
  });
  assert.deepEqual(parseModelSpec("Gemini 4 Carbon (Extra)"), {
    model: "gemini-4-carbon",
    effort: "high", // clamped from xhigh
  });
  assert.deepEqual(parseModelSpec("Claude Opus 5.5 (High)"), {
    model: "claude-opus-5-5",
    effort: "high",
  });
  assert.deepEqual(parseModelSpec("GPT-OSS 120B (Medium)"), {
    model: "gpt-oss-120b-medium",
    effort: null,
  });
  assert.deepEqual(parseModelSpec("Orchestrator (Neon)"), {
    model: "gemini-pro-orchestrator-neon",
    effort: null,
  });
  assert.deepEqual(parseModelSpec("claude-sonnet-5-5-low"), {
    model: "claude-sonnet-5-5",
    effort: "low",
  });
  assert.deepEqual(parseModelSpec("gemini-4-hydrogen-xhigh"), {
    model: "gemini-4-hydrogen",
    effort: "xhigh",
  });
});

test("computeEffectiveAcpTarget covers preset, same-role, two-phase plan/execute, and single", () => {
  assert.deepEqual(
    computeEffectiveAcpTarget({ kind: "preset", model: "gemini-pro-orchestrator-neon", userMode: "accept-edits" }),
    { model: "gemini-pro-orchestrator-neon", effort: null, mode: "accept-edits", engine: "native_preset", isTwoPhasePlan: false },
  );

  assert.deepEqual(
    computeEffectiveAcpTarget({
      kind: "orchestrator",
      model: "orchestrator",
      userMode: "accept-edits",
      orchestrator: {
        planner: { model: "gemini-4-neon", effort: "high" },
        executor: { model: "gemini-4-neon", effort: "high" },
        phase: "plan",
      },
    }),
    { model: "gemini-4-neon", effort: "high", mode: "accept-edits", engine: "single_same_role", isTwoPhasePlan: false },
  );

  assert.deepEqual(
    computeEffectiveAcpTarget({
      kind: "orchestrator",
      model: "orchestrator",
      userMode: "accept-edits",
      orchestrator: {
        planner: { model: "gemini-4-neon", effort: "xhigh" },
        executor: { model: "gemini-4-hydrogen", effort: "xhigh" },
        phase: "plan",
      },
    }),
    { model: "gemini-4-neon", effort: "xhigh", mode: "plan", engine: "two_phase", isTwoPhasePlan: true },
  );

  assert.deepEqual(
    computeEffectiveAcpTarget({
      kind: "orchestrator",
      model: "orchestrator",
      userMode: "accept-edits",
      orchestrator: {
        planner: { model: "gemini-4-neon", effort: "xhigh" },
        executor: { model: "gemini-4-hydrogen", effort: "xhigh" },
        phase: "execute",
      },
    }),
    { model: "gemini-4-hydrogen", effort: "xhigh", mode: "accept-edits", engine: "two_phase", isTwoPhasePlan: false },
  );

  assert.deepEqual(
    computeEffectiveAcpTarget({ kind: "single", model: "claude-sonnet-5-5", effort: "low", userMode: "default" }),
    { model: "claude-sonnet-5-5", effort: "low", mode: "default", engine: "single", isTwoPhasePlan: false },
  );
});

test("inferModelStateFromDisk handles annotations, multi-model turns, conflict rule, presets, and single models", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-ms-"));
  const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), "agyremote-mscfg-"));
  try {
    fs.mkdirSync(path.join(root, "annotations"), { recursive: true });
    fs.writeFileSync(
      path.join(root, "settings.json"),
      JSON.stringify({
        orchestrator: {
          planner: "Gemini 4 Neon (XHigh)",
          executor: "Gemini 4 Hydrogen (XHigh)",
        },
      }),
    );

    const cliDef = readCliOrchestratorDefaults({ geminiRoot: root });
    assert.deepEqual(cliDef, {
      planner: { model: "gemini-4-neon", effort: "xhigh" },
      executor: { model: "gemini-4-hydrogen", effort: "xhigh" },
    });

    // 1. Single-phase tail turn + plan_execute annotation recalls Orchestrator cleanly
    fs.writeFileSync(
      path.join(root, "annotations", "sess-orch.pbtxt"),
      'title:"Orch" plan_execute:true\n',
    );
    assert.equal(readPlanExecuteAnnotation("sess-orch", { geminiRoot: root }), true);
    assert.equal(readPlanExecuteAnnotation("../escape", { geminiRoot: root }), false);

    const sOrch = inferModelStateFromDisk(
      "sess-orch",
      {
        lastModelId: "gemini-4-neon-xhigh",
        tailTurnModels: ["gemini-4-neon-xhigh"],
        multiModelTurnPair: { first: "gemini-4-neon-xhigh", last: "gemini-4-hydrogen-xhigh" },
      },
      { geminiRoot: root },
    );
    assert.equal(sOrch.kind, "orchestrator");
    assert.deepEqual(sOrch.orchestrator.planner, { model: "gemini-4-neon", effort: "xhigh" });
    assert.deepEqual(sOrch.orchestrator.executor, { model: "gemini-4-hydrogen", effort: "xhigh" });

    // 2. Conflict rule: stale plan_execute:true but sole tail model switched to Claude Opus
    const sConflict = inferModelStateFromDisk(
      "sess-orch",
      {
        lastModelId: "claude-opus-5-5-high",
        tailTurnModels: ["claude-opus-5-5-high"],
        multiModelTurnPair: { first: "gemini-4-neon-xhigh", last: "gemini-4-hydrogen-xhigh" },
      },
      { geminiRoot: root },
    );
    assert.equal(sConflict.kind, "single");
    assert.equal(sConflict.model, "claude-opus-5-5");
    assert.equal(sConflict.effort, "high");

    // 3. Legacy preset in transcript
    const sPreset = inferModelStateFromDisk(
      "sess-legacy",
      { lastModelId: "gemini-pro-orchestrator", tailTurnModels: ["gemini-pro-orchestrator"] },
      { geminiRoot: root },
    );
    assert.equal(sPreset.kind, "preset");
    assert.equal(sPreset.model, "gemini-pro-orchestrator");

    // 4. Regular single model without annotation
    const sSingle = inferModelStateFromDisk(
      "sess-single",
      { lastModelId: "claude-sonnet-5-5-low", tailTurnModels: ["claude-sonnet-5-5-low"] },
      { geminiRoot: root },
    );
    assert.equal(sSingle.kind, "single");
    assert.equal(sSingle.model, "claude-sonnet-5-5");
    assert.equal(sSingle.effort, "low");

    // 5. ChatModelStore persists 0600 and overrides fallback cleanly
    const store = new ChatModelStore({ configDir: cfgDir });
    store.set("sess-single", {
      kind: "orchestrator",
      userMode: "accept-edits",
      orchestrator: {
        planner: { model: "claude-opus-5-5", effort: "high" },
        executor: { model: "gemini-4-hydrogen", effort: "xhigh" },
        phase: "execute",
      },
    }, { geminiRoot: root });
    const modeBits = fs.statSync(store.filePath).mode & 0o777;
    assert.equal(modeBits, 0o600);

    const reloaded = new ChatModelStore({ configDir: cfgDir }).resolve("sess-single", null, { geminiRoot: root });
    assert.equal(reloaded.kind, "orchestrator");
    assert.equal(reloaded.userMode, "accept-edits");
    assert.equal(reloaded.orchestrator.planner.model, "claude-opus-5-5");
    assert.equal(reloaded.orchestrator.phase, "execute");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(cfgDir, { recursive: true, force: true });
  }
});
