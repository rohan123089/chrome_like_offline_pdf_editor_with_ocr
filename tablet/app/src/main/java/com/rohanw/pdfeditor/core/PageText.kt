package com.rohanw.pdfeditor.core

import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/**
 * The text of one page with a box per character, in view space (page points, rotation applied,
 * y down). Characters without a box (generated spaces, line breaks) have NaN coordinates.
 */
class PageText(val text: String, private val boxes: FloatArray) {
    val length: Int get() = text.length
    val isEmpty: Boolean get() = text.isBlank()

    fun hasBox(i: Int) = i in 0 until length && !boxes[i * 4].isNaN()
    fun x1(i: Int) = boxes[i * 4].toDouble()
    fun y1(i: Int) = boxes[i * 4 + 1].toDouble()
    fun x2(i: Int) = boxes[i * 4 + 2].toDouble()
    fun y2(i: Int) = boxes[i * 4 + 3].toDouble()

    /** Character under the point, or the closest one within [slop] points; -1 when none. */
    fun indexAt(x: Double, y: Double, slop: Double = 6.0): Int {
        var best = -1
        var bestDist = Double.MAX_VALUE
        for (i in 0 until length) {
            if (!hasBox(i) || text[i].isWhitespace()) continue
            val dx = if (x < x1(i)) x1(i) - x else if (x > x2(i)) x - x2(i) else 0.0
            val dy = if (y < y1(i)) y1(i) - y else if (y > y2(i)) y - y2(i) else 0.0
            if (dx == 0.0 && dy == 0.0) return i
            // Vertical distance counts more, so a point between lines picks the line it is on.
            val d = dx + dy * 2.5
            if (d < bestDist) {
                bestDist = d
                best = i
            }
        }
        return if (bestDist <= slop) best else -1
    }

    /** One rectangle per visual line covering characters [from, to] inclusive. */
    fun lineRects(from: Int, to: Int): List<Box> {
        val a = max(0, min(from, to))
        val b = min(length - 1, max(from, to))
        val out = ArrayList<Box>()
        var cur: DoubleArray? = null
        for (i in a..b) {
            if (!hasBox(i)) continue
            val c = cur
            val h = y2(i) - y1(i)
            val sameLine = c != null && run {
                val mid = (y1(i) + y2(i)) / 2
                mid >= c[1] - h * 0.2 && mid <= c[3] + h * 0.2 && x1(i) >= c[0] - h && x1(i) <= c[2] + h * 3
            }
            if (sameLine) {
                c!![0] = min(c[0], x1(i)); c[1] = min(c[1], y1(i))
                c[2] = max(c[2], x2(i)); c[3] = max(c[3], y2(i))
            } else {
                if (c != null) out += Box(c[0], c[1], c[2], c[3])
                cur = doubleArrayOf(x1(i), y1(i), x2(i), y2(i))
            }
        }
        cur?.let { out += Box(it[0], it[1], it[2], it[3]) }
        return out.filter { it.x2 - it.x1 > 0.5 && it.y2 - it.y1 > 0.5 }
    }

    fun substring(from: Int, to: Int): String {
        val a = max(0, min(from, to))
        val b = min(length, max(from, to) + 1)
        return if (a >= b) "" else text.substring(a, b).replace("\r\n", "\n").replace('\r', '\n')
    }

    /** The visual line around [index]: its first and last character indices. */
    fun lineAround(index: Int): IntRange {
        if (!hasBox(index)) return index..index
        val y = (y1(index) + y2(index)) / 2
        val h = y2(index) - y1(index)
        fun onLine(i: Int) = hasBox(i) && abs((y1(i) + y2(i)) / 2 - y) < h * 0.6
        var a = index
        while (a > 0 && text[a - 1] != '\n' && text[a - 1] != '\r' && (onLine(a - 1) || (!hasBox(a - 1) && a - 2 >= 0 && onLine(a - 2)))) a--
        var b = index
        while (b < length - 1 && text[b + 1] != '\n' && text[b + 1] != '\r' && (onLine(b + 1) || (!hasBox(b + 1) && b + 2 < length && onLine(b + 2)))) b++
        return a..b
    }

    /** Case-insensitive matches of [query], as inclusive index ranges. */
    fun find(query: String): List<IntRange> {
        val q = query.trim()
        if (q.isEmpty()) return emptyList()
        val hay = text.lowercase()
        val needle = q.lowercase()
        val out = ArrayList<IntRange>()
        var from = 0
        while (true) {
            val i = hay.indexOf(needle, from)
            if (i < 0) break
            out += i until i + needle.length
            from = i + 1
        }
        return out
    }

    companion object {
        val EMPTY = PageText("", FloatArray(0))
    }
}
