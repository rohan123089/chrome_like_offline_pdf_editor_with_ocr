package com.rohanw.kulasatchel.clipboard

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.PopupMenu
import android.widget.TextView
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin

/**
 * Radial clipboard wheel centered on the Satchel orb.
 * Fan opens toward screen center; dial + inertia + snap; photo tiles are portrait.
 */
object ClipboardRing {
    private const val CREAM = 0xFFFFFDF8.toInt()
    private const val INK = 0xFF1B1712.toInt()
    private const val MUTED = 0xFF6B6256.toInt()
    private const val HAIR = 0xFFE4DBCB.toInt()
    private const val TERRA = 0xFFC2491F.toInt()
    private const val ITEM_H_DP = 78
    private const val GAP_DP = 52
    private const val CARD_GAP_X_DP = 8
    private const val FAN_HALF = 1.35f
    private const val MAX_TILT = (48f * PI / 180).toFloat()
    private const val FRICTION = 0.95f
    private const val SNAP_EPS = 0.04f
    private const val VIS_BUFFER = 2
    private const val LONG_MS = 450L

    data class Actions(
        val onPasteOrCopy: (ClipItem) -> Unit,
        val onCopyOnly: (ClipItem) -> Unit,
        val onKeepCapture: (ClipItem) -> Unit,
        val onDelete: (ClipItem) -> Unit,
    )

    /**
     * @param hubX orb center X in the returned view’s coordinates
     * @param hubY orb center Y in the returned view’s coordinates
     */
    fun build(
        ctx: Context,
        clips: List<ClipItem>,
        screenW: Int,
        screenH: Int,
        hubX: Float,
        hubY: Float,
        actions: Actions,
    ): WheelView {
        return WheelView(ctx, clips.sortedByDescending { it.t }, screenW, screenH, hubX, hubY, actions)
    }

    /** @deprecated Prefer [build] with screen + hub. Kept for any leftover callers. */
    fun build(ctx: Context, clips: List<ClipItem>, sizePx: Int, actions: Actions): View {
        val hub = sizePx / 2f
        return build(ctx, clips, sizePx, sizePx, hub, hub, actions)
    }

