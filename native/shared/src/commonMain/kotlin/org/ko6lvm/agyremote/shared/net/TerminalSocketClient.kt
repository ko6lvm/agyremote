package org.ko6lvm.agyremote.shared.net

import io.ktor.client.HttpClient
import io.ktor.client.plugins.websocket.DefaultClientWebSocketSession
import io.ktor.client.plugins.websocket.webSocket
import io.ktor.client.request.header
import io.ktor.http.HttpHeaders
import io.ktor.http.encodeURLQueryComponent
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
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.ko6lvm.agyremote.shared.model.TerminalWsEvent
import org.ko6lvm.agyremote.shared.model.UrlNormalizer
import org.ko6lvm.agyremote.shared.platformUserAgent
import kotlin.math.max
import kotlin.math.min

class TerminalSocketClient(
    private val scope: CoroutineScope,
    private val httpClient: HttpClient = AgyApiClient.createDefaultClient(),
) {
    private val _connectionState = MutableStateFlow(WsConnectionState.Disconnected)
    val connectionState: StateFlow<WsConnectionState> = _connectionState.asStateFlow()

    private val _events = MutableSharedFlow<TerminalWsEvent>(extraBufferCapacity = 256)
    val events: SharedFlow<TerminalWsEvent> = _events.asSharedFlow()

    private var connectionJob: Job? = null
    private var activeSession: DefaultClientWebSocketSession? = null
    private var currentCwd: String = ""
    private var currentNodeId: String? = null

    fun connect(
        baseUrl: String,
        bearerToken: String,
        cwd: String,
        nodeId: String? = null,
        cols: Int = 100,
        rows: Int = 30,
        extraHeaders: Map<String, String> = emptyMap(),
        forceReconnect: Boolean = false,
    ) {
        val normNode = nodeId?.takeIf { it.isNotBlank() && it != "local" }
        if (!forceReconnect && connectionJob?.isActive == true && currentCwd == cwd && currentNodeId == normNode) {
            return
        }
        disconnect()
        currentCwd = cwd
        currentNodeId = normNode
        val query = buildString {
            append("/ws/terminal?cols=").append(cols).append("&rows=").append(rows).append("&nodes=1")
            if (normNode != null) {
                append("&nodeId=").append(normNode.encodeURLQueryComponent())
            }
            if (cwd.isNotBlank()) {
                append("&cwd=").append(cwd.encodeURLQueryComponent())
            }
        }
        val wsUrl = UrlNormalizer.toWebSocketUrl(baseUrl, query)
        connectionJob = scope.launch {
            var backoffMs = 1000L
            while (isActive) {
                _connectionState.value = WsConnectionState.Connecting
                var closeCode: Int? = null
                var closeReasonText = ""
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
                        for (frame in incoming) {
                            if (frame is Frame.Text) {
                                val parsed = runCatching {
                                    AgyJson.decodeFromString<TerminalWsEvent>(frame.readText())
                                }.getOrNull()
                                if (parsed != null) {
                                    _events.tryEmit(parsed)
                                }
                            }
                        }
                        val reason = runCatching { closeReason.await() }.getOrNull()
                        closeCode = reason?.code?.toInt()
                        closeReasonText = reason?.message.orEmpty()
                    }
                } catch (_: Throwable) {
                    // Retry with exponential backoff unless server sent a fatal close code
                } finally {
                    activeSession = null
                    _connectionState.value = WsConnectionState.Disconnected
                }
                if (closeCode != null && closeCode in NON_RETRY_CLOSE_CODES) {
                    _events.tryEmit(
                        TerminalWsEvent(
                            type = "closed",
                            code = closeCode,
                            error = closeReasonText.ifBlank { null },
                        ),
                    )
                    break
                }
                if (closeCode == 4502) {
                    backoffMs = max(backoffMs, 3_000L)
                }
                delay(backoffMs)
                backoffMs = min(backoffMs * 2, 10_000L)
            }
        }
    }

    fun sendInput(data: String) {
        val ws = activeSession ?: return
        scope.launch {
            val payload = buildJsonObject {
                put("type", "input")
                put("data", data)
            }
            runCatching { ws.send(Frame.Text(payload.toString())) }
        }
    }

    fun sendResize(cols: Int, rows: Int) {
        val ws = activeSession ?: return
        scope.launch {
            val payload = buildJsonObject {
                put("type", "resize")
                put("cols", cols)
                put("rows", rows)
            }
            runCatching { ws.send(Frame.Text(payload.toString())) }
        }
    }

    fun sendSignal(sig: String = "SIGINT") {
        val ws = activeSession ?: return
        scope.launch {
            val payload = buildJsonObject {
                put("type", "signal")
                put("sig", sig)
            }
            runCatching { ws.send(Frame.Text(payload.toString())) }
        }
    }

    fun sendClear() {
        val ws = activeSession ?: return
        scope.launch {
            val payload = buildJsonObject { put("type", "clear") }
            runCatching { ws.send(Frame.Text(payload.toString())) }
        }
    }

    fun sendRestart() {
        val ws = activeSession ?: return
        scope.launch {
            val payload = buildJsonObject { put("type", "restart") }
            runCatching { ws.send(Frame.Text(payload.toString())) }
        }
    }

    fun disconnect() {
        connectionJob?.cancel()
        connectionJob = null
        activeSession = null
        currentCwd = ""
        currentNodeId = null
        _connectionState.value = WsConnectionState.Disconnected
    }

    companion object {
        val NON_RETRY_CLOSE_CODES = setOf(4401, 4403, 4404, 4429, 4503, 4504)
    }
}
