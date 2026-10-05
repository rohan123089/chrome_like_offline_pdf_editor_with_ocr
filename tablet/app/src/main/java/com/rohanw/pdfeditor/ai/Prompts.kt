package com.rohanw.pdfeditor.ai

import com.rohanw.pdfeditor.ai.AiText.estimateTokens
import com.rohanw.pdfeditor.ai.AiText.normalizeWhitespace
import com.rohanw.pdfeditor.ai.AiText.splitSentences
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlin.math.max

enum class AiAction { Summarize, Explain, Translate, Ask, Questions }

data class LlmResult(val text: String, val note: String = "", val questions: List<GenQuestion>? = null, val order: Int? = null)

data class AiProgress(val message: String, val step: Int? = null, val total: Int? = null, val phase: String? = null)

/** Port of the desktop `core/aiPrompts.js`. */
object Prompts {
    const val MAX_SUMMARY_PARTS = 8
    private const val MAX_TRANSLATE_PARTS = 6
    private const val BUDGET_SAFETY = 0.85
    private const val INSTRUCTION_TOKENS = 350

    val LANGUAGE_NAMES = linkedMapOf("es" to "Spanish", "fr" to "French", "de" to "German", "en" to "English", "pt" to "Portuguese", "it" to "Italian")

    fun inputBudget(contextTokens: Int, replyTokens: Int) =
        max(400, ((contextTokens - replyTokens - INSTRUCTION_TOKENS) * BUDGET_SAFETY).toInt())

    private fun splitLongText(text: String, maxTokens: Int): List<String> {
        val parts = ArrayList<String>()
        var current = ""
        val sentences = splitSentences(text)
        for (sentence in sentences.ifEmpty { listOf(text) }) {
            var s = sentence
            while (estimateTokens(s) > maxTokens) {
                val cut = maxTokens * 4
                if (current.isNotEmpty()) { parts += current; current = "" }
                parts += s.take(cut)
                s = s.drop(cut)
            }
            if (current.isNotEmpty() && estimateTokens("$current $s") > maxTokens) {
                parts += current
                current = s
            } else {
                current = if (current.isNotEmpty()) "$current $s" else s
            }
        }
        if (current.isNotEmpty()) parts += current
        return parts
    }

    data class Chunk(val text: String, val pageStart: Int, val pageEnd: Int)

    fun chunkPages(pages: List<AiPage>, maxTokens: Int): List<Chunk> {
        val segments = ArrayList<AiPage>()
        for (p in pages) {
            if (estimateTokens(p.text) <= maxTokens) segments += p
            else for (part in splitLongText(p.text, maxTokens)) segments += AiPage(p.page, part)
        }
        val chunks = ArrayList<List<AiPage>>()
        var current = ArrayList<AiPage>()
        var used = 0
        for (seg in segments) {
            val cost = estimateTokens(seg.text) + 4
            if (current.isNotEmpty() && used + cost > maxTokens) {
                chunks += current
                current = ArrayList()
                used = 0
            }
            current += seg
            used += cost
        }
        if (current.isNotEmpty()) chunks += current
        return chunks.map { Chunk(formatSegments(it), it.first().page, it.last().page) }
    }

    /** Segments with `[Page N]` markers so the model can cite pages. */
    fun formatSegments(segments: List<AiPage>): String {
        val out = ArrayList<String>()
        var last: Int? = null
        for (seg in segments) {
            if (seg.page != last) { out += "[Page ${seg.page}]"; last = seg.page }
            out += seg.text
        }
        return out.joinToString("\n")
    }

    fun condensePages(pages: List<AiPage>, targetTokens: Int): List<AiPage> {
        val total = pages.sumOf { estimateTokens(it.text) }
        if (total <= targetTokens) return pages
        val ratio = targetTokens.toDouble() / total
        return pages.map { p ->
            val sentences = splitSentences(p.text)
            if (sentences.size <= 1) AiPage(p.page, p.text.take(max(200, (p.text.length * ratio).toInt())))
            else AiPage(p.page, Basic.rankSentences(p.text, max(1, (sentences.size * ratio).toInt())).joinToString(" "))
        }.filter { it.text.isNotEmpty() }
    }

