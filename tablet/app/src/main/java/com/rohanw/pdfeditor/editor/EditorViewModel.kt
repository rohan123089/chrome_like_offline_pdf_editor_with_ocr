package com.rohanw.pdfeditor.editor

import android.app.Application
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import androidx.compose.runtime.mutableStateMapOf
import com.rohanw.pdfeditor.core.Annotation
import com.rohanw.pdfeditor.core.Box
import com.rohanw.pdfeditor.core.Edits
import com.rohanw.pdfeditor.core.InkMath
import com.rohanw.pdfeditor.core.InkPoint
import com.rohanw.pdfeditor.core.PageText
import android.provider.DocumentsContract
import com.rohanw.pdfeditor.core.PageGeometry
import com.rohanw.pdfeditor.library.FolderFile
import com.rohanw.pdfeditor.library.FolderNode
import com.rohanw.pdfeditor.library.Library
import com.rohanw.pdfeditor.library.LibraryHit
import com.rohanw.pdfeditor.library.TextIndex
import com.rohanw.pdfeditor.ai.AiPage
import com.rohanw.pdfeditor.convert.Conversion
import com.rohanw.pdfeditor.study.StudyController
import com.rohanw.pdfeditor.ocr.OcrCache
import com.rohanw.pdfeditor.ocr.OcrEngine
import com.rohanw.pdfeditor.ocr.OcrPage
import com.rohanw.pdfeditor.ocr.Searchable
import com.rohanw.pdfeditor.ocr.needsOcr
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.drop
import androidx.compose.runtime.snapshotFlow
import kotlinx.coroutines.sync.withLock
import com.rohanw.pdfeditor.core.bboxOf
import com.rohanw.pdfeditor.pdf.FieldKind
import com.rohanw.pdfeditor.pdf.FormWidget
import com.rohanw.pdfeditor.pdf.Forms
import com.rohanw.pdfeditor.pdf.OpeFile
import com.rohanw.pdfeditor.pdf.PageOps
import com.rohanw.pdfeditor.pdf.PageSize
import com.rohanw.pdfeditor.pdf.PdfiumDoc
import com.rohanw.pdfeditor.pdf.StampPosition
import com.rohanw.pdfeditor.ui.toolbar.Placement
import io.legere.pdfiumandroid.api.PdfPasswordException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.util.UUID

enum class Tool(val dragRect: Boolean = false) {
    Hand, Select, Lasso, Pen, Highlighter, Eraser, Shape, Text, Note, ChangeText,
    Sticker(true), Redact(true), FormText(true), FormCheck(true), SigField(true),
}

enum class EraserMode { Stroke, Partial }

data class TextSelection(val page: Int, val from: Int, val to: Int)

data class SearchHit(val page: Int, val range: IntRange, val box: Box)

sealed interface DocState {
    data object Empty : DocState
    data object Loading : DocState
    data class NeedsPassword(val uri: Uri, val wrong: Boolean) : DocState
    data class Error(val message: String) : DocState
    class Ready(val doc: PdfiumDoc, val sizes: List<PageSize>, val title: String) : DocState
}

sealed interface EditorEvent {
    /** A conversion finished; ask where to save it ([name] is the suggested file name). */
    data class SaveNewPdf(val name: String) : EditorEvent

    data class Message(val text: String) : EditorEvent
    data object RequestSaveAs : EditorEvent
    /** Scroll so [y] (page points, view space) on 1-based [page] is near the top. */
    data class ScrollTo(val page: Int, val y: Double = 0.0) : EditorEvent
}

class EditorViewModel(application: Application) : AndroidViewModel(application) {
    var docState by mutableStateOf<DocState>(DocState.Empty)
        private set
    var annotations by mutableStateOf<List<Annotation>>(emptyList())
        private set
    var dirty by mutableStateOf(false)
        private set
    var saving by mutableStateOf(false)
        private set

    var tool by mutableStateOf(Tool.Pen)
    var penColor by mutableStateOf("#111827")
    var highlighterColor by mutableStateOf("#fff200")
    /** Base widths in page points. */
    var penWidth by mutableStateOf(2.0)
    var highlighterWidth by mutableStateOf(14.0)
    var eraserMode by mutableStateOf(EraserMode.Stroke)
    var eraserRadius by mutableStateOf(8.0)
    var shapeKind by mutableStateOf("rect")
    var fingerDraws by mutableStateOf(false)

    /** Live preview while dragging a shape: page index (1-based) and the annotation. */
    var shapePreview by mutableStateOf<Annotation?>(null)

    /** Undo entry. [base] is shared by reference until a page operation replaces the PDF. */
    private class Snap(val annotations: List<Annotation>, val base: ByteArray?)

    private val history = ArrayDeque<Snap>()
    private val redoStack = ArrayDeque<Snap>()
    val canUndo get() = history.isNotEmpty()
    val canRedo get() = redoStack.isNotEmpty()
    private var historyVersion by mutableStateOf(0)

    private val _events = MutableSharedFlow<EditorEvent>(extraBufferCapacity = 8)
    val events: SharedFlow<EditorEvent> = _events

    private var uri: Uri? = null
    private var password: String? = null
    private var baseBytes: ByteArray? = null
    private var docId: String = ""
    private var studyDeckJson: String? = null

    /** Reads [historyVersion] so Compose recomposes undo/redo buttons. */
    fun historyState(): Pair<Boolean, Boolean> {
        historyVersion
        return canUndo to canRedo
    }

    /* ------------------------------------------------------------------ library */

    val library = Library(application)
    var recents by mutableStateOf(library.recents())
        private set
    var showLibrary by mutableStateOf(true)

    fun removeRecent(uri: String) {
        library.remove(uri)
        recents = library.recents()
        if (folderFiles.values.none { list -> list.any { it.uri == uri } }) textIndex.remove(uri)
    }

    fun setRecentNote(uri: String, note: String) {
        library.setNote(uri, note)
        recents = library.recents()
    }

    var folders by mutableStateOf(library.folders())
        private set
    /** Scanned folder trees keyed by root tree URI. */
    val folderTrees = mutableStateMapOf<String, FolderNode>()
    /** Flat PDF list per root (for indexing / counts). Derived from [folderTrees]. */
    val folderFiles = mutableStateMapOf<String, List<FolderFile>>()
    var folderLoading by mutableStateOf<String?>(null)
        private set

    fun addFolder(tree: Uri) {
        runCatching {
            getApplication<Application>().contentResolver.takePersistableUriPermission(
                tree, Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION,
            )
        }
        library.addFolder(tree)
        folders = library.folders()
        loadFolder(tree.toString())
    }

    fun removeFolder(uri: String) {
        library.removeFolder(uri)
        folders = library.folders()
        folderTrees.remove(uri)
        folderFiles.remove(uri)
    }

    fun loadFolder(uri: String) {
        viewModelScope.launch {
            folderLoading = uri
            val root = folders.firstOrNull { it.uri == uri }
            val name = root?.name ?: "Folder"
            val tree = library.scanTree(Uri.parse(uri), name)
            folderTrees[uri] = tree
            folderFiles[uri] = tree.allFiles()
            if (folderLoading == uri) folderLoading = null
        }
    }

    val textIndex = TextIndex(application)
    var libraryHits by mutableStateOf<List<LibraryHit>>(emptyList())
        private set
    private var librarySearchJob: kotlinx.coroutines.Job? = null

    fun searchLibrary(query: String) {
        librarySearchJob?.cancel()
        if (query.trim().length < 2) {
            libraryHits = emptyList()
            return
        }
        librarySearchJob = viewModelScope.launch {
            kotlinx.coroutines.delay(250)
            libraryHits = textIndex.search(query)
        }
    }

    var indexProgress by mutableStateOf<Pair<Int, Int>?>(null)
        private set

    /** Indexes every recent and folder file that isn't indexed yet. */
    fun indexLibrary() {
        if (indexProgress != null) return
        viewModelScope.launch {
            val app = getApplication<Application>()
            val names = LinkedHashMap<String, String>()
            recents.forEach { names[it.uri] = it.name }
            folderFiles.values.flatten().forEach { names.putIfAbsent(it.uri, it.name) }
            val todo = names.filterKeys { !textIndex.has(it) }
            if (todo.isEmpty()) {
                _events.tryEmit(EditorEvent.Message("Every file is already indexed."))
                return@launch
            }
            var done = 0
            indexProgress = 0 to todo.size
            for ((u, name) in todo) {
                runCatching {
                    val bytes = withContext(Dispatchers.IO) { app.contentResolver.openInputStream(Uri.parse(u))?.use { it.readBytes() } } ?: return@runCatching
                    val doc = PdfiumDoc.open(app, bytes)
                    try {
                        val ocr = withContext(Dispatchers.IO) { ocrCache.read(OcrCache.sha256(bytes)) }
                        textIndex.put(u, name, (0 until doc.pageCount).map { i ->
                            val own = doc.pageText(i)
                            val o = ocr[i + 1]
                            if (o != null && own.count { !it.isWhitespace() } < 25) o.text else own
                        })
                    } finally {
                        doc.close()
                    }
                }
                done++
                indexProgress = done to todo.size
            }
            indexProgress = null
            _events.tryEmit(EditorEvent.Message("Indexed $done file(s)."))
        }
    }

