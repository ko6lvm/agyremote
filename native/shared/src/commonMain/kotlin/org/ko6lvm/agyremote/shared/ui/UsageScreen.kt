package org.ko6lvm.agyremote.shared.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.ko6lvm.agyremote.shared.model.UsageBucket
import org.ko6lvm.agyremote.shared.model.UsageChatDetailResponse
import org.ko6lvm.agyremote.shared.model.UsageChatRow
import org.ko6lvm.agyremote.shared.model.UsageQuotaConfig
import org.ko6lvm.agyremote.shared.state.AgyAppState
import org.ko6lvm.agyremote.shared.ui.components.AgyFlatInput
import org.ko6lvm.agyremote.shared.ui.components.AgyIconButton
import org.ko6lvm.agyremote.shared.ui.components.AgyIcons
import org.ko6lvm.agyremote.shared.ui.components.AgySearchInput
import org.ko6lvm.agyremote.shared.ui.components.AgySegmentedControl
import org.ko6lvm.agyremote.shared.ui.components.AgySurfaceButton
import org.ko6lvm.agyremote.shared.ui.theme.LocalAgyFonts
import org.ko6lvm.agyremote.shared.ui.theme.LocalAgyPalette

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun UsageScreen(
    state: AgyAppState,
    showMenuButton: Boolean,
    onOpenMenu: () -> Unit,
    onBackToChat: () -> Unit,
    onRefresh: (Boolean) -> Unit,
    onSelectWindow: (String) -> Unit,
    onSelectPool: (String) -> Unit,
    onSelectProject: (String) -> Unit,
    onSelectGroup: (String) -> Unit,
    onSelectSort: (String) -> Unit,
    onSearchChange: (String) -> Unit,
    onToggleIncludeCache: () -> Unit,
    onOpenChatDetail: (String) -> Unit,
    onCloseChatDetail: () -> Unit,
    onSaveCalibration: (UsageQuotaConfig) -> Unit,
    onExport: (String) -> Unit,
) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    val ui = state.usageUi
    val usage = ui.usage
    var showCalibration by remember { mutableStateOf(false) }
    var activeTab by remember { mutableStateOf("overview") } // "overview" | "models"
    var customSince by remember { mutableStateOf("") }

    Column(modifier = Modifier.fillMaxSize().background(palette.bgCanvas)) {
        // Header matching .usage-header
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
                val sub = usage?.summary?.let { "${it.chatsTotal} chats · ${it.calls} calls · window ${ui.window}" }
                    ?: if (ui.loading) "Scanning transcripts..." else "Ready"
                Text(sub, fontSize = 11.5.sp, fontFamily = fonts.mono, color = palette.textMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            AgyIconButton(icon = AgyIcons.Settings, contentDescription = "Calibration", onClick = { showCalibration = true })
            AgyIconButton(icon = AgyIcons.Refresh, contentDescription = "Refresh", onClick = { onRefresh(true) })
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
                    // Window selector strip (30m / 1h / 5h / 24h / 7d)
                    Row(
                        modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        listOf("30m", "1h", "5h", "24h", "7d").forEach { w ->
                            val kpi = ui.overview?.windows?.get(w)
                            val active = ui.window == w
                            Surface(
                                color = if (active) palette.bgSurface else palette.bgSidebar,
                                shape = RoundedCornerShape(10.dp),
                                border = BorderStroke(1.dp, if (active) palette.accent else palette.borderSubtle),
                                modifier = Modifier.clip(RoundedCornerShape(10.dp)).clickable { onSelectWindow(w) },
                            ) {
                                Column(modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp)) {
                                    Text(w, fontSize = 12.sp, fontWeight = FontWeight.Medium, color = if (active) palette.accent else palette.textSecondary)
                                    val cost = if (ui.includeCache) kpi?.totalCostUsd else kpi?.totalCostExclCacheUsd
                                    Text(
                                        text = if (cost != null) "$${formatDecimal(cost, 2)}" else "—",
                                        fontSize = 13.5.sp,
                                        fontFamily = fonts.mono,
                                        fontWeight = FontWeight.Medium,
                                        color = palette.textPrimary,
                                    )
                                }
                            }
                        }
                    }

                    // Overview / Models & Rates tabs + custom since input
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        AgySegmentedControl(
                            options = listOf("overview" to "Overview", "models" to "Models & Rates"),
                            selected = activeTab,
                            onSelect = { activeTab = it },
                        )
                        AgyFlatInput(
                            value = customSince,
                            onValueChange = { customSince = it },
                            placeholder = "Since (e.g. 2h)",
                            mono = true,
                            modifier = Modifier.weight(1f),
                        )
                        AgySurfaceButton(
                            text = "Apply",
                            enabled = customSince.isNotBlank(),
                            onClick = { onSelectWindow(customSince.trim()) },
                        )
                    }

                    // Project filter pills (when multiple projects exist)
                    val projectNames = remember(state.projects, usage) {
                        val fromProj = state.projects.mapNotNull { it.name.takeIf { n -> n.isNotBlank() } }
                        val fromChats = usage?.chats.orEmpty().mapNotNull { it.projectName.takeIf { n -> n.isNotBlank() } }
                        (listOf("all") + (fromProj + fromChats).distinct())
                    }
                    if (projectNames.size > 2) {
                        Row(
                            modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            projectNames.forEach { proj ->
                                val sel = ui.project == proj
                                Surface(
                                    color = if (sel) palette.bgSurface else palette.bgSidebar,
                                    shape = RoundedCornerShape(8.dp),
                                    border = BorderStroke(1.dp, if (sel) palette.accent else palette.borderSubtle),
                                    modifier = Modifier.clip(RoundedCornerShape(8.dp)).clickable { onSelectProject(proj) },
                                ) {
                                    Text(
                                        text = if (proj == "all") "All projects" else proj,
                                        fontSize = 11.5.sp,
                                        color = if (sel) palette.textPrimary else palette.textSecondary,
                                        modifier = Modifier.padding(horizontal = 9.dp, vertical = 5.dp),
                                    )
                                }
                            }
                        }
                    }

                    // Cache toggle + Pool + Group + Export row
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Surface(
                            color = if (ui.includeCache) palette.usageTintGreen else palette.bgSurface,
                            shape = RoundedCornerShape(8.dp),
                            border = BorderStroke(1.dp, if (ui.includeCache) palette.green else palette.border),
                            modifier = Modifier.clip(RoundedCornerShape(8.dp)).clickable(onClick = onToggleIncludeCache),
                        ) {
                            Text(
                                text = "Cache: ${if (ui.includeCache) "y" else "n"}",
                                fontSize = 12.sp,
                                fontFamily = fonts.mono,
                                color = if (ui.includeCache) palette.green else palette.textSecondary,
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                            )
                        }
                        listOf("all" to "All pools", "gemini" to "Gemini", "claude" to "Claude / 3P").forEach { (id, label) ->
                            val sel = ui.pool == id
                            Surface(
                                color = if (sel) palette.bgSurface else palette.bgSidebar,
                                shape = RoundedCornerShape(8.dp),
                                border = BorderStroke(1.dp, if (sel) palette.accent else palette.borderSubtle),
                                modifier = Modifier.clip(RoundedCornerShape(8.dp)).clickable { onSelectPool(id) },
                            ) {
                                Text(label, fontSize = 12.sp, color = if (sel) palette.textPrimary else palette.textSecondary, modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp))
                            }
                        }
                        Surface(
                            color = palette.bgSurface,
                            shape = RoundedCornerShape(8.dp),
                            border = BorderStroke(1.dp, palette.border),
                            modifier = Modifier.clip(RoundedCornerShape(8.dp)).clickable {
                                onSelectGroup(if (ui.group == "grouped") "flat" else "grouped")
                            },
                        ) {
                            Text(
                                text = if (ui.group == "grouped") "Grouped" else "Flat",
                                fontSize = 12.sp,
                                color = palette.textPrimary,
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                            )
                        }
                        AgySurfaceButton(text = "Copy CSV", icon = AgyIcons.Download, onClick = { onExport("csv") })
                        AgySurfaceButton(text = "Copy JSON", icon = AgyIcons.Copy, onClick = { onExport("json") })
                    }

                    // Summary KPI Strip
                    usage?.summary?.let { s ->
                        val totalCost = if (ui.includeCache) s.totalCostUsd else s.totalCostExclCacheUsd
                        val gemCost = if (ui.includeCache) s.geminiCostUsd else s.geminiCostExclCacheUsd
                        val claudeCost = if (ui.includeCache) s.claudeCostUsd else s.claudeCostExclCacheUsd
                        FlowRow(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            KpiCard("Est. Cost (${ui.window})", "$${formatDecimal(totalCost, 2)}", palette.usageTintAmber, palette.amber)
                            KpiCard("Gemini Pool", "$${formatDecimal(gemCost, 2)}", palette.usageTintBlue, palette.blue)
                            KpiCard("Claude / 3P", "$${formatDecimal(claudeCost, 2)}", palette.usageTintPurple, palette.purple)
                            KpiCard("Total Tokens", formatTokensCompact(s.totalTokens), palette.usageTintGreen, palette.green)
                            KpiCard("Cache Hit", "${formatDecimal(s.cacheHitRatio * 100.0, 1)}%", palette.bgSurface, palette.textPrimary)
                        }
                    }

                    // Live /quota buckets card
                    ui.quota?.takeIf { it.buckets.isNotEmpty() }?.let { q ->
                        Surface(
                            color = palette.bgSurface,
                            shape = RoundedCornerShape(12.dp),
                            border = BorderStroke(1.dp, palette.border),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                                    Text("Live Quota Pools", fontSize = 14.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
                                    AgySurfaceButton(
                                        text = if (ui.syncingQuota) "Syncing..." else "Sync /quota",
                                        icon = AgyIcons.Refresh,
                                        enabled = !ui.syncingQuota,
                                        onClick = { onRefresh(true) },
                                    )
                                }
                                q.buckets.forEach { b ->
                                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                            Text(b.label, fontSize = 13.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
                                            Text(
                                                text = "${b.remainingPct}% left · ${b.burnLabel}",
                                                fontSize = 12.sp,
                                                fontFamily = fonts.mono,
                                                color = if (b.remainingPct <= 15) palette.red else palette.green,
                                            )
                                        }
                                        Box(Modifier.fillMaxWidth().height(7.dp).clip(RoundedCornerShape(4.dp)).background(palette.bgCode)) {
                                            Box(
                                                Modifier
                                                    .fillMaxWidth((b.remainingPct.coerceIn(0, 100)) / 100f)
                                                    .fillMaxHeight()
                                                    .background(if (b.remainingPct <= 15) palette.red else if (b.pool == "gemini") palette.blue else palette.purple),
                                            )
                                        }
                                        Text(b.resetLabel, fontSize = 11.5.sp, color = palette.textMuted)
                                    }
                                }
                            }
                        }
                    }

                    if (activeTab == "models") {
                        // Models breakdown card (expanded)
                        usage?.models?.let { models ->
                            Surface(
                                color = palette.bgSurface,
                                shape = RoundedCornerShape(12.dp),
                                border = BorderStroke(1.dp, palette.border),
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                    Text("Model Usage (${models.size})", fontSize = 14.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
                                    if (models.isEmpty()) {
                                        Text("No model calls in this window.", fontSize = 12.5.sp, color = palette.textMuted)
                                    } else {
                                        models.forEach { m ->
                                            Row(
                                                modifier = Modifier.fillMaxWidth(),
                                                horizontalArrangement = Arrangement.SpaceBetween,
                                                verticalAlignment = Alignment.CenterVertically,
                                            ) {
                                                Column(modifier = Modifier.weight(1f)) {
                                                    Text(m.model, fontSize = 12.5.sp, fontFamily = fonts.mono, color = palette.textPrimary, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                                    Text(
                                                        text = "${m.calls} calls · in ${formatTokensCompact(m.inputTokens)} · cache ${formatTokensCompact(m.cacheReadTokens)} · out ${formatTokensCompact(m.outputTokens)}",
                                                        fontSize = 11.sp,
                                                        fontFamily = fonts.mono,
                                                        color = palette.textMuted,
                                                    )
                                                }
                                                Text("$${formatDecimal(m.costUsd, 3)}", fontSize = 12.5.sp, fontFamily = fonts.mono, fontWeight = FontWeight.Medium, color = palette.textPrimary)
                                            }
                                            HorizontalDivider(color = palette.borderSubtle)
                                        }
                                    }
                                }
                            }
                        }

                        // Pricing Rate Cards ($ / 1M tokens)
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
                                            Column(modifier = Modifier.weight(1f)) {
                                                Text(rc.name.ifBlank { rc.id }, fontSize = 12.5.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
                                                Text(rc.pool.ifBlank { "default" }, fontSize = 11.sp, fontFamily = fonts.mono, color = palette.textMuted)
                                            }
                                            Text(
                                                text = "in $${formatDecimal(rc.input, 2)} · cache $${formatDecimal(rc.cacheRead, 2)} · out $${formatDecimal(rc.output, 2)}",
                                                fontSize = 11.sp,
                                                fontFamily = fonts.mono,
                                                color = palette.textSecondary,
                                            )
                                        }
                                        HorizontalDivider(color = palette.borderSubtle)
                                    }
                                }
                            }
                        }
                    } else {
                        // Native Compose Canvas Stacked Burn Histogram
                        usage?.buckets?.takeIf { it.isNotEmpty() }?.let { buckets ->
                            BurnHistogramCard(buckets = buckets)
                        }

                        // Models breakdown summary card
                        usage?.models?.takeIf { it.isNotEmpty() }?.let { models ->
                            Surface(
                                color = palette.bgSurface,
                                shape = RoundedCornerShape(12.dp),
                                border = BorderStroke(1.dp, palette.border),
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                    Text("Models (${models.size})", fontSize = 14.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
                                    models.take(8).forEach { m ->
                                        Row(
                                            modifier = Modifier.fillMaxWidth(),
                                            horizontalArrangement = Arrangement.SpaceBetween,
                                            verticalAlignment = Alignment.CenterVertically,
                                        ) {
                                            Column(modifier = Modifier.weight(1f)) {
                                                Text(m.model, fontSize = 12.5.sp, fontFamily = fonts.mono, color = palette.textPrimary, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                                Text("${m.calls} calls · ${formatTokensCompact(m.totalTokens)} tok", fontSize = 11.sp, color = palette.textMuted)
                                            }
                                            Text("$${formatDecimal(m.costUsd, 3)}", fontSize = 12.5.sp, fontFamily = fonts.mono, fontWeight = FontWeight.Medium, color = palette.textPrimary)
                                        }
                                    }
                                }
                            }
                        }

                        // Sortable Per-Chat Usage List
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
                                            UsageChatRowView(row = row, onClick = { onOpenChatDetail(row.cid) })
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

    // Step Timeline Drill-Down Dialog
    ui.chatDetail?.let { detail ->
        UsageChatDetailDialog(detail = detail, onDismiss = onCloseChatDetail)
    }

    // Calibration Dialog
    if (showCalibration) {
        UsageCalibrationDialog(
            initial = ui.config ?: UsageQuotaConfig(),
            onSave = {
                onSaveCalibration(it)
                showCalibration = false
            },
            onDismiss = { showCalibration = false },
        )
    }
}

@Composable
private fun KpiCard(title: String, value: String, bg: Color, valueColor: Color) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    Surface(
        color = bg,
        shape = RoundedCornerShape(11.dp),
        border = BorderStroke(1.dp, palette.borderSubtle),
        modifier = Modifier.widthIn(min = 136.dp),
    ) {
        Column(modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(title, fontSize = 11.5.sp, color = palette.textSecondary)
            Text(value, fontSize = 17.sp, fontFamily = fonts.mono, fontWeight = FontWeight.Medium, color = valueColor)
        }
    }
}

