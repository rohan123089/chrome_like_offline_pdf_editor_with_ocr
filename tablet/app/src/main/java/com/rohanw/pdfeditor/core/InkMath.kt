package com.rohanw.pdfeditor.core

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.round
import kotlin.math.sign
import kotlin.math.sin

/** Ports of js/core/stylus.js and js/core/inkTools.js. All coordinates are view-space page points. */
object InkMath {
    /** Light press is about 0.35x, firm about 1.15x the base width. */
    fun strokeWidthForPressure(base: Double, pressure: Double?, tiltBoost: Double = 0.0): Double {
        val b = max(0.5, base)
        val p = (pressure ?: 0.5).coerceIn(0.0, 1.0)
        return max(0.5, b * (0.35 + 0.8 * p + tiltBoost))
    }

    fun normalizePressure(raw: Float): Double =
        if (!raw.isFinite() || raw <= 0f) 0.5 else raw.toDouble().coerceIn(0.05, 1.0)

    /** Mild width boost from stylus tilt (radians from vertical). */
    fun tiltWidthBoost(tiltRadians: Float): Double {
        if (!tiltRadians.isFinite()) return 0.0
        val deg = min(90.0, abs(Math.toDegrees(tiltRadians.toDouble())))
        return deg / 90.0 * 0.12
    }

    fun maxPointStroke(points: List<InkPoint>, base: Double): Double {
        var m = max(0.5, base)
        for (pt in points) if (pt.p != null) m = max(m, strokeWidthForPressure(base, pt.p))
        return m
    }

    /** Same box the web editor stores for a drawing (`drawingBounds` in app.js). */
    fun drawingBounds(points: List<InkPoint>, base: Double): DoubleArray {
        val s = maxPointStroke(points, base)
        val minX = points.minOf { it.x }
        val minY = points.minOf { it.y }
        val maxX = points.maxOf { it.x }
        val maxY = points.maxOf { it.y }
        return doubleArrayOf(minX - s - 2, minY - s - 2, max(10.0, maxX - minX + s * 2 + 4), max(10.0, maxY - minY + s * 2 + 4))
    }

    private fun dist2(ax: Double, ay: Double, bx: Double, by: Double): Double {
        val dx = ax - bx
        val dy = ay - by
        return dx * dx + dy * dy
    }

    /** Split a polyline by removing points within [radius] of the center. */
    fun eraseStrokeNearPoint(points: List<InkPoint>, cx: Double, cy: Double, radius: Double): List<List<InkPoint>> {
        val r2 = max(0.5, radius).let { it * it }
        val kept = mutableListOf<List<InkPoint>>()
        var run = mutableListOf<InkPoint>()
        for (pt in points) {
            if (dist2(pt.x, pt.y, cx, cy) <= r2) {
                if (run.size >= 2) kept += run
                run = mutableListOf()
            } else {
                run += pt
            }
        }
        if (run.size >= 2) kept += run
        return kept
    }

    private fun distToSegment2(px: Double, py: Double, a: InkPoint, b: InkPoint): Double {
        val dx = b.x - a.x
        val dy = b.y - a.y
        val len2 = dx * dx + dy * dy
        val t = if (len2 > 0) (((px - a.x) * dx + (py - a.y) * dy) / len2).coerceIn(0.0, 1.0) else 0.0
        return dist2(px, py, a.x + dx * t, a.y + dy * t)
    }

    fun polylineNear(points: List<InkPoint>, px: Double, py: Double, radius: Double): Boolean {
        if (points.isEmpty()) return false
        val r2 = max(0.0, radius).let { it * it }
        if (points.size == 1) return dist2(points[0].x, points[0].y, px, py) <= r2
        for (i in 1 until points.size) if (distToSegment2(px, py, points[i - 1], points[i]) <= r2) return true
        return false
    }

    /** Drawings hit on their actual stroke; everything else on its box. Watermarks are skipped. */
    fun annotationIdsUnderEraser(annotations: List<Annotation>, page: Int, px: Double, py: Double, radius: Double): List<String> =
        annotations.filter { ann ->
            if (ann.page != page || ann.type == "watermark") return@filter false
            if (ann.type == "drawing" && ann.points.isNotEmpty()) {
                polylineNear(ann.points, px, py, radius + (ann.stroke ?: 3.0) / 2)
            } else {
                px >= ann.x - radius && px <= ann.x + ann.w + radius && py >= ann.y - radius && py <= ann.y + ann.h + radius
            }
        }.map { it.id }

    /* ------------------------------------------------------------------ shapes */

    val SHAPE_KINDS = listOf("line", "arrow", "doublearrow", "rect", "ellipse", "triangle", "diamond", "star")
    private val LINE_SHAPES = setOf("line", "arrow", "doublearrow")

