package com.rohanw.pdfeditor.ui.toolbar

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.AutoFixHigh
import androidx.compose.material.icons.outlined.Category
import androidx.compose.material.icons.outlined.DragIndicator
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.EditNote
import androidx.compose.material.icons.outlined.Gesture
import androidx.compose.material.icons.outlined.Highlight
import androidx.compose.material.icons.outlined.NearMe
import androidx.compose.material.icons.outlined.PanTool
import androidx.compose.material.icons.outlined.Star
import androidx.compose.material.icons.outlined.StarBorder
import androidx.compose.material.icons.outlined.StickyNote2
import androidx.compose.material.icons.outlined.TextFields
import androidx.compose.material.icons.outlined.TouchApp
import androidx.compose.material.icons.outlined.UnfoldLess
import androidx.compose.material.icons.outlined.Widgets
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import com.rohanw.pdfeditor.core.InkMath
import com.rohanw.pdfeditor.editor.EditorViewModel
import com.rohanw.pdfeditor.editor.EraserMode
import com.rohanw.pdfeditor.editor.PenPreset
import com.rohanw.pdfeditor.editor.Tool
import com.rohanw.pdfeditor.editor.ToolSettings
import com.rohanw.pdfeditor.ink.PageRegistry
import com.rohanw.pdfeditor.ui.AnnotationPainter
import com.rohanw.pdfeditor.ui.ColorPickerDialog
import com.rohanw.pdfeditor.ui.chromeHit
import kotlin.math.roundToInt

// The desktop's floating edit bar (#editBar:not([data-dock="topbar"]) in the HTML): the active
// tool is filled with the accent and drawn in the bar colour.
private val BarBg = Color(0xFF141414)
private val BarFg = Color(0xFFF4F4F5)
private val BarFgDim = Color(0xFFA1A1AA)
private val BarActive = Color(0xFFC67139)
private val BarLine = Color(0x29FFFFFF)
private val BarThickness = 52.dp
private val BarMargin = 12.dp
private val SnapDistance = 56.dp
private val OptionsGap = 8.dp

private val PEN_WIDTHS = listOf(1.2, 2.0, 3.5)
private val HIGHLIGHT_WIDTHS = listOf(8.0, 14.0, 22.0)

private val Tool.isInk get() = this == Tool.Pen || this == Tool.Highlighter || this == Tool.Shape

private fun hintFor(tool: Tool): String? = when (tool) {
    Tool.Select -> "Tap to select · drag to move · long-press text to copy"
    Tool.Lasso -> "Draw a loop around ink to select it · drag inside the box to move it"
    Tool.ChangeText -> "Tap a line of text to replace it"
    Tool.Sticker, Tool.Redact, Tool.FormText, Tool.FormCheck, Tool.SigField -> "Drag with the pen to place"
    else -> null
}

private fun hasOptions(tool: Tool) = tool.isInk || tool == Tool.Eraser || hintFor(tool) != null

fun pickTool(vm: EditorViewModel, tool: Tool) {
    vm.finishTextEdit()
    if (tool != Tool.Select && tool != Tool.Lasso) vm.select(null)
    vm.cancelLasso()
    vm.textSelection = null
    vm.tool = tool
}

/**
 * The black tool bar over the page area. It docks to an edge or floats where it's dropped (only the
 * grip moves it), and fills the whole page area so it can position itself; empty space passes touches through.
 */