    private fun indexOpenDoc() {
        val ready = docState as? DocState.Ready ?: return
        val target = uri ?: return
        viewModelScope.launch {
            val pages = (1..ready.sizes.size).map { p -> loadText(ready, p).text }
            if (docState === ready) textIndex.put(target.toString(), ready.title, pages)
        }
    }

    /** Opens a file for a read-only preview; the caller closes it. */
    suspend fun openPreview(target: String): PdfiumDoc {
        val app = getApplication<Application>()
        val bytes = withContext(Dispatchers.IO) {
            app.contentResolver.openInputStream(Uri.parse(target))?.use { it.readBytes() } ?: error("Could not read the file.")
        }
        return PdfiumDoc.open(app, bytes)
    }

    /* ------------------------------------------------------------------ open / save */

    fun open(target: Uri, password: String? = null, page: Int? = null, query: String? = null) {
        viewModelScope.launch {
            finishTextEdit()
            study.close()
            closeDocument()
            showLibrary = false
            docState = DocState.Loading
            try {
                val app = getApplication<Application>()
                val bytes = withContext(Dispatchers.IO) {
                    app.contentResolver.openInputStream(target)?.use { it.readBytes() } ?: error("Could not read the file.")
                }
                val read = withContext(Dispatchers.Default) {
                    runCatching { OpeFile.read(bytes) }.getOrElse { OpeFile.ReadResult("", emptyList(), null, null, 0) }
                }
                val base = read.baseBytes ?: bytes
                val pending = withContext(Dispatchers.IO) { journal.read(target.toString()) }
                    ?.takeIf { it.base != null || it.annotations != read.annotations }
                val doc = PdfiumDoc.open(app, pending?.base ?: base, password)
                this@EditorViewModel.password = password
                PageOps.password = password
                uri = target
                fileBase = base
                baseBytes = pending?.base ?: base
                docId = read.docId.ifEmpty { pending?.docId?.ifEmpty { null } ?: UUID.randomUUID().toString() }
                studyDeckJson = read.studyDeckJson
                history.clear()
                redoStack.clear()
                if (pending != null) {
                    // Undo goes back to what is in the file.
                    history.addLast(Snap(read.annotations, base))
                    annotations = pending.annotations
                    dirty = true
                    _events.tryEmit(EditorEvent.Message("Restored unsaved changes. Undo to discard them."))
                } else {
                    annotations = read.annotations
                    dirty = false
                }
                historyVersion++
                resetViewState()
                val name = displayName(target)
                docState = DocState.Ready(doc, doc.sizes, name)
                study.load(docId, name, doc.pageCount, studyDeckJson)
                editingField = null
                loadForms()
                if (pending?.base == null) loadOcrForFile(bytes) else remapOcr(null)
                showLibrary = false
                library.touch(target, name, doc.pageCount, bytes.size.toLong())
                recents = library.recents()
                launch {
                    doc.render(0, 300)?.let { library.saveThumb(target, it) }
                    recents = library.recents()
                }
                if (page != null || !query.isNullOrBlank()) launch {
                    kotlinx.coroutines.delay(350)
                    if (page != null) goToPage(page) else search(query!!)
                }
                launch {
                    kotlinx.coroutines.delay(2500)
                    indexOpenDoc()
                }
            } catch (e: PdfPasswordException) {
                docState = DocState.NeedsPassword(target, wrong = password != null)
            } catch (e: Exception) {
                docState = DocState.Error(e.message ?: "Could not open this PDF.")
            }
        }
    }

    fun save() {
        val target = uri ?: return
        writeTo(target, onFailure = { _events.tryEmit(EditorEvent.RequestSaveAs) })
    }

    fun saveAs(target: Uri) {
        runCatching {
            getApplication<Application>().contentResolver.takePersistableUriPermission(
                target,
                Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION,
            )
        }
        writeTo(target, onFailure = { _events.tryEmit(EditorEvent.Message("Couldn't save to that location.")) }) {
            uri = target
            val ready = docState as? DocState.Ready
            if (ready != null) docState = DocState.Ready(ready.doc, ready.sizes, displayName(target))
        }
    }

    private fun writeTo(target: Uri, onFailure: () -> Unit, onSuccess: () -> Unit = {}) {
        val base = baseBytes ?: return
        val snapshot = annotations
        viewModelScope.launch {
            saving = true
            val result = runCatching {
                val written = withContext(Dispatchers.Default) { OpeFile.write(base, snapshot, docId, studyDeckJson, password = password) }
                withContext(Dispatchers.IO) {
                    getApplication<Application>().contentResolver.openOutputStream(target, "wt")?.use { it.write(written.bytes) }
                        ?: error("no output stream")
                }
                written
            }
            saving = false
            result.onSuccess { written ->
                val oldUri = uri
                fileBase = base
                if (annotations === snapshot && baseBytes === base) {
                    dirty = false
                    journalJob?.cancel()
                    withContext(Dispatchers.IO) {
                        journal.clear(target.toString())
                        if (oldUri != null) journal.clear(oldUri.toString())
                    }
                }
                onSuccess()
                val notes = buildList {
                    if (written.skipped.isNotEmpty()) add("${written.skipped.size} item(s) couldn't be saved")
                    if (written.missingGlyphs > 0) add("${written.missingGlyphs} character(s) replaced")
                }
                _events.tryEmit(EditorEvent.Message(if (notes.isEmpty()) "Saved" else "Saved. " + notes.joinToString("; ")))
            }.onFailure { onFailure() }
        }
    }

    private fun displayName(target: Uri): String {
        val resolver = getApplication<Application>().contentResolver
        runCatching {
            resolver.query(target, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                if (c.moveToFirst()) return c.getString(0)
            }
        }
        return target.lastPathSegment ?: "Document"
    }

    private fun closeDocument() {
        val ready = docState as? DocState.Ready ?: return
        CoroutineScope(Dispatchers.IO + NonCancellable).launch { ready.doc.close() }
    }

    override fun onCleared() {
        val ready = docState as? DocState.Ready
        if (ready != null) CoroutineScope(Dispatchers.IO + NonCancellable).launch { ready.doc.close() }
    }

    /* ------------------------------------------------------------------ commands */

    private fun snapshot() {
        history.addLast(Snap(annotations, baseBytes))
        if (history.size > 80) history.removeFirst()
        redoStack.clear()
        historyVersion++
    }

    private fun commit(next: List<Annotation>) {
        annotations = next
        dirty = true
        scheduleJournal()
    }

    /* ------------------------------------------------------------------ autosave journal */

    private val journal = Journal(application)
    /** Base PDF as it is in the file on disk; differs from [baseBytes] after page operations. */
    private var fileBase: ByteArray? = null
    private var journalJob: kotlinx.coroutines.Job? = null

    private fun scheduleJournal() {
        journalJob?.cancel()
        journalJob = viewModelScope.launch {
            kotlinx.coroutines.delay(1500)
            writeJournal()
        }
    }

    private suspend fun writeJournal() {
        val target = uri ?: return
        if (!dirty) return
        val anns = annotations
        val base = baseBytes
        val changed = if (base != null && base !== fileBase) base else null
        val id = docId
        withContext(Dispatchers.IO) { runCatching { journal.write(target.toString(), id, anns, changed) } }
    }

    /** Called when the app goes to the background. */
    fun autosaveNow() {
        study.flushNow()
        journalJob?.cancel()
        if (!dirty) return
        CoroutineScope(Dispatchers.IO + NonCancellable).launch { writeJournal() }
    }

    fun add(ann: Annotation) {
        snapshot()
        commit(annotations + ann)
    }

    fun removeIds(ids: Collection<String>, recordHistory: Boolean = true) {
        if (ids.isEmpty()) return
        val set = ids.toSet()
        if (recordHistory) snapshot()
        commit(annotations.filterNot { it.id in set })
    }

    fun update(id: String, recordHistory: Boolean = true, transform: (Annotation) -> Annotation) {
        val index = annotations.indexOfFirst { it.id == id }
        if (index < 0) return
        if (recordHistory) snapshot()
        commit(annotations.toMutableList().also { it[index] = transform(it[index]) })
    }

    fun undo() {
        if (pageOpRunning) return
        finishTextEdit()
        val prev = history.removeLastOrNull() ?: return
        redoStack.addLast(Snap(annotations, baseBytes))
        historyVersion++
        restore(prev)
    }

