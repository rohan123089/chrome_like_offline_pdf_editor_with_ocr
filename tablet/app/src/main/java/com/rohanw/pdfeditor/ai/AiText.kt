package com.rohanw.pdfeditor.ai

import kotlin.math.ceil
import kotlin.math.ln

/** Port of the desktop `core/aiText.js`. */
data class AiPage(val page: Int, val text: String)

object AiText {
    val STOPWORDS: Set<String> = (
        "a an the and or but if in on at to for of as is are was were be been being this that these those it its with from by into " +
            "about over after before between under again further then once here there when where why how all any both each few more most " +
            "other some such no nor not only own same so than too very can will just should now you your we our they their he she him her " +
            "what which who whom"
        ).split(Regex("\\s+")).toSet()

    private val WS = Regex("\\s+")

    fun normalizeWhitespace(text: String?): String = (text ?: "").replace(WS, " ").trim()

    fun splitSentences(text: String?): List<String> {
        val cleaned = normalizeWhitespace(text)
        if (cleaned.isEmpty()) return emptyList()
        return cleaned.split(Regex("(?<=[.!?])\\s+|\\n+"))
            .map { it.trim() }
            .filter { it.length > 20 || Regex("[.!?]$").containsMatchIn(it) }
    }

    fun tokenize(text: String?): List<String> =
        (text ?: "").lowercase()
            .replace(Regex("[^a-z0-9\\s'-]", RegexOption.IGNORE_CASE), " ")
            .split(WS)
            .filter { it.length > 2 && it !in STOPWORDS }

    /** ~4 characters per token for English. */
    fun estimateTokens(text: String?): Int = ceil((text ?: "").length / 4.0).toInt()

    data class Ranked(val index: Int, val score: Double)

    /** Okapi BM25, descending by score, zero scores dropped. */
    fun bm25Rank(query: String, docs: List<String>, k1: Double = 1.5, b: Double = 0.75): List<Ranked> {
        val qTokens = tokenize(query).distinct()
        if (qTokens.isEmpty() || docs.isEmpty()) return emptyList()
        val docTokens = docs.map { tokenize(it) }
        val avgLen = (docTokens.sumOf { it.size }.toDouble() / docTokens.size).takeIf { it > 0 } ?: 1.0
        val df = HashMap<String, Int>()
        for (tokens in docTokens) for (t in tokens.toSet()) df[t] = (df[t] ?: 0) + 1
        val n = docs.size
        return docTokens.mapIndexed { index, tokens ->
            val tf = HashMap<String, Int>()
            for (t in tokens) tf[t] = (tf[t] ?: 0) + 1
            var score = 0.0
            for (q in qTokens) {
                val f = tf[q] ?: 0
                if (f == 0) continue
                val d = df[q] ?: 0
                val idf = ln(1 + (n - d + 0.5) / (d + 0.5))
                score += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * tokens.size) / avgLen)))
            }
            Ranked(index, score)
        }.filter { it.score > 0 }.sortedWith(compareByDescending<Ranked> { it.score }.thenBy { it.index })
    }

    fun normalizePages(pages: List<AiPage>?, fallbackText: String = ""): List<AiPage> {
        val list = pages.orEmpty().mapIndexed { i, p -> AiPage(if (p.page > 0) p.page else i + 1, normalizeWhitespace(p.text)) }
            .filter { it.text.isNotEmpty() }
        if (list.isNotEmpty()) return list
        val text = normalizeWhitespace(fallbackText)
        return if (text.isNotEmpty()) listOf(AiPage(1, text)) else emptyList()
    }

    fun pagesToText(pages: List<AiPage>) = pages.joinToString(" ") { it.text }

    private fun looseNormalize(text: String?) = (text ?: "").lowercase().replace(Regex("[^a-z0-9]+"), " ").trim()

    /** True when [quote] appears in [haystack], ignoring case, punctuation and spacing. */
    fun quoteAppearsIn(quote: String?, haystack: String?): Boolean {
        val q = looseNormalize(quote)
        if (q.length < 8) return false
        return looseNormalize(haystack).contains(q)
    }

    fun locateQuotePage(quote: String?, pages: List<AiPage>, preferredPage: Int? = null): Int? {
        if (quote.isNullOrEmpty()) return null
        pages.firstOrNull { it.page == preferredPage }?.let { if (quoteAppearsIn(quote, it.text)) return it.page }
        return pages.firstOrNull { quoteAppearsIn(quote, it.text) }?.page
    }
}
