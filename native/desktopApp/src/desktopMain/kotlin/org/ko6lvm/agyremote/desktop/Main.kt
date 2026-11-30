package org.ko6lvm.agyremote.desktop

import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Window
import androidx.compose.ui.window.application
import androidx.compose.ui.window.rememberWindowState
import org.ko6lvm.agyremote.shared.ui.AgyRemoteApp

fun main() = application {
    Window(
        onCloseRequest = ::exitApplication,
        title = "AgyRemote",
        state = rememberWindowState(width = 1180.dp, height = 780.dp),
    ) {
        AgyRemoteApp()
    }
}
