// Zero-dependency VT100/xterm screen-buffer & DOM view for AgyRemote PTY terminals.
// Supports primary + alternate screen buffers, scrollback, CSI/ESC/OSC sequences,
// 16/256/truecolor SGR, DECCKM app cursor keys, DECTCEM cursor visibility, and bracketed paste.

const FLAG_BOLD = 1;
const FLAG_DIM = 2;
const FLAG_ITALIC = 4;
const FLAG_UNDERLINE = 8;
const FLAG_INVERSE = 16;
const FLAG_STRIKE = 32;

const DEFAULT_COLS = 80;
const DEFAULT_ROWS = 24;
const MIN_COLS = 20;
const MAX_COLS = 240;
const MIN_ROWS = 5;
const MAX_ROWS = 120;
const MAX_OSC_LEN = 4096;

const KEY_CSI_SEQUENCES = {
  Enter: "\r",
  Backspace: "\x7f",
  Tab: "\t",
  Escape: "\x1b",
  Insert: "\x1b[2~",
  Delete: "\x1b[3~",
  PageUp: "\x1b[5~",
  PageDown: "\x1b[6~",
  F1: "\x1bOP",
  F2: "\x1bOQ",
  F3: "\x1bOR",
  F4: "\x1bOS",
  F5: "\x1b[15~",
  F6: "\x1b[17~",
  F7: "\x1b[18~",
  F8: "\x1b[19~",
  F9: "\x1b[20~",
  F10: "\x1b[21~",
  F11: "\x1b[23~",
  F12: "\x1b[24~",
};

function clamp(n, lo, hi) {
  return Math.max(lo, Math.min(hi, n));
}

function makeCell(ch = " ", fg = null, bg = null, flags = 0) {
  return { ch, fg, bg, flags };
}

function makeBlankRow(cols, fg = null, bg = null) {
  const row = new Array(cols);
  for (let i = 0; i < cols; i++) {
    row[i] = makeCell(" ", fg, bg, 0);
  }
  return row;
}

function cloneRow(row) {
  return row.map((c) => makeCell(c.ch, c.fg, c.bg, c.flags));
}

function ansi256ToCss(n) {
  const idx = clamp(Math.round(Number(n) || 0), 0, 255);
  if (idx < 16) return idx;
  if (idx >= 232) {
    const v = 8 + (idx - 232) * 10;
    return `rgb(${v},${v},${v})`;
  }
  const c = idx - 16;
  const b = c % 6;
  const g = Math.floor(c / 6) % 6;
  const r = Math.floor(c / 36);
  const scale = (k) => (k === 0 ? 0 : 55 + k * 40);
  return `rgb(${scale(r)},${scale(g)},${scale(b)})`;
}

export class TerminalBuffer {
  constructor({ cols = DEFAULT_COLS, rows = DEFAULT_ROWS, maxScrollback = 2000, onTitle = null, onReply = null } = {}) {
    this.cols = clamp(Math.round(cols) || DEFAULT_COLS, MIN_COLS, MAX_COLS);
    this.rows = clamp(Math.round(rows) || DEFAULT_ROWS, MIN_ROWS, MAX_ROWS);
    this.maxScrollback = maxScrollback;
    this.onTitle = typeof onTitle === "function" ? onTitle : null;
    this.onReply = typeof onReply === "function" ? onReply : null;
    this.reset();
  }

  reset() {
    this.primaryGrid = Array.from({ length: this.rows }, () => makeBlankRow(this.cols));
    this.altGrid = null;
    this.isAltScreen = false;
    this.scrollback = [];
    this.row = 0;
    this.col = 0;
    this.pendingWrap = false;
    this.scrollTop = 0;
    this.scrollBottom = this.rows - 1;

    this.fg = null;
    this.bg = null;
    this.flags = 0;

    this.autoWrap = true;
    this.cursorVisible = true;
    this.appCursorKeys = false;
    this.bracketedPaste = false;
    this.title = "";

    this.savedPrimary = null;
    this.savedCursor = { row: 0, col: 0, fg: null, bg: null, flags: 0, autoWrap: true };
    this._state = "normal";
    this._escBuf = "";
    this._oscBuf = "";
  }

  get grid() {
    return this.isAltScreen && this.altGrid ? this.altGrid : this.primaryGrid;
  }

  _blankRow(fillBg = false) {
    return makeBlankRow(this.cols, null, fillBg ? this.bg : null);
  }

  _saveCursor() {
    this.savedCursor = {
      row: this.row,
      col: this.col,
      fg: this.fg,
      bg: this.bg,
      flags: this.flags,
      autoWrap: this.autoWrap,
    };
  }

  _restoreCursor() {
    const s = this.savedCursor;
    if (!s) return;
    this.row = clamp(s.row, 0, this.rows - 1);
    this.col = clamp(s.col, 0, this.cols - 1);
    this.fg = s.fg;
    this.bg = s.bg;
    this.flags = s.flags;
    this.autoWrap = s.autoWrap;
    this.pendingWrap = false;
  }

