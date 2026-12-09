package org.ko6lvm.agyremote.android

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.webkit.CookieManager
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import org.ko6lvm.agyremote.core.UrlNormalizer
import java.net.URLEncoder
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/**
 * Handles inline Allow / Deny actions tapped directly on an Android approval notification.
 */
class PermissionActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val requestId = intent.getStringExtra(EXTRA_REQUEST_ID)?.takeIf { it.isNotBlank() } ?: return
        val optionId = intent.getStringExtra(EXTRA_OPTION_ID)
        val cancelled = intent.getBooleanExtra(EXTRA_CANCELLED, false)

        val appCtx = context.applicationContext
        val pendingResult = goAsync()
        thread(isDaemon = true, name = "agy-perm-action") {
            try {
                val profile = AndroidHostStorage(appCtx).load().activeProfile()
                if (profile != null) {
                    val encodedId = URLEncoder.encode(requestId, "UTF-8").replace("+", "%20")
                    val targetUrl = "${profile.baseUrl}/api/permissions/$encodedId"
                    val bodyJson = JSONObject().apply {
                        if (optionId != null) put("optionId", optionId) else put("optionId", JSONObject.NULL)
                        put("cancelled", cancelled)
                    }.toString()

                    val reqBuilder = Request.Builder()
                        .url(targetUrl)
                        .post(bodyJson.toRequestBody("application/json; charset=utf-8".toMediaType()))
                        .header("User-Agent", BackgroundAcpWatcher.shellUserAgent())
                        .header("X-AgyRemote-MultiNode", "1")

                    UrlNormalizer.extractOriginHeader(profile.baseUrl)?.let { origin ->
                        reqBuilder.header("Origin", origin)
                    }
                    val cookies = runCatching { CookieManager.getInstance().getCookie(profile.baseUrl) }.getOrNull().orEmpty()
                    if (cookies.isNotBlank()) {
                        reqBuilder.header("Cookie", cookies)
                    }
                    if (profile.legacyToken.isNotBlank() && !cookies.contains("agyremote_session=")) {
                        reqBuilder.header("Authorization", "Bearer ${profile.legacyToken}")
                    }
                    for ((k, v) in UrlNormalizer.sanitizeHeadersMap(profile.extraHeaders)) {
                        reqBuilder.header(k, v)
                    }

                    httpClient.newCall(reqBuilder.build()).execute().use { /* fire and forget */ }
                }
                NotificationHelper.cancel(appCtx, requestId)
            } catch (_: Throwable) {
                // Best-effort background resolution; user can still act in-app
            } finally {
                pendingResult.finish()
            }
        }
    }

    companion object {
        const val ACTION_PERMISSION_DECISION = "org.ko6lvm.agyremote.action.PERMISSION_DECISION"
        const val EXTRA_REQUEST_ID = "request_id"
        const val EXTRA_OPTION_ID = "option_id"
        const val EXTRA_CANCELLED = "cancelled"

        private val httpClient = OkHttpClient.Builder()
            .connectTimeout(10, TimeUnit.SECONDS)
            .readTimeout(10, TimeUnit.SECONDS)
            .writeTimeout(10, TimeUnit.SECONDS)
            .build()
    }
}
