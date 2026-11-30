package org.ko6lvm.agyremote.shared.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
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
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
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
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import org.ko6lvm.agyremote.shared.createBiometricAuthHelper
import org.ko6lvm.agyremote.shared.defaultDeviceName
import org.ko6lvm.agyremote.shared.model.PersistedHostProfile
import org.ko6lvm.agyremote.shared.model.SessionSummary
import org.ko6lvm.agyremote.shared.net.WsConnectionState
import org.ko6lvm.agyremote.shared.state.AgyAppState
import org.ko6lvm.agyremote.shared.state.AgyAppStore
import org.ko6lvm.agyremote.shared.state.InspectorTab
import org.ko6lvm.agyremote.shared.state.ProviderFilter
import org.ko6lvm.agyremote.shared.ui.theme.AgyTheme
import org.ko6lvm.agyremote.shared.ui.theme.LocalAgyPalette

@Composable
fun AgyRemoteApp(
    store: AgyAppStore = remember { AgyAppStore() },
) {
    AgyTheme {
        val state by store.state.collectAsState()
        val biometricHelper = remember { createBiometricAuthHelper() }
        val searchFocusRequester = remember { FocusRequester() }
        var showNewChatDialog by remember { mutableStateOf(false) }
        var showSidebarDesktop by remember { mutableStateOf(true) }

        Surface(
            modifier = Modifier
                .fillMaxSize()
                .onPreviewKeyEvent { evt ->
                    if (evt.type == KeyEventType.KeyDown && (evt.isCtrlPressed || evt.isMetaPressed)) {
                        when (evt.key) {
                            Key.K -> {
                                showSidebarDesktop = true
                                runCatching { searchFocusRequester.requestFocus() }
                                true
                            }
                            Key.B -> {
                                showSidebarDesktop = !showSidebarDesktop
                                true
                            }
                            Key.I -> {
                                store.toggleInspector()
                                true
                            }
                            Key.N -> {
                                if (state.authenticated) {
                                    showNewChatDialog = true
                                    true
                                } else false
                            }
                            else -> false
                        }
                    } else {
                        false
                    }
                },
            color = LocalAgyPalette.current.bgCanvas,
        ) {
            when {
                state.biometricLocked -> {
                    BiometricUnlockScreen(
                        baseUrl = state.baseUrl,
                        onUnlock = {
                            biometricHelper.authenticate(
                                title = "Unlock AgyRemote",
                                subtitle = "Authenticate to access saved session for ${state.baseUrl}",
                            ) { success ->
                                if (success) store.unlockAfterBiometric()
                            }
                        },
                        onUsePassword = { store.logout() },
                    )
                }

                !state.authenticated -> {
                    ConnectScreen(
                        initialUrl = state.baseUrl,
                        savedProfiles = state.savedProfiles,
                        connecting = state.connecting,
                        errorMessage = state.errorMessage,
                        onConnect = { url, password, deviceName, headers ->
                            store.login(url, password, deviceName, headers)
                        },
                        onSwitchProfile = store::switchToProfile,
                        onRemoveProfile = store::removeSavedProfile,
                    )
                }

                else -> {
                    WorkspaceShell(
                        state = state,
                        store = store,
                        biometricAvailable = biometricHelper.isAvailable(),
                        showSidebarDesktop = showSidebarDesktop,
                        onToggleSidebarDesktop = { showSidebarDesktop = !showSidebarDesktop },
                        searchFocusRequester = searchFocusRequester,
                        onOpenNewChat = { showNewChatDialog = true },
                    )
                }
            }

            if (showNewChatDialog && state.authenticated) {
                NewChatDialog(
                    projects = state.projects,
                    workspaces = state.workspaces,
                    onCreate = { prov, cwd -> store.createNewSession(provider = prov, cwd = cwd) },
                    onDismiss = { showNewChatDialog = false },
                )
            }
        }
    }
}

