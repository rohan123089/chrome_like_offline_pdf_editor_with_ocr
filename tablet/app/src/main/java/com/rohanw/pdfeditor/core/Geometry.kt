package com.rohanw.pdfeditor.core

import kotlin.math.max
import kotlin.math.min

/**
 * Port of the geometry in js/core/annotPdf.js. Editor records live in "view space": page points
 * at scale 1 with the page's effective rotation applied, y down (the pdf.js viewport convention).
 */

/** Affine matrix [a b c d e f], same layout and multiplication order as the web code. */
@JvmInline
value class Mat(val v: DoubleArray) {
    operator fun get(i: Int) = v[i]

    fun apply(x: Double, y: Double): Pair<Double, Double> =
        Pair(v[0] * x + v[2] * y + v[4], v[1] * x + v[3] * y + v[5])

    fun invert(): Mat {
        val (a, b, c, d, e, f) = v.toList()
        val det = a * d - b * c
        return Mat(doubleArrayOf(d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det))
    }

    /** First this, then [m2]. */
    fun then(m2: Mat): Mat {
        val m1 = v
        return Mat(
            doubleArrayOf(
                m1[0] * m2[0] + m1[1] * m2[2],
                m1[0] * m2[1] + m1[1] * m2[3],
                m1[2] * m2[0] + m1[3] * m2[2],
                m1[2] * m2[1] + m1[3] * m2[3],
                m1[4] * m2[0] + m1[5] * m2[2] + m2[4],
                m1[4] * m2[1] + m1[5] * m2[3] + m2[5],
            ),
        )
    }

    companion object {
        fun of(vararg x: Double) = Mat(doubleArrayOf(*x))
    }
}

private operator fun <T> List<T>.component6(): T = this[5]

fun normRotation(deg: Number): Int {
    val r = ((Math.round(deg.toDouble() / 90.0) * 90) % 360 + 360) % 360
    return r.toInt()
}

/** [x1, y1, x2, y2] in PDF user space. */
data class Box(val x1: Double, val y1: Double, val x2: Double, val y2: Double) {
    val width get() = x2 - x1
    val height get() = y2 - y1
}

/** Intersection of CropBox and MediaBox (pdf.js `page.view`). */
fun pageViewBox(media: Box, crop: Box?): Box {
    val c = crop ?: return media
    val x1 = max(min(media.x1, media.x2), min(c.x1, c.x2))
    val y1 = max(min(media.y1, media.y2), min(c.y1, c.y2))
    val x2 = min(max(media.x1, media.x2), max(c.x1, c.x2))
    val y2 = min(max(media.y1, media.y2), max(c.y1, c.y2))
    if (x2 - x1 < 1 || y2 - y1 < 1) return media
    return Box(x1, y1, x2, y2)
}

/** pdf.js PageViewport transform at scale 1 (PDF user space to view space). */
fun viewTransform(viewBox: Box, rotation: Int): Mat {
    val (x1, y1, x2, y2) = viewBox
    return when (normRotation(rotation)) {
        90 -> Mat.of(0.0, 1.0, 1.0, 0.0, -y1, -x1)
        180 -> Mat.of(-1.0, 0.0, 0.0, 1.0, x2, -y1)
        270 -> Mat.of(0.0, -1.0, -1.0, 0.0, y2, x2)
        else -> Mat.of(1.0, 0.0, 0.0, -1.0, -x1, y2)
    }
}

class PageGeometry(val viewBox: Box, pageRotation: Int, viewRotation: Int = 0) {
    val rotation = normRotation(pageRotation + viewRotation)
    val toView = viewTransform(viewBox, rotation)
    val toPdf = toView.invert()
    private val swap = rotation == 90 || rotation == 270
    val viewWidth = if (swap) viewBox.height else viewBox.width
    val viewHeight = if (swap) viewBox.width else viewBox.height

    /** Box-local (u right, v up, view-aligned) to PDF. */
    fun boxMatrix(x: Double, y: Double, bw: Double, bh: Double): Mat =
        Mat.of(1.0, 0.0, 0.0, -1.0, x, y + bh).then(toPdf)

    fun pdfPoint(vx: Double, vy: Double) = toPdf.apply(vx, vy)
}

fun bboxOf(points: List<Pair<Double, Double>>): Box {
    var x1 = Double.POSITIVE_INFINITY
    var y1 = Double.POSITIVE_INFINITY
    var x2 = Double.NEGATIVE_INFINITY
    var y2 = Double.NEGATIVE_INFINITY
    for ((x, y) in points) {
        x1 = min(x1, x); y1 = min(y1, y); x2 = max(x2, x); y2 = max(y2, y)
    }
    return Box(x1, y1, x2, y2)
}

/** Number formatting for content streams: 3 decimals, no "-0". */
fun pdfNum(v: Double): String {
    if (!v.isFinite()) return "0"
    val r = Math.round(v * 1000) / 1000.0
    if (r == 0.0) return "0"
    return if (r == r.toLong().toDouble()) r.toLong().toString() else r.toString()
}
