package org.ko6lvm.agyremote.shared.ui

import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.ko6lvm.agyremote.shared.copyToClipboard
import org.ko6lvm.agyremote.shared.currentEpochMillis
import org.ko6lvm.agyremote.shared.model.ChecklistStep
import org.ko6lvm.agyremote.shared.model.DiffLine
import org.ko6lvm.agyremote.shared.model.LiveChecklist
import org.ko6lvm.agyremote.shared.model.NormalizedBlock
import org.ko6lvm.agyremote.shared.model.PendingPermission
import org.ko6lvm.agyremote.shared.model.PendingQuestion
import org.ko6lvm.agyremote.shared.model.TurnMessage
import org.ko6lvm.agyremote.shared.ui.components.AgyAnimatedDisclosure
import org.ko6lvm.agyremote.shared.ui.components.AgyFlatInput
import org.ko6lvm.agyremote.shared.ui.components.AgyIcons
import org.ko6lvm.agyremote.shared.ui.components.AgyRotatingChevron
import org.ko6lvm.agyremote.shared.ui.components.AgySurfaceButton
import org.ko6lvm.agyremote.shared.ui.theme.LocalAgyFonts
import org.ko6lvm.agyremote.shared.ui.theme.LocalAgyPalette

/**
 * Mirrors `isActivityBlock()` in public/app.js:
 * Consecutive thinking/reads/commands/edit/subagents/generic-tool blocks collapse into one
 * low-verbosity `.activity-group`, while prose, plan_mode, checklist, question,
 * compaction, and provider_switch stay standalone outside activity runs.
 */
sealed class BlockCluster {
    data class Standalone(val block: NormalizedBlock, val index: Int) : BlockCluster()
    data class ActivityRun(val blocks: List<Pair<NormalizedBlock, Int>>) : BlockCluster()
}

data class ActivityRunSummary(
    val label: String,
    val status: String = "done",
    val editFiles: Int = 0,
    val addTotal: Int = 0,
    val delTotal: Int = 0,
)

private val PLAN_MODE_TOOL_RE = Regex("^(?:exit|enter)[\\s_-]*plan[\\s_-]*mode$", RegexOption.IGNORE_CASE)

internal fun isPlanModeBlock(block: NormalizedBlock): Boolean =
    block.type == "plan_mode" ||
        (block.type == "tool" && (PLAN_MODE_TOOL_RE.matches(block.name.trim()) || PLAN_MODE_TOOL_RE.matches(block.title.trim())))

fun isActivityBlock(block: NormalizedBlock): Boolean {
    if (isPlanModeBlock(block)) {
        return false
    }
    return block.type in setOf("thinking", "reads", "commands", "edit", "subagents", "tool")
}

fun groupMessageBlocks(blocks: List<NormalizedBlock>): List<BlockCluster> {
    val result = mutableListOf<BlockCluster>()
    val run = mutableListOf<Pair<NormalizedBlock, Int>>()
    fun flush() {
        if (run.size >= 2) {
            result.add(BlockCluster.ActivityRun(run.toList()))
        } else if (run.size == 1) {
            result.add(BlockCluster.Standalone(run[0].first, run[0].second))
        }
        run.clear()
    }
    blocks.forEachIndexed { idx, block ->
        if (isActivityBlock(block)) {
            run.add(block to idx)
        } else {
            flush()
            result.add(BlockCluster.Standalone(block, idx))
        }
    }
    flush()
    return result
}

/**
 * Mirrors summarizeActivityRun() in public/app.js:3702-3760 1:1.
 */
fun summarizeActivityRunDetails(blocks: List<NormalizedBlock>): ActivityRunSummary {
    var thoughtCount = 0
    var readCount = 0
    var cmdCount = 0
    var editCount = 0
    var addTotal = 0
    var delTotal = 0
    var subCount = 0
    var toolCount = 0
    var hasFail = false
    var hasRun = false

    for (b in blocks) {
        when (b.type) {
            "thinking" -> if (b.text.isNotBlank()) thoughtCount += 1
            "reads" -> {
                val items = b.items.mapNotNull { it as? JsonObject }
                readCount += b.items.size.coerceAtLeast(1)
                if (items.any { it["status"]?.jsonPrimitive?.contentOrNull == "failed" }) hasFail = true
                if (items.any { it["status"]?.jsonPrimitive?.contentOrNull == "in_progress" }) hasRun = true
            }
            "commands" -> {
                val items = b.items.mapNotNull { it as? JsonObject }
                cmdCount += b.items.size.coerceAtLeast(1)
                if (items.any {
                        val ec = it["exitCode"]?.jsonPrimitive?.intOrNull
                        ec != null && ec != 0
                    }
                ) {
                    hasFail = true
                }
                if (items.any {
                        val ec = it["exitCode"]?.jsonPrimitive?.intOrNull
                        val st = it["status"]?.jsonPrimitive?.contentOrNull.orEmpty()
                        ec == null && st != "done" && st != "completed" && st != "failed"
                    }
                ) {
                    hasRun = true
                }
            }
            "edit" -> {
                editCount += 1
                addTotal += b.addCount.coerceAtLeast(0)
                delTotal += b.delCount.coerceAtLeast(0)
                if (b.status == "failed") hasFail = true
                else if (b.status.isNotBlank() && b.status != "completed" && b.status != "done") hasRun = true
            }
            "tool" -> {
                toolCount += 1
                if (b.status == "failed") hasFail = true
                else if (b.status == "pending" || b.status == "in_progress") hasRun = true
            }
            "subagents" -> {
                val items = b.items.mapNotNull { it as? JsonObject }
                subCount += b.items.size.coerceAtLeast(1)
                if (items.any { it["status"]?.jsonPrimitive?.contentOrNull == "failed" }) hasFail = true
                if (items.any { it["status"]?.jsonPrimitive?.contentOrNull == "running" }) hasRun = true
            }
        }
    }

    val parts = buildList {
        if (thoughtCount > 0) add(if (thoughtCount == 1) "Thought" else "$thoughtCount thoughts")
        if (readCount > 0) add("Explored $readCount ${if (readCount == 1) "file" else "files"}")
        if (cmdCount > 0) add("Ran $cmdCount ${if (cmdCount == 1) "command" else "commands"}")
        if (editCount > 0) add("Edited $editCount ${if (editCount == 1) "file" else "files"}")
        if (toolCount > 0) add("$toolCount ${if (toolCount == 1) "tool" else "tools"}")
        if (subCount > 0) add("$subCount ${if (subCount == 1) "subagent" else "subagents"}")
    }
    return ActivityRunSummary(
        label = parts.joinToString(" · ").ifBlank { "Activity (${blocks.size})" },
        status = when {
            hasFail -> "failed"
            hasRun -> "pending"
            else -> "done"
        },
        editFiles = editCount,
        addTotal = addTotal,
        delTotal = delTotal,
    )
}

fun summarizeActivityRun(blocks: List<NormalizedBlock>): String = summarizeActivityRunDetails(blocks).label

data class TurnFlowAndChecklist(
    val flowBlocks: List<NormalizedBlock>,
    val checklistTitle: String,
    val checklistSteps: List<ChecklistStep>,
)

/**
 * Mirrors getMessageChecklistContext() in public/app.js:3893-3909:
 * Only attach session-level liveChecklist as a fallback on the last assistant message
 * when no assistant message in the conversation already contains a checklist block.
 * Prevents a prior turn's liveChecklist ("Current Turn Plan") from duplicating onto
 * later assistant turns that did not emit update_steps.
 */
fun resolveFallbackChecklist(
    messages: List<TurnMessage>,
    liveChecklist: LiveChecklist?,
): LiveChecklist? {
    if (liveChecklist == null || liveChecklist.steps.isEmpty()) return null
    val anyMsgHasChecklist = messages.any { m ->
        m.role != "user" &&
            m.role != "compaction" &&
            m.role != "provider_switch" &&
            m.role != "fork_banner" &&
            m.blocks.any { it.type == "checklist" && it.steps.isNotEmpty() }
    }
    return if (anyMsgHasChecklist) null else liveChecklist
}

/**
 * Mirrors buildAssistantChildSpecs() in public/app.js:4284-4414:
 * Strips checklist blocks from the middle of a turn (so they don't fragment activity runs)
 * and attaches the final checklist (or session liveChecklist on the last assistant message)
 * to the bottom of the assistant turn right above the footer.
 */
fun extractTurnFlowAndChecklist(
    blocks: List<NormalizedBlock>,
    isLastAssistant: Boolean,
    fallbackChecklist: LiveChecklist?,
): TurnFlowAndChecklist {
    val flow = ArrayList<NormalizedBlock>(blocks.size)
    var msgChecklist: NormalizedBlock? = null
    for (blk in blocks) {
        if (blk.type == "checklist") {
            if (blk.steps.isNotEmpty()) msgChecklist = blk
        } else {
            flow.add(blk)
        }
    }
    return when {
        msgChecklist != null -> TurnFlowAndChecklist(
            flowBlocks = flow,
            checklistTitle = msgChecklist.title.ifBlank { "Turn Plan" },
            checklistSteps = msgChecklist.steps,
        )
        isLastAssistant && fallbackChecklist != null && fallbackChecklist.steps.isNotEmpty() -> TurnFlowAndChecklist(
            flowBlocks = flow,
            checklistTitle = fallbackChecklist.title.ifBlank { "Turn Plan" },
            checklistSteps = fallbackChecklist.steps,
        )
        else -> TurnFlowAndChecklist(
            flowBlocks = flow,
            checklistTitle = "",
            checklistSteps = emptyList(),
        )
    }
}

fun formatChecklistSummary(steps: List<ChecklistStep>): String {
    val doneCount = steps.count { it.status == "done" }
    val skippedCount = steps.count { it.status == "skipped" }
    val failedCount = steps.count { it.status == "failed" }
    val parts = buildList {
        add("$doneCount/${steps.size} steps")
        if (skippedCount > 0) add("$skippedCount skipped")
        if (failedCount > 0) add("$failedCount failed")
    }
    return parts.joinToString(" · ")
}

const val USER_COLLAPSE_MIN_LINES = 12
const val USER_COLLAPSE_MIN_CHARS = 700
const val USER_COLLAPSE_PREVIEW_LINES = 8
const val USER_COLLAPSE_PREVIEW_CHARS = 480

data class UserCollapseInfo(
    val collapsible: Boolean,
    val lineCount: Int,
    val charCount: Int,
)

fun getUserCollapseInfo(rawText: String): UserCollapseInfo {
    val norm = rawText.replace("\r\n", "\n").replace('\r', '\n').trim()
    val lineCount = if (norm.isEmpty()) 0 else norm.count { it == '\n' } + 1
    val charCount = norm.length
    return UserCollapseInfo(
        collapsible = lineCount >= USER_COLLAPSE_MIN_LINES || charCount >= USER_COLLAPSE_MIN_CHARS,
        lineCount = lineCount,
        charCount = charCount,
    )
}

