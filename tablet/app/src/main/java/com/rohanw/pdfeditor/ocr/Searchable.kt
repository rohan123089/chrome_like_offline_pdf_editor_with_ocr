package com.rohanw.pdfeditor.ocr

import com.rohanw.pdfeditor.pdf.OpeFile
import com.tom_roush.pdfbox.pdmodel.PDDocument
import com.tom_roush.pdfbox.pdmodel.PDPageContentStream
import com.tom_roush.pdfbox.pdmodel.font.PDType1Font
import com.tom_roush.pdfbox.pdmodel.graphics.state.RenderingMode
import com.tom_roush.pdfbox.util.Matrix
import java.io.ByteArrayOutputStream
import kotlin.math.max
import kotlin.math.min

/** "Save as searchable PDF": invisible OCR text under the page image, aligned word by word. */
object Searchable {
    fun addTextLayer(base: ByteArray, pages: Map<Int, OcrPage>, password: String?): ByteArray {
        PDDocument.load(base, password.orEmpty()).use { doc ->
            if (doc.isEncrypted) doc.isAllSecurityToBeRemoved = true
            val font = PDType1Font.HELVETICA
            for ((index, ocr) in pages) {
                if (index !in 0 until doc.numberOfPages || ocr.words.isEmpty()) continue
                val page = doc.getPage(index)
                val geom = OpeFile.geometryOf(page)
                val box = geom.viewBox
                fun view(nx: Double, ny: Double) = geom.toView.apply(box.x1 + nx * box.width, box.y2 - ny * box.height)
                val (o0x, o0y) = geom.toPdf.apply(0.0, 0.0)
                val (rx, ry) = geom.toPdf.apply(1.0, 0.0).let { it.first - o0x to it.second - o0y }
                val (ux, uy) = geom.toPdf.apply(0.0, -1.0).let { it.first - o0x to it.second - o0y }
                PDPageContentStream(doc, page, PDPageContentStream.AppendMode.APPEND, true, true).use { cs ->
                    cs.beginText()
                    cs.setRenderingMode(RenderingMode.NEITHER)
                    for (w in ocr.words) {
                        val text = encodable(font, w.text)
                        if (text.isBlank()) continue
                        val (ax, ay) = view(w.x0, w.y0)
                        val (bx, by) = view(w.x1, w.y1)
                        val vx1 = min(ax, bx); val vx2 = max(ax, bx); val vy1 = min(ay, by); val vy2 = max(ay, by)
                        val h = vy2 - vy1
                        val wv = vx2 - vx1
                        if (h < 1 || wv < 1) continue
                        val size = (h * 0.85).toFloat()
                        val natural = font.getStringWidth(text) / 1000f * size
                        if (natural <= 0f) continue
                        val (ox, oy) = geom.toPdf.apply(vx1, vy2 - h * 0.18)
                        cs.setFont(font, size)
                        cs.setHorizontalScaling((wv / natural * 100).toFloat().coerceIn(10f, 1000f))
                        cs.setTextMatrix(Matrix(rx.toFloat(), ry.toFloat(), ux.toFloat(), uy.toFloat(), ox.toFloat(), oy.toFloat()))
                        cs.showText(text)
                    }
                    cs.endText()
                }
            }
            return ByteArrayOutputStream().also { doc.save(it) }.toByteArray()
        }
    }

    private fun encodable(font: PDType1Font, s: String): String = buildString {
        for (c in s) {
            val ok = runCatching { font.encode(c.toString()); true }.getOrDefault(false)
            append(if (ok) c else '?')
        }
    }
}