    @SuppressLint("ViewConstructor", "ClickableViewAccessibility")
    class WheelView(
        ctx: Context,
        private var clips: List<ClipItem>,
        private val screenW: Int,
        private val screenH: Int,
        hubX: Float,
        hubY: Float,
        private val actions: Actions,
    ) : FrameLayout(ctx) {
        private val density = resources.displayMetrics.density
        private fun dp(v: Int) = (v * density).roundToInt()
        private fun dpF(v: Float) = v * density

        private var Cx = hubX
        private var Cy = hubY
        private var focusOffset = 0f
        private var R = dpF(176f)
        private var cardW = dp(178)
        private var photoW = dp(101)
        private var photoH = dp(157)
        private var dTheta = 0.8f
        private var ringR = R + dpF(12f)
        private val itemH = dp(ITEM_H_DP)
        private val gap = dp(GAP_DP)
        private val cardGapX = dpF(CARD_GAP_X_DP.toFloat())

        private var scrollIndex = 0f
        private var velocity = 0f
        private var dragging = false
        private val handler = Handler(Looper.getMainLooper())
        private val pool = ArrayDeque<CardHolder>()
        private val active = LinkedHashMap<Int, CardHolder>()
        private val touchSlop = ViewConfiguration.get(ctx).scaledTouchSlop

        private val ringPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = dpF(1.5f)
            color = INK
            alpha = 64
        }
        private val tickPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = dpF(1.2f)
            color = MUTED
            alpha = 90
        }
        private val labelPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = MUTED
            textSize = dpF(12f)
            typeface = Typeface.create("serif", Typeface.NORMAL)
            textAlign = Paint.Align.CENTER
        }

        private val tickFrame = object : Runnable {
            override fun run() {
                if (!dragging) {
                    if (abs(velocity) > SNAP_EPS) {
                        scrollIndex = clampIndex(scrollIndex + velocity)
                        velocity *= FRICTION
                        if (abs(velocity) <= SNAP_EPS) {
                            velocity = 0f
                            scrollIndex = nearestSnap(scrollIndex).toFloat()
                        }
                    } else {
                        val target = nearestSnap(scrollIndex).toFloat()
                        if (scrollIndex != target) {
                            scrollIndex += (target - scrollIndex) * 0.22f
                            if (abs(target - scrollIndex) < 0.001f) scrollIndex = target
                        }
                    }
                    val max = max(0, clips.size - 1).toFloat()
                    if (scrollIndex < 0f && abs(velocity) < 0.01f) {
                        scrollIndex += (0f - scrollIndex) * 0.2f
                    }
                    if (scrollIndex > max && abs(velocity) < 0.01f) {
                        scrollIndex += (max - scrollIndex) * 0.2f
                    }
                }
                syncCards()
                invalidate()
                postOnAnimation(this)
            }
        }

        init {
            setWillNotDraw(false)
            layoutParams = LayoutParams(screenW, screenH)
            isClickable = true
            isFocusable = false
            recomputeGeometry()
            updateFocus()
            handler.post(tickFrame)
            setOnTouchListener(wheelTouch())
        }

        fun setHub(x: Float, y: Float) {
            Cx = x
            Cy = y
            updateFocus()
            syncCards()
            invalidate()
        }

        fun replaceClips(next: List<ClipItem>) {
            clips = next.sortedByDescending { it.t }
            scrollIndex = 0f
            velocity = 0f
            releaseAll()
            syncCards()
            invalidate()
        }

        override fun onDetachedFromWindow() {
            handler.removeCallbacks(tickFrame)
            super.onDetachedFromWindow()
        }

        override fun onDraw(canvas: Canvas) {
            super.onDraw(canvas)
            val start = focusOffset - FAN_HALF - 0.15f
            val end = focusOffset + FAN_HALF + 0.15f
            val steps = 48
            var prevX = Cx + ringR * cos(start)
            var prevY = Cy + ringR * sin(start)
            for (i in 1..steps) {
                val th = start + (end - start) * i / steps
                val x = Cx + ringR * cos(th)
                val y = Cy + ringR * sin(th)
                canvas.drawLine(prevX, prevY, x, y, ringPaint)
                prevX = x
                prevY = y
            }
            if (scrollIndex < 0.2f && clips.isNotEmpty()) {
                val th = focusOffset - 0.55f
                canvas.drawText(
                    "Latest",
                    Cx + (ringR + dpF(28f)) * cos(th),
                    Cy + (ringR + dpF(28f)) * sin(th),
                    labelPaint,
                )
            }
        }

        private fun recomputeGeometry() {
            val minSide = min(screenW, screenH).toFloat()
            R = max(dpF(168f), min(dpF(196f), minSide * 0.46f))
            cardW = min((screenW * 0.46f).roundToInt(), dp(178))
            photoW = min(dp(104), (screenW * 0.26f).roundToInt())
            photoH = (photoW * 1.55f).roundToInt()
            ringR = R + dpF(12f)
            val stepH = max(itemH, (photoH * 0.62f).roundToInt())
            dTheta = (stepH + gap) / R
        }

        private fun updateFocus() {
            focusOffset = atan2(screenH / 2f - Cy, screenW / 2f - Cx)
        }

        private fun clampIndex(v: Float): Float {
            val max = max(0, clips.size - 1).toFloat()
            return v.coerceIn(-0.35f, max + 0.35f)
        }

        private fun nearestSnap(v: Float): Int {
            val max = max(0, clips.size - 1)
            return v.roundToInt().coerceIn(0, max)
        }

        private fun cardSize(clip: ClipItem): Pair<Int, Int> {
            return if (clip.kind == "image" || clip.imagePlaceholder) photoW to photoH
            else cardW to itemH
        }

        private fun visibleRange(): IntRange {
            if (clips.isEmpty()) return IntRange.EMPTY
            val half = ceil(FAN_HALF / dTheta).toInt() + VIS_BUFFER
            val center = scrollIndex.roundToInt()
            return max(0, center - half)..min(clips.size - 1, center + half)
        }

        private fun syncCards() {
            val keep = HashSet<Int>()
            for (i in visibleRange()) {
                keep.add(i)
                val clip = clips[i]
                val holder = active.getOrPut(i) {
                    acquire().also { fill(it, clip, i) }
                }
                pose(holder, i)
            }
            val drop = active.keys.filter { it !in keep }
            for (i in drop) {
                active.remove(i)?.let { release(it) }
            }
        }

        private fun pose(holder: CardHolder, i: Int) {
            val clip = clips[i]
            val (w, h) = cardSize(clip)
            val theta = (i - scrollIndex) * dTheta
            val th = theta + focusOffset
            val x = Cx + R * cos(th)
            val y = Cy + R * sin(th)
            val ax = x + cardGapX * cos(th)
            val ay = y + cardGapX * sin(th)
            val tilt = theta.coerceIn(-MAX_TILT, MAX_TILT)
            val slots = min(3f, abs(i - scrollIndex))
            val scale = 1f - (1f - 0.88f) * (slots / 3f)
            val opacity = 1f - (1f - 0.4f) * (slots / 3f)
            val focused = abs(i - scrollIndex) < 0.5f

            val tx = ax - w
            val ty = ay - h / 2f
            holder.root.translationX = tx
            holder.root.translationY = ty
            holder.root.rotation = Math.toDegrees(tilt.toDouble()).toFloat()
            holder.root.scaleX = scale
            holder.root.scaleY = scale
            holder.root.alpha = opacity
            holder.root.z = if (focused) 8f else max(1f, 6f - abs(i - scrollIndex))
            holder.root.pivotX = w.toFloat()
            holder.root.pivotY = h / 2f
            strokeFocused(holder, focused, clip)
        }

        private fun strokeFocused(holder: CardHolder, focused: Boolean, clip: ClipItem) {
            val bg = holder.root.background as? GradientDrawable ?: return
            if (clip.kind == "image" || clip.imagePlaceholder) {
                bg.setStroke(if (focused) dp(2) else 0, TERRA)
            } else {
                bg.setStroke(if (focused) dp(2) else dp(1), if (focused) TERRA else HAIR)
            }
        }

        private fun acquire(): CardHolder {
            pool.removeFirstOrNull()?.let { return it }
            val root = FrameLayout(context).apply {
                layoutParams = LayoutParams(cardW, itemH)
                elevation = 6f * density
            }
            val glyph = TextView(context).apply {
                setTextColor(MUTED)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            }
            val content = TextView(context).apply {
                setTextColor(INK)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
                maxLines = 3
            }
            val photo = ImageView(context).apply {
                scaleType = ImageView.ScaleType.CENTER_CROP
                visibility = GONE
            }
            val ts = TextView(context).apply {
                setTextColor(MUTED)
                typeface = Typeface.MONOSPACE
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            }
            val col = LinearLayout(context).apply {
                orientation = LinearLayout.VERTICAL
                setPadding(dp(10), dp(8), dp(10), dp(8))
                addView(glyph)
                addView(content, LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, 0, 1f))
                addView(ts)
            }
            root.addView(photo, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
            root.addView(col, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
            addView(root)
            return CardHolder(root, col, glyph, content, photo, ts)
        }

        private fun release(h: CardHolder) {
            h.root.visibility = INVISIBLE
            h.root.setOnTouchListener(null)
            pool.addLast(h)
        }

        private fun releaseAll() {
            active.values.forEach { release(it) }
            active.clear()
        }

        private fun fill(h: CardHolder, clip: ClipItem, index: Int) {
            val (w, ht) = cardSize(clip)
            h.root.layoutParams = LayoutParams(w, ht)
            h.root.visibility = VISIBLE
            val isPhoto = clip.kind == "image" || clip.imagePlaceholder
            val bg = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = dpF(16f)
                setColor(if (isPhoto) 0xFF1A1714.toInt() else CREAM)
                setStroke(dp(1), HAIR)
            }
            h.root.background = bg

            if (isPhoto) {
                h.col.visibility = GONE
                h.photo.visibility = VISIBLE
                val bmp = ClipboardImages.loadBitmap(clip.localPath)
                if (bmp != null) {
                    h.photo.setImageBitmap(bmp)
                } else {
                    h.photo.setImageDrawable(photoPreviewDrawable(index))
                }
                h.ts.visibility = VISIBLE
                // overlay timestamp on photo via a small chip view — reuse ts in a corner
                // Keep ts inside col hidden; draw time on photo with a badge TextView if needed.
                // Simpler: put ts as child overlay
                if (h.ts.parent != h.root) {
                    (h.ts.parent as? android.view.ViewGroup)?.removeView(h.ts)
                    val lp = LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT).apply {
                        gravity = Gravity.BOTTOM or Gravity.START
                        setMargins(dp(8), 0, 0, dp(8))
                    }
                    h.ts.setBackgroundColor(0x8C1B1712.toInt())
                    h.ts.setTextColor(0xFFFFF8F0.toInt())
                    h.ts.setPadding(dp(7), dp(2), dp(7), dp(2))
                    h.root.addView(h.ts, lp)
                }
            } else {
                h.photo.visibility = GONE
                h.col.visibility = VISIBLE
                if (h.ts.parent != h.col) {
                    (h.ts.parent as? android.view.ViewGroup)?.removeView(h.ts)
                    h.ts.setBackgroundColor(0)
                    h.ts.setTextColor(MUTED)
                    h.ts.setPadding(0, 0, 0, 0)
                    h.col.addView(h.ts)
                }
                val isLink = clip.text.startsWith("http://") || clip.text.startsWith("https://")
                h.glyph.text = when {
                    isLink -> "🔗"
                    else -> "¶"
                }
                h.content.typeface = if (isLink) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
                h.content.text = if (isLink) {
                    val host = runCatching { java.net.URI(clip.text).host }.getOrNull() ?: "link"
                    "$host\n${clip.text}"
                } else {
                    clip.text
                }
                h.content.maxLines = if (isLink) 3 else 3
            }
            h.ts.text = shortTs(clip.t)
            bindCardTouch(h, index)
        }

        private fun photoPreviewDrawable(seed: Int): GradientDrawable {
            // Portrait stand-in until blob bytes land — distinct per seed.
            val palettes = intArrayOf(
                0xFF7EB6D9.toInt(), 0xFFF0B27A.toInt(), 0xFF9B8EC4.toInt(),
                0xFF6EC1B0.toInt(), 0xFFE08A6B.toInt(),
            )
            return GradientDrawable(
                GradientDrawable.Orientation.TL_BR,
                intArrayOf(palettes[seed % palettes.size], 0xFFE8D5C4.toInt()),
            ).apply {
                cornerRadius = dpF(16f)
            }
        }

        private fun shortTs(t: Long): String {
            val d = System.currentTimeMillis() - t
            return when {
                d < 60_000 -> "now"
                d < 3_600_000 -> "${d / 60_000}m"
                d < 86_400_000 -> "${d / 3_600_000}h"
                else -> {
                    val days = d / 86_400_000
                    "${days}d"
                }
            }
        }

        private fun bindCardTouch(h: CardHolder, index: Int) {
            var downX = 0f
            var downY = 0f
            var lastY = 0f
            var moved = false
            var longFired = false
            var longRunnable: Runnable? = null
            h.root.setOnTouchListener { v, e ->
                when (e.actionMasked) {
                    MotionEvent.ACTION_DOWN -> {
                        moved = false
                        longFired = false
                        downX = e.rawX
                        downY = e.rawY
                        lastY = e.rawY
                        dragging = true
                        velocity = 0f
                        longRunnable = Runnable {
                            longFired = true
                            val clip = clips.getOrNull(index) ?: return@Runnable
                            showMenu(v, clip)
                        }
                        handler.postDelayed(longRunnable!!, LONG_MS)
                        true
                    }
                    MotionEvent.ACTION_MOVE -> {
                        val dy = e.rawY - lastY
                        val total = e.rawY - downY
                        if (abs(e.rawX - downX) > touchSlop || abs(total) > touchSlop) {
                            moved = true
                            longRunnable?.let { handler.removeCallbacks(it) }
                        }
                        val dIndex = dy / (itemH + gap)
                        scrollIndex = clampIndex(scrollIndex + dIndex)
                        velocity = dIndex
                        lastY = e.rawY
                        true
                    }
                    MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                        longRunnable?.let { handler.removeCallbacks(it) }
                        dragging = false
                        if (!longFired && !moved) {
                            clips.getOrNull(index)?.let { actions.onPasteOrCopy(it) }
                            v.animate().scaleX(0.97f).scaleY(0.97f).setDuration(80)
                                .withEndAction {
                                    v.animate().scaleX(1f).scaleY(1f).setDuration(100).start()
                                }.start()
                        }
                        true
                    }
                    else -> false
                }
            }
        }

        private fun wheelTouch(): OnTouchListener {
            var lastY = 0f
            var downY = 0f
            var downT = 0L
            return OnTouchListener { _, e ->
                when (e.actionMasked) {
                    MotionEvent.ACTION_DOWN -> {
                        dragging = true
                        velocity = 0f
                        lastY = e.rawY
                        downY = e.rawY
                        downT = SystemClock.uptimeMillis()
                        true
                    }
                    MotionEvent.ACTION_MOVE -> {
                        val dy = e.rawY - lastY
                        val dIndex = dy / (itemH + gap)
                        scrollIndex = clampIndex(scrollIndex + dIndex)
                        velocity = dIndex
                        lastY = e.rawY
                        true
                    }
                    MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                        dragging = false
                        val dt = (SystemClock.uptimeMillis() - downT).coerceAtLeast(1)
                        // light flick boost
                        val flick = (e.rawY - downY) / dt
                        if (abs(flick) > 0.4f) velocity = (flick * 8f).coerceIn(-1.2f, 1.2f)
                        true
                    }
                    else -> false
                }
            }
        }

        private fun showMenu(anchor: View, clip: ClipItem) {
            PopupMenu(context, anchor).apply {
                menu.add(0, 1, 0, "Copy only")
                menu.add(0, 2, 1, "Keep in Capture")
                menu.add(0, 3, 2, "Delete")
                setOnMenuItemClickListener { item ->
                    when (item.itemId) {
                        1 -> actions.onCopyOnly(clip)
                        2 -> actions.onKeepCapture(clip)
                        3 -> actions.onDelete(clip)
                    }
                    true
                }
                show()
            }
        }

        private data class CardHolder(
            val root: FrameLayout,
            val col: LinearLayout,
            val glyph: TextView,
            val content: TextView,
            val photo: ImageView,
            val ts: TextView,
        )
    }
}
