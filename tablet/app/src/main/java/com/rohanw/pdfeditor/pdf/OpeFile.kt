package com.rohanw.pdfeditor.pdf

import android.graphics.BitmapFactory
import android.util.Base64
import com.rohanw.pdfeditor.core.Annotation
import com.rohanw.pdfeditor.core.Box
import com.rohanw.pdfeditor.core.InkMath
import com.rohanw.pdfeditor.core.Mat
import com.rohanw.pdfeditor.core.PageGeometry
import com.rohanw.pdfeditor.core.bboxOf
import com.rohanw.pdfeditor.core.normRotation
import com.rohanw.pdfeditor.core.pageViewBox
import com.rohanw.pdfeditor.core.pdfNum
import com.tom_roush.pdfbox.cos.COSArray
import com.tom_roush.pdfbox.cos.COSBase
import com.tom_roush.pdfbox.cos.COSDictionary
import com.tom_roush.pdfbox.cos.COSFloat
import com.tom_roush.pdfbox.cos.COSInteger
import com.tom_roush.pdfbox.cos.COSName
import com.tom_roush.pdfbox.cos.COSStream
import com.tom_roush.pdfbox.cos.COSString
import com.tom_roush.pdfbox.pdmodel.PDDocument
import com.tom_roush.pdfbox.pdmodel.PDDocumentNameDictionary
import com.tom_roush.pdfbox.pdmodel.PDEmbeddedFilesNameTreeNode
import com.tom_roush.pdfbox.pdmodel.PDPage
import com.tom_roush.pdfbox.pdmodel.PDResources
import com.tom_roush.pdfbox.pdmodel.common.PDRectangle
import com.tom_roush.pdfbox.pdmodel.common.PDStream
import com.tom_roush.pdfbox.pdmodel.common.filespecification.PDComplexFileSpecification
import com.tom_roush.pdfbox.pdmodel.common.filespecification.PDEmbeddedFile
import com.tom_roush.pdfbox.pdmodel.font.PDFont
import com.tom_roush.pdfbox.pdmodel.font.PDType0Font
import com.tom_roush.pdfbox.pdmodel.font.PDType1Font
import com.tom_roush.pdfbox.pdmodel.graphics.form.PDFormXObject
import com.tom_roush.pdfbox.pdmodel.graphics.image.JPEGFactory
import com.tom_roush.pdfbox.pdmodel.graphics.image.LosslessFactory
import com.tom_roush.pdfbox.pdmodel.graphics.image.PDImageXObject
import com.tom_roush.pdfbox.pdmodel.graphics.state.PDExtendedGraphicsState
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.Calendar
import java.util.IdentityHashMap
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.sin

/**
 * Kotlin port of js/core/annotPdf.js: the editor's objects as real, editable PDF annotations.
 *
 * Every annotation carries /NM (ope:<id>) and /OPEData (the editor record as JSON), so reopening
 * restores the exact editable object, while other viewers draw the appearance stream. The document
 * gets /OPEDocId in its Info dictionary and the study deck as the attachment ope-study.json.
 * Saved without object streams so the markers stay greppable.
 */
object OpeFile {
    const val NM_PREFIX = "ope:"
    const val STUDY_ATTACHMENT = "ope-study.json"
    const val DOC_ID_KEY = "OPEDocId"
    private const val TEXT_PAD = 4.0
    private const val CHANGETEXT_PAD = 1.0
    private const val LINE_HEIGHT = 1.25
    private val TEXT_TYPES = setOf("text", "note", "changetext")
    private val MARKERS = listOf("OPEData", DOC_ID_KEY, STUDY_ATTACHMENT).map { it.toByteArray(Charsets.US_ASCII) }

    class ReadResult(
        val docId: String,
        val annotations: List<Annotation>,
        val studyDeckJson: String?,
        /** The file without our annotations (render this), or null when nothing of ours was found. */
        val baseBytes: ByteArray?,
        val opeCount: Int,
    )

    class WriteResult(val bytes: ByteArray, val skipped: List<String>, val missingGlyphs: Int)

    fun hasMarkers(bytes: ByteArray): Boolean = MARKERS.any { indexOf(bytes, it) >= 0 }

    private fun indexOf(hay: ByteArray, needle: ByteArray): Int {
        outer@ for (i in 0..hay.size - needle.size) {
            for (k in needle.indices) if (hay[i + k] != needle[k]) continue@outer
            return i
        }
        return -1
    }

    fun geometryOf(page: PDPage, viewRotation: Int = 0): PageGeometry {
        val m = page.mediaBox
        val c = page.cropBox
        val media = Box(m.lowerLeftX.toDouble(), m.lowerLeftY.toDouble(), m.upperRightX.toDouble(), m.upperRightY.toDouble())
        val crop = Box(c.lowerLeftX.toDouble(), c.lowerLeftY.toDouble(), c.upperRightX.toDouble(), c.upperRightY.toDouble())
        return PageGeometry(pageViewBox(media, crop), page.rotation, viewRotation)
    }

