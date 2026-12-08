package org.ko6lvm.agyremote.shared.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.interaction.DragInteraction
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
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.SnapshotStateMap
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import org.ko6lvm.agyremote.shared.model.PromptAttachment
import org.ko6lvm.agyremote.shared.model.TurnMessage
import org.ko6lvm.agyremote.shared.state.AgyAppState
import org.ko6lvm.agyremote.shared.ui.components.AgyIconButton
import org.ko6lvm.agyremote.shared.ui.components.AgyIcons
import org.ko6lvm.agyremote.shared.ui.components.AgyScrollBottomFab
import org.ko6lvm.agyremote.shared.ui.components.AgySurfaceButton
import org.ko6lvm.agyremote.shared.ui.theme.DensityMode
import org.ko6lvm.agyremote.shared.ui.theme.LocalAgyDensity
import org.ko6lvm.agyremote.shared.ui.theme.LocalAgyPalette

internal fun computeStableMessageKeys(messages: List<TurnMessage>): List<String> {
    val seen = HashMap<String, Int>(messages.size)
    return messages.mapIndexed { idx, msg ->
        val base = when {
            msg.id.isNotBlank() -> "id:${msg.id}"
            msg.timestamp.isNotBlank() -> "ts:${msg.role}:${msg.timestamp}"
            msg.role == "provider_switch" ->
                "sw:${msg.fromProvider}->${msg.toProvider}:${msg.fromModelLabel}:${msg.toModelLabel}"
            msg.role == "fork_banner" -> "fork:${msg.parentSessionId}:${msg.parentTitle}"
            else -> "anon:${msg.role}:$idx"
        }
        val count = (seen[base] ?: 0) + 1
        seen[base] = count
        if (count == 1) base else "$base#$count"
    }
}

internal fun computeLazyListDistanceFromBottomPx(
    totalItemsCount: Int,
    canScrollForward: Boolean,
    lastVisibleIndex: Int,
    lastVisibleEndOffset: Int,
    viewportEndOffset: Int,
    afterContentPadding: Int,
): Float {
    if (totalItemsCount <= 0 || !canScrollForward) return 0f
    if (lastVisibleIndex < 0 || lastVisibleIndex < totalItemsCount - 1) return Float.MAX_VALUE
    val contentBottom = lastVisibleEndOffset + afterContentPadding
    return (contentBottom - viewportEndOffset).toFloat().coerceAtLeast(0f)
}

internal fun computeMaxDisclosureScrollDownPx(
    headerTopInRoot: Float?,
    viewportTopInRoot: Float,
    minTopMarginPx: Float,
): Float {
    if (headerTopInRoot == null || !headerTopInRoot.isFinite() || !viewportTopInRoot.isFinite()) return 0f
    val topInViewport = headerTopInRoot - viewportTopInRoot
    return (topInViewport - minTopMarginPx).coerceAtLeast(0f)
}

internal object SessionDisclosureCache {
    private const val MAX_SESSIONS = 24
    private val cache = LinkedHashMap<String, MutableMap<String, Boolean>>()

    fun getOrCreate(sessionId: String): MutableMap<String, Boolean> {
        val key = sessionId.ifBlank { "__default__" }
        val existing = cache.remove(key)
        if (existing != null) {
            cache[key] = existing
            return existing
        }
        if (cache.size >= MAX_SESSIONS) {
            val oldest = cache.keys.firstOrNull()
            if (oldest != null) cache.remove(oldest)
        }
        return LinkedHashMap<String, Boolean>().also { cache[key] = it }
    }

