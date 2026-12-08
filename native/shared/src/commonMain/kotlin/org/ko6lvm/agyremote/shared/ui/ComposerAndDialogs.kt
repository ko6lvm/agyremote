package org.ko6lvm.agyremote.shared.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import kotlinx.coroutines.delay
import org.ko6lvm.agyremote.shared.currentEpochMillis
import org.ko6lvm.agyremote.shared.model.AgyModelCatalog
import org.ko6lvm.agyremote.shared.model.ConfigOption
import org.ko6lvm.agyremote.shared.model.ConfigOptionChoice
import org.ko6lvm.agyremote.shared.model.CreateProjectRequest
import org.ko6lvm.agyremote.shared.model.FileTreeNode
import org.ko6lvm.agyremote.shared.model.FsBrowseResponse
import org.ko6lvm.agyremote.shared.model.ModelState
import org.ko6lvm.agyremote.shared.model.NodeDefaultInfo
import org.ko6lvm.agyremote.shared.model.OrchestratorSpec
import org.ko6lvm.agyremote.shared.model.OrchestratorState
import org.ko6lvm.agyremote.shared.model.PairedNode
import org.ko6lvm.agyremote.shared.model.ProjectInfo
import org.ko6lvm.agyremote.shared.model.PromptAttachment
import org.ko6lvm.agyremote.shared.model.ProviderCatalogModel
import org.ko6lvm.agyremote.shared.model.ProviderCatalogResponse
import org.ko6lvm.agyremote.shared.model.SessionSummary
import org.ko6lvm.agyremote.shared.model.WorkspaceEntry
import org.ko6lvm.agyremote.shared.model.buildNewChatChoices
import org.ko6lvm.agyremote.shared.net.WsConnectionState
import org.ko6lvm.agyremote.shared.pickAttachmentFiles
import org.ko6lvm.agyremote.shared.state.AgyAppState
import org.ko6lvm.agyremote.shared.state.ProjectSessionGroup
import org.ko6lvm.agyremote.shared.state.StagedHandoffState
import org.ko6lvm.agyremote.shared.ui.components.AgyFlatInput
import org.ko6lvm.agyremote.shared.ui.components.AgyIconButton
import org.ko6lvm.agyremote.shared.ui.components.AgyIcons
import org.ko6lvm.agyremote.shared.ui.components.AgyPillTrigger
import org.ko6lvm.agyremote.shared.ui.components.AgySearchInput
import org.ko6lvm.agyremote.shared.ui.components.AgySegmentedControl
import org.ko6lvm.agyremote.shared.ui.components.AgySendButton
import org.ko6lvm.agyremote.shared.ui.components.AgyStopButton
import org.ko6lvm.agyremote.shared.ui.components.AgySurfaceButton
import org.ko6lvm.agyremote.shared.ui.components.AnimatedDialogContent
import org.ko6lvm.agyremote.shared.ui.theme.LocalAgyFonts
import org.ko6lvm.agyremote.shared.ui.theme.LocalAgyPalette

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ComposerArea(
    state: AgyAppState,
    isCompact: Boolean,
    slashMenuDismissed: Boolean = false,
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
) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    val active = state.activeSession ?: return
    val isOffline = state.activeOffline || !active.nodeOnline
    val openCodeAvailable = state.isOpenCodeAvailableOnNode(active.resolvedNodeId)
    val canSwitchBackend = active.provider == "opencode" || openCodeAvailable
    var editorFocused by remember { mutableStateOf(false) }
    var attachMenuOpen by remember { mutableStateOf(false) }

    // Live elapsed timer when active session is busy
    var elapsedLabel by remember(active.sessionId, active.busy, active.busyStartedAt) { mutableStateOf("") }
    LaunchedEffect(active.sessionId, active.busy, active.busyStartedAt) {
        if (!active.busy) {
            elapsedLabel = ""
            return@LaunchedEffect
        }
        val started = active.busyStartedAt ?: currentEpochMillis()
        while (true) {
            val secs = ((currentEpochMillis() - started) / 1000L).coerceAtLeast(0L)
            elapsedLabel = if (secs < 60) "${secs}s" else "${secs / 60}m ${secs % 60}s"
            delay(1000L)
        }
    }

    // Filter slash commands when draft starts with '/' (single token)
    val slashMatches = remember(state.draftText, state.mergedSlashCommands, slashMenuDismissed) {
        computeSlashMatches(
            draftText = state.draftText,
            commands = state.mergedSlashCommands,
            dismissedForDraft = if (slashMenuDismissed) state.draftText else null,
        )
    }

    Box(
        modifier = Modifier
            .fillMaxWidth()
            .imePadding()
            .padding(
                start = if (isCompact) 10.dp else 18.dp,
                end = if (isCompact) 10.dp else 18.dp,
                top = 4.dp,
                bottom = if (isCompact) 8.dp else 12.dp,
            ),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            modifier = Modifier.widthIn(max = 760.dp).fillMaxWidth(),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            // Orchestrator Proceed bar (turn checklist attaches to bottom of its assistant turn, matching web app.js)
            AnimatedVisibility(
                visible = state.awaitingProceed,
                enter = expandVertically(tween(180, easing = FastOutSlowInEasing)) + fadeIn(tween(150)),
                exit = shrinkVertically(tween(150, easing = FastOutSlowInEasing)) + fadeOut(tween(120)),
            ) {
                Surface(
                    color = palette.bgSurface,
                    border = BorderStroke(1.dp, palette.green),
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Text(
                            text = "Plan ready — proceed with executor?",
                            fontSize = 12.5.sp,
                            fontWeight = FontWeight.Medium,
                            color = palette.green,
                            modifier = Modifier.weight(1f),
                        )
                        Surface(
                            color = palette.green,
                            shape = RoundedCornerShape(8.dp),
                            modifier = Modifier.clip(RoundedCornerShape(8.dp)).clickable(enabled = state.awaitingProceed, onClick = onProceed),
                        ) {
                            Text(
                                text = "Proceed",
                                fontSize = 12.sp,
                                fontWeight = FontWeight.Medium,
                                color = androidx.compose.ui.graphics.Color.White,
                                modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                            )
                        }
                    }
                }
            }

            // Staged Handoff bar
            var cachedStaged by remember(active.sessionId) { mutableStateOf(state.stagedHandoff) }
            if (state.stagedHandoff != null) cachedStaged = state.stagedHandoff
            AnimatedVisibility(
                visible = state.stagedHandoff != null,
                enter = expandVertically(tween(180, easing = FastOutSlowInEasing)) + fadeIn(tween(150)),
                exit = shrinkVertically(tween(150, easing = FastOutSlowInEasing)) + fadeOut(tween(120)),
            ) {
                cachedStaged?.let { staged ->
                    Surface(
                        color = palette.bgSurface,
                        border = BorderStroke(1.dp, palette.accent),
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                val dest = if (staged.targetProvider == "opencode") "OpenCode" else "Antigravity"
                                Text(
                                    text = "Handoff → $dest (${staged.toModelLabel.ifBlank { dest }})",
                                    fontSize = 12.5.sp,
                                    fontWeight = FontWeight.Medium,
                                    color = palette.textPrimary,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                                val stats = staged.preview?.stats
                                val meta = if (staged.loadingPreview) {
                                    "Building context brief..."
                                } else if (stats != null) {
                                    "${staged.mode} · ~${formatTokensCompact(stats.estTokens.toLong())} tok · ${staged.preview.costEstimate?.label.orEmpty()}"
                                } else {
                                    "Mode: ${staged.mode}"
                                }
                                Text(meta, fontSize = 11.5.sp, color = palette.textMuted, style = TextStyle(fontFeatureSettings = "tnum"))
                            }
                            Text(
                                text = "Preview",
                                fontSize = 12.sp,
                                fontWeight = FontWeight.Medium,
                                color = palette.accent,
                                modifier = Modifier.clickable(enabled = state.stagedHandoff != null, onClick = onOpenHandoffPreview).padding(4.dp),
                            )
                            AgyIconButton(
                                icon = AgyIcons.Close,
                                contentDescription = "Cancel handoff",
                                size = 26.dp,
                                iconSize = 14.dp,
                                enabled = state.stagedHandoff != null,
                                onClick = onClearHandoff,
                            )
                        }
                    }
                }
            }

            // Queued follow-up messages bar
            var cachedQueued by remember(active.sessionId) { mutableStateOf(state.queuedMessages) }
            if (state.queuedMessages.isNotEmpty()) cachedQueued = state.queuedMessages
            AnimatedVisibility(
                visible = state.queuedMessages.isNotEmpty(),
                enter = expandVertically(tween(180, easing = FastOutSlowInEasing)) + fadeIn(tween(150)),
                exit = shrinkVertically(tween(150, easing = FastOutSlowInEasing)) + fadeOut(tween(120)),
            ) {
                Surface(
                    color = palette.bgSurface,
                    border = BorderStroke(1.dp, palette.border),
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Column(modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(
                                text = "Queued (${cachedQueued.size})",
                                fontSize = 11.5.sp,
                                fontWeight = FontWeight.Medium,
                                color = palette.textSecondary,
                                style = TextStyle(fontFeatureSettings = "tnum"),
                            )
                            Text("Clear", fontSize = 11.5.sp, color = palette.textMuted, modifier = Modifier.clickable(enabled = state.queuedMessages.isNotEmpty(), onClick = onClearQueued))
                        }
                        cachedQueued.forEach { q ->
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                Text(
                                    text = q.text.ifBlank { "(Attachment)" },
                                    fontSize = 12.5.sp,
                                    color = palette.textPrimary,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.weight(1f),
                                )
                                Text(
                                    text = "Send now",
                                    fontSize = 11.5.sp,
                                    fontWeight = FontWeight.Medium,
                                    color = palette.accent,
                                    modifier = Modifier.clickable(enabled = state.queuedMessages.isNotEmpty()) { onSendQueuedNow(q.id) },
                                )
                                AgyIconButton(
                                    icon = AgyIcons.Close,
                                    contentDescription = "Remove",
                                    size = 22.dp,
                                    iconSize = 12.dp,
                                    enabled = state.queuedMessages.isNotEmpty(),
                                    onClick = { onRemoveQueued(q.id) },
                                )
                            }
                        }
                    }
                }
            }

            // Slash-command menu floating right above composer card (.slash-menu)
            var cachedSlash by remember(active.sessionId) { mutableStateOf(slashMatches) }
            if (slashMatches.isNotEmpty()) cachedSlash = slashMatches
            AnimatedVisibility(
                visible = slashMatches.isNotEmpty(),
                enter = expandVertically(tween(160, easing = FastOutSlowInEasing)) + fadeIn(tween(140)),
                exit = shrinkVertically(tween(140, easing = FastOutSlowInEasing)) + fadeOut(tween(110)),
            ) {
                Surface(
                    color = palette.bgPopover,
                    shape = RoundedCornerShape(12.dp),
                    border = BorderStroke(1.dp, palette.border),
                    modifier = Modifier.fillMaxWidth().shadow(6.dp, RoundedCornerShape(12.dp)),
                ) {
                    Column(modifier = Modifier.padding(6.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        cachedSlash.forEach { cmd ->
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(8.dp))
                                    .clickable(enabled = slashMatches.isNotEmpty()) { onDraftChange("${cmd.name} ") }
                                    .padding(horizontal = 10.dp, vertical = 8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(10.dp),
                            ) {
                                Text(
                                    text = cmd.name,
                                    fontSize = 13.sp,
                                    fontFamily = fonts.mono,
                                    fontWeight = FontWeight.Medium,
                                    color = palette.accent,
                                )
                                if (cmd.desc.isNotBlank()) {
                                    Text(
                                        text = cmd.desc,
                                        fontSize = 12.5.sp,
                                        color = palette.textSecondary,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                        modifier = Modifier.weight(1f),
                                    )
                                }
                            }
                        }
                    }
                }
            }

            // Unified 1:1 Floating Composer Card (.composer-card: 18dp radius, bgSurface, 1dp border)
            Surface(
                color = palette.bgSurface,
                shape = RoundedCornerShape(18.dp),
                border = BorderStroke(1.dp, if (editorFocused) palette.borderStrong else palette.border),
                modifier = Modifier
                    .fillMaxWidth()
                    .shadow(2.dp, RoundedCornerShape(18.dp)),
            ) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(start = 12.dp, end = 12.dp, top = 11.dp, bottom = 9.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    // Attachment chips inside top of composer card
                    var cachedAttachments by remember(active.sessionId) { mutableStateOf(state.pendingAttachments) }
                    if (state.pendingAttachments.isNotEmpty()) cachedAttachments = state.pendingAttachments
                    AnimatedVisibility(
                        visible = state.pendingAttachments.isNotEmpty(),
                        enter = expandVertically(tween(160, easing = FastOutSlowInEasing)) + fadeIn(tween(140)),
                        exit = shrinkVertically(tween(140, easing = FastOutSlowInEasing)) + fadeOut(tween(110)),
                    ) {
                        FlowRow(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            cachedAttachments.forEachIndexed { idx, att ->
                                Surface(
                                    color = palette.bgInput,
                                    shape = RoundedCornerShape(7.dp),
                                    border = BorderStroke(1.dp, palette.border),
                                ) {
                                    Row(
                                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    ) {
                                        Icon(
                                            imageVector = if (att.kind == "image") AgyIcons.Image else AgyIcons.FileText,
                                            contentDescription = null,
                                            tint = palette.textSecondary,
                                            modifier = Modifier.size(13.dp),
                                        )
                                        Text(
                                            text = "${att.name} (${formatBytes(att.size)})",
                                            fontSize = 12.sp,
                                            fontFamily = fonts.mono,
                                            color = palette.textSecondary,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                            style = TextStyle(fontFeatureSettings = "tnum"),
                                        )
                                        Icon(
                                            imageVector = AgyIcons.Close,
                                            contentDescription = "Remove attachment",
                                            tint = palette.textMuted,
                                            modifier = Modifier
                                                .size(13.dp)
                                                .clickable(enabled = idx < state.pendingAttachments.size) { onRemoveAttachment(idx) },
                                        )
                                    }
                                }
                            }
                        }
                    }

                    // Borderless prompt editor (.composer-editor)
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(min = 38.dp, max = if (isCompact) 140.dp else 220.dp)
                            .padding(horizontal = 4.dp, vertical = 2.dp),
                    ) {
                        if (state.draftText.isEmpty()) {
                            val hint = if (active.busy) {
                                "Queue a follow-up message..."
                            } else if (active.provider == "opencode") {
                                "Reply to OpenCode... (type / for commands)"
                            } else {
                                "Reply to Antigravity... (type / for commands)"
                            }
                            Text(
                                text = hint,
                                fontSize = 15.sp,
                                color = palette.textMuted,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                        BasicTextField(
                            value = state.draftText,
                            onValueChange = onDraftChange,
                            textStyle = TextStyle(
                                fontFamily = fonts.sans,
                                fontSize = 15.sp,
                                lineHeight = 22.5.sp,
                                color = palette.textPrimary,
                            ),
                            cursorBrush = SolidColor(palette.accent),
                            modifier = Modifier
                                .fillMaxWidth()
                                .onFocusChanged { editorFocused = it.isFocused }
                                .onPreviewKeyEvent { evt ->
                                    if (evt.type == KeyEventType.KeyDown &&
                                        (evt.key == Key.Enter || evt.key == Key.NumPadEnter)
                                    ) {
                                        val shouldSend = if (state.enterToSend) {
                                            !evt.isShiftPressed
                                        } else {
                                            evt.isCtrlPressed || evt.isMetaPressed
                                        }
                                        if (shouldSend) {
                                            onSendPrompt(active.busy)
                                            true
                                        } else {
                                            false
                                        }
                                    } else {
                                        false
                                    }
                                },
                        )
                    }

                    // Integrated Bottom Controls Row (.composer-bar)
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        // Left controls: + Attach button + Provider switch pill
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            Box {
                                AgyIconButton(
                                    icon = AgyIcons.Plus,
                                    contentDescription = "Attach context",
                                    size = 30.dp,
                                    iconSize = 15.dp,
                                    bordered = true,
                                    active = attachMenuOpen,
                                    enabled = !isOffline,
                                    onClick = { attachMenuOpen = true },
                                )
                                DropdownMenu(
                                    expanded = attachMenuOpen,
                                    onDismissRequest = { attachMenuOpen = false },
                                    containerColor = palette.bgPopover,
                                ) {
                                    DropdownMenuItem(
                                        leadingIcon = { Icon(AgyIcons.Image, null, tint = palette.textSecondary, modifier = Modifier.size(15.dp)) },
                                        text = { Text("Attach photos or files", fontSize = 13.sp, color = palette.textPrimary) },
                                        onClick = {
                                            attachMenuOpen = false
                                            pickAttachmentFiles { picked ->
                                                if (picked.isNotEmpty()) onAddAttachments(picked)
                                            }
                                        },
                                    )
                                    DropdownMenuItem(
                                        leadingIcon = { Icon(AgyIcons.Folder, null, tint = palette.textSecondary, modifier = Modifier.size(15.dp)) },
                                        text = { Text("Attach workspace file", fontSize = 13.sp, color = palette.textPrimary) },
                                        onClick = {
                                            attachMenuOpen = false
                                            onOpenWorkspaceFilePicker()
                                        },
                                    )
                                    DropdownMenuItem(
                                        leadingIcon = {
                                            Icon(
                                                AgyIcons.Refresh,
                                                null,
                                                tint = if (canSwitchBackend) palette.textSecondary else palette.textMuted,
                                                modifier = Modifier.size(15.dp),
                                            )
                                        },
                                        enabled = canSwitchBackend,
                                        text = {
                                            val label = if (active.provider == "opencode") {
                                                "Switch to Antigravity"
                                            } else if (canSwitchBackend) {
                                                "Switch to OpenCode"
                                            } else {
                                                "OpenCode unavailable on host"
                                            }
                                            Text(
                                                text = label,
                                                fontSize = 13.sp,
                                                color = if (canSwitchBackend) palette.textPrimary else palette.textMuted,
                                            )
                                        },
                                        onClick = {
                                            attachMenuOpen = false
                                            if (canSwitchBackend) onStageSwitchProvider()
                                        },
                                    )
                                }
                            }

                            if (!isCompact) {
                                AgyPillTrigger(
                                    label = if (active.provider == "opencode") "OpenCode" else "Antigravity",
                                    enabled = !isOffline && canSwitchBackend,
                                    onClick = onStageSwitchProvider,
                                )
                            }
                        }

                        // Right controls: Model/Effort pill + 1:1 Web Send/Stop/Queue morph (app.js:2816-2837)
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            val (modelLabel, activeBrand) = resolveActiveModelPill(state, compact = isCompact)
                            AgyPillTrigger(
                                label = modelLabel,
                                leadingIcon = brandIconVector(activeBrand),
                                leadingIconTint = brandIconColor(activeBrand),
                                enabled = !isOffline,
                                onClick = onOpenModelPicker,
                                modifier = Modifier.widthIn(max = if (isCompact) 185.dp else 280.dp),
                            )

                            val hasDraft = state.draftText.isNotBlank() || state.pendingAttachments.isNotEmpty()
                            val canQueue = active.busy && hasDraft

                            if (active.busy) {
                                AgyStopButton(onClick = onCancelTurn, enabled = !isOffline)
                            }
                            if (!active.busy || canQueue) {
                                AgySendButton(
                                    onClick = { onSendPrompt(active.busy) },
                                    enabled = !isOffline && hasDraft && !state.sendingPrompt && !state.attachingSession,
                                    isQueue = active.busy,
                                )
                            }
                        }
                    }
                }
            }

            // Footnote (.composer-footnote) — live connection status + offline lock + attaching/elapsed timer
            if (!isCompact || isOffline || state.attachingSession || elapsedLabel.isNotBlank() || state.wsState != WsConnectionState.Connected) {
                val prov = if (active.provider == "opencode") "OpenCode ACP" else "Antigravity ACP"
                val hostName = active.nodeLabel?.takeIf { it.isNotBlank() } ?: "Device"
                val connPrefix = when {
                    isOffline -> "$hostName is offline · read-only cache"
                    state.wsState == WsConnectionState.Connected -> "Connected to $prov"
                    state.wsState == WsConnectionState.Connecting -> "Connecting to $prov..."
                    else -> "Offline · reconnecting..."
                }
                val footnote = when {
                    isOffline -> connPrefix
                    state.attachingSession -> "Attaching session..."
                    elapsedLabel.isNotBlank() -> "$connPrefix · Running $elapsedLabel"
                    else -> connPrefix
                }
                Text(
                    text = footnote,
                    fontSize = 11.5.sp,
                    color = when {
                        isOffline -> palette.amber
                        state.wsState == WsConnectionState.Disconnected -> palette.red
                        state.wsState == WsConnectionState.Connecting || state.attachingSession -> palette.amber
                        elapsedLabel.isNotBlank() -> palette.green
                        else -> palette.textMuted
                    },
                    style = TextStyle(fontFeatureSettings = "tnum"),
                    textAlign = TextAlign.Center,
                    modifier = Modifier.fillMaxWidth().padding(top = 1.dp),
                )
            }
        }
    }
}

