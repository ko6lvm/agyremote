package org.ko6lvm.agyremote.shared.ui

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.ContentTransform
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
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
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.ln
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin
import org.ko6lvm.agyremote.shared.copyToClipboard
import org.ko6lvm.agyremote.shared.model.FileTreeNode
import org.ko6lvm.agyremote.shared.model.GitChangedFile
import org.ko6lvm.agyremote.shared.net.WsConnectionState
import org.ko6lvm.agyremote.shared.state.AgyAppState
import org.ko6lvm.agyremote.shared.state.InspectorTab
import org.ko6lvm.agyremote.shared.terminal.TERM_FLAG_BOLD
import org.ko6lvm.agyremote.shared.terminal.TERM_FLAG_DIM
import org.ko6lvm.agyremote.shared.terminal.TERM_FLAG_INVERSE
import org.ko6lvm.agyremote.shared.terminal.TERM_FLAG_ITALIC
import org.ko6lvm.agyremote.shared.terminal.TERM_FLAG_STRIKE
import org.ko6lvm.agyremote.shared.terminal.TERM_FLAG_UNDERLINE
import org.ko6lvm.agyremote.shared.terminal.TermCell
import org.ko6lvm.agyremote.shared.terminal.TermColor
import org.ko6lvm.agyremote.shared.terminal.TerminalBuffer
import org.ko6lvm.agyremote.shared.ui.components.AgyAnimatedDisclosure
import org.ko6lvm.agyremote.shared.ui.components.AgyFlatInput
import org.ko6lvm.agyremote.shared.ui.components.AgyIconButton
import org.ko6lvm.agyremote.shared.ui.components.AgyIcons
import org.ko6lvm.agyremote.shared.ui.components.AgyRotatingChevron
import org.ko6lvm.agyremote.shared.ui.components.AgySearchInput
import org.ko6lvm.agyremote.shared.ui.components.AgySegmentedControl
import org.ko6lvm.agyremote.shared.ui.components.AgySurfaceButton
import org.ko6lvm.agyremote.shared.ui.theme.AgyPalette
import org.ko6lvm.agyremote.shared.ui.theme.LocalAgyFonts
import org.ko6lvm.agyremote.shared.ui.theme.LocalAgyPalette

@Composable
fun InspectorPanel(
    state: AgyAppState,
    terminalBuffer: TerminalBuffer,
    onSelectTab: (InspectorTab) -> Unit,
    onClose: () -> Unit,
    onRefreshEnvironment: () -> Unit,
    onSyncQuota: () -> Unit,
    onOpenStepTimeline: () -> Unit,
    onOpenUsage: () -> Unit = {},
    onRefreshChanges: () -> Unit,
    onRefreshFileTree: (String) -> Unit,
    onOpenFile: (String, String) -> Unit,
    onCloseFile: () -> Unit,
    onRefreshSwarm: () -> Unit,
    onSetSwarmSubView: (String) -> Unit = {},
    onJumpToSession: (String) -> Unit,
    onTerminalInput: (String) -> Unit,
    onTerminalSignal: (String) -> Unit,
    onTerminalClear: () -> Unit,
    onTerminalRestart: () -> Unit,
    openFileModifier: Modifier = Modifier,
    modifier: Modifier = Modifier,
) {
    val palette = LocalAgyPalette.current
    val insp = state.inspector
    val changesCount = insp.changes?.files?.size ?: 0
    val swarmData = insp.swarm
    val swarmAvailable = swarmData?.available == true
    val swarmMsgCount = swarmData?.messages?.size ?: 0
    val swarmDotColor = when {
        (swarmData?.workingCount ?: 0) > 0 -> palette.green
        (swarmData?.waitingCount ?: 0) > 0 -> palette.amber
        else -> palette.textMuted
    }

    Column(
        modifier = modifier
            .fillMaxSize()
            .background(palette.bgSidebar),
    ) {
        // Tab bar + close icon button (matches web inspector-tabs)
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 8.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Row(
                modifier = Modifier
                    .weight(1f)
                    .horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                InspectorTab.entries.forEach { tab ->
                    val active = insp.activeTab == tab
                    val icon = when (tab) {
                        InspectorTab.Environment -> AgyIcons.Cpu
                        InspectorTab.Changes -> AgyIcons.GitBranch
                        InspectorTab.Swarm -> AgyIcons.Users
                        InspectorTab.Terminal -> AgyIcons.Terminal
                        InspectorTab.Files -> AgyIcons.Folder
                    }
                    val label = when {
                        tab == InspectorTab.Changes && changesCount > 0 -> "${tab.label} $changesCount"
                        tab == InspectorTab.Swarm && swarmAvailable -> "${tab.label} $swarmMsgCount"
                        else -> tab.label
                    }
                    Surface(
                        color = if (active) palette.bgSurface else Color.Transparent,
                        shape = RoundedCornerShape(8.dp),
                        border = BorderStroke(1.dp, if (active) palette.border else Color.Transparent),
                        modifier = Modifier.clip(RoundedCornerShape(8.dp)).clickable { onSelectTab(tab) },
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 5.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(4.dp),
                        ) {
                            if (tab == InspectorTab.Swarm && swarmAvailable) {
                                Box(
                                    modifier = Modifier
                                        .size(6.dp)
                                        .clip(CircleShape)
                                        .background(swarmDotColor),
                                )
                            } else {
                                Icon(
                                    imageVector = icon,
                                    contentDescription = null,
                                    tint = if (active) palette.textPrimary else palette.textMuted,
                                    modifier = Modifier.size(13.dp),
                                )
                            }
                            Text(
                                text = label,
                                fontSize = 12.sp,
                                fontWeight = if (active) FontWeight.Medium else FontWeight.Normal,
                                style = TextStyle(fontFeatureSettings = "tnum"),
                                color = if (active) palette.textPrimary else palette.textSecondary,
                                maxLines = 1,
                                softWrap = false,
                            )
                        }
                    }
                }
            }
            AgyIconButton(
                icon = AgyIcons.Close,
                contentDescription = "Close workspace inspector",
                size = 30.dp,
                iconSize = 15.dp,
                onClick = onClose,
            )
        }
        HorizontalDivider(color = palette.borderSubtle)

        val density = LocalDensity.current
        AnimatedContent(
            targetState = insp.activeTab,
            modifier = Modifier.weight(1f).fillMaxWidth(),
            transitionSpec = {
                inspectorTabSlideSpec(
                    density = density,
                    forward = targetState.ordinal >= initialState.ordinal,
                )
            },
            label = "inspectorTabContent",
        ) { activeTab ->
            when (activeTab) {
                InspectorTab.Environment -> EnvironmentTabView(
                    state = state,
                    onRefresh = onRefreshEnvironment,
                    onSyncQuota = onSyncQuota,
                    onOpenUsage = onOpenUsage,
                    onOpenStepTimeline = onOpenStepTimeline,
                    onOpenArtifact = { path, src ->
                        onSelectTab(InspectorTab.Files)
                        onOpenFile(path, src)
                    },
                )

                InspectorTab.Changes -> ChangesTabView(
                    state = state,
                    onRefresh = onRefreshChanges,
                )

                InspectorTab.Files -> FilesTabView(
                    state = state,
                    onRefreshFolder = onRefreshFileTree,
                    onOpenFile = onOpenFile,
                    onCloseFile = onCloseFile,
                    openFileModifier = openFileModifier,
                )

                InspectorTab.Swarm -> SwarmTabView(
                    state = state,
                    onRefresh = onRefreshSwarm,
                    onSetSubView = onSetSwarmSubView,
                    onJumpToSession = onJumpToSession,
                )

                InspectorTab.Terminal -> TerminalTabView(
                    state = state,
                    terminalBuffer = terminalBuffer,
                    onSendInput = onTerminalInput,
                    onSignal = onTerminalSignal,
                    onClear = onTerminalClear,
                    onRestart = onTerminalRestart,
                )
            }
        }
    }
}

private val InspectorTabEasing = CubicBezierEasing(0.2f, 0f, 0f, 1f)

internal fun inspectorTabSlideSpec(density: Density, forward: Boolean): ContentTransform {
    val slidePx = with(density) { 10.dp.roundToPx() }
    val enter = fadeIn(tween(durationMillis = 140, easing = InspectorTabEasing)) +
        slideInHorizontally(tween(durationMillis = 140, easing = InspectorTabEasing)) {
            if (forward) slidePx else -slidePx
        }
    val exit = fadeOut(tween(durationMillis = 110, easing = InspectorTabEasing)) +
        slideOutHorizontally(tween(durationMillis = 110, easing = InspectorTabEasing)) {
            if (forward) -slidePx else slidePx
        }
    return ContentTransform(
        targetContentEnter = enter,
        initialContentExit = exit,
        sizeTransform = null,
    )
}

internal fun inspectorSyncQuotaButtonText(syncing: Boolean): String =
    if (syncing) "Syncing..." else "Sync quota"

internal fun inspectorExpiredQuotaPrompt(): String = "Sync quota to refresh"

