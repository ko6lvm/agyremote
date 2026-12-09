package org.ko6lvm.agyremote.shared.markdown

data class InlineMathMatch(
    val tex: String,
    val display: Boolean,
    val nextIdx: Int,
)

data class DisplayMathMatch(
    val tex: String,
    val nextIdx: Int,
)

sealed class MathNode {
    data class Row(val children: List<MathNode>) : MathNode()
    data class Identifier(val text: String, val italic: Boolean = true) : MathNode()
    data class Number(val text: String) : MathNode()
    data class Operator(
        val text: String,
        val movableLimits: Boolean = false,
        val isTextOp: Boolean = false,
        val isPrime: Boolean = false,
    ) : MathNode()
    data class Text(val text: String) : MathNode()
    data class Space(val widthEm: Float) : MathNode()
    data class Fraction(
        val num: MathNode,
        val den: MathNode,
        val showBar: Boolean = true,
    ) : MathNode()
    data class Sqrt(
        val radicand: MathNode,
        val index: MathNode? = null,
    ) : MathNode()
    data class Script(
        val base: MathNode,
        val sub: MathNode? = null,
        val sup: MathNode? = null,
        val movableLimits: Boolean = false,
    ) : MathNode()
    data class Accent(
        val base: MathNode,
        val kind: String,
    ) : MathNode()
    data class Delimited(
        val left: String,
        val right: String,
        val body: MathNode,
    ) : MathNode()
    data class Matrix(
        val rows: List<List<MathNode>>,
        val leftDelim: String,
        val rightDelim: String,
        val isCases: Boolean = false,
    ) : MathNode()
    data class Styled(
        val style: String,
        val body: MathNode,
    ) : MathNode()
    data class Fallback(val raw: String) : MathNode()
}

private class MathBudgetExceededException : RuntimeException()

object MathParser {
    private const val MAX_PARSE_DEPTH = 48
    private const val MAX_NODES = 4000

    private val DISPLAY_ENVS = setOf(
        "equation", "equation*",
        "align", "align*", "aligned",
        "gather", "gather*", "gathered",
        "multline", "multline*",
        "flalign", "flalign*",
        "eqnarray", "eqnarray*",
    )

    private val MATRIX_FENCES = mapOf(
        "matrix" to ("" to ""),
        "smallmatrix" to ("" to ""),
        "pmatrix" to ("(" to ")"),
        "bmatrix" to ("[" to "]"),
        "Bmatrix" to ("{" to "}"),
        "vmatrix" to ("|" to "|"),
        "Vmatrix" to ("\u2016" to "\u2016"),
    )

    private val GREEK_LOWER = mapOf(
        "alpha" to "\u03B1", "beta" to "\u03B2", "gamma" to "\u03B3", "delta" to "\u03B4",
        "epsilon" to "\u03F5", "varepsilon" to "\u03B5", "zeta" to "\u03B6", "eta" to "\u03B7",
        "theta" to "\u03B8", "vartheta" to "\u03D1", "iota" to "\u03B9", "kappa" to "\u03BA",
        "varkappa" to "\u03F0", "lambda" to "\u03BB", "mu" to "\u03BC", "nu" to "\u03BD",
        "xi" to "\u03BE", "omicron" to "\u03BF", "pi" to "\u03C0", "varpi" to "\u03D6",
        "rho" to "\u03C1", "varrho" to "\u03F1", "sigma" to "\u03C3", "varsigma" to "\u03C2",
        "tau" to "\u03C4", "upsilon" to "\u03C5", "phi" to "\u03D5", "varphi" to "\u03C6",
        "chi" to "\u03C7", "psi" to "\u03C8", "omega" to "\u03C9",
        "ell" to "\u2113", "imath" to "\u0131", "jmath" to "\u0237", "wp" to "\u2118",
        "hbar" to "\u210F", "hslash" to "\u210F", "Re" to "\u211C", "Im" to "\u2111",
        "aleph" to "\u2135", "beth" to "\u2136", "gimel" to "\u2137", "daleth" to "\u2138",
        "infty" to "\u221E", "emptyset" to "\u2205", "varnothing" to "\u2205",
        "nabla" to "\u2207", "partial" to "\u2202", "bot" to "\u22A5", "top" to "\u22A4",
        "angle" to "\u2220", "triangle" to "\u25B3", "square" to "\u25A1", "Box" to "\u25A1",
        "Diamond" to "\u25C7", "dots" to "\u2026", "ldots" to "\u2026",
        "cdots" to "\u22EF", "vdots" to "\u22EE", "ddots" to "\u22F1",
    )

    private val GREEK_UPPER = mapOf(
        "Alpha" to "\u0391", "Beta" to "\u0392", "Gamma" to "\u0393", "Delta" to "\u0394",
        "Epsilon" to "\u0395", "Zeta" to "\u0396", "Eta" to "\u0397", "Theta" to "\u0398",
        "Iota" to "\u0399", "Kappa" to "\u039A", "Lambda" to "\u039B", "Mu" to "\u039C",
        "Nu" to "\u039D", "Xi" to "\u039E", "Omicron" to "\u039F", "Pi" to "\u03A0",
        "Rho" to "\u03A1", "Sigma" to "\u03A3", "Tau" to "\u03A4", "Upsilon" to "\u03A5",
        "Phi" to "\u03A6", "Chi" to "\u03A7", "Psi" to "\u03A8", "Omega" to "\u03A9",
    )

