package org.ko6lvm.agyremote.shared.state

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import org.ko6lvm.agyremote.shared.BackgroundKeepAliveController
import org.ko6lvm.agyremote.shared.HostStateStorage
import org.ko6lvm.agyremote.shared.NativeNotificationEvent
import org.ko6lvm.agyremote.shared.PlatformNotifier
import org.ko6lvm.agyremote.shared.SharedIncomingBridge
import org.ko6lvm.agyremote.shared.copyToClipboard
import org.ko6lvm.agyremote.shared.createBackgroundKeepAliveController
import org.ko6lvm.agyremote.shared.createDefaultHostStorage
import org.ko6lvm.agyremote.shared.createPlatformNotifier
import org.ko6lvm.agyremote.shared.currentEpochMillis
import org.ko6lvm.agyremote.shared.currentEpochSeconds
import org.ko6lvm.agyremote.shared.defaultDeviceName
import org.ko6lvm.agyremote.shared.markdown.MarkdownParser
import org.ko6lvm.agyremote.shared.model.AcpStatus
import org.ko6lvm.agyremote.shared.model.AgyModelCatalog
import org.ko6lvm.agyremote.shared.model.AuthSessionInfo
import org.ko6lvm.agyremote.shared.model.BrowserListener
import org.ko6lvm.agyremote.shared.model.ConfigOption
import org.ko6lvm.agyremote.shared.model.EnvironmentResponse
import org.ko6lvm.agyremote.shared.model.FileTreeNode
import org.ko6lvm.agyremote.shared.model.GitChangesResponse
import org.ko6lvm.agyremote.shared.model.HandoffPreviewRequest
import org.ko6lvm.agyremote.shared.model.HandoffPreviewResponse
import org.ko6lvm.agyremote.shared.model.LiveChecklist
import org.ko6lvm.agyremote.shared.model.ModelState
import org.ko6lvm.agyremote.shared.model.OrchestratorState
import org.ko6lvm.agyremote.shared.model.PendingPermission
import org.ko6lvm.agyremote.shared.model.PendingQuestion
import org.ko6lvm.agyremote.shared.model.PendingSwitchPayload
import org.ko6lvm.agyremote.shared.model.PersistedAppPreferences
import org.ko6lvm.agyremote.shared.model.PersistedHostProfile
import org.ko6lvm.agyremote.shared.model.PersistedHostState
import org.ko6lvm.agyremote.shared.model.ProjectInfo
import org.ko6lvm.agyremote.shared.model.PromptAttachment
import org.ko6lvm.agyremote.shared.model.PromptSendResult
import org.ko6lvm.agyremote.shared.model.ProviderCatalogResponse
import org.ko6lvm.agyremote.shared.model.QueuedMessage
import org.ko6lvm.agyremote.shared.model.QuotaResponse
import org.ko6lvm.agyremote.shared.model.ServerInfo
import org.ko6lvm.agyremote.shared.model.ServerSettings
import org.ko6lvm.agyremote.shared.model.TurnMetrics
import org.ko6lvm.agyremote.shared.model.isGenericSessionTitle
import org.ko6lvm.agyremote.shared.model.SessionHistoryResponse
import org.ko6lvm.agyremote.shared.model.SessionSummary
import org.ko6lvm.agyremote.shared.model.SlashCommandItem
import org.ko6lvm.agyremote.shared.model.SwarmStateResponse
import org.ko6lvm.agyremote.shared.model.TurnMessage
import org.ko6lvm.agyremote.shared.model.UrlNormalizer
import org.ko6lvm.agyremote.shared.model.UsageChatDetailResponse
import org.ko6lvm.agyremote.shared.model.UsageOverviewResponse
import org.ko6lvm.agyremote.shared.model.UsageQuotaConfig
import org.ko6lvm.agyremote.shared.model.UsageResponse
import org.ko6lvm.agyremote.shared.model.UsageSnapshot
import org.ko6lvm.agyremote.shared.model.WorkspaceEntry
import org.ko6lvm.agyremote.shared.model.WorkspaceFileResponse
import org.ko6lvm.agyremote.shared.model.WsEnvelope
import org.ko6lvm.agyremote.shared.net.AcpSocketClient
import org.ko6lvm.agyremote.shared.net.AgyApiClient
import org.ko6lvm.agyremote.shared.net.AgyApiException
import org.ko6lvm.agyremote.shared.net.AgyJson
import org.ko6lvm.agyremote.shared.net.TerminalSocketClient
import org.ko6lvm.agyremote.shared.net.WsConnectionState
import org.ko6lvm.agyremote.shared.terminal.TerminalBuffer
import org.ko6lvm.agyremote.shared.ui.theme.DensityMode
import org.ko6lvm.agyremote.shared.ui.theme.ThemeMode

enum class AppView { Chat, Usage, Settings }

enum class ProviderFilter { All, Agy, OpenCode }

enum class InspectorTab(val label: String) {
    Environment("Environment"),
    Changes("Changes"),
    Files("Files"),
    Swarm("Swarm"),
    Terminal("Terminal"),
    Browser("Browser"),
}

data class StagedHandoffState(
    val targetProvider: String,
    val targetModel: String = "",
    val targetEffort: String = "",
    val userMode: String = "",
    val modelState: ModelState? = null,
    val toModelLabel: String = "",
    val mode: String = "balanced",
    val cwd: String = "",
    val artifactNames: List<String>? = null,
    val preview: HandoffPreviewResponse? = null,
    val customBriefMarkdown: String? = null,
    val loadingPreview: Boolean = false,
)

data class InspectorState(
    val visible: Boolean = false,
    val activeTab: InspectorTab = InspectorTab.Environment,
    val environment: EnvironmentResponse? = null,
    val loadingEnvironment: Boolean = false,
    val quota: QuotaResponse? = null,
    val syncingQuota: Boolean = false,
    val changes: GitChangesResponse? = null,
    val loadingChanges: Boolean = false,
    val rootTree: List<FileTreeNode> = emptyList(),
    val treeNoWorkspace: Boolean = false,
    val folderChildren: Map<String, List<FileTreeNode>> = emptyMap(),
    val loadingFiles: Boolean = false,
    val openFile: WorkspaceFileResponse? = null,
    val openFileHighlightLines: IntRange? = null,
    val loadingOpenFile: Boolean = false,
    val swarm: SwarmStateResponse? = null,
    val loadingSwarm: Boolean = false,
    val swarmSubView: String = "board",
    val terminalWsState: WsConnectionState = WsConnectionState.Disconnected,
    val terminalCwd: String = "",
    val terminalExited: Boolean = false,
    val terminalExitCode: Int? = null,
    val terminalRevision: Long = 0L,
    val browserListeners: List<BrowserListener> = emptyList(),
    val loadingListeners: Boolean = false,
    val selectedBrowserPort: Int? = null,
    val browserPath: String = "/",
) {
    fun clearedForSessionSwitch(): InspectorState = copy(
        environment = null,
        changes = null,
        rootTree = emptyList(),
        treeNoWorkspace = false,
        folderChildren = emptyMap(),
        openFile = null,
        openFileHighlightLines = null,
        swarm = null,
        swarmSubView = "board",
    )
}

data class UsageUiState(
    val window: String = "24h",
    val group: String = "grouped",
    val pool: String = "all",
    val project: String = "all",
    val sortBy: String = "cost",
    val sortDir: String = "desc",
    val searchQuery: String = "",
    val includeCache: Boolean = true,
    val overview: UsageOverviewResponse? = null,
    val usage: UsageResponse? = null,
    val quota: QuotaResponse? = null,
    val config: UsageQuotaConfig? = null,
    val chatDetail: UsageChatDetailResponse? = null,
    val loading: Boolean = false,
    val loadingDetail: Boolean = false,
    val syncingQuota: Boolean = false,
    val statusNotice: String? = null,
)

data class ProjectSessionGroup(
    val key: String,
    val label: String,
    val cwd: String,
    val sessions: List<SessionSummary>,
)

data class SettingsUiState(
    val settings: ServerSettings? = null,
    val authSessions: List<AuthSessionInfo> = emptyList(),
    val loading: Boolean = false,
    val saving: Boolean = false,
    val statusMessage: String? = null,
)

data class AgyAppState(
    val authenticated: Boolean = false,
    val connecting: Boolean = false,
    val activeView: AppView = AppView.Chat,
    val themeMode: ThemeMode = ThemeMode.System,
    val densityMode: DensityMode = DensityMode.Comfortable,
    val verbosity: String = "low",
    val expandThinking: Boolean = false,
    val enterToSend: Boolean = true,
    val biometricLocked: Boolean = false,
    val biometricLockEnabled: Boolean = false,
    val backgroundKeepAliveEnabled: Boolean = true,
    val baseUrl: String = "",
    val bearerToken: String = "",
    val extraHeaders: Map<String, String> = emptyMap(),
    val savedProfiles: List<PersistedHostProfile> = emptyList(),
    val errorMessage: String? = null,
    val wsState: WsConnectionState = WsConnectionState.Disconnected,
    val serverInfo: ServerInfo? = null,
    val acpStatus: AcpStatus? = null,
    val workspaces: List<WorkspaceEntry> = emptyList(),
    val projects: List<ProjectInfo> = emptyList(),
    val skillCommands: List<SlashCommandItem> = emptyList(),
    val sessions: List<SessionSummary> = emptyList(),
    val providerFilter: ProviderFilter = ProviderFilter.All,
    val projectFilterKey: String = "all",
    val sessionSearchQuery: String = "",
    val showArchived: Boolean = false,
    val unreadSessionIds: Set<String> = emptySet(),
    val activeSessionId: String? = null,
    val activeMessages: List<TurnMessage> = emptyList(),
    val activeHasMore: Boolean = false,
    val activeNextBefore: Int? = null,
    val activeConfigOptions: List<ConfigOption> = emptyList(),
    val activeAvailableCommands: List<SlashCommandItem> = emptyList(),
    val activeModelState: ModelState? = null,
    val activeUsage: UsageSnapshot? = null,
    val activeChecklist: LiveChecklist? = null,
    val awaitingProceed: Boolean = false,
    val queuedMessages: List<QueuedMessage> = emptyList(),
    val activeCompacting: Boolean = false,
    val activeAcpAttached: Boolean = false,
    val attachingSession: Boolean = false,
    val loadingHistory: Boolean = false,
    val loadingEarlier: Boolean = false,
    val sendingPrompt: Boolean = false,
    val draftText: String = "",
    val pendingAttachments: List<PromptAttachment> = emptyList(),
    val stagedHandoff: StagedHandoffState? = null,
    val providerCatalogs: Map<String, ProviderCatalogResponse> = emptyMap(),
    val pinnedOpenCodeModels: List<String> = emptyList(),
    val pendingPermissions: List<PendingPermission> = emptyList(),
    val pendingQuestions: List<PendingQuestion> = emptyList(),
    val inspector: InspectorState = InspectorState(),
    val usageUi: UsageUiState = UsageUiState(),
    val settingsUi: SettingsUiState = SettingsUiState(),
) {
    val activeSession: SessionSummary?
        get() = sessions.firstOrNull { it.sessionId == activeSessionId }

    val mergedSlashCommands: List<SlashCommandItem>
        get() {
            val seen = mutableSetOf<String>()
            val out = mutableListOf<SlashCommandItem>()
            for (cmd in activeAvailableCommands + skillCommands) {
                val n = cmd.name.trim()
                if (n.isNotEmpty() && seen.add(n.lowercase())) {
                    out.add(cmd.copy(name = if (n.startsWith("/")) n else "/$n"))
                }
            }
            val provider = activeSession?.provider?.ifBlank { "agy" } ?: "agy"
            if (provider == "agy") {
                val clientSwarmCmds = listOf(
                    SlashCommandItem(name = "/swarm board", desc = "Open the live Swarm Board panel (Alt+S)"),
                    SlashCommandItem(name = "/swarm graph", desc = "Open the Swarm Mention Graph & Playback panel"),
                )
                for (cmd in clientSwarmCmds) {
                    if (seen.add(cmd.name.lowercase())) {
                        out.add(cmd)
                    }
                }
            }
            return out
        }

    val filteredSessions: List<SessionSummary>
        get() {
            val q = sessionSearchQuery.trim().lowercase()
            return sessions.filter { s ->
                (showArchived || !s.archived) &&
                    (projectFilterKey == "all" ||
                        s.projectKey == projectFilterKey ||
                        s.displayProject == projectFilterKey) &&
                    when (providerFilter) {
                        ProviderFilter.All -> true
                        ProviderFilter.Agy -> s.provider == "agy"
                        ProviderFilter.OpenCode -> s.provider == "opencode"
                    } &&
                    (q.isEmpty() ||
                        s.displayTitle.lowercase().contains(q) ||
                        s.displayProject.lowercase().contains(q) ||
                        s.cwd.lowercase().contains(q))
            }
        }

    val groupedSessions: Map<String, List<SessionSummary>>
        get() = filteredSessions.groupBy { it.displayProject }

    /** Groups sessions by canonical projectKey (preventing same-basename folder collisions). */
    val groupedProjectSessions: List<ProjectSessionGroup>
        get() {
            val byKey = linkedMapOf<String, MutableList<SessionSummary>>()
            for (s in filteredSessions) {
                val key = s.projectKey.ifBlank { s.cwd.ifBlank { "__unassigned__" } }
                byKey.getOrPut(key) { mutableListOf() }.add(s)
            }
            val labelCounts = byKey.values.groupingBy { it.first().displayProject }.eachCount()
            return byKey.map { (key, list) ->
                val first = list.first()
                val baseLabel = first.displayProject
                val disambiguated = if ((labelCounts[baseLabel] ?: 0) > 1 && first.cwd.isNotBlank()) {
                    val parent = first.cwd.substringBeforeLast('/', "").substringAfterLast('/')
                    if (parent.isNotBlank()) "$baseLabel ($parent)" else baseLabel
                } else {
                    baseLabel
                }
                ProjectSessionGroup(key = key, label = disambiguated, cwd = first.cwd, sessions = list)
            }
        }

    val activePendingPermissions: List<PendingPermission>
        get() = pendingPermissions.filter { it.sessionId.isBlank() || it.sessionId == activeSessionId }

    val activePendingQuestions: List<PendingQuestion>
        get() = pendingQuestions.filter { it.sessionId.isBlank() || it.sessionId == activeSessionId }

    fun withClearedActiveSession(nextSessionId: String? = null): AgyAppState = copy(
        activeSessionId = nextSessionId,
        activeMessages = emptyList(),
        activeHasMore = false,
        activeNextBefore = null,
        activeConfigOptions = emptyList(),
        activeAvailableCommands = emptyList(),
        activeModelState = null,
        activeUsage = null,
        activeChecklist = null,
        awaitingProceed = false,
        queuedMessages = emptyList(),
        activeCompacting = false,
        activeAcpAttached = false,
        attachingSession = false,
        loadingHistory = false,
        loadingEarlier = false,
        stagedHandoff = null,
        inspector = inspector.clearedForSessionSwitch(),
    )
}

