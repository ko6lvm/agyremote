package org.ko6lvm.agyremote.shared.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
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
import androidx.compose.material3.AlertDialog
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.onFocusChanged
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
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import kotlinx.coroutines.delay
import org.ko6lvm.agyremote.shared.currentEpochMillis
import org.ko6lvm.agyremote.shared.model.AgyModelCatalog
import org.ko6lvm.agyremote.shared.model.ConfigOption
import org.ko6lvm.agyremote.shared.model.FileTreeNode
import org.ko6lvm.agyremote.shared.model.LiveChecklist
import org.ko6lvm.agyremote.shared.model.ModelState
import org.ko6lvm.agyremote.shared.model.OrchestratorSpec
import org.ko6lvm.agyremote.shared.model.OrchestratorState
import org.ko6lvm.agyremote.shared.model.ProjectInfo
import org.ko6lvm.agyremote.shared.model.PromptAttachment
import org.ko6lvm.agyremote.shared.model.ProviderCatalogModel
import org.ko6lvm.agyremote.shared.model.ProviderCatalogResponse
import org.ko6lvm.agyremote.shared.model.SessionSummary
import org.ko6lvm.agyremote.shared.model.WorkspaceEntry
import org.ko6lvm.agyremote.shared.net.WsConnectionState
import org.ko6lvm.agyremote.shared.pickAttachmentFile
import org.ko6lvm.agyremote.shared.state.AgyAppState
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
import org.ko6lvm.agyremote.shared.ui.theme.LocalAgyFonts
import org.ko6lvm.agyremote.shared.ui.theme.LocalAgyPalette

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ComposerArea(
    state: AgyAppState,
    isCompact: Boolean,
    onDraftChange: (String) -> Unit,
    onAddAttachment: (PromptAttachment) -> Unit,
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
    val slashMatches = remember(state.draftText, state.mergedSlashCommands) {
        val raw = state.draftText
        if (raw.startsWith("/") && !raw.contains(" ") && !raw.contains("\n")) {
            val q = raw.lowercase()
            state.mergedSlashCommands.filter { it.name.lowercase().startsWith(q) }.take(8)
        } else {
            emptyList()
        }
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
            // Docked Live Checklist (matches .docked-checklist above composer)
            state.activeChecklist?.takeIf { it.steps.isNotEmpty() }?.let { checklist ->
                DockedChecklistCard(checklist)
            }

            // Orchestrator Proceed bar
            if (state.awaitingProceed) {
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
                            modifier = Modifier.clip(RoundedCornerShape(8.dp)).clickable(onClick = onProceed),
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
            state.stagedHandoff?.let { staged ->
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
                            Text(meta, fontSize = 11.5.sp, color = palette.textMuted)
                        }
                        Text(
                            text = "Preview",
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Medium,
                            color = palette.accent,
                            modifier = Modifier.clickable(onClick = onOpenHandoffPreview).padding(4.dp),
                        )
                        AgyIconButton(
                            icon = AgyIcons.Close,
                            contentDescription = "Cancel handoff",
                            size = 26.dp,
                            iconSize = 14.dp,
                            onClick = onClearHandoff,
                        )
                    }
                }
            }

            // Queued follow-up messages bar
            if (state.queuedMessages.isNotEmpty()) {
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
                            Text("Queued (${state.queuedMessages.size})", fontSize = 11.5.sp, fontWeight = FontWeight.Medium, color = palette.textSecondary)
                            Text("Clear", fontSize = 11.5.sp, color = palette.textMuted, modifier = Modifier.clickable(onClick = onClearQueued))
                        }
                        state.queuedMessages.forEach { q ->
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
                                Text("Send now", fontSize = 11.5.sp, fontWeight = FontWeight.Medium, color = palette.accent, modifier = Modifier.clickable { onSendQueuedNow(q.id) })
                                AgyIconButton(icon = AgyIcons.Close, contentDescription = "Remove", size = 22.dp, iconSize = 12.dp, onClick = { onRemoveQueued(q.id) })
                            }
                        }
                    }
                }
            }

            // Slash-command menu floating right above composer card (.slash-menu)
            if (slashMatches.isNotEmpty()) {
                Surface(
                    color = palette.bgPopover,
                    shape = RoundedCornerShape(12.dp),
                    border = BorderStroke(1.dp, palette.border),
                    modifier = Modifier.fillMaxWidth().shadow(6.dp, RoundedCornerShape(12.dp)),
                ) {
                    Column(modifier = Modifier.padding(6.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        slashMatches.forEach { cmd ->
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(8.dp))
                                    .clickable { onDraftChange("${cmd.name} ") }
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
                    if (state.pendingAttachments.isNotEmpty()) {
                        FlowRow(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            state.pendingAttachments.forEachIndexed { idx, att ->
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
                                        )
                                        Icon(
                                            imageVector = AgyIcons.Close,
                                            contentDescription = "Remove attachment",
                                            tint = palette.textMuted,
                                            modifier = Modifier
                                                .size(13.dp)
                                                .clickable { onRemoveAttachment(idx) },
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
                                    onClick = { attachMenuOpen = true },
                                )
                                DropdownMenu(
                                    expanded = attachMenuOpen,
                                    onDismissRequest = { attachMenuOpen = false },
                                    containerColor = palette.bgPopover,
                                ) {
                                    DropdownMenuItem(
                                        leadingIcon = { Icon(AgyIcons.Image, null, tint = palette.textSecondary, modifier = Modifier.size(15.dp)) },
                                        text = { Text("Attach image or local file", fontSize = 13.sp, color = palette.textPrimary) },
                                        onClick = {
                                            attachMenuOpen = false
                                            pickAttachmentFile { picked ->
                                                if (picked != null) onAddAttachment(picked)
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
                                        leadingIcon = { Icon(AgyIcons.Refresh, null, tint = palette.textSecondary, modifier = Modifier.size(15.dp)) },
                                        text = {
                                            Text(
                                                text = if (active.provider == "opencode") "Switch to Antigravity" else "Switch to OpenCode",
                                                fontSize = 13.sp,
                                                color = palette.textPrimary,
                                            )
                                        },
                                        onClick = {
                                            attachMenuOpen = false
                                            onStageSwitchProvider()
                                        },
                                    )
                                }
                            }

                            if (!isCompact) {
                                AgyPillTrigger(
                                    label = if (active.provider == "opencode") "OpenCode" else "Antigravity",
                                    onClick = onStageSwitchProvider,
                                )
                            }
                        }

                        // Right controls: Model/Effort pill + 1:1 Web Send/Stop/Queue morph (app.js:2816-2837)
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            val modelLabel = resolveActiveModelPill(state, compact = isCompact)
                            AgyPillTrigger(
                                label = modelLabel,
                                onClick = onOpenModelPicker,
                                modifier = Modifier.widthIn(max = if (isCompact) 185.dp else 280.dp),
                            )

                            val hasDraft = state.draftText.isNotBlank() || state.pendingAttachments.isNotEmpty()
                            val canQueue = active.busy && hasDraft

                            if (active.busy) {
                                AgyStopButton(onClick = onCancelTurn)
                            }
                            if (!active.busy || canQueue) {
                                AgySendButton(
                                    onClick = { onSendPrompt(active.busy) },
                                    enabled = hasDraft && !state.sendingPrompt && !state.attachingSession,
                                    isQueue = active.busy,
                                )
                            }
                        }
                    }
                }
            }

            // Footnote (.composer-footnote) — live connection status + attaching/elapsed timer
            if (!isCompact || state.attachingSession || elapsedLabel.isNotBlank() || state.wsState != WsConnectionState.Connected) {
                val prov = if (active.provider == "opencode") "OpenCode ACP" else "Antigravity ACP"
                val connPrefix = when (state.wsState) {
                    WsConnectionState.Connected -> "Connected to $prov"
                    WsConnectionState.Connecting -> "Connecting to $prov..."
                    WsConnectionState.Disconnected -> "Offline · reconnecting..."
                }
                val footnote = when {
                    state.attachingSession -> "Attaching session..."
                    elapsedLabel.isNotBlank() -> "$connPrefix · Running $elapsedLabel"
                    else -> connPrefix
                }
                Text(
                    text = footnote,
                    fontSize = 11.5.sp,
                    color = when {
                        state.wsState == WsConnectionState.Disconnected -> palette.red
                        state.wsState == WsConnectionState.Connecting || state.attachingSession -> palette.amber
                        elapsedLabel.isNotBlank() -> palette.green
                        else -> palette.textMuted
                    },
                    textAlign = TextAlign.Center,
                    modifier = Modifier.fillMaxWidth().padding(top = 1.dp),
                )
            }
        }
    }
}

