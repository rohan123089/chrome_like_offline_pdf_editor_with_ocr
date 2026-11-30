package com.rohanw.pdfeditor.note

/**
 * Lightweight Obsidian-ish Markdown → sanitized HTML for the tablet Reading view.
 * Extends the block rules used by [com.rohanw.pdfeditor.convert.Conversion.markdownToPdf]
 * with inline emphasis, GFM links, and `[[wikilinks]]`. No Maven markdown dependency.
 */
object MarkdownHtml {

    data class Rendered(val html: String, val title: String)

    fun render(markdown: String, fileName: String = ""): Rendered {
        val raw = markdown.replace("\r\n", "\n")
        val (fm, body) = splitFrontmatter(raw)
        val title = titleFromFrontmatter(fm)
            ?: Regex("^#\\s+(.+)$", RegexOption.MULTILINE).find(body)?.groupValues?.get(1)?.trim()
            ?: fileName.removeSuffix(".md").removeSuffix(".MD").removeSuffix(".txt").removeSuffix(".TXT")
                .ifBlank { "Note" }
        val bodyHtml = blocksToHtml(body.trim())
        val page = """
            <!DOCTYPE html>
            <html><head>
            <meta charset="utf-8">
            <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
            <style>
              :root { color-scheme: light dark; }
              html, body { margin: 0; padding: 0; }
              body {
                font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
                font-size: 16px; line-height: 1.55;
                padding: 20px 22px 80px;
                color: #111827; background: #fafafa;
              }
              @media (prefers-color-scheme: dark) {
                body { color: #e5e7eb; background: #111827; }
                a { color: #93c5fd; }
                code, pre { background: #1f2937; }
                blockquote { border-color: #4b5563; color: #9ca3af; }
              }
              h1, h2, h3, h4 { line-height: 1.25; margin: 1.2em 0 0.45em; font-weight: 700; }
              h1 { font-size: 1.65em; } h2 { font-size: 1.35em; } h3 { font-size: 1.15em; }
              p, ul, ol, pre, blockquote { margin: 0.65em 0; }
              ul, ol { padding-left: 1.4em; }
              li { margin: 0.2em 0; }
              a { color: #2563eb; text-decoration: none; }
              a:hover { text-decoration: underline; }
              a.wikilink { border-bottom: 1px dashed currentColor; }
              code {
                font-family: ui-monospace, Consolas, monospace;
                font-size: 0.92em; padding: 0.1em 0.35em; border-radius: 4px;
                background: #e5e7eb;
              }
              pre {
                padding: 12px 14px; border-radius: 8px; overflow-x: auto;
                background: #e5e7eb; font-size: 0.9em;
              }
              pre code { padding: 0; background: transparent; }
              blockquote {
                margin-left: 0; padding: 0.2em 0 0.2em 0.9em;
                border-left: 3px solid #d1d5db; color: #4b5563;
              }
              hr { border: none; border-top: 1px solid #d1d5db; margin: 1.4em 0; }
              .embed { display: inline-block; padding: 2px 8px; border-radius: 6px;
                background: #e0e7ff; color: #3730a3; font-size: 0.9em; }
              @media (prefers-color-scheme: dark) {
                .embed { background: #312e81; color: #c7d2fe; }
              }
              img { max-width: 100%; height: auto; }
            </style>
            </head><body>$bodyHtml</body></html>
        """.trimIndent()
        return Rendered(page, title)
    }

    private fun splitFrontmatter(text: String): Pair<String, String> {
        if (!text.startsWith("---\n") && !text.startsWith("---\r\n")) return "" to text
        val end = Regex("^---\\s*$", RegexOption.MULTILINE).find(text, 4) ?: return "" to text
        return text.substring(4, end.range.first).trim() to text.substring(end.range.last + 1).trimStart('\n', '\r')
    }

    private fun titleFromFrontmatter(fm: String): String? {
        if (fm.isBlank()) return null
        val m = Regex("""(?m)^title:\s*["']?(.+?)["']?\s*$""").find(fm) ?: return null
        return m.groupValues[1].trim().ifBlank { null }
    }

    private fun blocksToHtml(body: String): String {
        if (body.isBlank()) return "<p></p>"
        val out = StringBuilder()
        val fence = Regex("^```([^\\n]*)\\n?([\\s\\S]*?)```$")
        val heading = Regex("^(#{1,4})\\s+(.+)$")
        val hr = Regex("^(-{3,}|\\*{3,}|_{3,})$")
        val listItem = Regex("^\\s*([-*+]|\\d+\\.)\\s+")
        val quote = Regex("^>\\s?")

        for (block in body.split(Regex("\\n{2,}"))) {
            val t = block.trim()
            if (t.isEmpty()) continue
            val code = fence.find(t)
            if (code != null) {
                val lang = code.groupValues[1].trim()
                val src = code.groupValues[2].removeSuffix("\n")
                out.append("<pre").append(if (lang.isNotEmpty()) " data-lang=\"${escAttr(lang)}\"" else "")
                    .append("><code>").append(esc(src)).append("</code></pre>\n")
                continue
            }
            val h = heading.find(t)
            if (h != null && !t.contains('\n')) {
                val level = h.groupValues[1].length
                val text = h.groupValues[2]
                val id = headingId(text)
                out.append("<h$level id=\"${escAttr(id)}\">").append(inline(text)).append("</h$level>\n")
                continue
            }
            if (hr.matches(t) && !t.contains('\n')) {
                out.append("<hr>\n")
                continue
            }
            val lines = t.split("\n")
            if (lines.all { listItem.containsMatchIn(it) }) {
                val ordered = lines.firstOrNull()?.trimStart()?.firstOrNull()?.isDigit() == true
                out.append(if (ordered) "<ol>\n" else "<ul>\n")
                for (line in lines) {
                    val item = line.replaceFirst(listItem, "")
                    out.append("<li>").append(inline(item)).append("</li>\n")
                }
                out.append(if (ordered) "</ol>\n" else "</ul>\n")
                continue
            }
            if (lines.all { quote.containsMatchIn(it) }) {
                out.append("<blockquote>")
                out.append(inline(lines.joinToString("\n") { it.replaceFirst(quote, "") }))
                out.append("</blockquote>\n")
                continue
            }
            out.append("<p>").append(inline(lines.joinToString("\n"))).append("</p>\n")
        }
        return out.toString()
    }

