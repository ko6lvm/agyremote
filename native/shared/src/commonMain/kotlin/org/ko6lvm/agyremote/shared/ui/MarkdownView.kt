package org.ko6lvm.agyremote.shared.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.ko6lvm.agyremote.shared.copyToClipboard
import org.ko6lvm.agyremote.shared.markdown.MarkdownParser
import org.ko6lvm.agyremote.shared.markdown.MdBlock
import org.ko6lvm.agyremote.shared.markdown.MdInline
import org.ko6lvm.agyremote.shared.openExternalUrl
import org.ko6lvm.agyremote.shared.ui.components.AgyIcons
import org.ko6lvm.agyremote.shared.ui.theme.AgyFonts
import org.ko6lvm.agyremote.shared.ui.theme.AgyPalette
import org.ko6lvm.agyremote.shared.ui.theme.LocalAgyFonts
import org.ko6lvm.agyremote.shared.ui.theme.LocalAgyPalette

@Composable
fun MarkdownView(
    markdown: String,
    modifier: Modifier = Modifier,
    baseFontSize: TextUnit = 14.5.sp,
    onOpenFileLink: ((String) -> Unit)? = null,
) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    val blocks = remember(markdown) { MarkdownParser.parse(markdown) }
    if (blocks.isEmpty()) return

    SelectionContainer {
        Column(
            modifier = modifier.fillMaxWidth(),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            blocks.forEach { block ->
                when (block) {
                    is MdBlock.Heading -> {
                        val size = when (block.level) {
                            1 -> 19.sp
                            2 -> 17.sp
                            3 -> 15.5.sp
                            else -> 14.5.sp
                        }
                        Text(
                            text = buildInlineAnnotated(block.inlines, palette, fonts),
                            fontSize = size,
                            fontWeight = FontWeight.Medium,
                            color = palette.textPrimary,
                            lineHeight = (size.value + 6.5f).sp,
                        )
                    }

                    is MdBlock.Paragraph -> {
                        InlineParagraphText(
                            inlines = block.inlines,
                            palette = palette,
                            fonts = fonts,
                            fontSize = baseFontSize,
                            onOpenFileLink = onOpenFileLink,
                        )
                    }

                    is MdBlock.Blockquote -> {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(IntrinsicSize.Min),
                        ) {
                            Box(
                                modifier = Modifier
                                    .width(3.dp)
                                    .background(palette.borderStrong, RoundedCornerShape(2.dp))
                                    .padding(vertical = 2.dp),
                            )
                            Spacer(Modifier.width(10.dp))
                            Text(
                                text = buildInlineAnnotated(block.inlines, palette, fonts),
                                fontSize = baseFontSize,
                                color = palette.textSecondary,
                                lineHeight = 21.sp,
                                modifier = Modifier.weight(1f),
                            )
                        }
                    }

                    is MdBlock.BulletList -> {
                        Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
                            block.items.forEach { item ->
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    Text(
                                        text = "•",
                                        fontSize = baseFontSize,
                                        color = palette.textMuted,
                                    )
                                    Text(
                                        text = buildInlineAnnotated(item, palette, fonts),
                                        fontSize = baseFontSize,
                                        color = palette.textPrimary,
                                        lineHeight = 21.5.sp,
                                        modifier = Modifier.weight(1f),
                                    )
                                }
                            }
                        }
                    }

                    is MdBlock.NumberedList -> {
                        Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
                            block.items.forEachIndexed { idx, item ->
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    Text(
                                        text = "${block.start + idx}.",
                                        fontSize = baseFontSize,
                                        color = palette.textMuted,
                                    )
                                    Text(
                                        text = buildInlineAnnotated(item, palette, fonts),
                                        fontSize = baseFontSize,
                                        color = palette.textPrimary,
                                        lineHeight = 21.5.sp,
                                        modifier = Modifier.weight(1f),
                                    )
                                }
                            }
                        }
                    }

                    is MdBlock.CodeFence -> {
                        CodeFenceCard(language = block.language, code = block.code)
                    }

                    is MdBlock.Table -> {
                        MarkdownTable(block = block, palette = palette, fonts = fonts)
                    }

                    MdBlock.HorizontalRule -> {
                        HorizontalDivider(color = palette.borderSubtle)
                    }
                }
            }
        }
    }
}

@Composable
private fun InlineParagraphText(
    inlines: List<MdInline>,
    palette: AgyPalette,
    fonts: AgyFonts,
    fontSize: TextUnit,
    onOpenFileLink: ((String) -> Unit)?,
) {
    val firstLink = inlines.filterIsInstance<MdInline.Link>().firstOrNull()
    val annotated = remember(inlines, palette, fonts) { buildInlineAnnotated(inlines, palette, fonts) }
    Text(
        text = annotated,
        fontSize = fontSize,
        color = palette.textPrimary,
        lineHeight = 22.sp,
        modifier = if (firstLink != null) {
            Modifier.fillMaxWidth().clickable {
                val url = firstLink.url
                if (url.startsWith("file://") && onOpenFileLink != null) {
                    onOpenFileLink(url)
                } else if (url.startsWith("http://") || url.startsWith("https://")) {
                    openExternalUrl(url)
                }
            }
        } else {
            Modifier.fillMaxWidth()
        },
    )
}