@Composable
private fun BiometricUnlockScreen(
    baseUrl: String,
    onUnlock: () -> Unit,
    onUsePassword: () -> Unit,
) {
    val palette = LocalAgyPalette.current
    LaunchedEffect(Unit) { onUnlock() }
    Box(
        modifier = Modifier.fillMaxSize().background(palette.bgCanvas).padding(24.dp),
        contentAlignment = Alignment.Center,
    ) {
        Surface(
            modifier = Modifier.widthIn(max = 380.dp).fillMaxWidth(),
            color = palette.bgSurface,
            shape = RoundedCornerShape(14.dp),
            border = BorderStroke(1.dp, palette.border),
        ) {
            Column(
                modifier = Modifier.padding(24.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Text("AgyRemote Locked", fontSize = 18.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
                Text("Saved session for $baseUrl is protected by device biometrics.", fontSize = 13.sp, color = palette.textSecondary)
                Button(
                    onClick = onUnlock,
                    colors = ButtonDefaults.buttonColors(containerColor = palette.accent),
                    shape = RoundedCornerShape(10.dp),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text("Unlock with Biometrics", fontWeight = FontWeight.Medium)
                }
                TextButton(onClick = onUsePassword, modifier = Modifier.fillMaxWidth()) {
                    Text("Sign in with password instead", color = palette.textSecondary)
                }
            }
        }
    }
}

@Composable
private fun ConnectScreen(
    initialUrl: String,
    savedProfiles: List<PersistedHostProfile>,
    connecting: Boolean,
    errorMessage: String?,
    onConnect: (String, String, String, Map<String, String>) -> Unit,
    onSwitchProfile: (PersistedHostProfile) -> Unit,
    onRemoveProfile: (String) -> Unit,
) {
    val palette = LocalAgyPalette.current
    var serverUrl by remember(initialUrl) { mutableStateOf(initialUrl) }
    var password by remember { mutableStateOf("") }
    var deviceName by remember { mutableStateOf(defaultDeviceName()) }
    var showHeaders by remember { mutableStateOf(false) }
    var extraHeadersText by remember { mutableStateOf("") }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(palette.bgCanvas)
            .padding(24.dp),
        contentAlignment = Alignment.Center,
    ) {
        Surface(
            modifier = Modifier.widthIn(max = 440.dp).fillMaxWidth(),
            color = palette.bgSurface,
            shape = RoundedCornerShape(14.dp),
            border = BorderStroke(1.dp, palette.border),
        ) {
            Column(
                modifier = Modifier.padding(24.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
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

                if (savedProfiles.isNotEmpty()) {
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text("Saved hosts", fontSize = 12.sp, color = palette.textMuted)
                        savedProfiles.forEach { prof ->
                            Surface(
                                color = palette.bgCanvas,
                                shape = RoundedCornerShape(8.dp),
                                border = BorderStroke(1.dp, palette.borderSubtle),
                                modifier = Modifier.fillMaxWidth().clickable(enabled = !connecting) {
                                    if (prof.token.isNotBlank()) onSwitchProfile(prof)
                                    else serverUrl = prof.baseUrl
                                },
                            ) {
                                Row(
                                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                ) {
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(prof.label.ifBlank { prof.baseUrl }, fontSize = 13.sp, color = palette.textPrimary)
                                        Text(
                                            text = if (prof.token.isNotBlank()) "Tap to reconnect" else "Password required",
                                            fontSize = 11.sp,
                                            color = if (prof.token.isNotBlank()) palette.green else palette.textMuted,
                                        )
                                    }
                                    Text(
                                        text = "×",
                                        fontSize = 14.sp,
                                        color = palette.textMuted,
                                        modifier = Modifier.clickable { onRemoveProfile(prof.baseUrl) }.padding(4.dp),
                                    )
                                }
                            }
                        }
                    }
                }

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

                Text(
                    text = if (showHeaders) "▾ Hide proxy headers" else "▸ Proxy / custom headers (optional)",
                    fontSize = 12.sp,
                    color = palette.textMuted,
                    modifier = Modifier.clickable { showHeaders = !showHeaders },
                )
                if (showHeaders) {
                    OutlinedTextField(
                        value = extraHeadersText,
                        onValueChange = { extraHeadersText = it },
                        placeholder = { Text("Header-Name: value (one per line)", fontSize = 12.sp) },
                        modifier = Modifier.fillMaxWidth(),
                        maxLines = 4,
                    )
                }

                if (!errorMessage.isNullOrBlank()) {
                    Text(
                        text = errorMessage,
                        color = palette.red,
                        fontSize = 13.sp,
                    )
                }

                Button(
                    onClick = {
                        val parsedHeaders = extraHeadersText
                            .lines()
                            .mapNotNull { line ->
                                val idx = line.indexOf(':')
                                if (idx > 0) line.substring(0, idx).trim() to line.substring(idx + 1).trim() else null
                            }
                            .toMap()
                        onConnect(serverUrl, password, deviceName, parsedHeaders)
                    },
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
    store: AgyAppStore,
    biometricAvailable: Boolean,
    showSidebarDesktop: Boolean,
    onToggleSidebarDesktop: () -> Unit,
    searchFocusRequester: FocusRequester,
    onOpenNewChat: () -> Unit,
) {
    val palette = LocalAgyPalette.current
    var renamingSession by remember { mutableStateOf<SessionSummary?>(null) }
    var deletingSession by remember { mutableStateOf<SessionSummary?>(null) }
    var showModelPicker by remember { mutableStateOf(false) }
    var showHandoffPreview by remember { mutableStateOf(false) }
    var sidebarWidthDp by remember { mutableFloatStateOf(272f) }
    var inspectorWidthDp by remember { mutableFloatStateOf(400f) }
    val density = LocalDensity.current

    BoxWithConstraints(modifier = Modifier.fillMaxSize()) {
        val isCompact = maxWidth < 780.dp
        if (isCompact) {
            val drawerState = rememberDrawerState(DrawerValue.Closed)
            val scope = rememberCoroutineScope()
            ModalNavigationDrawer(
                drawerState = drawerState,
                drawerContent = {
                    ModalDrawerSheet(
                        modifier = Modifier.width(304.dp),
                        drawerContainerColor = palette.bgSidebar,
                    ) {
                        SidebarContent(
                            state = state,
                            biometricAvailable = biometricAvailable,
                            searchFocusRequester = searchFocusRequester,
                            onSelectSession = { sid ->
                                store.selectSession(sid)
                                scope.launch { drawerState.close() }
                            },
                            onSetFilter = store::setProviderFilter,
                            onSearchChange = store::setSessionSearchQuery,
                            onToggleShowArchived = { store.setShowArchived(!state.showArchived) },
                            onRefreshSessions = store::refreshSessions,
                            onNewChat = {
                                scope.launch { drawerState.close() }
                                onOpenNewChat()
                            },
                            onRenameSession = { renamingSession = it },
                            onToggleArchiveSession = { s -> store.setSessionArchived(s.sessionId, !s.archived) },
                            onDeleteSession = { deletingSession = it },
                            onToggleBiometric = store::setBiometricLockEnabled,
                            onToggleKeepAlive = store::setBackgroundKeepAliveEnabled,
                            onLogout = store::logout,
                        )
                    }
                },
            ) {
                if (state.inspector.visible) {
                    InspectorPanel(
                        state = state,
                        terminalBuffer = store.terminalBuffer,
                        onSelectTab = store::selectInspectorTab,
                        onClose = { store.toggleInspector(false) },
                        onRefreshEnvironment = store::refreshEnvironment,
                        onSyncQuota = { store.refreshQuota(sync = true) },
                        onRefreshChanges = store::refreshChanges,
                        onRefreshFileTree = store::refreshFileTree,
                        onOpenFile = store::openWorkspaceFile,
                        onCloseFile = store::closeWorkspaceFile,
                        onRefreshSwarm = store::refreshSwarm,
                        onTerminalInput = store::sendTerminalInput,
                        onTerminalSignal = store::sendTerminalSignal,
                        onTerminalClear = store::clearTerminal,
                        onTerminalRestart = store::restartTerminal,
                        onRefreshListeners = store::refreshBrowserListeners,
                        onSelectBrowserPort = store::selectBrowserPort,
                    )
                } else {
                    ChatPane(
                        state = state,
                        showMenuButton = true,
                        onOpenMenu = { scope.launch { drawerState.open() } },
                        onToggleInspector = { store.toggleInspector() },
                        onLoadEarlier = store::loadEarlierMessages,
                        onOpenFileInInspector = { path ->
                            store.selectInspectorTab(InspectorTab.Files)
                            store.openWorkspaceFile(path, if (path.startsWith("artifacts/")) "artifacts" else "workspace")
                        },
                        onDraftChange = store::updateDraftText,
                        onAddAttachment = store::addAttachment,
                        onRemoveAttachment = store::removeAttachment,
                        onSendPrompt = { queue -> store.sendPrompt(queueIfBusy = queue) },
                        onCancelTurn = store::cancelActiveTurn,
                        onProceed = store::proceedWithExecutor,
                        onOpenModelPicker = { showModelPicker = true },
                        onStageSwitchProvider = {
                            val active = state.activeSession ?: return@ChatPane
                            val target = if (active.provider == "opencode") "agy" else "opencode"
                            store.stageHandoff(targetProvider = target)
                        },
                        onOpenHandoffPreview = { showHandoffPreview = true },
                        onClearHandoff = store::clearStagedHandoff,
                        onSendQueuedNow = store::sendQueuedNow,
                        onRemoveQueued = store::removeQueued,
                        onClearQueued = store::clearQueued,
                        onRespondPermission = store::respondPermission,
                        onRespondQuestion = store::respondQuestion,
                    )
                }
            }
        } else {
            // Desktop / Tablet 3-pane resizable split layout
            Row(modifier = Modifier.fillMaxSize()) {
                if (showSidebarDesktop) {
                    Box(
                        modifier = Modifier
                            .width(sidebarWidthDp.dp)
                            .fillMaxHeight()
                            .background(palette.bgSidebar),
                    ) {
                        SidebarContent(
                            state = state,
                            biometricAvailable = biometricAvailable,
                            searchFocusRequester = searchFocusRequester,
                            onSelectSession = store::selectSession,
                            onSetFilter = store::setProviderFilter,
                            onSearchChange = store::setSessionSearchQuery,
                            onToggleShowArchived = { store.setShowArchived(!state.showArchived) },
                            onRefreshSessions = store::refreshSessions,
                            onNewChat = onOpenNewChat,
                            onRenameSession = { renamingSession = it },
                            onToggleArchiveSession = { s -> store.setSessionArchived(s.sessionId, !s.archived) },
                            onDeleteSession = { deletingSession = it },
                            onToggleBiometric = store::setBiometricLockEnabled,
                            onToggleKeepAlive = store::setBackgroundKeepAliveEnabled,
                            onLogout = store::logout,
                        )
                    }
                    // Resizable sidebar divider
                    Box(
                        modifier = Modifier
                            .width(4.dp)
                            .fillMaxHeight()
                            .background(palette.borderSubtle)
                            .pointerInput(Unit) {
                                detectHorizontalDragGestures { _, dragAmount ->
                                    val deltaDp = with(density) { dragAmount.toDp().value }
                                    sidebarWidthDp = (sidebarWidthDp + deltaDp).coerceIn(220f, 420f)
                                }
                            },
                    )
                }

                Box(modifier = Modifier.weight(1f).fillMaxHeight()) {
                    ChatPane(
                        state = state,
                        showMenuButton = !showSidebarDesktop,
                        onOpenMenu = onToggleSidebarDesktop,
                        onToggleInspector = { store.toggleInspector() },
                        onLoadEarlier = store::loadEarlierMessages,
                        onOpenFileInInspector = { path ->
                            store.selectInspectorTab(InspectorTab.Files)
                            store.openWorkspaceFile(path, if (path.startsWith("artifacts/")) "artifacts" else "workspace")
                        },
                        onDraftChange = store::updateDraftText,
                        onAddAttachment = store::addAttachment,
                        onRemoveAttachment = store::removeAttachment,
                        onSendPrompt = { queue -> store.sendPrompt(queueIfBusy = queue) },
                        onCancelTurn = store::cancelActiveTurn,
                        onProceed = store::proceedWithExecutor,
                        onOpenModelPicker = { showModelPicker = true },
                        onStageSwitchProvider = {
                            val active = state.activeSession ?: return@ChatPane
                            val target = if (active.provider == "opencode") "agy" else "opencode"
                            store.stageHandoff(targetProvider = target)
                        },
                        onOpenHandoffPreview = { showHandoffPreview = true },
                        onClearHandoff = store::clearStagedHandoff,
                        onSendQueuedNow = store::sendQueuedNow,
                        onRemoveQueued = store::removeQueued,
                        onClearQueued = store::clearQueued,
                        onRespondPermission = store::respondPermission,
                        onRespondQuestion = store::respondQuestion,
                    )
                }

                if (state.inspector.visible) {
                    // Resizable inspector divider
                    Box(
                        modifier = Modifier
                            .width(4.dp)
                            .fillMaxHeight()
                            .background(palette.borderSubtle)
                            .pointerInput(Unit) {
                                detectHorizontalDragGestures { _, dragAmount ->
                                    val deltaDp = with(density) { dragAmount.toDp().value }
                                    inspectorWidthDp = (inspectorWidthDp - deltaDp).coerceIn(300f, 680f)
                                }
                            },
                    )
                    Box(
                        modifier = Modifier
                            .width(inspectorWidthDp.dp)
                            .fillMaxHeight(),
                    ) {
                        InspectorPanel(
                            state = state,
                            terminalBuffer = store.terminalBuffer,
                            onSelectTab = store::selectInspectorTab,
                            onClose = { store.toggleInspector(false) },
                            onRefreshEnvironment = store::refreshEnvironment,
                            onSyncQuota = { store.refreshQuota(sync = true) },
                            onRefreshChanges = store::refreshChanges,
                            onRefreshFileTree = store::refreshFileTree,
                            onOpenFile = store::openWorkspaceFile,
                            onCloseFile = store::closeWorkspaceFile,
                            onRefreshSwarm = store::refreshSwarm,
                            onTerminalInput = store::sendTerminalInput,
                            onTerminalSignal = store::sendTerminalSignal,
                            onTerminalClear = store::clearTerminal,
                            onTerminalRestart = store::restartTerminal,
                            onRefreshListeners = store::refreshBrowserListeners,
                            onSelectBrowserPort = store::selectBrowserPort,
                        )
                    }
                }
            }
        }
    }

    // Dialogs
    renamingSession?.let { target ->
        RenameSessionDialog(
            session = target,
            onRename = { newTitle -> store.renameSession(target.sessionId, newTitle) },
            onDismiss = { renamingSession = null },
        )
    }

    deletingSession?.let { target ->
        AlertDialog(
            onDismissRequest = { deletingSession = null },
            containerColor = palette.bgSurface,
            title = { Text("Delete chat?", fontSize = 15.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary) },
            text = { Text("Permanently delete \"${target.displayTitle}\"?", fontSize = 13.sp, color = palette.textSecondary) },
            confirmButton = {
                Button(
                    onClick = {
                        store.deleteSession(target.sessionId, target.provider)
                        deletingSession = null
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = palette.red),
                ) { Text("Delete") }
            },
            dismissButton = {
                TextButton(onClick = { deletingSession = null }) { Text("Cancel", color = palette.textSecondary) }
            },
        )
    }

    if (showModelPicker) {
        val active = state.activeSession
        if (active != null) {
            ModelPickerDialog(
                provider = active.provider,
                configOptions = state.activeConfigOptions,
                modelState = state.activeModelState,
                catalog = state.providerCatalogs[active.provider],
                pinnedOpenCodeModels = state.pinnedOpenCodeModels,
                onDismiss = { showModelPicker = false },
                onSelectConfigOption = store::setConfigOption,
                onSaveModelState = store::setModelState,
                onTogglePinOpenCode = store::togglePinnedOpenCodeModel,
                onRequestCatalog = store::loadProviderCatalog,
            )
        }
    }

    if (showHandoffPreview) {
        state.stagedHandoff?.let { staged ->
            HandoffPreviewDialog(
                staged = staged,
                onChangeMode = store::updateHandoffMode,
                onSaveBrief = store::updateHandoffBriefMarkdown,
                onDismiss = { showHandoffPreview = false },
            )
        }
    }
}

@Composable
private fun SidebarContent(
    state: AgyAppState,
    biometricAvailable: Boolean,
    searchFocusRequester: FocusRequester,
    onSelectSession: (String) -> Unit,
    onSetFilter: (ProviderFilter) -> Unit,
    onSearchChange: (String) -> Unit,
    onToggleShowArchived: () -> Unit,
    onRefreshSessions: () -> Unit,
    onNewChat: () -> Unit,
    onRenameSession: (SessionSummary) -> Unit,
    onToggleArchiveSession: (SessionSummary) -> Unit,
    onDeleteSession: (SessionSummary) -> Unit,
    onToggleBiometric: (Boolean) -> Unit,
    onToggleKeepAlive: (Boolean) -> Unit,
    onLogout: () -> Unit,
) {
    val palette = LocalAgyPalette.current
    Column(modifier = Modifier.fillMaxSize().padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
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
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                Surface(
                    color = palette.accent,
                    shape = RoundedCornerShape(7.dp),
                    modifier = Modifier.clickable(onClick = onNewChat),
                ) {
                    Text(
                        text = "+ New",
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Medium,
                        color = palette.bgSurface,
                        modifier = Modifier.padding(horizontal = 9.dp, vertical = 4.dp),
                    )
                }
                TextButton(onClick = onRefreshSessions) {
                    Text("↻", fontSize = 14.sp, color = palette.textSecondary)
                }
            }
        }

        // Search box
        OutlinedTextField(
            value = state.sessionSearchQuery,
            onValueChange = onSearchChange,
            placeholder = { Text("Search chats...", fontSize = 12.sp) },
            singleLine = true,
            modifier = Modifier.fillMaxWidth().focusRequester(searchFocusRequester),
        )

        // Filter row + archived toggle
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                ProviderFilter.entries.forEach { filter ->
                    val active = state.providerFilter == filter
                    Surface(
                        shape = RoundedCornerShape(7.dp),
                        color = if (active) palette.bgSurface else palette.bgSidebar,
                        border = BorderStroke(1.dp, if (active) palette.border else palette.borderSubtle),
                        modifier = Modifier.clickable { onSetFilter(filter) },
                    ) {
                        Text(
                            text = when (filter) {
                                ProviderFilter.All -> "All"
                                ProviderFilter.Agy -> "Agy"
                                ProviderFilter.OpenCode -> "OC"
                            },
                            fontSize = 11.sp,
                            fontWeight = if (active) FontWeight.Medium else FontWeight.Normal,
                            color = if (active) palette.textPrimary else palette.textSecondary,
                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                        )
                    }
                }
            }
            Text(
                text = if (state.showArchived) "Hide arch" else "Archived",
                fontSize = 11.sp,
                color = if (state.showArchived) palette.accent else palette.textMuted,
                modifier = Modifier.clickable(onClick = onToggleShowArchived).padding(4.dp),
            )
        }

        HorizontalDivider(color = palette.borderSubtle)

        LazyColumn(
            modifier = Modifier.weight(1f).fillMaxWidth(),
            verticalArrangement = Arrangement.spacedBy(3.dp),
        ) {
            state.groupedSessions.forEach { (projectName, projectSessions) ->
                item(key = "hdr-$projectName") {
                    Text(
                        text = projectName,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Medium,
                        color = palette.textMuted,
                        modifier = Modifier.padding(top = 8.dp, bottom = 3.dp, start = 6.dp),
                    )
                }
                items(projectSessions, key = { it.sessionId }) { session ->
                    SessionRow(
                        session = session,
                        selected = session.sessionId == state.activeSessionId,
                        unread = session.sessionId in state.unreadSessionIds,
                        onClick = { onSelectSession(session.sessionId) },
                        onRename = { onRenameSession(session) },
                        onToggleArchive = { onToggleArchiveSession(session) },
                        onDelete = { onDeleteSession(session) },
                    )
                }
            }
        }

        HorizontalDivider(color = palette.borderSubtle)

        // Native OS preference toggles (Keep-alive / Biometric lock)
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text = if (state.backgroundKeepAliveEnabled) "● Keep-alive" else "○ Keep-alive",
                fontSize = 11.sp,
                color = if (state.backgroundKeepAliveEnabled) palette.green else palette.textMuted,
                modifier = Modifier.clickable { onToggleKeepAlive(!state.backgroundKeepAliveEnabled) },
            )
            if (biometricAvailable) {
                Text(
                    text = if (state.biometricLockEnabled) "● Bio lock" else "○ Bio lock",
                    fontSize = 11.sp,
                    color = if (state.biometricLockEnabled) palette.accent else palette.textMuted,
                    modifier = Modifier.clickable { onToggleBiometric(!state.biometricLockEnabled) },
                )
            }
        }

        // Status footer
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
    unread: Boolean,
    onClick: () -> Unit,
    onRename: () -> Unit,
    onToggleArchive: () -> Unit,
    onDelete: () -> Unit,
) {
    val palette = LocalAgyPalette.current
    var menuOpen by remember { mutableStateOf(false) }

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(8.dp))
            .background(if (selected) palette.bgSurfaceHover else palette.bgSidebar)
            .clickable(onClick = onClick)
            .padding(horizontal = 8.dp, vertical = 7.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = session.displayTitle,
                fontSize = 13.sp,
                fontWeight = if (selected) FontWeight.Medium else FontWeight.Normal,
                color = if (session.archived) palette.textMuted else palette.textPrimary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (session.provider == "opencode" || session.archived) {
                val sub = buildList {
                    if (session.provider == "opencode") add("opencode")
                    if (session.archived) add("archived")
                }.joinToString(" · ")
                Text(
                    text = sub,
                    fontSize = 11.sp,
                    fontFamily = FontFamily.Monospace,
                    color = palette.textMuted,
                )
            }
        }
        if (session.busy) {
            Box(Modifier.size(7.dp).clip(CircleShape).background(palette.green))
        } else if (unread) {
            Box(Modifier.size(7.dp).clip(CircleShape).background(palette.accent))
        }
        Box {
            Text(
                text = "⋮",
                fontSize = 14.sp,
                color = palette.textMuted,
                modifier = Modifier.clickable { menuOpen = true }.padding(horizontal = 4.dp),
            )
            DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }) {
                DropdownMenuItem(
                    text = { Text("Rename", fontSize = 13.sp) },
                    onClick = {
                        menuOpen = false
                        onRename()
                    },
                )
                DropdownMenuItem(
                    text = { Text(if (session.archived) "Restore" else "Archive", fontSize = 13.sp) },
                    onClick = {
                        menuOpen = false
                        onToggleArchive()
                    },
                )
                if (session.canDelete || session.provider == "opencode") {
                    DropdownMenuItem(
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

@Composable
private fun ChatPane(
    state: AgyAppState,
    showMenuButton: Boolean,
    onOpenMenu: () -> Unit,
    onToggleInspector: () -> Unit,
    onLoadEarlier: () -> Unit,
    onOpenFileInInspector: (String) -> Unit,
    onDraftChange: (String) -> Unit,
    onAddAttachment: (org.ko6lvm.agyremote.shared.model.PromptAttachment) -> Unit,
    onRemoveAttachment: (Int) -> Unit,
    onSendPrompt: (Boolean) -> Unit,
    onCancelTurn: () -> Unit,
    onProceed: () -> Unit,
    onOpenModelPicker: () -> Unit,
    onStageSwitchProvider: () -> Unit,
    onOpenHandoffPreview: () -> Unit,
    onClearHandoff: () -> Unit,
    onSendQueuedNow: (String) -> Unit,
    onRemoveQueued: (String) -> Unit,
    onClearQueued: () -> Unit,
    onRespondPermission: (String, String?, Boolean) -> Unit,
    onRespondQuestion: (String, List<String>, Map<String, kotlinx.serialization.json.JsonElement>?, Boolean) -> Unit,
) {
    val palette = LocalAgyPalette.current
    val active = state.activeSession
    val listState = rememberLazyListState()

    // Scroll to bottom when switching sessions or receiving new tail messages
    LaunchedEffect(state.activeSessionId, state.activeMessages.size) {
        if (state.activeMessages.isNotEmpty()) {
            listState.scrollToItem(state.activeMessages.size)
        }
    }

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
            OutlinedButton(
                onClick = onToggleInspector,
                border = BorderStroke(1.dp, if (state.inspector.visible) palette.accent else palette.border),
                shape = RoundedCornerShape(8.dp),
            ) {
                Text(
                    text = "Workspace",
                    fontSize = 12.sp,
                    color = if (state.inspector.visible) palette.accent else palette.textPrimary,
                )
            }
        }
        HorizontalDivider(color = palette.borderSubtle)

        // Pending permission & question cards
        state.activePendingPermissions.forEach { perm ->
            PermissionBannerView(perm = perm, onDecide = onRespondPermission)
        }
        state.activePendingQuestions.forEach { q ->
            QuestionElicitationBanner(pending = q, onSubmit = onRespondQuestion)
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
                    text = "Choose a chat from the sidebar or start a new one.",
                    fontSize = 13.sp,
                    color = palette.textMuted,
                    modifier = Modifier.align(Alignment.Center).padding(24.dp),
                )
            } else {
                LazyColumn(
                    state = listState,
                    modifier = Modifier.fillMaxSize().padding(horizontal = 16.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    item(key = "top-spacer") {
                        Spacer(Modifier.height(6.dp))
                        if (state.activeHasMore) {
                            Box(modifier = Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                                OutlinedButton(
                                    onClick = onLoadEarlier,
                                    enabled = !state.loadingEarlier,
                                    border = BorderStroke(1.dp, palette.border),
                                    shape = RoundedCornerShape(8.dp),
                                ) {
                                    Text(
                                        text = if (state.loadingEarlier) "Loading..." else "Load earlier turns",
                                        fontSize = 12.sp,
                                        color = palette.textSecondary,
                                    )
                                }
                            }
                        }
                    }
                    items(
                        items = state.activeMessages,
                        key = { it.id.ifBlank { "${it.role}-${it.hashCode()}" } },
                    ) { msg ->
                        MessageItemView(message = msg, onOpenFile = onOpenFileInInspector)
                    }
                    item(key = "bottom-spacer") { Spacer(Modifier.height(10.dp)) }
                }
            }
        }

        // Composer
        if (active != null) {
            ComposerArea(
                state = state,
                onDraftChange = onDraftChange,
                onAddAttachment = onAddAttachment,
                onRemoveAttachment = onRemoveAttachment,
                onSendPrompt = onSendPrompt,
                onCancelTurn = onCancelTurn,
                onProceed = onProceed,
                onOpenModelPicker = onOpenModelPicker,
                onStageSwitchProvider = onStageSwitchProvider,
                onOpenHandoffPreview = onOpenHandoffPreview,
                onClearHandoff = onClearHandoff,
                onSendQueuedNow = onSendQueuedNow,
                onRemoveQueued = onRemoveQueued,
                onClearQueued = onClearQueued,
            )
        }
    }
}
