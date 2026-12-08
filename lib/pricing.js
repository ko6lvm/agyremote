/** Model pool classification and date-aware API rate card definitions aligned with QuotaTracker pricing. */

const EFFORT_SUFFIX_RE = /^(.+)-(minimal|low|medium|high|xhigh|max)$/i;

export const EFFORT_ORDER = {
  minimal: 0,
  low: 1,
  medium: 2,
  high: 3,
  xhigh: 4,
  max: 5,
};

export const CARBON_STANDARD_AT_MS = Date.UTC(2026, 11, 1, 0, 0, 0); // 2026-12-01T00:00:00Z
export const FLASH_STANDARD_AT_MS = Date.UTC(2027, 0, 1, 0, 0, 0); // 2027-01-01T00:00:00Z

export const RATE_SPECS = {
  "gemini-flash-lite": {
    id: "gemini-flash-lite",
    family: "Gemini Flash Lite (Monitor)",
    pool: "gemini",
    intro: { input: 0.1, cacheRead: 0.01, output: 0.4 },
    standard: { input: 0.1, cacheRead: 0.01, output: 0.4 },
    standardStartsAtMs: null,
    scheduleNote: "Est. $0.10/$0.01/$0.40 per 1M tokens (sir_flash_lite Stage 2 safety monitor; tokens estimated from log chars / 4)",
  },
  "gemini-3.8-flash": {
    id: "gemini-3.8-flash",
    family: "Gemini 3.8 Flash",
    pool: "gemini",
    intro: { input: 0.75, cacheRead: 0.075, output: 3.75 },
    standard: { input: 1.5, cacheRead: 0.15, output: 7.5 },
    standardStartsAtMs: FLASH_STANDARD_AT_MS,
    scheduleNote: "Promo $0.75/$0.075/$3.75 per 1M through 2026-12-31; $1.50/$0.15/$7.50 starting 2027-01-01",
  },
  "gemini-4-hydrogen": {
    id: "gemini-4-hydrogen",
    family: "Gemini 4 Hydrogen",
    pool: "gemini",
    intro: { input: 1.5, cacheRead: 0.075, output: 7.5 },
    standard: { input: 1.5, cacheRead: 0.075, output: 7.5 },
    standardStartsAtMs: null,
    scheduleNote: "Standard $1.50/$0.075/$7.50 per 1M tokens (also covers gemini-flash-worker-agy and gemini-4-hydrogen-sonar Stage 3 monitor)",
  },
  "gemini-4-neon": {
    id: "gemini-4-neon",
    family: "Gemini 4 Neon",
    pool: "gemini",
    intro: { input: 3.0, cacheRead: 0.15, output: 15.0 },
    standard: { input: 3.0, cacheRead: 0.15, output: 15.0 },
    standardStartsAtMs: null,
    scheduleNote: "Standard $3.00/$0.15/$15.00 per 1M tokens (also covers gemini-pro-orchestrator-neon)",
  },
  "gemini-4-carbon": {
    id: "gemini-4-carbon",
    family: "Gemini 4 Carbon",
    pool: "gemini",
    intro: { input: 2.0, cacheRead: 0.1, output: 10.0 },
    standard: { input: 4.0, cacheRead: 0.2, output: 20.0 },
    standardStartsAtMs: CARBON_STANDARD_AT_MS,
    scheduleNote: "Intro $2.00/$0.10/$10.00 per 1M through 2026-11-30; $4.00/$0.20/$20.00 starting 2026-12-01 (also covers gemini-pro-orchestrator)",
  },
  "gemini-4-argon": {
    id: "gemini-4-argon",
    family: "Gemini 4 Argon",
    pool: "gemini",
    intro: { input: 2.0, cacheRead: 0.1, output: 10.0 },
    standard: { input: 4.0, cacheRead: 0.2, output: 20.0 },
    standardStartsAtMs: CARBON_STANDARD_AT_MS,
    scheduleNote: "Intro $2.00/$0.10/$10.00 per 1M through 2026-11-30; $4.00/$0.20/$20.00 starting 2026-12-01",
  },
  "claude-opus-5-5": {
    id: "claude-opus-5-5",
    family: "Claude Opus 5.5",
    pool: "claude",
    intro: { input: 4.0, cacheRead: 0.2, output: 20.0 },
    standard: { input: 4.0, cacheRead: 0.2, output: 20.0 },
    standardStartsAtMs: null,
    scheduleNote: "Standard $4.00/$0.20/$20.00 per 1M tokens (separate 3P quota pool)",
  },
  "claude-sonnet-5-5": {
    id: "claude-sonnet-5-5",
    family: "Claude Sonnet 5.5",
    pool: "claude",
    intro: { input: 2.0, cacheRead: 0.1, output: 10.0 },
    standard: { input: 2.0, cacheRead: 0.1, output: 10.0 },
    standardStartsAtMs: null,
    scheduleNote: "Standard $2.00/$0.10/$10.00 per 1M tokens (separate 3P quota pool)",
  },
};

/** Split a raw model string into [baseModel, effortTier] when it has an effort suffix. */
export function splitModelEffort(model) {
  if (!model) return [null, null];
  const text = String(model).trim();
  if (!text) return [null, null];
  const m = EFFORT_SUFFIX_RE.exec(text);
  if (!m) return [text, null];
  const base = m[1];
  const effort = m[2].toLowerCase();
  const baseLower = base.toLowerCase();
  if (baseLower.includes("orchestrator") || baseLower.includes("worker")) {
    return [text, null];
  }
  return [base, effort];
}

