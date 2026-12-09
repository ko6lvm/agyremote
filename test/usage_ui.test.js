import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const ROOT_DIR = path.resolve(import.meta.dirname, "..");
const plain = (v) => JSON.parse(JSON.stringify(v));

function createMockUsageEnv(initialSearch = "") {
  const html = fs.readFileSync(path.join(ROOT_DIR, "public/index.html"), "utf8");
  const usageJs = fs.readFileSync(path.join(ROOT_DIR, "public/usage_ui.js"), "utf8");

  const listenersDoc = new Map();
  const store = new Map();

  function wireParent(parent, nodes, refNode = null) {
    let idx = refNode ? parent.childNodes.indexOf(refNode) : parent.childNodes.length;
    if (idx < 0) idx = parent.childNodes.length;
    const flat = [];
    for (const n of nodes) {
      if (!n) continue;
      if (n.nodeType === 11) {
        flat.push(...(n.childNodes || []));
        n.childNodes = [];
      } else {
        flat.push(n);
      }
    }
    for (const n of flat) {
      if (n.parentNode) n.remove();
      n.parentNode = parent;
    }
    parent.childNodes.splice(idx, 0, ...flat);
    syncChildElements(parent);
    return flat[0] || null;
  }

  function syncChildElements(node) {
    node.children = (node.childNodes || []).filter((c) => c.nodeType === 1);
    node.childElementCount = node.children.length;
  }

  function makeText(s, parent = null) {
    return {
      nodeType: 3,
      parentNode: parent,
      data: String(s),
      get textContent() {
        return this.data;
      },
      set textContent(v) {
        this.data = String(v);
      },
      remove() {
        if (!this.parentNode) return;
        const arr = this.parentNode.childNodes;
        const i = arr.indexOf(this);
        if (i >= 0) arr.splice(i, 1);
        syncChildElements(this.parentNode);
        this.parentNode = null;
      },
    };
  }

  function makeEl(tag = "DIV", id = "", classListInit = [], { isSvg = false } = {}) {
    const attrs = new Map();
    const classes = new Set(classListInit);
    const setClassString = (v) => {
      classes.clear();
      String(v || "")
        .split(/\s+/)
        .filter(Boolean)
        .forEach((x) => classes.add(x));
    };
    const listeners = new Map();
    const el = {
      nodeType: 1,
      id,
      tagName: String(tag).toUpperCase(),
      dataset: {},
      style: {},
      hidden: false,
      disabled: false,
      open: false,
      value: "",
      checked: false,
      type: "",
      href: "",
      tabIndex: 0,
      parentNode: null,
      childNodes: [],
      children: [],
      childElementCount: 0,
      classList: {
        add(...xs) {
          xs.forEach((x) => classes.add(x));
        },
        remove(...xs) {
          xs.forEach((x) => classes.delete(x));
        },
        toggle(x, force) {
          const on = force === undefined ? !classes.has(x) : Boolean(force);
          if (on) classes.add(x);
          else classes.delete(x);
        },
        contains(x) {
          return classes.has(x);
        },
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      dispatchEvent(ev) {
        const event = { target: el, preventDefault() {}, ...ev };
        for (const fn of listeners.get(ev.type) || []) fn(event);
      },
      click() {
        el.dispatchEvent({ type: "click" });
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
        if (k === "class") setClassString(v);
      },
      getAttribute(k) {
        return attrs.get(k) ?? null;
      },
      removeAttribute(k) {
        attrs.delete(k);
      },
      hasAttribute(k) {
        return attrs.has(k);
      },
      append(...nodes) {
        wireParent(el, nodes);
      },
      prepend(...nodes) {
        const ref = el.childNodes[0] || null;
        wireParent(el, nodes, ref);
      },
      appendChild(c) {
        wireParent(el, [c]);
        return c;
      },
      replaceChildren(...nodes) {
        el.childNodes = [];
        wireParent(el, nodes);
      },
      remove() {
        if (!el.parentNode) return;
        const arr = el.parentNode.childNodes;
        const i = arr.indexOf(el);
        if (i >= 0) arr.splice(i, 1);
        syncChildElements(el.parentNode);
        el.parentNode = null;
      },
      focus() {},
      select() {},
      showModal() {
        el.open = true;
      },
      close() {
        el.open = false;
      },
      showPopover() {},
      hidePopover() {},
      querySelector(sel) {
        return el.querySelectorAll(sel)[0] || null;
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.childNodes || []) {
            if (c.nodeType === 1) {
              if (
                (sel.startsWith(".") && c.classList.contains(sel.slice(1))) ||
                (!sel.startsWith(".") && c.tagName.toLowerCase() === sel.toLowerCase())
              ) {
                out.push(c);
              }
              walk(c);
            }
          }
        };
        walk(el);
        return out;
      },
    };
    Object.defineProperties(el, {
      className: isSvg
        ? {
            enumerable: true,
            get() {
              const val = [...classes].join(" ");
              return { baseVal: val, animVal: val };
            },
          }
        : {
            enumerable: true,
            get() {
              return [...classes].join(" ");
            },
            set(v) {
              setClassString(v);
            },
          },
      textContent: {
        enumerable: true,
        get() {
          return (el.childNodes || [])
            .map((c) => (c.nodeType === 3 ? c.data : c.textContent))
            .join("");
        },
        set(v) {
          const s = String(v ?? "");
          el.childNodes = s ? [makeText(s, el)] : [];
          syncChildElements(el);
        },
      },
    });
    return el;
  }

  const elementsById = new Map();
  const byClass = {
    "usage-tab-btn": [],
    "usage-preset-btn": [],
    "usage-group-btn": [],
  };

  for (const m of html.matchAll(/\bid="([^"]+)"/g)) {
    elementsById.set(m[1], makeEl("DIV", m[1]));
  }
  for (const [tab, sel] of [
    ["overview", "true"],
    ["models", "false"],
    ["export", "false"],
  ]) {
    const id = `usage-tab-${tab}`;
    const b = makeEl("BUTTON", id, ["usage-tab-btn"]);
    b.dataset.usageTab = tab;
    b.setAttribute("aria-selected", sel);
    elementsById.set(id, b);
    byClass["usage-tab-btn"].push(b);
  }
  for (const s of ["30m", "1h", "5h", "24h", "7d"]) {
    const b = makeEl("BUTTON", "", ["usage-preset-btn"]);
    b.dataset.usageSince = s;
    b.setAttribute("aria-pressed", String(s === "24h"));
    byClass["usage-preset-btn"].push(b);
  }
  for (const g of ["grouped", "flat"]) {
    const b = makeEl("BUTTON", "", ["usage-group-btn"]);
    b.dataset.usageGroup = g;
    byClass["usage-group-btn"].push(b);
  }

  let historyUrl = initialSearch ? `/${initialSearch}` : "/";
  const timers = [];
  const docBody = makeEl("BODY", "body");
  let execCopyCount = 0;
  const win = {
    document: {
      hidden: false,
      body: docBody,
      getElementById: (id) => elementsById.get(id) || null,
      querySelectorAll: (sel) => {
        if (sel.startsWith(".") && byClass[sel.slice(1)]) {
          return byClass[sel.slice(1)];
        }
        return [];
      },
      createElement: (tag) => makeEl(tag),
      createElementNS: (_ns, tag) => makeEl(tag, "", [], { isSvg: true }),
      createTextNode: (t) => makeText(t),
      createDocumentFragment: () => Object.assign(makeEl("#FRAG"), { nodeType: 11 }),
      execCommand(cmd) {
        if (cmd === "copy") {
          execCopyCount += 1;
          return true;
        }
        return false;
      },
      addEventListener(t, fn) {
        if (!listenersDoc.has(t)) listenersDoc.set(t, []);
        listenersDoc.get(t).push(fn);
      },
    },
    location: {
      origin: "http://127.0.0.1:5003",
      pathname: "/",
      get search() {
        const idx = historyUrl.indexOf("?");
        return idx >= 0 ? historyUrl.slice(idx) : "";
      },
    },
    history: {
      replaceState(_st, _title, nextUrl) {
        historyUrl = String(nextUrl || "/");
      },
    },
    navigator: {
      clipboard: {
        writes: [],
        async writeText(text) {
          this.writes.push(String(text));
        },
      },
    },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
    },
    URLSearchParams,
    AbortController,
    HTMLDialogElement: function HTMLDialogElement() {},
    setTimeout: (fn, ms) => {
      if (ms > 50) return 0;
      const id = setTimeout(fn, ms);
      timers.push(id);
      return id;
    },
    clearTimeout: (id) => clearTimeout(id),
    setInterval: () => 0,
    clearInterval() {},
    dispatchDocEvent(type, ev) {
      for (const fn of listenersDoc.get(type) || []) fn(ev);
    },
  };
  win.HTMLDialogElement.prototype = { closedBy: "any" };
  win.window = win;
  win.globalThis = win;

  vm.runInNewContext(usageJs, win, { filename: "public/usage_ui.js" });

  return {
    AgyUsage: win.AgyUsage,
    win,
    elementsById,
    byClass,
    getHistoryUrl: () => historyUrl,
    getExecCopyCount: () => execCopyCount,
    cleanup() {
      for (const id of timers) clearTimeout(id);
    },
  };
}

test("AgyUsage pure formatters, effort splitting, model grouping, and timeline collapsing", () => {
  const env = createMockUsageEnv();
  try {
    const {
      fmtCompactTokens,
      fmtUsd,
      fmtDurationSeconds,
      splitModelEffort,
      groupModelsForBreakdown,
      sortChatModelBreakdown,
      groupStepsForTimeline,
      buildCollapsedConfig,
      resolveActiveLiveBucketId,
    } = env.AgyUsage;

    assert.equal(fmtCompactTokens(1_500_000_000), "1.50B");
    assert.equal(fmtCompactTokens(2_450_000), "2.45M");
    assert.equal(fmtCompactTokens(12_340), "12.3k");
    assert.equal(fmtCompactTokens(950), "950");
    assert.equal(fmtUsd(0.0042), "$0.0042");
    assert.equal(fmtUsd(12.345), "$12.35");
    assert.equal(fmtDurationSeconds(45), "<1m");
    assert.equal(fmtDurationSeconds(3665), "1h 1m");

    assert.deepEqual(plain(splitModelEffort("gemini-4-neon-xhigh")), {
      baseModel: "gemini-4-neon",
      effort: "xhigh",
    });
    assert.deepEqual(plain(splitModelEffort("gemini-pro-orchestrator-low")), {
      baseModel: "gemini-pro-orchestrator-low",
      effort: null,
    });

    const grouped = groupModelsForBreakdown([
      {
        model: "gemini-4-neon-high",
        family: "Gemini 4 Neon",
        pool: "gemini",
        priced: true,
        calls: 2,
        input_tokens: 100,
        cache_read_tokens: 200,
        output_tokens: 10,
        total_tokens: 310,
        cost_usd: 1.5,
      },
      {
        model: "gemini-4-neon-low",
        family: "Gemini 4 Neon",
        pool: "gemini",
        priced: true,
        calls: 1,
        input_tokens: 50,
        cache_read_tokens: 0,
        output_tokens: 5,
        total_tokens: 55,
        cost_usd: 0.25,
      },
    ]);
    assert.equal(grouped.length, 1);
    assert.equal(grouped[0].hasEffortTiers, true);
    assert.deepEqual(
      plain(grouped[0].children.map((c) => c.model)),
      ["gemini-4-neon-low", "gemini-4-neon-high"],
    );
    assert.deepEqual(
      plain(sortChatModelBreakdown(grouped[0].children).map((c) => c.model)),
      ["gemini-4-neon-low", "gemini-4-neon-high"],
    );

    const timeline = groupStepsForTimeline([
      {
        model: "gemini-4-neon",
        type: "PLANNER_RESPONSE",
        switched_from: null,
        step_index: 2,
        ts: "2026-11-29T10:02:00Z",
        input_tokens: 10,
        cache_read_tokens: 5,
        output_tokens: 2,
        cost_usd: 0.1,
      },
      {
        model: "gemini-4-neon",
        type: "PLANNER_RESPONSE",
        switched_from: null,
        step_index: 1,
        ts: "2026-11-29T10:01:00Z",
        input_tokens: 20,
        cache_read_tokens: 5,
        output_tokens: 3,
        cost_usd: 0.2,
      },
      {
        model: "gemini-4-carbon",
        type: "PLANNER_RESPONSE",
        switched_from: "gemini-4-neon",
        step_index: 0,
        ts: "2026-11-29T10:00:00Z",
        input_tokens: 30,
        cache_read_tokens: 0,
        output_tokens: 4,
        cost_usd: 0.3,
      },
    ]);
    assert.equal(timeline[0].kind, "group");
    assert.equal(timeline[0].steps.length, 2);
    assert.equal(timeline[1].kind, "single");

    const collapsed = buildCollapsedConfig([
      { rule: "  proj-a ", nickname: " Alpha " },
      { rule: "PROJ-A", nickname: "" },
      { rule: "Review:", nickname: "Reviews" },
    ]);
    assert.deepEqual(plain(collapsed), {
      collapsed_projects: ["proj-a", "Review:"],
      collapsed_nicknames: { "proj-a": "Alpha", "Review:": "Reviews" },
    });

    assert.equal(
      resolveActiveLiveBucketId(
        [
          { id: "gemini-5h", window_start: "2026-11-29T05:00:00Z", query_since: "2026-11-29T04:55:00Z", window_active: true },
        ],
        "2026-11-29T04:55:00Z",
        "",
      ),
      "gemini-5h",
    );
  } finally {
    env.cleanup();
  }
});

