package com.rohanw.kulasatchel.memo

import java.time.LocalDate

/**
 * Memo rules: one memo in, one or more pieces out, each with the place it goes and the words for its tag.
 * Same rules as js/memo/memoRules.js, line for line. Change both, then update contracts/memo-rules.json, which both must pass.
 */
object MemoRules {
    data class Option(val label: String, val to: String, val target: String)
    data class Place(val title: String, val to: String)
    data class Piece(
        val text: String,
        /** todo | keep | note | calendar | read | agent | message | memo */
        val to: String,
        val title: String = "",
        val due: String = "",
        val at: String = "",
        /** The card or note it is added to, or "" for a new one. */
        val target: String = "",
        val isNew: Boolean = true,
        /** Empty when it is filed straight away, otherwise the question to answer first. */
        val ask: String = "",
        val options: List<Option> = emptyList(),
        val who: String = "",
        val url: String = "",
    )
    data class When(val due: String, val at: String, val rest: String)

    private fun re(s: String) = Regex(s, RegexOption.IGNORE_CASE)
    private const val LEAD = "^(?:(?:and|also|then|oh|ok|okay|so|please)[, ]+)*"
    private val PREFIX = re("^(to-?do|keep|note|read)\\s*:\\s*")
    private val AGENT = re("$LEAD(?:have|ask|tell|get|let)\\s+(claude|chat ?gpt|antigravity|instinct)\\s+(?:to\\s+)?(.+)$")
    private val MESSAGE = re("$LEAD(?:text|message|whatsapp|dm|email)\\s+((?:dr\\.?\\s+|my\\s+)?[\\w'-]+)\\s*(?:\\s(?:that|to say|saying)\\s|:\\s*)(.+)$")
    private val ADD = re("$LEAD(?:add|put|save|write|stick)\\s+(.+?)\\s+(?:to|on|in|into|onto|under)\\s+(?:my|the|our)\\s+(.+)$")
    private val ADD_COLON = re("${LEAD}add\\s+to\\s+(?:my\\s+|the\\s+|our\\s+)?([^:]{2,50}):\\s*(.+)$")
    private val TODO_LEAD = re("$LEAD(?:remind me(?: to)?|don'?t (?:let me )?forget(?: to)?|remember to|(?:i )?(?:need|have|got|want) to|i should|make sure (?:i |to )?)\\s*(.+)$")
    private val TASK = re("$LEAD(?:buy|pick up|get|call|text|email|message|reply to|pay|send|submit|book|schedule|cancel|renew|finish|return|drop off|order|check on|follow up|ask|sign up|register|print|upload|download|clean|fix|review|study|read|watch|write|draft|update|apply|turn in|look up|look into|find out|find|research|compare|plan|outline|summari[sz]e)\\s+\\S")
    private val MUSING = re("$LEAD(?:i wonder|i'?m wondering|thinking out loud|just thinking|not sure (?:if|why|what|how)|i keep thinking|i feel like|maybe i)\\b")
    private val LINK = re("https?://\\S+")
    private val DAYS = listOf("sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday")
    private val MONTHS = listOf("jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec")
    private const val DAY_WORD = "(?:sun|mon|tues?|wed(?:nes)?|thur?s?|fri|sat(?:ur)?)(?:day)?"
    private val DAY = re("\\b(?:(?:on|by|due|for|this)\\s+)?(today|tonight|tomorrow|tmrw|(?:next\\s+)?$DAY_WORD|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?)(?![\\w-])")
    private val TIME = re("\\b(?:at\\s+(noon|midnight|\\d{1,2}(?::\\d{2})?)\\s*(am|pm)?|(\\d{1,2}(?::\\d{2})?)\\s*(am|pm)|(noon))(?![\\w:])")
    private val STOP = "a an the my our your of for to in on at and or with list lists note notes card page doc idea ideas thing things stuff".split(" ").toSet()
    private const val LONG = 45

    private val SPACES = Regex("\\s+")
    private fun squeeze(s: String) = s.replace(SPACES, " ").trim()
    private fun cap(s: String) = if (s.isEmpty()) s else s.substring(0, 1).uppercase() + s.substring(1)
    private fun wordCount(s: String) = Regex("\\S+").findAll(s).count()
    private fun pad(n: Int) = n.toString().padStart(2, '0')
    private fun date(s: String) = LocalDate.parse(s)
    private fun plus(s: String, n: Int) = date(s).plusDays(n.toLong()).toString()
    /** Sunday is 0, as in JavaScript. */
    private fun weekday(s: String) = date(s).dayOfWeek.value % 7

