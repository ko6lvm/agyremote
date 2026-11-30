package org.ko6lvm.agyremote.shared.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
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
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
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

@Composable
fun SettingsScreen(
    state: AgyAppState,
    showMenuButton: Boolean,
    biometricAvailable: Boolean,
    onOpenMenu: () -> Unit,
    onBackToChat: () -> Unit,
    onSetTheme: (ThemeMode) -> Unit,
    onSetDensity: (DensityMode) -> Unit,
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

    var defaultCwd by remember(cfg) { mutableStateOf(cfg?.defaultCwdDisplay?.ifBlank { cfg.defaultCwd }.orEmpty()) }
    var sandbox by remember(cfg) { mutableStateOf(cfg?.sandbox ?: false) }
    var opencodeEnabled by remember(cfg) { mutableStateOf(cfg?.opencodeEnabled ?: false) }
    var opencodeBin by remember(cfg) { mutableStateOf(cfg?.opencodeBin ?: "opencode") }
    var allowlistText by remember(cfg) { mutableStateOf(cfg?.allowlist?.joinToString("\n").orEmpty()) }

    var curPw by remember { mutableStateOf("") }
    var newPw by remember { mutableStateOf("") }

    Column(modifier = Modifier.fillMaxSize().background(palette.bgCanvas)) {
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
                verticalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                // Appearance & Native Device Controls
                SettingsSectionCard(title = "Appearance & Device") {
                    Text("Theme", fontSize = 12.5.sp, color = palette.textSecondary)
                    AgySegmentedControl(
                        options = ThemeMode.entries.map { it to it.label },
                        selected = state.themeMode,
                        onSelect = onSetTheme,
                    )
                    Text("Message density", fontSize = 12.5.sp, color = palette.textSecondary)
                    AgySegmentedControl(
                        options = DensityMode.entries.map { it to it.label },
                        selected = state.densityMode,
                        onSelect = onSetDensity,
                    )
                    ToggleRow(
                        label = "Background keep-alive service",
                        subtitle = "Keep live WebSocket and approval notifications active during runs",
                        checked = state.backgroundKeepAliveEnabled,
                        onToggle = { onSetKeepAlive(!state.backgroundKeepAliveEnabled) },
                    )
                    if (biometricAvailable) {
                        ToggleRow(
                            label = "Biometric unlock",
                            subtitle = "Require fingerprint / face authentication to unlock saved sessions",
                            checked = state.biometricLockEnabled,
                            onToggle = { onSetBiometric(!state.biometricLockEnabled) },
                        )
                    }
                }

                // Server Defaults & Providers
                if (cfg != null) {
                    SettingsSectionCard(title = "Server & ACP Configuration") {
                        Text("Default workspace directory", fontSize = 12.5.sp, color = palette.textSecondary)
                        AgyFlatInput(value = defaultCwd, onValueChange = { defaultCwd = it }, placeholder = "~/Projects", mono = true)

                        ToggleRow(
                            label = "Terminal sandbox",
                            subtitle = "Run Antigravity shell commands inside sandbox",
                            checked = sandbox,
                            onToggle = { sandbox = !sandbox },
                        )
                        ToggleRow(
                            label = "OpenCode ACP enabled",
                            subtitle = if (cfg.opencodeDetected) "OpenCode binary detected" else "Binary not detected at configured path",
                            checked = opencodeEnabled,
                            onToggle = { opencodeEnabled = !opencodeEnabled },
                        )
                        if (opencodeEnabled) {
                            Text("OpenCode binary path", fontSize = 12.5.sp, color = palette.textSecondary)
                            AgyFlatInput(value = opencodeBin, onValueChange = { opencodeBin = it }, placeholder = "opencode", mono = true)
                        }

                        Text("Auto-approve command allowlist (one prefix per line)", fontSize = 12.5.sp, color = palette.textSecondary)
                        AgyFlatInput(
                            value = allowlistText,
                            onValueChange = { allowlistText = it },
                            placeholder = "git status\nnpm test",
                            singleLine = false,
                            mono = true,
                            modifier = Modifier.height(110.dp),
                        )

                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            AgySurfaceButton(
                                text = if (ui.saving) "Saving..." else "Save server settings",
                                accentFill = true,
                                enabled = !ui.saving,
                                onClick = {
                                    val list = allowlistText.lines().map { it.trim() }.filter { it.isNotEmpty() }
                                    val patch = buildJsonObject {
                                        if (defaultCwd.isNotBlank()) put("defaultCwd", defaultCwd.trim())
                                        put("sandbox", sandbox)
                                        put("opencodeEnabled", opencodeEnabled)
                                        if (opencodeBin.isNotBlank()) put("opencodeBin", opencodeBin.trim())
                                        put("allowlist", JsonArray(list.map { JsonPrimitive(it) }))
                                    }
                                    onSaveServerSettings(patch)
                                },
                            )
                            AgySurfaceButton(
                                text = "Reset defaults",
                                enabled = !ui.saving,
                                onClick = onResetServerSettings,
                            )
                        }
                    }
                }

                // Active Sessions Management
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

                // Password Rotation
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
            }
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
