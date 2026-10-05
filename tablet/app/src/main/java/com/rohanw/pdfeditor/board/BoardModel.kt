package com.rohanw.pdfeditor.board

import android.content.Context
import com.rohanw.pdfeditor.core.Annotation
import com.rohanw.pdfeditor.pdf.OpeFile
import com.rohanw.pdfeditor.pdf.PageOps
import com.tom_roush.pdfbox.pdmodel.PDDocument
import com.tom_roush.pdfbox.pdmodel.PDPage
import com.tom_roush.pdfbox.pdmodel.common.PDRectangle
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.UUID
import kotlin.math.max
import kotlin.math.min

/** Port of the desktop board (`board/`): PDF objects and freeform items on infinite paper. */

const val DEFAULT_OBJECT_WIDTH = 520.0
const val CAMERA_MIN = 0.25f
const val CAMERA_MAX = 4f
const val OBJECT_HEADER = 36.0
const val PAGE_GAP = 18.0

data class Camera(val x: Float = 0f, val y: Float = 0f, val scale: Float = 1f)

/** A PDF placed on the board. Annotations are page records, like the editor's. */
data class BoardPdf(
    val id: String,
    val name: String,
    val x: Double,
    val y: Double,
    val width: Double,
    val annotations: List<Annotation> = emptyList(),
)

data class Board(
    val id: String,
    val name: String,
    val camera: Camera = Camera(),
    val pdfs: List<BoardPdf> = emptyList(),
    /** Freeform records in world units (no page). */
    val items: List<Annotation> = emptyList(),
)

data class BoardSummary(val id: String, val name: String, val updated: Long, val pdfCount: Int, val itemCount: Int)

data class Bounds(val x: Double, val y: Double, val width: Double, val height: Double)

class BoardStore(context: Context) {
    private val root = File(context.applicationContext.filesDir, "boards").apply { mkdirs() }

    private fun dir(id: String) = File(root, id)
    fun pdfFile(boardId: String, pdfId: String) = File(dir(boardId), "$pdfId.pdf")

    fun list(): List<BoardSummary> = root.listFiles { f -> f.isDirectory }.orEmpty().mapNotNull { d ->
        val f = File(d, "board.json").takeIf { it.isFile } ?: return@mapNotNull null
        val b = runCatching { parse(d.name, f.readText()) }.getOrNull() ?: return@mapNotNull null
        BoardSummary(b.id, b.name, f.lastModified(), b.pdfs.size, b.items.size)
    }.sortedByDescending { it.updated }

    fun create(name: String): Board {
        val b = Board(UUID.randomUUID().toString(), name)
        save(b)
        return b
    }

    fun load(id: String): Board? = runCatching { parse(id, File(dir(id), "board.json").readText()) }.getOrNull()

    fun save(b: Board) {
        val d = dir(b.id).apply { mkdirs() }
        val f = File(d, "board.json")
        val tmp = File(d, "board.json.tmp")
        tmp.writeText(serialize(b))
        if (!tmp.renameTo(f)) { f.delete(); tmp.renameTo(f) }
        val live = b.pdfs.map { "${it.id}.pdf" }.toSet()
        d.listFiles { x -> x.name.endsWith(".pdf") && x.name !in live && !x.name.startsWith("keep-") }?.forEach { stale ->
            // Kept for undo of a removed PDF until the board is opened again.
            stale.renameTo(File(d, "keep-${stale.name}"))
        }
    }

    /** Drops PDFs kept only for undo. Called when a board is opened. */
    fun purgeKept(id: String) {
        dir(id).listFiles { x -> x.name.startsWith("keep-") }?.forEach { it.delete() }
    }

    fun restoreKept(boardId: String, pdfId: String) {
        val kept = File(dir(boardId), "keep-$pdfId.pdf")
        if (kept.isFile) kept.renameTo(pdfFile(boardId, pdfId))
    }

    fun putPdf(boardId: String, pdfId: String, bytes: ByteArray) {
        dir(boardId).mkdirs()
        pdfFile(boardId, pdfId).writeBytes(bytes)
    }

    fun delete(id: String) {
        dir(id).deleteRecursively()
    }

    fun rename(id: String, name: String) {
        load(id)?.let { save(it.copy(name = name)) }
    }

