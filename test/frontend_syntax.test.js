import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const ROOT_DIR = path.resolve(import.meta.dirname, "..");

function collectJsFiles(relDir) {
  const fullDir = path.join(ROOT_DIR, relDir);
  return fs
    .readdirSync(fullDir, { withFileTypes: true })
    .filter((d) => d.isFile() && d.name.endsWith(".js"))
    .map((d) => path.join(relDir, d.name));
}

test("all backend and frontend JS files pass individual node --check syntax validation", () => {
  const files = ["server.js", ...collectJsFiles("lib"), ...collectJsFiles("public"), ...collectJsFiles("test")];
  for (const relPath of files) {
    execFileSync(process.execPath, ["--check", path.join(ROOT_DIR, relPath)], {
      stdio: "pipe",
    });
  }
});

test("public/app.js and public/usage_ui.js boot cleanly against index.html DOM IDs and update ACP status", async () => {
  const html = fs.readFileSync(path.join(ROOT_DIR, "public/index.html"), "utf8");
  const usageJs = fs.readFileSync(path.join(ROOT_DIR, "public/usage_ui.js"), "utf8");
  const js = fs.readFileSync(path.join(ROOT_DIR, "public/app.js"), "utf8");
  const htmlIds = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));

  const makeEl = (tag = "DIV", id = "") => {
    const el = {
      id,
      tagName: tag,
      dataset: {},
      style: { setProperty() {}, removeProperty() {} },
      classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
      hidden: false,
      textContent: "",
      innerHTML: "",
      value: "",
      checked: false,
      disabled: false,
      open: false,
      scrollTop: 0,
      scrollHeight: 0,
      clientHeight: 600,
      childNodes: [],
      children: [],
      childElementCount: 0,
      addEventListener() {},
      removeEventListener() {},
      setAttribute() {},
      getAttribute() { return null; },
      removeAttribute() {},
      hasAttribute() { return false; },
      closest() { return makeEl(); },
      querySelector() { return makeEl(); },
      querySelectorAll() { return []; },
      append(...nodes) { this.childNodes.push(...nodes); this.childElementCount = this.childNodes.length; },
      appendChild(c) { this.childNodes.push(c); this.childElementCount = this.childNodes.length; return c; },
      replaceChildren(...nodes) { this.childNodes = [...nodes]; this.childElementCount = this.childNodes.length; },
      focus() {},
      select() {},
      scrollTo(opts) {
        if (!el._scrollToCalls) el._scrollToCalls = [];
        el._scrollToCalls.push(opts);
        if (opts && typeof opts.top === "number") el.scrollTop = opts.top;
      },
      scrollIntoView() {},
      getBoundingClientRect() { return { top: 0, left: 0, right: 0, bottom: 0, width: 100, height: 100 }; },
      matches() { return false; },
      getAnimations() { return []; },
      showPopover() {},
      hidePopover() {},
      showModal() { el.open = true; },
      close() { el.open = false; },
    };
    return el;
  };

  const elCache = new Map();
  const getEl = (id) => {
    if (!htmlIds.has(id)) return null;
    if (!elCache.has(id)) elCache.set(id, makeEl("DIV", id));
    return elCache.get(id);
  };

  const missingIds = [];
  for (const src of [js, usageJs]) {
    for (const m of src.matchAll(/\bgetElementById\("([^"]+)"\)/g)) {
      if (!htmlIds.has(m[1])) missingIds.push(m[1]);
    }
  }
  assert.deepEqual(missingIds, []);

  const fetchCalls = [];
  const timers = [];
  const intervals = [];
  const store = new Map();
  const win = {
    document: {
      documentElement: makeEl("HTML", "html"),
      body: makeEl("BODY", "body"),
      fonts: { ready: Promise.resolve() },
      getElementById: (id) => getEl(id),
      querySelector: () => makeEl(),
      querySelectorAll: () => [],
      createElement: (tag) => makeEl(String(tag || "div").toUpperCase()),
      createElementNS: (_ns, tag) => makeEl(String(tag || "svg").toUpperCase()),
      createTextNode: (t) => ({ nodeType: 3, data: String(t), nodeValue: String(t) }),
      createDocumentFragment: () => makeEl("#FRAG"),
      addEventListener() {},
      removeEventListener() {},
    },
    location: {
      protocol: "http:",
      host: "127.0.0.1:5003",
      pathname: "/",
      search: "",
      origin: "http://127.0.0.1:5003",
      replace() {},
    },
    history: {
      replaceState() {},
    },
    navigator: {
      clipboard: {
        async writeText() {},
      },
    },
    innerWidth: 1280,
    innerHeight: 800,
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    CSS: { supports: () => true, escape: (s) => String(s) },
    HTMLElement: { prototype: {} },
    HTMLButtonElement: { prototype: {} },
    ResizeObserver: class { observe() {} disconnect() {} },
    WebSocket: class {
      constructor() { this.readyState = 1; }
      addEventListener() {}
      send() {}
      close() {}
    },
    requestAnimationFrame: (fn) => {
      const id = setTimeout(fn, 0);
      timers.push(id);
      return id;
    },
    cancelAnimationFrame: (id) => clearTimeout(id),
    setTimeout: (fn, ms) => {
      if (ms > 100) return 0;
      const id = setTimeout(fn, ms);
      timers.push(id);
      return id;
    },
    clearTimeout: (id) => clearTimeout(id),
    setInterval: () => {
      const id = intervals.length + 1;
      intervals.push(id);
      return id;
    },
    clearInterval() {},
    __winListeners: {},
    addEventListener(t, fn) { (win.__winListeners[t] ||= []).push(fn); },
    removeEventListener(t, fn) {
      if (win.__winListeners[t]) win.__winListeners[t] = win.__winListeners[t].filter((f) => f !== fn);
    },
    dispatchEvent(ev) {
      for (const fn of win.__winListeners[ev.type] || []) fn(ev);
    },
    getComputedStyle: () => ({ display: "block" }),
    fetch: async (url) => {
      fetchCalls.push(url);
      if (url === "/api/bootstrap") {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              acp: { connected: true, version: "1.5.19", name: "Antigravity ACP Server" },
              sessions: [],
              workspaces: [],
              settings: {
                defaultCwd: "/tmp",
                density: "comfortable",
                allowlist: [],
                defaultModel: "gemini-4-neon",
                defaultEffort: "high",
                defaultMode: "default",
                quotaTtl: "0",
              },
              usingDefaultPassword: false,
              bindAddr: "127.0.0.1:5003",
            }),
        };
      }
      return { ok: true, status: 200, text: async () => "{}" };
    },
  };
  win.window = win;
  win.globalThis = win;
  win.console = console;
  win.AbortController = AbortController;
  win.URL = URL;
  win.URLSearchParams = URLSearchParams;
  win.structuredClone = structuredClone;

  try {
    vm.runInNewContext(usageJs, win, { filename: "public/usage_ui.js" });
    vm.runInNewContext(js, win, { filename: "public/app.js" });
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(typeof win.AgyUsage?.createUsageController, "function");
    assert.ok(fetchCalls.includes("/api/bootstrap"));
    assert.equal(getEl("acp-status-text")?.textContent, "agy acp 1.5.19 · live");
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

test("public/app.js reconciles /compact messages without duplicates, renders compaction markers, groups sidebar projects with finished-only unread dots, and converts bullet lists after text", async () => {
  const html = fs.readFileSync(path.join(ROOT_DIR, "public/index.html"), "utf8");
  const js = fs.readFileSync(path.join(ROOT_DIR, "public/app.js"), "utf8");
  const htmlIds = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));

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
    parent.childElementCount = parent.childNodes.length;
    return flat[0] || null;
  }

  function makeNodeBase() {
    return {
      parentNode: null,
      childNodes: [],
      get firstChild() { return this.childNodes[0] || null; },
      get lastChild() { return this.childNodes[this.childNodes.length - 1] || null; },
      get previousSibling() {
        const siblings = this.parentNode?.childNodes || [];
        const i = siblings.indexOf(this);
        return i > 0 ? siblings[i - 1] : null;
      },
      get nextSibling() {
        const siblings = this.parentNode?.childNodes || [];
        const i = siblings.indexOf(this);
        return i >= 0 && i + 1 < siblings.length ? siblings[i + 1] : null;
      },
      get previousElementSibling() {
        let p = this.previousSibling;
        while (p && p.nodeType !== 1) p = p.previousSibling;
        return p || null;
      },
      get nextElementSibling() {
        let n = this.nextSibling;
        while (n && n.nodeType !== 1) n = n.nextSibling;
        return n || null;
      },
      get isConnected() {
        let cur = this;
        while (cur?.parentNode) cur = cur.parentNode;
        return cur?.id === "body" || cur?.tagName === "BODY" || Boolean(cur?._isDocRoot);
      },
      remove() {
        if (!this.parentNode) return;
        const arr = this.parentNode.childNodes;
        const i = arr.indexOf(this);
        if (i >= 0) arr.splice(i, 1);
        this.parentNode = null;
      },
      replaceWith(...nodes) {
        if (!this.parentNode) return;
        wireParent(this.parentNode, nodes, this);
        this.remove();
      },
    };
  }

  const makeEl = (tag = "DIV", id = "") => {
    const base = makeNodeBase();
    const attrs = new Map();
    const classes = new Set();
    const listeners = new Map();
    const el = Object.assign(base, {
      nodeType: 1,
      id,
      tagName: tag,
      _isDocRoot: id === "prompt-input",
      dataset: {},
      style: { setProperty() {}, removeProperty() {} },
      classList: {
        add(...xs) { xs.forEach((x) => classes.add(x)); el.className = [...classes].join(" "); },
        remove(...xs) { xs.forEach((x) => classes.delete(x)); el.className = [...classes].join(" "); },
        toggle(x, f) {
          const on = f === undefined ? !classes.has(x) : Boolean(f);
          if (on) classes.add(x); else classes.delete(x);
          el.className = [...classes].join(" ");
        },
        contains(x) { return classes.has(x); },
      },
      hidden: false,
      innerHTML: "",
      value: "",
      checked: false,
      disabled: false,
      open: false,
      scrollTop: 0,
      scrollHeight: 0,
      clientHeight: 600,
      children: [],
      childElementCount: 0,
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      removeEventListener() {},
      dispatchEvent(ev) {
        for (const fn of listeners.get(ev.type) || []) fn(ev);
      },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.get(k) ?? null; },
      removeAttribute(k) { attrs.delete(k); },
      hasAttribute(k) { return attrs.has(k); },
      contains(target) {
        if (target === el) return true;
        return (el.childNodes || []).some((c) => c === target || c.contains?.(target));
      },
      closest(sel) {
        const wanted = String(sel || "").split(",").map((s) => s.trim().toLowerCase());
        let cur = el;
        while (cur) {
          if (cur.nodeType === 1) {
            const t = cur.tagName.toLowerCase();
            if (wanted.some((w) => w === t || (w.includes(".") && `${t}.${cur.className.split(" ").join(".")}` === w))) {
              return cur;
            }
          }
          cur = cur.parentNode;
        }
        return null;
      },
      querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const parts = String(sel || "").split(",").map((s) => s.trim());
        const out = [];
        const walk = (n) => {
          for (const c of n.childNodes || []) {
            if (c.nodeType === 1) {
              const hit = parts.some((p) => {
                if (p.startsWith(".")) return c.classList.contains(p.slice(1));
                return c.tagName.toLowerCase() === p.toLowerCase();
              });
              if (hit) out.push(c);
              walk(c);
            }
          }
        };
        walk(el);
        return out;
      },
      append(...nodes) { wireParent(el, nodes); },
      appendChild(c) { wireParent(el, [c]); return c; },
      insertBefore(n, ref) { return wireParent(el, [n], ref); },
      replaceWith(...nodes) {
        if (!el.parentNode) return;
        const p = el.parentNode;
        const ref = el;
        wireParent(p, nodes, ref);
        el.remove();
      },
      replaceChildren(...nodes) { el.childNodes = []; wireParent(el, nodes); },
      focus() {},
      select() {},
      scrollTo(opts) {
        if (!el._scrollToCalls) el._scrollToCalls = [];
        el._scrollToCalls.push(opts);
        if (opts && typeof opts.top === "number") el.scrollTop = opts.top;
      },
      scrollIntoView() {},
      getBoundingClientRect() { return { top: 0, left: 0, right: 0, bottom: 0, width: 100, height: 100 }; },
      matches() { return false; },
      getAnimations() { return []; },
      showPopover() {},
      hidePopover() {},
      showModal() { el.open = true; },
      close() { el.open = false; },
    });
    Object.defineProperties(el, {
      className: {
        enumerable: true,
        get() { return [...classes].join(" "); },
        set(v) {
          classes.clear();
          String(v || "").split(/\s+/).filter(Boolean).forEach((x) => classes.add(x));
        },
      },
      textContent: {
        enumerable: true,
        get() {
          return (el.childNodes || [])
            .map((c) => (c.nodeType === 3 ? (c.data ?? c.nodeValue ?? "") : c.textContent))
            .join("");
        },
        set(v) {
          const s = String(v ?? "");
          if (!s) el.childNodes = [];
          else el.childNodes = [makeText(s, el)];
        },
      },
    });
    return el;
  };

  function makeText(s, parent = null) {
    const base = makeNodeBase();
    return Object.assign(base, {
      nodeType: 3,
      parentNode: parent,
      data: String(s),
      get nodeValue() { return this.data; },
      set nodeValue(v) { this.data = String(v); },
      get textContent() { return this.data; },
      set textContent(v) { this.data = String(v); },
    });
  }

  class MockRange {
    constructor() {
      this.startContainer = null;
      this.startOffset = 0;
      this.endContainer = null;
      this.endOffset = 0;
      this.collapsed = true;
    }
    get commonAncestorContainer() {
      if (this.startContainer === this.endContainer) return this.startContainer;
      if (!this.startContainer) return this.endContainer;
      if (!this.endContainer) return this.startContainer;
      const ancestors = new Set();
      let cur = this.startContainer;
      while (cur) { ancestors.add(cur); cur = cur.parentNode; }
      cur = this.endContainer;
      while (cur) { if (ancestors.has(cur)) return cur; cur = cur.parentNode; }
      return this.startContainer.parentNode || this.startContainer;
    }
    setStart(c, o) { this.startContainer = c; this.startOffset = o; this.collapsed = (c === this.endContainer && o === this.endOffset); }
    setEnd(c, o) { this.endContainer = c; this.endOffset = o; this.collapsed = (c === this.startContainer && o === this.startOffset); }
    setStartBefore(n) { this.setStart(n.parentNode, n.parentNode.childNodes.indexOf(n)); }
    setStartAfter(n) { this.setStart(n.parentNode, n.parentNode.childNodes.indexOf(n) + 1); }
    setEndAfter(n) { this.setEnd(n.parentNode, n.parentNode.childNodes.indexOf(n) + 1); }
    collapse(toStart) {
      if (toStart) { this.endContainer = this.startContainer; this.endOffset = this.startOffset; }
      else { this.startContainer = this.endContainer; this.startOffset = this.endOffset; }
      this.collapsed = true;
    }
    _visitSlice(fn) {
      const walk = (n) => {
        if (n.nodeType === 3) {
          const from = n === this.startContainer ? this.startOffset : 0;
          const to = n === this.endContainer ? this.endOffset : n.data.length;
          return fn({ type: "text", node: n, from, to });
        }
        const kids = [...(n.childNodes || [])];
        const from = n === this.startContainer ? this.startOffset : 0;
        const to = n === this.endContainer ? this.endOffset : kids.length;
        for (let k = from; k < to; k++) walk(kids[k]);
      };
      if (this.startContainer === this.endContainer) {
        walk(this.startContainer);
      } else {
        const p = this.commonAncestorContainer;
        const kids = [...(p.childNodes || [])];
        const sIdx = this.startContainer === p ? this.startOffset : kids.indexOf(this.startContainer);
        const eIdx = this.endContainer === p ? this.endOffset - 1 : kids.indexOf(this.endContainer);
        for (let k = Math.max(0, sIdx); k <= Math.min(kids.length - 1, eIdx); k++) {
          const cur = kids[k];
          if (cur === this.startContainer && cur.nodeType === 3) {
            fn({ type: "text", node: cur, from: this.startOffset, to: cur.data.length });
          } else if (cur === this.endContainer && cur.nodeType === 3) {
            fn({ type: "text", node: cur, from: 0, to: this.endOffset });
          } else {
            fn({ type: "whole", node: cur });
          }
        }
      }
    }
    toString() {
      let s = "";
      this._visitSlice((seg) => {
        if (seg.type === "text") s += seg.node.data.slice(seg.from, seg.to);
        else s += seg.node.textContent || "";
      });
      return s;
    }
    cloneContents() {
      const frag = makeEl("#FRAG");
      this._visitSlice((seg) => {
        if (seg.type === "text") {
          const part = seg.node.data.slice(seg.from, seg.to);
          if (part) frag.appendChild(makeText(part));
        } else if (seg.node.nodeType === 3) {
          frag.appendChild(makeText(seg.node.data));
        } else {
          frag.appendChild(makeEl(seg.node.tagName));
        }
      });
      return frag;
    }
    extractContents() {
      const frag = makeEl("#FRAG");
      const toRemove = [];
      this._visitSlice((seg) => {
        if (seg.type === "text") {
          const part = seg.node.data.slice(seg.from, seg.to);
          if (part) frag.appendChild(makeText(part));
          seg.node.data = seg.node.data.slice(0, seg.from) + seg.node.data.slice(seg.to);
          if (!seg.node.data) toRemove.push(seg.node);
        } else {
          toRemove.push(seg.node);
          frag.appendChild(seg.node);
        }
      });
      for (const n of toRemove) {
        if (!frag.childNodes.includes(n)) n.remove();
      }
      return frag;
    }
    deleteContents() {
      const toRemove = [];
      this._visitSlice((seg) => {
        if (seg.type === "text") {
          seg.node.data = seg.node.data.slice(0, seg.from) + seg.node.data.slice(seg.to);
          if (!seg.node.data) toRemove.push(seg.node);
        } else {
          toRemove.push(seg.node);
        }
      });
      toRemove.forEach((n) => n.remove());
    }
  }

  const elCache = new Map();
  const getEl = (id) => {
    if (!htmlIds.has(id)) return null;
    if (!elCache.has(id)) elCache.set(id, makeEl("DIV", id));
    return elCache.get(id);
  };

  let curSelectionRange = null;
  let fakeWs = null;
  const timers = [];
  const mockQueue = [];
  const copiedTexts = [];
  const win = {
    __copiedTexts: copiedTexts,
    navigator: {
      clipboard: {
        async writeText(t) {
          copiedTexts.push(String(t));
        },
      },
    },
    document: {
      hidden: false,
      documentElement: makeEl("HTML", "html"),
      body: makeEl("BODY", "body"),
      fonts: { ready: Promise.resolve() },
      getElementById: (id) => getEl(id),
      querySelector: () => makeEl(),
      querySelectorAll: () => [],
      createElement: (tag) => makeEl(String(tag || "div").toUpperCase()),
      createTextNode: (t) => makeText(t),
      createDocumentFragment: () => Object.assign(makeEl("#FRAG"), { nodeType: 11 }),
      createRange: () => new MockRange(),
      addEventListener() {},
      removeEventListener() {},
    },
    location: { protocol: "http:", host: "127.0.0.1:5003", pathname: "/", replace() {} },
    innerWidth: 1280,
    innerHeight: 800,
    localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    CSS: { supports: () => true, escape: (s) => String(s) },
    HTMLElement: { prototype: {} },
    HTMLButtonElement: { prototype: {} },
    Range: MockRange,
    getSelection: () => ({
      rangeCount: curSelectionRange ? 1 : 0,
      getRangeAt: () => curSelectionRange,
      removeAllRanges: () => { curSelectionRange = null; },
      addRange: (r) => { curSelectionRange = r; },
    }),
    ResizeObserver: class { observe() {} disconnect() {} },
    WebSocket: class {
      static OPEN = 1;
      constructor(url = "") {
        this.url = String(url);
        this.readyState = 1;
        this._h = {};
        this.sent = [];
        if (!fakeWs || this.url.includes("/ws/acp")) fakeWs = this;
      }
      addEventListener(t, fn) { (this._h[t] ||= []).push(fn); }
      emitMessage(obj) { (this._h.message || []).forEach((fn) => fn({ data: JSON.stringify(obj) })); }
      emitClose(code, reason = "") { this.readyState = 3; (this._h.close || []).forEach((fn) => fn({ code, reason })); }
      send(d) { this.sent.push(String(d)); }
      close() {}
    },
    requestAnimationFrame: (fn) => { const id = setTimeout(fn, 0); timers.push(id); return id; },
    cancelAnimationFrame: (id) => clearTimeout(id),
    setTimeout: (fn, ms) => { if (ms > 100) return 0; const id = setTimeout(fn, ms); timers.push(id); return id; },
    clearTimeout: (id) => clearTimeout(id),
    setInterval: () => 1,
    clearInterval() {},
    __winListeners: {},
    addEventListener(t, fn) { (win.__winListeners[t] ||= []).push(fn); },
    removeEventListener(t, fn) {
      if (win.__winListeners[t]) win.__winListeners[t] = win.__winListeners[t].filter((f) => f !== fn);
    },
    dispatchEvent(ev) {
      for (const fn of win.__winListeners[ev.type] || []) fn(ev);
    },
    getComputedStyle: () => ({ display: "block" }),
    fetch: async (url, init = {}) => {
      const method = String(init?.method || "GET").toUpperCase();
      let reqBody = null;
      if (typeof init?.body === "string" && init.body) {
        try {
          reqBody = JSON.parse(init.body);
        } catch {
          reqBody = init.body;
        }
      }
      if (win.__fetchLog) win.__fetchLog.push({ url, method, headers: init?.headers || {}, body: reqBody });

      let payload;
      let status = 200;
      let ok = true;
      const metaMatch = /^\/api\/sessions\/([^/]+)\/meta$/.exec(url);
      if (url === "/api/bootstrap") {
        payload = {
          version: "0.2.1",
          server: { version: "0.2.1", startedAt: "2026-11-29T06:38:02.000Z", pid: 42424 },
          acp: { connected: true, version: "1.5.19", name: "Mock ACP" },
          sessions: [
            { sessionId: "s-active", cwd: "/home/u/Projects/agyremote", title: "Active Chat", updatedAt: "2026-11-28T22:00:00Z", archived: false },
            { sessionId: "s-bg", cwd: "/home/u/Projects/quotatracker", title: "BG Chat", updatedAt: "2026-11-28T21:00:00Z", archived: false },
            { sessionId: "s-arch", cwd: "/home/u/Projects/agyremote", title: "Old Archived", updatedAt: "2026-11-28T18:00:00Z", archived: true },
          ],
          workspaces: [],
          skillCommands: [{ name: "/fallen-review", desc: "Hack Club Fallen audit.", scope: "global" }],
          settings: { defaultCwd: "/home/u/Projects/agyremote", sandbox: false, allowlist: [] },
          usingDefaultPassword: false,
          bindAddr: "127.0.0.1:5003",
        };
      } else if (metaMatch && method === "PATCH") {
        payload = {
          ok: true,
          sessionId: decodeURIComponent(metaMatch[1]),
          meta: {
            archived: Boolean(reqBody?.archived),
            archivedAt: reqBody?.archived ? "2026-11-28T23:30:00Z" : null,
          },
        };
      } else if (url === "/api/workspaces" && method === "POST") {
        const cleanName = String(reqBody?.name || "").trim();
        const rawParent = String(reqBody?.parentDir || "~/Projects").trim() || "~/Projects";
        if (cleanName === "existing-app") {
          ok = false;
          status = 409;
          payload = { error: `Folder already exists: ${rawParent}/${cleanName}` };
        } else {
          ok = true;
          status = 201;
          const absParent = rawParent.startsWith("~/")
            ? `/home/u/${rawParent.slice(2)}`
            : rawParent === "~"
              ? "/home/u"
              : rawParent;
          const createdPath = `${absParent}/${cleanName}`;
          const createdLabel = `${rawParent}/${cleanName}`;
          const ws = {
            path: createdPath,
            label: createdLabel,
            name: cleanName,
            parentDir: absParent,
            parentLabel: rawParent,
            gitInitialized: Boolean(reqBody?.initGit),
            gitError: null,
          };
          payload = {
            ok: true,
            workspace: ws,
            workspaces: [{ path: createdPath, label: createdLabel }],
          };
        }
      } else if (url === "/api/sessions" && method === "POST") {
        const cwd = reqBody?.cwd || "/home/u/Projects/agyremote";
        const extra = Array.isArray(reqBody?.additionalDirectories) ? reqBody.additionalDirectories : [];
        payload = {
          sessionId: "s-created-draft",
          cwd,
          projectId: cwd.includes("hmg-phone-profiles") ? "proj-ioniq5" : "proj-agy",
          projectName: cwd.includes("hmg-phone-profiles") ? "ioniq5" : "agyremote",
          projectKey: cwd.includes("hmg-phone-profiles") ? "proj-ioniq5" : "proj-agy",
          projectCwd: cwd,
          projectWorkspacePaths: [cwd, ...extra],
          title: "New conversation",
          acpTitle: "New conversation",
          messages: [],
          configOptions: [],
          availableCommands: [],
          acpAttached: true,
        };
      } else if (url.startsWith("/api/sessions/s-frozen/history")) {
        payload = {
          source: "disk",
          hasDiskHistory: true,
          acpAttached: false,
          sessionId: "s-frozen",
          cwd: "/home/u/Projects/agyremote",
          messages: [
            { id: "turn-0-m-0", role: "user", text: "Check frozen chat" },
            { id: "turn-0-m-1", role: "assistant", blocks: [{ type: "prose", markdown: "Full completed answer from disk." }] },
          ],
          totalMessages: 2,
        };
      } else if (url.startsWith("/api/sessions/s-20-agy/history")) {
        payload = {
          source: "disk",
          hasDiskHistory: true,
          acpAttached: false,
          sessionId: "s-20-agy",
          cwd: "/home/u/Projects/agyremote",
          projectId: "proj-agy",
          projectName: "agyremote",
          projectKey: "proj-agy",
          projectCwd: "/home/u/Projects/agyremote",
          messages: [],
        };
      } else if (url.startsWith("/api/sessions/s-20-ioniq/history")) {
        payload = {
          source: "disk",
          hasDiskHistory: true,
          acpAttached: false,
          sessionId: "s-20-ioniq",
          cwd: "/home/u/Projects/hmg-phone-profiles",
          projectId: "proj-ioniq5",
          projectName: "ioniq5",
          projectKey: "proj-ioniq5",
          projectCwd: "/home/u/Projects/hmg-phone-profiles",
          messages: [],
        };
      } else if (url.startsWith("/api/sessions/s-20-un/history")) {
        payload = {
          source: "disk",
          hasDiskHistory: true,
          acpAttached: false,
          sessionId: "s-20-un",
          cwd: "",
          projectId: "",
          projectName: "",
          projectKey: "__unassigned__",
          projectCwd: "",
          messages: [],
        };
      } else if (url.startsWith("/api/sessions/s-20-gen/history")) {
        payload = {
          source: "disk",
          hasDiskHistory: true,
          acpAttached: false,
          sessionId: "s-20-gen",
          cwd: "",
          projectId: "proj-gen",
          projectName: "general",
          projectKey: "proj-gen",
          projectCwd: "",
          messages: [],
        };
      } else if (url.startsWith("/api/workspace/changes")) {
        const uObj = new URL(url, "http://127.0.0.1");
        const chCwd = uObj.searchParams.get("cwd") || "";
        payload = chCwd
          ? {
              isGitRepo: true,
              branch: "beta",
              files: [{ id: "app.js", name: "app.js", status: "modified", addCount: 2, delCount: 1, lines: [] }],
            }
          : { isGitRepo: false, noWorkspace: true, branch: null, files: [] };
      } else if (url.startsWith("/api/workspace/tree")) {
        const uObj = new URL(url, "http://127.0.0.1");
        const trCwd = uObj.searchParams.get("cwd") || "";
        payload = trCwd
          ? { path: "", nodes: [{ type: "file", name: "server.js", path: "server.js", source: "workspace" }] }
          : { path: "", nodes: [], noWorkspace: true };
      } else if (url.endsWith("/swarm")) {
        payload = { available: false, members: [], messages: [] };
      } else if (/^\/api\/questions\/([^/]+)$/.test(url) && method === "POST") {
        const qApiM = /^\/api\/questions\/([^/]+)$/.exec(url);
        const act = reqBody?.cancelled || reqBody?.action === "cancel" ? "cancel" : reqBody?.action || "accept";
        payload = {
          ok: true,
          requestId: decodeURIComponent(qApiM[1]),
          action: act,
          answers: act === "cancel" ? ["Skipped"] : ["SQLite", "Auth, CLI"],
        };
      } else if (/^\/api\/sessions\/([^/]+)\/handoff\/preview$/.test(url) && method === "POST") {
        const hpM = /^\/api\/sessions\/([^/]+)\/handoff\/preview$/.exec(url);
        const hSid = decodeURIComponent(hpM[1]);
        const targetProv = reqBody?.targetProvider === "opencode" ? "opencode" : "agy";
        payload = {
          markdown: `# Handoff Brief (${hSid})\n- Context from previous turns.`,
          stats: { estTokens: 1400, charCount: 5600, omittedTurns: 0, totalMessages: 2, includedMessages: 2 },
          costEstimate:
            targetProv === "opencode"
              ? { estCostUsd: null, costKind: "pending_live" }
              : { estCostUsd: 0.0042, costKind: "estimated_api" },
          artifacts: [{ name: "implementation_plan.md", bytes: 420, defaultSelected: true }],
          selectedArtifactNames: ["implementation_plan.md"],
          fromProvider: reqBody?.fromProvider || "agy",
          fromModelLabel: "Gemini 4 Neon",
          toProvider: targetProv,
          toModelLabel: reqBody?.toModelLabel || (targetProv === "opencode" ? "OpenCode" : "Antigravity"),
          cwd: reqBody?.cwd || "/home/u/Projects/agyremote",
          needsWorkspacePick: false,
        };
      } else if (/^\/api\/sessions\/([^/]+)\/prompt$/.test(url.split("?")[0]) && method === "POST") {
        const cleanPromptUrl = url.split("?")[0];
        const pApiM = /^\/api\/sessions\/([^/]+)\/prompt$/.exec(cleanPromptUrl);
        const sid = decodeURIComponent(pApiM[1]);
        if (win.__promptNotLoadedOnce) {
          win.__promptNotLoadedOnce = false;
          status = 404;
          ok = false;
          payload = { error: "Session is not loaded" };
        } else if (reqBody?.pendingSwitch) {
          const swTarget = reqBody.pendingSwitch.targetProvider === "opencode" ? "opencode" : "agy";
          payload = {
            ok: true,
            switched: true,
            busy: true,
            busyStartedAt: "2026-12-03T10:00:00Z",
            sessionId: sid,
            activeSessionId: `${swTarget}-seg-new`,
            provider: swTarget,
            userMessage: reqBody?.text
              ? {
                  id: "seg1:msg-1",
                  role: "user",
                  text: reqBody.text,
                  attachments: [],
                  segmentIndex: 1,
                }
              : null,
            banner: {
              id: "switch-1",
              role: "provider_switch",
              segmentIndex: 1,
              segmentSessionId: `${swTarget}-seg-new`,
              fromProvider: swTarget === "opencode" ? "agy" : "opencode",
              toProvider: swTarget,
              fromModelLabel: "Gemini 4 Neon",
              toModelLabel: reqBody.pendingSwitch.toModelLabel || "Grok 4",
              estTokens: 1400,
              estCostUsd: null,
              actualCostUsd: null,
              costKind: swTarget === "opencode" ? "pending_live" : "estimated_api",
              costRecorded: false,
              briefMarkdown: reqBody.pendingSwitch.handoffMarkdown || "# Handoff Brief",
            },
            configOptions: [
              {
                id: "model",
                category: "model",
                currentValue: reqBody.pendingSwitch.model || "openrouter/x-ai/grok-4",
                options: [{ value: "openrouter/x-ai/grok-4", name: "Grok 4" }],
              },
            ],
            availableCommands: [],
            modelState: null,
            thread: {
              threadId: sid,
              activeSessionId: `${swTarget}-seg-new`,
              activeProvider: swTarget,
              segmentCount: 2,
              providers: ["agy", "opencode"],
              canDelete: false,
            },
          };
        } else if (reqBody?.queueIfBusy) {
          const item = {
            id: `q-item-${mockQueue.length + 1}`,
            text: reqBody.text || "",
            attachments: Array.isArray(reqBody.attachments) ? reqBody.attachments : [],
            displayAttachments: [],
            forcePhase: reqBody.forcePhase || null,
          };
          mockQueue.push(item);
          const serialized = mockQueue.map((x) => ({
            id: x.id,
            text: x.text,
            displayAttachments: x.displayAttachments,
            attachmentCount: x.attachments.length,
          }));
          payload = {
            ok: true,
            sessionId: sid,
            queued: true,
            queueItem: serialized[serialized.length - 1],
            queuedMessages: serialized,
          };
        } else {
          payload = { ok: true, sessionId: sid };
        }
      } else if (/^\/api\/sessions\/([^/]+)\/queue\/([^/]+)\/send$/.test(url) && method === "POST") {
        const sM = /^\/api\/sessions\/([^/]+)\/queue\/([^/]+)\/send$/.exec(url);
        const iid = decodeURIComponent(sM[2]);
        const idx = mockQueue.findIndex((x) => x.id === iid);
        if (idx >= 0) mockQueue.splice(idx, 1);
        payload = { ok: true, sessionId: decodeURIComponent(sM[1]) };
      } else if (/^\/api\/sessions\/([^/]+)\/queue\/([^/]+)$/.test(url) && method === "DELETE") {
        const dM = /^\/api\/sessions\/([^/]+)\/queue\/([^/]+)$/.exec(url);
        const iid = decodeURIComponent(dM[2]);
        const idx = mockQueue.findIndex((x) => x.id === iid);
        const [removed] = idx >= 0 ? mockQueue.splice(idx, 1) : [null];
        payload = {
          ok: true,
          removed,
          queuedMessages: mockQueue.map((x) => ({
            id: x.id,
            text: x.text,
            displayAttachments: x.displayAttachments,
            attachmentCount: x.attachments.length,
          })),
        };
      } else if (/^\/api\/sessions\/([^/]+)\/queue$/.test(url) && method === "DELETE") {
        mockQueue.length = 0;
        payload = { ok: true, queuedMessages: [] };
      } else if (/^\/api\/sessions\/([^/]+)\/cancel$/.test(url) && method === "POST") {
        payload = { ok: true };
      } else if (url.startsWith("/api/providers/opencode/catalog")) {
        if (win.__catalogFailNext) {
          win.__catalogFailNext = false;
          status = 503;
          ok = false;
          payload = { error: "Catalog timed out" };
        } else {
          payload = {
            provider: "opencode",
            enabled: true,
            connected: true,
            capabilities: { delete: true, loadSession: true },
            configOptions: [
              {
                id: "model",
                category: "model",
                currentValue: "opencode/seaglass-alpha-free",
                options: [
                  { value: "opencode/seaglass-alpha-free", name: "Seaglass Alpha (free)" },
                  { value: "openrouter/x-ai/grok-4", name: "Grok 4" },
                ],
              },
              {
                id: "effort",
                category: "thought_level",
                currentValue: "default",
                options: [
                  { value: "default", name: "Default" },
                  { value: "high", name: "High" },
                ],
              },
              {
                id: "mode",
                category: "mode",
                currentValue: "build",
                options: [
                  { value: "build", name: "Build" },
                  { value: "plan", name: "Plan" },
                ],
              },
            ],
          };
        }
      } else if (/^\/api\/sessions\/([^/]+)\/resume$/.test(url.split("?")[0]) && method === "POST") {
        const resSid = decodeURIComponent(/^\/api\/sessions\/([^/]+)\/resume$/.exec(url.split("?")[0])[1]);
        payload = { sessionId: resSid, provider: reqBody?.provider || "agy", acpAttached: true };
      } else if (/^\/api\/sessions\/oc-idle-1\/config$/.test(url) && method === "POST") {
        payload = {
          provider: "opencode",
          configOptions: [
            {
              id: "model",
              category: "model",
              currentValue: reqBody?.value || "opencode/seaglass-alpha-free",
              options: [
                { value: "opencode/seaglass-alpha-free", name: "Seaglass Alpha (free)" },
                { value: "openrouter/x-ai/grok-4", name: "Grok 4" },
              ],
            },
          ],
        };
      } else if (url === "/api/settings" && method === "PUT") {
        payload = { ok: true, ...(reqBody || {}) };
      } else if (url.startsWith("/api/sessions/ses_oc_1/history")) {
        payload = {
          source: "memory",
          hasDiskHistory: true,
          acpAttached: true,
          provider: "opencode",
          sessionId: "ses_oc_1",
          cwd: "/home/u/Projects/agyremote",
          messages: [],
          configOptions: [
            {
              id: "model",
              category: "model",
              currentValue: "openrouter/x-ai/grok-4",
              options: [{ value: "openrouter/x-ai/grok-4", name: "Grok 4" }],
            },
          ],
        };
      } else if (url.startsWith("/api/sessions/ses_oc_1") && method === "DELETE") {
        payload = { ok: true, deleted: true, sessionId: "ses_oc_1", provider: "opencode" };
      } else if (/^\/api\/sessions\/([^/]+)\/fork$/.test(url.split("?")[0]) && method === "POST") {
        const cleanForkUrl = url.split("?")[0];
        const fSid = decodeURIComponent(/^\/api\/sessions\/([^/]+)\/fork$/.exec(cleanForkUrl)[1]);
        const qNode = new URL("http://127.0.0.1" + url).searchParams.get("nodeId") || "";
        payload = {
          sessionId: `${fSid}-fork`,
          provider: "agy",
          canDelete: true,
          canFork: true,
          forkMode: "agy_seed",
          forkedFrom: { sessionId: fSid, title: "Origin" },
          cwd: qNode === "pc" ? "C:\\Users\\ryan\\proj" : "/home/u/Projects/agyremote",
          title: "Forked Remote Chat",
          messages: [],
        };
      } else if (url.split("?")[0] === "/api/workspace/file") {
        payload = { path: "src/main.js", content: "export const ok = true;\n", binary: false };
      } else if (url.split("?")[0] === "/api/nodes" && method === "GET") {
        payload = {
          localLabel: "Linux",
          nodes: [],
          customizationsSummary: {
            enabled: Boolean(win.__syncGlobalCustomizations),
            bundleHash: "hub-hash-1",
            counts: { hasGeminiMd: true, ruleFiles: 1, skills: 2, skillNames: ["s1", "s2"], files: 4 },
          },
        };
      } else if (url.split("?")[0] === "/api/nodes/sync-customizations" && method === "POST") {
        payload = {
          ok: true,
          sentCount: 1,
          skippedCount: 0,
          customizationsSummary: {
            enabled: true,
            bundleHash: "hub-hash-1",
            counts: { hasGeminiMd: true, ruleFiles: 1, skills: 2, skillNames: ["s1", "s2"], files: 4 },
          },
        };
      } else if (/^\/api\/nodes\/([^/]+)\/(?:update|acp\/restart)$/.test(url.split("?")[0]) && method === "POST") {
        payload = { ok: true, nodeId: decodeURIComponent(url.split("/")[3]) };
      } else if (url.split("?")[0] === "/api/acp/restart" && method === "POST") {
        payload = {
          ok: true,
          provider: reqBody?.provider || "all",
          acp: { connected: true, version: "1.5.25", pendingRestart: false },
          providers: { agy: { connected: true, version: "1.5.25" } },
        };
      } else {
        payload = { hasDiskHistory: true, source: "disk", sessionId: "s-active", cwd: "/home/u/Projects/agyremote", messages: [] };
      }
      return {
        ok,
        status,
        text: async () => JSON.stringify(payload),
      };
    },
  };
  win.__fetchLog = [];
  win.confirm = () => true;
  win.window = win;
  win.globalThis = win;
  win.console = console;
  win.AbortController = AbortController;
  win.URL = URL;
  win.URLSearchParams = URLSearchParams;
  win.structuredClone = structuredClone;

  try {
    vm.runInNewContext(js + "\nglobalThis.__testExports = { state, mergeDiskPageIntoSession, mergeSessionMeta, isGenericSessionTitle, isExternalFilePath, getUserCollapseInfo, buildUserPreviewMarkdown, buildTurnMetricsView, upsertUserMessageOnSession, buildMessageEl, patchAssistantMessageEl, formatResponseDuration, buildProviderSwitchBannerEl, renderMarkdownToFragment, parseTableCells, renderChatList, renderWorkspaceFilterMenu, renderEnvironmentPane, refreshEnvironment, renderChangesPane, renderFilesPane, buildWorkspaceRawUrl, renderSwarmPane, refreshSwarm, openSwarmBoard, buildSwarmGraphSnapshot, getSwarmCollapseInfo, buildSwarmPreviewMarkdown, stepSwarmPlayback, setSwarmPlaybackLive, stopSwarmPlayback, renderTerminalPane, termCacheKey, getActiveTerminalCwd, contractPath, deriveWorkingPhase, syncTailStreamingElements, scheduleTailPatch, syncComposerControls, syncSettingsModelAndEffortOptions, syncSettingsUIFromState, formatDefaultModeSummary, getAgyModeDescription, safeNodeContains, getComposerSelectionRange, getCurrentTopLineInfo, tryApplyComposerInputRules, insertComposerLineBreak, openNewChatDraft, openCreateFolderDialog, openFilePickerDialog, openFolderDialog, forkConversation, sendPromptText, startDraftChatInProject, renderMessages, selectSession, reconcileCachedSession, switchInspectorTab, renderQueuedMessagesBar, syncSendButtonState, handleSendOrCancelClick, renderAcpStatus, openChatContextMenu, renderProviderDropdown, syncProviderFilterUI, renderOpenCodeModelMenu, handleMenuSelection, ensureProviderCatalog, stageBackendSwitch, cancelPendingBackendSwitch, renderHandoffStageBar, getAvailableSlashCommands, getKnownSlashCommandSet, getSessionPendingApprovalCount, renderDevicesPanel, renderSidebarNodesStatus, formatPairCommand, formatAutostartCommand, renderPairDialogResult, loadDevicesPanelData, getOpenCodeAvailabilityForNode, getProviderTargetNodeId, treeCacheKey };", win, { filename: "public/app.js" });
    await new Promise((r) => setTimeout(r, 40));
    const ex = win.__testExports;

    // 1. Live msg-* /compact reconciles cleanly with incoming disk turn-* user + compaction messages
    const sess = {
      sessionId: "s-1",
      busy: false,
      messages: [{ id: "msg-1", role: "user", text: "/compact", attachments: [] }],
    };
    const mRes = ex.mergeDiskPageIntoSession(sess, {
      messages: [
        { id: "turn-0-m-0", role: "user", text: "/compact", chips: [{ kind: "command", label: "/compact" }] },
        { id: "turn-0-m-1", role: "compaction", manual: true, oldTokens: 267246, newTokens: 20590, newTokensEstimated: false },
      ],
    });
    assert.equal(mRes.changed, true);
    assert.equal(sess.messages.length, 2);
    assert.equal(sess.messages[0].id, "turn-0-m-0");
    assert.equal(sess.messages[1].role, "compaction");

    // 2. Redundant command chip suppressed on user bubble; manual & inline compaction rendered outside verbose stacks
    const uEl = ex.buildMessageEl(sess.messages[0]);
    assert.equal(uEl.querySelectorAll(".msg-user-chips").length, 0);
    assert.ok(uEl.querySelectorAll(".slash-cmd-inline").length >= 1);

    const cBanner = ex.buildMessageEl(sess.messages[1]);
    assert.ok(cBanner.classList.contains("compaction-banner"));
    assert.equal(cBanner.textContent, "Session Compacted");

    const asstAutoEl = ex.buildMessageEl({
      id: "turn-1-m-1",
      role: "assistant",
      blocks: [
        { type: "thinking", text: "hmm" },
        { type: "reads", items: [{ file: "a.js", status: "completed" }] },
        { type: "compaction", manual: false, oldTokens: 267000, newTokens: 20600, newTokensEstimated: false },
        { type: "prose", markdown: "```js\nconst a = 1;\n```" },
      ],
    });
    const inlinePills = asstAutoEl.querySelectorAll(".compaction-inline");
    assert.equal(inlinePills.length, 1);
    assert.equal(inlinePills[0].textContent, "Session Compacted (267K -> 21K)");
    assert.equal(asstAutoEl.querySelectorAll(".code-block").length, 1);

    // 3. Project folders & finished-only orange dot
    ex.state.loadedCache.set("s-bg", { sessionId: "s-bg", cwd: "/home/u/Projects/quotatracker", busy: false, messages: [] });
    fakeWs.emitMessage({ sessionId: "s-bg", type: "session_update", updateKind: "agent_message_chunk", busy: true });
    assert.equal(ex.state.unreadChats.has("s-bg"), false);
    ex.renderChatList();
    const chatList = getEl("chat-list");
    assert.ok(chatList.querySelectorAll(".project-folder").length >= 2);
    assert.equal(chatList.querySelectorAll(".archived-section").length, 1);
    assert.equal(chatList.querySelectorAll(".chat-busy-dot").length, 1);
    assert.equal(chatList.querySelectorAll(".unread-dot").length, 0);

    fakeWs.emitMessage({ sessionId: "s-bg", type: "turn_done", busy: false });
    assert.equal(ex.state.unreadChats.has("s-bg"), true);
    assert.equal(chatList.querySelectorAll(".chat-busy-dot").length, 0);
    assert.equal(chatList.querySelectorAll(".unread-dot").length, 1);

    // 4. Composer bullet conversion after previous text via \n AND after <br> inside <div>
    const pi = getEl("prompt-input");
    const tn = makeText("hello\n* ", pi);
    pi.replaceChildren(tn);
    curSelectionRange = new MockRange();
    curSelectionRange.setStart(tn, tn.data.length);
    curSelectionRange.collapse(true);
    ex.tryApplyComposerInputRules({ inputType: "insertText", isComposing: false });
    assert.ok(pi.querySelectorAll("ul").length === 1);
    assert.equal(pi.firstChild.nodeType, 3);
    assert.equal(pi.firstChild.data, "hello");

    const divBlock = makeEl("DIV");
    const tBefore = makeText("above", divBlock);
    const brEl = makeEl("BR");
    const tBullet = makeText("* item", divBlock);
    divBlock.append(tBefore, brEl, tBullet);
    pi.replaceChildren(divBlock);
    curSelectionRange = new MockRange();
    curSelectionRange.setStart(tBullet, 2);
    curSelectionRange.collapse(true);
    ex.tryApplyComposerInputRules({ inputType: "insertText", isComposing: false });
    assert.equal(pi.querySelectorAll("ul").length, 1);
    assert.equal(pi.childNodes[0].tagName, "DIV");
    assert.equal(pi.childNodes[0].textContent, "above");
    assert.equal(pi.querySelectorAll("li")[0].textContent, "item");

    const topTxt = makeText("top", pi);
    const topBr = makeEl("BR");
    const directBullet = makeText("* direct", pi);
    pi.replaceChildren(topTxt, topBr, directBullet);
    curSelectionRange = new MockRange();
    curSelectionRange.setStart(directBullet, 2);
    curSelectionRange.collapse(true);
    ex.tryApplyComposerInputRules({ inputType: "insertText", isComposing: false });
    assert.equal(pi.querySelectorAll("ul").length, 1);
    assert.equal(pi.childNodes[0].nodeType, 3);
    assert.equal(pi.childNodes[0].data, "top");
    assert.equal(pi.querySelectorAll("li")[0].textContent, "direct");

    // 5. Live usage & mid-turn compaction WS updates immediately update envState & preserve earlier turn-* history on reconciliation
    const liveSess = {
      sessionId: "s-live-ctx",
      cwd: "/home/u/repo",
      busy: true,
      messages: [
        { id: "turn-0-m-0", role: "user", text: "Earlier turn" },
        { id: "turn-0-m-1", role: "assistant", blocks: [{ type: "prose", markdown: "Earlier reply" }] },
        { id: "msg-3", role: "user", text: "Current prompt" },
      ],
    };
    ex.state.loadedCache.set("s-live-ctx", liveSess);
    ex.state.activeChatId = "s-live-ctx";
    ex.state.activeSession = liveSess;
    ex.state.activeInspectorTab = "environment";
    ex.state.envState.data = {
      environment: [["Workspace", "/home/u/repo"]],
      context: { used: 500000, size: 1048576, usedPct: 48, freeTokens: 548576, breakdown: [], topConsumers: [] },
      loaded: [],
    };
    ex.renderEnvironmentPane();
    assert.match(getEl("inspector-content").textContent, /500\.0K \/ 1\.0M \(48%\)/);

    fakeWs.emitMessage({
      sessionId: "s-live-ctx",
      type: "session_update",
      updateKind: "usage",
      usage: { used: 22169, size: 1048576 },
      busy: true,
    });
    assert.equal(liveSess.usage.used, 22169);
    assert.equal(ex.state.envState.data.context.used, 22169);
    assert.equal(ex.state.envState.data.context.usedPct, 2);
    assert.equal(ex.state.envState.data.context.freeTokens, 1048576 - 22169);
    assert.match(getEl("inspector-content").textContent, /22\.2K \/ 1\.0M \(2%\)/);

    fakeWs.emitMessage({
      sessionId: "s-live-ctx",
      type: "session_update",
      updateKind: "compaction",
      tailMessage: {
        id: "msg-4",
        role: "assistant",
        blocks: [{ type: "compaction", manual: false, oldTokens: 548720, newTokens: 21297, newTokensEstimated: false }],
      },
      usage: { used: 21297, size: 1048576 },
      busy: true,
    });
    assert.equal(ex.state.envState.data.context.used, 21297);
    assert.equal(liveSess.messages[liveSess.messages.length - 1].blocks[0].type, "compaction");

    fakeWs.emitMessage({
      sessionId: "s-live-ctx",
      type: "turn_done",
      messagesReconciled: true,
      reconciledMessages: [
        { id: "turn-1-m-0", role: "user", text: "Current prompt" },
        { id: "turn-1-m-1", role: "assistant", blocks: [{ type: "compaction", manual: false, oldTokens: 548720, newTokens: 21297, newTokensEstimated: false }] },
      ],
      usage: { used: 21297, size: 1048576 },
      busy: false,
    });
    assert.equal(liveSess.messages[0].id, "turn-0-m-0");
    assert.equal(liveSess.messages[1].id, "turn-0-m-1");
    assert.equal(liveSess.messages[2].id, "turn-1-m-0");
    assert.equal(liveSess.messages[3].id, "turn-1-m-1");

    // 6. Sidebar groups by backend projectKey/projectName rather than fallback cwd alone
    ex.state.projects = [
      { id: "proj-agy", key: "proj-agy", name: "agyremote", cwd: "/home/u/Projects/agyremote", workspacePaths: ["/home/u/Projects/agyremote"] },
      { id: "proj-gen", key: "proj-gen", name: "general", cwd: "", workspacePaths: [] },
      { id: "proj-ioniq5", key: "proj-ioniq5", name: "ioniq5", cwd: "/home/u/Projects/hmg-phone-profiles", workspacePaths: ["/home/u/Projects/hmg-phone-profiles", "/home/u/Projects/hmg-aa-ev"] },
      { id: "", key: "__unassigned__", name: "Unassigned", cwd: "", workspacePaths: [] },
    ];
    ex.state.sessions = [
      {
        sessionId: "p-agy",
        cwd: "/home/u/Projects/agyremote",
        projectId: "proj-agy",
        projectName: "agyremote",
        projectKey: "proj-agy",
        projectCwd: "/home/u/Projects/agyremote",
        projectWorkspacePaths: ["/home/u/Projects/agyremote"],
        title: "Agy chat",
        updatedAt: "2026-11-28T23:00:00Z",
        archived: false,
      },
      {
        sessionId: "p-gen",
        cwd: "/home/u/Projects/agyremote",
        projectId: "proj-gen",
        projectName: "general",
        projectKey: "proj-gen",
        projectCwd: "",
        projectWorkspacePaths: [],
        title: "General chat",
        updatedAt: "2026-11-28T22:30:00Z",
        archived: false,
      },
      {
        sessionId: "p-un",
        cwd: "/home/u/Projects/agyremote",
        projectId: "",
        projectName: "",
        projectKey: "__unassigned__",
        projectCwd: "",
        projectWorkspacePaths: [],
        title: "Scratch chat",
        updatedAt: "2026-11-28T22:00:00Z",
        archived: false,
      },
      {
        sessionId: "p-ioniq-1",
        cwd: "/home/u/Projects/hmg-phone-profiles",
        projectId: "proj-ioniq5",
        projectName: "ioniq5",
        projectKey: "proj-ioniq5",
        projectCwd: "/home/u/Projects/hmg-phone-profiles",
        projectWorkspacePaths: ["/home/u/Projects/hmg-phone-profiles", "/home/u/Projects/hmg-aa-ev"],
        title: "Phone chat",
        updatedAt: "2026-11-28T21:30:00Z",
        archived: false,
      },
      {
        sessionId: "p-ioniq-2",
        cwd: "/home/u/Projects/hmg-aa-ev",
        projectId: "proj-ioniq5",
        projectName: "ioniq5",
        projectKey: "proj-ioniq5",
        projectCwd: "/home/u/Projects/hmg-phone-profiles",
        projectWorkspacePaths: ["/home/u/Projects/hmg-phone-profiles", "/home/u/Projects/hmg-aa-ev"],
        title: "EV chat",
        updatedAt: "2026-11-28T21:00:00Z",
        archived: false,
      },
    ];
    ex.state.workspaceFilter = "all";
    ex.renderWorkspaceFilterMenu();
    ex.renderChatList();

    const projSections = chatList.querySelectorAll(".project-folder");
    assert.equal(projSections.length, 4);
    assert.deepEqual(
      projSections.map((sec) => sec.querySelectorAll(".project-folder-name")[0].textContent),
      ["agyremote", "general", "Unassigned", "ioniq5"],
    );
    // "+" button appears only on folders that own a workspace folder (agyremote & ioniq5)
    assert.deepEqual(
      projSections.map((sec) => sec.querySelectorAll(".project-folder-new-btn").length),
      [1, 0, 0, 1],
    );
    // Multi-folder ioniq5 merges both chats into a single folder
    assert.equal(projSections[3].querySelectorAll(".chat-item-wrap").length, 2);

    // Filter dropdown narrows strictly by projectKey and updates label
    ex.state.workspaceFilter = "proj-ioniq5";
    ex.renderWorkspaceFilterMenu();
    ex.renderChatList();
    assert.equal(getEl("workspace-trigger-label").textContent, "ioniq5");
    assert.equal(chatList.querySelectorAll(".project-folder").length, 1);
    assert.equal(chatList.querySelectorAll(".chat-item-wrap").length, 2);

    // 7. One-click archive button in sidebar rows archives/restores without opening #chat-item-menu
    //    and preserves project folder ordering when the newest chat in a project is archived
    ex.state.sessions.push({
      sessionId: "p-agy-older",
      cwd: "/home/u/Projects/agyremote",
      projectId: "proj-agy",
      projectName: "agyremote",
      projectKey: "proj-agy",
      projectCwd: "/home/u/Projects/agyremote",
      projectWorkspacePaths: ["/home/u/Projects/agyremote"],
      title: "Agy older chat",
      updatedAt: "2026-11-28T20:00:00Z",
      archived: false,
    });
    let chatMenuPopoversOpened = 0;
    getEl("chat-item-menu").showPopover = () => {
      chatMenuPopoversOpened += 1;
    };
    ex.state.workspaceFilter = "all";
    ex.renderWorkspaceFilterMenu();
    ex.renderChatList();
    assert.deepEqual(
      chatList.querySelectorAll(".project-folder").map((sec) => sec.querySelectorAll(".project-folder-name")[0].textContent),
      ["agyremote", "general", "Unassigned", "ioniq5"],
    );
    const rowWraps = chatList.querySelectorAll(".chat-item-wrap");
    assert.ok(rowWraps.length >= 1);
    for (const rw of rowWraps) {
      assert.equal(rw.querySelectorAll(".chat-item-archive-btn").length, 1);
      assert.equal(rw.querySelectorAll(".chat-item-more-btn").length, 1);
    }

    win.__fetchLog.length = 0;
    const firstRowArchBtn = chatList.querySelectorAll(".chat-item-archive-btn")[0];
    firstRowArchBtn.dispatchEvent({ type: "click", stopPropagation() {} });
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(chatMenuPopoversOpened, 0);
    const patchArchiveReq = win.__fetchLog.find((r) => r.method === "PATCH" && r.url === "/api/sessions/p-agy/meta");
    assert.ok(patchArchiveReq);
    assert.deepEqual(patchArchiveReq.body, { archived: true });
    assert.equal(ex.state.sessions.find((s) => s.sessionId === "p-agy").archived, true);
    assert.deepEqual(
      chatList.querySelectorAll(".project-folder").map((sec) => sec.querySelectorAll(".project-folder-name")[0].textContent),
      ["agyremote", "general", "Unassigned", "ioniq5"],
    );

    // Collapsing/expanding Archived works even when active chat is archived or search query is active
    const prevActiveId = ex.state.activeChatId;
    ex.state.activeChatId = "p-agy";
    ex.state.archivedExpanded = true;
    ex.renderChatList();
    let archToggleEl = chatList.querySelectorAll(".archived-toggle")[0];
    let archItemsEl = chatList.querySelectorAll(".archived-section")[0].querySelectorAll(".project-folder-items")[0];
    assert.equal(archToggleEl.getAttribute("aria-expanded"), "true");
    assert.equal(archItemsEl.hidden, false);

    archToggleEl.dispatchEvent({ type: "click", stopPropagation() {} });
    archToggleEl = chatList.querySelectorAll(".archived-toggle")[0];
    archItemsEl = chatList.querySelectorAll(".archived-section")[0].querySelectorAll(".project-folder-items")[0];
    assert.equal(archToggleEl.getAttribute("aria-expanded"), "false");
    assert.equal(archItemsEl.hidden, true);

    archToggleEl.dispatchEvent({ type: "click", stopPropagation() {} });
    archToggleEl = chatList.querySelectorAll(".archived-toggle")[0];
    archItemsEl = chatList.querySelectorAll(".archived-section")[0].querySelectorAll(".project-folder-items")[0];
    assert.equal(archToggleEl.getAttribute("aria-expanded"), "true");
    assert.equal(archItemsEl.hidden, false);

    ex.state.searchQuery = "Agy";
    ex.state.archivedSearchExpanded = null;
    ex.renderChatList();
    archToggleEl = chatList.querySelectorAll(".archived-toggle")[0];
    archItemsEl = chatList.querySelectorAll(".archived-section")[0].querySelectorAll(".project-folder-items")[0];
    assert.equal(archItemsEl.hidden, false);
    archToggleEl.dispatchEvent({ type: "click", stopPropagation() {} });
    archItemsEl = chatList.querySelectorAll(".archived-section")[0].querySelectorAll(".project-folder-items")[0];
    assert.equal(archItemsEl.hidden, true);

    ex.state.searchQuery = "";
    ex.state.archivedSearchExpanded = null;
    ex.state.activeChatId = prevActiveId;

    // Restoring archived item directly via row action button keeps project folder order unchanged
    win.__fetchLog.length = 0;
    ex.state.archivedExpanded = true;
    ex.renderChatList();
    const archSec = chatList.querySelectorAll(".archived-section")[0];
    const restoreBtn = archSec.querySelectorAll(".chat-item-archive-btn")[0];
    restoreBtn.dispatchEvent({ type: "click", stopPropagation() {} });
    await new Promise((r) => setTimeout(r, 15));
    const patchRestoreReq = win.__fetchLog.find((r) => r.method === "PATCH" && r.url === "/api/sessions/p-agy/meta");
    assert.ok(patchRestoreReq);
    assert.deepEqual(patchRestoreReq.body, { archived: false });
    assert.equal(ex.state.sessions.find((s) => s.sessionId === "p-agy").archived, false);
    assert.deepEqual(
      chatList.querySelectorAll(".project-folder").map((sec) => sec.querySelectorAll(".project-folder-name")[0].textContent),
      ["agyremote", "general", "Unassigned", "ioniq5"],
    );

    // 8. Workerless "New chat" draft flow chooses project before creating session/worker
    win.__fetchLog.length = 0;
    getEl("btn-new-chat").dispatchEvent({ type: "click", stopPropagation() {} });
    assert.equal(ex.state.draftNewChat, true);
    assert.equal(ex.state.activeSession, null);
    assert.equal(getEl("composer-footnote").textContent, "No worker attached · choose a project to start");
    assert.equal(
      win.__fetchLog.some((r) => r.method === "POST" && r.url === "/api/sessions"),
      false,
    );
    const draftCards = getEl("message-list").querySelectorAll(".draft-project-card");
    assert.equal(draftCards.length, 2);
    assert.deepEqual(
      draftCards.map((c) => c.querySelectorAll(".draft-project-name")[0].textContent),
      ["agyremote", "ioniq5"],
    );

    // Sending prompt in draft mode refuses until a project is picked
    await ex.sendPromptText("hello without project");
    assert.equal(
      win.__fetchLog.some((r) => r.method === "POST" && r.url === "/api/sessions"),
      false,
    );

    // Picking ioniq5 spawns ONE worker with primary cwd + additionalDirectories and exits draft mode
    draftCards[1].dispatchEvent({ type: "click", stopPropagation() {} });
    await new Promise((r) => setTimeout(r, 25));
    const createReqs = win.__fetchLog.filter((r) => r.method === "POST" && r.url === "/api/sessions");
    assert.equal(createReqs.length, 1);
    assert.deepEqual(createReqs[0].body, {
      cwd: "/home/u/Projects/hmg-phone-profiles",
      additionalDirectories: ["/home/u/Projects/hmg-aa-ev"],
    });
    assert.equal(ex.state.draftNewChat, false);
    assert.equal(ex.state.activeChatId, "s-created-draft");

    // 9. Frozen cached session (stuck busy:true with partial text) reconciles on selectSession & disconnect
    const frozenSess = {
      sessionId: "s-frozen",
      cwd: "/home/u/Projects/agyremote",
      title: "Frozen chat",
      busy: true,
      acpAttached: true,
      messages: [
        { id: "msg-1", role: "user", text: "Check frozen chat" },
        { id: "msg-2", role: "assistant", blocks: [{ type: "prose", markdown: "Partial..." }] },
      ],
      configOptions: [],
      availableCommands: [],
    };
    ex.state.loadedCache.set("s-frozen", frozenSess);
    await ex.selectSession("s-frozen", "/home/u/Projects/agyremote");
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(frozenSess.busy, false);
    assert.equal(frozenSess.acpAttached, false);
    assert.equal(frozenSess.messages.length, 2);
    assert.equal(frozenSess.messages[1].blocks[0].markdown, "Full completed answer from disk.");
    assert.equal(getEl("btn-send").classList.contains("is-stop"), false);

    // session_detached & acp_status(connected:false) clear busy and acpAttached
    frozenSess.busy = true;
    frozenSess.acpAttached = true;
    fakeWs.emitMessage({ type: "session_detached", sessionId: "s-frozen", reason: "acp_exited" });
    assert.equal(frozenSess.busy, false);
    assert.equal(frozenSess.acpAttached, false);

    frozenSess.busy = true;
    frozenSess.acpAttached = true;
    fakeWs.emitMessage({ type: "acp_status", status: { connected: false, lastError: "ACP exited" } });
    assert.equal(frozenSess.busy, false);
    assert.equal(frozenSess.acpAttached, false);

    // 10. Composer * bullet conversion across split text nodes, nested divs, element caret, Shift+Enter, and indented sublists
    // (a) Split text nodes (#text("UI issues:\n") + #text("* "))
    const splitA = makeText("UI issues:\n", pi);
    const splitB = makeText("* ", pi);
    pi.replaceChildren(splitA, splitB);
    curSelectionRange = new MockRange();
    curSelectionRange.setStart(splitB, 2);
    curSelectionRange.collapse(true);
    ex.tryApplyComposerInputRules({ inputType: "insertText", isComposing: false });
    assert.equal(pi.querySelectorAll("ul").length, 1);
    assert.equal(pi.firstChild.data, "UI issues:");
    assert.equal(pi.querySelectorAll("li").length, 1);

    // (b) Nested <div><div>line 1</div><div>* </div></div> leaves no orphan empty inner <div>
    const outerWrap = makeEl("DIV");
    const innerTop = makeEl("DIV");
    innerTop.appendChild(makeText("line 1", innerTop));
    const innerStar = makeEl("DIV");
    const starTxt = makeText("* ", innerStar);
    innerStar.appendChild(starTxt);
    outerWrap.append(innerTop, innerStar);
    pi.replaceChildren(outerWrap);
    curSelectionRange = new MockRange();
    curSelectionRange.setStart(starTxt, 2);
    curSelectionRange.collapse(true);
    ex.tryApplyComposerInputRules({ inputType: "insertText", isComposing: false });
    assert.equal(pi.querySelectorAll("ul").length, 1);
    assert.equal(outerWrap.childNodes.length, 1);
    assert.equal(outerWrap.firstChild.textContent, "line 1");

    // (c) Element-node caret (startContainer === pi, startOffset === 1 before sentinel <br>)
    const elemBulletTxt = makeText("* ");
    const elemBr = makeEl("BR");
    pi.replaceChildren(elemBulletTxt, elemBr);
    curSelectionRange = new MockRange();
    curSelectionRange.setStart(pi, 1);
    curSelectionRange.collapse(true);
    ex.tryApplyComposerInputRules({ inputType: "insertText", isComposing: false });
    assert.equal(pi.querySelectorAll("ul").length, 1);
    assert.equal(pi.querySelectorAll("li").length, 1);

    // (d) Shift+Enter (insertComposerLineBreak) followed by *
    const firstLn = makeText("Header");
    pi.replaceChildren(firstLn);
    curSelectionRange = new MockRange();
    curSelectionRange.setStart(firstLn, firstLn.data.length);
    curSelectionRange.collapse(true);
    ex.insertComposerLineBreak(curSelectionRange);
    assert.ok(curSelectionRange.startContainer);
    const secondDiv = pi.childNodes[1];
    assert.equal(secondDiv.tagName, "DIV");
    const newBulletTn = makeText("* ", secondDiv);
    secondDiv.replaceChildren(newBulletTn);
    curSelectionRange = new MockRange();
    curSelectionRange.setStart(newBulletTn, 2);
    curSelectionRange.collapse(true);
    ex.tryApplyComposerInputRules({ inputType: "insertText", isComposing: false });
    assert.equal(pi.querySelectorAll("ul").length, 1);
    assert.equal(pi.childNodes[0].data, "Header");

    // (e) Indented "  * " creates nested sublist inside previous <li>
    const prevUl = makeEl("UL");
    const prevLi = makeEl("LI");
    prevLi.appendChild(makeText("Parent", prevLi));
    prevUl.appendChild(prevLi);
    const subDiv = makeEl("DIV");
    const subTn = makeText("  * ", subDiv);
    subDiv.appendChild(subTn);
    pi.replaceChildren(prevUl, subDiv);
    curSelectionRange = new MockRange();
    curSelectionRange.setStart(subTn, 4);
    curSelectionRange.collapse(true);
    ex.tryApplyComposerInputRules({ inputType: "insertText", isComposing: false });
    assert.equal(prevLi.querySelectorAll("ul").length, 1);
    assert.equal(prevLi.querySelectorAll("li").length, 1);

    // 11. Responsive Changes pane: general summary list -> file view (no duplicate metaSpan) -> all diffs
    const inspectorContent = getEl("inspector-content");
    ex.state.changesViewMode = "list";
    ex.state.changesState = {
      cwd: "/home/u/Projects/agyremote",
      isGitRepo: true,
      branch: "beta",
      loading: false,
      error: null,
      files: [
        {
          id: "src/a.js",
          name: "src/a.js",
          status: "modified",
          updated: "Uncommitted",
          addCount: 4,
          delCount: 1,
          lines: [{ kind: "add", oldLn: "", newLn: 1, sig: "+", text: "x" }],
          raw: "+x",
        },
        {
          id: "README.md",
          name: "README.md",
          status: "staged",
          updated: "Uncommitted",
          addCount: 1,
          delCount: 1,
          lines: [{ kind: "del", oldLn: 1, newLn: "", sig: "-", text: "y" }],
          raw: "-y",
        },
      ],
    };
    ex.renderChangesPane();
    assert.equal(inspectorContent.querySelectorAll(".changes-summary-bar").length, 1);
    const fileRows = inspectorContent.querySelectorAll(".changes-file-row");
    assert.equal(fileRows.length, 2);
    assert.ok(inspectorContent.querySelectorAll(".changes-summary-bar")[0].textContent.includes("+5"));

    // Clicking second file row opens single-file mode with select + wide filename and zero duplicate metaSpan
    fileRows[1].dispatchEvent({ type: "click", stopPropagation() {} });
    assert.equal(ex.state.changesViewMode, "file");
    assert.equal(ex.state.activeChangeId, "README.md");
    assert.equal(inspectorContent.querySelectorAll(".pane-select").length, 1);
    const subLeft = inspectorContent.querySelectorAll(".pane-subbar-left")[0];
    assert.equal(subLeft.querySelectorAll(".changes-wide-filename").length, 1);
    assert.equal(subLeft.childNodes.length, 3); // backBtn, select, wideName only

    // Clicking "All" switches to unified all-diffs view
    ex.state.changesViewMode = "all";
    ex.renderChangesPane();
    assert.equal(inspectorContent.querySelectorAll(".changes-all-card").length, 2);

    // 12. Activity phase labels, topbar activity bar, spinner, and collapsed-folder busy dot
    assert.equal(ex.deriveWorkingPhase({ compacting: true }).label, "Compacting context");
    assert.equal(ex.deriveWorkingPhase({ pendingPermissions: [{ id: "p1" }] }).label, "Waiting for approval");
    assert.equal(
      ex.deriveWorkingPhase({
        messages: [{ role: "assistant", blocks: [{ type: "thinking", text: "hmm" }] }],
      }).label,
      "Thinking",
    );
    assert.equal(
      ex.deriveWorkingPhase({
        messages: [{ role: "assistant", blocks: [{ type: "commands", items: [{ command: "npm test", exitCode: null }] }] }],
      }).label,
      "Running command",
    );
    assert.equal(
      ex.deriveWorkingPhase({
        messages: [{ role: "assistant", blocks: [{ type: "reads", items: [{ file: "server.js", status: "in_progress" }] }] }],
      }).label,
      "Exploring files",
    );
    assert.equal(
      ex.deriveWorkingPhase({
        messages: [{ role: "assistant", blocks: [{ type: "edit", file: "app.js", status: "in_progress" }] }],
      }).label,
      "Editing file",
    );
    assert.equal(
      ex.deriveWorkingPhase({
        messages: [{ role: "assistant", blocks: [{ type: "subagents", items: [{ role: "Researcher", status: "running" }] }] }],
      }).label,
      "Coordinating subagents",
    );
    assert.equal(
      ex.deriveWorkingPhase({
        messages: [{ role: "assistant", blocks: [{ type: "prose", markdown: "Hello" }] }],
      }).label,
      "Writing response",
    );

    const activeWorkingSess = {
      sessionId: "s-work",
      cwd: "/home/u/Projects/agyremote",
      busy: true,
      busyStartedAt: Date.now() - 4000,
      messages: [
        { id: "turn-0-m-1", role: "assistant", blocks: [{ type: "thinking", text: "reasoning" }] },
      ],
      pendingPermissions: [],
    };
    ex.state.activeChatId = "s-work";
    ex.state.activeSession = activeWorkingSess;
    ex.state.loadedCache.set("s-work", activeWorkingSess);
    ex.renderMessages({ preserveScroll: false });
    assert.equal(htmlIds.has("topbar-activity-bar"), false);
    const streamRow1 = getEl("message-list").querySelectorAll(".streaming-row")[0];
    const streamSpin1 = streamRow1.querySelectorAll(".working-spinner")[0];
    assert.ok(streamRow1 && streamSpin1);
    assert.equal(streamRow1.querySelectorAll(".working-label")[0].textContent, "Thinking...");

    // Streaming updates reuse .streaming-row and <progress.working-spinner> in place when phase stays spin-based
    activeWorkingSess.messages[0].blocks.push({ type: "prose", markdown: "| partial table" });
    ex.syncTailStreamingElements(activeWorkingSess);
    assert.equal(getEl("message-list").querySelectorAll(".streaming-row")[0], streamRow1);
    assert.equal(streamRow1.querySelectorAll(".working-spinner")[0], streamSpin1);
    assert.equal(streamRow1.querySelectorAll(".working-label")[0].textContent, "Writing response...");

    // Markdown parser regressions: pipe lines without separator row, 1-dash separator, line breaks, and unclosed delimiters
    const lonePipeFrag = ex.renderMarkdownToFragment("| Column A | Column B |");
    assert.equal(lonePipeFrag.querySelectorAll("p").length, 1);
    assert.equal(lonePipeFrag.querySelectorAll("p")[0].textContent, "| Column A | Column B |");

    const midParaPipeFrag = ex.renderMarkdownToFragment("Intro\n| lone pipe\nOutro");
    assert.equal(midParaPipeFrag.querySelectorAll("p").length, 1);
    assert.ok(midParaPipeFrag.querySelectorAll("p")[0].textContent.includes("Outro"));

    const shortDashTableFrag = ex.renderMarkdownToFragment("| A | B |\n| - | -- |\n| 1 | 2 |");
    assert.equal(shortDashTableFrag.querySelectorAll("table").length, 1);

    const unicodeBreakFrag = ex.renderMarkdownToFragment("# \u2028foo\n- \rbar");
    assert.ok(unicodeBreakFrag.childNodes.length >= 1);

    const t0 = Date.now();
    const adversarialFrag = ex.renderMarkdownToFragment(`prefix ${"[a*`".repeat(250)}`);
    assert.ok(adversarialFrag.childNodes.length >= 1);
    assert.ok(Date.now() - t0 < 200, "adversarial inline delimiters should stay linear");

    // Rapid streaming session_update chunks coalesce cleanly instead of rebuilding DOM on every token
    fakeWs.emitMessage({
      type: "session_update",
      sessionId: "s-work",
      updateKind: "assistant_text",
      busy: true,
      tailMessage: { id: "turn-0-m-1", role: "assistant", blocks: [{ type: "prose", markdown: "Chunk 1" }] },
    });
    await new Promise((r) => setTimeout(r, 15));
    assert.ok(getEl("message-list").textContent.includes("Chunk 1"));
    fakeWs.emitMessage({
      type: "session_update",
      sessionId: "s-work",
      updateKind: "assistant_text",
      busy: true,
      tailMessage: { id: "turn-0-m-1", role: "assistant", blocks: [{ type: "prose", markdown: "Chunk 2" }] },
    });
    fakeWs.emitMessage({
      type: "session_update",
      sessionId: "s-work",
      updateKind: "assistant_text",
      busy: true,
      tailMessage: { id: "turn-0-m-1", role: "assistant", blocks: [{ type: "prose", markdown: "Chunk 3" }] },
    });
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(getEl("message-list").textContent.includes("Chunk 3"), false);
    await new Promise((r) => setTimeout(r, 90));
    assert.ok(getEl("message-list").textContent.includes("Chunk 3"));

    // Collapsed project folder shows .chat-busy-dot when a child chat is busy
    ex.state.sessions = [
      {
        sessionId: "s-work",
        cwd: "/home/u/Projects/agyremote",
        projectId: "proj-agy",
        projectName: "agyremote",
        projectKey: "proj-agy",
        projectCwd: "/home/u/Projects/agyremote",
        projectWorkspacePaths: ["/home/u/Projects/agyremote"],
        title: "Busy Chat",
        updatedAt: "2026-11-28T23:00:00Z",
        archived: false,
      },
    ];
    ex.state.collapsedProjects = new Set(["proj-agy"]);
    ex.state.workspaceFilter = "all";
    ex.renderChatList();
    assert.equal(chatList.querySelectorAll(".project-folder-toggle")[0].querySelectorAll(".chat-busy-dot").length, 1);

    // 13. Real terminal pane renders .term-stage with zero .term-input-row bottom form
    ex.renderTerminalPane();
    assert.equal(inspectorContent.querySelectorAll(".term-stage").length, 1);
    assert.equal(inspectorContent.querySelectorAll(".term-input-row").length, 0);

    const termEntries = Array.from(ex.state.terminalsByCwd.values());
    assert.equal(termEntries.length, 1);
    const activeTerm = termEntries[0];
    assert.ok(activeTerm && activeTerm.ws);
    activeTerm.view.getSize = () => ({ cols: 68, rows: 30 });
    activeTerm.ws.sent.length = 0;
    activeTerm.ws.emitMessage({
      type: "ready",
      cwd: activeTerm.cwd,
      cols: 80,
      rows: 24,
      scrollback: "",
      exited: false,
      exitCode: null,
    });
    assert.equal(activeTerm.cols, 68);
    assert.equal(activeTerm.rows, 30);
    assert.equal(activeTerm.ws.sent.length, 1);
    assert.deepEqual(JSON.parse(activeTerm.ws.sent[0]), { type: "resize", cols: 68, rows: 30 });

    activeTerm.ws.sent.length = 0;
    activeTerm.ws.emitMessage({
      type: "ready",
      cwd: activeTerm.cwd,
      cols: 68,
      rows: 30,
      scrollback: "",
      exited: false,
      exitCode: null,
    });
    assert.equal(activeTerm.ws.sent.length, 0);

    // 14. Swarm Board UI: restrained .pane-empty state, live swarm_update WS push, roster, mentions, and filtering
    ex.state.swarmState.sessionId = "s-work";
    ex.state.swarmState.data = { available: false, members: [], messages: [] };
    ex.renderSwarmPane();
    const swarmEmptyEl = inspectorContent.querySelectorAll(".swarm-empty")[0];
    assert.ok(swarmEmptyEl && swarmEmptyEl.classList.contains("pane-empty"));
    assert.equal(swarmEmptyEl.querySelectorAll("h3").length, 0);
    assert.equal(swarmEmptyEl.querySelectorAll("button").length, 0);
    assert.equal(getEl("btn-topbar-swarm"), null);

    ex.state.activeInspectorTab = "swarm";
    fakeWs.emitMessage({
      type: "swarm_update",
      sessionId: "s-work",
      swarm: {
        available: true,
        swarmId: "s-work",
        title: "Review Swarm",
        latestSeq: 2,
        workingCount: 1,
        waitingCount: 1,
        killedCount: 0,
        activeCount: 2,
        members: [
          {
            name: "coordinator",
            conversationId: "s-work",
            role: "coordinator",
            modelLabel: "Gemini 4 Neon · Extra",
            workspaceMode: "inherit",
            status: "working",
            lastReadSeq: 2,
            postCount: 1,
          },
          {
            name: "worker-1",
            conversationId: "cid-w1",
            role: "worker",
            modelLabel: "Claude Opus 5.5 · High",
            workspaceMode: "share",
            status: "waiting",
            wakeMode: "mentions",
            lastReadSeq: 1,
            postCount: 1,
          },
        ],
        messages: [
          { seq: 1, agent: "coordinator", role: "coordinator", text: "@worker-1 audit please", time: "20:00", kind: "brief", mentions: ["worker-1"] },
          { seq: 2, agent: "worker-1", role: "worker", text: "@coordinator looks good", time: "20:01", kind: null, mentions: ["coordinator"] },
        ],
      },
    });
    assert.equal(getEl("btn-topbar-swarm"), null);
    assert.equal(getEl("tab-swarm-dot").hidden, false);
    assert.equal(getEl("tab-swarm-dot").classList.contains("is-working"), true);
    assert.equal(getEl("tab-swarm-count").hidden, false);
    assert.equal(getEl("tab-swarm-count").textContent, "2");
    assert.equal(inspectorContent.querySelectorAll(".swarm-member-card").length, 2);
    assert.equal(inspectorContent.querySelectorAll(".swarm-msg-card").length, 2);
    assert.ok(inspectorContent.querySelectorAll(".swarm-mention").length >= 2);

    // Filter feed by clicking member filter chip
    const chips = inspectorContent.querySelectorAll(".swarm-filter-chip");
    const workerChip = chips.find((c) => c.textContent.startsWith("@worker-1"));
    assert.ok(workerChip);
    workerChip.dispatchEvent({ type: "click", stopPropagation() {} });
    assert.equal(ex.state.swarmState.agentFilter, "worker-1");
    assert.equal(inspectorContent.querySelectorAll(".swarm-msg-card").length, 2); // mentions worker-1 OR authored by worker-1
    ex.state.swarmState.onlyBriefs = true;
    ex.renderSwarmPane();
    assert.equal(inspectorContent.querySelectorAll(".swarm-msg-card").length, 1);
    assert.equal(inspectorContent.querySelectorAll(".swarm-msg-card")[0].dataset.seq, "1");

    // 14b. Swarm Option A polish, in-place Auto-scroll & long-post collapse, Mention Graph & Chronological Playback
    ex.state.swarmState.onlyBriefs = false;
    ex.state.swarmState.agentFilter = "all";
    const longBoardBody =
      "@coordinator Report:\n```js\n" +
      Array.from({ length: 16 }, (_, idx) => `const line${idx} = ${idx};`).join("\n") +
      "\n```\nAlso saw @SerialName and @electric-sql";
    const longInfo = ex.getSwarmCollapseInfo(longBoardBody);
    assert.equal(longInfo.collapsible, true);
    const longPreview = ex.buildSwarmPreviewMarkdown(longBoardBody);
    assert.equal(longPreview.endsWith("```"), true);

    fakeWs.emitMessage({
      type: "swarm_update",
      sessionId: "s-work",
      swarm: {
        available: true,
        swarmId: "s-work",
        title: "Review Swarm",
        latestSeq: 3,
        workingCount: 1,
        waitingCount: 1,
        killedCount: 1,
        activeCount: 2,
        members: [
          { name: "coordinator", conversationId: "s-work", role: "coordinator", modelLabel: "Gemini 4 Neon", workspaceMode: "inherit", status: "working", lastReadSeq: 3, postCount: 2 },
          { name: "worker-1", conversationId: "cid-w1", role: "worker", modelLabel: "Claude Opus 5.5", workspaceMode: "share", status: "waiting", wakeMode: "mentions", lastReadSeq: 2, postCount: 1 },
          { name: "worker-2", conversationId: "cid-w2", role: "worker", modelLabel: "Gemini 4 Carbon", workspaceMode: "inherit", status: "killed", killed: true, lastReadSeq: 3, postCount: 0 },
        ],
        messages: [
          { seq: 1, agent: "coordinator", role: "coordinator", text: "@worker-1 @worker-1 audit please", time: "2026-12-01 20:00:05", kind: "brief", mentions: ["worker-1"] },
          { seq: 2, agent: "worker-1", role: "worker", text: longBoardBody, time: "2026-12-01 20:01:10", kind: null, mentions: ["coordinator", "SerialName", "electric-sql", "worker-1"] },
          { seq: 3, agent: "coordinator", role: "coordinator", text: "@all wrapping up", time: "2026-12-01 20:02:00", kind: null, mentions: ["all"] },
        ],
      },
    });

    // Custom roster caret & in-place Auto-scroll toggle without pane teardown
    assert.equal(inspectorContent.querySelectorAll(".swarm-roster-caret").length, 1);
    const autoBtn = inspectorContent.querySelectorAll(".inspector-action-btn").find((b) => b.dataset.swarmAction === "auto-scroll");
    assert.ok(autoBtn);
    assert.equal(autoBtn.getAttribute("aria-pressed"), "true");
    const feedBeforeToggle = inspectorContent.querySelectorAll(".swarm-feed")[0];
    autoBtn.dispatchEvent({ type: "click", stopPropagation() {} });
    assert.equal(ex.state.swarmState.autoScroll, false);
    assert.equal(autoBtn.getAttribute("aria-pressed"), "false");
    assert.equal(inspectorContent.querySelectorAll(".swarm-feed")[0], feedBeforeToggle);

    // Long board message uses flat border-top .swarm-expand-btn and toggles in place
    const expandBtns = inspectorContent.querySelectorAll(".swarm-expand-btn");
    assert.equal(expandBtns.length, 1);
    assert.match(expandBtns[0].textContent, /^Show all \(\d+ lines\)$/);
    expandBtns[0].dispatchEvent({ type: "click", stopPropagation() {} });
    assert.equal(ex.state.swarmState.expandedSeqs.has(2), true);
    assert.equal(expandBtns[0].textContent, "Show less");
    assert.equal(inspectorContent.querySelectorAll(".swarm-feed")[0], feedBeforeToggle);

    // Pure graph snapshot filters out non-member @tokens, deduplicates mentions, and tracks playback steps
    const snapLive = ex.buildSwarmGraphSnapshot(ex.state.swarmState.data, null);
    assert.equal(snapLive.nodes.length, 3);
    assert.equal(snapLive.nodeByName.has("SerialName"), false);
    assert.equal(snapLive.nodeByName.has("electric-sql"), false);
    assert.equal(snapLive.edges.some((e) => e.key === "coordinator->worker-1" && e.count === 2 && e.hasReverse), true);
    assert.equal(snapLive.edges.some((e) => e.key === "worker-1->coordinator" && e.count === 1 && e.hasReverse), true);
    assert.equal(snapLive.edges.some((e) => e.key === "coordinator->worker-2" && e.isBroadcast && e.isActive), true);

    const snapStep1 = ex.buildSwarmGraphSnapshot(ex.state.swarmState.data, 1);
    assert.equal(snapStep1.effectiveSeq, 1);
    assert.equal(snapStep1.edges.length, 1);
    assert.equal(snapStep1.edges[0].key, "coordinator->worker-1");
    assert.equal(snapStep1.nodeByName.get("worker-2").seen, false);

    // Switch to Graph sub-view and verify SVG nodes, edges, playback bar, and Board playback sync
    const graphTabBtn = inspectorContent.querySelectorAll(".swarm-view-btn").find((b) => b.dataset.swarmView === "graph");
    assert.ok(graphTabBtn);
    graphTabBtn.dispatchEvent({ type: "click", stopPropagation() {} });
    assert.equal(ex.state.swarmState.subView, "graph");
    assert.equal(inspectorContent.querySelectorAll(".swarm-graph-svg").length, 1);
    assert.equal(inspectorContent.querySelectorAll(".swarm-graph-node").length, 3);
    assert.equal(inspectorContent.querySelectorAll(".swarm-graph-edge").length, 3);
    assert.equal(inspectorContent.querySelectorAll(".swarm-playback-bar").length, 1);
    assert.equal(inspectorContent.querySelectorAll(".swarm-playback-scrubber").length, 1);

    ex.stepSwarmPlayback(-1);
    assert.equal(ex.state.swarmState.playbackSeq, 2);
    ex.stepSwarmPlayback(-1);
    assert.equal(ex.state.swarmState.playbackSeq, 1);
    assert.equal(inspectorContent.querySelectorAll(".swarm-graph-edge").length, 1);

    // Switching back to Board while scrubbed shows compact playback banner and filters feed to seq <= 1
    const boardTabBtn = inspectorContent.querySelectorAll(".swarm-view-btn").find((b) => b.dataset.swarmView === "board");
    assert.ok(boardTabBtn);
    boardTabBtn.dispatchEvent({ type: "click", stopPropagation() {} });
    assert.equal(inspectorContent.querySelectorAll(".swarm-playback-banner").length, 1);
    assert.equal(inspectorContent.querySelectorAll(".swarm-msg-card").length, 1);
    assert.equal(inspectorContent.querySelectorAll(".swarm-msg-card")[0].dataset.seq, "1");

    ex.setSwarmPlaybackLive();
    assert.equal(ex.state.swarmState.playbackSeq, null);
    assert.equal(inspectorContent.querySelectorAll(".swarm-playback-banner").length, 0);
    assert.equal(inspectorContent.querySelectorAll(".swarm-msg-card").length, 3);
    ex.stopSwarmPlayback();

    // 14c. /swarm board, /swarm graph client-side intercept & Alt+S toggle shortcut
    win.document.body.classList.add("inspector-collapsed");
    ex.state.activeInspectorTab = "environment";
    const fetchBeforeSwarmCmd = win.__fetchLog.length;
    await ex.sendPromptText("/swarm graph");
    assert.equal(win.document.body.classList.contains("inspector-collapsed"), false);
    assert.equal(ex.state.activeInspectorTab, "swarm");
    assert.equal(ex.state.swarmState.subView, "graph");
    assert.equal(
      win.__fetchLog.slice(fetchBeforeSwarmCmd).some((r) => r.url.endsWith("/prompt")),
      false,
    );

    await ex.sendPromptText("/swarm board");
    assert.equal(ex.state.activeInspectorTab, "swarm");
    assert.equal(ex.state.swarmState.subView, "board");

    // Alt+S toggles inspector closed when already open on Swarm, then re-opens it to Swarm
    let altSPrevented = false;
    win.dispatchEvent({
      type: "keydown",
      altKey: true,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      key: "s",
      code: "KeyS",
      defaultPrevented: false,
      isComposing: false,
      keyCode: 83,
      preventDefault() { altSPrevented = true; },
    });
    assert.equal(altSPrevented, true);
    assert.equal(win.document.body.classList.contains("inspector-collapsed"), true);

    ex.state.activeInspectorTab = "changes";
    win.dispatchEvent({
      type: "keydown",
      altKey: true,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      key: "ß", // macOS Option+S produces ß while code is KeyS
      code: "KeyS",
      defaultPrevented: false,
      isComposing: false,
      keyCode: 83,
      preventDefault() {},
    });
    assert.equal(win.document.body.classList.contains("inspector-collapsed"), false);
    assert.equal(ex.state.activeInspectorTab, "swarm");

    // 14d. Cached { available: false } is never cache-skipped on tab switch, and live swarmTool WS events trigger refreshSwarm
    ex.state.swarmState.sessionId = "s-work";
    ex.state.swarmState.data = { available: false, members: [], messages: [] };
    ex.state.swarmState.loading = false;
    const beforeNegFetch = win.__fetchLog.length;
    await ex.refreshSwarm(); // force = false must still fetch when data.available === false
    assert.equal(
      win.__fetchLog.slice(beforeNegFetch).some((r) => r.url.endsWith("/api/sessions/s-work/swarm")),
      true,
    );

    const beforeToolFetch = win.__fetchLog.length;
    fakeWs.emitMessage({
      type: "session_update",
      sessionId: "s-work",
      updateKind: "tool",
      swarmTool: true,
      busy: true,
    });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(
      win.__fetchLog.slice(beforeToolFetch).some((r) => r.url.endsWith("/api/sessions/s-work/swarm")),
      true,
    );

    // 15. No stop-button halo or chat-enter drop animation in CSS; assistant blocks patch in place without re-printing earlier blocks
    const stylesCss = fs.readFileSync(path.join(ROOT_DIR, "public/styles.css"), "utf8");
    assert.equal(stylesCss.includes(".send-btn.is-stop::after"), false);
    assert.equal(stylesCss.includes(".chat-enter"), false);

    const loopSess = {
      sessionId: "s-loop",
      cwd: "/home/u/Projects/agyremote",
      busy: true,
      busyStartedAt: Date.now() - 1000,
      messages: [
        {
          id: "turn-2-m-1",
          role: "assistant",
          blocks: [
            { type: "prose", markdown: "Step one." },
            { type: "reads", items: [{ toolCallId: "r1", file: "a.js", status: "completed", range: "", duration: "5ms" }] },
            { type: "prose", markdown: "Streaming..." },
          ],
        },
      ],
      pendingPermissions: [],
    };
    ex.state.activeChatId = "s-loop";
    ex.state.activeSession = loopSess;
    ex.state.loadedCache.set("s-loop", loopSess);
    ex.renderMessages({ preserveScroll: false });

    const msgList = getEl("message-list");
    const asstEl = msgList.querySelectorAll(".msg-assistant")[0];
    const firstProseEl = asstEl.querySelectorAll(".prose")[0];
    const readsEl = asstEl.querySelectorAll(".tool-group")[0];
    const secondProseEl = asstEl.querySelectorAll(".prose")[1];
    assert.ok(asstEl && firstProseEl && readsEl && secondProseEl);

    await new Promise((r) => setTimeout(r, 75));
    fakeWs.emitMessage({
      type: "session_update",
      sessionId: "s-loop",
      updateKind: "assistant_text",
      busy: true,
      tailMessage: {
        id: "turn-2-m-1",
        role: "assistant",
        blocks: [
          { type: "prose", markdown: "Step one." },
          { type: "reads", items: [{ toolCallId: "r1", file: "a.js", status: "completed", range: "", duration: "5ms" }] },
          { type: "prose", markdown: "Streaming... more" },
          { type: "commands", items: [{ toolCallId: "c1", command: "node --test", exitCode: 0, duration: "1s", output: "ok" }] },
        ],
      },
    });
    await new Promise((r) => setTimeout(r, 90));

    assert.equal(msgList.querySelectorAll(".msg-assistant")[0], asstEl);
    assert.equal(asstEl.querySelectorAll(".prose")[0], firstProseEl);
    assert.equal(asstEl.querySelectorAll(".tool-group")[0], readsEl);
    assert.equal(asstEl.querySelectorAll(".prose")[1], secondProseEl);
    assert.ok(secondProseEl.textContent.includes("Streaming... more"));
    assert.equal(asstEl.querySelectorAll(".tool-group").length, 2);

    // syncTailStreamingElements must handle browser NodeList from querySelectorAll (iterable/forEach, no .map)
    const origQsa = msgList.querySelectorAll;
    msgList.querySelectorAll = (sel) => {
      const arr = origQsa(sel);
      return Object.assign(arr.reduce((o, v, idx) => ((o[idx] = v), o), {
        length: arr.length,
        forEach: (fn) => arr.forEach(fn),
        [Symbol.iterator]: () => arr[Symbol.iterator](),
      }));
    };
    try {
      ex.syncTailStreamingElements(loopSess);
    } finally {
      msgList.querySelectorAll = origQsa;
    }

    // 16. UI refinements: no topbar Workspace count badge, standalone plan-mode banner split from activity stack,
    // centered sidebar status dots on .chat-item, flat tool/edit/swarm styling, and 0 CSS restraint violations.
    const indexHtml = fs.readFileSync(path.join(ROOT_DIR, "public/index.html"), "utf8");
    const inspectorBtnMatch = /id="btn-inspector-toggle"[\s\S]*?<\/button>/.exec(indexHtml);
    assert.ok(inspectorBtnMatch);
    assert.equal(inspectorBtnMatch[0].includes("topbar-changes-count"), false);

    // Sidebar status dot is a direct child of .chat-item (vertically centered across full item)
    ex.state.loadedCache.set("s-bg", { sessionId: "s-bg", cwd: "/home/u/Projects/quotatracker", busy: true, messages: [] });
    ex.renderChatList();
    const busyItem = chatList.querySelectorAll(".chat-item").find((b) => b.querySelectorAll(".chat-busy-dot").length === 1);
    assert.ok(busyItem);
    assert.equal(busyItem.childNodes.some((n) => n.classList?.contains("chat-busy-dot")), true);
    const busyRow = busyItem.querySelectorAll(".chat-item-row")[0];
    assert.equal(busyRow.querySelectorAll(".chat-busy-dot").length, 0);

    // plan_mode splits activity stack cleanly & lazily hydrates body Markdown
    const pmMsg = {
      id: "m-pm-1",
      role: "assistant",
      blocks: [
        { type: "thinking", text: "Plan step" },
        { type: "reads", items: [{ toolCallId: "r1", file: "a.js", status: "completed", range: "", duration: "2ms" }] },
        { type: "plan_mode", toolCallId: "pm1", action: "exit", status: "done", duration: "1s", body: "## Ship It\n* step" },
        { type: "edit", toolCallId: "e1", file: "b.js", path: "b.js", range: "L1", addCount: 1, delCount: 0, lines: [], status: "completed" },
        { type: "commands", items: [{ toolCallId: "c1", command: "npm test", exitCode: 0, duration: "1s", output: "ok" }] },
        { type: "tool", toolCallId: "pm2", name: "enter_plan_mode", detail: "", stat: "done", status: "done" },
      ],
    };
    const pmEl = ex.buildMessageEl(pmMsg, { sessionId: "s-loop", isLastAssistant: false });
    const pmKids = pmEl.childNodes;
    assert.equal(pmKids[0].classList.contains("activity-group"), true);
    assert.equal(pmKids[1].classList.contains("plan-mode-banner"), true);
    assert.equal(pmKids[1].classList.contains("is-exit"), true);
    assert.equal(pmKids[2].classList.contains("activity-group"), true);
    assert.equal(pmKids[3].classList.contains("plan-mode-banner"), true);
    assert.equal(pmKids[3].classList.contains("is-enter"), true);

    assert.equal(pmKids[1].querySelectorAll(".plan-mode-body").length, 0);
    pmKids[1].open = true;
    pmKids[1].dispatchEvent({ type: "toggle" });
    assert.equal(pmKids[1].querySelectorAll(".plan-mode-body").length, 1);
    assert.equal(pmKids[1].querySelectorAll(".plan-mode-body")[0].querySelectorAll("li").length, 1);

    // Inline edit row reads as "Edited <file>" with dot instead of outer bordered card
    const editRows = pmEl.querySelectorAll(".inline-edit-card");
    assert.equal(editRows.length, 0); // inside lazy activity-group until opened
    pmKids[2].open = true;
    pmKids[2].dispatchEvent({ type: "toggle" });
    const openedEdit = pmKids[2].querySelectorAll(".inline-edit-card")[0];
    assert.ok(openedEdit);
    assert.equal(openedEdit.querySelectorAll(".tool-dot").length, 1);
    assert.equal(openedEdit.querySelectorAll(".edit-open-btn")[0].textContent, "Changes");

    // CSS restraint + flat styling audit
    assert.match(stylesCss, /\.plan-mode-banner\s*\{[^}]*var\(--green\)/);
    assert.equal(/\.plan-mode-banner\.is-enter\b/.test(stylesCss), false);
    assert.match(stylesCss, /\.orch-pill-phase\.is-plan\s*\{[^}]*color:\s*var\(--green\)/);
    assert.match(stylesCss, /\.swarm-agent-pill\s*\{[^}]*background:\s*transparent/);
    assert.match(stylesCss, /\.inspector-action-btn\[aria-pressed="true"\]\s*\{/);
    assert.equal(stylesCss.includes(".swarm-msg-body.is-clamped"), false);
    assert.match(stylesCss, /\.swarm-search-input\s*\{[^}]*min-width:\s*0/);
    assert.match(stylesCss, /\.swarm-feed\s*\{[^}]*background:\s*var\(--bg-canvas\)/);
    assert.match(stylesCss, /\.swarm-msg-card\s*\{[^}]*min-width:\s*0[^}]*background:\s*var\(--bg-surface\)/);
    assert.match(stylesCss, /\.swarm-graph-selection-strip\s+\.swarm-state-badge\s*\{[^}]*margin-inline-start:\s*0/);
    assert.match(stylesCss, /\.tool-card\s*\{[^}]*border:\s*0/);
    assert.match(stylesCss, /\.inline-edit-card\s*\{[^}]*border:\s*0/);
    assert.match(stylesCss, /\.tool-group\s*\{[^}]*border:\s*0/);
    assert.match(stylesCss, /\.subagent-group\s*\{[^}]*border:\s*0/);
    assert.equal(/color-mix\(/i.test(stylesCss), false);
    assert.equal(/--[a-z0-9-]+-soft/i.test(stylesCss), false);
    assert.equal(/text-transform:\s*uppercase/i.test(stylesCss), false);
    assert.equal(/font-weight:\s*(600|700)\b/i.test(stylesCss), false);
    assert.equal(/\bblur\(/i.test(stylesCss), false);
    assert.equal(/transition:[^\n;]*allow-discrete/i.test(stylesCss), false);
    assert.equal(/(topbar-activity-bar|topbar-sweep|text-shimmer)/.test(stylesCss), false);
    assert.equal(/\.msg-(?:user|assistant)[^{]*\{[^}]*view-rise-in/.test(stylesCss), false);
    assert.equal(/caret-blink/.test(stylesCss), false);
    assert.equal(/\.msg-assistant\.is-streaming\s+\.prose:last-of-type/.test(stylesCss), false);

    // Mobile @media (max-width: 780px) overrides specificity of collapsed grid states and pins .main-area
    const mobileIdx = stylesCss.indexOf("@media (max-width: 780px)");
    assert.ok(mobileIdx >= 0);
    let depth = 0;
    let mobileEnd = stylesCss.length;
    for (let pos = stylesCss.indexOf("{", mobileIdx); pos >= 0 && pos < stylesCss.length; pos++) {
      if (stylesCss[pos] === "{") depth++;
      else if (stylesCss[pos] === "}") {
        depth--;
        if (depth === 0) {
          mobileEnd = pos + 1;
          break;
        }
      }
    }
    const mobileBlock = stylesCss.slice(mobileIdx, mobileEnd);
    assert.ok(mobileBlock.includes("body.sidebar-collapsed.inspector-collapsed .app-shell"));
    assert.ok(mobileBlock.includes("body.in-settings.sidebar-collapsed .app-shell"));
    assert.match(mobileBlock, /\.main-area\s*\{[^}]*grid-column:\s*1\s*\/\s*-1/);

    // 17. Model menu & Settings group labels ("Orchestrator", "Gemini", "Third Party"),
    // Orchestrator sub-labels ("native", "<Planner> > <Executor>"), and no topbar Swarm button.
    assert.equal(indexHtml.includes("btn-topbar-swarm"), false);
    assert.equal(stylesCss.includes(".topbar-swarm-btn"), false);

    ex.state.settings.defaultOrchestrator = {
      planner: { model: "gemini-4-neon", effort: "xhigh" },
      executor: { model: "gemini-4-hydrogen", effort: "xhigh" },
    };
    ex.syncComposerControls();
    const modelMenuEl = getEl("model-menu-container");
    assert.deepEqual(
      Array.from(modelMenuEl.querySelectorAll(".menu-group-label")).map((el) => el.textContent),
      ["Orchestrator", "Gemini", "Third Party"],
    );
    const modelBtns = Array.from(modelMenuEl.querySelectorAll("button"));
    for (const presetId of ["gemini-pro-orchestrator-neon", "gemini-pro-orchestrator", "gemini-pro-orchestrator-argon"]) {
      const btn = modelBtns.find((b) => b.dataset.value === presetId);
      assert.ok(btn);
      assert.equal(btn.querySelectorAll(".menu-item-desc")[0]?.textContent, "native");
    }
    const customOrchBtn = modelBtns.find((b) => b.dataset.value === "orchestrator");
    assert.ok(customOrchBtn);
    assert.equal(customOrchBtn.querySelectorAll(".menu-item-desc")[0]?.textContent, "Neon XH > Hydrogen XH");

    ex.syncSettingsModelAndEffortOptions();
    const defaultModelSel = getEl("set-default-model");
    assert.deepEqual(
      Array.from(defaultModelSel.querySelectorAll("optgroup")).map((g) => g.label),
      ["Orchestrator", "Gemini", "Third Party"],
    );

    const prevActiveSess = ex.state.activeSession;
    const prevPendingMs = ex.state.pendingNewChatModelState;
    const prevDefModel = ex.state.settings.defaultModel;
    ex.state.activeSession = null;
    ex.state.pendingNewChatModelState = {
      kind: "orchestrator",
      model: "orchestrator",
      effort: null,
      userMode: "default",
      orchestrator: {
        planner: { model: "gemini-4-neon", effort: "xhigh" },
        executor: { model: "gemini-4-hydrogen", effort: "xhigh" },
        phase: "plan",
      },
    };
    ex.syncComposerControls();
    const orchPhaseEl = getEl("orch-config-label").querySelectorAll(".orch-pill-phase")[0];
    assert.ok(orchPhaseEl);
    assert.equal(orchPhaseEl.textContent, "Plan");
    assert.equal(orchPhaseEl.classList.contains("is-plan"), true);

    ex.state.pendingNewChatModelState.orchestrator.phase = "execute";
    ex.syncComposerControls();
    const orchExecEl = getEl("orch-config-label").querySelectorAll(".orch-pill-phase")[0];
    assert.ok(orchExecEl);
    assert.equal(orchExecEl.textContent, "Exec");
    assert.equal(orchExecEl.classList.contains("is-execute"), true);

    ex.state.activeSession = prevActiveSess;
    ex.state.pendingNewChatModelState = prevPendingMs;
    ex.state.settings.defaultModel = prevDefModel;
    ex.syncComposerControls();

    // 18. Thinking body trims trailing blank lines, mobile codeblock CSS containment, and server-anchored busyStartedAt
    const thinkMsgEl = ex.buildMessageEl({
      id: "m-think-trim",
      role: "assistant",
      blocks: [{ type: "thinking", text: "Line one\n\nLine two\n\n" }],
    });
    const thinkCard = thinkMsgEl.querySelectorAll(".thinking-card")[0];
    assert.ok(thinkCard);
    thinkCard.open = true;
    thinkCard.dispatchEvent({ type: "toggle" });
    assert.equal(thinkCard.querySelectorAll(".thinking-body")[0]?.textContent, "Line one\n\nLine two");

    assert.match(stylesCss, /\.message-scroll\s*\{[^}]*overflow-x:\s*hidden/);
    assert.match(stylesCss, /\.msg-assistant\s*\{[^}]*min-width:\s*0/);
    assert.match(stylesCss, /\.prose\s*\{[^}]*min-width:\s*0/);
    assert.match(stylesCss, /\.code-block\s*\{[^}]*min-width:\s*0/);
    assert.match(stylesCss, /\.code-block\s*\{[^}]*max-width:\s*100%/);

    const timerSess = { sessionId: "s-timer", cwd: "/home/u/Projects/agyremote", busy: false, busyStartedAt: null, messages: [] };
    ex.mergeSessionMeta(timerSess, { busy: true, busyStartedAt: 1700000123456 });
    assert.equal(timerSess.busyStartedAt, 1700000123456);
    timerSess.busyStartedAt = null;
    timerSess.busy = false;
    ex.state.loadedCache.set("s-timer", timerSess);
    fakeWs.emitMessage({
      type: "session_update",
      sessionId: "s-timer",
      updateKind: "thinking",
      busy: true,
      busyStartedAt: 1700000123456,
    });
    assert.equal(timerSess.busyStartedAt, 1700000123456);
    fakeWs.emitMessage({
      type: "turn_done",
      sessionId: "s-timer",
      busy: false,
      busyStartedAt: null,
    });
    assert.equal(timerSess.busyStartedAt, null);

    // 19. Sidebar footer shows backend-provided server version + boot time and updates live on WS acp_status
    const srvMetaEl = getEl("server-version-meta");
    const srvTextEl = getEl("server-version-text");
    assert.equal(srvMetaEl.hidden, false);
    assert.ok(srvTextEl.textContent.startsWith("server v0.2.1 · up "));
    fakeWs.emitMessage({
      type: "acp_status",
      status: { connected: true, version: "1.5.20", name: "Mock ACP" },
      server: { version: "0.2.2", startedAt: "2026-11-29T07:05:09.000Z", pid: 55555 },
    });
    assert.ok(srvTextEl.textContent.startsWith("server v0.2.2 · up "));
    assert.ok(srvMetaEl.title.includes("PID 55555"));

    // 20. Topbar subtitle shows project name (path in tooltip) and Unassigned/folderless chats never retain old cwd or inspector files/changes
    ex.state.sessions.push(
      {
        sessionId: "s-20-agy",
        cwd: "/home/u/Projects/agyremote",
        projectId: "proj-agy",
        projectName: "agyremote",
        projectKey: "proj-agy",
        projectCwd: "/home/u/Projects/agyremote",
        projectWorkspacePaths: ["/home/u/Projects/agyremote"],
        title: "Agy 20",
        updatedAt: "2026-11-28T23:10:00Z",
        archived: false,
      },
      {
        sessionId: "s-20-ioniq",
        cwd: "/home/u/Projects/hmg-phone-profiles",
        projectId: "proj-ioniq5",
        projectName: "ioniq5",
        projectKey: "proj-ioniq5",
        projectCwd: "/home/u/Projects/hmg-phone-profiles",
        projectWorkspacePaths: ["/home/u/Projects/hmg-phone-profiles", "/home/u/Projects/hmg-aa-ev"],
        title: "Ioniq 20",
        updatedAt: "2026-11-28T23:09:00Z",
        archived: false,
      },
      {
        sessionId: "s-20-un",
        cwd: "",
        projectId: "",
        projectName: "",
        projectKey: "__unassigned__",
        projectCwd: "",
        projectWorkspacePaths: [],
        title: "Unassigned 20",
        updatedAt: "2026-11-28T23:08:00Z",
        archived: false,
      },
      {
        sessionId: "s-20-gen",
        cwd: "",
        projectId: "proj-gen",
        projectName: "general",
        projectKey: "proj-gen",
        projectCwd: "",
        projectWorkspacePaths: [],
        title: "General 20",
        updatedAt: "2026-11-28T23:07:00Z",
        archived: false,
      },
    );
    const topCwdEl = getEl("active-chat-cwd");
    ex.state.activeSession = null;
    ex.state.changesState = { cwd: "", noWorkspace: false, isGitRepo: false, branch: null, files: [], loading: false, error: null };

    await ex.selectSession("s-20-agy", "/home/u/Projects/agyremote");
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(topCwdEl.textContent, "agyremote");
    assert.ok(topCwdEl.title.includes("~/Projects/agyremote"));
    assert.equal(ex.state.changesState.files.length, 1);
    assert.equal(getEl("tab-changes-count").textContent, "1");

    await ex.selectSession("s-20-ioniq", "/home/u/Projects/hmg-phone-profiles");
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(topCwdEl.textContent, "ioniq5");
    assert.ok(topCwdEl.title.includes("~/Projects/hmg-phone-profiles"));

    await ex.selectSession("s-20-agy", "/home/u/Projects/agyremote");
    await ex.selectSession("s-20-un", "");
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(topCwdEl.textContent, "Unassigned");
    assert.equal(ex.state.changesState.files.length, 0);
    assert.equal(ex.state.changesState.noWorkspace, true);
    assert.equal(getEl("tab-changes-count").textContent, "0");
    ex.renderChangesPane();
    assert.equal(getEl("inspector-content").textContent.includes("No workspace folder assigned to this chat."), true);
    ex.renderFilesPane();
    assert.equal(getEl("inspector-content").innerHTML.includes("No workspace folder assigned to this chat."), true);

    await ex.selectSession("s-20-gen", "");
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(topCwdEl.textContent, "general");
    assert.equal(ex.state.changesState.files.length, 0);

    // 21. Action popover menus (#attach-menu, #chat-item-menu) include SVG icons, scope checkmark gutter to checkable items,
    //     and toggle Archive/Restore labels without clobbering SVG icons
    assert.equal(/\[focusgroup~="menu"\]\s+button::before\b/.test(stylesCss), false);
    assert.match(
      stylesCss,
      /\[focusgroup~="menu"\]\s+button:is\(\[role="menuitemradio"\],\s*\[role="menuitemcheckbox"\],\s*\[aria-checked\]\)::before/,
    );
    assert.match(stylesCss, /\[focusgroup~="menu"\]\s+button\s+\.menu-item-icon\s*\{/);

    const attachMenuMatch = /id="attach-menu"[\s\S]*?<\/div>\s*<\/div>/.exec(indexHtml);
    assert.ok(attachMenuMatch);
    assert.equal(attachMenuMatch[0].match(/class="menu-item-icon"/g)?.length, 3);
    assert.ok(attachMenuMatch[0].includes('data-attach-action="image"'));
    assert.ok(attachMenuMatch[0].includes('data-attach-action="file"'));
    assert.ok(attachMenuMatch[0].includes('data-attach-action="folder"'));

    const chatMenuMatch = /id="chat-item-menu"[\s\S]*?<\/div>\s*<\/div>/.exec(indexHtml);
    assert.ok(chatMenuMatch);
    assert.ok(chatMenuMatch[0].includes('id="chat-menu-rename"'));
    assert.ok(chatMenuMatch[0].includes('id="chat-menu-fork"'));
    assert.ok(chatMenuMatch[0].includes('id="chat-menu-archive-icon"'));
    assert.ok(chatMenuMatch[0].includes('id="chat-menu-restore-icon"'));
    assert.ok(chatMenuMatch[0].includes('id="chat-menu-archive-label"'));
    assert.ok(chatMenuMatch[0].includes('id="chat-menu-delete"'));
    assert.equal(chatMenuMatch[0].match(/class="menu-item-icon"/g)?.length, 5);

    const chatArchBtn = getEl("chat-menu-archive");
    const chatArchIcon = getEl("chat-menu-archive-icon");
    const chatRestIcon = getEl("chat-menu-restore-icon");
    const chatArchLabel = getEl("chat-menu-archive-label");
    chatArchBtn.replaceChildren(chatArchIcon, chatRestIcon, chatArchLabel);

    ex.state.sessions.push({
      sessionId: "s-21-arch",
      cwd: "/home/u/Projects/agyremote",
      projectId: "proj-agy",
      projectName: "agyremote",
      projectKey: "proj-agy",
      projectCwd: "/home/u/Projects/agyremote",
      projectWorkspacePaths: ["/home/u/Projects/agyremote"],
      title: "Archived 21",
      updatedAt: "2026-11-28T23:05:00Z",
      archived: true,
    });
    ex.state.workspaceFilter = "all";
    ex.state.searchQuery = "";
    ex.state.archivedExpanded = true;
    ex.renderChatList();

    const activeMoreBtn = chatList.querySelectorAll(".project-folder")[0].querySelectorAll(".chat-item-more-btn")[0];
    assert.ok(activeMoreBtn);
    activeMoreBtn.dispatchEvent({ type: "click", stopPropagation() {} });
    assert.equal(chatArchLabel.textContent, "Archive");
    assert.equal(chatArchIcon.hidden, false);
    assert.equal(chatRestIcon.hidden, true);
    assert.equal(chatArchBtn.childNodes.length, 3);

    const archivedMoreBtn = chatList.querySelectorAll(".archived-section")[0].querySelectorAll(".chat-item-more-btn")[0];
    assert.ok(archivedMoreBtn);
    archivedMoreBtn.dispatchEvent({ type: "click", stopPropagation() {} });
    assert.equal(chatArchLabel.textContent, "Restore");
    assert.equal(chatArchIcon.hidden, true);
    assert.equal(chatRestIcon.hidden, false);
    assert.equal(chatArchBtn.childNodes.length, 3);

    // 22. Project / workspace folder creation dialog creates folders, handles errors, and optionally starts a chat
    ex.state.creatingNewChat = null;
    const createDlg = getEl("create-folder-dialog");
    const createForm = getEl("create-folder-form");
    const createParentInp = getEl("create-folder-parent");
    const createNameInp = getEl("create-folder-name");
    const createInitGit = getEl("create-folder-init-git");
    const createStartChat = getEl("create-folder-start-chat");
    const createErrEl = getEl("create-folder-error");

    // 22a. Clicking #btn-new-folder opens #create-folder-dialog with default parent ~/Projects
    getEl("btn-new-folder").dispatchEvent({ type: "click", stopPropagation() {} });
    assert.equal(createDlg.open, true);
    assert.equal(createParentInp.value, "~/Projects");

    // 22b. Creating a folder with startChat=false updates workspaces & projects without spawning a session
    win.__fetchLog.length = 0;
    ex.openNewChatDraft();
    createNameInp.value = "fresh-app";
    createStartChat.checked = false;
    createInitGit.checked = false;
    createForm.dispatchEvent({ type: "submit", preventDefault() {} });
    await new Promise((r) => setTimeout(r, 25));

    const wsCreateReqs1 = win.__fetchLog.filter((r) => r.method === "POST" && r.url === "/api/workspaces");
    assert.equal(wsCreateReqs1.length, 1);
    assert.deepEqual(wsCreateReqs1[0].body, {
      parentDir: "~/Projects",
      name: "fresh-app",
      initGit: false,
    });
    assert.equal(createDlg.open, false);
    assert.equal(
      win.__fetchLog.some((r) => r.method === "POST" && r.url === "/api/sessions"),
      false,
    );
    assert.ok(ex.state.workspaces.some((w) => w.path === "/home/u/Projects/fresh-app"));
    assert.ok(ex.state.projects.some((p) => p.cwd === "/home/u/Projects/fresh-app"));
    const draftNamesAfterCreate = getEl("message-list")
      .querySelectorAll(".draft-project-card")
      .map((c) => c.querySelectorAll(".draft-project-name")[0].textContent);
    assert.ok(draftNamesAfterCreate.includes("fresh-app"));

    // 22c. Duplicate folder (409) shows inline error and keeps dialog open
    getEl("btn-new-folder").dispatchEvent({ type: "click", stopPropagation() {} });
    assert.equal(createDlg.open, true);
    createNameInp.value = "existing-app";
    createForm.dispatchEvent({ type: "submit", preventDefault() {} });
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(createDlg.open, true);
    assert.equal(createErrEl.hidden, false);
    assert.match(createErrEl.textContent, /already exists/i);

    // 22d. Creating with startChat=true & initGit=true calls POST /api/workspaces then POST /api/sessions
    win.__fetchLog.length = 0;
    createNameInp.value = "fresh-git-app";
    createInitGit.checked = true;
    createStartChat.checked = true;
    createForm.dispatchEvent({ type: "submit", preventDefault() {} });
    await new Promise((r) => setTimeout(r, 40));

    const wsCreateReqs2 = win.__fetchLog.filter((r) => r.method === "POST" && r.url === "/api/workspaces");
    assert.equal(wsCreateReqs2.length, 1);
    assert.deepEqual(wsCreateReqs2[0].body, {
      parentDir: "~/Projects",
      name: "fresh-git-app",
      initGit: true,
    });
    assert.equal(createDlg.open, false);
    const sessCreateAfterFolder = win.__fetchLog.filter((r) => r.method === "POST" && r.url === "/api/sessions");
    assert.equal(sessCreateAfterFolder.length, 1);
    assert.equal(sessCreateAfterFolder[0].body.cwd, "/home/u/Projects/fresh-git-app");

    // 23. Live elicitation/create multi-question UI (no autosend), clean resolved cards, and message queueing
    const qSess = {
      sessionId: "s-qtest",
      cwd: "/home/u/Projects/agyremote",
      acpAttached: true,
      busy: true,
      messages: [
        {
          id: "m-q-1",
          role: "assistant",
          blocks: [
            {
              type: "question",
              toolCallId: "tc-q-live",
              status: "pending",
              resolved: false,
              prompt: "Choose DB",
              options: ["SQLite (Recommended)", "Postgres"],
            },
          ],
        },
      ],
      pendingPermissions: [],
      pendingQuestions: [],
      queuedMessages: [],
    };
    ex.state.loadedCache.set("s-qtest", qSess);
    ex.state.activeSession = qSess;
    ex.state.activeChatId = "s-qtest";
    ex.state.draftNewChat = false;
    ex.state.inSettings = false;
    ex.state.inUsage = false;
    ex.renderMessages({ preserveScroll: false });
    win.__fetchLog.length = 0;

    // 23a. WS question_request renders a single .question-card.is-live and suppresses duplicate inline block
    fakeWs.emitMessage({
      sessionId: "s-qtest",
      type: "question_request",
      request: {
        requestId: "req-live-1",
        sessionId: "s-qtest",
        toolCallId: "tc-q-live",
        isElicitation: true,
        message: "Answer preferences",
        questions: [
          {
            key: "q1",
            otherKey: "q1_other",
            prompt: "Choose DB",
            multiSelect: false,
            options: [
              { value: "1", label: "(Recommended) SQLite" },
              { value: "2", label: "Postgres" },
            ],
            allowOther: true,
          },
          {
            key: "q2",
            otherKey: "q2_other",
            prompt: "Features",
            multiSelect: true,
            options: [
              { value: "1", label: "Auth" },
              { value: "2", label: "Queue" },
            ],
            allowOther: true,
          },
        ],
      },
    });
    await new Promise((r) => setTimeout(r, 25));

    const msgListEl = getEl("message-list");
    const liveQCards = msgListEl.querySelectorAll(".question-card");
    assert.equal(liveQCards.length, 1);
    const liveCard = liveQCards[0];
    assert.equal(liveCard.classList.contains("is-live"), true);
    assert.equal(liveCard.querySelectorAll(".question-rec-badge")[0].textContent, "Recommended");
    assert.equal(liveCard.querySelectorAll(".question-opt-text")[0].textContent, "SQLite");

    // 23b. Answer Q1 single-select -> Next -> Q2 multi-select + Other -> Submit sends structured RPC without chat autosend
    const q1Radios = liveCard.querySelectorAll("input").filter((inp) => inp.type === "radio");
    q1Radios[0].checked = true;
    q1Radios[0].dispatchEvent({ type: "change" });
    liveCard.querySelectorAll("button").find((b) => b.textContent === "Next").dispatchEvent({ type: "click" });

    const q2Checkboxes = liveCard.querySelectorAll("input").filter((inp) => inp.type === "checkbox");
    q2Checkboxes[0].checked = true;
    q2Checkboxes[0].dispatchEvent({ type: "change" });
    const q2Other = liveCard.querySelectorAll(".question-other")[0];
    q2Other.value = "CLI";
    q2Other.dispatchEvent({ type: "input" });
    liveCard.querySelectorAll("button").find((b) => b.textContent === "Submit").dispatchEvent({ type: "click" });
    await new Promise((r) => setTimeout(r, 25));

    const qPostReqs = win.__fetchLog.filter((r) => r.method === "POST" && r.url === "/api/questions/req-live-1");
    assert.equal(qPostReqs.length, 1);
    assert.deepEqual(qPostReqs[0].body, {
      action: "accept",
      content: { q1: "1", q2: ["1"], q2_other: "CLI" },
    });
    assert.equal(
      win.__fetchLog.some((r) => r.method === "POST" && r.url === "/api/sessions/s-qtest/prompt"),
      false,
    );

    // 23c. Skip button sends { action: "cancel", cancelled: true }
    fakeWs.emitMessage({
      sessionId: "s-qtest",
      type: "question_request",
      request: {
        requestId: "req-live-skip",
        sessionId: "s-qtest",
        toolCallId: "",
        isElicitation: true,
        message: "Skip check",
        questions: [{ key: "q1", otherKey: null, prompt: "Skip me?", multiSelect: false, options: [], allowOther: true }],
      },
    });
    await new Promise((r) => setTimeout(r, 25));
    const skipCard = msgListEl.querySelectorAll(".question-card").find((c) => c.dataset?.requestId === "req-live-skip");
    assert.ok(skipCard);
    skipCard.querySelectorAll("button").find((b) => b.textContent === "Skip").dispatchEvent({ type: "click" });
    await new Promise((r) => setTimeout(r, 25));
    const skipPostReqs = win.__fetchLog.filter((r) => r.method === "POST" && r.url === "/api/questions/req-live-skip");
    assert.equal(skipPostReqs.length, 1);
    assert.deepEqual(skipPostReqs[0].body, { action: "cancel", cancelled: true });

    // 23d. Resolved multi-question & unattached pending question cards render cleanly without raw metadata or autosend buttons
    const resolvedQEl = ex.buildMessageEl({
      id: "m-q-res",
      role: "assistant",
      blocks: [
        {
          type: "question",
          resolved: true,
          answerText: "Q1: SQLite · Q2: Auth",
          questions: [
            { prompt: "Choose DB", resolved: true, answerText: "SQLite" },
            { prompt: "Features", resolved: true, answerText: "Auth" },
          ],
        },
      ],
    });
    assert.equal(resolvedQEl.querySelectorAll(".question-summary-item").length, 2);
    assert.equal(resolvedQEl.textContent.includes("Created At:"), false);
    assert.equal(resolvedQEl.querySelectorAll("button").length, 0);

    const unattachedPendingQEl = ex.buildMessageEl({
      id: "m-q-wait",
      role: "assistant",
      blocks: [{ type: "question", resolved: false, prompt: "Choose DB", options: ["SQLite (Recommended)"] }],
    });
    assert.equal(unattachedPendingQEl.querySelectorAll("button").length, 0);
    assert.match(unattachedPendingQEl.querySelectorAll(".perm-resolved")[0].textContent, /Awaiting response/);

    // 23e. Busy composer queueing UI, dedicated #btn-stop, Enter safety on empty composer, and Edit/Remove queue controls
    win.__fetchLog.length = 0;
    qSess.busy = true;
    qSess.queuedMessages = [];
    pi.replaceChildren();
    ex.renderMessages({ preserveScroll: false });
    ex.renderQueuedMessagesBar();
    ex.syncSendButtonState();

    const btnSend = getEl("btn-send");
    const btnStop = getEl("btn-stop");
    const qBar = getEl("queued-messages-bar");
    assert.equal(btnSend.classList.contains("is-stop"), true);
    assert.equal(btnSend.classList.contains("is-queue"), false);
    assert.equal(btnStop.hidden, true);
    assert.equal(qBar.hidden, true);

    // Enter on empty busy composer does NOT cancel active turn
    await ex.handleSendOrCancelClick({ fromKeyboard: true });
    assert.equal(
      win.__fetchLog.some((r) => r.method === "POST" && r.url === "/api/sessions/s-qtest/cancel"),
      false,
    );

    // Typing while busy switches #btn-send to .is-queue and shows #btn-stop
    pi.replaceChildren(makeText("First queued", pi));
    ex.syncSendButtonState();
    assert.equal(btnSend.classList.contains("is-queue"), true);
    assert.equal(btnSend.classList.contains("is-stop"), false);
    assert.equal(btnStop.hidden, false);

    // Queue first message
    await ex.handleSendOrCancelClick({ fromKeyboard: false });
    const qPrompts1 = win.__fetchLog.filter((r) => r.method === "POST" && r.url === "/api/sessions/s-qtest/prompt");
    assert.equal(qPrompts1.length, 1);
    assert.equal(qPrompts1[0].body.queueIfBusy, true);
    assert.equal(qPrompts1[0].body.text, "First queued");
    assert.equal(qBar.hidden, false);
    assert.equal(qBar.querySelectorAll(".queued-msg-row").length, 1);

    // Type second message -> click #btn-stop calls /cancel explicitly -> then queue second message
    pi.replaceChildren(makeText("Second queued", pi));
    ex.syncSendButtonState();
    assert.equal(btnStop.hidden, false);
    btnStop.dispatchEvent({ type: "click" });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(
      win.__fetchLog.filter((r) => r.method === "POST" && r.url === "/api/sessions/s-qtest/cancel").length,
      1,
    );

    await ex.handleSendOrCancelClick({ fromKeyboard: false });
    assert.equal(qBar.querySelectorAll(".queued-msg-row").length, 2);

    // Edit first queued message -> deletes q-item-1 and restores text into composer
    const rowsAfter2 = qBar.querySelectorAll(".queued-msg-row");
    rowsAfter2[0].querySelectorAll("button").find((b) => b.textContent === "Edit").dispatchEvent({ type: "click" });
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(
      win.__fetchLog.some((r) => r.method === "DELETE" && r.url === "/api/sessions/s-qtest/queue/q-item-1"),
      true,
    );
    assert.match(pi.textContent, /First queued/);
    assert.equal(qBar.querySelectorAll(".queued-msg-row").length, 1);

    // Remove remaining queued item -> hides #queued-messages-bar
    const rowsAfterEdit = qBar.querySelectorAll(".queued-msg-row");
    rowsAfterEdit[0].querySelectorAll("button").find((b) => b.textContent === "×").dispatchEvent({ type: "click" });
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(
      win.__fetchLog.some((r) => r.method === "DELETE" && r.url === "/api/sessions/s-qtest/queue/q-item-2"),
      true,
    );
    assert.equal(qBar.hidden, true);

    // 24. Multi-ACP OpenCode provider UI: footer status, sidebar filter + tag, unlocked/locked pill, searchable/pinnable model picker, and chat delete
    win.__fetchLog.length = 0;
    ex.state.settings.opencodeEnabled = true;
    ex.state.providers = {
      agy: { connected: true, enabled: true, version: "1.5.19", name: "Mock ACP" },
      opencode: { connected: true, enabled: true, version: "2.4.2", name: "OpenCode", canDelete: true },
    };
    ex.renderAcpStatus();
    assert.equal(getEl("opencode-status-meta").hidden, false);
    assert.equal(getEl("opencode-status-text").textContent, "opencode 2.4.2 · live");

    const agyMixed = {
      sessionId: "s-mix-agy",
      provider: "agy",
      cwd: "/home/u/Projects/agyremote",
      projectId: "proj-agy",
      projectName: "agyremote",
      projectKey: "proj-agy",
      projectCwd: "/home/u/Projects/agyremote",
      title: "Mixed Agy Chat",
      updatedAt: "2026-11-29T09:00:00Z",
      archived: false,
    };
    const ocMixed = {
      sessionId: "ses_oc_1",
      provider: "opencode",
      cwd: "/home/u/Projects/agyremote",
      projectId: "proj-agy",
      projectName: "agyremote",
      projectKey: "proj-agy",
      projectCwd: "/home/u/Projects/agyremote",
      title: "Mixed OpenCode Chat",
      updatedAt: "2026-11-29T09:05:00Z",
      archived: false,
    };
    ex.state.sessions = [ocMixed, agyMixed];
    ex.state.workspaceFilter = "all";
    ex.state.searchQuery = "";
    ex.state.providerFilter = "all";
    ex.syncProviderFilterUI();
    assert.equal(getEl("sidebar-provider-filter").hidden, false);
    ex.renderChatList();
    assert.equal(chatList.querySelectorAll(".chat-item").length, 2);
    assert.equal(chatList.querySelectorAll(".chat-provider-tag").length, 1);
    assert.equal(chatList.querySelectorAll(".chat-provider-tag")[0].textContent, "opencode");

    // Sidebar provider filter buttons filter rows
    getEl("filter-provider-opencode").dispatchEvent({ type: "click" });
    assert.equal(ex.state.providerFilter, "opencode");
    assert.equal(chatList.querySelectorAll(".chat-item").length, 1);
    assert.equal(chatList.querySelectorAll(".chat-item-title")[0].textContent, "Mixed OpenCode Chat");

    getEl("filter-provider-agy").dispatchEvent({ type: "click" });
    assert.equal(ex.state.providerFilter, "agy");
    assert.equal(chatList.querySelectorAll(".chat-item").length, 1);
    assert.equal(chatList.querySelectorAll(".chat-item-title")[0].textContent, "Mixed Agy Chat");

    getEl("filter-provider-all").dispatchEvent({ type: "click" });
    assert.equal(chatList.querySelectorAll(".chat-item").length, 2);

    // Draft new chat leaves #provider-trigger unlocked; switching to opencode loads catalog + searchable/pinnable model picker
    ex.openNewChatDraft();
    const provTrigger = getEl("provider-trigger");
    assert.equal(provTrigger.classList.contains("is-locked"), false);
    const provMenu = getEl("provider-menu");
    const provMenuGroup = getEl("provider-menu-group");
    provMenuGroup.dataset.menuKind = "provider";
    if (!provMenu.contains(provMenuGroup)) provMenu.appendChild(provMenuGroup);
    provMenu.querySelector = (sel) => (sel === "[data-menu-kind]" ? provMenuGroup : provMenu.querySelectorAll(sel)[0] || null);
    ex.renderProviderDropdown();
    const ocChoiceBtn = provMenuGroup.querySelectorAll("button").find((b) => b.dataset?.value === "opencode");
    assert.ok(ocChoiceBtn);
    await ex.handleMenuSelection(provMenu, ocChoiceBtn);
    await new Promise((r) => setTimeout(r, 25));

    assert.equal(ex.state.draftProvider, "opencode");
    assert.ok(win.__fetchLog.some((r) => r.method === "GET" && r.url.startsWith("/api/providers/opencode/catalog")));
    const modelMenuBox = getEl("model-menu-container");
    assert.equal(modelMenuBox.querySelectorAll(".model-picker-search").length, 1);
    assert.ok(modelMenuBox.querySelectorAll(".model-chip-btn").length >= 2);
    assert.equal(modelMenuBox.querySelectorAll(".model-row").length, 2);
    const pinBtns = modelMenuBox.querySelectorAll(".model-pin-btn");
    assert.equal(pinBtns.length, 2);
    pinBtns[1].dispatchEvent({ type: "click", stopPropagation() {} });
    await new Promise((r) => setTimeout(r, 20));
    const putPin = win.__fetchLog.find((r) => r.method === "PUT" && r.url === "/api/settings");
    assert.ok(putPin);
    assert.ok(Array.isArray(putPin.body.opencodePinnedModels));
    assert.equal(putPin.body.opencodePinnedModels.length, 1);

    // Idle active session keeps #provider-trigger unlocked for handoff switching; busy turn locks it
    await ex.selectSession("ses_oc_1", "/home/u/Projects/agyremote");
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(provTrigger.classList.contains("is-locked"), false);
    ex.state.activeSession.busy = true;
    ex.renderProviderDropdown();
    assert.equal(provTrigger.classList.contains("is-locked"), true);
    ex.state.activeSession.busy = false;
    ex.renderProviderDropdown();
    assert.equal(provTrigger.classList.contains("is-locked"), false);

    // #chat-item-menu shows Delete only for opencode, and clicking deletes via DELETE /api/sessions/:id
    ex.openChatContextMenu(agyMixed, null, null);
    assert.equal(getEl("chat-menu-delete").hidden, true);
    ex.openChatContextMenu(ocMixed, null, null);
    assert.equal(getEl("chat-menu-delete").hidden, false);

    getEl("chat-menu-delete").dispatchEvent({ type: "click" });
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(
      win.__fetchLog.some((r) => r.method === "DELETE" && r.url === "/api/sessions/ses_oc_1?provider=opencode"),
      true,
    );
    assert.equal(ex.state.sessions.some((s) => s.sessionId === "ses_oc_1"), false);

    // 25. Environment pane state isolation, /api/quota decoupling, error recovery, and reconcileCachedSession cwd change
    const origFetch = win.fetch;
    let releaseDeferredEnv = null;
    let deferNextEnv = false;
    let forceFailQuota = false;
    let forceFailEnv = false;
    const envSessions = new Map([
      [
        "s-env-agy",
        {
          sessionId: "s-env-agy",
          provider: "agy",
          cwd: "/home/u/Projects/agyremote",
          projectId: "proj-agy",
          projectName: "agyremote",
          projectKey: "proj-agy",
          projectCwd: "/home/u/Projects/agyremote",
          title: "Env Agy",
          modelState: { kind: "single", model: "gemini-4-neon", effort: "high" },
          updatedAt: "2026-11-29T10:00:00Z",
          archived: false,
        },
      ],
      [
        "s-env-ioniq",
        {
          sessionId: "s-env-ioniq",
          provider: "agy",
          cwd: "/home/u/Projects/hmg-aa-ev",
          projectId: "proj-ioniq5",
          projectName: "ioniq5",
          projectKey: "proj-ioniq5",
          projectCwd: "/home/u/Projects/hmg-phone-profiles",
          title: "Env Ioniq5",
          modelState: { kind: "single", model: "gemini-4-hydrogen", effort: "xhigh" },
          updatedAt: "2026-11-29T09:50:00Z",
          archived: false,
        },
      ],
      [
        "s-env-cached",
        {
          sessionId: "s-env-cached",
          provider: "agy",
          cwd: "/home/u/Projects/old",
          projectId: "",
          projectName: "oldproj",
          projectKey: "ws:/home/u/Projects/old",
          projectCwd: "/home/u/Projects/old",
          title: "Env Cached",
          modelState: { kind: "single", model: "gemini-4-neon", effort: "high" },
          updatedAt: "2026-11-29T09:40:00Z",
          archived: false,
        },
      ],
    ]);

    try {
      win.fetch = async (url, init = {}) => {
        const method = String(init?.method || "GET").toUpperCase();
        win.__fetchLog.push({ url, method, body: null });
        const uObj = new URL(url, "http://127.0.0.1");
        if (uObj.pathname === "/api/quota") {
          if (forceFailQuota) {
            return { ok: false, status: 500, text: async () => JSON.stringify({ error: "quota unavailable" }) };
          }
          return { ok: true, status: 200, text: async () => JSON.stringify({ available: true, buckets: [] }) };
        }
        if (uObj.pathname === "/api/workspace/environment") {
          if (deferNextEnv) {
            deferNextEnv = false;
            await new Promise((resolve) => {
              releaseDeferredEnv = resolve;
            });
          }
          if (forceFailEnv) {
            return { ok: false, status: 500, text: async () => JSON.stringify({ error: "env backend down" }) };
          }
          const qSid = uObj.searchParams.get("sessionId");
          const qCwd = uObj.searchParams.get("cwd") || "";
          const info =
            qSid === "s-env-cached"
              ? { proj: "hc-fallen-review", ws: "~/Projects/hc-fallen-review" }
              : qSid === "s-env-ioniq"
                ? { proj: "ioniq5", ws: "~/Projects/hmg-aa-ev" }
                : { proj: "agyremote", ws: "~/Projects/agyremote" };
          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({
                environment: [
                  ["Project", info.proj],
                  ["Workspace", qCwd ? info.ws : "None"],
                ],
                context: { used: 0, size: 1048576, usedPct: 0, freeTokens: 1048576, breakdown: [], topConsumers: [] },
                loaded: [],
              }),
          };
        }
        if (uObj.pathname === "/api/workspace/changes") {
          return { ok: true, status: 200, text: async () => JSON.stringify({ isGitRepo: false, files: [] }) };
        }
        if (uObj.pathname === "/api/workspace/tree") {
          return { ok: true, status: 200, text: async () => JSON.stringify({ path: "", nodes: [] }) };
        }
        if (uObj.pathname.endsWith("/swarm")) {
          return { ok: true, status: 200, text: async () => JSON.stringify({ available: false, members: [], messages: [] }) };
        }
        if (uObj.pathname.endsWith("/history")) {
          const histSid = decodeURIComponent(uObj.pathname.split("/")[3] || "");
          if (histSid === "s-env-cached") {
            return {
              ok: true,
              status: 200,
              text: async () =>
                JSON.stringify({
                  source: "disk",
                  hasDiskHistory: true,
                  acpAttached: false,
                  sessionId: "s-env-cached",
                  cwd: "/home/u/Projects/hc-fallen-review",
                  projectId: "",
                  projectName: "hc-fallen-review",
                  projectKey: "ws:/home/u/Projects/hc-fallen-review",
                  projectCwd: "/home/u/Projects/hc-fallen-review",
                  messages: [],
                }),
            };
          }
          const s = envSessions.get(histSid);
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({ ...s, source: "disk", hasDiskHistory: true, acpAttached: false, messages: [] }),
          };
        }
        return origFetch(url, init);
      };

      ex.state.loadedCache.clear();
      ex.state.sessions = [...envSessions.values()];
      ex.state.quotaState.data = null;
      ex.state.quotaState.syncing = false;
      ex.state.quotaState.loading = false;
      ex.state.activeInspectorTab = "environment";

      // 25a. Switching chats immediately invalidates stale data, shows fallback Project, and issues a single env fetch
      await ex.selectSession("s-env-agy", "/home/u/Projects/agyremote");
      await new Promise((r) => setTimeout(r, 25));
      assert.equal(ex.state.envState.dataKey, "s-env-agy:/home/u/Projects/agyremote:agy");
      assert.match(getEl("inspector-content").textContent, /agyremote/);

      win.__fetchLog.length = 0;
      deferNextEnv = true;
      const pendingSwitch = ex.selectSession("s-env-ioniq", "/home/u/Projects/hmg-aa-ev");
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(ex.state.envState.data, null);
      assert.equal(ex.state.envState.dataKey, null);
      assert.match(getEl("inspector-content").textContent, /ioniq5/);
      assert.equal(getEl("inspector-content").textContent.includes("agyremote"), false);

      releaseDeferredEnv?.();
      await pendingSwitch;
      await new Promise((r) => setTimeout(r, 25));
      assert.equal(ex.state.envState.dataKey, "s-env-ioniq:/home/u/Projects/hmg-aa-ev:agy");
      assert.match(getEl("inspector-content").textContent, /ioniq5/);
      assert.equal(
        win.__fetchLog.filter((r) => r.url.startsWith("/api/workspace/environment")).length,
        1,
      );

      // 25b. Failing /api/quota does NOT block or reject Environment project updates
      forceFailQuota = true;
      ex.state.quotaState.data = null;
      await ex.selectSession("s-env-agy", "/home/u/Projects/agyremote");
      await new Promise((r) => setTimeout(r, 25));
      assert.equal(ex.state.envState.error, null);
      assert.equal(ex.state.envState.dataKey, "s-env-agy:/home/u/Projects/agyremote:agy");
      assert.match(getEl("inspector-content").textContent, /agyremote/);
      forceFailQuota = false;

      // 25c. Failing /api/workspace/environment clears stale data, renders error note, and retries cleanly on tab switch
      forceFailEnv = true;
      await ex.selectSession("s-env-ioniq", "/home/u/Projects/hmg-aa-ev");
      await new Promise((r) => setTimeout(r, 25));
      assert.equal(ex.state.envState.data, null);
      assert.equal(ex.state.envState.dataKey, null);
      assert.equal(ex.state.envState.error, "env backend down");
      assert.match(getEl("inspector-content").textContent, /ioniq5/);
      assert.match(getEl("inspector-content").textContent, /Environment refresh failed: env backend down/);

      ex.switchInspectorTab("changes", { animate: false });
      forceFailEnv = false;
      ex.switchInspectorTab("environment", { animate: false });
      await new Promise((r) => setTimeout(r, 25));
      assert.equal(ex.state.envState.error, null);
      assert.equal(ex.state.envState.dataKey, "s-env-ioniq:/home/u/Projects/hmg-aa-ev:agy");
      assert.equal(getEl("inspector-content").textContent.includes("Environment refresh failed"), false);

      // 25d. reconcileCachedSession updating cwd invalidates envState and refreshes Environment
      ex.state.loadedCache.set("s-env-cached", {
        ...envSessions.get("s-env-cached"),
        messages: [],
        pendingPermissions: [],
        pendingQuestions: [],
        queuedMessages: [],
      });
      await ex.selectSession("s-env-cached", "/home/u/Projects/old");
      await new Promise((r) => setTimeout(r, 30));
      assert.equal(ex.state.activeSession.cwd, "/home/u/Projects/hc-fallen-review");
      assert.equal(ex.state.envState.dataKey, "s-env-cached:/home/u/Projects/hc-fallen-review:agy");
      assert.match(getEl("inspector-content").textContent, /hc-fallen-review/);
    } finally {
      win.fetch = origFetch;
    }

    // 26. Unified single-chat staged handoff, inline switch banner + WS cost update, and sidebar + pre-targeted draft
    win.__fetchLog.length = 0;
    const stitchMsgList = getEl("message-list");
    const handoffBar = getEl("handoff-stage-bar");
    const stitchRoot = {
      sessionId: "s-stitch-root",
      provider: "agy",
      cwd: "/home/u/Projects/agyremote",
      projectId: "proj-agy",
      projectName: "agyremote",
      projectKey: "proj-agy",
      projectCwd: "/home/u/Projects/agyremote",
      title: "Unified Thread",
      acpAttached: true,
      busy: false,
      messages: [
        { id: "turn-0-m-0", role: "user", text: "Start on Gemini" },
        { id: "turn-0-m-1", role: "assistant", blocks: [{ type: "prose", markdown: "Initial Gemini reply" }] },
      ],
      configOptions: [],
      availableCommands: [],
      pendingPermissions: [],
      pendingQuestions: [],
      queuedMessages: [],
    };
    ex.state.sessions = [
      {
        sessionId: "s-stitch-root",
        provider: "agy",
        cwd: "/home/u/Projects/agyremote",
        projectId: "proj-agy",
        projectName: "agyremote",
        projectKey: "proj-agy",
        projectCwd: "/home/u/Projects/agyremote",
        title: "Unified Thread",
        updatedAt: "2026-11-29T10:00:00Z",
        archived: false,
      },
    ];
    ex.state.loadedCache.set("s-stitch-root", stitchRoot);
    await ex.selectSession("s-stitch-root", "/home/u/Projects/agyremote");
    await new Promise((r) => setTimeout(r, 20));

    // Switch #provider-trigger -> OpenCode on active chat with messages -> stages without spawning
    ex.renderProviderDropdown();
    const toOcBtn = provMenuGroup.querySelectorAll("button").find((b) => b.dataset?.value === "opencode");
    assert.ok(toOcBtn);
    await ex.handleMenuSelection(provMenu, toOcBtn);
    await new Promise((r) => setTimeout(r, 25));

    assert.ok(ex.state.pendingBackendSwitch);
    assert.equal(ex.state.pendingBackendSwitch.toProvider, "opencode");
    assert.equal(handoffBar.hidden, false);
    assert.equal(stitchMsgList.querySelectorAll(".provider-switch-banner").length, 1);
    assert.equal(
      win.__fetchLog.some((r) => r.method === "POST" && r.url === "/api/sessions/s-stitch-root/handoff/preview"),
      true,
    );
    assert.equal(
      win.__fetchLog.some((r) => r.method === "POST" && r.url === "/api/sessions"),
      false,
    );

    // Cancelling staged switch cleans up bar & staged banner without spawning any worker
    ex.cancelPendingBackendSwitch();
    assert.equal(ex.state.pendingBackendSwitch, null);
    assert.equal(handoffBar.hidden, true);
    assert.equal(stitchMsgList.querySelectorAll(".provider-switch-banner").length, 0);

    // Re-stage & send prompt -> sends pendingSwitch atomically and appends inline switch banner
    await ex.handleMenuSelection(provMenu, toOcBtn);
    await new Promise((r) => setTimeout(r, 25));
    await ex.sendPromptText("Continue with Grok");
    const promptWithSw = win.__fetchLog.find(
      (r) => r.method === "POST" && r.url === "/api/sessions/s-stitch-root/prompt",
    );
    assert.ok(promptWithSw?.body?.pendingSwitch);
    assert.equal(promptWithSw.body.pendingSwitch.targetProvider, "opencode");
    assert.equal(ex.state.pendingBackendSwitch, null);
    assert.equal(handoffBar.hidden, true);
    assert.equal(stitchRoot.provider, "opencode");
    assert.equal(stitchRoot.messages.some((m) => m.id === "switch-1" && m.role === "provider_switch"), true);
    assert.equal(stitchMsgList.querySelectorAll(".provider-switch-banner").length, 1);

    // WS thread_updated live-updates banner with added +$cost
    fakeWs.emitMessage({
      type: "thread_updated",
      sessionId: "s-stitch-root",
      thread: { threadId: "s-stitch-root", activeProvider: "opencode", segmentCount: 2 },
      banner: {
        id: "switch-1",
        role: "provider_switch",
        fromProvider: "agy",
        toProvider: "opencode",
        fromModelLabel: "Gemini 4 Neon",
        toModelLabel: "Grok 4",
        estTokens: 1400,
        actualCostUsd: 0.014,
        costKind: "pending_live",
        costRecorded: true,
        briefMarkdown: "# Handoff Brief",
      },
    });
    const bannerEls = stitchMsgList.querySelectorAll(".provider-switch-banner");
    assert.equal(bannerEls.length, 1);
    assert.match(bannerEls[0].textContent, /added \+\$0\.01/);

    // Sidebar + button opens a pre-targeted project draft without creating an agy session yet
    win.__fetchLog.length = 0;
    ex.renderChatList();
    const plusBtn = chatList.querySelectorAll(".project-folder-new-btn")[0];
    assert.ok(plusBtn);
    plusBtn.dispatchEvent({ type: "click", stopPropagation() {} });
    assert.equal(ex.state.draftNewChat, true);
    assert.ok(ex.state.draftProject?.cwd);
    assert.equal(getEl("provider-trigger").classList.contains("is-locked"), false);
    assert.equal(
      win.__fetchLog.some((r) => r.method === "POST" && r.url === "/api/sessions"),
      false,
    );

    // 27. Idle OpenCode session with empty configOptions falls back to catalog, preserves options, and recovers from catalog errors
    const ocIdleSess = {
      sessionId: "oc-idle-1",
      provider: "opencode",
      activeModelId: "openrouter/x-ai/grok-4",
      cwd: "/home/u/Projects/agyremote",
      title: "Evicted OpenCode Chat",
      acpAttached: false,
      busy: false,
      messages: [{ id: "m1", role: "user", text: "Hi" }],
      configOptions: [],
      availableCommands: [],
      pendingPermissions: [],
      pendingQuestions: [],
      queuedMessages: [],
    };
    ex.state.draftNewChat = false;
    ex.state.draftProject = null;
    ex.state.pendingBackendSwitch = null;
    ex.state.activeChatId = "oc-idle-1";
    ex.state.activeSession = ocIdleSess;
    ex.state.loadedCache.set("oc-idle-1", ocIdleSess);
    await ex.ensureProviderCatalog("opencode");
    ex.syncComposerControls();
    assert.equal(getEl("model-trigger-label").textContent, "Grok 4");
    const idleModelMenu = getEl("model-menu");
    const idleModelBox = getEl("model-menu-container");
    idleModelBox.dataset.menuKind = "model";
    if (!idleModelMenu.contains(idleModelBox)) idleModelMenu.appendChild(idleModelBox);
    idleModelMenu.querySelector = (sel) =>
      sel === "[data-menu-kind]" ? idleModelBox : idleModelMenu.querySelectorAll(sel)[0] || null;
    assert.equal(idleModelBox.querySelectorAll(".model-picker-search").length, 1);

    // Clicking a model on unattached OpenCode session attaches via /resume before calling /config
    win.__fetchLog.length = 0;
    const modelChoiceBtn = idleModelBox
      .querySelectorAll(".model-select-btn")
      .find((b) => b.dataset?.value === "opencode/seaglass-alpha-free");
    assert.ok(modelChoiceBtn);
    await ex.handleMenuSelection(idleModelMenu, modelChoiceBtn);
    const resumeIdx = win.__fetchLog.findIndex((r) => r.method === "POST" && r.url === "/api/sessions/oc-idle-1/resume");
    const configIdx = win.__fetchLog.findIndex((r) => r.method === "POST" && r.url === "/api/sessions/oc-idle-1/config");
    assert.ok(resumeIdx >= 0 && configIdx > resumeIdx);
    assert.equal(ocIdleSess.activeModelId, "opencode/seaglass-alpha-free");

    // Empty configOptions metadata on same provider does not clobber already-loaded options
    ex.mergeSessionMeta(ocIdleSess, { provider: "opencode", configOptions: [] });
    assert.equal(ocIdleSess.configOptions.length, 1);

    // Failed catalog fetch renders error + Retry button instead of spinning forever, then Retry succeeds
    delete ex.state.providerCatalogs.opencode;
    ocIdleSess.configOptions = [];
    win.__catalogFailNext = true;
    await ex.ensureProviderCatalog("opencode", { force: true });
    assert.equal(idleModelBox.querySelectorAll(".model-picker-search").length, 0);
    const errMsgEl = idleModelBox.querySelectorAll(".model-picker-empty-msg")[0];
    assert.match(errMsgEl?.textContent || "", /Catalog timed out/);
    const retryBtn = idleModelBox.querySelectorAll(".model-picker-retry")[0];
    assert.ok(retryBtn);
    assert.equal(retryBtn.dataset.keepPopover, "1");
    retryBtn.dispatchEvent({ type: "click", stopPropagation() {} });
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(ex.state.providerCatalogErrors.opencode, undefined);
    assert.equal(idleModelBox.querySelectorAll(".model-picker-search").length, 1);

    // 28. Discovered Antigravity skill commands appear in slash menu & highlighting on unattached chats, drafts, and refreshed environments (without leaking into OpenCode)
    assert.ok(ex.state.skillCommands.some((c) => c.name === "/fallen-review"));
    ex.state.draftNewChat = false;
    ex.state.activeChatId = "s-unattached-skill";
    ex.state.activeSession = {
      sessionId: "s-unattached-skill",
      provider: "agy",
      cwd: "/home/u/Projects/hc-fallen-review",
      availableCommands: [],
      messages: [],
    };
    const unattachedCmds = ex.getAvailableSlashCommands();
    assert.ok(unattachedCmds.some((c) => c.name === "/fallen-review"));
    assert.equal(ex.getKnownSlashCommandSet().has("/fallen-review"), true);

    ex.openNewChatDraft();
    ex.state.draftProvider = "agy";
    assert.ok(ex.getAvailableSlashCommands().some((c) => c.name === "/fallen-review"));
    assert.equal(ex.getKnownSlashCommandSet().has("/fallen-review"), true);

    const origEnvSkillFetch = win.fetch;
    try {
      win.fetch = async (url, init = {}) => {
        const uObj = new URL(url, "http://127.0.0.1");
        if (uObj.pathname === "/api/workspace/environment") {
          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({
                environment: [["Project", "hc-fallen-review"], ["Workspace", "~/Projects/hc-fallen-review"]],
                context: { used: 0, size: 1048576, usedPct: 0, freeTokens: 1048576, breakdown: [], topConsumers: [] },
                loaded: [],
                skillCommands: [
                  { name: "/fallen-review", desc: "Updated Fallen audit", scope: "global" },
                  { name: "/fresh-ws-skill", desc: "Workspace skill", scope: "workspace" },
                ],
              }),
          };
        }
        return origEnvSkillFetch(url, init);
      };
      ex.state.draftNewChat = false;
      ex.state.activeChatId = "s-attached-skill";
      ex.state.activeSession = {
        sessionId: "s-attached-skill",
        provider: "agy",
        cwd: "/home/u/Projects/hc-fallen-review",
        availableCommands: [{ name: "/plan", desc: "Live ACP plan" }],
        messages: [],
      };
      await ex.refreshEnvironment({ force: true });
      const mergedCmds = ex.getAvailableSlashCommands();
      assert.ok(mergedCmds.some((c) => c.name === "/plan" && c.desc === "Live ACP plan"));
      assert.ok(mergedCmds.some((c) => c.name === "/fallen-review"));
      assert.ok(mergedCmds.some((c) => c.name === "/fresh-ws-skill"));
      // Global skills refresh state.skillCommands without retaining session-only workspace skills globally
      assert.equal(ex.state.skillCommands.some((c) => c.name === "/fresh-ws-skill"), false);
      assert.ok(ex.state.skillCommands.some((c) => c.name === "/fallen-review" && c.desc === "Updated Fallen audit"));

      // OpenCode sessions do not receive Antigravity skills
      ex.state.activeChatId = "ses_oc_skill_iso";
      ex.state.activeSession = {
        sessionId: "ses_oc_skill_iso",
        provider: "opencode",
        cwd: "/home/u/Projects/agyremote",
        availableCommands: [{ name: "/help", desc: "OpenCode help" }],
        messages: [],
      };
      const ocCmds = ex.getAvailableSlashCommands();
      assert.deepEqual(
        Array.from(ocCmds, (c) => c.name),
        ["/help", "/fork"],
      );
      assert.equal(ex.getKnownSlashCommandSet().has("/fallen-review"), false);
    } finally {
      win.fetch = origEnvSkillFetch;
    }

    // 29. Message Copy prompt / Copy response icon buttons and total execution time footer
    assert.equal(ex.formatResponseDuration(0), "");
    assert.equal(ex.formatResponseDuration(null), "");
    assert.equal(ex.formatResponseDuration(450), "0.5s");
    assert.equal(ex.formatResponseDuration(4230), "4.2s");
    assert.equal(ex.formatResponseDuration(9000), "9s");
    assert.equal(ex.formatResponseDuration(9960), "10s");
    assert.equal(ex.formatResponseDuration(59600), "1m");
    assert.equal(ex.formatResponseDuration(74000), "1m 14s");
    assert.equal(ex.formatResponseDuration(3660000), "1h 1m");

    copiedTexts.length = 0;
    const uCopyEl = ex.buildMessageEl({ id: "u-cp", role: "user", text: "Explain /plan cleanly" });
    assert.equal(uCopyEl.querySelectorAll(".msg-user-bubble").length, 0);
    assert.equal(uCopyEl.childNodes[0]?.classList?.contains("msg-user-body"), true);
    assert.equal(uCopyEl.childNodes[1]?.classList?.contains("msg-actions-user"), true);
    const uCopyBtn = uCopyEl.querySelectorAll(".msg-actions-user")[0]?.querySelectorAll(".msg-copy-btn")[0];
    assert.ok(uCopyBtn);
    assert.equal(uCopyBtn.getAttribute("aria-label"), "Copy prompt");
    uCopyBtn.dispatchEvent({ type: "click" });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(copiedTexts[copiedTexts.length - 1], "Explain /plan cleanly");
    assert.equal(uCopyBtn.getAttribute("data-copied"), "true");
    assert.equal(uCopyBtn.getAttribute("aria-label"), "Prompt copied");
    assert.ok(uCopyBtn.innerHTML.includes("20 6 9 17 4 12"));

    const asstRespMsg = {
      id: "a-cp",
      role: "assistant",
      durationMs: 74000,
      blocks: [
        { type: "thinking", text: "Internal reasoning should not be copied." },
        { type: "reads", items: [{ file: "server.js", status: "completed" }] },
        { type: "prose", markdown: "First paragraph." },
        { type: "commands", items: [{ command: "npm test", exitCode: 0, output: "pass" }] },
        { type: "prose", markdown: "Second paragraph." },
      ],
    };
    const asstRespEl = ex.buildMessageEl(asstRespMsg, { sessionId: "s-cp", isLastAssistant: true, isStreaming: false });
    const asstFooter = asstRespEl.querySelectorAll(".msg-actions-assistant")[0];
    assert.ok(asstFooter);
    assert.equal(asstFooter.childNodes[0]?.classList?.contains("msg-duration"), true);
    assert.equal(asstFooter.childNodes[1]?.classList?.contains("msg-copy-btn"), true);
    assert.match(stylesCss, /\.msg-actions-assistant\s+\.msg-copy-btn\s*\{[^}]*margin-inline-start:\s*auto/);
    const asstCopyBtn = asstFooter.querySelectorAll(".msg-copy-btn")[0];
    assert.ok(asstCopyBtn);
    assert.equal(asstCopyBtn.getAttribute("aria-label"), "Copy response");
    assert.equal(asstFooter.querySelectorAll(".msg-duration")[0]?.textContent, "1m 14s");
    asstCopyBtn.dispatchEvent({ type: "click" });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(copiedTexts[copiedTexts.length - 1], "First paragraph.\n\nSecond paragraph.");
    assert.equal(asstCopyBtn.getAttribute("data-copied"), "true");

    // Plan-only assistant response falls back to plan_mode.body
    const planOnlyEl = ex.buildMessageEl({
      id: "a-plan-cp",
      role: "assistant",
      durationMs: 4230,
      blocks: [{ type: "plan_mode", action: "exit", status: "done", body: "## Final Plan" }],
    });
    const planCopyBtn = planOnlyEl.querySelectorAll(".msg-actions-assistant")[0]?.querySelectorAll(".msg-copy-btn")[0];
    assert.ok(planCopyBtn);
    planCopyBtn.dispatchEvent({ type: "click" });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(copiedTexts[copiedTexts.length - 1], "## Final Plan");

    // Streaming assistant omits footer while live, then reveals it via patchAssistantMessageEl without replacing existing blocks
    const streamMsg = {
      id: "a-stream-cp",
      role: "assistant",
      blocks: [{ type: "prose", markdown: "Streaming answer." }],
    };
    const streamEl = ex.buildMessageEl(streamMsg, { sessionId: "s-cp", isLastAssistant: true, isStreaming: true });
    assert.equal(streamEl.querySelectorAll(".msg-actions-assistant").length, 0);
    const preservedProseNode = streamEl.querySelectorAll(".prose")[0];
    ex.patchAssistantMessageEl(
      streamEl,
      { ...streamMsg, durationMs: 4230 },
      { sessionId: "s-cp", isLastAssistant: true, isStreaming: false },
    );
    assert.equal(streamEl.querySelectorAll(".prose")[0], preservedProseNode);
    const completedFooter = streamEl.querySelectorAll(".msg-actions-assistant")[0];
    assert.ok(completedFooter);
    assert.equal(completedFooter.querySelectorAll(".msg-duration")[0]?.textContent, "4.2s");
    assert.equal(completedFooter.querySelectorAll(".msg-copy-btn").length, 1);

    // mergeDiskPageIntoSession preserves live-measured durationMs across canonical disk reconciliation
    const liveDurSess = {
      sessionId: "s-dur-merge",
      busy: false,
      messages: [
        { id: "msg-1", role: "user", text: "Live prompt" },
        { id: "msg-2", role: "assistant", durationMs: 8400, blocks: [{ type: "prose", markdown: "Done" }] },
      ],
    };
    const mergeDurRes = ex.mergeDiskPageIntoSession(liveDurSess, {
      messages: [
        { id: "turn-0-m-0", role: "user", text: "Live prompt" },
        { id: "turn-0-m-1", role: "assistant", blocks: [{ type: "prose", markdown: "Done" }] },
      ],
    });
    assert.equal(mergeDurRes.changed, true);
    assert.equal(liveDurSess.messages.length, 2);
    assert.equal(liveDurSess.messages[1].id, "turn-0-m-1");
    assert.equal(liveDurSess.messages[1].durationMs, 8400);

    // 30. Safe Markdown image rendering, URL/extension filtering, and Files pane image preview
    ex.state.activeChatId = "s-img-test";
    ex.state.activeSession = {
      sessionId: "s-img-test",
      provider: "agy",
      cwd: "/repo",
      messages: [],
    };
    const imgMd = [
      '![Chart](https://cdn.example.com/chart.png "Quarterly")',
      "",
      "![Rel](./img/ui.png)",
      "",
      "![Art](artifacts/diagram.png)",
      "",
      "![Abs](file:///repo/a.png)",
      "",
      "![Data](data:image/png;base64,iVBORw0KGgo=)",
      "",
      "[![Badge](badge.png)](https://ci.example.com)",
      "",
      '<img src="docs/logo.png" alt="Logo" width="240" onerror="alert(1)">',
    ].join("\n");
    const imgFrag = ex.renderMarkdownToFragment(imgMd, {
      baseFilePath: "docs/guide.md",
      baseFileSource: "workspace",
    });
    const imgs = imgFrag.querySelectorAll("img");
    assert.equal(imgs.length, 7);

    // Remote HTTPS image with referrerPolicy and link wrapper
    assert.equal(imgs[0].src, "https://cdn.example.com/chart.png");
    assert.equal(imgs[0].alt, "Chart");
    assert.equal(imgs[0].title, "Quarterly");
    assert.equal(imgs[0].referrerPolicy, "no-referrer");
    assert.equal(imgs[0].loading, "lazy");
    assert.equal(imgs[0].parentNode?.classList?.contains("md-image-link"), true);

    // Workspace-relative resolved against docs/guide.md
    assert.ok(imgs[1].src.startsWith("/api/workspace/raw?"));
    assert.ok(imgs[1].src.includes("path=docs%2Fimg%2Fui.png"));
    assert.ok(imgs[1].src.includes("source=workspace"));

    // Artifacts path
    assert.ok(imgs[2].src.includes("path=artifacts%2Fdiagram.png"));
    assert.ok(imgs[2].src.includes("source=artifacts"));

    // file:// URI routed to raw endpoint
    assert.ok(imgs[3].src.includes("path=file%3A%2F%2F%2Frepo%2Fa.png"));

    // Safe raster data URL rendered without outer anchor link
    assert.equal(imgs[4].src, "data:image/png;base64,iVBORw0KGgo=");
    assert.equal(imgs[4].parentNode?.classList?.contains("md-image-wrap"), true);

    // Clickable badge [![Badge](badge.png)](url) has no nested <a>
    const badgeLink = imgs[5].parentNode?.parentNode;
    assert.equal(badgeLink?.tagName, "A");
    assert.equal(badgeLink?.href, "https://ci.example.com");
    assert.equal(imgs[5].parentNode?.tagName, "SPAN");

    // HTML <img> sanitizes width/alt and ignores onerror
    assert.ok(imgs[6].src.includes("path=docs%2Fdocs%2Flogo.png"));
    assert.equal(imgs[6].alt, "Logo");
    assert.equal(imgs[6].style.maxWidth, "240px");
    assert.equal(imgs[6].getAttribute("onerror"), null);

    // Artifact .md relative image resolves under artifacts/
    const artMdFrag = ex.renderMarkdownToFragment("![Plot](plot.webp)", {
      baseFilePath: "artifacts/notes/spec.md",
      baseFileSource: "artifacts",
    });
    const artImgs = artMdFrag.querySelectorAll("img");
    assert.equal(artImgs.length, 1);
    assert.ok(artImgs[0].src.includes("path=artifacts%2Fnotes%2Fplot.webp"));
    assert.ok(artImgs[0].src.includes("source=artifacts"));

    // Broken image error event shows fallback cleanly
    imgs[0].dispatchEvent({ type: "error" });
    assert.equal(imgs[0].parentNode?.parentNode?.classList?.contains("is-broken"), true);
    assert.equal(imgs[0].parentNode?.parentNode?.querySelectorAll(".md-image-fallback").length, 1);

    // Unsafe schemes, SVG data URLs, non-image local files, and traversal past root produce 0 <img> nodes
    const unsafeMd = [
      "![x](javascript:alert(1))",
      "![x](data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=)",
      "![x](data:text/html;base64,PGh0bWw+)",
      "![x](/etc/passwd)",
      "![x](server.js)",
      "![x](../../secret.png)",
      '<img src="javascript:alert(1)">',
    ].join("\n");
    const unsafeFrag = ex.renderMarkdownToFragment(unsafeMd, {
      baseFilePath: "docs/guide.md",
      baseFileSource: "workspace",
    });
    assert.equal(unsafeFrag.querySelectorAll("img").length, 0);
    assert.equal(ex.renderMarkdownToFragment("![x](../outside.png)").querySelectorAll("img").length, 0);

    // Files pane renders kind="image" preview and passes baseFilePath for .md previews
    const prevInspTab = ex.state.activeInspectorTab;
    ex.state.activeInspectorTab = "files";
    ex.state.treeCache.set("/repo", {
      sessionId: "s-img-test",
      nodes: [
        { type: "file", name: "shot.png", path: "assets/shot.png", source: "workspace", kind: "image" },
        { type: "file", name: "README.md", path: "docs/README.md", source: "workspace", kind: "markdown" },
      ],
      dirNodes: new Map(),
    });
    ex.state.fileContentCache.set("s-img-test:/repo:assets/shot.png", {
      path: "assets/shot.png",
      source: "workspace",
      kind: "image",
      mimeType: "image/png",
      size: 1234,
      binary: true,
      content: "",
    });
    ex.state.activeFilePath = "assets/shot.png";
    ex.state.fileViewMode = "preview";
    ex.renderFilesPane();
    const inspContent = getEl("inspector-content");
    const prevImg = inspContent.querySelectorAll(".file-preview-img")[0];
    assert.ok(prevImg);
    assert.ok(prevImg.src.includes("path=assets%2Fshot.png"));
    assert.match(inspContent.querySelectorAll(".file-image-meta")[0]?.textContent || "", /image\/png · 1234 bytes/);

    ex.state.fileContentCache.set("s-img-test:/repo:docs/README.md", {
      path: "docs/README.md",
      source: "workspace",
      kind: "markdown",
      binary: false,
      content: "![Shot](images/pic.png)",
    });
    ex.state.activeFilePath = "docs/README.md";
    ex.renderFilesPane();
    const mdPrevImgs = inspContent.querySelectorAll(".artifact-doc")[0]?.querySelectorAll("img") || [];
    assert.equal(mdPrevImgs.length, 1);
    assert.ok(mdPrevImgs[0].src.includes("path=docs%2Fimages%2Fpic.png"));
    ex.state.activeInspectorTab = prevInspTab;

    // 32. /fork slash command, sidebar Fork menu, .fork-banner hydration, and disk merge boundary
    assert.equal(ex.getKnownSlashCommandSet().has("/fork"), true);
    for (const prov of ["agy", "opencode"]) {
      ex.state.draftNewChat = false;
      ex.state.activeSession = {
        sessionId: `s-fork-slash-${prov}`,
        provider: prov,
        cwd: "/repo",
        availableCommands: prov === "opencode" ? [{ name: "/help", desc: "Help" }] : [],
        messages: [{ id: "m1", role: "user", text: "Start" }],
      };
      const cmds = ex.getAvailableSlashCommands();
      assert.ok(cmds.some((c) => c.name === "/fork"));
    }

    const origForkFetch = win.fetch;
    let forkCounter = 0;
    try {
      win.fetch = async (url, init = {}) => {
        const uObj = new URL(url, "http://127.0.0.1");
        if (init.method === "POST" && uObj.pathname.endsWith("/fork")) {
          const parsedBody = JSON.parse(init.body || "{}");
          win.__fetchLog.push({ method: init.method || "GET", url, body: parsedBody });
          const newId = `s-forked-${++forkCounter}`;
          return {
            ok: true,
            status: 201,
            text: async () =>
              JSON.stringify({
                sessionId: newId,
                provider: parsedBody.provider || "agy",
                cwd: "/repo",
                title: "Origin (fork)",
                acpAttached: true,
                forkMode: parsedBody.provider === "opencode" ? "native" : "context_seeded",
                forkedFrom: { sessionId: "s-origin", title: "Origin", provider: parsedBody.provider || "agy" },
                messages: [
                  { id: "fork:m1", role: "user", text: "Seeded prompt" },
                  {
                    id: "fork:banner",
                    role: "fork_banner",
                    parentTitle: "Origin",
                    forkMode: parsedBody.provider === "opencode" ? "native" : "context_seeded",
                    estTokens: 320,
                    briefMarkdown: "# Conversation Fork Context\n\nDetails",
                  },
                ],
                configOptions: [],
                availableCommands: [],
                pendingPermissions: [],
                pendingQuestions: [],
                queuedMessages: [],
              }),
          };
        }
        return origForkFetch(url, init);
      };

      const originSess = {
        sessionId: "s-origin",
        provider: "agy",
        cwd: "/repo",
        title: "Origin",
        busy: false,
        messages: [{ id: "m1", role: "user", text: "Seeded prompt" }],
        configOptions: [],
        availableCommands: [],
        pendingPermissions: [],
        pendingQuestions: [],
        queuedMessages: [],
      };
      ex.state.sessions = [originSess];
      ex.state.draftNewChat = false;
      ex.state.activeChatId = "s-origin";
      ex.state.activeSession = originSess;
      win.__fetchLog.length = 0;

      // Typing `/fork explore option B` forks and sends follow-up prompt in the new fork (without sending `/fork` to prompt)
      await ex.sendPromptText("/fork explore option B");
      const forkCall = win.__fetchLog.find((r) => r.method === "POST" && r.url === "/api/sessions/s-origin/fork");
      assert.ok(forkCall);
      assert.equal(
        win.__fetchLog.some((r) => r.method === "POST" && r.url === "/api/sessions/s-origin/prompt"),
        false,
      );
      const followUpCall = win.__fetchLog.find((r) => r.method === "POST" && r.url === "/api/sessions/s-forked-1/prompt");
      assert.equal(followUpCall?.body?.text, "explore option B");
      assert.equal(ex.state.activeChatId, "s-forked-1");

      // buildMessageEl renders .fork-banner and lazily hydrates brief markdown on toggle
      const forkBannerMsg = ex.state.activeSession.messages.find((m) => m.role === "fork_banner");
      assert.ok(forkBannerMsg);
      const forkBannerEl = ex.buildMessageEl(forkBannerMsg, { sessionId: "s-forked-1" });
      assert.equal(forkBannerEl.classList.contains("fork-banner"), true);
      assert.match(forkBannerEl.textContent, /Forked from Origin/);
      forkBannerEl.open = true;
      forkBannerEl.dispatchEvent({ type: "toggle" });
      assert.match(forkBannerEl.querySelectorAll(".provider-switch-brief")[0]?.textContent || "", /Conversation Fork Context/);

      // mergeDiskPageIntoSession preserves fork:* + fork_banner prefix while replacing trailing msg-* live turns with turn-*
      const seededSess = {
        sessionId: "s-fork-merge",
        provider: "agy",
        busy: false,
        messages: [
          { id: "fork:m1", role: "user", text: "Seeded prompt" },
          { id: "fork:banner", role: "fork_banner", parentTitle: "Origin", forkMode: "context_seeded", estTokens: 320 },
          { id: "msg-1", role: "user", text: "explore option B" },
          { id: "msg-2", role: "assistant", blocks: [{ type: "prose", markdown: "Exploring..." }], durationMs: 900 },
        ],
      };
      ex.mergeDiskPageIntoSession(seededSess, {
        source: "disk",
        messages: [
          { id: "turn-0-m-0", role: "user", text: "explore option B" },
          { id: "turn-0-m-1", role: "assistant", blocks: [{ type: "prose", markdown: "Explored B." }] },
        ],
      });
      assert.deepEqual(
        Array.from(seededSess.messages, (m) => m.id),
        ["fork:m1", "fork:banner", "turn-0-m-0", "turn-0-m-1"],
      );
      assert.equal(seededSess.messages[3].durationMs, 900);
    } finally {
      win.fetch = origForkFetch;
    }

    // 33. Pipe tables preserve pipes inside inline code, escaped pipes, and normalize row column counts
    const tableMd = [
      "| Proto Path | Name (Ours) | What We Actually Pass | Live vs. Static | Confidence |",
      "|---|---|---|---|---|",
      "| **`3.7[]`** | `drivetrain_loss` | **`loss = 200 + 25·v + 0.055·|P|`** W | Static | **Strong** |",
      "| a \\| b | ``c | d`` | short |",
      "| `1` | `2` | `3` | `4` | `5` | `excess-6` |",
    ].join("\n");
    const tableFrag = ex.renderMarkdownToFragment(tableMd);
    const tbl = tableFrag.querySelectorAll(".md-table")[0];
    assert.ok(tbl);
    assert.equal(tbl.querySelectorAll("th").length, 5);
    const bodyRows = tbl.querySelectorAll("tbody")[0]?.querySelectorAll("tr") || [];
    assert.equal(bodyRows.length, 3);
    for (const tr of bodyRows) {
      assert.equal(tr.querySelectorAll("td").length, 5);
    }
    const r0Cells = bodyRows[0].querySelectorAll("td");
    assert.match(r0Cells[2].textContent, /loss = 200 \+ 25·v \+ 0\.055·\|P\| W/);
    assert.equal(r0Cells[3].textContent, "Static");
    assert.equal(r0Cells[4].textContent, "Strong");

    const r1Cells = bodyRows[1].querySelectorAll("td");
    assert.equal(r1Cells[0].textContent, "a | b");
    assert.equal(r1Cells[1].textContent, "c | d");
    assert.equal(r1Cells[2].textContent, "short");
    assert.equal(r1Cells[3].textContent, "");
    assert.equal(r1Cells[4].textContent, "");

    assert.deepEqual(Array.from(ex.parseTableCells("| `open | next |")), ["`open", "next"]);
    assert.deepEqual(Array.from(ex.parseTableCells("| a | tail \\|")), ["a", "tail |"]);

    // 34. New Chat picker merges uncovered workspaces, filters /tmp & missing dirs, and isolates ad-hoc ws:* extra paths
    ex.state.workspaceFilter = "all";
    ex.state.projects = [
      {
        id: "proj-agy",
        key: "proj-agy",
        name: "agyremote",
        cwd: "/home/u/Projects/agyremote",
        cwdExists: true,
        isTemp: false,
        workspacePaths: ["/home/u/Projects/agyremote"],
        count: 4,
      },
      {
        id: "proj-ioniq5",
        key: "proj-ioniq5",
        name: "ioniq5",
        cwd: "/home/u/Projects/hmg-phone-profiles",
        cwdExists: true,
        isTemp: false,
        workspacePaths: ["/home/u/Projects/hmg-phone-profiles", "/home/u/Projects/hmg-aa-ev"],
        count: 10,
      },
      {
        id: "",
        key: "ws:/home/u/general",
        name: "general",
        cwd: "/home/u/general",
        cwdExists: true,
        isTemp: false,
        workspacePaths: ["/home/u/general", "/home/u/Projects/agyremote", "/home/u"],
        count: 2,
      },
      {
        id: "",
        key: "ws:/tmp/agy-elicit-probe-e52EGv",
        name: "agy-elicit-probe-e52EGv",
        cwd: "/tmp/agy-elicit-probe-e52EGv",
        cwdExists: false,
        isTemp: true,
        workspacePaths: ["/tmp/agy-elicit-probe-e52EGv", "/home/u/Projects/agyremote"],
        count: 1,
      },
      {
        id: "",
        key: "ws:/tmp/legacy-no-flags",
        name: "legacy-no-flags",
        cwd: "/tmp/legacy-no-flags",
        workspacePaths: ["/tmp/legacy-no-flags"],
        count: 1,
      },
      {
        id: "proj-ci",
        key: "proj-ci",
        name: "gclc-ci-auto",
        cwd: "",
        cwdExists: false,
        isTemp: false,
        workspacePaths: [],
        count: 1,
      },
    ];
    ex.state.workspaces = [
      { path: "/home/u", label: "~" },
      { path: "/home/u/Projects/agyremote", label: "~/Projects/agyremote" },
      { path: "/home/u/Projects/DXoIP", label: "~/Projects/DXoIP" },
      { path: "/home/u/Projects/hmg-aa-ev", label: "~/Projects/hmg-aa-ev" },
      { path: "/home/u/Projects/hmg-ep-ar", label: "~/Projects/hmg-ep-ar" },
      { path: "/tmp/stray-ws", label: "/tmp/stray-ws" },
    ];
    ex.renderWorkspaceFilterMenu();
    const wsDatalistVals = getEl("workspace-datalist")
      .querySelectorAll("option")
      .map((o) => o.value);
    assert.equal(wsDatalistVals.includes("/tmp/stray-ws"), false);
    assert.ok(wsDatalistVals.includes("~/Projects/DXoIP"));

    ex.openNewChatDraft();
    const mergedCards = getEl("message-list").querySelectorAll(".draft-project-card");
    const mergedNames = mergedCards.map((c) => c.querySelectorAll(".draft-project-name")[0].textContent);
    const mergedPaths = mergedCards.map((c) => c.querySelectorAll(".draft-project-path")[0].textContent);
    assert.deepEqual(mergedNames, ["agyremote", "ioniq5", "general", "Home (~)", "DXoIP", "hmg-ep-ar"]);
    assert.equal(mergedNames.includes("agy-elicit-probe-e52EGv"), false);
    assert.equal(mergedNames.includes("legacy-no-flags"), false);
    assert.equal(mergedNames.includes("stray-ws"), false);
    assert.equal(mergedNames.includes("hmg-aa-ev"), false);
    assert.equal(mergedPaths[2], "~/general"); // ad-hoc ws:* must NOT display "+2 more" leaked dirs

    // Clicking ad-hoc ws:/home/u/general must NOT attach leaked secondary directories
    win.__fetchLog.length = 0;
    mergedCards[2].dispatchEvent({ type: "click", stopPropagation() {} });
    await new Promise((r) => setTimeout(r, 25));
    const genCreateReq = win.__fetchLog.find((r) => r.method === "POST" && r.url === "/api/sessions");
    assert.ok(genCreateReq);
    assert.deepEqual(genCreateReq.body, {
      cwd: "/home/u/general",
      additionalDirectories: [],
    });

    // 25. New-chat optimistic send + smooth scroll, multi-message flushTailPatch, auto sidebar busy/title sync,
    // long human message autocollapse, and inline assistant TTFT/token footer metrics
    assert.equal(stylesCss.includes("mask-image"), false);

    // 25a. Sidebar pulsing dot & title update automatically via WS even for non-cached sessions
    ex.state.sessions = [
      { sessionId: "s-uncached", cwd: "/home/u/Projects/agyremote", title: "New conversation", updatedAt: "2026-12-01T10:00:00Z", archived: false, busy: false },
      { sessionId: "s-multi", cwd: "/home/u/Projects/agyremote", title: "Multi frame chat", updatedAt: "2026-12-01T09:00:00Z", archived: false, busy: false },
    ];
    ex.state.loadedCache.delete("s-uncached");
    ex.state.workspaceFilter = "all";
    ex.state.providerFilter = "all";
    ex.state.searchQuery = "";
    ex.renderChatList();
    assert.equal(getEl("chat-list").querySelectorAll(".chat-busy-dot").length, 0);

    // Non-user_message WS update flipping busy:true must render .chat-busy-dot WITHOUT manual renderChatList()
    fakeWs.emitMessage({ sessionId: "s-uncached", type: "session_update", updateKind: "thinking", busy: true, busyStartedAt: Date.now() });
    assert.equal(getEl("chat-list").querySelectorAll(".chat-busy-dot").length, 1);

    // session_info update must immediately update sidebar title and generic "Conversation" must never clobber it
    fakeWs.emitMessage({ sessionId: "s-uncached", type: "session_update", updateKind: "session_info", title: "Auto-Named Chat", busy: true });
    assert.equal(ex.state.sessions[0].title, "Auto-Named Chat");
    assert.ok(getEl("chat-list").textContent.includes("Auto-Named Chat"));
    fakeWs.emitMessage({ sessionId: "s-uncached", type: "session_update", updateKind: "session_info", title: "Conversation", busy: false });
    assert.equal(ex.state.sessions[0].title, "Auto-Named Chat");
    assert.equal(getEl("chat-list").querySelectorAll(".chat-busy-dot").length, 0);

    // 25b. Multi-message flushTailPatch: user_message + assistant prose arriving in the SAME frame both mount,
    // and user send triggers smooth scroll even when scrolled up (dist >= 90px)
    const multiSess = {
      sessionId: "s-multi",
      cwd: "/home/u/Projects/agyremote",
      title: "Multi frame chat",
      busy: false,
      acpAttached: true,
      messages: [{ id: "turn-0-m-0", role: "user", text: "Old prompt" }],
      pendingPermissions: [],
      pendingQuestions: [],
      queuedMessages: [],
    };
    ex.state.loadedCache.set("s-multi", multiSess);
    ex.state.activeChatId = "s-multi";
    ex.state.activeSession = multiSess;
    ex.renderMessages({ preserveScroll: false });
    const msgScrollEl = getEl("message-scroll");
    msgScrollEl.scrollHeight = 1600;
    msgScrollEl.clientHeight = 500;
    msgScrollEl.scrollTop = 200; // scrolled far up (dist = 900 >= 90)
    msgScrollEl._scrollToCalls = [];

    fakeWs.emitMessage({
      sessionId: "s-multi",
      type: "session_update",
      updateKind: "user_message",
      tailMessage: { id: "msg-2", role: "user", text: "Fresh follow-up" },
      messageCount: 2,
      busy: true,
      busyStartedAt: Date.now(),
    });
    fakeWs.emitMessage({
      sessionId: "s-multi",
      type: "session_update",
      updateKind: "prose",
      tailMessage: { id: "msg-3", role: "assistant", blocks: [{ type: "prose", markdown: "Instant reply" }] },
      messageCount: 3,
      busy: true,
    });
    await new Promise((r) => setTimeout(r, 40));
    const mountedIds = getEl("message-list").childNodes.map((n) => n?.dataset?.msgId).filter(Boolean);
    assert.deepEqual(mountedIds, ["turn-0-m-0", "msg-2", "msg-3"]);
    assert.ok(msgScrollEl._scrollToCalls.some((c) => c?.behavior === "smooth"));

    // 25c. Optimistic send deduplicates cleanly with server userMessage without duplicating bubbles
    ex.upsertUserMessageOnSession(multiSess, { id: "msg-opt-test", role: "user", text: "Hello optimistic" });
    multiSess.messages.push({ id: "optimistic-1", _optimistic: true, role: "user", text: "Dedup me" });
    ex.upsertUserMessageOnSession(multiSess, { id: "msg-99", role: "user", text: "Dedup me" });
    assert.equal(multiSess.messages.filter((m) => m.text === "Dedup me").length, 1);
    assert.equal(multiSess.messages.find((m) => m.text === "Dedup me")?.id, "msg-99");

    // 25d. Long human message (logdump) autocollapses, toggles expand/collapse, and Copy still copies full text
    const longLog = Array.from({ length: 24 }, (_, i) => `[INFO] line ${i + 1}: build output entry`).join("\n");
    assert.equal(ex.getUserCollapseInfo(longLog).collapsible, true);
    assert.equal(ex.getUserCollapseInfo("Short question").collapsible, false);
    const fencedLog = "```log\n" + longLog + "\n```";
    assert.ok(ex.buildUserPreviewMarkdown(fencedLog).trimEnd().endsWith("```"));

    const longUserEl = ex.buildMessageEl(
      { id: "u-log-1", role: "user", text: longLog },
      { sessionId: "s-multi" },
    );
    assert.ok(longUserEl.classList.contains("is-collapsible"));
    assert.ok(longUserEl.classList.contains("is-collapsed"));
    const collapseBtn = longUserEl.querySelectorAll(".msg-user-collapse-btn")[0];
    assert.ok(collapseBtn);
    assert.equal(collapseBtn.textContent, "▾ Show all · 24 lines");
    assert.equal(longUserEl.querySelectorAll(".msg-user-prose")[0].textContent.includes("line 24"), false);

    // Copy while collapsed copies full text
    const logCopyBtn = longUserEl.querySelectorAll(".msg-copy-btn")[0];
    logCopyBtn.dispatchEvent({ type: "click" });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(copiedTexts[copiedTexts.length - 1], longLog);

    // Clicking Show all expands full log; clicking Show less collapses again
    collapseBtn.dispatchEvent({ type: "click" });
    assert.equal(longUserEl.classList.contains("is-collapsed"), false);
    assert.equal(collapseBtn.textContent, "▴ Show less");
    assert.ok(longUserEl.querySelectorAll(".msg-user-prose")[0].textContent.includes("line 24"));
    collapseBtn.dispatchEvent({ type: "click" });
    assert.equal(longUserEl.classList.contains("is-collapsed"), true);

    // 25e. Inline assistant footer renders duration + TTFT + tokens + tok/s inline and toggles breakdown on click
    const metricsAsstEl = ex.buildMessageEl(
      {
        id: "a-metrics-1",
        role: "assistant",
        durationMs: 4200,
        ttftMs: 850,
        turnMetrics: {
          ttftMs: 850,
          inputTokens: 4000,
          cacheReadTokens: 16000,
          outputTokens: 280,
          totalTokens: 20280,
          contextTokens: 20280,
          steps: 1,
          cacheHitPct: 80,
          outputTokPerSec: 84,
          estCostUsd: 0.0186,
        },
        blocks: [{ type: "prose", markdown: "Measured answer." }],
      },
      { sessionId: "s-multi", isLastAssistant: true, isStreaming: false },
    );
    const mFooter = metricsAsstEl.querySelectorAll(".msg-actions-assistant")[0];
    const mBtn = mFooter.querySelectorAll(".msg-metrics-inline")[0];
    assert.ok(mBtn);
    assert.ok(mBtn.textContent.includes("4.2s"));
    assert.ok(mBtn.textContent.includes("TTFT 850ms"));
    assert.ok(mBtn.textContent.includes("20.3K tok"));
    assert.ok(mBtn.textContent.includes("280 out"));
    assert.ok(mBtn.textContent.includes("84 tok/s"));
    assert.equal(mFooter.querySelectorAll(".msg-metrics-detail").length, 0);
    mBtn.dispatchEvent({ type: "click" });
    const detailRow = mFooter.querySelectorAll(".msg-metrics-detail")[0];
    assert.ok(detailRow);
    assert.ok(detailRow.textContent.includes("Cache 16K (80%)"));
    assert.ok(detailRow.textContent.includes("~$0.019"));

    // 25f. External files open cleanly with a tiny "External" badge in Files pane and read rows (no escape error)
    ex.state.activeChatId = "s-ext-1";
    ex.state.activeSession = { sessionId: "s-ext-1", cwd: "/home/u/Projects/agyremote", provider: "agy", messages: [] };
    assert.equal(ex.isExternalFilePath("server.js"), false);
    assert.equal(ex.isExternalFilePath("/home/u/Projects/agyremote/server.js"), false);
    assert.equal(ex.isExternalFilePath("artifacts/plan.md"), false);
    assert.equal(ex.isExternalFilePath("/home/u/.gemini/antigravity-cli/brain/s-ext-1/walkthrough.md"), false);
    assert.equal(ex.isExternalFilePath("/home/u/.config/agyremote/threads.json"), true);
    assert.equal(ex.isExternalFilePath("~/.gemini/config/GEMINI.md"), true);
    assert.equal(ex.isExternalFilePath("../other-repo/index.js"), true);

    const extReadsEl = ex.buildMessageEl(
      {
        id: "a-ext-reads",
        role: "assistant",
        blocks: [
          {
            type: "reads",
            items: [
              { file: "server.js", path: "/home/u/Projects/agyremote/server.js", status: "completed" },
              { file: "GEMINI.md", path: "/home/u/.gemini/config/GEMINI.md", status: "completed" },
            ],
          },
        ],
      },
      { sessionId: "s-ext-1" },
    );
    for (const det of extReadsEl.querySelectorAll("details")) det._hydrate?.();
    const readExtBadges = extReadsEl.querySelectorAll(".file-external-badge");
    assert.equal(readExtBadges.length, 1);
    assert.equal(readExtBadges[0].textContent, "External");

    // Files pane renders External badge in subbar + narrow summary for external files, even in folderless chats
    ex.state.activeInspectorTab = "files";
    ex.state.treeCache.set("/home/u/Projects/agyremote", { sessionId: "s-ext-1", nodes: [], dirNodes: new Map() });
    ex.state.activeFilePath = "~/.gemini/config/GEMINI.md";
    ex.state.fileContentCache.set("s-ext-1:/home/u/Projects/agyremote:~/.gemini/config/GEMINI.md", {
      path: "~/.gemini/config/GEMINI.md",
      source: "external",
      external: true,
      kind: "markdown",
      size: 20,
      binary: false,
      content: "# Global Rules\n",
    });
    ex.renderFilesPane();
    const extPaneBadges = getEl("inspector-content").querySelectorAll(".file-external-badge");
    assert.equal(extPaneBadges.length, 2);
    assert.equal(extPaneBadges[0].textContent, "External");

    // Normal workspace file has zero External badges
    ex.state.activeFilePath = "server.js";
    ex.state.fileContentCache.set("s-ext-1:/home/u/Projects/agyremote:server.js", {
      path: "server.js",
      source: "workspace",
      external: false,
      kind: "code",
      size: 12,
      binary: false,
      content: "const x = 1;\n",
    });
    ex.renderFilesPane();
    assert.equal(getEl("inspector-content").querySelectorAll(".file-external-badge").length, 0);

    // Folderless chat (cwd: "") still displays opened external file instead of empty workspace placeholder
    ex.state.activeChatId = "s-ext-nocwd";
    ex.state.activeSession = { sessionId: "s-ext-nocwd", cwd: "", provider: "agy", projectKey: "__unassigned__", messages: [] };
    ex.state.treeCache.set("", { sessionId: "s-ext-nocwd", nodes: [], dirNodes: new Map() });
    ex.state.activeFilePath = "~/.gemini/config/GEMINI.md";
    ex.state.fileContentCache.set("s-ext-nocwd::~/.gemini/config/GEMINI.md", {
      path: "~/.gemini/config/GEMINI.md",
      source: "external",
      external: true,
      kind: "markdown",
      size: 20,
      binary: false,
      content: "# Global Rules\n",
    });
    ex.renderFilesPane();
    assert.equal(getEl("inspector-content").querySelectorAll(".file-external-badge").length, 2);

    // 26. Multi-device Settings -> Devices panel, Add Device dialog, X-AgyRemote-MultiNode header, and node_status isolation
    assert.ok(win.__fetchLog.some((f) => f.headers?.["X-AgyRemote-MultiNode"] === "1"));

    ex.state.localNodeLabel = "Linux";
    ex.state.nodes = [
      {
        id: "mac",
        label: "Mac",
        online: true,
        platform: "darwin",
        arch: "arm64",
        lastSeenAt: new Date().toISOString(),
        lastUsageSyncAt: new Date().toISOString(),
        transcriptCount: 12,
      },
    ];
    ex.renderDevicesPanel();
    assert.equal(getEl("set-local-node-label").value, "Linux");
    const devCards = getEl("devices-list").querySelectorAll(".device-card");
    assert.equal(devCards.length, 1);
    const dots = devCards[0].querySelectorAll(".device-status-dot");
    assert.equal(dots.length, 1);
    assert.equal(dots[0].classList.contains("is-online"), true);

    // node_status WS event updates state.nodes without touching state.acpStatus
    ex.state.acpStatus = { connected: true, version: "1.0", lastError: null };
    fakeWs.emitMessage({
      type: "node_status",
      nodeId: "mac",
      label: "MacBook Pro",
      online: false,
      platform: "darwin",
    });
    assert.equal(ex.state.acpStatus.connected, true);
    assert.equal(ex.state.nodes[0].online, false);
    assert.equal(ex.state.nodes[0].label, "MacBook Pro");

    // Pair dialog renders safe one-step --spoke --hub commands, shell toggle, button flip, CF Access toggle, and live auto-close
    const dlgEl = getEl("pair-device-dialog");
    dlgEl.showModal();
    ex.renderPairDialogResult({
      code: "agy_pair_1234",
      nodeId: "win",
      label: "Win",
      expiresAt: new Date(Date.now() + 600000).toISOString(),
    });
    assert.equal(getEl("pair-device-result").hidden, false);
    assert.equal(getEl("btn-generate-pair-code").textContent, "Regenerate");
    assert.equal(getEl("btn-cancel-pair-device").textContent, "Done");
    assert.match(getEl("pair-device-status-text").textContent, /Waiting for Win to connect/);
    const plainCmd = getEl("pair-device-cmd").textContent;
    assert.ok(plainCmd.includes('AGYREMOTE_PAIR_CODE="agy_pair_1234" node server.js --spoke --hub'));
    assert.equal(plainCmd.includes("AGYREMOTE_CF_ACCESS_CLIENT_ID"), false);
    getEl("pair-device-cf-access").checked = true;
    getEl("pair-device-cf-access").dispatchEvent({ type: "change" });
    assert.ok(getEl("pair-device-cmd").textContent.includes("AGYREMOTE_CF_ACCESS_CLIENT_ID"));

    getEl("pair-shell-powershell").dispatchEvent({ type: "click" });
    const psCmd = getEl("pair-device-cmd").textContent;
    assert.ok(psCmd.includes('$env:AGYREMOTE_PAIR_CODE="agy_pair_1234"; try { node server.js --spoke --hub'));
    assert.ok(psCmd.includes("finally { Remove-Item Env:AGYREMOTE_PAIR_CODE -ErrorAction SilentlyContinue }"));
    assert.ok(psCmd.includes("$env:AGYREMOTE_CF_ACCESS_CLIENT_ID="));
    assert.equal(getEl("pair-shell-powershell").getAttribute("aria-pressed"), "true");
    assert.equal(getEl("pair-shell-posix").getAttribute("aria-pressed"), "false");

    // node_status paired -> online transitions live waiting text and auto-closes modal
    fakeWs.emitMessage({ type: "node_status", nodeId: "win", label: "Win", paired: true, online: false });
    assert.match(getEl("pair-device-status-text").textContent, /Paired Win/);
    assert.equal(dlgEl.open, true);
    fakeWs.emitMessage({ type: "node_status", nodeId: "win", label: "Win", online: true });
    assert.match(getEl("pair-device-status-text").textContent, /Win connected/);
    assert.equal(dlgEl.open, false);

    // Sidebar footer #nodes-status-list & Devices diagnostic row render spoke ACP status + brainRoot hint
    ex.state.acpStatus = { connected: true, version: "1.5.22", lastError: null };
    ex.renderAcpStatus();
    fakeWs.emitMessage({
      type: "node_status",
      nodeId: "pc",
      label: "PC",
      online: true,
      platform: "win32",
      arch: "x64",
      lastSeenAt: new Date(Date.now() - 600_000).toISOString(),
      lastUsageSyncAt: new Date().toISOString(),
      transcriptCount: 0,
      providers: { agy: { enabled: true, connected: true, version: "1.5.22", name: "Antigravity ACP" } },
      usageScan: {
        geminiRoot: "C:\\Users\\ryanj\\.gemini\\antigravity-cli",
        brainRoot: "C:\\Users\\ryanj\\.gemini\\antigravity-cli\\brain",
        brainExists: true,
        brainEntries: 0,
        transcriptCount: 0,
        metaCount: 0,
        readError: null,
      },
    });
    assert.equal(getEl("acp-status-text").textContent, "agy acp 1.5.22 · live");
    const sideNodesEl = getEl("nodes-status-list");
    assert.equal(sideNodesEl.hidden, false);
    const sideBtns = sideNodesEl.querySelectorAll(".sidebar-node-btn");
    assert.ok(sideBtns.some((b) => b.textContent.includes("PC · agy 1.5.22 · 0 chats")));

    ex.renderDevicesPanel();
    const pcCard = getEl("devices-list")
      .querySelectorAll(".device-card")
      .find((c) => c.querySelectorAll(".device-card-meta")[0]?.textContent.includes("win32/x64"));
    assert.ok(pcCard);
    const pcMeta = pcCard.querySelectorAll(".device-card-meta")[0].textContent;
    assert.ok(pcMeta.includes("agy 1.5.22"));
    assert.equal(pcMeta.includes("Seen "), false);
    const pcDiag = pcCard.querySelectorAll(".device-card-diag")[0].textContent;
    assert.ok(pcDiag.includes("C:\\Users\\ryanj\\.gemini\\antigravity-cli\\brain"));

    // 27. Multi-device Milestone 2 UI: device filters, inline spoke tags, New Chat / Create Folder device selectors, offline lock & acp_status isolation
    ex.state.localNodeLabel = "Linux";
    ex.state.nodeDefaults = {
      local: { label: "Linux", online: true, platform: "linux", defaultParentDir: "~/Projects", pathSep: "/" },
      pc: { label: "PC", online: true, platform: "win32", defaultParentDir: "C:\\Users\\ryanj\\Projects", pathSep: "\\" },
      mac: { label: "Mac", online: false, platform: "darwin", defaultParentDir: "~/Projects", pathSep: "/" },
    };
    ex.state.nodes = [
      {
        id: "pc",
        label: "PC",
        online: true,
        platform: "win32",
        arch: "x64",
        machineConfig: { agyBin: "agy", defaultCwd: "C:\\Users\\ryanj\\Projects", sandbox: true },
        capabilities: { lockMachineConfig: false },
      },
      {
        id: "mac",
        label: "Mac",
        online: false,
        platform: "darwin",
        arch: "arm64",
        machineConfig: { agyBin: "agy" },
        capabilities: { lockMachineConfig: true },
      },
    ];
    ex.state.workspaces = [];
    ex.state.projects = [
      { id: "loc-app", key: "loc-app", name: "app", cwd: "/home/u/Projects/app", workspacePaths: ["/home/u/Projects/app"], count: 1 },
      { id: "pc-app", key: "node:pc:pc-app", nodeId: "pc", nodeLabel: "PC", nodeOnline: true, name: "app", cwd: "C:\\Users\\ryanj\\Projects\\app", workspacePaths: ["C:\\Users\\ryanj\\Projects\\app"], count: 2 },
      { id: "mac-app", key: "node:mac:mac-app", nodeId: "mac", nodeLabel: "Mac", nodeOnline: false, name: "mac-app", cwd: "/Users/ryan/Projects/mac-app", workspacePaths: ["/Users/ryan/Projects/mac-app"], count: 1 },
    ];
    ex.state.sessions = [
      { sessionId: "loc-1", provider: "agy", cwd: "/home/u/Projects/app", projectId: "loc-app", projectKey: "loc-app", projectName: "app", title: "Local Chat", updatedAt: "2026-12-01T12:00:00Z", busy: true },
      { sessionId: "pc-1", provider: "agy", nodeId: "pc", nodeLabel: "PC", nodeOnline: true, offline: false, cwd: "C:\\Users\\ryanj\\Projects\\app", projectId: "pc-app", projectKey: "node:pc:pc-app", projectName: "app", title: "PC Chat", updatedAt: "2026-12-01T11:00:00Z", busy: true },
      { sessionId: "mac-1", provider: "agy", nodeId: "mac", nodeLabel: "Mac", nodeOnline: false, offline: true, cwd: "/Users/ryan/Projects/mac-app", projectId: "mac-app", projectKey: "node:mac:mac-app", projectName: "mac-app", title: "Mac Cached", updatedAt: "2026-12-01T10:00:00Z" },
    ];
    ex.state.deviceFilter = "all";
    ex.state.draftDeviceFilter = "all";
    ex.renderChatList();

    const devFilterEl = getEl("sidebar-device-filter");
    assert.equal(devFilterEl.hidden, false);
    assert.ok(devFilterEl.querySelectorAll(".device-filter-btn").some((b) => b.dataset.deviceFilter === "pc"));
    const nodeTags = getEl("chat-list").querySelectorAll(".project-node-tag");
    assert.equal(nodeTags.length, 2);
    assert.ok(nodeTags.some((t) => t.textContent.includes("· PC")));
    assert.ok(nodeTags.some((t) => t.textContent.includes("· Mac")));

    // Filter sidebar by PC only
    const pcFilterBtn = devFilterEl.querySelectorAll(".device-filter-btn").find((b) => b.dataset.deviceFilter === "pc");
    pcFilterBtn.dispatchEvent({ type: "click" });
    assert.equal(ex.state.deviceFilter, "pc");
    assert.equal(getEl("chat-list").querySelectorAll(".chat-item").length, 1);
    assert.ok(getEl("chat-list").querySelectorAll(".chat-item-title")[0].textContent.includes("PC Chat"));
    getEl("sidebar-device-filter").querySelectorAll(".device-filter-btn").find((b) => b.dataset.deviceFilter === "all").dispatchEvent({ type: "click" });

    // New Chat stage renders .draft-device-filter, deduplicates by (nodeId, path), adapts .draft-custom-device placeholder
    ex.openNewChatDraft();
    const draftFilterEl = getEl("message-list").querySelectorAll(".draft-device-filter")[0];
    assert.ok(draftFilterEl);
    const m2DraftCards = getEl("message-list").querySelectorAll(".draft-project-card");
    assert.equal(m2DraftCards.length, 3);
    const offlineMacCard = m2DraftCards.find((c) => c.classList.contains("is-offline-node"));
    assert.ok(offlineMacCard);
    assert.equal(offlineMacCard.disabled, true);

    const customDevSel = getEl("message-list").querySelectorAll(".draft-custom-device")[0];
    assert.ok(customDevSel);
    const customInp = getEl("message-list").querySelectorAll(".ui-input")[0];
    customDevSel.value = "pc";
    customDevSel.dispatchEvent({ type: "change" });
    assert.ok(customInp.placeholder.includes("C:\\"));

    // Create folder dialog switches parent default dir & preview path separator cleanly when switching to PC
    ex.openCreateFolderDialog();
    assert.equal(getEl("create-folder-device-field").hidden, false);
    const cfDev = getEl("create-folder-device");
    cfDev.value = "pc";
    cfDev.dispatchEvent({ type: "change" });
    assert.equal(getEl("create-folder-parent").value, "C:\\Users\\ryanj\\Projects");
    assert.equal(getEl("create-folder-preview").textContent, "Path: C:\\Users\\ryanj\\Projects\\<folder-name>");

    // Active remote session preserves busy on local acp_status disconnect, and locks cleanly when spoke goes offline
    ex.state.draftNewChat = false;
    const remoteCached = {
      sessionId: "pc-1",
      provider: "agy",
      nodeId: "pc",
      nodeLabel: "PC",
      nodeOnline: true,
      offline: false,
      cwd: "C:\\Users\\ryanj\\Projects\\app",
      projectKey: "node:pc:pc-app",
      projectName: "app",
      busy: true,
      acpAttached: true,
      messages: [],
      pendingPermissions: [],
      pendingQuestions: [],
      queuedMessages: [],
    };
    const localCached = {
      sessionId: "loc-1",
      provider: "agy",
      cwd: "/home/u/Projects/app",
      busy: true,
      acpAttached: true,
      messages: [],
      pendingPermissions: [],
      pendingQuestions: [],
      queuedMessages: [],
    };
    ex.state.loadedCache.set("pc-1", remoteCached);
    ex.state.loadedCache.set("loc-1", localCached);
    ex.state.activeChatId = "pc-1";
    ex.state.activeSession = remoteCached;
    ex.syncSendButtonState();
    assert.equal(getEl("offline-spoke-banner").hidden, true);
    assert.ok(ex.buildWorkspaceRawUrl("shot.png").includes("nodeId=pc"));

    fakeWs.emitMessage({ type: "acp_status", status: { connected: false, lastError: "local down" }, providers: {} });
    assert.equal(localCached.busy, false);
    assert.equal(remoteCached.busy, true);

    fakeWs.emitMessage({ type: "node_status", nodeId: "pc", label: "PC", online: false, platform: "win32" });
    assert.equal(remoteCached.busy, false);
    assert.equal(getEl("offline-spoke-banner").hidden, false);
    assert.match(getEl("offline-spoke-banner").textContent, /PC is offline/);
    assert.equal(getEl("btn-send").disabled, true);
    assert.equal(getEl("prompt-input").contentEditable, "false");

    // Machine config UI in Devices panel shows lock state for lockMachineConfig spoke
    ex.renderDevicesPanel();
    const mcBlocks = getEl("devices-list").querySelectorAll(".device-machine-config");
    assert.equal(mcBlocks.length, 2);
    const macLock = mcBlocks.find((m) => m.querySelectorAll(".device-mc-lock")[0]?.textContent.includes("--lock-machine-config"));
    assert.ok(macLock);

    // Outdated Milestone 1 spoke (< v0.3.22, hasInventory: false) surfaces actionable hint in sidebar & Devices
    ex.state.nodes.push({
      id: "mac-old",
      label: "MacOld",
      online: true,
      platform: "darwin",
      arch: "arm64",
      appVersion: "0.3.21",
      hasInventory: false,
      sessionCount: 0,
      transcriptCount: 85,
      providers: { agy: { enabled: true, connected: true, version: "1.5.23" } },
      capabilities: {},
      machineConfig: {},
    });
    ex.state.deviceFilter = "mac-old";
    ex.renderChatList();
    assert.match(getEl("chat-list").querySelectorAll(".chat-empty")[0]?.textContent || "", /v0\.3\.21.*pull latest & restart spoke/);
    ex.renderDevicesPanel();
    assert.ok(
      getEl("devices-list")
        .querySelectorAll(".device-card-diag")
        .some((d) => d.textContent.includes("Running v0.3.21 (usage only)")),
    );
    ex.state.deviceFilter = "all";

    // Remote prompt appends ?nodeId=pc and automatically re-attaches & retries once on 404 "Session is not loaded"
    ex.state.nodes.find((n) => n.id === "pc").online = true;
    remoteCached.busy = false;
    remoteCached.nodeOnline = true;
    remoteCached.offline = false;
    ex.state.activeChatId = "pc-1";
    ex.state.activeSession = remoteCached;
    win.__fetchLog.length = 0;
    win.__promptNotLoadedOnce = true;
    await ex.sendPromptText("retry after not loaded");
    assert.ok(win.__fetchLog.some((f) => f.url === "/api/sessions/pc-1/resume?nodeId=pc" && f.method === "POST"));
    const promptCalls = win.__fetchLog.filter((f) => f.url === "/api/sessions/pc-1/prompt?nodeId=pc" && f.method === "POST");
    assert.equal(promptCalls.length, 2);

    // Compact 1-per-row New Chat list layout invariants
    const draftCss = fs.readFileSync(path.join(ROOT_DIR, "public/styles.css"), "utf8");
    assert.ok(draftCss.includes(".draft-project-grid {\n  display: flex;\n  flex-direction: column;"));
    assert.ok(draftCss.includes(".draft-project-card {\n  width: 100%;"));
    assert.ok(draftCss.includes(".composer-pill-btn.is-unavailable,"));
    assert.ok(draftCss.includes('[focusgroup~="menu"] button:disabled {'));

    // Per-host OpenCode availability gating: grays out backend pill & blocks switching on hosts lacking opencode acp
    const pcNodeEntry = ex.state.nodes.find((n) => n.id === "pc");
    assert.ok(pcNodeEntry);
    pcNodeEntry.online = true;
    pcNodeEntry.providers = { agy: { enabled: true, connected: true, version: "1.5.24" }, opencode: { enabled: false, connected: false } };
    pcNodeEntry.machineConfig = { ...(pcNodeEntry.machineConfig || {}), opencodeEnabled: false, opencodeDetected: false };
    remoteCached.busy = false;
    remoteCached.provider = "agy";
    remoteCached.nodeOnline = true;
    remoteCached.offline = false;
    ex.state.draftNewChat = false;
    ex.state.activeChatId = "pc-1";
    ex.state.activeSession = remoteCached;
    ex.syncComposerControls();
    assert.equal(ex.getProviderTargetNodeId(), "pc");
    assert.equal(ex.getOpenCodeAvailabilityForNode("pc").available, false);
    assert.equal(getEl("provider-dropdown-wrap").hidden, false);
    assert.equal(provTrigger.disabled, true);
    assert.equal(provTrigger.classList.contains("is-unavailable"), true);
    assert.match(provTrigger.title, /opencode acp not installed on PC/i);
    const pcOcMenuBtn = provMenuGroup.querySelectorAll("button").find((b) => b.dataset?.value === "opencode");
    assert.equal(pcOcMenuBtn?.disabled, true);
    delete ex.state.providerCatalogErrors.opencode;
    await ex.handleMenuSelection(provMenu, pcOcMenuBtn);
    assert.equal(ex.state.pendingBackendSwitch, null);
    assert.equal(ex.state.providerCatalogErrors.opencode, undefined);

    // Returning to Hub with OpenCode enabled re-enables #provider-trigger
    ex.state.settings.opencodeEnabled = true;
    ex.state.settings.opencodeDetected = true;
    ex.state.activeChatId = "s-mix-agy";
    ex.state.activeSession = agyMixed;
    ex.state.loadedCache.set("s-mix-agy", agyMixed);
    ex.syncComposerControls();
    assert.equal(provTrigger.disabled, false);
    assert.equal(provTrigger.classList.contains("is-unavailable"), false);

    // New Chat draft disables projects on hosts without opencode when OpenCode is selected, and resets draftProvider when filtering to PC
    ex.state.projects = [
      { id: "proj-local-oc", key: "proj-local-oc", name: "localproj", cwd: "/home/u/Projects/localproj", nodeId: "local", nodeOnline: true, chatCount: 1 },
      { id: "proj-pc-nooc", key: "node:pc:proj-pc", name: "winproj", cwd: "C:\\Users\\ryan\\proj", nodeId: "pc", nodeLabel: "PC", nodeOnline: true, chatCount: 1 },
    ];
    ex.state.draftDeviceFilter = "all";
    ex.state.draftProvider = "opencode";
    ex.openNewChatDraft();
    ex.renderMessages({ preserveScroll: false });
    const ocGateDraftCards = getEl("message-list").querySelectorAll(".draft-project-card");
    const pcDraftCard = ocGateDraftCards.find((c) => c.textContent.includes("winproj"));
    const localDraftCard = ocGateDraftCards.find((c) => c.textContent.includes("localproj"));
    assert.equal(localDraftCard?.disabled, false);
    assert.equal(pcDraftCard?.disabled, true);
    assert.match(pcDraftCard?.textContent || "", /No OpenCode/);
    const ocDraftDeviceBtns = getEl("message-list").querySelectorAll(".draft-device-filter")[0]?.querySelectorAll("button") || [];
    const ocDraftPcBtn = ocDraftDeviceBtns.find((b) => b.textContent.includes("PC"));
    assert.ok(ocDraftPcBtn);
    ocDraftPcBtn.dispatchEvent({ type: "click" });
    assert.equal(ex.state.draftDeviceFilter, "pc");
    assert.equal(ex.state.draftProvider, "agy");

    // Empty-chat backend switch preserves original empty session if createAndOpenNewChat fails (POST /api/sessions 500)
    const emptySwitchSess = {
      sessionId: "empty-agy-1",
      provider: "agy",
      cwd: "/home/u/Projects/agyremote",
      messages: [],
      busy: false,
      acpAttached: true,
      pendingPermissions: [],
      pendingQuestions: [],
      queuedMessages: [],
    };
    ex.state.draftNewChat = false;
    ex.state.draftProject = null;
    ex.state.sessions.unshift({
      sessionId: "empty-agy-1",
      provider: "agy",
      cwd: "/home/u/Projects/agyremote",
      title: "New conversation",
      updatedAt: "2026-12-03T10:00:00Z",
    });
    ex.state.loadedCache.set("empty-agy-1", emptySwitchSess);
    ex.state.activeChatId = "empty-agy-1";
    ex.state.activeSession = emptySwitchSess;
    const origSwitchFetch = win.fetch;
    win.__fetchLog.length = 0;
    try {
      win.fetch = async (url, init = {}) => {
        const uObj = new URL(url, "http://127.0.0.1");
        if (uObj.pathname === "/api/sessions" && (init.method || "GET") === "POST") {
          return { ok: false, status: 500, text: async () => JSON.stringify({ error: "opencode failed to start" }) };
        }
        return origSwitchFetch(url, init);
      };
      const ocMenuItem = provMenuGroup.querySelectorAll("button").find((b) => b.dataset?.value === "opencode");
      await ex.handleMenuSelection(provMenu, ocMenuItem);
      assert.equal(ex.state.activeChatId, "empty-agy-1");
      assert.equal(ex.state.sessions.some((s) => s.sessionId === "empty-agy-1"), true);
      assert.equal(win.__fetchLog.some((r) => r.url.includes("/empty-agy-1/close")), false);
    } finally {
      win.fetch = origSwitchFetch;
    }

    // Stitched thread prompt switch sets busy=true + userMessage immediately, and messagesReconciled with segmentPrefix preserves prior segments
    assert.equal(stitchRoot.busy, true);
    assert.equal(stitchRoot.messages.some((m) => m.id === "seg1:msg-1"), true);
    ex.state.activeChatId = "s-stitch-root";
    ex.state.activeSession = stitchRoot;
    stitchRoot.messages.push(
      { id: "switch-2", role: "provider_switch", fromProvider: "opencode", toProvider: "agy" },
      { id: "seg2:msg-5", role: "user", text: "Back to Agy" },
    );
    fakeWs.emitMessage({
      type: "session_update",
      sessionId: "s-stitch-root",
      segmentPrefix: "seg2:",
      messagesReconciled: true,
      reconciledMessages: [
        { id: "seg2:turn-1-m-0", role: "user", text: "Back to Agy", segmentIndex: 2 },
        { id: "seg2:turn-1-m-1", role: "assistant", blocks: [{ type: "prose", markdown: "Done." }], segmentIndex: 2 },
      ],
    });
    assert.equal(stitchRoot.messages.some((m) => m.id === "switch-1"), true);
    assert.equal(stitchRoot.messages.some((m) => m.id === "seg1:msg-1"), true);
    assert.equal(stitchRoot.messages.some((m) => m.id === "switch-2"), true);
    assert.equal(stitchRoot.messages.some((m) => m.id === "seg2:turn-1-m-1"), true);
    assert.equal(stitchRoot.messages.some((m) => m.id === "seg2:msg-5"), false);

    // Turbo mode option appears in Mode dropdown even when live agy session only advertises 3 ACP modes, and in #set-default-mode HTML
    const idxHtml = fs.readFileSync(path.join(ROOT_DIR, "public/index.html"), "utf8");
    assert.ok(idxHtml.includes('<option value="turbo">Turbo (auto-approve all)</option>'));
    const liveModeSess = {
      sessionId: "s-mode-live",
      provider: "agy",
      cwd: "/home/u/Projects/agyremote",
      messages: [],
      configOptions: [
        {
          id: "mode",
          name: "Mode",
          options: [
            { value: "default", name: "Default" },
            { value: "accept-edits", name: "Accept edits" },
            { value: "plan", name: "Plan" },
          ],
          currentValue: "default",
        },
      ],
      modelState: { kind: "single", model: "gemini-4-neon", effort: "high", userMode: "default" },
      pendingPermissions: [],
      pendingQuestions: [],
      queuedMessages: [],
    };
    ex.state.activeChatId = "s-mode-live";
    ex.state.activeSession = liveModeSess;
    ex.state.loadedCache.set("s-mode-live", liveModeSess);
    ex.syncComposerControls();
    const turboModeBtn = getEl("mode-menu-container").querySelectorAll("button").find((b) => b.dataset?.value === "turbo");
    assert.ok(turboModeBtn);

    // Remote permission_request mounts scoped card, sends ?nodeId=pc on click, and clears on permission_resolved
    remoteCached.pendingPermissions = [];
    ex.state.activeChatId = "pc-1";
    ex.state.activeSession = remoteCached;
    ex.state.loadedCache.set("pc-1", remoteCached);
    ex.renderMessages({ preserveScroll: false });
    win.__fetchLog.length = 0;
    fakeWs.emitMessage({
      type: "permission_request",
      sessionId: "pc-1",
      request: {
        requestId: "node:pc:perm-1",
        sessionId: "pc-1",
        title: "Write file",
        options: [{ optionId: "allow_once", name: "Allow once", kind: "allow_once" }],
      },
    });
    await new Promise((r) => setTimeout(r, 85));
    const permCards = getEl("message-list").querySelectorAll(".permission-card");
    assert.equal(permCards.length, 1);
    assert.equal(permCards[0].dataset.requestId, "node:pc:perm-1");
    const allowBtn = permCards[0].querySelectorAll(".perm-btn")[0];
    assert.ok(allowBtn);
    allowBtn.dispatchEvent({ type: "click" });
    await new Promise((r) => setTimeout(r, 25));
    assert.ok(
      win.__fetchLog.some(
        (r) => r.method === "POST" && r.url === "/api/permissions/node%3Apc%3Aperm-1?nodeId=pc",
      ),
    );
    fakeWs.emitMessage({
      type: "permission_request",
      sessionId: "pc-1",
      request: {
        requestId: "node:pc:perm-2",
        sessionId: "pc-1",
        title: "Run shell",
        options: [{ optionId: "allow_once", name: "Allow once", kind: "allow_once" }],
      },
    });
    fakeWs.emitMessage({ type: "permission_resolved", sessionId: "pc-1", requestId: "node:pc:perm-2" });
    assert.equal(remoteCached.pendingPermissions.length, 0);

    // permission_auto_approved clears matching pending permissions silently without popping a toast
    const toastRegion = getEl("toast-region");
    const prevToastCount = toastRegion.childNodes.length;
    fakeWs.emitMessage({
      type: "permission_request",
      sessionId: "pc-1",
      request: {
        requestId: "node:pc:perm-auto-1",
        sessionId: "pc-1",
        toolCallId: "tc-auto-1",
        title: "Run shell",
        options: [{ optionId: "allow_once", name: "Allow once", kind: "allow_once" }],
      },
    });
    assert.equal(remoteCached.pendingPermissions.length, 1);
    fakeWs.emitMessage({
      type: "permission_auto_approved",
      sessionId: "pc-1",
      toolCallId: "tc-auto-1",
      rule: "mode(turbo)",
    });
    assert.equal(remoteCached.pendingPermissions.length, 0);
    assert.equal(
      toastRegion.childNodes.slice(prevToastCount).some((n) => /Auto-approved/i.test(n.textContent || "")),
      false,
    );

    // Settings Permissions & Sandbox controls for native CLI settings sync + --dangerously-skip-permissions bind cleanly
    assert.ok(idxHtml.includes('id="set-cli-tool-permission"'));
    assert.ok(idxHtml.includes('id="set-skip-permissions"'));
    const defOptMock = { value: "default", textContent: "Default (per settings)" };
    getEl("set-default-mode").options = [defOptMock];
    ex.state.acpStatus = { ...(ex.state.acpStatus || {}), dangerouslySkipPermissions: false };
    ex.state.settings.cliToolPermission = "always-proceed";
    ex.state.settings.dangerouslySkipPermissions = false;
    ex.state.settings.cliSettings = {
      exists: true,
      toolPermission: "always-proceed",
      allowNonWorkspaceAccess: true,
    };
    ex.syncSettingsUIFromState();
    assert.equal(getEl("set-cli-tool-permission").value, "always-proceed");
    assert.equal(getEl("set-skip-permissions").checked, false);
    assert.ok(getEl("cli-tool-permission-desc").textContent.includes("always-proceed, non-workspace allowed"));
    assert.equal(defOptMock.textContent, "Default (Always proceed (+ non-workspace))");

    // Composer Mode dropdown rewrites raw descriptions cleanly and shows live Default resolution for Hub & Spokes
    const getModeDescMap = () => {
      const out = {};
      for (const b of getEl("mode-menu-container").querySelectorAll("button")) {
        out[b.dataset?.value] = b.querySelectorAll(".menu-item-desc")[0]?.textContent || "";
      }
      return out;
    };
    ex.state.activeChatId = "s-mode-live";
    ex.state.activeSession = liveModeSess;
    ex.state.loadedCache.set("s-mode-live", liveModeSess);
    ex.state.settings.cliSettings = { exists: true, toolPermission: "always-proceed", allowNonWorkspaceAccess: false };
    ex.syncComposerControls();
    let modeDescs = getModeDescMap();
    assert.equal(modeDescs.default, "Follows CLI settings · Always proceed");
    assert.equal(modeDescs["accept-edits"], "Auto-approve workspace file edits");
    assert.equal(modeDescs.plan, "Outline a plan before making edits");
    assert.equal(modeDescs.turbo, "Auto-approve tools in this chat (asks on plans)");
    assert.equal(getEl("mode-trigger").title, "Follows CLI settings · Always proceed");

    ex.state.settings.cliSettings = { exists: true, toolPermission: "always-proceed", allowNonWorkspaceAccess: true };
    ex.syncComposerControls();
    assert.equal(getModeDescMap().default, "Follows CLI settings · Always proceed (+ non-workspace)");

    ex.state.acpStatus = { ...(ex.state.acpStatus || {}), dangerouslySkipPermissions: true };
    ex.syncComposerControls();
    assert.equal(getModeDescMap().default, "Follows CLI settings · Skip all permissions");

    ex.state.acpStatus = { ...(ex.state.acpStatus || {}), dangerouslySkipPermissions: false };
    ex.state.nodes = [
      ...(ex.state.nodes || []).filter((n) => n.id !== "pc"),
      {
        id: "pc",
        label: "PC",
        online: true,
        capabilities: {},
        machineConfig: { cliToolPermission: "request-review", allowNonWorkspaceAccess: false, dangerouslySkipPermissions: false },
      },
    ];
    ex.state.activeChatId = "pc-1";
    ex.state.activeSession = remoteCached;
    ex.state.loadedCache.set("pc-1", remoteCached);
    ex.syncComposerControls();
    assert.equal(getModeDescMap().default, "Follows CLI settings · Request review");

    // Milestone 3: Browser tab removed, Remote Terminal URL + cacheKey isolation, contractPath, offline & --no-terminal empty states
    assert.equal(idxHtml.includes('data-inspector-tab="browser"'), false);
    assert.equal(fs.readFileSync(path.join(ROOT_DIR, "public", "styles.css"), "utf8").includes(".browser-pane"), false);
    assert.equal(ex.termCacheKey("local", "/home/u/proj"), "/home/u/proj");
    assert.equal(ex.termCacheKey("pc", "C:\\Users\\ryan\\app"), "pc:C:\\Users\\ryan\\app");
    assert.equal(ex.contractPath("C:\\Users\\ryan\\Projects\\app", "pc"), "~\\Projects\\app");
    assert.equal(ex.contractPath("/Users/alice/Projects/app", "mac"), "~/Projects/app");

    // Unassigned remote chat does NOT leak Hub Linux defaultCwd into terminal CWD
    ex.state.settings.defaultCwd = "/home/linux/hub-only";
    ex.state.nodes = [
      ...(ex.state.nodes || []).filter((n) => n.id !== "pc"),
      {
        id: "pc",
        label: "PC",
        online: true,
        capabilities: {},
        machineConfig: { defaultCwd: "C:\\Users\\ryan" },
      },
    ];
    ex.state.activeChatId = "pc-unassigned";
    ex.state.activeSession = { sessionId: "pc-unassigned", nodeId: "pc", cwd: "", messages: [] };
    assert.equal(ex.getActiveTerminalCwd(), "C:\\Users\\ryan");
    ex.state.activeInspectorTab = "terminal";
    ex.renderTerminalPane();
    const remoteTerm = ex.state.terminalsByCwd.get("pc:C:\\Users\\ryan");
    assert.ok(remoteTerm && remoteTerm.ws);
    assert.ok(remoteTerm.ws.url.includes("nodeId=pc"));
    assert.ok(remoteTerm.ws.url.includes("nodes=1"));
    remoteTerm.ws.emitMessage({ type: "ready", cwd: "C:\\Users\\ryan\\Projects", backend: "conpty-py", cols: 80, rows: 24 });
    assert.ok((remoteTerm.subbarLabelEl?.textContent || "").includes("PC ·"));

    // --no-terminal capability renders clean flat empty state
    ex.state.nodes = ex.state.nodes.map((n) =>
      n.id === "pc" ? { ...n, capabilities: { noTerminal: true } } : n,
    );
    ex.renderTerminalPane();
    assert.ok(inspectorContent.textContent.includes("--no-terminal"));

    // Offline spoke renders offline empty state and online node_status reconnects
    fakeWs.emitMessage({
      type: "node_status",
      nodeId: "pc",
      label: "PC",
      online: false,
      capabilities: {},
      machineConfig: { defaultCwd: "C:\\Users\\ryan" },
    });
    assert.ok(inspectorContent.textContent.includes("PC is offline"));

    // Revoking node purges its cached terminals
    assert.ok(ex.state.terminalsByCwd.has("pc:C:\\Users\\ryan"));
    fakeWs.emitMessage({ type: "node_status", nodeId: "pc", revoked: true });
    assert.equal(ex.state.terminalsByCwd.has("pc:C:\\Users\\ryan"), false);

    // 4403 / 4429 close-code loop guards: local --no-terminal renders disabled state & stops retrying
    ex.state.activeChatId = "local-1";
    ex.state.activeSession = { sessionId: "local-1", cwd: "/tmp/loc", messages: [] };
    ex.state.activeInspectorTab = "terminal";
    ex.renderTerminalPane();
    const locTerm = ex.state.terminalsByCwd.get("/tmp/loc");
    assert.ok(locTerm && locTerm.ws);
    const firstWs = locTerm.ws;
    firstWs.readyState = 3;
    firstWs.emitMessage({ type: "error", code: 4403, error: "Terminal is disabled on this node (--no-terminal)" });
    firstWs.emitClose(4403, "Terminal is disabled on this node (--no-terminal)");
    assert.ok(inspectorContent.textContent.includes("--no-terminal"));
    ex.renderTerminalPane();
    assert.equal(ex.state.terminalsByCwd.get("/tmp/loc").ws, null);

    // 4429 prevents tight reconnect retries on re-render
    ex.state.activeChatId = "local-2";
    ex.state.activeSession = { sessionId: "local-2", cwd: "/tmp/loc2", messages: [] };
    ex.renderTerminalPane();
    const locTerm2 = ex.state.terminalsByCwd.get("/tmp/loc2");
    locTerm2.ws.emitClose(4429, "Terminal cap reached");
    ex.renderTerminalPane();
    assert.equal(ex.state.terminalsByCwd.get("/tmp/loc2").ws, null);

    // Milestone 4:
    // 1. Background approval indicator dot (uncached sidebar row + collapsed folder) on permission_request & clear
    ex.state.sessions = [
      {
        sessionId: "bg-appr-1",
        cwd: "/tmp/bgproj",
        projectKey: "bgproj",
        projectName: "bgproj",
        title: "Background approval",
        busy: true,
        updatedAt: "2026-12-03T12:00:00Z",
      },
    ];
    ex.state.loadedCache.delete("bg-appr-1");
    ex.renderChatList();
    assert.equal(getEl("chat-list").querySelectorAll(".chat-approval-dot").length, 0);

    fakeWs.emitMessage({
      type: "permission_request",
      sessionId: "bg-appr-1",
      request: { requestId: "req-bg-1", toolCallId: "tc-bg-1", title: "Edit file" },
    });
    assert.equal(ex.getSessionPendingApprovalCount(ex.state.sessions[0]).total, 1);
    assert.equal(getEl("chat-list").querySelectorAll(".chat-approval-dot").length, 1);

    // Collapsing project folder bubbles amber dot to folder toggle
    ex.state.collapsedProjects.add("bgproj");
    ex.renderChatList();
    const collapsedToggle = getEl("chat-list").querySelectorAll(".project-folder-toggle")[0];
    assert.ok(collapsedToggle);
    assert.equal(Array.from(collapsedToggle.querySelectorAll(".chat-approval-dot")).length, 1);
    ex.state.collapsedProjects.delete("bgproj");

    fakeWs.emitMessage({
      type: "permission_resolved",
      sessionId: "bg-appr-1",
      requestId: "req-bg-1",
    });
    assert.equal(ex.getSessionPendingApprovalCount(ex.state.sessions[0]).total, 0);
    assert.equal(getEl("chat-list").querySelectorAll(".chat-approval-dot").length, 0);

    // 2. Remote intra-device /fork retains nodeId, nodeLabel, nodeOnline, offline in state.sessions & loadedCache
    ex.state.nodes = [
      {
        id: "pc",
        label: "Windows PC",
        online: true,
        platform: "win32",
        arch: "x64",
        appVersion: "0.3.34",
        gitSha: "deadbeef123",
        providers: {
          agy: { enabled: true, connected: true, version: "1.5.25" },
          opencode: { enabled: true, connected: true, version: "0.9.1" },
        },
        capabilities: { autoUpdate: true },
        updateStatus: {
          status: "updated_pending_restart",
          currentSha: "deadbeef123",
          checkedAt: "2026-12-03T12:00:00Z",
        },
        machineConfig: { defaultCwd: "C:\\Users\\ryan", opencodeEnabled: true },
      },
    ];
    ex.state.nodeDefaults = {
      pc: { label: "Windows PC", online: true, platform: "win32", pathSep: "\\", defaultParentDir: "C:\\Users\\ryan\\Projects" },
    };
    const pcOrigin = {
      sessionId: "pc-orig-1",
      nodeId: "pc",
      nodeLabel: "Windows PC",
      nodeOnline: true,
      offline: false,
      provider: "agy",
      cwd: "C:\\Users\\ryan\\proj",
      projectKey: "pc:C:\\Users\\ryan\\proj",
      projectName: "proj",
      messages: [],
    };
    ex.state.loadedCache.set("pc-orig-1", pcOrigin);
    ex.state.activeChatId = "pc-orig-1";
    ex.state.activeSession = pcOrigin;
    await ex.forkConversation(pcOrigin);
    const forkedItem = ex.state.sessions.find((s) => s.sessionId === "pc-orig-1-fork");
    assert.ok(forkedItem);
    assert.equal(forkedItem.nodeId, "pc");
    assert.equal(forkedItem.nodeLabel, "Windows PC");
    assert.equal(forkedItem.nodeOnline, true);
    assert.equal(forkedItem.offline, false);
    assert.equal(ex.state.loadedCache.get("pc-orig-1-fork")?.nodeId, "pc");

    // 3. Windows spoke file picker joins attachments with \ and folder dialog uses Windows placeholder
    ex.state.attachments = [];
    ex.state.treeCache.set(ex.treeCacheKey("pc", "C:\\Users\\ryan\\proj"), {
      sessionId: "pc-orig-1-fork",
      nodes: [{ type: "file", path: "src/main.js", source: "workspace" }],
    });
    await ex.openFilePickerDialog();
    const pickerBtns = Array.from(getEl("file-picker-list").querySelectorAll("button"));
    assert.equal(pickerBtns.length, 1);
    await pickerBtns[0].dispatchEvent({ type: "click" });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(ex.state.attachments[0]?.path, "C:\\Users\\ryan\\proj\\src\\main.js");

    ex.openFolderDialog();
    assert.equal(getEl("folder-dialog-input").placeholder, "C:\\Users\\user\\Projects\\repo");

    // 4. Devices panel shows opencode status, gitSha, capability/update tags, Restart ACP & Update; Pair dialog shows autostart command
    ex.renderDevicesPanel();
    const devicesHtmlText = getEl("devices-list").textContent;
    assert.ok(devicesHtmlText.includes("opencode 0.9.1"));
    assert.ok(devicesHtmlText.includes("deadbee"));
    assert.ok(devicesHtmlText.includes("auto-update"));
    assert.ok(devicesHtmlText.includes("Updated -> deadbee (restart pending)"));
    const devBtns = Array.from(getEl("devices-list").querySelectorAll("button")).map((b) => b.textContent);
    assert.ok(devBtns.includes("Restart ACP"));
    assert.ok(devBtns.includes("Update"));

    ex.renderPairDialogResult({ code: "PAIR-9999", expiresAt: "2026-12-03T12:15:00Z" });
    assert.equal(getEl("pair-autostart-cmd").textContent, "node server.js --install-autostart --auto-update");

    // 5. Tail-scoped assistant upsert prevents colliding historical msg-N ID from mutating older turns
    const colSess = {
      sessionId: "col-1",
      busy: true,
      messages: [
        { id: "msg-1", role: "user", text: "Turn 0" },
        { id: "msg-2", role: "assistant", blocks: [{ type: "prose", markdown: "Old answer" }] },
        { id: "msg-1000", role: "user", text: "Turn 1", _optimistic: true },
      ],
    };
    ex.state.loadedCache.set("col-1", colSess);
    ex.state.activeChatId = "col-1";
    ex.state.activeSession = colSess;
    fakeWs.emitMessage({
      type: "session_update",
      updateKind: "user_message",
      sessionId: "col-1",
      busy: true,
      tailMessage: { id: "msg-1", role: "user", text: "Turn 1", attachments: [] },
    });
    assert.equal(colSess.messages[0].text, "Turn 0");
    assert.equal(colSess.messages[2].text, "Turn 1");
    assert.equal(colSess.messages[2]._optimistic, undefined);

    fakeWs.emitMessage({
      type: "session_update",
      updateKind: "tool",
      sessionId: "col-1",
      busy: true,
      tailMessage: {
        id: "msg-2",
        role: "assistant",
        blocks: [{ type: "commands", items: [{ command: "ls", status: "completed", exitCode: 0 }] }],
      },
    });
    assert.equal(colSess.messages[1].blocks[0].type, "prose");
    assert.equal(colSess.messages.length, 4);
    assert.equal(colSess.messages[3].blocks[0].type, "commands");

    // 6. Firefox/Gecko restricted selection container never throws Node.contains or poisons Environment refresh
    const origGetSelEnv = win.getSelection;
    const origPromptContains = getEl("prompt-input").contains;
    const origFetchEnv = win.fetch;
    try {
      const restrictedObj = {};
      getEl("prompt-input").contains = (target) => {
        if (target === restrictedObj) {
          throw new TypeError("Node.contains: Argument 1 does not implement interface Node.");
        }
        return origPromptContains.call(getEl("prompt-input"), target);
      };
      win.getSelection = () => ({
        rangeCount: 1,
        getRangeAt: () => ({ commonAncestorContainer: restrictedObj }),
      });
      assert.equal(ex.safeNodeContains(getEl("prompt-input"), restrictedObj), false);
      assert.equal(ex.getComposerSelectionRange(), null);

      win.fetch = async (url, init) => {
        if (String(url).startsWith("/api/workspace/environment")) {
          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({
                environment: [["Workspace", "~/Projects/agyremote"]],
                context: { used: 1000, size: 1048576, usedPct: 0.1 },
                rules: [],
                skills: [],
                skillCommands: [{ name: "/safe-skill", desc: "Safe skill", scope: "global" }],
              }),
          };
        }
        return origFetchEnv(url, init);
      };
      ex.state.draftNewChat = false;
      ex.state.activeInspectorTab = "environment";
      ex.state.activeChatId = "s-gecko-env";
      ex.state.activeSession = {
        sessionId: "s-gecko-env",
        provider: "agy",
        cwd: "/home/u/Projects/agyremote",
        messages: [],
      };
      await ex.refreshEnvironment({ force: true });
      assert.equal(ex.state.envState.error, null);
      assert.ok(ex.state.envState.data);
      assert.ok(ex.state.skillCommands.some((c) => c.name === "/safe-skill"));
      assert.equal(
        getEl("inspector-content").textContent.includes("Environment refresh failed"),
        false,
      );
    } finally {
      win.getSelection = origGetSelEnv;
      getEl("prompt-input").contains = origPromptContains;
      win.fetch = origFetchEnv;
    }

    // 7. Devices panel renders global rules & skills sync toggle, Hub summary, Sync now state & per-spoke badges
    ex.state.settings.syncGlobalCustomizations = true;
    ex.state.customizationsSummary = {
      enabled: true,
      bundleHash: "hub-hash-1",
      counts: { hasGeminiMd: true, ruleFiles: 1, skills: 2, skillNames: ["s1", "s2"], files: 4 },
    };
    ex.state.nodes = [
      {
        id: "pc",
        label: "Windows",
        online: true,
        capabilities: { autoUpdate: true, customizationsSync: true },
        customizationsStatus: { bundleHash: "hub-hash-1", fileCount: 4 },
      },
      {
        id: "mac-old",
        label: "OldMac",
        online: true,
        capabilities: { customizationsSync: false },
      },
    ];
    ex.renderDevicesPanel();
    assert.equal(getEl("set-sync-global-customizations").checked, true);
    assert.equal(getEl("btn-sync-customizations-now").disabled, false);
    assert.match(getEl("sync-customizations-desc").textContent, /GEMINI\.md · 2 skills/);
    const devBadgesText = getEl("devices-list").textContent;
    assert.ok(devBadgesText.includes("Rules & skills synced"));
    assert.ok(devBadgesText.includes("Skills sync needs v0.3.35+"));

    ex.state.nodes[0].customizationsStatus = { bundleHash: "older-hash", fileCount: 2 };
    ex.renderDevicesPanel();
    assert.ok(getEl("devices-list").textContent.includes("Rules & skills out of sync"));
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});
