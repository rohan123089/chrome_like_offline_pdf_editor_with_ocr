package com.rohanw.pdfeditor.ui

import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.awaitTouchSlopOrCancellation
import androidx.compose.foundation.gestures.calculateCentroid
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.OpenWith
import androidx.compose.material3.Icon
import androidx.compose.ui.Alignment
import androidx.compose.foundation.gestures.drag
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import com.rohanw.pdfeditor.core.Annotation
import com.rohanw.pdfeditor.core.Edits
import com.rohanw.pdfeditor.editor.DocState
import com.rohanw.pdfeditor.editor.EditorEvent
import com.rohanw.pdfeditor.editor.EditorViewModel
import com.rohanw.pdfeditor.editor.TextSelection
import com.rohanw.pdfeditor.editor.Tool
import com.rohanw.pdfeditor.ink.PageRegistry
import com.rohanw.pdfeditor.pdf.PageLink
import com.rohanw.pdfeditor.pdf.PageSize
import com.rohanw.pdfeditor.ui.AnnotationPainter.drawAnnotation
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.roundToInt
import kotlin.math.sqrt

private const val MAX_RENDER_PIXELS = 24_000_000f
private const val TILE_MAX_PIXELS = 16_000_000f

/** A full-resolution render of part of a page; position and size are page pixels at [atPageWidth]. */
private class Tile(val image: ImageBitmap, val x: Float, val y: Float, val w: Float, val h: Float, val atPageWidth: Float)
// Annotation selection uses the desktop accent (dashed terracotta outline).
private val SELECT_ACCENT = Color(0xFFC67139)
private val FIELD_TINT = Color(0x2E60A5FA)