private fun inferModelBrandForInspector(modelName: String): String? {
    val m = modelName.lowercase()
    return when {
        "orchestrator" in m || "custom" in m && "agy" in m -> "agyremote"
        "claude" in m || "opus" in m || "sonnet" in m || "haiku" in m -> "claude"
        "gemini" in m || "flash" in m -> "gemini"
        else -> null
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun EnvironmentTabView(
    state: AgyAppState,
    onRefresh: () -> Unit,
    onSyncQuota: () -> Unit,
    onOpenUsage: () -> Unit,
    onOpenStepTimeline: () -> Unit,
    onOpenArtifact: (String, String) -> Unit,
) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    val insp = state.inspector
    val env = insp.environment
    val quota = insp.quota
    val tnumStyle = remember { TextStyle(fontFeatureSettings = "tnum") }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                modifier = Modifier.weight(1f),
            ) {
                Text("Environment", fontSize = 13.5.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
                val showHostBadge = state.nodes.isNotEmpty() || env?.nodeOnline == false || state.activeOffline
                if (showHostBadge) {
                    val hostLabel = env?.nodeLabel?.takeIf { it.isNotBlank() }
                        ?: state.activeSession?.nodeLabel?.takeIf { it.isNotBlank() }
                        ?: state.localNodeLabel
                    val online = (env?.nodeOnline ?: true) && !state.activeOffline
                    Surface(
                        shape = RoundedCornerShape(6.dp),
                        color = if (online) palette.bgSurface else palette.usageTintAmber,
                        border = BorderStroke(1.dp, if (online) palette.borderSubtle else palette.amber),
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(4.dp),
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(6.dp)
                                    .clip(CircleShape)
                                    .background(if (online) palette.green else palette.amber),
                            )
                            Text(
                                text = if (online) hostLabel else "$hostLabel · offline",
                                fontSize = 10.5.sp,
                                color = if (online) palette.textSecondary else palette.amber,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                }
            }
            AgyIconButton(
                icon = AgyIcons.Refresh,
                contentDescription = "Refresh environment",
                size = 28.dp,
                iconSize = 14.dp,
                onClick = onRefresh,
            )
        }

        if (env != null) {
            Surface(
                color = palette.bgSurface,
                shape = RoundedCornerShape(10.dp),
                border = BorderStroke(1.dp, palette.borderSubtle),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Column(modifier = Modifier.padding(11.dp), verticalArrangement = Arrangement.spacedBy(7.dp)) {
                    env.environment.forEach { pair ->
                        if (pair.size >= 2) {
                            val isModelRow = pair[0].equals("Model", ignoreCase = true)
                            val brand = if (isModelRow) inferModelBrandForInspector(pair[1]) else null
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(pair[0], fontSize = 12.sp, color = palette.textMuted)
                                Spacer(Modifier.width(10.dp))
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(5.dp),
                                ) {
                                    if (brand != null) {
                                        ModelBrandIcon(brand = brand, modifier = Modifier.size(12.dp))
                                    }
                                    Text(
                                        text = pair[1],
                                        fontSize = 12.sp,
                                        fontFamily = fonts.mono,
                                        color = palette.textPrimary,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                }
                            }
                        }
                    }
                }
            }

            env.context?.let { ctx ->
                Surface(
                    color = palette.bgSurface,
                    shape = RoundedCornerShape(10.dp),
                    border = BorderStroke(1.dp, palette.borderSubtle),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Column(modifier = Modifier.padding(11.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text("Context window", fontSize = 12.5.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
                            Text(
                                text = "${formatTokensCompact(ctx.used)} / ${formatTokensCompact(ctx.size)} (${ctx.usedPct}%)",
                                fontSize = 11.5.sp,
                                fontFamily = fonts.mono,
                                style = tnumStyle,
                                color = palette.textSecondary,
                            )
                        }
                        val targetCtxFrac = (ctx.usedPct.coerceIn(0, 100)) / 100f
                        val animatedCtxFrac by animateFloatAsState(
                            targetValue = targetCtxFrac,
                            animationSpec = tween(durationMillis = 280, easing = InspectorTabEasing),
                            label = "inspectorContextFill",
                        )
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(7.dp)
                                .clip(RoundedCornerShape(4.dp))
                                .background(palette.bgCode),
                        ) {
                            val barColor = when {
                                ctx.usedPct >= 85 -> palette.red
                                ctx.usedPct >= 65 -> palette.amber
                                else -> palette.accent
                            }
                            Box(
                                modifier = Modifier
                                    .fillMaxWidth(animatedCtxFrac)
                                    .fillMaxHeight()
                                    .background(barColor),
                            )
                        }
                        if (ctx.breakdown.isNotEmpty()) {
                            ctx.breakdown.forEach { seg ->
                                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                    Text(seg.label, fontSize = 11.5.sp, color = palette.textSecondary)
                                    Text(
                                        text = "${formatTokensCompact(seg.tokens)} (${formatDecimal(seg.pct, 1)}%)",
                                        fontSize = 11.5.sp,
                                        fontFamily = fonts.mono,
                                        style = tnumStyle,
                                        color = palette.textMuted,
                                    )
                                }
                            }
                        }
                        val freeTok = ctx.freeTokens.takeIf { it > 0 } ?: (ctx.size - ctx.used).coerceAtLeast(0L)
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text("Free space", fontSize = 11.5.sp, color = palette.textMuted)
                            Text(
                                text = "${formatTokensCompact(freeTok)} (${(100 - ctx.usedPct).coerceIn(0, 100)}%)",
                                fontSize = 11.5.sp,
                                fontFamily = fonts.mono,
                                style = tnumStyle,
                                color = palette.green,
                            )
                        }
                        if (ctx.topConsumers.isNotEmpty()) {
                            HorizontalDivider(color = palette.borderSubtle)
                            Text("Largest items in context", fontSize = 11.5.sp, fontWeight = FontWeight.Medium, color = palette.textSecondary)
                            ctx.topConsumers.take(6).forEach { item ->
                                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                    Text(
                                        text = item.label,
                                        fontSize = 11.5.sp,
                                        fontFamily = fonts.mono,
                                        color = palette.textPrimary,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                        modifier = Modifier.weight(1f),
                                    )
                                    Spacer(Modifier.width(8.dp))
                                    Text(
                                        text = formatTokensCompact(item.tokens),
                                        fontSize = 11.sp,
                                        fontFamily = fonts.mono,
                                        style = tnumStyle,
                                        color = palette.textMuted,
                                    )
                                }
                            }
                        }
                        val sessSum = env.usageSummary
                        val callsCount = sessSum?.calls ?: ctx.calls
                        val estCost = sessSum?.costUsd ?: ctx.estCostUsd
                        if (estCost > 0 || callsCount > 0) {
                            HorizontalDivider(color = palette.borderSubtle)
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Column {
                                    Text("Session totals", fontSize = 11.5.sp, color = palette.textMuted)
                                    Text(
                                        text = "$callsCount calls · $${formatDecimal(estCost, 3)}" +
                                            if (sessSum != null && sessSum.totalTokens > 0) " · ${formatTokensCompact(sessSum.totalTokens)} tok" else "",
                                        fontSize = 11.5.sp,
                                        fontFamily = fonts.mono,
                                        style = tnumStyle,
                                        color = palette.textSecondary,
                                    )
                                }
                                AgySurfaceButton(
                                    text = "Step timeline",
                                    onClick = onOpenStepTimeline,
                                )
                            }
                        }
                    }
                }
            }

            if (env.loaded.isNotEmpty()) {
                Text("Loaded context (${env.loaded.size})", fontSize = 12.sp, fontWeight = FontWeight.Medium, color = palette.textSecondary)
                Surface(
                    color = palette.bgSurface,
                    shape = RoundedCornerShape(10.dp),
                    border = BorderStroke(1.dp, palette.borderSubtle),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Column(modifier = Modifier.padding(11.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        env.loaded.forEach { item ->
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clickable(enabled = !item.filePath.isNullOrBlank()) {
                                        item.filePath?.let { fp -> onOpenArtifact(fp, item.source ?: "artifacts") }
                                    },
                                horizontalArrangement = Arrangement.SpaceBetween,
                            ) {
                                Text(
                                    text = item.label,
                                    fontSize = 12.sp,
                                    fontFamily = fonts.mono,
                                    color = if (!item.filePath.isNullOrBlank()) palette.blue else palette.textPrimary,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.weight(1f),
                                )
                                Text(item.meta.ifBlank { item.kind }, fontSize = 11.sp, color = palette.textMuted)
                            }
                        }
                    }
                }
            }
        } else if (!insp.loadingEnvironment) {
            Text("Select a conversation to view environment details.", fontSize = 12.5.sp, color = palette.textMuted)
        }

        FlowRow(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(
                text = "Quota buckets",
                fontSize = 13.5.sp,
                fontWeight = FontWeight.Medium,
                color = palette.textPrimary,
                modifier = Modifier.align(Alignment.CenterVertically),
            )
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                AgySurfaceButton(
                    text = "Usage",
                    icon = AgyIcons.BarChart,
                    onClick = onOpenUsage,
                )
                AgySurfaceButton(
                    text = inspectorSyncQuotaButtonText(insp.syncingQuota),
                    icon = AgyIcons.Refresh,
                    enabled = !insp.syncingQuota,
                    onClick = onSyncQuota,
                )
            }
        }

        if (quota != null && quota.buckets.isNotEmpty()) {
            Surface(
                color = palette.bgSurface,
                shape = RoundedCornerShape(10.dp),
                border = BorderStroke(1.dp, palette.borderSubtle),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Column(modifier = Modifier.padding(11.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    quota.buckets.forEach { b ->
                        val usedPct = (100 - b.remainingPct).coerceIn(0, 100)
                        val animatedUsedFrac by animateFloatAsState(
                            targetValue = (usedPct / 100f).coerceIn(0f, 1f),
                            animationSpec = tween(durationMillis = 280, easing = InspectorTabEasing),
                            label = "inspectorQuotaFill",
                        )
                        val barColor = when {
                            b.windowExpired -> palette.textMuted
                            usedPct >= 85 -> palette.red
                            usedPct >= 70 -> palette.amber
                            else -> palette.green
                        }
                        val pctLabel = when {
                            b.windowExpired -> "$usedPct% used · Rolled over"
                            !b.windowActive -> "$usedPct% used · Not started"
                            else -> "$usedPct% used"
                        }
                        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(b.label, fontSize = 12.5.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
                                Text(
                                    text = pctLabel,
                                    fontSize = 11.5.sp,
                                    fontFamily = fonts.mono,
                                    style = tnumStyle,
                                    color = barColor,
                                )
                            }
                            Box(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(6.dp)
                                    .clip(RoundedCornerShape(3.dp))
                                    .background(palette.bgCode),
                            ) {
                                Box(
                                    modifier = Modifier
                                        .fillMaxWidth(animatedUsedFrac)
                                        .fillMaxHeight()
                                        .background(barColor),
                                )
                            }
                            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                Text(
                                    text = when {
                                        b.windowExpired -> inspectorExpiredQuotaPrompt()
                                        !b.windowActive -> "Idle"
                                        else -> b.burnLabel
                                    },
                                    fontSize = 11.sp,
                                    style = tnumStyle,
                                    color = if (b.windowExpired) palette.amber else palette.textMuted,
                                )
                                Text(b.resetLabel, fontSize = 11.sp, style = tnumStyle, color = palette.textMuted)
                            }
                        }
                    }
                }
            }
        } else if (quota?.error != null) {
            Text(quota.error, fontSize = 11.5.sp, color = palette.amber)
        }
    }
}

