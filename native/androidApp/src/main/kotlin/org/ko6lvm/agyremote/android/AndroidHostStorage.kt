package org.ko6lvm.agyremote.android

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import org.json.JSONObject
import org.ko6lvm.agyremote.core.AndroidShellState
import org.ko6lvm.agyremote.core.HostProfile
import org.ko6lvm.agyremote.core.HostProfileCodec
import org.ko6lvm.agyremote.core.UrlNormalizer
import java.security.KeyStore
import java.util.UUID
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

data class LoadErrorInfo(
    val url: String,
    val errorCode: Int,
    val errorDescription: String,
)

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

class AndroidHostStorage(context: Context) {
    private val appContext = context.applicationContext
    private val prefs = appContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    @Synchronized
    fun load(): AndroidShellState {
        val rawV2 = prefs.getString(KEY_SHELL_V2, null)
        if (!rawV2.isNullOrBlank()) {
            val decrypted = AndroidKeystoreCrypto.decrypt(rawV2)
            HostProfileCodec.decodeShellStateJson(decrypted)?.let { return it }
        }

        val legacyStateRaw = prefs.getString(KEY_LEGACY_STATE, null)
        val legacyPrefsRaw = prefs.getString(KEY_LEGACY_PREFS, null)
        val legacyState = legacyStateRaw?.let { AndroidKeystoreCrypto.decrypt(it) }?.takeIf { it.isNotBlank() }
        val legacyPrefs = legacyPrefsRaw?.let { AndroidKeystoreCrypto.decrypt(it) }?.takeIf { it.isNotBlank() }
        val migrated = HostProfileCodec.migrateFromLegacyV05State(legacyState, legacyPrefs)
        if (migrated != null) {
            save(migrated)
            return migrated
        }
        return AndroidShellState()
    }

    @Synchronized
    fun save(state: AndroidShellState) {
        val encoded = HostProfileCodec.encodeShellStateJson(state)
        val encrypted = AndroidKeystoreCrypto.encrypt(encoded)
        prefs.edit().putString(KEY_SHELL_V2, encrypted).apply()
    }

    @Synchronized
    fun upsertProfile(
        id: String?,
        name: String?,
        rawUrl: String,
        headersText: String,
        setActive: Boolean = true,
    ): Pair<AndroidShellState, HostProfile> {
        val current = load()
        val normalizedUrl = UrlNormalizer.normalizeBaseUrl(rawUrl)
        val parsedHeaders = UrlNormalizer.parseCustomHeaders(headersText)
        val targetId = id?.takeIf { it.isNotBlank() }
        val existingById = targetId?.let { tid -> current.profiles.firstOrNull { it.id == tid } }
        val existing = existingById ?: current.profiles.firstOrNull { it.baseUrl == normalizedUrl }

        val cleanName = name?.trim().orEmpty()
            .ifBlank { existing?.name.orEmpty() }
            .ifBlank { HostProfileCodec.defaultLabelForUrl(normalizedUrl) }

        val profileId = existing?.id ?: targetId ?: UUID.randomUUID().toString()
        val savedProfile = HostProfile(
            id = profileId,
            name = cleanName,
            baseUrl = normalizedUrl,
            extraHeaders = parsedHeaders,
            legacyToken = existing?.legacyToken.orEmpty(),
            updatedAt = System.currentTimeMillis(),
        )

        val remaining = current.profiles.filter { it.id != profileId }
        val nextProfiles = listOf(savedProfile) + remaining
        val nextState = current.copy(
            activeProfileId = if (setActive) savedProfile.id else current.activeProfileId ?: savedProfile.id,
            profiles = nextProfiles,
        )
        save(nextState)
        return nextState to savedProfile
    }

    @Synchronized
    fun deleteProfile(id: String): AndroidShellState {
        val current = load()
        val nextProfiles = current.profiles.filter { it.id != id }
        val nextActive = if (current.activeProfileId == id) {
            nextProfiles.firstOrNull()?.id
        } else {
            current.activeProfileId
        }
        val nextState = current.copy(activeProfileId = nextActive, profiles = nextProfiles)
        save(nextState)
        return nextState
    }

    @Synchronized
    fun setActiveProfile(id: String): Pair<AndroidShellState, HostProfile?> {
        val current = load()
        val match = current.profiles.firstOrNull { it.id == id } ?: return current to null
        val nextState = current.copy(activeProfileId = match.id)
        save(nextState)
        return nextState to match
    }

    @Synchronized
    fun setBiometricEnabled(enabled: Boolean): AndroidShellState {
        val current = load()
        val next = current.copy(biometricLockEnabled = enabled)
        save(next)
        return next
    }

    @Synchronized
    fun setKeepAliveEnabled(enabled: Boolean): AndroidShellState {
        val current = load()
        val next = current.copy(backgroundKeepAliveEnabled = enabled)
        save(next)
        return next
    }

    fun toUiJson(
        appVersion: String,
        biometricAvailable: Boolean,
        lastLoadError: LoadErrorInfo?,
    ): String {
        val state = load()
        val root = JSONObject()
        root.put("appVersion", appVersion)
        root.put("activeProfileId", state.activeProfileId ?: JSONObject.NULL)
        root.put("biometricLockEnabled", state.biometricLockEnabled)
        root.put("backgroundKeepAliveEnabled", state.backgroundKeepAliveEnabled)
        root.put("biometricAvailable", biometricAvailable)

        val arr = org.json.JSONArray()
        for (p in state.profiles) {
            val item = JSONObject()
            item.put("id", p.id)
            item.put("name", p.name)
            item.put("url", p.baseUrl)
            item.put("headersText", UrlNormalizer.formatCustomHeaders(p.extraHeaders))
            item.put("headerCount", p.extraHeaders.size)
            item.put("updatedAt", p.updatedAt)
            arr.put(item)
        }
        root.put("profiles", arr)

        if (lastLoadError != null) {
            val errObj = JSONObject()
            errObj.put("url", lastLoadError.url)
            errObj.put("errorCode", lastLoadError.errorCode)
            errObj.put("errorDescription", lastLoadError.errorDescription)
            root.put("lastLoadError", errObj)
        } else {
            root.put("lastLoadError", JSONObject.NULL)
        }
        return root.toString()
    }

    companion object {
        private const val PREFS_NAME = "agyremote_host_state"
        private const val KEY_SHELL_V2 = "shell_state_v2"
        private const val KEY_LEGACY_STATE = "state_json"
        private const val KEY_LEGACY_PREFS = "prefs_json"
    }
}