    fun clear() {
        cache.clear()
    }
}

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
    val density = LocalDensity.current
    val active = state.activeSession
    val listState = rememberLazyListState()
    val scope = rememberCoroutineScope()

    val nearBottomThresholdPx = with(density) { 48.dp.toPx() }
    val anchorGapMaxPx = with(density) { 12.dp.toPx() }
    val minDisclosureTopMarginPx = with(density) { 16.dp.toPx() }

    val distanceFromBottomPx by remember(nearBottomThresholdPx) {
        derivedStateOf {
            val info = listState.layoutInfo
            val lastVisible = info.visibleItemsInfo.lastOrNull()
            computeLazyListDistanceFromBottomPx(
                totalItemsCount = info.totalItemsCount,
                canScrollForward = listState.canScrollForward,
                lastVisibleIndex = lastVisible?.index ?: -1,
                lastVisibleEndOffset = lastVisible?.let { it.offset + it.size } ?: 0,
                viewportEndOffset = info.viewportEndOffset,
                afterContentPadding = info.afterContentPadding,
            )
        }
    }
    val isNearBottom by remember(nearBottomThresholdPx) {
        derivedStateOf { distanceFromBottomPx <= nearBottomThresholdPx }
    }

    var viewportTopInRoot by remember { mutableFloatStateOf(0f) }
    var userScrollAnimInFlight by remember { mutableStateOf(false) }
    var disclosureAnchorInFlight by remember { mutableStateOf(false) }
    var activeDisclosureJob by remember { mutableStateOf<Job?>(null) }

    val activeSid = state.activeSessionId.orEmpty()
    val backingDisclosureMap = remember(activeSid) { SessionDisclosureCache.getOrCreate(activeSid) }
    val savedDisclosures: SnapshotStateMap<String, Boolean> = rememberSaveable(
        activeSid,
        saver = listSaver<SnapshotStateMap<String, Boolean>, String>(
            save = { map -> map.entries.flatMap { listOf(it.key, it.value.toString()) } },
            restore = { flat ->
                mutableStateMapOf<String, Boolean>().apply {
                    var i = 0
                    while (i + 1 < flat.size) {
                        put(flat[i], flat[i + 1].toBoolean())
                        i += 2
                    }
                }
            },
        ),
    ) {
        mutableStateMapOf<String, Boolean>().apply { putAll(backingDisclosureMap) }
    }
    val expandedBlocks = remember(savedDisclosures, backingDisclosureMap) {
        object : MutableMap<String, Boolean> by savedDisclosures {
            override fun put(key: String, value: Boolean): Boolean? {
                backingDisclosureMap[key] = value
                return savedDisclosures.put(key, value)
            }
        }
    }

    // Track last message text length so smart sticky auto-scroll follows streaming chunks smoothly
    val lastMsgTailLen = state.activeMessages.lastOrNull()?.let { m ->
        m.text.length + m.blocks.sumOf { it.proseContent.length + it.text.length + it.output.length }
    } ?: 0

    LaunchedEffect(listState) {
        listState.interactionSource.interactions.collect { interaction ->
            if (interaction is DragInteraction.Start) {
                activeDisclosureJob?.cancel()
                disclosureAnchorInFlight = false
            }
        }
    }

    DisposableEffect(state.activeSessionId) {
        val sid = state.activeSessionId
        onDispose {
            activeDisclosureJob?.cancel()
            disclosureAnchorInFlight = false
            userScrollAnimInFlight = false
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
            val bottomIdx = state.activeMessages.size + if (active?.busy == true) 2 else 1
            if (saved != null) {
                listState.scrollToItem(saved.first.coerceIn(0, bottomIdx), saved.second.coerceAtLeast(0))
            } else {
                listState.scrollToItem(bottomIdx)
            }
        }
    }

    val lastMsg = state.activeMessages.lastOrNull()
    val lastMsgRole = lastMsg?.role
    val lastMsgId = lastMsg?.id
    LaunchedEffect(state.activeMessages.size, lastMsgId) {
        if (lastMsgRole == "user" && state.activeMessages.isNotEmpty()) {
            activeDisclosureJob?.cancel()
            disclosureAnchorInFlight = false
            userScrollAnimInFlight = true
            try {
                val targetIdx = state.activeMessages.size + if (active?.busy == true) 2 else 1
                listState.animateScrollToItem(targetIdx)
            } finally {
                userScrollAnimInFlight = false
            }
        }
    }
    LaunchedEffect(state.activeMessages.size, lastMsgTailLen, active?.busy) {
        if (
            isNearBottom &&
            lastMsgRole != "user" &&
            !listState.isScrollInProgress &&
            !userScrollAnimInFlight &&
            !disclosureAnchorInFlight &&
            (state.activeMessages.isNotEmpty() || active?.busy == true)
        ) {
            val targetIdx = state.activeMessages.size + if (active?.busy == true) 2 else 1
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

        // Pending permission, question & error banners (animated smoothly)
        var cachedPerms by remember(activeSid) { mutableStateOf(state.activePendingPermissions) }
        if (state.activePendingPermissions.isNotEmpty()) cachedPerms = state.activePendingPermissions
        AnimatedVisibility(
            visible = state.activePendingPermissions.isNotEmpty(),
            enter = expandVertically(tween(180, easing = FastOutSlowInEasing)) + fadeIn(tween(150)),
            exit = shrinkVertically(tween(160, easing = FastOutSlowInEasing)) + fadeOut(tween(120)),
        ) {
            Column(modifier = Modifier.fillMaxWidth()) {
                cachedPerms.forEach { perm ->
                    key(perm.requestId) {
                        PermissionBannerView(perm = perm, onDecide = onRespondPermission)
                    }
                }
            }
        }

        var cachedQuestions by remember(activeSid) { mutableStateOf(state.activePendingQuestions) }
        if (state.activePendingQuestions.isNotEmpty()) cachedQuestions = state.activePendingQuestions
        AnimatedVisibility(
            visible = state.activePendingQuestions.isNotEmpty(),
            enter = expandVertically(tween(180, easing = FastOutSlowInEasing)) + fadeIn(tween(150)),
            exit = shrinkVertically(tween(160, easing = FastOutSlowInEasing)) + fadeOut(tween(120)),
        ) {
            Column(modifier = Modifier.fillMaxWidth()) {
                cachedQuestions.forEach { q ->
                    key(q.requestId) {
                        QuestionElicitationBanner(pending = q, onSubmit = onRespondQuestion)
                    }
                }
            }
        }

        var cachedError by remember(activeSid) { mutableStateOf(state.errorMessage.orEmpty()) }
        if (!state.errorMessage.isNullOrBlank()) cachedError = state.errorMessage
        AnimatedVisibility(
            visible = !state.errorMessage.isNullOrBlank(),
            enter = expandVertically(tween(170, easing = FastOutSlowInEasing)) + fadeIn(tween(140)),
            exit = shrinkVertically(tween(150, easing = FastOutSlowInEasing)) + fadeOut(tween(110)),
        ) {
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
                        text = cachedError,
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
                val messageKeys = remember(state.activeMessages) {
                    computeStableMessageKeys(state.activeMessages)
                }
                val anchorDisclosure: (Float?) -> Unit = { headerTopInRoot ->
                    val layoutInfo = listState.layoutInfo
                    val lv = layoutInfo.visibleItemsInfo.lastOrNull()
                    val distBefore = computeLazyListDistanceFromBottomPx(
                        totalItemsCount = layoutInfo.totalItemsCount,
                        canScrollForward = listState.canScrollForward,
                        lastVisibleIndex = lv?.index ?: -1,
                        lastVisibleEndOffset = lv?.let { it.offset + it.size } ?: 0,
                        viewportEndOffset = layoutInfo.viewportEndOffset,
                        afterContentPadding = layoutInfo.afterContentPadding,
                    )
                    if (distBefore <= nearBottomThresholdPx && state.activeMessages.isNotEmpty()) {
                        val anchorGap = distBefore.coerceIn(0f, anchorGapMaxPx)
                        val maxScrollDownPx = computeMaxDisclosureScrollDownPx(
                            headerTopInRoot = headerTopInRoot,
                            viewportTopInRoot = viewportTopInRoot,
                            minTopMarginPx = minDisclosureTopMarginPx,
                        )
                        if (maxScrollDownPx > 0.5f) {
                            activeDisclosureJob?.cancel()
                            activeDisclosureJob = scope.launch {
                                disclosureAnchorInFlight = true
                                try {
                                    val startNanos = withFrameNanos { it }
                                    var scrolledSoFar = 0f
                                    while (true) {
                                        val now = withFrameNanos { it }
                                        val elapsedMs = (now - startNanos) / 1_000_000L
                                        val info = listState.layoutInfo
                                        val lastVis = info.visibleItemsInfo.lastOrNull()
                                        if (lastVis != null && listState.canScrollForward) {
                                            val remaining = if (lastVis.index == info.totalItemsCount - 1) {
                                                val contentBottom = lastVis.offset + lastVis.size + info.afterContentPadding
                                                (contentBottom - info.viewportEndOffset - anchorGap).coerceAtLeast(0f)
                                            } else {
                                                nearBottomThresholdPx
                                            }
                                            val budgetLeft = (maxScrollDownPx - scrolledSoFar).coerceAtLeast(0f)
                                            val want = minOf(remaining, budgetLeft)
                                            if (want > 0.5f) {
                                                val consumed = listState.scrollBy(want)
                                                scrolledSoFar += consumed
                                            }
                                        }
                                        if (elapsedMs >= 260L) break
                                    }
                                } finally {
                                    disclosureAnchorInFlight = false
                                }
                            }
                        }
                    }
                }
                LazyColumn(
                    state = listState,
                    modifier = Modifier
                        .fillMaxSize()
                        .onGloballyPositioned { coords ->
                            if (coords.isAttached) viewportTopInRoot = coords.positionInRoot().y
                        },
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
                        key = { idx, _ -> messageKeys[idx] },
                    ) { idx, msg ->
                        val isLastAsst = idx == lastAssistantIdx
                        val msgKey = messageKeys[idx]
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
                                messageKey = msgKey,
                                expandedBlocks = expandedBlocks,
                                onAnchorDisclosure = anchorDisclosure,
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
                androidx.compose.animation.AnimatedVisibility(
                    visible = !isNearBottom && state.activeMessages.isNotEmpty(),
                    enter = fadeIn(tween(150)) + scaleIn(tween(150), initialScale = 0.88f),
                    exit = fadeOut(tween(130)) + scaleOut(tween(130), targetScale = 0.88f),
                    modifier = Modifier
                        .align(Alignment.BottomEnd)
                        .padding(end = 14.dp, bottom = 12.dp),
                ) {
                    AgyScrollBottomFab(
                        onClick = {
                            activeDisclosureJob?.cancel()
                            disclosureAnchorInFlight = false
                            scope.launch {
                                userScrollAnimInFlight = true
                                try {
                                    listState.animateScrollToItem(state.activeMessages.size + if (active.busy) 2 else 1)
                                } finally {
                                    userScrollAnimInFlight = false
                                }
                            }
                        },
                    )
                }
            }
        }

        // Offline / read-only cache banner above composer
        val isOfflineBannerVisible = active != null &&
            (state.activeOffline || !active.nodeOnline || state.activeHistorySource == "offline_cache")
        var cachedOfflineHost by remember(activeSid) { mutableStateOf("") }
        if (isOfflineBannerVisible && active != null) {
            cachedOfflineHost = active.nodeLabel?.takeIf { it.isNotBlank() } ?: "Device"
        }
        AnimatedVisibility(
            visible = isOfflineBannerVisible,
            enter = expandVertically(tween(170, easing = FastOutSlowInEasing)) + fadeIn(tween(140)),
            exit = shrinkVertically(tween(150, easing = FastOutSlowInEasing)) + fadeOut(tween(110)),
        ) {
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
                        text = "$cachedOfflineHost is offline · Showing cached read-only transcript (rename & archive still work).",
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