class AgyAppStore(
    private val storage: HostStateStorage = createDefaultHostStorage(),
    private val scope: CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.Default),
    private val apiFactory: (String, String, Map<String, String>) -> AgyApiClient = { url, token, headers ->
        AgyApiClient(baseUrl = url, bearerToken = token, extraHeaders = headers)
    },
    private val socketClient: AcpSocketClient = AcpSocketClient(scope),
    private val terminalSocketClient: TerminalSocketClient = TerminalSocketClient(scope),
    private val notifier: PlatformNotifier = createPlatformNotifier(),
    private val keepAlive: BackgroundKeepAliveController = createBackgroundKeepAliveController(),
) {
    private val _state = MutableStateFlow(AgyAppState())
    val state: StateFlow<AgyAppState> = _state.asStateFlow()

    val terminalBuffer: TerminalBuffer = TerminalBuffer(
        cols = 100,
        rows = 30,
        onReply = { reply -> terminalSocketClient.sendInput(reply) },
    )

    private var api: AgyApiClient? = null
    private var tailPatchJob: Job? = null
    private var pendingTailSessionId: String? = null
    private var pendingTailMessage: TurnMessage? = null
    private var hadConnectedWs: Boolean = false
    private val sessionWsSeq: MutableMap<String, Long> = mutableMapOf()

    init {
        val prefs = storage.loadPreferences()
        _state.update {
            it.copy(
                savedProfiles = prefs.profiles,
                pinnedOpenCodeModels = prefs.pinnedOpenCodeModels,
                biometricLockEnabled = prefs.biometricLockEnabled,
                backgroundKeepAliveEnabled = prefs.backgroundKeepAliveEnabled,
                themeMode = ThemeMode.fromId(prefs.themeMode),
                densityMode = DensityMode.fromId(prefs.densityMode),
                verbosity = prefs.verbosity.takeIf { v -> v in setOf("low", "normal", "verbose") } ?: "low",
                expandThinking = prefs.expandThinking,
                enterToSend = prefs.enterToSend,
            )
        }

        scope.launch {
            socketClient.connectionState.collect { wsState ->
                val prevWs = _state.value.wsState
                _state.update { it.copy(wsState = wsState) }
                if (wsState == WsConnectionState.Connected) {
                    if (hadConnectedWs && prevWs != WsConnectionState.Connected) {
                        reconcileActiveSession()
                        refreshSessions()
                    }
                    hadConnectedWs = true
                }
                updateKeepAliveService()
            }
        }
        scope.launch {
            socketClient.events.collect { event ->
                applyWsEvent(event)
            }
        }
        scope.launch {
            terminalSocketClient.connectionState.collect { tState ->
                _state.update { it.copy(inspector = it.inspector.copy(terminalWsState = tState)) }
            }
        }
        scope.launch {
            terminalSocketClient.events.collect { evt ->
                applyTerminalEvent(evt)
            }
        }
        scope.launch {
            SharedIncomingBridge.pending.collect { incoming ->
                if (incoming != null) {
                    val consumed = SharedIncomingBridge.consume() ?: return@collect
                    _state.update { st ->
                        val nextDraft = if (!consumed.text.isNullOrBlank()) {
                            if (st.draftText.isBlank()) consumed.text else "${st.draftText}\n${consumed.text}"
                        } else st.draftText
                        val nextAtt = if (consumed.attachment != null) {
                            st.pendingAttachments + consumed.attachment
                        } else st.pendingAttachments
                        st.copy(draftText = nextDraft, pendingAttachments = nextAtt)
                    }
                }
            }
        }

        val saved = storage.load()
        if (saved != null && saved.baseUrl.isNotBlank() && saved.token.isNotBlank()) {
            if (prefs.biometricLockEnabled) {
                _state.update { it.copy(baseUrl = saved.baseUrl, biometricLocked = true) }
            } else {
                restoreSavedSession(saved)
            }
        }
    }

    fun unlockAfterBiometric() {
        _state.update { it.copy(biometricLocked = false) }
        val saved = storage.load()
        if (saved != null && saved.baseUrl.isNotBlank() && saved.token.isNotBlank()) {
            restoreSavedSession(saved)
        }
    }

    fun setBiometricLockEnabled(enabled: Boolean) {
        _state.update { it.copy(biometricLockEnabled = enabled) }
        persistPreferences()
    }

    fun setBackgroundKeepAliveEnabled(enabled: Boolean) {
        _state.update { it.copy(backgroundKeepAliveEnabled = enabled) }
        persistPreferences()
        updateKeepAliveService()
    }

    private fun updateKeepAliveService() {
        val st = _state.value
        val busyCount = st.sessions.count { it.busy }
        val shouldRun = st.authenticated && (busyCount > 0 || (st.backgroundKeepAliveEnabled && st.wsState == WsConnectionState.Connected))
        val text = when {
            busyCount > 0 -> "$busyCount active turn${if (busyCount > 1) "s" else ""} running"
            else -> "Connected to ${st.baseUrl.removePrefix("https://").removePrefix("http://")}"
        }
        keepAlive.setActive(shouldRun, text)
    }

    private fun restoreSavedSession(saved: PersistedHostState) {
        scope.launch {
            _state.update {
                it.copy(
                    connecting = true,
                    baseUrl = saved.baseUrl,
                    extraHeaders = saved.extraHeaders,
                    errorMessage = null,
                )
            }
            val client = apiFactory(saved.baseUrl, saved.token, saved.extraHeaders)
            runCatching {
                // Silent token refresh if expiring within 7 days
                val nowSec = currentEpochSeconds()
                var activeSaved = saved
                if (saved.expiresAt > 0L && (saved.expiresAt - nowSec) < 7L * 86_400L) {
                    runCatching { client.refreshToken() }.onSuccess { ref ->
                        if (ref.token.isNotBlank()) {
                            activeSaved = saved.copy(
                                token = ref.token,
                                sid = ref.sid.ifBlank { saved.sid },
                                expiresAt = ref.expiresAt,
                            )
                            storage.save(activeSaved)
                            upsertSavedProfile(activeSaved)
                        }
                    }
                }
                val boot = client.bootstrap()
                Pair(activeSaved, boot)
            }.onSuccess { (activeSaved, boot) ->
                api?.close()
                api = client
                _state.update {
                    val switchingHostOrMissing =
                        (it.baseUrl.isNotBlank() && it.baseUrl != client.baseUrl) ||
                            (it.activeSessionId != null && boot.sessions.none { s -> s.sessionId == it.activeSessionId })
                    val base = if (switchingHostOrMissing) it.withClearedActiveSession(null) else it
                    base.copy(
                        authenticated = true,
                        connecting = false,
                        biometricLocked = false,
                        baseUrl = client.baseUrl,
                        bearerToken = activeSaved.token,
                        extraHeaders = activeSaved.extraHeaders,
                        serverInfo = boot.server,
                        acpStatus = boot.acp,
                        workspaces = boot.workspaces,
                        projects = boot.projects,
                        skillCommands = boot.skillCommands,
                        sessions = boot.sessions,
                    )
                }
                socketClient.connect(client.baseUrl, activeSaved.token, activeSaved.extraHeaders)
                updateKeepAliveService()
            }.onFailure { err ->
                client.close()
                _state.update {
                    it.copy(
                        authenticated = false,
                        connecting = false,
                        baseUrl = saved.baseUrl,
                        errorMessage = "Session expired or server unreachable: ${err.message}",
                    )
                }
            }
        }
    }

    fun switchToProfile(profile: PersistedHostProfile) {
        if (profile.token.isNotBlank()) {
            val hostState = PersistedHostState(
                baseUrl = profile.baseUrl,
                token = profile.token,
                sid = profile.sid,
                expiresAt = profile.expiresAt,
                deviceName = profile.deviceName,
                extraHeaders = profile.extraHeaders,
            )
            storage.save(hostState)
            restoreSavedSession(hostState)
        } else {
            _state.update { it.copy(baseUrl = profile.baseUrl, extraHeaders = profile.extraHeaders) }
        }
    }

    fun removeSavedProfile(baseUrl: String) {
        _state.update { st ->
            st.copy(savedProfiles = st.savedProfiles.filterNot { it.baseUrl == baseUrl })
        }
        persistPreferences()
    }

    private fun upsertSavedProfile(host: PersistedHostState) {
        val label = host.baseUrl.removePrefix("https://").removePrefix("http://")
        val profile = PersistedHostProfile(
            id = host.baseUrl,
            label = label,
            baseUrl = host.baseUrl,
            token = host.token,
            sid = host.sid,
            expiresAt = host.expiresAt,
            deviceName = host.deviceName,
            extraHeaders = host.extraHeaders,
            lastUsedAt = currentEpochMillis(),
        )
        _state.update { st ->
            val filtered = st.savedProfiles.filterNot { it.baseUrl == host.baseUrl }
            st.copy(savedProfiles = listOf(profile) + filtered)
        }
        persistPreferences()
    }

    private fun persistPreferences() {
        val st = _state.value
        storage.savePreferences(
            PersistedAppPreferences(
                activeBaseUrl = st.baseUrl,
                profiles = st.savedProfiles,
                pinnedOpenCodeModels = st.pinnedOpenCodeModels,
                biometricLockEnabled = st.biometricLockEnabled,
                backgroundKeepAliveEnabled = st.backgroundKeepAliveEnabled,
                themeMode = st.themeMode.id,
                densityMode = st.densityMode.id,
                verbosity = st.verbosity,
                expandThinking = st.expandThinking,
                enterToSend = st.enterToSend,
            ),
        )
    }

    fun setThemeMode(mode: ThemeMode) {
        _state.update { it.copy(themeMode = mode) }
        persistPreferences()
    }

    fun setDensityMode(mode: DensityMode) {
        _state.update { it.copy(densityMode = mode) }
        persistPreferences()
    }

    fun setVerbosity(verbosity: String) {
        val norm = if (verbosity in setOf("low", "normal", "verbose")) verbosity else "low"
        _state.update { it.copy(verbosity = norm) }
        persistPreferences()
    }

    fun setExpandThinking(enabled: Boolean) {
        _state.update { it.copy(expandThinking = enabled) }
        persistPreferences()
    }

    fun setEnterToSend(enabled: Boolean) {
        _state.update { it.copy(enterToSend = enabled) }
        persistPreferences()
    }

    fun setBrowserPath(path: String) {
        val clean = path.trim().let { if (it.isEmpty()) "/" else if (it.startsWith("/")) it else "/$it" }
        _state.update { it.copy(inspector = it.inspector.copy(browserPath = clean)) }
    }

    fun attachWorkspaceFile(relPath: String, source: String = "workspace") {
        val currentApi = api ?: return
        val session = _state.value.activeSession ?: return
        scope.launch {
            runCatching {
                currentApi.getWorkspaceFile(session.cwd, session.sessionId, relPath, source)
            }.onSuccess { file ->
                if (file.binary) {
                    _state.update { it.copy(errorMessage = "Cannot attach binary file as text") }
                    return@onSuccess
                }
                val resolvedPath = if (file.source == "artifacts" || session.cwd.isBlank()) {
                    file.path
                } else {
                    "${session.cwd.trimEnd('/')}/${file.path.trimStart('/')}"
                }
                addAttachment(
                    PromptAttachment(
                        kind = "file",
                        name = file.path,
                        path = resolvedPath,
                        mimeType = "text/plain",
                        text = file.content,
                        size = file.content.encodeToByteArray().size,
                    ),
                )
            }.onFailure { err ->
                _state.update { it.copy(errorMessage = err.message ?: "Failed to attach file") }
            }
        }
    }

    fun openStepTimelineForActiveSession() {
        val sid = _state.value.activeSessionId ?: return
        openView(AppView.Usage)
        openUsageChatDetail(sid)
    }

    fun setProjectFilter(projectKey: String) {
        _state.update { it.copy(projectFilterKey = projectKey) }
    }

    fun openView(view: AppView) {
        _state.update { it.copy(activeView = view) }
        when (view) {
            AppView.Usage -> refreshUsageDashboard()
            AppView.Settings -> refreshSettings()
            AppView.Chat -> Unit
        }
    }

    fun createWorkspaceFolder(parentDir: String, name: String, initGit: Boolean = true) {
        val currentApi = api ?: return
        scope.launch {
            runCatching {
                currentApi.createWorkspace(parentDir = parentDir, name = name, initGit = initGit)
            }.onSuccess { resp ->
                _state.update { st ->
                    st.copy(
                        workspaces = if (resp.workspaces.isNotEmpty()) resp.workspaces else st.workspaces,
                        errorMessage = null,
                    )
                }
                refreshSessions()
            }.onFailure { err ->
                _state.update { it.copy(errorMessage = err.message ?: "Failed to create folder") }
            }
        }
    }

    // --- Phase 5: Usage & Quota Analytics Actions ---

    fun refreshUsageDashboard(forceQuotaSync: Boolean = false) {
        val currentApi = api ?: return
        val u = _state.value.usageUi
        _state.update {
            it.copy(
                usageUi = it.usageUi.copy(
                    loading = true,
                    syncingQuota = forceQuotaSync,
                    statusNotice = null,
                ),
            )
        }
        scope.launch {
            runCatching {
                val overview = currentApi.getUsageOverview(group = u.group)
                val usage = currentApi.getUsage(
                    since = u.window,
                    group = u.group,
                    pool = u.pool,
                    project = u.project,
                    query = u.searchQuery,
                    sort = u.sortBy,
                    dir = u.sortDir,
                )
                val quota = runCatching {
                    if (forceQuotaSync) currentApi.syncQuota() else currentApi.getQuota(refresh = true)
                }.getOrNull()
                val cfg = runCatching { currentApi.getUsageConfig() }.getOrNull()
                Triple(Pair(overview, usage), quota, cfg)
            }.onSuccess { (ovUs, quota, cfg) ->
                _state.update { st ->
                    st.copy(
                        usageUi = st.usageUi.copy(
                            overview = ovUs.first,
                            usage = ovUs.second,
                            quota = quota ?: st.usageUi.quota,
                            config = cfg ?: st.usageUi.config,
                            loading = false,
                            syncingQuota = false,
                        ),
                    )
                }
            }.onFailure { err ->
                _state.update { st ->
                    st.copy(
                        usageUi = st.usageUi.copy(
                            loading = false,
                            syncingQuota = false,
                            statusNotice = err.message ?: "Failed to load usage",
                        ),
                    )
                }
            }
        }
    }

    fun setUsageWindow(window: String) {
        _state.update { it.copy(usageUi = it.usageUi.copy(window = window)) }
        refreshUsageDashboard()
    }

    fun setUsagePool(pool: String) {
        _state.update { it.copy(usageUi = it.usageUi.copy(pool = pool)) }
        refreshUsageDashboard()
    }

    fun setUsageProject(project: String) {
        _state.update { it.copy(usageUi = it.usageUi.copy(project = project)) }
        refreshUsageDashboard()
    }

    fun setUsageGroup(group: String) {
        _state.update { it.copy(usageUi = it.usageUi.copy(group = group)) }
        refreshUsageDashboard()
    }

    fun setUsageSort(sortBy: String) {
        _state.update { st ->
            val cur = st.usageUi
            val nextDir = if (cur.sortBy == sortBy && cur.sortDir == "desc") "asc" else "desc"
            st.copy(usageUi = cur.copy(sortBy = sortBy, sortDir = nextDir))
        }
        refreshUsageDashboard()
    }

    fun setUsageSearch(query: String) {
        _state.update { it.copy(usageUi = it.usageUi.copy(searchQuery = query)) }
        refreshUsageDashboard()
    }

    fun toggleUsageIncludeCache() {
        _state.update { it.copy(usageUi = it.usageUi.copy(includeCache = !it.usageUi.includeCache)) }
    }

    fun openUsageChatDetail(cid: String) {
        val currentApi = api ?: return
        val u = _state.value.usageUi
        _state.update { it.copy(usageUi = it.usageUi.copy(loadingDetail = true)) }
        scope.launch {
            runCatching {
                currentApi.getUsageChatDetail(cid = cid, since = u.window, group = u.group, pool = u.pool)
            }.onSuccess { detail ->
                _state.update { it.copy(usageUi = it.usageUi.copy(chatDetail = detail, loadingDetail = false)) }
            }.onFailure { err ->
                _state.update {
                    it.copy(
                        usageUi = it.usageUi.copy(
                            loadingDetail = false,
                            statusNotice = err.message ?: "Failed to load chat timeline",
                        ),
                    )
                }
            }
        }
    }

    fun closeUsageChatDetail() {
        _state.update { it.copy(usageUi = it.usageUi.copy(chatDetail = null)) }
    }

    fun saveUsageCalibration(cfg: UsageQuotaConfig) {
        val currentApi = api ?: return
        scope.launch {
            runCatching { currentApi.saveUsageConfig(cfg) }
                .onSuccess { saved ->
                    _state.update {
                        it.copy(usageUi = it.usageUi.copy(config = saved, statusNotice = "Calibration saved"))
                    }
                    refreshUsageDashboard()
                }
                .onFailure { err ->
                    _state.update {
                        it.copy(usageUi = it.usageUi.copy(statusNotice = err.message ?: "Save failed"))
                    }
                }
        }
    }

    fun exportUsageToClipboard(format: String) {
        val currentApi = api ?: return
        val u = _state.value.usageUi
        scope.launch {
            runCatching {
                currentApi.exportUsageRaw(
                    format = format,
                    since = u.window,
                    group = u.group,
                    pool = u.pool,
                    project = u.project,
                    query = u.searchQuery,
                )
            }.onSuccess { payload ->
                copyToClipboard(payload)
                _state.update {
                    it.copy(usageUi = it.usageUi.copy(statusNotice = "Copied ${format.uppercase()} (${payload.length} chars) to clipboard"))
                }
            }.onFailure { err ->
                _state.update {
                    it.copy(usageUi = it.usageUi.copy(statusNotice = err.message ?: "Export failed"))
                }
            }
        }
    }

    // --- Phase 5: Settings & Active Sessions Actions ---

    fun refreshSettings() {
        val currentApi = api ?: return
        _state.update { it.copy(settingsUi = it.settingsUi.copy(loading = true, statusMessage = null)) }
        scope.launch {
            runCatching {
                val settings = currentApi.getSettings()
                val sessions = runCatching { currentApi.listAuthSessions().sessions }.getOrDefault(emptyList())
                Pair(settings, sessions)
            }.onSuccess { (settings, sessions) ->
                _state.update {
                    it.copy(settingsUi = it.settingsUi.copy(settings = settings, authSessions = sessions, loading = false))
                }
            }.onFailure { err ->
                _state.update {
                    it.copy(settingsUi = it.settingsUi.copy(loading = false, statusMessage = err.message ?: "Failed to load settings"))
                }
            }
        }
    }

    fun saveServerSettings(patch: JsonObject) {
        val currentApi = api ?: return
        _state.update { it.copy(settingsUi = it.settingsUi.copy(saving = true, statusMessage = null)) }
        scope.launch {
            runCatching { currentApi.saveSettings(patch) }
                .onSuccess { updated ->
                    _state.update {
                        it.copy(
                            settingsUi = it.settingsUi.copy(
                                settings = updated,
                                saving = false,
                                statusMessage = "Settings saved",
                            ),
                        )
                    }
                }
                .onFailure { err ->
                    _state.update {
                        it.copy(
                            settingsUi = it.settingsUi.copy(
                                saving = false,
                                statusMessage = err.message ?: "Failed to save settings",
                            ),
                        )
                    }
                }
        }
    }

    fun resetServerSettings() {
        val currentApi = api ?: return
        _state.update { it.copy(settingsUi = it.settingsUi.copy(saving = true, statusMessage = null)) }
        scope.launch {
            runCatching { currentApi.resetSettings() }
                .onSuccess { updated ->
                    _state.update {
                        it.copy(
                            settingsUi = it.settingsUi.copy(
                                settings = updated,
                                saving = false,
                                statusMessage = "Settings reset to defaults",
                            ),
                        )
                    }
                }
                .onFailure { err ->
                    _state.update {
                        it.copy(settingsUi = it.settingsUi.copy(saving = false, statusMessage = err.message))
                    }
                }
        }
    }

    fun revokeActiveAuthSession(sid: String) {
        val currentApi = api ?: return
        scope.launch {
            runCatching { currentApi.revokeAuthSession(sid) }
                .onSuccess {
                    val refreshed = runCatching { currentApi.listAuthSessions().sessions }.getOrDefault(emptyList())
                    _state.update {
                        it.copy(settingsUi = it.settingsUi.copy(authSessions = refreshed, statusMessage = "Session revoked"))
                    }
                }
                .onFailure { err ->
                    _state.update {
                        it.copy(settingsUi = it.settingsUi.copy(statusMessage = err.message ?: "Revoke failed"))
                    }
                }
        }
    }

    fun rotateServerPassword(currentPassword: String, newPassword: String) {
        val currentApi = api ?: return
        _state.update { it.copy(settingsUi = it.settingsUi.copy(saving = true, statusMessage = null)) }
        scope.launch {
            runCatching { currentApi.rotatePassword(currentPassword, newPassword) }
                .onSuccess { res ->
                    if (res.token.isNotBlank()) {
                        val saved = storage.load()
                        if (saved != null) {
                            val updatedHost = saved.copy(token = res.token, sid = res.sid.ifBlank { saved.sid }, expiresAt = res.expiresAt)
                            storage.save(updatedHost)
                            upsertSavedProfile(updatedHost)
                        }
                        _state.update { it.copy(bearerToken = res.token) }
                    }
                    refreshSettings()
                    _state.update {
                        it.copy(settingsUi = it.settingsUi.copy(saving = false, statusMessage = "Password updated"))
                    }
                }
                .onFailure { err ->
                    _state.update {
                        it.copy(settingsUi = it.settingsUi.copy(saving = false, statusMessage = err.message ?: "Password update failed"))
                    }
                }
        }
    }

    fun login(
        rawServerUrl: String,
        password: String,
        deviceName: String = defaultDeviceName(),
        extraHeaders: Map<String, String> = emptyMap(),
    ) {
        scope.launch {
            val normalizedUrl = runCatching { UrlNormalizer.normalizeBaseUrl(rawServerUrl) }
                .getOrElse { err ->
                    _state.update { it.copy(errorMessage = err.message ?: "Invalid server URL") }
                    return@launch
                }

            _state.update { it.copy(connecting = true, baseUrl = normalizedUrl, errorMessage = null) }
            val client = apiFactory(normalizedUrl, "", extraHeaders)
            runCatching {
                val loginResp = client.login(password = password, deviceName = deviceName)
                val boot = client.bootstrap()
                Pair(loginResp, boot)
            }.onSuccess { (loginResp, boot) ->
                api?.close()
                api = client
                val persisted = PersistedHostState(
                    baseUrl = client.baseUrl,
                    token = loginResp.token,
                    sid = loginResp.sid,
                    expiresAt = loginResp.expiresAt,
                    deviceName = deviceName,
                    extraHeaders = extraHeaders,
                )
                storage.save(persisted)
                upsertSavedProfile(persisted)
                _state.update {
                    it.withClearedActiveSession(null).copy(
                        authenticated = true,
                        connecting = false,
                        biometricLocked = false,
                        baseUrl = client.baseUrl,
                        bearerToken = loginResp.token,
                        extraHeaders = extraHeaders,
                        errorMessage = null,
                        serverInfo = boot.server,
                        acpStatus = boot.acp,
                        workspaces = boot.workspaces,
                        projects = boot.projects,
                        skillCommands = boot.skillCommands,
                        sessions = boot.sessions,
                    )
                }
                socketClient.connect(client.baseUrl, loginResp.token, extraHeaders)
                updateKeepAliveService()
            }.onFailure { err ->
                client.close()
                _state.update {
                    it.copy(
                        authenticated = false,
                        connecting = false,
                        errorMessage = err.message ?: "Login failed",
                    )
                }
            }
        }
    }

    fun logout() {
        scope.launch {
            keepAlive.setActive(false, "")
            socketClient.disconnect()
            terminalSocketClient.disconnect()
            api?.logout()
            api?.close()
            api = null
            storage.clear()
            _state.update { prev ->
                AgyAppState(
                    baseUrl = prev.baseUrl,
                    savedProfiles = prev.savedProfiles.map {
                        if (it.baseUrl == prev.baseUrl) it.copy(token = "") else it
                    },
                    pinnedOpenCodeModels = prev.pinnedOpenCodeModels,
                    biometricLockEnabled = prev.biometricLockEnabled,
                    backgroundKeepAliveEnabled = prev.backgroundKeepAliveEnabled,
                )
            }
            persistPreferences()
        }
    }

    fun setProviderFilter(filter: ProviderFilter) {
        _state.update { it.copy(providerFilter = filter) }
    }

    fun setSessionSearchQuery(query: String) {
        _state.update { it.copy(sessionSearchQuery = query) }
    }

    fun setShowArchived(show: Boolean) {
        _state.update { it.copy(showArchived = show) }
    }

    fun updateDraftText(text: String) {
        _state.update { it.copy(draftText = text) }
    }

    fun addAttachment(attachment: PromptAttachment) {
        if (attachment.size > 10 * 1024 * 1024) {
            _state.update { it.copy(errorMessage = "Attachment exceeds 10 MiB limit") }
            return
        }
        _state.update { it.copy(pendingAttachments = it.pendingAttachments + attachment, errorMessage = null) }
    }

    fun removeAttachment(index: Int) {
        _state.update { st ->
            if (index !in st.pendingAttachments.indices) st
            else st.copy(pendingAttachments = st.pendingAttachments.toMutableList().apply { removeAt(index) })
        }
    }

    fun clearError() {
        _state.update { it.copy(errorMessage = null) }
    }

    fun selectSession(sessionId: String) {
        val currentApi = api ?: return
        val session = _state.value.sessions.firstOrNull { it.sessionId == sessionId }
        cancelPendingTailPatch()
        _state.update {
            it.withClearedActiveSession(nextSessionId = sessionId).copy(
                unreadSessionIds = it.unreadSessionIds - sessionId,
                loadingHistory = true,
                errorMessage = null,
            )
        }
        socketClient.subscribe(sessionId, session?.cwd.orEmpty(), session?.provider)
        scope.launch {
            runCatching {
                val initial = currentApi.getHistory(sessionId = sessionId, provider = session?.provider, cwd = session?.cwd)
                // Mirror web app.js:14212 — fallback to POST /load when no disk transcript exists
                if (!initial.hasDiskHistory && initial.source == "missing" && initial.messages.isEmpty()) {
                    runCatching {
                        currentApi.loadSession(sessionId = sessionId, cwd = session?.cwd, provider = session?.provider)
                    }.getOrElse { initial }
                } else {
                    initial
                }
            }.onSuccess { history ->
                val resolvedAttached = history.acpAttached || history.source == "memory"
                _state.update {
                    if (it.activeSessionId != sessionId) it
                    else {
                        val updatedSessions = it.sessions.map { s ->
                            if (s.sessionId == sessionId) {
                                s.copy(
                                    busy = history.busy,
                                    busyStartedAt = if (history.busy) (history.busyStartedAt ?: s.busyStartedAt) else null,
                                    provider = history.provider.ifBlank { s.provider },
                                    activeSessionId = history.activeSessionId ?: s.activeSessionId,
                                    cwd = history.cwd.ifBlank { s.cwd },
                                )
                            } else s
                        }
                        it.copy(
                            sessions = updatedSessions,
                            activeMessages = history.messages,
                            activeHasMore = history.hasMore,
                            activeNextBefore = history.nextBefore ?: history.startIndex.takeIf { idx -> idx > 0 },
                            activeConfigOptions = history.configOptions,
                            activeAvailableCommands = history.availableCommands,
                            activeModelState = history.modelState,
                            activeUsage = history.usage,
                            activeChecklist = history.liveChecklist,
                            awaitingProceed = history.awaitingProceed,
                            queuedMessages = history.queuedMessages,
                            activeCompacting = history.compacting,
                            activeAcpAttached = resolvedAttached,
                            pendingPermissions = (it.pendingPermissions.filterNot { p -> p.sessionId == sessionId } +
                                history.pendingPermissions.map { p -> if (p.sessionId.isBlank()) p.copy(sessionId = sessionId) else p }).distinctBy { p -> p.requestId },
                            pendingQuestions = (it.pendingQuestions.filterNot { q -> q.sessionId == sessionId } +
                                history.pendingQuestions.map { q -> if (q.sessionId.isBlank()) q.copy(sessionId = sessionId) else q }).distinctBy { q -> q.requestId },
                            loadingHistory = false,
                        )
                    }
                }
                if (_state.value.inspector.visible) {
                    refreshActiveInspectorTab()
                }
            }.onFailure { err ->
                _state.update {
                    if (it.activeSessionId != sessionId) it
                    else it.copy(loadingHistory = false, errorMessage = err.message ?: "Failed to load history")
                }
            }
        }
    }

    fun loadEarlierMessages() {
        val currentApi = api ?: return
        val st = _state.value
        val sid = st.activeSessionId ?: return
        val before = st.activeNextBefore ?: return
        if (st.loadingEarlier || !st.activeHasMore) return
        val session = st.activeSession
        _state.update { it.copy(loadingEarlier = true) }
        scope.launch {
            runCatching {
                currentApi.getHistory(
                    sessionId = sid,
                    provider = session?.provider,
                    cwd = session?.cwd,
                    limit = 20,
                    before = before,
                )
            }.onSuccess { older ->
                _state.update { cur ->
                    if (cur.activeSessionId != sid) cur
                    else {
                        val existingIds = cur.activeMessages.map { it.id }.toSet()
                        val prepend = older.messages.filterNot { it.id.isNotBlank() && it.id in existingIds }
                        cur.copy(
                            activeMessages = prepend + cur.activeMessages,
                            activeHasMore = older.hasMore,
                            activeNextBefore = older.nextBefore ?: older.startIndex.takeIf { idx -> idx > 0 },
                            loadingEarlier = false,
                        )
                    }
                }
            }.onFailure { err ->
                _state.update { it.copy(loadingEarlier = false, errorMessage = err.message) }
            }
        }
    }

    fun createNewSession(
        provider: String = "agy",
        cwd: String = "",
        additionalDirectories: List<String> = emptyList(),
        model: String? = null,
        effort: String? = null,
    ) {
        val currentApi = api ?: return
        scope.launch {
            runCatching {
                currentApi.createSession(
                    provider = provider,
                    cwd = cwd,
                    additionalDirectories = additionalDirectories,
                    model = model,
                    effort = effort,
                )
            }.onSuccess { created ->
                refreshSessions()
                cancelPendingTailPatch()
                val summary = SessionSummary(
                    sessionId = created.sessionId,
                    title = created.title.ifBlank { "New conversation" },
                    cwd = created.cwd,
                    provider = created.provider,
                    projectKey = created.projectKey,
                    projectName = created.projectName.ifBlank { created.cwd.substringAfterLast('/').ifBlank { "Unassigned" } },
                    canDelete = created.provider == "opencode",
                )
                _state.update { st ->
                    val merged = if (st.sessions.any { it.sessionId == summary.sessionId }) st.sessions else listOf(summary) + st.sessions
                    st.withClearedActiveSession(nextSessionId = created.sessionId).copy(
                        sessions = merged,
                        activeConfigOptions = created.configOptions,
                        activeModelState = created.modelState,
                        activeAcpAttached = true,
                        errorMessage = null,
                    )
                }
                socketClient.subscribe(created.sessionId, created.cwd, created.provider)
                if (_state.value.inspector.visible) {
                    refreshActiveInspectorTab()
                }
            }.onFailure { err ->
                _state.update { it.copy(errorMessage = err.message ?: "Failed to create chat") }
            }
        }
    }

    fun renameSession(sessionId: String, newTitle: String) {
        val currentApi = api ?: return
        scope.launch {
            runCatching {
                currentApi.patchSessionMeta(sessionId = sessionId, title = newTitle.trim())
            }.onSuccess {
                _state.update { st ->
                    st.copy(
                        sessions = st.sessions.map { s ->
                            if (s.sessionId == sessionId) s.copy(customTitle = newTitle.trim().ifBlank { null }, hasCustomTitle = newTitle.isNotBlank())
                            else s
                        },
                    )
                }
            }.onFailure { err ->
                _state.update { it.copy(errorMessage = err.message ?: "Rename failed") }
            }
        }
    }

    fun setSessionArchived(sessionId: String, archived: Boolean) {
        val currentApi = api ?: return
        scope.launch {
            runCatching {
                currentApi.patchSessionMeta(sessionId = sessionId, archived = archived)
            }.onSuccess {
                _state.update { st ->
                    st.copy(
                        sessions = st.sessions.map { s ->
                            if (s.sessionId == sessionId) s.copy(archived = archived) else s
                        },
                    )
                }
            }.onFailure { err ->
                _state.update { it.copy(errorMessage = err.message ?: "Archive update failed") }
            }
        }
    }

    fun deleteSession(sessionId: String, provider: String?) {
        val currentApi = api ?: return
        scope.launch {
            runCatching {
                currentApi.deleteSession(sessionId = sessionId, provider = provider)
            }.onSuccess {
                if (_state.value.activeSessionId == sessionId) {
                    cancelPendingTailPatch()
                }
                _state.update { st ->
                    val nextSessions = st.sessions.filterNot { it.sessionId == sessionId }
                    val clearingActive = st.activeSessionId == sessionId
                    val base = if (clearingActive) st.withClearedActiveSession(nextSessionId = null) else st
                    base.copy(sessions = nextSessions)
                }
            }.onFailure { err ->
                _state.update { it.copy(errorMessage = err.message ?: "Delete failed") }
            }
        }
    }

    fun refreshSessions() {
        val currentApi = api ?: return
        scope.launch {
            runCatching { currentApi.listSessions() }.onSuccess { resp ->
                _state.update { st ->
                    val prevById = st.sessions.associateBy { it.sessionId }
                    val reconciledResp = resp.sessions.map { incoming ->
                        val prev = prevById[incoming.sessionId]
                        if (prev == null) incoming
                        else {
                            val keepLocalTitle =
                                !incoming.hasCustomTitle &&
                                    isGenericSessionTitle(incoming.title) &&
                                    !isGenericSessionTitle(prev.title)
                            val keepBusy = incoming.busy || prev.busy
                            incoming.copy(
                                title = if (keepLocalTitle) prev.title else incoming.title,
                                busy = keepBusy,
                                busyStartedAt = if (keepBusy) (incoming.busyStartedAt ?: prev.busyStartedAt) else null,
                            )
                        }
                    }
                    val activeId = st.activeSessionId
                    val activeExisting = activeId?.let { id -> st.sessions.firstOrNull { it.sessionId == id } }
                    val merged = if (activeExisting != null && reconciledResp.none { it.sessionId == activeId }) {
                        listOf(activeExisting) + reconciledResp
                    } else {
                        reconciledResp
                    }
                    st.copy(sessions = merged, projects = resp.projects)
                }
                updateKeepAliveService()
            }
        }
    }

    fun loadProviderCatalog(providerId: String) {
        val currentApi = api ?: return
        val cwd = _state.value.activeSession?.cwd.orEmpty()
        scope.launch {
            runCatching {
                currentApi.getProviderCatalog(providerId = providerId, cwd = cwd.takeIf { it.isNotBlank() })
            }.onSuccess { catalog ->
                _state.update { st ->
                    st.copy(providerCatalogs = st.providerCatalogs + (providerId to catalog))
                }
            }
        }
    }

    fun togglePinnedOpenCodeModel(modelId: String) {
        _state.update { st ->
            val next = if (modelId in st.pinnedOpenCodeModels) {
                st.pinnedOpenCodeModels - modelId
            } else {
                listOf(modelId) + st.pinnedOpenCodeModels
            }
            st.copy(pinnedOpenCodeModels = next)
        }
        persistPreferences()
    }

    fun setConfigOption(configId: String, value: String) {
        val currentApi = api ?: return
        val sid = _state.value.activeSessionId ?: return
        val session = _state.value.activeSession
        // For Antigravity sessions, route model/effort/mode changes through POST /model-state
        // so unloaded sessions succeed from disk instead of hitting 404 on /config (matching app.js).
        if ((session?.provider ?: "agy") == "agy" &&
            (configId == "model" || configId == "thought_level" || configId == "effort" || configId == "mode")
        ) {
            val cur = _state.value.activeModelState ?: ModelState()
            val catModels = _state.value.providerCatalogs["agy"]?.models.orEmpty()
            val nextState = when (configId) {
                "mode" -> cur.copy(userMode = value)
                "model" -> when {
                    value == "orchestrator" -> ModelState(
                        kind = "orchestrator",
                        model = "orchestrator",
                        effort = null,
                        userMode = cur.userMode,
                        orchestrator = cur.orchestrator ?: OrchestratorState(),
                    )
                    AgyModelCatalog.isPresetModelId(value) -> ModelState(
                        kind = "preset",
                        model = value,
                        effort = null,
                        userMode = cur.userMode,
                        orchestrator = null,
                    )
                    else -> ModelState(
                        kind = "single",
                        model = value,
                        effort = AgyModelCatalog.clampEffortForModel(value, cur.effort, catModels),
                        userMode = cur.userMode,
                        orchestrator = null,
                    )
                }
                else -> { // thought_level / effort
                    if (cur.isOrchestrator) {
                        val orch = cur.orchestrator ?: OrchestratorState()
                        val updatedOrch = if (orch.phase == "execute") {
                            val clamped = AgyModelCatalog.clampEffortForModel(orch.executor.model, value, catModels)
                            orch.copy(executor = orch.executor.copy(effort = clamped))
                        } else {
                            val clamped = AgyModelCatalog.clampEffortForModel(orch.planner.model, value, catModels)
                            orch.copy(planner = orch.planner.copy(effort = clamped))
                        }
                        cur.copy(orchestrator = updatedOrch)
                    } else {
                        cur.copy(effort = AgyModelCatalog.clampEffortForModel(cur.model, value, catModels))
                    }
                }
            }
            setModelState(nextState)
            return
        }

        scope.launch {
            runCatching {
                currentApi.setConfigOption(sid, configId, value, session?.provider, session?.cwd)
            }.onSuccess {
                _state.update { st ->
                    st.copy(
                        activeConfigOptions = st.activeConfigOptions.map { opt ->
                            if (opt.id == configId || opt.category == configId) opt.copy(currentValue = value) else opt
                        },
                    )
                }
            }.onFailure { err ->
                _state.update { it.copy(errorMessage = err.message ?: "Failed to update config") }
            }
        }
    }

    fun setModelState(modelState: ModelState) {
        val currentApi = api ?: return
        val sid = _state.value.activeSessionId ?: return
        val session = _state.value.activeSession
        scope.launch {
            runCatching {
                currentApi.setModelState(sid, modelState, session?.provider)
            }.onSuccess { resp ->
                _state.update { st ->
                    if (st.activeSessionId != sid) st
                    else st.copy(
                        activeModelState = resp.modelState ?: modelState,
                        activeConfigOptions = resp.configOptions?.takeIf { it.isNotEmpty() } ?: st.activeConfigOptions,
                    )
                }
            }.onFailure { err ->
                _state.update { it.copy(errorMessage = err.message ?: "Failed to update model state") }
            }
        }
    }

    fun resumeOrAttachActiveSession() {
        val currentApi = api ?: return
        val st = _state.value
        val sid = st.activeSessionId ?: return
        val session = st.activeSession ?: return
        scope.launch {
            runCatching {
                if (session.provider == "opencode") {
                    currentApi.loadSession(sid, session.cwd, session.provider)
                } else {
                    currentApi.resumeSession(sid, session.cwd, session.provider)
                }
            }.onSuccess { history ->
                applyReconciledHistory(sid, history)
            }
        }
    }

    fun reconcileActiveSession() {
        val currentApi = api ?: return
        val st = _state.value
        val sid = st.activeSessionId ?: return
        val session = st.activeSession ?: return
        scope.launch {
            runCatching {
                currentApi.getHistory(sessionId = sid, provider = session.provider, cwd = session.cwd)
            }.onSuccess { history ->
                applyReconciledHistory(sid, history)
            }
        }
    }

    private fun applyReconciledHistory(sid: String, history: SessionHistoryResponse) {
        val resolvedAttached = history.acpAttached || history.source == "memory"
        _state.update { cur ->
            if (cur.activeSessionId != sid) cur
            else {
                val mergedMsgs = if (history.messages.isNotEmpty()) {
                    mergeReconciledMessages(cur.activeMessages, history.messages, history.segmentPrefix.orEmpty())
                } else {
                    cur.activeMessages
                }
                val updatedSessions = cur.sessions.map { s ->
                    if (s.sessionId == sid) {
                        val incomingTitle = history.title.trim()
                        val nextTitle = if (
                            !s.hasCustomTitle &&
                            incomingTitle.isNotEmpty() &&
                            (!isGenericSessionTitle(incomingTitle) || isGenericSessionTitle(s.title))
                        ) {
                            incomingTitle
                        } else {
                            s.title
                        }
                        s.copy(
                            title = nextTitle,
                            busy = history.busy,
                            busyStartedAt = if (history.busy) (history.busyStartedAt ?: s.busyStartedAt) else null,
                            provider = history.provider.ifBlank { s.provider },
                            activeSessionId = history.activeSessionId ?: s.activeSessionId,
                            cwd = history.cwd.ifBlank { s.cwd },
                        )
                    } else s
                }
                cur.copy(
                    sessions = updatedSessions,
                    activeMessages = mergedMsgs,
                    activeConfigOptions = history.configOptions.ifEmpty { cur.activeConfigOptions },
                    activeAvailableCommands = history.availableCommands.ifEmpty { cur.activeAvailableCommands },
                    activeModelState = history.modelState ?: cur.activeModelState,
                    activeUsage = history.usage ?: cur.activeUsage,
                    activeChecklist = history.liveChecklist ?: cur.activeChecklist,
                    awaitingProceed = history.awaitingProceed,
                    queuedMessages = history.queuedMessages,
                    activeCompacting = history.compacting,
                    activeAcpAttached = resolvedAttached || cur.activeAcpAttached,
                    pendingPermissions = (cur.pendingPermissions.filterNot { p -> p.sessionId == sid } +
                        history.pendingPermissions.map { p -> if (p.sessionId.isBlank()) p.copy(sessionId = sid) else p })
                        .distinctBy { p -> p.requestId },
                    pendingQuestions = (cur.pendingQuestions.filterNot { q -> q.sessionId == sid } +
                        history.pendingQuestions.map { q -> if (q.sessionId.isBlank()) q.copy(sessionId = sid) else q })
                        .distinctBy { q -> q.requestId },
                )
            }
        }
        updateKeepAliveService()
    }

    fun proceedWithExecutor() {
        val currentApi = api ?: return
        val sid = _state.value.activeSessionId ?: return
        val session = _state.value.activeSession
        scope.launch {
            runCatching {
                currentApi.proceedWithExecutor(sid, session?.cwd, session?.provider)
            }.onSuccess {
                _state.update { it.copy(awaitingProceed = false) }
            }.onFailure { err ->
                _state.update { it.copy(errorMessage = err.message ?: "Proceed failed") }
            }
        }
    }

    // --- Bidirectional Handoff Staging & Preview ---

    fun stageHandoff(
        targetProvider: String,
        targetModel: String = "",
        targetEffort: String = "",
        toModelLabel: String = "",
        mode: String = "balanced",
    ) {
        val session = _state.value.activeSession ?: return
        val staged = StagedHandoffState(
            targetProvider = targetProvider,
            targetModel = targetModel,
            targetEffort = targetEffort,
            toModelLabel = toModelLabel.ifBlank { targetModel.ifBlank { targetProvider } },
            mode = mode,
            cwd = session.cwd,
            loadingPreview = true,
        )
        _state.update { it.copy(stagedHandoff = staged) }
        refreshHandoffPreview()
    }

    fun updateHandoffMode(mode: String) {
        val cur = _state.value.stagedHandoff ?: return
        val normalized = if (mode == "full") "deep" else mode
        _state.update { it.copy(stagedHandoff = cur.copy(mode = normalized, customBriefMarkdown = null, loadingPreview = true)) }
        refreshHandoffPreview()
    }

    fun updateHandoffTarget(
        model: String,
        effort: String = "",
        toModelLabel: String = "",
        modelState: ModelState? = null,
    ) {
        val cur = _state.value.stagedHandoff ?: return
        val label = toModelLabel.ifBlank {
            if (cur.targetProvider == "agy") AgyModelCatalog.displayName(model) else model
        }
        _state.update {
            it.copy(
                stagedHandoff = cur.copy(
                    targetModel = model,
                    targetEffort = effort,
                    toModelLabel = label,
                    modelState = modelState,
                    loadingPreview = true,
                ),
            )
        }
        refreshHandoffPreview()
    }

    fun toggleHandoffArtifact(artifactName: String) {
        val cur = _state.value.stagedHandoff ?: return
        val currentSelected = cur.artifactNames ?: cur.preview?.selectedArtifactNames.orEmpty()
        val next = if (artifactName in currentSelected) currentSelected - artifactName else currentSelected + artifactName
        _state.update {
            it.copy(
                stagedHandoff = cur.copy(
                    artifactNames = next,
                    customBriefMarkdown = null,
                    loadingPreview = true,
                ),
            )
        }
        refreshHandoffPreview()
    }

    fun updateHandoffBriefMarkdown(markdown: String) {
        val cur = _state.value.stagedHandoff ?: return
        _state.update { it.copy(stagedHandoff = cur.copy(customBriefMarkdown = markdown)) }
    }

    fun clearStagedHandoff() {
        _state.update { it.copy(stagedHandoff = null) }
    }

    fun refreshHandoffPreview() {
        val currentApi = api ?: return
        val sid = _state.value.activeSessionId ?: return
        val session = _state.value.activeSession ?: return
        val staged = _state.value.stagedHandoff ?: return
        scope.launch {
            runCatching {
                currentApi.handoffPreview(
                    sessionId = sid,
                    req = HandoffPreviewRequest(
                        fromProvider = session.provider,
                        targetProvider = staged.targetProvider,
                        targetModel = staged.targetModel.takeIf { it.isNotBlank() },
                        targetEffort = staged.targetEffort.takeIf { it.isNotBlank() },
                        toModelLabel = staged.toModelLabel.takeIf { it.isNotBlank() },
                        mode = staged.mode,
                        cwd = staged.cwd.takeIf { it.isNotBlank() },
                        artifactNames = staged.artifactNames,
                    ),
                )
            }.onSuccess { preview ->
                _state.update { st ->
                    val cur = st.stagedHandoff ?: return@update st
                    st.copy(
                        stagedHandoff = cur.copy(
                            preview = preview,
                            loadingPreview = false,
                            artifactNames = preview.selectedArtifactNames,
                        ),
                    )
                }
            }.onFailure { err ->
                _state.update { st ->
                    st.copy(
                        stagedHandoff = st.stagedHandoff?.copy(loadingPreview = false),
                        errorMessage = err.message ?: "Handoff preview failed",
                    )
                }
            }
        }
    }

    fun sendPrompt(text: String = _state.value.draftText, queueIfBusy: Boolean = false) {
        val trimmed = text.trim()
        val attachments = _state.value.pendingAttachments
        if (trimmed.isEmpty() && attachments.isEmpty()) return

        val swarmCmd = Regex("^/swarm\\s+(board|graph)\\s*$", RegexOption.IGNORE_CASE).matchEntire(trimmed)
        if (swarmCmd != null) {
            val targetSub = swarmCmd.groupValues[1].lowercase()
            if (text == _state.value.draftText) {
                _state.update { it.copy(draftText = "") }
            }
            openSwarmBoard(subView = targetSub, toggle = false)
            return
        }

        val currentApi = api ?: return
        val stSnapshot = _state.value
        if (stSnapshot.sendingPrompt && !queueIfBusy) return
        val sid = stSnapshot.activeSessionId ?: return
        val session = stSnapshot.activeSession
        val wasBusy = session?.busy == true
        val prevBusyStartedAt = session?.busyStartedAt
        val wasAttached = stSnapshot.activeAcpAttached
        val staged = stSnapshot.stagedHandoff
        val sendWsSeq = sessionWsSeq[sid] ?: 0L
        val pendingSwitch = staged?.let {
            val briefMd = (it.customBriefMarkdown ?: it.preview?.markdown)?.trim()?.takeIf { md -> md.isNotBlank() }
            PendingSwitchPayload(
                targetProvider = it.targetProvider,
                model = it.targetModel.takeIf { m -> m.isNotBlank() },
                effort = it.targetEffort.takeIf { e -> e.isNotBlank() },
                userMode = it.userMode.takeIf { u -> u.isNotBlank() },
                modelState = it.modelState,
                toModelLabel = it.toModelLabel.takeIf { l -> l.isNotBlank() },
                mode = if (it.mode == "full") "deep" else it.mode,
                cwd = it.cwd.takeIf { c -> c.isNotBlank() },
                artifactNames = it.artifactNames,
                handoffMarkdown = briefMd,
            )
        }
        val needsAttach = pendingSwitch == null && !wasAttached
        val willOptimisticInsert = pendingSwitch == null && !queueIfBusy && !wasBusy
        val optimisticNow = currentEpochMillis()
        val displayAttachments = attachments.map { att ->
            att.name.ifBlank { att.path?.substringAfterLast('/').orEmpty().ifBlank { "attachment" } }
        }
        val optimisticMsg = if (willOptimisticInsert) {
            TurnMessage(
                id = "optimistic-$optimisticNow",
                role = "user",
                text = trimmed.ifBlank { "(Attached context)" },
                attachments = displayAttachments,
            )
        } else {
            null
        }

        _state.update { st ->
            val nextMsgs = if (optimisticMsg != null && st.activeSessionId == sid) {
                st.activeMessages + optimisticMsg
            } else {
                st.activeMessages
            }
            val nextSessions = if (optimisticMsg != null) {
                st.sessions.map { s ->
                    if (s.sessionId == sid) s.copy(busy = true, busyStartedAt = s.busyStartedAt ?: optimisticNow) else s
                }
            } else {
                st.sessions
            }
            st.copy(
                sendingPrompt = true,
                attachingSession = needsAttach,
                draftText = "",
                pendingAttachments = emptyList(),
                stagedHandoff = null,
                activeMessages = nextMsgs,
                sessions = nextSessions,
                errorMessage = null,
            )
        }
        scope.launch {
            runCatching {
                // Mirror web app.js:11588-11592 — ensure ACP session is attached before POST /prompt
                if (needsAttach) {
                    val resumed = currentApi.resumeSession(
                        sessionId = sid,
                        cwd = session?.cwd,
                        provider = session?.provider,
                    )
                    applyReconciledHistory(sid, resumed.copy(acpAttached = true))
                    if (optimisticMsg != null) {
                        _state.update { st ->
                            val hasOpt = st.activeMessages.any { it.id == optimisticMsg.id }
                            st.copy(
                                attachingSession = false,
                                activeMessages = if (st.activeSessionId == sid && !hasOpt) st.activeMessages + optimisticMsg else st.activeMessages,
                                sessions = st.sessions.map { s ->
                                    if (s.sessionId == sid) s.copy(busy = true, busyStartedAt = s.busyStartedAt ?: optimisticNow) else s
                                },
                            )
                        }
                    } else {
                        _state.update { it.copy(attachingSession = false) }
                    }
                }

                val effectiveBusy = if (optimisticMsg != null) false else (_state.value.sessions.firstOrNull { it.sessionId == sid }?.busy == true)
                val shouldQueue = pendingSwitch == null && (queueIfBusy || effectiveBusy)
                try {
                    currentApi.sendPrompt(
                        sessionId = sid,
                        text = trimmed,
                        provider = session?.provider,
                        cwd = session?.cwd,
                        attachments = attachments,
                        queueIfBusy = shouldQueue,
                        pendingSwitch = pendingSwitch,
                    )
                } catch (err: AgyApiException) {
                    // Self-heal if server idle-evicted the session right before prompt arrived
                    if (err.statusCode == 404 && pendingSwitch == null) {
                        _state.update { it.copy(attachingSession = true) }
                        val resumed = currentApi.resumeSession(
                            sessionId = sid,
                            cwd = session?.cwd,
                            provider = session?.provider,
                        )
                        applyReconciledHistory(sid, resumed.copy(acpAttached = true))
                        _state.update { it.copy(attachingSession = false) }
                        currentApi.sendPrompt(
                            sessionId = sid,
                            text = trimmed,
                            provider = session?.provider,
                            cwd = session?.cwd,
                            attachments = attachments,
                            queueIfBusy = shouldQueue,
                            pendingSwitch = null,
                        )
                    } else {
                        throw err
                    }
                }
            }.onSuccess { rawResp ->
                val parsed = runCatching { AgyJson.decodeFromJsonElement<PromptSendResult>(rawResp) }.getOrNull()
                if (parsed?.switched == true) {
                    var nextCwd = session?.cwd.orEmpty()
                    val nextProv = parsed.provider?.takeIf { it.isNotBlank() } ?: session?.provider
                    _state.update { st ->
                        val isCurrent = st.activeSessionId == sid
                        val updatedSessions = st.sessions.map { s ->
                            if (s.sessionId == sid) {
                                nextCwd = s.cwd
                                s.copy(
                                    provider = nextProv ?: s.provider,
                                    activeSessionId = parsed.activeSessionId?.takeIf { it.isNotBlank() } ?: s.activeSessionId,
                                    busy = true,
                                    busyStartedAt = s.busyStartedAt ?: currentEpochMillis(),
                                )
                            } else s
                        }
                        val nextMessages = if (isCurrent && parsed.banner != null) {
                            val idx = st.activeMessages.indexOfLast { it.id.isNotBlank() && it.id == parsed.banner.id }
                            if (idx >= 0) st.activeMessages.toMutableList().apply { set(idx, parsed.banner) }
                            else st.activeMessages + parsed.banner
                        } else st.activeMessages
                        st.copy(
                            sendingPrompt = false,
                            attachingSession = false,
                            sessions = updatedSessions,
                            activeMessages = nextMessages,
                            activeAcpAttached = if (isCurrent) true else st.activeAcpAttached,
                            activeConfigOptions = if (isCurrent && parsed.configOptions != null) parsed.configOptions else st.activeConfigOptions,
                            activeAvailableCommands = if (isCurrent && parsed.availableCommands != null) parsed.availableCommands else st.activeAvailableCommands,
                            activeModelState = if (isCurrent && parsed.modelState != null) parsed.modelState else st.activeModelState,
                            activeChecklist = if (isCurrent) null else st.activeChecklist,
                        )
                    }
                    if (_state.value.activeSessionId == sid) {
                        socketClient.subscribe(sid, nextCwd, nextProv)
                    }
                } else if (parsed?.queued == true) {
                    _state.update { st ->
                        val cleanedMsgs = if (optimisticMsg != null && st.activeSessionId == sid) {
                            st.activeMessages.filterNot { it.id == optimisticMsg.id }
                        } else st.activeMessages
                        st.copy(
                            sendingPrompt = false,
                            attachingSession = false,
                            activeMessages = cleanedMsgs,
                            activeAcpAttached = if (st.activeSessionId == sid) true else st.activeAcpAttached,
                            queuedMessages = if (st.activeSessionId == sid && parsed.queuedMessages != null) {
                                parsed.queuedMessages
                            } else st.queuedMessages,
                        )
                    }
                } else {
                    _state.update { st ->
                        val isCurrent = st.activeSessionId == sid
                        val serverUserMsg = parsed?.userMessage
                        val nextMsgs = if (isCurrent && serverUserMsg != null) {
                            upsertUserMessage(st.activeMessages, serverUserMsg)
                        } else {
                            st.activeMessages
                        }
                        val nextBusy = parsed?.busy ?: true
                        st.copy(
                            sendingPrompt = false,
                            attachingSession = false,
                            activeMessages = nextMsgs,
                            activeCompacting = if (isCurrent && parsed?.compacting != null) parsed.compacting else st.activeCompacting,
                            activeAcpAttached = if (isCurrent) true else st.activeAcpAttached,
                            sessions = st.sessions.map { s ->
                                if (s.sessionId == sid) {
                                    s.copy(
                                        busy = nextBusy,
                                        busyStartedAt = if (nextBusy) (parsed?.busyStartedAt ?: s.busyStartedAt ?: currentEpochMillis()) else null,
                                    )
                                } else s
                            },
                        )
                    }
                    // Safety net: if WS missed the immediate user_message frame, reconcile from server memory
                    scope.launch {
                        delay(450L)
                        if (_state.value.activeSessionId == sid && (sessionWsSeq[sid] ?: 0L) == sendWsSeq) {
                            reconcileActiveSession()
                        }
                    }
                }
                updateKeepAliveService()
            }.onFailure { err ->
                val isNotLoaded = err is AgyApiException && err.statusCode == 404
                _state.update { st ->
                    val rolledBackMsgs = if (optimisticMsg != null && st.activeSessionId == sid) {
                        st.activeMessages.filterNot { it.id == optimisticMsg.id }
                    } else {
                        st.activeMessages
                    }
                    st.copy(
                        sendingPrompt = false,
                        attachingSession = false,
                        draftText = if (st.draftText.isBlank()) trimmed else st.draftText,
                        pendingAttachments = if (st.pendingAttachments.isEmpty()) attachments else st.pendingAttachments,
                        stagedHandoff = staged,
                        activeMessages = rolledBackMsgs,
                        activeAcpAttached = if (st.activeSessionId == sid && isNotLoaded) false else st.activeAcpAttached,
                        sessions = st.sessions.map { s ->
                            if (s.sessionId == sid) s.copy(busy = wasBusy, busyStartedAt = prevBusyStartedAt) else s
                        },
                        errorMessage = err.message ?: "Prompt failed",
                    )
                }
                updateKeepAliveService()
            }
        }
    }

    fun cancelActiveTurn() {
        val currentApi = api ?: return
        val sid = _state.value.activeSessionId ?: return
        scope.launch {
            runCatching { currentApi.cancelTurn(sid) }
                .onFailure {
                    // Reconcile if cancel returns 404/409 so busy cannot remain stuck
                    reconcileActiveSession()
                }
        }
    }

    fun sendQueuedNow(itemId: String) {
        val currentApi = api ?: return
        val sid = _state.value.activeSessionId ?: return
        scope.launch { runCatching { currentApi.sendQueuedMessageNow(sid, itemId) } }
    }

    fun removeQueued(itemId: String) {
        val currentApi = api ?: return
        val sid = _state.value.activeSessionId ?: return
        scope.launch { runCatching { currentApi.removeQueuedMessage(sid, itemId) } }
    }

    fun clearQueued() {
        val currentApi = api ?: return
        val sid = _state.value.activeSessionId ?: return
        scope.launch { runCatching { currentApi.clearQueuedMessages(sid) } }
    }

    fun respondPermission(requestId: String, optionId: String?, cancelled: Boolean = false) {
        val currentApi = api ?: return
        scope.launch {
            runCatching {
                currentApi.respondPermission(requestId, optionId, cancelled)
            }.onSuccess {
                notifier.cancelNotification(requestId)
                _state.update { st ->
                    st.copy(pendingPermissions = st.pendingPermissions.filterNot { it.requestId == requestId })
                }
            }
        }
    }

    fun respondQuestion(
        requestId: String,
        answers: List<String>,
        content: Map<String, JsonElement>? = null,
        cancelled: Boolean = false,
    ) {
        val currentApi = api ?: return
        scope.launch {
            runCatching {
                currentApi.respondQuestion(
                    requestId = requestId,
                    action = if (cancelled) "cancel" else "accept",
                    content = content,
                    answers = answers,
                    cancelled = cancelled,
                )
            }.onSuccess {
                notifier.cancelNotification(requestId)
                _state.update { st ->
                    st.copy(pendingQuestions = st.pendingQuestions.filterNot { it.requestId == requestId })
                }
            }.onFailure { err ->
                _state.update { it.copy(errorMessage = err.message ?: "Failed to submit answer") }
            }
        }
    }

    // --- Phase 4: Workspace Inspector ---

    fun toggleInspector(forceVisible: Boolean? = null) {
        val next = forceVisible ?: !_state.value.inspector.visible
        _state.update { it.copy(inspector = it.inspector.copy(visible = next)) }
        if (next) refreshActiveInspectorTab()
    }

    fun selectInspectorTab(tab: InspectorTab) {
        _state.update { it.copy(inspector = it.inspector.copy(visible = true, activeTab = tab)) }
        refreshActiveInspectorTab(tab)
    }

    fun setSwarmSubView(subView: String) {
        val normalized = if (subView.equals("graph", ignoreCase = true)) "graph" else "board"
        _state.update { it.copy(inspector = it.inspector.copy(swarmSubView = normalized)) }
    }

    fun openSwarmBoard(subView: String? = null, toggle: Boolean = false) {
        val st = _state.value
        val normalizedSub = subView?.let { if (it.equals("graph", ignoreCase = true)) "graph" else "board" }
        if (
            toggle &&
            st.activeView == AppView.Chat &&
            st.inspector.visible &&
            st.inspector.activeTab == InspectorTab.Swarm &&
            (normalizedSub == null || st.inspector.swarmSubView == normalizedSub)
        ) {
            toggleInspector(forceVisible = false)
            return
        }
        _state.update { cur ->
            cur.copy(
                activeView = AppView.Chat,
                inspector = cur.inspector.copy(
                    visible = true,
                    activeTab = InspectorTab.Swarm,
                    swarmSubView = normalizedSub ?: cur.inspector.swarmSubView,
                ),
            )
        }
        refreshSwarm()
    }

    fun refreshActiveInspectorTab(tab: InspectorTab = _state.value.inspector.activeTab) {
        when (tab) {
            InspectorTab.Environment -> {
                refreshEnvironment()
                refreshQuota(sync = false)
            }
            InspectorTab.Changes -> refreshChanges()
            InspectorTab.Files -> refreshFileTree("")
            InspectorTab.Swarm -> refreshSwarm()
            InspectorTab.Terminal -> connectTerminal()
            InspectorTab.Browser -> refreshBrowserListeners()
        }
    }

    fun refreshEnvironment() {
        val currentApi = api ?: return
        val session = _state.value.activeSession ?: return
        val targetSid = session.sessionId
        val targetCwd = session.cwd
        _state.update { it.copy(inspector = it.inspector.copy(loadingEnvironment = true)) }
        scope.launch {
            runCatching {
                currentApi.getEnvironment(targetSid, targetCwd, session.provider)
            }.onSuccess { env ->
                _state.update { st ->
                    if (st.activeSessionId != targetSid) st
                    else st.copy(inspector = st.inspector.copy(environment = env, loadingEnvironment = false))
                }
            }.onFailure {
                _state.update { st ->
                    if (st.activeSessionId != targetSid) st
                    else st.copy(inspector = st.inspector.copy(loadingEnvironment = false))
                }
            }
        }
    }

    fun refreshQuota(sync: Boolean = false) {
        val currentApi = api ?: return
        _state.update { it.copy(inspector = it.inspector.copy(syncingQuota = sync)) }
        scope.launch {
            runCatching {
                if (sync) currentApi.syncQuota() else currentApi.getQuota(refresh = true)
            }.onSuccess { q ->
                _state.update { it.copy(inspector = it.inspector.copy(quota = q, syncingQuota = false)) }
            }.onFailure {
                _state.update { it.copy(inspector = it.inspector.copy(syncingQuota = false)) }
            }
        }
    }

    fun refreshChanges() {
        val currentApi = api ?: return
        val session = _state.value.activeSession ?: return
        val targetSid = session.sessionId
        val targetCwd = session.cwd
        _state.update { it.copy(inspector = it.inspector.copy(loadingChanges = true)) }
        scope.launch {
            runCatching {
                currentApi.getChanges(targetCwd)
            }.onSuccess { changes ->
                _state.update { st ->
                    if (st.activeSessionId != targetSid) st
                    else st.copy(inspector = st.inspector.copy(changes = changes, loadingChanges = false))
                }
            }.onFailure {
                _state.update { st ->
                    if (st.activeSessionId != targetSid) st
                    else st.copy(inspector = st.inspector.copy(loadingChanges = false))
                }
            }
        }
    }

    fun refreshFileTree(relPath: String = "") {
        val currentApi = api ?: return
        val session = _state.value.activeSession ?: return
        val targetSid = session.sessionId
        val targetCwd = session.cwd
        if (relPath.isEmpty()) {
            _state.update { it.copy(inspector = it.inspector.copy(loadingFiles = true)) }
        }
        scope.launch {
            runCatching {
                currentApi.getFileTree(targetCwd, targetSid, relPath)
            }.onSuccess { tree ->
                _state.update { st ->
                    if (st.activeSessionId != targetSid) st
                    else if (relPath.isEmpty()) {
                        st.copy(
                            inspector = st.inspector.copy(
                                rootTree = tree.nodes,
                                treeNoWorkspace = tree.noWorkspace,
                                loadingFiles = false,
                            ),
                        )
                    } else {
                        st.copy(
                            inspector = st.inspector.copy(
                                folderChildren = st.inspector.folderChildren + (relPath to tree.nodes),
                            ),
                        )
                    }
                }
            }.onFailure {
                _state.update { st ->
                    if (st.activeSessionId != targetSid) st
                    else st.copy(inspector = st.inspector.copy(loadingFiles = false))
                }
            }
        }
    }

    fun openWorkspaceFile(relPath: String, source: String = "workspace") {
        val currentApi = api ?: return
        val session = _state.value.activeSession ?: return
        val targetSid = session.sessionId
        val targetCwd = session.cwd
        val highlightLines = MarkdownParser.parseFileLinkLines(relPath)
        _state.update { it.copy(inspector = it.inspector.copy(loadingOpenFile = true)) }
        scope.launch {
            runCatching {
                currentApi.getWorkspaceFile(targetCwd, targetSid, relPath, source)
            }.onSuccess { file ->
                _state.update { st ->
                    if (st.activeSessionId != targetSid) st
                    else st.copy(
                        inspector = st.inspector.copy(
                            openFile = file,
                            openFileHighlightLines = highlightLines,
                            loadingOpenFile = false,
                        ),
                    )
                }
            }.onFailure { err ->
                _state.update { st ->
                    st.copy(
                        inspector = st.inspector.copy(loadingOpenFile = false),
                        errorMessage = err.message ?: "Failed to read file",
                    )
                }
            }
        }
    }

    fun closeWorkspaceFile() {
        _state.update { it.copy(inspector = it.inspector.copy(openFile = null, openFileHighlightLines = null)) }
    }

    fun refreshSwarm() {
        val currentApi = api ?: return
        val session = _state.value.activeSession ?: return
        val targetSid = session.sessionId
        _state.update { it.copy(inspector = it.inspector.copy(loadingSwarm = true)) }
        scope.launch {
            runCatching {
                currentApi.getSwarm(targetSid, session.provider)
            }.onSuccess { swarm ->
                _state.update { st ->
                    if (st.activeSessionId != targetSid) st
                    else st.copy(inspector = st.inspector.copy(swarm = swarm, loadingSwarm = false))
                }
            }.onFailure {
                _state.update { st ->
                    if (st.activeSessionId != targetSid) st
                    else st.copy(inspector = st.inspector.copy(loadingSwarm = false))
                }
            }
        }
    }

    fun connectTerminal() {
        val st = _state.value
        if (!st.authenticated || st.baseUrl.isBlank() || st.bearerToken.isBlank()) return
        val cwd = st.activeSession?.cwd?.takeIf { it.isNotBlank() }
            ?: st.workspaces.firstOrNull()?.path.orEmpty()
        terminalSocketClient.connect(
            baseUrl = st.baseUrl,
            bearerToken = st.bearerToken,
            cwd = cwd,
            cols = terminalBuffer.cols,
            rows = terminalBuffer.rows,
            extraHeaders = st.extraHeaders,
        )
    }

    fun sendTerminalInput(data: String) = terminalSocketClient.sendInput(data)
    fun resizeTerminal(cols: Int, rows: Int) {
        terminalBuffer.resize(cols, rows)
        terminalSocketClient.sendResize(terminalBuffer.cols, terminalBuffer.rows)
        _state.update { it.copy(inspector = it.inspector.copy(terminalRevision = it.inspector.terminalRevision + 1)) }
    }

    fun sendTerminalSignal(sig: String = "SIGINT") = terminalSocketClient.sendSignal(sig)
    fun clearTerminal() {
        terminalBuffer.reset()
        terminalSocketClient.sendClear()
        _state.update { it.copy(inspector = it.inspector.copy(terminalRevision = it.inspector.terminalRevision + 1)) }
    }

    fun restartTerminal() {
        terminalBuffer.reset()
        terminalSocketClient.sendRestart()
        _state.update {
            it.copy(
                inspector = it.inspector.copy(
                    terminalExited = false,
                    terminalExitCode = null,
                    terminalRevision = it.inspector.terminalRevision + 1,
                ),
            )
        }
    }

    private fun applyTerminalEvent(evt: org.ko6lvm.agyremote.shared.model.TerminalWsEvent) {
        when (evt.type) {
            "ready" -> {
                terminalBuffer.reset()
                terminalBuffer.resize(evt.cols, evt.rows)
                if (evt.scrollback.isNotEmpty()) {
                    terminalBuffer.write(evt.scrollback)
                }
                _state.update {
                    it.copy(
                        inspector = it.inspector.copy(
                            terminalCwd = evt.cwd,
                            terminalExited = evt.exited,
                            terminalExitCode = evt.exitCode,
                            terminalRevision = it.inspector.terminalRevision + 1,
                        ),
                    )
                }
            }
            "output" -> {
                if (evt.data.isNotEmpty()) {
                    terminalBuffer.write(evt.data)
                    _state.update {
                        it.copy(inspector = it.inspector.copy(terminalRevision = it.inspector.terminalRevision + 1))
                    }
                }
            }
            "exit" -> {
                _state.update {
                    it.copy(
                        inspector = it.inspector.copy(
                            terminalExited = true,
                            terminalExitCode = evt.code ?: evt.exitCode ?: 0,
                            terminalRevision = it.inspector.terminalRevision + 1,
                        ),
                    )
                }
            }
        }
    }

    fun refreshBrowserListeners() {
        val currentApi = api ?: return
        _state.update { it.copy(inspector = it.inspector.copy(loadingListeners = true)) }
        scope.launch {
            runCatching { currentApi.getBrowserListeners() }.onSuccess { resp ->
                _state.update { st ->
                    val currentPort = st.inspector.selectedBrowserPort
                    val nextPort = currentPort ?: resp.listeners.firstOrNull()?.port
                    st.copy(
                        inspector = st.inspector.copy(
                            browserListeners = resp.listeners,
                            selectedBrowserPort = nextPort,
                            loadingListeners = false,
                        ),
                    )
                }
            }.onFailure {
                _state.update { it.copy(inspector = it.inspector.copy(loadingListeners = false)) }
            }
        }
    }

    fun selectBrowserPort(port: Int) {
        _state.update { it.copy(inspector = it.inspector.copy(selectedBrowserPort = port)) }
    }

    // --- Coalesced WebSocket Event Dispatcher ---

    private fun flushPendingTailPatch() {
        val sid = pendingTailSessionId
        val msg = pendingTailMessage
        tailPatchJob?.cancel()
        tailPatchJob = null
        pendingTailMessage = null
        pendingTailSessionId = null
        if (sid != null && msg != null) {
            applyTailMessageImmediate(sid, msg)
        }
    }

    private fun scheduleTailPatch(sessionId: String, tailMsg: TurnMessage) {
        val prevMsg = pendingTailMessage
        val prevSid = pendingTailSessionId
        // Never overwrite a different message ID (e.g., user_message followed immediately by assistant chunk)
        if (prevMsg != null && prevSid != null && (prevSid != sessionId || prevMsg.id != tailMsg.id)) {
            flushPendingTailPatch()
        }
        pendingTailSessionId = sessionId
        pendingTailMessage = tailMsg
        if (tailPatchJob?.isActive == true) return
        tailPatchJob = scope.launch {
            delay(55L)
            val sid = pendingTailSessionId ?: return@launch
            val msg = pendingTailMessage ?: return@launch
            pendingTailMessage = null
            applyTailMessageImmediate(sid, msg)
        }
    }

    private val turnIdRe = Regex("^turn-(\\d+)-m-\\d+$")

    private fun extractTurnNumber(id: String, segmentPrefix: String = ""): Int? {
        val raw = if (segmentPrefix.isNotEmpty() && id.startsWith(segmentPrefix)) {
            id.removePrefix(segmentPrefix)
        } else {
            id
        }
        return turnIdRe.matchEntire(raw)?.groupValues?.getOrNull(1)?.toIntOrNull()
    }

    internal fun upsertUserMessage(existing: List<TurnMessage>, serverMsg: TurnMessage): List<TurnMessage> {
        if (serverMsg.id.isNotBlank()) {
            val exactIdx = existing.indexOfLast { it.id == serverMsg.id }
            if (exactIdx >= 0) {
                return existing.toMutableList().apply { set(exactIdx, serverMsg) }
            }
        }
        val normText = serverMsg.text.trim()
        val optIdx = existing.indexOfLast {
            it.role == "user" && it.id.startsWith("optimistic-") && it.text.trim() == normText
        }
        if (optIdx >= 0) {
            return existing.toMutableList().apply { set(optIdx, serverMsg) }
        }
        return existing + serverMsg
    }

    private fun mergeAssistantMetrics(prev: TurnMessage?, next: TurnMessage): TurnMessage {
        if (prev == null || next.role != "assistant") return next
        val nextDur = next.durationMs ?: prev.durationMs
        val nextTtft = next.ttftMs ?: prev.ttftMs ?: prev.turnMetrics?.ttftMs
        val nextTm = when {
            next.turnMetrics != null && next.turnMetrics.ttftMs == null && nextTtft != null ->
                next.turnMetrics.copy(ttftMs = nextTtft)
            next.turnMetrics != null -> next.turnMetrics
            prev.turnMetrics != null -> prev.turnMetrics
            nextTtft != null -> TurnMetrics(ttftMs = nextTtft)
            else -> null
        }
        return next.copy(durationMs = nextDur, ttftMs = nextTtft, turnMetrics = nextTm)
    }

    /**
     * Merges a reconciled or disk-updated tail page into existing loaded messages without dropping
     * paginated earlier turns, and preserves live durationMs, ttftMs, and turnMetrics when disk turns omit them.
     */
    internal fun mergeReconciledMessages(
        existing: List<TurnMessage>,
        incoming: List<TurnMessage>,
        segmentPrefix: String = "",
    ): List<TurnMessage> {
        if (incoming.isEmpty()) return existing
        val prevById = existing
            .filter { it.id.isNotBlank() }
            .associateBy { it.id }

        val prevTailLiveAsst = existing.lastOrNull { it.role == "assistant" && it.id.startsWith("msg-") }
        val minIncomingTurn = incoming.mapNotNull { extractTurnNumber(it.id, segmentPrefix) }.minOrNull()
        val incomingIds = incoming.mapNotNull { it.id.takeIf { id -> id.isNotBlank() } }.toSet()

        val preservedEarlier = if (minIncomingTurn != null) {
            existing.filter { m ->
                if (m.id.isNotBlank() && m.id in incomingIds) return@filter false
                val tNum = extractTurnNumber(m.id, segmentPrefix)
                when {
                    tNum != null -> tNum < minIncomingTurn
                    // Preserve leading banners/fork snapshots/stitched prior segments
                    segmentPrefix.isNotEmpty() && !m.id.startsWith(segmentPrefix) -> true
                    m.role == "provider_switch" || m.role == "fork_banner" || m.id.startsWith("fork:") -> true
                    else -> false
                }
            }
        } else {
            emptyList()
        }

        val lastIncomingAsstIdx = incoming.indexOfLast { it.role == "assistant" }
        val enrichedIncoming = incoming.mapIndexed { idx, msg ->
            val matchedPrev = msg.id.takeIf { it.isNotBlank() }?.let { prevById[it] }
                ?: if (idx == lastIncomingAsstIdx) prevTailLiveAsst else null
            mergeAssistantMetrics(matchedPrev, msg)
        }
        return preservedEarlier + enrichedIncoming
    }

    private fun cancelPendingTailPatch() {
        tailPatchJob?.cancel()
        tailPatchJob = null
        pendingTailMessage = null
        pendingTailSessionId = null
    }

    private fun applyTailMessageImmediate(sessionId: String, incomingSingle: TurnMessage) {
        _state.update { st ->
            if (st.activeSessionId != sessionId) st
            else {
                val updated = if (incomingSingle.role == "user") {
                    upsertUserMessage(st.activeMessages, incomingSingle)
                } else {
                    val existingIdx = st.activeMessages.indexOfLast { it.id.isNotBlank() && it.id == incomingSingle.id }
                    if (existingIdx >= 0) {
                        val merged = mergeAssistantMetrics(st.activeMessages[existingIdx], incomingSingle)
                        st.activeMessages.toMutableList().apply { set(existingIdx, merged) }
                    } else {
                        st.activeMessages + incomingSingle
                    }
                }
                st.copy(activeMessages = updated)
            }
        }
    }

    private fun matchesSession(st: AgyAppState, sid: String?): Boolean {
        if (sid.isNullOrBlank()) return false
        return sid == st.activeSessionId || sid == st.activeSession?.activeSessionId
    }

    internal fun applyWsEvent(event: WsEnvelope) {
        when (event.type) {
            "acp_status" -> {
                val nextStatus = event.status ?: event.acp
                val agyDisconnected = nextStatus != null && !nextStatus.connected
                _state.update { st ->
                    val activeIsAgy = (st.activeSession?.provider ?: "agy") == "agy"
                    st.copy(
                        acpStatus = nextStatus ?: st.acpStatus,
                        serverInfo = event.server ?: st.serverInfo,
                        sessions = if (agyDisconnected) {
                            st.sessions.map { s ->
                                if (s.provider == "agy") s.copy(busy = false, busyStartedAt = null) else s
                            }
                        } else st.sessions,
                        activeAcpAttached = if (agyDisconnected && activeIsAgy) false else st.activeAcpAttached,
                        pendingPermissions = if (agyDisconnected) emptyList() else st.pendingPermissions,
                        pendingQuestions = if (agyDisconnected) emptyList() else st.pendingQuestions,
                        queuedMessages = if (agyDisconnected && activeIsAgy) emptyList() else st.queuedMessages,
                    )
                }
                updateKeepAliveService()
            }

            "session_update" -> {
                val sid = event.sessionId ?: return
                sessionWsSeq[sid] = (sessionWsSeq[sid] ?: 0L) + 1L
                _state.update { st ->
                    val updatedSessions = st.sessions.map { s ->
                        if (s.sessionId == sid || s.activeSessionId == sid) {
                            val incomingTitle = event.title?.trim().orEmpty()
                            val nextTitle = if (
                                !s.hasCustomTitle &&
                                incomingTitle.isNotEmpty() &&
                                (!isGenericSessionTitle(incomingTitle) || isGenericSessionTitle(s.title))
                            ) {
                                incomingTitle
                            } else {
                                s.title
                            }
                            s.copy(
                                busy = event.busy ?: s.busy,
                                busyStartedAt = if (event.busy == false) null else (event.busyStartedAt ?: s.busyStartedAt),
                                title = nextTitle,
                            )
                        } else s
                    }
                    val isCurrent = matchesSession(st, sid)
                    st.copy(
                        sessions = updatedSessions,
                        activeAcpAttached = if (isCurrent) true else st.activeAcpAttached,
                        activeConfigOptions = if (isCurrent && !event.configOptions.isNullOrEmpty()) event.configOptions else st.activeConfigOptions,
                        activeAvailableCommands = if (isCurrent && !event.availableCommands.isNullOrEmpty()) event.availableCommands else st.activeAvailableCommands,
                        activeModelState = if (isCurrent && event.modelState != null) event.modelState else st.activeModelState,
                        activeUsage = if (isCurrent && event.usage != null) event.usage else st.activeUsage,
                        activeChecklist = if (isCurrent && event.liveChecklist != null) event.liveChecklist else st.activeChecklist,
                        awaitingProceed = if (isCurrent && event.awaitingProceed != null) event.awaitingProceed else st.awaitingProceed,
                        queuedMessages = if (isCurrent && event.queuedMessages != null) event.queuedMessages else st.queuedMessages,
                        activeCompacting = if (isCurrent && event.compacting != null) event.compacting else st.activeCompacting,
                    )
                }
                val activeId = _state.value.activeSessionId
                if (activeId != null && matchesSession(_state.value, sid)) {
                    val reconciled = if (event.messagesReconciled == true) event.reconciledMessages else null
                    val incomingMessages = event.messages
                    val incomingSingle = event.tailMessage ?: event.message
                    when {
                        !reconciled.isNullOrEmpty() -> {
                            cancelPendingTailPatch()
                            _state.update { st ->
                                st.copy(activeMessages = mergeReconciledMessages(st.activeMessages, reconciled))
                            }
                        }
                        !incomingMessages.isNullOrEmpty() -> {
                            cancelPendingTailPatch()
                            _state.update { st ->
                                st.copy(activeMessages = mergeReconciledMessages(st.activeMessages, incomingMessages))
                            }
                        }
                        incomingSingle != null -> {
                            if (event.updateKind == "user_message") {
                                flushPendingTailPatch()
                                applyTailMessageImmediate(activeId, incomingSingle)
                            } else if (tailPatchJob?.isActive == true) {
                                scheduleTailPatch(activeId, incomingSingle)
                            } else {
                                applyTailMessageImmediate(activeId, incomingSingle)
                            }
                        }
                    }
                    if (event.swarmTool == true && !_state.value.inspector.loadingSwarm) {
                        refreshSwarm()
                    }
                }
                updateKeepAliveService()
            }

            "disk_update" -> {
                val sid = event.sessionId ?: return
                val page = event.page
                val incomingTitle = page?.title?.trim().orEmpty()
                if (incomingTitle.isNotEmpty() && !isGenericSessionTitle(incomingTitle)) {
                    _state.update { st ->
                        st.copy(
                            sessions = st.sessions.map { s ->
                                if ((s.sessionId == sid || s.activeSessionId == sid) && !s.hasCustomTitle) {
                                    s.copy(title = incomingTitle)
                                } else s
                            },
                        )
                    }
                }
                val isBusy = _state.value.sessions.firstOrNull { it.sessionId == sid }?.busy == true
                // Mirror web app.js — never overwrite live streaming messages while busy
                if (isBusy) return
                val msgs = page?.messages ?: event.messages
                if (sid == _state.value.activeSessionId && !msgs.isNullOrEmpty()) {
                    _state.update { st ->
                        st.copy(
                            activeMessages = mergeReconciledMessages(st.activeMessages, msgs, page?.segmentPrefix.orEmpty()),
                            activeModelState = page?.modelState ?: st.activeModelState,
                            activeUsage = page?.usage ?: st.activeUsage,
                        )
                    }
                }
            }

            "thread_switched", "thread_updated" -> {
                val sid = event.sessionId ?: return
                val banner = event.banner
                var nextCwd = ""
                var nextProvider: String? = event.provider
                _state.update { st ->
                    val nextSessions = st.sessions.map { s ->
                        if (s.sessionId == sid) {
                            nextCwd = s.cwd
                            val prov = event.provider?.takeIf { it.isNotBlank() } ?: s.provider
                            nextProvider = prov
                            s.copy(
                                provider = prov,
                                activeSessionId = event.activeSessionId?.takeIf { it.isNotBlank() } ?: s.activeSessionId,
                            )
                        } else s
                    }
                    val isCurrent = sid == st.activeSessionId
                    val nextMessages = if (isCurrent && banner != null) {
                        val idx = st.activeMessages.indexOfLast { it.id.isNotBlank() && it.id == banner.id }
                        if (idx >= 0) st.activeMessages.toMutableList().apply { set(idx, banner) }
                        else st.activeMessages + banner
                    } else st.activeMessages
                    st.copy(
                        sessions = nextSessions,
                        activeMessages = nextMessages,
                        activeConfigOptions = if (isCurrent && event.configOptions != null) event.configOptions else st.activeConfigOptions,
                        activeAvailableCommands = if (isCurrent && event.availableCommands != null) event.availableCommands else st.activeAvailableCommands,
                        activeModelState = if (isCurrent && event.modelState != null) event.modelState else st.activeModelState,
                        activeChecklist = if (isCurrent) null else st.activeChecklist,
                        stagedHandoff = if (isCurrent) null else st.stagedHandoff,
                    )
                }
                if (sid == _state.value.activeSessionId) {
                    socketClient.subscribe(sid, nextCwd, nextProvider)
                }
            }

            "session_detached" -> {
                val sid = event.sessionId ?: return
                val stBefore = _state.value
                val wasBusy = stBefore.sessions.firstOrNull { it.sessionId == sid || it.activeSessionId == sid }?.busy == true
                stBefore.pendingPermissions.filter { it.sessionId == sid }.forEach { notifier.cancelNotification(it.requestId) }
                stBefore.pendingQuestions.filter { it.sessionId == sid }.forEach { notifier.cancelNotification(it.requestId) }
                _state.update { st ->
                    val isCurrent = matchesSession(st, sid)
                    st.copy(
                        sessions = st.sessions.map { s ->
                            if (s.sessionId == sid || s.activeSessionId == sid) s.copy(busy = false, busyStartedAt = null) else s
                        },
                        activeAcpAttached = if (isCurrent) false else st.activeAcpAttached,
                        activeCompacting = if (isCurrent) false else st.activeCompacting,
                        pendingPermissions = st.pendingPermissions.filterNot { it.sessionId == sid },
                        pendingQuestions = st.pendingQuestions.filterNot { it.sessionId == sid },
                        queuedMessages = if (isCurrent) emptyList() else st.queuedMessages,
                    )
                }
                updateKeepAliveService()
                if (wasBusy && matchesSession(_state.value, sid)) {
                    reconcileActiveSession()
                }
            }

            "session_deleted" -> {
                val sid = event.sessionId ?: return
                val stBefore = _state.value
                stBefore.pendingPermissions.filter { it.sessionId == sid }.forEach { notifier.cancelNotification(it.requestId) }
                stBefore.pendingQuestions.filter { it.sessionId == sid }.forEach { notifier.cancelNotification(it.requestId) }
                if (stBefore.activeSessionId == sid) {
                    cancelPendingTailPatch()
                }
                _state.update { st ->
                    val clearingActive = st.activeSessionId == sid
                    val base = if (clearingActive) st.withClearedActiveSession(nextSessionId = null) else st
                    base.copy(
                        sessions = st.sessions.filterNot { it.sessionId == sid },
                        unreadSessionIds = st.unreadSessionIds - sid,
                        pendingPermissions = st.pendingPermissions.filterNot { it.sessionId == sid },
                        pendingQuestions = st.pendingQuestions.filterNot { it.sessionId == sid },
                    )
                }
                updateKeepAliveService()
            }

            "turn_cancelling" -> {
                val sid = event.sessionId ?: return
                _state.value.pendingQuestions.filter { it.sessionId == sid }.forEach { notifier.cancelNotification(it.requestId) }
                _state.update { st ->
                    st.copy(
                        sessions = st.sessions.map { s ->
                            if (s.sessionId == sid && event.busy != null) s.copy(busy = event.busy) else s
                        },
                        pendingQuestions = st.pendingQuestions.filterNot { it.sessionId == sid },
                    )
                }
            }

            "session_meta_updated" -> {
                val sid = event.sessionId ?: return
                val meta = event.meta ?: return
                _state.update { st ->
                    st.copy(
                        sessions = st.sessions.map { s ->
                            if (s.sessionId == sid) {
                                s.copy(
                                    customTitle = meta.customTitle,
                                    hasCustomTitle = !meta.customTitle.isNullOrBlank(),
                                    archived = meta.archived ?: s.archived,
                                )
                            } else s
                        },
                    )
                }
            }

            "config_updated" -> {
                val sid = event.sessionId
                if (sid == null || sid == _state.value.activeSessionId) {
                    _state.update { st ->
                        st.copy(
                            activeConfigOptions = event.configOptions ?: st.activeConfigOptions,
                            activeModelState = event.modelState ?: st.activeModelState,
                            awaitingProceed = event.awaitingProceed ?: st.awaitingProceed,
                        )
                    }
                }
            }

            "queue_updated" -> {
                val sid = event.sessionId
                if (sid == _state.value.activeSessionId) {
                    _state.update { it.copy(queuedMessages = event.queuedMessages.orEmpty()) }
                }
            }

            "turn_done", "turn_error" -> {
                val sid = event.sessionId
                if (sid != null) {
                    sessionWsSeq[sid] = (sessionWsSeq[sid] ?: 0L) + 1L
                }
                val title = _state.value.sessions.firstOrNull { it.sessionId == sid || it.activeSessionId == sid }?.displayTitle ?: "Conversation"
                if (sid != null) {
                    _state.value.pendingQuestions.filter { it.sessionId == sid }.forEach { notifier.cancelNotification(it.requestId) }
                }
                if (matchesSession(_state.value, sid)) {
                    cancelPendingTailPatch()
                }
                _state.update { st ->
                    val updatedSessions = if (sid != null) {
                        st.sessions.map { s ->
                            if (s.sessionId == sid || s.activeSessionId == sid) {
                                val incomingTitle = event.title?.trim().orEmpty()
                                val nextTitle = if (
                                    !s.hasCustomTitle &&
                                    incomingTitle.isNotEmpty() &&
                                    (!isGenericSessionTitle(incomingTitle) || isGenericSessionTitle(s.title))
                                ) {
                                    incomingTitle
                                } else {
                                    s.title
                                }
                                s.copy(
                                    title = nextTitle,
                                    busy = event.busy ?: false,
                                    busyStartedAt = event.busyStartedAt,
                                )
                            } else s
                        }
                    } else st.sessions
                    val isCurrent = matchesSession(st, sid)
                    val nextMessages = if (isCurrent) {
                        val reconciled = if (event.messagesReconciled == true) event.reconciledMessages else null
                        val tail = event.tailMessage ?: event.message
                        when {
                            !reconciled.isNullOrEmpty() -> mergeReconciledMessages(st.activeMessages, reconciled)
                            tail != null -> {
                                val enriched = tail.copy(
                                    durationMs = tail.durationMs ?: event.durationMs,
                                    ttftMs = tail.ttftMs ?: event.ttftMs ?: event.turnMetrics?.ttftMs,
                                    turnMetrics = tail.turnMetrics ?: event.turnMetrics,
                                )
                                val idx = st.activeMessages.indexOfLast { it.id.isNotBlank() && it.id == enriched.id }
                                if (idx >= 0) st.activeMessages.toMutableList().apply { set(idx, enriched) }
                                else st.activeMessages + enriched
                            }
                            else -> st.activeMessages
                        }
                    } else st.activeMessages
                    val nextUnread = if (sid != null && !isCurrent) st.unreadSessionIds + sid else st.unreadSessionIds
                    st.copy(
                        sessions = updatedSessions,
                        activeMessages = nextMessages,
                        activeAcpAttached = if (isCurrent) true else st.activeAcpAttached,
                        unreadSessionIds = nextUnread,
                        pendingQuestions = if (sid != null) st.pendingQuestions.filterNot { it.sessionId == sid } else st.pendingQuestions,
                        activeUsage = if (isCurrent && event.usage != null) event.usage else st.activeUsage,
                        activeChecklist = if (isCurrent && event.liveChecklist != null) event.liveChecklist else st.activeChecklist,
                        activeModelState = if (isCurrent && event.modelState != null) event.modelState else st.activeModelState,
                        queuedMessages = if (isCurrent && event.queuedMessages != null) event.queuedMessages else st.queuedMessages,
                        awaitingProceed = if (isCurrent && event.awaitingProceed != null) event.awaitingProceed else st.awaitingProceed,
                        activeCompacting = if (isCurrent) (event.compacting ?: false) else st.activeCompacting,
                        errorMessage = if (event.type == "turn_error") event.error else st.errorMessage,
                    )
                }
                if (sid != null) {
                    if (event.type == "turn_done") {
                        notifier.notify(NativeNotificationEvent.TurnCompleted(sid, title))
                    } else {
                        notifier.notify(NativeNotificationEvent.TurnFailed(sid, title, event.error ?: "Turn failed"))
                    }
                }
                updateKeepAliveService()
            }

            "permission_auto_approved" -> {
                val reqId = event.requestId
                val tcId = event.toolCallId
                val sid = event.sessionId
                _state.value.pendingPermissions
                    .filter { p ->
                        (reqId != null && p.requestId == reqId) ||
                            (tcId != null && p.toolCallId == tcId && (sid == null || p.sessionId == sid))
                    }
                    .forEach { notifier.cancelNotification(it.requestId) }
                _state.update { st ->
                    st.copy(
                        pendingPermissions = st.pendingPermissions.filterNot { p ->
                            (reqId != null && p.requestId == reqId) ||
                                (tcId != null && p.toolCallId == tcId && (sid == null || p.sessionId == sid))
                        },
                    )
                }
            }

            "permission_request" -> {
                val perm = event.request?.let { reqObj ->
                    runCatching { AgyJson.decodeFromString<PendingPermission>(reqObj.toString()) }.getOrNull()
                } ?: event.requestId?.let { reqId ->
                    PendingPermission(
                        requestId = reqId,
                        sessionId = event.sessionId.orEmpty(),
                        title = event.title.orEmpty(),
                        description = event.description.orEmpty(),
                        toolName = event.toolName.orEmpty(),
                        options = event.options.orEmpty(),
                    )
                } ?: return
                _state.update { st ->
                    if (st.pendingPermissions.any { it.requestId == perm.requestId }) st
                    else st.copy(pendingPermissions = st.pendingPermissions + perm)
                }
                notifier.notify(
                    NativeNotificationEvent.PermissionRequired(
                        requestId = perm.requestId,
                        sessionId = perm.sessionId,
                        title = perm.title.ifBlank { "Approval required" },
                        command = perm.command.ifBlank { perm.description },
                        options = perm.options,
                    ),
                )
            }

            "permission_resolved" -> {
                val reqId = event.requestId ?: return
                notifier.cancelNotification(reqId)
                _state.update { st ->
                    st.copy(pendingPermissions = st.pendingPermissions.filterNot { it.requestId == reqId })
                }
            }

            "question_request" -> {
                val q = event.request?.let { reqObj ->
                    runCatching { AgyJson.decodeFromString<PendingQuestion>(reqObj.toString()) }.getOrNull()
                } ?: return
                if (q.requestId.isBlank()) return
                _state.update { st ->
                    if (st.pendingQuestions.any { it.requestId == q.requestId }) st
                    else st.copy(pendingQuestions = st.pendingQuestions + q)
                }
                val promptPreview = q.questions.firstOrNull()?.displayPrompt ?: q.message.ifBlank { "Agent asked a question" }
                notifier.notify(
                    NativeNotificationEvent.QuestionRequired(
                        requestId = q.requestId,
                        sessionId = q.sessionId,
                        prompt = promptPreview,
                    ),
                )
            }

            "question_resolved" -> {
                val reqId = event.requestId ?: return
                notifier.cancelNotification(reqId)
                _state.update { st ->
                    st.copy(pendingQuestions = st.pendingQuestions.filterNot { it.requestId == reqId })
                }
            }

            "swarm_update" -> {
                val sid = event.sessionId ?: return
                val swarm = event.swarm ?: return
                if (matchesSession(_state.value, sid)) {
                    _state.update { it.copy(inspector = it.inspector.copy(swarm = swarm)) }
                }
            }
        }
    }
}
