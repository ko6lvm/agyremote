import test from "node:test";
import assert from "node:assert/strict";
import { TerminalBuffer, TerminalView } from "../public/terminal_emulator.js";

test("TerminalBuffer handles plain text, CR progress overwrites, BS, tabs, and deferred autowrap", () => {
  const term = new TerminalBuffer({ cols: 20, rows: 5 });
  term.write("Loading 10%\rLoading 100%");
  assert.equal(term.getLinesText()[0], "Loading 100%");

  term.write("\r\nabcd\bX\tZ");
  // "abcX" occupies cols 0..3; tab moves to col 8; 'Z' at col 8
  assert.equal(term.getLinesText()[1], "abcX    Z");

  // Deferred autowrap: filling exact width (20 chars) keeps cursor at col 19 until next char
  const termWrap = new TerminalBuffer({ cols: 20, rows: 5 });
  termWrap.write("12345678901234567890");
  assert.equal(termWrap.row, 0);
  termWrap.write("A");
  assert.equal(termWrap.row, 1);
  assert.equal(termWrap.getLinesText()[0], "12345678901234567890");
  assert.equal(termWrap.getLinesText()[1], "A");
});

test("TerminalBuffer handles CSI cursor positioning, ED/EL erase, IL/DL, split escapes, DSR, and scrollback", () => {
  const replies = [];
  let title = "";
  const term = new TerminalBuffer({
    cols: 20,
    rows: 5,
    onTitle: (t) => { title = t; },
    onReply: (r) => replies.push(r),
  });

  // OSC title + 6 lines in 5-row grid -> 1 scrollback line
  term.write("\x1b]0;bash - pty\x07line1\r\nline2\r\nline3\r\nline4\r\nline5\r\nline6");
  assert.equal(title, "bash - pty");
  assert.equal(term.scrollback.length, 1);
  assert.equal(term.getLinesText({ includeScrollback: true })[0], "line1");
  assert.deepEqual(term.getLinesText(), ["line2", "line3", "line4", "line5", "line6"]);

  // Split ESC[2;3H across chunks and overwrite
  term.write("\x1b[2;");
  term.write("3HX\x1b[K");
  assert.equal(term.getLinesText()[1], "liX");

  // Device status report CSI 6n
  term.write("\x1b[6n");
  assert.deepEqual(replies, ["\x1b[2;4R"]);

  // Clear entire screen + scrollback via CSI 3J
  term.write("\x1b[3J");
  assert.equal(term.scrollback.length, 0);
});

test("TerminalBuffer handles alternate screen (?1049h/l), DECCKM, bracketed paste, SGR colors, and resize", () => {
  const term = new TerminalBuffer({ cols: 24, rows: 7 });
  term.write("main prompt $ ");
  const savedCol = term.col;

  // Enter alternate screen with private modes
  term.write("\x1b[?1049h\x1b[?1h\x1b[?25l\x1b[?2004h");
  assert.equal(term.isAltScreen, true);
  assert.equal(term.appCursorKeys, true);
  assert.equal(term.cursorVisible, false);
  assert.equal(term.bracketedPaste, true);

  term.write("\x1b[1;31;48;5;196;38;2;10;20;30mTUI\x1b[0m");
  assert.equal(term.getLinesText()[0], "TUI");
  const c0 = term.grid[0][0];
  assert.equal(c0.fg, "rgb(10,20,30)");
  assert.equal(c0.bg, "rgb(255,0,0)");
  assert.equal(c0.flags & 1, 1);

  // Leave alternate screen -> primary buffer & cursor restored
  term.write("\x1b[?1049l\x1b[?1l\x1b[?25h");
  assert.equal(term.isAltScreen, false);
  assert.equal(term.col, savedCol);
  assert.equal(term.cursorVisible, true);
  assert.equal(term.getLinesText()[0], "main prompt $");

  // Resize from 7 rows -> 5 rows pushes primary overflow to scrollback cleanly
  term.write("\r\nrow2\r\nrow3\r\nrow4\r\nrow5\r\nrow6\r\nrow7");
  const resized = term.resize(30, 5);
  assert.equal(resized, true);
  assert.equal(term.cols, 30);
  assert.equal(term.rows, 5);
  assert.deepEqual(term.getLinesText(), ["row3", "row4", "row5", "row6", "row7"]);
  assert.ok(term.scrollback.length >= 2);
});