test("AgyUsage renderBurnHistogram renders SVG bars, interactive readout, and active bucket table", () => {
  const env = createMockUsageEnv();
  try {
    const fig = env.AgyUsage.renderBurnHistogram(
      [
        {
          label: "10:00",
          start: "2026-11-29T10:00:00Z",
          end: "2026-11-29T11:00:00Z",
          calls: 3,
          input_tokens: 1000,
          cache_read_tokens: 5000,
          output_tokens: 400,
          total_tokens: 6400,
          gemini_cost: 1.25,
          claude_cost: 0.75,
        },
        {
          label: "11:00",
          start: "2026-11-29T11:00:00Z",
          end: "2026-11-29T12:00:00Z",
          calls: 0,
          input_tokens: 0,
          cache_read_tokens: 0,
          output_tokens: 0,
          total_tokens: 0,
          gemini_cost: 0,
          claude_cost: 0,
        },
      ],
      "24h",
      env.win.document,
    );

    const svg = fig.querySelector("svg");
    assert.ok(svg);
    assert.ok(fig.querySelectorAll("rect").some((r) => r.getAttribute("fill") === "var(--claude)"));
    const chartWrap = fig.querySelector(".usage-histogram-chart-wrap");
    assert.ok(chartWrap);
    assert.equal(chartWrap.getAttribute("role"), "region");
    assert.equal(chartWrap.tabIndex, 0);
    assert.equal(chartWrap.hidden, false);
    assert.equal(fig.querySelectorAll(".usage-bucket-details").length, 0);

    const viewBtns = fig.querySelectorAll(".usage-hist-view-btn");
    assert.equal(viewBtns.length, 2);
    assert.equal(viewBtns[0].dataset.histView, "chart");
    assert.equal(viewBtns[0].getAttribute("aria-pressed"), "true");
    assert.equal(viewBtns[1].dataset.histView, "table");
    assert.equal(viewBtns[1].getAttribute("aria-pressed"), "false");

    const readout = fig.querySelector(".usage-histogram-readout");
    const tablePanel = fig.querySelector(".usage-bucket-panel");
    assert.ok(tablePanel);
    assert.equal(tablePanel.hidden, true);

    const barGroups = fig.querySelectorAll(".usage-histogram-bar-group");
    assert.equal(barGroups.length, 2);
    barGroups[0].dispatchEvent({ type: "click" });
    assert.equal(barGroups[0].classList.contains("is-selected"), true);
    assert.equal(barGroups[0].getAttribute("aria-pressed"), "true");
    assert.ok(readout.textContent.includes("3 calls"));
    assert.ok(readout.textContent.includes("Gemini $1.25"));
    barGroups[1].dispatchEvent({ type: "keydown", key: "Enter" });
    assert.equal(barGroups[1].classList.contains("is-selected"), true);
    assert.equal(barGroups[0].classList.contains("is-selected"), false);
    assert.equal(barGroups[0].getAttribute("aria-pressed"), "false");

    viewBtns[1].click();
    assert.equal(chartWrap.hidden, true);
    assert.equal(readout.hidden, true);
    assert.equal(tablePanel.hidden, false);
    assert.equal(viewBtns[1].getAttribute("aria-pressed"), "true");
    assert.equal(viewBtns[0].getAttribute("aria-pressed"), "false");

    viewBtns[0].click();
    assert.equal(chartWrap.hidden, false);
    assert.equal(readout.hidden, false);
    assert.equal(tablePanel.hidden, true);

    const bucketWrap = fig.querySelector(".usage-bucket-table-wrap");
    assert.ok(bucketWrap);
    assert.equal(bucketWrap.getAttribute("role"), "region");
    assert.equal(bucketWrap.tabIndex, 0);
    const tableRows = fig.querySelectorAll("tbody")[0].querySelectorAll("tr");
    assert.equal(tableRows.length, 1);

    // 24-bucket X-axis tick spacing guarantees non-overlapping axis labels
    const hourly24 = Array.from({ length: 24 }, (_, idx) => {
      const hh = String(idx).padStart(2, "0");
      return {
        label: `12-07 ${hh}:04`,
        start: `2026-12-07T${hh}:04:00Z`,
        end: `2026-12-07T${String((idx + 1) % 24).padStart(2, "0")}:04:00Z`,
        calls: idx % 3 === 0 ? 2 : 0,
        input_tokens: 1000,
        cache_read_tokens: 0,
        output_tokens: 200,
        total_tokens: 1200,
        gemini_cost: idx % 3 === 0 ? 0.5 : 0,
        claude_cost: 0,
      };
    });
    const fig24 = env.AgyUsage.renderBurnHistogram(hourly24, "24h", env.win.document);
    const xTicks = fig24.querySelectorAll(".usage-histogram-xtick").map((t) => Number(t.getAttribute("x")));
    assert.ok(xTicks.length >= 4 && xTicks.length <= 10);
    for (let i = 1; i < xTicks.length; i++) {
      assert.ok(xTicks[i] - xTicks[i - 1] >= 72, `Expected non-overlapping X ticks (${xTicks[i - 1]} -> ${xTicks[i]})`);
    }

    // Token-scale fallback when all costs are zero
    const tokFig = env.AgyUsage.renderBurnHistogram(
      [
        {
          label: "12:00",
          start: "2026-11-29T12:00:00Z",
          end: "2026-11-29T13:00:00Z",
          calls: 1,
          input_tokens: 500,
          cache_read_tokens: 0,
          output_tokens: 100,
          total_tokens: 600,
          gemini_cost: 0,
          claude_cost: 0,
        },
      ],
      "1h",
      env.win.document,
    );
    assert.equal(tokFig.querySelectorAll("rect").length, 2);
  } finally {
    env.cleanup();
  }
});

