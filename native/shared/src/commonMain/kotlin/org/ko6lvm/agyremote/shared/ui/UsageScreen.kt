package org.ko6lvm.agyremote.shared.ui

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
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
import androidx.compose.foundation.layout.offset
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
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import kotlinx.coroutines.delay
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import org.ko6lvm.agyremote.shared.copyToClipboard
import org.ko6lvm.agyremote.shared.model.ProjectInfo
import org.ko6lvm.agyremote.shared.model.QuotaBucket
import org.ko6lvm.agyremote.shared.model.UsageBucket
import org.ko6lvm.agyremote.shared.model.UsageChatDetailResponse
import org.ko6lvm.agyremote.shared.model.UsageChatRow
import org.ko6lvm.agyremote.shared.model.UsageNodeSummary
import org.ko6lvm.agyremote.shared.model.UsageQuotaConfig
import org.ko6lvm.agyremote.shared.state.AgyAppState
import org.ko6lvm.agyremote.shared.ui.components.AgyAnimatedDisclosure
import org.ko6lvm.agyremote.shared.ui.components.AgyFlatInput
import org.ko6lvm.agyremote.shared.ui.components.AgyIconButton
import org.ko6lvm.agyremote.shared.ui.components.AgyIcons
import org.ko6lvm.agyremote.shared.ui.components.AgyPillTrigger
import org.ko6lvm.agyremote.shared.ui.components.AgyRotatingChevron
import org.ko6lvm.agyremote.shared.ui.components.AgySearchInput
import org.ko6lvm.agyremote.shared.ui.components.AgySegmentedControl
import org.ko6lvm.agyremote.shared.ui.components.AgySurfaceButton
import org.ko6lvm.agyremote.shared.ui.components.AnimatedDialogContent
import org.ko6lvm.agyremote.shared.ui.components.agyViewTransitionSpec
import org.ko6lvm.agyremote.shared.ui.components.pressSqueeze
import org.ko6lvm.agyremote.shared.ui.theme.LocalAgyFonts
import org.ko6lvm.agyremote.shared.ui.theme.LocalAgyPalette

internal val USAGE_PRESET_WINDOWS = listOf("30m", "1h", "5h", "24h", "7d")

internal val USAGE_POOL_OPTIONS: List<Pair<String, String>> = listOf(
    "all" to "All",
    "gemini" to "Gemini",
    "claude" to "Claude",
    "monitors" to "Safety Monitors",
    "untagged" to "Untagged",
)

internal fun formatPoolFilterLabel(pool: String): String {
    val label = USAGE_POOL_OPTIONS.firstOrNull { it.first == pool }?.second ?: pool.ifBlank { "All" }
    return "Pool: $label"
}

internal fun buildProjectFilterOptions(
    projects: List<ProjectInfo>,
    chats: List<UsageChatRow>,
    selectedProject: String,
): List<Pair<String, String>> {
    val names = (
        projects.filter { !it.hidden && it.mergedIntoId.isNullOrBlank() }.map { it.name } +
            chats.map { it.projectName }
        )
        .map { it.trim() }
        .filter { it.isNotEmpty() }
        .distinct()
    val out = mutableListOf<Pair<String, String>>("all" to "All")
    names.forEach { out.add(it to it) }
    out.add("__none__" to "Unassigned / none")
    val trimmedSel = selectedProject.trim()
    if (trimmedSel.isNotEmpty() && out.none { it.first == trimmedSel }) {
        out.add(trimmedSel to trimmedSel)
    }
    return out
}

internal fun formatProjectFilterLabel(project: String): String = when (project) {
    "", "all" -> "Project: All"
    "__none__" -> "Project: Unassigned"
    else -> "Project: $project"
}

internal fun formatQuotaRefreshText(
    windowExpired: Boolean,
    windowActive: Boolean,
    monitorCalls: Int,
    burnLabel: String,
): String = when {
    windowExpired -> "Sync quota to refresh"
    !windowActive -> "Idle"
    monitorCalls > 0 -> "$burnLabel · Mon $monitorCalls"
    else -> burnLabel
}

