package com.rohanw.pdfeditor.study

import com.rohanw.pdfeditor.ai.GenQuestion
import java.util.Calendar
import java.util.Locale

data class Link(val path: String, val label: String)

class Links(var lecture: Link? = null, var hub: Link? = null, var notes: List<Link> = emptyList())

class Question(
    var id: String,
    var order: Int = 1,
    var type: String = "short",
    var prompt: String = "",
    var answer: String = "",
    var choices: List<String> = emptyList(),
    var correct: String? = null,
    var sourcePage: Int? = null,
    var sourceText: String = "",
    var related: List<Link> = emptyList(),
    var box: Int = 0,
    var right: Int = 0,
    var wrong: Int = 0,
    var last: String = "",
    var due: String = "",
    var added: String = "",
) {
    fun copy() = Question(id, order, type, prompt, answer, choices, correct, sourcePage, sourceText, related, box, right, wrong, last, due, added)
}

class Session(val start: String, var answered: Int = 0, var right: Int = 0, var wrong: Int = 0, val missed: MutableList<String> = mutableListOf(), val generated: MutableList<String> = mutableListOf())

class Deck(
    var pdfName: String,
    var title: String,
    var pageCount: Int,
    var created: String,
    var updated: String = "",
    var course: String = "",
    var links: Links = Links(),
    var covered: List<Int> = emptyList(),
    var questions: MutableList<Question> = mutableListOf(),
    var sessions: MutableList<String> = mutableListOf(),
    var session: Session? = null,
    var extraFrontmatter: String = "",
    var extraTags: List<String> = emptyList(),
)

data class Stats(val total: Int, val new: Int, val missed: Int, val learning: Int, val mastered: Int, val due: Int)

/**
 * Port of the desktop `core/studyDeck.js`: questions practised with Leitner boxes, stored as
 * Obsidian-friendly Markdown. Boxes: 0 new, 1 missed, 2-4 learning, 5 mastered.
 */
object StudyDeck {
    val BOX_DAYS = intArrayOf(0, 0, 1, 3, 7, 21)
    private const val MAX_BOX = 5
    const val LETTERS = "ABCDEFGH"
    private val KNOWN_FM = setOf("type", "date", "course", "lecture", "hub", "status", "tags", "pages", "covered", "questions", "mastered", "missed", "updated")

    private fun pad(n: Int) = n.toString().padStart(2, '0')

    fun ymd(c: Calendar = Calendar.getInstance()) = "${c.get(Calendar.YEAR)}-${pad(c.get(Calendar.MONTH) + 1)}-${pad(c.get(Calendar.DAY_OF_MONTH))}"

    private fun stamp(c: Calendar = Calendar.getInstance()) = "${ymd(c)} ${pad(c.get(Calendar.HOUR_OF_DAY))}:${pad(c.get(Calendar.MINUTE))}"

    private fun addDays(date: String, days: Int): String {
        val (y, m, d) = date.split("-").map { it.toInt() }
        val c = Calendar.getInstance().apply { clear(); set(y, m - 1, d); add(Calendar.DAY_OF_MONTH, days) }
        return ymd(c)
    }

    private fun oneLine(text: String?) = (text ?: "").replace(Regex("\\s+"), " ").trim()

    private fun normalizePrompt(text: String?) =
        oneLine(text).lowercase(Locale.ROOT).replace(Regex("[^a-z0-9 ]+"), "").replace(Regex("\\s+"), " ").trim()

    private fun tokenSet(text: String) = normalizePrompt(text).split(" ").filter { it.length > 2 }.toSet()

    private fun nearDuplicate(a: String, b: String): Boolean {
        val na = normalizePrompt(a)
        val nb = normalizePrompt(b)
        if (na.isEmpty() || nb.isEmpty()) return false
        if (na == nb) return true
        val sa = tokenSet(a)
        val sb = tokenSet(b)
        if (sa.size < 3 || sb.size < 3) return false
        val shared = sa.count { it in sb }
        return shared.toDouble() / (sa.size + sb.size - shared) >= 0.85
    }

    fun baseName(pdfName: String?) = (pdfName ?: "Lecture").replace(Regex("^.*[\\\\/]"), "").replace(Regex("\\.pdf$", RegexOption.IGNORE_CASE), "")

