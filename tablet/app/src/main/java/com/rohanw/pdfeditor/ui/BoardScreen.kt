package com.rohanw.pdfeditor.ui

import android.graphics.Paint
import android.graphics.Typeface
import android.text.format.DateUtils
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.Redo
import androidx.compose.material.icons.automirrored.outlined.Undo
import androidx.compose.material.icons.outlined.AutoFixHigh
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.FitScreen
import androidx.compose.material.icons.outlined.Highlight
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.NearMe
import androidx.compose.material.icons.outlined.PanTool
import androidx.compose.material.icons.outlined.PictureAsPdf
import androidx.compose.material.icons.automirrored.outlined.StickyNote2
import androidx.compose.material.icons.outlined.TextFields
import androidx.compose.material.icons.outlined.TouchApp
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.IconToggleButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.input.pointer.PointerType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import com.rohanw.pdfeditor.board.BoardHit
import com.rohanw.pdfeditor.ui.theme.Desk
import com.rohanw.pdfeditor.board.BoardTool
import com.rohanw.pdfeditor.board.BoardViewModel
import com.rohanw.pdfeditor.board.CAMERA_MAX
import com.rohanw.pdfeditor.board.CAMERA_MIN
import com.rohanw.pdfeditor.board.Camera
import com.rohanw.pdfeditor.board.OBJECT_HEADER
import com.rohanw.pdfeditor.core.InkMath
import com.rohanw.pdfeditor.core.InkPoint
import com.rohanw.pdfeditor.ui.AnnotationPainter.drawAnnotation
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

class BoardActions(val addPdf: () -> Unit, val addImage: () -> Unit, val export: (String) -> Unit)

private val BOARD_PEN_COLORS = listOf("#111827", "#2563eb", "#dc2626", "#16a34a", "#9333ea", "#f59e0b")
private val BOARD_HL_COLORS = listOf("#fff200", "#a3e635", "#67e8f9", "#f9a8d4")
private val PAPER = Color(0xFFF9F4ED)
private val OBJECT_BLUE = Color(0xFFC67139)

/* ------------------------------------------------------------------ board list */

