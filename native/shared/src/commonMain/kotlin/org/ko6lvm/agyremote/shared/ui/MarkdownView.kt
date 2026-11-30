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
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.HorizontalDivider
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
import androidx.compose.ui.text.font.FontFamily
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
import org.ko6lvm.agyremote.shared.ui.theme.AgyPalette
import org.ko6lvm.agyremote.shared.ui.theme.LocalAgyPalette

@Composable
fun MarkdownView(
    markdown: String,
    modifier: Modifier = Modifier,
    baseFontSize: TextUnit = 14.sp,
    onOpenFileLink: ((String) -> Unit)? = null,
) {
    val palette = LocalAgyPalette.current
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
                            3 -> 15.sp
                            else -> 14.sp
                        }
                        Text(
                            text = buildInlineAnnotated(block.inlines, palette),
                            fontSize = size,
                            fontWeight = FontWeight.Medium,
                            color = palette.textPrimary,
                            lineHeight = (size.value + 6f).sp,
                        )
                    }

                    is MdBlock.Paragraph -> {
                        InlineParagraphText(
                            inlines = block.inlines,
                            palette = palette,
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
                                    .background(palette.border)
                                    .padding(vertical = 2.dp),
                            )
                            Spacer(Modifier.width(10.dp))
                            Text(
                                text = buildInlineAnnotated(block.inlines, palette),
                                fontSize = baseFontSize,
                                color = palette.textSecondary,
                                lineHeight = 20.sp,
                            )
                        }
                    }

                    is MdBlock.BulletList -> {
                        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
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
                                        text = buildInlineAnnotated(item, palette),
                                        fontSize = baseFontSize,
                                        color = palette.textPrimary,
                                        lineHeight = 20.sp,
                                        modifier = Modifier.weight(1f),
                                    )
                                }
                            }
                        }
                    }

                    is MdBlock.NumberedList -> {
                        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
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
                                        text = buildInlineAnnotated(item, palette),
                                        fontSize = baseFontSize,
                                        color = palette.textPrimary,
                                        lineHeight = 20.sp,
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
                        MarkdownTable(block = block, palette = palette)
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
    fontSize: TextUnit,
    onOpenFileLink: ((String) -> Unit)?,
) {
    val firstLink = inlines.filterIsInstance<MdInline.Link>().firstOrNull()
    val annotated = remember(inlines, palette) { buildInlineAnnotated(inlines, palette) }
    Text(
        text = annotated,
        fontSize = fontSize,
        color = palette.textPrimary,
        lineHeight = 20.sp,
        modifier = if (firstLink != null) {
            Modifier.clickable {
                val url = firstLink.url
                if (url.startsWith("file://") && onOpenFileLink != null) {
                    onOpenFileLink(url)
                } else if (url.startsWith("http://") || url.startsWith("https://")) {
                    openExternalUrl(url)
                }
            }
        } else {
            Modifier
        },
    )
}

@Composable
private fun CodeFenceCard(
    language: String,
    code: String,
) {
    val palette = LocalAgyPalette.current
    var copied by remember(code) { mutableStateOf(false) }

    Surface(
        color = palette.bgCode,
        shape = RoundedCornerShape(8.dp),
        border = BorderStroke(1.dp, palette.borderSubtle),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(modifier = Modifier.fillMaxWidth()) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(palette.bgSidebar)
                    .padding(horizontal = 10.dp, vertical = 5.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text(
                    text = language.ifBlank { "code" },
                    fontSize = 11.sp,
                    fontFamily = FontFamily.Monospace,
                    color = palette.textMuted,
                )
                Text(
                    text = if (copied) "Copied" else "Copy",
                    fontSize = 11.sp,
                    color = if (copied) palette.green else palette.textSecondary,
                    modifier = Modifier
                        .clickable {
                            copyToClipboard(code)
                            copied = true
                        }
                        .padding(horizontal = 4.dp, vertical = 2.dp),
                )
            }
            HorizontalDivider(color = palette.borderSubtle)
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState())
                    .padding(10.dp),
            ) {
                Text(
                    text = code,
                    fontSize = 12.sp,
                    fontFamily = FontFamily.Monospace,
                    color = palette.textPrimary,
                    lineHeight = 17.sp,
                )
            }
        }
    }
}

@Composable
private fun MarkdownTable(
    block: MdBlock.Table,
    palette: AgyPalette,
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
                .border(1.dp, palette.border, RoundedCornerShape(8.dp)),
        ) {
            // Header row
            Row(modifier = Modifier.background(palette.bgSidebar)) {
                for (c in 0 until colCount) {
                    val cell = block.headers.getOrNull(c).orEmpty()
                    Box(
                        modifier = Modifier
                            .widthIn(min = 96.dp, max = 260.dp)
                            .padding(horizontal = 10.dp, vertical = 7.dp),
                    ) {
                        Text(
                            text = buildInlineAnnotated(cell, palette),
                            fontSize = 12.sp,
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
                                text = buildInlineAnnotated(cell, palette),
                                fontSize = 12.sp,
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

fun buildInlineAnnotated(inlines: List<MdInline>, palette: AgyPalette): AnnotatedString =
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
                        fontFamily = FontFamily.Monospace,
                        background = palette.bgCode,
                        color = palette.textPrimary,
                        fontSize = 12.sp,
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
