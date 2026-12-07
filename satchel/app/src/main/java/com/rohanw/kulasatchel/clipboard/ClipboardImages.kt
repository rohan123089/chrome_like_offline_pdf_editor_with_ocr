package com.rohanw.kulasatchel.clipboard

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import java.io.File
import java.io.FileOutputStream
import java.security.MessageDigest
/**
 * Persist clipboard / screenshot images under the app's files dir so the ring
 * can show real thumbs (not placeholders) and vault sync can copy blobs.
 */
object ClipboardImages {
    private const val DIR = "clipboard-images"
    private const val MAX_EDGE = 1920
    private const val JPEG_QUALITY = 82

    data class Saved(val id: String, val path: String, val mime: String, val hash: String, val w: Int, val h: Int)

    fun dir(ctx: Context): File = File(ctx.filesDir, DIR).also { it.mkdirs() }

    fun saveFromUri(ctx: Context, uri: Uri): Saved? {
        val bytes = runCatching {
            ctx.contentResolver.openInputStream(uri)?.use { it.readBytes() }
        }.getOrNull() ?: return null
        return saveBytes(ctx, bytes)
    }

    fun saveBytes(ctx: Context, raw: ByteArray): Saved? {
        if (raw.isEmpty()) return null
        val decoded = BitmapFactory.decodeByteArray(raw, 0, raw.size) ?: return null
        val scaled = scaleDown(decoded)
        if (scaled !== decoded) decoded.recycle()
        val hash = sha24(raw)
        val id = "img-$hash"
        val out = File(dir(ctx), "$id.jpg")
        if (!out.exists()) {
            FileOutputStream(out).use { fos ->
                if (!scaled.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, fos)) {
                    scaled.recycle()
                    return null
                }
            }
        }
        val w = scaled.width
        val h = scaled.height
        scaled.recycle()
        return Saved(id = id, path = out.absolutePath, mime = "image/jpeg", hash = hash, w = w, h = h)
    }

    fun loadBitmap(path: String, maxEdge: Int = 512): Bitmap? {
        if (path.isBlank()) return null
        val file = File(path)
        if (!file.isFile) return null
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(path, bounds)
        var sample = 1
        val edge = maxOf(bounds.outWidth, bounds.outHeight).coerceAtLeast(1)
        while (edge / sample > maxEdge) sample *= 2
        val opts = BitmapFactory.Options().apply { inSampleSize = sample }
        return BitmapFactory.decodeFile(path, opts)
    }

    private fun scaleDown(src: Bitmap): Bitmap {
        val edge = maxOf(src.width, src.height)
        if (edge <= MAX_EDGE) return src
        val scale = MAX_EDGE.toFloat() / edge
        val w = (src.width * scale).toInt().coerceAtLeast(1)
        val h = (src.height * scale).toInt().coerceAtLeast(1)
        return Bitmap.createScaledBitmap(src, w, h, true)
    }

    private fun sha24(bytes: ByteArray): String {
        val dig = MessageDigest.getInstance("SHA-256").digest(bytes)
        return dig.joinToString("") { "%02x".format(it) }.take(24)
    }

}
