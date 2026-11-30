package org.ko6lvm.agyremote.shared.model

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
data class SlashCommandItem(
    val name: String = "",
    val desc: String = "",
    val scope: String = "",
)

@Serializable
data class CreateWorkspaceRequest(
    val parentDir: String = "~/Projects",
    val name: String,
    val initGit: Boolean = true,
)

@Serializable
data class CreateWorkspaceResponse(
    val ok: Boolean = false,
    val workspace: WorkspaceEntry? = null,
    val workspaces: List<WorkspaceEntry> = emptyList(),
)

// --- Phase 5: Usage & Quota Analytics DTOs (exact snake_case matching lib/usage.js) ---

@Serializable
data class UsageSummary(
    @SerialName("chats_total") val chatsTotal: Int = 0,
    @SerialName("chats_partial") val chatsPartial: Int = 0,
    @SerialName("chats_new") val chatsNew: Int = 0,
    val calls: Int = 0,
    @SerialName("input_tokens") val inputTokens: Long = 0L,
    @SerialName("cache_read_tokens") val cacheReadTokens: Long = 0L,
    @SerialName("output_tokens") val outputTokens: Long = 0L,
    @SerialName("total_tokens") val totalTokens: Long = 0L,
    @SerialName("cache_hit_ratio") val cacheHitRatio: Double = 0.0,
    @SerialName("gemini_cost_usd") val geminiCostUsd: Double = 0.0,
    @SerialName("claude_cost_usd") val claudeCostUsd: Double = 0.0,
    @SerialName("total_cost_usd") val totalCostUsd: Double = 0.0,
    @SerialName("gemini_cost_excl_cache_usd") val geminiCostExclCacheUsd: Double = 0.0,
    @SerialName("claude_cost_excl_cache_usd") val claudeCostExclCacheUsd: Double = 0.0,
    @SerialName("total_cost_excl_cache_usd") val totalCostExclCacheUsd: Double = 0.0,
    @SerialName("gemini_tokens") val geminiTokens: Long = 0L,
    @SerialName("claude_tokens") val claudeTokens: Long = 0L,
    @SerialName("switch_count") val switchCount: Int = 0,
    @SerialName("switch_penalty_usd") val switchPenaltyUsd: Double = 0.0,
    @SerialName("rewind_count") val rewindCount: Int = 0,
    @SerialName("rewind_penalty_usd") val rewindPenaltyUsd: Double = 0.0,
)

@Serializable
data class UsageWindowKpi(
    val since: String = "",
    val calls: Int = 0,
    @SerialName("chats_total") val chatsTotal: Int = 0,
    @SerialName("total_tokens") val totalTokens: Long = 0L,
    @SerialName("gemini_cost_usd") val geminiCostUsd: Double = 0.0,
    @SerialName("claude_cost_usd") val claudeCostUsd: Double = 0.0,
    @SerialName("total_cost_usd") val totalCostUsd: Double = 0.0,
    @SerialName("total_cost_excl_cache_usd") val totalCostExclCacheUsd: Double = 0.0,
    @SerialName("cache_hit_ratio") val cacheHitRatio: Double = 0.0,
)

@Serializable
data class UsageOverviewResponse(
    val windows: Map<String, UsageWindowKpi> = emptyMap(),
)

@Serializable
data class UsageBucket(
    val index: Int = 0,
    val start: String = "",
    val end: String = "",
    val label: String = "",
    @SerialName("gemini_cost") val geminiCost: Double = 0.0,
    @SerialName("claude_cost") val claudeCost: Double = 0.0,
    @SerialName("input_tokens") val inputTokens: Long = 0L,
    @SerialName("cache_read_tokens") val cacheReadTokens: Long = 0L,
    @SerialName("output_tokens") val outputTokens: Long = 0L,
    @SerialName("total_tokens") val totalTokens: Long = 0L,
    val calls: Int = 0,
) {
    val totalCost: Double get() = geminiCost + claudeCost
}

@Serializable
data class UsageModelRow(
    val model: String = "",
    @SerialName("base_model") val baseModel: String = "",
    val effort: String = "",
    val pool: String = "",
    val calls: Int = 0,
    @SerialName("input_tokens") val inputTokens: Long = 0L,
    @SerialName("cache_read_tokens") val cacheReadTokens: Long = 0L,
    @SerialName("output_tokens") val outputTokens: Long = 0L,
    @SerialName("total_tokens") val totalTokens: Long = 0L,
    @SerialName("cost_usd") val costUsd: Double = 0.0,
)

