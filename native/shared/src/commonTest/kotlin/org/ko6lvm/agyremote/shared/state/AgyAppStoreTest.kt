package org.ko6lvm.agyremote.shared.state

import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import org.ko6lvm.agyremote.shared.HostStateStorage
import org.ko6lvm.agyremote.shared.model.NormalizedBlock
import org.ko6lvm.agyremote.shared.model.PermissionOption
import org.ko6lvm.agyremote.shared.model.PersistedHostState
import org.ko6lvm.agyremote.shared.model.SessionSummary
import org.ko6lvm.agyremote.shared.model.TurnMessage
import org.ko6lvm.agyremote.shared.model.WsEnvelope
import org.ko6lvm.agyremote.shared.net.AcpSocketClient
import kotlin.test.Test
import kotlin.test.assertEquals

private class MemoryStorage : HostStateStorage {
    var saved: PersistedHostState? = null
    override fun load(): PersistedHostState? = saved
    override fun save(state: PersistedHostState) { saved = state }
    override fun clear() { saved = null }
}

class AgyAppStoreTest {
    @Test
    fun groupsNonArchivedSessionsAndFiltersByProvider() {
        val state = AgyAppState(
            sessions = listOf(
                SessionSummary(sessionId = "1", title = "A", projectName = "agyremote", provider = "agy"),
                SessionSummary(sessionId = "2", title = "B", projectName = "agyremote", provider = "opencode"),
                SessionSummary(sessionId = "3", title = "C", projectName = "agyremote", provider = "agy", archived = true),
                SessionSummary(sessionId = "4", title = "D", projectName = "", provider = "agy"),
            ),
        )
        assertEquals(3, state.filteredSessions.size)
        assertEquals(setOf("agyremote", "Unassigned"), state.groupedSessions.keys)
        assertEquals(1, state.copy(providerFilter = ProviderFilter.OpenCode).filteredSessions.size)
    }

    @Test
    fun wsPermissionRequestAndResolveUpdateState() {
        val scope = TestScope(StandardTestDispatcher())
        val store = AgyAppStore(storage = MemoryStorage(), scope = scope, socketClient = AcpSocketClient(scope))

        store.applyWsEvent(
            WsEnvelope(
                type = "permission_request",
                requestId = "req-1",
                sessionId = "s-1",
                title = "Run git status",
                toolName = "bash",
                options = listOf(PermissionOption(optionId = "allow_once", name = "Allow once")),
            ),
        )
        assertEquals(1, store.state.value.pendingPermissions.size)
        assertEquals("Run git status", store.state.value.pendingPermissions.first().title)

        store.applyWsEvent(WsEnvelope(type = "permission_resolved", requestId = "req-1"))
        assertEquals(0, store.state.value.pendingPermissions.size)
    }

    @Test
    fun wsEnvelopeParsesNormalizedBlocks() {
        val raw = """{"type":"session_update","sessionId":"s1","message":{"id":"m1","role":"assistant","blocks":[{"id":"b1","type":"plan_mode","action":"enter","status":"completed","title":"Entered plan mode"}]}}"""
        val env = AcpSocketClient.parseWsEnvelope(raw)
        assertEquals("session_update", env?.type)
        assertEquals("plan_mode", env?.message?.blocks?.firstOrNull()?.type)
        assertEquals(
            NormalizedBlock(id = "b1", type = "plan_mode", action = "enter", status = "completed", title = "Entered plan mode"),
            env?.message?.blocks?.firstOrNull(),
        )
    }
}
