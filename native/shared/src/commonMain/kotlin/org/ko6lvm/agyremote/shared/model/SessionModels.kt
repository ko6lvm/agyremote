package org.ko6lvm.agyremote.shared.model

import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.descriptors.buildClassSerialDescriptor
import kotlinx.serialization.descriptors.element
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonEncoder
import kotlinx.serialization.json.JsonNames
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.JsonTransformingSerializer
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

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
    val cwdExists: Boolean = true,
    val isTemp: Boolean = false,
    val workspacePaths: List<String> = emptyList(),
    val count: Int = 0,
    val unassigned: Boolean = false,
    val folderless: Boolean = false,
    val nodeId: String? = null,
    val nodeLabel: String? = null,
    val nodeOnline: Boolean = true,
    val hidden: Boolean = false,
    val mergedIntoId: String? = null,
    val deletedOnDiskAt: String? = null,
)

@Serializable
data class WorkspaceEntry(
    val path: String = "",
    val label: String = "",
    val displayPath: String = "",
    val name: String = "",
    val isGitRepo: Boolean = false,
    val nodeId: String? = null,
    val nodeLabel: String? = null,
    val nodeOnline: Boolean = true,
) {
    val resolvedDisplayPath: String
        get() = label.ifBlank { displayPath }.ifBlank { path }

    val resolvedLabel: String
        get() = name.ifBlank {
            val raw = label.ifBlank { displayPath }.trim()
            when {
                raw == "~" -> "Home (~)"
                raw == "~/Projects" -> "Projects"
                raw.isNotBlank() -> raw.trimEnd('/', '\\').substringAfterLast('/').substringAfterLast('\\').ifBlank { raw }
                else -> path.trimEnd('/', '\\').substringAfterLast('/').substringAfterLast('\\').ifBlank { path }
            }
        }
}

data class NewChatChoice(
    val key: String,
    val label: String,
    val cwd: String,
    val displayPath: String,
    val additionalDirectories: List<String> = emptyList(),
    val nodeId: String = "local",
    val nodeLabel: String? = null,
    val nodeOnline: Boolean = true,
)

fun isEphemeralTempPath(rawPath: String): Boolean {
    val norm = rawPath.trim().replace('\\', '/').let { if (it.length > 1) it.trimEnd('/') else it }
    return norm == "/tmp" ||
        norm.startsWith("/tmp/") ||
        norm == "/private/tmp" ||
        norm.startsWith("/private/tmp/") ||
        norm == "/var/tmp" ||
        norm.startsWith("/var/tmp/") ||
        norm == "/private/var/tmp" ||
        norm.startsWith("/private/var/tmp/") ||
        norm.contains("/appdata/local/temp", ignoreCase = true)
}

fun buildNewChatChoices(
    projects: List<ProjectInfo>,
    workspaces: List<WorkspaceEntry>,
): List<NewChatChoice> {
    val out = mutableListOf<NewChatChoice>()
    val seenKeys = mutableSetOf<String>()
    val coveredPaths = mutableSetOf<String>()

    fun normNode(nid: String?): String = nid?.takeIf { it.isNotBlank() } ?: "local"
    fun trimTrailingSep(raw: String): String =
        raw.trim().let { if (it.length > 1) it.trimEnd('/', '\\') else it }
    fun pathKey(nid: String, raw: String): String =
        "$nid\u0000${trimTrailingSep(raw).replace('\\', '/').lowercase()}"

    for (p in projects) {
        if (p.hidden) continue
        val nid = normNode(p.nodeId)
        val normCwd = trimTrailingSep(p.cwd)
        if (normCwd.isBlank() || p.key == "__unassigned__") continue
        if (!p.cwdExists || p.isTemp) continue
        if (p.id.isBlank() && isEphemeralTempPath(normCwd)) continue
        val rawKey = p.key.ifBlank { normCwd }
        val key = "$nid:$rawKey"
        if (!seenKeys.add(key)) continue

        val wsPaths = if (p.id.isNotBlank() && p.workspacePaths.isNotEmpty()) {
            p.workspacePaths.mapNotNull { raw ->
                val n = trimTrailingSep(raw)
                n.takeIf { it.isNotBlank() && !isEphemeralTempPath(it) }
            }.distinct().ifEmpty { listOf(normCwd) }
        } else {
            listOf(normCwd)
        }
        val extra = wsPaths.drop(1)
        val extraSuffix = if (extra.isNotEmpty()) " +${extra.size} more" else ""
        out.add(
            NewChatChoice(
                key = p.key.ifBlank { key },
                label = p.name.ifBlank { normCwd.substringAfterLast('/').substringAfterLast('\\').ifBlank { normCwd } },
                cwd = normCwd,
                displayPath = normCwd + extraSuffix,
                additionalDirectories = extra,
                nodeId = nid,
                nodeLabel = p.nodeLabel,
                nodeOnline = p.nodeOnline,
            ),
        )
        coveredPaths.add(pathKey(nid, normCwd))
        if (p.id.isNotBlank()) {
            wsPaths.forEach { coveredPaths.add(pathKey(nid, it)) }
        }
    }

    for (w in workspaces) {
        val nid = normNode(w.nodeId)
        val normPath = trimTrailingSep(w.path)
        if (normPath.isBlank() || isEphemeralTempPath(normPath)) continue
        if (!coveredPaths.add(pathKey(nid, normPath))) continue
        val key = "ws:$nid:$normPath"
        if (!seenKeys.add(key)) continue
        out.add(
            NewChatChoice(
                key = key,
                label = w.resolvedLabel,
                cwd = normPath,
                displayPath = w.resolvedDisplayPath,
                nodeId = nid,
                nodeLabel = w.nodeLabel,
                nodeOnline = w.nodeOnline,
            ),
        )
    }

    return out
}

