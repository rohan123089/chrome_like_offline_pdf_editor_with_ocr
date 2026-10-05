package com.rohanw.pdfeditor.ai

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import kotlinx.coroutines.CancellationException

/** "auto" means Ollama when reachable, otherwise Quick. Online is never picked automatically. */
enum class EnginePref(val label: String) { Auto("Auto"), Ollama("Ollama (your PC)"), Online("Online"), Basic("Quick (offline)") }

/**
 * AI settings, kept in app-private preferences. Keys never leave this device except to the
 * provider they belong to.
 */
data class AiConfig(
    val engine: EnginePref = EnginePref.Basic,
    val consent: Boolean = false,
    val ollamaUrl: String = "",
    val ollamaModel: String = "",
    val ollamaContext: Int = Ollama.DEFAULT_CONTEXT,
    val onlineProvider: String = "gemini",
    val onlineModel: String = "",
    val onlineAllowed: Boolean = false,
    val customUrl: String = "",
    val keys: Map<String, String> = emptyMap(),
) {
    fun keyFor(providerId: String) = keys[providerId].orEmpty()

    fun hasKey(providerId: String) = if (providerId == "custom") customUrl.isNotBlank() else keyFor(providerId).isNotBlank()

    companion object {
        private const val PREFS = "ai"

        fun load(context: Context): AiConfig {
            val p = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val keys = Online.PROVIDERS.associate { it.id to p.getString("key.${it.id}", "").orEmpty() }.filterValues { it.isNotEmpty() }
            return AiConfig(
                engine = runCatching { EnginePref.valueOf(p.getString("engine", "Basic")!!) }.getOrDefault(EnginePref.Basic),
                consent = p.getBoolean("consent", false),
                ollamaUrl = p.getString("ollamaUrl", "").orEmpty(),
                ollamaModel = p.getString("ollamaModel", "").orEmpty(),
                ollamaContext = p.getInt("ollamaContext", Ollama.DEFAULT_CONTEXT),
                onlineProvider = p.getString("onlineProvider", "gemini").orEmpty(),
                onlineModel = p.getString("onlineModel", "").orEmpty(),
                onlineAllowed = p.getBoolean("onlineAllowed", false),
                customUrl = p.getString("customUrl", "").orEmpty(),
                keys = keys,
            )
        }

        fun save(context: Context, c: AiConfig) {
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().apply {
                putString("engine", c.engine.name)
                putBoolean("consent", c.consent)
                putString("ollamaUrl", c.ollamaUrl)
                putString("ollamaModel", c.ollamaModel)
                putInt("ollamaContext", c.ollamaContext)
                putString("onlineProvider", c.onlineProvider)
                putString("onlineModel", c.onlineModel)
                putBoolean("onlineAllowed", c.onlineAllowed)
                putString("customUrl", c.customUrl)
                for (p in Online.PROVIDERS) putString("key.${p.id}", c.keys[p.id].orEmpty())
            }.apply()
        }
    }
}

data class AiResult(
    val text: String,
    val engine: String,
    val engineLabel: String,
    val note: String,
    val empty: Boolean,
    val questions: List<GenQuestion>? = null,
    val order: Int? = null,
)

/** Port of the desktop `core/ai.js` dispatcher. */
object Ai {
    private val warm = HashSet<String>()
    private var offloadCheckedFor = ""

    fun describe(engine: LlmEngine?): String =
        if (engine == null) "Quick (offline)" else engine.model?.let { "${engine.label} · $it" } ?: engine.label

    private fun isOnline(context: Context): Boolean {
        val cm = context.getSystemService(ConnectivityManager::class.java) ?: return true
        val caps = cm.getNetworkCapabilities(cm.activeNetwork) ?: return false
        return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
    }

    private data class Resolved(val engine: LlmEngine?, val note: String = "", val error: String? = null)

