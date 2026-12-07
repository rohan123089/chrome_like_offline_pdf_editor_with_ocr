package com.rohanw.kulasatchel.vault

/**
 * Keep wall page style in `Keep/_wall.md` (type: keep-page).
 * Matches desktop `js/keep/wallStyle.js` — background + card size.
 * App light/dark stays with Paper & Ink; this note is the desk pattern/size only.
 */
object WallStyleFormat {
    const val PATH = "Keep/_wall.md"
    val BACKGROUNDS = listOf("plain", "dots", "grid")
    val SIZES = listOf("compact", "comfortable", "large")

    data class Style(val background: String = "plain", val size: String = "comfortable")

    fun parse(text: String): Style {
        if (text.isBlank()) return Style()
        val (fm, _) = Frontmatter.split(text)
        val bg = fm["background"].orEmpty().trim().trim('"')
        val size = fm["size"].orEmpty().trim().trim('"')
        return Style(
            background = if (bg in BACKGROUNDS) bg else "plain",
            size = if (size in SIZES) size else "comfortable",
        )
    }

    fun serialize(prev: String, style: Style): String {
        val base = if (prev.isBlank()) "---\ntype: keep-page\n---\n\n" else prev
        return Frontmatter.setFields(
            base,
            mapOf(
                "type" to "keep-page",
                "background" to style.background,
                "size" to style.size,
            ),
        )
    }
}
