package com.rohanw.pdfeditor.ai

import com.rohanw.pdfeditor.ai.AiText.locateQuotePage
import com.rohanw.pdfeditor.ai.AiText.normalizePages
import com.rohanw.pdfeditor.ai.AiText.normalizeWhitespace
import com.rohanw.pdfeditor.ai.AiText.splitSentences
import com.rohanw.pdfeditor.ai.AiText.tokenize
import kotlin.math.ln
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** A generated study question, before it goes into a deck. */
data class GenQuestion(
    val order: Int,
    val type: String,
    val prompt: String,
    val answer: String,
    val choices: List<String> = emptyList(),
    val sourcePage: Int? = null,
    val sourceText: String = "",
    val related: List<String> = emptyList(),
    val focus: String? = null,
)

/** What an engine returns for one action. */
data class BasicResult(val text: String, val empty: Boolean, val questions: List<GenQuestion>? = null, val order: Int? = null)

/** Port of the desktop "Quick" engine (`core/aiEngines/basic.js`): offline, no model. */
object Basic {
    data class Keyword(val word: String, val count: Int)

    fun topKeywords(text: String, limit: Int = 8): List<Keyword> {
        val counts = LinkedHashMap<String, Int>()
        for (t in tokenize(text)) counts[t] = (counts[t] ?: 0) + 1
        return counts.entries.sortedWith(compareByDescending<Map.Entry<String, Int>> { it.value }.thenBy { it.key })
            .take(limit).map { Keyword(it.key, it.value) }
    }

    private fun lengthBonus(len: Int) = if (len in 41..279) 1.15 else if (len >= 280) 0.85 else 0.95

    private fun scoreSentence(sentence: String, docFreq: Map<String, Int>): Double {
        val tokens = tokenize(sentence)
        if (tokens.isEmpty()) return 0.0
        val score = tokens.sumOf { docFreq[it] ?: 0 }.toDouble()
        return score / tokens.size * lengthBonus(sentence.length)
    }

    private const val TEXTRANK_MAX_NODES = 300

    /** TextRank: sentences are nodes, edges weigh shared words, PageRank finds the central ones. */
    fun textRankScores(sentences: List<String>, damping: Double = 0.85, iterations: Int = 30): DoubleArray {
        val n = sentences.size
        if (n <= 2) return DoubleArray(n) { 1.0 }
        val sets = sentences.map { tokenize(it).toSet() }
        val weights = Array(n) { DoubleArray(n) }
        val outSum = DoubleArray(n)
        for (i in 0 until n) {
            for (j in i + 1 until n) {
                val a = sets[i]
                val b = sets[j]
                if (a.size < 2 || b.size < 2) continue
                val shared = a.count { it in b }
                if (shared == 0) continue
                val w = shared / (ln(a.size.toDouble()) + ln(b.size.toDouble()))
                weights[i][j] = w; weights[j][i] = w
                outSum[i] += w; outSum[j] += w
            }
        }
        var scores = DoubleArray(n) { 1.0 }
        repeat(iterations) {
            val next = DoubleArray(n)
            for (i in 0 until n) {
                var sum = 0.0
                for (j in 0 until n) if (weights[j][i] != 0.0 && outSum[j] != 0.0) sum += weights[j][i] / outSum[j] * scores[j]
                next[i] = 1 - damping + damping * sum
            }
            scores = next
        }
        return scores
    }

    /** Key sentences in document order. */
    fun rankSentences(text: String, maxSentences: Int): List<String> {
        val cleaned = normalizeWhitespace(text)
        val sentences = splitSentences(cleaned)
        if (sentences.isEmpty()) return emptyList()
        val docFreq = HashMap<String, Int>()
        for (t in tokenize(cleaned)) docFreq[t] = (docFreq[t] ?: 0) + 1
        data class C(val sentence: String, val index: Int, val freq: Double)
        var candidates = sentences.mapIndexed { i, s -> C(s, i, scoreSentence(s, docFreq)) }
        if (candidates.size > TEXTRANK_MAX_NODES) {
            candidates = candidates.sortedWith(compareByDescending<C> { it.freq }.thenBy { it.index })
                .take(TEXTRANK_MAX_NODES).sortedBy { it.index }
        }
        val ranks = textRankScores(candidates.map { it.sentence })
        return candidates.mapIndexed { i, c -> c to ranks[i] * lengthBonus(c.sentence.length) }
            .sortedWith(compareByDescending<Pair<C, Double>> { it.second }.thenBy { it.first.index })
            .take(max(1, maxSentences))
            .sortedBy { it.first.index }
            .map { it.first.sentence }
    }