    fun studyFileName(pdfName: String?) = "${baseName(pdfName)} - Study.md"

    fun orderLabel(order: Int) = when (order) { 3 -> "3rd order"; 2 -> "2nd order"; else -> "1st order" }

    fun formatPageRanges(pages: Collection<Int>): String {
        val list = pages.filter { it > 0 }.distinct().sorted()
        val parts = ArrayList<String>()
        var i = 0
        while (i < list.size) {
            var j = i
            while (j + 1 < list.size && list[j + 1] == list[j] + 1) j++
            parts += if (j > i) "${list[i]}-${list[j]}" else "${list[i]}"
            i = j + 1
        }
        return parts.joinToString(", ")
    }

    fun parsePageRanges(text: String?): List<Int> {
        val out = sortedSetOf<Int>()
        for (part in (text ?: "").split(Regex("[,;]"))) {
            val m = Regex("^\\s*(\\d+)\\s*(?:[-–]\\s*(\\d+))?\\s*$").find(part) ?: continue
            val a = m.groupValues[1].toInt()
            val b = m.groupValues[2].ifEmpty { null }?.toInt() ?: a
            val lo = minOf(a, b)
            var p = lo
            while (p <= maxOf(a, b) && p - lo < 5000) { out += p; p++ }
        }
        return out.toList()
    }

    fun wikilink(link: Link?, subpath: String = "", label: String? = null): String {
        if (link == null || link.path.isEmpty()) return ""
        val target = link.path.replace(Regex("\\.md$", RegexOption.IGNORE_CASE), "") + if (subpath.isNotEmpty()) "#$subpath" else ""
        val text = label ?: link.label
        val plain = target.replace(Regex("^.*/"), "")
        return if (text.isNotEmpty() && text != plain) "[[$target|$text]]" else "[[$target]]"
    }

    private fun parseLinks(text: String?): List<Link> =
        Regex("\\[\\[([^\\]|#]+)(?:#[^\\]|]*)?(?:\\|([^\\]]+))?\\]\\]").findAll(text ?: "").map { m ->
            val path = m.groupValues[1].trim()
            Link(path, m.groupValues[2].ifEmpty { path.replace(Regex("^.*/"), "").replace(Regex("\\.md$", RegexOption.IGNORE_CASE), "") }.trim())
        }.toList()

    fun createDeck(pdfName: String?, pageCount: Int = 0, now: Calendar = Calendar.getInstance()): Deck {
        val name = (pdfName ?: "Lecture.pdf").ifEmpty { "Lecture.pdf" }.replace(Regex("^.*[\\\\/]"), "")
        return Deck(pdfName = name, title = baseName(pdfName), pageCount = pageCount, created = ymd(now))
    }

    private fun nextId(questions: List<Question>): String {
        var max = 0
        for (q in questions) Regex("^q(\\d+)$").find(q.id)?.let { max = maxOf(max, it.groupValues[1].toInt()) }
        return "q${max + 1}"
    }

    private fun correctLetter(choices: List<String>, answer: String): String? {
        val a = normalizePrompt(answer)
        val idx = choices.indexOfFirst { normalizePrompt(it) == a }
        if (idx >= 0) return LETTERS[idx].toString()
        val m = Regex("^\\s*([A-H])[).:\\s]", RegexOption.IGNORE_CASE).find(answer) ?: return null
        val letter = m.groupValues[1].uppercase()
        return if (LETTERS.indexOf(letter) < choices.size) letter else null
    }

