package com.rohanw.pdfeditor.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Redo
import androidx.compose.material.icons.automirrored.outlined.RotateLeft
import androidx.compose.material.icons.automirrored.outlined.RotateRight
import androidx.compose.material.icons.automirrored.outlined.Undo
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.FlipToFront
import androidx.compose.material.icons.outlined.FolderOpen
import androidx.compose.material.icons.outlined.KeyboardArrowDown
import androidx.compose.material.icons.outlined.KeyboardArrowUp
import androidx.compose.material.icons.outlined.Menu
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.School
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.TextFields
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.rohanw.pdfeditor.core.Edits
import com.rohanw.pdfeditor.editor.DocState
import com.rohanw.pdfeditor.editor.EditorEvent
import com.rohanw.pdfeditor.editor.EditorViewModel
import com.rohanw.pdfeditor.ink.PageRegistry
import com.rohanw.pdfeditor.pdf.StampPosition
import com.rohanw.pdfeditor.ui.theme.Desk
import com.rohanw.pdfeditor.ui.toolbar.FloatingToolBar

/** Things that need an Activity (system pickers). */
class EditorActions(
    val open: () -> Unit,
    val saveAs: () -> Unit,
    val pickImage: () -> Unit,
    val extract: (String) -> Unit,
    val split: (String?) -> Unit,
    val merge: () -> Unit,
    val home: () -> Unit,
    val saveSearchable: () -> Unit,
    val exportImages: (spec: String, jpeg: Boolean, scale: Float) -> Unit,
    val compare: () -> Unit,
    val convert: ConvertActions,
    val exportStudy: (String) -> Unit,
)

private enum class Prompt { Extract, Split, PageNumbers, Bates }

