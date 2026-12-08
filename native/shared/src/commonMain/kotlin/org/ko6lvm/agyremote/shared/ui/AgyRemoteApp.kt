package org.ko6lvm.agyremote.shared.ui

import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalDrawerSheet
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDrawerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isAltPressed
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.ko6lvm.agyremote.shared.BackSwipeEdge
import org.ko6lvm.agyremote.shared.PlatformPredictiveBackHandler
import org.ko6lvm.agyremote.shared.createBiometricAuthHelper
import org.ko6lvm.agyremote.shared.currentEpochMillis
import org.ko6lvm.agyremote.shared.defaultDeviceName
import org.ko6lvm.agyremote.shared.model.PersistedHostProfile
import org.ko6lvm.agyremote.shared.model.PromptAttachment
import org.ko6lvm.agyremote.shared.model.SessionSummary
import org.ko6lvm.agyremote.shared.net.WsConnectionState
import org.ko6lvm.agyremote.shared.state.AgyAppState
import org.ko6lvm.agyremote.shared.state.AgyAppStore
import org.ko6lvm.agyremote.shared.state.AppView
import org.ko6lvm.agyremote.shared.state.InspectorTab
import org.ko6lvm.agyremote.shared.state.SettingsTab
import org.ko6lvm.agyremote.shared.state.ProjectSessionGroup
import org.ko6lvm.agyremote.shared.state.ProviderFilter
import org.ko6lvm.agyremote.shared.ui.components.AgyFlatInput
import org.ko6lvm.agyremote.shared.ui.components.AgyFooterButton
import org.ko6lvm.agyremote.shared.ui.components.AgyIconButton
import org.ko6lvm.agyremote.shared.ui.components.AgyIcons
import org.ko6lvm.agyremote.shared.ui.components.AgyPillTrigger
import org.ko6lvm.agyremote.shared.ui.components.AgyScrollBottomFab
import org.ko6lvm.agyremote.shared.ui.components.AgySearchInput
import org.ko6lvm.agyremote.shared.ui.components.AgySegmentedControl
import org.ko6lvm.agyremote.shared.ui.components.AgySurfaceButton
import org.ko6lvm.agyremote.shared.ui.components.pressSqueeze
import org.ko6lvm.agyremote.shared.ui.theme.AgyTheme
import org.ko6lvm.agyremote.shared.ui.theme.DensityMode
import org.ko6lvm.agyremote.shared.ui.theme.LocalAgyDensity
import org.ko6lvm.agyremote.shared.ui.theme.LocalAgyFonts
import org.ko6lvm.agyremote.shared.ui.theme.LocalAgyPalette
import org.ko6lvm.agyremote.shared.ui.theme.ThemeMode

@Composable
fun AgyRemoteApp(
    store: AgyAppStore = remember { AgyAppStore() },
    onDarkThemeChanged: (Boolean) -> Unit = {},
) {
    val state by store.state.collectAsState()
    val systemDark = isSystemInDarkTheme()
    val isDark = when (state.themeMode) {
        ThemeMode.System -> systemDark
        ThemeMode.Light -> false
        ThemeMode.Dark -> true
    }
    LaunchedEffect(isDark) {
        onDarkThemeChanged(isDark)
    }
    AgyTheme(themeMode = state.themeMode, densityMode = state.densityMode) {
        val biometricHelper = remember { createBiometricAuthHelper() }
        val searchFocusRequester = remember { FocusRequester() }
        var showNewChatDialog by remember { mutableStateOf(false) }
        var showNewFolderDialog by remember { mutableStateOf(false) }
        var showCommandPalette by remember { mutableStateOf(false) }
        var showSidebarDesktop by remember { mutableStateOf(true) }
        var lastContentView by remember { mutableStateOf(AppView.Chat) }
        LaunchedEffect(state.activeView) {
            if (state.activeView != AppView.Settings) {
                lastContentView = state.activeView
            }
        }

        Surface(
            modifier = Modifier
                .fillMaxSize()
                .onPreviewKeyEvent { evt ->
                    if (evt.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
                    val terminalFocused = state.activeView == AppView.Chat &&
                        state.inspector.visible &&
                        state.inspector.activeTab == InspectorTab.Terminal
                    when {
                        evt.isCtrlPressed || evt.isMetaPressed -> when (evt.key) {
                            Key.K -> {
                                if (state.authenticated && !state.biometricLocked) {
                                    showCommandPalette = !showCommandPalette
                                    true
                                } else false
                            }
                            Key.B, Key.Backslash -> {
                                showSidebarDesktop = !showSidebarDesktop
                                true
                            }
                            Key.I -> {
                                if (state.authenticated && !state.biometricLocked) {
                                    store.toggleInspector()
                                    true
                                } else false
                            }
                            Key.N -> {
                                if (state.authenticated && !state.biometricLocked) {
                                    showNewChatDialog = true
                                    true
                                } else false
                            }
                            Key.Comma -> {
                                if (state.authenticated && !state.biometricLocked) {
                                    if (state.activeView == AppView.Settings) {
                                        store.openView(lastContentView)
                                    } else {
                                        store.openSettings()
                                    }
                                    true
                                } else false
                            }
                            else -> false
                        }
                        evt.isAltPressed && !evt.isCtrlPressed && !evt.isMetaPressed -> {
                            if (!state.authenticated || state.biometricLocked || terminalFocused) {
                                false
                            } else {
                                when (evt.key) {
                                    Key.S -> {
                                        store.openSwarmBoard(toggle = true)
                                        true
                                    }
                                    Key.N -> {
                                        showNewChatDialog = true
                                        true
                                    }
                                    Key.One, Key.Two, Key.Three, Key.Four, Key.Five -> {
                                        val tabIdx = when (evt.key) {
                                            Key.One -> 0
                                            Key.Two -> 1
                                            Key.Three -> 2
                                            Key.Four -> 3
                                            else -> 4
                                        }
                                        val tab = InspectorTab.entries.getOrNull(tabIdx)
                                        if (tab != null) {
                                            store.openView(AppView.Chat)
                                            store.selectInspectorTab(tab)
                                            true
                                        } else false
                                    }
                                    Key.DirectionUp, Key.DirectionDown -> {
                                        val list = state.filteredSessions
                                        if (list.isEmpty()) {
                                            false
                                        } else {
                                            val curIdx = list.indexOfFirst { it.sessionId == state.activeSessionId }
                                            val nextIdx = if (evt.key == Key.DirectionUp) {
                                                if (curIdx <= 0) list.lastIndex else curIdx - 1
                                            } else {
                                                if (curIdx < 0 || curIdx >= list.lastIndex) 0 else curIdx + 1
                                            }
                                            store.openView(AppView.Chat)
                                            store.selectSession(list[nextIdx].sessionId)
                                            true
                                        }
                                    }
                                    else -> false
                                }
                            }
                        }
                        !evt.isCtrlPressed && !evt.isMetaPressed && !evt.isAltPressed && evt.key == Key.Escape -> {
                            if (
                                !state.authenticated ||
                                state.biometricLocked ||
                                terminalFocused ||
                                showCommandPalette ||
                                showNewChatDialog ||
                                showNewFolderDialog
                            ) {
                                false
                            } else when {
                                state.activeView == AppView.Settings -> {
                                    store.openView(lastContentView)
                                    true
                                }
                                state.activeView == AppView.Usage -> {
                                    store.openView(AppView.Chat)
                                    true
                                }
                                state.activeView == AppView.Chat && state.inspector.visible && state.inspector.openFile != null -> {
                                    store.closeWorkspaceFile()
                                    true
                                }
                                state.activeView == AppView.Chat && state.inspector.visible -> {
                                    store.toggleInspector(false)
                                    true
                                }
                                else -> false
                            }
                        }
                        else -> false
                    }
                },
            color = LocalAgyPalette.current.bgCanvas,
        ) {
            Box(modifier = Modifier.fillMaxSize().systemBarsPadding()) {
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
                            lastContentView = lastContentView,
                            biometricAvailable = biometricHelper.isAvailable(),
                            showSidebarDesktop = showSidebarDesktop,
                            onToggleSidebarDesktop = { showSidebarDesktop = !showSidebarDesktop },
                            searchFocusRequester = searchFocusRequester,
                            onOpenNewChat = { showNewChatDialog = true },
                            onOpenNewFolder = { showNewFolderDialog = true },
                            onOpenCommandPalette = { showCommandPalette = true },
                        )
                    }
                }
            }

            if (showNewChatDialog && state.authenticated) {
                NewChatDialog(
                    projects = state.projects,
                    workspaces = state.workspaces,
                    nodes = state.nodes,
                    localNodeLabel = state.localNodeLabel,
                    nodeDefaults = state.nodeDefaults,
                    initialNodeId = state.draftNodeId,
                    isOpenCodeAvailable = { nid -> state.isOpenCodeAvailableOnNode(nid) },
                    onSelectNode = store::setDraftNodeId,
                    onCreate = { prov, cwd, extraDirs, nodeId ->
                        store.openView(AppView.Chat)
                        store.createNewSession(
                            provider = prov,
                            cwd = cwd,
                            additionalDirectories = extraDirs,
                            nodeId = nodeId,
                        )
                    },
                    onDismiss = { showNewChatDialog = false },
                )
            }

            if (showNewFolderDialog && state.authenticated) {
                AddProjectDialog(
                    nodes = state.nodes,
                    localNodeLabel = state.localNodeLabel,
                    nodeDefaults = state.nodeDefaults,
                    initialNodeId = state.draftNodeId,
                    fsBrowse = state.fsBrowse,
                    fsBrowseLoading = state.fsBrowseLoading,
                    onBrowseFs = store::browseFs,
                    onCreateProject = store::createProject,
                    onDismiss = { showNewFolderDialog = false },
                )
            }

            if (showCommandPalette && state.authenticated && !state.biometricLocked) {
                val paletteItems = remember(
                    state.sessions,
                    state.activeSessionId,
                    state.themeMode,
                    state.nodes,
                    state.inspector.visible,
                ) {
                    buildCommandPaletteItems(
                        state = state,
                        store = store,
                        onOpenNewChat = { showNewChatDialog = true },
                        onOpenNewFolder = { showNewFolderDialog = true },
                        onToggleSidebar = { showSidebarDesktop = !showSidebarDesktop },
                        onFocusSearch = {
                            showSidebarDesktop = true
                            runCatching { searchFocusRequester.requestFocus() }
                        },
                    )
                }
                CommandPaletteDialog(
                    items = paletteItems,
                    onDismiss = { showCommandPalette = false },
                )
            }
        }
    }
}