fun isGenericSessionTitle(title: String?): Boolean {
    val clean = title?.trim()?.lowercase().orEmpty()
    return clean.isEmpty() ||
        clean == "new conversation" ||
        clean == "conversation" ||
        clean == "untitled" ||
        clean == "untitled conversation" ||
        clean == "untitled chat" ||
        clean == "new chat" ||
        clean == "loading..."
}

@Serializable
data class SessionSummary(
    val sessionId: String = "",
    val activeSessionId: String? = null,
    val title: String = "",
    val customTitle: String? = null,
    val hasCustomTitle: Boolean = false,
    val cwd: String = "",
    val updatedAt: String = "",
    val provider: String = "agy",
    val archived: Boolean = false,
    val busy: Boolean = false,
    val busyStartedAt: Long? = null,
    val projectId: String = "",
    val projectKey: String = "",
    val projectName: String = "",
    val projectCwd: String = "",
    val segmentCount: Int = 1,
    val canDelete: Boolean = false,
    val nodeId: String? = null,
    val nodeLabel: String? = null,
    val nodeOnline: Boolean = true,
    val offline: Boolean = false,
    val pendingPermissionCount: Int = 0,
    val pendingQuestionCount: Int = 0,
    val forkedFrom: JsonObject? = null,
) {
    val displayTitle: String
        get() = customTitle?.takeIf { it.isNotBlank() }
            ?: title.takeIf { it.isNotBlank() }
            ?: "Untitled chat"

    val displayProject: String
        get() = projectName.takeIf { it.isNotBlank() } ?: "Unassigned"

    val pendingApprovalCount: Int
        get() = pendingPermissionCount + pendingQuestionCount

    val resolvedNodeId: String
        get() = nodeId?.takeIf { it.isNotBlank() } ?: "local"
}

@Serializable
data class BootstrapResponse(
    val version: String = "",
    val server: ServerInfo? = null,
    val bindAddr: String = "",
    val acp: AcpStatus? = null,
    val providers: Map<String, JsonElement> = emptyMap(),
    val providerCatalogs: Map<String, ProviderCatalogResponse> = emptyMap(),
    val usingDefaultPassword: Boolean = false,
    val currentSessionSid: String? = null,
    val settings: ServerSettings? = null,
    val workspaces: List<WorkspaceEntry> = emptyList(),
    val projects: List<ProjectInfo> = emptyList(),
    val skillCommands: List<SlashCommandItem> = emptyList(),
    val sessions: List<SessionSummary> = emptyList(),
    val localNodeLabel: String? = null,
    val nodes: List<PairedNode> = emptyList(),
    val nodeDefaults: Map<String, NodeDefaultInfo> = emptyMap(),
    val skillCommandsByNode: Map<String, List<SlashCommandItem>> = emptyMap(),
)