    fun redo() {
        if (pageOpRunning) return
        val next = redoStack.removeLastOrNull() ?: return
        history.addLast(Snap(annotations, baseBytes))
        historyVersion++
        restore(next)
    }

    private fun restore(s: Snap) {
        selectedIds = emptySet()
        if (s.base != null && s.base !== baseBytes) {
            viewModelScope.launch {
                remapOcr(null)
                replaceBase(s.base)
                commit(s.annotations)
            }
        } else {
            commit(s.annotations)
        }
    }

    /* ------------------------------------------------------------------ ink */

    fun addDrawing(page: Int, points: List<InkPoint>, highlighter: Boolean) {
        if (points.isEmpty()) return
        val base = if (highlighter) highlighterWidth else penWidth
        val b = InkMath.drawingBounds(points, base)
        val ann = Annotation.create(
            "id" to Annotation.newId(),
            "type" to "drawing",
            "page" to page,
            "x" to b[0], "y" to b[1], "w" to b[2], "h" to b[3],
            "color" to if (highlighter) highlighterColor else penColor,
            "stroke" to base,
            "highlighter" to if (highlighter) true else null,
            "opacity" to if (highlighter) 0.38 else null,
            "points" to Annotation.pointsJson(points),
        )
        add(ann)
    }

    private var eraserBatchOpen = false

    fun beginEraser() {
        eraserBatchOpen = false
    }

    /** One undo step per eraser gesture: the first change in the gesture records history. */
    fun eraseAt(page: Int, x: Double, y: Double, radiusPts: Double) {
        val hits = InkMath.annotationIdsUnderEraser(annotations, page, x, y, radiusPts)
        if (hits.isEmpty()) return
        val partial = eraserMode == EraserMode.Partial
        val next = mutableListOf<Annotation>()
        var changed = false
        for (ann in annotations) {
            if (ann.id !in hits) {
                next += ann
                continue
            }
            if (partial && ann.type == "drawing") {
                val runs = InkMath.eraseStrokeNearPoint(ann.points, x, y, radiusPts)
                if (runs.size == 1 && runs[0].size == ann.points.size) {
                    next += ann
                    continue
                }
                changed = true
                val base = ann.stroke ?: 3.0
                runs.forEachIndexed { i, run ->
                    val b = InkMath.drawingBounds(run, base)
                    next += ann.with(
                        "id" to if (i == 0) ann.id else Annotation.newId(),
                        "x" to b[0], "y" to b[1], "w" to b[2], "h" to b[3],
                    ).withPoints(run)
                }
            } else if (partial) {
                next += ann
            } else {
                changed = true
            }
        }
        if (!changed) return
        if (!eraserBatchOpen) {
            snapshot()
            eraserBatchOpen = true
        }
        commit(next)
    }

    fun previewShape(page: Int, ax: Double, ay: Double, bx: Double, by: Double) {
        shapePreview = InkMath.shapeFromDrag(shapeKind, page, penColor, penWidth, ax, ay, bx, by)
    }

    fun commitShape() {
        val preview = shapePreview ?: return
        shapePreview = null
        if (preview.w < penWidth * 2 + 8 && preview.h < penWidth * 2 + 8) return
        add(preview.with("id" to Annotation.newId()))
    }

    fun cancelShape() {
        shapePreview = null
    }

    fun addTextBox(page: Int, x: Double, y: Double, note: Boolean) {
        val ann = Annotation.create(
            "id" to Annotation.newId(),
            "type" to if (note) "note" else "text",
            "page" to page,
            "x" to x, "y" to y, "w" to if (note) 180.0 else 200.0, "h" to if (note) 120.0 else 40.0,
            "text" to "",
            "fontSize" to if (note) 14.0 else 16.0,
            "color" to "#111827",
        )
        startTextBox(ann)
    }

    private fun startTextBox(ann: Annotation) {
        finishTextEdit()
        add(ann)
        newTextBoxId = ann.id
        editingTextId = ann.id
    }

    var editingTextId by mutableStateOf<String?>(null)
    /** A box created just now: if it is left empty, its creation is undone without a trace. */
    private var newTextBoxId: String? = null

    fun setText(id: String, text: String) {
        update(id, recordHistory = id == editingTextId && id != newTextBoxId && !textEditSnapshotTaken) { it.with("text" to text) }
        if (id == editingTextId) textEditSnapshotTaken = true
    }

    private var textEditSnapshotTaken = false

    fun beginTextEdit(id: String) {
        if (editingTextId == id) return
        finishTextEdit()
        textEditSnapshotTaken = false
        editingTextId = id
    }

    fun finishTextEdit() {
        val id = editingTextId ?: return
        editingTextId = null
        textEditSnapshotTaken = false
        val created = newTextBoxId == id
        newTextBoxId = null
        val ann = annotations.firstOrNull { it.id == id } ?: return
        if (ann.type == "formtext" || !ann.text.isNullOrBlank()) return
        if (created && history.isNotEmpty()) {
            annotations = history.removeLast().annotations
            historyVersion++
        } else {
            removeIds(listOf(id))
        }
    }

    /* ------------------------------------------------------------------ taps */

    /** Study stickers currently uncovered (view state only, like the desktop). */
    var revealed by mutableStateOf<Set<String>>(emptySet())
        private set

    /** Text, Note and Change-text taps: edit the box under the point, otherwise make a new one. */
    fun tapWithTextTool(page: Int, x: Double, y: Double, slop: Double) {
        val hit = Edits.hitTest(annotations, page, x, y, slop)
        if (hit != null && Edits.isTextual(hit)) {
            beginTextEdit(hit.id)
            return
        }
        if (editingTextId != null) {
            finishTextEdit()
            return
        }
        when (tool) {
            Tool.Note -> addTextBox(page, x, y, note = true)
            Tool.ChangeText -> addChangeText(page, x, y)
            else -> addTextBox(page, x, y, note = false)
        }
    }

    /** A tap on a page with any tool that isn't handled by the pen layer. */
    fun tapOnPage(page: Int, x: Double, y: Double, slop: Double) {
        if (tool == Tool.Text || tool == Tool.Note || tool == Tool.ChangeText) {
            tapWithTextTool(page, x, y, slop)
            return
        }
        textSelection = null
        if (tool == Tool.Lasso) {
            if (!selectionContains(page, x, y, slop)) select(null)
            return
        }
        val hit = Edits.hitTest(annotations, page, x, y, slop)
        when {
            hit?.type == "sticker" && (tool != Tool.Select || hit.id in selectedIds) ->
                revealed = if (hit.id in revealed) revealed - hit.id else revealed + hit.id
            hit?.type == "formcheck" && (tool != Tool.Select || hit.id in selectedIds) -> toggleCheck(hit.id)
            tool == Tool.Select && hit != null && hit.id in selectedIds && Edits.isTextual(hit) -> beginTextEdit(hit.id)
            tool == Tool.Select -> {
                finishTextEdit()
                select(hit?.id)
            }
            hit != null && hit.type == "formtext" -> beginTextEdit(hit.id)
            else -> finishTextEdit()
        }
    }

    /* ------------------------------------------------------------------ page text */

    /** Text layout per 1-based page, loaded when a page first shows. */
    val pageTexts = mutableStateMapOf<Int, PageText>()

    fun ensureText(page: Int) {
        if (pageTexts.containsKey(page)) return
        val ready = docState as? DocState.Ready ?: return
        pageTexts[page] = PageText.EMPTY
        viewModelScope.launch { pageTexts[page] = loadText(ready, page) }
    }

    /** The page's own text, or its OCR text when the page is a scan. */
    private suspend fun loadText(ready: DocState.Ready, page: Int): PageText {
        val own = ready.doc.textLayout(page - 1)
        if (!needsOcr(own)) return own
        val ocr = ocrPages[page] ?: return own
        return OcrEngine.toPageText(ocr, ready.doc.geometries[page - 1])
    }

    /* ------------------------------------------------------------------ OCR */

    private val ocrCache = OcrCache(application)
    /** OCR results per 1-based page for the open document. */
    val ocrPages = mutableStateMapOf<Int, OcrPage>()
    /** Hash of the file as opened; null when results must not be cached (password, edited pages). */
    private var ocrSha: String? = null
    var autoOcr by mutableStateOf(true)
    var ocrBusyPage by mutableStateOf<Int?>(null)
        private set
    var ocrProgress by mutableStateOf<Pair<Int, Int>?>(null)
        private set
    private val ocrMutex = kotlinx.coroutines.sync.Mutex()

    private fun startAutoOcr() {
        viewModelScope.launch {
            androidx.compose.runtime.snapshotFlow { currentPage to (docState as? DocState.Ready)?.doc }
                .collectLatest { (page, doc) ->
                    if (doc == null || !autoOcr) return@collectLatest
                    kotlinx.coroutines.delay(1500)
                    ocrPageIfSparse(page)
                }
        }
    }

