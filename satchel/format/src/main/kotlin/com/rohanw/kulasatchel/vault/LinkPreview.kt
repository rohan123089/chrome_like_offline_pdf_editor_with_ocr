package com.rohanw.kulasatchel.vault

import java.net.HttpURLConnection
import java.net.URI

/**
 * One logged link-preview fetch (Shelf Net.call spirit; desktop single logged network function).
 * Short timeout; failure leaves a plain link card.
 */
object LinkPreview {
    data class Preview(
        val title: String,
        val description: String,
        val site: String,
        val imageUrl: String = "",
    )

    typealias Result = Preview

    fun fetch(url: String, timeoutMs: Long = 4_000, log: (String) -> Unit = {}, userAgent: String? = null): Preview? {
        log("link-preview GET $url")
        return runCatching {
            val conn = (URI(url).toURL().openConnection() as HttpURLConnection).apply {
                connectTimeout = timeoutMs.toInt()
                readTimeout = timeoutMs.toInt()
                instanceFollowRedirects = true
                requestMethod = "GET"
                setRequestProperty("User-Agent", userAgent ?: "KulaSatchel/0.1")
            }
            try {
                if (conn.responseCode !in 200..299) {
                    log("link-preview fail status=${conn.responseCode}")
                    return null
                }
                val html = conn.inputStream.bufferedReader().use { it.readText().take(200_000) }
                val title = meta(html, "og:title")
                    ?: Regex("""<title[^>]*>([^<]+)</title>""", RegexOption.IGNORE_CASE).find(html)?.groupValues?.get(1)?.trim()
                    ?: ""
                val description = meta(html, "og:description") ?: meta(html, "description") ?: ""
                val imageUrl = meta(html, "og:image").orEmpty().let { absUrl(url, decode(it)) }
                val host = runCatching { URI(url).host.orEmpty() }.getOrDefault("")
                Preview(
                    title = decode(title),
                    description = decode(description),
                    site = host,
                    imageUrl = imageUrl,
                )
            } finally {
                conn.disconnect()
            }
        }.onFailure { log("link-preview error ${it.message}") }.getOrNull()
    }

    /** Download a public http(s) image once (for storing under Inbox/_attachments). Caps size. */
    fun downloadBytes(url: String, timeoutMs: Long = 6_000, maxBytes: Int = 1_500_000, log: (String) -> Unit = {}): ByteArray? {
        if (!url.startsWith("http://", true) && !url.startsWith("https://", true)) return null
        log("link-preview image GET $url")
        return runCatching {
            val conn = (URI(url).toURL().openConnection() as HttpURLConnection).apply {
                connectTimeout = timeoutMs.toInt()
                readTimeout = timeoutMs.toInt()
                instanceFollowRedirects = true
                requestMethod = "GET"
                setRequestProperty("User-Agent", "KulaSatchel/0.1")
            }
            try {
                if (conn.responseCode !in 200..299) return null
                val bytes = conn.inputStream.readBytes()
                if (bytes.size > maxBytes) null else bytes
            } finally {
                conn.disconnect()
            }
        }.getOrNull()
    }

    private fun absUrl(pageUrl: String, raw: String): String {
        val s = raw.trim()
        if (s.isEmpty()) return ""
        if (s.startsWith("http://", true) || s.startsWith("https://", true)) return s
        return runCatching { URI(pageUrl).resolve(s).toString() }.getOrDefault(s)
    }

    private fun meta(html: String, name: String): String? {
        val og = Regex(
            """<meta[^>]+property=["']$name["'][^>]+content=["']([^"']+)["']""",
            RegexOption.IGNORE_CASE,
        ).find(html)?.groupValues?.get(1)
        if (og != null) return og
        return Regex(
            """<meta[^>]+(?:name|property)=["']$name["'][^>]+content=["']([^"']+)["']""",
            RegexOption.IGNORE_CASE,
        ).find(html)?.groupValues?.get(1)
            ?: Regex(
                """<meta[^>]+content=["']([^"']+)["'][^>]+(?:name|property)=["']$name["']""",
                RegexOption.IGNORE_CASE,
            ).find(html)?.groupValues?.get(1)
    }

    private fun decode(s: String): String =
        s.replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&#39;", "'")
}