    /* ------------------------------------------------------------------ colors */

    fun parseColor(css: String?, fallback: DoubleArray = doubleArrayOf(0.0, 0.0, 0.0)): DoubleArray {
        val s = css?.trim().orEmpty()
        Regex("^#([0-9a-fA-F]{3})$").find(s)?.let { m ->
            return m.groupValues[1].map { (it.toString() + it).toInt(16) / 255.0 }.toDoubleArray()
        }
        Regex("^#([0-9a-fA-F]{6})([0-9a-fA-F]{2})?$").find(s)?.let { m ->
            val n = m.groupValues[1].toInt(16)
            return doubleArrayOf((n shr 16) / 255.0, ((n shr 8) and 255) / 255.0, (n and 255) / 255.0)
        }
        Regex("^rgba?\\(\\s*([\\d.]+)[\\s,]+([\\d.]+)[\\s,]+([\\d.]+)", RegexOption.IGNORE_CASE).find(s)?.let { m ->
            return (1..3).map { minOf(1.0, m.groupValues[it].toDouble() / 255.0) }.toDoubleArray()
        }
        return fallback
    }

    private fun rgbOp(c: DoubleArray, stroke: Boolean = false) = c.joinToString(" ") { pdfNum(it) } + if (stroke) " RG" else " rg"

    /* ------------------------------------------------------------------ text layout */

    /** Greedy wrap matching CSS `white-space: pre-wrap; overflow-wrap: anywhere`. */
    fun wrapLines(text: String, maxWidth: Double, measure: (String) -> Double): List<String> {
        val out = mutableListOf<String>()
        val width = max(1.0, maxWidth)
        for (para in text.replace(Regex("\r\n?"), "\n").split("\n")) {
            if (para.isEmpty()) {
                out += ""
                continue
            }
            val tokens = Regex("\\S+\\s*|\\s+").findAll(para).map { it.value }.toList().ifEmpty { listOf("") }
            var line = ""
            for (token in tokens) {
                val candidate = line + token
                if (measure(candidate.trimEnd()) <= width) {
                    line = candidate
                    continue
                }
                if (line.isNotEmpty()) {
                    out += line.trimEnd()
                    line = ""
                }
                if (measure(token.trimEnd()) <= width) {
                    line = token
                    continue
                }
                var chunk = ""
                var i = 0
                while (i < token.length) {
                    val cp = token.codePointAt(i)
                    val ch = String(Character.toChars(cp))
                    if (chunk.isNotEmpty() && measure((chunk + ch).trimEnd()) > width) {
                        out += chunk
                        chunk = ""
                    }
                    chunk += ch
                    i += Character.charCount(cp)
                }
                line = chunk
            }
            out += line.trimEnd()
        }
        return out
    }

    fun firstBaseline(fontSize: Double, ascent: Double, descent: Double) = (LINE_HEIGHT + ascent - descent) / 2 * fontSize

    /* ------------------------------------------------------------------ writer */

    private class Fonts(private val doc: PDDocument) {
        private val cache = HashMap<String, PDFont>()
        var missingGlyphs = 0

        fun get(bold: Boolean, italic: Boolean): PDFont {
            val key = (if (bold) "b" else "") + (if (italic) "i" else "")
            return cache.getOrPut(key) { loadSystem(bold, italic) ?: standard(bold, italic) }
        }

        private fun loadSystem(bold: Boolean, italic: Boolean): PDFont? {
            val style = when {
                bold && italic -> "BoldItalic"
                bold -> "Bold"
                italic -> "Italic"
                else -> "Regular"
            }
            val candidates = listOf("NotoSans-$style.ttf", "Roboto-$style.ttf", "NotoSans-Regular.ttf", "Roboto-Regular.ttf", "DroidSans.ttf")
            for (name in candidates) {
                val file = File("/system/fonts/$name")
                if (!file.canRead()) continue
                runCatching { return PDType0Font.load(doc, file) }
            }
            return null
        }

        private fun standard(bold: Boolean, italic: Boolean): PDFont = when {
            bold && italic -> PDType1Font.HELVETICA_BOLD_OBLIQUE
            bold -> PDType1Font.HELVETICA_BOLD
            italic -> PDType1Font.HELVETICA_OBLIQUE
            else -> PDType1Font.HELVETICA
        }

        /** Replace characters the font can't draw with a visible box so nothing vanishes silently. */
        fun safeText(font: PDFont, text: String): String {
            val box = if (canEncode(font, "\u25a1")) "\u25a1" else "?"
            val sb = StringBuilder()
            var i = 0
            while (i < text.length) {
                val cp = text.codePointAt(i)
                val ch = String(Character.toChars(cp))
                if (cp == 10 || cp == 13 || cp == 9 || canEncode(font, ch)) {
                    sb.append(ch)
                } else {
                    missingGlyphs += 1
                    sb.append(box)
                }
                i += Character.charCount(cp)
            }
            return sb.toString()
        }