@Composable
private fun ChangesTabView(
    state: AgyAppState,
    onRefresh: () -> Unit,
) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    val insp = state.inspector
    val changes = insp.changes
    var filterQuery by remember(state.activeSessionId) { mutableStateOf("") }
    var expandAll by remember(state.activeSessionId) { mutableStateOf(false) }

    Column(modifier = Modifier.fillMaxSize().padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            val branchText = when {
                changes?.noWorkspace == true -> "No workspace"
                changes?.isGitRepo == true -> "Branch: ${changes.branch ?: "HEAD"}"
                else -> "Git changes"
            }
            Text(branchText, fontSize = 13.5.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                if (changes != null && changes.files.isNotEmpty()) {
                    Text(
                        text = if (expandAll) "Collapse all" else "Expand all",
                        fontSize = 11.5.sp,
                        color = palette.accent,
                        modifier = Modifier.clickable { expandAll = !expandAll }.padding(horizontal = 4.dp),
                    )
                }
                AgyIconButton(icon = AgyIcons.Refresh, contentDescription = "Refresh changes", size = 28.dp, iconSize = 14.dp, onClick = onRefresh)
            }
        }

        if (insp.loadingChanges && changes == null) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                CircularProgressIndicator(Modifier.size(22.dp), strokeWidth = 2.dp, color = palette.accent)
            }
        } else if (changes == null || changes.noWorkspace) {
            Text("This conversation has no local workspace folder.", fontSize = 12.5.sp, color = palette.textMuted)
        } else if (!changes.isGitRepo) {
            Text("Current workspace is not a Git repository.", fontSize = 12.5.sp, color = palette.textMuted)
        } else if (changes.files.isEmpty()) {
            Text("Working tree is clean.", fontSize = 12.5.sp, color = palette.textMuted)
        } else {
            val totalAdd = changes.files.sumOf { it.addCount }
            val totalDel = changes.files.sumOf { it.delCount }
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    "${changes.files.size} changed files",
                    fontSize = 11.5.sp,
                    style = TextStyle(fontFeatureSettings = "tnum"),
                    color = palette.textMuted,
                )
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    if (totalAdd > 0) Text("+$totalAdd", fontSize = 11.5.sp, fontFamily = fonts.mono, style = TextStyle(fontFeatureSettings = "tnum"), color = palette.green)
                    if (totalDel > 0) Text("-$totalDel", fontSize = 11.5.sp, fontFamily = fonts.mono, style = TextStyle(fontFeatureSettings = "tnum"), color = palette.red)
                }
            }
            AgySearchInput(
                value = filterQuery,
                onValueChange = { filterQuery = it },
                placeholder = "Filter changed files...",
            )
            val q = filterQuery.trim().lowercase()
            val visibleFiles = changes.files.filter { q.isEmpty() || it.name.lowercase().contains(q) }
            LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxSize()) {
                items(visibleFiles, key = { it.id.ifBlank { it.name } }) { file ->
                    ChangedFileItem(file = file, forceExpanded = expandAll)
                }
            }
        }
    }
}

@Composable
private fun ChangedFileItem(
    file: GitChangedFile,
    forceExpanded: Boolean = false,
) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    var expanded by remember(file.name, forceExpanded) { mutableStateOf(forceExpanded) }
    var copiedDiff by remember(file.name) { mutableStateOf(false) }

    Surface(
        color = palette.bgSurface,
        shape = RoundedCornerShape(10.dp),
        border = BorderStroke(1.dp, palette.borderSubtle),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(modifier = Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth().clickable { expanded = !expanded }.padding(vertical = 2.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                AgyRotatingChevron(expanded = expanded, size = 14.dp)
                Text(
                    text = file.name,
                    fontSize = 12.sp,
                    fontFamily = fonts.mono,
                    color = palette.textPrimary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                if (file.addCount > 0) Text("+${file.addCount}", fontSize = 11.5.sp, fontFamily = fonts.mono, style = TextStyle(fontFeatureSettings = "tnum"), color = palette.green)
                if (file.delCount > 0) Text("-${file.delCount}", fontSize = 11.5.sp, fontFamily = fonts.mono, style = TextStyle(fontFeatureSettings = "tnum"), color = palette.red)
                Icon(
                    imageVector = if (copiedDiff) AgyIcons.Check else AgyIcons.Copy,
                    contentDescription = "Copy diff",
                    tint = if (copiedDiff) palette.green else palette.textMuted,
                    modifier = Modifier
                        .size(13.dp)
                        .clickable {
                            val textToCopy = file.raw.ifBlank {
                                file.lines.joinToString("\n") { "${it.sig}${it.text}" }
                            }
                            copyToClipboard(textToCopy)
                            copiedDiff = true
                        },
                )
            }
            AgyAnimatedDisclosure(expanded = expanded && file.lines.isNotEmpty()) {
                DiffLinesCard(lines = file.lines)
            }
        }
    }
}

@Composable
private fun FilesTabView(
    state: AgyAppState,
    onRefreshFolder: (String) -> Unit,
    onOpenFile: (String, String) -> Unit,
    onCloseFile: () -> Unit,
    openFileModifier: Modifier = Modifier,
) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    val insp = state.inspector
    val expandedFolders = remember(state.activeSessionId) { mutableStateMapOf<String, Boolean>() }

    val openFile = insp.openFile
    if (openFile != null) {
        var rawMode by remember(openFile.path) { mutableStateOf(false) }
        Column(modifier = Modifier.fillMaxSize().then(openFileModifier).padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                AgyIconButton(icon = AgyIcons.ChevronLeft, contentDescription = "Back to files", size = 30.dp, iconSize = 15.dp, onClick = onCloseFile)
                Row(
                    modifier = Modifier.weight(1f),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Text(
                        text = openFile.path,
                        fontSize = 12.sp,
                        fontFamily = fonts.mono,
                        color = palette.textPrimary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f, fill = false),
                    )
                    if (openFile.external || openFile.source != "workspace") {
                        val badgeLabel = if (openFile.external || openFile.source == "external") "External" else "Artifact"
                        Surface(
                            shape = RoundedCornerShape(5.dp),
                            color = palette.usageTintAmber,
                            border = BorderStroke(1.dp, palette.borderSubtle),
                        ) {
                            Text(
                                text = badgeLabel,
                                fontSize = 10.sp,
                                fontWeight = FontWeight.Medium,
                                fontFamily = fonts.mono,
                                color = palette.amber,
                                maxLines = 1,
                                modifier = Modifier.padding(horizontal = 5.dp, vertical = 1.dp),
                            )
                        }
                    }
                }
                if (openFile.external || openFile.source != "workspace") {
                    Surface(
                        shape = RoundedCornerShape(6.dp),
                        color = palette.bgSurface,
                        border = BorderStroke(1.dp, palette.borderSubtle),
                        modifier = Modifier.clip(RoundedCornerShape(6.dp)).clickable(onClick = onCloseFile),
                    ) {
                        Text(
                            text = "Back to workspace",
                            fontSize = 10.5.sp,
                            color = palette.textSecondary,
                            modifier = Modifier.padding(horizontal = 6.dp, vertical = 3.dp),
                        )
                    }
                }
                if (openFile.kind == "markdown" && !openFile.binary) {
                    AgySegmentedControl(
                        options = listOf(false to "Preview", true to "Raw"),
                        selected = rawMode,
                        onSelect = { rawMode = it },
                        fillWidth = false,
                    )
                }
                AgyIconButton(icon = AgyIcons.Copy, contentDescription = "Copy file", size = 30.dp, iconSize = 14.dp, onClick = { copyToClipboard(openFile.content) })
            }
            HorizontalDivider(color = palette.borderSubtle)
            if (openFile.isImageFile) {
                Box(modifier = Modifier.weight(1f).verticalScroll(rememberScrollState())) {
                    WorkspaceImageCard(
                        alt = openFile.path.substringAfterLast('/').substringAfterLast('\\'),
                        url = openFile.path,
                        explicitSource = openFile.source,
                    )
                }
            } else if (openFile.binary) {
                Text("Binary file (${openFile.size} bytes) — preview unavailable.", fontSize = 12.5.sp, color = palette.textMuted)
            } else if (openFile.kind == "markdown" && !rawMode) {
                Box(modifier = Modifier.weight(1f).verticalScroll(rememberScrollState())) {
                    MarkdownView(
                        markdown = openFile.content,
                        baseFontSize = 13.5.sp,
                        onOpenFileLink = { target ->
                            onOpenFile(target, if (target.startsWith("artifacts/")) "artifacts" else "workspace")
                        },
                    )
                }
            } else {
                val highlight = insp.openFileHighlightLines
                val vScroll = rememberScrollState()
                val lines = remember(openFile.content) { openFile.content.split('\n') }
                LaunchedEffect(openFile.path, highlight) {
                    if (highlight != null && lines.isNotEmpty() && vScroll.maxValue > 0) {
                        val ratio = ((highlight.first - 3).coerceAtLeast(0).toFloat() / lines.size.coerceAtLeast(1).toFloat())
                        vScroll.scrollTo((ratio * vScroll.maxValue).toInt())
                    }
                }
                SelectionContainer {
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .fillMaxWidth()
                            .background(palette.bgCode, RoundedCornerShape(9.dp))
                            .verticalScroll(vScroll)
                            .horizontalScroll(rememberScrollState())
                            .padding(10.dp),
                    ) {
                        Column {
                            lines.forEachIndexed { idx, line ->
                                val lineNum = idx + 1
                                val isHighlighted = highlight != null && lineNum in highlight
                                Row(
                                    modifier = Modifier
                                        .then(
                                            if (isHighlighted) Modifier.background(palette.accent.copy(alpha = 0.16f), RoundedCornerShape(4.dp))
                                            else Modifier,
                                        )
                                        .padding(horizontal = 4.dp),
                                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                                ) {
                                    Text(
                                        text = lineNum.toString().padStart(4),
                                        fontSize = 11.5.sp,
                                        fontFamily = fonts.mono,
                                        color = if (isHighlighted) palette.accent else palette.textMuted,
                                    )
                                    Text(line, fontSize = 11.5.sp, fontFamily = fonts.mono, color = palette.textPrimary)
                                }
                            }
                        }
                    }
                }
            }
        }
        return
    }

    Column(modifier = Modifier.fillMaxSize().padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        val cwdDisplay = state.contractPath(state.activeSession?.cwd.orEmpty())
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text("Files", fontSize = 13.5.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
                if (cwdDisplay.isNotBlank()) {
                    Text(
                        text = cwdDisplay,
                        fontSize = 11.sp,
                        fontFamily = fonts.mono,
                        color = palette.textMuted,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
            AgyIconButton(icon = AgyIcons.Refresh, contentDescription = "Refresh files", size = 28.dp, iconSize = 14.dp, onClick = { onRefreshFolder("") })
        }
        if (insp.rootTree.isEmpty()) {
            Text(
                text = if (insp.treeNoWorkspace) "No workspace folder or session artifacts." else "No files found.",
                fontSize = 12.5.sp,
                color = palette.textMuted,
            )
        } else {
            val orderedRootTree = remember(insp.rootTree) {
                insp.rootTree.sortedBy { if (it.source == "artifacts") 1 else 0 }
            }
            LazyColumn(modifier = Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                fun flattenNodes(nodes: List<FileTreeNode>, depth: Int): List<Pair<FileTreeNode, Int>> {
                    val out = mutableListOf<Pair<FileTreeNode, Int>>()
                    for (node in nodes) {
                        out.add(node to depth)
                        if (node.type == "folder" && expandedFolders[node.path] == true) {
                            val children = node.children ?: insp.folderChildren[node.path].orEmpty()
                            out.addAll(flattenNodes(children, depth + 1))
                        }
                    }
                    return out
                }

                val flat = flattenNodes(orderedRootTree, 0)
                items(flat, key = { "${it.first.source}:${it.first.path}" }) { (node, depth) ->
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(7.dp))
                            .clickable {
                                if (node.type == "folder") {
                                    val next = !(expandedFolders[node.path] ?: false)
                                    expandedFolders[node.path] = next
                                    if (next && node.children == null && node.path !in insp.folderChildren) {
                                        onRefreshFolder(node.path)
                                    }
                                } else {
                                    onOpenFile(node.path, node.source)
                                }
                            }
                            .padding(start = (depth * 14 + 6).dp, top = 7.dp, bottom = 7.dp, end = 6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Icon(
                            imageVector = if (node.type == "folder") {
                                if (expandedFolders[node.path] == true) AgyIcons.ChevronDown else AgyIcons.ChevronRight
                            } else AgyIcons.FileText,
                            contentDescription = null,
                            tint = palette.textMuted,
                            modifier = Modifier.size(13.dp),
                        )
                        Text(
                            text = node.name,
                            fontSize = 12.5.sp,
                            fontFamily = fonts.mono,
                            color = if (node.modified) palette.accent else palette.textPrimary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f),
                        )
                        if (node.modified) {
                            Text("M", fontSize = 11.sp, fontFamily = fonts.mono, color = palette.accent)
                        }
                    }
                }
            }
        }
    }
}