internal fun modelBrandFor(rawModel: String?, provider: String = "agy"): String? {
    if (provider == "opencode") return null
    val s = rawModel?.trim().orEmpty()
    if (s.isEmpty()) return null
    if (AgyModelCatalog.isPresetModelId(s)) return "gemini"
    val lower = s.lowercase()
    if (lower == "orchestrator" || lower.contains("orchestrator (custom)") || lower.startsWith("custom orchestrator")) {
        return "agyremote"
    }
    if (lower.contains("gemini")) return "gemini"
    if (lower.contains("claude") || lower.contains("sonnet") || lower.contains("opus") || lower.contains("haiku")) {
        return "claude"
    }
    return null
}

private fun brandIconVector(brand: String?) = when (brand) {
    "gemini" -> AgyIcons.GeminiSparkle
    "claude" -> AgyIcons.ClaudeStarburst
    "agyremote" -> AgyIcons.AgyRemoteSparkle
    else -> null
}

@Composable
private fun brandIconColor(brand: String?): Color? {
    val palette = LocalAgyPalette.current
    return when (brand) {
        "gemini" -> palette.blue
        "claude", "agyremote" -> palette.accent
        else -> null
    }
}

@Composable
fun ModelBrandIcon(
    brand: String?,
    modifier: Modifier = Modifier.size(13.dp),
    tintOverride: Color? = null,
) {
    val vec = brandIconVector(brand) ?: return
    val tint = tintOverride ?: brandIconColor(brand) ?: LocalAgyPalette.current.textSecondary
    Icon(imageVector = vec, contentDescription = null, tint = tint, modifier = modifier)
}