  _enterAltScreen({ saveCursor = true, clear = true } = {}) {
    if (this.isAltScreen) return;
    if (saveCursor) this._saveCursor();
    this.savedPrimary = {
      row: this.row,
      col: this.col,
      scrollTop: this.scrollTop,
      scrollBottom: this.scrollBottom,
    };
    this.altGrid = Array.from({ length: this.rows }, () => makeBlankRow(this.cols));
    this.isAltScreen = true;
    this.scrollTop = 0;
    this.scrollBottom = this.rows - 1;
    this.pendingWrap = false;
    if (clear) {
      this.row = 0;
      this.col = 0;
    }
  }

  _leaveAltScreen({ restoreCursor = true } = {}) {
    if (!this.isAltScreen) return;
    this.isAltScreen = false;
    this.altGrid = null;
    if (this.savedPrimary) {
      this.scrollTop = clamp(this.savedPrimary.scrollTop, 0, this.rows - 1);
      this.scrollBottom = clamp(this.savedPrimary.scrollBottom, this.scrollTop, this.rows - 1);
      if (restoreCursor) {
        this.row = clamp(this.savedPrimary.row, 0, this.rows - 1);
        this.col = clamp(this.savedPrimary.col, 0, this.cols - 1);
      }
      this.savedPrimary = null;
    }
    this.pendingWrap = false;
    if (restoreCursor) this._restoreCursor();
  }

  _scrollUp(count = 1, top = this.scrollTop, bottom = this.scrollBottom) {
    const grid = this.grid;
    const t = clamp(top, 0, this.rows - 1);
    const b = clamp(bottom, t, this.rows - 1);
    const steps = clamp(count, 1, b - t + 1);
    for (let i = 0; i < steps; i++) {
      const evicted = grid.splice(t, 1)[0];
      if (!this.isAltScreen && t === 0 && evicted) {
        this.scrollback.push(cloneRow(evicted));
        if (this.scrollback.length > this.maxScrollback) {
          this.scrollback.shift();
        }
      }
      grid.splice(b, 0, this._blankRow(true));
    }
  }

  _scrollDown(count = 1, top = this.scrollTop, bottom = this.scrollBottom) {
    const grid = this.grid;
    const t = clamp(top, 0, this.rows - 1);
    const b = clamp(bottom, t, this.rows - 1);
    const steps = clamp(count, 1, b - t + 1);
    for (let i = 0; i < steps; i++) {
      grid.splice(b, 1);
      grid.splice(t, 0, this._blankRow(true));
    }
  }

  _lineFeed() {
    this.pendingWrap = false;
    if (this.row === this.scrollBottom) {
      this._scrollUp(1, this.scrollTop, this.scrollBottom);
    } else if (this.row < this.rows - 1) {
      this.row += 1;
    }
  }

  _reverseIndex() {
    this.pendingWrap = false;
    if (this.row === this.scrollTop) {
      this._scrollDown(1, this.scrollTop, this.scrollBottom);
    } else if (this.row > 0) {
      this.row -= 1;
    }
  }

  _putChar(ch) {
    if (this.pendingWrap) {
      if (this.autoWrap) {
        this.col = 0;
        this._lineFeed();
      }
      this.pendingWrap = false;
    }
    const rowArr = this.grid[this.row];
    if (rowArr && this.col >= 0 && this.col < this.cols) {
      rowArr[this.col] = makeCell(ch, this.fg, this.bg, this.flags);
    }
    if (this.col >= this.cols - 1) {
      if (this.autoWrap) {
        this.pendingWrap = true;
      }
    } else {
      this.col += 1;
    }
  }

  _applySgr(rawParams) {
    if (!rawParams) {
      this.fg = null;
      this.bg = null;
      this.flags = 0;
      return;
    }
    // Flatten colon-separated subparameters cleanly (e.g., 38:2::R:G:B -> 38,2,R,G,B or 38;5;N)
    const tokens = rawParams.split(";");
    const nums = [];
    for (const tok of tokens) {
      if (tok.includes(":")) {
        const sub = tok.split(":");
        const head = Number(sub[0] || 0);
        if ((head === 38 || head === 48) && (sub[1] === "2" || sub[1] === "5")) {
          nums.push(head, Number(sub[1]));
          if (sub[1] === "5") {
            nums.push(Number(sub[2] || 0));
          } else {
            // Handle 38:2:colorspace:R:G:B (6 parts) or 38:2:R:G:B (5 parts)
            const off = sub.length >= 6 ? 3 : 2;
            nums.push(Number(sub[off] || 0), Number(sub[off + 1] || 0), Number(sub[off + 2] || 0));
          }
          continue;
        }
      }
      nums.push(tok === "" ? 0 : Number(tok));
    }

    let i = 0;
    while (i < nums.length) {
      const code = Number.isFinite(nums[i]) ? nums[i] : 0;
      if (code === 0) {
        this.fg = null;
        this.bg = null;
        this.flags = 0;
      } else if (code === 1) this.flags |= FLAG_BOLD;
      else if (code === 2) this.flags |= FLAG_DIM;
      else if (code === 3) this.flags |= FLAG_ITALIC;
      else if (code === 4) this.flags |= FLAG_UNDERLINE;
      else if (code === 7) this.flags |= FLAG_INVERSE;
      else if (code === 9) this.flags |= FLAG_STRIKE;
      else if (code === 21 || code === 22) this.flags &= ~(FLAG_BOLD | FLAG_DIM);
      else if (code === 23) this.flags &= ~FLAG_ITALIC;
      else if (code === 24) this.flags &= ~FLAG_UNDERLINE;
      else if (code === 27) this.flags &= ~FLAG_INVERSE;
      else if (code === 29) this.flags &= ~FLAG_STRIKE;
      else if (code >= 30 && code <= 37) this.fg = code - 30;
      else if (code === 39) this.fg = null;
      else if (code >= 40 && code <= 47) this.bg = code - 40;
      else if (code === 49) this.bg = null;
      else if (code >= 90 && code <= 97) this.fg = 8 + (code - 90);
      else if (code >= 100 && code <= 107) this.bg = 8 + (code - 100);
      else if (code === 38 || code === 48) {
        const isFg = code === 38;
        const mode = nums[i + 1];
        if (mode === 5 && i + 2 < nums.length) {
          const val = ansi256ToCss(nums[i + 2]);
          if (isFg) this.fg = val;
          else this.bg = val;
          i += 2;
        } else if (mode === 2 && i + 4 < nums.length) {
          const r = clamp(Math.round(nums[i + 2] || 0), 0, 255);
          const g = clamp(Math.round(nums[i + 3] || 0), 0, 255);
          const b = clamp(Math.round(nums[i + 4] || 0), 0, 255);
          const css = `rgb(${r},${g},${b})`;
          if (isFg) this.fg = css;
          else this.bg = css;
          i += 4;
        }
      }
      i += 1;
    }
  }

