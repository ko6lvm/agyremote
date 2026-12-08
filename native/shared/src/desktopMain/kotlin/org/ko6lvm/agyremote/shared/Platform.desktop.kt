package org.ko6lvm.agyremote.shared

import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.toComposeImageBitmap
import io.ktor.client.HttpClient
import io.ktor.client.HttpClientConfig
import io.ktor.client.engine.cio.CIO
import org.jetbrains.skia.Image
import org.ko6lvm.agyremote.shared.model.MAX_ATTACHMENT_BYTES
import org.ko6lvm.agyremote.shared.model.PersistedAppPreferences
import org.ko6lvm.agyremote.shared.model.PersistedHostState
import org.ko6lvm.agyremote.shared.model.PromptAttachment
import org.ko6lvm.agyremote.shared.model.classifyAttachmentBytes
import org.ko6lvm.agyremote.shared.net.AgyJson
import java.awt.Desktop
import java.awt.FileDialog
import java.awt.Frame
import java.awt.Toolkit
import java.awt.datatransfer.StringSelection
import java.io.File
import java.net.URI
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.nio.file.attribute.PosixFilePermissions
import kotlin.concurrent.thread

actual fun createPlatformHttpClient(block: HttpClientConfig<*>.() -> Unit): HttpClient =
    HttpClient(CIO) {
        engine {
            requestTimeout = 120_000L
        }
        block()
    }

actual fun platformUserAgent(): String {
    val os = System.getProperty("os.name") ?: "Desktop"
    return "AgyRemote-Desktop/0.5.0 ($os)"
}

actual fun defaultDeviceName(): String {
    val host = runCatching { java.net.InetAddress.getLocalHost().hostName }.getOrNull()
    val os = System.getProperty("os.name") ?: "Desktop"
    return if (!host.isNullOrBlank()) "$host ($os)" else "AgyRemote Desktop ($os)"
}

actual fun currentEpochMillis(): Long = System.currentTimeMillis()

private fun configDir(): File {
    val xdg = System.getenv("XDG_CONFIG_HOME")?.takeIf { it.isNotBlank() }
        ?: File(System.getProperty("user.home"), ".config").absolutePath
    return File(xdg, "agyremote-native")
}

private fun atomicWriteSecretFile(target: File, content: String) {
    target.parentFile?.mkdirs()
    val tmp = File(target.parentFile, "${target.name}.tmp")
    tmp.writeText(content, Charsets.UTF_8)
    runCatching {
        Files.setPosixFilePermissions(tmp.toPath(), PosixFilePermissions.fromString("rw-------"))
    }
    try {
        Files.move(
            tmp.toPath(),
            target.toPath(),
            StandardCopyOption.REPLACE_EXISTING,
            StandardCopyOption.ATOMIC_MOVE,
        )
    } catch (_: Exception) {
        Files.move(
            tmp.toPath(),
            target.toPath(),
            StandardCopyOption.REPLACE_EXISTING,
        )
    }
}

private class DesktopHostStateStorage : HostStateStorage {
    private val stateFile: File by lazy { File(configDir(), "host_state.json") }
    private val prefsFile: File by lazy { File(configDir(), "preferences.json") }

    override fun load(): PersistedHostState? {
        if (!stateFile.isFile) return null
        return runCatching {
            AgyJson.decodeFromString<PersistedHostState>(stateFile.readText(Charsets.UTF_8))
        }.getOrNull()
    }

    override fun save(state: PersistedHostState) {
        atomicWriteSecretFile(stateFile, AgyJson.encodeToString(PersistedHostState.serializer(), state))
    }

    override fun clear() {
        runCatching { stateFile.delete() }
    }

    override fun loadPreferences(): PersistedAppPreferences {
        if (!prefsFile.isFile) return PersistedAppPreferences()
        return runCatching {
            AgyJson.decodeFromString<PersistedAppPreferences>(prefsFile.readText(Charsets.UTF_8))
        }.getOrDefault(PersistedAppPreferences())
    }

    override fun savePreferences(prefs: PersistedAppPreferences) {
        atomicWriteSecretFile(prefsFile, AgyJson.encodeToString(PersistedAppPreferences.serializer(), prefs))
    }
}

actual fun createDefaultHostStorage(): HostStateStorage = DesktopHostStateStorage()

