package com.rohanw.pdfeditor.ocr

import android.content.Context
import android.graphics.Bitmap
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import com.rohanw.pdfeditor.core.PageGeometry
import com.rohanw.pdfeditor.core.PageText
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.double
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.File
import java.security.MessageDigest
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlin.math.max
import kotlin.math.min

/** One recognised word, normalised 0-1 to the unrotated page, origin top-left (shared OCR contract). */
data class OcrWord(val text: String, val x0: Double, val y0: Double, val x1: Double, val y1: Double, val lineBreakBefore: Boolean)

data class OcrPage(val text: String, val words: List<OcrWord>, val engine: String, val t: Long)

/** A page "needs OCR" when its own text has fewer than 25 non-space characters (shared contract). */
fun needsOcr(text: PageText): Boolean = text.text.count { !it.isWhitespace() } < 25

object OcrEngine {
    const val ENGINE = "mlkit-text-latin@16"
    private val recognizer by lazy { TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS) }

    /** Recognises a page image rendered in view orientation, returning contract-normalised words. */
    suspend fun recognize(bitmap: Bitmap, geom: PageGeometry): OcrPage {
        val result = suspendCancellableCoroutine { cont ->
            recognizer.process(InputImage.fromBitmap(bitmap, 0))
                .addOnSuccessListener { cont.resume(it) }
                .addOnFailureListener { cont.resumeWithException(it) }
        }
        val sx = geom.viewWidth / bitmap.width
        val sy = geom.viewHeight / bitmap.height
        val box = geom.viewBox
        fun norm(vx: Double, vy: Double): Pair<Double, Double> {
            val (px, py) = geom.toPdf.apply(vx, vy)
            return (px - box.x1) / box.width to (box.y2 - py) / box.height
        }
        val words = ArrayList<OcrWord>()
        val text = StringBuilder()
        for (block in result.textBlocks) {
            for (line in block.lines) {
                var first = true
                for (el in line.elements) {
                    val r = el.boundingBox ?: continue
                    val a = norm(r.left * sx, r.top * sy)
                    val b = norm(r.right * sx, r.bottom * sy)
                    words += OcrWord(
                        el.text,
                        round4(min(a.first, b.first)), round4(min(a.second, b.second)),
                        round4(max(a.first, b.first)), round4(max(a.second, b.second)),
                        lineBreakBefore = first && words.isNotEmpty(),
                    )
                    first = false
                }
                if (text.isNotEmpty()) text.append('\n')
                text.append(line.text)
            }
        }
        return OcrPage(text.toString().take(20_000), words, ENGINE, System.currentTimeMillis())
    }

    private fun round4(v: Double) = Math.round(v.coerceIn(0.0, 1.0) * 10000) / 10000.0

    /** Builds a selectable text layout (view space) from OCR words; each word's box is split per character. */
    fun toPageText(page: OcrPage, geom: PageGeometry): PageText {
        val box = geom.viewBox
        fun view(nx: Double, ny: Double): Pair<Double, Double> =
            geom.toView.apply(box.x1 + nx * box.width, box.y2 - ny * box.height)
        val sb = StringBuilder()
        val boxes = ArrayList<Float>()
        fun push(c: Char, x1: Double, y1: Double, x2: Double, y2: Double) {
            sb.append(c)
            boxes += x1.toFloat(); boxes += y1.toFloat(); boxes += x2.toFloat(); boxes += y2.toFloat()
        }
        for (w in page.words) {
            if (sb.isNotEmpty()) push(if (w.lineBreakBefore) '\n' else ' ', Double.NaN, Double.NaN, Double.NaN, Double.NaN)
            val (ax, ay) = view(w.x0, w.y0)
            val (bx, by) = view(w.x1, w.y1)
            val vx1 = min(ax, bx); val vx2 = max(ax, bx); val vy1 = min(ay, by); val vy2 = max(ay, by)
            val vertical = (vy2 - vy1) > (vx2 - vx1) * 1.5 && w.text.length > 2
            val n = w.text.length.coerceAtLeast(1)
            w.text.forEachIndexed { i, c ->
                if (vertical) {
                    val step = (vy2 - vy1) / n
                    push(c, vx1, vy1 + i * step, vx2, vy1 + (i + 1) * step)
                } else {
                    val step = (vx2 - vx1) / n
                    push(c, vx1 + i * step, vy1, vx1 + (i + 1) * step, vy2)
                }
            }
        }
        return PageText(sb.toString(), boxes.toFloatArray())
    }
}