    /** The day and time in a piece of text, and the text without them. "at 7" means evening for 1 to 7, morning for 8 to 11. */
    fun whenIn(text: String, today: String): When {
        var due = ""
        var at = ""
        var rest = text
        TIME.find(rest)?.let { t ->
            val g = t.groupValues
            val raw = g[1].ifEmpty { g[3] }.ifEmpty { g[5] }.lowercase()
            val half = g[2].ifEmpty { g[4] }.lowercase()
            var h = when (raw) { "noon" -> 12; "midnight" -> 0; else -> raw.substringBefore(":").toInt() }
            val m = if (":" in raw) raw.substringAfter(":").toInt() else 0
            if (half == "pm" && h < 12) h += 12
            else if (half == "am" && h == 12) h = 0
            else if (half.isEmpty() && raw[0].isDigit() && h in 1..7) h += 12
            if (h < 24 && m < 60) { at = "${pad(h)}:${pad(m)}"; rest = rest.substring(0, t.range.first) + " " + rest.substring(t.range.last + 1) }
        }
        DAY.find(rest)?.let { d ->
            val w = d.groupValues[1].lowercase().replace(SPACES, " ")
            due = when (w) {
                "today", "tonight" -> today
                "tomorrow", "tmrw" -> plus(today, 1)
                else -> {
                    val next = w.startsWith("next ")
                    val name = w.removePrefix("next ")
                    val md = Regex("^([a-z]{3})[a-z]*\\.? (\\d{1,2})").find(name)
                    if (md != null && md.groupValues[1] in MONTHS) {
                        val y = today.take(4).toInt()
                        fun make(yy: Int) = runCatching { LocalDate.of(yy, MONTHS.indexOf(md.groupValues[1]) + 1, md.groupValues[2].toInt()).toString() }.getOrDefault("")
                        val a = make(y)
                        if (a.isNotEmpty() && a < today) make(y + 1) else a
                    } else {
                        val i = DAYS.indexOfFirst { it.startsWith(name.take(3)) }
                        val cur = weekday(today)
                        val near = plus(today, ((i - cur + 7) % 7).let { if (it == 0) 7 else it })
                        // "next friday" is the one in the week after this one (weeks start on Monday).
                        if (next && plus(today, 7 - ((cur + 6) % 7)) > near) plus(near, 7) else near
                    }
                }
            }
            if (due.isNotEmpty()) rest = rest.substring(0, d.range.first) + " " + rest.substring(d.range.last + 1)
        }
        return When(due, at, squeeze(rest).replace(Regex("\\s+([,.!?])"), "$1").replace(Regex("[\\s,;:.]+$"), ""))
    }

    private fun stem(w: String) = when {
        w.length > 4 && w.endsWith("ies") -> w.dropLast(3) + "y"
        w.length > 3 && w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us") && !w.endsWith("is") -> w.dropLast(1)
        else -> w
    }
    private fun tokens(s: String) = Regex("[a-z0-9]+").findAll(s.lowercase()).map { it.value }.filter { it.length > 1 && it !in STOP }.map(::stem).distinct().toList()

    /** Cards and notes whose whole name is in the text, longest name first. */
    private fun matches(text: String, places: List<Place>): List<Pair<Place, Int>> {
        val have = tokens(text).toSet()
        return places.map { it to tokens(it.title) }.filter { (_, t) -> t.isNotEmpty() && have.containsAll(t) }
            .sortedWith(compareByDescending<Pair<Place, List<String>>> { it.second.size }.thenBy { it.first.title }).map { it.first to it.second.size }
    }

    private fun named(text: String, what: String, whereRaw: String, places: List<Place>): Piece? {
        val where = squeeze(whereRaw.replace(Regex("[.!?]+$"), ""))
        val title = cap(what.replace(Regex("[\\s,.]+$"), ""))
        if (re("^(?:to-?dos?|to-?do list|tasks?|task list)$").matches(where)) return Piece(text, "todo", title)
        if (re("^(?:reading list|read later|to read)$").matches(where)) return Piece(text, "read", title)
        if (re("^calendar$").matches(where)) return null
        matches(where, places).firstOrNull()?.let { (p, _) -> return Piece(text, p.to, title, target = p.title, isNew = false) }
        val name = cap(squeeze(where.replace(re("\\b(?:list|card|note|page)$"), "")).ifEmpty { where })
        return Piece(text, "keep", title, target = name)
    }

