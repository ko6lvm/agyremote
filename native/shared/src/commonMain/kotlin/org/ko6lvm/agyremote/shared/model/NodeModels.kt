package org.ko6lvm.agyremote.shared.model

import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonNames
import kotlinx.serialization.json.JsonObject

@Serializable
data class NodeCapabilities(
    val noTerminal: Boolean = false,
    val lockMachineConfig: Boolean = false,
    val terminalMux: Boolean = false,
)

@Serializable
data class NodeProviderStatus(
    val connected: Boolean = false,
    val enabled: Boolean = false,
    val detected: Boolean? = null,
    val name: String = "",
    val version: String = "",
    val error: String? = null,
    val lastError: String? = null,
)

@Serializable
data class NodeMachineConfig(
    val agyBin: String = "",
    val opencodeBin: String = "",
    val opencodeEnabled: Boolean = false,
    val opencodeDetected: Boolean = false,
    val defaultCwd: String = "",
    val sandbox: Boolean = false,
    val cliToolPermission: String? = null,
    val dangerouslySkipPermissions: Boolean = false,
    val allowNonWorkspaceAccess: Boolean = false,
)

@Serializable
data class NodeUsageScanInfo(
    val transcriptCount: Int = 0,
    val skippedTranscriptCount: Int = 0,
    val error: String? = null,
    val lastScanAt: String? = null,
)

@Serializable
data class NodeUpdateStatus(
    val state: String = "",
    val message: String? = null,
    val targetSha: String? = null,
    val updatedAt: String? = null,
)

@Serializable
data class PairedNode(
    @OptIn(ExperimentalSerializationApi::class)
    @JsonNames("id", "nodeId")
    val id: String = "",
    val label: String = "",
    val online: Boolean = false,
    val platform: String = "",
    val arch: String = "",
    val hostname: String = "",
    val appVersion: String = "",
    val gitSha: String = "",
    val hasInventory: Boolean = false,
    val sessionCount: Int = 0,
    val transcriptCount: Int = 0,
    val lastSeenAt: String? = null,
    val lastUsageSyncAt: String? = null,
    val capabilities: NodeCapabilities = NodeCapabilities(),
    val providers: Map<String, NodeProviderStatus> = emptyMap(),
    val machineConfig: NodeMachineConfig? = null,
    val usageScan: NodeUsageScanInfo? = null,
    val updateStatus: NodeUpdateStatus? = null,
    val customizationsStatus: JsonObject? = null,
)

/**
 * Returns true if [appVersion] parses cleanly as semver < 0.3.22 (Milestone 2).
 */
fun isSpokeBelowM2(appVersion: String?): Boolean {
    val clean = appVersion?.trim()?.removePrefix("v")?.substringBefore('-')?.substringBefore('+') ?: return false
    if (clean.isEmpty()) return false
    val parts = clean.split('.')
    if (parts.size < 2) return false
    val major = parts[0].toIntOrNull() ?: return false
    val minor = parts[1].toIntOrNull() ?: return false
    val patch = parts.getOrNull(2)?.toIntOrNull() ?: 0
    if (major != 0) return major < 0
    if (minor != 3) return minor < 3
    return patch < 22
}

@Serializable
data class NodeDefaultInfo(
    val label: String = "",
    val online: Boolean = true,
    val platform: String = "",
    val defaultParentDir: String = "~/Projects",
    val pathSep: String = "/",
)

@Serializable
data class CustomizationsCounts(
    val hasGeminiMd: Boolean = false,
    val ruleFiles: Int = 0,
    val skills: Int = 0,
    val skillNames: List<String> = emptyList(),
    val files: Int = 0,
    val totalBytes: Long = 0L,
)

@Serializable
data class CustomizationsSummary(
    val enabled: Boolean = false,
    val bundleHash: String = "",
    val counts: CustomizationsCounts = CustomizationsCounts(),
    val truncated: Boolean = false,
    val skippedCount: Int = 0,
    val generatedAt: String = "",
)

@Serializable
data class NodesListResponse(
    val localLabel: String = "This Device",
    val nodes: List<PairedNode> = emptyList(),
    val customizationsSummary: CustomizationsSummary? = null,
)

@Serializable
data class CreatePairCodeRequest(
    val label: String = "",
    val nodeId: String = "",
)

@Serializable
data class PairCodeResponse(
    val code: String = "",
    val pairCode: String = "",
    val nodeId: String = "",
    val label: String = "",
    val expiresAt: String? = null,
    val command: String = "",
    val psCommand: String = "",
) {
    val resolvedCode: String get() = code.ifBlank { pairCode }
}

