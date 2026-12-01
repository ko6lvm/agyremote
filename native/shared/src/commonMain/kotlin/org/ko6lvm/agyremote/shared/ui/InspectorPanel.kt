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
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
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
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.ko6lvm.agyremote.shared.BrowserBackController
import org.ko6lvm.agyremote.shared.PlatformBrowserView
import org.ko6lvm.agyremote.shared.copyToClipboard
import org.ko6lvm.agyremote.shared.model.FileTreeNode
import org.ko6lvm.agyremote.shared.model.GitChangedFile
import org.ko6lvm.agyremote.shared.net.WsConnectionState
import org.ko6lvm.agyremote.shared.openExternalUrl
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
import org.ko6lvm.agyremote.shared.ui.components.AgyFlatInput
import org.ko6lvm.agyremote.shared.ui.components.AgyIconButton
import org.ko6lvm.agyremote.shared.ui.components.AgyIcons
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
    onRefreshChanges: () -> Unit,
    onRefreshFileTree: (String) -> Unit,
    onOpenFile: (String, String) -> Unit,
    onCloseFile: () -> Unit,
    onRefreshSwarm: () -> Unit,
    onJumpToSession: (String) -> Unit,
    onTerminalInput: (String) -> Unit,
    onTerminalSignal: (String) -> Unit,
    onTerminalClear: () -> Unit,
    onTerminalRestart: () -> Unit,
    onRefreshListeners: () -> Unit,
    onSelectBrowserPort: (Int) -> Unit,
    onSetBrowserPath: (String) -> Unit,
    browserBackController: BrowserBackController? = null,
    openFileModifier: Modifier = Modifier,
    modifier: Modifier = Modifier,
) {
    val palette = LocalAgyPalette.current
    val insp = state.inspector
    val changesCount = insp.changes?.files?.size ?: 0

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
                        InspectorTab.Files -> AgyIcons.Folder
                        InspectorTab.Swarm -> AgyIcons.Users
                        InspectorTab.Terminal -> AgyIcons.Terminal
                        InspectorTab.Browser -> AgyIcons.Globe
                    }
                    val label = if (tab == InspectorTab.Changes && changesCount > 0) {
                        "${tab.label} $changesCount"
                    } else {
                        tab.label
                    }
                    Surface(
                        color = if (active) palette.bgSurface else Color.Transparent,
                        shape = RoundedCornerShape(8.dp),
                        border = BorderStroke(1.dp, if (active) palette.border else Color.Transparent),
                        modifier = Modifier.clip(RoundedCornerShape(8.dp)).clickable { onSelectTab(tab) },
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 9.dp, vertical = 6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(5.dp),
                        ) {
                            Icon(
                                imageVector = icon,
                                contentDescription = null,
                                tint = if (active) palette.textPrimary else palette.textMuted,
                                modifier = Modifier.size(13.dp),
                            )
                            Text(
                                text = label,
                                fontSize = 12.sp,
                                fontWeight = if (active) FontWeight.Medium else FontWeight.Normal,
                                color = if (active) palette.textPrimary else palette.textSecondary,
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

        Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
            when (insp.activeTab) {
                InspectorTab.Environment -> EnvironmentTabView(
                    state = state,
                    onRefresh = onRefreshEnvironment,
                    onSyncQuota = onSyncQuota,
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

                InspectorTab.Browser -> BrowserTabView(
                    state = state,
                    onRefreshListeners = onRefreshListeners,
                    onSelectPort = onSelectBrowserPort,
                    onSetPath = onSetBrowserPath,
                    browserBackController = browserBackController,
                )
            }
        }
    }
}