    /** Heading id roughly matching Obsidian / desktop headingKey. */
    fun headingId(text: String): String =
        text.lowercase()
            .replace(Regex("<[^>]+>"), "")
            .replace(Regex("[^\\p{L}\\p{N}\\s_-]"), "")
            .trim()
            .replace(Regex("\\s+"), "-")

    private fun inline(src: String): String {
        // Protect code spans, then wikilinks/embeds, then MD links, then emphasis.
        val parts = ArrayList<Pair<String, Boolean>>() // text, isProtected
        var i = 0
        val s = src
        while (i < s.length) {
            if (s[i] == '`') {
                val end = s.indexOf('`', i + 1)
                if (end > i) {
                    parts += ("<code>${esc(s.substring(i + 1, end))}</code>" to true)
                    i = end + 1
                    continue
                }
            }
            if (s.startsWith("![[", i) || s.startsWith("[[", i)) {
                val embed = s.startsWith("![[", i)
                val start = if (embed) i + 3 else i + 2
                val end = s.indexOf("]]", start)
                if (end > start) {
                    parts += (wikilinkHtml(s.substring(start, end), embed) to true)
                    i = end + 2
                    continue
                }
            }
            if (s[i] == '[') {
                val mdLink = Regex("""\[([^\]]+)\]\(([^)\s]+)\)""").find(s, i)
                if (mdLink != null && mdLink.range.first == i) {
                    val label = mdLink.groupValues[1]
                    val href = mdLink.groupValues[2]
                    parts += (mdLinkHtml(label, href) to true)
                    i = mdLink.range.last + 1
                    continue
                }
            }
            // take until next special
            var j = i + 1
            while (j < s.length) {
                if (s[j] == '`' || s.startsWith("[[", j) || s.startsWith("![[", j) || s[j] == '[') break
                j++
            }
            parts += (s.substring(i, j) to false)
            i = j
        }
        val buf = StringBuilder()
        for ((chunk, protected) in parts) {
            if (protected) buf.append(chunk) else buf.append(emphasis(escKeepBreaks(chunk)))
        }
        return buf.toString().replace("\n", "<br>\n")
    }

    private fun wikilinkHtml(inner: String, embed: Boolean): String {
        val raw = inner.replace("\\|", "|")
        val bar = raw.indexOf('|')
        val main = if (bar >= 0) raw.substring(0, bar) else raw
        val alias = if (bar >= 0) raw.substring(bar + 1).trim() else ""
        val hash = main.indexOf('#')
        val target = (if (hash >= 0) main.substring(0, hash) else main).trim()
        val sub = if (hash >= 0) main.substring(hash + 1).trim() else ""
        val label = alias.ifBlank { target.ifBlank { sub }.ifBlank { "link" } }
        if (embed) {
            return """<span class="embed" data-embed="${escAttr(target)}" data-subpath="${escAttr(sub)}">${esc(label)}</span>"""
        }
        return """<a href="#" class="wikilink" data-wikilink="${escAttr(target)}" data-subpath="${escAttr(sub)}">${esc(label)}</a>"""
    }

    private fun mdLinkHtml(label: String, href: String): String {
        val h = href.trim()
        return when {
            h.startsWith("http://") || h.startsWith("https://") || h.startsWith("mailto:") ->
                """<a href="${escAttr(h)}">${esc(label)}</a>"""
            h.startsWith("#") ->
                """<a href="${escAttr(h)}">${esc(label)}</a>"""
            else ->
                """<a href="#" class="wikilink" data-wikilink="${escAttr(h)}" data-subpath="">${esc(label)}</a>"""
        }
    }

    private fun emphasis(escaped: String): String {
        var t = escaped
        t = t.replace(Regex("""\*\*(.+?)\*\*"""), "<strong>$1</strong>")
        t = t.replace(Regex("""__(.+?)__"""), "<strong>$1</strong>")
        t = t.replace(Regex("""\*(.+?)\*"""), "<em>$1</em>")
        t = t.replace(Regex("""_(.+?)_"""), "<em>$1</em>")
        t = t.replace(Regex("""~~(.+?)~~"""), "<del>$1</del>")
        return t
    }

    private fun escKeepBreaks(s: String): String = esc(s)

    private fun esc(s: String): String = buildString(s.length) {
        for (c in s) when (c) {
            '&' -> append("&amp;")
            '<' -> append("&lt;")
            '>' -> append("&gt;")
            '"' -> append("&quot;")
            else -> append(c)
        }
    }

    private fun escAttr(s: String): String = esc(s).replace("'", "&#39;")

    fun isNoteName(name: String): Boolean =
        name.endsWith(".md", true) || name.endsWith(".txt", true) ||
            name.endsWith(".markdown", true)

    fun isPdfName(name: String): Boolean = name.endsWith(".pdf", true)
}
