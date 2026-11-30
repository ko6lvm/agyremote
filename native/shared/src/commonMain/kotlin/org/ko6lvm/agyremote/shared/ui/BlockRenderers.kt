package org.ko6lvm.agyremote.shared.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.ko6lvm.agyremote.shared.model.DiffLine
import org.ko6lvm.agyremote.shared.model.NormalizedBlock
import org.ko6lvm.agyremote.shared.model.PendingPermission
import org.ko6lvm.agyremote.shared.model.PendingQuestion
import org.ko6lvm.agyremote.shared.model.TurnMessage
import org.ko6lvm.agyremote.shared.ui.theme.LocalAgyPalette

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun MessageItemView(
    message: TurnMessage,
    onOpenFile: (String) -> Unit,
) {
    val palette = LocalAgyPalette.current
    when (message.role) {
        "user" -> {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                Surface(
                    color = palette.bgUserBubble,
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.widthIn(max = 640.dp),
                ) {
                    Column(
                        modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        if (message.attachments.isNotEmpty() || message.chips.isNotEmpty()) {
                            FlowRow(
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                verticalArrangement = Arrangement.spacedBy(4.dp),
                            ) {
                                message.attachments.forEach { att ->
                                    Surface(
                                        color = palette.bgSurface,
                                        shape = RoundedCornerShape(6.dp),
                                        border = BorderStroke(1.dp, palette.border),
                                    ) {
                                        Text(
                                            text = att,
                                            fontSize = 11.sp,
                                            fontFamily = FontFamily.Monospace,
                                            color = palette.textSecondary,
                                            modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
                                        )
                                    }
                                }
                                message.chips.forEach { chip ->
                                    Surface(
                                        color = palette.bgSurface,
                                        shape = RoundedCornerShape(6.dp),
                                        border = BorderStroke(1.dp, palette.border),
                                    ) {
                                        Text(
                                            text = chip.label,
                                            fontSize = 11.sp,
                                            fontFamily = FontFamily.Monospace,
                                            color = palette.accent,
                                            modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
                                        )
                                    }
                                }
                            }
                        }
                        if (message.text.isNotBlank()) {
                            Text(
                                text = message.text.trim(),
                                fontSize = 14.sp,
                                color = palette.textPrimary,
                                lineHeight = 20.sp,
                            )
                        }
                    }
                }
            }
        }

        "compaction" -> {
            CompactionDivider(
                manual = message.manual,
                oldTokens = message.oldTokens,
                newTokens = message.newTokens,
            )
        }

        "provider_switch" -> {
            ProviderSwitchDivider(
                fromProvider = message.fromProvider,
                toProvider = message.toProvider,
                fromModelLabel = message.fromModelLabel,
                toModelLabel = message.toModelLabel,
                reusedSession = message.reusedSession,
                tokens = null,
                costUsd = null,
            )
        }

        else -> {
            Column(
                modifier = Modifier.fillMaxWidth().widthIn(max = 820.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                val metaLabel = buildString {
                    val m = message.modelLabel.ifBlank { message.model }
                    if (m.isNotBlank()) append(m)
                    val dur = message.durationMs
                    if (dur != null && dur > 0) {
                        if (isNotEmpty()) append(" · ")
                        append(formatDurationShort(dur))
                    }
                }
                if (metaLabel.isNotBlank()) {
                    Text(
                        text = metaLabel,
                        fontSize = 11.sp,
                        color = palette.textMuted,
                    )
                }
                if (message.blocks.isNotEmpty()) {
                    message.blocks.forEachIndexed { idx, block ->
                        NormalizedBlockView(
                            block = block,
                            stableKey = block.toolCallId.ifBlank { block.id.ifBlank { "${message.id}-$idx-${block.type}" } },
                            onOpenFile = onOpenFile,
                        )
                    }
                } else if (message.text.isNotBlank()) {
                    MarkdownView(markdown = message.text.trim(), onOpenFileLink = onOpenFile)
                }
            }
        }
    }
}