private fun buildCommandPaletteItems(
    state: AgyAppState,
    store: AgyAppStore,
    onOpenNewChat: () -> Unit,
    onOpenNewFolder: () -> Unit,
    onToggleSidebar: () -> Unit,
    onFocusSearch: () -> Unit,
): List<CommandPaletteItem> {
    val items = mutableListOf<CommandPaletteItem>()
    items += CommandPaletteItem(
        id = "action-new-chat",
        title = "New conversation",
        subtitle = "Create a new chat in a folder or host",
        category = "Actions",
        shortcut = "Alt+N",
        onExecute = onOpenNewChat,
    )
    items += CommandPaletteItem(
        id = "action-new-folder",
        title = "Add workspace folder",
        subtitle = "Register a project directory in the sidebar",
        category = "Actions",
        onExecute = onOpenNewFolder,
    )
    items += CommandPaletteItem(
        id = "action-toggle-sidebar",
        title = "Toggle sidebar",
        subtitle = "Show or hide the workspace conversation list",
        category = "Actions",
        shortcut = "⌘\\",
        onExecute = onToggleSidebar,
    )
    items += CommandPaletteItem(
        id = "action-toggle-inspector",
        title = "Toggle workspace inspector",
        subtitle = "Open or close the right inspector drawer",
        category = "Actions",
        shortcut = "⌘I",
        onExecute = { store.toggleInspector() },
    )
    items += CommandPaletteItem(
        id = "action-focus-search",
        title = "Filter sidebar conversations",
        subtitle = "Jump to the sidebar search field",
        category = "Actions",
        onExecute = onFocusSearch,
    )
    items += CommandPaletteItem(
        id = "action-open-usage",
        title = "Open Usage & Quota",
        subtitle = "Inspect token burn, safety monitors, and rate tables",
        category = "Actions",
        onExecute = { store.openView(AppView.Usage) },
    )
    items += CommandPaletteItem(
        id = "action-open-settings",
        title = "Open Settings",
        subtitle = "Models, permissions, storage, and security",
        category = "Actions",
        shortcut = "⌘,",
        onExecute = { store.openSettings(SettingsTab.General) },
    )
    if (state.nodes.isNotEmpty()) {
        items += CommandPaletteItem(
            id = "action-open-devices",
            title = "Open Devices & Nodes",
            subtitle = "Manage connected spokes and pairing codes",
            category = "Actions",
            onExecute = { store.openSettings(SettingsTab.Devices) },
        )
    }

    val active = state.activeSession
    if (active != null) {
        if (active.nodeOnline && !active.busy) {
            items += CommandPaletteItem(
                id = "chat-fork-active",
                title = "Fork active conversation",
                subtitle = "Create a balanced branch from ${active.displayTitle}",
                category = "Chat",
                onExecute = { store.forkSession(active.sessionId) },
            )
        }
        items += CommandPaletteItem(
            id = "chat-archive-active",
            title = if (active.archived) "Restore active conversation" else "Archive active conversation",
            subtitle = active.displayTitle,
            category = "Chat",
            onExecute = { store.setSessionArchived(active.sessionId, !active.archived) },
        )
        items += CommandPaletteItem(
            id = "chat-open-swarm",
            title = "Open Swarm board",
            subtitle = "Inspect active team messages and roster graph",
            category = "Inspector",
            shortcut = "Alt+S",
            onExecute = { store.openSwarmBoard() },
        )
    }

    InspectorTab.entries.forEachIndexed { idx, tab ->
        items += CommandPaletteItem(
            id = "inspector-${tab.name}",
            title = "Inspector: ${tab.label}",
            subtitle = "Switch workspace inspector to ${tab.label}",
            category = "Inspector",
            shortcut = "Alt+${idx + 1}",
            onExecute = {
                store.openView(AppView.Chat)
                store.selectInspectorTab(tab)
            },
        )
    }

    ThemeMode.entries.forEach { mode ->
        items += CommandPaletteItem(
            id = "theme-${mode.name}",
            title = "Theme: ${mode.name}",
            subtitle = if (state.themeMode == mode) "Current appearance" else "Switch theme mode",
            category = "Theme",
            onExecute = { store.setThemeMode(mode) },
        )
    }

    SettingsTab.entries
        .filter { it != SettingsTab.Devices || state.nodes.isNotEmpty() }
        .forEach { tab ->
            items += CommandPaletteItem(
                id = "settings-${tab.name}",
                title = "Settings: ${tab.label}",
                subtitle = "Open ${tab.label} preferences",
                category = "Settings",
                onExecute = { store.openSettings(tab) },
            )
        }

    state.sessions
        .sortedBy { it.archived }
        .take(60)
        .forEach { session ->
            val nodeTag = session.nodeLabel?.takeIf { state.nodes.isNotEmpty() && it.isNotBlank() }?.let { " · $it" } ?: ""
            val archivedTag = if (session.archived) " · Archived" else ""
            items += CommandPaletteItem(
                id = "session-${session.sessionId}",
                title = session.displayTitle,
                subtitle = "${session.displayProject}$nodeTag$archivedTag",
                category = "Chats",
                onExecute = {
                    store.openView(AppView.Chat)
                    store.selectSession(session.sessionId)
                },
            )
        }
    return items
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
            shape = RoundedCornerShape(16.dp),
            border = BorderStroke(1.dp, palette.border),
        ) {
            Column(
                modifier = Modifier.padding(24.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Icon(AgyIcons.BrandSparkle, null, tint = palette.accent, modifier = Modifier.size(18.dp))
                    Text("AgyRemote Locked", fontSize = 18.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
                }
                Text("Saved session for $baseUrl is protected by device biometrics.", fontSize = 13.sp, color = palette.textSecondary)
                AgySurfaceButton(
                    text = "Unlock with Biometrics",
                    accentFill = true,
                    onClick = onUnlock,
                    modifier = Modifier.fillMaxWidth(),
                )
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
            .padding(20.dp),
        contentAlignment = Alignment.Center,
    ) {
        Surface(
            modifier = Modifier.widthIn(max = 420.dp).fillMaxWidth(),
            color = palette.bgSurface,
            shape = RoundedCornerShape(16.dp),
            border = BorderStroke(1.dp, palette.border),
        ) {
            Column(
                modifier = Modifier.padding(24.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Icon(AgyIcons.BrandSparkle, null, tint = palette.accent, modifier = Modifier.size(20.dp))
                    Text(
                        text = "AgyRemote",
                        fontSize = 20.sp,
                        fontWeight = FontWeight.Medium,
                        color = palette.textPrimary,
                    )
                }
                Text(
                    text = "Connect to your AgyRemote server (e.g. agy.ko6lvm.org)",
                    fontSize = 13.sp,
                    color = palette.textSecondary,
                )

                if (savedProfiles.isNotEmpty()) {
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text("Saved hosts", fontSize = 12.sp, color = palette.textMuted)
                        savedProfiles.forEach { prof ->
                            Surface(
                                color = palette.bgCanvas,
                                shape = RoundedCornerShape(9.dp),
                                border = BorderStroke(1.dp, palette.borderSubtle),
                                modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(9.dp)).clickable(enabled = !connecting) {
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
                                        Text(prof.label.ifBlank { prof.baseUrl }, fontSize = 13.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
                                        Text(
                                            text = if (prof.token.isNotBlank()) "Tap to reconnect" else "Password required",
                                            fontSize = 11.5.sp,
                                            color = if (prof.token.isNotBlank()) palette.green else palette.textMuted,
                                        )
                                    }
                                    AgyIconButton(
                                        icon = AgyIcons.Close,
                                        contentDescription = "Remove saved host",
                                        size = 26.dp,
                                        iconSize = 13.dp,
                                        onClick = { onRemoveProfile(prof.baseUrl) },
                                    )
                                }
                            }
                        }
                    }
                }

                Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
                    Text("Server URL", fontSize = 12.sp, color = palette.textSecondary)
                    AgyFlatInput(
                        value = serverUrl,
                        onValueChange = { serverUrl = it },
                        placeholder = "agy.ko6lvm.org",
                        enabled = !connecting,
                        mono = true,
                    )
                }

                Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
                    Text("Password", fontSize = 12.sp, color = palette.textSecondary)
                    AgyFlatInput(
                        value = password,
                        onValueChange = { password = it },
                        placeholder = "Access password",
                        enabled = !connecting,
                        visualTransformation = PasswordVisualTransformation(),
                    )
                }

                Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
                    Text("Device label", fontSize = 12.sp, color = palette.textSecondary)
                    AgyFlatInput(
                        value = deviceName,
                        onValueChange = { deviceName = it },
                        placeholder = defaultDeviceName(),
                        enabled = !connecting,
                    )
                }

                Row(
                    modifier = Modifier.clickable { showHeaders = !showHeaders }.padding(vertical = 2.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Icon(
                        imageVector = if (showHeaders) AgyIcons.ChevronDown else AgyIcons.ChevronRight,
                        contentDescription = null,
                        tint = palette.textMuted,
                        modifier = Modifier.size(13.dp),
                    )
                    Text("Proxy / custom headers (optional)", fontSize = 12.sp, color = palette.textMuted)
                }
                if (showHeaders) {
                    AgyFlatInput(
                        value = extraHeadersText,
                        onValueChange = { extraHeadersText = it },
                        placeholder = "Header-Name: value (one per line)",
                        singleLine = false,
                        mono = true,
                        modifier = Modifier.height(78.dp),
                    )
                }

                if (!errorMessage.isNullOrBlank()) {
                    Text(
                        text = errorMessage,
                        color = palette.red,
                        fontSize = 12.5.sp,
                    )
                }

                Surface(
                    color = palette.accent,
                    shape = RoundedCornerShape(10.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(42.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .clickable(enabled = !connecting && serverUrl.isNotBlank() && password.isNotBlank()) {
                            val parsedHeaders = extraHeadersText
                                .lines()
                                .mapNotNull { line ->
                                    val idx = line.indexOf(':')
                                    if (idx > 0) line.substring(0, idx).trim() to line.substring(idx + 1).trim() else null
                                }
                                .toMap()
                            onConnect(serverUrl, password, deviceName, parsedHeaders)
                        },
                ) {
                    Box(contentAlignment = Alignment.Center) {
                        if (connecting) {
                            CircularProgressIndicator(
                                modifier = Modifier.size(18.dp),
                                strokeWidth = 2.dp,
                                color = Color.White,
                            )
                        } else {
                            Text("Sign in", fontSize = 14.sp, fontWeight = FontWeight.Medium, color = Color.White)
                        }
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
    lastContentView: AppView,
    biometricAvailable: Boolean,
    showSidebarDesktop: Boolean,
    onToggleSidebarDesktop: () -> Unit,
    searchFocusRequester: FocusRequester,
    onOpenNewChat: () -> Unit,
    onOpenNewFolder: () -> Unit,
    onOpenCommandPalette: () -> Unit = {},
) {
    val palette = LocalAgyPalette.current
    var renamingSession by remember { mutableStateOf<SessionSummary?>(null) }
    var deletingSession by remember { mutableStateOf<SessionSummary?>(null) }
    var movingSession by remember { mutableStateOf<SessionSummary?>(null) }
    var renamingGroup by remember { mutableStateOf<ProjectSessionGroup?>(null) }
    var mergingGroup by remember { mutableStateOf<ProjectSessionGroup?>(null) }
    var deletingGroup by remember { mutableStateOf<ProjectSessionGroup?>(null) }
    var showModelPicker by remember { mutableStateOf(false) }
    var showHandoffPreview by remember { mutableStateOf(false) }
    var showWorkspaceFilePicker by remember { mutableStateOf(false) }
    var sidebarWidthDp by remember(state.sidebarWidthDp) { mutableFloatStateOf(state.sidebarWidthDp) }
    var inspectorWidthDp by remember(state.inspectorWidthDp) { mutableFloatStateOf(state.inspectorWidthDp) }
    LaunchedEffect(sidebarWidthDp, inspectorWidthDp) {
        if (sidebarWidthDp != state.sidebarWidthDp || inspectorWidthDp != state.inspectorWidthDp) {
            delay(350L)
            store.setPaneWidths(sidebarWidthDp, inspectorWidthDp)
        }
    }
    val density = LocalDensity.current
    val drawerState = rememberDrawerState(DrawerValue.Closed)
    val scope = rememberCoroutineScope()

    var slashMenuDismissedForDraft by remember(state.activeSessionId) { mutableStateOf<String?>(null) }
    LaunchedEffect(state.draftText) {
        if (slashMenuDismissedForDraft != null && slashMenuDismissedForDraft != state.draftText) {
            slashMenuDismissedForDraft = null
        }
    }
    val slashMenuVisible = remember(state.activeSessionId, state.draftText, state.mergedSlashCommands, slashMenuDismissedForDraft) {
        state.activeSession != null && computeSlashMatches(
            draftText = state.draftText,
            commands = state.mergedSlashCommands,
            dismissedForDraft = slashMenuDismissedForDraft,
        ).isNotEmpty()
    }

    var backSwipeProgress by remember { mutableFloatStateOf(0f) }
    var backSwipeEdge by remember { mutableStateOf(BackSwipeEdge.Left) }
    var backSwipeCancelling by remember { mutableStateOf(false) }
    val animatedBackProgress by animateFloatAsState(
        targetValue = backSwipeProgress,
        animationSpec = if (backSwipeCancelling) tween(durationMillis = 140) else snap(),
        label = "predictiveBackProgress",
    )
    val maxBackShiftPx = with(density) { 16.dp.toPx() }

    CompositionLocalProvider(
        LocalWorkspaceImageLoader provides { url, src -> store.loadWorkspaceImage(url, src) },
    ) {
    BoxWithConstraints(modifier = Modifier.fillMaxSize()) {
        val isCompact = maxWidth < 780.dp
        val backAction = resolveBackAction(
            BackNavigationSnapshot(
                authenticated = state.authenticated,
                biometricLocked = state.biometricLocked,
                drawerOpen = isCompact && drawerState.isOpen,
                activeView = state.activeView,
                inspectorVisible = state.inspector.visible,
                inspectorTab = state.inspector.activeTab,
                inspectorHasOpenFile = state.inspector.openFile != null,
                slashMenuVisible = slashMenuVisible,
            ),
        )
        LaunchedEffect(backAction) {
            backSwipeCancelling = false
            backSwipeProgress = 0f
        }
        PlatformPredictiveBackHandler(
            enabled = backAction != BackAction.DelegateToSystemOrDrawer,
            onProgress = { progress, edge ->
                if (backAction.supportsPredictiveShift) {
                    backSwipeCancelling = false
                    backSwipeEdge = edge
                    backSwipeProgress = progress
                }
            },
            onCancel = {
                if (backSwipeProgress > 0f) {
                    backSwipeCancelling = true
                    backSwipeProgress = 0f
                }
            },
            onBack = {
                backSwipeCancelling = false
                backSwipeProgress = 0f
                when (backAction) {
                    BackAction.DelegateToSystemOrDrawer -> Unit
                    BackAction.ReturnToChat -> store.openView(
                        if (state.activeView == AppView.Settings) lastContentView else AppView.Chat,
                    )
                    BackAction.CloseWorkspaceFile -> store.closeWorkspaceFile()
                    BackAction.CloseInspector -> store.toggleInspector(false)
                    BackAction.DismissSlashMenu -> {
                        slashMenuDismissedForDraft = state.draftText
                    }
                }
            },
        )

        val viewPredictiveModifier = Modifier.predictiveBackShift(
            active = backAction == BackAction.ReturnToChat,
            progress = animatedBackProgress,
            edge = backSwipeEdge,
            maxShiftPx = maxBackShiftPx,
        )
        val inspectorPredictiveModifier = Modifier.predictiveBackShift(
            active = backAction == BackAction.CloseInspector,
            progress = animatedBackProgress,
            edge = backSwipeEdge,
            maxShiftPx = maxBackShiftPx,
        )
        val openFilePredictiveModifier = Modifier.predictiveBackShift(
            active = backAction == BackAction.CloseWorkspaceFile,
            progress = animatedBackProgress,
            edge = backSwipeEdge,
            maxShiftPx = maxBackShiftPx,
        )

        if (isCompact) {
            ModalNavigationDrawer(
                drawerState = drawerState,
                gesturesEnabled = !(state.activeView == AppView.Chat && state.inspector.visible),
                drawerContent = {
                    ModalDrawerSheet(
                        drawerState = drawerState,
                        modifier = Modifier.width(296.dp),
                        drawerContainerColor = palette.bgSidebar,
                    ) {
                        SidebarContent(
                            state = state,
                            isCompact = true,
                            searchFocusRequester = searchFocusRequester,
                            onCloseMobileDrawer = { scope.launch { drawerState.close() } },
                            onSelectSession = { sid ->
                                store.openView(AppView.Chat)
                                store.selectSession(sid)
                                scope.launch { drawerState.close() }
                            },
                            onSetDeviceFilter = store::setSidebarDeviceFilter,
                            onSetFilter = store::setProviderFilter,
                            onSetProjectFilter = store::setProjectFilter,
                            onSearchChange = store::setSessionSearchQuery,
                            onToggleShowArchived = { store.setShowArchived(!state.showArchived) },
                            onNewChat = {
                                scope.launch { drawerState.close() }
                                onOpenNewChat()
                            },
                            onNewFolder = {
                                scope.launch { drawerState.close() }
                                onOpenNewFolder()
                            },
                            onRenameGroup = { renamingGroup = it },
                            onMergeGroup = { mergingGroup = it },
                            onDeleteGroup = { deletingGroup = it },
                            onRenameSession = { renamingSession = it },
                            onMoveSession = { movingSession = it },
                            onForkSession = { s -> store.forkSession(s.sessionId) },
                            onToggleArchiveSession = { s -> store.setSessionArchived(s.sessionId, !s.archived) },
                            onDeleteSession = { deletingSession = it },
                            onOpenUsage = {
                                store.openView(AppView.Usage)
                                scope.launch { drawerState.close() }
                            },
                            onOpenSettings = {
                                store.openSettings(SettingsTab.General)
                                scope.launch { drawerState.close() }
                            },
                            onOpenDevicesSettings = {
                                store.openSettings(SettingsTab.Devices)
                                scope.launch { drawerState.close() }
                            },
                            onOpenCommandPalette = {
                                scope.launch { drawerState.close() }
                                onOpenCommandPalette()
                            },
                            onLogout = store::logout,
                        )
                    }
                },
            ) {
                if (state.activeView == AppView.Chat && state.inspector.visible) {
                    InspectorPanel(
                        state = state,
                        terminalBuffer = store.terminalBuffer,
                        onSelectTab = store::selectInspectorTab,
                        onClose = { store.toggleInspector(false) },
                        onRefreshEnvironment = store::refreshEnvironment,
                        onSyncQuota = { store.refreshQuota(sync = true) },
                        onOpenStepTimeline = store::openStepTimelineForActiveSession,
                        onOpenUsage = { store.openView(AppView.Usage) },
                        onRefreshChanges = store::refreshChanges,
                        onRefreshFileTree = store::refreshFileTree,
                        onOpenFile = store::openWorkspaceFile,
                        onCloseFile = store::closeWorkspaceFile,
                        onRefreshSwarm = store::refreshSwarm,
                        onSetSwarmSubView = store::setSwarmSubView,
                        onJumpToSession = { targetSid ->
                            store.selectSession(targetSid)
                            store.toggleInspector(false)
                        },
                        onTerminalInput = store::sendTerminalInput,
                        onTerminalSignal = store::sendTerminalSignal,
                        onTerminalClear = store::clearTerminal,
                        onTerminalRestart = store::restartTerminal,
                        openFileModifier = openFilePredictiveModifier,
                        modifier = inspectorPredictiveModifier,
                    )
                } else {
                    MainCenterArea(
                        state = state,
                        store = store,
                        lastContentView = lastContentView,
                        isCompact = true,
                        showMenuButton = true,
                        biometricAvailable = biometricAvailable,
                        slashMenuDismissed = slashMenuDismissedForDraft == state.draftText,
                        secondaryViewModifier = viewPredictiveModifier,
                        onOpenMenu = { scope.launch { drawerState.open() } },
                        onRenameActive = { state.activeSession?.let { renamingSession = it } },
                        onArchiveActive = { state.activeSession?.let { store.setSessionArchived(it.sessionId, !it.archived) } },
                        onOpenModelPicker = { showModelPicker = true },
                        onOpenHandoffPreview = { showHandoffPreview = true },
                        onOpenWorkspaceFilePicker = { showWorkspaceFilePicker = true },
                    )
                }
            }
        } else {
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
                            isCompact = false,
                            searchFocusRequester = searchFocusRequester,
                            onCloseMobileDrawer = {},
                            onSelectSession = { sid ->
                                store.openView(AppView.Chat)
                                store.selectSession(sid)
                            },
                            onSetDeviceFilter = store::setSidebarDeviceFilter,
                            onSetFilter = store::setProviderFilter,
                            onSetProjectFilter = store::setProjectFilter,
                            onSearchChange = store::setSessionSearchQuery,
                            onToggleShowArchived = { store.setShowArchived(!state.showArchived) },
                            onNewChat = onOpenNewChat,
                            onNewFolder = onOpenNewFolder,
                            onRenameGroup = { renamingGroup = it },
                            onMergeGroup = { mergingGroup = it },
                            onDeleteGroup = { deletingGroup = it },
                            onRenameSession = { renamingSession = it },
                            onMoveSession = { movingSession = it },
                            onForkSession = { s -> store.forkSession(s.sessionId) },
                            onToggleArchiveSession = { s -> store.setSessionArchived(s.sessionId, !s.archived) },
                            onDeleteSession = { deletingSession = it },
                            onOpenUsage = { store.openView(AppView.Usage) },
                            onOpenSettings = { store.openSettings(SettingsTab.General) },
                            onOpenDevicesSettings = { store.openSettings(SettingsTab.Devices) },
                            onOpenCommandPalette = onOpenCommandPalette,
                            onLogout = store::logout,
                        )
                    }
                    Box(
                        modifier = Modifier
                            .width(1.dp)
                            .fillMaxHeight()
                            .background(palette.border)
                            .pointerInput(Unit) {
                                detectHorizontalDragGestures { _, dragAmount ->
                                    val deltaDp = with(density) { dragAmount.toDp().value }
                                    sidebarWidthDp = (sidebarWidthDp + deltaDp).coerceIn(220f, 400f)
                                }
                            },
                    )
                }

                Box(modifier = Modifier.weight(1f).fillMaxHeight()) {
                    MainCenterArea(
                        state = state,
                        store = store,
                        lastContentView = lastContentView,
                        isCompact = false,
                        showMenuButton = true,
                        biometricAvailable = biometricAvailable,
                        slashMenuDismissed = slashMenuDismissedForDraft == state.draftText,
                        secondaryViewModifier = viewPredictiveModifier,
                        onOpenMenu = onToggleSidebarDesktop,
                        onRenameActive = { state.activeSession?.let { renamingSession = it } },
                        onArchiveActive = { state.activeSession?.let { store.setSessionArchived(it.sessionId, !it.archived) } },
                        onOpenModelPicker = { showModelPicker = true },
                        onOpenHandoffPreview = { showHandoffPreview = true },
                        onOpenWorkspaceFilePicker = { showWorkspaceFilePicker = true },
                    )
                }

                if (state.activeView == AppView.Chat && state.inspector.visible) {
                    Box(
                        modifier = Modifier
                            .width(1.dp)
                            .fillMaxHeight()
                            .background(palette.border)
                            .pointerInput(Unit) {
                                detectHorizontalDragGestures { _, dragAmount ->
                                    val deltaDp = with(density) { dragAmount.toDp().value }
                                    inspectorWidthDp = (inspectorWidthDp - deltaDp).coerceIn(320f, 680f)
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
                            onOpenStepTimeline = store::openStepTimelineForActiveSession,
                            onRefreshChanges = store::refreshChanges,
                            onRefreshFileTree = store::refreshFileTree,
                            onOpenFile = store::openWorkspaceFile,
                            onCloseFile = store::closeWorkspaceFile,
                            onRefreshSwarm = store::refreshSwarm,
                            onSetSwarmSubView = store::setSwarmSubView,
                            onJumpToSession = { targetSid -> store.selectSession(targetSid) },
                            onTerminalInput = store::sendTerminalInput,
                            onTerminalSignal = store::sendTerminalSignal,
                            onTerminalClear = store::clearTerminal,
                            onTerminalRestart = store::restartTerminal,
                            openFileModifier = openFilePredictiveModifier,
                            modifier = inspectorPredictiveModifier,
                        )
                    }
                }
            }
        }

        if (!isCompact && state.activeView == AppView.Settings) {
            Dialog(
                onDismissRequest = { store.openView(lastContentView) },
                properties = DialogProperties(usePlatformDefaultWidth = false),
            ) {
                Surface(
                    modifier = Modifier
                        .widthIn(max = 880.dp)
                        .fillMaxWidth(0.92f)
                        .fillMaxHeight(0.86f)
                        .heightIn(max = 720.dp),
                    shape = RoundedCornerShape(16.dp),
                    color = palette.bgCanvas,
                    border = BorderStroke(1.dp, palette.border),
                ) {
                    AgySettingsContent(
                        state = state,
                        store = store,
                        showMenuButton = false,
                        biometricAvailable = biometricAvailable,
                        isModal = true,
                        onOpenMenu = {},
                        onClose = { store.openView(lastContentView) },
                    )
                }
            }
        }
    }
    }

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
            containerColor = palette.bgPopover,
            title = { Text("Delete chat?", fontSize = 15.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary) },
            text = { Text("Permanently delete \"${target.displayTitle}\"?", fontSize = 13.sp, color = palette.textSecondary) },
            confirmButton = {
                AgySurfaceButton(
                    text = "Delete",
                    dangerOutline = true,
                    onClick = {
                        store.deleteSession(target.sessionId, target.provider)
                        deletingSession = null
                    },
                )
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
                appState = state,
                provider = active.provider,
                configOptions = state.activeConfigOptions,
                modelState = state.activeModelState,
                catalog = state.effectiveProviderCatalog(active.provider, active.resolvedNodeId, active.cwd),
                pinnedOpenCodeModels = state.pinnedOpenCodeModels,
                onDismiss = { showModelPicker = false },
                onSelectConfigOption = store::setConfigOption,
                onSaveModelState = store::setModelState,
                onTogglePinOpenCode = store::togglePinnedOpenCodeModel,
                onRequestCatalog = { pid -> store.loadProviderCatalog(pid, active.cwd, active.nodeId) },
            )
        }
    }

    if (showHandoffPreview) {
        state.stagedHandoff?.let { staged ->
            val active = state.activeSession
            HandoffPreviewDialog(
                staged = staged,
                targetCatalog = state.effectiveProviderCatalog(staged.targetProvider, active?.resolvedNodeId, staged.cwd),
                onRequestTargetCatalog = { pid -> store.loadProviderCatalog(pid, staged.cwd, active?.nodeId) },
                onChangeMode = store::updateHandoffMode,
                onChangeTarget = { model, effort, label, ms ->
                    store.updateHandoffTarget(model = model, effort = effort, toModelLabel = label, modelState = ms)
                },
                onToggleArtifact = store::toggleHandoffArtifact,
                onSaveBrief = store::updateHandoffBriefMarkdown,
                onDismiss = { showHandoffPreview = false },
            )
        }
    }

    movingSession?.let { target ->
        MoveChatToProjectDialog(
            session = target,
            projects = state.projects,
            groups = state.groupedProjectSessions,
            onMove = { pid -> store.moveSessionToProject(target.sessionId, pid) },
            onDismiss = { movingSession = null },
        )
    }

    renamingGroup?.let { group ->
        val pid = group.projectId.ifBlank { group.key }
        RenameProjectDialog(
            group = group,
            onRename = { newName -> store.renameProject(pid, newName) },
            onDismiss = { renamingGroup = null },
        )
    }

    mergingGroup?.let { group ->
        val srcPid = group.projectId.ifBlank { group.key }
        MergeProjectDialog(
            sourceGroup = group,
            allGroups = state.groupedProjectSessions,
            onMerge = { targetId, targetName -> store.mergeProjects(listOf(srcPid), targetId, targetName) },
            onDismiss = { mergingGroup = null },
        )
    }

    deletingGroup?.let { group ->
        val pid = group.projectId.ifBlank { group.key }
        DeleteProjectDialog(
            group = group,
            onConfirm = { archiveChats, cleanConversations ->
                store.deleteProject(pid, archiveChats = archiveChats, cleanConversations = cleanConversations)
            },
            onDismiss = { deletingGroup = null },
        )
    }

    if (showWorkspaceFilePicker) {
        WorkspaceFilePickerDialog(
            rootTree = state.inspector.rootTree,
            folderChildren = state.inspector.folderChildren,
            loading = state.inspector.loadingFiles,
            onRefreshRoot = { store.refreshFileTree("") },
            onPickFile = { path, src -> store.attachWorkspaceFile(path, src) },
            onDismiss = { showWorkspaceFilePicker = false },
        )
    }
}