@Composable
private fun DockedChecklistCard(checklist: LiveChecklist) {
    val palette = LocalAgyPalette.current
    var expanded by remember(checklist.title) { mutableStateOf(false) }
    val done = checklist.steps.count { it.status == "done" }
    val inProgress = checklist.steps.firstOrNull { it.status == "in_progress" }

    Surface(
        color = palette.bgSurface,
        shape = RoundedCornerShape(12.dp),
        border = BorderStroke(1.dp, palette.border),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth().clickable { expanded = !expanded },
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Icon(
                    imageVector = if (expanded) AgyIcons.ChevronDown else AgyIcons.ChevronRight,
                    contentDescription = null,
                    tint = palette.textMuted,
                    modifier = Modifier.size(14.dp),
                )
                Text(
                    text = inProgress?.title ?: checklist.title.ifBlank { "Turn Plan" },
                    fontSize = 12.5.sp,
                    fontWeight = FontWeight.Medium,
                    color = palette.textPrimary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                Text(
                    text = "$done/${checklist.steps.size}",
                    fontSize = 11.5.sp,
                    fontFamily = LocalAgyFonts.current.mono,
                    color = palette.textMuted,
                )
            }
            if (expanded) {
                Column(verticalArrangement = Arrangement.spacedBy(4.dp), modifier = Modifier.padding(start = 20.dp)) {
                    checklist.steps.forEach { st ->
                        val (glyph, color) = when (st.status) {
                            "done" -> "✓" to palette.green
                            "in_progress" -> "●" to palette.accent
                            "failed" -> "✗" to palette.red
                            else -> "○" to palette.textMuted
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text(glyph, fontSize = 11.5.sp, color = color)
                            Text(
                                text = st.title,
                                fontSize = 12.sp,
                                color = if (st.status == "done") palette.textSecondary else palette.textPrimary,
                            )
                        }
                    }
                }
            }
        }
    }
}