    private val SYMBOLS = mapOf(
        "pm" to "\u00B1", "mp" to "\u2213", "times" to "\u00D7", "div" to "\u00F7",
        "cdot" to "\u22C5", "cdotp" to "\u22C5", "ast" to "\u2217", "star" to "\u22C6",
        "circ" to "\u2218", "bullet" to "\u2022", "oplus" to "\u2295", "ominus" to "\u2296",
        "otimes" to "\u2297", "oslash" to "\u2298", "odot" to "\u2299", "dagger" to "\u2020",
        "ddagger" to "\u2021", "cup" to "\u222A", "cap" to "\u2229", "uplus" to "\u228E",
        "sqcap" to "\u2293", "sqcup" to "\u2294", "vee" to "\u2228", "lor" to "\u2228",
        "wedge" to "\u2227", "land" to "\u2227", "setminus" to "\u2216", "smallsetminus" to "\u2216",
        "wr" to "\u2240", "amalg" to "\u2A3F", "leq" to "\u2264", "le" to "\u2264",
        "geq" to "\u2265", "ge" to "\u2265", "neq" to "\u2260", "ne" to "\u2260",
        "equiv" to "\u2261", "approx" to "\u2248", "cong" to "\u2245", "simeq" to "\u2243",
        "sim" to "\u223C", "propto" to "\u221D", "ll" to "\u226A", "gg" to "\u226B",
        "prec" to "\u227A", "succ" to "\u227B", "preceq" to "\u2AAF", "succeq" to "\u2AB0",
        "subset" to "\u2282", "supset" to "\u2283", "subseteq" to "\u2286", "supseteq" to "\u2287",
        "subsetneq" to "\u228A", "supsetneq" to "\u228B", "nsubseteq" to "\u2288", "nsupseteq" to "\u2289",
        "sqsubset" to "\u228F", "sqsupset" to "\u2290", "sqsubseteq" to "\u2291", "sqsupseteq" to "\u2292",
        "in" to "\u2208", "notin" to "\u2209", "ni" to "\u220B", "owns" to "\u220B",
        "vdash" to "\u22A2", "dashv" to "\u22A3", "models" to "\u22A8", "vDash" to "\u22A8",
        "nvdash" to "\u22AC", "nvDash" to "\u22AD", "perp" to "\u22A5", "parallel" to "\u2225",
        "nparallel" to "\u2226", "mid" to "\u2223", "nmid" to "\u2224", "asymp" to "\u224D",
        "bowtie" to "\u22C8", "triangleq" to "\u225C", "doteq" to "\u2250",
        "coloneqq" to "\u2254", "eqqcolon" to "\u2255",
        "forall" to "\u2200", "exists" to "\u2203", "nexists" to "\u2204",
        "neg" to "\u00AC", "lnot" to "\u00AC", "therefore" to "\u2234", "because" to "\u2235",
        "to" to "\u2192", "rightarrow" to "\u2192", "leftarrow" to "\u2190", "gets" to "\u2190",
        "leftrightarrow" to "\u2194", "Rightarrow" to "\u21D2", "implies" to "\u27F9",
        "Leftarrow" to "\u21D0", "Leftrightarrow" to "\u21D4", "iff" to "\u27FA",
        "mapsto" to "\u21A6", "longmapsto" to "\u27FC", "longrightarrow" to "\u27F6",
        "longleftarrow" to "\u27F5", "longleftrightarrow" to "\u27F7",
        "Longrightarrow" to "\u27F9", "Longleftarrow" to "\u27F8", "Longleftrightarrow" to "\u27FA",
        "uparrow" to "\u2191", "downarrow" to "\u2193", "updownarrow" to "\u2195",
        "Uparrow" to "\u21D1", "Downarrow" to "\u21D3", "Updownarrow" to "\u21D5",
        "nearrow" to "\u2197", "searrow" to "\u2198", "swarrow" to "\u2199", "nwarrow" to "\u2196",
        "hookrightarrow" to "\u21AA", "hookleftarrow" to "\u21A9",
        "rightharpoonup" to "\u21C0", "rightharpoondown" to "\u21C1",
        "leftharpoonup" to "\u21BC", "leftharpoondown" to "\u21BD",
        "twoheadrightarrow" to "\u21A0", "twoheadleftarrow" to "\u219E",
        "rightleftarrows" to "\u21C4", "nrightarrow" to "\u219B", "nleftarrow" to "\u219A",
        "surd" to "\u221A", "prime" to "\u2032", "deg" to "\u00B0", "degree" to "\u00B0",
        "checkmark" to "\u2713", "blacksquare" to "\u220E", "qed" to "\u220E",
        "langle" to "\u27E8", "rangle" to "\u27E9", "lfloor" to "\u230A", "rfloor" to "\u230B",
        "lceil" to "\u2308", "rceil" to "\u2309", "lbrace" to "{", "rbrace" to "}",
        "lbrack" to "[", "rbrack" to "]", "lvert" to "|", "rvert" to "|",
        "lVert" to "\u2016", "rVert" to "\u2016", "Vert" to "\u2016",
        "backslash" to "\\", "slash" to "/", "colon" to ":",
    )

    private val NOT_COMBINATIONS = mapOf(
        "=" to "\u2260", "<" to "\u226E", ">" to "\u226F",
        "in" to "\u2209", "ni" to "\u220C",
        "subset" to "\u2284", "supset" to "\u2285",
        "subseteq" to "\u2288", "supseteq" to "\u2289",
        "equiv" to "\u2262", "sim" to "\u2241", "approx" to "\u2249",
        "cong" to "\u2247", "parallel" to "\u2226", "mid" to "\u2224",
        "leq" to "\u2270", "le" to "\u2270", "geq" to "\u2271", "ge" to "\u2271",
        "rightarrow" to "\u219B", "to" to "\u219B", "leftarrow" to "\u219A",
    )

    private val BIG_OPS_MOVABLE = mapOf(
        "sum" to "\u2211", "prod" to "\u220F", "coprod" to "\u2210",
        "bigcup" to "\u22C3", "bigcap" to "\u22C2", "bigsqcup" to "\u2A06",
        "bigvee" to "\u22C1", "bigwedge" to "\u22C0",
        "bigoplus" to "\u2A01", "bigotimes" to "\u2A02", "bigodot" to "\u2A00",
    )