private enum class SwarmSubView {
    Board,
    Graph,
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun SwarmTabView(
    state: AgyAppState,
    onRefresh: () -> Unit,
    onSetSubView: (String) -> Unit,
    onJumpToSession: (String) -> Unit,
) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    val insp = state.inspector
    val swarm = insp.swarm

    val subView = if (insp.swarmSubView == "graph") SwarmSubView.Graph else SwarmSubView.Board
    var rosterExpanded by remember(state.activeSessionId) { mutableStateOf(true) }
    var filterAgent by remember(state.activeSessionId) { mutableStateOf<String?>(null) }
    var briefsOnly by remember(state.activeSessionId) { mutableStateOf(false) }
    var searchQuery by remember(state.activeSessionId) { mutableStateOf("") }
    val expandedSeqs = remember(state.activeSessionId) { mutableStateMapOf<Int, Boolean>() }

    var playbackSeq by remember(state.activeSessionId) { mutableStateOf<Int?>(null) }
    var playing by remember(state.activeSessionId) { mutableStateOf(false) }
    var playSpeed by remember(state.activeSessionId) { mutableStateOf(1) }
    var selectedNodeName by remember(state.activeSessionId) { mutableStateOf<String?>(null) }
    var selectedEdgeKey by remember(state.activeSessionId) { mutableStateOf<String?>(null) }

    val sortedMessages = remember(swarm?.messages) {
        swarm?.messages?.sortedBy { it.seq }.orEmpty()
    }

    LaunchedEffect(playing, playSpeed, playbackSeq, sortedMessages) {
        if (!playing || sortedMessages.isEmpty()) return@LaunchedEffect
        val stepMs = if (playSpeed == 2) 650L else 1200L
        delay(stepMs)
        val cur = playbackSeq
        val curIdx = if (cur == null) sortedMessages.lastIndex else sortedMessages.indexOfFirst { it.seq == cur }
        if (curIdx < 0 || curIdx + 1 >= sortedMessages.size) {
            playbackSeq = null
            playing = false
        } else {
            playbackSeq = sortedMessages[curIdx + 1].seq
        }
    }