@Composable
private fun BurnHistogramCard(buckets: List<UsageBucket>) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    var selectedIdx by remember(buckets) { mutableIntStateOf(buckets.indexOfLast { it.totalCost > 0.0 }.coerceAtLeast(0)) }
    val maxCost = remember(buckets) { (buckets.maxOfOrNull { it.totalCost } ?: 0.0).coerceAtLeast(0.01) }
    val selected = buckets.getOrNull(selectedIdx)

    Surface(
        color = palette.bgSurface,
        shape = RoundedCornerShape(12.dp),
        border = BorderStroke(1.dp, palette.border),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Text("Burn Histogram", fontSize = 14.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
                if (selected != null) {
                    Text(
                        text = "${selected.label} · $${formatDecimal(selected.totalCost, 3)} (${selected.calls} calls)",
                        fontSize = 11.5.sp,
                        fontFamily = fonts.mono,
                        color = palette.textSecondary,
                    )
                }
            }

            Canvas(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(120.dp)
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
                    val isSel = idx == selectedIdx

                    if (isSel) {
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
                }
            }
        }
    }
}

@Composable
private fun UsageChatRowView(row: UsageChatRow, onClick: () -> Unit) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .padding(vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                text = row.title.ifBlank { row.cid.take(10) },
                fontSize = 13.sp,
                fontWeight = FontWeight.Medium,
                color = palette.textPrimary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            val meta = buildList {
                if (row.projectName.isNotBlank()) add(row.projectName)
                add("${row.callsInWindow} calls")
                add(formatTokensCompact(row.totalTokens))
                if (row.subagentCount > 0) add("+${row.subagentCount} sub")
            }.joinToString(" · ")
            Text(meta, fontSize = 11.5.sp, color = palette.textMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Text(
            text = "$${formatDecimal(row.totalCost, 3)}",
            fontSize = 13.sp,
            fontFamily = fonts.mono,
            fontWeight = FontWeight.Medium,
            color = palette.textPrimary,
        )
    }
}

