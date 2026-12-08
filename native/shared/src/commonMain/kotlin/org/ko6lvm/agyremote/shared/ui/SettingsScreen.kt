package org.ko6lvm.agyremote.shared.ui

import androidx.compose.animation.AnimatedContent
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.VerticalDivider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.ko6lvm.agyremote.shared.copyToClipboard
import org.ko6lvm.agyremote.shared.model.AgyModelCatalog
import org.ko6lvm.agyremote.shared.model.PairCodeResponse
import org.ko6lvm.agyremote.shared.model.PairedNode
import org.ko6lvm.agyremote.shared.model.StorageCleanupRequest
import org.ko6lvm.agyremote.shared.model.StorageCompactRequest
import org.ko6lvm.agyremote.shared.model.isSpokeBelowM2
import org.ko6lvm.agyremote.shared.state.AgyAppState
import org.ko6lvm.agyremote.shared.state.SettingsTab
import org.ko6lvm.agyremote.shared.ui.components.AgyAnimatedDisclosure
import org.ko6lvm.agyremote.shared.ui.components.AgyFlatInput
import org.ko6lvm.agyremote.shared.ui.components.AgyIconButton
import org.ko6lvm.agyremote.shared.ui.components.AgyIcons
import org.ko6lvm.agyremote.shared.ui.components.AgySegmentedControl
import org.ko6lvm.agyremote.shared.ui.components.AgySurfaceButton
import org.ko6lvm.agyremote.shared.ui.components.AnimatedDialogContent
import org.ko6lvm.agyremote.shared.ui.components.agyViewTransitionSpec
import org.ko6lvm.agyremote.shared.ui.theme.AccentPreset
import org.ko6lvm.agyremote.shared.ui.theme.BackgroundPreset
import org.ko6lvm.agyremote.shared.ui.theme.DensityMode
import org.ko6lvm.agyremote.shared.ui.theme.LocalAgyFonts
import org.ko6lvm.agyremote.shared.ui.theme.LocalAgyPalette
import org.ko6lvm.agyremote.shared.ui.theme.ThemeMode
import org.ko6lvm.agyremote.shared.ui.theme.accentSwatchColor
import org.ko6lvm.agyremote.shared.ui.theme.backgroundSwatchColor
import org.ko6lvm.agyremote.shared.ui.theme.normalizeHexColor
import org.ko6lvm.agyremote.shared.ui.theme.parseHexColor
import org.ko6lvm.agyremote.shared.ui.theme.resolveEffectiveDarkTheme