    /** Adds generated questions, skipping near-duplicates. Returns the ones actually added. */
    fun addQuestions(deck: Deck, questions: List<GenQuestion>, engineLabel: String = "", pages: List<Int> = emptyList(), now: Calendar = Calendar.getInstance()): List<Question> {
        val added = ArrayList<Question>()
        for (raw in questions) {
            val prompt = oneLine(raw.prompt)
            val answer = oneLine(raw.answer)
            if (prompt.isEmpty()) continue
            if ((deck.questions + added).any { nearDuplicate(it.prompt, prompt) }) continue
            var type = if (raw.type in listOf("short", "mcq", "truefalse")) raw.type else "short"
            var choices = emptyList<String>()
            var correct: String? = null
            if (type == "mcq") {
                choices = raw.choices.map { oneLine(it) }.filter { it.isNotEmpty() }.take(LETTERS.length)
                correct = if (choices.size >= 2) correctLetter(choices, answer) else null
                if (correct == null) type = "short"
            } else if (type == "truefalse") {
                val t = when {
                    Regex("^t(rue)?$", RegexOption.IGNORE_CASE).matches(answer) -> "A"
                    Regex("^f(alse)?$", RegexOption.IGNORE_CASE).matches(answer) -> "B"
                    else -> null
                }
                if (t != null) { choices = listOf("True", "False"); correct = t } else type = "short"
            }
            if (type == "short") choices = emptyList()
            val q = Question(
                id = nextId(deck.questions + added),
                order = raw.order.takeIf { it in 1..3 } ?: 1,
                type = type,
                prompt = prompt,
                answer = answer.ifEmpty { if (type == "mcq" && correct != null) choices[LETTERS.indexOf(correct)] else "" },
                choices = choices,
                correct = correct,
                sourcePage = raw.sourcePage?.takeIf { it > 0 },
                sourceText = oneLine(raw.sourceText),
                related = raw.related.filter { it.isNotEmpty() }.map { Link(it, it) },
                added = ymd(now),
            )
            added += q
        }
        deck.questions.addAll(added)
        val pageList = pages.filter { it > 0 }
        deck.covered = (deck.covered + pageList + added.mapNotNull { it.sourcePage }).distinct().sorted()
        if (added.isNotEmpty()) {
            val s = ensureSession(deck, now)
            s.generated += "generated ${added.size}${if (engineLabel.isNotEmpty()) " with $engineLabel" else ""}${if (pageList.isNotEmpty()) " from p. ${formatPageRanges(pageList)}" else ""}"
        }
        return added
    }

    fun statusOf(q: Question) = when {
        q.box == 0 -> "new"
        q.box == 1 -> "missed"
        q.box >= MAX_BOX -> "mastered"
        else -> "learning"
    }

    fun isDue(q: Question, now: Calendar = Calendar.getInstance()) = q.box != 0 && (q.due.isEmpty() || q.due <= ymd(now))

    private fun ensureSession(deck: Deck, now: Calendar): Session = deck.session ?: Session(stamp(now)).also { deck.session = it }

    fun startSession(deck: Deck, now: Calendar = Calendar.getInstance()) = ensureSession(deck, now)

    private fun sessionLine(s: Session): String {
        val parts = mutableListOf(s.start)
        if (s.answered > 0) {
            parts += listOf("${s.answered} answered", "${s.right} right", "${s.wrong} wrong${if (s.missed.isNotEmpty()) " (${s.missed.joinToString(", ")})" else ""}")
        }
        parts += s.generated
        return parts.joinToString(" · ")
    }

    private fun sessionHasActivity(s: Session?) = s != null && (s.answered > 0 || s.generated.isNotEmpty())

    fun endSession(deck: Deck): String? {
        val s = deck.session
        deck.session = null
        if (s == null || !sessionHasActivity(s)) return null
        val line = sessionLine(s)
        deck.sessions = deck.sessions.filterNot { it.startsWith(s.start) }.toMutableList()
        deck.sessions += line
        return line
    }

    fun grade(deck: Deck, id: String, correct: Boolean, now: Calendar = Calendar.getInstance()): Question? {
        val q = deck.questions.firstOrNull { it.id == id } ?: return null
        val today = ymd(now)
        if (correct) {
            q.right += 1
            q.box = minOf(MAX_BOX, maxOf(q.box, 1) + 1)
        } else {
            q.wrong += 1
            q.box = 1
        }
        q.last = today
        q.due = addDays(today, BOX_DAYS[q.box])
        val s = ensureSession(deck, now)
        s.answered += 1
        if (correct) s.right += 1 else {
            s.wrong += 1
            val label = q.id.uppercase()
            if (label !in s.missed) s.missed += label
        }
        return q
    }

    fun removeQuestion(deck: Deck, id: String) = deck.questions.removeAll { it.id == id }

    enum class Mode(val label: String) { Due("Due"), Missed("Missed"), New("New"), All("All") }

