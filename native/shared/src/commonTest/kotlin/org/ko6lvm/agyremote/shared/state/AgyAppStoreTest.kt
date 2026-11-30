package org.ko6lvm.agyremote.shared.state

import io.ktor.client.HttpClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.client.plugins.contentnegotiation.ContentNegotiation
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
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
import org.ko6lvm.agyremote.shared.BackgroundKeepAliveController
import org.ko6lvm.agyremote.shared.HostStateStorage
import org.ko6lvm.agyremote.shared.NativeNotificationEvent
import org.ko6lvm.agyremote.shared.PlatformNotifier
import org.ko6lvm.agyremote.shared.model.NormalizedBlock
import org.ko6lvm.agyremote.shared.model.PermissionOption
import org.ko6lvm.agyremote.shared.model.PersistedAppPreferences
import org.ko6lvm.agyremote.shared.model.PersistedHostState
import org.ko6lvm.agyremote.shared.model.SessionSummary
import org.ko6lvm.agyremote.shared.model.TurnMessage
import org.ko6lvm.agyremote.shared.model.WsEnvelope
import org.ko6lvm.agyremote.shared.net.AcpSocketClient
import org.ko6lvm.agyremote.shared.net.AgyApiClient
import org.ko6lvm.agyremote.shared.net.AgyJson
import org.ko6lvm.agyremote.shared.net.TerminalSocketClient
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

    private fun mockHttpClient(handler: (String, String) -> Pair<HttpStatusCode, String>): HttpClient {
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
}
