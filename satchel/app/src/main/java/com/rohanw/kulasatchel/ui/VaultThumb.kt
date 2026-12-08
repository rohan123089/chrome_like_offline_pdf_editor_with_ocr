package com.rohanw.kulasatchel.ui

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import android.net.Uri
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.Mic
import androidx.compose.material.icons.outlined.PictureAsPdf
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.rohanw.kulasatchel.SatchelViewModel
import com.rohanw.kulasatchel.ui.theme.Paper

/** Decode a downsampled bitmap and rotate it upright using EXIF (BitmapFactory ignores orientation). */
internal fun decodeUpright(ctx: Context, uri: Uri, maxPx: Int = 1280): Bitmap? = runCatching {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    ctx.contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
    var sample = 1
    while (bounds.outWidth / (sample * 2) >= maxPx || bounds.outHeight / (sample * 2) >= maxPx) sample *= 2
    val raw = ctx.contentResolver.openInputStream(uri)?.use {
        BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sample })
    } ?: return@runCatching null
    val orientation = ctx.contentResolver.openInputStream(uri)?.use {
        ExifInterface(it).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)
    } ?: ExifInterface.ORIENTATION_NORMAL
    val m = Matrix()
    when (orientation) {
        ExifInterface.ORIENTATION_ROTATE_90 -> m.postRotate(90f)
        ExifInterface.ORIENTATION_ROTATE_180 -> m.postRotate(180f)
        ExifInterface.ORIENTATION_ROTATE_270 -> m.postRotate(270f)
        ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> m.postScale(-1f, 1f)
        ExifInterface.ORIENTATION_FLIP_VERTICAL -> m.postScale(1f, -1f)
        ExifInterface.ORIENTATION_TRANSPOSE -> { m.postRotate(90f); m.postScale(-1f, 1f) }
        ExifInterface.ORIENTATION_TRANSVERSE -> { m.postRotate(270f); m.postScale(-1f, 1f) }
        else -> return@runCatching raw
    }
    Bitmap.createBitmap(raw, 0, 0, raw.width, raw.height, m, true)
}.getOrNull()

/**
 * Wall photo: the picture IS the card — full width, no padding, upright, kept small by
 * clamping the aspect ratio (tall shots are cropped rather than stretching the wall).
 */
@Composable
fun VaultPhoto(rel: String, vm: SatchelViewModel, modifier: Modifier = Modifier) {
    val ctx = LocalContext.current
    val bitmap = remember(rel, vm.vault.treeUri) {
        vm.vault.uriFor(rel)?.let { decodeUpright(ctx, it, 960) }
    }
    if (bitmap == null) {
        Box(modifier.fillMaxWidth().height(72.dp).background(Paper.colors.surface), contentAlignment = Alignment.Center) {
            Text("No preview", style = MaterialTheme.typography.labelMedium, color = Paper.colors.muted)
        }
        return
    }
    val ratio = (bitmap.width.toFloat() / bitmap.height.toFloat()).coerceIn(0.9f, 2.0f)
    Image(
        bitmap = bitmap.asImageBitmap(),
        contentDescription = null,
        modifier = modifier.fillMaxWidth().aspectRatio(ratio),
        contentScale = ContentScale.Crop,
    )
}

@Composable
fun VaultImage(
    rel: String,
    vm: SatchelViewModel,
    modifier: Modifier = Modifier,
    height: Dp = 96.dp,
) {
    val ctx = LocalContext.current
    val bitmap = remember(rel, vm.vault.treeUri) {
        vm.vault.uriFor(rel)?.let { decodeUpright(ctx, it) }
    }
    Box(
        modifier
            .fillMaxWidth()
            .height(height)
            .clip(RoundedCornerShape(6.dp))
            .background(Paper.colors.surface),
        contentAlignment = Alignment.Center,
    ) {
        if (bitmap != null) {
            Image(
                bitmap = bitmap.asImageBitmap(),
                contentDescription = null,
                modifier = Modifier.fillMaxSize(),
                contentScale = ContentScale.Crop,
            )
        } else {
            Text("No preview", style = MaterialTheme.typography.labelMedium, color = Paper.colors.muted)
        }
    }
}

@Composable
fun FileKindBanner(kind: String, title: String, meta: String, modifier: Modifier = Modifier) {
    val icon = when (kind) {
        "voice" -> Icons.Outlined.Mic
        "file" -> if (title.endsWith(".pdf", true) || meta.contains("pdf", true)) Icons.Outlined.PictureAsPdf
        else Icons.Outlined.Description
        else -> Icons.Outlined.Description
    }
    Box(
        modifier
            .fillMaxWidth()
            .height(72.dp)
            .clip(RoundedCornerShape(6.dp))
            .background(Paper.colors.surface),
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, contentDescription = null, tint = Paper.colors.accent)
    }
}

@Composable
fun UriThumb(uri: Uri?, modifier: Modifier = Modifier, height: Dp = 72.dp) {
    val ctx = LocalContext.current
    val bitmap = remember(uri) {
        if (uri == null) null else decodeUpright(ctx, uri)
    }
    Box(
        modifier
            .fillMaxWidth()
            .height(height)
            .clip(RoundedCornerShape(6.dp))
            .background(Paper.colors.surface),
        contentAlignment = Alignment.Center,
    ) {
        if (bitmap != null) {
            Image(
                bitmap = bitmap.asImageBitmap(),
                contentDescription = null,
                modifier = Modifier.fillMaxSize(),
                contentScale = ContentScale.Crop,
            )
        }
    }
}
