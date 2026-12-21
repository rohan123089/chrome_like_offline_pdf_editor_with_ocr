package com.rohanw.pdfeditor

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.print.PrintAttributes
import android.print.PrintManager
import android.view.MotionEvent
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import androidx.compose.runtime.LaunchedEffect
import androidx.lifecycle.lifecycleScope
import com.rohanw.pdfeditor.convert.Conversion
import com.rohanw.pdfeditor.editor.EditorEvent
import com.rohanw.pdfeditor.ui.ConvertActions
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.ComposeView
import androidx.ink.authoring.InProgressStrokesView
import com.rohanw.pdfeditor.editor.DocState
import com.rohanw.pdfeditor.editor.EditorViewModel
import com.rohanw.pdfeditor.ink.HoverOverlay
import com.rohanw.pdfeditor.ink.InkController
import com.rohanw.pdfeditor.ink.PageRegistry
import com.rohanw.pdfeditor.board.BoardViewModel
import com.rohanw.pdfeditor.note.MarkdownHtml
import com.rohanw.pdfeditor.note.NoteViewModel
import com.rohanw.pdfeditor.syncthing.SyncActivity
import com.rohanw.pdfeditor.ui.BoardActions
import com.rohanw.pdfeditor.ui.BoardScreen
import com.rohanw.pdfeditor.ui.BoardsScreen
import com.rohanw.pdfeditor.ui.EditorActions
import com.rohanw.pdfeditor.ui.EditorScreen
import com.rohanw.pdfeditor.ui.HomeScreen
import com.rohanw.pdfeditor.ui.NoteScreen
import com.rohanw.pdfeditor.ui.theme.DeskTheme

class MainActivity : ComponentActivity() {
    private val vm: EditorViewModel by viewModels()
    private val boardVm: BoardViewModel by viewModels()
    private val noteVm: NoteViewModel by viewModels()
    private lateinit var ink: InkController

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        vm.loadPrefs()
        if (savedInstanceState == null) handleViewIntent(intent)

        val registry = PageRegistry()
        val compose = ComposeView(this)
        // Sits above the Compose UI; it never takes touches itself, the controller feeds it.
        val overlay = InProgressStrokesView(this)
        ink = InkController(overlay, vm, registry)
        val hover = HoverOverlay(this)
        ink.hoverView = hover