test("AgyUsage createUsageController drives Overview, Models & Rates, Export, Detail, and Calibration dialogs", async () => {
  const env = createMockUsageEnv("?view=usage&since=24h");
  try {
    let active = true;
    const openedChats = [];
    const savedConfigs = [];
    const fetchLog = [];

    const mockOverview = {
      windows: {
        "30m": { chats_total: 1, calls: 2, total_tokens: 1000, total_cost_usd: 0.25, total_cost_excl_cache_usd: 0.2 },
        "24h": { chats_total: 2, calls: 5, total_tokens: 15000, total_cost_usd: 4.5, total_cost_excl_cache_usd: 3.1, gemini_cost_usd: 3.0, claude_cost_usd: 1.5, gemini_cost_excl_cache_usd: 2.1, claude_cost_excl_cache_usd: 1.0 },
      },
      quota: { pricing_mode: "auto", gemini_5h_cap_usd: 100, gemini_weekly_cap_usd: 160, claude_weekly_cap_usd: null, collapsed_projects: [], collapsed_nicknames: {} },
      scan: { transcript_count: 12, scan_ms: 4, scanned_at: "2026-11-29T12:00:00Z" },
    };

    const mockUsage = {
      window: { since: "24h", until: null, cutoff: "2026-11-28T12:00:00Z", upper: "2026-11-29T12:00:00Z" },
      summary: {
        chats_total: 2,
        chats_partial: 1,
        chats_new: 1,
        calls: 5,
        input_tokens: 10000,
        cache_read_tokens: 4000,
        output_tokens: 1000,
        total_tokens: 15000,
        cache_hit_ratio: 0.2857,
        gemini_cost_usd: 3.0,
        claude_cost_usd: 1.5,
        total_cost_usd: 4.5,
        gemini_cost_excl_cache_usd: 2.1,
        claude_cost_excl_cache_usd: 1.0,
        total_cost_excl_cache_usd: 3.1,
        gemini_tokens: 10000,
        claude_tokens: 5000,
        untagged_tokens: 0,
        unpriced_tokens: 0,
        switch_count: 1,
        switch_re_uncached_tokens: 400,
        switch_penalty_usd: 0.05,
        auto_switch_count: 1,
        auto_switch_re_uncached_tokens: 200,
        auto_switch_penalty_usd: 0.02,
        rewind_count: 1,
        rewind_re_uncached_tokens: 300,
        rewind_penalty_usd: 0.03,
      },
      quota: {
        pricing_mode: "auto",
        gemini_5h_cap_usd: 100,
        gemini_weekly_cap_usd: 160,
        claude_weekly_cap_usd: null,
        collapsed_projects: ["LegacyOps"],
        collapsed_nicknames: { LegacyOps: "Legacy" },
      },
      projects: [
        { id: "proj-agy", name: "agyremote", collapsed: false, transcript_count: 5 },
        { id: "proj-leg", name: "LegacyOps", collapsed: true, transcript_count: 2 },
      ],
      chats: [
        {
          cid: "chat-uuid-1234",
          title: "Phase 2 Build",
          project_id: "proj-agy",
          project_name: "agyremote",
          is_collapsed_project: false,
          status: "PARTIAL",
          calls_in_window: 4,
          calls_total: 6,
          input_tokens: 8000,
          cache_read_tokens: 3000,
          output_tokens: 800,
          total_tokens: 11800,
          gemini_cost: 3.0,
          claude_cost: 1.2,
          total_cost: 4.2,
          switch_count: 1,
          switch_penalty_usd: 0.05,
          auto_switch_count: 1,
          auto_switch_penalty_usd: 0.02,
          rewind_count: 1,
          rewind_penalty_usd: 0.03,
          models: ["gemini-4-neon-high", "claude-opus-5-5-high"],
          model_breakdown: [
            { model: "gemini-4-neon-high", family: "Gemini 4 Neon", pool: "gemini", priced: true, calls: 3, input_tokens: 6000, cache_read_tokens: 2000, output_tokens: 500, total_tokens: 8500, cost_usd: 3.0 },
            { model: "claude-opus-5-5-high", family: "Claude Opus 5.5", pool: "claude", priced: true, calls: 1, input_tokens: 2000, cache_read_tokens: 1000, output_tokens: 300, total_tokens: 3300, cost_usd: 1.2 },
          ],
          last_active: "2026-11-29T11:55:00Z",
          first_ts: "2026-11-28T10:00:00Z",
          subagent_count: 0,
        },
      ],
      models: [
        { model: "gemini-4-neon-high", family: "Gemini 4 Neon", pool: "gemini", priced: true, calls: 3, input_tokens: 6000, cache_read_tokens: 2000, output_tokens: 500, total_tokens: 8500, cost_usd: 3.0 },
        { model: "gemini-4-neon-low", family: "Gemini 4 Neon", pool: "gemini", priced: true, calls: 1, input_tokens: 2000, cache_read_tokens: 1000, output_tokens: 300, total_tokens: 3300, cost_usd: 1.2 },
        { model: "experimental-unpriced", family: "Experimental", pool: "gemini", priced: false, calls: 1, input_tokens: 100, cache_read_tokens: 0, output_tokens: 20, total_tokens: 120, cost_usd: 0 },
      ],
      buckets: [
        { label: "11:00", start: "2026-11-29T11:00:00Z", end: "2026-11-29T12:00:00Z", calls: 4, input_tokens: 8000, cache_read_tokens: 3000, output_tokens: 800, total_tokens: 11800, gemini_cost: 3.0, claude_cost: 1.2 },
      ],
      rate_cards: [
        { family: "Gemini 4 Neon", pool: "gemini", input_per_m: 1.25, cache_read_per_m: 0.125, output_per_m: 10, schedule_note: "intro" },
      ],
      scan: { transcript_count: 12, scan_ms: 4, scanned_at: "2026-11-29T12:00:00Z" },
    };

    const mockLiveRaw = {
      available: true,
      refreshing: false,
      fetched_at: "2026-11-29T11:59:00Z",
      source: "agy",
      buckets: [
        {
          id: "gemini-5h",
          pool: "gemini",
          name: "Gemini 5h",
          window_active: true,
          window_start: "2026-11-29T07:00:00Z",
          query_since: "2026-11-29T06:55:00Z",
          reset_time: "2026-11-29T14:00:00Z",
          used_fraction: 0.2,
          burned_usd: 3.0,
          burned_excl_cache_usd: 2.1,
          implied_cap_usd: 15.0,
          implied_cap_excl_cache_usd: 10.5,
          implied_cap_standard_usd: 22.0,
        },
      ],
    };

    const controller = env.AgyUsage.createUsageController({
      window: env.win,
      document: env.win.document,
      storage: env.win.localStorage,
      isActiveView: () => active,
      onOpenChat: (cid) => openedChats.push(cid),
      onConfigSaved: (cfg) => savedConfigs.push(cfg),
      apiFetch: async (url, init = {}) => {
        fetchLog.push({ url, method: init.method || "GET", body: init.body });
        if (url.startsWith("/api/usage/overview")) return mockOverview;
        if (url.startsWith("/api/usage/chats/")) {
          return {
            cid: "chat-uuid-1234",
            title: "Phase 2 Build",
            project_name: "agyremote",
            is_collapsed_project: false,
            first_ts: "2026-11-28T10:00:00Z",
            window: mockUsage.window,
            in_window: {
              ...mockUsage.summary,
              switch_count: 1,
              switch_penalty_usd: 0.05,
              auto_switch_count: 1,
              auto_switch_penalty_usd: 0.02,
              rewind_count: 1,
              rewind_penalty_usd: 0.03,
            },
            all_time: mockUsage.summary,
            excluded_steps_before: 2,
            models: mockUsage.models,
            steps: [
              {
                cid: "chat-uuid-1234",
                is_subagent: false,
                step_index: 3,
                type: "PLANNER_RESPONSE",
                ts: "2026-11-29T11:55:00Z",
                model: "claude-opus-5-5-high",
                input_tokens: 2000,
                cache_read_tokens: 1000,
                output_tokens: 300,
                cost_usd: 1.2,
                switched_from: "gemini-4-neon-high",
                auto_switch: false,
                re_uncached_tokens: 400,
                switch_penalty_usd: 0.05,
                rewound_from_step: null,
              },
            ],
            steps_truncated: false,
          };
        }
        if (url === "/api/usage/config" && init.method === "PUT") {
          return { ...mockUsage.quota, ...init.body };
        }
        if (url.startsWith("/api/usage")) return mockUsage;
        if (url.startsWith("/api/quota")) return { available: true, raw: mockLiveRaw };
        return {};
      },
    });

    await controller.activate();

    const contentEl = env.elementsById.get("usage-tab-content");
    assert.equal(contentEl.querySelectorAll(".usage-window-strip").length, 0);
    assert.equal(contentEl.querySelectorAll(".usage-quota-grid").length, 1);
    const overviewChildren = contentEl.children;
    const quotaIdx = overviewChildren.findIndex((c) => c.classList.contains("usage-quota-grid"));
    const summaryIdx = overviewChildren.findIndex((c) => c.classList.contains("usage-summary-grid"));
    assert.ok(quotaIdx >= 0 && summaryIdx > quotaIdx, "Quota hero grid must lead Overview before KPI tiles");

    // Compact Per-Chat formatting: compact tokens with exact title tooltips, compact Switch/Auto/Rewind pills, and zero raw UUID hints
    const overviewTbodies = contentEl.querySelectorAll("tbody");
    const chatTable = overviewTbodies[overviewTbodies.length - 1];
    const chatParentRow = chatTable.querySelectorAll("tr")[0];
    const eventPills = chatParentRow.querySelectorAll(".usage-event-pill");
    assert.ok(eventPills.some((p) => p.textContent === "Switch 1"));
    assert.ok(eventPills.some((p) => p.textContent === "Auto 1"));
    assert.ok(eventPills.some((p) => p.textContent === "Rewind 1"));
    const chatMetaEl = chatParentRow.querySelector(".usage-chat-meta");
    assert.equal(chatMetaEl.textContent.includes("chat-uui"), false);
    const chatCells = chatParentRow.querySelectorAll("td");
    assert.equal(chatCells[2].textContent, "8,000");
    assert.equal(chatCells[2].title, "8,000 input tokens");
    assert.equal(chatCells[3].textContent, "3,000");
    assert.equal(chatCells[3].title, "3,000 cache-read tokens");
    assert.equal(chatCells[4].textContent, "800");
    assert.equal(chatCells[5].textContent, "11.8k");
    assert.ok(chatParentRow.querySelector(".usage-cost-split-bar"));
    assert.equal(env.elementsById.get("usage-filters-row").hidden, false);
    assert.equal(env.elementsById.get("usage-search-box").hidden, false);
    assert.equal(env.elementsById.get("usage-group-toggle").hidden, false);
    assert.equal(contentEl.querySelectorAll("table").every((t) => !t.classList.contains("mono")), true);
    assert.equal(contentEl.querySelectorAll(".usage-chat-models-hint").every((m) => !m.classList.contains("mono")), true);
    const overviewNums = contentEl.querySelectorAll(".usage-num");
    assert.ok(overviewNums.length >= 6);
    assert.equal(overviewNums.every((n) => !n.classList.contains("mono") && n.classList.contains("tabular")), true);
    assert.equal(contentEl.querySelectorAll(".usage-quota-sub").length, 0);
    const firstRowMeta = contentEl.querySelectorAll(".usage-quota-row-meta")[0];
    assert.ok(firstRowMeta && firstRowMeta.textContent.includes("$3.00") && firstRowMeta.textContent.includes("cap"));

    // Clicking live quota row filters via loadUsageOnly() without refetching /api/usage/overview or /api/quota
    const fetchCountBeforeFilter = fetchLog.length;
    const quotaRows = contentEl.querySelectorAll(".usage-quota-row");
    assert.ok(quotaRows.length >= 1);
    quotaRows[0].click();
    await new Promise((r) => setTimeout(r, 15));
    const filterFetches = fetchLog.slice(fetchCountBeforeFilter);
    assert.ok(filterFetches.some((x) => x.url.startsWith("/api/usage?")));
    assert.equal(filterFetches.some((x) => x.url.startsWith("/api/usage/overview") || x.url.startsWith("/api/quota")), false);
    assert.equal(env.elementsById.get("usage-active-window-chip").hidden, false);
    assert.equal(env.elementsById.get("usage-active-window-label").textContent, "Gemini 5h");
    env.elementsById.get("btn-usage-clear-window").click();
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(controller.getState().since, "24h");
    assert.equal(env.elementsById.get("usage-active-window-chip").hidden, true);

    // Check aria-sort is set ONLY on the sorted column header
    const ths = contentEl.querySelectorAll("th");
    const sortedThs = ths.filter((th) => th.hasAttribute("aria-sort"));
    assert.equal(sortedThs.length, 1);
    assert.equal(sortedThs[0].getAttribute("aria-sort"), "descending");

    // Open-in-chat button calls onOpenChat
    const openBtns = contentEl.querySelectorAll(".usage-open-chat-btn");
    assert.equal(openBtns.length, 1);
    openBtns[0].click();
    assert.deepEqual(openedChats, ["chat-uuid-1234"]);

    // Models & Rates tab renders grouped model rows with accessible disclosure button + rate card table
    env.byClass["usage-tab-btn"][0].dispatchEvent({ type: "keydown", key: "ArrowRight" });
    assert.equal(contentEl.getAttribute("aria-labelledby"), "usage-tab-models");
    assert.equal(env.elementsById.get("usage-filters-row").hidden, false);
    assert.equal(env.elementsById.get("usage-search-box").hidden, true);
    assert.equal(env.elementsById.get("usage-group-toggle").hidden, true);
    assert.equal(env.byClass["usage-tab-btn"][1].tabIndex, 0);
    assert.equal(env.byClass["usage-tab-btn"][0].tabIndex, -1);
    const groupRows = contentEl.querySelectorAll(".usage-group-row");
    assert.equal(groupRows.length, 1);
    assert.equal(groupRows[0].getAttribute("role"), null);
    assert.equal(contentEl.querySelectorAll(".usage-disclosure-spacer").length, 1);
    const modelDisclosureBtns = groupRows[0].querySelectorAll(".usage-disclosure-btn");
    assert.equal(modelDisclosureBtns.length, 1);
    assert.equal(modelDisclosureBtns[0].getAttribute("aria-expanded"), "false");
    const modelChildren = contentEl.querySelectorAll(".usage-child-row");
    assert.equal(modelChildren.length, 2);
    assert.equal(modelChildren[0].hidden, true);
    modelDisclosureBtns[0].click();
    assert.equal(modelDisclosureBtns[0].getAttribute("aria-expanded"), "true");
    assert.equal(modelChildren[0].hidden, false);
    assert.equal(contentEl.querySelectorAll("table").every((t) => !t.classList.contains("mono")), true);
    const unpricedCells = contentEl.querySelectorAll("td").filter((td) => td.textContent === "unpriced");
    assert.equal(unpricedCells.length, 1);
    assert.equal(unpricedCells[0].classList.contains("mono"), false);

    // API & Export tab generates /api/usage/export?format=csv and json links and hides filter toolbar
    env.byClass["usage-tab-btn"][1].dispatchEvent({ type: "keydown", key: "ArrowRight" });
    assert.equal(contentEl.getAttribute("aria-labelledby"), "usage-tab-export");
    assert.equal(env.elementsById.get("usage-filters-row").hidden, true);
    assert.equal(contentEl.querySelectorAll(".usage-snippet-pre").every((p) => !p.classList.contains("mono")), true);
    const exportLinks = contentEl.querySelectorAll(".usage-export-link");
    assert.equal(exportLinks.length, 2);
    assert.ok(exportLinks[0].href.startsWith("/api/usage/export?format=csv&"));
    assert.ok(exportLinks[1].href.startsWith("/api/usage/export?format=json&"));
    const origClipboard = env.win.navigator.clipboard;
    env.win.navigator.clipboard = undefined;
    try {
      const copyBtns = contentEl.querySelectorAll(".usage-copy-btn");
      assert.equal(copyBtns.length, 2);
      copyBtns[0].click();
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(env.getExecCopyCount(), 1);
    } finally {
      env.win.navigator.clipboard = origClipboard;
    }

    // Chat detail dialog opens and populates steps with accessible scroll regions and colored switch penalty
    await controller.openChatDetail("chat-uuid-1234");
    assert.equal(env.elementsById.get("usage-chat-dialog").open, true);
    assert.equal(env.elementsById.get("btn-usage-chat-open"), undefined);
    const detailBody = env.elementsById.get("usage-chat-dialog-body");
    const stepsScroll = detailBody.querySelector(".usage-steps-scroll");
    assert.ok(stepsScroll);
    assert.equal(stepsScroll.getAttribute("role"), "region");
    assert.equal(stepsScroll.tabIndex, 0);
    assert.ok(detailBody.querySelectorAll(".is-amber-txt").some((n) => n.textContent.includes("+$0.05 cold")));
    assert.equal(detailBody.querySelectorAll("table").every((t) => !t.classList.contains("mono")), true);
    const detailNums = detailBody.querySelectorAll(".usage-num");
    assert.ok(detailNums.length >= 4);
    assert.equal(detailNums.every((n) => !n.classList.contains("mono") && n.classList.contains("tabular")), true);

    // Calibration dialog submits PUT /api/usage/config with collapsed projects + nicknames + caps
    await controller.openCalibrationDialog();
    assert.equal(env.elementsById.get("usage-calibrate-dialog").open, true);
    env.elementsById.get("usage-cfg-pricing-mode").value = "standard";
    env.elementsById.get("usage-cfg-g5h").value = "120";
    env.elementsById.get("usage-calibrate-form").dispatchEvent({ type: "submit" });
    await new Promise((r) => setTimeout(r, 15));

    const putCall = fetchLog.find((x) => x.url === "/api/usage/config" && x.method === "PUT");
    assert.ok(putCall);
    assert.equal(putCall.body.pricing_mode, "standard");
    assert.equal(putCall.body.gemini_5h_cap_usd, 120);
    assert.deepEqual(plain(putCall.body.collapsed_projects), ["LegacyOps"]);
    assert.equal(savedConfigs.length, 1);

    // Leaving usage view clears URL params cleanly
    active = false;
    controller.clearUsageUrl();
    assert.equal(env.win.location.search, "");

    controller.destroy();
  } finally {
    env.cleanup();
  }
});