  _handleCsi(finalChar, rawBody) {
    let prefix = "";
    let body = rawBody;
    if (body.startsWith("?") || body.startsWith(">") || body.startsWith("!")) {
      prefix = body[0];
      body = body.slice(1);
    }
    const cleanParams = body.replace(/[^0-9;:]/g, "");
    const params = cleanParams
      ? cleanParams.split(";").map((s) => (s === "" ? 0 : parseInt(s, 10) || 0))
      : [];
    const p = (idx, def = 0) => (idx < params.length && params[idx] > 0 ? params[idx] : def);
    const pRaw = (idx, def = 0) => (idx < params.length ? params[idx] : def);

    if (prefix === "?") {
      if (finalChar === "h" || finalChar === "l") {
        const enable = finalChar === "h";
        for (const mode of params) {
          if (mode === 1) this.appCursorKeys = enable;
          else if (mode === 7) this.autoWrap = enable;
          else if (mode === 25) this.cursorVisible = enable;
          else if (mode === 47 || mode === 1047 || mode === 1049) {
            if (enable) {
              this._enterAltScreen({ saveCursor: mode === 1049, clear: true });
            } else {
              this._leaveAltScreen({ restoreCursor: mode === 1049 });
            }
          } else if (mode === 2004) {
            this.bracketedPaste = enable;
          }
        }
      }
      return;
    }

    if (prefix) return;

    switch (finalChar) {
      case "A": // CUU
        this.pendingWrap = false;
        this.row = Math.max(this.row >= this.scrollTop ? this.scrollTop : 0, this.row - p(0, 1));
        break;
      case "B": // CUD
        this.pendingWrap = false;
        this.row = Math.min(this.row <= this.scrollBottom ? this.scrollBottom : this.rows - 1, this.row + p(0, 1));
        break;
      case "C": // CUF
        this.pendingWrap = false;
        this.col = Math.min(this.cols - 1, this.col + p(0, 1));
        break;
      case "D": // CUB
        this.pendingWrap = false;
        this.col = Math.max(0, this.col - p(0, 1));
        break;
      case "E": // CNL
        this.pendingWrap = false;
        this.row = Math.min(this.rows - 1, this.row + p(0, 1));
        this.col = 0;
        break;
      case "F": // CPL
        this.pendingWrap = false;
        this.row = Math.max(0, this.row - p(0, 1));
        this.col = 0;
        break;
      case "G": // CHA
      case "`":
        this.pendingWrap = false;
        this.col = clamp(p(0, 1) - 1, 0, this.cols - 1);
        break;
      case "d": // VPA
        this.pendingWrap = false;
        this.row = clamp(p(0, 1) - 1, 0, this.rows - 1);
        break;
      case "H": // CUP
      case "f":
        this.pendingWrap = false;
        this.row = clamp(p(0, 1) - 1, 0, this.rows - 1);
        this.col = clamp(p(1, 1) - 1, 0, this.cols - 1);
        break;
      case "s":
        this._saveCursor();
        break;
      case "u":
        this._restoreCursor();
        break;
      case "J": { // ED
        this.pendingWrap = false;
        const mode = pRaw(0, 0);
        const grid = this.grid;
        if (mode === 0) {
          for (let c = this.col; c < this.cols; c++) grid[this.row][c] = makeCell(" ", null, this.bg, 0);
          for (let r = this.row + 1; r < this.rows; r++) grid[r] = this._blankRow(true);
        } else if (mode === 1) {
          for (let r = 0; r < this.row; r++) grid[r] = this._blankRow(true);
          for (let c = 0; c <= this.col; c++) grid[this.row][c] = makeCell(" ", null, this.bg, 0);
        } else if (mode === 2 || mode === 3) {
          for (let r = 0; r < this.rows; r++) grid[r] = this._blankRow(true);
          if (mode === 3 && !this.isAltScreen) this.scrollback = [];
        }
        break;
      }
      case "K": { // EL
        this.pendingWrap = false;
        const mode = pRaw(0, 0);
        const line = this.grid[this.row];
        if (!line) break;
        if (mode === 0) {
          for (let c = this.col; c < this.cols; c++) line[c] = makeCell(" ", null, this.bg, 0);
        } else if (mode === 1) {
          for (let c = 0; c <= this.col; c++) line[c] = makeCell(" ", null, this.bg, 0);
        } else if (mode === 2) {
          for (let c = 0; c < this.cols; c++) line[c] = makeCell(" ", null, this.bg, 0);
        }
        break;
      }
      case "X": { // ECH
        this.pendingWrap = false;
        const n = Math.min(this.cols - this.col, p(0, 1));
        const line = this.grid[this.row];
        for (let i = 0; i < n; i++) line[this.col + i] = makeCell(" ", null, this.bg, 0);
        break;
      }
      case "P": { // DCH
        this.pendingWrap = false;
        const n = Math.min(this.cols - this.col, p(0, 1));
        const line = this.grid[this.row];
        line.splice(this.col, n);
        while (line.length < this.cols) line.push(makeCell(" ", null, this.bg, 0));
        break;
      }
      case "@": { // ICH
        this.pendingWrap = false;
        const n = Math.min(this.cols - this.col, p(0, 1));
        const line = this.grid[this.row];
        const blanks = Array.from({ length: n }, () => makeCell(" ", null, this.bg, 0));
        line.splice(this.col, 0, ...blanks);
        line.length = this.cols;
        break;
      }
      case "L": { // IL
        this.pendingWrap = false;
        if (this.row >= this.scrollTop && this.row <= this.scrollBottom) {
          this._scrollDown(p(0, 1), this.row, this.scrollBottom);
        }
        break;
      }
      case "M": { // DL
        this.pendingWrap = false;
        if (this.row >= this.scrollTop && this.row <= this.scrollBottom) {
          this._scrollUp(p(0, 1), this.row, this.scrollBottom);
        }
        break;
      }
      case "S": // SU
        this._scrollUp(p(0, 1), this.scrollTop, this.scrollBottom);
        break;
      case "T": // SD
        this._scrollDown(p(0, 1), this.scrollTop, this.scrollBottom);
        break;
      case "r": { // DECSTBM
        const top = p(0, 1) - 1;
        const bot = p(1, this.rows) - 1;
        if (top >= 0 && bot < this.rows && top < bot) {
          this.scrollTop = top;
          this.scrollBottom = bot;
        } else {
          this.scrollTop = 0;
          this.scrollBottom = this.rows - 1;
        }
        this.row = 0;
        this.col = 0;
        this.pendingWrap = false;
        break;
      }
      case "m": // SGR
        this._applySgr(cleanParams);
        break;
      case "n": { // DSR
        const req = pRaw(0, 0);
        if (req === 6) this.onReply?.(`\x1b[${this.row + 1};${this.col + 1}R`);
        else if (req === 5) this.onReply?.("\x1b[0n");
        break;
      }
      case "c": { // DA
        if (pRaw(0, 0) === 0) this.onReply?.("\x1b[?1;2c");
        break;
      }
      default:
        break;
    }
  }