    fun <T> spreadPick(items: List<T>, n: Int): List<T> =
        if (items.size <= n) items.toList() else (0 until n).map { items[(it * items.size) / n] }

    private data class Window(val page: Int, val text: String, val order: Int)

    private fun passageWindows(pages: List<AiPage>, perWindow: Int = 3): List<Window> {
        val windows = ArrayList<AiPage>()
        for (p in pages) {
            val sentences = splitSentences(p.text)
            if (sentences.isEmpty()) { windows += p; continue }
            for (i in sentences.indices step perWindow) windows += AiPage(p.page, sentences.subList(i, minOf(i + perWindow, sentences.size)).joinToString(" "))
        }
        return windows.mapIndexed { i, w -> Window(w.page, w.text, i) }
    }

    data class Picked(val text: String, val matched: Boolean)

    fun pickPassages(question: String, pages: List<AiPage>, budgetTokens: Int): Picked {
        val windows = passageWindows(pages)
        if (windows.isEmpty()) return Picked("", false)
        val ranked = AiText.bm25Rank(question, windows.map { it.text })
        val order = if (ranked.isNotEmpty()) ranked.map { windows[it.index] } else windows
        val picked = ArrayList<Window>()
        var used = 0
        for (w in order) {
            val cost = estimateTokens(w.text) + 4
            if (used + cost > budgetTokens) {
                if (picked.isNotEmpty()) break
                continue
            }
            picked += w
            used += cost
        }
        picked.sortBy { it.order }
        return Picked(formatSegments(picked.map { AiPage(it.page, it.text) }), ranked.isNotEmpty())
    }

    fun spreadPassages(pages: List<AiPage>, budgetTokens: Int): String {
        val windows = passageWindows(pages, 4)
        val perWindow = max(1.0, windows.sumOf { estimateTokens(it.text) }.toDouble() / max(1, windows.size))
        val target = max(1, (budgetTokens / (perWindow + 4)).toInt())
        val picked = ArrayList<Window>()
        var used = 0
        for (w in spreadPick(windows, target)) {
            val cost = estimateTokens(w.text) + 4
            if (used + cost > budgetTokens) break
            picked += w
            used += cost
        }
        return formatSegments(picked.map { AiPage(it.page, it.text) })
    }

    private fun truncateToTokens(text: String, maxTokens: Int): String {
        val s = normalizeWhitespace(text)
        val maxChars = maxTokens * 4
        return if (s.length <= maxChars) s else "${s.take(maxChars)}…"
    }

    const val SUMMARIZE_WHOLE =
        "You summarize documents for a busy reader. Using only the document text provided, write a clear summary: a one-sentence overview, then concise bullet points with the key facts, findings, and any numbers, dates, or definitions that matter. Do not invent anything that is not in the text."
    const val SUMMARIZE_PART =
        "You are summarizing one part of a longer document. Using only this part, list its key points as short bullets. Keep specific facts, numbers, and definitions. Do not add an introduction or conclusion."
    const val SUMMARIZE_COMBINE =
        "Below are bullet-point notes from consecutive parts of one document. Merge them into a single clear summary: a one-sentence overview, then well-organized bullet points. Remove repetition. Do not add facts that are not in the notes."
    const val EXPLAIN =
        "Explain the user's selected text in plain language for a busy professional or student. Define technical terms briefly, explain what it means and why it matters, and keep it concise. Base the explanation on the text; if you add general background knowledge, say so."
    const val ASK =
        "Answer the question using only the excerpts from the user's document. Each excerpt starts with a [Page N] marker; cite pages like (p. 3). If the excerpts do not contain the answer, say you could not find it in the document. Be concise."

    fun translatePrompt(lang: String) =
        "Translate the user's text into $lang. Preserve meaning, numbers, and formatting. Return only the translation, with no notes or preamble."