    private val BIG_OPS_SIDE = mapOf(
        "int" to "\u222B", "iint" to "\u222C", "iiint" to "\u222D",
        "iiiint" to "\u2A0C", "oint" to "\u222E", "oiint" to "\u222F", "oiiint" to "\u2230",
    )

    private val FUNCTION_OPS_MOVABLE = setOf(
        "lim", "limsup", "liminf", "sup", "inf", "max", "min", "arg", "det", "Pr", "gcd",
    )

    private val FUNCTION_OPS = FUNCTION_OPS_MOVABLE + setOf(
        "sin", "cos", "tan", "cot", "sec", "csc", "arcsin", "arccos", "arctan",
        "sinh", "cosh", "tanh", "coth", "exp", "log", "ln", "lg", "dim", "hom", "ker",
        "deg", "mod", "bmod", "sgn",
    )

    private val ACCENT_CMDS = setOf(
        "hat", "widehat", "bar", "overline", "underline", "vec",
        "overrightarrow", "overleftarrow", "tilde", "widetilde",
        "dot", "ddot", "dddot", "acute", "grave", "breve", "check", "mathring",
        "overbrace", "underbrace",
    )

    private val SPACE_CMDS = mapOf(
        "," to 0.1667f, "thinspace" to 0.1667f,
        ":" to 0.2222f, ">" to 0.2222f, "medspace" to 0.2222f,
        ";" to 0.2778f, "thickspace" to 0.2778f,
        "!" to -0.05f, "negthinspace" to -0.05f,
        " " to 0.25f, "enspace" to 0.5f, "quad" to 1.0f, "qquad" to 2.0f,
    )

    private val TEXT_CMDS = setOf(
        "text", "textrm", "textbf", "textit", "texttt", "textsf", "textsc", "mbox", "hbox",
    )

    private val FONT_CMDS = mapOf(
        "mathbb" to "bb", "mathcal" to "cal", "mathscr" to "cal", "mathfrak" to "frak",
        "mathbf" to "bf", "boldsymbol" to "bf", "bm" to "bf",
        "mathsf" to "sf", "mathtt" to "tt", "mathrm" to "rm", "mathit" to "it", "mathnormal" to "it",
    )

    private val BIG_DELIMS = setOf(
        "big", "Big", "bigg", "Bigg",
        "bigl", "Bigl", "biggl", "Biggl",
        "bigr", "Bigr", "biggr", "Biggr",
        "bigm", "Bigm", "biggm", "Biggm",
    )

    private val BB_EXCEPTIONS = mapOf(
        'C' to "\u2102", 'H' to "\u210D", 'N' to "\u2115", 'P' to "\u2119",
        'Q' to "\u211A", 'R' to "\u211D", 'Z' to "\u2124",
    )

    private val CAL_EXCEPTIONS = mapOf(
        'B' to "\u212C", 'E' to "\u2130", 'F' to "\u2131", 'H' to "\u210B",
        'I' to "\u2110", 'L' to "\u2112", 'M' to "\u2133", 'R' to "\u211B",
        'e' to "\u212F", 'g' to "\u210A", 'o' to "\u2134",
    )

    private val FRAK_EXCEPTIONS = mapOf(
        'C' to "\u212D", 'H' to "\u210C", 'I' to "\u2111", 'R' to "\u211C", 'Z' to "\u2128",
    )

    private fun appendCodePoint(sb: StringBuilder, cp: Int) {
        if (cp <= 0xFFFF) {
            sb.append(cp.toChar())
        } else {
            val u = cp - 0x10000
            sb.append(((u ushr 10) + 0xD800).toChar())
            sb.append(((u and 0x3FF) + 0xDC00).toChar())
        }
    }

    fun mapStyledChar(ch: Char, style: String): String {
        val cp = ch.code
        val isUpper = ch in 'A'..'Z'
        val isLower = ch in 'a'..'z'
        val isDigit = ch in '0'..'9'
        val sb = StringBuilder(2)
        when (style) {
            "bb" -> {
                BB_EXCEPTIONS[ch]?.let { return it }
                when {
                    isUpper -> appendCodePoint(sb, 0x1D538 + (cp - 65))
                    isLower -> appendCodePoint(sb, 0x1D552 + (cp - 97))
                    isDigit -> appendCodePoint(sb, 0x1D7D8 + (cp - 48))
                    else -> return ch.toString()
                }
            }
            "cal" -> {
                CAL_EXCEPTIONS[ch]?.let { return it }
                when {
                    isUpper -> appendCodePoint(sb, 0x1D49C + (cp - 65))
                    isLower -> appendCodePoint(sb, 0x1D4B6 + (cp - 97))
                    else -> return ch.toString()
                }
            }
            "frak" -> {
                FRAK_EXCEPTIONS[ch]?.let { return it }
                when {
                    isUpper -> appendCodePoint(sb, 0x1D504 + (cp - 65))
                    isLower -> appendCodePoint(sb, 0x1D51E + (cp - 97))
                    else -> return ch.toString()
                }
            }
            else -> return ch.toString()
        }
        return sb.toString()
    }

    fun isEscapedAt(src: String, idx: Int): Boolean {
        var count = 0
        var k = idx - 1
        while (k >= 0 && src[k] == '\\') {
            count += 1
            k -= 1
        }
        return count % 2 == 1
    }

    private fun isAsciiAlphaNum(ch: Char): Boolean = ch in 'A'..'Z' || ch in 'a'..'z' || ch in '0'..'9'

