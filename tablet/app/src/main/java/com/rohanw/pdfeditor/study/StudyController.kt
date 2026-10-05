package com.rohanw.pdfeditor.study

import android.app.Application
import android.net.Uri
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.rohanw.pdfeditor.ai.Ai
import com.rohanw.pdfeditor.ai.AiAction
import com.rohanw.pdfeditor.ai.AiConfig
import com.rohanw.pdfeditor.ai.AiPage
import com.rohanw.pdfeditor.ai.AiResult
import com.rohanw.pdfeditor.ai.EnginePref
import com.rohanw.pdfeditor.ai.Online
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import java.io.File
import java.security.MessageDigest
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

enum class PageScope(val label: String) { All("Whole document"), Page("This page"), Range("Pages…"), Uncovered("Not yet covered") }

enum class AiScope(val label: String) { Document("Whole document"), Page("This page"), Range("Pages…"), Selection("Selected text") }

/**
 * Study deck and AI tools for the open document (desktop `studyPanel.js`, `studyStore.js`,
 * `aiPanel.js`). The deck is kept in app storage keyed by document id and embedded in the PDF
 * as `ope-study.json` on the next save, like the desktop's tablet/browser fallback.
 */
class StudyController(
    private val app: Application,
    private val scope: CoroutineScope,
    private val pageTexts: suspend (pages: List<Int>?) -> List<AiPage>,
    private val pageCount: () -> Int,
    private val currentPage: () -> Int,
    private val onEmbeddedChanged: (String?) -> Unit,
    private val message: (String) -> Unit,
) {
    var deck by mutableStateOf<Deck?>(null)
        private set
    /** Bumped after every in-place deck change so Compose re-reads it. */
    var version by mutableIntStateOf(0)
        private set
    var mode by mutableStateOf(StudyDeck.Mode.Due)
        private set
    var current by mutableStateOf<Question?>(null)
        private set
    var revealed by mutableStateOf(false)
        private set
    var graded by mutableStateOf(false)
        private set
    var chosen by mutableStateOf<String?>(null)
        private set
    var feedback by mutableStateOf("")
        private set
    var genMessage by mutableStateOf("")
        private set
    var generating by mutableStateOf(false)
        private set

    private var seen = HashSet<String>()
    var roundAnswered by mutableIntStateOf(0)
        private set
    var roundRight by mutableIntStateOf(0)
        private set

    var config by mutableStateOf(AiConfig.load(app))
        private set
    var aiOutput by mutableStateOf("")
        private set
    var aiStatus by mutableStateOf("")
        private set
    var aiBusy by mutableStateOf(false)
        private set
    var lastQuestions by mutableStateOf<AiResult?>(null)
        private set
    /** Something waiting on a yes/no from the user (consent, or sending text online). */
    var pendingConfirm by mutableStateOf<Confirm?>(null)
        private set

    class Confirm(val title: String, val text: String, val onYes: () -> Unit)

    private var docKey = ""
    private var nameKey = ""
    private var pdfName = ""
    private var saveJob: Job? = null
    private var aiJob: Job? = null
    private val confirmedOnline = HashSet<String>()
    private var docForOnline = ""

    private val dir get() = File(app.filesDir, "study").apply { mkdirs() }

    private fun hash(s: String) = MessageDigest.getInstance("SHA-1").digest(s.toByteArray()).joinToString("") { "%02x".format(it) }

    private fun fileFor(key: String) = File(dir, "${hash(key)}.md")

    /* ------------------------------------------------------------ load / save */

    fun load(docId: String, name: String, pages: Int, embeddedJson: String?) {
        flushNow()
        pdfName = name
        docKey = if (docId.isNotEmpty()) "doc:$docId" else ""
        nameKey = "name:${name.lowercase()}"
        docForOnline = docId.ifEmpty { name }
        val local = listOfNotNull(docKey.ifEmpty { null }, nameKey).firstNotNullOfOrNull { k ->
            fileFor(k).takeIf { it.isFile }?.readText()?.takeIf { it.isNotBlank() }
        }
        val embedded = embeddedJson?.let { j ->
            runCatching { com.rohanw.pdfeditor.ai.AiHttp.json.parseToJsonElement(j).jsonObject["markdown"]?.jsonPrimitive?.content }.getOrNull()
        }
        val text = local ?: embedded
        val d = if (!text.isNullOrBlank()) StudyDeck.parse(text, name, pages) else StudyDeck.createDeck(name, pages)
        d.pageCount = pages.takeIf { it > 0 } ?: d.pageCount
        StudyDeck.startSession(d)
        deck = d
        val s = StudyDeck.stats(d)
        mode = if (s.due > 0) StudyDeck.Mode.Due else if (s.new > 0) StudyDeck.Mode.New else StudyDeck.Mode.Due
        resetRound()
        genMessage = ""
        aiOutput = ""
        aiStatus = ""
        lastQuestions = null
        version++
        if (local == null && embedded != null) markDirty()
    }

    fun close() {
        flushNow()
        deck = null
        current = null
        version++
    }

    private fun markDirty() {
        version++
        saveJob?.cancel()
        saveJob = scope.launch {
            delay(800)
            writeOut()
        }
    }

    private suspend fun writeOut() {
        val d = deck ?: return
        val md = StudyDeck.serialize(d)
        withContext(Dispatchers.IO) { writeFiles(md) }
        onEmbeddedChanged(embeddedJson(d, md))
    }

    // Also kept under the file name: a PDF that was never saved gets a new id on every open.
    private fun writeFiles(md: String) {
        for (key in listOfNotNull(docKey.ifEmpty { null }, nameKey)) {
            val f = fileFor(key)
            val tmp = File(f.parentFile, f.name + ".tmp")
            tmp.writeText(md)
            if (!tmp.renameTo(f)) { f.delete(); tmp.renameTo(f) }
        }
    }

    /** The `ope-study.json` attachment: the same Markdown as the study file. */
    private fun embeddedJson(d: Deck, md: String = StudyDeck.serialize(d)): String? {
        if (d.questions.isEmpty()) return null
        val iso = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC") }.format(Date())
        return buildJsonObject {
            put("format", "ope-study")
            put("version", 1)
            put("updated", iso)
            put("markdown", md)
        }.toString()
    }

    /** Ends the session and writes now; called when the document closes or the app stops. */
    fun flushNow() {
        val d = deck ?: return
        saveJob?.cancel()
        saveJob = null
        StudyDeck.endSession(d)
        runCatching {
            val md = StudyDeck.serialize(d)
            if (d.questions.isNotEmpty() || d.sessions.isNotEmpty()) writeFiles(md)
            onEmbeddedChanged(embeddedJson(d, md))
        }
        StudyDeck.startSession(d)
    }

    /** Called when the document gets a new id (first save of a file without one). */
    fun rekey(docId: String) {
        if (docId.isEmpty() || docKey == "doc:$docId") return
        docKey = "doc:$docId"
        if (deck?.questions?.isNotEmpty() == true) markDirty()
    }

    fun exportMarkdown(target: Uri) {
        val d = deck ?: return
        scope.launch {
            val ok = runCatching {
                withContext(Dispatchers.IO) {
                    app.contentResolver.openOutputStream(target, "wt")?.use { it.write(StudyDeck.serialize(d).toByteArray()) } ?: error("no stream")
                }
            }.isSuccess
            message(if (ok) "Saved ${StudyDeck.studyFileName(pdfName)}" else "Couldn't save the study file.")
        }
    }

    fun studyFileName() = StudyDeck.studyFileName(pdfName)

    /* ------------------------------------------------------------ practice */

    private fun resetRound() {
        seen = HashSet()
        roundAnswered = 0
        roundRight = 0
        pick()
    }

    private fun pick() {
        val d = deck
        current = d?.let { StudyDeck.pickNext(it, mode, exclude = seen) }
        revealed = false
        graded = false
        chosen = null
        feedback = ""
    }

    fun changeMode(m: StudyDeck.Mode) {
        mode = m
        resetRound()
    }

    fun practice(id: String) {
        current = deck?.questions?.firstOrNull { it.id == id } ?: return
        revealed = false
        graded = false
        chosen = null
        feedback = ""
    }

    fun showAnswer() {
        if (current != null) revealed = true
    }

    fun record(correct: Boolean) {
        val d = deck ?: return
        val q = current ?: return
        if (graded) return
        StudyDeck.grade(d, q.id, correct)
        graded = true
        revealed = true
        seen += q.id
        roundAnswered++
        if (correct) roundRight++
        val suggest = if (!correct && q.related.isNotEmpty()) " Review ${q.related[0].label}." else ""
        feedback = if (correct) "Right. It will come back later." else "Missed. It comes back today.$suggest"
        markDirty()
    }

    fun choose(letter: String) {
        val q = current ?: return
        if (graded || q.choices.isEmpty()) return
        chosen = letter
        record(letter == q.correct)
    }

    fun next() {
        current?.let { if (!graded) seen += it.id }
        pick()
    }

    fun againRound() = resetRound()

    fun removeCurrent() {
        val d = deck ?: return
        val q = current ?: return
        StudyDeck.removeQuestion(d, q.id)
        markDirty()
        pick()
    }

    /* ------------------------------------------------------------ generating */

    private fun selectedPages(kind: PageScope, rangeText: String): List<Int>? {
        val d = deck
        return when (kind) {
            PageScope.All -> null
            PageScope.Page -> listOf(currentPage())
            PageScope.Range -> StudyDeck.parsePageRanges(rangeText).filter { it in 1..pageCount() }
            PageScope.Uncovered -> d?.let { StudyDeck.uncoveredPages(it) }?.takeIf { it.isNotEmpty() }
        }
    }

    private fun withConsent(run: () -> Unit) {
        val c = config
        if (!c.consent) {
            pendingConfirm = Confirm(
                "Use AI on this document?",
                "AI reads the text of the pages you choose. Quick runs on this tablet; Ollama sends text to your PC; Online sends it to the provider you set up.",
            ) {
                updateConfig(config.copy(consent = true))
                withConsent(run)
            }
            return
        }
        if (c.engine == EnginePref.Online && docForOnline !in confirmedOnline) {
            val p = Online.provider(c.onlineProvider)
            pendingConfirm = Confirm(
                "Send this document's text to ${p.company}?",
                p.freeTierWarning ?: "The text of the pages you chose is sent to ${p.label}.",
            ) {
                confirmedOnline += docForOnline
                run()
            }
            return
        }
        run()
    }

    fun dismissConfirm() {
        pendingConfirm = null
    }

    fun confirm() {
        val c = pendingConfirm ?: return
        pendingConfirm = null
        c.onYes()
    }

    fun generate(kind: PageScope, rangeText: String, order: Int, count: Int) {
        if (generating) return
        val d = deck ?: return
        withConsent {
            generating = true
            genMessage = "Starting…"
            aiJob = scope.launch {
                try {
                    val pages = pageTexts(selectedPages(kind, rangeText)).filter { it.text.isNotBlank() }
                    if (pages.isEmpty()) {
                        genMessage = if (kind == PageScope.Range) "Type pages like 3-7 first, or those pages have no text (run OCR)." else "No text on these pages. Run OCR on scanned pages first."
                        return@launch
                    }
                    val result = Ai.run(
                        app, config, AiAction.Questions, pages.joinToString("\n") { it.text }, pages,
                        order = order, count = count,
                        onProgress = { genMessage = it.message },
                    )
                    val got = result.questions.orEmpty()
                    val added = StudyDeck.addQuestions(d, got, result.engineLabel, pages.map { it.page })
                    if (added.isNotEmpty()) markDirty()
                    val skipped = got.size - added.size
                    val parts = listOf(
                        when {
                            added.isNotEmpty() -> "Added ${added.size} question${if (added.size == 1) "" else "s"}"
                            got.isNotEmpty() -> "No new questions (all were already in the deck)"
                            else -> "No questions came back"
                        },
                        if (skipped > 0 && added.isNotEmpty()) "$skipped duplicate${if (skipped == 1) "" else "s"} skipped" else "",
                        if (result.engineLabel.isNotEmpty()) "with ${result.engineLabel}" else "",
                    ).filter { it.isNotEmpty() }
                    genMessage = "${parts.joinToString(" · ")}.${if (result.note.isNotEmpty()) " ${result.note}" else ""}"
                    if (added.isNotEmpty()) {
                        mode = StudyDeck.Mode.New
                        resetRound()
                    }
                } catch (e: CancellationException) {
                    genMessage = "Stopped."
                } catch (e: Exception) {
                    genMessage = e.message ?: e.toString()
                } finally {
                    generating = false
                }
            }
        }
    }

    fun stop() {
        aiJob?.cancel()
    }

    /* ------------------------------------------------------------ AI tools */

    fun updateConfig(c: AiConfig) {
        config = c
        AiConfig.save(app, c)
    }

    fun runAi(action: AiAction, aiScope: AiScope, rangeText: String, selection: String?, question: String, lang: String, order: Int, count: Int) {
        if (aiBusy) return
        withConsent {
            aiBusy = true
            aiOutput = ""
            aiStatus = "Starting…"
            lastQuestions = null
            var streamed = ""
            aiJob = scope.launch {
                try {
                    var pages: List<AiPage>? = when (aiScope) {
                        AiScope.Document -> pageTexts(null)
                        AiScope.Page -> pageTexts(listOf(currentPage()))
                        AiScope.Range -> pageTexts(StudyDeck.parsePageRanges(rangeText).filter { it in 1..pageCount() })
                        AiScope.Selection -> null
                    }
                    var text = pages?.joinToString("\n") { it.text } ?: selection.orEmpty()
                    if ((action == AiAction.Explain || action == AiAction.Translate) && !selection.isNullOrBlank()) {
                        text = selection
                        pages = null
                    }
                    if (action != AiAction.Translate && text.isBlank()) {
                        aiOutput = "No text available for this scope. Open a text PDF, run OCR, or select text."
                        aiStatus = "Engine: none · no usable text"
                        return@launch
                    }
                    if (action == AiAction.Ask && question.isBlank()) {
                        aiOutput = "Type a question, then tap Ask."
                        aiStatus = ""
                        return@launch
                    }
                    val result = Ai.run(
                        app, config, action, text, pages, question, lang, order, count,
                        onToken = { _, full ->
                            if (streamed.isEmpty()) aiStatus = "Writing…"
                            streamed = full
                            aiOutput = full
                        },
                        onProgress = { aiStatus = it.message },
                    )
                    aiOutput = result.text
                    aiStatus = "Engine: ${result.engineLabel}${if (result.empty) " · no usable text" else ""}${if (result.note.isNotEmpty()) ". ${result.note}" else ""}"
                    if (action == AiAction.Questions && !result.questions.isNullOrEmpty()) lastQuestions = result
                } catch (e: CancellationException) {
                    aiStatus = "Stopped."
                    if (streamed.isNotEmpty()) aiOutput = "$streamed\n\n[Stopped]"
                } catch (e: Exception) {
                    aiStatus = e.message ?: e.toString()
                } finally {
                    aiBusy = false
                }
            }
        }
    }

    /** "Study these": questions from the AI tools go straight into the deck. */
    fun importLast(): Int {
        val d = deck ?: return 0
        val r = lastQuestions ?: return 0
        val added = StudyDeck.addQuestions(d, r.questions.orEmpty(), r.engineLabel)
        if (added.isNotEmpty()) markDirty()
        mode = StudyDeck.Mode.New
        resetRound()
        genMessage = if (added.isNotEmpty()) "Added ${added.size} question${if (added.size == 1) "" else "s"} from AI tools." else "Those questions are already in the deck."
        return added.size
    }
}
