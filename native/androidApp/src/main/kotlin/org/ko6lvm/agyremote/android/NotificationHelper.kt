package org.ko6lvm.agyremote.android

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.drawable.Icon
import android.os.Build
import androidx.core.content.ContextCompat
import org.ko6lvm.agyremote.core.AcpNotificationEvent

object NotificationHelper {
    const val CHANNEL_APPROVALS = "agyremote_approvals"
    const val CHANNEL_TURNS = "agyremote_turns"
    const val EXTRA_OPEN_SESSION_ID = "open_session_id"
    private const val ACCENT_COLOR = 0xFFD97757.toInt()

    private fun canPostNotifications(context: Context): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return true
        return ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.POST_NOTIFICATIONS,
        ) == PackageManager.PERMISSION_GRANTED
    }

    private fun ensureChannels(context: Context): NotificationManager? {
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return null
        if (nm.getNotificationChannel(CHANNEL_APPROVALS) == null) {
            nm.createNotificationChannel(
                NotificationChannel(
                    CHANNEL_APPROVALS,
                    "Approvals & Questions",
                    NotificationManager.IMPORTANCE_HIGH,
                ).apply { description = "Actionable permission and agent question alerts" },
            )
        }
        if (nm.getNotificationChannel(CHANNEL_TURNS) == null) {
            nm.createNotificationChannel(
                NotificationChannel(
                    CHANNEL_TURNS,
                    "Turn Updates",
                    NotificationManager.IMPORTANCE_DEFAULT,
                ).apply { description = "Turn completion and error notifications" },
            )
        }
        return nm
    }

    private fun launchIntent(context: Context, sessionId: String): PendingIntent {
        val launch = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            if (sessionId.isNotBlank()) {
                putExtra(EXTRA_OPEN_SESSION_ID, sessionId)
            }
        }
        val reqCode = if (sessionId.isNotBlank()) (sessionId.hashCode() and 0x7FFFFFFF) + 1 else 0
        return PendingIntent.getActivity(
            context,
            reqCode,
            launch,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    private fun permissionActionIntent(
        context: Context,
        requestId: String,
        optionId: String?,
        cancelled: Boolean,
    ): PendingIntent {
        val actionIntent = Intent(context, PermissionActionReceiver::class.java).apply {
            action = PermissionActionReceiver.ACTION_PERMISSION_DECISION
            putExtra(PermissionActionReceiver.EXTRA_REQUEST_ID, requestId)
            if (optionId != null) putExtra(PermissionActionReceiver.EXTRA_OPTION_ID, optionId)
            putExtra(PermissionActionReceiver.EXTRA_CANCELLED, cancelled)
        }
        val reqCode = (requestId + (optionId ?: "deny") + cancelled).hashCode()
        return PendingIntent.getBroadcast(
            context,
            reqCode,
            actionIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    fun showEvent(context: Context, event: AcpNotificationEvent) {
        if (!canPostNotifications(context)) return
        val nm = ensureChannels(context) ?: return

        when (event) {
            is AcpNotificationEvent.PermissionRequired -> {
                val notifId = event.requestId.hashCode()
                val contentPi = launchIntent(context, event.sessionId)
                val builder = Notification.Builder(context, CHANNEL_APPROVALS)
                    .setSmallIcon(R.drawable.ic_stat_agyremote)
                    .setColor(ACCENT_COLOR)
                    .setContentTitle(event.title.ifBlank { "Approval Required" })
                    .setContentText(event.command.ifBlank { "Tap to review request" })
                    .setAutoCancel(true)
                    .setContentIntent(contentPi)

                val allowOpt = event.options.firstOrNull {
                    it.kind.contains("allow", ignoreCase = true) || it.name.contains("allow", ignoreCase = true)
                } ?: event.options.firstOrNull()
                if (allowOpt != null) {
                    val allowPi = permissionActionIntent(context, event.requestId, allowOpt.optionId, false)
                    builder.addAction(
                        Notification.Action.Builder(
                            null as Icon?,
                            allowOpt.name.ifBlank { "Allow" },
                            allowPi,
                        ).build(),
                    )
                }
                val denyPi = permissionActionIntent(context, event.requestId, null, true)
                builder.addAction(
                    Notification.Action.Builder(
                        null as Icon?,
                        "Deny",
                        denyPi,
                    ).build(),
                )
                runCatching { nm.notify(notifId, builder.build()) }
            }

            is AcpNotificationEvent.PermissionResolved -> cancel(context, event.requestId)

            is AcpNotificationEvent.QuestionRequired -> {
                val notifId = event.requestId.hashCode()
                val builder = Notification.Builder(context, CHANNEL_APPROVALS)
                    .setSmallIcon(R.drawable.ic_stat_agyremote)
                    .setColor(ACCENT_COLOR)
                    .setContentTitle("Agent Question")
                    .setContentText(event.prompt)
                    .setAutoCancel(true)
                    .setContentIntent(launchIntent(context, event.sessionId))
                runCatching { nm.notify(notifId, builder.build()) }
            }

            is AcpNotificationEvent.QuestionResolved -> cancel(context, event.requestId)

            is AcpNotificationEvent.TurnCompleted -> {
                val notifId = ("turn-done-${event.sessionId}").hashCode()
                val builder = Notification.Builder(context, CHANNEL_TURNS)
                    .setSmallIcon(R.drawable.ic_stat_agyremote)
                    .setColor(ACCENT_COLOR)
                    .setContentTitle("Turn Complete")
                    .setContentText(event.title)
                    .setAutoCancel(true)
                    .setContentIntent(launchIntent(context, event.sessionId))
                runCatching { nm.notify(notifId, builder.build()) }
            }

            is AcpNotificationEvent.TurnFailed -> {
                val notifId = ("turn-err-${event.sessionId}").hashCode()
                val builder = Notification.Builder(context, CHANNEL_APPROVALS)
                    .setSmallIcon(R.drawable.ic_stat_agyremote)
                    .setColor(ACCENT_COLOR)
                    .setContentTitle("Turn Error: ${event.title}")
                    .setContentText(event.error)
                    .setAutoCancel(true)
                    .setContentIntent(launchIntent(context, event.sessionId))
                runCatching { nm.notify(notifId, builder.build()) }
            }
        }
    }

    fun cancel(context: Context, requestId: String) {
        if (requestId.isBlank()) return
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        runCatching { nm.cancel(requestId.hashCode()) }
    }
}
