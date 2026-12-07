package com.rohanw.pdfeditor.ui

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.graphics.Canvas as ACanvas
import android.graphics.Color as AColor
import android.graphics.Paint
import android.graphics.Path as APath
import android.net.Uri
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.Redo
import androidx.compose.material.icons.automirrored.outlined.Undo
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material.icons.outlined.VisibilityOff
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.rohanw.pdfeditor.core.Annotation
import com.rohanw.pdfeditor.core.InkMath
import com.rohanw.pdfeditor.core.InkPoint
import com.rohanw.pdfeditor.note.MarkdownHtml
import com.rohanw.pdfeditor.note.NoteInkMode
import com.rohanw.pdfeditor.note.NoteInkTool
import com.rohanw.pdfeditor.note.NoteViewModel
import com.rohanw.pdfeditor.pdf.OpeFile
import com.rohanw.pdfeditor.ui.theme.Desk

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NoteScreen(vm: NoteViewModel) {
    val snackbar = remember { SnackbarHostState() }
    var webView by remember { mutableStateOf<WebView?>(null) }
    val live = remember { mutableStateListOf<InkPoint>() }
    var liveHl by remember { mutableStateOf(false) }

    LaunchedEffect(vm) {
        vm.messages.collect { snackbar.showSnackbar(it) }
    }

    Scaffold(
        topBar = {
            TopAppBar(
                navigationIcon = {
                    IconButton(onClick = { vm.close() }) {
                        Icon(Icons.AutoMirrored.Outlined.ArrowBack, "Back")
                    }
                },
                title = {
                    Text(vm.title.ifBlank { vm.name }, maxLines = 1, overflow = TextOverflow.Ellipsis)
                },
                actions = {
                    @Suppress("UNUSED_VARIABLE") val hv = vm.historyVersion
                    IconButton(onClick = vm::undo, enabled = vm.canUndo()) {
                        Icon(Icons.AutoMirrored.Outlined.Undo, "Undo")
                    }
                    IconButton(onClick = vm::redo, enabled = vm.canRedo()) {
                        Icon(Icons.AutoMirrored.Outlined.Redo, "Redo")
                    }
                },
            )
        },
        snackbarHost = { SnackbarHost(snackbar) },
    ) { padding ->
        Column(Modifier.padding(padding).fillMaxSize()) {
            NoteInkBar(vm)
            Box(Modifier.weight(1f).fillMaxWidth().background(Desk.colors.bg)) {
                when {
                    vm.loading -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        CircularProgressIndicator()
                    }
                    vm.error != null -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        Text(vm.error ?: "", color = MaterialTheme.colorScheme.error)
                    }
                    else -> {
                        NoteReadingSurface(
                            html = vm.html,
                            inkMode = vm.inkMode,
                            inkTool = vm.inkTool,
                            items = vm.items,
                            live = live,
                            liveHl = liveHl,
                            scrollY = vm.scrollY,
                            penColor = vm.penColor,
                            highlighterColor = vm.highlighterColor,
                            penWidth = vm.penWidth,
                            onReady = { webView = it },
                            onScrollY = vm::updateScrollY,
                            onWikilink = { target, sub ->
                                vm.followLink(target, sub) { heading ->
                                    webView?.evaluateJavascript(
                                        "document.getElementById(${jsStr(MarkdownHtml.headingId(heading))})" +
                                            "?.scrollIntoView({behavior:'smooth',block:'start'})",
                                        null,
                                    )
                                }
                            },
                            onExternal = { url ->
                                webView?.context?.startActivity(
                                    Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                                )
                            },
                            onStroke = { pts, hl -> vm.addStroke(pts, hl) },
                            onErase = { x, y -> vm.eraseAt(x, y) },
                            onLive = { pts, hl ->
                                live.clear()
                                live.addAll(pts)
                                liveHl = hl
                            },
                        )
                    }
                }
            }
        }
    }

    DisposableEffect(Unit) {
        onDispose { vm.flush() }
    }
}