fun buildUserPreviewMarkdown(rawText: String): String {
    val norm = rawText.replace("\r\n", "\n").replace('\r', '\n').trim()
    if (norm.isEmpty()) return ""
    val lines = norm.split("\n")
    var preview = lines.take(USER_COLLAPSE_PREVIEW_LINES).joinToString("\n")
    var truncated = lines.size > USER_COLLAPSE_PREVIEW_LINES
    if (preview.length > USER_COLLAPSE_PREVIEW_CHARS) {
        var cut = preview.take(USER_COLLAPSE_PREVIEW_CHARS)
        val lastBreak = maxOf(cut.lastIndexOf('\n'), cut.lastIndexOf(' '))
        if (lastBreak > (USER_COLLAPSE_PREVIEW_CHARS * 6) / 10) {
            cut = cut.take(lastBreak)
        }
        preview = cut.trimEnd()
        truncated = true
    }
    var openFence: String? = null
    val fenceRe = Regex("^\\s*(```+|~~~+)(.*)$")
    for (ln in preview.split("\n")) {
        val tln = ln.trim()
        if (openFence == null) {
            val m = fenceRe.find(tln) ?: continue
            val token = m.groupValues[1]
            val rest = m.groupValues[2]
            if (token[0] == '`' && '`' in rest) continue
            openFence = token
        } else if (tln.length >= openFence.length && tln.all { it == openFence[0] }) {
            openFence = null
        }
    }
    if (openFence != null) {
        return "$preview\n$openFence"
    }
    return if (truncated) "$preview…" else preview
}

data class TurnMetricsView(
    val durationLabel: String,
    val inlineExtras: List<String>,
    val detailText: String,
    val hasDetailToggle: Boolean,
)

fun formatTtftShort(ms: Long?): String {
    val v = ms?.takeIf { it > 0 } ?: return ""
    return if (v < 1000L) "${v}ms" else formatDurationShort(v)
}

fun formatTurnCostShort(usd: Double?): String {
    val v = usd?.takeIf { it.isFinite() && it > 0.0 } ?: return ""
    if (v < 0.005) return "<$0.01"
    if (v < 1.0) return "$${formatDecimal(v, 3).trimEnd('0').trimEnd('.')}"
    return "$${formatDecimal(v, 2)}"
}

fun buildTurnMetricsView(message: TurnMessage): TurnMetricsView {
    val durationLabel = message.durationMs?.takeIf { it > 0 }?.let { formatDurationShort(it) }.orEmpty()
    val tm = message.turnMetrics
    val ttftMs = message.ttftMs?.takeIf { it > 0 } ?: tm?.ttftMs?.takeIf { it > 0 }
    val ttftLabel = formatTtftShort(ttftMs)
    val totalTokLabel = tm?.totalTokens?.takeIf { it > 0 }?.let { formatTokensCompact(it) }.orEmpty()
    val outTokLabel = tm?.outputTokens?.takeIf { it > 0 }?.let { formatTokensCompact(it) }.orEmpty()
    val speedLabel = tm?.outputTokPerSec?.takeIf { it > 0 }?.let { "$it tok/s" }.orEmpty()

    val inlineExtras = buildList {
        if (ttftLabel.isNotEmpty()) add("TTFT $ttftLabel")
        if (totalTokLabel.isNotEmpty()) add("$totalTokLabel tok")
        if (outTokLabel.isNotEmpty()) add("$outTokLabel out")
        if (speedLabel.isNotEmpty()) add(speedLabel)
    }

    val detailParts = buildList {
        if (durationLabel.isNotEmpty()) add("Total $durationLabel")
        if (ttftLabel.isNotEmpty()) add("TTFT $ttftLabel")
        tm?.inputTokens?.takeIf { it > 0 }?.let { add("In ${formatTokensCompact(it)}") }
        tm?.cacheReadTokens?.takeIf { it > 0 }?.let { cr ->
            val pct = tm.cacheHitPct?.let { " ($it%)" }.orEmpty()
            add("Cache ${formatTokensCompact(cr)}$pct")
        }
        if (outTokLabel.isNotEmpty()) add("Out $outTokLabel")
        if (totalTokLabel.isNotEmpty()) add("Total $totalTokLabel")
        tm?.contextTokens?.takeIf { it > 0 && it != tm.totalTokens }?.let {
            add("Ctx ${formatTokensCompact(it)}")
        }
        tm?.steps?.takeIf { it > 1 }?.let { add("$it steps") }
        if (speedLabel.isNotEmpty()) add(speedLabel)
        val cost = formatTurnCostShort(tm?.estCostUsd)
        if (cost.isNotEmpty()) add("~$cost")
    }

    val hasDetailToggle = tm != null && detailParts.size > (if (durationLabel.isNotEmpty()) 1 else 0)
    return TurnMetricsView(
        durationLabel = durationLabel,
        inlineExtras = inlineExtras,
        detailText = detailParts.joinToString(" · "),
        hasDetailToggle = hasDetailToggle,
    )
}

data class PlanModeBannerCopy(
    val title: String,
    val caption: String,
)

