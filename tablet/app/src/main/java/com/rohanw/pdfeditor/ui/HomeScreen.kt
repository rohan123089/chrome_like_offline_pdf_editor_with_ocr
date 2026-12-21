package com.rohanw.pdfeditor.ui

import android.graphics.Bitmap
import android.net.Uri
import android.text.format.DateUtils
import android.text.format.Formatter
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridScope
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.CreateNewFolder
import androidx.compose.material.icons.outlined.Dashboard
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.Sync
import com.rohanw.pdfeditor.library.FolderNode
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.VerticalDivider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.rohanw.pdfeditor.editor.DocState
import com.rohanw.pdfeditor.editor.EditorEvent
import com.rohanw.pdfeditor.editor.EditorViewModel
import com.rohanw.pdfeditor.note.MarkdownHtml
import com.rohanw.pdfeditor.pdf.PdfiumDoc
import com.rohanw.pdfeditor.ui.theme.Caprasimo
import com.rohanw.pdfeditor.ui.theme.Desk
import com.rohanw.pdfeditor.ui.theme.Figtree
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlin.math.abs

/** One card on Home: a recent file or a PDF found in a folder. */
private data class Entry(
    val uri: String,
    val name: String,
    val meta: String,
    val facts: List<Pair<String, String>>,
    val note: String = "",
    val recent: Boolean,
)

private const val RECENT = "recent"

private val SectionStyle = TextStyle(fontFamily = Figtree, fontWeight = FontWeight.Bold, fontSize = 11.5.sp, letterSpacing = 0.06.em)
private val PlaceStyle = TextStyle(fontFamily = Figtree, fontWeight = FontWeight.SemiBold, fontSize = 13.5.sp)
private val CardNameStyle = TextStyle(fontFamily = Figtree, fontWeight = FontWeight.SemiBold, fontSize = 13.sp, lineHeight = 17.sp)
private val MetaStyle = TextStyle(fontFamily = Figtree, fontSize = 11.5.sp)
private val CrumbStyle = TextStyle(fontFamily = Figtree, fontWeight = FontWeight.SemiBold, fontSize = 12.5.sp)

/** Same hash as folderHue() in js/home/homeModel.js, so a folder gets the same tint on both apps. */
private fun folderHue(name: String): Int {
    var h = 2166136261L.toInt()
    for (ch in name.lowercase()) {
        h = h xor ch.code
        h *= 16777619
    }
    return (abs(h.toLong()) % 360).toInt()
}

@Composable
private fun folderTint(name: String): Color =
    Color.hsl(folderHue(name).toFloat(), 0.46f, if (Desk.colors.dark) 0.62f else 0.52f)

