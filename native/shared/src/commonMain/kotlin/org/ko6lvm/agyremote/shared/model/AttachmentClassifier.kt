package org.ko6lvm.agyremote.shared.model

const val MAX_ATTACHMENT_BYTES: Int = 6 * 1024 * 1024

private val RASTER_IMAGE_MIME_RE = Regex("^image/(?:png|jpeg|webp|gif)$", RegexOption.IGNORE_CASE)
private val RASTER_IMAGE_EXT_RE = Regex("\\.(?:png|jpe?g|webp|gif)$", RegexOption.IGNORE_CASE)

private val MIME_BY_EXT: Map<String, String> = mapOf(
    "log" to "text/plain",
    "txt" to "text/plain",
    "md" to "text/markdown",
    "markdown" to "text/markdown",
    "json" to "application/json",
    "jsonl" to "application/x-ndjson",
    "ndjson" to "application/x-ndjson",
    "csv" to "text/csv",
    "tsv" to "text/tab-separated-values",
    "xml" to "application/xml",
    "yaml" to "text/yaml",
    "yml" to "text/yaml",
    "toml" to "text/plain",
    "ini" to "text/plain",
    "conf" to "text/plain",
    "cfg" to "text/plain",
    "env" to "text/plain",
    "properties" to "text/plain",
    "sh" to "text/x-shellscript",
    "bash" to "text/x-shellscript",
    "zsh" to "text/x-shellscript",
    "ps1" to "text/plain",
    "py" to "text/x-python",
    "kt" to "text/plain",
    "kts" to "text/plain",
    "java" to "text/plain",
    "js" to "application/javascript",
    "mjs" to "application/javascript",
    "ts" to "text/plain",
    "tsx" to "text/plain",
    "jsx" to "text/plain",
    "html" to "text/html",
    "htm" to "text/html",
    "css" to "text/css",
    "sql" to "application/sql",
    "svg" to "image/svg+xml",
    "png" to "image/png",
    "jpg" to "image/jpeg",
    "jpeg" to "image/jpeg",
    "webp" to "image/webp",
    "gif" to "image/gif",
    "pdf" to "application/pdf",
    "zip" to "application/zip",
    "gz" to "application/gzip",
    "tgz" to "application/gzip",
)

private const val BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"

fun encodeBase64(bytes: ByteArray): String {
    if (bytes.isEmpty()) return ""
    val out = StringBuilder(((bytes.size + 2) / 3) * 4)
    var i = 0
    while (i < bytes.size) {
        val b0 = bytes[i].toInt() and 0xFF
        val hasB1 = i + 1 < bytes.size
        val hasB2 = i + 2 < bytes.size
        val b1 = if (hasB1) bytes[i + 1].toInt() and 0xFF else 0
        val b2 = if (hasB2) bytes[i + 2].toInt() and 0xFF else 0
        val triple = (b0 shl 16) or (b1 shl 8) or b2
        out.append(BASE64_ALPHABET[(triple ushr 18) and 0x3F])
        out.append(BASE64_ALPHABET[(triple ushr 12) and 0x3F])
        out.append(if (hasB1) BASE64_ALPHABET[(triple ushr 6) and 0x3F] else '=')
        out.append(if (hasB2) BASE64_ALPHABET[triple and 0x3F] else '=')
        i += 3
    }
    return out.toString()
}

fun inferAttachmentMimeType(name: String, rawMimeType: String?): String {
    val clean = rawMimeType?.trim()?.lowercase().orEmpty()
    if (clean.isNotEmpty() && clean != "application/octet-stream") return clean
    val ext = name.trim().substringAfterLast('.', "").lowercase()
    return MIME_BY_EXT[ext] ?: "application/octet-stream"
}

fun isRasterImageAttachment(name: String, mimeType: String): Boolean =
    RASTER_IMAGE_MIME_RE.matches(mimeType.trim()) || RASTER_IMAGE_EXT_RE.containsMatchIn(name.trim())

/**
 * Decodes [bytes] as UTF-8 text when valid UTF-8 with no NUL bytes, matching web `decodeTextAttachmentBytes`.
 */
fun decodeUtf8IfTextSafe(bytes: ByteArray): String? {
    for (b in bytes) {
        if (b == 0.toByte()) return null
    }
    return runCatching {
        bytes.decodeToString(throwOnInvalidSequence = true)
    }.getOrNull()
}

/**
 * Classifies an uploaded or shared file into a server-compatible [PromptAttachment].
 * Raster images (`png`, `jpeg`, `webp`, `gif`) become `kind = "image"`; all other files up to 6 MiB
 * become `kind = "file"` with UTF-8 `text` when text-safe or base64 `data` for binary payloads.
 */
fun classifyAttachmentBytes(
    name: String,
    mimeType: String?,
    bytes: ByteArray,
    path: String? = null,
): PromptAttachment? {
    if (bytes.size > MAX_ATTACHMENT_BYTES) return null
    val displayName = name.ifBlank { "attachment" }
    val inferredMime = inferAttachmentMimeType(displayName, mimeType)
    if (isRasterImageAttachment(displayName, inferredMime)) {
        return PromptAttachment(
            kind = "image",
            name = displayName,
            mimeType = if (inferredMime.startsWith("image/")) inferredMime else "image/png",
            data = encodeBase64(bytes),
            size = bytes.size,
        )
    }
    val textContent = decodeUtf8IfTextSafe(bytes)
    return if (textContent != null) {
        PromptAttachment(
            kind = "file",
            name = displayName,
            mimeType = if (inferredMime == "application/octet-stream") "text/plain" else inferredMime,
            path = path,
            text = textContent,
            size = bytes.size,
        )
    } else {
        PromptAttachment(
            kind = "file",
            name = displayName,
            mimeType = inferredMime,
            path = path,
            data = encodeBase64(bytes),
            size = bytes.size,
        )
    }
}