    Column(modifier = Modifier.fillMaxSize().background(palette.bgCanvas)) {
        // Header bar (flat bgSurface matching web .pane-subbar.swarm-header)
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .background(palette.bgSurface)
                .padding(horizontal = 12.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                    Text(
                        text = swarm?.title?.ifBlank { "Agent Swarm" } ?: "Agent Swarm",
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Medium,
                        color = palette.textPrimary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    if (swarm != null && swarm.available) {
                        val parts = buildList {
                            if (swarm.workingCount > 0) add("${swarm.workingCount} working")
                            if (swarm.waitingCount > 0) add("${swarm.waitingCount} waiting")
                            if (swarm.killedCount > 0 && swarm.workingCount == 0 && swarm.waitingCount == 0) {
                                add("${swarm.killedCount} ended")
                            }
                            add("${swarm.messages.size} msgs")
                        }
                        Text(
                            text = parts.joinToString(" · "),
                            fontSize = 11.sp,
                            color = palette.textMuted,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
                AgyIconButton(
                    icon = AgyIcons.Refresh,
                    contentDescription = "Refresh swarm",
                    size = 28.dp,
                    iconSize = 14.dp,
                    onClick = onRefresh,
                )
            }

            if (swarm != null && swarm.available) {
                AgySegmentedControl(
                    options = listOf(SwarmSubView.Board to "Board", SwarmSubView.Graph to "Graph"),
                    selected = subView,
                    onSelect = { onSetSubView(if (it == SwarmSubView.Graph) "graph" else "board") },
                )
            }
        }
        HorizontalDivider(color = palette.borderSubtle)

        if (insp.loadingSwarm && swarm == null) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                CircularProgressIndicator(Modifier.size(22.dp), strokeWidth = 2.dp, color = palette.accent)
            }
            return@Column
        }

        if (swarm?.offline == true) {
            Box(Modifier.fillMaxSize().padding(20.dp), contentAlignment = Alignment.TopCenter) {
                Text(
                    text = "Device is offline — Swarm board unavailable while disconnected.",
                    fontSize = 12.5.sp,
                    color = palette.amber,
                )
            }
            return@Column
        }

        if (swarm == null || (!swarm.available && swarm.members.isEmpty() && swarm.messages.isEmpty())) {
            Box(Modifier.fillMaxSize().padding(20.dp), contentAlignment = Alignment.TopCenter) {
                Text(
                    text = "No agent swarm for this conversation. Run /swarm or /swarm-check to start one.",
                    fontSize = 12.5.sp,
                    color = palette.textMuted,
                )
            }
            return@Column
        }

        val snapshot = remember(swarm, playbackSeq) { buildSwarmGraphSnapshot(swarm, playbackSeq) }

        fun togglePlay() {
            if (sortedMessages.isEmpty()) return
            if (playing) {
                playing = false
            } else {
                val lastSeq = sortedMessages.last().seq
                if (playbackSeq == null || (playbackSeq ?: lastSeq) >= lastSeq) {
                    playbackSeq = sortedMessages.first().seq
                }
                playing = true
            }
        }

        fun stepBy(delta: Int) {
            playing = false
            playbackSeq = stepSwarmSeq(sortedMessages, playbackSeq, delta)
        }

        fun goLive() {
            playing = false
            playbackSeq = null
        }

        if (subView == SwarmSubView.Graph) {
            Column(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                // Interactive flat Mention Graph card
                SwarmGraphStageCard(
                    snapshot = snapshot,
                    selectedNodeName = selectedNodeName,
                    selectedEdgeKey = selectedEdgeKey,
                    onSelectNode = { name ->
                        selectedEdgeKey = null
                        selectedNodeName = if (selectedNodeName == name) null else name
                    },
                    onSelectEdge = { key ->
                        selectedNodeName = null
                        selectedEdgeKey = if (selectedEdgeKey == key) null else key
                    },
                    onClearSelection = {
                        selectedNodeName = null
                        selectedEdgeKey = null
                    },
                )

                // Chronological Playback Transport Bar
                SwarmPlaybackCard(
                    snapshot = snapshot,
                    sortedMessages = sortedMessages,
                    playing = playing,
                    playSpeed = playSpeed,
                    onPrev = { stepBy(-1) },
                    onTogglePlay = { togglePlay() },
                    onNext = { stepBy(1) },
                    onToggleSpeed = { playSpeed = if (playSpeed == 1) 2 else 1 },
                    onLive = { goLive() },
                    onScrubIndex = { idx ->
                        playing = false
                        val clamped = idx.coerceIn(0, sortedMessages.lastIndex)
                        playbackSeq = if (clamped >= sortedMessages.lastIndex) null else sortedMessages[clamped].seq
                    },
                )

                // Selected node or edge detail strip
                val selNode = selectedNodeName?.let { snapshot.nodeByName[it] }
                val selEdge = selectedEdgeKey?.let { k -> snapshot.edges.firstOrNull { it.key == k } }
                if (selNode != null) {
                    Surface(
                        color = palette.bgSurface,
                        shape = RoundedCornerShape(10.dp),
                        border = BorderStroke(1.dp, palette.borderSubtle),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Column(
                            modifier = Modifier.padding(10.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            val selDotColor = when (selNode.status) {
                                "working" -> palette.green
                                "waiting" -> palette.amber
                                else -> palette.textMuted
                            }
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(
                                    text = "@${selNode.name}",
                                    fontSize = 12.5.sp,
                                    fontWeight = FontWeight.Medium,
                                    fontFamily = fonts.mono,
                                    color = if (selNode.killed) palette.textMuted else swarmColorSlotToPalette(selNode.colorSlot, palette),
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                                ) {
                                    Box(Modifier.size(6.dp).clip(CircleShape).background(selDotColor))
                                    Text(
                                        text = if (selNode.status == "waiting" && selNode.wakeMode.isNotBlank()) {
                                            "waiting · ${selNode.wakeMode}"
                                        } else {
                                            selNode.status
                                        },
                                        fontSize = 11.sp,
                                        color = if (selNode.killed) palette.textMuted else palette.textSecondary,
                                    )
                                }
                            }
                            val metaText = buildList {
                                if (selNode.modelLabel.isNotBlank()) add(selNode.modelLabel)
                                if (selNode.workspaceMode.isNotBlank() && selNode.workspaceMode != "inherit") {
                                    add(selNode.workspaceMode)
                                }
                                add("${selNode.postCountUpToSeq} ${if (selNode.postCountUpToSeq == 1) "post" else "posts"}")
                            }.joinToString(" · ")
                            Text(metaText, fontSize = 11.sp, color = palette.textMuted)
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                SwarmSmallActionChip(
                                    label = "Filter Board",
                                    active = false,
                                    onClick = {
                                        filterAgent = selNode.name
                                        onSetSubView("board")
                                    },
                                )
                                if (selNode.conversationId.isNotBlank() && selNode.conversationId != state.activeSessionId) {
                                    SwarmSmallActionChip(
                                        label = "Open chat ↗",
                                        active = false,
                                        onClick = { onJumpToSession(selNode.conversationId) },
                                    )
                                }
                            }
                        }
                    }
                } else if (selEdge != null) {
                    Surface(
                        color = palette.bgSurface,
                        shape = RoundedCornerShape(10.dp),
                        border = BorderStroke(1.dp, palette.borderSubtle),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth().padding(10.dp),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(
                                text = "@${selEdge.src} → @${selEdge.dst} · ${selEdge.count} ${if (selEdge.count == 1) "mention" else "mentions"}",
                                fontSize = 11.5.sp,
                                fontFamily = fonts.mono,
                                color = palette.textSecondary,
                                modifier = Modifier.weight(1f),
                            )
                            SwarmSmallActionChip(
                                label = "Jump #${selEdge.lastSeq}",
                                active = false,
                                onClick = {
                                    playing = false
                                    playbackSeq = selEdge.lastSeq
                                },
                            )
                        }
                    }
                }

                // Active step preview card
                val activeMsg = snapshot.activeMsg
                if (activeMsg != null) {
                    SwarmMessageCard(
                        msg = activeMsg,
                        highlighted = !snapshot.isLive,
                        expanded = expandedSeqs[activeMsg.seq] == true,
                        onToggleExpand = { expandedSeqs[activeMsg.seq] = !(expandedSeqs[activeMsg.seq] == true) },
                        onJumpToBoard = { onSetSubView("board") },
                    )
                } else {
                    Text("No board posts yet for this swarm.", fontSize = 12.5.sp, color = palette.textMuted)
                }
            }
            return@Column
        }

        // Board View (Option A)
        if (playbackSeq != null) {
            SwarmCompactPlaybackBanner(
                snapshot = snapshot,
                playing = playing,
                onPrev = { stepBy(-1) },
                onTogglePlay = { togglePlay() },
                onNext = { stepBy(1) },
                onLive = { goLive() },
            )
            HorizontalDivider(color = palette.borderSubtle)
        }

        // Collapsible Roster section on bgSidebar (full-width clickable disclosure header)
        Column(modifier = Modifier.fillMaxWidth().background(palette.bgSidebar)) {
            val rosterSummaryMeta = buildList {
                if (swarm.workingCount > 0) add("${swarm.workingCount} working")
                if (swarm.waitingCount > 0) add("${swarm.waitingCount} waiting")
                if (swarm.workingCount == 0 && swarm.waitingCount == 0 && swarm.killedCount > 0) {
                    add("${swarm.killedCount} ended")
                }
            }.joinToString(" · ")
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable { rosterExpanded = !rosterExpanded }
                    .padding(horizontal = 12.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                AgyRotatingChevron(expanded = rosterExpanded)
                Text(
                    text = "Roster (${swarm.members.size})",
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Medium,
                    color = palette.textSecondary,
                    modifier = Modifier.weight(1f),
                )
                if (rosterSummaryMeta.isNotEmpty()) {
                    Text(rosterSummaryMeta, fontSize = 11.sp, color = palette.textMuted)
                }
            }

            AgyAnimatedDisclosure(expanded = rosterExpanded && swarm.members.isNotEmpty()) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(start = 10.dp, end = 10.dp, bottom = 10.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    swarm.members.forEach { m ->
                        val isFiltered = filterAgent == m.name
                        val isKilled = m.killed || m.status == "killed"
                        val dotColor = when (m.status) {
                            "working" -> palette.green
                            "waiting" -> palette.amber
                            else -> palette.textMuted
                        }
                        val slot = swarmAgentColorSlot(m.name, m.role)
                        val nameColor = if (isKilled) palette.textMuted else swarmColorSlotToPalette(slot, palette)

                        Surface(
                            color = if (isKilled) palette.bgCanvas else palette.bgSurface,
                            shape = RoundedCornerShape(8.dp),
                            border = BorderStroke(1.dp, if (isFiltered) palette.accent else palette.borderSubtle),
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(8.dp))
                                .clickable { filterAgent = if (isFiltered) null else m.name },
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth().padding(horizontal = 9.dp, vertical = 7.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    ) {
                                        Text(
                                            text = "@${m.name}",
                                            fontSize = 12.sp,
                                            fontWeight = FontWeight.Medium,
                                            fontFamily = fonts.mono,
                                            color = nameColor,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                            modifier = Modifier.weight(1f, fill = false),
                                        )
                                        Spacer(Modifier.weight(1f))
                                        Box(Modifier.size(6.dp).clip(CircleShape).background(dotColor))
                                        Text(
                                            text = if (m.status == "waiting" && m.wakeMode.isNotBlank()) {
                                                "waiting · ${m.wakeMode}"
                                            } else {
                                                m.status
                                            },
                                            fontSize = 11.sp,
                                            color = if (isKilled) palette.textMuted else palette.textSecondary,
                                        )
                                    }
                                    val metaParts = buildList {
                                        if (m.modelLabel.isNotBlank()) add(m.modelLabel)
                                        if (m.workspaceMode.isNotBlank() && m.workspaceMode != "inherit") {
                                            add(m.workspaceMode)
                                        }
                                        add("seq ${m.lastReadSeq}/${swarm.latestSeq}")
                                        add("${m.postCount} ${if (m.postCount == 1) "post" else "posts"}")
                                    }
                                    Text(
                                        text = metaParts.joinToString(" · "),
                                        fontSize = 11.sp,
                                        color = palette.textMuted,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                }

                                if (m.conversationId.isNotBlank() && m.conversationId != state.activeSessionId) {
                                    AgyIconButton(
                                        icon = AgyIcons.ExternalLink,
                                        contentDescription = "Open ${m.name} chat",
                                        size = 28.dp,
                                        iconSize = 13.dp,
                                        bordered = true,
                                        onClick = { onJumpToSession(m.conversationId) },
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
        HorizontalDivider(color = palette.borderSubtle)

        // Filter bar (flat 7.dp chips + AgySearchInput)
        val playbackFiltered = remember(sortedMessages, playbackSeq) {
            val maxSeq = playbackSeq
            if (maxSeq == null) sortedMessages else sortedMessages.filter { it.seq <= maxSeq }
        }
        val briefCount = remember(playbackFiltered) { playbackFiltered.count { it.kind == "brief" } }

        Column(
            modifier = Modifier
                .fillMaxWidth()
                .background(palette.bgSurface)
                .padding(horizontal = 12.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(7.dp),
        ) {
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(5.dp),
                verticalArrangement = Arrangement.spacedBy(5.dp),
            ) {
                SwarmSmallActionChip(
                    label = "All (${playbackFiltered.size})",
                    active = filterAgent == null && !briefsOnly,
                    onClick = {
                        filterAgent = null
                        briefsOnly = false
                    },
                )
                if (briefCount > 0) {
                    SwarmSmallActionChip(
                        label = "Briefs ($briefCount)",
                        active = briefsOnly,
                        onClick = { briefsOnly = !briefsOnly },
                    )
                }
                swarm.members.forEach { m ->
                    val selected = filterAgent == m.name
                    SwarmSmallActionChip(
                        label = "@${m.name} (${m.postCount})",
                        active = selected,
                        mono = true,
                        onClick = { filterAgent = if (selected) null else m.name },
                    )
                }
            }
            AgySearchInput(
                value = searchQuery,
                onValueChange = { searchQuery = it },
                placeholder = "Filter board messages...",
            )
        }
        HorizontalDivider(color = palette.borderSubtle)

        val q = searchQuery.trim().lowercase()
        val visibleMessages = playbackFiltered.filter { msg ->
            val agentMatch = filterAgent == null || msg.agent == filterAgent || filterAgent in msg.mentions
            val briefMatch = !briefsOnly || msg.kind == "brief"
            val queryMatch = q.isEmpty() || msg.agent.lowercase().contains(q) || msg.text.lowercase().contains(q)
            agentMatch && briefMatch && queryMatch
        }

        if (visibleMessages.isEmpty()) {
            Box(Modifier.weight(1f).fillMaxWidth().padding(20.dp), contentAlignment = Alignment.TopCenter) {
                Text("No matching swarm board messages.", fontSize = 12.5.sp, color = palette.textMuted)
            }
        } else {
            LazyColumn(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .padding(horizontal = 12.dp, vertical = 10.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                items(visibleMessages, key = { it.seq }) { msg ->
                    SwarmMessageCard(
                        msg = msg,
                        highlighted = playbackSeq != null && msg.seq == playbackSeq,
                        expanded = expandedSeqs[msg.seq] == true,
                        onToggleExpand = { expandedSeqs[msg.seq] = !(expandedSeqs[msg.seq] == true) },
                    )
                }
            }
        }
    }
}

@Composable
private fun SwarmSmallActionChip(
    label: String,
    active: Boolean,
    onClick: () -> Unit,
    mono: Boolean = false,
    enabled: Boolean = true,
) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    Surface(
        color = if (active) palette.bgUserBubble else Color.Transparent,
        shape = RoundedCornerShape(7.dp),
        border = BorderStroke(1.dp, if (active) palette.accent else palette.borderSubtle),
        modifier = Modifier
            .clip(RoundedCornerShape(7.dp))
            .clickable(enabled = enabled, onClick = onClick),
    ) {
        Text(
            text = label,
            fontSize = 11.5.sp,
            fontWeight = FontWeight.Medium,
            fontFamily = if (mono) fonts.mono else fonts.sans,
            color = when {
                !enabled -> palette.textMuted
                active -> palette.textPrimary
                else -> palette.textSecondary
            },
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
        )
    }
}

@Composable
private fun SwarmMessageCard(
    msg: org.ko6lvm.agyremote.shared.model.SwarmBoardMessage,
    highlighted: Boolean,
    expanded: Boolean,
    onToggleExpand: () -> Unit,
    onJumpToBoard: (() -> Unit)? = null,
) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    var copied by remember(msg.seq) { mutableStateOf(false) }
    val collapseInfo = remember(msg.text) { getSwarmCollapseInfo(msg.text) }
    val displayMarkdown = remember(msg.text, expanded, collapseInfo.collapsible) {
        if (collapseInfo.collapsible && !expanded) buildSwarmPreviewMarkdown(msg.text) else msg.text
    }
    val agentColor = swarmColorSlotToPalette(swarmAgentColorSlot(msg.agent, msg.role), palette)

    Surface(
        color = palette.bgSurface,
        shape = RoundedCornerShape(10.dp),
        border = BorderStroke(1.dp, if (highlighted) palette.accent else palette.borderSubtle),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(modifier = Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    modifier = Modifier.weight(1f),
                ) {
                    Text("#${msg.seq}", fontSize = 11.sp, fontFamily = fonts.mono, style = TextStyle(fontFeatureSettings = "tnum"), color = palette.textMuted)
                    Text(
                        text = "@${msg.agent}",
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Medium,
                        fontFamily = fonts.mono,
                        color = agentColor,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    if (!msg.kind.isNullOrBlank()) {
                        Surface(
                            color = palette.bgInput,
                            shape = RoundedCornerShape(5.dp),
                            border = BorderStroke(1.dp, palette.borderSubtle),
                        ) {
                            Text(
                                text = msg.kind,
                                fontSize = 10.5.sp,
                                fontFamily = fonts.mono,
                                color = palette.textSecondary,
                                modifier = Modifier.padding(horizontal = 5.dp, vertical = 1.dp),
                            )
                        }
                    }
                }
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    val shortTime = formatSwarmShortTime(msg.time)
                    if (shortTime.isNotEmpty()) {
                        Text(shortTime, fontSize = 11.sp, fontFamily = fonts.mono, style = TextStyle(fontFeatureSettings = "tnum"), color = palette.textMuted)
                    }
                    if (onJumpToBoard != null) {
                        Text(
                            text = "Board",
                            fontSize = 11.sp,
                            fontWeight = FontWeight.Medium,
                            color = palette.accent,
                            modifier = Modifier
                                .clip(RoundedCornerShape(5.dp))
                                .clickable { onJumpToBoard() }
                                .padding(horizontal = 4.dp, vertical = 2.dp),
                        )
                    }
                    Icon(
                        imageVector = if (copied) AgyIcons.Check else AgyIcons.Copy,
                        contentDescription = "Copy swarm message",
                        tint = if (copied) palette.green else palette.textMuted,
                        modifier = Modifier
                            .size(14.dp)
                            .clickable {
                                copyToClipboard(msg.text)
                                copied = true
                            },
                    )
                }
            }

            MarkdownView(
                markdown = displayMarkdown,
                baseFontSize = 12.5.sp,
            )

            if (collapseInfo.collapsible) {
                HorizontalDivider(color = palette.borderSubtle)
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable { onToggleExpand() }
                        .padding(top = 2.dp, bottom = 1.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        text = if (expanded) "Show less" else "Show all (${collapseInfo.lineCount} lines)",
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Medium,
                        color = palette.textSecondary,
                    )
                }
            }
        }
    }
}