@Composable
fun FloatingToolBar(vm: EditorViewModel, registry: PageRegistry, onImage: () -> Unit, onSignature: () -> Unit) {
    var pickingColor by remember { mutableStateOf(false) }
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val density = LocalDensity.current
        val areaW = constraints.maxWidth.toFloat()
        val areaH = constraints.maxHeight.toFloat()
        val marginPx = with(density) { BarMargin.toPx() }
        val snapPx = with(density) { SnapDistance.toPx() }

        var barSize by remember { mutableStateOf(IntSize.Zero) }
        var drag by remember { mutableStateOf<Offset?>(null) }
        var optionsOpen by remember { mutableStateOf(false) }

        val placement = vm.barPlacement
        val resolved = BarPlacement.resolve(placement, barSize.width.toFloat(), barSize.height.toFloat(), areaW, areaH, marginPx)
        val pos = drag ?: Offset(resolved.x, resolved.y)
        val currentPos by rememberUpdatedState(pos)
        val maxLen = with(density) { BarPlacement.maxLength(placement, areaW, areaH, marginPx).toDp() }

        LaunchedEffect(vm.tool) { optionsOpen = false }

        val dragHandle = Modifier.pointerInput(areaW, areaH) {
            detectDragGestures(
                onDragStart = { drag = currentPos; optionsOpen = false },
                onDragEnd = {
                    drag?.let { d ->
                        vm.barPlacement = BarPlacement.snap(
                            d.x, d.y, barSize.width.toFloat(), barSize.height.toFloat(),
                            areaW, areaH, snapPx, vm.barPlacement.vertical,
                        )
                    }
                    drag = null
                },
                onDragCancel = { drag = null },
                onDrag = { change, amount ->
                    change.consume()
                    val d = (drag ?: currentPos) + amount
                    drag = Offset(
                        d.x.coerceIn(0f, (areaW - barSize.width).coerceAtLeast(0f)),
                        d.y.coerceIn(0f, (areaH - barSize.height).coerceAtLeast(0f)),
                    )
                },
            )
        }

        Box(
            Modifier
                .offset { IntOffset(pos.x.roundToInt(), pos.y.roundToInt()) }
                .onSizeChanged { barSize = it }
                .chromeHit(registry, "toolBar"),
        ) {
            if (vm.barCollapsed) {
                CollapsedDot(vm, dragHandle) { vm.barCollapsed = false }
            } else {
                Bar(
                    vm = vm,
                    registry = registry,
                    vertical = placement.vertical,
                    maxLength = maxLen,
                    dragHandle = dragHandle,
                    onToolTapped = { tool ->
                        if (vm.tool == tool) {
                            if (hasOptions(tool)) optionsOpen = !optionsOpen
                        } else {
                            pickTool(vm, tool)
                        }
                    },
                    onToggleOptions = { optionsOpen = !optionsOpen },
                    onAddColor = { pickingColor = true },
                    onCollapse = { optionsOpen = false; vm.barCollapsed = true },
                    onImage = onImage,
                    onSignature = onSignature,
                )
            }
        }

        if (optionsOpen && drag == null && !vm.barCollapsed && hasOptions(vm.tool)) {
            var panelSize by remember { mutableStateOf(IntSize.Zero) }
            val gapPx = with(density) { OptionsGap.toPx() }
            val at = optionsPosition(
                placement, pos, barSize, panelSize, areaW, areaH, gapPx,
            )
            Surface(
                color = BarBg,
                contentColor = BarFg,
                shape = RoundedCornerShape(16.dp),
                shadowElevation = 8.dp,
                modifier = Modifier
                    .offset { IntOffset(at.x.roundToInt(), at.y.roundToInt()) }
                    .onSizeChanged { panelSize = it }
                    .widthIn(max = 320.dp)
                    .chromeHit(registry, "toolOptions"),
            ) {
                ToolOptionsPanel(vm)
            }
        }
    }

    if (pickingColor) {
        ColorPickerDialog(
            initial = vm.activeColor,
            title = if (vm.tool == Tool.Highlighter) "Add highlighter colour" else "Add pen colour",
            onDismiss = { pickingColor = false },
            onPick = { vm.addPaletteColor(it); pickingColor = false },
        )
    }
}