@Composable
fun EditorScreen(vm: EditorViewModel, registry: PageRegistry, actions: EditorActions) {
    val snackbar = remember { SnackbarHostState() }
    LaunchedEffect(vm) {
        vm.events.collect { e ->
            when (e) {
                is EditorEvent.Message -> snackbar.showSnackbar(e.text)
                EditorEvent.RequestSaveAs -> actions.saveAs()
                is EditorEvent.ScrollTo, is EditorEvent.SaveNewPdf -> Unit
            }
        }
    }
    var createOpen by remember { mutableStateOf(false) }
    var exportOpen by remember { mutableStateOf(false) }
    var studyOpen by rememberSaveable { mutableStateOf(false) }
    val state = vm.docState
    val (canUndo, canRedo) = vm.historyState()
    var menuOpen by remember { mutableStateOf(false) }
    var drawerOpen by rememberSaveable { mutableStateOf(false) }
    var searchOpen by remember { mutableStateOf(false) }
    var signatureOpen by remember { mutableStateOf(false) }
    var pageMenu by remember { mutableStateOf<Int?>(null) }
    var prompt by remember { mutableStateOf<Prompt?>(null) }
    var confirmRedact by remember { mutableStateOf(false) }

    Scaffold(
        topBar = {
            CompactTopBar {
                if (state is DocState.Ready) {
                    BarIcon(Icons.Outlined.Menu, "Pages and outline", active = drawerOpen) { drawerOpen = !drawerOpen }
                }
                Breadcrumb(
                    title = (state as? DocState.Ready)?.title,
                    onHome = actions.home,
                    modifier = Modifier.weight(1f).padding(horizontal = 6.dp),
                )
                if (state is DocState.Ready) {
                    SavePill(saving = vm.saving, dirty = vm.dirty, onSave = vm::save, onSaveAs = actions.saveAs)
                    Spacer(Modifier.width(6.dp))
                    BarIcon(Icons.Outlined.Search, "Find", active = searchOpen) { searchOpen = !searchOpen; if (!searchOpen) vm.clearSearch() }
                    BarIcon(Icons.Outlined.School, "Study and AI tools", active = studyOpen) { studyOpen = !studyOpen }
                    BarIcon(Icons.AutoMirrored.Outlined.Undo, "Undo", enabled = canUndo, onClick = vm::undo)
                    BarIcon(Icons.AutoMirrored.Outlined.Redo, "Redo", enabled = canRedo, onClick = vm::redo)
                }
                BarIcon(Icons.Outlined.FolderOpen, "Open", onClick = actions.open)
                Box {
                    BarIcon(Icons.Outlined.MoreVert, "More") { menuOpen = true }
                    DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }) {
                        val ready = state is DocState.Ready
                        @Composable
                        fun item(label: String, enabled: Boolean = ready, run: () -> Unit) =
                            DropdownMenuItem(text = { Text(label) }, enabled = enabled, onClick = { menuOpen = false; run() })
                        item("Home", enabled = true) { actions.home() }
                        item("Save as…") { actions.saveAs() }
                        HorizontalDivider()
                        item("Insert image…") { actions.pickImage() }
                        item("Signature…") { signatureOpen = true }
                        HorizontalDivider()
                        item("Add a PDF at the end…") { actions.merge() }
                        item("Save pages as new PDF…") { prompt = Prompt.Extract }
                        item("Split into files…") { prompt = Prompt.Split }
                        item("Add page numbers…") { prompt = Prompt.PageNumbers }
                        item("Add Bates numbers…") { prompt = Prompt.Bates }
                        HorizontalDivider()
                        item("Apply redactions…", enabled = ready && vm.redactionCount > 0) { confirmRedact = true }
                        if (vm.formFields.isNotEmpty()) {
                            item(if (vm.showFormFields) "Form fields: shown" else "Form fields: hidden") { vm.showFormFields = !vm.showFormFields }
                        }
                        HorizontalDivider()
                        item("Recognise text in scanned pages") { vm.ocrAll() }
                        item("Save searchable copy…", enabled = ready && vm.ocrPages.isNotEmpty()) { actions.saveSearchable() }
                        item(if (vm.autoOcr) "Auto-recognise: on" else "Auto-recognise: off", enabled = true) { vm.autoOcr = !vm.autoOcr }
                        HorizontalDivider()
                        item("Save pages as images…") { exportOpen = true }
                        item("Compare with another PDF…") { actions.compare() }
                        item("Create a PDF from images, Markdown or HTML…", enabled = true) { createOpen = true }
                    }
                }
            }
        },
        snackbarHost = { SnackbarHost(snackbar) },
    ) { padding ->
        Column(Modifier.padding(padding).fillMaxSize()) {
            if (state is DocState.Ready) {
                if (vm.pageOpRunning) LinearProgressIndicator(Modifier.fillMaxWidth())
                val progress = vm.ocrProgress
                val busy = vm.ocrBusyPage
                if (progress != null || busy != null) {
                    Text(
                        if (progress != null) "Recognising text: ${progress.first} of ${progress.second} pages" else "Recognising text on page $busy…",
                        style = MaterialTheme.typography.bodySmall,
                        modifier = Modifier.padding(horizontal = 16.dp, vertical = 2.dp),
                    )
                }
                if (searchOpen) SearchBar(vm) { searchOpen = false; vm.clearSearch() }
                HorizontalDivider()
            }
            ConvertingLine(vm)
            Row(Modifier.weight(1f).fillMaxWidth()) {
                Box(
                    Modifier.weight(1f).fillMaxSize().background(Desk.colors.workspace)
                        .edgeSwipeToOpen(enabled = state is DocState.Ready && !drawerOpen) { drawerOpen = true },
                    contentAlignment = Alignment.Center,
                ) {
                    when (state) {
                        DocState.Empty -> Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            Text("No PDF open", style = MaterialTheme.typography.titleMedium)
                            Button(onClick = actions.open, modifier = Modifier.padding(top = 16.dp)) { Text("Open a PDF") }
                        }
                        DocState.Loading -> CircularProgressIndicator()
                        is DocState.Error -> Text(state.message, modifier = Modifier.padding(24.dp))
                        is DocState.NeedsPassword -> PasswordDialog(state.wrong, onSubmit = { vm.open(state.uri, it) })
                        is DocState.Ready -> {
                            PageViewer(vm, state, registry)
                            EdgeSwipeExclusion(Modifier.align(Alignment.CenterStart))
                            if (vm.selectedIds.isNotEmpty() || vm.textSelection != null) {
                                Column(
                                    Modifier
                                        .align(Alignment.BottomCenter)
                                        .padding(bottom = 20.dp)
                                        .chromeHit(registry, "selectionBars"),
                                ) {
                                    if (vm.selectedIds.isNotEmpty()) SelectionBar(vm)
                                    if (vm.textSelection != null) TextSelectionBar(vm)
                                }
                            }
                            FloatingToolBar(vm, registry, onImage = actions.pickImage, onSignature = { signatureOpen = true })
                            PagesDrawer(drawerOpen, vm, state, registry, onPageMenu = { pageMenu = it }, onClose = { drawerOpen = false })
                        }
                    }
                }
                if (state is DocState.Ready && studyOpen) {
                    StudyPanel(vm, onExportMarkdown = { actions.exportStudy(vm.study.studyFileName()) }, onClose = { studyOpen = false })
                }
            }
        }
    }

    if (signatureOpen) {
        SignatureChooser(
            vm,
            onDismiss = { signatureOpen = false },
            onPlaced = { signatureOpen = false },
        )
    }
    pageMenu?.let { index ->
        PageMenuDialog(vm, index, (state as? DocState.Ready)?.sizes?.size ?: 0) { pageMenu = null }
    }
    prompt?.let { p ->
        PromptDialog(p, vm, actions) { prompt = null }
    }
    if (createOpen) CreatePdfDialog(actions.convert) { createOpen = false }
    if (exportOpen) {
        ExportImagesDialog((state as? DocState.Ready)?.sizes?.size ?: 0, onDismiss = { exportOpen = false }, onConfirm = actions.exportImages)
    }
    vm.compareResult?.let { CompareDialog(it, onDismiss = vm::dismissCompare) }
    vm.editingField?.let { f ->
        FormFieldDialog(f, onDismiss = { vm.editingField = null }, onSet = { v -> vm.setFormValue(f.widget.name, v) })
    }
    if (confirmRedact) {
        AlertDialog(
            onDismissRequest = { confirmRedact = false },
            title = { Text("Apply redactions?") },
            text = {
                Text(
                    "Pages with redaction boxes become flat images, so the covered text can't be copied or recovered. " +
                        "Other text on those pages also stops being selectable. You can undo until you save.",
                )
            },
            confirmButton = { TextButton(onClick = { confirmRedact = false; vm.applyRedactions() }) { Text("Redact") } },
            dismissButton = { TextButton(onClick = { confirmRedact = false }) { Text("Cancel") } },
        )
    }
}

