package org.ko6lvm.agyremote.android

import android.os.Build
import android.webkit.JavascriptInterface
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import org.ko6lvm.agyremote.core.AcpNotificationParser
import org.ko6lvm.agyremote.core.HapticKind
import org.ko6lvm.agyremote.core.UrlNormalizer
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/**
 * Origin-gated bridge exposed to the active AgyRemote server origin as `window.AgyAndroid`.
 * Note: Reads `@Volatile` URL state instead of `webView.url` so calls on Android's `JavaBridge`
 * thread stay strictly thread-safe.
 */
class AgyWebAppBridge(
    private val activity: MainActivity,
    private val storage: AndroidHostStorage,
    private val currentUrlProvider: () -> String,
) {
    private fun isTrustedServerOrigin(): Boolean {
        val activeUrl = storage.load().activeProfile()?.baseUrl ?: return false
        return UrlNormalizer.isMatchingServerOrigin(currentUrlProvider(), activeUrl)
    }

    @JavascriptInterface
    fun syncSystemBars(bgHex: String?, isDark: Boolean) {
        if (!isTrustedServerOrigin()) return
        val hex = bgHex?.trim().orEmpty()
        activity.runOnUiThread {
            activity.updateSystemBars(hex, isDark)
        }
    }

    @JavascriptInterface
    fun setCanGoBack(canGoBack: Boolean) {
        if (!isTrustedServerOrigin()) return
        activity.runOnUiThread {
            activity.updateWebCanGoBack(canGoBack)
        }
    }

    @JavascriptInterface
    fun onWebAppReady() {
        if (!isTrustedServerOrigin()) return
        activity.runOnUiThread {
            activity.onWebAppReady()
        }
    }

    @JavascriptInterface
    fun openHostSwitcher() {
        if (!isTrustedServerOrigin()) return
        activity.runOnUiThread {
            activity.loadLocalConnectScreen()
        }
    }

    @JavascriptInterface
    fun notifyEvent(rawJson: String?) {
        if (!isTrustedServerOrigin() || rawJson.isNullOrBlank()) return
        val parsed = AcpNotificationParser.parse(rawJson) ?: return
        NotificationHelper.showEvent(activity.applicationContext, parsed)
    }

    @JavascriptInterface
    fun cancelNotification(requestId: String?) {
        if (!isTrustedServerOrigin() || requestId.isNullOrBlank()) return
        NotificationHelper.cancel(activity.applicationContext, requestId)
    }

    @JavascriptInterface
    fun haptic(kind: String?) {
        if (!isTrustedServerOrigin()) return
        val parsed = HapticKind.fromKey(kind) ?: return
        activity.runOnUiThread {
            activity.performHaptic(parsed)
        }
    }

    @JavascriptInterface
    fun getShellInfo(): String {
        if (!isTrustedServerOrigin()) return "{}"
        val state = storage.load()
        val active = state.activeProfile()
        return JSONObject().apply {
            put("platform", "android")
            put("version", SHELL_VERSION_NAME)
            put("versionCode", SHELL_VERSION_CODE)
            put("sdkInt", Build.VERSION.SDK_INT)
            put("biometricAvailable", BiometricGate.isAvailable(activity))
            put("biometricLockEnabled", state.biometricLockEnabled)
            put("hapticsSupported", true)
            put("activeHostUrl", active?.baseUrl.orEmpty())
            put("activeHostName", active?.name.orEmpty())
        }.toString()
    }

    @JavascriptInterface
    fun setBiometricEnabled(enabled: Boolean): Boolean {
        if (!isTrustedServerOrigin()) return false
        val usable = enabled && BiometricGate.isAvailable(activity)
        storage.setBiometricEnabled(usable)
        return usable
    }

    companion object {
        const val SHELL_VERSION_NAME = "0.6.5"
        const val SHELL_VERSION_CODE = 22
    }
}

/**
 * Bridge exposed strictly to bundled local shell pages (`connect.html` / `offline.html`)
 * at `https://appassets.androidplatform.net/assets/`.
 */