private val CLI_PERMISSION_LABELS = mapOf(
    "always-proceed" to "Always proceed",
    "proceed-in-sandbox" to "Proceed in sandbox",
    "request-review" to "Request review",
    "strict" to "Strict",
)

internal fun formatDefaultModeSummary(
    state: AgyAppState,
    targetNodeId: String? = state.activeSession?.resolvedNodeId,
): Pair<String, String> {
    val nid = targetNodeId?.takeIf { it.isNotBlank() } ?: "local"
    var skipAll = false
    var perm = ""
    var nonWs = false

    if (nid == "local") {
        val srv = state.serverSettings
        skipAll = srv?.dangerouslySkipPermissions == true
        perm = srv?.cliSettings?.toolPermission?.takeIf { it.isNotBlank() }
            ?: srv?.cliToolPermission?.takeIf { it.isNotBlank() }
            ?: "request-review"
        nonWs = srv?.cliSettings?.allowNonWorkspaceAccess == true
    } else {
        val node = state.nodes.firstOrNull { it.id == nid }
        val locked = node?.capabilities?.lockMachineConfig == true
        val mc = node?.machineConfig
        skipAll = mc?.dangerouslySkipPermissions ?: (!locked && state.serverSettings?.dangerouslySkipPermissions == true)
        perm = mc?.cliToolPermission?.takeIf { it.isNotBlank() }
            ?: if (!locked) state.serverSettings?.cliToolPermission.orEmpty() else ""
        nonWs = mc?.allowNonWorkspaceAccess
            ?: (!locked && perm.isNotBlank() && state.serverSettings?.nonWorkspaceFiles == "allow")
    }

    if (skipAll) {
        return "Skip all permissions" to "Follows CLI settings · Skip all permissions"
    }
    if (perm.isNotBlank()) {
        val label = CLI_PERMISSION_LABELS[perm] ?: perm
        val suffix = if (nonWs && perm == "always-proceed") " (+ non-workspace)" else ""
        return "$label$suffix" to "Follows CLI settings · $label$suffix"
    }
    val nodeLabel = if (nid == "local") {
        state.localNodeLabel.ifBlank { "This Device" }
    } else {
        state.nodes.firstOrNull { it.id == nid }?.label?.ifBlank { nid } ?: nid
    }
    return "per CLI settings" to "Follows $nodeLabel settings.json"
}

internal fun agyModeDescription(state: AgyAppState, modeValue: String, fallback: String = ""): String =
    when (modeValue.trim().lowercase()) {
        "default" -> formatDefaultModeSummary(state).second
        "accept-edits" -> "Auto-approve workspace file edits"
        "plan" -> "Outline a plan before making edits"
        "turbo" -> "Auto-approve tools in this chat (asks on plans)"
        else -> fallback
    }

internal fun ensureTurboModeChoices(modeOpt: ConfigOption?): List<ConfigOptionChoice> {
    val existing = modeOpt?.options.orEmpty()
    val byVal = existing.associateBy { it.value }
    val defaults = listOf(
        ConfigOptionChoice("default", "Default", "Follows CLI settings"),
        ConfigOptionChoice("accept-edits", "Accept edits", "Auto-approve workspace file edits"),
        ConfigOptionChoice("plan", "Plan", "Outline a plan before making edits"),
        ConfigOptionChoice("turbo", "Turbo", "Auto-approve tools in this chat (asks on plans)"),
    )
    val ordered = defaults.map { base -> byVal[base.value] ?: base }
    val extras = existing.filter { opt -> defaults.none { it.value == opt.value } }
    return ordered + extras
}