@Composable
private fun CodeFenceCard(
    language: String,
    code: String,
) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    var copied by remember(code) { mutableStateOf(false) }

    Surface(
        color = palette.bgCode,
        shape = RoundedCornerShape(10.dp),
        border = BorderStroke(1.dp, palette.border),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(modifier = Modifier.fillMaxWidth()) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(palette.bgSidebar)
                    .padding(horizontal = 12.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text(
                    text = language.ifBlank { "code" },
                    fontSize = 11.5.sp,
                    fontFamily = fonts.mono,
                    color = palette.textMuted,
                )
                Row(
                    modifier = Modifier
                        .clickable {
                            copyToClipboard(code)
                            copied = true
                        }
                        .padding(horizontal = 4.dp, vertical = 2.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Icon(
                        imageVector = if (copied) AgyIcons.Check else AgyIcons.Copy,
                        contentDescription = "Copy code",
                        tint = if (copied) palette.green else palette.textSecondary,
                        modifier = Modifier.size(13.dp),
                    )
                    Text(
                        text = if (copied) "Copied" else "Copy",
                        fontSize = 11.5.sp,
                        color = if (copied) palette.green else palette.textSecondary,
                    )
                }
            }
            HorizontalDivider(color = palette.borderSubtle)
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState())
                    .padding(horizontal = 12.dp, vertical = 10.dp),
            ) {
                Text(
                    text = code,
                    fontSize = 12.5.sp,
                    fontFamily = fonts.mono,
                    color = palette.textPrimary,
                    lineHeight = 18.5.sp,
                )
            }
        }
    }
}

@Composable
private fun MarkdownTable(
    block: MdBlock.Table,
    palette: AgyPalette,
    fonts: AgyFonts,
) {
    val colCount = maxOf(block.headers.size, block.rows.maxOfOrNull { it.size } ?: 0)
    if (colCount == 0) return

    Box(
        modifier = Modifier
            .fillMaxWidth()
            .horizontalScroll(rememberScrollState()),
    ) {
        Column(
            modifier = Modifier
                .border(1.dp, palette.border, RoundedCornerShape(9.dp)),
        ) {
            Row(modifier = Modifier.background(palette.bgSidebar)) {
                for (c in 0 until colCount) {
                    val cell = block.headers.getOrNull(c).orEmpty()
                    Box(
                        modifier = Modifier
                            .widthIn(min = 96.dp, max = 260.dp)
                            .padding(horizontal = 10.dp, vertical = 7.dp),
                    ) {
                        Text(
                            text = buildInlineAnnotated(cell, palette, fonts),
                            fontSize = 12.5.sp,
                            fontWeight = FontWeight.Medium,
                            color = palette.textPrimary,
                        )
                    }
                }
            }
            HorizontalDivider(color = palette.border)
            block.rows.forEachIndexed { rIdx, row ->
                Row(
                    modifier = Modifier.background(
                        if (rIdx % 2 == 0) palette.bgSurface else palette.bgCanvas,
                    ),
                ) {
                    for (c in 0 until colCount) {
                        val cell = row.getOrNull(c).orEmpty()
                        Box(
                            modifier = Modifier
                                .widthIn(min = 96.dp, max = 260.dp)
                                .padding(horizontal = 10.dp, vertical = 6.dp),
                        ) {
                            Text(
                                text = buildInlineAnnotated(cell, palette, fonts),
                                fontSize = 12.5.sp,
                                color = palette.textPrimary,
                            )
                        }
                    }
                }
                if (rIdx < block.rows.lastIndex) {
                    HorizontalDivider(color = palette.borderSubtle)
                }
            }
        }
    }
}

fun buildInlineAnnotated(
    inlines: List<MdInline>,
    palette: AgyPalette,
    fonts: AgyFonts = AgyFonts(),
): AnnotatedString =
    buildAnnotatedString {
        for (node in inlines) {
            when (node) {
                is MdInline.Text -> append(node.value)
                is MdInline.Bold -> withStyle(SpanStyle(fontWeight = FontWeight.Medium)) {
                    append(node.value)
                }
                is MdInline.Italic -> withStyle(SpanStyle(fontStyle = FontStyle.Italic)) {
                    append(node.value)
                }
                is MdInline.Strike -> withStyle(SpanStyle(textDecoration = TextDecoration.LineThrough, color = palette.textMuted)) {
                    append(node.value)
                }
                is MdInline.Code -> withStyle(
                    SpanStyle(
                        fontFamily = fonts.mono,
                        background = palette.bgCode,
                        color = palette.textPrimary,
                        fontSize = 12.5.sp,
                    ),
                ) {
                    append(" ${node.value} ")
                }
                is MdInline.Link -> withStyle(
                    SpanStyle(
                        color = palette.blue,
                        textDecoration = TextDecoration.Underline,
                    ),
                ) {
                    append(node.label)
                }
            }
        }
    }
