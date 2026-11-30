package org.ko6lvm.agyremote.shared.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ModalDrawerSheet
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDrawerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import org.ko6lvm.agyremote.shared.defaultDeviceName
import org.ko6lvm.agyremote.shared.model.NormalizedBlock
import org.ko6lvm.agyremote.shared.model.PendingPermission
import org.ko6lvm.agyremote.shared.model.SessionSummary
import org.ko6lvm.agyremote.shared.model.TurnMessage
import org.ko6lvm.agyremote.shared.net.WsConnectionState
import org.ko6lvm.agyremote.shared.state.AgyAppState
import org.ko6lvm.agyremote.shared.state.AgyAppStore
import org.ko6lvm.agyremote.shared.state.ProviderFilter
import org.ko6lvm.agyremote.shared.ui.theme.AgyTheme
import org.ko6lvm.agyremote.shared.ui.theme.LocalAgyPalette

@Composable
fun AgyRemoteApp(
    store: AgyAppStore = remember { AgyAppStore() },
) {
    AgyTheme {
        val state by store.state.collectAsState()
        Surface(
            modifier = Modifier.fillMaxSize(),
            color = LocalAgyPalette.current.bgCanvas,
        ) {
            if (!state.authenticated) {
                ConnectScreen(
                    initialUrl = state.baseUrl,
                    connecting = state.connecting,
                    errorMessage = state.errorMessage,
                    onConnect = { url, password, deviceName ->
                        store.login(url, password, deviceName)
                    },
                )
            } else {
                WorkspaceShell(
                    state = state,
                    onSelectSession = store::selectSession,
                    onSetFilter = store::setProviderFilter,
                    onRefreshSessions = store::refreshSessions,
                    onSendPrompt = store::sendPrompt,
                    onCancelTurn = store::cancelActiveTurn,
                    onRespondPermission = store::respondPermission,
                    onLogout = store::logout,
                )
            }
        }
    }
}

@Composable
private fun ConnectScreen(
    initialUrl: String,
    connecting: Boolean,
    errorMessage: String?,
    onConnect: (String, String, String) -> Unit,
) {
    val palette = LocalAgyPalette.current
    var serverUrl by remember(initialUrl) { mutableStateOf(initialUrl) }
    var password by remember { mutableStateOf("") }
    var deviceName by remember { mutableStateOf(defaultDeviceName()) }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(palette.bgCanvas)
            .padding(24.dp),
        contentAlignment = Alignment.Center,
    ) {
        Surface(
            modifier = Modifier.widthIn(max = 420.dp).fillMaxWidth(),
            color = palette.bgSurface,
            shape = RoundedCornerShape(14.dp),
            border = BorderStroke(1.dp, palette.border),
        ) {
            Column(
                modifier = Modifier.padding(24.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                Text(
                    text = "AgyRemote",
                    fontSize = 22.sp,
                    fontWeight = FontWeight.Medium,
                    color = palette.textPrimary,
                )
                Text(
                    text = "Connect to your AgyRemote host (e.g. agy.ko6lvm.org)",
                    fontSize = 13.sp,
                    color = palette.textSecondary,
                )

                OutlinedTextField(
                    value = serverUrl,
                    onValueChange = { serverUrl = it },
                    label = { Text("Server URL") },
                    placeholder = { Text("agy.ko6lvm.org") },
                    singleLine = true,
                    enabled = !connecting,
                    modifier = Modifier.fillMaxWidth(),
                )

                OutlinedTextField(
                    value = password,
                    onValueChange = { password = it },
                    label = { Text("Password") },
                    singleLine = true,
                    enabled = !connecting,
                    visualTransformation = PasswordVisualTransformation(),
                    modifier = Modifier.fillMaxWidth(),
                )

                OutlinedTextField(
                    value = deviceName,
                    onValueChange = { deviceName = it },
                    label = { Text("Device label") },
                    singleLine = true,
                    enabled = !connecting,
                    modifier = Modifier.fillMaxWidth(),
                )

                if (!errorMessage.isNullOrBlank()) {
                    Text(
                        text = errorMessage,
                        color = palette.red,
                        fontSize = 13.sp,
                    )
                }

                Button(
                    onClick = { onConnect(serverUrl, password, deviceName) },
                    enabled = !connecting && serverUrl.isNotBlank() && password.isNotBlank(),
                    colors = ButtonDefaults.buttonColors(containerColor = palette.accent),
                    shape = RoundedCornerShape(10.dp),
                    modifier = Modifier.fillMaxWidth().height(44.dp),
                ) {
                    if (connecting) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(18.dp),
                            strokeWidth = 2.dp,
                            color = palette.bgSurface,
                        )
                    } else {
                        Text("Sign in", fontWeight = FontWeight.Medium)
                    }
                }
            }
        }
    }
}

