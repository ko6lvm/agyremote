package org.ko6lvm.agyremote.shared

import io.ktor.client.HttpClient
import io.ktor.client.HttpClientConfig
import io.ktor.client.engine.cio.CIO
import org.ko6lvm.agyremote.shared.model.PersistedHostState
import org.ko6lvm.agyremote.shared.net.AgyJson
import java.io.File
import java.nio.file.Files
import java.nio.file.attribute.PosixFilePermissions

actual fun createPlatformHttpClient(block: HttpClientConfig<*>.() -> Unit): HttpClient =
    HttpClient(CIO, block)

actual fun platformUserAgent(): String {
    val os = System.getProperty("os.name") ?: "Desktop"
    return "AgyRemote-Desktop/0.1.0 ($os)"
}

actual fun defaultDeviceName(): String {
    val host = runCatching { java.net.InetAddress.getLocalHost().hostName }.getOrNull()
    val os = System.getProperty("os.name") ?: "Desktop"
    return if (!host.isNullOrBlank()) "$host ($os)" else "AgyRemote Desktop ($os)"
}

private class DesktopHostStateStorage : HostStateStorage {
    private val stateFile: File by lazy {
        val xdg = System.getenv("XDG_CONFIG_HOME")?.takeIf { it.isNotBlank() }
            ?: File(System.getProperty("user.home"), ".config").absolutePath
        File(File(xdg, "agyremote-native"), "host_state.json")
    }

    override fun load(): PersistedHostState? {
        if (!stateFile.isFile) return null
        return runCatching {
            AgyJson.decodeFromString<PersistedHostState>(stateFile.readText(Charsets.UTF_8))
        }.getOrNull()
    }

    override fun save(state: PersistedHostState) {
        stateFile.parentFile?.mkdirs()
        val tmp = File(stateFile.parentFile, "${stateFile.name}.tmp")
        tmp.writeText(AgyJson.encodeToString(PersistedHostState.serializer(), state), Charsets.UTF_8)
        runCatching {
            Files.setPosixFilePermissions(tmp.toPath(), PosixFilePermissions.fromString("rw-------"))
        }
        tmp.renameTo(stateFile)
    }

    override fun clear() {
        runCatching { stateFile.delete() }
    }
}

actual fun createDefaultHostStorage(): HostStateStorage = DesktopHostStateStorage()
