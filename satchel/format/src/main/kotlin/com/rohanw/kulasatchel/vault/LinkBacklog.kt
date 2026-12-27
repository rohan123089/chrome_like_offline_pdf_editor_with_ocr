package com.rohanw.kulasatchel.vault

/**
 * Links that were saved but never read: which ones to try next, and how what was found goes into the note.
 * Pure text work. A card that can't be read is tried on [MAX_TRIES] different days, then left for a person.
 */
object LinkBacklog {
    const val MAX_TRIES = 4
    const val TO_READ = "Read/To read.md"

    private val READ_ALREADY = Regex("(?m)^## (Summary|Description|Recipe|Places|Key points)\\b|\\[Open on (YouTube|Instagram|TikTok|X)]")

    private fun social(text: String) = KeepFormat.urlsIn(text).firstOrNull { SocialExtract.platformOf(it) != "other" }

    /** The post on this Inbox or Keep card that still needs reading today, or null. */
    fun due(text: String, today: String): String? {
        val (fm, body) = Frontmatter.split(text)
        if (fm["archived"] == "true" || fm["trashed"] == "true" || fm["status"] == "archived") return null
        if (fm["privacy"].orEmpty().let { it.isNotEmpty() && it != "open" }) return null
        if ("let-go" in Frontmatter.parseList(fm["labels"]) || READ_ALREADY.containsMatchIn(body)) return null
        if ((fm["link_tries"]?.toIntOrNull() ?: 0) >= MAX_TRIES || fm["link_tried"] == today) return null
        return social("${fm["url"].orEmpty()}\n$body")
    }

    fun failed(text: String, today: String): String = Frontmatter.setFields(
        text, mapOf("link_tries" to "${(Frontmatter.split(text).first["link_tries"]?.toIntOrNull() ?: 0) + 1}", "link_tried" to today),
    )

    /** Adds what was found under the card's own words, and names the card when its title was only the address. */
    fun withInfo(text: String, markdown: String, title: String, labels: List<String>): String {
        if (text.contains(markdown.take(60))) return text
        val card = KeepFormat.parseCard(text)
        val rest = card.body.lines().dropWhile { it.isBlank() }.drop(1).joinToString("\n").trim()
        val titleIsUrl = card.title.startsWith("http", ignoreCase = true) ||
            Regex(""".+ on (Instagram|TikTok|X|Twitter):.*""").matches(card.title)
        val body = if (titleIsUrl && title.isNotBlank()) {
            title + if (rest.isNotEmpty() && rest != card.title) "\n\n$rest" else ""
        } else {
            card.body.trimEnd()
        }
        val next = KeepFormat.withMarkdownBody(text, "$body\n\n$markdown")
        val all = (card.labels + labels).distinct()
        return if (all == card.labels) next else KeepFormat.withLabels(next, all)
    }

    private val PLACES = Regex("(?ms)^(#{2,3} Places\\s*\\n)(.*?)(?=^#{1,3} |\\z)")
    private val PLACE = Regex("(?m)^(\\s*[-*] )\\*\\*([^*\\[\\]\\n]{2,80})\\*\\*(\\s*\\(([^()\\n]{2,60})\\))?")

    /** Each place named in a post opens in Maps, searched by its name and area. A search never pins the wrong spot silently. */
    fun withMaps(markdown: String): String = PLACES.replace(markdown) { m ->
        m.groupValues[1] + PLACE.replace(m.groupValues[2]) { p ->
            val query = java.net.URLEncoder.encode(listOf(p.groupValues[2], p.groupValues[4]).filter { it.isNotEmpty() }.joinToString(" ").trim(' ', ':'), "UTF-8")
            "${p.groupValues[1]}[**${p.groupValues[2]}**](https://www.google.com/maps/search/?api=1&query=$query)${p.groupValues[3]}"
        }
    }

    private val LINE = Regex("^\\s*[-*]\\s\\[ ]\\s+\\[([^\\]]*)]\\((https?://[^\\s)]+)\\)(.*)$")

    private fun bare(title: String, url: String): Boolean {
        fun flat(s: String) = s.replace(Regex("^https?://(www\\.)?", RegexOption.IGNORE_CASE), "").trimEnd('/', '…', '.')
        return flat(url).startsWith(flat(title.trim()), ignoreCase = true)
    }

    /** Posts on Calm Ports' To read list that are still only an address. */
    fun unreadLines(note: String): List<String> = note.lines().mapNotNull { LINE.matchEntire(it.trimEnd()) }
        .filter { bare(it.groupValues[1], it.groupValues[2]) && SocialExtract.platformOf(it.groupValues[2]) != "other" }
        .map { it.groupValues[2] }.distinct()

    /** Names those lines, and groups them (`#recipe`, `#place`) unless a person already did. Null when nothing matched. */
    fun nameLines(note: String, url: String, title: String, labels: List<String>): String? {
        val name = title.replace(Regex("\\s+"), " ").replace('[', '(').replace(']', ')').trim().take(160)
        val tag = when { "recipe" in labels && "places" in labels -> ""; "recipe" in labels -> " #recipe"; "places" in labels -> " #place"; else -> "" }
        var hit = false
        val out = note.split("\n").joinToString("\n") { line ->
            val m = LINE.matchEntire(line.trimEnd('\r')) ?: return@joinToString line
            if (m.groupValues[2] != url || !bare(m.groupValues[1], url)) return@joinToString line
            hit = true
            val rest = m.groupValues[3]
            "- [ ] [${name.ifEmpty { m.groupValues[1] }}]($url)${if (Regex("\\s#[a-z]").containsMatchIn(rest)) "" else tag}$rest" + if (line.endsWith("\r")) "\r" else ""
        }
        return if (hit) out else null
    }
}
