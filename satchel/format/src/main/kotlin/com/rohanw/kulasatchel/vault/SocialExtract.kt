package com.rohanw.kulasatchel.vault

import java.net.HttpURLConnection
import java.net.URI

/**
 * Pulls the text of a saved reel / short / post (caption, description, YouTube captions) so a
 * model can pull out the recipe, places or a summary. Pure JVM; best effort — logged-out
 * Instagram / X often return nothing, which callers treat as "no key info".
 */
object SocialExtract {
    data class Post(
        val platform: String,
        val title: String = "",
        val author: String = "",
        val description: String = "",
        val transcript: String = "",
        val imageUrl: String = "",
    )

    fun platformOf(url: String): String {
        val host = runCatching { URI(url).host.orEmpty().lowercase().removePrefix("www.").removePrefix("m.") }
            .getOrDefault("")
        return when {
            host == "youtu.be" || host.endsWith("youtube.com") -> "youtube"
            host.endsWith("instagram.com") -> "instagram"
            host.endsWith("tiktok.com") -> "tiktok"
            host == "x.com" || host == "twitter.com" || host.endsWith(".x.com") || host.endsWith(".twitter.com") -> "x"
            else -> "other"
        }
    }

    fun fetch(url: String, log: (String) -> Unit = {}): Post? = when (val p = platformOf(url)) {
        "youtube" -> fetchYoutube(url, log)
        "instagram", "tiktok", "x" -> fetchMeta(url, p, log)
        else -> null
    }

    // ---- YouTube -------------------------------------------------------------------------

    fun youtubeId(url: String): String? {
        val u = runCatching { URI(url) }.getOrNull() ?: return null
        val host = u.host.orEmpty().lowercase().removePrefix("www.").removePrefix("m.")
        val path = u.path.orEmpty()
        val id = when {
            host == "youtu.be" -> path.trim('/').substringBefore('/')
            path.startsWith("/shorts/") || path.startsWith("/embed/") || path.startsWith("/live/") ->
                path.split('/').getOrNull(2).orEmpty()
            else -> Regex("""(?:^|&)v=([\w-]{6,})""").find(u.rawQuery.orEmpty())?.groupValues?.get(1).orEmpty()
        }
        return id.takeIf { it.matches(Regex("""[\w-]{6,20}""")) }
    }

    private fun fetchYoutube(url: String, log: (String) -> Unit): Post? {
        val id = youtubeId(url) ?: return null
        val html = httpGet("https://www.youtube.com/watch?v=$id", maxChars = 3_000_000, log = log)
        var post = html?.let { parseYoutubePlayer(it, id) }
        if (post == null) {
            val o = httpGet("https://www.youtube.com/oembed?url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3D$id&format=json", log = log)
            if (o != null) {
                post = Post(
                    "youtube",
                    title = jsonStr(o, "title"),
                    author = jsonStr(o, "author_name"),
                    imageUrl = "https://i.ytimg.com/vi/$id/hqdefault.jpg",
                )
            }
        }
        if (post == null) return null
        val trackUrl = html?.let { captionTrackUrl(it) }
        val transcript = trackUrl?.let { httpGet(it, log = log) }?.let { parseCaptionXml(it) }.orEmpty()
        return post.copy(transcript = transcript)
    }

    fun parseYoutubePlayer(html: String, id: String): Post? {
        val vd = html.substringAfter("\"videoDetails\":{", "")
        if (vd.isEmpty()) return null
        val title = jsonStr(vd, "title")
        val desc = jsonStr(vd, "shortDescription")
        if (title.isEmpty() && desc.isEmpty()) return null
        return Post(
            "youtube",
            title = title,
            author = jsonStr(vd, "author"),
            description = desc,
            imageUrl = "https://i.ytimg.com/vi/$id/hqdefault.jpg",
        )
    }