    private suspend fun ocrPageIfSparse(page: Int): Boolean {
        val ready = docState as? DocState.Ready ?: return false
        if (page !in 1..ready.sizes.size || ocrPages.containsKey(page)) return false
        if (!needsOcr(ready.doc.textLayout(page - 1))) return false
        return runOcr(ready, page)
    }

    private suspend fun runOcr(ready: DocState.Ready, page: Int): Boolean = ocrMutex.withLock {
        if (docState !== ready) return false
        ocrBusyPage = page
        try {
            val size = ready.sizes[page - 1]
            val widthPx = (size.width * 2.5).toInt().coerceIn(800, 3000)
            val bmp = ready.doc.render(page - 1, widthPx) ?: return false
            val result = runCatching { OcrEngine.recognize(bmp, ready.doc.geometries[page - 1]) }.getOrNull()
            bmp.recycle()
            if (result == null || docState !== ready) return false
            ocrPages[page] = result
            pageTexts[page] = OcrEngine.toPageText(result, ready.doc.geometries[page - 1])
            ocrSha?.let { sha -> withContext(Dispatchers.IO) { ocrCache.write(sha, ready.sizes.size, page, result) } }
            true
        } finally {
            ocrBusyPage = null
        }
    }

    /** OCRs every scanned page of the document. */
    fun ocrAll() {
        val ready = docState as? DocState.Ready ?: return
        if (ocrProgress != null) return
        viewModelScope.launch {
            val todo = ready.sizes.indices.map { it + 1 }.filter { p ->
                !ocrPages.containsKey(p) && needsOcr(ready.doc.textLayout(p - 1))
            }
            if (todo.isEmpty()) {
                _events.tryEmit(EditorEvent.Message("Every page already has text."))
                return@launch
            }
            var done = 0
            ocrProgress = 0 to todo.size
            for (p in todo) {
                if (docState !== ready) break
                if (runOcr(ready, p)) done++
                ocrProgress = done to todo.size
            }
            ocrProgress = null
            _events.tryEmit(EditorEvent.Message("Recognised text on $done page(s)."))
            if (done > 0) indexOpenDoc()
        }
    }

    /** Writes a copy with an invisible OCR text layer (and the annotations) to [target]. */
    fun saveSearchable(target: Uri) {
        val base = baseBytes ?: return
        val ready = docState as? DocState.Ready ?: return
        val anns = annotations
        viewModelScope.launch {
            val pages = HashMap<Int, OcrPage>()
            for ((p, r) in ocrPages) {
                if (needsOcr(ready.doc.textLayout(p - 1))) pages[p - 1] = r
            }
            if (pages.isEmpty()) {
                _events.tryEmit(EditorEvent.Message("No OCR text yet. Run \"Recognise text\" first."))
                return@launch
            }
            saving = true
            val ok = runCatching {
                val bytes = withContext(Dispatchers.Default) {
                    val withText = Searchable.addTextLayer(base, pages, password)
                    OpeFile.write(withText, anns, docId, studyDeckJson).bytes
                }
                writeBytes(target, bytes)
            }.isSuccess
            saving = false
            _events.tryEmit(EditorEvent.Message(if (ok) "Saved a searchable copy" else "Couldn't save the searchable copy."))
        }
    }

    private fun loadOcrForFile(bytes: ByteArray) {
        ocrPages.clear()
        ocrSha = null
        if (password != null) return
        viewModelScope.launch {
            val sha = withContext(Dispatchers.Default) { OcrCache.sha256(bytes) }
            val cached = withContext(Dispatchers.IO) { ocrCache.read(sha) }
            ocrSha = sha
            if (cached.isEmpty()) return@launch
            ocrPages.putAll(cached)
            val ready = docState as? DocState.Ready ?: return@launch
            for (p in cached.keys) {
                if (pageTexts.containsKey(p)) pageTexts[p] = loadText(ready, p)
            }
        }
    }

    /** After a page operation: OCR follows its pages, and nothing is cached against the old file hash. */
    private fun remapOcr(order: List<Int?>?) {
        ocrSha = null
        if (order == null) {
            ocrPages.clear()
            return
        }
        val old = ocrPages.toMap()
        ocrPages.clear()
        order.forEachIndexed { i, src -> if (src != null) old[src + 1]?.let { ocrPages[i + 1] = it } }
    }

    var highlightSnapToText by mutableStateOf(true)

    /** Live text highlight while the pen drags across text. */
    var textHighlightPreview by mutableStateOf<List<Annotation>>(emptyList())
        private set
    private var textAnchor = -1

    /** Starts a text highlight when the pen lands on text. Returns false to draw freehand instead. */
    fun beginTextHighlight(page: Int, x: Double, y: Double): Boolean {
        if (!highlightSnapToText) return false
        val text = pageTexts[page] ?: return false
        val i = text.indexAt(x, y, slop = 2.0)
        if (i < 0) return false
        textAnchor = i
        previewTextHighlight(page, x, y)
        return true
    }

    fun previewTextHighlight(page: Int, x: Double, y: Double) {
        val text = pageTexts[page] ?: return
        val j = text.indexAt(x, y, slop = 40.0).takeIf { it >= 0 } ?: return
        textHighlightPreview = text.lineRects(textAnchor, j).map { r -> highlightBox(page, r) }
    }

    private fun highlightBox(page: Int, r: Box) = Annotation.create(
        "id" to Annotation.newId(),
        "type" to "highlight",
        "page" to page,
        "x" to r.x1, "y" to r.y1, "w" to r.width, "h" to r.height,
        "color" to highlighterColor,
        "opacity" to 0.35,
    )

    fun commitTextHighlight() {
        val list = textHighlightPreview
        textHighlightPreview = emptyList()
        textAnchor = -1
        if (list.isEmpty()) return
        snapshot()
        commit(annotations + list)
    }

    fun cancelTextHighlight() {
        textHighlightPreview = emptyList()
        textAnchor = -1
    }

    /* ------------------------------------------------------------------ text selection (copy) */

    var textSelection by mutableStateOf<TextSelection?>(null)

    fun selectTextAt(page: Int, x: Double, y: Double, extendFrom: Int? = null): Boolean {
        val text = pageTexts[page] ?: return false
        val i = text.indexAt(x, y, slop = if (extendFrom == null) 4.0 else 40.0)
        if (i < 0) return false
        textSelection = if (extendFrom == null) {
            val word = wordAround(text, i)
            TextSelection(page, word.first, word.last)
        } else {
            TextSelection(page, extendFrom, i)
        }
        return true
    }

    private fun wordAround(text: PageText, i: Int): IntRange {
        var a = i
        var b = i
        while (a > 0 && text.text[a - 1].isLetterOrDigit()) a--
        while (b < text.length - 1 && text.text[b + 1].isLetterOrDigit()) b++
        return a..b
    }

    fun selectedText(): String {
        val sel = textSelection ?: return ""
        return pageTexts[sel.page]?.substring(sel.from, sel.to).orEmpty()
    }

    fun selectionRects(): List<Box> {
        val sel = textSelection ?: return emptyList()
        return pageTexts[sel.page]?.lineRects(sel.from, sel.to).orEmpty()
    }

    fun highlightTextSelection() {
        val sel = textSelection ?: return
        val rects = selectionRects()
        textSelection = null
        if (rects.isEmpty()) return
        snapshot()
        commit(annotations + rects.map { highlightBox(sel.page, it) })
    }

    /* ------------------------------------------------------------------ change text */

    /** Covers the line of text under the point with an editable replacement. */
    fun addChangeText(page: Int, x: Double, y: Double) {
        val text = pageTexts[page]
        val i = text?.indexAt(x, y, slop = 3.0) ?: -1
        val ann = if (text != null && i >= 0) {
            val line = text.lineAround(i)
            val r = text.lineRects(line.first, line.last).firstOrNull()
            if (r == null) null else Annotation.create(
                "id" to Annotation.newId(),
                "type" to "changetext",
                "page" to page,
                "x" to r.x1 - 1, "y" to r.y1 - 1, "w" to r.width + 2, "h" to r.height + 2,
                "text" to text.substring(line.first, line.last).trim(),
                "fontSize" to (r.height * 0.82).coerceAtLeast(5.0),
                "color" to "#111827",
                "coverColor" to "#ffffff",
            )
        } else null
        startTextBox(
            ann ?: Annotation.create(
                "id" to Annotation.newId(), "type" to "changetext", "page" to page,
                "x" to x, "y" to y - 8, "w" to 160.0, "h" to 20.0,
                "text" to "", "fontSize" to 12.0, "color" to "#111827", "coverColor" to "#ffffff",
            ),
        )
    }

    /* ------------------------------------------------------------------ drag-rect tools */