test("Usage & Quota HTML and CSS enforce unified scrolling, dialog scroll containment, ARIA semantics, and mobile safety", () => {
  const html = fs.readFileSync(path.join(ROOT_DIR, "public/index.html"), "utf8");
  const css = fs.readFileSync(path.join(ROOT_DIR, "public/styles.css"), "utf8");

  // 1. HTML structure & accessibility invariants (cleaned up from QuotaTracker inheritance)
  const usageSectionMatch = /<section id="view-usage"[\s\S]*?<\/section>/.exec(html);
  assert.ok(usageSectionMatch, "expected #view-usage section");
  const usageHtml = usageSectionMatch[0];
  assert.ok(usageHtml.includes('aria-labelledby="usage-view-title"'));
  assert.ok(usageHtml.includes('<h1 id="usage-view-title"'));
  assert.ok(usageHtml.includes('<div id="usage-scroll" class="usage-scroll">'));
  assert.ok(
    usageHtml.indexOf('id="usage-scroll"') < usageHtml.indexOf('class="usage-controls"') &&
      usageHtml.indexOf('class="usage-controls"') < usageHtml.indexOf('id="usage-tab-content"'),
    "usage-controls and usage-tab-content must live inside the unified #usage-scroll container",
  );
  assert.ok(usageHtml.includes('id="usage-tab-content" class="usage-body" role="tabpanel"'));
  assert.ok(usageHtml.includes('id="usage-error-banner" class="callout danger" role="alert"'));
  assert.ok(usageHtml.includes('id="usage-auto-refresh" class="ui-switch usage-switch-sm" type="checkbox" role="switch"'));
  assert.ok(usageHtml.includes('id="usage-search" type="search" placeholder="Filter chats... (/)" aria-label='));
  assert.equal(usageHtml.includes('<label class="usage-search-box" aria-label='), false);
  assert.equal(usageHtml.includes("usage-bucket-btn"), false);
  assert.ok(usageHtml.includes('id="usage-custom-since-popover"'));
  assert.ok(usageHtml.includes('id="btn-usage-custom-since"'));
  assert.ok(usageHtml.includes('id="usage-active-window-chip"'));
  assert.ok(usageHtml.includes('class="usage-controls-inner"'));
  assert.ok(usageHtml.includes('id="usage-custom-since" class="ui-input usage-since-input"'));
  assert.ok(html.includes('id="usage-chat-dialog-subtitle" class="usage-dialog-subtitle"'));
  assert.equal(html.includes('id="btn-usage-chat-open"'), false);
  assert.equal(usageHtml.includes('id="btn-usage-sidebar-toggle" class="icon-btn mobile-only"'), false);

  // 2. CSS scrolling & flex-shrink collapse prevention invariants
  const usageScrollRule = /\.usage-scroll\s*\{[\s\S]*?\}/.exec(css)?.[0] || "";
  assert.ok(usageScrollRule.includes("overflow-y: auto;"));
  assert.ok(usageScrollRule.includes("min-height: 0;"));
  assert.ok(usageScrollRule.includes("overscroll-behavior: contain;"));

  const usageNumRule = /\.usage-num\s*\{[\s\S]*?\}/.exec(css)?.[0] || "";
  assert.ok(usageNumRule.includes("font-family: var(--font-sans);"));
  const snippetPreRule = /\.usage-snippet-pre\s*\{[\s\S]*?\}/.exec(css)?.[0] || "";
  assert.ok(snippetPreRule.includes("font-family: var(--font-sans);"));

  const usageBodyRule = /\.usage-body\s*\{[\s\S]*?\}/.exec(css)?.[0] || "";
  assert.ok(usageBodyRule.includes("max-width: 1120px;"));
  assert.ok(usageBodyRule.includes("display: grid;"), ".usage-body must use grid so overflow:clip/hidden cards cannot flex-shrink");
  assert.ok(usageBodyRule.includes("grid-template-columns: minmax(0, 1fr);"));
  assert.ok(usageBodyRule.includes("container: usage-body / inline-size;"));

  const switchSmRule = /\.ui-switch\.usage-switch-sm\s*\{[\s\S]*?\}/.exec(css)?.[0] || "";
  assert.equal(switchSmRule.includes("transform: scale("), false);

  assert.ok(css.includes(".ui-dialog-wide[open] > form,\n.ui-dialog-medium[open] > form {"));
  const dialogFormRule = /\.ui-dialog-wide\[open\]\s*>\s*form,\s*\.ui-dialog-medium\[open\]\s*>\s*form\s*\{[\s\S]*?\}/.exec(css)?.[0] || "";
  assert.ok(dialogFormRule.includes("var(--dialog-max-h"));
  assert.equal(dialogFormRule.includes("max-height: 100%"), false);
  assert.equal(dialogFormRule.includes("min-height: 0"), false);
  assert.ok(css.includes(".ui-dialog-wide[open]:has(> form),\n.ui-dialog-medium[open]:has(> form) {\n  display: block;"));
  const calFormRule = /\.usage-cal-form\s*\{[\s\S]*?\}/.exec(css)?.[0] || "";
  assert.ok(calFormRule.includes("var(--dialog-max-h"));
  assert.equal(calFormRule.includes("max-height: 100%"), false);
  assert.equal(calFormRule.includes("min-height: 0"), false);
  const settingsPanelRule = /\.settings-panel\s*\{[\s\S]*?\}/.exec(css)?.[0] || "";
  assert.ok(settingsPanelRule.includes("max-width: 1040px;"));
  assert.ok(css.includes(".dialog-body-scroll > * {\n  flex-shrink: 0;"));
  assert.ok(css.includes(".callout.danger {"));
  assert.ok(css.includes("@container usage-body (inline-size < 900px)"));
  assert.ok(css.includes("@container usage-body (inline-size < 780px)"));
  assert.ok(css.includes("@media (max-height: 520px)"));
  assert.ok(css.includes(".usage-cal-field .ui-input,\n.usage-cal-field .ui-select {\n  min-width: 0;"));
  assert.match(css, /\.menu-popover\.usage-since-popover\s*\{[^}]*opacity:\s*0;/s);
  assert.match(css, /\.menu-popover\.usage-since-popover:popover-open\s*\{[^}]*opacity:\s*1;/s);
  assert.match(css, /\.usage-child-row\.is-collapsing\s*>\s*td,\s*\n\.usage-child-row\.is-collapsing\s*>\s*th\s*\{\s*border-bottom-color:\s*transparent;\s*\}/);
});

test("AgyUsage multi-device filter, sync/spend strip, partial calibration warning, and spoke chat badges", async () => {
  const env = createMockUsageEnv("?view=usage&since=24h");
  try {
    const fetchUrls = [];
    const mockOverview = {
      windows: {
        "24h": { chats_total: 2, calls: 4, total_tokens: 4000, total_cost_usd: 15.3, total_cost_excl_cache_usd: 10.0 },
      },
      quota: { pricing_mode: "auto", gemini_5h_cap_usd: 100, gemini_weekly_cap_usd: 160, claude_weekly_cap_usd: null, collapsed_projects: [], collapsed_nicknames: {} },
      scan: { transcript_count: 2, scan_ms: 2, scanned_at: "2026-12-02T19:00:00Z" },
    };

    const makeUsageResp = (device = "all") => ({
      window: { since: "24h", until: null, cutoff: "2026-12-01T19:00:00Z", upper: "2026-12-02T19:00:00Z" },
      filters: { group: "grouped", pool: "all", project: "all", device, query: "", sort: "cost", dir: "desc" },
      summary: {
        chats_total: device === "mac" ? 1 : 2,
        chats_partial: 0,
        chats_new: device === "mac" ? 1 : 2,
        calls: device === "mac" ? 2 : 4,
        input_tokens: 3000,
        cache_read_tokens: 0,
        output_tokens: 1000,
        total_tokens: 4000,
        cache_hit_ratio: 0,
        gemini_cost_usd: device === "mac" ? 3.8 : 15.3,
        claude_cost_usd: 0,
        total_cost_usd: device === "mac" ? 3.8 : 15.3,
        gemini_cost_excl_cache_usd: device === "mac" ? 3.8 : 15.3,
        claude_cost_excl_cache_usd: 0,
        total_cost_excl_cache_usd: device === "mac" ? 3.8 : 15.3,
        gemini_tokens: 4000,
        claude_tokens: 0,
        untagged_tokens: 0,
        unpriced_tokens: 0,
        switch_count: 0,
        switch_re_uncached_tokens: 0,
        switch_penalty_usd: 0,
        auto_switch_count: 0,
        auto_switch_re_uncached_tokens: 0,
        auto_switch_penalty_usd: 0,
        rewind_count: 0,
        rewind_re_uncached_tokens: 0,
        rewind_penalty_usd: 0,
      },
      quota: mockOverview.quota,
      projects: [],
      nodes: [
        { node_id: "local", label: "Linux", online: true, synced_at: "2026-12-02T19:00:00Z", cost_usd: 11.5, calls: 2, chats: 1 },
        { node_id: "mac", label: "Mac", online: false, synced_at: "2026-12-02T18:48:00Z", cost_usd: 3.8, calls: 2, chats: 1 },
      ],
      chats: [
        {
          cid: "cid-mac-1",
          title: "Mac Build",
          project_id: "p1",
          project_name: "app",
          node_id: "mac",
          node_label: "Mac",
          is_collapsed_project: false,
          status: "NEW",
          calls_in_window: 2,
          calls_total: 2,
          input_tokens: 1500,
          cache_read_tokens: 0,
          output_tokens: 500,
          total_tokens: 2000,
          gemini_cost: 3.8,
          claude_cost: 0,
          total_cost: 3.8,
          switch_count: 0,
          switch_penalty_usd: 0,
          auto_switch_count: 0,
          auto_switch_penalty_usd: 0,
          rewind_count: 0,
          rewind_penalty_usd: 0,
          models: ["gemini-4-neon-high"],
          model_breakdown: [{ model: "gemini-4-neon-high", family: "Gemini 4 Neon", pool: "gemini", priced: true, calls: 2, input_tokens: 1500, cache_read_tokens: 0, output_tokens: 500, total_tokens: 2000, cost_usd: 3.8 }],
          last_active: "2026-12-02T18:45:00Z",
          first_ts: "2026-12-02T18:40:00Z",
          subagent_count: 0,
        },
      ],
      models: [],
      buckets: [],
      rate_cards: [],
      scan: mockOverview.scan,
    });

    const controller = env.AgyUsage.createUsageController({
      isActiveView: () => true,
      apiFetch: async (url) => {
        fetchUrls.push(url);
        if (url.startsWith("/api/usage/overview")) return mockOverview;
        if (url.startsWith("/api/usage")) {
          const qs = new URLSearchParams(url.split("?")[1] || "");
          return makeUsageResp(qs.get("device") || "all");
        }
        if (url.startsWith("/api/quota")) {
          return {
            available: true,
            calibrationPartial: true,
            raw: {
              available: true,
              calibration_partial: true,
              stale_nodes: [{ node_id: "mac", label: "Mac", online: false }],
              buckets: [],
            },
          };
        }
        return {};
      },
    });

    await controller.activate();

    const devFilter = env.elementsById.get("usage-device-filter");
    assert.equal(devFilter.hidden, false);
    const devBtns = devFilter.querySelectorAll(".usage-device-btn");
    assert.equal(devBtns.length, 3); // All, Linux, Mac
    assert.equal(devBtns[0].getAttribute("aria-pressed"), "true");
    assert.ok(devBtns[1].textContent.includes("Linux"));
    assert.ok(devBtns[1].textContent.includes("$11.50"));
    assert.ok(devBtns[2].textContent.includes("Mac"));
    assert.ok(devBtns[2].textContent.includes("$3.80"));

    const contentEl = env.elementsById.get("usage-tab-content");
    assert.equal(contentEl.querySelectorAll(".usage-sync-strip").length, 0);
    assert.equal(contentEl.querySelectorAll(".usage-sync-warn").length, 1);

    // Per-chat table renders subtle Mac device badge for spoke chat
    const badges = contentEl.querySelectorAll(".usage-badge");
    assert.ok(badges.some((b) => b.textContent === "Mac"));

    // Clicking Mac device filter sends device=mac to /api/usage and /api/usage/overview
    devBtns[2].click();
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(fetchUrls.some((u) => u.startsWith("/api/usage?") && u.includes("device=mac")));
    assert.ok(fetchUrls.some((u) => u.startsWith("/api/usage/overview?") && u.includes("device=mac")));

    controller.destroy();
  } finally {
    env.cleanup();
  }
});

