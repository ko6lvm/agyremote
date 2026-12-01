package org.ko6lvm.agyremote.shared.net

import io.ktor.client.HttpClient
import io.ktor.client.call.body
import io.ktor.client.plugins.contentnegotiation.ContentNegotiation
import io.ktor.client.plugins.websocket.WebSockets
import io.ktor.client.request.HttpRequestBuilder
import io.ktor.client.request.delete
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.request.parameter
import io.ktor.client.request.patch
import io.ktor.client.request.post
import io.ktor.client.request.put
import io.ktor.client.request.setBody
import io.ktor.client.statement.HttpResponse
import io.ktor.client.statement.bodyAsText
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.contentType
import io.ktor.http.encodeURLPathPart
import io.ktor.http.isSuccess
import io.ktor.serialization.kotlinx.json.json
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import org.ko6lvm.agyremote.shared.createPlatformHttpClient
import org.ko6lvm.agyremote.shared.model.AuthSessionsResponse
import org.ko6lvm.agyremote.shared.model.BootstrapResponse
import org.ko6lvm.agyremote.shared.model.BrowserListenersResponse
import org.ko6lvm.agyremote.shared.model.CreateSessionRequest
import org.ko6lvm.agyremote.shared.model.CreateSessionResponse
import org.ko6lvm.agyremote.shared.model.EnvironmentResponse
import org.ko6lvm.agyremote.shared.model.FileTreeResponse
import org.ko6lvm.agyremote.shared.model.GitChangesResponse
import org.ko6lvm.agyremote.shared.model.HandoffPreviewRequest
import org.ko6lvm.agyremote.shared.model.HandoffPreviewResponse
import org.ko6lvm.agyremote.shared.model.HealthResponse
import org.ko6lvm.agyremote.shared.model.LoginRequest
import org.ko6lvm.agyremote.shared.model.LoginResponse
import org.ko6lvm.agyremote.shared.model.ModelState
import org.ko6lvm.agyremote.shared.model.ModelStateUpdateResponse
import org.ko6lvm.agyremote.shared.model.PendingSwitchPayload
import org.ko6lvm.agyremote.shared.model.PermissionDecisionRequest
import org.ko6lvm.agyremote.shared.model.PromptAttachment
import org.ko6lvm.agyremote.shared.model.PromptRequest
import org.ko6lvm.agyremote.shared.model.ProviderCatalogResponse
import org.ko6lvm.agyremote.shared.model.QuestionDecisionRequest
import org.ko6lvm.agyremote.shared.model.QuotaResponse
import org.ko6lvm.agyremote.shared.model.RefreshResponse
import org.ko6lvm.agyremote.shared.model.SessionHistoryResponse
import org.ko6lvm.agyremote.shared.model.SessionMetaPatchRequest
import org.ko6lvm.agyremote.shared.model.SessionsListResponse
import org.ko6lvm.agyremote.shared.model.SetConfigOptionRequest
import org.ko6lvm.agyremote.shared.model.SwarmStateResponse
import org.ko6lvm.agyremote.shared.model.UrlNormalizer
import org.ko6lvm.agyremote.shared.model.CreateWorkspaceRequest
import org.ko6lvm.agyremote.shared.model.CreateWorkspaceResponse
import org.ko6lvm.agyremote.shared.model.PasswordRotateRequest
import org.ko6lvm.agyremote.shared.model.PasswordRotateResponse
import org.ko6lvm.agyremote.shared.model.ServerSettings
import org.ko6lvm.agyremote.shared.model.UsageChatDetailResponse
import org.ko6lvm.agyremote.shared.model.UsageOverviewResponse
import org.ko6lvm.agyremote.shared.model.UsageQuotaConfig
import org.ko6lvm.agyremote.shared.model.UsageResponse
import org.ko6lvm.agyremote.shared.model.WorkspaceFileResponse
import org.ko6lvm.agyremote.shared.platformUserAgent

class AgyApiException(
    val statusCode: Int,
    override val message: String,
) : Exception(message)

val AgyJson: Json = Json {
    ignoreUnknownKeys = true
    isLenient = true
    coerceInputValues = true
    encodeDefaults = true
    explicitNulls = false
}

