package org.ko6lvm.agyremote.shared.markdown

data class BulletItem(
    val inlines: List<MdInline>,
    val indent: Int = 0,
    val checked: Boolean? = null,
)

sealed class MdBlock {
    data class Heading(val level: Int, val inlines: List<MdInline>) : MdBlock()
    data class Paragraph(val inlines: List<MdInline>) : MdBlock()
    data class CodeFence(val language: String, val code: String) : MdBlock()
    data class Blockquote(val inlines: List<MdInline>) : MdBlock()
    data class BulletList(
        val items: List<List<MdInline>>,
        val structuredItems: List<BulletItem> = items.map { BulletItem(it) },
    ) : MdBlock()
    data class NumberedList(val start: Int, val items: List<List<MdInline>>) : MdBlock()
    data class Table(val headers: List<List<MdInline>>, val rows: List<List<List<MdInline>>>) : MdBlock()
    data class DisplayMath(val tex: String) : MdBlock()
    data class Image(val alt: String, val url: String) : MdBlock()
    data object HorizontalRule : MdBlock()
}

sealed class MdInline {
    data class Text(val value: String) : MdInline()
    data class Bold(val value: String, val children: List<MdInline> = emptyList()) : MdInline()
    data class Italic(val value: String, val children: List<MdInline> = emptyList()) : MdInline()
    data class Strike(val value: String, val children: List<MdInline> = emptyList()) : MdInline()
    data class Code(val value: String) : MdInline()
    data class Link(val label: String, val url: String) : MdInline()
    data class InlineMath(val tex: String) : MdInline()
    data class Image(val alt: String, val url: String) : MdInline()
}

/**
 * Linear-time O(N) Markdown parser safe for partial streaming chunks.
 * Guarantees strict forward progress on every loop iteration (no regex backtracking stalls).
 */
object MarkdownParser {
    private data class FenceOpen(val char: Char, val length: Int, val lang: String)

    private val headingRe = Regex("^(#{1,6})\\s+(.*)$")
    private val fenceOpenRe = Regex("^(`{3,}|~{3,})(.*)$")
    private val bulletRe = Regex("^\\s*[-*+]\\s+(.*)$")
    private val numberedRe = Regex("^\\s*(\\d+)\\.\\s+(.*)$")
    private val hrRe = Regex("^\\s*(?:[-*_]\\s*){3,}$")
    private val tableSepRe = Regex("^\\s*\\|?(?:\\s*:?-{1,}:?\\s*\\|)+\\s*:?-{1,}:?\\s*\\|?\\s*$")
    private val lineRangeRe = Regex("#L(\\d+)(?:-L?(\\d+))?$", RegexOption.IGNORE_CASE)

    private fun parseFenceOpen(trimmed: String): FenceOpen? {
        val m = fenceOpenRe.matchEntire(trimmed) ?: return null
        val marker = m.groupValues[1]
        val ch = marker[0]
        val rest = m.groupValues[2]
        if (ch == '`' && '`' in rest) return null
        return FenceOpen(ch, marker.length, rest.trim())
    }

    private fun isFenceClose(trimmed: String, fenceChar: Char, fenceLen: Int): Boolean =
        trimmed.length >= fenceLen && trimmed.all { it == fenceChar }

    fun parseFileLinkLines(url: String): IntRange? {
        val m = lineRangeRe.find(url.trim()) ?: return null
        val start = m.groupValues[1].toIntOrNull()?.takeIf { it > 0 } ?: return null
        val end = m.groupValues[2].toIntOrNull()?.takeIf { it >= start } ?: start
        return start..end
    }

