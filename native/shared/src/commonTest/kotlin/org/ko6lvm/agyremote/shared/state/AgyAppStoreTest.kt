package org.ko6lvm.agyremote.shared.state

import io.ktor.client.HttpClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.client.plugins.contentnegotiation.ContentNegotiation
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.content.TextContent
import io.ktor.http.headersOf
import io.ktor.serialization.kotlinx.json.json
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import org.ko6lvm.agyremote.shared.BackgroundKeepAliveController
import org.ko6lvm.agyremote.shared.HostStateStorage
import org.ko6lvm.agyremote.shared.NativeNotificationEvent
import org.ko6lvm.agyremote.shared.PlatformNotifier
import org.ko6lvm.agyremote.shared.model.AcpStatus
import org.ko6lvm.agyremote.shared.model.ChecklistStep
import org.ko6lvm.agyremote.shared.model.LiveChecklist
import org.ko6lvm.agyremote.shared.model.NodeCapabilities
import org.ko6lvm.agyremote.shared.model.NormalizedBlock
import org.ko6lvm.agyremote.shared.model.PairCodeResponse
import org.ko6lvm.agyremote.shared.model.PermissionOption
import org.ko6lvm.agyremote.shared.model.PersistedAppPreferences
import org.ko6lvm.agyremote.shared.model.PersistedHostState
import org.ko6lvm.agyremote.shared.model.ProjectInfo
import org.ko6lvm.agyremote.shared.model.PromptAttachment
import org.ko6lvm.agyremote.shared.model.ProviderCatalogModel
import org.ko6lvm.agyremote.shared.model.ProviderCatalogResponse
import org.ko6lvm.agyremote.shared.model.SessionMetaUpdate
import org.ko6lvm.agyremote.shared.model.SessionSummary
import org.ko6lvm.agyremote.shared.model.StorageCleanupRequest
import org.ko6lvm.agyremote.shared.model.TerminalWsEvent
import org.ko6lvm.agyremote.shared.model.TurnMessage
import org.ko6lvm.agyremote.shared.model.TurnMetrics
import org.ko6lvm.agyremote.shared.model.WorkspaceEntry
import org.ko6lvm.agyremote.shared.model.WsEnvelope
import org.ko6lvm.agyremote.shared.model.buildNewChatChoices
import org.ko6lvm.agyremote.shared.model.isGenericSessionTitle
import org.ko6lvm.agyremote.shared.net.AcpSocketClient
import org.ko6lvm.agyremote.shared.net.AgyApiClient
import org.ko6lvm.agyremote.shared.net.AgyJson
import org.ko6lvm.agyremote.shared.net.TerminalSocketClient
import org.ko6lvm.agyremote.shared.ui.formatPairCommand
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

private class MemoryStorage : HostStateStorage {
    var saved: PersistedHostState? = null
    var prefs: PersistedAppPreferences = PersistedAppPreferences()
    override fun load(): PersistedHostState? = saved
    override fun save(state: PersistedHostState) { saved = state }
    override fun clear() { saved = null }
    override fun loadPreferences(): PersistedAppPreferences = prefs
    override fun savePreferences(prefs: PersistedAppPreferences) { this.prefs = prefs }
}

private class RecordingNotifier : PlatformNotifier {
    val events = mutableListOf<NativeNotificationEvent>()
    val cancelled = mutableListOf<String>()
    override fun notify(event: NativeNotificationEvent) { events.add(event) }
    override fun cancelNotification(requestId: String) { cancelled.add(requestId) }
}

private class RecordingKeepAlive : BackgroundKeepAliveController {
    var active: Boolean = false
    override fun setActive(active: Boolean, statusText: String) { this.active = active }
}

class AgyAppStoreTest {
    @Test
    fun groupsNonArchivedSessionsAndFiltersByProviderAndSearch() {
        val state = AgyAppState(
            sessions = listOf(
                SessionSummary(sessionId = "1", title = "Fix build", projectName = "agyremote", provider = "agy"),
                SessionSummary(sessionId = "2", title = "Audit API", projectName = "agyremote", provider = "opencode"),
                SessionSummary(sessionId = "3", title = "Old chat", projectName = "agyremote", provider = "agy", archived = true),
                SessionSummary(sessionId = "4", title = "Quick note", projectName = "", provider = "agy"),
            ),
        )
        assertEquals(3, state.filteredSessions.size)
        assertEquals(setOf("agyremote", "Unassigned"), state.groupedSessions.keys)
        assertEquals(1, state.copy(providerFilter = ProviderFilter.OpenCode).filteredSessions.size)
        assertEquals(4, state.copy(showArchived = true).filteredSessions.size)
        assertEquals(1, state.copy(sessionSearchQuery = "audit").filteredSessions.size)
    }

    @Test
    fun wsPermissionAndQuestionEventsUpdateStateAndNotify() {
        val scope = TestScope(StandardTestDispatcher())
        val notifier = RecordingNotifier()
        val store = AgyAppStore(
            storage = MemoryStorage(),
            scope = scope,
            socketClient = AcpSocketClient(scope),
            terminalSocketClient = TerminalSocketClient(scope),
            notifier = notifier,
            keepAlive = RecordingKeepAlive(),
        )

        // Nested request payload matching live server.js AcpBridge shape
        val permRaw = """{"type":"permission_request","sessionId":"s-1","request":{"requestId":"req-1","sessionId":"s-1","title":"Run git status","command":"git status","options":[{"optionId":"allow_once","name":"Allow once","kind":"allow_once"}]}}"""
        store.applyWsEvent(AcpSocketClient.parseWsEnvelope(permRaw)!!)
        assertEquals(1, store.state.value.pendingPermissions.size)
        assertEquals("git status", store.state.value.pendingPermissions.first().command)
        assertIs<NativeNotificationEvent.PermissionRequired>(notifier.events.last())

        store.applyWsEvent(WsEnvelope(type = "permission_resolved", requestId = "req-1"))
        assertEquals(0, store.state.value.pendingPermissions.size)
        assertTrue("req-1" in notifier.cancelled)

        // Question elicitation event matching real lib/acp_bridge.js parseElicitationForm schema
        val qRaw = """{"type":"question_request","sessionId":"s-1","request":{"requestId":"q-1","sessionId":"s-1","isElicitation":true,"message":"Choose target","questions":[{"key":"platform","otherKey":"platform_other","prompt":"Platform?","allowOther":true,"fieldType":"single","options":[{"value":"android","label":"Android"},{"value":"desktop","label":"Desktop"}]}]}}"""
        store.applyWsEvent(AcpSocketClient.parseWsEnvelope(qRaw)!!)
        assertEquals(1, store.state.value.pendingQuestions.size)
        val parsedQ = store.state.value.pendingQuestions.first().questions.first()
        assertEquals("Platform?", parsedQ.displayPrompt)
        assertEquals("platform", parsedQ.effectiveKey)
        assertEquals("android", parsedQ.options.first().value)
        assertEquals("Android", parsedQ.options.first().displayLabel)
        assertIs<NativeNotificationEvent.QuestionRequired>(notifier.events.last())

        store.applyWsEvent(WsEnvelope(type = "question_resolved", requestId = "q-1"))
        assertEquals(0, store.state.value.pendingQuestions.size)
    }

    @Test
    fun passA_reconcilesTurnDoneDiskUpdateAndLifecycleEvents() {
        val scope = TestScope(StandardTestDispatcher())
        val notifier = RecordingNotifier()
        val keepAlive = RecordingKeepAlive()
        val store = AgyAppStore(
            storage = MemoryStorage(),
            scope = scope,
            socketClient = AcpSocketClient(scope),
            terminalSocketClient = TerminalSocketClient(scope),
            notifier = notifier,
            keepAlive = keepAlive,
        )

        // Seed earlier paginated turns + live turn merge check
        val existing = listOf(
            TurnMessage(id = "turn-0-m-0", role = "user", text = "Earlier"),
            TurnMessage(id = "turn-1-m-0", role = "assistant", durationMs = 4200L, text = "Old reply"),
        )
        val incomingDisk = listOf(
            TurnMessage(id = "turn-1-m-0", role = "assistant", durationMs = null, text = "Updated reply"),
            TurnMessage(id = "turn-2-m-0", role = "user", text = "New prompt"),
        )
        val merged = store.mergeReconciledMessages(existing, incomingDisk)
        assertEquals(3, merged.size)
        assertEquals("turn-0-m-0", merged[0].id)
        assertEquals(4200L, merged[1].durationMs) // Preserves live durationMs
        assertEquals("Updated reply", merged[1].text)

        // Verify permission_auto_approved clears matching pending permission by toolCallId
        val permRaw = """{"type":"permission_request","sessionId":"s-1","request":{"requestId":"req-auto","sessionId":"s-1","toolCallId":"tc-99","title":"Run tests","options":[]}}"""
        store.applyWsEvent(AcpSocketClient.parseWsEnvelope(permRaw)!!)
        assertEquals(1, store.state.value.pendingPermissions.size)
        store.applyWsEvent(WsEnvelope(type = "permission_auto_approved", sessionId = "s-1", toolCallId = "tc-99"))
        assertEquals(0, store.state.value.pendingPermissions.size)
        assertTrue("req-auto" in notifier.cancelled)

        // Verify session_detached clears pending questions & permissions and cancels notifications
        val qRaw = """{"type":"question_request","sessionId":"s-1","request":{"requestId":"q-det","sessionId":"s-1","message":"Wait","questions":[]}}"""
        store.applyWsEvent(AcpSocketClient.parseWsEnvelope(qRaw)!!)
        assertEquals(1, store.state.value.pendingQuestions.size)
        store.applyWsEvent(WsEnvelope(type = "session_detached", sessionId = "s-1", reason = "acp_exited"))
        assertEquals(0, store.state.value.pendingQuestions.size)
        assertTrue("q-det" in notifier.cancelled)

        // Verify session_deleted cleans up cleanly
        store.applyWsEvent(WsEnvelope(type = "session_deleted", sessionId = "s-1"))
        assertEquals(0, store.state.value.pendingPermissions.size)
    }