@Composable
private fun WorkspaceShell(
    state: AgyAppState,
    onSelectSession: (String) -> Unit,
    onSetFilter: (ProviderFilter) -> Unit,
    onRefreshSessions: () -> Unit,
    onSendPrompt: (String) -> Unit,
    onCancelTurn: () -> Unit,
    onRespondPermission: (String, String?, Boolean) -> Unit,
    onLogout: () -> Unit,
) {
    val palette = LocalAgyPalette.current
    BoxWithConstraints(modifier = Modifier.fillMaxSize()) {
        val isCompact = maxWidth < 780.dp
        if (isCompact) {
            val drawerState = rememberDrawerState(DrawerValue.Closed)
            val scope = rememberCoroutineScope()
            ModalNavigationDrawer(
                drawerState = drawerState,
                drawerContent = {
                    ModalDrawerSheet(
                        modifier = Modifier.width(300.dp),
                        drawerContainerColor = palette.bgSidebar,
                    ) {
                        SidebarContent(
                            state = state,
                            onSelectSession = { sid ->
                                onSelectSession(sid)
                                scope.launch { drawerState.close() }
                            },
                            onSetFilter = onSetFilter,
                            onRefreshSessions = onRefreshSessions,
                            onLogout = onLogout,
                        )
                    }
                },
            ) {
                ChatPane(
                    state = state,
                    showMenuButton = true,
                    onOpenMenu = { scope.launch { drawerState.open() } },
                    onSendPrompt = onSendPrompt,
                    onCancelTurn = onCancelTurn,
                    onRespondPermission = onRespondPermission,
                )
            }
        } else {
            Row(modifier = Modifier.fillMaxSize()) {
                Box(
                    modifier = Modifier
                        .width(272.dp)
                        .fillMaxHeight()
                        .background(palette.bgSidebar)
                        .border(width = 1.dp, color = palette.borderSubtle),
                ) {
                    SidebarContent(
                        state = state,
                        onSelectSession = onSelectSession,
                        onSetFilter = onSetFilter,
                        onRefreshSessions = onRefreshSessions,
                        onLogout = onLogout,
                    )
                }
                Box(modifier = Modifier.weight(1f).fillMaxHeight()) {
                    ChatPane(
                        state = state,
                        showMenuButton = false,
                        onOpenMenu = {},
                        onSendPrompt = onSendPrompt,
                        onCancelTurn = onCancelTurn,
                        onRespondPermission = onRespondPermission,
                    )
                }
            }
        }
    }
}

@Composable
private fun SidebarContent(
    state: AgyAppState,
    onSelectSession: (String) -> Unit,
    onSetFilter: (ProviderFilter) -> Unit,
    onRefreshSessions: () -> Unit,
    onLogout: () -> Unit,
) {
    val palette = LocalAgyPalette.current
    Column(modifier = Modifier.fillMaxSize().padding(12.dp)) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Text(
                text = "AgyRemote",
                fontSize = 16.sp,
                fontWeight = FontWeight.Medium,
                color = palette.textPrimary,
            )
            TextButton(onClick = onRefreshSessions) {
                Text("Refresh", fontSize = 12.sp, color = palette.textSecondary)
            }
        }

        Row(
            modifier = Modifier.fillMaxWidth().padding(vertical = 6.dp),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            ProviderFilter.entries.forEach { filter ->
                val active = state.providerFilter == filter
                Surface(
                    shape = RoundedCornerShape(8.dp),
                    color = if (active) palette.bgSurface else palette.bgSidebar,
                    border = BorderStroke(1.dp, if (active) palette.border else palette.borderSubtle),
                    modifier = Modifier.clickable { onSetFilter(filter) },
                ) {
                    Text(
                        text = when (filter) {
                            ProviderFilter.All -> "All"
                            ProviderFilter.Agy -> "Agy"
                            ProviderFilter.OpenCode -> "OpenCode"
                        },
                        fontSize = 12.sp,
                        fontWeight = if (active) FontWeight.Medium else FontWeight.Normal,
                        color = if (active) palette.textPrimary else palette.textSecondary,
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp),
                    )
                }
            }
        }

        HorizontalDivider(color = palette.borderSubtle)

        LazyColumn(
            modifier = Modifier.weight(1f).fillMaxWidth(),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            state.groupedSessions.forEach { (projectName, projectSessions) ->
                item(key = "hdr-$projectName") {
                    Text(
                        text = projectName,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Medium,
                        color = palette.textMuted,
                        modifier = Modifier.padding(top = 10.dp, bottom = 4.dp, start = 6.dp),
                    )
                }
                items(projectSessions, key = { it.sessionId }) { session ->
                    SessionRow(
                        session = session,
                        selected = session.sessionId == state.activeSessionId,
                        onClick = { onSelectSession(session.sessionId) },
                    )
                }
            }
        }

        HorizontalDivider(color = palette.borderSubtle)
        Spacer(Modifier.height(8.dp))

        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Column(modifier = Modifier.weight(1f)) {
                val wsLabel = when (state.wsState) {
                    WsConnectionState.Connected -> "Connected"
                    WsConnectionState.Connecting -> "Reconnecting..."
                    WsConnectionState.Disconnected -> "Offline"
                }
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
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
                    Text(wsLabel, fontSize = 12.sp, color = palette.textSecondary)
                }
                val ver = state.serverInfo?.version.orEmpty()
                if (ver.isNotBlank()) {
                    Text(
                        text = "server v$ver",
                        fontSize = 11.sp,
                        fontFamily = FontFamily.Monospace,
                        color = palette.textMuted,
                    )
                }
            }
            TextButton(onClick = onLogout) {
                Text("Sign out", fontSize = 12.sp, color = palette.textSecondary)
            }
        }
    }
}

