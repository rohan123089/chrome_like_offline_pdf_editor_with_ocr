package com.rohanw.pdfeditor.board

import android.app.Application
import android.graphics.Bitmap
import android.net.Uri
import android.provider.OpenableColumns
import android.util.LruCache
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.rohanw.pdfeditor.core.Annotation
import com.rohanw.pdfeditor.core.InkMath
import com.rohanw.pdfeditor.core.InkPoint
import com.rohanw.pdfeditor.editor.ImageData
import com.rohanw.pdfeditor.pdf.PageSize
import com.rohanw.pdfeditor.pdf.PdfiumDoc
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.util.UUID
import kotlin.math.max
import kotlin.math.min

enum class BoardTool { Hand, Select, Pen, Highlighter, Eraser, Text, Note }

/** Where a world point falls: on a page of a PDF object (page points), or on the paper. */
sealed interface BoardHit {
    data class OnPage(val pdfId: String, val page: Int, val px: Double, val py: Double) : BoardHit
    data class OnHeader(val pdfId: String) : BoardHit
    data class OnResize(val pdfId: String) : BoardHit
    data class Paper(val x: Double, val y: Double) : BoardHit
}

class BoardViewModel(application: Application) : AndroidViewModel(application) {
    val store = BoardStore(application)

    var boards by mutableStateOf(store.list())
        private set
    /** True while the board screens are shown instead of the library/editor. */
    var active by mutableStateOf(false)
    var board by mutableStateOf<Board?>(null)
        private set
    var tool by mutableStateOf(BoardTool.Select)
    var penColor by mutableStateOf("#111827")
    var highlighterColor by mutableStateOf("#fff200")
    var penWidth by mutableStateOf(2.0)
    var fingerDraws by mutableStateOf(false)
    var selectedItem by mutableStateOf<String?>(null)
    var selectedPdf by mutableStateOf<String?>(null)
    var busy by mutableStateOf<String?>(null)
        private set
    /** Bumped when a page bitmap arrives so the canvas redraws. */
    var renderTick by mutableIntStateOf(0)
        private set
    var historyVersion by mutableIntStateOf(0)
        private set

    private val _messages = MutableSharedFlow<String>(extraBufferCapacity = 8)
    val messages: SharedFlow<String> = _messages

    private val docs = HashMap<String, PdfiumDoc>()
    private val sizes = HashMap<String, List<PageSize>>()
    private val history = ArrayDeque<Board>()
    private val redo = ArrayDeque<Board>()
    private var saveJob: Job? = null

    fun refreshList() { boards = store.list() }

    /** Canvas size in pixels and screen density, kept current by the board screen. */
    var viewW = 0f
    var viewH = 0f
    var density = 1f

    /** World point at the middle of the screen. */
    fun viewCenter(): Pair<Double, Double> {
        val c = board?.camera ?: Camera()
        val p = c.scale * density
        return ((viewW / 2 - c.x) / p).toDouble() to ((viewH / 2 - c.y) / p).toDouble()
    }

    fun createBoard(name: String) {
        val b = store.create(name.ifBlank { "Untitled board" })
        refreshList()
        openBoard(b.id)
    }

    fun openBoard(id: String) {
        viewModelScope.launch {
            closeDocs()
            store.purgeKept(id)
            val b = withContext(Dispatchers.IO) { store.load(id) } ?: run { _messages.tryEmit("Couldn't open that board."); return@launch }
            history.clear(); redo.clear(); historyVersion++
            selectedItem = null; selectedPdf = null
            board = b
            for (p in b.pdfs) loadDoc(b.id, p.id)
        }
    }

    fun closeBoard() {
        flush()
        board = null
        closeDocs()
        refreshList()
    }

    fun deleteBoard(id: String) {
        if (board?.id == id) { board = null; closeDocs() }
        store.delete(id)
        refreshList()
    }

    fun renameBoard(name: String) {
        val b = board ?: return
        edit(b.copy(name = name.ifBlank { b.name }), record = false)
    }

    fun renameBoard(id: String, name: String) {
        if (board?.id == id) renameBoard(name) else { store.rename(id, name); refreshList() }
    }

    private fun closeDocs() {
        val all = docs.values.toList()
        docs.clear(); sizes.clear(); bitmaps.evictAll()
        CoroutineScope(Dispatchers.IO + NonCancellable).launch { all.forEach { runCatching { it.close() } } }
    }