private fun settingsTabIcon(tab: SettingsTab): ImageVector = when (tab) {
    SettingsTab.General -> AgyIcons.Settings
    SettingsTab.Models -> AgyIcons.Tune
    SettingsTab.Permissions -> AgyIcons.Shield
    SettingsTab.Acp -> AgyIcons.Bolt
    SettingsTab.Storage -> AgyIcons.Database
    SettingsTab.Devices -> AgyIcons.Devices
    SettingsTab.Security -> AgyIcons.Lock
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun SettingsScreen(
    state: AgyAppState,
    showMenuButton: Boolean,
    biometricAvailable: Boolean,
    isModal: Boolean = false,
    onOpenMenu: () -> Unit,
    onClose: () -> Unit,
    onSelectTab: (SettingsTab) -> Unit,
    onSetTheme: (ThemeMode) -> Unit,
    onSetAccentPreset: (AccentPreset) -> Unit = {},
    onSetCustomAccentHex: (String) -> Unit = {},
    onSetBackgroundPreset: (BackgroundPreset) -> Unit = {},
    onSetCustomBackgroundHex: (String) -> Unit = {},
    onSetDensity: (DensityMode) -> Unit,
    onSetVerbosity: (String) -> Unit,
    onSetExpandThinking: (Boolean) -> Unit,
    onSetEnterToSend: (Boolean) -> Unit,
    onSetBiometric: (Boolean) -> Unit,
    onSetKeepAlive: (Boolean) -> Unit,
    onSaveServerSettings: (JsonObject, (() -> Unit)?) -> Unit,
    onResetServerSettings: () -> Unit,
    onRestartLocalAcp: (provider: String, force: Boolean) -> Unit,
    onRefreshStorageStats: (nodeId: String?) -> Unit,
    onSnapshotUsage: () -> Unit,
    onRunStorageCleanup: (StorageCleanupRequest) -> Unit,
    onCompactStorage: (StorageCompactRequest) -> Unit,
    onRefreshNodes: () -> Unit,
    onCreatePairCode: (label: String, nodeId: String) -> Unit,
    onClearPairDialog: () -> Unit,
    onRenameNode: (nodeId: String, label: String) -> Unit,
    onUpdateNodeMachineConfig: (nodeId: String, machineConfig: JsonObject) -> Unit,
    onRotateNodeToken: (nodeId: String) -> Unit,
    onRevokeNode: (nodeId: String, preserveUsage: Boolean) -> Unit,
    onRestartNodeAcp: (nodeId: String, provider: String, force: Boolean) -> Unit,
    onTriggerNodeUpdate: (nodeId: String, forceRestart: Boolean) -> Unit,
    onSyncCustomizationsNow: (nodeId: String?) -> Unit,
    onRevokeAuthSession: (String) -> Unit,
    onRotatePassword: (String, String) -> Unit,
    onRefresh: () -> Unit,
) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    val density = LocalDensity.current
    val ui = state.settingsUi
    val cfg = ui.settings
    val activeTab = ui.activeTab
    val contentScrollState = rememberScrollState()

    LaunchedEffect(activeTab) {
        contentScrollState.scrollTo(0)
        when (activeTab) {
            SettingsTab.Storage -> onRefreshStorageStats(null)
            SettingsTab.Devices -> onRefreshNodes()
            else -> Unit
        }
    }

    // Server-backed editable fields synced from cfg
    var localNodeLabel by remember(cfg, state.localNodeLabel) {
        mutableStateOf(cfg?.localNodeLabel?.takeIf { it.isNotBlank() } ?: state.localNodeLabel)
    }
    var defaultCwd by remember(cfg) { mutableStateOf(cfg?.defaultCwdDisplay?.ifBlank { cfg.defaultCwd }.orEmpty()) }
    var defaultModel by remember(cfg) { mutableStateOf(cfg?.defaultModel?.ifBlank { "gemini-4-neon" } ?: "gemini-4-neon") }
    var defaultEffort by remember(cfg) { mutableStateOf(cfg?.defaultEffort?.ifBlank { "high" } ?: "high") }
    var defaultMode by remember(cfg) { mutableStateOf(cfg?.defaultMode?.ifBlank { "default" } ?: "default") }
    var orchPlannerModel by remember(cfg) { mutableStateOf(cfg?.defaultOrchestrator?.planner?.model?.ifBlank { "gemini-4-neon" } ?: "gemini-4-neon") }
    var orchPlannerEffort by remember(cfg) { mutableStateOf(cfg?.defaultOrchestrator?.planner?.effort ?: "high") }
    var orchExecModel by remember(cfg) { mutableStateOf(cfg?.defaultOrchestrator?.executor?.model?.ifBlank { "gemini-4-hydrogen" } ?: "gemini-4-hydrogen") }
    var orchExecEffort by remember(cfg) { mutableStateOf(cfg?.defaultOrchestrator?.executor?.effort ?: "high") }
    var compactThreshold by remember(cfg) { mutableIntStateOf(cfg?.compactThreshold?.coerceIn(50, 95) ?: 80) }
    var useG1Credits by remember(cfg) { mutableStateOf(cfg?.let { it.useG1Credits || it.cliSettings?.useG1Credits == true } ?: false) }
    var disableTelemetry by remember(cfg) { mutableStateOf(cfg?.disableTelemetry ?: false) }

    var sandbox by remember(cfg) { mutableStateOf(cfg?.sandbox ?: false) }
    var nonWorkspaceFiles by remember(cfg) { mutableStateOf(cfg?.nonWorkspaceFiles?.ifBlank { "ask" } ?: "ask") }
    var internetPolicy by remember(cfg) { mutableStateOf(cfg?.internetPolicy?.ifBlank { "allow" } ?: "allow") }
    var cliToolPermission by remember(cfg) { mutableStateOf(cfg?.cliToolPermission.orEmpty()) }
    var dangerouslySkipPermissions by remember(cfg) { mutableStateOf(cfg?.dangerouslySkipPermissions ?: false) }
    var allowlist by remember(cfg) { mutableStateOf(cfg?.allowlist.orEmpty()) }
    var newRuleText by remember { mutableStateOf("") }

    var agyBin by remember(cfg) { mutableStateOf(cfg?.agyBin?.ifBlank { "agy" } ?: "agy") }
    var processPerSession by remember(cfg) { mutableStateOf(cfg?.processPerSession ?: true) }
    var quotaTtl by remember(cfg) { mutableStateOf(cfg?.quotaTtl?.ifBlank { "600" } ?: "600") }
    var pricingMode by remember(cfg) { mutableStateOf(cfg?.pricingMode?.ifBlank { "auto" } ?: "auto") }
    var opencodeEnabled by remember(cfg) { mutableStateOf(cfg?.opencodeEnabled ?: false) }
    var opencodeBin by remember(cfg) { mutableStateOf(cfg?.opencodeBin?.ifBlank { "opencode" } ?: "opencode") }
    var opencodeDefaultModel by remember(cfg) { mutableStateOf(cfg?.opencodeDefaultModel.orEmpty()) }

    var defaultProjectsDir by remember(cfg) { mutableStateOf(cfg?.defaultProjectsDir.orEmpty()) }
    var autoArchiveDaysText by remember(cfg) { mutableStateOf((cfg?.autoArchiveDays ?: 0).toString()) }
    var scratchRetentionDaysText by remember(cfg) { mutableStateOf((cfg?.scratchRetentionDays ?: 0).toString()) }
    var chatCleanRetentionDaysText by remember(cfg) { mutableStateOf((cfg?.chatCleanRetentionDays ?: 0).toString()) }
    var protectUnarchivedOnClean by remember(cfg) { mutableStateOf(cfg?.protectUnarchivedOnClean ?: true) }
    var syncGlobalCustomizations by remember(cfg) { mutableStateOf(cfg?.syncGlobalCustomizations ?: false) }

    var storageTargetNode by remember { mutableStateOf("local") }
    var cleanupConfirmArmed by remember { mutableStateOf(false) }
    var compactDeleteBackups by remember { mutableStateOf(false) }

    var showPairDialog by remember { mutableStateOf(false) }
    var renamingNode by remember { mutableStateOf<PairedNode?>(null) }
    var revokingNode by remember { mutableStateOf<PairedNode?>(null) }

    var curPw by remember { mutableStateOf("") }
    var newPw by remember { mutableStateOf("") }

    fun saveAllServerSettings() {
        val patch = buildJsonObject {
            if (localNodeLabel.isNotBlank()) put("localNodeLabel", localNodeLabel.trim())
            if (defaultCwd.isNotBlank()) put("defaultCwd", defaultCwd.trim())
            put("defaultProjectsDir", defaultProjectsDir.trim())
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
            put("useG1Credits", useG1Credits)
            put("disableTelemetry", disableTelemetry)
            put("sandbox", sandbox)
            put("nonWorkspaceFiles", nonWorkspaceFiles)
            put("internetPolicy", internetPolicy)
            put("cliToolPermission", cliToolPermission)
            put("dangerouslySkipPermissions", dangerouslySkipPermissions)
            put("allowlist", JsonArray(allowlist.map { JsonPrimitive(it) }))
            if (agyBin.isNotBlank()) put("agyBin", agyBin.trim())
            put("processPerSession", processPerSession)
            put("quotaTtl", quotaTtl)
            put("pricingMode", pricingMode)
            put("opencodeEnabled", opencodeEnabled)
            if (opencodeBin.isNotBlank()) put("opencodeBin", opencodeBin.trim())
            put("opencodeDefaultModel", opencodeDefaultModel.trim())
            put("autoArchiveDays", (autoArchiveDaysText.trim().toIntOrNull() ?: 0).coerceAtLeast(0))
            put("scratchRetentionDays", (scratchRetentionDaysText.trim().toIntOrNull() ?: 0).coerceAtLeast(0))
            put("chatCleanRetentionDays", (chatCleanRetentionDaysText.trim().toIntOrNull() ?: 0).coerceAtLeast(0))
            put("protectUnarchivedOnClean", protectUnarchivedOnClean)
            put("syncGlobalCustomizations", syncGlobalCustomizations)
        }
        onSaveServerSettings(patch, onClose)
    }

    BoxWithConstraints(modifier = Modifier.fillMaxSize().background(palette.bgCanvas)) {
        val useRail = maxWidth >= 680.dp

        Column(modifier = Modifier.fillMaxSize()) {
            // Header
            Row(
                modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                if (showMenuButton && !isModal) {
                    AgyIconButton(icon = AgyIcons.SidebarPanel, contentDescription = "Sidebar", onClick = onOpenMenu)
                }
                if (!isModal) {
                    AgyIconButton(icon = AgyIcons.ChevronLeft, contentDescription = "Back", onClick = onClose)
                }
                Column(modifier = Modifier.weight(1f)) {
                    Text("Settings", fontSize = 15.5.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
                    Text(
                        text = state.baseUrl,
                        fontSize = 11.5.sp,
                        fontFamily = fonts.mono,
                        color = palette.textMuted,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                AgyIconButton(icon = AgyIcons.Refresh, contentDescription = "Refresh settings", onClick = onRefresh)
                if (isModal) {
                    AgyIconButton(icon = AgyIcons.Close, contentDescription = "Close settings", onClick = onClose)
                }
            }

            if (!useRail) {
                // Horizontal iconified tab strip on compact/mobile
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
                            modifier = Modifier.clip(RoundedCornerShape(8.dp)).clickable { onSelectTab(tab) },
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                Icon(
                                    imageVector = settingsTabIcon(tab),
                                    contentDescription = null,
                                    tint = if (active) palette.accent else palette.textMuted,
                                    modifier = Modifier.size(14.dp),
                                )
                                Text(
                                    text = tab.label,
                                    fontSize = 12.5.sp,
                                    fontWeight = if (active) FontWeight.Medium else FontWeight.Normal,
                                    color = if (active) palette.textPrimary else palette.textSecondary,
                                )
                            }
                        }
                    }
                }
            }
            HorizontalDivider(color = palette.borderSubtle)

            Row(modifier = Modifier.weight(1f).fillMaxWidth()) {
                if (useRail) {
                    // Left iconified rail on wide/desktop viewports
                    Column(
                        modifier = Modifier
                            .width(198.dp)
                            .fillMaxHeight()
                            .background(palette.bgSidebar)
                            .verticalScroll(rememberScrollState())
                            .padding(horizontal = 10.dp, vertical = 12.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        SettingsTab.entries.forEach { tab ->
                            val active = activeTab == tab
                            Surface(
                                color = if (active) palette.bgSurface else Color.Transparent,
                                shape = RoundedCornerShape(9.dp),
                                border = BorderStroke(1.dp, if (active) palette.border else Color.Transparent),
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(9.dp))
                                    .clickable { onSelectTab(tab) },
                            ) {
                                Row(
                                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    Icon(
                                        imageVector = settingsTabIcon(tab),
                                        contentDescription = null,
                                        tint = if (active) palette.accent else palette.textMuted,
                                        modifier = Modifier.size(15.dp),
                                    )
                                    Text(
                                        text = tab.label,
                                        fontSize = 13.sp,
                                        fontWeight = if (active) FontWeight.Medium else FontWeight.Normal,
                                        color = if (active) palette.textPrimary else palette.textSecondary,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                }
                            }
                        }
                    }
                    VerticalDivider(color = palette.borderSubtle)
                }

                // Panel content + footer
                Column(modifier = Modifier.weight(1f).fillMaxHeight()) {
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
                            .verticalScroll(contentScrollState)
                            .padding(horizontal = 16.dp, vertical = 14.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        Column(
                            modifier = Modifier.widthIn(max = 720.dp).fillMaxWidth(),
                            verticalArrangement = Arrangement.spacedBy(14.dp),
                        ) {
                            AnimatedContent(
                                targetState = activeTab,
                                transitionSpec = { agyViewTransitionSpec(density) },
                                label = "settingsTab",
                            ) { tab ->
                                Column(
                                    modifier = Modifier.fillMaxWidth(),
                                    verticalArrangement = Arrangement.spacedBy(14.dp),
                                ) {
                                    when (tab) {
                                SettingsTab.General -> {
                                    SettingsSectionCard(title = "Appearance & Output") {
                                        val systemDark = isSystemInDarkTheme()
                                        val previewDark = resolveEffectiveDarkTheme(
                                            themeMode = state.themeMode,
                                            systemDark = systemDark,
                                            customBackgroundHex = state.customBackgroundHex,
                                        )
                                        var accentHexDraft by remember(state.customAccentHex) {
                                            mutableStateOf(state.customAccentHex)
                                        }
                                        var bgHexDraft by remember(state.customBackgroundHex) {
                                            mutableStateOf(state.customBackgroundHex)
                                        }

                                        SettingFieldLabel("Appearance", "Switch between System, Light, and Dark palettes.")
                                        AgySegmentedControl(
                                            options = ThemeMode.entries.map { it to it.label },
                                            selected = state.themeMode,
                                            onSelect = onSetTheme,
                                        )

                                        SettingFieldLabel("Accent color", "Highlight color for buttons, active states, and badges.")
                                        FlowRow(
                                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                                            verticalArrangement = Arrangement.spacedBy(6.dp),
                                        ) {
                                            AccentPreset.entries.forEach { preset ->
                                                val selected = state.customAccentHex.isBlank() && state.accentPreset == preset
                                                PaletteSwatchChip(
                                                    label = preset.label,
                                                    swatchColor = accentSwatchColor(preset, previewDark),
                                                    selected = selected,
                                                    drawBorderOnDot = false,
                                                    onClick = { onSetAccentPreset(preset) },
                                                )
                                            }
                                        }
                                        val validAccentDraft = normalizeHexColor(accentHexDraft)
                                        Row(
                                            modifier = Modifier.fillMaxWidth(),
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                                        ) {
                                            Box(
                                                modifier = Modifier
                                                    .size(18.dp)
                                                    .clip(CircleShape)
                                                    .background(parseHexColor(accentHexDraft) ?: palette.accent)
                                                    .border(1.dp, palette.borderStrong, CircleShape),
                                            )
                                            AgyFlatInput(
                                                value = accentHexDraft,
                                                onValueChange = { accentHexDraft = it.take(7) },
                                                placeholder = if (previewDark) "#D97757" else "#C96442",
                                                mono = true,
                                                modifier = Modifier.weight(1f),
                                            )
                                            AgySurfaceButton(
                                                text = "Apply",
                                                enabled = validAccentDraft != null,
                                                onClick = { validAccentDraft?.let(onSetCustomAccentHex) },
                                            )
                                            if (state.customAccentHex.isNotBlank() || state.accentPreset != AccentPreset.Default) {
                                                AgySurfaceButton(
                                                    text = "Reset",
                                                    onClick = {
                                                        accentHexDraft = ""
                                                        onSetAccentPreset(AccentPreset.Default)
                                                    },
                                                )
                                            }
                                        }

                                        SettingFieldLabel("Background", "Canvas, sidebar, and surface palette tone.")
                                        FlowRow(
                                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                                            verticalArrangement = Arrangement.spacedBy(6.dp),
                                        ) {
                                            BackgroundPreset.entries.forEach { preset ->
                                                val selected = state.customBackgroundHex.isBlank() && state.backgroundPreset == preset
                                                PaletteSwatchChip(
                                                    label = preset.label,
                                                    swatchColor = backgroundSwatchColor(preset, previewDark),
                                                    selected = selected,
                                                    drawBorderOnDot = true,
                                                    onClick = { onSetBackgroundPreset(preset) },
                                                )
                                            }
                                        }
                                        val validBgDraft = normalizeHexColor(bgHexDraft)
                                        Row(
                                            modifier = Modifier.fillMaxWidth(),
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                                        ) {
                                            Box(
                                                modifier = Modifier
                                                    .size(18.dp)
                                                    .clip(CircleShape)
                                                    .background(parseHexColor(bgHexDraft) ?: palette.bgCanvas)
                                                    .border(1.dp, palette.borderStrong, CircleShape),
                                            )
                                            AgyFlatInput(
                                                value = bgHexDraft,
                                                onValueChange = { bgHexDraft = it.take(7) },
                                                placeholder = if (previewDark) "#191918" else "#FAF9F5",
                                                mono = true,
                                                modifier = Modifier.weight(1f),
                                            )
                                            AgySurfaceButton(
                                                text = "Apply",
                                                enabled = validBgDraft != null,
                                                onClick = { validBgDraft?.let(onSetCustomBackgroundHex) },
                                            )
                                            if (state.customBackgroundHex.isNotBlank() || state.backgroundPreset != BackgroundPreset.Default) {
                                                AgySurfaceButton(
                                                    text = "Reset",
                                                    onClick = {
                                                        bgHexDraft = ""
                                                        onSetBackgroundPreset(BackgroundPreset.Default)
                                                    },
                                                )
                                            }
                                        }

                                        SettingFieldLabel("Prose density", "Adjust spacing between messages and code blocks.")
                                        AgySegmentedControl(
                                            options = DensityMode.entries.map { it to it.label },
                                            selected = state.densityMode,
                                            onSelect = onSetDensity,
                                        )

                                        SettingFieldLabel(
                                            "Verbosity",
                                            "Low collapses thinking, exploring, and commands; Normal lists rows individually; Verbose auto-expands details.",
                                        )
                                        AgySegmentedControl(
                                            options = listOf("low" to "Low", "normal" to "Normal", "verbose" to "Verbose"),
                                            selected = state.verbosity,
                                            onSelect = onSetVerbosity,
                                        )

                                        ToggleRow(
                                            label = "Expand thinking blocks by default",
                                            subtitle = "Opens Thought process disclosures automatically in Low & Normal verbosity.",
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
                                        SettingsSectionCard(title = "Default Workspace & Hub Label") {
                                            SettingFieldLabel("This device label", "Display name shown in multi-device sidebars and Usage filters.")
                                            AgyFlatInput(value = localNodeLabel, onValueChange = { localNodeLabel = it }, placeholder = "This Device")

                                            SettingFieldLabel("Default workspace", "Directory opened when starting a fresh conversation.")
                                            AgyFlatInput(value = defaultCwd, onValueChange = { defaultCwd = it }, placeholder = "~/Projects", mono = true)

                                            SettingFieldLabel("Default projects folder", "Default parent path in the Create new folder project dialog.")
                                            AgyFlatInput(value = defaultProjectsDir, onValueChange = { defaultProjectsDir = it }, placeholder = "~/Projects", mono = true)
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
                                                        leadingBrand = modelBrandFor(id, "agy"),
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
                                                        leadingBrand = modelBrandFor(m.id, "agy"),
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
                                                FlowRow(
                                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                                    verticalArrangement = Arrangement.spacedBy(6.dp),
                                                ) {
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
                                                        leadingBrand = modelBrandFor(m.id, "agy"),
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
                                                FlowRow(
                                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                                    verticalArrangement = Arrangement.spacedBy(6.dp),
                                                ) {
                                                    eEfforts.forEach { eff ->
                                                        SettingsChoiceChip(eff, orchExecEffort == eff) { orchExecEffort = eff }
                                                    }
                                                }
                                            }
                                        }

                                        SettingsSectionCard(title = "Execution Mode, Credits & Telemetry") {
                                            SettingFieldLabel("Default execution mode", "Controls approval behavior for edits and shell tools.")
                                            AgySegmentedControl(
                                                options = listOf(
                                                    "default" to "Default",
                                                    "accept-edits" to "Accept edits",
                                                    "plan" to "Plan",
                                                    "turbo" to "Turbo",
                                                ),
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

                                            HorizontalDivider(color = palette.borderSubtle)
                                            ToggleRow(
                                                label = "Use Google One AI credits (CLI settings)",
                                                subtitle = "Enables useG1Credits in Antigravity CLI when synced.",
                                                checked = useG1Credits,
                                                onToggle = { useG1Credits = !useG1Credits },
                                            )
                                            ToggleRow(
                                                label = "Disable Antigravity CLI telemetry",
                                                subtitle = "Passes --disable-telemetry to spawned agy acp processes (restarts when idle).",
                                                checked = disableTelemetry,
                                                onToggle = { disableTelemetry = !disableTelemetry },
                                            )
                                        }
                                    }
                                }

                                SettingsTab.Permissions -> {
                                    if (cfg == null) {
                                        Text("Loading server configuration...", fontSize = 13.sp, color = palette.textMuted)
                                    } else {
                                        SettingsSectionCard(title = "CLI Policy & YOLO Override") {
                                            SettingFieldLabel(
                                                "CLI tool permission policy (settings.json)",
                                                "Syncs toolPermission into ~/.gemini/antigravity-cli/settings.json while preserving artifactReviewPolicy = asks-for-review.",
                                            )
                                            FlowRow(
                                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                                verticalArrangement = Arrangement.spacedBy(6.dp),
                                            ) {
                                                listOf(
                                                    "" to "Unchanged",
                                                    "always-proceed" to "Always proceed",
                                                    "proceed-in-sandbox" to "Proceed in sandbox",
                                                    "request-review" to "Request review",
                                                    "strict" to "Strict",
                                                ).forEach { (id, label) ->
                                                    SettingsChoiceChip(label, cliToolPermission == id) { cliToolPermission = id }
                                                }
                                            }

                                            cfg.cliSettings?.let { snap ->
                                                val snapSummary = buildString {
                                                    append(if (snap.exists) "settings.json: ${snap.toolPermission}" else "No local settings.json")
                                                    if (snap.allowNonWorkspaceAccess) append(" · + non-workspace")
                                                    if (snap.useG1Credits) append(" · G1 credits")
                                                }
                                                Text(
                                                    text = snap.parseError?.let { "CLI settings parse error: $it" } ?: snapSummary,
                                                    fontSize = 11.5.sp,
                                                    fontFamily = fonts.mono,
                                                    color = if (snap.parseError != null) palette.red else palette.textMuted,
                                                )
                                            }

                                            HorizontalDivider(color = palette.borderSubtle)
                                            ToggleRow(
                                                label = "Skip all permissions (--dangerously-skip-permissions)",
                                                subtitle = "Bypasses all tool confirmations on Antigravity ACP runs; active worker restarts once idle.",
                                                checked = dangerouslySkipPermissions,
                                                warning = dangerouslySkipPermissions,
                                                onToggle = { dangerouslySkipPermissions = !dangerouslySkipPermissions },
                                            )
                                        }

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

                                            HorizontalDivider(color = palette.borderSubtle)
                                            Row(
                                                modifier = Modifier.fillMaxWidth(),
                                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                                verticalAlignment = Alignment.CenterVertically,
                                            ) {
                                                Column(modifier = Modifier.weight(1f)) {
                                                    Text("Restart ACP workers", fontSize = 13.sp, color = palette.textPrimary)
                                                    Text("Gracefully restarts ACP processes once active turns become idle.", fontSize = 11.5.sp, color = palette.textMuted)
                                                }
                                                AgySurfaceButton(
                                                    text = "Restart ACP",
                                                    icon = AgyIcons.Refresh,
                                                    onClick = { onRestartLocalAcp("all", false) },
                                                )
                                            }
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

                                SettingsTab.Storage -> {
                                    if (state.nodes.isNotEmpty()) {
                                        SettingsSectionCard(title = "Target Device") {
                                            Row(
                                                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                            ) {
                                                SettingsChoiceChip(
                                                    label = state.localNodeLabel.ifBlank { "This Device" },
                                                    selected = storageTargetNode == "local",
                                                    onClick = {
                                                        storageTargetNode = "local"
                                                        onRefreshStorageStats(null)
                                                    },
                                                )
                                                state.nodes.forEach { n ->
                                                    SettingsChoiceChip(
                                                        label = n.label.ifBlank { n.id },
                                                        selected = storageTargetNode == n.id,
                                                        onClick = {
                                                            storageTargetNode = n.id
                                                            onRefreshStorageStats(n.id)
                                                        },
                                                    )
                                                }
                                            }
                                        }
                                    }

                                    SettingsSectionCard(title = "Disk Footprint & SQLite Usage Ledger") {
                                        val stats = ui.storageStats
                                        if (ui.storageLoading && stats == null) {
                                            Box(Modifier.fillMaxWidth().padding(16.dp), contentAlignment = Alignment.Center) {
                                                CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp, color = palette.accent)
                                            }
                                        } else if (stats == null) {
                                            Text("No storage stats loaded yet.", fontSize = 12.5.sp, color = palette.textMuted)
                                        } else {
                                            FlowRow(
                                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                                verticalArrangement = Arrangement.spacedBy(8.dp),
                                            ) {
                                                StorageMetricChip("Total tracked", formatBytesLong(stats.totalBytes))
                                                StorageMetricChip("Conversations (${stats.conversationCount})", formatBytesLong(stats.conversationsBytes))
                                                StorageMetricChip("Brain scratch", formatBytesLong(stats.brainScratchBytes))
                                                StorageMetricChip("Logs", formatBytesLong(stats.brainLogsBytes))
                                                StorageMetricChip("Usage SQLite", formatBytesLong(stats.stateDbBytes))
                                                stats.ledger?.let { led ->
                                                    StorageMetricChip("Ledger transcripts", "${led.liveTranscripts} live · ${led.deletedTranscripts} deleted")
                                                    StorageMetricChip("Monitor steps", "${led.monitorEvents}")
                                                }
                                            }
                                        }
                                        if (!ui.storageResultMessage.isNullOrBlank()) {
                                            Text(
                                                text = ui.storageResultMessage,
                                                fontSize = 12.sp,
                                                color = palette.accent,
                                            )
                                        }
                                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                            AgySurfaceButton(
                                                text = "Refresh stats",
                                                icon = AgyIcons.Refresh,
                                                enabled = !ui.storageLoading,
                                                onClick = { onRefreshStorageStats(storageTargetNode.takeIf { it != "local" }) },
                                            )
                                            AgySurfaceButton(
                                                text = "Snapshot usage",
                                                enabled = !ui.storageLoading,
                                                onClick = onSnapshotUsage,
                                            )
                                        }
                                    }

                                    SettingsSectionCard(title = "Retention & Cleanup") {
                                        SettingFieldLabel("Auto-archive idle chats after (days)", "0 disables automatic sidebar archiving.")
                                        AgyFlatInput(
                                            value = autoArchiveDaysText,
                                            onValueChange = { autoArchiveDaysText = it.filter { ch -> ch.isDigit() } },
                                            placeholder = "0",
                                            mono = true,
                                        )

                                        SettingFieldLabel("Prune brain scratch older than (days)", "0 disables scheduled scratch cleanup.")
                                        AgyFlatInput(
                                            value = scratchRetentionDaysText,
                                            onValueChange = { scratchRetentionDaysText = it.filter { ch -> ch.isDigit() } },
                                            placeholder = "0",
                                            mono = true,
                                        )

                                        SettingFieldLabel("Clean idle conversations older than (days)", "0 disables automatic deletion; usage history stays preserved in state.sqlite.")
                                        AgyFlatInput(
                                            value = chatCleanRetentionDaysText,
                                            onValueChange = { chatCleanRetentionDaysText = it.filter { ch -> ch.isDigit() } },
                                            placeholder = "0",
                                            mono = true,
                                        )

                                        ToggleRow(
                                            label = "Protect unarchived chats during cleanup",
                                            subtitle = "Only delete chats that have already been archived.",
                                            checked = protectUnarchivedOnClean,
                                            onToggle = { protectUnarchivedOnClean = !protectUnarchivedOnClean },
                                        )

                                        val targetNodeParam = storageTargetNode.takeIf { it != "local" }
                                        val scratchDays = scratchRetentionDaysText.toIntOrNull()?.coerceAtLeast(0) ?: 0
                                        val cleanDays = chatCleanRetentionDaysText.toIntOrNull()?.coerceAtLeast(0) ?: 0

                                        FlowRow(
                                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                                            verticalArrangement = Arrangement.spacedBy(8.dp),
                                        ) {
                                            AgySurfaceButton(
                                                text = "Preview cleanup",
                                                enabled = !ui.storageLoading,
                                                onClick = {
                                                    cleanupConfirmArmed = true
                                                    onRunStorageCleanup(
                                                        StorageCleanupRequest(
                                                            dryRun = true,
                                                            nodeId = targetNodeParam,
                                                            includeScratch = true,
                                                            includeConversations = true,
                                                            scratchRetentionDays = scratchDays,
                                                            chatCleanRetentionDays = cleanDays,
                                                            protectUnarchived = protectUnarchivedOnClean,
                                                        ),
                                                    )
                                                },
                                            )
                                            AgySurfaceButton(
                                                text = if (cleanupConfirmArmed) "Confirm run cleanup" else "Run cleanup...",
                                                dangerOutline = cleanupConfirmArmed,
                                                enabled = !ui.storageLoading,
                                                onClick = {
                                                    if (!cleanupConfirmArmed) {
                                                        cleanupConfirmArmed = true
                                                    } else {
                                                        cleanupConfirmArmed = false
                                                        onRunStorageCleanup(
                                                            StorageCleanupRequest(
                                                                dryRun = false,
                                                                nodeId = targetNodeParam,
                                                                includeScratch = true,
                                                                includeConversations = true,
                                                                scratchRetentionDays = scratchDays,
                                                                chatCleanRetentionDays = cleanDays,
                                                                protectUnarchived = protectUnarchivedOnClean,
                                                            ),
                                                        )
                                                    }
                                                },
                                            )
                                        }
                                    }

                                    SettingsSectionCard(title = "Compact Antigravity Storage") {
                                        ToggleRow(
                                            label = "Delete backup files after compaction",
                                            subtitle = "Passes --delete-backups to agy conversations clean.",
                                            checked = compactDeleteBackups,
                                            onToggle = { compactDeleteBackups = !compactDeleteBackups },
                                        )
                                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                            val targetNodeParam = storageTargetNode.takeIf { it != "local" }
                                            AgySurfaceButton(
                                                text = "Preview compact",
                                                enabled = !ui.storageLoading,
                                                onClick = {
                                                    onCompactStorage(
                                                        StorageCompactRequest(
                                                            dryRun = true,
                                                            deleteBackups = compactDeleteBackups,
                                                            nodeId = targetNodeParam,
                                                        ),
                                                    )
                                                },
                                            )
                                            AgySurfaceButton(
                                                text = "Run compact",
                                                enabled = !ui.storageLoading,
                                                onClick = {
                                                    onCompactStorage(
                                                        StorageCompactRequest(
                                                            dryRun = false,
                                                            deleteBackups = compactDeleteBackups,
                                                            nodeId = targetNodeParam,
                                                        ),
                                                    )
                                                },
                                            )
                                        }
                                    }
                                }

                                SettingsTab.Devices -> {
                                    SettingsSectionCard(title = "Hub Federation & Global Customizations") {
                                        Row(
                                            modifier = Modifier.fillMaxWidth(),
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.SpaceBetween,
                                        ) {
                                            Column(modifier = Modifier.weight(1f)) {
                                                Text(
                                                    text = "${ui.localNodeLabel.ifBlank { state.localNodeLabel }} (Hub)",
                                                    fontSize = 14.sp,
                                                    fontWeight = FontWeight.Medium,
                                                    color = palette.textPrimary,
                                                )
                                                Text(
                                                    text = "v${state.serverInfo?.version?.ifBlank { "-" } ?: "-"} · ${ui.nodes.size} paired device(s)",
                                                    fontSize = 12.sp,
                                                    color = palette.textMuted,
                                                    style = TextStyle(fontFeatureSettings = "tnum"),
                                                )
                                            }
                                            AgySurfaceButton(
                                                text = "Pair new device",
                                                accentFill = true,
                                                icon = AgyIcons.Plus,
                                                onClick = {
                                                    onClearPairDialog()
                                                    showPairDialog = true
                                                },
                                            )
                                        }

                                        HorizontalDivider(color = palette.borderSubtle)
                                        ToggleRow(
                                            label = "Sync global rules & skills to paired spokes",
                                            subtitle = "One-way Hub -> Spoke mirror of ~/.gemini/config (respects --lock-machine-config).",
                                            checked = syncGlobalCustomizations,
                                            onToggle = { syncGlobalCustomizations = !syncGlobalCustomizations },
                                        )

                                        ui.customizationsSummary?.let { cs ->
                                            Text(
                                                text = "Bundle: ${if (cs.counts.hasGeminiMd) "GEMINI.md + " else ""}${cs.counts.ruleFiles} rules, ${cs.counts.skills} skills (${formatBytesLong(cs.counts.totalBytes)})",
                                                fontSize = 11.5.sp,
                                                fontFamily = fonts.mono,
                                                color = palette.textMuted,
                                                style = TextStyle(fontFeatureSettings = "tnum"),
                                            )
                                        }

                                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                            AgySurfaceButton(
                                                text = "Sync now",
                                                icon = AgyIcons.Refresh,
                                                enabled = ui.nodes.any { it.online && !it.capabilities.lockMachineConfig },
                                                onClick = { onSyncCustomizationsNow(null) },
                                            )
                                            AgySurfaceButton(
                                                text = "Refresh devices",
                                                onClick = onRefreshNodes,
                                            )
                                        }
                                    }

                                    if (ui.nodes.isEmpty()) {
                                        SettingsSectionCard(title = "Paired Spokes") {
                                            Text(
                                                text = "No remote workstations paired yet. Click \"Pair new device\" to link another laptop or desktop.",
                                                fontSize = 12.5.sp,
                                                color = palette.textMuted,
                                            )
                                        }
                                    } else {
                                        ui.nodes.forEach { node ->
                                            SpokeNodeCard(
                                                node = node,
                                                onRename = { renamingNode = node },
                                                onRotateToken = { onRotateNodeToken(node.id) },
                                                onRevoke = { revokingNode = node },
                                                onRestartAcp = { onRestartNodeAcp(node.id, "all", false) },
                                                onUpdateSpoke = { onTriggerNodeUpdate(node.id, false) },
                                                onSaveMachineConfig = { patch -> onUpdateNodeMachineConfig(node.id, patch) },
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
                                }
                            }
                        }
                    }

                    // Server settings save / reset footer on server-backed panels
                    if (cfg != null && activeTab != SettingsTab.Security) {
                        HorizontalDivider(color = palette.borderSubtle)
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .background(palette.bgSidebar)
                                .padding(horizontal = 16.dp, vertical = 10.dp),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            AgySurfaceButton(
                                text = if (ui.saving) "Saving..." else "Save settings",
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

    if (showPairDialog) {
        PairDeviceDialog(
            hubUrl = state.baseUrl.ifBlank { "https://agy.ko6lvm.org" },
            pairDialog = ui.pairDialog,
            pairingInFlight = ui.pairingInFlight,
            nodes = ui.nodes,
            onGenerateCode = { label -> onCreatePairCode(label, "") },
            onDismiss = {
                showPairDialog = false
                onClearPairDialog()
            },
        )
    }

    renamingNode?.let { node ->
        RenameNodeDialog(
            node = node,
            onRename = { newLabel -> onRenameNode(node.id, newLabel) },
            onDismiss = { renamingNode = null },
        )
    }

    revokingNode?.let { node ->
        RevokeNodeDialog(
            node = node,
            onConfirm = { preserveUsage -> onRevokeNode(node.id, preserveUsage) },
            onDismiss = { revokingNode = null },
        )
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun SpokeNodeCard(
    node: PairedNode,
    onRename: () -> Unit,
    onRotateToken: () -> Unit,
    onRevoke: () -> Unit,
    onRestartAcp: () -> Unit,
    onUpdateSpoke: () -> Unit,
    onSaveMachineConfig: (JsonObject) -> Unit,
) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    var menuOpen by remember { mutableStateOf(false) }
    var configExpanded by remember { mutableStateOf(false) }

    val mc = node.machineConfig
    val locked = node.capabilities.lockMachineConfig
    var agyBin by remember(mc) { mutableStateOf(mc?.agyBin.orEmpty()) }
    var opencodeBin by remember(mc) { mutableStateOf(mc?.opencodeBin.orEmpty()) }
    var opencodeEnabled by remember(mc) { mutableStateOf(mc?.opencodeEnabled ?: false) }
    var defaultCwd by remember(mc) { mutableStateOf(mc?.defaultCwd.orEmpty()) }
    var sandbox by remember(mc) { mutableStateOf(mc?.sandbox ?: false) }
    var cliToolPermission by remember(mc) { mutableStateOf(mc?.cliToolPermission.orEmpty()) }
    var allowNonWorkspaceAccess by remember(mc) { mutableStateOf(mc?.allowNonWorkspaceAccess ?: false) }
    var dangerouslySkipPermissions by remember(mc) { mutableStateOf(mc?.dangerouslySkipPermissions ?: false) }

    val osIcon = if (node.platform.contains("darwin", ignoreCase = true)) AgyIcons.Laptop else AgyIcons.Desktop

    Surface(
        color = palette.bgSurface,
        shape = RoundedCornerShape(12.dp),
        border = BorderStroke(1.dp, palette.border),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Icon(osIcon, null, tint = palette.textSecondary, modifier = Modifier.size(16.dp))
                Box(
                    modifier = Modifier
                        .size(8.dp)
                        .clip(CircleShape)
                        .background(if (node.online) palette.green else palette.textMuted),
                )
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = node.label.ifBlank { node.id },
                        fontSize = 14.sp,
                        fontWeight = FontWeight.Medium,
                        color = palette.textPrimary,
                    )
                    val meta = buildList {
                        if (node.platform.isNotBlank()) add(node.platform)
                        if (node.appVersion.isNotBlank()) add("v${node.appVersion}")
                        if (node.gitSha.isNotBlank()) add(node.gitSha.take(7))
                        add("${node.sessionCount} chats")
                    }.joinToString(" · ")
                    Text(
                        text = meta,
                        fontSize = 11.5.sp,
                        fontFamily = fonts.mono,
                        color = palette.textMuted,
                        style = TextStyle(fontFeatureSettings = "tnum"),
                    )
                }
                Box {
                    AgyIconButton(
                        icon = AgyIcons.MoreVertical,
                        contentDescription = "Spoke actions",
                        onClick = { menuOpen = true },
                    )
                    DropdownMenu(
                        expanded = menuOpen,
                        onDismissRequest = { menuOpen = false },
                        containerColor = palette.bgPopover,
                    ) {
                        DropdownMenuItem(
                            leadingIcon = { Icon(AgyIcons.Pencil, null, tint = palette.textSecondary, modifier = Modifier.size(14.dp)) },
                            text = { Text("Rename device", fontSize = 13.sp, color = palette.textPrimary) },
                            onClick = {
                                menuOpen = false
                                onRename()
                            },
                        )
                        DropdownMenuItem(
                            leadingIcon = { Icon(AgyIcons.Refresh, null, tint = palette.textSecondary, modifier = Modifier.size(14.dp)) },
                            text = { Text("Rotate auth token", fontSize = 13.sp, color = palette.textPrimary) },
                            onClick = {
                                menuOpen = false
                                onRotateToken()
                            },
                        )
                        DropdownMenuItem(
                            leadingIcon = { Icon(AgyIcons.Trash, null, tint = palette.red, modifier = Modifier.size(14.dp)) },
                            text = { Text("Revoke device...", fontSize = 13.sp, color = palette.red) },
                            onClick = {
                                menuOpen = false
                                onRevoke()
                            },
                        )
                    }
                }
            }

            if (isSpokeBelowM2(node.appVersion)) {
                Surface(
                    color = palette.bgCanvas,
                    shape = RoundedCornerShape(8.dp),
                    border = BorderStroke(1.dp, palette.amber),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text(
                        text = "Spoke v${node.appVersion} is below v0.3.22 — upgrade it for full Hub inventory & remote terminal support.",
                        fontSize = 11.5.sp,
                        color = palette.amber,
                        modifier = Modifier.padding(8.dp),
                    )
                }
            }

            // Live provider & capability pills
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                val agyProv = node.providers["agy"]
                val ocProv = node.providers["opencode"]
                StorageMetricChip(
                    label = "agy",
                    value = if (agyProv?.connected == true) "connected" else "idle",
                )
                StorageMetricChip(
                    label = "opencode",
                    value = when {
                        ocProv?.connected == true -> "connected"
                        ocProv?.detected == true || mc?.opencodeDetected == true -> "detected"
                        else -> "unavailable"
                    },
                )
                if (node.capabilities.lockMachineConfig) StorageMetricChip("Config", "locked")
                if (node.capabilities.noTerminal) StorageMetricChip("Terminal", "disabled")
                else if (node.capabilities.terminalMux) StorageMetricChip("Terminal", "mux")
            }

            node.updateStatus?.let { upd ->
                if (upd.state.isNotBlank()) {
                    Text(
                        text = "Update status: ${upd.state}${upd.message?.let { " — $it" }.orEmpty()}",
                        fontSize = 11.5.sp,
                        fontFamily = fonts.mono,
                        color = palette.textSecondary,
                    )
                }
            }

            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                AgySurfaceButton(
                    text = "Restart ACP",
                    icon = AgyIcons.Refresh,
                    enabled = node.online,
                    onClick = onRestartAcp,
                )
                AgySurfaceButton(
                    text = "Update spoke",
                    enabled = node.online && !locked,
                    onClick = onUpdateSpoke,
                )
                AgySurfaceButton(
                    text = if (configExpanded) "Hide machine config" else "Machine config",
                    selected = configExpanded,
                    onClick = { configExpanded = !configExpanded },
                )
            }

            AgyAnimatedDisclosure(expanded = configExpanded) {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    HorizontalDivider(color = palette.borderSubtle)
                    if (locked) {
                        Text(
                            text = "Locked by --lock-machine-config on this spoke. Edit settings locally on that workstation.",
                            fontSize = 12.sp,
                            color = palette.amber,
                        )
                    }
                    Column(
                        modifier = Modifier.alpha(if (locked) 0.58f else 1f),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        SettingFieldLabel("Default workspace", "Default CWD for new sessions on ${node.label.ifBlank { node.id }}.")
                        AgyFlatInput(value = defaultCwd, onValueChange = { if (!locked) defaultCwd = it }, placeholder = "~/Projects", mono = true, enabled = !locked)

                        SettingFieldLabel("agy binary", "")
                        AgyFlatInput(value = agyBin, onValueChange = { if (!locked) agyBin = it }, placeholder = "agy", mono = true, enabled = !locked)

                        ToggleRow(
                            label = "Enable OpenCode ACP",
                            subtitle = if (mc?.opencodeDetected == true) "OpenCode binary detected" else "Detected state from spoke",
                            checked = opencodeEnabled,
                            onToggle = { if (!locked) opencodeEnabled = !opencodeEnabled },
                        )
                        SettingFieldLabel("opencode binary", "")
                        AgyFlatInput(value = opencodeBin, onValueChange = { if (!locked) opencodeBin = it }, placeholder = "opencode", mono = true, enabled = !locked)

                        SettingFieldLabel("CLI tool permission", "")
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            listOf(
                                "" to "Unchanged",
                                "always-proceed" to "Always proceed",
                                "proceed-in-sandbox" to "In sandbox",
                                "request-review" to "Request review",
                                "strict" to "Strict",
                            ).forEach { (id, lbl) ->
                                SettingsChoiceChip(lbl, cliToolPermission == id) {
                                    if (!locked) cliToolPermission = id
                                }
                            }
                        }

                        ToggleRow(
                            label = "Terminal sandbox",
                            subtitle = "Pass --sandbox on this spoke.",
                            checked = sandbox,
                            onToggle = { if (!locked) sandbox = !sandbox },
                        )
                        ToggleRow(
                            label = "Allow non-workspace access",
                            subtitle = "",
                            checked = allowNonWorkspaceAccess,
                            onToggle = { if (!locked) allowNonWorkspaceAccess = !allowNonWorkspaceAccess },
                        )
                        ToggleRow(
                            label = "Skip all permissions (--dangerously-skip-permissions)",
                            subtitle = "",
                            checked = dangerouslySkipPermissions,
                            warning = dangerouslySkipPermissions,
                            onToggle = { if (!locked) dangerouslySkipPermissions = !dangerouslySkipPermissions },
                        )

                        if (!locked) {
                            AgySurfaceButton(
                                text = "Save machine config",
                                accentFill = true,
                                onClick = {
                                    onSaveMachineConfig(
                                        buildJsonObject {
                                            put("agyBin", agyBin.trim())
                                            put("opencodeBin", opencodeBin.trim())
                                            put("opencodeEnabled", opencodeEnabled)
                                            put("defaultCwd", defaultCwd.trim())
                                            put("sandbox", sandbox)
                                            put("cliToolPermission", cliToolPermission)
                                            put("allowNonWorkspaceAccess", allowNonWorkspaceAccess)
                                            put("dangerouslySkipPermissions", dangerouslySkipPermissions)
                                        },
                                    )
                                },
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun PairDeviceDialog(
    hubUrl: String,
    pairDialog: PairCodeResponse?,
    pairingInFlight: Boolean,
    nodes: List<PairedNode>,
    onGenerateCode: (label: String) -> Unit,
    onDismiss: () -> Unit,
) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    var label by remember { mutableStateOf("") }
    var shellMode by remember { mutableStateOf("posix") }
    var includeCfAccess by remember { mutableStateOf(false) }

    val code = pairDialog?.resolvedCode.orEmpty()
    val connectedNode = pairDialog?.let { pd ->
        nodes.firstOrNull { (pd.nodeId.isNotBlank() && it.id == pd.nodeId) || (pd.label.isNotBlank() && it.label == pd.label) }
    }
    val pairedOnline = connectedNode?.online == true

    val cmdText = remember(pairDialog, shellMode, includeCfAccess, hubUrl) {
        if (code.isBlank()) "" else formatPairCommand(hubUrl, pairDialog, shellMode, includeCfAccess)
    }
    val autostartCmd = "node server.js --install-autostart --auto-update"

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
                    .widthIn(max = 520.dp)
                    .fillMaxWidth(),
            ) {
                Column(
                    modifier = Modifier.padding(18.dp).verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text("Pair new device", fontSize = 16.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary)
                        AgyIconButton(icon = AgyIcons.Close, contentDescription = "Close", onClick = onDismiss)
                    }

                    SettingFieldLabel("Device label (optional)", "Friendly name for the spoke workstation (e.g. Windows Rig, Linux Laptop).")
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                        AgyFlatInput(
                            value = label,
                            onValueChange = { label = it },
                            placeholder = "e.g. Work Laptop",
                            modifier = Modifier.weight(1f),
                        )
                        AgySurfaceButton(
                            text = if (pairingInFlight) "Generating..." else if (code.isBlank()) "Generate code" else "New code",
                            accentFill = true,
                            enabled = !pairingInFlight,
                            onClick = { onGenerateCode(label.trim()) },
                        )
                    }

                    if (code.isNotBlank()) {
                        HorizontalDivider(color = palette.borderSubtle)
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(8.dp)
                                    .clip(CircleShape)
                                    .background(if (pairedOnline) palette.green else palette.amber),
                            )
                            Text(
                                text = if (connectedNode != null && connectedNode.online) {
                                    "${connectedNode.label.ifBlank { connectedNode.id }} connected!"
                                } else {
                                    "Code $code · Waiting for device to connect..."
                                },
                                fontSize = 12.5.sp,
                                fontWeight = FontWeight.Medium,
                                color = if (pairedOnline) palette.green else palette.textPrimary,
                            )
                        }

                        AgySegmentedControl(
                            options = listOf("posix" to "macOS / Linux (bash)", "powershell" to "Windows PowerShell"),
                            selected = shellMode,
                            onSelect = { shellMode = it },
                        )

                        ToggleRow(
                            label = "Include Cloudflare Access service token placeholders",
                            subtitle = "",
                            checked = includeCfAccess,
                            onToggle = { includeCfAccess = !includeCfAccess },
                        )

                        Surface(
                            color = palette.bgCode,
                            shape = RoundedCornerShape(9.dp),
                            border = BorderStroke(1.dp, palette.border),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Column(modifier = Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                Text(
                                    text = cmdText,
                                    fontSize = 11.5.sp,
                                    fontFamily = fonts.mono,
                                    color = palette.textPrimary,
                                )
                                AgySurfaceButton(
                                    text = "Copy pairing command",
                                    icon = AgyIcons.Copy,
                                    onClick = { copyToClipboard(cmdText) },
                                )
                            }
                        }

                        SettingFieldLabel("Optional background autostart + auto-update", "Run inside your spoke AgyRemote folder after pairing:")
                        Surface(
                            color = palette.bgCode,
                            shape = RoundedCornerShape(9.dp),
                            border = BorderStroke(1.dp, palette.borderSubtle),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                Text(
                                    text = autostartCmd,
                                    fontSize = 11.5.sp,
                                    fontFamily = fonts.mono,
                                    color = palette.textSecondary,
                                    modifier = Modifier.weight(1f),
                                )
                                AgyIconButton(
                                    icon = AgyIcons.Copy,
                                    contentDescription = "Copy autostart command",
                                    onClick = { copyToClipboard(autostartCmd) },
                                )
                            }
                        }
                    }

                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                        AgySurfaceButton(
                            text = if (pairedOnline) "Done" else "Close",
                            accentFill = pairedOnline,
                            onClick = onDismiss,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun RenameNodeDialog(
    node: PairedNode,
    onRename: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    val palette = LocalAgyPalette.current
    var text by remember(node.id) { mutableStateOf(node.label.ifBlank { node.id }) }
    AgyModalAlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Rename device", fontSize = 15.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary) },
        text = { AgyFlatInput(value = text, onValueChange = { text = it }, placeholder = "Device label") },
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
private fun RevokeNodeDialog(
    node: PairedNode,
    onConfirm: (preserveUsage: Boolean) -> Unit,
    onDismiss: () -> Unit,
) {
    val palette = LocalAgyPalette.current
    var preserveUsage by remember { mutableStateOf(true) }
    AgyModalAlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Revoke \"${node.label.ifBlank { node.id }}\"?", fontSize = 15.5.sp, fontWeight = FontWeight.Medium, color = palette.textPrimary) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    text = "This device's node credentials will be invalidated immediately and its remote sessions removed from your sidebar.",
                    fontSize = 12.5.sp,
                    color = palette.textSecondary,
                )
                ToggleRow(
                    label = "Preserve token usage history on Hub",
                    subtitle = "Retain historical token & cost records for this device in Usage & Quota.",
                    checked = preserveUsage,
                    onToggle = { preserveUsage = !preserveUsage },
                )
            }
        },
        confirmButton = {
            AgySurfaceButton(
                text = "Revoke device",
                dangerOutline = true,
                onClick = {
                    onConfirm(preserveUsage)
                    onDismiss()
                },
            )
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Cancel", color = palette.textSecondary) }
        },
    )
}

internal fun formatPairCommand(
    hubUrl: String,
    pairData: PairCodeResponse?,
    shellMode: String,
    includeCfAccess: Boolean,
): String {
    val code = pairData?.resolvedCode?.trim().orEmpty()
    if (code.isEmpty()) return ""
    val cleanHub = hubUrl.trim().trimEnd('/').ifBlank { "https://agy.ko6lvm.org" }
    return if (shellMode == "powershell") {
        if (!includeCfAccess && !pairData?.psCommand.isNullOrBlank()) {
            pairData.psCommand
        } else {
            val prefix = if (includeCfAccess) {
                "\$env:AGYREMOTE_CF_ACCESS_CLIENT_ID=\"<cf-client-id>\"; \$env:AGYREMOTE_CF_ACCESS_CLIENT_SECRET=\"<cf-client-secret>\"; "
            } else ""
            "${prefix}\$env:AGYREMOTE_PAIR_CODE=\"$code\"; try { node server.js --spoke --hub \"$cleanHub\" } finally { Remove-Item Env:AGYREMOTE_PAIR_CODE -ErrorAction SilentlyContinue }"
        }
    } else {
        if (!includeCfAccess && !pairData?.command.isNullOrBlank()) {
            pairData.command
        } else {
            val prefix = if (includeCfAccess) {
                "AGYREMOTE_CF_ACCESS_CLIENT_ID=\"<cf-client-id>\" AGYREMOTE_CF_ACCESS_CLIENT_SECRET=\"<cf-client-secret>\" "
            } else ""
            "${prefix}AGYREMOTE_PAIR_CODE=\"$code\" node server.js --spoke --hub \"$cleanHub\""
        }
    }
}

private fun formatBytesLong(bytes: Long): String = when {
    bytes >= 1024L * 1024L * 1024L -> "${formatDecimal(bytes / (1024.0 * 1024.0 * 1024.0), 2)} GiB"
    bytes >= 1024L * 1024L -> "${formatDecimal(bytes / (1024.0 * 1024.0), 1)} MiB"
    bytes >= 1024L -> "${bytes / 1024L} KiB"
    else -> "$bytes B"
}

@Composable
private fun StorageMetricChip(label: String, value: String) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    Surface(
        color = palette.bgCanvas,
        shape = RoundedCornerShape(8.dp),
        border = BorderStroke(1.dp, palette.borderSubtle),
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 9.dp, vertical = 5.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Text(label, fontSize = 11.5.sp, color = palette.textMuted)
            Text(value, fontSize = 11.5.sp, fontFamily = fonts.mono, color = palette.textPrimary, style = TextStyle(fontFeatureSettings = "tnum"))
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
private fun SettingsChoiceChip(
    label: String,
    selected: Boolean,
    leadingBrand: String? = null,
    onClick: () -> Unit,
) {
    val palette = LocalAgyPalette.current
    Surface(
        color = if (selected) palette.accent else palette.bgCanvas,
        shape = RoundedCornerShape(8.dp),
        border = BorderStroke(1.dp, if (selected) palette.accent else palette.border),
        modifier = Modifier.clip(RoundedCornerShape(8.dp)).clickable(onClick = onClick),
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(5.dp),
        ) {
            if (leadingBrand != null) {
                ModelBrandIcon(
                    brand = leadingBrand,
                    modifier = Modifier.size(12.dp),
                    tintOverride = if (selected) palette.onAccent else null,
                )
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
private fun PaletteSwatchChip(
    label: String,
    swatchColor: Color,
    selected: Boolean,
    drawBorderOnDot: Boolean,
    onClick: () -> Unit,
) {
    val palette = LocalAgyPalette.current
    Surface(
        color = if (selected) palette.bgSurface else palette.bgInput,
        shape = RoundedCornerShape(9.dp),
        border = BorderStroke(1.dp, if (selected) palette.accent else palette.border),
        modifier = Modifier.clip(RoundedCornerShape(9.dp)).clickable(onClick = onClick),
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(7.dp),
        ) {
            Box(
                modifier = Modifier
                    .size(12.dp)
                    .clip(CircleShape)
                    .background(swatchColor)
                    .then(if (drawBorderOnDot) Modifier.border(1.dp, palette.borderStrong, CircleShape) else Modifier),
            )
            Text(
                text = label,
                fontSize = 12.5.sp,
                fontWeight = FontWeight.Medium,
                color = if (selected) palette.textPrimary else palette.textSecondary,
            )
        }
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
    warning: Boolean = false,
    onToggle: () -> Unit,
) {
    val palette = LocalAgyPalette.current
    Row(
        modifier = Modifier.fillMaxWidth().clickable(onClick = onToggle).padding(vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = label,
                fontSize = 13.sp,
                color = if (warning && checked) palette.amber else palette.textPrimary,
            )
            if (subtitle.isNotBlank()) {
                Text(subtitle, fontSize = 11.5.sp, color = palette.textMuted)
            }
        }
        val activeColor = if (warning) palette.amber else palette.accent
        Surface(
            color = if (checked) activeColor else palette.bgInput,
            shape = RoundedCornerShape(6.dp),
            border = BorderStroke(1.dp, if (checked) activeColor else palette.border),
            modifier = Modifier.size(22.dp),
        ) {
            if (checked) {
                Icon(AgyIcons.Check, null, tint = if (warning) Color.White else palette.onAccent, modifier = Modifier.padding(3.dp))
            }
        }
    }
}