@Composable
private fun SessionRow(
    session: SessionSummary,
    selected: Boolean,
    onClick: () -> Unit,
) {
    val palette = LocalAgyPalette.current
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(8.dp))
            .background(if (selected) palette.bgSurfaceHover else palette.bgSidebar)
            .clickable(onClick = onClick)
            .padding(horizontal = 8.dp, vertical = 7.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = session.displayTitle,
                fontSize = 13.sp,
                fontWeight = if (selected) FontWeight.Medium else FontWeight.Normal,
                color = palette.textPrimary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (session.provider == "opencode") {
                Text(
                    text = "opencode",
                    fontSize = 11.sp,
                    fontFamily = FontFamily.Monospace,
                    color = palette.textMuted,
                )
            }
        }
        if (session.busy) {
            Box(
                modifier = Modifier
                    .size(7.dp)
                    .clip(CircleShape)
                    .background(palette.green),
            )
        }
    }
}

@Composable
private fun ChatPane(
    state: AgyAppState,
    showMenuButton: Boolean,
    onOpenMenu: () -> Unit,
    onSendPrompt: (String) -> Unit,
    onCancelTurn: () -> Unit,
    onRespondPermission: (String, String?, Boolean) -> Unit,
) {
    val palette = LocalAgyPalette.current
    var draft by remember { mutableStateOf("") }
    val active = state.activeSession

    Column(modifier = Modifier.fillMaxSize().background(palette.bgCanvas)) {
        // Topbar
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 14.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            if (showMenuButton) {
                OutlinedButton(
                    onClick = onOpenMenu,
                    border = BorderStroke(1.dp, palette.border),
                    shape = RoundedCornerShape(8.dp),
                ) {
                    Text("Chats", fontSize = 12.sp, color = palette.textPrimary)
                }
            }
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = active?.displayTitle ?: "Select a conversation",
                    fontSize = 15.sp,
                    fontWeight = FontWeight.Medium,
                    color = palette.textPrimary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                if (active != null) {
                    Text(
                        text = active.displayProject,
                        fontSize = 12.sp,
                        color = palette.textSecondary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
            if (active?.busy == true) {
                OutlinedButton(
                    onClick = onCancelTurn,
                    border = BorderStroke(1.dp, palette.red),
                    shape = RoundedCornerShape(8.dp),
                ) {
                    Text("Stop", fontSize = 12.sp, color = palette.red)
                }
            }
        }
        HorizontalDivider(color = palette.borderSubtle)

        // Pending permission cards
        state.pendingPermissions.forEach { perm ->
            PermissionBanner(perm = perm, onDecide = onRespondPermission)
        }

        if (!state.errorMessage.isNullOrBlank()) {
            Text(
                text = state.errorMessage,
                color = palette.red,
                fontSize = 12.sp,
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp),
            )
        }

        // Message stream
        Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
            if (state.loadingHistory) {
                CircularProgressIndicator(
                    modifier = Modifier.align(Alignment.Center).size(24.dp),
                    strokeWidth = 2.dp,
                    color = palette.accent,
                )
            } else if (active == null) {
                Text(
                    text = "Choose a chat from the sidebar to inspect or continue.",
                    fontSize = 13.sp,
                    color = palette.textMuted,
                    modifier = Modifier.align(Alignment.Center).padding(24.dp),
                )
            } else {
                LazyColumn(
                    modifier = Modifier.fillMaxSize().padding(horizontal = 16.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    item { Spacer(Modifier.height(6.dp)) }
                    items(state.activeMessages, key = { it.id.ifBlank { it.hashCode().toString() } }) { msg ->
                        MessageItem(msg)
                    }
                    item { Spacer(Modifier.height(8.dp)) }
                }
            }
        }

        // Composer
        if (active != null) {
            HorizontalDivider(color = palette.borderSubtle)
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(palette.bgCanvas)
                    .padding(12.dp),
                verticalAlignment = Alignment.Bottom,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                OutlinedTextField(
                    value = draft,
                    onValueChange = { draft = it },
                    placeholder = { Text("Message AgyRemote...", fontSize = 14.sp) },
                    modifier = Modifier.weight(1f),
                    maxLines = 6,
                )
                Button(
                    onClick = {
                        val toSend = draft
                        draft = ""
                        onSendPrompt(toSend)
                    },
                    enabled = draft.isNotBlank() && !state.sendingPrompt,
                    colors = ButtonDefaults.buttonColors(containerColor = palette.accent),
                    shape = RoundedCornerShape(10.dp),
                ) {
                    Text("Send", fontWeight = FontWeight.Medium)
                }
            }
        }
    }
}