@Composable
fun PageViewer(vm: EditorViewModel, state: DocState.Ready, registry: PageRegistry) {
    val density = LocalDensity.current
    val listState = rememberLazyListState()
    val hScroll = rememberScrollState()
    var zoom by remember(state) { mutableFloatStateOf(1f) }
    var renderZoom by remember(state) { mutableFloatStateOf(1f) }
    var anchor by remember { mutableStateOf<ZoomAnchor?>(null) }
    val currentZoom by rememberUpdatedState(zoom)
    // Read by the scroll-to collector; plain holder so composition never writes snapshot state.
    val pageScaleHolder = remember { floatArrayOf(1f) }

    LaunchedEffect(zoom) {
        val a = anchor
        if (a != null) {
            withFrameNanos { }
            val off = (a.scaledOffsetInItem - a.viewportY).roundToInt()
            if (off >= 0) listState.scrollToItem(a.index, off) else {
                listState.scrollToItem(a.index, 0)
                listState.dispatchRawDelta(off.toFloat())
            }
            hScroll.scrollTo(a.hScroll.roundToInt().coerceIn(0, hScroll.maxValue))
            anchor = null
        }
        delay(220)
        renderZoom = zoom
    }
    LaunchedEffect(state) {
        vm.events.collect { e ->
            if (e is EditorEvent.ScrollTo) {
                val index = (e.page - 1).coerceIn(0, state.sizes.lastIndex)
                listState.animateScrollToItem(index, (e.y * pageScaleHolder[0]).roundToInt())
            }
        }
    }
    LaunchedEffect(listState) {
        snapshotFlow { pageAtViewportCenter(listState) }.collect { vm.currentPage = it + 1 }
    }
    DisposableEffect(state) { onDispose { registry.clear() } }

    fun zoomTo(nz: Float, focus: Offset) {
        val old = currentZoom
        val ratio = nz / old
        val info = listState.layoutInfo.visibleItemsInfo
        val item = info.firstOrNull { focus.y >= it.offset && focus.y <= it.offset + it.size } ?: info.firstOrNull()
        if (item != null) anchor = ZoomAnchor(item.index, (focus.y - item.offset) * ratio, focus.y, (hScroll.value + focus.x) * ratio - focus.x)
        zoom = nz
    }

    BoxWithConstraints(
        Modifier.fillMaxSize().pointerInput(state) {
            awaitEachGesture {
                awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
                var pinching = false
                do {
                    val event = awaitPointerEvent(PointerEventPass.Initial)
                    if (event.changes.count { it.pressed } >= 2) {
                        pinching = true
                        val zc = event.calculateZoom()
                        val pan = event.calculatePan()
                        if (pan != Offset.Zero) {
                            listState.dispatchRawDelta(-pan.y)
                            hScroll.dispatchRawDelta(-pan.x)
                        }
                        val nz = (currentZoom * zc).coerceIn(0.5f, 6f)
                        if (nz != currentZoom) zoomTo(nz, event.calculateCentroid(useCurrent = true))
                        event.changes.forEach { it.consume() }
                    } else if (pinching) {
                        event.changes.forEach { it.consume() }
                    }
                } while (event.changes.any { it.pressed })
            }
        },
    ) {
        val viewportW = constraints.maxWidth.toFloat()
        val padPx = with(density) { 16.dp.toPx() }
        val fitWidth = (viewportW - 2 * padPx).coerceAtLeast(100f)
        val pageWidthPx = fitWidth * zoom
        val contentWidthPx = max(viewportW, pageWidthPx + 2 * padPx)
        val widest = state.sizes.maxOf { it.width }
        val pageScale = (pageWidthPx / widest).toFloat()
        pageScaleHolder[0] = pageScale
        Box(Modifier.fillMaxSize().horizontalScroll(hScroll, enabled = zoom > 1.01f)) {
            LazyColumn(
                state = listState,
                modifier = Modifier.width(with(density) { contentWidthPx.toDp() }).fillMaxHeight(),
                contentPadding = PaddingValues(vertical = 16.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
                horizontalAlignment = androidx.compose.ui.Alignment.CenterHorizontally,
            ) {
                items(state.sizes.size, key = { it }) { index ->
                    val size = state.sizes[index]
                    // Every page shares one scale (points to pixels) so mixed page sizes stay true to size.
                    val w = (size.width * pageScale).toFloat()
                    PageItem(
                        vm, state, index, size, w, (size.width / widest).toFloat() * fitWidth * renderZoom, registry,
                        onDoubleTap = { pos -> zoomTo(if (currentZoom < 1.4f) 2f else 1f, pos) },
                    )
                }
            }
        }
    }
}

private fun pageAtViewportCenter(listState: LazyListState): Int {
    val info = listState.layoutInfo
    val center = (info.viewportStartOffset + info.viewportEndOffset) / 2
    return info.visibleItemsInfo.firstOrNull { center >= it.offset && center <= it.offset + it.size }?.index
        ?: listState.firstVisibleItemIndex
}

private data class ZoomAnchor(val index: Int, val scaledOffsetInItem: Float, val viewportY: Float, val hScroll: Float)

private enum class DragAction { None, Move, Resize, TextMove, TextResize, TextSelect, SelStart, SelEnd }

@Composable
private fun PageItem(
    vm: EditorViewModel,
    state: DocState.Ready,
    index: Int,
    size: PageSize,
    pageWidthPx: Float,
    renderWidthPx: Float,
    registry: PageRegistry,
    onDoubleTap: (Offset) -> Unit,
) {
    val density = LocalDensity.current
    val context = LocalContext.current
    val pageNo = index + 1
    val scale = pageWidthPx / size.width.toFloat()
    val heightPx = (size.height * scale).toFloat()
    val maxW = sqrt(MAX_RENDER_PIXELS * (size.width / size.height).toFloat())
    val renderW = renderWidthPx.coerceIn(1f, maxW).roundToInt()

    var bitmap by remember(state.doc, index) { mutableStateOf<Bitmap?>(null) }
    LaunchedEffect(state.doc, index, renderW) {
        state.doc.render(index, renderW)?.let { bitmap = it }
    }

    // Past the whole-page pixel cap, the visible part is rendered again at full resolution on top.
    val visible = remember { mutableStateOf<Rect?>(null) }
    var tile by remember(state.doc, index) { mutableStateOf<Tile?>(null) }
    val pageWidthNow by rememberUpdatedState(pageWidthPx)
    val needsTile = renderWidthPx > maxW * 1.05f
    LaunchedEffect(state.doc, index, renderWidthPx, needsTile) {
        if (!needsTile) {
            tile = null
            return@LaunchedEffect
        }
        snapshotFlow { visible.value }.collectLatest { vis ->
            if (vis == null || vis.width < 1f || vis.height < 1f) return@collectLatest
            delay(140)
            val pw = pageWidthNow
            val factor = renderWidthPx / pw
            val fullW = renderWidthPx.roundToInt()
            val fullH = (fullW * size.height / size.width).roundToInt()
            val padX = vis.width * 0.15f
            val padY = vis.height * 0.15f
            var l = ((vis.left - padX) * factor).coerceIn(0f, fullW.toFloat())
            var t = ((vis.top - padY) * factor).coerceIn(0f, fullH.toFloat())
            var r = ((vis.right + padX) * factor).coerceIn(0f, fullW.toFloat())
            var b = ((vis.bottom + padY) * factor).coerceIn(0f, fullH.toFloat())
            val area = (r - l) * (b - t)
            if (area > TILE_MAX_PIXELS) {
                val k = sqrt(TILE_MAX_PIXELS / area)
                val cx = (l + r) / 2
                val cy = (t + b) / 2
                val hw = (r - l) * k / 2
                val hh = (b - t) * k / 2
                l = cx - hw; r = cx + hw; t = cy - hh; b = cy + hh
            }
            val rw = (r - l).roundToInt()
            val rh = (b - t).roundToInt()
            if (rw < 1 || rh < 1) return@collectLatest
            val bmp = state.doc.render(index, fullW, rw, rh, l.roundToInt(), t.roundToInt()) ?: return@collectLatest
            tile = Tile(bmp.asImageBitmap(), l / factor, t / factor, rw / factor, rh / factor, pw)
        }
    }
    var links by remember(state.doc, index) { mutableStateOf<List<PageLink>>(emptyList()) }
    LaunchedEffect(state.doc, index) {
        vm.ensureText(pageNo)
        links = state.doc.links(index)
    }

    val all = vm.annotations
    val pageAnns = remember(all, pageNo) { all.filter { it.page == pageNo } }
    val preview = vm.shapePreview?.takeIf { it.page == pageNo }
    val hlPreview = vm.textHighlightPreview.filter { it.page == pageNo }
    val editingId = vm.editingTextId
    val selectedHere = pageAnns.filter { it.id in vm.selectedIds }
    val lasso = if (vm.lassoPage == pageNo) vm.lassoPath() else emptyList()
    val textSel = vm.textSelection?.takeIf { it.page == pageNo }
    val selRects = if (textSel != null) vm.selectionRects() else emptyList()
    val hits = vm.searchResults.filter { it.page == pageNo }
    val currentHit = vm.searchResults.getOrNull(vm.searchIndex)
    val revealed = vm.revealed
    val handleR = with(density) { 14.dp.toPx() }
    val allFields = vm.formFields
    val fields = remember(allFields, pageNo, vm.showFormFields) {
        if (vm.showFormFields) allFields.filter { it.page == pageNo && !it.widget.readOnly } else emptyList()
    }

    DisposableEffect(pageNo) { onDispose { registry.remove(pageNo) } }

    Box(
        Modifier
            .size(with(density) { pageWidthPx.toDp() }, with(density) { heightPx.toDp() })
            .background(Color.White)
            .onGloballyPositioned { c ->
                val p = c.positionInWindow()
                registry.put(PageRegistry.Slot(pageNo, p.x, p.y, c.size.width.toFloat(), c.size.height.toFloat(), scale))
                if (needsTile) {
                    val bw = c.boundsInWindow()
                    visible.value = Rect(bw.left - p.x, bw.top - p.y, bw.right - p.x, bw.bottom - p.y)
                }
            }
            .pointerInput(pageNo, scale) {
                detectTapGestures(
                    onDoubleTap = { pos -> if (vm.tool == Tool.Hand || vm.tool == Tool.Select) onDoubleTap(pos) },
                    onLongPress = { pos ->
                        if (vm.tool == Tool.Select || vm.tool == Tool.Hand) {
                            vm.select(null)
                            vm.selectTextAt(pageNo, (pos.x / scale).toDouble(), (pos.y / scale).toDouble())
                        }
                    },
                    onTap = { pos ->
                        val px = (pos.x / scale).toDouble()
                        val py = (pos.y / scale).toDouble()
                        val slop = 8.0 / scale
                        val link = if (vm.tool == Tool.Hand || vm.tool == Tool.Select) {
                            links.firstOrNull { px >= it.box.x1 && px <= it.box.x2 && py >= it.box.y1 && py <= it.box.y2 }
                        } else null
                        val hit = Edits.hitTest(vm.annotations, pageNo, px, py, slop)
                        val field = if (hit == null && (vm.tool == Tool.Hand || vm.tool == Tool.Select)) vm.formFieldAt(pageNo, px, py) else null
                        if (field != null) {
                            vm.tapFormField(field)
                        } else if (link != null && hit == null) {
                            when {
                                link.destPage != null -> vm.goToPage(link.destPage + 1)
                                link.uri != null -> runCatching {
                                    context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(link.uri)))
                                }
                            }
                        } else {
                            vm.tapOnPage(pageNo, px, py, slop)
                        }
                    },
                )
            }
            .pointerInput(pageNo, scale) {
                awaitEachGesture {
                    val down = awaitFirstDown(requireUnconsumed = false)
                    val textTool = vm.tool == Tool.Text || vm.tool == Tool.Note || vm.tool == Tool.ChangeText
                    if (vm.tool != Tool.Select && vm.tool != Tool.Hand && !textTool) return@awaitEachGesture
                    val pen = down.type == PointerType.Stylus || down.type == PointerType.Eraser
                    val pos = down.position
                    val px = (pos.x / scale).toDouble()
                    val py = (pos.y / scale).toDouble()
                    val sel = vm.textSelection?.takeIf { it.page == pageNo }
                    val selBoxes = if (sel != null) vm.selectionRects() else emptyList()
                    val single = vm.selected.singleOrNull()?.takeIf { it.page == pageNo }
                    val hit = if (vm.tool == Tool.Select) Edits.hitTest(vm.annotations, pageNo, px, py, 8.0 / scale) else null
                    // Fingers keep scrolling over text boxes; the pen drags them (and the grips work for both).
                    val textHit = if (textTool && pen) {
                        Edits.hitTest(vm.annotations, pageNo, px, py, 8.0 / scale)
                            ?.takeIf { Edits.isTextual(it) && it.id != vm.editingTextId }
                    } else null
                    var action = when {
                        textTool && textHit == null -> DragAction.None
                        textHit != null && near(pos, (textHit.x + textHit.w) * scale, (textHit.y + textHit.h) * scale, handleR * 2) -> DragAction.TextResize
                        textHit != null -> DragAction.TextMove
                        sel != null && selBoxes.isNotEmpty() && near(pos, selBoxes.first().x1 * scale, selBoxes.first().y1 * scale, handleR * 2) -> DragAction.SelStart
                        sel != null && selBoxes.isNotEmpty() && near(pos, selBoxes.last().x2 * scale, selBoxes.last().y2 * scale, handleR * 2) -> DragAction.SelEnd
                        vm.tool != Tool.Select -> DragAction.None
                        single != null && near(pos, (single.x + single.w) * scale, (single.y + single.h) * scale, handleR * 2) -> DragAction.Resize
                        hit != null && hit.id in vm.selectedIds -> DragAction.Move
                        vm.selectedIds.size > 1 && vm.selectionContains(pageNo, px, py, 4.0 / scale) -> DragAction.Move
                        hit != null && pen -> DragAction.Move
                        pen -> DragAction.TextSelect
                        else -> DragAction.None
                    }
                    if (action == DragAction.None) {
                        if (textTool && pen) {
                            val s = awaitTouchSlopOrCancellation(down.id) { change, _ -> change.consume() } ?: return@awaitEachGesture
                            drag(s.id) { it.consume() }
                        }
                        return@awaitEachGesture
                    }
                    val start = awaitTouchSlopOrCancellation(down.id) { change, _ -> change.consume() } ?: return@awaitEachGesture
                    when (action) {
                        DragAction.Move -> {
                            if (hit != null && hit.id !in vm.selectedIds) vm.select(hit.id)
                            vm.finishTextEdit()
                            vm.beginEditGesture()
                        }
                        DragAction.Resize -> {
                            vm.finishTextEdit()
                            vm.beginEditGesture()
                        }
                        DragAction.TextMove, DragAction.TextResize -> vm.beginEditGesture()
                        DragAction.TextSelect -> {
                            vm.select(null)
                            if (!vm.selectTextAt(pageNo, px, py)) action = DragAction.None
                        }
                        else -> Unit
                    }
                    if (action == DragAction.None) return@awaitEachGesture
                    val anchorSel: TextSelection? = vm.textSelection
                    var last = start.position
                    val apply: (Offset) -> Unit = { p ->
                        val qx = (p.x / scale).toDouble()
                        val qy = (p.y / scale).toDouble()
                        when (action) {
                            DragAction.Move -> vm.moveSelected(((p.x - last.x) / scale).toDouble(), ((p.y - last.y) / scale).toDouble())
                            DragAction.Resize -> vm.selected.singleOrNull()?.let { a -> vm.resizeSelected(qx - a.x, qy - a.y) }
                            DragAction.TextMove -> textHit?.let { vm.moveTextBox(it.id, ((p.x - last.x) / scale).toDouble(), ((p.y - last.y) / scale).toDouble()) }
                            DragAction.TextResize -> textHit?.let { t ->
                                vm.annotations.firstOrNull { it.id == t.id }?.let { a -> vm.resizeTextBox(a.id, qx - a.x, qy - a.y) }
                            }
                            DragAction.TextSelect -> anchorSel?.let { vm.selectTextAt(pageNo, qx, qy, extendFrom = it.from) }
                            DragAction.SelStart -> anchorSel?.let { vm.selectTextAt(pageNo, qx, qy, extendFrom = it.to) }
                            DragAction.SelEnd -> anchorSel?.let { vm.selectTextAt(pageNo, qx, qy, extendFrom = it.from) }
                            DragAction.None -> Unit
                        }
                        last = p
                    }
                    apply(start.position)
                    drag(start.id) { change ->
                        apply(change.position)
                        change.consume()
                    }
                }
            },
    ) {
        bitmap?.let {
            Image(it.asImageBitmap(), contentDescription = "Page $pageNo", modifier = Modifier.fillMaxSize(), contentScale = ContentScale.FillBounds)
        }
        tile?.let { tl ->
            Canvas(Modifier.fillMaxSize()) {
                val k = pageWidthPx / tl.atPageWidth
                drawImage(
                    tl.image,
                    dstOffset = IntOffset((tl.x * k).roundToInt(), (tl.y * k).roundToInt()),
                    dstSize = IntSize((tl.w * k).roundToInt().coerceAtLeast(1), (tl.h * k).roundToInt().coerceAtLeast(1)),
                )
            }
        }
        Canvas(Modifier.fillMaxSize()) {
            fields.forEach { f ->
                drawRect(
                    FIELD_TINT,
                    Offset((f.box.x1 * scale).toFloat(), (f.box.y1 * scale).toFloat()),
                    Size((f.box.width * scale).toFloat(), (f.box.height * scale).toFloat()),
                )
            }
            hits.forEach { h ->
                drawRect(
                    if (h == currentHit) Color(0x99FB923C) else Color(0x66FDE047),
                    Offset((h.box.x1 * scale).toFloat(), (h.box.y1 * scale).toFloat()),
                    Size((h.box.width * scale).toFloat(), (h.box.height * scale).toFloat()),
                )
            }
            pageAnns.forEach { drawAnnotation(it, scale, revealed = it.id in revealed, hideText = it.id == editingId) }
            hlPreview.forEach { drawAnnotation(it, scale) }
            preview?.let { drawAnnotation(it, scale) }
            selRects.forEach { r ->
                drawRect(Color(0x552563EB), Offset((r.x1 * scale).toFloat(), (r.y1 * scale).toFloat()), Size((r.width * scale).toFloat(), (r.height * scale).toFloat()))
            }
            if (selRects.isNotEmpty()) {
                val a = selRects.first()
                val b = selRects.last()
                drawCircle(SELECT_ACCENT, handleR * 0.6f, Offset((a.x1 * scale).toFloat(), (a.y1 * scale).toFloat()))
                drawCircle(SELECT_ACCENT, handleR * 0.6f, Offset((b.x2 * scale).toFloat(), (b.y2 * scale).toFloat()))
            }
            val dash = PathEffect.dashPathEffect(floatArrayOf(10f, 6f))
            if (vm.tool == Tool.Text || vm.tool == Tool.Note || vm.tool == Tool.ChangeText) {
                pageAnns.filter { Edits.isTextual(it) && it.id != editingId }.forEach { a ->
                    val tl = Offset((a.x * scale).toFloat(), (a.y * scale).toFloat())
                    val sz = Size((a.w * scale).toFloat(), (a.h * scale).toFloat())
                    drawRect(Color(0x66C67139), tl, sz, style = Stroke(width = 1.5f, pathEffect = dash))
                    drawCircle(Color(0x99C67139), handleR * 0.3f, Offset(tl.x + sz.width, tl.y + sz.height))
                }
            }
            selectedHere.forEach { a ->
                val tl = Offset((a.x * scale).toFloat() - 3, (a.y * scale).toFloat() - 3)
                val sz = Size((a.w * scale).toFloat() + 6, (a.h * scale).toFloat() + 6)
                drawRect(SELECT_ACCENT, tl, sz, style = Stroke(width = 2f, pathEffect = dash))
            }
            if (selectedHere.size > 1) Edits.boundsOf(selectedHere)?.let { b ->
                val tl = Offset((b.x1 * scale).toFloat() - 8, (b.y1 * scale).toFloat() - 8)
                val sz = Size((b.width * scale).toFloat() + 16, (b.height * scale).toFloat() + 16)
                drawRect(Color(0x14C67139), tl, sz)
                drawRect(SELECT_ACCENT, tl, sz, style = Stroke(width = 2.5f))
            }
            if (lasso.size > 1) {
                val path = Path().apply {
                    moveTo((lasso[0].first * scale).toFloat(), (lasso[0].second * scale).toFloat())
                    for (i in 1 until lasso.size) lineTo((lasso[i].first * scale).toFloat(), (lasso[i].second * scale).toFloat())
                    close()
                }
                drawPath(path, Color(0x1AC67139))
                drawPath(path, SELECT_ACCENT, style = Stroke(width = 2f, pathEffect = dash))
            }
            if (vm.tool == Tool.Select) selectedHere.singleOrNull()?.let { a ->
                val c = Offset(((a.x + a.w) * scale).toFloat(), ((a.y + a.h) * scale).toFloat())
                drawCircle(Color.White, handleR * 0.75f, c)
                drawCircle(SELECT_ACCENT, handleR * 0.55f, c)
            }
        }
        val editing = pageAnns.firstOrNull { it.id == editingId }
        if (editing != null) TextEditor(vm, editing, scale)
    }
}

