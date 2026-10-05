package com.rohanw.pdfeditor.pdf

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.RectF
import com.rohanw.pdfeditor.core.Box
import com.rohanw.pdfeditor.core.PageGeometry
import com.rohanw.pdfeditor.core.PageText
import com.rohanw.pdfeditor.core.pageViewBox
import io.legere.pdfiumandroid.PdfDocument
import io.legere.pdfiumandroid.PdfPage
import io.legere.pdfiumandroid.PdfiumCore
import io.legere.pdfiumandroid.api.Bookmark
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** Size of a page in view space (points at scale 1, page rotation applied). */
data class PageSize(val width: Double, val height: Double)

data class PageLink(val box: Box, val destPage: Int?, val uri: String?)

data class OutlineItem(val title: String, val page: Int, val depth: Int)

/**
 * PDFium-backed document. Renders pages with their existing (non-editor) annotations, the way
 * pdf.js does on the desktop. All native calls go through one lock on one thread.
 */
class PdfiumDoc private constructor(private val doc: PdfDocument) {
    private val mutex = Mutex()
    private val pages = HashMap<Int, PdfPage>()
    private var closed = false

    val pageCount: Int = doc.getPageCount()
    lateinit var sizes: List<PageSize>
        private set
    lateinit var geometries: List<PageGeometry>
        private set

    private fun page(index: Int): PdfPage =
        pages.getOrPut(index) { doc.openPage(index) ?: error("Page ${index + 1} could not be opened") }

    private suspend fun <T> locked(block: () -> T): T = mutex.withLock {
        check(!closed) { "Document closed" }
        withContext(PDF_THREAD) { block() }
    }

    private suspend fun loadGeometry() = locked {
        val geoms = (0 until pageCount).map { i -> geometryOf(page(i)) }
        geometries = geoms
        sizes = geoms.map { PageSize(it.viewWidth, it.viewHeight) }
    }

    private fun geometryOf(p: PdfPage): PageGeometry {
        val media = p.getPageMediaBox().toBox()
            ?: Box(0.0, 0.0, p.getPageWidthPoint().toDouble(), p.getPageHeightPoint().toDouble())
        val crop = p.getPageCropBox().toBox()
        val raw = p.getPageRotation()
        val rotation = if (raw in 0..3) raw * 90 else raw
        return PageGeometry(pageViewBox(media, crop), rotation)
    }

    private fun RectF.toBox(): Box? {
        val x1 = min(left, right).toDouble()
        val x2 = max(left, right).toDouble()
        val y1 = min(top, bottom).toDouble()
        val y2 = max(top, bottom).toDouble()
        return if (x2 - x1 < 1 || y2 - y1 < 1) null else Box(x1, y1, x2, y2)
    }

    /**
     * Renders a region of the page. The full page is [fullWidthPx] wide; the bitmap covers the
     * region starting at ([offsetX], [offsetY]) in that full-size image.
     */
    suspend fun render(
        index: Int,
        fullWidthPx: Int,
        regionWidthPx: Int = fullWidthPx,
        regionHeightPx: Int? = null,
        offsetX: Int = 0,
        offsetY: Int = 0,
    ): Bitmap? = runCatching {
        locked {
            val size = sizes[index]
            val fullHeightPx = (fullWidthPx * size.height / size.width).roundToInt().coerceAtLeast(1)
            val h = (regionHeightPx ?: fullHeightPx).coerceAtLeast(1)
            val bmp = Bitmap.createBitmap(regionWidthPx.coerceAtLeast(1), h, Bitmap.Config.ARGB_8888)
            bmp.eraseColor(Color.WHITE)
            page(index).renderPageBitmap(bmp, -offsetX, -offsetY, fullWidthPx, fullHeightPx, true, false, Color.WHITE, Color.WHITE)
            bmp
        }
    }.getOrNull()

