package org.ko6lvm.agyremote.shared.state

import androidx.compose.ui.graphics.ImageBitmap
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
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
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
import org.ko6lvm.agyremote.shared.decodeImageBytes
import org.ko6lvm.agyremote.shared.defaultDeviceName
import org.ko6lvm.agyremote.shared.markdown.MarkdownParser
import org.ko6lvm.agyremote.shared.model.AcpStatus
import org.ko6lvm.agyremote.shared.model.AgyModelCatalog
import org.ko6lvm.agyremote.shared.model.AuthSessionInfo
import org.ko6lvm.agyremote.shared.model.ConfigOption
import org.ko6lvm.agyremote.shared.model.CreatePairCodeRequest
import org.ko6lvm.agyremote.shared.model.CreateProjectRequest
import org.ko6lvm.agyremote.shared.model.CustomizationsSummary
import org.ko6lvm.agyremote.shared.model.DeleteProjectRequest
import org.ko6lvm.agyremote.shared.model.EnvironmentResponse
import org.ko6lvm.agyremote.shared.model.FileTreeNode
import org.ko6lvm.agyremote.shared.model.FsBrowseResponse
import org.ko6lvm.agyremote.shared.model.GitChangesResponse
import org.ko6lvm.agyremote.shared.model.HandoffPreviewRequest
import org.ko6lvm.agyremote.shared.model.HandoffPreviewResponse
import org.ko6lvm.agyremote.shared.model.LiveChecklist
import org.ko6lvm.agyremote.shared.model.MergeProjectsRequest
import org.ko6lvm.agyremote.shared.model.ModelState
import org.ko6lvm.agyremote.shared.model.NodeDefaultInfo
import org.ko6lvm.agyremote.shared.model.NodeProviderStatus
import org.ko6lvm.agyremote.shared.model.OrchestratorState
import org.ko6lvm.agyremote.shared.model.PairCodeResponse
import org.ko6lvm.agyremote.shared.model.PairedNode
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
import org.ko6lvm.agyremote.shared.model.SessionHistoryResponse
import org.ko6lvm.agyremote.shared.model.SessionSummary
import org.ko6lvm.agyremote.shared.model.SlashCommandItem
import org.ko6lvm.agyremote.shared.model.StorageCleanupRequest
import org.ko6lvm.agyremote.shared.model.StorageCompactRequest
import org.ko6lvm.agyremote.shared.model.StorageStatsResponse
import org.ko6lvm.agyremote.shared.model.SwarmStateResponse
import org.ko6lvm.agyremote.shared.model.TurnMessage
import org.ko6lvm.agyremote.shared.model.TurnMetrics
import org.ko6lvm.agyremote.shared.model.UpdateNodeRequest
import org.ko6lvm.agyremote.shared.model.UrlNormalizer
import org.ko6lvm.agyremote.shared.model.UsageChatDetailResponse
import org.ko6lvm.agyremote.shared.model.UsageOverviewResponse
import org.ko6lvm.agyremote.shared.model.UsageQuotaConfig
import org.ko6lvm.agyremote.shared.model.UsageResponse
import org.ko6lvm.agyremote.shared.model.UsageSnapshot
import org.ko6lvm.agyremote.shared.model.WorkspaceEntry
import org.ko6lvm.agyremote.shared.model.WorkspaceFileResponse
import org.ko6lvm.agyremote.shared.model.WsEnvelope
import org.ko6lvm.agyremote.shared.model.isGenericSessionTitle
import org.ko6lvm.agyremote.shared.model.isSpokeBelowM2
import org.ko6lvm.agyremote.shared.net.AcpSocketClient
import org.ko6lvm.agyremote.shared.net.AgyApiClient
import org.ko6lvm.agyremote.shared.net.AgyApiException
import org.ko6lvm.agyremote.shared.net.AgyJson
import org.ko6lvm.agyremote.shared.net.TerminalSocketClient
import org.ko6lvm.agyremote.shared.net.WsConnectionState
import org.ko6lvm.agyremote.shared.terminal.TerminalBuffer
import org.ko6lvm.agyremote.shared.ui.theme.AccentPreset
import org.ko6lvm.agyremote.shared.ui.theme.BackgroundPreset
import org.ko6lvm.agyremote.shared.ui.theme.DensityMode
import org.ko6lvm.agyremote.shared.ui.theme.ThemeMode
import org.ko6lvm.agyremote.shared.ui.theme.normalizeHexColor

const val MAX_ATTACH_FILE_BYTES = 6 * 1024 * 1024

internal fun extractNodeIdFromScopedId(id: String?): String? {
    val raw = id?.trim() ?: return null
    if (!raw.startsWith("node:")) return null
    val rest = raw.removePrefix("node:")
    val colonIdx = rest.indexOf(':')
    if (colonIdx <= 0) return null
    return rest.substring(0, colonIdx).takeIf { it.isNotBlank() && it != "local" }
}

enum class AppView { Chat, Usage, Settings }

enum class ProviderFilter { All, Agy, OpenCode }

enum class InspectorTab(val label: String) {
    Environment("Environment"),
    Changes("Changes"),
    Swarm("Swarm"),
    Terminal("Terminal"),
    Files("Files"),
}

enum class SettingsTab(val label: String) {
    General("General"),
    Models("Models & Agent"),
    Permissions("Permissions & Sandbox"),
    Acp("ACP & Quota"),
    Storage("Storage & Retention"),
    Devices("Devices"),
    Security("Security"),
}

data class ComposerDraft(
    val text: String = "",
    val attachments: List<PromptAttachment> = emptyList(),
)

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
    val terminalBackend: String = "",
    val terminalStatusMessage: String? = null,
    val terminalBlockedCode: Int? = null,
    val terminalCacheKey: String = "",
    val terminalExited: Boolean = false,
    val terminalExitCode: Int? = null,
    val terminalRevision: Long = 0L,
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
    val until: String? = null,
    val group: String = "grouped",
    val pool: String = "all",
    val project: String = "all",
    val device: String = "all",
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
    val autoRefreshEnabled: Boolean = false,
    val retiredProjects: List<ProjectInfo> = emptyList(),
    val statusNotice: String? = null,
)

data class ProjectSessionGroup(
    val key: String,
    val label: String,
    val cwd: String,
    val sessions: List<SessionSummary>,
    val projectId: String = "",
    val nodeId: String? = null,
    val nodeLabel: String? = null,
    val nodeOnline: Boolean = true,
)

data class SettingsUiState(
    val activeTab: SettingsTab = SettingsTab.General,
    val settings: ServerSettings? = null,
    val authSessions: List<AuthSessionInfo> = emptyList(),
    val nodes: List<PairedNode> = emptyList(),
    val localNodeLabel: String = "This Device",
    val customizationsSummary: CustomizationsSummary? = null,
    val storageStats: StorageStatsResponse? = null,
    val storageLoading: Boolean = false,
    val storageResultMessage: String? = null,
    val pairDialog: PairCodeResponse? = null,
    val pairingInFlight: Boolean = false,
    val loading: Boolean = false,
    val saving: Boolean = false,
    val statusMessage: String? = null,
)

