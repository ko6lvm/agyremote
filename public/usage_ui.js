// Zero-dependency browser UI module for AgyRemote native Usage & Quota analytics.
// Exposes pure formatting, grouping, chart rendering, and controller helpers on globalThis.AgyUsage.

((globalScope) => {
  "use strict";

  const PRESETS = ["30m", "1h", "5h", "24h", "7d"];
  const SVG_NS = "http://www.w3.org/2000/svg";
  const POOL_CACHE_PREF_KEY = "agyremote_pool_cache_pref";

  const EFFORT_SUFFIX_RE = /^(.+)-(minimal|low|medium|high|xhigh|max)$/i;
  const EFFORT_ORDER = {
    minimal: 0,
    low: 1,
    medium: 2,
    high: 3,
    xhigh: 4,
    max: 5,
  };

  function fmtInt(n) {
    return Math.round(Number(n || 0)).toLocaleString("en-US");
  }

  function fmtCompactTokens(n) {
    const num = Number(n || 0);
    if (num >= 1_000_000_000) return `${(num / 1_000_000_000).toFixed(2)}B`;
    if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(2)}M`;
    if (num >= 10_000) return `${(num / 1_000).toFixed(1)}k`;
    return fmtInt(num);
  }

  function fmtUsd(n) {
    const num = Number(n || 0);
    if (num > 0 && num < 0.01) return `$${num.toFixed(4)}`;
    return `$${num.toFixed(2)}`;
  }

  function fmtPct(ratio) {
    return `${(Number(ratio || 0) * 100).toFixed(1)}%`;
  }

  function fmtLocalTime(iso) {
    if (!iso) return "—";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString("en-US", {
      month: "short",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });
  }

  function fmtRelativeAgo(iso, nowMs = Date.now()) {
    if (!iso) return "—";
    const ms = Date.parse(iso);
    if (Number.isNaN(ms)) return iso;
    const diffSec = Math.max(0, Math.floor((nowMs - ms) / 1000));
    if (diffSec < 60) return `${diffSec}s ago`;
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 48) return `${diffHr}h ${diffMin % 60}m ago`;
    const diffDay = Math.floor(diffHr / 24);
    return `${diffDay}d ago`;
  }

  function fmtDurationSeconds(seconds) {
    if (!Number.isFinite(seconds) || seconds <= 0) return "now";
    const s = Math.floor(seconds);
    if (s < 60) return "<1m";
    const days = Math.floor(s / 86400);
    const hours = Math.floor((s % 86400) / 3600);
    const mins = Math.floor((s % 3600) / 60);
    if (days > 0) return `${days}d ${hours}h`;
    if (hours > 0) return `${hours}h ${mins}m`;
    return `${mins}m`;
  }

  function toDatetimeLocalValue(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    const pad = (x) => String(x).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function isRelativeWindow(expr) {
    return /^\d+\s*[smhdw]$/i.test(String(expr || "").trim());
  }

  function splitModelEffort(rawModel) {
    if (!rawModel) return { baseModel: null, effort: null };
    const text = String(rawModel).trim();
    if (!text) return { baseModel: null, effort: null };
    const match = EFFORT_SUFFIX_RE.exec(text);
    if (!match) return { baseModel: text, effort: null };
    const base = match[1];
    const effort = match[2].toLowerCase();
    const baseLower = base.toLowerCase();
    if (baseLower.includes("orchestrator") || baseLower.includes("worker")) {
      return { baseModel: text, effort: null };
    }
    return { baseModel: base, effort };
  }

  function effortSortRank(effort) {
    if (!effort) return -1;
    const rank = EFFORT_ORDER[String(effort).toLowerCase()];
    return rank === undefined ? 99 : rank;
  }

  function dedupeBaseModels(rawModels) {
    const seen = new Set();
    const out = [];
    for (const raw of rawModels || []) {
      const base = splitModelEffort(raw).baseModel || raw;
      if (!seen.has(base)) {
        seen.add(base);
        out.push(base);
      }
    }
    return out;
  }

  function groupModelsForBreakdown(models) {
    const byBase = new Map();
    for (const m of models || []) {
      const parsed = splitModelEffort(m.model);
      const baseModel = m.base_model || parsed.baseModel || m.model;
      const effort = m.effort !== undefined ? m.effort : parsed.effort;
      let grp = byBase.get(baseModel);
      if (!grp) {
        grp = {
          baseModel,
          family: m.family,
          pool: m.pool,
          priced: Boolean(m.priced),
          hasEffortTiers: Boolean(effort),
          calls: 0,
          input_tokens: 0,
          cache_read_tokens: 0,
          output_tokens: 0,
          total_tokens: 0,
          cost_usd: 0,
          children: [],
        };
        byBase.set(baseModel, grp);
      }
      grp.calls += m.calls;
      grp.input_tokens += m.input_tokens;
      grp.cache_read_tokens += m.cache_read_tokens;
      grp.output_tokens += m.output_tokens;
      grp.total_tokens += m.total_tokens;
      grp.cost_usd += m.cost_usd;
      if (m.priced) grp.priced = true;
      if (effort) grp.hasEffortTiers = true;
      grp.children.push(m);
    }

    const groups = Array.from(byBase.values());
    for (const grp of groups) {
      grp.children.sort((a, b) => {
        const effA = a.effort !== undefined ? a.effort : splitModelEffort(a.model).effort;
        const effB = b.effort !== undefined ? b.effort : splitModelEffort(b.model).effort;
        const rDiff = effortSortRank(effA) - effortSortRank(effB);
        if (rDiff !== 0) return rDiff;
        return String(a.model).localeCompare(String(b.model));
      });
    }
    groups.sort(
      (a, b) =>
        b.cost_usd - a.cost_usd ||
        b.total_tokens - a.total_tokens ||
        a.baseModel.localeCompare(b.baseModel),
    );
    return groups;
  }

  function sortChatModelBreakdown(rows) {
    return groupModelsForBreakdown(rows).flatMap((g) => g.children);
  }

  function groupStepsForTimeline(steps) {
    const out = [];
    let buf = [];
    let bufKey = "";
    let bufIsMonitor = false;
    let bufModelLabel = "";

    const flush = () => {
      if (buf.length === 0) return;
      if (buf.length === 1) {
        out.push({ kind: "single", step: buf[0] });
        buf = [];
        bufKey = "";
        bufIsMonitor = false;
        bufModelLabel = "";
        return;
      }
      let inputTokens = 0;
      let cacheReadTokens = 0;
      let outputTokens = 0;
      let costUsd = 0;
      let firstTs = buf[0].ts;
      let lastTs = buf[0].ts;
      let firstMs = Date.parse(firstTs);
      let lastMs = firstMs;
      let minStep = null;
      let maxStep = null;

      for (const st of buf) {
        inputTokens += st.input_tokens;
        cacheReadTokens += st.cache_read_tokens;
        outputTokens += st.output_tokens;
        costUsd += st.cost_usd;

        const ms = Date.parse(st.ts);
        if (Number.isFinite(ms) && Number.isFinite(firstMs)) {
          if (ms < firstMs) {
            firstMs = ms;
            firstTs = st.ts;
          }
          if (ms > lastMs) {
            lastMs = ms;
            lastTs = st.ts;
          }
        } else {
          if (st.ts < firstTs) firstTs = st.ts;
          if (st.ts > lastTs) lastTs = st.ts;
        }

        if (st.step_index !== null && st.step_index !== undefined) {
          minStep = minStep === null ? st.step_index : Math.min(minStep, st.step_index);
          maxStep = maxStep === null ? st.step_index : Math.max(maxStep, st.step_index);
        }
      }

      out.push({
        kind: "group",
        modelKey: bufKey,
        modelLabel: bufModelLabel || bufKey,
        isMonitor: bufIsMonitor,
        monitorStage: bufIsMonitor ? Number(buf[0]?.monitor_stage || 2) : null,
        steps: buf,
        input_tokens: inputTokens,
        cache_read_tokens: cacheReadTokens,
        output_tokens: outputTokens,
        cost_usd: costUsd,
        firstTs,
        lastTs,
        minStepIndex: minStep,
        maxStepIndex: maxStep,
      });
      buf = [];
      bufKey = "";
      bufIsMonitor = false;
      bufModelLabel = "";
    };

    for (const s of steps || []) {
      const isMon = Boolean(s.is_monitor || s.type === "SAFETY_MONITOR");
      const isStage3Mon = isMon && Number(s.monitor_stage) === 3;
      if (Boolean(s.switched_from) || s.rewound_from_step != null || isStage3Mon) {
        flush();
        out.push({ kind: "single", step: s });
        continue;
      }
      const rawLabel = s.model || `untagged (${s.type})`;
      const key = isMon ? `monitor:${Number(s.monitor_stage || 2)}:${rawLabel}` : rawLabel;
      if (buf.length > 0 && key !== bufKey) {
        flush();
      }
      bufKey = key;
      bufIsMonitor = isMon;
      bufModelLabel = rawLabel;
      buf.push(s);
    }
    flush();
    return out;
  }

  function buildCollapsedConfig(entries) {
    const collapsed_projects = [];
    const collapsed_nicknames = {};
    const seenKeyToCanonical = new Map();

    for (const item of entries || []) {
      const cleanedRule = String(item.rule || "").trim();
      if (!cleanedRule) continue;
      const key = cleanedRule.toLowerCase();
      let canonical = seenKeyToCanonical.get(key);
      if (!canonical) {
        canonical = cleanedRule;
        seenKeyToCanonical.set(key, canonical);
        collapsed_projects.push(canonical);
      }
      const nick = String(item.nickname ?? "").trim();
      if (nick) {
        collapsed_nicknames[canonical] = nick;
      }
    }
    return { collapsed_projects, collapsed_nicknames };
  }

  function bucketQuerySince(bucket) {
    return bucket.query_since || bucket.window_start;
  }

  function resolveActiveLiveBucketId(buckets, since, preferredBucketId) {
    if (!buckets || buckets.length === 0) return null;
    const activeBuckets = buckets.filter((b) => b.window_active !== false);
    const matchesBucket = (b) =>
      b.window_start === since || (Boolean(b.query_since) && b.query_since === since);
    if (preferredBucketId) {
      const preferred = activeBuckets.find((b) => b.id === preferredBucketId && matchesBucket(b));
      if (preferred) return preferred.id;
    }
    const match = activeBuckets.find(matchesBucket);
    return match ? match.id : null;
  }

  function el(doc, tag, className = "", text) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function svgEl(doc, tag, attrs = {}) {
    const node = doc.createElementNS ? doc.createElementNS(SVG_NS, tag) : doc.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      node.setAttribute(k, String(v));
    }
    return node;
  }

  function createIcon(doc, name, size = 14) {
    const svg = svgEl(doc, "svg", {
      width: size,
      height: size,
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": 2,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    });
    const addPath = (d) => svg.appendChild(svgEl(doc, "path", { d }));
    if (name === "chevronDown") {
      addPath("m6 9 6 6 6-6");
    } else if (name === "chevronUp") {
      addPath("m18 15-6-6-6 6");
    } else if (name === "copy") {
      svg.appendChild(svgEl(doc, "rect", { x: 9, y: 9, width: 13, height: 13, rx: 2 }));
      addPath("M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1");
    } else if (name === "download") {
      addPath("M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4");
      addPath("M7 10l5 5 5-5");
      addPath("M12 15V3");
    } else if (name === "external") {
      addPath("M15 3h6v6");
      addPath("M10 14 21 3");
      addPath("M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6");
    }
    return svg;
  }

  function badge(doc, text, variant) {
    return el(doc, "span", `usage-badge is-${variant}`, text);
  }

  function poolBadge(doc, pool) {
    return badge(doc, pool, pool === "gemini" ? "green" : pool === "claude" ? "amber" : "muted");
  }

  function renderModelLabel(doc, rawModel, fallbackType, checkpoint = false) {
    const frag = doc.createDocumentFragment();
    if (!rawModel) {
      frag.appendChild(doc.createTextNode(`untagged (${fallbackType || "UNKNOWN"})`));
      return frag;
    }
    const { baseModel, effort } = splitModelEffort(rawModel);
    frag.appendChild(doc.createTextNode(baseModel || rawModel));
    if (effort) {
      frag.appendChild(el(doc, "span", "usage-model-effort", ` · ${effort}`));
    }
    if (checkpoint) {
      frag.appendChild(el(doc, "span", "usage-model-effort", " (checkpoint)"));
    }
    return frag;
  }

  function formatSwitchModelName(rawModel) {
    const { baseModel, effort } = splitModelEffort(rawModel);
    if (baseModel && effort) return `${baseModel} (${effort})`;
    return rawModel;
  }

  function createExpandAllButton(doc, toggles) {
    const btn = el(doc, "button", "inline-link-btn usage-expand-all-btn", "Expand all");
    btn.type = "button";
    const sync = () => {
      const allOpen = toggles.length > 0 && toggles.every((g) => g.isExpanded());
      btn.textContent = allOpen ? "Collapse all" : "Expand all";
    };
    btn.addEventListener("click", () => {
      const anyCollapsed = toggles.some((g) => !g.isExpanded());
      for (const g of toggles) g.setExpanded(anyCollapsed);
      sync();
    });
    return { btn, sync };
  }

  /** Render responsive stacked burn histogram + accessible active-bucket table. */
  function renderBurnHistogram(buckets, spanLabel, doc = globalScope.document) {
    const list = Array.isArray(buckets) ? buckets : [];
    const figure = el(doc, "figure", "usage-card usage-histogram");

    const header = el(doc, "div", "usage-histogram-head");
    const title = el(doc, "figcaption", "usage-card-title", `Burn Timeline (${spanLabel})`);
    const legend = el(doc, "div", "usage-histogram-legend mono");

    const makeLegendItem = (toneClass, label) => {
      const span = el(doc, "span", "usage-legend-item");
      const swatch = el(doc, "span", `usage-legend-swatch ${toneClass}`);
      swatch.setAttribute("aria-hidden", "true");
      const text = el(doc, "span", "", label);
      span.append(swatch, text);
      return span;
    };
    legend.append(
      makeLegendItem("is-gemini", "Gemini $"),
      makeLegendItem("is-monitor", "Safety Monitors $"),
      makeLegendItem("is-claude", "Claude $"),
      makeLegendItem("is-untagged", "Untagged activity"),
    );
    header.append(title, legend);

    const readout = el(
      doc,
      "div",
      "usage-histogram-readout mono",
      "Hover, tap, or focus a bar to inspect bucket tokens and cost.",
    );

    const maxCost = Math.max(0, ...list.map((b) => Number(b.gemini_cost || 0) + Number(b.claude_cost || 0)));
    const useTokensScale = maxCost <= 0;
    const maxVal = useTokensScale
      ? Math.max(1, ...list.map((b) => Number(b.total_tokens || 0)))
      : Math.max(0.01, maxCost);

    const width = 960;
    const height = 156;
    const padL = 56;
    const padR = 14;
    const padT = 10;
    const padB = 26;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;

    const chartWrap = el(doc, "div", "usage-histogram-chart-wrap");
    chartWrap.setAttribute("role", "region");
    chartWrap.setAttribute("aria-label", `Burn histogram over ${spanLabel}`);
    chartWrap.tabIndex = 0;

    const svg = svgEl(doc, "svg", {
      viewBox: `0 0 ${width} ${height}`,
      role: "img",
      "aria-label": `Burn histogram over ${spanLabel}`,
      class: "usage-histogram-svg",
    });

    for (const frac of [0, 0.5, 1]) {
      const y = padT + plotH * (1 - frac);
      svg.appendChild(
        svgEl(doc, "line", {
          x1: padL,
          y1: y,
          x2: width - padR,
          y2: y,
          stroke: frac === 0 ? "var(--border)" : "var(--border-subtle)",
          "stroke-width": 1,
        }),
      );
      const tick = svgEl(doc, "text", {
        x: padL - 6,
        y: y + 4,
        "text-anchor": "end",
        fill: "var(--text-muted)",
        "font-size": 11,
        "font-family": "var(--font-mono)",
      });
      tick.textContent = useTokensScale ? fmtCompactTokens(maxVal * frac) : fmtUsd(maxVal * frac);
      svg.appendChild(tick);
    }

    const n = Math.max(1, list.length);
    const stepW = plotW / n;
    const barW = Math.max(2, Math.min(28, stepW - 2));
    const labelStep = Math.max(1, Math.ceil(n / 8));

    list.forEach((b, idx) => {
      const x = padL + idx * stepW + (stepW - barW) / 2;
      const gemCost = Number(b.gemini_cost || 0);
      const monCost = Math.min(gemCost, Math.max(0, Number(b.monitor_cost || 0)));
      const gemAgentCost = Math.max(0, gemCost - monCost);
      const claudeCost = Number(b.claude_cost || 0);
      const totalCost = gemCost + claudeCost;
      const totTok = Number(b.total_tokens || 0);
      const val = useTokensScale ? totTok : totalCost;
      const hTotal = val > 0 ? Math.max(2, (val / maxVal) * plotH) : 0;

      const group = svgEl(doc, "g", {
        tabindex: "0",
        role: "button",
        "aria-label": `${b.label}: ${fmtUsd(totalCost)}, ${fmtCompactTokens(totTok)} tokens, ${b.calls} calls${monCost > 0 ? `, monitors ~${fmtUsd(monCost)}` : ""}`,
        class: "usage-histogram-bar-group",
      });

      group.appendChild(
        svgEl(doc, "rect", {
          x: padL + idx * stepW,
          y: padT,
          width: stepW,
          height: plotH,
          fill: "transparent",
        }),
      );

      if (useTokensScale) {
        if (totTok > 0) {
          group.appendChild(
            svgEl(doc, "rect", {
              x,
              y: padT + plotH - hTotal,
              width: barW,
              height: hTotal,
              rx: 2,
              fill: "var(--border-strong)",
            }),
          );
        }
      } else if (totalCost > 0) {
        const hGemAgent = (gemAgentCost / maxVal) * plotH;
        const hMon = (monCost / maxVal) * plotH;
        const hClaude = (claudeCost / maxVal) * plotH;
        let yCursor = padT + plotH;
        if (gemAgentCost > 0) {
          const hh = Math.max(2, hGemAgent);
          yCursor -= hh;
          group.appendChild(
            svgEl(doc, "rect", {
              x,
              y: yCursor,
              width: barW,
              height: hh,
              rx: 1.5,
              fill: "var(--green)",
            }),
          );
        }
        if (monCost > 0) {
          const hh = Math.max(2, hMon);
          yCursor -= hh;
          group.appendChild(
            svgEl(doc, "rect", {
              x,
              y: yCursor,
              width: barW,
              height: hh,
              rx: 1.5,
              fill: "var(--red)",
            }),
          );
        }
        if (claudeCost > 0) {
          const hh = Math.max(2, hClaude);
          yCursor -= hh;
          group.appendChild(
            svgEl(doc, "rect", {
              x,
              y: yCursor,
              width: barW,
              height: hh,
              rx: 1.5,
              fill: "var(--amber)",
            }),
          );
        }
      } else if (totTok > 0) {
        group.appendChild(
          svgEl(doc, "rect", {
            x,
            y: padT + plotH - 3,
            width: barW,
            height: 3,
            rx: 1,
            fill: "var(--border-strong)",
          }),
        );
      }

      const showReadout = () => {
        const monPart =
          Number(b.monitor_calls || 0) > 0 || monCost > 0
            ? ` | Monitors ~${fmtUsd(monCost)} (${fmtInt(b.monitor_calls || 0)})`
            : "";
        readout.textContent = `${fmtLocalTime(b.start)} -> ${fmtLocalTime(b.end)} | ${b.calls} calls | ${fmtCompactTokens(totTok)} tokens (in=${fmtCompactTokens(b.input_tokens)}, cache=${fmtCompactTokens(b.cache_read_tokens)}, out=${fmtCompactTokens(b.output_tokens)}) | Gemini ${fmtUsd(gemCost)} | Claude ${fmtUsd(claudeCost)}${monPart}`;
      };
      group.addEventListener("mouseenter", showReadout);
      group.addEventListener("focus", showReadout);
      group.addEventListener("click", showReadout);
      svg.appendChild(group);

      if (idx % labelStep === 0 || idx === n - 1) {
        const lbl = svgEl(doc, "text", {
          x: padL + idx * stepW + stepW / 2,
          y: height - 6,
          "text-anchor": idx === n - 1 ? "end" : "middle",
          fill: "var(--text-muted)",
          "font-size": 11,
          "font-family": "var(--font-mono)",
        });
        lbl.textContent = b.label;
        svg.appendChild(lbl);
      }
    });

    const activeBuckets = list.filter((item) => item.calls > 0);
    const details = el(doc, "details", "usage-bucket-details");
    const summary = el(
      doc,
      "summary",
      "usage-bucket-summary",
      `Bucket table (${activeBuckets.length} active buckets)`,
    );
    details.appendChild(summary);

    if (!activeBuckets.length) {
      details.appendChild(el(doc, "div", "usage-empty-note", "No active buckets in this time window."));
    } else {
      const tableWrap = el(doc, "div", "usage-table-wrap usage-bucket-table-wrap");
      tableWrap.setAttribute("role", "region");
      tableWrap.setAttribute("aria-label", "Active time buckets");
      tableWrap.tabIndex = 0;
      const table = el(doc, "table", "usage-table mono tabular");
      const cap = el(doc, "caption", "sr-only", "Time bucketed token and cost breakdown");
      table.appendChild(cap);

      const thead = el(doc, "thead");
      const trHead = el(doc, "tr");
      for (const [h, isNum] of [
        ["Bucket", false],
        ["Calls", true],
        ["Input", true],
        ["Cache Read", true],
        ["Output", true],
        ["Gemini $", true],
        ["Monitors $", true],
        ["Claude $", true],
      ]) {
        const th = el(doc, "th", isNum ? "is-num" : "", h);
        th.scope = "col";
        trHead.appendChild(th);
      }
      thead.appendChild(trHead);
      table.appendChild(thead);

      const tbody = el(doc, "tbody");
      for (const b of activeBuckets) {
        const tr = el(doc, "tr");
        const cells = [
          [b.label, false],
          [fmtInt(b.calls), true],
          [fmtInt(b.input_tokens), true],
          [fmtInt(b.cache_read_tokens), true],
          [fmtInt(b.output_tokens), true],
          [fmtUsd(b.gemini_cost), true],
          [Number(b.monitor_cost || 0) > 0 ? `~${fmtUsd(b.monitor_cost)}` : "—", true],
          [fmtUsd(b.claude_cost), true],
        ];
        cells.forEach(([txt, isNum], i) => {
          const cell = el(doc, i === 0 ? "th" : "td", isNum ? "is-num" : "", txt);
          if (i === 0) cell.scope = "row";
          tr.appendChild(cell);
        });
        tbody.appendChild(tr);
      }
      table.appendChild(tbody);
      tableWrap.appendChild(table);
      details.appendChild(tableWrap);
    }

    chartWrap.appendChild(svg);
    figure.append(header, chartWrap, readout, details);
    return figure;
  }

  async function writeClipboardText(win, doc, text) {
    if (win?.navigator?.clipboard?.writeText) {
      await win.navigator.clipboard.writeText(text);
      return;
    }
    const ta = doc.createElement("textarea");
    ta.value = String(text ?? "");
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    doc.body?.appendChild?.(ta);
    ta.select?.();
    const ok = typeof doc.execCommand === "function" ? doc.execCommand("copy") : false;
    ta.remove?.();
    if (!ok) throw new Error("Clipboard unavailable");
  }

  function installDialogBackdropFallback(win, doc) {
    if (
      typeof win.HTMLDialogElement === "undefined" ||
      "closedBy" in win.HTMLDialogElement.prototype
    ) {
      return;
    }
    const outside = (e, dialog) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    for (const dialog of Array.from(doc.querySelectorAll("dialog"))) {
      if (dialog.getAttribute("closedby") !== "any") continue;
      let pressedOutside = false;
      dialog.addEventListener("pointerdown", (e) => {
        pressedOutside = outside(e, dialog);
      });
      dialog.addEventListener("pointerup", (e) => {
        if (pressedOutside && outside(e, dialog)) dialog.close();
      });
    }
  }

  function loadPoolCachePref(storage) {
    try {
      const raw = storage?.getItem?.(POOL_CACHE_PREF_KEY);
      if (!raw) return { gemini: true, claude: true };
      const parsed = JSON.parse(raw);
      return {
        gemini: parsed?.gemini !== false,
        claude: parsed?.claude !== false,
      };
    } catch {
      return { gemini: true, claude: true };
    }
  }

  function savePoolCachePref(storage, pref) {
    try {
      storage?.setItem?.(POOL_CACHE_PREF_KEY, JSON.stringify(pref));
    } catch {
      // ignore storage errors
    }
  }

  /** Create the native Usage & Quota Analytics view controller bound to #view-usage DOM nodes. */
  function createUsageController(opts = {}) {
    const win = opts.window || globalScope.window || globalScope;
    const doc = opts.document || win.document || globalScope.document;
    const storage = opts.storage || win.localStorage;
    const apiFetch = opts.apiFetch;
    const showToast = opts.showToast || (() => {});
    const isActiveView = opts.isActiveView || (() => false);
    const onOpenChat = opts.onOpenChat || (() => {});
    const onLiveQuotaUpdated = opts.onLiveQuotaUpdated || (() => {});
    const onConfigSaved = opts.onConfigSaved || (() => {});

    const VALID_SORTS = new Set(["cost", "tokens", "input", "cache", "output", "calls", "recent", "title"]);
    const VALID_POOLS = new Set(["all", "gemini", "claude", "monitors", "untagged"]);
    const VALID_TABS = new Set(["overview", "models", "export"]);

    const state = {
      tab: "overview",
      since: "24h",
      bucket: "",
      until: "",
      group: "grouped",
      pool: "all",
      project: "all",
      device: "all",
      q: "",
      sort: "cost",
      dir: "desc",
      autoRefresh: false,
    };

    let poolIncludeCache = loadPoolCachePref(storage);
    let overview = null;
    let usage = null;
    let liveQuota = null;
    let inflight = null;
    let detailInflight = null;
    let autoTimer = null;
    let searchTimer = null;
    let livePollTimer = null;
    let livePollAttempts = 0;
    let clockInterval = null;
    let initializedUrl = false;
    let activeDetailCid = null;

    const scanStatusEl = doc.getElementById("usage-scan-status");
    const syncQuotaBtn = doc.getElementById("btn-usage-sync-quota");
    const syncQuotaLabel = doc.getElementById("label-usage-sync-quota");
    const liveBucketBtns = Array.from(doc.querySelectorAll(".usage-bucket-btn"));
    const cutoffLabelEl = doc.getElementById("usage-cutoff-label");
    const errorBannerEl = doc.getElementById("usage-error-banner");
    const tabContentEl = doc.getElementById("usage-tab-content");
    const announcerEl = doc.getElementById("usage-live-announcer");

    const customSinceInput = doc.getElementById("usage-custom-since");
    const datetimePicker = doc.getElementById("usage-datetime-picker");
    const searchInput = doc.getElementById("usage-search");
    const projectSelect = doc.getElementById("usage-project-select");
    const poolSelect = doc.getElementById("usage-pool-select");
    const deviceFilterEl = doc.getElementById("usage-device-filter");
    const autoRefreshToggle = doc.getElementById("usage-auto-refresh");

    const chatDialog = doc.getElementById("usage-chat-dialog");
    const chatDialogTitle = doc.getElementById("usage-chat-dialog-title");
    const chatDialogSubtitle = doc.getElementById("usage-chat-dialog-subtitle");
    const chatDialogOpenBtn = doc.getElementById("btn-usage-chat-open");
    const chatDialogBody = doc.getElementById("usage-chat-dialog-body");

    const calDialog = doc.getElementById("usage-calibrate-dialog");
    const calForm = doc.getElementById("usage-calibrate-form");
    const calModeSelect = doc.getElementById("usage-cfg-pricing-mode");
    const calG5hInput = doc.getElementById("usage-cfg-g5h");
    const calGwkInput = doc.getElementById("usage-cfg-gwk");
    const calCwkInput = doc.getElementById("usage-cfg-cwk");
    const calCollapsedListEl = doc.getElementById("usage-cfg-collapsed-projects-list");
    const calCustomRulesListEl = doc.getElementById("usage-cfg-custom-rules-list");
    const calErrorEl = doc.getElementById("usage-cfg-error");

    const tabBtns = Array.from(doc.querySelectorAll(".usage-tab-btn"));
    const presetBtns = Array.from(doc.querySelectorAll(".usage-preset-btn"));
    const groupBtns = Array.from(doc.querySelectorAll(".usage-group-btn"));

    function readUrlState() {
      const qs = new win.URLSearchParams(win.location?.search || "");
      const tabRaw = qs.get("tab");
      state.tab = VALID_TABS.has(tabRaw) ? tabRaw : "overview";
      state.since = qs.get("since") || "24h";
      state.bucket = qs.get("bucket") || "";
      state.until = qs.get("until") || "";
      state.group = qs.get("group") === "flat" ? "flat" : "grouped";
      const poolRaw = qs.get("pool");
      state.pool = VALID_POOLS.has(poolRaw) ? poolRaw : "all";
      state.project = qs.get("project") || "all";
      state.device = qs.get("device") || "all";
      state.q = qs.get("q") || "";
      const sortRaw = qs.get("sort");
      state.sort = VALID_SORTS.has(sortRaw) ? sortRaw : "cost";
      state.dir = qs.get("dir") === "asc" ? "asc" : "desc";
      initializedUrl = true;
    }

    function syncUrl() {
      if (!isActiveView() || !win.history?.replaceState) return;
      const qs = new win.URLSearchParams(win.location?.search || "");
      qs.set("view", "usage");
      for (const k of ["tab", "since", "bucket", "until", "group", "pool", "project", "device", "q", "sort", "dir"]) {
        qs.delete(k);
      }
      if (state.tab !== "overview") qs.set("tab", state.tab);
      if (state.since !== "24h") qs.set("since", state.since);
      if (state.bucket) qs.set("bucket", state.bucket);
      if (state.until) qs.set("until", state.until);
      if (state.group !== "grouped") qs.set("group", state.group);
      if (state.pool !== "all") qs.set("pool", state.pool);
      if (state.project && state.project !== "all") qs.set("project", state.project);
      if (state.device && state.device !== "all") qs.set("device", state.device);
      if (state.q.trim()) qs.set("q", state.q.trim());
      if (state.sort !== "cost") qs.set("sort", state.sort);
      if (state.dir !== "desc") qs.set("dir", state.dir);
      const qStr = qs.toString();
      const pathname = win.location?.pathname || "/";
      win.history.replaceState(null, "", qStr ? `${pathname}?${qStr}` : pathname);
    }

    function clearUsageUrl() {
      if (!win.history?.replaceState) return;
      const qs = new win.URLSearchParams(win.location?.search || "");
      if (!qs.has("view") && !qs.has("tab") && !qs.has("since")) return;
      for (const k of ["view", "tab", "since", "bucket", "until", "group", "pool", "project", "device", "q", "sort", "dir"]) {
        qs.delete(k);
      }
      const qStr = qs.toString();
      const pathname = win.location?.pathname || "/";
      win.history.replaceState(null, "", qStr ? `${pathname}?${qStr}` : pathname);
    }

    function buildUsageQueryParams(extra = {}) {
      const qs = new win.URLSearchParams({
        since: extra.since ?? state.since,
        group: extra.group ?? state.group,
        pool: extra.pool ?? state.pool,
        sort: state.sort,
        dir: state.dir,
      });
      if (state.until) qs.set("until", state.until);
      if (state.project && state.project !== "all") qs.set("project", state.project);
      const dev = extra.device ?? state.device;
      if (dev && dev !== "all") qs.set("device", dev);
      if (state.q.trim()) qs.set("q", state.q.trim());
      return qs;
    }

    function quotaTone(ratio) {
      if (ratio >= 0.9) return "red";
      if (ratio >= 0.7) return "amber";
      return "green";
    }

    function findLiveBucket(id) {
      return liveQuota?.buckets?.find((b) => b.id === id);
    }

    function getActiveLiveBucketId() {
      return resolveActiveLiveBucketId(liveQuota?.buckets, state.since, state.bucket);
    }

    function formatWindowLabel(since = state.since) {
      if (since === state.since) {
        const activeBucketId = getActiveLiveBucketId();
        const bucketLabels = {
          "gemini-5h": "Gemini 5h",
          "gemini-weekly": "Gemini Wk",
          "3p-5h": "Claude 5h",
          "3p-weekly": "Claude Wk",
        };
        if (activeBucketId && bucketLabels[activeBucketId]) {
          return bucketLabels[activeBucketId];
        }
      }
      return isRelativeWindow(since) ? since : fmtLocalTime(since);
    }

    function reconcileActiveLiveBucket() {
      if (!state.bucket || !liveQuota) return false;
      const b = findLiveBucket(state.bucket);
      if (!b) return false;
      const targetSince = bucketQuerySince(b);
      if (b.window_active && targetSince !== state.since) {
        state.since = targetSince;
        syncUrl();
        return true;
      }
      if (!b.window_active) {
        state.since = "24h";
        state.bucket = "";
        syncUrl();
        return true;
      }
      return false;
    }

    function syncProjectSelectOptions() {
      if (!projectSelect) return;
      const projects = usage?.projects ?? [];
      const current = state.project || "all";
      const opts = [];

      const allOpt = doc.createElement("option");
      allOpt.value = "all";
      allOpt.textContent = "Project: All";
      opts.push(allOpt);

      let matchedCurrent = current === "all";
      for (const p of projects) {
        const value = p.name || p.id;
        if (!value) continue;
        const opt = doc.createElement("option");
        opt.value = value;
        opt.textContent = p.collapsed ? `${p.name} (collapsed)` : p.name;
        if (
          value.toLowerCase() === current.toLowerCase() ||
          (p.id && p.id.toLowerCase() === current.toLowerCase())
        ) {
          opt.selected = true;
          matchedCurrent = true;
        }
        opts.push(opt);
      }

      const noneOpt = doc.createElement("option");
      noneOpt.value = "__none__";
      noneOpt.textContent = "Unassigned / none";
      if (current === "__none__") {
        noneOpt.selected = true;
        matchedCurrent = true;
      }
      opts.push(noneOpt);

      if (!matchedCurrent && current) {
        const customOpt = doc.createElement("option");
        customOpt.value = current;
        customOpt.textContent = `Project: ${current}`;
        customOpt.selected = true;
        opts.push(customOpt);
      }

      projectSelect.replaceChildren(...opts);
      if (current === "all") projectSelect.value = "all";
    }

    function renderDeviceFilterBar() {
      if (!deviceFilterEl) return;
      const nodesList = Array.isArray(usage?.nodes) ? usage.nodes : [];
      if (nodesList.length <= 1) {
        deviceFilterEl.hidden = true;
        deviceFilterEl.replaceChildren();
        return;
      }
      deviceFilterEl.hidden = false;
      const buttons = [];

      const allBtn = el(doc, "button", "usage-seg-btn usage-device-btn", "All");
      allBtn.type = "button";
      allBtn.dataset.usageDevice = "all";
      allBtn.setAttribute("aria-pressed", String(state.device === "all"));
      allBtn.addEventListener("click", () => {
        if (state.device === "all") return;
        state.device = "all";
        renderDeviceFilterBar();
        syncUrl();
        void loadUsageOnly();
      });
      buttons.push(allBtn);

      for (const n of nodesList) {
        if (!n?.node_id) continue;
        const btn = el(doc, "button", "usage-seg-btn usage-device-btn");
        btn.type = "button";
        btn.dataset.usageDevice = n.node_id;
        btn.setAttribute("aria-pressed", String(state.device === n.node_id));
        const dot = el(doc, "span", `usage-sync-dot ${n.online ? "is-online" : "is-offline"}`);
        dot.setAttribute("aria-hidden", "true");
        btn.append(dot, doc.createTextNode(n.label || n.node_id));
        btn.addEventListener("click", () => {
          if (state.device === n.node_id) return;
          state.device = n.node_id;
          renderDeviceFilterBar();
          syncUrl();
          void loadUsageOnly();
        });
        buttons.push(btn);
      }
      deviceFilterEl.replaceChildren(...buttons);
    }

    function syncControlsFromState() {
      for (const btn of tabBtns) {
        const isSelected = btn.dataset?.usageTab === state.tab;
        btn.setAttribute("aria-selected", String(isSelected));
        btn.tabIndex = isSelected ? 0 : -1;
        if (isSelected && tabContentEl && btn.id) {
          tabContentEl.setAttribute("aria-labelledby", btn.id);
        }
      }
      for (const btn of presetBtns) {
        btn.setAttribute("aria-pressed", String(btn.dataset?.usageSince === state.since));
      }
      const activeBucketId = getActiveLiveBucketId();
      for (const btn of liveBucketBtns) {
        const bid = btn.dataset?.liveBucket || "";
        const bucket = findLiveBucket(bid);
        const isActive = Boolean(bucket?.window_active);
        btn.disabled = !isActive;
        btn.setAttribute("aria-pressed", String(Boolean(isActive && activeBucketId === bucket?.id)));
        if (bucket) {
          const poolLabel = bucket.pool === "claude" ? "Claude / 3P" : "Gemini";
          btn.title = bucket.window_active
            ? `${poolLabel} ${bucket.name}: ${fmtLocalTime(bucket.window_start)} -> resets ${fmtLocalTime(bucket.reset_time)}`
            : `${poolLabel} ${bucket.name}: not started yet (starts on your next ${poolLabel} turn)`;
        }
      }
      for (const btn of groupBtns) {
        btn.setAttribute("aria-pressed", String(btn.dataset?.usageGroup === state.group));
      }
      if (customSinceInput) {
        customSinceInput.value = isRelativeWindow(state.since) ? "" : state.since;
      }
      if (searchInput) searchInput.value = state.q;
      if (poolSelect) poolSelect.value = state.pool;
      syncProjectSelectOptions();
      renderDeviceFilterBar();
    }

    function showError(msg) {
      if (!errorBannerEl) return;
      if (!msg) {
        errorBannerEl.hidden = true;
        errorBannerEl.textContent = "";
      } else {
        errorBannerEl.hidden = false;
        errorBannerEl.textContent = `Error: ${msg}`;
      }
    }

    function renderScanStatus() {
      if (!scanStatusEl) return;
      const scan = usage?.scan || overview?.scan;
      if (!scan) return;
      const sourceLabel = liveQuota?.source === "statusline" ? "statusLine" : "agy /quota";
      const syncMeta = liveQuota?.fetched_at
        ? ` · ${sourceLabel} ${fmtRelativeAgo(liveQuota.fetched_at)}`
        : liveQuota?.refreshing
          ? " · syncing agy /quota..."
          : "";
      const statusText = `${scan.transcript_count} transcripts scanned in ${scan.scan_ms}ms · ${fmtLocalTime(scan.scanned_at)}${syncMeta}`;
      scanStatusEl.textContent = statusText;
      scanStatusEl.title = statusText;
    }

    function renderChrome() {
      renderScanStatus();
      if (usage && cutoffLabelEl) {
        const u = usage.window;
        const untilTxt = u.until ? fmtLocalTime(u.upper) : "now";
        cutoffLabelEl.textContent = `Counting steps from ${fmtLocalTime(u.cutoff)} to ${untilTxt}`;
        if (!isRelativeWindow(state.since) && datetimePicker) {
          datetimePicker.value = toDatetimeLocalValue(u.cutoff);
        }
      }
    }

    function renderActiveTab() {
      if (!usage || !tabContentEl) return;
      if (state.tab === "overview") {
        renderOverviewTab(usage);
      } else if (state.tab === "models") {
        renderModelsTab(usage);
      } else {
        renderExportTab(usage);
      }
    }

    function renderOverviewTab(data) {
      const nodes = [];

      // 1. Rolling window strip
      if (overview?.windows) {
        const strip = el(doc, "section", "usage-window-strip");
        strip.setAttribute("aria-label", "Rolling window comparison");

        for (const w of PRESETS) {
          const item = overview.windows[w];
          if (!item) continue;
          const active = state.since === w;
          const stats =
            active &&
            !state.until &&
            state.pool === "all" &&
            state.project === "all" &&
            state.device === "all" &&
            !state.q.trim()
              ? data.summary
              : item;
          const btn = el(doc, "button", `usage-window-card${active ? " is-active" : ""}`);
          btn.type = "button";
          btn.setAttribute("aria-pressed", String(active));
          btn.addEventListener("click", () => setSince(w));

          const top = el(doc, "div", "usage-window-card-top");
          top.append(
            el(doc, "span", `usage-window-key mono${active ? " is-active" : ""}`, w),
            el(doc, "span", "usage-muted-sm mono", `${stats.chats_total} chats`),
          );
          const mid = el(doc, "div", "usage-window-cost mono tabular", fmtUsd(stats.total_cost_usd));
          const midExcl = el(
            doc,
            "div",
            "usage-muted-xs mono tabular",
            `cache excl. ${fmtUsd(stats.total_cost_excl_cache_usd)}`,
          );
          midExcl.title = "Uncached input + output only (excludes discounted cache reads)";
          const sub = el(
            doc,
            "div",
            "usage-muted-sm mono tabular",
            `${fmtCompactTokens(stats.total_tokens)} tok · ${stats.calls} calls`,
          );
          btn.append(top, mid, midExcl, sub);
          strip.appendChild(btn);
        }
        nodes.push(strip);
      }

      // 2. Selected Window Summary Bar
      const { summary, quota } = data;
      const g5Live = findLiveBucket("gemini-5h");
      const gwkLive = findLiveBucket("gemini-weekly");
      const c5Live = findLiveBucket("3p-5h");
      const cwkLive = findLiveBucket("3p-weekly");
      const activeBucketId = getActiveLiveBucketId();
      const winTag = formatWindowLabel();

      const summaryBar = el(doc, "section", "usage-summary-grid");
      summaryBar.setAttribute("aria-label", "Selected window summary metrics");

      // Cell 1: Combined Burn
      const cCombined = el(doc, "div", "usage-summary-cell");
      const combinedExcl = el(
        doc,
        "div",
        "usage-muted-sm mono tabular",
        `cache excl. ${fmtUsd(summary.total_cost_excl_cache_usd)}`,
      );
      combinedExcl.title =
        "Uncached input + output only. The main total above already applies 95% cache-read discounts on Gemini 4 & Claude 5.5 (90% on Gemini 3.8 Flash).";
      cCombined.append(
        el(doc, "div", "usage-cell-label", `Combined Burn (${winTag})`),
        el(doc, "div", "usage-cell-value mono tabular", fmtUsd(summary.total_cost_usd)),
        combinedExcl,
        el(
          doc,
          "div",
          "usage-muted-sm mono tabular",
          `Gemini ${fmtUsd(summary.gemini_cost_usd)} · Claude ${fmtUsd(summary.claude_cost_usd)}`,
        ),
      );
      if (Number(summary.monitor_calls || 0) > 0) {
        const gemShare =
          summary.gemini_cost_usd > 0
            ? `${((Number(summary.monitor_cost_usd || 0) / summary.gemini_cost_usd) * 100).toFixed(1)}% of Gemini`
            : "est.";
        const monLine = el(
          doc,
          "div",
          "usage-tag-line mono is-red",
          `Safety Monitors ~${fmtUsd(summary.monitor_cost_usd || 0)} (${gemShare})`,
        );
        monLine.title =
          "Estimated background safety monitor burn (sir_flash_lite + gemini-4-hydrogen-sonar) parsed from CLI/ACP logs and included in Gemini totals.";
        cCombined.appendChild(monLine);
      }
      if (liveQuota?.last_error) {
        cCombined.append(
          el(doc, "div", "usage-warn-sm mono", `agy stale: ${liveQuota.last_error}`),
        );
      }

      // Cell 2: Tokens & Cache Ratio
      const cTokens = el(doc, "div", "usage-summary-cell");
      const tokMain = el(doc, "div", "usage-cell-value mono tabular", fmtCompactTokens(summary.total_tokens));
      tokMain.title = `${fmtInt(summary.total_tokens)} exact tokens`;
      const tokSub = el(
        doc,
        "div",
        "usage-muted-sm mono tabular",
        `in ${fmtCompactTokens(summary.input_tokens)} · cache ${fmtCompactTokens(summary.cache_read_tokens)} (${fmtPct(summary.cache_hit_ratio)}) · out ${fmtCompactTokens(summary.output_tokens)}`,
      );
      cTokens.append(el(doc, "div", "usage-cell-label", "Tokens (Window)"), tokMain, tokSub);
      if (summary.unpriced_tokens > 0) {
        cTokens.append(
          el(doc, "div", "usage-warn-sm mono", `${fmtCompactTokens(summary.unpriced_tokens)} unpriced excluded`),
        );
      }

      // Cell 3: Chats & Calls
      const cChats = el(doc, "div", "usage-summary-cell");
      cChats.append(
        el(doc, "div", "usage-cell-label", "Chats & LLM Calls"),
        el(
          doc,
          "div",
          "usage-cell-value mono tabular",
          `${fmtInt(summary.chats_total)} chats · ${fmtInt(summary.calls)} calls`,
        ),
        el(
          doc,
          "div",
          "usage-muted-sm mono",
          `${summary.chats_partial} partial (started before cutoff) · ${summary.chats_new} new`,
        ),
      );

      for (const sw of [
        {
          count: summary.switch_count,
          tokens: summary.switch_re_uncached_tokens,
          penalty: summary.switch_penalty_usd,
          label: "model switches",
          tone: "is-amber",
          title:
            "Manual mid-chat model switches: extra API spend from re-reading prior context uncached (input rate minus cache-read rate).",
        },
        {
          count: summary.auto_switch_count,
          tokens: summary.auto_switch_re_uncached_tokens,
          penalty: summary.auto_switch_penalty_usd,
          label: "auto-switches",
          tone: "is-purple",
          title:
            "Automated orchestrator planner <-> executor routing transitions (excluded from manual SWITCH totals): extra API spend from uncached context re-reads.",
        },
      ]) {
        if (sw.count <= 0) continue;
        const swInfo = el(
          doc,
          "div",
          `usage-tag-line mono ${sw.tone}`,
          `${fmtInt(sw.count)} ${sw.label} · ${fmtCompactTokens(sw.tokens)} cold (+${fmtUsd(sw.penalty)})`,
        );
        swInfo.title = sw.title;
        cChats.appendChild(swInfo);
      }

      if (summary.rewind_count > 0) {
        const rwText =
          summary.rewind_re_uncached_tokens > 0
            ? `${fmtInt(summary.rewind_count)} rewinds · ${fmtCompactTokens(summary.rewind_re_uncached_tokens)} cold (+${fmtUsd(summary.rewind_penalty_usd)})`
            : `${fmtInt(summary.rewind_count)} rewinds`;
        const rwInfo = el(doc, "div", "usage-tag-line mono is-blue", rwText);
        rwInfo.title =
          "Chat /rewind boundaries: extra API spend from cold-cache context re-reads when resuming from an earlier step.";
        cChats.appendChild(rwInfo);
      }

      if (Number(summary.monitor_calls || 0) > 0) {
        const monCallsTxt = `${fmtInt(summary.monitor_calls)} safety monitors (${fmtInt(summary.monitor_s2_calls || 0)} S2 · ${fmtInt(summary.monitor_s3_calls || 0)} S3 · ~${fmtCompactTokens(summary.monitor_tokens || 0)} tok · ~${fmtUsd(summary.monitor_cost_usd || 0)})`;
        const monInfo = el(doc, "div", "usage-tag-line mono is-red", monCallsTxt);
        monInfo.title =
          "Hidden background safety monitor LLM calls (Stage 2 sir_flash_lite + Stage 3 severe_internal_risks_agy / gemini-4-hydrogen-sonar) parsed from CLI/ACP logs.";
        cChats.appendChild(monInfo);
      }

      summaryBar.append(cCombined, cTokens, cChats);
      nodes.push(summaryBar);

      // 3. Per-Pool Quota & Burn Grid
      const quotaGrid = el(doc, "section", "usage-quota-grid");
      quotaGrid.setAttribute("aria-label", "Per-pool quota and burn");

      const makeQuotaBarRow = (
        label,
        poolLabel,
        bucket,
        fallbackBurned,
        fallbackBurnedExcl,
        fallbackCap,
        includeCache,
      ) => {
        const isIdle = Boolean(bucket && !bucket.window_active);
        const isLiveActive = Boolean(bucket && bucket.window_active);
        const burned = bucket
          ? includeCache
            ? bucket.burned_usd
            : bucket.burned_excl_cache_usd
          : includeCache
            ? fallbackBurned
            : fallbackBurnedExcl;
        const impliedCap = bucket
          ? includeCache
            ? bucket.implied_cap_usd
            : bucket.implied_cap_excl_cache_usd
          : null;
        const hasFallbackCap = fallbackCap !== null && fallbackCap !== undefined && fallbackCap > 0;
        const ratio = isIdle
          ? 0
          : bucket
            ? bucket.used_fraction
            : hasFallbackCap
              ? burned / fallbackCap
              : 0;
        const pctUsed = ratio * 100;
        const pctLeft = Math.max(0, 100 - pctUsed);
        const secLeft = isLiveActive
          ? Math.max(0, Math.floor((Date.parse(bucket.reset_time) - Date.now()) / 1000))
          : null;
        const isSelected = Boolean(isLiveActive && activeBucketId === bucket.id);

        let capTxt;
        if (impliedCap) {
          capTxt = `est. cap ~${fmtUsd(impliedCap)}`;
        } else if (bucket?.calibrating) {
          capTxt = "est. cap calibrating (<2% used)";
        } else if (hasFallbackCap) {
          capTxt = `fallback cap ${fmtUsd(fallbackCap)}`;
        } else {
          capTxt = "cap unset";
        }

        const row = el(
          doc,
          "button",
          `usage-quota-row${isSelected ? " is-selected" : ""}${isLiveActive ? " is-clickable" : ""}`,
        );
        row.type = "button";
        row.disabled = !isLiveActive;
        if (isLiveActive) {
          row.setAttribute("aria-pressed", String(isSelected));
        }
        if (isLiveActive && bucket) {
          const modeDesc = includeCache
            ? "Spend & implied cap include discounted cache reads (input + cache reads + output)"
            : "Spend & implied cap exclude cache reads (uncached input + output only)";
          const altNote = includeCache
            ? bucket.implied_cap_excl_cache_usd
              ? ` Cache excl.: ${fmtUsd(bucket.burned_excl_cache_usd)} burned · est. cap ~${fmtUsd(bucket.implied_cap_excl_cache_usd)}.`
              : ` Cache excl.: ${fmtUsd(bucket.burned_excl_cache_usd)} burned.`
            : bucket.implied_cap_usd
              ? ` Cache incl.: ${fmtUsd(bucket.burned_usd)} burned · est. cap ~${fmtUsd(bucket.implied_cap_usd)}.`
              : ` Cache incl.: ${fmtUsd(bucket.burned_usd)} burned.`;
          const stdNote =
            includeCache &&
            bucket.implied_cap_standard_usd != null &&
            bucket.implied_cap_usd != null &&
            Math.abs(bucket.implied_cap_standard_usd - bucket.implied_cap_usd) >= 0.5
              ? ` Standard (non-promo) est. cap: ~${fmtUsd(bucket.implied_cap_standard_usd)}.`
              : "";
          const monNote =
            Number(bucket.monitor_calls || 0) > 0
              ? ` Includes ~${fmtUsd(bucket.monitor_burned_usd || 0)} from ${fmtInt(bucket.monitor_calls)} safety monitor call(s) (${fmtInt(bucket.monitor_s3_calls || 0)} Stage 3).`
              : "";
          row.title = `Click to filter ${label} steps since ${fmtLocalTime(bucket.window_start)}. ${modeDesc} and vary with model mix & promos.${altNote}${stdNote}${monNote}`;
          row.addEventListener("click", () => setLiveBucket(bucket));
        } else if (isIdle) {
          row.title = `${poolLabel} ${label} window has not started yet (starts on your next ${poolLabel} turn).`;
        }

        const rowMeta = el(doc, "div", "usage-quota-row-meta mono tabular");
        const leftTxt = isIdle
          ? `${label} · 100.0% left`
          : secLeft !== null
            ? `${label} · ${pctLeft.toFixed(1)}% left · resets ${fmtDurationSeconds(secLeft)}`
            : `${label} · fallback estimate`;
        const monInline =
          !isIdle && Number(bucket?.monitor_burned_usd || 0) > 0
            ? ` (incl. ~${fmtUsd(bucket.monitor_burned_usd)} mon)`
            : "";
        const rightTxt = isIdle
          ? "not started"
          : bucket || hasFallbackCap
            ? `${pctUsed.toFixed(1)}% used · ${fmtUsd(burned)}${monInline} · ${capTxt}`
            : `${fmtUsd(burned)}${monInline} · ${capTxt}`;

        rowMeta.append(
          el(doc, "span", "usage-quota-left", leftTxt),
          el(doc, "span", "usage-quota-right", rightTxt),
        );

        const track = el(doc, "div", "usage-progress-track");
        track.setAttribute("aria-hidden", "true");
        const fill = el(doc, "div", `usage-progress-fill is-${quotaTone(ratio)}`);
        fill.style.width = `${Math.min(100, pctUsed).toFixed(1)}%`;
        track.appendChild(fill);

        row.append(rowMeta, track);
        return row;
      };

      const makePoolQuotaCard = (spec) => {
        const includeCache = poolIncludeCache[spec.poolKey];
        const card = el(doc, "div", "usage-pool-card");

        const topHead = el(doc, "div", "usage-pool-head");
        const headLeftWrap = el(doc, "div", "usage-pool-head-left");
        const headLeft = el(doc, "div", "usage-pool-title-row");
        headLeft.append(
          el(doc, "span", "usage-cell-label", `${spec.title} (${winTag})`),
          el(doc, "span", "usage-cell-value mono tabular", fmtUsd(spec.apiCost)),
        );
        const poolExcl = el(
          doc,
          "div",
          `usage-muted-sm mono tabular${includeCache ? "" : " is-amber-txt"}`,
          `cache excl. ${fmtUsd(spec.apiCostExclCache)}`,
        );
        poolExcl.title = `Uncached input + output only in ${spec.poolLabel} pool (${winTag})`;
        headLeftWrap.append(headLeft, poolExcl);

        const headRight = el(doc, "div", "usage-pool-head-right mono");
        const cacheLabel = el(doc, "label", "usage-cache-toggle");
        cacheLabel.title = `Toggle whether ${spec.poolLabel} 5h/Weekly quota burn and est. $ cap include cache reads (y) or assume no cache (n).`;
        const cacheInput = doc.createElement("input");
        cacheInput.type = "checkbox";
        cacheInput.setAttribute("role", "switch");
        cacheInput.className = "ui-switch usage-switch-sm";
        cacheInput.dataset.poolCacheToggle = spec.poolKey;
        cacheInput.checked = includeCache;
        cacheInput.setAttribute("aria-checked", String(includeCache));
        cacheInput.setAttribute("aria-label", `${spec.poolLabel} quota cap includes cache`);
        cacheInput.addEventListener("change", () => {
          poolIncludeCache[spec.poolKey] = cacheInput.checked;
          savePoolCachePref(storage, poolIncludeCache);
          renderActiveTab();
          const nextEl = Array.from(tabContentEl.querySelectorAll("input")).find(
            (n) => n.dataset?.poolCacheToggle === spec.poolKey,
          );
          nextEl?.focus?.();
        });
        const cacheState = el(
          doc,
          "span",
          `usage-cache-state${includeCache ? "" : " is-amber-txt"}`,
          includeCache ? "y" : "n",
        );
        cacheLabel.append(doc.createTextNode("Cache:"), cacheInput, cacheState);

        const tokNote = el(
          doc,
          "div",
          "usage-muted-sm mono tabular",
          `${fmtCompactTokens(spec.poolTokens)} tok`,
        );
        tokNote.title = `${fmtInt(spec.poolTokens)} exact tokens in ${spec.poolLabel} pool (${winTag})`;
        headRight.append(cacheLabel, tokNote);
        topHead.append(headLeftWrap, headRight);
        card.appendChild(topHead);

        const barsWrap = el(doc, "div", "usage-quota-bars");
        barsWrap.append(
          makeQuotaBarRow("5h", spec.poolLabel, spec.bucket5h, spec.ov5h, spec.ov5hExcl, spec.cap5h, includeCache),
          makeQuotaBarRow("Weekly", spec.poolLabel, spec.bucketWk, spec.ovWk, spec.ovWkExcl, spec.capWk, includeCache),
        );
        card.appendChild(barsWrap);

        const isViewingPoolBucket = Boolean(
          activeBucketId && (activeBucketId === spec.bucket5h?.id || activeBucketId === spec.bucketWk?.id),
        );
        const cutoffMs = Date.parse(data.window.cutoff);
        const wkStartMs = spec.bucketWk?.window_active ? Date.parse(bucketQuerySince(spec.bucketWk)) : NaN;
        if (
          !isViewingPoolBucket &&
          spec.bucketWk?.window_active &&
          !Number.isNaN(cutoffMs) &&
          !Number.isNaN(wkStartMs) &&
          cutoffMs < wkStartMs
        ) {
          card.appendChild(
            el(
              doc,
              "div",
              "usage-muted-sm mono",
              `Includes pre-reset spend (weekly reset ${fmtLocalTime(spec.bucketWk.window_start)})`,
            ),
          );
        }

        return card;
      };

      const ov5hGemini = overview?.windows?.["5h"]?.gemini_cost_usd ?? summary.gemini_cost_usd;
      const ovWkGemini = overview?.windows?.["7d"]?.gemini_cost_usd ?? summary.gemini_cost_usd;
      const ov5hClaude = overview?.windows?.["5h"]?.claude_cost_usd ?? summary.claude_cost_usd;
      const ovWkClaude = overview?.windows?.["7d"]?.claude_cost_usd ?? summary.claude_cost_usd;
      const ov5hGeminiExcl = overview?.windows?.["5h"]?.gemini_cost_excl_cache_usd ?? summary.gemini_cost_excl_cache_usd;
      const ovWkGeminiExcl = overview?.windows?.["7d"]?.gemini_cost_excl_cache_usd ?? summary.gemini_cost_excl_cache_usd;
      const ov5hClaudeExcl = overview?.windows?.["5h"]?.claude_cost_excl_cache_usd ?? summary.claude_cost_excl_cache_usd;
      const ovWkClaudeExcl = overview?.windows?.["7d"]?.claude_cost_excl_cache_usd ?? summary.claude_cost_excl_cache_usd;

      quotaGrid.append(
        makePoolQuotaCard({
          poolKey: "gemini",
          title: "Gemini Quota & Burn",
          poolLabel: "Gemini",
          apiCost: summary.gemini_cost_usd,
          apiCostExclCache: summary.gemini_cost_excl_cache_usd,
          poolTokens: summary.gemini_tokens,
          bucket5h: g5Live,
          bucketWk: gwkLive,
          ov5h: ov5hGemini,
          ovWk: ovWkGemini,
          ov5hExcl: ov5hGeminiExcl,
          ovWkExcl: ovWkGeminiExcl,
          cap5h: quota?.gemini_5h_cap_usd ?? null,
          capWk: quota?.gemini_weekly_cap_usd ?? null,
        }),
        makePoolQuotaCard({
          poolKey: "claude",
          title: "Claude / 3P Quota & Burn",
          poolLabel: "Claude",
          apiCost: summary.claude_cost_usd,
          apiCostExclCache: summary.claude_cost_excl_cache_usd,
          poolTokens: summary.claude_tokens,
          bucket5h: c5Live,
          bucketWk: cwkLive,
          ov5h: ov5hClaude,
          ovWk: ovWkClaude,
          ov5hExcl: ov5hClaudeExcl,
          ovWkExcl: ovWkClaudeExcl,
          cap5h: null,
          capWk: quota?.claude_weekly_cap_usd ?? null,
        }),
      );
      nodes.push(quotaGrid);

      // 3a. Safety Monitors Burn Category Card
      const monCallsTotal = Number(summary.monitor_calls || 0);
      if (monCallsTotal > 0 || state.pool === "monitors") {
        const monCard = el(doc, "section", "usage-card usage-monitor-card");
        monCard.setAttribute("aria-label", "Safety monitors burn category");

        const monHead = el(doc, "div", "usage-pool-head");
        const monHeadLeft = el(doc, "div", "usage-pool-head-left");
        const monTitleRow = el(doc, "div", "usage-pool-title-row");
        monTitleRow.append(
          el(doc, "span", "usage-cell-label", `Safety Monitors Burn (${winTag})`),
          el(doc, "span", "usage-cell-value mono tabular is-red-txt", `~${fmtUsd(summary.monitor_cost_usd || 0)}`),
        );
        const callShare =
          summary.calls > 0 ? `${((monCallsTotal / summary.calls) * 100).toFixed(1)}% of all LLM calls` : "0% of calls";
        monHeadLeft.append(
          monTitleRow,
          el(
            doc,
            "div",
            "usage-muted-sm mono tabular",
            `${fmtInt(monCallsTotal)} hidden calls (${callShare}) · ~${fmtCompactTokens(summary.monitor_tokens || 0)} est. tok · ${fmtCompactTokens(summary.monitor_chars || 0)} chars`,
          ),
        );

        const monHeadRight = el(doc, "div", "usage-pool-head-right");
        const filterMonBtn = el(
          doc,
          "button",
          `secondary-btn usage-monitor-filter-btn${state.pool === "monitors" ? " is-active" : ""}`,
          state.pool === "monitors" ? "Show all pools" : "Filter to monitors",
        );
        filterMonBtn.type = "button";
        filterMonBtn.setAttribute("aria-pressed", String(state.pool === "monitors"));
        filterMonBtn.addEventListener("click", () => {
          state.pool = state.pool === "monitors" ? "all" : "monitors";
          syncControlsFromState();
          syncUrl();
          void loadUsageOnly();
        });
        monHeadRight.appendChild(filterMonBtn);
        monHead.append(monHeadLeft, monHeadRight);
        monCard.appendChild(monHead);

        const monGrid = el(doc, "div", "usage-monitor-grid mono tabular");
        const makeStageRow = (stageLabel, modelName, detailLeft, detailRight, tip) => {
          const r = el(doc, "div", "usage-monitor-stage-row");
          if (tip) r.title = tip;
          const left = el(doc, "div", "usage-monitor-stage-left");
          left.append(
            badge(doc, stageLabel, "red"),
            el(doc, "span", "is-strong", modelName),
            el(doc, "span", "usage-muted-xs", detailLeft),
          );
          r.append(left, el(doc, "span", "usage-quota-right", detailRight));
          return r;
        };

        const s2Calls = Number(summary.monitor_s2_calls || 0);
        const s3Calls = Number(summary.monitor_s3_calls || 0);
        const s3Trig = Number(summary.monitor_s3_triggered || 0);
        monGrid.append(
          makeStageRow(
            "Stage 2",
            "sir_flash_lite",
            "MODEL_TIER_FLASH_LITE",
            `${fmtInt(s2Calls)} calls · ~${fmtUsd(summary.monitor_s2_cost_usd || 0)}`,
            "Pre-check safety monitor triggered by Stage 1 agy_tool_safety flags (est. $0.10/M input, $0.40/M output)",
          ),
          makeStageRow(
            "Stage 3",
            "severe_internal_risks_agy",
            `gemini-4-hydrogen-sonar · ${fmtInt(s3Trig)}/${fmtInt(s3Calls)} triggered`,
            `${fmtInt(s3Calls)} calls · ~${fmtUsd(summary.monitor_s3_cost_usd || 0)}`,
            "Full-trajectory safety review monitor billed against Gemini quota (Gemini 4 Hydrogen rate $1.50/M input, $7.50/M output)",
          ),
        );
        monCard.appendChild(monGrid);
        nodes.push(monCard);
      }

      // 3b. Multi-device Sync & Spend Strip
      const nodesMeta = Array.isArray(data.nodes) ? data.nodes : [];
      if (nodesMeta.length > 1) {
        const syncStrip = el(doc, "section", "usage-sync-strip");
        syncStrip.setAttribute("aria-label", "Device usage sync status");
        const syncItems = el(doc, "div", "usage-sync-items");
        for (const n of nodesMeta) {
          const item = el(doc, "span", "usage-sync-item mono");
          const dot = el(doc, "span", `usage-sync-dot ${n.online ? "is-online" : "is-offline"}`);
          dot.setAttribute("aria-hidden", "true");
          const syncSuffix =
            n.node_id === "local" || n.online
              ? "live"
              : n.synced_at
                ? `synced ${fmtRelativeAgo(n.synced_at)}`
                : "not synced";
          item.append(
            dot,
            doc.createTextNode(`${n.label || n.node_id} ${fmtUsd(n.cost_usd || 0)} (${syncSuffix})`),
          );
          if (Number(n.monitor_calls || 0) > 0) {
            item.title = `${n.label || n.node_id}: ${fmtUsd(n.cost_usd || 0)} total, incl. ~${fmtUsd(n.monitor_cost_usd || 0)} across ${fmtInt(n.monitor_calls)} safety monitor call(s)`;
          }
          syncItems.appendChild(item);
        }
        syncStrip.appendChild(syncItems);
        if (liveQuota?.calibration_partial) {
          const staleNames = Array.isArray(liveQuota.stale_nodes)
            ? liveQuota.stale_nodes.map((sn) => sn.label || sn.node_id).filter(Boolean).join(", ")
            : "";
          const warn = el(
            doc,
            "span",
            "usage-sync-warn mono",
            staleNames
              ? `Partial calibration (stale: ${staleNames})`
              : "Partial calibration (offline/stale spoke)",
          );
          warn.title =
            "One or more paired devices are offline or haven't synced recently; implied $ cap may exclude unsynced turns.";
          syncStrip.appendChild(warn);
        }
        nodes.push(syncStrip);
      }

      // 4. Burn Histogram
      nodes.push(renderBurnHistogram(data.buckets, winTag, doc));

      // 5. Per-Chat Usage Table
      nodes.push(renderChatTable(data));

      tabContentEl.replaceChildren(...nodes);
    }

    function renderChatTable(data) {
      const section = el(doc, "section", "usage-card usage-table-section");
      const bar = el(doc, "div", "usage-section-head");
      const h2 = el(doc, "h2", "usage-card-title", `Per-Chat Usage (${data.chats.length})`);
      h2.id = "usage-chats-heading";
      const barRight = el(doc, "div", "usage-section-head-right");
      const hint = el(
        doc,
        "span",
        "usage-muted-sm",
        state.group === "grouped"
          ? "Subagents rolled into parent · click title for step timeline"
          : "Flat view · click title for step timeline",
      );
      barRight.appendChild(hint);
      bar.append(h2, barRight);
      section.appendChild(bar);

      if (!data.chats.length) {
        section.appendChild(
          el(doc, "div", "usage-empty-note", "No token-bearing steps match this time window and filter."),
        );
        return section;
      }

      const wrap = el(doc, "div", "usage-table-wrap");
      wrap.setAttribute("role", "region");
      wrap.setAttribute("aria-labelledby", "usage-chats-heading");
      wrap.tabIndex = 0;

      const table = el(doc, "table", "usage-table");
      table.appendChild(el(doc, "caption", "sr-only", "Per-chat token usage and estimated cost since cutoff"));

      const cols = [
        { key: "title", label: "Chat", align: "left" },
        { key: "calls", label: "Calls (Win / All)", align: "right" },
        { key: "input", label: "Input", align: "right" },
        { key: "cache", label: "Cache Read", align: "right" },
        { key: "output", label: "Output", align: "right" },
        { key: "tokens", label: "Total Tokens", align: "right" },
        { key: "cost", label: "Est. $", align: "right" },
        { key: "recent", label: "Last Active", align: "right" },
      ];

      const thead = el(doc, "thead");
      const trHead = el(doc, "tr");
      for (const col of cols) {
        const th = el(doc, "th", col.align === "right" ? "is-num is-sortable" : "is-sortable");
        th.scope = "col";
        const isSorted = state.sort === col.key;
        if (isSorted) {
          th.setAttribute("aria-sort", state.dir === "asc" ? "ascending" : "descending");
        }
        const sortBtn = el(doc, "button", `usage-sort-btn${isSorted ? " is-sorted" : ""}`);
        sortBtn.type = "button";
        sortBtn.appendChild(doc.createTextNode(col.label));
        if (isSorted) {
          sortBtn.appendChild(createIcon(doc, state.dir === "asc" ? "chevronUp" : "chevronDown", 12));
        }
        sortBtn.addEventListener("click", () => {
          if (state.sort === col.key) {
            state.dir = state.dir === "desc" ? "asc" : "desc";
          } else {
            state.sort = col.key;
            state.dir = col.key === "title" ? "asc" : "desc";
          }
          syncUrl();
          void loadUsageOnly();
        });
        th.appendChild(sortBtn);
        trHead.appendChild(th);
      }
      const thAct = el(doc, "th", "usage-col-open");
      thAct.scope = "col";
      thAct.appendChild(el(doc, "span", "sr-only", "Open conversation"));
      trHead.appendChild(thAct);

      thead.appendChild(trHead);
      table.appendChild(thead);

      const chatToggles = [];
      let syncExpandAll = null;
      const tbody = el(doc, "tbody");

      for (const row of data.chats) {
        const tr = el(doc, "tr");
        const breakdown = sortChatModelBreakdown(row.model_breakdown || []);
        const canExpand =
          breakdown.length > 1 ||
          breakdown.some((m) => Boolean(m.effort ?? splitModelEffort(m.model).effort));

        const tdTitle = el(doc, "td", "usage-chat-cell");
        const titleCellWrap = el(doc, "div", "usage-chat-cell-wrap");
        const titleContent = el(doc, "div", "usage-chat-content");
        const titleRow = el(doc, "div", "usage-chat-title-row");

        let toggleBtn = null;
        let toggleIconWrap = null;
        if (canExpand) {
          toggleBtn = el(doc, "button", "icon-btn icon-btn-xs usage-disclosure-btn");
          toggleBtn.type = "button";
          toggleBtn.setAttribute("aria-expanded", "false");
          toggleBtn.setAttribute("aria-label", `Toggle model breakdown for ${row.title}`);
          toggleBtn.title = "Expand per-model / effort breakdown";
          toggleIconWrap = el(doc, "span", "usage-disclosure-chevron is-collapsed");
          toggleIconWrap.appendChild(createIcon(doc, "chevronDown", 12));
          toggleBtn.appendChild(toggleIconWrap);
          titleCellWrap.appendChild(toggleBtn);
        }

        const isTitleGroup = row.is_collapsed_project && row.cid.startsWith("collapsed:");
        const openBtn = el(doc, "button", "usage-chat-title-btn truncate", row.title);
        openBtn.type = "button";
        openBtn.title = row.is_collapsed_project
          ? `${row.title} (${isTitleGroup ? "collapsed chat group" : "collapsed project"})`
          : `${row.title} (${row.cid})`;
        openBtn.addEventListener("click", () => void openChatDetail(row.cid));

        const statusBadge =
          row.status === "PARTIAL" ? badge(doc, "PARTIAL", "blue") : badge(doc, "NEW", "green");
        statusBadge.title =
          row.status === "PARTIAL"
            ? `Started at ${fmtLocalTime(row.first_ts)} (before cutoff); counting only steps >= cutoff`
            : `Started inside window (${fmtLocalTime(row.first_ts)})`;

        titleRow.append(openBtn, statusBadge);
        if (row.node_id && row.node_id !== "local" && row.node_id !== "mixed" && row.node_label) {
          titleRow.appendChild(badge(doc, row.node_label, "muted"));
        }
        if (row.is_monitor_bucket) {
          const monB = badge(doc, "MONITOR", "red");
          monB.title = "Unattributed background safety monitor calls from CLI/ACP logs";
          titleRow.appendChild(monB);
        } else if (row.is_collapsed_project) {
          const projBadge = badge(doc, isTitleGroup ? "COLLAPSED" : "PROJECT", "muted");
          projBadge.title = isTitleGroup
            ? "Collapsed group: all chats matching this title rule aggregated into one row"
            : "Collapsed project: all chats and subagents aggregated into one row";
          titleRow.appendChild(projBadge);
        } else if (row.subagent_count > 0) {
          titleRow.appendChild(badge(doc, `+${row.subagent_count} sub`, "muted"));
        } else if (row.parent_id) {
          titleRow.appendChild(badge(doc, `sub:${row.parent_id.slice(0, 8)}`, "amber"));
        }

        for (const sw of [
          {
            count: row.switch_count,
            penalty: row.switch_penalty_usd,
            tag: "SWITCH",
            tone: "is-amber",
            title: "Manual mid-chat model switches (extra API spend from cold-cache re-reads)",
          },
          {
            count: row.auto_switch_count,
            penalty: row.auto_switch_penalty_usd,
            tag: "AUTOSW",
            tone: "is-purple",
            title: "Automated orchestrator planner <-> executor transitions (excluded from SWITCH)",
          },
        ]) {
          if (sw.count <= 0) continue;
          const swSpan = el(doc, "span", `usage-tag-inline mono ${sw.tone}`);
          swSpan.append(
            el(doc, "span", "usage-tag-label", sw.tag),
            doc.createTextNode(` \u00d7${sw.count} (+${fmtUsd(sw.penalty)})`),
          );
          swSpan.title = sw.title;
          titleRow.appendChild(swSpan);
        }
        if (row.rewind_count > 0) {
          const rwSpan = el(doc, "span", "usage-tag-inline mono is-blue");
          rwSpan.append(
            el(doc, "span", "usage-tag-label", "REWIND"),
            doc.createTextNode(
              row.rewind_penalty_usd > 0
                ? ` \u00d7${row.rewind_count} (+${fmtUsd(row.rewind_penalty_usd)})`
                : ` \u00d7${row.rewind_count}`,
            ),
          );
          rwSpan.title = "Chat /rewind boundaries (extra API spend from cold-cache re-reads)";
          titleRow.appendChild(rwSpan);
        }
        if (Number(row.monitor_calls || 0) > 0) {
          const monSpan = el(doc, "span", "usage-tag-inline mono is-red");
          const s3Part = Number(row.monitor_s3_calls || 0) > 0 ? ` S3 \u00d7${fmtInt(row.monitor_s3_calls)}` : "";
          monSpan.append(
            el(doc, "span", "usage-tag-label", "MON"),
            doc.createTextNode(` \u00d7${fmtInt(row.monitor_calls)}${s3Part} (~${fmtUsd(row.monitor_cost_usd || 0)})`),
          );
          monSpan.title = `Background safety monitors: ${fmtInt(row.monitor_s2_calls || 0)} Stage 2 (sir_flash_lite) + ${fmtInt(row.monitor_s3_calls || 0)} Stage 3 (gemini-4-hydrogen-sonar) · ~${fmtCompactTokens(row.monitor_tokens || 0)} est. tokens · ~${fmtUsd(row.monitor_cost_usd || 0)} est. cost`;
          titleRow.appendChild(monSpan);
        }

        const metaLine = el(doc, "div", "usage-chat-meta mono");
        const appendProjectChip = () => {
          if (!row.project_name) return;
          const isActiveProj =
            state.project.toLowerCase() === row.project_name.toLowerCase() ||
            (Boolean(row.project_id) && state.project.toLowerCase() === row.project_id.toLowerCase());
          const projBtn = el(
            doc,
            "button",
            `usage-project-chip mono${isActiveProj ? " is-active" : ""}`,
            row.project_name,
          );
          projBtn.type = "button";
          projBtn.title = isActiveProj
            ? `Clear project filter (${row.project_name})`
            : `Filter by project: ${row.project_name}`;
          projBtn.addEventListener("click", () => {
            state.project = isActiveProj ? "all" : row.project_name;
            syncProjectSelectOptions();
            syncUrl();
            void loadUsageOnly();
          });
          metaLine.appendChild(projBtn);
        };

        if (row.is_monitor_bucket) {
          const monB = badge(doc, "MONITOR", "red");
          monB.title = "Unattributed background safety monitor calls from CLI/ACP logs";
          titleRow.appendChild(monB);
        } else if (row.is_collapsed_project) {
          if (isTitleGroup) {
            appendProjectChip();
            metaLine.appendChild(el(doc, "span", "", "collapsed group"));
          } else {
            metaLine.appendChild(el(doc, "span", "", "collapsed project"));
          }
        } else {
          appendProjectChip();
          metaLine.appendChild(el(doc, "span", "", row.cid.slice(0, 8)));
          if (row.agent_name) {
            metaLine.appendChild(el(doc, "span", "", `agent:${row.agent_name}`));
          }
        }

        const baseModels = row.base_models?.length ? row.base_models : dedupeBaseModels(row.models);
        if (baseModels.length > 0) {
          const modelText =
            baseModels.length <= 2
              ? baseModels.join(", ")
              : `${baseModels.slice(0, 2).join(", ")} +${baseModels.length - 2}`;
          const modelSpan = el(doc, "span", "truncate usage-chat-models-hint", modelText);
          if (row.models?.length > 0) modelSpan.title = row.models.join(", ");
          metaLine.appendChild(modelSpan);
        }

        titleContent.append(titleRow, metaLine);
        titleCellWrap.appendChild(titleContent);
        tdTitle.appendChild(titleCellWrap);

        const tdCalls = el(
          doc,
          "td",
          "is-num mono tabular",
          `${fmtInt(row.calls_in_window)} / ${fmtInt(row.calls_total)}`,
        );
        const tdIn = el(doc, "td", "is-num mono tabular", fmtInt(row.input_tokens));
        const tdCache = el(doc, "td", "is-num mono tabular usage-muted-cell", fmtInt(row.cache_read_tokens));
        const tdOut = el(doc, "td", "is-num mono tabular", fmtInt(row.output_tokens));
        const tdTot = el(doc, "td", "is-num mono tabular is-strong", fmtCompactTokens(row.total_tokens));
        tdTot.title = `${fmtInt(row.total_tokens)} tokens`;

        const tdCost = el(doc, "td", "is-num mono tabular");
        tdCost.appendChild(el(doc, "div", "is-strong", fmtUsd(row.total_cost)));
        if (row.gemini_cost > 0 && row.claude_cost > 0) {
          tdCost.appendChild(
            el(doc, "div", "usage-muted-xs", `G:${fmtUsd(row.gemini_cost)} C:${fmtUsd(row.claude_cost)}`),
          );
        } else if (row.unpriced_tokens > 0 && row.total_cost === 0) {
          tdCost.appendChild(el(doc, "div", "usage-warn-xs", "unpriced"));
        }
        if (Number(row.monitor_cost_usd || 0) > 0) {
          tdCost.appendChild(
            el(doc, "div", "usage-muted-xs is-red-txt", `mon ~${fmtUsd(row.monitor_cost_usd)}`),
          );
        }

        const tdRecent = el(doc, "td", "is-num mono usage-muted-cell", fmtRelativeAgo(row.last_active));
        tdRecent.title = fmtLocalTime(row.last_active);

        const tdOpen = el(doc, "td", "usage-col-open");
        if (!row.is_collapsed_project && !row.is_monitor_bucket) {
          const jumpBtn = el(doc, "button", "icon-btn icon-btn-xs usage-open-chat-btn");
          jumpBtn.type = "button";
          jumpBtn.setAttribute("aria-label", `Open ${row.title} in chat`);
          jumpBtn.title = "Open in chat";
          jumpBtn.appendChild(createIcon(doc, "external", 13));
          jumpBtn.addEventListener("click", () => onOpenChat(row.cid));
          tdOpen.appendChild(jumpBtn);
        }

        tr.append(tdTitle, tdCalls, tdIn, tdCache, tdOut, tdTot, tdCost, tdRecent, tdOpen);
        tbody.appendChild(tr);

        if (canExpand && toggleBtn && toggleIconWrap) {
          let expanded = false;
          const childRows = breakdown.map((m) => {
            const childTr = el(doc, "tr", "usage-child-row");
            childTr.hidden = true;
            const childModelTd = el(doc, "td", "usage-child-model-cell mono");
            const childModelWrap = el(doc, "div", "usage-child-model-wrap");
            const labelSpan = el(doc, "span", "");
            labelSpan.appendChild(renderModelLabel(doc, m.model));
            labelSpan.title = m.model;
            childModelWrap.append(labelSpan, poolBadge(doc, m.pool));
            if (m.is_monitor) {
              childModelWrap.appendChild(badge(doc, "monitor", "red"));
            }
            childModelTd.appendChild(childModelWrap);

            const childTot = el(doc, "td", "is-num mono tabular", fmtCompactTokens(m.total_tokens));
            childTot.title = `${fmtInt(m.total_tokens)} tokens`;

            childTr.append(
              childModelTd,
              el(doc, "td", "is-num mono tabular", fmtInt(m.calls)),
              el(doc, "td", "is-num mono tabular", fmtInt(m.input_tokens)),
              el(doc, "td", "is-num mono tabular usage-muted-cell", fmtInt(m.cache_read_tokens)),
              el(doc, "td", "is-num mono tabular", fmtInt(m.output_tokens)),
              childTot,
              el(
                doc,
                "td",
                `is-num mono tabular ${m.priced ? "is-strong" : "usage-muted-cell"}`,
                m.priced ? fmtUsd(m.cost_usd) : "unpriced",
              ),
              el(doc, "td", "is-num mono usage-muted-cell", "—"),
              el(doc, "td", "usage-col-open", ""),
            );
            return childTr;
          });

          const setExpanded = (next) => {
            expanded = next;
            toggleBtn.setAttribute("aria-expanded", String(expanded));
            toggleIconWrap.classList.toggle("is-collapsed", !expanded);
            for (const cr of childRows) cr.hidden = !expanded;
          };
          toggleBtn.addEventListener("click", () => {
            setExpanded(!expanded);
            syncExpandAll?.();
          });
          chatToggles.push({ isExpanded: () => expanded, setExpanded });
          tbody.append(...childRows);
        }
      }

      if (chatToggles.length > 0) {
        const ctrl = createExpandAllButton(doc, chatToggles);
        syncExpandAll = ctrl.sync;
        barRight.prepend(ctrl.btn);
      }

      table.appendChild(tbody);
      wrap.appendChild(table);
      section.appendChild(wrap);
      return section;
    }

    function renderModelsTab(data) {
      const nodes = [];
      const groups = groupModelsForBreakdown(data.models);
      const modelToggles = [];
      let syncModelExpandAll = null;

      const modSection = el(doc, "section", "usage-card usage-table-section");
      const modHead = el(doc, "div", "usage-section-head");
      const h2Mod = el(doc, "h2", "usage-card-title", `Model Breakdown (${formatWindowLabel()})`);
      h2Mod.id = "usage-models-heading";
      const modRight = el(doc, "div", "usage-section-head-right");
      modRight.appendChild(
        el(doc, "span", "usage-muted-sm mono", `Pricing mode: ${data.quota?.pricing_mode || "auto"}`),
      );
      modHead.append(h2Mod, modRight);
      modSection.appendChild(modHead);

      if (!groups.length) {
        modSection.appendChild(
          el(doc, "div", "usage-empty-note", "No token-bearing model calls match this time window and filter."),
        );
      } else {
        const wrap = el(doc, "div", "usage-table-wrap");
        wrap.setAttribute("role", "region");
        wrap.setAttribute("aria-labelledby", "usage-models-heading");
        wrap.tabIndex = 0;

        const table = el(doc, "table", "usage-table");
        table.appendChild(el(doc, "caption", "sr-only", "Token and cost breakdown by model"));
        const thead = el(doc, "thead");
        const trH = el(doc, "tr");
        for (const [label, right] of [
          ["Model", false],
          ["Pool", false],
          ["Calls", true],
          ["Input", true],
          ["Cache Read", true],
          ["Output", true],
          ["Total Tokens", true],
          ["Est. $", true],
        ]) {
          const th = el(doc, "th", right ? "is-num" : "", label);
          th.scope = "col";
          trH.appendChild(th);
        }
        thead.appendChild(trH);
        table.appendChild(thead);

        const tbody = el(doc, "tbody");
        for (const grp of groups) {
          if (!grp.hasEffortTiers) {
            const m = grp.children[0];
            const tr = el(doc, "tr");
            const tdModel = el(doc, "td", "mono");
            tdModel.append(
              el(doc, "div", "is-strong", grp.baseModel),
              el(doc, "div", "usage-muted-xs", grp.family),
            );
            const tdPool = el(doc, "td");
            tdPool.appendChild(poolBadge(doc, grp.pool));
            if (m.is_monitor) {
              tdPool.append(doc.createTextNode(" "), badge(doc, "monitor", "red"));
            }
            const tdTot = el(doc, "td", "is-num mono tabular is-strong", fmtCompactTokens(m.total_tokens));
            tdTot.title = `${fmtInt(m.total_tokens)} tokens`;
            tr.append(
              tdModel,
              tdPool,
              el(doc, "td", "is-num mono tabular", fmtInt(m.calls)),
              el(doc, "td", "is-num mono tabular", fmtInt(m.input_tokens)),
              el(doc, "td", "is-num mono tabular usage-muted-cell", fmtInt(m.cache_read_tokens)),
              el(doc, "td", "is-num mono tabular", fmtInt(m.output_tokens)),
              tdTot,
              el(
                doc,
                "td",
                `is-num mono tabular is-strong ${m.priced ? "" : "usage-muted-cell"}`,
                m.priced ? fmtUsd(m.cost_usd) : "unpriced",
              ),
            );
            tbody.appendChild(tr);
            continue;
          }

          let expanded = false;
          const headerTr = el(doc, "tr", "usage-group-row");

          const tdModel = el(doc, "td", "mono");
          const modelCellWrap = el(doc, "div", "usage-chat-cell-wrap");
          const toggleBtn = el(doc, "button", "icon-btn icon-btn-xs usage-disclosure-btn");
          toggleBtn.type = "button";
          toggleBtn.setAttribute("aria-expanded", "false");
          toggleBtn.setAttribute("aria-label", `Toggle effort breakdown for ${grp.baseModel}`);
          const iconWrap = el(doc, "span", "usage-disclosure-chevron is-collapsed");
          iconWrap.appendChild(createIcon(doc, "chevronDown", 12));
          toggleBtn.appendChild(iconWrap);
          const modelTextCol = el(doc, "div", "usage-chat-content");
          const titleWrap = el(doc, "div", "usage-chat-title-row");
          const tierCountLabel = grp.children.length === 1 ? "1 tier" : `${grp.children.length} tiers`;
          titleWrap.append(
            el(doc, "span", "is-strong", grp.baseModel),
            el(doc, "span", "usage-muted-xs", `(${tierCountLabel})`),
          );
          modelTextCol.append(titleWrap, el(doc, "div", "usage-muted-xs", grp.family));
          modelCellWrap.append(toggleBtn, modelTextCol);
          tdModel.appendChild(modelCellWrap);

          const tdPool = el(doc, "td");
          tdPool.appendChild(poolBadge(doc, grp.pool));
          if (grp.children.some((c) => c.is_monitor)) {
            tdPool.append(doc.createTextNode(" "), badge(doc, "monitor", "red"));
          }
          const tdTot = el(doc, "td", "is-num mono tabular is-strong", fmtCompactTokens(grp.total_tokens));
          tdTot.title = `${fmtInt(grp.total_tokens)} tokens`;

          headerTr.append(
            tdModel,
            tdPool,
            el(doc, "td", "is-num mono tabular is-strong", fmtInt(grp.calls)),
            el(doc, "td", "is-num mono tabular is-strong", fmtInt(grp.input_tokens)),
            el(doc, "td", "is-num mono tabular usage-muted-cell", fmtInt(grp.cache_read_tokens)),
            el(doc, "td", "is-num mono tabular is-strong", fmtInt(grp.output_tokens)),
            tdTot,
            el(
              doc,
              "td",
              `is-num mono tabular is-strong ${grp.priced ? "" : "usage-muted-cell"}`,
              grp.priced ? fmtUsd(grp.cost_usd) : "unpriced",
            ),
          );

          const childRows = grp.children.map((child) => {
            const effort = child.effort ?? splitModelEffort(child.model).effort ?? child.model;
            const childTr = el(doc, "tr", "usage-child-row");
            childTr.hidden = true;
            const childModelTd = el(doc, "td", "usage-child-model-cell mono", effort);
            childModelTd.title = child.model;
            const childTot = el(doc, "td", "is-num mono tabular", fmtCompactTokens(child.total_tokens));
            childTot.title = `${fmtInt(child.total_tokens)} tokens`;
            childTr.append(
              childModelTd,
              el(doc, "td", "", ""),
              el(doc, "td", "is-num mono tabular", fmtInt(child.calls)),
              el(doc, "td", "is-num mono tabular", fmtInt(child.input_tokens)),
              el(doc, "td", "is-num mono tabular usage-muted-cell", fmtInt(child.cache_read_tokens)),
              el(doc, "td", "is-num mono tabular", fmtInt(child.output_tokens)),
              childTot,
              el(
                doc,
                "td",
                `is-num mono tabular ${child.priced ? "is-strong" : "usage-muted-cell"}`,
                child.priced ? fmtUsd(child.cost_usd) : "unpriced",
              ),
            );
            return childTr;
          });

          const setExpanded = (next) => {
            expanded = next;
            toggleBtn.setAttribute("aria-expanded", String(expanded));
            iconWrap.classList.toggle("is-collapsed", !expanded);
            for (const cr of childRows) cr.hidden = !expanded;
          };
          const toggleGroup = () => {
            setExpanded(!expanded);
            syncModelExpandAll?.();
          };
          toggleBtn.addEventListener("click", (e) => {
            e.stopPropagation?.();
            toggleGroup();
          });
          headerTr.addEventListener("click", toggleGroup);
          modelToggles.push({ isExpanded: () => expanded, setExpanded });
          tbody.append(headerTr, ...childRows);
        }

        if (modelToggles.length > 0) {
          const ctrl = createExpandAllButton(doc, modelToggles);
          syncModelExpandAll = ctrl.sync;
          modRight.prepend(ctrl.btn);
        }

        table.appendChild(tbody);
        wrap.appendChild(table);
        modSection.appendChild(wrap);
      }
      nodes.push(modSection);

      // Rate Cards Table
      const rateSection = el(doc, "section", "usage-card usage-table-section");
      const rateHead = el(doc, "div", "usage-section-head");
      const h2Rates = el(doc, "h2", "usage-card-title", "Configured Rate Cards ($ per 1M tokens)");
      h2Rates.id = "usage-rates-heading";
      rateHead.append(
        h2Rates,
        el(doc, "span", "usage-muted-sm", "Legacy flash workers use Gemini 4 Hydrogen pricing"),
      );
      rateSection.appendChild(rateHead);

      const rWrap = el(doc, "div", "usage-table-wrap");
      rWrap.setAttribute("role", "region");
      rWrap.setAttribute("aria-labelledby", "usage-rates-heading");
      rWrap.tabIndex = 0;

      const rTable = el(doc, "table", "usage-table");
      rTable.appendChild(el(doc, "caption", "sr-only", "Model family API pricing rate cards"));
      const rHead = el(doc, "thead");
      const rTrH = el(doc, "tr");
      for (const [label, right] of [
        ["Family", false],
        ["Pool", false],
        ["Active In / 1M", true],
        ["Active Cache / 1M", true],
        ["Active Out / 1M", true],
        ["Schedule", false],
      ]) {
        const th = el(doc, "th", right ? "is-num" : "", label);
        th.scope = "col";
        rTrH.appendChild(th);
      }
      rHead.appendChild(rTrH);
      rTable.appendChild(rHead);

      const rBody = el(doc, "tbody");
      for (const rc of data.rate_cards || []) {
        const tr = el(doc, "tr");
        const tdPool = el(doc, "td");
        tdPool.appendChild(badge(doc, rc.pool, rc.pool === "gemini" ? "green" : "amber"));
        tr.append(
          el(doc, "td", "is-strong", rc.family),
          tdPool,
          el(doc, "td", "is-num mono tabular", `$${Number(rc.input_per_m).toFixed(2)}`),
          el(doc, "td", "is-num mono tabular", `$${Number(rc.cache_read_per_m).toFixed(3)}`),
          el(doc, "td", "is-num mono tabular", `$${Number(rc.output_per_m).toFixed(2)}`),
          el(doc, "td", "usage-muted-cell", rc.schedule_note),
        );
        rBody.appendChild(tr);
      }
      rTable.appendChild(rBody);
      rWrap.appendChild(rTable);
      rateSection.appendChild(rWrap);
      nodes.push(rateSection);

      tabContentEl.replaceChildren(...nodes);
    }

    function renderExportTab(data) {
      const qs = buildUsageQueryParams();
      const origin = win.location?.origin || "http://127.0.0.1:5003";
      const apiUrl = `${origin}/api/usage?${qs.toString()}`;
      const curlCmd = `curl -s -b "agyremote_session=<cookie>" "${apiUrl}" | python3 -m json.tool`;
      const agyQuotaCmd = "agy -p /quota --output-format json --log-file /dev/null";

      const card = el(doc, "section", "usage-card usage-export-card");
      card.appendChild(el(doc, "h2", "usage-card-title", "Retrieve Active Window via API or Export"));

      const makeCopySnippet = (labelText, cmdText) => {
        const box = el(doc, "div", "usage-snippet-box");
        box.appendChild(el(doc, "div", "usage-muted-sm", labelText));
        const row = el(doc, "div", "usage-snippet-row");
        const pre = el(doc, "pre", "usage-snippet-pre mono", cmdText);
        const copyBtn = el(doc, "button", "secondary-btn btn-xs usage-copy-btn");
        copyBtn.type = "button";
        const copyLabel = el(doc, "span", "", "Copy");
        copyBtn.append(createIcon(doc, "copy", 13), copyLabel);
        copyBtn.addEventListener("click", async () => {
          try {
            await writeClipboardText(win, doc, cmdText);
            copyLabel.textContent = "Copied";
            win.setTimeout(() => {
              copyLabel.textContent = "Copy";
            }, 1500);
          } catch {
            copyLabel.textContent = "Copy failed";
          }
        });
        row.append(pre, copyBtn);
        box.appendChild(row);
        return box;
      };

      card.appendChild(makeCopySnippet("Active Window JSON API:", curlCmd));
      card.appendChild(makeCopySnippet("Local CLI quota probe:", agyQuotaCmd));

      const exportRow = el(doc, "div", "usage-export-actions");
      const csvLink = el(doc, "a", "primary-btn usage-export-link");
      csvLink.href = `/api/usage/export?format=csv&${qs.toString()}`;
      csvLink.append(createIcon(doc, "download", 14), el(doc, "span", "", `Download CSV (${data.chats.length} chats)`));

      const jsonLink = el(doc, "a", "secondary-btn usage-export-link");
      jsonLink.href = `/api/usage/export?format=json&${qs.toString()}`;
      jsonLink.append(createIcon(doc, "download", 14), el(doc, "span", "", "Download JSON"));

      exportRow.append(csvLink, jsonLink);
      card.appendChild(exportRow);
      tabContentEl.replaceChildren(card);
    }

    async function openChatDetail(cid, detailOpts = {}) {
      if (!chatDialog || !cid) return;
      detailInflight?.abort?.();
      const ctrl = typeof win.AbortController === "function" ? new win.AbortController() : null;
      detailInflight = ctrl;
      activeDetailCid = cid;

      if (chatDialogTitle) chatDialogTitle.textContent = "Loading chat details...";
      if (chatDialogSubtitle) chatDialogSubtitle.textContent = cid;
      if (chatDialogOpenBtn) chatDialogOpenBtn.hidden = true;
      if (chatDialogBody) {
        chatDialogBody.scrollTop = 0;
        chatDialogBody.replaceChildren(el(doc, "p", "usage-muted-sm mono", "Scanning step timeline..."));
      }
      chatDialog.showModal?.();

      try {
        const qs = new win.URLSearchParams({
          since: detailOpts.since ?? state.since,
          group: detailOpts.group ?? state.group,
          pool: detailOpts.pool ?? state.pool,
        });
        if (detailOpts.until ?? state.until) {
          qs.set("until", detailOpts.until ?? state.until);
        }
        const detailDevice = detailOpts.device ?? state.device;
        if (detailDevice && detailDevice !== "all") {
          qs.set("device", detailDevice);
        }
        const detail = await apiFetch(`/api/usage/chats/${encodeURIComponent(cid)}?${qs.toString()}`, {
          signal: ctrl?.signal,
        });
        if (ctrl?.signal?.aborted) return;
        renderChatDetail(detail);
      } catch (err) {
        if (err?.name === "AbortError") return;
        if (chatDialogBody) {
          chatDialogBody.replaceChildren(
            el(doc, "p", "usage-warn-sm mono is-danger-txt", `Failed to load chat: ${err.message}`),
          );
        }
      }
    }

    function renderChatDetail(detail) {
      const isTitleGroup = detail.is_collapsed_project && detail.cid.startsWith("collapsed:");
      const hideOpenChat = Boolean(detail.is_collapsed_project || detail.is_monitor_bucket);
      activeDetailCid = hideOpenChat ? null : detail.cid;
      if (chatDialogOpenBtn) {
        chatDialogOpenBtn.hidden = hideOpenChat;
      }
      if (chatDialogTitle) chatDialogTitle.textContent = detail.title;
      if (chatDialogSubtitle) {
        const subtitleText = detail.is_collapsed_project
          ? `${isTitleGroup ? "Collapsed group" : "Collapsed project"}${isTitleGroup && detail.project_name ? ` · ${detail.project_name}` : ""} · first step ${fmtLocalTime(detail.first_ts)} · cutoff ${fmtLocalTime(detail.window.cutoff)}`
          : `${detail.project_name ? `${detail.project_name} · ` : ""}${detail.cid} · first step ${fmtLocalTime(detail.first_ts)} · cutoff ${fmtLocalTime(detail.window.cutoff)}`;
        chatDialogSubtitle.textContent = subtitleText;
        chatDialogSubtitle.title = subtitleText;
      }

      const bodyNodes = [];

      for (const sw of [
        {
          count: detail.in_window.switch_count,
          tone: "is-amber",
          text: `Model switches in window: ${fmtInt(detail.in_window.switch_count)} switch(es) forced cold-cache re-reads (+${fmtUsd(detail.in_window.switch_penalty_usd)} extra API cost).`,
          title: "Extra API spend from re-reading prior context uncached (input rate minus cache-read rate).",
        },
        {
          count: detail.in_window.auto_switch_count,
          tone: "is-purple",
          text: `Auto-switches in window: ${fmtInt(detail.in_window.auto_switch_count)} orchestrator planner <-> executor transition(s) (+${fmtUsd(detail.in_window.auto_switch_penalty_usd)} extra API cost).`,
          title:
            "Automated orchestrator planner <-> executor routing transitions (excluded from manual SWITCH totals).",
        },
      ]) {
        if (sw.count <= 0) continue;
        const banner = el(doc, "div", `usage-detail-banner ${sw.tone}`, sw.text);
        banner.title = sw.title;
        bodyNodes.push(banner);
      }

      if (detail.in_window.rewind_count > 0) {
        const rwBannerText =
          detail.in_window.rewind_penalty_usd > 0
            ? `Rewinds in window: ${fmtInt(detail.in_window.rewind_count)} rewind(s) forced cold-cache re-reads (+${fmtUsd(detail.in_window.rewind_penalty_usd)} extra API cost).`
            : `Rewinds in window: ${fmtInt(detail.in_window.rewind_count)} rewind(s).`;
        const rwBanner = el(doc, "div", "usage-detail-banner is-blue", rwBannerText);
        rwBanner.title =
          "Chat /rewind boundaries: extra API spend from re-reading prior context uncached (input rate minus cache-read rate).";
        bodyNodes.push(rwBanner);
      }

      if (Number(detail.in_window.monitor_calls || 0) > 0) {
        const mw = detail.in_window;
        const monBanner = el(
          doc,
          "div",
          "usage-detail-banner is-red",
          `Safety monitors in window: ${fmtInt(mw.monitor_calls)} call(s) (${fmtInt(mw.monitor_s2_calls || 0)} Stage 2 flash-lite · ${fmtInt(mw.monitor_s3_calls || 0)} Stage 3 hydrogen-sonar) · ~${fmtCompactTokens(mw.monitor_tokens || 0)} est. tokens (~${fmtUsd(mw.monitor_cost_usd || 0)} est. API cost, included in totals).`,
        );
        monBanner.title =
          "Hidden background safety monitor LLM calls parsed from CLI/ACP logs (~4 chars per token).";
        bodyNodes.push(monBanner);
      }

      if (detail.excluded_steps_before > 0) {
        const subject = isTitleGroup
          ? "this collapsed group has activity"
          : detail.is_collapsed_project
            ? "this collapsed project has activity"
            : "this chat started";
        bodyNodes.push(
          el(
            doc,
            "div",
            "usage-detail-banner is-blue",
            `Partial window: ${subject} before cutoff (${fmtLocalTime(detail.first_ts)}). ${fmtInt(detail.excluded_steps_before)} earlier steps were excluded; showing ${fmtInt(detail.in_window.calls)} steps from cutoff onward.`,
          ),
        );
      }

      // Window vs All-Time cards
      const comp = el(doc, "div", "usage-detail-compare");
      const makeBox = (title, stats) => {
        const box = el(doc, "div", "usage-card usage-detail-stat-box");
        box.append(
          el(doc, "div", "is-strong", title),
          el(
            doc,
            "div",
            "mono tabular",
            `${fmtUsd(stats.total_cost_usd)} · ${fmtCompactTokens(stats.total_tokens)} tok · ${fmtInt(stats.calls)} calls`,
          ),
          el(doc, "div", "usage-muted-xs mono tabular", `cache excl. ${fmtUsd(stats.total_cost_excl_cache_usd)}`),
          el(
            doc,
            "div",
            "usage-muted-xs mono tabular",
            `in ${fmtInt(stats.input_tokens)} · cache ${fmtInt(stats.cache_read_tokens)} · out ${fmtInt(stats.output_tokens)}`,
          ),
        );
        if (Number(stats.monitor_calls || 0) > 0) {
          box.appendChild(
            el(
              doc,
              "div",
              "usage-muted-xs mono tabular is-red-txt",
              `monitors: ${fmtInt(stats.monitor_calls)} calls (${fmtInt(stats.monitor_s3_calls || 0)} S3) · ~${fmtUsd(stats.monitor_cost_usd || 0)}`,
            ),
          );
        }
        return box;
      };
      comp.append(
        makeBox(`In Window (${formatWindowLabel(detail.window.since)})`, detail.in_window),
        makeBox(
          isTitleGroup
            ? "All Time (Collapsed Group)"
            : detail.is_collapsed_project
              ? "All Time (Collapsed Project)"
              : "All Time (Chat + Rolled Subagents)",
          detail.all_time,
        ),
      );
      bodyNodes.push(comp);

      // Models in Window
      const detailModels = sortChatModelBreakdown(detail.models || []);
      if (detailModels.length > 0) {
        const modWrap = el(doc, "div", "usage-card usage-table-section");
        const modBar = el(doc, "div", "usage-section-head");
        const h2DetailModels = el(doc, "h2", "usage-card-title", `Models in Window (${detailModels.length})`);
        h2DetailModels.id = "usage-detail-models-heading";
        modBar.append(
          h2DetailModels,
          el(doc, "span", "usage-muted-xs mono", "Aggregated by model / effort"),
        );
        modWrap.appendChild(modBar);

        const mScroll = el(doc, "div", "usage-table-wrap");
        mScroll.setAttribute("role", "region");
        mScroll.setAttribute("aria-labelledby", "usage-detail-models-heading");
        mScroll.tabIndex = 0;
        const mTable = el(doc, "table", "usage-table usage-table-compact mono tabular");
        const mHead = el(doc, "thead");
        const mTrH = el(doc, "tr");
        for (const [lbl, right] of [
          ["Model", false],
          ["Pool", false],
          ["Calls", true],
          ["Input", true],
          ["Cache Read", true],
          ["Output", true],
          ["Est. $", true],
        ]) {
          const th = el(doc, "th", right ? "is-num" : "", lbl);
          th.scope = "col";
          mTrH.appendChild(th);
        }
        mHead.appendChild(mTrH);
        mTable.appendChild(mHead);

        const mBody = el(doc, "tbody");
        for (const m of detailModels) {
          const mTr = el(doc, "tr");
          const tdMod = el(doc, "td", "");
          tdMod.appendChild(renderModelLabel(doc, m.model));
          const tdPool = el(doc, "td", "");
          tdPool.appendChild(poolBadge(doc, m.pool));
          if (m.is_monitor) {
            tdPool.append(doc.createTextNode(" "), badge(doc, "monitor", "red"));
          }
          mTr.append(
            tdMod,
            tdPool,
            el(doc, "td", "is-num", fmtInt(m.calls)),
            el(doc, "td", "is-num", fmtInt(m.input_tokens)),
            el(doc, "td", "is-num usage-muted-cell", fmtInt(m.cache_read_tokens)),
            el(doc, "td", "is-num", fmtInt(m.output_tokens)),
            el(doc, "td", `is-num is-strong ${m.priced ? "" : "usage-warn-txt"}`, m.priced ? fmtUsd(m.cost_usd) : "unpriced"),
          );
          mBody.appendChild(mTr);
        }
        mTable.appendChild(mBody);
        mScroll.appendChild(mTable);
        modWrap.appendChild(mScroll);
        bodyNodes.push(modWrap);
      }

      // Steps in Window Timeline
      const entries = groupStepsForTimeline(detail.steps || []);
      const hasGroups = entries.some((e) => e.kind === "group");
      const groupToggles = [];
      let syncExpandAllLabel = null;

      const stepWrap = el(doc, "div", "usage-card usage-table-section");
      const stepHeadBar = el(doc, "div", "usage-section-head");
      const h2DetailSteps = el(doc, "h2", "usage-card-title", `Steps in Window (${(detail.steps || []).length})`);
      h2DetailSteps.id = "usage-detail-steps-heading";
      const rightMeta = el(doc, "div", "usage-section-head-right");
      if (hasGroups) {
        const ctrl = createExpandAllButton(doc, groupToggles);
        syncExpandAllLabel = ctrl.sync;
        rightMeta.appendChild(ctrl.btn);
      }
      rightMeta.appendChild(
        el(doc, "span", "usage-muted-xs mono", detail.steps_truncated ? "Showing latest 400 steps" : "Newest first"),
      );
      stepHeadBar.append(h2DetailSteps, rightMeta);
      stepWrap.appendChild(stepHeadBar);

      if (!entries.length) {
        stepWrap.appendChild(el(doc, "div", "usage-empty-note", "No steps recorded in this window."));
        bodyNodes.push(stepWrap);
        if (chatDialogBody) chatDialogBody.replaceChildren(...bodyNodes);
        return;
      }

      const tScroll = el(doc, "div", "usage-table-wrap usage-steps-scroll");
      tScroll.setAttribute("role", "region");
      tScroll.setAttribute("aria-labelledby", "usage-detail-steps-heading");
      tScroll.tabIndex = 0;
      const table = el(doc, "table", "usage-table usage-table-compact mono tabular");
      table.appendChild(el(doc, "caption", "sr-only", "Chronological steps inside selected window"));
      const thead = el(doc, "thead");
      const trH = el(doc, "tr");
      for (const [lbl, right] of [
        ["Timestamp", false],
        ["Step", true],
        ["Model", false],
        ["Input", true],
        ["Cache Read", true],
        ["Output", true],
        ["Est. $", true],
      ]) {
        const th = el(doc, "th", right ? "is-num" : "", lbl);
        th.scope = "col";
        trH.appendChild(th);
      }
      thead.appendChild(trH);
      table.appendChild(thead);

      const renderStepRow = (s, nested) => {
        const isMonitor = Boolean(s.is_monitor || s.type === "SAFETY_MONITOR");
        const isSwitch = Boolean(s.switched_from);
        const isRewind = s.rewound_from_step != null;
        const isAutoSwitch = isSwitch && s.auto_switch;
        const switchTone = isAutoSwitch ? "is-purple" : "is-amber";
        const rowClass = isMonitor
          ? "usage-row-monitor"
          : isSwitch
            ? isAutoSwitch
              ? "usage-row-autosw"
              : "usage-row-switch"
            : isRewind
              ? "usage-row-rewind"
              : nested
                ? "usage-child-row"
                : "";
        const tr = el(doc, "tr", rowClass);

        const stepLabel = isMonitor
          ? s.step_index != null
            ? `~${s.step_index}`
            : "mon"
          : !detail.is_collapsed_project && s.is_subagent
            ? `${s.step_index ?? "?"} (${s.agent_name || s.cid.slice(0, 6)})`
            : String(s.step_index ?? "?");

        const modelCell = el(doc, "td", "");
        const titleParts = [];
        if (isMonitor) {
          const stage = Number(s.monitor_stage || 2);
          modelCell.append(
            el(doc, "span", "usage-tag-label is-red-txt", `MON S${stage}`),
            doc.createTextNode(" "),
            renderModelLabel(doc, s.model, s.type, false),
          );
          if (s.monitor_reason) {
            modelCell.appendChild(el(doc, "span", "usage-muted-xs", ` · ${s.monitor_reason}`));
          }
          titleParts.push(
            `${s.monitor_name || "safety_monitor"} (Stage ${stage}) · triggered=${Boolean(s.monitor_triggered)} · ${fmtInt(s.monitor_chars || 0)} in chars / ${fmtInt(s.monitor_out_chars || 0)} out chars (~4 chars/tok)`,
          );
        } else {
          if (isRewind) {
            modelCell.append(
              el(doc, "span", "usage-tag-label is-blue-txt", "REWIND"),
              doc.createTextNode(` (from #${s.rewound_from_step})`),
            );
            titleParts.push(
              s.rewind_re_uncached_tokens > 0
                ? `Rewound from step #${s.rewound_from_step} · ${fmtInt(s.rewind_re_uncached_tokens)} prompt tokens re-read uncached`
                : `Rewound from step #${s.rewound_from_step}`,
            );
            if (isSwitch && s.model && s.switched_from) {
              modelCell.appendChild(doc.createTextNode(" · "));
            } else {
              modelCell.appendChild(doc.createTextNode(" "));
              modelCell.appendChild(renderModelLabel(doc, s.model, s.type, s.model_inferred));
            }
          }
          if (isSwitch && s.model && s.switched_from) {
            modelCell.append(
              el(doc, "span", `usage-tag-label ${switchTone}`, isAutoSwitch ? "AUTOSW" : "SWITCH"),
              doc.createTextNode(` ${formatSwitchModelName(s.switched_from)} -> ${formatSwitchModelName(s.model)}`),
            );
            if (s.re_uncached_tokens > 0) {
              titleParts.push(
                isAutoSwitch
                  ? `Automated orchestrator planner <-> executor transition · ${fmtInt(s.re_uncached_tokens)} prompt tokens re-read uncached`
                  : `${fmtInt(s.re_uncached_tokens)} prompt tokens re-read uncached`,
              );
            }
          } else if (!isRewind) {
            modelCell.appendChild(renderModelLabel(doc, s.model, s.type, s.model_inferred));
          }
        }
        if (titleParts.length > 0) modelCell.title = titleParts.join(" · ");

        const costCell = el(doc, "td", "is-num");
        costCell.textContent = isMonitor ? `~${fmtUsd(s.cost_usd)}` : fmtUsd(s.cost_usd);
        if (isSwitch && s.switch_penalty_usd > 0) {
          costCell.appendChild(el(doc, "div", `usage-muted-xs ${switchTone}`, `+${fmtUsd(s.switch_penalty_usd)} cold`));
        } else if (!isSwitch && isRewind && s.rewind_penalty_usd > 0) {
          costCell.appendChild(el(doc, "div", "usage-muted-xs is-blue-txt", `+${fmtUsd(s.rewind_penalty_usd)} cold`));
        }

        const estPrefix = isMonitor || s.estimated_tokens ? "~" : "";
        tr.append(
          el(doc, "td", `usage-muted-cell${nested ? " usage-child-model-cell" : ""}`, fmtLocalTime(s.ts)),
          el(doc, "td", "is-num", stepLabel),
          modelCell,
          el(doc, "td", "is-num", `${estPrefix}${fmtInt(s.input_tokens)}`),
          el(doc, "td", "is-num usage-muted-cell", fmtInt(s.cache_read_tokens)),
          el(doc, "td", "is-num", `${estPrefix}${fmtInt(s.output_tokens)}`),
          costCell,
        );
        return tr;
      };

      const tbody = el(doc, "tbody");
      for (const entry of entries) {
        if (entry.kind === "single") {
          tbody.appendChild(renderStepRow(entry.step, false));
          continue;
        }
        let expanded = false;
        const headerTr = el(doc, "tr", entry.isMonitor ? "usage-group-row usage-row-monitor" : "usage-group-row");

        const tsTd = el(doc, "td", "usage-muted-cell", fmtLocalTime(entry.lastTs));
        tsTd.title = `${fmtLocalTime(entry.firstTs)} -> ${fmtLocalTime(entry.lastTs)}`;
        const stepRange =
          entry.minStepIndex !== null && entry.maxStepIndex !== null
            ? `${entry.isMonitor ? "~" : ""}${entry.minStepIndex}\u2013${entry.maxStepIndex}`
            : String(entry.steps.length);
        const stepTd = el(doc, "td", "is-num usage-muted-cell", stepRange);

        const modelTd = el(doc, "td", "");
        const modelWrap = el(doc, "div", "usage-chat-cell-wrap");
        const toggleBtn = el(doc, "button", "icon-btn icon-btn-xs usage-disclosure-btn");
        toggleBtn.type = "button";
        toggleBtn.setAttribute("aria-expanded", "false");
        toggleBtn.setAttribute("aria-label", `Toggle ${entry.steps.length} grouped ${entry.modelLabel} steps`);
        const iconWrap = el(doc, "span", "usage-disclosure-chevron is-collapsed");
        iconWrap.appendChild(createIcon(doc, "chevronDown", 12));
        toggleBtn.appendChild(iconWrap);
        const modelSpan = el(doc, "span", "is-strong");
        if (entry.isMonitor) {
          modelSpan.append(
            el(doc, "span", "usage-tag-label is-red-txt", `MON S${entry.monitorStage || 2}`),
            doc.createTextNode(" "),
          );
        }
        modelSpan.appendChild(renderModelLabel(doc, entry.modelLabel));
        modelWrap.append(
          toggleBtn,
          modelSpan,
          el(doc, "span", "usage-muted-xs", `(${fmtInt(entry.steps.length)} ${entry.isMonitor ? "checks" : "steps"})`),
        );
        modelTd.appendChild(modelWrap);

        const grpPrefix = entry.isMonitor ? "~" : "";
        headerTr.append(
          tsTd,
          stepTd,
          modelTd,
          el(doc, "td", "is-num is-strong", `${grpPrefix}${fmtInt(entry.input_tokens)}`),
          el(doc, "td", "is-num usage-muted-cell", fmtInt(entry.cache_read_tokens)),
          el(doc, "td", "is-num is-strong", `${grpPrefix}${fmtInt(entry.output_tokens)}`),
          el(doc, "td", "is-num is-strong", `${grpPrefix}${fmtUsd(entry.cost_usd)}`),
        );

        const childRows = entry.steps.map((st) => {
          const r = renderStepRow(st, true);
          r.hidden = true;
          return r;
        });
        const setExpanded = (next) => {
          expanded = next;
          toggleBtn.setAttribute("aria-expanded", String(expanded));
          iconWrap.classList.toggle("is-collapsed", !expanded);
          for (const cr of childRows) cr.hidden = !expanded;
        };
        const toggleGroup = () => {
          setExpanded(!expanded);
          syncExpandAllLabel?.();
        };
        toggleBtn.addEventListener("click", (e) => {
          e.stopPropagation?.();
          toggleGroup();
        });
        headerTr.addEventListener("click", toggleGroup);
        groupToggles.push({ isExpanded: () => expanded, setExpanded });
        tbody.append(headerTr, ...childRows);
      }

      table.appendChild(tbody);
      tScroll.appendChild(table);
      stepWrap.appendChild(tScroll);
      bodyNodes.push(stepWrap);

      if (chatDialogBody) chatDialogBody.replaceChildren(...bodyNodes);
    }

    function createCustomCollapseRow(matchVal, nicknameVal) {
      const row = el(doc, "div", "usage-cal-custom-row");
      row.dataset.customCollapseRow = "1";

      const matchInput = doc.createElement("input");
      matchInput.type = "text";
      matchInput.dataset.role = "rule-match";
      matchInput.value = matchVal;
      matchInput.placeholder = "Match project or chat title";
      matchInput.setAttribute("aria-label", "Match project name, ID, or chat title");
      matchInput.className = "ui-input mono usage-cal-match-input";

      const nickInput = doc.createElement("input");
      nickInput.type = "text";
      nickInput.dataset.role = "rule-nickname";
      nickInput.value = nicknameVal;
      nickInput.placeholder = "Nickname (optional)";
      nickInput.setAttribute("aria-label", "Optional display nickname");
      nickInput.className = "ui-input usage-cal-nick-input";

      const rmBtn = el(doc, "button", "secondary-btn btn-xs usage-cal-rm-btn", "\u00d7");
      rmBtn.type = "button";
      rmBtn.title = "Remove rule";
      rmBtn.setAttribute("aria-label", "Remove rule");
      rmBtn.addEventListener("click", () => {
        if (calCustomRulesListEl && calCustomRulesListEl.children.length <= 1) {
          matchInput.value = "";
          nickInput.value = "";
          matchInput.focus();
        } else {
          row.remove();
        }
      });

      row.append(matchInput, nickInput, rmBtn);
      return row;
    }

    function renderCollapsedProjectsConfig(configured, nicknames, projectsList) {
      if (!calCollapsedListEl || !calCustomRulesListEl) return;
      const projects = projectsList ?? usage?.projects ?? [];
      const configuredLower = new Set(
        (configured || []).map((s) => String(s).trim().toLowerCase()).filter(Boolean),
      );
      const nickCi = new Map();
      for (const [k, v] of Object.entries(nicknames || {})) {
        const ck = String(k).trim().toLowerCase();
        const cv = String(v).trim();
        if (ck && cv) nickCi.set(ck, cv);
      }
      const matchedConfigured = new Set();
      const nodes = [];

      if (!projects.length) {
        nodes.push(
          el(doc, "div", "usage-muted-sm", "No Antigravity projects detected yet — add custom rules below."),
        );
      } else {
        for (const p of projects) {
          const value = p.name || p.id;
          if (!value) continue;
          const idL = String(p.id || "").toLowerCase();
          const nameL = String(p.name || "").toLowerCase();
          const isChecked =
            (Boolean(idL) && configuredLower.has(idL)) ||
            (Boolean(nameL) && configuredLower.has(nameL));
          if (idL && configuredLower.has(idL)) matchedConfigured.add(idL);
          if (nameL && configuredLower.has(nameL)) matchedConfigured.add(nameL);
          const existingNick = (nameL && nickCi.get(nameL)) || (idL && nickCi.get(idL)) || "";

          const row = el(doc, "div", "usage-cal-proj-row");
          row.dataset.projectCollapseRow = value;

          const label = el(doc, "label", "usage-cal-proj-label");
          const cb = doc.createElement("input");
          cb.type = "checkbox";
          cb.dataset.role = "proj-check";
          cb.value = value;
          cb.checked = isChecked;
          const nameSpan = el(doc, "span", "mono truncate", p.name || p.id);
          nameSpan.title = p.id ? `${p.name} (${p.id})` : p.name;
          const countSpan = el(doc, "span", "usage-muted-xs mono tabular", `(${p.transcript_count})`);
          countSpan.title = `${p.transcript_count} scanned transcript(s)`;
          label.append(cb, nameSpan, countSpan);

          const nickInput = doc.createElement("input");
          nickInput.type = "text";
          nickInput.dataset.role = "proj-nickname";
          nickInput.value = existingNick;
          nickInput.placeholder = "Nickname (optional)";
          nickInput.setAttribute("aria-label", `Optional nickname for ${p.name || p.id}`);
          nickInput.className = "ui-input usage-cal-nick-input";
          nickInput.hidden = !isChecked;

          cb.addEventListener("change", () => {
            nickInput.hidden = !cb.checked;
          });

          row.append(label, nickInput);
          nodes.push(row);
        }
      }

      calCollapsedListEl.replaceChildren(...nodes);

      const customOnly = (configured || []).filter(
        (entry) => !matchedConfigured.has(String(entry).trim().toLowerCase()),
      );
      const customRows = [];
      for (const entry of customOnly) {
        const nick = nickCi.get(String(entry).trim().toLowerCase()) || "";
        customRows.push(createCustomCollapseRow(entry, nick));
      }
      if (!customRows.length) {
        customRows.push(createCustomCollapseRow("", ""));
      }
      calCustomRulesListEl.replaceChildren(...customRows);
    }

    async function openCalibrationDialog() {
      if (!calDialog) return;
      if (calErrorEl) {
        calErrorEl.hidden = true;
        calErrorEl.textContent = "";
      }

      let quotaCfg = usage?.quota || overview?.quota || null;
      let projList = usage?.projects || null;
      if (!quotaCfg || !projList) {
        try {
          const [cfgResp, uResp] = await Promise.all([
            quotaCfg ? Promise.resolve(quotaCfg) : apiFetch("/api/usage/config"),
            projList ? Promise.resolve({ projects: projList }) : apiFetch("/api/usage?since=24h"),
          ]);
          quotaCfg = cfgResp;
          projList = uResp?.projects || [];
          if (!usage && uResp) usage = uResp;
        } catch (err) {
          showToast(err.message);
        }
      }

      if (quotaCfg) {
        if (calModeSelect) calModeSelect.value = quotaCfg.pricing_mode || "auto";
        if (calG5hInput) calG5hInput.value = String(quotaCfg.gemini_5h_cap_usd ?? 100);
        if (calGwkInput) calGwkInput.value = String(quotaCfg.gemini_weekly_cap_usd ?? 160);
        if (calCwkInput) {
          calCwkInput.value =
            quotaCfg.claude_weekly_cap_usd === null || quotaCfg.claude_weekly_cap_usd === undefined
              ? ""
              : String(quotaCfg.claude_weekly_cap_usd);
        }
      }
      renderCollapsedProjectsConfig(
        quotaCfg?.collapsed_projects ?? [],
        quotaCfg?.collapsed_nicknames ?? {},
        projList ?? [],
      );
      calDialog.showModal?.();
    }

    async function submitCalibration() {
      if (calErrorEl) {
        calErrorEl.hidden = true;
        calErrorEl.textContent = "";
      }
      const entries = [];
      for (const row of Array.from(calCollapsedListEl?.querySelectorAll(".usage-cal-proj-row") || [])) {
        const inputs = Array.from(row.querySelectorAll("input"));
        const cb = inputs.find((n) => n.dataset?.role === "proj-check");
        const nick = inputs.find((n) => n.dataset?.role === "proj-nickname");
        if (cb?.checked) {
          entries.push({ rule: cb.value, nickname: nick?.value ?? "" });
        }
      }
      for (const row of Array.from(calCustomRulesListEl?.querySelectorAll(".usage-cal-custom-row") || [])) {
        const inputs = Array.from(row.querySelectorAll("input"));
        const matchInput = inputs.find((n) => n.dataset?.role === "rule-match");
        const nickInput = inputs.find((n) => n.dataset?.role === "rule-nickname");
        const rule = matchInput?.value ?? "";
        if (rule.trim()) {
          entries.push({ rule, nickname: nickInput?.value ?? "" });
        }
      }

      const { collapsed_projects, collapsed_nicknames } = buildCollapsedConfig(entries);
      const payload = {
        pricing_mode: calModeSelect?.value || "auto",
        collapsed_projects,
        collapsed_nicknames,
      };
      const g5hRaw = calG5hInput?.value?.trim();
      const gwkRaw = calGwkInput?.value?.trim();
      const cwkRaw = calCwkInput?.value?.trim();
      if (g5hRaw) payload.gemini_5h_cap_usd = Number(g5hRaw);
      if (gwkRaw) payload.gemini_weekly_cap_usd = Number(gwkRaw);
      payload.claude_weekly_cap_usd = cwkRaw ? Number(cwkRaw) : null;

      try {
        const saved = await apiFetch("/api/usage/config", {
          method: "PUT",
          body: payload,
        });
        onConfigSaved(saved);
        calDialog?.close?.();
        showToast("Usage & quota configuration saved");
        if (isActiveView()) {
          await loadAll({ refreshLiveQuota: false });
        }
      } catch (err) {
        if (calErrorEl) {
          calErrorEl.hidden = false;
          calErrorEl.textContent = err.message;
        }
      }
    }

    function scheduleLivePollIfRefreshing() {
      if (livePollTimer !== null) {
        win.clearTimeout(livePollTimer);
        livePollTimer = null;
      }
      if (!liveQuota?.refreshing || livePollAttempts >= 8) {
        livePollAttempts = 0;
        return;
      }
      livePollAttempts += 1;
      livePollTimer = win.setTimeout(async () => {
        try {
          const lqResp = await apiFetch("/api/quota?refresh=0");
          const lq = lqResp?.raw || lqResp;
          liveQuota = lq;
          onLiveQuotaUpdated(lqResp);
          if (reconcileActiveLiveBucket()) {
            syncControlsFromState();
            void loadUsageOnly();
          } else {
            syncControlsFromState();
            renderChrome();
            renderActiveTab();
          }
          scheduleLivePollIfRefreshing();
        } catch {
          // ignore transient poll failure
        }
      }, 2500);
    }

    async function loadAll({ refreshLiveQuota = true } = {}) {
      inflight?.abort?.();
      const ctrl = typeof win.AbortController === "function" ? new win.AbortController() : null;
      inflight = ctrl;
      try {
        const qs = buildUsageQueryParams();
        const ovQs = new win.URLSearchParams({ group: state.group });
        if (state.device && state.device !== "all") ovQs.set("device", state.device);
        const [ov, us, lqResp] = await Promise.all([
          apiFetch(`/api/usage/overview?${ovQs.toString()}`, { signal: ctrl?.signal }),
          apiFetch(`/api/usage?${qs.toString()}`, { signal: ctrl?.signal }),
          apiFetch(`/api/quota?refresh=${refreshLiveQuota ? "1" : "0"}`, { signal: ctrl?.signal }).catch(() => null),
        ]);
        if (ctrl?.signal?.aborted) return;
        overview = ov;
        usage = us;
        if (lqResp) {
          liveQuota = lqResp.raw || lqResp;
          onLiveQuotaUpdated(lqResp);
          if (reconcileActiveLiveBucket()) {
            syncControlsFromState();
            void loadUsageOnly();
            scheduleLivePollIfRefreshing();
            return;
          }
          scheduleLivePollIfRefreshing();
        }
        showError(null);
        syncControlsFromState();
        renderChrome();
        renderActiveTab();
        if (announcerEl) {
          announcerEl.textContent = `Updated ${state.since} usage: ${us.summary.chats_total} chats, ${fmtCompactTokens(us.summary.total_tokens)} tokens.`;
        }
      } catch (err) {
        if (err?.name === "AbortError") return;
        showError(err.message);
      }
    }

    async function loadUsageOnly() {
      inflight?.abort?.();
      const ctrl = typeof win.AbortController === "function" ? new win.AbortController() : null;
      inflight = ctrl;
      try {
        const qs = buildUsageQueryParams();
        const ovQs = new win.URLSearchParams({ group: state.group });
        if (state.device && state.device !== "all") ovQs.set("device", state.device);
        const [ov, us, lqResp] = await Promise.all([
          apiFetch(`/api/usage/overview?${ovQs.toString()}`, { signal: ctrl?.signal }),
          apiFetch(`/api/usage?${qs.toString()}`, { signal: ctrl?.signal }),
          apiFetch("/api/quota?refresh=0", { signal: ctrl?.signal }).catch(() => null),
        ]);
        if (ctrl?.signal?.aborted) return;
        overview = ov;
        usage = us;
        if (lqResp) {
          liveQuota = lqResp.raw || lqResp;
          onLiveQuotaUpdated(lqResp);
        }
        showError(null);
        syncProjectSelectOptions();
        renderDeviceFilterBar();
        renderChrome();
        renderActiveTab();
      } catch (err) {
        if (err?.name === "AbortError") return;
        showError(err.message);
      }
    }

    async function syncLiveQuotaNow() {
      if (syncQuotaBtn) {
        syncQuotaBtn.disabled = true;
        syncQuotaBtn.classList.add("spinning");
      }
      if (syncQuotaLabel) syncQuotaLabel.textContent = "Syncing...";
      try {
        const prevActiveId = getActiveLiveBucketId();
        if (prevActiveId && !state.bucket) {
          state.bucket = prevActiveId;
        }
        const lqResp = await apiFetch("/api/quota/sync", { method: "POST" });
        liveQuota = lqResp?.raw || lqResp;
        onLiveQuotaUpdated(lqResp);
        if (lqResp?.error) showToast(lqResp.error);
        else showToast("Synced /quota");
        if (reconcileActiveLiveBucket()) {
          syncControlsFromState();
          await loadUsageOnly();
        }
        showError(null);
        syncControlsFromState();
        renderChrome();
        renderActiveTab();
      } catch (err) {
        showError(err.message);
      } finally {
        if (syncQuotaBtn) {
          syncQuotaBtn.disabled = false;
          syncQuotaBtn.classList.remove("spinning");
        }
        if (syncQuotaLabel) syncQuotaLabel.textContent = "Sync /quota";
      }
    }

    function setSince(since) {
      state.since = since;
      state.bucket = "";
      syncControlsFromState();
      syncUrl();
      void loadUsageOnly();
    }

    function setLiveBucket(bucket) {
      state.since = bucketQuerySince(bucket);
      state.bucket = bucket.id;
      syncControlsFromState();
      syncUrl();
      void loadUsageOnly();
    }

    function setExternalLiveQuota(lqResp) {
      if (!lqResp) return;
      liveQuota = lqResp.raw || lqResp;
      if (isActiveView()) {
        if (reconcileActiveLiveBucket()) {
          syncControlsFromState();
          void loadUsageOnly();
        } else {
          syncControlsFromState();
          renderChrome();
          renderActiveTab();
        }
      }
    }

    function activateTab(nextTab, { focus = false } = {}) {
      if (!VALID_TABS.has(nextTab)) return;
      const changed = nextTab !== state.tab;
      state.tab = nextTab;
      syncControlsFromState();
      if (focus) {
        const activeBtn = tabBtns.find((b) => b.dataset?.usageTab === nextTab);
        activeBtn?.focus?.();
      }
      if (!changed) return;
      syncUrl();
      renderActiveTab();
    }

    function bindEvents() {
      tabBtns.forEach((btn, idx) => {
        btn.addEventListener("click", () => {
          activateTab(btn.dataset?.usageTab);
        });
        btn.addEventListener("keydown", (e) => {
          if (!tabBtns.length) return;
          let nextIdx = null;
          if (e.key === "ArrowRight") nextIdx = (idx + 1) % tabBtns.length;
          else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + tabBtns.length) % tabBtns.length;
          else if (e.key === "Home") nextIdx = 0;
          else if (e.key === "End") nextIdx = tabBtns.length - 1;
          if (nextIdx === null) return;
          e.preventDefault();
          activateTab(tabBtns[nextIdx]?.dataset?.usageTab, { focus: true });
        });
      });

      for (const btn of presetBtns) {
        btn.addEventListener("click", () => {
          setSince(btn.dataset?.usageSince || "24h");
        });
      }

      for (const btn of liveBucketBtns) {
        btn.addEventListener("click", () => {
          const bid = btn.dataset?.liveBucket || "";
          const bucket = findLiveBucket(bid);
          if (bucket?.window_active) setLiveBucket(bucket);
        });
      }

      syncQuotaBtn?.addEventListener("click", () => void syncLiveQuotaNow());
      doc.getElementById("btn-usage-calibrate")?.addEventListener("click", () => void openCalibrationDialog());
      doc.getElementById("btn-usage-refresh")?.addEventListener("click", () => void loadAll());

      doc.getElementById("usage-custom-since-form")?.addEventListener("submit", (e) => {
        e.preventDefault();
        const raw = customSinceInput?.value?.trim() || "";
        if (raw) {
          setSince(raw);
        } else if (datetimePicker?.value) {
          setSince(datetimePicker.value);
        }
      });

      datetimePicker?.addEventListener("change", () => {
        if (datetimePicker.value) {
          if (customSinceInput) customSinceInput.value = datetimePicker.value;
          setSince(datetimePicker.value);
        }
      });

      searchInput?.addEventListener("input", () => {
        state.q = searchInput.value;
        syncUrl();
        if (searchTimer !== null) win.clearTimeout(searchTimer);
        searchTimer = win.setTimeout(() => void loadUsageOnly(), 180);
      });

      projectSelect?.addEventListener("change", () => {
        state.project = projectSelect.value || "all";
        syncUrl();
        void loadUsageOnly();
      });

      poolSelect?.addEventListener("change", () => {
        state.pool = VALID_POOLS.has(poolSelect.value) ? poolSelect.value : "all";
        syncUrl();
        void loadUsageOnly();
      });

      for (const btn of groupBtns) {
        btn.addEventListener("click", () => {
          const g = btn.dataset?.usageGroup === "flat" ? "flat" : "grouped";
          if (g === state.group) return;
          state.group = g;
          syncControlsFromState();
          syncUrl();
          void loadAll({ refreshLiveQuota: false });
        });
      }

      autoRefreshToggle?.addEventListener("change", () => {
        state.autoRefresh = Boolean(autoRefreshToggle.checked);
        if (autoTimer !== null) {
          win.clearInterval(autoTimer);
          autoTimer = null;
        }
        if (state.autoRefresh) {
          autoTimer = win.setInterval(() => {
            if (isActiveView()) void loadAll({ refreshLiveQuota: false });
          }, 30_000);
        }
      });

      doc.getElementById("btn-close-usage-chat-dialog")?.addEventListener("click", () => {
        chatDialog?.close?.();
      });
      chatDialogOpenBtn?.addEventListener("click", () => {
        const cid = activeDetailCid;
        chatDialog?.close?.();
        if (cid) onOpenChat(cid);
      });

      doc.getElementById("btn-close-usage-calibrate")?.addEventListener("click", () => {
        calDialog?.close?.();
      });
      doc.getElementById("btn-cancel-usage-calibrate")?.addEventListener("click", () => {
        calDialog?.close?.();
      });
      doc.getElementById("btn-usage-add-collapse-rule")?.addEventListener("click", () => {
        if (!calCustomRulesListEl) return;
        const row = createCustomCollapseRow("", "");
        calCustomRulesListEl.appendChild(row);
        const matchInput = Array.from(row.querySelectorAll("input")).find((n) => n.dataset?.role === "rule-match");
        matchInput?.focus?.();
      });
      calForm?.addEventListener("submit", (e) => {
        e.preventDefault();
        void submitCalibration();
      });

      doc.addEventListener("keydown", (e) => {
        if (!isActiveView()) return;
        if (chatDialog?.open || calDialog?.open) return;
        const target = e.target;
        const tag = target?.tagName || "";
        const inEditable =
          tag === "INPUT" ||
          tag === "TEXTAREA" ||
          tag === "SELECT" ||
          Boolean(target?.isContentEditable);
        if (inEditable || e.metaKey || e.ctrlKey || e.altKey) return;

        if (e.key === "/") {
          e.preventDefault();
          searchInput?.focus?.();
          searchInput?.select?.();
        } else if (e.key === "r") {
          e.preventDefault();
          void loadAll();
        } else if (e.key >= "1" && e.key <= "5") {
          const idx = Number(e.key) - 1;
          setSince(PRESETS[idx]);
        }
      });

      doc.addEventListener("visibilitychange", () => {
        if (!doc.hidden && isActiveView()) renderScanStatus();
      });

      clockInterval = win.setInterval(() => {
        if (!doc.hidden && isActiveView()) renderScanStatus();
      }, 1000);

      installDialogBackdropFallback(win, doc);
    }

    bindEvents();

    return {
      getState: () => ({ ...state }),
      activate({ force = false } = {}) {
        if (!initializedUrl) readUrlState();
        syncControlsFromState();
        syncUrl();
        if (force || !usage) {
          return loadAll({ refreshLiveQuota: true });
        }
        renderChrome();
        renderActiveTab();
        return loadAll({ refreshLiveQuota: false });
      },
      refresh: () => loadAll({ refreshLiveQuota: true }),
      clearUsageUrl,
      openChatDetail,
      openCalibrationDialog,
      setExternalLiveQuota,
      destroy() {
        if (autoTimer !== null) win.clearInterval(autoTimer);
        if (clockInterval !== null) win.clearInterval(clockInterval);
        if (livePollTimer !== null) win.clearTimeout(livePollTimer);
        if (searchTimer !== null) win.clearTimeout(searchTimer);
      },
    };
  }

  globalScope.AgyUsage = {
    PRESETS,
    fmtInt,
    fmtCompactTokens,
    fmtUsd,
    fmtPct,
    fmtLocalTime,
    fmtRelativeAgo,
    fmtDurationSeconds,
    toDatetimeLocalValue,
    isRelativeWindow,
    splitModelEffort,
    effortSortRank,
    dedupeBaseModels,
    groupModelsForBreakdown,
    sortChatModelBreakdown,
    groupStepsForTimeline,
    buildCollapsedConfig,
    bucketQuerySince,
    resolveActiveLiveBucketId,
    renderBurnHistogram,
    createUsageController,
  };
})(typeof globalThis !== "undefined" ? globalThis : window);