        private fun canEncode(font: PDFont, s: String) = runCatching { font.encode(s).isNotEmpty() }.getOrDefault(false)

        fun width(font: PDFont, s: String, size: Double): Double =
            runCatching { font.getStringWidth(s) / 1000.0 * size }.getOrDefault(s.length * size * 0.5)

        fun metrics(font: PDFont): Pair<Double, Double> {
            val d = font.fontDescriptor
            if (d != null && d.ascent != 0f) return Pair(d.ascent / 1000.0, kotlin.math.abs(d.descent) / 1000.0)
            return Pair(0.718, 0.207)
        }

        fun hex(font: PDFont, s: String): String =
            "<" + font.encode(s).joinToString("") { "%02x".format(it.toInt() and 0xff) } + ">"
    }

    private fun cosNums(vararg v: Double) = COSArray().apply { v.forEach { add(COSFloat(it.toFloat())) } }

    private fun hexString(text: String) = COSString(text).apply { setForceHexForm(true) }

    private fun appearance(doc: PDDocument, w: Double, h: Double, matrix: Mat, ops: String, resources: PDResources = PDResources()): PDFormXObject {
        val stream = PDStream(doc, ByteArrayInputStream(ops.toByteArray(Charsets.ISO_8859_1)), COSName.FLATE_DECODE)
        val form = PDFormXObject(stream)
        form.cosObject.setItem(COSName.BBOX, cosNums(0.0, 0.0, max(0.01, w), max(0.01, h)))
        form.cosObject.setItem(COSName.MATRIX, cosNums(*matrix.v))
        form.cosObject.setInt(COSName.FORMTYPE, 1)
        form.resources = resources
        return form
    }

    private fun gs(opacity: Double?, blend: String? = null): PDExtendedGraphicsState {
        val g = PDExtendedGraphicsState()
        if (opacity != null && opacity < 1) {
            g.cosObject.setItem(COSName.getPDFName("CA"), COSFloat(opacity.toFloat()))
            g.cosObject.setItem(COSName.getPDFName("ca"), COSFloat(opacity.toFloat()))
        }
        if (blend != null) g.cosObject.setItem(COSName.getPDFName("BM"), COSName.getPDFName(blend))
        return g
    }

    private fun baseDict(id: String, subtype: String, rect: Box, ap: PDFormXObject, now: Calendar): COSDictionary =
        COSDictionary().apply {
            setItem(COSName.TYPE, COSName.ANNOT)
            setItem(COSName.SUBTYPE, COSName.getPDFName(subtype))
            setItem(COSName.RECT, cosNums(rect.x1, rect.y1, rect.x2, rect.y2))
            setItem(COSName.F, COSInteger.get(4))
            setItem(COSName.AP, COSDictionary().apply { setItem(COSName.N, ap.cosObject) })
            setItem(COSName.getPDFName("NM"), COSString(NM_PREFIX + id))
            setDate(COSName.M, now)
        }

    private fun tagWithData(dict: COSDictionary, ann: Annotation, geom: PageGeometry) {
        val record = buildJsonObject {
            ann.json.forEach { (k, v) -> put(k, v) }
            put("_viewRotation", JsonPrimitive(geom.rotation))
            put("_v", JsonPrimitive(1))
        }
        dict.setItem(COSName.getPDFName("OPEData"), hexString(record.toString()))
    }

    private fun addAnnot(page: PDPage, dict: COSDictionary) {
        val annots = page.cosObject.getDictionaryObject(COSName.ANNOTS) as? COSArray
            ?: COSArray().also { page.cosObject.setItem(COSName.ANNOTS, it) }
        annots.add(dict)
    }

    private fun dataUrlBytes(dataUrl: String?): Pair<String, ByteArray>? {
        val m = Regex("^data:([^;,]+)?(;base64)?,(.*)$", RegexOption.DOT_MATCHES_ALL).find(dataUrl.orEmpty()) ?: return null
        val mime = m.groupValues[1].lowercase()
        val payload = m.groupValues[3]
        val bytes = if (m.groupValues[2].isNotEmpty()) {
            Base64.decode(payload, Base64.DEFAULT)
        } else {
            java.net.URLDecoder.decode(payload, "UTF-8").toByteArray(Charsets.ISO_8859_1)
        }
        return Pair(mime, bytes)
    }

    private fun embedImage(doc: PDDocument, mime: String, bytes: ByteArray): PDImageXObject {
        if (mime.contains("jpeg") || mime.contains("jpg")) {
            runCatching { return JPEGFactory.createFromByteArray(doc, bytes) }
        }
        val bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: error("bad image data")
        return LosslessFactory.createFromImage(doc, bmp)
    }

