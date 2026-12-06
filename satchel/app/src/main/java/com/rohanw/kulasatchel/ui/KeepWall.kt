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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.PushPin
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.rohanw.kulasatchel.SatchelViewModel
import com.rohanw.kulasatchel.ui.theme.Paper
import com.rohanw.kulasatchel.vault.KeepFormat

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

    val col0 = remember(filtered) { filtered.filterIndexed { i, _ -> i % 2 == 0 } }
    val col1 = remember(filtered) { filtered.filterIndexed { i, _ -> i % 2 == 1 } }

    Column(Modifier.fillMaxSize()) {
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
                            col0.getOrNull(rowIndex)?.let { KeepWallCard(it, vm) }
                        }
                        Box(Modifier.weight(1f)) {
                            col1.getOrNull(rowIndex)?.let { KeepWallCard(it, vm) }
                        }
                    }
                }
                item { Spacer(Modifier.height(72.dp)) }
            }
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
private fun KeepWallCard(card: SatchelViewModel.CardRow, vm: SatchelViewModel) {
    val shape = RoundedCornerShape(8.dp)
    val previewText = remember(card.preview, card.snapshot) {
        card.preview.ifBlank {
            KeepFormat.bodyWithoutTitle(KeepFormat.parseCard(card.snapshot.text)).take(120)
        }
    }
    val checklist = remember(card.kind, card.checklist) {
        if (card.kind == "list") card.checklist.take(4) else emptyList()
    }

    Column(
        Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(Paper.tint(card.color))
            .border(1.dp, Paper.colors.line.copy(alpha = 0.6f), shape)
            .clickable { vm.openCard(card.rel) }
            .padding(10.dp),
    ) {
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
        } else if (previewText.isNotBlank()) {
            Spacer(Modifier.height(6.dp))
            Text(
                previewText.take(120),
                style = MaterialTheme.typography.bodySmall,
                color = Paper.colors.ink.copy(alpha = 0.85f),
                maxLines = 4,
                overflow = TextOverflow.Ellipsis,
            )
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