class AgyApiClient(
    baseUrl: String,
    var bearerToken: String = "",
    var extraHeaders: Map<String, String> = emptyMap(),
    private val httpClient: HttpClient = createDefaultClient(),
) {
    val baseUrl: String = UrlNormalizer.normalizeBaseUrl(baseUrl)

    companion object {
        fun createDefaultClient(): HttpClient = createPlatformHttpClient {
            install(ContentNegotiation) {
                json(AgyJson)
            }
            install(WebSockets)
        }
    }

    private fun HttpRequestBuilder.applyCommonHeaders(authenticated: Boolean = true) {
        header(HttpHeaders.UserAgent, platformUserAgent())
        for ((k, v) in extraHeaders) {
            if (k.isNotBlank() && v.isNotBlank()) header(k, v)
        }
        if (authenticated && bearerToken.isNotBlank()) {
            header(HttpHeaders.Authorization, "Bearer $bearerToken")
        }
    }

    private suspend inline fun <reified T> decodeOrThrow(response: HttpResponse): T {
        if (!response.status.isSuccess()) {
            val raw = runCatching { response.bodyAsText() }.getOrDefault("")
            val parsedMsg = runCatching {
                AgyJson.decodeFromString<JsonObject>(raw)["error"]?.jsonPrimitive?.content
            }.getOrNull()
            throw AgyApiException(
                statusCode = response.status.value,
                message = parsedMsg ?: "HTTP ${response.status.value}: ${response.status.description}",
            )
        }
        return response.body()
    }

    suspend fun health(): HealthResponse {
        val resp = httpClient.get("$baseUrl/api/health") {
            applyCommonHeaders(authenticated = false)
        }
        return decodeOrThrow(resp)
    }

    suspend fun login(password: String, deviceName: String): LoginResponse {
        val resp = httpClient.post("$baseUrl/api/login") {
            applyCommonHeaders(authenticated = false)
            contentType(ContentType.Application.Json)
            setBody(LoginRequest(password = password, returnToken = true, deviceName = deviceName))
        }
        val parsed: LoginResponse = decodeOrThrow(resp)
        if (parsed.token.isNotBlank()) {
            bearerToken = parsed.token
        }
        return parsed
    }

    suspend fun refreshToken(): RefreshResponse {
        val resp = httpClient.post("$baseUrl/api/auth/refresh") {
            applyCommonHeaders(authenticated = true)
        }
        val parsed: RefreshResponse = decodeOrThrow(resp)
        if (parsed.token.isNotBlank()) {
            bearerToken = parsed.token
        }
        return parsed
    }

    suspend fun logout() {
        runCatching {
            httpClient.post("$baseUrl/api/logout") {
                applyCommonHeaders(authenticated = true)
            }
        }
        bearerToken = ""
    }

    suspend fun listAuthSessions(): AuthSessionsResponse {
        val resp = httpClient.get("$baseUrl/api/auth/sessions") {
            applyCommonHeaders(authenticated = true)
        }
        return decodeOrThrow(resp)
    }

    suspend fun revokeAuthSession(sid: String) {
        val resp = httpClient.delete("$baseUrl/api/auth/sessions/${sid.encodeURLPathPart()}") {
            applyCommonHeaders(authenticated = true)
        }
        if (!resp.status.isSuccess()) {
            throw AgyApiException(resp.status.value, "Failed to revoke session")
        }
    }

    suspend fun bootstrap(): BootstrapResponse {
        val resp = httpClient.get("$baseUrl/api/bootstrap") {
            applyCommonHeaders(authenticated = true)
        }
        return decodeOrThrow(resp)
    }

    suspend fun listSessions(): SessionsListResponse {
        val resp = httpClient.get("$baseUrl/api/sessions") {
            applyCommonHeaders(authenticated = true)
        }
        return decodeOrThrow(resp)
    }

    suspend fun getHistory(
        sessionId: String,
        provider: String? = null,
        cwd: String? = null,
        limit: Int = 20,
        before: Int? = null,
    ): SessionHistoryResponse {
        val resp = httpClient.get("$baseUrl/api/sessions/${sessionId.encodeURLPathPart()}/history") {
            applyCommonHeaders(authenticated = true)
            parameter("limit", limit)
            if (!provider.isNullOrBlank()) parameter("provider", provider)
            if (cwd != null) parameter("cwd", cwd)
            if (before != null) parameter("before", before)
        }
        return decodeOrThrow(resp)
    }

    suspend fun createSession(
        provider: String = "agy",
        cwd: String = "",
        additionalDirectories: List<String> = emptyList(),
        model: String? = null,
        effort: String? = null,
    ): CreateSessionResponse {
        val resp = httpClient.post("$baseUrl/api/sessions") {
            applyCommonHeaders(authenticated = true)
            contentType(ContentType.Application.Json)
            setBody(
                CreateSessionRequest(
                    provider = provider,
                    cwd = cwd,
                    additionalDirectories = additionalDirectories,
                    model = model,
                    effort = effort,
                ),
            )
        }
        return decodeOrThrow(resp)
    }

    suspend fun patchSessionMeta(
        sessionId: String,
        title: String? = null,
        archived: Boolean? = null,
    ): JsonObject {
        val resp = httpClient.patch("$baseUrl/api/sessions/${sessionId.encodeURLPathPart()}/meta") {
            applyCommonHeaders(authenticated = true)
            contentType(ContentType.Application.Json)
            setBody(SessionMetaPatchRequest(title = title, archived = archived))
        }
        return decodeOrThrow(resp)
    }

    suspend fun deleteSession(sessionId: String, provider: String? = null): JsonObject {
        val resp = httpClient.delete("$baseUrl/api/sessions/${sessionId.encodeURLPathPart()}") {
            applyCommonHeaders(authenticated = true)
            if (!provider.isNullOrBlank()) parameter("provider", provider)
        }
        return decodeOrThrow(resp)
    }

    suspend fun getProviderCatalog(providerId: String, cwd: String? = null): ProviderCatalogResponse {
        val resp = httpClient.get("$baseUrl/api/providers/${providerId.encodeURLPathPart()}/catalog") {
            applyCommonHeaders(authenticated = true)
            if (!cwd.isNullOrBlank()) parameter("cwd", cwd)
        }
        return decodeOrThrow(resp)
    }

    suspend fun setConfigOption(
        sessionId: String,
        configId: String,
        value: String,
        provider: String? = null,
        cwd: String? = null,
    ): JsonObject {
        val resp = httpClient.post("$baseUrl/api/sessions/${sessionId.encodeURLPathPart()}/config") {
            applyCommonHeaders(authenticated = true)
            contentType(ContentType.Application.Json)
            setBody(SetConfigOptionRequest(configId = configId, value = value, provider = provider, cwd = cwd))
        }
        return decodeOrThrow(resp)
    }

    suspend fun resumeSession(
        sessionId: String,
        cwd: String? = null,
        provider: String? = null,
        limit: Int = 20,
    ): SessionHistoryResponse {
        val resp = httpClient.post("$baseUrl/api/sessions/${sessionId.encodeURLPathPart()}/resume") {
            applyCommonHeaders(authenticated = true)
            contentType(ContentType.Application.Json)
            setBody(
                buildJsonObject {
                    if (cwd != null) put("cwd", cwd)
                    if (!provider.isNullOrBlank()) put("provider", provider)
                    put("limit", limit)
                },
            )
        }
        return decodeOrThrow(resp)
    }

    suspend fun loadSession(
        sessionId: String,
        cwd: String? = null,
        provider: String? = null,
        limit: Int = 20,
    ): SessionHistoryResponse {
        val resp = httpClient.post("$baseUrl/api/sessions/${sessionId.encodeURLPathPart()}/load") {
            applyCommonHeaders(authenticated = true)
            contentType(ContentType.Application.Json)
            setBody(
                buildJsonObject {
                    if (cwd != null) put("cwd", cwd)
                    if (!provider.isNullOrBlank()) put("provider", provider)
                    put("limit", limit)
                },
            )
        }
        return decodeOrThrow(resp)
    }

    suspend fun setModelState(
        sessionId: String,
        modelState: ModelState,
        provider: String? = null,
    ): ModelStateUpdateResponse {
        val resp = httpClient.post("$baseUrl/api/sessions/${sessionId.encodeURLPathPart()}/model-state") {
            applyCommonHeaders(authenticated = true)
            contentType(ContentType.Application.Json)
            val payload = buildJsonObject {
                put("kind", modelState.kind)
                if (modelState.model.isNotBlank()) put("model", modelState.model)
                if (!modelState.effort.isNullOrBlank()) put("effort", modelState.effort)
                if (!modelState.userMode.isNullOrBlank()) put("userMode", modelState.userMode)
                if (!provider.isNullOrBlank()) put("provider", provider)
                modelState.orchestrator?.let { orch ->
                    put(
                        "orchestrator",
                        buildJsonObject {
                            put(
                                "planner",
                                buildJsonObject {
                                    put("model", orch.planner.model)
                                    if (!orch.planner.effort.isNullOrBlank()) put("effort", orch.planner.effort)
                                },
                            )
                            put(
                                "executor",
                                buildJsonObject {
                                    put("model", orch.executor.model)
                                    if (!orch.executor.effort.isNullOrBlank()) put("effort", orch.executor.effort)
                                },
                            )
                            if (orch.phase.isNotBlank()) put("phase", orch.phase)
                        },
                    )
                }
            }
            setBody(payload)
        }
        return decodeOrThrow(resp)
    }

    suspend fun proceedWithExecutor(sessionId: String, cwd: String? = null, provider: String? = null): JsonObject {
        val resp = httpClient.post("$baseUrl/api/sessions/${sessionId.encodeURLPathPart()}/proceed") {
            applyCommonHeaders(authenticated = true)
            contentType(ContentType.Application.Json)
            setBody(buildJsonObject {
                if (!cwd.isNullOrBlank()) put("cwd", cwd)
                if (!provider.isNullOrBlank()) put("provider", provider)
            })
        }
        return decodeOrThrow(resp)
    }

    suspend fun sendPrompt(
        sessionId: String,
        text: String,
        provider: String? = null,
        cwd: String? = null,
        attachments: List<PromptAttachment> = emptyList(),
        queueIfBusy: Boolean = false,
        pendingSwitch: PendingSwitchPayload? = null,
    ): JsonObject {
        val resp = httpClient.post("$baseUrl/api/sessions/${sessionId.encodeURLPathPart()}/prompt") {
            applyCommonHeaders(authenticated = true)
            contentType(ContentType.Application.Json)
            setBody(
                PromptRequest(
                    text = text,
                    provider = provider,
                    cwd = cwd,
                    attachments = attachments,
                    queueIfBusy = queueIfBusy,
                    pendingSwitch = pendingSwitch,
                ),
            )
        }
        return decodeOrThrow(resp)
    }

    suspend fun handoffPreview(sessionId: String, req: HandoffPreviewRequest): HandoffPreviewResponse {
        val resp = httpClient.post("$baseUrl/api/sessions/${sessionId.encodeURLPathPart()}/handoff/preview") {
            applyCommonHeaders(authenticated = true)
            contentType(ContentType.Application.Json)
            setBody(req)
        }
        return decodeOrThrow(resp)
    }

    suspend fun cancelTurn(sessionId: String) {
        val resp = httpClient.post("$baseUrl/api/sessions/${sessionId.encodeURLPathPart()}/cancel") {
            applyCommonHeaders(authenticated = true)
        }
        decodeOrThrow<JsonObject>(resp)
    }

    suspend fun sendQueuedMessageNow(sessionId: String, itemId: String) {
        val resp = httpClient.post(
            "$baseUrl/api/sessions/${sessionId.encodeURLPathPart()}/queue/${itemId.encodeURLPathPart()}/send",
        ) {
            applyCommonHeaders(authenticated = true)
        }
        decodeOrThrow<JsonObject>(resp)
    }

    suspend fun removeQueuedMessage(sessionId: String, itemId: String) {
        val resp = httpClient.delete(
            "$baseUrl/api/sessions/${sessionId.encodeURLPathPart()}/queue/${itemId.encodeURLPathPart()}",
        ) {
            applyCommonHeaders(authenticated = true)
        }
        decodeOrThrow<JsonObject>(resp)
    }

    suspend fun clearQueuedMessages(sessionId: String) {
        val resp = httpClient.delete("$baseUrl/api/sessions/${sessionId.encodeURLPathPart()}/queue") {
            applyCommonHeaders(authenticated = true)
        }
        decodeOrThrow<JsonObject>(resp)
    }

    suspend fun respondPermission(requestId: String, optionId: String?, cancelled: Boolean = false) {
        val resp = httpClient.post("$baseUrl/api/permissions/${requestId.encodeURLPathPart()}") {
            applyCommonHeaders(authenticated = true)
            contentType(ContentType.Application.Json)
            setBody(PermissionDecisionRequest(optionId = optionId, cancelled = cancelled))
        }
        decodeOrThrow<JsonObject>(resp)
    }

    suspend fun respondQuestion(
        requestId: String,
        action: String = "accept",
        content: Map<String, JsonElement>? = null,
        answers: List<String> = emptyList(),
        cancelled: Boolean = false,
    ) {
        val resp = httpClient.post("$baseUrl/api/questions/${requestId.encodeURLPathPart()}") {
            applyCommonHeaders(authenticated = true)
            contentType(ContentType.Application.Json)
            setBody(
                QuestionDecisionRequest(
                    action = action,
                    content = content,
                    answers = answers,
                    cancelled = cancelled,
                ),
            )
        }
        decodeOrThrow<JsonObject>(resp)
    }

    // --- Phase 4: Workspace Inspector APIs ---

    suspend fun getEnvironment(
        sessionId: String,
        cwd: String,
        provider: String? = null,
    ): EnvironmentResponse {
        val resp = httpClient.get("$baseUrl/api/workspace/environment") {
            applyCommonHeaders(authenticated = true)
            if (sessionId.isNotBlank()) parameter("sessionId", sessionId)
            // Always send cwd explicitly (even empty string) so Unassigned/folderless chats never fall back to defaultCwd
            parameter("cwd", cwd)
            if (!provider.isNullOrBlank()) parameter("provider", provider)
        }
        return decodeOrThrow(resp)
    }

    suspend fun getQuota(refresh: Boolean = false): QuotaResponse {
        val resp = httpClient.get("$baseUrl/api/quota") {
            applyCommonHeaders(authenticated = true)
            if (refresh) parameter("refresh", "1")
        }
        return decodeOrThrow(resp)
    }

    suspend fun syncQuota(): QuotaResponse {
        val resp = httpClient.post("$baseUrl/api/quota/sync") {
            applyCommonHeaders(authenticated = true)
        }
        return decodeOrThrow(resp)
    }

    suspend fun getChanges(cwd: String): GitChangesResponse {
        val resp = httpClient.get("$baseUrl/api/workspace/changes") {
            applyCommonHeaders(authenticated = true)
            parameter("cwd", cwd)
        }
        return decodeOrThrow(resp)
    }

    suspend fun getFileTree(cwd: String, sessionId: String, relPath: String = ""): FileTreeResponse {
        val resp = httpClient.get("$baseUrl/api/workspace/tree") {
            applyCommonHeaders(authenticated = true)
            parameter("cwd", cwd)
            if (sessionId.isNotBlank()) parameter("sessionId", sessionId)
            if (relPath.isNotBlank()) parameter("path", relPath)
        }
        return decodeOrThrow(resp)
    }

    suspend fun getWorkspaceFile(
        cwd: String,
        sessionId: String,
        relPath: String,
        source: String = "workspace",
    ): WorkspaceFileResponse {
        val resp = httpClient.get("$baseUrl/api/workspace/file") {
            applyCommonHeaders(authenticated = true)
            parameter("cwd", cwd)
            if (sessionId.isNotBlank()) parameter("sessionId", sessionId)
            parameter("path", relPath)
            parameter("source", source)
        }
        return decodeOrThrow(resp)
    }

    suspend fun getSwarm(sessionId: String, provider: String? = null): SwarmStateResponse {
        val resp = httpClient.get("$baseUrl/api/sessions/${sessionId.encodeURLPathPart()}/swarm") {
            applyCommonHeaders(authenticated = true)
            if (!provider.isNullOrBlank()) parameter("provider", provider)
        }
        return decodeOrThrow(resp)
    }

    suspend fun getBrowserListeners(): BrowserListenersResponse {
        val resp = httpClient.get("$baseUrl/api/browser/listeners") {
            applyCommonHeaders(authenticated = true)
        }
        return decodeOrThrow(resp)
    }

    suspend fun createWorkspace(parentDir: String, name: String, initGit: Boolean = true): CreateWorkspaceResponse {
        val resp = httpClient.post("$baseUrl/api/workspaces") {
            applyCommonHeaders(authenticated = true)
            contentType(ContentType.Application.Json)
            setBody(CreateWorkspaceRequest(parentDir = parentDir, name = name, initGit = initGit))
        }
        return decodeOrThrow(resp)
    }

    // --- Phase 5: Usage & Quota Analytics + Settings APIs ---

    suspend fun getUsageOverview(group: String = "grouped"): UsageOverviewResponse {
        val resp = httpClient.get("$baseUrl/api/usage/overview") {
            applyCommonHeaders(authenticated = true)
            parameter("group", group)
        }
        return decodeOrThrow(resp)
    }

    suspend fun getUsage(
        since: String = "24h",
        group: String = "grouped",
        pool: String = "all",
        project: String = "all",
        query: String = "",
        sort: String = "cost",
        dir: String = "desc",
    ): UsageResponse {
        val resp = httpClient.get("$baseUrl/api/usage") {
            applyCommonHeaders(authenticated = true)
            parameter("since", since)
            parameter("group", group)
            parameter("pool", pool)
            parameter("project", project)
            if (query.isNotBlank()) parameter("q", query)
            parameter("sort", sort)
            parameter("dir", dir)
        }
        return decodeOrThrow(resp)
    }

    suspend fun getUsageChatDetail(
        cid: String,
        since: String = "24h",
        group: String = "grouped",
        pool: String = "all",
    ): UsageChatDetailResponse {
        val resp = httpClient.get("$baseUrl/api/usage/chats/${cid.encodeURLPathPart()}") {
            applyCommonHeaders(authenticated = true)
            parameter("since", since)
            parameter("group", group)
            parameter("pool", pool)
        }
        return decodeOrThrow(resp)
    }

    suspend fun exportUsageRaw(
        format: String = "csv",
        since: String = "24h",
        group: String = "grouped",
        pool: String = "all",
        project: String = "all",
        query: String = "",
    ): String {
        val resp = httpClient.get("$baseUrl/api/usage/export") {
            applyCommonHeaders(authenticated = true)
            parameter("format", format)
            parameter("since", since)
            parameter("group", group)
            parameter("pool", pool)
            parameter("project", project)
            if (query.isNotBlank()) parameter("q", query)
        }
        if (!resp.status.isSuccess()) {
            throw AgyApiException(resp.status.value, "Export failed (${resp.status.value})")
        }
        return resp.bodyAsText()
    }

    suspend fun getUsageConfig(): UsageQuotaConfig {
        val resp = httpClient.get("$baseUrl/api/usage/config") {
            applyCommonHeaders(authenticated = true)
        }
        return decodeOrThrow(resp)
    }

    suspend fun saveUsageConfig(cfg: UsageQuotaConfig): UsageQuotaConfig {
        val resp = httpClient.put("$baseUrl/api/usage/config") {
            applyCommonHeaders(authenticated = true)
            contentType(ContentType.Application.Json)
            setBody(cfg)
        }
        return decodeOrThrow(resp)
    }

    suspend fun getSettings(): ServerSettings {
        val resp = httpClient.get("$baseUrl/api/settings") {
            applyCommonHeaders(authenticated = true)
        }
        return decodeOrThrow(resp)
    }

    suspend fun saveSettings(patch: JsonObject): ServerSettings {
        val resp = httpClient.put("$baseUrl/api/settings") {
            applyCommonHeaders(authenticated = true)
            contentType(ContentType.Application.Json)
            setBody(patch)
        }
        return decodeOrThrow(resp)
    }

    suspend fun resetSettings(): ServerSettings {
        val resp = httpClient.post("$baseUrl/api/settings/reset") {
            applyCommonHeaders(authenticated = true)
        }
        return decodeOrThrow(resp)
    }

    suspend fun rotatePassword(currentPassword: String, newPassword: String): PasswordRotateResponse {
        val resp = httpClient.post("$baseUrl/api/auth/password") {
            applyCommonHeaders(authenticated = true)
            contentType(ContentType.Application.Json)
            setBody(PasswordRotateRequest(currentPassword = currentPassword, newPassword = newPassword))
        }
        val parsed: PasswordRotateResponse = decodeOrThrow(resp)
        if (parsed.token.isNotBlank()) {
            bearerToken = parsed.token
        }
        return parsed
    }

    fun close() {
        httpClient.close()
    }
}