    fun summarizeText(text: String, maxSentences: Int = 5): BasicResult {
        val cleaned = normalizeWhitespace(text)
        if (cleaned.isEmpty()) return BasicResult("No extractable text found. Run OCR on scanned pages, then try again.", true)
        if (splitSentences(cleaned).isEmpty()) return BasicResult(cleaned.take(800), false)
        val keywords = topKeywords(cleaned, 6).joinToString(", ") { it.word }
        val body = rankSentences(cleaned, maxSentences).joinToString(" ")
        return BasicResult("Key terms: ${keywords.ifEmpty { "(none)" }}\n\nSummary:\n$body", false)
    }

    fun explainSelection(text: String): BasicResult {
        val snippet = normalizeWhitespace(text)
        if (snippet.isEmpty()) return BasicResult("No text selected. Select text in the PDF (long-press), then Explain.", true)
        val words = tokenize(snippet)
        val keywords = topKeywords(snippet, 8)
        val sentences = splitSentences(snippet)
        val readingSec = max(1, (words.size / 3.5).roundToInt())
        val lines = listOf(
            "Length: ${snippet.length} characters · ~${words.size} content words · ${max(1, sentences.size)} sentence(s).",
            "Approx. reading time: ~${readingSec}s.",
            if (keywords.isNotEmpty()) "Main terms: ${keywords.joinToString(", ") { "${it.word} (${it.count})" }}." else "Main terms: (sparse text).",
            "",
            "Plain reading of the selection:",
            if (snippet.length > 900) "${snippet.take(900)}…" else snippet,
        )
        return BasicResult(lines.joinToString("\n"), false)
    }

    private val GLOSSARY = mapOf(
        "es" to mapOf(
            "the" to "el/la", "and" to "y", "of" to "de", "to" to "a", "in" to "en", "for" to "para", "with" to "con", "is" to "es",
            "are" to "son", "this" to "este/esta", "that" to "ese/esa", "document" to "documento", "page" to "página", "contract" to "contrato",
            "payment" to "pago", "date" to "fecha", "name" to "nombre", "address" to "dirección", "please" to "por favor", "thank" to "gracias",
            "yes" to "sí", "no" to "no",
        ),
        "fr" to mapOf(
            "the" to "le/la", "and" to "et", "of" to "de", "to" to "à", "in" to "dans", "for" to "pour", "with" to "avec", "is" to "est",
            "are" to "sont", "this" to "ce/cette", "document" to "document", "page" to "page", "contract" to "contrat", "payment" to "paiement",
            "date" to "date", "name" to "nom", "please" to "s'il vous plaît", "thank" to "merci", "yes" to "oui", "no" to "non",
        ),
        "de" to mapOf(
            "the" to "der/die/das", "and" to "und", "of" to "von", "to" to "zu", "in" to "in", "for" to "für", "with" to "mit", "is" to "ist",
            "are" to "sind", "this" to "dieser/diese", "document" to "Dokument", "page" to "Seite", "contract" to "Vertrag",
            "payment" to "Zahlung", "date" to "Datum", "name" to "Name", "please" to "bitte", "thank" to "danke", "yes" to "ja", "no" to "nein",
        ),
    )

