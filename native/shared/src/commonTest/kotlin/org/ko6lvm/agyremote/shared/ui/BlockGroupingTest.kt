package org.ko6lvm.agyremote.shared.ui

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.ko6lvm.agyremote.shared.model.NormalizedBlock
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs

class BlockGroupingTest {
    @Test
    fun groupsConsecutiveActivityBlocksWhileKeepingPlanModeStandalone() {
        val blocks = listOf(
            NormalizedBlock(type = "thinking", text = "Let me check"),
            NormalizedBlock(type = "reads", items = listOf(JsonObject(mapOf("file" to JsonPrimitive("a.kt"))), JsonObject(mapOf("file" to JsonPrimitive("b.kt"))))),
            NormalizedBlock(type = "commands", items = listOf(JsonObject(mapOf("command" to JsonPrimitive("npm test"))))),
            NormalizedBlock(type = "plan_mode", action = "enter", status = "done"),
            NormalizedBlock(type = "prose", markdown = "Here is the plan."),
        )

        val clusters = groupMessageBlocks(blocks)
        assertEquals(3, clusters.size)
        val act = assertIs<BlockCluster.ActivityRun>(clusters[0])
        assertEquals(3, act.blocks.size)
        assertEquals("Explored 2 files · Ran 1 command", summarizeActivityRun(act.blocks.map { it.first }))

        val plan = assertIs<BlockCluster.Standalone>(clusters[1])
        assertEquals("plan_mode", plan.block.type)

        val prose = assertIs<BlockCluster.Standalone>(clusters[2])
        assertEquals("prose", prose.block.type)
    }
}
