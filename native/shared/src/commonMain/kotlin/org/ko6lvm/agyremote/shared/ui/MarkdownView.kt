package org.ko6lvm.agyremote.shared.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import org.ko6lvm.agyremote.shared.copyToClipboard
import org.ko6lvm.agyremote.shared.markdown.MarkdownParser
import org.ko6lvm.agyremote.shared.markdown.MdBlock
import org.ko6lvm.agyremote.shared.markdown.MdInline
import org.ko6lvm.agyremote.shared.openExternalUrl
import org.ko6lvm.agyremote.shared.ui.components.AgyIconButton
import org.ko6lvm.agyremote.shared.ui.components.AgyIcons
import org.ko6lvm.agyremote.shared.ui.components.AgySegmentedControl
import org.ko6lvm.agyremote.shared.ui.components.AnimatedDialogContent
import org.ko6lvm.agyremote.shared.ui.theme.AgyFonts
import org.ko6lvm.agyremote.shared.ui.theme.AgyPalette
import org.ko6lvm.agyremote.shared.ui.theme.LocalAgyFonts
import org.ko6lvm.agyremote.shared.ui.theme.LocalAgyPalette

val LocalWorkspaceImageLoader = staticCompositionLocalOf<(suspend (url: String, source: String?) -> ImageBitmap?)?> { null }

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

    val linkHandler: (String) -> Unit = remember(onOpenFileLink) {
        { url ->
            val trimmed = url.trim()
            when {
                trimmed.startsWith("http://", ignoreCase = true) ||
                    trimmed.startsWith("https://", ignoreCase = true) -> openExternalUrl(trimmed)
                trimmed.startsWith("javascript:", ignoreCase = true) ||
                    trimmed.startsWith("data:", ignoreCase = true) -> Unit
                else -> onOpenFileLink?.invoke(trimmed)
            }
        }
    }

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
                            text = buildInlineAnnotated(block.inlines, palette, fonts, linkHandler, size),
                            fontSize = size,
                            fontWeight = FontWeight.Medium,
                            color = palette.textPrimary,
                            lineHeight = (size.value + 6.5f).sp,
                        )
                    }

                    is MdBlock.Paragraph -> {
                        if (block.inlines.any { it is MdInline.Image }) {
                            val runBuf = mutableListOf<MdInline>()
                            @Composable
                            fun flushRun() {
                                if (runBuf.isNotEmpty()) {
                                    Text(
                                        text = buildInlineAnnotated(runBuf.toList(), palette, fonts, linkHandler, baseFontSize),
                                        fontSize = baseFontSize,
                                        color = palette.textPrimary,
                                        lineHeight = 22.sp,
                                        modifier = Modifier.fillMaxWidth(),
                                    )
                                    runBuf.clear()
                                }
                            }
                            for (node in block.inlines) {
                                if (node is MdInline.Image) {
                                    flushRun()
                                    WorkspaceImageCard(alt = node.alt, url = node.url, onOpenFallback = linkHandler)
                                } else {
                                    runBuf.add(node)
                                }
                            }
                            flushRun()
                        } else {
                            Text(
                                text = buildInlineAnnotated(block.inlines, palette, fonts, linkHandler, baseFontSize),
                                fontSize = baseFontSize,
                                color = palette.textPrimary,
                                lineHeight = 22.sp,
                                modifier = Modifier.fillMaxWidth(),
                            )
                        }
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
                                    .fillMaxHeight()
                                    .background(palette.borderStrong, RoundedCornerShape(2.dp)),
                            )
                            Spacer(Modifier.width(10.dp))
                            Text(
                                text = buildInlineAnnotated(block.inlines, palette, fonts, linkHandler, baseFontSize),
                                fontSize = baseFontSize,
                                color = palette.textSecondary,
                                lineHeight = 21.sp,
                                modifier = Modifier.weight(1f),
                            )
                        }
                    }

                    is MdBlock.BulletList -> {
                        Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
                            block.structuredItems.forEach { item ->
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .padding(start = (item.indent * 16).dp),
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    when (item.checked) {
                                        true -> Text("☑", fontSize = baseFontSize, color = palette.green)
                                        false -> Text("☐", fontSize = baseFontSize, color = palette.textMuted)
                                        null -> Text(
                                            text = if (item.indent > 0) "◦" else "•",
                                            fontSize = baseFontSize,
                                            color = palette.textMuted,
                                        )
                                    }
                                    Text(
                                        text = buildInlineAnnotated(item.inlines, palette, fonts, linkHandler, baseFontSize),
                                        fontSize = baseFontSize,
                                        color = if (item.checked == true) palette.textSecondary else palette.textPrimary,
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
                                        text = buildInlineAnnotated(item, palette, fonts, linkHandler, baseFontSize),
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

                    is MdBlock.DisplayMath -> {
                        DisplayMathCard(tex = block.tex, baseFontSize = baseFontSize)
                    }

                    is MdBlock.Image -> {
                        WorkspaceImageCard(alt = block.alt, url = block.url, onOpenFallback = linkHandler)
                    }

                    is MdBlock.Table -> {
                        MarkdownTable(
                            block = block,
                            palette = palette,
                            fonts = fonts,
                            onLinkClick = linkHandler,
                        )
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

private fun plainInlineLength(inlines: List<MdInline>): Int = inlines.sumOf {
    when (it) {
        is MdInline.Text -> it.value.length
        is MdInline.Bold -> if (it.children.isNotEmpty()) plainInlineLength(it.children) else it.value.length
        is MdInline.Italic -> if (it.children.isNotEmpty()) plainInlineLength(it.children) else it.value.length
        is MdInline.Strike -> if (it.children.isNotEmpty()) plainInlineLength(it.children) else it.value.length
        is MdInline.Code -> it.value.length + 2
        is MdInline.Link -> it.label.trim().removeSurrounding("`").removeSurrounding("**").length
        is MdInline.InlineMath -> it.tex.length
        is MdInline.Image -> it.alt.ifBlank { it.url.substringAfterLast('/') }.length
    }
}

@Composable
fun WorkspaceImageCard(
    alt: String,
    url: String,
    explicitSource: String? = null,
    onOpenFallback: ((String) -> Unit)? = null,
    modifier: Modifier = Modifier,
) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    val loader = LocalWorkspaceImageLoader.current
    var bitmap by remember(url, explicitSource) { mutableStateOf<ImageBitmap?>(null) }
    var loading by remember(url, explicitSource) { mutableStateOf(false) }
    var attempted by remember(url, explicitSource) { mutableStateOf(false) }
    var showLightbox by remember(url) { mutableStateOf(false) }
    var zoom2x by remember(url) { mutableStateOf(false) }

    LaunchedEffect(url, explicitSource, loader) {
        if (loader == null) {
            bitmap = null
            loading = false
            attempted = true
            return@LaunchedEffect
        }
        loading = true
        bitmap = runCatching { loader(url, explicitSource) }.getOrNull()
        loading = false
        attempted = true
    }

    val bmp = bitmap
    val displayAlt = alt.ifBlank { url.substringAfterLast('/').substringAfterLast('\\').ifBlank { "Image" } }

    if (bmp != null) {
        Surface(
            color = palette.bgSurface,
            shape = RoundedCornerShape(10.dp),
            border = BorderStroke(1.dp, palette.border),
            modifier = modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(10.dp))
                .clickable { showLightbox = true },
        ) {
            Column(modifier = Modifier.padding(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Image(
                    bitmap = bmp,
                    contentDescription = displayAlt,
                    contentScale = ContentScale.Fit,
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(max = 360.dp)
                        .clip(RoundedCornerShape(7.dp)),
                )
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        text = displayAlt,
                        fontSize = 11.5.sp,
                        color = palette.textMuted,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f),
                    )
                    Text("Tap to zoom", fontSize = 11.sp, color = palette.textMuted)
                }
            }
        }

        if (showLightbox) {
            Dialog(
                onDismissRequest = { showLightbox = false },
                properties = DialogProperties(usePlatformDefaultWidth = false),
            ) {
                AnimatedDialogContent {
                    Surface(
                        color = palette.bgPopover,
                        shape = RoundedCornerShape(14.dp),
                        border = BorderStroke(1.dp, palette.border),
                        modifier = Modifier
                            .padding(16.dp)
                            .widthIn(max = 900.dp)
                            .fillMaxWidth(0.95f)
                            .fillMaxHeight(0.88f),
                    ) {
                        Column(modifier = Modifier.fillMaxSize().padding(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(
                                    text = displayAlt,
                                    fontSize = 13.sp,
                                    fontWeight = FontWeight.Medium,
                                    color = palette.textPrimary,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.weight(1f).padding(end = 8.dp),
                                )
                                AgySegmentedControl(
                                    options = listOf(false to "1x", true to "2x"),
                                    selected = zoom2x,
                                    onSelect = { zoom2x = it },
                                    fillWidth = false,
                                )
                                Spacer(Modifier.width(8.dp))
                                AgyIconButton(
                                    icon = AgyIcons.Copy,
                                    contentDescription = "Copy image path",
                                    size = 30.dp,
                                    iconSize = 14.dp,
                                    onClick = { copyToClipboard(url) },
                                )
                                AgyIconButton(
                                    icon = AgyIcons.Close,
                                    contentDescription = "Close preview",
                                    size = 30.dp,
                                    iconSize = 15.dp,
                                    onClick = { showLightbox = false },
                                )
                            }
                            HorizontalDivider(color = palette.borderSubtle)
                            BoxWithConstraints(
                                modifier = Modifier
                                    .weight(1f)
                                    .fillMaxWidth()
                                    .background(palette.bgCanvas, RoundedCornerShape(9.dp))
                                    .horizontalScroll(rememberScrollState())
                                    .verticalScroll(rememberScrollState()),
                                contentAlignment = Alignment.Center,
                            ) {
                                Image(
                                    bitmap = bmp,
                                    contentDescription = displayAlt,
                                    contentScale = ContentScale.Fit,
                                    modifier = if (zoom2x) {
                                        Modifier.width(maxWidth * 2f).padding(12.dp)
                                    } else {
                                        Modifier.fillMaxWidth().padding(8.dp)
                                    },
                                )
                            }
                        }
                    }
                }
            }
        }
    } else if (loading || !attempted) {
        Surface(
            color = palette.bgSidebar,
            shape = RoundedCornerShape(8.dp),
            border = BorderStroke(1.dp, palette.borderSubtle),
            modifier = modifier,
        ) {
            Row(
                modifier = Modifier.padding(horizontal = 10.dp, vertical = 7.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                CircularProgressIndicator(Modifier.size(13.dp), strokeWidth = 1.6.dp, color = palette.accent)
                Text(displayAlt, fontSize = 12.sp, fontFamily = fonts.mono, color = palette.textMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    } else {
        Surface(
            color = palette.bgSidebar,
            shape = RoundedCornerShape(8.dp),
            border = BorderStroke(1.dp, palette.borderSubtle),
            modifier = modifier.clip(RoundedCornerShape(8.dp)).clickable(enabled = onOpenFallback != null) {
                onOpenFallback?.invoke(url)
            },
        ) {
            Row(
                modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Icon(AgyIcons.Image, null, tint = palette.textMuted, modifier = Modifier.size(14.dp))
                Text(
                    text = displayAlt,
                    fontSize = 12.sp,
                    fontFamily = fonts.mono,
                    color = if (onOpenFallback != null) palette.blue else palette.textMuted,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

/**
 * Horizontally scrollable table with uniform per-column widths computed across
 * header + all body rows so columns stay strictly aligned and never collapse or stack.
 * Mirrors web `min-width: 100%; width: max-content` inside `overflow-x: auto`.
 */
@Composable
private fun MarkdownTable(
    block: MdBlock.Table,
    palette: AgyPalette,
    fonts: AgyFonts,
    onLinkClick: (String) -> Unit,
) {
    val colCount = maxOf(block.headers.size, block.rows.maxOfOrNull { it.size } ?: 0)
    if (colCount == 0) return

    val naturalColWidths: List<Dp> = remember(block) {
        List(colCount) { c ->
            val headerLen = plainInlineLength(block.headers.getOrNull(c).orEmpty())
            val maxRowLen = block.rows.maxOfOrNull { r -> plainInlineLength(r.getOrNull(c).orEmpty()) } ?: 0
            val chars = maxOf(headerLen, maxRowLen)
            (chars * 7.6f + 26f).dp.coerceIn(72.dp, 260.dp)
        }
    }

    BoxWithConstraints(modifier = Modifier.fillMaxWidth()) {
        val dividerBudget = (colCount - 1).coerceAtLeast(0).dp
        val naturalTotal = naturalColWidths.fold(0.dp) { acc, w -> acc + w } + dividerBudget
        val colWidths: List<Dp> = remember(naturalColWidths, maxWidth) {
            if (maxWidth > 0.dp && naturalTotal < maxWidth && naturalTotal > dividerBudget) {
                val scale = (maxWidth - dividerBudget).value / (naturalTotal - dividerBudget).value
                naturalColWidths.map { (it.value * scale).dp }
            } else {
                naturalColWidths
            }
        }
        val totalTableWidth: Dp = remember(colWidths) {
            colWidths.fold(0.dp) { acc, w -> acc + w } + dividerBudget
        }

        Box(
            modifier = Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState()),
        ) {
            Column(
                modifier = Modifier
                    .width(totalTableWidth)
                    .clip(RoundedCornerShape(9.dp))
                    .border(1.dp, palette.border, RoundedCornerShape(9.dp)),
            ) {
                // Header row
                Row(
                    modifier = Modifier
                        .width(totalTableWidth)
                        .height(IntrinsicSize.Min)
                        .background(palette.bgSidebar),
                ) {
                    for (c in 0 until colCount) {
                        if (c > 0) {
                            Box(Modifier.width(1.dp).fillMaxHeight().background(palette.borderSubtle))
                        }
                        val cell = block.headers.getOrNull(c).orEmpty()
                        Box(
                            modifier = Modifier
                                .width(colWidths[c])
                                .padding(horizontal = 10.dp, vertical = 8.dp),
                        ) {
                            Text(
                                text = buildInlineAnnotated(cell, palette, fonts, onLinkClick),
                                fontSize = 12.5.sp,
                                fontWeight = FontWeight.Medium,
                                color = palette.textPrimary,
                                lineHeight = 18.sp,
                            )
                        }
                    }
                }
                HorizontalDivider(modifier = Modifier.width(totalTableWidth), color = palette.border)

                // Data rows
                block.rows.forEachIndexed { rIdx, row ->
                    Row(
                        modifier = Modifier
                            .width(totalTableWidth)
                            .height(IntrinsicSize.Min)
                            .background(if (rIdx % 2 == 0) palette.bgSurface else palette.bgCanvas),
                    ) {
                        for (c in 0 until colCount) {
                            if (c > 0) {
                                Box(Modifier.width(1.dp).fillMaxHeight().background(palette.borderSubtle))
                            }
                            val cell = row.getOrNull(c).orEmpty()
                            Box(
                                modifier = Modifier
                                    .width(colWidths[c])
                                    .padding(horizontal = 10.dp, vertical = 7.dp),
                            ) {
                                Text(
                                    text = buildInlineAnnotated(cell, palette, fonts, onLinkClick),
                                    fontSize = 12.5.sp,
                                    color = palette.textPrimary,
                                    lineHeight = 18.sp,
                                )
                            }
                        }
                    }
                    if (rIdx < block.rows.lastIndex) {
                        HorizontalDivider(modifier = Modifier.width(totalTableWidth), color = palette.borderSubtle)
                    }
                }
            }
        }
    }
}

private val labelLineRe = Regex("#L\\d+|:\\d+", RegexOption.IGNORE_CASE)

private fun AnnotatedString.Builder.appendInlines(
    inlines: List<MdInline>,
    palette: AgyPalette,
    fonts: AgyFonts,
    onLinkClick: ((String) -> Unit)?,
    baseFontSize: TextUnit = 14.5.sp,
) {
    for (node in inlines) {
        when (node) {
            is MdInline.Text -> append(node.value)
            is MdInline.Bold -> withStyle(SpanStyle(fontWeight = FontWeight.Medium)) {
                if (node.children.isNotEmpty()) appendInlines(node.children, palette, fonts, onLinkClick, baseFontSize)
                else append(node.value)
            }
            is MdInline.Italic -> withStyle(SpanStyle(fontStyle = FontStyle.Italic)) {
                if (node.children.isNotEmpty()) appendInlines(node.children, palette, fonts, onLinkClick, baseFontSize)
                else append(node.value)
            }
            is MdInline.Strike -> withStyle(SpanStyle(textDecoration = TextDecoration.LineThrough, color = palette.textMuted)) {
                if (node.children.isNotEmpty()) appendInlines(node.children, palette, fonts, onLinkClick, baseFontSize)
                else append(node.value)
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
            is MdInline.InlineMath -> {
                appendInlineMath(node.tex, palette, fonts, baseFontSize)
            }
            is MdInline.Image -> {
                withStyle(SpanStyle(color = palette.blue, textDecoration = TextDecoration.Underline)) {
                    append(node.alt.ifBlank { node.url.substringAfterLast('/') })
                }
            }
            is MdInline.Link -> {
                val trimmedLabel = node.label.trim()
                val isCodeLike = trimmedLabel.startsWith("`") && trimmedLabel.endsWith("`")
                val cleanLabel = trimmedLabel.removeSurrounding("`").removeSurrounding("**")
                val lines = MarkdownParser.parseFileLinkLines(node.url)
                val lineSuffix = if (lines != null && !labelLineRe.containsMatchIn(cleanLabel)) {
                    if (lines.first != lines.last) ":${lines.first}-${lines.last}" else ":${lines.first}"
                } else {
                    ""
                }
                val linkStyle = SpanStyle(
                    color = palette.blue,
                    fontFamily = if (isCodeLike) fonts.mono else null,
                    textDecoration = TextDecoration.Underline,
                )
                if (onLinkClick != null) {
                    withLink(
                        LinkAnnotation.Clickable(
                            tag = node.url,
                            styles = TextLinkStyles(style = linkStyle),
                            linkInteractionListener = { onLinkClick(node.url) },
                        ),
                    ) {
                        append(cleanLabel)
                        if (lineSuffix.isNotEmpty()) {
                            withStyle(SpanStyle(fontFamily = fonts.mono, fontSize = 12.sp, color = palette.textMuted, textDecoration = TextDecoration.None)) {
                                append(lineSuffix)
                            }
                        }
                    }
                } else {
                    withStyle(linkStyle) {
                        append(cleanLabel)
                    }
                }
            }
        }
    }
}

fun buildInlineAnnotated(
    inlines: List<MdInline>,
    palette: AgyPalette,
    fonts: AgyFonts = AgyFonts(),
    onLinkClick: ((String) -> Unit)? = null,
    baseFontSize: TextUnit = 14.5.sp,
): AnnotatedString =
    buildAnnotatedString {
        appendInlines(inlines, palette, fonts, onLinkClick, baseFontSize)
    }
