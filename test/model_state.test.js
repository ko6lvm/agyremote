import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  ChatModelStore,
  computeEffectiveAcpTarget,
  inferModelStateFromDisk,
  normalizeModelState,
  parseAgyModelsOutput,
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

    // 1. Single-phase tail turn + plan_execute annotation recalls native Orchestrator (Neon)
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
        multiModelTurnHasPlanExit: true,
      },
      { geminiRoot: root },
    );
    assert.equal(sOrch.kind, "preset");
    assert.equal(sOrch.model, "gemini-pro-orchestrator-neon");

    // 1b. Native Orchestrator presets (Neon, Carbon, Argon) work for two-phase and single-phase
    // even when settings.json defaults to Neon
    fs.writeFileSync(
      path.join(root, "annotations", "sess-carbon.pbtxt"),
      'title:"Carbon Orch" plan_execute:true\n',
    );
    const sCarbonTwoPhase = inferModelStateFromDisk(
      "sess-carbon",
      {
        lastModelId: "gemini-4-carbon-high",
        tailTurnModels: ["gemini-4-carbon-high"],
        multiModelTurnPair: { first: "gemini-4-carbon-high", last: "gemini-4-hydrogen-high" },
        multiModelTurnHasPlanExit: true,
      },
      { geminiRoot: root },
    );
    assert.equal(sCarbonTwoPhase.kind, "preset");
    assert.equal(sCarbonTwoPhase.model, "gemini-pro-orchestrator");

    const sCarbonSinglePhase = inferModelStateFromDisk(
      "sess-carbon",
      {
        lastModelId: "gemini-4-carbon-high",
        tailTurnModels: ["gemini-4-carbon-high"],
        multiModelTurnPair: null,
      },
      { geminiRoot: root },
    );
    assert.equal(sCarbonSinglePhase.kind, "preset");
    assert.equal(sCarbonSinglePhase.model, "gemini-pro-orchestrator");

    fs.writeFileSync(
      path.join(root, "annotations", "sess-argon.pbtxt"),
      'title:"Argon Orch" plan_execute:true\n',
    );
    const sArgonTwoPhase = inferModelStateFromDisk(
      "sess-argon",
      {
        lastModelId: "gemini-4-argon-high",
        tailTurnModels: ["gemini-4-argon-high"],
        multiModelTurnPair: { first: "gemini-4-argon-high", last: "gemini-4-hydrogen-high" },
        multiModelTurnHasPlanExit: true,
      },
      { geminiRoot: root },
    );
    assert.equal(sArgonTwoPhase.kind, "preset");
    assert.equal(sArgonTwoPhase.model, "gemini-pro-orchestrator-argon");

    const sArgonSinglePhase = inferModelStateFromDisk(
      "sess-argon",
      {
        lastModelId: "gemini-4-argon-high",
        tailTurnModels: ["gemini-4-argon-high"],
        multiModelTurnPair: null,
      },
      { geminiRoot: root },
    );
    assert.equal(sArgonSinglePhase.kind, "preset");
    assert.equal(sArgonSinglePhase.model, "gemini-pro-orchestrator-argon");

    // 1c. Legacy native preset ending on gemini-flash-worker-agy resolves via tail or lastPresetModelId
    const sWorkerTail = inferModelStateFromDisk(
      "sess-legacy-worker",
      {
        lastModelId: "gemini-flash-worker-agy",
        tailTurnModels: ["gemini-pro-orchestrator", "gemini-flash-worker-agy"],
        lastPresetModelId: "gemini-pro-orchestrator",
      },
      { geminiRoot: root },
    );
    assert.equal(sWorkerTail.kind, "preset");
    assert.equal(sWorkerTail.model, "gemini-pro-orchestrator");

    // 1d. Orphan gemini-flash-worker-agy falls back to config default, never invalid single model
    const sOrphanWorker = inferModelStateFromDisk(
      "sess-orphan-worker",
      {
        lastModelId: "gemini-flash-worker-agy",
        tailTurnModels: ["gemini-flash-worker-agy"],
      },
      { geminiRoot: root },
    );
    assert.equal(sOrphanWorker.kind, "single");
    assert.equal(sOrphanWorker.model, "gemini-4-neon");

    // 1e. Truly custom orchestrator pairings keep kind="orchestrator" (Orchestrator Custom)
    fs.writeFileSync(
      path.join(root, "annotations", "sess-custom-opus.pbtxt"),
      'title:"Custom Opus Orch" plan_execute:true\n',
    );
    const sCustomOpus = inferModelStateFromDisk(
      "sess-custom-opus",
      {
        lastModelId: "claude-opus-5-5-high",
        tailTurnModels: ["claude-opus-5-5-high"],
        multiModelTurnPair: { first: "claude-opus-5-5-high", last: "gemini-4-hydrogen-xhigh" },
        multiModelTurnHasPlanExit: true,
      },
      { geminiRoot: root },
    );
    assert.equal(sCustomOpus.kind, "orchestrator");
    assert.deepEqual(sCustomOpus.orchestrator.planner, { model: "claude-opus-5-5", effort: "high" });
    assert.deepEqual(sCustomOpus.orchestrator.executor, { model: "gemini-4-hydrogen", effort: "xhigh" });

    fs.writeFileSync(
      path.join(root, "annotations", "sess-custom-sonnet.pbtxt"),
      'title:"Custom Sonnet Exec" plan_execute:true\n',
    );
    const sCustomSonnet = inferModelStateFromDisk(
      "sess-custom-sonnet",
      {
        lastModelId: "gemini-4-neon-xhigh",
        tailTurnModels: ["gemini-4-neon-xhigh"],
        multiModelTurnPair: { first: "gemini-4-neon-xhigh", last: "claude-sonnet-5-5-high" },
        multiModelTurnHasPlanExit: true,
      },
      { geminiRoot: root },
    );
    assert.equal(sCustomSonnet.kind, "orchestrator");
    assert.deepEqual(sCustomSonnet.orchestrator.planner, { model: "gemini-4-neon", effort: "xhigh" });
    assert.deepEqual(sCustomSonnet.orchestrator.executor, { model: "claude-sonnet-5-5", effort: "high" });

    // 1f. Mid-turn non-plan-execute switch without plan_execute:true stays single model
    const sMidTurnSwitch = inferModelStateFromDisk(
      "sess-switch",
      {
        lastModelId: "claude-opus-5-5-high",
        tailTurnModels: ["gemini-4-neon-high", "claude-opus-5-5-high"],
        multiModelTurnPair: { first: "gemini-4-neon-high", last: "claude-opus-5-5-high" },
        multiModelTurnHasPlanExit: false,
      },
      { geminiRoot: root },
    );
    assert.equal(sMidTurnSwitch.kind, "single");
    assert.equal(sMidTurnSwitch.model, "claude-opus-5-5");
    assert.equal(sMidTurnSwitch.effort, "high");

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

    // 6. Turbo mode persists in ChatModelStore and maps computeEffectiveAcpTarget to accept-edits (or plan during 2-phase plan)
    const turboSingle = store.set("sess-turbo", { kind: "single", model: "gemini-4-neon", effort: "high", userMode: "turbo" }, { geminiRoot: root });
    assert.equal(turboSingle.userMode, "turbo");
    assert.deepEqual(computeEffectiveAcpTarget(turboSingle), {
      model: "gemini-4-neon",
      effort: "high",
      mode: "accept-edits",
      engine: "single",
      isTwoPhasePlan: false,
    });
    const turboPlan = normalizeModelState({
      kind: "orchestrator",
      userMode: "turbo",
      orchestrator: { planner: { model: "gemini-4-neon", effort: "high" }, executor: { model: "gemini-4-hydrogen", effort: "high" }, phase: "plan" },
    });
    assert.equal(turboPlan.userMode, "turbo");
    assert.equal(computeEffectiveAcpTarget(turboPlan).mode, "plan");
    assert.equal(computeEffectiveAcpTarget(turboPlan).isTwoPhasePlan, true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(cfgDir, { recursive: true, force: true });
  }
});