    fun write(
        baseBytes: ByteArray,
        annotations: List<Annotation>,
        docId: String,
        studyDeckJson: String? = null,
        viewRotation: Int = 0,
        now: Calendar = Calendar.getInstance(),
        password: String? = null,
    ): WriteResult {
        PDDocument.load(baseBytes, password.orEmpty()).use { doc ->
            if (doc.isEncrypted) doc.isAllSecurityToBeRemoved = true
            val fonts = Fonts(doc)
            val skipped = mutableListOf<String>()
            val pages = doc.pages.toList()

            for (ann in annotations) {
                val page = pages.getOrNull(ann.page - 1)
                if (page == null) {
                    skipped += ann.id
                    continue
                }
                try {
                    writeOne(doc, page, ann, geometryOf(page, viewRotation), fonts, now, skipped)
                } catch (e: Exception) {
                    skipped += "${ann.id}:${e.message ?: e.javaClass.simpleName}"
                }
            }

            val info = doc.documentInformation
            if (docId.isNotEmpty()) info.cosObject.setItem(COSName.getPDFName(DOC_ID_KEY), hexString(docId))
            info.modificationDate = now

            if (studyDeckJson != null) attachStudyDeck(doc, studyDeckJson, now)

            val out = ByteArrayOutputStream()
            doc.save(out)
            return WriteResult(out.toByteArray(), skipped, fonts.missingGlyphs)
        }
    }

