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
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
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
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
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
import org.ko6lvm.agyremote.shared.ui.theme.AgyPalette
import org.ko6lvm.agyremote.shared.ui.theme.LocalAgyPalette

@Composable
fun InspectorPanel(
    state: AgyAppState,
    terminalBuffer: TerminalBuffer,
    onSelectTab: (InspectorTab) -> Unit,
    onClose: () -> Unit,
    onRefreshEnvironment: () -> Unit,
    onSyncQuota: () -> Unit,
    onRefreshChanges: () -> Unit,
    onRefreshFileTree: (String) -> Unit,
    onOpenFile: (String, String) -> Unit,
    onCloseFile: () -> Unit,
    onRefreshSwarm: () -> Unit,
    onTerminalInput: (String) -> Unit,
    onTerminalSignal: (String) -> Unit,
    onTerminalClear: () -> Unit,
    onTerminalRestart: () -> Unit,
    onRefreshListeners: () -> Unit,
    onSelectBrowserPort: (Int) -> Unit,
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
        // Tab bar + close button
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 8.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Row(
                modifier = Modifier
                    .weight(1f)
                    .horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                InspectorTab.entries.forEach { tab ->
                    val active = insp.activeTab == tab
                    val label = if (tab == InspectorTab.Changes && changesCount > 0) {
                        "${tab.label} ($changesCount)"
                    } else {
                        tab.label
                    }
                    Surface(
                        color = if (active) palette.bgSurface else palette.bgSidebar,
                        shape = RoundedCornerShape(7.dp),
                        border = BorderStroke(1.dp, if (active) palette.border else palette.bgSidebar),
                        modifier = Modifier.clickable { onSelectTab(tab) },
                    ) {
                        Text(
                            text = label,
                            fontSize = 12.sp,
                            fontWeight = if (active) FontWeight.Medium else FontWeight.Normal,
                            color = if (active) palette.textPrimary else palette.textSecondary,
                            modifier = Modifier.padding(horizontal = 9.dp, vertical = 5.dp),
                        )
                    }
                }
            }
            TextButton(onClick = onClose) {
                Text("Close", fontSize = 12.sp, color = palette.textSecondary)
            }
        }
        HorizontalDivider(color = palette.borderSubtle)

        Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
            when (insp.activeTab) {
                InspectorTab.Environment -> EnvironmentTabView(
                    state = state,
                    onRefresh = onRefreshEnvironment,
                    onSyncQuota = onSyncQuota,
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
                )

                InspectorTab.Swarm -> SwarmTabView(
                    state = state,
                    onRefresh = onRefreshSwarm,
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
    onOpenArtifact: (String, String) -> Unit,
) {
    val palette = LocalAgyPalette.current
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
            Text("Environment", fontSize = 13.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
            TextButton(onClick = onRefresh) {
                Text(if (insp.loadingEnvironment) "Loading..." else "Refresh", fontSize = 12.sp, color = palette.textSecondary)
            }
        }

        if (env != null) {
            Surface(
                color = palette.bgSurface,
                shape = RoundedCornerShape(8.dp),
                border = BorderStroke(1.dp, palette.borderSubtle),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Column(modifier = Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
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
                                    fontFamily = FontFamily.Monospace,
                                    color = palette.textPrimary,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                        }
                    }
                }
            }

            // Context usage bar
            env.context?.let { ctx ->
                Surface(
                    color = palette.bgSurface,
                    shape = RoundedCornerShape(8.dp),
                    border = BorderStroke(1.dp, palette.borderSubtle),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Column(modifier = Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text("Context window", fontSize = 12.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
                            Text(
                                text = "${formatTokensCompact(ctx.used)} / ${formatTokensCompact(ctx.size)} (${ctx.usedPct}%)",
                                fontSize = 11.sp,
                                fontFamily = FontFamily.Monospace,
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
                                    Text(seg.label, fontSize = 11.sp, color = palette.textSecondary)
                                    Text(
                                        text = "${formatTokensCompact(seg.tokens)} (${formatDecimal(seg.pct, 1)}%)",
                                        fontSize = 11.sp,
                                        fontFamily = FontFamily.Monospace,
                                        color = palette.textMuted,
                                    )
                                }
                            }
                        }
                        if (ctx.estCostUsd > 0 || ctx.calls > 0) {
                            HorizontalDivider(color = palette.borderSubtle)
                            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                Text("Session usage", fontSize = 11.sp, color = palette.textMuted)
                                Text(
                                    text = "${ctx.calls} calls · $${formatDecimal(ctx.estCostUsd, 3)}",
                                    fontSize = 11.sp,
                                    fontFamily = FontFamily.Monospace,
                                    color = palette.textSecondary,
                                )
                            }
                        }
                    }
                }
            }

            // Loaded items (rules, skills, MCP, artifacts)
            if (env.loaded.isNotEmpty()) {
                Text("Loaded context (${env.loaded.size})", fontSize = 12.sp, fontWeight = FontWeight.Medium, color = palette.textSecondary)
                Surface(
                    color = palette.bgSurface,
                    shape = RoundedCornerShape(8.dp),
                    border = BorderStroke(1.dp, palette.borderSubtle),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Column(modifier = Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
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
                                    fontFamily = FontFamily.Monospace,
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
            Text("Select a conversation to view environment details.", fontSize = 12.sp, color = palette.textMuted)
        }

        // Native /quota section
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("Quota buckets", fontSize = 13.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
            OutlinedButton(
                onClick = onSyncQuota,
                enabled = !insp.syncingQuota,
                border = BorderStroke(1.dp, palette.border),
                shape = RoundedCornerShape(7.dp),
            ) {
                Text(if (insp.syncingQuota) "Syncing..." else "Sync /quota", fontSize = 11.sp, color = palette.textPrimary)
            }
        }

        if (quota != null && quota.buckets.isNotEmpty()) {
            Surface(
                color = palette.bgSurface,
                shape = RoundedCornerShape(8.dp),
                border = BorderStroke(1.dp, palette.borderSubtle),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Column(modifier = Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    quota.buckets.forEach { b ->
                        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                Text(b.label, fontSize = 12.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
                                Text(
                                    text = "${b.remainingPct}% left",
                                    fontSize = 11.sp,
                                    fontFamily = FontFamily.Monospace,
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
            Text(quota.error, fontSize = 11.sp, color = palette.amber)
        }
    }
}

@Composable
private fun ChangesTabView(
    state: AgyAppState,
    onRefresh: () -> Unit,
) {
    val palette = LocalAgyPalette.current
    val insp = state.inspector
    val changes = insp.changes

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
            Text(branchText, fontSize = 13.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
            TextButton(onClick = onRefresh) {
                Text(if (insp.loadingChanges) "Loading..." else "Refresh", fontSize = 12.sp, color = palette.textSecondary)
            }
        }

        if (insp.loadingChanges && changes == null) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                CircularProgressIndicator(Modifier.size(22.dp), strokeWidth = 2.dp, color = palette.accent)
            }
        } else if (changes == null || changes.noWorkspace) {
            Text("This conversation has no local workspace folder.", fontSize = 12.sp, color = palette.textMuted)
        } else if (!changes.isGitRepo) {
            Text("Current workspace is not a Git repository.", fontSize = 12.sp, color = palette.textMuted)
        } else if (changes.files.isEmpty()) {
            Text("Working tree is clean.", fontSize = 12.sp, color = palette.textMuted)
        } else {
            LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxSize()) {
                items(changes.files, key = { it.id.ifBlank { it.name } }) { file ->
                    ChangedFileItem(file)
                }
            }
        }
    }
}

@Composable
private fun ChangedFileItem(file: GitChangedFile) {
    val palette = LocalAgyPalette.current
    var expanded by remember(file.name) { mutableStateOf(false) }

    Surface(
        color = palette.bgSurface,
        shape = RoundedCornerShape(8.dp),
        border = BorderStroke(1.dp, palette.borderSubtle),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(modifier = Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth().clickable { expanded = !expanded },
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(if (expanded) "▾" else "▸", fontSize = 12.sp, color = palette.textMuted)
                Text(
                    text = file.name,
                    fontSize = 12.sp,
                    fontFamily = FontFamily.Monospace,
                    color = palette.textPrimary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                if (file.addCount > 0) Text("+${file.addCount}", fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = palette.green)
                if (file.delCount > 0) Text("-${file.delCount}", fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = palette.red)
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
) {
    val palette = LocalAgyPalette.current
    val insp = state.inspector
    val expandedFolders = remember(state.activeSessionId) { mutableStateMapOf<String, Boolean>() }

    // If a file is open, show the read-only viewer
    val openFile = insp.openFile
    if (openFile != null) {
        Column(modifier = Modifier.fillMaxSize().padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                TextButton(onClick = onCloseFile) {
                    Text("← Files", fontSize = 12.sp, color = palette.accent)
                }
                Text(
                    text = openFile.path,
                    fontSize = 12.sp,
                    fontFamily = FontFamily.Monospace,
                    color = palette.textPrimary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f).padding(horizontal = 6.dp),
                )
                TextButton(onClick = { copyToClipboard(openFile.content) }) {
                    Text("Copy", fontSize = 12.sp, color = palette.textSecondary)
                }
            }
            HorizontalDivider(color = palette.borderSubtle)
            if (openFile.binary) {
                Text("Binary file (${openFile.size} bytes) — preview unavailable.", fontSize = 12.sp, color = palette.textMuted)
            } else if (openFile.kind == "markdown") {
                Box(modifier = Modifier.weight(1f).verticalScroll(rememberScrollState())) {
                    MarkdownView(markdown = openFile.content, baseFontSize = 13.sp)
                }
            } else {
                SelectionContainer {
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .fillMaxWidth()
                            .background(palette.bgCode, RoundedCornerShape(8.dp))
                            .verticalScroll(rememberScrollState())
                            .horizontalScroll(rememberScrollState())
                            .padding(10.dp),
                    ) {
                        val lines = remember(openFile.content) { openFile.content.split('\n') }
                        Column {
                            lines.forEachIndexed { idx, line ->
                                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                    Text(
                                        text = (idx + 1).toString().padStart(4),
                                        fontSize = 11.sp,
                                        fontFamily = FontFamily.Monospace,
                                        color = palette.textMuted,
                                    )
                                    Text(
                                        text = line,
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
        return
    }

    Column(modifier = Modifier.fillMaxSize().padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("Files", fontSize = 13.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
            TextButton(onClick = { onRefreshFolder("") }) {
                Text(if (insp.loadingFiles) "Loading..." else "Refresh", fontSize = 12.sp, color = palette.textSecondary)
            }
        }
        if (insp.rootTree.isEmpty()) {
            Text(
                text = if (insp.treeNoWorkspace) "No workspace folder or session artifacts." else "No files found.",
                fontSize = 12.sp,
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
                            .padding(start = (depth * 14).dp, top = 5.dp, bottom = 5.dp, end = 6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        val prefix = if (node.type == "folder") {
                            if (expandedFolders[node.path] == true) "▾" else "▸"
                        } else "·"
                        Text(prefix, fontSize = 12.sp, color = palette.textMuted)
                        Text(
                            text = node.name,
                            fontSize = 12.sp,
                            fontFamily = FontFamily.Monospace,
                            color = if (node.modified) palette.accent else palette.textPrimary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f),
                        )
                        if (node.modified) {
                            Text("M", fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = palette.accent)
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
) {
    val palette = LocalAgyPalette.current
    val insp = state.inspector
    val swarm = insp.swarm
    var filterAgent by remember(state.activeSessionId) { mutableStateOf<String?>(null) }

    Column(modifier = Modifier.fillMaxSize().padding(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text = swarm?.title?.ifBlank { "Swarm Board" } ?: "Swarm Board",
                fontSize = 13.sp,
                fontWeight = FontWeight.Medium,
                color = palette.textPrimary,
            )
            TextButton(onClick = onRefresh) {
                Text(if (insp.loadingSwarm) "Loading..." else "Refresh", fontSize = 12.sp, color = palette.textSecondary)
            }
        }

        if (swarm == null || (!swarm.available && swarm.members.isEmpty() && swarm.messages.isEmpty())) {
            Text("No active swarm for this conversation.", fontSize = 12.sp, color = palette.textMuted)
            return
        }

        // Roster chips
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Surface(
                color = if (filterAgent == null) palette.bgSurface else palette.bgSidebar,
                shape = RoundedCornerShape(7.dp),
                border = BorderStroke(1.dp, if (filterAgent == null) palette.accent else palette.borderSubtle),
                modifier = Modifier.clickable { filterAgent = null },
            ) {
                Text(
                    text = "All (${swarm.messages.size})",
                    fontSize = 11.sp,
                    color = palette.textPrimary,
                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                )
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
                    color = if (selected) palette.bgSurface else palette.bgSidebar,
                    shape = RoundedCornerShape(7.dp),
                    border = BorderStroke(1.dp, if (selected) palette.accent else palette.borderSubtle),
                    modifier = Modifier.clickable { filterAgent = if (selected) null else m.name },
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(5.dp),
                    ) {
                        Box(Modifier.size(6.dp).clip(CircleShape).background(dotColor))
                        Text(
                            text = m.name,
                            fontSize = 11.sp,
                            fontFamily = FontFamily.Monospace,
                            color = swarmAgentColor(m.name, palette),
                        )
                    }
                }
            }
        }

        HorizontalDivider(color = palette.borderSubtle)

        val visibleMessages = swarm.messages.filter { msg ->
            filterAgent == null || msg.agent == filterAgent || filterAgent in msg.mentions
        }

        LazyColumn(modifier = Modifier.weight(1f).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items(visibleMessages, key = { it.seq }) { msg ->
                Surface(
                    color = palette.bgSurface,
                    shape = RoundedCornerShape(8.dp),
                    border = BorderStroke(1.dp, palette.borderSubtle),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Column(modifier = Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(
                                text = msg.agent,
                                fontSize = 12.sp,
                                fontFamily = FontFamily.Monospace,
                                color = swarmAgentColor(msg.agent, palette),
                            )
                            Text("#${msg.seq}", fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = palette.textMuted)
                        }
                        Text(
                            text = highlightMentions(msg.text, palette),
                            fontSize = 12.sp,
                            color = palette.textPrimary,
                            lineHeight = 18.sp,
                        )
                    }
                }
            }
        }
    }
}

private fun swarmAgentColor(name: String, palette: AgyPalette): Color {
    val colors = listOf(palette.accent, palette.blue, palette.green, palette.amber)
    val idx = kotlin.math.abs(name.hashCode()) % colors.size
    return colors[idx]
}

private fun highlightMentions(text: String, palette: AgyPalette): AnnotatedString = buildAnnotatedString {
    val regex = Regex("@[a-zA-Z0-9][a-zA-Z0-9_-]{0,31}")
    var last = 0
    for (match in regex.findAll(text)) {
        if (match.range.first > last) append(text.substring(last, match.range.first))
        withStyle(SpanStyle(color = palette.accent, fontFamily = FontFamily.Monospace)) {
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
    val insp = state.inspector
    var cmdInput by remember { mutableStateOf("") }
    var ctrlArmed by remember { mutableStateOf(false) }
    var altArmed by remember { mutableStateOf(false) }

    // Trigger recomposition whenever terminalRevision increments
    val lines = remember(insp.terminalRevision) {
        terminalBuffer.getVisibleLines(0)
    }

    Column(modifier = Modifier.fillMaxSize().padding(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        // Terminal toolbar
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
                fontFamily = FontFamily.Monospace,
                color = palette.textPrimary,
            )
            Spacer(Modifier.width(4.dp))
            TermActionChip("Ctrl+C") { onSignal("SIGINT") }
            TermActionChip("Copy") { copyToClipboard(terminalBuffer.getPlainText()) }
            TermActionChip("Clear", onClear)
            TermActionChip("Restart", onRestart)
        }

        // ANSI-rendered terminal viewport
        Surface(
            color = Color(0xFF141413),
            shape = RoundedCornerShape(8.dp),
            border = BorderStroke(1.dp, palette.border),
            modifier = Modifier.weight(1f).fillMaxWidth(),
        ) {
            SelectionContainer {
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .verticalScroll(rememberScrollState())
                        .horizontalScroll(rememberScrollState())
                        .padding(8.dp),
                ) {
                    Column {
                        lines.forEachIndexed { rIdx, rowCells ->
                            val isCursorRow = !terminalBuffer.isAltScreen && rIdx == terminalBuffer.row && terminalBuffer.cursorVisible
                            Text(
                                text = renderTerminalRow(rowCells, if (isCursorRow) terminalBuffer.col else -1),
                                fontSize = 11.sp,
                                fontFamily = FontFamily.Monospace,
                                lineHeight = 15.sp,
                            )
                        }
                    }
                }
            }
        }

        // Mobile extra-keys bar
        Row(
            modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(4.dp),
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

        // Command input bar (works cleanly on mobile soft keyboards & desktop)
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            OutlinedTextField(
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
                placeholder = { Text("Type command & press Enter...", fontSize = 12.sp) },
                singleLine = true,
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
            OutlinedButton(
                onClick = {
                    onSendInput("$cmdInput\r")
                    cmdInput = ""
                },
                border = BorderStroke(1.dp, palette.border),
                shape = RoundedCornerShape(8.dp),
            ) {
                Text("Run", fontSize = 12.sp, color = palette.textPrimary)
            }
        }
    }
}

@Composable
private fun TermActionChip(label: String, onClick: () -> Unit) {
    val palette = LocalAgyPalette.current
    Surface(
        color = palette.bgSurface,
        shape = RoundedCornerShape(6.dp),
        border = BorderStroke(1.dp, palette.borderSubtle),
        modifier = Modifier.clickable(onClick = onClick),
    ) {
        Text(label, fontSize = 11.sp, color = palette.textSecondary, modifier = Modifier.padding(horizontal = 7.dp, vertical = 3.dp))
    }
}

@Composable
private fun ExtraKeyChip(label: String, active: Boolean = false, onClick: () -> Unit) {
    val palette = LocalAgyPalette.current
    Surface(
        color = if (active) palette.accent else palette.bgSurface,
        shape = RoundedCornerShape(6.dp),
        border = BorderStroke(1.dp, if (active) palette.accent else palette.border),
        modifier = Modifier.clickable(onClick = onClick),
    ) {
        Text(
            text = label,
            fontSize = 11.sp,
            fontFamily = FontFamily.Monospace,
            color = if (active) palette.bgSurface else palette.textPrimary,
            modifier = Modifier.padding(horizontal = 8.dp, vertical = 5.dp),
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
) {
    val palette = LocalAgyPalette.current
    val insp = state.inspector
    var customPortText by remember { mutableStateOf("") }
    val selectedPort = insp.selectedBrowserPort
    val proxyUrl = selectedPort?.let { "${state.baseUrl}/api/proxy/$it/" }

    Column(modifier = Modifier.fillMaxSize().padding(10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("Localhost Browser", fontSize = 13.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
            TextButton(onClick = onRefreshListeners) {
                Text(if (insp.loadingListeners) "Scanning..." else "Scan ports", fontSize = 12.sp, color = palette.textSecondary)
            }
        }

        Row(
            modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            insp.browserListeners.forEach { listener ->
                val active = listener.port == selectedPort
                Surface(
                    color = if (active) palette.accent else palette.bgSurface,
                    shape = RoundedCornerShape(7.dp),
                    border = BorderStroke(1.dp, if (active) palette.accent else palette.border),
                    modifier = Modifier.clickable { onSelectPort(listener.port) },
                ) {
                    Text(
                        text = listener.label,
                        fontSize = 11.sp,
                        color = if (active) palette.bgSurface else palette.textPrimary,
                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 5.dp),
                    )
                }
            }
        }

        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            OutlinedTextField(
                value = customPortText,
                onValueChange = { customPortText = it.filter { ch -> ch.isDigit() } },
                placeholder = { Text("Port (e.g. 5173)", fontSize = 12.sp) },
                singleLine = true,
                modifier = Modifier.weight(1f),
            )
            OutlinedButton(
                onClick = {
                    customPortText.toIntOrNull()?.takeIf { it in 1..65535 }?.let { onSelectPort(it) }
                },
                border = BorderStroke(1.dp, palette.border),
                shape = RoundedCornerShape(8.dp),
            ) {
                Text("Open", fontSize = 12.sp, color = palette.textPrimary)
            }
            if (proxyUrl != null) {
                OutlinedButton(
                    onClick = { openExternalUrl(proxyUrl) },
                    border = BorderStroke(1.dp, palette.border),
                    shape = RoundedCornerShape(8.dp),
                ) {
                    Text("External", fontSize = 12.sp, color = palette.textSecondary)
                }
            }
        }

        if (proxyUrl != null) {
            PlatformBrowserView(
                url = proxyUrl,
                bearerToken = state.bearerToken,
                extraHeaders = state.extraHeaders,
                modifier = Modifier.weight(1f).fillMaxWidth(),
            )
        } else {
            Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.Center) {
                Text(
                    text = if (insp.browserListeners.isEmpty()) "No local dev servers detected. Enter a port above." else "Select a port to preview.",
                    fontSize = 12.sp,
                    color = palette.textMuted,
                )
            }
        }
    }
}
