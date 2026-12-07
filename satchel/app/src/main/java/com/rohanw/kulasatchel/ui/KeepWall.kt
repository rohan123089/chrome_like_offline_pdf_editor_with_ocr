package com.rohanw.kulasatchel.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Alarm
import androidx.compose.material.icons.outlined.KeyboardArrowDown
import androidx.compose.material.icons.outlined.KeyboardArrowUp
import androidx.compose.material.icons.outlined.Link
import androidx.compose.material.icons.outlined.Mic
import androidx.compose.material.icons.outlined.PushPin
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.rohanw.kulasatchel.SatchelViewModel
import com.rohanw.kulasatchel.ui.theme.Paper
import com.rohanw.kulasatchel.vault.KeepFormat
import com.rohanw.kulasatchel.vault.WallStyleFormat

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun KeepWall(vm: SatchelViewModel) {
    var query by remember { mutableStateOf("") }
    var labelFilter by remember { mutableStateOf<String?>(null) }

    val allLabels = remember(vm.keepCards) {
        vm.keepCards.flatMap { it.labels }.distinct().sorted()
    }

    val filtered = remember(vm.keepCards, vm.keepArchived, query, labelFilter) {
        var list = if (labelFilter == "Archive") vm.keepArchived else vm.keepCards
        if (labelFilter != null && labelFilter != "All" && labelFilter != "Archive") {
            list = list.filter { labelFilter in it.labels }
        }
        val q = query.trim().lowercase()
        if (q.isNotEmpty()) {
            list = list.filter {
                it.title.lowercase().contains(q) || it.preview.lowercase().contains(q)
            }
        }
        list
    }

    val pad = when (vm.wallStyle.size) {
        "compact" -> 6.dp
        "large" -> 14.dp
        else -> 10.dp
    }
    val deskPattern = when (vm.wallStyle.background) {
        "dots" -> Modifier.drawBehind {
            val step = 20.dp.toPx()
            val ink = Color(0x2E000000)
            var y = 0f
            while (y < size.height) {
                var x = 0f
                while (x < size.width) {
                    drawCircle(ink, radius = 1.2f, center = Offset(x, y))
                    x += step
                }
                y += step
            }
        }
        "grid" -> Modifier.drawBehind {
            val step = 24.dp.toPx()
            val ink = Color(0x18000000)
            var x = 0f
            while (x < size.width) {
                drawLine(ink, Offset(x, 0f), Offset(x, size.height), strokeWidth = 1f)
                x += step
            }
            var y = 0f
            while (y < size.height) {
                drawLine(ink, Offset(0f, y), Offset(size.width, y), strokeWidth = 1f)
                y += step
            }
        }
        else -> Modifier
    }

    val col0 = remember(filtered) { filtered.filterIndexed { i, _ -> i % 2 == 0 } }
    val col1 = remember(filtered) { filtered.filterIndexed { i, _ -> i % 2 == 1 } }

    Column(Modifier.fillMaxSize().then(deskPattern)) {
        if (vm.arrangeMode) {
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text("Arrange", style = MaterialTheme.typography.titleMedium, color = Paper.colors.ink, modifier = Modifier.weight(1f))
                TextButton(onClick = { vm.styleSheetOpen = true }) { Text("Style") }
                TextButton(onClick = { vm.arrangeMode = false }) { Text("Done") }
            }
            Text(
                "Use the arrows to move a card. Order is saved on the card’s rank.",
                style = MaterialTheme.typography.bodySmall,
                color = Paper.colors.muted,
                modifier = Modifier.padding(horizontal = 12.dp),
            )
            Spacer(Modifier.height(8.dp))
        } else {
            Row(
                Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 12.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                OutlinedTextField(
                    value = query,
                    onValueChange = { query = it },
                    modifier = Modifier.weight(1f),
                    placeholder = { Text("Search notes", color = Paper.colors.muted) },
                    leadingIcon = { Icon(Icons.Outlined.Search, contentDescription = null, tint = Paper.colors.muted) },
                    singleLine = true,
                    shape = RoundedCornerShape(24.dp),
                )
                TextButton(onClick = { vm.arrangeMode = true }) { Text("Arrange") }
            }
        }

        Row(
            Modifier
                .fillMaxWidth()
                .padding(horizontal = 12.dp)
                .clip(RoundedCornerShape(8.dp))
                .background(Paper.colors.surface)
                .border(1.dp, Paper.colors.line, RoundedCornerShape(8.dp))
                .clickable { vm.plusOpen = true }
                .padding(horizontal = 14.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("Take a note…", style = MaterialTheme.typography.bodyLarge, color = Paper.colors.muted)
        }

        Spacer(Modifier.height(10.dp))

        Row(
            Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState())
                .padding(horizontal = 12.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            LabelChip("All", selected = labelFilter == null || labelFilter == "All") { labelFilter = "All" }
            for (lbl in allLabels) {
                LabelChip(lbl, selected = labelFilter == lbl) { labelFilter = lbl }
            }
            LabelChip("Archive", selected = labelFilter == "Archive") { labelFilter = "Archive" }
        }

        Spacer(Modifier.height(8.dp))

        PaneState(
            loading = vm.loading,
            empty = filtered.isEmpty(),
            emptyText = if (labelFilter == "Archive") "No archived cards here yet" else "No Keep cards yet",
            error = vm.paneError,
            loadingText = "Loading Keep…",
        ) {
            LazyColumn(
                Modifier
                    .fillMaxSize()
                    .padding(horizontal = 8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                val rows = maxOf(col0.size, col1.size)
                items(rows, key = { "row-$it" }) { rowIndex ->
                    Row(
                        Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Box(Modifier.weight(1f)) {
                            col0.getOrNull(rowIndex)?.let { KeepWallCard(it, vm, pad) }
                        }
                        Box(Modifier.weight(1f)) {
                            col1.getOrNull(rowIndex)?.let { KeepWallCard(it, vm, pad) }
                        }
                    }
                }
                item { Spacer(Modifier.height(72.dp)) }
            }
        }
    }

    if (vm.styleSheetOpen) {
        WallStyleSheet(vm)
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun WallStyleSheet(vm: SatchelViewModel) {
    var bg by remember(vm.wallStyle) { mutableStateOf(vm.wallStyle.background) }
    var size by remember(vm.wallStyle) { mutableStateOf(vm.wallStyle.size) }
    ModalBottomSheet(onDismissRequest = { vm.styleSheetOpen = false }, containerColor = Paper.colors.surface) {
        Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text("Style for this page", style = MaterialTheme.typography.titleMedium)
            Text("Keep wall", style = MaterialTheme.typography.labelMedium, color = Paper.colors.muted)
            Text("Background", style = MaterialTheme.typography.labelLarge, color = Paper.colors.muted)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                for (b in WallStyleFormat.BACKGROUNDS) {
                    FilterChip(selected = bg == b, onClick = { bg = b }, label = { Text(b.replaceFirstChar { it.titlecase() }) })
                }
            }
            Text("Card size", style = MaterialTheme.typography.labelLarge, color = Paper.colors.muted)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                for (s in WallStyleFormat.SIZES) {
                    FilterChip(selected = size == s, onClick = { size = s }, label = { Text(s.replaceFirstChar { it.titlecase() }) })
                }
            }
            TextButton(
                onClick = { vm.saveWallStyle(WallStyleFormat.Style(bg, size)) },
                modifier = Modifier.fillMaxWidth(),
            ) { Text("Save on Keep/_wall.md") }
            Spacer(Modifier.height(16.dp))
        }
    }
}