class AgyLocalShellBridge(
    private val activity: MainActivity,
    private val storage: AndroidHostStorage,
    private val currentUrlProvider: () -> String,
    private val lastErrorProvider: () -> LoadErrorInfo?,
) {
    private val testHttpClient = OkHttpClient.Builder()
        .connectTimeout(7, TimeUnit.SECONDS)
        .readTimeout(7, TimeUnit.SECONDS)
        .followRedirects(false)
        .followSslRedirects(false)
        .build()

    private fun isTrustedLocalShell(): Boolean =
        currentUrlProvider().startsWith(MainActivity.LOCAL_ASSETS_URL_PREFIX)

    private fun currentStateJson(): String =
        storage.toUiJson(
            appVersion = AgyWebAppBridge.SHELL_VERSION_NAME,
            biometricAvailable = BiometricGate.isAvailable(activity),
            lastLoadError = lastErrorProvider(),
        )

    @JavascriptInterface
    fun getState(): String {
        if (!isTrustedLocalShell()) return "{}"
        return currentStateJson()
    }

    @JavascriptInterface
    fun saveProfile(rawJson: String?): String {
        if (!isTrustedLocalShell()) {
            return JSONObject().put("error", "Unauthorized shell origin").toString()
        }
        return try {
            val payload = JSONObject(rawJson ?: "{}")
            val id = payload.optString("id", "").takeIf { it.isNotBlank() && !payload.isNull("id") }
            val name = payload.optString("name", "")
            val url = payload.optString("url", "")
            val headersText = payload.optString("headersText", "")
            val connect = payload.optBoolean("connect", true)

            val (_, saved) = storage.upsertProfile(
                id = id,
                name = name,
                rawUrl = url,
                headersText = headersText,
                setActive = connect,
            )
            if (connect) {
                activity.runOnUiThread {
                    activity.connectToProfile(saved)
                }
            }
            currentStateJson()
        } catch (err: Exception) {
            JSONObject().put("error", err.message ?: "Could not save profile").toString()
        }
    }

    @JavascriptInterface
    fun deleteProfile(id: String?): String {
        if (!isTrustedLocalShell()) return "{}"
        storage.deleteProfile(id.orEmpty())
        return currentStateJson()
    }

    @JavascriptInterface
    fun connectProfile(id: String?) {
        if (!isTrustedLocalShell()) return
        val (_, profile) = storage.setActiveProfile(id.orEmpty())
        if (profile != null) {
            activity.runOnUiThread {
                activity.connectToProfile(profile)
            }
        }
    }

    @JavascriptInterface
    fun setBiometricEnabled(enabled: Boolean): String {
        if (!isTrustedLocalShell()) return "{}"
        val usable = enabled && BiometricGate.isAvailable(activity)
        storage.setBiometricEnabled(usable)
        return currentStateJson()
    }

    @JavascriptInterface
    fun setKeepAliveEnabled(enabled: Boolean): String {
        if (!isTrustedLocalShell()) return "{}"
        storage.setKeepAliveEnabled(enabled)
        return currentStateJson()
    }

    @JavascriptInterface
    fun retryActive() {
        if (!isTrustedLocalShell()) return
        val active = storage.load().activeProfile()
        activity.runOnUiThread {
            if (active != null) {
                activity.connectToProfile(active)
            } else {
                activity.loadLocalConnectScreen()
            }
        }
    }

    @JavascriptInterface
    fun openConnect() {
        if (!isTrustedLocalShell()) return
        activity.runOnUiThread {
            activity.loadLocalConnectScreen()
        }
    }

    @JavascriptInterface
    fun haptic(kind: String?) {
        if (!isTrustedLocalShell()) return
        val parsed = HapticKind.fromKey(kind) ?: return
        activity.runOnUiThread {
            activity.performHaptic(parsed)
        }
    }

    @JavascriptInterface
    fun testConnectionAsync(reqId: String?, rawJson: String?) {
        if (!isTrustedLocalShell() || reqId.isNullOrBlank()) return
        thread(isDaemon = true, name = "agy-conn-test") {
            val resObj = JSONObject()
            try {
                val payload = JSONObject(rawJson ?: "{}")
                val normalizedUrl = UrlNormalizer.normalizeBaseUrl(payload.optString("url", ""))
                val headers = UrlNormalizer.parseCustomHeaders(payload.optString("headersText", ""))
                val reqBuilder = Request.Builder()
                    .url("$normalizedUrl/api/health")
                    .get()
                    .header("User-Agent", BackgroundAcpWatcher.shellUserAgent())
                for ((k, v) in headers) {
                    reqBuilder.header(k, v)
                }
                testHttpClient.newCall(reqBuilder.build()).execute().use { resp ->
                    val code = resp.code
                    when {
                        code in 200..299 -> {
                            val bodyStr = resp.body?.string().orEmpty()
                            val versionHint = runCatching {
                                JSONObject(bodyStr).optString("version", "")
                            }.getOrNull().orEmpty().let { v ->
                                if (v.isNotBlank()) " (server v$v)" else ""
                            }
                            resObj.put("ok", true)
                            resObj.put("status", code)
                            resObj.put("message", "Reachable$versionHint — HTTP $code.")
                        }
                        code in 300..399 -> {
                            resObj.put("ok", true)
                            resObj.put("status", code)
                            resObj.put("message", "Reachable (HTTP $code redirect — interactive SSO login will open in window).")
                        }
                        code == 401 || code == 403 -> {
                            resObj.put("ok", true)
                            resObj.put("status", code)
                            resObj.put("message", "Server responded HTTP $code (authentication required when connecting).")
                        }
                        else -> {
                            resObj.put("ok", false)
                            resObj.put("status", code)
                            resObj.put("message", "Server returned HTTP $code.")
                        }
                    }
                }
            } catch (err: Exception) {
                resObj.put("ok", false)
                resObj.put("message", err.message ?: "Failed to reach server.")
            }

            activity.runOnUiThread {
                if (currentUrlProvider().startsWith(MainActivity.LOCAL_ASSETS_URL_PREFIX)) {
                    activity.deliverConnectionTestResult(reqId, resObj.toString())
                }
            }
        }
    }
}
