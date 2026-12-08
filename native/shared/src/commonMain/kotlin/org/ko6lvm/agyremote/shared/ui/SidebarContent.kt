package org.ko6lvm.agyremote.shared.ui

import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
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
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import org.ko6lvm.agyremote.shared.currentEpochMillis
import org.ko6lvm.agyremote.shared.model.SessionSummary
import org.ko6lvm.agyremote.shared.net.WsConnectionState
import org.ko6lvm.agyremote.shared.state.AgyAppState
import org.ko6lvm.agyremote.shared.state.AppView
import org.ko6lvm.agyremote.shared.state.ProjectSessionGroup
import org.ko6lvm.agyremote.shared.state.ProviderFilter
import org.ko6lvm.agyremote.shared.ui.components.AgyFooterButton
import org.ko6lvm.agyremote.shared.ui.components.AgyIconButton
import org.ko6lvm.agyremote.shared.ui.components.AgyIcons
import org.ko6lvm.agyremote.shared.ui.components.AgyPillTrigger
import org.ko6lvm.agyremote.shared.ui.components.AgySearchInput
import org.ko6lvm.agyremote.shared.ui.components.AgySegmentedControl
import org.ko6lvm.agyremote.shared.ui.components.AgySurfaceButton
import org.ko6lvm.agyremote.shared.ui.components.pressSqueeze
import org.ko6lvm.agyremote.shared.ui.theme.LocalAgyFonts
import org.ko6lvm.agyremote.shared.ui.theme.LocalAgyPalette

