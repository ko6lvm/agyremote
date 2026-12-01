package org.ko6lvm.agyremote.shared

import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.drawable.Icon
import android.hardware.biometrics.BiometricManager
import android.hardware.biometrics.BiometricPrompt
import android.net.Uri
import android.os.Build
import android.os.CancellationSignal
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import android.webkit.CookieManager
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import java.net.HttpURLConnection
import java.net.URL
import androidx.activity.BackEventCompat
import androidx.activity.compose.PredictiveBackHandler
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import kotlin.coroutines.cancellation.CancellationException
import io.ktor.client.HttpClient
import io.ktor.client.HttpClientConfig
import io.ktor.client.engine.cio.CIO
import org.ko6lvm.agyremote.shared.model.PersistedAppPreferences
import org.ko6lvm.agyremote.shared.model.PersistedHostState
import org.ko6lvm.agyremote.shared.model.PromptAttachment
import org.ko6lvm.agyremote.shared.net.AgyJson
import java.lang.ref.WeakReference
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

object AndroidAppContext {
    @Volatile
    var context: Context? = null

    @Volatile
    var currentActivity: WeakReference<Activity>? = null

    @Volatile
    var filePickerLauncher: ((onPicked: (PromptAttachment?) -> Unit) -> Unit)? = null

    @Volatile
    var keepAliveToggleHandler: ((active: Boolean, statusText: String) -> Unit)? = null

    @Volatile
    var permissionActionIntentFactory: ((requestId: String, optionId: String?, cancelled: Boolean) -> PendingIntent?)? = null

    @Volatile
    var launchActivityIntentFactory: (() -> PendingIntent?)? = null
}

actual fun createPlatformHttpClient(block: HttpClientConfig<*>.() -> Unit): HttpClient =
    HttpClient(CIO) {
        engine {
            requestTimeout = 120_000L
        }
        block()
    }

actual fun platformUserAgent(): String =
    "AgyRemote-Android/0.4.8 (Android ${Build.VERSION.RELEASE}; ${Build.MODEL})"

actual fun defaultDeviceName(): String {
    val model = Build.MODEL?.trim().orEmpty()
    return if (model.isNotEmpty()) model else "Android Device"
}

actual fun currentEpochMillis(): Long = System.currentTimeMillis()

/**
 * Hardware-backed AndroidKeyStore AES-256-GCM helper for encrypting saved Bearer tokens
 * without external AndroidX security-crypto dependencies.
 */
private object AndroidKeystoreCrypto {
    private const val KEYSTORE_PROVIDER = "AndroidKeyStore"
    private const val KEY_ALIAS = "agyremote_host_aes_v1"
    private const val TRANSFORMATION = "AES/GCM/NoPadding"
    private const val ENC_PREFIX = "enc:v1:"

    private fun getOrCreateKey(): SecretKey {
        val ks = KeyStore.getInstance(KEYSTORE_PROVIDER).apply { load(null) }
        val existing = ks.getKey(KEY_ALIAS, null) as? SecretKey
        if (existing != null) return existing
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE_PROVIDER)
        val spec = KeyGenParameterSpec.Builder(
            KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build()
        gen.init(spec)
        return gen.generateKey()
    }

    fun encrypt(plainText: String): String {
        return runCatching {
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey())
            val iv = cipher.iv
            val encrypted = cipher.doFinal(plainText.toByteArray(Charsets.UTF_8))
            val ivB64 = Base64.encodeToString(iv, Base64.NO_WRAP)
            val dataB64 = Base64.encodeToString(encrypted, Base64.NO_WRAP)
            "$ENC_PREFIX$ivB64:$dataB64"
        }.getOrDefault(plainText)
    }

    fun decrypt(stored: String): String {
        if (!stored.startsWith(ENC_PREFIX)) return stored
        return runCatching {
            val body = stored.removePrefix(ENC_PREFIX)
            val sep = body.indexOf(':')
            if (sep <= 0) return stored
            val iv = Base64.decode(body.substring(0, sep), Base64.NO_WRAP)
            val data = Base64.decode(body.substring(sep + 1), Base64.NO_WRAP)
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), GCMParameterSpec(128, iv))
            String(cipher.doFinal(data), Charsets.UTF_8)
        }.getOrDefault("")
    }
}

