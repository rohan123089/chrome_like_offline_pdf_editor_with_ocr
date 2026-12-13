package com.rohanw.kulasatchel.vault

/**
 * Where an Inbox capture can go besides Keep: destination notes, suggestions, and the learned filing rules.
 * Mirrors the desktop's js/inbox/destinations.js, suggest.js and filingRules.js (same files, same trail).
 * The phone only reads `Rules/Filing/`; learning stays on the laptop.
 */
object Routing {
    const val DEST_DIR = "Destinations"
    const val FILING_DIR = "Rules/Filing"

    data class Destination(
        val name: String,
        val rel: String,
        val accepts: List<String>,
        val entry: String,
        val asKind: String,
        val exists: Boolean,
    )

    val STARTERS = listOf(
        Destination("Things to remember", rel("Things to remember"), listOf("note", "remember"), "append-line", "remember", false),
        Destination("Reading list", rel("Reading list"), listOf("link"), "append-line", "reading", false),
        Destination("Liked", rel("Liked"), listOf("link"), "append-section", "liked", false),
    )

    fun safeName(name: String): String =
        name.replace(Regex("""[\\/:*?"<>|#^\[\]]+"""), " ").replace(Regex("\\s+"), " ").trim().take(60)

    fun rel(name: String): String = "$DEST_DIR/${safeName(name)}.md"

    fun newDestination(name: String): Destination =
        Destination(safeName(name), rel(name), listOf("any"), "append-line", "remember", false)

    fun parseDestination(rel: String, text: String): Destination? {
        val fm = Frontmatter.split(text).first
        if (fm["type"]?.trim()?.lowercase() != "destination") return null
        val name = rel.substringAfterLast('/').removeSuffix(".md")
        val accepts = Frontmatter.parseList(fm["accepts"]).ifEmpty { listOf("any") }
        val entry = fm["entry"]?.takeIf { it == "append-line" || it == "append-section" } ?: "append-line"
        val asKind = fm["as"].orEmpty().ifBlank { accepts.firstOrNull { it != "any" } ?: "remember" }
        return Destination(name, rel, accepts, entry, asKind, true)
    }

    fun merge(saved: List<Destination>): List<Destination> {
        val have = saved.map { it.name.lowercase() }.toSet()
        return saved + STARTERS.filter { it.name.lowercase() !in have }
    }

    fun destinationNoteText(d: Destination, today: String): String = listOf(
        "---",
        "type: destination",
        "tags: [type/destination]",
        "accepts: [${d.accepts.joinToString(", ")}]",
        "entry: ${d.entry}",
        "as: ${d.asKind}",
        "created: $today",
        "---",
        "",
        "# ${d.name}",
        "",
    ).joinToString("\n")

    fun accepts(d: Destination, kind: String): Boolean =
        "any" in d.accepts || kind in d.accepts || (kind == "note" && "remember" in d.accepts)

    /** The line or section added to the destination note. */
    fun entryTextFor(d: Destination, captureText: String, capturedRel: String, today: String): String {
        if (d.entry == "append-section") return InboxActions.captureBlock(captureText, capturedRel)
        val item = CaptureFormat.parseCaptureItem(captureText, capturedRel)
        val link = "[[${capturedRel.removeSuffix(".md")}]]"
        val url = if (item.url.isNotBlank()) " ${item.url}" else ""
        val why = if (item.why.isNotBlank()) " — ${item.why.replace(Regex("\\s+"), " ").trim()}" else ""
        return "- $today ${item.title.replace("\n", " ")}$url$why ($link)"
    }

    // ---------- filing rules (read only) ----------

    data class FilingRule(
        val rel: String,
        val trait: String,
        val action: String,
        val target: String,
        val status: String,
        val examples: Int,
        val rejects: Int,
    )

    fun parseFilingRule(rel: String, text: String): FilingRule? {
        val fm = Frontmatter.split(text).first
        if (fm["type"]?.trim() != "filing-rule") return null
        return FilingRule(
            rel = rel,
            trait = Frontmatter.unquote(fm["trait"].orEmpty()),
            action = fm["action"].orEmpty().trim(),
            target = Frontmatter.unquote(fm["target"].orEmpty()),
            status = fm["status"]?.trim() ?: "proposed",
            examples = fm["examples"]?.trim()?.toIntOrNull() ?: 0,
            rejects = fm["rejects"]?.trim()?.toIntOrNull() ?: 0,
        )
    }

    fun hostOf(url: String): String =
        Regex("^https?://([^/:?#]+)", RegexOption.IGNORE_CASE).find(url)?.groupValues?.get(1)?.lowercase()?.removePrefix("www.").orEmpty()

    fun traitsOf(item: CaptureFormat.CaptureItem): List<String> {
        val out = mutableListOf<String>()
        val host = if (item.url.isNotBlank()) hostOf(item.url) else ""
        if (host.isNotEmpty()) out += "host:$host"
        for (l in item.labels) out += "label:${l.lowercase()}"
        return out
    }

    // ---------- suggestions ----------

    /** action: keep | todo | dest | note | folder. `dest` is set for dest, `value` for note and folder. */
    data class Suggestion(
        val action: String,
        val label: String,
        val reason: String,
        val score: Double,
        val dest: Destination? = null,
        val value: String = "",
    )