@OptIn(ExperimentalMaterial3Api::class, ExperimentalFoundationApi::class)
@Composable
fun BoardsScreen(vm: BoardViewModel, onBack: () -> Unit) {
    var newOpen by remember { mutableStateOf(false) }
    var menuFor by remember { mutableStateOf<String?>(null) }
    var renameFor by remember { mutableStateOf<String?>(null) }
    var deleteFor by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(Unit) { vm.refreshList() }
    Scaffold(
        topBar = {
            TopAppBar(
                navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, "Back to library") } },
                title = { Text("Boards") },
                actions = { Button(onClick = { newOpen = true }, modifier = Modifier.padding(end = 12.dp)) { Text("New board") } },
            )
        },
    ) { padding ->
        if (vm.boards.isEmpty()) {
            Box(Modifier.padding(padding).fillMaxSize(), contentAlignment = Alignment.Center) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text("A board is endless paper: put several PDFs side by side and write around them.", Modifier.padding(24.dp))
                    Button(onClick = { newOpen = true }) { Text("New board") }
                }
            }
        } else {
            LazyVerticalGrid(
                columns = GridCells.Adaptive(220.dp),
                contentPadding = PaddingValues(16.dp),
                horizontalArrangement = Arrangement.spacedBy(16.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp),
                modifier = Modifier.padding(padding),
            ) {
                items(vm.boards, key = { it.id }) { b ->
                    Card(Modifier.combinedClickable(onClick = { vm.openBoard(b.id) }, onLongClick = { menuFor = b.id })) {
                        Column(Modifier.padding(14.dp)) {
                            Text(b.name, style = MaterialTheme.typography.titleMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                            Text(
                                "${b.pdfCount} PDF${if (b.pdfCount == 1) "" else "s"} · ${b.itemCount} item${if (b.itemCount == 1) "" else "s"} · ${DateUtils.getRelativeTimeSpanString(b.updated)}",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                }
            }
        }
    }
    if (newOpen) {
        NameDialog("New board", "Untitled board", onDismiss = { newOpen = false }) { newOpen = false; vm.createBoard(it) }
    }
    menuFor?.let { id ->
        AlertDialog(
            onDismissRequest = { menuFor = null },
            title = { Text(vm.boards.firstOrNull { it.id == id }?.name.orEmpty()) },
            text = {
                Column {
                    TextButton(onClick = { menuFor = null; vm.openBoard(id) }) { Text("Open") }
                    TextButton(onClick = { menuFor = null; renameFor = id }) { Text("Rename") }
                    TextButton(onClick = { menuFor = null; deleteFor = id }) { Text("Delete") }
                }
            },
            confirmButton = { TextButton(onClick = { menuFor = null }) { Text("Close") } },
        )
    }
    renameFor?.let { id ->
        NameDialog("Rename board", vm.boards.firstOrNull { it.id == id }?.name.orEmpty(), onDismiss = { renameFor = null }) {
            renameFor = null; vm.renameBoard(id, it)
        }
    }
    deleteFor?.let { id ->
        AlertDialog(
            onDismissRequest = { deleteFor = null },
            title = { Text("Delete this board?") },
            text = { Text("Its PDFs were copied into the board, so the originals aren't touched.") },
            confirmButton = { TextButton(onClick = { deleteFor = null; vm.deleteBoard(id) }) { Text("Delete") } },
            dismissButton = { TextButton(onClick = { deleteFor = null }) { Text("Cancel") } },
        )
    }
}

@Composable
private fun NameDialog(title: String, initial: String, onDismiss: () -> Unit, onDone: (String) -> Unit) {
    var text by remember { mutableStateOf(initial) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = { OutlinedTextField(text, { text = it }, singleLine = true, modifier = Modifier.fillMaxWidth()) },
        confirmButton = { TextButton(onClick = { onDone(text.trim()) }) { Text("OK") } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

/* ------------------------------------------------------------------ board canvas */

private enum class Gesture { None, Pan, Pinch, Draw, Erase, MoveItem, MovePdf, ResizePdf, Tap }

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BoardScreen(vm: BoardViewModel, actions: BoardActions) {
    val board = vm.board ?: return
    val density = LocalDensity.current.density
    val snackbar = remember { SnackbarHostState() }
    LaunchedEffect(vm) { vm.messages.collect { snackbar.showSnackbar(it) } }
    var cam by remember(board.id) { mutableStateOf(board.camera) }
    var menuOpen by remember { mutableStateOf(false) }
    var renameOpen by remember { mutableStateOf(false) }
    var textAt by remember { mutableStateOf<Triple<Double, Double, Boolean>?>(null) }
    var editItem by remember { mutableStateOf<String?>(null) }
    val live = remember { mutableStateListOf<InkPoint>() }
    var liveHighlighter by remember { mutableStateOf(false) }
    var viewport by remember { mutableStateOf(IntSize.Zero) }
    val camNow by rememberUpdatedState(cam)
    val boardNow by rememberUpdatedState(board)

    fun fitAll() {
        val bnd = vm.contentBounds() ?: return
        val pad = 48f
        val vw = viewport.width - pad * 2
        val vh = viewport.height - pad * 2
        if (vw <= 0 || vh <= 0) return
        val s = min(min(vw / (bnd.width.toFloat() * density), vh / (bnd.height.toFloat() * density)), 1.5f).coerceIn(CAMERA_MIN, CAMERA_MAX)
        val px = s * density
        cam = Camera(pad + (vw - bnd.width.toFloat() * px) / 2 - bnd.x.toFloat() * px, pad + (vh - bnd.height.toFloat() * px) / 2 - bnd.y.toFloat() * px, s)
        vm.setCamera(cam)
    }

    Scaffold(
        topBar = {
            TopAppBar(
                navigationIcon = { IconButton(onClick = { vm.setCamera(cam); vm.closeBoard() }) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, "Back to boards") } },
                title = { Text(board.name, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.clickable { renameOpen = true }) },
                actions = {
                    @Suppress("UNUSED_VARIABLE") val hv = vm.historyVersion
                    IconButton(onClick = vm::undo, enabled = vm.canUndo()) { Icon(Icons.AutoMirrored.Outlined.Undo, "Undo") }
                    IconButton(onClick = vm::redo, enabled = vm.canRedo()) { Icon(Icons.AutoMirrored.Outlined.Redo, "Redo") }
                    IconButton(onClick = ::fitAll) { Icon(Icons.Outlined.FitScreen, "Fit everything") }
                    IconButton(onClick = actions.addPdf) { Icon(Icons.Outlined.PictureAsPdf, "Add PDF") }
                    IconButton(onClick = actions.addImage) { Icon(Icons.Outlined.Image, "Add image") }
                    Box {
                        IconButton(onClick = { menuOpen = true }) { Icon(Icons.Outlined.MoreVert, "More") }
                        DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }) {
                            DropdownMenuItem(text = { Text("Export as PDF…") }, onClick = { menuOpen = false; vm.setCamera(cam); actions.export("${board.name}.pdf") })
                            DropdownMenuItem(text = { Text("Rename board") }, onClick = { menuOpen = false; renameOpen = true })
                        }
                    }
                },
            )
        },
        snackbarHost = { SnackbarHost(snackbar) },
    ) { padding ->
        Column(Modifier.padding(padding).fillMaxSize()) {
            BoardToolRow(vm)
            vm.busy?.let { msg ->
                LinearProgressIndicator(Modifier.fillMaxWidth())
                Text(msg, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(horizontal = 16.dp, vertical = 2.dp))
            }
            HorizontalDivider()
            BoxWithConstraints(Modifier.weight(1f).fillMaxWidth().background(PAPER)) {
                Canvas(
                    Modifier.fillMaxSize()
                        .pointerInput(board.id) {
                            viewport = size
                            vm.viewW = size.width.toFloat()
                            vm.viewH = size.height.toFloat()
                            vm.density = density
                            awaitEachGesture {
                                val down = awaitFirstDown(requireUnconsumed = false)
                                val stylus = down.type == PointerType.Stylus || down.type == PointerType.Eraser
                                val c0 = camNow
                                val px0 = c0.scale * density
                                fun toWorld(o: Offset, c: Camera = camNow): Pair<Double, Double> {
                                    val p = c.scale * density
                                    return ((o.x - c.x) / p).toDouble() to ((o.y - c.y) / p).toDouble()
                                }
                                val (wx, wy) = toWorld(down.position)
                                val t = vm.tool
                                val drawTool = t == BoardTool.Pen || t == BoardTool.Highlighter
                                var g = when {
                                    down.type == PointerType.Eraser -> Gesture.Erase
                                    drawTool && (stylus || vm.fingerDraws) -> Gesture.Draw
                                    t == BoardTool.Eraser && (stylus || vm.fingerDraws) -> Gesture.Erase
                                    t == BoardTool.Text || t == BoardTool.Note -> Gesture.Tap
                                    t == BoardTool.Select -> {
                                        val item = vm.itemAt(wx, wy, 8.0 / c0.scale)
                                        if (item != null) {
                                            vm.selectedItem = item.id; vm.selectedPdf = null
                                            Gesture.MoveItem
                                        } else when (val h = vm.hitAt(wx, wy)) {
                                            is BoardHit.OnResize -> { vm.selectedPdf = h.pdfId; vm.selectedItem = null; Gesture.ResizePdf }
                                            is BoardHit.OnHeader -> { vm.selectedPdf = h.pdfId; vm.selectedItem = null; vm.bringToFront(h.pdfId); Gesture.MovePdf }
                                            is BoardHit.OnPage -> { vm.selectedPdf = h.pdfId; vm.selectedItem = null; Gesture.Pan }
                                            is BoardHit.Paper -> { vm.selectedPdf = null; vm.selectedItem = null; Gesture.Pan }
                                        }
                                    }
                                    else -> Gesture.Pan
                                }
                                val moveTarget = if (g == Gesture.MoveItem) vm.selectedItem else vm.selectedPdf
                                var started = false
                                var moved = 0f
                                var last = down.position
                                if (g == Gesture.Draw) {
                                    live.clear()
                                    liveHighlighter = t == BoardTool.Highlighter
                                    live += InkPoint(wx, wy, if (stylus) InkMath.normalizePressure(down.pressure) else null)
                                }
                                if (g == Gesture.Erase) {
                                    vm.beginErase()
                                    vm.eraseAt(wx, wy, 10.0 / c0.scale)
                                }
                                down.consume()
                                while (true) {
                                    val event = awaitPointerEvent()
                                    val pressed = event.changes.filter { it.pressed }
                                    // A palm next to a drawing pen is ignored; two fingers otherwise pinch.
                                    if (!stylus && pressed.size >= 2 && g != Gesture.Pinch && g != Gesture.Draw) g = Gesture.Pinch
                                    if (!stylus && pressed.size >= 2 && g == Gesture.Draw) { live.clear(); g = Gesture.Pinch }
                                    if (g == Gesture.Pinch) {
                                        if (pressed.size < 2) {
                                            if (pressed.isEmpty()) break
                                            event.changes.forEach { it.consume() }
                                            continue
                                        }
                                        val pts = pressed.take(2)
                                        val prevA = pts[0].previousPosition
                                        val prevB = pts[1].previousPosition
                                        val a = pts[0].position
                                        val b = pts[1].position
                                        val d0 = hypot(prevA.x - prevB.x, prevA.y - prevB.y).coerceAtLeast(1f)
                                        val d1 = hypot(a.x - b.x, a.y - b.y)
                                        val c = camNow
                                        val ns = (c.scale * d1 / d0).coerceIn(CAMERA_MIN, CAMERA_MAX)
                                        val mid0 = Offset((prevA.x + prevB.x) / 2, (prevA.y + prevB.y) / 2)
                                        val mid1 = Offset((a.x + b.x) / 2, (a.y + b.y) / 2)
                                        val r = ns / c.scale
                                        cam = Camera(mid1.x - (mid0.x - c.x) * r, mid1.y - (mid0.y - c.y) * r, ns)
                                        event.changes.forEach { it.consume() }
                                        continue
                                    }
                                    val ch = event.changes.firstOrNull { it.id == down.id } ?: break
                                    if (!ch.pressed) {
                                        ch.consume()
                                        break
                                    }
                                    val pos = ch.position
                                    val delta = pos - last
                                    moved += abs(delta.x) + abs(delta.y)
                                    last = pos
                                    when (g) {
                                        Gesture.Pan -> cam = camNow.copy(x = camNow.x + delta.x, y = camNow.y + delta.y)
                                        Gesture.Draw -> {
                                            ch.historical.forEach { h ->
                                                val (hx, hy) = toWorld(h.position)
                                                live += InkPoint(hx, hy, if (stylus) InkMath.normalizePressure(ch.pressure) else null)
                                            }
                                            val (x, y) = toWorld(pos)
                                            live += InkPoint(x, y, if (stylus) InkMath.normalizePressure(ch.pressure) else null)
                                        }
                                        Gesture.Erase -> {
                                            val (x, y) = toWorld(pos)
                                            vm.eraseAt(x, y, 10.0 / camNow.scale)
                                        }
                                        Gesture.MoveItem, Gesture.MovePdf, Gesture.ResizePdf -> if (moved > 6f || started) {
                                            if (!started) { vm.beginGesture(); started = true }
                                            val p = camNow.scale * density
                                            val dx = (delta.x / p).toDouble()
                                            val dy = (delta.y / p).toDouble()
                                            when (g) {
                                                Gesture.MoveItem -> moveTarget?.let { vm.moveItem(it, dx, dy) }
                                                Gesture.MovePdf -> moveTarget?.let { vm.movePdf(it, dx, dy) }
                                                else -> moveTarget?.let { vm.resizePdf(it, dx) }
                                            }
                                        }
                                        else -> Unit
                                    }
                                    ch.consume()
                                }
                                when (g) {
                                    Gesture.Draw -> {
                                        vm.addStroke(live.toList(), liveHighlighter)
                                        live.clear()
                                    }
                                    Gesture.Tap -> if (moved < 12f) textAt = Triple(wx, wy, t == BoardTool.Note)
                                    Gesture.Pan, Gesture.Pinch -> vm.setCamera(camNow)
                                    else -> Unit
                                }
                                if (px0 != camNow.scale * density) vm.setCamera(camNow)
                            }
                        },
                ) {
                    @Suppress("UNUSED_VARIABLE") val tick = vm.renderTick
                    drawBoard(vm, boardNow, cam, density)
                    if (live.size > 1) drawLive(live, cam, density, liveHighlighter, if (liveHighlighter) vm.highlighterColor else vm.penColor, vm.penWidth)
                }
                SelectionBar(vm, onEditText = { editItem = it }, modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = 20.dp))
                if (board.pdfs.isEmpty() && board.items.isEmpty()) {
                    Text(
                        "Add PDFs with the PDF button, or write anywhere with the pen.",
                        style = MaterialTheme.typography.bodyLarge,
                        color = Desk.colors.muted,
                        modifier = Modifier.align(Alignment.Center).padding(24.dp),
                    )
                }
            }
        }
    }

    if (renameOpen) NameDialog("Rename board", board.name, onDismiss = { renameOpen = false }) { renameOpen = false; vm.renameBoard(it) }
    textAt?.let { (x, y, note) ->
        var text by remember(x, y) { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { textAt = null },
            title = { Text(if (note) "Sticky note" else "Text") },
            text = { OutlinedTextField(text, { text = it }, minLines = 3, modifier = Modifier.fillMaxWidth()) },
            confirmButton = { TextButton(onClick = { textAt = null; vm.addText(x, y, text, note) }) { Text("Add") } },
            dismissButton = { TextButton(onClick = { textAt = null }) { Text("Cancel") } },
        )
    }
    editItem?.let { id ->
        val item = board.items.firstOrNull { it.id == id }
        if (item == null) editItem = null else {
            var text by remember(id) { mutableStateOf(item.text.orEmpty()) }
            AlertDialog(
                onDismissRequest = { editItem = null },
                title = { Text("Edit text") },
                text = { OutlinedTextField(text, { text = it }, minLines = 3, modifier = Modifier.fillMaxWidth()) },
                confirmButton = { TextButton(onClick = { editItem = null; vm.editItemText(id, text) }) { Text("Save") } },
                dismissButton = { TextButton(onClick = { editItem = null }) { Text("Cancel") } },
            )
        }
    }
}

