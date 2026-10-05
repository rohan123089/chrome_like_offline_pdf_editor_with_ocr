package com.rohanw.pdfeditor.ui

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Paint
import android.graphics.Typeface
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import android.util.Base64
import android.util.LruCache
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import com.rohanw.pdfeditor.core.Annotation
import com.rohanw.pdfeditor.core.InkMath
import com.rohanw.pdfeditor.pdf.OpeFile
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.roundToInt

/** Draws editor records on screen. Matches the appearance streams written by [OpeFile]. */
object AnnotationPainter {
    private val images = LruCache<String, Bitmap>(24)

    fun color(css: String?, fallback: DoubleArray, alpha: Float = 1f): Color {
        val c = OpeFile.parseColor(css, fallback)
        return Color(c[0].toFloat(), c[1].toFloat(), c[2].toFloat(), alpha)
    }

    fun DrawScope.drawAnnotation(ann: Annotation, scale: Float, revealed: Boolean = false, hideText: Boolean = false) {
        val s = scale
        val x = (ann.x * s).toFloat()
        val y = (ann.y * s).toFloat()
        val w = (ann.w * s).toFloat()
        val h = (ann.h * s).toFloat()
        when (ann.type) {
            "drawing" -> drawInk(ann, s)
            "highlight" -> drawRect(
                color(ann.color, doubleArrayOf(1.0, 0.92, 0.0), (ann.opacity ?: 0.35).toFloat()),
                Offset(x, y), Size(w, h), blendMode = BlendMode.Multiply,
            )
            "text", "note", "changetext" -> {
                if (ann.type == "note") drawRect(Color(1f, 0.97f, 0.55f), Offset(x, y), Size(w, h))
                if (ann.type == "changetext") drawRect(color(ann.str("coverColor") ?: "#ffffff", doubleArrayOf(1.0, 1.0, 1.0)), Offset(x, y), Size(w, h))
                if (!hideText) drawTextBox(ann, s, if (ann.type == "changetext") 1.0 else 4.0)
            }
            "sticker" -> if (!revealed) {
                drawRect(color(ann.color, doubleArrayOf(0.78, 0.44, 0.22)), Offset(x, y), Size(w, h))
            } else {
                drawRect(color(ann.color, doubleArrayOf(0.78, 0.44, 0.22)), Offset(x, y), Size(w, h), style = Stroke(2f))
            }
            "redact" -> drawRect(color(ann.color, doubleArrayOf(0.0, 0.0, 0.0)), Offset(x, y), Size(w, h))
            "image", "signature" -> bitmapFor(ann)?.let { bmp ->
                drawImage(
                    bmp.asImageBitmap(),
                    srcOffset = IntOffset.Zero, srcSize = IntSize(bmp.width, bmp.height),
                    dstOffset = IntOffset(x.roundToInt(), y.roundToInt()), dstSize = IntSize(w.roundToInt().coerceAtLeast(1), h.roundToInt().coerceAtLeast(1)),
                )
            }
            "watermark" -> drawWatermark(ann, s, x, y, w, h)
            "formtext", "sigfield" -> {
                val sig = ann.type == "sigfield"
                drawRect(if (sig) Color(0.95f, 0.97f, 1f) else Color(0.93f, 0.96f, 1f), Offset(x, y), Size(w, h))
                drawRect(Color(0.15f, 0.39f, 0.92f), Offset(x, y), Size(w, h), style = Stroke(if (sig) 1.5f * s else s))
                val label = if (sig) ann.str("label") ?: "Sign here" else ann.text.orEmpty()
                if (label.isNotEmpty()) drawLabel(label, (ann.fontSize ?: if (sig) 11.0 else 13.0) * s, x + 3 * s, y, h, if (sig) Color(0.15f, 0.35f, 0.85f) else Color(0.07f, 0.09f, 0.16f))
            }
            "formcheck" -> {
                val side = minOf(w, h)
                val oy = y + (h - side) / 2
                drawRect(Color.White, Offset(x, oy), Size(side, side))
                drawRect(Color(0.15f, 0.39f, 0.92f), Offset(x, oy), Size(side, side), style = Stroke(1.5f * s))
                if (ann.bool("checked") == true) {
                    val p = Path().apply {
                        moveTo(x + side * 0.22f, oy + side * 0.5f)
                        lineTo(x + side * 0.42f, oy + side * 0.72f)
                        lineTo(x + side * 0.78f, oy + side * 0.26f)
                    }
                    drawPath(p, Color(0.15f, 0.39f, 0.92f), style = Stroke(2f * s, cap = StrokeCap.Round, join = StrokeJoin.Round))
                }
            }
        }
    }