@Composable
private fun NoteInkBar(vm: NoteViewModel) {
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        FilterChip(
            selected = vm.inkMode == NoteInkMode.Off,
            onClick = { vm.changeInkMode(NoteInkMode.Off) },
            label = { Text("Off") },
            leadingIcon = { Icon(Icons.Outlined.VisibilityOff, null, Modifier.size(16.dp)) },
        )
        FilterChip(
            selected = vm.inkMode == NoteInkMode.Show,
            onClick = { vm.changeInkMode(NoteInkMode.Show) },
            label = { Text("Show") },
            leadingIcon = { Icon(Icons.Outlined.Visibility, null, Modifier.size(16.dp)) },
        )
        FilterChip(
            selected = vm.inkMode == NoteInkMode.Draw,
            onClick = { vm.changeInkMode(NoteInkMode.Draw) },
            label = { Text("Draw") },
            leadingIcon = { Icon(Icons.Outlined.Edit, null, Modifier.size(16.dp)) },
        )
        if (vm.inkMode == NoteInkMode.Draw) {
            FilterChip(selected = vm.inkTool == NoteInkTool.Pen, onClick = { vm.inkTool = NoteInkTool.Pen }, label = { Text("Pen") })
            FilterChip(selected = vm.inkTool == NoteInkTool.Highlighter, onClick = { vm.inkTool = NoteInkTool.Highlighter }, label = { Text("Hi") })
            FilterChip(selected = vm.inkTool == NoteInkTool.Eraser, onClick = { vm.inkTool = NoteInkTool.Eraser }, label = { Text("Erase") })
        }
    }
}

/**
 * WebView for reading + an Android overlay that paints ink and, in Draw mode only,
 * captures stylus. The overlay returns false for touches when not drawing so scroll
 * and wikilink taps reach the WebView (desktop Show-mode pointer-events: none parity).
 */
@SuppressLint("SetJavaScriptEnabled")
@Composable
private fun NoteReadingSurface(
    html: String,
    inkMode: NoteInkMode,
    inkTool: NoteInkTool,
    items: List<Annotation>,
    live: List<InkPoint>,
    liveHl: Boolean,
    scrollY: Float,
    penColor: String,
    highlighterColor: String,
    penWidth: Double,
    onReady: (WebView) -> Unit,
    onScrollY: (Float) -> Unit,
    onWikilink: (String, String) -> Unit,
    onExternal: (String) -> Unit,
    onStroke: (List<InkPoint>, Boolean) -> Unit,
    onErase: (Double, Double) -> Unit,
    onLive: (List<InkPoint>, Boolean) -> Unit,
) {
    val bridge = remember {
        object {
            var wikilink: (String, String) -> Unit = { _, _ -> }
            var external: (String) -> Unit = {}

            @JavascriptInterface
            fun openWikilink(target: String, subpath: String) {
                wikilink(target, subpath)
            }

            @JavascriptInterface
            fun openExternal(url: String) {
                external(url)
            }
        }
    }
    bridge.wikilink = onWikilink
    bridge.external = onExternal

    val inkToolNow by rememberUpdatedState(inkTool)
    val scrollNow by rememberUpdatedState(scrollY)
    val onStrokeNow by rememberUpdatedState(onStroke)
    val onEraseNow by rememberUpdatedState(onErase)
    val onLiveNow by rememberUpdatedState(onLive)

    Box(Modifier.fillMaxSize()) {
        AndroidView(
            modifier = Modifier.fillMaxSize(),
            factory = { ctx ->
                val root = FrameLayout(ctx)
                val wv = WebView(ctx).apply {
                    layoutParams = FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT)
                    setBackgroundColor(AColor.TRANSPARENT)
                    settings.javaScriptEnabled = true
                    settings.domStorageEnabled = false
                    addJavascriptInterface(bridge, "KulaNote")
                    webViewClient = object : WebViewClient() {
                        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                            val u = request.url ?: return true
                            val s = u.toString()
                            if (s.startsWith("http://") || s.startsWith("https://") || s.startsWith("mailto:")) {
                                onExternal(s)
                                return true
                            }
                            return true
                        }

                        override fun onPageFinished(view: WebView, url: String?) {
                            view.evaluateJavascript(WIKILINK_HOOK, null)
                            onReady(view)
                        }
                    }
                    setOnScrollChangeListener { _, _, y, _, _ -> onScrollY(y.toFloat()) }
                }
                val capture = StylusInkCaptureView(ctx).apply {
                    layoutParams = FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT)
                    scrollYProvider = { scrollNow }
                    toolProvider = { inkToolNow }
                    listener = object : StylusInkCaptureView.Listener {
                        override fun onLiveStroke(points: List<InkPoint>, highlighter: Boolean) {
                            onLiveNow(points, highlighter)
                        }
                        override fun onStrokeFinished(points: List<InkPoint>, highlighter: Boolean) {
                            onLiveNow(emptyList(), highlighter)
                            onStrokeNow(points, highlighter)
                        }
                        override fun onErase(x: Double, y: Double) {
                            onEraseNow(x, y)
                        }
                    }
                }
                root.addView(wv)
                root.addView(capture)
                root.tag = NoteSurfaceViews(wv, capture)
                root
            },
            update = { root ->
                val views = root.tag as NoteSurfaceViews
                views.capture.drawEnabled = inkMode == NoteInkMode.Draw
                views.capture.setInkPaint(
                    visible = inkMode != NoteInkMode.Off,
                    items = items,
                    live = live,
                    liveHl = liveHl,
                    scrollY = scrollY,
                    penColor = penColor,
                    highlighterColor = highlighterColor,
                    penWidth = penWidth,
                )
                if (views.web.tag != html) {
                    views.web.tag = html
                    views.web.loadDataWithBaseURL(null, html, "text/html", "UTF-8", null)
                }
                onReady(views.web)
            },
        )
    }
}

