package org.ko6lvm.agyremote.shared.net

import io.ktor.client.HttpClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.client.plugins.contentnegotiation.ContentNegotiation
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpMethod
import io.ktor.http.HttpStatusCode
import io.ktor.http.headersOf
import io.ktor.serialization.kotlinx.json.json
import kotlinx.coroutines.test.runTest
import org.ko6lvm.agyremote.shared.model.HandoffPreviewRequest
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

    @Test
    fun phase2AndPhase4EndpointsUseExactBackendPathsAndParams() = runTest {
        val seenCalls = mutableListOf<String>()
        val http = createMockClient { req ->
            seenCalls.add("${req.method.value} ${req.url.encodedPath}?${req.url.encodedQuery}")
            when (req.url.encodedPath) {
                "/api/sessions/s1/history" -> Pair(
                    HttpStatusCode.OK,
                    """{"sessionId":"s1","hasMore":true,"startIndex":10,"nextBefore":10,"messages":[{"id":"m1","role":"assistant","blocks":[{"type":"prose","markdown":"Hello **world**"}]}]}""",
                )
                "/api/sessions/s1/meta" -> {
                    assertEquals(HttpMethod.Patch, req.method)
                    Pair(HttpStatusCode.OK, """{"ok":true}""")
                }
                "/api/sessions/s1/handoff/preview" -> Pair(
                    HttpStatusCode.OK,
                    """{"markdown":"# Handoff","stats":{"estTokens":512,"includedTurns":4},"fromProvider":"agy","toProvider":"opencode"}""",
                )
                "/api/workspace/environment" -> {
                    // Explicit empty cwd must be preserved for Unassigned isolation
                    assertTrue(req.url.parameters.contains("cwd"))
                    assertEquals("", req.url.parameters["cwd"])
                    Pair(HttpStatusCode.OK, """{"provider":"agy","environment":[["Project","Unassigned"],["Workspace","None"]]}""")
                }
                "/api/workspace/changes" -> Pair(
                    HttpStatusCode.OK,
                    """{"isGitRepo":true,"branch":"beta","files":[{"id":"a.kt","name":"a.kt","addCount":3,"delCount":1,"lines":[{"kind":"add","newLn":1,"sig":"+","text":"val x = 1"}]}]}""",
                )
                "/api/quota/sync" -> Pair(
                    HttpStatusCode.OK,
                    """{"available":true,"buckets":[{"id":"gemini-5h","label":"Gemini 5h","remainingPct":88,"resetLabel":"Resets in 3h","burnLabel":"$0.40 burned"}]}""",
                )
                "/api/sessions/s1/swarm" -> Pair(
                    HttpStatusCode.OK,
                    """{"available":true,"title":"Review","members":[{"name":"coordinator","status":"working"}],"messages":[{"seq":1,"agent":"coordinator","text":"@worker-1 check","mentions":["worker-1"]}]}""",
                )
                "/api/browser/listeners" -> Pair(
                    HttpStatusCode.OK,
                    """{"listeners":[{"port":5173,"url":"http://127.0.0.1:5173","proxyUrl":"/api/proxy/5173/","label":"Vite dev (:5173)"}]}""",
                )
                else -> Pair(HttpStatusCode.NotFound, """{"error":"unexpected ${req.url.encodedPath}"}""")
            }
        }

        val client = AgyApiClient(baseUrl = "https://agy.ko6lvm.org", bearerToken = "tok", httpClient = http)
        val hist = client.getHistory(sessionId = "s1", before = 20)
        assertTrue(hist.hasMore)
        assertEquals(10, hist.nextBefore)
        assertEquals("Hello **world**", hist.messages.first().blocks.first().proseContent)

        client.patchSessionMeta(sessionId = "s1", title = "Renamed")
        val preview = client.handoffPreview("s1", HandoffPreviewRequest(targetProvider = "opencode"))
        assertEquals("# Handoff", preview.markdown)
        assertEquals(512, preview.stats?.estTokens)

        val env = client.getEnvironment(sessionId = "s1", cwd = "", provider = "agy")
        assertEquals(2, env.environment.size)

        val changes = client.getChanges(cwd = "/tmp/repo")
        assertEquals("beta", changes.branch)
        assertEquals(1, changes.files.size)

        val quota = client.syncQuota()
        assertEquals(88, quota.buckets.first().remainingPct)

        val swarm = client.getSwarm("s1", "agy")
        assertTrue(swarm.available)
        assertEquals("worker-1", swarm.messages.first().mentions.first())

        val listeners = client.getBrowserListeners()
        assertEquals(5173, listeners.listeners.first().port)
    }
}