    private fun writeOne(doc: PDDocument, page: PDPage, ann: Annotation, geom: PageGeometry, fonts: Fonts, now: Calendar, skipped: MutableList<String>) {
        val x = ann.x
        val y = ann.y
        val w = max(1.0, ann.w)
        val h = max(1.0, ann.h)
        val m = geom.boxMatrix(x, y, w, h)
        val rect = bboxOf(listOf(m.apply(0.0, 0.0), m.apply(w, 0.0), m.apply(0.0, h), m.apply(w, h)))

        when {
            ann.type in TEXT_TYPES -> {
                val font = fonts.get(ann.bool("bold") == true, ann.bool("italic") == true)
                val size = max(4.0, ann.fontSize ?: 16.0)
                val pad = if (ann.type == "changetext") CHANGETEXT_PAD else TEXT_PAD
                val color = parseColor(ann.color, doubleArrayOf(0.07, 0.09, 0.16))
                val text = fonts.safeText(font, ann.text.orEmpty())
                val lines = wrapLines(text, w - pad * 2) { fonts.width(font, it, size) }
                val (ascent, descent) = fonts.metrics(font)
                val base = firstBaseline(size, ascent, descent)
                val ops = StringBuilder("q\n")
                if (ann.type == "note") ops.append("${rgbOp(doubleArrayOf(1.0, 0.97, 0.55))}\n0 0 ${pdfNum(w)} ${pdfNum(h)} re f\n")
                if (ann.type == "changetext") {
                    val cover = parseColor(ann.str("coverColor") ?: "#ffffff", doubleArrayOf(1.0, 1.0, 1.0))
                    ops.append("${rgbOp(cover)}\n0 0 ${pdfNum(w)} ${pdfNum(h)} re f\n")
                }
                ops.append("0 0 ${pdfNum(w)} ${pdfNum(h)} re W n\nBT\n/F1 ${pdfNum(size)} Tf\n${rgbOp(color)}\n")
                val align = ann.str("align")
                lines.forEachIndexed { i, line ->
                    if (line.isEmpty()) return@forEachIndexed
                    val lw = fonts.width(font, line, size)
                    val u = when (align) {
                        "center" -> max(pad, (w - lw) / 2)
                        "right" -> max(pad, w - pad - lw)
                        else -> pad
                    }
                    val v = h - pad - base - i * size * LINE_HEIGHT
                    ops.append("1 0 0 1 ${pdfNum(u)} ${pdfNum(v)} Tm\n${fonts.hex(font, line)} Tj\n")
                }
                ops.append("ET\nQ\n")
                val res = PDResources().apply { put(COSName.getPDFName("F1"), font) }
                val ap = appearance(doc, w, h, m, ops.toString(), res)
                val dict = baseDict(ann.id, "FreeText", rect, ap, now)
                dict.setItem(COSName.DA, COSString("/Helv ${pdfNum(size)} Tf ${color.joinToString(" ") { pdfNum(it) }} rg"))
                dict.setItem(COSName.BS, COSDictionary().apply { setItem(COSName.W, COSInteger.get(0)) })
                dict.setItem(COSName.CONTENTS, hexString(ann.text.orEmpty()))
                if (ann.type == "note") dict.setItem(COSName.getPDFName("IC"), cosNums(1.0, 0.97, 0.55))
                tagWithData(dict, ann, geom)
                addAnnot(page, dict)
            }

            ann.type == "highlight" -> {
                val color = parseColor(ann.color, doubleArrayOf(1.0, 0.92, 0.0))
                val opacity = ann.opacity ?: 0.35
                val ops = "q\n/GS1 gs\n${rgbOp(color)}\n0 0 ${pdfNum(w)} ${pdfNum(h)} re f\nQ\n"
                val res = PDResources().apply { put(COSName.getPDFName("GS1"), gs(opacity, "Multiply")) }
                val ap = appearance(doc, w, h, m, ops, res)
                val quad = listOf(m.apply(0.0, h), m.apply(w, h), m.apply(0.0, 0.0), m.apply(w, 0.0)).flatMap { listOf(it.first, it.second) }
                val dict = baseDict(ann.id, "Highlight", rect, ap, now)
                dict.setItem(COSName.C, cosNums(*color))
                dict.setItem(COSName.getPDFName("CA"), COSFloat(opacity.toFloat()))
                dict.setItem(COSName.getPDFName("QuadPoints"), cosNums(*quad.toDoubleArray()))
                tagWithData(dict, ann, geom)
                addAnnot(page, dict)
            }

            ann.type == "drawing" && ann.points.isNotEmpty() -> writeDrawing(doc, page, ann, geom, m, rect, x, y, h, now)

            (ann.type == "image" || ann.type == "signature") && ann.str("imageDataUrl") != null -> {
                val (mime, bytes) = dataUrlBytes(ann.str("imageDataUrl")) ?: error("bad image data")
                val image = embedImage(doc, mime, bytes)
                val ops = "q\n${pdfNum(w)} 0 0 ${pdfNum(h)} 0 0 cm\n/Im1 Do\nQ\n"
                val res = PDResources().apply { put(COSName.getPDFName("Im1"), image) }
                val ap = appearance(doc, w, h, m, ops, res)
                val dict = baseDict(ann.id, "Stamp", rect, ap, now)
                dict.setItem(COSName.NAME, COSName.getPDFName(if (ann.type == "signature") "Approved" else "Draft"))
                tagWithData(dict, ann, geom)
                addAnnot(page, dict)
            }

            ann.type == "watermark" -> {
                val font = fonts.get(ann.bool("bold") == true, ann.bool("italic") == true)
                val size = max(6.0, ann.fontSize ?: 48.0)
                val label = fonts.safeText(font, ann.text?.ifEmpty { null } ?: "WATERMARK")
                val lw = fonts.width(font, label, size)
                val color = parseColor(ann.color, doubleArrayOf(0.07, 0.09, 0.16))
                val angle = Math.toRadians(ann.num("angle") ?: -32.0)
                val c = cos(-angle)
                val s = sin(-angle)
                val tx = w / 2 - c * lw / 2 + s * size * 0.35
                val ty = h / 2 - s * lw / 2 - c * size * 0.35
                val ops = "q\n/GS1 gs\nBT\n/F1 ${pdfNum(size)} Tf\n${rgbOp(color)}\n${pdfNum(c)} ${pdfNum(s)} ${pdfNum(-s)} ${pdfNum(c)} ${pdfNum(tx)} ${pdfNum(ty)} Tm\n${fonts.hex(font, label)} Tj\nET\nQ\n"
                val res = PDResources().apply {
                    put(COSName.getPDFName("F1"), font)
                    put(COSName.getPDFName("GS1"), gs(ann.opacity ?: 0.18))
                }
                val ap = appearance(doc, w, h, m, ops, res)
                val dict = baseDict(ann.id, "Stamp", rect, ap, now)
                dict.setItem(COSName.NAME, COSName.getPDFName("Draft"))
                tagWithData(dict, ann, geom)
                addAnnot(page, dict)
            }

            ann.type == "sticker" || ann.type == "redact" -> {
                val color = if (ann.type == "redact") parseColor(ann.color, doubleArrayOf(0.0, 0.0, 0.0))
                else parseColor(ann.color, doubleArrayOf(0.78, 0.44, 0.22))
                val ops = "q\n${rgbOp(color)}\n0 0 ${pdfNum(w)} ${pdfNum(h)} re f\nQ\n"
                val ap = appearance(doc, w, h, m, ops)
                val dict = baseDict(ann.id, "Square", rect, ap, now)
                dict.setItem(COSName.C, cosNums(*color))
                dict.setItem(COSName.getPDFName("IC"), cosNums(*color))
                dict.setItem(COSName.BS, COSDictionary().apply { setItem(COSName.W, COSInteger.get(0)) })
                if (ann.type == "redact") dict.setItem(COSName.CONTENTS, hexString("Pending redaction (not applied)"))
                tagWithData(dict, ann, geom)
                addAnnot(page, dict)
            }

            ann.type == "formtext" || ann.type == "sigfield" || ann.type == "formcheck" ->
                writeFormBox(doc, page, ann, geom, m, rect, w, h, fonts, now)

            else -> skipped += ann.id
        }
    }