    fun questionsPrompt(count: Int, order: Int, relatedNotes: List<String>): String {
        val orderText = when (order) {
            1 -> "1st-order questions: recall and definitions (what is, define, name, list)."
            2 -> "2nd-order questions: explain, compare, and mechanism (how and why ideas connect)."
            else -> "3rd-order questions: apply, predict, and what-if (use the ideas in a new scenario)."
        }
        val notes = if (relatedNotes.isNotEmpty()) listOf(
            "The student's notes include these topics:\n${relatedNotes.joinToString("\n") { "- $it" }}",
            "For each question, set \"related\" to the titles (copied exactly, at most 2) of topics from that list that cover it, or [] if none fit.",
        ) else emptyList()
        return (
            listOf(
                "Write exactly $count study questions from the document excerpts. They must be $orderText",
                "Mostly use type \"short\" (short answer). You may include some \"mcq\" (4 choices; answer is the exact text of the correct choice) and \"truefalse\" (answer is \"True\" or \"False\").",
                "Every question must be answerable from the excerpts. For each one, give sourcePage (the number from the [Page N] marker the answer comes from) and sourceText (a short exact quote copied from that page).",
            ) + notes + listOf(
                if (relatedNotes.isNotEmpty()) {
                    "Reply with JSON only, in this form: {\"questions\":[{\"type\":\"short\",\"prompt\":\"...\",\"answer\":\"...\",\"choices\":[],\"sourcePage\":1,\"sourceText\":\"...\",\"related\":[]}]}"
                } else {
                    "Reply with JSON only, in this form: {\"questions\":[{\"type\":\"short\",\"prompt\":\"...\",\"answer\":\"...\",\"choices\":[],\"sourcePage\":1,\"sourceText\":\"...\"}]}"
                },
            )
            ).joinToString("\n")
    }

    private fun parseJson(text: String): JsonElement? = runCatching { AiHttp.json.parseToJsonElement(text) }.getOrNull()

    private fun extractJson(raw: String): JsonElement? {
        val text = raw.trim()
        parseJson(text)?.let { return it }
        Regex("```(?:json)?\\s*([\\s\\S]*?)```", RegexOption.IGNORE_CASE).find(text)?.let { m -> parseJson(m.groupValues[1])?.let { return it } }
        val start = text.indexOf('{')
        val end = text.lastIndexOf('}')
        if (start >= 0 && end > start) parseJson(text.substring(start, end + 1))?.let { return it }
        return null
    }

    private data class Loose(val type: String?, val prompt: String, val answer: String, val choices: List<String>, val sourceText: String, val sourcePage: Double?, val related: List<String>)

    private fun JsonElement?.s(): String = when (this) {
        is JsonPrimitive -> contentOrNull.orEmpty()
        null -> ""
        else -> toString()
    }

    private fun parseNumbered(raw: String): List<Loose> {
        val out = ArrayList<Loose>()
        var prompt: String? = null
        var answer = ""
        for (line in raw.split(Regex("\\r?\\n"))) {
            val q = Regex("^\\s*(?:Q\\s*)?(\\d+)[.):]\\s+(.*\\S)", RegexOption.IGNORE_CASE).find(line)
            if (q != null) {
                prompt?.let { out += Loose("short", it, answer, emptyList(), "", null, emptyList()) }
                prompt = q.groupValues[2].trim('*').trim()
                answer = ""
                continue
            }
            val a = Regex("^\\s*(?:[-*]\\s*)?(?:\\*\\*)?answer(?:\\*\\*)?\\s*[:\\-]\\s*(.*\\S)", RegexOption.IGNORE_CASE).find(line)
            if (a != null && prompt != null) answer = a.groupValues[1].trim()
        }
        prompt?.let { out += Loose("short", it, answer, emptyList(), "", null, emptyList()) }
        return out.filter { it.prompt.isNotEmpty() }
    }

