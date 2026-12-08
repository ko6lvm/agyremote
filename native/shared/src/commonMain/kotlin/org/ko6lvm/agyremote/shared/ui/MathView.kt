package org.ko6lvm.agyremote.shared.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.BaselineShift
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.ko6lvm.agyremote.shared.copyToClipboard
import org.ko6lvm.agyremote.shared.markdown.MathNode
import org.ko6lvm.agyremote.shared.markdown.MathParser
import org.ko6lvm.agyremote.shared.ui.components.AgyIcons
import org.ko6lvm.agyremote.shared.ui.theme.AgyFonts
import org.ko6lvm.agyremote.shared.ui.theme.AgyPalette
import org.ko6lvm.agyremote.shared.ui.theme.LocalAgyFonts
import org.ko6lvm.agyremote.shared.ui.theme.LocalAgyPalette

/**
 * Appends parsed inline LaTeX math as richly formatted Compose [AnnotatedString] spans
 * so inline expressions wrap smoothly with surrounding paragraph text.
 */
fun AnnotatedString.Builder.appendInlineMath(
    tex: String,
    palette: AgyPalette,
    fonts: AgyFonts,
    baseFontSize: TextUnit,
) {
    val ast = MathParser.parseLatexToAst(tex)
    if (ast is MathNode.Fallback) {
        withStyle(SpanStyle(fontFamily = fonts.mono, background = palette.bgCode, fontSize = (baseFontSize.value * 0.88f).sp)) {
            append(" $tex ")
        }
        return
    }
    appendMathNodeInline(ast, palette, fonts, baseFontSize)
}

private fun AnnotatedString.Builder.appendMathNodeInline(
    node: MathNode,
    palette: AgyPalette,
    fonts: AgyFonts,
    baseFontSize: TextUnit,
) {
    when (node) {
        is MathNode.Row -> node.children.forEach { appendMathNodeInline(it, palette, fonts, baseFontSize) }
        is MathNode.Identifier -> withStyle(
            SpanStyle(
                fontStyle = if (node.italic) FontStyle.Italic else FontStyle.Normal,
                color = palette.textPrimary,
            ),
        ) { append(node.text) }
        is MathNode.Number -> append(node.text)
        is MathNode.Text -> append(node.text)
        is MathNode.Space -> append(if (node.widthEm >= 0.8f) "  " else " ")
        is MathNode.Operator -> when {
            node.isPrime -> withStyle(
                SpanStyle(
                    fontSize = (baseFontSize.value * 0.78f).sp,
                    baselineShift = BaselineShift(0.25f),
                ),
            ) { append(node.text) }
            node.isTextOp -> append(" ${node.text} ")
            node.text in setOf("+", "\u2212", "=", "\u2264", "\u2265", "\u2260", "\u2248", "\u2192", "\u21D2", "\u2208") ->
                append(" ${node.text} ")
            else -> append(node.text)
        }
        is MathNode.Fraction -> {
            appendMathInlineGroupIfNeeded(node.num, palette, fonts, baseFontSize)
            append("/")
            appendMathInlineGroupIfNeeded(node.den, palette, fonts, baseFontSize)
        }
        is MathNode.Sqrt -> {
            node.index?.let { idx ->
                withStyle(
                    SpanStyle(
                        fontSize = (baseFontSize.value * 0.68f).sp,
                        baselineShift = BaselineShift.Superscript,
                    ),
                ) {
                    appendMathNodeInline(idx, palette, fonts, (baseFontSize.value * 0.68f).sp)
                }
            }
            append("\u221A(")
            appendMathNodeInline(node.radicand, palette, fonts, baseFontSize)
            append(")")
        }
        is MathNode.Script -> {
            appendMathNodeInline(node.base, palette, fonts, baseFontSize)
            val scriptSize = (baseFontSize.value * 0.75f).coerceAtLeast(9.5f).sp
            node.sub?.let { sub ->
                withStyle(SpanStyle(fontSize = scriptSize, baselineShift = BaselineShift(-0.22f))) {
                    appendMathNodeInline(sub, palette, fonts, scriptSize)
                }
            }
            node.sup?.let { sup ->
                withStyle(SpanStyle(fontSize = scriptSize, baselineShift = BaselineShift(0.32f))) {
                    appendMathNodeInline(sup, palette, fonts, scriptSize)
                }
            }
        }
        is MathNode.Accent -> {
            appendMathNodeInline(node.base, palette, fonts, baseFontSize)
            val mark = when (node.kind) {
                "hat", "widehat" -> "\u0302"
                "bar", "overline" -> "\u0304"
                "vec", "overrightarrow" -> "\u20D7"
                "tilde", "widetilde" -> "\u0303"
                "dot" -> "\u0307"
                "ddot" -> "\u0308"
                "underline" -> "\u0332"
                else -> ""
            }
            append(mark)
        }
        is MathNode.Delimited -> {
            append(node.left)
            appendMathNodeInline(node.body, palette, fonts, baseFontSize)
            append(node.right)
        }
        is MathNode.Matrix -> {
            append(node.leftDelim.ifEmpty { "[" })
            node.rows.forEachIndexed { rIdx, row ->
                if (rIdx > 0) append("; ")
                row.forEachIndexed { cIdx, cell ->
                    if (cIdx > 0) append(", ")
                    appendMathNodeInline(cell, palette, fonts, baseFontSize)
                }
            }
            append(node.rightDelim.ifEmpty { "]" })
        }
        is MathNode.Styled -> {
            val style = when (node.style) {
                "bf" -> SpanStyle(fontWeight = FontWeight.Medium)
                "tt" -> SpanStyle(fontFamily = fonts.mono)
                "rm" -> SpanStyle(fontStyle = FontStyle.Normal)
                else -> SpanStyle()
            }
            withStyle(style) {
                appendMathNodeInline(node.body, palette, fonts, baseFontSize)
            }
        }
        is MathNode.Fallback -> withStyle(SpanStyle(fontFamily = fonts.mono)) { append(node.raw) }
    }
}