  _finishOsc() {
    const semi = this._oscBuf.indexOf(";");
    if (semi !== -1) {
      const cmd = this._oscBuf.slice(0, semi);
      const val = this._oscBuf.slice(semi + 1);
      if (cmd === "0" || cmd === "2") {
        this.title = val;
        this.onTitle?.(val);
      }
    }
    this._oscBuf = "";
    this._state = "normal";
  }

  write(chunk) {
    const str = String(chunk || "");
    if (!str) return;
    for (const ch of str) {
      const cp = ch.codePointAt(0);

      if (this._state === "osc") {
        if (cp === 0x07) {
          this._finishOsc();
        } else if (cp === 0x1b) {
          this._state = "osc_esc";
        } else {
          if (this._oscBuf.length < MAX_OSC_LEN) this._oscBuf += ch;
          else {
            this._oscBuf = "";
            this._state = "normal";
          }
        }
        continue;
      }

      if (this._state === "osc_esc") {
        if (ch === "\\") {
          this._finishOsc();
        } else {
          this._oscBuf = "";
          this._state = "normal";
        }
        continue;
      }

      if (this._state === "esc_charset") {
        this._state = "normal";
        continue;
      }

      if (this._state === "esc") {
        if (ch === "[") {
          this._escBuf = "";
          this._state = "csi";
        } else if (ch === "]") {
          this._oscBuf = "";
          this._state = "osc";
        } else if (ch === "(" || ch === ")" || ch === "*" || ch === "+") {
          this._state = "esc_charset";
        } else {
          if (ch === "7") this._saveCursor();
          else if (ch === "8") this._restoreCursor();
          else if (ch === "D") this._lineFeed();
          else if (ch === "E") {
            this.col = 0;
            this._lineFeed();
          } else if (ch === "M") this._reverseIndex();
          else if (ch === "c") this.reset();
          this._state = "normal";
        }
        continue;
      }

      if (this._state === "csi") {
        if (cp >= 0x40 && cp <= 0x7e) {
          const body = this._escBuf;
          this._escBuf = "";
          this._state = "normal";
          this._handleCsi(ch, body);
        } else if (cp >= 0x20 && cp <= 0x3f) {
          this._escBuf += ch;
        } else if (cp === 0x18 || cp === 0x1a) {
          this._escBuf = "";
          this._state = "normal";
        }
        continue;
      }

      // Normal ground state
      if (cp === 0x1b) {
        this._state = "esc";
      } else if (cp === 0x0d) {
        this.col = 0;
        this.pendingWrap = false;
      } else if (cp === 0x0a || cp === 0x0b || cp === 0x0c) {
        this._lineFeed();
      } else if (cp === 0x08) {
        this.pendingWrap = false;
        if (this.col > 0) this.col -= 1;
      } else if (cp === 0x09) {
        this.pendingWrap = false;
        const nextStop = Math.floor(this.col / 8 + 1) * 8;
        this.col = Math.min(this.cols - 1, nextStop);
      } else if (cp === 0x07) {
        // BEL ignored
      } else if (cp < 0x20 || cp === 0x7f) {
        // Ignore other C0 controls
      } else {
        this._putChar(ch);
      }
    }
  }

