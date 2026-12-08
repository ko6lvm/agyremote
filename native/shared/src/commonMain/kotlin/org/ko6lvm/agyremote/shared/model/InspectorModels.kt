package org.ko6lvm.agyremote.shared.model

import kotlinx.serialization.Serializable

@Serializable
data class ContextBreakdownSegment(
    val id: String = "",
    val label: String = "",
    val tokens: Long = 0L,
    val pct: Double = 0.0,
    val color: String = "",
)

@Serializable
data class ContextConsumer(
    val label: String = "",
    val kind: String = "",
    val tokens: Long = 0L,
)

@Serializable
data class EnvironmentContextInfo(
    val used: Long = 0L,
    val size: Long = 1048576L,
    val usedPct: Int = 0,
    val inputTokens: Long = 0L,
    val cacheReadTokens: Long = 0L,
    val uncachedInputTokens: Long = 0L,
    val totalPromptTokens: Long = 0L,
    val outputTokens: Long = 0L,
    val estCostUsd: Double = 0.0,
    val calls: Int = 0,
    val checkpoints: Int = 0,
    val freeTokens: Long = 0L,
    val breakdown: List<ContextBreakdownSegment> = emptyList(),
    val topConsumers: List<ContextConsumer> = emptyList(),
)

@Serializable
data class LoadedContextItem(
    val label: String = "",
    val kind: String = "",
    val meta: String = "",
    val filePath: String? = null,
    val source: String? = null,
)

@Serializable
data class EnvUsageSummary(
    val calls: Int = 0,
    val costUsd: Double = 0.0,
    val totalTokens: Long = 0L,
    val inputTokens: Long = 0L,
    val cacheReadTokens: Long = 0L,
    val outputTokens: Long = 0L,
)

@Serializable
data class EnvironmentResponse(
    val provider: String = "agy",
    val environment: List<List<String>> = emptyList(),
    val context: EnvironmentContextInfo? = null,
    val loaded: List<LoadedContextItem> = emptyList(),
    val usageSummary: EnvUsageSummary? = null,
    val nodeId: String? = null,
    val nodeLabel: String? = null,
    val nodeOnline: Boolean = true,
)

@Serializable
data class QuotaBucket(
    val id: String = "",
    val label: String = "",
    val pool: String = "",
    val window: String = "",
    val remainingPct: Int = 100,
    val resetTime: String? = null,
    val resetLabel: String = "",
    val burnLabel: String = "",
    val burnedUsd: Double = 0.0,
    val monitorBurnedUsd: Double = 0.0,
    val monitorCalls: Int = 0,
    val monitorS3Calls: Int = 0,
    val impliedCapUsd: Double? = null,
    val windowActive: Boolean = false,
    val windowExpired: Boolean = false,
)

@Serializable
data class QuotaResponse(
    val available: Boolean = false,
    val agyInstalled: Boolean = false,
    val stale: Boolean = false,
    val refreshing: Boolean = false,
    val fetchedAt: String? = null,
    val source: String? = null,
    val error: String? = null,
    val lastError: String? = null,
    val description: String = "",
    val calibrationPartial: Boolean = false,
    val staleNodes: List<kotlinx.serialization.json.JsonObject> = emptyList(),
    val buckets: List<QuotaBucket> = emptyList(),
)

@Serializable
data class GitChangedFile(
    val id: String = "",
    val name: String = "",
    val updated: String = "",
    val status: String = "modified",
    val addCount: Int = 0,
    val delCount: Int = 0,
    val lines: List<DiffLine> = emptyList(),
    val raw: String = "",
)

@Serializable
data class GitChangesResponse(
    val isGitRepo: Boolean = false,
    val noWorkspace: Boolean = false,
    val branch: String? = null,
    val files: List<GitChangedFile> = emptyList(),
)

@Serializable
data class FileTreeNode(
    val type: String = "file",
    val name: String = "",
    val path: String = "",
    val source: String = "workspace",
    val kind: String = "code",
    val modified: Boolean = false,
    val children: List<FileTreeNode>? = null,
)

@Serializable
data class FileTreeResponse(
    val path: String = "",
    val noWorkspace: Boolean = false,
    val nodes: List<FileTreeNode> = emptyList(),
)

@Serializable
data class WorkspaceFileResponse(
    val path: String = "",
    val source: String = "workspace",
    val external: Boolean = false,
    val kind: String = "code",
    val mimeType: String? = null,
    val size: Long = 0L,
    val binary: Boolean = false,
    val truncated: Boolean = false,
    val content: String = "",
) {
    val isImageFile: Boolean
        get() = kind == "image" || (mimeType?.startsWith("image/") == true)
}

@Serializable
data class SwarmMember(
    val name: String = "",
    val conversationId: String = "",
    val role: String = "worker",
    val modelId: String = "",
    val modelLabel: String = "",
    val workspaceMode: String = "inherit",
    val status: String = "stopped",
    val wakeMode: String = "",
    val killed: Boolean = false,
    val lastReadSeq: Int = 0,
    val unreadCount: Int = 0,
    val postCount: Int = 0,
    val lastPostSeq: Int = 0,
    val lastPostTime: String = "",
)

@Serializable
data class SwarmBoardMessage(
    val seq: Int = 0,
    val agent: String = "",
    val role: String = "worker",
    val modelLabel: String = "",
    val text: String = "",
    val time: String = "",
    val kind: String? = null,
    val mentions: List<String> = emptyList(),
)

@Serializable
data class SwarmStateResponse(
    val available: Boolean = false,
    val active: Boolean = false,
    val offline: Boolean = false,
    val nodeId: String? = null,
    val swarmId: String? = null,
    val title: String = "",
    val backend: String? = null,
    val createdAt: String? = null,
    val latestSeq: Int = 0,
    val activeCount: Int = 0,
    val workingCount: Int = 0,
    val waitingCount: Int = 0,
    val killedCount: Int = 0,
    val members: List<SwarmMember> = emptyList(),
    val messages: List<SwarmBoardMessage> = emptyList(),
)

@Serializable
data class TerminalWsEvent(
    val type: String = "",
    val cwd: String = "",
    val cols: Int = 100,
    val rows: Int = 30,
    val scrollback: String = "",
    val data: String = "",
    val exited: Boolean = false,
    val exitCode: Int? = null,
    val code: Int? = null,
    val backend: String? = null,
    val error: String? = null,
)
