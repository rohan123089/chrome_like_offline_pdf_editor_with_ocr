package com.rohanw.pdfeditor.ink

import android.graphics.Color
import android.os.SystemClock
import android.view.MotionEvent
import androidx.ink.authoring.InProgressStrokeId
import androidx.ink.authoring.InProgressStrokesFinishedListener
import androidx.ink.authoring.InProgressStrokesView
import androidx.ink.brush.Brush
import androidx.ink.brush.StockBrushes
import androidx.ink.strokes.Stroke
import androidx.ink.strokes.StrokeInput
import androidx.input.motionprediction.MotionEventPredictor
import com.rohanw.pdfeditor.core.InkMath
import com.rohanw.pdfeditor.core.InkPoint
import com.rohanw.pdfeditor.editor.EditorViewModel
import com.rohanw.pdfeditor.editor.Tool
import com.rohanw.pdfeditor.pdf.OpeFile
import kotlin.math.hypot
import kotlin.math.min

/**
 * Routes window touch events: pen input (and finger input when "finger draws" is on) becomes ink
 * through Jetpack Ink's front-buffered [InProgressStrokesView]; everything else goes to Compose for
 * scrolling and zooming. Mirrors js/core/stylus.js palm rejection: while a pen is down, and for a
 * short hold afterwards, finger touches are dropped.
 */
