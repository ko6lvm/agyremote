package org.ko6lvm.agyremote.desktop

import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.painter.Painter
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

private class AgyBrandIconPainter : Painter() {
    override val intrinsicSize: Size = Size(128f, 128f)

    override fun DrawScope.onDraw() {
        val w = size.width
        val h = size.height
        val s = minOf(w, h)
        drawRoundRect(
            color = Color(0xFF1E1D1B),
            cornerRadius = CornerRadius(s * 0.24f, s * 0.24f),
        )
        // Exact hollowed-out 4-point sparkle matching public/index.html
        val cx = w / 2f
        val cy = h / 2f
        val rx = s * 0.32f
        val ry = s * 0.31f
        val inner = s * 0.076f
        val path = Path().apply {
            moveTo(cx, cy - ry)
            lineTo(cx + inner, cy - inner)
            lineTo(cx + rx, cy)
            lineTo(cx + inner, cy + inner)
            lineTo(cx, cy + ry)
            lineTo(cx - inner, cy + inner)
            lineTo(cx - rx, cy)
            lineTo(cx - inner, cy - inner)
            close()
        }
        drawPath(
            path = path,
            color = Color(0xFFD97757),
            style = Stroke(
                width = s * 0.08f,
                cap = StrokeCap.Round,
                join = StrokeJoin.Round,
            ),
        )
    }
}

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

    val windowIcon = remember { AgyBrandIconPainter() }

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
        icon = windowIcon,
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
