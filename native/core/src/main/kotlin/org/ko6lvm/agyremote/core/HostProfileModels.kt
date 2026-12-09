package org.ko6lvm.agyremote.core

import org.json.JSONArray
import org.json.JSONObject
import java.net.URI
import java.util.UUID

data class HostProfile(
    val id: String,
    val name: String,
    val baseUrl: String,
    val extraHeaders: Map<String, String> = emptyMap(),
    val legacyToken: String = "",
    val updatedAt: Long = 0L,
)

data class AndroidShellState(
    val activeProfileId: String? = null,
    val profiles: List<HostProfile> = emptyList(),
    val biometricLockEnabled: Boolean = false,
    val backgroundKeepAliveEnabled: Boolean = true,
) {
    fun activeProfile(): HostProfile? {
        val byId = activeProfileId?.takeIf { it.isNotBlank() }?.let { id ->
            profiles.firstOrNull { it.id == id }
        }
        return byId ?: profiles.firstOrNull()
    }
}

object HostProfileCodec {
    fun encodeShellStateJson(state: AndroidShellState): String {
        val root = JSONObject()
        if (!state.activeProfileId.isNullOrBlank()) {
            root.put("activeProfileId", state.activeProfileId)
        } else {
            root.put("activeProfileId", JSONObject.NULL)
        }
        root.put("biometricLockEnabled", state.biometricLockEnabled)
        root.put("backgroundKeepAliveEnabled", state.backgroundKeepAliveEnabled)

        val arr = JSONArray()
        for (p in state.profiles) {
            val obj = JSONObject()
            obj.put("id", p.id)
            obj.put("name", p.name)
            obj.put("baseUrl", p.baseUrl)
            obj.put("updatedAt", p.updatedAt)
            if (p.legacyToken.isNotBlank()) {
                obj.put("legacyToken", p.legacyToken)
            }
            val headersObj = JSONObject()
            for ((k, v) in UrlNormalizer.sanitizeHeadersMap(p.extraHeaders)) {
                headersObj.put(k, v)
            }
            obj.put("extraHeaders", headersObj)
            arr.put(obj)
        }
        root.put("profiles", arr)
        return root.toString()
    }

    fun decodeShellStateJson(raw: String?): AndroidShellState? {
        if (raw.isNullOrBlank()) return null
        return try {
            val root = JSONObject(raw)
            val activeId = root.optString("activeProfileId", "").takeIf {
                it.isNotBlank() && !root.isNull("activeProfileId")
            }
            val bio = root.optBoolean("biometricLockEnabled", false)
            val keepAlive = root.optBoolean("backgroundKeepAliveEnabled", true)
            val arr = root.optJSONArray("profiles")
            val profiles = mutableListOf<HostProfile>()
            if (arr != null) {
                for (i in 0 until arr.length()) {
                    val item = arr.optJSONObject(i) ?: continue
                    val rawUrl = item.optString("baseUrl", "").trim()
                    if (rawUrl.isEmpty()) continue
                    val normalizedUrl = try {
                        UrlNormalizer.normalizeBaseUrl(rawUrl)
                    } catch (_: Exception) {
                        continue
                    }
                    val id = item.optString("id", "").ifBlank { UUID.randomUUID().toString() }
                    val name = item.optString("name", "").ifBlank { defaultLabelForUrl(normalizedUrl) }
                    val legacyToken = item.optString("legacyToken", "")
                    val updatedAt = item.optLong("updatedAt", 0L)
                    val headers = decodeHeadersObject(item.optJSONObject("extraHeaders"))
                    profiles.add(
                        HostProfile(
                            id = id,
                            name = name,
                            baseUrl = normalizedUrl,
                            extraHeaders = headers,
                            legacyToken = legacyToken,
                            updatedAt = updatedAt,
                        ),
                    )
                }
            }
            val resolvedActive = activeId?.takeIf { id -> profiles.any { it.id == id } }
                ?: profiles.firstOrNull()?.id
            AndroidShellState(
                activeProfileId = resolvedActive,
                profiles = profiles,
                biometricLockEnabled = bio,
                backgroundKeepAliveEnabled = keepAlive,
            )
        } catch (_: Exception) {
            null
        }
    }