@Composable
private fun EnvironmentTabView(
    state: AgyAppState,
    onRefresh: () -> Unit,
    onSyncQuota: () -> Unit,
    onOpenStepTimeline: () -> Unit,
    onOpenArtifact: (String, String) -> Unit,
) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    val insp = state.inspector
    val env = insp.environment
    val quota = insp.quota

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
            Text("Environment", fontSize = 13.5.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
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
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                            ) {
                                Text(pair[0], fontSize = 12.sp, color = palette.textMuted)
                                Spacer(Modifier.width(10.dp))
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
                                color = palette.textSecondary,
                            )
                        }
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(7.dp)
                                .clip(RoundedCornerShape(4.dp))
                                .background(palette.bgCode),
                        ) {
                            val frac = (ctx.usedPct.coerceIn(0, 100)) / 100f
                            val barColor = when {
                                ctx.usedPct >= 85 -> palette.red
                                ctx.usedPct >= 65 -> palette.amber
                                else -> palette.accent
                            }
                            Box(
                                modifier = Modifier
                                    .fillMaxWidth(frac)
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

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("Quota buckets", fontSize = 13.5.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
            AgySurfaceButton(
                text = if (insp.syncingQuota) "Syncing..." else "Sync /quota",
                icon = AgyIcons.Refresh,
                enabled = !insp.syncingQuota,
                onClick = onSyncQuota,
            )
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
                        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                Text(b.label, fontSize = 12.5.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
                                Text(
                                    text = "${b.remainingPct}% left",
                                    fontSize = 11.5.sp,
                                    fontFamily = fonts.mono,
                                    color = when {
                                        b.remainingPct <= 15 -> palette.red
                                        b.remainingPct <= 35 -> palette.amber
                                        else -> palette.green
                                    },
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
                                        .fillMaxWidth((b.remainingPct.coerceIn(0, 100)) / 100f)
                                        .fillMaxHeight()
                                        .background(if (b.remainingPct <= 15) palette.red else palette.green),
                                )
                            }
                            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                Text(b.burnLabel, fontSize = 11.sp, color = palette.textMuted)
                                Text(b.resetLabel, fontSize = 11.sp, color = palette.textMuted)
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
                Text("${changes.files.size} changed files", fontSize = 11.5.sp, color = palette.textMuted)
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    if (totalAdd > 0) Text("+$totalAdd", fontSize = 11.5.sp, fontFamily = fonts.mono, color = palette.green)
                    if (totalDel > 0) Text("-$totalDel", fontSize = 11.5.sp, fontFamily = fonts.mono, color = palette.red)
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
                Icon(
                    imageVector = if (expanded) AgyIcons.ChevronDown else AgyIcons.ChevronRight,
                    contentDescription = null,
                    tint = palette.textMuted,
                    modifier = Modifier.size(14.dp),
                )
                Text(
                    text = file.name,
                    fontSize = 12.sp,
                    fontFamily = fonts.mono,
                    color = palette.textPrimary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                if (file.addCount > 0) Text("+${file.addCount}", fontSize = 11.5.sp, fontFamily = fonts.mono, color = palette.green)
                if (file.delCount > 0) Text("-${file.delCount}", fontSize = 11.5.sp, fontFamily = fonts.mono, color = palette.red)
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
            if (expanded && file.lines.isNotEmpty()) {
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
                Text(
                    text = openFile.path,
                    fontSize = 12.sp,
                    fontFamily = fonts.mono,
                    color = palette.textPrimary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                if (openFile.kind == "markdown" && !openFile.binary) {
                    AgySegmentedControl(
                        options = listOf(false to "Preview", true to "Raw"),
                        selected = rawMode,
                        onSelect = { rawMode = it },
                    )
                }
                AgyIconButton(icon = AgyIcons.Copy, contentDescription = "Copy file", size = 30.dp, iconSize = 14.dp, onClick = { copyToClipboard(openFile.content) })
            }
            HorizontalDivider(color = palette.borderSubtle)
            if (openFile.binary) {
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
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("Files", fontSize = 13.5.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
            AgyIconButton(icon = AgyIcons.Refresh, contentDescription = "Refresh files", size = 28.dp, iconSize = 14.dp, onClick = { onRefreshFolder("") })
        }
        if (insp.rootTree.isEmpty()) {
            Text(
                text = if (insp.treeNoWorkspace) "No workspace folder or session artifacts." else "No files found.",
                fontSize = 12.5.sp,
                color = palette.textMuted,
            )
        } else {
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

                val flat = flattenNodes(insp.rootTree, 0)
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

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun SwarmTabView(
    state: AgyAppState,
    onRefresh: () -> Unit,
    onJumpToSession: (String) -> Unit,
) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    val insp = state.inspector
    val swarm = insp.swarm
    var filterAgent by remember(state.activeSessionId) { mutableStateOf<String?>(null) }
    var briefsOnly by remember(state.activeSessionId) { mutableStateOf(false) }

    Column(modifier = Modifier.fillMaxSize().padding(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text = swarm?.title?.ifBlank { "Swarm Board" } ?: "Swarm Board",
                fontSize = 13.5.sp,
                fontWeight = FontWeight.Medium,
                color = palette.textPrimary,
            )
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                Surface(
                    color = if (briefsOnly) palette.bgSurface else Color.Transparent,
                    shape = RoundedCornerShape(7.dp),
                    border = BorderStroke(1.dp, if (briefsOnly) palette.accent else palette.borderSubtle),
                    modifier = Modifier.clip(RoundedCornerShape(7.dp)).clickable { briefsOnly = !briefsOnly },
                ) {
                    Text(
                        text = if (briefsOnly) "Briefs only" else "All posts",
                        fontSize = 11.5.sp,
                        color = if (briefsOnly) palette.accent else palette.textSecondary,
                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                    )
                }
                AgyIconButton(icon = AgyIcons.Refresh, contentDescription = "Refresh swarm", size = 28.dp, iconSize = 14.dp, onClick = onRefresh)
            }
        }

        if (swarm == null || (!swarm.available && swarm.members.isEmpty() && swarm.messages.isEmpty())) {
            Text("No active swarm for this conversation.", fontSize = 12.5.sp, color = palette.textMuted)
            return
        }

        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Surface(
                color = if (filterAgent == null) palette.bgSurface else Color.Transparent,
                shape = RoundedCornerShape(7.dp),
                border = BorderStroke(1.dp, if (filterAgent == null) palette.accent else palette.borderSubtle),
                modifier = Modifier.clip(RoundedCornerShape(7.dp)).clickable { filterAgent = null },
            ) {
                Text("All (${swarm.messages.size})", fontSize = 11.5.sp, color = palette.textPrimary, modifier = Modifier.padding(horizontal = 8.dp, vertical = 5.dp))
            }
            swarm.members.forEach { m ->
                val selected = filterAgent == m.name
                val dotColor = when (m.status) {
                    "working" -> palette.green
                    "waiting" -> palette.amber
                    "killed" -> palette.red
                    else -> palette.textMuted
                }
                Surface(
                    color = if (selected) palette.bgSurface else Color.Transparent,
                    shape = RoundedCornerShape(7.dp),
                    border = BorderStroke(1.dp, if (selected) palette.accent else palette.borderSubtle),
                    modifier = Modifier.clip(RoundedCornerShape(7.dp)).clickable { filterAgent = if (selected) null else m.name },
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 5.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(5.dp),
                    ) {
                        Box(Modifier.size(6.dp).clip(CircleShape).background(dotColor))
                        Text(m.name, fontSize = 11.5.sp, fontFamily = fonts.mono, color = swarmAgentColor(m.name, palette))
                        if (m.conversationId.isNotBlank() && m.conversationId != state.activeSessionId) {
                            Icon(
                                imageVector = AgyIcons.ExternalLink,
                                contentDescription = "Open ${m.name} chat",
                                tint = palette.textMuted,
                                modifier = Modifier
                                    .size(12.dp)
                                    .clickable { onJumpToSession(m.conversationId) },
                            )
                        }
                    }
                }
            }
        }

        HorizontalDivider(color = palette.borderSubtle)

        val visibleMessages = swarm.messages.filter { msg ->
            val agentMatch = filterAgent == null || msg.agent == filterAgent || filterAgent in msg.mentions
            val briefMatch = !briefsOnly || msg.kind == "brief" || msg.seq == 1
            agentMatch && briefMatch
        }

        LazyColumn(modifier = Modifier.weight(1f).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items(visibleMessages, key = { it.seq }) { msg ->
                Surface(
                    color = palette.bgSurface,
                    shape = RoundedCornerShape(10.dp),
                    border = BorderStroke(1.dp, palette.borderSubtle),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Column(modifier = Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(msg.agent, fontSize = 12.sp, fontFamily = fonts.mono, color = swarmAgentColor(msg.agent, palette))
                            Text("#${msg.seq}", fontSize = 11.sp, fontFamily = fonts.mono, color = palette.textMuted)
                        }
                        Text(
                            text = highlightMentions(msg.text, palette, fonts.mono),
                            fontSize = 12.5.sp,
                            color = palette.textPrimary,
                            lineHeight = 18.5.sp,
                        )
                    }
                }
            }
        }
    }
}

private fun swarmAgentColor(name: String, palette: AgyPalette): Color {
    val colors = listOf(palette.accent, palette.blue, palette.green, palette.amber, palette.purple)
    val idx = kotlin.math.abs(name.hashCode()) % colors.size
    return colors[idx]
}

private fun highlightMentions(text: String, palette: AgyPalette, mono: androidx.compose.ui.text.font.FontFamily): AnnotatedString = buildAnnotatedString {
    val regex = Regex("@[a-zA-Z0-9][a-zA-Z0-9_-]{0,31}")
    var last = 0
    for (match in regex.findAll(text)) {
        if (match.range.first > last) append(text.substring(last, match.range.first))
        withStyle(SpanStyle(color = palette.accent, fontFamily = mono)) {
            append(match.value)
        }
        last = match.range.last + 1
    }
    if (last < text.length) append(text.substring(last))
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
            Text(
                text = insp.terminalCwd.substringAfterLast('/').ifBlank { "Shell" },
                fontSize = 12.sp,
                fontFamily = fonts.mono,
                color = palette.textPrimary,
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
            color = if (active) Color.White else palette.textPrimary,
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

@Composable
private fun BrowserTabView(
    state: AgyAppState,
    onRefreshListeners: () -> Unit,
    onSelectPort: (Int) -> Unit,
    onSetPath: (String) -> Unit,
    browserBackController: BrowserBackController? = null,
) {
    val palette = LocalAgyPalette.current
    val insp = state.inspector
    var customPortText by remember { mutableStateOf("") }
    var pathDraft by remember(insp.browserPath) { mutableStateOf(insp.browserPath) }
    var reloadNonce by remember { mutableStateOf(0) }
    val selectedPort = insp.selectedBrowserPort
    val proxyUrl = selectedPort?.let { port ->
        val cleanPath = insp.browserPath.ifBlank { "/" }.let { if (it.startsWith("/")) it else "/$it" }
        val base = "${state.baseUrl}/api/proxy/$port$cleanPath"
        if (reloadNonce > 0) {
            val sep = if ('?' in base) "&" else "?"
            "$base${sep}_r=$reloadNonce"
        } else {
            base
        }
    }

    Column(modifier = Modifier.fillMaxSize().padding(10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("Localhost Browser", fontSize = 13.5.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
            AgyIconButton(icon = AgyIcons.Refresh, contentDescription = "Scan ports", size = 28.dp, iconSize = 14.dp, onClick = onRefreshListeners)
        }

        if (insp.browserListeners.isNotEmpty()) {
            Row(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                insp.browserListeners.forEach { listener ->
                    val active = listener.port == selectedPort
                    Surface(
                        color = if (active) palette.accent else palette.bgSurface,
                        shape = RoundedCornerShape(8.dp),
                        border = BorderStroke(1.dp, if (active) palette.accent else palette.border),
                        modifier = Modifier.clip(RoundedCornerShape(8.dp)).clickable { onSelectPort(listener.port) },
                    ) {
                        Text(
                            text = listener.label,
                            fontSize = 11.5.sp,
                            color = if (active) Color.White else palette.textPrimary,
                            modifier = Modifier.padding(horizontal = 9.dp, vertical = 5.dp),
                        )
                    }
                }
            }
        }

        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            AgyFlatInput(
                value = customPortText,
                onValueChange = { customPortText = it.filter { ch -> ch.isDigit() } },
                placeholder = "Port",
                mono = true,
                modifier = Modifier.width(86.dp),
            )
            AgyFlatInput(
                value = pathDraft,
                onValueChange = { pathDraft = it },
                placeholder = "/path",
                mono = true,
                modifier = Modifier.weight(1f),
            )
            AgySurfaceButton(
                text = "Go",
                onClick = {
                    customPortText.toIntOrNull()?.takeIf { it in 1..65535 }?.let { onSelectPort(it) }
                    onSetPath(pathDraft)
                },
            )
            if (proxyUrl != null) {
                AgyIconButton(
                    icon = AgyIcons.Refresh,
                    contentDescription = "Reload preview",
                    bordered = true,
                    size = 34.dp,
                    iconSize = 14.dp,
                    onClick = { reloadNonce += 1 },
                )
                AgyIconButton(
                    icon = AgyIcons.ExternalLink,
                    contentDescription = "Open externally",
                    bordered = true,
                    size = 34.dp,
                    iconSize = 14.dp,
                    onClick = { openExternalUrl(proxyUrl) },
                )
            }
        }

        if (proxyUrl != null) {
            key(selectedPort) {
                PlatformBrowserView(
                    url = proxyUrl,
                    bearerToken = state.bearerToken,
                    extraHeaders = state.extraHeaders,
                    modifier = Modifier.weight(1f).fillMaxWidth(),
                    backController = browserBackController,
                )
            }
        } else {
            Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.Center) {
                Text(
                    text = if (insp.browserListeners.isEmpty()) "No local dev servers detected. Enter a port above." else "Select a port to preview.",
                    fontSize = 12.5.sp,
                    color = palette.textMuted,
                )
            }
        }
    }
}