actual fun copyToClipboard(text: String) {
    runCatching {
        val clipboard = Toolkit.getDefaultToolkit().systemClipboard
        clipboard.setContents(StringSelection(text), null)
    }
}

actual fun openExternalUrl(url: String) {
    runCatching {
        if (Desktop.isDesktopSupported() && Desktop.getDesktop().isSupported(Desktop.Action.BROWSE)) {
            Desktop.getDesktop().browse(URI(url))
            return
        }
    }
    // Linux fallback
    if ((System.getProperty("os.name") ?: "").lowercase().contains("linux")) {
        runCatching {
            ProcessBuilder("xdg-open", url).start()
        }
    }
}

actual fun pickAttachmentFiles(onPicked: (List<PromptAttachment>) -> Unit) {
    thread(isDaemon = true, name = "agy-file-picker") {
        val result = runCatching {
            val dialog = FileDialog(null as Frame?, "Attach files", FileDialog.LOAD).apply {
                isMultipleMode = true
                isVisible = true
            }
            val selectedFiles = dialog.files?.toList().orEmpty().ifEmpty {
                val dir = dialog.directory
                val fileName = dialog.file
                if (!dir.isNullOrBlank() && !fileName.isNullOrBlank()) listOf(File(dir, fileName)) else emptyList()
            }
            dialog.dispose()
            selectedFiles.mapNotNull { file ->
                if (!file.isFile || file.length() > MAX_ATTACHMENT_BYTES.toLong()) {
                    return@mapNotNull null
                }
                val bytes = runCatching { file.readBytes() }.getOrNull() ?: return@mapNotNull null
                val mime = runCatching { Files.probeContentType(file.toPath()) }.getOrNull()
                classifyAttachmentBytes(
                    name = file.name,
                    mimeType = mime,
                    bytes = bytes,
                    path = file.absolutePath,
                )
            }
        }.getOrDefault(emptyList())
        onPicked(result)
    }
}

private class DesktopPlatformNotifier : PlatformNotifier {
    override fun notify(event: NativeNotificationEvent) {
        val (title, body) = when (event) {
            is NativeNotificationEvent.PermissionRequired ->
                "Approval Required" to "${event.title}: ${event.command}".take(160)
            is NativeNotificationEvent.QuestionRequired ->
                "Agent Question" to event.prompt.take(160)
            is NativeNotificationEvent.TurnCompleted ->
                "Turn Finished" to event.title
            is NativeNotificationEvent.TurnFailed ->
                "Turn Error" to "${event.title}: ${event.error}".take(160)
        }
        thread(isDaemon = true, name = "agy-desktop-notify") {
            val os = (System.getProperty("os.name") ?: "").lowercase()
            when {
                os.contains("linux") -> {
                    runCatching {
                        ProcessBuilder("notify-send", "-a", "AgyRemote", title, body).start()
                    }
                }
                os.contains("mac") -> {
                    val escTitle = title.replace("\"", "\\\"")
                    val escBody = body.replace("\"", "\\\"")
                    runCatching {
                        ProcessBuilder("osascript", "-e", "display notification \"$escBody\" with title \"$escTitle\"").start()
                    }
                }
            }
        }
    }
}

actual fun createPlatformNotifier(): PlatformNotifier = DesktopPlatformNotifier()

actual fun createBiometricAuthHelper(): BiometricAuthHelper = object : BiometricAuthHelper {
    override fun isAvailable(): Boolean = false
    override fun authenticate(title: String, subtitle: String, onResult: (Boolean) -> Unit) = onResult(true)
}

actual fun createBackgroundKeepAliveController(): BackgroundKeepAliveController =
    object : BackgroundKeepAliveController {
        override fun setActive(active: Boolean, statusText: String) = Unit
    }

@Composable
actual fun PlatformPredictiveBackHandler(
    enabled: Boolean,
    onProgress: (progress: Float, edge: BackSwipeEdge) -> Unit,
    onCancel: () -> Unit,
    onBack: () -> Unit,
) = Unit

actual fun decodeImageBytes(bytes: ByteArray): ImageBitmap? =
    runCatching {
        if (bytes.isEmpty()) null else Image.makeFromEncoded(bytes).toComposeImageBitmap()
    }.getOrNull()