@Composable
internal fun SidebarContent(
    state: AgyAppState,
    isCompact: Boolean,
    searchFocusRequester: FocusRequester,
    onCloseMobileDrawer: () -> Unit,
    onSelectSession: (String) -> Unit,
    onSetDeviceFilter: (String) -> Unit,
    onSetFilter: (ProviderFilter) -> Unit,
    onSetProjectFilter: (String) -> Unit,
    onSearchChange: (String) -> Unit,
    onToggleShowArchived: () -> Unit,
    onNewChat: () -> Unit,
    onNewFolder: () -> Unit,
    onRenameGroup: (ProjectSessionGroup) -> Unit,
    onMergeGroup: (ProjectSessionGroup) -> Unit,
    onDeleteGroup: (ProjectSessionGroup) -> Unit,
    onRenameSession: (SessionSummary) -> Unit,
    onMoveSession: (SessionSummary) -> Unit,
    onForkSession: (SessionSummary) -> Unit,
    onToggleArchiveSession: (SessionSummary) -> Unit,
    onDeleteSession: (SessionSummary) -> Unit,
    onOpenUsage: () -> Unit,
    onOpenSettings: () -> Unit,
    onOpenDevicesSettings: () -> Unit = onOpenSettings,
    onOpenCommandPalette: () -> Unit = {},
    onLogout: () -> Unit,
) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    var projectMenuOpen by remember { mutableStateOf(false) }

    val projectOptions = remember(state.projects, state.sessions) {
        val fromProjects = state.projects.map { (it.key.ifBlank { it.name }) to it.name.ifBlank { "Unassigned" } }
        val fromSessions = state.sessions.map { (it.projectKey.ifBlank { it.displayProject }) to it.displayProject }
        listOf("all" to "All projects") + (fromProjects + fromSessions).distinctBy { it.first }
    }
    val selectedProjLabel = projectOptions.firstOrNull { it.first == state.projectFilterKey }?.second ?: "All projects"

    Column(modifier = Modifier.fillMaxSize()) {
        // .sidebar-top
        Row(
            modifier = Modifier.fillMaxWidth().padding(start = 14.dp, end = 10.dp, top = 14.dp, bottom = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Icon(AgyIcons.BrandSparkle, null, tint = palette.accent, modifier = Modifier.size(16.dp))
                Text(
                    text = "AgyRemote",
                    fontSize = 16.sp,
                    fontWeight = FontWeight.Medium,
                    color = palette.textPrimary,
                )
            }
            if (isCompact) {
                AgyIconButton(icon = AgyIcons.Close, contentDescription = "Close sidebar", onClick = onCloseMobileDrawer)
            } else {
                val cmdInteraction = remember { MutableInteractionSource() }
                Surface(
                    onClick = onOpenCommandPalette,
                    interactionSource = cmdInteraction,
                    color = palette.bgCanvas,
                    shape = RoundedCornerShape(7.dp),
                    border = BorderStroke(1.dp, palette.borderSubtle),
                    modifier = Modifier.pressSqueeze(interactionSource = cmdInteraction, pressedScale = 0.95f),
                ) {
                    Text(
                        text = "⌘K",
                        fontFamily = fonts.mono,
                        fontSize = 11.sp,
                        fontWeight = FontWeight.Medium,
                        color = palette.textMuted,
                        modifier = Modifier.padding(horizontal = 7.dp, vertical = 3.dp),
                    )
                }
            }
        }

        // .sidebar-actions
        Column(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                AgySurfaceButton(
                    text = "New chat",
                    icon = AgyIcons.Plus,
                    onClick = onNewChat,
                    modifier = Modifier.weight(1f),
                )
                Surface(
                    color = palette.bgSurface,
                    shape = RoundedCornerShape(10.dp),
                    border = BorderStroke(1.dp, palette.border),
                    modifier = Modifier.size(38.dp).clip(RoundedCornerShape(10.dp)).clickable(onClick = onNewFolder),
                ) {
                    Box(contentAlignment = Alignment.Center) {
                        Icon(AgyIcons.FolderPlus, contentDescription = "New project folder", tint = palette.textSecondary, modifier = Modifier.size(16.dp))
                    }
                }
            }

            // Project filter dropdown
            Box {
                AgyPillTrigger(
                    label = selectedProjLabel,
                    leadingIcon = AgyIcons.Folder,
                    fillWidth = true,
                    height = 34.dp,
                    onClick = { projectMenuOpen = true },
                )
                DropdownMenu(
                    expanded = projectMenuOpen,
                    onDismissRequest = { projectMenuOpen = false },
                    containerColor = palette.bgPopover,
                ) {
                    projectOptions.forEach { (key, label) ->
                        DropdownMenuItem(
                            text = {
                                Text(
                                    text = label,
                                    fontSize = 13.sp,
                                    fontWeight = if (key == state.projectFilterKey) FontWeight.Medium else FontWeight.Normal,
                                    color = if (key == state.projectFilterKey) palette.accent else palette.textPrimary,
                                )
                            },
                            onClick = {
                                onSetProjectFilter(key)
                                projectMenuOpen = false
                            },
                        )
                    }
                }
            }

            AgySearchInput(
                value = state.sessionSearchQuery,
                onValueChange = onSearchChange,
                placeholder = "Filter conversations...",
                modifier = Modifier.focusRequester(searchFocusRequester),
            )

            // Zero clutter when unpaired: show device filter pills only when paired nodes exist
            if (state.nodes.isNotEmpty()) {
                Row(
                    modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(5.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    SidebarDeviceChip(
                        label = "All",
                        online = null,
                        selected = state.sidebarDeviceFilter == "all",
                        onClick = { onSetDeviceFilter("all") },
                    )
                    SidebarDeviceChip(
                        label = state.localNodeLabel.ifBlank { "This Device" },
                        online = true,
                        selected = state.sidebarDeviceFilter == "local",
                        onClick = { onSetDeviceFilter("local") },
                    )
                    state.nodes.forEach { node ->
                        SidebarDeviceChip(
                            label = node.label.ifBlank { node.id },
                            online = node.online,
                            selected = state.sidebarDeviceFilter == node.id,
                            onClick = { onSetDeviceFilter(node.id) },
                        )
                    }
                }
            }

            val openCodeFilterEnabled = state.isOpenCodeAvailableOnNode(state.sidebarDeviceFilter)
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                AgySegmentedControl(
                    options = listOf(
                        ProviderFilter.All to "All",
                        ProviderFilter.Agy to "Agy",
                        ProviderFilter.OpenCode to "OpenCode",
                    ),
                    selected = state.providerFilter,
                    isOptionEnabled = { filter -> filter != ProviderFilter.OpenCode || openCodeFilterEnabled },
                    onSelect = onSetFilter,
                    modifier = Modifier.weight(1f),
                )
                AgyIconButton(
                    icon = AgyIcons.Archive,
                    contentDescription = "Toggle archived chats",
                    size = 30.dp,
                    iconSize = 14.dp,
                    active = state.showArchived,
                    tint = if (state.showArchived) palette.accent else palette.textMuted,
                    onClick = onToggleShowArchived,
                )
            }
        }

        // .chat-list — canonical projectKey groups (prevents same-basename collisions) + collapsible headers + project menu
        val collapsedProjects = remember { mutableStateMapOf<String, Boolean>() }
        LazyColumn(
            modifier = Modifier.weight(1f).fillMaxWidth().padding(horizontal = 10.dp),
            contentPadding = PaddingValues(top = 4.dp, bottom = 12.dp),
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            state.groupedProjectSessions.forEach { group ->
                val isCollapsed = collapsedProjects[group.key] == true
                val hasHiddenBusy = isCollapsed && group.sessions.any { it.busy }
                val hasHiddenApproval = isCollapsed && group.sessions.any { it.pendingApprovalCount > 0 }
                val hasHiddenUnread = isCollapsed && group.sessions.any { it.sessionId in state.unreadSessionIds }
                val isRemoteGroup = group.nodeId != null && group.nodeId != "local"
                val canManageGroup = group.key != "__unassigned__" && group.projectId.isNotBlank()
                val hasMergeTarget = state.groupedProjectSessions.any { other ->
                    other.key != group.key &&
                        other.key != "__unassigned__" &&
                        (other.nodeId ?: "local") == (group.nodeId ?: "local")
                }
                item(key = "hdr-${group.key}") {
                    var groupMenuOpen by remember(group.key) { mutableStateOf(false) }
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(7.dp))
                            .clickable { collapsedProjects[group.key] = !isCollapsed }
                            .padding(start = 6.dp, end = 4.dp, top = 11.dp, bottom = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(5.dp),
                    ) {
                        Icon(
                            imageVector = if (isCollapsed) AgyIcons.ChevronRight else AgyIcons.ChevronDown,
                            contentDescription = null,
                            tint = palette.textMuted,
                            modifier = Modifier.size(12.dp),
                        )
                        Text(
                            text = group.label,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Medium,
                            color = palette.textMuted,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f),
                        )
                        if (isRemoteGroup) {
                            NodeTagPill(
                                label = group.nodeLabel?.takeIf { it.isNotBlank() } ?: group.nodeId.orEmpty(),
                                online = group.nodeOnline,
                            )
                        }
                        Text(
                            text = "${group.sessions.size}",
                            fontSize = 11.sp,
                            fontFamily = fonts.mono,
                            color = palette.textMuted,
                        )
                        if (hasHiddenBusy) {
                            BusyPulseDot(color = palette.green)
                        } else if (hasHiddenApproval) {
                            Box(Modifier.size(7.dp).clip(CircleShape).background(palette.amber))
                        } else if (hasHiddenUnread) {
                            Box(Modifier.size(7.dp).clip(CircleShape).background(palette.accent))
                        }
                        if (canManageGroup) {
                            Box {
                                AgyIconButton(
                                    icon = AgyIcons.MoreVertical,
                                    contentDescription = "Project actions",
                                    size = 20.dp,
                                    iconSize = 12.dp,
                                    tint = palette.textMuted,
                                    onClick = { groupMenuOpen = true },
                                )
                                DropdownMenu(
                                    expanded = groupMenuOpen,
                                    onDismissRequest = { groupMenuOpen = false },
                                    containerColor = palette.bgPopover,
                                ) {
                                    DropdownMenuItem(
                                        leadingIcon = { Icon(AgyIcons.Pencil, null, tint = palette.textSecondary, modifier = Modifier.size(14.dp)) },
                                        text = { Text("Rename project", fontSize = 13.sp, color = palette.textPrimary) },
                                        onClick = {
                                            groupMenuOpen = false
                                            onRenameGroup(group)
                                        },
                                    )
                                    if (hasMergeTarget) {
                                        DropdownMenuItem(
                                            leadingIcon = { Icon(AgyIcons.Merge, null, tint = palette.textSecondary, modifier = Modifier.size(14.dp)) },
                                            text = { Text("Merge project...", fontSize = 13.sp, color = palette.textPrimary) },
                                            onClick = {
                                                groupMenuOpen = false
                                                onMergeGroup(group)
                                            },
                                        )
                                    }
                                    DropdownMenuItem(
                                        leadingIcon = { Icon(AgyIcons.Trash, null, tint = palette.red, modifier = Modifier.size(14.dp)) },
                                        text = { Text("Remove project...", fontSize = 13.sp, color = palette.red) },
                                        onClick = {
                                            groupMenuOpen = false
                                            onDeleteGroup(group)
                                        },
                                    )
                                }
                            }
                        }
                    }
                }
                if (!isCollapsed) {
                    items(group.sessions, key = { it.sessionId }) { session ->
                        SessionRow(
                            modifier = Modifier.animateItem(),
                            session = session,
                            selected = state.activeView == AppView.Chat && session.sessionId == state.activeSessionId,
                            unread = session.sessionId in state.unreadSessionIds,
                            onClick = { onSelectSession(session.sessionId) },
                            onRename = { onRenameSession(session) },
                            onMove = { onMoveSession(session) },
                            onFork = { onForkSession(session) },
                            onToggleArchive = { onToggleArchiveSession(session) },
                            onDelete = { onDeleteSession(session) },
                        )
                    }
                }
            }
        }

        // .sidebar-footer
        HorizontalDivider(color = palette.borderSubtle)
        Column(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(2.dp), modifier = Modifier.padding(horizontal = 4.dp)) {
                val wsLabel = when (state.wsState) {
                    WsConnectionState.Connected -> state.acpStatus?.name?.takeIf { it.isNotBlank() }?.let { "$it connected" } ?: "Connected"
                    WsConnectionState.Connecting -> "Connecting to agy acp..."
                    WsConnectionState.Disconnected -> "Offline"
                }
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                    Box(
                        modifier = Modifier
                            .size(7.dp)
                            .clip(CircleShape)
                            .background(
                                when (state.wsState) {
                                    WsConnectionState.Connected -> palette.green
                                    WsConnectionState.Connecting -> palette.amber
                                    WsConnectionState.Disconnected -> palette.red
                                },
                            ),
                    )
                    Text(wsLabel, fontSize = 12.sp, color = palette.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                val ver = state.serverInfo?.version.orEmpty()
                val startedAtIso = state.serverInfo?.startedAt.orEmpty()
                var uptimeText by remember(startedAtIso) { mutableStateOf("") }
                LaunchedEffect(startedAtIso) {
                    val startMs = parseIsoUtcMillis(startedAtIso) ?: return@LaunchedEffect
                    while (true) {
                        val elapsedSec = ((currentEpochMillis() - startMs) / 1000L).coerceAtLeast(0L)
                        val hrs = (elapsedSec / 3600L).toString().padStart(2, '0')
                        val mins = ((elapsedSec % 3600L) / 60L).toString().padStart(2, '0')
                        val secs = (elapsedSec % 60L).toString().padStart(2, '0')
                        uptimeText = "$hrs:$mins:$secs"
                        delay(1000L)
                    }
                }
                if (ver.isNotBlank()) {
                    Text(
                        text = if (uptimeText.isNotBlank()) "server v$ver · up $uptimeText" else "server v$ver",
                        fontSize = 11.sp,
                        fontFamily = fonts.mono,
                        color = palette.textMuted,
                    )
                }
            }

            // #nodes-status-list: shown only when paired nodes exist; jumps to Settings -> Devices
            if (state.nodes.isNotEmpty()) {
                Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    state.nodes.forEach { node ->
                        val nodeIcon = if (node.platform.contains("darwin", ignoreCase = true)) AgyIcons.Laptop else AgyIcons.Desktop
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(7.dp))
                                .clickable(onClick = onOpenDevicesSettings)
                                .padding(horizontal = 6.dp, vertical = 4.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(6.dp)
                                    .clip(CircleShape)
                                    .background(if (node.online) palette.green else palette.textMuted),
                            )
                            Icon(nodeIcon, null, tint = palette.textMuted, modifier = Modifier.size(13.dp))
                            Text(
                                text = node.label.ifBlank { node.id },
                                fontSize = 12.sp,
                                color = if (node.online) palette.textSecondary else palette.textMuted,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f),
                            )
                            if (!node.online) {
                                Text("offline", fontSize = 10.5.sp, color = palette.textMuted)
                            }
                        }
                    }
                }
            }

            AgyFooterButton(
                icon = AgyIcons.BarChart,
                label = "Usage & Quota",
                active = state.activeView == AppView.Usage,
                onClick = onOpenUsage,
                modifier = Modifier.fillMaxWidth(),
            )
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                AgyFooterButton(
                    icon = AgyIcons.Settings,
                    label = "Settings",
                    active = state.activeView == AppView.Settings,
                    onClick = onOpenSettings,
                    modifier = Modifier.weight(1f),
                )
                AgyFooterButton(
                    icon = AgyIcons.LogOut,
                    label = "Sign out",
                    onClick = onLogout,
                    modifier = Modifier.weight(1f),
                )
            }
        }
    }
}

