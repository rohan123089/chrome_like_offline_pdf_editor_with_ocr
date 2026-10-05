package com.rohanw.pdfeditor.ui

import android.graphics.Bitmap
import android.net.Uri
import android.text.format.DateUtils
import android.text.format.Formatter
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.CreateNewFolder
import androidx.compose.material.icons.filled.FolderOpen
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.rohanw.pdfeditor.editor.DocState
import com.rohanw.pdfeditor.editor.EditorEvent
import com.rohanw.pdfeditor.editor.EditorViewModel
import com.rohanw.pdfeditor.pdf.PdfiumDoc
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** One tile in the library: a recent file or a PDF found in a folder. */
private data class Entry(val uri: String, val name: String, val meta: String, val note: String = "", val recent: Boolean)

private const val RECENT = "recent"

@OptIn(ExperimentalMaterial3Api::class, ExperimentalFoundationApi::class)
@Composable
fun HomeScreen(vm: EditorViewModel, onOpen: () -> Unit, onAddFolder: () -> Unit, onBoards: () -> Unit, convert: ConvertActions) {
    var filter by rememberSaveable { mutableStateOf("") }
    var source by rememberSaveable { mutableStateOf(RECENT) }
    var menuFor by remember { mutableStateOf<Entry?>(null) }
    var noteFor by remember { mutableStateOf<Entry?>(null) }
    var preview by remember { mutableStateOf<Entry?>(null) }
    var removeFolder by remember { mutableStateOf<String?>(null) }
    var createOpen by remember { mutableStateOf(false) }
    val docOpen = vm.docState is DocState.Ready
    val context = LocalContext.current
    val snackbar = remember { SnackbarHostState() }
    LaunchedEffect(vm) {
        vm.events.collect { e -> if (e is EditorEvent.Message) snackbar.showSnackbar(e.text) }
    }
    LaunchedEffect(source) {
        if (source != RECENT && vm.folderFiles[source] == null) vm.loadFolder(source)
    }
    LaunchedEffect(filter) { vm.searchLibrary(filter) }
    if (source != RECENT && vm.folders.none { it.uri == source }) source = RECENT

    Scaffold(
        topBar = {
            TopAppBar(
                navigationIcon = {
                    if (docOpen) IconButton(onClick = { vm.showLibrary = false }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "Back to document") }
                },
                title = { Text("Library") },
                actions = {
                    TextButton(onClick = onBoards, modifier = Modifier.padding(end = 4.dp)) { Text("Boards") }
                    OutlinedButton(onClick = { createOpen = true }, modifier = Modifier.padding(end = 8.dp)) { Text("Create PDF") }
                    Button(onClick = onOpen, modifier = Modifier.padding(end = 12.dp)) {
                        Icon(Icons.Filled.FolderOpen, null, Modifier.padding(end = 8.dp))
                        Text("Open PDF")
                    }
                },
            )
        },
        snackbarHost = { SnackbarHost(snackbar) },
    ) { padding ->
        if (createOpen) CreatePdfDialog(convert) { createOpen = false }
        Column(Modifier.padding(padding).fillMaxSize()) {
            ConvertingLine(vm)
            Row(
                Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                FilterChip(selected = source == RECENT, onClick = { source = RECENT }, label = { Text("Recent") })
                vm.folders.forEach { f ->
                    FilterChip(
                        selected = source == f.uri,
                        onClick = { source = f.uri },
                        label = { Text(f.name) },
                        leadingIcon = { Icon(Icons.Filled.FolderOpen, null) },
                    )
                }
                TextButton(onClick = onAddFolder) {
                    Icon(Icons.Filled.CreateNewFolder, null, Modifier.padding(end = 6.dp))
                    Text("Add folder")
                }
                if (source != RECENT) {
                    IconButton(onClick = { vm.loadFolder(source) }) { Icon(Icons.Filled.Refresh, "Rescan folder") }
                    TextButton(onClick = { removeFolder = source }) { Text("Remove folder") }
                }
            }
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                OutlinedTextField(
                    filter, { filter = it },
                    singleLine = true,
                    placeholder = { Text("Search names, notes and text inside PDFs") },
                    trailingIcon = { if (filter.isNotEmpty()) IconButton(onClick = { filter = "" }) { Icon(Icons.Filled.Close, "Clear") } },
                    modifier = Modifier.weight(1f),
                )
                val ip = vm.indexProgress
                if (ip != null) {
                    Text("Indexing ${ip.first}/${ip.second}", style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(start = 12.dp))
                } else {
                    TextButton(onClick = vm::indexLibrary, modifier = Modifier.padding(start = 8.dp)) { Text("Index for search") }
                }
            }

            val all: List<Entry> = if (source == RECENT) {
                vm.recents.map { f ->
                    val meta = buildList {
                        add(DateUtils.getRelativeTimeSpanString(f.openedAt).toString())
                        if (f.pages > 0) add("${f.pages} p")
                        if (f.sizeBytes > 0) add(Formatter.formatShortFileSize(context, f.sizeBytes))
                    }.joinToString(" · ")
                    Entry(f.uri, f.name, meta, f.note, recent = true)
                }
            } else {
                val notes = vm.recents.associate { it.uri to it.note }
                vm.folderFiles[source].orEmpty().map { f ->
                    val meta = buildList {
                        if (f.path.isNotEmpty()) add(f.path)
                        if (f.modified > 0) add(DateUtils.getRelativeTimeSpanString(f.modified).toString())
                        if (f.sizeBytes > 0) add(Formatter.formatShortFileSize(context, f.sizeBytes))
                    }.joinToString(" · ")
                    Entry(f.uri, f.name, meta, notes[f.uri].orEmpty(), recent = notes.containsKey(f.uri))
                }
            }
            val q = filter.trim()
            val shown = all.filter { q.isEmpty() || it.name.contains(q, ignoreCase = true) || it.note.contains(q, ignoreCase = true) }
            val hits = if (q.length >= 2) vm.libraryHits else emptyList()
            val loading = source != RECENT && vm.folderLoading == source

            if (shown.isEmpty() && hits.isEmpty()) {
                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    when {
                        loading -> CircularProgressIndicator()
                        else -> Text(
                            when {
                                q.isNotEmpty() -> "No matches. Files you haven't opened are searched after \"Index for search\"."
                                source == RECENT -> "PDFs you open will appear here."
                                else -> "No PDFs in this folder."
                            },
                            style = MaterialTheme.typography.bodyLarge,
                            modifier = Modifier.padding(24.dp),
                        )
                    }
                }
            } else {
                LazyVerticalGrid(
                    columns = GridCells.Adaptive(170.dp),
                    contentPadding = PaddingValues(16.dp),
                    horizontalArrangement = Arrangement.spacedBy(16.dp),
                    verticalArrangement = Arrangement.spacedBy(16.dp),
                ) {
                    if (hits.isNotEmpty()) {
                        item(span = { GridItemSpan(maxLineSpan) }) {
                            Text("Found inside PDFs (${hits.size})", style = MaterialTheme.typography.titleSmall)
                        }
                        items(hits.take(40), key = { "hit:${it.uri}#${it.page}" }, span = { GridItemSpan(maxLineSpan) }) { h ->
                            Surface(
                                tonalElevation = 1.dp,
                                shape = MaterialTheme.shapes.medium,
                                modifier = Modifier.fillMaxWidth().clickable { vm.open(Uri.parse(h.uri), page = h.page, query = q) },
                            ) {
                                Column(Modifier.padding(12.dp)) {
                                    Text("${h.name} · p. ${h.page}", fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    Text(h.snippet, style = MaterialTheme.typography.bodySmall, maxLines = 3, overflow = TextOverflow.Ellipsis)
                                }
                            }
                        }
                        if (shown.isNotEmpty()) item(span = { GridItemSpan(maxLineSpan) }) {
                            Text("Files", style = MaterialTheme.typography.titleSmall, modifier = Modifier.padding(top = 8.dp))
                        }
                    }
                    items(shown, key = { it.uri }) { f ->
                        Card(Modifier.combinedClickable(onClick = { vm.open(Uri.parse(f.uri)) }, onLongClick = { menuFor = f })) {
                            Thumb(vm, f.uri)
                            Column(Modifier.padding(10.dp)) {
                                Text(f.name, maxLines = 2, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.titleSmall)
                                Text(f.meta, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 2)
                                if (f.note.isNotBlank()) {
                                    Text(f.note, maxLines = 2, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(top = 4.dp))
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    menuFor?.let { f ->
        AlertDialog(
            onDismissRequest = { menuFor = null },
            title = { Text(f.name, maxLines = 2, overflow = TextOverflow.Ellipsis) },
            text = {
                Column {
                    TextButton(onClick = { menuFor = null; vm.open(Uri.parse(f.uri)) }) { Text("Open") }
                    TextButton(onClick = { menuFor = null; preview = f }) { Text("Quick look") }
                    if (f.recent) {
                        TextButton(onClick = { menuFor = null; noteFor = f }) { Text(if (f.note.isBlank()) "Add note" else "Edit note") }
                        TextButton(onClick = { menuFor = null; vm.removeRecent(f.uri) }) { Text("Remove from recent") }
                    }
                }
            },
            confirmButton = { TextButton(onClick = { menuFor = null }) { Text("Close") } },
        )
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
            title = { Text("Remove this folder from the library?") },
            text = { Text("The folder and its files stay on the tablet; they just stop showing here.") },
            confirmButton = { TextButton(onClick = { vm.removeFolder(uri); source = RECENT; removeFolder = null }) { Text("Remove") } },
            dismissButton = { TextButton(onClick = { removeFolder = null }) { Text("Cancel") } },
        )
    }
    preview?.let { f ->
        QuickLook(vm, f.uri, f.name, onOpen = { preview = null; vm.open(Uri.parse(f.uri)) }, onDismiss = { preview = null })
    }
}

@Composable
private fun Thumb(vm: EditorViewModel, uri: String) {
    var bmp by remember(uri) { mutableStateOf<Bitmap?>(null) }
    LaunchedEffect(uri, vm.recents) { bmp = withContext(Dispatchers.IO) { vm.library.thumb(uri) } }
    Box(Modifier.fillMaxWidth().aspectRatio(0.77f).background(Color(0xFFF3F4F6)), contentAlignment = Alignment.Center) {
        val b = bmp
        if (b != null) Image(b.asImageBitmap(), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        else Text("PDF", style = MaterialTheme.typography.titleLarge, color = Color(0xFF9CA3AF))
    }
}

/** Read-only page preview without leaving the library (desktop "quick look"). */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun QuickLook(vm: EditorViewModel, uri: String, name: String, onOpen: () -> Unit, onDismiss: () -> Unit) {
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
        Surface(Modifier.fillMaxSize(), color = Color(0xFFE5E7EB)) {
            Column(Modifier.fillMaxSize()) {
                Surface(tonalElevation = 2.dp) {
                    Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                        IconButton(onClick = onDismiss) { Icon(Icons.Filled.Close, "Close") }
                        Column(Modifier.weight(1f)) {
                            Text(name, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.titleMedium)
                            doc?.let { Text("${it.pageCount} pages", style = MaterialTheme.typography.bodySmall) }
                        }
                        Button(onClick = onOpen) { Text("Open") }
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
        Modifier.fillMaxWidth(0.9f).aspectRatio((size.width / size.height).toFloat().coerceIn(0.2f, 5f)).background(Color.White),
        contentAlignment = Alignment.Center,
    ) {
        val b = bmp
        if (b != null) Image(b.asImageBitmap(), "Page ${index + 1}", Modifier.fillMaxSize())
        else Text("${index + 1}", color = Color(0xFF9CA3AF))
    }
    Text("${index + 1}", style = MaterialTheme.typography.labelSmall, modifier = Modifier.height(16.dp))
}