/** The options panel sits beside the bar on the side facing the page, clamped inside the area. */
private fun optionsPosition(
    p: Placement, bar: Offset, barSize: IntSize, panel: IntSize, areaW: Float, areaH: Float, gap: Float,
): Offset {
    val bw = barSize.width.toFloat()
    val bh = barSize.height.toFloat()
    val pw = panel.width.toFloat()
    val ph = panel.height.toFloat()
    val side = when (p.dock) {
        Dock.LEFT -> Dock.RIGHT
        Dock.RIGHT -> Dock.LEFT
        Dock.TOP -> Dock.BOTTOM
        Dock.BOTTOM -> Dock.TOP
        Dock.FLOAT -> if (p.vertical) {
            if (bar.x + bw + gap + pw <= areaW) Dock.RIGHT else Dock.LEFT
        } else {
            if (bar.y + bh + gap + ph <= areaH) Dock.BOTTOM else Dock.TOP
        }
    }
    val raw = when (side) {
        Dock.RIGHT -> Offset(bar.x + bw + gap, bar.y)
        Dock.LEFT -> Offset(bar.x - gap - pw, bar.y)
        Dock.BOTTOM -> Offset(bar.x, bar.y + bh + gap)
        else -> Offset(bar.x, bar.y - gap - ph)
    }
    return Offset(
        raw.x.coerceIn(0f, (areaW - pw).coerceAtLeast(0f)),
        raw.y.coerceIn(0f, (areaH - ph).coerceAtLeast(0f)),
    )
}

