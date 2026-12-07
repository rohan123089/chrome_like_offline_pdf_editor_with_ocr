package com.rohanw.pdfeditor.note

import android.app.Application
import android.net.Uri
import android.provider.OpenableColumns
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.rohanw.pdfeditor.core.Annotation
import com.rohanw.pdfeditor.core.InkMath
import com.rohanw.pdfeditor.core.InkPoint
import com.rohanw.pdfeditor.library.Library
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

enum class NoteInkMode { Off, Show, Draw }

enum class NoteInkTool { Pen, Highlighter, Eraser }

/**
 * Tablet note Reading + app-local ink. Parallel to [com.rohanw.pdfeditor.board.BoardViewModel].
 */
class NoteViewModel(application: Application) : AndroidViewModel(application) {
    private val inkStore = NoteInkStore(application)
    private val library = Library(application)

    var active by mutableStateOf(false)
        private set
    var uri by mutableStateOf<Uri?>(null)
        private set
    var name by mutableStateOf("")
        private set
    /** Library tree URI this note was opened from (for wikilink resolution), or null. */
    var treeUri by mutableStateOf<String?>(null)
        private set
    var html by mutableStateOf("")
        private set
    var title by mutableStateOf("")
        private set
    var loading by mutableStateOf(false)
        private set
    var error by mutableStateOf<String?>(null)
        private set

    var inkMode by mutableStateOf(NoteInkMode.Show)
    var inkTool by mutableStateOf(NoteInkTool.Pen)
    var penColor by mutableStateOf("#111827")
    var highlighterColor by mutableStateOf("#fff200")
    var penWidth by mutableStateOf(2.0)
    var items by mutableStateOf<List<Annotation>>(emptyList())
        private set
    var historyVersion by mutableIntStateOf(0)
        private set
    /** WebView scrollY in CSS/content pixels — ink uses the same space. */
    var scrollY by mutableStateOf(0f)

    private val undo = ArrayDeque<List<Annotation>>()
    private val redo = ArrayDeque<List<Annotation>>()
    private var saveJob: Job? = null

    private val _messages = MutableSharedFlow<String>(extraBufferCapacity = 8)
    val messages: SharedFlow<String> = _messages

    private val _openPdf = MutableSharedFlow<Pair<Uri, Int>>(extraBufferCapacity = 4)
    val openPdf: SharedFlow<Pair<Uri, Int>> = _openPdf

    fun open(uri: Uri, displayName: String? = null, fromTree: String? = null) {
        active = true
        this.uri = uri
        treeUri = fromTree
        name = displayName ?: queryName(uri) ?: uri.lastPathSegment?.substringAfterLast('/') ?: "Note"
        loading = true
        error = null
        html = ""
        items = emptyList()
        undo.clear(); redo.clear(); historyVersion++
        inkMode = NoteInkMode.Show
        scrollY = 0f
        viewModelScope.launch {
            val text = withContext(Dispatchers.IO) {
                runCatching {
                    getApplication<Application>().contentResolver.openInputStream(uri)?.use {
                        it.readBytes().toString(Charsets.UTF_8)
                    }
                }.getOrNull()
            }
            if (text == null) {
                error = "Couldn't read this note."
                loading = false
                return@launch
            }
            val rendered = MarkdownHtml.render(text, name)
            title = rendered.title
            html = rendered.html
            val doc = withContext(Dispatchers.IO) { inkStore.load(uri.toString()) }
            items = doc.items
            if (!doc.inkVisible) inkMode = NoteInkMode.Off
            loading = false
            library.touch(uri, name, pages = 0, sizeBytes = text.length.toLong())
        }
    }

    fun close() {
        flush()
        active = false
        uri = null
        html = ""
        items = emptyList()
        error = null
    }

    fun updateScrollY(y: Float) {
        scrollY = y.coerceAtLeast(0f)
    }

    fun cycleInkMode() {
        inkMode = when (inkMode) {
            NoteInkMode.Off -> NoteInkMode.Show
            NoteInkMode.Show -> NoteInkMode.Draw
            NoteInkMode.Draw -> NoteInkMode.Off
        }
        scheduleSave()
    }

    fun changeInkMode(mode: NoteInkMode) {
        inkMode = mode
        scheduleSave()
    }

    fun addStroke(points: List<InkPoint>, highlighter: Boolean) {
        if (points.size < 2) return
        val base = if (highlighter) penWidth * 4 else penWidth
        val b = InkMath.drawingBounds(points, base)
        val ann = Annotation.create(
            "id" to Annotation.newId(),
            "type" to "drawing",
            "x" to b[0], "y" to b[1], "w" to b[2], "h" to b[3],
            "color" to if (highlighter) highlighterColor else penColor,
            "stroke" to base,
            "highlighter" to highlighter,
            "opacity" to if (highlighter) 0.38 else null,
            "points" to Annotation.pointsJson(points),
        )
        pushHistory()
        items = items + ann
        scheduleSave()
    }

