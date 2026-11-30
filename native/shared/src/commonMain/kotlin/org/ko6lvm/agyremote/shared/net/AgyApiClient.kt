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
import io.ktor.client.request.post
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
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.ko6lvm.agyremote.shared.createPlatformHttpClient
import org.ko6lvm.agyremote.shared.model.AuthSessionsResponse
import org.ko6lvm.agyremote.shared.model.BootstrapResponse
import org.ko6lvm.agyremote.shared.model.CreateSessionRequest
import org.ko6lvm.agyremote.shared.model.CreateSessionResponse
import org.ko6lvm.agyremote.shared.model.HealthResponse
import org.ko6lvm.agyremote.shared.model.LoginRequest
import org.ko6lvm.agyremote.shared.model.LoginResponse
import org.ko6lvm.agyremote.shared.model.PermissionDecisionRequest
import org.ko6lvm.agyremote.shared.model.PromptRequest
import org.ko6lvm.agyremote.shared.model.RefreshResponse
import org.ko6lvm.agyremote.shared.model.SessionHistoryResponse
import org.ko6lvm.agyremote.shared.model.SessionsListResponse
import org.ko6lvm.agyremote.shared.model.UrlNormalizer
import org.ko6lvm.agyremote.shared.platformUserAgent

class AgyApiException(
    val statusCode: Int,
    override val message: String,
) : Exception(message)

val AgyJson: Json = Json {
    ignoreUnknownKeys = true
    isLenient = true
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
        limit: Int = 20,
        beforeTurn: Int? = null,
    ): SessionHistoryResponse {
        val resp = httpClient.get("$baseUrl/api/sessions/${sessionId.encodeURLPathPart()}/history") {
            applyCommonHeaders(authenticated = true)
            parameter("limit", limit)
            if (!provider.isNullOrBlank()) parameter("provider", provider)
            if (beforeTurn != null) parameter("beforeTurn", beforeTurn)
        }
        return decodeOrThrow(resp)
    }

    suspend fun createSession(provider: String = "agy", cwd: String = ""): CreateSessionResponse {
        val resp = httpClient.post("$baseUrl/api/sessions") {
            applyCommonHeaders(authenticated = true)
            contentType(ContentType.Application.Json)
            setBody(CreateSessionRequest(provider = provider, cwd = cwd))
        }
        return decodeOrThrow(resp)
    }

    suspend fun sendPrompt(sessionId: String, text: String, provider: String? = null, cwd: String? = null) {
        val resp = httpClient.post("$baseUrl/api/sessions/${sessionId.encodeURLPathPart()}/prompt") {
            applyCommonHeaders(authenticated = true)
            contentType(ContentType.Application.Json)
            setBody(PromptRequest(text = text, provider = provider, cwd = cwd))
        }
        decodeOrThrow<JsonObject>(resp)
    }

    suspend fun cancelTurn(sessionId: String) {
        val resp = httpClient.post("$baseUrl/api/sessions/${sessionId.encodeURLPathPart()}/cancel") {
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

    fun close() {
        httpClient.close()
    }
}