    /**
     * Form fields as a drawn box carrying the full record in /OPEData, so the desktop restores them
     * as editable fields. Real AcroForm widgets (fillable in other viewers) are a later step.
     */
    private fun writeFormBox(doc: PDDocument, page: PDPage, ann: Annotation, geom: PageGeometry, m: Mat, rect: Box, w: Double, h: Double, fonts: Fonts, now: Calendar) {
        val border = doubleArrayOf(0.15, 0.39, 0.92)
        val ops = StringBuilder("q\n")
        val res = PDResources()
        when (ann.type) {
            "formcheck" -> {
                val s = minOf(w, h)
                val oy = (h - s) / 2
                ops.append("${rgbOp(doubleArrayOf(1.0, 1.0, 1.0))}\n0 ${pdfNum(oy)} ${pdfNum(s)} ${pdfNum(s)} re f\n")
                ops.append("${rgbOp(border, true)}\n1.5 w\n0.75 ${pdfNum(oy + 0.75)} ${pdfNum(s - 1.5)} ${pdfNum(s - 1.5)} re S\n")
                if (ann.bool("checked") == true) {
                    ops.append("2 w 1 J 1 j\n${pdfNum(s * 0.22)} ${pdfNum(oy + s * 0.5)} m ${pdfNum(s * 0.42)} ${pdfNum(oy + s * 0.28)} l ${pdfNum(s * 0.78)} ${pdfNum(oy + s * 0.74)} l S\n")
                }
            }
            else -> {
                val sig = ann.type == "sigfield"
                val bg = if (sig) doubleArrayOf(0.95, 0.97, 1.0) else doubleArrayOf(0.93, 0.96, 1.0)
                ops.append("${rgbOp(bg)}\n0 0 ${pdfNum(w)} ${pdfNum(h)} re f\n${rgbOp(border, true)}\n${if (sig) "1.5" else "1"} w\n0.5 0.5 ${pdfNum(w - 1)} ${pdfNum(h - 1)} re S\n")
                val label = if (sig) ann.str("label") ?: "Sign here" else ann.text.orEmpty()
                if (label.isNotEmpty()) {
                    val font = fonts.get(bold = false, italic = false)
                    val size = max(6.0, ann.fontSize ?: if (sig) 11.0 else 13.0)
                    val safe = fonts.safeText(font, label.lineSequence().first())
                    res.put(COSName.getPDFName("F1"), font)
                    val color = if (sig) doubleArrayOf(0.15, 0.35, 0.85) else doubleArrayOf(0.07, 0.09, 0.16)
                    ops.append("0 0 ${pdfNum(w)} ${pdfNum(h)} re W n\nBT\n/F1 ${pdfNum(size)} Tf\n${rgbOp(color)}\n1 0 0 1 3 ${pdfNum((h - size * 0.7) / 2)} Tm\n${fonts.hex(font, safe)} Tj\nET\n")
                }
            }
        }
        ops.append("Q\n")
        val ap = appearance(doc, w, h, m, ops.toString(), res)
        val dict = baseDict(ann.id, "Square", rect, ap, now)
        dict.setItem(COSName.BS, COSDictionary().apply { setItem(COSName.W, COSInteger.get(0)) })
        tagWithData(dict, ann, geom)
        addAnnot(page, dict)
    }

