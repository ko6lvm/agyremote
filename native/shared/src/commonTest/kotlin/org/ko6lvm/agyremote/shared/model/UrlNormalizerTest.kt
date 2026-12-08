package org.ko6lvm.agyremote.shared.model

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith

class UrlNormalizerTest {
    @Test
    fun normalizesBareDomainToHttps() {
        assertEquals("https://agy.ko6lvm.org", UrlNormalizer.normalizeBaseUrl("agy.ko6lvm.org"))
        assertEquals("https://agy.ko6lvm.org", UrlNormalizer.normalizeBaseUrl("  agy.ko6lvm.org/  "))
        assertEquals("https://agy.ko6lvm.org", UrlNormalizer.normalizeBaseUrl("https://agy.ko6lvm.org///"))
    }

    @Test
    fun preservesExplicitHttpAndLocalhostDefaults() {
        assertEquals("http://127.0.0.1:5003", UrlNormalizer.normalizeBaseUrl("127.0.0.1:5003"))
        assertEquals("http://localhost:5003", UrlNormalizer.normalizeBaseUrl("localhost:5003/"))
        assertEquals("http://100.64.0.5:5003", UrlNormalizer.normalizeBaseUrl("http://100.64.0.5:5003/"))
    }

    @Test
    fun derivesWebSocketUrls() {
        assertEquals("wss://agy.ko6lvm.org/ws/acp", UrlNormalizer.toWebSocketUrl("agy.ko6lvm.org", "/ws/acp"))
        assertEquals("ws://127.0.0.1:5003/ws/terminal", UrlNormalizer.toWebSocketUrl("127.0.0.1:5003", "ws/terminal"))
    }

    @Test
    fun rejectsBlankOrMalformedUrls() {
        assertFailsWith<IllegalArgumentException> { UrlNormalizer.normalizeBaseUrl("   ") }
        assertFailsWith<IllegalArgumentException> { UrlNormalizer.normalizeBaseUrl("agy .ko6lvm.org") }
    }
}