fun resolvePlanModeBannerCopy(
    isEnter: Boolean,
    status: String,
    fallbackTitle: String = "",
): PlanModeBannerCopy {
    val isPending = status == "pending" || status == "in_progress"
    return if (isEnter) {
        PlanModeBannerCopy(
            title = if (isPending) "Entering plan mode..." else fallbackTitle.ifBlank { "Entered plan mode" },
            caption = "",
        )
    } else {
        PlanModeBannerCopy(
            title = if (isPending) "Entering execution mode..." else "Entered execution mode",
            caption = "",
        )
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun MessageItemView(
    message: TurnMessage,
    onOpenFile: (String) -> Unit,
    verbosity: String = "low",
    expandThinking: Boolean = false,
    isStreaming: Boolean = false,
    isLastAssistant: Boolean = false,
    fallbackChecklist: LiveChecklist? = null,
    onOpenSwarmBoard: (() -> Unit)? = null,
    onAnchorBottomScroll: () -> Unit = {},
    messageKey: String = message.id,
    expandedBlocks: MutableMap<String, Boolean> = remember { mutableStateMapOf() },
    onAnchorDisclosure: ((Float?) -> Unit)? = null,
) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    val effectiveMessageKey = messageKey.ifBlank { message.id.ifBlank { "${message.role}:${message.timestamp}" } }
    val notifyExpand: (Float?) -> Unit = { topY ->
        if (onAnchorDisclosure != null) onAnchorDisclosure(topY) else onAnchorBottomScroll()
    }
    when (message.role) {
        "user" -> {
            var copiedUser by remember(effectiveMessageKey) { mutableStateOf(false) }
            val trimmedUser = message.text.trim()
            val collapseInfo = remember(trimmedUser) { getUserCollapseInfo(trimmedUser) }
            val userExpandKey = "user-expand:$effectiveMessageKey"
            val userExpanded = expandedBlocks[userExpandKey] ?: !collapseInfo.collapsible
            var bubbleTopInRoot by remember(effectiveMessageKey) { mutableStateOf<Float?>(null) }
            val renderedMarkdown = remember(trimmedUser, userExpanded, collapseInfo.collapsible) {
                if (!collapseInfo.collapsible || userExpanded) trimmedUser
                else buildUserPreviewMarkdown(trimmedUser)
            }
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                Surface(
                    color = palette.bgUserBubble,
                    shape = RoundedCornerShape(16.dp),
                    border = BorderStroke(1.dp, palette.borderSubtle),
                    modifier = Modifier
                        .widthIn(max = 620.dp)
                        .onGloballyPositioned { coords ->
                            if (coords.isAttached) bubbleTopInRoot = coords.positionInRoot().y
                        },
                ) {
                    Column(
                        modifier = Modifier
                            .padding(horizontal = 15.dp, vertical = 11.dp)
                            .then(
                                if (collapseInfo.collapsible) Modifier.animateContentSize(tween(durationMillis = 200))
                                else Modifier,
                            ),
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
                                        shape = RoundedCornerShape(7.dp),
                                        border = BorderStroke(1.dp, palette.border),
                                    ) {
                                        Text(
                                            text = att,
                                            fontSize = 11.5.sp,
                                            fontFamily = fonts.mono,
                                            color = palette.textSecondary,
                                            modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.dp),
                                        )
                                    }
                                }
                                message.chips.forEach { chip ->
                                    Surface(
                                        color = palette.bgSurface,
                                        shape = RoundedCornerShape(7.dp),
                                        border = BorderStroke(1.dp, palette.border),
                                    ) {
                                        Text(
                                            text = chip.label,
                                            fontSize = 11.5.sp,
                                            fontFamily = fonts.mono,
                                            color = palette.accent,
                                            modifier = Modifier.padding(horizontal = 7.dp, vertical = 2.dp),
                                        )
                                    }
                                }
                            }
                        }
                        if (trimmedUser.isNotEmpty()) {
                            MarkdownView(
                                markdown = renderedMarkdown,
                                baseFontSize = 14.5.sp,
                                onOpenFileLink = onOpenFile,
                            )
                            if (collapseInfo.collapsible) {
                                HorizontalDivider(color = palette.borderSubtle)
                                val collapsedLabel = if (collapseInfo.lineCount >= USER_COLLAPSE_MIN_LINES) {
                                    "▾ Show all · ${collapseInfo.lineCount} lines"
                                } else {
                                    "▾ Show more · ${formatTokensCompact(collapseInfo.charCount.toLong())} chars"
                                }
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clip(RoundedCornerShape(6.dp))
                                        .clickable {
                                            val next = !userExpanded
                                            expandedBlocks[userExpandKey] = next
                                            if (next) notifyExpand(bubbleTopInRoot)
                                        }
                                        .padding(vertical = 2.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                ) {
                                    Text(
                                        text = if (userExpanded) "▴ Show less" else collapsedLabel,
                                        fontSize = 12.sp,
                                        fontWeight = FontWeight.Medium,
                                        color = palette.textSecondary,
                                        style = TextStyle(fontFeatureSettings = "tnum"),
                                    )
                                    Icon(
                                        imageVector = if (copiedUser) AgyIcons.Check else AgyIcons.Copy,
                                        contentDescription = "Copy prompt",
                                        tint = if (copiedUser) palette.green else palette.textMuted,
                                        modifier = Modifier
                                            .size(13.dp)
                                            .clickable {
                                                copyToClipboard(trimmedUser)
                                                copiedUser = true
                                            },
                                    )
                                }
                            } else {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.End,
                                ) {
                                    Icon(
                                        imageVector = if (copiedUser) AgyIcons.Check else AgyIcons.Copy,
                                        contentDescription = "Copy prompt",
                                        tint = if (copiedUser) palette.green else palette.textMuted,
                                        modifier = Modifier
                                            .size(13.dp)
                                            .clickable {
                                                copyToClipboard(trimmedUser)
                                                copiedUser = true
                                            },
                                    )
                                }
                            }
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
            val handoffObj = message.handoff
            val briefMd = handoffObj?.get("markdown")?.jsonPrimitive?.contentOrNull.orEmpty()
            val tokCount = handoffObj?.get("actualTokens")?.jsonPrimitive?.intOrNull
                ?: handoffObj?.get("estTokens")?.jsonPrimitive?.intOrNull
            val costUsd = handoffObj?.get("actualCostUsd")?.jsonPrimitive?.doubleOrNull
                ?: handoffObj?.get("estCostUsd")?.jsonPrimitive?.doubleOrNull
            ProviderSwitchDivider(
                stableKey = "provider-switch:$effectiveMessageKey",
                fromProvider = message.fromProvider,
                toProvider = message.toProvider,
                fromModelLabel = message.fromModelLabel,
                toModelLabel = message.toModelLabel,
                reusedSession = message.reusedSession,
                tokens = tokCount,
                costUsd = costUsd,
                briefMarkdown = briefMd,
                onOpenFile = onOpenFile,
                expandedBlocks = expandedBlocks,
                onExpand = { notifyExpand(it) },
            )
        }

        "fork_banner" -> {
            ForkBannerDivider(
                stableKey = "fork-banner:$effectiveMessageKey",
                parentTitle = message.parentTitle,
                forkMode = message.forkMode,
                estTokens = message.estTokens,
                briefMarkdown = message.briefMarkdown,
                onOpenFile = onOpenFile,
                expandedBlocks = expandedBlocks,
                onExpand = { notifyExpand(it) },
            )
        }

        else -> {
            var copiedMsg by remember(effectiveMessageKey) { mutableStateOf(false) }
            val split = remember(message.blocks, isLastAssistant, fallbackChecklist) {
                extractTurnFlowAndChecklist(message.blocks, isLastAssistant, fallbackChecklist)
            }
            val clusters = remember(split.flowBlocks, verbosity) {
                if (verbosity == "low") groupMessageBlocks(split.flowBlocks)
                else split.flowBlocks.mapIndexed { idx, blk -> BlockCluster.Standalone(blk, idx) }
            }
            val copyableProse = remember(message.blocks, message.text) {
                message.blocks
                    .filter { it.type == "prose" }
                    .joinToString("\n\n") { it.proseContent.trim() }
                    .ifBlank {
                        if (message.blocks.isNotEmpty() && message.blocks.all { it.type == "question" }) ""
                        else message.text.trim()
                    }
            }

            Column(
                modifier = Modifier.fillMaxWidth(),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                val modelHeader = message.modelLabel.ifBlank { message.model }
                if (modelHeader.isNotBlank()) {
                    Text(
                        text = modelHeader,
                        fontSize = 11.5.sp,
                        color = palette.textMuted,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }

                if (clusters.isNotEmpty()) {
                    clusters.forEachIndexed { cIdx, cluster ->
                        when (cluster) {
                            is BlockCluster.Standalone -> {
                                val blk = cluster.block
                                NormalizedBlockView(
                                    block = blk,
                                    stableKey = blk.toolCallId.ifBlank { blk.id.ifBlank { "$effectiveMessageKey-${cluster.index}-${blk.type}" } },
                                    onOpenFile = onOpenFile,
                                    verbosity = verbosity,
                                    expandThinking = expandThinking,
                                    onOpenSwarmBoard = onOpenSwarmBoard,
                                    expandedBlocks = expandedBlocks,
                                    onExpandWithTop = notifyExpand,
                                )
                            }
                            is BlockCluster.ActivityRun -> {
                                val startIdx = cluster.blocks.firstOrNull()?.second ?: cIdx
                                ActivityGroupView(
                                    stableKey = "$effectiveMessageKey-act-$startIdx",
                                    blocks = cluster.blocks,
                                    onOpenFile = onOpenFile,
                                    verbosity = verbosity,
                                    expandThinking = expandThinking,
                                    onOpenSwarmBoard = onOpenSwarmBoard,
                                    expandedBlocks = expandedBlocks,
                                    onExpandWithTop = notifyExpand,
                                )
                            }
                        }
                    }
                } else if (message.text.isNotBlank()) {
                    MarkdownView(markdown = message.text.trim(), onOpenFileLink = onOpenFile)
                }

                // Turn plan checklist attached to bottom of this assistant turn (matching web app.js:4395-4414)
                if (split.checklistSteps.isNotEmpty()) {
                    val hasInProg = split.checklistSteps.any { it.status == "in_progress" }
                    TurnChecklistCard(
                        stableKey = "checklist:$effectiveMessageKey",
                        title = split.checklistTitle,
                        steps = split.checklistSteps,
                        defaultExpanded = isLastAssistant || hasInProg,
                        expandedBlocks = expandedBlocks,
                        onExpandWithTop = notifyExpand,
                    )
                }

                // Bottom assistant actions footer (.msg-actions-assistant) — hidden while streaming
                val metricsView = remember(message.durationMs, message.ttftMs, message.turnMetrics) {
                    buildTurnMetricsView(message)
                }
                val hasMetrics = metricsView.durationLabel.isNotEmpty() || metricsView.inlineExtras.isNotEmpty()
                val metricsExpandKey = "metrics:$effectiveMessageKey"
                val metricsDetailOpen = expandedBlocks[metricsExpandKey] ?: false
                var metricsTopInRoot by remember(metricsExpandKey) { mutableStateOf<Float?>(null) }
                if (!isStreaming && (hasMetrics || copyableProse.isNotBlank())) {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(top = 2.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .onGloballyPositioned { coords ->
                                    if (coords.isAttached) metricsTopInRoot = coords.positionInRoot().y
                                },
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween,
                        ) {
                            if (hasMetrics) {
                                val inlineText = buildList {
                                    if (metricsView.durationLabel.isNotEmpty()) add(metricsView.durationLabel)
                                    addAll(metricsView.inlineExtras)
                                }.joinToString(" · ")
                                Row(
                                    modifier = Modifier
                                        .weight(1f, fill = false)
                                        .clip(RoundedCornerShape(5.dp))
                                        .then(
                                            if (metricsView.hasDetailToggle) {
                                                Modifier.clickable {
                                                    val next = !metricsDetailOpen
                                                    expandedBlocks[metricsExpandKey] = next
                                                    if (next) notifyExpand(metricsTopInRoot)
                                                }
                                            } else {
                                                Modifier
                                            },
                                        )
                                        .padding(horizontal = 2.dp, vertical = 1.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Text(
                                        text = inlineText,
                                        fontSize = 11.5.sp,
                                        fontFamily = fonts.mono,
                                        color = palette.textMuted,
                                        maxLines = 2,
                                        overflow = TextOverflow.Ellipsis,
                                        style = TextStyle(fontFeatureSettings = "tnum"),
                                    )
                                }
                            } else {
                                Box(Modifier.size(1.dp))
                            }
                            if (copyableProse.isNotBlank()) {
                                Row(
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(6.dp))
                                        .clickable {
                                            copyToClipboard(copyableProse)
                                            copiedMsg = true
                                        }
                                        .padding(horizontal = 4.dp, vertical = 2.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                                ) {
                                    Icon(
                                        imageVector = if (copiedMsg) AgyIcons.Check else AgyIcons.Copy,
                                        contentDescription = "Copy response",
                                        tint = if (copiedMsg) palette.green else palette.textMuted,
                                        modifier = Modifier.size(14.dp),
                                    )
                                    if (copiedMsg) {
                                        Text("Copied", fontSize = 11.sp, color = palette.green)
                                    }
                                }
                            }
                        }
                        AgyAnimatedDisclosure(expanded = metricsDetailOpen && metricsView.detailText.isNotEmpty()) {
                            Surface(
                                color = palette.bgSurface,
                                shape = RoundedCornerShape(6.dp),
                                border = BorderStroke(1.dp, palette.borderSubtle),
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Text(
                                    text = metricsView.detailText,
                                    fontSize = 11.sp,
                                    fontFamily = fonts.mono,
                                    color = palette.textMuted,
                                    style = TextStyle(fontFeatureSettings = "tnum"),
                                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ActivityGroupView(
    stableKey: String,
    blocks: List<Pair<NormalizedBlock, Int>>,
    onOpenFile: (String) -> Unit,
    verbosity: String,
    expandThinking: Boolean,
    onOpenSwarmBoard: (() -> Unit)?,
    expandedBlocks: MutableMap<String, Boolean> = remember { mutableStateMapOf() },
    onExpandWithTop: (Float?) -> Unit = {},
) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    val expanded = expandedBlocks[stableKey] ?: false
    var headerTopInRoot by remember(stableKey) { mutableStateOf<Float?>(null) }
    val summary = remember(blocks) { summarizeActivityRunDetails(blocks.map { it.first }) }
    val dotColor = when (summary.status) {
        "failed" -> palette.red
        "pending" -> palette.amber
        else -> palette.green
    }

    Column(modifier = Modifier.fillMaxWidth()) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .onGloballyPositioned { coords ->
                    if (coords.isAttached) headerTopInRoot = coords.positionInRoot().y
                }
                .clickable {
                    val next = !expanded
                    expandedBlocks[stableKey] = next
                    if (next) onExpandWithTop(headerTopInRoot)
                }
                .padding(vertical = 3.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            AgyRotatingChevron(expanded = expanded, size = 14.dp)
            Box(Modifier.size(6.dp).clip(CircleShape).background(dotColor))
            Text(
                text = summary.label,
                fontSize = 12.5.sp,
                color = palette.textMuted,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
            if (summary.editFiles > 0) {
                if (summary.addTotal > 0 || summary.delTotal == 0) {
                    Text(
                        text = "+${summary.addTotal}",
                        fontSize = 11.5.sp,
                        fontFamily = fonts.mono,
                        color = palette.green,
                        style = TextStyle(fontFeatureSettings = "tnum"),
                    )
                }
                if (summary.delTotal > 0 || summary.addTotal == 0) {
                    Text(
                        text = "-${summary.delTotal}",
                        fontSize = 11.5.sp,
                        fontFamily = fonts.mono,
                        color = palette.red,
                        style = TextStyle(fontFeatureSettings = "tnum"),
                    )
                }
            }
        }
        AgyAnimatedDisclosure(expanded = expanded) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(start = 16.dp, top = 4.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                blocks.forEach { (blk, idx) ->
                    NormalizedBlockView(
                        block = blk,
                        stableKey = blk.toolCallId.ifBlank { blk.id.ifBlank { "$stableKey-$idx-${blk.type}" } },
                        onOpenFile = onOpenFile,
                        verbosity = verbosity,
                        expandThinking = expandThinking,
                        onOpenSwarmBoard = onOpenSwarmBoard,
                        expandedBlocks = expandedBlocks,
                        onExpandWithTop = onExpandWithTop,
                    )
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
    verbosity: String = "low",
    expandThinking: Boolean = false,
    onOpenSwarmBoard: (() -> Unit)? = null,
    onExpand: () -> Unit = {},
    expandedBlocks: MutableMap<String, Boolean> = remember { mutableStateMapOf() },
    onExpandWithTop: ((Float?) -> Unit)? = null,
) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    val notifyExpand: (Float?) -> Unit = { topY ->
        if (onExpandWithTop != null) onExpandWithTop(topY) else onExpand()
    }
    val effectiveType = if (isPlanModeBlock(block)) {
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
            val defaultOpen = verbosity == "verbose" || (verbosity == "normal" && expandThinking)
            val expanded = expandedBlocks[stableKey] ?: defaultOpen
            var headerTopInRoot by remember(stableKey) { mutableStateOf<Float?>(null) }
            Column(modifier = Modifier.fillMaxWidth()) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .onGloballyPositioned { coords ->
                            if (coords.isAttached) headerTopInRoot = coords.positionInRoot().y
                        }
                        .clickable {
                            val next = !expanded
                            expandedBlocks[stableKey] = next
                            if (next) notifyExpand(headerTopInRoot)
                        }
                        .padding(vertical = 3.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    AgyRotatingChevron(expanded = expanded)
                    Text(
                        text = "Thought process",
                        fontSize = 12.5.sp,
                        color = palette.textMuted,
                        modifier = Modifier.weight(1f),
                    )
                }
                AgyAnimatedDisclosure(expanded = expanded) {
                    Text(
                        text = trimmed,
                        fontSize = 12.5.sp,
                        color = palette.textSecondary,
                        lineHeight = 19.sp,
                        modifier = Modifier.padding(start = 18.dp, top = 4.dp, bottom = 2.dp),
                    )
                }
            }
        }

        "reads" -> {
            val expanded = expandedBlocks[stableKey] ?: (verbosity == "verbose")
            var headerTopInRoot by remember(stableKey) { mutableStateOf<Float?>(null) }
            val count = block.items.size
            val summaryText = if (count == 1) "Explored 1 file" else "Explored $count files"
            Column(modifier = Modifier.fillMaxWidth()) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .onGloballyPositioned { coords ->
                            if (coords.isAttached) headerTopInRoot = coords.positionInRoot().y
                        }
                        .clickable {
                            val next = !expanded
                            expandedBlocks[stableKey] = next
                            if (next) notifyExpand(headerTopInRoot)
                        }
                        .padding(vertical = 3.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    AgyRotatingChevron(expanded = expanded)
                    Text(
                        text = summaryText,
                        fontSize = 12.5.sp,
                        color = palette.textMuted,
                        modifier = Modifier.weight(1f),
                    )
                }
                AgyAnimatedDisclosure(expanded = expanded) {
                    Column(
                        modifier = Modifier.padding(start = 18.dp, top = 4.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp),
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
                                    fontFamily = fonts.mono,
                                    color = palette.blue,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.weight(1f),
                                )
                                if (range.isNotBlank()) {
                                    Text(range, fontSize = 11.sp, fontFamily = fonts.mono, color = palette.textMuted, style = TextStyle(fontFeatureSettings = "tnum"))
                                }
                                if (dur.isNotBlank()) {
                                    Text(dur, fontSize = 11.sp, color = palette.textMuted, style = TextStyle(fontFeatureSettings = "tnum"))
                                }
                            }
                        }
                    }
                }
            }
        }

        "commands" -> {
            // 1:1 with web renderCommandsBlock (public/app.js:5755-5849):
            // Collapsible "Ran N commands · N passed" group matching "Explored N files"
            val cmdItems = remember(block) {
                if (block.items.isEmpty() && block.command.isNotBlank()) {
                    listOf(
                        CommandEntry(
                            command = block.command,
                            exitCode = null,
                            duration = block.duration,
                            output = block.output,
                            status = block.status,
                        ),
                    )
                } else {
                    block.items.map { el ->
                        val obj = runCatching { el.jsonObject }.getOrNull()
                        CommandEntry(
                            command = obj?.get("command")?.jsonPrimitive?.contentOrNull ?: "command",
                            exitCode = obj?.get("exitCode")?.jsonPrimitive?.intOrNull,
                            duration = obj?.get("duration")?.jsonPrimitive?.contentOrNull ?: "",
                            output = obj?.get("output")?.jsonPrimitive?.contentOrNull ?: "",
                            status = obj?.get("status")?.jsonPrimitive?.contentOrNull ?: "",
                        )
                    }
                }
            }
            if (cmdItems.isEmpty()) return
            val groupExpanded = expandedBlocks[stableKey] ?: (verbosity == "verbose")
            var headerTopInRoot by remember(stableKey) { mutableStateOf<Float?>(null) }
            val passed = cmdItems.count { it.exitCode == 0 }
            val failed = cmdItems.count { it.exitCode != null && it.exitCode != 0 }
            val running = cmdItems.any { it.exitCode == null && it.status != "done" }
            val dotColor = when {
                failed > 0 -> palette.red
                running -> palette.amber
                else -> palette.green
            }
            val titleText = if (cmdItems.size == 1) "Ran 1 command" else "Ran ${cmdItems.size} commands"

            Column(modifier = Modifier.fillMaxWidth()) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .onGloballyPositioned { coords ->
                            if (coords.isAttached) headerTopInRoot = coords.positionInRoot().y
                        }
                        .clickable {
                            val next = !groupExpanded
                            expandedBlocks[stableKey] = next
                            if (next) notifyExpand(headerTopInRoot)
                        }
                        .padding(vertical = 2.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    AgyRotatingChevron(expanded = groupExpanded)
                    Box(Modifier.size(6.dp).clip(CircleShape).background(dotColor))
                    Text(
                        text = titleText,
                        fontSize = 12.5.sp,
                        color = palette.textMuted,
                    )
                    if (passed > 0 || failed > 0) {
                        Text(
                            text = "· $passed passed${if (failed > 0) "," else ""}",
                            fontSize = 12.sp,
                            color = palette.textMuted,
                            style = TextStyle(fontFeatureSettings = "tnum"),
                        )
                        if (failed > 0) {
                            Text(
                                text = "$failed failed",
                                fontSize = 12.sp,
                                color = palette.red,
                                style = TextStyle(fontFeatureSettings = "tnum"),
                            )
                        }
                    }
                }
                AgyAnimatedDisclosure(expanded = groupExpanded) {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(start = 18.dp, top = 4.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        cmdItems.forEachIndexed { idx, entry ->
                            CommandRow(
                                stableKey = "$stableKey-$idx",
                                command = entry.command,
                                exitCode = entry.exitCode,
                                duration = entry.duration,
                                output = entry.output,
                                status = entry.status,
                                defaultOpen = verbosity == "verbose",
                                expandedBlocks = expandedBlocks,
                                onExpandWithTop = notifyExpand,
                            )
                        }
                    }
                }
            }
        }

        "edit" -> {
            val expanded = expandedBlocks[stableKey] ?: (verbosity == "verbose")
            var headerTopInRoot by remember(stableKey) { mutableStateOf<Float?>(null) }
            val fileLabel = block.file.ifBlank { block.path.ifBlank { "file" } }
            val displayFile = remember(fileLabel) { truncatePathTail(fileLabel, 40) }
            val diffLines = remember(block.lines, block.diff) {
                if (block.lines.isNotEmpty()) block.lines else parseUnifiedDiffFallback(block.diff)
            }
            val editDotColor = when {
                block.status == "failed" || block.status == "error" -> palette.red
                block.status.isNotBlank() && block.status != "completed" && block.status != "done" -> palette.amber
                else -> palette.green
            }
            Column(modifier = Modifier.fillMaxWidth()) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .onGloballyPositioned { coords ->
                            if (coords.isAttached) headerTopInRoot = coords.positionInRoot().y
                        }
                        .clickable {
                            val next = !expanded
                            expandedBlocks[stableKey] = next
                            if (next) notifyExpand(headerTopInRoot)
                        }
                        .padding(vertical = 3.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    AgyRotatingChevron(expanded = expanded)
                    Box(Modifier.size(6.dp).clip(CircleShape).background(editDotColor))
                    Text(
                        text = "Edited",
                        fontSize = 12.5.sp,
                        fontWeight = FontWeight.Medium,
                        color = palette.textSecondary,
                        maxLines = 1,
                    )
                    Text(
                        text = displayFile,
                        fontSize = 12.5.sp,
                        color = palette.textMuted,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f),
                    )
                    if (block.range.isNotBlank()) {
                        Text(
                            text = block.range,
                            fontSize = 11.5.sp,
                            color = palette.textMuted,
                            maxLines = 1,
                            style = TextStyle(fontFeatureSettings = "tnum"),
                        )
                    }
                    if (block.addCount > 0 || block.delCount == 0) {
                        Text(
                            text = "+${block.addCount}",
                            fontSize = 11.5.sp,
                            fontFamily = fonts.mono,
                            color = palette.green,
                            maxLines = 1,
                            style = TextStyle(fontFeatureSettings = "tnum"),
                        )
                    }
                    if (block.delCount > 0 || block.addCount == 0) {
                        Text(
                            text = "-${block.delCount}",
                            fontSize = 11.5.sp,
                            fontFamily = fonts.mono,
                            color = palette.red,
                            maxLines = 1,
                            style = TextStyle(fontFeatureSettings = "tnum"),
                        )
                    }
                }
                AgyAnimatedDisclosure(expanded = expanded && diffLines.isNotEmpty()) {
                    DiffLinesCard(lines = diffLines)
                }
            }
        }

        "plan_mode" -> {
            val isEnter = block.action == "enter" ||
                (block.action.isBlank() && "${block.name} ${block.title}".contains("enter", ignoreCase = true))
            val fallbackTitle = if (block.type == "plan_mode" && !PLAN_MODE_TOOL_RE.matches(block.title.trim())) block.title else ""
            val copy = resolvePlanModeBannerCopy(isEnter, block.status, fallbackTitle)
            val accentColor = when (block.status) {
                "pending", "in_progress" -> palette.amber
                "failed", "error" -> palette.red
                else -> palette.green
            }
            val expanded = expandedBlocks[stableKey] ?: false
            var headerTopInRoot by remember(stableKey) { mutableStateOf<Float?>(null) }
            Surface(
                color = palette.bgSurface,
                shape = RoundedCornerShape(10.dp),
                border = BorderStroke(1.dp, palette.border),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .drawBehind {
                            drawRect(
                                color = accentColor,
                                topLeft = Offset.Zero,
                                size = Size(3.dp.toPx(), size.height),
                            )
                        }
                        .padding(horizontal = 14.dp, vertical = 10.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .onGloballyPositioned { coords ->
                                if (coords.isAttached) headerTopInRoot = coords.positionInRoot().y
                            }
                            .clickable(enabled = block.body.isNotBlank()) {
                                val next = !expanded
                                expandedBlocks[stableKey] = next
                                if (next) notifyExpand(headerTopInRoot)
                            },
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            modifier = Modifier.weight(1f),
                        ) {
                            Box(Modifier.size(8.dp).clip(CircleShape).background(accentColor))
                            Column(verticalArrangement = Arrangement.spacedBy(1.dp)) {
                                Text(
                                    text = copy.title,
                                    fontSize = 14.sp,
                                    fontWeight = FontWeight.Medium,
                                    color = palette.textPrimary,
                                )
                                if (copy.caption.isNotEmpty()) {
                                    Text(
                                        text = copy.caption,
                                        fontSize = 11.5.sp,
                                        color = palette.textMuted,
                                    )
                                }
                            }
                        }
                        if (block.body.isNotBlank()) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                Text(
                                    text = if (isEnter) "Handoff" else "Plan",
                                    fontSize = 12.sp,
                                    color = palette.textMuted,
                                )
                                AgyRotatingChevron(expanded = expanded)
                            }
                        }
                    }
                    AgyAnimatedDisclosure(expanded = expanded && block.body.isNotBlank()) {
                        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            HorizontalDivider(color = palette.borderSubtle)
                            MarkdownView(markdown = block.body.trim(), baseFontSize = 13.5.sp, onOpenFileLink = onOpenFile)
                        }
                    }
                }
            }
        }

        "checklist" -> {
            if (block.steps.isNotEmpty()) {
                TurnChecklistCard(
                    stableKey = stableKey,
                    title = block.title.ifBlank { "Turn Plan" },
                    steps = block.steps,
                    defaultExpanded = block.steps.any { it.status == "in_progress" },
                    expandedBlocks = expandedBlocks,
                    onExpandWithTop = notifyExpand,
                )
            }
        }

        "subagents" -> {
            val expanded = expandedBlocks[stableKey] ?: (verbosity == "verbose")
            var headerTopInRoot by remember(stableKey) { mutableStateOf<Float?>(null) }
            Column(modifier = Modifier.fillMaxWidth()) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .onGloballyPositioned { coords ->
                            if (coords.isAttached) headerTopInRoot = coords.positionInRoot().y
                        }
                        .clickable {
                            val next = !expanded
                            expandedBlocks[stableKey] = next
                            if (next) notifyExpand(headerTopInRoot)
                        }
                        .padding(vertical = 2.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    AgyRotatingChevron(expanded = expanded)
                    Text(
                        text = "Subagents (${block.items.size})",
                        fontSize = 12.5.sp,
                        color = palette.textMuted,
                        style = TextStyle(fontFeatureSettings = "tnum"),
                        modifier = Modifier.weight(1f),
                    )
                    if (onOpenSwarmBoard != null) {
                        Text(
                            text = "Open Swarm Board",
                            fontSize = 11.5.sp,
                            color = palette.blue,
                            modifier = Modifier.clickable(onClick = onOpenSwarmBoard),
                        )
                    }
                }
                AgyAnimatedDisclosure(expanded = expanded) {
                    Column(
                        modifier = Modifier.padding(start = 18.dp, top = 4.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp),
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
                                Text(role, fontSize = 12.5.sp, color = palette.textPrimary, modifier = Modifier.weight(1f))
                                if (model.isNotBlank()) {
                                    Text(model, fontSize = 11.sp, fontFamily = fonts.mono, color = palette.textMuted)
                                }
                                if (elapsed.isNotBlank()) {
                                    Text(elapsed, fontSize = 11.sp, color = palette.textMuted, style = TextStyle(fontFeatureSettings = "tnum"))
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
                shape = RoundedCornerShape(10.dp),
                border = BorderStroke(1.dp, if (block.resolved) palette.border else palette.amber),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Column(modifier = Modifier.padding(11.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(
                        text = block.prompt.ifBlank { "Agent question" },
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Medium,
                        color = palette.textPrimary,
                    )
                    if (block.answerText.isNotBlank()) {
                        Text(
                            text = "Answer: ${block.answerText}",
                            fontSize = 12.5.sp,
                            color = palette.green,
                        )
                    } else if (!block.resolved) {
                        Text("Waiting for response...", fontSize = 11.5.sp, color = palette.amber)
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
                stableKey = "provider-switch:$stableKey",
                fromProvider = block.fromProvider,
                toProvider = block.toProvider,
                fromModelLabel = block.fromModelLabel,
                toModelLabel = block.toModelLabel,
                reusedSession = block.reusedSession,
                tokens = block.actualTokens ?: block.estTokens.takeIf { it > 0 },
                costUsd = block.actualCostUsd ?: block.estCostUsd,
                expandedBlocks = expandedBlocks,
                onExpand = notifyExpand,
            )
        }

        else -> {
            val expanded = expandedBlocks[stableKey] ?: (verbosity == "verbose")
            var headerTopInRoot by remember(stableKey) { mutableStateOf<Float?>(null) }
            val label = buildString {
                append(block.name.ifBlank { block.title.ifBlank { block.type } })
                if (block.detail.isNotBlank()) append(" · ${block.detail}")
            }
            Column(modifier = Modifier.fillMaxWidth()) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .onGloballyPositioned { coords ->
                            if (coords.isAttached) headerTopInRoot = coords.positionInRoot().y
                        }
                        .clickable(enabled = block.output.isNotBlank()) {
                            val next = !expanded
                            expandedBlocks[stableKey] = next
                            if (next) notifyExpand(headerTopInRoot)
                        }
                        .padding(vertical = 2.dp),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    if (block.output.isNotBlank()) {
                        AgyRotatingChevron(expanded = expanded)
                    }
                    Text(
                        text = label,
                        fontSize = 12.sp,
                        fontFamily = fonts.mono,
                        color = palette.textSecondary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f),
                    )
                    if (block.stat.isNotBlank()) {
                        Text(block.stat, fontSize = 11.sp, color = palette.textMuted, style = TextStyle(fontFeatureSettings = "tnum"))
                    }
                }
                AgyAnimatedDisclosure(expanded = expanded && block.output.isNotBlank()) {
                    Surface(
                        color = palette.bgCode,
                        shape = RoundedCornerShape(9.dp),
                        border = BorderStroke(1.dp, palette.borderSubtle),
                        modifier = Modifier.fillMaxWidth().padding(top = 4.dp),
                    ) {
                        Box(modifier = Modifier.horizontalScroll(rememberScrollState()).padding(10.dp)) {
                            Text(
                                text = block.output,
                                fontSize = 11.5.sp,
                                fontFamily = fonts.mono,
                                color = palette.textPrimary,
                                lineHeight = 16.5.sp,
                            )
                        }
                    }
                }
            }
        }
    }
}