/**
 * Home, laid out like the desktop's #homeBrowser: places on the left, title + search + New on top,
 * a card grid, and a details pane for the selected card on wide screens.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun HomeScreen(
    vm: EditorViewModel,
    onOpen: () -> Unit,
    onOpenNote: (uri: Uri, name: String, treeUri: String?) -> Unit,
    onAddFolder: () -> Unit,
    onBoards: () -> Unit,
    onNewBoard: () -> Unit,
    onSync: () -> Unit,
    convert: ConvertActions,
) {
    var filter by rememberSaveable { mutableStateOf("") }
    var source by rememberSaveable { mutableStateOf(RECENT) }
    /** Relative path inside the selected root folder ("" = root). Desktop home `currentLocation`. */
    var folderRel by rememberSaveable { mutableStateOf("") }
    var selected by rememberSaveable { mutableStateOf<String?>(null) }
    var menuFor by remember { mutableStateOf<String?>(null) }
    var noteFor by remember { mutableStateOf<Entry?>(null) }
    var preview by remember { mutableStateOf<Entry?>(null) }
    var removeFolder by remember { mutableStateOf<String?>(null) }
    var createOpen by remember { mutableStateOf(false) }
    val ready = vm.docState as? DocState.Ready
    val context = LocalContext.current
    val snackbar = remember { SnackbarHostState() }
    LaunchedEffect(vm) {
        vm.events.collect { e -> if (e is EditorEvent.Message) snackbar.showSnackbar(e.text) }
    }
    LaunchedEffect(vm.folders) {
        vm.folders.forEach { if (vm.folderTrees[it.uri] == null) vm.loadFolder(it.uri) }
    }
    LaunchedEffect(filter) { vm.searchLibrary(filter) }
    if (source != RECENT && vm.folders.none { it.uri == source }) {
        source = RECENT
        folderRel = ""
    }

    val folder = vm.folders.firstOrNull { it.uri == source }
    val tree = folder?.let { vm.folderTrees[it.uri] }
    LaunchedEffect(tree, folderRel) {
        if (tree != null && folderRel.isNotEmpty() && tree.child(folderRel) == null) folderRel = ""
    }
    val node: FolderNode? = if (tree == null) null else tree.child(folderRel) ?: tree
    val q = filter.trim()
    val searching = q.isNotEmpty()
    val childDirs: List<FolderNode> = when {
        folder == null || node == null -> emptyList()
        searching -> node.matchingDirs(q)
        else -> node.dirs
    }
    val notes = vm.recents.associate { it.uri to it.note }
    fun toEntry(f: com.rohanw.pdfeditor.library.FolderFile, rootName: String): Entry {
        val modified = if (f.modified > 0) DateUtils.getRelativeTimeSpanString(f.modified).toString() else null
        val size = if (f.sizeBytes > 0) Formatter.formatShortFileSize(context, f.sizeBytes) else null
        return Entry(
            f.uri, f.name,
            meta = listOfNotNull(
                f.path.takeIf { searching && it.isNotEmpty() },
                modified, size,
            ).joinToString(" · "),
            facts = listOfNotNull(
                "Folder" to listOf(rootName, f.path).filter { it.isNotEmpty() }.joinToString(" / "),
                modified?.let { "Modified" to it },
                size?.let { "Size" to it },
            ),
            note = notes[f.uri].orEmpty(),
            recent = notes.containsKey(f.uri),
        )
    }
    val all: List<Entry> = if (folder == null) {
        vm.recents.map { f ->
            val opened = DateUtils.getRelativeTimeSpanString(f.openedAt).toString()
            val size = if (f.sizeBytes > 0) Formatter.formatShortFileSize(context, f.sizeBytes) else null
            Entry(
                f.uri, f.name,
                meta = listOfNotNull(opened, f.pages.takeIf { it > 0 }?.let { "$it p" }, size).joinToString(" · "),
                facts = listOfNotNull(
                    "Opened" to opened,
                    f.pages.takeIf { it > 0 }?.let { "Pages" to "$it" },
                    size?.let { "Size" to it },
                ),
                note = f.note,
                recent = true,
            )
        }
    } else {
        val files = when {
            node == null -> emptyList()
            searching -> node.allFiles()
            else -> node.files
        }
        files.map { toEntry(it, folder.name) }
    }
    val shown = all.filter {
        q.isEmpty() || it.name.contains(q, ignoreCase = true) || it.note.contains(q, ignoreCase = true) ||
            (searching && it.facts.any { fact -> fact.second.contains(q, ignoreCase = true) })
    }
    val hits = if (q.length >= 2) vm.libraryHits else emptyList()
    val loading = folder != null && vm.folderLoading == folder.uri
    val chosen = shown.firstOrNull { it.uri == selected }
    val open = { f: Entry ->
        if (MarkdownHtml.isNoteName(f.name)) {
            onOpenNote(Uri.parse(f.uri), f.name, folder?.uri)
        } else {
            vm.open(Uri.parse(f.uri))
        }
    }
    val pickSource = { uri: String -> source = uri; folderRel = ""; selected = null }
    val d = Desk.colors

    Scaffold(containerColor = d.bg, contentColor = d.text, snackbarHost = { SnackbarHost(snackbar) }) { padding ->
        if (createOpen) CreatePdfDialog(convert) { createOpen = false }
        BoxWithConstraints(Modifier.padding(padding).fillMaxSize()) {
            val wide = maxWidth >= 1000.dp
            val railWidth = when {
                maxWidth >= 1000.dp -> 220.dp
                maxWidth >= 700.dp -> 196.dp
                else -> null
            }
            val places = Places(
                continueTitle = ready?.title,
                source = source,
                onContinue = { vm.showLibrary = false },
                onSource = pickSource,
                onBoards = onBoards,
                onSync = onSync,
                onAddFolder = onAddFolder,
                onRescan = vm::loadFolder,
                onRemoveFolder = { removeFolder = it },
            )
            val title = when {
                folder == null -> "Recent"
                folderRel.isEmpty() -> folder.name
                else -> folderRel.substringAfterLast('/')
            }
            Row(Modifier.fillMaxSize()) {
                if (railWidth != null) {
                    PlacesRail(vm, places, Modifier.width(railWidth))
                    VerticalDivider(color = d.divider)
                }
                Column(Modifier.weight(1f).fillMaxHeight()) {
                    ConvertingLine(vm)
                    Header(
                        title = title,
                        filter = filter,
                        onFilter = { filter = it },
                        onOpen = onOpen,
                        onAddFolder = onAddFolder,
                        onNewBoard = onNewBoard,
                        onCreate = { createOpen = true },
                    )
                    if (railWidth == null) PlaceChips(vm, places)
                    PathRow(
                        vm,
                        rootName = folder?.name,
                        rel = if (folder != null) folderRel else null,
                        onCrumb = { folderRel = it; selected = null },
                        onRescan = { folder?.let { vm.loadFolder(it.uri) } },
                    )
                    LazyVerticalGrid(
                        columns = GridCells.Adaptive(148.dp),
                        modifier = Modifier.weight(1f).fillMaxWidth(),
                        contentPadding = PaddingValues(start = 24.dp, end = 24.dp, top = 8.dp, bottom = 24.dp),
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        if (folder == null && q.isEmpty() && ready != null) {
                            section("Continue")
                            item(span = { GridItemSpan(maxLineSpan) }) {
                                ContinueCard(ready.title, vm.currentPage, ready.sizes.size) { vm.showLibrary = false }
                            }
                        }
                        if (hits.isNotEmpty()) {
                            section("Found inside PDFs (${hits.size})")
                            items(hits.take(40), key = { "hit:${it.uri}#${it.page}" }, span = { GridItemSpan(maxLineSpan) }) { h ->
                                HitRow(h.name, h.page, h.snippet) { vm.open(Uri.parse(h.uri), page = h.page, query = q) }
                            }
                        }
                        if (childDirs.isNotEmpty()) {
                            section(if (searching) "Matching folders" else "Folders")
                            items(childDirs, key = { "dir:${it.rel}" }) { dir ->
                                FolderCard(
                                    name = if (searching && dir.rel.contains('/')) dir.rel.replace("/", " › ") else dir.name,
                                    count = dir.pdfCount,
                                    tint = folderTint(dir.name),
                                    onClick = {
                                        folderRel = dir.rel
                                        selected = null
                                        if (searching) filter = ""
                                    },
                                )
                            }
                        }
                        if (shown.isNotEmpty()) {
                            section(if (searching) "Matching files" else "Files")
                            items(shown, key = { it.uri }) { f ->
                                Box {
                                    FileCard(
                                        vm, f,
                                        selected = wide && f.uri == selected,
                                        onClick = {
                                            if (!wide) open(f)
                                            else if (selected == f.uri) open(f)
                                            else selected = f.uri
                                        },
                                        onLongClick = { menuFor = f.uri },
                                    )
                                    DropdownMenu(expanded = menuFor == f.uri, onDismissRequest = { menuFor = null }) {
                                        @Composable
                                        fun item(label: String, run: () -> Unit) =
                                            DropdownMenuItem(text = { Text(label) }, onClick = { menuFor = null; run() })
                                        item("Open") { open(f) }
                                        item("Quick look") { preview = f }
                                        if (f.recent) {
                                            item(if (f.note.isBlank()) "Add note" else "Edit note") { noteFor = f }
                                            item("Remove from recent") { vm.removeRecent(f.uri) }
                                        }
                                    }
                                }
                            }
                        }
                        if (shown.isEmpty() && hits.isEmpty() && childDirs.isEmpty()) {
                            item(span = { GridItemSpan(maxLineSpan) }) {
                                Box(Modifier.fillMaxWidth().padding(vertical = 48.dp), contentAlignment = Alignment.Center) {
                                    if (loading) {
                                        CircularProgressIndicator()
                                    } else {
                                        Text(
                                            when {
                                                q.isNotEmpty() -> "No matches. Files you haven't opened are searched after \"Index for search\"."
                                                folder == null -> "PDFs and notes you open will appear here."
                                                else -> "No folders, PDFs, or notes here."
                                            },
                                            style = MaterialTheme.typography.bodyLarge,
                                            color = d.muted,
                                        )
                                    }
                                }
                            }
                        }
                    }
                    StatusLine(
                        buildList {
                            if (childDirs.isNotEmpty()) add(if (childDirs.size == 1) "1 folder" else "${childDirs.size} folders")
                            add(if (shown.size == 1) "1 file" else "${shown.size} files")
                            if (loading) add("scanning…")
                            vm.indexProgress?.let { add("indexing ${it.first} of ${it.second}") }
                        }.joinToString(" · "),
                    )
                }
                if (wide && chosen != null) {
                    VerticalDivider(color = d.divider)
                    PreviewPane(
                        vm, chosen,
                        onOpen = { open(chosen) },
                        onQuickLook = { preview = chosen },
                        onNote = { noteFor = chosen },
                        onRemove = { vm.removeRecent(chosen.uri); selected = null },
                        onClose = { selected = null },
                        modifier = Modifier.width(300.dp),
                    )
                }
            }
        }
    }

    noteFor?.let { f ->
        var text by remember(f.uri) { mutableStateOf(f.note) }
        AlertDialog(
            onDismissRequest = { noteFor = null },
            title = { Text("Note") },
            text = { OutlinedTextField(text, { text = it }, minLines = 3, modifier = Modifier.fillMaxWidth()) },
            confirmButton = { TextButton(onClick = { vm.setRecentNote(f.uri, text.trim()); noteFor = null }) { Text("Save") } },
            dismissButton = { TextButton(onClick = { noteFor = null }) { Text("Cancel") } },
        )
    }
    removeFolder?.let { uri ->
        AlertDialog(
            onDismissRequest = { removeFolder = null },
            title = { Text("Remove this folder from Home?") },
            text = { Text("The folder and its files stay on the tablet; they just stop showing here.") },
            confirmButton = { TextButton(onClick = { vm.removeFolder(uri); source = RECENT; folderRel = ""; removeFolder = null }) { Text("Remove") } },
            dismissButton = { TextButton(onClick = { removeFolder = null }) { Text("Cancel") } },
        )
    }
    preview?.let { f ->
        if (MarkdownHtml.isNoteName(f.name)) {
            // Notes open in the reader directly (no PDF quick look).
            LaunchedEffect(f.uri) {
                preview = null
                open(f)
            }
        } else {
            QuickLook(vm, f.uri, f.name, onOpen = { preview = null; open(f) }, onDismiss = { preview = null })
        }
    }
}

