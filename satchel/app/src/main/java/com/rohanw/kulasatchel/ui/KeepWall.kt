package com.rohanw.kulasatchel.ui

import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.VectorConverter
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.detectDragGesturesAfterLongPress
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.lazy.staggeredgrid.LazyStaggeredGridItemInfo
import androidx.compose.foundation.lazy.staggeredgrid.LazyVerticalStaggeredGrid
import androidx.compose.foundation.lazy.staggeredgrid.StaggeredGridCells
import androidx.compose.foundation.lazy.staggeredgrid.items
import androidx.compose.foundation.lazy.staggeredgrid.rememberLazyStaggeredGridState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalViewConfiguration
import androidx.compose.ui.platform.ViewConfiguration
import androidx.compose.ui.zIndex
import kotlinx.coroutines.launch
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Alarm
import androidx.compose.material.icons.outlined.Archive
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.GridView
import androidx.compose.material.icons.outlined.Link
import androidx.compose.material.icons.outlined.Menu
import androidx.compose.material.icons.outlined.Mic
import androidx.compose.material.icons.outlined.PushPin
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.Sort
import androidx.compose.material.icons.outlined.ViewAgenda
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import com.rohanw.kulasatchel.ui.theme.SheetShape
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import com.rohanw.kulasatchel.SatchelViewModel
import com.rohanw.kulasatchel.ui.theme.Paper
import com.rohanw.kulasatchel.vault.KeepFormat

