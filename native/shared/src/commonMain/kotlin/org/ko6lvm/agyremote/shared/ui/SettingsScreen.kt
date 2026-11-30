package org.ko6lvm.agyremote.shared.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.ko6lvm.agyremote.shared.model.AgyModelCatalog
import org.ko6lvm.agyremote.shared.state.AgyAppState
import org.ko6lvm.agyremote.shared.ui.components.AgyFlatInput
import org.ko6lvm.agyremote.shared.ui.components.AgyIconButton
import org.ko6lvm.agyremote.shared.ui.components.AgyIcons
import org.ko6lvm.agyremote.shared.ui.components.AgySegmentedControl
import org.ko6lvm.agyremote.shared.ui.components.AgySurfaceButton
import org.ko6lvm.agyremote.shared.ui.theme.DensityMode
import org.ko6lvm.agyremote.shared.ui.theme.LocalAgyFonts
import org.ko6lvm.agyremote.shared.ui.theme.LocalAgyPalette
import org.ko6lvm.agyremote.shared.ui.theme.ThemeMode

private enum class SettingsTab(val label: String) {
    General("General"),
    Models("Models & Agent"),
    Permissions("Permissions"),
    Acp("ACP & Quota"),
    Security("Security"),
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun SettingsScreen(
    state: AgyAppState,
    showMenuButton: Boolean,
    biometricAvailable: Boolean,
    onOpenMenu: () -> Unit,
    onBackToChat: () -> Unit,
    onSetTheme: (ThemeMode) -> Unit,
    onSetDensity: (DensityMode) -> Unit,
    onSetVerbosity: (String) -> Unit,
    onSetExpandThinking: (Boolean) -> Unit,
    onSetEnterToSend: (Boolean) -> Unit,
    onSetBiometric: (Boolean) -> Unit,
    onSetKeepAlive: (Boolean) -> Unit,
    onSaveServerSettings: (JsonObject) -> Unit,
    onResetServerSettings: () -> Unit,
    onRevokeAuthSession: (String) -> Unit,
    onRotatePassword: (String, String) -> Unit,
    onRefresh: () -> Unit,
) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    val ui = state.settingsUi
    val cfg = ui.settings
    var activeTab by remember { mutableStateOf(SettingsTab.General) }

    // Server-backed editable fields synced from cfg
    var defaultCwd by remember(cfg) { mutableStateOf(cfg?.defaultCwdDisplay?.ifBlank { cfg.defaultCwd }.orEmpty()) }
    var defaultModel by remember(cfg) { mutableStateOf(cfg?.defaultModel?.ifBlank { "gemini-4-neon" } ?: "gemini-4-neon") }
    var defaultEffort by remember(cfg) { mutableStateOf(cfg?.defaultEffort?.ifBlank { "high" } ?: "high") }
    var defaultMode by remember(cfg) { mutableStateOf(cfg?.defaultMode?.ifBlank { "default" } ?: "default") }
    var orchPlannerModel by remember(cfg) { mutableStateOf(cfg?.defaultOrchestrator?.planner?.model?.ifBlank { "gemini-4-neon" } ?: "gemini-4-neon") }
    var orchPlannerEffort by remember(cfg) { mutableStateOf(cfg?.defaultOrchestrator?.planner?.effort ?: "high") }
    var orchExecModel by remember(cfg) { mutableStateOf(cfg?.defaultOrchestrator?.executor?.model?.ifBlank { "gemini-4-hydrogen" } ?: "gemini-4-hydrogen") }
    var orchExecEffort by remember(cfg) { mutableStateOf(cfg?.defaultOrchestrator?.executor?.effort ?: "high") }
    var compactThreshold by remember(cfg) { mutableIntStateOf(cfg?.compactThreshold?.coerceIn(50, 95) ?: 80) }

