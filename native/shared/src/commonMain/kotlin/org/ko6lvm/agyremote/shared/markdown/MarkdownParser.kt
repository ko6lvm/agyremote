package org.ko6lvm.agyremote.shared.markdown

sealed class MdBlock {
    data class Heading(val level: Int, val inlines: List<MdInline>) : MdBlock()
    data class Paragraph(val inlines: List<MdInline>) : MdBlock()
    data class CodeFence(val language: String, val code: String) : MdBlock()
    data class Blockquote(val inlines: List<MdInline>) : MdBlock()
    data class BulletList(val items: List<List<MdInline>>) : MdBlock()
    data class NumberedList(val start: Int, val items: List<List<MdInline>>) : MdBlock()
    data class Table(val headers: List<List<MdInline>>, val rows: List<List<List<MdInline>>>) : MdBlock()
    data object HorizontalRule : MdBlock()
}

sealed class MdInline {
    data class Text(val value: String) : MdInline()
    data class Bold(val value: String) : MdInline()
    data class Italic(val value: String) : MdInline()
    data class Strike(val value: String) : MdInline()
    data class Code(val value: String) : MdInline()
    data class Link(val label: String, val url: String) : MdInline()
}

/**
 * Linear-time O(N) Markdown parser safe for partial streaming chunks.
 * Guarantees strict forward progress on every loop iteration (no regex backtracking stalls).
 */
object MarkdownParser {
    private val headingRe = Regex("^(#{1,6})\\s+(.*)$")
    private val bulletRe = Regex("^\\s*[-*+]\\s+(.*)$")
    private val numberedRe = Regex("^\\s*(\\d+)\\.\\s+(.*)$")
    private val hrRe = Regex("^\\s*(?:[-*_]\\s*){3,}$")
    private val tableSepRe = Regex("^\\s*\\|?(?:\\s*:?-{2,}:?\\s*\\|)+\\s*:?-{2,}:?\\s*\\|?\\s*$")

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

            // Fenced code block (``` or ~~~)
            if (trimmed.startsWith("```") || trimmed.startsWith("~~~")) {
                val fence = trimmed.substring(0, 3)
                val lang = trimmed.substring(3).trim()
                val codeLines = mutableListOf<String>()
                i += 1
                while (i < lines.size && !lines[i].trim().startsWith(fence)) {
                    codeLines.add(lines[i])
                    i += 1
                }
                if (i < lines.size) i += 1
                out.add(MdBlock.CodeFence(language = lang, code = codeLines.joinToString("\n")))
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

            // Bullet list
            if (bulletRe.matches(line)) {
                val items = mutableListOf<List<MdInline>>()
                while (i < lines.size) {
                    val m = bulletRe.matchEntire(lines[i]) ?: break
                    items.add(parseInlines(m.groupValues[1]))
                    i += 1
                }
                out.add(MdBlock.BulletList(items))
                continue
            }

            // Numbered list
            val nmFirst = numberedRe.matchEntire(line)
            if (nmFirst != null) {
                val startNum = nmFirst.groupValues[1].toIntOrNull() ?: 1
                val items = mutableListOf<List<MdInline>>()
                while (i < lines.size) {
                    val m = numberedRe.matchEntire(lines[i]) ?: break
                    items.add(parseInlines(m.groupValues[2]))
                    i += 1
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
                if (curTrim.startsWith("```") || curTrim.startsWith("~~~")) break
                if (headingRe.matches(curTrim) || hrRe.matches(curTrim)) break
                if (curTrim.startsWith(">") || bulletRe.matches(cur) || numberedRe.matches(cur)) break
                if (cur.contains('|') && i + 1 < lines.size && tableSepRe.matches(lines[i + 1])) break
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
        val trimmed = raw.trim().removePrefix("|").removeSuffix("|")
        return trimmed.split('|').map { it.trim() }
    }

    fun parseInlines(text: String): List<MdInline> {
        if (text.isEmpty()) return emptyList()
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

            // Link [label](url)
            if (ch == '[') {
                val closeBracket = text.indexOf(']', i + 1)
                if (closeBracket > i + 1 && closeBracket + 1 < n && text[closeBracket + 1] == '(') {
                    val closeParen = text.indexOf(')', closeBracket + 2)
                    if (closeParen > closeBracket + 2) {
                        val label = text.substring(i + 1, closeBracket)
                        val url = text.substring(closeBracket + 2, closeParen)
                        flushBuf()
                        out.add(MdInline.Link(label = label, url = url))
                        i = closeParen + 1
                        continue
                    }
                }
            }

            // Bold **...** or __...__
            if ((ch == '*' && i + 1 < n && text[i + 1] == '*') || (ch == '_' && i + 1 < n && text[i + 1] == '_')) {
                val delim = text.substring(i, i + 2)
                val end = text.indexOf(delim, i + 2)
                if (end > i + 2) {
                    flushBuf()
                    out.add(MdInline.Bold(text.substring(i + 2, end)))
                    i = end + 2
                    continue
                }
            }

            // Strikethrough ~~...~~
            if (ch == '~' && i + 1 < n && text[i + 1] == '~') {
                val end = text.indexOf("~~", i + 2)
                if (end > i + 2) {
                    flushBuf()
                    out.add(MdInline.Strike(text.substring(i + 2, end)))
                    i = end + 2
                    continue
                }
            }

            // Italic *...*
            if (ch == '*' && (i + 1 >= n || text[i + 1] != ' ')) {
                val end = text.indexOf('*', i + 1)
                if (end > i + 1 && text[end - 1] != ' ') {
                    flushBuf()
                    out.add(MdInline.Italic(text.substring(i + 1, end)))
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