private class AndroidHostStateStorage : HostStateStorage {
    private val prefsName = "agyremote_host_state"
    private val keyState = "state_json"
    private val keyPrefs = "prefs_json"

    private fun prefs() =
        AndroidAppContext.context?.getSharedPreferences(prefsName, Context.MODE_PRIVATE)

    override fun load(): PersistedHostState? {
        val raw = prefs()?.getString(keyState, null) ?: return null
        val decrypted = AndroidKeystoreCrypto.decrypt(raw)
        if (decrypted.isBlank()) return null
        return runCatching {
            AgyJson.decodeFromString<PersistedHostState>(decrypted)
        }.getOrNull()
    }

    override fun save(state: PersistedHostState) {
        val json = AgyJson.encodeToString(PersistedHostState.serializer(), state)
        val encrypted = AndroidKeystoreCrypto.encrypt(json)
        prefs()?.edit()?.putString(keyState, encrypted)?.apply()
    }

    override fun clear() {
        prefs()?.edit()?.remove(keyState)?.apply()
    }

    override fun loadPreferences(): PersistedAppPreferences {
        val raw = prefs()?.getString(keyPrefs, null) ?: return PersistedAppPreferences()
        val decrypted = AndroidKeystoreCrypto.decrypt(raw)
        if (decrypted.isBlank()) return PersistedAppPreferences()
        return runCatching {
            AgyJson.decodeFromString<PersistedAppPreferences>(decrypted)
        }.getOrDefault(PersistedAppPreferences())
    }

    override fun savePreferences(prefs: PersistedAppPreferences) {
        val json = AgyJson.encodeToString(PersistedAppPreferences.serializer(), prefs)
        val encrypted = AndroidKeystoreCrypto.encrypt(json)
        prefs()?.edit()?.putString(keyPrefs, encrypted)?.apply()
    }
}

actual fun createDefaultHostStorage(): HostStateStorage = AndroidHostStateStorage()

actual fun copyToClipboard(text: String) {
    val ctx = AndroidAppContext.context ?: return
    runCatching {
        val cm = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
        cm?.setPrimaryClip(ClipData.newPlainText("AgyRemote", text))
    }
}

actual fun openExternalUrl(url: String) {
    val ctx = AndroidAppContext.currentActivity?.get() ?: AndroidAppContext.context ?: return
    runCatching {
        val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        ctx.startActivity(intent)
    }
}

actual fun pickAttachmentFile(onPicked: (PromptAttachment?) -> Unit) {
    val launcher = AndroidAppContext.filePickerLauncher
    if (launcher != null) {
        launcher(onPicked)
    } else {
        onPicked(null)
    }
}

private class AndroidPlatformNotifier : PlatformNotifier {
    private val channelApprovals = "agyremote_approvals"
    private val channelTurns = "agyremote_turns"

    private fun manager(): NotificationManager? {
        val ctx = AndroidAppContext.context ?: return null
        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return null
        if (nm.getNotificationChannel(channelApprovals) == null) {
            nm.createNotificationChannel(
                NotificationChannel(
                    channelApprovals,
                    "Approvals & Questions",
                    NotificationManager.IMPORTANCE_HIGH,
                ).apply { description = "Actionable permission and agent question alerts" },
            )
        }
        if (nm.getNotificationChannel(channelTurns) == null) {
            nm.createNotificationChannel(
                NotificationChannel(
                    channelTurns,
                    "Turn Updates",
                    NotificationManager.IMPORTANCE_DEFAULT,
                ).apply { description = "Turn completion and error notifications" },
            )
        }
        return nm
    }