  _resizeGrid(grid, nextCols, nextRows, { pushOverflow = false } = {}) {
    if (!grid) return null;
    while (grid.length > nextRows) {
      if (pushOverflow && this.row < grid.length - 1) {
        grid.pop();
      } else {
        const evicted = grid.shift();
        if (pushOverflow && evicted) {
          this.scrollback.push(cloneRow(evicted));
          if (this.scrollback.length > this.maxScrollback) this.scrollback.shift();
        }
        if (pushOverflow && this.row > 0) this.row -= 1;
      }
    }
    while (grid.length < nextRows) {
      grid.push(makeBlankRow(nextCols));
    }
    for (let r = 0; r < grid.length; r++) {
      const line = grid[r];
      if (line.length > nextCols) {
        grid[r] = line.slice(0, nextCols);
      } else if (line.length < nextCols) {
        while (line.length < nextCols) line.push(makeCell(" "));
      }
    }
    return grid;
  }

  resize(nextCols, nextRows) {
    const c = clamp(Math.round(Number(nextCols) || this.cols), MIN_COLS, MAX_COLS);
    const r = clamp(Math.round(Number(nextRows) || this.rows), MIN_ROWS, MAX_ROWS);
    if (c === this.cols && r === this.rows) return false;
    this._resizeGrid(this.primaryGrid, c, r, { pushOverflow: !this.isAltScreen });
    if (this.altGrid) {
      this._resizeGrid(this.altGrid, c, r, { pushOverflow: false });
    }
    this.cols = c;
    this.rows = r;
    this.scrollTop = 0;
    this.scrollBottom = r - 1;
    this.row = clamp(this.row, 0, r - 1);
    this.col = clamp(this.col, 0, c - 1);
    this.pendingWrap = false;
    return true;
  }

  clearScrollbackAndScreen() {
    this.scrollback = [];
    const g = this.grid;
    for (let r = 0; r < g.length; r++) g[r] = this._blankRow(false);
    this.row = 0;
    this.col = 0;
    this.pendingWrap = false;
  }

  getLinesText({ includeScrollback = false } = {}) {
    const rows = includeScrollback && !this.isAltScreen ? [...this.scrollback, ...this.grid] : this.grid;
    return rows.map((rowArr) =>
      rowArr
        .map((c) => c.ch)
        .join("")
        .replace(/[ ]+$/, ""),
    );
  }
}

export class TerminalView {
  constructor({ cols = DEFAULT_COLS, rows = DEFAULT_ROWS, onInput = null, onResize = null, onTitle = null } = {}) {
    this.onInput = typeof onInput === "function" ? onInput : () => {};
    this.onResize = typeof onResize === "function" ? onResize : () => {};
    this.onTitle = typeof onTitle === "function" ? onTitle : () => {};

    this.buffer = new TerminalBuffer({
      cols,
      rows,
      onTitle: (t) => this.onTitle(t),
      onReply: (reply) => this.onInput(reply),
    });

    this.focused = false;
    this._composing = false;
    this._rafId = 0;
    this._resizeTimer = 0;
    this._ro = null;
    this._renderedAltScreen = false;
    this._renderedScrollback = [];
    this._renderedGrid = [];
    this._forceFullRender = true;

    this.root = document.createElement("div");
    this.root.className = "term-viewport";

    this.scrollEl = document.createElement("div");
    this.scrollEl.className = "term-scroll";

    this.screenEl = document.createElement("div");
    this.screenEl.className = "term-screen";
    this.screenEl.setAttribute("role", "region");
    this.screenEl.setAttribute("aria-label", "Terminal output");

    this.imeSink = document.createElement("textarea");
    this.imeSink.className = "term-ime-sink";
    this.imeSink.setAttribute("autocapitalize", "off");
    this.imeSink.setAttribute("autocomplete", "off");
    this.imeSink.setAttribute("autocorrect", "off");
    this.imeSink.setAttribute("spellcheck", "false");
    this.imeSink.setAttribute("aria-label", "Terminal keyboard input");

    this.probeEl = document.createElement("span");
    this.probeEl.className = "term-measure-probe";
    this.probeEl.setAttribute("aria-hidden", "true");
    this.probeEl.textContent = "MMMMMMMMMM";

    this.scrollEl.appendChild(this.screenEl);
    this.root.append(this.scrollEl, this.imeSink, this.probeEl);

    this._wireEvents();
  }