@Composable
private fun UsageChatDetailDialog(
    detail: UsageChatDetailResponse,
    onDismiss: () -> Unit,
) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = palette.bgPopover,
        title = {
            Column {
                Text(detail.title, fontSize = 15.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary, maxLines = 2)
                Text(
                    text = "Window: $${formatDecimal(detail.inWindow.totalCostUsd, 3)} (${detail.inWindow.calls} calls) · All-time: $${formatDecimal(detail.allTime.totalCostUsd, 3)}",
                    fontSize = 11.5.sp,
                    fontFamily = fonts.mono,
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
                    Surface(
                        color = palette.bgSurface,
                        shape = RoundedCornerShape(8.dp),
                        border = BorderStroke(1.dp, palette.borderSubtle),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Column(modifier = Modifier.padding(8.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                val prefix = if (st.isSubagent && st.agentName.isNotBlank()) "[${st.agentName}] " else ""
                                Text(
                                    text = "$prefix#${st.stepIndex} · ${st.model.ifBlank { st.type }}",
                                    fontSize = 11.5.sp,
                                    fontFamily = fonts.mono,
                                    color = palette.textPrimary,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.weight(1f),
                                )
                                Text("$${formatDecimal(st.costUsd, 4)}", fontSize = 11.5.sp, fontFamily = fonts.mono, color = palette.accent)
                            }
                            Text(
                                text = "in ${formatTokensCompact(st.inputTokens)} · cache ${formatTokensCompact(st.cacheReadTokens)} · out ${formatTokensCompact(st.outputTokens)}",
                                fontSize = 11.sp,
                                fontFamily = fonts.mono,
                                color = palette.textMuted,
                            )
                            if (st.switchPenaltyUsd > 0.0 || st.rewindPenaltyUsd > 0.0) {
                                Text(
                                    text = buildString {
                                        if (st.switchPenaltyUsd > 0.0) append("switch penalty +$${formatDecimal(st.switchPenaltyUsd, 4)} ")
                                        if (st.rewindPenaltyUsd > 0.0) append("rewind penalty +$${formatDecimal(st.rewindPenaltyUsd, 4)}")
                                    }.trim(),
                                    fontSize = 10.5.sp,
                                    fontFamily = fonts.mono,
                                    color = palette.amber,
                                )
                            }
                        }
                    }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = onDismiss) { Text("Close", color = palette.textPrimary) }
        },
    )
}