    var sandbox by remember(cfg) { mutableStateOf(cfg?.sandbox ?: false) }
    var nonWorkspaceFiles by remember(cfg) { mutableStateOf(cfg?.nonWorkspaceFiles?.ifBlank { "ask" } ?: "ask") }
    var internetPolicy by remember(cfg) { mutableStateOf(cfg?.internetPolicy?.ifBlank { "allow" } ?: "allow") }
    var allowlist by remember(cfg) { mutableStateOf(cfg?.allowlist.orEmpty()) }
    var newRuleText by remember { mutableStateOf("") }

    var agyBin by remember(cfg) { mutableStateOf(cfg?.agyBin?.ifBlank { "agy" } ?: "agy") }
    var processPerSession by remember(cfg) { mutableStateOf(cfg?.processPerSession ?: true) }
    var quotaTtl by remember(cfg) { mutableStateOf(cfg?.quotaTtl?.ifBlank { "600" } ?: "600") }
    var pricingMode by remember(cfg) { mutableStateOf(cfg?.pricingMode?.ifBlank { "auto" } ?: "auto") }
    var opencodeEnabled by remember(cfg) { mutableStateOf(cfg?.opencodeEnabled ?: false) }
    var opencodeBin by remember(cfg) { mutableStateOf(cfg?.opencodeBin?.ifBlank { "opencode" } ?: "opencode") }
    var opencodeDefaultModel by remember(cfg) { mutableStateOf(cfg?.opencodeDefaultModel.orEmpty()) }

    var curPw by remember { mutableStateOf("") }
    var newPw by remember { mutableStateOf("") }

    fun saveAllServerSettings() {
        val patch = buildJsonObject {
            if (defaultCwd.isNotBlank()) put("defaultCwd", defaultCwd.trim())
            put("density", state.densityMode.id)
            put("expandThinking", state.expandThinking)
            put("enterToSend", state.enterToSend)
            put("defaultModel", defaultModel)
            if (defaultModel != "orchestrator") {
                val eff = AgyModelCatalog.clampEffortForModel(defaultModel, defaultEffort)
                if (!eff.isNullOrBlank()) put("defaultEffort", eff)
            }
            put("defaultMode", defaultMode)
            put(
                "defaultOrchestrator",
                buildJsonObject {
                    put(
                        "planner",
                        buildJsonObject {
                            put("model", orchPlannerModel)
                            AgyModelCatalog.clampEffortForModel(orchPlannerModel, orchPlannerEffort)?.let { put("effort", it) }
                        },
                    )
                    put(
                        "executor",
                        buildJsonObject {
                            put("model", orchExecModel)
                            AgyModelCatalog.clampEffortForModel(orchExecModel, orchExecEffort)?.let { put("effort", it) }
                        },
                    )
                },
            )
            put("compactThreshold", compactThreshold)
            put("sandbox", sandbox)
            put("nonWorkspaceFiles", nonWorkspaceFiles)
            put("internetPolicy", internetPolicy)
            put("allowlist", JsonArray(allowlist.map { JsonPrimitive(it) }))
            if (agyBin.isNotBlank()) put("agyBin", agyBin.trim())
            put("processPerSession", processPerSession)
            put("quotaTtl", quotaTtl)
            put("pricingMode", pricingMode)
            put("opencodeEnabled", opencodeEnabled)
            if (opencodeBin.isNotBlank()) put("opencodeBin", opencodeBin.trim())
            put("opencodeDefaultModel", opencodeDefaultModel.trim())
        }
        onSaveServerSettings(patch)
    }