    /** Model reply to validated questions; quotes not found in the document are dropped with their page. */
    fun parseQuestionsReply(raw: String, order: Int, count: Int, pages: List<AiPage>, relatedNotes: List<String>): Pair<List<GenQuestion>, Boolean> {
        val allowed = relatedNotes.associateBy { normalizeWhitespace(it).lowercase() }
        val obj = extractJson(raw)
        val list: JsonArray? = when (obj) {
            is JsonObject -> obj["questions"] as? JsonArray
            is JsonArray -> obj
            else -> null
        }
        val source: List<Loose> = list?.mapNotNull { el ->
            val o = el as? JsonObject ?: return@mapNotNull null
            Loose(
                o["type"].s().ifEmpty { null },
                normalizeWhitespace(o["prompt"].s().ifEmpty { o["question"].s() }),
                normalizeWhitespace(o["answer"].s()),
                (o["choices"] as? JsonArray)?.map { normalizeWhitespace(it.s()) }?.filter { it.isNotEmpty() }.orEmpty(),
                normalizeWhitespace(o["sourceText"].s()),
                (o["sourcePage"] as? JsonPrimitive)?.let { it.doubleOrNull ?: it.contentOrNull?.toDoubleOrNull() },
                (o["related"] as? JsonArray)?.map { it.s() }.orEmpty(),
            )
        } ?: parseNumbered(raw)
        val questions = ArrayList<GenQuestion>()
        for (item in source) {
            if (item.prompt.isEmpty()) continue
            val type = item.type?.takeIf { it in listOf("short", "mcq", "truefalse") } ?: "short"
            val claimed = item.sourcePage?.takeIf { it.isFinite() }?.toInt()
            val verified = if (item.sourceText.isNotEmpty()) AiText.locateQuotePage(item.sourceText, pages, claimed) else null
            val related = item.related.mapNotNull { allowed[normalizeWhitespace(it).lowercase()] }.distinct().take(2)
            val mcqOk = type == "mcq" && item.choices.size >= 2
            questions += GenQuestion(
                order = order,
                type = if (type == "mcq" && !mcqOk) "short" else type,
                prompt = item.prompt,
                answer = item.answer,
                choices = if (mcqOk) item.choices else emptyList(),
                sourcePage = verified,
                sourceText = if (verified != null) item.sourceText else "",
                related = related,
            )
            if (questions.size >= count) break
        }
        return questions to (list != null)
    }

    private suspend fun ensureActive() = currentCoroutineContext().ensureActive()

    suspend fun run(
        action: AiAction,
        engine: LlmEngine,
        text: String,
        pages: List<AiPage>,
        question: String,
        targetLang: String,
        order: Int,
        count: Int,
        relatedNotes: List<String>,
        onToken: ((String, String) -> Unit)?,
        onProgress: (AiProgress) -> Unit,
    ): LlmResult = when (action) {
        AiAction.Summarize -> summarize(engine, pages, onToken, onProgress)
        AiAction.Explain -> {
            val budget = inputBudget(engine.contextTokens, 800)
            onProgress(AiProgress("Explaining…", phase = "generating"))
            val reply = engine.chat(EXPLAIN, truncateToTokens(text, budget), onToken = onToken)
            LlmResult(reply, if (estimateTokens(text) > budget) "Only the first part of a long selection was explained." else "")
        }
        AiAction.Translate -> translate(engine, text, targetLang, onToken, onProgress)
        AiAction.Ask -> {
            val budget = inputBudget(engine.contextTokens, 700)
            val picked = pickPassages(question, pages, budget)
            onProgress(AiProgress("Answering…", phase = "generating"))
            val reply = engine.chat(ASK, "Document excerpts:\n${picked.text}\n\nQuestion: $question", onToken = onToken)
            LlmResult(reply, if (picked.matched) "" else "No passages matched your question's words, so the start of the document was used.")
        }
        AiAction.Questions -> questions(engine, pages, order, count, relatedNotes, onProgress)
    }