    /** Next card for [mode]; due cards come lowest box first, then oldest due date. */
    fun pickNext(deck: Deck, mode: Mode, now: Calendar = Calendar.getInstance(), exclude: Set<String> = emptySet()): Question? {
        val pool = deck.questions.filter { it.id !in exclude }
        val list = when (mode) {
            Mode.New -> pool.filter { it.box == 0 }
            Mode.Missed -> pool.filter { it.box == 1 }
            Mode.All -> pool
            Mode.Due -> pool.filter { isDue(it, now) }
        }
        return list.sortedWith(compareBy<Question> { it.box }.thenBy { it.due }.thenBy { it.id.drop(1).toIntOrNull() ?: 0 }).firstOrNull()
    }

    fun stats(deck: Deck, now: Calendar = Calendar.getInstance()): Stats {
        var new = 0; var missed = 0; var learning = 0; var mastered = 0; var due = 0
        for (q in deck.questions) {
            when (statusOf(q)) { "new" -> new++; "missed" -> missed++; "mastered" -> mastered++; else -> learning++ }
            if (isDue(q, now)) due++
        }
        return Stats(deck.questions.size, new, missed, learning, mastered, due)
    }

    fun uncoveredPages(deck: Deck): List<Int> {
        val covered = deck.covered.toSet()
        return (1..deck.pageCount).filter { it !in covered }
    }

    private class RelatedEntry(val link: Link, val ids: MutableList<String> = mutableListOf(), var missed: Int = 0)

    private fun relatedSummary(deck: Deck): List<RelatedEntry> {
        val map = LinkedHashMap<String, RelatedEntry>()
        for (q in deck.questions) for (r in q.related) {
            val e = map.getOrPut(r.path.lowercase()) { RelatedEntry(r) }
            e.ids += q.id.uppercase()
            if (q.box == 1) e.missed += 1
        }
        return map.values.sortedWith(compareByDescending<RelatedEntry> { it.missed }.thenByDescending { it.ids.size }.thenBy { it.link.label })
    }

    /* ---------------------------------------------------------------- Markdown */

