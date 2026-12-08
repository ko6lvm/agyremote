package org.ko6lvm.agyremote.shared.ui

import androidx.compose.animation.AnimatedContent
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
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import org.ko6lvm.agyremote.shared.model.ProjectInfo
import org.ko6lvm.agyremote.shared.model.QuotaBucket
import org.ko6lvm.agyremote.shared.model.UsageBucket
import org.ko6lvm.agyremote.shared.model.UsageChatDetailResponse
import org.ko6lvm.agyremote.shared.model.UsageChatRow
import org.ko6lvm.agyremote.shared.model.UsageModelRow
import org.ko6lvm.agyremote.shared.model.UsageQuotaConfig
import org.ko6lvm.agyremote.shared.state.AgyAppState
import org.ko6lvm.agyremote.shared.ui.components.AgyAnimatedDisclosure
import org.ko6lvm.agyremote.shared.ui.components.AgyFlatInput
import org.ko6lvm.agyremote.shared.ui.components.AgyIconButton
import org.ko6lvm.agyremote.shared.ui.components.AgyIcons
import org.ko6lvm.agyremote.shared.ui.components.AgyRotatingChevron
import org.ko6lvm.agyremote.shared.ui.components.AgySearchInput
import org.ko6lvm.agyremote.shared.ui.components.AgySegmentedControl
import org.ko6lvm.agyremote.shared.ui.components.AgySurfaceButton
import org.ko6lvm.agyremote.shared.ui.theme.LocalAgyFonts
import org.ko6lvm.agyremote.shared.ui.theme.LocalAgyPalette

private val PRESET_WINDOWS = listOf("30m", "1h", "5h", "24h", "7d")

