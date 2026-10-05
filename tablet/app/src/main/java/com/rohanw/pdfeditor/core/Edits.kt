package com.rohanw.pdfeditor.core

import kotlin.math.max

/** Selection, move and resize helpers for editor records (view-space page points). */
object Edits {
    /** Top-most record under the point. Ink is hit along its line, boxes anywhere inside. */
    fun hitTest(annotations: List<Annotation>, page: Int, x: Double, y: Double, slop: Double): Annotation? {
        for (i in annotations.indices.reversed()) {
            val a = annotations[i]
            if (a.page != page) continue
            val inBox = x >= a.x - slop && x <= a.x + a.w + slop && y >= a.y - slop && y <= a.y + a.h + slop
            if (!inBox) continue
            if (a.type == "drawing") {
                val r = slop + (a.stroke ?: 2.0) / 2
                if (a.points.size == 1 || InkMath.polylineNear(a.points, x, y, r)) return a
                continue
            }
            return a
        }
        return null
    }

    fun move(a: Annotation, dx: Double, dy: Double): Annotation {
        val moved = a.with("x" to a.x + dx, "y" to a.y + dy)
        if (a.points.isEmpty()) return moved
        return moved.withPoints(a.points.map { InkPoint(it.x + dx, it.y + dy, it.p) })
    }

    /**
     * Resizes to a new box anchored at the top-left. Ink points scale with it; text keeps its font
     * size so a text box just reflows. Images and signatures keep their aspect ratio.
     */
    fun resize(a: Annotation, newW: Double, newH: Double): Annotation {
        val minSize = 6.0
        var w = max(minSize, newW)
        var h = max(minSize, newH)
        if ((a.type == "image" || a.type == "signature") && a.w > 0 && a.h > 0) {
            val ratio = a.w / a.h
            if (w / h > ratio) w = h * ratio else h = w / ratio
        }
        val resized = a.with("w" to w, "h" to h)
        if (a.points.isEmpty() || a.w <= 0 || a.h <= 0) return resized
        val sx = w / a.w
        val sy = h / a.h
        return resized.withPoints(a.points.map { InkPoint(a.x + (it.x - a.x) * sx, a.y + (it.y - a.y) * sy, it.p) })
    }

    fun duplicate(a: Annotation, offset: Double = 12.0): Annotation =
        move(a, offset, offset).with("id" to Annotation.newId())

    /** Records whose box intersects the rectangle; used by lasso-style multi select. */
    fun inRect(annotations: List<Annotation>, page: Int, r: Box): List<Annotation> =
        annotations.filter { a ->
            a.page == page && a.x < r.x2 && a.x + a.w > r.x1 && a.y < r.y2 && a.y + a.h > r.y1
        }

    fun boundsOf(list: List<Annotation>): Box? {
        if (list.isEmpty()) return null
        return Box(list.minOf { it.x }, list.minOf { it.y }, list.maxOf { it.x + it.w }, list.maxOf { it.y + it.h })
    }

    fun recolorable(a: Annotation) = a.type in setOf("drawing", "text", "note", "changetext", "highlight", "sticker", "watermark")
    fun isTextual(a: Annotation) = a.type in setOf("text", "note", "changetext", "formtext")
}
