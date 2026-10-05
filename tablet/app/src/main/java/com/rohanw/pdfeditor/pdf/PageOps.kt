package com.rohanw.pdfeditor.pdf

import com.rohanw.pdfeditor.core.normRotation
import com.tom_roush.pdfbox.cos.COSArray
import com.tom_roush.pdfbox.cos.COSDictionary
import com.tom_roush.pdfbox.cos.COSName
import com.tom_roush.pdfbox.multipdf.PDFMergerUtility
import com.tom_roush.pdfbox.pdmodel.PDDocument
import com.tom_roush.pdfbox.pdmodel.PDPage
import com.tom_roush.pdfbox.pdmodel.PDPageContentStream
import com.tom_roush.pdfbox.pdmodel.common.PDRectangle
import com.tom_roush.pdfbox.pdmodel.font.PDType1Font
import java.io.ByteArrayOutputStream

/** Page-level edits on the base PDF (the file without this editor's annotations). Port of core/docOps.js. */
object PageOps {
    private fun PDDocument.bytes(): ByteArray = ByteArrayOutputStream().also { save(it) }.toByteArray()

    /** Password for the document being edited; page operations write it out unencrypted. */
    @Volatile
    var password: String? = null

    private fun load(bytes: ByteArray): PDDocument =
        PDDocument.load(bytes, password.orEmpty()).also { if (it.isEncrypted) it.isAllSecurityToBeRemoved = true }

    fun rotate(base: ByteArray, pageIndices: Collection<Int>, delta: Int): ByteArray = load(base).use { doc ->
        pageIndices.forEach { i ->
            val page = doc.getPage(i)
            page.rotation = normRotation(page.rotation + delta)
        }
        doc.bytes()
    }

    /**
     * Rebuilds the page list. Each entry is the 0-based source page, or null for a blank page of
     * [blankSize] (width, height in points). A source used twice gets a copy of its page.
     */
    fun reorder(base: ByteArray, order: List<Int?>, blankSize: Pair<Float, Float> = 612f to 792f): ByteArray = load(base).use { doc ->
        require(order.isNotEmpty()) { "A PDF needs at least one page." }
        val original = doc.pages.toList()
        original.forEach { doc.pages.remove(it) }
        val used = HashSet<Int>()
        for (src in order) {
            val page = when {
                src == null -> PDPage(PDRectangle(blankSize.first, blankSize.second))
                used.add(src) -> original[src]
                else -> copyPage(original[src])
            }
            doc.addPage(page)
        }
        doc.bytes()
    }

    /** Shallow page copy that shares content streams but owns its annotation list. */
    private fun copyPage(page: PDPage): PDPage {
        val dict = COSDictionary(page.cosObject)
        val annots = page.cosObject.getDictionaryObject(COSName.ANNOTS) as? COSArray
        if (annots != null) {
            val copy = COSArray()
            for (i in 0 until annots.size()) {
                val a = annots.getObject(i) as? COSDictionary ?: continue
                copy.add(COSDictionary(a).apply { removeItem(COSName.P) })
            }
            dict.setItem(COSName.ANNOTS, copy)
        }
        return PDPage(dict)
    }

    fun extract(base: ByteArray, pageIndices: List<Int>): ByteArray = reorder(base, pageIndices)

    /** Appends [other] after the pages of [base]. */
    fun merge(base: ByteArray, other: ByteArray): ByteArray = load(base).use { dest ->
        load(other).use { src ->
            PDFMergerUtility().appendDocument(dest, src)
            dest.bytes()
        }
    }

    /** Burns a text stamp into each listed page. [label] receives the 0-based position in [pageIndices]. */
    fun stamp(
        base: ByteArray,
        pageIndices: List<Int>,
        position: StampPosition,
        fontSize: Float,
        label: (Int) -> String,
    ): ByteArray = load(base).use { doc ->
        val font = PDType1Font.HELVETICA
        pageIndices.forEachIndexed { n, i ->
            val page = doc.getPage(i)
            val text = label(n)
            val box = page.cropBox ?: page.mediaBox
            val rot = normRotation(page.rotation)
            // Work in the rotated (as-displayed) frame, then map back to user space.
            val viewW = if (rot == 90 || rot == 270) box.height else box.width
            val viewH = if (rot == 90 || rot == 270) box.width else box.height
            val textW = font.getStringWidth(text) / 1000f * fontSize
            val margin = 28f
            val vx = when (position.h) {
                -1 -> margin
                1 -> viewW - margin - textW
                else -> (viewW - textW) / 2
            }
            val vyFromTop = if (position.v < 0) margin + fontSize else viewH - margin
            PDPageContentStream(doc, page, PDPageContentStream.AppendMode.APPEND, true, true).use { cs ->
                cs.beginText()
                cs.setFont(font, fontSize)
                cs.setNonStrokingColor(0.1f, 0.1f, 0.1f)
                val (a, b, c, d, e, f) = textMatrix(rot, box, vx, vyFromTop)
                cs.setTextMatrix(com.tom_roush.pdfbox.util.Matrix(a, b, c, d, e, f))
                cs.showText(text)
                cs.endText()
            }
        }
        doc.bytes()
    }