private fun AnnotatedString.Builder.appendMathInlineGroupIfNeeded(
    node: MathNode,
    palette: AgyPalette,
    fonts: AgyFonts,
    baseFontSize: TextUnit,
) {
    val wrap = node is MathNode.Row && node.children.size > 1
    if (wrap) append("(")
    appendMathNodeInline(node, palette, fonts, baseFontSize)
    if (wrap) append(")")
}

@Composable
fun DisplayMathCard(
    tex: String,
    baseFontSize: TextUnit = 15.sp,
    modifier: Modifier = Modifier,
) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    val ast = remember(tex) { MathParser.parseLatexToAst(tex) }
    var copied by remember(tex) { mutableStateOf(false) }

    Surface(
        color = palette.bgSidebar,
        shape = RoundedCornerShape(10.dp),
        border = BorderStroke(1.dp, palette.borderSubtle),
        modifier = modifier.fillMaxWidth(),
    ) {
        Column(modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.End,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Row(
                    modifier = Modifier
                        .clip(RoundedCornerShape(5.dp))
                        .clickable {
                            copyToClipboard(tex)
                            copied = true
                        }
                        .padding(horizontal = 6.dp, vertical = 2.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Icon(
                        imageVector = if (copied) AgyIcons.Check else AgyIcons.Copy,
                        contentDescription = "Copy LaTeX",
                        tint = if (copied) palette.green else palette.textMuted,
                        modifier = Modifier.size(12.dp),
                    )
                    Text(
                        text = if (copied) "Copied" else "TeX",
                        fontSize = 10.5.sp,
                        color = if (copied) palette.green else palette.textMuted,
                    )
                }
            }

            if (ast is MathNode.Fallback) {
                Box(modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(vertical = 4.dp)) {
                    Text(
                        text = ast.raw,
                        fontSize = 13.sp,
                        fontFamily = fonts.mono,
                        color = palette.textPrimary,
                    )
                }
            } else {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .horizontalScroll(rememberScrollState())
                        .padding(vertical = 4.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    MathNodeView(
                        node = ast,
                        fontSize = (baseFontSize.value + 1.5f).sp,
                        palette = palette,
                        fonts = fonts,
                    )
                }
            }
        }
    }
}