private fun resolveActiveModelPill(state: AgyAppState, compact: Boolean): Pair<String, String?> {
    val active = state.activeSession ?: return "Model" to null
    val ms = state.activeModelState
    if (ms != null && active.provider == "agy") {
        if (ms.isOrchestrator) {
            val phase = if (ms.effectivePhase == "execute") "Exec" else "Plan"
            val label = if (compact) "Orch · $phase" else "Orchestrator · $phase"
            return label to "agyremote"
        }
        if (ms.model.isNotBlank()) {
            val shortName = AgyModelCatalog.displayName(ms.model, compact)
            val eff = ms.effort?.takeIf { it.isNotBlank() }?.let { " · ${effortDisplayLabel(it)}" } ?: ""
            return "$shortName$eff" to modelBrandFor(ms.model, "agy")
        }
    }
    val modelOpt = state.activeConfigOptions.firstOrNull { it.category == "model" || it.id == "model" }
    val rawId = modelOpt?.currentValue.orEmpty()
    val rawName = modelOpt?.options?.firstOrNull { it.value == modelOpt.currentValue }?.name
        ?: rawId.takeIf { it.isNotBlank() }
        ?: if (active.provider == "opencode") "OpenCode" else "Model"
    val display = AgyModelCatalog.displayName(rawName, compact)
    val effortOpt = state.activeConfigOptions.firstOrNull {
        it.category == "thought_level" || it.id == "thought_level" || it.id == "effort"
    }
    val effortVal = effortOpt?.currentValue?.takeIf { it.isNotBlank() && !it.equals("default", ignoreCase = true) }
    val full = if (!effortVal.isNullOrBlank()) "$display · ${effortDisplayLabel(effortVal)}" else display
    return full to modelBrandFor(rawId.ifBlank { rawName }, active.provider)
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ModelPickerDialog(
    appState: AgyAppState,
    provider: String,
    configOptions: List<ConfigOption>,
    modelState: ModelState?,
    catalog: ProviderCatalogResponse?,
    pinnedOpenCodeModels: List<String>,
    onDismiss: () -> Unit,
    onSelectConfigOption: (String, String) -> Unit,
    onSaveModelState: (ModelState) -> Unit,
    onTogglePinOpenCode: (String) -> Unit,
    onRequestCatalog: (String) -> Unit,
) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    var search by remember { mutableStateOf("") }
    val isInitiallyOrchOrPreset = modelState?.isOrchestrator == true ||
        modelState?.kind == "preset" ||
        AgyModelCatalog.isPresetModelId(modelState?.model.orEmpty())
    var orchestratorMode by remember(modelState) { mutableStateOf(isInitiallyOrchOrPreset) }
    var plannerModel by remember(modelState) { mutableStateOf(modelState?.effectivePlanner?.model?.ifBlank { "gemini-4-neon" } ?: "gemini-4-neon") }
    var plannerEffort by remember(modelState) { mutableStateOf(modelState?.effectivePlanner?.effort ?: "high") }
    var executorModel by remember(modelState) { mutableStateOf(modelState?.effectiveExecutor?.model?.ifBlank { "gemini-4-hydrogen" } ?: "gemini-4-hydrogen") }
    var executorEffort by remember(modelState) { mutableStateOf(modelState?.effectiveExecutor?.effort ?: "high") }
    var orchPhase by remember(modelState) { mutableStateOf(modelState?.effectivePhase ?: "plan") }
    var editRole by remember(modelState) {
        mutableStateOf(if (modelState?.effectivePhase == "execute") "executor" else "planner")
    }

    LaunchedEffect(provider) {
        onRequestCatalog(provider)
    }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        AnimatedDialogContent {
            Surface(
                color = palette.bgPopover,
                shape = RoundedCornerShape(16.dp),
                border = BorderStroke(1.dp, palette.border),
                modifier = Modifier
                    .padding(horizontal = 16.dp, vertical = 24.dp)
                    .widthIn(max = 460.dp)
                    .fillMaxWidth()
                    .heightIn(max = 580.dp)
                    .shadow(10.dp, RoundedCornerShape(16.dp)),
            ) {
            Box(modifier = Modifier.fillMaxWidth()) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(start = 18.dp, end = 18.dp, top = 16.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Text(
                        text = if (provider == "opencode") "OpenCode Models" else "Model & Effort",
                        fontSize = 16.sp,
                        fontWeight = FontWeight.Medium,
                        color = palette.textPrimary,
                    )

                    if (provider == "opencode") {
                        AgySearchInput(
                            value = search,
                            onValueChange = { search = it },
                            placeholder = "Search OpenCode models...",
                        )
                        val modelOpt = configOptions.firstOrNull { it.category == "model" || it.id == "model" }
                            ?: catalog?.configOptions?.firstOrNull { it.category == "model" || it.id == "model" }
                        val currentVal = modelOpt?.currentValue.orEmpty()
                        val allChoices = remember(modelOpt, catalog) {
                            val fromOpt = modelOpt?.options.orEmpty().map { it.value to it.name.ifBlank { it.value } }
                            val fromCat = catalog?.models.orEmpty().map { it.effectiveId to it.effectiveLabel }
                            (fromOpt + fromCat).distinctBy { it.first }
                        }
                        val q = search.trim().lowercase()
                        val filtered = allChoices.filter { (id, label) ->
                            q.isEmpty() || id.lowercase().contains(q) || label.lowercase().contains(q)
                        }
                        val pinned = filtered.filter { it.first in pinnedOpenCodeModels }
                        val others = filtered.filter { it.first !in pinnedOpenCodeModels }

                        LazyColumn(
                            modifier = Modifier.fillMaxWidth().weight(1f, fill = false),
                            contentPadding = PaddingValues(bottom = 64.dp),
                            verticalArrangement = Arrangement.spacedBy(4.dp),
                        ) {
                            if (pinned.isNotEmpty()) {
                                item {
                                    Text("Pinned", fontSize = 11.5.sp, color = palette.textMuted, modifier = Modifier.padding(top = 2.dp))
                                }
                                items(pinned, key = { "pin-${it.first}" }) { (id, label) ->
                                    OpenCodeModelRow(
                                        id = id,
                                        label = label,
                                        selected = id == currentVal,
                                        pinned = true,
                                        onSelect = {
                                            onSelectConfigOption("model", id)
                                            onDismiss()
                                        },
                                        onTogglePin = { onTogglePinOpenCode(id) },
                                    )
                                }
                            }
                            items(others, key = { it.first }) { (id, label) ->
                                OpenCodeModelRow(
                                    id = id,
                                    label = label,
                                    selected = id == currentVal,
                                    pinned = false,
                                    onSelect = {
                                        onSelectConfigOption("model", id)
                                        onDismiss()
                                    },
                                    onTogglePin = { onTogglePinOpenCode(id) },
                                )
                            }
                        }
                    } else {
                        val catModels = catalog?.models.orEmpty()
                        AgySegmentedControl(
                            options = listOf(false to "Single model", true to "Orchestrator"),
                            selected = orchestratorMode,
                            onSelect = { orchestratorMode = it },
                        )

                        if (orchestratorMode) {
                            val activeRoleModel = if (editRole == "executor") executorModel else plannerModel
                            val activeRoleEffort = if (editRole == "executor") executorEffort else plannerEffort
                            val activeRoleEfforts = AgyModelCatalog.getValidEffortsForModel(activeRoleModel, catModels)
                            val sameRole = plannerModel == executorModel &&
                                AgyModelCatalog.clampEffortForModel(plannerModel, plannerEffort, catModels) ==
                                AgyModelCatalog.clampEffortForModel(executorModel, executorEffort, catModels)
                            val activePresetId = modelState?.takeIf {
                                it.kind == "preset" || AgyModelCatalog.isPresetModelId(it.model)
                            }?.model.orEmpty()

                            Column(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .verticalScroll(rememberScrollState())
                                    .padding(bottom = 68.dp),
                                verticalArrangement = Arrangement.spacedBy(10.dp),
                            ) {
                                Text("Presets", fontSize = 12.sp, fontWeight = FontWeight.Medium, color = palette.textSecondary)
                                FlowRow(
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    verticalArrangement = Arrangement.spacedBy(6.dp),
                                ) {
                                    listOf(
                                        "gemini-pro-orchestrator-neon" to "Orchestrator (Neon)",
                                        "gemini-pro-orchestrator" to "Orchestrator (Carbon)",
                                        "gemini-pro-orchestrator-argon" to "Orchestrator (Argon)",
                                    ).forEach { (presetId, presetLabel) ->
                                        ModelChoiceChip(
                                            label = presetLabel,
                                            leadingBrand = "gemini",
                                            selected = activePresetId == presetId,
                                            onClick = {
                                                onSaveModelState(
                                                    ModelState(
                                                        kind = "preset",
                                                        model = presetId,
                                                        effort = null,
                                                        userMode = modelState?.userMode,
                                                        orchestrator = null,
                                                    ),
                                                )
                                                onDismiss()
                                            },
                                        )
                                    }
                                }

                                HorizontalDivider(color = palette.borderSubtle)

                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                ) {
                                    ModelBrandIcon("agyremote", modifier = Modifier.size(13.dp))
                                    Text("Orchestrator (Custom)", fontSize = 12.sp, fontWeight = FontWeight.Medium, color = palette.textSecondary)
                                }
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    OrchestratorRoleTab(
                                        title = "Planner",
                                        subtitle = formatCompactRoleSummary(plannerModel, plannerEffort, catModels),
                                        selected = editRole == "planner",
                                        runsNext = !sameRole && orchPhase != "execute",
                                        onClick = { editRole = "planner" },
                                        modifier = Modifier.weight(1f),
                                    )
                                    OrchestratorRoleTab(
                                        title = "Executor",
                                        subtitle = formatCompactRoleSummary(executorModel, executorEffort, catModels),
                                        selected = editRole == "executor",
                                        runsNext = !sameRole && orchPhase == "execute",
                                        onClick = { editRole = "executor" },
                                        modifier = Modifier.weight(1f),
                                    )
                                }

                                Text(
                                    text = if (editRole == "executor") "Executor model" else "Planner model",
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.Medium,
                                    color = palette.textSecondary,
                                )
                                FlowRow(
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    verticalArrangement = Arrangement.spacedBy(6.dp),
                                ) {
                                    AgyModelCatalog.agyModels.forEach { m ->
                                        ModelChoiceChip(
                                            label = m.label,
                                            leadingBrand = modelBrandFor(m.id, "agy"),
                                            selected = activeRoleModel == m.id,
                                            onClick = {
                                                val clamped = AgyModelCatalog.clampEffortForModel(m.id, activeRoleEffort, catModels).orEmpty()
                                                if (editRole == "executor") {
                                                    executorModel = m.id
                                                    executorEffort = clamped
                                                } else {
                                                    plannerModel = m.id
                                                    plannerEffort = clamped
                                                }
                                            },
                                        )
                                    }
                                }

                                if (activeRoleEfforts.isNotEmpty()) {
                                    Text("Thinking effort", fontSize = 12.sp, fontWeight = FontWeight.Medium, color = palette.textSecondary)
                                    FlowRow(
                                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                                        verticalArrangement = Arrangement.spacedBy(6.dp),
                                    ) {
                                        activeRoleEfforts.forEach { eff ->
                                            EffortChip(effortDisplayLabel(eff), activeRoleEffort == eff) {
                                                if (editRole == "executor") executorEffort = eff else plannerEffort = eff
                                            }
                                        }
                                    }
                                } else {
                                    Text("Thinking effort: Fixed by model", fontSize = 11.5.sp, color = palette.textMuted)
                                }

                                HorizontalDivider(color = palette.borderSubtle)
                                val effectiveOptions = configOptions.ifEmpty { catalog?.configOptions.orEmpty() }
                                val modeOpt = effectiveOptions.firstOrNull { it.category == "mode" || it.id == "mode" }
                                val activeMode = modelState?.userMode?.takeIf { it.isNotBlank() }
                                    ?: modeOpt?.currentValue?.takeIf { it.isNotBlank() }
                                    ?: "default"
                                AgyModeSelectorBlock(
                                    appState = appState,
                                    modeChoices = ensureTurboModeChoices(modeOpt),
                                    activeMode = activeMode,
                                    onSelectMode = { valStr -> onSelectConfigOption("mode", valStr) },
                                )

                                Row(
                                    modifier = Modifier.fillMaxWidth().padding(top = 2.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    if (!sameRole) {
                                        Surface(
                                            color = palette.bgCanvas,
                                            shape = RoundedCornerShape(8.dp),
                                            border = BorderStroke(1.dp, if (orchPhase == "execute") palette.border else palette.green),
                                            modifier = Modifier
                                                .clip(RoundedCornerShape(8.dp))
                                                .clickable {
                                                    orchPhase = if (orchPhase == "execute") "plan" else "execute"
                                                },
                                        ) {
                                            Row(
                                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 7.dp),
                                                verticalAlignment = Alignment.CenterVertically,
                                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                            ) {
                                                Box(
                                                    modifier = Modifier
                                                        .size(6.dp)
                                                        .clip(CircleShape)
                                                        .background(if (orchPhase == "execute") palette.accent else palette.green),
                                                )
                                                Text(
                                                    text = if (orchPhase == "execute") "Next: Execute" else "Next: Plan",
                                                    fontSize = 12.sp,
                                                    fontWeight = FontWeight.Medium,
                                                    color = palette.textPrimary,
                                                )
                                            }
                                        }
                                    }
                                    AgySurfaceButton(
                                        text = "Apply Orchestrator",
                                        accentFill = true,
                                        onClick = {
                                            val cleanPlannerEffort = AgyModelCatalog.clampEffortForModel(plannerModel, plannerEffort, catModels)
                                            val cleanExecEffort = AgyModelCatalog.clampEffortForModel(executorModel, executorEffort, catModels)
                                            onSaveModelState(
                                                ModelState(
                                                    kind = "orchestrator",
                                                    model = "orchestrator",
                                                    effort = null,
                                                    userMode = modelState?.userMode,
                                                    orchestrator = OrchestratorState(
                                                        planner = OrchestratorSpec(plannerModel.trim(), cleanPlannerEffort),
                                                        executor = OrchestratorSpec(executorModel.trim(), cleanExecEffort),
                                                        phase = orchPhase,
                                                    ),
                                                ),
                                            )
                                            onDismiss()
                                        },
                                    )
                                }
                            }
                        } else {
                            val effectiveOptions = configOptions.ifEmpty { catalog?.configOptions.orEmpty() }
                            val currentModel = modelState?.takeIf { !it.isOrchestrator && it.model.isNotBlank() }?.model
                                ?: effectiveOptions.firstOrNull { it.category == "model" || it.id == "model" }?.currentValue.orEmpty()
                            val currentEffort = modelState?.takeIf { !it.isOrchestrator }?.effort
                                ?: effectiveOptions.firstOrNull { it.category == "thought_level" || it.id == "thought_level" }?.currentValue.orEmpty()
                            val validEfforts = AgyModelCatalog.getValidEffortsForModel(currentModel, catModels)
                            val modeOpt = effectiveOptions.firstOrNull { it.category == "mode" || it.id == "mode" }
                            val activeMode = modelState?.userMode?.takeIf { it.isNotBlank() }
                                ?: modeOpt?.currentValue?.takeIf { it.isNotBlank() }
                                ?: "default"

                            LazyColumn(
                                modifier = Modifier.fillMaxWidth().weight(1f, fill = false),
                                contentPadding = PaddingValues(bottom = 64.dp),
                                verticalArrangement = Arrangement.spacedBy(12.dp),
                            ) {
                                item(key = "agy-models") {
                                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                        Text("Model", fontSize = 12.sp, fontWeight = FontWeight.Medium, color = palette.textSecondary)
                                        FlowRow(
                                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                                            verticalArrangement = Arrangement.spacedBy(6.dp),
                                        ) {
                                            AgyModelCatalog.agyModels.forEach { m ->
                                                ModelChoiceChip(
                                                    label = m.label,
                                                    leadingBrand = modelBrandFor(m.id, "agy"),
                                                    selected = currentModel == m.id,
                                                    onClick = { onSelectConfigOption("model", m.id) },
                                                )
                                            }
                                        }
                                    }
                                }
                                if (validEfforts.isNotEmpty()) {
                                    item(key = "agy-efforts") {
                                        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                            Text("Effort", fontSize = 12.sp, fontWeight = FontWeight.Medium, color = palette.textSecondary)
                                            FlowRow(
                                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                                verticalArrangement = Arrangement.spacedBy(6.dp),
                                            ) {
                                                validEfforts.forEach { eff ->
                                                    EffortChip(effortDisplayLabel(eff), currentEffort == eff) {
                                                        onSelectConfigOption("thought_level", eff)
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                                item(key = "agy-mode") {
                                    AgyModeSelectorBlock(
                                        appState = appState,
                                        modeChoices = ensureTurboModeChoices(modeOpt),
                                        activeMode = activeMode,
                                        onSelectMode = { valStr -> onSelectConfigOption("mode", valStr) },
                                    )
                                }
                            }
                        }
                    }
                }

                // Floating Close pill (no dedicated bottom footer strip)
                Surface(
                    color = palette.bgSurface,
                    shape = CircleShape,
                    border = BorderStroke(1.dp, palette.border),
                    modifier = Modifier
                        .align(Alignment.BottomEnd)
                        .padding(14.dp)
                        .shadow(6.dp, CircleShape)
                        .clip(CircleShape)
                        .clickable(onClick = onDismiss),
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Icon(
                            imageVector = AgyIcons.Close,
                            contentDescription = "Close",
                            tint = palette.textSecondary,
                            modifier = Modifier.size(14.dp),
                        )
                        Text(
                            text = "Close",
                            fontSize = 12.5.sp,
                            fontWeight = FontWeight.Medium,
                            color = palette.textPrimary,
                        )
                    }
                }
            }
        }
        }
    }
}