private enum class KeepSort { Rank, Title }
private enum class KeepLayout { Grid, List }

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun KeepWall(vm: SatchelViewModel) {
    var query by remember { mutableStateOf("") }
    var searchOpen by remember { mutableStateOf(false) }
    var labelFilter by remember { mutableStateOf<String?>(null) }
    var drawerOpen by remember { mutableStateOf(false) }
    var sort by remember { mutableStateOf(KeepSort.Rank) }
    var sortMenu by remember { mutableStateOf(false) }
    var layout by remember { mutableStateOf(KeepLayout.Grid) }
    var pinchAccum by remember { mutableFloatStateOf(1f) }

    val allLabels = remember(vm.keepCards) {
        vm.keepCards.flatMap { it.labels }.distinct().sorted()
    }

    val filtered = remember(vm.keepCards, vm.keepArchived, vm.keepTrashed, query, labelFilter, sort) {
        var list = when (labelFilter) {
            "Archive" -> vm.keepArchived
            "Trash" -> vm.keepTrashed
            else -> vm.keepCards
        }
        if (labelFilter != null && labelFilter != "All" && labelFilter != "Archive" && labelFilter != "Trash") {
            list = list.filter { labelFilter in it.labels }
        }
        val q = query.trim().lowercase()
        if (q.isNotEmpty()) {
            list = list.filter {
                it.title.lowercase().contains(q) || it.preview.lowercase().contains(q)
            }
        }
        when (sort) {
            KeepSort.Title -> list.sortedWith(
                compareByDescending<SatchelViewModel.CardRow> { it.pinned }.thenBy { it.title.lowercase() },
            )
            KeepSort.Rank -> list
        }
    }

    val pad = when (vm.wallStyle.size) {
        "compact" -> 6.dp
        "large" -> 14.dp
        else -> 10.dp
    }

    val canArrange = (labelFilter == null || labelFilter == "All") && query.isBlank()

    Column(
        Modifier
            .fillMaxSize()
            .background(Paper.colors.background)
            .pointerInput(vm.wallStyle.size) {
                detectTransformGestures { _, _, zoom, _ ->
                    pinchAccum *= zoom
                    when {
                        pinchAccum > 1.18f -> {
                            vm.nudgeWallSize(1, quiet = true)
                            pinchAccum = 1f
                        }
                        pinchAccum < 0.85f -> {
                            vm.nudgeWallSize(-1, quiet = true)
                            pinchAccum = 1f
                        }
                    }
                }
            },
    ) {
        // Keep chrome: [menu] [Take a note… | search bar] [search / view / sort]
        androidx.compose.animation.AnimatedContent(
            targetState = searchOpen,
            transitionSpec = {
                (androidx.compose.animation.fadeIn(androidx.compose.animation.core.tween(520, delayMillis = 120)) +
                    androidx.compose.animation.scaleIn(androidx.compose.animation.core.tween(520, delayMillis = 120), initialScale = 0.94f)) togetherWith
                    androidx.compose.animation.fadeOut(androidx.compose.animation.core.tween(300))
            },
            label = "keep-search",
        ) { searchShown ->
        Row(
            Modifier
                .fillMaxWidth()
                .padding(horizontal = 8.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            IconButton(
                onClick = { drawerOpen = true },
                modifier = Modifier.size(44.dp),
            ) {
                Icon(Icons.Outlined.Menu, contentDescription = "Labels and folders", tint = Paper.colors.ink)
            }

            if (searchShown) {
                OutlinedTextField(
                    value = query,
                    onValueChange = { query = it },
                    modifier = Modifier.weight(1f),
                    placeholder = { Text("Search Keep", color = Paper.colors.muted) },
                    singleLine = true,
                    shape = RoundedCornerShape(22.dp),
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedBorderColor = Paper.colors.line,
                        unfocusedBorderColor = Paper.colors.line,
                        focusedContainerColor = Paper.colors.surface,
                        unfocusedContainerColor = Paper.colors.surface,
                    ),
                    trailingIcon = {
                        IconButton(onClick = {
                            query = ""
                            searchOpen = false
                        }) {
                            Icon(Icons.Outlined.Close, contentDescription = "Close search", tint = Paper.colors.muted)
                        }
                    },
                )
                IconButton(
                    onClick = { layout = if (layout == KeepLayout.Grid) KeepLayout.List else KeepLayout.Grid },
                    modifier = Modifier
                        .size(44.dp)
                        .border(1.dp, Paper.colors.line, RoundedCornerShape(12.dp)),
                ) {
                    Icon(
                        if (layout == KeepLayout.Grid) Icons.Outlined.ViewAgenda else Icons.Outlined.GridView,
                        contentDescription = "Toggle list or grid",
                        tint = Paper.colors.ink,
                    )
                }
                Box {
                    IconButton(
                        onClick = { sortMenu = true },
                        modifier = Modifier
                            .size(44.dp)
                            .border(1.dp, Paper.colors.line, RoundedCornerShape(12.dp)),
                    ) {
                        Icon(Icons.Outlined.Sort, contentDescription = "Sort", tint = Paper.colors.ink)
                    }
                    DropdownMenu(expanded = sortMenu, onDismissRequest = { sortMenu = false }) {
                        DropdownMenuItem(
                            text = { Text("Manual order") },
                            onClick = { sort = KeepSort.Rank; sortMenu = false },
                        )
                        DropdownMenuItem(
                            text = { Text("Title A–Z") },
                            onClick = { sort = KeepSort.Title; sortMenu = false },
                        )
                    }
                }
                IconButton(onClick = { vm.settingsOpen = true }, modifier = Modifier.size(44.dp)) {
                    Icon(Icons.Outlined.Settings, contentDescription = "Settings", tint = Paper.colors.ink)
                }
            } else {
                Row(
                    Modifier
                        .weight(1f)
                        .height(44.dp)
                        .clip(RoundedCornerShape(22.dp))
                        .background(Paper.colors.surface)
                        .border(1.dp, Paper.colors.line, RoundedCornerShape(22.dp))
                        .clickable { vm.createKeepNoteAndOpen() }
                        .padding(horizontal = 16.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text("Take a note…", style = MaterialTheme.typography.bodyLarge, color = Paper.colors.muted)
                }
                IconButton(
                    onClick = { searchOpen = true },
                    modifier = Modifier
                        .size(44.dp)
                        .border(1.dp, Paper.colors.line, RoundedCornerShape(12.dp)),
                ) {
                    Icon(Icons.Outlined.Search, contentDescription = "Search Keep", tint = Paper.colors.ink)
                }
                IconButton(
                    onClick = { vm.settingsOpen = true },
                    modifier = Modifier.size(44.dp),
                ) {
                    Icon(Icons.Outlined.Settings, contentDescription = "Settings", tint = Paper.colors.ink)
                }
            }
        }
        }

        val activeFilter = labelFilter
        if (activeFilter != null && activeFilter != "All") {
            Row(
                Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 2.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    when (activeFilter) {
                        "Archive" -> "Archive"
                        "Trash" -> "Trash"
                        else -> activeFilter
                    },
                    style = MaterialTheme.typography.labelLarge,
                    color = Paper.colors.muted,
                    modifier = Modifier.weight(1f),
                )
                TextButton(onClick = { labelFilter = null }) { Text("All notes") }
            }
        }

        val searching = query.isNotBlank()
        PaneState(
            loading = vm.loading,
            empty = filtered.isEmpty(),
            emptyText = when {
                searching -> "No matches"
                labelFilter == "Archive" -> "No archived cards here yet"
                labelFilter == "Trash" -> "Trash is empty"
                labelFilter != null && labelFilter != "All" -> "Nothing with this label"
                else -> "No Keep cards yet"
            },
            emptySupporting = when {
                searching -> "Try a different word, or clear search."
                labelFilter == "Archive" || labelFilter == "Trash" -> null
                else -> "Tap Take a note to start."
            },
            emptyActionLabel = when {
                searching -> "Clear search"
                labelFilter != null && labelFilter != "All" -> "All notes"
                else -> "Take a note"
            },
            onEmptyAction = {
                when {
                    searching -> {
                        query = ""
                        searchOpen = false
                    }
                    labelFilter != null && labelFilter != "All" -> labelFilter = null
                    else -> vm.createKeepNoteAndOpen()
                }
            },
            error = vm.paneError,
            onRetry = { vm.refresh() },
            hasContent = vm.keepCards.isNotEmpty() || vm.keepArchived.isNotEmpty(),
            loadingText = "Loading Keep…",
        ) {
            val columns = if (layout == KeepLayout.List) 1 else 2
            val arrange = canArrange && sort == KeepSort.Rank
            val gridState = rememberLazyStaggeredGridState()
            val scope = rememberCoroutineScope()
            val haptics = LocalHapticFeedback.current
            val edgePx = with(LocalDensity.current) { 88.dp.toPx() }
            val baseConfig = LocalViewConfiguration.current
            // Pick-up should come a little sooner than the system long press.
            val quickHold = remember(baseConfig) {
                object : ViewConfiguration by baseConfig {
                    override val longPressTimeoutMillis: Long = 260L
                }
            }
            // While a card is in the hand the wall shows the new order locally; it is written once, on drop.
            var dragOrder by remember { mutableStateOf<List<String>?>(null) }
            val drag = remember { KeepDragState() }
            val latestFiltered by rememberUpdatedState(filtered) // the gesture outlives recompositions
            val shown = remember(filtered, dragOrder) {
                val order = dragOrder
                if (order == null) filtered else {
                    val byRel = filtered.associateBy { it.rel }
                    order.mapNotNull { byRel[it] }
                }
            }

            fun reorder() {
                val rel = drag.rel ?: return
                val order = dragOrder ?: return
                val items = gridState.layoutInfo.visibleItemsInfo
                val me = items.firstOrNull { it.key == rel } ?: return
                val p = drag.pointer
                // Only swap once the finger has left the card's own slot, so cards never ping-pong.
                if (keepInside(me, p)) return
                val target = items.firstOrNull { it.key != rel && keepInside(it, p) } ?: return
                val targetKey = target.key as? String ?: return
                val byRel = latestFiltered.associateBy { it.rel }
                if (byRel[rel]?.pinned != byRel[targetKey]?.pinned) return
                val now = System.currentTimeMillis()
                if (now - drag.lastSwap < 140L) return
                val to = order.indexOf(targetKey)
                if (to < 0) return
                drag.lastSwap = now
                dragOrder = order.toMutableList().also { it.remove(rel); it.add(to, rel) }
            }

            fun drop() {
                val rel = drag.rel ?: return
                val me = gridState.layoutInfo.visibleItemsInfo.firstOrNull { it.key == rel }
                val from = if (me != null) drag.pointer - drag.grab - Offset(me.offset.x.toFloat(), me.offset.y.toFloat()) else Offset.Zero
                val order = dragOrder
                scope.launch {
                    // Hand the card to its settle animation at exactly the place it was held, then let go.
                    drag.settle.snapTo(from)
                    drag.settleRel = rel
                    drag.rel = null
                    val finalIndex = order?.indexOf(rel) ?: -1
                    if (finalIndex >= 0 && latestFiltered.getOrNull(finalIndex)?.rel != rel) vm.moveCardToIndex(rel, finalIndex)
                    dragOrder = null
                    drag.settle.animateTo(Offset.Zero, spring(dampingRatio = 0.72f, stiffness = Spring.StiffnessMedium))
                    if (drag.settleRel == rel) drag.settleRel = null
                }
            }

            // Edge auto-scroll while a card is held near the top or bottom.
            val holding = drag.rel
            LaunchedEffect(holding) {
                if (holding == null) return@LaunchedEffect
                while (true) {
                    withFrameNanos { }
                    val h = gridState.layoutInfo.viewportSize.height.toFloat()
                    val y = drag.pointer.y
                    val dy = when {
                        y < edgePx -> -(edgePx - y) / edgePx * 30f
                        y > h - edgePx -> (y - (h - edgePx)) / edgePx * 30f
                        else -> 0f
                    }
                    if (dy != 0f) {
                        gridState.scrollBy(dy)
                        reorder()
                    }
                }
            }

            CompositionLocalProvider(LocalViewConfiguration provides quickHold) {
                LazyVerticalStaggeredGrid(
                    columns = StaggeredGridCells.Fixed(columns),
                    state = gridState,
                    userScrollEnabled = drag.rel == null,
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(horizontal = 8.dp)
                        .then(
                            if (arrange) {
                                Modifier.pointerInput(arrange) {
                                    detectDragGesturesAfterLongPress(
                                        onDragStart = { pos ->
                                            val start = gridState.layoutInfo.visibleItemsInfo.firstOrNull { keepInside(it, pos) }
                                            val rel = start?.key as? String
                                            if (start != null && rel != null) {
                                                scope.launch { drag.settle.stop() }
                                                drag.settleRel = null
                                                drag.grab = pos - Offset(start.offset.x.toFloat(), start.offset.y.toFloat())
                                                drag.pointer = pos
                                                dragOrder = latestFiltered.map { it.rel }
                                                drag.rel = rel
                                                haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                                            }
                                        },
                                        onDrag = { change, _ ->
                                            if (drag.rel != null) {
                                                change.consume()
                                                drag.pointer = change.position
                                                reorder()
                                            }
                                        },
                                        onDragEnd = { if (drag.rel != null) drop() },
                                        onDragCancel = { if (drag.rel != null) drop() },
                                    )
                                }
                            } else {
                                Modifier
                            },
                        ),
                    contentPadding = PaddingValues(top = 6.dp, bottom = 72.dp),
                    verticalItemSpacing = 8.dp,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    items(shown, key = { it.rel }) { card ->
                        val isDragging = drag.rel == card.rel
                        KeepWallCard(
                            card = card,
                            vm = vm,
                            pad = pad,
                            dragging = isDragging,
                            browsing = drag.rel == null,
                            translation = {
                                when {
                                    drag.rel == card.rel -> {
                                        val me = gridState.layoutInfo.visibleItemsInfo.firstOrNull { it.key == card.rel }
                                        if (me != null) drag.pointer - drag.grab - Offset(me.offset.x.toFloat(), me.offset.y.toFloat()) else Offset.Zero
                                    }
                                    drag.settleRel == card.rel -> drag.settle.value
                                    else -> Offset.Zero
                                }
                            },
                            raised = isDragging || drag.settleRel == card.rel,
                            modifier = Modifier.animateItem(
                                placementSpec = if (isDragging) null else spring<IntOffset>(dampingRatio = 0.85f, stiffness = Spring.StiffnessMediumLow),
                            ),
                        )
                    }
                }
            }
        }
    }

    if (drawerOpen) {
        ModalBottomSheet(
            shape = SheetShape,
            onDismissRequest = { drawerOpen = false },
            containerColor = Paper.colors.surface,
        ) {
            Column(Modifier.padding(horizontal = 20.dp, vertical = 8.dp)) {
                Text("Keep", style = MaterialTheme.typography.titleMedium, color = Paper.colors.ink)
                Spacer(Modifier.height(12.dp))
                DrawerRow("All notes", selected = labelFilter == null || labelFilter == "All") {
                    labelFilter = null
                    drawerOpen = false
                }
                DrawerRow("Archive", selected = labelFilter == "Archive", icon = {
                    Icon(Icons.Outlined.Archive, null, tint = Paper.colors.muted, modifier = Modifier.size(20.dp))
                }) {
                    labelFilter = "Archive"
                    drawerOpen = false
                }
                DrawerRow("Trash", selected = labelFilter == "Trash", icon = {
                    Icon(Icons.Outlined.Delete, null, tint = Paper.colors.muted, modifier = Modifier.size(20.dp))
                }) {
                    labelFilter = "Trash"
                    drawerOpen = false
                }
                if (allLabels.isNotEmpty()) {
                    HorizontalDivider(Modifier.padding(vertical = 10.dp), color = Paper.colors.line)
                    Text("Labels", style = MaterialTheme.typography.labelLarge, color = Paper.colors.muted)
                    Spacer(Modifier.height(6.dp))
                    for (lbl in allLabels) {
                        DrawerRow(lbl, selected = labelFilter == lbl) {
                            labelFilter = lbl
                            drawerOpen = false
                        }
                    }
                }
                Spacer(Modifier.height(24.dp))
            }
        }
    }
}

