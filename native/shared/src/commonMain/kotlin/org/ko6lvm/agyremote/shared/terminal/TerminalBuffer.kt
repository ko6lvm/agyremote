package org.ko6lvm.agyremote.shared.terminal

import kotlin.math.max
import kotlin.math.min

const val TERM_FLAG_BOLD = 1
const val TERM_FLAG_DIM = 2
const val TERM_FLAG_ITALIC = 4
const val TERM_FLAG_UNDERLINE = 8
const val TERM_FLAG_INVERSE = 16
const val TERM_FLAG_STRIKE = 32

/**
 * Color representation for terminal cells:
 * - Default: use theme foreground/background
 * - Palette(index 0..255)
 * - Rgb(r, g, b)
 */
sealed class TermColor {
    data object Default : TermColor()
    data class Palette(val index: Int) : TermColor()
    data class Rgb(val r: Int, val g: Int, val b: Int) : TermColor()
}

data class TermCell(
    var ch: Char = ' ',
    var fg: TermColor = TermColor.Default,
    var bg: TermColor = TermColor.Default,
    var flags: Int = 0,
) {
    fun reset(fillBg: TermColor = TermColor.Default) {
        ch = ' '
        fg = TermColor.Default
        bg = fillBg
        flags = 0
    }

    fun copyCell(): TermCell = TermCell(ch, fg, bg, flags)
}

/**
 * Pure Kotlin VT100/xterm screen buffer for AgyRemote `/ws/terminal`.
 * Supports primary + alternate screen buffers, scrollback, CSI/ESC/OSC sequences,
 * 16/256/truecolor SGR, DECCKM app cursor keys, DECTCEM cursor visibility, and scroll regions.
 */
