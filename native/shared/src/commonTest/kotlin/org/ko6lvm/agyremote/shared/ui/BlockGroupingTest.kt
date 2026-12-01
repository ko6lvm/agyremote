package org.ko6lvm.agyremote.shared.ui

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.ko6lvm.agyremote.shared.model.ChecklistStep
import org.ko6lvm.agyremote.shared.model.LiveChecklist
import org.ko6lvm.agyremote.shared.model.NormalizedBlock
import org.ko6lvm.agyremote.shared.model.TurnMessage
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
        assertEquals("Thought · Explored 2 files · Ran 1 command", summarizeActivityRun(act.blocks.map { it.first }))

        val plan = assertIs<BlockCluster.Standalone>(clusters[1])
        assertEquals("plan_mode", plan.block.type)

        val prose = assertIs<BlockCluster.Standalone>(clusters[2])
        assertEquals("prose", prose.block.type)
    }

    @Test
    fun collapsesEditsIntoActivityRunWithDiffStatsAndStatus() {
        val blocks = listOf(
            NormalizedBlock(type = "reads", items = listOf(JsonObject(mapOf("file" to JsonPrimitive("lib/acp_bridge.js"))))),
            NormalizedBlock(type = "edit", file = "lib/acp_bridge.js", addCount = 87, delCount = 9, status = "completed"),
            NormalizedBlock(type = "edit", file = "lib/acp_bridge.js", addCount = 4, delCount = 1, status = "completed"),
            NormalizedBlock(type = "commands", items = listOf(JsonObject(mapOf("command" to JsonPrimitive("npm test"), "exitCode" to JsonPrimitive(0))))),
            NormalizedBlock(type = "prose", markdown = "Updated."),
        )

        val clusters = groupMessageBlocks(blocks)
        assertEquals(2, clusters.size)
        val act = assertIs<BlockCluster.ActivityRun>(clusters[0])
        assertEquals(4, act.blocks.size)

        val details = summarizeActivityRunDetails(act.blocks.map { it.first })
        assertEquals("Explored 1 file · Ran 1 command · Edited 2 files", details.label)
        assertEquals("done", details.status)
        assertEquals(2, details.editFiles)
        assertEquals(91, details.addTotal)
        assertEquals(10, details.delTotal)

        // Pending / failed status propagates from edit blocks too
        val pendingDetails = summarizeActivityRunDetails(
            listOf(NormalizedBlock(type = "edit", file = "a.kt", addCount = 1, status = "in_progress")),
        )
        assertEquals("pending", pendingDetails.status)
        val failedDetails = summarizeActivityRunDetails(
            listOf(NormalizedBlock(type = "edit", file = "a.kt", status = "failed")),
        )
        assertEquals("failed", failedDetails.status)
    }

    @Test
    fun extractsChecklistToBottomOfTurnWithoutFragmentingActivityRuns() {
        val blocks = listOf(
            NormalizedBlock(type = "reads", items = listOf(JsonObject(mapOf("file" to JsonPrimitive("a.kt"))))),
            NormalizedBlock(
                type = "checklist",
                title = "Turn Plan",
                steps = listOf(
                    ChecklistStep("Step 1", "done"),
                    ChecklistStep("Step 2", "in_progress"),
                ),
            ),
            NormalizedBlock(type = "commands", items = listOf(JsonObject(mapOf("command" to JsonPrimitive("gradle test"))))),
            NormalizedBlock(type = "prose", markdown = "All done."),
        )

        val split = extractTurnFlowAndChecklist(blocks, isLastAssistant = false, fallbackChecklist = null)
        assertEquals(3, split.flowBlocks.size)
        assertEquals(2, split.checklistSteps.size)
        assertEquals("1/2 steps", formatChecklistSummary(split.checklistSteps))

        // Reads + commands stay merged into a single activity run since mid-turn checklist was extracted
        val clusters = groupMessageBlocks(split.flowBlocks)
        assertEquals(2, clusters.size)
        assertIs<BlockCluster.ActivityRun>(clusters[0])
        assertEquals("prose", assertIs<BlockCluster.Standalone>(clusters[1]).block.type)

        // Fallback liveChecklist attaches only on the last assistant message
        val live = LiveChecklist(title = "Current Turn Plan", steps = listOf(ChecklistStep("Ship", "done")))
        val lastSplit = extractTurnFlowAndChecklist(listOf(NormalizedBlock(type = "prose", markdown = "Done")), isLastAssistant = true, fallbackChecklist = live)
        assertEquals(1, lastSplit.checklistSteps.size)
        val olderSplit = extractTurnFlowAndChecklist(listOf(NormalizedBlock(type = "prose", markdown = "Old")), isLastAssistant = false, fallbackChecklist = live)
        assertEquals(0, olderSplit.checklistSteps.size)
    }

    @Test
    fun derivesLiveWorkingPhaseMatchingWebPriority() {
        assertEquals(
            WorkingPhase("Compacting context", "", "compacting"),
            deriveWorkingPhase(emptyList(), compacting = true),
        )
        assertEquals(
            WorkingPhase("Waiting for approval", "", "waiting"),
            deriveWorkingPhase(emptyList(), hasPendingPermissions = true),
        )
        assertEquals(
            WorkingPhase("Thinking", "", "thinking"),
            deriveWorkingPhase(listOf(TurnMessage(role = "assistant", blocks = listOf(NormalizedBlock(type = "thinking", text = "Analyzing"))))),
        )
        assertEquals(
            WorkingPhase("Editing file", "src/App.kt", "edit"),
            deriveWorkingPhase(listOf(TurnMessage(role = "assistant", blocks = listOf(NormalizedBlock(type = "edit", file = "src/App.kt", status = "in_progress"))))),
        )
        assertEquals(
            WorkingPhase("Running command", "npm test", "command"),
            deriveWorkingPhase(
                listOf(
                    TurnMessage(
                        role = "assistant",
                        blocks = listOf(
                            NormalizedBlock(
                                type = "commands",
                                items = listOf(JsonObject(mapOf("command" to JsonPrimitive("npm test"), "status" to JsonPrimitive("in_progress")))),
                            ),
                        ),
                    ),
                ),
            ),
        )
        assertEquals(
            WorkingPhase("Writing response", "", "writing"),
            deriveWorkingPhase(listOf(TurnMessage(role = "assistant", blocks = listOf(NormalizedBlock(type = "prose", markdown = "Hello"))))),
        )
    }
}
