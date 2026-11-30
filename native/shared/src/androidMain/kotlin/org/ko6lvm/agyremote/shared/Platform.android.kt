package org.ko6lvm.agyremote.shared

import android.content.Context
import android.os.Build
import io.ktor.client.HttpClient
import io.ktor.client.HttpClientConfig
import io.ktor.client.engine.okhttp.OkHttp
import org.ko6lvm.agyremote.shared.model.PersistedHostState
import org.ko6lvm.agyremote.shared.net.AgyJson

object AndroidAppContext {
    @Volatile
    var context: Context? = null
}

actual fun createPlatformHttpClient(block: HttpClientConfig<*>.() -> Unit): HttpClient =
    HttpClient(OkHttp, block)

actual fun platformUserAgent(): String =
    "AgyRemote-Android/0.1.0 (Android ${Build.VERSION.RELEASE}; ${Build.MODEL})"

actual fun defaultDeviceName(): String {
    val model = Build.MODEL?.trim().orEmpty()
    return if (model.isNotEmpty()) model else "Android Device"
}

private class AndroidHostStateStorage : HostStateStorage {
    private val prefsName = "agyremote_host_state"
    private val keyState = "state_json"

    private fun prefs() =
        AndroidAppContext.context?.getSharedPreferences(prefsName, Context.MODE_PRIVATE)

    override fun load(): PersistedHostState? {
        val raw = prefs()?.getString(keyState, null) ?: return null
        return runCatching {
            AgyJson.decodeFromString<PersistedHostState>(raw)
        }.getOrNull()
    }

    override fun save(state: PersistedHostState) {
        val json = AgyJson.encodeToString(PersistedHostState.serializer(), state)
        prefs()?.edit()?.putString(keyState, json)?.apply()
    }

    override fun clear() {
        prefs()?.edit()?.remove(keyState)?.apply()
    }
}

actual fun createDefaultHostStorage(): HostStateStorage = AndroidHostStateStorage()