    fun previewRect(page: Int, ax: Double, ay: Double, bx: Double, by: Double) {
        val x = minOf(ax, bx)
        val y = minOf(ay, by)
        val w = kotlin.math.abs(bx - ax)
        val h = kotlin.math.abs(by - ay)
        val base = mutableListOf<Pair<String, Any?>>(
            "id" to "preview", "page" to page, "x" to x, "y" to y, "w" to w, "h" to h,
        )
        base += when (tool) {
            Tool.Redact -> listOf("type" to "redact", "color" to "#111827", "opacity" to 1.0)
            Tool.Sticker -> listOf("type" to "sticker", "covered" to true, "label" to "Tap to reveal", "color" to "#c67139")
            Tool.FormText -> listOf("type" to "formtext", "text" to "", "fontSize" to 13.0)
            Tool.FormCheck -> listOf("type" to "formcheck", "checked" to false)
            Tool.SigField -> listOf("type" to "sigfield", "label" to "Sign here")
            else -> return
        }
        shapePreview = Annotation.create(*base.toTypedArray())
    }

    fun commitRect() {
        val preview = shapePreview ?: return
        shapePreview = null
        if (preview.w < 6 || preview.h < 6) return
        val ann = preview.with("id" to Annotation.newId())
        add(ann)
        if (ann.type == "formtext") beginTextEdit(ann.id)
    }

    fun toggleCheck(id: String) = update(id) { it.with("checked" to (it.bool("checked") != true)) }

    /* ------------------------------------------------------------------ selection */

    var selectedIds by mutableStateOf<Set<String>>(emptySet())

    val selected: List<Annotation> get() = selectedIds.let { ids -> annotations.filter { it.id in ids } }

    fun select(id: String?) {
        selectedIds = if (id == null) emptySet() else setOf(id)
    }

    private var editGestureOpen = false

    /** Call at the start of a drag; the whole drag becomes one undo step. */
    fun beginEditGesture() {
        editGestureOpen = false
    }

    private fun gestureCommit(next: List<Annotation>) {
        if (!editGestureOpen) {
            snapshot()
            editGestureOpen = true
        }
        commit(next)
    }

    /** Drag one text box by its grip or body (works while it is being edited). */
    fun moveTextBox(id: String, dx: Double, dy: Double) = dragTextBox(id) { Edits.move(it, dx, dy) }

    /** Drag a text box's corner; text keeps its size and reflows. */
    fun resizeTextBox(id: String, w: Double, h: Double) = dragTextBox(id) { Edits.resize(it, w, h) }

    private fun dragTextBox(id: String, transform: (Annotation) -> Annotation) {
        val index = annotations.indexOfFirst { it.id == id }
        if (index < 0) return
        val next = annotations.toMutableList().also { it[index] = transform(it[index]) }
        // A box made moments ago is undone whole if left empty, so its drags take no history.
        if (id == newTextBoxId) commit(next) else gestureCommit(next)
    }

    /** True when the point is on, or within [slop] of, a text box on that page. */
    fun textBoxNear(page: Int, x: Double, y: Double, slop: Double): Boolean =
        annotations.any { a ->
            a.page == page && Edits.isTextual(a) &&
                x >= a.x - slop && x <= a.x + a.w + slop && y >= a.y - slop && y <= a.y + a.h + slop
        }

    fun moveSelected(dx: Double, dy: Double) {
        val ids = selectedIds
        if (ids.isEmpty()) return
        gestureCommit(annotations.map { if (it.id in ids) Edits.move(it, dx, dy) else it })
    }

    fun resizeSelected(w: Double, h: Double) {
        val id = selectedIds.singleOrNull() ?: return
        gestureCommit(annotations.map { if (it.id == id) Edits.resize(it, w, h) else it })
    }

    fun deleteSelected() {
        val ids = selectedIds
        selectedIds = emptySet()
        removeIds(ids)
    }

    fun duplicateSelected() {
        val copies = selected.map { Edits.duplicate(it) }
        if (copies.isEmpty()) return
        snapshot()
        commit(annotations + copies)
        selectedIds = copies.map { it.id }.toSet()
    }

    fun recolorSelected(color: String) {
        val ids = selectedIds
        if (ids.isEmpty()) return
        snapshot()
        commit(annotations.map { if (it.id in ids && Edits.recolorable(it)) it.with("color" to color) else it })
    }

    fun bringSelectedToFront() {
        val ids = selectedIds
        if (ids.isEmpty()) return
        snapshot()
        commit(annotations.filterNot { it.id in ids } + annotations.filter { it.id in ids })
    }

    /* ------------------------------------------------------------------ images and signatures */

    private val prefs get() = getApplication<Application>().getSharedPreferences("editor", 0)

    var savedSignature by mutableStateOf<String?>(null)
        private set

    private var toolPrefsLoaded = false

    fun loadPrefs() {
        savedSignature = prefs.getString("signature", null)
        if (toolPrefsLoaded) return
        toolPrefsLoaded = true
        val s = ToolSettings.load(getApplication())
        tool = s.tool
        penColor = s.penColor
        highlighterColor = s.highlighterColor
        penWidth = s.penWidth
        highlighterWidth = s.highlighterWidth
        eraserRadius = s.eraserRadius
        eraserMode = s.eraserMode
        highlightSnapToText = s.highlightSnapToText
        fingerDraws = s.fingerDraws
        penPalette = s.penPalette
        highlighterPalette = s.highlighterPalette
        favorites = s.favorites
        barPlacement = s.bar
        barCollapsed = s.barCollapsed
        viewModelScope.launch {
            snapshotFlow { currentToolSettings() }.drop(1).collect { ToolSettings.save(getApplication(), it) }
        }
    }

    private fun currentToolSettings() = ToolSettings(
        tool, penColor, highlighterColor, penWidth, highlighterWidth, eraserRadius, eraserMode,
        highlightSnapToText, fingerDraws, penPalette, highlighterPalette, favorites,
        barPlacement, barCollapsed,
    )

    /** Floating tool bar position and whether it's shrunk to a single dot. */
    var barPlacement by mutableStateOf(Placement())
    var barCollapsed by mutableStateOf(false)

    /* ------------------------------------------------------------------ colours and favourite pens */

    var penPalette by mutableStateOf(ToolSettings.DEFAULT_PEN_PALETTE)
    var highlighterPalette by mutableStateOf(ToolSettings.DEFAULT_HIGHLIGHTER_PALETTE)
    var favorites by mutableStateOf<List<PenPreset>>(emptyList())

    /** The palette and colour the toolbar shows: the highlighter's own, otherwise the pen's. */
    private val editingHighlighter get() = tool == Tool.Highlighter

    val activePalette: List<String> get() = if (editingHighlighter) highlighterPalette else penPalette
    val activeColor: String get() = if (editingHighlighter) highlighterColor else penColor

    fun setActiveColor(color: String) {
        if (editingHighlighter) highlighterColor = color else penColor = color
    }

    fun addPaletteColor(color: String) {
        val c = color.lowercase()
        if (!ToolSettings.isColor(c)) return
        if (editingHighlighter) {
            if (c !in highlighterPalette) highlighterPalette = (highlighterPalette + c).takeLast(ToolSettings.MAX_PALETTE)
        } else if (c !in penPalette) {
            penPalette = (penPalette + c).takeLast(ToolSettings.MAX_PALETTE)
        }
        setActiveColor(c)
    }

    fun removePaletteColor(color: String) {
        if (editingHighlighter) {
            if (highlighterPalette.size > 1) highlighterPalette = highlighterPalette - color
        } else if (penPalette.size > 1) {
            penPalette = penPalette - color
        }
    }

    fun currentPreset(): PenPreset? = when (tool) {
        Tool.Pen, Tool.Shape -> PenPreset(false, penColor, penWidth)
        Tool.Highlighter -> PenPreset(true, highlighterColor, highlighterWidth)
        else -> null
    }

    fun saveFavorite() {
        val p = currentPreset() ?: return
        if (p in favorites) return
        favorites = (favorites + p).takeLast(ToolSettings.MAX_FAVORITES)
        _events.tryEmit(EditorEvent.Message("Saved to favourite pens"))
    }

    fun removeFavorite(p: PenPreset) {
        favorites = favorites - p
    }

    /** Switching pens keeps each tool's own colour, so the pen and highlighter never overwrite each other. */
    fun applyFavorite(p: PenPreset) {
        finishTextEdit()
        textSelection = null
        if (p.highlighter) {
            highlighterColor = p.color
            highlighterWidth = p.width
            tool = Tool.Highlighter
        } else {
            penColor = p.color
            penWidth = p.width
            tool = Tool.Pen
        }
        select(null)
    }

    /* ------------------------------------------------------------------ lasso */

    var lassoPage by mutableStateOf(0)
        private set
    private val lassoPoints = ArrayList<Pair<Double, Double>>()
    var lassoVersion by mutableStateOf(0)
        private set

    /** Current loop in page points (reads [lassoVersion] so Compose redraws as it grows). */
    fun lassoPath(): List<Pair<Double, Double>> {
        lassoVersion
        return lassoPoints.toList()
    }