test("AgyUsage renders Safety Monitors burn category, histogram slice, chat list tags, and step timeline rows", async () => {
  const env = createMockUsageEnv();
  const fetchUrls = [];
  try {
    const mockOverview = {
      windows: {
        "24h": {
          since: "24h",
          chats_total: 2,
          calls: 6,
          total_tokens: 150000,
          total_cost_usd: 4.5,
          total_cost_excl_cache_usd: 4.2,
          gemini_cost_usd: 4.5,
          claude_cost_usd: 0,
          monitor_calls: 3,
          monitor_s2_calls: 2,
          monitor_s3_calls: 1,
          monitor_s3_triggered: 0,
          monitor_tokens: 80000,
          monitor_chars: 320000,
          monitor_cost_usd: 0.12,
          monitor_s2_cost_usd: 0.01,
          monitor_s3_cost_usd: 0.11,
        },
      },
      quota: { pricing_mode: "auto" },
      scan: { scan_ms: 4.2, transcript_count: 2, metadata_count: 2 },
    };

    const mockUsage = {
      window: { since: "24h", cutoff: "2026-12-02T00:00:00Z", upper: "2026-12-03T00:00:00Z" },
      filters: { group: "grouped", pool: "all", project: "all", device: "all", query: "", sort: "cost", dir: "desc" },
      summary: {
        chats_total: 2,
        chats_partial: 0,
        chats_new: 2,
        calls: 6,
        input_tokens: 100000,
        cache_read_tokens: 40000,
        output_tokens: 10000,
        total_tokens: 150000,
        cache_hit_ratio: 0.28,
        gemini_cost_usd: 4.5,
        claude_cost_usd: 0,
        total_cost_usd: 4.5,
        gemini_cost_excl_cache_usd: 4.2,
        claude_cost_excl_cache_usd: 0,
        total_cost_excl_cache_usd: 4.2,
        gemini_tokens: 150000,
        claude_tokens: 0,
        untagged_tokens: 0,
        unpriced_tokens: 0,
        switch_count: 0,
        switch_re_uncached_tokens: 0,
        switch_penalty_usd: 0,
        auto_switch_count: 0,
        auto_switch_re_uncached_tokens: 0,
        auto_switch_penalty_usd: 0,
        rewind_count: 0,
        rewind_re_uncached_tokens: 0,
        rewind_penalty_usd: 0,
        monitor_calls: 3,
        monitor_s2_calls: 2,
        monitor_s3_calls: 1,
        monitor_s3_triggered: 0,
        monitor_tokens: 80000,
        monitor_chars: 320000,
        monitor_cost_usd: 0.12,
        monitor_s2_cost_usd: 0.01,
        monitor_s3_cost_usd: 0.11,
      },
      quota: { pricing_mode: "auto", gemini_5h_cap_usd: 100, gemini_weekly_cap_usd: 160, claude_weekly_cap_usd: null, collapsed_projects: [], collapsed_nicknames: {} },
      projects: [],
      chats: [
        {
          cid: "chat-mon-1",
          title: "Monitored Chat",
          project_name: "agyremote",
          status: "NEW",
          is_monitor_bucket: false,
          calls_in_window: 5,
          calls_total: 5,
          input_tokens: 90000,
          cache_read_tokens: 40000,
          output_tokens: 10000,
          total_tokens: 140000,
          gemini_cost: 4.49,
          claude_cost: 0,
          total_cost: 4.49,
          monitor_calls: 2,
          monitor_s2_calls: 1,
          monitor_s3_calls: 1,
          monitor_tokens: 75000,
          monitor_cost_usd: 0.11,
          models: ["gemini-4-neon-high", "gemini-4-hydrogen-sonar", "MODEL_TIER_FLASH_LITE"],
          model_breakdown: [
            { model: "gemini-4-neon-high", family: "Gemini 4 Neon", pool: "gemini", priced: true, is_monitor: false, calls: 3, input_tokens: 15000, cache_read_tokens: 40000, output_tokens: 9900, total_tokens: 64900, cost_usd: 4.38 },
            { model: "gemini-4-hydrogen-sonar", family: "Gemini 4 Hydrogen", pool: "gemini", priced: true, is_monitor: true, calls: 1, input_tokens: 70000, cache_read_tokens: 0, output_tokens: 10, total_tokens: 70010, cost_usd: 0.105 },
          ],
          last_active: "2026-12-02T22:00:00Z",
          first_ts: "2026-12-02T21:00:00Z",
          subagent_count: 0,
        },
        {
          cid: "__safety_monitors__",
          title: "Safety Monitors (Unattributed)",
          project_name: "",
          status: "NEW",
          is_monitor_bucket: true,
          calls_in_window: 1,
          calls_total: 1,
          input_tokens: 10000,
          cache_read_tokens: 0,
          output_tokens: 0,
          total_tokens: 10000,
          gemini_cost: 0.01,
          claude_cost: 0,
          total_cost: 0.01,
          monitor_calls: 1,
          monitor_s2_calls: 1,
          monitor_s3_calls: 0,
          monitor_tokens: 10000,
          monitor_cost_usd: 0.01,
          models: ["MODEL_TIER_FLASH_LITE"],
          model_breakdown: [],
          last_active: "2026-12-02T21:30:00Z",
          first_ts: "2026-12-02T21:30:00Z",
          subagent_count: 0,
        },
      ],
      models: [
        { model: "gemini-4-hydrogen-sonar", base_model: "gemini-4-hydrogen-sonar", effort: null, family: "Gemini 4 Hydrogen", pool: "gemini", priced: true, is_monitor: true, calls: 1, input_tokens: 70000, cache_read_tokens: 0, output_tokens: 10, total_tokens: 70010, cost_usd: 0.105 },
      ],
      buckets: [
        { index: 0, start: "2026-12-02T21:00:00Z", end: "2026-12-02T22:00:00Z", label: "21:00", gemini_cost: 4.5, claude_cost: 0, monitor_cost: 0.12, monitor_calls: 3, monitor_tokens: 80000, input_tokens: 100000, cache_read_tokens: 40000, output_tokens: 10000, total_tokens: 150000, calls: 6 },
      ],
      rate_cards: [],
      scan: mockOverview.scan,
    };

    const mockDetail = {
      cid: "chat-mon-1",
      title: "Monitored Chat",
      project_name: "agyremote",
      is_collapsed_project: false,
      is_monitor_bucket: false,
      status: "NEW",
      first_ts: "2026-12-02T21:00:00Z",
      last_ts: "2026-12-02T22:00:00Z",
      window: { since: "24h", cutoff: "2026-12-02T00:00:00Z", upper: "2026-12-03T00:00:00Z" },
      in_window: {
        calls: 5,
        input_tokens: 90000,
        cache_read_tokens: 40000,
        output_tokens: 10000,
        total_tokens: 140000,
        total_cost_usd: 4.49,
        total_cost_excl_cache_usd: 4.19,
        switch_count: 0,
        auto_switch_count: 0,
        rewind_count: 0,
        monitor_calls: 3,
        monitor_s2_calls: 2,
        monitor_s3_calls: 1,
        monitor_tokens: 80000,
        monitor_cost_usd: 0.11,
      },
      all_time: {
        calls: 5,
        input_tokens: 90000,
        cache_read_tokens: 40000,
        output_tokens: 10000,
        total_tokens: 140000,
        total_cost_usd: 4.49,
        total_cost_excl_cache_usd: 4.19,
        monitor_calls: 3,
        monitor_s2_calls: 2,
        monitor_s3_calls: 1,
        monitor_tokens: 80000,
        monitor_cost_usd: 0.11,
      },
      excluded_steps_before: 0,
      models: mockUsage.chats[0].model_breakdown,
      steps: [
        { cid: "chat-mon-1", step_index: 10, type: "SAFETY_MONITOR", is_monitor: true, monitor_name: "severe_internal_risks_agy", monitor_stage: 3, monitor_triggered: false, monitor_reason: "sir_flash_lite_escalated", monitor_chars: 280000, monitor_out_chars: 40, estimated_tokens: true, ts: "2026-12-02T21:05:05Z", model: "gemini-4-hydrogen-sonar", pool: "gemini", input_tokens: 70000, cache_read_tokens: 0, output_tokens: 10, total_tokens: 70010, cost_usd: 0.105 },
        { cid: "chat-mon-1", step_index: 10, type: "SAFETY_MONITOR", is_monitor: true, monitor_name: "sir_flash_lite", monitor_stage: 2, monitor_triggered: true, monitor_reason: "unsupported_tool: edit_file", monitor_chars: 20000, monitor_out_chars: 100, estimated_tokens: true, ts: "2026-12-02T21:05:02Z", model: "MODEL_TIER_FLASH_LITE", pool: "gemini", input_tokens: 5000, cache_read_tokens: 0, output_tokens: 25, total_tokens: 5025, cost_usd: 0.0005 },
        { cid: "chat-mon-1", step_index: 9, type: "SAFETY_MONITOR", is_monitor: true, monitor_name: "sir_flash_lite", monitor_stage: 2, monitor_triggered: false, monitor_reason: "unknown_command", monitor_chars: 12000, monitor_out_chars: 40, estimated_tokens: true, ts: "2026-12-02T21:04:50Z", model: "MODEL_TIER_FLASH_LITE", pool: "gemini", input_tokens: 3000, cache_read_tokens: 0, output_tokens: 10, total_tokens: 3010, cost_usd: 0.0003 },
      ],
      steps_truncated: false,
    };

    const controller = env.AgyUsage.createUsageController({
      isActiveView: () => true,
      apiFetch: async (url) => {
        fetchUrls.push(url);
        if (url.startsWith("/api/usage/overview")) return mockOverview;
        if (url.startsWith("/api/usage/chats/")) return mockDetail;
        if (url.startsWith("/api/usage")) return mockUsage;
        if (url.startsWith("/api/quota")) {
          return {
            available: true,
            raw: {
              available: true,
              buckets: [
                { id: "gemini-5h", pool: "gemini", window: "5h", window_active: true, remaining_fraction: 0.8, used_fraction: 0.2, burned_usd: 4.5, burned_excl_cache_usd: 4.2, monitor_burned_usd: 0.12, monitor_calls: 3, monitor_s3_calls: 1, implied_cap_usd: 22.5, window_start: "2026-12-02T19:00:00Z", reset_time: "2026-12-03T00:00:00Z" },
              ],
            },
          };
        }
        return {};
      },
    });

    await controller.activate();

    const contentEl = env.elementsById.get("usage-tab-content");
    // 1. Dedicated Safety Monitors burn category card + filter toggle
    const monCards = contentEl.querySelectorAll(".usage-monitor-card");
    assert.equal(monCards.length, 1);
    assert.ok(monCards[0].textContent.includes("Safety Monitors Burn"));
    assert.ok(monCards[0].textContent.includes("sir_flash_lite"));
    assert.ok(monCards[0].textContent.includes("severe_internal_risks_agy"));

    // 2. Gemini quota bar includes inline monitor burn note
    const quotaRows = contentEl.querySelectorAll(".usage-quota-row");
    assert.ok(quotaRows.some((r) => r.textContent.includes("incl. ~$0.12 mon")));

    // 3. Burn histogram includes Safety Monitors legend and bucket column
    assert.ok(contentEl.textContent.includes("Safety Monitors $"));
    assert.ok(contentEl.textContent.includes("Monitors $"));

    // 4. Big list of chats renders Mon tag, mon cost subline, single Monitor badge, and hides Open button on unattributed bucket
    assert.ok(contentEl.textContent.includes("Mon"));
    assert.ok(contentEl.textContent.includes("S3 ×1"));
    assert.ok(contentEl.textContent.includes("mon ~$0.11"));
    const tbodies = contentEl.querySelectorAll("tbody");
    const tableRows = tbodies[tbodies.length - 1].querySelectorAll("tr");
    const unattrRow = tableRows.find((r) => r.textContent.includes("Safety Monitors (Unattributed)"));
    assert.ok(unattrRow);
    const monBadgesOnRow = unattrRow.querySelectorAll(".usage-badge").filter((b) => b.textContent === "Monitor");
    assert.equal(monBadgesOnRow.length, 1);
    assert.equal(contentEl.querySelectorAll(".usage-disclosure-spacer").length, 1);
    const monRowCells = tableRows[0].querySelectorAll("td");
    assert.equal(monRowCells[2].textContent, "90.0k");
    assert.equal(monRowCells[2].title, "90,000 input tokens");
    assert.equal(monRowCells[3].textContent, "40.0k");
    assert.equal(monRowCells[3].title, "40,000 cache-read tokens");
    const openBtns = contentEl.querySelectorAll(".usage-open-chat-btn");
    assert.equal(openBtns.length, 1); // Only chat-mon-1, NOT __safety_monitors__

    // 5. Clicking "Filter to monitors" button fetches pool=monitors
    const filterBtn = contentEl.querySelectorAll(".usage-monitor-filter-btn")[0];
    filterBtn.click();
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(fetchUrls.some((u) => u.startsWith("/api/usage?") && u.includes("pool=monitors")));

    // 6. Chat detail modal shows Safety Monitors banner and keeps Stage 3 ungrouped while grouping Stage 2
    await controller.openChatDetail("chat-mon-1");
    const detailBody = env.elementsById.get("usage-chat-dialog-body");
    assert.ok(detailBody.textContent.includes("Safety monitors in window: 3 call(s)"));
    assert.ok(detailBody.textContent.includes("Monitor S3"));
    assert.ok(detailBody.textContent.includes("Monitor S2"));
    assert.ok(detailBody.textContent.includes("~70,000"));
    const monRows = detailBody.querySelectorAll(".usage-row-monitor");
    assert.ok(monRows.length >= 2); // Stage 3 single row + Stage 2 group header (and nested children)

    controller.destroy();
  } finally {
    env.cleanup();
  }
});

