package org.ko6lvm.agyremote.shared.net

import io.ktor.client.HttpClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.client.plugins.contentnegotiation.ContentNegotiation
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.headersOf
import io.ktor.serialization.kotlinx.json.json
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertTrue

class AgyApiClientTest {
    private fun createMockClient(
        handler: suspend (io.ktor.client.request.HttpRequestData) -> Pair<HttpStatusCode, String>,
    ): HttpClient {
        val engine = MockEngine { req ->
            val (status, body) = handler(req)
            respond(
                content = body,
                status = status,
                headers = headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString()),
            )
        }
        return HttpClient(engine) {
            install(ContentNegotiation) {
                json(AgyJson)
            }
        }
    }

    @Test
    fun loginStoresBearerTokenAndSendsAuthorizationHeader() = runTest {
        var sawAuthHeader: String? = null
        val http = createMockClient { req ->
            when (req.url.encodedPath) {
                "/api/login" -> Pair(
                    HttpStatusCode.OK,
                    """{"ok":true,"token":"abc.9999999999.sig","sid":"abc","expiresAt":9999999999,"authType":"bearer"}""",
                )
                "/api/bootstrap" -> {
                    sawAuthHeader = req.headers[HttpHeaders.Authorization]
                    Pair(
                        HttpStatusCode.OK,
                        """{"version":"0.3.9","server":{"version":"0.3.9","startedAt":"2026-11-29T00:00:00Z","pid":42},"sessions":[{"sessionId":"s1","title":"Hello","projectName":"agyremote","provider":"agy"}]}""",
                    )
                }
                else -> Pair(HttpStatusCode.NotFound, """{"error":"Not found"}""")
            }
        }

        val client = AgyApiClient(baseUrl = "agy.ko6lvm.org", httpClient = http)
        assertEquals("https://agy.ko6lvm.org", client.baseUrl)

        val login = client.login(password = "secret", deviceName = "Pixel")
        assertTrue(login.ok)
        assertEquals("abc.9999999999.sig", client.bearerToken)

        val boot = client.bootstrap()
        assertEquals("Bearer abc.9999999999.sig", sawAuthHeader)
        assertEquals("0.3.9", boot.server?.version)
        assertEquals(1, boot.sessions.size)
        assertEquals("Hello", boot.sessions.first().displayTitle)
    }

    @Test
    fun apiErrorSurfacesServerMessage() = runTest {
        val http = createMockClient {
            Pair(HttpStatusCode.Unauthorized, """{"error":"Invalid password"}""")
        }
        val client = AgyApiClient(baseUrl = "https://agy.ko6lvm.org", httpClient = http)
        val err = assertFailsWith<AgyApiException> {
            client.login(password = "wrong", deviceName = "Pixel")
        }
        assertEquals(401, err.statusCode)
        assertEquals("Invalid password", err.message)
    }
}
