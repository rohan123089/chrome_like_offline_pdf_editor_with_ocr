package com.rohanw.kulasatchel.vault

/** Decodes HTML entities (named, decimal and hex numeric) found in og: meta tags and embed HTML. */
object HtmlEntities {
    private val named = mapOf(
        "amp" to "&", "lt" to "<", "gt" to ">", "quot" to "\"", "apos" to "'", "nbsp" to " ",
        "rsquo" to "’", "lsquo" to "‘", "rdquo" to "”", "ldquo" to "“",
        "ndash" to "–", "mdash" to "—", "hellip" to "…", "middot" to "·",
    )
    private val entity = Regex("""&(#[xX][0-9a-fA-F]+|#\d+|[a-zA-Z]+);""")

    fun decode(s: String): String = entity.replace(s) { m ->
        val g = m.groupValues[1]
        when {
            g.startsWith("#x") || g.startsWith("#X") -> codePoint(g.drop(2).toIntOrNull(16)) ?: m.value
            g.startsWith("#") -> codePoint(g.drop(1).toIntOrNull()) ?: m.value
            else -> named[g.lowercase()] ?: m.value
        }
    }

    private fun codePoint(cp: Int?): String? =
        if (cp != null && cp in 1..0x10FFFF && cp !in 0xD800..0xDFFF) String(Character.toChars(cp)) else null
}