private fun inferUsageBrand(modelName: String?): String? {
    val m = modelName.orEmpty().lowercase()
    return when {
        m.isBlank() -> null
        "orchestrator" in m || "agy" in m -> "agyremote"
        "claude" in m || "opus" in m || "sonnet" in m || "haiku" in m -> "claude"
        "gemini" in m || "flash" in m -> "gemini"
        else -> null
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun UsageScreen(
    state: AgyAppState,
    showMenuButton: Boolean,
    onOpenMenu: () -> Unit,
    onBackToChat: () -> Unit,
    onRefresh: (Boolean) -> Unit,
    onSelectWindow: (String, String?) -> Unit,
    onSelectDevice: (String) -> Unit,
    onSelectPool: (String) -> Unit,
    onSelectProject: (String) -> Unit,
    onSelectGroup: (String) -> Unit,
    onSelectSort: (String) -> Unit,
    onSearchChange: (String) -> Unit,
    onToggleIncludeCache: () -> Unit,
    onToggleAutoRefresh: (Boolean) -> Unit,
    onOpenChatDetail: (String) -> Unit,
    onCloseChatDetail: () -> Unit,
    onSaveCalibration: (UsageQuotaConfig) -> Unit,
    onRefreshRetiredProjects: () -> Unit,
    onMergeRetiredProject: (String, String) -> Unit,
    onPurgeDeletedProject: (String) -> Unit,
    onSnapshotUsage: () -> Unit,
    onJumpToChat: (String) -> Unit,
    onExport: (String) -> Unit,
) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    val ui = state.usageUi
    val usage = ui.usage
    val tnum = remember { TextStyle(fontFeatureSettings = "tnum") }

    var showCalibration by remember { mutableStateOf(false) }
    var showCustomRange by remember { mutableStateOf(false) }
    var activeTab by remember { mutableStateOf("overview") } // "overview" | "models" | "export"
    var chartMode by remember { mutableStateOf("chart") } // "chart" | "table"
    var customSince by remember(ui.window) { mutableStateOf(if (ui.window in PRESET_WINDOWS) "" else ui.window) }
    var customUntil by remember(ui.until) { mutableStateOf(ui.until.orEmpty()) }
    val expandedChatCids = remember { mutableStateMapOf<String, Boolean>() }
    val expandedModelKeys = remember { mutableStateMapOf<String, Boolean>() }

    LaunchedEffect(ui.autoRefreshEnabled) {
        if (!ui.autoRefreshEnabled) return@LaunchedEffect
        while (true) {
            delay(30_000L)
            onRefresh(false)
        }
    }

    Column(modifier = Modifier.fillMaxSize().background(palette.bgCanvas)) {
        // Top Header (clean sentence case in fonts.sans + tabular numbers)
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 14.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            if (showMenuButton) {
                AgyIconButton(icon = AgyIcons.SidebarPanel, contentDescription = "Sidebar", onClick = onOpenMenu)
            }
            AgyIconButton(icon = AgyIcons.ChevronLeft, contentDescription = "Back to chat", onClick = onBackToChat)
            Column(modifier = Modifier.weight(1f)) {
                Text("Usage & Quota", fontSize = 15.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
                val sub = usage?.summary?.let {
                    "${it.chatsTotal} chats · ${it.calls} calls · window ${ui.window}"
                } ?: if (ui.loading) "Scanning transcripts..." else "Ready"
                Text(
                    text = sub,
                    fontSize = 11.5.sp,
                    style = tnum,
                    color = palette.textMuted,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            Row(
                modifier = Modifier.horizontalScroll(rememberScrollState()),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Surface(
                    color = if (ui.autoRefreshEnabled) palette.usageTintGreen else palette.bgSurface,
                    shape = RoundedCornerShape(8.dp),
                    border = BorderStroke(1.dp, if (ui.autoRefreshEnabled) palette.green else palette.border),
                    modifier = Modifier.clip(RoundedCornerShape(8.dp)).clickable { onToggleAutoRefresh(!ui.autoRefreshEnabled) },
                ) {
                    Text(
                        text = if (ui.autoRefreshEnabled) "Auto 30s on" else "Auto 30s",
                        fontSize = 11.5.sp,
                        fontWeight = if (ui.autoRefreshEnabled) FontWeight.Medium else FontWeight.Normal,
                        color = if (ui.autoRefreshEnabled) palette.green else palette.textSecondary,
                        modifier = Modifier.padding(horizontal = 9.dp, vertical = 6.dp),
                    )
                }
                AgySurfaceButton(
                    text = if (ui.syncingQuota) "Syncing..." else "Sync /quota",
                    icon = AgyIcons.Refresh,
                    enabled = !ui.syncingQuota,
                    onClick = { onRefresh(true) },
                )
                AgyIconButton(icon = AgyIcons.Settings, contentDescription = "Configure calibration", onClick = { showCalibration = true })
                AgyIconButton(icon = AgyIcons.Refresh, contentDescription = "Refresh usage", onClick = { onRefresh(false) })
            }
        }
        HorizontalDivider(color = palette.borderSubtle)

        if (!ui.statusNotice.isNullOrBlank()) {
            Text(
                text = ui.statusNotice,
                fontSize = 12.sp,
                color = palette.accent,
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp),
            )
        }

        Column(
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 16.dp, vertical = 14.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Box(modifier = Modifier.fillMaxWidth(), contentAlignment = Alignment.TopCenter) {
                Column(
                    modifier = Modifier.widthIn(max = 920.dp).fillMaxWidth(),
                    verticalArrangement = Arrangement.spacedBy(14.dp),
                ) {
                    // Row 1: Primary Tabs + Window Presets + Custom Toggle
                    FlowRow(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        AgySegmentedControl(
                            options = listOf("overview" to "Overview", "models" to "Models & Rates", "export" to "Export"),
                            selected = activeTab,
                            onSelect = { activeTab = it },
                        )
                    }

                    Row(
                        modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        PRESET_WINDOWS.forEach { w ->
                            val kpi = ui.overview?.windows?.get(w)
                            val active = ui.window == w && ui.until.isNullOrBlank()
                            Surface(
                                color = if (active) palette.bgSurface else palette.bgSidebar,
                                shape = RoundedCornerShape(10.dp),
                                border = BorderStroke(1.dp, if (active) palette.accent else palette.borderSubtle),
                                modifier = Modifier.clip(RoundedCornerShape(10.dp)).clickable {
                                    showCustomRange = false
                                    onSelectWindow(w, null)
                                },
                            ) {
                                Column(modifier = Modifier.padding(horizontal = 12.dp, vertical = 7.dp)) {
                                    Text(w, fontSize = 11.5.sp, fontWeight = FontWeight.Medium, color = if (active) palette.accent else palette.textSecondary)
                                    val cost = if (ui.includeCache) kpi?.totalCostUsd else kpi?.totalCostExclCacheUsd
                                    Text(
                                        text = if (cost != null) "$${formatDecimal(cost, 2)}" else "—",
                                        fontSize = 13.5.sp,
                                        style = tnum,
                                        fontWeight = FontWeight.Medium,
                                        color = palette.textPrimary,
                                    )
                                }
                            }
                        }

                        val customActive = ui.window !in PRESET_WINDOWS || !ui.until.isNullOrBlank()
                        Surface(
                            color = if (showCustomRange || customActive) palette.bgSurface else palette.bgSidebar,
                            shape = RoundedCornerShape(10.dp),
                            border = BorderStroke(1.dp, if (customActive || showCustomRange) palette.accent else palette.borderSubtle),
                            modifier = Modifier.clip(RoundedCornerShape(10.dp)).clickable { showCustomRange = !showCustomRange },
                        ) {
                            Column(modifier = Modifier.padding(horizontal = 12.dp, vertical = 7.dp)) {
                                Text("Custom", fontSize = 11.5.sp, fontWeight = FontWeight.Medium, color = if (customActive) palette.accent else palette.textSecondary)
                                Text(
                                    text = if (customActive) ui.window else "Range",
                                    fontSize = 12.sp,
                                    color = palette.textMuted,
                                )
                            }
                        }
                    }

                    // Active custom window chip
                    val hasCustomWindow = ui.window !in PRESET_WINDOWS || !ui.until.isNullOrBlank()
                    if (hasCustomWindow) {
                        Surface(
                            color = palette.bgSurface,
                            shape = RoundedCornerShape(8.dp),
                            border = BorderStroke(1.dp, palette.accent),
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                val label = buildString {
                                    append("Window: ${ui.window}")
                                    if (!ui.until.isNullOrBlank()) append(" -> ${ui.until}")
                                }
                                Text(label, fontSize = 12.sp, style = tnum, color = palette.textPrimary)
                                Icon(
                                    imageVector = AgyIcons.Close,
                                    contentDescription = "Clear custom window",
                                    tint = palette.textMuted,
                                    modifier = Modifier.size(13.dp).clickable { onSelectWindow("24h", null) },
                                )
                            }
                        }
                    }

                    // Inline custom range popover
                    AgyAnimatedDisclosure(expanded = showCustomRange) {
                        Surface(
                            color = palette.bgSurface,
                            shape = RoundedCornerShape(10.dp),
                            border = BorderStroke(1.dp, palette.border),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            FlowRow(
                                modifier = Modifier.padding(10.dp),
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                AgyFlatInput(
                                    value = customSince,
                                    onValueChange = { customSince = it },
                                    placeholder = "Since (e.g. 2h, 14d, 2026-12-01)",
                                    mono = true,
                                    modifier = Modifier.widthIn(min = 180.dp, max = 260.dp),
                                )
                                AgyFlatInput(
                                    value = customUntil,
                                    onValueChange = { customUntil = it },
                                    placeholder = "Until (optional ISO/UTC)",
                                    mono = true,
                                    modifier = Modifier.widthIn(min = 180.dp, max = 260.dp),
                                )
                                AgySurfaceButton(
                                    text = "Apply",
                                    accentFill = true,
                                    enabled = customSince.isNotBlank(),
                                    onClick = {
                                        onSelectWindow(customSince.trim(), customUntil.trim().ifBlank { null })
                                        showCustomRange = false
                                    },
                                )
                            }
                        }
                    }

                    // Row 2: Context-aware filter pills (hidden on Export)
                    if (activeTab != "export") {
                        val projectNames = remember(state.projects, usage) {
                            val fromProj = state.projects.filter { !it.hidden }.mapNotNull { it.name.takeIf { n -> n.isNotBlank() } }
                            val fromChats = usage?.chats.orEmpty().mapNotNull { it.projectName.takeIf { n -> n.isNotBlank() } }
                            (listOf("all") + (fromProj + fromChats).distinct())
                        }
                        val deviceRows = remember(usage?.nodes, state.nodes, state.localNodeLabel) {
                            val fromUsage = usage?.nodes.orEmpty()
                            if (fromUsage.isNotEmpty()) {
                                fromUsage
                            } else if (state.nodes.isNotEmpty()) {
                                listOf(org.ko6lvm.agyremote.shared.model.UsageNodeSummary("local", state.localNodeLabel, online = true)) +
                                    state.nodes.map { org.ko6lvm.agyremote.shared.model.UsageNodeSummary(it.id, it.label.ifBlank { it.id }, online = it.online) }
                            } else {
                                emptyList()
                            }
                        }
                        val showDevices = state.nodes.isNotEmpty() || deviceRows.size > 1

                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            FlowRow(
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                listOf(
                                    "all" to "All pools",
                                    "gemini" to "Gemini",
                                    "claude" to "Claude / 3P",
                                    "monitors" to "Safety Monitors",
                                ).forEach { (id, label) ->
                                    val sel = ui.pool == id
                                    UsageFilterChip(
                                        label = label,
                                        selected = sel,
                                        onClick = { onSelectPool(id) },
                                    )
                                }

                                Surface(
                                    color = if (ui.includeCache) palette.usageTintGreen else palette.bgSurface,
                                    shape = RoundedCornerShape(8.dp),
                                    border = BorderStroke(1.dp, if (ui.includeCache) palette.green else palette.border),
                                    modifier = Modifier.clip(RoundedCornerShape(8.dp)).clickable(onClick = onToggleIncludeCache),
                                ) {
                                    Text(
                                        text = if (ui.includeCache) "Include cache: on" else "Include cache: off",
                                        fontSize = 12.sp,
                                        color = if (ui.includeCache) palette.green else palette.textSecondary,
                                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                                    )
                                }

                                if (activeTab != "models") {
                                    AgySegmentedControl(
                                        options = listOf("grouped" to "Grouped", "flat" to "Flat"),
                                        selected = ui.group,
                                        onSelect = onSelectGroup,
                                    )
                                }
                            }

                            if (showDevices) {
                                Row(
                                    modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    UsageFilterChip(
                                        label = "All devices",
                                        selected = ui.device == "all",
                                        onClick = { onSelectDevice("all") },
                                    )
                                    deviceRows.forEach { d ->
                                        val sel = ui.device == d.nodeId
                                        Surface(
                                            color = if (sel) palette.bgSurface else palette.bgSidebar,
                                            shape = RoundedCornerShape(8.dp),
                                            border = BorderStroke(1.dp, if (sel) palette.accent else palette.borderSubtle),
                                            modifier = Modifier.clip(RoundedCornerShape(8.dp)).clickable { onSelectDevice(d.nodeId) },
                                        ) {
                                            Row(
                                                modifier = Modifier.padding(horizontal = 9.dp, vertical = 5.dp),
                                                verticalAlignment = Alignment.CenterVertically,
                                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                            ) {
                                                Box(
                                                    modifier = Modifier
                                                        .size(6.dp)
                                                        .clip(CircleShape)
                                                        .background(if (d.online) palette.green else palette.textMuted),
                                                )
                                                Text(
                                                    text = d.label.ifBlank { d.nodeId },
                                                    fontSize = 12.sp,
                                                    fontWeight = if (sel) FontWeight.Medium else FontWeight.Normal,
                                                    color = if (sel) palette.textPrimary else palette.textSecondary,
                                                )
                                                if (d.calls > 0 || d.costUsd > 0.0) {
                                                    Text(
                                                        text = "$${formatDecimal(d.costUsd, 2)}",
                                                        fontSize = 11.sp,
                                                        style = tnum,
                                                        color = palette.textMuted,
                                                    )
                                                }
                                            }
                                        }
                                    }
                                }
                            }

                            if (activeTab != "models" && projectNames.size > 2) {
                                Row(
                                    modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                ) {
                                    projectNames.forEach { proj ->
                                        UsageFilterChip(
                                            label = if (proj == "all") "All projects" else proj,
                                            selected = ui.project == proj,
                                            onClick = { onSelectProject(proj) },
                                        )
                                    }
                                }
                            }
                        }
                    }

                    when (activeTab) {
                        "export" -> {
                            Surface(
                                color = palette.bgSurface,
                                shape = RoundedCornerShape(12.dp),
                                border = BorderStroke(1.dp, palette.border),
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                                    Text("Export Usage & Quota Data", fontSize = 15.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
                                    Text(
                                        text = "Active slice: window ${ui.window}" +
                                            (ui.until?.let { " to $it" } ?: "") +
                                            " · pool ${ui.pool} · device ${ui.device} · project ${ui.project} · ${ui.group}",
                                        fontSize = 12.5.sp,
                                        color = palette.textSecondary,
                                    )
                                    FlowRow(
                                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                                        verticalArrangement = Arrangement.spacedBy(10.dp),
                                    ) {
                                        AgySurfaceButton(text = "Copy CSV", icon = AgyIcons.Download, accentFill = true, onClick = { onExport("csv") })
                                        AgySurfaceButton(text = "Copy JSON", icon = AgyIcons.Copy, onClick = { onExport("json") })
                                        AgySurfaceButton(text = "Snapshot to SQLite", icon = AgyIcons.Database, onClick = onSnapshotUsage)
                                    }
                                }
                            }
                        }

                        "models" -> {
                            // Grouped Model Usage (by base_model with expandable effort tiers)
                            val modelGroups = remember(usage?.models) {
                                usage?.models.orEmpty().groupBy { m -> m.baseModel.ifBlank { m.model } }
                            }
                            Surface(
                                color = palette.bgSurface,
                                shape = RoundedCornerShape(12.dp),
                                border = BorderStroke(1.dp, palette.border),
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                    Text("Models (${modelGroups.size})", fontSize = 14.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
                                    if (modelGroups.isEmpty()) {
                                        Text("No model calls in this window.", fontSize = 12.5.sp, color = palette.textMuted)
                                    } else {
                                        modelGroups.entries.forEachIndexed { idx, (baseName, tiers) ->
                                            val totalCalls = tiers.sumOf { it.calls }
                                            val totalIn = tiers.sumOf { it.inputTokens }
                                            val totalCache = tiers.sumOf { it.cacheReadTokens }
                                            val totalOut = tiers.sumOf { it.outputTokens }
                                            val totalCost = tiers.sumOf { it.costUsd }
                                            val hasMonitor = tiers.any { it.isMonitor }
                                            val hasTiers = tiers.size > 1
                                            val expanded = expandedModelKeys[baseName] == true

                                            Row(
                                                modifier = Modifier
                                                    .fillMaxWidth()
                                                    .clip(RoundedCornerShape(6.dp))
                                                    .clickable(enabled = hasTiers) { expandedModelKeys[baseName] = !expanded }
                                                    .padding(vertical = 4.dp),
                                                horizontalArrangement = Arrangement.SpaceBetween,
                                                verticalAlignment = Alignment.CenterVertically,
                                            ) {
                                                Row(
                                                    modifier = Modifier.weight(1f),
                                                    verticalAlignment = Alignment.CenterVertically,
                                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                                ) {
                                                    if (hasTiers) {
                                                        AgyRotatingChevron(expanded = expanded, size = 14.dp)
                                                    } else {
                                                        Spacer(Modifier.width(14.dp))
                                                    }
                                                    ModelBrandIcon(brand = inferUsageBrand(baseName), modifier = Modifier.size(13.dp))
                                                    Column(modifier = Modifier.weight(1f)) {
                                                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                                            Text(baseName, fontSize = 13.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                                            if (hasTiers) {
                                                                UsageTagPill("${tiers.size} tiers", palette.bgSidebar, palette.textMuted)
                                                            }
                                                            if (hasMonitor) {
                                                                UsageTagPill("Monitor", palette.usageTintAmber, palette.amber)
                                                            }
                                                        }
                                                        Text(
                                                            text = "$totalCalls calls · in ${formatTokensCompact(totalIn)} · cache ${formatTokensCompact(totalCache)} · out ${formatTokensCompact(totalOut)}",
                                                            fontSize = 11.sp,
                                                            style = tnum,
                                                            color = palette.textMuted,
                                                        )
                                                    }
                                                }
                                                Text("$${formatDecimal(totalCost, 3)}", fontSize = 13.sp, style = tnum, fontWeight = FontWeight.Medium, color = palette.textPrimary)
                                            }

                                            AgyAnimatedDisclosure(expanded = expanded && hasTiers) {
                                                Column(modifier = Modifier.fillMaxWidth()) {
                                                    tiers.forEach { tier ->
                                                        Row(
                                                            modifier = Modifier
                                                                .fillMaxWidth()
                                                                .padding(start = 36.dp, top = 2.dp, bottom = 4.dp),
                                                            horizontalArrangement = Arrangement.SpaceBetween,
                                                            verticalAlignment = Alignment.CenterVertically,
                                                        ) {
                                                            Column(modifier = Modifier.weight(1f)) {
                                                                Text(
                                                                    text = tier.effort.ifBlank { tier.model },
                                                                    fontSize = 12.sp,
                                                                    color = palette.textSecondary,
                                                                )
                                                                Text(
                                                                    text = "${tier.calls} calls · ${formatTokensCompact(tier.totalTokens)} tok",
                                                                    fontSize = 11.sp,
                                                                    style = tnum,
                                                                    color = palette.textMuted,
                                                                )
                                                            }
                                                            Text("$${formatDecimal(tier.costUsd, 3)}", fontSize = 12.sp, style = tnum, color = palette.textSecondary)
                                                        }
                                                    }
                                                }
                                            }
                                            if (idx < modelGroups.size - 1) {
                                                HorizontalDivider(color = palette.borderSubtle)
                                            }
                                        }
                                    }
                                }
                            }

                            // Rate Cards
                            usage?.rateCards?.takeIf { it.isNotEmpty() }?.let { cards ->
                                Surface(
                                    color = palette.bgSurface,
                                    shape = RoundedCornerShape(12.dp),
                                    border = BorderStroke(1.dp, palette.border),
                                    modifier = Modifier.fillMaxWidth(),
                                ) {
                                    Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                        Text("Pricing Rates ($ / 1M tokens)", fontSize = 14.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
                                        cards.forEach { rc ->
                                            Row(
                                                modifier = Modifier.fillMaxWidth(),
                                                horizontalArrangement = Arrangement.SpaceBetween,
                                                verticalAlignment = Alignment.CenterVertically,
                                            ) {
                                                Row(
                                                    modifier = Modifier.weight(1f),
                                                    verticalAlignment = Alignment.CenterVertically,
                                                    horizontalArrangement = Arrangement.spacedBy(7.dp),
                                                ) {
                                                    ModelBrandIcon(brand = inferUsageBrand(rc.name.ifBlank { rc.id }), modifier = Modifier.size(12.dp))
                                                    Column {
                                                        Text(rc.name.ifBlank { rc.id }, fontSize = 12.5.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
                                                        Text(rc.pool.ifBlank { "default" }, fontSize = 11.sp, color = palette.textMuted)
                                                    }
                                                }
                                                Text(
                                                    text = "in $${formatDecimal(rc.input, 2)} · cache $${formatDecimal(rc.cacheRead, 2)} · out $${formatDecimal(rc.output, 2)}",
                                                    fontSize = 11.sp,
                                                    style = tnum,
                                                    color = palette.textSecondary,
                                                )
                                            }
                                            HorizontalDivider(color = palette.borderSubtle)
                                        }
                                    }
                                }
                            }
                        }

                        else -> {
                            // Partial calibration banner
                            val q = ui.quota
                            if (q?.calibrationPartial == true) {
                                val staleNames = q.staleNodes.mapNotNull { obj ->
                                    obj["label"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }
                                        ?: obj["node_id"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }
                                }
                                Surface(
                                    color = palette.usageTintAmber,
                                    shape = RoundedCornerShape(10.dp),
                                    border = BorderStroke(1.dp, palette.amber),
                                    modifier = Modifier.fillMaxWidth(),
                                ) {
                                    Text(
                                        text = if (staleNames.isNotEmpty()) {
                                            "Partial burn calibration: ${staleNames.joinToString(", ")} skipped or stale transcripts on latest scan."
                                        } else {
                                            "Partial burn calibration: one or more paired devices reported incomplete transcript scans."
                                        },
                                        fontSize = 12.sp,
                                        color = palette.amber,
                                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                                    )
                                }
                            }

                            // Hero Quota Cards (Gemini & Claude / 3P)
                            if (q != null && q.buckets.isNotEmpty()) {
                                val gemBuckets = q.buckets.filter { it.pool == "gemini" }
                                val claudeBuckets = q.buckets.filter { it.pool != "gemini" }
                                BoxWithConstraints(modifier = Modifier.fillMaxWidth()) {
                                    val wideHero = maxWidth >= 680.dp && gemBuckets.isNotEmpty() && claudeBuckets.isNotEmpty()
                                    if (wideHero) {
                                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                            QuotaHeroCard("Gemini Quota", "gemini", gemBuckets, Modifier.weight(1f))
                                            QuotaHeroCard("Claude / 3P Quota", "claude", claudeBuckets, Modifier.weight(1f))
                                        }
                                    } else {
                                        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                            if (gemBuckets.isNotEmpty()) {
                                                QuotaHeroCard("Gemini Quota", "gemini", gemBuckets, Modifier.fillMaxWidth())
                                            }
                                            if (claudeBuckets.isNotEmpty()) {
                                                QuotaHeroCard("Claude / 3P Quota", "claude", claudeBuckets, Modifier.fillMaxWidth())
                                            }
                                        }
                                    }
                                }
                            }

                            // 3 Tonal KPI Cards + Safety Monitors Burn Card
                            usage?.summary?.let { s ->
                                val totalCost = if (ui.includeCache) s.totalCostUsd else s.totalCostExclCacheUsd
                                val gemCost = if (ui.includeCache) s.geminiCostUsd else s.geminiCostExclCacheUsd
                                val claudeCost = if (ui.includeCache) s.claudeCostUsd else s.claudeCostExclCacheUsd
                                val splitTotal = (gemCost + claudeCost).coerceAtLeast(0.0)

                                BoxWithConstraints(modifier = Modifier.fillMaxWidth()) {
                                    val wideKpi = maxWidth >= 680.dp
                                    if (wideKpi) {
                                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                            SpendKpiCard(totalCost, gemCost, claudeCost, splitTotal, s.totalCostExclCacheUsd, ui.window, Modifier.weight(1f))
                                            TokensKpiCard(s, Modifier.weight(1f))
                                            ActivityKpiCard(s, Modifier.weight(1f))
                                        }
                                    } else {
                                        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                            SpendKpiCard(totalCost, gemCost, claudeCost, splitTotal, s.totalCostExclCacheUsd, ui.window, Modifier.fillMaxWidth())
                                            TokensKpiCard(s, Modifier.fillMaxWidth())
                                            ActivityKpiCard(s, Modifier.fillMaxWidth())
                                        }
                                    }
                                }

                                if (s.monitorCalls > 0 || ui.pool == "monitors") {
                                    Surface(
                                        color = palette.bgSurface,
                                        shape = RoundedCornerShape(12.dp),
                                        border = BorderStroke(1.dp, palette.border),
                                        modifier = Modifier.fillMaxWidth(),
                                    ) {
                                        Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                            Row(
                                                modifier = Modifier.fillMaxWidth(),
                                                horizontalArrangement = Arrangement.SpaceBetween,
                                                verticalAlignment = Alignment.CenterVertically,
                                            ) {
                                                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                                                    Icon(AgyIcons.Shield, null, tint = palette.amber, modifier = Modifier.size(15.dp))
                                                    Text("Safety Monitors Burn", fontSize = 13.5.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
                                                }
                                                Text(
                                                    text = "~$${formatDecimal(s.monitorCostUsd, 3)} · ${formatTokensCompact(s.monitorTokens)} tok",
                                                    fontSize = 12.5.sp,
                                                    style = tnum,
                                                    fontWeight = FontWeight.Medium,
                                                    color = palette.amber,
                                                )
                                            }
                                            FlowRow(
                                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                                verticalArrangement = Arrangement.spacedBy(6.dp),
                                            ) {
                                                UsageTagPill(
                                                    text = "Stage 2 · Pre-check: ${s.monitorS2Calls} calls · ~$${formatDecimal(s.monitorS2CostUsd, 3)}",
                                                    bg = palette.usageTintAmber,
                                                    fg = palette.amber,
                                                )
                                                UsageTagPill(
                                                    text = "Stage 3 · Full review: ${s.monitorS3Calls} calls (${s.monitorS3Triggered} triggered) · ~$${formatDecimal(s.monitorS3CostUsd, 3)}",
                                                    bg = palette.bgSidebar,
                                                    fg = palette.textSecondary,
                                                )
                                            }
                                        }
                                    }
                                }
                            }

                            // Burn Timeline Card (Chart | Table toggle)
                            usage?.buckets?.takeIf { it.isNotEmpty() }?.let { buckets ->
                                BurnTimelineCard(
                                    buckets = buckets,
                                    mode = chartMode,
                                    onModeChange = { chartMode = it },
                                )
                            }

                            // Sortable Per-Chat Usage Breakdown
                            Surface(
                                color = palette.bgSurface,
                                shape = RoundedCornerShape(12.dp),
                                border = BorderStroke(1.dp, palette.border),
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                        verticalAlignment = Alignment.CenterVertically,
                                    ) {
                                        Text("Per-Chat Breakdown (${usage?.chats?.size ?: 0})", fontSize = 14.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
                                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                            listOf("cost" to "Cost", "tokens" to "Tokens", "calls" to "Calls").forEach { (key, label) ->
                                                val active = ui.sortBy == key
                                                Text(
                                                    text = if (active) "$label ${if (ui.sortDir == "desc") "↓" else "↑"}" else label,
                                                    fontSize = 12.sp,
                                                    fontWeight = if (active) FontWeight.Medium else FontWeight.Normal,
                                                    color = if (active) palette.accent else palette.textSecondary,
                                                    modifier = Modifier.clickable { onSelectSort(key) }.padding(horizontal = 4.dp),
                                                )
                                            }
                                        }
                                    }

                                    AgySearchInput(
                                        value = ui.searchQuery,
                                        onValueChange = onSearchChange,
                                        placeholder = "Filter chats by title or project...",
                                    )

                                    if (ui.loading && usage == null) {
                                        Box(Modifier.fillMaxWidth().padding(20.dp), contentAlignment = Alignment.Center) {
                                            CircularProgressIndicator(Modifier.size(22.dp), strokeWidth = 2.dp, color = palette.accent)
                                        }
                                    } else {
                                        val chats = usage?.chats.orEmpty()
                                        if (chats.isEmpty()) {
                                            Text("No transcript activity in this window.", fontSize = 12.5.sp, color = palette.textMuted)
                                        } else {
                                            chats.take(80).forEach { row ->
                                                val subExpanded = expandedChatCids[row.cid] == true
                                                UsageChatRowView(
                                                    row = row,
                                                    showNodeBadge = state.nodes.isNotEmpty(),
                                                    expanded = subExpanded,
                                                    onToggleExpand = { expandedChatCids[row.cid] = !subExpanded },
                                                    onOpenDetail = { onOpenChatDetail(row.cid) },
                                                    onJumpToChat = { onJumpToChat(row.cid) },
                                                )
                                                HorizontalDivider(color = palette.borderSubtle)
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    ui.chatDetail?.let { detail ->
        UsageChatDetailDialog(
            detail = detail,
            onJumpToChat = onJumpToChat,
            onDismiss = onCloseChatDetail,
        )
    }

    if (showCalibration) {
        UsageCalibrationDialog(
            initial = ui.config ?: UsageQuotaConfig(),
            activeProjects = state.projects.filter { !it.hidden && it.mergedIntoId.isNullOrBlank() },
            retiredProjects = ui.retiredProjects,
            onRefreshRetiredProjects = onRefreshRetiredProjects,
            onMergeRetiredProject = onMergeRetiredProject,
            onPurgeDeletedProject = onPurgeDeletedProject,
            onSave = {
                onSaveCalibration(it)
                showCalibration = false
            },
            onDismiss = { showCalibration = false },
        )
    }
}

@Composable
private fun UsageFilterChip(
    label: String,
    selected: Boolean,
    onClick: () -> Unit,
) {
    val palette = LocalAgyPalette.current
    Surface(
        color = if (selected) palette.bgSurface else palette.bgSidebar,
        shape = RoundedCornerShape(8.dp),
        border = BorderStroke(1.dp, if (selected) palette.accent else palette.borderSubtle),
        modifier = Modifier.clip(RoundedCornerShape(8.dp)).clickable(onClick = onClick),
    ) {
        Text(
            text = label,
            fontSize = 12.sp,
            fontWeight = if (selected) FontWeight.Medium else FontWeight.Normal,
            color = if (selected) palette.textPrimary else palette.textSecondary,
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp),
        )
    }
}

@Composable
private fun UsageTagPill(
    text: String,
    bg: Color,
    fg: Color,
) {
    val palette = LocalAgyPalette.current
    Surface(
        color = bg,
        shape = RoundedCornerShape(6.dp),
        border = BorderStroke(1.dp, palette.borderSubtle),
    ) {
        Text(
            text = text,
            fontSize = 10.5.sp,
            style = TextStyle(fontFeatureSettings = "tnum"),
            color = fg,
            maxLines = 1,
            modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
        )
    }
}

@Composable
private fun QuotaHeroCard(
    title: String,
    brand: String,
    buckets: List<QuotaBucket>,
    modifier: Modifier = Modifier,
) {
    val palette = LocalAgyPalette.current
    val tnum = remember { TextStyle(fontFeatureSettings = "tnum") }
    Surface(
        color = palette.bgSurface,
        shape = RoundedCornerShape(12.dp),
        border = BorderStroke(1.dp, palette.border),
        modifier = modifier,
    ) {
        Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                ModelBrandIcon(brand = brand, modifier = Modifier.size(15.dp))
                Text(title, fontSize = 14.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
            }
            buckets.forEach { b ->
                val usedPct = (100 - b.remainingPct).coerceIn(0, 100)
                val barColor = when {
                    b.windowExpired -> palette.textMuted
                    usedPct >= 85 -> palette.red
                    usedPct >= 70 -> palette.amber
                    else -> palette.green
                }
                val rightLabel = when {
                    b.windowExpired -> "$usedPct% used · Rolled over (stale)"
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
                        Text(rightLabel, fontSize = 11.5.sp, style = tnum, color = barColor)
                    }
                    Box(Modifier.fillMaxWidth().height(7.dp).clip(RoundedCornerShape(4.dp)).background(palette.bgCode)) {
                        Box(
                            Modifier
                                .fillMaxWidth((usedPct / 100f).coerceIn(0f, 1f))
                                .fillMaxHeight()
                                .background(barColor),
                        )
                    }
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        val burnSub = when {
                            b.windowExpired -> "Sync /quota to refresh"
                            !b.windowActive -> "Idle"
                            b.monitorCalls > 0 -> "${b.burnLabel} · Mon ${b.monitorCalls}"
                            else -> b.burnLabel
                        }
                        Text(burnSub, fontSize = 11.sp, style = tnum, color = if (b.windowExpired) palette.amber else palette.textMuted)
                        Text(b.resetLabel, fontSize = 11.sp, style = tnum, color = palette.textMuted)
                    }
                }
            }
        }
    }
}

@Composable
private fun SpendKpiCard(
    totalCost: Double,
    gemCost: Double,
    claudeCost: Double,
    splitTotal: Double,
    exclCacheCost: Double,
    windowLabel: String,
    modifier: Modifier = Modifier,
) {
    val palette = LocalAgyPalette.current
    val tnum = remember { TextStyle(fontFeatureSettings = "tnum") }
    Surface(
        color = palette.bgSurface,
        shape = RoundedCornerShape(12.dp),
        border = BorderStroke(1.dp, palette.borderSubtle),
        modifier = modifier,
    ) {
        Column(modifier = Modifier.padding(13.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text("Total Spend ($windowLabel)", fontSize = 12.sp, color = palette.textSecondary)
            Text("$${formatDecimal(totalCost, 2)}", fontSize = 20.sp, style = tnum, fontWeight = FontWeight.Medium, color = palette.textPrimary)
            val gemFrac = if (splitTotal > 0.0) (gemCost / splitTotal).toFloat().coerceIn(0f, 1f) else 0f
            val claudeFrac = if (splitTotal > 0.0) (claudeCost / splitTotal).toFloat().coerceIn(0f, 1f) else 0f
            Row(modifier = Modifier.fillMaxWidth().height(5.dp).clip(RoundedCornerShape(3.dp)).background(palette.bgCode)) {
                if (gemFrac > 0f) Box(Modifier.weight(gemFrac).fillMaxHeight().background(palette.blue))
                if (claudeFrac > 0f) Box(Modifier.weight(claudeFrac).fillMaxHeight().background(palette.purple))
            }
            Text(
                text = "Gemini $${formatDecimal(gemCost, 2)} · Claude $${formatDecimal(claudeCost, 2)} · excl. cache $${formatDecimal(exclCacheCost, 2)}",
                fontSize = 11.sp,
                style = tnum,
                color = palette.textMuted,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

@Composable
private fun TokensKpiCard(
    s: org.ko6lvm.agyremote.shared.model.UsageSummary,
    modifier: Modifier = Modifier,
) {
    val palette = LocalAgyPalette.current
    val tnum = remember { TextStyle(fontFeatureSettings = "tnum") }
    Surface(
        color = palette.bgSurface,
        shape = RoundedCornerShape(12.dp),
        border = BorderStroke(1.dp, palette.borderSubtle),
        modifier = modifier,
    ) {
        Column(modifier = Modifier.padding(13.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Text("Tokens", fontSize = 12.sp, color = palette.textSecondary)
                UsageTagPill("Cache ${formatDecimal(s.cacheHitRatio * 100.0, 1)}%", palette.usageTintGreen, palette.green)
            }
            Text(formatTokensCompact(s.totalTokens), fontSize = 20.sp, style = tnum, fontWeight = FontWeight.Medium, color = palette.textPrimary)
            Text(
                text = "in ${formatTokensCompact(s.inputTokens)} · cache ${formatTokensCompact(s.cacheReadTokens)} · out ${formatTokensCompact(s.outputTokens)}",
                fontSize = 11.sp,
                style = tnum,
                color = palette.textMuted,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ActivityKpiCard(
    s: org.ko6lvm.agyremote.shared.model.UsageSummary,
    modifier: Modifier = Modifier,
) {
    val palette = LocalAgyPalette.current
    val tnum = remember { TextStyle(fontFeatureSettings = "tnum") }
    Surface(
        color = palette.bgSurface,
        shape = RoundedCornerShape(12.dp),
        border = BorderStroke(1.dp, palette.borderSubtle),
        modifier = modifier,
    ) {
        Column(modifier = Modifier.padding(13.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text("Activity & Calls", fontSize = 12.sp, color = palette.textSecondary)
            Text("${s.calls} calls · ${s.chatsTotal} chats", fontSize = 20.sp, style = tnum, fontWeight = FontWeight.Medium, color = palette.textPrimary)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(5.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                if (s.chatsPartial > 0) UsageTagPill("Partial ${s.chatsPartial}", palette.usageTintAmber, palette.amber)
                if (s.switchCount > 0) UsageTagPill("Switch ${s.switchCount}", palette.usageTintPurple, palette.purple)
                if (s.autoSwitchCount > 0) UsageTagPill("Auto ${s.autoSwitchCount}", palette.usageTintBlue, palette.blue)
                if (s.rewindCount > 0) UsageTagPill("Rewind ${s.rewindCount}", palette.usageTintRed, palette.red)
            }
        }
    }
}

@Composable
private fun BurnTimelineCard(
    buckets: List<UsageBucket>,
    mode: String,
    onModeChange: (String) -> Unit,
) {
    val palette = LocalAgyPalette.current
    val tnum = remember { TextStyle(fontFeatureSettings = "tnum") }
    var selectedIdx by remember(buckets) { mutableIntStateOf(buckets.indexOfLast { it.totalCost > 0.0 }.coerceAtLeast(0)) }
    val maxCost = remember(buckets) { (buckets.maxOfOrNull { it.totalCost + it.monitorCost } ?: 0.0).coerceAtLeast(0.01) }
    val selected = buckets.getOrNull(selectedIdx)

    Surface(
        color = palette.bgSurface,
        shape = RoundedCornerShape(12.dp),
        border = BorderStroke(1.dp, palette.border),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text("Burn Timeline", fontSize = 14.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
                    if (selected != null) {
                        val monSuffix = if (selected.monitorCost > 0.0) " · Mon $${formatDecimal(selected.monitorCost, 3)}" else ""
                        Text(
                            text = "${selected.label} · $${formatDecimal(selected.totalCost, 3)}$monSuffix (${selected.calls} calls)",
                            fontSize = 11.5.sp,
                            style = tnum,
                            color = palette.textSecondary,
                        )
                    }
                }
                AgySegmentedControl(
                    options = listOf("chart" to "Chart", "table" to "Table"),
                    selected = mode,
                    onSelect = onModeChange,
                )
            }

            AnimatedContent(targetState = mode, label = "burnTimelineMode") { curMode ->
                Column(modifier = Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (curMode == "table") {
                        val activeBuckets = remember(buckets) { buckets.filter { it.calls > 0 || it.totalCost > 0.0 || it.monitorCost > 0.0 } }
                        if (activeBuckets.isEmpty()) {
                            Text("No active buckets in this range.", fontSize = 12.sp, color = palette.textMuted)
                        } else {
                            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                activeBuckets.takeLast(24).forEach { b ->
                                    Row(
                                        modifier = Modifier.fillMaxWidth().padding(vertical = 3.dp),
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                        verticalAlignment = Alignment.CenterVertically,
                                    ) {
                                        Text(b.label, fontSize = 12.sp, style = tnum, color = palette.textPrimary, modifier = Modifier.weight(1f))
                                        Text("${b.calls} calls · ${formatTokensCompact(b.totalTokens)}", fontSize = 11.5.sp, style = tnum, color = palette.textMuted, modifier = Modifier.padding(end = 10.dp))
                                        Text(
                                            text = "$${formatDecimal(b.totalCost, 3)}" + if (b.monitorCost > 0.0) " (+$${formatDecimal(b.monitorCost, 3)} mon)" else "",
                                            fontSize = 12.sp,
                                            style = tnum,
                                            fontWeight = FontWeight.Medium,
                                            color = palette.textPrimary,
                                        )
                                    }
                                    HorizontalDivider(color = palette.borderSubtle)
                                }
                            }
                        }
                    } else {
                        Canvas(
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(124.dp)
                                .pointerInput(buckets) {
                                    detectTapGestures { offset ->
                                        if (buckets.isNotEmpty() && size.width > 0) {
                                            val idx = ((offset.x / size.width) * buckets.size).toInt().coerceIn(0, buckets.lastIndex)
                                            selectedIdx = idx
                                        }
                                    }
                                },
                        ) {
                            val n = buckets.size
                            if (n == 0) return@Canvas
                            val slotW = size.width / n
                            val barW = (slotW * 0.72f).coerceAtLeast(3f)
                            val gap = (slotW - barW) / 2f

                            buckets.forEachIndexed { idx, b ->
                                val x = idx * slotW + gap
                                val gemH = ((b.geminiCost / maxCost) * (size.height - 8f)).toFloat()
                                val claudeH = ((b.claudeCost / maxCost) * (size.height - 8f)).toFloat()
                                val monH = ((b.monitorCost / maxCost) * (size.height - 8f)).toFloat()
                                if (idx == selectedIdx) {
                                    drawRoundRect(
                                        color = palette.bgSurfaceHover,
                                        topLeft = Offset(idx * slotW, 0f),
                                        size = Size(slotW, size.height),
                                        cornerRadius = CornerRadius(4f, 4f),
                                    )
                                }
                                if (gemH > 0.5f) {
                                    drawRoundRect(
                                        color = palette.blue,
                                        topLeft = Offset(x, size.height - gemH),
                                        size = Size(barW, gemH),
                                        cornerRadius = CornerRadius(3f, 3f),
                                    )
                                }
                                if (claudeH > 0.5f) {
                                    drawRoundRect(
                                        color = palette.purple,
                                        topLeft = Offset(x, size.height - gemH - claudeH),
                                        size = Size(barW, claudeH),
                                        cornerRadius = CornerRadius(3f, 3f),
                                    )
                                }
                                if (monH > 0.5f) {
                                    drawRoundRect(
                                        color = palette.amber,
                                        topLeft = Offset(x, size.height - gemH - claudeH - monH),
                                        size = Size(barW, monH),
                                        cornerRadius = CornerRadius(2f, 2f),
                                    )
                                }
                            }
                        }

                        // Non-overlapping X-axis ticks (max 5 evenly distributed ticks)
                        val step = (buckets.size / 5).coerceAtLeast(1)
                        val ticks = remember(buckets, step) {
                            buckets.indices.filter { idx -> idx % step == 0 || idx == buckets.lastIndex }
                        }
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            ticks.take(6).forEach { idx ->
                                Text(buckets[idx].label, fontSize = 10.5.sp, style = tnum, color = palette.textMuted, maxLines = 1)
                            }
                        }
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun UsageChatRowView(
    row: UsageChatRow,
    showNodeBadge: Boolean,
    expanded: Boolean,
    onToggleExpand: () -> Unit,
    onOpenDetail: () -> Unit,
    onJumpToChat: () -> Unit,
) {
    val palette = LocalAgyPalette.current
    val tnum = remember { TextStyle(fontFeatureSettings = "tnum") }
    val safeTitle = row.title.ifBlank { row.projectName.ifBlank { "Untitled chat" } }
    val splitTotal = (row.geminiCost + row.claudeCost).coerceAtLeast(0.0)
    val canJump = !row.deletedOnDisk && !row.isCollapsedProject && !row.isMonitorBucket

    Column(modifier = Modifier.fillMaxWidth()) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clickable(onClick = onOpenDetail)
                .padding(vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            if (row.subagents.isNotEmpty()) {
                AgyIconButton(
                    icon = if (expanded) AgyIcons.ChevronDown else AgyIcons.ChevronRight,
                    contentDescription = "Expand subagents",
                    size = 24.dp,
                    iconSize = 13.dp,
                    onClick = onToggleExpand,
                )
            } else {
                Spacer(Modifier.width(24.dp))
            }

            if (row.isMonitorBucket) {
                Icon(AgyIcons.Shield, null, tint = palette.amber, modifier = Modifier.size(14.dp))
            } else {
                ModelBrandIcon(brand = inferUsageBrand(row.models.firstOrNull()), modifier = Modifier.size(13.dp))
            }

            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(
                    text = safeTitle,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Medium,
                    color = palette.textPrimary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )

                FlowRow(horizontalArrangement = Arrangement.spacedBy(5.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    if (row.status == "PARTIAL") UsageTagPill("Partial", palette.usageTintAmber, palette.amber)
                    if (row.isCollapsedProject) UsageTagPill("Collapsed", palette.bgSidebar, palette.textSecondary)
                    if (row.projectName.isNotBlank() && !row.isCollapsedProject) UsageTagPill(row.projectName, palette.bgSidebar, palette.textSecondary)
                    if (row.switchCount > 0) UsageTagPill("Switch ${row.switchCount}", palette.usageTintPurple, palette.purple)
                    if (row.autoSwitchCount > 0) UsageTagPill("Auto ${row.autoSwitchCount}", palette.usageTintBlue, palette.blue)
                    if (row.rewindCount > 0) UsageTagPill("Rewind ${row.rewindCount}", palette.usageTintRed, palette.red)
                    if (row.monitorCalls > 0) UsageTagPill("Mon ${row.monitorCalls}", palette.usageTintAmber, palette.amber)
                    if (row.deletedOnDisk) UsageTagPill("Deleted", palette.bgSidebar, palette.textMuted)
                    if (showNodeBadge && !row.nodeLabel.isNullOrBlank() && row.nodeId != "local" && row.nodeId != "mixed") {
                        UsageTagPill(row.nodeLabel, palette.bgSidebar, palette.textSecondary)
                    }
                }

                val meta = buildList {
                    add("${row.callsInWindow} calls")
                    add("${formatTokensCompact(row.totalTokens)} tok")
                    if (row.subagentCount > 0) add("${row.subagentCount} subagents")
                }.joinToString(" · ")
                Text(meta, fontSize = 11.sp, style = tnum, color = palette.textMuted, maxLines = 1)

                if (splitTotal > 0.0) {
                    val gW = (row.geminiCost / splitTotal).toFloat().coerceIn(0f, 1f)
                    val cW = (row.claudeCost / splitTotal).toFloat().coerceIn(0f, 1f)
                    Row(modifier = Modifier.fillMaxWidth().height(3.dp).clip(RoundedCornerShape(2.dp)).background(palette.bgCode)) {
                        if (gW > 0f) Box(Modifier.weight(gW).fillMaxHeight().background(palette.blue))
                        if (cW > 0f) Box(Modifier.weight(cW).fillMaxHeight().background(palette.purple))
                    }
                }
            }

            Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text("$${formatDecimal(row.totalCost, 3)}", fontSize = 13.sp, style = tnum, fontWeight = FontWeight.Medium, color = palette.textPrimary)
                if (canJump) {
                    AgyIconButton(
                        icon = AgyIcons.ExternalLink,
                        contentDescription = "Open chat",
                        size = 24.dp,
                        iconSize = 13.dp,
                        onClick = onJumpToChat,
                    )
                }
            }
        }

        AgyAnimatedDisclosure(expanded = expanded && row.subagents.isNotEmpty()) {
            Column(
                modifier = Modifier.fillMaxWidth().padding(start = 42.dp, bottom = 6.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                row.subagents.forEach { sub ->
                    Row(
                        modifier = Modifier.fillMaxWidth().padding(vertical = 2.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = sub.agentName.ifBlank { sub.title.ifBlank { "Subagent" } },
                                fontSize = 12.sp,
                                fontWeight = FontWeight.Medium,
                                color = palette.textSecondary,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                            Text(
                                text = "${sub.callsInWindow} calls · ${formatTokensCompact(sub.totalTokens)} tok" +
                                    if (sub.monitorCalls > 0) " · Mon ${sub.monitorCalls}" else "",
                                fontSize = 11.sp,
                                style = tnum,
                                color = palette.textMuted,
                            )
                        }
                        Text("$${formatDecimal(sub.totalCost, 3)}", fontSize = 12.sp, style = tnum, color = palette.textSecondary)
                    }
                }
            }
        }
    }
}

@Composable
private fun UsageChatDetailDialog(
    detail: UsageChatDetailResponse,
    onJumpToChat: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    val palette = LocalAgyPalette.current
    val tnum = remember { TextStyle(fontFeatureSettings = "tnum") }
    val canJump = !detail.deletedOnDisk && !detail.isMonitorBucket && detail.cid.isNotBlank()

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = palette.bgPopover,
        title = {
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(detail.title.ifBlank { "Step timeline" }, fontSize = 15.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary, maxLines = 2)
                Text(
                    text = "Window: $${formatDecimal(detail.inWindow.totalCostUsd, 3)} (${detail.inWindow.calls} calls) · All-time: $${formatDecimal(detail.allTime.totalCostUsd, 3)}",
                    fontSize = 11.5.sp,
                    style = tnum,
                    color = palette.textMuted,
                )
            }
        },
        text = {
            LazyColumn(
                modifier = Modifier.fillMaxWidth().heightIn(max = 400.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                items(detail.steps) { st ->
                    val stripeColor = when {
                        st.isMonitor -> palette.amber
                        !st.switchedFrom.isNullOrBlank() || st.switchPenaltyUsd > 0.0 -> palette.purple
                        st.rewindPenaltyUsd > 0.0 -> palette.red
                        else -> palette.borderSubtle
                    }
                    Surface(
                        color = palette.bgSurface,
                        shape = RoundedCornerShape(8.dp),
                        border = BorderStroke(1.dp, palette.borderSubtle),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Row(modifier = Modifier.fillMaxWidth().height(IntrinsicSize.Min)) {
                            Box(Modifier.width(3.dp).fillMaxHeight().background(stripeColor))
                            Column(modifier = Modifier.weight(1f).padding(8.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                                    val prefix = if (st.isSubagent && st.agentName.isNotBlank()) "[${st.agentName}] " else ""
                                    Text(
                                        text = "$prefix#${st.stepIndex} · ${st.model.ifBlank { st.type }}",
                                        fontSize = 12.sp,
                                        style = tnum,
                                        fontWeight = FontWeight.Medium,
                                        color = palette.textPrimary,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                        modifier = Modifier.weight(1f),
                                    )
                                    Text("$${formatDecimal(st.costUsd, 4)}", fontSize = 11.5.sp, style = tnum, color = palette.accent)
                                }
                                if (st.isMonitor) {
                                    val stageLabel = when (st.monitorStage) {
                                        "s3", "3", "stage3" -> "Stage 3 · Full review"
                                        else -> "Stage 2 · Pre-check"
                                    }
                                    Text(stageLabel, fontSize = 11.sp, color = palette.amber)
                                }
                                Text(
                                    text = "in ${formatTokensCompact(st.inputTokens)} · cache ${formatTokensCompact(st.cacheReadTokens)} · out ${formatTokensCompact(st.outputTokens)}",
                                    fontSize = 11.sp,
                                    style = tnum,
                                    color = palette.textMuted,
                                )
                                if (!st.switchedFrom.isNullOrBlank() || st.switchPenaltyUsd > 0.0 || st.rewindPenaltyUsd > 0.0) {
                                    Text(
                                        text = buildString {
                                            if (!st.switchedFrom.isNullOrBlank()) append("switched from ${st.switchedFrom} ")
                                            if (st.switchPenaltyUsd > 0.0) append("+$${formatDecimal(st.switchPenaltyUsd, 4)} ")
                                            if (st.rewindPenaltyUsd > 0.0) append("rewind +$${formatDecimal(st.rewindPenaltyUsd, 4)}")
                                        }.trim(),
                                        fontSize = 10.5.sp,
                                        style = tnum,
                                        color = if (st.rewindPenaltyUsd > 0.0) palette.red else palette.purple,
                                    )
                                }
                            }
                        }
                    }
                }
            }
        },
        confirmButton = {
            if (canJump) {
                TextButton(onClick = {
                    onDismiss()
                    onJumpToChat(detail.cid)
                }) { Text("Open chat", color = palette.accent) }
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Close", color = palette.textPrimary) }
        },
    )
}

@Composable
private fun UsageCalibrationDialog(
    initial: UsageQuotaConfig,
    activeProjects: List<ProjectInfo>,
    retiredProjects: List<ProjectInfo>,
    onRefreshRetiredProjects: () -> Unit,
    onMergeRetiredProject: (String, String) -> Unit,
    onPurgeDeletedProject: (String) -> Unit,
    onSave: (UsageQuotaConfig) -> Unit,
    onDismiss: () -> Unit,
) {
    val palette = LocalAgyPalette.current
    var gem5h by remember(initial) { mutableStateOf(initial.gemini5hCapUsd.toString()) }
    var gemWk by remember(initial) { mutableStateOf(initial.geminiWeeklyCapUsd.toString()) }
    var claudeWk by remember(initial) { mutableStateOf(initial.claudeWeeklyCapUsd?.toString().orEmpty()) }
    var pricingMode by remember(initial) { mutableStateOf(initial.pricingMode) }
    var collapsedText by remember(initial) { mutableStateOf(initial.collapsedProjects.joinToString(", ")) }
    var armedPurgeId by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(Unit) {
        onRefreshRetiredProjects()
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = palette.bgPopover,
        title = { Text("Quota Calibration & Ledger", fontSize = 15.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary) },
        text = {
            Column(
                modifier = Modifier.fillMaxWidth().heightIn(max = 460.dp).verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text("Pricing schedule", fontSize = 12.sp, color = palette.textSecondary)
                AgySegmentedControl(
                    options = listOf("auto" to "Auto", "intro" to "Intro", "standard" to "Standard"),
                    selected = pricingMode,
                    onSelect = { pricingMode = it },
                )
                Text("Gemini 5h Cap (USD)", fontSize = 12.sp, color = palette.textSecondary)
                AgyFlatInput(value = gem5h, onValueChange = { gem5h = it }, placeholder = "10.0", mono = true)
                Text("Gemini Weekly Cap (USD)", fontSize = 12.sp, color = palette.textSecondary)
                AgyFlatInput(value = gemWk, onValueChange = { gemWk = it }, placeholder = "50.0", mono = true)
                Text("Claude Weekly Cap (USD, blank = none)", fontSize = 12.sp, color = palette.textSecondary)
                AgyFlatInput(value = claudeWk, onValueChange = { claudeWk = it }, placeholder = "Optional", mono = true)
                Text("Collapsed projects (comma-separated)", fontSize = 12.sp, color = palette.textSecondary)
                AgyFlatInput(value = collapsedText, onValueChange = { collapsedText = it }, placeholder = "e.g. sandbox, temp-proj")

                if (retiredProjects.isNotEmpty()) {
                    HorizontalDivider(color = palette.borderSubtle, modifier = Modifier.padding(top = 4.dp))
                    Text("Retired History Merge & Purge", fontSize = 12.5.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
                    retiredProjects.forEach { retired ->
                        var targetMenuOpen by remember(retired.id) { mutableStateOf(false) }
                        var selectedTargetId by remember(retired.id, activeProjects) {
                            mutableStateOf(activeProjects.firstOrNull { it.id != retired.id }?.id.orEmpty())
                        }
                        val targetProj = activeProjects.firstOrNull { it.id == selectedTargetId }
                        Surface(
                            color = palette.bgSurface,
                            shape = RoundedCornerShape(8.dp),
                            border = BorderStroke(1.dp, palette.borderSubtle),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Column(modifier = Modifier.padding(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                Text(
                                    text = retired.name.ifBlank { retired.id },
                                    fontSize = 12.5.sp,
                                    fontWeight = FontWeight.Medium,
                                    color = palette.textPrimary,
                                )
                                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                                    if (activeProjects.isNotEmpty()) {
                                        Box(modifier = Modifier.weight(1f)) {
                                            AgySurfaceButton(
                                                text = targetProj?.name?.ifBlank { targetProj.id } ?: "Target project",
                                                onClick = { targetMenuOpen = true },
                                            )
                                            DropdownMenu(
                                                expanded = targetMenuOpen,
                                                onDismissRequest = { targetMenuOpen = false },
                                            ) {
                                                activeProjects.filter { it.id != retired.id }.forEach { tgt ->
                                                    DropdownMenuItem(
                                                        text = { Text(tgt.name.ifBlank { tgt.id }, fontSize = 12.5.sp) },
                                                        onClick = {
                                                            selectedTargetId = tgt.id
                                                            targetMenuOpen = false
                                                        },
                                                    )
                                                }
                                            }
                                        }
                                        AgySurfaceButton(
                                            text = "Merge",
                                            enabled = selectedTargetId.isNotBlank(),
                                            onClick = { onMergeRetiredProject(retired.id, selectedTargetId) },
                                        )
                                    }
                                    val purgeArmed = armedPurgeId == retired.id
                                    AgySurfaceButton(
                                        text = if (purgeArmed) "Confirm Purge" else "Purge",
                                        dangerOutline = purgeArmed,
                                        onClick = {
                                            if (purgeArmed) {
                                                armedPurgeId = null
                                                onPurgeDeletedProject(retired.id)
                                            } else {
                                                armedPurgeId = retired.id
                                            }
                                        },
                                    )
                                }
                            }
                        }
                    }
                }
            }
        },
        confirmButton = {
            AgySurfaceButton(
                text = "Save",
                accentFill = true,
                onClick = {
                    val collapsedList = collapsedText.split(',').map { it.trim() }.filter { it.isNotEmpty() }
                    onSave(
                        UsageQuotaConfig(
                            gemini5hCapUsd = gem5h.toDoubleOrNull()?.takeIf { it > 0 } ?: initial.gemini5hCapUsd,
                            geminiWeeklyCapUsd = gemWk.toDoubleOrNull()?.takeIf { it > 0 } ?: initial.geminiWeeklyCapUsd,
                            claudeWeeklyCapUsd = claudeWk.trim().toDoubleOrNull()?.takeIf { it > 0 },
                            pricingMode = pricingMode,
                            collapsedProjects = collapsedList,
                        ),
                    )
                },
            )
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Cancel", color = palette.textSecondary) }
        },
    )
}