class TerminalBuffer(
    cols: Int = 100,
    rows: Int = 30,
    private val maxScrollback: Int = 1500,
    var onTitle: ((String) -> Unit)? = null,
    var onReply: ((String) -> Unit)? = null,
) {
    var cols: Int = cols.coerceIn(20, 240)
        private set
    var rows: Int = rows.coerceIn(5, 120)
        private set

    private var primaryGrid: MutableList<Array<TermCell>> = mutableListOf()
    private var altGrid: MutableList<Array<TermCell>>? = null
    var isAltScreen: Boolean = false
        private set

    private val scrollbackLines = ArrayDeque<Array<TermCell>>()

    var row: Int = 0
        private set
    var col: Int = 0
        private set
    private var pendingWrap: Boolean = false
    private var scrollTop: Int = 0
    private var scrollBottom: Int = this.rows - 1

    private var fg: TermColor = TermColor.Default
    private var bg: TermColor = TermColor.Default
    private var flags: Int = 0

    var autoWrap: Boolean = true
        private set
    var cursorVisible: Boolean = true
        private set
    var appCursorKeys: Boolean = false
        private set
    var bracketedPaste: Boolean = false
        private set
    var title: String = ""
        private set

    private data class SavedCursor(
        val row: Int,
        val col: Int,
        val fg: TermColor,
        val bg: TermColor,
        val flags: Int,
        val autoWrap: Boolean,
    )

    private var savedCursor = SavedCursor(0, 0, TermColor.Default, TermColor.Default, 0, true)
    private var savedPrimaryState: SavedCursor? = null

    private enum class ParseState { Normal, Esc, Csi, Osc, OscEsc, EscCharset }

    private var state = ParseState.Normal
    private val escBuf = StringBuilder()
    private val oscBuf = StringBuilder()

    init {
        reset()
    }

    val activeGrid: List<Array<TermCell>>
        get() = if (isAltScreen && altGrid != null) altGrid!! else primaryGrid

    val scrollbackSize: Int
        get() = if (isAltScreen) 0 else scrollbackLines.size

    fun reset() {
        primaryGrid = MutableList(rows) { blankRow() }
        altGrid = null
        isAltScreen = false
        scrollbackLines.clear()
        row = 0
        col = 0
        pendingWrap = false
        scrollTop = 0
        scrollBottom = rows - 1
        fg = TermColor.Default
        bg = TermColor.Default
        flags = 0
        autoWrap = true
        cursorVisible = true
        appCursorKeys = false
        bracketedPaste = false
        title = ""
        savedCursor = SavedCursor(0, 0, TermColor.Default, TermColor.Default, 0, true)
        savedPrimaryState = null
        state = ParseState.Normal
        escBuf.clear()
        oscBuf.clear()
    }

    fun clearScrollback() {
        scrollbackLines.clear()
    }

    fun resize(newCols: Int, newRows: Int) {
        val c = newCols.coerceIn(20, 240)
        val r = newRows.coerceIn(5, 120)
        if (c == cols && r == rows) return
        primaryGrid = resizeGrid(primaryGrid, c, r)
        altGrid = altGrid?.let { resizeGrid(it, c, r) }
        cols = c
        rows = r
        scrollTop = 0
        scrollBottom = rows - 1
        row = row.coerceIn(0, rows - 1)
        col = col.coerceIn(0, cols - 1)
        pendingWrap = false
    }

    private fun resizeGrid(grid: MutableList<Array<TermCell>>, newCols: Int, newRows: Int): MutableList<Array<TermCell>> {
        val out = MutableList(newRows) { rIdx ->
            val src = grid.getOrNull(rIdx)
            Array(newCols) { cIdx ->
                src?.getOrNull(cIdx)?.copyCell() ?: TermCell()
            }
        }
        return out
    }

    private fun blankRow(fillBg: Boolean = false): Array<TermCell> =
        Array(cols) { TermCell(ch = ' ', fg = TermColor.Default, bg = if (fillBg) bg else TermColor.Default, flags = 0) }

    private fun gridMut(): MutableList<Array<TermCell>> =
        if (isAltScreen && altGrid != null) altGrid!! else primaryGrid

    private fun saveCursor() {
        savedCursor = SavedCursor(row, col, fg, bg, flags, autoWrap)
    }

    private fun restoreCursor() {
        row = savedCursor.row.coerceIn(0, rows - 1)
        col = savedCursor.col.coerceIn(0, cols - 1)
        fg = savedCursor.fg
        bg = savedCursor.bg
        flags = savedCursor.flags
        autoWrap = savedCursor.autoWrap
        pendingWrap = false
    }

    private fun enterAltScreen(save: Boolean, clear: Boolean) {
        if (isAltScreen) return
        if (save) {
            savedPrimaryState = SavedCursor(row, col, fg, bg, flags, autoWrap)
        }
        altGrid = MutableList(rows) { blankRow() }
        isAltScreen = true
        if (clear) {
            row = 0
            col = 0
            pendingWrap = false
            scrollTop = 0
            scrollBottom = rows - 1
        }
    }

    private fun leaveAltScreen(restore: Boolean) {
        if (!isAltScreen) return
        isAltScreen = false
        altGrid = null
        scrollTop = 0
        scrollBottom = rows - 1
        if (restore) {
            savedPrimaryState?.let { s ->
                row = s.row.coerceIn(0, rows - 1)
                col = s.col.coerceIn(0, cols - 1)
                fg = s.fg
                bg = s.bg
                flags = s.flags
                autoWrap = s.autoWrap
            }
        }
        pendingWrap = false
    }

    fun write(data: String) {
        for (ch in data) {
            processChar(ch)
        }
    }

    private fun processChar(ch: Char) {
        when (state) {
            ParseState.Normal -> handleNormal(ch)
            ParseState.Esc -> handleEsc(ch)
            ParseState.EscCharset -> state = ParseState.Normal
            ParseState.Csi -> handleCsi(ch)
            ParseState.Osc -> handleOsc(ch)
            ParseState.OscEsc -> {
                if (ch == '\\') {
                    finishOsc()
                }
                state = ParseState.Normal
            }
        }
    }

    private fun handleNormal(ch: Char) {
        when (ch) {
            '\u001b' -> {
                state = ParseState.Esc
                escBuf.clear()
            }
            '\r' -> {
                col = 0
                pendingWrap = false
            }
            '\n', '\u000b', '\u000c' -> lineFeed()
            '\b' -> {
                if (pendingWrap) {
                    pendingWrap = false
                } else if (col > 0) {
                    col -= 1
                }
            }
            '\t' -> {
                pendingWrap = false
                val nextTab = ((col / 8) + 1) * 8
                col = min(cols - 1, nextTab)
            }
            '\u0007', '\u0000' -> Unit
            else -> {
                if (ch.code >= 0x20) {
                    putChar(ch)
                }
            }
        }
    }

    private fun putChar(ch: Char) {
        if (pendingWrap) {
            if (autoWrap) {
                col = 0
                lineFeed()
            }
            pendingWrap = false
        }
        val g = gridMut()
        val cell = g[row][col]
        cell.ch = ch
        cell.fg = fg
        cell.bg = bg
        cell.flags = flags
        if (col >= cols - 1) {
            if (autoWrap) pendingWrap = true
        } else {
            col += 1
        }
    }

    private fun lineFeed() {
        pendingWrap = false
        if (row == scrollBottom) {
            scrollUp(1)
        } else if (row < rows - 1) {
            row += 1
        }
    }

    private fun reverseIndex() {
        pendingWrap = false
        if (row == scrollTop) {
            scrollDown(1)
        } else if (row > 0) {
            row -= 1
        }
    }

    private fun scrollUp(count: Int) {
        val g = gridMut()
        val n = count.coerceIn(1, scrollBottom - scrollTop + 1)
        repeat(n) {
            val removed = g.removeAt(scrollTop)
            if (!isAltScreen && scrollTop == 0 && scrollBottom == rows - 1) {
                scrollbackLines.addLast(removed)
                while (scrollbackLines.size > maxScrollback) {
                    scrollbackLines.removeFirst()
                }
            }
            g.add(scrollBottom, blankRow(fillBg = true))
        }
    }

    private fun scrollDown(count: Int) {
        val g = gridMut()
        val n = count.coerceIn(1, scrollBottom - scrollTop + 1)
        repeat(n) {
            g.removeAt(scrollBottom)
            g.add(scrollTop, blankRow(fillBg = true))
        }
    }

    private fun handleEsc(ch: Char) {
        when (ch) {
            '[' -> {
                state = ParseState.Csi
                escBuf.clear()
            }
            ']' -> {
                state = ParseState.Osc
                oscBuf.clear()
            }
            '(', ')', '*', '+' -> state = ParseState.EscCharset
            '7' -> {
                saveCursor()
                state = ParseState.Normal
            }
            '8' -> {
                restoreCursor()
                state = ParseState.Normal
            }
            'D' -> {
                lineFeed()
                state = ParseState.Normal
            }
            'E' -> {
                col = 0
                lineFeed()
                state = ParseState.Normal
            }
            'M' -> {
                reverseIndex()
                state = ParseState.Normal
            }
            'c' -> {
                reset()
                state = ParseState.Normal
            }
            else -> state = ParseState.Normal
        }
    }

    private fun handleOsc(ch: Char) {
        when (ch) {
            '\u0007' -> {
                finishOsc()
                state = ParseState.Normal
            }
            '\u001b' -> state = ParseState.OscEsc
            else -> {
                if (oscBuf.length < 4096) oscBuf.append(ch)
            }
        }
    }

    private fun finishOsc() {
        val raw = oscBuf.toString()
        val sep = raw.indexOf(';')
        if (sep > 0) {
            val code = raw.substring(0, sep)
            val payload = raw.substring(sep + 1)
            if (code == "0" || code == "2") {
                title = payload
                onTitle?.invoke(payload)
            }
        }
        oscBuf.clear()
    }

    private fun handleCsi(ch: Char) {
        if (ch.code in 0x40..0x7E) {
            dispatchCsi(escBuf.toString(), ch)
            escBuf.clear()
            state = ParseState.Normal
        } else if (escBuf.length < 128) {
            escBuf.append(ch)
        }
    }

    private fun dispatchCsi(rawParams: String, finalChar: Char) {
        val isPrivate = rawParams.startsWith("?")
        val clean = if (isPrivate || rawParams.startsWith(">") || rawParams.startsWith("!")) {
            rawParams.substring(1)
        } else {
            rawParams
        }
        val params = if (clean.isEmpty()) emptyList() else clean.split(';').map { it.toIntOrNull() ?: 0 }
        fun p(idx: Int, default: Int): Int = params.getOrNull(idx)?.takeIf { it > 0 } ?: default
        fun pZero(idx: Int, default: Int): Int = params.getOrNull(idx) ?: default

        if (isPrivate) {
            when (finalChar) {
                'h', 'l' -> {
                    val enable = finalChar == 'h'
                    for (code in params) {
                        when (code) {
                            1 -> appCursorKeys = enable
                            7 -> autoWrap = enable
                            25 -> cursorVisible = enable
                            47, 1047 -> if (enable) enterAltScreen(save = false, clear = true) else leaveAltScreen(restore = false)
                            1049 -> if (enable) enterAltScreen(save = true, clear = true) else leaveAltScreen(restore = true)
                            2004 -> bracketedPaste = enable
                        }
                    }
                }
            }
            return
        }

        val g = gridMut()
        when (finalChar) {
            'A' -> {
                row = max(scrollTop, row - p(0, 1))
                pendingWrap = false
            }
            'B', 'e' -> {
                row = min(scrollBottom, row + p(0, 1))
                pendingWrap = false
            }
            'C', 'a' -> {
                col = min(cols - 1, col + p(0, 1))
                pendingWrap = false
            }
            'D' -> {
                col = max(0, col - p(0, 1))
                pendingWrap = false
            }
            'E' -> {
                row = min(scrollBottom, row + p(0, 1))
                col = 0
                pendingWrap = false
            }
            'F' -> {
                row = max(scrollTop, row - p(0, 1))
                col = 0
                pendingWrap = false
            }
            'G', '`' -> {
                col = (p(0, 1) - 1).coerceIn(0, cols - 1)
                pendingWrap = false
            }
            'H', 'f' -> {
                row = (p(0, 1) - 1).coerceIn(0, rows - 1)
                col = (p(1, 1) - 1).coerceIn(0, cols - 1)
                pendingWrap = false
            }
            'd' -> {
                row = (p(0, 1) - 1).coerceIn(0, rows - 1)
                pendingWrap = false
            }
            'J' -> {
                when (pZero(0, 0)) {
                    0 -> {
                        for (c in col until cols) g[row][c].reset(bg)
                        for (r in row + 1 until rows) g[r] = blankRow(fillBg = true)
                    }
                    1 -> {
                        for (r in 0 until row) g[r] = blankRow(fillBg = true)
                        for (c in 0..col) g[row][c].reset(bg)
                    }
                    2, 3 -> {
                        for (r in 0 until rows) g[r] = blankRow(fillBg = true)
                        if (pZero(0, 0) == 3) scrollbackLines.clear()
                    }
                }
            }
            'K' -> {
                when (pZero(0, 0)) {
                    0 -> for (c in col until cols) g[row][c].reset(bg)
                    1 -> for (c in 0..col) g[row][c].reset(bg)
                    2 -> g[row] = blankRow(fillBg = true)
                }
            }
            'L' -> {
                if (row in scrollTop..scrollBottom) {
                    val n = p(0, 1).coerceAtMost(scrollBottom - row + 1)
                    repeat(n) {
                        g.removeAt(scrollBottom)
                        g.add(row, blankRow(fillBg = true))
                    }
                }
            }
            'M' -> {
                if (row in scrollTop..scrollBottom) {
                    val n = p(0, 1).coerceAtMost(scrollBottom - row + 1)
                    repeat(n) {
                        g.removeAt(row)
                        g.add(scrollBottom, blankRow(fillBg = true))
                    }
                }
            }
            'P' -> {
                val n = p(0, 1).coerceAtMost(cols - col)
                val line = g[row]
                for (c in col until cols - n) {
                    line[c] = line[c + n]
                }
                for (c in cols - n until cols) {
                    line[c] = TermCell(bg = bg)
                }
            }
            '@' -> {
                val n = p(0, 1).coerceAtMost(cols - col)
                val line = g[row]
                for (c in cols - 1 downTo col + n) {
                    line[c] = line[c - n]
                }
                for (c in col until col + n) {
                    line[c] = TermCell(bg = bg)
                }
            }
            'X' -> {
                val n = p(0, 1).coerceAtMost(cols - col)
                for (c in col until col + n) g[row][c].reset(bg)
            }
            'S' -> scrollUp(p(0, 1))
            'T' -> scrollDown(p(0, 1))
            'r' -> {
                val top = (p(0, 1) - 1).coerceIn(0, rows - 1)
                val bot = (p(1, rows) - 1).coerceIn(0, rows - 1)
                if (top < bot) {
                    scrollTop = top
                    scrollBottom = bot
                    row = 0
                    col = 0
                    pendingWrap = false
                }
            }
            's' -> saveCursor()
            'u' -> restoreCursor()
            'n' -> {
                if (pZero(0, 0) == 6) {
                    onReply?.invoke("\u001b[${row + 1};${col + 1}R")
                }
            }
            'm' -> applySgr(if (params.isEmpty()) listOf(0) else params)
        }
    }

    private fun applySgr(params: List<Int>) {
        var i = 0
        while (i < params.size) {
            when (val code = params[i]) {
                0 -> {
                    fg = TermColor.Default
                    bg = TermColor.Default
                    flags = 0
                }
                1 -> flags = flags or TERM_FLAG_BOLD
                2 -> flags = flags or TERM_FLAG_DIM
                3 -> flags = flags or TERM_FLAG_ITALIC
                4 -> flags = flags or TERM_FLAG_UNDERLINE
                7 -> flags = flags or TERM_FLAG_INVERSE
                9 -> flags = flags or TERM_FLAG_STRIKE
                22 -> flags = flags and (TERM_FLAG_BOLD or TERM_FLAG_DIM).inv()
                23 -> flags = flags and TERM_FLAG_ITALIC.inv()
                24 -> flags = flags and TERM_FLAG_UNDERLINE.inv()
                27 -> flags = flags and TERM_FLAG_INVERSE.inv()
                29 -> flags = flags and TERM_FLAG_STRIKE.inv()
                in 30..37 -> fg = TermColor.Palette(code - 30)
                39 -> fg = TermColor.Default
                in 40..47 -> bg = TermColor.Palette(code - 40)
                49 -> bg = TermColor.Default
                in 90..97 -> fg = TermColor.Palette(code - 90 + 8)
                in 100..107 -> bg = TermColor.Palette(code - 100 + 8)
                38, 48 -> {
                    val isFg = code == 38
                    val mode = params.getOrNull(i + 1)
                    if (mode == 5 && i + 2 < params.size) {
                        val color = TermColor.Palette(params[i + 2].coerceIn(0, 255))
                        if (isFg) fg = color else bg = color
                        i += 2
                    } else if (mode == 2 && i + 4 < params.size) {
                        val color = TermColor.Rgb(
                            params[i + 2].coerceIn(0, 255),
                            params[i + 3].coerceIn(0, 255),
                            params[i + 4].coerceIn(0, 255),
                        )
                        if (isFg) fg = color else bg = color
                        i += 4
                    }
                }
            }
            i += 1
        }
    }

    /** Returns a snapshot of visible rows plus scrollback lines for UI rendering. */
    fun getVisibleLines(scrollOffsetFromBottom: Int = 0): List<Array<TermCell>> {
        if (isAltScreen) {
            return activeGrid.map { rowCells -> Array(rowCells.size) { rowCells[it].copyCell() } }
        }
        val sb = scrollbackLines.toList()
        val combined = sb + primaryGrid
        val maxOffset = max(0, combined.size - rows)
        val clamped = scrollOffsetFromBottom.coerceIn(0, maxOffset)
        val start = max(0, combined.size - rows - clamped)
        val end = min(combined.size, start + rows)
        return combined.subList(start, end).map { rowCells -> Array(rowCells.size) { rowCells[it].copyCell() } }
    }

    /** Extracts plain text across scrollback + active screen for Copy functionality. */
    fun getPlainText(): String {
        val sb = StringBuilder()
        val lines = if (isAltScreen) activeGrid else scrollbackLines.toList() + primaryGrid
        lines.forEachIndexed { idx, line ->
            val str = buildString(line.size) {
                for (cell in line) append(cell.ch)
            }.trimEnd()
            if (idx > 0) sb.append('\n')
            sb.append(str)
        }
        return sb.toString().trimEnd()
    }
}
