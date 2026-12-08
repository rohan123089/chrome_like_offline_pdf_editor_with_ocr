package com.rohanw.kulasatchel.ai

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/** The user's own Claude API key, stored only on this phone. */
class AiPrefs(app: Context) {
    private val prefs = app.getSharedPreferences("satchel_ai", Context.MODE_PRIVATE)

    var apiKey: String
        get() = prefs.getString("api_key", "").orEmpty()
        set(value) { prefs.edit().putString("api_key", value.trim()).apply() }

    val configured: Boolean get() = apiKey.isNotBlank()
}

/** Minimal Messages API call (small, cheap model) used to pull recipe / places / summary out of a post. */
object ClaudeClient {
    private const val MODEL = "claude-haiku-5-5"

    fun complete(apiKey: String, system: String, user: String, maxTokens: Int = 1200): Result<String> = runCatching {
        val body = JSONObject()
            .put("model", MODEL)
            .put("max_tokens", maxTokens)
            .put("system", system)
            .put("messages", JSONArray().put(JSONObject().put("role", "user").put("content", user)))
        val conn = (URL("https://api.anthropic.com/v1/messages").openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = 10_000
            readTimeout = 45_000
            doOutput = true
            setRequestProperty("content-type", "application/json")
            setRequestProperty("x-api-key", apiKey)
            setRequestProperty("anthropic-version", "2023-06-01")
        }
        try {
            conn.outputStream.use { it.write(body.toString().toByteArray()) }
            val code = conn.responseCode
            val text = (if (code in 200..299) conn.inputStream else conn.errorStream)
                ?.bufferedReader()?.use { it.readText() }.orEmpty()
            if (code !in 200..299) {
                error(if (code == 401) "Claude API key was rejected" else "Claude request failed ($code)")
            }
            val content = JSONObject(text).getJSONArray("content")
            buildString {
                for (i in 0 until content.length()) {
                    val block = content.getJSONObject(i)
                    if (block.optString("type") == "text") append(block.optString("text"))
                }
            }.trim()
        } finally {
            conn.disconnect()
        }
    }
}

/** Free option: a Google AI Studio (Gemini) key has a free tier — no card needed. */
object GeminiClient {
    private const val MODEL = "gemini-flash-latest"

    fun complete(apiKey: String, system: String, user: String, maxTokens: Int = 1200): Result<String> = runCatching {
        generate(
            apiKey,
            JSONObject()
                .put("systemInstruction", JSONObject().put("parts", JSONArray().put(JSONObject().put("text", system))))
                .put("contents", JSONArray().put(content(JSONArray().put(JSONObject().put("text", user)))))
                .put("generationConfig", JSONObject().put("maxOutputTokens", maxTokens)),
        )
    }

    /** Speech-to-text for a short clip (audio or mp4), sent inline. Returns "" when nothing is said. */
    fun transcribe(apiKey: String, bytes: ByteArray, mime: String): Result<String> = runCatching {
        val parts = JSONArray()
            .put(
                JSONObject().put(
                    "text",
                    "Transcribe the speech in this clip verbatim. Output only the spoken words. " +
                        "If nobody speaks, reply exactly NO_SPEECH.",
                ),
            )
            .put(
                JSONObject().put(
                    "inline_data",
                    JSONObject().put("mime_type", mime)
                        .put("data", android.util.Base64.encodeToString(bytes, android.util.Base64.NO_WRAP)),
                ),
            )
        val text = generate(
            apiKey,
            JSONObject()
                .put("contents", JSONArray().put(content(parts)))
                .put("generationConfig", JSONObject().put("maxOutputTokens", 4000)),
        )
        if (text.contains("NO_SPEECH")) "" else text
    }

    private fun content(parts: JSONArray) = JSONObject().put("role", "user").put("parts", parts)

    private fun generate(apiKey: String, body: JSONObject): String {
        val conn = (URL("https://generativelanguage.googleapis.com/v1beta/models/$MODEL:generateContent")
            .openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = 10_000
            readTimeout = 90_000
            doOutput = true
            setRequestProperty("content-type", "application/json")
            setRequestProperty("x-goog-api-key", apiKey)
        }
        try {
            conn.outputStream.use { it.write(body.toString().toByteArray()) }
            val code = conn.responseCode
            val text = (if (code in 200..299) conn.inputStream else conn.errorStream)
                ?.bufferedReader()?.use { it.readText() }.orEmpty()
            if (code !in 200..299) {
                error(
                    when (code) {
                        400, 401, 403 -> "Gemini API key was rejected"
                        429 -> "Free Gemini limit reached for now — try again in a minute"
                        else -> "Gemini request failed ($code)"
                    },
                )
            }
            val parts = JSONObject(text).getJSONArray("candidates").getJSONObject(0)
                .getJSONObject("content").getJSONArray("parts")
            return buildString {
                for (i in 0 until parts.length()) append(parts.getJSONObject(i).optString("text"))
            }.trim()
        } finally {
            conn.disconnect()
        }
    }
}

/** One key field: `sk-ant-…` is Claude (paid); anything else is treated as a free Gemini key. */
object AiClient {
    fun complete(apiKey: String, system: String, user: String): Result<String> =
        if (apiKey.startsWith("sk-ant-")) ClaudeClient.complete(apiKey, system, user)
        else GeminiClient.complete(apiKey, system, user)
}