    private fun writeDrawing(doc: PDDocument, page: PDPage, ann: Annotation, geom: PageGeometry, m: Mat, rect: Box, x: Double, y: Double, h: Double, now: Calendar) {
        val w = max(1.0, ann.w)
        val color = parseColor(ann.color, if (ann.highlighter) doubleArrayOf(1.0, 0.92, 0.0) else doubleArrayOf(0.06, 0.09, 0.16))
        val base = ann.stroke?.takeIf { it != 0.0 } ?: if (ann.highlighter) 14.0 else 3.0
        val local = ann.points.map { Triple(it.x - x, y + h - it.y, it.p) }
        val ops = StringBuilder("q\n1 J 1 j\n")
        val res = PDResources()
        if (ann.highlighter) {
            res.put(COSName.getPDFName("GS1"), gs(ann.opacity ?: 0.38, "Multiply"))
            ops.append("/GS1 gs\n${rgbOp(color, true)}\n${pdfNum(base)} w\n")
            val pts = if (local.size == 1) listOf(local[0], Triple(local[0].first + 0.01, local[0].second, local[0].third)) else local
            ops.append("${pdfNum(pts[0].first)} ${pdfNum(pts[0].second)} m\n")
            for (i in 1 until pts.size) ops.append("${pdfNum(pts[i].first)} ${pdfNum(pts[i].second)} l\n")
            ops.append("S\n")
        } else {
            val op = ann.opacity
            if (op != null && op < 1) {
                res.put(COSName.getPDFName("GS1"), gs(op))
                ops.append("/GS1 gs\n")
            }
            ops.append("${rgbOp(color, true)}\n${rgbOp(color)}\n")
            if (local.size == 1) {
                val r = max(0.5, InkMath.strokeWidthForPressure(base, local[0].third ?: 0.5) / 2)
                val (cx, cy) = local[0]
                val k = 0.5523 * r
                val n = ::pdfNum
                ops.append(
                    "${n(cx + r)} ${n(cy)} m ${n(cx + r)} ${n(cy + k)} ${n(cx + k)} ${n(cy + r)} ${n(cx)} ${n(cy + r)} c " +
                        "${n(cx - k)} ${n(cy + r)} ${n(cx - r)} ${n(cy + k)} ${n(cx - r)} ${n(cy)} c " +
                        "${n(cx - r)} ${n(cy - k)} ${n(cx - k)} ${n(cy - r)} ${n(cx)} ${n(cy - r)} c " +
                        "${n(cx + k)} ${n(cy - r)} ${n(cx + r)} ${n(cy - k)} ${n(cx + r)} ${n(cy)} c f\n",
                )
            } else {
                val pressured = ann.shape == null && local.any { it.third != null && kotlin.math.abs(it.third!! - 0.5) > 0.02 }
                if (pressured) {
                    for (i in 1 until local.size) {
                        val a = local[i - 1]
                        val b = local[i]
                        val width = max(0.5, InkMath.strokeWidthForPressure(base, b.third ?: a.third ?: 0.5))
                        ops.append("${pdfNum(width)} w ${pdfNum(a.first)} ${pdfNum(a.second)} m ${pdfNum(b.first)} ${pdfNum(b.second)} l S\n")
                    }
                } else {
                    ops.append("${pdfNum(max(0.5, InkMath.strokeWidthForPressure(base, 0.5)))} w\n${pdfNum(local[0].first)} ${pdfNum(local[0].second)} m\n")
                    for (i in 1 until local.size) ops.append("${pdfNum(local[i].first)} ${pdfNum(local[i].second)} l\n")
                    ops.append("S\n")
                }
            }
        }
        ops.append("Q\n")
        val ap = appearance(doc, w, h, m, ops.toString(), res)
        val inkList = COSArray().apply {
            add(cosNums(*ann.points.flatMap { geom.pdfPoint(it.x, it.y).toList() }.toDoubleArray()))
        }
        val dict = baseDict(ann.id, "Ink", rect, ap, now)
        dict.setItem(COSName.getPDFName("InkList"), inkList)
        dict.setItem(COSName.C, cosNums(*color))
        dict.setItem(COSName.BS, COSDictionary().apply { setItem(COSName.W, COSFloat(base.toFloat())) })
        if (ann.highlighter) dict.setItem(COSName.getPDFName("CA"), COSFloat((ann.opacity ?: 0.38).toFloat()))
        tagWithData(dict, ann, geom)
        addAnnot(page, dict)
    }

    private fun attachStudyDeck(doc: PDDocument, json: String, now: Calendar) {
        val bytes = json.toByteArray(Charsets.UTF_8)
        val ef = PDEmbeddedFile(doc, ByteArrayInputStream(bytes)).apply {
            subtype = "application/json"
            size = bytes.size
            creationDate = now
            modDate = now
        }
        val spec = PDComplexFileSpecification().apply {
            file = STUDY_ATTACHMENT
            fileUnicode = STUDY_ATTACHMENT
            embeddedFile = ef
            embeddedFileUnicode = ef
            fileDescription = "Offline PDF Editor study deck"
        }
        val catalog = doc.documentCatalog
        val names = catalog.names ?: PDDocumentNameDictionary(catalog).also { catalog.names = it }
        val tree = names.embeddedFiles ?: PDEmbeddedFilesNameTreeNode()
        val map = (tree.names ?: emptyMap()).toMutableMap()
        map[STUDY_ATTACHMENT] = spec
        tree.names = map
        names.embeddedFiles = tree
    }

    /* ------------------------------------------------------------------ reader */

    /** Re-express a record saved under one view rotation in another (via PDF space, exact). */
    fun transformRecord(rec: Annotation, from: PageGeometry, to: PageGeometry): Annotation {
        fun map(vx: Double, vy: Double): Pair<Double, Double> {
            val (px, py) = from.toPdf.apply(vx, vy)
            return to.toView.apply(px, py)
        }
        val x = rec.x
        val y = rec.y
        val w = rec.w
        val h = rec.h
        val b = bboxOf(listOf(map(x, y), map(x + w, y), map(x, y + h), map(x + w, y + h)))
        var out = rec.with("x" to b.x1, "y" to b.y1, "w" to b.x2 - b.x1, "h" to b.y2 - b.y1)
        if (rec.points.isNotEmpty()) {
            out = out.withPoints(rec.points.map { p -> map(p.x, p.y).let { (nx, ny) -> p.copy(x = nx, y = ny) } })
        }
        return out
    }