@Composable
private fun UsageCalibrationDialog(
    initial: UsageQuotaConfig,
    onSave: (UsageQuotaConfig) -> Unit,
    onDismiss: () -> Unit,
) {
    val palette = LocalAgyPalette.current
    var gem5h by remember(initial) { mutableStateOf(initial.gemini5hCapUsd.toString()) }
    var gemWk by remember(initial) { mutableStateOf(initial.geminiWeeklyCapUsd.toString()) }
    var claudeWk by remember(initial) { mutableStateOf(initial.claudeWeeklyCapUsd?.toString().orEmpty()) }
    var pricingMode by remember(initial) { mutableStateOf(initial.pricingMode) }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = palette.bgPopover,
        title = { Text("Quota Calibration", fontSize = 15.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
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
            }
        },
        confirmButton = {
            AgySurfaceButton(
                text = "Save",
                accentFill = true,
                onClick = {
                    onSave(
                        UsageQuotaConfig(
                            gemini5hCapUsd = gem5h.toDoubleOrNull()?.takeIf { it > 0 } ?: initial.gemini5hCapUsd,
                            geminiWeeklyCapUsd = gemWk.toDoubleOrNull()?.takeIf { it > 0 } ?: initial.geminiWeeklyCapUsd,
                            claudeWeeklyCapUsd = claudeWk.trim().toDoubleOrNull()?.takeIf { it > 0 },
                            pricingMode = pricingMode,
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
