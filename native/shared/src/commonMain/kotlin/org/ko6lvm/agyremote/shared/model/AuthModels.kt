package org.ko6lvm.agyremote.shared.model

import kotlinx.serialization.Serializable

object UrlNormalizer {
    /**
     * Normalizes user-entered endpoints like "agy.ko6lvm.org" or "https://agy.ko6lvm.org/"
     * into a canonical base URL without a trailing slash.
     * Bare domains default to https://; explicit http:// is preserved for local/LAN testing.
     */
    fun normalizeBaseUrl(rawInput: String): String {
        val trimmed = rawInput.trim().trimEnd('/')
        require(trimmed.isNotEmpty()) { "Server URL cannot be empty" }
        val withScheme = when {
            trimmed.startsWith("https://", ignoreCase = true) -> "https://" + trimmed.substring(8)
            trimmed.startsWith("http://", ignoreCase = true) -> "http://" + trimmed.substring(7)
            trimmed.startsWith("localhost", ignoreCase = true) ||
                trimmed.startsWith("127.0.0.1") ||
                trimmed.startsWith("[::1]") -> "http://$trimmed"
            else -> "https://$trimmed"
        }
        val normalized = withScheme.trimEnd('/')
        require(normalized.indexOf(' ') == -1) { "Server URL must not contain spaces" }
        val hostPart = normalized.substringAfter("://").substringBefore('/')
        require(hostPart.isNotBlank()) { "Server URL must include a hostname" }
        return normalized
    }

    fun toWebSocketUrl(baseUrl: String, path: String): String {
        val cleanBase = normalizeBaseUrl(baseUrl)
        val wsBase = when {
            cleanBase.startsWith("https://") -> "wss://" + cleanBase.removePrefix("https://")
            cleanBase.startsWith("http://") -> "ws://" + cleanBase.removePrefix("http://")
            else -> "wss://$cleanBase"
        }
        val cleanPath = if (path.startsWith("/")) path else "/$path"
        return "$wsBase$cleanPath"
    }
}

@Serializable
data class PersistedHostState(
    val baseUrl: String,
    val token: String,
    val sid: String = "",
    val expiresAt: Long = 0L,
    val deviceName: String = "",
    val extraHeaders: Map<String, String> = emptyMap(),
)

@Serializable
data class PersistedHostProfile(
    val id: String = "",
    val label: String = "",
    val baseUrl: String,
    val token: String = "",
    val sid: String = "",
    val expiresAt: Long = 0L,
    val deviceName: String = "",
    val extraHeaders: Map<String, String> = emptyMap(),
    val lastUsedAt: Long = 0L,
)

@Serializable
data class PersistedAppPreferences(
    val activeBaseUrl: String = "",
    val profiles: List<PersistedHostProfile> = emptyList(),
    val pinnedOpenCodeModels: List<String> = emptyList(),
    val biometricLockEnabled: Boolean = false,
    val backgroundKeepAliveEnabled: Boolean = true,
    val themeMode: String = "system",
    val accentPreset: String = "default",
    val customAccentHex: String = "",
    val backgroundPreset: String = "default",
    val customBackgroundHex: String = "",
    val densityMode: String = "comfortable",
    val verbosity: String = "low",
    val expandThinking: Boolean = false,
    val enterToSend: Boolean = true,
    val sidebarWidthDp: Float = 264f,
    val inspectorWidthDp: Float = 440f,
)

@Serializable
data class ServerInfo(
    val version: String = "",
    val startedAt: String = "",
    val pid: Int = 0,
)

@Serializable
data class HealthResponse(
    val ok: Boolean = false,
    val version: String = "",
    val server: ServerInfo? = null,
)

@Serializable
data class LoginRequest(
    val password: String,
    val returnToken: Boolean = true,
    val deviceName: String = "",
)

@Serializable
data class LoginResponse(
    val ok: Boolean = false,
    val usingDefaultPassword: Boolean = false,
    val token: String = "",
    val sid: String = "",
    val expiresAt: Long = 0L,
    val authType: String = "bearer",
    val error: String? = null,
)

@Serializable
data class RefreshResponse(
    val ok: Boolean = false,
    val token: String = "",
    val sid: String = "",
    val expiresAt: Long = 0L,
    val authType: String = "bearer",
    val error: String? = null,
)

@Serializable
data class AuthSessionInfo(
    val sid: String = "",
    val device: String = "",
    val ip: String = "",
    val createdAt: Long = 0L,
    val lastSeenAt: Long = 0L,
    val expiresAt: Long = 0L,
    val authType: String = "cookie",
    val current: Boolean = false,
)

@Serializable
data class AuthSessionsResponse(
    val sessions: List<AuthSessionInfo> = emptyList(),
)
