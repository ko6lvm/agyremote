package org.ko6lvm.agyremote.shared

import io.ktor.client.HttpClient
import io.ktor.client.HttpClientConfig
import org.ko6lvm.agyremote.shared.model.PersistedHostState

expect fun createPlatformHttpClient(block: HttpClientConfig<*>.() -> Unit): HttpClient

expect fun platformUserAgent(): String

expect fun defaultDeviceName(): String

interface HostStateStorage {
    fun load(): PersistedHostState?
    fun save(state: PersistedHostState)
    fun clear()
}

expect fun createDefaultHostStorage(): HostStateStorage