@Composable
private fun BoardToolRow(vm: BoardViewModel) {
    Row(
        Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 8.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        @Composable
        fun tool(t: BoardTool, icon: androidx.compose.ui.graphics.vector.ImageVector, label: String) {
            IconToggleButton(checked = vm.tool == t, onCheckedChange = { vm.tool = t }) {
                Icon(icon, label, tint = if (vm.tool == t) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        tool(BoardTool.Hand, Icons.Outlined.PanTool, "Move around")
        tool(BoardTool.Select, Icons.Outlined.NearMe, "Select and move")
        tool(BoardTool.Pen, Icons.Outlined.Edit, "Pen")
        tool(BoardTool.Highlighter, Icons.Outlined.Highlight, "Highlighter")
        tool(BoardTool.Eraser, Icons.Outlined.AutoFixHigh, "Eraser")
        tool(BoardTool.Text, Icons.Outlined.TextFields, "Text")
        tool(BoardTool.Note, Icons.AutoMirrored.Outlined.StickyNote2, "Sticky note")
        Box(Modifier.size(1.dp, 28.dp).background(MaterialTheme.colorScheme.outlineVariant))
        val hl = vm.tool == BoardTool.Highlighter
        (if (hl) BOARD_HL_COLORS else BOARD_PEN_COLORS).forEach { css ->
            val selected = if (hl) vm.highlighterColor == css else vm.penColor == css
            Box(
                Modifier.padding(4.dp).size(26.dp)
                    .background(AnnotationPainter.color(css, doubleArrayOf(0.0, 0.0, 0.0)), CircleShape)
                    .border(if (selected) 3.dp else 1.dp, if (selected) MaterialTheme.colorScheme.primary else Desk.colors.divider, CircleShape)
                    .clickable { if (hl) vm.highlighterColor = css else vm.penColor = css },
            )
        }
        if (!hl) listOf(1.2, 2.0, 3.5).forEach { w ->
            TextButton(onClick = { vm.penWidth = w }) {
                Text(when (w) { 1.2 -> "Fine"; 2.0 -> "Medium"; else -> "Bold" }, color = if (vm.penWidth == w) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        IconToggleButton(checked = vm.fingerDraws, onCheckedChange = { vm.fingerDraws = it }) {
            Icon(Icons.Outlined.TouchApp, "Draw with finger", tint = if (vm.fingerDraws) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
private fun SelectionBar(vm: BoardViewModel, onEditText: (String) -> Unit, modifier: Modifier) {
    val b = vm.board ?: return
    val item = b.items.firstOrNull { it.id == vm.selectedItem }
    val pdf = b.pdfs.firstOrNull { it.id == vm.selectedPdf }
    if (item == null && pdf == null) return
    Surface(modifier, tonalElevation = 3.dp, shadowElevation = 4.dp, shape = MaterialTheme.shapes.large) {
        Row(Modifier.padding(horizontal = 8.dp, vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
            if (pdf != null) Text(pdf.name, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(horizontal = 8.dp))
            if (item != null && (item.type == "text" || item.type == "note")) {
                IconButton(onClick = { onEditText(item.id) }) { Icon(Icons.Outlined.TextFields, "Edit text") }
            }
            if (item != null) IconButton(onClick = vm::duplicateSelected) { Icon(Icons.Outlined.ContentCopy, "Duplicate") }
            IconButton(onClick = vm::deleteSelected) { Icon(Icons.Outlined.Delete, if (pdf != null) "Remove PDF from board" else "Delete") }
        }
    }
}

private val headerPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = android.graphics.Color.WHITE; typeface = Typeface.DEFAULT_BOLD }

private fun DrawScope.drawBoard(vm: BoardViewModel, board: com.rohanw.pdfeditor.board.Board, cam: Camera, density: Float) {
    val s = cam.scale * density
    val vw = size.width
    val vh = size.height
    for (p in board.pdfs) {
        val left = p.x.toFloat() * s + cam.x
        val top = p.y.toFloat() * s + cam.y
        val w = p.width.toFloat() * s
        val (tops, total) = vm.pageTops(p)
        val totalPx = total.toFloat() * s
        if (left > vw || left + w < 0 || top > vh || top + totalPx < 0) continue
        val selected = vm.selectedPdf == p.id
        val headerH = OBJECT_HEADER.toFloat() * s
        drawRect(Color(0x14000000), Offset(left + 3, top + 3), Size(w, totalPx))
        drawRect(if (selected) OBJECT_BLUE else Color(0xFF201E1D), Offset(left, top), Size(w, headerH))
        headerPaint.textSize = (13f * s).coerceIn(6f, 40f)
        val name = p.name.removeSuffix(".pdf")
        drawContext.canvas.nativeCanvas.save()
        drawContext.canvas.nativeCanvas.clipRect(left, top, left + w - 44f * s, top + headerH)
        drawContext.canvas.nativeCanvas.drawText(name, left + 10f * s, top + headerH * 0.66f, headerPaint)
        drawContext.canvas.nativeCanvas.restore()
        // resize grip
        drawRect(Color(0x55FFFFFF), Offset(left + w - 30f * s, top + headerH * 0.3f), Size(20f * s, headerH * 0.4f))
        val k = vm.pageScale(p).toFloat()
        val list = vm.pageSizes(p.id)
        tops.forEachIndexed { i, pt ->
            val ptop = pt.toFloat() * s + cam.y
            val ph = list[i].height.toFloat() * k * s
            val pw = list[i].width.toFloat() * k * s
            if (ptop > vh || ptop + ph < 0) return@forEachIndexed
            drawRect(Color.White, Offset(left, ptop), Size(pw, ph))
            vm.pageBitmap(p.id, i, (pw * 1.0f).roundToInt().coerceAtLeast(64))?.let { bmp ->
                drawImage(
                    bmp.asImageBitmap(),
                    srcOffset = IntOffset.Zero, srcSize = IntSize(bmp.width, bmp.height),
                    dstOffset = IntOffset(left.roundToInt(), ptop.roundToInt()), dstSize = IntSize(pw.roundToInt().coerceAtLeast(1), ph.roundToInt().coerceAtLeast(1)),
                )
            }
            val pageNo = i + 1
            translate(left, ptop) {
                p.annotations.forEach { a -> if (a.page == pageNo) drawAnnotation(a, k * s) }
            }
        }
        if (selected) drawRect(OBJECT_BLUE, Offset(left - 2, top - 2), Size(w + 4, totalPx + 4), style = Stroke(2.5f))
    }
    translate(cam.x, cam.y) {
        board.items.forEach { drawAnnotation(it, s) }
        board.items.firstOrNull { it.id == vm.selectedItem }?.let { a ->
            drawRect(
                OBJECT_BLUE, Offset(a.x.toFloat() * s - 4, a.y.toFloat() * s - 4), Size(a.w.toFloat() * s + 8, a.h.toFloat() * s + 8),
                style = Stroke(2f, pathEffect = PathEffect.dashPathEffect(floatArrayOf(10f, 6f))),
            )
        }
    }
}

private fun DrawScope.drawLive(points: List<InkPoint>, cam: Camera, density: Float, highlighter: Boolean, css: String, penWidth: Double) {
    val s = cam.scale * density
    val path = Path()
    points.forEachIndexed { i, p ->
        val x = p.x.toFloat() * s + cam.x
        val y = p.y.toFloat() * s + cam.y
        if (i == 0) path.moveTo(x, y) else path.lineTo(x, y)
    }
    val base = if (highlighter) 14.0 else penWidth
    val avgP = points.mapNotNull { it.p }.takeIf { it.isNotEmpty() }?.average()
    val width = InkMath.strokeWidthForPressure(base, avgP).toFloat() * s
    drawPath(
        path,
        AnnotationPainter.color(css, doubleArrayOf(0.07, 0.09, 0.16), if (highlighter) 0.38f else 1f),
        style = Stroke(max(1f, width), cap = StrokeCap.Round, join = StrokeJoin.Round),
    )
}
