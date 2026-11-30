package org.ko6lvm.agyremote.shared.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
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
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import org.ko6lvm.agyremote.shared.currentEpochMillis
import org.ko6lvm.agyremote.shared.model.ConfigOption
import org.ko6lvm.agyremote.shared.model.ModelState
import org.ko6lvm.agyremote.shared.model.OrchestratorSpec
import org.ko6lvm.agyremote.shared.model.ProjectInfo
import org.ko6lvm.agyremote.shared.model.PromptAttachment
import org.ko6lvm.agyremote.shared.model.ProviderCatalogResponse
import org.ko6lvm.agyremote.shared.model.SessionSummary
import org.ko6lvm.agyremote.shared.model.WorkspaceEntry
import org.ko6lvm.agyremote.shared.pickAttachmentFile
import org.ko6lvm.agyremote.shared.state.AgyAppState
import org.ko6lvm.agyremote.shared.state.StagedHandoffState
import org.ko6lvm.agyremote.shared.ui.theme.LocalAgyPalette

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ComposerArea(
    state: AgyAppState,
    onDraftChange: (String) -> Unit,
    onAddAttachment: (PromptAttachment) -> Unit,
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
    val active = state.activeSession ?: return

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

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(palette.bgCanvas),
    ) {
        HorizontalDivider(color = palette.borderSubtle)

        // Orchestrator Proceed banner
        if (state.awaitingProceed) {
            Surface(
                color = palette.bgSurface,
                border = BorderStroke(1.dp, palette.green),
                shape = RoundedCornerShape(8.dp),
                modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp),
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Text(
                        text = "Plan ready — proceed with executor?",
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Medium,
                        color = palette.green,
                    )
                    Button(
                        onClick = onProceed,
                        colors = ButtonDefaults.buttonColors(containerColor = palette.green),
                        shape = RoundedCornerShape(8.dp),
                    ) {
                        Text("Proceed", fontSize = 12.sp, fontWeight = FontWeight.Medium)
                    }
                }
            }
        }

        // Staged Handoff bar
        state.stagedHandoff?.let { staged ->
            Surface(
                color = palette.bgSurface,
                border = BorderStroke(1.dp, palette.accent),
                shape = RoundedCornerShape(8.dp),
                modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp),
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        val dest = if (staged.targetProvider == "opencode") "OpenCode" else "Antigravity"
                        Text(
                            text = "Handoff staged → $dest (${staged.toModelLabel.ifBlank { dest }})",
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Medium,
                            color = palette.textPrimary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        val stats = staged.preview?.stats
                        val meta = if (staged.loadingPreview) {
                            "Building brief..."
                        } else if (stats != null) {
                            "${staged.mode} · ~${formatTokensCompact(stats.estTokens.toLong())} tokens · ${staged.preview.costEstimate?.label.orEmpty()}"
                        } else {
                            "Mode: ${staged.mode}"
                        }
                        Text(meta, fontSize = 11.sp, color = palette.textMuted)
                    }
                    TextButton(onClick = onOpenHandoffPreview) {
                        Text("Preview", fontSize = 12.sp, color = palette.accent)
                    }
                    TextButton(onClick = onClearHandoff) {
                        Text("Cancel", fontSize = 12.sp, color = palette.textSecondary)
                    }
                }
            }
        }

        // Queued follow-up messages strip
        if (state.queuedMessages.isNotEmpty()) {
            Surface(
                color = palette.bgSurface,
                border = BorderStroke(1.dp, palette.border),
                shape = RoundedCornerShape(8.dp),
                modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp),
            ) {
                Column(modifier = Modifier.padding(8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            text = "Queued (${state.queuedMessages.size})",
                            fontSize = 11.sp,
                            fontWeight = FontWeight.Medium,
                            color = palette.textSecondary,
                        )
                        Text(
                            text = "Clear all",
                            fontSize = 11.sp,
                            color = palette.textMuted,
                            modifier = Modifier.clickable(onClick = onClearQueued),
                        )
                    }
                    state.queuedMessages.forEach { q ->
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            Text(
                                text = q.text.ifBlank { "(Attachment)" },
                                fontSize = 12.sp,
                                color = palette.textPrimary,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f),
                            )
                            Text(
                                text = "Send",
                                fontSize = 11.sp,
                                color = palette.accent,
                                modifier = Modifier.clickable { onSendQueuedNow(q.id) },
                            )
                            Text(
                                text = "×",
                                fontSize = 13.sp,
                                color = palette.textMuted,
                                modifier = Modifier.clickable { onRemoveQueued(q.id) },
                            )
                        }
                    }
                }
            }
        }

        // Pending attachment chips
        if (state.pendingAttachments.isNotEmpty()) {
            FlowRow(
                modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                state.pendingAttachments.forEachIndexed { idx, att ->
                    Surface(
                        color = palette.bgSurface,
                        shape = RoundedCornerShape(8.dp),
                        border = BorderStroke(1.dp, palette.border),
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            Text(
                                text = "${att.name} (${formatBytes(att.size)})",
                                fontSize = 11.sp,
                                fontFamily = FontFamily.Monospace,
                                color = palette.textPrimary,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                            Text(
                                text = "×",
                                fontSize = 13.sp,
                                color = palette.textMuted,
                                modifier = Modifier.clickable { onRemoveAttachment(idx) },
                            )
                        }
                    }
                }
            }
        }

        // Controls row: attach, provider/model pill, handoff toggle, elapsed timer
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState())
                .padding(horizontal = 12.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Surface(
                color = palette.bgSurface,
                shape = RoundedCornerShape(8.dp),
                border = BorderStroke(1.dp, palette.border),
                modifier = Modifier.clickable {
                    pickAttachmentFile { picked ->
                        if (picked != null) onAddAttachment(picked)
                    }
                },
            ) {
                Text(
                    text = "+ Attach",
                    fontSize = 12.sp,
                    color = palette.textSecondary,
                    modifier = Modifier.padding(horizontal = 9.dp, vertical = 5.dp),
                )
            }

            val currentModelLabel = resolveActiveModelPill(state)
            Surface(
                color = palette.bgSurface,
                shape = RoundedCornerShape(8.dp),
                border = BorderStroke(1.dp, palette.border),
                modifier = Modifier.clickable(onClick = onOpenModelPicker),
            ) {
                Text(
                    text = currentModelLabel,
                    fontSize = 12.sp,
                    color = palette.textPrimary,
                    modifier = Modifier.padding(horizontal = 9.dp, vertical = 5.dp),
                )
            }

            val otherProviderLabel = if (active.provider == "opencode") "Switch to Agy" else "Switch to OpenCode"
            Surface(
                color = palette.bgSurface,
                shape = RoundedCornerShape(8.dp),
                border = BorderStroke(1.dp, palette.borderSubtle),
                modifier = Modifier.clickable(onClick = onStageSwitchProvider),
            ) {
                Text(
                    text = otherProviderLabel,
                    fontSize = 12.sp,
                    color = palette.textSecondary,
                    modifier = Modifier.padding(horizontal = 9.dp, vertical = 5.dp),
                )
            }

            if (elapsedLabel.isNotBlank()) {
                Text(
                    text = "Running · $elapsedLabel",
                    fontSize = 11.sp,
                    fontFamily = FontFamily.Monospace,
                    color = palette.green,
                )
            }
        }

        // Input & Send / Queue / Stop row
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(start = 12.dp, end = 12.dp, bottom = 12.dp),
            verticalAlignment = Alignment.Bottom,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            OutlinedTextField(
                value = state.draftText,
                onValueChange = onDraftChange,
                placeholder = {
                    Text(
                        text = if (active.busy) "Queue a follow-up message..." else "Message AgyRemote...",
                        fontSize = 14.sp,
                    )
                },
                modifier = Modifier
                    .weight(1f)
                    .onPreviewKeyEvent { evt ->
                        if (evt.type == KeyEventType.KeyDown &&
                            (evt.key == Key.Enter || evt.key == Key.NumPadEnter) &&
                            (evt.isCtrlPressed || evt.isMetaPressed)
                        ) {
                            onSendPrompt(active.busy)
                            true
                        } else {
                            false
                        }
                    },
                maxLines = 6,
            )

            if (active.busy) {
                OutlinedButton(
                    onClick = onCancelTurn,
                    border = BorderStroke(1.dp, palette.red),
                    shape = RoundedCornerShape(10.dp),
                ) {
                    Text("Stop", fontSize = 12.sp, color = palette.red)
                }
            }

            Button(
                onClick = { onSendPrompt(active.busy) },
                enabled = (state.draftText.isNotBlank() || state.pendingAttachments.isNotEmpty()) && !state.sendingPrompt,
                colors = ButtonDefaults.buttonColors(containerColor = palette.accent),
                shape = RoundedCornerShape(10.dp),
            ) {
                Text(
                    text = if (active.busy) "Queue" else "Send",
                    fontWeight = FontWeight.Medium,
                )
            }
        }
    }
}

