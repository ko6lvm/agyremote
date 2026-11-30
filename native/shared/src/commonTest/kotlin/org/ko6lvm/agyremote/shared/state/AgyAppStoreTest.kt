package org.ko6lvm.agyremote.shared.state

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
import org.ko6lvm.agyremote.shared.net.TerminalSocketClient
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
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
}
