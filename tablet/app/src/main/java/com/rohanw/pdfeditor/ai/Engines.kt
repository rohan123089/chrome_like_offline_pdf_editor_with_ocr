package com.rohanw.pdfeditor.ai

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URI
import kotlin.coroutines.coroutineContext
import kotlin.math.roundToInt

/** A language-model engine (port of the engine objects in `core/aiEngines/`). */
interface LlmEngine {
    val id: String
    val label: String
    val model: String?
    val contextTokens: Int
    val local: Boolean

    suspend fun chat(
        system: String?,
        user: String,
        json: Boolean = false,
        schema: JsonObject? = null,
        temperature: Double = 0.2,
        onToken: ((delta: String, full: String) -> Unit)? = null,
    ): String
}

class HttpError(val status: Int, message: String) : IOException(message)

/** HTTP for AI engines (`core/aiEngines/transport.js`). Cancelling the coroutine drops the connection. */
object AiHttp {
    val json = Json { ignoreUnknownKeys = true; isLenient = true }

    private fun open(url: String, method: String, headers: Map<String, String>, token: String?, timeoutMs: Int): HttpURLConnection {
        val conn = URI(url).toURL().openConnection() as HttpURLConnection
        conn.requestMethod = method
        conn.connectTimeout = minOf(timeoutMs, 15_000)
        conn.readTimeout = timeoutMs
        for ((k, v) in headers) conn.setRequestProperty(k, v)
        if (!token.isNullOrEmpty()) conn.setRequestProperty("Authorization", "Bearer $token")
        return conn
    }

    private fun httpError(status: Int, detail: String?, fallback: String): HttpError {
        val trimmed = detail.orEmpty().trim().take(300)
        val message = runCatching {
            val o = json.parseToJsonElement(trimmed).jsonObject
            val err = o["error"]
            (err as? JsonObject)?.get("message")?.jsonPrimitive?.contentOrNull
                ?: (err as? JsonPrimitive)?.contentOrNull
                ?: o["message"]?.jsonPrimitive?.contentOrNull
                ?: trimmed
        }.getOrDefault(trimmed)
        return HttpError(status, "$fallback (HTTP $status)${if (message.isNotEmpty()) ": $message" else ""}")
    }

    suspend fun request(
        url: String,
        method: String = "GET",
        body: JsonElement? = null,
        headers: Map<String, String> = emptyMap(),
        token: String? = null,
        timeoutMs: Int = 30_000,
        label: String = "Request failed",
    ): JsonElement? = withContext(Dispatchers.IO) {
        val conn = open(url, method, headers + (if (body != null) mapOf("Content-Type" to "application/json") else emptyMap()), token, timeoutMs)
        val handle = coroutineContext[Job]?.invokeOnCompletion { conn.disconnect() }
        try {
            if (body != null) {
                conn.doOutput = true
                conn.outputStream.use { it.write(body.toString().toByteArray()) }
            }
            val code = conn.responseCode
            if (code !in 200..299) throw httpError(code, conn.errorStream?.bufferedReader()?.use { it.readText() }, label)
            val text = conn.inputStream.bufferedReader().use { it.readText() }
            if (text.isBlank()) null else json.parseToJsonElement(text)
        } catch (e: HttpError) {
            throw e
        } catch (e: IOException) {
            coroutineContext.ensureActive()
            throw IOException("$label: ${e.message ?: "network error"}")
        } finally {
            handle?.dispose()
            conn.disconnect()
        }
    }

    /** Streaming POST; [onLine] gets every non-blank line (NDJSON or `data:` server-sent events). */
    suspend fun streamLines(
        url: String,
        body: JsonElement,
        headers: Map<String, String> = emptyMap(),
        token: String? = null,
        label: String = "Request failed",
        onLine: (String) -> Unit,
    ) = withContext(Dispatchers.IO) {
        val conn = open(url, "POST", headers + mapOf("Content-Type" to "application/json"), token, 600_000)
        val handle = coroutineContext[Job]?.invokeOnCompletion { conn.disconnect() }
        try {
            conn.doOutput = true
            conn.outputStream.use { it.write(body.toString().toByteArray()) }
            val code = conn.responseCode
            if (code !in 200..299) throw httpError(code, conn.errorStream?.bufferedReader()?.use { it.readText() }, label)
            conn.inputStream.bufferedReader().use { r ->
                while (true) {
                    coroutineContext.ensureActive()
                    val line = r.readLine() ?: break
                    if (line.isNotBlank()) onLine(line.trimEnd('\r'))
                }
            }
        } catch (e: HttpError) {
            throw e
        } catch (e: IOException) {
            coroutineContext.ensureActive()
            throw IOException("$label: ${e.message ?: "network error"}")
        } finally {
            handle?.dispose()
            conn.disconnect()
        }
    }
}

