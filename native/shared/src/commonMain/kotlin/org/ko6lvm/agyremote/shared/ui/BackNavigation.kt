package org.ko6lvm.agyremote.shared.ui

import org.ko6lvm.agyremote.shared.model.SlashCommandItem
import org.ko6lvm.agyremote.shared.state.AppView
import org.ko6lvm.agyremote.shared.state.InspectorTab

/**
 * Pure-Kotlin snapshot of all back-navigable UI surfaces inside the native app shell.
 * Kept free of Android/Compose framework types so every priority transition is
 * deterministically unit-testable in KMP `commonTest`.
 */
data class BackNavigationSnapshot(
    val authenticated: Boolean,
    val biometricLocked: Boolean = false,
    val drawerOpen: Boolean = false,
    val activeView: AppView = AppView.Chat,
    val inspectorVisible: Boolean = false,
    val inspectorTab: InspectorTab = InspectorTab.Environment,
    val inspectorHasOpenFile: Boolean = false,
    val browserCanGoBack: Boolean = false,
    val slashMenuVisible: Boolean = false,
)

/**
 * Resolved action for a system Back button press or Back edge swipe.
 */
sealed interface BackAction {
    /** Whether full-screen predictive back gesture shift/scale feedback should apply. */
    val supportsPredictiveShift: Boolean get() = false

    /**
     * Leave `PlatformPredictiveBackHandler` disabled so Android handles the gesture natively:
     * - When `drawerOpen == true`, Material 3 `ModalDrawerSheet(drawerState)` owns the gesture
     *   via `DrawerPredictiveBackHandler`.
     * - Otherwise (root Chat, ConnectScreen, BiometricUnlockScreen), Android OS plays the native
     *   predictive back-to-home animation and backgrounds the app.
     */
    data object DelegateToSystemOrDrawer : BackAction

    data object ReturnToChat : BackAction {
        override val supportsPredictiveShift: Boolean = true
    }

    data object BrowserGoBack : BackAction

    data object CloseWorkspaceFile : BackAction {
        override val supportsPredictiveShift: Boolean = true
    }

    data object CloseInspector : BackAction {
        override val supportsPredictiveShift: Boolean = true
    }

    data object DismissSlashMenu : BackAction
}

/**
 * Authoritative universal Back priority resolver (highest precedence first):
 * 1. Unauthenticated / Biometric lock -> OS default exit.
 * 2. Open mobile navigation drawer -> Material 3 `DrawerPredictiveBackHandler`.
 * 3. Non-Chat top-level views (`Usage` / `Settings`) -> return to `Chat`
 *    (preserving `inspector.visible` so Inspector -> Step Timeline -> Usage -> Back returns to Inspector).
 * 4. Open Workspace Inspector -> Browser WebView history -> Open File viewer -> Close Inspector.
 * 5. Floating composer slash-command menu -> dismiss menu without clearing draft text.
 * 6. Root Chat -> OS default predictive back-to-home.
 *
 * Non-destructive guardrail: never auto-cancels staged provider handoffs, pending permissions,
 * or pending agent questions, and never traps lateral peer tab switches.
 */
fun resolveBackAction(snapshot: BackNavigationSnapshot): BackAction {
    if (!snapshot.authenticated || snapshot.biometricLocked) {
        return BackAction.DelegateToSystemOrDrawer
    }
    if (snapshot.drawerOpen) {
        return BackAction.DelegateToSystemOrDrawer
    }
    if (snapshot.activeView != AppView.Chat) {
        return BackAction.ReturnToChat
    }
    if (snapshot.inspectorVisible) {
        if (snapshot.inspectorTab == InspectorTab.Browser && snapshot.browserCanGoBack) {
            return BackAction.BrowserGoBack
        }
        if (snapshot.inspectorTab == InspectorTab.Files && snapshot.inspectorHasOpenFile) {
            return BackAction.CloseWorkspaceFile
        }
        return BackAction.CloseInspector
    }
    if (snapshot.slashMenuVisible) {
        return BackAction.DismissSlashMenu
    }
    return BackAction.DelegateToSystemOrDrawer
}

/**
 * Filters composer slash-command autocomplete suggestions while honoring an explicit
 * Back-dismissal for the current unmodified draft string.
 */
fun computeSlashMatches(
    draftText: String,
    commands: List<SlashCommandItem>,
    dismissedForDraft: String? = null,
): List<SlashCommandItem> {
    if (dismissedForDraft != null && dismissedForDraft == draftText) return emptyList()
    if (!draftText.startsWith("/") || draftText.contains(" ") || draftText.contains("\n")) {
        return emptyList()
    }
    val q = draftText.lowercase()
    return commands.filter { it.name.lowercase().startsWith(q) }.take(8)
}
