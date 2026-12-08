package org.ko6lvm.agyremote.shared.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.ko6lvm.agyremote.shared.model.PromptAttachment
import org.ko6lvm.agyremote.shared.state.AgyAppState
import org.ko6lvm.agyremote.shared.ui.components.AgyIconButton
import org.ko6lvm.agyremote.shared.ui.components.AgyIcons
import org.ko6lvm.agyremote.shared.ui.components.AgyScrollBottomFab
import org.ko6lvm.agyremote.shared.ui.components.AgySurfaceButton
import org.ko6lvm.agyremote.shared.ui.theme.DensityMode
import org.ko6lvm.agyremote.shared.ui.theme.LocalAgyDensity
import org.ko6lvm.agyremote.shared.ui.theme.LocalAgyPalette

@Composable
internal fun ChatPane(
    state: AgyAppState,
    isCompact: Boolean,
    showMenuButton: Boolean,
    slashMenuDismissed: Boolean,
    onOpenMenu: () -> Unit,
    onRenameActive: () -> Unit,
    onArchiveActive: () -> Unit,
    onToggleInspector: () -> Unit,
    onOpenSwarmBoard: () -> Unit,
    onLoadEarlier: () -> Unit,
    onOpenFileInInspector: (String) -> Unit,
    onSaveScrollPosition: (String, Int, Int) -> Unit,
    onDraftChange: (String) -> Unit,
    onAddAttachments: (List<PromptAttachment>) -> Unit,
    onOpenWorkspaceFilePicker: () -> Unit,
    onRemoveAttachment: (Int) -> Unit,
    onSendPrompt: (Boolean) -> Unit,
    onCancelTurn: () -> Unit,
    onProceed: () -> Unit,
    onOpenModelPicker: () -> Unit,
    onStageSwitchProvider: () -> Unit,
    onOpenHandoffPreview: () -> Unit,
    onClearHandoff: () -> Unit,
    onSendQueuedNow: (String) -> Unit,
    onRemoveQueued: (String) -> Unit,
    onClearQueued: () -> Unit,
    onRespondPermission: (String, String?, Boolean) -> Unit,
    onRespondQuestion: (String, List<String>, Map<String, kotlinx.serialization.json.JsonElement>?, Boolean) -> Unit,
    onClearError: () -> Unit,
) {
    val palette = LocalAgyPalette.current
    val densityMode = LocalAgyDensity.current
    val active = state.activeSession
    val listState = rememberLazyListState()
    val scope = rememberCoroutineScope()

    val isNearBottom by remember {
        derivedStateOf {
            val total = listState.layoutInfo.totalItemsCount
            val lastVisible = listState.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0
            total == 0 || lastVisible >= total - 2
        }
    }

    // Track last message text length so smart sticky auto-scroll follows streaming chunks smoothly
    val lastMsgTailLen = state.activeMessages.lastOrNull()?.let { m ->
        m.text.length + m.blocks.sumOf { it.proseContent.length + it.text.length + it.output.length }
    } ?: 0

    DisposableEffect(state.activeSessionId) {
        val sid = state.activeSessionId
        onDispose {
            if (sid != null) {
                onSaveScrollPosition(
                    sid,
                    listState.firstVisibleItemIndex,
                    listState.firstVisibleItemScrollOffset,
                )
            }
        }
    }

    LaunchedEffect(state.activeSessionId, state.loadingHistory) {
        val sid = state.activeSessionId
        if (!state.loadingHistory && sid != null && state.activeMessages.isNotEmpty()) {
            val saved = state.scrollPositions[sid]
            if (saved != null) {
                val maxIdx = (state.activeMessages.size + 1).coerceAtLeast(0)
                listState.scrollToItem(saved.first.coerceIn(0, maxIdx), saved.second.coerceAtLeast(0))
            } else {
                val targetIdx = (state.activeMessages.size + if (active?.busy == true) 2 else 1)
                listState.scrollToItem(targetIdx)
            }
        }
    }

    val lastMsg = state.activeMessages.lastOrNull()
    val lastMsgRole = lastMsg?.role
    val lastMsgId = lastMsg?.id
    LaunchedEffect(state.activeMessages.size, lastMsgId) {
        if (lastMsgRole == "user" && state.activeMessages.isNotEmpty()) {
            val targetIdx = (state.activeMessages.size + if (active?.busy == true) 2 else 1)
            listState.animateScrollToItem(targetIdx)
        }
    }
    LaunchedEffect(state.activeMessages.size, lastMsgTailLen, active?.busy) {
        if (isNearBottom && lastMsgRole != "user" && (state.activeMessages.isNotEmpty() || active?.busy == true)) {
            val targetIdx = (state.activeMessages.size + if (active?.busy == true) 2 else 1)
            listState.scrollToItem(targetIdx)
        }
    }

    Column(modifier = Modifier.fillMaxSize().background(palette.bgCanvas)) {
        // Compact 1:1 Topbar (.topbar: min-height 52dp, borderless icon controls)
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = if (isCompact) 10.dp else 16.dp, vertical = if (isCompact) 8.dp else 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            if (showMenuButton) {
                AgyIconButton(
                    icon = AgyIcons.SidebarPanel,
                    contentDescription = "Toggle sidebar",
                    onClick = onOpenMenu,
                )
            }
            Column(modifier = Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(
                        text = active?.displayTitle ?: "AgyRemote",
                        fontSize = 14.5.sp,
                        fontWeight = FontWeight.Medium,
                        color = palette.textPrimary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f, fill = false),
                    )
                    if (active != null && !isCompact) {
                        AgyIconButton(icon = AgyIcons.Pencil, contentDescription = "Rename", size = 24.dp, iconSize = 13.dp, onClick = onRenameActive)
                        AgyIconButton(icon = AgyIcons.Archive, contentDescription = "Archive", size = 24.dp, iconSize = 13.dp, onClick = onArchiveActive)
                    }
                }
                if (active != null) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Text(
                            text = active.displayProject,
                            fontSize = 12.sp,
                            color = palette.textSecondary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f, fill = false),
                        )
                        if (active.nodeId != null && active.nodeId != "local") {
                            NodeTagPill(
                                label = active.nodeLabel?.takeIf { it.isNotBlank() } ?: active.nodeId,
                                online = active.nodeOnline,
                            )
                        }
                    }
                }
            }

            // Borderless .topbar-btn matching public/index.html (no count badge!)
            Row(
                modifier = Modifier
                    .clip(RoundedCornerShape(8.dp))
                    .background(if (state.inspector.visible) palette.bgSurfaceHover else Color.Transparent)
                    .clickable(onClick = onToggleInspector)
                    .padding(horizontal = 9.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Icon(
                    imageVector = AgyIcons.WorkspacePanel,
                    contentDescription = "Toggle Workspace panel",
                    tint = if (state.inspector.visible) palette.textPrimary else palette.textSecondary,
                    modifier = Modifier.size(15.dp),
                )
                if (!isCompact) {
                    Text(
                        text = "Workspace",
                        fontSize = 12.5.sp,
                        fontWeight = FontWeight.Medium,
                        color = if (state.inspector.visible) palette.textPrimary else palette.textSecondary,
                    )
                }
            }
        }
        HorizontalDivider(color = palette.borderSubtle)

        // Pending permission & question banners
        state.activePendingPermissions.forEach { perm ->
            PermissionBannerView(perm = perm, onDecide = onRespondPermission)
        }
        state.activePendingQuestions.forEach { q ->
            QuestionElicitationBanner(pending = q, onSubmit = onRespondQuestion)
        }

        if (!state.errorMessage.isNullOrBlank()) {
            Surface(
                color = palette.bgSurface,
                border = BorderStroke(1.dp, palette.red),
                shape = RoundedCornerShape(8.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = if (isCompact) 10.dp else 16.dp, vertical = 6.dp),
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 7.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Text(
                        text = state.errorMessage,
                        color = palette.red,
                        fontSize = 12.5.sp,
                        modifier = Modifier.weight(1f),
                    )
                    AgyIconButton(
                        icon = AgyIcons.Close,
                        contentDescription = "Dismiss error",
                        tint = palette.textMuted,
                        size = 24.dp,
                        iconSize = 13.dp,
                        onClick = onClearError,
                    )
                }
            }
        }

        // Message Stage (.message-stage) + floating #btn-scroll-bottom FAB
        Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
            if (state.loadingHistory) {
                CircularProgressIndicator(
                    modifier = Modifier.align(Alignment.Center).size(24.dp),
                    strokeWidth = 2.dp,
                    color = palette.accent,
                )
            } else if (active == null) {
                Text(
                    text = "Select a conversation from the sidebar or start a new chat.",
                    fontSize = 13.5.sp,
                    color = palette.textMuted,
                    modifier = Modifier.align(Alignment.Center).padding(24.dp),
                )
            } else {
                val msgGap = if (densityMode == DensityMode.Compact) 12.dp else 20.dp
                val sessionFallbackChecklist = remember(state.activeMessages, state.activeChecklist) {
                    resolveFallbackChecklist(state.activeMessages, state.activeChecklist)
                }
                LazyColumn(
                    state = listState,
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(
                        horizontal = if (isCompact) 12.dp else 18.dp,
                        vertical = if (isCompact) 16.dp else 24.dp,
                    ),
                    verticalArrangement = Arrangement.spacedBy(msgGap),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    item(key = "top-pagination") {
                        if (state.activeHasMore) {
                            Box(modifier = Modifier.widthIn(max = 760.dp).fillMaxWidth(), contentAlignment = Alignment.Center) {
                                AgySurfaceButton(
                                    text = if (state.loadingEarlier) "Loading earlier turns..." else "Load earlier turns",
                                    enabled = !state.loadingEarlier,
                                    onClick = onLoadEarlier,
                                )
                            }
                        }
                    }
                    val lastAssistantIdx = state.activeMessages.indexOfLast {
                        it.role != "user" &&
                            it.role != "compaction" &&
                            it.role != "provider_switch" &&
                            it.role != "fork_banner"
                    }
                    itemsIndexed(
                        items = state.activeMessages,
                        key = { _, msg -> msg.id.ifBlank { "${msg.role}-${msg.hashCode()}" } },
                    ) { idx, msg ->
                        val isLastAsst = idx == lastAssistantIdx
                        Box(modifier = Modifier.widthIn(max = 760.dp).fillMaxWidth()) {
                            MessageItemView(
                                message = msg,
                                onOpenFile = onOpenFileInInspector,
                                verbosity = state.verbosity,
                                expandThinking = state.expandThinking,
                                isStreaming = active.busy && idx == state.activeMessages.lastIndex,
                                isLastAssistant = isLastAsst,
                                fallbackChecklist = if (isLastAsst) sessionFallbackChecklist else null,
                                onOpenSwarmBoard = onOpenSwarmBoard,
                                onAnchorBottomScroll = {
                                    if (isNearBottom && state.activeMessages.isNotEmpty()) {
                                        val targetIdx = state.activeMessages.size + if (active.busy) 2 else 1
                                        scope.launch {
                                            delay(60L)
                                            listState.animateScrollToItem(targetIdx)
                                        }
                                    }
                                },
                            )
                        }
                    }
                    if (active.busy) {
                        item(key = "streaming-status-row") {
                            val workingPhase = remember(
                                state.activeMessages,
                                state.activeCompacting,
                                state.activePendingPermissions,
                                state.activePendingQuestions,
                            ) {
                                deriveWorkingPhase(
                                    messages = state.activeMessages,
                                    compacting = state.activeCompacting,
                                    hasPendingPermissions = state.activePendingPermissions.isNotEmpty(),
                                    hasPendingQuestions = state.activePendingQuestions.isNotEmpty(),
                                )
                            }
                            Box(modifier = Modifier.widthIn(max = 760.dp).fillMaxWidth()) {
                                StreamingStatusRow(
                                    phase = workingPhase,
                                    busyStartedAt = active.busyStartedAt,
                                )
                            }
                        }
                    }
                    item(key = "bottom-anchor") { Spacer(Modifier.height(36.dp)) }
                }

                // Floating scroll-to-bottom FAB tucked cleanly at bottom-end so it never blocks prose
                if (!isNearBottom && state.activeMessages.isNotEmpty()) {
                    AgyScrollBottomFab(
                        onClick = {
                            scope.launch {
                                listState.animateScrollToItem(state.activeMessages.size + if (active.busy) 2 else 1)
                            }
                        },
                        modifier = Modifier
                            .align(Alignment.BottomEnd)
                            .padding(end = 14.dp, bottom = 12.dp),
                    )
                }
            }
        }

        // Offline / read-only cache banner above composer
        if (active != null && (state.activeOffline || !active.nodeOnline || state.activeHistorySource == "offline_cache")) {
            val offlineHost = active.nodeLabel?.takeIf { it.isNotBlank() } ?: "Device"
            Surface(
                color = palette.bgSurface,
                border = BorderStroke(1.dp, palette.border),
                shape = RoundedCornerShape(9.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = if (isCompact) 10.dp else 18.dp, vertical = 4.dp),
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 7.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Icon(AgyIcons.WifiOff, null, tint = palette.amber, modifier = Modifier.size(14.dp))
                    Text(
                        text = "$offlineHost is offline · Showing cached read-only transcript (rename & archive still work).",
                        fontSize = 12.sp,
                        color = palette.textSecondary,
                        modifier = Modifier.weight(1f),
                    )
                }
            }
        }

        // Floating Bottom Composer
        if (active != null) {
            ComposerArea(
                state = state,
                isCompact = isCompact,
                slashMenuDismissed = slashMenuDismissed,
                onDraftChange = onDraftChange,
                onAddAttachments = onAddAttachments,
                onOpenWorkspaceFilePicker = onOpenWorkspaceFilePicker,
                onRemoveAttachment = onRemoveAttachment,
                onSendPrompt = onSendPrompt,
                onCancelTurn = onCancelTurn,
                onProceed = onProceed,
                onOpenModelPicker = onOpenModelPicker,
                onStageSwitchProvider = onStageSwitchProvider,
                onOpenHandoffPreview = onOpenHandoffPreview,
                onClearHandoff = onClearHandoff,
                onSendQueuedNow = onSendQueuedNow,
                onRemoveQueued = onRemoveQueued,
                onClearQueued = onClearQueued,
            )
        }
    }
}