private data class NoteSurfaceViews(val web: WebView, val capture: StylusInkCaptureView)

/**
 * Sits above the WebView. Paints ink in onDraw (non-interactive). Stylus/eraser
 * events are consumed only when [drawEnabled]; otherwise touches fall through so
 * scroll and link taps reach the WebView.
 */
private class StylusInkCaptureView(context: Context) : View(context) {
    interface Listener {
        fun onLiveStroke(points: List<InkPoint>, highlighter: Boolean)
        fun onStrokeFinished(points: List<InkPoint>, highlighter: Boolean)
        fun onErase(x: Double, y: Double)
    }

    init {
        setWillNotDraw(false)
    }

    var drawEnabled = false
    var scrollYProvider: () -> Float = { 0f }
    var toolProvider: () -> NoteInkTool = { NoteInkTool.Pen }
    var listener: Listener? = null

    private var paintVisible = false
    private var inkItems: List<Annotation> = emptyList()
    private var livePoints: List<InkPoint> = emptyList()
    private var liveHl = false
    private var contentScrollY = 0f
    private var penColorCss = "#111827"
    private var highlighterColorCss = "#fff200"
    private var strokeWidth = 2.0

    private val stroke = ArrayList<InkPoint>()
    private var highlighter = false
    private var erasing = false
    private var pointerId = -1