private fun Modifier.predictiveBackShift(
    active: Boolean,
    progress: Float,
    edge: BackSwipeEdge,
    maxShiftPx: Float,
): Modifier {
    if (!active || progress <= 0.001f) return this
    val dir = if (edge == BackSwipeEdge.Right) -1f else 1f
    val scale = 1f - 0.015f * progress
    return this.graphicsLayer {
        translationX = dir * maxShiftPx * progress
        scaleX = scale
        scaleY = scale
    }
}

@Composable
private fun MainCenterArea(
    state: AgyAppState,
    store: AgyAppStore,
    lastContentView: AppView,
    isCompact: Boolean,
    showMenuButton: Boolean,
    biometricAvailable: Boolean,
    slashMenuDismissed: Boolean,
    secondaryViewModifier: Modifier,
    onOpenMenu: () -> Unit,
    onRenameActive: () -> Unit,
    onArchiveActive: () -> Unit,
    onOpenModelPicker: () -> Unit,
    onOpenHandoffPreview: () -> Unit,
    onOpenWorkspaceFilePicker: () -> Unit,
) {
    val renderView = if (!isCompact && state.activeView == AppView.Settings) lastContentView else state.activeView
    when (renderView) {
        AppView.Usage -> Box(modifier = Modifier.fillMaxSize().then(secondaryViewModifier)) {
            UsageScreen(
                state = state,
                showMenuButton = showMenuButton,
                onOpenMenu = onOpenMenu,
                onBackToChat = { store.openView(AppView.Chat) },
                onRefresh = { sync -> store.refreshUsageDashboard(forceQuotaSync = sync) },
                onSelectWindow = store::setUsageWindow,
                onSelectDevice = store::setUsageDevice,
                onSelectPool = store::setUsagePool,
                onSelectProject = store::setUsageProject,
                onSelectGroup = store::setUsageGroup,
                onSelectSort = store::setUsageSort,
                onSearchChange = store::setUsageSearch,
                onToggleIncludeCache = store::toggleUsageIncludeCache,
                onToggleAutoRefresh = store::setUsageAutoRefresh,
                onOpenChatDetail = store::openUsageChatDetail,
                onCloseChatDetail = store::closeUsageChatDetail,
                onSaveCalibration = store::saveUsageCalibration,
                onRefreshRetiredProjects = store::refreshRetiredProjects,
                onMergeRetiredProject = { src, tgt -> store.mergeProjects(listOf(src), tgt) },
                onPurgeDeletedProject = { pid -> store.purgeDeletedUsageHistory(projectId = pid) },
                onSnapshotUsage = store::snapshotUsageLedger,
                onJumpToChat = { cid ->
                    store.openView(AppView.Chat)
                    store.selectSession(cid)
                },
                onExport = store::exportUsageToClipboard,
            )
        }

        AppView.Settings -> Box(modifier = Modifier.fillMaxSize().then(secondaryViewModifier)) {
            AgySettingsContent(
                state = state,
                store = store,
                showMenuButton = showMenuButton,
                biometricAvailable = biometricAvailable,
                isModal = false,
                onOpenMenu = onOpenMenu,
                onClose = { store.openView(lastContentView) },
            )
        }

        AppView.Chat -> ChatPane(
            state = state,
            isCompact = isCompact,
            showMenuButton = showMenuButton,
            slashMenuDismissed = slashMenuDismissed,
            onOpenMenu = onOpenMenu,
            onRenameActive = onRenameActive,
            onArchiveActive = onArchiveActive,
            onToggleInspector = { store.toggleInspector() },
            onOpenSwarmBoard = { store.selectInspectorTab(InspectorTab.Swarm) },
            onLoadEarlier = store::loadEarlierMessages,
            onOpenFileInInspector = { path ->
                store.selectInspectorTab(InspectorTab.Files)
                store.openWorkspaceFile(path, if (path.startsWith("artifacts/")) "artifacts" else "workspace")
            },
            onSaveScrollPosition = store::saveScrollPosition,
            onDraftChange = store::updateDraftText,
            onAddAttachments = store::addAttachments,
            onOpenWorkspaceFilePicker = onOpenWorkspaceFilePicker,
            onRemoveAttachment = store::removeAttachment,
            onSendPrompt = { queue -> store.sendPrompt(queueIfBusy = queue) },
            onCancelTurn = store::cancelActiveTurn,
            onProceed = store::proceedWithExecutor,
            onOpenModelPicker = onOpenModelPicker,
            onStageSwitchProvider = {
                val active = state.activeSession ?: return@ChatPane
                val target = if (active.provider == "opencode") "agy" else "opencode"
                if (target == "opencode" && !state.isOpenCodeAvailableOnNode(active.resolvedNodeId)) return@ChatPane
                store.stageHandoff(targetProvider = target)
            },
            onOpenHandoffPreview = onOpenHandoffPreview,
            onClearHandoff = store::clearStagedHandoff,
            onSendQueuedNow = store::sendQueuedNow,
            onRemoveQueued = store::removeQueued,
            onClearQueued = store::clearQueued,
            onRespondPermission = store::respondPermission,
            onRespondQuestion = store::respondQuestion,
            onClearError = store::clearError,
        )
    }
}

