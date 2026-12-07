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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Alarm
import androidx.compose.material.icons.outlined.ArrowBack
import androidx.compose.material.icons.outlined.AttachFile
import androidx.compose.material.icons.outlined.Link
import androidx.compose.material.icons.outlined.Mic
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.PushPin
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.rohanw.kulasatchel.SatchelViewModel
import com.rohanw.kulasatchel.ui.theme.Paper
import com.rohanw.kulasatchel.vault.KeepFormat
import com.rohanw.kulasatchel.vault.TodoFormat

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CardScreen(vm: SatchelViewModel, onPickAttachment: () -> Unit = {}) {
    val session = vm.cardSession ?: return
    var title by remember(session.rel) { mutableStateOf(session.title) }
    var bodyText by remember(session.rel) { mutableStateOf(KeepFormat.bodyWithoutTitle(KeepFormat.parseCard(session.fullText))) }
    var menuOpen by remember { mutableStateOf(false) }
    var remindOpen by remember { mutableStateOf(false) }

    LaunchedEffect(session.title, session.body) {
        title = session.title
        bodyText = KeepFormat.bodyWithoutTitle(KeepFormat.parseCard(session.fullText))
    }

    val status = remember(session.fullText) {
        KeepFormat.parseCard(session.fullText).props["status"].orEmpty()
    }
    val kind = session.kind.ifBlank {
        KeepFormat.parseCard(session.fullText).kind
    }
    val cardRow = remember(session) {
        SatchelViewModel.CardRow(
            session.rel,
            session.title,
            session.color,
            session.pinned,
            preview = "",
            kind = kind,
            session.labels,
            session.checklist,
            session.snapshot,
            session.body,
            remind = session.remind,
            attachments = session.attachments,
            linkedPath = session.linkedPath,
            image = session.image,
            url = session.url,
            site = session.site,
        )
    }

    val showChecklist = kind == "list" || session.checklist.isNotEmpty()
    var newItem by remember(session.rel) { mutableStateOf("") }

    Column(
        Modifier
            .fillMaxSize()
            .background(Paper.colors.background),
    ) {
        Row(
            Modifier
                .fillMaxWidth()
                .padding(horizontal = 4.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            IconButton(
                onClick = { vm.closeCard() },
                modifier = Modifier.semantics { contentDescription = "Back" },
            ) {
                Icon(Icons.Outlined.ArrowBack, contentDescription = "Back", tint = Paper.colors.ink)
            }
            Text(
                kind.replaceFirstChar { if (it.isLowerCase()) it.titlecase() else it.toString() },
                style = MaterialTheme.typography.titleSmall,
                color = Paper.colors.muted,
                modifier = Modifier.weight(1f),
            )
            IconButton(onClick = { remindOpen = true }) {
                Icon(
                    Icons.Outlined.Alarm,
                    contentDescription = "Reminder",
                    tint = if (session.remind.isNotBlank()) Paper.colors.accent else Paper.colors.muted,
                )
            }
            IconButton(onClick = onPickAttachment) {
                Icon(Icons.Outlined.AttachFile, contentDescription = "Attach", tint = Paper.colors.muted)
            }
            IconButton(onClick = { vm.setSessionPinned(!session.pinned) }) {
                Icon(
                    Icons.Outlined.PushPin,
                    contentDescription = if (session.pinned) "Unpin" else "Pin",
                    tint = if (session.pinned) Paper.colors.accent else Paper.colors.muted,
                )
            }
            Box {
                IconButton(onClick = { menuOpen = true }) {
                    Icon(Icons.Outlined.MoreVert, contentDescription = "More", tint = Paper.colors.ink)
                }
                DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }) {
                    DropdownMenuItem(
                        text = { Text(if (vm.live.isPaired) "Go live" else "Pair for live editing") },
                        onClick = {
                            menuOpen = false
                            vm.openLiveForCard()
                        },
                    )
                    DropdownMenuItem(
                        text = { Text("Archive") },
                        onClick = {
                            menuOpen = false
                            vm.archiveCard(session.rel)
                        },
                    )
                }
            }
        }
        HorizontalDivider(color = Paper.colors.line)

        Column(
            Modifier
                .weight(1f)
                .verticalScroll(rememberScrollState())
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            if (session.linkedPath.isNotBlank()) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Outlined.Link, null, tint = Paper.colors.muted, modifier = Modifier.size(16.dp))
                    Spacer(Modifier.width(6.dp))
                    Text(
                        KeepFormat.crumbOf(session.linkedPath),
                        style = MaterialTheme.typography.labelLarge,
                        color = Paper.colors.muted,
                    )
                }
            }

            if (session.image.isNotBlank()) {
                VaultImage(session.image, vm, height = 160.dp)
            }

            OutlinedTextField(
                value = title,
                onValueChange = { title = it },
                modifier = Modifier
                    .fillMaxWidth()
                    .onFocusChanged { if (!it.isFocused) vm.saveCard(title, KeepFormat.composeBody(title, bodyText)) },
                textStyle = MaterialTheme.typography.titleMedium,
                placeholder = { Text("Title") },
            )

            if (showChecklist) {
                for (line in session.checklist) {
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .padding(start = if (line.nested) 12.dp else 0.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Box(
                            Modifier
                                .size(22.dp)
                                .clip(RoundedCornerShape(4.dp))
                                .border(2.dp, Paper.colors.ink, RoundedCornerShape(4.dp))
                                .background(if (line.done) Paper.colors.ink.copy(alpha = 0.12f) else Paper.colors.surface)
                                .clickable { vm.tickChecklist(cardRow, line.text) },
                        )
                        Spacer(Modifier.size(10.dp))
                        Text(line.text, style = MaterialTheme.typography.bodyLarge, color = Paper.colors.ink)
                    }
                }
                Row(
                    Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    OutlinedTextField(
                        value = newItem,
                        onValueChange = { newItem = it },
                        modifier = Modifier.weight(1f),
                        placeholder = { Text("+ Add item") },
                        singleLine = true,
                    )
                    Text(
                        "Add",
                        style = MaterialTheme.typography.labelLarge,
                        color = Paper.colors.accent,
                        modifier = Modifier
                            .clickable {
                                val t = newItem.trim()
                                if (t.isEmpty()) return@clickable
                                vm.addChecklistItem(t)
                                newItem = ""
                            }
                            .padding(8.dp),
                    )
                }
            } else {
                OutlinedTextField(
                    value = bodyText,
                    onValueChange = { bodyText = it },
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(200.dp)
                        .onFocusChanged { if (!it.isFocused) vm.saveCard(title, KeepFormat.composeBody(title, bodyText)) },
                    placeholder = { Text("Note") },
                )
            }

            if (session.attachments.isNotEmpty()) {
                Text("Attached", style = MaterialTheme.typography.labelLarge, color = Paper.colors.muted)
                Row(
                    Modifier.horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    for (att in session.attachments) {
                        Column(
                            Modifier
                                .width(88.dp)
                                .clip(RoundedCornerShape(8.dp))
                                .background(Paper.colors.surface)
                                .border(1.dp, Paper.colors.line, RoundedCornerShape(8.dp))
                                .padding(8.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                        ) {
                            when (att.kind) {
                                "photo" -> VaultImage(att.rel, vm, height = 56.dp)
                                "voice" -> Icon(Icons.Outlined.Mic, null, tint = Paper.colors.accent)
                                else -> Icon(Icons.Outlined.AttachFile, null, tint = Paper.colors.accent)
                            }
                            Spacer(Modifier.height(4.dp))
                            Text(
                                att.label,
                                style = MaterialTheme.typography.labelMedium,
                                color = Paper.colors.ink,
                                maxLines = 2,
                            )
                        }
                    }
                }
            }

            Text("Color", style = MaterialTheme.typography.labelLarge, color = Paper.colors.muted)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                for (c in KeepFormat.COLORS) {
                    Box(
                        Modifier
                            .size(32.dp)
                            .clip(CircleShape)
                            .background(Paper.tint(c))
                            .border(
                                width = if (session.color == c) 2.dp else 1.dp,
                                color = if (session.color == c) Paper.colors.accent else Paper.colors.line,
                                shape = CircleShape,
                            )
                            .clickable { vm.setSessionColor(c) },
                    )
                }
            }

            if (session.remind.isNotBlank()) {
                Row(
                    Modifier
                        .clip(RoundedCornerShape(16.dp))
                        .background(Paper.colors.surface)
                        .border(1.dp, Paper.colors.line, RoundedCornerShape(16.dp))
                        .clickable { remindOpen = true }
                        .padding(horizontal = 10.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(Icons.Outlined.Alarm, null, tint = Paper.colors.accent, modifier = Modifier.size(16.dp))
                    Spacer(Modifier.width(6.dp))
                    Text(session.remind, style = MaterialTheme.typography.labelLarge, color = Paper.colors.ink)
                }
            }

            if (session.labels.isNotEmpty()) {
                Text("Labels", style = MaterialTheme.typography.labelLarge, color = Paper.colors.muted)
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    for (lbl in session.labels) {
                        Text(
                            lbl,
                            style = MaterialTheme.typography.labelMedium,
                            modifier = Modifier
                                .clip(RoundedCornerShape(16.dp))
                                .background(Paper.colors.surface)
                                .border(1.dp, Paper.colors.line, RoundedCornerShape(16.dp))
                                .padding(horizontal = 10.dp, vertical = 4.dp),
                        )
                    }
                }
            }

            if (status.isNotBlank()) {
                Text(status, style = MaterialTheme.typography.bodySmall, color = Paper.colors.muted)
            }
        }
    }

    if (remindOpen) {
        RemindSheet(
            current = session.remind,
            onDismiss = { remindOpen = false },
            onPick = { display, iso ->
                vm.setCardRemind(display, iso)
                remindOpen = false
            },
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun RemindSheet(
    current: String,
    onDismiss: () -> Unit,
    onPick: (display: String, remindAtIso: String) -> Unit,
) {
    val today = TodoFormat.today()
    val tomorrow = TodoFormat.addDays(today, 1)
    ModalBottomSheet(onDismissRequest = onDismiss, containerColor = Paper.colors.surface) {
        Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("Reminder", style = MaterialTheme.typography.titleMedium)
            Text(
                "Schedules a notification on this phone. The stamp is also saved on the card.",
                style = MaterialTheme.typography.bodySmall,
                color = Paper.colors.muted,
            )
            if (current.isNotBlank()) {
                Text("Now: $current", style = MaterialTheme.typography.bodySmall, color = Paper.colors.muted)
            }
            TextButton(onClick = {
                onPick(
                    com.rohanw.kulasatchel.remind.RemindAlarms.displayFor(today),
                    com.rohanw.kulasatchel.remind.RemindAlarms.isoForDay(today),
                )
            }, modifier = Modifier.fillMaxWidth()) { Text("Today 9:00 AM") }
            TextButton(onClick = {
                onPick(
                    com.rohanw.kulasatchel.remind.RemindAlarms.displayFor(tomorrow),
                    com.rohanw.kulasatchel.remind.RemindAlarms.isoForDay(tomorrow),
                )
            }, modifier = Modifier.fillMaxWidth()) { Text("Tomorrow 9:00 AM") }
            TextButton(onClick = {
                onPick(today, com.rohanw.kulasatchel.remind.RemindAlarms.isoForDay(today, 9, 0))
            }, modifier = Modifier.fillMaxWidth()) { Text("Date only · $today") }
            TextButton(onClick = { onPick("", "") }, modifier = Modifier.fillMaxWidth()) { Text("Clear reminder") }
            Spacer(Modifier.height(16.dp))
        }
    }
}
