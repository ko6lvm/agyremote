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
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import org.ko6lvm.agyremote.shared.AndroidAppContext
import org.ko6lvm.agyremote.shared.SharedIncomingBridge
import org.ko6lvm.agyremote.shared.SharedIncomingItem
import org.ko6lvm.agyremote.shared.model.MAX_ATTACHMENT_BYTES
import org.ko6lvm.agyremote.shared.model.PromptAttachment
import org.ko6lvm.agyremote.shared.model.classifyAttachmentBytes
import org.ko6lvm.agyremote.shared.ui.AgyRemoteApp
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.lang.ref.WeakReference

class MainActivity : ComponentActivity() {
    private var pendingFilesCallback: ((List<PromptAttachment>) -> Unit)? = null

    private val openMultipleDocumentsLauncher = registerForActivityResult(
        ActivityResultContracts.OpenMultipleDocuments(),
    ) { uris ->
        val cb = pendingFilesCallback
        pendingFilesCallback = null
        if (cb == null) return@registerForActivityResult
        if (uris.isEmpty()) {
            cb.invoke(emptyList())
            return@registerForActivityResult
        }
        cb.invoke(uris.mapNotNull { readUriAsAttachment(it) })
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
            pendingFilesCallback = cb
            runOnUiThread {
                openMultipleDocumentsLauncher.launch(arrayOf("*/*"))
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
        val action = intent?.action ?: return
        if (action == Intent.ACTION_SEND_MULTIPLE) {
            @Suppress("DEPRECATION")
            val uris: List<Uri> = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java).orEmpty()
            } else {
                intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM).orEmpty()
            }
            val atts = uris.mapNotNull { readUriAsAttachment(it) }
            if (atts.isNotEmpty()) {
                SharedIncomingBridge.publish(SharedIncomingItem(attachments = atts))
            }
            return
        }
        if (action != Intent.ACTION_SEND) return
        @Suppress("DEPRECATION")
        val uri = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
        } else {
            intent.getParcelableExtra(Intent.EXTRA_STREAM)
        }
        val sharedText = intent.getStringExtra(Intent.EXTRA_TEXT)?.trim()
        val att = uri?.let { readUriAsAttachment(it) }
        if (!sharedText.isNullOrBlank() || att != null) {
            SharedIncomingBridge.publish(SharedIncomingItem(text = sharedText, attachment = att))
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
            val bytes = contentResolver.openInputStream(uri)?.use { stream ->
                readBoundedBytes(stream, MAX_ATTACHMENT_BYTES)
            } ?: return@runCatching null
            val safeName = displayName.replace("/", "_").replace("\\", "_")
            classifyAttachmentBytes(
                name = displayName,
                mimeType = mime,
                bytes = bytes,
                path = "file:///upload/$safeName",
            )
        }.getOrNull()
    }

    private fun readBoundedBytes(stream: InputStream, maxBytes: Int): ByteArray? {
        val out = ByteArrayOutputStream()
        val buf = ByteArray(8192)
        var total = 0
        while (true) {
            val read = stream.read(buf)
            if (read <= 0) break
            total += read
            if (total > maxBytes) return null
            out.write(buf, 0, read)
        }
        return out.toByteArray()
    }
}