/** Return true when a usage step represents a background CLI/ACP safety monitor call. */
export function isMonitorStep(step) {
  return Boolean(step && (step.step_type === "SAFETY_MONITOR" || step.is_monitor));
}

/** Map a raw transcript model string to its RateSpec, or null if untagged/unpriced. */
export function classifyModelSpec(model) {
  if (!model) return null;
  const m = String(model).trim().toLowerCase();
  if (!m) return null;
  if (m.includes("flash_lite") || m.includes("flash-lite") || m === "sir_flash_lite") {
    return RATE_SPECS["gemini-flash-lite"];
  }
  if (m === "gemini-flash-worker-agy" || m.includes("hydrogen")) {
    return RATE_SPECS["gemini-4-hydrogen"];
  }
  if (m.includes("3.8-flash") || (m.includes("flash") && m.includes("gemini"))) {
    return RATE_SPECS["gemini-3.8-flash"];
  }
  if (m === "gemini-pro-orchestrator-neon" || m.includes("neon")) {
    return RATE_SPECS["gemini-4-neon"];
  }
  if (m === "gemini-pro-orchestrator-argon" || m.includes("argon")) {
    return RATE_SPECS["gemini-4-argon"];
  }
  if (m === "gemini-pro-orchestrator" || m.includes("carbon")) {
    return RATE_SPECS["gemini-4-carbon"];
  }
  if (m.includes("claude-opus-5-5")) {
    return RATE_SPECS["claude-opus-5-5"];
  }
  if (m.includes("claude-sonnet-5-5")) {
    return RATE_SPECS["claude-sonnet-5-5"];
  }
  return null;
}

/** Return quota pool name ("gemini", "claude", or "untagged") for a raw model string. */
export function classifyPool(model) {
  const spec = classifyModelSpec(model);
  if (spec) return spec.pool;
  const m = model ? String(model).toLowerCase() : "";
  if (m.includes("claude") || m.includes("gpt") || m.includes("openai")) return "claude";
  if (m.includes("gemini")) return "gemini";
  return "untagged";
}

/** Resolve active USD / 1M-token rates for a RateSpec at timestampMs and pricing mode. */
export function resolveRateSpec(spec, tsMs = Date.now(), mode = "auto") {
  const ts = Number.isFinite(tsMs) ? tsMs : Date.now();
  const useStandard =
    mode === "standard" ||
    (mode === "auto" && spec.standardStartsAtMs !== null && ts >= spec.standardStartsAtMs);
  const active = useStandard ? spec.standard : spec.intro;
  return {
    family: spec.family,
    pool: spec.pool,
    input_per_m: active.input,
    cache_read_per_m: active.cacheRead,
    output_per_m: active.output,
    schedule_note: spec.scheduleNote,
  };
}

/** Return { input, cacheRead, output } USD / 1M-token rates or null when unpriced. */
export function pickModelRates(modelName = "", timestampMs = Date.now(), mode = "auto") {
  const spec = classifyModelSpec(modelName);
  if (!spec) return null;
  const ts = Number.isFinite(timestampMs) ? timestampMs : Date.now();
  const useStandard =
    mode === "standard" ||
    (mode === "auto" && spec.standardStartsAtMs !== null && ts >= spec.standardStartsAtMs);
  return useStandard ? spec.standard : spec.intro;
}

/** Return { pool, usd, rate } for one inference step. */
export function computeStepCost(model, tsMs, inputTokens, cacheReadTokens, outputTokens, mode = "auto") {
  const spec = classifyModelSpec(model);
  if (!spec) {
    return { pool: classifyPool(model), usd: 0, rate: null };
  }
  const rate = resolveRateSpec(spec, tsMs, mode);
  const usd =
    (Number(inputTokens || 0) * rate.input_per_m +
      Number(cacheReadTokens || 0) * rate.cache_read_per_m +
      Number(outputTokens || 0) * rate.output_per_m) /
    1_000_000;
  return { pool: rate.pool, usd, rate };
}

/** Return USD cost excluding cache reads (uncached input + output only). */
export function computeStepCostExclCache(rate, inputTokens, outputTokens) {
  if (!rate) return 0;
  return (
    (Number(inputTokens || 0) * rate.input_per_m + Number(outputTokens || 0) * rate.output_per_m) /
    1_000_000
  );
}

/** Return extra API USD paid when prior context misses cache on a model switch or rewind. */
export function switchPenaltyUsd(rate, reUncachedTokens) {
  if (!rate || !(reUncachedTokens > 0)) return 0;
  return (reUncachedTokens * Math.max(0, rate.input_per_m - rate.cache_read_per_m)) / 1_000_000;
}

/** Serialize all active rate cards for API/UI display. */
export function describeRateCard(nowMs = Date.now(), mode = "auto") {
  const ref = Number.isFinite(nowMs) ? nowMs : Date.now();
  return Object.entries(RATE_SPECS).map(([id, spec]) => {
    const active = resolveRateSpec(spec, ref, mode);
    return {
      id,
      family: spec.family,
      pool: spec.pool,
      input_per_m: active.input_per_m,
      cache_read_per_m: active.cache_read_per_m,
      output_per_m: active.output_per_m,
      intro: {
        input_per_m: spec.intro.input,
        cache_read_per_m: spec.intro.cacheRead,
        output_per_m: spec.intro.output,
      },
      standard: {
        input_per_m: spec.standard.input,
        cache_read_per_m: spec.standard.cacheRead,
        output_per_m: spec.standard.output,
      },
      standard_starts_at:
        spec.standardStartsAtMs !== null
          ? new Date(spec.standardStartsAtMs).toISOString().replace(".000Z", "+00:00")
          : null,
      schedule_note: spec.scheduleNote,
    };
  });
}