    private suspend fun loadDoc(boardId: String, pdfId: String) {
        if (docs.containsKey(pdfId)) return
        runCatching {
            val bytes = withContext(Dispatchers.IO) { store.pdfFile(boardId, pdfId).readBytes() }
            val d = PdfiumDoc.open(getApplication(), bytes)
            if (board?.id != boardId) { d.close(); return }
            docs[pdfId] = d
            sizes[pdfId] = d.sizes
            renderTick++
        }
    }

    fun pageSizes(pdfId: String): List<PageSize> = sizes[pdfId].orEmpty()

    /* ------------------------------------------------------------ layout */

    /** Page points to world units for this object. */
    fun pageScale(p: BoardPdf): Double {
        val widest = pageSizes(p.id).maxOfOrNull { it.width } ?: 612.0
        return p.width / widest
    }

    /** Top of each page in world units, plus the object's total height. */
    fun pageTops(p: BoardPdf): Pair<List<Double>, Double> {
        val k = pageScale(p)
        val tops = ArrayList<Double>()
        var y = p.y + OBJECT_HEADER
        val list = pageSizes(p.id)
        if (list.isEmpty()) return emptyList<Double>() to OBJECT_HEADER + 600
        for (s in list) {
            tops += y
            y += s.height * k + PAGE_GAP
        }
        return tops to (y - p.y)
    }

    fun contentBounds(): Bounds? {
        val b = board ?: return null
        var x1 = Double.POSITIVE_INFINITY
        var y1 = Double.POSITIVE_INFINITY
        var x2 = Double.NEGATIVE_INFINITY
        var y2 = Double.NEGATIVE_INFINITY
        for (p in b.pdfs) {
            val h = pageTops(p).second
            x1 = min(x1, p.x); y1 = min(y1, p.y); x2 = max(x2, p.x + p.width); y2 = max(y2, p.y + h)
        }
        for (a in b.items) {
            x1 = min(x1, a.x); y1 = min(y1, a.y); x2 = max(x2, a.x + a.w); y2 = max(y2, a.y + a.h)
        }
        if (!x1.isFinite()) return null
        return Bounds(x1, y1, x2 - x1, y2 - y1)
    }

    fun hitAt(wx: Double, wy: Double): BoardHit {
        val b = board ?: return BoardHit.Paper(wx, wy)
        for (p in b.pdfs.asReversed()) {
            if (wx < p.x || wx > p.x + p.width) continue
            val (tops, total) = pageTops(p)
            if (wy < p.y || wy > p.y + total) continue
            if (wy <= p.y + OBJECT_HEADER) {
                return if (wx >= p.x + p.width - 44) BoardHit.OnResize(p.id) else BoardHit.OnHeader(p.id)
            }
            val k = pageScale(p)
            val list = pageSizes(p.id)
            tops.forEachIndexed { i, top ->
                val h = list[i].height * k
                if (wy >= top && wy <= top + h) return BoardHit.OnPage(p.id, i + 1, (wx - p.x) / k, (wy - top) / k)
            }
            return BoardHit.OnHeader(p.id)
        }
        return BoardHit.Paper(wx, wy)
    }

    fun itemAt(wx: Double, wy: Double, slop: Double): Annotation? =
        board?.items?.lastOrNull { a -> wx >= a.x - slop && wx <= a.x + a.w + slop && wy >= a.y - slop && wy <= a.y + a.h + slop }

    /* ------------------------------------------------------------ rendering */

    private val bitmaps = object : LruCache<String, Bitmap>(64 * 1024 * 1024) {
        override fun sizeOf(key: String, value: Bitmap) = value.byteCount
    }
    private val pending = HashSet<String>()

    /** Best bitmap for the page at roughly [widthPx]; asks for a sharper one in the background. */
    fun pageBitmap(pdfId: String, index: Int, widthPx: Int): Bitmap? {
        val bucket = bucketFor(widthPx)
        val key = "$pdfId#$index#$bucket"
        bitmaps.get(key)?.let { return it }
        val doc = docs[pdfId]
        if (doc != null && pending.add(key)) {
            viewModelScope.launch {
                val bmp = doc.render(index, bucket)
                pending.remove(key)
                if (bmp != null) { bitmaps.put(key, bmp); renderTick++ }
            }
        }
        for (b in BUCKETS.sortedByDescending { it }) bitmaps.get("$pdfId#$index#$b")?.let { return it }
        return null
    }