@Composable
private fun PasswordDialog(wrong: Boolean, onSubmit: (String) -> Unit) {
    var text by remember { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = {},
        title = { Text("Password required") },
        text = {
            Column {
                if (wrong) Text("That password didn't work.", color = MaterialTheme.colorScheme.error)
                OutlinedTextField(text, { text = it }, singleLine = true, visualTransformation = PasswordVisualTransformation(), label = { Text("Password") })
            }
        },
        confirmButton = { TextButton(onClick = { onSubmit(text) }) { Text("Open") } },
    )
}

/* ------------------------------------------------------------------ top bar */

/** One slim 44 dp row in place of the Material TopAppBar, styled like the desktop's #toolbar. */
@Composable
private fun CompactTopBar(content: @Composable RowScope.() -> Unit) {
    val d = Desk.colors
    Surface(color = d.bg, contentColor = d.text) {
        Column {
            Row(
                Modifier
                    .fillMaxWidth()
                    .windowInsetsPadding(WindowInsets.statusBars.union(WindowInsets.displayCutout).only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal))
                    .height(44.dp)
                    .padding(horizontal = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                content = content,
            )
            HorizontalDivider(color = d.divider)
        }
    }
}

/** The desktop's .icon-btn: a plain circle that fills with the accent while its panel is open. */
@Composable
private fun BarIcon(
    icon: ImageVector,
    label: String,
    enabled: Boolean = true,
    active: Boolean = false,
    onClick: () -> Unit,
) {
    val d = Desk.colors
    val tint = when {
        active -> d.bg
        enabled -> d.text
        else -> d.text.copy(alpha = 0.38f)
    }
    Box(Modifier.size(40.dp), contentAlignment = Alignment.Center) {
        Box(
            Modifier
                .size(36.dp)
                .clip(CircleShape)
                .background(if (active) d.accent else Color.Transparent)
                .clickable(enabled = enabled, onClickLabel = label, onClick = onClick)
                .semantics { contentDescription = label },
            contentAlignment = Alignment.Center,
        ) {
            Icon(icon, null, Modifier.size(21.dp), tint = tint)
        }
    }
}