@Serializable
data class UsageChatRow(
    val cid: String = "",
    val title: String = "",
    @SerialName("project_id") val projectId: String = "",
    @SerialName("project_name") val projectName: String = "",
    val status: String = "NEW",
    @SerialName("last_active") val lastActive: String? = null,
    @SerialName("calls_in_window") val callsInWindow: Int = 0,
    @SerialName("calls_total") val callsTotal: Int = 0,
    @SerialName("input_tokens") val inputTokens: Long = 0L,
    @SerialName("cache_read_tokens") val cacheReadTokens: Long = 0L,
    @SerialName("output_tokens") val outputTokens: Long = 0L,
    @SerialName("total_tokens") val totalTokens: Long = 0L,
    @SerialName("gemini_cost") val geminiCost: Double = 0.0,
    @SerialName("claude_cost") val claudeCost: Double = 0.0,
    @SerialName("total_cost") val totalCost: Double = 0.0,
    @SerialName("subagent_count") val subagentCount: Int = 0,
    val models: List<String> = emptyList(),
)

@Serializable
data class UsageRateCard(
    val id: String = "",
    val name: String = "",
    val pool: String = "",
    val input: Double = 0.0,
    @SerialName("cache_read") val cacheRead: Double = 0.0,
    val output: Double = 0.0,
)

@Serializable
data class UsageQuotaConfig(
    @SerialName("gemini_5h_cap_usd") val gemini5hCapUsd: Double = 10.0,
    @SerialName("gemini_weekly_cap_usd") val geminiWeeklyCapUsd: Double = 50.0,
    @SerialName("claude_weekly_cap_usd") val claudeWeeklyCapUsd: Double? = null,
    @SerialName("pricing_mode") val pricingMode: String = "auto",
)

@Serializable
data class UsageResponse(
    val summary: UsageSummary = UsageSummary(),
    val chats: List<UsageChatRow> = emptyList(),
    val models: List<UsageModelRow> = emptyList(),
    val buckets: List<UsageBucket> = emptyList(),
    @SerialName("rate_cards") val rateCards: List<UsageRateCard> = emptyList(),
)

@Serializable
data class UsageStepRow(
    val cid: String = "",
    @SerialName("is_subagent") val isSubagent: Boolean = false,
    @SerialName("agent_name") val agentName: String = "",
    @SerialName("step_index") val stepIndex: Int = 0,
    val type: String = "",
    val ts: String = "",
    val model: String = "",
    val pool: String = "",
    @SerialName("input_tokens") val inputTokens: Long = 0L,
    @SerialName("cache_read_tokens") val cacheReadTokens: Long = 0L,
    @SerialName("output_tokens") val outputTokens: Long = 0L,
    @SerialName("total_tokens") val totalTokens: Long = 0L,
    @SerialName("cost_usd") val costUsd: Double = 0.0,
    @SerialName("switched_from") val switchedFrom: String? = null,
    @SerialName("switch_penalty_usd") val switchPenaltyUsd: Double = 0.0,
    @SerialName("rewound_from_step") val rewoundFromStep: Int? = null,
    @SerialName("rewind_penalty_usd") val rewindPenaltyUsd: Double = 0.0,
)

@Serializable
data class UsageChatDetailResponse(
    val cid: String = "",
    val title: String = "",
    @SerialName("project_name") val projectName: String = "",
    val status: String = "NEW",
    @SerialName("in_window") val inWindow: UsageSummary = UsageSummary(),
    @SerialName("all_time") val allTime: UsageSummary = UsageSummary(),
    val models: List<UsageModelRow> = emptyList(),
    val steps: List<UsageStepRow> = emptyList(),
    @SerialName("steps_truncated") val stepsTruncated: Boolean = false,
)

// --- Phase 5: Settings DTOs ---

@Serializable
data class ServerSettings(
    val defaultCwd: String = "",
    val defaultCwdDisplay: String = "",
    val density: String = "comfortable",
    val expandThinking: Boolean = false,
    val enterToSend: Boolean = true,
    val defaultModel: String = "gemini-4-neon",
    val defaultEffort: String = "high",
    val defaultMode: String = "default",
    val defaultOrchestrator: OrchestratorState? = null,
    val compactThreshold: Int = 80,
    val sandbox: Boolean = false,
    val nonWorkspaceFiles: String = "ask",
    val internetPolicy: String = "allow",
    val allowlist: List<String> = emptyList(),
    val agyBin: String = "agy",
    val processPerSession: Boolean = true,
    val opencodeEnabled: Boolean = false,
    val opencodeBin: String = "opencode",
    val opencodeDefaultModel: String = "",
    val opencodeDetected: Boolean = false,
    val quotaTtl: String = "600",
    val usingDefaultPassword: Boolean = false,
    val bindAddr: String = "",
    val pricingMode: String = "auto",
    val gemini5hCapUsd: Double = 100.0,
    val geminiWeeklyCapUsd: Double = 160.0,
    val claudeWeeklyCapUsd: Double? = null,
)

@Serializable
data class PasswordRotateRequest(
    val currentPassword: String,
    val newPassword: String,
)

@Serializable
data class PasswordRotateResponse(
    val ok: Boolean = false,
    val usingDefaultPassword: Boolean = false,
    val token: String = "",
    val sid: String = "",
    val expiresAt: Long = 0L,
)
