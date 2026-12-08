package org.ko6lvm.agyremote.shared.markdown

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class MathParserTest {
    @Test
    fun rejectsCurrencyShellVarsAndMidStreamUnclosedDelimiters() {
        assertNull(MathParser.tryReadInlineMath("Price is \$5 and \$10.", 9))
        assertNull(MathParser.tryReadInlineMath("Costs \$5–\$20 today.", 6))
        assertNull(MathParser.tryReadInlineMath("Export \$HOME/bin", 7))
        assertNull(MathParser.tryReadInlineMath("Eval \$(echo hi)", 5))
        assertNull(MathParser.tryReadInlineMath("Streaming \$x + ", 10))
        assertNull(MathParser.tryReadInlineMath("Escaped \\\$x$", 9))

        val ok = MathParser.tryReadInlineMath("Value is \$x_i + \\alpha^2\$!", 9)
        assertNotNull(ok)
        assertEquals("x_i + \\alpha^2", ok.tex)
    }

    @Test
    fun parsesDisplayDelimitersAndEnvironments() {
        val lines = listOf(
            "$$",
            "a^2 + b^2 = c^2",
            "$$",
            "\\[ x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a} \\]",
            "\\begin{align*}",
            "y &= mx + b",
            "\\end{align*}",
        )
        val m1 = MathParser.matchDisplayMathBlock(lines, 0)
        assertNotNull(m1)
        assertEquals(3, m1.nextIdx)
        assertEquals("a^2 + b^2 = c^2", m1.tex)

        val m2 = MathParser.matchDisplayMathBlock(lines, 3)
        assertNotNull(m2)
        assertEquals(4, m2.nextIdx)

        val m3 = MathParser.matchDisplayMathBlock(lines, 4)
        assertNotNull(m3)
        assertEquals(7, m3.nextIdx)
    }

    @Test
    fun buildsStructuredAstAndProtectsAgainstDeepRecursion() {
        val fracAst = assertIs<MathNode.Fraction>(MathParser.parseLatexToAst("\\frac{x + 1}{2}"))
        assertTrue(fracAst.showBar)

        val sqrtAst = assertIs<MathNode.Sqrt>(MathParser.parseLatexToAst("\\sqrt[3]{x^2 + 1}"))
        assertNotNull(sqrtAst.index)

        val bareSum = assertIs<MathNode.Script>(MathParser.parseLatexToAst("\\sum_{i=1}^{n}"))
        assertTrue(bareSum.movableLimits)
        val sumRow = assertIs<MathNode.Row>(MathParser.parseLatexToAst("\\sum_{i=1}^{n} x_i"))
        val sumAst = assertIs<MathNode.Script>(sumRow.children[0])
        assertTrue(sumAst.movableLimits)
        assertNotNull(sumAst.sub)
        assertNotNull(sumAst.sup)

        val matrixAst = assertIs<MathNode.Matrix>(MathParser.parseLatexToAst("\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}"))
        assertEquals("(", matrixAst.leftDelim)
        assertEquals(")", matrixAst.rightDelim)
        assertEquals(2, matrixAst.rows.size)

        val bbAst = assertIs<MathNode.Styled>(MathParser.parseLatexToAst("\\mathbb{R}"))
        val bbIdent = assertIs<MathNode.Identifier>(bbAst.body)
        assertEquals("\u211D", bbIdent.text)

        // Nesting beyond MAX_PARSE_DEPTH degrades cleanly to Fallback without throwing
        val deep = "{".repeat(80) + "x" + "}".repeat(80)
        val fb = MathParser.parseLatexToAst(deep)
        assertIs<MathNode.Fallback>(fb)
        assertEquals(deep, fb.raw)
    }
}
