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

test("public/app.js boots cleanly against index.html DOM IDs and updates ACP status", async () => {
  const html = fs.readFileSync(path.join(ROOT_DIR, "public/index.html"), "utf8");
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
      scrollTo() {},
      scrollIntoView() {},
      getBoundingClientRect() { return { top: 0, left: 0, right: 0, bottom: 0, width: 100, height: 100 }; },
      matches() { return false; },
      getAnimations() { return []; },
      showPopover() {},
      hidePopover() {},
      showModal() {},
      close() {},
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
  for (const m of js.matchAll(/document\.getElementById\("([^"]+)"\)/g)) {
    if (!htmlIds.has(m[1])) missingIds.push(m[1]);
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
      createTextNode: (t) => ({ nodeType: 3, data: String(t), nodeValue: String(t) }),
      createDocumentFragment: () => makeEl("#FRAG"),
      addEventListener() {},
      removeEventListener() {},
    },
    location: {
      protocol: "http:",
      host: "127.0.0.1:5003",
      pathname: "/",
      replace() {},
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
    addEventListener() {},
    removeEventListener() {},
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
    vm.runInNewContext(js, win, { filename: "public/app.js" });
    await new Promise((r) => setTimeout(r, 40));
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
      scrollTo() {},
      scrollIntoView() {},
      getBoundingClientRect() { return { top: 0, left: 0, right: 0, bottom: 0, width: 100, height: 100 }; },
      matches() { return false; },
      getAnimations() { return []; },
      showPopover() {},
      hidePopover() {},
      showModal() {},
      close() {},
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
  const win = {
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
      constructor(url = "") {
        this.url = String(url);
        this.readyState = 1;
        this._h = {};
        if (!fakeWs || this.url.includes("/ws/acp")) fakeWs = this;
      }
      addEventListener(t, fn) { (this._h[t] ||= []).push(fn); }
      emitMessage(obj) { (this._h.message || []).forEach((fn) => fn({ data: JSON.stringify(obj) })); }
      send() {}
      close() {}
    },
    requestAnimationFrame: (fn) => { const id = setTimeout(fn, 0); timers.push(id); return id; },
    cancelAnimationFrame: (id) => clearTimeout(id),
    setTimeout: (fn, ms) => { if (ms > 100) return 0; const id = setTimeout(fn, ms); timers.push(id); return id; },
    clearTimeout: (id) => clearTimeout(id),
    setInterval: () => 1,
    clearInterval() {},
    addEventListener() {},
    removeEventListener() {},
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
      if (win.__fetchLog) win.__fetchLog.push({ url, method, body: reqBody });

      let payload;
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
      } else {
        payload = { hasDiskHistory: true, source: "disk", sessionId: "s-active", cwd: "/home/u/Projects/agyremote", messages: [] };
      }
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify(payload),
      };
    },
  };
  win.__fetchLog = [];
  win.window = win;
  win.globalThis = win;
  win.console = console;
  win.AbortController = AbortController;
  win.URL = URL;
  win.URLSearchParams = URLSearchParams;
  win.structuredClone = structuredClone;

  try {
    vm.runInNewContext(js + "\nglobalThis.__testExports = { state, mergeDiskPageIntoSession, mergeSessionMeta, buildMessageEl, renderMarkdownToFragment, renderChatList, renderWorkspaceFilterMenu, renderEnvironmentPane, renderChangesPane, renderFilesPane, renderSwarmPane, renderTerminalPane, deriveWorkingPhase, syncTailStreamingElements, scheduleTailPatch, syncComposerControls, syncSettingsModelAndEffortOptions, getCurrentTopLineInfo, tryApplyComposerInputRules, insertComposerLineBreak, openNewChatDraft, sendPromptText, startDraftChatInProject, renderMessages, selectSession };", win, { filename: "public/app.js" });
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
    assert.ok(chatMenuMatch[0].includes('id="chat-menu-archive-icon"'));
    assert.ok(chatMenuMatch[0].includes('id="chat-menu-restore-icon"'));
    assert.ok(chatMenuMatch[0].includes('id="chat-menu-archive-label"'));
    assert.equal(chatMenuMatch[0].match(/class="menu-item-icon"/g)?.length, 3);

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
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});