class InkController(
    private val overlay: InProgressStrokesView,
    private val vm: EditorViewModel,
    val registry: PageRegistry,
) : InProgressStrokesFinishedListener {

    private enum class Owner { None, Compose, Ink, Drop }
    private enum class Mode { Stroke, Erase, Shape, Rect, TextHighlight, Tap, Lasso, MoveSelection }

    private class StrokeMeta(val page: Int, val highlighter: Boolean)

    private var owner = Owner.None
    private var mode = Mode.Stroke
    private var activePointerId = -1
    private var activeStrokeId: InProgressStrokeId? = null
    private var palmGuardUntil = 0L
    private var shapeStart: Pair<Double, Double>? = null
    private var shapePage = 0
    private var downX = 0f
    private var downY = 0f
    private val meta = HashMap<InProgressStrokeId, StrokeMeta>()
    private val predictor = MotionEventPredictor.newInstance(overlay)
    private var lastHoverAt = 0L
    private var composeDownTime = 0L
    private var composeStartedByPen = false
    private var composePointers = 0
    private var composeOnPage = false
    private var dragLast: Pair<Double, Double>? = null

    /** Draws the eraser ring / pen dot under a hovering pen; set by the activity. */
    var hoverView: HoverOverlay? = null

    init {
        overlay.addFinishedStrokesListener(this)
        overlay.eagerInit()
    }

    private fun isPen(ev: MotionEvent, index: Int): Boolean {
        val t = ev.getToolType(index)
        return t == MotionEvent.TOOL_TYPE_STYLUS || t == MotionEvent.TOOL_TYPE_ERASER
    }

    private fun wantsEraser(ev: MotionEvent, index: Int): Boolean =
        ev.getToolType(index) == MotionEvent.TOOL_TYPE_ERASER ||
            (ev.buttonState and (MotionEvent.BUTTON_STYLUS_PRIMARY or MotionEvent.BUTTON_SECONDARY)) != 0

    /** Select and Hand leave the pen to Compose (taps, drags, text selection). */
    private fun inkToolActive() = vm.tool != Tool.Hand && vm.tool != Tool.Select

    private fun tapTool() = vm.tool == Tool.Text || vm.tool == Tool.Note || vm.tool == Tool.ChangeText

    /**
     * Returns true when the event was handled here. [passToCompose] delivers an event to the normal
     * view hierarchy (used to cancel a Compose gesture when a pen takes over mid-stream).
     */
    fun dispatch(ev: MotionEvent, passToCompose: (MotionEvent) -> Boolean): Boolean {
        val now = SystemClock.uptimeMillis()
        when (ev.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                owner = decideOwner(ev, 0, now)
                if (isPen(ev, 0)) hoverView?.hide()
                if (owner == Owner.Compose) {
                    composeDownTime = ev.downTime
                    composeStartedByPen = isPen(ev, 0)
                    composePointers = 1
                    composeOnPage = registry.at(ev.x, ev.y) != null
                }
                return when (owner) {
                    Owner.Ink -> { start(ev, 0); true }
                    Owner.Drop -> true
                    else -> passToCompose(ev)
                }
            }
            MotionEvent.ACTION_POINTER_DOWN -> {
                val idx = ev.actionIndex
                if (owner == Owner.Compose && isPen(ev, idx) && inkToolActive()) {
                    val cancel = MotionEvent.obtain(ev).apply { action = MotionEvent.ACTION_CANCEL }
                    passToCompose(cancel)
                    cancel.recycle()
                    owner = Owner.Ink
                    start(ev, idx)
                    return true
                }
                if (owner == Owner.Ink && activePointerId != -1 && !isPen(ev, idx) && !isPenPointer(ev)) {
                    // Second finger while finger-drawing: treat as an accidental mark, keep the stroke.
                    return true
                }
                return if (owner == Owner.Compose) passToCompose(ev) else true
            }
            MotionEvent.ACTION_MOVE -> {
                composePointers = ev.pointerCount
                return when (owner) {
                    Owner.Ink -> { move(ev); true }
                    Owner.Drop -> true
                    Owner.Compose -> passToCompose(ev)
                    Owner.None -> passToCompose(ev)
                }
            }
            MotionEvent.ACTION_POINTER_UP -> {
                if (owner == Owner.Ink && ev.getPointerId(ev.actionIndex) == activePointerId) {
                    end(ev, cancel = false)
                    return true
                }
                return if (owner == Owner.Compose) passToCompose(ev) else true
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                val handled = when (owner) {
                    Owner.Ink -> {
                        end(ev, cancel = ev.actionMasked == MotionEvent.ACTION_CANCEL || (ev.flags and MotionEvent.FLAG_CANCELED) != 0)
                        true
                    }
                    Owner.Drop -> true
                    else -> passToCompose(ev)
                }
                owner = Owner.None
                return handled
            }
        }
        return if (owner == Owner.Ink || owner == Owner.Drop) true else passToCompose(ev)
    }

    /**
     * Pen hover (from the activity's generic motion events). Like Samsung Notes, a pen hovering just
     * above the glass already counts as "writing", so a palm landing first is ignored, and a palm
     * that started nudging the page a moment earlier is cancelled.
     */
    fun hover(ev: MotionEvent, passToCompose: (MotionEvent) -> Boolean) {
        if (ev.pointerCount == 0 || !isPen(ev, 0)) return
        val now = SystemClock.uptimeMillis()
        when (ev.actionMasked) {
            MotionEvent.ACTION_HOVER_ENTER, MotionEvent.ACTION_HOVER_MOVE -> {
                lastHoverAt = now
                if (owner == Owner.Compose && composeOnPage && !composeStartedByPen && composePointers <= 1) {
                    val cancel = MotionEvent.obtain(composeDownTime, now, MotionEvent.ACTION_CANCEL, 0f, 0f, 0)
                    passToCompose(cancel)
                    cancel.recycle()
                    owner = Owner.Drop
                }
                showHover(ev)
            }
            MotionEvent.ACTION_HOVER_EXIT -> {
                lastHoverAt = 0L
                if (palmGuardUntil != Long.MAX_VALUE) palmGuardUntil = maxOf(palmGuardUntil, now + PALM_HOLD_MS)
                hoverView?.hide()
            }
        }
    }

    /** Hover-exit can go missing when the pen leaves sideways, so hovering also times out. */
    private fun penHovering(now: Long) = lastHoverAt != 0L && now - lastHoverAt < HOVER_TIMEOUT_MS

    private fun showHover(ev: MotionEvent) {
        val view = hoverView ?: return
        val x = ev.x
        val y = ev.y
        val slot = registry.at(x, y)
        if (slot == null) {
            view.hide()
            return
        }
        val eraser = wantsEraser(ev, 0) || vm.tool == Tool.Eraser
        when {
            eraser -> view.showRing(x, y, (vm.eraserRadius * slot.scale).toFloat())
            vm.tool == Tool.Highlighter -> view.showDot(x, y, (vm.highlighterWidth * slot.scale / 2).toFloat(), colorOf(vm.highlighterColor, 0x80))
            vm.tool == Tool.Pen || vm.tool == Tool.Shape ->
                view.showDot(x, y, maxOf(2f, (vm.penWidth * slot.scale / 2).toFloat()), colorOf(vm.penColor, 0xff))
            vm.tool == Tool.Lasso -> view.showDot(x, y, 3f, Color.argb(0xcc, 0x25, 0x63, 0xeb))
            else -> view.hide()
        }
    }

    private fun colorOf(css: String, alpha: Int): Int {
        val c = OpeFile.parseColor(css, doubleArrayOf(0.07, 0.09, 0.15))
        return Color.argb(alpha, (c[0] * 255).toInt(), (c[1] * 255).toInt(), (c[2] * 255).toInt())
    }

    private fun isPenPointer(ev: MotionEvent): Boolean {
        val i = ev.findPointerIndex(activePointerId)
        return i >= 0 && isPen(ev, i)
    }

    private fun decideOwner(ev: MotionEvent, index: Int, now: Long): Owner {
        val x = ev.getX(index)
        val y = ev.getY(index)
        // Tool bar / drawers / menus sit over the page; both stylus and finger must click them.
        if (registry.inChrome(x, y)) return Owner.Compose
        val pen = isPen(ev, index)
        val inPage = registry.at(x, y) != null
        if (pen) {
            if (wantsEraser(ev, index) && inPage) return Owner.Ink
            // Text boxes and their grips are dragged in Compose, so the pen must reach it there.
            if (tapTool() && nearTextBox(x, y)) return Owner.Compose
            if (inkToolActive() && inPage) return Owner.Ink
            return Owner.Compose
        }
        if (now < palmGuardUntil) return Owner.Drop
        // Palm rejection while the pen hovers: ignore fingers on the page, not chrome (checked above).
        if (penHovering(now) && inPage) return Owner.Drop
        // Finger taps for the text tools are handled by Compose so fingers can still scroll.
        if (vm.fingerDraws && inkToolActive() && !tapTool() && inPage) return Owner.Ink
        return Owner.Compose
    }

    /** Within reach of a text box, including the move grip that sits just above it. */
    private fun nearTextBox(x: Float, y: Float): Boolean {
        val slot = registry.at(x, y) ?: return false
        val (px, py) = slot.toPage(x, y)
        val slop = TEXT_GRIP_REACH_DP * overlay.resources.displayMetrics.density / slot.scale
        return vm.textBoxNear(slot.page, px, py, slop.toDouble())
    }

    private fun start(ev: MotionEvent, index: Int) {
        val x = ev.getX(index)
        val y = ev.getY(index)
        val slot = registry.nearest(x, y) ?: return
        activePointerId = ev.getPointerId(index)
        downX = x
        downY = y
        if (isPen(ev, index)) palmGuardUntil = Long.MAX_VALUE
        val (px, py) = slot.toPage(x, y)
        mode = when {
            wantsEraser(ev, index) || vm.tool == Tool.Eraser -> Mode.Erase
            vm.tool == Tool.Lasso && vm.selectionContains(slot.page, px, py, 6.0 / slot.scale) -> Mode.MoveSelection
            vm.tool == Tool.Lasso -> Mode.Lasso
            vm.tool == Tool.Shape -> Mode.Shape
            vm.tool.dragRect -> Mode.Rect
            tapTool() -> Mode.Tap
            vm.tool == Tool.Highlighter && vm.beginTextHighlight(slot.page, px, py) -> Mode.TextHighlight
            else -> Mode.Stroke
        }
        when (mode) {
            Mode.Erase -> {
                vm.beginEraser()
                eraseAt(x, y)
            }
            Mode.Shape, Mode.Rect -> {
                shapePage = slot.page
                shapeStart = px to py
            }
            Mode.TextHighlight -> shapePage = slot.page
            Mode.Tap -> Unit
            Mode.Lasso -> {
                shapePage = slot.page
                vm.beginLasso(slot.page, px, py)
            }
            Mode.MoveSelection -> {
                shapePage = slot.page
                dragLast = px to py
                vm.beginEditGesture()
            }
            Mode.Stroke -> {
                val highlighter = vm.tool == Tool.Highlighter
                val brush = brushFor(highlighter, slot.scale)
                predictor.record(ev)
                val id = overlay.startStroke(ev, activePointerId, brush)
                activeStrokeId = id
                meta[id] = StrokeMeta(slot.page, highlighter)
            }
        }
    }

    private fun move(ev: MotionEvent) {
        val index = ev.findPointerIndex(activePointerId)
        if (index < 0) return
        when (mode) {
            Mode.Erase -> {
                for (h in 0 until ev.historySize) eraseAt(ev.getHistoricalX(index, h), ev.getHistoricalY(index, h))
                eraseAt(ev.getX(index), ev.getY(index))
            }
            Mode.Shape, Mode.Rect -> {
                val start = shapeStart ?: return
                val slot = registry.get(shapePage) ?: return
                val (bx, by) = slot.toPage(ev.getX(index), ev.getY(index))
                if (mode == Mode.Shape) vm.previewShape(shapePage, start.first, start.second, bx, by)
                else vm.previewRect(shapePage, start.first, start.second, bx, by)
            }
            Mode.TextHighlight -> {
                val slot = registry.get(shapePage) ?: return
                val (bx, by) = slot.toPage(ev.getX(index), ev.getY(index))
                vm.previewTextHighlight(shapePage, bx, by)
            }
            Mode.Tap -> Unit
            Mode.Lasso -> {
                val slot = registry.get(shapePage) ?: return
                for (h in 0 until ev.historySize) {
                    val (hx, hy) = slot.toPage(ev.getHistoricalX(index, h), ev.getHistoricalY(index, h))
                    vm.extendLasso(hx, hy)
                }
                val (bx, by) = slot.toPage(ev.getX(index), ev.getY(index))
                vm.extendLasso(bx, by)
            }
            Mode.MoveSelection -> {
                val slot = registry.get(shapePage) ?: return
                val last = dragLast ?: return
                val (bx, by) = slot.toPage(ev.getX(index), ev.getY(index))
                vm.moveSelected(bx - last.first, by - last.second)
                dragLast = bx to by
            }
            Mode.Stroke -> {
                val id = activeStrokeId ?: return
                predictor.record(ev)
                val prediction = predictor.predict()
                try {
                    overlay.addToStroke(ev, activePointerId, id, prediction)
                } finally {
                    prediction?.recycle()
                }
            }
        }
    }

    private fun end(ev: MotionEvent, cancel: Boolean) {
        val wasPen = isPenPointer(ev)
        when (mode) {
            Mode.Erase -> Unit
            Mode.Shape -> if (cancel) vm.cancelShape() else vm.commitShape()
            Mode.Rect -> if (cancel) vm.cancelShape() else vm.commitRect()
            Mode.TextHighlight -> if (cancel) vm.cancelTextHighlight() else vm.commitTextHighlight()
            Mode.Tap -> if (!cancel) {
                val slot = registry.nearest(downX, downY)
                if (slot != null) {
                    val (px, py) = slot.toPage(downX, downY)
                    vm.tapWithTextTool(slot.page, px, py, slop = 6.0 / slot.scale)
                }
            }
            Mode.Lasso -> if (cancel) vm.cancelLasso() else vm.finishLasso()
            Mode.MoveSelection -> dragLast = null
            Mode.Stroke -> {
                val id = activeStrokeId
                if (id != null) {
                    if (cancel) {
                        overlay.cancelStroke(id, ev)
                        meta.remove(id)
                    } else {
                        overlay.finishStroke(ev, activePointerId, id)
                    }
                }
            }
        }
        activeStrokeId = null
        activePointerId = -1
        shapeStart = null
        if (wasPen) palmGuardUntil = SystemClock.uptimeMillis() + PALM_HOLD_MS
        else if (palmGuardUntil == Long.MAX_VALUE) palmGuardUntil = SystemClock.uptimeMillis() + PALM_HOLD_MS
    }

    private fun eraseAt(x: Float, y: Float) {
        val slot = registry.at(x, y) ?: return
        val (px, py) = slot.toPage(x, y)
        vm.eraseAt(slot.page, px, py, vm.eraserRadius)
    }

    private fun brushFor(highlighter: Boolean, scale: Float): Brush {
        return if (highlighter) {
            val c = OpeFile.parseColor(vm.highlighterColor, doubleArrayOf(1.0, 0.92, 0.0))
            val argb = Color.argb(0x61, (c[0] * 255).toInt(), (c[1] * 255).toInt(), (c[2] * 255).toInt())
            Brush.createWithColorIntArgb(StockBrushes.highlighter(), argb, (vm.highlighterWidth * scale).toFloat(), 0.1f)
        } else {
            val c = OpeFile.parseColor(vm.penColor, doubleArrayOf(0.07, 0.09, 0.15))
            val argb = Color.rgb((c[0] * 255).toInt(), (c[1] * 255).toInt(), (c[2] * 255).toInt())
            Brush.createWithColorIntArgb(StockBrushes.pressurePen(), argb, (vm.penWidth * 1.15 * scale).toFloat(), 0.1f)
        }
    }

    override fun onStrokesFinished(strokes: Map<InProgressStrokeId, Stroke>) {
        for ((id, stroke) in strokes) {
            val info = meta.remove(id) ?: continue
            val slot = registry.get(info.page)
            if (slot != null) {
                val points = toPagePoints(stroke, slot)
                if (points.isNotEmpty()) vm.addDrawing(info.page, points, info.highlighter)
            }
        }
        val ids = strokes.keys.toSet()
        // Remove the front-buffered copy only after Compose has drawn the committed annotation.
        overlay.postOnAnimation { overlay.postOnAnimation { overlay.removeFinishedStrokes(ids) } }
    }

    private fun toPagePoints(stroke: Stroke, slot: PageRegistry.Slot): List<InkPoint> {
        val inputs = stroke.inputs
        val out = ArrayList<InkPoint>(inputs.size)
        val tmp = StrokeInput()
        var lastX = Double.NaN
        var lastY = Double.NaN
        for (i in 0 until inputs.size) {
            inputs.populate(i, tmp)
            val (px, py) = slot.toPage(tmp.x, tmp.y)
            val pressure = if (tmp.hasPressure) InkMath.normalizePressure(tmp.pressure) else 0.5
            val tilt = if (tmp.hasTilt) InkMath.tiltWidthBoost(tmp.tiltRadians) else 0.0
            val p = min(1.0, pressure + tilt * 0.5)
            val last = i == inputs.size - 1
            if (!lastX.isNaN() && !last && hypot(px - lastX, py - lastY) < MIN_STEP_PT) continue
            out += InkPoint(px, py, p)
            lastX = px
            lastY = py
        }
        return out
    }

    companion object {
        private const val PALM_HOLD_MS = 450L
        private const val HOVER_TIMEOUT_MS = 1500L
        private const val TEXT_GRIP_REACH_DP = 40f
        private const val MIN_STEP_PT = 0.35
    }
}