    fun ellipsePoints(cx: Double, cy: Double, rx: Double, ry: Double, segments: Int = 48): List<InkPoint> {
        val n = max(8, segments)
        return (0..n).map { i ->
            val t = i.toDouble() / n * PI * 2
            InkPoint(cx + rx * cos(t), cy + ry * sin(t), 0.5)
        }
    }

    fun arrowPoints(x0: Double, y0: Double, x1: Double, y1: Double, headLen: Double = 14.0): List<InkPoint> {
        val dx = x1 - x0
        val dy = y1 - y0
        val len = hypot(dx, dy).takeIf { it > 0 } ?: 1.0
        val ux = dx / len
        val uy = dy / len
        val hl = min(max(6.0, headLen), len * 0.45)
        val bx = x1 - ux * hl
        val by = y1 - uy * hl
        val px = -uy
        val py = ux
        val wing = hl * 0.45
        return listOf(
            InkPoint(x0, y0, 0.55),
            InkPoint(x1, y1, 0.55),
            InkPoint(bx + px * wing, by + py * wing, 0.55),
            InkPoint(x1, y1, 0.55),
            InkPoint(bx - px * wing, by - py * wing, 0.55),
        )
    }

    private fun densify(corners: List<Pair<Double, Double>>, step: Double = 4.0): List<InkPoint> {
        val out = mutableListOf<InkPoint>()
        for (i in 0 until corners.size - 1) {
            val (ax, ay) = corners[i]
            val (bx, by) = corners[i + 1]
            val n = max(1, ceil(hypot(bx - ax, by - ay) / step).toInt())
            for (k in 0 until n) out += InkPoint(ax + (bx - ax) * k / n, ay + (by - ay) * k / n, 0.55)
        }
        val (lx, ly) = corners.last()
        out += InkPoint(lx, ly, 0.55)
        return out
    }

    private fun starCorners(cx: Double, cy: Double, rx: Double, ry: Double) = (0..10).map { i ->
        val t = -PI / 2 + i * PI / 5
        val k = if (i % 2 == 0) 1.0 else 0.42
        Pair(cx + rx * k * cos(t), cy + ry * k * sin(t))
    }

    /** Lines snap to 45 degree steps, box shapes become square. */
    fun constrainShapeEnd(shape: String, ax: Double, ay: Double, bx: Double, by: Double): Pair<Double, Double> {
        val dx = bx - ax
        val dy = by - ay
        if (shape in LINE_SHAPES) {
            val len = hypot(dx, dy)
            val angle = round(atan2(dy, dx) / (PI / 4)) * (PI / 4)
            return Pair(ax + len * cos(angle), ay + len * sin(angle))
        }
        val side = max(abs(dx), abs(dy))
        return Pair(ax + (if (dx == 0.0) 1.0 else sign(dx)) * side, ay + (if (dy == 0.0) 1.0 else sign(dy)) * side)
    }

    /** Drawing annotation from a drag (`shapeDrawingFromDrag`). */
    fun shapeFromDrag(shape: String, page: Int, color: String, stroke: Double, ax: Double, ay: Double, bx: Double, by: Double): Annotation {
        val kind = if (shape in SHAPE_KINDS) shape else "arrow"
        val minX = min(ax, bx)
        val minY = min(ay, by)
        val maxX = max(ax, bx)
        val maxY = max(ay, by)
        val cx = (minX + maxX) / 2
        val cy = (minY + maxY) / 2
        val points = when (kind) {
            "ellipse" -> ellipsePoints(cx, cy, max(2.0, (maxX - minX) / 2), max(2.0, (maxY - minY) / 2))
            "line" -> densify(listOf(ax to ay, bx to by))
            "doublearrow" -> {
                val back = arrowPoints(bx, by, ax, ay)
                back.drop(2) + back[1] + arrowPoints(ax, ay, bx, by).drop(1)
            }
            "rect" -> densify(listOf(minX to minY, maxX to minY, maxX to maxY, minX to maxY, minX to minY))
            "triangle" -> densify(listOf(cx to minY, maxX to maxY, minX to maxY, cx to minY))
            "diamond" -> densify(listOf(cx to minY, maxX to cy, cx to maxY, minX to cy, cx to minY))
            "star" -> densify(starCorners(cx, cy, max(2.0, (maxX - minX) / 2), max(2.0, (maxY - minY) / 2)))
            else -> arrowPoints(ax, ay, bx, by)
        }
        val xs = points.map { it.x }
        val ys = points.map { it.y }
        return Annotation.create(
            "id" to Annotation.newId(),
            "type" to "drawing",
            "page" to page,
            "shape" to kind,
            "x" to xs.min() - stroke - 2,
            "y" to ys.min() - stroke - 2,
            "w" to xs.max() - xs.min() + stroke * 2 + 4,
            "h" to ys.max() - ys.min() + stroke * 2 + 4,
            "points" to Annotation.pointsJson(points),
            "color" to color,
            "stroke" to stroke,
        )
    }
}