    fun translateSelection(text: String, targetLang: String = "es"): BasicResult {
        val snippet = normalizeWhitespace(text)
        val lang = targetLang.lowercase().take(8)
        if (snippet.isEmpty()) return BasicResult("No text selected. Select PDF text first, then Translate.", true)
        val map = GLOSSARY[lang]
            ?: return BasicResult("No offline translator for \"$lang\". Choose Ollama or Online AI in AI settings for full translation.", false)
        val glossed = Regex("\\b([A-Za-z']+)\\b").replace(snippet) { m ->
            val word = m.value
            val hit = map[word.lowercase()] ?: return@replace word
            if (word[0].isUpperCase()) hit.replaceFirstChar { it.uppercase() } else hit
        }
        return BasicResult("Local glossary translation ($lang) — common words only; not a full translator.\n\n$glossed", false)
    }

    fun clampInt(value: Int?, lo: Int, hi: Int, fallback: Int) = value?.coerceIn(lo, hi) ?: fallback

    fun shortenForPrompt(sentence: String, max: Int = 220): String {
        val s = normalizeWhitespace(sentence)
        return if (s.length <= max) s else "${s.take(max - 1)}…"
    }

    fun questionOrderLabel(order: Int) =
        when (order) { 1 -> "1st order — recall / define"; 2 -> "2nd order — compare / explain"; else -> "3rd order — apply / predict" }

    /** Plain-text rendering shared by every engine. */
    fun formatQuestionsText(order: Int, questions: List<GenQuestion>): String {
        val body = questions.mapIndexed { i, q ->
            val lines = mutableListOf("${i + 1}. ${q.prompt}")
            if (q.type == "mcq") q.choices.forEachIndexed { ci, c -> lines += "   ${'A' + ci}) $c" }
            if (q.answer.isNotEmpty()) lines += "   Answer: ${shortenForPrompt(q.answer, 220)}"
            q.sourcePage?.let { lines += "   (page $it)" }
            lines.joinToString("\n")
        }.joinToString("\n\n")
        return "Generated questions (${questionOrderLabel(order)}):\n\n$body"
    }

    private fun makeQuestion(order: Int, prompt: String, focus: String?, support: String?, pages: List<AiPage>): GenQuestion {
        val sourceText = support?.let { normalizeWhitespace(it) }.orEmpty()
        return GenQuestion(
            order = order, type = "short", prompt = prompt, answer = sourceText, focus = focus,
            sourcePage = if (sourceText.isNotEmpty()) locateQuotePage(sourceText, pages) else null, sourceText = sourceText,
        )
    }