    fun read(bytes: ByteArray, viewRotation: Int = 0): ReadResult {
        if (!hasMarkers(bytes)) return ReadResult("", emptyList(), null, null, 0)
        PDDocument.load(bytes).use { doc ->
            if (doc.isEncrypted) doc.isAllSecurityToBeRemoved = true
            var changed = false
            var opeCount = 0
            val annotations = mutableListOf<Annotation>()
            val docId = runCatching { doc.documentInformation.cosObject.getString(DOC_ID_KEY) }.getOrNull().orEmpty()
            val removed = java.util.Collections.newSetFromMap(IdentityHashMap<COSBase, Boolean>())

            doc.pages.forEachIndexed { index, page ->
                val annots = page.cosObject.getDictionaryObject(COSName.ANNOTS) as? COSArray ?: return@forEachIndexed
                val keep = COSArray()
                var removedHere = false
                for (i in 0 until annots.size()) {
                    val raw = annots.get(i)
                    val dict = annots.getObject(i) as? COSDictionary
                    if (dict == null) {
                        keep.add(raw)
                        continue
                    }
                    val nm = dict.getString(COSName.getPDFName("NM")).orEmpty()
                    if (!nm.startsWith(NM_PREFIX)) {
                        keep.add(raw)
                        continue
                    }
                    removedHere = true
                    opeCount += 1
                    removed += dict
                    val parent = dict.getDictionaryObject(COSName.PARENT) as? COSDictionary
                    if (parent != null) removed += parent
                    val json = dict.getString(COSName.getPDFName("OPEData")) ?: continue
                    var rec = Annotation.parse(json) ?: continue
                    if (rec.id.isEmpty() || rec.type.isEmpty()) continue
                    rec = rec.with("page" to index + 1)
                    if (rec.type == "formtext") {
                        val v = dict.getString(COSName.V) ?: parent?.getString(COSName.V)
                        if (!v.isNullOrEmpty()) rec = rec.with("text" to v)
                    } else if (rec.type == "formcheck") {
                        val v = (dict.getDictionaryObject(COSName.V) ?: parent?.getDictionaryObject(COSName.V) ?: dict.getDictionaryObject(COSName.AS)) as? COSName
                        if (v != null) rec = rec.with("checked" to (v.name != "Off"))
                    }
                    val geom = geometryOf(page, viewRotation)
                    val savedRot = (rec.json["_viewRotation"] as? JsonPrimitive)?.longOrNull?.let { normRotation(it) } ?: geom.rotation
                    if (savedRot != geom.rotation) {
                        val savedGeom = geometryOf(page, viewRotation + (savedRot - geom.rotation))
                        rec = transformRecord(rec, savedGeom, geom)
                    }
                    annotations += rec.with("_viewRotation" to null, "_v" to null)
                }
                if (removedHere) {
                    changed = true
                    if (keep.size() > 0) page.cosObject.setItem(COSName.ANNOTS, keep) else page.cosObject.removeItem(COSName.ANNOTS)
                }
            }

            val acro = doc.documentCatalog.cosObject.getDictionaryObject(COSName.ACRO_FORM) as? COSDictionary
            val fields = acro?.getDictionaryObject(COSName.FIELDS) as? COSArray
            if (fields != null && removed.isNotEmpty()) {
                val kept = COSArray()
                for (i in 0 until fields.size()) if (fields.getObject(i) !in removed) kept.add(fields.get(i))
                if (kept.size() != fields.size()) {
                    acro.setItem(COSName.FIELDS, kept)
                    changed = true
                }
            }

            var deck: String? = null
            val namesDict = doc.documentCatalog.cosObject.getDictionaryObject(COSName.NAMES) as? COSDictionary
            val ef = namesDict?.getDictionaryObject(COSName.EMBEDDED_FILES) as? COSDictionary
            val efNames = ef?.getDictionaryObject(COSName.NAMES) as? COSArray
            if (efNames != null) {
                val kept = COSArray()
                var i = 0
                while (i + 1 < efNames.size()) {
                    val name = (efNames.getObject(i) as? COSString)?.string
                    if (name != STUDY_ATTACHMENT) {
                        kept.add(efNames.get(i))
                        kept.add(efNames.get(i + 1))
                    } else {
                        changed = true
                        runCatching {
                            val spec = efNames.getObject(i + 1) as COSDictionary
                            val stream = (spec.getDictionaryObject(COSName.EF) as COSDictionary).getDictionaryObject(COSName.F) as COSStream
                            val text = stream.createInputStream().use { it.readBytes().toString(Charsets.UTF_8) }
                            if (deck == null || deckUpdated(text) >= deckUpdated(deck!!)) deck = text
                        }
                    }
                    i += 2
                }
                ef.setItem(COSName.NAMES, kept)
            }

            val base = if (changed) ByteArrayOutputStream().also { doc.save(it) }.toByteArray() else null
            return ReadResult(docId, annotations, deck, base, opeCount)
        }
    }

    private fun deckUpdated(json: String): String = runCatching {
        Annotation.JSON.parseToJsonElement(json).jsonObject["updated"]?.jsonPrimitive?.content
    }.getOrNull().orEmpty()
}