@Composable
private fun Bar(
    vm: EditorViewModel,
    registry: PageRegistry,
    vertical: Boolean,
    maxLength: androidx.compose.ui.unit.Dp,
    dragHandle: Modifier,
    onToolTapped: (Tool) -> Unit,
    onToggleOptions: () -> Unit,
    onAddColor: () -> Unit,
    onCollapse: () -> Unit,
    onImage: () -> Unit,
    onSignature: () -> Unit,
) {
    Surface(
        color = BarBg,
        contentColor = BarFg,
        shape = RoundedCornerShape(16.dp),
        shadowElevation = 8.dp,
    ) {
        val items: @Composable () -> Unit = {
            BarTools(vm, registry, vertical, onToolTapped, onToggleOptions, onImage, onSignature)
            if (vm.tool.isInk) {
                BarDivider(vertical)
                val palette = vm.activePalette
                palette.forEach { c ->
                    BarSwatch(
                        c,
                        selected = vm.activeColor.equals(c, ignoreCase = true),
                        onRemove = if (palette.size > 1) ({ vm.removePaletteColor(c) }) else null,
                        registry = registry,
                    ) { vm.setActiveColor(c) }
                }
                BarButton(Icons.Outlined.Add, "Add a colour", selected = false, onClick = onAddColor)
            }
            if (vm.favorites.isNotEmpty()) {
                BarDivider(vertical)
                val current = vm.currentPreset()
                vm.favorites.forEach { p ->
                    FavoritePen(
                        p,
                        selected = p == current,
                        registry = registry,
                        onClick = { vm.applyFavorite(p) },
                        onRemove = { vm.removeFavorite(p) },
                    )
                }
            }
        }
        val trailing: @Composable () -> Unit = {
            BarDivider(vertical)
            BarButton(Icons.Outlined.TouchApp, if (vm.fingerDraws) "Finger draws: on" else "Finger draws: off", selected = vm.fingerDraws) {
                vm.fingerDraws = !vm.fingerDraws
            }
            BarButton(Icons.Outlined.UnfoldLess, "Shrink tool bar", selected = false, onClick = onCollapse)
        }
        if (vertical) {
            Column(
                Modifier.width(BarThickness).heightIn(max = maxLength).padding(vertical = 4.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Grip(dragHandle, vertical = true)
                Column(
                    Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) { items() }
                trailing()
            }
        } else {
            Row(
                Modifier.height(BarThickness).widthIn(max = maxLength).padding(horizontal = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Grip(dragHandle, vertical = false)
                Row(
                    Modifier.weight(1f, fill = false).horizontalScroll(rememberScrollState()),
                    verticalAlignment = Alignment.CenterVertically,
                ) { items() }
                trailing()
            }
        }
    }
}

@Composable
private fun BarTools(
    vm: EditorViewModel,
    registry: PageRegistry,
    vertical: Boolean,
    onToolTapped: (Tool) -> Unit,
    onToggleOptions: () -> Unit,
    onImage: () -> Unit,
    onSignature: () -> Unit,
) {
    @Composable
    fun tool(t: Tool, icon: ImageVector, label: String) =
        BarButton(icon, label, selected = vm.tool == t) { onToolTapped(t) }

    tool(Tool.Hand, Icons.Outlined.PanTool, "Scroll")
    tool(Tool.Select, Icons.Outlined.NearMe, "Select")
    tool(Tool.Lasso, Icons.Outlined.Gesture, "Lasso select")
    tool(Tool.Pen, Icons.Outlined.Edit, "Pen")
    tool(Tool.Highlighter, Icons.Outlined.Highlight, "Highlighter")
    tool(Tool.Eraser, Icons.Outlined.AutoFixHigh, "Eraser")
    ShapeButton(vm, registry, onToggleOptions)
    tool(Tool.Text, Icons.Outlined.TextFields, "Text")
    @Suppress("DEPRECATION")
    tool(Tool.Note, Icons.Outlined.StickyNote2, "Note")
    tool(Tool.ChangeText, Icons.Outlined.EditNote, "Change text")
    MoreToolsButton(vm, registry, onImage, onSignature)
}

@Composable
private fun ShapeButton(vm: EditorViewModel, registry: PageRegistry, onToggleOptions: () -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box {
        BarButton(Icons.Outlined.Category, "Shapes", selected = vm.tool == Tool.Shape) { open = true }
        DropdownMenu(
            expanded = open,
            onDismissRequest = { open = false },
            modifier = Modifier.chromeHit(registry, "shapeMenu"),
        ) {
            val labels = mapOf(
                "line" to "Line", "arrow" to "Arrow", "doublearrow" to "Double arrow", "rect" to "Rectangle",
                "ellipse" to "Ellipse", "triangle" to "Triangle", "diamond" to "Diamond", "star" to "Star",
            )
            InkMath.SHAPE_KINDS.forEach { kind ->
                DropdownMenuItem(text = { Text(labels[kind] ?: kind) }, onClick = {
                    vm.shapeKind = kind
                    pickTool(vm, Tool.Shape)
                    open = false
                })
            }
            if (vm.tool == Tool.Shape) {
                HorizontalDivider()
                DropdownMenuItem(text = { Text("Line width…") }, onClick = { open = false; onToggleOptions() })
            }
        }
    }
}

@Composable
private fun MoreToolsButton(vm: EditorViewModel, registry: PageRegistry, onImage: () -> Unit, onSignature: () -> Unit) {
    var open by remember { mutableStateOf(false) }
    val boxTools = listOf(
        Tool.Sticker to "Study sticker", Tool.Redact to "Redaction box", Tool.FormText to "Form text field",
        Tool.FormCheck to "Form checkbox", Tool.SigField to "Signature field",
    )
    Box {
        BarButton(Icons.Outlined.Widgets, "More tools", selected = vm.tool.dragRect) { open = true }
        DropdownMenu(
            expanded = open,
            onDismissRequest = { open = false },
            modifier = Modifier.chromeHit(registry, "moreToolsMenu"),
        ) {
            boxTools.forEach { (tool, label) ->
                DropdownMenuItem(text = { Text(label) }, onClick = { pickTool(vm, tool); open = false })
            }
            HorizontalDivider()
            DropdownMenuItem(text = { Text("Image…") }, onClick = { open = false; onImage() })
            DropdownMenuItem(text = { Text("Signature…") }, onClick = { open = false; onSignature() })
        }
    }
}

@Composable
private fun BarButton(
    icon: ImageVector,
    label: String,
    selected: Boolean,
    onLongClick: (() -> Unit)? = null,
    onClick: () -> Unit,
) {
    Box(
        Modifier
            .padding(2.dp)
            .size(42.dp)
            .clip(CircleShape)
            .background(if (selected) BarActive else Color.Transparent)
            .combinedClickable(onClick = onClick, onLongClick = onLongClick, onClickLabel = label)
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, null, tint = if (selected) BarBg else BarFg, modifier = Modifier.size(22.dp))
    }
}

@Composable
private fun Grip(dragHandle: Modifier, vertical: Boolean) {
    Box(
        Modifier
            .size(if (vertical) BarThickness else 30.dp, if (vertical) 30.dp else BarThickness)
            .then(dragHandle)
            .semantics { contentDescription = "Move tool bar" },
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            Icons.Outlined.DragIndicator, null, tint = BarFgDim,
            modifier = Modifier.size(20.dp).rotate(if (vertical) 90f else 0f),
        )
    }
}