    private fun clear(raw: String, today: String, places: List<Place>): Piece? {
        val text = raw.trim()
        PREFIX.find(text)?.let { pre ->
            val body = text.substring(pre.value.length)
            val kind = pre.groupValues[1].lowercase().replace("-", "")
            if (kind == "todo") { val w = whenIn(body, today); return Piece(text, "todo", cap(w.rest), w.due, w.at) }
            return Piece(text, kind, titleOf(body), url = LINK.find(body)?.value.orEmpty())
        }
        AGENT.find(text)?.let { m ->
            val who = mapOf("claude" to "Claude", "chatgpt" to "ChatGPT", "antigravity" to "Antigravity", "instinct" to "Instinct").getValue(m.groupValues[1].lowercase().replace(" ", ""))
            return Piece(text, "agent", cap(m.groupValues[2].replace(Regex("[\\s.]+$"), "")), who = who)
        }
        MESSAGE.find(text)?.let { m -> return Piece(text, "message", cap(m.groupValues[2].trim()), who = cap(m.groupValues[1].replace(re("^my "), ""))) }
        ADD_COLON.find(text)?.let { m -> named(text, m.groupValues[2], m.groupValues[1], places)?.let { return it } }
        ADD.find(text)?.let { m -> named(text, m.groupValues[1], m.groupValues[2], places)?.let { return it } }
        val url = LINK.find(text)?.value.orEmpty()
        if (url.isNotEmpty()) {
            val said = cap(squeeze(text.replaceFirst(url, " ").replace(re("^(?:read|save|check out)\\b(?: this| later)?[:\\s]*"), "")))
            return Piece(text, "read", said.ifEmpty { url.replace(re("^https?://(?:www\\.)?"), "").removeSuffix("/") }, url = url)
        }
        if (MUSING.containsMatchIn(text)) return null
        val lead = TODO_LEAD.find(text)
        val w = whenIn(lead?.groupValues?.get(1) ?: text.replace(re(LEAD), ""), today)
        if (lead != null || (TASK.containsMatchIn(text) && wordCount(text) <= 25)) return Piece(text, "todo", cap(w.rest), w.due, w.at)
        if (w.due.isNotEmpty() && w.at.isNotEmpty()) return Piece(text, "calendar", cap(w.rest.replace(re("^add\\s+(.+?)\\s+(?:to|on)\\s+(?:my|the)\\s+calendar$"), "$1")), w.due, w.at)
        if (w.due.isNotEmpty() && wordCount(text) <= 12) return Piece(text, "todo", cap(w.rest), w.due)
        return null
    }

    fun titleOf(text: String): String {
        val line = squeeze(text.split("\n").firstOrNull { it.isNotBlank() }.orEmpty()).replace(Regex("^[-*#>\\s]+"), "").replace(re("^\\[[ x]\\]\\s*"), "")
        val first = (Regex("^.+?[.!?](?=\\s|$)").find(line)?.value ?: line).replace(Regex("[.!?:]+$"), "")
        return if (first.length <= 60) cap(first) else cap(first.take(60).replace(Regex("\\s+\\S*$"), "")) + "\u2026"
    }

    /** Words with no clear purpose: short ones are kept, long ones become a note, thinking out loud stays a memo. */
    private fun words(raw: String, places: List<Place>): Piece {
        val text = raw.trim()
        val title = titleOf(text)
        val n = wordCount(text)
        val long = n > LONG
        if (MUSING.containsMatchIn(text) && !long) return Piece(text, "memo", title)
        val near = matches(text, places).filter { it.second >= 2 || n <= 20 }.take(2).map { it.first }
        val fresh = if (long) Option("New note", "note", "") else Option("New card", "keep", "")
        if (near.isNotEmpty()) {
            val many = near.size > 1
            return Piece(text, near[0].to, title, target = near[0].title, isNew = false,
                ask = if (many) "Add this to one of these?" else "Add to ${near[0].title}?",
                options = near.map { Option(if (many) it.title else "Add", it.to, it.title) } + fresh)
        }
        if (n <= 2) return Piece(text, "keep", title, ask = "What is this?", options = listOf(Option("To-do", "todo", ""), Option("Keep", "keep", "")))
        return Piece(text, if (long) "note" else "keep", title)
    }

    private val CUT = re("[.!?]+\\s+|[,;]?\\s+(?=(?:and |also |then )+(?:remind me|don'?t (?:let me )?forget|(?:have|ask|tell) (?:claude|chat ?gpt|antigravity|instinct)|add |text |email |i (?:need|have) to )|remind me to )")
    private val ABBR = re("\\b(?:dr|mr|mrs|ms|st|vs|e\\.g|i\\.e|etc)$")