  _wireEvents() {
    this.root.addEventListener("click", () => {
      const sel = window.getSelection?.();
      if (sel && !sel.isCollapsed && String(sel).length > 0) return;
      this.focus();
    });

    this.imeSink.addEventListener("focus", () => {
      this.focused = true;
      this.root.classList.add("is-focused");
      this.scheduleRender();
    });

    this.imeSink.addEventListener("blur", () => {
      this.focused = false;
      this.root.classList.remove("is-focused");
      this.scheduleRender();
    });

    this.imeSink.addEventListener("compositionstart", () => {
      this._composing = true;
    });

    this.imeSink.addEventListener("compositionend", () => {
      this._composing = false;
      const val = this.imeSink.value;
      this.imeSink.value = "";
      if (val) {
        this._emitUserInput(val);
      }
    });

    this.imeSink.addEventListener("input", () => {
      if (this._composing) return;
      const val = this.imeSink.value;
      this.imeSink.value = "";
      if (val) {
        this._emitUserInput(val.replace(/\r?\n/g, "\r"));
      }
    });

    this.imeSink.addEventListener("paste", (e) => {
      e.preventDefault();
      const raw = e.clipboardData?.getData("text/plain") || "";
      if (!raw) return;
      const norm = raw.replace(/\r\n/g, "\r").replace(/\n/g, "\r");
      const payload = this.buffer.bracketedPaste ? `\x1b[200~${norm}\x1b[201~` : norm;
      this._emitUserInput(payload);
    });

    this.imeSink.addEventListener("keydown", (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      const key = e.key;
      const ctrl = e.ctrlKey && !e.metaKey && !e.altKey;

      // Allow browser copy/paste shortcuts cleanly
      if ((e.metaKey || (e.ctrlKey && e.shiftKey)) && (key.toLowerCase() === "c" || key.toLowerCase() === "v")) {
        return;
      }
      if (ctrl && key.toLowerCase() === "c") {
        const sel = window.getSelection?.();
        if (sel && !sel.isCollapsed && sel.anchorNode) {
          let inScreen = false;
          try {
            inScreen = Boolean(this.screenEl.contains(sel.anchorNode));
          } catch {
            inScreen = false;
          }
          if (inScreen) return;
        }
        e.preventDefault();
        this._emitUserInput("\x03");
        return;
      }
      if (ctrl && key.toLowerCase() === "v") {
        return;
      }

      if (key === "ArrowUp" || key === "ArrowDown" || key === "ArrowRight" || key === "ArrowLeft") {
        e.preventDefault();
        const codeMap = { ArrowUp: "A", ArrowDown: "B", ArrowRight: "C", ArrowLeft: "D" };
        const prefix = this.buffer.appCursorKeys ? "\x1bO" : "\x1b[";
        this._emitUserInput(`${prefix}${codeMap[key]}`);
        return;
      }

      if (key === "Home" || key === "End") {
        e.preventDefault();
        const code = key === "Home" ? "H" : "F";
        const prefix = this.buffer.appCursorKeys ? "\x1bO" : "\x1b[";
        this._emitUserInput(`${prefix}${code}`);
        return;
      }

      if (KEY_CSI_SEQUENCES[key]) {
        e.preventDefault();
        this._emitUserInput(KEY_CSI_SEQUENCES[key]);
        return;
      }

      if (ctrl && key.length === 1) {
        const upper = key.toUpperCase().charCodeAt(0);
        if (upper >= 65 && upper <= 90) {
          e.preventDefault();
          this._emitUserInput(String.fromCharCode(upper - 64));
          return;
        }
        if (key === "[" || key === "Escape") {
          e.preventDefault();
          this._emitUserInput("\x1b");
          return;
        }
        if (key === "\\") {
          e.preventDefault();
          this._emitUserInput("\x1c");
          return;
        }
        if (key === "]") {
          e.preventDefault();
          this._emitUserInput("\x1d");
          return;
        }
        if (key === " ") {
          e.preventDefault();
          this._emitUserInput("\x00");
          return;
        }
      }

      if (key.length === 1 && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        this.imeSink.value = "";
        this._emitUserInput((e.altKey ? "\x1b" : "") + key);
      }
    });
  }

  _emitUserInput(data) {
    if (!data) return;
    this.onInput(data);
    this.scrollToBottom();
  }

  mount(containerEl) {
    if (!containerEl) return;
    if (this.root.parentNode !== containerEl) {
      containerEl.replaceChildren(this.root);
    }
    this._ro?.disconnect();
    if (typeof ResizeObserver === "function") {
      this._ro = new ResizeObserver(() => {
        if (this._resizeTimer) clearTimeout(this._resizeTimer);
        this._resizeTimer = setTimeout(() => {
          this._resizeTimer = 0;
          this.fit();
        }, 60);
      });
      this._ro.observe(this.scrollEl);
    }
    this.fit();
    this.renderNow();
    this.scrollToBottom();
  }