@Composable
private fun BarDivider(vertical: Boolean) {
    Box(
        Modifier
            .padding(4.dp)
            .size(if (vertical) 28.dp else 1.dp, if (vertical) 1.dp else 28.dp)
            .background(BarLine),
    )
}

/** Colour dot on the dark bar; long-press removes it when [onRemove] is set. */
@Composable
private fun BarSwatch(
    css: String,
    selected: Boolean,
    onRemove: (() -> Unit)?,
    registry: PageRegistry,
    onClick: () -> Unit,
) {
    val color = AnnotationPainter.color(css, doubleArrayOf(0.0, 0.0, 0.0))
    var menu by remember { mutableStateOf(false) }
    Box {
        Box(
            Modifier
                .padding(5.dp)
                .size(32.dp)
                .border(if (selected) 3.dp else 1.dp, if (selected) BarFg else BarLine, CircleShape)
                .padding(if (selected) 5.dp else 2.dp)
                .background(color, CircleShape)
                .combinedClickable(onClick = onClick, onLongClick = onRemove?.let { { menu = true } }, onClickLabel = "Use colour $css"),
        )
        if (onRemove != null) {
            DropdownMenu(
                expanded = menu,
                onDismissRequest = { menu = false },
                modifier = Modifier.chromeHit(registry, "swatchMenu-$css"),
            ) {
                DropdownMenuItem(text = { Text("Remove colour") }, onClick = { menu = false; onRemove() })
            }
        }
    }
}

/** A saved pen: tap to switch to it, long-press to remove it. */
@Composable
private fun FavoritePen(
    p: PenPreset,
    selected: Boolean,
    registry: PageRegistry,
    onClick: () -> Unit,
    onRemove: () -> Unit,
) {
    var menu by remember { mutableStateOf(false) }
    val color = AnnotationPainter.color(p.color, doubleArrayOf(0.0, 0.0, 0.0))
    Box {
        Box(
            Modifier
                .padding(3.dp)
                .size(40.dp)
                .background(if (selected) Color(0x33FFFFFF) else Color.Transparent, CircleShape)
                .border(if (selected) 2.dp else 1.dp, if (selected) BarFg else BarLine, CircleShape)
                .combinedClickable(onClick = onClick, onLongClick = { menu = true }, onClickLabel = "Use this pen", onLongClickLabel = "Remove"),
            contentAlignment = Alignment.Center,
        ) {
            if (p.highlighter) {
                val h = (6 + 12 * (p.width / 22.0)).coerceIn(6.0, 20.0).dp
                Box(Modifier.size(22.dp, h).background(color.copy(alpha = 0.7f), RoundedCornerShape(3.dp)))
            } else {
                val d = (8 + 12 * (p.width / 3.5)).coerceIn(8.0, 22.0).dp
                Box(Modifier.size(d).background(color, CircleShape))
            }
        }
        DropdownMenu(
            expanded = menu,
            onDismissRequest = { menu = false },
            modifier = Modifier.chromeHit(registry, "favoriteMenu-${p.color}-${p.width}"),
        ) {
            DropdownMenuItem(text = { Text("Remove favourite") }, onClick = { menu = false; onRemove() })
        }
    }
}

/** The shrunk bar: one dark dot showing the current colour. Tap to expand, drag to move. */
@Composable
private fun CollapsedDot(vm: EditorViewModel, dragHandle: Modifier, onExpand: () -> Unit) {
    val css = if (vm.tool == Tool.Highlighter) vm.highlighterColor else vm.penColor
    val color = AnnotationPainter.color(css, doubleArrayOf(0.0, 0.0, 0.0))
    Surface(color = BarBg, shape = CircleShape, shadowElevation = 8.dp) {
        Box(
            Modifier
                .size(48.dp)
                .then(dragHandle)
                .clickable(onClickLabel = "Show tool bar", onClick = onExpand)
                .semantics { contentDescription = "Show tool bar" },
            contentAlignment = Alignment.Center,
        ) {
            Box(Modifier.size(22.dp).background(color, CircleShape).border(1.dp, BarLine, CircleShape))
        }
    }
}

