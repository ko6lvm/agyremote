package org.ko6lvm.agyremote.shared.net

import io.ktor.client.HttpClient
import io.ktor.client.plugins.websocket.DefaultClientWebSocketSession
import io.ktor.client.plugins.websocket.webSocket
import io.ktor.client.request.header
import io.ktor.http.HttpHeaders
import io.ktor.websocket.Frame
import io.ktor.websocket.readText
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.ko6lvm.agyremote.shared.model.UrlNormalizer
import org.ko6lvm.agyremote.shared.model.WsEnvelope
import org.ko6lvm.agyremote.shared.platformUserAgent
import kotlin.math.min

enum class WsConnectionState {
    Disconnected,
    Connecting,
    Connected,
}

class AcpSocketClient(
    private val scope: CoroutineScope,
    private val httpClient: HttpClient = AgyApiClient.createDefaultClient(),
) {
    private val _connectionState = MutableStateFlow(WsConnectionState.Disconnected)
    val connectionState: StateFlow<WsConnectionState> = _connectionState.asStateFlow()

    private val _events = MutableSharedFlow<WsEnvelope>(extraBufferCapacity = 128)
    val events: SharedFlow<WsEnvelope> = _events.asSharedFlow()

    private var connectionJob: Job? = null
    private var activeSession: DefaultClientWebSocketSession? = null

    private var desiredSessionId: String? = null
    private var desiredCwd: String = ""
    private var desiredProvider: String? = null
    private var desiredNodeId: String? = null

    fun connect(baseUrl: String, bearerToken: String, extraHeaders: Map<String, String> = emptyMap()) {
        disconnect()
        val wsUrl = UrlNormalizer.toWebSocketUrl(baseUrl, "/ws/acp?nodes=1")
        connectionJob = scope.launch {
            var backoffMs = 1000L
            while (isActive) {
                _connectionState.value = WsConnectionState.Connecting
                try {
                    httpClient.webSocket(
                        urlString = wsUrl,
                        request = {
                            header(HttpHeaders.UserAgent, platformUserAgent())
                            header(HttpHeaders.Authorization, "Bearer $bearerToken")
                            for ((k, v) in extraHeaders) {
                                if (k.isNotBlank() && v.isNotBlank()) header(k, v)
                            }
                        },
                    ) {
                        activeSession = this
                        _connectionState.value = WsConnectionState.Connected
                        backoffMs = 1000L
                        desiredSessionId?.let {
                            sendSubscribeLocked(this, it, desiredCwd, desiredProvider, desiredNodeId)
                        }

                        for (frame in incoming) {
                            if (frame is Frame.Text) {
                                val text = frame.readText()
                                val envelope = parseWsEnvelope(text)
                                if (envelope != null) {
                                    _events.tryEmit(envelope)
                                }
                            }
                        }
                    }
                } catch (_: Throwable) {
                    // Reconnect below with exponential backoff
                } finally {
                    activeSession = null
                    _connectionState.value = WsConnectionState.Disconnected
                }
                delay(backoffMs)
                backoffMs = min(backoffMs * 2, 15_000L)
            }
        }
    }

    fun subscribe(
        sessionId: String?,
        cwd: String = "",
        provider: String? = null,
        nodeId: String? = null,
    ) {
        desiredSessionId = sessionId
        desiredCwd = cwd
        desiredProvider = provider
        desiredNodeId = nodeId?.takeIf { it.isNotBlank() && it != "local" }
        val ws = activeSession ?: return
        scope.launch {
            runCatching { sendSubscribeLocked(ws, sessionId, cwd, provider, desiredNodeId) }
        }
    }

    fun sendCancel(
        sessionId: String,
        provider: String? = null,
        nodeId: String? = null,
    ) {
        val ws = activeSession ?: return
        scope.launch {
            val payload = buildJsonObject {
                put("type", "cancel")
                put("sessionId", sessionId)
                if (!provider.isNullOrBlank()) put("provider", provider)
                if (!nodeId.isNullOrBlank() && nodeId != "local") put("nodeId", nodeId)
            }
            runCatching { ws.send(Frame.Text(payload.toString())) }
        }
    }

    private suspend fun sendSubscribeLocked(
        ws: DefaultClientWebSocketSession,
        sessionId: String?,
        cwd: String,
        provider: String?,
        nodeId: String? = null,
    ) {
        val payload = buildJsonObject {
            put("type", "subscribe")
            if (sessionId != null) put("sessionId", sessionId)
            put("cwd", cwd)
            if (provider != null) put("provider", provider)
            if (!nodeId.isNullOrBlank() && nodeId != "local") put("nodeId", nodeId)
        }
        ws.send(Frame.Text(payload.toString()))
    }

    fun disconnect() {
        connectionJob?.cancel()
        connectionJob = null
        activeSession = null
        _connectionState.value = WsConnectionState.Disconnected
    }

    companion object {
        fun parseWsEnvelope(rawText: String): WsEnvelope? {
            return runCatching {
                val obj = AgyJson.decodeFromString<JsonObject>(rawText)
                AgyJson.decodeFromString<WsEnvelope>(rawText).copy(raw = obj)
            }.getOrNull()
        }
    }
}
