package org.ko6lvm.agyremote.shared.model

data class KnownAgyModel(
    val id: String,
    val label: String,
    val efforts: List<String>,
)

/**
 * Mirrors lib/model_state.js (MODEL_EFFORTS_MAP, getValidEffortsForModel, clampEffortForModel).
 */
object AgyModelCatalog {
    val effortOrder: List<String> = listOf("low", "medium", "high", "xhigh")

    val nativePresets: Set<String> = setOf(
        "gemini-pro-orchestrator-neon",
        "gemini-pro-orchestrator",
        "gemini-pro-orchestrator-argon",
    )

    val nativePresetItems: List<Pair<String, String>> = listOf(
        "gemini-pro-orchestrator-neon" to "Orchestrator (Neon)",
        "gemini-pro-orchestrator" to "Orchestrator (Carbon)",
        "gemini-pro-orchestrator-argon" to "Orchestrator (Argon)",
    )

    val agyModels: List<KnownAgyModel> = listOf(
        KnownAgyModel("gemini-4-neon", "Gemini 4 Neon", listOf("low", "medium", "high", "xhigh")),
        KnownAgyModel("gemini-4-carbon", "Gemini 4 Carbon", listOf("low", "medium", "high")),
        KnownAgyModel("gemini-4-hydrogen", "Gemini 4 Hydrogen", listOf("low", "medium", "high", "xhigh")),
        KnownAgyModel("claude-opus-5-5", "Claude Opus 5.5", listOf("low", "medium", "high")),
        KnownAgyModel("claude-sonnet-5-5", "Claude Sonnet 5.5", listOf("low", "medium", "high")),
    )

    private val legacyAgyModels: List<KnownAgyModel> = listOf(
        KnownAgyModel("gemini-4-argon", "Gemini 4 Argon", listOf("low", "medium", "high")),
        KnownAgyModel("gemini-3.8-flash", "Gemini 3.8 Flash", listOf("low", "medium", "high")),
        KnownAgyModel("gpt-oss-120b-medium", "GPT-OSS 120B (Medium)", emptyList()),
    )

    private val byId: Map<String, KnownAgyModel> = (legacyAgyModels + agyModels).associateBy { it.id }

    fun isPresetModelId(modelId: String): Boolean = modelId.trim() in nativePresets

    fun getValidEffortsForModel(
        modelId: String,
        catalogModels: List<ProviderCatalogModel> = emptyList(),
    ): List<String> {
        val id = modelId.trim()
        if (id.isBlank()) return listOf("low", "medium", "high")
        if (isPresetModelId(id)) return emptyList()

        val catHit = catalogModels.firstOrNull { it.effectiveId == id }
        if (catHit != null && catHit.efforts.isNotEmpty()) {
            return effortOrder.filter { it in catHit.efforts }
        }
        val known = byId[id]
        if (known != null) return known.efforts
        return listOf("low", "medium", "high")
    }

    fun clampEffortForModel(
        modelId: String,
        effort: String?,
        catalogModels: List<ProviderCatalogModel> = emptyList(),
    ): String? {
        val valid = getValidEffortsForModel(modelId, catalogModels)
        if (valid.isEmpty()) return null
        val norm = when (effort?.trim()?.lowercase()) {
            "low" -> "low"
            "medium" -> "medium"
            "high" -> "high"
            "xhigh", "extra", "max" -> "xhigh"
            else -> ""
        }
        if (norm in valid) return norm
        if (norm == "xhigh" && "high" in valid) return "high"
        return if ("high" in valid) "high" else valid.first()
    }

    fun displayName(modelId: String, compact: Boolean = false): String {
        val clean = modelId.trim()
        val pretty = byId[clean]?.label ?: when (clean) {
            "gemini-pro-orchestrator-neon" -> "Orchestrator (Neon)"
            "gemini-pro-orchestrator" -> "Orchestrator (Carbon)"
            "gemini-pro-orchestrator-argon" -> "Orchestrator (Argon)"
            else -> clean.substringAfterLast('/')
        }
        return if (compact) pretty.removePrefix("Gemini ").removePrefix("Claude ") else pretty
    }
}
