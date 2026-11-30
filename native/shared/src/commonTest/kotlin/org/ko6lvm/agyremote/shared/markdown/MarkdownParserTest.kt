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

    @Test
    fun parsesFileLinksInsideBoldListsAndTablesWithEscapedPipes() {
        val md = """
            See **[MarkdownView.kt](file:///home/user/MarkdownView.kt#L10-L25)** and [`server.js`](server.js#L42).

            - Check [`AgyTheme.kt`](file:///home/user/AgyTheme.kt#L1-L20)

            | File | Rule | Notes |
            | - | - | - |
            | [app.js](file:///home/user/app.js#L7005) | `a | b` | foo \| bar |
        """.trimIndent()

        val blocks = MarkdownParser.parse(md)
        val para = assertIs<MdBlock.Paragraph>(blocks[0])
        val bold = assertIs<MdInline.Bold>(para.inlines.first { it is MdInline.Bold })
        val nestedLink = assertIs<MdInline.Link>(bold.children.single())
        assertEquals("MarkdownView.kt", nestedLink.label)
        assertEquals("file:///home/user/MarkdownView.kt#L10-L25", nestedLink.url)
        assertEquals(10..25, MarkdownParser.parseFileLinkLines(nestedLink.url))

        val relLink = para.inlines.filterIsInstance<MdInline.Link>().single()
        assertEquals("`server.js`", relLink.label)
        assertEquals(42..42, MarkdownParser.parseFileLinkLines(relLink.url))

        val list = assertIs<MdBlock.BulletList>(blocks[1])
        assertTrue(list.items[0].any { it is MdInline.Link && it.url == "file:///home/user/AgyTheme.kt#L1-L20" })

        val table = assertIs<MdBlock.Table>(blocks[2])
        assertEquals(3, table.headers.size)
        assertEquals(1, table.rows.size)
        assertEquals(3, table.rows[0].size)
        assertTrue(table.rows[0][0].any { it is MdInline.Link && it.label == "app.js" })
        assertTrue(table.rows[0][1].any { it is MdInline.Code && it.value == "a | b" })
        assertTrue(table.rows[0][2].any { it is MdInline.Text && it.value == "foo | bar" })
    }

    @Test
    fun parsesNestedBulletsAndTaskCheckboxes() {
        val md = """
            - [x] Done task
              - [ ] Nested todo
                - Plain deep bullet
        """.trimIndent()
        val blocks = MarkdownParser.parse(md)
        val list = assertIs<MdBlock.BulletList>(blocks.single())
        assertEquals(3, list.structuredItems.size)
        assertEquals(true, list.structuredItems[0].checked)
        assertEquals(0, list.structuredItems[0].indent)
        assertEquals(false, list.structuredItems[1].checked)
        assertEquals(1, list.structuredItems[1].indent)
        assertEquals(null, list.structuredItems[2].checked)
        assertEquals(2, list.structuredItems[2].indent)
    }
}