private data class CommandEntry(
    val command: String,
    val exitCode: Int?,
    val duration: String,
    val output: String,
    val status: String,
)

@Composable
private fun CommandRow(
    stableKey: String,
    command: String,
    exitCode: Int?,
    duration: String,
    output: String,
    status: String,
    defaultOpen: Boolean = false,
    expandedBlocks: MutableMap<String, Boolean> = remember { mutableStateMapOf() },
    onExpandWithTop: (Float?) -> Unit = {},
) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    val expanded = expandedBlocks[stableKey] ?: (defaultOpen && output.isNotBlank())
    var headerTopInRoot by remember(stableKey) { mutableStateOf<Float?>(null) }
    val dotColor = when {
        exitCode == 0 -> palette.green
        exitCode != null -> palette.red
        status == "done" -> palette.green
        else -> palette.amber
    }
    Column(modifier = Modifier.fillMaxWidth()) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .onGloballyPositioned { coords ->
                    if (coords.isAttached) headerTopInRoot = coords.positionInRoot().y
                }
                .clickable(enabled = output.isNotBlank()) {
                    val next = !expanded
                    expandedBlocks[stableKey] = next
                    if (next) onExpandWithTop(headerTopInRoot)
                }
                .padding(vertical = 2.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Box(Modifier.size(5.dp).clip(CircleShape).background(dotColor))
            Text(
                text = command,
                fontSize = 12.sp,
                fontFamily = fonts.mono,
                color = palette.textSecondary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
            if (exitCode != null) {
                Text(
                    text = "exit $exitCode",
                    fontSize = 11.sp,
                    fontFamily = fonts.mono,
                    color = if (exitCode == 0) palette.green else palette.red,
                    style = TextStyle(fontFeatureSettings = "tnum"),
                )
            } else if (status == "in_progress") {
                Text("running", fontSize = 11.sp, color = palette.amber)
            }
            if (duration.isNotBlank()) {
                Text(duration, fontSize = 11.sp, fontFamily = fonts.mono, color = palette.textMuted, style = TextStyle(fontFeatureSettings = "tnum"))
            }
        }
        AgyAnimatedDisclosure(expanded = expanded && output.isNotBlank()) {
            Surface(
                color = palette.bgCode,
                shape = RoundedCornerShape(9.dp),
                border = BorderStroke(1.dp, palette.borderSubtle),
                modifier = Modifier.fillMaxWidth().padding(top = 4.dp),
            ) {
                Box(modifier = Modifier.horizontalScroll(rememberScrollState()).padding(10.dp)) {
                    Text(
                        text = output,
                        fontSize = 11.5.sp,
                        fontFamily = fonts.mono,
                        color = palette.textPrimary,
                        lineHeight = 16.5.sp,
                    )
                }
            }
        }
    }
}