    suspend fun pageText(index: Int): String = runCatching {
        locked {
            page(index).openTextPage().use { tp ->
                val n = tp.textPageCountChars()
                if (n <= 0) "" else tp.textPageGetText(0, n).orEmpty()
            }
        }
    }.getOrDefault("")

    private val textCache = HashMap<Int, PageText>()

    /** Text with per-character boxes in view space. Cached per page. */
    suspend fun textLayout(index: Int): PageText {
        synchronized(textCache) { textCache[index] }?.let { return it }
        val layout = runCatching {
            locked {
                val geom = geometries[index]
                page(index).openTextPage().use { tp ->
                    val n = tp.textPageCountChars()
                    if (n <= 0) return@use PageText.EMPTY
                    val sb = StringBuilder(n)
                    val boxes = FloatArray(n * 4) { Float.NaN }
                    for (i in 0 until n) {
                        sb.append(tp.textPageGetUnicode(i))
                        val r = tp.textPageGetCharBox(i) ?: continue
                        if (r.width() == 0f && r.height() == 0f) continue
                        val (ax, ay) = geom.toView.apply(r.left.toDouble(), r.top.toDouble())
                        val (bx, by) = geom.toView.apply(r.right.toDouble(), r.bottom.toDouble())
                        boxes[i * 4] = min(ax, bx).toFloat()
                        boxes[i * 4 + 1] = min(ay, by).toFloat()
                        boxes[i * 4 + 2] = max(ax, bx).toFloat()
                        boxes[i * 4 + 3] = max(ay, by).toFloat()
                    }
                    PageText(sb.toString(), boxes)
                } ?: PageText.EMPTY
            }
        }.getOrDefault(PageText.EMPTY)
        synchronized(textCache) { textCache[index] = layout }
        return layout
    }

    /** Link areas in view space: a page target (0-based) or a URI. */
    suspend fun links(index: Int): List<PageLink> = runCatching {
        locked {
            val geom = geometries[index]
            page(index).getPageLinks().mapNotNull { l ->
                val r = l.bounds
                val (ax, ay) = geom.toView.apply(r.left.toDouble(), r.top.toDouble())
                val (bx, by) = geom.toView.apply(r.right.toDouble(), r.bottom.toDouble())
                val box = Box(min(ax, bx), min(ay, by), max(ax, bx), max(ay, by))
                if (l.destPageIdx == null && l.uri.isNullOrBlank()) null else PageLink(box, l.destPageIdx, l.uri)
            }
        }
    }.getOrDefault(emptyList())

    suspend fun outline(): List<OutlineItem> = runCatching {
        locked {
            fun convert(b: Bookmark, depth: Int): List<OutlineItem> =
                listOf(OutlineItem(b.title.orEmpty(), b.pageIdx.toInt(), depth)) + b.children.flatMap { convert(it, depth + 1) }
            doc.getTableOfContents().flatMap { convert(it, 0) }
        }
    }.getOrDefault(emptyList())

    suspend fun close() = mutex.withLock {
        if (closed) return@withLock
        closed = true
        withContext(PDF_THREAD) {
            pages.values.forEach { runCatching { it.close() } }
            pages.clear()
            runCatching { doc.close() }
        }
    }

    companion object {
        @OptIn(ExperimentalCoroutinesApi::class)
        private val PDF_THREAD = Dispatchers.IO.limitedParallelism(1)

        @Volatile
        private var core: PdfiumCore? = null

        private fun core(context: Context): PdfiumCore =
            core ?: synchronized(this) { core ?: PdfiumCore(context.applicationContext).also { core = it } }

        /** Throws [io.legere.pdfiumandroid.api.PdfPasswordException] when a password is needed. */
        suspend fun open(context: Context, bytes: ByteArray, password: String? = null): PdfiumDoc {
            val pdf = withContext(PDF_THREAD) {
                if (password != null) core(context).newDocument(bytes, password) else core(context).newDocument(bytes)
            }
            return PdfiumDoc(pdf).also { it.loadGeometry() }
        }
    }
}