    fun parse(raw: String): List<MdBlock> {
        val text = raw.replace("\r\n", "\n").replace("\u2028", "\n")
        if (text.isBlank()) return emptyList()
        val lines = text.split('\n')
        val out = mutableListOf<MdBlock>()
        var i = 0

        while (i < lines.size) {
            val startI = i
            val line = lines[i]
            val trimmed = line.trim()

            if (trimmed.isEmpty()) {
                i += 1
                continue
            }

            // Fenced code block (``` or ~~~ of length >= 3) including ```math / ```latex / ```tex
            val fenceOpen = parseFenceOpen(trimmed)
            if (fenceOpen != null) {
                val codeLines = mutableListOf<String>()
                i += 1
                var closed = false
                while (i < lines.size) {
                    if (isFenceClose(lines[i].trim(), fenceOpen.char, fenceOpen.length)) {
                        closed = true
                        i += 1
                        break
                    }
                    codeLines.add(lines[i])
                    i += 1
                }
                val code = codeLines.joinToString("\n")
                if (closed && fenceOpen.lang.lowercase() in setOf("math", "latex", "tex") && code.isNotBlank()) {
                    out.add(MdBlock.DisplayMath(code.trim()))
                } else {
                    out.add(MdBlock.CodeFence(language = fenceOpen.lang, code = code))
                }
                continue
            }

            // Display math block ($$...$$, \[...\], or standalone \begin{env}...\end{env})
            val mathBlock = MathParser.matchDisplayMathBlock(lines, i)
            if (mathBlock != null) {
                out.add(MdBlock.DisplayMath(mathBlock.tex))
                i = mathBlock.nextIdx
                continue
            }

            // Standalone image line (![alt](url) or <img ...>)
            val standaloneImg = tryParseStandaloneImageLine(trimmed)
            if (standaloneImg != null) {
                out.add(MdBlock.Image(alt = standaloneImg.alt, url = standaloneImg.url))
                i += 1
                continue
            }

            // Horizontal rule
            if (hrRe.matches(trimmed)) {
                out.add(MdBlock.HorizontalRule)
                i += 1
                continue
            }

            // Heading
            val hm = headingRe.matchEntire(trimmed)
            if (hm != null) {
                out.add(MdBlock.Heading(hm.groupValues[1].length, parseInlines(hm.groupValues[2])))
                i += 1
                continue
            }

            // Pipe table (header row + separator row)
            if (line.contains('|') && i + 1 < lines.size && tableSepRe.matches(lines[i + 1])) {
                val headers = splitTableRow(line).map { parseInlines(it) }
                i += 2
                val rows = mutableListOf<List<List<MdInline>>>()
                while (i < lines.size && lines[i].contains('|') && lines[i].isNotBlank()) {
                    val cells = splitTableRow(lines[i]).map { parseInlines(it) }
                    rows.add(cells)
                    i += 1
                }
                out.add(MdBlock.Table(headers, rows))
                continue
            }

            // Blockquote
            if (trimmed.startsWith(">")) {
                val quoteLines = mutableListOf<String>()
                while (i < lines.size && lines[i].trim().startsWith(">")) {
                    quoteLines.add(lines[i].trim().removePrefix(">").trimStart())
                    i += 1
                }
                out.add(MdBlock.Blockquote(parseInlines(quoteLines.joinToString("\n"))))
                continue
            }

            // Bullet list (preserves indentation depth + GFM task checkboxes [ ] / [x])
            if (bulletRe.matches(line)) {
                val items = mutableListOf<List<MdInline>>()
                val structured = mutableListOf<BulletItem>()
                while (i < lines.size) {
                    val rawLine = lines[i]
                    val m = bulletRe.matchEntire(rawLine) ?: break
                    val leadingSpaces = rawLine.takeWhile { it == ' ' || it == '\t' }
                        .sumOf { if (it == '\t') 2 else 1 }
                    val indent = (leadingSpaces / 2).coerceIn(0, 4)
                    val bodyRaw = m.groupValues[1]
                    val (checked, cleanBody) = when {
                        bodyRaw.startsWith("[x] ", ignoreCase = true) -> true to bodyRaw.substring(4)
                        bodyRaw.startsWith("[ ] ") -> false to bodyRaw.substring(4)
                        else -> null to bodyRaw
                    }
                    val parsed = parseInlines(cleanBody)
                    items.add(parsed)
                    structured.add(BulletItem(inlines = parsed, indent = indent, checked = checked))
                    i += 1
                    var peek = i
                    while (peek < lines.size && lines[peek].isBlank()) peek += 1
                    if (peek > i && peek < lines.size && bulletRe.matches(lines[peek])) {
                        i = peek
                    }
                }
                out.add(MdBlock.BulletList(items = items, structuredItems = structured))
                continue
            }

            // Numbered list (supports loose blank-line-separated items)
            val nmFirst = numberedRe.matchEntire(line)
            if (nmFirst != null) {
                val startNum = nmFirst.groupValues[1].toIntOrNull() ?: 1
                val items = mutableListOf<List<MdInline>>()
                while (i < lines.size) {
                    val m = numberedRe.matchEntire(lines[i]) ?: break
                    items.add(parseInlines(m.groupValues[2]))
                    i += 1
                    var peek = i
                    while (peek < lines.size && lines[peek].isBlank()) peek += 1
                    if (peek > i && peek < lines.size && numberedRe.matches(lines[peek])) {
                        i = peek
                    }
                }
                out.add(MdBlock.NumberedList(startNum, items))
                continue
            }

            // Paragraph (collect contiguous plain lines)
            val paraLines = mutableListOf<String>()
            while (i < lines.size) {
                val cur = lines[i]
                val curTrim = cur.trim()
                if (curTrim.isEmpty()) break
                if (parseFenceOpen(curTrim) != null) break
                if (headingRe.matches(curTrim) || hrRe.matches(curTrim)) break
                if (curTrim.startsWith(">") || bulletRe.matches(cur) || numberedRe.matches(cur)) break
                if (cur.contains('|') && i + 1 < lines.size && tableSepRe.matches(lines[i + 1])) break
                if (MathParser.isDisplayMathStartLine(lines, i) || tryParseStandaloneImageLine(curTrim) != null) break
                paraLines.add(cur)
                i += 1
            }
            if (paraLines.isNotEmpty()) {
                out.add(MdBlock.Paragraph(parseInlines(paraLines.joinToString("\n"))))
            }

            if (i <= startI) i = startI + 1
        }
        return out
    }