@Composable
internal fun AgyModalAlertDialog(
    onDismissRequest: () -> Unit,
    title: @Composable () -> Unit,
    text: @Composable () -> Unit,
    confirmButton: @Composable () -> Unit,
    dismissButton: (@Composable () -> Unit)? = null,
    maxWidth: Dp = 480.dp,
) {
    val palette = LocalAgyPalette.current
    Dialog(
        onDismissRequest = onDismissRequest,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        AnimatedDialogContent {
            Surface(
                color = palette.bgPopover,
                shape = RoundedCornerShape(16.dp),
                border = BorderStroke(1.dp, palette.border),
                modifier = Modifier
                    .padding(horizontal = 20.dp, vertical = 24.dp)
                    .widthIn(min = 280.dp, max = maxWidth)
                    .fillMaxWidth()
                    .shadow(10.dp, RoundedCornerShape(16.dp)),
            ) {
                Column(
                    modifier = Modifier.padding(20.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    title()
                    Box(modifier = Modifier.fillMaxWidth()) {
                        text()
                    }
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        dismissButton?.invoke()
                        confirmButton()
                    }
                }
            }
        }
    }
}

private fun effortDisplayLabel(effort: String): String = when (effort.trim().lowercase()) {
    "low" -> "Low"
    "medium" -> "Medium"
    "high" -> "High"
    "xhigh" -> "Extra"
    else -> effort.replaceFirstChar { it.uppercase() }
}

private fun formatCompactRoleSummary(
    modelId: String,
    effort: String?,
    catalogModels: List<ProviderCatalogModel>,
): String {
    val name = AgyModelCatalog.displayName(modelId, compact = true)
    val clamped = AgyModelCatalog.clampEffortForModel(modelId, effort, catalogModels)
    return if (!clamped.isNullOrBlank()) "$name · ${effortDisplayLabel(clamped)}" else name
}

@Composable
private fun OrchestratorRoleTab(
    title: String,
    subtitle: String,
    selected: Boolean,
    runsNext: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val palette = LocalAgyPalette.current
    Surface(
        color = if (selected) palette.bgSurface else palette.bgCanvas,
        shape = RoundedCornerShape(10.dp),
        border = BorderStroke(1.dp, if (selected) palette.accent else palette.border),
        modifier = modifier
            .clip(RoundedCornerShape(10.dp))
            .clickable(onClick = onClick),
    ) {
        Column(
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(5.dp),
            ) {
                if (runsNext) {
                    Box(
                        modifier = Modifier
                            .size(6.dp)
                            .clip(CircleShape)
                            .background(palette.green),
                    )
                }
                Text(
                    text = title,
                    fontSize = 12.5.sp,
                    fontWeight = FontWeight.Medium,
                    color = if (selected) palette.textPrimary else palette.textSecondary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            Text(
                text = subtitle,
                fontSize = 11.5.sp,
                color = palette.textMuted,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun AgyModeSelectorBlock(
    appState: AgyAppState,
    modeChoices: List<ConfigOptionChoice>,
    activeMode: String,
    onSelectMode: (String) -> Unit,
) {
    val palette = LocalAgyPalette.current
    val desc = agyModeDescription(appState, activeMode, modeChoices.firstOrNull { it.value == activeMode }?.description.orEmpty())
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text("Mode", fontSize = 12.sp, fontWeight = FontWeight.Medium, color = palette.textSecondary)
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            modeChoices.forEach { ch ->
                val isTurbo = ch.value == "turbo"
                ModelChoiceChip(
                    label = ch.name.ifBlank { ch.value },
                    leadingIcon = if (isTurbo) AgyIcons.Bolt else null,
                    selected = ch.value == activeMode,
                    onClick = { onSelectMode(ch.value) },
                )
            }
        }
        if (desc.isNotBlank()) {
            Text(
                text = desc,
                fontSize = 11.5.sp,
                color = if (activeMode == "turbo") palette.amber else palette.textMuted,
            )
        }
    }
}

@Composable
private fun ModelChoiceChip(
    label: String,
    selected: Boolean,
    leadingBrand: String? = null,
    leadingIcon: androidx.compose.ui.graphics.vector.ImageVector? = null,
    onClick: () -> Unit,
) {
    val palette = LocalAgyPalette.current
    Surface(
        color = if (selected) palette.accent else palette.bgCanvas,
        shape = RoundedCornerShape(8.dp),
        border = BorderStroke(1.dp, if (selected) palette.accent else palette.border),
        modifier = Modifier
            .clip(RoundedCornerShape(8.dp))
            .clickable(onClick = onClick),
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(5.dp),
        ) {
            val resolvedIcon = leadingIcon ?: brandIconVector(leadingBrand)
            if (resolvedIcon != null) {
                val iconTint = if (selected) palette.onAccent else (brandIconColor(leadingBrand) ?: palette.textSecondary)
                Icon(resolvedIcon, null, tint = iconTint, modifier = Modifier.size(12.dp))
            }
            Text(
                text = label,
                fontSize = 12.sp,
                fontWeight = if (selected) FontWeight.Medium else FontWeight.Normal,
                color = if (selected) palette.onAccent else palette.textPrimary,
            )
        }
    }
}

@Composable
private fun EffortChip(label: String, selected: Boolean, onClick: () -> Unit) {
    val palette = LocalAgyPalette.current
    Surface(
        color = if (selected) palette.accent else palette.bgCanvas,
        shape = RoundedCornerShape(7.dp),
        border = BorderStroke(1.dp, if (selected) palette.accent else palette.border),
        modifier = Modifier.clip(RoundedCornerShape(7.dp)).clickable(onClick = onClick),
    ) {
        Text(
            text = label,
            fontSize = 12.sp,
            color = if (selected) palette.onAccent else palette.textPrimary,
            modifier = Modifier.padding(horizontal = 9.dp, vertical = 5.dp),
        )
    }
}

@Composable
private fun OpenCodeModelRow(
    id: String,
    label: String,
    selected: Boolean,
    pinned: Boolean,
    onSelect: () -> Unit,
    onTogglePin: () -> Unit,
) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(8.dp))
            .background(if (selected) palette.bgSurfaceHover else palette.bgPopover)
            .clickable(onClick = onSelect)
            .padding(horizontal = 8.dp, vertical = 7.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = label,
                fontSize = 13.sp,
                fontWeight = if (selected) FontWeight.Medium else FontWeight.Normal,
                color = palette.textPrimary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                text = id,
                fontSize = 11.sp,
                fontFamily = fonts.mono,
                color = palette.textMuted,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        AgyIconButton(
            icon = if (pinned) AgyIcons.StarFilled else AgyIcons.Star,
            contentDescription = if (pinned) "Unpin model" else "Pin model",
            tint = if (pinned) palette.amber else palette.textMuted,
            size = 28.dp,
            iconSize = 15.dp,
            onClick = onTogglePin,
        )
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun HandoffPreviewDialog(
    staged: StagedHandoffState,
    targetCatalog: ProviderCatalogResponse?,
    onRequestTargetCatalog: (String) -> Unit,
    onChangeMode: (String) -> Unit,
    onChangeTarget: (model: String, effort: String, label: String, modelState: ModelState?) -> Unit,
    onToggleArtifact: (String) -> Unit,
    onSaveBrief: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    val initialMd = staged.customBriefMarkdown ?: staged.preview?.markdown.orEmpty()
    var briefText by remember(initialMd) { mutableStateOf(initialMd) }

    LaunchedEffect(staged.targetProvider) {
        onRequestTargetCatalog(staged.targetProvider)
    }

    AgyModalAlertDialog(
        onDismissRequest = onDismiss,
        maxWidth = 520.dp,
        title = {
            Text(
                text = "Handoff to ${if (staged.targetProvider == "opencode") "OpenCode" else "Antigravity"}",
                fontSize = 16.sp,
                fontWeight = FontWeight.Medium,
                color = palette.textPrimary,
            )
        },
        text = {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(max = 460.dp)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                AgySegmentedControl(
                    options = listOf("compact" to "Compact", "balanced" to "Balanced", "deep" to "Deep"),
                    selected = if (staged.mode == "full") "deep" else staged.mode,
                    onSelect = onChangeMode,
                )

                // Target model & effort picker
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("Target model", fontSize = 12.sp, fontWeight = FontWeight.Medium, color = palette.textSecondary)
                    if (staged.targetProvider == "agy") {
                        val activeModel = staged.targetModel.ifBlank { "gemini-4-neon" }
                        val validEfforts = AgyModelCatalog.getValidEffortsForModel(activeModel, targetCatalog?.models.orEmpty())
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            AgyModelCatalog.agyModels.forEach { m ->
                                ModelChoiceChip(
                                    label = m.label,
                                    leadingBrand = modelBrandFor(m.id, "agy"),
                                    selected = staged.targetModel == m.id,
                                    onClick = {
                                        val eff = AgyModelCatalog.clampEffortForModel(m.id, staged.targetEffort.ifBlank { "high" })
                                        onChangeTarget(
                                            m.id,
                                            eff.orEmpty(),
                                            m.label,
                                            ModelState(kind = "single", model = m.id, effort = eff),
                                        )
                                    },
                                )
                            }
                        }
                        if (staged.targetModel.isNotBlank() && validEfforts.isNotEmpty()) {
                            FlowRow(
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                validEfforts.forEach { eff ->
                                    EffortChip(effortDisplayLabel(eff), staged.targetEffort == eff) {
                                        onChangeTarget(
                                            staged.targetModel,
                                            eff,
                                            AgyModelCatalog.displayName(staged.targetModel),
                                            ModelState(kind = "single", model = staged.targetModel, effort = eff),
                                        )
                                    }
                                }
                            }
                        }
                    } else {
                        val ocModels = remember(targetCatalog) {
                            val fromOpt = targetCatalog?.configOptions
                                ?.firstOrNull { it.category == "model" || it.id == "model" }
                                ?.options.orEmpty()
                                .map { it.value to it.name.ifBlank { it.value } }
                            val fromCat = targetCatalog?.models.orEmpty().map { it.effectiveId to it.effectiveLabel }
                            (fromOpt + fromCat).distinctBy { it.first }.take(12)
                        }
                        if (ocModels.isNotEmpty()) {
                            FlowRow(
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                ocModels.forEach { (id, label) ->
                                    ModelChoiceChip(
                                        label = label,
                                        selected = staged.targetModel == id,
                                        onClick = { onChangeTarget(id, "", label, null) },
                                    )
                                }
                            }
                        }
                    }
                }

                // Artifacts selection
                val availableArtifacts = staged.preview?.artifacts.orEmpty()
                if (availableArtifacts.isNotEmpty()) {
                    val selectedNames = (staged.artifactNames ?: staged.preview?.selectedArtifactNames.orEmpty()).toSet()
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text("Artifacts", fontSize = 12.sp, fontWeight = FontWeight.Medium, color = palette.textSecondary)
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            availableArtifacts.forEach { art ->
                                val picked = art.name in selectedNames
                                val kb = if (art.bytes >= 1024) "${(art.bytes + 512) / 1024}KB" else "${art.bytes}B"
                                ModelChoiceChip(
                                    label = "${if (picked) "✓ " else ""}${art.name} ($kb)",
                                    selected = picked,
                                    onClick = { onToggleArtifact(art.name) },
                                )
                            }
                        }
                    }
                }

                if (staged.loadingPreview) {
                    Box(Modifier.fillMaxWidth().padding(16.dp), contentAlignment = Alignment.Center) {
                        CircularProgressIndicator(Modifier.size(22.dp), strokeWidth = 2.dp, color = palette.accent)
                    }
                } else {
                    staged.preview?.stats?.let { st ->
                        val costText = staged.preview.costEstimate?.displayLabel.orEmpty()
                        Text(
                            text = buildString {
                                append("${st.includedTurns} turns · ~${formatTokensCompact(st.estTokens.toLong())} tokens")
                                if (costText.isNotBlank()) append(" · $costText")
                            },
                            fontSize = 11.5.sp,
                            fontFamily = fonts.mono,
                            color = palette.textMuted,
                            style = TextStyle(fontFeatureSettings = "tnum"),
                        )
                    }
                    AgyFlatInput(
                        value = briefText,
                        onValueChange = { briefText = it },
                        placeholder = "Handoff brief...",
                        singleLine = false,
                        mono = true,
                        modifier = Modifier.fillMaxWidth().height(210.dp),
                    )
                }
            }
        },
        confirmButton = {
            AgySurfaceButton(
                text = "Use Brief",
                accentFill = true,
                onClick = {
                    onSaveBrief(briefText)
                    onDismiss()
                },
            )
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text("Close", color = palette.textSecondary)
            }
        },
    )
}

