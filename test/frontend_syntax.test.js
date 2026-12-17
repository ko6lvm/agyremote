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
  const loginHtml = fs.readFileSync(path.join(ROOT_DIR, "public/login.html"), "utf8");
  assert.match(html, /<title>AgyRemote<\/title>/);
  assert.match(loginHtml, /<title>AgyRemote<\/title>/);
  const usageJs = fs.readFileSync(path.join(ROOT_DIR, "public/usage_ui.js"), "utf8");
  const mathJs = fs.readFileSync(path.join(ROOT_DIR, "public/math_renderer.js"), "utf8");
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
      remove() {},
      focus() {},
      select() {},
      scrollTo(opts) {
        if (!el._scrollToCalls) el._scrollToCalls = [];
        el._scrollToCalls.push(opts);
        if (opts && typeof opts.top === "number") el.scrollTop = opts.top;
      },
      scrollIntoView() {},
      getBoundingClientRect() { return { top: 0, left: 0, right: 0, bottom: 0, width: 100, height: 100 }; },
      matches(sel) { return sel === ":popover-open" ? popoverOpen : false; },
      getAnimations() { return []; },
      showPopover() { popoverOpen = true; },
      hidePopover() { popoverOpen = false; },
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
    vm.runInNewContext(mathJs, win, { filename: "public/math_renderer.js" });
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
  const mathJs = fs.readFileSync(path.join(ROOT_DIR, "public/math_renderer.js"), "utf8");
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
    let popoverOpen = false;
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
      matches(sel) { return sel === ":popover-open" ? popoverOpen : false; },
      getAnimations() { return []; },
      showPopover() { popoverOpen = true; },
      hidePopover() { popoverOpen = false; },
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
      createElementNS: (ns, tag) => {
        const node = makeEl(String(tag || "div").toUpperCase());
        node.namespaceURI = ns;
        return node;
      },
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
        const sidMeta = decodeURIComponent(metaMatch[1]);
        if (sidMeta === "arch-fail") {
          ok = false;
          status = 500;
          payload = { error: "Archive failed" };
        } else {
          payload = {
            ok: true,
            sessionId: sidMeta,
            meta: {
              archived: Boolean(reqBody?.archived),
              archivedAt: reqBody?.archived ? "2026-11-28T23:30:00Z" : null,
            },
          };
        }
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
      } else if (url.startsWith("/api/fs/browse") && method === "GET") {
        payload = {
          path: "/home/u/code",
          displayPath: "~/code",
          parentPath: "/home/u",
          dirs: [{ name: "existing-repo", path: "/home/u/code/existing-repo", displayPath: "~/code/existing-repo", hasGit: true }],
        };
      } else if (url === "/api/projects" && method === "POST") {
        if (reqBody?.mode === "create") {
          ok = false;
          status = 404;
          payload = { error: "Not Found" };
        } else {
          status = 201;
          payload = {
            ok: true,
            created: true,
            workspacePath: "/home/u/code/existing-repo",
            project: {
              id: "proj-existing-repo",
              nodeId: "local",
              name: reqBody?.name || "existing-repo",
              primaryCwd: "/home/u/code/existing-repo",
              workspacePaths: ["/home/u/code/existing-repo"],
            },
          };
        }
      } else if (url.startsWith("/api/storage/stats") && method === "GET") {
        payload = {
          totalBytes: 4096,
          conversationsBytes: 2048,
          conversationCount: 3,
          brainScratchBytes: 512,
          brainLogsBytes: 512,
          projectsBytes: 256,
          stateDbBytes: 768,
          ledger: { totalTranscripts: 5, liveTranscripts: 3, deletedTranscripts: 2 },
        };
      } else if (url === "/api/usage/snapshot" && method === "POST") {
        payload = { ok: true, ledger: { totalTranscripts: 5, liveTranscripts: 3, deletedTranscripts: 2 } };
      } else if (url === "/api/storage/cleanup" && method === "POST") {
        payload = reqBody?.dryRun !== false
          ? {
              dryRun: true,
              scratchCandidates: [{ sessionId: "cid-old", bytes: 512 }],
              agyCandidates: [{ sessionId: "cid-old", bytes: 1024 }],
              opencodeCandidates: [],
              skippedBusy: [],
              skippedProtected: [],
              estimatedReclaimBytes: 1536,
            }
          : {
              dryRun: false,
              removedScratch: [{ sessionId: "cid-old", bytes: 512 }],
              deletedAgy: ["cid-old"],
              deletedOpencode: [],
              skippedUncommitted: [],
              totalFreedBytes: 1536,
            };
      } else if (url === "/api/sessions" && method === "POST") {
        const isGen = reqBody?.projectId === "proj-gen";
        const cwd = isGen ? "" : reqBody?.cwd || "/home/u/Projects/agyremote";
        const extra = Array.isArray(reqBody?.additionalDirectories) ? reqBody.additionalDirectories : [];
        payload = isGen
          ? {
              sessionId: "s-created-draft",
              cwd: "",
              projectId: "proj-gen",
              projectName: "general",
              projectKey: "proj-gen",
              projectCwd: "",
              projectWorkspacePaths: [],
              title: "New conversation",
              acpTitle: "New conversation",
              messages: [],
              configOptions: [],
              availableCommands: [],
              acpAttached: true,
            }
          : {
              sessionId: "s-created-draft",
              cwd,
              projectId: cwd.includes("demo-mobile-app") ? "proj-demo-suite" : "proj-agy",
              projectName: cwd.includes("demo-mobile-app") ? "demo-suite" : "agyremote",
              projectKey: cwd.includes("demo-mobile-app") ? "proj-demo-suite" : "proj-agy",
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
      } else if (url.startsWith("/api/sessions/s-20-demo/history")) {
        payload = {
          source: "disk",
          hasDiskHistory: true,
          acpAttached: false,
          sessionId: "s-20-demo",
          cwd: "/home/u/Projects/demo-mobile-app",
          projectId: "proj-demo-suite",
          projectName: "demo-suite",
          projectKey: "proj-demo-suite",
          projectCwd: "/home/u/Projects/demo-mobile-app",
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
      } else if (url.startsWith("/api/providers/agy/catalog")) {
        payload = win.__agyCatalogPayload || {
          provider: "agy",
          enabled: true,
          connected: false,
          configOptions: [],
        };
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
          cwd: qNode === "pc" ? "C:\\Users\\dev\\proj" : "/home/u/Projects/agyremote",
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
      } else if (/^\/api\/nodes\/([^/]+)\/(?:update|agy-update|acp\/restart)$/.test(url.split("?")[0]) && method === "POST") {
        payload = { ok: true, nodeId: decodeURIComponent(url.split("/")[3]) };
      } else if (url.split("?")[0] === "/api/acp/agy-update") {
        payload = {
          ok: true,
          started: method === "POST",
          agyCliUpdate: {
            status: method === "POST" ? "checking" : "up_to_date",
            enabled: true,
            intervalHours: 6,
            locked: false,
            envDisabled: false,
            runningVersion: "1.5.31",
            diskVersion: "1.5.31",
            latestVersion: "1.5.31",
            updateAvailable: false,
          },
        };
      } else if (/^\/api\/nodes\/([^/]+)$/.test(url.split("?")[0]) && method === "PATCH") {
        const nid = decodeURIComponent(/^\/api\/nodes\/([^/]+)$/.exec(url.split("?")[0])[1]);
        payload = { ok: true, node: { id: nid, ...(reqBody || {}) } };
      } else if (/^\/api\/nodes\/([^/]+)$/.test(url.split("?")[0]) && method === "DELETE") {
        payload = { ok: true, removed: true };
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
  win.TextDecoder = TextDecoder;
  win.btoa = btoa;

  try {
    vm.runInNewContext(mathJs, win, { filename: "public/math_renderer.js" });
    vm.runInNewContext(js + "\nglobalThis.__testExports = { state, FALLBACK_SLASH_COMMANDS, mergeDiskPageIntoSession, mergeSessionMeta, mergePendingModelPatch, getDefaultEffortForModelClient, parseFileHref, renderLiveQuestionCard, applyChatMetaEvent, isGenericSessionTitle, isExternalFilePath, getUserCollapseInfo, buildUserPreviewMarkdown, buildTurnMetricsView, upsertUserMessageOnSession, buildMessageEl, patchAssistantMessageEl, copyDetailsOpenState, formatResponseDuration, buildProviderSwitchBannerEl, renderMarkdownToFragment, parseMarkdownToComposerFragment, parseTableCells, renderChatList, renderWorkspaceFilterMenu, renderEnvironmentPane, refreshEnvironment, renderChangesPane, renderFilesPane, buildWorkspaceRawUrl, renderSwarmPane, refreshSwarm, openSwarmBoard, buildSwarmGraphSnapshot, getSwarmCollapseInfo, buildSwarmPreviewMarkdown, stepSwarmPlayback, setSwarmPlaybackLive, stopSwarmPlayback, renderTerminalPane, termCacheKey, getActiveTerminalCwd, contractPath, deriveWorkingPhase, syncTailStreamingElements, scheduleTailPatch, syncComposerControls, syncSettingsModelAndEffortOptions, syncSettingsUIFromState, formatDefaultModeSummary, getAgyModeDescription, safeNodeContains, getComposerSelectionRange, getCurrentTopLineInfo, tryApplyComposerInputRules, insertComposerLineBreak, openNewChatDraft, openCreateFolderDialog, openFilePickerDialog, openFolderDialog, forkConversation, sendPromptText, startDraftChatInProject, renderMessages, selectSession, reconcileCachedSession, switchInspectorTab, renderQueuedMessagesBar, syncSendButtonState, handleSendOrCancelClick, renderAcpStatus, openChatContextMenu, renderProviderDropdown, syncProviderFilterUI, renderOpenCodeModelMenu, handleMenuSelection, ensureProviderCatalog, stageBackendSwitch, cancelPendingBackendSwitch, renderHandoffStageBar, getAvailableSlashCommands, getKnownSlashCommandSet, getSessionPendingApprovalCount, renderDevicesPanel, renderSidebarNodesStatus, formatPairCommand, formatAutostartCommand, renderPairDialogResult, loadDevicesPanelData, loadStoragePanelData, getOpenCodeAvailabilityForNode, getProviderTargetNodeId, treeCacheKey, getModelBrand, isMissingRoute404, wireAnimatedDetails, buildProjectCandidatesForNode, resolveOrRegisterProjectId, openMoveChatProjectDialog, refreshRemoteInventoryState, getCurrentEnvKey, activateSettingsPanel, animateCollapsiblePanel, renderPlanModeBlock, renderChecklistCard, toggleArchiveSession, animateArchiveChatRow, attachLocalFile, renderAttachmentChips, extractFilesFromDataTransfer, beginBottomScrollAnchor, openCommandPalette, closeCommandPalette, formatModelShortName, formatOpenCodeModelDisplay, formatOpenCodeModelPillLabel, getModelTriggerTooltipData, getEffectiveConfigOptions, getValidEffortsForModel, getAgyCatalogForNode, cacheAgyConfigOptions, buildDraftProjectOptions, resolveDefaultDraftProject, findPreferredLinuxNodeId, selectDraftProject, renderDraftProjectMenu, syncDraftProjectControl, readLastDraftProject, saveLastDraftProject, isSameDraftProject };", win, { filename: "public/app.js" });
    await new Promise((r) => setTimeout(r, 40));
    const ex = win.__testExports;
    const draftProjMenuEl = getEl("draft-project-menu");
    const draftProjContainerEl = getEl("draft-project-menu-container");
    draftProjContainerEl.dataset.menuKind = "draft-project";
    draftProjContainerEl.append(
      getEl("draft-project-device-chips"),
      getEl("draft-project-list"),
      getEl("draft-project-new-folder-btn"),
    );
    draftProjMenuEl.appendChild(draftProjContainerEl);
    draftProjMenuEl.querySelector = (sel) =>
      sel === "[data-menu-kind]" ? draftProjContainerEl : draftProjMenuEl.querySelectorAll(sel)[0] || null;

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
      { id: "proj-demo-suite", key: "proj-demo-suite", name: "demo-suite", cwd: "/home/u/Projects/demo-mobile-app", workspacePaths: ["/home/u/Projects/demo-mobile-app", "/home/u/Projects/demo-companion-app"] },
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
        sessionId: "p-demo-1",
        cwd: "/home/u/Projects/demo-mobile-app",
        projectId: "proj-demo-suite",
        projectName: "demo-suite",
        projectKey: "proj-demo-suite",
        projectCwd: "/home/u/Projects/demo-mobile-app",
        projectWorkspacePaths: ["/home/u/Projects/demo-mobile-app", "/home/u/Projects/demo-companion-app"],
        title: "Phone chat",
        updatedAt: "2026-11-28T21:30:00Z",
        archived: false,
      },
      {
        sessionId: "p-demo-2",
        cwd: "/home/u/Projects/demo-companion-app",
        projectId: "proj-demo-suite",
        projectName: "demo-suite",
        projectKey: "proj-demo-suite",
        projectCwd: "/home/u/Projects/demo-mobile-app",
        projectWorkspacePaths: ["/home/u/Projects/demo-mobile-app", "/home/u/Projects/demo-companion-app"],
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
      ["agyremote", "general", "Unassigned", "demo-suite"],
    );
    // "+" button appears on configured projects (including folderless SQL projects like general), omitted on Unassigned
    assert.deepEqual(
      projSections.map((sec) => sec.querySelectorAll(".project-folder-new-btn").length),
      [1, 1, 0, 1],
    );
    // Multi-folder demo-suite merges both chats into a single folder
    assert.equal(projSections[3].querySelectorAll(".chat-item-wrap").length, 2);

    // Filter dropdown narrows strictly by projectKey and updates label
    ex.state.workspaceFilter = "proj-demo-suite";
    ex.renderWorkspaceFilterMenu();
    ex.renderChatList();
    assert.equal(getEl("workspace-trigger-label").textContent, "demo-suite");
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
      ["agyremote", "general", "Unassigned", "demo-suite"],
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
      ["agyremote", "general", "Unassigned", "demo-suite"],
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
      ["agyremote", "general", "Unassigned", "demo-suite"],
    );

    // 8. Workerless "New chat" draft flow defaults to latest SQL project in composer popover and creates session on first prompt
    win.__fetchLog.length = 0;
    getEl("btn-new-chat").dispatchEvent({ type: "click", stopPropagation() {} });
    assert.equal(ex.state.draftNewChat, true);
    assert.equal(ex.state.activeSession, null);
    assert.equal(getEl("draft-project-dropdown-wrap").hidden, false);
    assert.equal(ex.state.draftProject?.name, "agyremote");
    assert.equal(getEl("composer-footnote").textContent, "Starts Antigravity on your first message");
    assert.equal(
      win.__fetchLog.some((r) => r.method === "POST" && r.url === "/api/sessions"),
      false,
    );
    const draftOpts = getEl("draft-project-list").querySelectorAll(".draft-project-option");
    assert.equal(draftOpts.length, 3);
    assert.deepEqual(
      draftOpts.map((c) => c.querySelectorAll(".menu-item-title")[0].textContent),
      ["agyremote", "general", "demo-suite"],
    );

    // Explicitly clearing draftProject refuses to spawn when sending
    ex.state.draftProject = null;
    await ex.sendPromptText("hello without project");
    assert.equal(
      win.__fetchLog.some((r) => r.method === "POST" && r.url === "/api/sessions"),
      false,
    );

    // Selecting demo-suite in popover updates draftProject without spawning, then sending spawns ONE worker with primary cwd + additionalDirectories
    const demoOpt = draftOpts.find((o) => o.textContent.includes("demo-suite"));
    assert.ok(demoOpt);
    await ex.handleMenuSelection(draftProjMenuEl, demoOpt);
    assert.equal(ex.state.draftProject?.name, "demo-suite");
    assert.equal(
      win.__fetchLog.some((r) => r.method === "POST" && r.url === "/api/sessions"),
      false,
    );
    await ex.sendPromptText("hello demo-suite");
    await new Promise((r) => setTimeout(r, 25));
    const createReqs = win.__fetchLog.filter((r) => r.method === "POST" && r.url === "/api/sessions");
    assert.equal(createReqs.length, 1);
    assert.deepEqual(createReqs[0].body, {
      cwd: "/home/u/Projects/demo-mobile-app",
      additionalDirectories: ["/home/u/Projects/demo-companion-app"],
      projectId: "proj-demo-suite",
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
    assert.ok(inspectorContent.querySelectorAll(".changes-all-card")[0].querySelectorAll(".changes-all-caret").length === 1);

    // 11b. Active-context topConsumers disclosure & Changes pane enter/exit/expand animations
    const prevEnvData = ex.state.envState.data;
    const prevTopTab = ex.state.activeInspectorTab;
    const prevCtxExp = ex.state.ctxConsumersExpanded;
    const prevViewMode = ex.state.changesViewMode;
    const prevAllExpanded = new Set(ex.state.changesAllExpanded);
    const origCreateForAnim = win.document.createElement;
    const recordedAnims = [];
    const cloneMockNode = (src) => {
      const copy = origCreateForAnim(src.tagName || "DIV");
      copy.className = src.className || "";
      copy.scrollTop = src.scrollTop || 0;
      copy.animate = (frames, opts) => {
        const a = { el: copy, frames, opts, onfinish: null, oncancel: null, cancel() {} };
        recordedAnims.push(a);
        return a;
      };
      return copy;
    };
    win.document.createElement = (tag) => {
      const node = origCreateForAnim(tag);
      node.animate = (frames, opts) => {
        const a = { el: node, frames, opts, onfinish: null, oncancel: null, cancel() {} };
        recordedAnims.push(a);
        return a;
      };
      node.cloneNode = () => cloneMockNode(node);
      return node;
    };
    try {
      ex.state.ctxConsumersExpanded = false;
      ex.state.activeInspectorTab = "environment";
      ex.state.envState.data = {
        environment: [["Workspace", "/home/u/repo"]],
        context: {
          used: 50000,
          size: 1048576,
          usedPct: 5,
          freeTokens: 998576,
          breakdown: [],
          topConsumers: [{ label: "server.js read", tokens: 12000 }],
        },
        loaded: [],
      };
      ex.renderEnvironmentPane();
      const ctxDet = inspectorContent.querySelectorAll(".ctx-consumers")[0];
      assert.ok(ctxDet);
      assert.equal(ctxDet.querySelectorAll(".ctx-consumers-caret").length, 1);
      ctxDet.offsetHeight = 30;
      ctxDet.scrollHeight = 96;
      const ctxSum = ctxDet.querySelectorAll("summary")[0];
      ctxSum.offsetHeight = 30;
      recordedAnims.length = 0;
      ctxSum.dispatchEvent({ type: "click", target: ctxSum, preventDefault() {} });
      assert.equal(ctxDet.open, true);
      assert.equal(ex.state.ctxConsumersExpanded, true);
      assert.equal(recordedAnims.some((a) => a.el === ctxDet && a.frames[1].height === "96px"), true);
      ctxDet.offsetHeight = 96;
      recordedAnims.length = 0;
      ctxSum.dispatchEvent({ type: "click", target: ctxSum, preventDefault() {} });
      assert.equal(ctxDet.classList.contains("is-closing"), true);
      const closeCtxAnim = recordedAnims.find((a) => a.el === ctxDet && a.frames[1].height === "30px");
      assert.ok(closeCtxAnim);
      closeCtxAnim.onfinish?.();
      assert.equal(ctxDet.open, false);
      assert.equal(ex.state.ctxConsumersExpanded, false);

      const bdSample = [
        { id: "thinking", label: "Thinking & reasoning", tokens: 9000, pct: 9 },
        { id: "tool_outputs", label: "Tool outputs", tokens: 8000, pct: 8 },
        { id: "system", label: "System, tools & rules", tokens: 7000, pct: 7 },
        { id: "assistant", label: "Agent responses", tokens: 6000, pct: 6 },
        { id: "tool_calls", label: "Tool calls & args", tokens: 5000, pct: 5 },
        { id: "user", label: "User messages", tokens: 4000, pct: 4 },
        { id: "checkpoint", label: "Compaction summary", tokens: 3000, pct: 3 },
        { id: "system_msgs", label: "System messages", tokens: 2000, pct: 2 },
        { id: "extra", label: "Extra category", tokens: 1000, pct: 1 },
      ];
      ex.state.envState.data = {
        environment: [["Workspace", "/home/u/repo"]],
        context: {
          used: 45000,
          size: 100000,
          usedPct: 45,
          freeTokens: 55000,
          breakdown: bdSample,
          topConsumers: [],
        },
        loaded: [],
      };
      ex.renderEnvironmentPane();
      const ctxSegs = Array.from(inspectorContent.querySelectorAll(".ctx-seg"));
      assert.equal(ctxSegs.length, bdSample.length);
      for (let i = 0; i < bdSample.length; i++) {
        assert.equal(ctxSegs[i].classList.contains(`ctx-seg-${i % 8}`), true);
        assert.equal(ctxSegs[i].classList.contains(`seg-${bdSample[i].id}`), true);
      }
      const ctxDots = Array.from(inspectorContent.querySelectorAll(".ctx-seg-dot"));
      assert.equal(ctxDots.length, bdSample.length + 1);
      for (let i = 0; i < bdSample.length; i++) {
        assert.equal(ctxDots[i].classList.contains(`ctx-seg-${i % 8}`), true);
        assert.equal(ctxDots[i].classList.contains(`seg-${bdSample[i].id}`), true);
      }
      assert.equal(ctxDots[bdSample.length].classList.contains("seg-free"), true);

      ex.state.activeInspectorTab = "changes";
      ex.state.changesViewMode = "list";
      ex.state.changesAllExpanded = new Set();
      ex.renderChangesPane();
      recordedAnims.length = 0;
      inspectorContent.querySelectorAll(".changes-file-row")[0].dispatchEvent({ type: "click", stopPropagation() {} });
      assert.equal(ex.state.changesViewMode, "file");
      assert.equal(inspectorContent.querySelectorAll(".changes-main-stage").length, 1);
      assert.equal(recordedAnims.some((a) => a.frames[0].transform === "translateX(18px)"), true);
      const ghostEnter = recordedAnims.find((a) => a.el.classList.contains("changes-exit-ghost"));
      assert.ok(ghostEnter);
      ghostEnter.onfinish?.();
      assert.equal(inspectorContent.querySelectorAll(".changes-exit-ghost").length, 0);

      recordedAnims.length = 0;
      inspectorContent.querySelectorAll(".changes-back-btn")[0].dispatchEvent({ type: "click" });
      assert.equal(ex.state.changesViewMode, "list");
      assert.equal(recordedAnims.some((a) => a.frames[0].transform === "translateX(-18px)"), true);

      ex.state.changesViewMode = "all";
      ex.renderChangesPane();
      const allCards = inspectorContent.querySelectorAll(".changes-all-card");
      assert.equal(allCards.length, 2);
      for (const c of allCards) {
        c.offsetHeight = 140;
        c.scrollHeight = 140;
        c.querySelectorAll("summary")[0].offsetHeight = 32;
      }
      const expandBtn = inspectorContent.querySelectorAll("button").find((b) => b.textContent === "Collapse all");
      assert.ok(expandBtn);
      recordedAnims.length = 0;
      expandBtn.dispatchEvent({ type: "click" });
      assert.equal(expandBtn.textContent, "Expand all");
      assert.equal(allCards.every((c) => c.classList.contains("is-closing")), true);
      for (const a of recordedAnims) a.onfinish?.();
      assert.equal(allCards.every((c) => !c.open && !c.classList.contains("is-closing")), true);
      for (const c of allCards) c.offsetHeight = 32;
      recordedAnims.length = 0;
      expandBtn.dispatchEvent({ type: "click" });
      assert.equal(expandBtn.textContent, "Collapse all");
      assert.equal(allCards.every((c) => c.open), true);
      assert.equal(recordedAnims.filter((a) => a.el.classList.contains("changes-all-card")).length, 2);
    } finally {
      win.document.createElement = origCreateForAnim;
      ex.state.envState.data = prevEnvData;
      ex.state.activeInspectorTab = prevTopTab;
      ex.state.ctxConsumersExpanded = prevCtxExp;
      ex.state.changesViewMode = prevViewMode;
      ex.state.changesAllExpanded = prevAllExpanded;
    }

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

    // CommonMark nested/variable-length backtick & tilde fenced code blocks
    const nestedBacktickMd = [
      "````markdown",
      "# Title",
      "",
      "```bash",
      "npm start",
      "```",
      "",
      "Done",
      "````",
    ].join("\n");
    const nestedBacktickFrag = ex.renderMarkdownToFragment(nestedBacktickMd);
    const nestedBacktickBlocks = nestedBacktickFrag.querySelectorAll(".code-block");
    assert.equal(nestedBacktickBlocks.length, 1);
    assert.equal(nestedBacktickBlocks[0].querySelectorAll("span")[0]?.textContent, "markdown");
    assert.ok(nestedBacktickBlocks[0].querySelectorAll("code")[0]?.textContent.includes("```bash\nnpm start\n```"));

    const tildeWithBackticksMd = [
      "~~~markdown",
      "```bash",
      "echo hi",
      "```",
      "~~~",
    ].join("\n");
    const tildeFrag = ex.renderMarkdownToFragment(tildeWithBackticksMd);
    assert.equal(tildeFrag.querySelectorAll(".code-block").length, 1);
    assert.ok(tildeFrag.querySelectorAll("code")[0]?.textContent.includes("```bash"));

    const nestedTildeMd = [
      "~~~~md",
      "~~~bash",
      "echo nested",
      "~~~",
      "~~~~",
    ].join("\n");
    const nestedTildeFrag = ex.renderMarkdownToFragment(nestedTildeMd);
    assert.equal(nestedTildeFrag.querySelectorAll(".code-block").length, 1);
    assert.equal(nestedTildeFrag.querySelectorAll(".code-block")[0].querySelectorAll("span")[0]?.textContent, "md");
    assert.ok(nestedTildeFrag.querySelectorAll("code")[0]?.textContent.includes("~~~bash"));

    const paraThenTildeFrag = ex.renderMarkdownToFragment("Intro\n~~~js\nconst x = 1;\n~~~");
    assert.equal(paraThenTildeFrag.querySelectorAll("p").length, 1);
    assert.equal(paraThenTildeFrag.querySelectorAll(".code-block").length, 1);

    const twoInlineSpansFrag = ex.renderMarkdownToFragment("```a``` and ```b```");
    assert.equal(twoInlineSpansFrag.querySelectorAll(".code-block").length, 0);
    assert.equal(twoInlineSpansFrag.querySelectorAll("p").length, 1);

    const singleLineCodeFrag = ex.renderMarkdownToFragment("```npm test```");
    assert.equal(singleLineCodeFrag.querySelectorAll(".code-block").length, 1);
    assert.equal(singleLineCodeFrag.querySelectorAll("code")[0]?.textContent, "npm test");

    const tildeMathFrag = ex.renderMarkdownToFragment("~~~math\nx^2 + 1\n~~~");
    assert.equal(tildeMathFrag.querySelectorAll(".md-math-block").length, 1);

    const composerNestedFrag = ex.parseMarkdownToComposerFragment(nestedBacktickMd);
    assert.equal(composerNestedFrag.querySelectorAll(".composer-codeblock").length, 1);
    assert.ok(composerNestedFrag.querySelectorAll(".composer-codeblock")[0]?.textContent.includes("```bash"));

    const unclosed4Bt = Array.from({ length: 14 }, (_, idx) =>
      idx === 0 ? "````markdown" : idx === 3 ? "````bash" : `line ${idx}`,
    ).join("\n");
    assert.ok(ex.buildUserPreviewMarkdown(unclosed4Bt).endsWith("\n````"));
    assert.ok(ex.buildSwarmPreviewMarkdown(unclosed4Bt).endsWith("\n````"));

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
    assert.ok(fakeWs.url.includes("deltas=1"));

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

    // Incremental tailPatch deltas (set_block + append_text) update DOM and reconcile on mismatch
    fakeWs.emitMessage({
      type: "session_update",
      sessionId: "s-work",
      updateKind: "prose",
      busy: true,
      tailPatch: {
        op: "set_block",
        messageId: "turn-0-m-2",
        blockIndex: 0,
        blockCount: 1,
        block: { type: "prose", markdown: "Delta " },
      },
    });
    fakeWs.emitMessage({
      type: "session_update",
      sessionId: "s-work",
      updateKind: "prose",
      busy: true,
      tailPatch: {
        op: "append_text",
        messageId: "turn-0-m-2",
        blockIndex: 0,
        blockCount: 1,
        blockType: "prose",
        prevLen: 6,
        text: "works!",
      },
    });
    await new Promise((r) => setTimeout(r, 90));
    assert.ok(getEl("message-list").textContent.includes("Delta works!"));

    const prevFetchLog = win.__fetchLog;
    win.__fetchLog = [];
    fakeWs.emitMessage({
      type: "session_update",
      sessionId: "s-work",
      updateKind: "prose",
      busy: true,
      tailPatch: {
        op: "append_text",
        messageId: "turn-0-m-2",
        blockIndex: 0,
        blockCount: 1,
        blockType: "prose",
        prevLen: 999,
        text: "drift",
      },
    });
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(win.__fetchLog.some((f) => String(f.url).includes("/api/sessions/s-work/history")));
    win.__fetchLog = prevFetchLog;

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

    // 15. No stop-button halo or chat-enter drop animation in CSS; assistant blocks patch in place without re-printing earlier blocks; context breakdown uses positional rainbow classes
    const stylesCss = fs.readFileSync(path.join(ROOT_DIR, "public/styles.css"), "utf8");
    assert.equal(stylesCss.includes(".send-btn.is-stop::after"), false);
    assert.equal(stylesCss.includes(".chat-enter"), false);
    for (let i = 0; i < 8; i++) {
      assert.equal(stylesCss.includes(`.ctx-seg-${i}`), true);
    }
    assert.equal(stylesCss.includes(".seg-free"), true);
    assert.equal(stylesCss.includes(".seg-tool_outputs"), false);
    assert.equal(stylesCss.includes(".seg-system"), false);
    assert.equal(stylesCss.includes(".seg-system_msgs"), false);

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
    assert.equal(pmKids[1].querySelectorAll(".plan-mode-title")[0].textContent, "Entered execution mode");
    assert.equal(pmKids[1].querySelectorAll(".plan-mode-sub").length, 0);
    assert.equal(pmKids[2].classList.contains("activity-group"), true);
    assert.equal(pmKids[3].classList.contains("plan-mode-banner"), true);
    assert.equal(pmKids[3].classList.contains("is-enter"), true);
    assert.equal(pmKids[3].querySelectorAll(".plan-mode-title")[0].textContent, "Entered plan mode");
    assert.equal(pmKids[3].querySelectorAll(".plan-mode-sub").length, 0);

    assert.equal(pmKids[1].querySelectorAll(".plan-mode-body").length, 0);
    pmKids[1].open = true;
    pmKids[1].dispatchEvent({ type: "toggle" });
    assert.equal(pmKids[1].querySelectorAll(".plan-mode-body").length, 1);
    assert.equal(pmKids[1].querySelectorAll(".plan-mode-body")[0].querySelectorAll("li").length, 1);

    // Plan mode <details> summary click animates collapse & re-open via wireAnimatedDetails WAAPI
    const pmAnimCalls = [];
    pmKids[1].offsetHeight = 140;
    pmKids[1].scrollHeight = 140;
    pmKids[1].animate = (frames, opts) => {
      const a = { frames, opts, onfinish: null, oncancel: null, cancel() {} };
      pmAnimCalls.push(a);
      return a;
    };
    const pmSummary = pmKids[1].querySelectorAll("summary")[0];
    pmSummary.offsetHeight = 36;
    pmSummary.dispatchEvent({ type: "click", target: pmSummary, preventDefault() {} });
    assert.equal(pmKids[1].classList.contains("is-closing"), true);
    assert.equal(pmAnimCalls.length, 1);
    pmAnimCalls[0].onfinish?.();
    assert.equal(pmKids[1].open, false);
    assert.equal(pmKids[1].classList.contains("is-closing"), false);
    pmKids[1].offsetHeight = 36;
    pmSummary.dispatchEvent({ type: "click", target: pmSummary, preventDefault() {} });
    assert.equal(pmKids[1].open, true);
    assert.equal(pmAnimCalls.length, 2);
    pmAnimCalls[1].onfinish?.();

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
    assert.match(stylesCss, /\.composer-bar\s*\{[^}]*flex-wrap:\s*wrap/);
    assert.match(stylesCss, /\.composer-controls-right\s*\{[^}]*flex-wrap:\s*nowrap[^}]*margin-inline-start:\s*auto/);
    assert.match(stylesCss, /\.composer-card\s*\{[^}]*container-type:\s*inline-size[^}]*container-name:\s*composer/);
    assert.match(
      stylesCss,
      /@container\s+composer\s*\(inline-size\s*>=\s*560px\)\s*\{[\s\S]*?\.composer-bar:not\(:has\(#draft-project-dropdown-wrap:not\(\[hidden\]\)\)\)\s*\{\s*flex-wrap:\s*nowrap/,
    );
    assert.match(
      stylesCss,
      /@container\s+composer\s*\(inline-size\s*>=\s*700px\)\s*\{[\s\S]*?\.composer-bar:has\(#draft-project-dropdown-wrap:not\(\[hidden\]\)\)\s*\{\s*flex-wrap:\s*nowrap/,
    );
    assert.match(stylesCss, /\.composer-controls-right\s*>\s*\.model-dropdown-wrap\s*\{[^}]*min-width:\s*0/);
    assert.match(stylesCss, /\.composer-controls-right\s*>\s*\.effort-dropdown-wrap\s*\{\s*flex:\s*none;/);
    assert.match(stylesCss, /\.model-row-title\s*\{[^}]*-webkit-line-clamp:\s*2/);
    assert.match(stylesCss, /\.ui-tooltip-meta\s*\{[^}]*overflow-wrap:\s*anywhere/);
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
    assert.ok(mobileBlock.includes("body.in-usage.sidebar-collapsed .app-shell"));
    assert.equal(stylesCss.includes("body.in-settings"), false);
    assert.match(mobileBlock, /\.main-area\s*\{[^}]*grid-column:\s*1\s*\/\s*-1/);

    // 17. Model menu & Settings group labels ("Orchestrator", "Gemini", "Third Party"),
    // Gemini logo on native orchestrator presets, no Custom Orchestrator UI, and no topbar Swarm button.
    assert.equal(indexHtml.includes("btn-topbar-swarm"), false);
    assert.equal(stylesCss.includes(".topbar-swarm-btn"), false);
    assert.equal(indexHtml.includes("orch-config-wrap"), false);
    assert.equal(indexHtml.includes("orchestrator-proceed-bar"), false);
    assert.equal(indexHtml.includes("settings-orchestrator-block"), false);
    assert.ok(indexHtml.includes('<symbol id="brand-agyremote"'));
    assert.equal(stylesCss.includes(".model-brand-icon.is-agyremote"), false);
    assert.match(stylesCss, /--claude:\s*light-dark\(#c96442,\s*#d97757\)/);
    assert.match(stylesCss, /--usage-tint-claude:\s*light-dark\(/);
    assert.match(stylesCss, /\.model-brand-icon\.is-claude\s*\{[^}]*color:\s*var\(--claude\)/);
    assert.match(stylesCss, /\.usage-pool-icon\.is-claude\s*\{[^}]*background:\s*var\(--usage-tint-claude\);[^}]*color:\s*var\(--claude\)/s);
    assert.match(stylesCss, /\.usage-split-seg\.is-claude\s*\{[^}]*background:\s*var\(--claude\)/);
    assert.match(stylesCss, /\.usage-legend-swatch\.is-claude\s*\{[^}]*background:\s*var\(--claude\)/);
    assert.match(stylesCss, /\.usage-badge\.is-claude\s*\{[^}]*background:\s*var\(--usage-tint-claude\);[^}]*color:\s*var\(--claude\)/s);
    assert.match(stylesCss, /\.usage-quota-row\.is-pool-claude\.is-selected\s*\{[^}]*background:\s*var\(--usage-tint-claude\);[^}]*border-color:\s*var\(--claude\)/s);
    assert.match(stylesCss, /\.usage-child-model-wrap\s*\{[^}]*display:\s*flex;/);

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
      assert.equal(btn.querySelectorAll(".menu-item-desc").length, 0);
      const icon = btn.querySelectorAll(".model-brand-icon")[0];
      assert.ok(icon && icon.classList.contains("is-gemini"));
    }
    assert.equal(modelBtns.find((b) => b.dataset.value === "orchestrator"), undefined);

    ex.syncSettingsModelAndEffortOptions();
    const defaultModelSel = getEl("set-default-model");
    assert.deepEqual(
      Array.from(defaultModelSel.querySelectorAll("optgroup")).map((g) => g.label),
      ["Orchestrator", "Gemini", "Third Party"],
    );
    assert.equal(
      Array.from(defaultModelSel.querySelectorAll("option")).some((o) => o.value === "orchestrator"),
      false,
    );

    const prevActiveSess = ex.state.activeSession;
    const prevPendingMs = ex.state.pendingNewChatModelState;
    const prevDefModel = ex.state.settings.defaultModel;
    ex.state.activeSession = null;
    ex.state.pendingNewChatModelState = {
      kind: "preset",
      model: "gemini-pro-orchestrator-neon",
      effort: null,
      userMode: "default",
    };
    ex.syncComposerControls();
    const triggerPresetIcon = getEl("model-trigger-label").querySelectorAll(".model-brand-icon")[0];
    assert.ok(triggerPresetIcon && triggerPresetIcon.classList.contains("is-gemini"));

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

    // Code and command blocks must allow vertical wheel/touch chaining to parent scroll containers
    const overscrollContainIsMatch = /:is\(([^)]+)\)\s*\{\s*overscroll-behavior:\s*contain;\s*\}/.exec(stylesCss);
    assert.ok(overscrollContainIsMatch, "expected shared vertical scroll overscroll-behavior: contain rule");
    assert.doesNotMatch(overscrollContainIsMatch[1], /\.prose pre|\.code-block pre|\.code-block-pre/);
    assert.match(
      stylesCss,
      /:is\(\s*\.prose pre,\s*\.code-block pre,\s*\.code-block-pre\s*\)\s*\{[^}]*overscroll-behavior-x:\s*contain;[^}]*overscroll-behavior-y:\s*auto;/,
    );
    for (const sel of [
      "\\.code-block pre",
      "\\.doc-code",
      "\\.tool-body",
      "\\.cmd-output",
      "\\.permission-cmd",
    ]) {
      const ruleMatch = new RegExp(`(?:^|\\n)${sel}\\s*\\{([^}]+)\\}`).exec(stylesCss);
      assert.ok(ruleMatch, `expected CSS rule for ${sel}`);
      assert.match(ruleMatch[1], /overflow-x:\s*auto;/);
      assert.match(ruleMatch[1], /overflow-y:\s*hidden;/);
      assert.match(ruleMatch[1], /overscroll-behavior-x:\s*contain;/);
      assert.match(ruleMatch[1], /overscroll-behavior-y:\s*auto;/);
      assert.doesNotMatch(ruleMatch[1], /\boverscroll-behavior:\s*contain;/);
    }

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
        sessionId: "s-20-demo",
        cwd: "/home/u/Projects/demo-mobile-app",
        projectId: "proj-demo-suite",
        projectName: "demo-suite",
        projectKey: "proj-demo-suite",
        projectCwd: "/home/u/Projects/demo-mobile-app",
        projectWorkspacePaths: ["/home/u/Projects/demo-mobile-app", "/home/u/Projects/demo-companion-app"],
        title: "Demo 20",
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

    await ex.selectSession("s-20-demo", "/home/u/Projects/demo-mobile-app");
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(topCwdEl.textContent, "demo-suite");
    assert.ok(topCwdEl.title.includes("~/Projects/demo-mobile-app"));

    await ex.selectSession("s-20-agy", "/home/u/Projects/agyremote");
    await ex.selectSession("s-20-un", "");
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(topCwdEl.textContent, "Unassigned");
    assert.equal(ex.state.changesState.files.length, 0);
    assert.equal(ex.state.changesState.noWorkspace, true);
    assert.equal(getEl("tab-changes-count").textContent, "0");
    ex.renderChangesPane();
    assert.equal(getEl("inspector-content").textContent.includes("No workspace folder assigned to this chat."), true);
    const prevTab20 = ex.state.activeInspectorTab;
    ex.switchInspectorTab("files", { animate: false });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(getEl("inspector-content").innerHTML.includes("No workspace folder assigned to this chat."), true);
    ex.state.activeInspectorTab = prevTab20;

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

    // 22a. Clicking #btn-new-folder opens #create-folder-dialog in Existing folder mode & loads /api/fs/browse
    getEl("btn-new-folder").dispatchEvent({ type: "click", stopPropagation() {} });
    assert.equal(createDlg.open, true);
    assert.equal(getEl("add-project-mode-existing").getAttribute("aria-checked"), "true");
    assert.equal(getEl("add-project-existing-panel").hidden, false);
    assert.equal(getEl("add-project-create-panel").hidden, true);
    assert.equal(createParentInp.value, "~/Projects");
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(win.__fetchLog.some((r) => r.method === "GET" && r.url.startsWith("/api/fs/browse")));
    getEl("add-project-existing-path").value = "~/code/existing-repo";
    createStartChat.checked = false;
    win.__fetchLog.length = 0;
    createForm.dispatchEvent({ type: "submit", preventDefault() {} });
    await new Promise((r) => setTimeout(r, 25));
    const addExistingReqs = win.__fetchLog.filter((r) => r.method === "POST" && r.url === "/api/projects");
    assert.equal(addExistingReqs.length, 1);
    assert.equal(addExistingReqs[0].body.mode, "existing");
    assert.equal(createDlg.open, false);

    // 22b. Switching to Create new folder with startChat=false updates workspaces & projects (with 404 fallback to /api/workspaces)
    win.__fetchLog.length = 0;
    ex.openNewChatDraft();
    getEl("btn-new-folder").dispatchEvent({ type: "click", stopPropagation() {} });
    getEl("add-project-mode-create").dispatchEvent({ type: "click" });
    assert.equal(getEl("add-project-mode-create").getAttribute("aria-checked"), "true");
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
    const draftNamesAfterCreate = getEl("draft-project-list")
      .querySelectorAll(".menu-item-title")
      .map((c) => c.textContent);
    assert.ok(draftNamesAfterCreate.includes("fresh-app"));

    // 22c. Duplicate folder (409) shows inline error and keeps dialog open
    getEl("btn-new-folder").dispatchEvent({ type: "click", stopPropagation() {} });
    getEl("add-project-mode-create").dispatchEvent({ type: "click" });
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

    // 22e. Storage & Retention panel loads stats, snapshots ledger, and enables Run Cleanup only after preview
    win.__fetchLog.length = 0;
    await ex.loadStoragePanelData();
    assert.ok(win.__fetchLog.some((r) => r.method === "GET" && r.url.startsWith("/api/storage/stats")));
    assert.equal(getEl("btn-storage-run-clean").disabled, true);
    assert.ok(getEl("storage-stats-grid").querySelectorAll(".storage-stat-card").length >= 4);
    getEl("btn-storage-preview-clean").dispatchEvent({ type: "click" });
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(getEl("btn-storage-run-clean").disabled, false);
    assert.match(getEl("storage-cleanup-preview").textContent, /Ready to clean/i);
    getEl("btn-storage-run-clean").dispatchEvent({ type: "click" });
    await new Promise((r) => setTimeout(r, 25));
    assert.ok(win.__fetchLog.some((r) => r.method === "POST" && r.url === "/api/storage/cleanup" && r.body?.dryRun === false));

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
        "s-env-demo",
        {
          sessionId: "s-env-demo",
          provider: "agy",
          cwd: "/home/u/Projects/demo-companion-app",
          projectId: "proj-demo-suite",
          projectName: "demo-suite",
          projectKey: "proj-demo-suite",
          projectCwd: "/home/u/Projects/demo-mobile-app",
          title: "Env Demo Suite",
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
              : qSid === "s-env-demo"
                ? { proj: "demo-suite", ws: "~/Projects/demo-companion-app" }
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
      const pendingSwitch = ex.selectSession("s-env-demo", "/home/u/Projects/demo-companion-app");
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(ex.state.envState.data, null);
      assert.equal(ex.state.envState.dataKey, null);
      assert.match(getEl("inspector-content").textContent, /demo-suite/);
      assert.equal(getEl("inspector-content").textContent.includes("agyremote"), false);

      releaseDeferredEnv?.();
      await pendingSwitch;
      await new Promise((r) => setTimeout(r, 25));
      assert.equal(ex.state.envState.dataKey, "s-env-demo:/home/u/Projects/demo-companion-app:agy");
      assert.match(getEl("inspector-content").textContent, /demo-suite/);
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
      await ex.selectSession("s-env-demo", "/home/u/Projects/demo-companion-app");
      await new Promise((r) => setTimeout(r, 25));
      assert.equal(ex.state.envState.data, null);
      assert.equal(ex.state.envState.dataKey, null);
      assert.equal(ex.state.envState.error, "env backend down");
      assert.match(getEl("inspector-content").textContent, /demo-suite/);
      assert.match(getEl("inspector-content").textContent, /Environment refresh failed: env backend down/);

      ex.switchInspectorTab("changes", { animate: false });
      forceFailEnv = false;
      ex.switchInspectorTab("environment", { animate: false });
      await new Promise((r) => setTimeout(r, 25));
      assert.equal(ex.state.envState.error, null);
      assert.equal(ex.state.envState.dataKey, "s-env-demo:/home/u/Projects/demo-companion-app:agy");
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

      // 25e. Environment quota bars render % used with matching green/amber/red fill classes
      ex.state.quotaState.data = {
        available: true,
        source: "agy /quota",
        buckets: [
          { label: "Gemini 5h", remainingPct: 20, resetLabel: "Resets in 2h", burnLabel: "$16.00" },
          { label: "Claude Weekly", remainingPct: 5, resetLabel: "Resets in 3d", burnLabel: "$45.00" },
        ],
      };
      ex.renderEnvironmentPane();
      const envInsp = getEl("inspector-content");
      const envText = envInsp.textContent;
      assert.match(envText, /80% used/);
      assert.match(envText, /95% used/);
      const quotaFills = envInsp.querySelectorAll(".progress-fill");
      assert.equal(quotaFills.length >= 2, true);
      const qSlice = quotaFills.slice(-2);
      assert.equal(qSlice[0].classList.contains("is-amber"), true);
      assert.equal(qSlice[0].style.width, "80%");
      assert.equal(qSlice[1].classList.contains("is-red"), true);
      assert.equal(qSlice[1].style.width, "95%");
      const envUsageNums = envInsp.querySelectorAll(".usage-num");
      assert.equal(envUsageNums.length >= 4, true);
      assert.equal(envUsageNums.every((n) => !n.classList.contains("mono") && n.classList.contains("tabular")), true);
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

    // OpenCode pill prefix stripping, #model-trigger #ui-tooltip metadata, and 2-line picker titles
    const lmModelId = "lmstudio/qwen4-35b-a3b-gsq-rco-abliterated-iq3_xxs";
    const lmModelName = "LM Studio / Qwen4 35B A3B GSQ-RCO Abliterated (IQ3_XXS)";
    const lmModelOpt = { options: [{ value: lmModelId, name: lmModelName }] };
    assert.equal(
      ex.formatOpenCodeModelPillLabel(lmModelId, lmModelOpt),
      "Qwen4 35B A3B GSQ-RCO Abliterated (IQ3_XXS)",
    );
    assert.equal(ex.formatOpenCodeModelDisplay(lmModelId, lmModelOpt), lmModelName);
    assert.equal(
      ex.formatOpenCodeModelPillLabel("openrouter/x-ai/grok-4", {
        options: [{ value: "openrouter/x-ai/grok-4", name: "Grok 4" }],
      }),
      "Grok 4",
    );
    assert.equal(ex.formatOpenCodeModelPillLabel("openrouter/x-ai/grok-4", null), "x-ai/grok-4");
    assert.equal(
      ex.formatOpenCodeModelPillLabel("lmstudio/empty", {
        options: [{ value: "lmstudio/empty", name: "LM Studio / " }],
      }),
      "LM Studio /",
    );
    assert.equal(ex.formatOpenCodeModelPillLabel("", null), "Select model");

    const origOcOpts = ocIdleSess.configOptions;
    const origOcModelId = ocIdleSess.activeModelId;
    ocIdleSess.configOptions = [
      {
        id: "model",
        category: "model",
        currentValue: lmModelId,
        options: [{ value: lmModelId, name: lmModelName }],
      },
    ];
    ocIdleSess.activeModelId = lmModelId;
    ex.syncComposerControls();
    assert.equal(getEl("model-trigger-label").textContent, "Qwen4 35B A3B GSQ-RCO Abliterated (IQ3_XXS)");
    const modelTriggerBtn = getEl("model-trigger");
    assert.equal(modelTriggerBtn.dataset.fullModelLabel, lmModelName);
    assert.equal(modelTriggerBtn.dataset.fullModelId, lmModelId);
    const tipData = ex.getModelTriggerTooltipData();
    assert.equal(tipData?.title, lmModelName);
    assert.equal(tipData?.meta, lmModelId);
    modelTriggerBtn.setAttribute("aria-expanded", "true");
    assert.equal(ex.getModelTriggerTooltipData(), null);
    modelTriggerBtn.setAttribute("aria-expanded", "false");
    const lmRowTitle = idleModelBox.querySelectorAll(".model-row-title")[0];
    assert.ok(lmRowTitle);
    assert.equal(lmRowTitle.classList.contains("truncate"), false);
    assert.equal(lmRowTitle.textContent, lmModelName);
    const lmSelectBtn = idleModelBox.querySelectorAll(".model-select-btn")[0];
    assert.equal(lmSelectBtn?.title, `${lmModelName}\n${lmModelId}`);
    ocIdleSess.configOptions = origOcOpts;
    ocIdleSess.activeModelId = origOcModelId;
    ex.syncComposerControls();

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

    // 29c. agy 1.5.31 parity: /usage slash command, family default effort, file:// # links, question tool args, multi-tool indicator, archive cleanup
    assert.equal(ex.FALLBACK_SLASH_COMMANDS.some((c) => c.name === "/usage"), true);

    const switchedClaude = ex.mergePendingModelPatch(
      { kind: "single", model: "gemini-4-neon", effort: "high", userMode: "default" },
      { model: "claude-opus-5-5" },
    );
    assert.equal(switchedClaude.model, "claude-opus-5-5");
    assert.equal(switchedClaude.effort, "low");

    const prevCats1531 = ex.state.providerCatalogs;
    try {
      ex.state.providerCatalogs = {
        agy: {
          configOptions:
            prevCats1531?.agy?.configOptions?.length
              ? prevCats1531.agy.configOptions
              : [{ id: "model", options: [{ value: "gemini-4-carbon", name: "Gemini 4 Carbon" }] }],
          modelDefaultEfforts: { "gemini-4-carbon": "low" },
        },
      };
      ex.state.activeChatId = "s-cat-default";
      ex.state.activeSession = { sessionId: "s-cat-default", provider: "agy", nodeId: "local", messages: [] };
      assert.equal(ex.getDefaultEffortForModelClient("gemini-4-carbon"), "low");
    } finally {
      ex.state.providerCatalogs = prevCats1531;
      ex.state.activeChatId = null;
      ex.state.activeSession = null;
    }

    assert.deepEqual(structuredClone(ex.parseFileHref("file:///home/u/c#/SKILL.md#L10-L20")), {
      fileTarget: "file:///home/u/c#/SKILL.md",
      startLine: 10,
      endLine: 20,
    });
    assert.deepEqual(structuredClone(ex.parseFileHref("file:///home/u/note#2.md")), {
      fileTarget: "file:///home/u/note#2.md",
      startLine: null,
      endLine: null,
    });
    assert.deepEqual(structuredClone(ex.parseFileHref("README.md#overview")), {
      fileTarget: "README.md",
      startLine: null,
      endLine: null,
    });

    const qCardWithArgs = ex.renderLiveQuestionCard({
      requestId: "q-args-1",
      questions: [{ key: "ok", question: "Proceed?", options: [] }],
      toolName: "mcp__github__create_issue",
      toolArgsText: '{"repo":"a/b"}',
    });
    const argsDet = qCardWithArgs.querySelectorAll(".question-tool-args")[0];
    assert.ok(argsDet);
    assert.equal(argsDet.querySelectorAll(".question-tool-args-summary")[0]?.textContent.includes("Show tool arguments"), true);
    assert.equal(argsDet.querySelectorAll(".question-tool-args-name")[0]?.textContent, "mcp__github__create_issue");
    assert.equal(argsDet.querySelectorAll(".question-tool-args-pre")[0]?.textContent, '{"repo":"a/b"}');

    const qCardPlain = ex.renderLiveQuestionCard({
      requestId: "q-args-2",
      questions: [{ key: "ok", question: "Proceed?", options: [] }],
    });
    assert.equal(qCardPlain.querySelectorAll(".question-tool-args").length, 0);

    assert.deepEqual(
      structuredClone(
        ex.deriveWorkingPhase({
          busy: true,
          messages: [
            {
              role: "assistant",
              blocks: [
                { type: "tool", name: "a", status: "pending" },
                { type: "tool", name: "b", status: "pending" },
              ],
            },
          ],
        }),
      ),
      { label: "Preparing tool calls", detail: "2 queued", kind: "tool" },
    );
    assert.deepEqual(
      structuredClone(
        ex.deriveWorkingPhase({
          busy: true,
          messages: [
            {
              role: "assistant",
              blocks: [
                { type: "tool", name: "a", status: "pending" },
                { type: "tool", name: "b", status: "in_progress" },
              ],
            },
          ],
        }),
      ),
      { label: "Running tools", detail: "2 active", kind: "tool" },
    );
    assert.deepEqual(
      structuredClone(
        ex.deriveWorkingPhase({
          busy: true,
          messages: [
            {
              role: "assistant",
              blocks: [
                {
                  type: "reads",
                  items: [
                    { file: "a.js", status: "in_progress" },
                    { file: "b.js", status: "in_progress" },
                  ],
                },
              ],
            },
          ],
        }),
      ),
      { label: "Exploring files", detail: "2 active", kind: "read" },
    );

    // Archive clears busy/attached/pending/queued UI state on list item, loadedCache, and activeSession
    const archSess = {
      sessionId: "s-arch-ui",
      title: "Busy Chat",
      busy: true,
      busyStartedAt: 12345,
      acpAttached: true,
      pendingPermissions: [{ requestId: "p1" }],
      pendingQuestions: [{ requestId: "q1" }],
      queuedMessages: [{ id: "m1", text: "queued" }],
      messages: [],
    };
    const prevList = ex.state.sessions;
    try {
      ex.state.sessions = [
        {
          sessionId: "s-arch-ui",
          title: "Busy Chat",
          busy: true,
          busyStartedAt: 12345,
          pendingPermissionCount: 1,
          pendingQuestionCount: 1,
        },
      ];
      ex.state.loadedCache.set("s-arch-ui", { ...archSess });
      ex.state.activeChatId = "s-arch-ui";
      ex.state.activeSession = archSess;
      ex.applyChatMetaEvent("s-arch-ui", { archived: true, archivedAt: "2026-12-15T10:00:00Z" });
      assert.equal(ex.state.sessions[0].archived, true);
      assert.equal(ex.state.sessions[0].busy, false);
      assert.equal(ex.state.sessions[0].busyStartedAt, null);
      assert.equal(ex.state.sessions[0].pendingPermissionCount, 0);
      assert.equal(ex.state.sessions[0].pendingQuestionCount, 0);
      const cachedArch = ex.state.loadedCache.get("s-arch-ui");
      assert.equal(cachedArch.busy, false);
      assert.equal(cachedArch.acpAttached, false);
      assert.equal(cachedArch.pendingPermissions.length, 0);
      assert.equal(cachedArch.pendingQuestions.length, 0);
      assert.equal(cachedArch.queuedMessages.length, 0);
      assert.equal(ex.state.activeSession.busy, false);
      assert.equal(ex.state.activeSession.acpAttached, false);
      assert.equal(ex.state.activeSession.pendingPermissions.length, 0);
      assert.equal(ex.state.activeSession.pendingQuestions.length, 0);
      assert.equal(ex.state.activeSession.queuedMessages.length, 0);
    } finally {
      ex.state.sessions = prevList;
      ex.state.loadedCache.delete("s-arch-ui");
      ex.state.activeChatId = null;
      ex.state.activeSession = null;
    }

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
        id: "proj-demo-suite",
        key: "proj-demo-suite",
        name: "demo-suite",
        cwd: "/home/u/Projects/demo-mobile-app",
        cwdExists: true,
        isTemp: false,
        workspacePaths: ["/home/u/Projects/demo-mobile-app", "/home/u/Projects/demo-companion-app"],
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
        name: "ci-runner",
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
      { path: "/home/u/Projects/demo-companion-app", label: "~/Projects/demo-companion-app" },
      { path: "/home/u/Projects/demo-extra-app", label: "~/Projects/demo-extra-app" },
      { path: "/tmp/stray-ws", label: "/tmp/stray-ws" },
    ];
    ex.renderWorkspaceFilterMenu();
    const wsDatalistVals = getEl("workspace-datalist")
      .querySelectorAll("option")
      .map((o) => o.value);
    assert.equal(wsDatalistVals.includes("/tmp/stray-ws"), false);
    assert.ok(wsDatalistVals.includes("~/Projects/DXoIP"));

    ex.openNewChatDraft();
    const mergedOpts = getEl("draft-project-list").querySelectorAll(".draft-project-option");
    const mergedNames = mergedOpts.map((c) => c.querySelectorAll(".menu-item-title")[0].textContent);
    const mergedPaths = mergedOpts.map((c) => c.querySelectorAll(".draft-project-row-sub")[0].textContent);
    assert.equal(mergedNames.includes("agyremote"), true);
    assert.equal(mergedNames.includes("demo-suite"), true);
    assert.equal(mergedNames.includes("ci-runner"), true);
    assert.equal(mergedNames.includes("general"), true);
    assert.equal(mergedNames.includes("Home (~)"), true);
    assert.equal(mergedNames.includes("DXoIP"), true);
    assert.equal(mergedNames.includes("demo-extra-app"), true);
    assert.equal(mergedNames.includes("agy-elicit-probe-e52EGv"), false);
    assert.equal(mergedNames.includes("legacy-no-flags"), false);
    assert.equal(mergedNames.includes("stray-ws"), false);
    assert.equal(mergedNames.includes("demo-companion-app"), false);
    const genOptIdx = mergedNames.indexOf("general");
    assert.equal(mergedPaths[genOptIdx], "~/general"); // ad-hoc ws:* must NOT display "+2" leaked dirs

    // Selecting ad-hoc ws:/home/u/general and sending prompt must NOT attach leaked secondary directories
    win.__fetchLog.length = 0;
    await ex.handleMenuSelection(draftProjMenuEl, mergedOpts[genOptIdx]);
    await ex.sendPromptText("hello general ws");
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
    assert.equal(mBtn.querySelectorAll(".msg-metrics-chevron").length, 1);
    assert.ok(mBtn.textContent.includes("4.2s"));
    assert.ok(mBtn.textContent.includes("TTFT 850ms"));
    assert.ok(mBtn.textContent.includes("20.3K tok"));
    assert.ok(mBtn.textContent.includes("280 out"));
    assert.ok(mBtn.textContent.includes("84 tok/s"));
    assert.equal(mFooter.querySelectorAll(".msg-metrics-detail").length, 0);
    mBtn.dispatchEvent({ type: "click" });
    assert.equal(mBtn.getAttribute("aria-expanded"), "true");
    const detailRow = mFooter.querySelectorAll(".msg-metrics-detail")[0];
    assert.ok(detailRow);
    assert.ok(detailRow.querySelectorAll(".msg-metric-cell").length >= 2);
    assert.ok(detailRow.textContent.includes("Cache 16K (80%)"));
    assert.ok(detailRow.textContent.includes("~$0.019"));
    // WAAPI animation toggles .msg-metrics-detail cleanly and waits before detaching
    const detailAnims = [];
    detailRow.offsetHeight = 42;
    detailRow.scrollHeight = 42;
    detailRow.animate = (frames, opts) => {
      const a = { frames, opts, onfinish: null, oncancel: null, cancel() {} };
      detailAnims.push(a);
      return a;
    };
    mBtn.dispatchEvent({ type: "click" });
    assert.equal(mBtn.getAttribute("aria-expanded"), "false");
    assert.equal(detailAnims.length, 1);
    assert.equal(mFooter.querySelectorAll(".msg-metrics-detail").length, 1);
    detailAnims[0].onfinish?.();
    assert.equal(mFooter.querySelectorAll(".msg-metrics-detail").length, 0);
    mBtn.dispatchEvent({ type: "click" });
    assert.equal(detailAnims.length, 2);
    assert.equal(mFooter.querySelectorAll(".msg-metrics-detail").length, 1);
    detailAnims[1].onfinish?.();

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
        geminiRoot: "C:\\Users\\dev\\.gemini\\antigravity-cli",
        brainRoot: "C:\\Users\\dev\\.gemini\\antigravity-cli\\brain",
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
    assert.ok(pcDiag.includes("C:\\Users\\dev\\.gemini\\antigravity-cli\\brain"));

    // 27. Multi-device Milestone 2 UI: device filters, inline spoke tags, New Chat / Create Folder device selectors, offline lock & acp_status isolation
    ex.state.localNodeLabel = "Linux";
    ex.state.nodeDefaults = {
      local: { label: "Linux", online: true, platform: "linux", defaultParentDir: "~/Projects", pathSep: "/" },
      pc: { label: "PC", online: true, platform: "win32", defaultParentDir: "C:\\Users\\dev\\Projects", pathSep: "\\" },
      mac: { label: "Mac", online: false, platform: "darwin", defaultParentDir: "~/Projects", pathSep: "/" },
    };
    ex.state.nodes = [
      {
        id: "pc",
        label: "PC",
        online: true,
        platform: "win32",
        arch: "x64",
        machineConfig: { agyBin: "agy", defaultCwd: "C:\\Users\\dev\\Projects", sandbox: true },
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
      { id: "pc-app", key: "node:pc:pc-app", nodeId: "pc", nodeLabel: "PC", nodeOnline: true, name: "app", cwd: "C:\\Users\\dev\\Projects\\app", workspacePaths: ["C:\\Users\\dev\\Projects\\app"], count: 2 },
      { id: "mac-app", key: "node:mac:mac-app", nodeId: "mac", nodeLabel: "Mac", nodeOnline: false, name: "mac-app", cwd: "/Users/dev/Projects/mac-app", workspacePaths: ["/Users/dev/Projects/mac-app"], count: 1 },
    ];
    ex.state.sessions = [
      { sessionId: "loc-1", provider: "agy", cwd: "/home/u/Projects/app", projectId: "loc-app", projectKey: "loc-app", projectName: "app", title: "Local Chat", updatedAt: "2026-12-01T12:00:00Z", busy: true },
      { sessionId: "pc-1", provider: "agy", nodeId: "pc", nodeLabel: "PC", nodeOnline: true, offline: false, cwd: "C:\\Users\\dev\\Projects\\app", projectId: "pc-app", projectKey: "node:pc:pc-app", projectName: "app", title: "PC Chat", updatedAt: "2026-12-01T11:00:00Z", busy: true },
      { sessionId: "mac-1", provider: "agy", nodeId: "mac", nodeLabel: "Mac", nodeOnline: false, offline: true, cwd: "/Users/dev/Projects/mac-app", projectId: "mac-app", projectKey: "node:mac:mac-app", projectName: "mac-app", title: "Mac Cached", updatedAt: "2026-12-01T10:00:00Z" },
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

    // New Chat composer popover renders #draft-project-device-chips, deduplicates by (nodeId, path), adapts search placeholder & smart custom path
    ex.openNewChatDraft();
    const draftChipsEl = getEl("draft-project-device-chips");
    assert.equal(draftChipsEl.hidden, false);
    const m2DraftOpts = getEl("draft-project-list").querySelectorAll(".draft-project-option");
    assert.equal(m2DraftOpts.length, 3);
    const offlineMacOpt = m2DraftOpts.find((c) => c.classList.contains("is-offline-node"));
    assert.ok(offlineMacOpt);
    assert.equal(offlineMacOpt.disabled, true);

    const draftSearchInp = getEl("draft-project-search");
    assert.ok(draftSearchInp);
    draftSearchInp.value = "nomatch-xyz";
    draftSearchInp.dispatchEvent({ type: "input" });
    assert.equal(getEl("draft-project-list").querySelectorAll(".draft-project-option").length, 0);
    draftSearchInp.value = "";
    draftSearchInp.dispatchEvent({ type: "input" });
    assert.equal(getEl("draft-project-list").querySelectorAll(".draft-project-option").length, 3);

    const pcChipBtn = draftChipsEl.querySelectorAll(".model-chip-btn").find((b) => b.dataset?.deviceFilter === "pc");
    assert.ok(pcChipBtn);
    pcChipBtn.dispatchEvent({ type: "click", stopPropagation() {} });
    assert.ok(draftSearchInp.placeholder.includes("C:\\"));
    draftSearchInp.value = "C:\\Users\\dev\\Projects\\custom";
    draftSearchInp.dispatchEvent({ type: "input" });
    const customPathOpt = getEl("draft-project-list").querySelectorAll(".draft-project-option").find((o) => o.dataset?.customPath === "1");
    assert.ok(customPathOpt);
    assert.match(customPathOpt.textContent, /Use folder "C:\\Users\\dev\\Projects\\custom"/);
    draftSearchInp.value = "";
    ex.state.draftDeviceFilter = "all";

    // Create folder dialog switches parent default dir & preview path separator cleanly when switching to PC
    ex.openCreateFolderDialog();
    assert.equal(getEl("create-folder-device-field").hidden, false);
    const cfDev = getEl("create-folder-device");
    cfDev.value = "pc";
    cfDev.dispatchEvent({ type: "change" });
    assert.equal(getEl("create-folder-parent").value, "C:\\Users\\dev\\Projects");
    assert.equal(getEl("create-folder-preview").textContent, "Path: C:\\Users\\dev\\Projects\\<folder-name>");

    // Active remote session preserves busy on local acp_status disconnect, and locks cleanly when spoke goes offline
    ex.state.draftNewChat = false;
    const remoteCached = {
      sessionId: "pc-1",
      provider: "agy",
      nodeId: "pc",
      nodeLabel: "PC",
      nodeOnline: true,
      offline: false,
      cwd: "C:\\Users\\dev\\Projects\\app",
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

    // Option A New Chat composer popover layout invariants
    const draftCss = fs.readFileSync(path.join(ROOT_DIR, "public/styles.css"), "utf8");
    assert.ok(draftCss.includes(".draft-project-trigger {"));
    assert.ok(draftCss.includes(".menu-popover.draft-project-popover {"));
    assert.ok(draftCss.includes(".draft-project-picker-list {"));
    assert.ok(draftCss.includes(".draft-project-option {"));
    assert.ok(draftCss.includes(".composer-pill-btn.is-unavailable,"));
    assert.ok(draftCss.includes('[focusgroup~="menu"] button:disabled {'));
    const offlineBannerRule = draftCss.match(/\.offline-spoke-banner\s*\{([^}]*)\}/);
    assert.ok(offlineBannerRule);
    assert.match(offlineBannerRule[1], /max-width:\s*760px;/);
    assert.match(offlineBannerRule[1], /margin:\s*0 auto 8px;/);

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
      { id: "proj-pc-nooc", key: "node:pc:proj-pc", name: "winproj", cwd: "C:\\Users\\dev\\proj", nodeId: "pc", nodeLabel: "PC", nodeOnline: true, chatCount: 1 },
    ];
    ex.state.draftDeviceFilter = "all";
    ex.openNewChatDraft();
    ex.state.draftProvider = "opencode";
    ex.syncComposerControls();
    const ocGateDraftOpts = getEl("draft-project-list").querySelectorAll(".draft-project-option");
    const pcDraftOpt = ocGateDraftOpts.find((c) => c.textContent.includes("winproj"));
    const localDraftOpt = ocGateDraftOpts.find((c) => c.textContent.includes("localproj"));
    assert.equal(localDraftOpt?.disabled, false);
    assert.equal(pcDraftOpt?.disabled, true);
    assert.match(pcDraftOpt?.textContent || "", /No OpenCode/);
    const ocDraftDeviceBtns = getEl("draft-project-device-chips").querySelectorAll(".model-chip-btn");
    const ocDraftPcBtn = ocDraftDeviceBtns.find((b) => b.dataset?.deviceFilter === "pc");
    assert.ok(ocDraftPcBtn);
    ocDraftPcBtn.dispatchEvent({ type: "click", stopPropagation() {} });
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
    assert.equal(ex.termCacheKey("pc", "C:\\Users\\dev\\app"), "pc:C:\\Users\\dev\\app");
    assert.equal(ex.contractPath("C:\\Users\\dev\\Projects\\app", "pc"), "~\\Projects\\app");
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
        machineConfig: { defaultCwd: "C:\\Users\\dev" },
      },
    ];
    ex.state.activeChatId = "pc-unassigned";
    ex.state.activeSession = { sessionId: "pc-unassigned", nodeId: "pc", cwd: "", messages: [] };
    assert.equal(ex.getActiveTerminalCwd(), "C:\\Users\\dev");
    ex.state.activeInspectorTab = "terminal";
    ex.renderTerminalPane();
    const remoteTerm = ex.state.terminalsByCwd.get("pc:C:\\Users\\dev");
    assert.ok(remoteTerm && remoteTerm.ws);
    assert.ok(remoteTerm.ws.url.includes("nodeId=pc"));
    assert.ok(remoteTerm.ws.url.includes("nodes=1"));
    remoteTerm.ws.emitMessage({ type: "ready", cwd: "C:\\Users\\dev\\Projects", backend: "conpty-py", cols: 80, rows: 24 });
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
      machineConfig: { defaultCwd: "C:\\Users\\dev" },
    });
    assert.ok(inspectorContent.textContent.includes("PC is offline"));

    // Revoking node purges its cached terminals
    assert.ok(ex.state.terminalsByCwd.has("pc:C:\\Users\\dev"));
    fakeWs.emitMessage({ type: "node_status", nodeId: "pc", revoked: true });
    assert.equal(ex.state.terminalsByCwd.has("pc:C:\\Users\\dev"), false);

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
        machineConfig: { defaultCwd: "C:\\Users\\dev", opencodeEnabled: true },
      },
    ];
    ex.state.nodeDefaults = {
      pc: { label: "Windows PC", online: true, platform: "win32", pathSep: "\\", defaultParentDir: "C:\\Users\\dev\\Projects" },
    };
    const pcOrigin = {
      sessionId: "pc-orig-1",
      nodeId: "pc",
      nodeLabel: "Windows PC",
      nodeOnline: true,
      offline: false,
      provider: "agy",
      cwd: "C:\\Users\\dev\\proj",
      projectKey: "pc:C:\\Users\\dev\\proj",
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
    ex.state.treeCache.set(ex.treeCacheKey("pc", "C:\\Users\\dev\\proj"), {
      sessionId: "pc-orig-1-fork",
      nodes: [{ type: "file", path: "src/main.js", source: "workspace" }],
    });
    await ex.openFilePickerDialog();
    const pickerBtns = Array.from(getEl("file-picker-list").querySelectorAll("button"));
    assert.equal(pickerBtns.length, 1);
    await pickerBtns[0].dispatchEvent({ type: "click" });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(ex.state.attachments[0]?.path, "C:\\Users\\dev\\proj\\src\\main.js");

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

    // 31. Universal Google Sans typography, Material SVG sprite & Settings nav, and redesigned Devices interactions
    assert.match(stylesCss, /\bkbd\s*\{\s*font-family:\s*var\(--font-sans\);/);
    for (const sansSel of [
      ".kbd-trigger-btn",
      ".chat-provider-tag",
      ".msg-metric-item",
      ".msg-metrics-detail",
      ".tool-detail-label",
      ".provider-switch-meta",
      ".file-external-badge",
      ".slash-cmd",
      ".chip.is-command",
      ".model-row-sub",
      ".changes-branch-pill",
      ".changes-file-dir",
      ".changes-status-badge",
      ".changes-all-path",
      ".term-dims",
      ".term-touch-key",
      ".swarm-playback-banner-label",
      ".swarm-agent-pill",
      ".swarm-seq",
      ".swarm-brief-tag",
      ".swarm-mention",
      ".swarm-graph-edge-pill-text",
      ".swarm-graph-node-label",
      ".swarm-graph-node-count",
      ".swarm-playback-status",
      ".kbd-hint-btn",
      ".cmd-palette-kbd",
      ".cmd-palette-footer kbd",
      ".ui-tooltip-kbd",
      ".ui-tooltip-path",
      ".device-card-meta",
      ".device-card-badges",
    ]) {
      const escaped = sansSel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const block = new RegExp(`${escaped}\\s*\\{[\\s\\S]*?\\}`).exec(stylesCss)?.[0] || "";
      assert.ok(block.includes("font-family: var(--font-sans);"), `${sansSel} should use Google Sans`);
      assert.equal(block.includes("var(--font-mono)"), false, `${sansSel} must not use var(--font-mono)`);
    }
    const usageNumCssRule = /\.usage-num\s*\{[\s\S]*?\}/.exec(stylesCss)?.[0] || "";
    assert.ok(usageNumCssRule.includes("font-family: var(--font-sans);"));

    for (const symId of ["ms-tune", "ms-devices", "ms-hub", "ms-laptop", "ms-desktop", "ms-cloud-sync", "ms-more-vert"]) {
      assert.ok(html.includes(`id="${symId}"`), `expected inline Material SVG symbol #${symId}`);
    }
    assert.ok(html.includes('id="device-item-menu" class="menu-popover device-action-menu" popover="auto"'));
    assert.ok(html.includes('href="#ms-devices"'));

    ex.state.localNodeLabel = "Workstation";
    ex.state.nodes = [
      {
        id: "pc",
        label: "Windows",
        online: true,
        platform: "win32",
        arch: "x64",
        appVersion: "0.3.36",
        gitSha: "abc1234",
        capabilities: { autoUpdate: true, customizationsSync: true, lockMachineConfig: false },
        machineConfig: { agyBin: "agy", opencodeEnabled: true, sandbox: false },
      },
      {
        id: "mac",
        label: "MacBook",
        online: false,
        platform: "darwin",
        arch: "arm64",
        lastSeenAt: new Date(Date.now() - 3600_000).toISOString(),
        capabilities: { lockMachineConfig: true },
        machineConfig: { agyBin: "agy" },
      },
    ];
    ex.state.openDeviceConfigIds.clear();
    ex.state.editingDeviceLabelId = null;
    ex.state.pendingRevokeDeviceId = null;
    ex.renderDevicesPanel();

    assert.equal(getEl("devices-hub-summary").textContent, "1 of 2 online");
    assert.equal(getEl("devices-spokes-count").textContent, "2");
    assert.equal(getEl("devices-list").querySelectorAll(".device-label-input").length, 0);
    assert.equal(getEl("devices-list").querySelectorAll(".device-name-text")[0].textContent, "Windows");
    assert.equal(getEl("devices-list").querySelectorAll(".device-avatar").length, 2);

    // Inline rename: open -> Escape cancels cleanly -> reopen & save dispatches PATCH /api/nodes/pc
    const winCard = () =>
      getEl("devices-list").querySelectorAll(".device-card").find((c) => c.dataset.nodeId === "pc");
    winCard().querySelectorAll(".device-rename-trigger")[0].dispatchEvent({ type: "click" });
    let renameInp = winCard().querySelectorAll(".device-label-input")[0];
    assert.ok(renameInp);
    renameInp.dispatchEvent({ type: "keydown", key: "Escape", preventDefault() {}, stopPropagation() {} });
    assert.equal(winCard().querySelectorAll(".device-label-input").length, 0);

    win.__fetchLog.length = 0;
    winCard().querySelectorAll(".device-rename-trigger")[0].dispatchEvent({ type: "click" });
    renameInp = winCard().querySelectorAll(".device-label-input")[0];
    renameInp.value = "Gaming PC";
    renameInp.dispatchEvent({ type: "input" });
    winCard().querySelectorAll(".device-rename-save")[0].dispatchEvent({ type: "click" });
    await new Promise((r) => setTimeout(r, 15));
    assert.ok(win.__fetchLog.some((f) => f.url === "/api/nodes/pc" && f.method === "PATCH"));
    assert.equal(winCard().querySelectorAll(".device-name-text")[0].textContent, "Gaming PC");

    // Machine config details expansion (wired with wireAnimatedDetails) & .ui-switch controls survive live re-renders
    const mcEl = winCard().querySelectorAll(".device-machine-config")[0];
    assert.equal(mcEl.open, false);
    assert.equal(typeof mcEl._setExpanded, "function");
    assert.equal(typeof mcEl._cancelAnimation, "function");
    assert.equal(mcEl.querySelectorAll(".ui-switch").length, 2);
    mcEl.open = true;
    mcEl.dispatchEvent({ type: "toggle" });
    ex.renderDevicesPanel();
    assert.equal(winCard().querySelectorAll(".device-machine-config")[0].open, true);

    // Overflow menu -> Revoke opens inline two-step confirmation without deleting until confirmed
    win.__fetchLog.length = 0;
    const moreBtn = winCard().querySelectorAll(".device-more-btn")[0];
    moreBtn.dispatchEvent({ type: "click", stopPropagation() {} });
    assert.equal(moreBtn.getAttribute("aria-expanded"), "true");
    assert.equal(getEl("device-item-menu").matches(":popover-open"), true);
    getEl("device-menu-revoke").dispatchEvent({ type: "click" });
    assert.equal(winCard().querySelectorAll(".device-revoke-confirm").length, 1);
    assert.equal(winCard().querySelectorAll(".device-revoke-preserve-row").length, 1);
    assert.equal(win.__fetchLog.some((f) => f.method === "DELETE"), false);
    winCard().querySelectorAll(".device-revoke-confirm-btn")[0].dispatchEvent({ type: "click" });
    await new Promise((r) => setTimeout(r, 15));
    assert.ok(win.__fetchLog.some((f) => f.url === "/api/nodes/pc?preserveUsage=1" && f.method === "DELETE"));
    assert.equal(ex.state.nodes.some((n) => n.id === "pc"), false);
    assert.equal(getEl("devices-spokes-count").textContent, "1");

    // 29b. agy CLI auto-update settings, live agy_cli_update_status WS handling, and Devices panel Update agy controls
    const agySel = getEl("set-agy-auto-update");
    assert.ok(agySel);
    agySel.value = "12";
    agySel.dispatchEvent({ type: "change", target: agySel });
    assert.equal(ex.state.settings.agyAutoUpdateIntervalHours, 12);

    win.__fetchLog.length = 0;
    getEl("btn-check-agy-update").dispatchEvent({ type: "click" });
    await new Promise((r) => setTimeout(r, 15));
    assert.ok(win.__fetchLog.some((f) => f.url === "/api/acp/agy-update" && f.method === "POST"));

    fakeWs.emitMessage({
      type: "agy_cli_update_status",
      agyCliUpdate: {
        status: "updated",
        enabled: true,
        intervalHours: 12,
        locked: false,
        envDisabled: false,
        runningVersion: "1.5.31",
        diskVersion: "1.5.31",
        latestVersion: "1.5.31",
        updatedTo: "1.5.31",
        updateAvailable: false,
      },
    });
    assert.equal(ex.state.agyCliUpdate?.status, "updated");
    assert.match(getEl("agy-update-action-desc").textContent, /Updated to v1\.5\.31/);
    assert.equal(getEl("btn-check-agy-update").disabled, false);

    ex.state.nodes = [
      {
        id: "spoke-agy",
        label: "LinuxBox",
        online: true,
        platform: "linux",
        arch: "x64",
        capabilities: { autoUpdate: false, agyCliUpdate: true, lockMachineConfig: false },
        agyCliUpdateStatus: { status: "idle", updateAvailable: true, latestVersion: "1.5.31", diskVersion: "1.5.30" },
        machineConfig: { agyBin: "agy" },
      },
    ];
    ex.renderDevicesPanel();
    const spokeCard = getEl("devices-list").querySelectorAll(".device-card").find((c) => c.dataset.nodeId === "spoke-agy");
    assert.ok(spokeCard);
    assert.ok(spokeCard.querySelectorAll(".device-cap-tag").some((b) => /1\.5\.31 available/.test(b.textContent)));
    const actionsWrap = spokeCard.querySelector(".device-card-actions");
    assert.ok(actionsWrap);
    const updAgyBtn = actionsWrap.querySelectorAll("button").find((b) => /Update agy/.test(b.textContent));
    assert.ok(updAgyBtn);
    win.__fetchLog.length = 0;
    updAgyBtn.dispatchEvent({ type: "click" });
    await new Promise((r) => setTimeout(r, 15));
    assert.ok(win.__fetchLog.some((f) => f.url === "/api/nodes/spoke-agy/agy-update" && f.method === "POST"));

    // 30. Chat Markdown LaTeX MathML rendering, false-positive currency/shell guards, table pipes, and copy button
    const mathHost = win.document.createElement("div");
    const richMathMd = [
      "Let $a^2 + b^2 = c^2$ and \\(E = mc^2\\) hold.",
      "",
      "Price is $12.50 out of $100.00 (save \\$5) using $HOME and $PATH, while `$x + y$` stays code.",
      "",
      "Intro before block:",
      "$$",
      "x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}",
      "$$",
      "",
      "\\[",
      "\\sum_{i=1}^n i = \\frac{n(n+1)}{2}",
      "\\]",
      "",
      "```math",
      "\\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix}",
      "```",
      "",
      "```latex",
      "\\frac{1}{2}",
      "```",
      "",
      "\\begin{equation}",
      "f(x) = \\int_0^x t\\,dt",
      "\\end{equation}",
      "",
      "| Expr | Meaning |",
      "| --- | --- |",
      "| $|x|$ | abs |",
    ].join("\n");
    mathHost.appendChild(ex.renderMarkdownToFragment(richMathMd));

    const inlineMaths = mathHost.querySelectorAll(".md-math-inline");
    assert.equal(inlineMaths.length, 3); // a^2+b^2=c^2, E=mc^2, |x|
    assert.equal(inlineMaths[0].querySelectorAll("math")[0].namespaceURI, "http://www.w3.org/1998/Math/MathML");
    assert.equal(inlineMaths[0].querySelectorAll("math")[0].getAttribute("display"), "inline");

    const blockMaths = mathHost.querySelectorAll(".md-math-block");
    assert.equal(blockMaths.length, 4); // $$, \[, ```math, \begin{equation}
    assert.equal(blockMaths[0].querySelectorAll("math")[0].getAttribute("display"), "block");

    // Copy button on block math copies raw LaTeX
    const prevCopiedCount = copiedTexts.length;
    blockMaths[0].querySelectorAll(".md-math-copy-btn")[0].dispatchEvent({ type: "click" });
    assert.equal(copiedTexts[prevCopiedCount], "x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}");

    // Currency, escaped \$, shell vars, and backtick code / ```latex block remain uncorrupted
    const codeBlocks = mathHost.querySelectorAll(".code-block");
    assert.equal(codeBlocks.length, 1);
    assert.ok(codeBlocks[0].textContent.includes("\\frac{1}{2}"));
    assert.ok(mathHost.textContent.includes("$12.50 out of $100.00 (save $5) using $HOME and $PATH"));
    assert.equal(mathHost.querySelectorAll("code").some((c) => c.textContent === "$x + y$"), true);

    // Table cell with $|x|$ stays two columns instead of splitting on inner pipe
    const tdCells = mathHost.querySelectorAll("td");
    assert.equal(tdCells.length, 2);
    assert.equal(tdCells[1].textContent, "abs");

    // Mid-stream unclosed $$ does not emit a broken math block
    const streamHost = win.document.createElement("div");
    streamHost.appendChild(ex.renderMarkdownToFragment("Streaming:\n$$\n\\frac{a}{b"));
    assert.equal(streamHost.querySelectorAll(".md-math-block").length, 0);

    // 29. v0.4.1 CSS invariants & ordered list / brand icon / animated details / provider filter / project candidate regressions
    // Only .term-underline may carry text-decoration: underline in styles.css
    const underlineMatches = [...stylesCss.matchAll(/([^{}]+)\{[^{}]*text-decoration\s*:\s*underline/g)].map((m) =>
      m[1].trim(),
    );
    assert.deepEqual(underlineMatches, [".term-underline"]);

    // Cross-browser Safari .ui-select styling sits outside @supports (appearance: base-select)
    const beforeBaseSelect = stylesCss.split("@supports (appearance: base-select)")[0] || "";
    assert.match(beforeBaseSelect, /\.ui-select\s*\{[^}]*-webkit-appearance:\s*none;/);
    assert.match(beforeBaseSelect, /\.ui-select\s*\{[^}]*cursor:\s*default;/);

    // Loose ordered lists stay in one <ol> and explicit start !== 1 sets ol.start
    const looseListHost = win.document.createElement("div");
    looseListHost.appendChild(ex.renderMarkdownToFragment("1. Alpha\n\n2. Beta\n\n3. Gamma"));
    const looseOls = looseListHost.querySelectorAll("ol");
    assert.equal(looseOls.length, 1);
    assert.equal(looseOls[0].querySelectorAll("li").length, 3);

    const resumedListHost = win.document.createElement("div");
    resumedListHost.appendChild(ex.renderMarkdownToFragment("Intro paragraph\n\n4. Fourth\n5. Fifth"));
    const resumedOls = resumedListHost.querySelectorAll("ol");
    assert.equal(resumedOls.length, 1);
    assert.equal(resumedOls[0].start, 4);

    // getModelBrand returns gemini for Gemini & native orchestrator presets, claude for Claude, and null for removed/OpenCode models
    assert.equal(ex.getModelBrand("gemini-3.1-pro"), "gemini");
    assert.equal(ex.getModelBrand("Gemini 4 Neon"), "gemini");
    assert.equal(ex.getModelBrand("claude-sonnet-4-6-high"), "claude");
    assert.equal(ex.getModelBrand("gemini-pro-orchestrator"), "gemini");
    assert.equal(ex.getModelBrand("gemini-pro-orchestrator-neon"), "gemini");
    assert.equal(ex.getModelBrand("Orchestrator (Neon)"), "gemini");
    assert.equal(ex.getModelBrand("Orchestrator (Custom)"), null);
    assert.equal(ex.getModelBrand("orchestrator"), null);
    assert.equal(ex.getModelBrand("claude-3-5-sonnet", { provider: "opencode" }), null);

    // isMissingRoute404 distinguishes missing routes from entity-level 404 errors
    assert.equal(ex.isMissingRoute404({ status: 404, message: "Unknown API route: POST /api/x" }), true);
    assert.equal(ex.isMissingRoute404({ status: 404, message: "Not Found" }), true);
    assert.equal(ex.isMissingRoute404({ status: 404, message: "Directory not found: ~/x" }), false);
    assert.equal(ex.isMissingRoute404({ status: 404, message: "Project not found: p1" }), false);

    // wireAnimatedDetails animates open/close via WAAPI and ignores interactive buttons in <summary>
    const det = win.document.createElement("details");
    det.open = false;
    det.offsetHeight = 28;
    det.scrollHeight = 140;
    const sum = win.document.createElement("summary");
    sum.offsetHeight = 28;
    const innerBtn = win.document.createElement("button");
    sum.appendChild(innerBtn);
    det.appendChild(sum);
    let hydCalls = 0;
    const animCalls = [];
    det.animate = (frames, opts) => {
      const a = {
        frames,
        opts,
        cancelled: false,
        cancel() { this.cancelled = true; },
        onfinish: null,
        oncancel: null,
      };
      animCalls.push(a);
      return a;
    };
    ex.wireAnimatedDetails(det, {
      hydrate: () => {
        hydCalls += 1;
        const body = win.document.createElement("div");
        det.appendChild(body);
      },
    });
    // Clicking nested button in summary does NOT toggle or animate details
    let defPreventedBtn = false;
    sum.dispatchEvent({ type: "click", target: innerBtn, preventDefault() { defPreventedBtn = true; } });
    assert.equal(defPreventedBtn, false);
    assert.equal(det.open, false);

    // Clicking summary animates open and hydrates body
    sum.dispatchEvent({ type: "click", target: sum, preventDefault() {} });
    assert.equal(hydCalls, 1);
    assert.equal(det.open, true);
    assert.equal(animCalls.length, 1);
    animCalls[0].onfinish?.();
    assert.equal(det.style.overflow, "");

    // Clicking summary again animates close and clears .is-closing on finish
    det.offsetHeight = 140;
    sum.dispatchEvent({ type: "click", target: sum, preventDefault() {} });
    assert.equal(det.classList.contains("is-closing"), true);
    assert.equal(det.open, true);
    animCalls[1].onfinish?.();
    assert.equal(det.open, false);
    assert.equal(det.classList.contains("is-closing"), false);

    // Expand Thinking switch stays enabled under low and normal verbosity
    const expThinkEl = getEl("set-expand-thinking");
    ex.state.settings.traceVerbosity = "low";
    ex.syncSettingsUIFromState();
    assert.equal(expThinkEl.disabled, false);
    ex.state.settings.traceVerbosity = "normal";
    ex.syncSettingsUIFromState();
    assert.equal(expThinkEl.disabled, false);

    // Per-device OpenCode filter grays out & disables #filter-provider-opencode when selected device lacks OpenCode
    const prevNodesPf = ex.state.nodes;
    const prevDevPf = ex.state.deviceFilter;
    const prevProvPf = ex.state.providerFilter;
    const prevSessPf = ex.state.sessions;
    ex.state.nodes = [
      { id: "win-pc", label: "WinPC", online: true, capabilities: {}, machineConfig: { opencodeEnabled: false, opencodeDetected: false } },
    ];
    ex.state.sessions = [
      { sessionId: "s-oc-hub", nodeId: "local", provider: "opencode", cwd: "/home/u/proj", updatedAt: "2026-12-01T10:00:00Z", archived: false },
      { sessionId: "s-agy-win", nodeId: "win-pc", provider: "agy", cwd: "C:\\Users\\u\\proj", updatedAt: "2026-12-01T10:00:00Z", archived: false },
    ];
    ex.state.deviceFilter = "win-pc";
    ex.state.providerFilter = "opencode";
    ex.syncProviderFilterUI();
    assert.equal(ex.state.providerFilter, "all");
    assert.equal(getEl("filter-provider-opencode").disabled, true);
    assert.equal(getEl("filter-provider-opencode").classList.contains("is-unavailable"), true);
    ex.state.deviceFilter = "all";
    ex.syncProviderFilterUI();
    assert.equal(getEl("filter-provider-opencode").disabled, false);
    assert.equal(getEl("filter-provider-opencode").classList.contains("is-unavailable"), false);
    ex.state.nodes = prevNodesPf;
    ex.state.deviceFilter = prevDevPf;
    ex.state.providerFilter = prevProvPf;
    ex.state.sessions = prevSessPf;

    // buildProjectCandidatesForNode filters sentinel/temp/missing-ws projects, keeps multiple distinct SQL projects sharing a folder, and deduplicates non-SQL entries at that path
    const prevProjsCand = ex.state.projects;
    ex.state.projects = [
      { id: "outside-of-project", key: "outside-of-project", name: "outside-of-project", nodeId: "local", cwd: "/home/u/Projects/outside-of-project" },
      { id: "default-cli-project", key: "default-cli-project", name: "default-cli-project", nodeId: "local", cwd: "/tmp/default-cli-project" },
      { id: "p-temp", key: "p-temp", name: "Temp", nodeId: "local", cwd: "/tmp/x", isTemp: true },
      { id: "proj-gen", key: "proj-gen", name: "general", nodeId: "local", cwd: "", cwdExists: false },
      { id: "", key: "ws:/home/u/missing-dir", name: "missing-dir", nodeId: "local", cwd: "/home/u/missing-dir", cwdExists: false },
      { id: "p-real-1", key: "p-real-1", name: "RealApp", nodeId: "local", cwd: "/home/u/code/app" },
      { id: "p-real-2", key: "p-real-2", name: "RealAppAlt", nodeId: "local", cwd: "/home/u/code/app/" },
      { id: "", key: "ws:/home/u/code/app/", name: "app", nodeId: "local", cwd: "/home/u/code/app/" },
    ];
    const filteredCands = ex.buildProjectCandidatesForNode("local");
    assert.equal(filteredCands.some((c) => c.id === "outside-of-project" || c.id === "default-cli-project" || c.id === "p-temp"), false);
    assert.equal(filteredCands.some((c) => c.id === "proj-gen" && c.name === "general"), true);
    assert.equal(filteredCands.some((c) => c.key === "ws:/home/u/missing-dir"), false);
    assert.equal(filteredCands.some((c) => c.key === "ws:/home/u/code/app/"), false);
    assert.equal(filteredCands.filter((c) => c.cwd.startsWith("/home/u/code/app")).length, 2);
    assert.equal(
      ex.isSameDraftProject(
        { id: "p-real-1", key: "p-real-1", nodeId: "local", cwd: "/home/u/code/app" },
        { id: "p-real-2", key: "p-real-2", nodeId: "local", cwd: "/home/u/code/app" },
      ),
      false,
    );
    ex.state.projects = prevProjsCand;

    // renderChecklistCard expands/collapses Turn Plan items with WAAPI animation via animateCollapsiblePanel
    const origDocCreate = win.document.createElement;
    const checklistAnims = [];
    win.document.createElement = (tag) => {
      const node = origDocCreate(tag);
      node.offsetHeight = 68;
      node.scrollHeight = 68;
      node.animate = (frames, opts) => {
        const a = { frames, opts, onfinish: null, oncancel: null, cancel() {} };
        checklistAnims.push(a);
        return a;
      };
      return node;
    };
    try {
      const planCard = ex.renderChecklistCard(
        {
          title: "Turn Plan",
          steps: [
            { title: "Step 1", status: "done" },
            { title: "Step 2", status: "in_progress" },
          ],
        },
        { key: "k-plan-anim", defaultExpanded: false },
      );
      assert.equal(planCard.querySelectorAll(".checklist-items").length, 0);
      const planBtn = planCard.querySelectorAll(".checklist-mini-btn")[0];
      planBtn.dispatchEvent({ type: "click", stopPropagation() {} });
      assert.equal(checklistAnims.length, 1);
      assert.equal(planCard.querySelectorAll(".checklist-items").length, 1);
      checklistAnims[0].onfinish?.();
      planBtn.dispatchEvent({ type: "click", stopPropagation() {} });
      assert.equal(checklistAnims.length, 2);
      assert.equal(planCard.querySelectorAll(".checklist-items").length, 1);
      checklistAnims[1].onfinish?.();
      assert.equal(planCard.querySelectorAll(".checklist-items").length, 0);
    } finally {
      win.document.createElement = origDocCreate;
    }

    // beginBottomScrollAnchor pulls #message-scroll down on open near bottom, clamps tall cards, and pushes up on close
    const scrollBox = getEl("message-scroll");
    const prevScrollH = scrollBox.scrollHeight;
    const prevClientH = scrollBox.clientHeight;
    const prevScrollTop = scrollBox.scrollTop;
    const anchorTarget = win.document.createElement("div");
    anchorTarget.getBoundingClientRect = () => ({ top: 320, left: 0, right: 100, bottom: 356, width: 100, height: 36 });
    scrollBox.appendChild(anchorTarget);
    scrollBox.scrollHeight = 1000;
    scrollBox.clientHeight = 400;
    scrollBox.scrollTop = 595; // distBefore = 5 <= 48
    const anchor = ex.beginBottomScrollAnchor(anchorTarget);
    scrollBox.scrollHeight = 1120;
    const stopAnchorOpen = anchor.track(null, "open");
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(scrollBox.scrollTop, 715); // 1120 - 400 - 5
    stopAnchorOpen(true);
    scrollBox.scrollHeight = 1000;
    anchor.snap("close");
    assert.equal(scrollBox.scrollTop, 595);

    // Tall section whose top is near viewport top clamps instead of scrolling header out of view
    anchorTarget.getBoundingClientRect = () => ({ top: 40, left: 0, right: 100, bottom: 380, width: 100, height: 340 });
    const tallAnchor = ex.beginBottomScrollAnchor(anchorTarget);
    scrollBox.scrollHeight = 1400;
    tallAnchor.snap("open");
    assert.equal(scrollBox.scrollTop, 619); // 595 + 40 - 16
    anchorTarget.remove();
    scrollBox.scrollHeight = prevScrollH;
    scrollBox.clientHeight = prevClientH;
    scrollBox.scrollTop = prevScrollTop;

    // toggleArchiveSession runs upward-compression WAAPI, defers renderChatList while animating, and cancels on error
    const prevSessionsArch = ex.state.sessions;
    ex.state.sessions = [
      { sessionId: "arch-ok", cwd: "/home/u/proj-arch", title: "Arch OK", updatedAt: "2026-12-01T10:00:00Z", archived: false },
      { sessionId: "arch-fail", cwd: "/home/u/proj-arch", title: "Arch Fail", updatedAt: "2026-12-01T09:00:00Z", archived: false },
    ];
    ex.renderChatList();
    const archWraps = getEl("chat-list").querySelectorAll(".chat-item-wrap");
    assert.equal(archWraps.length, 2);
    const archAnims = [];
    for (const w of archWraps) {
      w.offsetHeight = 36;
      w.scrollHeight = 36;
      w.animate = (frames, opts) => {
        let resolveFin;
        const finished = new Promise((r) => { resolveFin = r; });
        const a = {
          sid: w.dataset.sessionId,
          frames,
          opts,
          finished,
          cancelled: false,
          onfinish: null,
          oncancel: null,
          finish() { resolveFin(); this.onfinish?.(); },
          cancel() { this.cancelled = true; resolveFin(); this.oncancel?.(); },
        };
        archAnims.push(a);
        return a;
      };
    }
    const okArchP = ex.toggleArchiveSession(ex.state.sessions[0]);
    assert.equal(ex.state.animatingArchiveIds.has("arch-ok"), true);
    assert.equal(archAnims.length, 1);
    assert.equal(archAnims[0].frames[1].transform, "translateY(-4px)");
    archAnims[0].finish();
    await okArchP;
    assert.equal(ex.state.animatingArchiveIds.has("arch-ok"), false);

    // HTTP failure cancels archive animation cleanly and unlocks session
    ex.renderChatList();
    const failWrap = getEl("chat-list").querySelectorAll(".chat-item-wrap").find((w) => w.dataset.sessionId === "arch-fail");
    assert.ok(failWrap);
    failWrap.offsetHeight = 36;
    failWrap.scrollHeight = 36;
    failWrap.animate = (frames, opts) => {
      let resolveFin;
      const finished = new Promise((r) => { resolveFin = r; });
      const a = {
        sid: "arch-fail",
        frames,
        opts,
        finished,
        cancelled: false,
        onfinish: null,
        oncancel: null,
        cancel() { this.cancelled = true; resolveFin(); this.oncancel?.(); },
      };
      archAnims.push(a);
      return a;
    };
    await ex.toggleArchiveSession(ex.state.sessions.find((s) => s.sessionId === "arch-fail"));
    assert.equal(archAnims[1].cancelled, true);
    assert.equal(ex.state.animatingArchiveIds.has("arch-fail"), false);
    ex.state.sessions = prevSessionsArch;
    ex.renderChatList();

    // Arbitrary file attachments: #attach-image-input allows multiple files of any type, attachLocalFile handles text/binary/image & > 6 MiB rejection
    assert.match(html, /<input id="attach-image-input" type="file" multiple hidden>/);
    assert.equal(/<input id="attach-image-input"[^>]*\baccept=/i.test(html), false);
    ex.state.attachments = [];
    const logAtt = await ex.attachLocalFile({
      name: "app.log",
      type: "text/plain",
      size: 12,
      arrayBuffer: async () => new TextEncoder().encode("line1\nline2\n").buffer,
    });
    assert.equal(logAtt?.kind, "file");
    assert.equal(logAtt?.text, "line1\nline2\n");

    const pdfAtt = await ex.attachLocalFile({
      name: "report.pdf",
      type: "application/pdf",
      size: 6,
      arrayBuffer: async () => new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x00, 0x01]).buffer,
    });
    assert.equal(pdfAtt?.kind, "file");
    assert.equal(typeof pdfAtt?.data, "string");
    assert.equal(pdfAtt?.text, undefined);

    const pngAtt = await ex.attachLocalFile({
      name: "shot.png",
      type: "image/png",
      size: 4,
      arrayBuffer: async () => new Uint8Array([137, 80, 78, 71]).buffer,
    });
    assert.equal(pngAtt?.kind, "image");
    assert.equal(ex.state.attachments.length, 3);
    assert.equal(getEl("attachment-chips").querySelectorAll(".chip-icon").length, 2);
    assert.equal(getEl("attachment-chips").querySelectorAll(".chip-thumb").length, 1);

    const bigReject = await ex.attachLocalFile({
      name: "huge.zip",
      type: "application/zip",
      size: 6 * 1024 * 1024 + 5,
    });
    assert.equal(bigReject, null);
    assert.equal(ex.state.attachments.length, 3);

    const dropped = ex.extractFilesFromDataTransfer({
      items: [{ kind: "file", getAsFile: () => ({ name: "crash.log", type: "text/plain" }) }],
    });
    assert.equal(dropped.length, 1);
    assert.equal(dropped[0].name, "crash.log");
    ex.state.attachments = [];
    ex.renderAttachmentChips();

    // Cold boot without attached ACP session omits retired models while retaining legacy display formatting and hydrating live agy catalogs
    const prevActSessCat = ex.state.activeSession;
    const prevDraftCat = ex.state.draftNewChat;
    const prevCatMap = { ...ex.state.providerCatalogs };
    ex.state.activeSession = { sessionId: "s-unattached", provider: "agy", configOptions: [], cwd: "/home/u/proj" };
    ex.state.draftNewChat = false;
    delete ex.state.providerCatalogs.agy;
    ex.syncComposerControls();
    ex.syncSettingsModelAndEffortOptions();
    const coldFallbackIds = ex.getEffectiveConfigOptions()
      .find((o) => o.id === "model")
      .options.map((o) => o.value);
    assert.equal(coldFallbackIds.includes("gemini-4-argon"), false);
    assert.equal(coldFallbackIds.includes("gemini-3.8-flash"), false);
    assert.equal(coldFallbackIds.includes("gpt-oss-120b-medium"), false);
    assert.equal(ex.formatModelShortName("gemini-3.8-flash"), "Gemini 3.8 Flash");
    assert.equal(ex.formatModelShortName("gemini-4-argon"), "Gemini 4 Argon");
    assert.equal(ex.formatModelShortName("gpt-oss-120b-medium"), "GPT-OSS 120B (Medium)");

    // WS acp_status with providerCatalogs.agy dynamically updates composer & Settings dropdowns and per-model effort tiers
    fakeWs.emitMessage({
      type: "acp_status",
      status: { connected: true, version: "1.5.25" },
      providers: { agy: { connected: true, version: "1.5.25" } },
      providerCatalogs: {
        agy: {
          provider: "agy",
          enabled: true,
          connected: true,
          configOptions: [
            {
              id: "model",
              currentValue: "gemini-4-neon",
              options: [
                { value: "gemini-4-neon", name: "Gemini 4 Neon" },
                { value: "gemini-5-alpha", name: "Gemini 5 Alpha" },
              ],
            },
            {
              id: "mode",
              currentValue: "default",
              options: [{ value: "default", name: "Default" }],
            },
          ],
          modelEfforts: {
            "gemini-4-neon": ["low", "medium", "high", "xhigh"],
            "gemini-5-alpha": ["low", "high", "xhigh"],
          },
        },
      },
    });
    const hydratedIds = ex.getEffectiveConfigOptions()
      .find((o) => o.id === "model")
      .options.map((o) => o.value);
    assert.deepEqual(hydratedIds, ["gemini-4-neon", "gemini-5-alpha"]);
    assert.deepEqual([...ex.getValidEffortsForModel("gemini-5-alpha")], ["low", "high", "xhigh"]);
    assert.ok(getEl("model-menu").textContent.includes("Gemini 5 Alpha"));
    assert.ok(getEl("set-default-model").textContent.includes("Gemini 5 Alpha"));

    // ensureProviderCatalog("agy", { force: true }) fetches /api/providers/agy/catalog dynamically
    win.__agyCatalogPayload = {
      provider: "agy",
      enabled: true,
      connected: true,
      configOptions: [
        {
          id: "model",
          currentValue: "gemini-4-neon",
          options: [
            { value: "gemini-4-neon", name: "Gemini 4 Neon" },
            { value: "gemini-5-pro", name: "Gemini 5 Pro" },
          ],
        },
      ],
      modelEfforts: { "gemini-5-pro": ["medium", "xhigh"] },
    };
    await ex.ensureProviderCatalog("agy", { force: true });
    assert.ok(
      ex.getEffectiveConfigOptions()
        .find((o) => o.id === "model")
        .options.some((o) => o.value === "gemini-5-pro"),
    );
    delete win.__agyCatalogPayload;
    ex.state.activeSession = prevActSessCat;
    ex.state.draftNewChat = prevDraftCat;
    ex.state.providerCatalogs = prevCatMap;
    ex.syncComposerControls();
    ex.syncSettingsModelAndEffortOptions();

    // Long OpenCode activity-group streaming preserves outer/inner DOM identity and updates expanded thinking & commands in place
    const prevVerbosityLong = ex.state.settings.verbosity;
    ex.state.settings.verbosity = "low";
    const longBlocks = [];
    for (let bi = 0; bi < 15; bi++) {
      longBlocks.push({ type: "thinking", text: `Reasoning step ${bi}` });
      longBlocks.push({
        type: "commands",
        items: [{ toolCallId: `cmd-${bi}`, command: `echo step-${bi}`, exitCode: 0, duration: "10ms", output: `out-${bi}` }],
        open: false,
      });
    }
    longBlocks.push({
      type: "commands",
      items: [{ toolCallId: "cmd-live", command: "npm test", exitCode: null, duration: "running", output: "" }],
      open: false,
    });
    longBlocks.push({ type: "thinking", text: "Streaming final thought chunk 1" });

    const longMsg = { id: "m-oc-long", role: "assistant", blocks: longBlocks };
    const longEl = ex.buildMessageEl(longMsg, { sessionId: "s-oc-long", isLastAssistant: true, isStreaming: true });
    const outerGroup = longEl.childNodes[0];
    assert.equal(outerGroup.classList.contains("activity-group"), true);
    assert.equal(outerGroup.childNodes.length, 1); // lazy unhydrated until opened

    // Append while collapsed: DOM identity preserved, stays unhydrated, summary updates
    const longBlocks2 = [
      ...longBlocks.slice(0, -1),
      { type: "thinking", text: "Streaming final thought chunk 1 + chunk 2" },
      { type: "tool", toolCallId: "t-tail", name: "webfetch", detail: "https://example.com", stat: "pending", status: "pending", output: "" },
    ];
    ex.patchAssistantMessageEl(longEl, { ...longMsg, blocks: longBlocks2 }, { sessionId: "s-oc-long", isLastAssistant: true, isStreaming: true });
    assert.equal(longEl.childNodes[0], outerGroup);
    assert.equal(outerGroup.childNodes.length, 1);
    assert.ok(outerGroup.querySelectorAll(".activity-group-summary-text")[0].textContent.includes("1 tool"));

    // Expand outer group -> hydrates latest 33 blocks, expand live thinking & live cmd-item
    outerGroup.open = true;
    outerGroup.dispatchEvent({ type: "toggle" });
    const groupBody = outerGroup.querySelectorAll(".activity-group-body")[0];
    assert.ok(groupBody);
    assert.equal(groupBody.childNodes.length, 33);

    const firstThinkCard = groupBody.childNodes[0];
    const liveCmdGroup = groupBody.childNodes[30];
    const liveThinkCard = groupBody.childNodes[31];
    liveThinkCard.open = true;
    liveThinkCard.dispatchEvent({ type: "toggle" });
    assert.equal(liveThinkCard.querySelectorAll(".thinking-body")[0].textContent, "Streaming final thought chunk 1 + chunk 2");

    liveCmdGroup.open = true;
    liveCmdGroup.dispatchEvent({ type: "toggle" });
    const liveCmdItem = liveCmdGroup.querySelectorAll(".cmd-item")[0];
    assert.ok(liveCmdItem);
    assert.ok(liveCmdItem.dataset.detailKey);
    liveCmdItem.open = true;
    liveCmdItem.dispatchEvent({ type: "toggle" });
    assert.equal(liveCmdItem.querySelectorAll(".cmd-output")[0].textContent, "(no output)");

    // Stream updates while expanded: outerGroup, firstThinkCard, liveCmdGroup, liveCmdItem, liveThinkCard keep exact DOM identity
    const longBlocks3 = longBlocks2.map((b, idx) => {
      if (idx === 30) {
        return {
          type: "commands",
          items: [{ toolCallId: "cmd-live", command: "npm test", exitCode: 0, duration: "1.2s", output: "done output" }],
          open: false,
        };
      }
      if (idx === 31) {
        return { type: "thinking", text: "Streaming final thought chunk 1 + chunk 2 + chunk 3" };
      }
      return b;
    });
    longBlocks3.push({ type: "thinking", text: "Extra trailing thought" });
    ex.patchAssistantMessageEl(longEl, { ...longMsg, blocks: longBlocks3 }, { sessionId: "s-oc-long", isLastAssistant: true, isStreaming: true });

    assert.equal(longEl.childNodes[0], outerGroup);
    assert.equal(groupBody.childNodes.length, 34);
    assert.equal(groupBody.childNodes[0], firstThinkCard);
    assert.equal(groupBody.childNodes[30], liveCmdGroup);
    assert.equal(liveCmdGroup.querySelectorAll(".cmd-item")[0], liveCmdItem);
    assert.equal(liveCmdItem.querySelectorAll(".cmd-output")[0].textContent, "done output");
    assert.equal(groupBody.childNodes[31], liveThinkCard);
    assert.equal(liveThinkCard.querySelectorAll(".thinking-body")[0].textContent, "Streaming final thought chunk 1 + chunk 2 + chunk 3");

    // copyDetailsOpenState ignores .is-closing disclosures and restores 3-level nested keyed .cmd-item
    const copyMsg = {
      id: "m-copy-nest",
      role: "assistant",
      blocks: [
        { type: "thinking", text: "Step A" },
        { type: "commands", items: [{ toolCallId: "c-nest-1", command: "ls -la", exitCode: 0, duration: "5ms", output: "nested-out" }] },
        { type: "prose", markdown: "Mid prose" },
        { type: "thinking", text: "Step B" },
        { type: "reads", items: [{ toolCallId: "r-nest-1", file: "a.js", path: "a.js", status: "completed", range: "L1", duration: "2ms" }] },
      ],
    };
    const oldCopyEl = ex.buildMessageEl(copyMsg, { sessionId: "s-copy", isLastAssistant: false });
    const oldG1 = oldCopyEl.childNodes[0];
    const oldG2 = oldCopyEl.childNodes[2];
    oldG1.open = true;
    oldG1.dispatchEvent({ type: "toggle" });
    const oldCmdGrp = oldG1.querySelectorAll(".is-commands")[0];
    oldCmdGrp.open = true;
    oldCmdGrp.dispatchEvent({ type: "toggle" });
    const oldCmdItem = oldCmdGrp.querySelectorAll(".cmd-item")[0];
    oldCmdItem.open = true;
    oldCmdItem.dispatchEvent({ type: "toggle" });
    oldG2.open = true;
    oldG2.dispatchEvent({ type: "toggle" });
    oldG2.classList.add("is-closing");

    const newCopyEl = ex.buildMessageEl(copyMsg, { sessionId: "s-copy", isLastAssistant: false });
    ex.copyDetailsOpenState(oldCopyEl, newCopyEl);
    const newG1 = newCopyEl.childNodes[0];
    const newG2 = newCopyEl.childNodes[2];
    assert.equal(newG1.open, true);
    assert.equal(newG1.querySelectorAll(".is-commands")[0].open, true);
    assert.equal(newG1.querySelectorAll(".cmd-item")[0].open, true);
    assert.equal(newG1.querySelectorAll(".cmd-output")[0].textContent, "nested-out");
    assert.equal(newG2.open, false);

    // wireAnimatedDetails skips height WAAPI animation for large (>1200px) deltas & _cancelAnimation stops scroll anchor
    const prevScrollH2 = scrollBox.scrollHeight;
    const prevClientH2 = scrollBox.clientHeight;
    const prevScrollTop2 = scrollBox.scrollTop;
    scrollBox.scrollHeight = 1000;
    scrollBox.clientHeight = 400;
    scrollBox.scrollTop = 595;

    const bigDet = win.document.createElement("details");
    bigDet.open = false;
    bigDet.offsetHeight = 28;
    bigDet.scrollHeight = 1600;
    const bigSum = win.document.createElement("summary");
    bigSum.offsetHeight = 28;
    bigDet.appendChild(bigSum);
    scrollBox.appendChild(bigDet);
    const bigAnims = [];
    let bigHyd = 0;
    bigDet.animate = (frames, opts) => {
      const a = { frames, opts, cancelled: false, cancel() { this.cancelled = true; }, onfinish: null, oncancel: null };
      bigAnims.push(a);
      return a;
    };
    ex.wireAnimatedDetails(bigDet, {
      hydrate: () => {
        bigHyd += 1;
        bigDet.appendChild(win.document.createElement("div"));
      },
    });
    bigSum.dispatchEvent({ type: "click", target: bigSum, preventDefault() {} });
    assert.equal(bigDet.open, true);
    assert.equal(bigHyd, 1);
    assert.equal(bigAnims.length, 0);
    bigDet.offsetHeight = 1600;
    bigSum.dispatchEvent({ type: "click", target: bigSum, preventDefault() {} });
    assert.equal(bigDet.open, false);
    assert.equal(bigAnims.length, 0);
    bigDet.remove();

    const midDet = win.document.createElement("details");
    midDet.open = false;
    midDet.offsetHeight = 28;
    midDet.scrollHeight = 200;
    const midSum = win.document.createElement("summary");
    midSum.offsetHeight = 28;
    midDet.appendChild(midSum);
    scrollBox.appendChild(midDet);
    const midAnims = [];
    midDet.animate = (frames, opts) => {
      const a = { frames, opts, cancelled: false, cancel() { this.cancelled = true; }, onfinish: null, oncancel: null };
      midAnims.push(a);
      return a;
    };
    ex.wireAnimatedDetails(midDet, { hydrate: () => {} });
    midSum.dispatchEvent({ type: "click", target: midSum, preventDefault() {} });
    assert.equal(midAnims.length, 1);
    assert.equal(scrollBox.classList.contains("is-animating-disclosure"), true);
    midDet._cancelAnimation();
    assert.equal(midAnims[0].cancelled, true);
    assert.equal(midDet.style.overflow, "");
    assert.equal(midDet.classList.contains("is-closing"), false);
    assert.equal(scrollBox.classList.contains("is-animating-disclosure"), false);
    midDet.remove();

    // beginBottomScrollAnchor stops tracking cleanly when targetEl is detached from messageScrollEl
    const orphanTarget = win.document.createElement("div");
    scrollBox.appendChild(orphanTarget);
    const orphanAnchor = ex.beginBottomScrollAnchor(orphanTarget);
    orphanAnchor.track(null, "open");
    assert.equal(scrollBox.classList.contains("is-animating-disclosure"), true);
    orphanTarget.remove();
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(scrollBox.classList.contains("is-animating-disclosure"), false);

    scrollBox.scrollHeight = prevScrollH2;
    scrollBox.clientHeight = prevClientH2;
    scrollBox.scrollTop = prevScrollTop2;
    ex.state.settings.verbosity = prevVerbosityLong;

    // 30. Empty-text image-only user messages render .msg-user-media/.is-grid, preserve optimistic previews, and merge disk history cleanly
    ex.state.activeChatId = "s-img-only";
    ex.state.activeSession = {
      sessionId: "s-img-only",
      provider: "agy",
      cwd: "/home/u/Projects/agyremote",
      nodeId: "",
      messages: [],
    };
    ex.state.loadedCache.set("s-img-only", ex.state.activeSession);

    const diskImgUserMsg = {
      id: "turn-12-m-0",
      role: "user",
      text: "",
      attachments: ["Image 1"],
      media: [
        { kind: "image", mimeType: "image/png", name: "Image 1", path: "artifacts/.user_uploaded/uploaded_media_0_1.png" },
        { kind: "image", mimeType: "image/png", name: "Image 2", path: "artifacts/.user_uploaded/uploaded_media_1_1.png" },
        { kind: "image", mimeType: "image/png", name: "Image 3", path: "artifacts/.user_uploaded/uploaded_media_2_1.png" },
      ],
      chips: [],
    };
    const imgUserEl = ex.buildMessageEl(diskImgUserMsg, { sessionId: "s-img-only" });
    const mediaGrid = imgUserEl.querySelectorAll(".msg-user-media")[0];
    assert.ok(mediaGrid);
    assert.equal(mediaGrid.classList.contains("is-grid"), true);
    const imgLinks = imgUserEl.querySelectorAll(".md-image-link");
    assert.equal(imgLinks.length, 3);
    assert.ok(imgLinks[0].href.includes("/api/workspace/raw?"));
    assert.ok(imgLinks[0].href.includes("source=artifacts"));
    assert.ok(imgLinks[0].href.includes("uploaded_media_0_1.png"));
    const imgNodes = imgUserEl.querySelectorAll(".msg-user-media-img");
    assert.equal(imgNodes.length, 3);
    assert.equal(imgUserEl.querySelectorAll(".msg-user-prose").length, 0);
    assert.equal(imgUserEl.querySelectorAll(".msg-copy-btn").length, 0);
    assert.equal(imgUserEl.querySelectorAll(".msg-user-chips").length, 0);

    // Trigger image error handler -> adds .is-broken and .md-image-fallback
    imgNodes[0].dispatchEvent({ type: "error" });
    const brokenWrap = imgUserEl.querySelectorAll(".msg-user-media-item")[0];
    assert.equal(brokenWrap.classList.contains("is-broken"), true);
    const imgFallback = brokenWrap.querySelectorAll(".md-image-fallback")[0];
    assert.ok(imgFallback);
    assert.match(imgFallback.textContent, /\[Image unavailable: Image 1\]/);

    // Legacy "(Attached context)" with non-image attachment chips hides placeholder text and copy button
    const legacyAttEl = ex.buildMessageEl(
      { id: "u-legacy-att", role: "user", text: "(Attached context)", attachments: ["notes.txt"] },
      { sessionId: "s-img-only" },
    );
    assert.equal(legacyAttEl.querySelectorAll(".msg-user-prose").length, 0);
    assert.equal(legacyAttEl.querySelectorAll(".msg-copy-btn").length, 0);
    assert.equal(legacyAttEl.querySelectorAll(".msg-user-chips").length, 1);
    assert.equal(legacyAttEl.querySelectorAll(".chip")[0].textContent, "notes.txt");

    // Completely empty user message falls back to muted .msg-user-empty-fallback
    const completelyEmptyEl = ex.buildMessageEl(
      { id: "u-completely-empty", role: "user", text: "", attachments: [] },
      { sessionId: "s-img-only" },
    );
    const emptyFbEl = completelyEmptyEl.querySelectorAll(".msg-user-empty-fallback")[0];
    assert.ok(emptyFbEl);
    assert.equal(emptyFbEl.textContent, "(Attached context)");

    // upsertUserMessageOnSession matches empty-text optimistic image message & preserves dataUrl across both WS and HTTP responses
    const optPreviewUrl = "data:image/png;base64,iVBORw0KGgo=";
    const optSess = {
      sessionId: "s-img-only",
      messages: [
        {
          id: "optimistic-img-1",
          _optimistic: true,
          role: "user",
          text: "",
          attachments: [],
          media: [{ kind: "image", mimeType: "image/png", name: "shot.png", dataUrl: optPreviewUrl }],
        },
      ],
    };
    ex.upsertUserMessageOnSession(optSess, {
      id: "msg-img-1",
      role: "user",
      text: "",
      attachments: ["shot.png"],
      media: [{ kind: "image", mimeType: "image/png", name: "shot.png" }],
    });
    assert.equal(optSess.messages.length, 1);
    assert.equal(optSess.messages[0].id, "msg-img-1");
    assert.equal(optSess.messages[0].media[0].dataUrl, optPreviewUrl);
    assert.deepEqual(optSess.messages[0].attachments, []);

    // Second server echo with same ID must not strip preserved dataUrl preview
    ex.upsertUserMessageOnSession(optSess, {
      id: "msg-img-1",
      role: "user",
      text: "",
      attachments: [],
      media: [{ kind: "image", mimeType: "image/png", name: "shot.png" }],
    });
    assert.equal(optSess.messages[0].media[0].dataUrl, optPreviewUrl);

    // mergeDiskPageIntoSession refuses lagged turn-11 ("yes") while live has image-only msg-*, then splices cleanly once turn-12 arrives
    const mergeImgSess = {
      sessionId: "s-img-only",
      busy: false,
      messages: [
        { id: "turn-11-m-0", role: "user", text: "yes", attachments: [] },
        { id: "turn-11-m-1", role: "assistant", blocks: [{ type: "prose", markdown: "ok" }] },
        {
          id: "msg-200",
          role: "user",
          text: "",
          attachments: [],
          media: [{ kind: "image", mimeType: "image/png", name: "shot.png", dataUrl: optPreviewUrl }],
        },
        { id: "msg-201", role: "assistant", blocks: [{ type: "prose", markdown: "Live image reply" }] },
      ],
    };
    const laggedRes = ex.mergeDiskPageIntoSession(mergeImgSess, {
      messages: [
        { id: "turn-11-m-0", role: "user", text: "yes", attachments: [] },
        { id: "turn-11-m-1", role: "assistant", blocks: [{ type: "prose", markdown: "ok" }] },
      ],
    });
    assert.equal(laggedRes.changed, false);
    assert.equal(mergeImgSess.messages.length, 4);

    const reconciledRes = ex.mergeDiskPageIntoSession(mergeImgSess, {
      messages: [
        { id: "turn-11-m-0", role: "user", text: "yes", attachments: [] },
        { id: "turn-11-m-1", role: "assistant", blocks: [{ type: "prose", markdown: "ok" }] },
        diskImgUserMsg,
        { id: "turn-12-m-1", role: "assistant", blocks: [{ type: "prose", markdown: "Disk image reply" }] },
      ],
    });
    assert.equal(reconciledRes.changed, true);
    assert.deepEqual(
      mergeImgSess.messages.map((m) => m.id),
      ["turn-11-m-0", "turn-11-m-1", "turn-12-m-0", "turn-12-m-1"],
    );
    assert.equal(mergeImgSess.messages.filter((m) => m.role === "assistant").length, 2);
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

test("public/app.js persists active chat across reloads, coordinates with usage_ui URL state, and isolates unsent composer drafts per chat", async () => {
  const html = fs.readFileSync(path.join(ROOT_DIR, "public/index.html"), "utf8");
  const usageJs = fs.readFileSync(path.join(ROOT_DIR, "public/usage_ui.js"), "utf8");
  const mathJs = fs.readFileSync(path.join(ROOT_DIR, "public/math_renderer.js"), "utf8");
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
    parent.children = parent.childNodes.filter((c) => c.nodeType === 1);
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

  function bootTab({
    initialSearch = "",
    initialHash = "",
    sessionStore = new Map(),
    localStore = new Map(),
    sessions = [
      { sessionId: "chat-new", cwd: "/home/u/proj-a", title: "Newest Chat", updatedAt: "2026-12-03T12:00:00Z", archived: false },
      { sessionId: "chat-old", cwd: "/home/u/proj-b", title: "Older Chat", updatedAt: "2026-12-03T10:00:00Z", archived: false },
      { sessionId: "chat-arch", cwd: "/home/u/proj-a", title: "Archived Chat", updatedAt: "2026-12-01T10:00:00Z", archived: true },
    ],
    promptFetchOverride = null,
  } = {}) {
    function makeText(s, parent = null) {
      return Object.assign(makeNodeBase(), {
        nodeType: 3,
        parentNode: parent,
        data: String(s ?? ""),
        get nodeValue() { return this.data; },
        set nodeValue(v) { this.data = String(v ?? ""); },
        get textContent() { return this.data; },
        set textContent(v) { this.data = String(v ?? ""); },
      });
    }

    const makeEl = (tag = "DIV", id = "") => {
      const attrs = new Map();
      const classes = new Set();
      const listeners = new Map();
    let popoverOpen = false;
      const el = Object.assign(makeNodeBase(), {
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
        closest() { return null; },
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
        replaceChildren(...nodes) { el.childNodes = []; wireParent(el, nodes); },
        focus() {},
        select() {},
        scrollTo(opts) { if (opts && typeof opts.top === "number") el.scrollTop = opts.top; },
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
            el.childNodes = s ? [makeText(s, el)] : [];
            el.children = [];
            el.childElementCount = el.childNodes.length;
          },
        },
      });
      return el;
    };

    const elCache = new Map();
    const getEl = (id) => {
      if (!htmlIds.has(id)) return null;
      if (!elCache.has(id)) elCache.set(id, makeEl("DIV", id));
      return elCache.get(id);
    };

    const timers = [];
    const loc = {
      protocol: "http:",
      host: "127.0.0.1:5003",
      pathname: "/",
      search: initialSearch,
      hash: initialHash,
      origin: "http://127.0.0.1:5003",
      replace(u) {
        const parsed = new URL(String(u), "http://127.0.0.1:5003");
        loc.pathname = parsed.pathname;
        loc.search = parsed.search;
        loc.hash = parsed.hash;
      },
    };
    const historyCalls = [];
    const history = {
      replaceState(_st, _title, nextUrl) {
        const str = String(nextUrl ?? "");
        historyCalls.push(str);
        const parsed = new URL(str, "http://127.0.0.1:5003");
        loc.pathname = parsed.pathname;
        loc.search = parsed.search;
        loc.hash = parsed.hash;
      },
    };

    const win = {
      __historyCalls: historyCalls,
      navigator: { clipboard: { async writeText() {} } },
      document: {
        hidden: false,
        documentElement: makeEl("HTML", "html"),
        body: makeEl("BODY", "body"),
        fonts: { ready: Promise.resolve() },
        getElementById: (id) => getEl(id),
        querySelector: () => makeEl(),
        querySelectorAll: () => [],
        createElement: (tag) => makeEl(String(tag || "div").toUpperCase()),
        createElementNS: (_ns, tag) => makeEl(String(tag || "svg").toUpperCase()),
        createTextNode: (t) => makeText(t),
        createDocumentFragment: () => Object.assign(makeEl("#FRAG"), { nodeType: 11 }),
        addEventListener() {},
        removeEventListener() {},
      },
      location: loc,
      history,
      innerWidth: 1280,
      innerHeight: 800,
      sessionStorage: {
        getItem: (k) => (sessionStore.has(k) ? sessionStore.get(k) : null),
        setItem: (k, v) => sessionStore.set(k, String(v)),
        removeItem: (k) => sessionStore.delete(k),
      },
      localStorage: {
        getItem: (k) => (localStore.has(k) ? localStore.get(k) : null),
        setItem: (k, v) => localStore.set(k, String(v)),
        removeItem: (k) => localStore.delete(k),
      },
      matchMedia: () => ({ matches: false, addEventListener() {} }),
      CSS: { supports: () => true, escape: (s) => String(s) },
      HTMLElement: { prototype: {} },
      HTMLButtonElement: { prototype: {} },
      ResizeObserver: class { observe() {} disconnect() {} },
      WebSocket: class {
        static OPEN = 1;
        constructor() { this.readyState = 1; }
        addEventListener() {}
        send() {}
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
        const clean = String(url).split("?")[0];
        if (clean === "/api/bootstrap") {
          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({
                version: "0.3.36",
                acp: { connected: true, version: "1.5.25", name: "Mock ACP" },
                sessions: structuredClone(sessions),
                workspaces: [],
                projects: [],
                skillCommands: [],
                settings: { defaultCwd: "/home/u/proj-a", allowlist: [] },
                usingDefaultPassword: false,
                bindAddr: "127.0.0.1:5003",
              }),
          };
        }
        const histM = /^\/api\/sessions\/([^/]+)\/history$/.exec(clean);
        if (histM) {
          const sid = decodeURIComponent(histM[1]);
          const found = sessions.find((s) => s.sessionId === sid);
          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({
                hasDiskHistory: true,
                source: "disk",
                sessionId: sid,
                cwd: found?.cwd || "/home/u/proj-a",
                title: found?.title || sid,
                messages: [{ id: "m-1", role: "user", text: `hi ${sid}` }],
                acpAttached: true,
              }),
          };
        }
        const promptM = /^\/api\/sessions\/([^/]+)\/prompt$/.exec(clean);
        if (promptM && promptFetchOverride) {
          return promptFetchOverride(decodeURIComponent(promptM[1]), init);
        }
        if (/^\/api\/sessions\/([^/]+)\/resume$/.test(clean)) {
          const sid = decodeURIComponent(/^\/api\/sessions\/([^/]+)\/resume$/.exec(clean)[1]);
          return { ok: true, status: 200, text: async () => JSON.stringify({ sessionId: sid, acpAttached: true }) };
        }
        if (clean.startsWith("/api/usage")) {
          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({
                summary: { total_cost: 0, total_tokens: 0, gemini_cost: 0, claude_cost: 0, monitor_cost: 0 },
                chats: [],
                models: [],
                buckets: [],
                rate_cards: [],
                scan: { transcript_count: 0, scan_ms: 1, scanned_at: "2026-12-04T00:00:00Z" },
              }),
          };
        }
        if (clean.startsWith("/api/quota")) {
          return { ok: true, status: 200, text: async () => JSON.stringify({ available: false, buckets: [] }) };
        }
        return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, isGitRepo: false, files: [], nodes: [], available: false, members: [], messages: [] }) };
      },
    };
    win.window = win;
    win.globalThis = win;
    win.console = console;
    win.AbortController = AbortController;
    win.URL = URL;
    win.URLSearchParams = URLSearchParams;
    win.structuredClone = structuredClone;
    win.TextEncoder = TextEncoder;

    vm.runInNewContext(usageJs, win, { filename: "public/usage_ui.js" });
    vm.runInNewContext(mathJs, win, { filename: "public/math_renderer.js" });
    vm.runInNewContext(
      js +
        "\nglobalThis.__testExports = { state, getEl: (id) => document.getElementById(id), selectSession, openNewChatDraft, removeDeletedSessionFromState, sendPromptText, setView, getComposerMarkdown, setComposerMarkdown, saveComposerDraftForKey, restoreComposerDraftForKey, clearComposerDraftForKey, readPersistedChatId, persistActiveChatId, syncSendButtonState };",
      win,
      { filename: "public/app.js" },
    );
    return { win, timers, loc, getEl };
  }

  const sharedLocal = new Map();
  const tab1Session = new Map();
  const cleanupTimers = [];

  try {
    // 1. Fresh boot selects newest non-archived session & persists URL + sessionStorage + localStorage
    const t1 = bootTab({ sessionStore: tab1Session, localStore: sharedLocal });
    cleanupTimers.push(t1.timers);
    await new Promise((r) => setTimeout(r, 40));
    let ex = t1.win.__testExports;
    assert.equal(ex.state.activeChatId, "chat-new");
    assert.equal(t1.loc.search, "?chat=chat-new");
    assert.equal(tab1Session.get("agyremote.activeChatId"), "chat-new");
    assert.equal(sharedLocal.get("agyremote.activeChatId"), "chat-new");

    // 2. Switch to chat-old, simulate same-tab F5 reload with ?chat=chat-old
    await ex.selectSession("chat-old", "/home/u/proj-b");
    assert.equal(t1.loc.search, "?chat=chat-old");
    assert.equal(tab1Session.get("agyremote.activeChatId"), "chat-old");
    assert.equal(sharedLocal.get("agyremote.activeChatId"), "chat-old");

    const t1Reload = bootTab({ initialSearch: t1.loc.search, sessionStore: tab1Session, localStore: sharedLocal });
    cleanupTimers.push(t1Reload.timers);
    await new Promise((r) => setTimeout(r, 40));
    ex = t1Reload.win.__testExports;
    assert.equal(ex.state.activeChatId, "chat-old");
    assert.equal(t1Reload.loc.search, "?chat=chat-old");

    // 3. Multi-tab isolation & /login redirect fallback (per-tab sessionStorage beats shared localStorage)
    const tab2Session = new Map();
    const t2 = bootTab({ initialSearch: "?chat=chat-new", sessionStore: tab2Session, localStore: sharedLocal });
    cleanupTimers.push(t2.timers);
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(t2.win.__testExports.state.activeChatId, "chat-new");
    assert.equal(sharedLocal.get("agyremote.activeChatId"), "chat-new");

    // Fresh Tab 3 (empty search + empty sessionStorage) uses shared localStorage fallback ("chat-new")
    const t3 = bootTab({ initialSearch: "", sessionStore: new Map(), localStore: sharedLocal });
    cleanupTimers.push(t3.timers);
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(t3.win.__testExports.state.activeChatId, "chat-new");
    assert.equal(t3.loc.search, "?chat=chat-new");

    // Simulate Tab 1 bouncing through /login and landing back on bare "/" (empty search, but tab1Session="chat-old")
    const t1AfterLogin = bootTab({ initialSearch: "", sessionStore: tab1Session, localStore: sharedLocal });
    cleanupTimers.push(t1AfterLogin.timers);
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(t1AfterLogin.win.__testExports.state.activeChatId, "chat-old");
    assert.equal(t1AfterLogin.loc.search, "?chat=chat-old");

    // 4. Stale/deleted ?chat= falls back cleanly to newest active; empty sessions clears stale ?chat=
    const tDeleted = bootTab({ initialSearch: "?chat=missing-999", sessionStore: new Map(), localStore: new Map() });
    cleanupTimers.push(tDeleted.timers);
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(tDeleted.win.__testExports.state.activeChatId, "chat-new");
    assert.equal(tDeleted.loc.search, "?chat=chat-new");

    const tEmpty = bootTab({
      initialSearch: "?chat=missing-999&view=usage",
      sessionStore: new Map([["agyremote.activeChatId", "missing-999"]]),
      localStore: new Map([["agyremote.activeChatId", "missing-999"]]),
      sessions: [],
    });
    cleanupTimers.push(tEmpty.timers);
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(tEmpty.win.__testExports.state.activeChatId, null);
    assert.equal(new URLSearchParams(tEmpty.loc.search).get("chat"), null);
    assert.equal(new URLSearchParams(tEmpty.loc.search).get("view"), "usage");
    assert.equal(tEmpty.win.__testExports.state.inUsage, true);

    // 5. Usage URL coexistence (?chat= survives setView("usage") + setView("chat") clearUsageUrl)
    const tUsage = bootTab({ initialSearch: "?chat=chat-old", sessionStore: new Map(), localStore: new Map() });
    cleanupTimers.push(tUsage.timers);
    await new Promise((r) => setTimeout(r, 40));
    let uex = tUsage.win.__testExports;
    uex.setView("usage");
    await new Promise((r) => setTimeout(r, 20));
    const usageParams = new URLSearchParams(tUsage.loc.search);
    assert.equal(usageParams.get("chat"), "chat-old");
    assert.equal(usageParams.get("view"), "usage");
    uex.setView("chat");
    const afterChatParams = new URLSearchParams(tUsage.loc.search);
    assert.equal(afterChatParams.get("chat"), "chat-old");
    assert.equal(afterChatParams.get("view"), null);

    // openNewChatDraft clears ?chat & sessionStorage while keeping localStorage fallback
    const lsDraft = new Map();
    const ssDraft = new Map();
    const tDraftNav = bootTab({ sessionStore: ssDraft, localStore: lsDraft });
    cleanupTimers.push(tDraftNav.timers);
    await new Promise((r) => setTimeout(r, 40));
    let dex = tDraftNav.win.__testExports;
    assert.equal(lsDraft.get("agyremote.activeChatId"), "chat-new");
    dex.openNewChatDraft();
    assert.equal(tDraftNav.loc.search, "");
    assert.equal(ssDraft.get("agyremote.activeChatId"), undefined);
    assert.equal(lsDraft.get("agyremote.activeChatId"), "chat-new");

    // removeDeletedSessionFromState cleans deleted stored ID & draft before picking next session
    await dex.selectSession("chat-old", "/home/u/proj-b");
    dex.setComposerMarkdown("Unsent deleted text", { focus: false });
    dex.saveComposerDraftForKey("chat-old");
    dex.removeDeletedSessionFromState("chat-old");
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(dex.state.activeChatId, "chat-new");
    assert.equal(dex.state.composerDrafts.has("chat-old"), false);
    assert.equal(dex.getComposerMarkdown(), "");

    // 6. Per-chat composer draft isolation (multiline + code fence + attachments + pagehide reload + cross-chat error rollback)
    let rejectPendingSend;
    const promptFailOnce = () =>
      new Promise((resolve) => {
        rejectPendingSend = () =>
          resolve({
            ok: false,
            status: 500,
            text: async () => JSON.stringify({ error: "Simulated prompt HTTP 500" }),
          });
      });
    const draftSessionStore = new Map();
    const tComp = bootTab({
      sessionStore: draftSessionStore,
      localStore: new Map(),
    });
    cleanupTimers.push(tComp.timers);
    await new Promise((r) => setTimeout(r, 40));
    let cex = tComp.win.__testExports;
    const chatNewCodeDraft = "Inspect `foo`\n\n```js\nconst a = 1;\n```";
    cex.setComposerMarkdown(chatNewCodeDraft, { focus: false });
    cex.state.attachments = [{ kind: "file", name: "notes.txt", text: "hi" }];
    cex.syncSendButtonState();

    // Switch to chat-old: saves chat-new's markdown & attachments and starts chat-old clean
    await cex.selectSession("chat-old", "/home/u/proj-b");
    assert.equal(cex.getComposerMarkdown(), "");
    assert.equal(cex.state.attachments.length, 0);

    cex.setComposerMarkdown("Draft for old chat", { focus: false });
    cex.openNewChatDraft({ project: { key: "proj-a", name: "proj-a", cwd: "/home/u/proj-a" } });
    assert.equal(cex.getComposerMarkdown(), "");
    cex.setComposerMarkdown("New conversation prompt", { focus: false });
    // Clicking "Change project" (openNewChatDraft again while already in __draft__) keeps __draft__ intact
    cex.openNewChatDraft();
    assert.equal(cex.getComposerMarkdown(), "New conversation prompt");

    // Return to chat-new: exact markdown + attachments return
    await cex.selectSession("chat-new", "/home/u/proj-a");
    assert.equal(cex.getComposerMarkdown(), chatNewCodeDraft);
    assert.deepEqual(
      JSON.parse(JSON.stringify(cex.state.attachments.map((a) => a.name))),
      ["notes.txt"],
    );

    // Flush via pagehide and reload a fresh tab context sharing draftSessionStore
    tComp.win.dispatchEvent({ type: "pagehide" });
    const tCompReload = bootTab({
      initialSearch: tComp.loc.search,
      sessionStore: draftSessionStore,
      localStore: new Map(),
      promptFetchOverride: promptFailOnce,
    });
    cleanupTimers.push(tCompReload.timers);
    await new Promise((r) => setTimeout(r, 40));
    let rex = tCompReload.win.__testExports;
    assert.equal(rex.state.activeChatId, "chat-new");
    assert.equal(rex.getComposerMarkdown(), chatNewCodeDraft);
    // Attachments are memory-only across full page reloads
    assert.equal(rex.state.attachments.length, 0);

    // Cross-chat failed-send rollback: send in chat-new, immediately switch to chat-old BEFORE reject
    const sendPromise = rex.sendPromptText();
    await new Promise((r) => setTimeout(r, 15));
    await rex.selectSession("chat-old", "/home/u/proj-b");
    assert.equal(rex.getComposerMarkdown(), "Draft for old chat");
    rejectPendingSend();
    await sendPromise;

    // chat-old's live composer must remain completely intact; chat-new gets its failed draft restored
    assert.equal(rex.getComposerMarkdown(), "Draft for old chat");
    await rex.selectSession("chat-new", "/home/u/proj-a");
    assert.equal(rex.getComposerMarkdown(), chatNewCodeDraft);

    // Successful send clears that chat's stored draft from memory and sessionStorage
    const tSendClear = bootTab({ sessionStore: draftSessionStore, localStore: new Map() });
    cleanupTimers.push(tSendClear.timers);
    await new Promise((r) => setTimeout(r, 40));
    const sex = tSendClear.win.__testExports;
    assert.equal(sex.state.activeChatId, "chat-new");
    assert.equal(sex.getComposerMarkdown(), chatNewCodeDraft);
    await sex.sendPromptText();
    assert.equal(sex.getComposerMarkdown(), "");
    assert.equal(sex.state.composerDrafts.has("chat-new"), false);
    const persistedAfterSend = JSON.parse(draftSessionStore.get("agyremote.composerDrafts") || "{}");
    assert.equal(persistedAfterSend["chat-new"], undefined);
    assert.equal(persistedAfterSend["chat-old"], "Draft for old chat");
  } finally {
    for (const arr of cleanupTimers) {
      for (const id of arr) clearTimeout(id);
    }
  }
});

test("public web desktop ergonomics: native cursors, window focus dimming, sidebar resize, scroll memory, hover prefetch, command palette & global shortcuts", async () => {
  const html = fs.readFileSync(path.join(ROOT_DIR, "public/index.html"), "utf8");
  const stylesCss = fs.readFileSync(path.join(ROOT_DIR, "public/styles.css"), "utf8");
  const usageJs = fs.readFileSync(path.join(ROOT_DIR, "public/usage_ui.js"), "utf8");
  const mathJs = fs.readFileSync(path.join(ROOT_DIR, "public/math_renderer.js"), "utf8");
  const js = fs.readFileSync(path.join(ROOT_DIR, "public/app.js"), "utf8");
  const htmlIds = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));

  // 1. CSS desktop-physics & cursor audit
  assert.match(stylesCss, /button\s*\{\s*cursor:\s*default;/);
  assert.match(stylesCss, /a\[href\]\s*\{\s*cursor:\s*pointer;/);
  assert.match(stylesCss, /\.inline-link-btn\s*\{[^}]*cursor:\s*pointer;/);
  assert.match(stylesCss, /\.md-file-link\s*\{[^}]*cursor:\s*pointer;/);
  const pointerRules = [...stylesCss.matchAll(/([^\n{}]+)\s*\{[^}]*cursor:\s*pointer;/g)].map((m) => m[1].trim());
  assert.deepEqual(pointerRules, ["a[href]", ".inline-link-btn", ".md-file-link"]);
  assert.match(stylesCss, /::selection\s*\{[^}]*background:\s*var\(--selection-bg\)/);
  assert.match(stylesCss, /scrollbar-color:\s*var\(--scrollbar-thumb\)\s+var\(--scrollbar-track\)/);
  assert.match(stylesCss, /@supports\s+not\s*\(scrollbar-color:\s*auto\)\s*\{[^}]*scrollbar-width:\s*auto;/);
  assert.match(stylesCss, /body\.window-unfocused\s+\.topbar-title/);
  assert.match(stylesCss, /\.sidebar-resizer\s*\{[^}]*cursor:\s*col-resize;/);
  assert.match(stylesCss, /\.cmd-palette-dialog\[open\]\s*\{[^}]*display:\s*flex;/);
  assert.match(stylesCss, /\.cmd-palette-dialog\s*\{[^}]*transition-behavior:\s*allow-discrete;/s);
  assert.match(stylesCss, /\.cmd-palette-dialog\[open\]:where\(:not\(\[data-closing\]\)\)\s*\{[^}]*@starting-style\s*\{/s);
  assert.equal(/transition:\s*[^;]*\ballow-discrete\b/.test(stylesCss), false);
  assert.match(stylesCss, /\.ui-dialog\.settings-dialog\[open\]\s*\{[^}]*display:\s*flex;/);
  assert.match(stylesCss, /\.ui-dialog\.settings-dialog\s*\{[^}]*transition-property:\s*opacity,\s*transform,\s*display,\s*overlay;[^}]*transition-behavior:\s*allow-discrete;/s);
  assert.match(stylesCss, /\.ui-dialog\.settings-dialog::backdrop\s*\{[^}]*transition-property:\s*background-color,\s*display,\s*overlay;[^}]*transition-behavior:\s*allow-discrete;/s);
  assert.match(stylesCss, /\.ui-dialog\.settings-dialog\[open\]:where\(:not\(\[data-closing\]\)\)\s*\{[^}]*@starting-style\s*\{/s);
  assert.match(stylesCss, /\.settings-nav-indicator\s*\{/);
  assert.match(stylesCss, /\.setting-subpanel\[open\]\s*>\s*\.setting-subpanel-body\s*\{[^}]*animation:\s*subpanel-body-in/s);
  assert.match(stylesCss, /\.ui-tooltip:is\(:popover-open,\s*\.is-open\)\s*\{[^}]*display:\s*flex;/);
  assert.match(stylesCss, /@supports not selector\(:popover-open\)\s*\{[^}]*\.ui-tooltip:not\(\.is-open\)\s*\{[^}]*display:\s*none;/);
  assert.match(html, /<dialog id="settings-dialog" class="ui-dialog settings-dialog" closedby="any" aria-labelledby="settings-dialog-title">/);
  assert.equal(html.includes('id="view-settings"'), false);
  assert.equal(html.includes('id="btn-settings-back"'), false);
  assert.match(html, /<div id="toast-region" class="toast-region" popover="manual" aria-live="polite"><\/div>/);
  assert.match(html, /<div id="ui-tooltip" class="ui-tooltip" popover="hint" role="tooltip"><\/div>/);
  assert.equal(/id="btn-command-palette"[^>]*\btitle=/.test(html), false);
  assert.match(stylesCss, /\.settings-header h1:focus,\s*\n\.settings-header h1:focus-visible\s*\{\s*outline:\s*none;\s*\}/);
  assert.equal(/\.settings-header h1:focus-visible\s*\{[^}]*var\(--accent\)/.test(stylesCss), false);
  assert.match(stylesCss, /\.usage-header h1:focus,\s*\n\.usage-header h1:focus-visible\s*\{\s*outline:\s*none;\s*\}/);
  assert.equal(/\.usage-header h1:focus-visible\s*\{[^}]*var\(--accent\)/.test(stylesCss), false);
  assert.match(stylesCss, /\.cmd-palette-input:focus,\s*\n\.cmd-palette-input:focus-visible\s*\{\s*outline:\s*none;\s*\}/);
  assert.match(stylesCss, /\.ui-input:focus,\s*\n\.ui-input:focus-visible\s*\{[^}]*outline:\s*none;[^}]*border-color:\s*var\(--border-strong\);/s);
  assert.match(stylesCss, /\.ui-textarea:focus,\s*\n\.ui-textarea:focus-visible\s*\{[^}]*outline:\s*none;[^}]*border-color:\s*var\(--border-strong\);/s);
  assert.match(stylesCss, /\.model-picker-search:focus,\s*\n\.model-picker-search:focus-visible\s*\{[^}]*outline:\s*none;[^}]*border-color:\s*var\(--border-strong\);/s);
  assert.match(stylesCss, /button:focus-visible,\s*\nselect:focus-visible,\s*\ninput\[type="checkbox"\]:focus-visible,\s*\ninput\[type="radio"\]:focus-visible,\s*\ninput\[type="range"\]:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--accent\);/s);
  assert.match(stylesCss, /input:where\(:not\(\[type="checkbox"\],\s*\[type="radio"\],\s*\[type="range"\]\)\):focus,\s*\ninput:where\(:not\(\[type="checkbox"\],\s*\[type="radio"\],\s*\[type="range"\]\)\):focus-visible,\s*\ntextarea:focus,\s*\ntextarea:focus-visible\s*\{\s*outline:\s*none;\s*\}/);
  const accentOutlineBlocks = [...stylesCss.matchAll(/([^{}]+)\{[^}]*outline:\s*2px solid var\(--accent\)/g)].map((m) => m[1]);
  assert.equal(accentOutlineBlocks.some((sel) => /(^|[\s,])(input|textarea):focus-visible\b/.test(sel)), false);
  assert.equal(/color-mix\(/i.test(stylesCss), false);
  assert.equal(/--[a-z0-9-]+-soft/i.test(stylesCss), false);
  assert.equal(/text-transform:\s*uppercase/i.test(stylesCss), false);
  assert.equal(/font-weight:\s*(600|700)\b/i.test(stylesCss), false);
  assert.equal(/\bblur\(/i.test(stylesCss), false);

  // Electron macOS & Windows integrated titlebar rules & login drag strip
  assert.equal(stylesCss.includes(':root[data-desktop-titlebar="macos-inset"]:not([data-desktop-fullscreen="true"])'), true);
  assert.equal(stylesCss.includes(':root[data-desktop-titlebar="windows-overlay"]:not([data-desktop-fullscreen="true"])'), true);
  assert.equal(stylesCss.includes("--win-titlebar-end-inset"), true);
  assert.equal(stylesCss.includes("env(titlebar-area-width"), true);
  assert.equal(stylesCss.includes("-webkit-app-region: drag"), true);
  assert.equal(stylesCss.includes("-webkit-app-region: no-drag"), true);
  assert.match(stylesCss, /body\.sidebar-collapsed\s+\.topbar[\s\S]*?padding-inline-start:\s*84px;/);
  assert.match(stylesCss, /data-desktop-titlebar="windows-overlay"[\s\S]*?body\.inspector-collapsed\s+\.topbar[\s\S]*?padding-inline-end:\s*calc\(var\(--win-titlebar-end-inset\)/);
  assert.match(stylesCss, /data-desktop-titlebar="windows-overlay"[\s\S]*?\.inspector-header[\s\S]*?padding-top:\s*var\(--win-titlebar-overlay-height\);/);
  assert.match(stylesCss, /data-desktop-titlebar="windows-overlay"[\s\S]*?\.ui-dialog\.settings-dialog[\s\S]*?calc\(100dvh - 96px\)/);
  const loginHtml = fs.readFileSync(path.join(ROOT_DIR, "public/login.html"), "utf8");
  assert.equal(loginHtml.includes('data-desktop-titlebar="macos-inset"'), true);
  assert.equal(loginHtml.includes('data-desktop-titlebar="windows-overlay"'), true);
  assert.equal(loginHtml.includes("-webkit-app-region: drag"), true);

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
    parent.children = parent.childNodes.filter((c) => c.nodeType === 1);
    parent.childElementCount = parent.childNodes.length;
    return flat[0] || null;
  }

  function makeNodeBase() {
    return {
      parentNode: null,
      childNodes: [],
      get firstChild() { return this.childNodes[0] || null; },
      get lastChild() { return this.childNodes[this.childNodes.length - 1] || null; },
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

  function makeText(s, parent = null) {
    return Object.assign(makeNodeBase(), {
      nodeType: 3,
      parentNode: parent,
      data: String(s ?? ""),
      get nodeValue() { return this.data; },
      set nodeValue(v) { this.data = String(v ?? ""); },
      get textContent() { return this.data; },
      set textContent(v) { this.data = String(v ?? ""); },
    });
  }

  let allowOverlaySupport = true;
  let win;
  const makeEl = (tag = "DIV", id = "") => {
    const attrs = new Map();
    const classes = new Set();
    const listeners = new Map();
    const styleProps = new Map();
    let popoverOpen = false;
    const el = Object.assign(makeNodeBase(), {
      nodeType: 1,
      id,
      tagName: tag,
      _isDocRoot: id === "prompt-input",
      dataset: {},
      style: {
        setProperty(k, v) { styleProps.set(k, String(v)); },
        getPropertyValue(k) { return styleProps.get(k) || ""; },
        removeProperty(k) { styleProps.delete(k); },
      },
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
            if (
              wanted.some(
                (w) =>
                  w === t ||
                  (w.startsWith("#") && cur.id === w.slice(1)) ||
                  (w.startsWith(".") && cur.classList.contains(w.slice(1))),
              )
            ) {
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
                if (p.startsWith("#")) return c.id === p.slice(1);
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
      replaceChildren(...nodes) { el.childNodes = []; wireParent(el, nodes); },
      focus() { if (win) win.document.activeElement = el; },
      blur() { if (win && win.document.activeElement === el) win.document.activeElement = win.document.body; },
      select() {},
      click() { el.dispatchEvent({ type: "click", target: el, preventDefault() {}, stopPropagation() {} }); },
      scrollTo(opts) { if (opts && typeof opts.top === "number") el.scrollTop = opts.top; },
      scrollIntoView() {},
      getBoundingClientRect() { return { top: 0, left: 0, right: 0, bottom: 0, width: 100, height: 100 }; },
      matches(sel) { return sel === ":popover-open" ? popoverOpen : false; },
      getAnimations() { return []; },
      showPopover() { popoverOpen = true; },
      hidePopover() { popoverOpen = false; },
      showModal() { el.open = true; },
      close() {
        if (!el.open) return;
        el.open = false;
        el.dispatchEvent({ type: "close", target: el });
      },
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
          el.childNodes = s ? [makeText(s, el)] : [];
          el.children = [];
          el.childElementCount = el.childNodes.length;
        },
      },
      isConnected: {
        enumerable: true,
        get() {
          let cur = el;
          while (cur?.parentNode) cur = cur.parentNode;
          return Boolean(
            (cur?.id && htmlIds.has(cur.id)) ||
              cur?.id === "body" ||
              cur?.tagName === "BODY" ||
              cur?._isDocRoot,
          );
        },
      },
    });
    return el;
  };

  const elCache = new Map();
  const getEl = (id) => {
    if (!htmlIds.has(id)) return null;
    if (!elCache.has(id)) {
      const tag =
        id === "cmd-palette-input" || id === "chat-search" || id === "usage-search"
          ? "INPUT"
          : id === "usage-project-select" || id === "usage-pool-select"
            ? "SELECT"
            : id.endsWith("-dialog")
              ? "DIALOG"
              : "DIV";
      elCache.set(id, makeEl(tag, id));
    }
    return elCache.get(id);
  };

  const timers = [];
  const wsInstances = [];
  const fetchLog = [];
  const mcpMockState = {
    gatewayEnabled: true,
    locked: false,
    servers: {
      demo_stdio: {
        enabled: true,
        transport: { type: "stdio", command: "npx", args: ["-y", "demo-mcp"], env: [] },
        nativeShadow: {
          provider: "agy",
          agent: "Antigravity",
          name: "demo_stdio",
          enabled: true,
          canToggleNative: true,
        },
      },
      demo_oauth: {
        enabled: true,
        transport: { type: "http", url: "https://mcp.linear.app/mcp", headers: [], oauth: { enabled: true } },
        oauthStatus: "signed_out",
        signInRequired: true,
      },
    },
    projectOverrides: { p1: { demo_stdio: { enabled: false } } },
  };
  const mcpMockDiscovered = [
    {
      name: "chrome_devtools",
      displayName: "Chrome DevTools",
      suggestedName: "chrome_devtools",
      agent: "Antigravity plugin",
      provider: "agy",
      file: "/home/u/.gemini/antigravity-cli/mcp/chrome_devtools",
      disabled: false,
      readOnlyNative: true,
      toolCount: 33,
      valuesToEnter: [],
    },
    {
      name: "demo_stdio",
      suggestedName: "demo_stdio",
      agent: "Antigravity",
      provider: "agy",
      file: "/home/u/.gemini/config/mcp_config.json",
      disabled: false,
      canToggleNative: true,
      transport: { type: "stdio", command: "npx", args: ["-y", "demo-mcp"], env: [] },
      valuesToEnter: [],
    },
    {
      name: "native_demo",
      suggestedName: "native_demo",
      agent: "Antigravity",
      provider: "agy",
      file: "/home/u/.gemini/config/mcp_config.json",
      disabled: false,
      canToggleNative: true,
      transport: { type: "stdio", command: "npx", args: [], env: [] },
      valuesToEnter: ["API_TOKEN"],
    },
    {
      name: "disabled_native",
      suggestedName: "disabled_native",
      agent: "Antigravity",
      provider: "agy",
      file: "/home/u/.gemini/config/mcp_config.json",
      disabled: true,
      canToggleNative: true,
      transport: { type: "stdio", command: "node", args: ["off.js"], env: [] },
      valuesToEnter: [],
    },
  ];
  const localStore = new Map();
  const sessionStore = new Map();
  const docEl = makeEl("HTML", "html");
  const bodyEl = makeEl("BODY", "body");

  let releaseSlowHistory = null;
  const slowHistoryGate = new Promise((r) => { releaseSlowHistory = r; });
  let slowHistoryUsed = false;
  const deferredHistoryBySid = new Map();
  const deferredEnvBySid = new Map();
  let activeStartViewTransition = null;

  const sessions = [
    { sessionId: "chat-a", cwd: "/home/u/proj-a", title: "Alpha Refactor", updatedAt: "2026-12-05T12:00:00Z", archived: false },
    { sessionId: "chat-b", cwd: "/home/u/proj-a", title: "Beta Fix", updatedAt: "2026-12-05T11:00:00Z", archived: false },
    { sessionId: "chat-prefetch", cwd: "/home/u/proj-b", title: "Prefetch Target", updatedAt: "2026-12-05T10:00:00Z", archived: false },
  ];

  const settingsPanels = ["general", "models", "permissions", "acp", "mcp", "storage", "devices", "security"].map((name) => {
    const navBtn = makeEl("BUTTON");
    navBtn.dataset.panel = name;
    if (name === "general") navBtn.setAttribute("aria-current", "page");
    const panelEl = makeEl("DIV");
    panelEl.dataset.panel = name;
    panelEl.hidden = name !== "general";
    return { navBtn, panelEl };
  });
  const btnCloseSettings = getEl("btn-close-settings");
  if (btnCloseSettings) btnCloseSettings.dataset.dialogClose = "settings-dialog";

  win = {
    navigator: { platform: "Linux x86_64", userAgent: "Mozilla/5.0", clipboard: { async writeText() {} } },
    document: {
      hidden: false,
      activeElement: bodyEl,
      hasFocus: () => true,
      documentElement: docEl,
      body: bodyEl,
      fonts: { ready: Promise.resolve() },
      getElementById: (id) => getEl(id),
      querySelector: () => makeEl(),
      querySelectorAll: (sel) => {
        if (sel === "dialog") {
          return [
            getEl("command-palette-dialog"),
            getEl("settings-dialog"),
            getEl("pair-device-dialog"),
          ].filter(Boolean);
        }
        if (sel === "[data-dialog-close]") return [btnCloseSettings].filter(Boolean);
        if (sel === "#settings-nav [data-panel]") return settingsPanels.map((p) => p.navBtn);
        if (sel === ".settings-panel") return settingsPanels.map((p) => p.panelEl);
        return [];
      },
      createElement: (tag) => makeEl(String(tag || "div").toUpperCase()),
      createElementNS: (_ns, tag) => makeEl(String(tag || "svg").toUpperCase()),
      createTextNode: (t) => makeText(t),
      createDocumentFragment: () => Object.assign(makeEl("#FRAG"), { nodeType: 11 }),
      addEventListener() {},
      removeEventListener() {},
      startViewTransition: (arg) => {
        if (typeof activeStartViewTransition === "function") {
          return activeStartViewTransition(arg);
        }
        if (typeof arg === "function") arg();
        else if (typeof arg?.update === "function") arg.update();
        return {
          ready: Promise.resolve(),
          updateCallbackDone: Promise.resolve(),
          finished: Promise.resolve(),
          skipTransition() {},
        };
      },
    },
    location: { protocol: "http:", host: "127.0.0.1:5003", pathname: "/", search: "", hash: "", origin: "http://127.0.0.1:5003", replace() {} },
    history: { replaceState() {} },
    innerWidth: 1440,
    innerHeight: 900,
    sessionStorage: {
      getItem: (k) => (sessionStore.has(k) ? sessionStore.get(k) : null),
      setItem: (k, v) => sessionStore.set(k, String(v)),
      removeItem: (k) => sessionStore.delete(k),
    },
    localStorage: {
      getItem: (k) => (localStore.has(k) ? localStore.get(k) : null),
      setItem: (k, v) => localStore.set(k, String(v)),
      removeItem: (k) => localStore.delete(k),
    },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    CSS: { supports: (prop) => (prop === "overlay" ? allowOverlaySupport : true), escape: (s) => String(s) },
    HTMLElement: { prototype: {} },
    HTMLButtonElement: { prototype: {} },
    ResizeObserver: class { observe() {} disconnect() {} },
    WebSocket: class {
      static OPEN = 1;
      constructor(url = "") {
        this.url = String(url);
        this.readyState = 1;
        this._h = {};
        wsInstances.push(this);
      }
      addEventListener(t, fn) { (this._h[t] ||= []).push(fn); }
      emitMessage(obj) { (this._h.message || []).forEach((fn) => fn({ data: JSON.stringify(obj) })); }
      send() {}
      close() {}
    },
    requestAnimationFrame: (fn) => { const id = setTimeout(fn, 0); timers.push(id); return id; },
    cancelAnimationFrame: (id) => clearTimeout(id),
    setTimeout: (fn, ms) => { const id = setTimeout(fn, ms); timers.push(id); return id; },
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
    getComputedStyle: () => ({
      display: "block",
      getPropertyValue(k) { return docEl.style.getPropertyValue(k); },
    }),
    fetch: async (url, init = {}) => {
      const clean = String(url).split("?")[0];
      const method = init.method || "GET";
      const reqEntry = {
        url: clean,
        fullUrl: String(url),
        method,
        body: typeof init?.body === "string" ? (() => { try { return JSON.parse(init.body); } catch { return init.body; } })() : init?.body,
        hasSignal: Boolean(init?.signal),
        signal: init?.signal || null,
      };
      fetchLog.push(reqEntry);
      if (clean === "/api/bootstrap") {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              version: "0.3.36",
              acp: { connected: true, version: "1.5.25", name: "Mock ACP" },
              sessions: structuredClone(sessions),
              workspaces: [],
              projects: [],
              skillCommands: [],
              settings: { defaultCwd: "/home/u/proj-a", allowlist: [] },
              usingDefaultPassword: false,
              bindAddr: "127.0.0.1:5003",
            }),
        };
      }
      const histM = /^\/api\/sessions\/([^/]+)\/history$/.exec(clean);
      if (histM) {
        const sid = decodeURIComponent(histM[1]);
        if (sid === "chat-prefetch" && !slowHistoryUsed) {
          slowHistoryUsed = true;
          await slowHistoryGate;
        }
        if (deferredHistoryBySid.has(sid)) {
          await deferredHistoryBySid.get(sid);
        }
        const found = sessions.find((s) => s.sessionId === sid) || null;
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              hasDiskHistory: true,
              source: "disk",
              sessionId: sid,
              cwd: found?.cwd || "/home/u/proj-a",
              title: found?.title || sid,
              messages: [{ id: `m-${sid}-1`, role: "user", text: `hello ${sid}` }],
              acpAttached: true,
            }),
        };
      }
      if (clean === "/api/workspace/environment") {
        const uObj = new URL(url, "http://127.0.0.1");
        const qSid = uObj.searchParams.get("sessionId") || "";
        const qCwd = uObj.searchParams.get("cwd") || "";
        if (deferredEnvBySid.has(qSid)) {
          await deferredEnvBySid.get(qSid);
        }
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              environment: [
                ["Project", qSid || "proj"],
                ["Workspace", qCwd || "None"],
              ],
              context: {
                used: 1234,
                size: 1048576,
                usedPct: 0,
                freeTokens: 1047342,
                breakdown: [],
                topConsumers: [],
              },
              loaded: [],
            }),
        };
      }
      if (/^\/api\/sessions\/([^/]+)\/resume$/.test(clean)) {
        const sid = decodeURIComponent(/^\/api\/sessions\/([^/]+)\/resume$/.exec(clean)[1]);
        return { ok: true, status: 200, text: async () => JSON.stringify({ sessionId: sid, acpAttached: true }) };
      }
      if (clean === "/api/settings") {
        return { ok: true, status: 200, text: async () => JSON.stringify({ defaultCwd: "/home/u/proj-a", allowlist: [] }) };
      }
      if (clean === "/api/auth/sessions") {
        return { ok: true, status: 200, text: async () => JSON.stringify({ sessions: [] }) };
      }
      if (clean === "/api/mcp") {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify(mcpMockState),
        };
      }
      if (clean === "/api/mcp/discover") {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ discovered: mcpMockDiscovered }),
        };
      }
      if (/^\/api\/mcp\/native\/([^/]+)$/.test(clean) && method === "PATCH") {
        const natName = decodeURIComponent(/^\/api\/mcp\/native\/([^/]+)$/.exec(clean)[1]);
        const nextEnabled = Boolean(reqEntry.body?.enabled);
        for (const srv of Object.values(mcpMockState.servers)) {
          if (srv.nativeShadow?.name === natName) srv.nativeShadow.enabled = nextEnabled;
        }
        const discItem = mcpMockDiscovered.find((d) => d.name === natName);
        if (discItem) discItem.disabled = !nextEnabled;
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              ok: true,
              native: { ok: true, name: natName, enabled: nextEnabled, disabled: !nextEnabled },
              state: mcpMockState,
              discovered: mcpMockDiscovered,
            }),
        };
      }
      if (/^\/api\/mcp\/servers\/([^/]+)$/.test(clean)) {
        const srvName = decodeURIComponent(/^\/api\/mcp\/servers\/([^/]+)$/.exec(clean)[1]);
        if (method === "DELETE") {
          delete mcpMockState.servers[srvName];
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({ ok: true, state: mcpMockState, discovered: mcpMockDiscovered }),
          };
        }
        if (method === "POST" || method === "PUT") {
          const shadow = mcpMockState.servers[srvName]?.nativeShadow || undefined;
          mcpMockState.servers[srvName] = {
            enabled: reqEntry.body?.enabled !== false,
            transport: reqEntry.body?.transport,
            ...(shadow ? { nativeShadow: shadow } : {}),
          };
          let nativeAction = null;
          if (method === "POST" && reqEntry.body?.disableNative?.name) {
            const natName = reqEntry.body.disableNative.name;
            const dItem = mcpMockDiscovered.find((d) => d.name === natName);
            if (dItem) dItem.disabled = true;
            mcpMockState.servers[srvName].nativeShadow = {
              provider: "agy",
              agent: "Antigravity",
              name: natName,
              enabled: false,
              canToggleNative: true,
            };
            nativeAction = { action: "disable", name: natName, ok: true };
          }
          return {
            ok: true,
            status: method === "POST" ? 201 : 200,
            text: async () =>
              JSON.stringify({
                ok: true,
                state: mcpMockState,
                discovered: mcpMockDiscovered,
                ...(nativeAction ? { nativeAction } : {}),
              }),
          };
        }
      }
      if (/^\/api\/sessions\/([^/]+)\/prompt$/.test(clean)) {
        return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, busy: true }) };
      }
      return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, isGitRepo: false, files: [], nodes: [], available: false, members: [], messages: [] }) };
    },
  };
  win.window = win;
  win.globalThis = win;
  win.console = console;
  win.AbortController = AbortController;
  win.URL = URL;
  win.URLSearchParams = URLSearchParams;
  win.structuredClone = structuredClone;
  win.TextEncoder = TextEncoder;

  try {
    vm.runInNewContext(usageJs, win, { filename: "public/usage_ui.js" });
    vm.runInNewContext(mathJs, win, { filename: "public/math_renderer.js" });
    vm.runInNewContext(
      js +
        "\nglobalThis.__testExports = { state, getEl: (id) => document.getElementById(id), selectSession, sendPromptText, setView, openSettingsView, closeSettingsModal, activateSettingsPanel, syncSettingsNavIndicator, syncSettingsSubpanelSummaries, syncSettingsUIFromState, showToast, applySidebarWidth, clampInspectorWidth, scoreFuzzyMatch, scheduleSessionPrefetch, cancelScheduledSessionPrefetch, saveScrollPositionForSession, restoreScrollPositionForSession, getOrderedVisibleSidebarSessions, refreshEnvironment, renderEnvironmentPane, reconcileCachedSession, switchInspectorTab, normalizeHexColor, getContrastingFg, computeCustomAccentVars, computeCustomBgVars, applyAppearanceColors, isEditableElement, isTextEditableElement, loadMcpPanelData, renderMcpPanel, openMcpServerDialog, openMcpCopyDialog, renderApiKeys, RECONCILE_FRESH_MS };",
      win,
      { filename: "public/app.js" },
    );
    await new Promise((r) => setTimeout(r, 40));
    const ex = win.__testExports;
    assert.equal(ex.state.activeChatId, "chat-a");

    // 2. Window focus dimming
    assert.equal(bodyEl.classList.contains("window-unfocused"), false);
    win.dispatchEvent({ type: "blur" });
    assert.equal(bodyEl.classList.contains("window-unfocused"), true);
    win.dispatchEvent({ type: "focus" });
    assert.equal(bodyEl.classList.contains("window-unfocused"), false);

    // 3. Left sidebar resizing & clamping + dblclick reset
    assert.equal(ex.applySidebarWidth(100, true), 210);
    assert.equal(ex.applySidebarWidth(340, true), 340);
    assert.equal(localStore.get("agyremote_sidebar_width"), "340");
    assert.equal(docEl.style.getPropertyValue("--sidebar-width"), "340px");
    // Inspector clamping respects custom sidebar width (1440 - 340 - 300 = 800)
    assert.equal(ex.clampInspectorWidth(900), 800);
    getEl("sidebar-resizer").dispatchEvent({ type: "dblclick" });
    assert.equal(docEl.style.getPropertyValue("--sidebar-width"), "264px");
    assert.equal(localStore.get("agyremote_sidebar_width"), "264");

    // 4. Per-chat scroll position memory
    const msgScroll = getEl("message-scroll");
    msgScroll.scrollHeight = 2200;
    msgScroll.clientHeight = 600;
    msgScroll.scrollTop = 410; // dist = 1190 >= 90 -> saved as scrolled-up
    await ex.selectSession("chat-b", "/home/u/proj-a");
    assert.equal(ex.state.scrollPositions.get("chat-a")?.scrollTop, 410);
    assert.equal(ex.state.scrollPositions.get("chat-a")?.atBottom, false);
    // chat-b starts at bottom
    msgScroll.scrollTop = 1600;
    await ex.selectSession("chat-a", "/home/u/proj-a");
    assert.equal(msgScroll.scrollTop, 410);
    // Sending a prompt clears saved scroll memory
    await ex.sendPromptText("Follow up");
    assert.equal(ex.state.scrollPositions.has("chat-a"), false);
    ex.state.activeSession.busy = false;

    // 5. Hover-prefetching uncached chats & coalescing mid-flight clicks
    // Hovering active or cached chats emits zero /history fetches
    const logBeforeSkip = fetchLog.length;
    ex.scheduleSessionPrefetch(sessions[0]); // active chat-a
    await new Promise((r) => setTimeout(r, 150));
    ex.scheduleSessionPrefetch(sessions[1]); // already cached chat-b
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(
      fetchLog.slice(logBeforeSkip).some((r) => r.url.endsWith("/history")),
      false,
    );

    // Hovering uncached chat-prefetch triggers 1 read-only GET /history and coalesces with selectSession()
    const chatPrefetchRowBtn = getEl("chat-list").querySelectorAll(".chat-item").find((b) =>
      (b.textContent || "").includes("Prefetch Target"),
    );
    assert.ok(chatPrefetchRowBtn);
    const logBeforePrefetch = fetchLog.length;
    chatPrefetchRowBtn.dispatchEvent({ type: "pointerenter", pointerType: "mouse" });
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(
      fetchLog.filter((r, i) => i >= logBeforePrefetch && r.url.endsWith("/chat-prefetch/history") && r.method === "GET").length,
      1,
    );
    assert.equal(
      fetchLog.slice(logBeforePrefetch).some((r) => r.url.endsWith("/load")),
      false,
    );

    const clickSelectPromise = ex.selectSession("chat-prefetch", "/home/u/proj-b");
    releaseSlowHistory();
    await clickSelectPromise;
    // Still exactly 1 GET /history call (coalesced, zero duplicate fetch)
    assert.equal(
      fetchLog.filter((r, i) => i >= logBeforePrefetch && r.url.endsWith("/chat-prefetch/history")).length,
      1,
    );
    assert.equal(ex.state.activeChatId, "chat-prefetch");
    assert.equal(ex.state.loadedCache.has("chat-prefetch"), true);

    // 6. Command palette fuzzy scoring & keyboard workflow + global shortcuts
    assert.ok(ex.scoreFuzzyMatch("alpha", "Alpha Refactor") > ex.scoreFuzzyMatch("ar", "Alpha Refactor"));
    assert.equal(ex.scoreFuzzyMatch("zzz", "Alpha Refactor"), -1);

    const fireKey = (opts) => {
      let prevented = false;
      win.dispatchEvent({
        type: "keydown",
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        defaultPrevented: false,
        isComposing: false,
        keyCode: 0,
        preventDefault() { prevented = true; },
        ...opts,
      });
      return prevented;
    };

    const paletteDialog = getEl("command-palette-dialog");
    const paletteInput = getEl("cmd-palette-input");
    const uiTooltip = getEl("ui-tooltip");
    const cmdBtn = getEl("btn-command-palette");

    // Hovering sidebar Ctrl-K trigger opens #ui-tooltip without native title duplication
    assert.equal(cmdBtn.hasAttribute("title"), false);
    cmdBtn.dispatchEvent({ type: "pointerenter", pointerType: "mouse" });
    await new Promise((r) => setTimeout(r, 250));
    assert.equal(uiTooltip.classList.contains("is-open"), true);
    assert.match(uiTooltip.textContent, /Command palette/);
    assert.match(uiTooltip.textContent, /Ctrl\+K/);
    assert.equal(cmdBtn.getAttribute("aria-describedby"), "ui-tooltip");
    cmdBtn.dispatchEvent({ type: "pointerleave" });
    await new Promise((r) => setTimeout(r, 130));
    assert.equal(uiTooltip.classList.contains("is-open"), false);
    assert.equal(cmdBtn.getAttribute("aria-describedby"), null);

    assert.equal(fireKey({ ctrlKey: true, key: "k", code: "KeyK" }), true);
    assert.equal(paletteDialog.open, true);

    // Hovering Ctrl-K items shows rich tooltip; moving to sibling switches in 0ms; scroll/input hides it
    const paletteRows = getEl("cmd-palette-list").querySelectorAll(".cmd-palette-item");
    assert.ok(paletteRows.length >= 2);
    paletteRows[0].dispatchEvent({ type: "pointerenter", pointerType: "mouse" });
    await new Promise((r) => setTimeout(r, 230));
    assert.equal(uiTooltip.classList.contains("is-open"), true);
    assert.match(uiTooltip.textContent, /Alpha Refactor/);
    assert.match(uiTooltip.textContent, /~\/proj-a/);
    assert.match(uiTooltip.textContent, /Antigravity/);
    assert.equal(paletteRows[0].getAttribute("aria-describedby"), "ui-tooltip");

    paletteRows[1].dispatchEvent({ type: "pointerenter", pointerType: "mouse" });
    assert.equal(uiTooltip.classList.contains("is-open"), true);
    assert.match(uiTooltip.textContent, /Beta Fix/);
    assert.equal(paletteRows[0].getAttribute("aria-describedby"), null);
    assert.equal(paletteRows[1].getAttribute("aria-describedby"), "ui-tooltip");

    getEl("cmd-palette-list").dispatchEvent({ type: "scroll" });
    assert.equal(uiTooltip.classList.contains("is-open"), false);

    // Keyboard navigation reveals tooltip after short dwell, and filtering hides it immediately
    paletteInput.dispatchEvent({
      type: "keydown",
      key: "ArrowDown",
      code: "ArrowDown",
      isComposing: false,
      keyCode: 40,
      preventDefault() {},
    });
    await new Promise((r) => setTimeout(r, 380));
    assert.equal(uiTooltip.classList.contains("is-open"), true);

    // Filter to Terminal command and run via Enter
    paletteInput.value = "terminal";
    paletteInput.dispatchEvent({ type: "input" });
    assert.equal(uiTooltip.classList.contains("is-open"), false);
    paletteInput.dispatchEvent({
      type: "keydown",
      key: "Enter",
      code: "Enter",
      isComposing: false,
      keyCode: 13,
      preventDefault() {},
    });
    assert.equal(paletteDialog.open, false);
    assert.equal(uiTooltip.classList.contains("is-open"), false);
    assert.equal(bodyEl.classList.contains("inspector-collapsed"), false);
    assert.equal(ex.state.activeInspectorTab, "terminal");

    // Re-open & toggle closed with Cmd/Ctrl+K (both modern top-layer and [data-closing] fallback)
    assert.equal(fireKey({ metaKey: true, key: "k", code: "KeyK" }), true);
    assert.equal(paletteDialog.open, true);
    assert.equal(fireKey({ metaKey: true, key: "k", code: "KeyK" }), true);
    assert.equal(paletteDialog.open, false);

    // Simulate browser without CSS.supports("overlay") using [data-closing] exit fallback + mid-close re-open
    allowOverlaySupport = false;
    let releasePaletteAnim = null;
    paletteDialog.getAnimations = () => [{
      finished: new Promise((r) => { releasePaletteAnim = r; }),
    }];
    let showModalCalls = 0;
    const origShowModal = paletteDialog.showModal;
    paletteDialog.showModal = () => {
      if (paletteDialog.open) throw new Error("InvalidStateError: dialog already open");
      showModalCalls += 1;
      origShowModal();
    };
    assert.equal(fireKey({ ctrlKey: true, key: "k", code: "KeyK" }), true);
    assert.equal(paletteDialog.open, true);
    assert.equal(showModalCalls, 1);
    assert.equal(fireKey({ ctrlKey: true, key: "k", code: "KeyK" }), true);
    assert.equal(paletteDialog.hasAttribute("data-closing"), true);
    assert.equal(paletteDialog.open, true);
    // Re-open mid-close via Ctrl+K must clear [data-closing] and NOT call showModal again while open
    assert.equal(fireKey({ ctrlKey: true, key: "k", code: "KeyK" }), true);
    assert.equal(paletteDialog.hasAttribute("data-closing"), false);
    assert.equal(paletteDialog.open, true);
    assert.equal(showModalCalls, 1);
    releasePaletteAnim?.();
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(paletteDialog.open, true);

    // Close again and let fallback animation finish -> closes dialog cleanly
    assert.equal(fireKey({ ctrlKey: true, key: "k", code: "KeyK" }), true);
    assert.equal(paletteDialog.hasAttribute("data-closing"), true);
    releasePaletteAnim?.();
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(paletteDialog.hasAttribute("data-closing"), false);
    assert.equal(paletteDialog.open, false);
    allowOverlaySupport = true;
    paletteDialog.getAnimations = () => [];
    paletteDialog.showModal = origShowModal;

    // Cmd/Ctrl+B toggles sidebar; Cmd/Ctrl+\ toggles inspector
    assert.equal(fireKey({ ctrlKey: true, key: "b", code: "KeyB" }), true);
    assert.equal(bodyEl.classList.contains("sidebar-collapsed"), true);
    assert.equal(fireKey({ ctrlKey: true, key: "b", code: "KeyB" }), true);
    assert.equal(bodyEl.classList.contains("sidebar-collapsed"), false);

    assert.equal(fireKey({ ctrlKey: true, key: "\\", code: "Backslash" }), true);
    assert.equal(bodyEl.classList.contains("inspector-collapsed"), true);

    // Alt+1..5 switches inspector tabs (including macOS Option special character with Digit5)
    assert.equal(fireKey({ altKey: true, key: "∞", code: "Digit5" }), true);
    assert.equal(bodyEl.classList.contains("inspector-collapsed"), false);
    assert.equal(ex.state.activeInspectorTab, "files");

    // Alt+ArrowUp / Alt+ArrowDown steps through visible sidebar chats
    await ex.selectSession("chat-a", "/home/u/proj-a");
    assert.equal(fireKey({ altKey: true, key: "ArrowDown", code: "ArrowDown" }), true);
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(ex.state.activeChatId, "chat-b");
    assert.equal(fireKey({ altKey: true, key: "ArrowUp", code: "ArrowUp" }), true);
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(ex.state.activeChatId, "chat-a");

    // '/' focuses composer outside editable controls, but NOT inside an input or Terminal
    bodyEl.focus();
    assert.equal(fireKey({ key: "/", code: "Slash" }), true);
    assert.equal(win.document.activeElement, getEl("prompt-input"));

    getEl("chat-search").focus();
    assert.equal(fireKey({ key: "/", code: "Slash" }), false);

    // Checkbox/switch toggles (default .value === "on") must NOT block '/' or Escape in Usage
    const fakeCheckbox = win.document.createElement("input");
    fakeCheckbox.type = "checkbox";
    fakeCheckbox.value = "on";
    assert.equal(ex.isTextEditableElement(fakeCheckbox), false);
    assert.equal(ex.isEditableElement(fakeCheckbox), false);
    fakeCheckbox.focus();
    assert.equal(fireKey({ key: "/", code: "Slash" }), true);
    assert.equal(win.document.activeElement, getEl("prompt-input"));

    ex.setView("usage");
    assert.equal(ex.state.inUsage, true);
    fakeCheckbox.focus();
    assert.equal(fireKey({ key: "Escape", code: "Escape" }), true);
    assert.equal(ex.state.inUsage, false);
    assert.equal(ex.state.activeView, "chat");

    ex.setView("usage");
    const projSel = getEl("usage-project-select");
    projSel.value = "all";
    projSel.focus();
    assert.equal(fireKey({ key: "Escape", code: "Escape" }), true);
    assert.equal(ex.state.inUsage, false);

    ex.setView("usage");
    const usageSearch = getEl("usage-search");
    usageSearch.type = "search";
    usageSearch.value = "claude";
    usageSearch.focus();
    assert.equal(fireKey({ key: "Escape", code: "Escape" }), true);
    assert.equal(usageSearch.value, "");
    assert.equal(ex.state.inUsage, true);
    assert.equal(fireKey({ key: "Escape", code: "Escape" }), true);
    assert.equal(ex.state.inUsage, false);
    assert.equal(ex.state.activeView, "chat");

    const termHost = makeEl("DIV");
    termHost.classList.add("term-input");
    termHost.focus();
    assert.equal(fireKey({ ctrlKey: true, key: "k", code: "KeyK" }), false);
    assert.equal(paletteDialog.open, false);

    // Alt+N opens New Chat draft
    bodyEl.focus();
    assert.equal(fireKey({ altKey: true, key: "n", code: "KeyN" }), true);
    assert.equal(ex.state.draftNewChat, true);

    // 7. Floating Settings modal popup (#settings-dialog) & top-layer toast promotion
    const settingsDialog = getEl("settings-dialog");
    const openSettingsBtn = getEl("btn-open-settings");
    const pairDialog = getEl("pair-device-dialog");
    const toastRegion = getEl("toast-region");
    const viewChat = getEl("view-chat");

    assert.equal(fireKey({ ctrlKey: true, key: ",", code: "Comma" }), true);
    assert.equal(settingsDialog.open, true);
    assert.equal(ex.state.inSettings, true);
    assert.equal(ex.state.activeView, "chat");
    assert.equal(viewChat.hidden, false);
    assert.equal(openSettingsBtn.getAttribute("aria-expanded"), "true");

    // Toast promotes #toast-region above modal backdrop
    ex.showToast("Settings saved");
    assert.equal(toastRegion.matches(":popover-open"), true);

    // Stacked child modal prevents Cmd/Ctrl+, from closing #settings-dialog underneath
    pairDialog.showModal();
    assert.equal(fireKey({ ctrlKey: true, key: ",", code: "Comma" }), false);
    assert.equal(settingsDialog.open, true);
    pairDialog.close();

    // Cmd/Ctrl+, toggles Settings modal closed cleanly
    assert.equal(fireKey({ ctrlKey: true, key: ",", code: "Comma" }), true);
    assert.equal(settingsDialog.open, false);
    assert.equal(ex.state.inSettings, false);
    assert.equal(openSettingsBtn.getAttribute("aria-expanded"), "false");

    // Clicking sidebar trigger opens modal, close button dismisses it, and spoke shortcut targets Devices
    openSettingsBtn.click();
    assert.equal(settingsDialog.open, true);
    getEl("btn-close-settings").click();
    assert.equal(settingsDialog.open, false);
    assert.equal(ex.state.inSettings, false);

    ex.openSettingsView("devices");
    assert.equal(settingsDialog.open, true);
    assert.equal(ex.state.activeSettingsPanel, "devices");
    ex.setView("chat");
    assert.equal(settingsDialog.open, false);

    // Simulate browser without top-layer exit support using [data-closing] fallback + mid-close re-open
    allowOverlaySupport = false;
    let releaseSettingsAnim = null;
    settingsDialog.getAnimations = () => [{
      finished: new Promise((r) => { releaseSettingsAnim = r; }),
    }];
    let settingsShowModalCalls = 0;
    const origSettingsShowModal = settingsDialog.showModal;
    settingsDialog.showModal = () => {
      if (settingsDialog.open) throw new Error("InvalidStateError: dialog already open");
      settingsShowModalCalls += 1;
      origSettingsShowModal();
    };
    assert.equal(fireKey({ ctrlKey: true, key: ",", code: "Comma" }), true);
    assert.equal(settingsDialog.open, true);
    assert.equal(settingsShowModalCalls, 1);
    assert.equal(fireKey({ ctrlKey: true, key: ",", code: "Comma" }), true);
    assert.equal(settingsDialog.hasAttribute("data-closing"), true);
    assert.equal(settingsDialog.open, true);
    assert.equal(ex.state.inSettings, false);
    // Re-open mid-close via Ctrl+, clears [data-closing] without calling showModal again
    assert.equal(fireKey({ ctrlKey: true, key: ",", code: "Comma" }), true);
    assert.equal(settingsDialog.hasAttribute("data-closing"), false);
    assert.equal(settingsDialog.open, true);
    assert.equal(settingsShowModalCalls, 1);
    assert.equal(ex.state.inSettings, true);
    releaseSettingsAnim?.();
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(settingsDialog.open, true);

    // Close via close button -> awaits fallback animation then closes cleanly
    getEl("btn-close-settings").click();
    assert.equal(settingsDialog.hasAttribute("data-closing"), true);
    releaseSettingsAnim?.();
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(settingsDialog.hasAttribute("data-closing"), false);
    assert.equal(settingsDialog.open, false);
    allowOverlaySupport = true;
    settingsDialog.getAnimations = () => [];
    settingsDialog.showModal = origSettingsShowModal;

    // 8. Rapid cycling across uncached/cached chats: zero aborted GET /history, coalescing, cache warming, and reconcile freshness/dedupe
    const cycleSessions = [
      { sessionId: "cycle-a", cwd: "/home/u/proj-a", title: "Cycle A", updatedAt: "2026-12-06T12:00:00Z", archived: false },
      { sessionId: "cycle-b", cwd: "/home/u/proj-b", title: "Cycle B", updatedAt: "2026-12-06T11:00:00Z", archived: false },
      { sessionId: "cycle-c", cwd: "/home/u/proj-a", title: "Cycle C", updatedAt: "2026-12-06T10:00:00Z", archived: false },
      { sessionId: "cycle-fresh", cwd: "/home/u/proj-a", title: "Cycle Fresh", updatedAt: "2026-12-06T09:00:00Z", archived: false },
    ];
    sessions.push(...cycleSessions);
    ex.state.sessions.push(...cycleSessions);
    for (const s of cycleSessions) ex.state.loadedCache.delete(s.sessionId);

    const makeGate = () => {
      let release;
      const promise = new Promise((r) => { release = r; });
      return { promise, release };
    };
    const gateA = makeGate();
    const gateB = makeGate();
    const gateC = makeGate();
    deferredHistoryBySid.set("cycle-a", gateA.promise);
    deferredHistoryBySid.set("cycle-b", gateB.promise);
    deferredHistoryBySid.set("cycle-c", gateC.promise);

    const logCycleStart = fetchLog.length;
    const pCycleA1 = ex.selectSession("cycle-a", "/home/u/proj-a");
    const pCycleA2 = ex.selectSession("cycle-a", "/home/u/proj-a");
    const pCycleB = ex.selectSession("cycle-b", "/home/u/proj-b");
    const pCycleC = ex.selectSession("cycle-c", "/home/u/proj-a");

    assert.equal(ex.state.activeChatId, "cycle-c");
    const cycleHistReqs = fetchLog.slice(logCycleStart).filter((r) => r.method === "GET" && r.url.endsWith("/history"));
    assert.equal(cycleHistReqs.length, 3);
    assert.equal(cycleHistReqs.every((r) => r.hasSignal === false && !r.signal?.aborted), true);
    assert.equal(cycleHistReqs.filter((r) => r.url.includes("/cycle-a/")).length, 1);

    // Resolving cycle-a while cycle-c is active warms loadedCache without clobbering active cycle-c DOM
    deferredHistoryBySid.delete("cycle-a");
    gateA.release();
    await Promise.all([pCycleA1, pCycleA2]);
    assert.equal(ex.state.loadedCache.has("cycle-a"), true);
    assert.equal(ex.state.activeChatId, "cycle-c");
    assert.equal(getEl("active-chat-title").textContent, "Cycle C");

    deferredHistoryBySid.delete("cycle-b");
    deferredHistoryBySid.delete("cycle-c");
    gateB.release();
    gateC.release();
    await Promise.all([pCycleB, pCycleC]);
    assert.equal(ex.state.activeChatId, "cycle-c");

    // Switching back to freshly cached cycle-a within RECONCILE_FRESH_MS skips redundant GET /history reconcile
    const logFreshCached = fetchLog.length;
    await ex.selectSession("cycle-a", "/home/u/proj-a");
    assert.equal(
      fetchLog.slice(logFreshCached).filter((r) => r.url.includes("/cycle-a/history")).length,
      0,
    );

    // Hover-prefetching cycle-fresh then selecting it skips redundant reconcile too
    const logHoverFresh = fetchLog.length;
    ex.scheduleSessionPrefetch(cycleSessions[3]);
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(ex.state.loadedCache.has("cycle-fresh"), true);
    await ex.selectSession("cycle-fresh", "/home/u/proj-a");
    assert.equal(
      fetchLog.slice(logHoverFresh).filter((r) => r.url.includes("/cycle-fresh/history")).length,
      1,
    );

    // Concurrent reconcileCachedSession calls deduplicate via state.reconcileInFlight
    const gateRec = makeGate();
    deferredHistoryBySid.set("cycle-a", gateRec.promise);
    const logRecStart = fetchLog.length;
    const rec1 = ex.reconcileCachedSession("cycle-a", "/home/u/proj-a");
    const rec2 = ex.reconcileCachedSession("cycle-a", "/home/u/proj-a");
    assert.equal(ex.state.reconcileInFlight.has("cycle-a"), true);
    assert.equal(
      fetchLog.slice(logRecStart).filter((r) => r.url.includes("/cycle-a/history")).length,
      1,
    );
    deferredHistoryBySid.delete("cycle-a");
    gateRec.release();
    await Promise.all([rec1, rec2]);
    assert.equal(ex.state.reconcileInFlight.has("cycle-a"), false);

    // 9. Environment parallel load, loading indicator, envCache instant switch & stale loading deadlock recovery
    const envCycleSessions = [
      { sessionId: "env-1", cwd: "/home/u/proj-a", title: "Env One", updatedAt: "2026-12-06T12:00:00Z", archived: false },
      { sessionId: "env-2", cwd: "/home/u/proj-b", title: "Env Two", updatedAt: "2026-12-06T11:00:00Z", archived: false },
    ];
    sessions.push(...envCycleSessions);
    ex.state.sessions.push(...envCycleSessions);
    ex.state.activeInspectorTab = "environment";
    const gateEnv1Hist = makeGate();
    const gateEnv1Data = makeGate();
    deferredHistoryBySid.set("env-1", gateEnv1Hist.promise);
    deferredEnvBySid.set("env-1", gateEnv1Data.promise);

    const logEnvStart = fetchLog.length;
    const pEnv1 = ex.selectSession("env-1", "/home/u/proj-a");
    await new Promise((r) => setTimeout(r, 5));
    // /api/workspace/environment starts immediately in parallel with /history
    assert.equal(
      fetchLog.slice(logEnvStart).filter((r) => r.url === "/api/workspace/environment" && r.fullUrl.includes("sessionId=env-1")).length,
      1,
    );
    const loadingText = getEl("inspector-content").textContent;
    assert.match(loadingText, /Loading environment…/);
    assert.match(loadingText, /Context window · Loading…/);
    assert.match(loadingText, /Loading artifacts and rules…/);
    assert.equal(loadingText.includes("0 / 1.0M (0%)"), false);

    deferredHistoryBySid.delete("env-1");
    deferredEnvBySid.delete("env-1");
    gateEnv1Hist.release();
    gateEnv1Data.release();
    await pEnv1;
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(
      fetchLog.slice(logEnvStart).filter((r) => r.url === "/api/workspace/environment" && r.fullUrl.includes("sessionId=env-1")).length,
      1,
    );
    assert.equal(ex.state.envState.dataKey, "env-1:/home/u/proj-a:agy");
    assert.equal(ex.state.envCache.has("env-1:/home/u/proj-a:agy"), true);
    assert.match(getEl("inspector-content").textContent, /1\.2K \/ 1\.0M/);

    await ex.selectSession("env-2", "/home/u/proj-b");
    await new Promise((r) => setTimeout(r, 15));

    // Returning to env-1 renders cached envData instantaneously even while background refresh is deferred
    const gateEnv1Revisit = makeGate();
    deferredEnvBySid.set("env-1", gateEnv1Revisit.promise);
    await ex.selectSession("env-1", "/home/u/proj-a");
    assert.match(getEl("inspector-content").textContent, /1\.2K \/ 1\.0M/);
    assert.equal(getEl("inspector-content").textContent.includes("Loading environment…"), false);
    deferredEnvBySid.delete("env-1");
    gateEnv1Revisit.release();
    await new Promise((r) => setTimeout(r, 15));

    // Stale refreshEnvironment response (cwd changes mid-flight while reqId === reqSeq) never deadlocks loading=true
    const gateEnvStale = makeGate();
    deferredEnvBySid.set("env-1", gateEnvStale.promise);
    const pStaleEnv = ex.refreshEnvironment({ force: true });
    assert.equal(ex.state.envState.loading, true);
    ex.state.activeSession.cwd = "/home/u/proj-b";
    deferredEnvBySid.delete("env-1");
    gateEnvStale.release();
    await pStaleEnv;
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(ex.state.envState.loading, false);
    assert.equal(ex.state.envState.dataKey, "env-1:/home/u/proj-b:agy");

    // 10. Rapid switchInspectorTab() skips overlapping View Transitions, survives rejected promises & throwing startViewTransition
    bodyEl.classList.remove("inspector-collapsed");
    ex.state.inUsage = false;
    ex.state.activeInspectorTab = "environment";
    let skipCalls = 0;
    let releaseVt1;
    const vt1Finished = new Promise((r) => { releaseVt1 = r; });
    activeStartViewTransition = ({ update }) => {
      update();
      return {
        ready: Promise.reject(new Error("vt ready aborted")),
        updateCallbackDone: Promise.reject(new Error("vt update aborted")),
        finished: vt1Finished,
        skipTransition() { skipCalls += 1; },
      };
    };
    ex.switchInspectorTab("changes", { animate: true });
    assert.equal(ex.state.activeInspectorTab, "changes");
    ex.switchInspectorTab("environment", { animate: true });
    assert.equal(skipCalls, 1);
    assert.equal(ex.state.activeInspectorTab, "environment");
    assert.match(getEl("inspector-content").textContent, /1\.2K \/ 1\.0M/);
    releaseVt1();
    await new Promise((r) => setTimeout(r, 10));

    activeStartViewTransition = () => {
      throw new Error("startViewTransition unsupported");
    };
    ex.switchInspectorTab("files", { animate: true });
    assert.equal(ex.state.activeInspectorTab, "files");
    activeStartViewTransition = null;

    // 11. Settings navigation highlights active tab with aria-current="page" and slides #settings-nav-indicator
    const navBtns63 = settingsPanels.map((p) => p.navBtn);
    const settingsNav = getEl("settings-nav");
    const navIndicator = getEl("settings-nav-indicator");
    ex.syncSettingsNavIndicator({ animate: false });
    assert.equal(settingsNav.classList.contains("has-indicator"), false);

    navBtns63[0].offsetLeft = 10;
    navBtns63[0].offsetTop = 12;
    navBtns63[0].offsetWidth = 184;
    navBtns63[0].offsetHeight = 34;
    navBtns63[1].offsetLeft = 10;
    navBtns63[1].offsetTop = 49;
    navBtns63[1].offsetWidth = 184;
    navBtns63[1].offsetHeight = 34;

    settingsNav.dispatchEvent({ type: "click", target: { closest: () => navBtns63[0] } });
    assert.equal(navBtns63[0].getAttribute("aria-current"), "page");
    assert.equal(settingsNav.classList.contains("has-indicator"), true);
    assert.equal(navIndicator.style.transform, "translate3d(10px, 12px, 0)");
    assert.equal(navIndicator.style.width, "184px");
    assert.equal(navIndicator.style.height, "34px");

    settingsNav.dispatchEvent({ type: "click", target: { closest: () => navBtns63[1] } });
    assert.equal(navBtns63[0].getAttribute("aria-current"), null);
    assert.equal(navBtns63[1].getAttribute("aria-current"), "page");
    assert.equal(settingsPanels[1].panelEl.hidden, false);
    assert.equal(settingsPanels[0].panelEl.hidden, true);
    assert.equal(settingsNav.classList.contains("is-indicator-animated"), true);
    assert.equal(navIndicator.style.transform, "translate3d(10px, 49px, 0)");

    navBtns63[1].offsetWidth = 0;
    ex.syncSettingsNavIndicator({ animate: false });
    assert.equal(settingsNav.classList.contains("has-indicator"), false);
    assert.equal(settingsNav.classList.contains("is-indicator-animated"), false);

    // 12. Accent color & Background color appearance presets + custom hex derivation (Iris + Pure defaults) + summary pill
    assert.match(stylesCss, /--bg-canvas:\s*light-dark\(#ffffff,\s*#0b0b0c\)/);
    assert.match(stylesCss, /--accent:\s*light-dark\(#6d4eb3,\s*#a78bfa\)/);
    assert.match(stylesCss, /--accent-fg:\s*light-dark\(#ffffff,\s*#1a1917\)/);
    assert.match(stylesCss, /--claude:\s*light-dark\(#c96442,\s*#d97757\)/);
    assert.match(stylesCss, /:root\[data-accent="terracotta"\]/);
    assert.match(stylesCss, /:root\[data-bg-theme="warm"\]/);
    assert.equal(ex.state.settings.accentPreset, "violet");
    assert.equal(ex.state.settings.bgPreset, "neutral");
    assert.equal(getEl("settings-summary-accent-label").textContent, "Iris");
    assert.equal(getEl("settings-summary-bg-label").textContent, "Pure");
    assert.equal(getEl("settings-summary-accent-dot").style.background, "#6D4EB3");
    assert.equal(getEl("settings-summary-bg-dot").style.background, "#FFFFFF");

    assert.equal(ex.normalizeHexColor("#3a7bd5"), "#3A7BD5");
    assert.equal(ex.normalizeHexColor("  c96442 "), "#C96442");
    assert.equal(ex.normalizeHexColor("bad"), null);
    assert.equal(ex.getContrastingFg("#2B6CB0"), "#ffffff");
    assert.equal(ex.getContrastingFg("#E6E4DE"), "#1a1917");

    ex.applyAppearanceColors({ accentPreset: "terracotta", accentCustom: "", bgPreset: "warm", bgCustom: "" });
    assert.equal(docEl.dataset.accent, "terracotta");
    assert.equal(docEl.dataset.bgTheme, "warm");
    assert.equal(localStore.get("agyremote-accent-preset"), "terracotta");
    assert.equal(localStore.get("agyremote-bg-preset"), "warm");
    assert.equal(getEl("settings-summary-accent-label").textContent, "Terracotta");
    assert.equal(getEl("settings-summary-bg-label").textContent, "Warm");
    assert.equal(getEl("settings-summary-accent-dot").style.background, "#C96442");
    assert.equal(getEl("settings-summary-bg-dot").style.background, "#FAF9F5");

    ex.applyAppearanceColors({ accentPreset: "blue", accentCustom: "", bgPreset: "slate", bgCustom: "" });
    assert.equal(docEl.dataset.accent, "blue");
    assert.equal(docEl.dataset.bgTheme, "slate");
    assert.equal(localStore.get("agyremote-accent-preset"), "blue");
    assert.equal(localStore.get("agyremote-bg-preset"), "slate");

    ex.applyAppearanceColors({ accentCustom: "#E6E4DE", bgCustom: "#05070A" });
    assert.equal(docEl.dataset.accent, undefined);
    assert.equal(docEl.dataset.bgTheme, undefined);
    assert.equal(docEl.style.getPropertyValue("--accent"), "#E6E4DE");
    assert.equal(docEl.style.getPropertyValue("--accent-fg"), "#1a1917");
    assert.equal(docEl.style.getPropertyValue("--bg-canvas"), "#05070A");
    assert.equal(docEl.style.getPropertyValue("color-scheme"), "dark");
    assert.equal(localStore.get("agyremote-custom-color-scheme"), "dark");
    assert.ok(localStore.has("agyremote-custom-theme-vars"));
    assert.equal(getEl("settings-summary-accent-label").textContent, "#e6e4de");
    assert.equal(getEl("settings-summary-bg-label").textContent, "#05070a");

    ex.applyAppearanceColors({ accentPreset: "default", accentCustom: "", bgPreset: "default", bgCustom: "" });
    assert.equal(ex.state.settings.accentPreset, "violet");
    assert.equal(ex.state.settings.bgPreset, "neutral");
    assert.equal(docEl.dataset.accent, undefined);
    assert.equal(docEl.dataset.bgTheme, undefined);
    assert.equal(docEl.style.getPropertyValue("--accent"), "");
    assert.equal(docEl.style.getPropertyValue("--bg-canvas"), "");
    assert.equal(localStore.has("agyremote-custom-color-scheme"), false);
    assert.equal(localStore.has("agyremote-custom-theme-vars"), false);
    assert.equal(getEl("settings-summary-accent-label").textContent, "Iris");
    assert.equal(getEl("settings-summary-bg-label").textContent, "Pure");

    // 13. Expandable .setting-subpanel markup contract & live summary pills
    const subpanelMatches = [...html.matchAll(/<details\s+id="(settings-subpanel-[^"]+)"\s+class="setting-subpanel"([^>]*)>/g)];
    assert.equal(subpanelMatches.length, 14);
    for (const m of subpanelMatches) {
      assert.equal(/\bopen\b/.test(m[2]), false, `${m[1]} should start collapsed`);
    }
    const subpanelSummaries = [...html.matchAll(/<summary\s+class="setting-subpanel-summary">([\s\S]*?)<\/summary>/g)];
    assert.equal(subpanelSummaries.length, 15); // 14 settings subpanels + 1 #mcp-form-oauth-advanced
    for (const m of subpanelSummaries) {
      assert.equal(/<h[1-6]\b/i.test(m[1]), false, "summary must not contain heading tags");
    }
    for (const preservedId of [
      "set-accent-custom-picker",
      "set-accent-custom-hex",
      "btn-accent-reset",
      "set-bg-custom-picker",
      "set-bg-custom-hex",
      "btn-bg-reset",
      "set-density",
      "set-expand-thinking",
      "set-enter-send",
      "set-nonworkspace-files",
      "set-internet-policy",
      "allowlist-chips",
      "allowlist-form",
      "allowlist-input",
      "set-pricing-mode",
      "btn-settings-open-usage-config",
      "set-opencode-enabled",
      "set-opencode-bin",
      "set-opencode-default-model",
      "set-agy-bin",
      "set-per-session",
      "set-disable-telemetry",
      "mcp-device-select",
      "set-mcp-gateway-enabled",
      "mcp-servers-list",
      "mcp-project-select",
      "mcp-project-overrides-list",
      "mcp-discovered-list",
      "settings-summary-mcp-projects",
      "settings-summary-mcp-discovered",
      "set-auto-archive-days",
      "set-scratch-retention-days",
      "set-chat-clean-retention-days",
      "set-protect-unarchived-clean",
      "btn-storage-snapshot",
      "btn-storage-preview-clean",
      "btn-storage-run-clean",
      "storage-cleanup-preview",
      "btn-storage-compact-preview",
      "btn-storage-compact-run",
      "set-compact-delete-backups",
      "storage-compact-output",
      "password-form",
      "set-pw-current",
      "set-pw-next",
      "pw-form-status",
      "active-sessions-list",
      "api-key-form",
      "api-key-name",
      "api-key-scope",
      "api-key-expiry",
      "api-key-form-status",
      "api-key-created-box",
      "api-key-created-secret",
      "btn-api-key-copy",
      "btn-api-key-dismiss",
      "api-keys-list",
      "settings-summary-api-keys",
    ]) {
      assert.equal(htmlIds.has(preservedId), true, `Missing preserved id ${preservedId}`);
    }

    ex.state.settings.density = "compact";
    ex.state.settings.expandThinking = true;
    ex.state.settings.enterToSend = false;
    ex.state.settings.nonWorkspaceFiles = "deny";
    ex.state.settings.internetPolicy = "ask";
    ex.state.settings.allowlist = ["command(npm test)", "read(/etc)"];
    ex.state.settings.pricingMode = "intro";
    ex.state.settings.opencodeEnabled = true;
    ex.state.settings.opencodeDefaultModel = "anthropic/claude";
    ex.state.settings.agyBin = "agy-dev";
    ex.state.settings.processPerSession = false;
    ex.state.settings.disableTelemetry = true;
    ex.state.settings.autoArchiveDays = 30;
    ex.state.settings.scratchRetentionDays = 7;
    ex.state.settings.chatCleanRetentionDays = 90;
    ex.state.usingDefaultPassword = true;
    ex.state.authSessions = [{}, {}];
    ex.state.apiKeys = [
      { id: "k1", name: "gclc-ci", scope: "run", prefix: "agyk_1234...", createdAt: Date.now(), lastUsedAt: null, expiresAt: null, expired: false },
      { id: "k2", name: "old-key", scope: "full", prefix: "agyk_5678...", createdAt: Date.now(), lastUsedAt: null, expiresAt: 1000, expired: true },
    ];
    ex.renderApiKeys();
    ex.syncSettingsSubpanelSummaries();

    assert.equal(getEl("settings-summary-interface").textContent, "Compact · Expand thinking · Ctrl/Cmd+Enter");
    assert.equal(getEl("settings-summary-access").textContent, "Files: Deny · Web: Ask");
    assert.equal(getEl("settings-summary-allowlist").textContent, "2 rules");
    assert.equal(getEl("settings-summary-quota-pricing").textContent, "Intro pricing");
    assert.equal(getEl("settings-summary-opencode").textContent, "On · anthropic/claude");
    assert.equal(getEl("settings-summary-cli-advanced").textContent, "agy-dev · Shared · No telemetry");
    assert.equal(getEl("settings-summary-retention").textContent, "Archive 30d · Scratch 7d · Clean 90d");
    assert.equal(getEl("settings-summary-password").textContent, "Default active");
    assert.equal(getEl("settings-summary-password").classList.contains("is-warn"), true);
    assert.equal(getEl("settings-subpanel-password").open, true);
    assert.equal(getEl("settings-summary-sessions").textContent, "2 active");
    assert.equal(getEl("settings-summary-api-keys").textContent, "1 key");
    assert.match(getEl("api-keys-list").textContent, /gclc-ci/);
    assert.match(getEl("api-keys-list").textContent, /Run only/);
    assert.match(getEl("api-keys-list").textContent, /Full access/);
    assert.match(getEl("api-keys-list").textContent, /Expired/);

    ex.state.settings.allowlist = ["command(npm test)"];
    ex.state.settings.pricingMode = "standard";
    ex.state.settings.opencodeDefaultModel = "";
    ex.state.settings.autoArchiveDays = 0;
    ex.state.settings.scratchRetentionDays = 0;
    ex.state.settings.chatCleanRetentionDays = 0;
    ex.state.usingDefaultPassword = false;
    ex.state.authSessions = [];
    ex.state.apiKeys = [];
    ex.renderApiKeys();
    ex.syncSettingsSubpanelSummaries();

    assert.equal(getEl("settings-summary-allowlist").textContent, "1 rule");
    assert.equal(getEl("settings-summary-quota-pricing").textContent, "Standard pricing");
    assert.equal(getEl("settings-summary-opencode").textContent, "Enabled");
    assert.equal(getEl("settings-summary-retention").textContent, "All off");
    assert.equal(getEl("settings-summary-password").textContent, "Configured");
    assert.equal(getEl("settings-summary-password").classList.contains("is-warn"), false);
    assert.equal(getEl("settings-summary-sessions").textContent, "0 active");
    assert.equal(getEl("settings-summary-api-keys").textContent, "0 keys");
    assert.match(getEl("api-keys-list").textContent, /No API keys created yet\./);

    // 14. Settings -> MCP Servers panel, native takeover & shadow warning, Built-in badge, dialog fit-content sizing, and mcp_sign_in_required toast
    assert.match(stylesCss, /\.ui-dialog-wide\[open\],\s*\.ui-dialog-medium\[open\]\s*\{[^}]*height:\s*fit-content;/s);
    assert.equal(htmlIds.has("mcp-managed-count"), true);
    assert.equal(htmlIds.has("mcp-form-disable-native-row"), true);
    assert.equal(htmlIds.has("mcp-form-disable-native"), true);
    assert.equal(htmlIds.has("mcp-form-disable-native-desc"), true);

    ex.state.projects = [{ projectId: "p1", name: "Proj One", primaryCwd: "/home/u/proj-a" }];
    ex.openSettingsView("mcp");
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(ex.state.activeSettingsPanel, "mcp");
    assert.equal(getEl("mcp-managed-count").textContent, "2");
    assert.equal(getEl("settings-summary-mcp-projects").textContent, "1 override");
    assert.equal(getEl("settings-summary-mcp-discovered").textContent, "4 found");
    assert.match(getEl("mcp-servers-list").textContent, /demo_stdio/);
    assert.match(getEl("mcp-servers-list").textContent, /Also enabled natively in Antigravity/);
    assert.match(getEl("mcp-servers-list").textContent, /Disable native/);
    assert.match(getEl("mcp-servers-list").textContent, /demo_oauth/);
    assert.match(getEl("mcp-servers-list").textContent, /Sign-in required/);
    assert.match(getEl("mcp-discovered-list").textContent, /Chrome DevTools/);
    assert.match(getEl("mcp-discovered-list").textContent, /33 tools/);
    assert.match(getEl("mcp-discovered-list").textContent, /Built-in/);
    assert.match(getEl("mcp-discovered-list").textContent, /Added/);
    assert.match(getEl("mcp-discovered-list").textContent, /native_demo/);
    assert.match(getEl("mcp-discovered-list").textContent, /Enable/);

    // Clicking Disable native dispatches PATCH /api/mcp/native/demo_stdio and clears shadow warning
    const disableNatBtn = getEl("mcp-servers-list")
      .querySelectorAll("button")
      .find((b) => b.textContent === "Disable native");
    assert.ok(disableNatBtn, "Expected Disable native button on shadowed demo_stdio card");
    disableNatBtn.click();
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(
      fetchLog.some((f) => f.method === "PATCH" && f.url === "/api/mcp/native/demo_stdio" && f.body?.enabled === false),
      true,
    );
    assert.doesNotMatch(getEl("mcp-servers-list").textContent, /Disable native/);

    // Deleting a managed server whose native copy is disabled offers Re-enable checkbox
    const demoCard = getEl("mcp-servers-list")
      .querySelectorAll(".mcp-server-card")
      .find((c) => /demo_stdio/.test(c.textContent));
    assert.ok(demoCard, "Expected demo_stdio server card");
    const delBtn = demoCard
      .querySelectorAll("button")
      .find((b) => b.textContent === "Delete");
    assert.ok(delBtn);
    delBtn.click();
    assert.match(getEl("mcp-servers-list").textContent, /Re-enable "demo_stdio" in Antigravity/);
    const reenableCb = getEl("mcp-servers-list")
      .querySelectorAll("input")
      .find((i) => i.type === "checkbox" && i.parentNode?.classList?.contains("mcp-delete-reenable"));
    assert.ok(reenableCb, "Expected Re-enable checkbox in delete confirmation");
    assert.equal(reenableCb.checked, false);
    reenableCb.checked = true;
    const confirmDelBtn = getEl("mcp-servers-list")
      .querySelectorAll("button")
      .find((b) => b.textContent === "Delete server");
    assert.ok(confirmDelBtn);
    confirmDelBtn.click();
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(
      fetchLog.some((f) => f.method === "DELETE" && f.url === "/api/mcp/servers/demo_stdio"),
      true,
    );
    assert.equal(
      fetchLog.some((f) => f.method === "PATCH" && f.url === "/api/mcp/native/demo_stdio" && f.body?.enabled === true),
      true,
    );

    // Edit hides Disable native row; Import on enabled native_demo shows & checks it by default
    ex.openMcpServerDialog({ name: "demo_oauth", server: ex.state.mcpData.servers.demo_oauth });
    assert.equal(getEl("mcp-server-dialog-title").textContent, 'Edit MCP server "demo_oauth"');
    assert.equal(getEl("mcp-form-disable-native-row").hidden, true);
    getEl("mcp-server-dialog").close();

    ex.openMcpServerDialog({ importItem: ex.state.mcpDiscovered[2] });
    assert.equal(getEl("mcp-server-dialog").open, true);
    assert.equal(getEl("mcp-form-name").value, "native_demo");
    assert.equal(getEl("mcp-form-command").value, "npx");
    assert.equal(getEl("mcp-form-disable-native-row").hidden, false);
    assert.equal(getEl("mcp-form-disable-native").checked, true);
    assert.match(getEl("mcp-form-disable-native-desc").textContent, /agy mcp disable native_demo/);
    getEl("mcp-server-form").dispatchEvent({ type: "submit", preventDefault() {} });
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(
      fetchLog.some(
        (f) =>
          f.method === "POST" &&
          f.url === "/api/mcp/servers/native_demo" &&
          f.body?.disableNative?.name === "native_demo",
      ),
      true,
    );

    assert.ok(wsInstances.length >= 1);
    wsInstances[0].emitMessage({
      type: "mcp_sign_in_required",
      sessionId: "chat-a",
      serverName: "demo_oauth",
      nodeLabel: "Linux",
    });
    assert.match(getEl("toast-region").textContent, /Sign in required for demo_oauth on Linux/);
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

test("public/app.js Option A New Chat composer project picker exposes all SQL projects, persists last choice with Linux-first default, and supports folderless creation", async () => {
  const html = fs.readFileSync(path.join(ROOT_DIR, "public/index.html"), "utf8");
  const usageJs = fs.readFileSync(path.join(ROOT_DIR, "public/usage_ui.js"), "utf8");
  const mathJs = fs.readFileSync(path.join(ROOT_DIR, "public/math_renderer.js"), "utf8");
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
    parent.children = parent.childNodes.filter((c) => c.nodeType === 1);
    parent.childElementCount = parent.childNodes.length;
    return flat[0] || null;
  }

  function makeNodeBase() {
    return {
      parentNode: null,
      childNodes: [],
      get firstChild() { return this.childNodes[0] || null; },
      get lastChild() { return this.childNodes[this.childNodes.length - 1] || null; },
      remove() {
        if (!this.parentNode) return;
        const arr = this.parentNode.childNodes;
        const i = arr.indexOf(this);
        if (i >= 0) arr.splice(i, 1);
        this.parentNode = null;
      },
      contains(target) {
        if (!target) return false;
        let cur = target;
        while (cur) {
          if (cur === this) return true;
          cur = cur.parentNode;
        }
        return false;
      },
    };
  }

  function makeText(s, parent = null) {
    return Object.assign(makeNodeBase(), { nodeType: 3, data: String(s ?? ""), parentNode: parent });
  }

  function bootDraftTab({ localStore, pcOnline = true, zeroActivity = false } = {}) {
    const classesMap = new WeakMap();
    const makeEl = (tagName = "DIV", id = "") => {
      const classes = new Set();
      const listeners = {};
      const attrs = {};
      let popoverOpen = false;
      const el = Object.assign(makeNodeBase(), {
        nodeType: 1,
        tagName: String(tagName || "DIV").toUpperCase(),
        id,
        dataset: {},
        style: { setProperty() {}, removeProperty() {}, getPropertyValue() { return ""; } },
        hidden: false,
        disabled: false,
        value: "",
        placeholder: "",
        title: "",
        contentEditable: "false",
        classList: {
          add(...n) { n.forEach((x) => classes.add(x)); },
          remove(...n) { n.forEach((x) => classes.delete(x)); },
          toggle(x, f) { if (f === undefined) { if (classes.has(x)) classes.delete(x); else classes.add(x); } else if (f) classes.add(x); else classes.delete(x); },
          contains(x) { return classes.has(x); },
        },
        setAttribute(k, v) { attrs[k] = String(v); },
        getAttribute(k) { return Object.hasOwn(attrs, k) ? attrs[k] : null; },
        removeAttribute(k) { delete attrs[k]; },
        addEventListener(t, fn) { (listeners[t] ||= []).push(fn); },
        removeEventListener(t, fn) {
          if (listeners[t]) listeners[t] = listeners[t].filter((x) => x !== fn);
        },
        dispatchEvent(ev) {
          const eventObj = { target: el, preventDefault() {}, stopPropagation() {}, ...ev };
          for (const fn of listeners[ev.type] || []) fn(eventObj);
        },
        querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
        querySelectorAll(sel) {
          const out = [];
          const wantClass = sel.startsWith(".") ? sel.slice(1) : null;
          const walk = (n) => {
            for (const c of n.childNodes || []) {
              if (c.nodeType !== 1) continue;
              if (wantClass ? c.classList.contains(wantClass) : c.tagName.toLowerCase() === sel.toLowerCase()) out.push(c);
              walk(c);
            }
          };
          walk(el);
          return out;
        },
        closest(sel) {
          let cur = el;
          const wantClass = sel.startsWith(".") ? sel.slice(1) : null;
          while (cur && cur.nodeType === 1) {
            if (wantClass ? cur.classList.contains(wantClass) : cur.tagName.toLowerCase() === sel.toLowerCase()) return cur;
            cur = cur.parentNode;
          }
          return null;
        },
        append(...nodes) { wireParent(el, nodes); },
        appendChild(c) { wireParent(el, [c]); return c; },
        replaceChildren(...nodes) { el.childNodes = []; wireParent(el, nodes); },
        focus() {},
        scrollTo() {},
        getBoundingClientRect() { return { top: 0, left: 0, right: 0, bottom: 0, width: 100, height: 100 }; },
        matches(sel) { return sel === ":popover-open" ? popoverOpen : false; },
        showPopover() { popoverOpen = true; },
        hidePopover() { popoverOpen = false; },
        showModal() { el.open = true; },
        close() { el.open = false; },
      });
      classesMap.set(el, classes);
      Object.defineProperties(el, {
        className: {
          get() { return [...classes].join(" "); },
          set(v) { classes.clear(); String(v || "").split(/\s+/).filter(Boolean).forEach((x) => classes.add(x)); },
        },
        textContent: {
          get() { return (el.childNodes || []).map((c) => (c.nodeType === 3 ? c.data : c.textContent)).join(""); },
          set(v) { el.childNodes = v ? [makeText(String(v), el)] : []; },
        },
      });
      return el;
    };

    const elCache = new Map();
    const getEl = (id) => {
      if (!htmlIds.has(id)) return null;
      if (!elCache.has(id)) elCache.set(id, makeEl("DIV", id));
      return elCache.get(id);
    };
    const draftMenu = getEl("draft-project-menu");
    const draftMenuBox = getEl("draft-project-menu-container");
    draftMenuBox.dataset.menuKind = "draft-project";
    draftMenuBox.append(
      getEl("draft-project-device-chips"),
      getEl("draft-project-list"),
      getEl("draft-project-new-folder-btn"),
    );
    draftMenu.appendChild(draftMenuBox);
    draftMenu.querySelector = (sel) => (sel === "[data-menu-kind]" ? draftMenuBox : draftMenu.querySelectorAll(sel)[0] || null);

    const fetchLog = [];
    const timers = [];
    const sessionStore = new Map();
    const bootProjects = [
      { id: "proj-loc-alpha", key: "proj-loc-alpha", name: "alpha", cwd: "/home/u/Projects/alpha", cwdExists: true, workspacePaths: ["/home/u/Projects/alpha"], count: zeroActivity ? 0 : 1 },
      { id: "proj-agy", key: "proj-agy", name: "agyremote", cwd: "/home/u/Projects/agyremote", cwdExists: true, workspacePaths: ["/home/u/Projects/agyremote"], count: zeroActivity ? 0 : 3 },
      { id: "proj-gen", key: "proj-gen", name: "general", cwd: "", cwdExists: false, workspacePaths: [], count: zeroActivity ? 0 : 1 },
      { id: "", key: "ws:/tmp/scrap-tmp", name: "scrap-tmp", cwd: "/tmp/scrap-tmp", cwdExists: false, isTemp: true, workspacePaths: ["/tmp/scrap-tmp"], count: 1 },
      { id: "node:pc:pc-winapp", key: "node:pc:pc-winapp", nodeId: "pc", nodeLabel: "PC", nodeOnline: pcOnline, name: "win-app", cwd: "C:\\Users\\dev\\Projects\\win-app", cwdExists: true, workspacePaths: ["C:\\Users\\dev\\Projects\\win-app"], count: zeroActivity ? 0 : 2 },
      { id: "node:pc:pc-swarm", key: "node:pc:pc-swarm", nodeId: "pc", nodeLabel: "PC", nodeOnline: pcOnline, name: "swarm/swarm_board", cwd: "", cwdExists: false, workspacePaths: [], count: zeroActivity ? 0 : 1 },
    ];
    const bootSessions = zeroActivity
      ? []
      : [
          { sessionId: "s-pc-latest", nodeId: "pc", nodeLabel: "PC", nodeOnline: pcOnline, offline: !pcOnline, cwd: "C:\\Users\\dev\\Projects\\win-app", projectId: "pc-winapp", projectKey: "node:pc:pc-winapp", projectName: "win-app", title: "PC work", updatedAt: "2026-12-08T10:30:00Z" },
          { sessionId: "s-loc-agy", cwd: "/home/u/Projects/agyremote", projectId: "proj-agy", projectKey: "proj-agy", projectName: "agyremote", title: "Linux agy", updatedAt: "2026-12-08T10:00:00Z" },
          { sessionId: "s-loc-alpha", cwd: "/home/u/Projects/alpha", projectId: "proj-loc-alpha", projectKey: "proj-loc-alpha", projectName: "alpha", title: "Linux alpha", updatedAt: "2026-12-08T09:00:00Z" },
        ];

    const win = {
      navigator: { clipboard: { async writeText() {} } },
      document: {
        hidden: false,
        documentElement: makeEl("HTML", "html"),
        body: makeEl("BODY", "body"),
        fonts: { ready: Promise.resolve() },
        getElementById: (id) => getEl(id),
        querySelector: () => makeEl(),
        querySelectorAll: () => [],
        createElement: (tag) => makeEl(tag),
        createElementNS: (_ns, tag) => makeEl(tag),
        createTextNode: (t) => makeText(t),
        createDocumentFragment: () => Object.assign(makeEl("#FRAG"), { nodeType: 11 }),
        addEventListener() {},
        removeEventListener() {},
      },
      location: { protocol: "http:", host: "127.0.0.1:5003", pathname: "/", search: "", hash: "", origin: "http://127.0.0.1:5003", replace() {} },
      history: { replaceState() {} },
      innerWidth: 1280,
      innerHeight: 800,
      sessionStorage: {
        getItem: (k) => (sessionStore.has(k) ? sessionStore.get(k) : null),
        setItem: (k, v) => sessionStore.set(k, String(v)),
        removeItem: (k) => sessionStore.delete(k),
      },
      localStorage: {
        getItem: (k) => (localStore.has(k) ? localStore.get(k) : null),
        setItem: (k, v) => localStore.set(k, String(v)),
        removeItem: (k) => localStore.delete(k),
      },
      matchMedia: () => ({ matches: false, addEventListener() {} }),
      CSS: { supports: () => true, escape: (s) => String(s) },
      HTMLElement: { prototype: {} },
      HTMLButtonElement: { prototype: {} },
      ResizeObserver: class { observe() {} disconnect() {} },
      WebSocket: class { static OPEN = 1; constructor() { this.readyState = 1; } addEventListener() {} send() {} close() {} },
      requestAnimationFrame: (fn) => { const id = setTimeout(fn, 0); timers.push(id); return id; },
      cancelAnimationFrame: (id) => clearTimeout(id),
      setTimeout: (fn, ms) => { if (ms > 100) return 0; const id = setTimeout(fn, ms); timers.push(id); return id; },
      clearTimeout: (id) => clearTimeout(id),
      setInterval: () => 1,
      clearInterval() {},
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent() {},
      getComputedStyle: () => ({ display: "block" }),
      fetch: async (url, init = {}) => {
        const clean = String(url).split("?")[0];
        const method = String(init?.method || "GET").toUpperCase();
        const body = typeof init?.body === "string" && init.body ? JSON.parse(init.body) : null;
        fetchLog.push({ method, url: clean, body });
        if (clean === "/api/bootstrap") {
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({
              version: "0.4.5",
              acp: { connected: true, version: "1.5.25", name: "Mock ACP" },
              providers: { agy: { enabled: true, connected: true }, opencode: { enabled: true, connected: true } },
              sessions: bootSessions,
              workspaces: [],
              projects: bootProjects,
              skillCommands: [],
              localNodeLabel: "Linux",
              nodes: [
                {
                  id: "pc",
                  label: "PC",
                  online: pcOnline,
                  platform: "win32",
                  providers: { agy: { enabled: true, connected: true }, opencode: { enabled: false, connected: false } },
                  machineConfig: { opencodeEnabled: false, opencodeDetected: false, defaultCwd: "C:\\Users\\dev\\Projects" },
                },
              ],
              nodeDefaults: {
                local: { label: "Linux", online: true, platform: "linux", defaultParentDir: "~/Projects", pathSep: "/" },
                pc: { label: "PC", online: pcOnline, platform: "win32", defaultParentDir: "C:\\Users\\dev\\Projects", pathSep: "\\" },
              },
              settings: { defaultCwd: "/home/u/Projects/agyremote", allowlist: [], opencodeEnabled: true, opencodeDetected: true },
              usingDefaultPassword: false,
              bindAddr: "127.0.0.1:5003",
            }),
          };
        }
        if (clean === "/api/sessions" && method === "POST") {
          const isGen = body?.projectId === "proj-gen";
          return {
            ok: true,
            status: 201,
            text: async () => JSON.stringify({
              sessionId: isGen ? "s-gen-created" : "s-other-created",
              cwd: body?.cwd || "",
              projectId: isGen ? "proj-gen" : "proj-agy",
              projectName: isGen ? "general" : "agyremote",
              projectKey: isGen ? "proj-gen" : "proj-agy",
              projectCwd: isGen ? "" : (body?.cwd || ""),
              projectWorkspacePaths: [],
              title: "New conversation",
              messages: [],
              acpAttached: true,
            }),
          };
        }
        if (clean === "/api/projects" && method === "GET") {
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({
              projects: bootProjects.filter((p) => p.id).map((p) => ({
                id: p.id,
                name: p.name,
                primaryCwd: p.cwd || "",
                workspacePaths: p.workspacePaths || [],
              })),
            }),
          };
        }
        if (clean === "/api/projects" && method === "POST") {
          const isFolderless = body?.mode === "folderless";
          const createdProj = {
            id: isFolderless ? "proj-folderless-created" : "proj-created",
            nodeId: body?.nodeId || "local",
            name: body?.name || "Unnamed",
            primaryCwd: isFolderless ? "" : body?.path || "",
            workspacePaths: isFolderless || !body?.path ? [] : [body.path],
          };
          return {
            ok: true,
            status: 201,
            text: async () => JSON.stringify({ ok: true, created: true, project: createdProj, workspacePath: createdProj.primaryCwd }),
          };
        }
        const patchMetaMatch = /^\/api\/sessions\/([^/]+)\/meta$/.exec(clean);
        if (patchMetaMatch && method === "PATCH") {
          const sidMeta = decodeURIComponent(patchMetaMatch[1]);
          const targetProj = bootProjects.find((p) => p.id === body?.projectId) || null;
          const sRow = bootSessions.find((s) => s.sessionId === sidMeta);
          if (sRow && targetProj) {
            sRow.projectId = targetProj.id;
            sRow.projectName = targetProj.name;
            sRow.projectKey = targetProj.key;
            sRow.projectCwd = targetProj.cwd || "";
            sRow.projectWorkspacePaths = [...(targetProj.workspacePaths || [])];
          }
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({ ok: true, sessionId: sidMeta, meta: { projectOverrideId: targetProj?.id || null } }),
          };
        }
        if (/\/history$/.test(clean)) {
          const histSid = clean.split("/")[3];
          const sRow = bootSessions.find((s) => s.sessionId === histSid);
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({
              hasDiskHistory: true,
              source: "disk",
              sessionId: histSid,
              cwd: sRow?.cwd || "",
              projectId: sRow?.projectId || "",
              projectName: sRow?.projectName || "",
              projectKey: sRow?.projectKey || "",
              projectCwd: sRow?.projectCwd || "",
              projectWorkspacePaths: sRow?.projectWorkspacePaths || [],
              messages: [],
              acpAttached: true,
            }),
          };
        }
        if (/\/prompt$/.test(clean)) {
          return { ok: true, status: 202, text: async () => JSON.stringify({ ok: true }) };
        }
        return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, files: [], isGitRepo: false }) };
      },
    };
    win.window = win;
    win.globalThis = win;
    win.console = console;
    win.AbortController = AbortController;
    win.URL = URL;
    win.URLSearchParams = URLSearchParams;
    win.structuredClone = structuredClone;
    win.TextDecoder = TextDecoder;

    vm.runInNewContext(usageJs, win, { filename: "public/usage_ui.js" });
    vm.runInNewContext(mathJs, win, { filename: "public/math_renderer.js" });
    vm.runInNewContext(
      js +
        "\nglobalThis.__testExports = { state, getEl: (id) => document.getElementById(id), openNewChatDraft, handleMenuSelection, selectDraftProject, sendPromptText, syncComposerControls, buildDraftProjectOptions, resolveDefaultDraftProject, readLastDraftProject, setComposerMarkdown, buildProjectCandidatesForNode, resolveOrRegisterProjectId, openMoveChatProjectDialog, refreshRemoteInventoryState, getCurrentEnvKey, selectSession, isSameDraftProject };",
      win,
      { filename: "public/app.js" },
    );
    return { win, timers, getEl, fetchLog };
  }

  const sharedLocal = new Map();
  const cleanups = [];
  try {
    // 1 + 2: First-time New Chat picks Linux even when PC has newer activity; all SQL projects appear (including folderless) and /tmp scraps stay excluded
    const tab1 = bootDraftTab({ localStore: sharedLocal, pcOnline: true });
    cleanups.push(tab1.timers);
    await new Promise((r) => setTimeout(r, 40));
    const ex1 = tab1.win.__testExports;
    tab1.fetchLog.length = 0;

    ex1.openNewChatDraft();
    assert.equal(ex1.state.draftNewChat, true);
    assert.equal(ex1.state.draftProject?.nodeId, "local");
    assert.equal(ex1.state.draftProject?.name, "agyremote");
    assert.equal(tab1.getEl("draft-project-trigger-label").textContent, "agyremote");
    assert.equal(tab1.fetchLog.some((r) => r.method === "POST" && r.url === "/api/sessions"), false);

    const listNames = tab1.getEl("draft-project-list").querySelectorAll(".menu-item-title").map((el) => el.textContent);
    assert.equal(listNames.includes("agyremote"), true);
    assert.equal(listNames.includes("general"), true);
    assert.equal(listNames.includes("win-app"), true);
    assert.equal(listNames.includes("swarm/swarm_board"), true);
    assert.equal(listNames.includes("scrap-tmp"), false);

    // Zero-activity Linux SQL list prefers matching defaultCwd ("agyremote" over "alpha")
    const zeroTab = bootDraftTab({ localStore: new Map(), pcOnline: true, zeroActivity: true });
    cleanups.push(zeroTab.timers);
    await new Promise((r) => setTimeout(r, 40));
    zeroTab.win.__testExports.openNewChatDraft();
    assert.equal(zeroTab.win.__testExports.state.draftProject?.name, "agyremote");

    // 3: Selecting PC · swarm/swarm_board persists to localStorage and returns after reload (unless PC is offline -> falls back to Linux)
    const swarmOpt = tab1.getEl("draft-project-list").querySelectorAll(".draft-project-option").find((o) => o.textContent.includes("swarm/swarm_board"));
    assert.ok(swarmOpt);
    await ex1.handleMenuSelection(tab1.getEl("draft-project-menu"), swarmOpt);
    assert.equal(ex1.state.draftProject?.name, "swarm/swarm_board");
    assert.equal(ex1.state.draftProject?.nodeId, "pc");
    assert.equal(tab1.getEl("draft-project-trigger-label").textContent, "swarm/swarm_board · PC");
    assert.equal(ex1.readLastDraftProject()?.key, "node:pc:pc-swarm");
    assert.equal(tab1.fetchLog.some((r) => r.method === "POST" && r.url === "/api/sessions"), false);

    const tabReloadOnline = bootDraftTab({ localStore: sharedLocal, pcOnline: true });
    cleanups.push(tabReloadOnline.timers);
    await new Promise((r) => setTimeout(r, 40));
    tabReloadOnline.win.__testExports.openNewChatDraft();
    assert.equal(tabReloadOnline.win.__testExports.state.draftProject?.key, "node:pc:pc-swarm");

    const tabReloadOffline = bootDraftTab({ localStore: sharedLocal, pcOnline: false });
    cleanups.push(tabReloadOffline.timers);
    await new Promise((r) => setTimeout(r, 40));
    tabReloadOffline.win.__testExports.openNewChatDraft();
    assert.equal(tabReloadOffline.win.__testExports.state.draftProject?.nodeId, "local");
    assert.equal(tabReloadOffline.win.__testExports.state.draftProject?.name, "agyremote");

    // 5: Custom path entry under PC chip adapts placeholder to backslash and creates custom draft
    const pcChip = tab1.getEl("draft-project-device-chips").querySelectorAll(".model-chip-btn").find((b) => b.dataset?.deviceFilter === "pc");
    assert.ok(pcChip);
    pcChip.dispatchEvent({ type: "click", stopPropagation() {} });
    assert.ok(tab1.getEl("draft-project-search").placeholder.includes("C:\\"));
    tab1.getEl("draft-project-search").value = "C:\\Users\\dev\\Projects\\custom";
    tab1.getEl("draft-project-search").dispatchEvent({ type: "input" });
    const customOpt = tab1.getEl("draft-project-list").querySelectorAll(".draft-project-option").find((o) => o.dataset?.customPath === "1");
    assert.ok(customOpt);
    await ex1.handleMenuSelection(tab1.getEl("draft-project-menu"), customOpt);
    assert.equal(ex1.state.draftProject?.cwd, "C:\\Users\\dev\\Projects\\custom");
    assert.equal(ex1.state.draftProject?.nodeId, "pc");

    // 6: OpenCode host gating in popover resets draftProvider to agy when PC chip clicked
    tab1.getEl("draft-project-search").value = "";
    tab1.getEl("draft-project-search").dispatchEvent({ type: "input" });
    ex1.state.draftDeviceFilter = "all";
    ex1.state.draftProvider = "opencode";
    ex1.syncComposerControls();
    const pcOptOc = tab1.getEl("draft-project-list").querySelectorAll(".draft-project-option").find((o) => o.textContent.includes("win-app"));
    assert.equal(pcOptOc?.disabled, true);
    assert.match(pcOptOc?.textContent || "", /No OpenCode/);
    const pcChipOc = tab1.getEl("draft-project-device-chips").querySelectorAll(".model-chip-btn").find((b) => b.dataset?.deviceFilter === "pc");
    pcChipOc.dispatchEvent({ type: "click", stopPropagation() {} });
    assert.equal(ex1.state.draftProvider, "agy");

    // 4: Sending a prompt on folderless SQL project ("general") sends projectId without cwd
    tab1.getEl("draft-project-device-chips").querySelectorAll(".model-chip-btn").find((b) => b.dataset?.deviceFilter === "all").dispatchEvent({ type: "click", stopPropagation() {} });
    const genOpt = tab1.getEl("draft-project-list").querySelectorAll(".draft-project-option").find((o) => o.textContent.includes("general"));
    assert.ok(genOpt);
    await ex1.handleMenuSelection(tab1.getEl("draft-project-menu"), genOpt);
    tab1.fetchLog.length = 0;
    await ex1.sendPromptText("hello folderless general");
    await new Promise((r) => setTimeout(r, 25));
    const genCreate = tab1.fetchLog.find((r) => r.method === "POST" && r.url === "/api/sessions");
    assert.ok(genCreate);
    assert.deepEqual(genCreate.body, { additionalDirectories: [], projectId: "proj-gen" });

    // 7: resolveOrRegisterProjectId resolves folderless entries without id (SQL match & mode:"folderless" fallback)
    const matchedFlId = await ex1.resolveOrRegisterProjectId({ id: "", key: "general", name: "general", cwd: "", nodeId: "local" });
    assert.equal(matchedFlId, "proj-gen");
    const createdFlId = await ex1.resolveOrRegisterProjectId({ id: "", key: "name:Scratchpad", name: "Scratchpad", cwd: "", nodeId: "local" });
    assert.equal(createdFlId, "proj-folderless-created");
    const flCreateReq = tab1.fetchLog.find((r) => r.method === "POST" && r.url === "/api/projects");
    assert.deepEqual(flCreateReq?.body, { mode: "folderless", name: "Scratchpad", nodeId: "local" });

    // 8: openMoveChatProjectDialog moves active repo chat to folderless general & refreshes topbar/cache/envCache
    await ex1.selectSession("s-loc-agy", "/home/u/Projects/agyremote");
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(ex1.state.activeChatId, "s-loc-agy");
    const prevEnvKey = ex1.getCurrentEnvKey();
    const staleSentinel = { environment: [["Project", "agyremote"]] };
    ex1.state.envCache.set(prevEnvKey, staleSentinel);
    tab1.fetchLog.length = 0;

    await ex1.openMoveChatProjectDialog(ex1.state.activeSession);
    const moveListBtns = tab1.getEl("move-chat-project-list").querySelectorAll(".dialog-list-btn");
    const genMoveBtn = moveListBtns.find((b) => b.dataset?.value === "proj-gen");
    assert.ok(genMoveBtn);
    assert.match(genMoveBtn.textContent, /No folder/);
    genMoveBtn.dispatchEvent({ type: "click" });
    await tab1.getEl("move-chat-project-form").onsubmit({ preventDefault() {} });

    const movePatch = tab1.fetchLog.find((r) => r.method === "PATCH" && r.url === "/api/sessions/s-loc-agy/meta");
    assert.deepEqual(movePatch?.body, { projectId: "proj-gen", nodeId: "local" });
    assert.equal(ex1.state.activeSession.projectId, "proj-gen");
    assert.equal(ex1.state.activeSession.projectName, "general");
    assert.equal(ex1.state.activeSession.projectCwd, "");
    assert.equal(ex1.state.activeSession.cwd, "/home/u/Projects/agyremote");
    assert.equal(ex1.state.loadedCache.get("s-loc-agy")?.projectId, "proj-gen");
    assert.equal(tab1.getEl("active-chat-cwd").textContent, "general");
    assert.notEqual(ex1.state.envCache.get(prevEnvKey), staleSentinel);
    assert.equal(tab1.fetchLog.some((r) => r.url === "/api/workspace/environment"), true);

    // 9: Two distinct SQL projects sharing a folder keep independent draft counts & resolveOrRegisterProjectId registers new named project instead of hijacking
    ex1.state.projects.push({
      id: "proj-agy-alt",
      key: "proj-agy-alt",
      name: "agyremote-alt",
      nodeId: "local",
      nodeLabel: "Linux",
      nodeOnline: true,
      cwd: "/home/u/Projects/agyremote",
      cwdExists: true,
      workspacePaths: ["/home/u/Projects/agyremote"],
      count: 0,
      updatedAt: "2026-12-08T10:00:00Z",
    });
    const draftOptsShared = ex1.buildDraftProjectOptions({ deviceFilter: "local" });
    const optAgy = draftOptsShared.find((o) => o.id === "proj-agy");
    const optAlt = draftOptsShared.find((o) => o.id === "proj-agy-alt");
    assert.ok(optAgy && optAlt);
    assert.equal(ex1.isSameDraftProject(optAgy, optAlt), false);
    assert.equal(optAlt.count, 0);

    tab1.fetchLog.length = 0;
    const resolvedDiffName = await ex1.resolveOrRegisterProjectId({
      id: "",
      key: "ws:/home/u/Projects/agyremote",
      name: "DifferentName",
      cwd: "/home/u/Projects/agyremote",
      nodeId: "local",
    });
    assert.equal(resolvedDiffName, "proj-created");
    const createdDiffReq = tab1.fetchLog.find((r) => r.method === "POST" && r.url === "/api/projects");
    assert.deepEqual(createdDiffReq?.body, {
      mode: "existing",
      path: "/home/u/Projects/agyremote",
      name: "DifferentName",
      nodeId: "local",
    });
  } finally {
    for (const ts of cleanups) {
      for (const id of ts) clearTimeout(id);
    }
  }
});

test("public/app.js preserves scroll positions across sidebar, chat feed, all inspector tabs, inventory refresh, and Settings panels", async () => {
  const html = fs.readFileSync(path.join(ROOT_DIR, "public/index.html"), "utf8");
  const usageJs = fs.readFileSync(path.join(ROOT_DIR, "public/usage_ui.js"), "utf8");
  const mathJs = fs.readFileSync(path.join(ROOT_DIR, "public/math_renderer.js"), "utf8");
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
    parent.children = parent.childNodes.filter((c) => c.nodeType === 1);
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
      remove() {
        if (!this.parentNode) return;
        const arr = this.parentNode.childNodes;
        const i = arr.indexOf(this);
        if (i >= 0) arr.splice(i, 1);
        this.parentNode.children = arr.filter((c) => c.nodeType === 1);
        this.parentNode.childElementCount = arr.length;
        this.parentNode = null;
      },
      replaceWith(...nodes) {
        if (!this.parentNode) return;
        wireParent(this.parentNode, nodes, this);
        this.remove();
      },
    };
  }

  function makeText(s, parent = null) {
    return Object.assign(makeNodeBase(), {
      nodeType: 3,
      parentNode: parent,
      data: String(s),
      get nodeValue() { return this.data; },
      set nodeValue(v) { this.data = String(v); },
      get textContent() { return this.data; },
      set textContent(v) { this.data = String(v); },
    });
  }

  const timers = [];
  const elCache = new Map();
  let win = null;
  let onReplaceHook = null;

  const makeEl = (tag = "DIV", id = "") => {
    const base = makeNodeBase();
    const attrs = new Map();
    const classes = new Set();
    const listeners = new Map();
    let _scrollTop = 0;
    let _scrollLeft = 0;
    let popoverOpen = false;
    const el = Object.assign(base, {
      nodeType: 1,
      id,
      tagName: String(tag || "DIV").toUpperCase(),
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
      scrollHeight: 0,
      clientHeight: 600,
      children: [],
      childElementCount: 0,
      _focusCalls: [],
      _lastScrollTopSetConnected: null,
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
            if (
              wanted.some(
                (w) =>
                  w === t ||
                  (w.startsWith("#") && cur.id === w.slice(1)) ||
                  (w.startsWith(".") && cur.classList.contains(w.slice(1))),
              )
            ) {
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
                if (p.startsWith("#")) return c.id === p.slice(1);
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
      replaceChildren(...nodes) {
        el.childNodes = [];
        wireParent(el, nodes);
        onReplaceHook?.(el);
      },
      focus(opts) {
        el._focusCalls.push(opts || null);
        if (win) win.document.activeElement = el;
      },
      blur() { if (win && win.document.activeElement === el) win.document.activeElement = win.document.body; },
      select() {},
      setSelectionRange() {},
      click() { el.dispatchEvent({ type: "click", target: el, preventDefault() {}, stopPropagation() {} }); },
      scrollTo(opts) {
        if (!el._scrollToCalls) el._scrollToCalls = [];
        el._scrollToCalls.push(opts);
        if (opts && typeof opts.top === "number") el.scrollTop = opts.top;
      },
      scrollIntoView() {},
      getBoundingClientRect() { return { top: 0, left: 0, right: 0, bottom: 0, width: 100, height: 100 }; },
      matches(sel) { return sel === ":popover-open" ? popoverOpen : false; },
      getAnimations() { return []; },
      showPopover() { popoverOpen = true; },
      hidePopover() { popoverOpen = false; },
      showModal() { el.open = true; },
      close() { el.open = false; },
    });
    Object.defineProperties(el, {
      scrollTop: {
        enumerable: true,
        configurable: true,
        get() { return _scrollTop; },
        set(v) {
          el._lastScrollTopSetConnected = el.isConnected;
          _scrollTop = el.isConnected ? Number(v) || 0 : 0;
        },
      },
      scrollLeft: {
        enumerable: true,
        configurable: true,
        get() { return _scrollLeft; },
        set(v) {
          _scrollLeft = el.isConnected ? Number(v) || 0 : 0;
        },
      },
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
          el.childNodes = s ? [makeText(s, el)] : [];
          el.children = [];
          el.childElementCount = el.childNodes.length;
        },
      },
      isConnected: {
        enumerable: true,
        get() {
          let cur = el;
          while (cur?.parentNode) cur = cur.parentNode;
          return Boolean(
            (cur?.id && htmlIds.has(cur.id)) ||
              cur?.id === "body" ||
              cur?.tagName === "BODY" ||
              cur?._isDocRoot,
          );
        },
      },
    });
    return el;
  };

  const getEl = (id) => {
    if (!htmlIds.has(id)) return null;
    if (!elCache.has(id)) {
      const tag = id.endsWith("-dialog") ? "DIALOG" : "DIV";
      elCache.set(id, makeEl(tag, id));
    }
    return elCache.get(id);
  };

  const docEl = makeEl("HTML", "html");
  const bodyEl = makeEl("BODY", "body");
  const localStore = new Map();
  const sessionStore = new Map();
  const settingsPanels = ["general", "models", "permissions", "acp", "mcp", "storage", "devices", "security"].map((name) => {
    const navBtn = makeEl("BUTTON");
    navBtn.dataset.panel = name;
    if (name === "general") navBtn.setAttribute("aria-current", "page");
    const panelEl = makeEl("DIV");
    panelEl.dataset.panel = name;
    panelEl.hidden = name !== "general";
    return { navBtn, panelEl };
  });

  const bootPayload = {
    version: "0.4.9",
    acp: { connected: true, version: "1.5.25", name: "Mock ACP" },
    sessions: [
      {
        sessionId: "chat-a",
        cwd: "/home/u/proj-a",
        projectId: "proj-a",
        projectName: "proj-a",
        projectKey: "proj-a",
        projectCwd: "/home/u/proj-a",
        projectWorkspacePaths: ["/home/u/proj-a"],
        title: "Alpha",
        updatedAt: "2026-12-08T12:00:00Z",
        archived: false,
      },
      {
        sessionId: "chat-b",
        cwd: "/home/u/proj-b",
        projectId: "proj-b",
        projectName: "proj-b",
        projectKey: "proj-b",
        projectCwd: "/home/u/proj-b",
        projectWorkspacePaths: ["/home/u/proj-b"],
        title: "Beta",
        updatedAt: "2026-12-08T11:00:00Z",
        archived: false,
      },
    ],
    workspaces: [],
    projects: [
      { id: "proj-a", name: "proj-a", cwd: "/home/u/proj-a", workspacePaths: ["/home/u/proj-a"], nodeId: "local" },
      { id: "proj-b", name: "proj-b", cwd: "/home/u/proj-b", workspacePaths: ["/home/u/proj-b"], nodeId: "local" },
    ],
    skillCommands: [],
    settings: { defaultCwd: "/home/u/proj-a", allowlist: ["command(npm test)"] },
    usingDefaultPassword: false,
    bindAddr: "127.0.0.1:5003",
  };

  let fileContentVersion = 1;
  win = {
    navigator: { platform: "Linux x86_64", userAgent: "Mozilla/5.0", clipboard: { async writeText() {} } },
    document: {
      hidden: false,
      activeElement: bodyEl,
      hasFocus: () => true,
      documentElement: docEl,
      body: bodyEl,
      fonts: { ready: Promise.resolve() },
      getElementById: (id) => getEl(id),
      querySelector: () => makeEl(),
      querySelectorAll: (sel) => {
        if (sel === "#settings-nav [data-panel]") return settingsPanels.map((p) => p.navBtn);
        if (sel === ".settings-panel") return settingsPanels.map((p) => p.panelEl);
        return [];
      },
      createElement: (tag) => makeEl(tag),
      createElementNS: (_ns, tag) => makeEl(tag),
      createTextNode: (t) => makeText(t),
      createDocumentFragment: () => Object.assign(makeEl("#FRAG"), { nodeType: 11 }),
      addEventListener() {},
      removeEventListener() {},
    },
    location: { protocol: "http:", host: "127.0.0.1:5003", pathname: "/", search: "", hash: "", origin: "http://127.0.0.1:5003", replace() {} },
    history: { replaceState() {} },
    innerWidth: 1440,
    innerHeight: 900,
    sessionStorage: {
      getItem: (k) => (sessionStore.has(k) ? sessionStore.get(k) : null),
      setItem: (k, v) => sessionStore.set(k, String(v)),
      removeItem: (k) => sessionStore.delete(k),
    },
    localStorage: {
      getItem: (k) => (localStore.has(k) ? localStore.get(k) : null),
      setItem: (k, v) => localStore.set(k, String(v)),
      removeItem: (k) => localStore.delete(k),
    },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    CSS: { supports: () => true, escape: (s) => String(s) },
    HTMLElement: { prototype: {} },
    HTMLButtonElement: { prototype: {} },
    ResizeObserver: class { observe() {} disconnect() {} },
    WebSocket: class {
      static OPEN = 1;
      constructor() { this.readyState = 1; }
      addEventListener() {}
      send() {}
      close() {}
    },
    requestAnimationFrame: (fn) => { const id = setTimeout(fn, 0); timers.push(id); return id; },
    cancelAnimationFrame: (id) => clearTimeout(id),
    setTimeout: (fn, ms) => { const id = setTimeout(fn, ms); timers.push(id); return id; },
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
    getComputedStyle: () => ({ display: "block", getPropertyValue: (k) => docEl.style.getPropertyValue(k) }),
    fetch: async (url) => {
      const u = new URL(String(url), "http://127.0.0.1");
      if (u.pathname === "/api/bootstrap") {
        return { ok: true, status: 200, text: async () => JSON.stringify(bootPayload) };
      }
      if (/^\/api\/sessions\/[^/]+\/history$/.test(u.pathname)) {
        const sid = decodeURIComponent(u.pathname.split("/")[3]);
        const row = bootPayload.sessions.find((s) => s.sessionId === sid);
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({
            hasDiskHistory: true,
            source: "disk",
            sessionId: sid,
            cwd: row?.cwd || "",
            projectId: row?.projectId || "",
            projectName: row?.projectName || "",
            projectKey: row?.projectKey || "",
            projectCwd: row?.projectCwd || "",
            projectWorkspacePaths: row?.projectWorkspacePaths || [],
            messages: [
              { id: "m-1", role: "user", text: "Prompt" },
              { id: "m-2", role: "assistant", blocks: [{ type: "prose", markdown: "Answer" }] },
            ],
            acpAttached: true,
          }),
        };
      }
      if (u.pathname === "/api/workspace/environment") {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({
            environment: [["Workspace", u.searchParams.get("cwd") || "/home/u/proj-a"]],
            context: { used: 1000, size: 1048576, usedPct: 1, freeTokens: 1047576, breakdown: [], topConsumers: [] },
            loaded: [],
          }),
        };
      }
      if (u.pathname === "/api/workspace/tree") {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({
            nodes: [
              { type: "file", name: "a.txt", path: "a.txt", source: "workspace" },
              { type: "file", name: "b.txt", path: "b.txt", source: "workspace" },
            ],
          }),
        };
      }
      if (u.pathname === "/api/workspace/file") {
        const p = u.searchParams.get("path") || "a.txt";
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({
            path: p,
            source: "workspace",
            kind: "text",
            binary: false,
            content: p === "a.txt" ? `line 1 v${fileContentVersion}\nline 2\nline 3\n` : "file b content\n",
            size: 32,
          }),
        };
      }
      return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, isGitRepo: false, files: [] }) };
    },
  };
  win.window = win;
  win.globalThis = win;
  win.console = console;
  win.AbortController = AbortController;
  win.URL = URL;
  win.URLSearchParams = URLSearchParams;
  win.structuredClone = structuredClone;
  win.TextDecoder = TextDecoder;
  win.TextEncoder = TextEncoder;

  try {
    vm.runInNewContext(usageJs, win, { filename: "public/usage_ui.js" });
    vm.runInNewContext(mathJs, win, { filename: "public/math_renderer.js" });
    vm.runInNewContext(
      js +
        "\nglobalThis.__testExports = { state, getEl: (id) => document.getElementById(id), renderChatList, renderMessages, renderEnvironmentPane, renderChangesPane, renderFilesPane, refreshFileTree, renderSwarmPane, renderTerminalPane, refreshRemoteInventoryState, renderDevicesPanel, renderActiveSessions, renderAllowlistChips, renderStorageStatsGrid, activateSettingsPanel, getCurrentEnvKey, selectSession };",
      win,
      { filename: "public/app.js" },
    );
    await new Promise((r) => setTimeout(r, 40));
    const ex = win.__testExports;
    const inspectorContent = getEl("inspector-content");
    const chatList = getEl("chat-list");
    const msgScroll = getEl("message-scroll");
    const msgList = getEl("message-list");
    const settingsBody = getEl("settings-body");

    onReplaceHook = (target) => {
      if (target === chatList) chatList.scrollTop = 0;
      if (target === msgList) msgScroll.scrollTop = 0;
      if (
        target === getEl("devices-list") ||
        target === getEl("allowlist-chips") ||
        target === getEl("active-sessions-list") ||
        target === getEl("storage-stats-grid")
      ) {
        settingsBody.scrollTop = 0;
      }
    };

    // 1. Left Sidebar renderChatList() preserves #chat-list.scrollTop across browser replaceChildren clamp
    chatList.scrollTop = 145;
    ex.renderChatList();
    assert.equal(chatList.scrollTop, 145);

    // 2. Chat feed renderMessages({ preserveScroll: true }) preserves scrolled-up #message-scroll.scrollTop
    msgScroll.scrollHeight = 1600;
    msgScroll.clientHeight = 500;
    msgScroll.scrollTop = 240; // dist = 860 >= 90
    ex.renderMessages({ preserveScroll: true });
    assert.equal(msgScroll.scrollTop, 240);
    ex.renderMessages({ preserveScroll: false });
    assert.equal(msgScroll.scrollTop, 1600);

    // 3. Environment tab preserves .context-pane.scrollTop on same-envKey updates and resets on session switch
    ex.state.activeInspectorTab = "environment";
    ex.state.envState.data = {
      environment: [["Workspace", "/home/u/proj-a"]],
      context: { used: 1000, size: 1048576, usedPct: 1, freeTokens: 1047576, breakdown: [], topConsumers: [] },
      loaded: [],
    };
    ex.renderEnvironmentPane();
    const envPane1 = inspectorContent.querySelector(".context-pane");
    envPane1.scrollTop = 180;
    ex.renderEnvironmentPane();
    assert.equal(inspectorContent.querySelector(".context-pane").scrollTop, 180);
    ex.state.activeChatId = "chat-b";
    ex.state.activeSession = { sessionId: "chat-b", cwd: "/home/u/proj-b", messages: [] };
    ex.renderEnvironmentPane();
    assert.equal(inspectorContent.querySelector(".context-pane").scrollTop, 0);
    ex.state.activeChatId = "chat-a";
    ex.state.activeSession = { sessionId: "chat-a", cwd: "/home/u/proj-a", projectId: "proj-a", projectName: "proj-a", projectKey: "proj-a", projectCwd: "/home/u/proj-a", messages: [] };

    // 4. Changes tab preserves rail + diff scroll on in-place refresh, preserves rail on file switch, resets diff scroll
    ex.state.activeInspectorTab = "changes";
    ex.state.changesViewMode = "file";
    ex.state.activeChangeId = "a.js";
    ex.state.changesState = {
      cwd: "/home/u/proj-a",
      cacheKey: "local:/home/u/proj-a",
      isGitRepo: true,
      branch: "main",
      loading: false,
      error: null,
      files: [
        { id: "a.js", name: "a.js", status: "modified", updated: "Uncommitted", addCount: 2, delCount: 1, lines: [{ kind: "add", oldLn: "", newLn: 1, sig: "+", text: "x" }], raw: "+x" },
        { id: "b.js", name: "b.js", status: "modified", updated: "Uncommitted", addCount: 1, delCount: 0, lines: [{ kind: "add", oldLn: "", newLn: 1, sig: "+", text: "y" }], raw: "+y" },
      ],
    };
    ex.renderChangesPane();
    inspectorContent.querySelector(".pane-rail").scrollTop = 95;
    inspectorContent.querySelector(".pane-scroll").scrollTop = 210;
    inspectorContent.querySelector(".pane-scroll").scrollLeft = 42;
    ex.renderChangesPane();
    assert.equal(inspectorContent.querySelector(".pane-rail").scrollTop, 95);
    assert.equal(inspectorContent.querySelector(".pane-scroll").scrollTop, 210);
    assert.equal(inspectorContent.querySelector(".pane-scroll").scrollLeft, 42);
    const railBtns = inspectorContent.querySelectorAll(".pane-rail-btn");
    railBtns[3].click(); // switch to b.js with transition: "swap"
    assert.equal(ex.state.activeChangeId, "b.js");
    assert.equal(inspectorContent.querySelector(".pane-rail").scrollTop, 95);
    assert.equal(inspectorContent.querySelector(".pane-scroll").scrollTop, 0);
    assert.equal(inspectorContent.querySelector(".pane-scroll").scrollLeft, 0);

    // 5. Files tab + refreshFileTree({ force: true }) keeps rail/tree/file scroll without "Loading file..." flash
    ex.state.activeInspectorTab = "files";
    ex.state.activeFilePath = "a.txt";
    await ex.refreshFileTree({ force: true });
    await new Promise((r) => setTimeout(r, 20));
    ex.renderFilesPane();
    inspectorContent.querySelector(".pane-rail").scrollTop = 88;
    inspectorContent.querySelector(".pane-tree-body").scrollTop = 44;
    inspectorContent.querySelector(".pane-tree-collapse").open = true;
    inspectorContent.querySelector(".pane-scroll").scrollTop = 315;
    inspectorContent.querySelector(".pane-scroll").scrollLeft = 28;

    const observedFileSnapshots = [];
    const origInspectorReplace = inspectorContent.replaceChildren.bind(inspectorContent);
    inspectorContent.replaceChildren = (...nodes) => {
      origInspectorReplace(...nodes);
      observedFileSnapshots.push(inspectorContent.textContent);
    };
    fileContentVersion = 2;
    await ex.refreshFileTree({ force: true });
    await new Promise((r) => setTimeout(r, 20));
    inspectorContent.replaceChildren = origInspectorReplace;
    assert.equal(observedFileSnapshots.some((t) => t.includes("Loading file...")), false);
    assert.equal(inspectorContent.querySelector(".pane-rail").scrollTop, 88);
    assert.equal(inspectorContent.querySelector(".pane-tree-body").scrollTop, 44);
    assert.equal(inspectorContent.querySelector(".pane-tree-collapse").open, true);
    assert.equal(inspectorContent.querySelector(".pane-scroll").scrollTop, 315);
    assert.equal(inspectorContent.querySelector(".pane-scroll").scrollLeft, 28);
    assert.ok(inspectorContent.textContent.includes("line 1 v2"));

    ex.state.activeFilePath = "b.txt";
    ex.renderFilesPane();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(inspectorContent.querySelector(".pane-rail").scrollTop, 88);
    assert.equal(inspectorContent.querySelector(".pane-scroll").scrollTop, 0);
    assert.equal(inspectorContent.querySelector(".pane-scroll").scrollLeft, 0);

    // 6. Swarm tab restores .swarm-feed.scrollTop post-mount, preserves roster & graph scroll, and uses focus({ preventScroll: true })
    ex.state.activeInspectorTab = "swarm";
    ex.state.swarmState.sessionId = "chat-a";
    ex.state.swarmState.autoScroll = false;
    ex.state.swarmState.subView = "board";
    ex.state.swarmState.data = {
      available: true,
      swarmId: "chat-a",
      title: "Scroll Swarm",
      latestSeq: 2,
      workingCount: 1,
      waitingCount: 1,
      killedCount: 0,
      activeCount: 2,
      members: [
        { name: "coordinator", conversationId: "chat-a", role: "coordinator", modelLabel: "Gemini", workspaceMode: "inherit", status: "working", lastReadSeq: 2, postCount: 1 },
        { name: "worker-1", conversationId: "w-1", role: "worker", modelLabel: "Claude", workspaceMode: "share", status: "waiting", wakeMode: "mentions", lastReadSeq: 1, postCount: 1 },
      ],
      messages: [
        { seq: 1, agent: "coordinator", role: "coordinator", text: "@worker-1 task", time: "10:00", kind: "brief", mentions: ["worker-1"] },
        { seq: 2, agent: "worker-1", role: "worker", text: "@coordinator done", time: "10:01", kind: null, mentions: ["coordinator"] },
      ],
    };
    ex.renderSwarmPane();
    inspectorContent.querySelector(".swarm-roster").scrollTop = 55;
    inspectorContent.querySelector(".swarm-feed").scrollTop = 190;
    const prevSearchInput = inspectorContent.querySelector(".swarm-search-input");
    win.document.activeElement = prevSearchInput;
    prevSearchInput.selectionStart = 0;
    prevSearchInput.selectionEnd = 0;
    ex.renderSwarmPane();
    const nextFeed = inspectorContent.querySelector(".swarm-feed");
    const nextSearchInput = inspectorContent.querySelector(".swarm-search-input");
    assert.equal(inspectorContent.querySelector(".swarm-roster").scrollTop, 55);
    assert.equal(nextFeed.scrollTop, 190);
    assert.equal(nextFeed._lastScrollTopSetConnected, true);
    assert.equal(nextSearchInput._focusCalls[0]?.preventScroll, true);

    ex.state.swarmState.subView = "graph";
    ex.renderSwarmPane();
    inspectorContent.querySelector(".swarm-graph-view").scrollTop = 130;
    ex.renderSwarmPane();
    assert.equal(inspectorContent.querySelector(".swarm-graph-view").scrollTop, 130);

    // 7. Terminal tab avoids tearing down/remounting when same termCacheKey is already mounted
    ex.state.activeInspectorTab = "terminal";
    ex.renderTerminalPane();
    const mountedTermPane = inspectorContent.childNodes[0];
    assert.ok(mountedTermPane?.classList?.contains("term-pane"));
    ex.renderTerminalPane();
    assert.equal(inspectorContent.childNodes[0], mountedTermPane);

    // 8. refreshRemoteInventoryState() does not tear down unchanged active inspector pane
    ex.state.activeInspectorTab = "environment";
    ex.renderEnvironmentPane();
    const stableEnvPane = inspectorContent.querySelector(".context-pane");
    stableEnvPane.scrollTop = 140;
    await ex.refreshRemoteInventoryState();
    assert.equal(inspectorContent.querySelector(".context-pane"), stableEnvPane);
    assert.equal(stableEnvPane.scrollTop, 140);

    // 9. Settings panels preserve #settings-body.scrollTop across re-renders and reset to 0 on category switch
    ex.state.nodes = [{ id: "pc", label: "PC", online: true, platform: "win32", arch: "x64", capabilities: {}, machineConfig: {} }];
    ex.state.authSessions = [{ sid: "s-1", device: "Browser", ip: "127.0.0.1", current: true, lastSeenAt: new Date().toISOString() }];
    settingsBody.scrollTop = 260;
    ex.renderAllowlistChips();
    assert.equal(settingsBody.scrollTop, 260);
    ex.renderActiveSessions();
    assert.equal(settingsBody.scrollTop, 260);
    ex.renderDevicesPanel();
    assert.equal(settingsBody.scrollTop, 260);
    ex.renderStorageStatsGrid({ totalBytes: 1024, conversationsBytes: 512, brainScratchBytes: 256, brainLogsBytes: 256, conversationCount: 2 });
    assert.equal(settingsBody.scrollTop, 260);
    ex.activateSettingsPanel("devices");
    assert.equal(settingsBody.scrollTop, 0);
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

test("pane resizers (#inspector-resizer / #sidebar-resizer) never get stuck in resizing state on macOS capture loss, missed pointerup, or titlebar drag", async () => {
  const html = fs.readFileSync(path.join(ROOT_DIR, "public/index.html"), "utf8");
  const stylesCss = fs.readFileSync(path.join(ROOT_DIR, "public/styles.css"), "utf8");
  const usageJs = fs.readFileSync(path.join(ROOT_DIR, "public/usage_ui.js"), "utf8");
  const mathJs = fs.readFileSync(path.join(ROOT_DIR, "public/math_renderer.js"), "utf8");
  const js = fs.readFileSync(path.join(ROOT_DIR, "public/app.js"), "utf8");
  const htmlIds = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));

  const timers = [];
  const elCache = new Map();
  let win = null;

  const makeListenerStore = () => {
    const entries = new Map();
    const toCapture = (opts) => (typeof opts === "boolean" ? opts : Boolean(opts?.capture));
    return {
      add(type, fn, opts) {
        const cap = toCapture(opts);
        const arr = entries.get(type) || [];
        if (!arr.some((e) => e.fn === fn && e.capture === cap)) {
          arr.push({ fn, capture: cap });
          entries.set(type, arr);
        }
      },
      remove(type, fn, opts) {
        const cap = toCapture(opts);
        const arr = entries.get(type);
        if (!arr) return;
        const next = arr.filter((e) => !(e.fn === fn && e.capture === cap));
        if (next.length) entries.set(type, next);
        else entries.delete(type);
      },
      dispatch(ev) {
        const arr = [...(entries.get(ev.type) || [])];
        for (const item of arr) item.fn(ev);
      },
      count(type) {
        return (entries.get(type) || []).length;
      },
    };
  };

  const makeEl = (tag = "DIV", id = "") => {
    const attrs = new Map();
    const classes = new Set();
    const listeners = makeListenerStore();
    const styleProps = new Map();
    const capturedPointers = new Set();
    const el = {
      nodeType: 1,
      id,
      tagName: String(tag || "DIV").toUpperCase(),
      dataset: {},
      childNodes: [],
      children: [],
      childElementCount: 0,
      parentNode: null,
      style: {
        setProperty(k, v) { styleProps.set(k, String(v)); },
        getPropertyValue(k) { return styleProps.get(k) || ""; },
        removeProperty(k) { styleProps.delete(k); },
      },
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
      textContent: "",
      innerHTML: "",
      value: "",
      checked: false,
      disabled: false,
      open: false,
      scrollTop: 0,
      scrollLeft: 0,
      scrollHeight: 0,
      clientHeight: 600,
      _throwOnCapture: false,
      setPointerCapture(pointerId) {
        if (el._throwOnCapture) throw new Error("NotFoundError: Invalid pointerId");
        capturedPointers.add(pointerId);
      },
      hasPointerCapture(pointerId) {
        return capturedPointers.has(pointerId);
      },
      releasePointerCapture(pointerId) {
        if (el._throwOnCapture) throw new Error("NotFoundError: Failed to release");
        capturedPointers.delete(pointerId);
      },
      addEventListener(type, fn, opts) { listeners.add(type, fn, opts); },
      removeEventListener(type, fn, opts) { listeners.remove(type, fn, opts); },
      dispatchEvent(ev) { listeners.dispatch(ev); },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.get(k) ?? null; },
      removeAttribute(k) { attrs.delete(k); },
      hasAttribute(k) { return attrs.has(k); },
      contains(target) { return target === el; },
      closest() { return null; },
      querySelector() { return null; },
      querySelectorAll() { return []; },
      append(...nodes) { el.childNodes.push(...nodes); },
      appendChild(c) { el.childNodes.push(c); return c; },
      replaceChildren(...nodes) { el.childNodes = [...nodes]; },
      focus() {},
      blur() {},
      select() {},
      setSelectionRange() {},
      click() {},
      scrollTo() {},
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

  const getEl = (id) => {
    if (!htmlIds.has(id)) return null;
    if (!elCache.has(id)) {
      const tag = id.endsWith("-dialog") ? "DIALOG" : "DIV";
      elCache.set(id, makeEl(tag, id));
    }
    return elCache.get(id);
  };

  const docEl = makeEl("HTML", "html");
  const bodyEl = makeEl("BODY", "body");
  const localStore = new Map();
  const sessionStore = new Map();
  const winListeners = makeListenerStore();
  const docListeners = makeListenerStore();

  const doc = {
    hidden: false,
    visibilityState: "visible",
    activeElement: bodyEl,
    hasFocus: () => true,
    documentElement: docEl,
    body: bodyEl,
    fonts: { ready: Promise.resolve() },
    getElementById: (id) => getEl(id),
    querySelector: () => makeEl(),
    querySelectorAll: () => [],
    createElement: (tag) => makeEl(String(tag || "div").toUpperCase()),
    createElementNS: (_ns, tag) => makeEl(String(tag || "svg").toUpperCase()),
    createTextNode: (t) => ({ nodeType: 3, textContent: String(t ?? "") }),
    createDocumentFragment: () => makeEl("#FRAG"),
    addEventListener(type, fn, opts) { docListeners.add(type, fn, opts); },
    removeEventListener(type, fn, opts) { docListeners.remove(type, fn, opts); },
    dispatchEvent(ev) { docListeners.dispatch(ev); },
  };

  win = {
    navigator: { platform: "MacIntel", userAgent: "Mozilla/5.0 Electron", clipboard: { async writeText() {} } },
    document: doc,
    location: { protocol: "http:", host: "127.0.0.1:5003", pathname: "/", search: "", hash: "", origin: "http://127.0.0.1:5003", replace() {} },
    history: { replaceState() {} },
    innerWidth: 1440,
    innerHeight: 900,
    sessionStorage: {
      getItem: (k) => (sessionStore.has(k) ? sessionStore.get(k) : null),
      setItem: (k, v) => sessionStore.set(k, String(v)),
      removeItem: (k) => sessionStore.delete(k),
    },
    localStorage: {
      getItem: (k) => (localStore.has(k) ? localStore.get(k) : null),
      setItem: (k, v) => localStore.set(k, String(v)),
      removeItem: (k) => localStore.delete(k),
    },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    CSS: { supports: () => true, escape: (s) => String(s) },
    HTMLElement: { prototype: {} },
    HTMLButtonElement: { prototype: {} },
    ResizeObserver: class { observe() {} disconnect() {} },
    WebSocket: class { static OPEN = 1; constructor() { this.readyState = 1; } addEventListener() {} send() {} close() {} },
    requestAnimationFrame: (fn) => { const id = setTimeout(fn, 0); timers.push(id); return id; },
    cancelAnimationFrame: (id) => clearTimeout(id),
    setTimeout: (fn, ms) => { const id = setTimeout(fn, ms); timers.push(id); return id; },
    clearTimeout: (id) => clearTimeout(id),
    setInterval: () => 1,
    clearInterval() {},
    addEventListener(t, fn, opts) { winListeners.add(t, fn, opts); },
    removeEventListener(t, fn, opts) { winListeners.remove(t, fn, opts); },
    dispatchEvent(ev) { winListeners.dispatch(ev); },
    getComputedStyle: () => ({ display: "block", getPropertyValue: (k) => docEl.style.getPropertyValue(k) }),
    fetch: async (url) => {
      const u = new URL(String(url), "http://127.0.0.1");
      if (u.pathname === "/api/bootstrap") {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({
            version: "0.4.9",
            acp: { connected: true, version: "1.5.25", name: "Mock ACP" },
            sessions: [],
            workspaces: [],
            projects: [],
            skillCommands: [],
            settings: { defaultCwd: "/home/u/proj-a", allowlist: [] },
            usingDefaultPassword: false,
            bindAddr: "127.0.0.1:5003",
          }),
        };
      }
      return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, available: false }) };
    },
  };
  win.window = win;
  win.globalThis = win;
  win.console = console;
  win.AbortController = AbortController;
  win.URL = URL;
  win.URLSearchParams = URLSearchParams;
  win.structuredClone = structuredClone;
  win.TextEncoder = TextEncoder;

  try {
    vm.runInNewContext(usageJs, win, { filename: "public/usage_ui.js" });
    vm.runInNewContext(mathJs, win, { filename: "public/math_renderer.js" });
    vm.runInNewContext(js, win, { filename: "public/app.js" });
    await new Promise((r) => setTimeout(r, 30));

    const inspectorResizer = getEl("inspector-resizer");
    const sidebarResizer = getEl("sidebar-resizer");
    assert.ok(inspectorResizer && sidebarResizer);

    const dragWinTypes = ["pointermove", "pointerup", "pointercancel", "mouseup", "contextmenu", "keydown", "blur"];
    const baselineWin = Object.fromEntries(dragWinTypes.map((t) => [t, winListeners.count(t)]));
    const baselineDocVis = docListeners.count("visibilitychange");

    const assertListenersAtBaseline = (label) => {
      for (const t of dragWinTypes) {
        assert.equal(winListeners.count(t), baselineWin[t], `${label}: window listener count for ${t}`);
      }
      assert.equal(docListeners.count("visibilitychange"), baselineDocVis, `${label}: document visibilitychange`);
    };

    const assertNotResizing = (label) => {
      assert.equal(bodyEl.classList.contains("is-resizing"), false, `${label}: body.is-resizing`);
      assert.equal(bodyEl.classList.contains("is-resizing-inspector"), false, `${label}: body.is-resizing-inspector`);
      assert.equal(bodyEl.classList.contains("is-resizing-sidebar"), false, `${label}: body.is-resizing-sidebar`);
      assertListenersAtBaseline(label);
    };

    assertNotResizing("initial");

    // 1. Normal drag on #inspector-resizer across window capture + target deduplication
    inspectorResizer.dispatchEvent({
      type: "pointerdown",
      button: 0,
      pointerId: 1,
      clientX: 980,
      buttons: 1,
      preventDefault() {},
    });
    assert.equal(bodyEl.classList.contains("is-resizing"), true);
    assert.equal(bodyEl.classList.contains("is-resizing-inspector"), true);
    assert.equal(inspectorResizer.hasPointerCapture(1), true);
    assert.equal(docEl.style.getPropertyValue("--inspector-width"), "460px");
    assert.equal(winListeners.count("pointermove"), baselineWin.pointermove + 1);
    assert.equal(winListeners.count("blur"), baselineWin.blur + 1);
    assert.equal(docListeners.count("visibilitychange"), baselineDocVis + 1);

    const moveEv = { type: "pointermove", pointerId: 1, clientX: 900, buttons: 1 };
    win.dispatchEvent(moveEv);
    inspectorResizer.dispatchEvent(moveEv);
    assert.equal(docEl.style.getPropertyValue("--inspector-width"), "540px");

    win.dispatchEvent({ type: "pointerup", pointerId: 1, buttons: 0 });
    assert.equal(inspectorResizer.hasPointerCapture(1), false);
    assert.equal(localStore.get("agyremote_inspector_width"), "540");
    assertNotResizing("normal drag end");

    // 2. lostpointercapture without pointerup clears state and stops subsequent moves
    inspectorResizer.dispatchEvent({
      type: "pointerdown",
      button: 0,
      pointerId: 2,
      clientX: 960,
      buttons: 1,
      preventDefault() {},
    });
    win.dispatchEvent({ type: "pointermove", pointerId: 2, clientX: 920, buttons: 1 });
    assert.equal(docEl.style.getPropertyValue("--inspector-width"), "520px");
    inspectorResizer.dispatchEvent({ type: "lostpointercapture", pointerId: 2 });
    assert.equal(localStore.get("agyremote_inspector_width"), "520");
    assertNotResizing("lostpointercapture");

    win.dispatchEvent({ type: "pointermove", pointerId: 2, clientX: 700, buttons: 0 });
    inspectorResizer.dispatchEvent({ type: "pointermove", pointerId: 2, clientX: 700, buttons: 1 });
    assert.equal(docEl.style.getPropertyValue("--inspector-width"), "520px");
    assertNotResizing("post-lostpointercapture move");

    // 3. pointermove with buttons === 0 (missed pointerup) immediately finishes without jumping width
    inspectorResizer.dispatchEvent({
      type: "pointerdown",
      button: 0,
      pointerId: 3,
      clientX: 940,
      buttons: 1,
      preventDefault() {},
    });
    win.dispatchEvent({ type: "pointermove", pointerId: 3, clientX: 880, buttons: 1 });
    assert.equal(docEl.style.getPropertyValue("--inspector-width"), "560px");
    win.dispatchEvent({ type: "pointermove", pointerId: 3, clientX: 600, buttons: 0 });
    assert.equal(docEl.style.getPropertyValue("--inspector-width"), "560px");
    assert.equal(localStore.get("agyremote_inspector_width"), "560");
    assertNotResizing("buttons===0 failsafe");

    // 4a. mouseup fallback (no pointerId) ignores secondary release while primary held, finishes on primary release
    inspectorResizer.dispatchEvent({
      type: "pointerdown",
      button: 0,
      pointerId: 4,
      clientX: 950,
      buttons: 1,
      preventDefault() {},
    });
    win.dispatchEvent({ type: "mouseup", button: 2, buttons: 1 });
    assert.equal(bodyEl.classList.contains("is-resizing"), true);
    win.dispatchEvent({ type: "mouseup", button: 0, buttons: 0 });
    assertNotResizing("mouseup fallback");

    // 4b. window blur exits resizing
    inspectorResizer.dispatchEvent({
      type: "pointerdown",
      button: 0,
      pointerId: 5,
      clientX: 950,
      buttons: 1,
      preventDefault() {},
    });
    win.dispatchEvent({ type: "blur" });
    assertNotResizing("window blur");

    // 4c. window contextmenu exits resizing
    inspectorResizer.dispatchEvent({
      type: "pointerdown",
      button: 0,
      pointerId: 6,
      clientX: 950,
      buttons: 1,
      preventDefault() {},
    });
    win.dispatchEvent({ type: "contextmenu" });
    assertNotResizing("window contextmenu");

    // 4d. document visibilitychange (hidden) exits resizing
    inspectorResizer.dispatchEvent({
      type: "pointerdown",
      button: 0,
      pointerId: 7,
      clientX: 950,
      buttons: 1,
      preventDefault() {},
    });
    doc.visibilityState = "hidden";
    doc.dispatchEvent({ type: "visibilitychange" });
    doc.visibilityState = "visible";
    assertNotResizing("visibilitychange hidden");

    // 5a. Escape reverts width back to startWidth and cancels propagation
    inspectorResizer.dispatchEvent({
      type: "pointerdown",
      button: 0,
      pointerId: 8,
      clientX: 940,
      buttons: 1,
      preventDefault() {},
    });
    win.dispatchEvent({ type: "pointermove", pointerId: 8, clientX: 800, buttons: 1 });
    assert.equal(docEl.style.getPropertyValue("--inspector-width"), "640px");
    let escPrevented = false;
    let escStopped = false;
    win.dispatchEvent({
      type: "keydown",
      key: "Escape",
      preventDefault() { escPrevented = true; },
      stopPropagation() { escStopped = true; },
    });
    assert.equal(escPrevented, true);
    assert.equal(escStopped, true);
    assert.equal(docEl.style.getPropertyValue("--inspector-width"), "490px");
    assert.equal(localStore.get("agyremote_inspector_width"), "490");
    assertNotResizing("Escape revert");

    // 5b. Touch pointer survives pointermove without buttons and finishes on pointerup; shared #sidebar-resizer also cleans up
    inspectorResizer.dispatchEvent({
      type: "pointerdown",
      button: 0,
      pointerId: 12,
      pointerType: "touch",
      clientX: 960,
      preventDefault() {},
    });
    win.dispatchEvent({ type: "pointermove", pointerId: 12, pointerType: "touch", clientX: 910, buttons: 0 });
    assert.equal(bodyEl.classList.contains("is-resizing-inspector"), true);
    assert.equal(docEl.style.getPropertyValue("--inspector-width"), "530px");
    win.dispatchEvent({ type: "pointerup", pointerId: 12, pointerType: "touch" });
    assertNotResizing("touch drag");

    sidebarResizer.dispatchEvent({
      type: "pointerdown",
      button: 0,
      pointerId: 13,
      clientX: 280,
      buttons: 1,
      preventDefault() {},
    });
    assert.equal(bodyEl.classList.contains("is-resizing-sidebar"), true);
    win.dispatchEvent({ type: "pointermove", pointerId: 13, clientX: 320, buttons: 1 });
    assert.equal(docEl.style.getPropertyValue("--sidebar-width"), "320px");
    win.dispatchEvent({ type: "keydown", key: "Escape", preventDefault() {}, stopPropagation() {} });
    assert.equal(docEl.style.getPropertyValue("--sidebar-width"), "264px");
    assertNotResizing("sidebar Escape revert");

    // 6. macOS Ctrl+click does not enter resizing state
    inspectorResizer.dispatchEvent({
      type: "pointerdown",
      button: 0,
      ctrlKey: true,
      pointerId: 9,
      clientX: 900,
      buttons: 1,
      preventDefault() {},
    });
    assertNotResizing("macOS ctrl+click ignored");

    // 7. Throwing setPointerCapture / releasePointerCapture does not break drag or leave is-resizing stuck
    inspectorResizer._throwOnCapture = true;
    inspectorResizer.dispatchEvent({
      type: "pointerdown",
      button: 0,
      pointerId: 10,
      clientX: 910,
      buttons: 1,
      preventDefault() {},
    });
    assert.equal(bodyEl.classList.contains("is-resizing"), true);
    assert.equal(bodyEl.classList.contains("is-resizing-inspector"), true);
    win.dispatchEvent({ type: "pointermove", pointerId: 10, clientX: 860, buttons: 1 });
    assert.equal(docEl.style.getPropertyValue("--inspector-width"), "580px");
    inspectorResizer.setPointerCapture = () => { throw new Error("throw on set"); };
    // Simulate capture existing while releasePointerCapture throws
    inspectorResizer.hasPointerCapture = () => true;
    win.dispatchEvent({ type: "pointerup", pointerId: 10, buttons: 0 });
    assert.equal(localStore.get("agyremote_inspector_width"), "580");
    assertNotResizing("throwing pointer capture");

    // 8. Static CSS & HTML checks for Electron macOS/Windows titlebar drag override & resizer DOM order
    assert.match(
      stylesCss,
      /:root\[data-desktop-titlebar="macos-inset"\]:not\(\[data-desktop-fullscreen="true"\]\)\s+body\.is-resizing\s+\.inspector-header[\s\S]*?-webkit-app-region:\s*no-drag;/,
    );
    assert.match(
      stylesCss,
      /:root\[data-desktop-titlebar="windows-overlay"\]:not\(\[data-desktop-fullscreen="true"\]\)\s+body\.is-resizing\s+\.inspector-header[\s\S]*?-webkit-app-region:\s*no-drag;/,
    );
    const inspectorSlice = html.slice(html.indexOf('<aside id="inspector"'), html.indexOf("</aside>", html.indexOf('<aside id="inspector"')));
    const innerIdx = inspectorSlice.indexOf('<div class="inspector-inner">');
    const resizerIdx = inspectorSlice.indexOf('id="inspector-resizer"');
    assert.ok(innerIdx >= 0 && resizerIdx > innerIdx, "#inspector-resizer must follow .inspector-inner inside #inspector");
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

test("mobile PWA metadata, swipe drawer guards, Universal Back priority, and Android bridge hooks", async () => {
  const html = fs.readFileSync(path.join(ROOT_DIR, "public/index.html"), "utf8");
  const loginHtml = fs.readFileSync(path.join(ROOT_DIR, "public/login.html"), "utf8");
  const manifestRaw = fs.readFileSync(path.join(ROOT_DIR, "public/manifest.json"), "utf8");
  const iconSvg = fs.readFileSync(path.join(ROOT_DIR, "public/icon.svg"), "utf8");
  const js = fs.readFileSync(path.join(ROOT_DIR, "public/app.js"), "utf8");
  const usageJs = fs.readFileSync(path.join(ROOT_DIR, "public/usage_ui.js"), "utf8");
  const mathJs = fs.readFileSync(path.join(ROOT_DIR, "public/math_renderer.js"), "utf8");

  const manifest = JSON.parse(manifestRaw);
  assert.equal(manifest.name, "AgyRemote");
  assert.equal(manifest.display, "standalone");
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.some((i) => i.src === "/icon.svg"));
  assert.match(iconSvg, /<svg[\s\S]*viewBox="0 0 512 512"/);
  assert.match(html, /viewport-fit=cover/);
  assert.match(html, /<link rel="manifest" href="\/manifest\.json">/);
  assert.match(html, /<meta name="theme-color"/);
  assert.match(html, /id="btn-switch-host"/);
  assert.match(loginHtml, /viewport-fit=cover/);
  assert.match(loginHtml, /<link rel="manifest" href="\/manifest\.json">/);

  const htmlIds = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  const elCache = new Map();
  const makeEl = (tag = "DIV", id = "") => {
    const classes = new Set();
    const attrs = new Map();
    const listeners = {};
    let popOpen = false;
    const el = {
      id,
      nodeType: tag === "#FRAG" ? 11 : 1,
      tagName: String(tag || "DIV").toUpperCase(),
      dataset: {},
      style: {
        _props: new Map(),
        setProperty(k, v) { this._props.set(k, String(v)); },
        getPropertyValue(k) { return this._props.get(k) || ""; },
        removeProperty(k) {
          this._props.delete(k);
          const camel = String(k).replace(/-([a-z])/g, (_m, c) => c.toUpperCase());
          delete this[k];
          delete this[camel];
        },
      },
      classList: {
        add(...cs) { cs.forEach((c) => classes.add(c)); },
        remove(...cs) { cs.forEach((c) => classes.delete(c)); },
        toggle(c, force) {
          if (force === undefined) {
            if (classes.has(c)) { classes.delete(c); return false; }
            classes.add(c); return true;
          }
          if (force) classes.add(c); else classes.delete(c);
          return Boolean(force);
        },
        contains(c) { return classes.has(c); },
      },
      hidden: false,
      textContent: "",
      innerHTML: "",
      value: "",
      checked: false,
      open: false,
      scrollTop: 0,
      scrollLeft: 0,
      scrollWidth: 320,
      clientWidth: 320,
      scrollHeight: 600,
      clientHeight: 600,
      childNodes: [],
      children: [],
      childElementCount: 0,
      addEventListener(t, fn) { (listeners[t] ||= []).push(fn); },
      removeEventListener() {},
      dispatchEvent(ev) { for (const fn of listeners[ev.type] || []) fn(ev); },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.get(k) ?? null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); },
      closest() { return null; },
      querySelector() { return null; },
      querySelectorAll() { return []; },
      append(...nodes) { this.childNodes.push(...nodes); this.childElementCount = this.childNodes.length; },
      appendChild(c) { this.childNodes.push(c); this.childElementCount = this.childNodes.length; return c; },
      replaceChildren(...nodes) { this.childNodes = [...nodes]; this.childElementCount = this.childNodes.length; },
      remove() {},
      focus() {},
      select() {},
      scrollTo() {},
      scrollIntoView() {},
      getBoundingClientRect() { return { top: 0, left: 0, right: 320, bottom: 600, width: 320, height: 600 }; },
      matches(sel) { return sel === ":popover-open" ? popOpen : false; },
      getAnimations() { return []; },
      showPopover() { popOpen = true; },
      hidePopover() { popOpen = false; },
      showModal() { this.open = true; },
      close() { this.open = false; },
    };
    return el;
  };

  const getEl = (id) => {
    if (!htmlIds.has(id)) return null;
    if (!elCache.has(id)) elCache.set(id, makeEl("DIV", id));
    return elCache.get(id);
  };

  const docEl = makeEl("HTML", "html");
  const bodyEl = makeEl("BODY", "body");
  const themeMeta = makeEl("META", "theme-meta");
  const backLog = [];
  const barLog = [];
  const hapticLog = [];
  let webReadyCount = 0;
  let hostSwitchedCount = 0;
  const docListeners = {};
  const winListeners = {};
  const timers = [];
  const store = new Map();
  let biometricEnabledState = true;
  const wsInstances = [];
  let longTimerCount = 0;

  const win = {
    innerWidth: 390,
    innerHeight: 844,
    scrollX: 0,
    scrollY: 0,
    scrollTo(x, y) { this.scrollX = Number(x || 0); this.scrollY = Number(y || 0); },
    document: {
      documentElement: docEl,
      body: bodyEl,
      fonts: { ready: Promise.resolve() },
      getElementById: (id) => getEl(id),
      querySelector: (sel) => (sel === 'meta[name="theme-color"]' ? themeMeta : makeEl()),
      querySelectorAll: (sel) => (sel === "dialog" ? [getEl("settings-dialog"), getEl("command-palette-dialog")] : []),
      createElement: (tag) => makeEl(tag),
      createElementNS: (_ns, tag) => makeEl(tag),
      createTextNode: (t) => ({ nodeType: 3, data: String(t), nodeValue: String(t), textContent: String(t) }),
      createDocumentFragment: () => makeEl("#FRAG"),
      addEventListener(t, fn) { (docListeners[t] ||= []).push(fn); },
      removeEventListener(t, fn) { docListeners[t] = (docListeners[t] || []).filter((f) => f !== fn); },
      dispatchEvent(ev) { for (const fn of docListeners[ev.type] || []) fn(ev); },
    },
    location: { protocol: "https:", host: "agy.example", pathname: "/", search: "", origin: "https://agy.example", replace() {} },
    history: { replaceState() {} },
    navigator: { clipboard: { async writeText() {} } },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
    matchMedia: (q) => ({ matches: q === "(pointer: coarse)", addEventListener() {} }),
    CSS: { supports: () => true, escape: (s) => String(s) },
    HTMLElement: { prototype: {} },
    HTMLButtonElement: { prototype: {} },
    ResizeObserver: class { observe() {} disconnect() {} },
    WebSocket: class {
      static OPEN = 1;
      constructor(url = "") {
        this.url = String(url);
        this.readyState = 1;
        this._h = {};
        this.closedWith = null;
        wsInstances.push(this);
      }
      addEventListener(t, fn) { (this._h[t] ||= []).push(fn); }
      emitMessage(obj) { (this._h.message || []).forEach((fn) => fn({ data: JSON.stringify(obj) })); }
      send() {}
      close(code = 1000, reason = "") {
        this.readyState = 3;
        this.closedWith = { code, reason };
        (this._h.close || []).forEach((fn) => fn({ code, reason }));
      }
    },
    requestAnimationFrame: (fn) => { const id = setTimeout(fn, 0); timers.push(id); return id; },
    cancelAnimationFrame: (id) => clearTimeout(id),
    setTimeout: (fn, ms) => { if (ms > 100) { longTimerCount += 1; return longTimerCount; } const id = setTimeout(fn, ms); timers.push(id); return id; },
    clearTimeout: (id) => clearTimeout(id),
    setInterval: () => 0,
    clearInterval() {},
    addEventListener(t, fn) { (winListeners[t] ||= []).push(fn); },
    removeEventListener(t, fn) { winListeners[t] = (winListeners[t] || []).filter((f) => f !== fn); },
    dispatchEvent(ev) { for (const fn of winListeners[ev.type] || []) fn(ev); },
    getComputedStyle: (el) => ({ display: "block", overflowX: el?.dataset?.overflowX || "visible" }),
    AgyAndroid: {
      setCanGoBack(flag) { backLog.push(Boolean(flag)); },
      syncSystemBars(bgHex, isDark) { barLog.push({ bgHex, isDark }); },
      onWebAppReady() { webReadyCount += 1; },
      openHostSwitcher() { hostSwitchedCount += 1; },
      haptic(kind) { hapticLog.push(String(kind)); },
      getShellInfo() {
        return JSON.stringify({
          platform: "android",
          version: "0.6.6",
          versionCode: 23,
          biometricAvailable: true,
          biometricLockEnabled: biometricEnabledState,
          hapticsSupported: true,
          activeHostUrl: "https://agy.example.com",
        });
      },
      setBiometricEnabled(flag) {
        biometricEnabledState = Boolean(flag);
        return biometricEnabledState;
      },
      cancelNotification() {},
    },
    fetch: async (url) => {
      if (String(url).startsWith("/api/bootstrap")) {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({
            acp: { connected: true },
            sessions: [{ sessionId: "chat-m1", title: "Mobile Chat", cwd: "/tmp" }],
            workspaces: ["/tmp"],
            settings: { defaultCwd: "/tmp", defaultModel: "gemini-4-neon", defaultEffort: "high", defaultMode: "default", quotaTtl: "0" },
          }),
        };
      }
      return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, messages: [] }) };
    },
  };
  win.window = win;
  win.globalThis = win;
  win.console = console;
  win.AbortController = AbortController;
  win.URL = URL;
  win.URLSearchParams = URLSearchParams;
  win.structuredClone = structuredClone;
  win.TextEncoder = TextEncoder;

  try {
    vm.runInNewContext(usageJs, win, { filename: "public/usage_ui.js" });
    vm.runInNewContext(mathJs, win, { filename: "public/math_renderer.js" });
    vm.runInNewContext(
      js +
        "\nglobalThis.__testExports = { state, getEl: (id) => document.getElementById(id), setView, openSettingsView, toggleSidebar, toggleInspector, handleMobileBackNavigation, shouldYieldSwipeToTarget, computeSwipeSnapDecision, receiveAndroidSharePayload, isCoarseTouchDevice, getComposerMarkdown, isHapticsSupported, getStoredHapticsMode, applyHapticsMode, triggerHaptic, copyTextWithFeedback };",
      win,
      { filename: "public/app.js" },
    );
    for (let i = 0; i < 20 && webReadyCount === 0; i++) {
      await new Promise((r) => setTimeout(r, 15));
    }
    const ex = win.__testExports;

    // Bridge initialization, Settings -> Security Android rows & Change server button
    assert.equal(getEl("android-server-setting-row").hidden, false);
    assert.equal(getEl("android-server-url-desc").textContent, "https://agy.example.com");
    assert.equal(getEl("android-biometric-setting-row").hidden, false);
    assert.equal(getEl("set-android-biometric-lock").checked, true);
    getEl("set-android-biometric-lock").checked = false;
    getEl("set-android-biometric-lock").dispatchEvent({ type: "change" });
    assert.equal(biometricEnabledState, false);
    assert.equal(getEl("btn-switch-host").hidden, false);
    assert.ok(webReadyCount >= 1);
    assert.ok(barLog.length >= 1);
    assert.equal(barLog[barLog.length - 1].bgHex, "#FFFFFF");
    assert.equal(themeMeta.getAttribute("content"), "#FFFFFF");
    getEl("btn-switch-host").dispatchEvent({ type: "click" });
    assert.equal(hostSwitchedCount, 1);

    // Static CSS checks for mobile Inspector tabbar non-shrink, Topbar action grouping & full-page Settings
    const stylesCss = fs.readFileSync(path.join(ROOT_DIR, "public/styles.css"), "utf8");
    assert.match(stylesCss, /\.inspector-tab\s*\{[\s\S]*?flex:\s*none;/);
    assert.match(stylesCss, /\.topbar-title\s*\{\s*margin-inline-end:\s*auto;\s*\}/);
    assert.match(stylesCss, /\.ui-dialog\.settings-dialog\s*\{[\s\S]*?border-radius:\s*0;/);
    assert.match(html, /id="android-biometric-setting-row"/);
    assert.match(html, /id="android-server-setting-row"/);

    // Coarse-pointer mobile device detection (for newline Enter)
    assert.equal(ex.isCoarseTouchDevice(), true);

    // Universal Back priority stack: Settings -> Slash Menu -> Usage -> Inspector -> Sidebar -> Unhandled
    ex.toggleSidebar(true);
    ex.toggleInspector(true);
    ex.setView("usage");
    getEl("slash-menu").hidden = false;
    ex.openSettingsView();
    assert.equal(ex.handleMobileBackNavigation(), "consumed");
    assert.equal(getEl("settings-dialog").open, false);

    assert.equal(ex.handleMobileBackNavigation(), "consumed");
    assert.equal(getEl("slash-menu").hidden, true);

    assert.equal(ex.handleMobileBackNavigation(), "consumed");
    assert.equal(ex.state.inUsage, false);

    ex.toggleInspector(true);
    ex.toggleSidebar(true);
    assert.equal(ex.handleMobileBackNavigation(), "consumed");
    assert.equal(bodyEl.classList.contains("inspector-collapsed"), true);
    assert.equal(bodyEl.classList.contains("sidebar-collapsed"), false);

    assert.equal(ex.handleMobileBackNavigation(), "consumed");
    assert.equal(bodyEl.classList.contains("sidebar-collapsed"), true);
    assert.equal(backLog[backLog.length - 1], false);
    assert.equal(ex.handleMobileBackNavigation(), "unhandled");

    // Swipe scroller yield guards
    const preEl = makeEl("PRE");
    preEl.scrollWidth = 900;
    preEl.clientWidth = 300;
    preEl.scrollLeft = 0;
    preEl.dataset.overflowX = "auto";
    assert.equal(ex.shouldYieldSwipeToTarget(preEl, -20), true); // can scroll right
    assert.equal(ex.shouldYieldSwipeToTarget(preEl, 20), false); // already at left edge -> can open sidebar
    preEl.scrollLeft = 40;
    assert.equal(ex.shouldYieldSwipeToTarget(preEl, 20), true); // scrolled inside -> yield right swipe to scroll back
    const termEl = makeEl("DIV");
    termEl.classList.add("term-stage");
    assert.equal(ex.shouldYieldSwipeToTarget(termEl, 30), true);
    const tabbarEl = makeEl("DIV");
    tabbarEl.classList.add("inspector-tabbar");
    tabbarEl.scrollWidth = 480;
    tabbarEl.clientWidth = 300;
    tabbarEl.scrollLeft = 0;
    assert.equal(ex.shouldYieldSwipeToTarget(tabbarEl, -20), true);
    const plainP = makeEl("P");
    assert.equal(ex.shouldYieldSwipeToTarget(plainP, 30), false);

    // Swipe snap physics
    assert.equal(ex.computeSwipeSnapDecision({ progress: 0.4, velocityPxMs: 0.05, opening: true }), true);
    assert.equal(ex.computeSwipeSnapDecision({ progress: 0.15, velocityPxMs: 0.6, opening: true }), true);
    assert.equal(ex.computeSwipeSnapDecision({ progress: 0.2, velocityPxMs: 0.1, opening: true }), false);
    assert.equal(ex.computeSwipeSnapDecision({ progress: 0.55, velocityPxMs: -0.05, opening: false }), false);
    assert.equal(ex.computeSwipeSnapDecision({ progress: 0.85, velocityPxMs: -0.6, opening: false }), false);
    assert.equal(ex.computeSwipeSnapDecision({ progress: 0.85, velocityPxMs: -0.05, opening: false }), true);

    // Share Sheet intake (text + image attachment + 6 MiB reject)
    const shareRes = ex.receiveAndroidSharePayload({
      text: "Check this log",
      attachments: [
        { kind: "image", name: "shot.png", mimeType: "image/png", size: 128, data: "aGVsbG8=" },
        { kind: "file", name: "huge.bin", mimeType: "application/octet-stream", size: 8 * 1024 * 1024, data: "xx" },
      ],
    });
    assert.equal(shareRes.addedText, true);
    assert.equal(shareRes.addedAttachments, 1);
    assert.equal(ex.getComposerMarkdown(), "Check this log");
    assert.equal(ex.state.attachments.length, 1);
    assert.equal(ex.state.attachments[0].name, "shot.png");
    assert.equal(ex.state.attachments[0].previewUrl, "data:image/png;base64,aGVsbG8=");

    // Erratic sidebar swipe & viewport lock checks
    const mainActivityKt = fs.readFileSync(
      path.join(ROOT_DIR, "native/androidApp/src/main/kotlin/org/ko6lvm/agyremote/android/MainActivity.kt"),
      "utf8",
    );
    assert.match(stylesCss, /html,\s*body\s*\{[\s\S]*?overflow:\s*clip;[\s\S]*?overscroll-behavior:\s*none;/);
    assert.match(stylesCss, /body\s*\{[\s\S]*?touch-action:\s*manipulation;/);
    assert.match(stylesCss, /\.chat-list\s*\{[\s\S]*?overflow-x:\s*hidden;[\s\S]*?overscroll-behavior:\s*contain;/);
    assert.match(stylesCss, /\.main-area,\s*\.inspector\s*\{\s*touch-action:\s*pan-y;\s*\}/);
    assert.match(stylesCss, /\.drawer-backdrop\s*\{\s*touch-action:\s*none;\s*\}/);
    assert.match(stylesCss, /\.sidebar\s*\{\s*touch-action:\s*pan-y;\s*\}/);
    assert.match(mainActivityKt, /settings\.loadWithOverviewMode\s*=\s*false/);
    assert.match(mainActivityKt, /settings\.setSupportZoom\(false\)/);
    assert.match(mainActivityKt, /settings\.builtInZoomControls\s*=\s*false/);
    assert.match(mainActivityKt, /settings\.displayZoomControls\s*=\s*false/);
    assert.match(mainActivityKt, /webView\.overScrollMode\s*=\s*View\.OVER_SCROLL_NEVER/);

    const devFilterEl = makeEl("DIV");
    devFilterEl.classList.add("sidebar-device-filter");
    devFilterEl.scrollWidth = 460;
    devFilterEl.clientWidth = 260;
    devFilterEl.scrollLeft = 0;
    assert.equal(ex.shouldYieldSwipeToTarget(devFilterEl, -20), true);

    const sidebarDom = getEl("sidebar");
    const backdropDom = getEl("drawer-backdrop");
    ex.toggleSidebar(true);
    assert.equal(bodyEl.classList.contains("sidebar-collapsed"), false);
    assert.equal(backdropDom.hidden, false);

    // Rightward first move inside open sidebar clamps to 0px and calls preventDefault() before leftward close
    let rightMovePrevented = false;
    win.document.dispatchEvent({
      type: "touchstart",
      target: sidebarDom,
      touches: [{ identifier: 1, clientX: 180, clientY: 320 }],
    });
    win.document.dispatchEvent({
      type: "touchmove",
      cancelable: true,
      preventDefault() { rightMovePrevented = true; },
      touches: [{ identifier: 1, clientX: 220, clientY: 322 }],
    });
    assert.equal(rightMovePrevented, true);
    assert.equal(bodyEl.classList.contains("is-swiping-drawer"), true);
    assert.equal(sidebarDom.style.transform, "translate3d(0.0px, 0, 0)");

    win.document.dispatchEvent({
      type: "touchmove",
      cancelable: true,
      preventDefault() {},
      touches: [{ identifier: 1, clientX: 140, clientY: 322 }],
    });
    assert.equal(sidebarDom.style.transform, "translate3d(-80.0px, 0, 0)");

    // Non-zero accidental viewport scroll offset is reset when swipe finishes
    docEl.scrollLeft = 140;
    docEl.scrollTop = 48;
    win.scrollX = 140;
    win.scrollY = 48;
    win.document.dispatchEvent({
      type: "touchend",
      changedTouches: [{ identifier: 1 }],
    });
    assert.equal(bodyEl.classList.contains("is-swiping-drawer"), false);
    assert.equal(sidebarDom.style.transform, undefined);
    assert.equal(sidebarDom.style.opacity, undefined);
    assert.equal(backdropDom.style.opacity, undefined);
    assert.equal(docEl.scrollLeft, 0);
    assert.equal(docEl.scrollTop, 0);
    assert.equal(win.scrollX, 0);
    assert.equal(win.scrollY, 0);

    // Multi-touch interruption mid-swipe clears inline styles and keeps open sidebar backdrop intact
    ex.toggleSidebar(true);
    win.document.dispatchEvent({
      type: "touchstart",
      target: sidebarDom,
      touches: [{ identifier: 2, clientX: 200, clientY: 320 }],
    });
    win.document.dispatchEvent({
      type: "touchmove",
      cancelable: true,
      preventDefault() {},
      touches: [{ identifier: 2, clientX: 140, clientY: 320 }],
    });
    assert.equal(bodyEl.classList.contains("is-swiping-drawer"), true);
    win.document.dispatchEvent({
      type: "touchstart",
      target: sidebarDom,
      touches: [
        { identifier: 2, clientX: 140, clientY: 320 },
        { identifier: 3, clientX: 240, clientY: 320 },
      ],
    });
    assert.equal(bodyEl.classList.contains("is-swiping-drawer"), false);
    assert.equal(sidebarDom.style.transform, undefined);
    assert.equal(backdropDom.hidden, false);

    // Window blur and programmatic toggleSidebar(false) mid-swipe both clear inline styles
    win.document.dispatchEvent({
      type: "touchstart",
      target: sidebarDom,
      touches: [{ identifier: 4, clientX: 200, clientY: 320 }],
    });
    win.document.dispatchEvent({
      type: "touchmove",
      cancelable: true,
      preventDefault() {},
      touches: [{ identifier: 4, clientX: 150, clientY: 320 }],
    });
    win.dispatchEvent({ type: "blur" });
    assert.equal(bodyEl.classList.contains("is-swiping-drawer"), false);
    assert.equal(sidebarDom.style.transform, undefined);

    win.document.dispatchEvent({
      type: "touchstart",
      target: sidebarDom,
      touches: [{ identifier: 5, clientX: 200, clientY: 320 }],
    });
    win.document.dispatchEvent({
      type: "touchmove",
      cancelable: true,
      preventDefault() {},
      touches: [{ identifier: 5, clientX: 150, clientY: 320 }],
    });
    ex.toggleSidebar(false);
    assert.equal(bodyEl.classList.contains("is-swiping-drawer"), false);
    assert.equal(bodyEl.classList.contains("sidebar-collapsed"), true);
    assert.equal(sidebarDom.style.transform, undefined);

    // Haptics settings row, modes, cooldown, stream_tick throttling, drawer detents, copy & switch feedback
    assert.equal(ex.isHapticsSupported(), true);
    assert.equal(getEl("haptics-setting-row").hidden, false);
    assert.equal(ex.getStoredHapticsMode(), "full");
    assert.equal(ex.state.settings.hapticsMode, "full");
    assert.match(html, /id="haptics-setting-row"/);

    hapticLog.length = 0;
    ex.applyHapticsMode("standard", { preview: true });
    assert.equal(ex.getStoredHapticsMode(), "standard");
    assert.deepEqual(hapticLog, ["tick"]);
    assert.equal(ex.triggerHaptic("stream_tick"), false);

    ex.applyHapticsMode("off", { preview: true });
    assert.equal(ex.getStoredHapticsMode(), "off");
    assert.equal(ex.triggerHaptic("confirm", { bypassCooldown: true }), false);
    assert.deepEqual(hapticLog, ["tick"]);

    ex.applyHapticsMode("full", { preview: true });
    assert.equal(ex.getStoredHapticsMode(), "full");
    assert.deepEqual(hapticLog, ["tick", "tick"]);

    // Cooldown (< 45 ms) suppresses rapid repeat unless bypassCooldown is set
    assert.equal(ex.triggerHaptic("tap"), false);
    assert.equal(ex.triggerHaptic("confirm", { bypassCooldown: true }), true);
    assert.deepEqual(hapticLog, ["tick", "tick", "confirm"]);

    // stream_tick obeys 115 ms throttle and pauses during drawer swipe or hidden document
    await new Promise((r) => setTimeout(r, 130));
    hapticLog.length = 0;
    assert.equal(ex.triggerHaptic("stream_tick"), true);
    assert.equal(ex.triggerHaptic("stream_tick"), false);
    await new Promise((r) => setTimeout(r, 130));
    bodyEl.classList.add("is-swiping-drawer");
    assert.equal(ex.triggerHaptic("stream_tick"), false);
    bodyEl.classList.remove("is-swiping-drawer");
    win.document.hidden = true;
    assert.equal(ex.triggerHaptic("stream_tick"), false);
    win.document.hidden = false;
    assert.equal(ex.triggerHaptic("stream_tick"), true);
    assert.deepEqual(hapticLog, ["stream_tick", "stream_tick"]);

    // Drawer swipe threshold crossings & snap settle emit threshold_activate / threshold_deactivate / gesture_end
    hapticLog.length = 0;
    ex.toggleSidebar(false);
    win.document.dispatchEvent({
      type: "touchstart",
      target: makeEl("DIV"),
      touches: [{ identifier: 9, clientX: 40, clientY: 320 }],
    });
    win.document.dispatchEvent({
      type: "touchmove",
      cancelable: true,
      preventDefault() {},
      touches: [{ identifier: 9, clientX: 60, clientY: 320 }],
    });
    win.document.dispatchEvent({
      type: "touchmove",
      cancelable: true,
      preventDefault() {},
      touches: [{ identifier: 9, clientX: 180, clientY: 320 }],
    });
    win.document.dispatchEvent({
      type: "touchmove",
      cancelable: true,
      preventDefault() {},
      touches: [{ identifier: 9, clientX: 100, clientY: 320 }],
    });
    win.document.dispatchEvent({
      type: "touchmove",
      cancelable: true,
      preventDefault() {},
      touches: [{ identifier: 9, clientX: 180, clientY: 320 }],
    });
    win.document.dispatchEvent({
      type: "touchend",
      changedTouches: [{ identifier: 9 }],
    });
    assert.equal(bodyEl.classList.contains("sidebar-collapsed"), false);
    assert.deepEqual(hapticLog, [
      "threshold_activate",
      "threshold_deactivate",
      "threshold_activate",
      "gesture_end",
    ]);

    // Copy feedback & .ui-switch haptics
    hapticLog.length = 0;
    const dummyCopyBtn = makeEl("BUTTON");
    await ex.copyTextWithFeedback(dummyCopyBtn, "hello");
    assert.equal(dummyCopyBtn.textContent, "Copied");
    assert.deepEqual(hapticLog, ["confirm"]);

    const origWriteText = win.navigator.clipboard.writeText;
    win.navigator.clipboard.writeText = async () => { throw new Error("denied"); };
    win.document.execCommand = () => false;
    await ex.copyTextWithFeedback(dummyCopyBtn, "hello");
    win.navigator.clipboard.writeText = origWriteText;
    delete win.document.execCommand;
    assert.deepEqual(hapticLog, ["confirm", "reject"]);

    await new Promise((r) => setTimeout(r, 60));
    hapticLog.length = 0;
    const switchEl = makeEl("INPUT");
    switchEl.classList.add("ui-switch");
    switchEl.checked = true;
    win.document.dispatchEvent({ type: "change", target: switchEl });
    await new Promise((r) => setTimeout(r, 60));
    switchEl.checked = false;
    win.document.dispatchEvent({ type: "change", target: switchEl });
    assert.deepEqual(hapticLog, ["toggle_on", "toggle_off"]);

    // Background WebView WS suspension / resumption & tailPatch stream_tick haptics
    assert.ok(wsInstances.length >= 1);
    assert.ok(wsInstances[0].url.includes("deltas=1"));
    const baselineLongTimers = longTimerCount;
    win.__agySetAppBackgrounded(true);
    assert.deepEqual(wsInstances[0].closedWith, { code: 1000, reason: "backgrounded" });
    assert.equal(longTimerCount, baselineLongTimers);
    win.__agySetAppBackgrounded(false);
    assert.equal(wsInstances.length, 2);
    assert.ok(wsInstances[1].url.includes("deltas=1"));

    await new Promise((r) => setTimeout(r, 130));
    hapticLog.length = 0;
    ex.state.activeChatId = "chat-m1";
    ex.state.activeSession = { sessionId: "chat-m1", messages: [], cwd: "/tmp", provider: "agy" };
    ex.state.loadedCache.set("chat-m1", ex.state.activeSession);
    wsInstances[1].emitMessage({
      type: "session_update",
      sessionId: "chat-m1",
      updateKind: "prose",
      busy: true,
      tailPatch: {
        op: "set_block",
        messageId: "m-h1",
        blockIndex: 0,
        blockCount: 1,
        block: { type: "prose", markdown: "Streamed" },
      },
    });
    assert.ok(hapticLog.includes("stream_tick"));

    // Static Android Kotlin/Gradle/asset haptic & version consistency checks
    const bridgeKt = fs.readFileSync(
      path.join(ROOT_DIR, "native/androidApp/src/main/kotlin/org/ko6lvm/agyremote/android/AgyAndroidBridge.kt"),
      "utf8",
    );
    const manifestXml = fs.readFileSync(
      path.join(ROOT_DIR, "native/androidApp/src/main/AndroidManifest.xml"),
      "utf8",
    );
    const gradleKts = fs.readFileSync(
      path.join(ROOT_DIR, "native/androidApp/build.gradle.kts"),
      "utf8",
    );
    const watcherKt = fs.readFileSync(
      path.join(ROOT_DIR, "native/androidApp/src/main/kotlin/org/ko6lvm/agyremote/android/BackgroundAcpWatcher.kt"),
      "utf8",
    );
    const connectHtml = fs.readFileSync(
      path.join(ROOT_DIR, "native/androidApp/src/main/assets/connect.html"),
      "utf8",
    );
    const offlineHtml = fs.readFileSync(
      path.join(ROOT_DIR, "native/androidApp/src/main/assets/offline.html"),
      "utf8",
    );
    const connectJs = fs.readFileSync(
      path.join(ROOT_DIR, "native/androidApp/src/main/assets/connect.js"),
      "utf8",
    );
    const offlineJs = fs.readFileSync(
      path.join(ROOT_DIR, "native/androidApp/src/main/assets/offline.js"),
      "utf8",
    );
    assert.match(bridgeKt, /class AgyWebAppBridge[\s\S]*?@JavascriptInterface\s+fun haptic\(kind: String\?\)[\s\S]*?isTrustedServerOrigin\(\)[\s\S]*?HapticKind\.fromKey[\s\S]*?runOnUiThread/);
    assert.match(bridgeKt, /class AgyLocalShellBridge[\s\S]*?@JavascriptInterface\s+fun haptic\(kind: String\?\)[\s\S]*?isTrustedLocalShell\(\)[\s\S]*?HapticKind\.fromKey[\s\S]*?runOnUiThread/);
    assert.match(bridgeKt, /SHELL_VERSION_NAME\s*=\s*"0\.6\.6"/);
    assert.match(bridgeKt, /SHELL_VERSION_CODE\s*=\s*23/);
    assert.match(mainActivityKt, /fun performHaptic\(kind: HapticKind\)/);
    assert.match(mainActivityKt, /window\.__agySetAppBackgrounded\(true\)/);
    assert.match(mainActivityKt, /window\.__agySetAppBackgrounded\(false\)/);
    assert.match(mainActivityKt, /Accept-Encoding/);
    assert.match(mainActivityKt, /HapticFeedbackConstants\.SEGMENT_FREQUENT_TICK/);
    assert.match(mainActivityKt, /HapticFeedbackConstants\.GESTURE_THRESHOLD_ACTIVATE/);
    assert.match(mainActivityKt, /HapticFeedbackConstants\.TOGGLE_ON/);
    assert.match(mainActivityKt, /HapticFeedbackConstants\.CONFIRM/);
    assert.match(mainActivityKt, /HapticFeedbackConstants\.REJECT/);
    assert.match(mainActivityKt, /Build\.VERSION_CODES\.UPSIDE_DOWN_CAKE/);
    assert.match(mainActivityKt, /Build\.VERSION_CODES\.R/);
    assert.match(mainActivityKt, /Build\.VERSION_CODES\.O_MR1/);
    assert.doesNotMatch(manifestXml, /android\.permission\.VIBRATE/);
    assert.match(gradleKts, /23/);
    assert.match(gradleKts, /"0\.6\.6"/);
    assert.match(watcherKt, /AgyRemote-Android\/0\.6\.6/);
    assert.match(watcherKt, /\/ws\/acp\?nodes=1&mode=notifications/);
    assert.match(connectHtml, /v0\.6\.6/);
    assert.match(offlineHtml, /v0\.6\.6/);
    assert.match(connectJs, /api\?\.haptic\?\./);
    assert.match(offlineJs, /api\?\.haptic\?\./);
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});
