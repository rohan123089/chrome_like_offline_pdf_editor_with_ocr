package com.rohanw.pdfeditor.ink

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.view.View

/** Shows where a hovering pen will land: the eraser's ring, or a dot in the pen's colour and size. */
class HoverOverlay(context: Context) : View(context) {
    private enum class Kind { None, Ring, Dot }

    private var kind = Kind.None
    private var cx = 0f
    private var cy = 0f
    private var radius = 0f
    private val loc = IntArray(2)
    private val density = resources.displayMetrics.density

    private val ringOuter = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 2.5f * density
        color = Color.argb(0xb0, 0xff, 0xff, 0xff)
    }
    private val ringInner = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 1.2f * density
        color = Color.argb(0xd0, 0x37, 0x41, 0x51)
    }
    private val dot = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val dotEdge = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 1f * density
        color = Color.argb(0x90, 0xff, 0xff, 0xff)
    }

    init {
        isClickable = false
        isFocusable = false
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    }

    /** [x]/[y] are window pixels, the same space as touch events reaching the activity. */
    fun showRing(x: Float, y: Float, r: Float) = show(Kind.Ring, x, y, r)

    fun showDot(x: Float, y: Float, r: Float, argb: Int) {
        dot.color = argb
        show(Kind.Dot, x, y, r)
    }

    fun hide() {
        if (kind == Kind.None) return
        kind = Kind.None
        invalidate()
    }

    private fun show(k: Kind, x: Float, y: Float, r: Float) {
        getLocationInWindow(loc)
        kind = k
        cx = x - loc[0]
        cy = y - loc[1]
        radius = r
        invalidate()
    }

    override fun onDraw(canvas: Canvas) {
        when (kind) {
            Kind.None -> Unit
            Kind.Ring -> {
                val r = maxOf(radius, 3f * density)
                canvas.drawCircle(cx, cy, r, ringOuter)
                canvas.drawCircle(cx, cy, r, ringInner)
            }
            Kind.Dot -> {
                val r = radius.coerceIn(1.5f * density, 24f * density)
                canvas.drawCircle(cx, cy, r, dot)
                canvas.drawCircle(cx, cy, r + 0.5f * density, dotEdge)
            }
        }
    }
}