    override fun notify(event: NativeNotificationEvent) {
        val ctx = AndroidAppContext.context ?: return
        val nm = manager() ?: return
        val contentIntent = AndroidAppContext.launchActivityIntentFactory?.invoke()

        when (event) {
            is NativeNotificationEvent.PermissionRequired -> {
                val notifId = event.requestId.hashCode()
                val builder = Notification.Builder(ctx, channelApprovals)
                    .setSmallIcon(R.drawable.ic_stat_agyremote)
                    .setColor(0xFFD97757.toInt())
                    .setContentTitle(event.title.ifBlank { "Approval Required" })
                    .setContentText(event.command.ifBlank { "Tap to review request" })
                    .setAutoCancel(true)
                    .setContentIntent(contentIntent)

                val allowOpt = event.options.firstOrNull {
                    it.kind.contains("allow", ignoreCase = true) || it.name.contains("allow", ignoreCase = true)
                } ?: event.options.firstOrNull()
                val allowPi = allowOpt?.let {
                    AndroidAppContext.permissionActionIntentFactory?.invoke(event.requestId, it.optionId, false)
                }
                if (allowPi != null && allowOpt != null) {
                    builder.addAction(
                        Notification.Action.Builder(
                            null as Icon?,
                            allowOpt.name.ifBlank { "Allow" },
                            allowPi,
                        ).build(),
                    )
                }
                val denyPi = AndroidAppContext.permissionActionIntentFactory?.invoke(event.requestId, null, true)
                if (denyPi != null) {
                    builder.addAction(
                        Notification.Action.Builder(
                            null as Icon?,
                            "Deny",
                            denyPi,
                        ).build(),
                    )
                }
                runCatching { nm.notify(notifId, builder.build()) }
            }

            is NativeNotificationEvent.QuestionRequired -> {
                val notifId = event.requestId.hashCode()
                val builder = Notification.Builder(ctx, channelApprovals)
                    .setSmallIcon(R.drawable.ic_stat_agyremote)
                    .setColor(0xFFD97757.toInt())
                    .setContentTitle("Agent Question")
                    .setContentText(event.prompt)
                    .setAutoCancel(true)
                    .setContentIntent(contentIntent)
                runCatching { nm.notify(notifId, builder.build()) }
            }

            is NativeNotificationEvent.TurnCompleted -> {
                val notifId = ("turn-done-${event.sessionId}").hashCode()
                val builder = Notification.Builder(ctx, channelTurns)
                    .setSmallIcon(R.drawable.ic_stat_agyremote)
                    .setColor(0xFFD97757.toInt())
                    .setContentTitle("Turn Complete")
                    .setContentText(event.title)
                    .setAutoCancel(true)
                    .setContentIntent(contentIntent)
                runCatching { nm.notify(notifId, builder.build()) }
            }

            is NativeNotificationEvent.TurnFailed -> {
                val notifId = ("turn-err-${event.sessionId}").hashCode()
                val builder = Notification.Builder(ctx, channelApprovals)
                    .setSmallIcon(R.drawable.ic_stat_agyremote)
                    .setColor(0xFFD97757.toInt())
                    .setContentTitle("Turn Error: ${event.title}")
                    .setContentText(event.error)
                    .setAutoCancel(true)
                    .setContentIntent(contentIntent)
                runCatching { nm.notify(notifId, builder.build()) }
            }
        }
    }

    override fun cancelNotification(requestId: String) {
        val ctx = AndroidAppContext.context ?: return
        val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        runCatching { nm.cancel(requestId.hashCode()) }
    }
}

actual fun createPlatformNotifier(): PlatformNotifier = AndroidPlatformNotifier()