    private fun bucketFor(px: Int): Int = BUCKETS.firstOrNull { it >= px } ?: BUCKETS.last()

    /* ------------------------------------------------------------ edits */

    private fun edit(next: Board, record: Boolean = true) {
        val cur = board ?: return
        if (record) {
            history.addLast(cur)
            if (history.size > 80) history.removeFirst()
            redo.clear()
            historyVersion++
        }
        board = next
        scheduleSave()
    }

    /** For drags: record once at the start, then update freely. */
    fun beginGesture() {
        val cur = board ?: return
        history.addLast(cur)
        if (history.size > 80) history.removeFirst()
        redo.clear()
        historyVersion++
    }

    fun canUndo() = history.isNotEmpty()
    fun canRedo() = redo.isNotEmpty()

    fun undo() {
        val cur = board ?: return
        val prev = history.removeLastOrNull() ?: return
        redo.addLast(cur)
        applyHistory(cur, prev)
    }

    fun redo() {
        val cur = board ?: return
        val next = redo.removeLastOrNull() ?: return
        history.addLast(cur)
        applyHistory(cur, next)
    }

    /** Undo/redo leave the camera where the user is. */
    private fun applyHistory(cur: Board, target: Board) {
        historyVersion++
        selectedItem = null; selectedPdf = null
        val restored = target.copy(camera = cur.camera)
        val missing = restored.pdfs.filter { it.id !in docs }
        board = restored
        scheduleSave()
        if (missing.isNotEmpty()) viewModelScope.launch {
            for (p in missing) {
                withContext(Dispatchers.IO) { store.restoreKept(restored.id, p.id) }
                loadDoc(restored.id, p.id)
            }
        }
    }

    fun setCamera(c: Camera) {
        val b = board ?: return
        board = b.copy(camera = c.copy(scale = c.scale.coerceIn(CAMERA_MIN, CAMERA_MAX)))
        scheduleSave(2000)
    }

    fun addPdf(uri: Uri, atX: Double? = null, atY: Double? = null) {
        val b = board ?: return
        viewModelScope.launch {
            busy = "Adding PDF…"
            try {
                val app = getApplication<Application>()
                val bytes = withContext(Dispatchers.IO) { app.contentResolver.openInputStream(uri)?.use { it.readBytes() } } ?: error("Couldn't read that file.")
                val id = UUID.randomUUID().toString()
                val probe = runCatching { PdfiumDoc.open(app, bytes) }.getOrElse { throw IllegalStateException("That PDF can't be added (it may need a password).") }
                probe.close()
                withContext(Dispatchers.IO) { store.putPdf(b.id, id, bytes) }
                val n = (board ?: return@launch).pdfs.size
                val p = BoardPdf(id, displayName(uri), atX ?: (80.0 + (n % 4) * 40 + n * 24), atY ?: (80.0 + (n % 3) * 40), DEFAULT_OBJECT_WIDTH)
                val cur = board ?: return@launch
                edit(cur.copy(pdfs = cur.pdfs + p))
                selectedPdf = id
                loadDoc(cur.id, id)
            } catch (e: Exception) {
                _messages.tryEmit(e.message ?: "Couldn't add that PDF.")
            } finally {
                busy = null
            }
        }
    }

