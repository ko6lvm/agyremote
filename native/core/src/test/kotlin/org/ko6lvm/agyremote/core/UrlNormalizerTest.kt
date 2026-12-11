package org.ko6lvm.agyremote.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class UrlNormalizerTest {
    @Test
    fun normalizesDomainsAndLoopbackHosts() {
        assertEquals("https://agy.example.com", UrlNormalizer.normalizeBaseUrl("agy.example.com/"))
        assertEquals("https://agy.example.com", UrlNormalizer.normalizeBaseUrl("HTTPS://AGY.EXAMPLE.COM:443/"))
        assertEquals("http://localhost:5003", UrlNormalizer.normalizeBaseUrl("localhost:5003/"))
        assertEquals("http://127.0.0.1:5003", UrlNormalizer.normalizeBaseUrl("127.0.0.1:5003"))
        assertEquals("https://agy.example/sub", UrlNormalizer.normalizeBaseUrl("https://agy.example/sub/#frag"))
    }

    @Test
    fun rejectsInvalidOrUnsafeUrls() {
        assertFailsWith<IllegalArgumentException> { UrlNormalizer.normalizeBaseUrl("") }
        assertFailsWith<IllegalArgumentException> { UrlNormalizer.normalizeBaseUrl("https://user:pass@agy.example") }
        assertFailsWith<IllegalArgumentException> { UrlNormalizer.normalizeBaseUrl("javascript:alert(1)") }
        assertFailsWith<IllegalArgumentException> { UrlNormalizer.normalizeBaseUrl("https://agy.example\r\nHost: evil") }
    }

    @Test
    fun buildsWebSocketUrlsAndMatchesOrigin() {
        assertEquals("wss://agy.example/ws/acp?nodes=1", UrlNormalizer.toWebSocketUrl("agy.example", "/ws/acp?nodes=1"))
        assertEquals("ws://127.0.0.1:5003/ws/acp", UrlNormalizer.toWebSocketUrl("http://127.0.0.1:5003", "ws/acp"))
        assertTrue(UrlNormalizer.isMatchingServerOrigin("https://agy.example/api/bootstrap", "https://agy.example:443"))
        assertTrue(UrlNormalizer.isMatchingServerOrigin("wss://AGY.EXAMPLE/ws/acp", "https://agy.example"))
        assertFalse(UrlNormalizer.isMatchingServerOrigin("https://evil.example/api", "https://agy.example"))
        assertFalse(UrlNormalizer.isMatchingServerOrigin("http://agy.example/api", "https://agy.example"))
        assertNull(UrlNormalizer.extractOriginHeader("not-a-url"))
        assertEquals("https://agy.example", UrlNormalizer.extractOriginHeader("https://agy.example:443/path"))
    }

    @Test
    fun parsesAndSanitizesCustomHeaders() {
        val parsed = UrlNormalizer.parseCustomHeaders(
            """
            # comment
            CF-Access-Client-Id: abc123
            CF-Access-Client-Secret: xyz:999
            """.trimIndent(),
        )
        assertEquals("abc123", parsed["CF-Access-Client-Id"])
        assertEquals("xyz:999", parsed["CF-Access-Client-Secret"])
        assertFailsWith<IllegalArgumentException> { UrlNormalizer.parseCustomHeaders("Host: evil.example") }
        assertFailsWith<IllegalArgumentException> { UrlNormalizer.parseCustomHeaders("Cookie: a=b") }
        assertFailsWith<IllegalArgumentException> { UrlNormalizer.parseCustomHeaders("Origin: https://evil") }
        assertFailsWith<IllegalArgumentException> { UrlNormalizer.parseCustomHeaders("Sec-WebSocket-Key: abc") }
        assertFailsWith<IllegalArgumentException> { UrlNormalizer.parseCustomHeaders("MalformedLineWithoutColon") }
    }
}