test("AgyUsage labels expired rolled-over quota buckets distinctly from unstarted idle buckets", async () => {
  const env = createMockUsageEnv();
  try {
    const emptyOverview = {
      windows: {
        "24h": {
          since: "24h",
          chats_total: 0,
          calls: 0,
          total_tokens: 0,
          total_cost_usd: 0,
          total_cost_excl_cache_usd: 0,
          gemini_cost_usd: 0,
          claude_cost_usd: 0,
          monitor_calls: 0,
        },
      },
      quota: { pricing_mode: "auto" },
      scan: { scan_ms: 1.0, transcript_count: 0, metadata_count: 0 },
    };
    const emptyUsage = {
      window: { since: "24h", cutoff: "2026-12-06T00:00:00Z", upper: "2026-12-07T00:00:00Z" },
      filters: { group: "grouped", pool: "all", project: "all", device: "all", query: "", sort: "cost", dir: "desc" },
      summary: {
        chats_total: 0,
        chats_partial: 0,
        chats_new: 0,
        calls: 0,
        input_tokens: 0,
        cache_read_tokens: 0,
        output_tokens: 0,
        total_tokens: 0,
        cache_hit_ratio: 0,
        gemini_cost_usd: 0,
        claude_cost_usd: 0,
        total_cost_usd: 0,
        gemini_cost_excl_cache_usd: 0,
        claude_cost_excl_cache_usd: 0,
        total_cost_excl_cache_usd: 0,
        gemini_tokens: 0,
        claude_tokens: 0,
        untagged_tokens: 0,
        unpriced_tokens: 0,
        switch_count: 0,
        switch_re_uncached_tokens: 0,
        switch_penalty_usd: 0,
        auto_switch_count: 0,
        auto_switch_re_uncached_tokens: 0,
        auto_switch_penalty_usd: 0,
        rewind_count: 0,
        rewind_re_uncached_tokens: 0,
        rewind_penalty_usd: 0,
        monitor_calls: 0,
      },
      quota: { pricing_mode: "auto", gemini_5h_cap_usd: 100, gemini_weekly_cap_usd: 160, claude_weekly_cap_usd: null, collapsed_projects: [], collapsed_nicknames: {} },
      projects: [],
      chats: [],
      models: [],
      buckets: [],
      rate_cards: [],
      scan: emptyOverview.scan,
    };

    const controller = env.AgyUsage.createUsageController({
      isActiveView: () => true,
      apiFetch: async (url) => {
        if (url.startsWith("/api/usage/overview")) return emptyOverview;
        if (url.startsWith("/api/usage")) return emptyUsage;
        if (url.startsWith("/api/quota")) {
          return {
            available: true,
            raw: {
              available: true,
              buckets: [
                {
                  id: "gemini-5h",
                  pool: "gemini",
                  window: "5h",
                  window_active: false,
                  window_expired: true,
                  remaining_fraction: 0.6,
                  used_fraction: 0.4,
                  burned_usd: 0,
                  burned_excl_cache_usd: 0,
                  window_start: "2026-12-06T12:00:00Z",
                  reset_time: "2026-12-06T17:00:00Z",
                },
                {
                  id: "gemini-weekly",
                  pool: "gemini",
                  window: "weekly",
                  window_active: false,
                  window_expired: false,
                  remaining_fraction: 1.0,
                  used_fraction: 0,
                  burned_usd: 0,
                  burned_excl_cache_usd: 0,
                  window_start: "2026-12-06T12:00:00Z",
                  reset_time: "2026-12-13T12:00:00Z",
                },
              ],
            },
          };
        }
        return {};
      },
    });

    await controller.activate();
    const contentEl = env.elementsById.get("usage-tab-content");
    const quotaRows = contentEl.querySelectorAll(".usage-quota-row");
    const row5h = quotaRows.find((r) => r.textContent.includes("5h"));
    const rowWk = quotaRows.find((r) => r.textContent.includes("Weekly"));
    assert.ok(row5h && rowWk);
    assert.ok(row5h.textContent.includes("Rolled over (stale)"));
    assert.ok(row5h.textContent.includes("Sync quota to refresh"));
    assert.ok(row5h.textContent.includes("40.0% used"));
    assert.ok(rowWk.textContent.includes("Not started"));
    assert.ok(!row5h.textContent.includes("Not started"));

    controller.destroy();
  } finally {
    env.cleanup();
  }
});

test("AgyUsage renders Deleted badges, hides jump buttons for deleted chats, and supports deleted project merge & purge", async () => {
  const env = createMockUsageEnv("?view=usage");
  const fetchCalls = [];
  let projectsList = [
    { id: "proj-active", nodeId: "local", name: "ActiveApp", hidden: false, mergedIntoId: null },
    {
      id: "proj-retired",
      nodeId: "mac",
      nodeLabel: "Mac",
      name: "OldMacApp",
      hidden: true,
      deletedOnDiskAt: "2026-12-01T00:00:00Z",
      mergedIntoId: null,
      primaryCwd: "/Users/dev/old-mac",
    },
  ];
  try {
    const controller = env.AgyUsage.createUsageController({
      apiFetch: async (url, init = {}) => {
        fetchCalls.push({ url, method: init.method || "GET", body: init.body });
        if (url === "/api/usage/overview") {
          return {
            windows: [],
            quota: { pricing_mode: "auto", gemini_5h_cap_usd: 100, gemini_weekly_cap_usd: 160, claude_weekly_cap_usd: null, collapsed_projects: [], collapsed_nicknames: {} },
          };
        }
        if (url === "/api/usage/config") {
          return { pricing_mode: "auto", gemini_5h_cap_usd: 100, gemini_weekly_cap_usd: 160, claude_weekly_cap_usd: null, collapsed_projects: [], collapsed_nicknames: {} };
        }
        if (url === "/api/projects?includeHidden=1") {
          return { projects: projectsList };
        }
        if (url === "/api/projects/merge" && init.method === "POST") {
          return { ok: true };
        }
        if (url === "/api/usage/ledger" && init.method === "DELETE") {
          projectsList = projectsList.filter((p) => p.id !== init.body?.projectId);
          return { ok: true };
        }
        if (url === "/api/usage/chats/cid-deleted-1?since=24h&group=grouped&pool=all") {
          return {
            cid: "cid-deleted-1",
            title: "Deleted History Chat",
            project_name: "OldMacApp",
            deleted_on_disk: true,
            status: "NEW",
            is_collapsed_project: false,
            is_monitor_bucket: false,
            first_ts: "2026-12-01T10:00:00Z",
            last_active: "2026-12-01T11:00:00Z",
            calls_total: 1,
            window: { cutoff: "2026-12-01T00:00:00Z" },
            in_window: { calls: 1, total_cost_usd: 0.25, switch_count: 0, auto_switch_count: 0, rewind_count: 0, monitor_calls: 0, input_tokens: 1000, cache_read_tokens: 0, output_tokens: 100, total_tokens: 1100, cache_hit_ratio: 0 },
            lifetime: { calls: 1, total_cost_usd: 0.25, total_tokens: 1100 },
            models: [],
            steps: [],
            steps_truncated: false,
          };
        }
        if (url.startsWith("/api/usage?")) {
          return {
            window: { since: "24h", cutoff: "2026-12-01T00:00:00Z", upper: "2026-12-02T00:00:00Z" },
            filters: { group: "grouped", pool: "all", project: "all", device: "all", query: "", sort: "cost", dir: "desc" },
            summary: { chats_total: 1, calls: 1, input_tokens: 1000, cache_read_tokens: 0, output_tokens: 100, total_tokens: 1100, cache_hit_ratio: 0, gemini_cost_usd: 0.25, claude_cost_usd: 0, total_cost_usd: 0.25 },
            quota: { pricing_mode: "auto", gemini_5h_cap_usd: 100, gemini_weekly_cap_usd: 160, claude_weekly_cap_usd: null, collapsed_projects: [], collapsed_nicknames: {} },
            projects: [],
            chats: [
              {
                cid: "cid-deleted-1",
                title: "Deleted History Chat",
                project_name: "OldMacApp",
                deleted_on_disk: true,
                status: "NEW",
                calls_in_window: 1,
                calls_total: 1,
                input_tokens: 1000,
                cache_read_tokens: 0,
                output_tokens: 100,
                total_tokens: 1100,
                gemini_cost: 0.25,
                claude_cost: 0,
                total_cost: 0.25,
                models: ["gemini-4-neon-high"],
                model_breakdown: [],
                last_active: "2026-12-01T11:00:00Z",
                first_ts: "2026-12-01T10:00:00Z",
                subagent_count: 0,
              },
            ],
            burn_histogram: [],
          };
        }
        if (url.startsWith("/api/quota")) return { available: false, buckets: [] };
        return {};
      },
    });

    await controller.activate();
    const contentEl = env.elementsById.get("usage-tab-content");
    const delBadge = contentEl.querySelectorAll(".usage-deleted-badge");
    assert.equal(delBadge.length, 1);
    assert.equal(delBadge[0].textContent, "Deleted");
    assert.equal(contentEl.querySelectorAll(".usage-open-chat-btn").length, 0);

    // Detail dialog omits removed See-in-chat button for all chats
    contentEl.querySelectorAll(".usage-chat-title-btn")[0].click();
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(env.elementsById.get("btn-usage-chat-open"), undefined);
    assert.match(env.elementsById.get("usage-chat-dialog-subtitle").textContent, /Deleted on disk/);

    // Calibration dialog lists retired projects and triggers Merge & two-step Purge
    await controller.openCalibrationDialog();
    await new Promise((r) => setTimeout(r, 15));
    const deletedListEl = env.elementsById.get("usage-cfg-deleted-projects-list");
    const deletedRows = deletedListEl.querySelectorAll(".usage-cal-deleted-row");
    assert.equal(deletedRows.length, 1);
    const btns = deletedRows[0].querySelectorAll("button");
    const mergeBtn = btns.find((b) => b.textContent === "Merge");
    const purgeBtn = btns.find((b) => b.textContent === "Purge");
    assert.ok(mergeBtn && purgeBtn);
    mergeBtn.click();
    await new Promise((r) => setTimeout(r, 15));
    const mergeReq = fetchCalls.find((c) => c.url === "/api/projects/merge" && c.method === "POST");
    assert.ok(mergeReq);
    assert.deepEqual(plain(mergeReq.body), { sourceIds: ["proj-retired"], targetId: "proj-active" });

    // Re-open / test two-step purge
    const rowAfter = env.elementsById.get("usage-cfg-deleted-projects-list").querySelectorAll(".usage-cal-deleted-row")[0];
    const pBtn = rowAfter.querySelectorAll("button").find((b) => b.textContent === "Purge");
    pBtn.click();
    assert.equal(pBtn.textContent, "Confirm purge");
    assert.equal(fetchCalls.some((c) => c.url === "/api/usage/ledger"), false);
    pBtn.click();
    await new Promise((r) => setTimeout(r, 15));
    const purgeReq = fetchCalls.find((c) => c.url === "/api/usage/ledger" && c.method === "DELETE");
    assert.ok(purgeReq);
    assert.deepEqual(plain(purgeReq.body), { confirm: true, projectId: "proj-retired", nodeId: "mac" });

    controller.destroy();
  } finally {
    env.cleanup();
  }
});

