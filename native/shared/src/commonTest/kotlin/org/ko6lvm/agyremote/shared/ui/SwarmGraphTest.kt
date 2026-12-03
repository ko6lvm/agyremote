package org.ko6lvm.agyremote.shared.ui

import org.ko6lvm.agyremote.shared.model.SwarmBoardMessage
import org.ko6lvm.agyremote.shared.model.SwarmMember
import org.ko6lvm.agyremote.shared.model.SwarmStateResponse
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class SwarmGraphTest {

    private fun sampleSwarm(): SwarmStateResponse = SwarmStateResponse(
        available = true,
        swarmId = "s-test",
        title = "Audit Swarm",
        latestSeq = 3,
        workingCount = 1,
        waitingCount = 1,
        killedCount = 1,
        members = listOf(
            SwarmMember(
                name = "coordinator",
                conversationId = "s-test",
                role = "coordinator",
                modelLabel = "Gemini 4 Neon",
                status = "working",
                lastReadSeq = 3,
                postCount = 2,
            ),
            SwarmMember(
                name = "worker-1",
                conversationId = "cid-1",
                role = "worker",
                modelLabel = "Claude Opus 5.5",
                workspaceMode = "share",
                status = "waiting",
                wakeMode = "mentions",
                lastReadSeq = 2,
                postCount = 1,
            ),
            SwarmMember(
                name = "worker-2",
                conversationId = "cid-2",
                role = "worker",
                modelLabel = "Gemini 4 Carbon",
                status = "killed",
                killed = true,
                lastReadSeq = 3,
                postCount = 0,
            ),
        ),
        messages = listOf(
            SwarmBoardMessage(
                seq = 1,
                agent = "coordinator",
                role = "coordinator",
                text = "@worker-1 @worker-1 please audit",
                time = "2026-12-01 20:00:05",
                kind = "brief",
                mentions = listOf("worker-1", "worker-1"),
            ),
            SwarmBoardMessage(
                seq = 2,
                agent = "worker-1",
                role = "worker",
                text = "@coordinator done; ignored @SerialName @electric-sql @worker-1",
                time = "2026-12-01 20:01:10",
                kind = null,
                mentions = listOf("coordinator", "SerialName", "electric-sql", "worker-1"),
            ),
            SwarmBoardMessage(
                seq = 3,
                agent = "coordinator",
                role = "coordinator",
                text = "@all wrapping up",
                time = "2026-12-01 20:02:00",
                kind = null,
                mentions = listOf("all"),
            ),
        ),
    )

    @Test
    fun buildSwarmGraphSnapshotFiltersNonMembersHandlesBroadcastsAndReverseEdges() {
        val snap = buildSwarmGraphSnapshot(sampleSwarm(), maxSeq = null)
        assertTrue(snap.isLive)
        assertEquals(3, snap.nodes.size)
        assertEquals(3, snap.effectiveSeq)
        assertNull(snap.nodeByName["SerialName"])
        assertNull(snap.nodeByName["electric-sql"])

        // Coordinator stays centered for >= 3 nodes
        val coord = snap.nodeByName.getValue("coordinator")
        assertEquals(230f, coord.x)
        assertEquals(140f, coord.y)
        assertEquals(SwarmColorSlot.Coordinator, coord.colorSlot)

        val cToW1 = snap.edges.first { it.key == "coordinator->worker-1" }
        assertEquals(2, cToW1.count) // seq 1 direct + seq 3 @all
        assertTrue(cToW1.hasReverse)
        assertTrue(cToW1.isActive)

        val w1ToC = snap.edges.first { it.key == "worker-1->coordinator" }
        assertEquals(1, w1ToC.count)
        assertTrue(w1ToC.hasReverse)
        assertFalse(w1ToC.isActive)

        val cToW2 = snap.edges.first { it.key == "coordinator->worker-2" }
        assertEquals(1, cToW2.count)
        assertTrue(cToW2.isBroadcast)
        assertTrue(cToW2.isActive)
    }

    @Test
    fun buildSwarmGraphSnapshotTracksChronologicalPlaybackAndUnseenMembers() {
        val snap1 = buildSwarmGraphSnapshot(sampleSwarm(), maxSeq = 1)
        assertFalse(snap1.isLive)
        assertEquals(1, snap1.effectiveSeq)
        assertEquals(0, snap1.activeIndex)
        assertEquals(1, snap1.edges.size)
        assertEquals("coordinator->worker-1", snap1.edges[0].key)
        assertTrue(snap1.nodeByName.getValue("coordinator").isActiveSender)
        assertTrue(snap1.nodeByName.getValue("worker-1").isActiveTarget)
        assertFalse(snap1.nodeByName.getValue("worker-2").seen)

        val msgs = sampleSwarm().messages
        assertEquals(2, stepSwarmSeq(msgs, null, -1))
        assertEquals(1, stepSwarmSeq(msgs, 2, -1))
        assertEquals(1, stepSwarmSeq(msgs, 1, -1))
        assertEquals(2, stepSwarmSeq(msgs, 1, 1))
        assertNull(stepSwarmSeq(msgs, 2, 1)) // returns to Live at final message
    }

    @Test
    fun handlesZeroMessageAndTwoNodeSwarmsCleanly() {
        val emptySwarm = SwarmStateResponse(
            available = true,
            members = listOf(SwarmMember(name = "coordinator", role = "coordinator", status = "stopped")),
            messages = emptyList(),
        )
        val snapEmpty = buildSwarmGraphSnapshot(emptySwarm, null)
        assertEquals(1, snapEmpty.nodes.size)
        assertEquals(0, snapEmpty.edges.size)
        assertNull(snapEmpty.activeMsg)

        val twoSwarm = SwarmStateResponse(
            available = true,
            members = listOf(
                SwarmMember(name = "coordinator", role = "coordinator"),
                SwarmMember(name = "solo-worker", role = "worker"),
            ),
            messages = emptyList(),
        )
        val snapTwo = buildSwarmGraphSnapshot(twoSwarm, null)
        assertEquals(120f, snapTwo.nodeByName.getValue("coordinator").x)
        assertEquals(340f, snapTwo.nodeByName.getValue("solo-worker").x)
    }

    @Test
    fun collapsePreviewClosesOpenCodeFenceAndFormatsShortTime() {
        val longBody = buildString {
            appendLine("@coordinator Details:")
            appendLine("```kotlin")
            for (i in 1..16) appendLine("val x$i = $i")
            appendLine("```")
        }
        val info = getSwarmCollapseInfo(longBody)
        assertTrue(info.collapsible)
        val preview = buildSwarmPreviewMarkdown(longBody)
        assertTrue(preview.endsWith("```"))

        assertEquals("20:01:10", formatSwarmShortTime("2026-12-01 20:01:10"))
        assertEquals("20:00", formatSwarmShortTime("20:00"))
        assertEquals("", formatSwarmShortTime(""))
    }
}