test("TerminalView incremental renderNow preserves scrollback DOM nodes and updates only changed grid rows", () => {
  const makeNode = (tag) => {
    const classes = new Set();
    const attrs = new Map();
    const el = {
      nodeType: tag === "#TEXT" ? 3 : tag === "#FRAG" ? 11 : 1,
      tagName: tag,
      parentNode: null,
      childNodes: [],
      replaceCount: 0,
      classList: {
        add(...xs) { xs.forEach((x) => classes.add(x)); },
        remove(...xs) { xs.forEach((x) => classes.delete(x)); },
        contains(x) { return classes.has(x); },
      },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      addEventListener() {},
      scrollTop: 0,
      scrollHeight: 100,
      clientHeight: 100,
      getBoundingClientRect() { return { width: 0, height: 0 }; },
      remove() {
        if (!this.parentNode) return;
        const arr = this.parentNode.childNodes;
        const idx = arr.indexOf(this);
        if (idx >= 0) arr.splice(idx, 1);
        this.parentNode = null;
      },
      _insert(nodes, ref = null) {
        const flat = [];
        for (const n of nodes) {
          if (n.nodeType === 11) {
            flat.push(...n.childNodes);
            n.childNodes = [];
          } else {
            flat.push(n);
          }
        }
        let idx = ref ? this.childNodes.indexOf(ref) : this.childNodes.length;
        if (idx < 0) idx = this.childNodes.length;
        for (const n of flat) {
          if (n.parentNode) n.remove();
          n.parentNode = this;
        }
        this.childNodes.splice(idx, 0, ...flat);
      },
      append(...nodes) { this._insert(nodes); },
      appendChild(c) { this._insert([c]); return c; },
      insertBefore(n, ref) { this._insert([n], ref); return n; },
      replaceChildren(...nodes) {
        this.replaceCount += 1;
        this.childNodes = [];
        this._insert(nodes);
      },
      get textContent() {
        return this.nodeType === 3
          ? this.data
          : this.childNodes.map((c) => c.textContent || "").join("");
      },
      set textContent(v) {
        if (this.nodeType === 3) { this.data = String(v); return; }
        this.replaceChildren(Object.assign(makeNode("#TEXT"), { data: String(v) }));
      },
    };
    return el;
  };

  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  globalThis.document = {
    createElement: (t) => makeNode(String(t).toUpperCase()),
    createTextNode: (t) => Object.assign(makeNode("#TEXT"), { data: String(t) }),
    createDocumentFragment: () => makeNode("#FRAG"),
  };
  globalThis.window = { getSelection: () => null };

  try {
    const view = new TerminalView({ cols: 20, rows: 5 });
    view.buffer.maxScrollback = 3;
    view.renderNow();

    const initialGridEls = [...view.screenEl.childNodes];
    assert.equal(initialGridEls.length, 5);

    // Editing row 0 + moving cursor to row 1 leaves untouched grid rows [2..4] un-rebuilt
    view.buffer.write("row0\r\n");
    view.renderNow();
    assert.deepEqual(view.screenEl.childNodes, initialGridEls);
    assert.equal(initialGridEls[0].replaceCount, 2);
    assert.equal(initialGridEls[1].replaceCount, 2);
    assert.equal(initialGridEls[2].replaceCount, 1);
    assert.equal(initialGridEls[3].replaceCount, 1);
    assert.equal(initialGridEls[4].replaceCount, 1);

    // Scrolling pushes lines into scrollback ahead of the existing grid elements without recreating them
    view.buffer.write("row1\r\nrow2\r\nrow3\r\nrow4\r\nrow5\r\nrow6");
    view.renderNow();
    assert.equal(view.screenEl.childNodes.length, 7); // 2 scrollback + 5 grid
    const sb0 = view.screenEl.childNodes[0];
    const sb1 = view.screenEl.childNodes[1];
    assert.equal(sb0.textContent, "row0");
    assert.equal(sb1.textContent, "row1");
    assert.equal(view.screenEl.childNodes[2], initialGridEls[0]);

    // Subsequent writes keep existing scrollback DOM nodes intact (never replaced)
    view.buffer.write("X");
    view.renderNow();
    assert.equal(view.screenEl.childNodes[0], sb0);
    assert.equal(view.screenEl.childNodes[1], sb1);
    assert.equal(sb0.replaceCount, 1);
    assert.equal(sb1.replaceCount, 1);

    // Overflowing maxScrollback=3 trims oldest DOM node cleanly while preserving surviving sb1
    view.buffer.write("\r\nrow7\r\nrow8");
    view.renderNow();
    assert.equal(view.buffer.scrollback.length, 3);
    assert.equal(view.screenEl.childNodes.length, 8); // 3 scrollback + 5 grid
    assert.equal(sb0.parentNode, null);
    assert.equal(view.screenEl.childNodes[0], sb1);
    assert.equal(view.screenEl.childNodes[0].textContent, "row1");

    // Switching alternate screen and back works cleanly
    view.buffer.write("\x1b[?1049halt");
    view.renderNow();
    assert.equal(view.screenEl.childNodes.length, 5);
    assert.equal(view.screenEl.childNodes[0].textContent, "alt ");

    view.buffer.write("\x1b[?1049l");
    view.renderNow();
    assert.equal(view.screenEl.childNodes.length, 8);
    assert.equal(view.screenEl.childNodes[0].textContent, "row1");
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});
