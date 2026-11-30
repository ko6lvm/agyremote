package org.ko6lvm.agyremote.shared.model

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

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
data class WorkspaceEntry(
    val path: String = "",
    val displayPath: String = "",
    val name: String = "",
    val isGitRepo: Boolean = false,
)

@Serializable
data class SessionSummary(
    val sessionId: String = "",
    val title: String = "",
    val customTitle: String? = null,
    val hasCustomTitle: Boolean = false,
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
    val canDelete: Boolean = false,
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
    val workspaces: List<WorkspaceEntry> = emptyList(),
    val projects: List<ProjectInfo> = emptyList(),
    val skillCommands: List<SlashCommandItem> = emptyList(),
    val sessions: List<SessionSummary> = emptyList(),
)

@Serializable
data class SessionsListResponse(
    val sessions: List<SessionSummary> = emptyList(),
    val projects: List<ProjectInfo> = emptyList(),
)

@Serializable
data class ConfigOptionChoice(
    val value: String = "",
    val name: String = "",
    val description: String = "",
    val group: String = "",
)

@Serializable
data class ConfigOption(
    val id: String = "",
    val category: String = "",
    val name: String = "",
    val currentValue: String = "",
    val options: List<ConfigOptionChoice> = emptyList(),
)

@Serializable
data class OrchestratorSpec(
    val model: String = "",
    val effort: String? = null,
)

@Serializable
data class ModelState(
    val mode: String = "single",
    val model: String = "",
    val effort: String? = null,
    val phase: String = "plan",
    val planner: OrchestratorSpec? = null,
    val executor: OrchestratorSpec? = null,
    val presetId: String? = null,
)

@Serializable
data class ProviderCatalogModel(
    val id: String = "",
    val value: String = "",
    val name: String = "",
    val provider: String = "",
    val group: String = "",
    val free: Boolean = false,
    val efforts: List<String> = emptyList(),
) {
    val effectiveId: String get() = value.ifBlank { id }
    val effectiveLabel: String get() = name.ifBlank { effectiveId }
}

@Serializable
data class ProviderCatalogResponse(
    val provider: String = "",
    val connected: Boolean = false,
    val configOptions: List<ConfigOption> = emptyList(),
    val models: List<ProviderCatalogModel> = emptyList(),
    val recentModels: List<String> = emptyList(),
)

@Serializable
data class DiffLine(
    val kind: String = "ctx",
    val oldLn: JsonPrimitive? = null,
    val newLn: JsonPrimitive? = null,
    val sig: String = " ",
    val text: String = "",
) {
    val oldLineStr: String get() = oldLn?.content?.takeIf { it.isNotBlank() } ?: ""
    val newLineStr: String get() = newLn?.content?.takeIf { it.isNotBlank() } ?: ""
}

@Serializable
data class ChecklistStep(
    val title: String = "",
    val status: String = "pending",
)

@Serializable
data class LiveChecklist(
    val title: String = "Current Turn Plan",
    val expanded: Boolean = true,
    val steps: List<ChecklistStep> = emptyList(),
)

@Serializable
data class QuestionBlockItem(
    val id: String = "",
    val prompt: String = "",
    val question: String = "",
    val multiSelect: Boolean = false,
    val options: List<String> = emptyList(),
    val resolved: Boolean = false,
    val answerText: String = "",
    val fieldName: String = "",
    val otherFieldName: String = "",
    val otherPlaceholder: String = "",
    val fieldType: String = "single",
) {
    val displayPrompt: String get() = prompt.ifBlank { question }
}

@Serializable
data class NormalizedBlock(
    val id: String = "",
    val toolCallId: String = "",
    val type: String = "prose",
    val markdown: String = "",
    val text: String = "",
    val title: String = "",
    val status: String = "",
    val name: String = "",
    val detail: String = "",
    val stat: String = "",
    val command: String = "",
    val output: String = "",
    val file: String = "",
    val path: String = "",
    val range: String = "",
    val diff: String = "",
    val addCount: Int = 0,
    val delCount: Int = 0,
    val lines: List<DiffLine> = emptyList(),
    val action: String = "",
    val duration: String = "",
    val body: String = "",
    val fromProvider: String = "",
    val toProvider: String = "",
    val fromModelLabel: String = "",
    val toModelLabel: String = "",
    val mode: String = "",
    val estTokens: Int = 0,
    val actualTokens: Int? = null,
    val estCostUsd: Double? = null,
    val actualCostUsd: Double? = null,
    val reusedSession: Boolean = false,
    val manual: Boolean = true,
    val oldTokens: Int = 0,
    val newTokens: Int = 0,
    val summaryTokens: Int = 0,
    val steps: List<ChecklistStep> = emptyList(),
    val prompt: String = "",
    val options: List<String> = emptyList(),
    val questions: List<QuestionBlockItem> = emptyList(),
    val resolved: Boolean = false,
    val answerText: String = "",
    val answers: List<String> = emptyList(),
    val items: List<JsonElement> = emptyList(),
) {
    val proseContent: String get() = markdown.ifBlank { text }
}