    private val inkPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
    }
    private val inkPath = APath()

    fun setInkPaint(
        visible: Boolean,
        items: List<Annotation>,
        live: List<InkPoint>,
        liveHl: Boolean,
        scrollY: Float,
        penColor: String,
        highlighterColor: String,
        penWidth: Double,
    ) {
        paintVisible = visible
        inkItems = items
        livePoints = live
        this.liveHl = liveHl
        contentScrollY = scrollY
        penColorCss = penColor
        highlighterColorCss = highlighterColor
        strokeWidth = penWidth
        invalidate()
    }

    override fun onDraw(canvas: ACanvas) {
        if (!paintVisible) return
        for (ann in inkItems) {
            if (ann.type != "drawing" || ann.points.isEmpty()) continue
            drawNoteInk(
                canvas,
                ann.points,
                ann.color,
                ann.stroke ?: 2.0,
                ann.highlighter,
                contentScrollY,
            )
        }
        if (livePoints.size >= 2) {
            drawNoteInk(
                canvas,
                livePoints,
                if (liveHl) highlighterColorCss else penColorCss,
                if (liveHl) strokeWidth * 4 else strokeWidth,
                liveHl,
                contentScrollY,
            )
        }
    }

    private fun drawNoteInk(
        canvas: ACanvas,
        points: List<InkPoint>,
        colorCss: String?,
        stroke: Double,
        highlighter: Boolean,
        scrollY: Float,
    ) {
        if (points.size < 2) return
        val rgb = OpeFile.parseColor(colorCss, doubleArrayOf(0.07, 0.09, 0.16))
        val alpha = if (highlighter) (0.38f * 255).toInt() else 255
        inkPaint.color = AColor.argb(
            alpha,
            (rgb[0] * 255).toInt().coerceIn(0, 255),
            (rgb[1] * 255).toInt().coerceIn(0, 255),
            (rgb[2] * 255).toInt().coerceIn(0, 255),
        )
        inkPaint.strokeWidth = InkMath.maxPointStroke(points, stroke).toFloat()
        inkPath.rewind()
        inkPath.moveTo(points[0].x.toFloat(), points[0].y.toFloat() - scrollY)
        for (i in 1 until points.size) {
            inkPath.lineTo(points[i].x.toFloat(), points[i].y.toFloat() - scrollY)
        }
        canvas.drawPath(inkPath, inkPaint)
    }

    override fun onTouchEvent(event: MotionEvent): Boolean {
        if (!drawEnabled) return false
        val idx = event.actionIndex
        val tool = event.getToolType(idx)
        val stylus = tool == MotionEvent.TOOL_TYPE_STYLUS || tool == MotionEvent.TOOL_TYPE_ERASER
        if (!stylus) return false

        val scroll = scrollYProvider().toDouble()
        fun pt(i: Int) = InkPoint(
            event.getX(i).toDouble(),
            event.getY(i).toDouble() + scroll,
            InkMath.normalizePressure(event.getPressure(i)),
        )

        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN, MotionEvent.ACTION_POINTER_DOWN -> {
                pointerId = event.getPointerId(idx)
                erasing = toolProvider() == NoteInkTool.Eraser || tool == MotionEvent.TOOL_TYPE_ERASER
                highlighter = !erasing && toolProvider() == NoteInkTool.Highlighter
                stroke.clear()
                stroke += pt(idx)
                if (erasing) listener?.onErase(stroke.last().x, stroke.last().y)
                else listener?.onLiveStroke(stroke.toList(), highlighter)
            }
            MotionEvent.ACTION_MOVE -> {
                val i = event.findPointerIndex(pointerId)
                if (i < 0) return true
                val p = pt(i)
                if (erasing) listener?.onErase(p.x, p.y)
                else {
                    stroke += p
                    listener?.onLiveStroke(stroke.toList(), highlighter)
                }
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_POINTER_UP, MotionEvent.ACTION_CANCEL -> {
                if (event.getPointerId(idx) != pointerId && event.actionMasked != MotionEvent.ACTION_CANCEL) return true
                if (!erasing && stroke.size >= 2) listener?.onStrokeFinished(stroke.toList(), highlighter)
                else listener?.onLiveStroke(emptyList(), highlighter)
                stroke.clear()
                pointerId = -1
            }
        }
        return true
    }
}

private val WIKILINK_HOOK = """
(function(){
  if (window.__kulaHooked) return;
  window.__kulaHooked = true;
  document.addEventListener('click', function(e) {
    var a = e.target.closest('a');
    if (!a) return;
    var w = a.getAttribute('data-wikilink');
    if (w != null) {
      e.preventDefault();
      KulaNote.openWikilink(w, a.getAttribute('data-subpath') || '');
      return;
    }
    var href = a.getAttribute('href') || '';
    if (href.indexOf('http') === 0 || href.indexOf('mailto:') === 0) {
      e.preventDefault();
      KulaNote.openExternal(href);
    }
  }, true);
})();
""".trimIndent()

private fun jsStr(s: String): String =
    "\"" + s.replace("\\", "\\\\").replace("\"", "\\\"").replace("\n", "\\n") + "\""