    private fun splitTableRow(raw: String): List<String> {
        var trimmed = raw.trim()
        if (trimmed.startsWith("|")) trimmed = trimmed.substring(1)
        if (trimmed.endsWith("|") && !trimmed.endsWith("\\|")) {
            trimmed = trimmed.substring(0, trimmed.length - 1)
        }
        val cells = mutableListOf<String>()
        val cur = StringBuilder()
        var inCode = false
        var i = 0
        while (i < trimmed.length) {
            val ch = trimmed[i]
            if (ch == '\\' && i + 1 < trimmed.length && trimmed[i + 1] == '|') {
                cur.append('|')
                i += 2
                continue
            }
            if (ch == '`') {
                inCode = !inCode
                cur.append(ch)
                i += 1
                continue
            }
            if (ch == '|' && !inCode) {
                cells.add(cur.toString().trim())
                cur.clear()
                i += 1
                continue
            }
            cur.append(ch)
            i += 1
        }
        cells.add(cur.toString().trim())
        return cells
    }

    private data class ParsedLink(val label: String, val url: String, val nextIndex: Int)
    private data class ParsedHtmlImg(val alt: String, val url: String, val nextIndex: Int)

    private val imgSrcRe = Regex("""\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)')""", RegexOption.IGNORE_CASE)
    private val imgAltRe = Regex("""\balt\s*=\s*(?:"([^"]*)"|'([^']*)')""", RegexOption.IGNORE_CASE)

    private fun tryReadHtmlImage(text: String, startIdx: Int): ParsedHtmlImg? {
        if (startIdx < 0 || startIdx + 4 >= text.length || text[startIdx] != '<') return null
        val sub = text.substring(startIdx, (startIdx + 6).coerceAtMost(text.length)).lowercase()
        if (!sub.startsWith("<img") || (sub.length > 4 && !sub[4].isWhitespace() && sub[4] != '/' && sub[4] != '>')) {
            return null
        }
        val close = text.indexOf('>', startIdx + 4)
        if (close == -1 || close - startIdx > 1024) return null
        val tag = text.substring(startIdx, close + 1)
        val srcM = imgSrcRe.find(tag) ?: return null
        val rawSrc = (srcM.groupValues[1].ifEmpty { srcM.groupValues[2] }).trim()
        if (rawSrc.isEmpty() || rawSrc.startsWith("javascript:", ignoreCase = true)) return null
        val altM = imgAltRe.find(tag)
        val alt = if (altM != null) (altM.groupValues[1].ifEmpty { altM.groupValues[2] }).trim() else ""
        return ParsedHtmlImg(alt = alt, url = rawSrc, nextIndex = close + 1)
    }

    private fun tryParseStandaloneImageLine(trimmed: String): ParsedHtmlImg? {
        if (trimmed.startsWith("![")) {
            val link = tryReadBalancedLink(trimmed, 1, allowEmptyLabel = true)
            if (link != null && link.nextIndex == trimmed.length) {
                return ParsedHtmlImg(alt = link.label, url = link.url, nextIndex = trimmed.length)
            }
        }
        if (trimmed.startsWith("<img", ignoreCase = true)) {
            val img = tryReadHtmlImage(trimmed, 0)
            if (img != null && img.nextIndex == trimmed.length) return img
        }
        return null
    }

    private fun tryReadBalancedLink(text: String, startIdx: Int, allowEmptyLabel: Boolean = false): ParsedLink? {
        val n = text.length
        if (startIdx >= n || text[startIdx] != '[') return null
        var i = startIdx + 1
        var bracketDepth = 1
        while (i < n) {
            val ch = text[i]
            if (ch == '\n') return null
            if (ch == '`') {
                val endTick = text.indexOf('`', i + 1)
                if (endTick == -1) return null
                i = endTick + 1
                continue
            }
            if (ch == '[') bracketDepth += 1
            else if (ch == ']') {
                bracketDepth -= 1
                if (bracketDepth == 0) break
            }
            i += 1
        }
        if (bracketDepth != 0 || i + 1 >= n || text[i + 1] != '(') return null
        val label = text.substring(startIdx + 1, i)
        if (!allowEmptyLabel && label.isEmpty()) return null
        var j = i + 2
        var parenDepth = 1
        while (j < n) {
            val ch = text[j]
            if (ch == '\n' || ch.isWhitespace()) return null
            if (ch == '(') parenDepth += 1
            else if (ch == ')') {
                parenDepth -= 1
                if (parenDepth == 0) {
                    val url = text.substring(i + 2, j)
                    if (url.isEmpty()) return null
                    return ParsedLink(label = label, url = url, nextIndex = j + 1)
                }
            }
            j += 1
        }
        return null
    }