private fun resolveActiveModelPill(state: AgyAppState): String {
    val active = state.activeSession ?: return "Model"
    val provTag = if (active.provider == "opencode") "OpenCode" else "Agy"
    val ms = state.activeModelState
    if (ms != null && active.provider == "agy") {
        if (ms.mode == "orchestrator") {
            val phase = if (ms.phase == "execute") "Exec" else "Plan"
            return "$provTag · Orchestrator ($phase)"
        }
        if (ms.model.isNotBlank()) {
            val eff = ms.effort?.takeIf { it.isNotBlank() }?.let { " · $it" } ?: ""
            return "$provTag · ${ms.model}$eff"
        }
    }
    val modelOpt = state.activeConfigOptions.firstOrNull { it.category == "model" || it.id == "model" }
    val modelName = modelOpt?.options?.firstOrNull { it.value == modelOpt.currentValue }?.name
        ?: modelOpt?.currentValue?.takeIf { it.isNotBlank() }
    val effortOpt = state.activeConfigOptions.firstOrNull {
        it.category == "thought_level" || it.id == "thought_level" || it.id == "effort"
    }
    val effortVal = effortOpt?.currentValue?.takeIf { it.isNotBlank() && !it.equals("default", ignoreCase = true) }
    return buildString {
        append(provTag)
        if (!modelName.isNullOrBlank()) {
            append(" · ")
            append(modelName)
        }
        if (!effortVal.isNullOrBlank()) {
            append(" · ")
            append(effortVal)
        }
    }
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
    var search by remember { mutableStateOf("") }
    var orchestratorMode by remember(modelState) { mutableStateOf(modelState?.mode == "orchestrator") }
    var plannerModel by remember(modelState) { mutableStateOf(modelState?.planner?.model ?: "gemini-4-neon") }
    var plannerEffort by remember(modelState) { mutableStateOf(modelState?.planner?.effort ?: "high") }
    var executorModel by remember(modelState) { mutableStateOf(modelState?.executor?.model ?: "gemini-4-hydrogen") }
    var executorEffort by remember(modelState) { mutableStateOf(modelState?.executor?.effort ?: "high") }

    LaunchedEffect(provider) {
        onRequestCatalog(provider)
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = palette.bgSurface,
        title = {
            Text(
                text = if (provider == "opencode") "OpenCode Models" else "Antigravity Model & Mode",
                fontSize = 16.sp,
                fontWeight = FontWeight.Medium,
                color = palette.textPrimary,
            )
        },
        text = {
            Column(
                modifier = Modifier.fillMaxWidth().heightIn(max = 460.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                if (provider == "opencode") {
                    OutlinedTextField(
                        value = search,
                        onValueChange = { search = it },
                        placeholder = { Text("Search OpenCode models...", fontSize = 13.sp) },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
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
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        if (pinned.isNotEmpty()) {
                            item {
                                Text("Pinned", fontSize = 11.sp, color = palette.textMuted, modifier = Modifier.padding(top = 4.dp))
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
                    // Antigravity: Single vs Orchestrator toggle + configOptions
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        listOf(false to "Single model", true to "Orchestrator").forEach { (isOrch, label) ->
                            val active = orchestratorMode == isOrch
                            Surface(
                                color = if (active) palette.accent else palette.bgCanvas,
                                shape = RoundedCornerShape(8.dp),
                                border = BorderStroke(1.dp, if (active) palette.accent else palette.border),
                                modifier = Modifier.clickable { orchestratorMode = isOrch },
                            ) {
                                Text(
                                    text = label,
                                    fontSize = 12.sp,
                                    color = if (active) palette.bgSurface else palette.textPrimary,
                                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                                )
                            }
                        }
                    }

                    if (orchestratorMode) {
                        Text("Planner model", fontSize = 12.sp, color = palette.textSecondary)
                        OutlinedTextField(
                            value = plannerModel,
                            onValueChange = { plannerModel = it },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth(),
                        )
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            listOf("low", "medium", "high", "xhigh").forEach { eff ->
                                EffortChip(eff, plannerEffort == eff) { plannerEffort = eff }
                            }
                        }
                        Text("Executor model", fontSize = 12.sp, color = palette.textSecondary)
                        OutlinedTextField(
                            value = executorModel,
                            onValueChange = { executorModel = it },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth(),
                        )
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            listOf("low", "medium", "high", "xhigh").forEach { eff ->
                                EffortChip(eff, executorEffort == eff) { executorEffort = eff }
                            }
                        }
                        Button(
                            onClick = {
                                onSaveModelState(
                                    ModelState(
                                        mode = "orchestrator",
                                        phase = modelState?.phase ?: "plan",
                                        planner = OrchestratorSpec(plannerModel.trim(), plannerEffort),
                                        executor = OrchestratorSpec(executorModel.trim(), executorEffort),
                                    ),
                                )
                                onDismiss()
                            },
                            colors = ButtonDefaults.buttonColors(containerColor = palette.accent),
                            shape = RoundedCornerShape(8.dp),
                        ) {
                            Text("Apply Orchestrator", fontSize = 12.sp)
                        }
                    } else {
                        val effectiveOptions = configOptions.ifEmpty { catalog?.configOptions.orEmpty() }
                        LazyColumn(
                            modifier = Modifier.fillMaxWidth().weight(1f, fill = false),
                            verticalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            items(effectiveOptions, key = { it.id }) { opt ->
                                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                    Text(
                                        text = opt.name.ifBlank { opt.id },
                                        fontSize = 12.sp,
                                        fontWeight = FontWeight.Medium,
                                        color = palette.textSecondary,
                                    )
                                    FlowRow(
                                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                                        verticalArrangement = Arrangement.spacedBy(6.dp),
                                    ) {
                                        opt.options.forEach { ch ->
                                            val sel = ch.value == opt.currentValue
                                            Surface(
                                                color = if (sel) palette.accent else palette.bgCanvas,
                                                shape = RoundedCornerShape(8.dp),
                                                border = BorderStroke(1.dp, if (sel) palette.accent else palette.border),
                                                modifier = Modifier.clickable {
                                                    onSelectConfigOption(opt.id, ch.value)
                                                },
                                            ) {
                                                Text(
                                                    text = ch.name.ifBlank { ch.value },
                                                    fontSize = 12.sp,
                                                    color = if (sel) palette.bgSurface else palette.textPrimary,
                                                    modifier = Modifier.padding(horizontal = 9.dp, vertical = 5.dp),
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
        },
        confirmButton = {
            TextButton(onClick = onDismiss) {
                Text("Close", color = palette.textPrimary)
            }
        },
    )
}

@Composable
private fun EffortChip(label: String, selected: Boolean, onClick: () -> Unit) {
    val palette = LocalAgyPalette.current
    Surface(
        color = if (selected) palette.accent else palette.bgCanvas,
        shape = RoundedCornerShape(6.dp),
        border = BorderStroke(1.dp, if (selected) palette.accent else palette.border),
        modifier = Modifier.clickable(onClick = onClick),
    ) {
        Text(
            text = label,
            fontSize = 11.sp,
            color = if (selected) palette.bgSurface else palette.textPrimary,
            modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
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
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .background(if (selected) palette.bgSurfaceHover else palette.bgSurface, RoundedCornerShape(8.dp))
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
                fontFamily = FontFamily.Monospace,
                color = palette.textMuted,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        Text(
            text = if (pinned) "★" else "☆",
            fontSize = 14.sp,
            color = if (pinned) palette.amber else palette.textMuted,
            modifier = Modifier.clickable(onClick = onTogglePin).padding(4.dp),
        )
    }
}

@Composable
fun HandoffPreviewDialog(
    staged: StagedHandoffState,
    onChangeMode: (String) -> Unit,
    onSaveBrief: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    val palette = LocalAgyPalette.current
    val initialMd = staged.customBriefMarkdown ?: staged.preview?.markdown.orEmpty()
    var briefText by remember(initialMd) { mutableStateOf(initialMd) }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = palette.bgSurface,
        title = {
            Text("Handoff Context Preview", fontSize = 16.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
        },
        text = {
            Column(
                modifier = Modifier.fillMaxWidth().heightIn(max = 420.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    listOf("compact", "balanced", "full").forEach { m ->
                        val active = staged.mode == m
                        Surface(
                            color = if (active) palette.accent else palette.bgCanvas,
                            shape = RoundedCornerShape(6.dp),
                            border = BorderStroke(1.dp, if (active) palette.accent else palette.border),
                            modifier = Modifier.clickable { onChangeMode(m) },
                        ) {
                            Text(
                                text = m,
                                fontSize = 12.sp,
                                color = if (active) palette.bgSurface else palette.textPrimary,
                                modifier = Modifier.padding(horizontal = 9.dp, vertical = 4.dp),
                            )
                        }
                    }
                }
                if (staged.loadingPreview) {
                    Box(Modifier.fillMaxWidth().padding(16.dp), contentAlignment = Alignment.Center) {
                        CircularProgressIndicator(Modifier.size(22.dp), strokeWidth = 2.dp, color = palette.accent)
                    }
                } else {
                    staged.preview?.stats?.let { st ->
                        Text(
                            text = "${st.includedTurns} turns · ~${formatTokensCompact(st.estTokens.toLong())} tokens · ${staged.preview.costEstimate?.label.orEmpty()}",
                            fontSize = 11.sp,
                            fontFamily = FontFamily.Monospace,
                            color = palette.textMuted,
                        )
                    }
                    OutlinedTextField(
                        value = briefText,
                        onValueChange = { briefText = it },
                        modifier = Modifier.fillMaxWidth().height(260.dp),
                        textStyle = androidx.compose.ui.text.TextStyle(fontFamily = FontFamily.Monospace, fontSize = 11.sp),
                    )
                }
            }
        },
        confirmButton = {
            Button(
                onClick = {
                    onSaveBrief(briefText)
                    onDismiss()
                },
                colors = ButtonDefaults.buttonColors(containerColor = palette.accent),
            ) {
                Text("Use Brief")
            }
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
        containerColor = palette.bgSurface,
        title = { Text("New Chat", fontSize = 16.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    listOf("agy" to "Antigravity", "opencode" to "OpenCode").forEach { (id, label) ->
                        val active = provider == id
                        Surface(
                            color = if (active) palette.accent else palette.bgCanvas,
                            shape = RoundedCornerShape(8.dp),
                            border = BorderStroke(1.dp, if (active) palette.accent else palette.border),
                            modifier = Modifier.clickable { provider = id },
                        ) {
                            Text(
                                text = label,
                                fontSize = 12.sp,
                                color = if (active) palette.bgSurface else palette.textPrimary,
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                            )
                        }
                    }
                }
                Text("Workspace", fontSize = 12.sp, color = palette.textSecondary)
                LazyColumn(
                    modifier = Modifier.fillMaxWidth().heightIn(max = 220.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    items(choices) { (label, cwd) ->
                        val sel = cwd == selectedCwd
                        Surface(
                            color = if (sel) palette.bgSurfaceHover else palette.bgCanvas,
                            shape = RoundedCornerShape(8.dp),
                            border = BorderStroke(1.dp, if (sel) palette.accent else palette.borderSubtle),
                            modifier = Modifier.fillMaxWidth().clickable { selectedCwd = cwd },
                        ) {
                            Column(modifier = Modifier.padding(horizontal = 10.dp, vertical = 7.dp)) {
                                Text(label, fontSize = 13.sp, color = palette.textPrimary)
                                if (cwd.isNotBlank()) {
                                    Text(
                                        text = cwd,
                                        fontSize = 11.sp,
                                        fontFamily = FontFamily.Monospace,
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
            Button(
                onClick = {
                    onCreate(provider, selectedCwd)
                    onDismiss()
                },
                colors = ButtonDefaults.buttonColors(containerColor = palette.accent),
            ) {
                Text("Create")
            }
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
        containerColor = palette.bgSurface,
        title = { Text("Rename chat", fontSize = 15.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary) },
        text = {
            OutlinedTextField(
                value = text,
                onValueChange = { text = it },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
            )
        },
        confirmButton = {
            Button(
                onClick = {
                    onRename(text)
                    onDismiss()
                },
                colors = ButtonDefaults.buttonColors(containerColor = palette.accent),
            ) {
                Text("Save")
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text("Cancel", color = palette.textSecondary)
            }
        },
    )
}

private fun formatBytes(bytes: Int): String = when {
    bytes >= 1024 * 1024 -> "${formatDecimal(bytes / (1024.0 * 1024.0), 1)} MiB"
    bytes >= 1024 -> "${bytes / 1024} KiB"
    else -> "${bytes} B"
}