private fun resolveActiveModelPill(state: AgyAppState, compact: Boolean): String {
    val active = state.activeSession ?: return "Model"
    val ms = state.activeModelState
    if (ms != null && active.provider == "agy") {
        if (ms.isOrchestrator) {
            val phase = if (ms.effectivePhase == "execute") "Exec" else "Plan"
            return if (compact) "Orch · $phase" else "Orchestrator · $phase"
        }
        if (ms.model.isNotBlank()) {
            val shortName = AgyModelCatalog.displayName(ms.model, compact)
            val eff = ms.effort?.takeIf { it.isNotBlank() }?.let { " · ${effortDisplayLabel(it)}" } ?: ""
            return "$shortName$eff"
        }
    }
    val modelOpt = state.activeConfigOptions.firstOrNull { it.category == "model" || it.id == "model" }
    val rawName = modelOpt?.options?.firstOrNull { it.value == modelOpt.currentValue }?.name
        ?: modelOpt?.currentValue?.takeIf { it.isNotBlank() }
        ?: if (active.provider == "opencode") "OpenCode" else "Model"
    val display = AgyModelCatalog.displayName(rawName, compact)
    val effortOpt = state.activeConfigOptions.firstOrNull {
        it.category == "thought_level" || it.id == "thought_level" || it.id == "effort"
    }
    val effortVal = effortOpt?.currentValue?.takeIf { it.isNotBlank() && !it.equals("default", ignoreCase = true) }
    return if (!effortVal.isNullOrBlank()) "$display · ${effortDisplayLabel(effortVal)}" else display
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ModelPickerDialog(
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
                                Text("Native presets", fontSize = 12.sp, fontWeight = FontWeight.Medium, color = palette.textSecondary)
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

                                Text("Custom roles", fontSize = 12.sp, fontWeight = FontWeight.Medium, color = palette.textSecondary)
                                // Single unified Planner / Executor role switcher (replaces duplicate switch + stacked sections)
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
                                if (modeOpt != null && modeOpt.options.isNotEmpty()) {
                                    item(key = "agy-mode") {
                                        val activeMode = modelState?.userMode?.takeIf { it.isNotBlank() } ?: modeOpt.currentValue
                                        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                            Text(
                                                text = modeOpt.name.ifBlank { "Mode" },
                                                fontSize = 12.sp,
                                                fontWeight = FontWeight.Medium,
                                                color = palette.textSecondary,
                                            )
                                            FlowRow(
                                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                                verticalArrangement = Arrangement.spacedBy(6.dp),
                                            ) {
                                                modeOpt.options.forEach { ch ->
                                                    ModelChoiceChip(
                                                        label = ch.name.ifBlank { ch.value },
                                                        selected = ch.value == activeMode,
                                                        onClick = { onSelectConfigOption("mode", ch.value) },
                                                    )
                                                }
                                            }
                                        }
                                    }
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

@Composable
private fun ModelChoiceChip(label: String, selected: Boolean, onClick: () -> Unit) {
    val palette = LocalAgyPalette.current
    Surface(
        color = if (selected) palette.accent else palette.bgCanvas,
        shape = RoundedCornerShape(8.dp),
        border = BorderStroke(1.dp, if (selected) palette.accent else palette.border),
        modifier = Modifier
            .clip(RoundedCornerShape(8.dp))
            .clickable(onClick = onClick),
    ) {
        Text(
            text = label,
            fontSize = 12.sp,
            fontWeight = if (selected) FontWeight.Medium else FontWeight.Normal,
            color = if (selected) androidx.compose.ui.graphics.Color.White else palette.textPrimary,
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
        )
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
            color = if (selected) androidx.compose.ui.graphics.Color.White else palette.textPrimary,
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

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = palette.bgPopover,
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
                                    EffortChip(eff, staged.targetEffort == eff) {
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
    onCreate: (provider: String, cwd: String) -> Unit,
    onDismiss: () -> Unit,
) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    var provider by remember { mutableStateOf("agy") }
    val choices = remember(projects, workspaces) {
        val fromProjects = projects.filter { it.cwd.isNotBlank() }.map { it.name.ifBlank { it.cwd } to it.cwd }
        val fromWs = workspaces.filter { it.path.isNotBlank() }.map { it.name.ifBlank { it.displayPath } to it.path }
        val merged = (fromProjects + fromWs).distinctBy { it.second }
        merged + ("Unassigned (no folder)" to "")
    }
    var selectedCwd by remember(choices) { mutableStateOf(choices.firstOrNull()?.second ?: "") }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = palette.bgPopover,
        title = { Text("New chat", fontSize = 16.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                AgySegmentedControl(
                    options = listOf("agy" to "Antigravity", "opencode" to "OpenCode"),
                    selected = provider,
                    onSelect = { provider = it },
                )
                Text("Project workspace", fontSize = 12.sp, color = palette.textSecondary)
                LazyColumn(
                    modifier = Modifier.fillMaxWidth().heightIn(max = 220.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    items(choices) { (label, cwd) ->
                        val sel = cwd == selectedCwd
                        Surface(
                            color = if (sel) palette.bgSurfaceHover else palette.bgCanvas,
                            shape = RoundedCornerShape(9.dp),
                            border = BorderStroke(1.dp, if (sel) palette.accent else palette.borderSubtle),
                            modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(9.dp)).clickable { selectedCwd = cwd },
                        ) {
                            Column(modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp)) {
                                Text(label, fontSize = 13.sp, fontWeight = if (sel) FontWeight.Medium else FontWeight.Normal, color = palette.textPrimary)
                                if (cwd.isNotBlank()) {
                                    Text(
                                        text = cwd,
                                        fontSize = 11.sp,
                                        fontFamily = fonts.mono,
                                        color = palette.textMuted,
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
                    onCreate(provider, selectedCwd)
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
fun NewFolderDialog(
    onCreate: (parentDir: String, name: String, initGit: Boolean) -> Unit,
    onDismiss: () -> Unit,
) {
    val palette = LocalAgyPalette.current
    var parentDir by remember { mutableStateOf("~/Projects") }
    var name by remember { mutableStateOf("") }
    var initGit by remember { mutableStateOf(true) }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = palette.bgPopover,
        title = { Text("New project folder", fontSize = 16.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("Parent directory", fontSize = 12.sp, color = palette.textSecondary)
                AgyFlatInput(value = parentDir, onValueChange = { parentDir = it }, placeholder = "~/Projects", mono = true)
                Text("Folder name", fontSize = 12.sp, color = palette.textSecondary)
                AgyFlatInput(value = name, onValueChange = { name = it }, placeholder = "my-project", mono = true)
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
                            Icon(AgyIcons.Check, null, tint = androidx.compose.ui.graphics.Color.White, modifier = Modifier.padding(2.dp))
                        }
                    }
                    Text("Initialize Git repository", fontSize = 13.sp, color = palette.textPrimary)
                }
            }
        },
        confirmButton = {
            AgySurfaceButton(
                text = "Create folder",
                accentFill = true,
                enabled = name.isNotBlank(),
                onClick = {
                    onCreate(parentDir.trim(), name.trim(), initGit)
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
fun RenameSessionDialog(
    session: SessionSummary,
    onRename: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    val palette = LocalAgyPalette.current
    var text by remember(session.sessionId) { mutableStateOf(session.displayTitle) }
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = palette.bgPopover,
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

private fun formatBytes(bytes: Int): String = when {
    bytes >= 1024 * 1024 -> "${formatDecimal(bytes / (1024.0 * 1024.0), 1)} MiB"
    bytes >= 1024 -> "${bytes / 1024} KiB"
    else -> "${bytes} B"
}