    private fun DrawScope.drawInk(ann: Annotation, s: Float) {
        val pts = ann.points
        if (pts.isEmpty()) return
        val hl = ann.highlighter
        val base = ann.stroke?.takeIf { it != 0.0 } ?: if (hl) 14.0 else 3.0
        val opacity = (ann.opacity ?: if (hl) 0.38 else 1.0).toFloat()
        val col = color(ann.color, if (hl) doubleArrayOf(1.0, 0.92, 0.0) else doubleArrayOf(0.06, 0.09, 0.16), opacity)
        if (hl) {
            val path = Path().apply {
                moveTo((pts[0].x * s).toFloat(), (pts[0].y * s).toFloat())
                if (pts.size == 1) lineTo((pts[0].x * s).toFloat() + 0.01f, (pts[0].y * s).toFloat())
                for (i in 1 until pts.size) lineTo((pts[i].x * s).toFloat(), (pts[i].y * s).toFloat())
            }
            drawPath(path, col, style = Stroke((base * s).toFloat(), cap = StrokeCap.Round, join = StrokeJoin.Round), blendMode = BlendMode.Multiply)
            return
        }
        if (pts.size == 1) {
            val r = max(0.5, InkMath.strokeWidthForPressure(base, pts[0].p ?: 0.5) / 2) * s
            drawCircle(col, r.toFloat(), Offset((pts[0].x * s).toFloat(), (pts[0].y * s).toFloat()))
            return
        }
        val pressured = ann.shape == null && pts.any { it.p != null && abs(it.p - 0.5) > 0.02 }
        if (pressured) {
            for (i in 1 until pts.size) {
                val a = pts[i - 1]
                val b = pts[i]
                val width = max(0.5, InkMath.strokeWidthForPressure(base, b.p ?: a.p ?: 0.5)) * s
                drawLine(col, Offset((a.x * s).toFloat(), (a.y * s).toFloat()), Offset((b.x * s).toFloat(), (b.y * s).toFloat()), width.toFloat(), StrokeCap.Round)
            }
        } else {
            val path = Path().apply {
                moveTo((pts[0].x * s).toFloat(), (pts[0].y * s).toFloat())
                for (i in 1 until pts.size) lineTo((pts[i].x * s).toFloat(), (pts[i].y * s).toFloat())
            }
            val width = max(0.5, InkMath.strokeWidthForPressure(base, 0.5)) * s
            drawPath(path, col, style = Stroke(width.toFloat(), cap = StrokeCap.Round, join = StrokeJoin.Round))
        }
    }

    private fun DrawScope.drawTextBox(ann: Annotation, s: Float, pad: Double) {
        val text = ann.text.orEmpty()
        if (text.isEmpty()) return
        val size = max(4.0, ann.fontSize ?: 16.0)
        val paint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            textSize = (size * s).toFloat()
            color = color(ann.color, doubleArrayOf(0.07, 0.09, 0.16)).toArgb()
            typeface = Typeface.create(Typeface.SANS_SERIF, styleOf(ann))
        }
        val innerW = ((ann.w - pad * 2) * s).toInt().coerceAtLeast(1)
        val align = when (ann.str("align")) {
            "center" -> Layout.Alignment.ALIGN_CENTER
            "right" -> Layout.Alignment.ALIGN_OPPOSITE
            else -> Layout.Alignment.ALIGN_NORMAL
        }
        val layout = StaticLayout.Builder.obtain(text, 0, text.length, paint, innerW)
            .setAlignment(align)
            .setLineSpacing(0f, 1.25f / 1.17f)
            .setIncludePad(false)
            .build()
        val canvas = drawContext.canvas.nativeCanvas
        canvas.save()
        canvas.clipRect((ann.x * s).toFloat(), (ann.y * s).toFloat(), ((ann.x + ann.w) * s).toFloat(), ((ann.y + ann.h) * s).toFloat())
        canvas.translate(((ann.x + pad) * s).toFloat(), ((ann.y + pad) * s).toFloat())
        layout.draw(canvas)
        canvas.restore()
    }

    private fun styleOf(ann: Annotation): Int {
        val b = ann.bool("bold") == true
        val i = ann.bool("italic") == true
        return when {
            b && i -> Typeface.BOLD_ITALIC
            b -> Typeface.BOLD
            i -> Typeface.ITALIC
            else -> Typeface.NORMAL
        }
    }

    private fun DrawScope.drawLabel(text: String, sizePx: Double, x: Float, y: Float, h: Float, col: Color) {
        val paint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            textSize = sizePx.toFloat()
            color = col.toArgb()
        }
        drawContext.canvas.nativeCanvas.drawText(text.lineSequence().first(), x, y + h / 2 + paint.textSize * 0.35f, paint)
    }

    private fun DrawScope.drawWatermark(ann: Annotation, s: Float, x: Float, y: Float, w: Float, h: Float) {
        val size = max(6.0, ann.fontSize ?: 48.0) * s
        val paint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            textSize = size.toFloat()
            color = color(ann.color, doubleArrayOf(0.07, 0.09, 0.16), (ann.opacity ?: 0.18).toFloat()).toArgb()
            textAlign = Paint.Align.CENTER
        }
        val label = ann.text?.ifEmpty { null } ?: "WATERMARK"
        rotate((ann.num("angle") ?: -32.0).toFloat(), Offset(x + w / 2, y + h / 2)) {
            drawContext.canvas.nativeCanvas.drawText(label, x + w / 2, y + h / 2 + paint.textSize * 0.35f, paint)
        }
    }

    private fun bitmapFor(ann: Annotation): Bitmap? {
        val url = ann.str("imageDataUrl") ?: return null
        val key = ann.id + ":" + url.length
        images.get(key)?.let { return it }
        val comma = url.indexOf(',')
        if (comma < 0) return null
        val bytes = runCatching { Base64.decode(url.substring(comma + 1), Base64.DEFAULT) }.getOrNull() ?: return null
        val bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: return null
        images.put(key, bmp)
        return bmp
    }

    private fun Color.toArgb(): Int = android.graphics.Color.argb(
        (alpha * 255).roundToInt(), (red * 255).roundToInt(), (green * 255).roundToInt(), (blue * 255).roundToInt(),
    )
}