/**
 * Mirrors truncatePathTail() in public/app.js:636-646 so long workspace paths keep their
 * filename + immediate parent visible on narrow mobile screens.
 */
fun truncatePathTail(rawPath: String, maxChars: Int = 42): String {
    val clean = rawPath.trim()
    if (clean.length <= maxChars) return clean
    val keep = (maxChars - 1).coerceAtLeast(8)
    val tail = clean.takeLast(keep)
    val slashIdx = tail.indexOf('/')
    if (slashIdx in 1..8 && tail.length - slashIdx >= 12) {
        return "…${tail.substring(slashIdx)}"
    }
    return "…$tail"
}

/**
 * Fallback parser when an edit block carries raw unified diff text without pre-split DiffLines.
 */
fun parseUnifiedDiffFallback(diff: String): List<DiffLine> {
    if (diff.isBlank()) return emptyList()
    val out = ArrayList<DiffLine>()
    var oldLn = 0
    var newLn = 0
    val hunkRe = Regex("""^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@""")
    for (raw in diff.replace("\r\n", "\n").split('\n')) {
        if (raw.startsWith("+++") || raw.startsWith("---")) continue
        val hm = hunkRe.find(raw)
        if (hm != null) {
            oldLn = hm.groupValues[1].toIntOrNull() ?: 1
            newLn = hm.groupValues[2].toIntOrNull() ?: 1
            out.add(DiffLine(kind = "hunk", sig = " ", text = raw))
            continue
        }
        when {
            raw.startsWith('+') -> {
                out.add(DiffLine(kind = "add", newLn = if (newLn > 0) JsonPrimitive(newLn++) else null, sig = "+", text = raw.drop(1)))
            }
            raw.startsWith('-') -> {
                out.add(DiffLine(kind = "del", oldLn = if (oldLn > 0) JsonPrimitive(oldLn++) else null, sig = "-", text = raw.drop(1)))
            }
            raw.startsWith(' ') -> {
                val o = if (oldLn > 0) JsonPrimitive(oldLn++) else null
                val n = if (newLn > 0) JsonPrimitive(newLn++) else null
                out.add(DiffLine(kind = "ctx", oldLn = o, newLn = n, sig = " ", text = raw.drop(1)))
            }
            raw.isNotEmpty() -> {
                out.add(DiffLine(kind = "ctx", sig = " ", text = raw))
            }
        }
    }
    return out
}