    private suspend fun resolveOllama(config: AiConfig): Resolved {
        if (config.ollamaUrl.isBlank()) return Resolved(null, error = "No Ollama address set (AI settings).")
        val found = Ollama.detect(config.ollamaUrl)
        if (!found.reachable) return Resolved(null, error = "Ollama isn't reachable at ${Ollama.normalizeUrl(config.ollamaUrl)}.")
        val model = Ollama.pickModel(found.models, config.ollamaModel)
        if (model.isEmpty()) return Resolved(null, error = "Ollama has no models downloaded yet.")
        return Resolved(Ollama.Engine(config.ollamaUrl, model, config.ollamaContext))
    }

    private fun resolveOnline(context: Context, config: AiConfig): Resolved {
        val p = Online.provider(config.onlineProvider)
        if (!config.onlineAllowed) return Resolved(null, error = "Online AI isn't turned on.")
        if (!isOnline(context)) return Resolved(null, error = "You're offline.")
        if (Online.resolveUrl(p, config).isEmpty()) return Resolved(null, error = "Online AI has no endpoint URL.")
        if (!config.hasKey(p.id)) return Resolved(null, error = "No ${p.label} key saved.")
        return Resolved(Online.Engine(p, config.onlineModel, config))
    }

    private suspend fun resolve(context: Context, config: AiConfig): Resolved = when (config.engine) {
        EnginePref.Basic -> Resolved(null)
        EnginePref.Online -> resolveOnline(context, config).let { if (it.engine != null) it else Resolved(null, "${it.error} Used Quick instead.") }
        EnginePref.Ollama -> resolveOllama(config).let { if (it.engine != null) it else Resolved(null, "${it.error} Used Quick instead.") }
        EnginePref.Auto -> resolveOllama(config).let { if (it.engine != null) it else Resolved(null) }
    }

    suspend fun run(
        context: Context,
        config: AiConfig,
        action: AiAction,
        text0: String,
        pages0: List<AiPage>?,
        question: String = "",
        targetLang: String = "es",
        order: Int = 1,
        count: Int = 5,
        relatedNotes: List<String> = emptyList(),
        onToken: ((String, String) -> Unit)? = null,
        onProgress: (AiProgress) -> Unit = {},
    ): AiResult {
        val pages = AiText.normalizePages(pages0, text0)
        val text = AiText.normalizeWhitespace(text0).ifEmpty { AiText.pagesToText(pages) }

        fun basic(note: String): AiResult {
            val r = Basic.run(action, text, pages, question, targetLang, order, count)
            return AiResult(r.text, "basic", describe(null), note, r.empty, r.questions, r.order)
        }

        if (text.isEmpty() && action != AiAction.Ask) return basic("")
        if (action == AiAction.Ask && (question.isBlank() || text.isEmpty())) return basic("")

        val resolved = resolve(context, config)
        val engine = resolved.engine ?: return basic(resolved.note)

        return try {
            val key = "${engine.id}:${engine.model.orEmpty()}"
            val cold = engine.local && key !in warm
            onProgress(AiProgress(if (engine.id == "ollama") "Loading ${engine.model}…" else "Contacting ${engine.label}…", phase = "loading"))
            var answered = false
            val result = Prompts.run(
                action, engine, text, pages, question, targetLang, order, count, relatedNotes,
                onToken = { d, full -> answered = true; onToken?.invoke(d, full) },
                onProgress = { p ->
                    if (cold && !answered && p.phase == "generating" && (p.step == null || p.step == 1)) {
                        onProgress(p.copy(message = "${p.message} The first answer can take a minute while the model loads."))
                    } else onProgress(p)
                },
            )
            warm += key
            val notes = mutableListOf(resolved.note, result.note).filter { it.isNotEmpty() }.toMutableList()
            if (engine.id == "ollama" && offloadCheckedFor != engine.model) {
                offloadCheckedFor = engine.model.orEmpty()
                Ollama.checkOffload(config.ollamaUrl, engine.model.orEmpty())?.takeIf { it.offloaded }?.let {
                    notes += "Only ${it.gpuPercent}% of ${engine.model} fits in graphics memory, so answers are slower. A smaller model or context size in AI settings would help."
                }
            }
            AiResult(result.text.trim(), engine.id, describe(engine), notes.joinToString(" "), result.text.isBlank(), result.questions, result.order)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            basic("${describe(engine)} failed: ${e.message ?: e}. Used Quick instead.")
        }
    }
}
