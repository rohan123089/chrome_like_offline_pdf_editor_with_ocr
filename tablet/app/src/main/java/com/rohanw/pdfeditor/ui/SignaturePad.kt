package com.rohanw.pdfeditor.ui

import android.graphics.Bitmap
import android.graphics.Paint
import android.util.Base64
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import java.io.ByteArrayOutputStream
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min

/** Draw a signature; returns a cropped transparent PNG data URL with its pixel size. */
@Composable
fun SignaturePad(onDismiss: () -> Unit, onDone: (dataUrl: String, w: Int, h: Int) -> Unit) {
    val strokes = remember { mutableStateListOf<List<Offset>>() }
    var current by remember { mutableStateOf<List<Offset>>(emptyList()) }
    var padSize by remember { mutableStateOf(IntSize.Zero) }
    val strokeW = 5f

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Draw your signature") },
        text = {
            Column {
                Box(
                    Modifier.fillMaxWidth().height(220.dp)
                        .background(Color.White)
                        .border(1.dp, MaterialTheme.colorScheme.outline)
                        .onSizeChanged { padSize = it }
                        .pointerInput(Unit) {
                            awaitEachGesture {
                                val down = awaitFirstDown()
                                var pts = listOf(down.position)
                                current = pts
                                while (true) {
                                    val ev = awaitPointerEvent()
                                    val c = ev.changes.firstOrNull { it.id == down.id } ?: break
                                    if (!c.pressed) break
                                    pts = pts + c.position
                                    current = pts
                                    c.consume()
                                }
                                strokes += pts
                                current = emptyList()
                            }
                        },
                ) {
                    Canvas(Modifier.matchParentSizeCompat()) {
                        (strokes + listOf(current)).forEach { s ->
                            if (s.isEmpty()) return@forEach
                            val path = Path().apply {
                                moveTo(s[0].x, s[0].y)
                                if (s.size == 1) lineTo(s[0].x + 0.1f, s[0].y)
                                s.drop(1).forEach { lineTo(it.x, it.y) }
                            }
                            drawPath(path, Color(0xFF111827), style = Stroke(strokeW, cap = StrokeCap.Round, join = StrokeJoin.Round))
                        }
                    }
                }
                Text(
                    "Saved on this tablet for reuse.",
                    style = MaterialTheme.typography.bodySmall,
                    modifier = Modifier.padding(top = 8.dp),
                )
            }
        },
        confirmButton = {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                TextButton(onClick = { strokes.clear() }) { Text("Clear") }
                TextButton(enabled = strokes.isNotEmpty(), onClick = {
                    val png = renderSignature(strokes, strokeW, padSize) ?: return@TextButton
                    onDone(png.first, png.second, png.third)
                }) { Text("Use") }
            }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

private fun Modifier.matchParentSizeCompat() = this.then(Modifier.fillMaxWidth().height(220.dp))

private fun renderSignature(strokes: List<List<Offset>>, strokeW: Float, size: IntSize): Triple<String, Int, Int>? {
    val all = strokes.flatten()
    if (all.isEmpty() || size.width <= 0) return null
    val pad = strokeW * 2
    val minX = max(0f, all.minOf { it.x } - pad)
    val minY = max(0f, all.minOf { it.y } - pad)
    val maxX = min(size.width.toFloat(), all.maxOf { it.x } + pad)
    val maxY = min(size.height.toFloat(), all.maxOf { it.y } + pad)
    val w = max(1, ceil(maxX - minX).toInt())
    val h = max(1, ceil(maxY - minY).toInt())
    val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
    val canvas = android.graphics.Canvas(bmp)
    val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = android.graphics.Color.rgb(17, 24, 39)
        style = Paint.Style.STROKE
        strokeWidth = strokeW
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
    }
    strokes.forEach { s ->
        val path = android.graphics.Path()
        path.moveTo(s[0].x - minX, s[0].y - minY)
        if (s.size == 1) path.lineTo(s[0].x - minX + 0.1f, s[0].y - minY)
        s.drop(1).forEach { path.lineTo(it.x - minX, it.y - minY) }
        canvas.drawPath(path, paint)
    }
    val out = ByteArrayOutputStream()
    bmp.compress(Bitmap.CompressFormat.PNG, 100, out)
    bmp.recycle()
    return Triple("data:image/png;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP), w, h)
}