  unmount() {
    if (this._resizeTimer) {
      clearTimeout(this._resizeTimer);
      this._resizeTimer = 0;
    }
    this._ro?.disconnect();
    this._ro = null;
    if (this._rafId) {
      cancelAnimationFrame(this._rafId);
      this._rafId = 0;
    }
  }

  focus() {
    this.imeSink.focus?.({ preventScroll: true });
  }

  getSize() {
    return { cols: this.buffer.cols, rows: this.buffer.rows };
  }

  fit() {
    if (!this.scrollEl.isConnected) return false;
    const rect = this.scrollEl.getBoundingClientRect();
    const probeRect = this.probeEl.getBoundingClientRect();
    if (!rect.width || !rect.height || !probeRect.width || !probeRect.height) return false;

    const cs = window.getComputedStyle?.(this.scrollEl);
    const padX = (parseFloat(cs?.paddingLeft || 0) || 0) + (parseFloat(cs?.paddingRight || 0) || 0);
    const padY = (parseFloat(cs?.paddingTop || 0) || 0) + (parseFloat(cs?.paddingBottom || 0) || 0);
    const cellW = probeRect.width / 10;
    const cellH = probeRect.height;
    if (!cellW || !cellH) return false;

    const nextCols = clamp(Math.floor((rect.width - padX - 2) / cellW), MIN_COLS, MAX_COLS);
    const nextRows = clamp(Math.floor((rect.height - padY - 2) / cellH), MIN_ROWS, MAX_ROWS);
    const changed = this.buffer.resize(nextCols, nextRows);
    if (changed) {
      this._forceFullRender = true;
      this.scheduleRender();
      this.onResize(this.buffer.cols, this.buffer.rows);
    }
    return changed;
  }

  write(chunk) {
    this.buffer.write(chunk);
    this.scheduleRender();
  }

  reset() {
    this.buffer.reset();
    this._forceFullRender = true;
    this.scheduleRender();
  }

  clear() {
    this.buffer.clearScrollbackAndScreen();
    this._forceFullRender = true;
    this.scheduleRender();
  }

  scrollToBottom() {
    this.scrollEl.scrollTop = this.scrollEl.scrollHeight;
  }

  scheduleRender() {
    if (this._rafId) return;
    if (typeof requestAnimationFrame !== "function") {
      this.renderNow();
      return;
    }
    this._rafId = requestAnimationFrame(() => {
      this._rafId = 0;
      this.renderNow();
    });
  }

  _buildRunSpan(text, cell, isCursor = false) {
    let fg = cell.fg;
    let bg = cell.bg;
    const flags = cell.flags || 0;
    if (flags & FLAG_INVERSE) {
      const tmp = fg;
      fg = bg;
      bg = tmp;
    }
    const classes = [];
    if (isCursor) classes.push("term-cursor");
    if (flags & FLAG_BOLD) classes.push("term-bold");
    if (flags & FLAG_DIM) classes.push("term-dim");
    if (flags & FLAG_ITALIC) classes.push("term-italic");
    if (flags & FLAG_UNDERLINE) classes.push("term-underline");
    if (flags & FLAG_STRIKE) classes.push("term-strike");
    if (flags & FLAG_INVERSE) {
      if (fg === null) classes.push("term-inv-fg");
      if (bg === null) classes.push("term-inv-bg");
    }
    if (typeof fg === "number") classes.push(`term-fg-${fg}`);
    if (typeof bg === "number") classes.push(`term-bg-${bg}`);

    if (!classes.length && typeof fg !== "string" && typeof bg !== "string") {
      return document.createTextNode(text);
    }
    const span = document.createElement("span");
    if (classes.length) span.className = classes.join(" ");
    if (typeof fg === "string") span.style.color = fg;
    if (typeof bg === "string") span.style.backgroundColor = bg;
    span.textContent = text;
    return span;
  }

  _getLastNonDefaultCol(line, isCursorRow = false, cursorCol = 0) {
    let lastCol = -1;
    for (let c = line.length - 1; c >= 0; c--) {
      const cell = line[c];
      if (cell.ch !== " " || cell.fg !== null || cell.bg !== null || cell.flags !== 0) {
        lastCol = c;
        break;
      }
    }
    if (isCursorRow && cursorCol > lastCol) {
      lastCol = cursorCol;
    }
    return lastCol;
  }

  _computeRowSig(line, isCursorRow = false, cursorCol = 0) {
    const lastCol = this._getLastNonDefaultCol(line, isCursorRow, cursorCol);
    if (lastCol < 0) return "";
    let sig = `${isCursorRow ? `C${cursorCol}` : "N"}:${lastCol}:`;
    let prevStyle = "";
    for (let c = 0; c <= lastCol && c < line.length; c++) {
      const cell = line[c];
      const styleKey = `${cell.fg ?? ""}|${cell.bg ?? ""}|${cell.flags || 0}`;
      if (styleKey !== prevStyle) {
        sig += `\u001e${styleKey}\u001f`;
        prevStyle = styleKey;
      }
      sig += cell.ch;
    }
    return sig;
  }