@Composable
fun NewChatDialog(
    projects: List<ProjectInfo>,
    workspaces: List<WorkspaceEntry>,
    nodes: List<PairedNode>,
    localNodeLabel: String,
    nodeDefaults: Map<String, NodeDefaultInfo>,
    initialNodeId: String,
    isOpenCodeAvailable: (String) -> Boolean,
    onSelectNode: (String) -> Unit,
    onCreate: (provider: String, cwd: String, additionalDirectories: List<String>, nodeId: String) -> Unit,
    onDismiss: () -> Unit,
) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    var targetNodeId by remember(initialNodeId) { mutableStateOf(initialNodeId.ifBlank { "local" }) }
    var provider by remember { mutableStateOf("agy") }
    var searchQuery by remember { mutableStateOf("") }
    var customCwd by remember { mutableStateOf("") }
    var useCustomPath by remember { mutableStateOf(false) }

    val openCodeAllowed = isOpenCodeAvailable(targetNodeId)
    LaunchedEffect(targetNodeId, openCodeAllowed) {
        if (!openCodeAllowed && provider == "opencode") {
            provider = "agy"
        }
    }

    val allChoices = remember(projects, workspaces) {
        buildNewChatChoices(projects, workspaces)
    }
    val hostChoices = remember(allChoices, targetNodeId, nodes.size) {
        if (nodes.isEmpty()) {
            allChoices
        } else {
            allChoices.filter { it.nodeId == targetNodeId }.ifEmpty { allChoices }
        }
    }
    val q = searchQuery.trim().lowercase()
    val filteredChoices = remember(hostChoices, q) {
        hostChoices.filter { c ->
            q.isEmpty() ||
                c.label.lowercase().contains(q) ||
                c.displayPath.lowercase().contains(q)
        }
    }
    var selectedKey by remember(hostChoices) { mutableStateOf(hostChoices.firstOrNull()?.key ?: "") }
    val selectedChoice = filteredChoices.firstOrNull { it.key == selectedKey }
        ?: filteredChoices.firstOrNull()
        ?: hostChoices.firstOrNull()

    val pathPlaceholder = nodeDefaults[targetNodeId]?.defaultParentDir?.takeIf { it.isNotBlank() } ?: "~/Projects"

    AgyModalAlertDialog(
        onDismissRequest = onDismiss,
        maxWidth = 500.dp,
        title = { Text("New chat", fontSize = 16.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                if (nodes.isNotEmpty()) {
                    Text("Device", fontSize = 12.sp, color = palette.textSecondary)
                    Row(
                        modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        DeviceTargetChip(
                            label = localNodeLabel.ifBlank { "This Device" },
                            online = true,
                            selected = targetNodeId == "local",
                            onClick = {
                                targetNodeId = "local"
                                onSelectNode("local")
                            },
                        )
                        nodes.forEach { node ->
                            DeviceTargetChip(
                                label = node.label.ifBlank { node.id },
                                online = node.online,
                                selected = targetNodeId == node.id,
                                enabled = node.online,
                                onClick = {
                                    targetNodeId = node.id
                                    onSelectNode(node.id)
                                },
                            )
                        }
                    }
                }

                AgySegmentedControl(
                    options = listOf("agy" to "Antigravity", "opencode" to "OpenCode"),
                    selected = provider,
                    isOptionEnabled = { it != "opencode" || openCodeAllowed },
                    onSelect = { provider = it },
                )
                if (!openCodeAllowed) {
                    Text(
                        text = "OpenCode is unavailable on this device.",
                        fontSize = 11.5.sp,
                        color = palette.textMuted,
                    )
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text("Workspace", fontSize = 12.sp, color = palette.textSecondary)
                    Text(
                        text = if (useCustomPath) "Pick from list" else "Custom path",
                        fontSize = 11.5.sp,
                        fontWeight = FontWeight.Medium,
                        color = palette.accent,
                        modifier = Modifier.clickable { useCustomPath = !useCustomPath },
                    )
                }

                if (useCustomPath) {
                    AgyFlatInput(
                        value = customCwd,
                        onValueChange = { customCwd = it },
                        placeholder = "$pathPlaceholder/my-repo (or blank for general)",
                        mono = true,
                    )
                } else {
                    AgySearchInput(
                        value = searchQuery,
                        onValueChange = { searchQuery = it },
                        placeholder = "Search projects...",
                    )
                    LazyColumn(
                        modifier = Modifier.fillMaxWidth().heightIn(max = 220.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        items(filteredChoices, key = { "${it.nodeId}:${it.key}" }) { choice ->
                            val sel = choice.key == selectedChoice?.key
                            Surface(
                                color = if (sel) palette.bgSurfaceHover else palette.bgCanvas,
                                shape = RoundedCornerShape(8.dp),
                                border = BorderStroke(1.dp, if (sel) palette.accent else palette.borderSubtle),
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(8.dp))
                                    .clickable { selectedKey = choice.key },
                            ) {
                                Row(
                                    modifier = Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 7.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    Icon(AgyIcons.Folder, null, tint = if (sel) palette.accent else palette.textMuted, modifier = Modifier.size(13.dp))
                                    Text(
                                        text = choice.label,
                                        fontSize = 13.sp,
                                        fontWeight = if (sel) FontWeight.Medium else FontWeight.Normal,
                                        color = palette.textPrimary,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                        modifier = Modifier.weight(1f),
                                    )
                                    if (choice.displayPath.isNotBlank()) {
                                        Text(
                                            text = choice.displayPath,
                                            fontSize = 11.sp,
                                            fontFamily = fonts.mono,
                                            color = palette.textMuted,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                            modifier = Modifier.widthIn(max = 170.dp),
                                        )
                                    }
                                }
                            }
                        }
                        item(key = "__general__") {
                            val sel = selectedKey == "__general__" || (filteredChoices.isEmpty() && selectedChoice == null)
                            Surface(
                                color = if (sel) palette.bgSurfaceHover else palette.bgCanvas,
                                shape = RoundedCornerShape(8.dp),
                                border = BorderStroke(1.dp, if (sel) palette.accent else palette.borderSubtle),
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(8.dp))
                                    .clickable { selectedKey = "__general__" },
                            ) {
                                Row(
                                    modifier = Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 7.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    Icon(AgyIcons.Plus, null, tint = palette.textMuted, modifier = Modifier.size(13.dp))
                                    Text(
                                        text = "General (no folder)",
                                        fontSize = 13.sp,
                                        color = palette.textSecondary,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                }
                            }
                        }
                    }
                }
            }
        },
        confirmButton = {
            AgySurfaceButton(
                text = "Create",
                accentFill = true,
                onClick = {
                    if (useCustomPath) {
                        onCreate(provider, customCwd.trim(), emptyList(), targetNodeId)
                        onDismiss()
                    } else if (selectedKey == "__general__") {
                        onCreate(provider, "", emptyList(), targetNodeId)
                        onDismiss()
                    } else {
                        val chosen = selectedChoice
                        onCreate(
                            provider,
                            chosen?.cwd.orEmpty(),
                            chosen?.additionalDirectories.orEmpty(),
                            chosen?.nodeId ?: targetNodeId,
                        )
                        onDismiss()
                    }
                },
            )
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text("Cancel", color = palette.textSecondary)
            }
        },
    )
}

@Composable
private fun DeviceTargetChip(
    label: String,
    online: Boolean,
    selected: Boolean,
    enabled: Boolean = true,
    onClick: () -> Unit,
) {
    val palette = LocalAgyPalette.current
    Surface(
        color = if (selected) palette.bgSurfaceHover else palette.bgCanvas,
        shape = RoundedCornerShape(8.dp),
        border = BorderStroke(1.dp, if (selected) palette.accent else palette.borderSubtle),
        modifier = Modifier
            .clip(RoundedCornerShape(8.dp))
            .alpha(if (enabled) 1f else 0.45f)
            .clickable(enabled = enabled, onClick = onClick),
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 9.dp, vertical = 5.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Box(
                modifier = Modifier
                    .size(6.dp)
                    .clip(CircleShape)
                    .background(if (online) palette.green else palette.textMuted),
            )
            Text(
                text = label,
                fontSize = 12.sp,
                fontWeight = if (selected) FontWeight.Medium else FontWeight.Normal,
                color = if (selected) palette.textPrimary else palette.textSecondary,
                maxLines = 1,
            )
        }
    }
}

