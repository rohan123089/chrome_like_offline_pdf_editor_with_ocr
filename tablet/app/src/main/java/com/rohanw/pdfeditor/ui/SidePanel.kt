package com.rohanw.pdfeditor.ui

import android.graphics.Bitmap
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.PrimaryTabRow
import androidx.compose.material3.Surface
import androidx.compose.material3.Tab
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.rohanw.pdfeditor.editor.DocState
import com.rohanw.pdfeditor.editor.EditorViewModel
import com.rohanw.pdfeditor.pdf.OutlineItem

private const val THUMB_PX = 220

/** Pages and outline. [onPicked] runs after a thumbnail or outline entry jumps to its page. */
@Composable
fun SidePanel(
    vm: EditorViewModel,
    state: DocState.Ready,
    onPageMenu: (Int) -> Unit,
    modifier: Modifier = Modifier,
    width: Dp = 200.dp,
    onPicked: () -> Unit = {},
) {
    var tab by rememberSaveable { mutableIntStateOf(0) }
    Surface(modifier.width(width).fillMaxHeight(), tonalElevation = 1.dp) {
        Column {
            PrimaryTabRow(selectedTabIndex = tab) {
                Tab(tab == 0, { tab = 0 }, text = { Text("Pages") })
                Tab(tab == 1, { tab = 1 }, text = { Text("Outline") })
            }
            when (tab) {
                0 -> Thumbnails(vm, state, onPageMenu, onPicked)
                else -> Outline(vm, state, onPicked)
            }
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun Thumbnails(vm: EditorViewModel, state: DocState.Ready, onPageMenu: (Int) -> Unit, onPicked: () -> Unit) {
    val thumbs = remember(state.doc) { mutableStateMapOf<Int, Bitmap>() }
    val listState = rememberLazyListState()
    LaunchedEffect(vm.currentPage) {
        val visible = listState.layoutInfo.visibleItemsInfo.map { it.index }
        if ((vm.currentPage - 1) !in visible) listState.animateScrollToItem((vm.currentPage - 1).coerceAtLeast(0))
    }
    LazyColumn(state = listState, modifier = Modifier.fillMaxSize()) {
        items(state.sizes.size, key = { it }) { i ->
            LaunchedEffect(state.doc, i) {
                if (thumbs[i] == null) state.doc.render(i, THUMB_PX)?.let { thumbs[i] = it }
            }
            val size = state.sizes[i]
            val current = vm.currentPage == i + 1
            Column(
                Modifier.fillMaxWidth()
                    .combinedClickable(onClick = { vm.goToPage(i + 1); onPicked() }, onLongClick = { onPageMenu(i) })
                    .padding(horizontal = 24.dp, vertical = 8.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Box(
                    Modifier.fillMaxWidth()
                        .aspectRatio((size.width / size.height).toFloat())
                        .background(Color.White)
                        .border(if (current) 3.dp else 1.dp, if (current) MaterialTheme.colorScheme.primary else Color(0x33000000)),
                ) {
                    thumbs[i]?.let { Image(it.asImageBitmap(), "Page ${i + 1}", Modifier.fillMaxSize(), contentScale = ContentScale.FillBounds) }
                }
                Text("${i + 1}", style = MaterialTheme.typography.labelMedium, modifier = Modifier.padding(top = 2.dp))
            }
        }
    }
}

@Composable
private fun Outline(vm: EditorViewModel, state: DocState.Ready, onPicked: () -> Unit) {
    var items by remember(state.doc) { mutableStateOf<List<OutlineItem>?>(null) }
    LaunchedEffect(state.doc) { items = state.doc.outline() }
    val list = items
    when {
        list == null -> Unit
        list.isEmpty() -> Text("This PDF has no outline.", Modifier.padding(16.dp), style = MaterialTheme.typography.bodyMedium)
        else -> LazyColumn(Modifier.fillMaxSize()) {
            items(list) { item ->
                Text(
                    item.title.ifBlank { "Page ${item.page + 1}" },
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    style = MaterialTheme.typography.bodyMedium,
                    modifier = Modifier.fillMaxWidth()
                        .combinedClickableCompat { vm.goToPage(item.page + 1); onPicked() }
                        .padding(start = (12 + item.depth * 14).dp, end = 8.dp, top = 8.dp, bottom = 8.dp),
                )
            }
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
private fun Modifier.combinedClickableCompat(onClick: () -> Unit) = this.combinedClickable(onClick = onClick)