    fun parseInlines(text: String, depth: Int = 0): List<MdInline> {
        if (text.isEmpty()) return emptyList()
        if (depth >= 4) return listOf(MdInline.Text(text))
        val out = mutableListOf<MdInline>()
        val buf = StringBuilder()
        var i = 0
        val n = text.length

        fun flushBuf() {
            if (buf.isNotEmpty()) {
                out.add(MdInline.Text(buf.toString()))
                buf.clear()
            }
        }

        while (i < n) {
            val ch = text[i]

            // Inline code `...`
            if (ch == '`') {
                val end = text.indexOf('`', i + 1)
                if (end > i + 1) {
                    flushBuf()
                    out.add(MdInline.Code(text.substring(i + 1, end)))
                    i = end + 1
                    continue
                }
            }

            // Image ![alt](url)
            if (ch == '!' && i + 1 < n && text[i + 1] == '[') {
                val parsed = tryReadBalancedLink(text, i + 1, allowEmptyLabel = true)
                if (parsed != null) {
                    flushBuf()
                    out.add(MdInline.Image(alt = parsed.label, url = parsed.url))
                    i = parsed.nextIndex
                    continue
                }
            }

            // Inline HTML <img ...>
            if (ch == '<' && i + 4 < n && (text[i + 1] == 'i' || text[i + 1] == 'I')) {
                val img = tryReadHtmlImage(text, i)
                if (img != null) {
                    flushBuf()
                    out.add(MdInline.Image(alt = img.alt, url = img.url))
                    i = img.nextIndex
                    continue
                }
            }

            // Inline LaTeX math ($...$, $$...$$, \(...\), \[...\])
            if (ch == '$' || (ch == '\\' && i + 1 < n && (text[i + 1] == '(' || text[i + 1] == '['))) {
                val math = MathParser.tryReadInlineMath(text, i)
                if (math != null) {
                    flushBuf()
                    out.add(MdInline.InlineMath(math.tex))
                    i = math.nextIdx
                    continue
                }
            }

            // Link [label](url) with balanced brackets/backticks/parens
            if (ch == '[') {
                val parsed = tryReadBalancedLink(text, i)
                if (parsed != null) {
                    flushBuf()
                    out.add(MdInline.Link(label = parsed.label, url = parsed.url))
                    i = parsed.nextIndex
                    continue
                }
            }

            // Bold **...** or __...__ (recursively parses inner links/code/math)
            if ((ch == '*' && i + 1 < n && text[i + 1] == '*') || (ch == '_' && i + 1 < n && text[i + 1] == '_')) {
                val delim = text.substring(i, i + 2)
                val end = text.indexOf(delim, i + 2)
                if (end > i + 2) {
                    val inner = text.substring(i + 2, end)
                    flushBuf()
                    val children = if (inner.contains('[') || inner.contains('`') || inner.contains('*') || inner.contains('~') || inner.contains('$') || inner.contains("\\(")) {
                        parseInlines(inner, depth + 1)
                    } else {
                        emptyList()
                    }
                    out.add(MdInline.Bold(value = inner, children = children))
                    i = end + 2
                    continue
                }
            }

            // Strikethrough ~~...~~
            if (ch == '~' && i + 1 < n && text[i + 1] == '~') {
                val end = text.indexOf("~~", i + 2)
                if (end > i + 2) {
                    val inner = text.substring(i + 2, end)
                    flushBuf()
                    val children = if (inner.contains('[') || inner.contains('`')) {
                        parseInlines(inner, depth + 1)
                    } else {
                        emptyList()
                    }
                    out.add(MdInline.Strike(value = inner, children = children))
                    i = end + 2
                    continue
                }
            }

            // Italic *...*
            if (ch == '*' && (i + 1 >= n || text[i + 1] != ' ')) {
                val end = text.indexOf('*', i + 1)
                if (end > i + 1 && text[end - 1] != ' ') {
                    val inner = text.substring(i + 1, end)
                    flushBuf()
                    val children = if (inner.contains('[') || inner.contains('`')) {
                        parseInlines(inner, depth + 1)
                    } else {
                        emptyList()
                    }
                    out.add(MdInline.Italic(value = inner, children = children))
                    i = end + 1
                    continue
                }
            }

            buf.append(ch)
            i += 1
        }
        flushBuf()
        return out
    }
}