@Composable
private fun SidebarContent(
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
private fun AgySettingsContent(
    state: AgyAppState,
    store: AgyAppStore,
    showMenuButton: Boolean,
    biometricAvailable: Boolean,
    isModal: Boolean,
    onOpenMenu: () -> Unit,
    onClose: () -> Unit,
) {
    SettingsScreen(
        state = state,
        showMenuButton = showMenuButton,
        biometricAvailable = biometricAvailable,
        isModal = isModal,
        onOpenMenu = onOpenMenu,
        onClose = onClose,
        onSelectTab = store::setSettingsTab,
        onSetTheme = store::setThemeMode,
        onSetDensity = store::setDensityMode,
        onSetVerbosity = store::setVerbosity,
        onSetExpandThinking = store::setExpandThinking,
        onSetEnterToSend = store::setEnterToSend,
        onSetBiometric = store::setBiometricLockEnabled,
        onSetKeepAlive = store::setBackgroundKeepAliveEnabled,
        onSaveServerSettings = store::saveServerSettings,
        onResetServerSettings = store::resetServerSettings,
        onRestartLocalAcp = store::restartLocalAcp,
        onRefreshStorageStats = store::refreshStorageStats,
        onSnapshotUsage = store::snapshotUsageLedger,
        onRunStorageCleanup = store::runStorageCleanup,
        onCompactStorage = store::compactStorage,
        onRefreshNodes = store::refreshNodes,
        onCreatePairCode = store::createPairCode,
        onClearPairDialog = store::clearPairDialog,
        onRenameNode = store::renameNode,
        onUpdateNodeMachineConfig = store::updateNodeMachineConfig,
        onRotateNodeToken = store::rotateNodeToken,
        onRevokeNode = store::revokeNode,
        onRestartNodeAcp = store::restartNodeAcp,
        onTriggerNodeUpdate = store::triggerNodeUpdate,
        onSyncCustomizationsNow = store::syncCustomizationsNow,
        onRevokeAuthSession = store::revokeActiveAuthSession,
        onRotatePassword = store::rotateServerPassword,
        onRefresh = store::refreshSettings,
    )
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
private fun NodeTagPill(label: String, online: Boolean) {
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

@Composable
private fun ChatPane(
    state: AgyAppState,
    isCompact: Boolean,
    showMenuButton: Boolean,
    slashMenuDismissed: Boolean,
    onOpenMenu: () -> Unit,
    onRenameActive: () -> Unit,
    onArchiveActive: () -> Unit,
    onToggleInspector: () -> Unit,
    onOpenSwarmBoard: () -> Unit,
    onLoadEarlier: () -> Unit,
    onOpenFileInInspector: (String) -> Unit,
    onSaveScrollPosition: (String, Int, Int) -> Unit,
    onDraftChange: (String) -> Unit,
    onAddAttachments: (List<PromptAttachment>) -> Unit,
    onOpenWorkspaceFilePicker: () -> Unit,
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
    onClearError: () -> Unit,
) {
    val palette = LocalAgyPalette.current
    val densityMode = LocalAgyDensity.current
    val active = state.activeSession
    val listState = rememberLazyListState()
    val scope = rememberCoroutineScope()

    val isNearBottom by remember {
        derivedStateOf {
            val total = listState.layoutInfo.totalItemsCount
            val lastVisible = listState.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0
            total == 0 || lastVisible >= total - 2
        }
    }

    // Track last message text length so smart sticky auto-scroll follows streaming chunks smoothly
    val lastMsgTailLen = state.activeMessages.lastOrNull()?.let { m ->
        m.text.length + m.blocks.sumOf { it.proseContent.length + it.text.length + it.output.length }
    } ?: 0

    DisposableEffect(state.activeSessionId) {
        val sid = state.activeSessionId
        onDispose {
            if (sid != null) {
                onSaveScrollPosition(
                    sid,
                    listState.firstVisibleItemIndex,
                    listState.firstVisibleItemScrollOffset,
                )
            }
        }
    }

    LaunchedEffect(state.activeSessionId, state.loadingHistory) {
        val sid = state.activeSessionId
        if (!state.loadingHistory && sid != null && state.activeMessages.isNotEmpty()) {
            val saved = state.scrollPositions[sid]
            if (saved != null) {
                val maxIdx = (state.activeMessages.size + 1).coerceAtLeast(0)
                listState.scrollToItem(saved.first.coerceIn(0, maxIdx), saved.second.coerceAtLeast(0))
            } else {
                val targetIdx = (state.activeMessages.size + if (active?.busy == true) 2 else 1)
                listState.scrollToItem(targetIdx)
            }
        }
    }

    val lastMsg = state.activeMessages.lastOrNull()
    val lastMsgRole = lastMsg?.role
    val lastMsgId = lastMsg?.id
    LaunchedEffect(state.activeMessages.size, lastMsgId) {
        if (lastMsgRole == "user" && state.activeMessages.isNotEmpty()) {
            val targetIdx = (state.activeMessages.size + if (active?.busy == true) 2 else 1)
            listState.animateScrollToItem(targetIdx)
        }
    }
    LaunchedEffect(state.activeMessages.size, lastMsgTailLen, active?.busy) {
        if (isNearBottom && lastMsgRole != "user" && (state.activeMessages.isNotEmpty() || active?.busy == true)) {
            val targetIdx = (state.activeMessages.size + if (active?.busy == true) 2 else 1)
            listState.scrollToItem(targetIdx)
        }
    }

    Column(modifier = Modifier.fillMaxSize().background(palette.bgCanvas)) {
        // Compact 1:1 Topbar (.topbar: min-height 52dp, borderless icon controls)
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = if (isCompact) 10.dp else 16.dp, vertical = if (isCompact) 8.dp else 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            if (showMenuButton) {
                AgyIconButton(
                    icon = AgyIcons.SidebarPanel,
                    contentDescription = "Toggle sidebar",
                    onClick = onOpenMenu,
                )
            }
            Column(modifier = Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(
                        text = active?.displayTitle ?: "AgyRemote",
                        fontSize = 14.5.sp,
                        fontWeight = FontWeight.Medium,
                        color = palette.textPrimary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f, fill = false),
                    )
                    if (active != null && !isCompact) {
                        AgyIconButton(icon = AgyIcons.Pencil, contentDescription = "Rename", size = 24.dp, iconSize = 13.dp, onClick = onRenameActive)
                        AgyIconButton(icon = AgyIcons.Archive, contentDescription = "Archive", size = 24.dp, iconSize = 13.dp, onClick = onArchiveActive)
                    }
                }
                if (active != null) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Text(
                            text = active.displayProject,
                            fontSize = 12.sp,
                            color = palette.textSecondary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f, fill = false),
                        )
                        if (active.nodeId != null && active.nodeId != "local") {
                            NodeTagPill(
                                label = active.nodeLabel?.takeIf { it.isNotBlank() } ?: active.nodeId,
                                online = active.nodeOnline,
                            )
                        }
                    }
                }
            }

            // Borderless .topbar-btn matching public/index.html (no count badge!)
            Row(
                modifier = Modifier
                    .clip(RoundedCornerShape(8.dp))
                    .background(if (state.inspector.visible) palette.bgSurfaceHover else Color.Transparent)
                    .clickable(onClick = onToggleInspector)
                    .padding(horizontal = 9.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Icon(
                    imageVector = AgyIcons.WorkspacePanel,
                    contentDescription = "Toggle Workspace panel",
                    tint = if (state.inspector.visible) palette.textPrimary else palette.textSecondary,
                    modifier = Modifier.size(15.dp),
                )
                if (!isCompact) {
                    Text(
                        text = "Workspace",
                        fontSize = 12.5.sp,
                        fontWeight = FontWeight.Medium,
                        color = if (state.inspector.visible) palette.textPrimary else palette.textSecondary,
                    )
                }
            }
        }
        HorizontalDivider(color = palette.borderSubtle)

        // Pending permission & question banners
        state.activePendingPermissions.forEach { perm ->
            PermissionBannerView(perm = perm, onDecide = onRespondPermission)
        }
        state.activePendingQuestions.forEach { q ->
            QuestionElicitationBanner(pending = q, onSubmit = onRespondQuestion)
        }

        if (!state.errorMessage.isNullOrBlank()) {
            Surface(
                color = palette.bgSurface,
                border = BorderStroke(1.dp, palette.red),
                shape = RoundedCornerShape(8.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = if (isCompact) 10.dp else 16.dp, vertical = 6.dp),
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 7.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Text(
                        text = state.errorMessage,
                        color = palette.red,
                        fontSize = 12.5.sp,
                        modifier = Modifier.weight(1f),
                    )
                    AgyIconButton(
                        icon = AgyIcons.Close,
                        contentDescription = "Dismiss error",
                        tint = palette.textMuted,
                        size = 24.dp,
                        iconSize = 13.dp,
                        onClick = onClearError,
                    )
                }
            }
        }

        // Message Stage (.message-stage) + floating #btn-scroll-bottom FAB
        Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
            if (state.loadingHistory) {
                CircularProgressIndicator(
                    modifier = Modifier.align(Alignment.Center).size(24.dp),
                    strokeWidth = 2.dp,
                    color = palette.accent,
                )
            } else if (active == null) {
                Text(
                    text = "Select a conversation from the sidebar or start a new chat.",
                    fontSize = 13.5.sp,
                    color = palette.textMuted,
                    modifier = Modifier.align(Alignment.Center).padding(24.dp),
                )
            } else {
                val msgGap = if (densityMode == DensityMode.Compact) 12.dp else 20.dp
                val sessionFallbackChecklist = remember(state.activeMessages, state.activeChecklist) {
                    resolveFallbackChecklist(state.activeMessages, state.activeChecklist)
                }
                LazyColumn(
                    state = listState,
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(
                        horizontal = if (isCompact) 12.dp else 18.dp,
                        vertical = if (isCompact) 16.dp else 24.dp,
                    ),
                    verticalArrangement = Arrangement.spacedBy(msgGap),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    item(key = "top-pagination") {
                        if (state.activeHasMore) {
                            Box(modifier = Modifier.widthIn(max = 760.dp).fillMaxWidth(), contentAlignment = Alignment.Center) {
                                AgySurfaceButton(
                                    text = if (state.loadingEarlier) "Loading earlier turns..." else "Load earlier turns",
                                    enabled = !state.loadingEarlier,
                                    onClick = onLoadEarlier,
                                )
                            }
                        }
                    }
                    val lastAssistantIdx = state.activeMessages.indexOfLast {
                        it.role != "user" &&
                            it.role != "compaction" &&
                            it.role != "provider_switch" &&
                            it.role != "fork_banner"
                    }
                    itemsIndexed(
                        items = state.activeMessages,
                        key = { _, msg -> msg.id.ifBlank { "${msg.role}-${msg.hashCode()}" } },
                    ) { idx, msg ->
                        val isLastAsst = idx == lastAssistantIdx
                        Box(modifier = Modifier.widthIn(max = 760.dp).fillMaxWidth()) {
                            MessageItemView(
                                message = msg,
                                onOpenFile = onOpenFileInInspector,
                                verbosity = state.verbosity,
                                expandThinking = state.expandThinking,
                                isStreaming = active.busy && idx == state.activeMessages.lastIndex,
                                isLastAssistant = isLastAsst,
                                fallbackChecklist = if (isLastAsst) sessionFallbackChecklist else null,
                                onOpenSwarmBoard = onOpenSwarmBoard,
                                onAnchorBottomScroll = {
                                    if (isNearBottom && state.activeMessages.isNotEmpty()) {
                                        val targetIdx = state.activeMessages.size + if (active.busy) 2 else 1
                                        scope.launch {
                                            delay(60L)
                                            listState.animateScrollToItem(targetIdx)
                                        }
                                    }
                                },
                            )
                        }
                    }
                    if (active.busy) {
                        item(key = "streaming-status-row") {
                            val workingPhase = remember(
                                state.activeMessages,
                                state.activeCompacting,
                                state.activePendingPermissions,
                                state.activePendingQuestions,
                            ) {
                                deriveWorkingPhase(
                                    messages = state.activeMessages,
                                    compacting = state.activeCompacting,
                                    hasPendingPermissions = state.activePendingPermissions.isNotEmpty(),
                                    hasPendingQuestions = state.activePendingQuestions.isNotEmpty(),
                                )
                            }
                            Box(modifier = Modifier.widthIn(max = 760.dp).fillMaxWidth()) {
                                StreamingStatusRow(
                                    phase = workingPhase,
                                    busyStartedAt = active.busyStartedAt,
                                )
                            }
                        }
                    }
                    item(key = "bottom-anchor") { Spacer(Modifier.height(36.dp)) }
                }

                // Floating scroll-to-bottom FAB tucked cleanly at bottom-end so it never blocks prose
                if (!isNearBottom && state.activeMessages.isNotEmpty()) {
                    AgyScrollBottomFab(
                        onClick = {
                            scope.launch {
                                listState.animateScrollToItem(state.activeMessages.size + if (active.busy) 2 else 1)
                            }
                        },
                        modifier = Modifier
                            .align(Alignment.BottomEnd)
                            .padding(end = 14.dp, bottom = 12.dp),
                    )
                }
            }
        }

        // Offline / read-only cache banner above composer
        if (active != null && (state.activeOffline || !active.nodeOnline || state.activeHistorySource == "offline_cache")) {
            val offlineHost = active.nodeLabel?.takeIf { it.isNotBlank() } ?: "Device"
            Surface(
                color = palette.bgSurface,
                border = BorderStroke(1.dp, palette.border),
                shape = RoundedCornerShape(9.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = if (isCompact) 10.dp else 18.dp, vertical = 4.dp),
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 7.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Icon(AgyIcons.WifiOff, null, tint = palette.amber, modifier = Modifier.size(14.dp))
                    Text(
                        text = "$offlineHost is offline · Showing cached read-only transcript (rename & archive still work).",
                        fontSize = 12.sp,
                        color = palette.textSecondary,
                        modifier = Modifier.weight(1f),
                    )
                }
            }
        }

        // Floating Bottom Composer
        if (active != null) {
            ComposerArea(
                state = state,
                isCompact = isCompact,
                slashMenuDismissed = slashMenuDismissed,
                onDraftChange = onDraftChange,
                onAddAttachments = onAddAttachments,
                onOpenWorkspaceFilePicker = onOpenWorkspaceFilePicker,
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

private val isoUtcRe = Regex("^(\\d{4})-(\\d{2})-(\\d{2})T(\\d{2}):(\\d{2}):(\\d{2})(?:\\.(\\d{1,3})\\d*)?Z$")

/** Pure-Kotlin ISO-8601 UTC timestamp parser (e.g. `2026-11-30T18:00:00.123Z`) for live server uptime. */
internal fun parseIsoUtcMillis(iso: String): Long? {
    val m = isoUtcRe.matchEntire(iso.trim()) ?: return null
    val year = m.groupValues[1].toLongOrNull() ?: return null
    val month = m.groupValues[2].toIntOrNull() ?: return null
    val day = m.groupValues[3].toIntOrNull() ?: return null
    val hour = m.groupValues[4].toLongOrNull() ?: return null
    val min = m.groupValues[5].toLongOrNull() ?: return null
    val sec = m.groupValues[6].toLongOrNull() ?: return null
    val msStr = m.groupValues[7].padEnd(3, '0')
    val ms = msStr.toLongOrNull() ?: 0L
    if (month !in 1..12 || day !in 1..31) return null
    // Howard Hinnant's civil-from-days inverse (exact Gregorian days since 1970-01-01)
    val y = if (month <= 2) year - 1 else year
    val era = (if (y >= 0) y else y - 399) / 400
    val yoe = y - era * 400
    val doy = (153 * (month + (if (month > 2) -3 else 9)) + 2) / 5 + day - 1
    val doe = yoe * 365 + yoe / 4 - yoe / 100 + doy
    val days = era * 146097 + doe - 719468
    return ((days * 86400L + hour * 3600L + min * 60L + sec) * 1000L) + ms
}