/** "Home › file.pdf", like the desktop's .docCrumb. */
@Composable
private fun Breadcrumb(title: String?, onHome: () -> Unit, modifier: Modifier = Modifier) {
    val d = Desk.colors
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        Text(
            "Home",
            style = MaterialTheme.typography.labelLarge,
            color = d.muted,
            modifier = Modifier
                .clip(CircleShape)
                .clickable(onClickLabel = "Go to Home", onClick = onHome)
                .padding(horizontal = 8.dp, vertical = 5.dp),
        )
        if (title != null) {
            Text("›", color = d.muted, modifier = Modifier.padding(horizontal = 2.dp))
            Text(
                title,
                style = MaterialTheme.typography.labelLarge,
                color = d.text,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(horizontal = 6.dp),
            )
        }
    }
}

/** The desktop's #saveStatus pill. Tapping saves pending edits, or offers Save as when clean. */
@Composable
private fun SavePill(saving: Boolean, dirty: Boolean, onSave: () -> Unit, onSaveAs: () -> Unit) {
    val d = Desk.colors
    val (dot, label) = when {
        saving -> Color(0xFF2563EB) to "Saving…"
        dirty -> Color(0xFFD97706) to "Save"
        else -> Color(0xFF16A34A) to "Saved"
    }
    val pulse = if (saving) {
        val t = rememberInfiniteTransition(label = "save")
        t.animateFloat(1f, 0.35f, infiniteRepeatable(tween(700), RepeatMode.Reverse), label = "dot").value
    } else 1f
    Row(
        Modifier
            .clip(CircleShape)
            .background(d.surface)
            .border(1.dp, d.divider, CircleShape)
            .clickable(enabled = !saving, onClickLabel = if (dirty) "Save" else "Save as") { if (dirty) onSave() else onSaveAs() }
            .padding(horizontal = 11.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(8.dp).background(dot.copy(alpha = pulse), CircleShape))
        Spacer(Modifier.width(7.dp))
        Text(label, style = MaterialTheme.typography.labelMedium, color = d.text)
    }
}

/** A colour dot; when [onRemove] is set, long-press offers to remove it from the palette. */
@Composable
private fun Swatch(css: String, selected: Boolean, onRemove: (() -> Unit)? = null, onClick: () -> Unit) {
    val color = AnnotationPainter.color(css, doubleArrayOf(0.0, 0.0, 0.0))
    var menu by remember { mutableStateOf(false) }
    Box {
        Box(
            Modifier.padding(3.dp).size(30.dp).background(color, CircleShape)
                .border(if (selected) 3.dp else 1.dp, if (selected) MaterialTheme.colorScheme.primary else Desk.colors.divider, CircleShape)
                .combinedClickable(onClick = onClick, onLongClick = onRemove?.let { { menu = true } }),
        )
        if (onRemove != null) {
            DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                DropdownMenuItem(text = { Text("Remove colour") }, onClick = { menu = false; onRemove() })
            }
        }
    }
}

/* ------------------------------------------------------------------ search and floating bars */