@Composable
private fun MathNodeView(
    node: MathNode,
    fontSize: TextUnit,
    palette: AgyPalette,
    fonts: AgyFonts,
    forcedWeight: FontWeight = FontWeight.Normal,
    forcedMono: Boolean = false,
) {
    when (node) {
        is MathNode.Row -> {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(1.5.dp),
            ) {
                node.children.forEach { child ->
                    MathNodeView(child, fontSize, palette, fonts, forcedWeight, forcedMono)
                }
            }
        }

        is MathNode.Identifier -> Text(
            text = node.text,
            fontSize = fontSize,
            fontFamily = if (forcedMono) fonts.mono else fonts.sans,
            fontWeight = forcedWeight,
            fontStyle = if (node.italic && !forcedMono) FontStyle.Italic else FontStyle.Normal,
            color = palette.textPrimary,
        )

        is MathNode.Number -> Text(
            text = node.text,
            fontSize = fontSize,
            fontFamily = if (forcedMono) fonts.mono else fonts.sans,
            fontWeight = forcedWeight,
            color = palette.textPrimary,
        )

        is MathNode.Text -> Text(
            text = node.text,
            fontSize = (fontSize.value * 0.92f).sp,
            fontFamily = if (forcedMono) fonts.mono else fonts.sans,
            fontWeight = forcedWeight,
            color = palette.textPrimary,
        )

        is MathNode.Space -> Spacer(Modifier.width((node.widthEm.coerceIn(0f, 3f) * fontSize.value).dp))

        is MathNode.Operator -> Text(
            text = node.text,
            fontSize = if (node.movableLimits) (fontSize.value * 1.25f).sp else fontSize,
            fontFamily = if (forcedMono) fonts.mono else fonts.sans,
            fontWeight = forcedWeight,
            color = palette.textPrimary,
            modifier = if (node.isTextOp || node.text in setOf("+", "\u2212", "=", "\u2264", "\u2265", "\u2260", "\u2248", "\u2192", "\u21D2", "\u2208")) {
                Modifier.padding(horizontal = 3.dp)
            } else {
                Modifier
            },
        )

        is MathNode.Fraction -> {
            val childSize = (fontSize.value * 0.84f).coerceAtLeast(10f).sp
            Column(
                modifier = Modifier.width(IntrinsicSize.Max).padding(horizontal = 2.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                MathNodeView(node.num, childSize, palette, fonts, forcedWeight, forcedMono)
                if (node.showBar) {
                    Box(Modifier.fillMaxWidth().height(1.dp).background(palette.textPrimary))
                }
                MathNodeView(node.den, childSize, palette, fonts, forcedWeight, forcedMono)
            }
        }

        is MathNode.Sqrt -> {
            val idxSize = (fontSize.value * 0.65f).coerceAtLeast(9f).sp
            Row(modifier = Modifier.height(IntrinsicSize.Min), verticalAlignment = Alignment.CenterVertically) {
                node.index?.let { idx ->
                    Box(modifier = Modifier.padding(bottom = 8.dp, end = 1.dp)) {
                        MathNodeView(idx, idxSize, palette, fonts, forcedWeight, forcedMono)
                    }
                }
                val ink = palette.textPrimary
                Canvas(modifier = Modifier.width(10.dp).fillMaxHeight().padding(top = 2.dp, bottom = 2.dp)) {
                    val w = size.width
                    val h = size.height
                    val path = Path().apply {
                        moveTo(0f, h * 0.56f)
                        lineTo(w * 0.34f, h * 0.56f)
                        lineTo(w * 0.62f, h * 0.94f)
                        lineTo(w, 2f)
                    }
                    drawPath(path = path, color = ink, style = Stroke(width = 1.4.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
                }
                Column(modifier = Modifier.width(IntrinsicSize.Max)) {
                    Box(Modifier.fillMaxWidth().height(1.2.dp).background(palette.textPrimary))
                    Box(modifier = Modifier.padding(start = 2.dp, end = 3.dp, top = 2.dp)) {
                        MathNodeView(node.radicand, fontSize, palette, fonts, forcedWeight, forcedMono)
                    }
                }
            }
        }

        is MathNode.Script -> {
            val scriptSize = (fontSize.value * 0.72f).coerceAtLeast(9.5f).sp
            if (node.movableLimits) {
                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(1.dp),
                    modifier = Modifier.padding(horizontal = 2.dp),
                ) {
                    node.sup?.let { MathNodeView(it, scriptSize, palette, fonts, forcedWeight, forcedMono) }
                    MathNodeView(node.base, fontSize, palette, fonts, forcedWeight, forcedMono)
                    node.sub?.let { MathNodeView(it, scriptSize, palette, fonts, forcedWeight, forcedMono) }
                }
            } else {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    MathNodeView(node.base, fontSize, palette, fonts, forcedWeight, forcedMono)
                    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        if (node.sup != null) {
                            Box(Modifier.padding(bottom = 2.dp)) {
                                MathNodeView(node.sup, scriptSize, palette, fonts, forcedWeight, forcedMono)
                            }
                        }
                        if (node.sub != null) {
                            Box(Modifier.padding(top = 2.dp)) {
                                MathNodeView(node.sub, scriptSize, palette, fonts, forcedWeight, forcedMono)
                            }
                        }
                    }
                }
            }
        }

        is MathNode.Accent -> {
            val ink = palette.textPrimary
            Column(
                modifier = Modifier.width(IntrinsicSize.Max),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                when (node.kind) {
                    "hat", "widehat" -> Canvas(Modifier.fillMaxWidth().height(6.dp)) {
                        val w = size.width
                        val h = size.height
                        drawPath(
                            path = Path().apply {
                                moveTo(w * 0.1f, h)
                                lineTo(w * 0.5f, 1.dp.toPx())
                                lineTo(w * 0.9f, h)
                            },
                            color = ink,
                            style = Stroke(width = 1.2.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round),
                        )
                    }
                    "vec", "overrightarrow" -> Canvas(Modifier.fillMaxWidth().height(6.dp)) {
                        val w = size.width
                        val y = size.height * 0.55f
                        drawLine(ink, Offset(1.dp.toPx(), y), Offset(w - 1.dp.toPx(), y), strokeWidth = 1.2.dp.toPx())
                        drawPath(
                            path = Path().apply {
                                moveTo(w - 4.dp.toPx(), y - 2.5.dp.toPx())
                                lineTo(w - 1.dp.toPx(), y)
                                lineTo(w - 4.dp.toPx(), y + 2.5.dp.toPx())
                            },
                            color = ink,
                            style = Stroke(width = 1.2.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round),
                        )
                    }
                    "bar", "overline" -> Box(Modifier.padding(bottom = 1.dp).fillMaxWidth().height(1.2.dp).background(ink))
                    "tilde", "widetilde" -> Text("~", fontSize = (fontSize.value * 0.7f).sp, color = ink)
                    "dot" -> Text("\u02D9", fontSize = (fontSize.value * 0.75f).sp, color = ink)
                    "ddot" -> Text("\u00A8", fontSize = (fontSize.value * 0.75f).sp, color = ink)
                    else -> Unit
                }
                MathNodeView(node.base, fontSize, palette, fonts, forcedWeight, forcedMono)
                if (node.kind == "underline" || node.kind == "underbrace") {
                    Box(Modifier.padding(top = 1.dp).fillMaxWidth().height(1.2.dp).background(ink))
                }
            }
        }

        is MathNode.Delimited -> {
            Row(
                modifier = Modifier.height(IntrinsicSize.Min),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (node.left.isNotEmpty()) StretchyDelimiter(node.left, palette.textPrimary)
                Box(modifier = Modifier.padding(horizontal = 2.dp)) {
                    MathNodeView(node.body, fontSize, palette, fonts, forcedWeight, forcedMono)
                }
                if (node.right.isNotEmpty()) StretchyDelimiter(node.right, palette.textPrimary)
            }
        }

        is MathNode.Matrix -> {
            val cellSize = (fontSize.value * 0.9f).coerceAtLeast(10f).sp
            Row(
                modifier = Modifier.height(IntrinsicSize.Min),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (node.leftDelim.isNotEmpty()) StretchyDelimiter(node.leftDelim, palette.textPrimary)
                Column(
                    modifier = Modifier.padding(horizontal = 4.dp, vertical = 2.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                    horizontalAlignment = if (node.isCases) Alignment.Start else Alignment.CenterHorizontally,
                ) {
                    node.rows.forEach { row ->
                        Row(
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            row.forEach { cell ->
                                MathNodeView(cell, cellSize, palette, fonts, forcedWeight, forcedMono)
                            }
                        }
                    }
                }
                if (node.rightDelim.isNotEmpty()) StretchyDelimiter(node.rightDelim, palette.textPrimary)
            }
        }

        is MathNode.Styled -> MathNodeView(
            node = node.body,
            fontSize = fontSize,
            palette = palette,
            fonts = fonts,
            forcedWeight = if (node.style == "bf") FontWeight.Medium else forcedWeight,
            forcedMono = node.style == "tt" || forcedMono,
        )

        is MathNode.Fallback -> Text(node.raw, fontSize = (fontSize.value * 0.85f).sp, fontFamily = fonts.mono, color = palette.textPrimary)
    }
}

