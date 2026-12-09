package org.ko6lvm.agyremote.core

import java.net.URI

object UrlNormalizer {
    private val SCHEME_PREFIX_RE = Regex("^[a-zA-Z][a-zA-Z0-9+.-]*://")
    private val SCHEME_LIKE_RE = Regex("^[a-zA-Z][a-zA-Z0-9+.-]*:")
    private val HOST_PORT_RE = Regex("^[^/]+:\\d+(/|$)")
    private val HEADER_TOKEN_RE = Regex("^[!#$%&'*+\\-.^_`|~0-9A-Za-z]+$")
    private val FORBIDDEN_HEADER_NAMES = setOf(
        "host",
        "cookie",
        "origin",
        "content-length",
        "transfer-encoding",
        "connection",
        "upgrade",
    )

    private fun isLocalHost(hostPart: String): Boolean {
        val lower = hostPart.lowercase()
        return lower == "localhost" ||
            lower.startsWith("localhost:") ||
            lower == "127.0.0.1" ||
            lower.startsWith("127.0.0.1:") ||
            lower == "[::1]" ||
            lower.startsWith("[::1]:")
    }

    /**
     * Normalizes and validates a user-entered AgyRemote server URL.
     * Defaults loopback hosts to http:// and external hosts to https://.
     */
    fun normalizeBaseUrl(rawInput: String): String {
        require(!rawInput.contains('\r') && !rawInput.contains('\n') && !rawInput.contains('\u0000')) {
            "Server URL contains invalid control characters"
        }
        val trimmed = rawInput.trim()
        require(trimmed.isNotEmpty()) { "Server URL cannot be empty" }
        require(!trimmed.any { it.isWhitespace() }) { "Server URL must not contain spaces" }

        val candidate = if (SCHEME_PREFIX_RE.containsMatchIn(trimmed)) {
            trimmed
        } else {
            if (SCHEME_LIKE_RE.containsMatchIn(trimmed) && !HOST_PORT_RE.containsMatchIn(trimmed)) {
                throw IllegalArgumentException("Only http:// and https:// server URLs are supported")
            }
            val hostToken = trimmed.substringBefore('/')
            val scheme = if (isLocalHost(hostToken)) "http" else "https"
            "$scheme://$trimmed"
        }

        val uri = try {
            URI(candidate)
        } catch (err: Exception) {
            throw IllegalArgumentException("Invalid server URL", err)
        }

        val scheme = uri.scheme?.lowercase()
        require(scheme == "http" || scheme == "https") {
            "Only http:// and https:// server URLs are supported"
        }
        require(uri.rawUserInfo.isNullOrEmpty()) {
            "Embedded credentials in server URL are not allowed"
        }
        val host = uri.host
        require(!host.isNullOrBlank()) { "Server URL must include a hostname" }

        val cleanPath = (uri.rawPath ?: "").trimEnd('/')
        val cleanQuery = uri.rawQuery?.takeIf { it.isNotEmpty() }
        val normalizedPort = if ((scheme == "http" && uri.port == 80) || (scheme == "https" && uri.port == 443)) {
            -1
        } else {
            uri.port
        }
        val normalized = URI(
            scheme,
            null,
            host.lowercase(),
            normalizedPort,
            cleanPath.ifEmpty { null },
            cleanQuery,
            null,
        ).toASCIIString()
        return normalized.trimEnd('/')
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

    private fun normalizeOriginTuple(rawUrl: String): Triple<String, String, Int>? {
        return try {
            val uri = URI(rawUrl.trim())
            val rawScheme = uri.scheme?.lowercase() ?: return null
            val httpScheme = when (rawScheme) {
                "http", "ws" -> "http"
                "https", "wss" -> "https"
                else -> return null
            }
            val host = uri.host?.lowercase()?.takeIf { it.isNotBlank() } ?: return null
            val port = if (uri.port != -1) {
                uri.port
            } else if (httpScheme == "https") {
                443
            } else {
                80
            }
            Triple(httpScheme, host, port)
        } catch (_: Exception) {
            null
        }
    }

    fun extractOriginHeader(serverBaseUrl: String): String? {
        val tuple = normalizeOriginTuple(serverBaseUrl) ?: return null
        val (scheme, host, port) = tuple
        val isDefaultPort = (scheme == "http" && port == 80) || (scheme == "https" && port == 443)
        val hostAuthority = if (host.contains(':') && !host.startsWith('[')) "[$host]" else host
        return if (isDefaultPort) "$scheme://$hostAuthority" else "$scheme://$hostAuthority:$port"
    }

    fun isMatchingServerOrigin(candidateUrl: String?, serverBaseUrl: String?): Boolean {
        if (candidateUrl.isNullOrBlank() || serverBaseUrl.isNullOrBlank()) return false
        val a = normalizeOriginTuple(candidateUrl) ?: return false
        val b = normalizeOriginTuple(serverBaseUrl) ?: return false
        return a == b
    }

    fun isForbiddenHeaderName(name: String): Boolean {
        val lower = name.trim().lowercase()
        return lower in FORBIDDEN_HEADER_NAMES ||
            lower.startsWith("sec-websocket-") ||
            lower.startsWith("proxy-")
    }

    fun parseCustomHeaders(rawText: String): Map<String, String> {
        val out = linkedMapOf<String, String>()
        if (rawText.isBlank()) return out
        val lines = rawText.replace("\r\n", "\n").split('\n')
        for ((index, rawLine) in lines.withIndex()) {
            val line = rawLine.trim()
            if (line.isEmpty() || line.startsWith("#")) continue
            require(!rawLine.contains('\r') && !rawLine.contains('\u0000')) {
                "Header line ${index + 1} contains invalid control characters"
            }
            val sep = line.indexOf(':')
            require(sep > 0) { "Header line ${index + 1} must be in 'Name: Value' format" }
            val name = line.substring(0, sep).trim()
            val value = line.substring(sep + 1).trim()
            require(HEADER_TOKEN_RE.matches(name)) { "Invalid HTTP header name: $name" }
            require(!isForbiddenHeaderName(name)) { "Header '$name' cannot be overridden" }
            require(!value.contains('\n') && !value.contains('\r') && !value.contains('\u0000')) {
                "Header '$name' contains invalid characters"
            }
            val existingKey = out.keys.firstOrNull { it.equals(name, ignoreCase = true) }
            if (existingKey != null && existingKey != name) {
                out.remove(existingKey)
            }
            out[name] = value
        }
        return out
    }

    fun sanitizeHeadersMap(headers: Map<String, String>): Map<String, String> {
        val out = linkedMapOf<String, String>()
        for ((rawName, rawVal) in headers) {
            val name = rawName.trim()
            val value = rawVal.trim()
            if (name.isEmpty()) continue
            if (!HEADER_TOKEN_RE.matches(name)) continue
            if (isForbiddenHeaderName(name)) continue
            if (value.contains('\n') || value.contains('\r') || value.contains('\u0000')) continue
            out[name] = value
        }
        return out
    }

    fun formatCustomHeaders(headers: Map<String, String>): String {
        if (headers.isEmpty()) return ""
        return headers.entries.joinToString("\n") { (k, v) -> "$k: $v" }
    }
}