    fun generateQuestions(text: String, order0: Int?, count0: Int?, pages0: List<AiPage>?): BasicResult {
        val order = clampInt(order0, 1, 3, 1)
        val count = clampInt(count0, 1, 20, 5)
        val pages = normalizePages(pages0, text)
        val cleaned = normalizeWhitespace(text).ifEmpty { pages.joinToString(" ") { it.text } }
        if (cleaned.isEmpty()) return BasicResult("No extractable text found. Run OCR on scanned pages, then try again.", true, emptyList(), order)
        val sentences = splitSentences(cleaned)
        val questions = ArrayList<GenQuestion>()
        when (order) {
            1 -> {
                val stems = listOf<(String) -> String>(
                    { "What is “$it”?" },
                    { "Define “$it” in the context of this document." },
                    { "Recall: what does “$it” refer to here?" },
                    { "In one sentence, explain what “$it” means." },
                )
                for ((word) in topKeywords(cleaned, max(count * 2, 8))) {
                    if (questions.size >= count) break
                    val supporting = sentences.firstOrNull { word in tokenize(it) }
                    questions += makeQuestion(1, stems[questions.size % stems.size](word), word, supporting, pages)
                }
                for (sentence in sentences) {
                    if (questions.size >= count) break
                    val kw = topKeywords(sentence, 1).firstOrNull()?.word ?: continue
                    if (questions.any { it.focus == kw }) continue
                    questions += makeQuestion(1, "According to the text, what is the key idea about “$kw”?", kw, sentence, pages)
                }
            }
            2 -> {
                val stems = listOf<(String, String) -> String>(
                    { a, b -> "Explain how these ideas connect:\n   A) $a\n   B) $b" },
                    { a, b -> "Compare or contrast:\n   • $a\n   • $b" },
                    { a, b -> "What mechanism or relationship links statement A to B?\n   A) $a\n   B) $b" },
                )
                var i = 0
                while (i < sentences.size - 1 && questions.size < count) {
                    val a = shortenForPrompt(sentences[i], 160)
                    val b = shortenForPrompt(sentences[i + 1], 160)
                    val aTokens = tokenize(sentences[i]).toCollection(LinkedHashSet())
                    val overlap = tokenize(sentences[i + 1]).count { it in aTokens }
                    if (overlap == 0 && (a.length < 40 || b.length < 40) && sentences.size > 4 && i % 2 == 1) { i++; continue }
                    val q = makeQuestion(2, stems[questions.size % stems.size](a, b), aTokens.take(3).joinToString(", "), sentences[i], pages)
                    questions += q.copy(answer = "${sentences[i]} ${sentences[i + 1]}")
                    i++
                }
            }
            else -> {
                val stems = listOf<(String) -> String>(
                    { "Apply this passage to a new situation. What would change?\n   $it" },
                    { "What-if: if one assumption in this passage were false, what would you predict?\n   $it" },
                    { "Predict an outcome or next step based on this evidence:\n   $it" },
                    { "How would you use this information to solve a practical problem?\n   $it" },
                )
                val maxStart = max(0, sentences.size - 2)
                val step = if (maxStart + 1 > count) max(1, (maxStart + 1) / count) else 1
                var i = 0
                while (i <= maxStart && questions.size < count) {
                    val chunk = sentences.subList(i, min(i + 3, sentences.size))
                    if (chunk.size < 2) break
                    val bundle = chunk.joinToString(" ") { shortenForPrompt(it, 120) }
                    val q = makeQuestion(3, stems[questions.size % stems.size](bundle), topKeywords(chunk.joinToString(" "), 2).joinToString(", ") { it.word }, chunk[0], pages)
                    questions += q.copy(answer = chunk.joinToString(" "))
                    i += step
                }
            }
        }
        val list = questions.take(count)
        if (list.isEmpty()) {
            return BasicResult("Not enough extractable text to build questions. Open a text PDF or run OCR, then try again.", true, emptyList(), order)
        }
        return BasicResult(formatQuestionsText(order, list), false, list, order)
    }

    fun answerQuestionLocal(question: String, corpusText: String, pages0: List<AiPage>?, limit: Int = 4): BasicResult {
        val q = normalizeWhitespace(question)
        val corpus = normalizeWhitespace(corpusText)
        if (q.isEmpty()) return BasicResult("Type a question first.", true)
        if (corpus.isEmpty()) return BasicResult("No document text available. Open a PDF with a text layer or run OCR.", true)
        if (tokenize(q).isEmpty()) return BasicResult("Could not parse the question into searchable terms.", true)
        val sentences = splitSentences(corpus)
        val pages = normalizePages(pages0, corpus)
        val ranked = AiText.bm25Rank(q, sentences).take(limit)
        if (ranked.isEmpty()) {
            return BasicResult("No strong matches for “$q”. Try different keywords, or choose Ollama or Online AI in AI settings for deeper answers.", false)
        }
        val answer = ranked.sortedBy { it.index }.mapIndexed { i, r ->
            val page = if (pages.size > 1) locateQuotePage(sentences[r.index], pages) else null
            "${i + 1}. ${sentences[r.index]}${page?.let { " (page $it)" } ?: ""}"
        }.joinToString("\n\n")
        return BasicResult("Question: $q\n\nRelevant passages:\n\n$answer", false)
    }

    fun run(action: AiAction, text: String, pages: List<AiPage>, question: String, targetLang: String, order: Int, count: Int): BasicResult =
        when (action) {
            AiAction.Summarize -> summarizeText(text, 5)
            AiAction.Explain -> explainSelection(text)
            AiAction.Translate -> translateSelection(text, targetLang)
            AiAction.Ask -> answerQuestionLocal(question, text, pages)
            AiAction.Questions -> generateQuestions(text, order, count, pages)
        }
}