    fun tryReadInlineMath(src: String, startIdx: Int): InlineMathMatch? {
        if (startIdx < 0 || startIdx >= src.length) return null
        if (isEscapedAt(src, startIdx)) return null

        val ch = src[startIdx]
        val next = if (startIdx + 1 < src.length) src[startIdx + 1] else '\u0000'

        // \(...\)
        if (ch == '\\' && next == '(') {
            var pos = startIdx + 2
            while (pos < src.length) {
                val hit = src.indexOf("\\)", pos)
                if (hit == -1) return null
                if (!isEscapedAt(src, hit)) {
                    val tex = src.substring(startIdx + 2, hit).trim()
                    if (tex.isEmpty()) return null
                    return InlineMathMatch(tex = tex, display = false, nextIdx = hit + 2)
                }
                pos = hit + 2
            }
            return null
        }

        // \[...\]
        if (ch == '\\' && next == '[') {
            var pos = startIdx + 2
            while (pos < src.length) {
                val hit = src.indexOf("\\]", pos)
                if (hit == -1) return null
                if (!isEscapedAt(src, hit)) {
                    val tex = src.substring(startIdx + 2, hit).trim()
                    if (tex.isEmpty()) return null
                    return InlineMathMatch(tex = tex, display = true, nextIdx = hit + 2)
                }
                pos = hit + 2
            }
            return null
        }

        if (ch != '$') return null

        // $$...$$
        if (next == '$') {
            var pos = startIdx + 2
            while (pos < src.length) {
                val hit = src.indexOf("$$", pos)
                if (hit == -1) return null
                if (!isEscapedAt(src, hit)) {
                    val tex = src.substring(startIdx + 2, hit).trim()
                    if (tex.isEmpty()) return null
                    return InlineMathMatch(tex = tex, display = true, nextIdx = hit + 2)
                }
                pos = hit + 2
            }
            return null
        }

        // Single $...$ with strict currency & shell-variable guards matching public/math_renderer.js
        val prevCh = if (startIdx > 0) src[startIdx - 1] else '\u0000'
        if (prevCh == '$' || isAsciiAlphaNum(prevCh)) return null
        if (next == '\u0000' || next.isWhitespace() || next == '$') return null

        var pos = startIdx + 1
        while (pos < src.length) {
            val c = src[pos]
            if (c == '\n') return null
            if (c == '\\') {
                pos += 2
                continue
            }
            if (c == '$') {
                val nextAfter = if (pos + 1 < src.length) src[pos + 1] else '\u0000'
                if (nextAfter == '$') return null
                val beforeClose = src[pos - 1]
                if (!beforeClose.isWhitespace() && !isAsciiAlphaNum(nextAfter) && nextAfter != '$') {
                    val rawInner = src.substring(startIdx + 1, pos).trim()
                    if (rawInner.isEmpty()) return null
                    return InlineMathMatch(tex = rawInner, display = false, nextIdx = pos + 1)
                }
                return null
            }
            pos += 1
        }
        return null
    }

    private fun findUnescapedDelimiter(line: String, delim: String, fromIdx: Int): Int {
        var pos = fromIdx
        while (pos < line.length) {
            val hit = line.indexOf(delim, pos)
            if (hit == -1) return -1
            if (!isEscapedAt(line, hit)) return hit
            pos = hit + delim.length
        }
        return -1
    }

    private val beginEnvRe = Regex("^\\\\begin\\{([a-zA-Z*]+)\\}(.*)$")

    fun matchDisplayMathBlock(lines: List<String>, startIdx: Int): DisplayMathMatch? {
        if (startIdx < 0 || startIdx >= lines.size) return null
        val trimmed = lines[startIdx].trim()
        if (trimmed.isEmpty()) return null

        // 1. $$ ... $$
        if (trimmed.startsWith("$$")) {
            val closeSame = findUnescapedDelimiter(trimmed, "$$", 2)
            if (closeSame != -1) {
                if (closeSame == trimmed.length - 2) {
                    val inner = trimmed.substring(2, trimmed.length - 2).trim()
                    if (inner.isNotEmpty()) return DisplayMathMatch(inner, startIdx + 1)
                }
                return null
            }
            val collected = mutableListOf<String>()
            val firstRest = trimmed.substring(2).trim()
            if (firstRest.isNotEmpty()) collected.add(firstRest)
            for (k in (startIdx + 1) until lines.size) {
                val curTrim = lines[k].trim()
                if (curTrim.startsWith("```") || curTrim.startsWith("~~~")) return null
                val closeIdx = findUnescapedDelimiter(curTrim, "$$", 0)
                if (closeIdx != -1 && closeIdx == curTrim.length - 2) {
                    val beforeClose = curTrim.substring(0, closeIdx).trim()
                    if (beforeClose.isNotEmpty()) collected.add(beforeClose)
                    val tex = collected.joinToString("\n").trim()
                    return if (tex.isNotEmpty()) DisplayMathMatch(tex, k + 1) else null
                }
                collected.add(lines[k].trimEnd())
            }
            return null
        }

        // 2. \[ ... \]
        if (trimmed.startsWith("\\[")) {
            val closeSame = findUnescapedDelimiter(trimmed, "\\]", 2)
            if (closeSame != -1) {
                if (closeSame == trimmed.length - 2) {
                    val inner = trimmed.substring(2, trimmed.length - 2).trim()
                    if (inner.isNotEmpty()) return DisplayMathMatch(inner, startIdx + 1)
                }
                return null
            }
            val collected = mutableListOf<String>()
            val firstRest = trimmed.substring(2).trim()
            if (firstRest.isNotEmpty()) collected.add(firstRest)
            for (k in (startIdx + 1) until lines.size) {
                val curTrim = lines[k].trim()
                if (curTrim.startsWith("```") || curTrim.startsWith("~~~")) return null
                val closeIdx = findUnescapedDelimiter(curTrim, "\\]", 0)
                if (closeIdx != -1 && closeIdx == curTrim.length - 2) {
                    val beforeClose = curTrim.substring(0, closeIdx).trim()
                    if (beforeClose.isNotEmpty()) collected.add(beforeClose)
                    val tex = collected.joinToString("\n").trim()
                    return if (tex.isNotEmpty()) DisplayMathMatch(tex, k + 1) else null
                }
                collected.add(lines[k].trimEnd())
            }
            return null
        }

        // 3. Standalone \begin{env} ... \end{env}
        val envM = beginEnvRe.matchEntire(trimmed)
        if (envM != null && envM.groupValues[1] in DISPLAY_ENVS) {
            val envName = envM.groupValues[1]
            val escName = Regex.escape(envName)
            val openRe = Regex("\\\\begin\\{$escName\\}")
            val closeCountRe = Regex("\\\\end\\{$escName\\}")
            val closeTailRe = Regex("\\\\end\\{$escName\\}(.*)$")
            val singleEnd = closeTailRe.find(trimmed)
            if (singleEnd != null && singleEnd.groupValues[1].isBlank()) {
                return DisplayMathMatch(trimmed, startIdx + 1)
            }
            var depth = openRe.findAll(trimmed).count().coerceAtLeast(1) - closeCountRe.findAll(trimmed).count()
            if (depth <= 0) {
                return if (singleEnd != null && singleEnd.groupValues[1].isNotBlank()) null else DisplayMathMatch(trimmed, startIdx + 1)
            }
            for (k in (startIdx + 1) until lines.size) {
                val curTrim = lines[k].trim()
                if (curTrim.startsWith("```") || curTrim.startsWith("~~~")) return null
                depth += openRe.findAll(curTrim).count()
                val closes = closeCountRe.findAll(curTrim).count()
                if (closes > 0) {
                    depth -= closes
                    if (depth <= 0) {
                        val endM = closeTailRe.find(curTrim)
                        if (endM != null && endM.groupValues[1].isNotBlank()) return null
                        val tex = lines.subList(startIdx, k + 1).joinToString("\n").trim()
                        return if (tex.isNotEmpty()) DisplayMathMatch(tex, k + 1) else null
                    }
                }
            }
            return null
        }

        return null
    }