    private val STOP = setOf("the", "and", "for", "with", "this", "that", "from", "about", "have", "into", "your", "http", "https", "www", "com", "note", "notes")
    private val SOCIAL = setOf("instagram", "tiktok", "youtube", "x")
    private val REMEMBER = Regex("\\b(remember|recommend(ed|ation)?|don'?t forget|idea|quote)\\b", RegexOption.IGNORE_CASE)
    private val DAY_WORD = Regex(
        "\\b(today|tomorrow|tmrw|mon|tue|wed|thu|fri|sat|sun)(day|sday|nesday|rsday|urday)?\\b|\\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.? \\d{1,2}\\b|\\b\\d{4}-\\d{2}-\\d{2}\\b",
        RegexOption.IGNORE_CASE,
    )

    private fun words(s: String): List<String> =
        Regex("[a-z][a-z0-9]{3,}").findAll(s.lowercase()).map { it.value }.filter { it !in STOP }.toList()

    fun suggest(
        item: CaptureFormat.CaptureItem,
        destinations: List<Destination>,
        noteRels: List<String> = emptyList(),
        folders: List<String> = emptyList(),
        rules: List<FilingRule> = emptyList(),
    ): List<Suggestion> {
        val out = mutableListOf<Suggestion>()
        val kind = item.kind
        val text = "${item.title} ${item.body}"
        val unticked = Regex("(?m)^\\s*[-*]\\s\\[ \\]\\s").containsMatchIn(item.body)
        fun dest(name: String) = destinations.firstOrNull { it.name == name }

        // Your learned rules first.
        val traits = traitsOf(item)
        for (r in rules.filter { it.status == "approved" && it.trait in traits && it.rejects <= it.examples }
            .sortedBy { traits.indexOf(it.trait) }) {
            val why = "Your rule: ${describeTrait(r.trait).lowercase()} go to ${if (r.action == "keep") "Keep" else r.target} (${r.examples} times)."
            val score = 0.95 - minOf(0.1, r.rejects * 0.05)
            when (r.action) {
                "keep" -> out += Suggestion("keep", "Keep it", why, score)
                "dest" -> destinations.firstOrNull { it.name == r.target }?.let { out += Suggestion("dest", it.name, why, score, dest = it) }
                "note" -> if (r.target in noteRels) out += Suggestion("note", "Add to ${r.target.removeSuffix(".md")}", why, score, value = r.target)
                "folder" -> if (r.target in folders) out += Suggestion("folder", "File in ${r.target}", why, score, value = r.target)
            }
        }

        if (kind == "list" || unticked) out += Suggestion("todo", "Make to-dos", "It has checklist lines.", 0.9)
        else if (DAY_WORD.containsMatchIn(item.title)) out += Suggestion("todo", "Make a to-do", "It mentions a date.", 0.75)

        val link = kind == "link" || item.url.isNotBlank()
        if (link) {
            val social = item.labels.firstOrNull { it in SOCIAL }
            val liked = dest("Liked")
            val reading = dest("Reading list")
            if (social != null && liked != null) out += Suggestion("dest", liked.name, "A $social link, so it fits Liked.", 0.78, dest = liked)
            if ("recipe" in item.labels && liked != null) out += Suggestion("dest", liked.name, "It was read as a recipe.", 0.8, dest = liked)
            if (reading != null) out += Suggestion("dest", reading.name, "It's a link to read later.", if (social != null) 0.6 else 0.75, dest = reading)
        }
        if (!link && REMEMBER.containsMatchIn(text) && item.body.length < 400) {
            dest("Things to remember")?.let { out += Suggestion("dest", it.name, "It reads like something to remember.", 0.7, dest = it) }
        }
        val textWords = words(text).toSet()
        val starterNames = STARTERS.map { it.name }
        for (d in destinations.filter { it.name !in starterNames }) {
            if (words(d.name).any { it in textWords }) out += Suggestion("dest", d.name, "It mentions “${d.name}”.", 0.8, dest = d)
            else if ("any" !in d.accepts && accepts(d, kind)) out += Suggestion("dest", d.name, "${d.name} takes ${kind}s.", 0.5, dest = d)
        }
        noteRels.map { r -> r to words(r.substringAfterLast('/').removeSuffix(".md")).filter { it in textWords } }
            .filter { it.second.isNotEmpty() }.maxByOrNull { it.second.size }?.let { (r, hit) ->
                out += Suggestion("note", "Add to ${r.removeSuffix(".md")}", "Shares “${hit.first()}” with that note.", 0.55 + minOf(0.1, 0.05 * hit.size), value = r)
            }
        folders.map { f -> f to words(f.substringAfterLast('/')).filter { it in textWords } }
            .filter { it.second.isNotEmpty() }.maxByOrNull { it.second.size }?.let { (f, hit) ->
                out += Suggestion("folder", "File in $f", "Shares “${hit.first()}” with that folder.", 0.52, value = f)
            }

        val seen = mutableSetOf<String>()
        val ranked = out.sortedByDescending { it.score }
            .filter { seen.add("${it.action}:${it.dest?.name ?: it.value}") }
            .take(3).toMutableList()
        if (ranked.size < 3 && ranked.none { it.action == "keep" }) {
            ranked += Suggestion("keep", "Keep it", if (ranked.isEmpty()) "Nothing matched, so Keep is the safe place." else "Nothing else fits better.", 0.3)
        }
        return ranked
    }

    fun describeTrait(trait: String): String {
        val v = trait.substringAfter(':')
        return when (trait.substringBefore(':')) {
            "host" -> "Links from $v"
            "label" -> "Captures labelled #$v"
            else -> trait
        }
    }
}