@Composable
private fun StretchyDelimiter(delim: String, color: Color) {
    Canvas(modifier = Modifier.width(8.dp).fillMaxHeight().padding(vertical = 1.dp)) {
        val w = size.width
        val h = size.height
        val stroke = Stroke(width = 1.3.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round)
        when (delim) {
            "(" -> drawPath(
                Path().apply {
                    moveTo(w * 0.78f, 1f)
                    quadraticTo(w * 0.1f, h * 0.5f, w * 0.78f, h - 1f)
                },
                color = color,
                style = stroke,
            )
            ")" -> drawPath(
                Path().apply {
                    moveTo(w * 0.22f, 1f)
                    quadraticTo(w * 0.9f, h * 0.5f, w * 0.22f, h - 1f)
                },
                color = color,
                style = stroke,
            )
            "[" -> drawPath(
                Path().apply {
                    moveTo(w * 0.82f, 1f)
                    lineTo(w * 0.28f, 1f)
                    lineTo(w * 0.28f, h - 1f)
                    lineTo(w * 0.82f, h - 1f)
                },
                color = color,
                style = stroke,
            )
            "]" -> drawPath(
                Path().apply {
                    moveTo(w * 0.18f, 1f)
                    lineTo(w * 0.72f, 1f)
                    lineTo(w * 0.72f, h - 1f)
                    lineTo(w * 0.18f, h - 1f)
                },
                color = color,
                style = stroke,
            )
            "{" -> drawPath(
                Path().apply {
                    moveTo(w * 0.82f, 1f)
                    quadraticTo(w * 0.42f, 2f, w * 0.42f, h * 0.38f)
                    lineTo(w * 0.16f, h * 0.5f)
                    lineTo(w * 0.42f, h * 0.62f)
                    quadraticTo(w * 0.42f, h - 2f, w * 0.82f, h - 1f)
                },
                color = color,
                style = stroke,
            )
            "}" -> drawPath(
                Path().apply {
                    moveTo(w * 0.18f, 1f)
                    quadraticTo(w * 0.58f, 2f, w * 0.58f, h * 0.38f)
                    lineTo(w * 0.84f, h * 0.5f)
                    lineTo(w * 0.58f, h * 0.62f)
                    quadraticTo(w * 0.58f, h - 2f, w * 0.18f, h - 1f)
                },
                color = color,
                style = stroke,
            )
            "|" -> drawLine(color, Offset(w * 0.5f, 1f), Offset(w * 0.5f, h - 1f), strokeWidth = 1.3.dp.toPx())
            "\u2016" -> {
                drawLine(color, Offset(w * 0.32f, 1f), Offset(w * 0.32f, h - 1f), strokeWidth = 1.2.dp.toPx())
                drawLine(color, Offset(w * 0.68f, 1f), Offset(w * 0.68f, h - 1f), strokeWidth = 1.2.dp.toPx())
            }
            else -> drawLine(color, Offset(w * 0.5f, 1f), Offset(w * 0.5f, h - 1f), strokeWidth = 1.1.dp.toPx())
        }
    }
}