    fun beginLasso(page: Int, x: Double, y: Double) {
        finishTextEdit()
        selectedIds = emptySet()
        lassoPoints.clear()
        lassoPoints += x to y
        lassoPage = page
        lassoVersion++
    }

    fun extendLasso(x: Double, y: Double) {
        val last = lassoPoints.lastOrNull()
        if (last != null && kotlin.math.hypot(x - last.first, y - last.second) < 1.5) return
        lassoPoints += x to y
        lassoVersion++
    }

    /** Selects everything mostly inside the loop: ink by its points, boxes by their centre. */
    fun finishLasso() {
        val poly = lassoPoints.toList()
        val page = lassoPage
        cancelLasso()
        if (poly.size < 3) return
        val inside = annotations.filter { a ->
            if (a.page != page) return@filter false
            val pts = a.points
            if (pts.isNotEmpty()) {
                pts.count { pointInPolygon(it.x, it.y, poly) } * 2 >= pts.size
            } else {
                pointInPolygon(a.x + a.w / 2, a.y + a.h / 2, poly)
            }
        }
        selectedIds = inside.map { it.id }.toSet()
    }

    fun cancelLasso() {
        lassoPoints.clear()
        lassoPage = 0
        lassoVersion++
    }

    /** True when the point falls inside the box around the current selection on that page. */
    fun selectionContains(page: Int, x: Double, y: Double, slop: Double = 0.0): Boolean {
        val b = Edits.boundsOf(selected.filter { it.page == page }) ?: return false
        return x >= b.x1 - slop && x <= b.x2 + slop && y >= b.y1 - slop && y <= b.y2 + slop
    }

    private fun pointInPolygon(x: Double, y: Double, poly: List<Pair<Double, Double>>): Boolean {
        var inside = false
        var j = poly.size - 1
        for (i in poly.indices) {
            val (xi, yi) = poly[i]
            val (xj, yj) = poly[j]
            if ((yi > y) != (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside
            j = i
        }
        return inside
    }

    fun saveSignature(dataUrl: String) {
        savedSignature = dataUrl
        prefs.edit().putString("signature", dataUrl).apply()
    }

    /** 1-based page nearest the top of the viewport, kept current by the page list. */
    var currentPage by mutableStateOf(1)

    fun placeImageFromUri(source: Uri) {
        viewModelScope.launch {
            val app = getApplication<Application>()
            val result = withContext(Dispatchers.IO) {
                runCatching {
                    val mime = app.contentResolver.getType(source).orEmpty()
                    val bytes = app.contentResolver.openInputStream(source)?.use { it.readBytes() } ?: error("unreadable")
                    ImageData.toDataUrl(bytes, keepAlpha = mime.contains("png") || mime.contains("webp") || mime.contains("gif"))
                }.getOrNull()
            }
            if (result == null) {
                _events.tryEmit(EditorEvent.Message("Couldn't read that image."))
            } else {
                placeImage(result.dataUrl, result.width, result.height)
            }
        }
    }

    /** Places an image (or signature) centred on the current page and selects it. */
    fun placeImage(dataUrl: String, pixelW: Int, pixelH: Int, signature: Boolean = false) {
        val ready = docState as? DocState.Ready ?: return
        val page = currentPage.coerceIn(1, ready.sizes.size)
        val size = ready.sizes[page - 1]
        val maxW = if (signature) 190.0 else size.width * 0.5
        val maxH = if (signature) 72.0 else size.height * 0.4
        val ratio = if (pixelH > 0) pixelW.toDouble() / pixelH else 1.0
        var w = maxW
        var h = w / ratio
        if (h > maxH) {
            h = maxH
            w = h * ratio
        }
        val ann = Annotation.create(
            "id" to Annotation.newId(),
            "type" to if (signature) "signature" else "image",
            "page" to page,
            "x" to (size.width - w) / 2, "y" to (size.height - h) / 2, "w" to w, "h" to h,
            "imageDataUrl" to dataUrl,
        )
        add(ann)
        tool = Tool.Select
        selectedIds = setOf(ann.id)
    }

    /* ------------------------------------------------------------------ navigation and search */

    fun goToPage(page: Int, y: Double = 0.0) {
        _events.tryEmit(EditorEvent.ScrollTo(page, y))
    }

    var searchResults by mutableStateOf<List<SearchHit>>(emptyList())
        private set
    var searchIndex by mutableStateOf(-1)
        private set
    var searching by mutableStateOf(false)
        private set
    private var searchJob: kotlinx.coroutines.Job? = null

    fun search(query: String) {
        searchJob?.cancel()
        val ready = docState as? DocState.Ready ?: return
        if (query.isBlank()) {
            searchResults = emptyList()
            searchIndex = -1
            return
        }
        searchJob = viewModelScope.launch {
            searching = true
            val hits = mutableListOf<SearchHit>()
            for (i in ready.sizes.indices) {
                val text = pageTexts[i + 1]?.takeIf { it !== PageText.EMPTY } ?: loadText(ready, i + 1).also { pageTexts[i + 1] = it }
                for (r in text.find(query)) {
                    val box = text.lineRects(r.first, r.last).firstOrNull() ?: continue
                    hits += SearchHit(i + 1, r, box)
                }
                searchResults = hits.toList()
                if (searchIndex < 0 && hits.isNotEmpty()) showResult(0)
            }
            searching = false
            if (hits.isEmpty()) _events.tryEmit(EditorEvent.Message("No matches"))
        }
    }

    fun nextResult(step: Int) {
        val n = searchResults.size
        if (n == 0) return
        showResult(((searchIndex + step) % n + n) % n)
    }

    private fun showResult(i: Int) {
        searchIndex = i
        val hit = searchResults[i]
        goToPage(hit.page, (hit.box.y1 - 60).coerceAtLeast(0.0))
    }

    fun clearSearch() {
        searchJob?.cancel()
        searchResults = emptyList()
        searchIndex = -1
        searching = false
    }

    /* ------------------------------------------------------------------ page operations */

    var pageOpRunning by mutableStateOf(false)
        private set

    private suspend fun replaceBase(bytes: ByteArray) {
        val ready = docState as? DocState.Ready ?: return
        val doc = PdfiumDoc.open(getApplication(), bytes, password)
        baseBytes = bytes
        pageTexts.clear()
        clearSearch()
        docState = DocState.Ready(doc, doc.sizes, ready.title)
        CoroutineScope(Dispatchers.IO + NonCancellable).launch { ready.doc.close() }
        loadForms()
    }

    /* ------------------------------------------------------------------ form fields (AcroForm) */

    /** A form widget with its box in view space on 1-based [page]. */
    class FieldView(val widget: FormWidget, val page: Int, val box: Box)

    var formFields by mutableStateOf<List<FieldView>>(emptyList())
        private set
    var editingField by mutableStateOf<FieldView?>(null)
    var showFormFields by mutableStateOf(true)
    private var formsJob: kotlinx.coroutines.Job? = null

    private fun loadForms() {
        formsJob?.cancel()
        formFields = emptyList()
        val ready = docState as? DocState.Ready ?: return
        val base = baseBytes ?: return
        formsJob = viewModelScope.launch {
            val widgets = withContext(Dispatchers.Default) { Forms.read(base, password) }
            if (docState !== ready) return@launch
            formFields = widgets.mapNotNull { w ->
                val g = ready.doc.geometries.getOrNull(w.pageIndex) ?: return@mapNotNull null
                val r = w.rect
                val corners = listOf(r.x1 to r.y1, r.x2 to r.y1, r.x1 to r.y2, r.x2 to r.y2).map { (x, y) -> g.toView.apply(x, y) }
                FieldView(w, w.pageIndex + 1, bboxOf(corners))
            }
        }
    }

    fun formFieldAt(page: Int, x: Double, y: Double): FieldView? =
        if (!showFormFields) null
        else formFields.lastOrNull { it.page == page && x >= it.box.x1 && x <= it.box.x2 && y >= it.box.y1 && y <= it.box.y2 }

    fun tapFormField(f: FieldView) {
        val w = f.widget
        if (w.readOnly) {
            _events.tryEmit(EditorEvent.Message("This field is read-only."))
            return
        }
        when (w.kind) {
            FieldKind.Check -> setFormValue(w.name, if (w.value == w.onValue) "Off" else w.onValue)
            FieldKind.Radio -> if (w.value != w.onValue) setFormValue(w.name, w.onValue)
            FieldKind.Text, FieldKind.Choice -> editingField = f
        }
    }

    fun setFormValue(name: String, value: String) {
        editingField = null
        val base = baseBytes ?: return
        if (pageOpRunning || docState !is DocState.Ready) return
        if (formFields.firstOrNull { it.widget.name == name }?.widget?.value == value) return
        viewModelScope.launch {
            pageOpRunning = true
            try {
                val applied = withContext(Dispatchers.Default) { Forms.apply(base, password, mapOf(name to value)) }
                if (applied.failed.isNotEmpty()) {
                    _events.tryEmit(EditorEvent.Message("Couldn't fill that field."))
                    return@launch
                }
                snapshot()
                replaceBase(applied.bytes)
                commit(annotations)
            } catch (e: Exception) {
                _events.tryEmit(EditorEvent.Message(e.message ?: "Couldn't fill that field."))
            } finally {
                pageOpRunning = false
            }
        }
    }

    private fun runPageOp(
        done: String,
        transform: (ByteArray) -> ByteArray,
        remap: (List<Annotation>, List<PageGeometry>, List<PageGeometry>) -> List<Annotation>,
    ) {
        val base = baseBytes ?: return
        val ready = docState as? DocState.Ready ?: return
        if (pageOpRunning) return
        finishTextEdit()
        selectedIds = emptySet()
        viewModelScope.launch {
            pageOpRunning = true
            try {
                val next = withContext(Dispatchers.Default) { transform(base) }
                val oldGeoms = ready.doc.geometries
                snapshot()
                replaceBase(next)
                val newGeoms = (docState as DocState.Ready).doc.geometries
                commit(remap(annotations, oldGeoms, newGeoms))
                _events.tryEmit(EditorEvent.Message(done))
            } catch (e: Exception) {
                _events.tryEmit(EditorEvent.Message(e.message ?: "That page operation failed."))
            } finally {
                pageOpRunning = false
            }
        }
    }

    /** Annotations follow their pages; a page used twice gets copies with new ids. */
    private fun remapByOrder(list: List<Annotation>, order: List<Int?>): List<Annotation> {
        val seen = HashSet<Int>()
        val out = mutableListOf<Annotation>()
        order.forEachIndexed { newIndex, src ->
            if (src == null) return@forEachIndexed
            val first = seen.add(src)
            list.filter { it.page == src + 1 }.forEach { a ->
                out += a.with("page" to newIndex + 1, "id" to if (first) a.id else Annotation.newId())
            }
        }
        return out
    }

    private fun pageCount() = (docState as? DocState.Ready)?.sizes?.size ?: 0

    private fun reorderOp(done: String, order: List<Int?>, blank: Pair<Float, Float> = 612f to 792f) =
        runPageOp(done, { PageOps.reorder(it, order, blank) }) { list, _, _ ->
            remapOcr(order)
            remapByOrder(list, order)
        }

    private fun identityExcept(skip: Set<Int> = emptySet()): List<Int?> = (0 until pageCount()).map { if (it in skip) null else it }

    fun rotatePages(indices: Collection<Int>, delta: Int) {
        val set = indices.toSet()
        val ocrOrder = identityExcept(set)
        runPageOp(if (set.size == 1) "Page rotated" else "${set.size} pages rotated", { PageOps.rotate(it, set, delta) }) { list, old, new ->
            remapOcr(ocrOrder)
            list.map { a -> if (a.page - 1 in set) OpeFile.transformRecord(a, old[a.page - 1], new[a.page - 1]) else a }
        }
    }

    fun deletePages(indices: Collection<Int>) {
        val set = indices.toSet()
        val keep = (0 until pageCount()).filter { it !in set }
        if (keep.isEmpty()) {
            _events.tryEmit(EditorEvent.Message("A PDF needs at least one page."))
            return
        }
        reorderOp(if (set.size == 1) "Page deleted" else "${set.size} pages deleted", keep)
    }

    fun duplicatePage(index: Int) {
        val n = pageCount()
        reorderOp("Page duplicated", (0..index).toList() + index + (index + 1 until n))
    }

    fun insertBlankPage(after: Int) {
        val ready = docState as? DocState.Ready ?: return
        val n = ready.sizes.size
        val ref = ready.sizes.getOrNull(after.coerceIn(0, n - 1))
        val size = if (ref != null) ref.width.toFloat() to ref.height.toFloat() else 612f to 792f
        val order: List<Int?> = (0..after).toList() + listOf(null) + (after + 1 until n).toList()
        reorderOp("Blank page added", order, size)
    }

    fun movePage(from: Int, to: Int) {
        val n = pageCount()
        if (from == to || from !in 0 until n || to !in 0 until n) return
        val order = (0 until n).toMutableList()
        order.add(to, order.removeAt(from))
        reorderOp("Page moved", order)
    }

    /** Saves the chosen pages, with their annotations, as a new PDF. */
    fun extractPages(spec: String, target: Uri) {
        val base = baseBytes ?: return
        val indices = PageOps.parseRanges(spec, pageCount())
        if (indices == null) {
            _events.tryEmit(EditorEvent.Message("Use page ranges like 1-3, 5, 8-"))
            return
        }
        val anns = remapByOrder(annotations, indices)
        viewModelScope.launch {
            val ok = runCatching {
                val bytes = withContext(Dispatchers.Default) {
                    OpeFile.write(PageOps.extract(base, indices), anns, UUID.randomUUID().toString()).bytes
                }
                writeBytes(target, bytes)
            }.isSuccess
            _events.tryEmit(EditorEvent.Message(if (ok) "Saved ${indices.size} page(s) as a new PDF" else "Couldn't save the pages."))
        }
    }

    /** Writes every page, or each range in [spec], as its own PDF into a folder the user picked. */
    fun splitToFolder(tree: Uri, spec: String?) {
        val base = baseBytes ?: return
        val n = pageCount()
        val groups: List<List<Int>> = if (spec.isNullOrBlank()) {
            (0 until n).map { listOf(it) }
        } else {
            spec.split(';', '|').mapNotNull { PageOps.parseRanges(it, n) }
        }
        if (groups.isEmpty()) {
            _events.tryEmit(EditorEvent.Message("Use ranges like 1-3; 4-6; 7-"))
            return
        }
        val stem = (docState as? DocState.Ready)?.title?.removeSuffix(".pdf")?.removeSuffix(".PDF") ?: "document"
        val snapshotAnns = annotations
        viewModelScope.launch {
            val resolver = getApplication<Application>().contentResolver
            val made = runCatching {
                val parent = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree))
                var count = 0
                for (g in groups) {
                    val name = if (g.size == 1) "$stem p${g[0] + 1}.pdf" else "$stem p${g.first() + 1}-${g.last() + 1}.pdf"
                    val bytes = withContext(Dispatchers.Default) {
                        OpeFile.write(PageOps.extract(base, g), remapByOrder(snapshotAnns, g), UUID.randomUUID().toString()).bytes
                    }
                    val out = withContext(Dispatchers.IO) {
                        DocumentsContract.createDocument(resolver, parent, "application/pdf", name)
                    } ?: continue
                    writeBytes(out, bytes)
                    count++
                }
                count
            }.getOrDefault(0)
            _events.tryEmit(EditorEvent.Message(if (made > 0) "Created $made PDF(s)" else "Couldn't write to that folder."))
        }
    }