@Composable
private fun BusyPulseDot(color: Color) {
    val transition = rememberInfiniteTransition(label = "busyHalo")
    val progress by transition.animateFloat(
        initialValue = 0f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 1600, easing = CubicBezierEasing(0.2f, 0f, 0f, 1f)),
            repeatMode = RepeatMode.Restart,
        ),
        label = "busyHaloProgress",
    )
    Box(
        modifier = Modifier.size(13.dp),
        contentAlignment = Alignment.Center,
    ) {
        Canvas(modifier = Modifier.size(13.dp)) {
            val coreRadius = 3.5.dp.toPx()
            val haloAlpha = if (progress <= 0.8f) 0.65f * (1f - progress / 0.8f) else 0f
            if (haloAlpha > 0.01f) {
                val scale = 0.65f + (1.9f - 0.65f) * (progress / 0.8f).coerceAtMost(1f)
                val ringRadius = (coreRadius + 2.dp.toPx()) * scale * 0.65f
                drawCircle(
                    color = color.copy(alpha = haloAlpha),
                    radius = ringRadius.coerceAtMost(size.minDimension / 2f),
                    style = Stroke(width = 1.5.dp.toPx()),
                )
            }
            drawCircle(color = color, radius = coreRadius)
        }
    }
}

@Composable
private fun SidebarDeviceChip(
    label: String,
    online: Boolean?,
    selected: Boolean,
    onClick: () -> Unit,
) {
    val palette = LocalAgyPalette.current
    Surface(
        color = if (selected) palette.bgSurface else Color.Transparent,
        shape = RoundedCornerShape(7.dp),
        border = BorderStroke(1.dp, if (selected) palette.border else palette.borderSubtle),
        modifier = Modifier.clip(RoundedCornerShape(7.dp)).clickable(onClick = onClick),
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(5.dp),
        ) {
            if (online != null) {
                Box(
                    modifier = Modifier
                        .size(6.dp)
                        .clip(CircleShape)
                        .background(if (online) palette.green else palette.textMuted),
                )
            }
            Text(
                text = label,
                fontSize = 11.5.sp,
                fontWeight = if (selected) FontWeight.Medium else FontWeight.Normal,
                color = if (selected) palette.textPrimary else palette.textSecondary,
                maxLines = 1,
            )
        }
    }
}

