package org.ko6lvm.agyremote.android

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder

/**
 * Foreground dataSync service keeping `/ws/acp` notification monitoring alive while backgrounded.
 * Stopped cleanly whenever MainActivity returns to the foreground so the WebView owns the live socket.
 */
class AcpForegroundService : Service() {
    private var watcher: BackgroundAcpWatcher? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val action = intent?.action
        if (action == ACTION_STOP || action == ACTION_ENTER_FOREGROUND) {
            watcher?.stop()
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }

        val storage = AndroidHostStorage(applicationContext)
        val state = storage.load()
        val profile = state.activeProfile()
        if (!state.backgroundKeepAliveEnabled || profile == null) {
            watcher?.stop()
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }

        val statusText = intent?.getStringExtra(EXTRA_STATUS_TEXT)?.takeIf { it.isNotBlank() }
            ?: "Monitoring ${profile.name} in background"

        ensureChannel()
        val launchIntent = Intent(this, MainActivity::class.java).apply {
            this.flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val pi = PendingIntent.getActivity(
            this,
            0,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        val notification = Notification.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_agyremote)
            .setColor(0xFFD97757.toInt())
            .setContentTitle("AgyRemote")
            .setContentText(statusText)
            .setOngoing(true)
            .setContentIntent(pi)
            .build()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }

        val activeWatcher = watcher ?: BackgroundAcpWatcher(applicationContext).also { watcher = it }
        activeWatcher.start(profile)
        return START_STICKY
    }

    override fun onDestroy() {
        watcher?.stop()
        watcher = null
        super.onDestroy()
    }

    private fun ensureChannel() {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        if (nm.getNotificationChannel(CHANNEL_ID) == null) {
            nm.createNotificationChannel(
                NotificationChannel(
                    CHANNEL_ID,
                    "Background Connection",
                    NotificationManager.IMPORTANCE_LOW,
                ).apply {
                    description = "Keeps AgyRemote approval and turn notifications active in background"
                },
            )
        }
    }

    companion object {
        const val CHANNEL_ID = "agyremote_keepalive"
        const val NOTIFICATION_ID = 4101
        const val ACTION_ENTER_BACKGROUND = "org.ko6lvm.agyremote.action.ENTER_BACKGROUND"
        const val ACTION_ENTER_FOREGROUND = "org.ko6lvm.agyremote.action.ENTER_FOREGROUND"
        const val ACTION_STOP = "org.ko6lvm.agyremote.action.KEEPALIVE_STOP"
        const val EXTRA_STATUS_TEXT = "status_text"
    }
}
