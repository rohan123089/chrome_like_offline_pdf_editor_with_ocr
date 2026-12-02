package com.rohanw.pdfeditor.ink

import android.graphics.RectF
import java.util.concurrent.ConcurrentHashMap

/** Where each visible page currently sits on screen, in window pixels. */
class PageRegistry {
    data class Slot(val page: Int, val left: Float, val top: Float, val width: Float, val height: Float, val scale: Float) {
        fun contains(x: Float, y: Float) = x >= left && x <= left + width && y >= top && y <= top + height
        fun toPage(x: Float, y: Float) = Pair(((x - left) / scale).toDouble(), ((y - top) / scale).toDouble())
    }

    private val slots = ConcurrentHashMap<Int, Slot>()
    /** Interactive UI over the pages (tool bar, drawers, menus). Touches here must reach Compose. */
    private val chrome = ConcurrentHashMap<Any, RectF>()

    fun put(slot: Slot) {
        slots[slot.page] = slot
    }

    fun remove(page: Int) {
        slots.remove(page)
    }

    /** Clears page slots only; chrome hit rects stay until each widget calls clearChrome. */
    fun clear() {
        slots.clear()
    }

    fun setChrome(key: Any, left: Float, top: Float, right: Float, bottom: Float) {
        chrome[key] = RectF(left, top, right, bottom)
    }

    fun clearChrome(key: Any) {
        chrome.remove(key)
    }

    fun inChrome(x: Float, y: Float): Boolean = chrome.values.any { it.contains(x, y) }

    fun at(x: Float, y: Float): Slot? = slots.values.firstOrNull { it.contains(x, y) }

    fun get(page: Int): Slot? = slots[page]

    /** The page under the point, or the nearest one vertically (for strokes that start in a gap). */
    fun nearest(x: Float, y: Float): Slot? = at(x, y) ?: slots.values.minByOrNull { s ->
        when {
            y < s.top -> s.top - y
            y > s.top + s.height -> y - (s.top + s.height)
            else -> 0f
        }
    }
}