@Composable
private fun SwarmCompactPlaybackBanner(
    snapshot: SwarmGraphSnapshot,
    playing: Boolean,
    onPrev: () -> Unit,
    onTogglePlay: () -> Unit,
    onNext: () -> Unit,
    onLive: () -> Unit,
) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    val stepNum = if (snapshot.activeIndex >= 0) snapshot.activeIndex + 1 else 0
    val shortTime = snapshot.activeMsg?.time?.let { formatSwarmShortTime(it) }.orEmpty()

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .background(palette.bgSurface)
            .padding(horizontal = 12.dp, vertical = 6.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = "Playback · #${snapshot.effectiveSeq} ($stepNum/${snapshot.totalMessages})" +
                if (shortTime.isNotEmpty()) " · $shortTime" else "",
            fontSize = 11.5.sp,
            fontWeight = FontWeight.Medium,
            fontFamily = fonts.mono,
            color = palette.accent,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
        Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
            SwarmSmallActionChip("⏮", active = false, enabled = snapshot.activeIndex > 0, onClick = onPrev)
            SwarmSmallActionChip(if (playing) "⏸" else "▶", active = playing, onClick = onTogglePlay)
            SwarmSmallActionChip("⏭", active = false, enabled = !snapshot.isLive, onClick = onNext)
            SwarmSmallActionChip("Live", active = false, onClick = onLive)
        }
    }
}

@Composable
private fun SwarmPlaybackCard(
    snapshot: SwarmGraphSnapshot,
    sortedMessages: List<org.ko6lvm.agyremote.shared.model.SwarmBoardMessage>,
    playing: Boolean,
    playSpeed: Int,
    onPrev: () -> Unit,
    onTogglePlay: () -> Unit,
    onNext: () -> Unit,
    onToggleSpeed: () -> Unit,
    onLive: () -> Unit,
    onScrubIndex: (Int) -> Unit,
) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    val total = sortedMessages.size
    val hasMsgs = total > 0
    val stepNum = if (snapshot.activeIndex >= 0) snapshot.activeIndex + 1 else 0
    val shortTime = snapshot.activeMsg?.time?.let { formatSwarmShortTime(it) }.orEmpty()

    Surface(
        color = palette.bgSurface,
        shape = RoundedCornerShape(10.dp),
        border = BorderStroke(1.dp, palette.borderSubtle),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(modifier = Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
                    SwarmSmallActionChip(
                        label = "⏮",
                        active = false,
                        enabled = hasMsgs && snapshot.activeIndex > 0,
                        onClick = onPrev,
                    )
                    SwarmSmallActionChip(
                        label = if (playing) "⏸ Pause" else "▶ Play",
                        active = playing,
                        enabled = hasMsgs,
                        onClick = onTogglePlay,
                    )
                    SwarmSmallActionChip(
                        label = "⏭",
                        active = false,
                        enabled = hasMsgs && !(snapshot.isLive && snapshot.activeIndex >= total - 1),
                        onClick = onNext,
                    )
                    SwarmSmallActionChip(
                        label = "${playSpeed}×",
                        active = playSpeed == 2,
                        mono = true,
                        enabled = hasMsgs,
                        onClick = onToggleSpeed,
                    )
                    SwarmSmallActionChip(
                        label = "Live",
                        active = snapshot.isLive && !playing,
                        enabled = hasMsgs,
                        onClick = onLive,
                    )
                }
            }

            val statusLabel = when {
                !hasMsgs -> "No posts yet"
                snapshot.isLive -> "Live · #${snapshot.effectiveSeq} ($total/$total)" +
                    if (shortTime.isNotEmpty()) " · $shortTime" else ""
                else -> "#${snapshot.effectiveSeq} ($stepNum/$total)" +
                    if (shortTime.isNotEmpty()) " · $shortTime" else ""
            }
            Text(statusLabel, fontSize = 11.sp, fontFamily = fonts.mono, color = palette.textSecondary)

            if (total > 1) {
                Slider(
                    value = max(0, snapshot.activeIndex).toFloat(),
                    onValueChange = { onScrubIndex(it.roundToInt()) },
                    valueRange = 0f..(total - 1).toFloat(),
                    steps = max(0, total - 2),
                    colors = SliderDefaults.colors(
                        thumbColor = palette.accent,
                        activeTrackColor = palette.accent,
                        inactiveTrackColor = palette.border,
                    ),
                    modifier = Modifier.fillMaxWidth().height(26.dp),
                )
            }
        }
    }
}