    @Test
    fun wsEnvelopeParsesNormalizedBlocksAndTailMessageStreaming() {
        val raw = """{"type":"session_update","sessionId":"s1","tailMessage":{"id":"m1","role":"assistant","modelLabel":"Gemini 4 Neon","blocks":[{"type":"prose","markdown":"Done!"},{"id":"b1","type":"plan_mode","action":"enter","status":"done","title":"Entered plan mode"}]}}"""
        val env = AcpSocketClient.parseWsEnvelope(raw)
        assertEquals("session_update", env?.type)
        assertEquals("Done!", env?.tailMessage?.blocks?.firstOrNull()?.proseContent)
        assertEquals(
            NormalizedBlock(id = "b1", type = "plan_mode", action = "enter", status = "done", title = "Entered plan mode"),
            env?.tailMessage?.blocks?.getOrNull(1),
        )
    }

    @Test
    fun pinningOpenCodeModelsPersistsToStorage() {
        val storage = MemoryStorage()
        val scope = TestScope(StandardTestDispatcher())
        val store = AgyAppStore(
            storage = storage,
            scope = scope,
            socketClient = AcpSocketClient(scope),
            terminalSocketClient = TerminalSocketClient(scope),
            notifier = RecordingNotifier(),
            keepAlive = RecordingKeepAlive(),
        )
        store.togglePinnedOpenCodeModel("anthropic/claude-sonnet-4")
        assertEquals(listOf("anthropic/claude-sonnet-4"), storage.prefs.pinnedOpenCodeModels)
        store.togglePinnedOpenCodeModel("anthropic/claude-sonnet-4")
        assertEquals(emptyList(), storage.prefs.pinnedOpenCodeModels)
    }

    @Test
    fun passB_persistsVerbosityThinkingEnterPrefsAndDisambiguatesProjects() {
        val storage = MemoryStorage()
        val scope = TestScope(StandardTestDispatcher())
        val store = AgyAppStore(
            storage = storage,
            scope = scope,
            socketClient = AcpSocketClient(scope),
            terminalSocketClient = TerminalSocketClient(scope),
            notifier = RecordingNotifier(),
            keepAlive = RecordingKeepAlive(),
        )
        store.setVerbosity("verbose")
        store.setExpandThinking(true)
        store.setEnterToSend(false)
        assertEquals("verbose", storage.prefs.verbosity)
        assertTrue(storage.prefs.expandThinking)
        assertEquals(false, storage.prefs.enterToSend)

        val state = AgyAppState(
            sessions = listOf(
                SessionSummary(sessionId = "a", title = "Work API", projectKey = "proj-work", projectName = "api", cwd = "/home/user/work/api"),
                SessionSummary(sessionId = "b", title = "Personal API", projectKey = "proj-home", projectName = "api", cwd = "/home/user/personal/api"),
            ),
        )
        val groups = state.groupedProjectSessions
        assertEquals(2, groups.size)
        assertEquals("api (work)", groups[0].label)
        assertEquals("api (personal)", groups[1].label)
    }

