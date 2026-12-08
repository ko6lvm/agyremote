package org.ko6lvm.agyremote.android

import android.app.NotificationManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import org.ko6lvm.agyremote.shared.AndroidAppContext
import org.ko6lvm.agyremote.shared.createDefaultHostStorage
import org.ko6lvm.agyremote.shared.model.PermissionDecisionRequest
import org.ko6lvm.agyremote.shared.net.AgyJson
import org.ko6lvm.agyremote.shared.platformUserAgent
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import kotlin.concurrent.thread

/**
 * Handles inline Allow / Deny actions tapped directly on an Android approval notification.
 */
class PermissionActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val requestId = intent.getStringExtra(EXTRA_REQUEST_ID)?.takeIf { it.isNotBlank() } ?: return
        val optionId = intent.getStringExtra(EXTRA_OPTION_ID)
        val cancelled = intent.getBooleanExtra(EXTRA_CANCELLED, false)

        AndroidAppContext.context = context.applicationContext
        val pendingResult = goAsync()
        thread(isDaemon = true, name = "agy-perm-action") {
            try {
                val saved = createDefaultHostStorage().load()
                if (saved != null && saved.baseUrl.isNotBlank() && saved.token.isNotBlank()) {
                    val encodedId = URLEncoder.encode(requestId, "UTF-8").replace("+", "%20")
                    val url = URL("${saved.baseUrl}/api/permissions/$encodedId")
                    val conn = (url.openConnection() as HttpURLConnection).apply {
                        requestMethod = "POST"
                        connectTimeout = 10_000
                        readTimeout = 10_000
                        doOutput = true
                        setRequestProperty("Content-Type", "application/json")
                        setRequestProperty("Authorization", "Bearer ${saved.token}")
                        setRequestProperty("User-Agent", platformUserAgent())
                        setRequestProperty("X-AgyRemote-MultiNode", "1")
                        for ((k, v) in saved.extraHeaders) {
                            if (k.isNotBlank() && v.isNotBlank()) setRequestProperty(k, v)
                        }
                    }
                    val body = AgyJson.encodeToString(
                        PermissionDecisionRequest.serializer(),
                        PermissionDecisionRequest(optionId = optionId, cancelled = cancelled),
                    )
                    conn.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
                    conn.responseCode
                    conn.disconnect()
                }
                val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
                nm?.cancel(requestId.hashCode())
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
    }
}
