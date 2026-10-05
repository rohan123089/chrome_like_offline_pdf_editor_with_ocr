package com.rohanw.pdfeditor.editor

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.Base64
import java.io.ByteArrayOutputStream
import kotlin.math.max

object ImageData {
    class Encoded(val dataUrl: String, val width: Int, val height: Int)

    /** Decodes, downsizes to at most [maxSide] pixels, and re-encodes as PNG (alpha) or JPEG. */
    fun toDataUrl(bytes: ByteArray, keepAlpha: Boolean, maxSide: Int = 2000): Encoded {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        require(bounds.outWidth > 0 && bounds.outHeight > 0) { "not an image" }
        var sample = 1
        while (max(bounds.outWidth, bounds.outHeight) / (sample * 2) >= maxSide) sample *= 2
        val decoded = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample })
            ?: error("decode failed")
        val longest = max(decoded.width, decoded.height)
        val bmp = if (longest > maxSide) {
            val f = maxSide.toFloat() / longest
            Bitmap.createScaledBitmap(decoded, (decoded.width * f).toInt().coerceAtLeast(1), (decoded.height * f).toInt().coerceAtLeast(1), true)
                .also { if (it !== decoded) decoded.recycle() }
        } else decoded
        val out = ByteArrayOutputStream()
        val png = keepAlpha && bmp.hasAlpha()
        bmp.compress(if (png) Bitmap.CompressFormat.PNG else Bitmap.CompressFormat.JPEG, if (png) 100 else 88, out)
        val w = bmp.width
        val h = bmp.height
        bmp.recycle()
        val mime = if (png) "image/png" else "image/jpeg"
        return Encoded("data:$mime;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP), w, h)
    }
}
