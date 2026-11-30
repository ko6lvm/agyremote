package org.ko6lvm.agyremote.shared.state

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.ko6lvm.agyremote.shared.HostStateStorage
import org.ko6lvm.agyremote.shared.createDefaultHostStorage
import org.ko6lvm.agyremote.shared.defaultDeviceName
import org.ko6lvm.agyremote.shared.model.AcpStatus
import org.ko6lvm.agyremote.shared.model.PendingPermission
import org.ko6lvm.agyremote.shared.model.PersistedHostState
import org.ko6lvm.agyremote.shared.model.ProjectInfo
import org.ko6lvm.agyremote.shared.model.ServerInfo
import org.ko6lvm.agyremote.shared.model.SessionSummary
import org.ko6lvm.agyremote.shared.model.TurnMessage
import org.ko6lvm.agyremote.shared.model.UrlNormalizer
import org.ko6lvm.agyremote.shared.model.WsEnvelope
import org.ko6lvm.agyremote.shared.net.AcpSocketClient
import org.ko6lvm.agyremote.shared.net.AgyApiClient
import org.ko6lvm.agyremote.shared.net.WsConnectionState

enum class ProviderFilter { All, Agy, OpenCode }

data class AgyAppState(
    val authenticated: Boolean = false,
    val connecting: Boolean = false,
    val baseUrl: String = "",
    val errorMessage: String? = null,
    val wsState: WsConnectionState = WsConnectionState.Disconnected,
    val serverInfo: ServerInfo? = null,
    val acpStatus: AcpStatus? = null,
    val projects: List<ProjectInfo> = emptyList(),
    val sessions: List<SessionSummary> = emptyList(),
    val providerFilter: ProviderFilter = ProviderFilter.All,
    val activeSessionId: String? = null,
    val activeMessages: List<TurnMessage> = emptyList(),
    val loadingHistory: Boolean = false,
    val sendingPrompt: Boolean = false,
    val pendingPermissions: List<PendingPermission> = emptyList(),
) {
    val activeSession: SessionSummary?
        get() = sessions.firstOrNull { it.sessionId == activeSessionId }

    val filteredSessions: List<SessionSummary>
        get() = sessions.filter { s ->
            !s.archived && when (providerFilter) {
                ProviderFilter.All -> true
                ProviderFilter.Agy -> s.provider == "agy"
                ProviderFilter.OpenCode -> s.provider == "opencode"
            }
        }

    val groupedSessions: Map<String, List<SessionSummary>>
        get() = filteredSessions.groupBy { it.displayProject }
}

