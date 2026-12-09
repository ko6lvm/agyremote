package org.ko6lvm.agyremote.core

import org.json.JSONObject

data class PermissionOption(
    val optionId: String,
    val name: String,
    val kind: String,
)

sealed interface AcpNotificationEvent {
    data class PermissionRequired(
        val requestId: String,
        val sessionId: String,
        val title: String,
        val command: String,
        val options: List<PermissionOption>,
    ) : AcpNotificationEvent

    data class PermissionResolved(
        val requestId: String,
    ) : AcpNotificationEvent

    data class QuestionRequired(
        val requestId: String,
        val sessionId: String,
        val prompt: String,
    ) : AcpNotificationEvent

    data class QuestionResolved(
        val requestId: String,
    ) : AcpNotificationEvent

    data class TurnCompleted(
        val sessionId: String,
        val title: String,
    ) : AcpNotificationEvent

    data class TurnFailed(
        val sessionId: String,
        val title: String,
        val error: String,
    ) : AcpNotificationEvent
}

object AcpNotificationParser {
    fun parse(rawJson: String): AcpNotificationEvent? {
        if (rawJson.isBlank()) return null
        val root = try {
            JSONObject(rawJson)
        } catch (_: Exception) {
            return null
        }
        val type = root.optString("type", "").trim()
        if (type.isEmpty()) return null

        return when (type) {
            "permission_request" -> {
                val req = root.optJSONObject("request") ?: root
                val requestId = req.optString("requestId", "").trim()
                if (requestId.isEmpty()) return null
                val sessionId = root.optString("sessionId", "").trim()
                    .ifEmpty { req.optString("sessionId", "").trim() }
                val title = req.optString("title", "").trim()
                    .ifEmpty { req.optString("toolTitle", "").trim() }
                    .ifEmpty { "Approval Required" }
                val command = req.optString("command", "").trim()
                    .ifEmpty { req.optString("description", "").trim() }
                val optionsArr = req.optJSONArray("options")
                val options = mutableListOf<PermissionOption>()
                if (optionsArr != null) {
                    for (i in 0 until optionsArr.length()) {
                        val optObj = optionsArr.optJSONObject(i) ?: continue
                        val optionId = optObj.optString("optionId", "").trim()
                        if (optionId.isEmpty()) continue
                        val name = optObj.optString("name", "").trim().ifEmpty { optionId }
                        val kind = optObj.optString("kind", "").trim()
                        options.add(PermissionOption(optionId = optionId, name = name, kind = kind))
                    }
                }
                AcpNotificationEvent.PermissionRequired(
                    requestId = requestId,
                    sessionId = sessionId,
                    title = title,
                    command = command,
                    options = options,
                )
            }

            "permission_resolved" -> {
                val requestId = root.optString("requestId", "").trim()
                if (requestId.isEmpty()) null else AcpNotificationEvent.PermissionResolved(requestId)
            }

            "question_request" -> {
                val req = root.optJSONObject("request") ?: root
                val requestId = req.optString("requestId", "").trim()
                if (requestId.isEmpty()) return null
                val sessionId = root.optString("sessionId", "").trim()
                    .ifEmpty { req.optString("sessionId", "").trim() }
                val prompt = req.optString("prompt", "").trim()
                    .ifEmpty {
                        val qArr = req.optJSONArray("questions")
                        val firstQ = if (qArr != null && qArr.length() > 0) qArr.optJSONObject(0) else null
                        firstQ?.optString("question", "")?.trim() ?: ""
                    }
                    .ifEmpty { "Agent question waiting for response" }
                AcpNotificationEvent.QuestionRequired(
                    requestId = requestId,
                    sessionId = sessionId,
                    prompt = prompt,
                )
            }

            "question_resolved" -> {
                val requestId = root.optString("requestId", "").trim()
                if (requestId.isEmpty()) null else AcpNotificationEvent.QuestionResolved(requestId)
            }

            "turn_done" -> {
                val sessionId = root.optString("sessionId", "").trim()
                if (sessionId.isEmpty()) return null
                val title = root.optString("title", "").trim().ifEmpty { "Conversation" }
                AcpNotificationEvent.TurnCompleted(sessionId = sessionId, title = title)
            }

            "turn_error" -> {
                val sessionId = root.optString("sessionId", "").trim()
                val error = root.optString("error", "").trim().ifEmpty { "Agent turn failed" }
                val title = root.optString("title", "").trim().ifEmpty { "Conversation" }
                AcpNotificationEvent.TurnFailed(sessionId = sessionId, title = title, error = error)
            }

            else -> null
        }
    }
}