    /** Text matrix that writes upright text at view point (vx, vy-from-top) on a rotated page. */
    private fun textMatrix(rot: Int, box: PDRectangle, vx: Float, vy: Float): FloatArray {
        val x1 = box.lowerLeftX
        val y1 = box.lowerLeftY
        val x2 = box.upperRightX
        val y2 = box.upperRightY
        return when (rot) {
            90 -> floatArrayOf(0f, 1f, -1f, 0f, x1 + vy, y1 + vx)
            180 -> floatArrayOf(-1f, 0f, 0f, -1f, x2 - vx, y1 + vy)
            270 -> floatArrayOf(0f, -1f, 1f, 0f, x2 - vy, y2 - vx)
            else -> floatArrayOf(1f, 0f, 0f, 1f, x1 + vx, y2 - vy)
        }
    }

    private operator fun FloatArray.component6() = this[5]

    fun pageCount(bytes: ByteArray): Int = load(bytes).use { it.numberOfPages }

    /**
     * Replaces each listed page with a flat image of itself (secure redaction, core/secureRedact.js).
     * Images are in view orientation, so the new page is unrotated with the same view size; editor
     * records on the page keep their coordinates.
     */
    fun burnPages(base: ByteArray, images: Map<Int, android.graphics.Bitmap>, viewSizes: Map<Int, Pair<Float, Float>>): ByteArray =
        load(base).use { doc ->
            for ((i, bmp) in images) {
                // Rewritten in place: links and outline entries may point at this page object, and a
                // replaced-but-referenced page would still carry the original content into the file.
                val page = doc.getPage(i)
                val (w, h) = viewSizes.getValue(i)
                val dict = page.cosObject
                listOf(COSName.CONTENTS, COSName.RESOURCES, COSName.ANNOTS, COSName.CROP_BOX, COSName.BLEED_BOX,
                    COSName.TRIM_BOX, COSName.ART_BOX, COSName.getPDFName("Thumb"), COSName.getPDFName("PieceInfo"),
                    COSName.METADATA).forEach { dict.removeItem(it) }
                page.mediaBox = PDRectangle(w, h)
                page.rotation = 0
                page.resources = com.tom_roush.pdfbox.pdmodel.PDResources()
                val img = com.tom_roush.pdfbox.pdmodel.graphics.image.JPEGFactory.createFromImage(doc, bmp, 0.92f)
                PDPageContentStream(doc, page, PDPageContentStream.AppendMode.OVERWRITE, true).use { cs -> cs.drawImage(img, 0f, 0f, w, h) }
            }
            // Drop document-level copies of the removed text (search index hints, metadata stay).
            doc.documentCatalog.cosObject.removeItem(COSName.getPDFName("StructTreeRoot"))
            doc.bytes()
        }

    /** "1-3, 5, 8-" style ranges, 1-based and inclusive; returns 0-based indices in order. */
    fun parseRanges(spec: String, pageCount: Int): List<Int>? {
        val out = mutableListOf<Int>()
        for (part in spec.split(',').map { it.trim() }.filter { it.isNotEmpty() }) {
            val m = Regex("""^(\d*)\s*(-?)\s*(\d*)$""").matchEntire(part) ?: return null
            val (a, dash, b) = m.destructured
            val start = a.toIntOrNull() ?: if (dash.isNotEmpty()) 1 else return null
            val end = if (dash.isEmpty()) start else b.toIntOrNull() ?: pageCount
            if (start < 1 || end > pageCount || start > end) return null
            for (p in start..end) out += p - 1
        }
        return out.takeIf { it.isNotEmpty() }
    }
}

/** h: -1 left, 0 centre, 1 right; v: -1 top, 1 bottom. */
data class StampPosition(val h: Int, val v: Int) {
    companion object {
        val BOTTOM_CENTER = StampPosition(0, 1)
        val BOTTOM_RIGHT = StampPosition(1, 1)
        val TOP_RIGHT = StampPosition(1, -1)
    }
}
