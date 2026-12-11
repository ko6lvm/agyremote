package org.ko6lvm.agyremote.android

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Message
import android.provider.OpenableColumns
import android.util.Base64
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewAssetLoader
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import org.ko6lvm.agyremote.core.HapticKind
import org.ko6lvm.agyremote.core.HostProfile
import org.ko6lvm.agyremote.core.UrlNormalizer
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.util.Locale
import java.util.concurrent.TimeUnit
import kotlin.math.max

class MainActivity : ComponentActivity() {
    private lateinit var storage: AndroidHostStorage
    private lateinit var rootContainer: FrameLayout
    private lateinit var webView: WebView
    private lateinit var lockOverlay: FrameLayout
    private lateinit var assetLoader: WebViewAssetLoader

    @Volatile
    private var currentMainFrameUrl: String = ""

    @Volatile
    private var activeProfileSnapshot: HostProfile? = null

    @Volatile
    private var lastLoadError: LoadErrorInfo? = null

    private var webCanHandleBack = false
    private var webAppReady = false
    private var biometricUnlocked = false
    private var biometricPromptInFlight = false
    private var pendingSharePayloadJson: String? = null
    private var pendingOpenSessionId: String? = null
    private var pendingFileCallback: android.webkit.ValueCallback<Array<Uri>>? = null

    private var insetTopCss = 0f
    private var insetBottomCss = 0f
    private var insetLeftCss = 0f
    private var insetRightCss = 0f
    private var imeBottomCss = 0f

    private val proxyHttpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .followRedirects(false)
        .followSslRedirects(false)
        .build()

    private val openFilesLauncher = registerForActivityResult(
        ActivityResultContracts.OpenMultipleDocuments(),
    ) { uris ->
        val cb = pendingFileCallback
        pendingFileCallback = null
        if (cb == null) return@registerForActivityResult
        if (uris.isEmpty()) {
            cb.onReceiveValue(null)
        } else {
            cb.onReceiveValue(uris.toTypedArray())
        }
    }

    private val notifPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { _ -> }

    private val backCallback = object : OnBackPressedCallback(false) {
        override fun handleOnBackPressed() {
            val url = currentMainFrameUrl
            if (url.startsWith(LOCAL_ASSETS_URL_PREFIX)) {
                val active = storage.load().activeProfile()
                if (active != null && (url == LOCAL_CONNECT_URL || url == LOCAL_OFFLINE_URL)) {
                    connectToProfile(active)
                    return
                }
            }
            if (webCanHandleBack) {
                webView.evaluateJavascript(
                    "(window.__agyHandleBack ? window.__agyHandleBack() : 'unhandled')",
                ) { rawResult ->
                    val cleaned = rawResult?.trim('"').orEmpty()
                    if (cleaned == "consumed") return@evaluateJavascript
                    runOnUiThread {
                        if (webView.canGoBack()) {
                            webView.goBack()
                        } else {
                            webCanHandleBack = false
                            syncBackCallbackEnabled()
                            onBackPressedDispatcher.onBackPressed()
                        }
                    }
                }
                return
            }
            if (webView.canGoBack()) {
                webView.goBack()
                return
            }
            isEnabled = false
            onBackPressedDispatcher.onBackPressed()
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        storage = AndroidHostStorage(applicationContext)
        activeProfileSnapshot = storage.load().activeProfile()

        val sysDark = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
        applyEdgeToEdgeBars(isDark = sysDark)

        assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        rootContainer = FrameLayout(this)
        webView = WebView(this).apply {
            setBackgroundColor(if (sysDark) Color.parseColor("#0B0B0C") else Color.parseColor("#FFFFFF"))
        }
        lockOverlay = buildLockOverlay(sysDark)

        rootContainer.addView(
            webView,
            FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT),
        )
        rootContainer.addView(
            lockOverlay,
            FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT),
        )
        setContentView(rootContainer)

        setupWindowInsets()
        configureWebView()
        onBackPressedDispatcher.addCallback(this, backCallback)

        requestNotificationPermissionIfNeeded()
        handleIncomingIntent(intent)