private fun JsonElement?.str(): String? = (this as? JsonPrimitive)?.contentOrNull

/* ------------------------------------------------------------------ Ollama */

object Ollama {
    const val DEFAULT_URL = "http://127.0.0.1:11434"
    const val DEFAULT_CONTEXT = 4096
    const val KEEP_ALIVE = "15m"
    private val PREFERRED = listOf("llama3.2", "llama3.1", "qwen3", "qwen2.5", "gemma3", "mistral", "phi4", "phi3")

    data class Model(val name: String, val size: Long)
    data class Detect(val reachable: Boolean, val models: List<Model>, val error: String? = null)

    fun normalizeUrl(url: String?): String = (url?.trim().takeUnless { it.isNullOrEmpty() } ?: DEFAULT_URL).trimEnd('/')

    private fun isChatModel(name: String) = !Regex("embed|minilm|bge-|nomic", RegexOption.IGNORE_CASE).containsMatchIn(name)

    suspend fun detect(baseUrl: String?, timeoutMs: Int = 2500): Detect = try {
        val data = AiHttp.request("${normalizeUrl(baseUrl)}/api/tags", timeoutMs = timeoutMs, label = "Ollama not reachable")
        val models = (data as? JsonObject)?.get("models")?.jsonArray.orEmpty().mapNotNull { m ->
            val o = m as? JsonObject ?: return@mapNotNull null
            val name = o["name"].str() ?: o["model"].str() ?: ""
            if (name.isEmpty() || !isChatModel(name)) null else Model(name, o["size"].str()?.toLongOrNull() ?: 0)
        }
        Detect(true, models)
    } catch (e: Exception) {
        if (e is kotlinx.coroutines.CancellationException) throw e
        Detect(false, emptyList(), e.message)
    }

    fun pickModel(models: List<Model>, preferred: String?): String {
        val names = models.map { it.name }
        if (!preferred.isNullOrEmpty() && preferred in names) return preferred
        if (!preferred.isNullOrEmpty() && "$preferred:latest" in names) return "$preferred:latest"
        for (family in PREFERRED) names.firstOrNull { it == family || it.startsWith("$family:") }?.let { return it }
        return names.firstOrNull().orEmpty()
    }

    data class Offload(val offloaded: Boolean, val gpuPercent: Int)

    suspend fun checkOffload(baseUrl: String?, model: String): Offload? = runCatching {
        val data = AiHttp.request("${normalizeUrl(baseUrl)}/api/ps", timeoutMs = 3000) as? JsonObject
        val entry = data?.get("models")?.jsonArray?.mapNotNull { it as? JsonObject }
            ?.firstOrNull { it["name"].str() == model || it["model"].str() == model } ?: return@runCatching null
        val size = entry["size"].str()?.toDoubleOrNull() ?: return@runCatching null
        if (size <= 0) return@runCatching null
        val vram = entry["size_vram"].str()?.toDoubleOrNull() ?: 0.0
        val pct = (100 * vram / size).roundToInt()
        Offload(pct < 98, pct)
    }.getOrNull()

    /** Downloads a model on the Ollama machine, reporting "status" lines. */
    suspend fun pull(baseUrl: String?, model: String, onProgress: (status: String, completed: Long?, total: Long?) -> Unit) {
        var lastError = ""
        AiHttp.streamLines("${normalizeUrl(baseUrl)}/api/pull", buildJsonObject { put("model", model); put("stream", true) }, label = "Ollama download failed") { line ->
            val msg = runCatching { AiHttp.json.parseToJsonElement(line).jsonObject }.getOrNull() ?: return@streamLines
            msg["error"].str()?.let { lastError = it; return@streamLines }
            onProgress(msg["status"].str().orEmpty(), msg["completed"].str()?.toLongOrNull(), msg["total"].str()?.toLongOrNull())
        }
        if (lastError.isNotEmpty()) throw IOException("Ollama download failed: $lastError")
    }

    class Engine(baseUrl: String?, override val model: String, override val contextTokens: Int = DEFAULT_CONTEXT) : LlmEngine {
        private val url = normalizeUrl(baseUrl)
        override val id = "ollama"
        override val label = "Ollama"
        override val local = true