    private fun displayName(uri: Uri): String = runCatching {
        getApplication<Application>().contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
            if (c.moveToFirst()) c.getString(0) else null
        }
    }.getOrNull() ?: "document.pdf"

    fun removePdf(id: String) {
        val b = board ?: return
        edit(b.copy(pdfs = b.pdfs.filter { it.id != id }))
        if (selectedPdf == id) selectedPdf = null
        docs.remove(id)?.let { d -> CoroutineScope(Dispatchers.IO + NonCancellable).launch { d.close() } }
    }

    fun movePdf(id: String, dx: Double, dy: Double) {
        val b = board ?: return
        board = b.copy(pdfs = b.pdfs.map { if (it.id == id) it.copy(x = it.x + dx, y = it.y + dy) else it })
        scheduleSave()
    }

    fun resizePdf(id: String, dw: Double) {
        val b = board ?: return
        board = b.copy(pdfs = b.pdfs.map { if (it.id == id) it.copy(width = (it.width + dw).coerceIn(160.0, 4000.0)) else it })
        scheduleSave()
    }

    fun bringToFront(id: String) {
        val b = board ?: return
        val p = b.pdfs.firstOrNull { it.id == id } ?: return
        if (b.pdfs.last().id == id) return
        board = b.copy(pdfs = b.pdfs.filter { it.id != id } + p)
    }

    fun moveItem(id: String, dx: Double, dy: Double) {
        val b = board ?: return
        board = b.copy(items = b.items.map { a ->
            if (a.id != id) a
            else {
                var n = a.with("x" to a.x + dx, "y" to a.y + dy)
                if (a.points.isNotEmpty()) n = n.withPoints(a.points.map { it.copy(x = it.x + dx, y = it.y + dy) })
                n
            }
        })
        scheduleSave()
    }

    fun deleteSelected() {
        val b = board ?: return
        selectedItem?.let { id -> edit(b.copy(items = b.items.filter { it.id != id })); selectedItem = null; return }
        selectedPdf?.let { removePdf(it) }
    }

    fun duplicateSelected() {
        val b = board ?: return
        val a = b.items.firstOrNull { it.id == selectedItem } ?: return
        var n = a.with("id" to Annotation.newId(), "x" to a.x + 24, "y" to a.y + 24)
        if (a.points.isNotEmpty()) n = n.withPoints(a.points.map { it.copy(x = it.x + 24, y = it.y + 24) })
        edit(b.copy(items = b.items + n))
        selectedItem = n.id
    }

    private fun drawingRecord(points: List<InkPoint>, highlighter: Boolean, page: Int?, scale: Double): Annotation {
        val base = (if (highlighter) 14.0 else penWidth) * scale
        val bb = InkMath.drawingBounds(points, base)
        return Annotation.create(
            "id" to Annotation.newId(),
            "type" to "drawing",
            "page" to page,
            "x" to bb[0], "y" to bb[1], "w" to bb[2], "h" to bb[3],
            "color" to if (highlighter) highlighterColor else penColor,
            "stroke" to base,
            "highlighter" to if (highlighter) true else null,
            "opacity" to if (highlighter) 0.38 else null,
            "points" to Annotation.pointsJson(points),
        )
    }

    /** A finished stroke in world units: lands on the page where it started, otherwise on the paper. */
    fun addStroke(world: List<InkPoint>, highlighter: Boolean) {
        val b = board ?: return
        if (world.size < 2) return
        val start = hitAt(world.first().x, world.first().y)
        if (start is BoardHit.OnPage) {
            val p = b.pdfs.firstOrNull { it.id == start.pdfId } ?: return
            val k = pageScale(p)
            val top = pageTops(p).first[start.page - 1]
            val pts = world.map { InkPoint((it.x - p.x) / k, (it.y - top) / k, it.p) }
            val ann = drawingRecord(pts, highlighter, start.page, 1.0)
            edit(b.copy(pdfs = b.pdfs.map { if (it.id == p.id) it.copy(annotations = it.annotations + ann) else it }))
        } else {
            edit(b.copy(items = b.items + drawingRecord(world, highlighter, null, 1.0)))
        }
    }

    private var eraseOpen = false

    fun beginErase() { eraseOpen = false }

    /** Whole-stroke eraser: removes drawings and highlights under the point. */
    fun eraseAt(wx: Double, wy: Double, radius: Double) {
        val b = board ?: return
        fun near(a: Annotation, x: Double, y: Double, r: Double): Boolean {
            if (a.type != "drawing" && a.type != "highlight") return false
            if (x < a.x - r || x > a.x + a.w + r || y < a.y - r || y > a.y + a.h + r) return false
            if (a.type == "highlight" || a.points.isEmpty()) return true
            return a.points.any { (it.x - x) * (it.x - x) + (it.y - y) * (it.y - y) <= r * r * 4 }
        }
        val items = b.items.filterNot { near(it, wx, wy, radius) }
        var changed = items.size != b.items.size
        val hit = hitAt(wx, wy)
        val pdfs = if (hit is BoardHit.OnPage) b.pdfs.map { p ->
            if (p.id != hit.pdfId) p
            else {
                val r = radius / pageScale(p)
                val kept = p.annotations.filterNot { it.page == hit.page && near(it, hit.px, hit.py, r) }
                if (kept.size != p.annotations.size) { changed = true; p.copy(annotations = kept) } else p
            }
        } else b.pdfs
        if (!changed) return
        val next = b.copy(items = items, pdfs = pdfs)
        if (!eraseOpen) { eraseOpen = true; edit(next) } else { board = next; scheduleSave() }
    }

    /** Text box or sticky note at a world point. */
    fun addText(wx: Double, wy: Double, text: String, note: Boolean) {
        val b = board ?: return
        if (text.isBlank()) return
        val hit = hitAt(wx, wy)
        val lines = text.lines()
        val fs = 16.0
        val w = max(120.0, min(420.0, lines.maxOf { it.length } * fs * 0.55 + 16))
        val h = max(32.0, lines.size * fs * 1.3 + 12)
        fun rec(x: Double, y: Double, page: Int?, k: Double) = Annotation.create(
            "id" to Annotation.newId(),
            "type" to if (note) "note" else "text",
            "page" to page,
            "x" to x, "y" to y, "w" to w / k, "h" to h / k,
            "text" to text, "fontSize" to fs / k, "color" to "#111827",
        )
        if (hit is BoardHit.OnPage) {
            val p = b.pdfs.first { it.id == hit.pdfId }
            val ann = rec(hit.px, hit.py, hit.page, pageScale(p))
            edit(b.copy(pdfs = b.pdfs.map { if (it.id == p.id) it.copy(annotations = it.annotations + ann) else it }))
        } else {
            val ann = rec(wx, wy, null, 1.0)
            edit(b.copy(items = b.items + ann))
            selectedItem = ann.id
        }
    }

    fun editItemText(id: String, text: String) {
        val b = board ?: return
        edit(b.copy(items = b.items.map { if (it.id == id) it.with("text" to text) else it }))
    }

    fun placeImage(uri: Uri, cx: Double, cy: Double) {
        viewModelScope.launch {
            val app = getApplication<Application>()
            val img = withContext(Dispatchers.IO) {
                runCatching {
                    val mime = app.contentResolver.getType(uri).orEmpty()
                    val bytes = app.contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: error("unreadable")
                    ImageData.toDataUrl(bytes, keepAlpha = mime.contains("png") || mime.contains("webp") || mime.contains("gif"))
                }.getOrNull()
            } ?: run { _messages.tryEmit("Couldn't read that image."); return@launch }
            val b = board ?: return@launch
            val ratio = if (img.height > 0) img.width.toDouble() / img.height else 1.0
            val w = 360.0
            val h = w / ratio
            val ann = Annotation.create(
                "id" to Annotation.newId(), "type" to "image",
                "x" to cx - w / 2, "y" to cy - h / 2, "w" to w, "h" to h, "imageDataUrl" to img.dataUrl,
            )
            edit(b.copy(items = b.items + ann))
            tool = BoardTool.Select
            selectedItem = ann.id
        }
    }

    /* ------------------------------------------------------------ save / export */

    private fun scheduleSave(delayMs: Long = 600) {
        saveJob?.cancel()
        saveJob = viewModelScope.launch {
            delay(delayMs)
            val b = board ?: return@launch
            withContext(Dispatchers.IO) { runCatching { store.save(b) } }
        }
    }

    fun flush() {
        saveJob?.cancel()
        val b = board ?: return
        CoroutineScope(Dispatchers.IO + NonCancellable).launch { runCatching { store.save(b) } }
    }

    fun exportPdf(target: Uri) {
        val b = board ?: return
        viewModelScope.launch {
            busy = "Exporting…"
            val result = runCatching {
                val out = withContext(Dispatchers.Default) {
                    withContext(Dispatchers.IO) { store.save(b) }
                    BoardStore.export(store, b)
                }
                withContext(Dispatchers.IO) {
                    getApplication<Application>().contentResolver.openOutputStream(target, "wt")?.use { it.write(out.bytes) } ?: error("no output stream")
                }
                out
            }
            busy = null
            result.onSuccess { out ->
                _messages.tryEmit(if (out.skipped.isEmpty()) "Board exported" else "Exported; skipped ${out.skipped.joinToString()}")
            }.onFailure { _messages.tryEmit(it.message ?: "Export failed.") }
        }
    }

    override fun onCleared() {
        flush()
        closeDocs()
    }

    companion object {
        private val BUCKETS = listOf(256, 512, 900, 1400, 2000, 2800)
    }
}
