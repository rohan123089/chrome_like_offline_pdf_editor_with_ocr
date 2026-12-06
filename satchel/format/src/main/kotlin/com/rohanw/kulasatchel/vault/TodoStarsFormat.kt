package com.rohanw.kulasatchel.vault

/**
 * Vault-backed Top-3 stars for today (`Todo/_stars.md`).
 * Synced like any note; desktop still uses localStorage until it reads this file.
 */
object TodoStarsFormat {
    const val PATH = "Todo/_stars.md"
    const val MAX_STARS = 3

    data class Stars(val date: String, val keys: List<String>)

    fun parse(text: String, todayStr: String = TodoFormat.today()): Stars {
        if (text.isBlank()) return Stars(todayStr, emptyList())
        val (fm, _) = Frontmatter.split(text)
        val date = fm["date"].orEmpty().ifBlank { todayStr }
        if (date != todayStr) return Stars(todayStr, emptyList())
        val keys = Frontmatter.parseList(fm["keys"]).filter { it.isNotBlank() }.take(MAX_STARS)
        return Stars(date, keys)
    }

    fun serialize(date: String, keys: List<String>): String {
        val joined = keys.take(MAX_STARS).joinToString(", ") { CaptureFormat.yamlValue(it) }
        return buildString {
            appendLine("---")
            appendLine("type: todo-stars")
            appendLine("date: $date")
            appendLine("keys: [$joined]")
            appendLine("---")
            appendLine()
            appendLine("Top-3 to-dos for $date. Edited by Satchel; desktop may catch up later.")
            appendLine()
        }
    }

    fun toggle(text: String, key: String, todayStr: String = TodoFormat.today()): ToggleResult {
        val cur = parse(text, todayStr).keys.toMutableList()
        if (key in cur) {
            cur.remove(key)
            return ToggleResult(serialize(todayStr, cur), starred = false, keys = cur, full = false)
        }
        if (cur.size >= MAX_STARS) {
            return ToggleResult(text.ifBlank { serialize(todayStr, cur) }, starred = false, keys = cur, full = true)
        }
        cur += key
        return ToggleResult(serialize(todayStr, cur), starred = true, keys = cur, full = false)
    }

    data class ToggleResult(
        val text: String,
        val starred: Boolean,
        val keys: List<String>,
        val full: Boolean,
    )
}