data class AgyAppState(
    val authenticated: Boolean = false,
    val connecting: Boolean = false,
    val activeView: AppView = AppView.Chat,
    val themeMode: ThemeMode = ThemeMode.System,
    val accentPreset: AccentPreset = AccentPreset.Default,
    val customAccentHex: String = "",
    val backgroundPreset: BackgroundPreset = BackgroundPreset.Default,
    val customBackgroundHex: String = "",
    val densityMode: DensityMode = DensityMode.Comfortable,
    val verbosity: String = "low",
    val expandThinking: Boolean = false,
    val enterToSend: Boolean = true,
    val sidebarWidthDp: Float = 264f,
    val inspectorWidthDp: Float = 440f,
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
    val providersMap: Map<String, JsonElement> = emptyMap(),
    val serverSettings: ServerSettings? = null,
    val localNodeLabel: String = "This Device",
    val nodes: List<PairedNode> = emptyList(),
    val nodeDefaults: Map<String, NodeDefaultInfo> = emptyMap(),
    val skillCommandsByNode: Map<String, List<SlashCommandItem>> = emptyMap(),
    val workspaces: List<WorkspaceEntry> = emptyList(),
    val projects: List<ProjectInfo> = emptyList(),
    val skillCommands: List<SlashCommandItem> = emptyList(),
    val sessions: List<SessionSummary> = emptyList(),
    val sidebarDeviceFilter: String = "all",
    val draftNodeId: String = "local",
    val providerFilter: ProviderFilter = ProviderFilter.All,
    val projectFilterKey: String = "all",
    val sessionSearchQuery: String = "",
    val showArchived: Boolean = false,
    val unreadSessionIds: Set<String> = emptySet(),
    val activeSessionId: String? = null,
    val activeHistorySource: String = "",
    val activeOffline: Boolean = false,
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
    val composerDrafts: Map<String, ComposerDraft> = emptyMap(),
    val scrollPositions: Map<String, Pair<Int, Int>> = emptyMap(),
    val stagedHandoff: StagedHandoffState? = null,
    val providerCatalogs: Map<String, ProviderCatalogResponse> = emptyMap(),
    val providerCatalogsByHost: Map<String, ProviderCatalogResponse> = emptyMap(),
    val pinnedOpenCodeModels: List<String> = emptyList(),
    val pendingPermissions: List<PendingPermission> = emptyList(),
    val pendingQuestions: List<PendingQuestion> = emptyList(),
    val fsBrowse: FsBrowseResponse? = null,
    val fsBrowseLoading: Boolean = false,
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
            val activeNid = activeSession?.resolvedNodeId ?: "local"
            val nodeSkills = skillCommandsByNode[activeNid] ?: skillCommands
            for (cmd in activeAvailableCommands + nodeSkills) {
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
            if (seen.add("/fork")) {
                out.add(SlashCommandItem(name = "/fork", desc = "Fork this conversation into a new chat"))
            }
            return out
        }

    fun isOpenCodeAvailableOnNode(nodeId: String? = "local"): Boolean {
        val target = nodeId?.takeIf { it.isNotBlank() } ?: "local"
        if (target == "all") {
            if (isOpenCodeAvailableOnNode("local")) return true
            return nodes.any { it.online && isOpenCodeAvailableOnNode(it.id) }
        }
        if (target == "local") {
            val oc = providersMap["opencode"] as? JsonObject
            val connected = oc?.get("connected")?.jsonPrimitive?.booleanOrNull == true
            if (connected) return true
            val detected = serverSettings?.opencodeDetected
                ?: oc?.get("detected")?.jsonPrimitive?.booleanOrNull
            val lastErr = oc?.get("lastError")?.jsonPrimitive?.contentOrNull.orEmpty()
            val missingErr = Regex("ENOENT|not found|not recognized|cannot find", RegexOption.IGNORE_CASE).containsMatchIn(lastErr)
            if (detected == false || missingErr) return false
            val enabled = (serverSettings?.opencodeEnabled == true) ||
                (oc?.get("enabled")?.jsonPrimitive?.booleanOrNull == true)
            return enabled
        }
        val node = nodes.firstOrNull { it.id == target } ?: return false
        if (!node.online) return false
        val oc = node.providers["opencode"]
        if (oc?.connected == true) return true
        val mc = node.machineConfig
        val detected = mc?.opencodeDetected ?: oc?.detected
        val lastErr = oc?.lastError.orEmpty()
        val missingErr = Regex("ENOENT|not found|not recognized|cannot find", RegexOption.IGNORE_CASE).containsMatchIn(lastErr)
        if (detected == false || missingErr) return false
        return (oc?.enabled == true) || (mc?.opencodeEnabled == true)
    }

    fun effectiveProviderCatalog(
        providerId: String,
        nodeId: String? = activeSession?.resolvedNodeId,
        cwd: String? = activeSession?.cwd,
    ): ProviderCatalogResponse? {
        val nid = nodeId?.takeIf { it.isNotBlank() } ?: "local"
        val cleanCwd = cwd.orEmpty()
        return providerCatalogsByHost["$nid:$providerId:$cleanCwd"]
            ?: providerCatalogsByHost["$nid:$providerId:"]
            ?: providerCatalogs[providerId]
    }

    fun contractPath(path: String, nodeId: String? = activeSession?.resolvedNodeId): String {
        val raw = path.trim()
        if (raw.isEmpty()) return ""
        val nid = nodeId?.takeIf { it.isNotBlank() } ?: "local"
        val hit = workspaces.firstOrNull { it.path == raw && (it.nodeId ?: "local") == nid }
        if (hit != null && hit.label.isNotBlank()) return hit.label
        return raw
            .replace(Regex("^/home/[^/]+"), "~")
            .replace(Regex("^/Users/[^/]+"), "~")
            .replace(Regex("^[A-Za-z]:\\\\Users\\\\[^\\\\]+", RegexOption.IGNORE_CASE), "~")
    }

    val filteredSessions: List<SessionSummary>
        get() {
            val q = sessionSearchQuery.trim().lowercase()
            return sessions.filter { s ->
                (showArchived || !s.archived) &&
                    (sidebarDeviceFilter == "all" || s.resolvedNodeId == sidebarDeviceFilter) &&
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
                        s.cwd.lowercase().contains(q) ||
                        (s.nodeLabel?.lowercase()?.contains(q) == true))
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
            val labelCounts = byKey.values.groupingBy { "${it.first().resolvedNodeId}:${it.first().displayProject}" }.eachCount()
            return byKey.map { (key, list) ->
                val first = list.first()
                val baseLabel = first.displayProject
                val scopeKey = "${first.resolvedNodeId}:$baseLabel"
                val disambiguated = if ((labelCounts[scopeKey] ?: 0) > 1 && first.cwd.isNotBlank()) {
                    val norm = first.cwd.trimEnd('/', '\\')
                    val parent = norm.substringBeforeLast('/', norm.substringBeforeLast('\\', ""))
                        .substringAfterLast('/')
                        .substringAfterLast('\\')
                    if (parent.isNotBlank()) "$baseLabel ($parent)" else baseLabel
                } else {
                    baseLabel
                }
                ProjectSessionGroup(
                    key = key,
                    label = disambiguated,
                    cwd = first.cwd,
                    sessions = list,
                    projectId = first.projectId,
                    nodeId = first.nodeId,
                    nodeLabel = first.nodeLabel,
                    nodeOnline = first.nodeOnline,
                )
            }
        }

    val activePendingPermissions: List<PendingPermission>
        get() = pendingPermissions.filter { it.sessionId.isBlank() || it.sessionId == activeSessionId }

    val activePendingQuestions: List<PendingQuestion>
        get() = pendingQuestions.filter { it.sessionId.isBlank() || it.sessionId == activeSessionId }

    fun withClearedActiveSession(nextSessionId: String? = null): AgyAppState = copy(
        activeSessionId = nextSessionId,
        activeHistorySource = "",
        activeOffline = false,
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
    private val terminalLruKeys = ArrayDeque<String>()
    private val terminalScrollbackCache = LinkedHashMap<String, String>()
    private val imageCacheMutex = Mutex()
    private val imageLruKeys = ArrayDeque<String>()
    private val imageBitmapCache = LinkedHashMap<String, ImageBitmap>()

    fun contractPath(path: String, nodeId: String? = activeNodeId()): String =
        _state.value.contractPath(path, nodeId)

    private fun draftKeyForSession(sid: String?): String =
        sid?.takeIf { it.isNotBlank() } ?: "__new__"

    private fun saveComposerDraftToMap(
        drafts: Map<String, ComposerDraft>,
        key: String,
        text: String,
        attachments: List<PromptAttachment>,
    ): Map<String, ComposerDraft> {
        val next = LinkedHashMap(drafts)
        if (text.isBlank() && attachments.isEmpty()) {
            next.remove(key)
        } else {
            next.remove(key)
            next[key] = ComposerDraft(text = text, attachments = attachments)
            while (next.size > 20) {
                val oldest = next.keys.firstOrNull() ?: break
                next.remove(oldest)
            }
        }
        return next
    }

    fun activeNodeId(): String? =
        _state.value.activeSession?.nodeId?.takeIf { it.isNotBlank() && it != "local" }

    private fun sessionNodeId(sessionId: String): String? =
        _state.value.sessions.firstOrNull { it.sessionId == sessionId }
            ?.nodeId?.takeIf { it.isNotBlank() && it != "local" }

    internal fun sortSessionsByUpdatedAtDesc(list: List<SessionSummary>): List<SessionSummary> =
        list.sortedByDescending { it.updatedAt }

    private fun applyBootstrapIntoState(
        base: AgyAppState,
        boot: org.ko6lvm.agyremote.shared.model.BootstrapResponse,
        clientBaseUrl: String,
        token: String,
        extraHeaders: Map<String, String>,
    ): AgyAppState {
        val sortedSessions = if (boot.nodes.isNotEmpty()) {
            sortSessionsByUpdatedAtDesc(boot.sessions)
        } else {
            boot.sessions
        }
        val nextCatalogs = base.providerCatalogs + boot.providerCatalogs
        val nextByHost = base.providerCatalogsByHost.toMutableMap()
        boot.providerCatalogs.forEach { (pid, cat) ->
            nextByHost["local:$pid:"] = cat
        }
        return base.copy(
            authenticated = true,
            connecting = false,
            biometricLocked = false,
            baseUrl = clientBaseUrl,
            bearerToken = token,
            extraHeaders = extraHeaders,
            errorMessage = null,
            serverInfo = boot.server,
            acpStatus = boot.acp,
            providersMap = boot.providers,
            serverSettings = boot.settings ?: base.serverSettings,
            localNodeLabel = boot.localNodeLabel?.takeIf { it.isNotBlank() } ?: base.localNodeLabel,
            nodes = boot.nodes,
            nodeDefaults = boot.nodeDefaults,
            skillCommandsByNode = boot.skillCommandsByNode,
            workspaces = boot.workspaces,
            projects = boot.projects,
            skillCommands = boot.skillCommands,
            sessions = sortedSessions,
            providerCatalogs = nextCatalogs,
            providerCatalogsByHost = nextByHost,
            settingsUi = base.settingsUi.copy(
                settings = boot.settings ?: base.settingsUi.settings,
                nodes = boot.nodes,
                localNodeLabel = boot.localNodeLabel?.takeIf { it.isNotBlank() } ?: base.settingsUi.localNodeLabel,
            ),
        )
    }

    init {
        val prefs = storage.loadPreferences()
        _state.update {
            it.copy(
                savedProfiles = prefs.profiles,
                pinnedOpenCodeModels = prefs.pinnedOpenCodeModels,
                biometricLockEnabled = prefs.biometricLockEnabled,
                backgroundKeepAliveEnabled = prefs.backgroundKeepAliveEnabled,
                themeMode = ThemeMode.fromId(prefs.themeMode),
                accentPreset = AccentPreset.fromId(prefs.accentPreset),
                customAccentHex = normalizeHexColor(prefs.customAccentHex).orEmpty(),
                backgroundPreset = BackgroundPreset.fromId(prefs.backgroundPreset),
                customBackgroundHex = normalizeHexColor(prefs.customBackgroundHex).orEmpty(),
                densityMode = DensityMode.fromId(prefs.densityMode),
                verbosity = prefs.verbosity.takeIf { v -> v in setOf("low", "normal", "verbose") } ?: "low",
                expandThinking = prefs.expandThinking,
                enterToSend = prefs.enterToSend,
                sidebarWidthDp = prefs.sidebarWidthDp.coerceIn(220f, 400f),
                inspectorWidthDp = prefs.inspectorWidthDp.coerceIn(320f, 680f),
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
                        val incomingAtts = buildList {
                            consumed.attachment?.let(::add)
                            addAll(consumed.attachments)
                        }
                        val nextAtt = if (incomingAtts.isNotEmpty()) {
                            st.pendingAttachments + incomingAtts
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
                    applyBootstrapIntoState(base, boot, client.baseUrl, activeSaved.token, activeSaved.extraHeaders)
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
                accentPreset = st.accentPreset.id,
                customAccentHex = st.customAccentHex,
                backgroundPreset = st.backgroundPreset.id,
                customBackgroundHex = st.customBackgroundHex,
                densityMode = st.densityMode.id,
                verbosity = st.verbosity,
                expandThinking = st.expandThinking,
                enterToSend = st.enterToSend,
                sidebarWidthDp = st.sidebarWidthDp,
                inspectorWidthDp = st.inspectorWidthDp,
            ),
        )
    }

    fun setThemeMode(mode: ThemeMode) {
        _state.update { it.copy(themeMode = mode) }
        persistPreferences()
    }

    fun setAccentPreset(preset: AccentPreset) {
        _state.update { it.copy(accentPreset = preset, customAccentHex = "") }
        persistPreferences()
    }

    fun setCustomAccentHex(rawHex: String) {
        if (rawHex.isBlank()) {
            _state.update { it.copy(customAccentHex = "") }
            persistPreferences()
            return
        }
        val norm = normalizeHexColor(rawHex) ?: return
        _state.update { it.copy(customAccentHex = norm) }
        persistPreferences()
    }

    fun setBackgroundPreset(preset: BackgroundPreset) {
        _state.update { it.copy(backgroundPreset = preset, customBackgroundHex = "") }
        persistPreferences()
    }

    fun setCustomBackgroundHex(rawHex: String) {
        if (rawHex.isBlank()) {
            _state.update { it.copy(customBackgroundHex = "") }
            persistPreferences()
            return
        }
        val norm = normalizeHexColor(rawHex) ?: return
        _state.update { it.copy(customBackgroundHex = norm) }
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

    fun setPaneWidths(sidebarDp: Float? = null, inspectorDp: Float? = null) {
        _state.update { st ->
            st.copy(
                sidebarWidthDp = sidebarDp?.coerceIn(220f, 400f) ?: st.sidebarWidthDp,
                inspectorWidthDp = inspectorDp?.coerceIn(320f, 680f) ?: st.inspectorWidthDp,
            )
        }
        persistPreferences()
    }

    fun attachWorkspaceFile(relPath: String, source: String = "workspace") {
        val currentApi = api ?: return
        val session = _state.value.activeSession ?: return
        val nodeId = session.nodeId?.takeIf { it.isNotBlank() && it != "local" }
        scope.launch {
            runCatching {
                currentApi.getWorkspaceFile(session.cwd, session.sessionId, relPath, source, nodeId = nodeId)
            }.onSuccess { file ->
                if (file.binary) {
                    _state.update { it.copy(errorMessage = "Cannot attach binary file as text") }
                    return@onSuccess
                }
                val resolvedPath = if (file.source == "artifacts" || session.cwd.isBlank()) {
                    file.path
                } else {
                    val sep = if (session.cwd.contains('\\') && !session.cwd.contains('/')) '\\' else '/'
                    "${session.cwd.trimEnd('/', '\\')}$sep${file.path.trimStart('/', '\\')}"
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

    fun setSettingsTab(tab: SettingsTab) {
        _state.update { it.copy(settingsUi = it.settingsUi.copy(activeTab = tab)) }
        when (tab) {
            SettingsTab.Storage -> refreshStorageStats()
            SettingsTab.Devices -> refreshNodes()
            else -> Unit
        }
    }

    fun openSettings(tab: SettingsTab = SettingsTab.General) {
        _state.update {
            it.copy(
                activeView = AppView.Settings,
                settingsUi = it.settingsUi.copy(activeTab = tab),
            )
        }
        refreshSettings()
        if (tab == SettingsTab.Storage) refreshStorageStats()
    }

    fun createWorkspaceFolder(
        parentDir: String,
        name: String,
        initGit: Boolean = true,
        nodeId: String? = null,
    ) {
        val currentApi = api ?: return
        val targetNode = nodeId?.trim()?.takeIf { it.isNotEmpty() && it != "local" }
        scope.launch {
            runCatching {
                currentApi.createWorkspace(parentDir = parentDir, name = name, initGit = initGit, nodeId = targetNode)
            }.onSuccess { resp ->
                val refreshed = runCatching { currentApi.listWorkspaces() }.getOrNull()
                _state.update { st ->
                    st.copy(
                        workspaces = refreshed?.workspaces?.takeIf { it.isNotEmpty() }
                            ?: if (resp.workspaces.isNotEmpty()) resp.workspaces else st.workspaces,
                        nodeDefaults = refreshed?.nodeDefaults?.takeIf { it.isNotEmpty() } ?: st.nodeDefaults,
                        errorMessage = null,
                    )
                }
                refreshSessions()
            }.onFailure { err ->
                _state.update { it.copy(errorMessage = err.message ?: "Failed to create folder") }
            }
        }
    }

    fun browseFs(path: String = "", nodeId: String? = null) {
        val currentApi = api ?: return
        _state.update { it.copy(fsBrowseLoading = true) }
        scope.launch {
            runCatching {
                currentApi.browseFs(path = path, nodeId = nodeId)
            }.onSuccess { res ->
                _state.update { it.copy(fsBrowse = res, fsBrowseLoading = false) }
            }.onFailure { err ->
                _state.update { it.copy(fsBrowseLoading = false, errorMessage = err.message ?: "Failed to browse directories") }
            }
        }
    }

    fun createProject(req: CreateProjectRequest) {
        val currentApi = api ?: return
        scope.launch {
            runCatching {
                try {
                    currentApi.createProject(req)
                } catch (err: AgyApiException) {
                    // Fallback to /api/workspaces if connected to a server before v0.4.0
                    if (err.statusCode == 404 && req.mode == "create" && !req.name.isNullOrBlank()) {
                        currentApi.createWorkspace(
                            parentDir = req.parentDir ?: "~/Projects",
                            name = req.name,
                            initGit = req.initGit,
                            nodeId = req.nodeId,
                        )
                        buildJsonObject { put("ok", true) }
                    } else {
                        throw err
                    }
                }
            }.onSuccess {
                val refreshedWs = runCatching { currentApi.listWorkspaces() }.getOrNull()
                _state.update { st ->
                    st.copy(
                        workspaces = refreshedWs?.workspaces?.takeIf { it.isNotEmpty() } ?: st.workspaces,
                        nodeDefaults = refreshedWs?.nodeDefaults?.takeIf { it.isNotEmpty() } ?: st.nodeDefaults,
                        errorMessage = null,
                    )
                }
                refreshSessions()
            }.onFailure { err ->
                _state.update { it.copy(errorMessage = err.message ?: "Failed to add project") }
            }
        }
    }

    fun renameProject(projectId: String, newName: String) {
        val currentApi = api ?: return
        val clean = newName.trim()
        if (clean.isEmpty()) return
        scope.launch {
            runCatching { currentApi.patchProject(projectId, clean) }
                .onSuccess { refreshSessions() }
                .onFailure { err ->
                    _state.update { it.copy(errorMessage = err.message ?: "Failed to rename project") }
                }
        }
    }

    fun mergeProjects(sourceIds: List<String>, targetId: String, targetName: String? = null) {
        val currentApi = api ?: return
        scope.launch {
            runCatching {
                currentApi.mergeProjects(
                    MergeProjectsRequest(sourceIds = sourceIds, targetId = targetId, targetName = targetName),
                )
            }.onSuccess {
                refreshSessions()
                if (_state.value.activeView == AppView.Usage) {
                    refreshRetiredProjects()
                    refreshUsageDashboard()
                }
            }.onFailure { err ->
                _state.update { it.copy(errorMessage = err.message ?: "Failed to merge projects") }
            }
        }
    }

    fun deleteProject(projectId: String, archiveChats: Boolean = true, cleanConversations: Boolean = false) {
        val currentApi = api ?: return
        scope.launch {
            runCatching {
                currentApi.deleteProject(
                    projectId,
                    DeleteProjectRequest(archiveChats = archiveChats, cleanConversations = cleanConversations),
                )
            }.onSuccess {
                refreshSessions()
                if (_state.value.activeView == AppView.Usage) {
                    refreshRetiredProjects()
                    refreshUsageDashboard()
                }
            }.onFailure { err ->
                _state.update { it.copy(errorMessage = err.message ?: "Failed to remove project") }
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
                val overview = currentApi.getUsageOverview(group = u.group, device = u.device)
                val usage = currentApi.getUsage(
                    since = u.window,
                    group = u.group,
                    pool = u.pool,
                    project = u.project,
                    query = u.searchQuery,
                    sort = u.sortBy,
                    dir = u.sortDir,
                    device = u.device,
                    until = u.until,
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

    fun setUsageWindow(window: String, until: String? = null) {
        _state.update { it.copy(usageUi = it.usageUi.copy(window = window, until = until)) }
        refreshUsageDashboard()
    }

    fun setUsageDevice(device: String) {
        _state.update { it.copy(usageUi = it.usageUi.copy(device = device.ifBlank { "all" })) }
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

    fun setUsageAutoRefresh(enabled: Boolean) {
        _state.update { it.copy(usageUi = it.usageUi.copy(autoRefreshEnabled = enabled)) }
    }

    fun refreshRetiredProjects() {
        val currentApi = api ?: return
        scope.launch {
            runCatching { currentApi.listProjects(includeHidden = true) }
                .onSuccess { list ->
                    val retired = list.filter { p ->
                        (p.hidden || !p.deletedOnDiskAt.isNullOrBlank()) && p.mergedIntoId.isNullOrBlank()
                    }
                    _state.update { it.copy(usageUi = it.usageUi.copy(retiredProjects = retired)) }
                }
        }
    }

    fun openUsageChatDetail(cid: String) {
        val currentApi = api ?: return
        val u = _state.value.usageUi
        _state.update { it.copy(usageUi = it.usageUi.copy(loadingDetail = true)) }
        scope.launch {
            runCatching {
                currentApi.getUsageChatDetail(
                    cid = cid,
                    since = u.window,
                    group = u.group,
                    pool = u.pool,
                    device = u.device,
                    until = u.until,
                )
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

    fun snapshotUsageLedger() {
        val currentApi = api ?: return
        scope.launch {
            runCatching { currentApi.snapshotUsage() }
                .onSuccess {
                    refreshStorageStats()
                    _state.update {
                        it.copy(settingsUi = it.settingsUi.copy(storageResultMessage = "Usage snapshot saved to SQLite ledger"))
                    }
                }
                .onFailure { err ->
                    _state.update {
                        it.copy(settingsUi = it.settingsUi.copy(storageResultMessage = err.message ?: "Snapshot failed"))
                    }
                }
        }
    }

    fun purgeDeletedUsageHistory(projectId: String? = null, cid: String? = null, nodeId: String? = null) {
        val currentApi = api ?: return
        scope.launch {
            runCatching { currentApi.purgeDeletedUsage(cid = cid, projectId = projectId, nodeId = nodeId) }
                .onSuccess {
                    refreshUsageDashboard()
                    refreshStorageStats()
                    refreshRetiredProjects()
                    _state.update {
                        it.copy(usageUi = it.usageUi.copy(statusNotice = "Deleted history purged"))
                    }
                }
                .onFailure { err ->
                    _state.update {
                        it.copy(usageUi = it.usageUi.copy(statusNotice = err.message ?: "Purge failed"))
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
                    device = u.device,
                    until = u.until,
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
                val nodesResp = runCatching { currentApi.listNodes() }.getOrNull()
                Triple(settings, sessions, nodesResp)
            }.onSuccess { (settings, sessions, nodesResp) ->
                _state.update {
                    it.copy(
                        serverSettings = settings,
                        nodes = nodesResp?.nodes ?: it.nodes,
                        localNodeLabel = nodesResp?.localLabel?.takeIf { l -> l.isNotBlank() } ?: it.localNodeLabel,
                        settingsUi = it.settingsUi.copy(
                            settings = settings,
                            authSessions = sessions,
                            nodes = nodesResp?.nodes ?: it.settingsUi.nodes,
                            localNodeLabel = nodesResp?.localLabel?.takeIf { l -> l.isNotBlank() } ?: it.settingsUi.localNodeLabel,
                            customizationsSummary = nodesResp?.customizationsSummary ?: it.settingsUi.customizationsSummary,
                            loading = false,
                        ),
                    )
                }
            }.onFailure { err ->
                _state.update {
                    it.copy(settingsUi = it.settingsUi.copy(loading = false, statusMessage = err.message ?: "Failed to load settings"))
                }
            }
        }
    }

    fun saveServerSettings(patch: JsonObject, onSaved: (() -> Unit)? = null) {
        val currentApi = api ?: return
        _state.update { it.copy(settingsUi = it.settingsUi.copy(saving = true, statusMessage = null)) }
        scope.launch {
            runCatching { currentApi.saveSettings(patch) }
                .onSuccess { updated ->
                    _state.update {
                        it.copy(
                            serverSettings = updated,
                            localNodeLabel = updated.localNodeLabel.takeIf { l -> l.isNotBlank() } ?: it.localNodeLabel,
                            settingsUi = it.settingsUi.copy(
                                settings = updated,
                                localNodeLabel = updated.localNodeLabel.takeIf { l -> l.isNotBlank() } ?: it.settingsUi.localNodeLabel,
                                saving = false,
                                statusMessage = "Settings saved",
                            ),
                        )
                    }
                    onSaved?.invoke()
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
                            accentPreset = AccentPreset.Default,
                            customAccentHex = "",
                            backgroundPreset = BackgroundPreset.Default,
                            customBackgroundHex = "",
                            serverSettings = updated,
                            settingsUi = it.settingsUi.copy(
                                settings = updated,
                                saving = false,
                                statusMessage = "Settings reset to defaults",
                            ),
                        )
                    }
                    persistPreferences()
                }
                .onFailure { err ->
                    _state.update {
                        it.copy(settingsUi = it.settingsUi.copy(saving = false, statusMessage = err.message))
                    }
                }
        }
    }

    fun restartLocalAcp(provider: String = "all", force: Boolean = false) {
        val currentApi = api ?: return
        scope.launch {
            runCatching { currentApi.restartLocalAcp(provider = provider, force = force) }
                .onSuccess {
                    _state.update {
                        it.copy(settingsUi = it.settingsUi.copy(statusMessage = "ACP restart requested"))
                    }
                }
                .onFailure { err ->
                    _state.update {
                        it.copy(settingsUi = it.settingsUi.copy(statusMessage = err.message ?: "Restart failed"))
                    }
                }
        }
    }

    fun refreshNodes() {
        val currentApi = api ?: return
        scope.launch {
            runCatching { currentApi.listNodes() }
                .onSuccess { resp ->
                    _state.update {
                        it.copy(
                            nodes = resp.nodes,
                            localNodeLabel = resp.localLabel.ifBlank { it.localNodeLabel },
                            settingsUi = it.settingsUi.copy(
                                nodes = resp.nodes,
                                localNodeLabel = resp.localLabel.ifBlank { it.settingsUi.localNodeLabel },
                                customizationsSummary = resp.customizationsSummary ?: it.settingsUi.customizationsSummary,
                            ),
                        )
                    }
                }
        }
    }

    fun createPairCode(label: String = "", nodeId: String = "") {
        val currentApi = api ?: return
        _state.update { it.copy(settingsUi = it.settingsUi.copy(pairingInFlight = true, pairDialog = null)) }
        scope.launch {
            runCatching { currentApi.createPairCode(CreatePairCodeRequest(label = label, nodeId = nodeId)) }
                .onSuccess { resp ->
                    _state.update {
                        it.copy(settingsUi = it.settingsUi.copy(pairingInFlight = false, pairDialog = resp))
                    }
                }
                .onFailure { err ->
                    _state.update {
                        it.copy(
                            settingsUi = it.settingsUi.copy(
                                pairingInFlight = false,
                                statusMessage = err.message ?: "Failed to create pair code",
                            ),
                        )
                    }
                }
        }
    }

    fun clearPairDialog() {
        _state.update { it.copy(settingsUi = it.settingsUi.copy(pairDialog = null)) }
    }

    fun renameNode(nodeId: String, label: String) {
        val currentApi = api ?: return
        scope.launch {
            runCatching { currentApi.updateNode(nodeId, UpdateNodeRequest(label = label.trim())) }
                .onSuccess { refreshNodes() }
                .onFailure { err ->
                    _state.update {
                        it.copy(settingsUi = it.settingsUi.copy(statusMessage = err.message ?: "Rename failed"))
                    }
                }
        }
    }

    fun updateNodeMachineConfig(nodeId: String, machineConfig: JsonObject) {
        val currentApi = api ?: return
        scope.launch {
            runCatching { currentApi.updateNode(nodeId, UpdateNodeRequest(machineConfig = machineConfig)) }
                .onSuccess {
                    refreshNodes()
                    _state.update {
                        it.copy(settingsUi = it.settingsUi.copy(statusMessage = "Device config saved"))
                    }
                }
                .onFailure { err ->
                    _state.update {
                        it.copy(settingsUi = it.settingsUi.copy(statusMessage = err.message ?: "Update failed"))
                    }
                }
        }
    }

    fun rotateNodeToken(nodeId: String) {
        val currentApi = api ?: return
        scope.launch {
            runCatching { currentApi.rotateNodeToken(nodeId) }
                .onSuccess {
                    _state.update {
                        it.copy(settingsUi = it.settingsUi.copy(statusMessage = "Node token rotated"))
                    }
                    refreshNodes()
                }
                .onFailure { err ->
                    _state.update {
                        it.copy(settingsUi = it.settingsUi.copy(statusMessage = err.message ?: "Rotate failed"))
                    }
                }
        }
    }

    fun revokeNode(nodeId: String, preserveUsage: Boolean = false) {
        val currentApi = api ?: return
        scope.launch {
            runCatching { currentApi.revokeNode(nodeId, preserveUsage = preserveUsage) }
                .onSuccess {
                    terminalLruKeys.removeAll { it.startsWith("$nodeId:") }
                    _state.update { st ->
                        val activeRemoved = st.activeSession?.nodeId == nodeId
                        val base = if (activeRemoved) st.withClearedActiveSession(null) else st
                        base.copy(
                            nodes = st.nodes.filterNot { it.id == nodeId },
                            sessions = st.sessions.filterNot { it.nodeId == nodeId },
                            projects = st.projects.filterNot { it.nodeId == nodeId },
                            workspaces = st.workspaces.filterNot { it.nodeId == nodeId },
                            sidebarDeviceFilter = if (st.sidebarDeviceFilter == nodeId) "all" else st.sidebarDeviceFilter,
                            settingsUi = st.settingsUi.copy(
                                nodes = st.settingsUi.nodes.filterNot { it.id == nodeId },
                                statusMessage = "Device revoked",
                            ),
                        )
                    }
                    refreshSessions()
                }
                .onFailure { err ->
                    _state.update {
                        it.copy(settingsUi = it.settingsUi.copy(statusMessage = err.message ?: "Revoke failed"))
                    }
                }
        }
    }

    fun restartNodeAcp(nodeId: String, provider: String = "all", force: Boolean = false) {
        val currentApi = api ?: return
        scope.launch {
            runCatching { currentApi.restartNodeAcp(nodeId, provider = provider, force = force) }
                .onSuccess {
                    _state.update {
                        it.copy(settingsUi = it.settingsUi.copy(statusMessage = "Remote ACP restart requested"))
                    }
                }
                .onFailure { err ->
                    _state.update {
                        it.copy(settingsUi = it.settingsUi.copy(statusMessage = err.message ?: "Remote restart failed"))
                    }
                }
        }
    }

    fun triggerNodeUpdate(nodeId: String, forceRestart: Boolean = false) {
        val currentApi = api ?: return
        scope.launch {
            runCatching { currentApi.triggerNodeUpdate(nodeId, forceRestart = forceRestart) }
                .onSuccess {
                    _state.update {
                        it.copy(settingsUi = it.settingsUi.copy(statusMessage = "Update requested on spoke"))
                    }
                    refreshNodes()
                }
                .onFailure { err ->
                    _state.update {
                        it.copy(settingsUi = it.settingsUi.copy(statusMessage = err.message ?: "Update failed"))
                    }
                }
        }
    }

    fun syncCustomizationsNow(nodeId: String? = null) {
        val currentApi = api ?: return
        scope.launch {
            runCatching { currentApi.syncCustomizationsNow(nodeId = nodeId, force = true) }
                .onSuccess {
                    _state.update {
                        it.copy(settingsUi = it.settingsUi.copy(statusMessage = "Global customizations sync sent"))
                    }
                    refreshNodes()
                }
                .onFailure { err ->
                    _state.update {
                        it.copy(settingsUi = it.settingsUi.copy(statusMessage = err.message ?: "Sync failed"))
                    }
                }
        }
    }

    fun refreshStorageStats(nodeId: String? = null) {
        val currentApi = api ?: return
        _state.update { it.copy(settingsUi = it.settingsUi.copy(storageLoading = true)) }
        scope.launch {
            runCatching {
                val raw = currentApi.getStorageStats(nodeId)
                AgyJson.decodeFromJsonElement<StorageStatsResponse>(raw)
            }.onSuccess { stats ->
                _state.update {
                    it.copy(
                        settingsUi = it.settingsUi.copy(
                            storageStats = stats,
                            storageLoading = false,
                        ),
                    )
                }
            }.onFailure { err ->
                _state.update {
                    it.copy(
                        settingsUi = it.settingsUi.copy(
                            storageLoading = false,
                            storageResultMessage = if (err is AgyApiException && err.statusCode == 404) {
                                "Storage retention requires restarting the backend server"
                            } else {
                                err.message ?: "Failed to inspect storage"
                            },
                        ),
                    )
                }
            }
        }
    }

    fun runStorageCleanup(req: StorageCleanupRequest) {
        val currentApi = api ?: return
        _state.update { it.copy(settingsUi = it.settingsUi.copy(storageLoading = true, storageResultMessage = null)) }
        scope.launch {
            runCatching {
                val raw = currentApi.runStorageCleanup(req)
                AgyJson.decodeFromJsonElement<org.ko6lvm.agyremote.shared.model.StorageCleanupResponse>(raw)
            }.onSuccess { res ->
                val msg = if (res.dryRun) {
                    "Preview: ${res.scratchCandidates.size} scratch dirs, ${res.agyCandidates.size + res.opencodeCandidates.size} idle chats eligible"
                } else {
                    "Cleaned ${res.removedScratch.size} scratch dirs, ${res.deletedAgy.size + res.deletedOpencode.size} chats"
                }
                _state.update {
                    it.copy(settingsUi = it.settingsUi.copy(storageLoading = false, storageResultMessage = msg))
                }
                if (!res.dryRun) {
                    refreshStorageStats(req.nodeId)
                    refreshSessions()
                }
            }.onFailure { err ->
                _state.update {
                    it.copy(settingsUi = it.settingsUi.copy(storageLoading = false, storageResultMessage = err.message ?: "Cleanup failed"))
                }
            }
        }
    }

    fun compactStorage(req: StorageCompactRequest) {
        val currentApi = api ?: return
        _state.update { it.copy(settingsUi = it.settingsUi.copy(storageLoading = true, storageResultMessage = null)) }
        scope.launch {
            runCatching {
                val raw = currentApi.compactStorage(req)
                AgyJson.decodeFromJsonElement<org.ko6lvm.agyremote.shared.model.StorageCompactResponse>(raw)
            }.onSuccess { res ->
                val msg = if (res.dryRun) {
                    "Compact preview complete"
                } else {
                    "Compaction complete"
                }
                _state.update {
                    it.copy(settingsUi = it.settingsUi.copy(storageLoading = false, storageResultMessage = msg))
                }
                if (!res.dryRun) refreshStorageStats(req.nodeId)
            }.onFailure { err ->
                _state.update {
                    it.copy(settingsUi = it.settingsUi.copy(storageLoading = false, storageResultMessage = err.message ?: "Compaction failed"))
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
                    val base = it.withClearedActiveSession(null)
                    applyBootstrapIntoState(base, boot, client.baseUrl, loginResp.token, extraHeaders)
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
            terminalLruKeys.clear()
            terminalScrollbackCache.clear()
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

    fun setSidebarDeviceFilter(nodeId: String) {
        val clean = nodeId.ifBlank { "all" }
        _state.update { st ->
            val nextProviderFilter = if (
                st.providerFilter == ProviderFilter.OpenCode &&
                !st.isOpenCodeAvailableOnNode(clean)
            ) {
                ProviderFilter.All
            } else {
                st.providerFilter
            }
            st.copy(sidebarDeviceFilter = clean, providerFilter = nextProviderFilter)
        }
    }

    fun setDraftNodeId(nodeId: String) {
        val clean = nodeId.ifBlank { "local" }
        _state.update { it.copy(draftNodeId = clean) }
        loadProviderCatalog("agy", cwd = "", nodeId = clean)
        loadProviderCatalog("opencode", cwd = "", nodeId = clean)
    }

    fun saveScrollPosition(sessionId: String, firstVisibleItemIndex: Int, firstVisibleItemScrollOffset: Int) {
        if (sessionId.isBlank()) return
        _state.update { st ->
            val next = LinkedHashMap(st.scrollPositions)
            next.remove(sessionId)
            next[sessionId] = firstVisibleItemIndex to firstVisibleItemScrollOffset
            while (next.size > 50) {
                val oldest = next.keys.firstOrNull() ?: break
                next.remove(oldest)
            }
            st.copy(scrollPositions = next)
        }
    }

    fun openNewChatDraft(nodeId: String? = null) {
        cancelPendingTailPatch()
        _state.update { st ->
            val prevKey = draftKeyForSession(st.activeSessionId)
            val nextDrafts = saveComposerDraftToMap(st.composerDrafts, prevKey, st.draftText, st.pendingAttachments)
            val restored = nextDrafts["__new__"] ?: ComposerDraft()
            val nextNode = nodeId?.takeIf { it.isNotBlank() } ?: st.draftNodeId
            st.withClearedActiveSession(nextSessionId = null).copy(
                draftNodeId = nextNode,
                draftText = restored.text,
                pendingAttachments = restored.attachments,
                composerDrafts = nextDrafts,
                errorMessage = null,
            )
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
        if (attachment.size > MAX_ATTACH_FILE_BYTES) {
            _state.update { it.copy(errorMessage = "Attachment exceeds 6 MiB limit") }
            return
        }
        _state.update { it.copy(pendingAttachments = it.pendingAttachments + attachment, errorMessage = null) }
    }

    fun addAttachments(attachments: List<PromptAttachment>) {
        if (attachments.isEmpty()) return
        val oversized = attachments.firstOrNull { it.size > MAX_ATTACH_FILE_BYTES }
        val valid = attachments.filter { it.size <= MAX_ATTACH_FILE_BYTES }
        _state.update { st ->
            st.copy(
                pendingAttachments = st.pendingAttachments + valid,
                errorMessage = if (oversized != null) {
                    "${oversized.name} exceeds 6 MiB limit"
                } else {
                    null
                },
            )
        }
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
        val stBefore = _state.value
        val session = stBefore.sessions.firstOrNull { it.sessionId == sessionId }
        val nodeId = session?.nodeId?.takeIf { it.isNotBlank() && it != "local" }
        cancelPendingTailPatch()
        _state.update { st ->
            val prevKey = draftKeyForSession(st.activeSessionId)
            val nextDrafts = if (st.activeSessionId == sessionId) {
                st.composerDrafts
            } else {
                saveComposerDraftToMap(st.composerDrafts, prevKey, st.draftText, st.pendingAttachments)
            }
            val restored = if (st.activeSessionId == sessionId) {
                ComposerDraft(st.draftText, st.pendingAttachments)
            } else {
                nextDrafts[sessionId] ?: ComposerDraft()
            }
            st.withClearedActiveSession(nextSessionId = sessionId).copy(
                unreadSessionIds = st.unreadSessionIds - sessionId,
                loadingHistory = true,
                activeOffline = session?.nodeOnline == false,
                activeHistorySource = if (session?.nodeOnline == false) "offline_cache" else "",
                draftText = restored.text,
                pendingAttachments = restored.attachments,
                composerDrafts = nextDrafts,
                errorMessage = null,
            )
        }
        socketClient.subscribe(sessionId, session?.cwd.orEmpty(), session?.provider, nodeId = nodeId)
        scope.launch {
            runCatching {
                val initial = currentApi.getHistory(
                    sessionId = sessionId,
                    provider = session?.provider,
                    cwd = session?.cwd,
                    nodeId = nodeId,
                )
                // Mirror web app.js:14212 — fallback to POST /load when online & no disk transcript exists
                if (!initial.offline &&
                    initial.source != "offline_cache" &&
                    !initial.hasDiskHistory &&
                    initial.source == "missing" &&
                    initial.messages.isEmpty()
                ) {
                    runCatching {
                        currentApi.loadSession(
                            sessionId = sessionId,
                            cwd = session?.cwd,
                            provider = session?.provider,
                            nodeId = nodeId,
                        )
                    }.getOrElse { initial }
                } else {
                    initial
                }
            }.onSuccess { history ->
                val isOfflineResult = history.offline || history.source == "offline_cache" || (session?.nodeOnline == false)
                val resolvedAttached = !isOfflineResult && (history.acpAttached || history.source == "memory")
                _state.update {
                    if (it.activeSessionId != sessionId) it
                    else {
                        val updatedSessions = it.sessions.map { s ->
                            if (s.sessionId == sessionId) {
                                s.copy(
                                    busy = if (isOfflineResult) false else history.busy,
                                    busyStartedAt = if (!isOfflineResult && history.busy) (history.busyStartedAt ?: s.busyStartedAt) else null,
                                    provider = history.provider.ifBlank { s.provider },
                                    activeSessionId = history.activeSessionId ?: s.activeSessionId,
                                    cwd = history.cwd.ifBlank { s.cwd },
                                    nodeOnline = if (history.offline || history.source == "offline_cache") false else history.nodeOnline,
                                )
                            } else s
                        }
                        it.copy(
                            sessions = updatedSessions,
                            activeHistorySource = history.source,
                            activeOffline = isOfflineResult,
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
                val offlineErr = (err as? AgyApiException)?.offline == true
                _state.update {
                    if (it.activeSessionId != sessionId) it
                    else it.copy(
                        loadingHistory = false,
                        activeOffline = offlineErr || it.activeOffline,
                        activeHistorySource = if (offlineErr) "offline_cache" else it.activeHistorySource,
                        errorMessage = err.message ?: "Failed to load history",
                    )
                }
            }
        }
    }

    fun loadEarlierMessages() {
        val currentApi = api ?: return
        val st = _state.value
        val sid = st.activeSessionId ?: return
        val before = st.activeNextBefore ?: return
        if (st.loadingEarlier || !st.activeHasMore || st.activeOffline) return
        val session = st.activeSession
        val nodeId = session?.nodeId?.takeIf { it.isNotBlank() && it != "local" }
        _state.update { it.copy(loadingEarlier = true) }
        scope.launch {
            runCatching {
                currentApi.getHistory(
                    sessionId = sid,
                    provider = session?.provider,
                    cwd = session?.cwd,
                    limit = 20,
                    before = before,
                    nodeId = nodeId,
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
        nodeId: String? = null,
    ) {
        val currentApi = api ?: return
        val targetNode = (nodeId ?: _state.value.draftNodeId).takeIf { it.isNotBlank() && it != "local" }
        scope.launch {
            runCatching {
                currentApi.createSession(
                    provider = provider,
                    cwd = cwd,
                    additionalDirectories = additionalDirectories,
                    model = model,
                    effort = effort,
                    nodeId = targetNode,
                )
            }.onSuccess { created ->
                refreshSessions()
                cancelPendingTailPatch()
                val createdNode = created.nodeId?.takeIf { it.isNotBlank() && it != "local" } ?: targetNode
                val resolvedLabel = created.nodeLabel
                    ?: createdNode?.let { nid -> _state.value.nodes.firstOrNull { it.id == nid }?.label }
                val summary = SessionSummary(
                    sessionId = created.sessionId,
                    title = created.title.ifBlank { "New conversation" },
                    cwd = created.cwd,
                    provider = created.provider,
                    projectId = created.projectId,
                    projectKey = created.projectKey,
                    projectName = created.projectName.ifBlank {
                        created.cwd.substringAfterLast('/').substringAfterLast('\\').ifBlank { "Unassigned" }
                    },
                    nodeId = createdNode,
                    nodeLabel = resolvedLabel,
                    nodeOnline = created.nodeOnline,
                    updatedAt = "9999-12-31T23:59:59.999Z",
                    canDelete = created.provider == "opencode",
                )
                _state.update { st ->
                    val prevKey = draftKeyForSession(st.activeSessionId)
                    val nextDrafts = saveComposerDraftToMap(st.composerDrafts, prevKey, st.draftText, st.pendingAttachments)
                        .toMutableMap()
                        .apply { remove("__new__") }
                    val merged = if (st.sessions.any { it.sessionId == summary.sessionId }) st.sessions else listOf(summary) + st.sessions
                    val sorted = if (st.nodes.isNotEmpty() || createdNode != null) sortSessionsByUpdatedAtDesc(merged) else merged
                    st.withClearedActiveSession(nextSessionId = created.sessionId).copy(
                        sessions = sorted,
                        activeConfigOptions = created.configOptions,
                        activeModelState = created.modelState,
                        activeAcpAttached = true,
                        draftText = "",
                        pendingAttachments = emptyList(),
                        composerDrafts = nextDrafts,
                        errorMessage = null,
                    )
                }
                socketClient.subscribe(created.sessionId, created.cwd, created.provider, nodeId = createdNode)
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
        val nodeId = sessionNodeId(sessionId)
        scope.launch {
            runCatching {
                currentApi.patchSessionMeta(sessionId = sessionId, title = newTitle.trim(), nodeId = nodeId)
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
        val nodeId = sessionNodeId(sessionId)
        scope.launch {
            runCatching {
                currentApi.patchSessionMeta(sessionId = sessionId, archived = archived, nodeId = nodeId)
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

    fun moveSessionToProject(sessionId: String, projectId: String?) {
        val currentApi = api ?: return
        val nodeId = sessionNodeId(sessionId)
        scope.launch {
            runCatching {
                // Send "" (not null) to reset projectOverrideId because AgyJson omits nulls (explicitNulls = false)
                currentApi.patchSessionMeta(
                    sessionId = sessionId,
                    projectId = projectId?.trim().orEmpty(),
                    nodeId = nodeId,
                )
            }.onSuccess {
                refreshSessions()
                if (_state.value.activeView == AppView.Usage) {
                    refreshRetiredProjects()
                    refreshUsageDashboard()
                }
            }.onFailure { err ->
                _state.update { it.copy(errorMessage = err.message ?: "Failed to move chat") }
            }
        }
    }

    fun forkSession(sessionId: String? = _state.value.activeSessionId, mode: String = "balanced") {
        val currentApi = api ?: return
        val sid = sessionId?.takeIf { it.isNotBlank() } ?: return
        val stSnapshot = _state.value
        val session = stSnapshot.sessions.firstOrNull { it.sessionId == sid }
        if (session?.nodeOnline == false || (stSnapshot.activeSessionId == sid && stSnapshot.activeOffline)) {
            _state.update { it.copy(errorMessage = "Device is offline — cannot fork cached conversation") }
            return
        }
        if (session?.busy == true) {
            _state.update { it.copy(errorMessage = "Wait for the current turn to finish before forking") }
            return
        }
        val targetNode = session?.nodeId?.takeIf { it.isNotBlank() && it != "local" }
        scope.launch {
            runCatching {
                currentApi.forkSession(
                    sessionId = sid,
                    cwd = session?.cwd?.takeIf { it.isNotBlank() },
                    provider = session?.provider?.takeIf { it.isNotBlank() },
                    nodeId = targetNode,
                    mode = mode,
                    sourceTitle = session?.displayTitle,
                )
            }.onSuccess { forked ->
                val forkSid = forked.sessionId.ifBlank { return@onSuccess }
                cancelPendingTailPatch()
                val summary = SessionSummary(
                    sessionId = forkSid,
                    activeSessionId = forked.activeSessionId,
                    title = forked.title.ifBlank { "Forked conversation" },
                    cwd = forked.cwd,
                    provider = forked.provider.ifBlank { session?.provider ?: "agy" },
                    projectId = forked.projectId.ifBlank { session?.projectId.orEmpty() },
                    projectKey = forked.projectKey.ifBlank { session?.projectKey.orEmpty() },
                    projectName = forked.projectName.ifBlank { session?.projectName.orEmpty() },
                    nodeId = forked.nodeId ?: targetNode,
                    nodeLabel = forked.nodeLabel ?: session?.nodeLabel,
                    nodeOnline = forked.nodeOnline,
                    updatedAt = "9999-12-31T23:59:59.999Z",
                    canDelete = forked.provider == "opencode",
                )
                _state.update { st ->
                    val prevKey = draftKeyForSession(st.activeSessionId)
                    val nextDrafts = saveComposerDraftToMap(st.composerDrafts, prevKey, st.draftText, st.pendingAttachments)
                    val merged = if (st.sessions.any { it.sessionId == forkSid }) st.sessions else listOf(summary) + st.sessions
                    val sorted = if (st.nodes.isNotEmpty() || targetNode != null) sortSessionsByUpdatedAtDesc(merged) else merged
                    st.withClearedActiveSession(nextSessionId = forkSid).copy(
                        sessions = sorted,
                        activeHistorySource = forked.source,
                        activeOffline = forked.offline,
                        activeMessages = forked.messages,
                        activeHasMore = forked.hasMore,
                        activeNextBefore = forked.nextBefore ?: forked.startIndex.takeIf { it > 0 },
                        activeConfigOptions = forked.configOptions,
                        activeAvailableCommands = forked.availableCommands,
                        activeModelState = forked.modelState,
                        activeAcpAttached = forked.acpAttached || forked.source == "memory",
                        draftText = "",
                        pendingAttachments = emptyList(),
                        composerDrafts = nextDrafts,
                        errorMessage = null,
                    )
                }
                socketClient.subscribe(forkSid, forked.cwd, forked.provider.ifBlank { session?.provider }, nodeId = targetNode)
                refreshSessions()
            }.onFailure { err ->
                _state.update { it.copy(errorMessage = err.message ?: "Failed to fork conversation") }
            }
        }
    }

    fun deleteSession(sessionId: String, provider: String?) {
        val currentApi = api ?: return
        val nodeId = sessionNodeId(sessionId)
        scope.launch {
            runCatching {
                currentApi.deleteSession(sessionId = sessionId, provider = provider, nodeId = nodeId)
            }.onSuccess {
                if (_state.value.activeSessionId == sessionId) {
                    cancelPendingTailPatch()
                }
                _state.update { st ->
                    val nextSessions = st.sessions.filterNot { it.sessionId == sessionId }
                    val clearingActive = st.activeSessionId == sessionId
                    val base = if (clearingActive) st.withClearedActiveSession(nextSessionId = null) else st
                    base.copy(
                        sessions = nextSessions,
                        composerDrafts = st.composerDrafts - sessionId,
                    )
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
                    val nextNodes = resp.nodes.ifEmpty { st.nodes }
                    val nextLocalLabel = resp.localNodeLabel?.takeIf { it.isNotBlank() } ?: st.localNodeLabel
                    val finalSessions = if (nextNodes.isNotEmpty()) sortSessionsByUpdatedAtDesc(merged) else merged
                    st.copy(
                        sessions = finalSessions,
                        projects = resp.projects,
                        nodes = nextNodes,
                        localNodeLabel = nextLocalLabel,
                        settingsUi = st.settingsUi.copy(
                            nodes = nextNodes,
                            localNodeLabel = nextLocalLabel,
                        ),
                    )
                }
                updateKeepAliveService()
            }
        }
    }

    fun loadProviderCatalog(providerId: String, cwd: String? = null, nodeId: String? = null) {
        val currentApi = api ?: return
        val resolvedNode = (nodeId ?: activeNodeId() ?: "local").ifBlank { "local" }
        val remoteNode = resolvedNode.takeIf { it != "local" }
        val targetCwd = cwd ?: _state.value.activeSession?.cwd.orEmpty()
        scope.launch {
            runCatching {
                currentApi.getProviderCatalog(
                    providerId = providerId,
                    cwd = targetCwd.takeIf { it.isNotBlank() },
                    nodeId = remoteNode,
                )
            }.onSuccess { catalog ->
                _state.update { st ->
                    val nextByHost = st.providerCatalogsByHost.toMutableMap()
                    nextByHost["$resolvedNode:$providerId:$targetCwd"] = catalog
                    if (targetCwd.isNotEmpty() || !nextByHost.containsKey("$resolvedNode:$providerId:")) {
                        nextByHost["$resolvedNode:$providerId:"] = catalog
                    }
                    st.copy(
                        providerCatalogs = if (resolvedNode == "local") st.providerCatalogs + (providerId to catalog) else st.providerCatalogs,
                        providerCatalogsByHost = nextByHost,
                    )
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
        val st = _state.value
        val sid = st.activeSessionId ?: return
        val session = st.activeSession
        val nodeId = session?.nodeId?.takeIf { it.isNotBlank() && it != "local" }
        // For Antigravity sessions, route model/effort/mode changes through POST /model-state
        // so unloaded sessions succeed from disk instead of hitting 404 on /config (matching app.js).
        if ((session?.provider ?: "agy") == "agy" &&
            (configId == "model" || configId == "thought_level" || configId == "effort" || configId == "mode")
        ) {
            val cur = st.activeModelState ?: ModelState()
            val catModels = st.effectiveProviderCatalog("agy", session?.resolvedNodeId, session?.cwd)?.models.orEmpty()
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
                currentApi.setConfigOption(sid, configId, value, session?.provider, session?.cwd, nodeId = nodeId)
            }.onSuccess {
                _state.update { curSt ->
                    curSt.copy(
                        activeConfigOptions = curSt.activeConfigOptions.map { opt ->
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
        val nodeId = session?.nodeId?.takeIf { it.isNotBlank() && it != "local" }
        scope.launch {
            runCatching {
                currentApi.setModelState(sid, modelState, session?.provider, nodeId = nodeId)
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
        if (st.activeOffline || !session.nodeOnline) return
        val nodeId = session.nodeId?.takeIf { it.isNotBlank() && it != "local" }
        scope.launch {
            runCatching {
                if (session.provider == "opencode") {
                    currentApi.loadSession(sid, session.cwd, session.provider, nodeId = nodeId)
                } else {
                    currentApi.resumeSession(sid, session.cwd, session.provider, nodeId = nodeId)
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
        val nodeId = session.nodeId?.takeIf { it.isNotBlank() && it != "local" }
        scope.launch {
            runCatching {
                currentApi.getHistory(sessionId = sid, provider = session.provider, cwd = session.cwd, nodeId = nodeId)
            }.onSuccess { history ->
                applyReconciledHistory(sid, history)
            }
        }
    }

    private fun applyReconciledHistory(sid: String, history: SessionHistoryResponse) {
        val isOfflineResult = history.offline || history.source == "offline_cache"
        val resolvedAttached = !isOfflineResult && (history.acpAttached || history.source == "memory")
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
                            busy = if (isOfflineResult) false else history.busy,
                            busyStartedAt = if (!isOfflineResult && history.busy) (history.busyStartedAt ?: s.busyStartedAt) else null,
                            provider = history.provider.ifBlank { s.provider },
                            activeSessionId = history.activeSessionId ?: s.activeSessionId,
                            cwd = history.cwd.ifBlank { s.cwd },
                            nodeOnline = if (isOfflineResult) false else history.nodeOnline,
                        )
                    } else s
                }
                cur.copy(
                    sessions = updatedSessions,
                    activeHistorySource = history.source.ifBlank { cur.activeHistorySource },
                    activeOffline = isOfflineResult || cur.sessions.firstOrNull { it.sessionId == sid }?.nodeOnline == false,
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
        val nodeId = session?.nodeId?.takeIf { it.isNotBlank() && it != "local" }
        scope.launch {
            runCatching {
                currentApi.proceedWithExecutor(sid, session?.cwd, session?.provider, nodeId = nodeId)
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
        val nodeId = session.nodeId?.takeIf { it.isNotBlank() && it != "local" }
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
                    nodeId = nodeId,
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

        val forkCmd = Regex("^/fork(?:\\s+(light|balanced|deep|full))?\\s*$", RegexOption.IGNORE_CASE).matchEntire(trimmed)
        if (forkCmd != null) {
            val rawMode = forkCmd.groupValues[1].lowercase().ifBlank { "balanced" }
            val mode = if (rawMode == "full") "deep" else rawMode
            if (text == _state.value.draftText) {
                _state.update { it.copy(draftText = "") }
            }
            forkSession(sessionId = _state.value.activeSessionId, mode = mode)
            return
        }

        val currentApi = api ?: return
        val stSnapshot = _state.value
        if (stSnapshot.sendingPrompt && !queueIfBusy) return
        val sid = stSnapshot.activeSessionId ?: return
        val session = stSnapshot.activeSession
        if (stSnapshot.activeOffline || session?.nodeOnline == false) {
            _state.update { it.copy(errorMessage = "Device is offline — read-only cached transcript") }
            return
        }
        val nodeId = session?.nodeId?.takeIf { it.isNotBlank() && it != "local" }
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
                composerDrafts = st.composerDrafts - sid,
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
                        nodeId = nodeId,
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
                        nodeId = nodeId,
                    )
                } catch (err: AgyApiException) {
                    // Self-heal if server idle-evicted the session right before prompt arrived
                    if (err.statusCode == 404 && pendingSwitch == null && !err.offline) {
                        _state.update { it.copy(attachingSession = true) }
                        val resumed = currentApi.resumeSession(
                            sessionId = sid,
                            cwd = session?.cwd,
                            provider = session?.provider,
                            nodeId = nodeId,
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
                            nodeId = nodeId,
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
                        socketClient.subscribe(sid, nextCwd, nextProv, nodeId = nodeId)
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
                val apiErr = err as? AgyApiException
                val isNotLoaded = apiErr?.statusCode == 404
                val isOfflineErr = apiErr?.offline == true
                _state.update { st ->
                    val isCurrent = st.activeSessionId == sid
                    val rolledBackMsgs = if (optimisticMsg != null && isCurrent) {
                        st.activeMessages.filterNot { it.id == optimisticMsg.id }
                    } else {
                        st.activeMessages
                    }
                    val restoredDraftText = if (isCurrent && st.draftText.isBlank()) trimmed else st.draftText
                    val restoredAttachments = if (isCurrent && st.pendingAttachments.isEmpty()) attachments else st.pendingAttachments
                    val nextDrafts = if (!isCurrent && (trimmed.isNotBlank() || attachments.isNotEmpty())) {
                        val existing = st.composerDrafts[sid]
                        if (existing == null || (existing.text.isBlank() && existing.attachments.isEmpty())) {
                            saveComposerDraftToMap(st.composerDrafts, sid, trimmed, attachments)
                        } else {
                            st.composerDrafts
                        }
                    } else {
                        st.composerDrafts
                    }
                    st.copy(
                        sendingPrompt = false,
                        attachingSession = false,
                        draftText = restoredDraftText,
                        pendingAttachments = restoredAttachments,
                        composerDrafts = nextDrafts,
                        stagedHandoff = if (isCurrent) staged else st.stagedHandoff,
                        activeMessages = rolledBackMsgs,
                        activeAcpAttached = if (isCurrent && (isNotLoaded || isOfflineErr)) false else st.activeAcpAttached,
                        activeOffline = if (isCurrent && isOfflineErr) true else st.activeOffline,
                        activeHistorySource = if (isCurrent && isOfflineErr) "offline_cache" else st.activeHistorySource,
                        sessions = st.sessions.map { s ->
                            if (s.sessionId == sid) {
                                s.copy(
                                    busy = if (isOfflineErr) false else wasBusy,
                                    busyStartedAt = if (isOfflineErr) null else prevBusyStartedAt,
                                )
                            } else s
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
        val nodeId = activeNodeId()
        scope.launch {
            runCatching { currentApi.cancelTurn(sid, nodeId = nodeId) }
                .onFailure {
                    // Reconcile if cancel returns 404/409 so busy cannot remain stuck
                    reconcileActiveSession()
                }
        }
    }

    fun sendQueuedNow(itemId: String) {
        val currentApi = api ?: return
        val sid = _state.value.activeSessionId ?: return
        val nodeId = activeNodeId()
        scope.launch { runCatching { currentApi.sendQueuedMessageNow(sid, itemId, nodeId = nodeId) } }
    }

    fun removeQueued(itemId: String) {
        val currentApi = api ?: return
        val sid = _state.value.activeSessionId ?: return
        val nodeId = activeNodeId()
        scope.launch { runCatching { currentApi.removeQueuedMessage(sid, itemId, nodeId = nodeId) } }
    }

    fun clearQueued() {
        val currentApi = api ?: return
        val sid = _state.value.activeSessionId ?: return
        val nodeId = activeNodeId()
        scope.launch { runCatching { currentApi.clearQueuedMessages(sid, nodeId = nodeId) } }
    }

    fun respondPermission(requestId: String, optionId: String?, cancelled: Boolean = false) {
        val currentApi = api ?: return
        val permSid = _state.value.pendingPermissions.firstOrNull { it.requestId == requestId }?.sessionId
        val nodeId = extractNodeIdFromScopedId(requestId) ?: permSid?.takeIf { it.isNotBlank() }?.let(::sessionNodeId)
        scope.launch {
            runCatching {
                currentApi.respondPermission(requestId, optionId, cancelled, nodeId = nodeId)
            }.onSuccess {
                notifier.cancelNotification(requestId)
                _state.update { st ->
                    val removedBySid = st.pendingPermissions.filter { it.requestId == requestId }.groupingBy { it.sessionId }.eachCount()
                    val nextSessions = if (removedBySid.isEmpty()) st.sessions else {
                        st.sessions.map { s ->
                            val dec = removedBySid[s.sessionId] ?: 0
                            if (dec > 0) s.copy(pendingPermissionCount = (s.pendingPermissionCount - dec).coerceAtLeast(0)) else s
                        }
                    }
                    st.copy(
                        sessions = nextSessions,
                        pendingPermissions = st.pendingPermissions.filterNot { it.requestId == requestId },
                    )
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
        val qSid = _state.value.pendingQuestions.firstOrNull { it.requestId == requestId }?.sessionId
        val nodeId = extractNodeIdFromScopedId(requestId) ?: qSid?.takeIf { it.isNotBlank() }?.let(::sessionNodeId)
        scope.launch {
            runCatching {
                currentApi.respondQuestion(
                    requestId = requestId,
                    action = if (cancelled) "cancel" else "accept",
                    content = content,
                    answers = answers,
                    cancelled = cancelled,
                    nodeId = nodeId,
                )
            }.onSuccess {
                notifier.cancelNotification(requestId)
                _state.update { st ->
                    val removedBySid = st.pendingQuestions.filter { it.requestId == requestId }.groupingBy { it.sessionId }.eachCount()
                    val nextSessions = if (removedBySid.isEmpty()) st.sessions else {
                        st.sessions.map { s ->
                            val dec = removedBySid[s.sessionId] ?: 0
                            if (dec > 0) s.copy(pendingQuestionCount = (s.pendingQuestionCount - dec).coerceAtLeast(0)) else s
                        }
                    }
                    st.copy(
                        sessions = nextSessions,
                        pendingQuestions = st.pendingQuestions.filterNot { it.requestId == requestId },
                    )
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
        }
    }

    fun refreshEnvironment() {
        val currentApi = api ?: return
        val session = _state.value.activeSession ?: return
        val targetSid = session.sessionId
        val targetCwd = session.cwd
        val nodeId = session.nodeId?.takeIf { it.isNotBlank() && it != "local" }
        _state.update { it.copy(inspector = it.inspector.copy(loadingEnvironment = true)) }
        scope.launch {
            runCatching {
                currentApi.getEnvironment(targetSid, targetCwd, session.provider, nodeId = nodeId)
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
        val nodeId = session.nodeId?.takeIf { it.isNotBlank() && it != "local" }
        _state.update { it.copy(inspector = it.inspector.copy(loadingChanges = true)) }
        scope.launch {
            runCatching {
                currentApi.getChanges(targetCwd, sessionId = targetSid, nodeId = nodeId)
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
        val nodeId = session.nodeId?.takeIf { it.isNotBlank() && it != "local" }
        if (relPath.isEmpty()) {
            _state.update { it.copy(inspector = it.inspector.copy(loadingFiles = true)) }
        }
        scope.launch {
            runCatching {
                currentApi.getFileTree(targetCwd, targetSid, relPath, nodeId = nodeId)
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
        val nodeId = session.nodeId?.takeIf { it.isNotBlank() && it != "local" }
        val highlightLines = MarkdownParser.parseFileLinkLines(relPath)
        _state.update { it.copy(inspector = it.inspector.copy(loadingOpenFile = true)) }
        scope.launch {
            runCatching {
                currentApi.getWorkspaceFile(targetCwd, targetSid, relPath, source, nodeId = nodeId)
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

    suspend fun loadWorkspaceImage(rawUrl: String, explicitSource: String? = null): ImageBitmap? {
        val currentApi = api ?: return null
        val session = _state.value.activeSession ?: return null
        val clean = rawUrl.trim()
        if (clean.isEmpty()) return null
        if (clean.startsWith("http://", ignoreCase = true) ||
            clean.startsWith("https://", ignoreCase = true) ||
            clean.startsWith("javascript:", ignoreCase = true) ||
            clean.startsWith("data:", ignoreCase = true)
        ) {
            return null
        }
        val cwd = session.cwd
        val sid = session.sessionId
        val nodeId = session.nodeId?.takeIf { it.isNotBlank() && it != "local" }

        val (relPath, source) = when {
            clean.startsWith("file://", ignoreCase = true) -> {
                val fsPath = clean.removePrefix("file://").removePrefix("file:")
                    .replace(Regex("^/([A-Za-z]:/)"), "$1")
                if (explicitSource != null) {
                    fsPath to explicitSource
                } else {
                    val normCwd = cwd.replace('\\', '/').trimEnd('/')
                    val normFs = fsPath.replace('\\', '/')
                    if (normCwd.isNotEmpty() && normFs.startsWith("$normCwd/", ignoreCase = true)) {
                        normFs.substring(normCwd.length + 1) to "workspace"
                    } else {
                        fsPath to "external"
                    }
                }
            }
            clean.startsWith("artifacts/", ignoreCase = true) -> {
                clean.substring("artifacts/".length) to (explicitSource ?: "artifacts")
            }
            else -> clean to (explicitSource ?: "workspace")
        }
        if (relPath.endsWith(".svg", ignoreCase = true)) return null

        val cacheKey = "${nodeId ?: "local"}:$cwd:$sid:$source:$relPath"
        imageCacheMutex.withLock {
            imageBitmapCache[cacheKey]?.let { hit ->
                imageLruKeys.remove(cacheKey)
                imageLruKeys.addLast(cacheKey)
                return hit
            }
        }

        val bytes = runCatching {
            currentApi.getWorkspaceRawBytes(
                cwd = cwd,
                sessionId = sid,
                relPath = relPath,
                source = source,
                nodeId = nodeId,
            )
        }.getOrNull() ?: return null
        val bmp = decodeImageBytes(bytes) ?: return null
        imageCacheMutex.withLock {
            imageLruKeys.remove(cacheKey)
            imageLruKeys.addLast(cacheKey)
            imageBitmapCache[cacheKey] = bmp
            while (imageLruKeys.size > 24) {
                val evicted = imageLruKeys.removeFirst()
                imageBitmapCache.remove(evicted)
            }
        }
        return bmp
    }

    fun refreshSwarm() {
        val currentApi = api ?: return
        val session = _state.value.activeSession ?: return
        val targetSid = session.sessionId
        val nodeId = session.nodeId?.takeIf { it.isNotBlank() && it != "local" }
        _state.update { it.copy(inspector = it.inspector.copy(loadingSwarm = true)) }
        scope.launch {
            runCatching {
                currentApi.getSwarm(targetSid, session.provider, nodeId = nodeId)
            }.onSuccess { swarm ->
                _state.update { st ->
                    if (st.activeSessionId != targetSid) st
                    else st.copy(inspector = st.inspector.copy(swarm = swarm, loadingSwarm = false))
                }
            }.onFailure { err ->
                val offlineErr = (err as? AgyApiException)?.offline == true
                _state.update { st ->
                    if (st.activeSessionId != targetSid) st
                    else st.copy(
                        inspector = st.inspector.copy(
                            swarm = if (offlineErr) SwarmStateResponse(offline = true, nodeId = nodeId) else st.inspector.swarm,
                            loadingSwarm = false,
                        ),
                    )
                }
            }
        }
    }

    fun connectTerminal(forceReconnect: Boolean = false) {
        val st = _state.value
        if (!st.authenticated || st.baseUrl.isBlank() || st.bearerToken.isBlank()) return
        val active = st.activeSession
        val targetNode = active?.nodeId?.takeIf { it.isNotBlank() && it != "local" }
        val targetNodeObj = targetNode?.let { nid -> st.nodes.firstOrNull { it.id == nid } }
        if (targetNodeObj != null) {
            if (!targetNodeObj.online) {
                terminalSocketClient.disconnect()
                _state.update {
                    it.copy(
                        inspector = it.inspector.copy(
                            terminalBlockedCode = 4503,
                            terminalStatusMessage = "${targetNodeObj.label.ifBlank { targetNode }} is offline",
                        ),
                    )
                }
                return
            }
            if (targetNodeObj.capabilities.noTerminal) {
                terminalSocketClient.disconnect()
                _state.update {
                    it.copy(
                        inspector = it.inspector.copy(
                            terminalBlockedCode = 4403,
                            terminalStatusMessage = "Terminal disabled on this device (--no-terminal)",
                        ),
                    )
                }
                return
            }
        }
        val cwd = if (targetNode == null) {
            active?.cwd?.takeIf { it.isNotBlank() }
                ?: st.workspaces.firstOrNull { (it.nodeId ?: "local") == "local" }?.path.orEmpty()
        } else {
            // Never fall back to a local Hub workspace path when connecting to a spoke
            active.cwd
        }
        val cacheKey = "${targetNode ?: "local"}:$cwd"
        if (st.inspector.terminalCacheKey != cacheKey) {
            terminalBuffer.reset()
            val cached = terminalScrollbackCache[cacheKey]
            if (!cached.isNullOrEmpty()) {
                terminalBuffer.write(cached)
            }
        }
        terminalLruKeys.remove(cacheKey)
        terminalLruKeys.addLast(cacheKey)
        while (terminalLruKeys.size > 6) {
            val evicted = terminalLruKeys.removeFirst()
            terminalScrollbackCache.remove(evicted)
        }
        _state.update {
            it.copy(
                inspector = it.inspector.copy(
                    terminalCacheKey = cacheKey,
                    terminalBlockedCode = null,
                    terminalStatusMessage = null,
                    terminalRevision = it.inspector.terminalRevision + 1,
                ),
            )
        }
        terminalSocketClient.connect(
            baseUrl = st.baseUrl,
            bearerToken = st.bearerToken,
            cwd = cwd,
            nodeId = targetNode,
            cols = terminalBuffer.cols,
            rows = terminalBuffer.rows,
            extraHeaders = st.extraHeaders,
            forceReconnect = forceReconnect,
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
        val activeKey = _state.value.inspector.terminalCacheKey
        if (activeKey.isNotBlank()) terminalScrollbackCache.remove(activeKey)
        terminalSocketClient.sendClear()
        _state.update { it.copy(inspector = it.inspector.copy(terminalRevision = it.inspector.terminalRevision + 1)) }
    }

    fun restartTerminal() {
        terminalBuffer.reset()
        val activeKey = _state.value.inspector.terminalCacheKey
        if (activeKey.isNotBlank()) terminalScrollbackCache.remove(activeKey)
        terminalSocketClient.sendRestart()
        _state.update {
            it.copy(
                inspector = it.inspector.copy(
                    terminalExited = false,
                    terminalExitCode = null,
                    terminalBlockedCode = null,
                    terminalStatusMessage = null,
                    terminalRevision = it.inspector.terminalRevision + 1,
                ),
            )
        }
    }

    internal fun applyTerminalEvent(evt: org.ko6lvm.agyremote.shared.model.TerminalWsEvent) {
        val activeKey = _state.value.inspector.terminalCacheKey
        when (evt.type) {
            "ready" -> {
                terminalBuffer.reset()
                terminalBuffer.resize(evt.cols, evt.rows)
                if (evt.scrollback.isNotEmpty()) {
                    terminalBuffer.write(evt.scrollback)
                }
                if (activeKey.isNotBlank()) {
                    terminalScrollbackCache[activeKey] = evt.scrollback.takeLast(128_000)
                }
                _state.update {
                    it.copy(
                        inspector = it.inspector.copy(
                            terminalCwd = evt.cwd,
                            terminalBackend = evt.backend.orEmpty(),
                            terminalBlockedCode = null,
                            terminalStatusMessage = null,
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
                    if (activeKey.isNotBlank()) {
                        terminalScrollbackCache[activeKey] =
                            (terminalScrollbackCache[activeKey].orEmpty() + evt.data).takeLast(128_000)
                    }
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
            "error" -> {
                _state.update {
                    it.copy(
                        inspector = it.inspector.copy(
                            terminalStatusMessage = evt.error ?: evt.data.ifBlank { "Terminal error" },
                            terminalRevision = it.inspector.terminalRevision + 1,
                        ),
                    )
                }
            }
            "closed" -> {
                val msg = when (evt.code) {
                    4401 -> evt.error ?: "Authentication expired — sign in again"
                    4403 -> evt.error ?: "Terminal disabled or unsupported on this device (requires >= v0.3.33 without --no-terminal)"
                    4404 -> evt.error ?: "Target device was not found"
                    4429 -> evt.error ?: "Maximum terminal sessions reached on this device"
                    4503 -> evt.error ?: "Target device is offline"
                    4504 -> evt.error ?: "Timed out opening remote terminal"
                    else -> evt.error ?: "Terminal connection closed (${evt.code ?: ""})"
                }
                _state.update {
                    it.copy(
                        inspector = it.inspector.copy(
                            terminalBlockedCode = evt.code,
                            terminalStatusMessage = msg,
                            terminalRevision = it.inspector.terminalRevision + 1,
                        ),
                    )
                }
            }
        }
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
                    val activeIsLocalAgy = (st.activeSession?.provider ?: "agy") == "agy" &&
                        (st.activeSession?.resolvedNodeId ?: "local") == "local"
                    val incomingCatalogs = event.providerCatalogs.orEmpty()
                    val nextCatalogs = if (incomingCatalogs.isEmpty()) st.providerCatalogs else st.providerCatalogs + incomingCatalogs
                    val nextByHost = if (incomingCatalogs.isEmpty()) {
                        st.providerCatalogsByHost
                    } else {
                        st.providerCatalogsByHost.toMutableMap().apply {
                            incomingCatalogs.forEach { (pid, cat) -> put("local:$pid:", cat) }
                        }
                    }
                    val nextProvidersMap = event.providers?.takeIf { it.isNotEmpty() } ?: st.providersMap
                    st.copy(
                        acpStatus = nextStatus ?: st.acpStatus,
                        serverInfo = event.server ?: st.serverInfo,
                        providersMap = nextProvidersMap,
                        providerCatalogs = nextCatalogs,
                        providerCatalogsByHost = nextByHost,
                        sessions = if (agyDisconnected) {
                            st.sessions.map { s ->
                                if (s.provider == "agy" && s.resolvedNodeId == "local") {
                                    s.copy(busy = false, busyStartedAt = null)
                                } else s
                            }
                        } else st.sessions,
                        activeAcpAttached = if (agyDisconnected && activeIsLocalAgy) false else st.activeAcpAttached,
                        pendingPermissions = if (agyDisconnected) {
                            st.pendingPermissions.filter { p -> extractNodeIdFromScopedId(p.requestId) != null }
                        } else st.pendingPermissions,
                        pendingQuestions = if (agyDisconnected) {
                            st.pendingQuestions.filter { q -> extractNodeIdFromScopedId(q.requestId) != null }
                        } else st.pendingQuestions,
                        queuedMessages = if (agyDisconnected && activeIsLocalAgy) emptyList() else st.queuedMessages,
                    )
                }
                updateKeepAliveService()
            }

            "node_status" -> {
                val nid = event.nodeId?.takeIf { it.isNotBlank() && it != "local" } ?: return
                val nextOnline = event.online ?: false
                val decodedProviders: Map<String, NodeProviderStatus>? = event.providers?.mapNotNull { (k, v) ->
                    runCatching { k to AgyJson.decodeFromJsonElement<NodeProviderStatus>(v) }.getOrNull()
                }?.toMap()
                var shouldReconnectTerminal = false
                var shouldRefreshPairedNodes = false
                _state.update { st ->
                    val existing = st.nodes.firstOrNull { it.id == nid }
                    val wasOnline = existing?.online ?: false
                    val mergedNode = (existing ?: org.ko6lvm.agyremote.shared.model.PairedNode(id = nid)).let { base ->
                        base.copy(
                            label = event.label?.takeIf { it.isNotBlank() } ?: base.label,
                            online = nextOnline,
                            platform = event.platform?.takeIf { it.isNotBlank() } ?: base.platform,
                            appVersion = event.appVersion?.takeIf { it.isNotBlank() } ?: base.appVersion,
                            gitSha = event.gitSha?.takeIf { it.isNotBlank() } ?: base.gitSha,
                            hasInventory = event.hasInventory ?: base.hasInventory,
                            sessionCount = event.sessionCount ?: base.sessionCount,
                            capabilities = event.capabilities ?: base.capabilities,
                            machineConfig = event.machineConfig ?: base.machineConfig,
                            updateStatus = event.updateStatus ?: base.updateStatus,
                            usageScan = event.usageScan ?: base.usageScan,
                            providers = decodedProviders?.takeIf { it.isNotEmpty() } ?: base.providers,
                        )
                    }
                    val nextNodes = if (existing != null) {
                        st.nodes.map { if (it.id == nid) mergedNode else it }
                    } else {
                        st.nodes + mergedNode
                    }
                    val nextSessions = st.sessions.map { s ->
                        if (s.resolvedNodeId == nid) {
                            s.copy(
                                nodeOnline = nextOnline,
                                nodeLabel = mergedNode.label.ifBlank { s.nodeLabel },
                                busy = if (!nextOnline) false else s.busy,
                                busyStartedAt = if (!nextOnline) null else s.busyStartedAt,
                            )
                        } else s
                    }
                    val activeBelongsToNode = st.activeSession?.resolvedNodeId == nid
                    if (!wasOnline &&
                        nextOnline &&
                        activeBelongsToNode &&
                        st.inspector.visible &&
                        st.inspector.activeTab == InspectorTab.Terminal &&
                        st.inspector.terminalBlockedCode == 4503
                    ) {
                        shouldReconnectTerminal = true
                    }
                    if (st.settingsUi.pairDialog?.nodeId == nid && nextOnline) {
                        shouldRefreshPairedNodes = true
                    }
                    st.copy(
                        nodes = nextNodes,
                        sessions = nextSessions,
                        activeOffline = if (activeBelongsToNode) !nextOnline else st.activeOffline,
                        settingsUi = st.settingsUi.copy(nodes = nextNodes),
                    )
                }
                if (shouldReconnectTerminal) connectTerminal(forceReconnect = true)
                if (shouldRefreshPairedNodes) refreshNodes()
                updateKeepAliveService()
            }

            "inventory_updated", "projects_updated" -> {
                refreshSessions()
                if (_state.value.nodes.isNotEmpty() || _state.value.activeView == AppView.Settings) {
                    refreshNodes()
                }
            }

            "customizations_sync_status" -> {
                if (event.customizationsSummary != null) {
                    _state.update {
                        it.copy(settingsUi = it.settingsUi.copy(customizationsSummary = event.customizationsSummary))
                    }
                }
                refreshNodes()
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
                var targetNode: String? = null
                _state.update { st ->
                    val nextSessions = st.sessions.map { s ->
                        if (s.sessionId == sid) {
                            nextCwd = s.cwd
                            targetNode = s.nodeId?.takeIf { it.isNotBlank() && it != "local" }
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
                    socketClient.subscribe(sid, nextCwd, nextProvider, nodeId = targetNode)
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
                                    customTitle = meta.customTitle ?: s.customTitle,
                                    hasCustomTitle = meta.customTitle?.isNotBlank() ?: s.hasCustomTitle,
                                    archived = meta.archived ?: s.archived,
                                    projectId = meta.projectOverrideId ?: s.projectId,
                                )
                            } else s
                        },
                    )
                }
                if (meta.projectOverrideId != null) {
                    refreshSessions()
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
                val matching = _state.value.pendingPermissions.filter { p ->
                    (reqId != null && p.requestId == reqId) ||
                        (tcId != null && p.toolCallId == tcId && (sid == null || p.sessionId == sid))
                }
                matching.forEach { notifier.cancelNotification(it.requestId) }
                val removedBySid = matching.groupingBy { it.sessionId }.eachCount()
                _state.update { st ->
                    val nextSessions = if (removedBySid.isEmpty()) st.sessions else {
                        st.sessions.map { s ->
                            val dec = removedBySid[s.sessionId] ?: 0
                            if (dec > 0) s.copy(pendingPermissionCount = (s.pendingPermissionCount - dec).coerceAtLeast(0)) else s
                        }
                    }
                    st.copy(
                        sessions = nextSessions,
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
                    else {
                        val nextSessions = if (perm.sessionId.isNotBlank()) {
                            st.sessions.map { s ->
                                if (s.sessionId == perm.sessionId || s.activeSessionId == perm.sessionId) {
                                    s.copy(pendingPermissionCount = s.pendingPermissionCount + 1)
                                } else s
                            }
                        } else st.sessions
                        st.copy(
                            sessions = nextSessions,
                            pendingPermissions = st.pendingPermissions + perm,
                        )
                    }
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
                val removed = _state.value.pendingPermissions.filter { it.requestId == reqId }
                val removedBySid = removed.groupingBy { it.sessionId }.eachCount()
                _state.update { st ->
                    val nextSessions = if (removedBySid.isEmpty()) st.sessions else {
                        st.sessions.map { s ->
                            val dec = removedBySid[s.sessionId] ?: 0
                            if (dec > 0) s.copy(pendingPermissionCount = (s.pendingPermissionCount - dec).coerceAtLeast(0)) else s
                        }
                    }
                    st.copy(
                        sessions = nextSessions,
                        pendingPermissions = st.pendingPermissions.filterNot { it.requestId == reqId },
                    )
                }
            }

            "question_request" -> {
                val q = event.request?.let { reqObj ->
                    runCatching { AgyJson.decodeFromString<PendingQuestion>(reqObj.toString()) }.getOrNull()
                } ?: return
                if (q.requestId.isBlank()) return
                _state.update { st ->
                    if (st.pendingQuestions.any { it.requestId == q.requestId }) st
                    else {
                        val nextSessions = if (q.sessionId.isNotBlank()) {
                            st.sessions.map { s ->
                                if (s.sessionId == q.sessionId || s.activeSessionId == q.sessionId) {
                                    s.copy(pendingQuestionCount = s.pendingQuestionCount + 1)
                                } else s
                            }
                        } else st.sessions
                        st.copy(
                            sessions = nextSessions,
                            pendingQuestions = st.pendingQuestions + q,
                        )
                    }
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
                val removed = _state.value.pendingQuestions.filter { it.requestId == reqId }
                val removedBySid = removed.groupingBy { it.sessionId }.eachCount()
                _state.update { st ->
                    val nextSessions = if (removedBySid.isEmpty()) st.sessions else {
                        st.sessions.map { s ->
                            val dec = removedBySid[s.sessionId] ?: 0
                            if (dec > 0) s.copy(pendingQuestionCount = (s.pendingQuestionCount - dec).coerceAtLeast(0)) else s
                        }
                    }
                    st.copy(
                        sessions = nextSessions,
                        pendingQuestions = st.pendingQuestions.filterNot { it.requestId == reqId },
                    )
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
