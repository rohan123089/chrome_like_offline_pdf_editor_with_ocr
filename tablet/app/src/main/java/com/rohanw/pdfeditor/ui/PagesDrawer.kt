package com.rohanw.pdfeditor.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.systemGestureExclusion
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import com.rohanw.pdfeditor.editor.DocState
import com.rohanw.pdfeditor.editor.EditorViewModel
import com.rohanw.pdfeditor.ink.PageRegistry
import kotlin.math.abs
import kotlin.math.roundToInt

private val DrawerWidth = 280.dp
private val EdgeZone = 24.dp
private val EdgeExclusionHeight = 200.dp

/**
 * Pages and outline as a slide-over sheet inside the page area. Picking a page closes it, and so do
 * the scrim, a swipe to the left and Back. Long-press on a thumbnail still opens the page menu.
 */
@Composable
fun PagesDrawer(
    open: Boolean,
    vm: EditorViewModel,
    state: DocState.Ready,
    registry: PageRegistry,
    onPageMenu: (Int) -> Unit,
    onClose: () -> Unit,
) {
    BackHandler(enabled = open, onBack = onClose)
    Box(Modifier.fillMaxSize()) {
        AnimatedVisibility(open, enter = fadeIn(), exit = fadeOut()) {
            Box(
                Modifier
                    .fillMaxSize()
                    .background(Color(0x4D201E1D))
                    .chromeHit(registry, "pagesDrawerScrim")
                    .clickable(
                        interactionSource = remember { MutableInteractionSource() },
                        indication = null,
                        onClickLabel = "Close pages",
                        onClick = onClose,
                    ),
            )
        }
        AnimatedVisibility(
            open,
            enter = slideInHorizontally { -it },
            exit = slideOutHorizontally { -it },
        ) {
            var dragX by remember { mutableFloatStateOf(0f) }
            SidePanel(
                vm, state, onPageMenu,
                width = DrawerWidth,
                onPicked = onClose,
                modifier = Modifier
                    .offset { IntOffset(dragX.coerceAtMost(0f).roundToInt(), 0) }
                    .padding(12.dp)
                    .shadow(16.dp, RoundedCornerShape(28.dp))
                    .chromeHit(registry, "pagesDrawer")
                    .pointerInput(Unit) {
                        val closeAt = 72.dp.toPx()
                        detectHorizontalDragGestures(
                            onDragEnd = { if (dragX < -closeAt) onClose(); dragX = 0f },
                            onDragCancel = { dragX = 0f },
                        ) { change, amount ->
                            dragX += amount
                            if (dragX < 0f) change.consume()
                        }
                    },
            )
        }
    }
}

/**
 * Opens the drawer when a finger swipes right from the page area's left edge. Pen and mouse are
 * ignored so drawing at the edge never opens it, and a press something else already used (the tool
 * bar's grip, a page scroll) is left alone. Runs on the Final pass, after the page and the bar.
 */
fun Modifier.edgeSwipeToOpen(enabled: Boolean, onOpen: () -> Unit): Modifier =
    if (!enabled) this else pointerInput(Unit) {
        val zone = EdgeZone.toPx()
        val trigger = 40.dp.toPx()
        awaitEachGesture {
            val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Final)
            if (down.type != PointerType.Touch || down.position.x > zone) return@awaitEachGesture
            while (true) {
                val event = awaitPointerEvent(PointerEventPass.Final)
                val change = event.changes.firstOrNull { it.id == down.id } ?: break
                if (!change.pressed || event.changes.size > 1) break
                if (change.isConsumed) break
                val dx = change.position.x - down.position.x
                val dy = change.position.y - down.position.y
                if (abs(dy) > trigger && abs(dy) > dx) break
                if (dx > trigger) {
                    change.consume()
                    onOpen()
                    break
                }
            }
        }
    }

/** Keeps Android's Back gesture from claiming the strip the drawer swipe starts in. */
@Composable
fun EdgeSwipeExclusion(modifier: Modifier = Modifier) {
    Box(modifier.width(EdgeZone).height(EdgeExclusionHeight).systemGestureExclusion())
}