class AgyAppStore(
    private val storage: HostStateStorage = createDefaultHostStorage(),
    private val scope: CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.Default),
    private val apiFactory: (String, String, Map<String, String>) -> AgyApiClient = { url, token, headers ->
        AgyApiClient(baseUrl = url, bearerToken = token, extraHeaders = headers)
    },
    private val socketClient: AcpSocketClient = AcpSocketClient(scope),
) {
    private val _state = MutableStateFlow(AgyAppState())
    val state: StateFlow<AgyAppState> = _state.asStateFlow()

    private var api: AgyApiClient? = null

    init {
        scope.launch {
            socketClient.connectionState.collect { wsState ->
                _state.update { it.copy(wsState = wsState) }
            }
        }
        scope.launch {
            socketClient.events.collect { event ->
                applyWsEvent(event)
            }
        }
        restoreSavedSession()
    }

    private fun restoreSavedSession() {
        val saved = storage.load() ?: return
        if (saved.baseUrl.isBlank() || saved.token.isBlank()) return
        scope.launch {
            _state.update { it.copy(connecting = true, baseUrl = saved.baseUrl, errorMessage = null) }
            val client = apiFactory(saved.baseUrl, saved.token, saved.extraHeaders)
            runCatching {
                client.bootstrap()
            }.onSuccess { boot ->
                api = client
                _state.update {
                    it.copy(
                        authenticated = true,
                        connecting = false,
                        baseUrl = client.baseUrl,
                        serverInfo = boot.server,
                        acpStatus = boot.acp,
                        projects = boot.projects,
                        sessions = boot.sessions,
                    )
                }
                socketClient.connect(client.baseUrl, client.bearerToken, saved.extraHeaders)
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
                storage.save(
                    PersistedHostState(
                        baseUrl = client.baseUrl,
                        token = loginResp.token,
                        sid = loginResp.sid,
                        expiresAt = loginResp.expiresAt,
                        deviceName = deviceName,
                        extraHeaders = extraHeaders,
                    ),
                )
                _state.update {
                    it.copy(
                        authenticated = true,
                        connecting = false,
                        baseUrl = client.baseUrl,
                        errorMessage = null,
                        serverInfo = boot.server,
                        acpStatus = boot.acp,
                        projects = boot.projects,
                        sessions = boot.sessions,
                    )
                }
                socketClient.connect(client.baseUrl, loginResp.token, extraHeaders)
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
            socketClient.disconnect()
            api?.logout()
            api?.close()
            api = null
            storage.clear()
            _state.update {
                AgyAppState(baseUrl = it.baseUrl)
            }
        }
    }

    fun setProviderFilter(filter: ProviderFilter) {
        _state.update { it.copy(providerFilter = filter) }
    }

    fun selectSession(sessionId: String) {
        val currentApi = api ?: return
        val session = _state.value.sessions.firstOrNull { it.sessionId == sessionId }
        _state.update { it.copy(activeSessionId = sessionId, loadingHistory = true, errorMessage = null) }
        socketClient.subscribe(sessionId, session?.cwd.orEmpty(), session?.provider)
        scope.launch {
            runCatching {
                currentApi.getHistory(sessionId = sessionId, provider = session?.provider)
            }.onSuccess { history ->
                _state.update {
                    if (it.activeSessionId != sessionId) it
                    else it.copy(activeMessages = history.messages, loadingHistory = false)
                }
            }.onFailure { err ->
                _state.update {
                    it.copy(loadingHistory = false, errorMessage = err.message ?: "Failed to load history")
                }
            }
        }
    }

    fun refreshSessions() {
        val currentApi = api ?: return
        scope.launch {
            runCatching { currentApi.listSessions() }.onSuccess { resp ->
                _state.update { it.copy(sessions = resp.sessions, projects = resp.projects) }
            }
        }
    }

    fun sendPrompt(text: String) {
        val trimmed = text.trim()
        if (trimmed.isEmpty()) return
        val currentApi = api ?: return
        val sid = _state.value.activeSessionId ?: return
        val session = _state.value.activeSession
        _state.update { it.copy(sendingPrompt = true, errorMessage = null) }
        scope.launch {
            runCatching {
                currentApi.sendPrompt(sessionId = sid, text = trimmed, provider = session?.provider, cwd = session?.cwd)
            }.onSuccess {
                _state.update { it.copy(sendingPrompt = false) }
            }.onFailure { err ->
                _state.update { it.copy(sendingPrompt = false, errorMessage = err.message ?: "Prompt failed") }
            }
        }
    }

    fun cancelActiveTurn() {
        val currentApi = api ?: return
        val sid = _state.value.activeSessionId ?: return
        scope.launch {
            runCatching { currentApi.cancelTurn(sid) }
        }
    }

    fun respondPermission(requestId: String, optionId: String?, cancelled: Boolean = false) {
        val currentApi = api ?: return
        scope.launch {
            runCatching {
                currentApi.respondPermission(requestId, optionId, cancelled)
            }.onSuccess {
                _state.update { st ->
                    st.copy(pendingPermissions = st.pendingPermissions.filterNot { it.requestId == requestId })
                }
            }
        }
    }

    internal fun applyWsEvent(event: WsEnvelope) {
        when (event.type) {
            "acp_status" -> _state.update {
                it.copy(
                    acpStatus = event.acp ?: it.acpStatus,
                    serverInfo = event.server ?: it.serverInfo,
                )
            }

            "session_update", "disk_update" -> {
                val sid = event.sessionId
                if (sid != null && sid == _state.value.activeSessionId) {
                    val incomingMessages = event.messages
                    val incomingSingle = event.message
                    if (!incomingMessages.isNullOrEmpty()) {
                        _state.update { it.copy(activeMessages = incomingMessages) }
                    } else if (incomingSingle != null) {
                        _state.update { st ->
                            val existingIdx = st.activeMessages.indexOfLast { it.id.isNotBlank() && it.id == incomingSingle.id }
                            val updated = if (existingIdx >= 0) {
                                st.activeMessages.toMutableList().apply { set(existingIdx, incomingSingle) }
                            } else {
                                st.activeMessages + incomingSingle
                            }
                            st.copy(activeMessages = updated)
                        }
                    }
                }
            }

            "turn_done", "turn_error" -> {
                val sid = event.sessionId
                _state.update { st ->
                    val updatedSessions = if (sid != null) {
                        st.sessions.map { s ->
                            if (s.sessionId == sid) s.copy(busy = event.busy ?: false, busyStartedAt = event.busyStartedAt)
                            else s
                        }
                    } else st.sessions
                    st.copy(
                        sessions = updatedSessions,
                        errorMessage = if (event.type == "turn_error") event.error else st.errorMessage,
                    )
                }
            }

            "permission_request" -> {
                val reqId = event.requestId ?: return
                val perm = PendingPermission(
                    requestId = reqId,
                    sessionId = event.sessionId.orEmpty(),
                    title = event.title.orEmpty(),
                    description = event.description.orEmpty(),
                    toolName = event.toolName.orEmpty(),
                    options = event.options.orEmpty(),
                )
                _state.update { st ->
                    if (st.pendingPermissions.any { it.requestId == reqId }) st
                    else st.copy(pendingPermissions = st.pendingPermissions + perm)
                }
            }

            "permission_resolved" -> {
                val reqId = event.requestId ?: return
                _state.update { st ->
                    st.copy(pendingPermissions = st.pendingPermissions.filterNot { it.requestId == reqId })
                }
            }
        }
    }
}
