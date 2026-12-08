package org.ko6lvm.agyremote.shared.net

import io.ktor.client.HttpClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.client.plugins.contentnegotiation.ContentNegotiation
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpMethod
import io.ktor.http.HttpStatusCode
import io.ktor.http.content.TextContent
import io.ktor.http.headersOf
import io.ktor.serialization.kotlinx.json.json
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.ko6lvm.agyremote.shared.model.CreatePairCodeRequest
import org.ko6lvm.agyremote.shared.model.CreateProjectRequest
import org.ko6lvm.agyremote.shared.model.DeleteProjectRequest
import org.ko6lvm.agyremote.shared.model.HandoffPreviewRequest
import org.ko6lvm.agyremote.shared.model.MergeProjectsRequest
import org.ko6lvm.agyremote.shared.model.ModelState
import org.ko6lvm.agyremote.shared.model.OrchestratorSpec
import org.ko6lvm.agyremote.shared.model.OrchestratorState
import org.ko6lvm.agyremote.shared.model.PendingSwitchPayload
import org.ko6lvm.agyremote.shared.model.PromptAttachment
import org.ko6lvm.agyremote.shared.model.StorageCleanupRequest
import org.ko6lvm.agyremote.shared.model.StorageCompactRequest
import org.ko6lvm.agyremote.shared.model.UpdateNodeRequest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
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
        var sawMultiNodeHeader: String? = null
        val http = createMockClient { req ->
            when (req.url.encodedPath) {
                "/api/login" -> Pair(
                    HttpStatusCode.OK,
                    """{"ok":true,"token":"abc.9999999999.sig","sid":"abc","expiresAt":9999999999,"authType":"bearer"}""",
                )
                "/api/bootstrap" -> {
                    sawAuthHeader = req.headers[HttpHeaders.Authorization]
                    sawMultiNodeHeader = req.headers["X-AgyRemote-MultiNode"]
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
        assertEquals("1", sawMultiNodeHeader)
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
                "/api/workspace/raw" -> {
                    assertEquals("img.png", req.url.parameters["path"])
                    Pair(HttpStatusCode.OK, "PNGDATA")
                }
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

        val rawBytes = client.getWorkspaceRawBytes(cwd = "/tmp/repo", sessionId = "s1", relPath = "img.png")
        assertEquals("PNGDATA", rawBytes.decodeToString())
    }

    @Test
    fun phase5UsageAndSettingsEndpointsParseCorrectly() = runTest {
        val http = createMockClient { req ->
            when (req.url.encodedPath) {
                "/api/usage/overview" -> Pair(
                    HttpStatusCode.OK,
                    """{"windows":{"24h":{"since":"24h","calls":12,"chats_total":3,"total_tokens":45000,"total_cost_usd":1.25,"total_cost_excl_cache_usd":1.10}}}""",
                )
                "/api/usage" -> Pair(
                    HttpStatusCode.OK,
                    """{"summary":{"chats_total":3,"calls":12,"total_tokens":45000,"gemini_cost_usd":0.80,"claude_cost_usd":0.45,"total_cost_usd":1.25,"cache_hit_ratio":0.62},"chats":[{"cid":"c1","title":"Build KMP","project_name":"agyremote","calls_in_window":5,"total_tokens":20000,"total_cost":0.75}],"models":[{"model":"gemini-4-neon","calls":5,"total_tokens":20000,"cost_usd":0.75}],"buckets":[{"index":0,"label":"10:00","gemini_cost":0.5,"claude_cost":0.25,"calls":4}]}""",
                )
                "/api/settings" -> Pair(
                    HttpStatusCode.OK,
                    """{"defaultCwd":"/home/user/Projects","defaultCwdDisplay":"~/Projects","sandbox":true,"opencodeEnabled":true,"allowlist":["git status","npm test"]}""",
                )
                "/api/workspaces" -> Pair(
                    HttpStatusCode.Created,
                    """{"ok":true,"workspace":{"path":"/home/user/Projects/demo","name":"demo"},"workspaces":[{"path":"/home/user/Projects/demo","name":"demo"}]}""",
                )
                else -> Pair(HttpStatusCode.NotFound, """{"error":"unexpected"}""")
            }
        }

        val client = AgyApiClient(baseUrl = "https://agy.ko6lvm.org", bearerToken = "tok", httpClient = http)
        val ov = client.getUsageOverview()
        assertEquals(1.25, ov.windows["24h"]?.totalCostUsd)

        val u = client.getUsage(since = "24h")
        assertEquals(3, u.summary.chatsTotal)
        assertEquals("Build KMP", u.chats.first().title)
        assertEquals(0.75, u.buckets.first().totalCost)

        val cfg = client.getSettings()
        assertTrue(cfg.sandbox)
        assertEquals(2, cfg.allowlist.size)

        val ws = client.createWorkspace("~/Projects", "demo", true)
        assertTrue(ws.ok)
        assertEquals("demo", ws.workspace?.name)
    }

    @Test
    fun coercesExplicitJsonNullsOnNumericAndStringFields() = runTest {
        val http = createMockClient {
            Pair(
                HttpStatusCode.OK,
                """{"sessionId":"s1","cwd":null,"title":null,"provider":"agy","hasMore":false,"remainingTurns":0,"totalTurns":null,"busy":false,"busyStartedAt":null,"usage":null,"liveChecklist":null,"modelState":null,"totalMessages":null,"messages":[{"id":"m1","role":"assistant","text":null,"durationMs":null,"blocks":[{"type":"prose","markdown":"OK","addCount":null,"delCount":null}]}]}""",
            )
        }
        val client = AgyApiClient(baseUrl = "https://agy.ko6lvm.org", bearerToken = "tok", httpClient = http)
        val hist = client.getHistory(sessionId = "s1")
        assertEquals("s1", hist.sessionId)
        assertEquals(null, hist.totalTurns)
        assertEquals("", hist.cwd)
        assertEquals("OK", hist.messages.first().blocks.first().proseContent)
    }

    @Test
    fun passA_serializesExactServerContractsForAttachmentsModelStateAndPendingSwitch() = runTest {
        val capturedBodies = mutableMapOf<String, JsonObject>()
        val http = createMockClient { req ->
            val rawBody = (req.body as? TextContent)?.text
            if (!rawBody.isNullOrBlank()) {
                capturedBodies[req.url.encodedPath] = AgyJson.decodeFromString<JsonObject>(rawBody)
            }
            when (req.url.encodedPath) {
                "/api/sessions/s1/prompt" -> Pair(HttpStatusCode.Accepted, """{"ok":true}""")
                "/api/sessions/s1/model-state" -> Pair(
                    HttpStatusCode.OK,
                    """{"modelState":{"kind":"orchestrator","model":"orchestrator","effort":null,"userMode":"normal","orchestrator":{"planner":{"model":"gemini-4-neon","effort":"xhigh"},"executor":{"model":"gemini-4-hydrogen","effort":"high"},"phase":"plan"}},"configOptions":[]}""",
                )
                "/api/sessions/s1/resume", "/api/sessions/s1/load" -> Pair(
                    HttpStatusCode.OK,
                    """{"sessionId":"s1","provider":"agy","messages":[]}""",
                )
                else -> Pair(HttpStatusCode.NotFound, """{"error":"unexpected ${req.url.encodedPath}"}""")
            }
        }

        val client = AgyApiClient(baseUrl = "https://agy.ko6lvm.org", bearerToken = "tok", httpClient = http)

        client.sendPrompt(
            sessionId = "s1",
            text = "Check this",
            attachments = listOf(
                PromptAttachment(kind = "image", name = "shot.png", mimeType = "image/png", data = "iVBORw==", size = 4),
                PromptAttachment(kind = "file", name = "note.md", mimeType = "text/plain", path = "file:///upload/note.md", text = "hello", size = 5),
            ),
            pendingSwitch = PendingSwitchPayload(
                targetProvider = "opencode",
                model = "anthropic/claude-sonnet-4",
                effort = "high",
                toModelLabel = "Claude Sonnet 4",
                mode = "deep",
                artifactNames = listOf("implementation_plan.md"),
                handoffMarkdown = "# Custom Handoff Brief",
            ),
        )

        val promptBody = capturedBodies["/api/sessions/s1/prompt"]!!
        val atts = promptBody["attachments"]!!.jsonArray
        assertEquals("image", atts[0].jsonObject["kind"]!!.jsonPrimitive.content)
        assertEquals("iVBORw==", atts[0].jsonObject["data"]!!.jsonPrimitive.content)
        assertEquals("file", atts[1].jsonObject["kind"]!!.jsonPrimitive.content)
        assertEquals("file:///upload/note.md", atts[1].jsonObject["path"]!!.jsonPrimitive.content)
        assertEquals("hello", atts[1].jsonObject["text"]!!.jsonPrimitive.content)

        val sw = promptBody["pendingSwitch"]!!.jsonObject
        assertEquals("opencode", sw["targetProvider"]!!.jsonPrimitive.content)
        assertEquals("anthropic/claude-sonnet-4", sw["model"]!!.jsonPrimitive.content)
        assertEquals("high", sw["effort"]!!.jsonPrimitive.content)
        assertEquals("deep", sw["mode"]!!.jsonPrimitive.content)
        assertEquals("# Custom Handoff Brief", sw["handoffMarkdown"]!!.jsonPrimitive.content)

        val msResp = client.setModelState(
            sessionId = "s1",
            modelState = ModelState(
                kind = "orchestrator",
                model = "orchestrator",
                userMode = "normal",
                orchestrator = OrchestratorState(
                    planner = OrchestratorSpec("gemini-4-neon", "xhigh"),
                    executor = OrchestratorSpec("gemini-4-hydrogen", "high"),
                    phase = "plan",
                ),
            ),
            provider = "agy",
        )
        val msBody = capturedBodies["/api/sessions/s1/model-state"]!!
        assertEquals("orchestrator", msBody["kind"]!!.jsonPrimitive.content)
        assertEquals("orchestrator", msBody["model"]!!.jsonPrimitive.content)
        assertEquals("normal", msBody["userMode"]!!.jsonPrimitive.content)
        assertEquals("gemini-4-neon", msBody["orchestrator"]!!.jsonObject["planner"]!!.jsonObject["model"]!!.jsonPrimitive.content)
        assertTrue(msResp.modelState?.isOrchestrator == true)
        assertEquals("plan", msResp.modelState.effectivePhase)

        assertEquals("s1", client.resumeSession("s1", cwd = "/tmp").sessionId)
        assertEquals("s1", client.loadSession("s1", cwd = "/tmp", provider = "opencode").sessionId)
    }

    @Test
    fun passA_parsesRealAskQuestionSchemaAndStitchedNullArraysAndHandoffCost() = runTest {
        val http = createMockClient { req ->
            when (req.url.encodedPath) {
                "/api/sessions/s1/history" -> Pair(
                    HttpStatusCode.OK,
                    """{"sessionId":"s1","provider":"agy","pendingPermissions":[null],"pendingQuestions":[null,{"requestId":"q-9","sessionId":"s1","isElicitation":true,"message":"Confirm deploy","questions":[{"key":"env","otherKey":"env_other","prompt":"Target env?","multiSelect":false,"allowOther":true,"fieldType":"single","options":[{"value":"prod","label":"Production"},{"value":"stage","label":"Staging"}]},{"key":"dry_run","prompt":"Dry run?","fieldType":"boolean","options":[]}]}],"messages":[]}""",
                )
                "/api/sessions/s1/handoff/preview" -> Pair(
                    HttpStatusCode.OK,
                    """{"markdown":"# Brief","stats":{"estTokens":1200,"includedTurns":3},"costEstimate":{"estCostUsd":0.0042,"costKind":"estimated_api"},"artifacts":[{"name":"implementation_plan.md","bytes":2048,"defaultSelected":true}],"selectedArtifactNames":["implementation_plan.md"]}""",
                )
                else -> Pair(HttpStatusCode.NotFound, """{"error":"unexpected"}""")
            }
        }
        val client = AgyApiClient(baseUrl = "https://agy.ko6lvm.org", bearerToken = "tok", httpClient = http)

        val hist = client.getHistory("s1")
        assertEquals(0, hist.pendingPermissions.size)
        assertEquals(1, hist.pendingQuestions.size)
        val q0 = hist.pendingQuestions.first().questions[0]
        assertEquals("env", q0.effectiveKey)
        assertEquals("env_other", q0.effectiveOtherKey)
        assertTrue(q0.allowOther)
        assertEquals("prod", q0.options[0].value)
        assertEquals("Production", q0.options[0].displayLabel)
        assertEquals("boolean", hist.pendingQuestions.first().questions[1].fieldType)

        val prev = client.handoffPreview("s1", HandoffPreviewRequest(targetProvider = "agy", mode = "deep"))
        assertEquals(2048, prev.artifacts.first().bytes)
        assertEquals("~\$0.0042 est.", prev.costEstimate?.displayLabel)
    }

    @Test
    fun phase1_multiNodeRoutingProjectsStorageForkAndOfflineErrors() = runTest {
        val seen = mutableListOf<String>()
        val http = createMockClient { req ->
            seen.add("${req.method.value} ${req.url.encodedPath}?${req.url.encodedQuery}")
            when {
                req.url.encodedPath == "/api/nodes" && req.method == HttpMethod.Get -> Pair(
                    HttpStatusCode.OK,
                    """{"localLabel":"Workstation","nodes":[{"nodeId":"win-1","label":"Windows Rig","online":true,"appVersion":"0.4.4","capabilities":{"terminalMux":true,"lockMachineConfig":true}}],"customizationsSummary":{"enabled":true,"counts":{"ruleFiles":2,"skills":3}}}""",
                )
                req.url.encodedPath == "/api/nodes/pair-code" -> Pair(
                    HttpStatusCode.Created,
                    """{"code":"PAIR-123","nodeId":"win-2","label":"Laptop","hubUrl":"https://agy.ko6lvm.org","expiresAt":"2026-12-08T00:00:00Z"}""",
                )
                req.url.encodedPath == "/api/nodes/win-1" && req.method == HttpMethod.Patch -> Pair(
                    HttpStatusCode.OK,
                    """{"ok":true}""",
                )
                req.url.encodedPath == "/api/nodes/win-1/rotate" -> Pair(HttpStatusCode.OK, """{"ok":true}""")
                req.url.encodedPath == "/api/nodes/win-1" && req.method == HttpMethod.Delete -> {
                    assertEquals("1", req.url.parameters["preserveUsage"])
                    Pair(HttpStatusCode.OK, """{"ok":true,"preserveUsage":true}""")
                }
                req.url.encodedPath == "/api/nodes/win-1/acp/restart" -> Pair(HttpStatusCode.Accepted, """{"ok":true}""")
                req.url.encodedPath == "/api/nodes/win-1/update" -> Pair(HttpStatusCode.Accepted, """{"ok":true}""")
                req.url.encodedPath == "/api/nodes/sync-customizations" -> Pair(HttpStatusCode.Accepted, """{"ok":true}""")
                req.url.encodedPath == "/api/fs/browse" -> {
                    assertEquals("win-1", req.url.parameters["nodeId"])
                    Pair(
                        HttpStatusCode.OK,
                        """{"currentPath":"C:\\Users\\ryan","displayPath":"~","parentPath":"C:\\Users","dirs":[{"name":"Projects","path":"C:\\Users\\ryan\\Projects","label":"~/Projects","hasGit":true}]}""",
                    )
                }
                req.url.encodedPath == "/api/projects" && req.method == HttpMethod.Get -> {
                    assertEquals("1", req.url.parameters["includeHidden"])
                    Pair(
                        HttpStatusCode.OK,
                        """{"projects":[{"id":"p-old","name":"Old Proj","hidden":true,"deletedOnDiskAt":"2026-12-01T00:00:00Z"}]}""",
                    )
                }
                req.url.encodedPath == "/api/projects" && req.method == HttpMethod.Post -> Pair(HttpStatusCode.Created, """{"ok":true}""")
                req.url.encodedPath == "/api/projects/p1" && req.method == HttpMethod.Patch -> Pair(HttpStatusCode.OK, """{"ok":true}""")
                req.url.encodedPath == "/api/projects/merge" -> Pair(HttpStatusCode.OK, """{"ok":true}""")
                req.url.encodedPath == "/api/projects/p2" && req.method == HttpMethod.Delete -> Pair(HttpStatusCode.OK, """{"ok":true}""")
                req.url.encodedPath == "/api/storage/stats" -> Pair(
                    HttpStatusCode.OK,
                    """{"conversations":{"count":10,"bytes":4096},"ledger":{"transcripts":10,"steps":40,"deletedTranscripts":2}}""",
                )
                req.url.encodedPath == "/api/storage/cleanup" -> Pair(HttpStatusCode.OK, """{"dryRun":true}""")
                req.url.encodedPath == "/api/storage/compact" -> Pair(HttpStatusCode.OK, """{"dryRun":true}""")
                req.url.encodedPath == "/api/usage" -> {
                    assertEquals("win-1", req.url.parameters["device"])
                    Pair(HttpStatusCode.OK, """{"summary":{"chats_total":1},"chats":[],"models":[],"buckets":[]}""")
                }
                req.url.encodedPath == "/api/usage/snapshot" -> Pair(HttpStatusCode.OK, """{"ok":true}""")
                req.url.encodedPath == "/api/usage/ledger" && req.method == HttpMethod.Delete -> {
                    assertEquals("1", req.url.parameters["confirm"])
                    assertEquals("win-1", req.url.parameters["nodeId"])
                    Pair(HttpStatusCode.OK, """{"ok":true}""")
                }
                req.url.encodedPath == "/api/sessions/s1/fork" -> {
                    assertEquals("win-1", req.url.parameters["nodeId"])
                    Pair(HttpStatusCode.Created, """{"sessionId":"s-fork","title":"Fork of s1","provider":"agy","nodeId":"win-1","messages":[]}""")
                }
                req.url.encodedPath == "/api/sessions/s1/prompt" -> Pair(
                    HttpStatusCode.ServiceUnavailable,
                    """{"error":"Windows Rig is offline","offline":true,"nodeId":"win-1"}""",
                )
                else -> Pair(HttpStatusCode.NotFound, """{"error":"unexpected ${req.url.encodedPath}"}""")
            }
        }
        val client = AgyApiClient(baseUrl = "https://agy.ko6lvm.org", bearerToken = "tok", httpClient = http)

        val nodes = client.listNodes()
        assertEquals("Workstation", nodes.localLabel)
        assertEquals("win-1", nodes.nodes.first().id)
        assertTrue(nodes.nodes.first().capabilities.lockMachineConfig)
        assertFalse(nodes.nodes.first().capabilities.noTerminal)
        assertEquals(2, nodes.customizationsSummary?.counts?.ruleFiles)

        assertEquals("PAIR-123", client.createPairCode(CreatePairCodeRequest(label = "Laptop")).code)
        client.updateNode("win-1", UpdateNodeRequest(label = "Desk Rig"))
        client.rotateNodeToken("win-1")
        client.revokeNode("win-1", preserveUsage = true)
        client.restartNodeAcp("win-1")
        client.triggerNodeUpdate("win-1")
        client.syncCustomizationsNow("win-1")

        val projects = client.listProjects(includeHidden = true)
        assertEquals("p-old", projects.single().id)
        assertTrue(projects.single().hidden)
        assertEquals("2026-12-01T00:00:00Z", projects.single().deletedOnDiskAt)

        val browse = client.browseFs(path = "C:\\Users\\ryan", nodeId = "win-1")
        assertEquals("Projects", browse.dirs.first().name)
        client.createProject(CreateProjectRequest(mode = "existing", nodeId = "win-1", path = "C:\\Users\\ryan\\Projects"))
        client.patchProject("p1", "Renamed", nodeId = "win-1")
        client.mergeProjects(MergeProjectsRequest(sourceIds = listOf("p2"), targetId = "p1"))
        client.deleteProject("p2", DeleteProjectRequest(archiveChats = true), nodeId = "win-1")

        client.getStorageStats("win-1")
        client.runStorageCleanup(StorageCleanupRequest(dryRun = true, nodeId = "win-1"))
        client.compactStorage(StorageCompactRequest(dryRun = true))
        client.getUsage(device = "win-1")
        client.snapshotUsage()
        client.purgeDeletedUsage(nodeId = "win-1")

        val forked = client.forkSession("s1", cwd = "C:\\Users\\ryan\\Projects", provider = "agy", nodeId = "win-1", sourceTitle = "Main")
        assertEquals("s-fork", forked.sessionId)
        assertEquals("win-1", forked.nodeId)

        val offlineErr = assertFailsWith<AgyApiException> {
            client.sendPrompt("s1", "hello", nodeId = "win-1")
        }
        assertEquals(503, offlineErr.statusCode)
        assertTrue(offlineErr.offline)
        assertEquals("win-1", offlineErr.nodeId)
    }
}