/**
 * This app's own OCR cache, in the shared contract's entry format (`v1/<2 hex>/<sha256>.json`) so the
 * PC's `ocr-mirror` folder can be read the same way later. Lives in app storage; never shared.
 */
class OcrCache(context: Context) {
    private val root = File(context.applicationContext.filesDir, "ocr/v1")

    private fun file(sha: String): File? {
        if (!SHA_RE.matches(sha)) return null
        return File(File(root, sha.substring(0, 2)), "$sha.json")
    }

    fun read(sha: String): Map<Int, OcrPage> = runCatching {
        val f = file(sha)?.takeIf { it.exists() } ?: return emptyMap()
        f.setLastModified(System.currentTimeMillis())
        val o = kotlinx.serialization.json.Json.parseToJsonElement(f.readText()).jsonObject
        val pages = o["pages"]?.jsonObject ?: return emptyMap()
        pages.mapNotNull { (k, v) ->
            val n = k.toIntOrNull() ?: return@mapNotNull null
            val p = v.jsonObject
            var prev: OcrWord? = null
            val words = (p["words"] as? JsonArray)?.mapNotNull { w ->
                val a = w.jsonArray
                if (a.size < 5) return@mapNotNull null
                val x0 = a[1].jsonPrimitive.double
                val y0 = a[2].jsonPrimitive.double
                val x1 = a[3].jsonPrimitive.double
                val y1 = a[4].jsonPrimitive.double
                val pw = prev
                val brk = pw != null && (y0 >= pw.y1 - (pw.y1 - pw.y0) * 0.25 || x0 < pw.x0)
                OcrWord(a[0].jsonPrimitive.content, x0, y0, x1, y1, brk).also { prev = it }
            }.orEmpty()
            n to OcrPage(p["text"]?.jsonPrimitive?.content.orEmpty(), words, p["engine"]?.jsonPrimitive?.content.orEmpty(), 0L)
        }.toMap()
    }.getOrDefault(emptyMap())

    /** Merges one page into the entry: write a temp file, then rename over (contract write rule 1). */
    fun write(sha: String, pageCount: Int, page: Int, result: OcrPage) {
        val f = file(sha) ?: return
        f.parentFile?.mkdirs()
        val existing = runCatching {
            kotlinx.serialization.json.Json.parseToJsonElement(f.readText()).jsonObject["pages"]?.jsonObject
        }.getOrNull() ?: JsonObject(emptyMap())
        val pageJson = buildJsonObject {
            put("text", JsonPrimitive(result.text))
            put("words", JsonArray(result.words.map { w ->
                JsonArray(listOf(JsonPrimitive(w.text), JsonPrimitive(w.x0), JsonPrimitive(w.y0), JsonPrimitive(w.x1), JsonPrimitive(w.y1)))
            }))
            put("engine", JsonPrimitive(result.engine))
            put("lang", JsonPrimitive("eng"))
            put("t", JsonPrimitive(result.t))
        }
        val entry = buildJsonObject {
            put("v", JsonPrimitive(1))
            put("sha256", JsonPrimitive(sha))
            put("kind", JsonPrimitive("pdf"))
            put("pageCount", JsonPrimitive(pageCount))
            put("pages", JsonObject(existing + (page.toString() to pageJson)))
        }
        val tmp = File(f.parentFile, "${f.name}.${android.os.Process.myPid()}.tmp")
        runCatching {
            tmp.writeText(entry.toString())
            if (!tmp.renameTo(f)) {
                f.delete()
                tmp.renameTo(f)
            }
        }.onFailure { tmp.delete() }
    }

    companion object {
        private val SHA_RE = Regex("^[0-9a-f]{64}$")

        fun sha256(bytes: ByteArray): String =
            MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
    }
}