    /**
     * Migrates saved v0.5.0 KMP/Compose host state (`state_json` + `prefs_json`) into
     * `AndroidShellState`, preserving all saved server profiles, custom headers, Bearer tokens,
     * and Biometric/Keep-Alive settings without forcing re-login.
     */
    fun migrateFromLegacyV05State(
        legacyStateJson: String?,
        legacyPrefsJson: String?,
        nowMillis: Long = System.currentTimeMillis(),
    ): AndroidShellState? {
        if (legacyStateJson.isNullOrBlank() && legacyPrefsJson.isNullOrBlank()) return null

        val byUrl = linkedMapOf<String, HostProfile>()
        var biometric = false
        var keepAlive = true
        var activeUrl: String? = null

        if (!legacyPrefsJson.isNullOrBlank()) {
            try {
                val prefs = JSONObject(legacyPrefsJson)
                biometric = prefs.optBoolean("biometricLockEnabled", false)
                keepAlive = prefs.optBoolean("backgroundKeepAliveEnabled", true)
                val rawActive = prefs.optString("activeBaseUrl", "").trim()
                if (rawActive.isNotEmpty()) {
                    activeUrl = try {
                        UrlNormalizer.normalizeBaseUrl(rawActive)
                    } catch (_: Exception) {
                        null
                    }
                }
                val arr = prefs.optJSONArray("profiles")
                if (arr != null) {
                    for (i in 0 until arr.length()) {
                        val item = arr.optJSONObject(i) ?: continue
                        val rawUrl = item.optString("baseUrl", "").trim()
                        if (rawUrl.isEmpty()) continue
                        val normUrl = try {
                            UrlNormalizer.normalizeBaseUrl(rawUrl)
                        } catch (_: Exception) {
                            continue
                        }
                        val id = item.optString("id", "").ifBlank { UUID.randomUUID().toString() }
                        val label = item.optString("label", "").trim().ifBlank { defaultLabelForUrl(normUrl) }
                        val token = item.optString("token", "")
                        val updatedAt = item.optLong("lastUsedAt", 0L).let { if (it > 0L) it else nowMillis }
                        val headers = decodeHeadersObject(item.optJSONObject("extraHeaders"))
                        byUrl[normUrl] = HostProfile(
                            id = id,
                            name = label,
                            baseUrl = normUrl,
                            extraHeaders = headers,
                            legacyToken = token,
                            updatedAt = updatedAt,
                        )
                    }
                }
            } catch (_: Exception) {
                // Ignore corrupt legacy prefs JSON and continue with state JSON
            }
        }

        if (!legacyStateJson.isNullOrBlank()) {
            try {
                val st = JSONObject(legacyStateJson)
                val rawUrl = st.optString("baseUrl", "").trim()
                if (rawUrl.isNotEmpty()) {
                    val normUrl = UrlNormalizer.normalizeBaseUrl(rawUrl)
                    val token = st.optString("token", "")
                    val headers = decodeHeadersObject(st.optJSONObject("extraHeaders"))
                    val existing = byUrl[normUrl]
                    val merged = if (existing != null) {
                        existing.copy(
                            extraHeaders = if (headers.isNotEmpty()) headers else existing.extraHeaders,
                            legacyToken = token.ifBlank { existing.legacyToken },
                            updatedAt = maxOf(existing.updatedAt, nowMillis),
                        )
                    } else {
                        HostProfile(
                            id = UUID.randomUUID().toString(),
                            name = defaultLabelForUrl(normUrl),
                            baseUrl = normUrl,
                            extraHeaders = headers,
                            legacyToken = token,
                            updatedAt = nowMillis,
                        )
                    }
                    byUrl[normUrl] = merged
                    if (activeUrl == null) {
                        activeUrl = normUrl
                    }
                }
            } catch (_: Exception) {
                // Ignore corrupt legacy state JSON
            }
        }

        val profiles = byUrl.values.toList()
        if (profiles.isEmpty() && !biometric && keepAlive) return null

        val activeId = activeUrl?.let { url -> profiles.firstOrNull { it.baseUrl == url }?.id }
            ?: profiles.firstOrNull()?.id

        return AndroidShellState(
            activeProfileId = activeId,
            profiles = profiles,
            biometricLockEnabled = biometric,
            backgroundKeepAliveEnabled = keepAlive,
        )
    }

    fun defaultLabelForUrl(baseUrl: String): String {
        return try {
            URI(baseUrl).host?.takeIf { it.isNotBlank() } ?: baseUrl
        } catch (_: Exception) {
            baseUrl
        }
    }

    private fun decodeHeadersObject(obj: JSONObject?): Map<String, String> {
        if (obj == null) return emptyMap()
        val raw = linkedMapOf<String, String>()
        val keys = obj.keys()
        while (keys.hasNext()) {
            val k = keys.next()
            val v = obj.optString(k, "")
            if (k.isNotBlank()) raw[k] = v
        }
        return UrlNormalizer.sanitizeHeadersMap(raw)
    }
}