    fun isDisplayMathStartLine(lines: List<String>, idx: Int): Boolean =
        matchDisplayMathBlock(lines, idx) != null

    private enum class TokType { Cmd, BraceOpen, BraceClose, Sup, Sub, Amp, Tilde, Prime, Num, Ident, Op }
    private data class Tok(val type: TokType, val value: String, val start: Int, val end: Int)

    private fun tokenize(src: String): List<Tok> {
        val tokens = mutableListOf<Tok>()
        var i = 0
        val n = src.length
        while (i < n) {
            val ch = src[i]
            if (ch.isWhitespace()) {
                i += 1
                continue
            }
            if (ch == '%') {
                val nl = src.indexOf('\n', i + 1)
                i = if (nl == -1) n else nl + 1
                continue
            }
            if (ch == '\\') {
                if (i + 1 >= n) {
                    i += 1
                    continue
                }
                val nxt = src[i + 1]
                if (nxt in 'A'..'Z' || nxt in 'a'..'z') {
                    var j = i + 2
                    while (j < n && (src[j] in 'A'..'Z' || src[j] in 'a'..'z')) j += 1
                    if (j < n && src[j] == '*') {
                        val name = src.substring(i + 1, j)
                        if (name == "operatorname" || name == "hspace") j += 1
                    }
                    tokens.add(Tok(TokType.Cmd, src.substring(i + 1, j), i, j))
                    i = j
                    continue
                }
                tokens.add(Tok(TokType.Cmd, nxt.toString(), i, i + 2))
                i += 2
                continue
            }
            when (ch) {
                '{' -> {
                    tokens.add(Tok(TokType.BraceOpen, "{", i, i + 1)); i += 1
                }
                '}' -> {
                    tokens.add(Tok(TokType.BraceClose, "}", i, i + 1)); i += 1
                }
                '^' -> {
                    tokens.add(Tok(TokType.Sup, "^", i, i + 1)); i += 1
                }
                '_' -> {
                    tokens.add(Tok(TokType.Sub, "_", i, i + 1)); i += 1
                }
                '&' -> {
                    tokens.add(Tok(TokType.Amp, "&", i, i + 1)); i += 1
                }
                '~' -> {
                    tokens.add(Tok(TokType.Tilde, "~", i, i + 1)); i += 1
                }
                '\'' -> {
                    var j = i + 1
                    while (j < n && src[j] == '\'') j += 1
                    val cnt = j - i
                    val p = when (cnt) {
                        1 -> "\u2032"
                        2 -> "\u2033"
                        3 -> "\u2034"
                        else -> "\u2032".repeat(cnt)
                    }
                    tokens.add(Tok(TokType.Prime, p, i, j))
                    i = j
                }
                else -> {
                    if (ch in '0'..'9') {
                        var j = i + 1
                        while (j < n && src[j] in '0'..'9') j += 1
                        if (j + 1 < n && src[j] == '.' && src[j + 1] in '0'..'9') {
                            j += 1
                            while (j < n && src[j] in '0'..'9') j += 1
                        }
                        tokens.add(Tok(TokType.Num, src.substring(i, j), i, j))
                        i = j
                    } else if (ch in 'A'..'Z' || ch in 'a'..'z') {
                        tokens.add(Tok(TokType.Ident, ch.toString(), i, i + 1))
                        i += 1
                    } else if (ch == ':' && i + 1 < n && src[i + 1] == '=') {
                        tokens.add(Tok(TokType.Op, "\u2254", i, i + 2))
                        i += 2
                    } else {
                        tokens.add(Tok(TokType.Op, ch.toString(), i, i + 1))
                        i += 1
                    }
                }
            }
        }
        return tokens
    }