@Composable
fun DiffLinesCard(
    lines: List<DiffLine>,
    modifier: Modifier = Modifier,
) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    val lnDigits = remember(lines) {
        lines.maxOfOrNull { maxOf(it.oldLineStr.length, it.newLineStr.length) }?.coerceAtLeast(3) ?: 3
    }
    val gutterColor = palette.textMuted.copy(alpha = 0.75f)
    val gutterBorder = palette.borderSubtle
    Surface(
        color = palette.bgCode,
        shape = RoundedCornerShape(8.dp),
        border = BorderStroke(1.dp, palette.borderSubtle),
        modifier = modifier.fillMaxWidth().padding(top = 4.dp),
    ) {
        BoxWithConstraints(modifier = Modifier.fillMaxWidth()) {
            val viewportMinWidth = maxWidth
            Box(modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState())) {
                Column(
                    modifier = Modifier
                        .widthIn(min = viewportMinWidth)
                        .width(IntrinsicSize.Max)
                        .padding(vertical = 4.dp),
                ) {
                    lines.forEach { ln ->
                        val bg = when (ln.kind) {
                            "add" -> palette.diffAddBg
                            "del" -> palette.diffDelBg
                            else -> palette.bgCode
                        }
                        val sigFg = when (ln.kind) {
                            "add" -> palette.green
                            "del" -> palette.red
                            else -> palette.textMuted
                        }
                        val codeFg = when (ln.kind) {
                            "add" -> palette.green
                            "del" -> palette.red
                            "hunk" -> palette.textMuted
                            else -> palette.textPrimary
                        }
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .background(bg)
                                .padding(end = 10.dp),
                            verticalAlignment = Alignment.Top,
                        ) {
                            Text(
                                text = ln.oldLineStr.padStart(lnDigits),
                                fontSize = 11.5.sp,
                                lineHeight = 17.sp,
                                fontFamily = fonts.mono,
                                color = gutterColor,
                                textAlign = TextAlign.End,
                                maxLines = 1,
                                softWrap = false,
                                style = TextStyle(fontFeatureSettings = "tnum"),
                                modifier = Modifier
                                    .drawBehind {
                                        val stroke = 1.dp.toPx()
                                        val x = size.width - stroke / 2f
                                        drawLine(
                                            color = gutterBorder,
                                            start = Offset(x, 0f),
                                            end = Offset(x, size.height),
                                            strokeWidth = stroke,
                                        )
                                    }
                                    .padding(horizontal = 6.dp, vertical = 1.dp),
                            )
                            Text(
                                text = ln.newLineStr.padStart(lnDigits),
                                fontSize = 11.5.sp,
                                lineHeight = 17.sp,
                                fontFamily = fonts.mono,
                                color = gutterColor,
                                textAlign = TextAlign.End,
                                maxLines = 1,
                                softWrap = false,
                                style = TextStyle(fontFeatureSettings = "tnum"),
                                modifier = Modifier
                                    .drawBehind {
                                        val stroke = 1.dp.toPx()
                                        val x = size.width - stroke / 2f
                                        drawLine(
                                            color = gutterBorder,
                                            start = Offset(x, 0f),
                                            end = Offset(x, size.height),
                                            strokeWidth = stroke,
                                        )
                                    }
                                    .padding(horizontal = 6.dp, vertical = 1.dp),
                            )
                            Text(
                                text = ln.sig.ifEmpty { " " },
                                fontSize = 11.5.sp,
                                lineHeight = 17.sp,
                                fontFamily = fonts.mono,
                                color = sigFg,
                                maxLines = 1,
                                softWrap = false,
                                modifier = Modifier.padding(start = 6.dp, end = 4.dp, top = 1.dp, bottom = 1.dp),
                            )
                            Text(
                                text = ln.text.replace("\r", ""),
                                fontSize = 11.5.sp,
                                lineHeight = 17.sp,
                                fontFamily = fonts.mono,
                                color = codeFg,
                                maxLines = 1,
                                softWrap = false,
                                modifier = Modifier.padding(vertical = 1.dp),
                            )
                        }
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
        Text(detail, fontSize = 11.5.sp, color = palette.textMuted)
        HorizontalDivider(modifier = Modifier.weight(1f), color = palette.borderSubtle)
    }
}

@Composable
private fun ProviderSwitchDivider(
    stableKey: String,
    fromProvider: String,
    toProvider: String,
    fromModelLabel: String,
    toModelLabel: String,
    reusedSession: Boolean,
    tokens: Int?,
    costUsd: Double?,
    briefMarkdown: String = "",
    onOpenFile: ((String) -> Unit)? = null,
    expandedBlocks: MutableMap<String, Boolean> = remember { mutableStateMapOf() },
    onExpand: (Float?) -> Unit = {},
) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    val expanded = expandedBlocks[stableKey] ?: false
    var headerTopInRoot by remember(stableKey) { mutableStateOf<Float?>(null) }
    val fromName = fromModelLabel.ifBlank { if (fromProvider == "opencode") "OpenCode" else "Antigravity" }
    val toName = toModelLabel.ifBlank { if (toProvider == "opencode") "OpenCode" else "Antigravity" }
    val stats = buildList {
        if (reusedSession) add("delta")
        if (tokens != null && tokens > 0) add("~${formatTokensCompact(tokens.toLong())}")
        if (costUsd != null) add(if (costUsd == 0.0) "free" else "$${formatDecimal(costUsd, 3)}")
    }.joinToString(" · ")

    Surface(
        color = palette.bgSurface,
        shape = RoundedCornerShape(10.dp),
        border = BorderStroke(1.dp, palette.border),
        modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
    ) {
        Column(modifier = Modifier.padding(horizontal = 12.dp, vertical = 9.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .onGloballyPositioned { coords ->
                        if (coords.isAttached) headerTopInRoot = coords.positionInRoot().y
                    }
                    .clickable(enabled = briefMarkdown.isNotBlank()) {
                        val next = !expanded
                        expandedBlocks[stableKey] = next
                        if (next) onExpand(headerTopInRoot)
                    },
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                if (briefMarkdown.isNotBlank()) {
                    AgyRotatingChevron(expanded = expanded)
                }
                Text(
                    text = "Handoff: $fromName → $toName",
                    fontSize = 12.5.sp,
                    fontWeight = FontWeight.Medium,
                    color = palette.textPrimary,
                    modifier = Modifier.weight(1f),
                )
                if (stats.isNotBlank()) {
                    Text(
                        text = stats,
                        fontSize = 11.5.sp,
                        fontFamily = fonts.mono,
                        color = palette.textMuted,
                        style = TextStyle(fontFeatureSettings = "tnum"),
                    )
                }
            }
            AgyAnimatedDisclosure(expanded = expanded && briefMarkdown.isNotBlank()) {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    HorizontalDivider(color = palette.borderSubtle)
                    MarkdownView(
                        markdown = briefMarkdown,
                        baseFontSize = 12.5.sp,
                        onOpenFileLink = onOpenFile,
                    )
                }
            }
        }
    }
}