    fun eraseAt(x: Double, y: Double, radius: Double = 12.0) {
        var changed = false
        val next = ArrayList<Annotation>()
        for (ann in items) {
            if (ann.type != "drawing" || ann.points.isEmpty()) {
                next += ann
                continue
            }
            val runs = InkMath.eraseStrokeNearPoint(ann.points, x, y, radius)
            if (runs.size == 1 && runs[0].size == ann.points.size) {
                next += ann
            } else {
                changed = true
                for (run in runs) {
                    if (run.size < 2) continue
                    val base = ann.stroke ?: 2.0
                    val b = InkMath.drawingBounds(run, base)
                    next += ann.with(
                        "id" to Annotation.newId(),
                        "x" to b[0], "y" to b[1], "w" to b[2], "h" to b[3],
                    ).withPoints(run)
                }
            }
        }
        if (!changed) return
        pushHistory()
        items = next
        scheduleSave()
    }

    fun canUndo() = undo.isNotEmpty()
    fun canRedo() = redo.isNotEmpty()

    fun undo() {
        if (undo.isEmpty()) return
        redo.addLast(items)
        items = undo.removeLast()
        historyVersion++
        scheduleSave()
    }

    fun redo() {
        if (redo.isEmpty()) return
        undo.addLast(items)
        items = redo.removeLast()
        historyVersion++
        scheduleSave()
    }

    private fun pushHistory() {
        undo.addLast(items)
        if (undo.size > 40) undo.removeFirst()
        redo.clear()
        historyVersion++
    }

    fun flush() {
        val key = uri?.toString() ?: return
        saveJob?.cancel()
        val snapshot = NoteInkStore.Doc(key, inkVisible = inkMode != NoteInkMode.Off, items = items)
        viewModelScope.launch(Dispatchers.IO) { inkStore.save(snapshot) }
    }

    private fun scheduleSave() {
        val key = uri?.toString() ?: return
        saveJob?.cancel()
        saveJob = viewModelScope.launch {
            delay(400)
            val snapshot = NoteInkStore.Doc(key, inkVisible = inkMode != NoteInkMode.Off, items = items)
            withContext(Dispatchers.IO) { inkStore.save(snapshot) }
        }
    }

    /**
     * Follow a wikilink / MD path from the current note.
     * Same-note headings use [onSameNoteHeading]; PDFs emit [openPdf]; notes reopen this viewer.
     */
    fun followLink(target: String, subpath: String, onSameNoteHeading: (String) -> Unit) {
        val t = target.trim()
        val sub = subpath.trim()
        if (t.isEmpty() && sub.isNotEmpty()) {
            onSameNoteHeading(sub.removePrefix("^"))
            return
        }
        if (t.startsWith("http://") || t.startsWith("https://") || t.startsWith("mailto:")) {
            return // handled by WebView
        }
        val page = Regex("""(?i)page=(\d+)""").find(sub)?.groupValues?.get(1)?.toIntOrNull()
        val base = t.substringAfterLast('/').substringAfterLast('\\')
        val tree = treeUri
        viewModelScope.launch {
            val hits = if (tree != null) {
                withContext(Dispatchers.IO) {
                    runCatching {
                        library.listAllDocs(Uri.parse(tree)).filter { matchName(it.name, base) }
                    }.getOrDefault(emptyList())
                }
            } else emptyList()
            when {
                hits.isEmpty() -> _messages.tryEmit("Couldn't find “${base.ifBlank { t }}” in this folder.")
                hits.size > 1 -> _messages.tryEmit("Several files match “$base” — open one from Home.")
                else -> {
                    val hit = hits.first()
                    val u = Uri.parse(hit.uri)
                    when {
                        MarkdownHtml.isPdfName(hit.name) -> {
                            active = false
                            _openPdf.tryEmit(u to ((page ?: 1) - 1).coerceAtLeast(0))
                        }
                        MarkdownHtml.isNoteName(hit.name) -> open(u, hit.name, fromTree = tree)
                        else -> _messages.tryEmit("Can't open “${hit.name}” here.")
                    }
                }
            }
        }
    }

    private fun matchName(fileName: String, target: String): Boolean {
        if (target.isBlank()) return false
        val a = fileName.lowercase()
        val b = target.lowercase()
        if (a == b) return true
        val stem = a.substringBeforeLast('.')
        val tStem = b.substringBeforeLast('.')
        return stem == b || stem == tStem || a == "$b.md" || a == "$b.txt" || a == "$b.pdf"
    }

    private fun queryName(uri: Uri): String? = runCatching {
        getApplication<Application>().contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
            if (c.moveToFirst()) c.getString(0) else null
        }
    }.getOrNull()
}