@Serializable
data class UpdateNodeRequest(
    val label: String? = null,
    val machineConfig: JsonObject? = null,
)

@Serializable
data class WorkspacesResponse(
    val workspaces: List<WorkspaceEntry> = emptyList(),
    val defaultParentDir: String = "~/Projects",
    val nodeDefaults: Map<String, NodeDefaultInfo> = emptyMap(),
)

@Serializable
data class FsBrowseEntry(
    val name: String = "",
    val path: String = "",
    val label: String = "",
    val hasGit: Boolean = false,
)

@Serializable
data class FsBrowseResponse(
    val currentPath: String = "",
    val displayPath: String = "",
    val parentPath: String? = null,
    val parentDisplayPath: String? = null,
    val dirs: List<FsBrowseEntry> = emptyList(),
)

@Serializable
data class ProjectRecord(
    val id: String = "",
    val nodeId: String = "local",
    val nodeLabel: String = "",
    val name: String = "",
    val workspacePaths: List<String> = emptyList(),
    val hidden: Boolean = false,
    val mergedIntoId: String? = null,
    val deletedOnDiskAt: String? = null,
)

@Serializable
data class CreateProjectRequest(
    val mode: String = "existing",
    val nodeId: String? = null,
    val path: String? = null,
    val parentDir: String? = null,
    val name: String? = null,
    val initGit: Boolean = true,
)

@Serializable
data class MergeProjectsRequest(
    val sourceIds: List<String>,
    val targetId: String,
    val targetName: String? = null,
    val sourceNodeId: String? = null,
    val targetNodeId: String? = null,
)

@Serializable
data class DeleteProjectRequest(
    val archiveChats: Boolean = true,
    val cleanConversations: Boolean = false,
)

@Serializable
data class LedgerStats(
    val totalTranscripts: Int = 0,
    val liveTranscripts: Int = 0,
    val deletedTranscripts: Int = 0,
    val monitorEvents: Int = 0,
    val totalProjects: Int = 0,
    val activeProjects: Int = 0,
    val deletedProjects: Int = 0,
    val dbBytes: Long = 0L,
)

@Serializable
data class StorageStatsResponse(
    val totalBytes: Long = 0L,
    val conversationsBytes: Long = 0L,
    val conversationCount: Int = 0,
    val brainTotalBytes: Long = 0L,
    val brainScratchBytes: Long = 0L,
    val brainLogsBytes: Long = 0L,
    val brainOtherBytes: Long = 0L,
    val projectsBytes: Long = 0L,
    val stateDbBytes: Long = 0L,
    val ledger: LedgerStats? = null,
)

@Serializable
data class StorageCleanupRequest(
    val dryRun: Boolean = true,
    val nodeId: String? = null,
    val includeScratch: Boolean? = null,
    val includeConversations: Boolean? = null,
    val scratchRetentionDays: Int? = null,
    val chatCleanRetentionDays: Int? = null,
    val protectUnarchived: Boolean? = null,
)

@Serializable
data class StorageScratchCandidate(
    val sessionId: String = "",
    val scratchPath: String = "",
    val bytes: Long = 0L,
)

@Serializable
data class StorageConversationCandidate(
    val sessionId: String = "",
    val rootSessionId: String = "",
    val provider: String = "agy",
    val bytes: Long = 0L,
)

@Serializable
data class StorageCleanupResponse(
    val dryRun: Boolean = true,
    val scratchCandidates: List<StorageScratchCandidate> = emptyList(),
    val agyCandidates: List<StorageConversationCandidate> = emptyList(),
    val opencodeCandidates: List<StorageConversationCandidate> = emptyList(),
    val removedScratch: List<StorageScratchCandidate> = emptyList(),
    val freedScratchBytes: Long = 0L,
    val deletedAgy: List<String> = emptyList(),
    val deletedOpencode: List<String> = emptyList(),
    val totalFreedBytes: Long = 0L,
)

@Serializable
data class StorageCompactRequest(
    val dryRun: Boolean = true,
    val deleteBackups: Boolean = false,
    val nodeId: String? = null,
)

@Serializable
data class StorageCompactResponse(
    val ok: Boolean = false,
    val dryRun: Boolean = true,
    val deleteBackups: Boolean = false,
    val bin: String = "",
    val stdout: String = "",
    val stderr: String = "",
)