@Serializable
data class MessageChip(
    val kind: String = "mention",
    val label: String = "",
)

@Serializable
data class TurnMessage(
    val id: String = "",
    val role: String = "assistant",
    val text: String = "",
    val timestamp: String = "",
    val model: String = "",
    val modelLabel: String = "",
    val effort: String = "",
    val provider: String = "",
    val durationMs: Long? = null,
    val attachments: List<String> = emptyList(),
    val chips: List<MessageChip> = emptyList(),
    val blocks: List<NormalizedBlock> = emptyList(),
    // Top-level compaction message fields (disk transcripts sometimes emit role="compaction")
    val manual: Boolean = true,
    val oldTokens: Int = 0,
    val newTokens: Int = 0,
    val summaryTokens: Int = 0,
    // Top-level provider_switch message fields (stitched threads)
    val fromProvider: String = "",
    val toProvider: String = "",
    val fromModelLabel: String = "",
    val toModelLabel: String = "",
    val reusedSession: Boolean = false,
    val handoff: JsonObject? = null,
)

@Serializable
data class UsageSnapshot(
    val used: Long = 0L,
    val size: Long = 1048576L,
)

@Serializable
data class QueuedMessage(
    val id: String = "",
    val text: String = "",
    val attachmentCount: Int = 0,
    val displayAttachments: List<String> = emptyList(),
    val createdAt: Long = 0L,
)

@Serializable
data class SessionHistoryResponse(
    val sessionId: String = "",
    val cwd: String = "",
    val title: String = "",
    val provider: String = "agy",
    val source: String = "",
    val busy: Boolean = false,
    val busyStartedAt: Long? = null,
    val hasMore: Boolean = false,
    val totalMessages: Int = 0,
    val totalTurns: Int? = null,
    val remainingTurns: Int? = null,
    val startIndex: Int = 0,
    val endIndex: Int = 0,
    val nextBefore: Int? = null,
    val awaitingProceed: Boolean = false,
    val modelState: ModelState? = null,
    val configOptions: List<ConfigOption> = emptyList(),
    val availableCommands: List<SlashCommandItem> = emptyList(),
    val usage: UsageSnapshot? = null,
    val liveChecklist: LiveChecklist? = null,
    val pendingPermissions: List<PendingPermission> = emptyList(),
    val pendingQuestions: List<PendingQuestion> = emptyList(),
    val queuedMessages: List<QueuedMessage> = emptyList(),
    val messages: List<TurnMessage> = emptyList(),
)

@Serializable
data class PromptAttachment(
    val type: String = "file",
    val name: String,
    val mimeType: String = "application/octet-stream",
    val data: String, // base64 encoded
    val size: Int = 0,
)

@Serializable
data class PendingSwitchPayload(
    val targetProvider: String,
    val targetModel: String? = null,
    val targetEffort: String? = null,
    val toModelLabel: String? = null,
    val mode: String = "balanced",
    val cwd: String? = null,
    val artifactNames: List<String>? = null,
    val customBriefMarkdown: String? = null,
)

@Serializable
data class PromptRequest(
    val text: String,
    val provider: String? = null,
    val cwd: String? = null,
    val attachments: List<PromptAttachment> = emptyList(),
    val queueIfBusy: Boolean = false,
    val pendingSwitch: PendingSwitchPayload? = null,
)

@Serializable
data class CreateSessionRequest(
    val provider: String = "agy",
    val cwd: String = "",
    val model: String? = null,
    val effort: String? = null,
)