private fun near(p: Offset, x: Double, y: Double, r: Float) = hypot(p.x - x.toFloat(), p.y - y.toFloat()) <= r

@Composable
private fun TextEditor(vm: EditorViewModel, ann: Annotation, scale: Float) {
    val density = LocalDensity.current
    val focus = remember { FocusRequester() }
    var hadFocus by remember { mutableStateOf(false) }
    val pad = if (ann.type == "changetext") 1.0 else 4.0
    val fontPx = ((ann.fontSize ?: 16.0) * scale).toFloat()
    with(density) {
        BasicTextField(
            value = ann.text.orEmpty(),
            onValueChange = { vm.setText(ann.id, it) },
            textStyle = TextStyle(
                fontSize = fontPx.toSp(),
                lineHeight = (fontPx * 1.25f).toSp(),
                color = AnnotationPainter.color(ann.color, doubleArrayOf(0.07, 0.09, 0.16)),
            ),
            modifier = Modifier
                .offset((ann.x * scale).toFloat().toDp(), (ann.y * scale).toFloat().toDp())
                .size((ann.w * scale).toFloat().toDp(), (ann.h * scale).toFloat().toDp())
                .background(if (ann.type == "changetext") Color.White else Color.Transparent)
                .border(1.dp, SELECT_ACCENT)
                .padding((pad * scale).toFloat().toDp())
                .focusRequester(focus)
                .onFocusChanged { f ->
                    if (f.isFocused) hadFocus = true else if (hadFocus) vm.finishTextEdit()
                },
        )
    }
    LaunchedEffect(ann.id) { focus.requestFocus() }
    TextBoxGrips(vm, ann, scale)
}