test("parseAgyModelsOutput parses agy models stdout into base configOptions and modelEfforts", () => {
  const raw = [
    "\r⠋ Fetching available models...\rFetching available models...",
    "gemini-4-neon-high\tGemini 4 Neon (High)",
    "gemini-4-neon-xhigh\tGemini 4 Neon (XHigh)",
    "gemini-4-neon-medium\tGemini 4 Neon (Medium)",
    "gemini-4-neon-low\tGemini 4 Neon (Low)",
    "gemini-4-carbon-medium\tGemini 4 Carbon (Medium)",
    "gemini-4-carbon-high\tGemini 4 Carbon (High)",
    "gemini-4-carbon-low\tGemini 4 Carbon (Low)",
    "gemini-pro-orchestrator-neon\tOrchestrator (Neon)",
    "claude-opus-5-5-low\tClaude Opus 5.5 (Low)",
    "claude-opus-5-5-high\tClaude Opus 5.5 (High)",
    "gpt-oss-120b-medium\tGPT-OSS 120B (Medium)",
  ].join("\n");

  const parsed = parseAgyModelsOutput(raw);
  assert.ok(parsed);
  const modelOpt = parsed.configOptions.find((o) => o.id === "model");
  assert.ok(modelOpt);
  assert.deepEqual(modelOpt.options, [
    { value: "gemini-4-neon", name: "Gemini 4 Neon" },
    { value: "gemini-4-carbon", name: "Gemini 4 Carbon" },
    { value: "gemini-pro-orchestrator-neon", name: "Orchestrator (Neon)" },
    { value: "claude-opus-5-5", name: "Claude Opus 5.5" },
    { value: "gpt-oss-120b-medium", name: "GPT-OSS 120B (Medium)" },
  ]);
  assert.deepEqual(parsed.modelEfforts, {
    "gemini-4-neon": ["low", "medium", "high", "xhigh"],
    "gemini-4-carbon": ["low", "medium", "high"],
    "gemini-pro-orchestrator-neon": [],
    "claude-opus-5-5": ["low", "high"],
    "gpt-oss-120b-medium": [],
  });
  const thoughtOpt = parsed.configOptions.find((o) => o.id === "thought_level");
  assert.deepEqual(
    thoughtOpt.options.map((o) => o.value),
    ["low", "medium", "high", "xhigh"],
  );

  assert.equal(parseAgyModelsOutput("Error: not authenticated\n"), null);
  assert.equal(parseAgyModelsOutput(""), null);
});
