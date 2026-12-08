package com.rohanw.kulasatchel.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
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
    var triageMode by remember { mutableStateOf<String?>(null) } // todo | file | note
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

        PaneState(loading = vm.loading, empty = filtered.isEmpty(), emptyText = "Inbox is clear") {
            LazyColumn(
                Modifier
                    .fillMaxSize()
                    .padding(horizontal = 12.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                items(filtered, key = { it.rel }) { row ->
                    Column(
                        Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(8.dp))
                            .background(Paper.colors.surface)
                            .border(1.dp, Paper.colors.line, RoundedCornerShape(8.dp))
                            .padding(14.dp),
                    ) {
                        Text(
                            row.kind.replaceFirstChar { if (it.isLowerCase()) it.titlecase() else it.toString() },
                            style = MaterialTheme.typography.labelLarge,
                            color = Paper.colors.accent,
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
                        Row(
                            modifier = Modifier
                                .padding(top = 4.dp)
                                .horizontalScroll(rememberScrollState()),
                            horizontalArrangement = Arrangement.spacedBy(4.dp),
                        ) {
                            TextButton(onClick = { vm.keepInbox(row) }) { Text("Keep it") }
                            TextButton(onClick = {
                                triageRow = row
                                triageMode = "todo"
                                todoListId = vm.selectedListId
                            }) { Text("Make to-dos") }
                            TextButton(onClick = {
                                triageRow = row
                                triageMode = "file"
                                pathInput = ""
                            }) { Text("File") }
                            TextButton(onClick = {
                                triageRow = row
                                triageMode = "note"
                                pathInput = ""
                            }) { Text("Add to note") }
                            TextButton(onClick = { vm.throwInbox(row) }) { Text("Throw away") }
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
