package org.ko6lvm.agyremote.shared.ui

import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.ui.unit.Density
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.ko6lvm.agyremote.shared.model.AcpStatus
import org.ko6lvm.agyremote.shared.model.NodeProviderStatus
import org.ko6lvm.agyremote.shared.model.PairedNode
import org.ko6lvm.agyremote.shared.model.ServerSettings
import org.ko6lvm.agyremote.shared.net.WsConnectionState
import org.ko6lvm.agyremote.shared.ui.components.agyViewTransitionSpec
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotEquals
import kotlin.test.assertNull

class ShellPrimitivesAndFooterTest {

    @Test
    fun viewTransitionSpecUsesEntranceOnlyAndHonorsPredictiveBackSkip() {
        val density = Density(density = 2f)

        val animated = agyViewTransitionSpec(density = density, skipAnimation = false)
        assertNotEquals(EnterTransition.None, animated.targetContentEnter)
        assertEquals(ExitTransition.None, animated.initialContentExit)
        assertNull(animated.sizeTransform)

        val skipped = agyViewTransitionSpec(density = density, skipAnimation = true)
        assertEquals(EnterTransition.None, skipped.targetContentEnter)
        assertEquals(ExitTransition.None, skipped.initialContentExit)
        assertNull(skipped.sizeTransform)
    }

    @Test
    fun primaryAcpStatusReflectsAcpErrorAndConnectionStateEvenWhenWsConnected() {
        assertEquals(
            SidebarStatusRowUi(SidebarDotTone.Red, "Offline"),
            resolvePrimaryAcpStatus(WsConnectionState.Disconnected, AcpStatus(connected = true, version = "1.0")),
        )
        assertEquals(
            SidebarStatusRowUi(SidebarDotTone.Amber, "Connecting to agy acp..."),
            resolvePrimaryAcpStatus(WsConnectionState.Connecting, AcpStatus(connected = false)),
        )
        assertEquals(
            SidebarStatusRowUi(SidebarDotTone.Red, "ACP error: spawn ENOENT"),
            resolvePrimaryAcpStatus(
                WsConnectionState.Connected,
                AcpStatus(connected = false, name = "agy", error = "spawn ENOENT"),
            ),
        )
        assertEquals(
            SidebarStatusRowUi(SidebarDotTone.Amber, "Connecting to agy acp..."),
            resolvePrimaryAcpStatus(
                WsConnectionState.Connected,
                AcpStatus(connected = false, name = "agy"),
            ),
        )
        assertEquals(
            SidebarStatusRowUi(SidebarDotTone.Green, "agy acp 0.42.1 · live"),
            resolvePrimaryAcpStatus(
                WsConnectionState.Connected,
                AcpStatus(connected = true, version = "0.42.1", name = "agy"),
            ),
        )
    }

    @Test
    fun openCodeAcpStatusHonorsSettingsAndProviderError() {
        assertNull(
            resolveOpenCodeAcpStatus(
                wsState = WsConnectionState.Connected,
                providersMap = emptyMap(),
                serverSettings = ServerSettings(opencodeEnabled = false),
            ),
        )
        assertEquals(
            SidebarStatusRowUi(SidebarDotTone.Amber, "Connecting to opencode acp..."),
            resolveOpenCodeAcpStatus(
                wsState = WsConnectionState.Connected,
                providersMap = emptyMap(),
                serverSettings = ServerSettings(opencodeEnabled = true),
            ),
        )
        assertEquals(
            SidebarStatusRowUi(SidebarDotTone.Green, "opencode 1.2.3 · live"),
            resolveOpenCodeAcpStatus(
                wsState = WsConnectionState.Connected,
                providersMap = mapOf(
                    "opencode" to buildJsonObject {
                        put("connected", true)
                        put("version", "1.2.3")
                    },
                ),
                serverSettings = ServerSettings(opencodeEnabled = true),
            ),
        )
        assertEquals(
            SidebarStatusRowUi(SidebarDotTone.Red, "OpenCode error: binary missing"),
            resolveOpenCodeAcpStatus(
                wsState = WsConnectionState.Connected,
                providersMap = mapOf(
                    "opencode" to buildJsonObject {
                        put("connected", false)
                        put("lastError", "binary missing")
                    },
                ),
                serverSettings = ServerSettings(opencodeEnabled = true),
            ),
        )
    }

    @Test
    fun nodeAcpSummaryFormatsOnlineConnectedErrorAndOfflineCompactly() {
        assertEquals(
            SidebarStatusRowUi(SidebarDotTone.Green, "PC · agy 0.42.1 · 12 chats"),
            formatNodeAcpSummary(
                PairedNode(
                    id = "pc",
                    label = "PC",
                    online = true,
                    transcriptCount = 12,
                    providers = mapOf("agy" to NodeProviderStatus(connected = true, version = "0.42.1")),
                ),
            ),
        )
        assertEquals(
            SidebarStatusRowUi(SidebarDotTone.Red, "Mac · ACP error"),
            formatNodeAcpSummary(
                PairedNode(
                    id = "mac",
                    label = "Mac",
                    online = true,
                    transcriptCount = 4,
                    providers = mapOf("agy" to NodeProviderStatus(connected = false, lastError = "exit 1")),
                ),
            ),
        )
        assertEquals(
            SidebarStatusRowUi(SidebarDotTone.Amber, "Linux · online · 3 chats"),
            formatNodeAcpSummary(
                PairedNode(
                    id = "linux",
                    label = "Linux",
                    online = true,
                    transcriptCount = 3,
                    providers = mapOf("agy" to NodeProviderStatus(connected = false)),
                ),
            ),
        )
        assertEquals(
            SidebarStatusRowUi(SidebarDotTone.Red, "Mac · offline"),
            formatNodeAcpSummary(
                PairedNode(
                    id = "mac",
                    label = "Mac",
                    online = false,
                    transcriptCount = 8,
                    providers = mapOf("agy" to NodeProviderStatus(connected = true, version = "0.42.1")),
                ),
            ),
        )
    }
}