    /** Appends another PDF (and any annotations it carries from this editor). */
    fun mergeFrom(source: Uri) {
        val app = getApplication<Application>()
        val offset = pageCount()
        viewModelScope.launch {
            val other = runCatching {
                withContext(Dispatchers.IO) { app.contentResolver.openInputStream(source)?.use { it.readBytes() } }
            }.getOrNull()
            if (other == null) {
                _events.tryEmit(EditorEvent.Message("Couldn't read that PDF."))
                return@launch
            }
            val read = withContext(Dispatchers.Default) { runCatching { OpeFile.read(other) }.getOrNull() }
            val otherBase = read?.baseBytes ?: other
            val extra = read?.annotations.orEmpty().map { it.with("page" to it.page + offset, "id" to Annotation.newId()) }
            val ocrOrder = identityExcept()
            runPageOp("PDF added at the end", { PageOps.merge(it, otherBase) }) { list, _, _ ->
                remapOcr(ocrOrder)
                list + extra
            }
        }
    }

    /** Burns "Page n of N"-style numbers into the pages. {n} and {total} are replaced. */
    fun addPageNumbers(format: String, position: StampPosition, startAt: Int, fontSize: Float = 10f) {
        val n = pageCount()
        runPageOp("Page numbers added", { b ->
            PageOps.stamp(b, (0 until n).toList(), position, fontSize) { i ->
                format.replace("{n}", (startAt + i).toString()).replace("{total}", (startAt + n - 1).toString())
            }
        }) { list, _, _ ->
            remapOcr(identityExcept())
            list
        }
    }

    fun addBatesNumbers(prefix: String, startAt: Int, digits: Int, position: StampPosition = StampPosition.BOTTOM_RIGHT) {
        val n = pageCount()
        runPageOp("Bates numbers added", { b ->
            PageOps.stamp(b, (0 until n).toList(), position, 9f) { i -> prefix + (startAt + i).toString().padStart(digits, '0') }
        }) { list, _, _ ->
            remapOcr(identityExcept())
            list
        }
    }