private class AndroidBiometricAuthHelper : BiometricAuthHelper {
    override fun isAvailable(): Boolean {
        val ctx = AndroidAppContext.context ?: return false
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return false
        val bm = ctx.getSystemService(BiometricManager::class.java) ?: return false
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            bm.canAuthenticate(
                BiometricManager.Authenticators.BIOMETRIC_STRONG or
                    BiometricManager.Authenticators.DEVICE_CREDENTIAL,
            ) == BiometricManager.BIOMETRIC_SUCCESS
        } else {
            @Suppress("DEPRECATION")
            bm.canAuthenticate() == BiometricManager.BIOMETRIC_SUCCESS
        }
    }

    override fun authenticate(title: String, subtitle: String, onResult: (Boolean) -> Unit) {
        val act = AndroidAppContext.currentActivity?.get()
        if (act == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.P) {
            onResult(true)
            return
        }
        val builder = BiometricPrompt.Builder(act)
            .setTitle(title)
            .setSubtitle(subtitle)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            builder.setAllowedAuthenticators(
                BiometricManager.Authenticators.BIOMETRIC_STRONG or
                    BiometricManager.Authenticators.DEVICE_CREDENTIAL,
            )
        } else {
            builder.setNegativeButton("Cancel", act.mainExecutor) { _, _ -> onResult(false) }
        }
        val prompt = builder.build()
        prompt.authenticate(
            CancellationSignal(),
            act.mainExecutor,
            object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult?) {
                    onResult(true)
                }

                override fun onAuthenticationError(errorCode: Int, errString: CharSequence?) {
                    onResult(false)
                }

                override fun onAuthenticationFailed() = Unit
            },
        )
    }
}

actual fun createBiometricAuthHelper(): BiometricAuthHelper = AndroidBiometricAuthHelper()

actual fun createBackgroundKeepAliveController(): BackgroundKeepAliveController =
    object : BackgroundKeepAliveController {
        override fun setActive(active: Boolean, statusText: String) {
            AndroidAppContext.keepAliveToggleHandler?.invoke(active, statusText)
        }
    }

@Composable
actual fun PlatformPredictiveBackHandler(
    enabled: Boolean,
    onProgress: (progress: Float, edge: BackSwipeEdge) -> Unit,
    onCancel: () -> Unit,
    onBack: () -> Unit,
) {
    val currentOnProgress by rememberUpdatedState(onProgress)
    val currentOnCancel by rememberUpdatedState(onCancel)
    val currentOnBack by rememberUpdatedState(onBack)

    PredictiveBackHandler(enabled = enabled) { progressFlow ->
        try {
            progressFlow.collect { event ->
                val edge = if (event.swipeEdge == BackEventCompat.EDGE_RIGHT) {
                    BackSwipeEdge.Right
                } else {
                    BackSwipeEdge.Left
                }
                currentOnProgress(event.progress.coerceIn(0f, 1f), edge)
            }
            currentOnBack()
        } catch (e: CancellationException) {
            currentOnCancel()
            throw e
        }
    }
}

