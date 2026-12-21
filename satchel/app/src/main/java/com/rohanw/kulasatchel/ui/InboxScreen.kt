package com.rohanw.kulasatchel.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import com.rohanw.kulasatchel.ui.theme.SheetShape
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
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.rohanw.kulasatchel.SatchelViewModel
import com.rohanw.kulasatchel.ui.theme.Paper

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun InboxScreen(vm: SatchelViewModel) {
    var sourceFilter by remember { mutableStateOf<String?>(null) }
    var triageRow by remember { mutableStateOf<SatchelViewModel.InboxRow?>(null) }
    var triageMode by remember { mutableStateOf<String?>(null) } // todo | file | note | dest
    var newDestName by remember { mutableStateOf("") }
    var pathInput by remember { mutableStateOf("") }
    var todoListId by remember { mutableStateOf(vm.selectedListId) }

    val sources = remember(vm.inbox) {
        vm.inbox.map { it.source }.filter { it.isNotBlank() }.distinct().sorted()
    }

    val filtered = remember(vm.inbox, sourceFilter) {
        if (sourceFilter == null) vm.inbox
        else vm.inbox.filter { it.source == sourceFilter }
    }

    Column(Modifier.fillMaxSize()) {
        ConflictsBanner(vm.conflicts.size) { vm.conflictsOpen = true }
        Row(
            Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState())
                .padding(horizontal = 12.dp, vertical = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            FilterChip(
                selected = sourceFilter == null,
                onClick = { sourceFilter = null },
                label = { Text("All sources") },
            )
            for (src in sources) {
                FilterChip(
                    selected = sourceFilter == src,
                    onClick = { sourceFilter = src },
                    label = { Text(src) },
                )
            }
        }

        PaneState(
            loading = vm.loading,
            empty = filtered.isEmpty(),
            emptyText = "Inbox is clear",
            emptySupporting = "New captures from + or Share land here.",
            error = vm.paneError,
            onRetry = { vm.refresh() },
            hasContent = vm.inbox.isNotEmpty(),
        ) {
            LazyColumn(
                Modifier
                    .fillMaxSize()
                    .padding(horizontal = 12.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                items(filtered, key = { it.rel }) { row ->
                    var moreOpen by remember(row.rel) { mutableStateOf(false) }
                    Column(
                        Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(8.dp))
                            .background(Paper.colors.surface)
                            .border(1.dp, Paper.colors.line, RoundedCornerShape(8.dp))
                            .padding(14.dp),
                    ) {
                        when {
                            row.image.isNotBlank() -> VaultImage(row.image, vm, height = 96.dp)
                            row.kind == "voice" || row.kind == "file" ->
                                FileKindBanner(row.kind, row.title, row.source, Modifier.padding(bottom = 8.dp))
                        }
                        Text(
                            row.kind.replaceFirstChar { if (it.isLowerCase()) it.titlecase() else it.toString() },
                            style = MaterialTheme.typography.labelLarge,
                            color = Paper.colors.muted,
                            modifier = Modifier.padding(top = if (row.image.isNotBlank()) 8.dp else 0.dp),
                        )
                        Text(
                            row.title.ifBlank { "Capture" },
                            style = MaterialTheme.typography.titleSmall,
                            color = Paper.colors.ink,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                        )
                        if (row.preview.isNotBlank()) {
                            Text(
                                row.preview,
                                style = MaterialTheme.typography.bodyMedium,
                                color = Paper.colors.muted,
                                maxLines = 3,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.padding(top = 4.dp),
                            )
                        }
                        Text(
                            row.source,
                            style = MaterialTheme.typography.bodySmall,
                            color = Paper.colors.muted,
                            modifier = Modifier.padding(top = 4.dp),
                        )
                        val hint = when {
                            "places" in row.labels -> "Places — Keep it, or File it with your lists"
                            "recipe" in row.labels -> "Recipe — Keep it to cook from later"
                            else -> ""
                        }
                        if (hint.isNotEmpty()) {
                            Text(
                                hint,
                                style = MaterialTheme.typography.labelMedium,
                                color = Paper.colors.accent,
                                modifier = Modifier.padding(top = 2.dp),
                            )
                        }
                        val suggestions = remember(row.rel, row.snapshot.text, vm.destinations) { vm.suggestionsFor(row) }
                        if (suggestions.isNotEmpty()) {
                            Text(
                                "Suggested",
                                style = MaterialTheme.typography.labelMedium,
                                color = Paper.colors.muted,
                                modifier = Modifier.padding(top = 8.dp),
                            )
                            for (sg in suggestions) {
                                TextButton(
                                    onClick = {
                                        when (sg.action) {
                                            "keep" -> vm.keepInbox(row)
                                            "todo" -> {
                                                triageRow = row
                                                triageMode = "todo"
                                                todoListId = vm.selectedListId
                                            }
                                            "dest" -> sg.dest?.let { vm.sendToDestination(row, it) }
                                            "note" -> vm.addToNoteInbox(row, sg.value)
                                            "folder" -> vm.fileInbox(row, sg.value)
                                        }
                                    },
                                    modifier = Modifier.fillMaxWidth(),
                                ) {
                                    Column(Modifier.fillMaxWidth()) {
                                        Text(sg.label, color = Paper.colors.ink)
                                        Text(sg.reason, style = MaterialTheme.typography.bodySmall, color = Paper.colors.muted)
                                    }
                                }
                            }
                        }
                        Row(
                            Modifier
                                .fillMaxWidth()
                                .padding(top = 8.dp),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Button(onClick = { vm.keepInbox(row) }) { Text("Keep it") }
                            if (row.kind == "link") {
                                TextButton(onClick = { vm.readLaterInbox(row) }) {
                                    Text("Read later", color = Paper.colors.ink)
                                }
                            }
                            TextButton(onClick = { vm.throwInbox(row) }) {
                                Text("Throw away", color = Paper.colors.ink)
                            }
                            Spacer(Modifier.weight(1f))
                            Box {
                                IconButton(onClick = { moreOpen = true }) {
                                    Icon(Icons.Outlined.MoreVert, contentDescription = "More actions", tint = Paper.colors.muted)
                                }
                                DropdownMenu(expanded = moreOpen, onDismissRequest = { moreOpen = false }) {
                                    DropdownMenuItem(
                                        text = { Text("Send to…") },
                                        onClick = {
                                            moreOpen = false
                                            triageRow = row
                                            triageMode = "dest"
                                            newDestName = ""
                                        },
                                    )
                                    DropdownMenuItem(
                                        text = { Text("Make to-dos") },
                                        onClick = {
                                            moreOpen = false
                                            triageRow = row
                                            triageMode = "todo"
                                            todoListId = vm.selectedListId
                                        },
                                    )
                                    DropdownMenuItem(
                                        text = { Text("File…") },
                                        onClick = {
                                            moreOpen = false
                                            triageRow = row
                                            triageMode = "file"
                                            pathInput = ""
                                        },
                                    )
                                    DropdownMenuItem(
                                        text = { Text("Add to note…") },
                                        onClick = {
                                            moreOpen = false
                                            triageRow = row
                                            triageMode = "note"
                                            pathInput = ""
                                        },
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    val row = triageRow
    val mode = triageMode
    if (row != null && mode != null) {
        ModalBottomSheet(
            shape = SheetShape,
            onDismissRequest = {
                triageRow = null
                triageMode = null
            },
            containerColor = Paper.colors.surface,
        ) {
            Column(
                Modifier
                    .padding(horizontal = 20.dp)
                    .navigationBarsPadding(),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                when (mode) {
                    "todo" -> {
                        Text("Make to-dos", style = MaterialTheme.typography.titleMedium)
                        Text(
                            "Adds checklist lines (or the title) to a list. The capture stays in Inbox with a trail.",
                            style = MaterialTheme.typography.bodySmall,
                            color = Paper.colors.muted,
                        )
                        Row(
                            Modifier.horizontalScroll(rememberScrollState()),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            for (list in vm.todoLists) {
                                FilterChip(
                                    selected = todoListId == list.id,
                                    onClick = { todoListId = list.id },
                                    label = { Text(list.name) },
                                )
                            }
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), modifier = Modifier.fillMaxWidth()) {
                            TextButton(
                                onClick = {
                                    triageRow = null
                                    triageMode = null
                                },
                                modifier = Modifier.weight(1f),
                            ) { Text("Cancel") }
                            TextButton(
                                onClick = {
                                    vm.makeTodosInbox(row, todoListId)
                                    triageRow = null
                                    triageMode = null
                                },
                                modifier = Modifier.weight(1f),
                            ) { Text("Add to-dos") }
                        }
                    }
                    "dest" -> {
                        Text("Send to…", style = MaterialTheme.typography.titleMedium)
                        Text(
                            "Adds a line to the destination note and moves the capture out of the Inbox.",
                            style = MaterialTheme.typography.bodySmall,
                            color = Paper.colors.muted,
                        )
                        Row(
                            Modifier.horizontalScroll(rememberScrollState()),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            for (d in vm.destinations) {
                                FilterChip(
                                    selected = false,
                                    onClick = {
                                        vm.sendToDestination(row, d)
                                        triageRow = null
                                        triageMode = null
                                    },
                                    label = { Text(d.name) },
                                )
                            }
                        }
                        OutlinedTextField(
                            value = newDestName,
                            onValueChange = { newDestName = it },
                            label = { Text("Or a new destination, e.g. Gift ideas") },
                            modifier = Modifier.fillMaxWidth(),
                            singleLine = true,
                        )
                        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), modifier = Modifier.fillMaxWidth()) {
                            TextButton(
                                onClick = {
                                    triageRow = null
                                    triageMode = null
                                },
                                modifier = Modifier.weight(1f),
                            ) { Text("Cancel") }
                            TextButton(
                                enabled = com.rohanw.kulasatchel.vault.Routing.safeName(newDestName).isNotEmpty(),
                                onClick = {
                                    vm.sendToDestination(row, com.rohanw.kulasatchel.vault.Routing.newDestination(newDestName))
                                    triageRow = null
                                    triageMode = null
                                },
                                modifier = Modifier.weight(1f),
                            ) { Text("Create and send") }
                        }
                    }
                    "file" -> {
                        Text("File in folder", style = MaterialTheme.typography.titleMedium)
                        OutlinedTextField(
                            value = pathInput,
                            onValueChange = { pathInput = it },
                            label = { Text("Folder (e.g. Medical School/Topics)") },
                            modifier = Modifier.fillMaxWidth(),
                            singleLine = true,
                        )
                        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), modifier = Modifier.fillMaxWidth()) {
                            TextButton(
                                onClick = {
                                    triageRow = null
                                    triageMode = null
                                },
                                modifier = Modifier.weight(1f),
                            ) { Text("Cancel") }
                            TextButton(
                                onClick = {
                                    vm.fileInbox(row, pathInput)
                                    triageRow = null
                                    triageMode = null
                                },
                                modifier = Modifier.weight(1f),
                            ) { Text("File") }
                        }
                    }
                    else -> {
                        Text("Add to note", style = MaterialTheme.typography.titleMedium)
                        OutlinedTextField(
                            value = pathInput,
                            onValueChange = { pathInput = it },
                            label = { Text("Note path (e.g. Projects/Capture.md)") },
                            modifier = Modifier.fillMaxWidth(),
                            singleLine = true,
                        )
                        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), modifier = Modifier.fillMaxWidth()) {
                            TextButton(
                                onClick = {
                                    triageRow = null
                                    triageMode = null
                                },
                                modifier = Modifier.weight(1f),
                            ) { Text("Cancel") }
                            TextButton(
                                onClick = {
                                    vm.addToNoteInbox(row, pathInput)
                                    triageRow = null
                                    triageMode = null
                                },
                                modifier = Modifier.weight(1f),
                            ) { Text("Add") }
                        }
                    }
                }
            }
        }
    }
}
