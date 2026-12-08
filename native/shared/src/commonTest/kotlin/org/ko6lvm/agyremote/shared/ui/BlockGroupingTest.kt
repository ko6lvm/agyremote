package org.ko6lvm.agyremote.shared.ui

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.ko6lvm.agyremote.shared.model.ChecklistStep
import org.ko6lvm.agyremote.shared.model.LiveChecklist
import org.ko6lvm.agyremote.shared.model.NormalizedBlock
import org.ko6lvm.agyremote.shared.model.TurnMessage
import org.ko6lvm.agyremote.shared.model.TurnMetrics
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertTrue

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

        // resolveFallbackChecklist suppresses fallback when an earlier assistant turn already carries a checklist block
        val turn1WithChecklist = TurnMessage(id = "m1", role = "assistant", blocks = blocks)
        val turn2Plain = TurnMessage(id = "m2", role = "assistant", blocks = listOf(NormalizedBlock(type = "prose", markdown = "Follow-up")))
        assertEquals(null, resolveFallbackChecklist(listOf(turn1WithChecklist, turn2Plain), live))
        assertEquals(live, resolveFallbackChecklist(listOf(turn2Plain), live))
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

    @Test
    fun autocollapsesLongHumanLogdumpsAndBuildsInlineTurnMetricsView() {
        assertFalse(getUserCollapseInfo("Quick prompt").collapsible)
        val longLog = (1..20).joinToString("\n") { "[ERROR] step $it failed" }
        val info = getUserCollapseInfo(longLog)
        assertTrue(info.collapsible)
        assertEquals(20, info.lineCount)
        val preview = buildUserPreviewMarkdown(longLog)
        assertTrue(preview.contains("step 1"))
        assertFalse(preview.contains("step 20"))

        val fenced = "```log\n$longLog\n```"
        assertTrue(buildUserPreviewMarkdown(fenced).trimEnd().endsWith("```"))

        val msg = TurnMessage(
            id = "turn-1-m-1",
            role = "assistant",
            durationMs = 4200L,
            ttftMs = 850L,
            turnMetrics = TurnMetrics(
                ttftMs = 850L,
                inputTokens = 4000L,
                cacheReadTokens = 16000L,
                outputTokens = 280L,
                totalTokens = 20280L,
                contextTokens = 20280L,
                steps = 1,
                cacheHitPct = 80,
                outputTokPerSec = 84,
                estCostUsd = 0.0186,
            ),
        )
        val mv = buildTurnMetricsView(msg)
        assertEquals("4s", mv.durationLabel)
        assertEquals(listOf("TTFT 850ms", "20.3K tok", "280 out", "84 tok/s"), mv.inlineExtras)
        assertTrue(mv.hasDetailToggle)
        assertTrue(mv.detailText.contains("Cache 16.0K (80%)"))
    }

    @Test
    fun truncatesLongEditPathsAndParsesUnifiedDiffFallback() {
        assertEquals("lib/acp_bridge.js", truncatePathTail("lib/acp_bridge.js", 40))
        val deepPath = "native/shared/src/commonMain/kotlin/org/ko6lvm/agyremote/shared/ui/BlockRenderers.kt"
        val truncated = truncatePathTail(deepPath, 40)
        assertTrue(truncated.startsWith("…"))
        assertTrue(truncated.endsWith("BlockRenderers.kt"))
        assertTrue(truncated.length <= 40)

        val rawDiff = """
            --- a/foo.kt
            +++ b/foo.kt
            @@ -10,2 +10,3 @@
             val a = 1
            -val b = 2
            +val b = 3
            +val c = 4
        """.trimIndent()
        val parsed = parseUnifiedDiffFallback(rawDiff)
        assertEquals(5, parsed.size)
        assertEquals("hunk", parsed[0].kind)
        assertEquals("ctx", parsed[1].kind)
        assertEquals("10", parsed[1].oldLineStr)
        assertEquals("10", parsed[1].newLineStr)
        assertEquals("del", parsed[2].kind)
        assertEquals("11", parsed[2].oldLineStr)
        assertEquals("add", parsed[3].kind)
        assertEquals("11", parsed[3].newLineStr)
        assertEquals("add", parsed[4].kind)
        assertEquals("12", parsed[4].newLineStr)
    }

    @Test
    fun resolvesPlanModeEnterExitAndPendingCopy() {
        val enterPending = resolvePlanModeBannerCopy(isEnter = true, status = "pending", fallbackTitle = "")
        assertEquals("Entering plan mode...", enterPending.title)
        assertEquals("", enterPending.caption)

        val enterInProgress = resolvePlanModeBannerCopy(isEnter = true, status = "in_progress", fallbackTitle = "Custom")
        assertEquals("Entering plan mode...", enterInProgress.title)
        assertEquals("", enterInProgress.caption)

        val enterCompletedDefault = resolvePlanModeBannerCopy(isEnter = true, status = "completed", fallbackTitle = "")
        assertEquals("Entered plan mode", enterCompletedDefault.title)
        assertEquals("", enterCompletedDefault.caption)

        val enterCompletedCustom = resolvePlanModeBannerCopy(
            isEnter = true,
            status = "completed",
            fallbackTitle = "Entered planning",
        )
        assertEquals("Entered planning", enterCompletedCustom.title)
        assertEquals("", enterCompletedCustom.caption)

        val exitPending = resolvePlanModeBannerCopy(isEnter = false, status = "pending", fallbackTitle = "")
        assertEquals("Entering execution mode...", exitPending.title)
        assertEquals("", exitPending.caption)

        val exitCompleted = resolvePlanModeBannerCopy(isEnter = false, status = "completed", fallbackTitle = "Ignored")
        assertEquals("Entered execution mode", exitCompleted.title)
        assertEquals("", exitCompleted.caption)
    }

    @Test
    fun detectsEnterAndExitPlanModeToolBlocksWithMixedCasingAndSpaces() {
        val enterSpaced = NormalizedBlock(type = "tool", name = "Enter Plan Mode", status = "done")
        val enterByTitle = NormalizedBlock(type = "tool", name = "tool", title = "Enter Plan Mode", status = "done")
        val exitHyphen = NormalizedBlock(type = "tool", name = "exit-plan-mode", status = "done")
        val regularTool = NormalizedBlock(type = "tool", name = "read_file", status = "done")

        assertTrue(isPlanModeBlock(enterSpaced))
        assertTrue(isPlanModeBlock(enterByTitle))
        assertTrue(isPlanModeBlock(exitHyphen))
        assertFalse(isPlanModeBlock(regularTool))

        assertFalse(isActivityBlock(enterSpaced))
        assertFalse(isActivityBlock(enterByTitle))
        assertFalse(isActivityBlock(exitHyphen))
        assertTrue(isActivityBlock(regularTool))
    }
}