    Column(modifier = Modifier.fillMaxSize().background(palette.bgCanvas)) {
        // Header
        Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            if (showMenuButton) {
                AgyIconButton(icon = AgyIcons.SidebarPanel, contentDescription = "Sidebar", onClick = onOpenMenu)
            }
            AgyIconButton(icon = AgyIcons.ChevronLeft, contentDescription = "Back to chat", onClick = onBackToChat)
            Column(modifier = Modifier.weight(1f)) {
                Text("Settings", fontSize = 15.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
                Text(state.baseUrl, fontSize = 11.5.sp, fontFamily = fonts.mono, color = palette.textMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            AgyIconButton(icon = AgyIcons.Refresh, contentDescription = "Refresh settings", onClick = onRefresh)
        }

        // 5-panel category navigation strip (mirrors web #settings-nav)
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState())
                .padding(horizontal = 14.dp, vertical = 6.dp),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            SettingsTab.entries.forEach { tab ->
                val active = activeTab == tab
                Surface(
                    color = if (active) palette.bgSurface else Color.Transparent,
                    shape = RoundedCornerShape(8.dp),
                    border = BorderStroke(1.dp, if (active) palette.border else Color.Transparent),
                    modifier = Modifier.clip(RoundedCornerShape(8.dp)).clickable { activeTab = tab },
                ) {
                    Text(
                        text = tab.label,
                        fontSize = 12.5.sp,
                        fontWeight = if (active) FontWeight.Medium else FontWeight.Normal,
                        color = if (active) palette.textPrimary else palette.textSecondary,
                        modifier = Modifier.padding(horizontal = 11.dp, vertical = 6.dp),
                    )
                }
            }
        }
        HorizontalDivider(color = palette.borderSubtle)

        if (!ui.statusMessage.isNullOrBlank()) {
            Text(
                text = ui.statusMessage,
                fontSize = 12.5.sp,
                color = palette.accent,
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp),
            )
        }