@Composable
fun AddProjectDialog(
    nodes: List<PairedNode>,
    localNodeLabel: String,
    nodeDefaults: Map<String, NodeDefaultInfo>,
    initialNodeId: String,
    fsBrowse: FsBrowseResponse?,
    fsBrowseLoading: Boolean,
    onBrowseFs: (path: String, nodeId: String?) -> Unit,
    onCreateProject: (CreateProjectRequest) -> Unit,
    onDismiss: () -> Unit,
) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    var mode by remember { mutableStateOf("existing") }
    var targetNodeId by remember(initialNodeId) { mutableStateOf(initialNodeId.ifBlank { "local" }) }
    val remoteNode = targetNodeId.takeIf { it != "local" }
    val defaultParent = nodeDefaults[targetNodeId]?.defaultParentDir?.takeIf { it.isNotBlank() } ?: "~/Projects"

    var parentDir by remember(targetNodeId, defaultParent) { mutableStateOf(defaultParent) }
    var newName by remember { mutableStateOf("") }
    var initGit by remember { mutableStateOf(true) }
    var selectedExistingPath by remember { mutableStateOf("") }
    var existingDisplayName by remember { mutableStateOf("") }

    LaunchedEffect(mode, targetNodeId) {
        if (mode == "existing") {
            selectedExistingPath = ""
            onBrowseFs("", remoteNode)
        }
    }

    LaunchedEffect(fsBrowse?.currentPath) {
        val cur = fsBrowse?.currentPath.orEmpty()
        if (cur.isNotBlank() && selectedExistingPath.isBlank()) {
            selectedExistingPath = cur
        }
    }

    AgyModalAlertDialog(
        onDismissRequest = onDismiss,
        maxWidth = 500.dp,
        title = { Text("Add project", fontSize = 16.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                AgySegmentedControl(
                    options = listOf("existing" to "Existing folder", "create" to "Create new folder"),
                    selected = mode,
                    onSelect = { mode = it },
                )

                if (nodes.isNotEmpty()) {
                    Row(
                        modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        DeviceTargetChip(
                            label = localNodeLabel.ifBlank { "This Device" },
                            online = true,
                            selected = targetNodeId == "local",
                            onClick = { targetNodeId = "local" },
                        )
                        nodes.forEach { node ->
                            DeviceTargetChip(
                                label = node.label.ifBlank { node.id },
                                online = node.online,
                                selected = targetNodeId == node.id,
                                enabled = node.online,
                                onClick = { targetNodeId = node.id },
                            )
                        }
                    }
                }

                if (mode == "existing") {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        val hasParent = !fsBrowse?.parentPath.isNullOrBlank()
                        AgyIconButton(
                            icon = AgyIcons.ChevronLeft,
                            contentDescription = "Parent directory",
                            size = 28.dp,
                            iconSize = 14.dp,
                            bordered = true,
                            enabled = hasParent && !fsBrowseLoading,
                            onClick = {
                                val parent = fsBrowse?.parentPath ?: return@AgyIconButton
                                selectedExistingPath = parent
                                onBrowseFs(parent, remoteNode)
                            },
                        )
                        Text(
                            text = fsBrowse?.displayPath?.ifBlank { fsBrowse.currentPath } ?: "Loading...",
                            fontSize = 12.sp,
                            fontFamily = fonts.mono,
                            color = palette.textPrimary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f),
                        )
                        Text(
                            text = "Use folder",
                            fontSize = 11.5.sp,
                            fontWeight = FontWeight.Medium,
                            color = palette.accent,
                            modifier = Modifier
                                .clip(RoundedCornerShape(6.dp))
                                .clickable(enabled = !fsBrowse?.currentPath.isNullOrBlank()) {
                                    selectedExistingPath = fsBrowse?.currentPath.orEmpty()
                                }
                                .padding(horizontal = 6.dp, vertical = 4.dp),
                        )
                    }

                    Surface(
                        color = palette.bgCanvas,
                        shape = RoundedCornerShape(9.dp),
                        border = BorderStroke(1.dp, palette.borderSubtle),
                        modifier = Modifier.fillMaxWidth().heightIn(min = 120.dp, max = 180.dp),
                    ) {
                        if (fsBrowseLoading && fsBrowse?.dirs.isNullOrEmpty()) {
                            Box(Modifier.fillMaxWidth().padding(24.dp), contentAlignment = Alignment.Center) {
                                CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp, color = palette.accent)
                            }
                        } else {
                            val dirs = fsBrowse?.dirs.orEmpty()
                            if (dirs.isEmpty()) {
                                Box(Modifier.fillMaxWidth().padding(16.dp), contentAlignment = Alignment.Center) {
                                    Text("No subdirectories", fontSize = 12.sp, color = palette.textMuted)
                                }
                            } else {
                                LazyColumn(
                                    modifier = Modifier.fillMaxWidth(),
                                    contentPadding = PaddingValues(4.dp),
                                    verticalArrangement = Arrangement.spacedBy(2.dp),
                                ) {
                                    items(dirs, key = { it.path }) { dir ->
                                        val isChosen = selectedExistingPath == dir.path
                                        Row(
                                            modifier = Modifier
                                                .fillMaxWidth()
                                                .clip(RoundedCornerShape(7.dp))
                                                .background(if (isChosen) palette.bgSurfaceHover else Color.Transparent)
                                                .clickable {
                                                    selectedExistingPath = dir.path
                                                    onBrowseFs(dir.path, remoteNode)
                                                }
                                                .padding(horizontal = 8.dp, vertical = 6.dp),
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(7.dp),
                                        ) {
                                            Icon(AgyIcons.Folder, null, tint = palette.textSecondary, modifier = Modifier.size(14.dp))
                                            Text(
                                                text = dir.name,
                                                fontSize = 12.5.sp,
                                                color = palette.textPrimary,
                                                maxLines = 1,
                                                overflow = TextOverflow.Ellipsis,
                                                modifier = Modifier.weight(1f),
                                            )
                                            if (dir.hasGit) {
                                                Text("git", fontSize = 10.5.sp, fontFamily = fonts.mono, color = palette.green)
                                            }
                                            AgyIconButton(
                                                icon = AgyIcons.Check,
                                                contentDescription = "Select folder",
                                                size = 22.dp,
                                                iconSize = 12.dp,
                                                tint = if (isChosen) palette.accent else palette.textMuted,
                                                onClick = { selectedExistingPath = dir.path },
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }

                    Text(
                        text = "Selected: ${selectedExistingPath.ifBlank { fsBrowse?.currentPath ?: "None" }}",
                        fontSize = 11.5.sp,
                        fontFamily = fonts.mono,
                        color = palette.textSecondary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    AgyFlatInput(
                        value = existingDisplayName,
                        onValueChange = { existingDisplayName = it },
                        placeholder = "Display name (optional)",
                    )
                } else {
                    Text("Parent directory", fontSize = 12.sp, color = palette.textSecondary)
                    AgyFlatInput(value = parentDir, onValueChange = { parentDir = it }, placeholder = defaultParent, mono = true)
                    Text("Folder name", fontSize = 12.sp, color = palette.textSecondary)
                    AgyFlatInput(value = newName, onValueChange = { newName = it }, placeholder = "my-project", mono = true)
                    Row(
                        modifier = Modifier.fillMaxWidth().clickable { initGit = !initGit }.padding(vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Surface(
                            color = if (initGit) palette.accent else palette.bgInput,
                            shape = RoundedCornerShape(5.dp),
                            border = BorderStroke(1.dp, if (initGit) palette.accent else palette.border),
                            modifier = Modifier.size(18.dp),
                        ) {
                            if (initGit) {
                                Icon(AgyIcons.Check, null, tint = palette.onAccent, modifier = Modifier.padding(2.dp))
                            }
                        }
                        Text("Initialize Git repository", fontSize = 13.sp, color = palette.textPrimary)
                    }
                }
            }
        },
        confirmButton = {
            val canConfirm = if (mode == "existing") {
                selectedExistingPath.isNotBlank() || !fsBrowse?.currentPath.isNullOrBlank()
            } else {
                newName.isNotBlank()
            }
            AgySurfaceButton(
                text = if (mode == "existing") "Add project" else "Create project",
                accentFill = true,
                enabled = canConfirm,
                onClick = {
                    val req = if (mode == "existing") {
                        CreateProjectRequest(
                            mode = "existing",
                            nodeId = remoteNode,
                            path = selectedExistingPath.ifBlank { fsBrowse?.currentPath.orEmpty() },
                            name = existingDisplayName.trim().takeIf { it.isNotEmpty() },
                        )
                    } else {
                        CreateProjectRequest(
                            mode = "create",
                            nodeId = remoteNode,
                            parentDir = parentDir.trim().ifBlank { defaultParent },
                            name = newName.trim(),
                            initGit = initGit,
                        )
                    }
                    onCreateProject(req)
                    onDismiss()
                },
            )
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text("Cancel", color = palette.textSecondary)
            }
        },
    )
}

@Composable
fun RenameProjectDialog(
    group: ProjectSessionGroup,
    onRename: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    val palette = LocalAgyPalette.current
    var text by remember(group.key) { mutableStateOf(group.label) }
    AgyModalAlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Rename project", fontSize = 15.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary) },
        text = { AgyFlatInput(value = text, onValueChange = { text = it }, placeholder = "Project name") },
        confirmButton = {
            AgySurfaceButton(
                text = "Save",
                accentFill = true,
                enabled = text.isNotBlank(),
                onClick = {
                    onRename(text.trim())
                    onDismiss()
                },
            )
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Cancel", color = palette.textSecondary) }
        },
    )
}

@Composable
fun MoveChatToProjectDialog(
    session: SessionSummary,
    projects: List<ProjectInfo>,
    groups: List<ProjectSessionGroup>,
    onMove: (projectId: String?) -> Unit,
    onDismiss: () -> Unit,
) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    val targetNode = session.resolvedNodeId
    var search by remember { mutableStateOf("") }
    var selectedProjectId by remember(session.sessionId) { mutableStateOf<String?>(session.projectId.takeIf { it.isNotBlank() }) }

    val candidates = remember(projects, groups, targetNode) {
        val seen = mutableSetOf<String>()
        val out = mutableListOf<Pair<String, String>>()
        projects.filter { (it.nodeId ?: "local") == targetNode }.forEach { p ->
            val pid = p.id.ifBlank { p.key }
            if (pid.isNotBlank() && pid != "__unassigned__" && seen.add(pid)) {
                out.add(pid to p.name.ifBlank { pid })
            }
        }
        groups.filter { (it.nodeId ?: "local") == targetNode }.forEach { g ->
            val pid = g.projectId.ifBlank { g.key }
            if (pid.isNotBlank() && pid != "__unassigned__" && seen.add(pid)) {
                out.add(pid to g.label)
            }
        }
        out
    }
    val q = search.trim().lowercase()
    val filtered = remember(candidates, q) {
        candidates.filter { (_, label) -> q.isEmpty() || label.lowercase().contains(q) }
    }

    AgyModalAlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Move chat to project", fontSize = 15.5.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    text = session.displayTitle,
                    fontSize = 12.sp,
                    color = palette.textMuted,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                AgySearchInput(value = search, onValueChange = { search = it }, placeholder = "Filter projects...")
                LazyColumn(
                    modifier = Modifier.fillMaxWidth().heightIn(max = 220.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    item(key = "__default__") {
                        val sel = selectedProjectId == null
                        Surface(
                            color = if (sel) palette.bgSurfaceHover else palette.bgCanvas,
                            shape = RoundedCornerShape(8.dp),
                            border = BorderStroke(1.dp, if (sel) palette.accent else palette.borderSubtle),
                            modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).clickable { selectedProjectId = null },
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                Icon(AgyIcons.Refresh, null, tint = palette.textMuted, modifier = Modifier.size(13.dp))
                                Text("Default (from folder path)", fontSize = 13.sp, color = palette.textPrimary)
                            }
                        }
                    }
                    items(filtered, key = { it.first }) { (pid, label) ->
                        val sel = selectedProjectId == pid
                        Surface(
                            color = if (sel) palette.bgSurfaceHover else palette.bgCanvas,
                            shape = RoundedCornerShape(8.dp),
                            border = BorderStroke(1.dp, if (sel) palette.accent else palette.borderSubtle),
                            modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).clickable { selectedProjectId = pid },
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                Icon(AgyIcons.Folder, null, tint = if (sel) palette.accent else palette.textMuted, modifier = Modifier.size(13.dp))
                                Text(
                                    text = label,
                                    fontSize = 13.sp,
                                    fontWeight = if (sel) FontWeight.Medium else FontWeight.Normal,
                                    color = palette.textPrimary,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.weight(1f),
                                )
                                Text(pid.take(10), fontSize = 10.5.sp, fontFamily = fonts.mono, color = palette.textMuted)
                            }
                        }
                    }
                }
            }
        },
        confirmButton = {
            AgySurfaceButton(
                text = "Move",
                accentFill = true,
                onClick = {
                    onMove(selectedProjectId)
                    onDismiss()
                },
            )
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Cancel", color = palette.textSecondary) }
        },
    )
}