/* ------------------------------------------------------------------ places */

private class Places(
    val continueTitle: String?,
    val source: String,
    val onContinue: () -> Unit,
    val onSource: (String) -> Unit,
    val onBoards: () -> Unit,
    val onSync: () -> Unit,
    val onAddFolder: () -> Unit,
    val onRescan: (String) -> Unit,
    val onRemoveFolder: (String) -> Unit,
)

@Composable
private fun PlacesRail(vm: EditorViewModel, p: Places, modifier: Modifier) {
    val d = Desk.colors
    Column(
        modifier.fillMaxHeight().verticalScroll(rememberScrollState()).padding(horizontal = 10.dp, vertical = 14.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        p.continueTitle?.let { PlaceRow("Continue", current = false, icon = Icons.Outlined.PlayArrow, sub = it, onClick = p.onContinue) }
        PlaceRow("Recent", current = p.source == RECENT, icon = Icons.Outlined.Schedule) { p.onSource(RECENT) }
        PlaceRow("Boards", current = false, icon = Icons.Outlined.Dashboard, onClick = p.onBoards)
        PlaceRow("Sync", current = false, icon = Icons.Outlined.Sync, onClick = p.onSync)
        Text("FOLDERS", style = SectionStyle.copy(fontSize = 11.sp), color = d.muted, modifier = Modifier.padding(start = 10.dp, top = 18.dp, bottom = 6.dp))
        vm.folders.forEach { f ->
            key(f.uri) {
                var menu by remember { mutableStateOf(false) }
                Box {
                    PlaceRow(
                        f.name,
                        current = p.source == f.uri,
                        tint = folderTint(f.name),
                        count = vm.folderTrees[f.uri]?.pdfCount ?: vm.folderFiles[f.uri]?.size,
                        onLongClick = { menu = true },
                    ) { p.onSource(f.uri) }
                    FolderMenu(menu, onDismiss = { menu = false }, onRescan = { p.onRescan(f.uri) }, onRemove = { p.onRemoveFolder(f.uri) })
                }
            }
        }
        Row(
            Modifier
                .padding(top = 6.dp)
                .fillMaxWidth()
                .dashedBorder(d.neutral400, 10.dp)
                .clip(RoundedCornerShape(10.dp))
                .clickable(onClick = p.onAddFolder)
                .padding(horizontal = 10.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(Icons.Outlined.CreateNewFolder, null, Modifier.size(18.dp), tint = d.muted)
            Spacer(Modifier.width(10.dp))
            Text("Add folder", style = PlaceStyle, color = d.muted)
        }
    }
}

@Composable
private fun FolderMenu(expanded: Boolean, onDismiss: () -> Unit, onRescan: () -> Unit, onRemove: () -> Unit) {
    DropdownMenu(expanded = expanded, onDismissRequest = onDismiss) {
        DropdownMenuItem(text = { Text("Rescan") }, onClick = { onDismiss(); onRescan() })
        DropdownMenuItem(text = { Text("Remove from Home") }, onClick = { onDismiss(); onRemove() })
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun PlaceRow(
    label: String,
    current: Boolean,
    icon: ImageVector? = null,
    tint: Color? = null,
    sub: String? = null,
    count: Int? = null,
    onLongClick: (() -> Unit)? = null,
    onClick: () -> Unit,
) {
    val d = Desk.colors
    val shape = RoundedCornerShape(10.dp)
    Row(
        Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(if (current) d.accent100 else Color.Transparent)
            .combinedClickable(onClick = onClick, onLongClick = onLongClick)
            .padding(horizontal = 10.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(18.dp), contentAlignment = Alignment.Center) {
            when {
                tint != null -> Box(Modifier.size(12.dp).background(tint, RoundedCornerShape(4.dp)))
                icon != null -> Icon(icon, null, Modifier.size(18.dp), tint = if (current) d.accent else d.muted)
            }
        }
        Spacer(Modifier.width(10.dp))
        Column(Modifier.weight(1f)) {
            Text(label, style = PlaceStyle, color = if (current) d.accent800 else d.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (sub != null) Text(sub, style = MetaStyle, color = d.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (count != null) Text("$count", style = MetaStyle, color = d.muted, modifier = Modifier.padding(start = 6.dp))
    }
}

/** Places as a scrolling row of pills when the screen is too narrow for the side list. */
@Composable
private fun PlaceChips(vm: EditorViewModel, p: Places) {
    Row(
        Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 24.dp, vertical = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (p.continueTitle != null) PlaceChip("Continue", current = false, icon = Icons.Outlined.PlayArrow, onClick = p.onContinue)
        PlaceChip("Recent", current = p.source == RECENT, icon = Icons.Outlined.Schedule) { p.onSource(RECENT) }
        PlaceChip("Boards", current = false, icon = Icons.Outlined.Dashboard, onClick = p.onBoards)
        PlaceChip("Sync", current = false, icon = Icons.Outlined.Sync, onClick = p.onSync)
        vm.folders.forEach { f ->
            key(f.uri) {
                var menu by remember { mutableStateOf(false) }
                Box {
                    PlaceChip(f.name, current = p.source == f.uri, tint = folderTint(f.name), onLongClick = { menu = true }) { p.onSource(f.uri) }
                    FolderMenu(menu, onDismiss = { menu = false }, onRescan = { p.onRescan(f.uri) }, onRemove = { p.onRemoveFolder(f.uri) })
                }
            }
        }
        PlaceChip("Add folder", current = false, icon = Icons.Outlined.CreateNewFolder, onClick = p.onAddFolder)
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun PlaceChip(
    label: String,
    current: Boolean,
    icon: ImageVector? = null,
    tint: Color? = null,
    onLongClick: (() -> Unit)? = null,
    onClick: () -> Unit,
) {
    val d = Desk.colors
    Row(
        Modifier
            .clip(CircleShape)
            .background(if (current) d.accent100 else d.panel)
            .border(1.dp, if (current) d.accent300 else d.divider, CircleShape)
            .combinedClickable(onClick = onClick, onLongClick = onLongClick)
            .padding(horizontal = 12.dp, vertical = 7.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        when {
            tint != null -> Box(Modifier.size(10.dp).background(tint, RoundedCornerShape(3.dp)))
            icon != null -> Icon(icon, null, Modifier.size(16.dp), tint = if (current) d.accent else d.muted)
        }
        Spacer(Modifier.width(7.dp))
        Text(label, style = PlaceStyle.copy(fontSize = 13.sp), color = if (current) d.accent800 else d.text, maxLines = 1)
    }
}

/* ------------------------------------------------------------------ header */

@Composable
private fun Header(
    title: String,
    filter: String,
    onFilter: (String) -> Unit,
    onOpen: () -> Unit,
    onAddFolder: () -> Unit,
    onNewBoard: () -> Unit,
    onCreate: () -> Unit,
) {
    val d = Desk.colors
    var newMenu by remember { mutableStateOf(false) }
    Row(
        Modifier.fillMaxWidth().padding(start = 24.dp, end = 20.dp, top = 18.dp, bottom = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Text(
            title,
            fontFamily = Caprasimo,
            fontSize = 26.sp,
            color = d.text,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.widthIn(max = 320.dp),
        )
        SearchPill(filter, onFilter, Modifier.weight(1f))
        Box {
            PillButton("New", icon = Icons.Outlined.Add, primary = true) { newMenu = true }
            DropdownMenu(expanded = newMenu, onDismissRequest = { newMenu = false }) {
                @Composable
                fun item(label: String, run: () -> Unit) =
                    DropdownMenuItem(text = { Text(label) }, onClick = { newMenu = false; run() })
                item("Open a file…", onOpen)
                item("Add a folder to Home…", onAddFolder)
                item("New board", onNewBoard)
                HorizontalDivider(color = d.divider)
                item("Create a PDF from images, Markdown or HTML…", onCreate)
            }
        }
    }
}

@Composable
private fun SearchPill(value: String, onChange: (String) -> Unit, modifier: Modifier = Modifier) {
    val d = Desk.colors
    val interaction = remember { MutableInteractionSource() }
    val focused by interaction.collectIsFocusedAsState()
    Row(
        modifier
            .widthIn(max = 380.dp)
            .height(40.dp)
            .clip(CircleShape)
            .background(d.panel)
            .border(1.dp, if (focused) d.accent else d.divider, CircleShape)
            .padding(horizontal = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.Outlined.Search, null, Modifier.size(18.dp), tint = d.muted)
        Spacer(Modifier.width(8.dp))
        Box(Modifier.weight(1f), contentAlignment = Alignment.CenterStart) {
            if (value.isEmpty()) {
                Text("Search names, notes and text inside PDFs", style = MaterialTheme.typography.bodyMedium, color = d.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            BasicTextField(
                value, onChange,
                singleLine = true,
                textStyle = MaterialTheme.typography.bodyMedium.copy(color = d.text),
                cursorBrush = SolidColor(d.accent),
                interactionSource = interaction,
                modifier = Modifier.fillMaxWidth(),
            )
        }
        if (value.isNotEmpty()) {
            Icon(
                Icons.Outlined.Close, "Clear search",
                Modifier.size(28.dp).clip(CircleShape).clickable { onChange("") }.padding(5.dp),
                tint = d.muted,
            )
        }
    }
}

/** "Home › Root › Nested", clickable crumbs; plus rescan / index. */
@Composable
private fun PathRow(
    vm: EditorViewModel,
    rootName: String?,
    rel: String?,
    onCrumb: (String) -> Unit,
    onRescan: () -> Unit,
) {
    val d = Desk.colors
    Row(
        Modifier.fillMaxWidth().padding(start = 24.dp, end = 20.dp, top = 2.dp, bottom = 4.dp).height(36.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text("Home", style = CrumbStyle, color = d.muted)
        if (rootName == null || rel == null) {
            Text("›", color = d.muted, modifier = Modifier.padding(horizontal = 6.dp))
            Text("Recent", style = CrumbStyle, color = d.text, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
        } else {
            val segs = buildList {
                add(rootName to "")
                if (rel.isNotEmpty()) {
                    val parts = rel.split('/')
                    parts.forEachIndexed { i, name ->
                        add(name to parts.take(i + 1).joinToString("/"))
                    }
                }
            }
            Row(
                Modifier.weight(1f).horizontalScroll(rememberScrollState()),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                segs.forEachIndexed { i, (name, path) ->
                    Text("›", color = d.muted, modifier = Modifier.padding(horizontal = 6.dp))
                    if (i == 0) {
                        Box(Modifier.size(8.dp).background(folderTint(rootName), RoundedCornerShape(2.dp)))
                        Spacer(Modifier.width(6.dp))
                    }
                    val current = i == segs.lastIndex
                    Text(
                        name,
                        style = CrumbStyle,
                        color = if (current) d.text else d.muted,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier
                            .clip(RoundedCornerShape(6.dp))
                            .clickable(enabled = !current) { onCrumb(path) }
                            .padding(horizontal = 2.dp, vertical = 2.dp),
                    )
                }
            }
            PillButton("Rescan", icon = Icons.Outlined.Refresh, small = true, onClick = onRescan)
            Spacer(Modifier.width(8.dp))
        }
        val ip = vm.indexProgress
        if (ip != null) {
            Text("Indexing ${ip.first} of ${ip.second}", style = MetaStyle, color = d.muted)
        } else {
            PillButton("Index for search", small = true, onClick = vm::indexLibrary)
        }
    }
}

@Composable
private fun PillButton(
    label: String,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
    primary: Boolean = false,
    small: Boolean = false,
    onClick: () -> Unit,
) {
    val d = Desk.colors
    val fg = if (primary) d.bg else d.text
    Row(
        modifier
            .clip(CircleShape)
            .background(if (primary) d.accent else d.panel)
            .then(if (primary) Modifier else Modifier.border(1.dp, d.divider, CircleShape))
            .clickable(onClick = onClick)
            .padding(horizontal = if (small) 11.dp else 15.dp, vertical = if (small) 5.dp else 9.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.Center,
    ) {
        if (icon != null) {
            Icon(icon, null, Modifier.size(if (small) 15.dp else 18.dp), tint = fg)
            Spacer(Modifier.width(6.dp))
        }
        Text(label, style = if (small) MaterialTheme.typography.labelMedium else MaterialTheme.typography.labelLarge, color = fg)
    }
}

/* ------------------------------------------------------------------ grid */

private fun LazyGridScope.section(label: String) {
    item(span = { GridItemSpan(maxLineSpan) }) {
        Text(label.uppercase(), style = SectionStyle, color = Desk.colors.muted, modifier = Modifier.padding(top = 10.dp))
    }
}

/** The desktop's .homeContinue card for the document that's open behind Home. */
@Composable
private fun ContinueCard(title: String, page: Int, pages: Int, onClick: () -> Unit) {
    val d = Desk.colors
    val shape = RoundedCornerShape(16.dp)
    Row(
        Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(d.accent100)
            .border(1.dp, d.accent300, shape)
            .clickable(onClick = onClick)
            .padding(16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(44.dp).background(d.accent, CircleShape), contentAlignment = Alignment.Center) {
            Icon(Icons.Outlined.PlayArrow, null, tint = d.bg)
        }
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Text("CONTINUE EDITING", style = SectionStyle.copy(fontSize = 11.sp), color = d.accent700)
            Text(title, fontFamily = Caprasimo, fontSize = 18.sp, color = d.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (pages > 0) Text("Page $page of $pages", style = MetaStyle, color = d.muted)
        }
    }
}

@Composable
private fun HitRow(name: String, page: Int, snippet: String, onClick: () -> Unit) {
    val d = Desk.colors
    val shape = RoundedCornerShape(14.dp)
    Column(
        Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(d.panel)
            .border(1.dp, d.divider, shape)
            .clickable(onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 10.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(name, style = CardNameStyle, color = d.text, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            Text("p. $page", style = MetaStyle, color = d.muted, modifier = Modifier.padding(start = 8.dp))
        }
        Text(snippet, style = MaterialTheme.typography.bodySmall, color = d.muted, maxLines = 3, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
private fun FolderCard(name: String, count: Int, tint: Color, onClick: () -> Unit) {
    val d = Desk.colors
    val shape = RoundedCornerShape(14.dp)
    Column(
        Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(d.panel)
            .border(1.dp, d.divider, shape)
            .clickable(onClick = onClick)
            .padding(12.dp),
    ) {
        Box(
            Modifier
                .fillMaxWidth()
                .aspectRatio(1.35f)
                .clip(RoundedCornerShape(10.dp))
                .background(tint.copy(alpha = 0.14f)),
            contentAlignment = Alignment.Center,
        ) {
            Icon(Icons.Outlined.Folder, null, Modifier.size(36.dp), tint = tint)
        }
        Spacer(Modifier.height(8.dp))
        Text(name, style = CardNameStyle, color = d.text, maxLines = 2, overflow = TextOverflow.Ellipsis)
        Text(
            if (count == 1) "1 PDF" else "$count PDFs",
            style = MetaStyle,
            color = d.muted,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun FileCard(vm: EditorViewModel, f: Entry, selected: Boolean, onClick: () -> Unit, onLongClick: () -> Unit) {
    val d = Desk.colors
    val shape = RoundedCornerShape(14.dp)
    Column(
        Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(if (selected) d.accent100 else Color.Transparent)
            .border(1.5.dp, if (selected) d.accent else Color.Transparent, shape)
            .combinedClickable(onClick = onClick, onLongClick = onLongClick)
            .padding(8.dp),
    ) {
        Thumb(vm, f.uri, f.name)
        Spacer(Modifier.height(8.dp))
        Text(f.name, style = CardNameStyle, color = d.text, maxLines = 2, overflow = TextOverflow.Ellipsis)
        if (f.meta.isNotEmpty()) Text(f.meta, style = MetaStyle, color = d.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (f.note.isNotBlank()) NoteBadge(f.note, Modifier.padding(top = 5.dp))
    }
}

/** The desktop's sage .homeBadge. */
@Composable
private fun NoteBadge(text: String, modifier: Modifier = Modifier) {
    val d = Desk.colors
    Text(
        text,
        style = MetaStyle.copy(fontWeight = FontWeight.SemiBold),
        color = d.sage600,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
        modifier = modifier
            .clip(CircleShape)
            .background(d.sage100)
            .border(1.dp, d.sage300, CircleShape)
            .padding(horizontal = 8.dp, vertical = 2.dp),
    )
}

@Composable
private fun StatusLine(text: String) {
    Text(
        text,
        style = MetaStyle.copy(fontSize = 12.sp),
        color = Desk.colors.muted,
        modifier = Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 8.dp),
    )
}

@Composable
private fun Thumb(vm: EditorViewModel, uri: String, name: String = "", modifier: Modifier = Modifier) {
    val d = Desk.colors
    val note = MarkdownHtml.isNoteName(name)
    var bmp by remember(uri) { mutableStateOf<Bitmap?>(null) }
    LaunchedEffect(uri, vm.recents, note) {
        if (!note) bmp = withContext(Dispatchers.IO) { vm.library.thumb(uri) }
    }
    val shape = RoundedCornerShape(8.dp)
    Box(
        modifier
            .fillMaxWidth()
            .aspectRatio(0.75f)
            .shadow(1.dp, shape)
            .background(if (note) d.sage100 else Color.White, shape)
            .border(1.dp, d.divider, shape)
            .clip(shape),
        contentAlignment = Alignment.Center,
    ) {
        when {
            note -> Icon(Icons.Outlined.Description, null, Modifier.size(40.dp), tint = d.sage600)
            bmp != null -> Image(bmp!!.asImageBitmap(), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
            else -> Text("PDF", style = MaterialTheme.typography.titleMedium, color = d.neutral400)
        }
    }
}

/* ------------------------------------------------------------------ preview pane */

@Composable
private fun PreviewPane(
    vm: EditorViewModel,
    f: Entry,
    onOpen: () -> Unit,
    onQuickLook: () -> Unit,
    onNote: () -> Unit,
    onRemove: () -> Unit,
    onClose: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val d = Desk.colors
    Column(
        modifier.fillMaxHeight().verticalScroll(rememberScrollState()).padding(18.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("DETAILS", style = SectionStyle, color = d.muted, modifier = Modifier.weight(1f))
            Icon(
                Icons.Outlined.Close, "Close details",
                Modifier.size(30.dp).clip(CircleShape).clickable(onClick = onClose).padding(6.dp),
                tint = d.muted,
            )
        }
        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
            Thumb(vm, f.uri, f.name, Modifier.widthIn(max = 200.dp))
        }
        Text(f.name, fontFamily = Caprasimo, fontSize = 18.sp, lineHeight = 23.sp, color = d.text, maxLines = 3, overflow = TextOverflow.Ellipsis)
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            f.facts.forEach { (label, value) ->
                Row {
                    Text(label, style = MetaStyle.copy(fontSize = 12.sp), color = d.muted, modifier = Modifier.width(72.dp))
                    Text(value, style = MetaStyle.copy(fontSize = 12.5.sp), color = d.text, modifier = Modifier.weight(1f))
                }
            }
        }
        if (f.note.isNotBlank()) {
            Text(
                f.note,
                style = MaterialTheme.typography.bodySmall,
                color = d.text,
                modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(d.sage100).padding(10.dp),
            )
        }
        PillButton("Open", Modifier.fillMaxWidth(), primary = true, onClick = onOpen)
        PillButton("Quick look", Modifier.fillMaxWidth(), onClick = onQuickLook)
        if (f.recent) {
            PillButton(if (f.note.isBlank()) "Add note" else "Edit note", Modifier.fillMaxWidth(), onClick = onNote)
            PillButton("Remove from recent", Modifier.fillMaxWidth(), onClick = onRemove)
        }
    }
}

private fun Modifier.dashedBorder(color: Color, radius: Dp) = drawBehind {
    val r = radius.toPx()
    val inset = 0.75.dp.toPx()
    drawRoundRect(
        color,
        topLeft = androidx.compose.ui.geometry.Offset(inset, inset),
        size = androidx.compose.ui.geometry.Size(size.width - inset * 2, size.height - inset * 2),
        cornerRadius = CornerRadius(r, r),
        style = Stroke(1.5.dp.toPx(), pathEffect = PathEffect.dashPathEffect(floatArrayOf(6.dp.toPx(), 4.dp.toPx()))),
    )
}

/* ------------------------------------------------------------------ quick look */

/** Read-only page preview without leaving Home (desktop "quick look"). */
@Composable
private fun QuickLook(vm: EditorViewModel, uri: String, name: String, onOpen: () -> Unit, onDismiss: () -> Unit) {
    val dc = Desk.colors
    var doc by remember(uri) { mutableStateOf<PdfiumDoc?>(null) }
    var error by remember(uri) { mutableStateOf<String?>(null) }
    LaunchedEffect(uri) {
        runCatching { vm.openPreview(uri) }
            .onSuccess { doc = it }
            .onFailure { error = if (it is io.legere.pdfiumandroid.api.PdfPasswordException) "This PDF needs a password. Open it to enter one." else (it.message ?: "Couldn't open this PDF.") }
    }
    DisposableEffect(uri) {
        onDispose {
            val d = doc
            if (d != null) CoroutineScope(Dispatchers.IO + NonCancellable).launch { d.close() }
        }
    }
    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Surface(Modifier.fillMaxSize(), color = dc.workspace, contentColor = dc.text) {
            Column(Modifier.fillMaxSize()) {
                Surface(color = dc.bg) {
                    Column {
                        Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                            IconButton(onClick = onDismiss) { Icon(Icons.Outlined.Close, "Close") }
                            Column(Modifier.weight(1f)) {
                                Text(name, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.titleMedium)
                                doc?.let { Text("${it.pageCount} pages", style = MaterialTheme.typography.bodySmall, color = dc.muted) }
                            }
                            Button(onClick = onOpen, modifier = Modifier.padding(end = 8.dp)) { Text("Open") }
                        }
                        HorizontalDivider(color = dc.divider)
                    }
                }
                val d = doc
                when {
                    error != null -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { Text(error!!, Modifier.padding(24.dp)) }
                    d == null -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
                    else -> LazyColumn(
                        Modifier.fillMaxSize(),
                        contentPadding = PaddingValues(16.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        items(d.pageCount) { i -> PreviewPage(d, i) }
                    }
                }
            }
        }
    }
}

@Composable
private fun PreviewPage(doc: PdfiumDoc, index: Int) {
    val size = doc.sizes[index]
    var bmp by remember(doc, index) { mutableStateOf<Bitmap?>(null) }
    LaunchedEffect(doc, index) { bmp = doc.render(index, 1000) }
    Box(
        Modifier.fillMaxWidth(0.9f).aspectRatio((size.width / size.height).toFloat().coerceIn(0.2f, 5f)).shadow(2.dp).background(Color.White),
        contentAlignment = Alignment.Center,
    ) {
        val b = bmp
        if (b != null) Image(b.asImageBitmap(), "Page ${index + 1}", Modifier.fillMaxSize())
        else Text("${index + 1}", color = Desk.colors.neutral400)
    }
    Text("${index + 1}", style = MaterialTheme.typography.labelSmall, color = Desk.colors.muted, modifier = Modifier.height(16.dp))
}