    private fun yamlString(v: String) = "\"${v.replace("\\", "\\\\").replace("\"", "\\\"")}\""

    private fun lecturePath(deck: Deck) = deck.links.lecture ?: Link(deck.pdfName, deck.title)

    private fun tagFor(course: String): String {
        val t = course.trim().replace(Regex("\\s+"), "-").replace(Regex("[^\\w/-]"), "")
        return if (t.isNotEmpty()) "source/$t" else ""
    }

    fun serialize(deck: Deck, now: Calendar = Calendar.getInstance()): String {
        val st = stats(deck, now)
        val lecture = lecturePath(deck)
        val hub = deck.links.hub
        val tags = (listOf("type/study-log", tagFor(deck.course)) + deck.extraTags).filter { it.isNotEmpty() }
        val uniqTags = LinkedHashMap<String, String>().apply { for (t in tags) put(t.lowercase(), t) }.values
        val fm = buildList {
            add("---")
            add("type: study-log")
            add("date: ${deck.created.ifEmpty { ymd(now) }}")
            if (deck.course.isNotEmpty()) add("course: ${yamlString(deck.course)}")
            add("lecture: ${yamlString(wikilink(lecture))}")
            if (hub != null) add("hub: ${yamlString(wikilink(hub))}")
            add("status: active")
            add("tags:")
            uniqTags.forEach { add("  - $it") }
            if (deck.pageCount > 0) add("pages: ${deck.pageCount}")
            add("covered: ${yamlString(formatPageRanges(deck.covered))}")
            add("questions: ${st.total}")
            add("mastered: ${st.mastered}")
            add("missed: ${st.missed}")
            add("updated: ${stamp(now).replace(" ", "T")}")
            if (deck.extraFrontmatter.isNotEmpty()) add(deck.extraFrontmatter.trimEnd('\n'))
            add("---")
        }
        val out = ArrayList(fm)
        out += listOf("# ${deck.title} - Study", "")
        val header = mutableListOf("Lecture: ${wikilink(lecture, label = "PDF")}")
        if (hub != null) header += "Course: ${wikilink(hub)}"
        if (deck.links.notes.isNotEmpty()) header += "Notes: ${deck.links.notes.joinToString(", ") { wikilink(it) }}"
        out += listOf(header.joinToString(" · "), "")
        val coveredText = if (deck.covered.isNotEmpty()) {
            "Pages covered ${formatPageRanges(deck.covered)}${if (deck.pageCount > 0) " of ${deck.pageCount}" else ""}"
        } else "No pages covered yet"
        out += listOf(
            "> [!info] Progress",
            "> $coveredText · Mastered ${st.mastered} · Learning ${st.learning} · Missed ${st.missed} · New ${st.new} · Due today ${st.due}",
            "",
        )
        val related = relatedSummary(deck)
        val weak = related.filter { it.missed > 0 }
        if (weak.isNotEmpty()) {
            out += "> [!warning] Weak spots"
            for (w in weak) out += "> - ${wikilink(w.link)} - ${w.missed} missed of ${w.ids.size}"
            out += ""
        }
        out += listOf("## Questions", "")
        for (q in deck.questions) {
            val bits = mutableListOf(q.id.uppercase(), orderLabel(q.order))
            q.sourcePage?.let { bits += "p. $it" }
            bits += statusOf(q)
            out += listOf("### ${bits.joinToString(" · ")}", "", "**Q:** ${oneLine(q.prompt)} ^${q.id}", "")
            if (q.choices.isNotEmpty()) {
                q.choices.forEachIndexed { k, c -> out += "- ${LETTERS[k]}) ${oneLine(c)}" }
                out += ""
            }
            out += listOf("**A:** ${oneLine(q.answer).ifEmpty { "(no answer given)" }}", "")
            if (q.sourceText.isNotEmpty() || q.sourcePage != null) {
                val pageRef = q.sourcePage?.let { wikilink(lecture, subpath = "page=$it", label = "p. $it") } ?: "Source"
                out += listOf("> $pageRef: \"${oneLine(q.sourceText).replace("\"", "'")}\"", "")
            }
            if (q.related.isNotEmpty()) out += listOf("**See:** ${q.related.joinToString(", ") { wikilink(it) }}", "")
            val meta = buildList {
                add("id=${q.id}"); add("order=${q.order}"); add("type=${q.type}")
                q.sourcePage?.let { add("page=$it") }
                q.correct?.let { add("correct=$it") }
                add("box=${q.box}"); add("right=${q.right}"); add("wrong=${q.wrong}")
                if (q.last.isNotEmpty()) add("last=${q.last}")
                if (q.due.isNotEmpty()) add("due=${q.due}")
                if (q.added.isNotEmpty()) add("added=${q.added}")
            }
            out += listOf("<!-- study ${meta.joinToString(" ")} -->", "")
        }
        if (related.isNotEmpty()) {
            out += listOf("## Related notes", "")
            for (r in related) out += "- ${wikilink(r.link)} - ${r.ids.joinToString(", ")}"
            out += ""
        }
        val sessions = deck.sessions.toMutableList()
        val live = deck.session
        if (live != null && sessionHasActivity(live)) {
            val line = sessionLine(live)
            val at = sessions.indexOfFirst { it.startsWith(live.start) }
            if (at >= 0) sessions[at] = line else sessions += line
        }
        out += listOf("## Sessions", "")
        if (sessions.isNotEmpty()) sessions.forEach { out += "- $it" } else out += "- (none yet)"
        out += ""
        return out.joinToString("\n")
    }

    /* ---------------------------------------------------------------- parsing */

    private fun splitFrontmatter(text: String): Pair<String, String> {
        val s = text.removePrefix("\uFEFF").replace(Regex("\\r\\n?"), "\n")
        val m = Regex("^---[ \\t]*\\n([\\s\\S]*?)\\n(?:---|\\.\\.\\.)[ \\t]*(?:\\n|$)").find(s) ?: return "" to s
        return m.groupValues[1] to s.substring(m.range.last + 1)
    }

    private fun unquote(v: String): String {
        val t = v.trim()
        return if (t.length >= 2 && ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith('\'') && t.endsWith('\'')))) t.substring(1, t.length - 1) else t
    }

    /** Just enough YAML: scalars, inline [a, b] lists and "- item" lists (`homeModel.js`). */
    private fun parseFrontmatter(fm: String): Map<String, Any> {
        val out = LinkedHashMap<String, Any>()
        var listKey: String? = null
        for (line in fm.split("\n")) {
            val item = Regex("^\\s+-\\s+(.*)$").find(line) ?: if (listKey != null) Regex("^-\\s+(.*)$").find(line) else null
            if (item != null && listKey != null) {
                @Suppress("UNCHECKED_CAST")
                (out[listKey] as MutableList<String>) += unquote(item.groupValues[1])
                continue
            }
            val kv = Regex("^([A-Za-z0-9_-]+)\\s*:\\s*(.*)$").find(line) ?: continue
            val key = kv.groupValues[1].lowercase()
            val v = kv.groupValues[2].trim()
            listKey = null
            when {
                v.isEmpty() -> { out[key] = mutableListOf<String>(); listKey = key }
                v.startsWith("[") && v.endsWith("]") -> out[key] = v.substring(1, v.length - 1).split(",").map { unquote(it) }.filter { it.isNotEmpty() }
                else -> out[key] = unquote(v)
            }
        }
        return out
    }

    private fun splitFmBlocks(fm: String): List<Pair<String, MutableList<String>>> {
        val blocks = ArrayList<Pair<String, MutableList<String>>>()
        for (line in fm.split("\n")) {
            val kv = Regex("^([A-Za-z0-9_-]+)\\s*:").find(line)
            if (kv != null) blocks += kv.groupValues[1].lowercase() to mutableListOf(line)
            else if (blocks.isNotEmpty()) blocks.last().second += line
        }
        return blocks
    }

    private fun linkFromValue(v: Any?): Link? = when (v) {
        is List<*> -> parseLinks("[${v.joinToString(",")}]").firstOrNull()
        is String -> parseLinks(v).firstOrNull()
        else -> null
    }

    private fun sectionBody(body: String, heading: String): String {
        val m = Regex("^##\\s+$heading\\s*$", setOf(RegexOption.MULTILINE, RegexOption.IGNORE_CASE)).find(body) ?: return ""
        val rest = body.substring(m.range.last + 1)
        val next = Regex("^##\\s+\\S", RegexOption.MULTILINE).find(rest)
        return if (next != null) rest.substring(0, next.range.first) else rest
    }

    private val STOP_PARAGRAPH = Regex("^(\\*\\*[A-Za-z]+:\\*\\*|[-*]\\s+[A-H]\\)|>|<!--|###)")

    private fun paragraphAfter(lines: List<String>, start: Int, first: String): String {
        val parts = mutableListOf(first)
        for (i in start + 1 until lines.size) {
            val l = lines[i]
            if (l.isBlank() || STOP_PARAGRAPH.containsMatchIn(l.trim())) break
            parts += l.trim()
        }
        return oneLine(parts.joinToString(" "))
    }

    private fun parseQuestionBlock(block: String): Question? {
        val lines = block.split("\n")
        val heading = lines.firstOrNull().orEmpty()
        val q = Question(id = "")
        Regex("(\\d)(?:st|nd|rd|th)\\s+order", RegexOption.IGNORE_CASE).find(heading)?.let { q.order = it.groupValues[1].toInt().coerceIn(1, 3) }
        Regex("p\\.\\s*(\\d+)", RegexOption.IGNORE_CASE).find(heading)?.let { q.sourcePage = it.groupValues[1].toInt() }
        val kv = HashMap<String, String>()
        Regex("<!--\\s*study\\s+([\\s\\S]*?)-->").find(block)?.let { m ->
            Regex("([a-z]+)=(\\S+)").findAll(m.groupValues[1]).forEach { kv[it.groupValues[1]] = it.groupValues[2] }
        }
        val choices = ArrayList<String>()
        lines.forEachIndexed { i, line ->
            val t = line.trim()
            Regex("^\\*\\*Q:\\*\\*\\s*(.*)$").find(t)?.let { q.prompt = paragraphAfter(lines, i, it.groupValues[1]); return@forEachIndexed }
            Regex("^\\*\\*A:\\*\\*\\s*(.*)$").find(t)?.let { q.answer = paragraphAfter(lines, i, it.groupValues[1]); return@forEachIndexed }
            Regex("^[-*]\\s+([A-H])\\)\\s+(.*)$").find(t)?.let { choices += oneLine(it.groupValues[2]); return@forEachIndexed }
            Regex("^\\*\\*See:\\*\\*\\s*(.*)$").find(t)?.let { q.related = parseLinks(it.groupValues[1]); return@forEachIndexed }
            Regex("^>\\s*(.*?):\\s*\"(.*)\"\\s*$").find(t)?.let { m ->
                val pm = Regex("#page=(\\d+)").find(m.groupValues[1]) ?: Regex("p\\.\\s*(\\d+)").find(m.groupValues[1])
                if (pm != null) q.sourcePage = pm.groupValues[1].toInt()
                q.sourceText = oneLine(m.groupValues[2])
            }
        }
        q.choices = choices
        val blockId = Regex("\\s\\^([A-Za-z0-9-]+)\\s*$").find(q.prompt)
        if (blockId != null) q.prompt = q.prompt.substring(0, blockId.range.first).trim()
        if (q.prompt.isEmpty()) return null
        q.id = kv["id"] ?: blockId?.groupValues?.get(1).orEmpty()
        kv["order"]?.let { q.order = (it.toIntOrNull() ?: 1).coerceIn(1, 3) }
        kv["type"]?.takeIf { it in listOf("short", "mcq", "truefalse") }?.let { q.type = it }
        kv["page"]?.toIntOrNull()?.let { q.sourcePage = it }
        q.correct = kv["correct"]?.takeIf { it.length == 1 && it in LETTERS }
        q.box = (kv["box"]?.toIntOrNull() ?: 0).coerceIn(0, MAX_BOX)
        q.right = kv["right"]?.toIntOrNull() ?: 0
        q.wrong = kv["wrong"]?.toIntOrNull() ?: 0
        q.last = kv["last"].orEmpty()
        q.due = kv["due"].orEmpty()
        q.added = kv["added"].orEmpty()
        if (q.type != "short" && (q.correct == null || q.choices.size < 2)) q.type = "short"
        if (q.type == "short") q.correct = null
        return q
    }

    /** Reads a study file written by [serialize], tolerating edits made in Obsidian. */
    fun parse(text: String, pdfName: String = "", pageCount: Int = 0): Deck {
        val (fm, body) = splitFrontmatter(text)
        val meta = parseFrontmatter(fm)
        val titleMatch = Regex("^#\\s+(.+?)\\s*$", RegexOption.MULTILINE).find(body)
        val fallbackName = "${(titleMatch?.groupValues?.get(1) ?: "Lecture").replace(Regex("\\s+-\\s+Study$", RegexOption.IGNORE_CASE), "")}.pdf"
        val deck = createDeck(pdfName.ifEmpty { fallbackName }, pageCount)
        (meta["date"] as? String)?.takeIf { Regex("^\\d{4}-\\d{2}-\\d{2}$").matches(it) }?.let { deck.created = it }
        deck.course = meta["course"] as? String ?: ""
        deck.pageCount = pageCount.takeIf { it > 0 } ?: (meta["pages"] as? String)?.toIntOrNull() ?: 0
        deck.covered = parsePageRanges(meta["covered"] as? String)
        deck.updated = meta["updated"] as? String ?: ""
        val headerLine = body.split("\n").firstOrNull { Regex("^Lecture:\\s").containsMatchIn(it) }.orEmpty()
        val notesPart = Regex("Notes:\\s*(.*)$").find(headerLine)
        deck.links = Links(linkFromValue(meta["lecture"]), linkFromValue(meta["hub"]), notesPart?.let { parseLinks(it.groupValues[1]) }.orEmpty())
        @Suppress("UNCHECKED_CAST")
        val tags = (meta["tags"] as? List<String>).orEmpty()
        deck.extraTags = tags.filter { it != "type/study-log" && !it.startsWith("source/") }
        deck.extraFrontmatter = splitFmBlocks(fm).filter { it.first !in KNOWN_FM }.joinToString("\n") { it.second.joinToString("\n") }
        val qs = sectionBody(body, "Questions")
        val blocks = qs.split(Regex("^(?=###\\s)", RegexOption.MULTILINE)).filter { Regex("^###\\s").containsMatchIn(it) }
        val used = HashSet<String>()
        for (b in blocks) {
            val q = parseQuestionBlock(b) ?: continue
            if (q.id.isEmpty() || q.id in used) q.id = nextId(deck.questions)
            used += q.id
            deck.questions += q
        }
        deck.sessions = sectionBody(body, "Sessions").split("\n")
            .mapNotNull { Regex("^\\s*[-*]\\s+(.*)$").find(it)?.groupValues?.get(1)?.trim() }
            .filter { it.isNotEmpty() && it != "(none yet)" }
            .toMutableList()
        return deck
    }
}