@Composable
private fun SwarmGraphStageCard(
    snapshot: SwarmGraphSnapshot,
    selectedNodeName: String?,
    selectedEdgeKey: String?,
    onSelectNode: (String) -> Unit,
    onSelectEdge: (String) -> Unit,
    onClearSelection: () -> Unit,
) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    val density = LocalDensity.current

    Surface(
        color = palette.bgSurface,
        shape = RoundedCornerShape(10.dp),
        border = BorderStroke(1.dp, palette.borderSubtle),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(modifier = Modifier.padding(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth().padding(horizontal = 2.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = "${snapshot.nodes.size} agents · ${snapshot.edges.size} links",
                    fontSize = 11.sp,
                    color = palette.textMuted,
                )
                Text(
                    text = when {
                        selectedNodeName != null -> "Selected @$selectedNodeName"
                        selectedEdgeKey != null -> selectedEdgeKey.replace("->", " → ")
                        else -> "Tap a node or arrow"
                    },
                    fontSize = 11.sp,
                    color = palette.textMuted,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }

            BoxWithConstraints(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(240.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .background(palette.bgCanvas),
            ) {
                val widthPx = with(density) { maxWidth.toPx() }
                val heightPx = with(density) { maxHeight.toPx() }
                val scale = min(widthPx / snapshot.width, heightPx / snapshot.height)
                val offsetX = (widthPx - snapshot.width * scale) / 2f
                val offsetY = (heightPx - snapshot.height * scale) / 2f

                fun toCanvas(x: Float, y: Float): Offset = Offset(offsetX + x * scale, offsetY + y * scale)

                val edgeMidpoints = remember(snapshot, widthPx, heightPx) {
                    snapshot.edges.mapNotNull { edge ->
                        val src = snapshot.nodeByName[edge.src] ?: return@mapNotNull null
                        val dst = snapshot.nodeByName[edge.dst] ?: return@mapNotNull null
                        val dx = dst.x - src.x
                        val dy = dst.y - src.y
                        val dist = max(1f, hypot(dx.toDouble(), dy.toDouble()).toFloat())
                        val nx = -dy / dist
                        val ny = dx / dist
                        val curve = if (edge.hasReverse) 22f else 10f
                        val ctrlX = (src.x + dst.x) / 2f + nx * curve
                        val ctrlY = (src.y + dst.y) / 2f + ny * curve
                        val (sx, sy) = clipPointToSwarmNode(src, ctrlX, ctrlY, pad = 2f)
                        val (ex, ey) = clipPointToSwarmNode(dst, ctrlX, ctrlY, pad = 6f)
                        val lx = 0.25f * sx + 0.5f * ctrlX + 0.25f * ex
                        val ly = 0.25f * sy + 0.5f * ctrlY + 0.25f * ey
                        Triple(edge, arrayOf(sx, sy, ctrlX, ctrlY, ex, ey), lx to ly)
                    }
                }

                Canvas(
                    modifier = Modifier
                        .fillMaxSize()
                        .pointerInput(edgeMidpoints, selectedNodeName, selectedEdgeKey) {
                            detectTapGestures { tap ->
                                val hitEdge = edgeMidpoints.minByOrNull { (_, _, mid) ->
                                    val c = toCanvas(mid.first, mid.second)
                                    hypot((tap.x - c.x).toDouble(), (tap.y - c.y).toDouble())
                                }
                                if (hitEdge != null) {
                                    val c = toCanvas(hitEdge.third.first, hitEdge.third.second)
                                    val d = hypot((tap.x - c.x).toDouble(), (tap.y - c.y).toDouble())
                                    if (d <= 28.0 * density.density) {
                                        onSelectEdge(hitEdge.first.key)
                                        return@detectTapGestures
                                    }
                                }
                                onClearSelection()
                            }
                        },
                ) {
                    for ((edge, pts, _) in edgeMidpoints) {
                        val isSelected = selectedEdgeKey == edge.key
                        val matchesNode = selectedNodeName == null || edge.src == selectedNodeName || edge.dst == selectedNodeName
                        val isHighlighted = edge.isActive || isSelected
                        val isMuted = !isHighlighted && !matchesNode

                        val strokeColor = when {
                            isSelected -> palette.accent
                            edge.isActive -> swarmColorSlotToPalette(edge.srcColorSlot, palette)
                            isMuted -> palette.borderSubtle
                            else -> palette.borderStrong
                        }
                        val logCount = ln(max(1, edge.count).toDouble()) / ln(2.0)
                        val baseStroke = min(3.2, 1.35 + logCount * 0.72).toFloat()
                        val strokePx = (if (isHighlighted) max(2f, baseStroke + 0.35f) else baseStroke) * scale

                        val p0 = toCanvas(pts[0], pts[1])
                        val pc = toCanvas(pts[2], pts[3])
                        val p1 = toCanvas(pts[4], pts[5])

                        val path = Path().apply {
                            moveTo(p0.x, p0.y)
                            quadraticTo(pc.x, pc.y, p1.x, p1.y)
                        }
                        drawPath(
                            path = path,
                            color = strokeColor,
                            style = Stroke(
                                width = strokePx,
                                cap = StrokeCap.Round,
                                pathEffect = if (edge.isBroadcast) {
                                    PathEffect.dashPathEffect(floatArrayOf(6f * scale, 4f * scale))
                                } else {
                                    null
                                },
                            ),
                        )

                        // Arrowhead tangent at t = 1 points along (p1 - pc)
                        val angle = atan2((p1.y - pc.y).toDouble(), (p1.x - pc.x).toDouble())
                        val arrowLen = 7.5f * scale
                        val arrowAngle = 0.48
                        val ax1 = p1.x - (arrowLen * cos(angle - arrowAngle)).toFloat()
                        val ay1 = p1.y - (arrowLen * sin(angle - arrowAngle)).toFloat()
                        val ax2 = p1.x - (arrowLen * cos(angle + arrowAngle)).toFloat()
                        val ay2 = p1.y - (arrowLen * sin(angle + arrowAngle)).toFloat()
                        val arrowPath = Path().apply {
                            moveTo(p1.x, p1.y)
                            lineTo(ax1, ay1)
                            lineTo(ax2, ay2)
                            close()
                        }
                        drawPath(path = arrowPath, color = strokeColor)
                    }
                }

                // Count pills on active or multi-post edges
                for ((edge, _, mid) in edgeMidpoints) {
                    val isSelected = selectedEdgeKey == edge.key
                    val isHighlighted = edge.isActive || isSelected
                    if (edge.count <= 1 && !isHighlighted) continue
                    val center = toCanvas(mid.first, mid.second)
                    val label = if (edge.isBroadcast && edge.count == 1) "@all" else "${edge.count}"
                    val pillW = max(20.dp.value, label.length * 6.5f + 8f)
                    val pillH = 16f
                    val pillWPx = with(density) { pillW.dp.toPx() }
                    val pillHPx = with(density) { pillH.dp.toPx() }

                    Surface(
                        color = if (isHighlighted) palette.bgSurface else palette.bgCanvas,
                        shape = RoundedCornerShape(5.dp),
                        border = BorderStroke(1.dp, if (isHighlighted) palette.accent else palette.border),
                        modifier = Modifier
                            .offset {
                                IntOffset(
                                    (center.x - pillWPx / 2f).roundToInt(),
                                    (center.y - pillHPx / 2f).roundToInt(),
                                )
                            }
                            .clip(RoundedCornerShape(5.dp))
                            .clickable { onSelectEdge(edge.key) },
                    ) {
                        Text(
                            text = label,
                            fontSize = 9.5.sp,
                            fontWeight = FontWeight.Medium,
                            fontFamily = fonts.mono,
                            color = palette.textSecondary,
                            modifier = Modifier.padding(horizontal = 4.dp, vertical = 1.dp),
                        )
                    }
                }

                // Crisp interactive node badges overlaid at scaled coordinates
                for (node in snapshot.nodes) {
                    val isSelected = selectedNodeName == node.name
                    val isActive = node.isActiveSender || node.isActiveTarget
                    val isMuted = !node.seen || (node.killed && snapshot.isLive)
                    val nodeColor = swarmColorSlotToPalette(node.colorSlot, palette)
                    val borderColor = when {
                        isSelected -> palette.accent
                        isMuted -> palette.border
                        else -> nodeColor
                    }
                    val bgColor = when {
                        isActive -> palette.bgUserBubble
                        isMuted -> palette.bgCanvas
                        else -> palette.bgSurface
                    }
                    val dotColor = when {
                        !node.seen -> palette.borderStrong
                        node.status == "working" -> palette.green
                        node.status == "waiting" -> palette.amber
                        else -> palette.textMuted
                    }

                    val nodeWPx = node.w * scale
                    val nodeHPx = node.h * scale
                    val center = toCanvas(node.x, node.y)
                    val shortName = if (node.name.length > 11) "${node.name.take(10)}…" else node.name

                    Surface(
                        color = bgColor,
                        shape = RoundedCornerShape(8.dp),
                        border = BorderStroke(if (isActive || isSelected) 1.5.dp else 1.dp, borderColor),
                        modifier = Modifier
                            .offset {
                                IntOffset(
                                    (center.x - nodeWPx / 2f).roundToInt(),
                                    (center.y - nodeHPx / 2f).roundToInt(),
                                )
                            }
                            .width(with(density) { nodeWPx.toDp() })
                            .height(with(density) { nodeHPx.toDp() })
                            .clip(RoundedCornerShape(8.dp))
                            .clickable { onSelectNode(node.name) },
                    ) {
                        Row(
                            modifier = Modifier.fillMaxSize().padding(horizontal = 6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(4.dp),
                        ) {
                            Box(Modifier.size(6.dp).clip(CircleShape).background(dotColor))
                            Text(
                                text = "@$shortName",
                                fontSize = 10.sp,
                                fontWeight = FontWeight.Medium,
                                fontFamily = fonts.mono,
                                color = if (isMuted) palette.textMuted else palette.textPrimary,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f),
                            )
                            Text(
                                text = "${node.postCountUpToSeq}",
                                fontSize = 9.5.sp,
                                fontFamily = fonts.mono,
                                color = palette.textMuted,
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun TerminalTabView(
    state: AgyAppState,
    terminalBuffer: TerminalBuffer,
    onSendInput: (String) -> Unit,
    onSignal: (String) -> Unit,
    onClear: () -> Unit,
    onRestart: () -> Unit,
) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    val insp = state.inspector
    var cmdInput by remember { mutableStateOf("") }
    var ctrlArmed by remember { mutableStateOf(false) }
    var altArmed by remember { mutableStateOf(false) }

    val lines = remember(insp.terminalRevision) {
        terminalBuffer.getVisibleLines(0)
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .imePadding()
            .padding(8.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            val statusColor = when (insp.terminalWsState) {
                WsConnectionState.Connected -> palette.green
                WsConnectionState.Connecting -> palette.amber
                WsConnectionState.Disconnected -> palette.red
            }
            Box(Modifier.size(7.dp).clip(CircleShape).background(statusColor))
            if (state.nodes.isNotEmpty()) {
                val activeNodeLabel = state.activeSession?.let { s ->
                    if (s.resolvedNodeId == "local") state.localNodeLabel else (s.nodeLabel ?: s.resolvedNodeId)
                } ?: state.localNodeLabel
                Surface(
                    color = palette.bgSurface,
                    shape = RoundedCornerShape(6.dp),
                    border = BorderStroke(1.dp, palette.borderSubtle),
                ) {
                    Text(
                        text = activeNodeLabel,
                        fontSize = 10.5.sp,
                        color = palette.textSecondary,
                        modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
                    )
                }
            }
            if (insp.terminalBackend.isNotBlank()) {
                Surface(
                    color = palette.bgSurface,
                    shape = RoundedCornerShape(6.dp),
                    border = BorderStroke(1.dp, palette.borderSubtle),
                ) {
                    Text(
                        text = insp.terminalBackend,
                        fontSize = 10.5.sp,
                        fontFamily = fonts.mono,
                        color = palette.textMuted,
                        modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
                    )
                }
            }
            Text(
                text = state.contractPath(insp.terminalCwd).ifBlank { "Shell" },
                fontSize = 12.sp,
                fontFamily = fonts.mono,
                color = palette.textPrimary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Spacer(Modifier.width(4.dp))
            TermActionChip("Ctrl+C") { onSignal("SIGINT") }
            TermActionChip("Copy") { copyToClipboard(terminalBuffer.getPlainText()) }
            TermActionChip("Clear", onClear)
            TermActionChip("Restart", onRestart)
        }

        Surface(
            color = Color(0xFF141413),
            shape = RoundedCornerShape(10.dp),
            border = BorderStroke(1.dp, palette.border),
            modifier = Modifier.weight(1f).fillMaxWidth(),
        ) {
            val blockedCode = insp.terminalBlockedCode
            if (blockedCode != null) {
                val blockedMsg = when (blockedCode) {
                    4403 -> "Terminal disabled on this device (--no-terminal)."
                    4503 -> "Device is offline — terminal will reconnect when it comes back online."
                    4429 -> "Maximum concurrent terminals reached (8). Close another terminal and retry."
                    4504 -> "Timed out opening remote terminal."
                    else -> insp.terminalStatusMessage ?: "Terminal unavailable (code $blockedCode)."
                }
                Box(
                    modifier = Modifier.fillMaxSize().padding(20.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Text(
                            text = blockedMsg,
                            fontSize = 12.5.sp,
                            color = palette.textMuted,
                        )
                        if (blockedCode != 4403) {
                            AgySurfaceButton(text = "Retry", icon = AgyIcons.Refresh, onClick = onRestart)
                        }
                    }
                }
            } else {
                SelectionContainer {
                    Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .verticalScroll(rememberScrollState())
                            .horizontalScroll(rememberScrollState())
                            .padding(10.dp),
                    ) {
                        Column {
                            lines.forEachIndexed { rIdx, rowCells ->
                                val isCursorRow = !terminalBuffer.isAltScreen && rIdx == terminalBuffer.row && terminalBuffer.cursorVisible
                                Text(
                                    text = renderTerminalRow(rowCells, if (isCursorRow) terminalBuffer.col else -1),
                                    fontSize = 11.5.sp,
                                    fontFamily = fonts.mono,
                                    lineHeight = 16.sp,
                                )
                            }
                        }
                    }
                }
            }
        }

        Row(
            modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(5.dp),
        ) {
            ExtraKeyChip("Esc") { onSendInput("\u001b") }
            ExtraKeyChip("Tab") { onSendInput("\t") }
            ExtraKeyChip("Ctrl", active = ctrlArmed) { ctrlArmed = !ctrlArmed }
            ExtraKeyChip("Alt", active = altArmed) { altArmed = !altArmed }
            ExtraKeyChip("↑") { onSendInput(if (terminalBuffer.appCursorKeys) "\u001bOA" else "\u001b[A") }
            ExtraKeyChip("↓") { onSendInput(if (terminalBuffer.appCursorKeys) "\u001bOB" else "\u001b[B") }
            ExtraKeyChip("←") { onSendInput(if (terminalBuffer.appCursorKeys) "\u001bOD" else "\u001b[D") }
            ExtraKeyChip("→") { onSendInput(if (terminalBuffer.appCursorKeys) "\u001bOC" else "\u001b[C") }
            ExtraKeyChip("|") { onSendInput("|") }
            ExtraKeyChip("/") { onSendInput("/") }
            ExtraKeyChip("~") { onSendInput("~") }
            ExtraKeyChip("-") { onSendInput("-") }
        }

        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            AgyFlatInput(
                value = cmdInput,
                onValueChange = { next ->
                    if (ctrlArmed && next.length == 1) {
                        val c = next[0].uppercaseChar()
                        if (c in 'A'..'Z') {
                            onSendInput((c.code - 64).toChar().toString())
                        }
                        ctrlArmed = false
                        cmdInput = ""
                    } else if (altArmed && next.length == 1) {
                        onSendInput("\u001b$next")
                        altArmed = false
                        cmdInput = ""
                    } else {
                        cmdInput = next
                    }
                },
                placeholder = "Type command & press Enter...",
                mono = true,
                modifier = Modifier
                    .weight(1f)
                    .onPreviewKeyEvent { evt ->
                        if (evt.type == KeyEventType.KeyDown && (evt.key == Key.Enter || evt.key == Key.NumPadEnter)) {
                            onSendInput("$cmdInput\r")
                            cmdInput = ""
                            true
                        } else false
                    },
            )
            AgySurfaceButton(
                text = "Run",
                onClick = {
                    onSendInput("$cmdInput\r")
                    cmdInput = ""
                },
            )
        }
    }
}

@Composable
private fun TermActionChip(label: String, onClick: () -> Unit) {
    val palette = LocalAgyPalette.current
    Surface(
        color = palette.bgSurface,
        shape = RoundedCornerShape(7.dp),
        border = BorderStroke(1.dp, palette.borderSubtle),
        modifier = Modifier.clip(RoundedCornerShape(7.dp)).clickable(onClick = onClick),
    ) {
        Text(label, fontSize = 11.5.sp, color = palette.textSecondary, modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp))
    }
}

@Composable
private fun ExtraKeyChip(label: String, active: Boolean = false, onClick: () -> Unit) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    Surface(
        color = if (active) palette.accent else palette.bgSurface,
        shape = RoundedCornerShape(7.dp),
        border = BorderStroke(1.dp, if (active) palette.accent else palette.border),
        modifier = Modifier.clip(RoundedCornerShape(7.dp)).clickable(onClick = onClick),
    ) {
        Text(
            text = label,
            fontSize = 12.sp,
            fontFamily = fonts.mono,
            color = if (active) palette.onAccent else palette.textPrimary,
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
        )
    }
}

private val ANSI_16_COLORS = arrayOf(
    Color(0xFF1D1C1A), Color(0xFFD9655A), Color(0xFF6BC48C), Color(0xFFE6B35A),
    Color(0xFF7CB4F5), Color(0xFFC58AF9), Color(0xFF6ED0D6), Color(0xFFECEAE4),
    Color(0xFF6E6A62), Color(0xFFEE7C73), Color(0xFF8BE0A8), Color(0xFFF5CA76),
    Color(0xFF9AC9FA), Color(0xFFD8AEFA), Color(0xFF91E3E8), Color(0xFFFFFFFF),
)

private fun resolveTermColor(color: TermColor, defaultColor: Color): Color = when (color) {
    TermColor.Default -> defaultColor
    is TermColor.Rgb -> Color(color.r, color.g, color.b)
    is TermColor.Palette -> {
        val idx = color.index.coerceIn(0, 255)
        when {
            idx < 16 -> ANSI_16_COLORS[idx]
            idx >= 232 -> {
                val v = 8 + (idx - 232) * 10
                Color(v, v, v)
            }
            else -> {
                val c = idx - 16
                val b = c % 6
                val g = (c / 6) % 6
                val r = c / 36
                fun scale(k: Int) = if (k == 0) 0 else 55 + k * 40
                Color(scale(r), scale(g), scale(b))
            }
        }
    }
}

private fun renderTerminalRow(rowCells: Array<TermCell>, cursorCol: Int): AnnotatedString {
    val defaultFg = Color(0xFFECEAE4)
    val defaultBg = Color(0xFF141413)
    var lastNonSpace = rowCells.lastIndex
    while (lastNonSpace >= 0 && rowCells[lastNonSpace].ch == ' ' && rowCells[lastNonSpace].bg == TermColor.Default && lastNonSpace != cursorCol) {
        lastNonSpace -= 1
    }
    if (lastNonSpace < 0) return AnnotatedString(" ")
    return buildAnnotatedString {
        for (c in 0..lastNonSpace) {
            val cell = rowCells[c]
            val inverse = (cell.flags and TERM_FLAG_INVERSE) != 0 || c == cursorCol
            val rawFg = resolveTermColor(cell.fg, defaultFg)
            val rawBg = resolveTermColor(cell.bg, defaultBg)
            val effFg = if (inverse) rawBg else rawFg
            val effBg = if (inverse) rawFg else rawBg
            val style = SpanStyle(
                color = if ((cell.flags and TERM_FLAG_DIM) != 0) effFg.copy(alpha = 0.65f) else effFg,
                background = if (effBg != defaultBg) effBg else Color.Unspecified,
                fontWeight = if ((cell.flags and TERM_FLAG_BOLD) != 0) FontWeight.Medium else FontWeight.Normal,
                fontStyle = if ((cell.flags and TERM_FLAG_ITALIC) != 0) FontStyle.Italic else FontStyle.Normal,
                textDecoration = when {
                    (cell.flags and TERM_FLAG_UNDERLINE) != 0 -> TextDecoration.Underline
                    (cell.flags and TERM_FLAG_STRIKE) != 0 -> TextDecoration.LineThrough
                    else -> TextDecoration.None
                },
            )
            withStyle(style) { append(cell.ch) }
        }
    }
}