@Serializable
data class SessionsListResponse(
    val sessions: List<SessionSummary> = emptyList(),
    val projects: List<ProjectInfo> = emptyList(),
    val localNodeLabel: String? = null,
    val nodes: List<PairedNode> = emptyList(),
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
data class OrchestratorState(
    val planner: OrchestratorSpec = OrchestratorSpec("gemini-4-neon", "high"),
    val executor: OrchestratorSpec = OrchestratorSpec("gemini-4-hydrogen", "high"),
    val phase: String = "plan",
)

/**
 * Mirrors server ModelState schema in lib/acp_bridge.js (`setSessionModelState`):
 * `{ kind: "single"|"orchestrator"|"preset", model, effort, userMode, orchestrator: { planner, executor, phase } }`.
 */
@Serializable
data class ModelState(
    val kind: String = "single",
    val model: String = "",
    val effort: String? = null,
    val userMode: String? = null,
    val orchestrator: OrchestratorState? = null,
) {
    val isOrchestrator: Boolean
        get() = kind == "orchestrator" || model == "orchestrator"

    val effectivePhase: String
        get() = orchestrator?.phase?.takeIf { it.isNotBlank() } ?: "plan"

    val effectivePlanner: OrchestratorSpec
        get() = orchestrator?.planner ?: OrchestratorSpec("gemini-4-neon", "high")

    val effectiveExecutor: OrchestratorSpec
        get() = orchestrator?.executor ?: OrchestratorSpec("gemini-4-hydrogen", "high")
}

@Serializable
data class ModelStateUpdateResponse(
    val modelState: ModelState? = null,
    val configOptions: List<ConfigOption>? = null,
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

object QuestionOptionSerializer : KSerializer<QuestionOption> {
    override val descriptor: SerialDescriptor = buildClassSerialDescriptor("QuestionOption") {
        element<String>("value", isOptional = true)
        element<String>("label", isOptional = true)
    }

    override fun deserialize(decoder: Decoder): QuestionOption {
        val jsonDecoder = decoder as? JsonDecoder
            ?: return QuestionOption(value = decoder.decodeString(), label = decoder.decodeString())
        return when (val el = jsonDecoder.decodeJsonElement()) {
            is JsonPrimitive -> {
                val str = el.contentOrNull.orEmpty()
                QuestionOption(value = str, label = str)
            }
            is JsonObject -> {
                val value = (el["value"] ?: el["const"] ?: el["title"] ?: el["label"])
                    ?.jsonPrimitive?.contentOrNull.orEmpty()
                val label = (el["label"] ?: el["title"] ?: el["value"] ?: el["const"])
                    ?.jsonPrimitive?.contentOrNull.orEmpty()
                QuestionOption(value = value, label = label.ifBlank { value })
            }
            else -> QuestionOption()
        }
    }

    override fun serialize(encoder: Encoder, value: QuestionOption) {
        val jsonEncoder = encoder as? JsonEncoder
        if (jsonEncoder != null) {
            jsonEncoder.encodeJsonElement(
                buildJsonObject {
                    put("value", value.value)
                    put("label", value.label.ifBlank { value.value })
                },
            )
        } else {
            encoder.encodeString(value.value)
        }
    }
}

@Serializable(with = QuestionOptionSerializer::class)
data class QuestionOption(
    val value: String = "",
    val label: String = "",
) {
    val displayLabel: String get() = label.ifBlank { value }
}

@Serializable
data class QuestionBlockItem(
    val id: String = "",
    val key: String = "",
    val otherKey: String? = null,
    val prompt: String = "",
    val question: String = "",
    val description: String = "",
    val multiSelect: Boolean = false,
    val options: List<QuestionOption> = emptyList(),
    val allowOther: Boolean = false,
    val otherPlaceholder: String = "",
    val required: Boolean = false,
    val fieldType: String = "single",
    val resolved: Boolean = false,
    val answerText: String = "",
    // Backward-compat aliases
    val fieldName: String = "",
    val otherFieldName: String = "",
) {
    val effectiveKey: String get() = key.ifBlank { fieldName }
    val effectiveOtherKey: String?
        get() = otherKey?.takeIf { it.isNotBlank() } ?: otherFieldName.takeIf { it.isNotBlank() }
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
    val options: List<QuestionOption> = emptyList(),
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
data class TurnMetrics(
    val ttftMs: Long? = null,
    val inputTokens: Long? = null,
    val cacheReadTokens: Long? = null,
    val outputTokens: Long? = null,
    val totalTokens: Long? = null,
    val contextTokens: Long? = null,
    val steps: Int? = null,
    val cacheHitPct: Int? = null,
    val outputTokPerSec: Int? = null,
    val estCostUsd: Double? = null,
    val costCurrency: String? = null,
    val hasToolCalls: Boolean = false,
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
    val ttftMs: Long? = null,
    val turnMetrics: TurnMetrics? = null,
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
    // Top-level fork_banner message fields
    val parentTitle: String = "",
    val parentSessionId: String = "",
    val forkMode: String = "",
    val briefMarkdown: String = "",
    val estTokens: Int = 0,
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
    val createdAt: JsonPrimitive? = null,
)

@Serializable
data class PromptSendResult(
    val ok: Boolean = false,
    val sessionId: String? = null,
    val activeSessionId: String? = null,
    val provider: String? = null,
    val userMessage: TurnMessage? = null,
    val messageCount: Int? = null,
    val busy: Boolean? = null,
    val busyStartedAt: Long? = null,
    val compacting: Boolean? = null,
    val queued: Boolean = false,
    val queuedMessages: List<QueuedMessage>? = null,
    val switched: Boolean = false,
    val reusedSession: Boolean = false,
    val banner: TurnMessage? = null,
    val configOptions: List<ConfigOption>? = null,
    val availableCommands: List<SlashCommandItem>? = null,
    val modelState: ModelState? = null,
)

object NonNullPendingPermissionListSerializer :
    JsonTransformingSerializer<List<PendingPermission>>(ListSerializer(PendingPermission.serializer())) {
    override fun transformDeserialize(element: JsonElement): JsonElement {
        if (element !is JsonArray) return JsonArray(emptyList())
        return JsonArray(element.filterNot { it is JsonNull })
    }
}

object NonNullPendingQuestionListSerializer :
    JsonTransformingSerializer<List<PendingQuestion>>(ListSerializer(PendingQuestion.serializer())) {
    override fun transformDeserialize(element: JsonElement): JsonElement {
        if (element !is JsonArray) return JsonArray(emptyList())
        return JsonArray(element.filterNot { it is JsonNull })
    }
}

@Serializable
data class SessionHistoryResponse(
    val sessionId: String = "",
    val activeSessionId: String? = null,
    val cwd: String = "",
    val title: String = "",
    val provider: String = "agy",
    val source: String = "",
    val offline: Boolean = false,
    val projectId: String = "",
    val projectName: String = "",
    val projectKey: String = "",
    val nodeId: String? = null,
    val nodeLabel: String? = null,
    val nodeOnline: Boolean = true,
    val forkedFrom: JsonObject? = null,
    val acpAttached: Boolean = false,
    val hasDiskHistory: Boolean = false,
    val segmentPrefix: String? = null,
    val busy: Boolean = false,
    val busyStartedAt: Long? = null,
    val compacting: Boolean = false,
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
    @Serializable(with = NonNullPendingPermissionListSerializer::class)
    val pendingPermissions: List<PendingPermission> = emptyList(),
    @Serializable(with = NonNullPendingQuestionListSerializer::class)
    val pendingQuestions: List<PendingQuestion> = emptyList(),
    val queuedMessages: List<QueuedMessage> = emptyList(),
    val messages: List<TurnMessage> = emptyList(),
)

/**
 * Mirrors server attachment contract in lib/acp_bridge.js (`sendPrompt`):
 * - Image: `{ kind: "image", name, mimeType, data: "<base64>" }`
 * - File:  `{ kind: "file", name, path, mimeType, text: "<utf8>" }`
 */
@Serializable
data class PromptAttachment(
    val kind: String = "file",
    val name: String,
    val mimeType: String = "application/octet-stream",
    val data: String? = null,
    val path: String? = null,
    val text: String? = null,
    val size: Int = 0,
)

/**
 * Mirrors server `pendingSwitch` contract in server.js (`POST /api/sessions/:id/prompt`):
 * `{ targetProvider, model, effort, userMode, modelState, toModelLabel, mode, cwd, artifactNames, handoffMarkdown }`.
 */
@Serializable
data class PendingSwitchPayload(
    val targetProvider: String,
    val model: String? = null,
    val effort: String? = null,
    val userMode: String? = null,
    val modelState: ModelState? = null,
    val toModelLabel: String? = null,
    val mode: String = "balanced",
    val cwd: String? = null,
    val artifactNames: List<String>? = null,
    val handoffMarkdown: String? = null,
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
    val additionalDirectories: List<String> = emptyList(),
    val model: String? = null,
    val effort: String? = null,
    val nodeId: String? = null,
)

@Serializable
data class CreateSessionResponse(
    val sessionId: String = "",
    val cwd: String = "",
    val provider: String = "agy",
    val title: String = "",
    val projectId: String = "",
    val projectName: String = "",
    val projectKey: String = "",
    val nodeId: String? = null,
    val nodeLabel: String? = null,
    val nodeOnline: Boolean = true,
    val configOptions: List<ConfigOption> = emptyList(),
    val modelState: ModelState? = null,
)

@Serializable
data class SessionMetaPatchRequest(
    val title: String? = null,
    val archived: Boolean? = null,
    val projectId: String? = null,
    val nodeId: String? = null,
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

@OptIn(ExperimentalSerializationApi::class)
@Serializable
data class HandoffArtifact(
    val name: String = "",
    @JsonNames("sizeBytes")
    val bytes: Int = 0,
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
) {
    val displayLabel: String
        get() = when {
            label.isNotBlank() -> label
            costKind == "free" -> "Free"
            estCostUsd != null && estCostUsd > 0.0 -> {
                val scaled = kotlin.math.round(estCostUsd * 10_000.0).toLong()
                val whole = scaled / 10_000L
                val frac = kotlin.math.abs(scaled % 10_000L).toString().padStart(4, '0')
                "~\$$whole.$frac est."
            }
            estCostUsd == 0.0 -> "\$0.00"
            else -> "Live rate"
        }
}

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
    val nodeId: String? = null,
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
    val nodeId: String? = null,
)

@Serializable
data class SessionMetaUpdate(
    val customTitle: String? = null,
    val archived: Boolean? = null,
    val projectOverrideId: String? = null,
)

@Serializable
data class WsEnvelope(
    val type: String = "",
    val updateKind: String? = null,
    val swarmTool: Boolean? = null,
    val sessionId: String? = null,
    val activeSessionId: String? = null,
    val provider: String? = null,
    val activeProvider: String? = null,
    val nodeId: String? = null,
    val label: String? = null,
    val online: Boolean? = null,
    val platform: String? = null,
    val appVersion: String? = null,
    val gitSha: String? = null,
    val hasInventory: Boolean? = null,
    val sessionCount: Int? = null,
    val capabilities: NodeCapabilities? = null,
    val providers: Map<String, JsonElement>? = null,
    val providerCatalogs: Map<String, ProviderCatalogResponse>? = null,
    val machineConfig: NodeMachineConfig? = null,
    val updateStatus: NodeUpdateStatus? = null,
    val usageScan: NodeUsageScanInfo? = null,
    val customizationsSummary: CustomizationsSummary? = null,
    val pendingPermissionCount: Int? = null,
    val pendingQuestionCount: Int? = null,
    val busy: Boolean? = null,
    val busyStartedAt: Long? = null,
    val compacting: Boolean? = null,
    val awaitingProceed: Boolean? = null,
    val durationMs: Long? = null,
    val ttftMs: Long? = null,
    val turnMetrics: TurnMetrics? = null,
    val stopReason: String? = null,
    val reason: String? = null,
    val rule: String? = null,
    val toolCallId: String? = null,
    val error: String? = null,
    val requestId: String? = null,
    val server: ServerInfo? = null,
    val status: AcpStatus? = null,
    val acp: AcpStatus? = null,
    val tailMessage: TurnMessage? = null,
    val message: TurnMessage? = null,
    val messages: List<TurnMessage>? = null,
    val messageCount: Int? = null,
    val messagesReconciled: Boolean? = null,
    val reconciledMessages: List<TurnMessage>? = null,
    val page: SessionHistoryResponse? = null,
    val banner: TurnMessage? = null,
    val thread: JsonObject? = null,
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
