package com.rohanw.kulasatchel.vault

/**
 * Saved-page Markdown helpers (board 8). Highlights use ==...==; notes are blockquotes.
 */
object SavedFormat {
    fun highlight(text: String, selection: String): String? {
        val needle = selection.trim()
        if (needle.isEmpty()) return null
        val idx = text.indexOf(needle)
        if (idx < 0) return null
        if (text.indexOf(needle, idx + 1) >= 0) return null // ambiguous
        return text.substring(0, idx) + "==$needle==" + text.substring(idx + needle.length)
    }

    fun appendNote(text: String, note: String, nowIso: String): String {
        val n = note.trim()
        if (n.isEmpty()) return text
        val block = "\n\n> ($nowIso) $n\n"
        return text.trimEnd() + block
    }

    fun markDone(text: String): String =
        Frontmatter.setFields(text, mapOf("status" to "done"))

    fun savedPageNote(
        title: String,
        body: String,
        url: String,
        site: String,
        deviceTag: String,
        now: java.time.OffsetDateTime = java.time.OffsetDateTime.now(),
    ): Pair<String, String> {
        val slug = CaptureFormat.captureSlug(title.ifBlank { url })
        val stamp = CaptureFormat.captureStamp(now)
        val tag = CaptureFormat.sanitizeDeviceTag(deviceTag)
        val rel = "Saved/$stamp-$tag-$slug.md"
        val note = buildString {
            appendLine("---")
            appendLine("type: saved-page")
            appendLine("tags: [type/saved-page]")
            appendLine("date: ${CaptureFormat.localDate(now)}")
            appendLine("created: ${CaptureFormat.localCreatedIso(now)}")
            appendLine("source: satchel")
            appendLine("status: new")
            if (url.isNotEmpty()) appendLine("url: ${CaptureFormat.yamlValue(url)}")
            if (title.isNotEmpty()) appendLine("title: ${CaptureFormat.yamlValue(title)}")
            if (site.isNotEmpty()) appendLine("site: ${CaptureFormat.yamlValue(site)}")
            appendLine("privacy: open")
            appendLine("---")
            appendLine()
            appendLine(title.ifBlank { url })
            appendLine()
            append(body.trimEnd())
            appendLine()
        }
        return rel to note
    }

    fun parseTitle(text: String): String {
        val (fm, body) = Frontmatter.split(text)
        fm["title"]?.takeIf { it.isNotBlank() }?.let { return it }
        return body.lineSequence().map { it.trim() }.firstOrNull { it.isNotEmpty() && !it.startsWith("#") }
            ?.removePrefix("#")?.trim()
            ?: "Saved page"
    }

    fun parseUrl(text: String): String = Frontmatter.split(text).first["url"].orEmpty()
}
