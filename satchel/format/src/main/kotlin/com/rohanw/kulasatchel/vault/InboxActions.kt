package com.rohanw.kulasatchel.vault

import java.time.LocalDate

/**
 * Pure helpers for Inbox triage / Add routing — mirrors desktop `js/inbox/actions.js`
 * (`todoLinesFor`, `captureBlock`) without vault I/O.
 */
object InboxActions {
    private val OPEN_ITEM = Regex("""^\s*[-*]\s\[\s\]\s+(.*\S)\s*$""")

    /** One `- [ ]` line per to-do in a capture: unticked checklist lines, else its title. */
    fun todoLinesFor(
        text: String,
        rel: String,
        listId: String = "st",
        labels: List<String> = emptyList(),
        todayStr: String = TodoFormat.today(),
    ): List<String> {
        val item = CaptureFormat.parseCaptureItem(text, rel)
        val back = "[[${rel.removeSuffix(".md")}]]"
        val raw = mutableListOf<String>()
        for (line in item.body.lineSequence()) {
            val m = OPEN_ITEM.matchEntire(line)
            if (m != null) raw += m.groupValues[1]
        }
        if (raw.isEmpty()) raw += item.title
        val tagList = (item.labels + labels).distinct()
        return raw.map { t ->
            val due = TodoFormat.parseWhen(t, todayStr)
            var title = t
            if (due.isNotEmpty()) {
                // Strip a leading day word when parseWhen found one in the whole string —
                // keep the rest of the title as typed when no clear day prefix.
                title = t.replace(Regex("""(?i)^(today|tomorrow|tmrw)\b\s*"""), "").trim()
                    .ifBlank { t }
            }
            val tags = tagList.filter { !title.contains("#$it") }
            val day = if (due.isNotEmpty()) " 📅 $due" else ""
            val tagText = if (tags.isNotEmpty()) " " + tags.joinToString(" ") { "#$it" } else ""
            "- [ ] $title ($back)$day$tagText [list:: $listId]"
        }
    }

    /** Append a capture as a section with a link back (desktop `captureBlock`). */
    fun captureBlock(text: String, rel: String): String {
        val item = CaptureFormat.parseCaptureItem(text, rel)
        val url = item.url.ifBlank {
            CaptureFormat.extractUrl(item.body.lineSequence().firstOrNull().orEmpty())
        }
        val lines = mutableListOf<String>()
        lines += "## ${item.title.replace("\n", " ")}"
        lines += ""
        if (url.isNotEmpty()) {
            val label = if (item.title == url) url else item.title
            lines += "[$label]($url)"
            lines += ""
        }
        if (item.description.isNotBlank() && url.isNotEmpty()) {
            lines += "> ${item.description}"
            lines += ""
        }
        if (item.why.isNotBlank()) {
            lines += item.why
            lines += ""
        }
        val bodyLines = item.body.lineSequence()
            .filter { it.trim().isNotEmpty() && !(url.isNotEmpty() && it.trim() == url) }
            .joinToString("\n")
        val own = if (item.why.isNotBlank() && bodyLines.trim() == item.why.trim()) "" else bodyLines
        if (own.isNotBlank() && own.trim() != item.title) {
            lines += own
            lines += ""
        }
        lines += "Source: [[${rel.removeSuffix(".md")}]]"
        return lines.joinToString("\n")
    }

    fun appendBlock(noteText: String, block: String): String {
        val t = noteText.trimEnd()
        return if (t.isEmpty()) block.trimEnd() + "\n" else t + "\n\n" + block.trimEnd() + "\n"
    }

    fun routedEntry(to: String, asKind: String, by: String = "satchel", nowIso: String = CaptureFormat.localCreatedIso()): String =
        "  - { to: $to, as: $asKind, ts: ${CaptureFormat.yamlValue(nowIso)}, by: $by }"

    /** Parse labels from a free-text field (commas, spaces, optional #). */
    fun parseLabelsField(raw: String): List<String> {
        val out = mutableListOf<String>()
        for (part in raw.split(Regex("""[,\s]+"""))) {
            val l = part.removePrefix("#").trim()
            if (l.isNotEmpty() && l !in out) out += l
        }
        return out
    }
}
