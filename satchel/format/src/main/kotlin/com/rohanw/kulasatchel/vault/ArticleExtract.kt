package com.rohanw.kulasatchel.vault

/**
 * Lightweight article extract (Readability spirit) from HTML — pure, no Android WebView.
 * Prefer article/main; strip scripts; pull title + paragraphs.
 */
object ArticleExtract {
    data class Article(val title: String, val site: String, val markdown: String, val thin: Boolean)

    fun fromHtml(html: String, url: String = ""): Article {
        val site = runCatching { java.net.URI(url).host.orEmpty() }.getOrDefault("")
        var title = meta(html, "og:title")
            ?: Regex("""<title[^>]*>([^<]+)</title>""", RegexOption.IGNORE_CASE).find(html)?.groupValues?.get(1)?.trim()
            ?: ""
        title = decode(title)

        var bodyHtml = Regex(
            """(?is)<article\b[^>]*>(.*?)</article>""",
        ).find(html)?.groupValues?.get(1)
            ?: Regex("""(?is)<main\b[^>]*>(.*?)</main>""").find(html)?.groupValues?.get(1)
            ?: html

        bodyHtml = bodyHtml
            .replace(Regex("""(?is)<script\b[^>]*>.*?</script>"""), "")
            .replace(Regex("""(?is)<style\b[^>]*>.*?</style>"""), "")
            .replace(Regex("""(?is)<nav\b[^>]*>.*?</nav>"""), "")
            .replace(Regex("""(?is)<footer\b[^>]*>.*?</footer>"""), "")
            .replace(Regex("""(?is)<aside\b[^>]*>.*?</aside>"""), "")

        val paras = Regex("""(?is)<p\b[^>]*>(.*?)</p>""")
            .findAll(bodyHtml)
            .map { stripTags(it.groupValues[1]).trim() }
            .filter { it.length > 40 }
            .take(80)
            .toList()

        val md = buildString {
            if (title.isNotEmpty()) {
                appendLine("# $title")
                appendLine()
            }
            for (p in paras) {
                appendLine(p)
                appendLine()
            }
        }.trim()

        val thin = paras.size < 2 || md.length < 200
        val fallback = if (md.isBlank()) {
            stripTags(bodyHtml).replace(Regex("\\s+"), " ").trim().take(4000)
        } else md

        return Article(
            title = title.ifBlank { site.ifBlank { "Saved page" } },
            site = site,
            markdown = fallback,
            thin = thin,
        )
    }

    private fun meta(html: String, name: String): String? =
        Regex(
            """<meta[^>]+(?:property|name)=["']$name["'][^>]+content=["']([^"']+)["']""",
            RegexOption.IGNORE_CASE,
        ).find(html)?.groupValues?.get(1)
            ?: Regex(
                """<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']$name["']""",
                RegexOption.IGNORE_CASE,
            ).find(html)?.groupValues?.get(1)

    private fun stripTags(s: String): String =
        decode(s.replace(Regex("""<[^>]+>"""), " ").replace(Regex("""\s+"""), " ").trim())

    private fun decode(s: String): String =
        s.replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">")
            .replace("&quot;", "\"").replace("&#39;", "'").replace("&nbsp;", " ")
}
