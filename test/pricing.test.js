import test from "node:test";
import assert from "node:assert/strict";
import {
  CARBON_STANDARD_AT_MS,
  EFFORT_ORDER,
  FLASH_STANDARD_AT_MS,
  RATE_SPECS,
  classifyModelSpec,
  classifyPool,
  computeStepCost,
  computeStepCostExclCache,
  describeRateCard,
  isMonitorStep,
  pickModelRates,
  splitModelEffort,
  switchPenaltyUsd,
} from "../lib/pricing.js";

test("lib/pricing covers all 8 RATE_SPECS (including safety monitor Flash Lite), intro/standard schedules, effort splitting, and pool classification", () => {
  assert.equal(Object.keys(RATE_SPECS).length, 8);
  assert.equal(EFFORT_ORDER.xhigh, 4);
  assert.equal(CARBON_STANDARD_AT_MS, Date.UTC(2026, 11, 1, 0, 0, 0));
  assert.equal(FLASH_STANDARD_AT_MS, Date.UTC(2027, 0, 1, 0, 0, 0));

  // Effort splitting respects orchestrator & worker aliases
  assert.deepEqual(splitModelEffort(null), [null, null]);
  assert.deepEqual(splitModelEffort("gemini-4-neon-xhigh"), ["gemini-4-neon", "xhigh"]);
  assert.deepEqual(splitModelEffort("claude-sonnet-5-5-low"), ["claude-sonnet-5-5", "low"]);
  assert.deepEqual(splitModelEffort("gemini-pro-orchestrator-neon"), ["gemini-pro-orchestrator-neon", null]);
  assert.deepEqual(splitModelEffort("gemini-pro-orchestrator-high"), ["gemini-pro-orchestrator-high", null]);
  assert.deepEqual(splitModelEffort("gemini-flash-worker-agy-low"), ["gemini-flash-worker-agy-low", null]);

  // Model classification & pool routing
  assert.equal(classifyModelSpec("MODEL_TIER_FLASH_LITE").id, "gemini-flash-lite");
  assert.equal(classifyModelSpec("sir_flash_lite").id, "gemini-flash-lite");
  assert.equal(classifyModelSpec("gemini-4-hydrogen-sonar").id, "gemini-4-hydrogen");
  assert.equal(classifyModelSpec("gemini-flash-worker-agy").id, "gemini-4-hydrogen");
  assert.equal(classifyModelSpec("gemini-3.8-flash-high").id, "gemini-3.8-flash");
  assert.equal(classifyModelSpec("gemini-pro-orchestrator-neon").id, "gemini-4-neon");
  assert.equal(classifyModelSpec("gemini-pro-orchestrator-argon").id, "gemini-4-argon");
  assert.equal(classifyModelSpec("gemini-pro-orchestrator").id, "gemini-4-carbon");
  assert.equal(classifyModelSpec("claude-opus-5-5-medium").id, "claude-opus-5-5");
  assert.equal(classifyModelSpec("claude-sonnet-5-5").id, "claude-sonnet-5-5");
  assert.equal(classifyModelSpec("gpt-oss-120b-medium"), null);

  assert.equal(classifyPool("MODEL_TIER_FLASH_LITE"), "gemini");
  assert.equal(classifyPool("gemini-4-hydrogen-sonar"), "gemini");
  assert.equal(isMonitorStep({ step_type: "SAFETY_MONITOR" }), true);
  assert.equal(isMonitorStep({ step_type: "MODEL_CALL" }), false);
  assert.equal(classifyPool("gemini-4-neon-xhigh"), "gemini");
  assert.equal(classifyPool("claude-opus-5-5"), "claude");
  assert.equal(classifyPool("claude-custom-unknown"), "claude");
  assert.equal(classifyPool("gemini-experimental"), "gemini");
  assert.equal(classifyPool("gpt-oss-120b-medium"), "claude");
  assert.equal(classifyPool("openai-o3"), "claude");
  assert.equal(classifyPool("custom-unknown-model"), "untagged");
  assert.equal(classifyPool(null), "untagged");

  // Date-aware schedules + intro/standard overrides
  const nov30 = Date.parse("2026-11-30T23:59:59Z");
  const dec01 = Date.parse("2026-12-01T00:00:00Z");
  const jan01 = Date.parse("2027-01-01T00:00:00Z");

  assert.deepEqual(pickModelRates("gemini-4-carbon", nov30, "auto"), { input: 2.0, cacheRead: 0.1, output: 10.0 });
  assert.deepEqual(pickModelRates("gemini-4-carbon", dec01, "auto"), { input: 4.0, cacheRead: 0.2, output: 20.0 });
  assert.deepEqual(pickModelRates("gemini-4-carbon", dec01, "intro"), { input: 2.0, cacheRead: 0.1, output: 10.0 });
  assert.deepEqual(pickModelRates("gemini-4-carbon", nov30, "standard"), { input: 4.0, cacheRead: 0.2, output: 20.0 });
  assert.deepEqual(pickModelRates("gemini-3.8-flash", dec01, "auto"), { input: 0.75, cacheRead: 0.075, output: 3.75 });
  assert.deepEqual(pickModelRates("gemini-3.8-flash", jan01, "auto"), { input: 1.5, cacheRead: 0.15, output: 7.5 });

  // Step cost, excl cache, switch penalty & rate cards
  const res = computeStepCost("gemini-4-neon-xhigh", nov30, 1_000_000, 10_000_000, 100_000, "auto");
  assert.equal(res.pool, "gemini");
  assert.equal(Math.round(res.usd * 1e6) / 1e6, 6.0);
  assert.equal(Math.round(computeStepCostExclCache(res.rate, 1_000_000, 100_000) * 1e6) / 1e6, 4.5);
  assert.equal(Math.round(switchPenaltyUsd(res.rate, 1_000_000) * 1e6) / 1e6, 2.85);
  assert.equal(switchPenaltyUsd(null, 1_000_000), 0);

  const cards = describeRateCard(nov30, "auto");
  assert.equal(cards.length, 8);
  const flashLiteCard = cards.find((c) => c.id === "gemini-flash-lite");
  assert.equal(flashLiteCard.input_per_m, 0.1);
  assert.equal(flashLiteCard.output_per_m, 0.4);
  const carbonCard = cards.find((c) => c.id === "gemini-4-carbon");
  assert.equal(carbonCard.input_per_m, 2.0);
  assert.equal(carbonCard.standard.input_per_m, 4.0);
  assert.ok(carbonCard.standard_starts_at.startsWith("2026-12-01T00:00:00"));
});