@Composable
private fun DrawerRow(
    label: String,
    selected: Boolean,
    icon: (@Composable () -> Unit)? = null,
    onClick: () -> Unit,
) {
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .background(if (selected) Paper.colors.ink.copy(alpha = 0.08f) else Color.Transparent)
            .clickable(onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        icon?.invoke()
        Text(label, style = MaterialTheme.typography.bodyLarge, color = Paper.colors.ink)
    }
}

@Composable
private fun KeepWallCard(
    card: SatchelViewModel.CardRow,
    vm: SatchelViewModel,
    pad: androidx.compose.ui.unit.Dp = 10.dp,
    modifier: Modifier = Modifier,
    dragging: Boolean = false,
    browsing: Boolean = true,
    raised: Boolean = false,
    translation: () -> Offset = { Offset.Zero },
) {
    val shape = RoundedCornerShape(8.dp)
    val lift by animateFloatAsState(
        if (dragging) 1f else 0f,
        animationSpec = spring(dampingRatio = 0.6f, stiffness = Spring.StiffnessMedium),
        label = "keep-card-lift",
    )
    val elevation by animateDpAsState(if (dragging) 14.dp else 0.dp, label = "keep-card-elev")
    val leadPx = with(LocalDensity.current) { 28.dp.toPx() }
    val previewText = remember(card.preview, card.snapshot) {
        card.preview.ifBlank {
            KeepFormat.editableBody(KeepFormat.parseCard(card.snapshot.text)).take(120)
        }
    }
    val checklist = remember(card.kind, card.checklist) {
        if (card.kind == "list") card.checklist.take(4) else emptyList()
    }
    val imageRel = card.image.ifBlank {
        card.attachments.firstOrNull { it.kind == "photo" }?.rel.orEmpty()
    }
    val fileRel = card.file.ifBlank {
        card.attachments.firstOrNull { it.kind == "file" }?.rel.orEmpty()
    }
    val audioRel = card.audio.ifBlank {
        card.attachments.firstOrNull { it.kind == "voice" }?.rel.orEmpty()
    }

    Column(
        modifier
            .fillMaxWidth()
            .zIndex(if (raised) 1f else 0f)
            .graphicsLayer {
                val t = translation()
                // The card rides a little above the fingertip so the finger does not hide it.
                translationX = t.x
                translationY = t.y - lift * leadPx
                val grow = 1f + 0.05f * lift
                scaleX = grow
                scaleY = grow
                rotationZ = -1.2f * lift
            }
            .shadow(elevation, shape)
            .clip(shape)
            .background(Paper.tint(card.color))
            .border(
                width = if (dragging) 2.dp else 1.dp,
                color = if (dragging) Paper.colors.accent.copy(alpha = 0.45f) else Paper.colors.line.copy(alpha = 0.6f),
                shape = shape,
            )
            .clickable(enabled = browsing) { vm.openCard(card.rel) },
    ) {
        // Photo-only cards: the photo is the whole card (no padding, no caption, no empty space).
        val genericTitle = card.title.isBlank() ||
            card.title.lowercase() in setOf("shared file", "photo", "note", "shared photo")
        if (card.kind == "photo" && imageRel.isNotBlank() && genericTitle && checklist.isEmpty()) {
            VaultPhoto(imageRel, vm)
            return@Column
        }
        Column(Modifier.fillMaxWidth().padding(pad)) {
        when {
            card.kind == "photo" || (imageRel.isNotBlank() && card.kind != "link") -> {
                if (imageRel.isNotBlank()) {
                    VaultPhoto(imageRel, vm, Modifier.clip(RoundedCornerShape(6.dp)))
                    Spacer(Modifier.height(8.dp))
                }
            }
            card.kind == "link" && imageRel.isNotBlank() -> {
                VaultImage(imageRel, vm, height = 72.dp)
                Spacer(Modifier.height(8.dp))
            }
            card.kind == "file" || fileRel.isNotBlank() -> {
                FileKindBanner(
                    kind = "file",
                    title = fileRel.substringAfterLast('/').ifBlank { card.title },
                    meta = listOf(card.sizeLabel, card.mime).filter { it.isNotBlank() }.joinToString(" · "),
                )
                Spacer(Modifier.height(8.dp))
            }
            card.kind == "voice" || audioRel.isNotBlank() -> {
                Row(
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(6.dp))
                        .background(Paper.colors.surface)
                        .padding(10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(Icons.Outlined.Mic, contentDescription = null, tint = Paper.colors.accent)
                    Spacer(Modifier.width(8.dp))
                    Text(
                        card.duration.ifBlank { "Voice note" },
                        style = MaterialTheme.typography.labelLarge,
                        color = Paper.colors.ink,
                    )
                }
                Spacer(Modifier.height(8.dp))
            }
        }

        Row(verticalAlignment = Alignment.Top) {
            if (card.pinned) {
                Icon(
                    Icons.Outlined.PushPin,
                    contentDescription = "Pinned",
                    tint = Paper.colors.muted,
                    modifier = Modifier.size(16.dp),
                )
                Spacer(Modifier.width(4.dp))
            }
            Text(
                card.title.ifBlank { "Note" },
                style = MaterialTheme.typography.titleSmall,
                color = Paper.colors.ink,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
        }

        if (checklist.isNotEmpty()) {
            Spacer(Modifier.height(6.dp))
            for (line in checklist) {
                ChecklistPreviewRow(
                    done = line.done,
                    text = line.text,
                    nested = line.nested,
                    onTick = { vm.tickChecklist(card, line.text) },
                )
            }
        } else if (previewText.isNotBlank() && card.kind != "photo") {
            Spacer(Modifier.height(6.dp))
            Text(
                previewText.take(120),
                style = MaterialTheme.typography.bodySmall,
                color = Paper.colors.onTintMuted,
                maxLines = 4,
                overflow = TextOverflow.Ellipsis,
            )
        }

        if (card.linkedPath.isNotBlank()) {
            Spacer(Modifier.height(6.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Outlined.Link, null, tint = Paper.colors.muted, modifier = Modifier.size(14.dp))
                Spacer(Modifier.width(4.dp))
                Text("Linked page", style = MaterialTheme.typography.labelMedium, color = Paper.colors.muted)
            }
        }

        val siteChip = when {
            card.kind == "link" && card.site.isNotBlank() -> card.site
            card.kind == "link" && card.url.isNotBlank() -> card.url
                .removePrefix("https://")
                .removePrefix("http://")
                .removePrefix("www.")
                .substringBefore('/')
            else -> ""
        }
        if (siteChip.isNotBlank()) {
            Spacer(Modifier.height(8.dp))
            Text(
                siteChip,
                style = MaterialTheme.typography.labelMedium,
                color = Paper.colors.accent,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier
                    .clip(RoundedCornerShape(4.dp))
                    .background(Paper.colors.background.copy(alpha = 0.55f))
                    .padding(horizontal = 6.dp, vertical = 2.dp),
            )
        }

        if (card.remind.isNotBlank()) {
            Spacer(Modifier.height(6.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Outlined.Alarm, null, tint = Paper.colors.accent, modifier = Modifier.size(14.dp))
                Spacer(Modifier.width(4.dp))
                Text(card.remind, style = MaterialTheme.typography.labelMedium, color = Paper.colors.accent, maxLines = 1)
            }
        }

        if (card.labels.isNotEmpty()) {
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                for (lbl in card.labels.take(3)) {
                    Text(
                        lbl,
                        style = MaterialTheme.typography.labelMedium,
                        color = Paper.colors.muted,
                        modifier = Modifier
                            .clip(RoundedCornerShape(4.dp))
                            .background(Paper.colors.background.copy(alpha = 0.5f))
                            .padding(horizontal = 6.dp, vertical = 2.dp),
                    )
                }
            }
        }
        }
    }
}