@Composable
private fun PermissionBanner(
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
            if (perm.description.isNotBlank()) {
                Text(perm.description, fontSize = 12.sp, color = palette.textSecondary)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                perm.options.forEach { opt ->
                    OutlinedButton(
                        onClick = { onDecide(perm.requestId, opt.optionId, false) },
                        border = BorderStroke(1.dp, palette.border),
                    ) {
                        Text(opt.name.ifBlank { opt.optionId }, fontSize = 12.sp, color = palette.textPrimary)
                    }
                }
                OutlinedButton(
                    onClick = { onDecide(perm.requestId, null, true) },
                    border = BorderStroke(1.dp, palette.red),
                ) {
                    Text("Deny", fontSize = 12.sp, color = palette.red)
                }
            }
        }
    }
}

@Composable
private fun MessageItem(message: TurnMessage) {
    val palette = LocalAgyPalette.current
    if (message.role == "user") {
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
            Surface(
                color = palette.bgUserBubble,
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier.widthIn(max = 640.dp),
            ) {
                Text(
                    text = message.text.trim(),
                    fontSize = 14.sp,
                    color = palette.textPrimary,
                    modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
                )
            }
        }
    } else {
        Column(
            modifier = Modifier.fillMaxWidth().widthIn(max = 780.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            if (message.blocks.isNotEmpty()) {
                message.blocks.forEach { block ->
                    NormalizedBlockView(block)
                }
            } else if (message.text.isNotBlank()) {
                Text(
                    text = message.text.trim(),
                    fontSize = 14.sp,
                    color = palette.textPrimary,
                )
            }
        }
    }
}

@Composable
private fun NormalizedBlockView(block: NormalizedBlock) {
    val palette = LocalAgyPalette.current
    when (block.type) {
        "prose" -> {
            val content = block.text.trim()
            if (content.isNotEmpty()) {
                Text(
                    text = content,
                    fontSize = 14.sp,
                    color = palette.textPrimary,
                )
            }
        }

        "thinking" -> {
            var expanded by remember(block.id) { mutableStateOf(false) }
            Column(modifier = Modifier.fillMaxWidth()) {
                Text(
                    text = if (expanded) "Hide thought process" else "Thought process",
                    fontSize = 12.sp,
                    color = palette.textMuted,
                    modifier = Modifier.clickable { expanded = !expanded }.padding(vertical = 2.dp),
                )
                if (expanded) {
                    Text(
                        text = block.text.trim(),
                        fontSize = 12.sp,
                        color = palette.textSecondary,
                        modifier = Modifier.padding(start = 10.dp, top = 4.dp),
                    )
                }
            }
        }

        "plan_mode" -> {
            val borderColor = when (block.status) {
                "pending", "in_progress" -> palette.amber
                "failed", "error" -> palette.red
                else -> palette.green
            }
            Surface(
                color = palette.bgSurface,
                shape = RoundedCornerShape(10.dp),
                border = BorderStroke(1.dp, borderColor),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(
                        text = block.title.ifBlank {
                            if (block.action == "enter") "Entered plan mode" else "Exited plan mode"
                        },
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Medium,
                        color = borderColor,
                    )
                    if (block.body.isNotBlank()) {
                        Text(
                            text = block.body.trim(),
                            fontSize = 13.sp,
                            color = palette.textPrimary,
                        )
                    }
                }
            }
        }

        "provider_switch" -> {
            Text(
                text = "Switched ${block.fromProvider} → ${block.toProvider}",
                fontSize = 12.sp,
                color = palette.textMuted,
                modifier = Modifier.padding(vertical = 4.dp),
            )
        }

        else -> {
            val label = block.title.ifBlank {
                block.command.ifBlank {
                    block.path.ifBlank { block.name.ifBlank { block.type } }
                }
            }
            Text(
                text = label,
                fontSize = 12.sp,
                fontFamily = FontFamily.Monospace,
                color = palette.textSecondary,
            )
        }
    }
}
