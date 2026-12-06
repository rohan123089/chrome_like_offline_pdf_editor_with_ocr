package com.rohanw.kulasatchel.ui

import android.app.DatePickerDialog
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
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.rohanw.kulasatchel.SatchelViewModel
import com.rohanw.kulasatchel.ui.theme.Paper
import com.rohanw.kulasatchel.vault.TodoFormat
import com.rohanw.kulasatchel.vault.TodoStarsPrefs
import java.time.LocalDate

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TodoScreen(vm: SatchelViewModel) {
    val todayStr = remember { TodoFormat.today() }
    var addTitle by remember { mutableStateOf("") }
    var addWhen by remember { mutableStateOf("") }
    var whenSheetOpen by remember { mutableStateOf(false) }
    var showAllToday by remember { mutableStateOf(false) }
    var soonOpen by remember { mutableStateOf(false) }
    var laterOpen by remember { mutableStateOf(false) }
    var undatedOpen by remember { mutableStateOf(false) }
    val context = LocalContext.current

    val listId = vm.selectedListId
    val defaultListId = vm.todoLists.firstOrNull()?.id
    val inList = remember(vm.todos, listId, defaultListId) {
        vm.todos.filter { row ->
            val lid = row.listId
            lid == listId || (lid.isEmpty() && listId == defaultListId)
        }
    }

    val starKeys = remember(vm.starsRevision, todayStr) { vm.todoStars.keysForToday(todayStr) }
    val starred = remember(inList, starKeys) {
        starKeys.mapNotNull { key -> inList.find { vm.todoStarKey(it) == key } }
            .take(TodoStarsPrefs.MAX_STARS)
    }
    val starredSet = remember(starKeys) { starKeys.toSet() }
    val notStarred = remember(inList, starredSet) {
        inList.filter { vm.todoStarKey(it) !in starredSet }
    }

    val overdue = remember(notStarred) { notStarred.filter { it.section == TodoFormat.Section.Overdue } }
    val today = remember(notStarred) { notStarred.filter { it.section == TodoFormat.Section.Today } }
    val soon = remember(notStarred) { notStarred.filter { it.section == TodoFormat.Section.Soon } }
    val later = remember(notStarred) { notStarred.filter { it.section == TodoFormat.Section.Later } }
    val undated = remember(notStarred) { notStarred.filter { it.section == TodoFormat.Section.Undated } }

    val weekCount = today.size + soon.size
    val whenLabel = when {
        addWhen.isBlank() -> "When?"
        else -> TodoFormat.dayLabel(TodoFormat.parseWhen(addWhen, todayStr), todayStr)
            .ifBlank { addWhen }
    }

    Column(Modifier.fillMaxSize()) {
        Column(Modifier.padding(horizontal = 16.dp, vertical = 12.dp)) {
            Text("To-do", style = MaterialTheme.typography.titleLarge, color = Paper.colors.ink)
            Text(
                "${overdue.size} overdue · ${today.size} today · $weekCount this week",
                style = MaterialTheme.typography.bodyMedium,
                color = Paper.colors.muted,
            )
        }

        Row(
            Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState())
                .padding(horizontal = 12.dp, vertical = 4.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            for (list in vm.todoLists) {
                FilterChip(
                    selected = listId == list.id,
                    onClick = { vm.selectedListId = list.id },
                    label = { Text(list.name) },
                )
            }
        }

        Row(
            Modifier
                .fillMaxWidth()
                .padding(horizontal = 12.dp, vertical = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            OutlinedTextField(
                value = addTitle,
                onValueChange = { addTitle = it },
                label = { Text("Add a to-do") },
                modifier = Modifier.weight(1f),
                singleLine = true,
            )
            TextButton(onClick = { whenSheetOpen = true }) {
                Text(whenLabel, color = Paper.colors.accent)
            }
            TextButton(
                onClick = {
                    val title = addTitle.trim()
                    if (title.isEmpty()) return@TextButton
                    vm.addTodo(title, addWhen, listId)
                    addTitle = ""
                    addWhen = ""
                },
            ) { Text("Add") }
        }

        PaneState(
            loading = vm.loading,
            empty = inList.isEmpty(),
            emptyText = "Nothing open in this list",
            loadingText = "Loading to-dos…",
        ) {
            LazyColumn(
                Modifier
                    .fillMaxSize()
                    .padding(horizontal = 8.dp),
            ) {
                if (starred.isNotEmpty()) {
                    item { SectionHeader("FOR TODAY") }
                    items(starred, key = { "st-${it.noteRel}-${it.lineIndex}" }) { row ->
                        TodoRow(vm, row, todayStr, starred = true)
                    }
                }

                if (overdue.isNotEmpty()) {
                    item { SectionHeader("OVERDUE") }
                    items(overdue, key = { "od-${it.noteRel}-${it.lineIndex}" }) { row ->
                        TodoRow(vm, row, todayStr, overdue = true)
                    }
                }

                if (today.isNotEmpty()) {
                    item { SectionHeader("TODAY") }
                    val visible = if (showAllToday) today else today.take(7)
                    items(visible, key = { "td-${it.noteRel}-${it.lineIndex}" }) { row ->
                        TodoRow(vm, row, todayStr)
                    }
                    if (!showAllToday && today.size > 7) {
                        item {
                            TextButton(
                                onClick = { showAllToday = true },
                                modifier = Modifier.padding(horizontal = 8.dp),
                            ) { Text("Show more (${today.size - 7})") }
                        }
                    }
                }

                if (soon.isNotEmpty()) {
                    item {
                        FoldHeader(
                            label = "Next 7 days",
                            count = soon.size,
                            open = soonOpen,
                            onToggle = { soonOpen = !soonOpen },
                        )
                    }
                    if (soonOpen) {
                        items(soon, key = { "sn-${it.noteRel}-${it.lineIndex}" }) { row ->
                            TodoRow(vm, row, todayStr)
                        }
                    }
                }

                if (later.isNotEmpty()) {
                    item {
                        FoldHeader(
                            label = "Later",
                            count = later.size,
                            open = laterOpen,
                            onToggle = { laterOpen = !laterOpen },
                        )
                    }
                    if (laterOpen) {
                        items(later, key = { "lt-${it.noteRel}-${it.lineIndex}" }) { row ->
                            TodoRow(vm, row, todayStr)
                        }
                    }
                }

                if (undated.isNotEmpty()) {
                    item {
                        FoldHeader(
                            label = "No day yet",
                            count = undated.size,
                            open = undatedOpen,
                            onToggle = { undatedOpen = !undatedOpen },
                        )
                    }
                    if (undatedOpen) {
                        items(undated, key = { "ud-${it.noteRel}-${it.lineIndex}" }) { row ->
                            TodoRow(vm, row, todayStr)
                        }
                    }
                }

                item { Spacer(Modifier.height(16.dp)) }
            }
        }
    }

    if (whenSheetOpen) {
        ModalBottomSheet(
            onDismissRequest = { whenSheetOpen = false },
            containerColor = Paper.colors.surface,
        ) {
            Column(
                Modifier
                    .padding(horizontal = 20.dp)
                    .navigationBarsPadding()
                    .padding(bottom = 24.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Text("When?", style = MaterialTheme.typography.titleMedium, color = Paper.colors.ink)
                TextButton(
                    onClick = {
                        addWhen = "today"
                        whenSheetOpen = false
                    },
                    modifier = Modifier.fillMaxWidth(),
                ) { Text("Today", modifier = Modifier.fillMaxWidth()) }
                TextButton(
                    onClick = {
                        addWhen = "tomorrow"
                        whenSheetOpen = false
                    },
                    modifier = Modifier.fillMaxWidth(),
                ) { Text("Tomorrow", modifier = Modifier.fillMaxWidth()) }
                TextButton(
                    onClick = {
                        val base = LocalDate.now()
                        DatePickerDialog(
                            context,
                            { _, y, m, d ->
                                addWhen = "%04d-%02d-%02d".format(y, m + 1, d)
                                whenSheetOpen = false
                            },
                            base.year,
                            base.monthValue - 1,
                            base.dayOfMonth,
                        ).show()
                    },
                    modifier = Modifier.fillMaxWidth(),
                ) { Text("Pick a date", modifier = Modifier.fillMaxWidth()) }
                TextButton(
                    onClick = {
                        addWhen = ""
                        whenSheetOpen = false
                    },
                    modifier = Modifier.fillMaxWidth(),
                ) { Text("Clear", modifier = Modifier.fillMaxWidth()) }
            }
        }
    }
}

@Composable
private fun SectionHeader(title: String) {
    Text(
        title,
        style = MaterialTheme.typography.labelLarge,
        color = Paper.colors.muted,
        modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
    )
    HorizontalDivider(color = Paper.colors.line, modifier = Modifier.padding(horizontal = 8.dp))
}

@Composable
private fun FoldHeader(label: String, count: Int, open: Boolean, onToggle: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(onClick = onToggle)
            .padding(horizontal = 12.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            (if (open) "▼ " else "▶ ") + label,
            style = MaterialTheme.typography.labelLarge,
            color = Paper.colors.muted,
            modifier = Modifier.weight(1f),
        )
        Text("$count", style = MaterialTheme.typography.labelLarge, color = Paper.colors.muted)
    }
    HorizontalDivider(color = Paper.colors.line, modifier = Modifier.padding(horizontal = 8.dp))
}

@Composable
private fun TodoRow(
    vm: SatchelViewModel,
    row: SatchelViewModel.TodoRow,
    todayStr: String,
    overdue: Boolean = false,
    starred: Boolean = false,
) {
    val noteName = row.noteRel.substringAfterLast('/').removeSuffix(".md")
    val day = TodoFormat.dayLabel(row.due, todayStr)
    val isStarred = starred || vm.isTodoStarred(row)

    Row(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 8.dp, vertical = 10.dp),
        verticalAlignment = Alignment.Top,
    ) {
        Box(
            Modifier
                .size(22.dp)
                .clip(CircleShape)
                .border(2.dp, if (overdue) Paper.colors.accent else Paper.colors.muted, CircleShape)
                .clickable { vm.tickTodo(row) },
            contentAlignment = Alignment.Center,
        )
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f).clickable { vm.tickTodo(row) }) {
            Text(
                row.title,
                style = MaterialTheme.typography.bodyLarge,
                color = Paper.colors.ink,
                maxLines = 3,
                overflow = TextOverflow.Ellipsis,
            )
            Row(
                Modifier.padding(top = 4.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                if (day.isNotEmpty()) {
                    Text(
                        day,
                        style = MaterialTheme.typography.bodySmall,
                        color = if (overdue) Paper.colors.accent else Paper.colors.muted,
                        textDecoration = TextDecoration.Underline,
                    )
                }
                Text(
                    noteName,
                    style = MaterialTheme.typography.bodySmall,
                    color = Paper.colors.muted,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                if (row.stepsTotal > 0) {
                    Text(
                        "${row.stepsDone} of ${row.stepsTotal}",
                        style = MaterialTheme.typography.bodySmall,
                        color = Paper.colors.ink,
                    )
                }
            }
        }
        Text(
            if (isStarred) "★" else "☆",
            style = MaterialTheme.typography.titleMedium,
            color = if (isStarred) Paper.colors.accent else Paper.colors.muted,
            modifier = Modifier
                .padding(start = 4.dp)
                .clickable { vm.toggleTodoStar(row) },
        )
    }
}
