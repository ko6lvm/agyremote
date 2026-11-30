package org.ko6lvm.agyremote.desktop

import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Window
import androidx.compose.ui.window.WindowPosition
import androidx.compose.ui.window.application
import androidx.compose.ui.window.rememberWindowState
import kotlinx.coroutines.flow.debounce
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import org.ko6lvm.agyremote.shared.ui.AgyRemoteApp
import java.io.File

@Serializable
private data class WindowGeometry(
    val widthDp: Float = 1220f,
    val heightDp: Float = 800f,
    val xDp: Float? = null,
    val yDp: Float? = null,
)

private val geomJson = Json { ignoreUnknownKeys = true }

private fun windowStateFile(): File {
    val xdg = System.getenv("XDG_CONFIG_HOME")?.takeIf { it.isNotBlank() }
        ?: File(System.getProperty("user.home"), ".config").absolutePath
    return File(File(xdg, "agyremote-native"), "window_state.json")
}

private fun loadWindowGeometry(): WindowGeometry {
    val file = windowStateFile()
    if (!file.isFile) return WindowGeometry()
    return runCatching {
        geomJson.decodeFromString<WindowGeometry>(file.readText(Charsets.UTF_8))
    }.getOrDefault(WindowGeometry())
}

private fun saveWindowGeometry(geom: WindowGeometry) {
    runCatching {
        val file = windowStateFile()
        file.parentFile?.mkdirs()
        file.writeText(geomJson.encodeToString(WindowGeometry.serializer(), geom), Charsets.UTF_8)
    }
}

@OptIn(kotlinx.coroutines.FlowPreview::class)
fun main() = application {
    val initial = loadWindowGeometry()
    val windowState = rememberWindowState(
        size = DpSize(
            width = initial.widthDp.coerceIn(640f, 3840f).dp,
            height = initial.heightDp.coerceIn(480f, 2160f).dp,
        ),
        position = if (initial.xDp != null && initial.yDp != null) {
            WindowPosition(initial.xDp.dp, initial.yDp.dp)
        } else {
            WindowPosition.PlatformDefault
        },
    )

    Window(
        onCloseRequest = {
            val pos = windowState.position
            saveWindowGeometry(
                WindowGeometry(
                    widthDp = windowState.size.width.value,
                    heightDp = windowState.size.height.value,
                    xDp = if (pos is WindowPosition.Absolute) pos.x.value else null,
                    yDp = if (pos is WindowPosition.Absolute) pos.y.value else null,
                ),
            )
            exitApplication()
        },
        title = "AgyRemote",
        state = windowState,
    ) {
        LaunchedEffect(windowState) {
            snapshotFlow { windowState.size to windowState.position }
                .debounce(600L)
                .collect { (size, pos) ->
                    saveWindowGeometry(
                        WindowGeometry(
                            widthDp = size.width.value,
                            heightDp = size.height.value,
                            xDp = if (pos is WindowPosition.Absolute) pos.x.value else null,
                            yDp = if (pos is WindowPosition.Absolute) pos.y.value else null,
                        ),
                    )
                }
        }
        AgyRemoteApp()
    }
}