        val shellState = storage.load()
        val active = shellState.activeProfile()
        if (shellState.biometricLockEnabled && BiometricGate.isAvailable(this)) {
            biometricUnlocked = false
            lockOverlay.visibility = View.VISIBLE
        } else {
            biometricUnlocked = true
            lockOverlay.visibility = View.GONE
        }

        if (active != null) {
            connectToProfile(active)
        } else {
            loadLocalConnectScreen()
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIncomingIntent(intent)
        if (webAppReady) {
            webView.evaluateJavascript("window.__agySetAppBackgrounded && window.__agySetAppBackgrounded(false);", null)
            deliverPendingQueues()
        }
    }

    override fun onResume() {
        super.onResume()
        stopBackgroundKeepAliveService()
        val state = storage.load()
        activeProfileSnapshot = state.activeProfile()
        if (state.biometricLockEnabled && BiometricGate.isAvailable(this) && !biometricUnlocked) {
            lockOverlay.visibility = View.VISIBLE
            triggerBiometricPrompt()
        } else {
            lockOverlay.visibility = View.GONE
        }
        if (webAppReady) {
            webView.evaluateJavascript("window.__agySetAppBackgrounded && window.__agySetAppBackgrounded(false);", null)
            deliverPendingQueues()
        }
    }

    override fun onPause() {
        runCatching { CookieManager.getInstance().flush() }
        super.onPause()
    }

    override fun onStop() {
        super.onStop()
        if (isChangingConfigurations) return
        runCatching { CookieManager.getInstance().flush() }
        if (webAppReady) {
            webView.evaluateJavascript("window.__agySetAppBackgrounded && window.__agySetAppBackgrounded(true);", null)
        }
        val state = storage.load()
        if (state.biometricLockEnabled) {
            biometricUnlocked = false
        }
        val active = state.activeProfile()
        if (active != null) {
            runCatching {
                val svcIntent = Intent(this, AcpForegroundService::class.java).apply {
                    action = AcpForegroundService.ACTION_ENTER_BACKGROUND
                    putExtra(AcpForegroundService.EXTRA_STATUS_TEXT, "Monitoring ${active.name}")
                }
                startForegroundService(svcIntent)
            }
        }
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        ViewCompat.requestApplyInsets(rootContainer)
    }

    override fun onDestroy() {
        pendingFileCallback?.onReceiveValue(null)
        pendingFileCallback = null
        webView.destroy()
        super.onDestroy()
    }

