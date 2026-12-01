package org.ko6lvm.agyremote.shared

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import io.ktor.client.HttpClient
import io.ktor.client.HttpClientConfig
import io.ktor.client.engine.cio.CIO
import org.ko6lvm.agyremote.shared.model.PersistedAppPreferences
import org.ko6lvm.agyremote.shared.model.PersistedHostState
import org.ko6lvm.agyremote.shared.model.PromptAttachment
import org.ko6lvm.agyremote.shared.net.AgyJson
import org.ko6lvm.agyremote.shared.ui.theme.LocalAgyPalette
import java.awt.Desktop
import java.awt.FileDialog
import java.awt.Frame
import java.awt.Toolkit
import java.awt.datatransfer.StringSelection
import java.io.File
import java.net.URI
import java.nio.file.Files
import java.nio.file.attribute.PosixFilePermissions
import java.util.Base64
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
    return "AgyRemote-Desktop/0.4.8 ($os)"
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
    tmp.renameTo(target)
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
    runCatching {
        ProcessBuilder("xdg-open", url).start()
    }
}

actual fun pickAttachmentFile(onPicked: (PromptAttachment?) -> Unit) {
    thread(isDaemon = true, name = "agy-file-picker") {
        val result = runCatching {
            val dialog = FileDialog(null as Frame?, "Attach file", FileDialog.LOAD)
            dialog.isVisible = true
            val dir = dialog.directory
            val fileName = dialog.file
            dialog.dispose()
            if (dir.isNullOrBlank() || fileName.isNullOrBlank()) return@runCatching null
            val file = File(dir, fileName)
            if (!file.isFile || file.length() > 10L * 1024L * 1024L) return@runCatching null
            val bytes = file.readBytes()
            val mime = runCatching { Files.probeContentType(file.toPath()) }.getOrNull()
                ?: guessMimeFromName(file.name)
            if (mime.startsWith("image/")) {
                PromptAttachment(
                    kind = "image",
                    name = file.name,
                    mimeType = mime,
                    data = Base64.getEncoder().encodeToString(bytes),
                    size = bytes.size,
                )
            } else {
                // Reject binary non-image files (matching web app.js:10366)
                val probeLen = minOf(bytes.size, 4096)
                val hasNul = (0 until probeLen).any { bytes[it] == 0.toByte() }
                if (hasNul) return@runCatching null
                PromptAttachment(
                    kind = "file",
                    name = file.name,
                    mimeType = if (mime == "application/octet-stream") "text/plain" else mime,
                    path = file.absolutePath,
                    text = bytes.toString(Charsets.UTF_8),
                    size = bytes.size,
                )
            }
        }.getOrNull()
        onPicked(result)
    }
}

private fun guessMimeFromName(name: String): String = when (name.substringAfterLast('.', "").lowercase()) {
    "png" -> "image/png"
    "jpg", "jpeg" -> "image/jpeg"
    "webp" -> "image/webp"
    "gif" -> "image/gif"
    "pdf" -> "application/pdf"
    "json" -> "application/json"
    "md", "txt", "kt", "js", "ts", "py", "sh", "c", "h", "cpp", "rs", "go" -> "text/plain"
    else -> "application/octet-stream"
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

@Composable
actual fun PlatformBrowserView(
    url: String,
    bearerToken: String,
    extraHeaders: Map<String, String>,
    modifier: Modifier,
    backController: BrowserBackController?,
) {
    val palette = LocalAgyPalette.current
    Box(modifier = modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        Surface(
            color = palette.bgSurface,
            shape = RoundedCornerShape(10.dp),
            border = BorderStroke(1.dp, palette.border),
            modifier = Modifier.padding(16.dp),
        ) {
            Column(
                modifier = Modifier.padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Text("Desktop Browser Preview", fontSize = 14.sp, color = palette.textPrimary)
                Text(
                    text = url,
                    fontSize = 12.sp,
                    fontFamily = FontFamily.Monospace,
                    color = palette.textSecondary,
                )
                Text(
                    text = "Open this proxied localhost endpoint in your system browser (requires an active browser login session on the host) or inspect via curl/devtools.",
                    fontSize = 12.sp,
                    color = palette.textMuted,
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(
                        onClick = { openExternalUrl(url) },
                        colors = ButtonDefaults.buttonColors(containerColor = palette.accent),
                        shape = RoundedCornerShape(8.dp),
                    ) {
                        Text("Open in Browser", fontSize = 12.sp)
                    }
                    OutlinedButton(
                        onClick = { copyToClipboard(url) },
                        border = BorderStroke(1.dp, palette.border),
                        shape = RoundedCornerShape(8.dp),
                    ) {
                        Text("Copy URL", fontSize = 12.sp, color = palette.textPrimary)
                    }
                }
            }
        }
    }
}
