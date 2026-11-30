package com.rohanw.pdfeditor.ui

import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInWindow
import com.rohanw.pdfeditor.ink.PageRegistry

/**
 * Reports this node's window bounds as UI chrome so [com.rohanw.pdfeditor.ink.InkController]
 * passes stylus and finger taps through to Compose instead of starting ink on the page underneath.
 */
@androidx.compose.runtime.Composable
fun Modifier.chromeHit(registry: PageRegistry, key: Any? = null): Modifier {
    val id = key ?: remember { Any() }
    DisposableEffect(registry, id) {
        onDispose { registry.clearChrome(id) }
    }
    return onGloballyPositioned { coords ->
        val origin = coords.positionInWindow()
        registry.setChrome(
            id,
            origin.x,
            origin.y,
            origin.x + coords.size.width,
            origin.y + coords.size.height,
        )
    }
}
