package org.ko6lvm.agyremote.shared.model

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

@Serializable
data class AcpStatus(
    val connected: Boolean = false,
    val version: String = "",
    val name: String = "",
    val error: String? = null,
)

@Serializable
data class ProjectInfo(
    val key: String = "",
    val id: String = "",
    val name: String = "",
    val cwd: String = "",
    val unassigned: Boolean = false,
    val folderless: Boolean = false,
)

@Serializable
data class SessionSummary(
    val sessionId: String = "",
    val title: String = "",
    val customTitle: String? = null,
    val cwd: String = "",
    val updatedAt: String = "",
    val provider: String = "agy",
    val archived: Boolean = false,
    val busy: Boolean = false,
    val busyStartedAt: Long? = null,
    val projectKey: String = "",
    val projectName: String = "",
    val projectCwd: String = "",
    val segmentCount: Int = 1,
) {
    val displayTitle: String
        get() = customTitle?.takeIf { it.isNotBlank() }
            ?: title.takeIf { it.isNotBlank() }
            ?: "Untitled chat"

    val displayProject: String
        get() = projectName.takeIf { it.isNotBlank() } ?: "Unassigned"
}

@Serializable
data class BootstrapResponse(
    val version: String = "",
    val server: ServerInfo? = null,
    val bindAddr: String = "",
    val acp: AcpStatus? = null,
    val providers: Map<String, JsonElement> = emptyMap(),
    val usingDefaultPassword: Boolean = false,
    val currentSessionSid: String? = null,
    val projects: List<ProjectInfo> = emptyList(),
    val sessions: List<SessionSummary> = emptyList(),
)

@Serializable
data class SessionsListResponse(
    val sessions: List<SessionSummary> = emptyList(),
    val projects: List<ProjectInfo> = emptyList(),
)

@Serializable
data class NormalizedBlock(
    val id: String = "",
    val type: String = "prose",
    val text: String = "",
    val title: String = "",
    val status: String = "",
    val name: String = "",
    val command: String = "",
    val output: String = "",
    val path: String = "",
    val diff: String = "",
    val action: String = "",
    val body: String = "",
    val fromProvider: String = "",
    val toProvider: String = "",
    val items: List<JsonElement> = emptyList(),
)

@Serializable
data class TurnMessage(
    val id: String = "",
    val role: String = "assistant",
    val text: String = "",
    val timestamp: String = "",
    val model: String = "",
    val effort: String = "",
    val provider: String = "",
    val durationMs: Long? = null,
    val blocks: List<NormalizedBlock> = emptyList(),
)

@Serializable
data class SessionHistoryResponse(
    val sessionId: String = "",
    val cwd: String = "",
    val provider: String = "agy",
    val busy: Boolean = false,
    val busyStartedAt: Long? = null,
    val hasMore: Boolean = false,
    val totalTurns: Int = 0,
    val messages: List<TurnMessage> = emptyList(),
)

@Serializable
data class PromptRequest(
    val text: String,
    val provider: String? = null,
    val cwd: String? = null,
)

@Serializable
data class CreateSessionRequest(
    val provider: String = "agy",
    val cwd: String = "",
)

@Serializable
data class CreateSessionResponse(
    val sessionId: String = "",
    val cwd: String = "",
    val provider: String = "agy",
)

@Serializable
data class PermissionOption(
    val optionId: String = "",
    val name: String = "",
    val kind: String = "",
)

@Serializable
data class PendingPermission(
    val requestId: String,
    val sessionId: String = "",
    val title: String = "",
    val description: String = "",
    val toolName: String = "",
    val options: List<PermissionOption> = emptyList(),
)

@Serializable
data class PermissionDecisionRequest(
    val optionId: String? = null,
    val cancelled: Boolean = false,
)

@Serializable
data class WsEnvelope(
    val type: String = "",
    val sessionId: String? = null,
    val provider: String? = null,
    val busy: Boolean? = null,
    val busyStartedAt: Long? = null,
    val error: String? = null,
    val requestId: String? = null,
    val server: ServerInfo? = null,
    val acp: AcpStatus? = null,
    val message: TurnMessage? = null,
    val messages: List<TurnMessage>? = null,
    val options: List<PermissionOption>? = null,
    val title: String? = null,
    val description: String? = null,
    val toolName: String? = null,
    val raw: JsonObject? = null,
)