    private fun mockHttpClient(handler: suspend (String, String) -> Pair<HttpStatusCode, String>): HttpClient {
        val engine = MockEngine { req ->
            val (status, body) = handler(req.method.value, req.url.encodedPath)
            respond(
                content = body,
                status = status,
                headers = headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString()),
            )
        }
        return HttpClient(engine) {
            install(ContentNegotiation) { json(AgyJson) }
        }
    }

    private suspend fun awaitUntil(timeoutMs: Long = 3_000L, predicate: () -> Boolean) {
        val step = 10L
        var elapsed = 0L
        while (!predicate() && elapsed < timeoutMs) {
            delay(step)
            elapsed += step
        }
    }

    @Test
    fun sendPrompt_attachesUnloadedDiskSessionBeforePromptingAndRevertsBusyOnError() = runBlocking {
        val calls = mutableListOf<String>()
        var failNextPrompt = false
        val storage = MemoryStorage().apply {
            saved = PersistedHostState(baseUrl = "https://agy.ko6lvm.org", token = "tok", sid = "sid1", expiresAt = 0L)
        }
        val http = mockHttpClient { method, path ->
            calls.add("$method $path")
            when ("$method $path") {
                "GET /api/bootstrap" -> Pair(
                    HttpStatusCode.OK,
                    """{"version":"1.9.0","sessions":[{"sessionId":"s-disk","title":"Existing chat","cwd":"/tmp/demo","provider":"agy","busy":false}]}""",
                )
                "GET /api/sessions/s-disk/history" -> Pair(
                    HttpStatusCode.OK,
                    """{"sessionId":"s-disk","provider":"agy","source":"disk","acpAttached":false,"hasDiskHistory":true,"busy":false,"messages":[{"id":"turn-0-m-0","role":"user","text":"Previous"}]}""",
                )
                "POST /api/sessions/s-disk/resume" -> Pair(
                    HttpStatusCode.OK,
                    """{"sessionId":"s-disk","provider":"agy","acpAttached":true,"busy":false,"messages":[]}""",
                )
                "POST /api/sessions/s-disk/prompt" -> if (failNextPrompt) {
                    Pair(HttpStatusCode.InternalServerError, """{"error":"ACP crashed"}""")
                } else {
                    Pair(HttpStatusCode.Accepted, """{"ok":true,"sessionId":"s-disk","provider":"agy"}""")
                }
                else -> Pair(HttpStatusCode.NotFound, """{"error":"unexpected $method $path"}""")
            }
        }
        val storeScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        try {
            val store = AgyAppStore(
                storage = storage,
                scope = storeScope,
                apiFactory = { url, token, headers -> AgyApiClient(url, token, headers, httpClient = http) },
                socketClient = AcpSocketClient(storeScope, httpClient = http),
                terminalSocketClient = TerminalSocketClient(storeScope, httpClient = http),
                notifier = RecordingNotifier(),
                keepAlive = RecordingKeepAlive(),
            )
            awaitUntil { store.state.value.authenticated }
            assertTrue(store.state.value.authenticated)

            store.selectSession("s-disk")
            awaitUntil { store.state.value.activeSessionId == "s-disk" && !store.state.value.loadingHistory }
            assertEquals("s-disk", store.state.value.activeSessionId)
            assertFalse(store.state.value.activeAcpAttached)

            // First send: must call /resume BEFORE /prompt so server doesn't 404
            store.sendPrompt("Hello from native")
            awaitUntil { !store.state.value.sendingPrompt && store.state.value.activeSession?.busy == true }
            val resumeIdx = calls.indexOf("POST /api/sessions/s-disk/resume")
            val promptIdx = calls.indexOf("POST /api/sessions/s-disk/prompt")
            assertTrue(resumeIdx >= 0, "Expected POST /resume before /prompt, calls=$calls")
            assertTrue(promptIdx > resumeIdx, "Expected /resume ($resumeIdx) before /prompt ($promptIdx)")
            assertTrue(store.state.value.activeAcpAttached)
            assertTrue(store.state.value.activeSession?.busy == true)
            assertNull(store.state.value.errorMessage)

            // Deliver live WS user_message + assistant prose chunks and verify both appear in activeMessages
            val userEvt = AcpSocketClient.parseWsEnvelope(
                """{"sessionId":"s-disk","type":"session_update","updateKind":"user_message","tailMessage":{"id":"msg-2","role":"user","text":"Hello from native","attachments":[]},"messageCount":2,"busy":true,"busyStartedAt":1764538800000,"compacting":false}""",
            )!!
            val asstEvt = AcpSocketClient.parseWsEnvelope(
                """{"sessionId":"s-disk","type":"session_update","updateKind":"prose","tailMessage":{"id":"msg-3","role":"assistant","blocks":[{"type":"prose","markdown":"Hi there!"}]},"messageCount":3,"busy":true}""",
            )!!
            store.applyWsEvent(userEvt)
            store.applyWsEvent(asstEvt)
            assertEquals(3, store.state.value.activeMessages.size)
            assertEquals("Hello from native", store.state.value.activeMessages[1].text)
            assertEquals("Hi there!", store.state.value.activeMessages[2].blocks.first().proseContent)

            // Mark turn done, then fail next prompt: busy MUST revert to false and draft restored
            store.applyWsEvent(WsEnvelope(type = "turn_done", sessionId = "s-disk", busy = false))
            assertFalse(store.state.value.activeSession?.busy == true)
            failNextPrompt = true
            store.sendPrompt("Retry me")
            awaitUntil { !store.state.value.sendingPrompt && store.state.value.errorMessage != null }
            assertFalse(store.state.value.activeSession?.busy == true)
            assertNull(store.state.value.activeSession?.busyStartedAt)
            assertEquals("Retry me", store.state.value.draftText)
            assertEquals("ACP crashed", store.state.value.errorMessage)
        } finally {
            storeScope.cancel()
        }
    }

    @Test
    fun wsEnvelope_parsesQueuedMessageWithIsoTimestampAndAppliesUserThenAssistant() {
        val queuedRaw = """{"type":"queue_updated","sessionId":"s1","queuedMessages":[{"id":"q-1","text":"Follow up","attachmentCount":0,"displayAttachments":[],"createdAt":"2026-11-30T21:40:00.000Z"}]}"""
        val queuedEnv = AcpSocketClient.parseWsEnvelope(queuedRaw)
        assertNotNull(queuedEnv)
        assertEquals(1, queuedEnv.queuedMessages?.size)
        assertEquals("Follow up", queuedEnv.queuedMessages?.first()?.text)

        val scope = TestScope(StandardTestDispatcher())
        val store = AgyAppStore(
            storage = MemoryStorage(),
            scope = scope,
            socketClient = AcpSocketClient(scope),
            terminalSocketClient = TerminalSocketClient(scope),
            notifier = RecordingNotifier(),
            keepAlive = RecordingKeepAlive(),
        )
        // Verify user_message followed immediately by assistant chunk never drops user_message
        val userRaw = """{"sessionId":"s1","type":"session_update","updateKind":"user_message","tailMessage":{"id":"msg-1","role":"user","text":"Hi","attachments":[]},"messageCount":1,"busy":true,"busyStartedAt":1764538800000,"compacting":false}"""
        val asstRaw = """{"sessionId":"s1","type":"session_update","updateKind":"prose","tailMessage":{"id":"msg-2","role":"assistant","blocks":[{"type":"prose","markdown":"Hello!"}]},"messageCount":2,"busy":true}"""
        val parsedUser = AcpSocketClient.parseWsEnvelope(userRaw)
        val parsedAsst = AcpSocketClient.parseWsEnvelope(asstRaw)
        assertNotNull(parsedUser)
        assertNotNull(parsedAsst)
        assertEquals("user_message", parsedUser.updateKind)
        assertEquals("Hi", parsedUser.tailMessage?.text)
        assertEquals("Hello!", parsedAsst.tailMessage?.blocks?.firstOrNull()?.proseContent)
        store.applyWsEvent(parsedUser)
        store.applyWsEvent(parsedAsst)
    }

    @Test
    fun selectSession_fallsBackToLoadWhenNoDiskHistoryExists() = runBlocking {
        val calls = mutableListOf<String>()
        val storage = MemoryStorage().apply {
            saved = PersistedHostState(baseUrl = "https://agy.ko6lvm.org", token = "tok", sid = "sid1", expiresAt = 0L)
        }
        val http = mockHttpClient { method, path ->
            calls.add("$method $path")
            when ("$method $path") {
                "GET /api/bootstrap" -> Pair(
                    HttpStatusCode.OK,
                    """{"version":"1.9.0","sessions":[{"sessionId":"ses_oc1","title":"OpenCode chat","cwd":"/tmp/demo","provider":"opencode","busy":false}]}""",
                )
                "GET /api/sessions/ses_oc1/history" -> Pair(
                    HttpStatusCode.OK,
                    """{"sessionId":"ses_oc1","provider":"opencode","source":"missing","acpAttached":false,"hasDiskHistory":false,"messages":[]}""",
                )
                "POST /api/sessions/ses_oc1/load" -> Pair(
                    HttpStatusCode.OK,
                    """{"sessionId":"ses_oc1","provider":"opencode","source":"memory","acpAttached":true,"messages":[{"id":"m-1","role":"assistant","text":"Loaded from OpenCode"}]}""",
                )
                else -> Pair(HttpStatusCode.NotFound, """{"error":"unexpected $method $path"}""")
            }
        }
        val storeScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        try {
            val store = AgyAppStore(
                storage = storage,
                scope = storeScope,
                apiFactory = { url, token, headers -> AgyApiClient(url, token, headers, httpClient = http) },
                socketClient = AcpSocketClient(storeScope, httpClient = http),
                terminalSocketClient = TerminalSocketClient(storeScope, httpClient = http),
                notifier = RecordingNotifier(),
                keepAlive = RecordingKeepAlive(),
            )
            awaitUntil { store.state.value.authenticated }

            store.selectSession("ses_oc1")
            awaitUntil { store.state.value.activeSessionId == "ses_oc1" && !store.state.value.loadingHistory }
            assertTrue("POST /api/sessions/ses_oc1/load" in calls, "Expected POST /load fallback, calls=$calls")
            assertTrue(store.state.value.activeAcpAttached)
            assertEquals(1, store.state.value.activeMessages.size)
            assertEquals("Loaded from OpenCode", store.state.value.activeMessages.first().text)
        } finally {
            storeScope.cancel()
        }
    }

    @Test
    fun buildNewChatChoices_mergesWorkspacesFiltersTempAndDeduplicatesMultiFolderProjects() {
        val projects = listOf(
            org.ko6lvm.agyremote.shared.model.ProjectInfo(
                key = "proj-ioniq5",
                id = "proj-ioniq5",
                name = "ioniq5",
                cwd = "/home/u/Projects/hmg-phone-profiles",
                cwdExists = true,
                isTemp = false,
                workspacePaths = listOf("/home/u/Projects/hmg-phone-profiles", "/home/u/Projects/hmg-aa-ev"),
            ),
            org.ko6lvm.agyremote.shared.model.ProjectInfo(
                key = "ws:/home/u/general",
                id = "",
                name = "general",
                cwd = "/home/u/general",
                cwdExists = true,
                isTemp = false,
                workspacePaths = listOf("/home/u/general", "/home/u"),
            ),
            org.ko6lvm.agyremote.shared.model.ProjectInfo(
                key = "ws:/tmp/agy-elicit-probe-e52EGv",
                id = "",
                name = "agy-elicit-probe-e52EGv",
                cwd = "/tmp/agy-elicit-probe-e52EGv",
                cwdExists = false,
                isTemp = true,
                workspacePaths = listOf("/tmp/agy-elicit-probe-e52EGv"),
            ),
            org.ko6lvm.agyremote.shared.model.ProjectInfo(
                key = "ws:/tmp/legacy-tmp",
                id = "",
                name = "legacy-tmp",
                cwd = "/tmp/legacy-tmp",
            ),
            org.ko6lvm.agyremote.shared.model.ProjectInfo(
                key = "proj-ci",
                id = "proj-ci",
                name = "gclc-ci-auto",
                cwd = "",
                cwdExists = false,
            ),
        )
        val workspaces = listOf(
            org.ko6lvm.agyremote.shared.model.WorkspaceEntry(path = "/home/u", label = "~"),
            org.ko6lvm.agyremote.shared.model.WorkspaceEntry(path = "/home/u/Projects/DXoIP", label = "~/Projects/DXoIP"),
            org.ko6lvm.agyremote.shared.model.WorkspaceEntry(path = "/home/u/Projects/hmg-aa-ev", label = "~/Projects/hmg-aa-ev"),
            org.ko6lvm.agyremote.shared.model.WorkspaceEntry(path = "/tmp/stray-ws", label = "/tmp/stray-ws"),
        )

        val choices = org.ko6lvm.agyremote.shared.model.buildNewChatChoices(projects, workspaces)
        assertEquals(listOf("ioniq5", "general", "Home (~)", "DXoIP"), choices.map { it.label })
        assertEquals(listOf("/home/u/Projects/hmg-aa-ev"), choices[0].additionalDirectories)
        assertEquals(emptyList(), choices[1].additionalDirectories)
        assertEquals("~/Projects/DXoIP", choices[3].displayPath)
    }

    @Test
    fun optimisticSendDedupGenericTitleProtectionAndTurnMetricsMerge() {
        assertTrue(isGenericSessionTitle("New conversation"))
        assertTrue(isGenericSessionTitle("Conversation"))
        assertFalse(isGenericSessionTitle("Fix sidebar title sync"))

        val scope = TestScope(StandardTestDispatcher())
        val store = AgyAppStore(
            storage = MemoryStorage(),
            scope = scope,
            socketClient = AcpSocketClient(scope),
            terminalSocketClient = TerminalSocketClient(scope),
            notifier = RecordingNotifier(),
            keepAlive = RecordingKeepAlive(),
        )

        // Idempotent deduplication of optimistic user message with server-assigned ID
        val seeded = listOf(TurnMessage(id = "optimistic-123", role = "user", text = "Hello world"))
        val deduped = store.upsertUserMessage(seeded, TurnMessage(id = "msg-1", role = "user", text = "Hello world"))
        assertEquals(1, deduped.size)
        assertEquals("msg-1", deduped[0].id)

        // Preserves live ttftMs & turnMetrics when disk transcript reconciles
        val liveTail = listOf(
            TurnMessage(id = "msg-1", role = "user", text = "Hello"),
            TurnMessage(
                id = "msg-2",
                role = "assistant",
                durationMs = 5100L,
                ttftMs = 900L,
                turnMetrics = TurnMetrics(ttftMs = 900L, totalTokens = 12000L, outputTokens = 300L),
            ),
        )
        val diskTurn = listOf(
            TurnMessage(id = "turn-0-m-0", role = "user", text = "Hello"),
            TurnMessage(
                id = "turn-0-m-1",
                role = "assistant",
                durationMs = 5000L,
                turnMetrics = TurnMetrics(inputTokens = 2000L, cacheReadTokens = 10000L, outputTokens = 300L, totalTokens = 12300L, steps = 2),
            ),
        )
        val merged = store.mergeReconciledMessages(liveTail, diskTurn)
        assertEquals(2, merged.size)
        assertEquals(900L, merged[1].ttftMs)
        assertEquals(900L, merged[1].turnMetrics?.ttftMs)
        assertEquals(12300L, merged[1].turnMetrics?.totalTokens)
    }

    @Test
    fun sessionTransitions_clearActiveChecklistAndPerSessionState() = runBlocking {
        val storage = MemoryStorage().apply {
            saved = PersistedHostState(baseUrl = "https://agy.ko6lvm.org", token = "tok", sid = "sid1", expiresAt = 0L)
        }
        val http = mockHttpClient { method, path ->
            when ("$method $path") {
                "GET /api/bootstrap" -> Pair(
                    HttpStatusCode.OK,
                    """{"version":"0.3.15","sessions":[{"sessionId":"s-old","title":"AgyRemote work","cwd":"/home/u/Projects/agyremote","provider":"agy","busy":false},{"sessionId":"s-other","title":"Other chat","cwd":"/home/u/general","provider":"agy","busy":false}]}""",
                )
                "GET /api/sessions" -> Pair(
                    HttpStatusCode.OK,
                    """{"sessions":[{"sessionId":"s-new","title":"New conversation","cwd":"/home/u/general","provider":"agy","busy":false},{"sessionId":"s-old","title":"AgyRemote work","cwd":"/home/u/Projects/agyremote","provider":"agy","busy":false},{"sessionId":"s-other","title":"Other chat","cwd":"/home/u/general","provider":"agy","busy":false}]}""",
                )
                "GET /api/sessions/s-old/history" -> Pair(
                    HttpStatusCode.OK,
                    """{"sessionId":"s-old","provider":"agy","source":"disk","acpAttached":true,"hasDiskHistory":true,"availableCommands":[{"name":"plan","description":"Plan"}],"usage":{"contextTokens":12000,"maxTokens":200000},"liveChecklist":{"title":"Current Turn Plan","expanded":false,"steps":[{"title":"Old step 1","status":"done"},{"title":"Old step 2","status":"done"}]},"messages":[{"id":"m-1","role":"assistant","text":"Finished old work"}]}""",
                )
                "POST /api/sessions" -> Pair(
                    HttpStatusCode.OK,
                    """{"sessionId":"s-new","title":"New conversation","cwd":"/home/u/general","provider":"agy","projectName":"general","configOptions":[]}""",
                )
                "GET /api/sessions/s-other/history" -> Pair(
                    HttpStatusCode.OK,
                    """{"sessionId":"s-other","provider":"agy","source":"disk","acpAttached":false,"hasDiskHistory":true,"messages":[{"id":"o-1","role":"assistant","text":"Hello other"}]}""",
                )
                else -> Pair(HttpStatusCode.NotFound, """{"error":"unexpected $method $path"}""")
            }
        }
        val storeScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        try {
            val store = AgyAppStore(
                storage = storage,
                scope = storeScope,
                apiFactory = { url, token, headers -> AgyApiClient(url, token, headers, httpClient = http) },
                socketClient = AcpSocketClient(storeScope, httpClient = http),
                terminalSocketClient = TerminalSocketClient(storeScope, httpClient = http),
                notifier = RecordingNotifier(),
                keepAlive = RecordingKeepAlive(),
            )
            awaitUntil { store.state.value.authenticated }

            // 1. Open s-old: populates activeChecklist, activeUsage, and activeAvailableCommands
            store.selectSession("s-old")
            awaitUntil { store.state.value.activeSessionId == "s-old" && !store.state.value.loadingHistory }
            assertEquals("Current Turn Plan", store.state.value.activeChecklist?.title)
            assertEquals(2, store.state.value.activeChecklist?.steps?.size)
            assertNotNull(store.state.value.activeUsage)
            assertEquals(1, store.state.value.activeAvailableCommands.size)

            // 2. Create a brand-new chat: must clear previous chat's activeChecklist, usage, commands, and messages
            store.createNewSession(provider = "agy", cwd = "/home/u/general")
            awaitUntil { store.state.value.activeSessionId == "s-new" }
            assertNull(store.state.value.activeChecklist, "New chat must not inherit previous session's Turn Plan")
            assertNull(store.state.value.activeUsage)
            assertTrue(store.state.value.activeAvailableCommands.isEmpty())
            assertTrue(store.state.value.activeMessages.isEmpty())

            // 3. Populate liveChecklist on s-new via WS, then switch to s-other: checklist must clear immediately
            store.applyWsEvent(
                WsEnvelope(
                    type = "session_update",
                    sessionId = "s-new",
                    liveChecklist = LiveChecklist(title = "Current Turn Plan", steps = listOf(ChecklistStep("New step", "in_progress"))),
                ),
            )
            assertEquals(1, store.state.value.activeChecklist?.steps?.size)

            store.selectSession("s-other")
            assertNull(store.state.value.activeChecklist, "Switching sessions must clear activeChecklist before history loads")
            awaitUntil { store.state.value.activeSessionId == "s-other" && !store.state.value.loadingHistory }
            assertNull(store.state.value.activeChecklist)

            // 4. Populate liveChecklist on s-other, then delete active session via WS: checklist must clear
            store.applyWsEvent(
                WsEnvelope(
                    type = "session_update",
                    sessionId = "s-other",
                    liveChecklist = LiveChecklist(title = "Current Turn Plan", steps = listOf(ChecklistStep("Temp", "done"))),
                ),
            )
            assertNotNull(store.state.value.activeChecklist)
            store.applyWsEvent(WsEnvelope(type = "session_deleted", sessionId = "s-other"))
            assertNull(store.state.value.activeSessionId)
            assertNull(store.state.value.activeChecklist)
        } finally {
            storeScope.cancel()
        }
    }

    @Test
    fun swarmBoardSlashCommandAndShortcutToggleInspectorLocally() = runBlocking {
        val storage = MemoryStorage().apply {
            saved = PersistedHostState(baseUrl = "https://agy.example.com", token = "tok-swarm-cmd", sid = "sid-sw", expiresAt = 0L)
        }
        val requests = mutableListOf<String>()
        val http = mockHttpClient { method, path ->
            requests += "$method $path"
            when ("$method $path") {
                "GET /api/bootstrap" -> Pair(
                    HttpStatusCode.OK,
                    """{"version":"0.3.16","sessions":[{"sessionId":"s-sw","title":"Swarm chat","cwd":"/home/u/Projects/agyremote","provider":"agy","busy":true}]}""",
                )
                "GET /api/sessions/s-sw/history" -> Pair(
                    HttpStatusCode.OK,
                    """{"sessionId":"s-sw","provider":"agy","source":"memory","acpAttached":true,"hasDiskHistory":false,"messages":[]}""",
                )
                "GET /api/sessions/s-sw/swarm" -> Pair(
                    HttpStatusCode.OK,
                    """{"available":true,"title":"Smoke Swarm","latestSeq":1,"workingCount":1,"members":[{"name":"coordinator","role":"coordinator","status":"working"}],"messages":[{"seq":1,"agent":"coordinator","role":"coordinator","text":"hi","mentions":[]}]}""",
                )
                else -> Pair(HttpStatusCode.NotFound, """{"error":"unexpected $method $path"}""")
            }
        }
        val storeScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        try {
            val store = AgyAppStore(
                storage = storage,
                scope = storeScope,
                apiFactory = { url, token, headers -> AgyApiClient(url, token, headers, httpClient = http) },
                socketClient = AcpSocketClient(storeScope, httpClient = http),
                terminalSocketClient = TerminalSocketClient(storeScope, httpClient = http),
                notifier = RecordingNotifier(),
                keepAlive = RecordingKeepAlive(),
            )
            awaitUntil { store.state.value.authenticated }
            store.selectSession("s-sw")
            awaitUntil { store.state.value.activeSessionId == "s-sw" }

            assertTrue(store.state.value.mergedSlashCommands.any { it.name == "/swarm board" })

            // /swarm graph opens inspector locally to Swarm Graph without POST /prompt
            store.updateDraftText("/swarm graph")
            store.sendPrompt()
            assertEquals("", store.state.value.draftText)
            assertTrue(store.state.value.inspector.visible)
            assertEquals(InspectorTab.Swarm, store.state.value.inspector.activeTab)
            assertEquals("graph", store.state.value.inspector.swarmSubView)
            assertTrue(requests.none { it.contains("/prompt") })

            // /swarm board switches to Board sub-view
            store.sendPrompt("/swarm board")
            assertTrue(store.state.value.inspector.visible)
            assertEquals(InspectorTab.Swarm, store.state.value.inspector.activeTab)
            assertEquals("board", store.state.value.inspector.swarmSubView)

            // Alt+S (openSwarmBoard(toggle = true)) closes when already open on Swarm, re-opens when closed
            store.openSwarmBoard(toggle = true)
            assertFalse(store.state.value.inspector.visible)
            store.openSwarmBoard(toggle = true)
            assertTrue(store.state.value.inspector.visible)
            assertEquals(InspectorTab.Swarm, store.state.value.inspector.activeTab)

            // Live swarmTool WS event triggers immediate swarm fetch even when inspector is closed
            awaitUntil { !store.state.value.inspector.loadingSwarm }
            store.toggleInspector(forceVisible = false)
            val swarmCallsBefore = requests.count { it == "GET /api/sessions/s-sw/swarm" }
            store.applyWsEvent(
                WsEnvelope(
                    type = "session_update",
                    sessionId = "s-sw",
                    updateKind = "tool",
                    swarmTool = true,
                    busy = true,
                ),
            )
            awaitUntil {
                requests.count { it == "GET /api/sessions/s-sw/swarm" } > swarmCallsBefore &&
                    !store.state.value.inspector.loadingSwarm &&
                    store.state.value.inspector.swarm?.available == true
            }
            assertTrue(store.state.value.inspector.swarm?.available == true)
        } finally {
            storeScope.cancel()
        }
    }

    @Test
    fun phase1_buildNewChatChoicesDeduplicatesPerNodeAndPath() {
        val projects = listOf(
            ProjectInfo(key = "app", name = "app", cwd = "/home/ryan/app", cwdExists = true, nodeId = "local", nodeLabel = "Workstation"),
            ProjectInfo(key = "app", name = "app", cwd = "/home/ryan/app", cwdExists = true, nodeId = "linux-2", nodeLabel = "Laptop"),
        )
        val workspaces = listOf(
            WorkspaceEntry(path = "/home/ryan/app", label = "~/app", nodeId = "local"),
            WorkspaceEntry(path = "/home/ryan/app", label = "~/app", nodeId = "linux-2"),
            WorkspaceEntry(path = "/home/ryan/extra", label = "~/extra", nodeId = "linux-2"),
        )
        val choices = buildNewChatChoices(projects, workspaces)
        assertEquals(3, choices.size)
        assertTrue(choices.any { it.nodeId == "local" && it.cwd == "/home/ryan/app" })
        assertTrue(choices.any { it.nodeId == "linux-2" && it.cwd == "/home/ryan/app" })
        assertTrue(choices.any { it.nodeId == "linux-2" && it.cwd == "/home/ryan/extra" })
    }

    @Test
    fun phase1_wsNodeStatusPermissionAutoApproveAndAcpIsolation() {
        val scope = TestScope(StandardTestDispatcher())
        val notifier = RecordingNotifier()
        val store = AgyAppStore(
            storage = MemoryStorage(),
            scope = scope,
            socketClient = AcpSocketClient(scope),
            terminalSocketClient = TerminalSocketClient(scope),
            notifier = notifier,
            keepAlive = RecordingKeepAlive(),
        )

        // Seed connected Hub ACP status + cold-boot agy catalog + local/remote sessions & permissions
        store.applyWsEvent(
            WsEnvelope(
                type = "acp_status",
                status = AcpStatus(connected = true, name = "Antigravity"),
                providerCatalogs = mapOf(
                    "agy" to ProviderCatalogResponse(
                        provider = "agy",
                        connected = true,
                        models = listOf(ProviderCatalogModel(id = "gemini-4-neon", name = "Gemini 4 Neon")),
                    ),
                ),
            ),
        )
        assertTrue(store.state.value.acpStatus?.connected == true)
        assertEquals(1, store.state.value.effectiveProviderCatalog("agy", "local", "")?.models?.size)

        store.applyWsEvent(
            WsEnvelope(
                type = "node_status",
                nodeId = "win-1",
                label = "Windows Rig",
                online = true,
                capabilities = NodeCapabilities(terminalMux = true, lockMachineConfig = true),
                appVersion = "0.4.4",
            ),
        )
        assertEquals(1, store.state.value.nodes.size)
        assertEquals("Windows Rig", store.state.value.nodes.first().label)
        assertTrue(store.state.value.acpStatus?.connected == true)

        // Put one local busy session + one remote busy session + permissions in store via WS events
        // First simulate remote permission arriving and being silently auto-approved
        val permRaw = """{"type":"permission_request","sessionId":"s-remote","request":{"requestId":"node:win-1:req-9","sessionId":"s-remote","toolCallId":"tc-9","title":"Run pwd","options":[{"optionId":"allow_once","name":"Allow"}]}}"""
        store.applyWsEvent(AcpSocketClient.parseWsEnvelope(permRaw)!!)
        assertEquals(1, store.state.value.pendingPermissions.size)

        store.applyWsEvent(
            WsEnvelope(
                type = "permission_auto_approved",
                requestId = "node:win-1:req-9",
                toolCallId = "tc-9",
                sessionId = "s-remote",
                rule = "turbo",
            ),
        )
        assertTrue(store.state.value.pendingPermissions.isEmpty())
        assertNull(store.state.value.errorMessage)
        assertTrue("node:win-1:req-9" in notifier.cancelled)
    }

    @Test
    fun phase1_offlineSpokeCacheComposerDraftsTerminalAndContractPath() = runBlocking {
        val storage = MemoryStorage().apply {
            saved = PersistedHostState(baseUrl = "https://agy.ko6lvm.org", token = "tok", sid = "sid1", expiresAt = 0L)
        }
        val requests = mutableListOf<String>()
        val storeScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        try {
            val http = mockHttpClient { method, path ->
                requests += "$method $path"
                when ("$method $path") {
                    "GET /api/bootstrap" -> Pair(
                        HttpStatusCode.OK,
                        """{"version":"0.4.4","localNodeLabel":"Hub","nodes":[{"nodeId":"win-1","label":"WinBox","online":false,"appVersion":"0.4.4"}],"workspaces":[{"path":"/home/alice/work","label":"work-ws","nodeId":"local"}],"sessions":[{"sessionId":"s-local","title":"Local chat","cwd":"/home/alice/work","provider":"agy","busy":true,"updatedAt":"2026-12-08T02:00:00Z"},{"sessionId":"s-win","title":"Win chat","cwd":"C:\\Users\\Ryan\\app","provider":"agy","busy":true,"nodeId":"win-1","nodeLabel":"WinBox","nodeOnline":false,"updatedAt":"2026-12-08T03:00:00Z"}]}""",
                    )
                    "GET /api/sessions/s-win/history" -> Pair(
                        HttpStatusCode.OK,
                        """{"sessionId":"s-win","provider":"agy","source":"offline_cache","offline":true,"nodeId":"win-1","nodeOnline":false,"hasMore":false,"messages":[{"id":"m1","role":"assistant","text":"Cached reply"}]}""",
                    )
                    "GET /api/sessions/s-local/history" -> Pair(
                        HttpStatusCode.OK,
                        """{"sessionId":"s-local","provider":"agy","source":"memory","acpAttached":true,"hasDiskHistory":false,"messages":[]}""",
                    )
                    "PATCH /api/sessions/s-win/meta" -> Pair(HttpStatusCode.OK, """{"ok":true}""")
                    "POST /api/sessions/s-local/prompt" -> {
                        delay(120)
                        Pair(HttpStatusCode.InternalServerError, """{"error":"Boom"}""")
                    }
                    else -> Pair(HttpStatusCode.NotFound, """{"error":"unexpected $method $path"}""")
                }
            }
            val store = AgyAppStore(
                storage = storage,
                scope = storeScope,
                apiFactory = { url, token, headers -> AgyApiClient(url, token, headers, httpClient = http) },
                socketClient = AcpSocketClient(storeScope, httpClient = http),
                terminalSocketClient = TerminalSocketClient(storeScope, httpClient = http),
                notifier = RecordingNotifier(),
                keepAlive = RecordingKeepAlive(),
            )
            awaitUntil { store.state.value.authenticated }

            // Multi-node sorting puts s-win (03:00Z) before s-local (02:00Z)
            assertEquals(listOf("s-win", "s-local"), store.state.value.sessions.map { it.sessionId })

            // Local acp_status disconnect must NOT clear busy on remote spoke session s-win
            store.applyWsEvent(WsEnvelope(type = "acp_status", status = AcpStatus(connected = false)))
            assertFalse(store.state.value.sessions.first { it.sessionId == "s-local" }.busy)
            assertTrue(store.state.value.sessions.first { it.sessionId == "s-win" }.busy)

            // contractPath handles workspace labels, Linux, macOS, and Windows home paths
            assertEquals("work-ws", store.contractPath("/home/alice/work", "local"))
            assertEquals("~/other", store.contractPath("/home/alice/other", "local"))
            assertEquals("~/code", store.contractPath("/Users/bob/code", "win-1"))
            assertEquals("~\\dev", store.contractPath("C:\\Users\\Ryan\\dev", "win-1"))

            // Select offline spoke session -> read-only cache, no POST /load, blocks sendPrompt, allows Hub-local rename
            store.selectSession("s-win")
            awaitUntil { store.state.value.activeSessionId == "s-win" && !store.state.value.loadingHistory }
            assertTrue(store.state.value.activeOffline)
            assertEquals("offline_cache", store.state.value.activeHistorySource)
            assertTrue(requests.none { it.contains("/load") })

            store.updateDraftText("Try offline send")
            store.sendPrompt()
            assertEquals("Device is offline — read-only cached transcript", store.state.value.errorMessage)
            assertTrue(requests.none { it.contains("s-win/prompt") })

            store.renameSession("s-win", "Renamed offline")
            awaitUntil { store.state.value.sessions.first { it.sessionId == "s-win" }.displayTitle == "Renamed offline" }

            // Terminal close codes & offline node blocking
            store.connectTerminal()
            assertEquals(4503, store.state.value.inspector.terminalBlockedCode)
            store.applyTerminalEvent(TerminalWsEvent(type = "closed", code = 4403))
            assertEquals(4403, store.state.value.inspector.terminalBlockedCode)
            assertTrue(store.state.value.inspector.terminalStatusMessage!!.contains("--no-terminal"))

            // Draft isolation + cross-chat rollback safety
            store.updateDraftText("Keep in win")
            store.selectSession("s-local")
            awaitUntil { store.state.value.activeSessionId == "s-local" && !store.state.value.loadingHistory }
            assertEquals("", store.state.value.draftText)
            assertEquals("Keep in win", store.state.value.composerDrafts["s-win"]?.text)

            store.updateDraftText("Prompt that fails after switch")
            store.sendPrompt()
            // Switch back to s-win while POST /api/sessions/s-local/prompt is in flight (delayed 120ms)
            store.selectSession("s-win")
            awaitUntil { store.state.value.activeSessionId == "s-win" && !store.state.value.loadingHistory }
            assertEquals("Keep in win", store.state.value.draftText)

            awaitUntil { !store.state.value.sendingPrompt && store.state.value.errorMessage == "Boom" }
            // Rollback saved failed prompt back to s-local's draft without overwriting s-win's draft!
            assertEquals("Keep in win", store.state.value.draftText)
            assertEquals("Prompt that fails after switch", store.state.value.composerDrafts["s-local"]?.text)
        } finally {
            storeScope.cancel()
        }
    }

    @Test
    fun phase2_deviceOpenCodeGatingMoveResetForkAndAttachmentCap() = runBlocking {
        val storage = MemoryStorage().apply {
            saved = PersistedHostState(baseUrl = "https://agy.ko6lvm.org", token = "tok", sid = "sid1", expiresAt = 0L)
        }
        var lastMetaBody: JsonObject? = null
        var lastForkPath: String? = null
        val storeScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        try {
            val engine = MockEngine { req ->
                val rawBody = (req.body as? TextContent)?.text
                when (req.url.encodedPath) {
                    "/api/bootstrap" -> respond(
                        content = """{"version":"0.4.4","localNodeLabel":"Hub","providers":{"opencode":{"connected":false,"detected":false,"enabled":false}},"nodes":[{"nodeId":"lin-1","label":"Linux Box","online":true,"appVersion":"0.4.4","providers":{"opencode":{"connected":true,"enabled":true,"detected":true}},"machineConfig":{"opencodeEnabled":true,"opencodeDetected":true}}],"sessions":[{"sessionId":"s1","title":"Main chat","cwd":"/home/u/app","provider":"agy","projectId":"p1","projectName":"app","busy":false}]}""",
                        status = HttpStatusCode.OK,
                        headers = headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString()),
                    )
                    "/api/sessions" -> respond(
                        content = """{"sessions":[{"sessionId":"s1","title":"Main chat","cwd":"/home/u/app","provider":"agy","projectId":"","projectName":"app","busy":false}]}""",
                        status = HttpStatusCode.OK,
                        headers = headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString()),
                    )
                    "/api/sessions/s1/history" -> respond(
                        content = """{"sessionId":"s1","provider":"agy","source":"disk","acpAttached":true,"hasDiskHistory":true,"messages":[]}""",
                        status = HttpStatusCode.OK,
                        headers = headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString()),
                    )
                    "/api/sessions/s1/meta" -> {
                        lastMetaBody = rawBody?.let { AgyJson.decodeFromString<JsonObject>(it) }
                        respond(
                            content = """{"ok":true}""",
                            status = HttpStatusCode.OK,
                            headers = headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString()),
                        )
                    }
                    "/api/sessions/s1/fork" -> {
                        lastForkPath = "${req.url.encodedPath}?mode=${rawBody?.let { AgyJson.decodeFromString<JsonObject>(it)["mode"]?.jsonPrimitive?.content }}"
                        respond(
                            content = """{"sessionId":"s1-fork","title":"Main chat (fork)","cwd":"/home/u/app","provider":"agy","source":"memory","acpAttached":true,"messages":[{"id":"m-b","role":"fork_banner","text":"Forked"}]}""",
                            status = HttpStatusCode.Created,
                            headers = headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString()),
                        )
                    }
                    else -> respond(
                        content = """{"error":"unexpected ${req.url.encodedPath}"}""",
                        status = HttpStatusCode.NotFound,
                        headers = headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString()),
                    )
                }
            }
            val http = HttpClient(engine) { install(ContentNegotiation) { json(AgyJson) } }
            val store = AgyAppStore(
                storage = storage,
                scope = storeScope,
                apiFactory = { url, token, headers -> AgyApiClient(url, token, headers, httpClient = http) },
                socketClient = AcpSocketClient(storeScope, httpClient = http),
                terminalSocketClient = TerminalSocketClient(storeScope, httpClient = http),
                notifier = RecordingNotifier(),
                keepAlive = RecordingKeepAlive(),
            )
            awaitUntil { store.state.value.authenticated }

            // Per-device OpenCode gating: lin-1 supports OpenCode, local Hub does not -> switching sidebar device resets OpenCode filter
            assertTrue(store.state.value.isOpenCodeAvailableOnNode("lin-1"))
            assertFalse(store.state.value.isOpenCodeAvailableOnNode("local"))
            store.setSidebarDeviceFilter("lin-1")
            store.setProviderFilter(ProviderFilter.OpenCode)
            assertEquals(ProviderFilter.OpenCode, store.state.value.providerFilter)
            store.setSidebarDeviceFilter("local")
            assertEquals(ProviderFilter.All, store.state.value.providerFilter)

            // moveSessionToProject(sid, null) must send explicit empty string "" so AgyJson doesn't elide null
            store.moveSessionToProject("s1", null)
            awaitUntil { lastMetaBody != null }
            assertEquals("", lastMetaBody!!["projectId"]?.jsonPrimitive?.content)

            // Multi-file addAttachments enforces 6 MiB limit while keeping valid files
            val okFile = PromptAttachment(kind = "file", name = "notes.txt", mimeType = "text/plain", text = "hi", size = 2)
            val bigFile = PromptAttachment(kind = "file", name = "huge.bin", mimeType = "application/octet-stream", data = "AA==", size = 7 * 1024 * 1024)
            store.addAttachments(listOf(okFile, bigFile))
            assertEquals(1, store.state.value.pendingAttachments.size)
            assertEquals("notes.txt", store.state.value.pendingAttachments.first().name)
            assertTrue(store.state.value.errorMessage!!.contains("6 MiB"))

            // /fork deep triggers fork endpoint and activates forked chat
            store.selectSession("s1")
            awaitUntil { store.state.value.activeSessionId == "s1" && !store.state.value.loadingHistory }
            store.updateDraftText("/fork deep")
            store.sendPrompt()
            awaitUntil { store.state.value.activeSessionId == "s1-fork" }
            assertEquals("/api/sessions/s1/fork?mode=deep", lastForkPath)
            assertEquals("", store.state.value.draftText)
        } finally {
            storeScope.cancel()
        }
    }

    @Test
    fun phase3_settingsTabsStorageDevicesAndSaveCallback() = runBlocking {
        val storage = MemoryStorage().apply {
            saved = PersistedHostState(baseUrl = "https://agy.ko6lvm.org", token = "tok", sid = "sid1", expiresAt = 0L)
        }
        var revokedPreserveUsage: String? = null
        var nodeRevoked = false
        var failNextSave = false
        var savedSettingsJson = """{"localNodeLabel":"Hub","defaultMode":"turbo","cliToolPermission":"always","dangerouslySkipPermissions":false,"useG1Credits":false,"disableTelemetry":true,"syncGlobalCustomizations":true,"scratchRetentionDays":7,"chatCleanRetentionDays":30,"protectUnarchivedOnClean":true}"""
        val storeScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        try {
            val engine = MockEngine { req ->
                when (req.url.encodedPath) {
                    "/api/bootstrap" -> respond(
                        content = """{"version":"0.4.4","localNodeLabel":"Hub","nodes":[{"nodeId":"win-1","label":"Win Rig","online":true,"appVersion":"0.4.4"}],"projects":[{"id":"p-win","name":"WinApp","path":"C:/proj","nodeId":"win-1"}],"sessions":[{"sessionId":"s1","title":"Hub chat","cwd":"/home/u/app","provider":"agy","busy":false},{"sessionId":"s-win","title":"Win chat","cwd":"C:/proj","provider":"agy","nodeId":"win-1","projectId":"p-win","busy":false}]}""",
                        status = HttpStatusCode.OK,
                        headers = headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString()),
                    )
                    "/api/sessions" -> respond(
                        content = if (nodeRevoked) {
                            """{"sessions":[{"sessionId":"s1","title":"Hub chat","cwd":"/home/u/app","provider":"agy","busy":false}]}"""
                        } else {
                            """{"sessions":[{"sessionId":"s1","title":"Hub chat","cwd":"/home/u/app","provider":"agy","busy":false},{"sessionId":"s-win","title":"Win chat","cwd":"C:/proj","provider":"agy","nodeId":"win-1","projectId":"p-win","busy":false}]}"""
                        },
                        status = HttpStatusCode.OK,
                        headers = headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString()),
                    )
                    "/api/sessions/s1/history" -> respond(
                        content = """{"sessionId":"s1","provider":"agy","source":"disk","acpAttached":true,"hasDiskHistory":true,"messages":[]}""",
                        status = HttpStatusCode.OK,
                        headers = headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString()),
                    )
                    "/api/settings" -> {
                        if (req.method.value == "PUT") {
                            if (failNextSave) {
                                failNextSave = false
                                respond(
                                    content = """{"error":"Validation failed"}""",
                                    status = HttpStatusCode.BadRequest,
                                    headers = headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString()),
                                )
                            } else {
                                savedSettingsJson = """{"localNodeLabel":"Main Hub","defaultMode":"turbo","cliToolPermission":"always","dangerouslySkipPermissions":true,"useG1Credits":true,"disableTelemetry":true,"syncGlobalCustomizations":true,"scratchRetentionDays":7,"chatCleanRetentionDays":30,"protectUnarchivedOnClean":true}"""
                                respond(
                                    content = savedSettingsJson,
                                    status = HttpStatusCode.OK,
                                    headers = headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString()),
                                )
                            }
                        } else {
                            respond(
                                content = savedSettingsJson,
                                status = HttpStatusCode.OK,
                                headers = headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString()),
                            )
                        }
                    }
                    "/api/auth/sessions" -> respond(
                        content = """{"sessions":[{"sid":"sid1","deviceName":"Phone","active":true}]}""",
                        status = HttpStatusCode.OK,
                        headers = headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString()),
                    )
                    "/api/nodes" -> respond(
                        content = if (nodeRevoked) {
                            """{"localLabel":"Hub","nodes":[],"customizationsSummary":{"enabled":true,"bundleHash":"abc","counts":{"hasGeminiMd":true,"ruleFiles":2,"skills":1,"files":4,"totalBytes":1024}}}"""
                        } else {
                            """{"localLabel":"Hub","nodes":[{"nodeId":"win-1","label":"Win Rig","online":true,"appVersion":"0.4.4"}],"customizationsSummary":{"enabled":true,"bundleHash":"abc","counts":{"hasGeminiMd":true,"ruleFiles":2,"skills":1,"files":4,"totalBytes":1024}}}"""
                        },
                        status = HttpStatusCode.OK,
                        headers = headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString()),
                    )
                    "/api/storage/stats" -> respond(
                        content = """{"totalBytes":4096,"conversationsBytes":2048,"conversationCount":3,"brainTotalBytes":1024,"brainScratchBytes":512,"brainLogsBytes":256,"brainOtherBytes":256,"projectsBytes":512,"stateDbBytes":512,"ledger":{"liveTranscripts":3,"monitorEvents":5,"dbBytes":512}}""",
                        status = HttpStatusCode.OK,
                        headers = headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString()),
                    )
                    "/api/storage/cleanup" -> respond(
                        content = """{"dryRun":true,"scratchCandidates":[{"sessionId":"s1","scratchPath":"/tmp/s1","bytes":512}],"agyCandidates":[{"sessionId":"s2","rootSessionId":"s2","provider":"agy","bytes":1024}],"opencodeCandidates":[],"totalFreedBytes":1536}""",
                        status = HttpStatusCode.OK,
                        headers = headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString()),
                    )
                    "/api/usage/snapshot" -> respond(
                        content = """{"ok":true}""",
                        status = HttpStatusCode.OK,
                        headers = headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString()),
                    )
                    "/api/nodes/pair-code" -> respond(
                        content = """{"code":"PAIR-1234","nodeId":"mac-1","label":"MacBook"}""",
                        status = HttpStatusCode.OK,
                        headers = headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString()),
                    )
                    "/api/nodes/win-1" -> {
                        if (req.method.value == "DELETE") {
                            revokedPreserveUsage = req.url.parameters["preserveUsage"]
                            nodeRevoked = true
                            respond(
                                content = """{"ok":true}""",
                                status = HttpStatusCode.OK,
                                headers = headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString()),
                            )
                        } else {
                            respond(
                                content = """{"error":"method not allowed"}""",
                                status = HttpStatusCode.MethodNotAllowed,
                                headers = headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString()),
                            )
                        }
                    }
                    else -> respond(
                        content = """{"error":"unexpected ${req.url.encodedPath}"}""",
                        status = HttpStatusCode.NotFound,
                        headers = headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString()),
                    )
                }
            }
            val http = HttpClient(engine) { install(ContentNegotiation) { json(AgyJson) } }
            val store = AgyAppStore(
                storage = storage,
                scope = storeScope,
                apiFactory = { url, token, headers -> AgyApiClient(url, token, headers, httpClient = http) },
                socketClient = AcpSocketClient(storeScope, httpClient = http),
                terminalSocketClient = TerminalSocketClient(storeScope, httpClient = http),
                notifier = RecordingNotifier(),
                keepAlive = RecordingKeepAlive(),
            )
            awaitUntil { store.state.value.authenticated }

            // openSettings(Devices) opens Devices tab and loads nodes + customizationsSummary
            store.openSettings(SettingsTab.Devices)
            assertEquals(AppView.Settings, store.state.value.activeView)
            assertEquals(SettingsTab.Devices, store.state.value.settingsUi.activeTab)
            awaitUntil { store.state.value.settingsUi.customizationsSummary?.counts?.ruleFiles == 2 }

            // Switching to Storage auto-loads storage stats, and cleanup dry-run + snapshot report results
            store.setSettingsTab(SettingsTab.Storage)
            assertEquals(SettingsTab.Storage, store.state.value.settingsUi.activeTab)
            awaitUntil { store.state.value.settingsUi.storageStats?.totalBytes == 4096L }

            store.runStorageCleanup(StorageCleanupRequest(dryRun = true, includeScratch = true, includeConversations = true))
            awaitUntil { store.state.value.settingsUi.storageResultMessage?.startsWith("Preview:") == true }
            assertEquals("Preview: 1 scratch dirs, 1 idle chats eligible", store.state.value.settingsUi.storageResultMessage)

            store.snapshotUsageLedger()
            awaitUntil { store.state.value.settingsUi.storageResultMessage == "Usage snapshot saved to SQLite ledger" }

            // Pair code generation & shell command formatting (POSIX, PowerShell, CF Access)
            store.createPairCode(label = "MacBook")
            awaitUntil { store.state.value.settingsUi.pairDialog?.resolvedCode == "PAIR-1234" }
            val pairResp = PairCodeResponse(code = "PAIR-1234", nodeId = "mac-1", label = "MacBook")
            val posixCmd = formatPairCommand("https://agy.ko6lvm.org/", pairResp, "posix", includeCfAccess = false)
            assertEquals("""AGYREMOTE_PAIR_CODE="PAIR-1234" node server.js --spoke --hub "https://agy.ko6lvm.org"""", posixCmd)
            val psCfCmd = formatPairCommand("https://agy.ko6lvm.org", pairResp, "powershell", includeCfAccess = true)
            assertTrue(psCfCmd.contains("AGYREMOTE_CF_ACCESS_CLIENT_ID"))
            assertTrue(psCfCmd.contains("""${'$'}env:AGYREMOTE_PAIR_CODE="PAIR-1234""""))

            // Revoking a spoke with preserveUsage=true passes preserveUsage=1 and prunes node, sessions, projects
            store.revokeNode("win-1", preserveUsage = true)
            awaitUntil { store.state.value.nodes.isEmpty() }
            assertEquals("1", revokedPreserveUsage)
            assertTrue(store.state.value.sessions.none { it.nodeId == "win-1" })
            assertTrue(store.state.value.projects.none { it.nodeId == "win-1" })

            // saveServerSettings runs onSaved ONLY on success
            var savedCallbackCount = 0
            failNextSave = true
            store.saveServerSettings(buildJsonObject { put("localNodeLabel", "Bad") }) { savedCallbackCount++ }
            awaitUntil { !store.state.value.settingsUi.saving && store.state.value.settingsUi.statusMessage == "Validation failed" }
            assertEquals(0, savedCallbackCount)

            store.saveServerSettings(buildJsonObject { put("localNodeLabel", "Main Hub") }) { savedCallbackCount++ }
            awaitUntil { savedCallbackCount == 1 }
            assertEquals("Main Hub", store.state.value.localNodeLabel)
        } finally {
            storeScope.cancel()
        }
    }

    @Test
    fun phase4_usageSafetyMonitorsCalibrationAndRetiredProjects() = runBlocking {
        val storage = MemoryStorage().apply {
            saved = PersistedHostState(baseUrl = "https://agy.ko6lvm.org", token = "tok", sid = "sid1", expiresAt = 0L)
        }
        var lastUsageDevice: String? = null
        val storeScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        try {
            val engine = MockEngine { req ->
                when (req.url.encodedPath) {
                    "/api/bootstrap" -> respond(
                        content = """{"version":"0.4.4","localNodeLabel":"Hub","nodes":[{"nodeId":"win-1","label":"Win Rig","online":true,"appVersion":"0.4.4"}],"projects":[{"id":"p-live","name":"Live","cwd":"/home/u/live"}],"sessions":[{"sessionId":"s1","title":"Hub chat","cwd":"/home/u/live","provider":"agy","busy":false}]}""",
                        status = HttpStatusCode.OK,
                        headers = headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString()),
                    )
                    "/api/usage/overview" -> respond(
                        content = """{"windows":{"24h":{"since":"24h","calls":7,"chats_total":2,"total_cost_usd":1.25,"total_cost_excl_cache_usd":0.95}}}""",
                        status = HttpStatusCode.OK,
                        headers = headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString()),
                    )
                    "/api/usage" -> {
                        lastUsageDevice = req.url.parameters["device"]
                        respond(
                            content = """{"summary":{"chats_total":2,"calls":7,"total_tokens":12000,"cache_hit_ratio":0.6,"gemini_cost_usd":0.8,"claude_cost_usd":0.45,"total_cost_usd":1.25,"monitor_calls":3,"monitor_s2_calls":2,"monitor_s3_calls":1,"monitor_s3_triggered":1,"monitor_cost_usd":0.045,"monitor_s2_cost_usd":0.005,"monitor_s3_cost_usd":0.040,"monitor_tokens":900,"auto_switch_count":1,"auto_switch_penalty_usd":0.02},"nodes":[{"node_id":"local","label":"Hub","online":true,"cost_usd":0.80,"calls":5},{"node_id":"win-1","label":"Win Rig","online":true,"cost_usd":0.45,"calls":2}],"models":[{"model":"gemini-4-neon-high","base_model":"gemini-4-neon","effort":"high","pool":"gemini","calls":5,"total_tokens":9000,"cost_usd":0.8}],"chats":[{"cid":"c1","title":"Main Feature","project_name":"Live","calls_in_window":5,"total_tokens":9000,"gemini_cost":0.8,"claude_cost":0.0,"total_cost":0.8,"models":["gemini-4-neon"],"monitor_calls":2,"auto_switch_count":1,"subagent_count":1,"subagents":[{"cid":"c1-sub","agent_name":"researcher","calls_in_window":2,"total_tokens":1500,"total_cost":0.12}]}],"buckets":[{"index":0,"label":"12:00","gemini_cost":0.8,"claude_cost":0.45,"monitor_cost":0.045,"calls":7}],"rate_cards":[{"id":"gemini-4-neon","name":"Gemini 4 Neon","pool":"gemini","input":1.25,"cache_read":0.125,"output":5.0}]}""",
                            status = HttpStatusCode.OK,
                            headers = headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString()),
                        )
                    }
                    "/api/quota" -> respond(
                        content = """{"available":true,"calibrationPartial":true,"staleNodes":[{"node_id":"win-1","label":"Win Rig"}],"buckets":[{"id":"g5h","label":"Gemini 5h","pool":"gemini","window":"5h","remainingPct":65,"windowActive":true,"windowExpired":false,"burnLabel":"$0.80 burned","monitorCalls":2},{"id":"cwk","label":"Claude Weekly","pool":"claude","window":"weekly","remainingPct":100,"windowActive":false,"windowExpired":true}]}""",
                        status = HttpStatusCode.OK,
                        headers = headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString()),
                    )
                    "/api/usage/config" -> respond(
                        content = """{"gemini_5h_cap_usd":20.0,"gemini_weekly_cap_usd":80.0,"pricing_mode":"auto","collapsed_projects":["old-sandbox"]}""",
                        status = HttpStatusCode.OK,
                        headers = headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString()),
                    )
                    "/api/projects" -> respond(
                        content = """{"projects":[{"id":"p-live","name":"Live","hidden":false},{"id":"p-retired","name":"Retired App","hidden":true,"deletedOnDiskAt":"2026-12-01T00:00:00Z"},{"id":"p-merged","name":"Merged Old","hidden":true,"mergedIntoId":"p-live"}]}""",
                        status = HttpStatusCode.OK,
                        headers = headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString()),
                    )
                    else -> respond(
                        content = """{"error":"unexpected ${req.url.encodedPath}"}""",
                        status = HttpStatusCode.NotFound,
                        headers = headersOf(HttpHeaders.ContentType, ContentType.Application.Json.toString()),
                    )
                }
            }
            val http = HttpClient(engine) { install(ContentNegotiation) { json(AgyJson) } }
            val store = AgyAppStore(
                storage = storage,
                scope = storeScope,
                apiFactory = { url, token, headers -> AgyApiClient(url, token, headers, httpClient = http) },
                socketClient = AcpSocketClient(storeScope, httpClient = http),
                terminalSocketClient = TerminalSocketClient(storeScope, httpClient = http),
                notifier = RecordingNotifier(),
                keepAlive = RecordingKeepAlive(),
            )
            awaitUntil { store.state.value.authenticated }

            store.openView(AppView.Usage)
            awaitUntil { store.state.value.usageUi.usage != null && store.state.value.usageUi.quota != null }
            val uUi = store.state.value.usageUi
            val usageData = uUi.usage!!
            val quotaData = uUi.quota!!
            assertEquals(3, usageData.summary.monitorCalls)
            assertEquals(1, usageData.summary.monitorS3Triggered)
            assertEquals(0.045, usageData.summary.monitorCostUsd)
            assertEquals(1, usageData.chats.single().subagents.size)
            assertEquals("researcher", usageData.chats.single().subagents.single().agentName)
            assertTrue(quotaData.calibrationPartial)
            assertTrue(quotaData.buckets[1].windowExpired)
            assertEquals(listOf("old-sandbox"), uUi.config?.collapsedProjects)

            store.setUsageDevice("win-1")
            awaitUntil { lastUsageDevice == "win-1" }

            store.setUsageAutoRefresh(true)
            assertTrue(store.state.value.usageUi.autoRefreshEnabled)

            store.refreshRetiredProjects()
            awaitUntil { store.state.value.usageUi.retiredProjects.isNotEmpty() }
            assertEquals(listOf("p-retired"), store.state.value.usageUi.retiredProjects.map { it.id })
        } finally {
            storeScope.cancel()
        }
    }
}