    val redactionCount: Int get() = annotations.count { it.type == "redact" }

    /**
     * Burns redaction boxes into their pages: each affected page becomes an image with the boxes
     * painted black, so the covered text and graphics are gone from the file.
     */
    fun applyRedactions(dpi: Int = 200) {
        val ready = docState as? DocState.Ready ?: return
        val redacts = annotations.filter { it.type == "redact" }
        if (redacts.isEmpty()) {
            _events.tryEmit(EditorEvent.Message("Draw redaction boxes first (More tools → Redaction box)."))
            return
        }
        val byPage = redacts.groupBy { it.page - 1 }.filterKeys { it in ready.sizes.indices }
        val ids = redacts.map { it.id }.toSet()
        viewModelScope.launch {
            pageOpRunning = true
            val images = HashMap<Int, android.graphics.Bitmap>()
            val sizes = HashMap<Int, Pair<Float, Float>>()
            try {
                for ((i, boxes) in byPage) {
                    val size = ready.sizes[i]
                    val k = dpi / 72.0
                    val bmp = ready.doc.render(i, (size.width * k).toInt()) ?: error("Couldn't render page ${i + 1}")
                    val canvas = android.graphics.Canvas(bmp)
                    val paint = android.graphics.Paint().apply { color = android.graphics.Color.BLACK }
                    val sx = bmp.width / size.width
                    val sy = bmp.height / size.height
                    boxes.forEach { r ->
                        canvas.drawRect((r.x * sx).toFloat(), (r.y * sy).toFloat(), ((r.x + r.w) * sx).toFloat(), ((r.y + r.h) * sy).toFloat(), paint)
                    }
                    images[i] = bmp
                    sizes[i] = size.width.toFloat() to size.height.toFloat()
                }
            } catch (e: Exception) {
                pageOpRunning = false
                _events.tryEmit(EditorEvent.Message(e.message ?: "Redaction failed."))
                return@launch
            }
            pageOpRunning = false
            // Shared OCR contract rule 6: no OCR text survives on a burned page.
            val ocrOrder = identityExcept(byPage.keys)
            runPageOp("Redacted ${byPage.size} page(s). Save to make it permanent.", { PageOps.burnPages(it, images, sizes) }) { list, _, _ ->
                remapOcr(ocrOrder)
                list.filterNot { it.id in ids }
            }
        }
    }

    /* ---------------------------------------------------------- conversion and compare */

    /** Shown as a progress line while a conversion runs. */
    var converting by mutableStateOf<String?>(null)
        private set
    var compareResult by mutableStateOf<Conversion.CompareResult?>(null)
        private set
    private var pendingNewPdf: ByteArray? = null

    fun dismissCompare() {
        compareResult?.pages?.forEach { it.diff?.recycle() }
        compareResult = null
    }

    /** A throwaway PDFium document of the current state, so renders include editor annotations. */
    private suspend fun <T> withCurrentState(block: suspend (PdfiumDoc) -> T): T? {
        val base = baseBytes ?: return null
        val anns = annotations
        val bytes = withContext(Dispatchers.Default) { OpeFile.write(base, anns, docId, studyDeckJson, password = password).bytes }
        val doc = PdfiumDoc.open(getApplication(), bytes)
        return try { block(doc) } finally { doc.close() }
    }

    private fun runConversion(label: String, work: suspend () -> Unit) {
        if (converting != null) return
        viewModelScope.launch {
            converting = label
            try {
                work()
            } catch (e: Exception) {
                _events.tryEmit(EditorEvent.Message(e.message ?: "That conversion failed."))
            } finally {
                converting = null
            }
        }
    }

    /** Writes each page (or the pages in [spec]) as an image into a folder the user picked. */
    fun exportImages(tree: Uri, spec: String, jpeg: Boolean, scale: Float) {
        val n = pageCount()
        val pages = if (spec.isBlank()) (1..n).toList() else PageOps.parseRanges(spec, n)?.map { it + 1 }
        if (pages.isNullOrEmpty()) {
            _events.tryEmit(EditorEvent.Message("Use page ranges like 1-3, 5, 8-"))
            return
        }
        val base = Conversion.sanitizeBaseName((docState as? DocState.Ready)?.title)
        val resolver = getApplication<Application>().contentResolver
        runConversion("Exporting images…") {
            val parent = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree))
            var made = 0
            withCurrentState { doc ->
                for ((i, p) in pages.withIndex()) {
                    converting = "Exporting page $p (${i + 1} of ${pages.size})…"
                    val bmp = Conversion.renderPage(doc, p, scale) ?: continue
                    val bytes = withContext(Dispatchers.Default) { Conversion.encode(bmp, jpeg).also { bmp.recycle() } }
                    val name = Conversion.imageFileName(base, p, jpeg)
                    withContext(Dispatchers.IO) {
                        val out = DocumentsContract.createDocument(resolver, parent, if (jpeg) "image/jpeg" else "image/png", name)
                            ?: return@withContext
                        resolver.openOutputStream(out, "wt")?.use { it.write(bytes) }
                        made++
                    }
                }
            }
            _events.tryEmit(EditorEvent.Message(if (made > 0) "Saved $made image(s)" else "Couldn't write to that folder."))
        }
    }

    fun imagesToPdf(uris: List<Uri>, fit: Conversion.PageFit) {
        if (uris.isEmpty()) return
        val app = getApplication<Application>()
        runConversion("Building PDF from ${uris.size} image(s)…") {
            val bytes = withContext(Dispatchers.IO) { Conversion.imagesToPdf(app, uris, fit) }
            offerNewPdf(bytes, if (uris.size == 1) Conversion.displayName(app, uris[0]).substringBeforeLast('.') else "Images")
        }
    }

    fun markdownToPdf(uri: Uri) {
        val app = getApplication<Application>()
        runConversion("Converting Markdown…") {
            val name = Conversion.displayName(app, uri).substringBeforeLast('.')
            val text = withContext(Dispatchers.IO) {
                app.contentResolver.openInputStream(uri)?.use { it.readBytes().toString(Charsets.UTF_8) }
            } ?: error("Couldn't read that file.")
            val bytes = withContext(Dispatchers.Default) { Conversion.markdownToPdf(text, null) }
            offerNewPdf(bytes, name)
        }
    }

    private fun offerNewPdf(bytes: ByteArray, name: String) {
        pendingNewPdf = bytes
        _events.tryEmit(EditorEvent.SaveNewPdf("${name.ifBlank { "Converted" }}.pdf"))
    }

    /** Writes the last conversion to [target] and opens it. */
    fun saveNewPdf(target: Uri) {
        val bytes = pendingNewPdf ?: return
        pendingNewPdf = null
        viewModelScope.launch {
            val ok = runCatching { writeBytes(target, bytes) }.isSuccess
            if (ok) open(target) else _events.tryEmit(EditorEvent.Message("Couldn't save the new PDF."))
        }
    }

    fun compareWith(other: Uri) {
        val app = getApplication<Application>()
        runConversion("Comparing…") {
            val otherBytes = withContext(Dispatchers.IO) { app.contentResolver.openInputStream(other)?.use { it.readBytes() } }
                ?: error("Couldn't read that PDF.")
            val otherDoc = runCatching { PdfiumDoc.open(app, otherBytes) }.getOrNull()
                ?: error("Couldn't open that PDF (password-protected PDFs can't be compared yet).")
            try {
                val result = withCurrentState { doc ->
                    Conversion.compare(doc, otherDoc) { i, n -> converting = "Comparing page $i of $n…" }
                }
                dismissCompare()
                compareResult = result
            } finally {
                otherDoc.close()
            }
        }
    }

    private suspend fun writeBytes(target: Uri, bytes: ByteArray) = withContext(Dispatchers.IO) {
        getApplication<Application>().contentResolver.openOutputStream(target, "wt")?.use { it.write(bytes) } ?: error("no output stream")
    }

    private fun resetViewState() {
        pageTexts.clear()
        selectedIds = emptySet()
        textSelection = null
        editingTextId = null
        newTextBoxId = null
        revealed = emptySet()
        clearSearch()
        currentPage = 1
    }

    /* ---------------------------------------------------------- study and AI */

    val study = StudyController(
        application,
        viewModelScope,
        pageTexts = { pages ->
            val ready = docState as? DocState.Ready
            if (ready == null) emptyList()
            else (pages ?: (1..ready.sizes.size).toList()).filter { it in 1..ready.sizes.size }.map { p -> AiPage(p, loadText(ready, p).text) }
        },
        pageCount = { pageCount() },
        currentPage = { currentPage },
        onEmbeddedChanged = { studyDeckJson = it },
        message = { _events.tryEmit(EditorEvent.Message(it)) },
    )

    // Last in the class: everything above must be initialised before these run.
    init {
        startAutoOcr()
    }
}
