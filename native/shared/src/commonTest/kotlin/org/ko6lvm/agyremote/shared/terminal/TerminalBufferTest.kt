package org.ko6lvm.agyremote.shared.terminal

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class TerminalBufferTest {
    @Test
    fun rendersTextSgrColorsAndCursorMoves() {
        val buf = TerminalBuffer(cols = 40, rows = 10)
        buf.write("\u001b[1;32mOK\u001b[0m \u001b[38;5;208m256\u001b[0m \u001b[38;2;10;20;30mRGB\u001b[0m")
        val row0 = buf.activeGrid[0]
        assertEquals('O', row0[0].ch)
        assertEquals(TermColor.Palette(2), row0[0].fg)
        assertTrue((row0[0].flags and TERM_FLAG_BOLD) != 0)

        assertEquals('2', row0[3].ch)
        assertEquals(TermColor.Palette(208), row0[3].fg)

        assertEquals('R', row0[7].ch)
        assertEquals(TermColor.Rgb(10, 20, 30), row0[7].fg)

        buf.write("\u001b[2;5HHi")
        assertEquals(1, buf.row)
        assertEquals(6, buf.col)
        assertEquals('H', buf.activeGrid[1][4].ch)
        assertEquals('i', buf.activeGrid[1][5].ch)
    }

    @Test
    fun tracksScrollbackAndAltScreenCleanly() {
        val buf = TerminalBuffer(cols = 20, rows = 5, maxScrollback = 50)
        for (i in 1..8) {
            buf.write("line-$i\r\n")
        }
        assertTrue(buf.scrollbackSize >= 3)
        assertTrue(buf.getPlainText().contains("line-1"))
        assertTrue(buf.getPlainText().contains("line-8"))

        // Enter alt screen (like vim/top)
        buf.write("\u001b[?1049hALT")
        assertTrue(buf.isAltScreen)
        assertEquals("ALT", buf.getPlainText())

        // Leave alt screen restores primary content
        buf.write("\u001b[?1049l")
        assertFalse(buf.isAltScreen)
        assertTrue(buf.getPlainText().contains("line-8"))
    }

    @Test
    fun parsesOscTitleAndEraseLine() {
        var capturedTitle = ""
        val buf = TerminalBuffer(cols = 30, rows = 5, onTitle = { capturedTitle = it })
        buf.write("\u001b]2;bash ~/agyremote\u0007hello world\r\u001b[5C\u001b[K")
        assertEquals("bash ~/agyremote", capturedTitle)
        assertEquals("hello", buf.getPlainText())
    }
}