@Serializable
data class CreateSessionResponse(
    val sessionId: String = "",
    val cwd: String = "",
    val provider: String = "agy",
    val title: String = "",
    val configOptions: List<ConfigOption> = emptyList(),
    val modelState: ModelState? = null,
)

@Serializable
data class SessionMetaPatchRequest(
    val title: String? = null,
    val archived: Boolean? = null,
)

@Serializable
data class SetConfigOptionRequest(
    val configId: String,
    val value: String,
    val provider: String? = null,
    val cwd: String? = null,
)

@Serializable
data class HandoffPreviewRequest(
    val fromProvider: String? = null,
    val targetProvider: String,
    val targetModel: String? = null,
    val targetEffort: String? = null,
    val toModelLabel: String? = null,
    val mode: String = "balanced",
    val cwd: String? = null,
    val artifactNames: List<String>? = null,
)

@Serializable
data class HandoffArtifact(
    val name: String = "",
    val sizeBytes: Int = 0,
    val defaultSelected: Boolean = false,
)

@Serializable
data class HandoffStats(
    val estTokens: Int = 0,
    val charCount: Int = 0,
    val includedTurns: Int = 0,
)

@Serializable
data class HandoffCostEstimate(
    val estCostUsd: Double? = null,
    val costKind: String = "pending_live",
    val label: String = "",
)

@Serializable
data class HandoffPreviewResponse(
    val markdown: String = "",
    val stats: HandoffStats? = null,
    val costEstimate: HandoffCostEstimate? = null,
    val artifacts: List<HandoffArtifact> = emptyList(),
    val selectedArtifactNames: List<String> = emptyList(),
    val fromProvider: String = "agy",
    val fromModelLabel: String = "",
    val toProvider: String = "opencode",
    val toModelLabel: String = "",
    val cwd: String = "",
    val willReuseSession: Boolean = false,
    val isDelta: Boolean = false,
    val needsWorkspacePick: Boolean = false,
)

@Serializable
data class PermissionOption(
    val optionId: String = "",
    val name: String = "",
    val kind: String = "",
)

@Serializable
data class PendingPermission(
    val requestId: String = "",
    val sessionId: String = "",
    val toolCallId: String = "",
    val title: String = "",
    val command: String = "",
    val description: String = "",
    val toolName: String = "",
    val kind: String = "",
    val options: List<PermissionOption> = emptyList(),
)

@Serializable
data class PermissionDecisionRequest(
    val optionId: String? = null,
    val cancelled: Boolean = false,
)

@Serializable
data class PendingQuestion(
    val requestId: String = "",
    val sessionId: String = "",
    val toolCallId: String = "",
    val isElicitation: Boolean = false,
    val message: String = "",
    val questions: List<QuestionBlockItem> = emptyList(),
)

@Serializable
data class QuestionDecisionRequest(
    val action: String = "accept",
    val content: Map<String, JsonElement>? = null,
    val answers: List<String> = emptyList(),
    val cancelled: Boolean = false,
)

@Serializable
data class SessionMetaUpdate(
    val customTitle: String? = null,
    val archived: Boolean? = null,
)

@Serializable
data class WsEnvelope(
    val type: String = "",
    val sessionId: String? = null,
    val activeSessionId: String? = null,
    val provider: String? = null,
    val activeProvider: String? = null,
    val busy: Boolean? = null,
    val busyStartedAt: Long? = null,
    val awaitingProceed: Boolean? = null,
    val error: String? = null,
    val requestId: String? = null,
    val server: ServerInfo? = null,
    val status: AcpStatus? = null,
    val acp: AcpStatus? = null,
    val tailMessage: TurnMessage? = null,
    val message: TurnMessage? = null,
    val messages: List<TurnMessage>? = null,
    val page: SessionHistoryResponse? = null,
    val banner: TurnMessage? = null,
    val request: JsonObject? = null,
    val options: List<PermissionOption>? = null,
    val title: String? = null,
    val description: String? = null,
    val toolName: String? = null,
    val configOptions: List<ConfigOption>? = null,
    val availableCommands: List<SlashCommandItem>? = null,
    val modelState: ModelState? = null,
    val usage: UsageSnapshot? = null,
    val liveChecklist: LiveChecklist? = null,
    val queuedMessages: List<QueuedMessage>? = null,
    val meta: SessionMetaUpdate? = null,
    val swarm: SwarmStateResponse? = null,
    val raw: JsonObject? = null,
)