    private fun buildLockOverlay(isDark: Boolean): FrameLayout {
        val overlay = FrameLayout(this).apply {
            setBackgroundColor(if (isDark) Color.parseColor("#0B0B0C") else Color.parseColor("#FFFFFF"))
            isClickable = true
            isFocusable = true
            visibility = View.GONE
        }
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            val pad = (24 * resources.displayMetrics.density).toInt()
            setPadding(pad, pad, pad, pad)
        }
        val title = TextView(this).apply {
            text = "AgyRemote Locked"
            textSize = 20f
            setTextColor(if (isDark) Color.parseColor("#F0F0F2") else Color.parseColor("#161616"))
            gravity = Gravity.CENTER
        }
        val btn = Button(this).apply {
            text = "Unlock"
            setOnClickListener { triggerBiometricPrompt() }
        }
        val btnLp = LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,
        ).apply {
            topMargin = (14 * resources.displayMetrics.density).toInt()
        }
        box.addView(title)
        box.addView(btn, btnLp)
        overlay.addView(
            box,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
                Gravity.CENTER,
            ),
        )
        return overlay
    }

    private fun triggerBiometricPrompt() {
        if (biometricPromptInFlight || biometricUnlocked) return
        biometricPromptInFlight = true
        BiometricGate.authenticate(this) { ok ->
            biometricPromptInFlight = false
            runOnUiThread {
                if (ok) {
                    biometricUnlocked = true
                    lockOverlay.visibility = View.GONE
                } else {
                    lockOverlay.visibility = View.VISIBLE
                }
            }
        }
    }

    private fun setupWindowInsets() {
        ViewCompat.setOnApplyWindowInsetsListener(rootContainer) { _, windowInsets ->
            val sys = windowInsets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            val ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime())
            val density = resources.displayMetrics.density.takeIf { it > 0f } ?: 1f
            val imeVisible = ime.bottom > sys.bottom

            insetTopCss = sys.top / density
            insetBottomCss = if (imeVisible) 0f else sys.bottom / density
            insetLeftCss = sys.left / density
            insetRightCss = sys.right / density
            imeBottomCss = 0f

            injectWindowInsetsCss()
            windowInsets
        }
    }

    private fun injectWindowInsetsCss() {
        val js = String.format(
            Locale.US,
            """
            (function(){
              var r = document.documentElement;
              if (!r || !r.style) return;
              r.style.setProperty('--android-inset-top', '%.2fpx');
              r.style.setProperty('--android-inset-bottom', '%.2fpx');
              r.style.setProperty('--android-inset-left', '%.2fpx');
              r.style.setProperty('--android-inset-right', '%.2fpx');
              r.style.setProperty('--android-ime-bottom', '%.2fpx');
            })();
            """.trimIndent(),
            insetTopCss,
            insetBottomCss,
            insetLeftCss,
            insetRightCss,
            imeBottomCss,
        )
        webView.evaluateJavascript(js, null)
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebView() {
        val settings = webView.settings
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.databaseEnabled = true
        settings.allowFileAccess = false
        settings.allowContentAccess = true
        settings.mediaPlaybackRequiresUserGesture = false
        settings.useWideViewPort = true
        settings.loadWithOverviewMode = false
        settings.setSupportZoom(false)
        settings.builtInZoomControls = false
        settings.displayZoomControls = false
        webView.overScrollMode = View.OVER_SCROLL_NEVER
        webView.isHorizontalScrollBarEnabled = false
        webView.isVerticalScrollBarEnabled = false
        settings.mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
        settings.setSupportMultipleWindows(true)

        // Strip `; wv` WebView token so OAuth / Google / Cloudflare SSO never rejects login
        val defaultUa = runCatching { WebSettings.getDefaultUserAgent(this) }.getOrNull().orEmpty()
        val cleanUa = defaultUa
            .replace(Regex(";\\s*wv(?=\\))", RegexOption.IGNORE_CASE), "")
            .replace(Regex("\\s{2,}"), " ")
            .trim()
        if (cleanUa.isNotBlank()) {
            settings.userAgentString = cleanUa
        }

        val cm = CookieManager.getInstance()
        cm.setAcceptCookie(true)
        cm.setAcceptThirdPartyCookies(webView, true)

        val currentUrlFn: () -> String = { currentMainFrameUrl }
        webView.addJavascriptInterface(
            AgyWebAppBridge(this, storage, currentUrlFn),
            "AgyAndroid",
        )
        webView.addJavascriptInterface(
            AgyLocalShellBridge(this, storage, currentUrlFn) { lastLoadError },
            "AgyAndroidShell",
        )

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView?,
                request: WebResourceRequest,
            ): WebResourceResponse? {
                val url = request.url ?: return null
                assetLoader.shouldInterceptRequest(url)?.let { return it }

                val reqUrl = url.toString()
                val profile = activeProfileSnapshot ?: return null
                val headers = UrlNormalizer.sanitizeHeadersMap(profile.extraHeaders)
                if (headers.isEmpty()) return null
                if (!UrlNormalizer.isMatchingServerOrigin(reqUrl, profile.baseUrl)) return null
                val method = request.method.uppercase(Locale.US)
                if (method != "GET" && method != "HEAD") return null

                return proxyGetWithCustomHeaders(reqUrl, method, request.requestHeaders, headers)
            }

            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest,
            ): Boolean {
                val uri = request.url ?: return false
                val scheme = uri.scheme?.lowercase(Locale.US).orEmpty()
                val urlStr = uri.toString()
                if (urlStr.startsWith(LOCAL_ASSETS_URL_PREFIX)) return false
                if (scheme == "http" || scheme == "https") return false
                openExternalUri(uri)
                return true
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: android.graphics.Bitmap?) {
                currentMainFrameUrl = url.orEmpty()
                if (!url.orEmpty().startsWith(LOCAL_ASSETS_URL_PREFIX)) {
                    webAppReady = false
                }
                syncBackCallbackEnabled()
                super.onPageStarted(view, url, favicon)
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                currentMainFrameUrl = url.orEmpty()
                injectWindowInsetsCss()
                runCatching { CookieManager.getInstance().flush() }
                syncBackCallbackEnabled()
                super.onPageFinished(view, url)
            }

            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest,
                error: WebResourceError,
            ) {
                if (!request.isForMainFrame) return
                val failingUrl = request.url?.toString().orEmpty()
                if (failingUrl.startsWith(LOCAL_ASSETS_URL_PREFIX)) return
                if (error.errorCode == ERROR_UNKNOWN && error.description.isNullOrBlank()) return
                lastLoadError = LoadErrorInfo(
                    url = failingUrl,
                    errorCode = error.errorCode,
                    errorDescription = error.description?.toString().orEmpty().ifBlank { "Network connection failed." },
                )
                loadLocalOfflineScreen()
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: android.webkit.ValueCallback<Array<Uri>>,
                fileChooserParams: FileChooserParams?,
            ): Boolean {
                pendingFileCallback?.onReceiveValue(null)
                pendingFileCallback = filePathCallback
                val mimeTypes = fileChooserParams?.acceptTypes
                    ?.map { it.trim() }
                    ?.filter { it.isNotEmpty() }
                    ?.toTypedArray()
                    ?.takeIf { it.isNotEmpty() }
                    ?: arrayOf("*/*")
                return runCatching {
                    openFilesLauncher.launch(mimeTypes)
                    true
                }.getOrElse {
                    pendingFileCallback = null
                    filePathCallback.onReceiveValue(null)
                    false
                }
            }

            override fun onCreateWindow(
                view: WebView?,
                isDialog: Boolean,
                isUserGesture: Boolean,
                resultMsg: Message?,
            ): Boolean {
                val hitUri = runCatching { view?.hitTestResult?.extra }.getOrNull()?.let { runCatching { Uri.parse(it) }.getOrNull() }
                if (hitUri != null && (hitUri.scheme == "http" || hitUri.scheme == "https" || hitUri.scheme == "mailto")) {
                    openExternalUri(hitUri)
                    return false
                }
                val transport = resultMsg?.obj as? WebView.WebViewTransport ?: return false
                val tempWebView = WebView(this@MainActivity).apply {
                    webViewClient = object : WebViewClient() {
                        override fun shouldOverrideUrlLoading(v: WebView?, req: WebResourceRequest): Boolean {
                            req.url?.let { openExternalUri(it) }
                            runCatching { destroy() }
                            return true
                        }
                    }
                }
                transport.webView = tempWebView
                resultMsg.sendToTarget()
                return true
            }
        }
    }

    private fun proxyGetWithCustomHeaders(
        reqUrl: String,
        method: String,
        webHeaders: Map<String, String>?,
        customHeaders: Map<String, String>,
    ): WebResourceResponse? {
        return runCatching {
            val builder = Request.Builder().url(reqUrl)
            if (method == "HEAD") builder.head() else builder.get()

            val cm = CookieManager.getInstance()
            val cookies = cm.getCookie(reqUrl)
            if (!cookies.isNullOrBlank()) {
                builder.header("Cookie", cookies)
            }
            if (webHeaders != null) {
                for ((k, v) in webHeaders) {
                    if (
                        !k.equals("Cookie", ignoreCase = true) &&
                        !k.equals("Accept-Encoding", ignoreCase = true) &&
                        !UrlNormalizer.isForbiddenHeaderName(k)
                    ) {
                        builder.header(k, v)
                    }
                }
            }
            for ((k, v) in customHeaders) {
                builder.header(k, v)
            }

            val resp = proxyHttpClient.newCall(builder.build()).execute()
            for (sc in resp.headers("Set-Cookie")) {
                cm.setCookie(reqUrl, sc)
            }
            val rawCt = resp.header("Content-Type") ?: "application/octet-stream"
            val parts = rawCt.split(';')
            val mimeType = parts.firstOrNull()?.trim()?.ifEmpty { "application/octet-stream" } ?: "application/octet-stream"
            val charset = parts.drop(1)
                .map { it.trim() }
                .firstOrNull { it.startsWith("charset=", ignoreCase = true) }
                ?.substringAfter('=')
                ?.trim()
                ?.removeSurrounding("\"")
                ?: "UTF-8"

            val respHeaders = linkedMapOf<String, String>()
            for (i in 0 until resp.headers.size) {
                val name = resp.headers.name(i)
                if (name.equals("Set-Cookie", ignoreCase = true)) continue
                respHeaders[name] = resp.headers.value(i)
            }
            val bytes = resp.body?.bytes() ?: ByteArray(0)
            resp.close()
            WebResourceResponse(
                mimeType,
                charset,
                resp.code,
                resp.message.ifBlank { "OK" },
                respHeaders,
                ByteArrayInputStream(bytes),
            )
        }.getOrNull()
    }

    fun connectToProfile(profile: HostProfile) {
        activeProfileSnapshot = profile
        lastLoadError = null
        webAppReady = false
        webCanHandleBack = false
        syncBackCallbackEnabled()

        seedLegacyTokenCookieIfNeeded(profile)
        val headers = UrlNormalizer.sanitizeHeadersMap(profile.extraHeaders)
        val targetUrl = pendingOpenSessionId?.takeIf { it.isNotBlank() }?.let { sid ->
            val sep = if (profile.baseUrl.contains('?')) '&' else '?'
            "${profile.baseUrl}${sep}chat=${Uri.encode(sid)}"
        } ?: profile.baseUrl

        currentMainFrameUrl = targetUrl
        if (headers.isNotEmpty()) {
            webView.loadUrl(targetUrl, headers)
        } else {
            webView.loadUrl(targetUrl)
        }
    }

    private fun seedLegacyTokenCookieIfNeeded(profile: HostProfile) {
        val tok = profile.legacyToken.trim()
        if (tok.isEmpty()) return
        val cm = CookieManager.getInstance()
        val existing = cm.getCookie(profile.baseUrl).orEmpty()
        if (existing.contains("agyremote_session=")) return
        val secureAttr = if (profile.baseUrl.startsWith("https://")) "; Secure" else ""
        cm.setCookie(profile.baseUrl, "agyremote_session=$tok; Path=/; SameSite=Lax$secureAttr")
        cm.flush()
    }

    fun loadLocalConnectScreen() {
        webAppReady = false
        webCanHandleBack = false
        currentMainFrameUrl = LOCAL_CONNECT_URL
        syncBackCallbackEnabled()
        webView.loadUrl(LOCAL_CONNECT_URL)
    }

    private fun loadLocalOfflineScreen() {
        webAppReady = false
        webCanHandleBack = false
        currentMainFrameUrl = LOCAL_OFFLINE_URL
        syncBackCallbackEnabled()
        webView.loadUrl(LOCAL_OFFLINE_URL)
    }

    fun deliverConnectionTestResult(reqId: String, resultJson: String) {
        val call = "window.__onAgyTestConnection && window.__onAgyTestConnection(${JSONObject.quote(reqId)}, ${JSONObject.quote(resultJson)});"
        webView.evaluateJavascript(call, null)
    }

    fun updateSystemBars(bgHex: String, isDark: Boolean) {
        val parsedColor = runCatching { Color.parseColor(bgHex) }.getOrNull()
        if (parsedColor != null) {
            rootContainer.setBackgroundColor(parsedColor)
            webView.setBackgroundColor(parsedColor)
            lockOverlay.setBackgroundColor(parsedColor)
        }
        applyEdgeToEdgeBars(isDark)
    }

    private fun applyEdgeToEdgeBars(isDark: Boolean) {
        val style = if (isDark) {
            SystemBarStyle.dark(Color.TRANSPARENT)
        } else {
            SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT)
        }
        enableEdgeToEdge(statusBarStyle = style, navigationBarStyle = style)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.isNavigationBarContrastEnforced = false
        }
    }

    fun updateWebCanGoBack(canGoBack: Boolean) {
        webCanHandleBack = canGoBack
        syncBackCallbackEnabled()
    }

    private fun syncBackCallbackEnabled() {
        val onLocalWithProfile =
            currentMainFrameUrl.startsWith(LOCAL_ASSETS_URL_PREFIX) && activeProfileSnapshot != null
        backCallback.isEnabled = onLocalWithProfile || webCanHandleBack || webView.canGoBack()
    }

    fun onWebAppReady() {
        webAppReady = true
        injectWindowInsetsCss()
        deliverPendingQueues()
    }

    fun performHaptic(kind: HapticKind) {
        if (isFinishing || isDestroyed || !::webView.isInitialized) return
        if (::lockOverlay.isInitialized && lockOverlay.visibility == View.VISIBLE) return
        webView.performHapticFeedback(resolveHapticConstant(kind))
    }

    private fun resolveHapticConstant(kind: HapticKind): Int = when (kind) {
        HapticKind.TAP -> HapticFeedbackConstants.CONTEXT_CLICK
        HapticKind.TICK ->
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                HapticFeedbackConstants.SEGMENT_TICK
            } else {
                HapticFeedbackConstants.CLOCK_TICK
            }
        HapticKind.STREAM_TICK -> when {
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE ->
                HapticFeedbackConstants.SEGMENT_FREQUENT_TICK
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1 ->
                HapticFeedbackConstants.TEXT_HANDLE_MOVE
            else -> HapticFeedbackConstants.CLOCK_TICK
        }
        HapticKind.TOGGLE_ON ->
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                HapticFeedbackConstants.TOGGLE_ON
            } else {
                HapticFeedbackConstants.CONTEXT_CLICK
            }
        HapticKind.TOGGLE_OFF ->
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                HapticFeedbackConstants.TOGGLE_OFF
            } else {
                HapticFeedbackConstants.CLOCK_TICK
            }
        HapticKind.THRESHOLD_ACTIVATE -> when {
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE ->
                HapticFeedbackConstants.GESTURE_THRESHOLD_ACTIVATE
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.R ->
                HapticFeedbackConstants.GESTURE_START
            else -> HapticFeedbackConstants.CLOCK_TICK
        }
        HapticKind.THRESHOLD_DEACTIVATE ->
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                HapticFeedbackConstants.GESTURE_THRESHOLD_DEACTIVATE
            } else {
                HapticFeedbackConstants.CLOCK_TICK
            }
        HapticKind.GESTURE_END ->
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                HapticFeedbackConstants.GESTURE_END
            } else {
                HapticFeedbackConstants.CONTEXT_CLICK
            }
        HapticKind.CONFIRM ->
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                HapticFeedbackConstants.CONFIRM
            } else {
                HapticFeedbackConstants.CONTEXT_CLICK
            }
        HapticKind.REJECT ->
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                HapticFeedbackConstants.REJECT
            } else {
                HapticFeedbackConstants.LONG_PRESS
            }
        HapticKind.ATTENTION ->
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                HapticFeedbackConstants.CONFIRM
            } else {
                HapticFeedbackConstants.LONG_PRESS
            }
        HapticKind.MILESTONE ->
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                HapticFeedbackConstants.GESTURE_START
            } else {
                HapticFeedbackConstants.CONTEXT_CLICK
            }
    }

    private fun deliverPendingQueues() {
        val sid = pendingOpenSessionId
        if (!sid.isNullOrBlank()) {
            pendingOpenSessionId = null
            val call = "window.__agyOpenSession && window.__agyOpenSession(${JSONObject.quote(sid)});"
            webView.evaluateJavascript(call, null)
        }
        val shareJson = pendingSharePayloadJson
        if (!shareJson.isNullOrBlank()) {
            pendingSharePayloadJson = null
            val call = "window.__agyReceiveShare && window.__agyReceiveShare($shareJson);"
            webView.evaluateJavascript(call, null)
        }
    }

    private fun openExternalUri(uri: Uri) {
        runCatching {
            startActivity(Intent(Intent.ACTION_VIEW, uri))
        }
    }

    private fun stopBackgroundKeepAliveService() {
        runCatching {
            val svcIntent = Intent(this, AcpForegroundService::class.java).apply {
                action = AcpForegroundService.ACTION_ENTER_FOREGROUND
            }
            startService(svcIntent)
        }
    }

    private fun requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                notifPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        }
    }

    private fun handleIncomingIntent(intent: Intent?) {
        if (intent == null) return
        val sessionId = intent.getStringExtra(NotificationHelper.EXTRA_OPEN_SESSION_ID)?.trim()
        if (!sessionId.isNullOrEmpty()) {
            pendingOpenSessionId = sessionId
        }

        val action = intent.action ?: return
        if (action == Intent.ACTION_SEND_MULTIPLE) {
            @Suppress("DEPRECATION")
            val uris: List<Uri> = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java).orEmpty()
            } else {
                intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM).orEmpty()
            }
            val sharedText = intent.getStringExtra(Intent.EXTRA_TEXT)?.trim().orEmpty()
            queueSharePayload(sharedText, uris)
        } else if (action == Intent.ACTION_SEND) {
            @Suppress("DEPRECATION")
            val uri = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
            } else {
                intent.getParcelableExtra(Intent.EXTRA_STREAM)
            }
            val sharedText = intent.getStringExtra(Intent.EXTRA_TEXT)?.trim().orEmpty()
            val uris = if (uri != null) listOf(uri) else emptyList()
            queueSharePayload(sharedText, uris)
        }
    }

    private fun queueSharePayload(sharedText: String, uris: List<Uri>) {
        if (sharedText.isBlank() && uris.isEmpty()) return
        val attArr = JSONArray()
        for (uri in uris) {
            readUriAsAttachmentJson(uri)?.let { attArr.put(it) }
        }
        if (sharedText.isBlank() && attArr.length() == 0) return
        val payload = JSONObject().apply {
            if (sharedText.isNotBlank()) put("text", sharedText)
            if (attArr.length() > 0) put("attachments", attArr)
        }
        pendingSharePayloadJson = payload.toString()
    }

    private fun readUriAsAttachmentJson(uri: Uri): JSONObject? {
        return runCatching {
            val mime = contentResolver.getType(uri) ?: "application/octet-stream"
            var displayName = "attachment"
            contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    if (idx >= 0) {
                        displayName = cursor.getString(idx) ?: displayName
                    }
                }
            }
            val bytes = contentResolver.openInputStream(uri)?.use { stream ->
                readBoundedBytes(stream, MAX_SHARE_ATTACHMENT_BYTES)
            } ?: return@runCatching null

            val isImage = mime.startsWith("image/", ignoreCase = true)
            val isText = !isImage && (
                mime.startsWith("text/", ignoreCase = true) ||
                    mime == "application/json" ||
                    mime == "application/javascript" ||
                    mime == "application/xml"
                )
            JSONObject().apply {
                put("name", displayName)
                put("mimeType", mime)
                put("size", bytes.size)
                if (isImage) {
                    put("kind", "image")
                    put("data", Base64.encodeToString(bytes, Base64.NO_WRAP))
                } else if (isText) {
                    put("kind", "file")
                    put("text", String(bytes, Charsets.UTF_8))
                } else {
                    put("kind", "file")
                    put("data", Base64.encodeToString(bytes, Base64.NO_WRAP))
                }
            }
        }.getOrNull()
    }

    private fun readBoundedBytes(stream: InputStream, maxBytes: Int): ByteArray? {
        val out = ByteArrayOutputStream()
        val buf = ByteArray(8192)
        var total = 0
        while (true) {
            val read = stream.read(buf)
            if (read <= 0) break
            total += read
            if (total > maxBytes) return null
            out.write(buf, 0, read)
        }
        return out.toByteArray()
    }

    companion object {
        const val LOCAL_ASSETS_URL_PREFIX = "https://appassets.androidplatform.net/assets/"
        const val LOCAL_CONNECT_URL = "${LOCAL_ASSETS_URL_PREFIX}connect.html"
        const val LOCAL_OFFLINE_URL = "${LOCAL_ASSETS_URL_PREFIX}offline.html"
        private const val MAX_SHARE_ATTACHMENT_BYTES = 6 * 1024 * 1024
    }
}
