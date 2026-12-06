package com.rohanw.kulasatchel.vault

import java.net.HttpURLConnection
import java.net.URI
import java.nio.charset.Charset

/** Fetches HTML for Saved-page extract (one logged network hop; soft-fail upstream). */
object ArticleFetcher {
    fun fetchHtml(url: String): String? {
        return runCatching {
            val conn = (URI(url).toURL().openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = true
                connectTimeout = 12_000
                readTimeout = 20_000
                setRequestProperty("User-Agent", "KulaSatchel/0.1 (offline reader)")
                requestMethod = "GET"
            }
            if (conn.responseCode !in 200..299) return null
            val bytes = conn.inputStream.readBytes()
            val charset = conn.contentType
                ?.substringAfter("charset=", "")
                ?.substringBefore(';')
                ?.trim()
                ?.takeIf { it.isNotEmpty() }
                ?: "UTF-8"
            String(bytes, Charset.forName(runCatching { charset }.getOrDefault("UTF-8")))
        }.getOrNull()
    }
}
