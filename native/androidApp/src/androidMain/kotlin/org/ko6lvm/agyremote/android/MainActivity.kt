package org.ko6lvm.agyremote.android

import android.Manifest
import android.app.PendingIntent
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color as AndroidColor
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.OpenableColumns
import android.util.Base64
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import org.ko6lvm.agyremote.shared.AndroidAppContext
import org.ko6lvm.agyremote.shared.SharedIncomingBridge
import org.ko6lvm.agyremote.shared.SharedIncomingItem
import org.ko6lvm.agyremote.shared.model.PromptAttachment
import org.ko6lvm.agyremote.shared.ui.AgyRemoteApp
import java.lang.ref.WeakReference

class MainActivity : ComponentActivity() {
    private var pendingFileCallback: ((PromptAttachment?) -> Unit)? = null

    private val openDocumentLauncher = registerForActivityResult(
        ActivityResultContracts.OpenDocument(),
    ) { uri ->
        val cb = pendingFileCallback
        pendingFileCallback = null
        if (uri == null || cb == null) {
            cb?.invoke(null)
            return@registerForActivityResult
        }
        cb.invoke(readUriAsAttachment(uri))
    }

    private val notifPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { _ -> }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        wireAndroidContext()
        requestNotificationPermissionIfNeeded()
        handleShareIntent(intent)

        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.auto(AndroidColor.TRANSPARENT, AndroidColor.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.auto(AndroidColor.TRANSPARENT, AndroidColor.TRANSPARENT),
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.isNavigationBarContrastEnforced = false
        }
        setContent {
            AgyRemoteApp(
                onDarkThemeChanged = { isDark ->
                    val style = if (isDark) {
                        SystemBarStyle.dark(AndroidColor.TRANSPARENT)
                    } else {
                        SystemBarStyle.light(AndroidColor.TRANSPARENT, AndroidColor.TRANSPARENT)
                    }
                    enableEdgeToEdge(
                        statusBarStyle = style,
                        navigationBarStyle = style,
                    )
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        window.isNavigationBarContrastEnforced = false
                    }
                },
            )
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleShareIntent(intent)
    }

    override fun onResume() {
        super.onResume()
        AndroidAppContext.currentActivity = WeakReference(this)
    }

    private fun wireAndroidContext() {
        val appCtx = applicationContext
        AndroidAppContext.context = appCtx
        AndroidAppContext.currentActivity = WeakReference(this)

        AndroidAppContext.filePickerLauncher = { cb ->
            pendingFileCallback = cb
            runOnUiThread {
                openDocumentLauncher.launch(arrayOf("*/*"))
            }
        }

        AndroidAppContext.keepAliveToggleHandler = { active, statusText ->
            runCatching {
                val svcIntent = Intent(appCtx, AcpForegroundService::class.java).apply {
                    action = if (active) AcpForegroundService.ACTION_START else AcpForegroundService.ACTION_STOP
                    putExtra(AcpForegroundService.EXTRA_STATUS_TEXT, statusText)
                }
                if (active) {
                    appCtx.startForegroundService(svcIntent)
                } else {
                    appCtx.stopService(svcIntent)
                }
            }
        }

        AndroidAppContext.launchActivityIntentFactory = {
            val launch = Intent(appCtx, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            }
            PendingIntent.getActivity(
                appCtx,
                0,
                launch,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
        }

        AndroidAppContext.permissionActionIntentFactory = { requestId, optionId, cancelled ->
            val actionIntent = Intent(appCtx, PermissionActionReceiver::class.java).apply {
                action = PermissionActionReceiver.ACTION_PERMISSION_DECISION
                putExtra(PermissionActionReceiver.EXTRA_REQUEST_ID, requestId)
                if (optionId != null) putExtra(PermissionActionReceiver.EXTRA_OPTION_ID, optionId)
                putExtra(PermissionActionReceiver.EXTRA_CANCELLED, cancelled)
            }
            val reqCode = (requestId + (optionId ?: "deny") + cancelled).hashCode()
            PendingIntent.getBroadcast(
                appCtx,
                reqCode,
                actionIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
        }
    }

    private fun requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                notifPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        }
    }

    private fun handleShareIntent(intent: Intent?) {
        if (intent?.action != Intent.ACTION_SEND) return
        val mimeType = intent.type ?: return
        if (mimeType.startsWith("text/")) {
            val sharedText = intent.getStringExtra(Intent.EXTRA_TEXT)?.trim()
            if (!sharedText.isNullOrBlank()) {
                SharedIncomingBridge.publish(SharedIncomingItem(text = sharedText))
            }
        } else if (mimeType.startsWith("image/") || mimeType == "*/*") {
            @Suppress("DEPRECATION")
            val uri = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
            } else {
                intent.getParcelableExtra(Intent.EXTRA_STREAM)
            }
            if (uri != null) {
                readUriAsAttachment(uri)?.let { att ->
                    SharedIncomingBridge.publish(SharedIncomingItem(attachment = att))
                }
            }
        }
    }

    private fun readUriAsAttachment(uri: Uri): PromptAttachment? {
        return runCatching {
            val mime = contentResolver.getType(uri) ?: "application/octet-stream"
            var displayName = "attachment"
            contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    if (idx >= 0) {
                        displayName = cursor.getString(idx) ?: displayName
                    }
                }
            }
            val bytes = contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: return@runCatching null
            if (bytes.size > 10 * 1024 * 1024) return@runCatching null
            if (mime.startsWith("image/")) {
                PromptAttachment(
                    kind = "image",
                    name = displayName,
                    mimeType = mime,
                    data = Base64.encodeToString(bytes, Base64.NO_WRAP),
                    size = bytes.size,
                )
            } else {
                val probeLen = minOf(bytes.size, 4096)
                val hasNul = (0 until probeLen).any { bytes[it] == 0.toByte() }
                if (hasNul) return@runCatching null
                val safeName = displayName.replace("/", "_").replace("\\", "_")
                PromptAttachment(
                    kind = "file",
                    name = displayName,
                    mimeType = if (mime == "application/octet-stream") "text/plain" else mime,
                    path = "file:///upload/$safeName",
                    text = bytes.toString(Charsets.UTF_8),
                    size = bytes.size,
                )
            }
        }.getOrNull()
    }
}
