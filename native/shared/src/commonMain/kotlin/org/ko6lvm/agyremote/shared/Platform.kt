package org.ko6lvm.agyremote.shared

import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.ImageBitmap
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
 * Opens the native file/image picker (multi-select) and invokes [onPicked] with classified
 * [PromptAttachment] items (max 6 MiB per file), or empty list if cancelled.
 */
expect fun pickAttachmentFiles(onPicked: (List<PromptAttachment>) -> Unit)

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
    val attachments: List<PromptAttachment> = emptyList(),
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

expect fun decodeImageBytes(bytes: ByteArray): ImageBitmap?
