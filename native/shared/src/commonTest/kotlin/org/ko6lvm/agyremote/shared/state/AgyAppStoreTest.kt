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
import org.ko6lvm.agyremote.shared.model.ChecklistStep
import org.ko6lvm.agyremote.shared.model.LiveChecklist
import org.ko6lvm.agyremote.shared.model.NormalizedBlock
import org.ko6lvm.agyremote.shared.model.PermissionOption
import org.ko6lvm.agyremote.shared.model.PersistedAppPreferences
import org.ko6lvm.agyremote.shared.model.PersistedHostState
import org.ko6lvm.agyremote.shared.model.SessionSummary
import org.ko6lvm.agyremote.shared.model.TurnMessage
import org.ko6lvm.agyremote.shared.model.TurnMetrics
import org.ko6lvm.agyremote.shared.model.WsEnvelope
import org.ko6lvm.agyremote.shared.model.isGenericSessionTitle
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
}