    /** Prefer an English caption track; otherwise the first one. */
    fun captionTrackUrl(html: String): String? {
        val tracks = html.substringAfter("\"captionTracks\":[", "").substringBefore("]")
        if (tracks.isBlank()) return null
        val urls = Regex(""""baseUrl":"((?:[^"\\]|\\.)*)"""").findAll(tracks).map { unescapeJson(it.groupValues[1]) }.toList()
        return urls.firstOrNull { it.contains("lang=en") } ?: urls.firstOrNull()
    }

    fun parseCaptionXml(xml: String): String {
        val parts = Regex("""<text[^>]*>(.*?)</text>""", RegexOption.DOT_MATCHES_ALL).findAll(xml)
            .map { decodeEntities(decodeEntities(it.groupValues[1])).replace(Regex("\\s+"), " ").trim() }
            .filter { it.isNotEmpty() }
            .toList()
        return parts.joinToString(" ").take(12_000)
    }

    /** WebVTT subtitles (yt-dlp output) -> plain text. Rolling auto-captions repeat lines; adjacent repeats are dropped. */
    fun parseVtt(vtt: String): String {
        val out = ArrayList<String>()
        var last = ""
        for (raw in vtt.lineSequence()) {
            val line = raw.trim()
            if (line.isEmpty() || line == "WEBVTT" || line.contains("-->") ||
                line.startsWith("Kind:") || line.startsWith("Language:") || line.startsWith("NOTE") ||
                line.all { it.isDigit() }
            ) continue
            val clean = decodeEntities(line.replace(Regex("<[^>]+>"), "")).trim()
            if (clean.isEmpty() || clean == last) continue
            out += clean
            last = clean
        }
        return out.joinToString(" ").take(12_000)
    }

    // ---- Instagram / TikTok / X (page meta tags) -----------------------------------------

    private fun fetchMeta(url: String, platform: String, log: (String) -> Unit): Post? = when (platform) {
        "tiktok" -> fetchTiktok(url, log) ?: fetchOg(url, platform, log)
        "x" -> fetchX(url, log) ?: fetchOg(url, platform, log)
        else -> fetchInstagram(url, log)
    }

    /** TikTok's public oEmbed: title is the caption. No key. */
    private fun fetchTiktok(url: String, log: (String) -> Unit): Post? {
        val j = httpGet("https://www.tiktok.com/oembed?url=" + java.net.URLEncoder.encode(url, "UTF-8"), log = log) ?: return null
        val caption = jsonStr(j, "title")
        if (caption.isBlank()) return null
        return Post("tiktok", title = caption.lineSequence().first().take(90), author = jsonStr(j, "author_name"),
            description = caption, imageUrl = jsonStr(j, "thumbnail_url"))
    }

    /** X / Twitter public oEmbed: the tweet text is the <p> inside the returned blockquote. No key. */
    private fun fetchX(url: String, log: (String) -> Unit): Post? {
        val j = httpGet("https://publish.twitter.com/oembed?omit_script=1&url=" + java.net.URLEncoder.encode(url, "UTF-8"), log = log) ?: return null
        val text = tweetTextFromOembedHtml(jsonStr(j, "html"))
        if (text.isBlank()) return null
        return Post("x", title = text.take(90), author = jsonStr(j, "author_name"), description = text)
    }

    fun tweetTextFromOembedHtml(html: String): String {
        val p = Regex("""<p[^>]*>(.*?)</p>""", RegexOption.DOT_MATCHES_ALL).find(html)?.groupValues?.get(1).orEmpty()
        return decodeEntities(p.replace(Regex("""<br\s*/?>"""), "\n").replace(Regex("<[^>]+>"), "")).trim()
    }

    /**
     * Instagram has no free logged-out API. Two free tricks, both best effort:
     * 1) the page's og tags, which Instagram serves to link-preview crawlers;
     * 2) the public /embed/captioned/ page, which includes the caption.
     */
    private fun fetchInstagram(url: String, log: (String) -> Unit): Post? {
        fetchOg(url, "instagram", log, userAgent = "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)")
            ?.takeIf { it.description.isNotBlank() }?.let { return it }
        val base = url.substringBefore('?').trimEnd('/')
        val html = httpGet("$base/embed/captioned/", maxChars = 600_000, log = log) ?: return null
        val caption = instagramEmbedCaption(html)
        if (caption.isBlank()) return null
        return Post("instagram", title = caption.lineSequence().first().take(90), description = caption)
    }

    fun instagramEmbedCaption(html: String): String {
        val block = Regex(""""Caption"[^>]*>(.*?)<div class="CaptionComments""", RegexOption.DOT_MATCHES_ALL)
            .find(html)?.groupValues?.get(1) ?: return ""
        val noUser = block.replace(Regex("""(?s)<a class="CaptionUsername".*?</a>"""), "")
        return decodeEntities(noUser.replace(Regex("""<br\s*/?>"""), "\n").replace(Regex("<[^>]+>"), "")).trim()
    }

    private fun fetchOg(url: String, platform: String, log: (String) -> Unit, userAgent: String? = null): Post? {
        val p = LinkPreview.fetch(url, timeoutMs = 6_000, log = log, userAgent = userAgent) ?: return null
        val caption = if (platform == "instagram") instagramCaption(p.description) else p.description.trim()
        val author = if (platform == "instagram") {
            Regex("""- (.+?) on [^:]+:""").find(p.description)?.groupValues?.get(1).orEmpty()
        } else ""
        if (caption.isBlank() && p.title.isBlank()) return null
        return Post(platform, title = p.title, author = author, description = caption, imageUrl = p.imageUrl)
    }

    /** Instagram og:description looks like `12 likes, 3 comments - user on May 1, 2024: "caption".` */
    fun instagramCaption(og: String): String {
        val m = Regex("""^[\d.,KkMm]+ likes?, [\d.,KkMm]+ comments? - .+? on [^:]+: ["“](.*)["”]\.?\s*$""", RegexOption.DOT_MATCHES_ALL)
            .find(og.trim())
        return (m?.groupValues?.get(1) ?: og).trim()
    }

    // ---- Prompt ---------------------------------------------------------------------------

    const val SYSTEM_PROMPT =
        "You extract the key information from a saved social video or post, using only its caption/" +
            "description and transcript. Reply in Markdown with ONLY the sections that apply, no preamble:\n" +
            "## Summary — 1-2 sentences, always.\n" +
            "## Recipe — only if a recipe is actually described: ### Ingredients (bullets with quantities when given), " +
            "### Steps (numbered).\n" +
            "## Places — only if specific places are named: bullets like **Name** (city or area, when known) — what to get / why. Use the exact name of the place.\n" +
            "## Key points — bullets for other useful tips, products or lists.\n" +
            "Never invent details that are not in the text. If the text is too thin, say so in the summary."

    fun userPrompt(post: Post): String = buildString {
        appendLine("Platform: ${post.platform}")
        if (post.title.isNotBlank()) appendLine("Title: ${post.title}")
        if (post.author.isNotBlank()) appendLine("Author: ${post.author}")
        if (post.description.isNotBlank()) {
            appendLine()
            appendLine("Description / caption:")
            appendLine(post.description.take(6_000))
        }
        if (post.transcript.isNotBlank()) {
            appendLine()
            appendLine("Transcript (auto captions):")
            appendLine(post.transcript.take(12_000))
        }
    }

    // ---- helpers --------------------------------------------------------------------------

    private fun httpGet(url: String, maxChars: Int = 400_000, log: (String) -> Unit = {}): String? {
        log("social GET $url")
        return runCatching {
            val conn = (URI(url).toURL().openConnection() as HttpURLConnection).apply {
                connectTimeout = 6_000
                readTimeout = 8_000
                instanceFollowRedirects = true
                setRequestProperty(
                    "User-Agent",
                    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
                )
                setRequestProperty("Accept-Language", "en-US,en;q=0.9")
                setRequestProperty("Cookie", "CONSENT=YES+1; SOCS=CAI")
            }
            try {
                if (conn.responseCode !in 200..299) null
                else conn.inputStream.bufferedReader().use { it.readText().take(maxChars) }
            } finally {
                conn.disconnect()
            }
        }.getOrNull()
    }

    fun jsonStr(json: String, key: String): String {
        val m = Regex(""""${Regex.escape(key)}":"((?:[^"\\]|\\.)*)"""", RegexOption.DOT_MATCHES_ALL).find(json)
            ?: return ""
        return unescapeJson(m.groupValues[1])
    }

    fun unescapeJson(s: String): String {
        if (!s.contains('\\')) return s
        val out = StringBuilder()
        var i = 0
        while (i < s.length) {
            val c = s[i]
            if (c != '\\' || i + 1 >= s.length) { out.append(c); i++; continue }
            when (val n = s[i + 1]) {
                'n' -> { out.append('\n'); i += 2 }
                'r' -> { out.append('\r'); i += 2 }
                't' -> { out.append('\t'); i += 2 }
                'u' -> {
                    val hex = s.substring(i + 2, minOf(i + 6, s.length))
                    val cp = hex.toIntOrNull(16)
                    if (hex.length == 4 && cp != null) { out.append(cp.toChar()); i += 6 } else { out.append(n); i += 2 }
                }
                else -> { out.append(n); i += 2 } // \" \\ \/
            }
        }
        return out.toString()
    }

    private fun decodeEntities(s: String): String = HtmlEntities.decode(s)

    /**
     * A readable note title: drops the "Name on Instagram:" wrapper, hashtags and quote marks, and cuts
     * at a word boundary (never mid-word) with an ellipsis.
     */
    fun cleanTitle(post: Post, max: Int = 80): String {
        var t = HtmlEntities.decode(post.title).trim()
        t = Regex("""^.+? on (?:Instagram|TikTok|X|Twitter)\s*:\s*""").replace(t, "")
        if (t.isBlank()) t = post.description.lineSequence().firstOrNull { it.isNotBlank() }.orEmpty()
        t = t.trim().trim('"', '\u201C', '\u201D', ' ')
        t = t.replace(Regex("""#\S+"""), " ").replace(Regex("""\s+"""), " ").trim()
        if (t.length > max) {
            val cut = t.take(max)
            t = (if (cut.contains(' ') && t[max] != ' ') cut.substringBeforeLast(' ') else cut)
                .trimEnd(',', ';', ':', '-', ' ') + "\u2026"
        }
        return t
    }
}