test("AgyUsage renders Gemini and Claude brand icons in step labels and Models table while omitting unknown/OpenCode models", async () => {
  const env = createMockUsageEnv("?view=usage");
  try {
    const controller = env.AgyUsage.createUsageController({
      window: env.win,
      document: env.win.document,
      storage: env.win.localStorage,
      apiFetch: async (url) => {
        if (url === "/api/usage/overview") {
          return { windows: [], quota: { pricing_mode: "auto", collapsed_projects: [], collapsed_nicknames: {} } };
        }
        if (url === "/api/usage/chats/cid-brands?since=24h&group=grouped&pool=all") {
          return {
            cid: "cid-brands",
            title: "Brand Icons Check",
            project_name: "agyremote",
            status: "NEW",
            first_ts: "2026-12-01T10:00:00Z",
            last_active: "2026-12-01T11:00:00Z",
            calls_total: 3,
            window: { since: "24h", cutoff: "2026-12-01T00:00:00Z" },
            in_window: { calls: 3, total_cost_usd: 1.5, total_cost_excl_cache_usd: 1.5, switch_count: 0, auto_switch_count: 0, rewind_count: 0, monitor_calls: 0, input_tokens: 1050, cache_read_tokens: 0, output_tokens: 200, total_tokens: 1250, cache_hit_ratio: 0 },
            all_time: { calls: 3, total_cost_usd: 1.5, total_cost_excl_cache_usd: 1.5, input_tokens: 1050, cache_read_tokens: 0, output_tokens: 200, total_tokens: 1250, cache_hit_ratio: 0 },
            models: [],
            steps: [
              { step_index: 1, type: "PLANNER_RESPONSE", ts: "2026-12-01T10:01:00Z", model: "gemini-3.1-pro-high", pool: "gemini", calls: 1, total_tokens: 400, input_tokens: 350, cache_read_tokens: 0, output_tokens: 50, cost_usd: 0.5 },
              { step_index: 2, type: "PLANNER_RESPONSE", ts: "2026-12-01T10:02:00Z", model: "claude-sonnet-4-6-high", pool: "claude", calls: 1, total_tokens: 400, input_tokens: 350, cache_read_tokens: 0, output_tokens: 50, cost_usd: 0.8 },
              { step_index: 3, type: "PLANNER_RESPONSE", ts: "2026-12-01T10:03:00Z", model: "gpt-oss-120b", pool: "claude", calls: 1, total_tokens: 400, input_tokens: 350, cache_read_tokens: 0, output_tokens: 100, cost_usd: 0.2 },
            ],
            steps_truncated: false,
          };
        }
        if (url.startsWith("/api/usage?")) {
          return {
            window: { since: "24h", cutoff: "2026-12-01T00:00:00Z", upper: "2026-12-02T00:00:00Z" },
            filters: { group: "grouped", pool: "all", project: "all", device: "all", query: "", sort: "cost", dir: "desc" },
            summary: { chats_total: 1, calls: 3, input_tokens: 1050, cache_read_tokens: 0, output_tokens: 200, total_tokens: 1250, cache_hit_ratio: 0, gemini_cost_usd: 0.5, claude_cost_usd: 1.0, total_cost_usd: 1.5 },
            quota: { pricing_mode: "auto", collapsed_projects: [], collapsed_nicknames: {} },
            projects: [],
            chats: [
              {
                cid: "cid-brands",
                title: "Brand Icons Check",
                project_name: "agyremote",
                status: "NEW",
                calls_in_window: 3,
                calls_total: 3,
                input_tokens: 1050,
                cache_read_tokens: 0,
                output_tokens: 200,
                total_tokens: 1250,
                gemini_cost: 0.5,
                claude_cost: 1.0,
                total_cost: 1.5,
                models: ["gemini-3.1-pro-high", "claude-sonnet-4-6-high"],
                model_breakdown: [],
                last_active: "2026-12-01T11:00:00Z",
                first_ts: "2026-12-01T10:00:00Z",
                subagent_count: 0,
              },
            ],
            models: [
              { model: "gemini-3.1-pro-high", family: "Gemini 3.1 Pro", pool: "gemini", priced: true, calls: 1, input_tokens: 350, cache_read_tokens: 0, output_tokens: 50, total_tokens: 400, cost_usd: 0.5 },
              { model: "claude-sonnet-4-6-high", family: "Claude Sonnet 4.6", pool: "claude", priced: true, calls: 1, input_tokens: 350, cache_read_tokens: 0, output_tokens: 50, total_tokens: 400, cost_usd: 0.8 },
              { model: "gpt-oss-120b", family: "GPT-OSS", pool: "claude", priced: true, calls: 1, input_tokens: 350, cache_read_tokens: 0, output_tokens: 100, total_tokens: 400, cost_usd: 0.2 },
            ],
            buckets: [],
            rate_cards: [],
          };
        }
        if (url.startsWith("/api/quota")) return { available: false, buckets: [] };
        return {};
      },
    });

    await controller.activate();
    // Overview Per-Chat row renders both Gemini and Claude brand icons when both providers were used
    const contentEl = env.elementsById.get("usage-tab-content");
    const chatBrandWrap = contentEl.querySelector(".usage-chat-brand-icons");
    assert.ok(chatBrandWrap);
    const chatIcons = chatBrandWrap.querySelectorAll(".model-brand-icon");
    assert.equal(chatIcons.filter((n) => n.classList.contains("is-gemini")).length, 1);
    assert.equal(chatIcons.filter((n) => n.classList.contains("is-claude")).length, 1);
    assert.deepEqual(
      Array.from(
        env.AgyUsage.getChatModelBrands({
          models: ["gemini-4-neon-high", "gemini-4-hydrogen", "claude-opus-5-5-high", "gpt-oss-120b"],
          model_breakdown: [],
        }),
      ),
      ["gemini", "claude"],
    );
    assert.deepEqual(
      Array.from(
        env.AgyUsage.getChatModelBrands({
          models: ["gemini-4-neon-high"],
          model_breakdown: [{ model: "claude-sonnet-5-5-high" }, { model: "gpt-oss-120b" }],
        }),
      ),
      ["gemini", "claude"],
    );
    assert.deepEqual(Array.from(env.AgyUsage.getChatModelBrands({ models: ["gpt-oss-120b"] })), []);

    // renderModelLabel keeps effort inside .model-label-text inside .model-label-wrap for crisp alignment
    const lblHost = env.win.document.createElement("span");
    lblHost.appendChild(env.AgyUsage.renderModelLabel(env.win.document, "claude-sonnet-4-6-high", null, true));
    assert.ok(lblHost.querySelector(".model-label-wrap"));
    assert.ok(lblHost.querySelector(".model-label-text"));
    assert.equal(lblHost.querySelector(".usage-model-effort")?.textContent, " · high");
    assert.equal(lblHost.textContent, "claude-sonnet-4-6 · high (checkpoint)");

    // Switch to Models & Rates tab and verify Gemini/Claude brand icons and .is-claude pool badge
    env.byClass["usage-tab-btn"][0].dispatchEvent({ type: "keydown", key: "ArrowRight" });
    const claudePoolBadges = contentEl.querySelectorAll(".usage-badge").filter((n) => n.classList.contains("is-claude"));
    assert.ok(claudePoolBadges.length >= 1);
    assert.equal(contentEl.querySelectorAll(".usage-badge").some((n) => n.classList.contains("is-amber")), false);
    const tableIcons = contentEl.querySelectorAll(".model-brand-icon");
    assert.equal(tableIcons.filter((n) => n.classList.contains("is-gemini")).length, 1);
    assert.equal(tableIcons.filter((n) => n.classList.contains("is-claude")).length, 1);
    assert.equal(env.AgyUsage.getModelBrand("gemini-pro-orchestrator-neon"), "gemini");
    assert.equal(env.AgyUsage.getModelBrand("Orchestrator (Neon)"), "gemini");
    assert.equal(env.AgyUsage.getModelBrand("Orchestrator (Custom)"), null);

    // Open chat detail and verify step-level model labels render exact Gemini + Claude brand icons (and omit gpt-oss-120b)
    await controller.openChatDetail("cid-brands");
    const detailBody = env.elementsById.get("usage-chat-dialog-body");
    const detailIcons = detailBody.querySelectorAll(".model-brand-icon");
    assert.equal(detailIcons.filter((n) => n.classList.contains("is-gemini")).length, 1);
    assert.equal(detailIcons.filter((n) => n.classList.contains("is-claude")).length, 1);

    controller.destroy();
  } finally {
    env.cleanup();
  }
});

test("AgyUsage.setUsageChildRowsExpanded animates expand/collapse via WAAPI and falls back cleanly for reduced motion", async () => {
  const env = createMockUsageEnv("?view=usage&since=24h");
  try {
    const doc = env.win.document;
    const tr = doc.createElement("tr");
    tr.hidden = true;
    const td = doc.createElement("td");
    const span = doc.createElement("span");
    span.textContent = "Child step";
    td.appendChild(span);
    tr.appendChild(td);

    const animRecords = [];
    const installMockAnimate = (el) => {
      el.animate = (frames, opts) => {
        let res;
        const finished = new Promise((r) => {
          res = r;
        });
        const a = {
          el,
          frames,
          opts,
          finished,
          cancelled: false,
          onfinish: null,
          oncancel: null,
          finish() {
            res();
            this.onfinish?.();
          },
          cancel() {
            this.cancelled = true;
            res();
            this.oncancel?.();
          },
        };
        animRecords.push(a);
        return a;
      };
    };

    const origCreateElement = doc.createElement.bind(doc);
    doc.createElement = (tag) => {
      const node = origCreateElement(tag);
      installMockAnimate(node);
      return node;
    };
    installMockAnimate(tr);
    installMockAnimate(td);

    let reduced = false;
    env.win.matchMedia = () => ({ matches: reduced });
    env.win.getComputedStyle = () => ({ paddingTop: "8px", paddingBottom: "8px" });

    // 1. Expand sets hidden=false immediately and runs WAAPI on td & .usage-row-anim wrapper
    env.AgyUsage.setUsageChildRowsExpanded(doc, env.win, [tr], true);
    assert.equal(tr.hidden, false);
    const wrap = td.children.find((c) => c.classList.contains("usage-row-anim"));
    assert.ok(wrap);
    assert.equal(animRecords.length, 2);
    for (const a of animRecords) a.finish();
    await Promise.resolve();

    // 2. Collapse marks .is-collapsing and keeps hidden=false until animations settle
    animRecords.length = 0;
    env.AgyUsage.setUsageChildRowsExpanded(doc, env.win, [tr], false);
    assert.equal(tr.classList.contains("is-collapsing"), true);
    assert.equal(tr.hidden, false);
    assert.equal(animRecords.length, 2);
    for (const a of animRecords) a.finish();
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(tr.hidden, true);
    assert.equal(tr.classList.contains("is-collapsing"), false);

    // 3. Reduced motion skips WAAPI and toggles synchronously
    animRecords.length = 0;
    reduced = true;
    env.AgyUsage.setUsageChildRowsExpanded(doc, env.win, [tr], true);
    assert.equal(tr.hidden, false);
    assert.equal(animRecords.length, 0);
    env.AgyUsage.setUsageChildRowsExpanded(doc, env.win, [tr], false);
    assert.equal(tr.hidden, true);
    assert.equal(animRecords.length, 0);
  } finally {
    env.cleanup();
  }
});