@Composable
fun NormalizedBlockView(
    block: NormalizedBlock,
    stableKey: String,
    onOpenFile: (String) -> Unit,
) {
    val palette = LocalAgyPalette.current
    val effectiveType = if (
        block.type == "tool" &&
        (block.name == "exit_plan_mode" || block.name == "enter_plan_mode")
    ) {
        "plan_mode"
    } else {
        block.type
    }

    when (effectiveType) {
        "prose" -> {
            val content = block.proseContent.trim()
            if (content.isNotEmpty()) {
                MarkdownView(markdown = content, onOpenFileLink = onOpenFile)
            }
        }

        "thinking" -> {
            val trimmed = block.text.trim()
            if (trimmed.isEmpty()) return
            var expanded by remember(stableKey) { mutableStateOf(false) }
            Column(modifier = Modifier.fillMaxWidth()) {
                Text(
                    text = if (expanded) "▾ Thought process" else "▸ Thought process",
                    fontSize = 12.sp,
                    color = palette.textMuted,
                    modifier = Modifier.clickable { expanded = !expanded }.padding(vertical = 2.dp),
                )
                if (expanded) {
                    Text(
                        text = trimmed,
                        fontSize = 12.sp,
                        color = palette.textSecondary,
                        lineHeight = 18.sp,
                        modifier = Modifier.padding(start = 12.dp, top = 4.dp, bottom = 2.dp),
                    )
                }
            }
        }

        "reads" -> {
            var expanded by remember(stableKey) { mutableStateOf(false) }
            val count = block.items.size
            val summaryText = if (count == 1) "Explored 1 file" else "Explored $count files"
            Column(modifier = Modifier.fillMaxWidth()) {
                Text(
                    text = if (expanded) "▾ $summaryText" else "▸ $summaryText",
                    fontSize = 12.sp,
                    color = palette.textMuted,
                    modifier = Modifier.clickable { expanded = !expanded }.padding(vertical = 2.dp),
                )
                if (expanded) {
                    Column(
                        modifier = Modifier.padding(start = 12.dp, top = 4.dp),
                        verticalArrangement = Arrangement.spacedBy(3.dp),
                    ) {
                        block.items.forEach { el ->
                            val obj = runCatching { el.jsonObject }.getOrNull()
                            val file = obj?.get("file")?.jsonPrimitive?.content ?: ""
                            val path = obj?.get("path")?.jsonPrimitive?.content ?: file
                            val range = obj?.get("range")?.jsonPrimitive?.content ?: ""
                            val dur = obj?.get("duration")?.jsonPrimitive?.content ?: ""
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clickable { if (path.isNotBlank()) onOpenFile(path) }
                                    .padding(vertical = 2.dp),
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(
                                    text = file.ifBlank { path },
                                    fontSize = 12.sp,
                                    fontFamily = FontFamily.Monospace,
                                    color = palette.blue,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.weight(1f),
                                )
                                if (range.isNotBlank()) {
                                    Text(range, fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = palette.textMuted)
                                }
                                if (dur.isNotBlank()) {
                                    Text(dur, fontSize = 11.sp, color = palette.textMuted)
                                }
                            }
                        }
                    }
                }
            }
        }

        "commands" -> {
            Column(modifier = Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                val cmdList = if (block.items.isNotEmpty()) block.items else emptyList()
                if (cmdList.isEmpty() && block.command.isNotBlank()) {
                    CommandRow(
                        stableKey = stableKey,
                        command = block.command,
                        exitCode = null,
                        duration = block.duration,
                        output = block.output,
                        status = block.status,
                    )
                } else {
                    cmdList.forEachIndexed { idx, el ->
                        val obj = runCatching { el.jsonObject }.getOrNull()
                        val cmd = obj?.get("command")?.jsonPrimitive?.content ?: "command"
                        val exitCode = obj?.get("exitCode")?.jsonPrimitive?.content?.toIntOrNull()
                        val dur = obj?.get("duration")?.jsonPrimitive?.content ?: ""
                        val out = obj?.get("output")?.jsonPrimitive?.content ?: ""
                        val st = obj?.get("status")?.jsonPrimitive?.content ?: ""
                        CommandRow(
                            stableKey = "$stableKey-$idx",
                            command = cmd,
                            exitCode = exitCode,
                            duration = dur,
                            output = out,
                            status = st,
                        )
                    }
                }
            }
        }

        "edit" -> {
            var expanded by remember(stableKey) { mutableStateOf(false) }
            val fileLabel = block.file.ifBlank { block.path.ifBlank { "file" } }
            Column(modifier = Modifier.fillMaxWidth()) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable { expanded = !expanded }
                        .padding(vertical = 3.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Text(
                        text = if (expanded) "▾" else "▸",
                        fontSize = 12.sp,
                        color = palette.textMuted,
                    )
                    Text(
                        text = "Edited $fileLabel",
                        fontSize = 12.sp,
                        fontFamily = FontFamily.Monospace,
                        color = palette.textPrimary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f),
                    )
                    if (block.range.isNotBlank()) {
                        Text(block.range, fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = palette.textMuted)
                    }
                    if (block.addCount > 0) {
                        Text("+${block.addCount}", fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = palette.green)
                    }
                    if (block.delCount > 0) {
                        Text("-${block.delCount}", fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = palette.red)
                    }
                }
                if (expanded && block.lines.isNotEmpty()) {
                    DiffLinesCard(lines = block.lines)
                }
            }
        }

        "plan_mode" -> {
            val isEnter = block.action == "enter" || block.name == "enter_plan_mode"
            val borderColor = when (block.status) {
                "pending", "in_progress" -> palette.amber
                "failed", "error" -> palette.red
                else -> palette.green
            }
            var expanded by remember(stableKey) { mutableStateOf(false) }
            Surface(
                color = palette.bgSurface,
                shape = RoundedCornerShape(10.dp),
                border = BorderStroke(1.dp, borderColor),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable(enabled = block.body.isNotBlank()) { expanded = !expanded },
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Text(
                            text = block.title.ifBlank {
                                if (isEnter) "Entered plan mode" else "Exited plan mode"
                            },
                            fontSize = 13.sp,
                            fontWeight = FontWeight.Medium,
                            color = borderColor,
                        )
                        if (block.body.isNotBlank()) {
                            Text(
                                text = if (expanded) "Hide plan" else "View plan",
                                fontSize = 11.sp,
                                color = palette.textMuted,
                            )
                        }
                    }
                    if (expanded && block.body.isNotBlank()) {
                        HorizontalDivider(color = palette.borderSubtle)
                        MarkdownView(markdown = block.body.trim(), baseFontSize = 13.sp, onOpenFileLink = onOpenFile)
                    }
                }
            }
        }

        "checklist" -> {
            var expanded by remember(stableKey) { mutableStateOf(true) }
            val doneCount = block.steps.count { it.status == "done" }
            Column(modifier = Modifier.fillMaxWidth()) {
                Text(
                    text = "${if (expanded) "▾" else "▸"} ${block.title.ifBlank { "Turn Plan" }} ($doneCount/${block.steps.size})",
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Medium,
                    color = palette.textSecondary,
                    modifier = Modifier.clickable { expanded = !expanded }.padding(vertical = 2.dp),
                )
                if (expanded) {
                    Column(
                        modifier = Modifier.padding(start = 10.dp, top = 4.dp),
                        verticalArrangement = Arrangement.spacedBy(3.dp),
                    ) {
                        block.steps.forEach { step ->
                            val (glyph, color) = when (step.status) {
                                "done" -> "✓" to palette.green
                                "in_progress" -> "●" to palette.accent
                                "failed" -> "✗" to palette.red
                                "skipped" -> "–" to palette.textMuted
                                else -> "○" to palette.textMuted
                            }
                            Row(
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(glyph, fontSize = 12.sp, color = color)
                                Text(
                                    text = step.title,
                                    fontSize = 12.sp,
                                    color = if (step.status == "done") palette.textSecondary else palette.textPrimary,
                                )
                            }
                        }
                    }
                }
            }
        }

        "subagents" -> {
            var expanded by remember(stableKey) { mutableStateOf(true) }
            Column(modifier = Modifier.fillMaxWidth()) {
                Text(
                    text = "${if (expanded) "▾" else "▸"} Subagents (${block.items.size})",
                    fontSize = 12.sp,
                    color = palette.textMuted,
                    modifier = Modifier.clickable { expanded = !expanded }.padding(vertical = 2.dp),
                )
                if (expanded) {
                    Column(
                        modifier = Modifier.padding(start = 12.dp, top = 4.dp),
                        verticalArrangement = Arrangement.spacedBy(3.dp),
                    ) {
                        block.items.forEach { el ->
                            val obj = runCatching { el.jsonObject }.getOrNull()
                            val role = obj?.get("role")?.jsonPrimitive?.content ?: "Subagent"
                            val model = obj?.get("model")?.jsonPrimitive?.content ?: ""
                            val st = obj?.get("status")?.jsonPrimitive?.content ?: ""
                            val elapsed = obj?.get("elapsed")?.jsonPrimitive?.content ?: ""
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                val dotColor = when (st) {
                                    "done" -> palette.green
                                    "failed" -> palette.red
                                    else -> palette.amber
                                }
                                Box(Modifier.size(6.dp).clip(CircleShape).background(dotColor))
                                Text(role, fontSize = 12.sp, color = palette.textPrimary, modifier = Modifier.weight(1f))
                                if (model.isNotBlank()) {
                                    Text(model, fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = palette.textMuted)
                                }
                                if (elapsed.isNotBlank()) {
                                    Text(elapsed, fontSize = 11.sp, color = palette.textMuted)
                                }
                            }
                        }
                    }
                }
            }
        }

        "question" -> {
            Surface(
                color = palette.bgSurface,
                shape = RoundedCornerShape(8.dp),
                border = BorderStroke(1.dp, if (block.resolved) palette.border else palette.amber),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Column(modifier = Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(
                        text = block.prompt.ifBlank { "Agent question" },
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Medium,
                        color = palette.textPrimary,
                    )
                    if (block.answerText.isNotBlank()) {
                        Text(
                            text = "Answer: ${block.answerText}",
                            fontSize = 12.sp,
                            color = palette.green,
                        )
                    } else if (!block.resolved) {
                        Text("Waiting for response...", fontSize = 11.sp, color = palette.amber)
                    }
                }
            }
        }

        "compaction" -> {
            CompactionDivider(
                manual = block.manual,
                oldTokens = block.oldTokens,
                newTokens = block.newTokens,
            )
        }

        "provider_switch" -> {
            ProviderSwitchDivider(
                fromProvider = block.fromProvider,
                toProvider = block.toProvider,
                fromModelLabel = block.fromModelLabel,
                toModelLabel = block.toModelLabel,
                reusedSession = block.reusedSession,
                tokens = block.actualTokens ?: block.estTokens.takeIf { it > 0 },
                costUsd = block.actualCostUsd ?: block.estCostUsd,
            )
        }

        else -> {
            var expanded by remember(stableKey) { mutableStateOf(false) }
            val label = buildString {
                append(block.name.ifBlank { block.title.ifBlank { block.type } })
                if (block.detail.isNotBlank()) append(" · ${block.detail}")
            }
            Column(modifier = Modifier.fillMaxWidth()) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable(enabled = block.output.isNotBlank()) { expanded = !expanded }
                        .padding(vertical = 2.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        text = if (block.output.isNotBlank()) (if (expanded) "▾" else "▸") else "•",
                        fontSize = 12.sp,
                        color = palette.textMuted,
                    )
                    Text(
                        text = label,
                        fontSize = 12.sp,
                        fontFamily = FontFamily.Monospace,
                        color = palette.textSecondary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f),
                    )
                    if (block.stat.isNotBlank()) {
                        Text(block.stat, fontSize = 11.sp, color = palette.textMuted)
                    }
                }
                if (expanded && block.output.isNotBlank()) {
                    Surface(
                        color = palette.bgCode,
                        shape = RoundedCornerShape(8.dp),
                        border = BorderStroke(1.dp, palette.borderSubtle),
                        modifier = Modifier.fillMaxWidth().padding(top = 4.dp),
                    ) {
                        Box(modifier = Modifier.horizontalScroll(rememberScrollState()).padding(8.dp)) {
                            Text(
                                text = block.output,
                                fontSize = 11.sp,
                                fontFamily = FontFamily.Monospace,
                                color = palette.textPrimary,
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun CommandRow(
    stableKey: String,
    command: String,
    exitCode: Int?,
    duration: String,
    output: String,
    status: String,
) {
    val palette = LocalAgyPalette.current
    var expanded by remember(stableKey) { mutableStateOf(false) }
    Column(modifier = Modifier.fillMaxWidth()) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clickable(enabled = output.isNotBlank()) { expanded = !expanded }
                .padding(vertical = 2.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(
                text = if (output.isNotBlank()) (if (expanded) "▾" else "▸") else "$",
                fontSize = 12.sp,
                color = palette.textMuted,
            )
            Text(
                text = command,
                fontSize = 12.sp,
                fontFamily = FontFamily.Monospace,
                color = palette.textPrimary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
            if (exitCode != null) {
                Text(
                    text = "exit $exitCode",
                    fontSize = 11.sp,
                    fontFamily = FontFamily.Monospace,
                    color = if (exitCode == 0) palette.green else palette.red,
                )
            } else if (status == "in_progress") {
                Text("running", fontSize = 11.sp, color = palette.amber)
            }
            if (duration.isNotBlank()) {
                Text(duration, fontSize = 11.sp, color = palette.textMuted)
            }
        }
        if (expanded && output.isNotBlank()) {
            Surface(
                color = palette.bgCode,
                shape = RoundedCornerShape(8.dp),
                border = BorderStroke(1.dp, palette.borderSubtle),
                modifier = Modifier.fillMaxWidth().padding(top = 4.dp),
            ) {
                Box(modifier = Modifier.horizontalScroll(rememberScrollState()).padding(8.dp)) {
                    Text(
                        text = output,
                        fontSize = 11.sp,
                        fontFamily = FontFamily.Monospace,
                        color = palette.textPrimary,
                        lineHeight = 16.sp,
                    )
                }
            }
        }
    }
}

@Composable
fun DiffLinesCard(
    lines: List<DiffLine>,
    modifier: Modifier = Modifier,
) {
    val palette = LocalAgyPalette.current
    Surface(
        color = palette.bgCode,
        shape = RoundedCornerShape(8.dp),
        border = BorderStroke(1.dp, palette.borderSubtle),
        modifier = modifier.fillMaxWidth().padding(top = 4.dp),
    ) {
        Box(modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState())) {
            Column(modifier = Modifier.padding(vertical = 4.dp)) {
                lines.forEach { ln ->
                    val bg = when (ln.kind) {
                        "add" -> palette.diffAddBg
                        "del" -> palette.diffDelBg
                        "hunk" -> palette.bgSidebar
                        else -> palette.bgCode
                    }
                    val fg = when (ln.kind) {
                        "add" -> palette.green
                        "del" -> palette.red
                        "hunk" -> palette.textMuted
                        else -> palette.textPrimary
                    }
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .background(bg)
                            .padding(horizontal = 8.dp, vertical = 1.dp),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Text(
                            text = ln.oldLineStr.padStart(4),
                            fontSize = 11.sp,
                            fontFamily = FontFamily.Monospace,
                            color = palette.textMuted,
                        )
                        Text(
                            text = ln.newLineStr.padStart(4),
                            fontSize = 11.sp,
                            fontFamily = FontFamily.Monospace,
                            color = palette.textMuted,
                        )
                        Text(
                            text = ln.sig,
                            fontSize = 11.sp,
                            fontFamily = FontFamily.Monospace,
                            color = fg,
                        )
                        Text(
                            text = ln.text,
                            fontSize = 11.sp,
                            fontFamily = FontFamily.Monospace,
                            color = fg,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun CompactionDivider(
    manual: Boolean,
    oldTokens: Int,
    newTokens: Int,
) {
    val palette = LocalAgyPalette.current
    val detail = if (oldTokens > 0 && newTokens > 0) {
        "${if (manual) "Compacted" else "Auto-compacted"} ${formatTokensCompact(oldTokens.toLong())} → ${formatTokensCompact(newTokens.toLong())}"
    } else {
        "Context compacted"
    }
    Row(
        modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        HorizontalDivider(modifier = Modifier.weight(1f), color = palette.borderSubtle)
        Text(detail, fontSize = 11.sp, color = palette.textMuted)
        HorizontalDivider(modifier = Modifier.weight(1f), color = palette.borderSubtle)
    }
}

@Composable
private fun ProviderSwitchDivider(
    fromProvider: String,
    toProvider: String,
    fromModelLabel: String,
    toModelLabel: String,
    reusedSession: Boolean,
    tokens: Int?,
    costUsd: Double?,
) {
    val palette = LocalAgyPalette.current
    val fromName = fromModelLabel.ifBlank { if (fromProvider == "opencode") "OpenCode" else "Antigravity" }
    val toName = toModelLabel.ifBlank { if (toProvider == "opencode") "OpenCode" else "Antigravity" }
    val stats = buildList {
        if (reusedSession) add("delta")
        if (tokens != null && tokens > 0) add("~${formatTokensCompact(tokens.toLong())}")
        if (costUsd != null) add(if (costUsd == 0.0) "free" else "$${formatDecimal(costUsd, 3)}")
    }.joinToString(" · ")

    Surface(
        color = palette.bgSurface,
        shape = RoundedCornerShape(8.dp),
        border = BorderStroke(1.dp, palette.border),
        modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Text(
                text = "Handoff: $fromName → $toName",
                fontSize = 12.sp,
                fontWeight = FontWeight.Medium,
                color = palette.textPrimary,
                modifier = Modifier.weight(1f),
            )
            if (stats.isNotBlank()) {
                Text(
                    text = stats,
                    fontSize = 11.sp,
                    fontFamily = FontFamily.Monospace,
                    color = palette.textMuted,
                )
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun PermissionBannerView(
    perm: PendingPermission,
    onDecide: (String, String?, Boolean) -> Unit,
) {
    val palette = LocalAgyPalette.current
    Surface(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp),
        color = palette.bgSurface,
        shape = RoundedCornerShape(10.dp),
        border = BorderStroke(1.dp, palette.amber),
    ) {
        Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(
                text = perm.title.ifBlank { "Approval required: ${perm.toolName}" },
                fontSize = 13.sp,
                fontWeight = FontWeight.Medium,
                color = palette.textPrimary,
            )
            val detail = perm.command.ifBlank { perm.description }
            if (detail.isNotBlank()) {
                Surface(
                    color = palette.bgCode,
                    shape = RoundedCornerShape(6.dp),
                    border = BorderStroke(1.dp, palette.borderSubtle),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text(
                        text = detail,
                        fontSize = 12.sp,
                        fontFamily = FontFamily.Monospace,
                        color = palette.textSecondary,
                        modifier = Modifier.padding(8.dp),
                    )
                }
            }
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                perm.options.forEach { opt ->
                    OutlinedButton(
                        onClick = { onDecide(perm.requestId, opt.optionId, false) },
                        border = BorderStroke(1.dp, palette.border),
                        shape = RoundedCornerShape(8.dp),
                    ) {
                        Text(opt.name.ifBlank { opt.optionId }, fontSize = 12.sp, color = palette.textPrimary)
                    }
                }
                OutlinedButton(
                    onClick = { onDecide(perm.requestId, null, true) },
                    border = BorderStroke(1.dp, palette.red),
                    shape = RoundedCornerShape(8.dp),
                ) {
                    Text("Deny", fontSize = 12.sp, color = palette.red)
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun QuestionElicitationBanner(
    pending: PendingQuestion,
    onSubmit: (requestId: String, answers: List<String>, content: Map<String, JsonElement>?, cancelled: Boolean) -> Unit,
) {
    val palette = LocalAgyPalette.current
    val singleSelections = remember(pending.requestId) { mutableStateMapOf<Int, String>() }
    val multiSelections = remember(pending.requestId) { mutableStateMapOf<Int, Set<String>>() }
    val customInputs = remember(pending.requestId) { mutableStateMapOf<Int, String>() }

    Surface(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp),
        color = palette.bgSurface,
        shape = RoundedCornerShape(10.dp),
        border = BorderStroke(1.dp, palette.accent),
    ) {
        Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(
                text = pending.message.ifBlank { "Agent needs your input" },
                fontSize = 13.sp,
                fontWeight = FontWeight.Medium,
                color = palette.textPrimary,
            )

            pending.questions.forEachIndexed { idx, q ->
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(
                        text = q.displayPrompt.ifBlank { "Question ${idx + 1}" },
                        fontSize = 13.sp,
                        color = palette.textPrimary,
                    )
                    if (q.options.isNotEmpty()) {
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            q.options.forEach { opt ->
                                val selected = if (q.multiSelect) {
                                    opt in (multiSelections[idx] ?: emptySet())
                                } else {
                                    singleSelections[idx] == opt
                                }
                                Surface(
                                    color = if (selected) palette.accent else palette.bgCanvas,
                                    shape = RoundedCornerShape(8.dp),
                                    border = BorderStroke(1.dp, if (selected) palette.accent else palette.border),
                                    modifier = Modifier.clickable {
                                        if (q.multiSelect) {
                                            val cur = multiSelections[idx] ?: emptySet()
                                            multiSelections[idx] = if (opt in cur) cur - opt else cur + opt
                                        } else {
                                            singleSelections[idx] = opt
                                        }
                                    },
                                ) {
                                    Text(
                                        text = opt,
                                        fontSize = 12.sp,
                                        color = if (selected) palette.bgSurface else palette.textPrimary,
                                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                                    )
                                }
                            }
                        }
                    }
                    OutlinedTextField(
                        value = customInputs[idx] ?: "",
                        onValueChange = { customInputs[idx] = it },
                        placeholder = { Text(q.otherPlaceholder.ifBlank { "Or type a custom answer..." }, fontSize = 12.sp) },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            }

            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(
                    onClick = {
                        val answers = pending.questions.mapIndexed { idx, q ->
                            val custom = customInputs[idx]?.trim().orEmpty()
                            if (q.multiSelect) {
                                val chosen = (multiSelections[idx] ?: emptySet()).toMutableList()
                                if (custom.isNotBlank()) chosen.add(custom)
                                chosen.joinToString(", ")
                            } else {
                                custom.ifBlank { singleSelections[idx] ?: q.options.firstOrNull().orEmpty() }
                            }
                        }
                        val contentMap = if (pending.isElicitation) {
                            buildMap<String, JsonElement> {
                                pending.questions.forEachIndexed { idx, q ->
                                    val field = q.fieldName.ifBlank { "q${idx + 1}" }
                                    val custom = customInputs[idx]?.trim().orEmpty()
                                    if (q.multiSelect) {
                                        val chosen = (multiSelections[idx] ?: emptySet()).toList()
                                        put(field, JsonArray(chosen.map { JsonPrimitive(it) }))
                                    } else {
                                        val chosen = singleSelections[idx] ?: if (custom.isBlank()) q.options.firstOrNull().orEmpty() else ""
                                        if (chosen.isNotBlank()) put(field, JsonPrimitive(chosen))
                                    }
                                    if (q.otherFieldName.isNotBlank() && custom.isNotBlank()) {
                                        put(q.otherFieldName, JsonPrimitive(custom))
                                    }
                                }
                            }
                        } else null
                        onSubmit(pending.requestId, answers, contentMap, false)
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = palette.accent),
                    shape = RoundedCornerShape(8.dp),
                ) {
                    Text("Submit", fontSize = 12.sp, fontWeight = FontWeight.Medium)
                }
                OutlinedButton(
                    onClick = { onSubmit(pending.requestId, emptyList(), null, true) },
                    border = BorderStroke(1.dp, palette.border),
                    shape = RoundedCornerShape(8.dp),
                ) {
                    Text("Skip", fontSize = 12.sp, color = palette.textSecondary)
                }
            }
        }
    }
}

fun formatDurationShort(ms: Long): String {
    if (ms < 1000L) return "${ms}ms"
    val totalSec = ms / 1000L
    if (totalSec < 60L) return "${totalSec}s"
    val mins = totalSec / 60L
    val secs = totalSec % 60L
    return "${mins}m ${secs}s"
}

fun formatTokensCompact(tokens: Long): String = when {
    tokens >= 1_000_000L -> "${formatDecimal(tokens / 1_000_000.0, 2)}M"
    tokens >= 1_000L -> "${formatDecimal(tokens / 1_000.0, 1)}K"
    else -> tokens.toString()
}

fun formatDecimal(value: Double, decimals: Int): String {
    val factor = when (decimals) {
        0 -> 1.0
        1 -> 10.0
        2 -> 100.0
        3 -> 1000.0
        else -> 10000.0
    }
    val scaled = kotlin.math.round(value * factor).toLong()
    if (decimals == 0) return scaled.toString()
    val whole = scaled / factor.toLong()
    val frac = kotlin.math.abs(scaled % factor.toLong()).toString().padStart(decimals, '0')
    return "$whole.$frac"
}