  _renderLineIntoDiv(div, line, isCursorRow = false, cursorCol = 0) {
    const lastCol = this._getLastNonDefaultCol(line, isCursorRow, cursorCol);
    if (lastCol < 0) {
      div.replaceChildren(document.createTextNode(" "));
      return;
    }

    const rowFrag = document.createDocumentFragment();
    let runText = "";
    let runCell = null;
    let runCursor = false;

    const flushRun = () => {
      if (!runText || !runCell) return;
      rowFrag.appendChild(this._buildRunSpan(runText, runCell, runCursor));
      runText = "";
      runCell = null;
      runCursor = false;
    };

    for (let c = 0; c <= lastCol && c < line.length; c++) {
      const cell = line[c];
      const cellIsCursor = isCursorRow && c === cursorCol;
      if (
        runCell &&
        !cellIsCursor &&
        !runCursor &&
        cell.fg === runCell.fg &&
        cell.bg === runCell.bg &&
        cell.flags === runCell.flags
      ) {
        runText += cell.ch;
      } else {
        flushRun();
        runCell = cell;
        runText = cell.ch;
        runCursor = cellIsCursor;
      }
    }
    flushRun();
    div.replaceChildren(rowFrag);
  }

  renderNow() {
    const dist = this.scrollEl.scrollHeight - this.scrollEl.scrollTop - this.scrollEl.clientHeight;
    const stickBottom = dist <= 24;

    const buf = this.buffer;
    const targetScrollback = buf.isAltScreen ? [] : buf.scrollback;
    const grid = buf.grid;
    const cursorRow = buf.cursorVisible ? buf.row : -1;
    const cursorCol = buf.col;

    let needFull =
      this._forceFullRender ||
      this._renderedAltScreen !== buf.isAltScreen ||
      this._renderedGrid.length !== grid.length ||
      (this._renderedGrid.length > 0 && this._renderedGrid[0].el.parentNode !== this.screenEl);

    if (!needFull && this._renderedScrollback.length > 0) {
      if (targetScrollback.length === 0) {
        for (const entry of this._renderedScrollback) entry.el.remove();
        this._renderedScrollback = [];
      } else {
        const firstRendered = this._renderedScrollback[0].rowRef;
        if (targetScrollback[0] !== firstRendered) {
          const matchIdx = this._renderedScrollback.findIndex((e) => e.rowRef === targetScrollback[0]);
          if (matchIdx > 0) {
            const dropped = this._renderedScrollback.splice(0, matchIdx);
            for (const entry of dropped) entry.el.remove();
          } else {
            needFull = true;
          }
        }
        if (!needFull) {
          if (this._renderedScrollback.length > targetScrollback.length) {
            needFull = true;
          } else {
            for (let i = 0; i < this._renderedScrollback.length; i++) {
              if (this._renderedScrollback[i].rowRef !== targetScrollback[i]) {
                needFull = true;
                break;
              }
            }
          }
        }
      }
    }

    if (needFull) {
      const frag = document.createDocumentFragment();
      this._renderedScrollback = [];
      this._renderedGrid = [];
      for (let i = 0; i < targetScrollback.length; i++) {
        const line = targetScrollback[i];
        const div = document.createElement("div");
        div.className = "term-row";
        this._renderLineIntoDiv(div, line, false, -1);
        this._renderedScrollback.push({ rowRef: line, el: div });
        frag.appendChild(div);
      }
      for (let r = 0; r < grid.length; r++) {
        const line = grid[r];
        const isCursorRow = r === cursorRow;
        const sig = this._computeRowSig(line, isCursorRow, cursorCol);
        const div = document.createElement("div");
        div.className = "term-row";
        this._renderLineIntoDiv(div, line, isCursorRow, cursorCol);
        this._renderedGrid.push({ sig, el: div });
        frag.appendChild(div);
      }
      this._renderedAltScreen = buf.isAltScreen;
      this._forceFullRender = false;
      this.screenEl.replaceChildren(frag);
    } else {
      if (this._renderedScrollback.length < targetScrollback.length) {
        const frag = document.createDocumentFragment();
        const firstGridEl = this._renderedGrid[0]?.el || null;
        for (let i = this._renderedScrollback.length; i < targetScrollback.length; i++) {
          const line = targetScrollback[i];
          const div = document.createElement("div");
          div.className = "term-row";
          this._renderLineIntoDiv(div, line, false, -1);
          this._renderedScrollback.push({ rowRef: line, el: div });
          frag.appendChild(div);
        }
        if (firstGridEl) {
          this.screenEl.insertBefore(frag, firstGridEl);
        } else {
          this.screenEl.appendChild(frag);
        }
      }

      for (let r = 0; r < grid.length; r++) {
        const line = grid[r];
        const isCursorRow = r === cursorRow;
        const sig = this._computeRowSig(line, isCursorRow, cursorCol);
        const entry = this._renderedGrid[r];
        if (entry.sig !== sig) {
          this._renderLineIntoDiv(entry.el, line, isCursorRow, cursorCol);
          entry.sig = sig;
        }
      }
    }

    if (stickBottom) {
      this.scrollEl.scrollTop = this.scrollEl.scrollHeight;
    }
  }
}

if (typeof globalThis !== "undefined") {
  globalThis.AgyTerminal = { TerminalBuffer, TerminalView };
}