    private fun sentences(text: String): List<String> {
        val out = ArrayList<String>()
        for (line in text.split(Regex("\n+"))) {
            val l = line.replace(re("^\\s*(?:[-*]\\s+)?(?:\\[[ x]\\]\\s*)?"), "")
            var from = 0
            for (m in CUT.findAll(l)) {
                if (m.value.startsWith(".") && ABBR.containsMatchIn(l.substring(from, m.range.first))) continue
                out += l.substring(from, m.range.first + if (m.value[0] in ".!?") m.value.trimEnd().length else 0)
                from = m.range.last + 1
            }
            out += l.substring(from)
            out += "\n"
        }
        out.removeAt(out.lastIndex)
        return out
    }

    fun file(memo: String, today: String, cards: List<String>, notes: List<String>): List<Piece> {
        val text = memo.replace(Regex("\r\n?"), "\n").trim()
        if (text.isEmpty()) return emptyList()
        val places = cards.map { Place(it, "keep") } + notes.map { Place(it, "note") }
        PREFIX.find(text)?.takeIf { it.groupValues[1].lowercase() in setOf("keep", "note") }?.let {
            val body = text.substring(it.value.length).trim()
            return listOf(Piece(body, it.groupValues[1].lowercase(), titleOf(body)))
        }
        val out = ArrayList<Piece>()
        var loose = ""
        fun flush() { if (loose.isNotBlank()) out += words(loose, places); loose = "" }
        for (s in sentences(text)) {
            if (s == "\n") { if (loose.isNotEmpty()) loose += "\n"; continue }
            if (s.isBlank()) continue
            val c = clear(s, today, places)
            if (c != null) { flush(); out += c } else loose += (if (loose.isNotEmpty() && !loose.endsWith("\n")) " " else "") + s.trim()
        }
        flush()
        // A long memo is a piece of writing. One stray sentence that sounds like a task doesn't cut it in two, unless it was said as one.
        if (out.size > 1 && wordCount(text) > LONG) {
            val wordy = setOf("keep", "note", "memo")
            val asked = out.any { it.to !in wordy && (it.to != "todo" || TODO_LEAD.containsMatchIn(it.text) || PREFIX.containsMatchIn(it.text)) }
            if (text.split("\n").count { it.isNotBlank() } <= 2 && out.any { it.to == "note" || it.to == "keep" } && !asked) return listOf(words(text, places))
        }
        return out
    }

    /** What Claude can start on straight away ("draft", "lookup", "questions", "plan", "answer"), or "". Never sending, buying, booking or calling. */
    fun helpFor(p: Piece): String {
        if (p.ask.isNotEmpty()) return ""
        if (p.to == "agent") return "answer"
        if (p.to != "todo") return ""
        val t = p.title.lowercase()
        return when {
            Regex("^(?:email|reply to|message|write to|follow up)\\b").containsMatchIn(t) || Regex("^(?:write|draft)\\b.*\\b(?:email|letter|message|reply)\\b").containsMatchIn(t) -> "draft"
            Regex("^(?:look up|look into|find out|find|research|compare|check on)\\b").containsMatchIn(t) -> "lookup"
            Regex("^(?:review|study)\\b").containsMatchIn(t) -> "questions"
            Regex("^(?:plan|outline|write|draft|summari[sz]e)\\b").containsMatchIn(t) -> "plan"
            else -> ""
        }
    }

    private val SHORT = listOf("Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat")
    fun dayLabel(due: String, today: String): String = when {
        due.isEmpty() -> ""
        due == today -> "Today"
        due == plus(today, 1) -> "Tomorrow"
        due > today && due < plus(today, 7) -> SHORT[weekday(due)]
        else -> "${cap(MONTHS[date(due).monthValue - 1])} ${date(due).dayOfMonth}"
    }
    fun timeLabel(at: String): String {
        if (at.isEmpty()) return ""
        val (h, m) = at.split(":").map { it.toInt() }
        return "${if (h % 12 == 0) 12 else h % 12}${if (m > 0) ":" + pad(m) else ""} ${if (h < 12) "am" else "pm"}"
    }
    /** The two halves of the tag: where, and which one. */
    fun tagOf(p: Piece, today: String): Pair<String, String> = when (p.to) {
        "agent" -> p.who to ""
        "message" -> "Draft" to p.who
        "todo", "calendar" -> (if (p.to == "todo") "To-do" else "Calendar") to listOf(dayLabel(p.due, today), timeLabel(p.at)).filter { it.isNotEmpty() }.joinToString(" ")
        else -> mapOf("keep" to "Keep", "note" to "Note", "read" to "To read", "memo" to "Memo").getValue(p.to) to p.target
    }
}
