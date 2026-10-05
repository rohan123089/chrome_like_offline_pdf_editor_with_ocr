package com.rohanw.pdfeditor.convert

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ImageDecoder
import android.graphics.Paint
import android.net.Uri
import android.provider.OpenableColumns
import com.rohanw.pdfeditor.pdf.PdfiumDoc
import com.tom_roush.pdfbox.pdmodel.PDDocument
import com.tom_roush.pdfbox.pdmodel.PDPage
import com.tom_roush.pdfbox.pdmodel.PDPageContentStream
import com.tom_roush.pdfbox.pdmodel.common.PDRectangle
import com.tom_roush.pdfbox.pdmodel.font.PDType1Font
import com.tom_roush.pdfbox.pdmodel.graphics.image.JPEGFactory
import com.tom_roush.pdfbox.pdmodel.graphics.image.LosslessFactory
import java.io.ByteArrayOutputStream
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** Port of the desktop `core/conversion.js` and `core/compare.js`. */
object Conversion {
    enum class PageFit(val label: String, val size: PDRectangle?) {
        Original("Image size", null),
        Letter("Letter", PDRectangle(612f, 792f)),
        A4("A4", PDRectangle(595.28f, 841.89f)),
    }

    fun sanitizeBaseName(name: String?): String =
        (name ?: "page").replace(Regex("\\.pdf$", RegexOption.IGNORE_CASE), "")
            .replace(Regex("[^\\w\\-]+"), "_")
            .replace(Regex("_+"), "_")
            .trim('_')
            .take(80)
            .ifEmpty { "page" }

    fun imageFileName(base: String, page: Int, jpeg: Boolean) =
        "$base-p${page.toString().padStart(3, '0')}.${if (jpeg) "jpg" else "png"}"

    /** Renders 1-based [page] at [scale] (1 = 72 dpi). Clamped like the desktop (0.5–4) and to 24 MP. */
    suspend fun renderPage(doc: PdfiumDoc, page: Int, scale: Float): Bitmap? {
        val size = doc.sizes[page - 1]
        val s = scale.coerceIn(0.5f, 4f)
        var w = (size.width * s).roundToInt().coerceAtLeast(1)
        val h = (size.height * s)
        val mp = w * h
        if (mp > MAX_PIXELS) w = (w * kotlin.math.sqrt(MAX_PIXELS / mp)).roundToInt().coerceAtLeast(1)
        return doc.render(page - 1, w)
    }

    fun encode(bitmap: Bitmap, jpeg: Boolean, quality: Float = 0.92f): ByteArray =
        ByteArrayOutputStream().also {
            bitmap.compress(if (jpeg) Bitmap.CompressFormat.JPEG else Bitmap.CompressFormat.PNG, (quality * 100).roundToInt().coerceIn(40, 100), it)
        }.toByteArray()

