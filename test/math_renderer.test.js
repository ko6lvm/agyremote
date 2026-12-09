import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MATH_NS = "http://www.w3.org/1998/Math/MathML";

function createMockMathEnv() {
  function makeNode(tag, ns = null) {
    const attrs = new Map();
    const childNodes = [];
    let textVal = "";
    const el = {
      nodeType: 1,
      tagName: tag,
      namespaceURI: ns,
      className: "",
      style: {},
      childNodes,
      setAttribute(k, v) {
        attrs.set(k, String(v));
      },
      getAttribute(k) {
        return attrs.has(k) ? attrs.get(k) : null;
      },
      hasAttribute(k) {
        return attrs.has(k);
      },
      appendChild(child) {
        childNodes.push(child);
        return child;
      },
      get textContent() {
        if (childNodes.length === 0) return textVal;
        return childNodes.map((c) => c.textContent || "").join("");
      },
      set textContent(v) {
        textVal = String(v ?? "");
      },
      findAll(pred) {
        const out = [];
        const walk = (n) => {
          if (pred(n)) out.push(n);
          for (const ch of n.childNodes || []) walk(ch);
        };
        walk(el);
        return out;
      },
    };
    return el;
  }

  const doc = {
    createElement(tag) {
      return makeNode(String(tag).toLowerCase(), null);
    },
    createElementNS(ns, tag) {
      return makeNode(String(tag).toLowerCase(), ns);
    },
  };

  const sandbox = {
    document: doc,
    window: null,
    globalThis: null,
    console,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  const code = fs.readFileSync(path.join(ROOT_DIR, "public/math_renderer.js"), "utf8");
  vm.runInNewContext(code, sandbox, { filename: "public/math_renderer.js" });
  return { AgyMath: sandbox.AgyMath, doc };
}

const plain = (v) => (v && typeof v === "object" ? { ...v } : v);

test("tryReadInlineMath parses valid inline/display math and rejects currency & shell vars", () => {
  const { AgyMath } = createMockMathEnv();

  // Valid $...$
  const simple = AgyMath.tryReadInlineMath("Let $x + y = z$ hold.", 4);
  assert.deepEqual(plain(simple), { tex: "x + y = z", display: false, nextIdx: 15 });

  const bigO = AgyMath.tryReadInlineMath("Runtime is $O(n \\log n)$ steps", 11);
  assert.deepEqual(plain(bigO), { tex: "O(n \\log n)", display: false, nextIdx: 24 });

  // Escaped dollar inside math
  const escInside = AgyMath.tryReadInlineMath("$x \\text{ is } \\$5$ end", 0);
  assert.deepEqual(plain(escInside), { tex: "x \\text{ is } \\$5", display: false, nextIdx: 19 });

  // Double dollar inline/display
  const dbl = AgyMath.tryReadInlineMath("See $$a^2 + b^2$$ here", 4);
  assert.deepEqual(plain(dbl), { tex: "a^2 + b^2", display: true, nextIdx: 17 });

  // \(...\) and \[...\]
  const paren = AgyMath.tryReadInlineMath("Energy \\(E=mc^2\\).", 7);
  assert.deepEqual(plain(paren), { tex: "E=mc^2", display: false, nextIdx: 17 });

  const brk = AgyMath.tryReadInlineMath("Ratio \\[a/b\\] done", 6);
  assert.deepEqual(plain(brk), { tex: "a/b", display: true, nextIdx: 13 });

  // Rejects currency & shell variables
  for (const s of [
    "$5",
    "between $10 and $20",
    "costs $5.00 + $10.00",
    "$5/$10",
    "$5-$10",
    "($5) and ($10)",
    "$HOME and $PATH",
    "$1 and $2",
    "$FOO/$BAR",
    "5$ to 10$",
    "$ x + y $",
    "a dollar $5 here",
  ]) {
    for (let i = 0; i < s.length; i += 1) {
      if (s[i] === "$" || (s[i] === "\\" && (s[i + 1] === "(" || s[i + 1] === "["))) {
        assert.equal(AgyMath.tryReadInlineMath(s, i), null, `should reject math in ${JSON.stringify(s)} at ${i}`);
      }
    }
  }

  // Rejects escaped delimiters
  assert.equal(AgyMath.tryReadInlineMath("\\$x$", 1), null);
  assert.equal(AgyMath.tryReadInlineMath("\\\\(x\\)", 1), null);
});

test("matchDisplayMathBlock handles single/multi-line blocks, environments, and streaming unclosed blocks", () => {
  const { AgyMath } = createMockMathEnv();

  assert.deepEqual(plain(AgyMath.matchDisplayMathBlock(["$$x = y^2$$", "after"], 0)), {
    tex: "x = y^2",
    nextIdx: 1,
  });

  // Two blocks on one line fall back cleanly to inline pass
  assert.equal(AgyMath.matchDisplayMathBlock(["$$a$$ + $$b$$"], 0), null);

  assert.deepEqual(plain(AgyMath.matchDisplayMathBlock(["$$", "a = 1 \\\\", "b = 2", "$$", "next"], 0)), {
    tex: "a = 1 \\\\\nb = 2",
    nextIdx: 4,
  });

  assert.deepEqual(plain(AgyMath.matchDisplayMathBlock(["\\[", "\\int_0^1 x\\,dx", "\\]"], 0)), {
    tex: "\\int_0^1 x\\,dx",
    nextIdx: 3,
  });

  const envLines = ["\\begin{align*}", "a &= b + c \\\\", "d &= e", "\\end{align*}", "done"];
  assert.deepEqual(plain(AgyMath.matchDisplayMathBlock(envLines, 0)), {
    tex: "\\begin{align*}\na &= b + c \\\\\nd &= e\n\\end{align*}",
    nextIdx: 4,
  });

  // Mid-stream unclosed $$ or env must not swallow or prematurely split
  assert.equal(AgyMath.matchDisplayMathBlock(["$$", "x = 1", "```js"], 0), null);
  assert.equal(AgyMath.matchDisplayMathBlock(["$$", "x = 1", "~~~js"], 0), null);
  assert.equal(AgyMath.isDisplayMathStartLine(["text", "$$", "partial"], 1), false);
  assert.equal(AgyMath.matchDisplayMathBlock(["\\begin{align*}", "x &= 1"], 0), null);
});

test("renderLatexToMathML compiles fractions, roots, scripts, primes, limits, and delimiters into MathML Core", () => {
  const { AgyMath, doc } = createMockMathEnv();

  const root = AgyMath.renderLatexToMathML("\\frac{-b \\pm \\sqrt[3]{b^2 - 4ac}}{2a}", { display: true, doc });
  assert.equal(root.tagName, "math");
  assert.equal(root.namespaceURI, MATH_NS);
  assert.equal(root.getAttribute("display"), "block");
  const mfracs = root.findAll((n) => n.tagName === "mfrac");
  assert.equal(mfracs.length, 1);
  // Check <mroot> child order: base first, index second per MathML spec
  const mroots = root.findAll((n) => n.tagName === "mroot");
  assert.equal(mroots.length, 1);
  assert.equal(mroots[0].childNodes[1].textContent, "3");
  assert.ok(mroots[0].childNodes[0].textContent.includes("4ac"));
  assert.ok(root.textContent.includes("\u00B1"));
  assert.ok(root.textContent.includes("\u2212")); // Unicode minus

  // Infix \over and \choose
  const overNode = AgyMath.renderLatexToMathML("{a + 1 \\over b} + {n \\choose k}", { display: false, doc });
  assert.equal(overNode.getAttribute("display"), "inline");
  assert.equal(overNode.findAll((n) => n.tagName === "mfrac").length, 2);

  // Scripts in either order + primes
  const scripted = AgyMath.renderLatexToMathML("x^2_i + x_j^3 + f''(x)", { doc });
  assert.equal(scripted.findAll((n) => n.tagName === "msubsup").length, 2);
  const msups = scripted.findAll((n) => n.tagName === "msup");
  assert.equal(msups.length, 1);
  assert.equal(msups[0].childNodes[1].textContent, "\u2033");

  // Big operators with movablelimits vs side integrals vs \limits override
  const sum = AgyMath.renderLatexToMathML("\\sum_{i=1}^n i + \\int_0^\\infty e^{-x}\\,dx + \\int\\limits_0^1 t\\,dt", { doc });
  const munderovers = sum.findAll((n) => n.tagName === "munderover");
  assert.equal(munderovers.length, 2);
  assert.equal(munderovers[0].childNodes[0].getAttribute("movablelimits"), "true");
  assert.equal(munderovers[1].childNodes[0].getAttribute("movablelimits"), null);
  assert.equal(sum.findAll((n) => n.tagName === "msubsup").length, 1);

  // \left...\middle...\right with empty right delimiter
  const fenced = AgyMath.renderLatexToMathML("\\left( a \\middle| b \\right.", { doc });
  const mos = fenced.findAll((n) => n.tagName === "mo" && n.getAttribute("stretchy") === "true");
  assert.deepEqual(mos.map((m) => m.textContent), ["(", "|"]);
});

test("renderLatexToMathML handles Unicode math fonts, environments, text whitespace, accents, and safety limits", () => {
  const { AgyMath, doc } = createMockMathEnv();

  // Unicode math alphabets (MathML Core does not use legacy mathvariant for double-struck/script/fraktur/bold)
  const fonts = AgyMath.renderLatexToMathML(
    "\\mathbb{R} \\times \\mathcal{O}(n) \\times \\mathfrak{g} \\times \\mathbf{x}_0 + \\mathrm{d}x",
    { doc },
  );
  assert.ok(fonts.textContent.includes("\u211D")); // ℝ
  assert.ok(fonts.textContent.includes("\u{1D4AA}")); // 𝒪 (U+1D4AA)
  assert.ok(fonts.textContent.includes("\u{1D431}")); // bold x (U+1D431)
  const normalMis = fonts.findAll((n) => n.tagName === "mi" && n.getAttribute("mathvariant") === "normal");
  assert.ok(normalMis.some((n) => n.textContent === "d"));

  // Preserves spaces & unescapes \$ inside \text{...}
  const txtMath = AgyMath.renderLatexToMathML("\\text{if } x > 0 \\text{ cost \\$5}", { doc });
  const mtexts = txtMath.findAll((n) => n.tagName === "mtext");
  assert.deepEqual(mtexts.map((m) => m.textContent), ["if ", " cost $5"]);

  // Environments: cases, pmatrix, array with colspec consumed
  const mat = AgyMath.renderLatexToMathML(
    "\\begin{pmatrix} 1 & 2 \\\\[4pt] 3 & 4 \\end{pmatrix} + \\begin{array}{lcc} a & b & c \\end{array}",
    { display: true, doc },
  );
  const tbls = mat.findAll((n) => n.tagName === "mtable");
  assert.equal(tbls.length, 2);
  assert.equal(tbls[0].findAll((n) => n.tagName === "mtr").length, 2);
  assert.equal(mat.textContent.includes("4pt"), false);
  assert.equal(mat.textContent.includes("lcc"), false);
  const arrCells = tbls[1].findAll((n) => n.tagName === "mtd");
  assert.deepEqual(arrCells.map((c) => c.className), ["math-align-left", "math-align-center", "math-align-center"]);

  // Accents, underbrace, boxed, negated rel, safe color vs blocked injection
  const rich = AgyMath.renderLatexToMathML(
    "\\boxed{\\hat{x} + \\underbrace{a+b}_{n} \\not= \\textcolor{red}{0} + \\textcolor{url(evil)}{1}}",
    { doc },
  );
  assert.equal(rich.findAll((n) => n.className === "math-boxed").length, 1);
  assert.ok(rich.textContent.includes("\u2260")); // ≠
  const coloredZero = rich.findAll((n) => n.tagName === "mn" && n.textContent === "0")[0];
  assert.equal(coloredZero.getAttribute("mathcolor"), "var(--red)");
  const blockedColorOne = rich.findAll((n) => n.tagName === "mn" && n.textContent === "1")[0];
  assert.equal(blockedColorOne.getAttribute("mathcolor"), null);

  // Pathological deep nesting never throws uncaught errors; falls back cleanly to <code class="md-math-fallback">
  const deep = "{".repeat(80) + "x" + "}".repeat(80);
  const fb = AgyMath.renderLatexToMathML(deep, { doc });
  assert.equal(fb.tagName, "code");
  assert.equal(fb.className, "md-math-fallback");
  assert.equal(fb.textContent, deep);

  // Unclosed delimiters / partial LaTeX recovers gracefully
  const partial = AgyMath.renderLatexToMathML("\\frac{a}{", { doc });
  assert.equal(partial.tagName, "math");
});