@Composable
private fun SearchBar(vm: EditorViewModel, onClose: () -> Unit) {
    var query by remember { mutableStateOf("") }
    Surface(color = Desk.colors.bg) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            OutlinedTextField(
                query,
                { query = it; vm.search(it) },
                singleLine = true,
                placeholder = { Text("Find in document") },
                shape = CircleShape,
                modifier = Modifier.weight(1f),
            )
            val n = vm.searchResults.size
            Text(
                when {
                    vm.searching && n == 0 -> "Searching…"
                    n == 0 -> ""
                    else -> "${vm.searchIndex + 1} of $n"
                },
                modifier = Modifier.padding(horizontal = 12.dp),
                style = MaterialTheme.typography.bodyMedium,
            )
            IconButton(onClick = { vm.nextResult(-1) }, enabled = n > 0) { Icon(Icons.Outlined.KeyboardArrowUp, "Previous") }
            IconButton(onClick = { vm.nextResult(1) }, enabled = n > 0) { Icon(Icons.Outlined.KeyboardArrowDown, "Next") }
            IconButton(onClick = onClose) { Icon(Icons.Outlined.Close, "Close search") }
        }
    }
}

@Composable
private fun FloatingBar(content: @Composable () -> Unit) {
    Surface(
        shape = RoundedCornerShape(16.dp),
        color = Desk.colors.panel,
        border = BorderStroke(1.dp, Desk.colors.divider),
        shadowElevation = 6.dp,
        modifier = Modifier.padding(4.dp),
    ) {
        Row(Modifier.padding(horizontal = 8.dp, vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) { content() }
    }
}

@Composable
private fun SelectionBar(vm: EditorViewModel) {
    val sel = vm.selected
    FloatingBar {
        IconButton(onClick = vm::deleteSelected) { Icon(Icons.Outlined.Delete, "Delete") }
        IconButton(onClick = vm::duplicateSelected) { Icon(Icons.Outlined.ContentCopy, "Duplicate") }
        IconButton(onClick = vm::bringSelectedToFront) { Icon(Icons.Outlined.FlipToFront, "Bring to front") }
        sel.singleOrNull()?.takeIf { Edits.isTextual(it) }?.let { a ->
            IconButton(onClick = { vm.beginTextEdit(a.id) }) { Icon(Icons.Outlined.TextFields, "Edit text") }
        }
        if (sel.any { Edits.recolorable(it) }) {
            Spacer(Modifier.width(6.dp))
            val palette = if (sel.all { it.type == "highlight" || it.highlighter }) vm.highlighterPalette else vm.penPalette
            palette.forEach { c -> Swatch(c, selected = sel.all { it.color == c }) { vm.recolorSelected(c) } }
        }
        IconButton(onClick = { vm.select(null) }) { Icon(Icons.Outlined.Close, "Deselect") }
    }
}

@Composable
private fun TextSelectionBar(vm: EditorViewModel) {
    val context = LocalContext.current
    FloatingBar {
        TextButton(onClick = {
            val text = vm.selectedText()
            val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
            cm.setPrimaryClip(ClipData.newPlainText("PDF text", text))
            vm.textSelection = null
        }) { Text("Copy") }
        TextButton(onClick = vm::highlightTextSelection) { Text("Highlight") }
        IconButton(onClick = { vm.textSelection = null }) { Icon(Icons.Outlined.Close, "Clear selection") }
    }
}

/* ------------------------------------------------------------------ dialogs */

@Composable
private fun SignatureChooser(vm: EditorViewModel, onDismiss: () -> Unit, onPlaced: () -> Unit) {
    var drawing by remember { mutableStateOf(vm.savedSignature == null) }
    if (drawing) {
        SignaturePad(onDismiss = onDismiss) { url, w, h ->
            vm.saveSignature(url)
            vm.placeImage(url, w, h, signature = true)
            onPlaced()
        }
    } else {
        AlertDialog(
            onDismissRequest = onDismiss,
            title = { Text("Signature") },
            text = { Text("Use your saved signature, or draw a new one.") },
            confirmButton = {
                TextButton(onClick = {
                    vm.savedSignature?.let { vm.placeImage(it, 190, 72, signature = true) }
                    onPlaced()
                }) { Text("Use saved") }
            },
            dismissButton = { TextButton(onClick = { drawing = true }) { Text("Draw new") } },
        )
    }
}

@Composable
private fun PageMenuDialog(vm: EditorViewModel, index: Int, count: Int, onDismiss: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Page ${index + 1}") },
        text = {
            Column {
                @Composable
                fun row(label: String, icon: ImageVector? = null, enabled: Boolean = true, run: () -> Unit) {
                    Row(
                        Modifier.fillMaxWidth().clickable(enabled = enabled) { run(); onDismiss() }.padding(vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        if (icon != null) Icon(icon, null, Modifier.padding(end = 12.dp))
                        Text(label, color = if (enabled) Color.Unspecified else MaterialTheme.colorScheme.outline)
                    }
                }
                row("Rotate left", Icons.AutoMirrored.Outlined.RotateLeft) { vm.rotatePages(listOf(index), -90) }
                row("Rotate right", Icons.AutoMirrored.Outlined.RotateRight) { vm.rotatePages(listOf(index), 90) }
                row("Move up", Icons.Outlined.KeyboardArrowUp, enabled = index > 0) { vm.movePage(index, index - 1) }
                row("Move down", Icons.Outlined.KeyboardArrowDown, enabled = index < count - 1) { vm.movePage(index, index + 1) }
                row("Duplicate", Icons.Outlined.ContentCopy) { vm.duplicatePage(index) }
                row("Insert blank page after") { vm.insertBlankPage(index) }
                row("Delete", Icons.Outlined.Delete, enabled = count > 1) { vm.deletePages(listOf(index)) }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text("Close") } },
    )
}

@Composable
private fun PromptDialog(p: Prompt, vm: EditorViewModel, actions: EditorActions, onDismiss: () -> Unit) {
    var a by remember { mutableStateOf(when (p) { Prompt.PageNumbers -> "Page {n} of {total}"; Prompt.Bates -> "DOC"; else -> "" }) }
    var b by remember { mutableStateOf(if (p == Prompt.Bates) "1" else "1") }
    var pos by remember { mutableStateOf(StampPosition.BOTTOM_CENTER) }
    val title = when (p) {
        Prompt.Extract -> "Save pages as a new PDF"
        Prompt.Split -> "Split into files"
        Prompt.PageNumbers -> "Add page numbers"
        Prompt.Bates -> "Add Bates numbers"
    }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                when (p) {
                    Prompt.Extract -> OutlinedTextField(a, { a = it }, label = { Text("Pages, e.g. 1-3, 5") }, singleLine = true)
                    Prompt.Split -> {
                        Text("Leave empty for one file per page, or give ranges separated by semicolons.", style = MaterialTheme.typography.bodySmall)
                        OutlinedTextField(a, { a = it }, label = { Text("e.g. 1-3; 4-6; 7-") }, singleLine = true)
                    }
                    Prompt.PageNumbers -> {
                        OutlinedTextField(a, { a = it }, label = { Text("Format ({n}, {total})") }, singleLine = true)
                        OutlinedTextField(b, { b = it }, label = { Text("Start at") }, singleLine = true)
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            listOf("Bottom centre" to StampPosition.BOTTOM_CENTER, "Bottom right" to StampPosition.BOTTOM_RIGHT, "Top right" to StampPosition.TOP_RIGHT)
                                .forEach { (label, value) -> FilterChip(pos == value, { pos = value }, label = { Text(label) }) }
                        }
                    }
                    Prompt.Bates -> {
                        OutlinedTextField(a, { a = it }, label = { Text("Prefix") }, singleLine = true)
                        OutlinedTextField(b, { b = it }, label = { Text("Start at") }, singleLine = true)
                    }
                }
                if (p == Prompt.PageNumbers || p == Prompt.Bates) {
                    Text("Numbers are drawn into the pages. Undo removes them.", style = MaterialTheme.typography.bodySmall)
                }
            }
        },
        confirmButton = {
            TextButton(onClick = {
                when (p) {
                    Prompt.Extract -> actions.extract(a)
                    Prompt.Split -> actions.split(a.ifBlank { null })
                    Prompt.PageNumbers -> vm.addPageNumbers(a, pos, b.toIntOrNull() ?: 1)
                    Prompt.Bates -> vm.addBatesNumbers(a, b.toIntOrNull() ?: 1, 6)
                }
                onDismiss()
            }) { Text("OK") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}