@Composable
actual fun PlatformBrowserView(
    url: String,
    bearerToken: String,
    extraHeaders: Map<String, String>,
    modifier: Modifier,
    backController: BrowserBackController?,
) {
    val currentBackController by rememberUpdatedState(backController)
    var webViewRef by remember { mutableStateOf<WebView?>(null) }
    var lastLoadedUrl by remember { mutableStateOf<String?>(null) }

    DisposableEffect(backController, webViewRef) {
        val view = webViewRef
        if (backController != null && view != null) {
            backController.attach(canGoBackInitial = view.canGoBack()) {
                if (view.canGoBack()) {
                    view.goBack()
                }
                backController.updateCanGoBack(view.canGoBack())
            }
        }
        onDispose {
            backController?.detach()
        }
    }

    val authHeaders = buildMap {
        putAll(extraHeaders)
        if (bearerToken.isNotBlank()) put("Authorization", "Bearer $bearerToken")
    }
    val targetOrigin = runCatching {
        val parsed = Uri.parse(url)
        val scheme = parsed.scheme ?: "https"
        val host = parsed.host ?: return@runCatching null
        val portPart = if (parsed.port > 0) ":${parsed.port}" else ""
        "$scheme://$host$portPart"
    }.getOrNull()

    fun syncSessionCookie(webView: WebView) {
        if (bearerToken.isBlank() || targetOrigin.isNullOrBlank()) return
        runCatching {
            val cm = CookieManager.getInstance()
            cm.setAcceptCookie(true)
            cm.setAcceptThirdPartyCookies(webView, true)
            val secureAttr = if (targetOrigin.startsWith("https://", ignoreCase = true)) "; Secure" else ""
            // Matches lib/auth.js COOKIE_NAME = "agyremote_session" so subresources authenticate cleanly
            cm.setCookie(targetOrigin, "agyremote_session=$bearerToken; Path=/; SameSite=Lax$secureAttr")
            cm.flush()
        }
    }

    AndroidView(
        modifier = modifier,
        factory = { ctx ->
            WebView(ctx).apply {
                settings.javaScriptEnabled = true
                settings.domStorageEnabled = true
                settings.useWideViewPort = true
                settings.loadWithOverviewMode = true
                syncSessionCookie(this)
                webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                        val target = request?.url?.toString() ?: return false
                        view?.let { syncSessionCookie(it) }
                        view?.loadUrl(target, authHeaders)
                        return true
                    }

                    override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                        super.onPageStarted(view, url, favicon)
                        currentBackController?.updateCanGoBack(view?.canGoBack() == true)
                    }

                    override fun onPageFinished(view: WebView?, url: String?) {
                        super.onPageFinished(view, url)
                        currentBackController?.updateCanGoBack(view?.canGoBack() == true)
                    }

                    override fun doUpdateVisitedHistory(view: WebView?, url: String?, isReload: Boolean) {
                        super.doUpdateVisitedHistory(view, url, isReload)
                        currentBackController?.updateCanGoBack(view?.canGoBack() == true)
                    }

                    override fun shouldInterceptRequest(
                        view: WebView?,
                        request: WebResourceRequest?,
                    ): WebResourceResponse? {
                        // When custom proxy/extra headers are configured, attach them + Bearer auth to
                        // same-origin GET subresources; otherwise CookieManager handles all subresources natively.
                        if (extraHeaders.isEmpty() || request == null) return null
                        if (!request.method.equals("GET", ignoreCase = true)) return null
                        val reqUrl = request.url?.toString() ?: return null
                        if (targetOrigin.isNullOrBlank() || !reqUrl.startsWith(targetOrigin, ignoreCase = true)) {
                            return null
                        }
                        return runCatching {
                            val conn = (URL(reqUrl).openConnection() as HttpURLConnection).apply {
                                requestMethod = "GET"
                                connectTimeout = 10_000
                                readTimeout = 15_000
                                instanceFollowRedirects = true
                                request.requestHeaders?.forEach { (k, v) ->
                                    if (!k.equals("Authorization", ignoreCase = true)) setRequestProperty(k, v)
                                }
                                authHeaders.forEach { (k, v) -> setRequestProperty(k, v) }
                                if (bearerToken.isNotBlank()) {
                                    setRequestProperty("Cookie", "agyremote_session=$bearerToken")
                                }
                            }
                            val statusCode = conn.responseCode
                            val reason = conn.responseMessage?.takeIf { it.isNotBlank() } ?: "OK"
                            val rawCt = conn.contentType ?: "application/octet-stream"
                            val mimeType = rawCt.substringBefore(';').trim().ifBlank { "application/octet-stream" }
                            val charset = rawCt.substringAfter("charset=", "").substringBefore(';').trim().ifBlank { "utf-8" }
                            val respHeaders: Map<String, String> = buildMap {
                                conn.headerFields.forEach { (k, v) ->
                                    if (!k.isNullOrBlank() && v != null) {
                                        put(k, v.joinToString(", "))
                                    }
                                }
                            }
                            val stream = if (statusCode in 200..399) conn.inputStream else (conn.errorStream ?: conn.inputStream)
                            WebResourceResponse(mimeType, charset, statusCode, reason, respHeaders, stream)
                        }.getOrNull()
                    }
                }
                lastLoadedUrl = url
                loadUrl(url, authHeaders)
                webViewRef = this
            }
        },
        update = { webView ->
            webViewRef = webView
            syncSessionCookie(webView)
            if (lastLoadedUrl != url) {
                lastLoadedUrl = url
                webView.loadUrl(url, authHeaders)
            }
            currentBackController?.updateCanGoBack(webView.canGoBack())
        },
    )
}