        compose.setContent {
            DeskTheme {
                var pendingExtract by remember { mutableStateOf("") }
                var pendingSplit by remember { mutableStateOf<String?>(null) }
                val opener = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
                    if (uri != null) openPicked(uri)
                }
                val openAny = {
                    opener.launch(
                        arrayOf(
                            "application/pdf",
                            "text/markdown",
                            "text/x-markdown",
                            "text/plain",
                            "application/octet-stream",
                        ),
                    )
                }
                val saveAs = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/pdf")) { uri ->
                    if (uri != null) vm.saveAs(uri)
                }
                val image = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
                    if (uri != null) vm.placeImageFromUri(uri)
                }
                val extract = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/pdf")) { uri ->
                    if (uri != null) vm.extractPages(pendingExtract, uri)
                }
                val folder = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri ->
                    if (uri != null) vm.splitToFolder(uri, pendingSplit)
                }
                val merge = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
                    if (uri != null) vm.mergeFrom(uri)
                }
                val searchable = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/pdf")) { uri ->
                    if (uri != null) vm.saveSearchable(uri)
                }
                var pendingExport by remember { mutableStateOf(Triple("", false, 2f)) }
                var pendingFit by remember { mutableStateOf(Conversion.PageFit.Original) }
                val exportFolder = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri ->
                    if (uri != null) vm.exportImages(uri, pendingExport.first, pendingExport.second, pendingExport.third)
                }
                val compare = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
                    if (uri != null) vm.compareWith(uri)
                }
                val images = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
                    vm.imagesToPdf(uris, pendingFit)
                }
                val markdown = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
                    if (uri != null) vm.markdownToPdf(uri)
                }
                val html = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
                    if (uri != null) printHtml(uri)
                }
                val saveNew = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/pdf")) { uri ->
                    if (uri != null) {
                        persist(uri)
                        vm.saveNewPdf(uri)
                    }
                }
                val libraryFolder = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri ->
                    if (uri != null) vm.addFolder(uri)
                }
                val studyMd = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("text/markdown")) { uri ->
                    if (uri != null) vm.study.exportMarkdown(uri)
                }
                LaunchedEffect(vm) {
                    vm.events.collect { e -> if (e is EditorEvent.SaveNewPdf) saveNew.launch(e.name) }
                }
                val convert = ConvertActions(
                    imagesToPdf = { fit -> pendingFit = fit; images.launch(arrayOf("image/*")) },
                    markdownToPdf = { markdown.launch(arrayOf("text/markdown", "text/x-markdown", "text/plain", "application/octet-stream")) },
                    htmlToPdf = { html.launch(arrayOf("text/html", "application/xhtml+xml")) },
                )
                val title = (vm.docState as? DocState.Ready)?.title?.removeSuffix(".pdf")?.removeSuffix(".PDF") ?: "document"
                val actions = EditorActions(
                    open = openAny,
                    saveAs = { saveAs.launch("$title.pdf") },
                    pickImage = { image.launch("image/*") },
                    extract = { spec -> pendingExtract = spec; extract.launch("$title (pages).pdf") },
                    split = { spec -> pendingSplit = spec; folder.launch(null) },
                    merge = { merge.launch(arrayOf("application/pdf")) },
                    home = { vm.finishTextEdit(); vm.showLibrary = true },
                    saveSearchable = { searchable.launch("$title (searchable).pdf") },
                    exportImages = { spec, jpeg, scale -> pendingExport = Triple(spec, jpeg, scale); exportFolder.launch(null) },
                    compare = { compare.launch(arrayOf("application/pdf")) },
                    convert = convert,
                    exportStudy = { name -> studyMd.launch(name) },
                )
                val boardPdf = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
                    if (uri != null) boardVm.addPdf(uri)
                }
                val boardImage = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
                    if (uri != null) boardVm.viewCenter().let { (x, y) -> boardVm.placeImage(uri, x, y) }
                }
                val boardExport = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/pdf")) { uri ->
                    if (uri != null) boardVm.exportPdf(uri)
                }
                val boardActions = BoardActions(
                    addPdf = { boardPdf.launch(arrayOf("application/pdf")) },
                    addImage = { boardImage.launch("image/*") },
                    export = { name -> boardExport.launch(name) },
                )
                LaunchedEffect(noteVm) {
                    noteVm.openPdf.collect { (uri, page) ->
                        noteVm.close()
                        vm.open(uri, page = page)
                    }
                }
                val docOpen = vm.docState is DocState.Ready
                BackHandler(enabled = noteVm.active) { noteVm.close() }
                BackHandler(enabled = boardVm.active) {
                    if (boardVm.board != null) boardVm.closeBoard() else boardVm.active = false
                }
                BackHandler(enabled = !noteVm.active && !boardVm.active && docOpen && !vm.showLibrary) { actions.home() }
                BackHandler(enabled = !noteVm.active && !boardVm.active && docOpen && vm.showLibrary) { vm.showLibrary = false }
                when {
                    noteVm.active -> NoteScreen(noteVm)
                    boardVm.active && boardVm.board != null -> BoardScreen(boardVm, boardActions)
                    boardVm.active -> BoardsScreen(boardVm, onBack = { boardVm.active = false })
                    vm.showLibrary && vm.docState !is DocState.Loading && vm.docState !is DocState.NeedsPassword ->
                        HomeScreen(
                            vm,
                            onOpen = openAny,
                            onOpenNote = { uri, name, tree ->
                                persist(uri)
                                noteVm.open(uri, name, fromTree = tree)
                            },
                            onAddFolder = { libraryFolder.launch(null) },
                            onBoards = { vm.finishTextEdit(); boardVm.active = true },
                            onNewBoard = { vm.finishTextEdit(); boardVm.active = true; boardVm.createBoard("") },
                            onSync = { startActivity(Intent(this@MainActivity, SyncActivity::class.java)) },
                            convert = convert,
                        )
                    else -> EditorScreen(vm, registry, actions)
                }
            }
        }

        setContentView(
            FrameLayout(this).apply {
                addView(compose, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
                addView(overlay, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
                addView(hover, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
            },
        )
    }

    override fun dispatchTouchEvent(ev: MotionEvent): Boolean =
        if (vm.showLibrary || boardVm.active || noteVm.active) super.dispatchTouchEvent(ev)
        else ink.dispatch(ev) { super.dispatchTouchEvent(it) }

    override fun dispatchGenericMotionEvent(ev: MotionEvent): Boolean {
        if (!vm.showLibrary && !boardVm.active && !noteVm.active) ink.hover(ev) { super.dispatchTouchEvent(it) }
        else ink.hoverView?.hide()
        return super.dispatchGenericMotionEvent(ev)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleViewIntent(intent)
    }

    override fun onStop() {
        super.onStop()
        vm.autosaveNow()
        boardVm.flush()
        noteVm.flush()
    }

    private fun handleViewIntent(intent: Intent?) {
        if (intent?.action == Intent.ACTION_VIEW) intent.data?.let { uri ->
            if (boardVm.active) { boardVm.closeBoard(); boardVm.active = false }
            val name = uri.lastPathSegment?.substringAfterLast('/') ?: ""
            if (MarkdownHtml.isNoteName(name) || intent.type?.startsWith("text/") == true) {
                noteVm.open(uri, name.ifBlank { null })
            } else {
                if (noteVm.active) noteVm.close()
                vm.open(uri)
            }
        }
    }

    private fun openPicked(uri: Uri) {
        persist(uri)
        val name = runCatching {
            contentResolver.query(uri, arrayOf(android.provider.OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                if (c.moveToFirst()) c.getString(0) else null
            }
        }.getOrNull().orEmpty()
        if (MarkdownHtml.isNoteName(name)) {
            if (boardVm.active) { boardVm.closeBoard(); boardVm.active = false }
            noteVm.open(uri, name)
        } else {
            if (noteVm.active) noteVm.close()
            if (boardVm.active) { boardVm.closeBoard(); boardVm.active = false }
            vm.open(uri)
        }
    }

    private fun persist(uri: Uri) {
        val rw = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
        runCatching { contentResolver.takePersistableUriPermission(uri, rw) }
            .onFailure { runCatching { contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION) } }
    }

    // Held until the next print so the WebView outlives the system print dialog.
    private var printView: WebView? = null

    /** HTML to PDF through the system print dialog ("Save as PDF"), with scripts and network off. */
    private fun printHtml(uri: Uri) {
        lifecycleScope.launch {
            val raw = withContext(Dispatchers.IO) {
                runCatching { contentResolver.openInputStream(uri)?.use { it.readBytes().toString(Charsets.UTF_8) } }.getOrNull()
            }
            if (raw.isNullOrBlank()) {
                Toast.makeText(this@MainActivity, "Couldn't read that HTML file.", Toast.LENGTH_SHORT).show()
                return@launch
            }
            val name = Conversion.displayName(this@MainActivity, uri).substringBeforeLast('.').ifBlank { "HTML document" }
            val view = WebView(this@MainActivity)
            view.settings.javaScriptEnabled = false
            view.settings.blockNetworkLoads = true
            view.settings.allowFileAccess = false
            view.settings.allowContentAccess = false
            var printed = false
            view.webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(v: WebView, request: WebResourceRequest) = true
                override fun onPageFinished(v: WebView, url: String?) {
                    if (printed) return
                    printed = true
                    val attrs = PrintAttributes.Builder().setMediaSize(PrintAttributes.MediaSize.NA_LETTER).build()
                    getSystemService(PrintManager::class.java).print(name, v.createPrintDocumentAdapter(name), attrs)
                }
            }
            printView?.destroy()
            printView = view
            view.loadDataWithBaseURL(null, Conversion.printableHtml(raw, null), "text/html", "utf-8", null)
        }
    }
}
