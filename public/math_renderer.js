// Zero-dependency LaTeX math -> native MathML Core renderer for AgyRemote.
// Exposes delimiter scanners and MathML DOM compiler on globalThis.AgyMath.

((globalScope) => {
  "use strict";

  const MATHML_NS = "http://www.w3.org/1998/Math/MathML";
  const MAX_PARSE_DEPTH = 48;
  const MAX_OUTPUT_NODES = 6000;

  const DISPLAY_ENVS = new Set([
    "equation",
    "equation*",
    "align",
    "align*",
    "aligned",
    "gather",
    "gather*",
    "gathered",
    "multline",
    "multline*",
    "flalign",
    "flalign*",
    "eqnarray",
    "eqnarray*",
  ]);

  const MATRIX_FENCES = {
    matrix: ["", ""],
    smallmatrix: ["", ""],
    pmatrix: ["(", ")"],
    bmatrix: ["[", "]"],
    Bmatrix: ["{", "}"],
    vmatrix: ["|", "|"],
    Vmatrix: ["\u2016", "\u2016"],
  };

  const ALIGN_ENVS = new Set([
    "align",
    "align*",
    "aligned",
    "eqnarray",
    "eqnarray*",
    "flalign",
    "flalign*",
    "split",
  ]);

  const GATHER_ENVS = new Set([
    "gather",
    "gather*",
    "gathered",
    "multline",
    "multline*",
    "equation",
    "equation*",
  ]);

  const GREEK_LOWER = {
    alpha: "\u03B1",
    beta: "\u03B2",
    gamma: "\u03B3",
    delta: "\u03B4",
    epsilon: "\u03F5",
    varepsilon: "\u03B5",
    zeta: "\u03B6",
    eta: "\u03B7",
    theta: "\u03B8",
    vartheta: "\u03D1",
    iota: "\u03B9",
    kappa: "\u03BA",
    varkappa: "\u03F0",
    lambda: "\u03BB",
    mu: "\u03BC",
    nu: "\u03BD",
    xi: "\u03BE",
    omicron: "\u03BF",
    pi: "\u03C0",
    varpi: "\u03D6",
    rho: "\u03C1",
    varrho: "\u03F1",
    sigma: "\u03C3",
    varsigma: "\u03C2",
    tau: "\u03C4",
    upsilon: "\u03C5",
    phi: "\u03D5",
    varphi: "\u03C6",
    chi: "\u03C7",
    psi: "\u03C8",
    omega: "\u03C9",
    ell: "\u2113",
    imath: "\u0131",
    jmath: "\u0237",
    wp: "\u2118",
    hbar: "\u210F",
    hslash: "\u210F",
    Re: "\u211C",
    Im: "\u2111",
    aleph: "\u2135",
    beth: "\u2136",
    gimel: "\u2137",
    daleth: "\u2138",
    infty: "\u221E",
    emptyset: "\u2205",
    varnothing: "\u2205",
    nabla: "\u2207",
    partial: "\u2202",
    bot: "\u22A5",
    top: "\u22A4",
    angle: "\u2220",
    triangle: "\u25B3",
    square: "\u25A1",
    Box: "\u25A1",
    Diamond: "\u25C7",
    dots: "\u2026",
    ldots: "\u2026",
    cdots: "\u22EF",
    vdots: "\u22EE",
    ddots: "\u22F1",
  };

  const GREEK_UPPER = {
    Alpha: "\u0391",
    Beta: "\u0392",
    Gamma: "\u0393",
    Delta: "\u0394",
    Epsilon: "\u0395",
    Zeta: "\u0396",
    Eta: "\u0397",
    Theta: "\u0398",
    Iota: "\u0399",
    Kappa: "\u039A",
    Lambda: "\u039B",
    Mu: "\u039C",
    Nu: "\u039D",
    Xi: "\u039E",
    Omicron: "\u039F",
    Pi: "\u03A0",
    Rho: "\u03A1",
    Sigma: "\u03A3",
    Tau: "\u03A4",
    Upsilon: "\u03A5",
    Phi: "\u03A6",
    Chi: "\u03A7",
    Psi: "\u03A8",
    Omega: "\u03A9",
  };

  const SYMBOLS = {
    pm: "\u00B1",
    mp: "\u2213",
    times: "\u00D7",
    div: "\u00F7",
    cdot: "\u22C5",
    cdotp: "\u22C5",
    ast: "\u2217",
    star: "\u22C6",
    circ: "\u2218",
    bullet: "\u2022",
    oplus: "\u2295",
    ominus: "\u2296",
    otimes: "\u2297",
    oslash: "\u2298",
    odot: "\u2299",
    dagger: "\u2020",
    ddagger: "\u2021",
    cup: "\u222A",
    cap: "\u2229",
    uplus: "\u228E",
    sqcap: "\u2293",
    sqcup: "\u2294",
    vee: "\u2228",
    lor: "\u2228",
    wedge: "\u2227",
    land: "\u2227",
    setminus: "\u2216",
    smallsetminus: "\u2216",
    wr: "\u2240",
    amalg: "\u2A3F",
    leq: "\u2264",
    le: "\u2264",
    geq: "\u2265",
    ge: "\u2265",
    neq: "\u2260",
    ne: "\u2260",
    equiv: "\u2261",
    approx: "\u2248",
    cong: "\u2245",
    simeq: "\u2243",
    sim: "\u223C",
    propto: "\u221D",
    ll: "\u226A",
    gg: "\u226B",
    prec: "\u227A",
    succ: "\u227B",
    preceq: "\u2AAF",
    succeq: "\u2AB0",
    subset: "\u2282",
    supset: "\u2283",
    subseteq: "\u2286",
    supseteq: "\u2287",
    subsetneq: "\u228A",
    supsetneq: "\u228B",
    nsubseteq: "\u2288",
    nsupseteq: "\u2289",
    sqsubset: "\u228F",
    sqsupset: "\u2290",
    sqsubseteq: "\u2291",
    sqsupseteq: "\u2292",
    in: "\u2208",
    notin: "\u2209",
    ni: "\u220B",
    owns: "\u220B",
    vdash: "\u22A2",
    dashv: "\u22A3",
    models: "\u22A8",
    vDash: "\u22A8",
    nvdash: "\u22AC",
    nvDash: "\u22AD",
    perp: "\u22A5",
    parallel: "\u2225",
    nparallel: "\u2226",
    mid: "\u2223",
    nmid: "\u2224",
    asymp: "\u224D",
    bowtie: "\u22C8",
    triangleq: "\u225C",
    doteq: "\u2250",
    coloneqq: "\u2254",
    eqqcolon: "\u2255",
    forall: "\u2200",
    exists: "\u2203",
    nexists: "\u2204",
    neg: "\u00AC",
    lnot: "\u00AC",
    therefore: "\u2234",
    because: "\u2235",
    to: "\u2192",
    rightarrow: "\u2192",
    leftarrow: "\u2190",
    gets: "\u2190",
    leftrightarrow: "\u2194",
    Rightarrow: "\u21D2",
    implies: "\u27F9",
    Leftarrow: "\u21D0",
    Leftrightarrow: "\u21D4",
    iff: "\u27FA",
    mapsto: "\u21A6",
    longmapsto: "\u27FC",
    longrightarrow: "\u27F6",
    longleftarrow: "\u27F5",
    longleftrightarrow: "\u27F7",
    Longrightarrow: "\u27F9",
    Longleftarrow: "\u27F8",
    Longleftrightarrow: "\u27FA",
    uparrow: "\u2191",
    downarrow: "\u2193",
    updownarrow: "\u2195",
    Uparrow: "\u21D1",
    Downarrow: "\u21D3",
    Updownarrow: "\u21D5",
    nearrow: "\u2197",
    searrow: "\u2198",
    swarrow: "\u2199",
    nwarrow: "\u2196",
    hookrightarrow: "\u21AA",
    hookleftarrow: "\u21A9",
    rightharpoonup: "\u21C0",
    rightharpoondown: "\u21C1",
    leftharpoonup: "\u21BC",
    leftharpoondown: "\u21BD",
    twoheadrightarrow: "\u21A0",
    twoheadleftarrow: "\u219E",
    rightleftarrows: "\u21C4",
    nrightarrow: "\u219B",
    nleftarrow: "\u219A",
    surd: "\u221A",
    prime: "\u2032",
    deg: "\u00B0",
    degree: "\u00B0",
    checkmark: "\u2713",
    star: "\u22C6",
    blacksquare: "\u220E",
    qed: "\u220E",
    langle: "\u27E8",
    rangle: "\u27E9",
    lfloor: "\u230A",
    rfloor: "\u230B",
    lceil: "\u2308",
    rceil: "\u2309",
    lbrace: "{",
    rbrace: "}",
    lbrack: "[",
    rbrack: "]",
    lvert: "|",
    rvert: "|",
    lVert: "\u2016",
    rVert: "\u2016",
    Vert: "\u2016",
    backslash: "\\",
    slash: "/",
    colon: ":",
    ldots: "\u2026",
    dots: "\u2026",
    cdots: "\u22EF",
    vdots: "\u22EE",
    ddots: "\u22F1",
    flat: "\u266D",
    natural: "\u266E",
    sharp: "\u266F",
    spadesuit: "\u2660",
    heartsuit: "\u2661",
    diamondsuit: "\u2662",
    clubsuit: "\u2663",
  };

  const NOT_COMBINATIONS = {
    "=": "\u2260",
    "<": "\u226E",
    ">": "\u226F",
    in: "\u2209",
    ni: "\u220C",
    subset: "\u2284",
    supset: "\u2285",
    subseteq: "\u2288",
    supseteq: "\u2289",
    sqsubseteq: "\u22E2",
    sqsupseteq: "\u22E3",
    equiv: "\u2262",
    sim: "\u2241",
    simeq: "\u2244",
    approx: "\u2249",
    cong: "\u2247",
    parallel: "\u2226",
    mid: "\u2224",
    exists: "\u2204",
    vdash: "\u22AC",
    vDash: "\u22AD",
    leq: "\u2270",
    le: "\u2270",
    geq: "\u2271",
    ge: "\u2271",
    rightarrow: "\u219B",
    to: "\u219B",
    leftarrow: "\u219A",
    leftrightarrow: "\u21AE",
    Rightarrow: "\u21CF",
    Leftarrow: "\u21CD",
    Leftrightarrow: "\u21CE",
  };

  const BIG_OPS_MOVABLE = {
    sum: "\u2211",
    prod: "\u220F",
    coprod: "\u2210",
    bigcup: "\u22C3",
    bigcap: "\u22C2",
    bigsqcup: "\u2A06",
    bigvee: "\u22C1",
    bigwedge: "\u22C0",
    bigoplus: "\u2A01",
    bigotimes: "\u2A02",
    bigodot: "\u2A00",
    biguplus: "\u2A04",
  };

  const BIG_OPS_SIDE = {
    int: "\u222B",
    iint: "\u222C",
    iiint: "\u222D",
    iiiint: "\u2A0C",
    oint: "\u222E",
    oiint: "\u222F",
    oiiint: "\u2230",
    idotsint: "\u222B\u22EF\u222B",
  };

  const FUNCTION_OPS_MOVABLE = new Set([
    "lim",
    "limsup",
    "liminf",
    "sup",
    "inf",
    "max",
    "min",
    "arg",
    "det",
    "Pr",
    "gcd",
  ]);

  const FUNCTION_OPS = new Set([
    ...FUNCTION_OPS_MOVABLE,
    "sin",
    "cos",
    "tan",
    "cot",
    "sec",
    "csc",
    "arcsin",
    "arccos",
    "arctan",
    "sinh",
    "cosh",
    "tanh",
    "coth",
    "exp",
    "log",
    "ln",
    "lg",
    "dim",
    "hom",
    "ker",
    "deg",
    "mod",
    "bmod",
    "sgn",
  ]);

  const ACCENTS = {
    hat: { ch: "\u02C6", stretchy: false, under: false },
    widehat: { ch: "\u005E", stretchy: true, under: false },
    bar: { ch: "\u00AF", stretchy: false, under: false },
    overline: { ch: "\u203E", stretchy: true, under: false },
    underline: { ch: "_", stretchy: true, under: true },
    vec: { ch: "\u2192", stretchy: false, under: false },
    overrightarrow: { ch: "\u2192", stretchy: true, under: false },
    overleftarrow: { ch: "\u2190", stretchy: true, under: false },
    tilde: { ch: "\u02DC", stretchy: false, under: false },
    widetilde: { ch: "\u02DC", stretchy: true, under: false },
    dot: { ch: "\u02D9", stretchy: false, under: false },
    ddot: { ch: "\u00A8", stretchy: false, under: false },
    dddot: { ch: "\u20DB", stretchy: false, under: false },
    acute: { ch: "\u00B4", stretchy: false, under: false },
    grave: { ch: "\u0060", stretchy: false, under: false },
    breve: { ch: "\u02D8", stretchy: false, under: false },
    check: { ch: "\u02C7", stretchy: false, under: false },
    mathring: { ch: "\u02DA", stretchy: false, under: false },
  };

  const SPACE_CMDS = {
    ",": "0.1667em",
    thinspace: "0.1667em",
    ":": "0.2222em",
    ">": "0.2222em",
    medspace: "0.2222em",
    ";": "0.2778em",
    thickspace: "0.2778em",
    "!": "-0.1667em",
    negthinspace: "-0.1667em",
    " ": "0.25em",
    enspace: "0.5em",
    quad: "1em",
    qquad: "2em",
  };

  const BIG_DELIM_COMMANDS = new Set([
    "big",
    "Big",
    "bigg",
    "Bigg",
    "bigl",
    "Bigl",
    "biggl",
    "Biggl",
    "bigr",
    "Bigr",
    "biggr",
    "Biggr",
    "bigm",
    "Bigm",
    "biggm",
    "Biggm",
  ]);

  const STYLE_CMDS = new Set(["displaystyle", "textstyle", "scriptstyle", "scriptscriptstyle"]);

  const FONT_CMDS = {
    mathbb: "bb",
    mathcal: "cal",
    mathscr: "cal",
    mathfrak: "frak",
    mathbf: "bold",
    boldsymbol: "bold",
    bm: "bold",
    mathsf: "sf",
    mathtt: "tt",
    mathrm: "normal",
    mathit: "italic",
    mathnormal: "italic",
  };

  const TEXT_CMDS = new Set([
    "text",
    "textrm",
    "textbf",
    "textit",
    "texttt",
    "textsf",
    "textsc",
    "mbox",
    "hbox",
  ]);

  const SAFE_COLOR_MAP = {
    red: "var(--red)",
    green: "var(--green)",
    blue: "var(--blue)",
    amber: "var(--amber)",
    orange: "var(--accent)",
    purple: "var(--purple)",
    gray: "var(--text-muted)",
    grey: "var(--text-muted)",
    muted: "var(--text-muted)",
    black: "var(--text-primary)",
    white: "var(--bg-canvas)",
    teal: "teal",
    cyan: "darkcyan",
    magenta: "darkmagenta",
    brown: "saddlebrown",
    olive: "olive",
    violet: "var(--purple)",
    pink: "deeppink",
  };

  const BB_EXCEPTIONS = {
    C: "\u2102",
    H: "\u210D",
    N: "\u2115",
    P: "\u2119",
    Q: "\u211A",
    R: "\u211D",
    Z: "\u2124",
  };

  const CAL_EXCEPTIONS = {
    B: "\u212C",
    E: "\u2130",
    F: "\u2131",
    H: "\u210B",
    I: "\u2110",
    L: "\u2112",
    M: "\u2133",
    R: "\u211B",
    e: "\u212F",
    g: "\u210A",
    o: "\u2134",
  };

  const FRAK_EXCEPTIONS = {
    C: "\u212D",
    H: "\u210C",
    I: "\u2111",
    R: "\u211C",
    Z: "\u2128",
  };

  function mapUnicodeMathChar(ch, font) {
    if (!font || font === "italic" || font === "normal") return ch;
    const cp = ch.codePointAt(0);
    const isUpper = cp >= 65 && cp <= 90;
    const isLower = cp >= 97 && cp <= 122;
    const isDigit = cp >= 48 && cp <= 57;

    if (font === "bb") {
      if (BB_EXCEPTIONS[ch]) return BB_EXCEPTIONS[ch];
      if (isUpper) return String.fromCodePoint(0x1d538 + (cp - 65));
      if (isLower) return String.fromCodePoint(0x1d552 + (cp - 97));
      if (isDigit) return String.fromCodePoint(0x1d7d8 + (cp - 48));
      return ch;
    }
    if (font === "cal") {
      if (CAL_EXCEPTIONS[ch]) return CAL_EXCEPTIONS[ch];
      if (isUpper) return String.fromCodePoint(0x1d49c + (cp - 65));
      if (isLower) return String.fromCodePoint(0x1d4b6 + (cp - 97));
      return ch;
    }
    if (font === "frak") {
      if (FRAK_EXCEPTIONS[ch]) return FRAK_EXCEPTIONS[ch];
      if (isUpper) return String.fromCodePoint(0x1d504 + (cp - 65));
      if (isLower) return String.fromCodePoint(0x1d51e + (cp - 97));
      return ch;
    }
    if (font === "bold") {
      if (isUpper) return String.fromCodePoint(0x1d400 + (cp - 65));
      if (isLower) return String.fromCodePoint(0x1d41a + (cp - 97));
      if (isDigit) return String.fromCodePoint(0x1d7ce + (cp - 48));
      if (cp >= 0x0391 && cp <= 0x03a9 && cp !== 0x03a2) {
        return String.fromCodePoint(0x1d6a8 + (cp - 0x0391));
      }
      if (cp >= 0x03b1 && cp <= 0x03c9) {
        return String.fromCodePoint(0x1d6c2 + (cp - 0x03b1));
      }
      return ch;
    }
    if (font === "sf") {
      if (isUpper) return String.fromCodePoint(0x1d5a0 + (cp - 65));
      if (isLower) return String.fromCodePoint(0x1d5ba + (cp - 97));
      if (isDigit) return String.fromCodePoint(0x1d7e2 + (cp - 48));
      return ch;
    }
    if (font === "tt") {
      if (isUpper) return String.fromCodePoint(0x1d670 + (cp - 65));
      if (isLower) return String.fromCodePoint(0x1d68a + (cp - 97));
      if (isDigit) return String.fromCodePoint(0x1d7f6 + (cp - 48));
      return ch;
    }
    return ch;
  }

  function mapUnicodeMathText(text, font) {
    let out = "";
    for (const ch of String(text || "")) {
      out += mapUnicodeMathChar(ch, font);
    }
    return out;
  }

  function isEscapedAt(src, idx) {
    let count = 0;
    for (let k = idx - 1; k >= 0 && src[k] === "\\"; k -= 1) {
      count += 1;
    }
    return count % 2 === 1;
  }

  function sanitizeColor(raw) {
    const clean = String(raw || "").trim().toLowerCase();
    if (!clean) return "";
    if (SAFE_COLOR_MAP[clean]) return SAFE_COLOR_MAP[clean];
    if (/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/.test(clean)) return clean;
    return "";
  }

  function clampDimension(raw) {
    const clean = String(raw || "").trim();
    const m = /^(-?\d+(?:\.\d+)?)(em|ex|px|pt|rem)$/.exec(clean);
    if (!m) return "";
    let val = Number.parseFloat(m[1]);
    if (!Number.isFinite(val)) return "";
    const unit = m[2];
    const maxVal = unit === "px" || unit === "pt" ? 120 : 8;
    val = Math.max(-2, Math.min(maxVal, val));
    return `${val}${unit}`;
  }

  // Inline math delimiter scanner: $...$, $$...$$, \(...\), \[...\]
  function tryReadInlineMath(src, startIdx) {
    const str = String(src || "");
    if (startIdx < 0 || startIdx >= str.length) return null;
    if (isEscapedAt(str, startIdx)) return null;

    const ch = str[startIdx];
    const next = str[startIdx + 1] || "";

    // \(...\)
    if (ch === "\\" && next === "(") {
      let pos = startIdx + 2;
      while (pos < str.length) {
        const hit = str.indexOf("\\)", pos);
        if (hit === -1) return null;
        if (!isEscapedAt(str, hit)) {
          const tex = str.slice(startIdx + 2, hit);
          if (!tex.trim()) return null;
          return { tex: tex.trim(), display: false, nextIdx: hit + 2 };
        }
        pos = hit + 2;
      }
      return null;
    }

    // \[...\]
    if (ch === "\\" && next === "[") {
      let pos = startIdx + 2;
      while (pos < str.length) {
        const hit = str.indexOf("\\]", pos);
        if (hit === -1) return null;
        if (!isEscapedAt(str, hit)) {
          const tex = str.slice(startIdx + 2, hit);
          if (!tex.trim()) return null;
          return { tex: tex.trim(), display: true, nextIdx: hit + 2 };
        }
        pos = hit + 2;
      }
      return null;
    }

    if (ch !== "$") return null;

    // $$...$$
    if (next === "$") {
      let pos = startIdx + 2;
      while (pos < str.length) {
        const hit = str.indexOf("$$", pos);
        if (hit === -1) return null;
        if (!isEscapedAt(str, hit)) {
          const tex = str.slice(startIdx + 2, hit).trim();
          if (!tex) return null;
          return { tex, display: true, nextIdx: hit + 2 };
        }
        pos = hit + 2;
      }
      return null;
    }

    // Single $...$ with strict currency & shell-variable guards
    const prevCh = startIdx > 0 ? str[startIdx - 1] : "";
    if (prevCh === "$" || /[A-Za-z0-9]/.test(prevCh)) return null;
    if (!next || /\s/.test(next) || next === "$") return null;

    let pos = startIdx + 1;
    while (pos < str.length) {
      const c = str[pos];
      if (c === "\n") return null;
      if (c === "\\") {
        pos += 2;
        continue;
      }
      if (c === "$") {
        if (str[pos + 1] === "$") return null;
        const beforeClose = str[pos - 1] || "";
        const afterClose = str[pos + 1] || "";
        if (!/\s/.test(beforeClose) && !/[A-Za-z0-9$]/.test(afterClose)) {
          const rawInner = str.slice(startIdx + 1, pos);
          if (!rawInner.trim()) return null;
          return { tex: rawInner.trim(), display: false, nextIdx: pos + 1 };
        }
        return null;
      }
      pos += 1;
    }
    return null;
  }

  function findUnescapedDelimiter(line, delim, fromIdx) {
    let pos = fromIdx;
    while (pos < line.length) {
      const hit = line.indexOf(delim, pos);
      if (hit === -1) return -1;
      if (!isEscapedAt(line, hit)) return hit;
      pos = hit + delim.length;
    }
    return -1;
  }

  // Block-level display math scanner: $$...$$, \[...\], standalone \begin{env}...\end{env}
  function matchDisplayMathBlock(lines, startIdx) {
    if (!Array.isArray(lines) || startIdx < 0 || startIdx >= lines.length) return null;
    const rawFirst = String(lines[startIdx] || "");
    const trimmed = rawFirst.trim();
    if (!trimmed) return null;

    // 1. $$ ... $$ (single or multi-line)
    if (trimmed.startsWith("$$")) {
      const closeSame = findUnescapedDelimiter(trimmed, "$$", 2);
      if (closeSame !== -1) {
        if (closeSame === trimmed.length - 2) {
          const inner = trimmed.slice(2, -2).trim();
          if (inner) return { tex: inner, nextIdx: startIdx + 1 };
        }
        return null;
      }
      const collected = [];
      const firstRest = trimmed.slice(2).trim();
      if (firstRest) collected.push(firstRest);
      for (let k = startIdx + 1; k < lines.length; k += 1) {
        const curTrim = String(lines[k] || "").trim();
        if (curTrim.startsWith("```") || curTrim.startsWith("~~~")) return null;
        const closeIdx = findUnescapedDelimiter(curTrim, "$$", 0);
        if (closeIdx !== -1 && closeIdx === curTrim.length - 2) {
          const beforeClose = curTrim.slice(0, closeIdx).trim();
          if (beforeClose) collected.push(beforeClose);
          const tex = collected.join("\n").trim();
          return tex ? { tex, nextIdx: k + 1 } : null;
        }
        collected.push(String(lines[k] || "").trimEnd());
      }
      return null;
    }

    // 2. \[ ... \] (single or multi-line)
    if (trimmed.startsWith("\\[")) {
      const closeSame = findUnescapedDelimiter(trimmed, "\\]", 2);
      if (closeSame !== -1) {
        if (closeSame === trimmed.length - 2) {
          const inner = trimmed.slice(2, -2).trim();
          if (inner) return { tex: inner, nextIdx: startIdx + 1 };
        }
        return null;
      }
      const collected = [];
      const firstRest = trimmed.slice(2).trim();
      if (firstRest) collected.push(firstRest);
      for (let k = startIdx + 1; k < lines.length; k += 1) {
        const curTrim = String(lines[k] || "").trim();
        if (curTrim.startsWith("```") || curTrim.startsWith("~~~")) return null;
        const closeIdx = findUnescapedDelimiter(curTrim, "\\]", 0);
        if (closeIdx !== -1 && closeIdx === curTrim.length - 2) {
          const beforeClose = curTrim.slice(0, closeIdx).trim();
          if (beforeClose) collected.push(beforeClose);
          const tex = collected.join("\n").trim();
          return tex ? { tex, nextIdx: k + 1 } : null;
        }
        collected.push(String(lines[k] || "").trimEnd());
      }
      return null;
    }

    // 3. Standalone top-level \begin{env} ... \end{env}
    const envM = /^\\begin\{([a-zA-Z*]+)\}(.*)$/.exec(trimmed);
    if (envM && DISPLAY_ENVS.has(envM[1])) {
      const envName = envM[1];
      const escapedName = envName.replace(/\*/g, "\\*");
      const openRe = new RegExp(`\\\\begin\\{${escapedName}\\}`, "g");
      const closeRe = new RegExp(`\\\\end\\{${escapedName}\\}(.*)$`);
      const singleEnd = closeRe.exec(trimmed);
      if (singleEnd && (!singleEnd[1] || !singleEnd[1].trim())) {
        return { tex: trimmed, nextIdx: startIdx + 1 };
      }
      let depth = 1;
      for (let k = startIdx + 1; k < lines.length; k += 1) {
        const curLine = String(lines[k] || "");
        const curTrim = curLine.trim();
        if (curTrim.startsWith("```") || curTrim.startsWith("~~~")) return null;
        const opens = curTrim.match(openRe);
        if (opens) depth += opens.length;
        const closes = curTrim.match(new RegExp(`\\\\end\\{${escapedName}\\}`, "g"));
        if (closes) {
          depth -= closes.length;
          if (depth <= 0) {
            const endM = closeRe.exec(curTrim);
            if (endM && endM[1] && endM[1].trim()) return null;
            const tex = lines.slice(startIdx, k + 1).join("\n").trim();
            return tex ? { tex, nextIdx: k + 1 } : null;
          }
        }
      }
      return null;
    }

    return null;
  }

  function isDisplayMathStartLine(lines, idx) {
    return Boolean(matchDisplayMathBlock(lines, idx));
  }

  function tokenizeLatex(src) {
    const s = String(src || "");
    const tokens = [];
    let i = 0;

    while (i < s.length) {
      const ch = s[i];
      if (/\s/.test(ch)) {
        i += 1;
        continue;
      }
      // TeX comment until newline
      if (ch === "%") {
        const nl = s.indexOf("\n", i + 1);
        i = nl === -1 ? s.length : nl + 1;
        continue;
      }
      if (ch === "\\") {
        if (i + 1 >= s.length) {
          i += 1;
          continue;
        }
        const nxt = s[i + 1];
        if (/[A-Za-z]/.test(nxt)) {
          let j = i + 2;
          while (j < s.length && /[A-Za-z]/.test(s[j])) j += 1;
          if (s[j] === "*") {
            const name = s.slice(i + 1, j);
            if (name === "operatorname" || name === "hspace") {
              j += 1;
            }
          }
          tokens.push({ type: "cmd", value: s.slice(i + 1, j), start: i, end: j });
          i = j;
          continue;
        }
        tokens.push({ type: "cmd", value: nxt, start: i, end: i + 2 });
        i += 2;
        continue;
      }
      if (ch === "{") {
        tokens.push({ type: "brace_open", value: "{", start: i, end: i + 1 });
        i += 1;
        continue;
      }
      if (ch === "}") {
        tokens.push({ type: "brace_close", value: "}", start: i, end: i + 1 });
        i += 1;
        continue;
      }
      if (ch === "^") {
        tokens.push({ type: "sup", value: "^", start: i, end: i + 1 });
        i += 1;
        continue;
      }
      if (ch === "_") {
        tokens.push({ type: "sub", value: "_", start: i, end: i + 1 });
        i += 1;
        continue;
      }
      if (ch === "&") {
        tokens.push({ type: "amp", value: "&", start: i, end: i + 1 });
        i += 1;
        continue;
      }
      if (ch === "~") {
        tokens.push({ type: "tilde", value: "~", start: i, end: i + 1 });
        i += 1;
        continue;
      }
      if (ch === "'") {
        let j = i + 1;
        while (j < s.length && s[j] === "'") j += 1;
        const count = j - i;
        const primeStr =
          count === 1
            ? "\u2032"
            : count === 2
              ? "\u2033"
              : count === 3
                ? "\u2034"
                : "\u2032".repeat(count);
        tokens.push({ type: "prime", value: primeStr, start: i, end: j });
        i = j;
        continue;
      }
      if (/[0-9]/.test(ch)) {
        let j = i + 1;
        while (j < s.length && /[0-9]/.test(s[j])) j += 1;
        if (s[j] === "." && /[0-9]/.test(s[j + 1] || "")) {
          j += 1;
          while (j < s.length && /[0-9]/.test(s[j])) j += 1;
        }
        tokens.push({ type: "num", value: s.slice(i, j), start: i, end: j });
        i = j;
        continue;
      }
      if (/[A-Za-z]/.test(ch)) {
        tokens.push({ type: "ident", value: ch, start: i, end: i + 1 });
        i += 1;
        continue;
      }
      if (ch === ":" && s[i + 1] === "=") {
        tokens.push({ type: "op", value: "\u2254", start: i, end: i + 2 });
        i += 2;
        continue;
      }
      tokens.push({ type: "op", value: ch, start: i, end: i + 1 });
      i += 1;
    }

    return tokens;
  }

  function unescapeTextArg(raw) {
    return String(raw || "")
      .replace(/\\([$%_{}&#])/g, "$1")
      .replace(/\\textbackslash(?:\s*\{\s*\})?/g, "\\")
      .replace(/\s+/g, " ");
  }

  function parseLatexToAst(src) {
    const source = String(src || "");
    const tokens = tokenizeLatex(source);
    let pos = 0;
    let nodeCount = 0;

    function tickNode() {
      nodeCount += 1;
      if (nodeCount > MAX_OUTPUT_NODES) {
        const err = new Error("Math expression exceeded node limit");
        err.isBudgetExceeded = true;
        throw err;
      }
    }

    function peek(offset = 0) {
      return tokens[pos + offset] || null;
    }

    function consume() {
      const tok = tokens[pos] || null;
      if (tok) pos += 1;
      return tok;
    }

    // Read balanced {...} directly from raw source to preserve whitespace inside \text{...} / \begin{array}{lcc}
    function readRawBraceArg() {
      const openTok = peek();
      if (!openTok || openTok.type !== "brace_open") {
        const atomTok = consume();
        return atomTok ? source.slice(atomTok.start, atomTok.end) : "";
      }
      let idx = openTok.start + 1;
      let depth = 1;
      while (idx < source.length && depth > 0) {
        if (source[idx] === "\\") {
          idx += 2;
          continue;
        }
        if (source[idx] === "{") depth += 1;
        else if (source[idx] === "}") {
          depth -= 1;
          if (depth === 0) break;
        }
        idx += 1;
      }
      const raw = source.slice(openTok.start + 1, idx);
      while (pos < tokens.length && tokens[pos].start <= idx) {
        pos += 1;
      }
      return raw;
    }

    function readOptionalBracketRaw() {
      const t = peek();
      if (!t || t.type !== "op" || t.value !== "[") return null;
      consume();
      let startIdx = peek()?.start ?? t.end;
      let depth = 1;
      while (pos < tokens.length && depth > 0) {
        const cur = consume();
        if (cur.type === "brace_open") {
          depth += 1;
        } else if (cur.type === "brace_close") {
          depth = Math.max(1, depth - 1);
        } else if (cur.type === "op" && cur.value === "[" && depth >= 1) {
          depth += 1;
        } else if (cur.type === "op" && cur.value === "]") {
          depth -= 1;
          if (depth === 0) {
            return source.slice(startIdx, cur.start);
          }
        }
      }
      return source.slice(startIdx);
    }

    function readOptionalBracketNodes(depth, env) {
      const t = peek();
      if (!t || t.type !== "op" || t.value !== "[") return null;
      consume();
      const items = [];
      let braceDepth = 0;
      while (pos < tokens.length) {
        const cur = peek();
        if (braceDepth === 0 && cur.type === "op" && cur.value === "]") {
          consume();
          return { type: "row", children: items };
        }
        if (cur.type === "brace_open") braceDepth += 1;
        else if (cur.type === "brace_close") braceDepth = Math.max(0, braceDepth - 1);
        const node = parseAtom(depth + 1, env);
        if (node) items.push(node);
      }
      return { type: "row", children: items };
    }

    function parseGroupOrAtom(depth, env) {
      const t = peek();
      if (!t) return { type: "row", children: [] };
      if (t.type === "brace_open") {
        consume();
        return parseSequence({ ...env }, depth + 1, { stopAtBraceClose: true });
      }
      const atom = parseAtom(depth + 1, env);
      return atom || { type: "row", children: [] };
    }

    function readDelimiterSymbol(tok) {
      if (!tok) return "";
      if (tok.type === "op") {
        if (tok.value === ".") return "";
        if (tok.value === "|") return "|";
        return tok.value;
      }
      if (tok.type === "brace_open") return "{";
      if (tok.type === "brace_close") return "}";
      if (tok.type === "cmd") {
        if (tok.value === "{" || tok.value === "lbrace") return "{";
        if (tok.value === "}" || tok.value === "rbrace") return "}";
        if (tok.value === "|" || tok.value === "Vert" || tok.value === "lVert" || tok.value === "rVert") {
          return "\u2016";
        }
        if (tok.value === "lvert" || tok.value === "rvert") return "|";
        if (SYMBOLS[tok.value]) return SYMBOLS[tok.value];
        if (tok.value.length === 1) return tok.value;
      }
      return tok.value || "";
    }

    function parseDelimiterGroup(leftDelim, depth, env) {
      const children = [];
      while (pos < tokens.length) {
        const cur = peek();
        if (!cur) break;
        if (cur.type === "brace_close") {
          // Recover cleanly if \right was omitted inside braces
          break;
        }
        if (cur.type === "cmd" && cur.value === "right") {
          consume();
          const rightTok = consume();
          const rightDelim = readDelimiterSymbol(rightTok);
          return {
            type: "fenced",
            left: leftDelim,
            right: rightDelim,
            children,
          };
        }
        if (cur.type === "cmd" && cur.value === "middle") {
          consume();
          const midTok = consume();
          const midDelim = readDelimiterSymbol(midTok);
          if (midDelim) {
            children.push({ type: "mo", text: midDelim, stretchy: true });
          }
          continue;
        }
        const item = parseScriptedItem(depth + 1, env);
        if (item) children.push(item);
      }
      return {
        type: "fenced",
        left: leftDelim,
        right: "",
        children,
      };
    }

    function parseMatrixLikeRows(envName, colAligns, depth, env) {
      const rows = [];
      let curRow = [];
      let curCell = [];
      let localEnv = { ...env };

      const pushCell = () => {
        curRow.push({ type: "row", children: curCell });
        curCell = [];
      };
      const pushRow = () => {
        pushCell();
        rows.push(curRow);
        curRow = [];
      };

      while (pos < tokens.length) {
        const cur = peek();
        if (!cur) break;
        if (cur.type === "cmd" && cur.value === "end") {
          consume();
          const endName = readRawBraceArg().trim();
          if (curCell.length > 0 || curRow.length > 0 || endName === envName) {
            if (curCell.length > 0 || curRow.length > 0) pushRow();
          }
          break;
        }
        if (cur.type === "cmd" && cur.value === "\\") {
          consume();
          // Optional [dimension] line spacing e.g. \\[6pt]
          const opt = peek();
          if (opt && opt.type === "op" && opt.value === "[") {
            const look = source.slice(opt.start, opt.start + 24);
            if (/^\[\s*-?\d+(?:\.\d+)?\s*(?:pt|em|ex|px|mm|cm|in|mu)\s*\]/.test(look)) {
              readOptionalBracketRaw();
            }
          }
          pushRow();
          localEnv = { ...env };
          continue;
        }
        if (cur.type === "amp") {
          consume();
          pushCell();
          localEnv = { ...env };
          continue;
        }
        if (cur.type === "cmd" && (cur.value === "hline" || cur.value === "cline")) {
          consume();
          if (cur.value === "cline") readRawBraceArg();
          continue;
        }
        if (cur.type === "cmd" && cur.value === "color") {
          consume();
          const c = sanitizeColor(readRawBraceArg());
          if (c) localEnv.color = c;
          continue;
        }
        const item = parseScriptedItem(depth + 1, localEnv);
        if (item) curCell.push(item);
      }

      if (!rows.length && !curCell.length && !curRow.length) {
        rows.push([{ type: "row", children: [] }]);
      }

      return {
        type: "table",
        envName,
        rows,
        colAligns,
      };
    }

    function parseColSpec(spec) {
      const aligns = [];
      let i = 0;
      const s = String(spec || "");
      while (i < s.length) {
        const c = s[i];
        if (c === "l" || c === "c" || c === "r") aligns.push(c);
        else if (c === "p" || c === "m" || c === "b") {
          if (s[i + 1] === "{") {
            const end = s.indexOf("}", i + 2);
            if (end !== -1) i = end;
          }
          aligns.push("l");
        }
        i += 1;
      }
      return aligns;
    }

    function parseEnvironment(depth, env) {
      const envName = readRawBraceArg().trim();
      let colAligns = null;
      if (envName === "array") {
        // Optional [t|b|c] placement
        const p = peek();
        if (p && p.type === "op" && p.value === "[") {
          readOptionalBracketRaw();
        }
        colAligns = parseColSpec(readRawBraceArg());
      } else if (ALIGN_ENVS.has(envName) || GATHER_ENVS.has(envName)) {
        const p = peek();
        if (p && p.type === "op" && p.value === "[") {
          const optTxt = source.slice(p.start, p.start + 5);
          if (/^\[[tbc]\]/.test(optTxt)) readOptionalBracketRaw();
        }
      }

      const tbl = parseMatrixLikeRows(envName, colAligns, depth + 1, env);
      if (Object.hasOwn(MATRIX_FENCES, envName)) {
        const [left, right] = MATRIX_FENCES[envName];
        return left || right
          ? { type: "fenced", left, right, children: [tbl] }
          : tbl;
      }
      if (envName === "cases" || envName === "dcases") {
        return { type: "fenced", left: "{", right: "", children: [tbl] };
      }
      if (envName === "rcases") {
        return { type: "fenced", left: "", right: "}", children: [tbl] };
      }
      return tbl;
    }

    function parseSubstack(depth, env) {
      const raw = parseGroupOrAtom(depth + 1, env);
      const rawChildren = raw.type === "row" ? raw.children : [raw];
      const rows = [];
      let cur = [];
      for (const ch of rawChildren) {
        if (ch.type === "linebreak") {
          rows.push([{ type: "row", children: cur }]);
          cur = [];
        } else {
          cur.push(ch);
        }
      }
      rows.push([{ type: "row", children: cur }]);
      return { type: "table", envName: "substack", rows, colAligns: null };
    }

    function parseAtom(depth, env) {
      if (depth > MAX_PARSE_DEPTH) {
        const err = new Error("Math expression nesting exceeded limit");
        err.isBudgetExceeded = true;
        throw err;
      }
      tickNode();
      const tok = peek();
      if (!tok) return null;

      if (tok.type === "brace_open") {
        consume();
        return parseSequence({ ...env }, depth + 1, { stopAtBraceClose: true });
      }
      if (tok.type === "brace_close") {
        return null;
      }
      if (tok.type === "num") {
        consume();
        const text = env.font ? mapUnicodeMathText(tok.value, env.font) : tok.value;
        return { type: "mn", text, color: env.color || "" };
      }
      if (tok.type === "ident") {
        consume();
        const text = env.font && env.font !== "normal"
          ? mapUnicodeMathChar(tok.value, env.font)
          : tok.value;
        return {
          type: "mi",
          text,
          mathvariant: env.font === "normal" ? "normal" : "",
          color: env.color || "",
        };
      }
      if (tok.type === "prime") {
        consume();
        return { type: "mo", text: tok.value, isPrime: true };
      }
      if (tok.type === "tilde") {
        consume();
        return { type: "mspace", width: "0.25em" };
      }
      if (tok.type === "op") {
        consume();
        const txt = tok.value === "-" ? "\u2212" : tok.value;
        return {
          type: "mo",
          text: txt,
          stretchy: false,
          color: env.color || "",
        };
      }

      if (tok.type === "cmd") {
        consume();
        const cmd = tok.value;

        if (cmd === "\\") {
          return { type: "linebreak" };
        }
        if (cmd === "begin") {
          return parseEnvironment(depth + 1, env);
        }
        if (cmd === "left") {
          const delimTok = consume();
          const leftDelim = readDelimiterSymbol(delimTok);
          return parseDelimiterGroup(leftDelim, depth + 1, env);
        }
        if (BIG_DELIM_COMMANDS.has(cmd)) {
          const delimTok = consume();
          const sym = readDelimiterSymbol(delimTok);
          return sym ? { type: "mo", text: sym, stretchy: false } : { type: "row", children: [] };
        }
        if (cmd === "frac" || cmd === "dfrac" || cmd === "tfrac" || cmd === "cfrac") {
          const num = parseGroupOrAtom(depth + 1, env);
          const den = parseGroupOrAtom(depth + 1, env);
          const fracNode = { type: "mfrac", num, den, linethickness: "" };
          if (cmd === "dfrac") return { type: "mstyle", displaystyle: "true", children: [fracNode] };
          if (cmd === "tfrac") return { type: "mstyle", displaystyle: "false", children: [fracNode] };
          return fracNode;
        }
        if (cmd === "binom" || cmd === "dbinom" || cmd === "tbinom") {
          const num = parseGroupOrAtom(depth + 1, env);
          const den = parseGroupOrAtom(depth + 1, env);
          const inner = {
            type: "fenced",
            left: "(",
            right: ")",
            children: [{ type: "mfrac", num, den, linethickness: "0" }],
          };
          if (cmd === "dbinom") return { type: "mstyle", displaystyle: "true", children: [inner] };
          if (cmd === "tbinom") return { type: "mstyle", displaystyle: "false", children: [inner] };
          return inner;
        }
        if (cmd === "sqrt") {
          const idx = readOptionalBracketNodes(depth + 1, env);
          const base = parseGroupOrAtom(depth + 1, env);
          return idx
            ? { type: "mroot", base, index: idx }
            : { type: "msqrt", base };
        }
        if (cmd === "stackrel" || cmd === "overset") {
          const over = parseGroupOrAtom(depth + 1, env);
          const base = parseGroupOrAtom(depth + 1, env);
          return { type: "mover", base, over, accent: false };
        }
        if (cmd === "underset") {
          const under = parseGroupOrAtom(depth + 1, env);
          const base = parseGroupOrAtom(depth + 1, env);
          return { type: "munder", base, under, accent: false };
        }
        if (cmd === "xrightarrow" || cmd === "xleftarrow") {
          const sub = readOptionalBracketNodes(depth + 1, env);
          const sup = parseGroupOrAtom(depth + 1, env);
          const arrow = {
            type: "mo",
            text: cmd === "xrightarrow" ? "\u2192" : "\u2190",
            stretchy: true,
          };
          if (sub) {
            return { type: "munderover", base: arrow, under: sub, over: sup, movable: false };
          }
          return { type: "mover", base: arrow, over: sup, accent: false };
        }
        if (cmd === "overbrace" || cmd === "underbrace") {
          const base = parseGroupOrAtom(depth + 1, env);
          const isOver = cmd === "overbrace";
          const brace = {
            type: "mo",
            text: isOver ? "\u23DE" : "\u23DF",
            stretchy: true,
          };
          return isOver
            ? { type: "mover", base, over: brace, accent: true, isBraceWrapper: true }
            : { type: "munder", base, under: brace, accent: true, isBraceWrapper: true };
        }
        if (Object.hasOwn(ACCENTS, cmd)) {
          const spec = ACCENTS[cmd];
          const base = parseGroupOrAtom(depth + 1, env);
          const op = { type: "mo", text: spec.ch, stretchy: spec.stretchy };
          return spec.under
            ? { type: "munder", base, under: op, accent: true }
            : { type: "mover", base, over: op, accent: true };
        }
        if (cmd === "substack") {
          return parseSubstack(depth + 1, env);
        }
        if (cmd === "boxed") {
          const inner = parseGroupOrAtom(depth + 1, env);
          return { type: "row", className: "math-boxed", children: [inner] };
        }
        if (cmd === "cancel" || cmd === "bcancel" || cmd === "xcancel") {
          const inner = parseGroupOrAtom(depth + 1, env);
          return { type: "row", className: "math-cancel", children: [inner] };
        }
        if (cmd === "phantom" || cmd === "hphantom" || cmd === "vphantom") {
          const inner = parseGroupOrAtom(depth + 1, env);
          return { type: "mphantom", children: [inner] };
        }
        if (TEXT_CMDS.has(cmd)) {
          const raw = unescapeTextArg(readRawBraceArg());
          return { type: "mtext", text: raw, color: env.color || "" };
        }
        if (cmd === "operatorname" || cmd === "operatorname*") {
          const movable = cmd === "operatorname*";
          const raw = unescapeTextArg(readRawBraceArg().trim());
          return {
            type: "mo",
            text: raw,
            isTextOp: true,
            movable,
            supportsLimits: true,
            form: "prefix",
          };
        }
        if (cmd === "pmod") {
          const inner = parseGroupOrAtom(depth + 1, env);
          return {
            type: "row",
            children: [
              { type: "mspace", width: "0.45em" },
              {
                type: "fenced",
                left: "(",
                right: ")",
                children: [
                  { type: "mo", text: "mod", isTextOp: true },
                  { type: "mspace", width: "0.28em" },
                  inner,
                ],
              },
            ],
          };
        }
        if (Object.hasOwn(FONT_CMDS, cmd)) {
          const nextEnv = { ...env, font: FONT_CMDS[cmd] };
          return parseGroupOrAtom(depth + 1, nextEnv);
        }
        if (cmd === "textcolor") {
          const c = sanitizeColor(readRawBraceArg());
          const nextEnv = c ? { ...env, color: c } : env;
          return parseGroupOrAtom(depth + 1, nextEnv);
        }
        if (cmd === "color") {
          // Handled in sequence / cell loop when acting as switch
          return { type: "row", children: [] };
        }
        if (cmd === "tag") {
          const raw = unescapeTextArg(readRawBraceArg().trim());
          return {
            type: "row",
            children: [
              { type: "mspace", width: "1.2em" },
              { type: "mtext", text: `(${raw})`, color: "var(--text-muted)" },
            ],
          };
        }
        if (cmd === "label" || cmd === "nonumber" || cmd === "notag") {
          if (cmd === "label") readRawBraceArg();
          return { type: "row", children: [] };
        }
        if (cmd === "hspace" || cmd === "hspace*") {
          const w = clampDimension(readRawBraceArg());
          return w ? { type: "mspace", width: w } : { type: "row", children: [] };
        }
        if (STYLE_CMDS.has(cmd)) {
          return { type: "row", children: [] };
        }
        if (Object.hasOwn(SPACE_CMDS, cmd)) {
          return { type: "mspace", width: SPACE_CMDS[cmd] };
        }
        if (cmd === "not") {
          const nxt = peek();
          if (nxt) {
            const comboKey = nxt.type === "cmd" || nxt.type === "op" ? nxt.value : "";
            if (Object.hasOwn(NOT_COMBINATIONS, comboKey)) {
              consume();
              return { type: "mo", text: NOT_COMBINATIONS[comboKey] };
            }
          }
          return { type: "mo", text: "\u0338" };
        }
        if (Object.hasOwn(BIG_OPS_MOVABLE, cmd)) {
          return {
            type: "mo",
            text: BIG_OPS_MOVABLE[cmd],
            movable: true,
            supportsLimits: true,
            largeop: true,
          };
        }
        if (Object.hasOwn(BIG_OPS_SIDE, cmd)) {
          return {
            type: "mo",
            text: BIG_OPS_SIDE[cmd],
            movable: false,
            supportsLimits: true,
            largeop: true,
          };
        }
        if (FUNCTION_OPS.has(cmd)) {
          return {
            type: "mo",
            text: cmd === "bmod" ? "mod" : cmd,
            isTextOp: true,
            movable: FUNCTION_OPS_MOVABLE.has(cmd),
            supportsLimits: FUNCTION_OPS_MOVABLE.has(cmd),
          };
        }
        if (Object.hasOwn(GREEK_LOWER, cmd)) {
          const text = env.font === "bold"
            ? mapUnicodeMathChar(GREEK_LOWER[cmd], "bold")
            : GREEK_LOWER[cmd];
          return { type: "mi", text, color: env.color || "" };
        }
        if (Object.hasOwn(GREEK_UPPER, cmd)) {
          const text = env.font === "bold"
            ? mapUnicodeMathChar(GREEK_UPPER[cmd], "bold")
            : GREEK_UPPER[cmd];
          return { type: "mi", text, mathvariant: "normal", color: env.color || "" };
        }
        if (Object.hasOwn(SYMBOLS, cmd)) {
          return { type: "mo", text: SYMBOLS[cmd], color: env.color || "" };
        }
        if (["$", "%", "_", "{", "}", "#", "&"].includes(cmd)) {
          return { type: "mo", text: cmd, color: env.color || "" };
        }
        // Unknown LaTeX command: degrade gracefully as upright identifier without leading slash
        return { type: "mi", text: cmd, mathvariant: "normal", color: env.color || "" };
      }

      return null;
    }

    function parseScriptedItem(depth, env) {
      let base = null;
      const first = peek();
      if (!first || first.type === "brace_close" || first.type === "amp") return null;

      if (first.type === "sub" || first.type === "sup") {
        base = { type: "row", children: [] };
      } else {
        base = parseAtom(depth + 1, env);
        if (!base) return null;
      }

      let limitMode = null; // "limits" | "nolimits"
      let sub = null;
      let sup = null;
      const primes = [];

      while (pos < tokens.length) {
        const cur = peek();
        if (!cur) break;
        if (cur.type === "cmd" && (cur.value === "limits" || cur.value === "nolimits")) {
          consume();
          limitMode = cur.value;
          continue;
        }
        if (cur.type === "prime") {
          consume();
          primes.push({ type: "mo", text: cur.value, isPrime: true });
          continue;
        }
        if (cur.type === "sub" && !sub) {
          consume();
          sub = parseGroupOrAtom(depth + 1, env);
          continue;
        }
        if (cur.type === "sup" && !sup) {
          consume();
          sup = parseGroupOrAtom(depth + 1, env);
          continue;
        }
        break;
      }

      if (primes.length) {
        const primeSup =
          primes.length === 1
            ? primes[0]
            : { type: "row", children: primes };
        if (!sup) {
          sup = primeSup;
        } else {
          const supChildren = sup.type === "row" ? [primeSup, ...sup.children] : [primeSup, sup];
          sup = { type: "row", children: supChildren };
        }
      }

      if (!sub && !sup) return base;

      // Combine \overbrace / \underbrace wrappers cleanly when superscripted / subscripted
      if (base.isBraceWrapper) {
        if (sup && !sub && base.type === "mover") {
          return {
            type: "mover",
            base: {
              type: "mover",
              base: base.base,
              over: base.over,
              accent: true,
            },
            over: sup,
            accent: false,
          };
        }
        if (sub && !sup && base.type === "munder") {
          return {
            type: "munder",
            base: {
              type: "munder",
              base: base.base,
              under: base.under,
              accent: true,
            },
            under: sub,
            accent: false,
          };
        }
      }

      let useUnderOver = false;
      let movable = false;
      if (limitMode === "limits") {
        useUnderOver = true;
        movable = false;
      } else if (limitMode === "nolimits") {
        useUnderOver = false;
      } else if (base.supportsLimits) {
        useUnderOver = Boolean(base.movable);
        movable = Boolean(base.movable);
      }

      if (useUnderOver) {
        if (base.type === "mo" && base.movable !== movable) {
          base = { ...base, movable };
        }
        if (sub && sup) return { type: "munderover", base, under: sub, over: sup, movable };
        if (sub) return { type: "munder", base, under: sub, accent: false };
        return { type: "mover", base, over: sup, accent: false };
      }

      if (base.type === "mo" && limitMode === "nolimits") {
        base = { ...base, movable: false };
      }
      if (sub && sup) return { type: "msubsup", base, sub, sup };
      if (sub) return { type: "msub", base, sub };
      return { type: "msup", base, sup };
    }

    function parseSequence(env, depth, { stopAtBraceClose = false } = {}) {
      let curEnv = { ...env };
      let children = [];
      let infixKind = null;
      let leftHalf = null;

      while (pos < tokens.length) {
        const cur = peek();
        if (!cur) break;
        if (cur.type === "brace_close") {
          if (stopAtBraceClose) consume();
          break;
        }
        if (cur.type === "cmd" && cur.value === "right") {
          break;
        }
        if (cur.type === "amp") {
          break;
        }
        if (cur.type === "cmd" && cur.value === "color") {
          consume();
          const c = sanitizeColor(readRawBraceArg());
          if (c) curEnv = { ...curEnv, color: c };
          continue;
        }
        if (cur.type === "cmd" && STYLE_CMDS.has(cur.value)) {
          consume();
          const styleNode = parseSequence(curEnv, depth + 1, { stopAtBraceClose });
          const innerList = styleNode.type === "row" ? styleNode.children : [styleNode];
          const wrap = {
            type: "mstyle",
            displaystyle: cur.value === "displaystyle" ? "true" : cur.value === "textstyle" ? "false" : "",
            children: innerList,
          };
          children.push(wrap);
          break;
        }
        if (cur.type === "cmd" && (cur.value === "over" || cur.value === "choose") && !infixKind) {
          consume();
          infixKind = cur.value;
          leftHalf = children;
          children = [];
          continue;
        }
        const item = parseScriptedItem(depth + 1, curEnv);
        if (item) children.push(item);
        else consume();
      }

      if (infixKind) {
        const num = leftHalf.length === 1 ? leftHalf[0] : { type: "row", children: leftHalf };
        const den = children.length === 1 ? children[0] : { type: "row", children };
        if (infixKind === "choose") {
          return {
            type: "fenced",
            left: "(",
            right: ")",
            children: [{ type: "mfrac", num, den, linethickness: "0" }],
          };
        }
        return { type: "mfrac", num, den, linethickness: "" };
      }

      if (children.length === 1) return children[0];
      return { type: "row", children };
    }

    return parseSequence({}, 0, { stopAtBraceClose: false });
  }

  function createMathEl(doc, tag) {
    return typeof doc.createElementNS === "function"
      ? doc.createElementNS(MATHML_NS, tag)
      : doc.createElement(tag);
  }

  function setMathClass(el, cls) {
    if (!el || !cls) return;
    el.setAttribute?.("class", cls);
    el.className = cls;
  }

  function astToMathNode(doc, ast) {
    if (!ast) return createMathEl(doc, "mrow");

    const applyColor = (el, node) => {
      if (node.color && el?.setAttribute) {
        el.setAttribute("mathcolor", node.color);
        if (el.style) el.style.color = node.color;
      }
      return el;
    };

    switch (ast.type) {
      case "mn": {
        const el = createMathEl(doc, "mn");
        el.textContent = ast.text || "";
        return applyColor(el, ast);
      }
      case "mi": {
        const el = createMathEl(doc, "mi");
        el.textContent = ast.text || "";
        if (ast.mathvariant === "normal") el.setAttribute("mathvariant", "normal");
        return applyColor(el, ast);
      }
      case "mo": {
        const el = createMathEl(doc, "mo");
        el.textContent = ast.text || "";
        if (ast.isTextOp) {
          el.setAttribute("lspace", "0em");
          el.setAttribute("rspace", "0.1667em");
        }
        if (ast.stretchy === true) el.setAttribute("stretchy", "true");
        else if (ast.stretchy === false) el.setAttribute("stretchy", "false");
        if (ast.movable) el.setAttribute("movablelimits", "true");
        if (ast.largeop) el.setAttribute("largeop", "true");
        return applyColor(el, ast);
      }
      case "mtext": {
        const el = createMathEl(doc, "mtext");
        el.textContent = ast.text || "";
        return applyColor(el, ast);
      }
      case "mspace": {
        const el = createMathEl(doc, "mspace");
        if (ast.width) el.setAttribute("width", ast.width);
        return el;
      }
      case "linebreak": {
        return createMathEl(doc, "mspace");
      }
      case "row": {
        const el = createMathEl(doc, "mrow");
        if (ast.className) setMathClass(el, ast.className);
        for (const ch of ast.children || []) {
          el.appendChild(astToMathNode(doc, ch));
        }
        return el;
      }
      case "fenced": {
        const el = createMathEl(doc, "mrow");
        if (ast.left) {
          const l = createMathEl(doc, "mo");
          l.textContent = ast.left;
          l.setAttribute("stretchy", "true");
          l.setAttribute("fence", "true");
          el.appendChild(l);
        }
        for (const ch of ast.children || []) {
          el.appendChild(astToMathNode(doc, ch));
        }
        if (ast.right) {
          const r = createMathEl(doc, "mo");
          r.textContent = ast.right;
          r.setAttribute("stretchy", "true");
          r.setAttribute("fence", "true");
          el.appendChild(r);
        }
        return el;
      }
      case "mstyle": {
        const el = createMathEl(doc, "mstyle");
        if (ast.displaystyle) el.setAttribute("displaystyle", ast.displaystyle);
        for (const ch of ast.children || []) {
          el.appendChild(astToMathNode(doc, ch));
        }
        return el;
      }
      case "mphantom": {
        const el = createMathEl(doc, "mphantom");
        for (const ch of ast.children || []) {
          el.appendChild(astToMathNode(doc, ch));
        }
        return el;
      }
      case "mfrac": {
        const el = createMathEl(doc, "mfrac");
        if (ast.linethickness) el.setAttribute("linethickness", ast.linethickness);
        el.appendChild(wrapInRow(doc, ast.num));
        el.appendChild(wrapInRow(doc, ast.den));
        return el;
      }
      case "msqrt": {
        const el = createMathEl(doc, "msqrt");
        el.appendChild(wrapInRow(doc, ast.base));
        return el;
      }
      case "mroot": {
        const el = createMathEl(doc, "mroot");
        el.appendChild(wrapInRow(doc, ast.base));
        el.appendChild(wrapInRow(doc, ast.index));
        return el;
      }
      case "msub": {
        const el = createMathEl(doc, "msub");
        el.appendChild(wrapInRow(doc, ast.base));
        el.appendChild(wrapInRow(doc, ast.sub));
        return el;
      }
      case "msup": {
        const el = createMathEl(doc, "msup");
        el.appendChild(wrapInRow(doc, ast.base));
        el.appendChild(wrapInRow(doc, ast.sup));
        return el;
      }
      case "msubsup": {
        const el = createMathEl(doc, "msubsup");
        el.appendChild(wrapInRow(doc, ast.base));
        el.appendChild(wrapInRow(doc, ast.sub));
        el.appendChild(wrapInRow(doc, ast.sup));
        return el;
      }
      case "munder": {
        const el = createMathEl(doc, "munder");
        if (ast.accent) el.setAttribute("accentunder", "true");
        el.appendChild(wrapInRow(doc, ast.base));
        el.appendChild(astToMathNode(doc, ast.under));
        return el;
      }
      case "mover": {
        const el = createMathEl(doc, "mover");
        if (ast.accent) el.setAttribute("accent", "true");
        el.appendChild(wrapInRow(doc, ast.base));
        el.appendChild(astToMathNode(doc, ast.over));
        return el;
      }
      case "munderover": {
        const el = createMathEl(doc, "munderover");
        el.appendChild(wrapInRow(doc, ast.base));
        el.appendChild(astToMathNode(doc, ast.under));
        el.appendChild(astToMathNode(doc, ast.over));
        return el;
      }
      case "table": {
        const tbl = createMathEl(doc, "mtable");
        if (ast.envName === "cases" || ast.envName === "dcases" || ast.envName === "rcases") {
          setMathClass(tbl, "math-cases");
        } else if (ALIGN_ENVS.has(ast.envName)) {
          setMathClass(tbl, "math-align");
        } else if (GATHER_ENVS.has(ast.envName)) {
          setMathClass(tbl, "math-gather");
        } else if (ast.envName === "smallmatrix" || ast.envName === "substack") {
          setMathClass(tbl, "math-small");
        }
        for (const r of ast.rows || []) {
          const mtr = createMathEl(doc, "mtr");
          r.forEach((cell, colIdx) => {
            const mtd = createMathEl(doc, "mtd");
            const align = ast.colAligns?.[colIdx];
            if (align === "l") setMathClass(mtd, "math-align-left");
            else if (align === "c") setMathClass(mtd, "math-align-center");
            else if (align === "r") setMathClass(mtd, "math-align-right");
            const cellNode = astToMathNode(doc, cell);
            if (cellNode) mtd.appendChild(cellNode);
            mtr.appendChild(mtd);
          });
          tbl.appendChild(mtr);
        }
        return tbl;
      }
      default:
        return createMathEl(doc, "mrow");
    }
  }

  function wrapInRow(doc, node) {
    if (!node) return createMathEl(doc, "mrow");
    return astToMathNode(doc, node);
  }

  function renderLatexToMathML(tex, { display = false, doc = globalScope.document } = {}) {
    const raw = String(tex || "");
    if (!doc) return null;
    try {
      const ast = parseLatexToAst(raw);
      const mathEl = createMathEl(doc, "math");
      mathEl.setAttribute("display", display ? "block" : "inline");
      if (ast.type === "row" && !ast.className) {
        for (const ch of ast.children || []) {
          mathEl.appendChild(astToMathNode(doc, ch));
        }
      } else {
        mathEl.appendChild(astToMathNode(doc, ast));
      }
      return mathEl;
    } catch {
      const fb = doc.createElement("code");
      fb.className = "md-math-fallback";
      fb.textContent = raw;
      return fb;
    }
  }

  globalScope.AgyMath = {
    MATHML_NS,
    tryReadInlineMath,
    matchDisplayMathBlock,
    isDisplayMathStartLine,
    parseLatexToAst,
    renderLatexToMathML,
  };
})(globalThis);