        Column(
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 16.dp, vertical = 14.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Column(
                modifier = Modifier.widthIn(max = 720.dp).fillMaxWidth(),
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                when (activeTab) {
                    SettingsTab.General -> {
                        SettingsSectionCard(title = "Appearance & Output") {
                            SettingFieldLabel("Appearance", "Switch between System, Light, and Dark palettes.")
                            AgySegmentedControl(
                                options = ThemeMode.entries.map { it to it.label },
                                selected = state.themeMode,
                                onSelect = onSetTheme,
                            )

                            SettingFieldLabel("Prose density", "Adjust spacing between messages and code blocks.")
                            AgySegmentedControl(
                                options = DensityMode.entries.map { it to it.label },
                                selected = state.densityMode,
                                onSelect = onSetDensity,
                            )

                            SettingFieldLabel(
                                "Verbosity",
                                "Low auto-collapses thinking, exploring, and commands; Normal lists rows individually; Verbose auto-expands details.",
                            )
                            AgySegmentedControl(
                                options = listOf("low" to "Low", "normal" to "Normal", "verbose" to "Verbose"),
                                selected = state.verbosity,
                                onSelect = onSetVerbosity,
                            )

                            ToggleRow(
                                label = "Expand thinking blocks by default",
                                subtitle = if (state.verbosity == "normal") "Opens Thought process rows automatically."
                                else "Applies in Normal verbosity (Low collapses all; Verbose expands all).",
                                checked = state.expandThinking,
                                onToggle = { onSetExpandThinking(!state.expandThinking) },
                            )

                            ToggleRow(
                                label = "Enter to send message",
                                subtitle = "Use Shift + Enter for a newline on hardware keyboards (disable for Ctrl/Cmd + Enter).",
                                checked = state.enterToSend,
                                onToggle = { onSetEnterToSend(!state.enterToSend) },
                            )
                        }

                        if (cfg != null) {
                            SettingsSectionCard(title = "Default Workspace") {
                                SettingFieldLabel("Default workspace", "Directory opened when starting a fresh conversation.")
                                AgyFlatInput(value = defaultCwd, onValueChange = { defaultCwd = it }, placeholder = "~/Projects", mono = true)
                            }
                        }

                        SettingsSectionCard(title = "Device Controls") {
                            ToggleRow(
                                label = "Background keep-alive service",
                                subtitle = "Keep live WebSocket and approval notifications active during runs.",
                                checked = state.backgroundKeepAliveEnabled,
                                onToggle = { onSetKeepAlive(!state.backgroundKeepAliveEnabled) },
                            )
                            if (biometricAvailable) {
                                ToggleRow(
                                    label = "Biometric unlock",
                                    subtitle = "Require fingerprint / face authentication to unlock saved sessions.",
                                    checked = state.biometricLockEnabled,
                                    onToggle = { onSetBiometric(!state.biometricLockEnabled) },
                                )
                            }
                        }
                    }

                    SettingsTab.Models -> {
                        if (cfg == null) {
                            Text("Loading server configuration...", fontSize = 13.sp, color = palette.textMuted)
                        } else {
                            SettingsSectionCard(title = "Default Model & Thinking Level") {
                                SettingFieldLabel("Default model", "Model selected when creating a new Antigravity ACP session.")
                                FlowRow(
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    verticalArrangement = Arrangement.spacedBy(6.dp),
                                ) {
                                    (AgyModelCatalog.agyModels.map { it.id to it.label } + ("orchestrator" to "Orchestrator (Custom)")).forEach { (id, label) ->
                                        SettingsChoiceChip(
                                            label = label,
                                            selected = defaultModel == id,
                                            onClick = {
                                                defaultModel = id
                                                defaultEffort = AgyModelCatalog.clampEffortForModel(id, defaultEffort).orEmpty()
                                            },
                                        )
                                    }
                                }

                                val validEfforts = AgyModelCatalog.getValidEffortsForModel(defaultModel)
                                if (validEfforts.isNotEmpty()) {
                                    SettingFieldLabel("Default thinking level", "Reasoning budget passed on new sessions.")
                                    FlowRow(
                                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                                        verticalArrangement = Arrangement.spacedBy(6.dp),
                                    ) {
                                        validEfforts.forEach { eff ->
                                            SettingsChoiceChip(
                                                label = eff.replaceFirstChar { it.uppercase() },
                                                selected = defaultEffort == eff,
                                                onClick = { defaultEffort = eff },
                                            )
                                        }
                                    }
                                }
                            }

                            SettingsSectionCard(title = "Default Orchestrator Roles") {
                                SettingFieldLabel("Planner model", "Model + effort used for the planning phase.")
                                FlowRow(
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    verticalArrangement = Arrangement.spacedBy(6.dp),
                                ) {
                                    AgyModelCatalog.agyModels.forEach { m ->
                                        SettingsChoiceChip(
                                            label = m.label,
                                            selected = orchPlannerModel == m.id,
                                            onClick = {
                                                orchPlannerModel = m.id
                                                orchPlannerEffort = AgyModelCatalog.clampEffortForModel(m.id, orchPlannerEffort).orEmpty()
                                            },
                                        )
                                    }
                                }
                                val pEfforts = AgyModelCatalog.getValidEffortsForModel(orchPlannerModel)
                                if (pEfforts.isNotEmpty()) {
                                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                        pEfforts.forEach { eff ->
                                            SettingsChoiceChip(eff, orchPlannerEffort == eff) { orchPlannerEffort = eff }
                                        }
                                    }
                                }

                                HorizontalDivider(color = palette.borderSubtle)
                                SettingFieldLabel("Executor model", "Model + effort used for the execution phase.")
                                FlowRow(
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    verticalArrangement = Arrangement.spacedBy(6.dp),
                                ) {
                                    AgyModelCatalog.agyModels.forEach { m ->
                                        SettingsChoiceChip(
                                            label = m.label,
                                            selected = orchExecModel == m.id,
                                            onClick = {
                                                orchExecModel = m.id
                                                orchExecEffort = AgyModelCatalog.clampEffortForModel(m.id, orchExecEffort).orEmpty()
                                            },
                                        )
                                    }
                                }
                                val eEfforts = AgyModelCatalog.getValidEffortsForModel(orchExecModel)
                                if (eEfforts.isNotEmpty()) {
                                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                        eEfforts.forEach { eff ->
                                            SettingsChoiceChip(eff, orchExecEffort == eff) { orchExecEffort = eff }
                                        }
                                    }
                                }
                            }

                            SettingsSectionCard(title = "Execution Mode & Context Warning") {
                                SettingFieldLabel("Default execution mode", "Controls approval behavior for edits and shell tools.")
                                AgySegmentedControl(
                                    options = listOf("default" to "Default", "accept-edits" to "Accept edits", "plan" to "Plan"),
                                    selected = defaultMode,
                                    onSelect = { defaultMode = it },
                                )

                                SettingFieldLabel(
                                    "Auto-compact warning threshold ($compactThreshold%)",
                                    "Highlight context usage in Environment once window passes this percentage.",
                                )
                                FlowRow(
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    verticalArrangement = Arrangement.spacedBy(6.dp),
                                ) {
                                    listOf(50, 60, 70, 75, 80, 85, 90, 95).forEach { pct ->
                                        SettingsChoiceChip("$pct%", compactThreshold == pct) { compactThreshold = pct }
                                    }
                                }
                            }
                        }
                    }

                    SettingsTab.Permissions -> {
                        if (cfg == null) {
                            Text("Loading server configuration...", fontSize = 13.sp, color = palette.textMuted)
                        } else {
                            SettingsSectionCard(title = "Permissions & Sandbox") {
                                ToggleRow(
                                    label = "Terminal sandbox",
                                    subtitle = "Pass --sandbox when launching agy acp.",
                                    checked = sandbox,
                                    onToggle = { sandbox = !sandbox },
                                )

                                SettingFieldLabel("Non-workspace file access", "Default stance for reads/writes outside the active repository root.")
                                AgySegmentedControl(
                                    options = listOf("ask" to "Ask", "allow" to "Allow", "deny" to "Deny"),
                                    selected = nonWorkspaceFiles,
                                    onSelect = { nonWorkspaceFiles = it },
                                )

                                SettingFieldLabel("Internet access policy", "Control outbound requests from agent tools.")
                                AgySegmentedControl(
                                    options = listOf("ask" to "Ask", "allow" to "Allow", "deny" to "Deny"),
                                    selected = internetPolicy,
                                    onSelect = { internetPolicy = it },
                                )
                            }

                            SettingsSectionCard(title = "Command & Read Allowlist") {
                                Text(
                                    text = "Auto-approves matching session/request_permission requests with allow-once.",
                                    fontSize = 11.5.sp,
                                    color = palette.textMuted,
                                )
                                if (allowlist.isNotEmpty()) {
                                    FlowRow(
                                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                                        verticalArrangement = Arrangement.spacedBy(6.dp),
                                    ) {
                                        allowlist.forEach { rule ->
                                            Surface(
                                                color = palette.bgCanvas,
                                                shape = RoundedCornerShape(8.dp),
                                                border = BorderStroke(1.dp, palette.border),
                                            ) {
                                                Row(
                                                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 5.dp),
                                                    verticalAlignment = Alignment.CenterVertically,
                                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                                ) {
                                                    Text(rule, fontSize = 12.sp, fontFamily = fonts.mono, color = palette.textPrimary)
                                                    Icon(
                                                        imageVector = AgyIcons.Close,
                                                        contentDescription = "Remove rule",
                                                        tint = palette.textMuted,
                                                        modifier = Modifier
                                                            .size(13.dp)
                                                            .clickable { allowlist = allowlist.filterNot { it == rule } },
                                                    )
                                                }
                                            }
                                        }
                                    }
                                }
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    AgyFlatInput(
                                        value = newRuleText,
                                        onValueChange = { newRuleText = it },
                                        placeholder = "e.g. command(npm test)",
                                        mono = true,
                                        modifier = Modifier.weight(1f),
                                    )
                                    AgySurfaceButton(
                                        text = "Add",
                                        enabled = newRuleText.isNotBlank(),
                                        onClick = {
                                            val clean = newRuleText.trim()
                                            if (clean.isNotEmpty() && clean !in allowlist) {
                                                allowlist = allowlist + clean
                                            }
                                            newRuleText = ""
                                        },
                                    )
                                }
                            }
                        }
                    }

                    SettingsTab.Acp -> {
                        if (cfg == null) {
                            Text("Loading server configuration...", fontSize = 13.sp, color = palette.textMuted)
                        } else {
                            SettingsSectionCard(title = "Antigravity ACP & Quota") {
                                SettingFieldLabel("agy binary path", "Official unmodified Antigravity CLI binary.")
                                AgyFlatInput(value = agyBin, onValueChange = { agyBin = it }, placeholder = "agy", mono = true)

                                ToggleRow(
                                    label = "Isolate worker processes (--process-per-session)",
                                    subtitle = "Run each concurrent session in its own worker process.",
                                    checked = processPerSession,
                                    onToggle = { processPerSession = !processPerSession },
                                )

                                SettingFieldLabel("Background quota poll interval", "How often AgyRemote passively refreshes native quota status.")
                                AgySegmentedControl(
                                    options = listOf("300" to "5m", "600" to "10m", "1800" to "30m", "0" to "Manual"),
                                    selected = quotaTtl,
                                    onSelect = { quotaTtl = it },
                                )

                                SettingFieldLabel("Pricing schedule", "Auto applies historical intro/standard cutoffs; Standard forces list prices.")
                                AgySegmentedControl(
                                    options = listOf("auto" to "Auto", "intro" to "Intro", "standard" to "Standard"),
                                    selected = pricingMode,
                                    onSelect = { pricingMode = it },
                                )
                            }

                            SettingsSectionCard(title = "OpenCode ACP") {
                                ToggleRow(
                                    label = "Enable OpenCode ACP",
                                    subtitle = if (cfg.opencodeDetected) "OpenCode binary detected" else "Binary not detected at configured path",
                                    checked = opencodeEnabled,
                                    onToggle = { opencodeEnabled = !opencodeEnabled },
                                )
                                SettingFieldLabel("opencode binary path", "Auto-detected from PATH or ~/.opencode/bin/opencode.")
                                AgyFlatInput(value = opencodeBin, onValueChange = { opencodeBin = it }, placeholder = "opencode", mono = true)

                                SettingFieldLabel("Default OpenCode model", "Optional provider/model ID for new OpenCode chats (blank remembers last used).")
                                AgyFlatInput(
                                    value = opencodeDefaultModel,
                                    onValueChange = { opencodeDefaultModel = it },
                                    placeholder = "Auto (remember last used)",
                                    mono = true,
                                )
                            }
                        }
                    }

                    SettingsTab.Security -> {
                        if (cfg?.usingDefaultPassword == true) {
                            Surface(
                                color = palette.bgSurface,
                                shape = RoundedCornerShape(10.dp),
                                border = BorderStroke(1.dp, palette.amber),
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                    Text("Default password active", fontSize = 13.sp, fontWeight = FontWeight.Medium, color = palette.amber)
                                    Text(
                                        text = "AgyRemote is using the bootstrap password. Set a strong password below before accessing remotely.",
                                        fontSize = 12.sp,
                                        color = palette.textSecondary,
                                    )
                                }
                            }
                        }

                        if (!cfg?.bindAddr.isNullOrBlank()) {
                            SettingsSectionCard(title = "Host Binding") {
                                SettingFieldLabel("Bind address", "Bind to loopback behind Tailscale Serve or an SSH tunnel.")
                                Text(cfg.bindAddr, fontSize = 13.sp, fontFamily = fonts.mono, color = palette.textPrimary)
                            }
                        }

                        SettingsSectionCard(title = "Access Password") {
                            Text("Current password", fontSize = 12.5.sp, color = palette.textSecondary)
                            AgyFlatInput(
                                value = curPw,
                                onValueChange = { curPw = it },
                                placeholder = "Current password",
                                visualTransformation = PasswordVisualTransformation(),
                            )
                            Text("New password (min 4 characters)", fontSize = 12.5.sp, color = palette.textSecondary)
                            AgyFlatInput(
                                value = newPw,
                                onValueChange = { newPw = it },
                                placeholder = "New password",
                                visualTransformation = PasswordVisualTransformation(),
                            )
                            AgySurfaceButton(
                                text = "Update password",
                                enabled = curPw.isNotBlank() && newPw.length >= 4 && !ui.saving,
                                onClick = {
                                    onRotatePassword(curPw, newPw)
                                    curPw = ""
                                    newPw = ""
                                },
                            )
                        }

                        SettingsSectionCard(title = "Active Sessions (${ui.authSessions.size})") {
                            if (ui.authSessions.isEmpty()) {
                                Text("No active sessions loaded.", fontSize = 12.5.sp, color = palette.textMuted)
                            } else {
                                ui.authSessions.forEach { sess ->
                                    Row(
                                        modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                                    ) {
                                        Column(modifier = Modifier.weight(1f)) {
                                            Text(
                                                text = sess.device.ifBlank { sess.sid.take(8) } + if (sess.current) " (this device)" else "",
                                                fontSize = 13.sp,
                                                fontWeight = if (sess.current) FontWeight.Medium else FontWeight.Normal,
                                                color = palette.textPrimary,
                                            )
                                            Text(
                                                text = "${sess.authType} · ${sess.ip}",
                                                fontSize = 11.5.sp,
                                                fontFamily = fonts.mono,
                                                color = palette.textMuted,
                                            )
                                        }
                                        if (!sess.current) {
                                            AgySurfaceButton(
                                                text = "Revoke",
                                                dangerOutline = true,
                                                onClick = { onRevokeAuthSession(sess.sid) },
                                            )
                                        }
                                    }
                                    HorizontalDivider(color = palette.borderSubtle)
                                }
                            }
                        }
                    }
                }

                // Server settings save / reset footer on server-backed panels
                if (cfg != null && activeTab != SettingsTab.Security) {
                    Row(
                        modifier = Modifier.fillMaxWidth().padding(top = 4.dp, bottom = 12.dp),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        AgySurfaceButton(
                            text = if (ui.saving) "Saving..." else "Save server settings",
                            accentFill = true,
                            enabled = !ui.saving,
                            onClick = { saveAllServerSettings() },
                        )
                        AgySurfaceButton(
                            text = "Reset defaults",
                            enabled = !ui.saving,
                            onClick = onResetServerSettings,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun SettingFieldLabel(title: String, desc: String) {
    val palette = LocalAgyPalette.current
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(title, fontSize = 12.5.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
        if (desc.isNotBlank()) {
            Text(desc, fontSize = 11.5.sp, color = palette.textMuted)
        }
    }
}

@Composable
private fun SettingsChoiceChip(label: String, selected: Boolean, onClick: () -> Unit) {
    val palette = LocalAgyPalette.current
    Surface(
        color = if (selected) palette.accent else palette.bgCanvas,
        shape = RoundedCornerShape(8.dp),
        border = BorderStroke(1.dp, if (selected) palette.accent else palette.border),
        modifier = Modifier.clip(RoundedCornerShape(8.dp)).clickable(onClick = onClick),
    ) {
        Text(
            text = label,
            fontSize = 12.sp,
            fontWeight = if (selected) FontWeight.Medium else FontWeight.Normal,
            color = if (selected) Color.White else palette.textPrimary,
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
        )
    }
}

@Composable
private fun SettingsSectionCard(
    title: String,
    content: @Composable () -> Unit,
) {
    val palette = LocalAgyPalette.current
    Surface(
        color = palette.bgSurface,
        shape = RoundedCornerShape(12.dp),
        border = BorderStroke(1.dp, palette.border),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(title, fontSize = 14.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
            content()
        }
    }
}

@Composable
private fun ToggleRow(
    label: String,
    subtitle: String,
    checked: Boolean,
    onToggle: () -> Unit,
) {
    val palette = LocalAgyPalette.current
    Row(
        modifier = Modifier.fillMaxWidth().clickable(onClick = onToggle).padding(vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(label, fontSize = 13.sp, color = palette.textPrimary)
            Text(subtitle, fontSize = 11.5.sp, color = palette.textMuted)
        }
        Surface(
            color = if (checked) palette.accent else palette.bgInput,
            shape = RoundedCornerShape(6.dp),
            border = BorderStroke(1.dp, if (checked) palette.accent else palette.border),
            modifier = Modifier.size(22.dp),
        ) {
            if (checked) {
                Icon(AgyIcons.Check, null, tint = Color.White, modifier = Modifier.padding(3.dp))
            }
        }
    }
}