/** What used to be the second toolbar row: settings for the active tool. */
@Composable
private fun ToolOptionsPanel(vm: EditorViewModel) {
    Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        when {
            vm.tool.isInk -> {
                val highlighter = vm.tool == Tool.Highlighter
                Text("Width", style = MaterialTheme.typography.labelMedium, color = BarFgDim)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    if (highlighter) {
                        HIGHLIGHT_WIDTHS.forEach { w -> WidthDot(w, maxW = 22.0, selected = vm.highlighterWidth == w) { vm.highlighterWidth = w } }
                    } else {
                        PEN_WIDTHS.forEach { w -> WidthDot(w, maxW = 3.5, selected = vm.penWidth == w) { vm.penWidth = w } }
                    }
                }
                if (highlighter) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("Snap to text", style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f))
                        Switch(vm.highlightSnapToText, { vm.highlightSnapToText = it })
                    }
                }
                val saved = vm.currentPreset()?.let { it in vm.favorites } == true
                Row(
                    Modifier
                        .clip(RoundedCornerShape(18.dp))
                        .clickable(enabled = !saved, onClick = vm::saveFavorite)
                        .padding(horizontal = 10.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(if (saved) Icons.Outlined.Star else Icons.Outlined.StarBorder, null, Modifier.size(18.dp), tint = BarFg)
                    Spacer(Modifier.width(6.dp))
                    Text(if (saved) "Saved as a favourite" else "Save pen as a favourite")
                }
            }
            vm.tool == Tool.Eraser -> {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    DarkChip("Whole object", vm.eraserMode == EraserMode.Stroke) { vm.eraserMode = EraserMode.Stroke }
                    DarkChip("Partial", vm.eraserMode == EraserMode.Partial) { vm.eraserMode = EraserMode.Partial }
                }
                Text("Size", style = MaterialTheme.typography.labelMedium, color = BarFgDim)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Slider(
                        value = vm.eraserRadius.toFloat(),
                        onValueChange = { vm.eraserRadius = it.toDouble() },
                        valueRange = ToolSettings.ERASER_MIN.toFloat()..ToolSettings.ERASER_MAX.toFloat(),
                        colors = SliderDefaults.colors(thumbColor = BarFg, activeTrackColor = BarFg, inactiveTrackColor = BarLine),
                        modifier = Modifier.width(190.dp),
                    )
                    Box(Modifier.size(48.dp), contentAlignment = Alignment.Center) {
                        val d = (4 + 40 * (vm.eraserRadius / ToolSettings.ERASER_MAX)).dp
                        Box(Modifier.size(d).border(1.5.dp, BarFg, CircleShape))
                    }
                }
            }
            else -> hintFor(vm.tool)?.let { Text(it, style = MaterialTheme.typography.bodyMedium) }
        }
    }
}

@Composable
private fun WidthDot(width: Double, maxW: Double, selected: Boolean, onClick: () -> Unit) {
    Box(
        Modifier
            .padding(3.dp)
            .size(40.dp)
            .clip(CircleShape)
            .background(if (selected) BarActive else Color.Transparent)
            .clickable(onClickLabel = "Width $width", onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        val d = (6 + 14 * (width / maxW)).dp
        Box(Modifier.size(d).background(if (selected) BarBg else BarFg, CircleShape))
    }
}

@Composable
private fun DarkChip(label: String, selected: Boolean, onClick: () -> Unit) {
    Box(
        Modifier
            .clip(RoundedCornerShape(16.dp))
            .background(if (selected) BarActive else Color.Transparent)
            .border(1.dp, if (selected) BarActive else BarLine, RoundedCornerShape(16.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 7.dp),
    ) {
        Text(label, style = MaterialTheme.typography.labelLarge, color = if (selected) BarBg else BarFg)
    }
}
