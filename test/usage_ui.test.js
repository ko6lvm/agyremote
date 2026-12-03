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

  function makeEl(tag = "DIV", id = "", classListInit = []) {
    const attrs = new Map();
    const classes = new Set(classListInit);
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
        if (k === "class") el.className = String(v);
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
      className: {
        enumerable: true,
        get() {
          return [...classes].join(" ");
        },
        set(v) {
          classes.clear();
          String(v || "")
            .split(/\s+/)
            .filter(Boolean)
            .forEach((x) => classes.add(x));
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
    "usage-bucket-btn": [],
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
  for (const bid of ["gemini-5h", "gemini-weekly", "3p-5h", "3p-weekly"]) {
    const b = makeEl("BUTTON", "", ["usage-bucket-btn"]);
    b.dataset.liveBucket = bid;
    byClass["usage-bucket-btn"].push(b);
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
      createElementNS: (_ns, tag) => makeEl(tag),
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
    const chartWrap = fig.querySelector(".usage-histogram-chart-wrap");
    assert.ok(chartWrap);
    assert.equal(chartWrap.getAttribute("role"), "region");
    assert.equal(chartWrap.tabIndex, 0);
    const barGroups = fig.querySelectorAll(".usage-histogram-bar-group");
    assert.equal(barGroups.length, 2);
    barGroups[0].dispatchEvent({ type: "click" });
    const readout = fig.querySelector(".usage-histogram-readout");
    assert.ok(readout.textContent.includes("3 calls"));
    assert.ok(readout.textContent.includes("Gemini $1.25"));

    const bucketWrap = fig.querySelector(".usage-bucket-table-wrap");
    assert.ok(bucketWrap);
    assert.equal(bucketWrap.getAttribute("role"), "region");
    assert.equal(bucketWrap.tabIndex, 0);
    const tableRows = fig.querySelectorAll("tbody")[0].querySelectorAll("tr");
    assert.equal(tableRows.length, 1);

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
    assert.ok(contentEl.querySelectorAll(".usage-window-strip").length === 1);
    assert.ok(contentEl.querySelectorAll(".usage-quota-grid").length === 1);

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
    assert.equal(env.byClass["usage-tab-btn"][1].tabIndex, 0);
    assert.equal(env.byClass["usage-tab-btn"][0].tabIndex, -1);
    const groupRows = contentEl.querySelectorAll(".usage-group-row");
    assert.equal(groupRows.length, 1);
    assert.equal(groupRows[0].getAttribute("role"), null);
    const modelDisclosureBtns = groupRows[0].querySelectorAll(".usage-disclosure-btn");
    assert.equal(modelDisclosureBtns.length, 1);
    assert.equal(modelDisclosureBtns[0].getAttribute("aria-expanded"), "false");
    const modelChildren = contentEl.querySelectorAll(".usage-child-row");
    assert.equal(modelChildren.length, 2);
    assert.equal(modelChildren[0].hidden, true);
    modelDisclosureBtns[0].click();
    assert.equal(modelDisclosureBtns[0].getAttribute("aria-expanded"), "true");
    assert.equal(modelChildren[0].hidden, false);

    // API & Export tab generates /api/usage/export?format=csv and json links and supports non-HTTPS clipboard fallback
    env.byClass["usage-tab-btn"][1].dispatchEvent({ type: "keydown", key: "ArrowRight" });
    assert.equal(contentEl.getAttribute("aria-labelledby"), "usage-tab-export");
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

    // Chat detail dialog opens and populates steps with accessible scroll regions
    await controller.openChatDetail("chat-uuid-1234");
    assert.equal(env.elementsById.get("usage-chat-dialog").open, true);
    assert.equal(env.elementsById.get("btn-usage-chat-open").hidden, false);
    const stepsScroll = env.elementsById.get("usage-chat-dialog-body").querySelector(".usage-steps-scroll");
    assert.ok(stepsScroll);
    assert.equal(stepsScroll.getAttribute("role"), "region");
    assert.equal(stepsScroll.tabIndex, 0);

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
  assert.ok(usageHtml.includes('aria-label="Gemini 5-hour quota window"'));
  assert.ok(usageHtml.includes('aria-label="Claude weekly quota window"'));
  assert.equal(usageHtml.includes('id="btn-usage-sidebar-toggle" class="icon-btn mobile-only"'), false);

  // 2. CSS scrolling & flex-shrink collapse prevention invariants
  const usageScrollRule = /\.usage-scroll\s*\{[\s\S]*?\}/.exec(css)?.[0] || "";
  assert.ok(usageScrollRule.includes("overflow-y: auto;"));
  assert.ok(usageScrollRule.includes("min-height: 0;"));
  assert.ok(usageScrollRule.includes("overscroll-behavior: contain;"));

  const usageBodyRule = /\.usage-body\s*\{[\s\S]*?\}/.exec(css)?.[0] || "";
  assert.ok(usageBodyRule.includes("display: grid;"), ".usage-body must use grid so overflow:clip/hidden cards cannot flex-shrink");
  assert.ok(usageBodyRule.includes("grid-template-columns: minmax(0, 1fr);"));
  assert.ok(usageBodyRule.includes("container: usage-body / inline-size;"));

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

    const contentEl = env.elementsById.get("usage-tab-content");
    const syncStrips = contentEl.querySelectorAll(".usage-sync-strip");
    assert.equal(syncStrips.length, 1);
    assert.ok(syncStrips[0].textContent.includes("Linux $11.50 (live)"));
    assert.ok(syncStrips[0].textContent.includes("Mac $3.80"));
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

    // 4. Big list of chats renders MON tag, mon cost subline, and hides Open button on unattributed bucket
    assert.ok(contentEl.textContent.includes("MON"));
    assert.ok(contentEl.textContent.includes("S3 ×1"));
    assert.ok(contentEl.textContent.includes("mon ~$0.11"));
    const openBtns = contentEl.querySelectorAll(".usage-open-chat-btn");
    assert.equal(openBtns.length, 1); // Only chat-mon-1, NOT __safety_monitors__

    // 5. Clicking "Filter to monitors" button fetches pool=monitors
    const filterBtn = contentEl.querySelectorAll(".usage-monitor-filter-btn")[0];
    filterBtn.click();
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(fetchUrls.some((u) => u.startsWith("/api/usage?") && u.includes("pool=monitors")));

    // 6. Chat detail modal shows red Safety Monitors banner and keeps Stage 3 ungrouped while grouping Stage 2
    await controller.openChatDetail("chat-mon-1");
    const detailBody = env.elementsById.get("usage-chat-dialog-body");
    assert.ok(detailBody.textContent.includes("Safety monitors in window: 3 call(s)"));
    assert.ok(detailBody.textContent.includes("MON S3"));
    assert.ok(detailBody.textContent.includes("MON S2"));
    assert.ok(detailBody.textContent.includes("~70,000"));
    const monRows = detailBody.querySelectorAll(".usage-row-monitor");
    assert.ok(monRows.length >= 2); // Stage 3 single row + Stage 2 group header (and nested children)

    controller.destroy();
  } finally {
    env.cleanup();
  }
});
