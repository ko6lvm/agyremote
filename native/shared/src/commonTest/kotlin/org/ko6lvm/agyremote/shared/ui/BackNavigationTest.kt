package org.ko6lvm.agyremote.shared.ui

import org.ko6lvm.agyremote.shared.BrowserBackController
import org.ko6lvm.agyremote.shared.model.SlashCommandItem
import org.ko6lvm.agyremote.shared.state.AppView
import org.ko6lvm.agyremote.shared.state.InspectorTab
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class BackNavigationTest {

    @Test
    fun unauthenticatedAndBiometricLockAlwaysDeferToSystem() {
        val unauth = BackNavigationSnapshot(
            authenticated = false,
            activeView = AppView.Settings,
            inspectorVisible = true,
            slashMenuVisible = true,
        )
        assertEquals(BackAction.DelegateToSystemOrDrawer, resolveBackAction(unauth))

        val locked = BackNavigationSnapshot(
            authenticated = true,
            biometricLocked = true,
            activeView = AppView.Usage,
            inspectorVisible = true,
        )
        assertEquals(BackAction.DelegateToSystemOrDrawer, resolveBackAction(locked))
    }

    @Test
    fun openDrawerAlwaysYieldsToMaterial3DrawerPredictiveBack() {
        for (view in AppView.entries) {
            val snap = BackNavigationSnapshot(
                authenticated = true,
                drawerOpen = true,
                activeView = view,
                inspectorVisible = true,
                inspectorTab = InspectorTab.Browser,
                browserCanGoBack = true,
                slashMenuVisible = true,
            )
            assertEquals(
                BackAction.DelegateToSystemOrDrawer,
                resolveBackAction(snap),
                "Open drawer must yield to Material 3 DrawerPredictiveBackHandler on $view",
            )
        }
    }

    @Test
    fun enforcesFullPriorityLadderAndPredictiveShiftFlags() {
        // 1. Usage / Settings return to Chat with predictive shift
        val usage = resolveBackAction(
            BackNavigationSnapshot(
                authenticated = true,
                activeView = AppView.Usage,
                inspectorVisible = true,
                slashMenuVisible = true,
            ),
        )
        assertEquals(BackAction.ReturnToChat, usage)
        assertTrue(usage.supportsPredictiveShift)

        val settings = resolveBackAction(
            BackNavigationSnapshot(authenticated = true, activeView = AppView.Settings),
        )
        assertEquals(BackAction.ReturnToChat, settings)
        assertTrue(settings.supportsPredictiveShift)

        // 2. Inspector Browser tab with WebView history steps back inside WebView (no surface shift)
        val browserBack = resolveBackAction(
            BackNavigationSnapshot(
                authenticated = true,
                inspectorVisible = true,
                inspectorTab = InspectorTab.Browser,
                browserCanGoBack = true,
                inspectorHasOpenFile = true,
                slashMenuVisible = true,
            ),
        )
        assertEquals(BackAction.BrowserGoBack, browserBack)
        assertFalse(browserBack.supportsPredictiveShift)

        // 3. Inspector Browser tab without WebView history closes Inspector
        val browserAtRoot = resolveBackAction(
            BackNavigationSnapshot(
                authenticated = true,
                inspectorVisible = true,
                inspectorTab = InspectorTab.Browser,
                browserCanGoBack = false,
            ),
        )
        assertEquals(BackAction.CloseInspector, browserAtRoot)
        assertTrue(browserAtRoot.supportsPredictiveShift)

        // 4. Inspector Files tab with open file closes file viewer first
        val closeFile = resolveBackAction(
            BackNavigationSnapshot(
                authenticated = true,
                inspectorVisible = true,
                inspectorTab = InspectorTab.Files,
                inspectorHasOpenFile = true,
            ),
        )
        assertEquals(BackAction.CloseWorkspaceFile, closeFile)
        assertTrue(closeFile.supportsPredictiveShift)

        // 5. Inspector Files tab without open file closes Inspector
        val filesTree = resolveBackAction(
            BackNavigationSnapshot(
                authenticated = true,
                inspectorVisible = true,
                inspectorTab = InspectorTab.Files,
                inspectorHasOpenFile = false,
            ),
        )
        assertEquals(BackAction.CloseInspector, filesTree)

        // 6. Other Inspector tabs close Inspector directly (even if stale file/browser flags are true)
        for (tab in listOf(InspectorTab.Environment, InspectorTab.Changes, InspectorTab.Swarm, InspectorTab.Terminal)) {
            val act = resolveBackAction(
                BackNavigationSnapshot(
                    authenticated = true,
                    inspectorVisible = true,
                    inspectorTab = tab,
                    inspectorHasOpenFile = true,
                    browserCanGoBack = true,
                ),
            )
            assertEquals(BackAction.CloseInspector, act, "Tab $tab should close Inspector directly")
        }

        // 7. Composer slash menu dismisses without predictive surface shift
        val slash = resolveBackAction(
            BackNavigationSnapshot(
                authenticated = true,
                activeView = AppView.Chat,
                inspectorVisible = false,
                slashMenuVisible = true,
            ),
        )
        assertEquals(BackAction.DismissSlashMenu, slash)
        assertFalse(slash.supportsPredictiveShift)

        // 8. Root Chat defers to Android OS (predictive back-to-home)
        val rootChat = resolveBackAction(BackNavigationSnapshot(authenticated = true))
        assertEquals(BackAction.DelegateToSystemOrDrawer, rootChat)
        assertFalse(rootChat.supportsPredictiveShift)
    }

    @Test
    fun multiStepStepTimelineAndOpenFileJourneysUnwindCleanly() {
        // Journey A: Inspector (Environment) -> Step Timeline (Usage) -> Back -> Inspector -> Back -> Chat -> Back -> OS
        var snap = BackNavigationSnapshot(
            authenticated = true,
            activeView = AppView.Usage,
            inspectorVisible = true,
            inspectorTab = InspectorTab.Environment,
        )
        assertEquals(BackAction.ReturnToChat, resolveBackAction(snap))
        snap = snap.copy(activeView = AppView.Chat)
        assertEquals(BackAction.CloseInspector, resolveBackAction(snap))
        snap = snap.copy(inspectorVisible = false)
        assertEquals(BackAction.DelegateToSystemOrDrawer, resolveBackAction(snap))

        // Journey B: Chat -> File Link (Inspector Files openFile) -> Back -> Files Tree -> Back -> Chat -> Back -> OS
        var fileSnap = BackNavigationSnapshot(
            authenticated = true,
            activeView = AppView.Chat,
            inspectorVisible = true,
            inspectorTab = InspectorTab.Files,
            inspectorHasOpenFile = true,
        )
        assertEquals(BackAction.CloseWorkspaceFile, resolveBackAction(fileSnap))
        fileSnap = fileSnap.copy(inspectorHasOpenFile = false)
        assertEquals(BackAction.CloseInspector, resolveBackAction(fileSnap))
        fileSnap = fileSnap.copy(inspectorVisible = false)
        assertEquals(BackAction.DelegateToSystemOrDrawer, resolveBackAction(fileSnap))
    }

    @Test
    fun browserBackControllerTracksLifecycleAndDispatchesGoBack() {
        val controller = BrowserBackController()
        assertFalse(controller.canGoBack)
        assertFalse(controller.goBack())

        var backCalls = 0
        controller.attach(canGoBackInitial = false) {
            backCalls += 1
        }
        assertFalse(controller.canGoBack)
        assertFalse(controller.goBack())
        assertEquals(0, backCalls)

        controller.updateCanGoBack(true)
        assertTrue(controller.canGoBack)
        assertTrue(controller.goBack())
        assertEquals(1, backCalls)

        controller.detach()
        assertFalse(controller.canGoBack)
        assertFalse(controller.goBack())
        assertEquals(1, backCalls)
    }

    @Test
    fun computeSlashMatchesHonorsDismissalAndReopensOnEdit() {
        val commands = listOf(
            SlashCommandItem("/plan", "Plan mode"),
            SlashCommandItem("/fork", "Fork chat"),
            SlashCommandItem("/compact", "Compact history"),
        )

        assertEquals(3, computeSlashMatches("/", commands).size)
        assertEquals(listOf("/fork"), computeSlashMatches("/f", commands).map { it.name })
        assertTrue(computeSlashMatches("/fork ", commands).isEmpty())
        assertTrue(computeSlashMatches("/fork\n", commands).isEmpty())
        assertTrue(computeSlashMatches("hello", commands).isEmpty())

        // Back dismissal hides menu for exact draft without clearing text
        assertTrue(computeSlashMatches("/", commands, dismissedForDraft = "/").isEmpty())
        // Editing the draft immediately re-enables autocomplete
        assertEquals(listOf("/fork"), computeSlashMatches("/f", commands, dismissedForDraft = "/").map { it.name })
    }
}