        override suspend fun chat(system: String?, user: String, json: Boolean, schema: JsonObject?, temperature: Double, onToken: ((String, String) -> Unit)?): String {
            val full = StringBuilder()
            var serverError = ""
            val body = buildJsonObject {
                put("model", model)
                put("stream", true)
                put("keep_alive", KEEP_ALIVE)
                putJsonArray("messages") {
                    if (!system.isNullOrEmpty()) add(buildJsonObject { put("role", "system"); put("content", system) })
                    add(buildJsonObject { put("role", "user"); put("content", user) })
                }
                putJsonObject("options") { put("num_ctx", contextTokens); put("temperature", temperature) }
                if (schema != null) put("format", schema) else if (json) put("format", "json")
            }
            AiHttp.streamLines("$url/api/chat", body, label = "Ollama failed") { line ->
                val msg = runCatching { AiHttp.json.parseToJsonElement(line).jsonObject }.getOrNull() ?: return@streamLines
                msg["error"].str()?.let { serverError = it; return@streamLines }
                val delta = (msg["message"] as? JsonObject)?.get("content").str().orEmpty()
                if (delta.isNotEmpty()) {
                    full.append(delta)
                    onToken?.invoke(delta, full.toString())
                }
            }
            if (serverError.isNotEmpty()) throw IOException("Ollama: $serverError")
            return full.toString()
        }
    }
}

/* ------------------------------------------------------------------ Online (bring your own key) */

data class OnlineProvider(
    val id: String,
    val label: String,
    val company: String,
    val url: String,
    val defaultModel: String,
    val keyUrl: String?,
    val keyHint: String,
    val jsonMode: String? = null,
    val anthropic: Boolean = false,
    val contextTokens: Int = 32000,
    val freeTierWarning: String? = null,
)

object Online {
    val PROVIDERS: List<OnlineProvider> = listOf(
        OnlineProvider(
            "gemini", "Google Gemini", "Google", "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
            "gemini-3.8-flash", "https://aistudio.google.com/apikey", "Free key from Google AI Studio", jsonMode = "json_schema",
            freeTierWarning = "Free Gemini keys let Google read and learn from your text. Don't use Online AI for patient or private documents.",
        ),
        OnlineProvider("openai", "OpenAI", "OpenAI", "https://api.openai.com/v1/chat/completions", "gpt-5-mini", "https://platform.openai.com/api-keys", "Paid key from platform.openai.com", jsonMode = "json_object"),
        OnlineProvider("anthropic", "Anthropic Claude", "Anthropic", "https://api.anthropic.com/v1/messages", "claude-haiku-4-5", "https://console.anthropic.com/settings/keys", "Paid key from console.anthropic.com", anthropic = true),
        OnlineProvider("openrouter", "OpenRouter", "OpenRouter", "https://openrouter.ai/api/v1/chat/completions", "openrouter/auto", "https://openrouter.ai/keys", "Key from openrouter.ai (some models are free)", jsonMode = "json_object"),
        OnlineProvider("custom", "Custom (OpenAI-compatible)", "your configured server", "", "gpt-4o-mini", null, "Endpoint URL and optional bearer token", contextTokens = 12000),
    )

    fun provider(id: String?): OnlineProvider = PROVIDERS.firstOrNull { it.id == id } ?: PROVIDERS[0]

    private fun supportsTemperature(model: String) = !Regex("^(gpt-5|o\\d|gpt-6)", RegexOption.IGNORE_CASE).containsMatchIn(model)

    fun resolveUrl(p: OnlineProvider, config: AiConfig): String = if (p.id == "custom") config.customUrl.trim() else p.url

    private fun buildRequest(p: OnlineProvider, model: String, system: String?, user: String, stream: Boolean, json: Boolean, schema: JsonObject?, temperature: Double?, maxTokens: Int?): JsonObject =
        if (p.anthropic) {
            buildJsonObject {
                put("model", model)
                put("max_tokens", maxTokens ?: 2048)
                put("stream", stream)
                if (!system.isNullOrEmpty()) put("system", system)
                putJsonArray("messages") { add(buildJsonObject { put("role", "user"); put("content", user) }) }
                if (temperature != null) put("temperature", temperature)
            }
        } else {
            buildJsonObject {
                put("model", model)
                put("stream", stream)
                putJsonArray("messages") {
                    if (!system.isNullOrEmpty()) add(buildJsonObject { put("role", "system"); put("content", system) })
                    add(buildJsonObject { put("role", "user"); put("content", user) })
                }
                if (temperature != null && supportsTemperature(model)) put("temperature", temperature)
                if (maxTokens != null) put("max_completion_tokens", maxTokens)
                if (json && p.jsonMode == "json_schema" && schema != null) {
                    putJsonObject("response_format") {
                        put("type", "json_schema")
                        putJsonObject("json_schema") { put("name", "result"); put("schema", schema) }
                    }
                } else if (json && p.jsonMode != null) {
                    putJsonObject("response_format") { put("type", "json_object") }
                }
            }
        }

    private fun headersFor(p: OnlineProvider, key: String): Map<String, String> =
        if (p.anthropic) buildMap {
            put("anthropic-version", "2023-06-01")
            if (key.isNotEmpty()) put("x-api-key", key)
        } else emptyMap()

