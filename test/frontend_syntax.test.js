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
    localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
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
