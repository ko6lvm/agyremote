package org.ko6lvm.agyremote.android

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.ui.Modifier
import org.ko6lvm.agyremote.shared.AndroidAppContext
import org.ko6lvm.agyremote.shared.ui.AgyRemoteApp

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        AndroidAppContext.context = applicationContext
        enableEdgeToEdge()
        setContent {
            Box(modifier = Modifier.fillMaxSize().safeDrawingPadding()) {
                AgyRemoteApp()
            }
        }
    }
}
