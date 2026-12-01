package org.ko6lvm.agyremote.shared

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import io.ktor.client.HttpClient
import io.ktor.client.HttpClientConfig
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import org.ko6lvm.agyremote.shared.model.PermissionOption
import org.ko6lvm.agyremote.shared.model.PersistedAppPreferences
import org.ko6lvm.agyremote.shared.model.PersistedHostState
import org.ko6lvm.agyremote.shared.model.PromptAttachment

expect fun createPlatformHttpClient(block: HttpClientConfig<*>.() -> Unit): HttpClient

expect fun platformUserAgent(): String

expect fun defaultDeviceName(): String

expect fun currentEpochMillis(): Long

fun currentEpochSeconds(): Long = currentEpochMillis() / 1000L

interface HostStateStorage {
    fun load(): PersistedHostState?
    fun save(state: PersistedHostState)
    fun clear()
    fun loadPreferences(): PersistedAppPreferences = PersistedAppPreferences()
    fun savePreferences(prefs: PersistedAppPreferences) {}
}

expect fun createDefaultHostStorage(): HostStateStorage

expect fun copyToClipboard(text: String)

expect fun openExternalUrl(url: String)

/**
 * Opens the native file/image picker and invokes [onPicked] with a base64-encoded [PromptAttachment]
 * (max 10 MiB), or null if cancelled or too large.
 */
expect fun pickAttachmentFile(onPicked: (PromptAttachment?) -> Unit)

sealed class NativeNotificationEvent {
    data class PermissionRequired(
        val requestId: String,
        val sessionId: String,
        val title: String,
        val command: String,
        val options: List<PermissionOption>,
    ) : NativeNotificationEvent()

    data class QuestionRequired(
        val requestId: String,
        val sessionId: String,
        val prompt: String,
    ) : NativeNotificationEvent()

    data class TurnCompleted(
        val sessionId: String,
        val title: String,
    ) : NativeNotificationEvent()

    data class TurnFailed(
        val sessionId: String,
        val title: String,
        val error: String,
    ) : NativeNotificationEvent()
}

interface PlatformNotifier {
    fun notify(event: NativeNotificationEvent)
    fun cancelNotification(requestId: String) {}
}

expect fun createPlatformNotifier(): PlatformNotifier

interface BiometricAuthHelper {
    fun isAvailable(): Boolean
    fun authenticate(title: String, subtitle: String, onResult: (Boolean) -> Unit)
}

expect fun createBiometricAuthHelper(): BiometricAuthHelper

interface BackgroundKeepAliveController {
    fun setActive(active: Boolean, statusText: String)
}

expect fun createBackgroundKeepAliveController(): BackgroundKeepAliveController

data class SharedIncomingItem(
    val text: String? = null,
    val attachment: PromptAttachment? = null,
)

/**
 * Cross-platform inbox for OS Share-sheet payloads (e.g. Android ACTION_SEND).
 */
object SharedIncomingBridge {
    private val _pending = MutableStateFlow<SharedIncomingItem?>(null)
    val pending: StateFlow<SharedIncomingItem?> = _pending.asStateFlow()

    fun publish(item: SharedIncomingItem) {
        _pending.value = item
    }

    fun consume(): SharedIncomingItem? {
        val current = _pending.value
        _pending.value = null
        return current
    }
}

enum class BackSwipeEdge {
    Left,
    Right,
}

/**
 * Compose-observable bridge connecting the embedded browser view's history stack
 * (`WebView.canGoBack()` / `goBack()` on Android) to the centralized back coordinator.
 */
class BrowserBackController {
    var canGoBack by mutableStateOf(false)
        internal set

    private var goBackAction: (() -> Unit)? = null

    fun attach(canGoBackInitial: Boolean = false, onGoBack: () -> Unit) {
        goBackAction = onGoBack
        canGoBack = canGoBackInitial
    }

    fun updateCanGoBack(value: Boolean) {
        canGoBack = value
    }

    fun detach() {
        goBackAction = null
        canGoBack = false
    }

    fun goBack(): Boolean {
        if (!canGoBack) return false
        val action = goBackAction ?: return false
        action()
        return true
    }
}

/**
 * Cross-platform system Back button / predictive Back edge-swipe handler.
 * Backed by `androidx.activity.compose.PredictiveBackHandler` on Android (API 26–36,
 * supporting 3-button Back, gesture navigation, and Android 14+ predictive swipe progress)
 * and a no-op on Desktop so Terminal `Escape` keys remain untouched.
 */
@Composable
expect fun PlatformPredictiveBackHandler(
    enabled: Boolean,
    onProgress: (progress: Float, edge: BackSwipeEdge) -> Unit = { _, _ -> },
    onCancel: () -> Unit = {},
    onBack: () -> Unit,
)

@Composable
expect fun PlatformBrowserView(
    url: String,
    bearerToken: String,
    extraHeaders: Map<String, String>,
    modifier: Modifier,
    backController: BrowserBackController? = null,
)