@Composable
private fun ForkBannerDivider(
    stableKey: String,
    parentTitle: String,
    forkMode: String,
    estTokens: Int,
    briefMarkdown: String = "",
    onOpenFile: ((String) -> Unit)? = null,
    expandedBlocks: MutableMap<String, Boolean> = remember { mutableStateMapOf() },
    onExpand: (Float?) -> Unit = {},
) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    val expanded = expandedBlocks[stableKey] ?: false
    var headerTopInRoot by remember(stableKey) { mutableStateOf<Float?>(null) }
    val cleanBrief = briefMarkdown.trim()
    val hasBody = cleanBrief.isNotEmpty()
    val metaLabel = if (forkMode == "native") {
        "native fork"
    } else if (estTokens > 0) {
        "~${formatTokensCompact(estTokens.toLong())} context"
    } else {
        "context handoff"
    }

    Surface(
        color = palette.bgSurface,
        shape = RoundedCornerShape(10.dp),
        border = BorderStroke(1.dp, palette.green),
        modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
    ) {
        Column(modifier = Modifier.padding(horizontal = 12.dp, vertical = 9.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .onGloballyPositioned { coords ->
                        if (coords.isAttached) headerTopInRoot = coords.positionInRoot().y
                    }
                    .clickable(enabled = hasBody) {
                        val next = !expanded
                        expandedBlocks[stableKey] = next
                        if (next) onExpand(headerTopInRoot)
                    },
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(7.dp),
            ) {
                Box(Modifier.size(7.dp).clip(CircleShape).background(palette.green))
                Text(
                    text = "Forked from ${parentTitle.ifBlank { "previous conversation" }}",
                    fontSize = 12.5.sp,
                    fontWeight = FontWeight.Medium,
                    color = palette.textPrimary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                Text(
                    text = metaLabel,
                    fontSize = 11.5.sp,
                    fontFamily = fonts.mono,
                    color = palette.textMuted,
                    style = TextStyle(fontFeatureSettings = "tnum"),
                )
                if (hasBody) {
                    AgyRotatingChevron(expanded = expanded)
                }
            }
            AgyAnimatedDisclosure(expanded = expanded && hasBody) {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    HorizontalDivider(color = palette.borderSubtle)
                    MarkdownView(
                        markdown = cleanBrief,
                        baseFontSize = 12.5.sp,
                        onOpenFileLink = onOpenFile,
                    )
                }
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
    val fonts = LocalAgyFonts.current
    val hasExplicitReject = perm.options.any { opt ->
        opt.kind.contains("reject", ignoreCase = true) ||
            opt.kind.contains("deny", ignoreCase = true) ||
            opt.name.contains("reject", ignoreCase = true) ||
            opt.name.contains("deny", ignoreCase = true)
    }
    Surface(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 6.dp),
        color = palette.bgSurface,
        shape = RoundedCornerShape(12.dp),
        border = BorderStroke(1.dp, palette.amber),
    ) {
        Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(
                text = perm.title.ifBlank { "Approval required: ${perm.toolName}" },
                fontSize = 13.5.sp,
                fontWeight = FontWeight.Medium,
                color = palette.textPrimary,
            )
            val detail = perm.command.ifBlank { perm.description }
            if (detail.isNotBlank()) {
                Surface(
                    color = palette.bgCode,
                    shape = RoundedCornerShape(8.dp),
                    border = BorderStroke(1.dp, palette.borderSubtle),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text(
                        text = detail,
                        fontSize = 12.sp,
                        fontFamily = fonts.mono,
                        color = palette.textSecondary,
                        modifier = Modifier.padding(9.dp),
                    )
                }
            }
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                perm.options.forEach { opt ->
                    val isReject = opt.kind.contains("reject", ignoreCase = true) || opt.kind.contains("deny", ignoreCase = true)
                    AgySurfaceButton(
                        text = opt.name.ifBlank { opt.optionId },
                        dangerOutline = isReject,
                        onClick = { onDecide(perm.requestId, opt.optionId, false) },
                    )
                }
                if (!hasExplicitReject) {
                    AgySurfaceButton(
                        text = "Deny",
                        dangerOutline = true,
                        onClick = { onDecide(perm.requestId, null, true) },
                    )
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
    val questions = pending.questions
    var activeIdx by remember(pending.requestId) { mutableStateOf(0) }
    val singleSelections = remember(pending.requestId) { mutableStateMapOf<Int, String>() }
    val multiSelections = remember(pending.requestId) { mutableStateMapOf<Int, Set<String>>() }
    val boolSelections = remember(pending.requestId) { mutableStateMapOf<Int, Boolean>() }
    val customInputs = remember(pending.requestId) { mutableStateMapOf<Int, String>() }
    val useCustomMap = remember(pending.requestId) { mutableStateMapOf<Int, Boolean>() }

    fun isQuestionAnswered(idx: Int): Boolean {
        val q = questions.getOrNull(idx) ?: return false
        val custom = customInputs[idx]?.trim().orEmpty()
        return when {
            q.multiSelect || q.fieldType == "multi" -> {
                (multiSelections[idx]?.isNotEmpty() == true) ||
                    ((q.allowOther || q.effectiveOtherKey != null || q.options.isEmpty()) && custom.isNotEmpty())
            }
            q.options.isNotEmpty() -> {
                if (useCustomMap[idx] == true) custom.isNotEmpty()
                else !singleSelections[idx].isNullOrBlank()
            }
            q.fieldType == "boolean" -> boolSelections[idx] != null
            q.fieldType == "number" -> custom.toDoubleOrNull() != null
            else -> custom.isNotEmpty()
        }
    }

    val safeIdx = activeIdx.coerceIn(0, (questions.size - 1).coerceAtLeast(0))
    val currentQ = questions.getOrNull(safeIdx)
    val isMultiStep = questions.size > 1
    val isLastStep = safeIdx >= questions.lastIndex
    val canAdvance = questions.isEmpty() || isQuestionAnswered(safeIdx)
    val canSubmit = questions.isEmpty() || questions.indices.all { idx ->
        val q = questions[idx]
        !q.required || isQuestionAnswered(idx)
    } && questions.indices.any { isQuestionAnswered(it) }

    Surface(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 6.dp),
        color = palette.bgSurface,
        shape = RoundedCornerShape(12.dp),
        border = BorderStroke(1.dp, palette.accent),
    ) {
        Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = pending.message.ifBlank { "Agent needs your input" },
                    fontSize = 13.5.sp,
                    fontWeight = FontWeight.Medium,
                    color = palette.textPrimary,
                    modifier = Modifier.weight(1f),
                )
                if (isMultiStep) {
                    Text(
                        text = "${safeIdx + 1} / ${questions.size}",
                        fontSize = 11.5.sp,
                        fontFamily = LocalAgyFonts.current.mono,
                        color = palette.textMuted,
                        style = TextStyle(fontFeatureSettings = "tnum"),
                    )
                }
            }

            if (isMultiStep) {
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    questions.forEachIndexed { idx, _ ->
                        val answered = isQuestionAnswered(idx)
                        val active = idx == safeIdx
                        Surface(
                            color = when {
                                active -> palette.accent
                                answered -> palette.bgSurfaceHover
                                else -> palette.bgCanvas
                            },
                            shape = RoundedCornerShape(7.dp),
                            border = BorderStroke(1.dp, if (active) palette.accent else palette.border),
                            modifier = Modifier.clip(RoundedCornerShape(7.dp)).clickable { activeIdx = idx },
                        ) {
                            Text(
                                text = if (answered && !active) "Q${idx + 1} ✓" else "Q${idx + 1}",
                                fontSize = 11.5.sp,
                                fontWeight = if (active) FontWeight.Medium else FontWeight.Normal,
                                color = if (active) palette.onAccent else palette.textPrimary,
                                modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                            )
                        }
                    }
                }
            }

            if (currentQ != null) {
                val idx = safeIdx
                val q = currentQ
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(
                        text = q.displayPrompt.ifBlank { "Question ${idx + 1}" },
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Medium,
                        color = palette.textPrimary,
                    )
                    if (q.description.isNotBlank() && q.description != q.displayPrompt) {
                        Text(
                            text = q.description,
                            fontSize = 12.sp,
                            color = palette.textSecondary,
                        )
                    }

                    when {
                        q.options.isNotEmpty() -> {
                            FlowRow(
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                q.options.forEach { opt ->
                                    val selected = if (q.multiSelect || q.fieldType == "multi") {
                                        opt.value in (multiSelections[idx] ?: emptySet())
                                    } else {
                                        useCustomMap[idx] != true && singleSelections[idx] == opt.value
                                    }
                                    Surface(
                                        color = if (selected) palette.accent else palette.bgCanvas,
                                        shape = RoundedCornerShape(8.dp),
                                        border = BorderStroke(1.dp, if (selected) palette.accent else palette.border),
                                        modifier = Modifier.clip(RoundedCornerShape(8.dp)).clickable {
                                            if (q.multiSelect || q.fieldType == "multi") {
                                                val cur = multiSelections[idx] ?: emptySet()
                                                multiSelections[idx] = if (opt.value in cur) cur - opt.value else cur + opt.value
                                            } else {
                                                useCustomMap[idx] = false
                                                singleSelections[idx] = opt.value
                                            }
                                        },
                                    ) {
                                        Text(
                                            text = opt.displayLabel,
                                            fontSize = 12.5.sp,
                                            color = if (selected) palette.onAccent else palette.textPrimary,
                                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                                        )
                                    }
                                }
                            }
                            if (q.allowOther || q.effectiveOtherKey != null) {
                                AgyFlatInput(
                                    value = customInputs[idx] ?: "",
                                    onValueChange = { next ->
                                        customInputs[idx] = next
                                        if (!q.multiSelect && q.fieldType != "multi") {
                                            useCustomMap[idx] = next.isNotBlank()
                                            if (next.isNotBlank()) singleSelections.remove(idx)
                                        }
                                    },
                                    placeholder = q.otherPlaceholder.ifBlank { "Or type your own answer..." },
                                )
                            }
                        }

                        q.fieldType == "boolean" -> {
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                listOf(true to "Yes", false to "No").forEach { (bVal, label) ->
                                    val selected = boolSelections[idx] == bVal
                                    Surface(
                                        color = if (selected) palette.accent else palette.bgCanvas,
                                        shape = RoundedCornerShape(8.dp),
                                        border = BorderStroke(1.dp, if (selected) palette.accent else palette.border),
                                        modifier = Modifier.clip(RoundedCornerShape(8.dp)).clickable {
                                            boolSelections[idx] = bVal
                                        },
                                    ) {
                                        Text(
                                            text = label,
                                            fontSize = 12.5.sp,
                                            color = if (selected) palette.onAccent else palette.textPrimary,
                                            modifier = Modifier.padding(horizontal = 14.dp, vertical = 6.dp),
                                        )
                                    }
                                }
                            }
                        }

                        else -> {
                            AgyFlatInput(
                                value = customInputs[idx] ?: "",
                                onValueChange = { customInputs[idx] = it },
                                placeholder = if (q.fieldType == "number") "Enter a number..."
                                else q.otherPlaceholder.ifBlank { "Type your answer..." },
                                mono = q.fieldType == "number",
                            )
                        }
                    }
                }
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                AgySurfaceButton(
                    text = "Skip",
                    onClick = { onSubmit(pending.requestId, emptyList(), null, true) },
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (isMultiStep && safeIdx > 0) {
                        AgySurfaceButton(
                            text = "Back",
                            onClick = { activeIdx = (safeIdx - 1).coerceAtLeast(0) },
                        )
                    }
                    if (isMultiStep && !isLastStep) {
                        AgySurfaceButton(
                            text = "Next",
                            accentFill = true,
                            enabled = canAdvance,
                            onClick = { activeIdx = (safeIdx + 1).coerceAtMost(questions.lastIndex) },
                        )
                    } else {
                        AgySurfaceButton(
                            text = "Submit",
                            accentFill = true,
                            enabled = canSubmit,
                            onClick = {
                                val answers = questions.mapIndexed { idx, q ->
                                    val custom = customInputs[idx]?.trim().orEmpty()
                                    val valToLabel = q.options.associate { it.value to it.displayLabel }
                                    when {
                                        q.multiSelect || q.fieldType == "multi" -> {
                                            val chosen = (multiSelections[idx] ?: emptySet())
                                                .map { valToLabel[it] ?: it }
                                                .toMutableList()
                                            if (custom.isNotBlank()) chosen.add(custom)
                                            chosen.joinToString(", ")
                                        }
                                        q.options.isNotEmpty() -> {
                                            if (useCustomMap[idx] == true && custom.isNotBlank()) custom
                                            else singleSelections[idx]?.let { valToLabel[it] ?: it } ?: custom
                                        }
                                        q.fieldType == "boolean" -> {
                                            when (boolSelections[idx]) {
                                                true -> "Yes"
                                                false -> "No"
                                                null -> ""
                                            }
                                        }
                                        else -> custom
                                    }
                                }
                                val contentMap = if (pending.isElicitation || questions.any { it.effectiveKey.isNotBlank() }) {
                                    buildMap<String, JsonElement> {
                                        questions.forEachIndexed { idx, q ->
                                            val field = q.effectiveKey.ifBlank { "q${idx + 1}" }
                                            val otherField = q.effectiveOtherKey
                                            val custom = customInputs[idx]?.trim().orEmpty()
                                            when {
                                                q.multiSelect || q.fieldType == "multi" -> {
                                                    val chosen = (multiSelections[idx] ?: emptySet()).toList()
                                                    if (chosen.isNotEmpty()) {
                                                        put(field, JsonArray(chosen.map { JsonPrimitive(it) }))
                                                    }
                                                    if (!otherField.isNullOrBlank() && custom.isNotBlank()) {
                                                        put(otherField, JsonPrimitive(custom))
                                                    }
                                                }
                                                q.options.isNotEmpty() -> {
                                                    if (useCustomMap[idx] == true && custom.isNotBlank() && !otherField.isNullOrBlank()) {
                                                        put(otherField, JsonPrimitive(custom))
                                                    } else {
                                                        val chosen = singleSelections[idx]
                                                        if (!chosen.isNullOrBlank()) {
                                                            put(field, JsonPrimitive(chosen))
                                                        } else if (custom.isNotBlank() && !otherField.isNullOrBlank()) {
                                                            put(otherField, JsonPrimitive(custom))
                                                        }
                                                    }
                                                }
                                                q.fieldType == "boolean" -> {
                                                    boolSelections[idx]?.let { put(field, JsonPrimitive(it)) }
                                                }
                                                q.fieldType == "number" -> {
                                                    val num = custom.toDoubleOrNull()
                                                    if (num != null) {
                                                        if (num % 1.0 == 0.0) put(field, JsonPrimitive(num.toLong()))
                                                        else put(field, JsonPrimitive(num))
                                                    }
                                                }
                                                else -> {
                                                    if (custom.isNotBlank()) put(field, JsonPrimitive(custom))
                                                }
                                            }
                                        }
                                    }
                                } else null
                                onSubmit(pending.requestId, answers, contentMap, false)
                            },
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun TurnChecklistCard(
    stableKey: String,
    title: String,
    steps: List<ChecklistStep>,
    defaultExpanded: Boolean,
    expandedBlocks: MutableMap<String, Boolean> = remember { mutableStateMapOf() },
    onExpandWithTop: (Float?) -> Unit = {},
) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    val expanded = expandedBlocks[stableKey] ?: defaultExpanded
    var headerTopInRoot by remember(stableKey) { mutableStateOf<Float?>(null) }
    val activeStep = steps.firstOrNull { it.status == "in_progress" }
    val summary = formatChecklistSummary(steps)
    val metaTitle = activeStep?.title?.takeIf { it.isNotBlank() } ?: title.ifBlank { "Turn Plan" }

    Surface(
        color = palette.bgSurface,
        shape = RoundedCornerShape(13.dp),
        border = BorderStroke(1.dp, palette.border),
        modifier = Modifier.fillMaxWidth().padding(top = 4.dp),
    ) {
        Column(modifier = Modifier.fillMaxWidth()) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .onGloballyPositioned { coords ->
                        if (coords.isAttached) headerTopInRoot = coords.positionInRoot().y
                    }
                    .clickable {
                        val next = !expanded
                        expandedBlocks[stableKey] = next
                        if (next) onExpandWithTop(headerTopInRoot)
                    }
                    .padding(horizontal = 12.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                AgyRotatingChevron(expanded = expanded)
                Text(
                    text = summary,
                    fontSize = 12.5.sp,
                    fontFamily = fonts.mono,
                    color = palette.textPrimary,
                    maxLines = 1,
                    style = TextStyle(fontFeatureSettings = "tnum"),
                )
                Text(
                    text = metaTitle,
                    fontSize = 12.5.sp,
                    color = palette.textSecondary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                Surface(
                    color = androidx.compose.ui.graphics.Color.Transparent,
                    shape = RoundedCornerShape(7.dp),
                    border = BorderStroke(1.dp, palette.border),
                    modifier = Modifier
                        .clip(RoundedCornerShape(7.dp))
                        .clickable {
                            val next = !expanded
                            expandedBlocks[stableKey] = next
                            if (next) onExpandWithTop(headerTopInRoot)
                        },
                ) {
                    Text(
                        text = if (expanded) "Collapse" else "Expand",
                        fontSize = 12.sp,
                        color = palette.textSecondary,
                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
                    )
                }
            }
            AgyAnimatedDisclosure(expanded = expanded) {
                Column(modifier = Modifier.fillMaxWidth()) {
                    HorizontalDivider(color = palette.borderSubtle)
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 12.dp, vertical = 8.dp),
                        verticalArrangement = Arrangement.spacedBy(5.dp),
                    ) {
                        steps.forEach { step ->
                            val (glyph, color) = when (step.status) {
                                "done" -> "✓" to palette.green
                                "in_progress" -> "●" to palette.accent
                                "failed" -> "×" to palette.red
                                "skipped" -> "–" to palette.textMuted
                                else -> "○" to palette.textMuted
                            }
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(glyph, fontSize = 12.sp, color = color)
                                Text(
                                    text = step.title,
                                    fontSize = 12.5.sp,
                                    color = if (step.status == "done" || step.status == "skipped") palette.textSecondary else palette.textPrimary,
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

data class WorkingPhase(
    val label: String,
    val detail: String = "",
    val kind: String = "working",
)

/**
 * Mirrors deriveWorkingPhase() in public/app.js:4772-4857 1:1.
 */
fun deriveWorkingPhase(
    messages: List<TurnMessage>,
    compacting: Boolean = false,
    hasPendingPermissions: Boolean = false,
    hasPendingQuestions: Boolean = false,
): WorkingPhase {
    if (compacting) return WorkingPhase(label = "Compacting context", kind = "compacting")
    if (hasPendingPermissions) return WorkingPhase(label = "Waiting for approval", kind = "waiting")
    if (hasPendingQuestions) return WorkingPhase(label = "Waiting for your answer", kind = "waiting")

    val tailAsst = messages.lastOrNull { it.role == "assistant" }
    val blocks = tailAsst?.blocks.orEmpty()
    for (i in blocks.lastIndex downTo 0) {
        val blk = blocks[i]
        when (blk.type) {
            "question" -> if (!blk.resolved) {
                return WorkingPhase(label = "Waiting for your answer", kind = "waiting")
            }
            "subagents" -> {
                val running = blk.items.mapNotNull { it as? JsonObject }
                    .filter { it["status"]?.jsonPrimitive?.contentOrNull == "running" }
                if (running.isNotEmpty()) {
                    val lastRole = running.last()["role"]?.jsonPrimitive?.contentOrNull.orEmpty()
                    return WorkingPhase(
                        label = "Coordinating subagents",
                        detail = if (running.size > 1) "${running.size} active" else lastRole,
                        kind = "subagents",
                    )
                }
            }
            "commands" -> {
                val runningCmds = blk.items.mapNotNull { it as? JsonObject }.filter { item ->
                    val status = item["status"]?.jsonPrimitive?.contentOrNull.orEmpty()
                    val exitCode = item["exitCode"]?.jsonPrimitive?.intOrNull
                    exitCode == null && status != "completed" && status != "failed"
                }
                if (runningCmds.isNotEmpty()) {
                    val cmd = runningCmds.last()["command"]?.jsonPrimitive?.contentOrNull.orEmpty()
                    val det = if (cmd.length > 44) "${cmd.take(43)}…" else cmd
                    return WorkingPhase(label = "Running command", detail = det, kind = "command")
                }
            }
            "reads" -> {
                val runningReads = blk.items.mapNotNull { it as? JsonObject }
                    .filter { it["status"]?.jsonPrimitive?.contentOrNull == "in_progress" }
                if (runningReads.isNotEmpty()) {
                    val f = runningReads.last()["file"]?.jsonPrimitive?.contentOrNull.orEmpty()
                    return WorkingPhase(
                        label = "Exploring files",
                        detail = if (f.isNotBlank()) truncatePathTail(f, 36) else "",
                        kind = "read",
                    )
                }
            }
            "edit" -> {
                if (blk.status.isNotBlank() && blk.status != "completed" && blk.status != "failed") {
                    return WorkingPhase(
                        label = "Editing file",
                        detail = if (blk.file.isNotBlank()) truncatePathTail(blk.file, 36) else "",
                        kind = "edit",
                    )
                }
            }
            "plan_mode" -> {
                if (blk.status == "pending") {
                    return WorkingPhase(
                        label = if (blk.action == "enter") "Entering plan mode" else "Exiting plan mode",
                        kind = "working",
                    )
                }
            }
            "tool" -> {
                if (blk.status == "pending" || blk.status == "in_progress") {
                    val name = blk.name.ifBlank { "tool" }
                    val det = when {
                        blk.detail.isBlank() -> ""
                        "/" in blk.detail -> truncatePathTail(blk.detail, 36)
                        else -> blk.detail
                    }
                    return WorkingPhase(label = "Running $name", detail = det, kind = "tool")
                }
            }
        }
    }

    val lastBlk = blocks.lastOrNull()
    return when (lastBlk?.type) {
        "thinking" -> WorkingPhase(label = "Thinking", kind = "thinking")
        "prose" -> WorkingPhase(label = "Writing response", kind = "writing")
        else -> WorkingPhase(label = "Working", kind = "working")
    }
}

/**
 * Live streaming activity indicator matching web `.streaming-row` + `progress.working-spinner`
 * (`public/app.js:4944-5018`, `public/styles.css:5453-5459, 6706-6753`).
 */
@Composable
fun StreamingStatusRow(
    phase: WorkingPhase,
    busyStartedAt: Long?,
    modifier: Modifier = Modifier,
) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    var elapsedSec by remember(busyStartedAt) {
        mutableStateOf(
            busyStartedAt?.let { ((currentEpochMillis() - it) / 1000L).coerceAtLeast(0L) } ?: 0L,
        )
    }
    LaunchedEffect(busyStartedAt) {
        val started = busyStartedAt ?: currentEpochMillis()
        while (true) {
            elapsedSec = ((currentEpochMillis() - started) / 1000L).coerceAtLeast(0L)
            delay(1000L)
        }
    }
    val elapsedText = if (elapsedSec < 60L) "${elapsedSec}s" else "${elapsedSec / 60L}m ${elapsedSec % 60L}s"

    Row(
        modifier = modifier.fillMaxWidth().padding(vertical = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        if (phase.kind == "waiting") {
            Box(
                modifier = Modifier
                    .size(8.dp)
                    .clip(CircleShape)
                    .background(palette.amber),
            )
        } else {
            val transition = rememberInfiniteTransition(label = "working-spinner")
            val angle by transition.animateFloat(
                initialValue = 0f,
                targetValue = 360f,
                animationSpec = infiniteRepeatable(
                    animation = tween(durationMillis = 850, easing = LinearEasing),
                    repeatMode = RepeatMode.Restart,
                ),
                label = "working-spinner-angle",
            )
            val trackColor = palette.border
            val arcColor = palette.accent
            Canvas(modifier = Modifier.size(14.dp)) {
                val strokePx = 2.dp.toPx()
                val inset = strokePx / 2f
                val arcSize = Size(size.width - strokePx, size.height - strokePx)
                val topLeft = Offset(inset, inset)
                drawArc(
                    color = trackColor,
                    startAngle = 0f,
                    sweepAngle = 360f,
                    useCenter = false,
                    topLeft = topLeft,
                    size = arcSize,
                    style = Stroke(width = strokePx),
                )
                drawArc(
                    color = arcColor,
                    startAngle = angle - 90f,
                    sweepAngle = 95f,
                    useCenter = false,
                    topLeft = topLeft,
                    size = arcSize,
                    style = Stroke(width = strokePx, cap = StrokeCap.Round),
                )
            }
        }
        Text(
            text = "${phase.label}...",
            fontSize = 12.5.sp,
            fontWeight = FontWeight.Medium,
            color = palette.textPrimary,
            maxLines = 1,
        )
        if (phase.detail.isNotBlank()) {
            Text(
                text = phase.detail,
                fontSize = 11.5.sp,
                fontFamily = fonts.mono,
                color = palette.textMuted,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f, fill = false),
            )
        }
        Text(
            text = elapsedText,
            fontSize = 11.5.sp,
            fontFamily = fonts.mono,
            color = palette.textMuted,
            maxLines = 1,
            style = TextStyle(fontFeatureSettings = "tnum"),
        )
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