    private suspend fun summarize(engine: LlmEngine, pages: List<AiPage>, onToken: ((String, String) -> Unit)?, onProgress: (AiProgress) -> Unit): LlmResult {
        val budget = inputBudget(engine.contextTokens, 800)
        val total = pages.sumOf { estimateTokens(it.text) }
        if (total <= budget) {
            onProgress(AiProgress("Writing summary…", phase = "generating"))
            return LlmResult(engine.chat(SUMMARIZE_WHOLE, formatSegments(pages), onToken = onToken))
        }
        var working = pages
        var condensed = false
        if (total > budget * MAX_SUMMARY_PARTS) {
            working = condensePages(pages, (budget * MAX_SUMMARY_PARTS * 0.9).toInt())
            condensed = true
        }
        var chunks = chunkPages(working, budget)
        if (chunks.size > MAX_SUMMARY_PARTS) chunks = spreadPick(chunks, MAX_SUMMARY_PARTS)
        val notes = ArrayList<String>()
        for ((i, c) in chunks.withIndex()) {
            ensureActive()
            onProgress(AiProgress("Summarizing part ${i + 1} of ${chunks.size}…", i + 1, chunks.size, "generating"))
            val part = engine.chat(SUMMARIZE_PART, c.text)
            val range = if (c.pageStart == c.pageEnd) "Page ${c.pageStart}" else "Pages ${c.pageStart}–${c.pageEnd}"
            notes += "$range:\n${part.trim()}"
        }
        ensureActive()
        onProgress(AiProgress("Combining the parts into one summary…", phase = "generating"))
        val perNote = budget / max(1, notes.size)
        val combined = notes.joinToString("\n\n") { truncateToTokens(it, perNote) }
        val text = engine.chat(SUMMARIZE_COMBINE, combined, onToken = onToken)
        val note = if (condensed) "Long document: the key sentences from every page were summarized in parts, then combined."
        else "Summarized in ${chunks.size} parts, then combined."
        return LlmResult(text, note)
    }

    private suspend fun translate(engine: LlmEngine, text: String, targetLang: String, onToken: ((String, String) -> Unit)?, onProgress: (AiProgress) -> Unit): LlmResult {
        val lang = LANGUAGE_NAMES[targetLang] ?: targetLang.ifEmpty { "Spanish" }
        val budget = max(300, inputBudget(engine.contextTokens, 0) / 2)
        var parts = splitLongText(normalizeWhitespace(text), budget)
        val truncated = parts.size > MAX_TRANSLATE_PARTS
        if (truncated) parts = parts.take(MAX_TRANSLATE_PARTS)
        var done = ""
        for ((i, part) in parts.withIndex()) {
            ensureActive()
            onProgress(AiProgress(if (parts.size > 1) "Translating part ${i + 1} of ${parts.size}…" else "Translating…", i + 1, parts.size, "generating"))
            val prefix = if (done.isNotEmpty()) "$done\n\n" else ""
            val piece = engine.chat(translatePrompt(lang), part, onToken = onToken?.let { cb -> { _: String, full: String -> cb("", "$prefix$full") } })
            done = "$prefix${piece.trim()}"
        }
        return LlmResult(done, if (truncated) "Only the first $MAX_TRANSLATE_PARTS parts were translated." else "")
    }

    private suspend fun questions(engine: LlmEngine, pages: List<AiPage>, order0: Int, count0: Int, relatedNotes0: List<String>, onProgress: (AiProgress) -> Unit): LlmResult {
        val order = order0.coerceIn(1, 3)
        val count = count0.coerceIn(1, 20)
        val notes = relatedNotes0.map { normalizeWhitespace(it) }.filter { it.isNotEmpty() }.take(20)
        val budget = inputBudget(engine.contextTokens, 250 * count + 200 + estimateTokens(notes.joinToString("\n")))
        val excerpts = spreadPassages(pages, budget)
        onProgress(AiProgress("Writing questions…", phase = "generating"))
        val raw = engine.chat(questionsPrompt(count, order, notes), "Document excerpts:\n$excerpts", json = true, schema = QUESTIONS_SCHEMA)
        val (parsed, structured) = parseQuestionsReply(raw, order, count, pages, notes)
        if (parsed.isEmpty()) return LlmResult(raw.trim().ifEmpty { "The model returned no questions." }, questions = emptyList(), order = order)
        return LlmResult(
            Basic.formatQuestionsText(order, parsed), if (structured) "" else "The model didn't return structured questions, so its numbered list was used.",
            parsed, order,
        )
    }
}