    fun displayName(context: Context, uri: Uri): String =
        runCatching {
            context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                if (c.moveToFirst()) c.getString(0) else null
            }
        }.getOrNull() ?: uri.lastPathSegment.orEmpty()

    /**
     * One page per image, sorted by file name (numeric-aware) like the desktop. "Image size" makes
     * the page the image's pixel size in points; Letter/A4 fit the image inside 36 pt margins.
     */
    fun imagesToPdf(context: Context, uris: List<Uri>, fit: PageFit, sortByName: Boolean = true): ByteArray {
        require(uris.isNotEmpty()) { "Select at least one image." }
        val named = uris.map { it to displayName(context, it) }
        val ordered = if (sortByName) named.sortedWith { a, b -> naturalCompare(a.second, b.second) } else named
        PDDocument().use { out ->
            for ((uri, name) in ordered) {
                var origW = 0
                var origH = 0
                val bmp = ImageDecoder.decodeBitmap(ImageDecoder.createSource(context.contentResolver, uri)) { decoder, info, _ ->
                    decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
                    origW = info.size.width
                    origH = info.size.height
                    val longest = max(origW, origH)
                    if (longest > MAX_IMAGE_SIDE) {
                        val f = MAX_IMAGE_SIDE.toFloat() / longest
                        decoder.setTargetSize((origW * f).roundToInt().coerceAtLeast(1), (origH * f).roundToInt().coerceAtLeast(1))
                    }
                }
                try {
                    val image = if (bmp.hasAlpha() && name.lowercase().let { !it.endsWith(".jpg") && !it.endsWith(".jpeg") }) {
                        LosslessFactory.createFromImage(out, bmp)
                    } else {
                        JPEGFactory.createFromImage(out, bmp, 0.9f)
                    }
                    val iw = origW.toFloat().coerceAtLeast(1f)
                    val ih = origH.toFloat().coerceAtLeast(1f)
                    val pageSize = fit.size
                    val page: PDPage
                    val x: Float
                    val y: Float
                    val w: Float
                    val h: Float
                    if (pageSize == null) {
                        page = PDPage(PDRectangle(iw, ih))
                        x = 0f; y = 0f; w = iw; h = ih
                    } else {
                        page = PDPage(PDRectangle(pageSize.width, pageSize.height))
                        val margin = 36f
                        val s = min((pageSize.width - margin * 2) / iw, (pageSize.height - margin * 2) / ih)
                        w = iw * s; h = ih * s
                        x = (pageSize.width - w) / 2; y = (pageSize.height - h) / 2
                    }
                    out.addPage(page)
                    PDPageContentStream(out, page).use { it.drawImage(image, x, y, w, h) }
                } finally {
                    bmp.recycle()
                }
            }
            return ByteArrayOutputStream().also { out.save(it) }.toByteArray()
        }
    }

    /** Lightweight offline Markdown: headings, paragraphs, lists, fenced code. Letter, 54 pt margins. */
    fun markdownToPdf(markdown: String, title: String?): ByteArray {
        val raw = markdown.replace("\r\n", "\n")
        require(raw.isNotBlank()) { "Markdown is empty." }
        val font = PDType1Font.HELVETICA
        val bold = PDType1Font.HELVETICA_BOLD
        val mono = PDType1Font.COURIER
        val pageW = 612f
        val pageH = 792f
        val margin = 54f
        val maxW = pageW - margin * 2
        PDDocument().use { out ->
            var page = PDPage(PDRectangle(pageW, pageH)).also { out.addPage(it) }
            var cs = PDPageContentStream(out, page)
            var y = pageH - margin
            fun ensure(need: Float) {
                if (y - need >= margin) return
                cs.close()
                page = PDPage(PDRectangle(pageW, pageH)).also { out.addPage(it) }
                cs = PDPageContentStream(out, page)
                y = pageH - margin
            }
            fun draw(lines: List<String>, size: Float, f: PDType1Font, gap: Float, grey: Float = 0.1f) {
                for (line in lines) {
                    ensure(size + gap)
                    cs.beginText()
                    cs.setFont(f, size)
                    cs.setNonStrokingColor(grey, grey, grey + 0.02f)
                    cs.newLineAtOffset(margin, y - size)
                    cs.showText(line)
                    cs.endText()
                    y -= size + gap
                }
            }
            fun wrap(text: String, f: PDType1Font, size: Float): List<String> {
                val words = encodable(f, text).split(Regex("\\s+")).filter { it.isNotEmpty() }
                if (words.isEmpty()) return listOf("")
                val lines = ArrayList<String>()
                var cur = words[0]
                for (wd in words.drop(1)) {
                    val trial = "$cur $wd"
                    if (f.getStringWidth(trial) / 1000f * size <= maxW) cur = trial else { lines += cur; cur = wd }
                }
                lines += cur
                return lines
            }
            try {
                if (!title.isNullOrBlank()) {
                    draw(wrap(title, bold, 18f), 18f, bold, 10f)
                    y -= 6
                }
                val fence = Regex("^```[^\\n]*\\n?([\\s\\S]*?)```$")
                val heading = Regex("^(#{1,3})\\s+(.+)$")
                val listItem = Regex("^\\s*([-*+]|\\d+\\.)\\s+")
                for (block in raw.split(Regex("\\n{2,}"))) {
                    val t = block.trim()
                    if (t.isEmpty()) continue
                    val code = fence.find(t)
                    if (code != null) {
                        for (line in code.groupValues[1].removeSuffix("\n").split("\n")) {
                            draw(wrap(line.ifEmpty { " " }, mono, 9f), 9f, mono, 2f, 0.15f)
                        }
                        y -= 8
                        continue
                    }
                    val h = heading.find(t)
                    if (h != null && !t.contains('\n')) {
                        val size = when (h.groupValues[1].length) { 1 -> 18f; 2 -> 14f; else -> 12f }
                        draw(wrap(h.groupValues[2], bold, size), size, bold, 8f)
                        y -= 4
                        continue
                    }
                    val lines = t.split("\n")
                    if (lines.all { listItem.containsMatchIn(it) && listItem.find(it)!!.range.first == 0 }) {
                        for (line in lines) draw(wrap(line.replace(listItem, "\u2022 "), font, 11f), 11f, font, 3f)
                        y -= 6
                        continue
                    }
                    draw(wrap(lines.joinToString(" ").replace(Regex("\\s+"), " ").trim(), font, 11f), 11f, font, 3f)
                    y -= 8
                }
            } finally {
                cs.close()
            }
            return ByteArrayOutputStream().also { out.save(it) }.toByteArray()
        }
    }

    /** Desktop `sanitizeHtmlForPdf`, plus the base page CSS it wraps content in. */
    fun printableHtml(html: String, title: String?): String {
        var s = html
        s = s.replace(Regex("<script\\b[\\s\\S]*?</script>", RegexOption.IGNORE_CASE), "")
        s = s.replace(Regex("<iframe\\b[\\s\\S]*?</iframe>", RegexOption.IGNORE_CASE), "")
        s = s.replace(Regex("<object\\b[\\s\\S]*?</object>", RegexOption.IGNORE_CASE), "")
        s = s.replace(Regex("<embed\\b[^>]*>", RegexOption.IGNORE_CASE), "")
        s = s.replace(Regex("\\son\\w+\\s*=\\s*(\"[^\"]*\"|'[^']*'|[^\\s>]+)", RegexOption.IGNORE_CASE), "")
        s = s.replace(Regex("(href|src|xlink:href)\\s*=\\s*(['\"])\\s*javascript:[^'\"]*\\2", RegexOption.IGNORE_CASE), "$1=$2#$2")
        val needsTitle = !title.isNullOrBlank() && !Regex("<h1\\b", RegexOption.IGNORE_CASE).containsMatchIn(s)
        val heading = if (needsTitle) "<h1 style=\"font-size:28px;margin:0 0 16px;font-weight:700;\">${escape(title!!)}</h1>" else ""
        val css = """
            body { margin: 0; padding: 48px 54px; font: 16px/1.45 system-ui, Roboto, Helvetica, Arial, sans-serif; color: #111; background: #fff; }
            *, *::before, *::after { box-sizing: border-box; }
            img { max-width: 100%; height: auto; }
            table { border-collapse: collapse; max-width: 100%; }
            pre, code { white-space: pre-wrap; word-break: break-word; }
        """.trimIndent()
        val hasBody = Regex("<body\\b", RegexOption.IGNORE_CASE).containsMatchIn(s)
        fun insertAfter(src: String, tag: Regex, insert: String): String? =
            tag.find(src)?.let { m -> src.substring(0, m.range.last + 1) + insert + src.substring(m.range.last + 1) }
        return if (hasBody) {
            val styled = insertAfter(s, Regex("<head\\b[^>]*>", RegexOption.IGNORE_CASE), "<style>$css</style>") ?: "<style>$css</style>$s"
            insertAfter(styled, Regex("<body\\b[^>]*>", RegexOption.IGNORE_CASE), heading) ?: styled
        } else {
            "<!DOCTYPE html><html><head><meta charset=\"utf-8\"><style>$css</style></head><body>$heading$s</body></html>"
        }
    }

    class ComparePage(val page: Int, val changedPct: Double, val missing: String?, val diff: Bitmap?, val sizeMismatch: Boolean)

    class CompareResult(val pages: List<ComparePage>, val pageCount: Int, val differing: Int, val avgPct: Double, val sizeMismatchPages: Int) {
        val summary: String
            get() = "$pageCount page(s) compared · $differing with visible differences · avg change $avgPct%" +
                if (sizeMismatchPages > 0) " · $sizeMismatchPages page(s) size-normalized" else ""
    }

    /** Page-by-page pixel diff at 420 px wide. Only pages that differ keep their diff image. */
    suspend fun compare(a: PdfiumDoc, b: PdfiumDoc, threshold: Int = 28, onProgress: (Int, Int) -> Unit = { _, _ -> }): CompareResult {
        val count = max(a.pageCount, b.pageCount)
        val pages = ArrayList<ComparePage>()
        var total = 0.0
        var mismatches = 0
        var kept = 0
        for (i in 0 until count) {
            onProgress(i + 1, count)
            if (i >= a.pageCount || i >= b.pageCount) {
                pages += ComparePage(i + 1, 100.0, if (i >= a.pageCount) "A" else "B", null, false)
                total += 100.0
                continue
            }
            val ba = a.render(i, COMPARE_WIDTH)
            val bb = b.render(i, COMPARE_WIDTH)
            if (ba == null || bb == null) {
                ba?.recycle(); bb?.recycle()
                pages += ComparePage(i + 1, 100.0, if (ba == null) "A" else "B", null, false)
                total += 100.0
                continue
            }
            val r = diff(ba, bb, threshold, keepImage = kept < MAX_KEPT_DIFFS)
            ba.recycle(); bb.recycle()
            if (r.sizeMismatch) mismatches++
            val differs = r.pct > 1.0
            val img = if (differs) r.image.also { if (it != null) kept++ } else r.image?.let { it.recycle(); null }
            pages += ComparePage(i + 1, r.pct, null, img, r.sizeMismatch)
            total += r.pct
        }
        val avg = if (count > 0) (total / count * 10).roundToInt() / 10.0 else 0.0
        val differing = pages.count { it.changedPct > 1.0 || it.missing != null }
        return CompareResult(pages, count, differing, avg, mismatches)
    }

    private class Diff(val image: Bitmap?, val pct: Double, val sizeMismatch: Boolean)

    private fun diff(srcA: Bitmap, srcB: Bitmap, threshold: Int, keepImage: Boolean): Diff {
        val mismatch = srcA.width != srcB.width || srcA.height != srcB.height
        val w = max(srcA.width, srcB.width)
        val h = max(srcA.height, srcB.height)
        val a = if (mismatch) letterbox(srcA, w, h) else srcA
        val b = if (mismatch) letterbox(srcB, w, h) else srcB
        val pa = IntArray(w * h).also { a.getPixels(it, 0, w, 0, 0, w, h) }
        val pb = IntArray(w * h).also { b.getPixels(it, 0, w, 0, 0, w, h) }
        if (mismatch) { a.recycle(); b.recycle() }
        val out = if (keepImage) IntArray(w * h) else null
        var changed = 0
        for (i in pa.indices) {
            val ca = pa[i]
            val cb = pb[i]
            val ar = (ca shr 16) and 0xff; val ag = (ca shr 8) and 0xff; val ab = ca and 0xff
            val delta = (abs(ar - ((cb shr 16) and 0xff)) + abs(ag - ((cb shr 8) and 0xff)) + abs(ab - (cb and 0xff))) / 3
            if (delta > threshold) {
                changed++
                out?.set(i, Color.argb(min(255, 90 + delta), 220, 40, 40))
            } else if (out != null) {
                val g = (ar + ag + ab) / 3
                out[i] = Color.argb(70, g, g, g)
            }
        }
        val total = w * h
        val pct = if (total > 0) (changed * 1000.0 / total).roundToInt() / 10.0 else 0.0
        val image = out?.let {
            // Composited onto white so the faint context reads as light grey, not transparent.
            val overlay = Bitmap.createBitmap(it, w, h, Bitmap.Config.ARGB_8888)
            Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888).apply {
                eraseColor(Color.WHITE)
                Canvas(this).drawBitmap(overlay, 0f, 0f, null)
                overlay.recycle()
            }
        }
        return Diff(image, pct, mismatch)
    }

    private fun letterbox(src: Bitmap, w: Int, h: Int): Bitmap {
        val out = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        out.eraseColor(Color.WHITE)
        val s = min(w.toFloat() / src.width, h.toFloat() / src.height)
        val dw = max(1, (src.width * s).roundToInt())
        val dh = max(1, (src.height * s).roundToInt())
        val left = (w - dw) / 2f
        val top = (h - dh) / 2f
        Canvas(out).drawBitmap(src, null, android.graphics.RectF(left, top, left + dw, top + dh), Paint(Paint.FILTER_BITMAP_FLAG))
        return out
    }

    private fun naturalCompare(a: String, b: String): Int {
        val re = Regex("\\d+|\\D+")
        val pa = re.findAll(a.lowercase()).map { it.value }.toList()
        val pb = re.findAll(b.lowercase()).map { it.value }.toList()
        for (i in 0 until min(pa.size, pb.size)) {
            val x = pa[i]
            val y = pb[i]
            val c = if (x[0].isDigit() && y[0].isDigit()) {
                x.trimStart('0').length.compareTo(y.trimStart('0').length).takeIf { it != 0 } ?: x.trimStart('0').compareTo(y.trimStart('0'))
            } else x.compareTo(y)
            if (c != 0) return c
        }
        return pa.size.compareTo(pb.size)
    }

    private fun encodable(font: PDType1Font, s: String): String = buildString {
        for (c in s) {
            if (c == '\t') { append("    "); continue }
            val ok = runCatching { font.encode(c.toString()); true }.getOrDefault(false)
            append(if (ok) c else '?')
        }
    }

    private fun escape(s: String) = s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")

    private const val MAX_PIXELS = 24_000_000f
    private const val MAX_IMAGE_SIDE = 4000
    private const val COMPARE_WIDTH = 420
    private const val MAX_KEPT_DIFFS = 80
}