@Composable
private fun ChecklistPreviewRow(done: Boolean, text: String, nested: Boolean, onTick: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .padding(start = (if (nested) 8 else 0).dp, bottom = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            Modifier
                .size(18.dp)
                .clip(RoundedCornerShape(3.dp))
                .border(1.5.dp, Paper.colors.ink.copy(alpha = 0.7f), RoundedCornerShape(3.dp))
                .background(if (done) Paper.colors.ink.copy(alpha = 0.15f) else Paper.colors.surface.copy(alpha = 0.3f))
                .clickable(onClick = onTick),
        )
        Spacer(Modifier.width(6.dp))
        Text(
            text,
            style = MaterialTheme.typography.bodySmall,
            color = Paper.colors.ink,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}


/** What the wall remembers while a card is being moved. Plain state so the card can read it in the draw phase. */
private class KeepDragState {
    var rel by mutableStateOf<String?>(null)
    var pointer by mutableStateOf(Offset.Zero) // the finger, in grid coordinates
    var grab by mutableStateOf(Offset.Zero) // where inside the card it was picked up
    var settleRel by mutableStateOf<String?>(null)
    val settle = Animatable(Offset.Zero, Offset.VectorConverter)
    var lastSwap = 0L
}

private fun keepInside(info: LazyStaggeredGridItemInfo, p: Offset): Boolean =
    p.x >= info.offset.x && p.x < info.offset.x + info.size.width &&
        p.y >= info.offset.y && p.y < info.offset.y + info.size.height