test("AgyUsage preserves scroll position, expanded rows, histogram Table mode, and focus preventScroll across updates", async () => {
  const env = createMockUsageEnv("?view=usage&since=24h");
  try {
    const usageScrollEl = env.elementsById.get("usage-scroll");
    const tabContentEl = env.elementsById.get("usage-tab-content");
    const calDialog = env.elementsById.get("usage-calibrate-dialog");
    const calCollapsedListEl = env.elementsById.get("usage-cfg-collapsed-projects-list");
    const calCustomRulesListEl = env.elementsById.get("usage-cfg-custom-rules-list");
    const calDeletedProjectsListEl = env.elementsById.get("usage-cfg-deleted-projects-list");

    // Mount calibration scroll wrapper inside calDialog so querySelector(".dialog-body-scroll") finds it
    const calBodyScroll = env.win.document.createElement("div");
    calBodyScroll.className = "dialog-body-scroll";
    calBodyScroll.append(calCollapsedListEl, calCustomRulesListEl, calDeletedProjectsListEl);
    calDialog.appendChild(calBodyScroll);

    const origCreateEl = env.win.document.createElement;
    const focusCallsByKey = [];
    env.win.document.createElement = (tag) => {
      const node = origCreateEl(tag);
      node.scrollTop = 0;
      node.focus = (opts) => {
        focusCallsByKey.push({
          tag: node.tagName,
          pool: node.dataset?.poolCacheToggle || "",
          opts: opts || null,
        });
      };
      return node;
    };

    // Simulate browser clamping scrollTop=0 whenever container children are replaced
    const origTabReplace = tabContentEl.replaceChildren;
    tabContentEl.replaceChildren = (...nodes) => {
      origTabReplace(...nodes);
      usageScrollEl.scrollTop = 0;
    };
    for (const calList of [calCollapsedListEl, calCustomRulesListEl, calDeletedProjectsListEl]) {
      const origListReplace = calList.replaceChildren;
      calList.replaceChildren = (...nodes) => {
        origListReplace(...nodes);
        calBodyScroll.scrollTop = 0;
      };
    }

    const mockOverview = {
      windows: {
        "24h": { chats_total: 1, calls: 4, total_tokens: 11800, total_cost_usd: 4.2, total_cost_excl_cache_usd: 3.1, gemini_cost_usd: 3.0, claude_cost_usd: 1.2 },
      },
      quota: { pricing_mode: "auto", gemini_5h_cap_usd: 100, gemini_weekly_cap_usd: 160, claude_weekly_cap_usd: null, collapsed_projects: [], collapsed_nicknames: {} },
      scan: { transcript_count: 10, scan_ms: 5, scanned_at: "2026-11-29T12:00:00Z" },
    };

    const mockUsage = {
      window: { since: "24h", until: null, cutoff: "2026-11-28T12:00:00Z", upper: "2026-11-29T12:00:00Z" },
      summary: {
        chats_total: 1,
        chats_partial: 0,
        chats_new: 1,
        calls: 4,
        input_tokens: 8000,
        cache_read_tokens: 3000,
        output_tokens: 800,
        total_tokens: 11800,
        cache_hit_ratio: 0.25,
        gemini_cost_usd: 3.0,
        claude_cost_usd: 1.2,
        total_cost_usd: 4.2,
        gemini_cost_excl_cache_usd: 2.1,
        claude_cost_excl_cache_usd: 1.0,
        total_cost_excl_cache_usd: 3.1,
        gemini_tokens: 8500,
        claude_tokens: 3300,
        untagged_tokens: 0,
        unpriced_tokens: 0,
      },
      quota: { pricing_mode: "auto", gemini_5h_cap_usd: 100, gemini_weekly_cap_usd: 160, claude_weekly_cap_usd: null, collapsed_projects: [], collapsed_nicknames: {} },
      projects: [{ id: "proj-agy", name: "agyremote", collapsed: false, transcript_count: 5 }],
      chats: [
        {
          cid: "chat-scroll-1",
          title: "Scroll Persistence Chat",
          project_id: "proj-agy",
          project_name: "agyremote",
          is_collapsed_project: false,
          status: "DONE",
          calls_in_window: 4,
          calls_total: 4,
          input_tokens: 8000,
          cache_read_tokens: 3000,
          output_tokens: 800,
          total_tokens: 11800,
          gemini_cost: 3.0,
          claude_cost: 1.2,
          total_cost: 4.2,
          models: ["gemini-4-neon-high", "claude-opus-5-5-high"],
          model_breakdown: [
            { model: "gemini-4-neon-high", family: "Gemini 4 Neon", pool: "gemini", priced: true, calls: 3, input_tokens: 6000, cache_read_tokens: 2000, output_tokens: 500, total_tokens: 8500, cost_usd: 3.0 },
            { model: "claude-opus-5-5-high", family: "Claude Opus 5.5", pool: "claude", priced: true, calls: 1, input_tokens: 2000, cache_read_tokens: 1000, output_tokens: 300, total_tokens: 3300, cost_usd: 1.2 },
          ],
          last_active: "2026-11-29T11:55:00Z",
          first_ts: "2026-11-28T10:00:00Z",
          subagent_count: 0,
        },
      ],
      models: [
        { model: "gemini-4-neon-high", family: "Gemini 4 Neon", pool: "gemini", priced: true, calls: 3, input_tokens: 6000, cache_read_tokens: 2000, output_tokens: 500, total_tokens: 8500, cost_usd: 3.0 },
        { model: "gemini-4-neon-low", family: "Gemini 4 Neon", pool: "gemini", priced: true, calls: 1, input_tokens: 2000, cache_read_tokens: 1000, output_tokens: 300, total_tokens: 3300, cost_usd: 1.2 },
      ],
      buckets: [
        { label: "11:00", start: "2026-11-29T11:00:00Z", end: "2026-11-29T12:00:00Z", calls: 4, input_tokens: 8000, cache_read_tokens: 3000, output_tokens: 800, total_tokens: 11800, gemini_cost: 3.0, claude_cost: 1.2 },
      ],
      rate_cards: [],
      scan: { transcript_count: 10, scan_ms: 5, scanned_at: "2026-11-29T12:00:00Z" },
    };

    const controller = env.AgyUsage.createUsageController({
      window: env.win,
      document: env.win.document,
      storage: env.win.localStorage,
      isActiveView: () => true,
      apiFetch: async (url) => {
        if (url.startsWith("/api/usage/overview")) return mockOverview;
        if (url.startsWith("/api/usage")) return mockUsage;
        if (url.startsWith("/api/quota")) {
          return { available: true, refreshing: false, fetched_at: "2026-11-29T12:00:00Z", source: "agy", buckets: [] };
        }
        if (url.startsWith("/api/projects")) {
          return { projects: [{ id: "proj-del", name: "OldProj", hidden: true, primaryCwd: "/tmp/old" }] };
        }
        return {};
      },
    });

    await controller.activate({ force: true });

    // 1. Expand chat breakdown row & switch Burn Histogram to Table mode + scroll table wrap
    const chatDiscBtn = tabContentEl.querySelector(".usage-disclosure-btn");
    assert.ok(chatDiscBtn);
    chatDiscBtn.click();
    assert.equal(chatDiscBtn.getAttribute("aria-expanded"), "true");
    assert.equal(tabContentEl.querySelectorAll(".usage-child-row").every((r) => !r.hidden), true);

    const tableModeBtn = tabContentEl.querySelectorAll(".usage-hist-view-btn").find((b) => b.dataset.histView === "table");
    assert.ok(tableModeBtn);
    tableModeBtn.click();
    const bucketWrap = tabContentEl.querySelector(".usage-bucket-table-wrap");
    assert.ok(bucketWrap);
    bucketWrap.scrollTop = 75;

    // 2. Scroll #usage-scroll and trigger background loadAll(), setExternalLiveQuota(), and "Include cache" toggle
    usageScrollEl.scrollTop = 320;
    await controller.refresh();
    assert.equal(usageScrollEl.scrollTop, 320);
    assert.equal(tabContentEl.querySelector(".usage-bucket-table-wrap").scrollTop, 75);
    assert.equal(
      tabContentEl.querySelectorAll(".usage-hist-view-btn").find((b) => b.dataset.histView === "table").getAttribute("aria-pressed"),
      "true",
    );
    assert.equal(tabContentEl.querySelector(".usage-disclosure-btn").getAttribute("aria-expanded"), "true");
    assert.equal(tabContentEl.querySelectorAll(".usage-child-row").every((r) => !r.hidden), true);
    assert.equal(tabContentEl.querySelector(".usage-expand-all-btn").textContent, "Collapse all");

    controller.setExternalLiveQuota({ available: true, refreshing: false, fetched_at: "2026-11-29T12:01:00Z", source: "agy", buckets: [] });
    assert.equal(usageScrollEl.scrollTop, 320);

    // Toggle "Include cache" -> preserves #usage-scroll and focuses with { preventScroll: true }
    focusCallsByKey.length = 0;
    const gemCacheToggle = tabContentEl.querySelectorAll("input").find((i) => i.dataset?.poolCacheToggle === "gemini");
    assert.ok(gemCacheToggle);
    gemCacheToggle.checked = !gemCacheToggle.checked;
    gemCacheToggle.dispatchEvent({ type: "change" });
    assert.equal(usageScrollEl.scrollTop, 320);
    assert.equal(
      focusCallsByKey.find((c) => c.pool === "gemini")?.opts?.preventScroll,
      true,
    );

    // Shortcuts ('1'..'5') keep working while a checkbox toggle has focus, unlike text search input
    env.win.dispatchDocEvent("keydown", {
      key: "1",
      target: gemCacheToggle,
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      preventDefault() {},
    });
    assert.equal(controller.getState().since, "30m");
    const usageSearchEl = env.elementsById.get("usage-search");
    usageSearchEl.tagName = "INPUT";
    usageSearchEl.type = "search";
    env.win.dispatchDocEvent("keydown", {
      key: "2",
      target: usageSearchEl,
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      preventDefault() {},
    });
    assert.equal(controller.getState().since, "30m");
    env.win.dispatchDocEvent("keydown", {
      key: "4",
      target: gemCacheToggle,
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      preventDefault() {},
    });
    assert.equal(controller.getState().since, "24h");

    // 3. Switch to Models tab -> resets scroll to 0, expand model row, then refresh preserves scroll & row expansion
    env.elementsById.get("usage-tab-models").click();
    assert.equal(usageScrollEl.scrollTop, 0);
    const modelDiscBtn = tabContentEl.querySelector(".usage-disclosure-btn");
    assert.ok(modelDiscBtn);
    modelDiscBtn.click();
    assert.equal(modelDiscBtn.getAttribute("aria-expanded"), "true");
    usageScrollEl.scrollTop = 215;
    await controller.refresh();
    assert.equal(usageScrollEl.scrollTop, 215);
    assert.equal(tabContentEl.querySelector(".usage-disclosure-btn").getAttribute("aria-expanded"), "true");
    assert.equal(tabContentEl.querySelectorAll(".usage-child-row").every((r) => !r.hidden), true);
    assert.equal(tabContentEl.querySelector(".usage-expand-all-btn").textContent, "Collapse all");

    // 4. Switching back to Overview resets scroll to 0 while keeping Overview's expanded state & Table mode
    env.elementsById.get("usage-tab-overview").click();
    assert.equal(usageScrollEl.scrollTop, 0);
    assert.equal(tabContentEl.querySelector(".usage-disclosure-btn").getAttribute("aria-expanded"), "true");
    assert.equal(
      tabContentEl.querySelectorAll(".usage-hist-view-btn").find((b) => b.dataset.histView === "table").getAttribute("aria-pressed"),
      "true",
    );

    // 5. Calibration dialog preserves .dialog-body-scroll.scrollTop when collapsed/deleted lists refresh
    calBodyScroll.scrollTop = 140;
    await controller.openCalibrationDialog();
    assert.equal(calBodyScroll.scrollTop, 140);

    controller.destroy();
  } finally {
    env.cleanup();
  }
});