    private fun tokenFor(p: OnlineProvider, key: String) = if (p.anthropic) null else key.ifEmpty { null }

    class Engine(private val p: OnlineProvider, modelOverride: String?, private val config: AiConfig) : LlmEngine {
        private val url = resolveUrl(p, config)
        override val id = "online"
        override val label = p.label
        override val model: String = modelOverride?.takeIf { it.isNotBlank() } ?: p.defaultModel
        override val contextTokens = p.contextTokens
        override val local = false

        override suspend fun chat(system: String?, user: String, json: Boolean, schema: JsonObject?, temperature: Double, onToken: ((String, String) -> Unit)?): String {
            if (url.isEmpty()) throw IOException("Online AI has no endpoint URL. Set it in AI settings.")
            val key = config.keyFor(p.id)
            val full = StringBuilder()
            var serverError = ""
            AiHttp.streamLines(
                url, buildRequest(p, model, system, user, true, json, schema, temperature, null),
                headers = headersFor(p, key), token = tokenFor(p, key), label = "${p.label} failed",
            ) { line ->
                if (!line.startsWith("data:")) return@streamLines
                val data = line.substring(5).trim()
                if (data.isEmpty() || data == "[DONE]") return@streamLines
                val msg = runCatching { AiHttp.json.parseToJsonElement(data).jsonObject }.getOrNull() ?: return@streamLines
                msg["error"]?.let { e ->
                    serverError = (e as? JsonObject)?.get("message").str() ?: e.toString()
                    return@streamLines
                }
                val delta = if (p.anthropic) {
                    if (msg["type"].str() == "content_block_delta") (msg["delta"] as? JsonObject)?.get("text").str().orEmpty() else ""
                } else {
                    ((msg["choices"] as? JsonArray)?.firstOrNull() as? JsonObject)?.get("delta")?.let { (it as? JsonObject)?.get("content").str() }.orEmpty()
                }
                if (delta.isNotEmpty()) {
                    full.append(delta)
                    onToken?.invoke(delta, full.toString())
                }
            }
            if (serverError.isNotEmpty()) throw IOException("${p.label}: $serverError")
            if (full.isBlank()) throw IOException("${p.label} returned an empty response.")
            return full.toString()
        }
    }

    /** A tiny request so a wrong key shows up in settings, not on first real use. */
    suspend fun testKey(providerId: String, model: String?, config: AiConfig): Pair<Boolean, String> {
        val p = provider(providerId)
        val url = resolveUrl(p, config)
        if (url.isEmpty()) return false to "Enter the endpoint URL first."
        val chosen = model?.takeIf { it.isNotBlank() } ?: p.defaultModel
        val key = config.keyFor(p.id)
        return try {
            val data = AiHttp.request(
                url, "POST", buildRequest(p, chosen, null, "Reply with the single word OK.", false, false, null, null, if (p.anthropic) 16 else null),
                headers = headersFor(p, key), token = tokenFor(p, key), timeoutMs = 30_000, label = "Key test failed",
            ) as? JsonObject
            val reply = ((data?.get("choices") as? JsonArray)?.firstOrNull() as? JsonObject)?.get("message")?.let { (it as? JsonObject)?.get("content").str() }
                ?: ((data?.get("content") as? JsonArray)?.firstOrNull() as? JsonObject)?.get("text").str()
                ?: ""
            true to "Key works (${p.label}, $chosen)${if (reply.isNotEmpty()) ": “${reply.trim().take(40)}”" else "."}"
        } catch (e: Exception) {
            if (e is kotlinx.coroutines.CancellationException) throw e
            false to (e.message ?: e.toString())
        }
    }
}

/** JSON schema for structured question replies (same as desktop `QUESTIONS_SCHEMA`). */
val QUESTIONS_SCHEMA: JsonObject = buildJsonObject {
    put("type", "object")
    putJsonObject("properties") {
        putJsonObject("questions") {
            put("type", "array")
            putJsonObject("items") {
                put("type", "object")
                putJsonObject("properties") {
                    putJsonObject("type") { put("type", "string"); put("enum", buildJsonArray { add("short"); add("mcq"); add("truefalse") }) }
                    putJsonObject("prompt") { put("type", "string") }
                    putJsonObject("answer") { put("type", "string") }
                    putJsonObject("choices") { put("type", "array"); putJsonObject("items") { put("type", "string") } }
                    putJsonObject("sourcePage") { put("type", "integer") }
                    putJsonObject("sourceText") { put("type", "string") }
                    putJsonObject("related") { put("type", "array"); putJsonObject("items") { put("type", "string") }; put("maxItems", 2) }
                }
                put("required", buildJsonArray { add("type"); add("prompt"); add("answer"); add("sourcePage"); add("sourceText") })
            }
        }
    }
    put("required", buildJsonArray { add("questions") })
}