internal fun buildUsageApiPath(
    window: String,
    until: String?,
    group: String,
    pool: String,
    project: String,
    device: String,
    searchQuery: String,
    sortBy: String,
    sortDir: String,
): String {
    val params = buildList {
        add("since=${window.ifBlank { "24h" }}")
        if (!until.isNullOrBlank()) add("until=$until")
        add("group=${group.ifBlank { "grouped" }}")
        add("pool=${pool.ifBlank { "all" }}")
        if (project.isNotBlank() && project != "all") add("project=$project")
        if (device.isNotBlank() && device != "all") add("device=$device")
        if (searchQuery.isNotBlank()) add("q=${searchQuery.trim()}")
        add("sort=${sortBy.ifBlank { "cost" }}")
        add("dir=${sortDir.ifBlank { "desc" }}")
    }
    return "/api/usage?${params.joinToString("&")}"
}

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
    val density = LocalDensity.current
    val ui = state.usageUi
    val usage = ui.usage
    val tnum = remember { TextStyle(fontFeatureSettings = "tnum") }

    var showCalibration by remember { mutableStateOf(false) }
    var showCustomRange by remember { mutableStateOf(false) }
    var projectMenuOpen by remember { mutableStateOf(false) }
    var poolMenuOpen by remember { mutableStateOf(false) }
    var activeTab by remember { mutableStateOf("overview") } // "overview" | "models" | "export"
    var chartMode by remember { mutableStateOf("chart") } // "chart" | "table"
    var customSince by remember(ui.window) { mutableStateOf(if (ui.window in USAGE_PRESET_WINDOWS) "" else ui.window) }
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
        // Responsive Wrapping Header matching .usage-header
        FlowRow(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 14.dp, vertical = 10.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Row(
                modifier = Modifier
                    .weight(1f, fill = true)
                    .widthIn(min = 210.dp)
                    .align(Alignment.CenterVertically),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                if (showMenuButton) {
                    AgyIconButton(icon = AgyIcons.SidebarPanel, contentDescription = "Sidebar", onClick = onOpenMenu)
                }
                AgyIconButton(icon = AgyIcons.ChevronLeft, contentDescription = "Back to chat", onClick = onBackToChat)
                Column(modifier = Modifier.weight(1f)) {
                    Text("Usage & Quota", fontSize = 16.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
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
            }
            FlowRow(
                modifier = Modifier.align(Alignment.CenterVertically),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                UsageActionPill(
                    text = if (ui.syncingQuota) "Syncing..." else "Sync quota",
                    icon = AgyIcons.Refresh,
                    enabled = !ui.syncingQuota,
                    onClick = { onRefresh(true) },
                )
                UsageActionPill(
                    text = "Configure",
                    icon = AgyIcons.Tune,
                    onClick = { showCalibration = true },
                )
                UsageActionPill(
                    text = "Refresh",
                    icon = AgyIcons.Refresh,
                    enabled = !ui.loading,
                    onClick = { onRefresh(false) },
                )
                UsageCompactSwitchPill(
                    label = "Auto 30s",
                    checked = ui.autoRefreshEnabled,
                    onToggle = { onToggleAutoRefresh(!ui.autoRefreshEnabled) },
                )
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
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    val hasCustomWindow = ui.window !in USAGE_PRESET_WINDOWS || !ui.until.isNullOrBlank()

                    // Row 1: Compact Tabs + Rolling Window Presets + Custom… + Active Window Chip
                    FlowRow(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        AgySegmentedControl(
                            options = listOf("overview" to "Overview", "models" to "Models & Rates", "export" to "API & Export"),
                            selected = activeTab,
                            onSelect = { activeTab = it },
                            fillWidth = false,
                            modifier = Modifier.align(Alignment.CenterVertically),
                        )

                        FlowRow(
                            modifier = Modifier.align(Alignment.CenterVertically),
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            if (hasCustomWindow) {
                                Surface(
                                    color = palette.bgSurface,
                                    shape = RoundedCornerShape(999.dp),
                                    border = BorderStroke(1.dp, palette.accent),
                                    modifier = Modifier.align(Alignment.CenterVertically),
                                ) {
                                    Row(
                                        modifier = Modifier.padding(start = 10.dp, end = 6.dp, top = 5.dp, bottom = 5.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    ) {
                                        val label = buildString {
                                            append(ui.window)
                                            if (!ui.until.isNullOrBlank()) append(" -> ${ui.until}")
                                        }
                                        Text(
                                            text = label,
                                            fontSize = 12.sp,
                                            fontWeight = FontWeight.Medium,
                                            style = tnum,
                                            color = palette.textPrimary,
                                        )
                                        Box(
                                            modifier = Modifier
                                                .size(18.dp)
                                                .clip(CircleShape)
                                                .clickable { onSelectWindow("24h", null) },
                                            contentAlignment = Alignment.Center,
                                        ) {
                                            Icon(
                                                imageVector = AgyIcons.Close,
                                                contentDescription = "Reset window to 24h",
                                                tint = palette.textMuted,
                                                modifier = Modifier.size(12.dp),
                                            )
                                        }
                                    }
                                }
                            }

                            AgySegmentedControl(
                                options = USAGE_PRESET_WINDOWS.map { it to it },
                                selected = if (!hasCustomWindow) ui.window else "",
                                onSelect = { w ->
                                    if (w.isNotBlank()) {
                                        showCustomRange = false
                                        onSelectWindow(w, null)
                                    }
                                },
                                fillWidth = false,
                                modifier = Modifier.align(Alignment.CenterVertically),
                            )

                            UsageActionPill(
                                text = "Custom…",
                                active = showCustomRange || hasCustomWindow,
                                onClick = { showCustomRange = !showCustomRange },
                                modifier = Modifier.align(Alignment.CenterVertically),
                            )
                        }
                    }

                    // Inline custom range disclosure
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

                    // Row 2: Search + Project Dropdown + Pool Dropdown + Device Strip + Grouped|Flat (hidden on API & Export)
                    AgyAnimatedDisclosure(expanded = activeTab != "export") {
                        val projectOptions = remember(state.projects, usage?.chats, ui.project) {
                            buildProjectFilterOptions(state.projects, usage?.chats.orEmpty(), ui.project)
                        }
                        val deviceRows = remember(usage?.nodes, state.nodes, state.localNodeLabel) {
                            val fromUsage = usage?.nodes.orEmpty()
                            if (fromUsage.isNotEmpty()) {
                                fromUsage
                            } else if (state.nodes.isNotEmpty()) {
                                listOf(UsageNodeSummary("local", state.localNodeLabel, online = true)) +
                                    state.nodes.map { UsageNodeSummary(it.id, it.label.ifBlank { it.id }, online = it.online) }
                            } else {
                                emptyList()
                            }
                        }
                        val showDevices = state.nodes.isNotEmpty() || deviceRows.size > 1

                        FlowRow(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            if (activeTab == "overview") {
                                AgySearchInput(
                                    value = ui.searchQuery,
                                    onValueChange = onSearchChange,
                                    placeholder = "Filter chats...",
                                    modifier = Modifier
                                        .widthIn(min = 170.dp, max = 260.dp)
                                        .align(Alignment.CenterVertically),
                                )
                            }

                            Box(modifier = Modifier.align(Alignment.CenterVertically)) {
                                AgyPillTrigger(
                                    label = formatProjectFilterLabel(ui.project),
                                    active = ui.project != "all",
                                    height = 32.dp,
                                    onClick = { projectMenuOpen = true },
                                )
                                DropdownMenu(
                                    expanded = projectMenuOpen,
                                    onDismissRequest = { projectMenuOpen = false },
                                    containerColor = palette.bgPopover,
                                ) {
                                    projectOptions.forEach { (projVal, projLabel) ->
                                        val isSelected = ui.project == projVal
                                        DropdownMenuItem(
                                            text = {
                                                Text(
                                                    text = projLabel,
                                                    fontSize = 12.5.sp,
                                                    fontWeight = if (isSelected) FontWeight.Medium else FontWeight.Normal,
                                                    color = if (isSelected) palette.accent else palette.textPrimary,
                                                )
                                            },
                                            trailingIcon = if (isSelected) {
                                                {
                                                    Icon(
                                                        imageVector = AgyIcons.Check,
                                                        contentDescription = null,
                                                        tint = palette.accent,
                                                        modifier = Modifier.size(14.dp),
                                                    )
                                                }
                                            } else {
                                                null
                                            },
                                            onClick = {
                                                projectMenuOpen = false
                                                onSelectProject(projVal)
                                            },
                                        )
                                    }
                                }
                            }

                            Box(modifier = Modifier.align(Alignment.CenterVertically)) {
                                AgyPillTrigger(
                                    label = formatPoolFilterLabel(ui.pool),
                                    active = ui.pool != "all",
                                    height = 32.dp,
                                    onClick = { poolMenuOpen = true },
                                )
                                DropdownMenu(
                                    expanded = poolMenuOpen,
                                    onDismissRequest = { poolMenuOpen = false },
                                    containerColor = palette.bgPopover,
                                ) {
                                    USAGE_POOL_OPTIONS.forEach { (poolId, poolLabel) ->
                                        val isSelected = ui.pool == poolId
                                        DropdownMenuItem(
                                            text = {
                                                Text(
                                                    text = poolLabel,
                                                    fontSize = 12.5.sp,
                                                    fontWeight = if (isSelected) FontWeight.Medium else FontWeight.Normal,
                                                    color = if (isSelected) palette.accent else palette.textPrimary,
                                                )
                                            },
                                            trailingIcon = if (isSelected) {
                                                {
                                                    Icon(
                                                        imageVector = AgyIcons.Check,
                                                        contentDescription = null,
                                                        tint = palette.accent,
                                                        modifier = Modifier.size(14.dp),
                                                    )
                                                }
                                            } else {
                                                null
                                            },
                                            onClick = {
                                                poolMenuOpen = false
                                                onSelectPool(poolId)
                                            },
                                        )
                                    }
                                }
                            }

                            if (showDevices) {
                                Row(
                                    modifier = Modifier
                                        .align(Alignment.CenterVertically)
                                        .horizontalScroll(rememberScrollState())
                                        .clip(RoundedCornerShape(9.dp))
                                        .background(palette.bgInput)
                                        .border(1.dp, palette.borderSubtle, RoundedCornerShape(9.dp))
                                        .padding(2.dp),
                                    horizontalArrangement = Arrangement.spacedBy(2.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    UsageDeviceSegment(
                                        label = "All",
                                        costUsd = null,
                                        showDot = false,
                                        online = true,
                                        selected = ui.device == "all",
                                        onClick = { onSelectDevice("all") },
                                    )
                                    deviceRows.forEach { d ->
                                        UsageDeviceSegment(
                                            label = d.label.ifBlank { d.nodeId },
                                            costUsd = if (d.calls > 0 || d.costUsd > 0.0) d.costUsd else null,
                                            showDot = true,
                                            online = d.online,
                                            selected = ui.device == d.nodeId,
                                            onClick = { onSelectDevice(d.nodeId) },
                                        )
                                    }
                                }
                            }

                            if (activeTab != "models") {
                                AgySegmentedControl(
                                    options = listOf("grouped" to "Grouped", "flat" to "Flat"),
                                    selected = ui.group,
                                    onSelect = onSelectGroup,
                                    fillWidth = false,
                                    modifier = Modifier.align(Alignment.CenterVertically),
                                )
                            }
                        }
                    }

                    AnimatedContent(
                        targetState = activeTab,
                        transitionSpec = { agyViewTransitionSpec(density) },
                        label = "usageActiveTab",
                    ) { currentTab ->
                        Column(
                            modifier = Modifier.fillMaxWidth(),
                            verticalArrangement = Arrangement.spacedBy(14.dp),
                        ) {
                            when (currentTab) {
                                "export" -> {
                                    val apiPath = buildUsageApiPath(
                                        window = ui.window,
                                        until = ui.until,
                                        group = ui.group,
                                        pool = ui.pool,
                                        project = ui.project,
                                        device = ui.device,
                                        searchQuery = ui.searchQuery,
                                        sortBy = ui.sortBy,
                                        sortDir = ui.sortDir,
                                    )
                                    val baseOrigin = state.baseUrl.trimEnd('/').ifBlank { "http://127.0.0.1:5003" }
                                    val curlSnippet = "curl -s -H \"Authorization: Bearer <token>\" \"$baseOrigin$apiPath\""
                                    val cliSnippet = "agy usage --json"

                                    Surface(
                                        color = palette.bgSurface,
                                        shape = RoundedCornerShape(12.dp),
                                        border = BorderStroke(1.dp, palette.border),
                                        modifier = Modifier.fillMaxWidth(),
                                    ) {
                                        Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                                            Text("Retrieve Active Window via API or Export", fontSize = 15.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
                                            Text(
                                                text = "Active slice: window ${ui.window}" +
                                                    (ui.until?.let { " to $it" } ?: "") +
                                                    " · pool ${ui.pool} · device ${ui.device} · project ${ui.project} · ${ui.group}",
                                                fontSize = 12.5.sp,
                                                style = tnum,
                                                color = palette.textSecondary,
                                            )
                                            UsageCopySnippetBox(label = "Active Window JSON API:", code = curlSnippet, monoFont = fonts.mono)
                                            UsageCopySnippetBox(label = "Local CLI quota probe:", code = cliSnippet, monoFont = fonts.mono)
                                            FlowRow(
                                                horizontalArrangement = Arrangement.spacedBy(10.dp),
                                                verticalArrangement = Arrangement.spacedBy(10.dp),
                                            ) {
                                                AgySurfaceButton(
                                                    text = "Copy CSV (${usage?.chats?.size ?: 0} chats)",
                                                    icon = AgyIcons.Download,
                                                    accentFill = true,
                                                    onClick = { onExport("csv") },
                                                )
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
                                    Text("Models (${modelGroups.size})", fontSize = 14.sp, style = tnum, fontWeight = FontWeight.Medium, color = palette.textPrimary)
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
                                            QuotaHeroCard(
                                                title = "Gemini Quota",
                                                brand = "gemini",
                                                buckets = gemBuckets,
                                                includeCache = ui.includeCache,
                                                onToggleIncludeCache = onToggleIncludeCache,
                                                modifier = Modifier.weight(1f),
                                            )
                                            QuotaHeroCard(
                                                title = "Claude / 3P Quota",
                                                brand = "claude",
                                                buckets = claudeBuckets,
                                                includeCache = ui.includeCache,
                                                onToggleIncludeCache = onToggleIncludeCache,
                                                modifier = Modifier.weight(1f),
                                            )
                                        }
                                    } else {
                                        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                            if (gemBuckets.isNotEmpty()) {
                                                QuotaHeroCard(
                                                    title = "Gemini Quota",
                                                    brand = "gemini",
                                                    buckets = gemBuckets,
                                                    includeCache = ui.includeCache,
                                                    onToggleIncludeCache = onToggleIncludeCache,
                                                    modifier = Modifier.fillMaxWidth(),
                                                )
                                            }
                                            if (claudeBuckets.isNotEmpty()) {
                                                QuotaHeroCard(
                                                    title = "Claude / 3P Quota",
                                                    brand = "claude",
                                                    buckets = claudeBuckets,
                                                    includeCache = ui.includeCache,
                                                    onToggleIncludeCache = onToggleIncludeCache,
                                                    modifier = Modifier.fillMaxWidth(),
                                                )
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
                                val showFallbackCacheToggle = q == null || q.buckets.isEmpty()

                                BoxWithConstraints(modifier = Modifier.fillMaxWidth()) {
                                    val wideKpi = maxWidth >= 680.dp
                                    if (wideKpi) {
                                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                            SpendKpiCard(
                                                totalCost = totalCost,
                                                gemCost = gemCost,
                                                claudeCost = claudeCost,
                                                splitTotal = splitTotal,
                                                exclCacheCost = s.totalCostExclCacheUsd,
                                                windowLabel = ui.window,
                                                includeCache = ui.includeCache,
                                                showCacheToggle = showFallbackCacheToggle,
                                                onToggleIncludeCache = onToggleIncludeCache,
                                                modifier = Modifier.weight(1f),
                                            )
                                            TokensKpiCard(s, Modifier.weight(1f))
                                            ActivityKpiCard(s, Modifier.weight(1f))
                                        }
                                    } else {
                                        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                            SpendKpiCard(
                                                totalCost = totalCost,
                                                gemCost = gemCost,
                                                claudeCost = claudeCost,
                                                splitTotal = splitTotal,
                                                exclCacheCost = s.totalCostExclCacheUsd,
                                                windowLabel = ui.window,
                                                includeCache = ui.includeCache,
                                                showCacheToggle = showFallbackCacheToggle,
                                                onToggleIncludeCache = onToggleIncludeCache,
                                                modifier = Modifier.fillMaxWidth(),
                                            )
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
                                        Text("Per-Chat Breakdown (${usage?.chats?.size ?: 0})", fontSize = 14.sp, style = tnum, fontWeight = FontWeight.Medium, color = palette.textPrimary)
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
private fun UsageActionPill(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
    active: Boolean = false,
    enabled: Boolean = true,
) {
    val palette = LocalAgyPalette.current
    val interactionSource = remember { MutableInteractionSource() }
    Surface(
        color = if (active) palette.bgSurfaceHover else palette.bgSurface,
        shape = RoundedCornerShape(999.dp),
        border = BorderStroke(1.dp, if (active) palette.accent else palette.border),
        modifier = modifier
            .pressSqueeze(interactionSource = interactionSource, pressedScale = 0.97f, enabled = enabled)
            .clip(RoundedCornerShape(999.dp))
            .clickable(
                interactionSource = interactionSource,
                enabled = enabled,
                onClick = onClick,
            )
            .alpha(if (enabled) 1f else 0.48f),
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 11.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(5.dp),
        ) {
            if (icon != null) {
                Icon(
                    imageVector = icon,
                    contentDescription = null,
                    tint = if (active) palette.accent else palette.textSecondary,
                    modifier = Modifier.size(13.dp),
                )
            }
            Text(
                text = text,
                fontSize = 12.sp,
                fontWeight = FontWeight.Medium,
                color = if (active) palette.accent else palette.textPrimary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

@Composable
private fun UsageCompactSwitchTrack(
    checked: Boolean,
    modifier: Modifier = Modifier,
) {
    val palette = LocalAgyPalette.current
    val trackColor by animateColorAsState(
        targetValue = if (checked) palette.accent else palette.borderStrong,
        animationSpec = tween(durationMillis = 140),
        label = "usageSwitchTrack",
    )
    val thumbOffset by animateDpAsState(
        targetValue = if (checked) 15.dp else 2.dp,
        animationSpec = tween(durationMillis = 140),
        label = "usageSwitchThumb",
    )
    Box(
        modifier = modifier
            .width(30.dp)
            .height(17.dp)
            .clip(CircleShape)
            .background(trackColor),
        contentAlignment = Alignment.CenterStart,
    ) {
        Box(
            modifier = Modifier
                .offset(x = thumbOffset)
                .size(13.dp)
                .clip(CircleShape)
                .background(Color.White),
        )
    }
}

@Composable
private fun UsageCompactSwitchPill(
    label: String,
    checked: Boolean,
    onToggle: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val palette = LocalAgyPalette.current
    val interactionSource = remember { MutableInteractionSource() }
    Surface(
        color = palette.bgInput,
        shape = RoundedCornerShape(999.dp),
        border = BorderStroke(1.dp, palette.borderSubtle),
        modifier = modifier
            .pressSqueeze(interactionSource = interactionSource, pressedScale = 0.97f)
            .clip(RoundedCornerShape(999.dp))
            .clickable(interactionSource = interactionSource, indication = null, onClick = onToggle),
    ) {
        Row(
            modifier = Modifier.padding(start = 8.dp, end = 10.dp, top = 5.dp, bottom = 5.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(7.dp),
        ) {
            UsageCompactSwitchTrack(checked = checked)
            Text(
                text = label,
                fontSize = 12.sp,
                style = TextStyle(fontFeatureSettings = "tnum"),
                color = palette.textSecondary,
                maxLines = 1,
            )
        }
    }
}

@Composable
private fun UsageCompactSwitchInline(
    label: String,
    checked: Boolean,
    onToggle: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val palette = LocalAgyPalette.current
    Row(
        modifier = modifier
            .clip(RoundedCornerShape(999.dp))
            .clickable(onClick = onToggle)
            .padding(horizontal = 4.dp, vertical = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        UsageCompactSwitchTrack(checked = checked)
        Text(
            text = label,
            fontSize = 11.5.sp,
            color = if (checked) palette.textSecondary else palette.amber,
            maxLines = 1,
        )
    }
}

@Composable
private fun UsageDeviceSegment(
    label: String,
    costUsd: Double?,
    showDot: Boolean,
    online: Boolean,
    selected: Boolean,
    onClick: () -> Unit,
) {
    val palette = LocalAgyPalette.current
    val tnum = remember { TextStyle(fontFeatureSettings = "tnum") }
    Row(
        modifier = Modifier
            .clip(RoundedCornerShape(7.dp))
            .background(if (selected) palette.bgSurface else Color.Transparent)
            .then(if (selected) Modifier.border(1.dp, palette.border, RoundedCornerShape(7.dp)) else Modifier)
            .clickable(onClick = onClick)
            .padding(horizontal = 10.dp, vertical = 5.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        if (showDot) {
            Box(
                modifier = Modifier
                    .size(6.dp)
                    .clip(CircleShape)
                    .background(if (online) palette.green else palette.textMuted),
            )
        }
        Text(
            text = label,
            fontSize = 12.sp,
            fontWeight = FontWeight.Medium,
            color = if (selected) palette.textPrimary else palette.textSecondary,
            maxLines = 1,
        )
        if (costUsd != null) {
            Text(
                text = "$${formatDecimal(costUsd, 2)}",
                fontSize = 11.sp,
                style = tnum,
                color = palette.textMuted,
                maxLines = 1,
            )
        }
    }
}

@Composable
private fun UsageCopySnippetBox(
    label: String,
    code: String,
    monoFont: androidx.compose.ui.text.font.FontFamily,
) {
    val palette = LocalAgyPalette.current
    var copied by remember(code) { mutableStateOf(false) }
    LaunchedEffect(copied) {
        if (copied) {
            delay(1500L)
            copied = false
        }
    }
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(label, fontSize = 12.sp, color = palette.textSecondary)
        Surface(
            color = palette.bgCode,
            shape = RoundedCornerShape(9.dp),
            border = BorderStroke(1.dp, palette.borderSubtle),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(
                    text = code,
                    fontFamily = monoFont,
                    fontSize = 11.5.sp,
                    color = palette.textPrimary,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                UsageActionPill(
                    text = if (copied) "Copied" else "Copy",
                    icon = if (copied) AgyIcons.Check else AgyIcons.Copy,
                    onClick = {
                        copyToClipboard(code)
                        copied = true
                    },
                )
            }
        }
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
    includeCache: Boolean,
    onToggleIncludeCache: () -> Unit,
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
                    ModelBrandIcon(brand = brand, modifier = Modifier.size(15.dp))
                    Text(
                        text = title,
                        fontSize = 14.sp,
                        fontWeight = FontWeight.Medium,
                        color = palette.textPrimary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                UsageCompactSwitchInline(
                    label = "Include cache",
                    checked = includeCache,
                    onToggle = onToggleIncludeCache,
                )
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
                val targetFraction = (usedPct / 100f).coerceIn(0f, 1f)
                val animatedFraction by animateFloatAsState(
                    targetValue = targetFraction,
                    animationSpec = tween(durationMillis = 280, easing = FastOutSlowInEasing),
                    label = "quotaBarFill-${b.id}",
                )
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
                                .fillMaxWidth(animatedFraction)
                                .fillMaxHeight()
                                .background(barColor),
                        )
                    }
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        val burnSub = formatQuotaRefreshText(
                            windowExpired = b.windowExpired,
                            windowActive = b.windowActive,
                            monitorCalls = b.monitorCalls,
                            burnLabel = b.burnLabel,
                        )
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
    includeCache: Boolean,
    showCacheToggle: Boolean,
    onToggleIncludeCache: () -> Unit,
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
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text("Total Spend ($windowLabel)", fontSize = 12.sp, style = tnum, color = palette.textSecondary)
                if (showCacheToggle) {
                    UsageCompactSwitchInline(
                        label = "Include cache",
                        checked = includeCache,
                        onToggle = onToggleIncludeCache,
                    )
                }
            }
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
    val density = LocalDensity.current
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
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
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
                    fillWidth = false,
                    modifier = Modifier.width(148.dp),
                )
            }

            AnimatedContent(
                targetState = mode,
                transitionSpec = { agyViewTransitionSpec(density) },
                label = "burnTimelineMode",
            ) { curMode ->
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
                Box(
                    modifier = Modifier
                        .size(24.dp)
                        .clip(RoundedCornerShape(6.dp))
                        .clickable(onClick = onToggleExpand),
                    contentAlignment = Alignment.Center,
                ) {
                    AgyRotatingChevron(expanded = expanded, size = 13.dp)
                }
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

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        AnimatedDialogContent {
            Surface(
                color = palette.bgPopover,
                shape = RoundedCornerShape(16.dp),
                border = BorderStroke(1.dp, palette.border),
                modifier = Modifier
                    .padding(horizontal = 16.dp, vertical = 24.dp)
                    .widthIn(max = 520.dp)
                    .fillMaxWidth()
                    .shadow(10.dp, RoundedCornerShape(16.dp)),
            ) {
                Column(
                    modifier = Modifier.fillMaxWidth().padding(18.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(
                            text = detail.title.ifBlank { "Step timeline" },
                            fontSize = 15.sp,
                            fontWeight = FontWeight.Medium,
                            color = palette.textPrimary,
                            maxLines = 2,
                        )
                        Text(
                            text = "Window: $${formatDecimal(detail.inWindow.totalCostUsd, 3)} (${detail.inWindow.calls} calls) · All-time: $${formatDecimal(detail.allTime.totalCostUsd, 3)}",
                            fontSize = 11.5.sp,
                            style = tnum,
                            color = palette.textMuted,
                        )
                    }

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

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.End,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        TextButton(onClick = onDismiss) { Text("Close", color = palette.textPrimary) }
                        if (canJump) {
                            Spacer(Modifier.width(6.dp))
                            AgySurfaceButton(
                                text = "Open chat",
                                accentFill = true,
                                onClick = {
                                    onDismiss()
                                    onJumpToChat(detail.cid)
                                },
                            )
                        }
                    }
                }
            }
        }
    }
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

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        AnimatedDialogContent {
            Surface(
                color = palette.bgPopover,
                shape = RoundedCornerShape(16.dp),
                border = BorderStroke(1.dp, palette.border),
                modifier = Modifier
                    .padding(horizontal = 16.dp, vertical = 24.dp)
                    .widthIn(max = 480.dp)
                    .fillMaxWidth()
                    .shadow(10.dp, RoundedCornerShape(16.dp)),
            ) {
                Column(
                    modifier = Modifier.fillMaxWidth().padding(18.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Text(
                        text = "Quota Calibration & Ledger",
                        fontSize = 15.sp,
                        fontWeight = FontWeight.Medium,
                        color = palette.textPrimary,
                    )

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
                                                        containerColor = palette.bgPopover,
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

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.End,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        TextButton(onClick = onDismiss) { Text("Cancel", color = palette.textSecondary) }
                        Spacer(Modifier.width(6.dp))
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
                    }
                }
            }
        }
    }
}