@Composable
fun MergeProjectDialog(
    sourceGroup: ProjectSessionGroup,
    allGroups: List<ProjectSessionGroup>,
    onMerge: (targetId: String, targetName: String?) -> Unit,
    onDismiss: () -> Unit,
) {
    val palette = LocalAgyPalette.current
    val sourcePid = sourceGroup.projectId.ifBlank { sourceGroup.key }
    val sourceNode = sourceGroup.nodeId ?: "local"
    val targets = remember(allGroups, sourcePid, sourceNode) {
        allGroups.filter { g ->
            val pid = g.projectId.ifBlank { g.key }
            (g.nodeId ?: "local") == sourceNode && pid != sourcePid && pid != "__unassigned__"
        }
    }
    var selectedTargetId by remember(targets) { mutableStateOf(targets.firstOrNull()?.let { it.projectId.ifBlank { it.key } }.orEmpty()) }
    var targetNameOverride by remember { mutableStateOf("") }

    AgyModalAlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Merge \"${sourceGroup.label}\"", fontSize = 15.5.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    text = "Move all chats and folders into another project on the same device.",
                    fontSize = 12.5.sp,
                    color = palette.textSecondary,
                )
                if (targets.isEmpty()) {
                    Text("No other projects on this device to merge into.", fontSize = 12.sp, color = palette.textMuted)
                } else {
                    LazyColumn(
                        modifier = Modifier.fillMaxWidth().heightIn(max = 180.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        items(targets, key = { it.key }) { target ->
                            val tid = target.projectId.ifBlank { target.key }
                            val sel = tid == selectedTargetId
                            Surface(
                                color = if (sel) palette.bgSurfaceHover else palette.bgCanvas,
                                shape = RoundedCornerShape(8.dp),
                                border = BorderStroke(1.dp, if (sel) palette.accent else palette.borderSubtle),
                                modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).clickable { selectedTargetId = tid },
                            ) {
                                Row(
                                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    Icon(AgyIcons.Merge, null, tint = if (sel) palette.accent else palette.textMuted, modifier = Modifier.size(13.dp))
                                    Text(target.label, fontSize = 13.sp, color = palette.textPrimary, modifier = Modifier.weight(1f))
                                    Text("${target.sessions.size}", fontSize = 11.sp, color = palette.textMuted, style = TextStyle(fontFeatureSettings = "tnum"))
                                }
                            }
                        }
                    }
                    AgyFlatInput(
                        value = targetNameOverride,
                        onValueChange = { targetNameOverride = it },
                        placeholder = "Merged project name (optional)",
                    )
                }
            }
        },
        confirmButton = {
            AgySurfaceButton(
                text = "Merge",
                accentFill = true,
                enabled = selectedTargetId.isNotBlank(),
                onClick = {
                    onMerge(selectedTargetId, targetNameOverride.trim().takeIf { it.isNotEmpty() })
                    onDismiss()
                },
            )
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Cancel", color = palette.textSecondary) }
        },
    )
}

@Composable
fun DeleteProjectDialog(
    group: ProjectSessionGroup,
    onConfirm: (archiveChats: Boolean, cleanConversations: Boolean) -> Unit,
    onDismiss: () -> Unit,
) {
    val palette = LocalAgyPalette.current
    var archiveChats by remember { mutableStateOf(true) }
    var cleanConversations by remember { mutableStateOf(false) }

    AgyModalAlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Remove \"${group.label}\"?", fontSize = 15.5.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    text = "Removes this project from your sidebar. Your code directory on disk and token usage history in Usage & Quota are preserved.",
                    fontSize = 12.5.sp,
                    color = palette.textSecondary,
                )
                DialogCheckboxRow(
                    label = "Archive ${group.sessions.size} chat(s) in this project",
                    checked = archiveChats,
                    onToggle = { archiveChats = !archiveChats },
                )
                DialogCheckboxRow(
                    label = "Also delete local conversation files from CLI storage",
                    checked = cleanConversations,
                    onToggle = { cleanConversations = !cleanConversations },
                    warning = cleanConversations,
                )
            }
        },
        confirmButton = {
            AgySurfaceButton(
                text = "Remove",
                dangerOutline = true,
                onClick = {
                    onConfirm(archiveChats, cleanConversations)
                    onDismiss()
                },
            )
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Cancel", color = palette.textSecondary) }
        },
    )
}

@Composable
private fun DialogCheckboxRow(
    label: String,
    checked: Boolean,
    onToggle: () -> Unit,
    warning: Boolean = false,
) {
    val palette = LocalAgyPalette.current
    Row(
        modifier = Modifier.fillMaxWidth().clickable(onClick = onToggle).padding(vertical = 3.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Surface(
            color = if (checked) (if (warning) palette.amber else palette.accent) else palette.bgInput,
            shape = RoundedCornerShape(5.dp),
            border = BorderStroke(1.dp, if (checked) (if (warning) palette.amber else palette.accent) else palette.border),
            modifier = Modifier.size(18.dp),
        ) {
            if (checked) {
                Icon(AgyIcons.Check, null, tint = if (warning) Color.White else palette.onAccent, modifier = Modifier.padding(2.dp))
            }
        }
        Text(
            text = label,
            fontSize = 12.5.sp,
            color = if (warning) palette.amber else palette.textPrimary,
        )
    }
}

@Composable
fun RenameSessionDialog(
    session: SessionSummary,
    onRename: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    val palette = LocalAgyPalette.current
    var text by remember(session.sessionId) { mutableStateOf(session.displayTitle) }
    AgyModalAlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Rename conversation", fontSize = 15.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary) },
        text = {
            AgyFlatInput(value = text, onValueChange = { text = it }, placeholder = "Conversation title")
        },
        confirmButton = {
            AgySurfaceButton(
                text = "Save",
                accentFill = true,
                onClick = {
                    onRename(text)
                    onDismiss()
                },
            )
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text("Cancel", color = palette.textSecondary)
            }
        },
    )
}

@Composable
fun WorkspaceFilePickerDialog(
    rootTree: List<FileTreeNode>,
    folderChildren: Map<String, List<FileTreeNode>>,
    loading: Boolean,
    onRefreshRoot: () -> Unit,
    onPickFile: (path: String, source: String) -> Unit,
    onDismiss: () -> Unit,
) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    var query by remember { mutableStateOf("") }

    LaunchedEffect(Unit) {
        if (rootTree.isEmpty()) onRefreshRoot()
    }

    val flatFiles = remember(rootTree, folderChildren) {
        val out = mutableListOf<FileTreeNode>()
        fun walk(nodes: List<FileTreeNode>) {
            for (n in nodes) {
                if (n.type == "folder") {
                    walk(n.children ?: folderChildren[n.path].orEmpty())
                } else {
                    out.add(n)
                }
            }
        }
        walk(rootTree)
        out
    }
    val q = query.trim().lowercase()
    val filtered = remember(flatFiles, q) {
        flatFiles.filter { q.isEmpty() || it.path.lowercase().contains(q) || it.name.lowercase().contains(q) }.take(80)
    }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        AnimatedDialogContent {
            Surface(
                color = palette.bgPopover,
                shape = RoundedCornerShape(16.dp),
                border = BorderStroke(1.dp, palette.border),
                modifier = Modifier
                    .padding(horizontal = 16.dp, vertical = 24.dp)
                    .widthIn(max = 460.dp)
                    .fillMaxWidth()
                    .heightIn(max = 520.dp)
                    .shadow(10.dp, RoundedCornerShape(16.dp)),
            ) {
                Box(modifier = Modifier.fillMaxWidth()) {
                    Column(
                        modifier = Modifier.fillMaxWidth().padding(start = 18.dp, end = 18.dp, top = 16.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Text("Attach workspace file", fontSize = 15.5.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
                        AgySearchInput(
                            value = query,
                            onValueChange = { query = it },
                            placeholder = "Search workspace or artifact files...",
                        )
                        if (loading && flatFiles.isEmpty()) {
                            Box(Modifier.fillMaxWidth().padding(24.dp), contentAlignment = Alignment.Center) {
                                CircularProgressIndicator(Modifier.size(22.dp), strokeWidth = 2.dp, color = palette.accent)
                            }
                        } else if (filtered.isEmpty()) {
                            Text(
                                text = if (flatFiles.isEmpty()) "No workspace files loaded." else "No matching files.",
                                fontSize = 12.5.sp,
                                color = palette.textMuted,
                                modifier = Modifier.padding(bottom = 64.dp),
                            )
                        } else {
                            LazyColumn(
                                modifier = Modifier.fillMaxWidth().weight(1f, fill = false),
                                contentPadding = PaddingValues(bottom = 64.dp),
                                verticalArrangement = Arrangement.spacedBy(4.dp),
                            ) {
                                items(filtered, key = { "${it.source}:${it.path}" }) { file ->
                                    Row(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .clip(RoundedCornerShape(8.dp))
                                            .clickable {
                                                onPickFile(file.path, file.source)
                                                onDismiss()
                                            }
                                            .padding(horizontal = 8.dp, vertical = 8.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                                    ) {
                                        Icon(AgyIcons.FileText, null, tint = palette.textMuted, modifier = Modifier.size(14.dp))
                                        Text(
                                            text = file.path,
                                            fontSize = 12.5.sp,
                                            fontFamily = fonts.mono,
                                            color = palette.textPrimary,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                            modifier = Modifier.weight(1f),
                                        )
                                    }
                                }
                            }
                        }
                    }
                    Surface(
                        color = palette.bgSurface,
                        shape = CircleShape,
                        border = BorderStroke(1.dp, palette.border),
                        modifier = Modifier
                            .align(Alignment.BottomEnd)
                            .padding(14.dp)
                            .shadow(6.dp, CircleShape)
                            .clip(CircleShape)
                            .clickable(onClick = onDismiss),
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            Icon(AgyIcons.Close, "Close", tint = palette.textSecondary, modifier = Modifier.size(14.dp))
                            Text("Close", fontSize = 12.5.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
                        }
                    }
                }
            }
        }
    }
}

private fun formatBytes(bytes: Int): String = when {
    bytes >= 1024 * 1024 -> "${formatDecimal(bytes / (1024.0 * 1024.0), 1)} MiB"
    bytes >= 1024 -> "${bytes / 1024} KiB"
    else -> "${bytes} B"
}
