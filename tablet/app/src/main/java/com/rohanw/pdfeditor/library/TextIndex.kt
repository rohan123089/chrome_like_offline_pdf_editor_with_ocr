package com.rohanw.pdfeditor.library

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.io.File
import java.security.MessageDigest
import java.text.Normalizer

@Serializable
data class IndexedDoc(val uri: String, val name: String, val pages: List<String>, val indexedAt: Long)

data class LibraryHit(val uri: String, val name: String, val page: Int, val snippet: String, val matches: Int)

/**
 * Page text for every library file, so search finds words inside PDFs that aren't open
 * (desktop `home/textIndex.js`). Scanned pages use their OCR text.
 */
class TextIndex(context: Context) {
    private val dir = File(context.applicationContext.filesDir, "textindex").apply { mkdirs() }
    private val json = Json { ignoreUnknownKeys = true }
    private val cache = HashMap<String, IndexedDoc>()
    private var loadedAll = false

    private fun key(uri: String) = MessageDigest.getInstance("SHA-1").digest(uri.toByteArray()).joinToString("") { "%02x".format(it) }
    private fun file(uri: String) = File(dir, key(uri) + ".json")

    fun has(uri: String): Boolean = synchronized(cache) { cache.containsKey(uri) } || file(uri).isFile

    suspend fun put(uri: String, name: String, pages: List<String>) = withContext(Dispatchers.IO) {
        val doc = IndexedDoc(uri, name, pages.map { it.replace(Regex("\\s+"), " ").trim() }, System.currentTimeMillis())
        runCatching {
            val f = file(uri)
            val tmp = File(dir, f.name + ".tmp")
            tmp.writeText(json.encodeToString(IndexedDoc.serializer(), doc))
            if (!tmp.renameTo(f)) { f.delete(); tmp.renameTo(f) }
        }
        synchronized(cache) { cache[uri] = doc }
    }

    fun remove(uri: String) {
        file(uri).delete()
        synchronized(cache) { cache.remove(uri) }
    }

    private fun loadAll(): List<IndexedDoc> {
        synchronized(cache) {
            if (!loadedAll) {
                dir.listFiles { f -> f.name.endsWith(".json") }?.forEach { f ->
                    runCatching { json.decodeFromString(IndexedDoc.serializer(), f.readText()) }.getOrNull()?.let { cache[it.uri] = it }
                }
                loadedAll = true
            }
            return cache.values.toList()
        }
    }

    /** Every term must appear on the page. At most [perDoc] pages per file, best first. */
    suspend fun search(query: String, allowed: Set<String>? = null, perDoc: Int = 3, limit: Int = 120): List<LibraryHit> = withContext(Dispatchers.Default) {
        val terms = fold(query).split(' ').filter { it.length >= 2 }
        if (terms.isEmpty()) return@withContext emptyList()
        val hits = ArrayList<LibraryHit>()
        for (doc in loadAll()) {
            if (allowed != null && doc.uri !in allowed) continue
            val docHits = ArrayList<LibraryHit>()
            doc.pages.forEachIndexed { i, text ->
                if (text.isEmpty()) return@forEachIndexed
                val folded = fold(text)
                var total = 0
                for (t in terms) {
                    val n = countOf(folded, t)
                    if (n == 0) return@forEachIndexed
                    total += n
                }
                docHits += LibraryHit(doc.uri, doc.name, i + 1, snippet(text, folded, terms.first()), total)
            }
            hits += docHits.sortedByDescending { it.matches }.take(perDoc)
        }
        hits.sortedWith(compareByDescending<LibraryHit> { it.matches }.thenBy { it.name }).take(limit)
    }

    private fun countOf(hay: String, needle: String): Int {
        var n = 0
        var i = hay.indexOf(needle)
        while (i >= 0 && n < 999) { n++; i = hay.indexOf(needle, i + needle.length) }
        return n
    }

    /** The folded text keeps the same length as the original, so offsets line up. */
    private fun snippet(text: String, folded: String, term: String): String {
        val at = folded.indexOf(term).coerceAtLeast(0)
        val start = (at - 60).coerceAtLeast(0).let { s -> text.lastIndexOf(' ', s).takeIf { it >= 0 && at - it < 90 }?.plus(1) ?: s }
        val end = (at + term.length + 90).coerceAtMost(text.length)
        return (if (start > 0) "…" else "") + text.substring(start, end).trim() + (if (end < text.length) "…" else "")
    }

    companion object {
        /** Lowercase without accents, one char per char. */
        fun fold(s: String): String {
            val sb = StringBuilder(s.length)
            for (c in s) {
                val base = Normalizer.normalize(c.toString(), Normalizer.Form.NFD).firstOrNull() ?: c
                sb.append(if (base.isLetterOrDigit()) base.lowercaseChar() else ' ')
            }
            return sb.toString()
        }
    }
}