    companion object {
        /** Same shape as the desktop's `snapshotBoard` (boardVersion 2). */
        fun serialize(b: Board): String = buildJsonObject {
            put("boardVersion", 2)
            put("name", b.name)
            put("camera", buildJsonObject { put("x", b.camera.x); put("y", b.camera.y); put("scale", b.camera.scale) })
            put("interactionMode", "select")
            put("columns", JsonArray(b.pdfs.map { p ->
                buildJsonObject {
                    put("id", p.id)
                    put("type", "pdf")
                    put("pdfName", p.name)
                    put("annotations", JsonArray(p.annotations.map { it.json }))
                    put("zoom", 1.25)
                    put("rotation", 0)
                    put("x", p.x)
                    put("y", p.y)
                    put("width", p.width)
                }
            }))
            put("items", JsonArray(b.items.map { it.json }))
        }.toString()

        fun parse(id: String, text: String): Board {
            val o = Annotation.JSON.parseToJsonElement(text).jsonObject
            fun JsonObject.d(k: String) = (this[k] as? JsonPrimitive)?.doubleOrNull
            val cam = o["camera"] as? JsonObject
            val camera = Camera(
                (cam?.d("x") ?: 0.0).toFloat(), (cam?.d("y") ?: 0.0).toFloat(),
                (cam?.d("scale") ?: 1.0).toFloat().coerceIn(CAMERA_MIN, CAMERA_MAX),
            )
            val pdfs = (o["columns"] as? JsonArray).orEmpty().mapNotNull { el ->
                val c = el as? JsonObject ?: return@mapNotNull null
                val pid = c["id"]?.jsonPrimitive?.content ?: return@mapNotNull null
                BoardPdf(
                    pid,
                    c["pdfName"]?.jsonPrimitive?.content ?: "document.pdf",
                    c.d("x") ?: 80.0, c.d("y") ?: 80.0, c.d("width") ?: DEFAULT_OBJECT_WIDTH,
                    (c["annotations"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonObject)?.let(::Annotation) },
                )
            }
            val items = (o["items"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonObject)?.let(::Annotation) }
            return Board(id, o["name"]?.jsonPrimitive?.content ?: "Untitled board", camera, pdfs, items)
        }

        private const val PAPER_MARGIN = 36.0
        private const val MAX_PAGE_SIDE = 14400.0

        class Paper(val width: Double, val height: Double, val annotations: List<Annotation>)

        /** All freeform items on one page, shifted into page points; big boards are scaled down. */
        fun layoutPaperPage(items: List<Annotation>): Paper? {
            if (items.isEmpty()) return null
            var minX = Double.POSITIVE_INFINITY
            var minY = Double.POSITIVE_INFINITY
            var maxX = Double.NEGATIVE_INFINITY
            var maxY = Double.NEGATIVE_INFINITY
            for (it in items) {
                minX = min(minX, it.x); minY = min(minY, it.y)
                maxX = max(maxX, it.x + it.w); maxY = max(maxY, it.y + it.h)
                for (p in it.points) { minX = min(minX, p.x); minY = min(minY, p.y); maxX = max(maxX, p.x); maxY = max(maxY, p.y) }
            }
            val rawW = maxX - minX + PAPER_MARGIN * 2
            val rawH = maxY - minY + PAPER_MARGIN * 2
            val s = min(1.0, MAX_PAGE_SIDE / max(max(rawW, rawH), 1.0))
            fun tx(v: Double) = (v - minX + PAPER_MARGIN) * s
            fun ty(v: Double) = (v - minY + PAPER_MARGIN) * s
            val anns = items.map { a ->
                var n = a.with("page" to 1, "x" to tx(a.x), "y" to ty(a.y), "w" to a.w * s, "h" to a.h * s)
                if (a.points.isNotEmpty()) n = n.withPoints(a.points.map { p -> p.copy(x = tx(p.x), y = ty(p.y)) })
                a.fontSize?.let { n = n.with("fontSize" to it * s) }
                a.stroke?.let { n = n.with("stroke" to it * s) }
                n
            }
            return Paper(max(72.0, kotlin.math.ceil(rawW * s)), max(72.0, kotlin.math.ceil(rawH * s)), anns)
        }

        private fun blankPdf(w: Double, h: Double): ByteArray = PDDocument().use { doc ->
            doc.addPage(PDPage(PDRectangle(w.toFloat(), h.toFloat())))
            ByteArrayOutputStream().also { doc.save(it) }.toByteArray()
        }

        class Exported(val bytes: ByteArray, val skipped: List<String>)

        /** Every PDF object with its annotations, then one "paper" page holding the freeform items. */
        fun export(store: BoardStore, b: Board): Exported {
            val parts = ArrayList<ByteArray>()
            val skipped = ArrayList<String>()
            for (p in b.pdfs) {
                runCatching {
                    val base = store.pdfFile(b.id, p.id).readBytes()
                    parts += OpeFile.write(base, p.annotations, p.id).bytes
                }.onFailure { skipped += p.name }
            }
            layoutPaperPage(b.items)?.let { paper ->
                runCatching { parts += OpeFile.write(blankPdf(paper.width, paper.height), paper.annotations, b.id).bytes }
                    .onFailure { skipped += "board paper" }
            }
            if (parts.isEmpty()) error(if (skipped.isNotEmpty()) "Could not export: ${skipped.joinToString()}." else "The board is empty.")
            var out = parts.first()
            for (next in parts.drop(1)) out = PageOps.merge(out, next)
            return Exported(out, skipped)
        }
    }
}
