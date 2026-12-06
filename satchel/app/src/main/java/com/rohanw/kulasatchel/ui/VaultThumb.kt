package com.rohanw.kulasatchel.ui

import android.graphics.BitmapFactory
import android.net.Uri
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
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

@Composable
fun VaultImage(
    rel: String,
    vm: SatchelViewModel,
    modifier: Modifier = Modifier,
    height: Dp = 96.dp,
) {
    val ctx = LocalContext.current
    val bitmap = remember(rel, vm.vault.treeUri) {
        val uri = vm.vault.uriFor(rel) ?: return@remember null
        runCatching {
            ctx.contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it) }
        }.getOrNull()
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
        if (uri == null) return@remember null
        runCatching {
            ctx.contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it) }
        }.getOrNull()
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