/**
 * Move grip above the box and resize knob on its corner. Both swallow plain taps so touching a
 * grip never ends the edit, and neither takes focus, so the keyboard stays up while dragging.
 */
@Composable
private fun TextBoxGrips(vm: EditorViewModel, ann: Annotation, scale: Float) {
    val density = LocalDensity.current
    val grip = 40.dp
    val gripH = 24.dp
    val knob = 26.dp
    with(density) {
        val left = (ann.x * scale).toFloat()
        val top = (ann.y * scale).toFloat()
        val right = ((ann.x + ann.w) * scale).toFloat()
        val bottom = ((ann.y + ann.h) * scale).toFloat()
        Box(
            Modifier
                .offset(((left + right) / 2).toDp() - grip / 2, top.toDp() - gripH - 6.dp)
                .size(grip, gripH)
                .background(SELECT_ACCENT, RoundedCornerShape(12.dp))
                .pointerInput(ann.id) { detectTapGestures { } }
                .pointerInput(ann.id, scale) {
                    detectDragGestures(onDragStart = { vm.beginEditGesture() }) { change, drag ->
                        change.consume()
                        vm.moveTextBox(ann.id, (drag.x / scale).toDouble(), (drag.y / scale).toDouble())
                    }
                },
            contentAlignment = Alignment.Center,
        ) {
            Icon(Icons.Outlined.OpenWith, "Move text box", tint = Color.White, modifier = Modifier.size(16.dp))
        }
        Box(
            Modifier
                .offset(right.toDp() - knob / 2, bottom.toDp() - knob / 2)
                .size(knob)
                .background(Color.White, CircleShape)
                .border(3.dp, SELECT_ACCENT, CircleShape)
                .pointerInput(ann.id) { detectTapGestures { } }
                .pointerInput(ann.id, scale) {
                    detectDragGestures(onDragStart = { vm.beginEditGesture() }) { change, drag ->
                        change.consume()
                        val cur = vm.annotations.firstOrNull { it.id == ann.id } ?: return@detectDragGestures
                        vm.resizeTextBox(cur.id, cur.w + drag.x / scale, cur.h + drag.y / scale)
                    }
                },
        )
    }
}