    private fun unescapeTextArg(raw: String): String =
        raw.replace(Regex("\\\\([\$%_{}&#])"), "$1")
            .replace(Regex("\\\\textbackslash(?:\\s*\\{\\s*\\})?"), "\\\\")
            .replace(Regex("\\s+"), " ")

    fun parseLatexToAst(tex: String): MathNode {
        val tokens = tokenize(tex)
        var pos = 0
        var nodeCount = 0

        fun tickNode() {
            nodeCount += 1
            if (nodeCount > MAX_NODES) throw MathBudgetExceededException()
        }

        fun peek(offset: Int = 0): Tok? = tokens.getOrNull(pos + offset)
        fun consume(): Tok? = tokens.getOrNull(pos)?.also { pos += 1 }

        fun readRawBraceArg(): String {
            val openTok = peek()
            if (openTok == null || openTok.type != TokType.BraceOpen) {
                val atomTok = consume() ?: return ""
                return tex.substring(atomTok.start, atomTok.end)
            }
            var idx = openTok.start + 1
            var depth = 1
            while (idx < tex.length && depth > 0) {
                if (tex[idx] == '\\') {
                    idx += 2
                    continue
                }
                when (tex[idx]) {
                    '{' -> depth += 1
                    '}' -> {
                        depth -= 1
                        if (depth == 0) break
                    }
                }
                idx += 1
            }
            val raw = tex.substring(openTok.start + 1, idx.coerceAtMost(tex.length))
            while (pos < tokens.size && tokens[pos].start <= idx) {
                pos += 1
            }
            return raw
        }

        fun readDelimiterSymbol(tok: Tok?): String {
            if (tok == null) return ""
            return when (tok.type) {
                TokType.Op -> if (tok.value == ".") "" else tok.value
                TokType.BraceOpen -> "{"
                TokType.BraceClose -> "}"
                TokType.Cmd -> when (tok.value) {
                    "{", "lbrace" -> "{"
                    "}", "rbrace" -> "}"
                    "|", "Vert", "lVert", "rVert" -> "\u2016"
                    "lvert", "rvert" -> "|"
                    else -> SYMBOLS[tok.value] ?: if (tok.value.length == 1) tok.value else tok.value
                }
                else -> tok.value
            }
        }

        fun flattenRow(items: List<MathNode>): MathNode =
            if (items.size == 1) items[0] else MathNode.Row(items)

        lateinit var parseSequence: (style: String?, depth: Int, stopAtBraceClose: Boolean) -> MathNode
        lateinit var parseAtom: (style: String?, depth: Int) -> MathNode?
        lateinit var parseScriptedItem: (style: String?, depth: Int) -> MathNode?

        fun parseGroupOrAtom(style: String?, depth: Int): MathNode {
            val t = peek() ?: return MathNode.Row(emptyList())
            if (t.type == TokType.BraceOpen) {
                consume()
                return parseSequence(style, depth + 1, true)
            }
            return parseAtom(style, depth + 1) ?: MathNode.Row(emptyList())
        }

        fun readOptionalBracketNodes(style: String?, depth: Int): MathNode? {
            val t = peek() ?: return null
            if (t.type != TokType.Op || t.value != "[") return null
            consume()
            val items = mutableListOf<MathNode>()
            var braceDepth = 0
            while (pos < tokens.size) {
                val cur = peek() ?: break
                if (braceDepth == 0 && cur.type == TokType.Op && cur.value == "]") {
                    consume()
                    return flattenRow(items)
                }
                if (cur.type == TokType.BraceOpen) braceDepth += 1
                else if (cur.type == TokType.BraceClose) braceDepth = (braceDepth - 1).coerceAtLeast(0)
                val node = parseScriptedItem(style, depth + 1)
                if (node != null) items.add(node) else consume()
            }
            return flattenRow(items)
        }

        fun skipOptionalBracketRaw() {
            val t = peek() ?: return
            if (t.type != TokType.Op || t.value != "[") return
            consume()
            var depth = 1
            while (pos < tokens.size && depth > 0) {
                val cur = consume() ?: break
                when {
                    cur.type == TokType.Op && cur.value == "[" -> depth += 1
                    cur.type == TokType.Op && cur.value == "]" -> depth -= 1
                }
            }
        }

        fun parseDelimiterGroup(leftDelim: String, style: String?, depth: Int): MathNode {
            val children = mutableListOf<MathNode>()
            while (pos < tokens.size) {
                val cur = peek() ?: break
                if (cur.type == TokType.BraceClose) break
                if (cur.type == TokType.Cmd && cur.value == "right") {
                    consume()
                    val rightDelim = readDelimiterSymbol(consume())
                    return MathNode.Delimited(leftDelim, rightDelim, flattenRow(children))
                }
                if (cur.type == TokType.Cmd && cur.value == "middle") {
                    consume()
                    val mid = readDelimiterSymbol(consume())
                    if (mid.isNotEmpty()) children.add(MathNode.Operator(mid))
                    continue
                }
                val item = parseScriptedItem(style, depth + 1)
                if (item != null) children.add(item) else consume()
            }
            return MathNode.Delimited(leftDelim, "", flattenRow(children))
        }

        fun parseEnvironment(style: String?, depth: Int): MathNode {
            val envName = readRawBraceArg().trim()
            if (envName == "array") {
                skipOptionalBracketRaw()
                readRawBraceArg()
            }
            val rows = mutableListOf<List<MathNode>>()
            var curRow = mutableListOf<MathNode>()
            var curCell = mutableListOf<MathNode>()

            fun pushCell() {
                curRow.add(flattenRow(curCell))
                curCell = mutableListOf()
            }

            fun pushRow() {
                pushCell()
                rows.add(curRow)
                curRow = mutableListOf()
            }

            while (pos < tokens.size) {
                val cur = peek() ?: break
                if (cur.type == TokType.Cmd && cur.value == "end") {
                    consume()
                    readRawBraceArg()
                    if (curCell.isNotEmpty() || curRow.isNotEmpty()) pushRow()
                    break
                }
                if (cur.type == TokType.Cmd && cur.value == "\\") {
                    consume()
                    val opt = peek()
                    if (opt != null && opt.type == TokType.Op && opt.value == "[") {
                        skipOptionalBracketRaw()
                    }
                    pushRow()
                    continue
                }
                if (cur.type == TokType.Amp) {
                    consume()
                    pushCell()
                    continue
                }
                if (cur.type == TokType.Cmd && (cur.value == "hline" || cur.value == "cline")) {
                    consume()
                    if (cur.value == "cline") readRawBraceArg()
                    continue
                }
                val item = parseScriptedItem(style, depth + 1)
                if (item != null) curCell.add(item) else consume()
            }
            if (rows.isEmpty()) rows.add(listOf(MathNode.Row(emptyList())))
            val fences = MATRIX_FENCES[envName]
            return when {
                fences != null -> MathNode.Matrix(rows, fences.first, fences.second)
                envName == "cases" || envName == "dcases" -> MathNode.Matrix(rows, "{", "", isCases = true)
                envName == "rcases" -> MathNode.Matrix(rows, "", "}", isCases = true)
                else -> MathNode.Matrix(rows, "", "")
            }
        }

        parseAtom = atom@{ style, depth ->
            if (depth > MAX_PARSE_DEPTH) throw MathBudgetExceededException()
            tickNode()
            val tok = peek() ?: return@atom null
            when (tok.type) {
                TokType.BraceOpen -> {
                    consume()
                    parseSequence(style, depth + 1, true)
                }
                TokType.BraceClose, TokType.Amp -> null
                TokType.Num -> {
                    consume()
                    MathNode.Number(tok.value)
                }
                TokType.Ident -> {
                    consume()
                    val text = if (style == "bb" || style == "cal" || style == "frak") {
                        mapStyledChar(tok.value[0], style)
                    } else {
                        tok.value
                    }
                    MathNode.Identifier(text, italic = style != "rm" && style != "bb" && style != "cal" && style != "tt")
                }
                TokType.Prime -> {
                    consume()
                    MathNode.Operator(tok.value, isPrime = true)
                }
                TokType.Tilde -> {
                    consume()
                    MathNode.Space(0.25f)
                }
                TokType.Op -> {
                    consume()
                    MathNode.Operator(if (tok.value == "-") "\u2212" else tok.value)
                }
                TokType.Cmd -> {
                    consume()
                    val cmd = tok.value
                    when {
                        cmd == "\\" -> MathNode.Space(0.5f)
                        cmd == "begin" -> parseEnvironment(style, depth + 1)
                        cmd == "left" -> parseDelimiterGroup(readDelimiterSymbol(consume()), style, depth + 1)
                        cmd in BIG_DELIMS -> {
                            val sym = readDelimiterSymbol(consume())
                            if (sym.isNotEmpty()) MathNode.Operator(sym) else MathNode.Row(emptyList())
                        }
                        cmd == "frac" || cmd == "dfrac" || cmd == "tfrac" || cmd == "cfrac" -> {
                            val num = parseGroupOrAtom(style, depth + 1)
                            val den = parseGroupOrAtom(style, depth + 1)
                            MathNode.Fraction(num, den, showBar = true)
                        }
                        cmd == "binom" || cmd == "dbinom" || cmd == "tbinom" -> {
                            val num = parseGroupOrAtom(style, depth + 1)
                            val den = parseGroupOrAtom(style, depth + 1)
                            MathNode.Delimited("(", ")", MathNode.Fraction(num, den, showBar = false))
                        }
                        cmd == "sqrt" -> {
                            val idx = readOptionalBracketNodes(style, depth + 1)
                            val body = parseGroupOrAtom(style, depth + 1)
                            MathNode.Sqrt(body, idx)
                        }
                        cmd == "overset" || cmd == "stackrel" -> {
                            val over = parseGroupOrAtom(style, depth + 1)
                            val base = parseGroupOrAtom(style, depth + 1)
                            MathNode.Script(base = base, sup = over, movableLimits = true)
                        }
                        cmd == "underset" -> {
                            val under = parseGroupOrAtom(style, depth + 1)
                            val base = parseGroupOrAtom(style, depth + 1)
                            MathNode.Script(base = base, sub = under, movableLimits = true)
                        }
                        cmd in ACCENT_CMDS -> {
                            val base = parseGroupOrAtom(style, depth + 1)
                            MathNode.Accent(base, cmd)
                        }
                        cmd == "boxed" -> {
                            val body = parseGroupOrAtom(style, depth + 1)
                            MathNode.Delimited("[", "]", body)
                        }
                        cmd == "pmod" -> {
                            val inner = parseGroupOrAtom(style, depth + 1)
                            MathNode.Row(
                                listOf(
                                    MathNode.Space(0.45f),
                                    MathNode.Delimited(
                                        "(",
                                        ")",
                                        MathNode.Row(
                                            listOf(
                                                MathNode.Operator("mod", isTextOp = true),
                                                MathNode.Space(0.28f),
                                                inner,
                                            ),
                                        ),
                                    ),
                                ),
                            )
                        }
                        cmd in TEXT_CMDS -> MathNode.Text(unescapeTextArg(readRawBraceArg()))
                        cmd == "operatorname" || cmd == "operatorname*" -> {
                            val movable = cmd == "operatorname*"
                            MathNode.Operator(unescapeTextArg(readRawBraceArg().trim()), movableLimits = movable, isTextOp = true)
                        }
                        cmd in FONT_CMDS -> {
                            val nextStyle = FONT_CMDS[cmd]!!
                            val inner = parseGroupOrAtom(nextStyle, depth + 1)
                            MathNode.Styled(nextStyle, inner)
                        }
                        cmd == "textcolor" -> {
                            readRawBraceArg()
                            parseGroupOrAtom(style, depth + 1)
                        }
                        cmd == "label" -> {
                            readRawBraceArg()
                            MathNode.Row(emptyList())
                        }
                        cmd == "nonumber" || cmd == "notag" ||
                            cmd == "displaystyle" || cmd == "textstyle" ||
                            cmd == "scriptstyle" || cmd == "scriptscriptstyle" -> MathNode.Row(emptyList())
                        cmd == "hspace" || cmd == "hspace*" -> {
                            readRawBraceArg()
                            MathNode.Space(0.5f)
                        }
                        cmd in SPACE_CMDS -> MathNode.Space(SPACE_CMDS[cmd] ?: 0.2f)
                        cmd == "not" -> {
                            val nxt = peek()
                            val hit = if (nxt != null && (nxt.type == TokType.Cmd || nxt.type == TokType.Op)) {
                                NOT_COMBINATIONS[nxt.value]
                            } else {
                                null
                            }
                            if (hit != null) {
                                consume()
                                MathNode.Operator(hit)
                            } else {
                                MathNode.Operator("\u0338")
                            }
                        }
                        cmd in BIG_OPS_MOVABLE -> MathNode.Operator(BIG_OPS_MOVABLE[cmd]!!, movableLimits = true)
                        cmd in BIG_OPS_SIDE -> MathNode.Operator(BIG_OPS_SIDE[cmd]!!, movableLimits = false)
                        cmd in FUNCTION_OPS -> MathNode.Operator(
                            text = if (cmd == "bmod") "mod" else cmd,
                            movableLimits = cmd in FUNCTION_OPS_MOVABLE,
                            isTextOp = true,
                        )
                        cmd in GREEK_LOWER -> MathNode.Identifier(GREEK_LOWER[cmd]!!, italic = true)
                        cmd in GREEK_UPPER -> MathNode.Identifier(GREEK_UPPER[cmd]!!, italic = false)
                        cmd in SYMBOLS -> MathNode.Operator(SYMBOLS[cmd]!!)
                        cmd in setOf("$", "%", "_", "{", "}", "#", "&") -> MathNode.Operator(cmd)
                        else -> MathNode.Identifier(cmd, italic = false)
                    }
                }
                else -> null
            }
        }

        parseScriptedItem = scripted@{ style, depth ->
            if (depth > MAX_PARSE_DEPTH) throw MathBudgetExceededException()
            val first = peek() ?: return@scripted null
            if (first.type == TokType.BraceClose || first.type == TokType.Amp) return@scripted null
            val base: MathNode = if (first.type == TokType.Sub || first.type == TokType.Sup) {
                MathNode.Row(emptyList())
            } else {
                parseAtom(style, depth + 1) ?: return@scripted null
            }

            var limitOverride: String? = null
            var sub: MathNode? = null
            var sup: MathNode? = null
            val primes = mutableListOf<MathNode>()

            while (pos < tokens.size) {
                val cur = peek() ?: break
                when {
                    cur.type == TokType.Cmd && (cur.value == "limits" || cur.value == "nolimits") -> {
                        consume()
                        limitOverride = cur.value
                    }
                    cur.type == TokType.Prime -> {
                        consume()
                        primes.add(MathNode.Operator(cur.value, isPrime = true))
                    }
                    cur.type == TokType.Sub && sub == null -> {
                        consume()
                        sub = parseGroupOrAtom(style, depth + 1)
                    }
                    cur.type == TokType.Sup && sup == null -> {
                        consume()
                        sup = parseGroupOrAtom(style, depth + 1)
                    }
                    else -> break
                }
            }

            if (primes.isNotEmpty()) {
                val pNode = flattenRow(primes)
                sup = if (sup == null) pNode else MathNode.Row(listOf(pNode, sup))
            }
            if (sub == null && sup == null) return@scripted base

            val defaultMovable = (base as? MathNode.Operator)?.movableLimits == true
            val movable = when (limitOverride) {
                "limits" -> true
                "nolimits" -> false
                else -> defaultMovable
            }
            MathNode.Script(base = base, sub = sub, sup = sup, movableLimits = movable)
        }

        parseSequence = seq@{ style, depth, stopAtBraceClose ->
            if (depth > MAX_PARSE_DEPTH) throw MathBudgetExceededException()
            val children = mutableListOf<MathNode>()
            var infixKind: String? = null
            var leftHalf = emptyList<MathNode>()

            while (pos < tokens.size) {
                val cur = peek() ?: break
                if (cur.type == TokType.BraceClose) {
                    if (stopAtBraceClose) consume()
                    break
                }
                if (cur.type == TokType.Cmd && cur.value == "right") break
                if (cur.type == TokType.Amp) break
                if (cur.type == TokType.Cmd && (cur.value == "over" || cur.value == "choose") && infixKind == null) {
                    consume()
                    infixKind = cur.value
                    leftHalf = children.toList()
                    children.clear()
                    continue
                }
                val item = parseScriptedItem(style, depth + 1)
                if (item != null) children.add(item) else consume()
            }

            if (infixKind != null) {
                val num = flattenRow(leftHalf)
                val den = flattenRow(children)
                return@seq if (infixKind == "choose") {
                    MathNode.Delimited("(", ")", MathNode.Fraction(num, den, showBar = false))
                } else {
                    MathNode.Fraction(num, den, showBar = true)
                }
            }
            flattenRow(children)
        }

        return try {
            parseSequence(null, 0, false)
        } catch (_: MathBudgetExceededException) {
            MathNode.Fallback(tex)
        } catch (_: Throwable) {
            MathNode.Fallback(tex)
        }
    }
}
