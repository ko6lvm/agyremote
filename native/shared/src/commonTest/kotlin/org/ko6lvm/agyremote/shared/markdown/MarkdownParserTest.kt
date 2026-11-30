package org.ko6lvm.agyremote.shared.markdown

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertTrue

class MarkdownParserTest {
    @Test
    fun parsesHeadingsListsTablesAndCodeFences() {
        val md = """
            # Release Notes

            Here is **bold**, *italic*, ~~old~~, `inline()`, and [docs](https://agy.ko6lvm.org).

            - Item one
            - Item two

            1. First
            2. Second

            | Tool | Status |
            | --- | --- |
            | KMP | OK |
            | CI | Green |

            ```kotlin
            fun main() = println("hi")
            ```
        """.trimIndent()

        val blocks = MarkdownParser.parse(md)
        assertIs<MdBlock.Heading>(blocks[0])
        assertEquals(1, (blocks[0] as MdBlock.Heading).level)

        val para = assertIs<MdBlock.Paragraph>(blocks[1])
        assertTrue(para.inlines.any { it is MdInline.Bold && it.value == "bold" })
        assertTrue(para.inlines.any { it is MdInline.Italic && it.value == "italic" })
        assertTrue(para.inlines.any { it is MdInline.Strike && it.value == "old" })
        assertTrue(para.inlines.any { it is MdInline.Code && it.value == "inline()" })
        assertTrue(para.inlines.any { it is MdInline.Link && it.label == "docs" && it.url == "https://agy.ko6lvm.org" })

        val bullets = assertIs<MdBlock.BulletList>(blocks[2])
        assertEquals(2, bullets.items.size)

        val numbered = assertIs<MdBlock.NumberedList>(blocks[3])
        assertEquals(1, numbered.start)
        assertEquals(2, numbered.items.size)

        val table = assertIs<MdBlock.Table>(blocks[4])
        assertEquals(2, table.headers.size)
        assertEquals(2, table.rows.size)

        val code = assertIs<MdBlock.CodeFence>(blocks[5])
        assertEquals("kotlin", code.language)
        assertEquals("""fun main() = println("hi")""", code.code)
    }

    @Test
    fun handlesUnclosedStreamingDelimitersWithoutStalling() {
        val partial = "| Col A | Col B\n| - |\nUnclosed **bold and `code and [link\u2028```bash\necho 1"
        val blocks = MarkdownParser.parse(partial)
        assertTrue(blocks.isNotEmpty())
        assertTrue(blocks.any { it is MdBlock.CodeFence })
    }
}