@Composable
private fun LabelChip(label: String, selected: Boolean, onClick: () -> Unit) {
    FilterChip(
        selected = selected,
        onClick = onClick,
        label = { Text(label, style = MaterialTheme.typography.labelMedium) },
    )
}

@Composable
private fun KeepWallCard(card: SatchelViewModel.CardRow, vm: SatchelViewModel, pad: androidx.compose.ui.unit.Dp = 10.dp) {
    val shape = RoundedCornerShape(8.dp)
    val previewText = remember(card.preview, card.snapshot) {
        card.preview.ifBlank {
            KeepFormat.bodyWithoutTitle(KeepFormat.parseCard(card.snapshot.text)).take(120)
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
    val crumb = if (card.linkedPath.isNotBlank()) KeepFormat.crumbOf(card.linkedPath) else ""

    Column(
        Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(Paper.tint(card.color))
            .border(1.dp, Paper.colors.line.copy(alpha = 0.6f), shape)
            .clickable(enabled = !vm.arrangeMode) { vm.openCard(card.rel) }
            .padding(pad),
    ) {
        if (vm.arrangeMode) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                IconButton(onClick = { vm.moveCard(card.rel, -1) }, modifier = Modifier.size(32.dp)) {
                    Icon(Icons.Outlined.KeyboardArrowUp, contentDescription = "Move up", tint = Paper.colors.muted)
                }
                IconButton(onClick = { vm.moveCard(card.rel, 1) }, modifier = Modifier.size(32.dp)) {
                    Icon(Icons.Outlined.KeyboardArrowDown, contentDescription = "Move down", tint = Paper.colors.muted)
                }
            }
        }
        if (crumb.isNotBlank()) {
            Text(
                crumb,
                style = MaterialTheme.typography.labelMedium,
                color = Paper.colors.muted,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Spacer(Modifier.height(4.dp))
        }

        when {
            card.kind == "photo" || (imageRel.isNotBlank() && card.kind != "link") -> {
                if (imageRel.isNotBlank()) {
                    VaultImage(imageRel, vm, height = 88.dp)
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
                color = Paper.colors.ink.copy(alpha = 0.85f),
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
