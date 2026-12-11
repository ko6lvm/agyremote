package org.ko6lvm.agyremote.android

import android.content.Context
import android.os.Build
import android.webkit.CookieManager
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.ko6lvm.agyremote.core.AcpNotificationEvent
import org.ko6lvm.agyremote.core.AcpNotificationParser
import org.ko6lvm.agyremote.core.HostProfile
import org.ko6lvm.agyremote.core.UrlNormalizer
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import kotlin.math.min

class BackgroundAcpWatcher(
    context: Context,
    private val httpClient: OkHttpClient = defaultClient(),
) {
    private val appContext = context.applicationContext
    private val scheduler = Executors.newSingleThreadScheduledExecutor { r ->
        Thread(r, "agy-bg-acp").apply { isDaemon = true }
    }

    @Volatile
    private var running = false

    @Volatile
    private var activeProfile: HostProfile? = null

    @Volatile
    private var activeSocket: WebSocket? = null

    @Volatile
    private var reconnectFuture: ScheduledFuture<*>? = null

    @Volatile
    private var backoffMs = INITIAL_BACKOFF_MS

    @Synchronized
    fun start(profile: HostProfile) {
        if (running && activeProfile?.baseUrl == profile.baseUrl && activeSocket != null) {
            return
        }
        stopSocketOnly()
        activeProfile = profile
        running = true
        backoffMs = INITIAL_BACKOFF_MS
        connectNow(profile)
    }

    @Synchronized
    fun stop() {
        running = false
        activeProfile = null
        stopSocketOnly()
    }

    private fun stopSocketOnly() {
        reconnectFuture?.cancel(false)
        reconnectFuture = null
        val ws = activeSocket
        activeSocket = null
        runCatching { ws?.close(1000, "foreground") }
    }

    private fun connectNow(profile: HostProfile) {
        if (!running) return
        val wsUrl = runCatching {
            UrlNormalizer.toWebSocketUrl(profile.baseUrl, "/ws/acp?nodes=1&mode=notifications")
        }.getOrNull() ?: return

        val builder = Request.Builder()
            .url(wsUrl)
            .header("User-Agent", shellUserAgent())
            .header("X-AgyRemote-MultiNode", "1")

        val cookies = runCatching { CookieManager.getInstance().getCookie(profile.baseUrl) }.getOrNull().orEmpty()
        if (cookies.isNotBlank()) {
            builder.header("Cookie", cookies)
        }
        if (profile.legacyToken.isNotBlank() && !cookies.contains("agyremote_session=")) {
            builder.header("Authorization", "Bearer ${profile.legacyToken}")
        }
        for ((k, v) in UrlNormalizer.sanitizeHeadersMap(profile.extraHeaders)) {
            builder.header(k, v)
        }

        val socket = httpClient.newWebSocket(
            builder.build(),
            object : WebSocketListener() {
                override fun onOpen(webSocket: WebSocket, response: Response) {
                    backoffMs = INITIAL_BACKOFF_MS
                }

                override fun onMessage(webSocket: WebSocket, text: String) {
                    val event = AcpNotificationParser.parse(text) ?: return
                    when (event) {
                        is AcpNotificationEvent.PermissionResolved -> NotificationHelper.cancel(appContext, event.requestId)
                        is AcpNotificationEvent.QuestionResolved -> NotificationHelper.cancel(appContext, event.requestId)
                        else -> NotificationHelper.showEvent(appContext, event)
                    }
                }

                override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                    webSocket.close(code, reason)
                    handleDisconnect(webSocket, code)
                }

                override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                    handleDisconnect(webSocket, code)
                }

                override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                    handleDisconnect(webSocket, response?.code ?: 0)
                }
            },
        )
        activeSocket = socket
    }

    @Synchronized
    private fun handleDisconnect(socket: WebSocket, code: Int) {
        if (activeSocket === socket) {
            activeSocket = null
        }
        if (!running || code == 4401) {
            running = false
            return
        }
        val profile = activeProfile ?: return
        if (reconnectFuture != null) return
        val delay = backoffMs
        backoffMs = min(MAX_BACKOFF_MS, (backoffMs * 2L))
        reconnectFuture = scheduler.schedule(
            {
                synchronized(this@BackgroundAcpWatcher) {
                    reconnectFuture = null
                    if (running && activeProfile?.baseUrl == profile.baseUrl) {
                        connectNow(profile)
                    }
                }
            },
            delay,
            TimeUnit.MILLISECONDS,
        )
    }

    companion object {
        private const val INITIAL_BACKOFF_MS = 2_000L
        private const val MAX_BACKOFF_MS = 30_000L

        fun shellUserAgent(): String =
            "AgyRemote-Android/0.6.5 (Android ${Build.VERSION.RELEASE}; ${Build.MODEL})"

        fun defaultClient(): OkHttpClient =
            OkHttpClient.Builder()
                .connectTimeout(12, TimeUnit.SECONDS)
                .readTimeout(0, TimeUnit.MILLISECONDS)
                .pingInterval(25, TimeUnit.SECONDS)
                .build()
    }
}