@Composable
internal fun NodeTagPill(label: String, online: Boolean) {
    val palette = LocalAgyPalette.current
    Surface(
        color = palette.bgSurface,
        shape = RoundedCornerShape(5.dp),
        border = BorderStroke(1.dp, palette.borderSubtle),
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 5.dp, vertical = 2.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Box(
                modifier = Modifier
                    .size(5.dp)
                    .clip(CircleShape)
                    .background(if (online) palette.green else palette.textMuted),
            )
            Text(
                text = if (online) label else "$label · offline",
                fontSize = 10.sp,
                color = palette.textMuted,
                maxLines = 1,
            )
        }
    }
}

@Composable
private fun SessionRow(
    session: SessionSummary,
    selected: Boolean,
    unread: Boolean,
    onClick: () -> Unit,
    onRename: () -> Unit,
    onMove: () -> Unit,
    onFork: () -> Unit,
    onToggleArchive: () -> Unit,
    onDelete: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    var menuOpen by remember { mutableStateOf(false) }
    val isRemote = session.nodeId != null && session.nodeId != "local"
    val canFork = session.nodeOnline && !session.busy

    Row(
        modifier = modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(9.dp))
            .background(if (selected) palette.bgSurface else Color.Transparent)
            .then(
                if (selected) Modifier.border(1.dp, palette.border, RoundedCornerShape(9.dp))
                else Modifier,
            )
            .clickable(onClick = onClick)
            .padding(start = 9.dp, end = 4.dp, top = 7.dp, bottom = 7.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                text = session.displayTitle,
                fontSize = 13.sp,
                fontWeight = if (selected) FontWeight.Medium else FontWeight.Normal,
                color = if (session.archived || !session.nodeOnline) palette.textMuted else palette.textPrimary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (session.provider == "opencode" || session.archived || (isRemote && !session.nodeOnline)) {
                val sub = buildList {
                    if (session.provider == "opencode") add("opencode")
                    if (isRemote && !session.nodeOnline) add("offline")
                    if (session.archived) add("archived")
                }.joinToString(" · ")
                Text(sub, fontSize = 11.sp, fontFamily = fonts.mono, color = palette.textMuted)
            }
        }
        if (session.busy) {
            BusyPulseDot(color = palette.green)
        }
        if (session.pendingApprovalCount > 0) {
            Box(Modifier.size(7.dp).clip(CircleShape).background(palette.amber))
        } else if (!session.busy && unread) {
            Box(Modifier.size(7.dp).clip(CircleShape).background(palette.accent))
        }
        Box {
            AgyIconButton(
                icon = AgyIcons.MoreHorizontal,
                contentDescription = "Chat actions",
                size = 24.dp,
                iconSize = 14.dp,
                tint = palette.textMuted,
                onClick = { menuOpen = true },
            )
            DropdownMenu(
                expanded = menuOpen,
                onDismissRequest = { menuOpen = false },
                containerColor = palette.bgPopover,
            ) {
                DropdownMenuItem(
                    leadingIcon = { Icon(AgyIcons.Pencil, null, tint = palette.textSecondary, modifier = Modifier.size(14.dp)) },
                    text = { Text("Rename", fontSize = 13.sp, color = palette.textPrimary) },
                    onClick = {
                        menuOpen = false
                        onRename()
                    },
                )
                DropdownMenuItem(
                    leadingIcon = { Icon(AgyIcons.FolderMove, null, tint = palette.textSecondary, modifier = Modifier.size(14.dp)) },
                    text = { Text("Move to project...", fontSize = 13.sp, color = palette.textPrimary) },
                    onClick = {
                        menuOpen = false
                        onMove()
                    },
                )
                DropdownMenuItem(
                    leadingIcon = { Icon(AgyIcons.Fork, null, tint = if (canFork) palette.textSecondary else palette.textMuted, modifier = Modifier.size(14.dp)) },
                    enabled = canFork,
                    text = { Text("Fork chat", fontSize = 13.sp, color = if (canFork) palette.textPrimary else palette.textMuted) },
                    onClick = {
                        menuOpen = false
                        onFork()
                    },
                )
                DropdownMenuItem(
                    leadingIcon = { Icon(AgyIcons.Archive, null, tint = palette.textSecondary, modifier = Modifier.size(14.dp)) },
                    text = { Text(if (session.archived) "Restore" else "Archive", fontSize = 13.sp, color = palette.textPrimary) },
                    onClick = {
                        menuOpen = false
                        onToggleArchive()
                    },
                )
                if (session.canDelete || session.provider == "opencode") {
                    DropdownMenuItem(
                        leadingIcon = { Icon(AgyIcons.Trash, null, tint = palette.red, modifier = Modifier.size(14.dp)) },
                        text = { Text("Delete", fontSize = 13.sp, color = palette.red) },
                        onClick = {
                            menuOpen = false
                            onDelete()
                        },
                    )
                }
            }
        }
    }
}
