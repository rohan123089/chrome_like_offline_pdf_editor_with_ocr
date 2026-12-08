package com.rohanw.kulasatchel.ui

import androidx.activity.compose.BackHandler
import android.net.Uri
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.Badge
import androidx.compose.material.icons.outlined.PhotoCamera
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.expandHorizontally
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkHorizontally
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
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Alarm
import androidx.compose.material.icons.outlined.Archive
import androidx.compose.material.icons.outlined.ArrowBack
import androidx.compose.material.icons.outlined.AttachFile
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.CheckBox
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material.icons.outlined.Link
import androidx.compose.material.icons.outlined.Mic
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.PushPin
import androidx.compose.material.icons.outlined.RestoreFromTrash
import androidx.compose.ui.text.style.TextDecoration
import com.rohanw.kulasatchel.ui.theme.PaperReading
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import com.rohanw.kulasatchel.ui.theme.SheetShape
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
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.rohanw.kulasatchel.SatchelViewModel
import com.rohanw.kulasatchel.ui.theme.Paper
import com.rohanw.kulasatchel.vault.KeepFormat
import com.rohanw.kulasatchel.vault.TodoFormat

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CardScreen(
    vm: SatchelViewModel,
    onPickAttachment: () -> Unit = {},
    onTakePhoto: () -> Unit = {},
    onEnsureMic: (onGranted: () -> Unit) -> Unit = { it() },
) {
    // Keep the last session around so the screen can animate out after closeCard().
    var lastSession by remember { mutableStateOf(vm.cardSession) }
    vm.cardSession?.let { lastSession = it }
    val session = vm.cardSession ?: lastSession ?: return
    var title by remember(session.rel) { mutableStateOf(session.title) }
    var bodyText by remember(session.rel) { mutableStateOf(KeepFormat.bodyWithoutTitle(KeepFormat.parseCard(session.fullText))) }
    var menuOpen by remember { mutableStateOf(false) }
    var plusOpen by remember { mutableStateOf(false) }
    var remindOpen by remember { mutableStateOf(false) }
    var attachmentsOpen by remember { mutableStateOf(false) }
    var recorderOpen by remember { mutableStateOf(false) }
    var colorsOpen by remember { mutableStateOf(false) }
    var labelOpen by remember { mutableStateOf(false) }
    var labelDraft by remember { mutableStateOf("") }
    val clipboard = LocalClipboardManager.current
    val labelFocus = remember { FocusRequester() }
    val titleFocus = remember { FocusRequester() }

    fun flush() {
        vm.saveCard(title, KeepFormat.composeBody(title, bodyText))
    }

    fun saveAndClose() {
        vm.saveAndCloseCard(title, KeepFormat.composeBody(title, bodyText))
    }

    BackHandler(enabled = vm.cardSession != null) { saveAndClose() }

    LaunchedEffect(session.title, session.body) {
        title = session.title
        bodyText = KeepFormat.bodyWithoutTitle(KeepFormat.parseCard(session.fullText))
    }
    LaunchedEffect(labelOpen) {
        if (labelOpen) labelFocus.requestFocus()
    }
    LaunchedEffect(session.rel) {
        // New / empty notes: land on the title first (Keep-like).
        if (session.title.isBlank()) {
            runCatching { titleFocus.requestFocus() }
        }
    }

    val kind = session.kind.ifBlank {
        KeepFormat.parseCard(session.fullText).kind
    }
    val cardRow = remember(session) {
        SatchelViewModel.CardRow(
            rel = session.rel,
            title = session.title,
            color = session.color,
            pinned = session.pinned,
            preview = "",
            kind = kind,
            labels = session.labels,
            checklist = session.checklist,
            snapshot = session.snapshot,
            body = session.body,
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
            .background(Paper.tint(session.color))
            .statusBarsPadding()
            .navigationBarsPadding(),
    ) {
        Row(
            Modifier
                .fillMaxWidth()
                .padding(horizontal = 4.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            IconButton(
                onClick = { saveAndClose() },
                modifier = Modifier.semantics { contentDescription = "Back" },
            ) {
                Icon(Icons.Outlined.ArrowBack, contentDescription = "Back", tint = Paper.colors.ink)
            }
            Spacer(Modifier.weight(1f))
            IconButton(onClick = { remindOpen = true }) {
                Icon(
                    Icons.Outlined.Alarm,
                    contentDescription = "Reminder",
                    tint = if (session.remind.isNotBlank()) Paper.colors.accent else Paper.colors.muted,
                )
            }
            IconButton(onClick = { vm.setSessionPinned(!session.pinned) }) {
                Icon(
                    Icons.Outlined.PushPin,
                    contentDescription = if (session.pinned) "Unpin" else "Pin",
                    tint = if (session.pinned) Paper.colors.accent else Paper.colors.muted,
                )
            }
            IconButton(
                onClick = {
                    flush()
                    vm.archiveCard(session.rel)
                },
            ) {
                Icon(Icons.Outlined.Archive, contentDescription = "Archive", tint = Paper.colors.muted)
            }
            val inTrash = vm.keepTrashed.any { it.rel == session.rel }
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
                        text = { Text(if (inTrash) "Restore from Trash" else "Move to Trash") },
                        leadingIcon = {
                            Icon(
                                if (inTrash) Icons.Outlined.RestoreFromTrash else Icons.Outlined.Delete,
                                null,
                            )
                        },
                        onClick = {
                            menuOpen = false
                            flush()
                            if (inTrash) vm.restoreFromTrash(session.rel) else vm.trashCard(session.rel)
                        },
                    )
                }
            }
        }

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
                    Text("Linked page", style = MaterialTheme.typography.labelLarge, color = Paper.colors.muted)
                }
            }

            BasicTextField(
                value = title,
                onValueChange = { title = it },
                modifier = Modifier
                    .fillMaxWidth()
                    .focusRequester(titleFocus)
                    .onFocusChanged { if (!it.isFocused) flush() },
                textStyle = PaperReading.title,
                cursorBrush = SolidColor(Paper.colors.ink),
                decorationBox = { inner ->
                    Box(Modifier.fillMaxWidth()) {
                        if (title.isEmpty()) {
                            Text("Title", style = PaperReading.title.copy(color = Paper.colors.onTintMuted))
                        }
                        inner()
                    }
                },
            )

            if (showChecklist) {
                val openItems = session.checklist.filter { !it.done }
                val doneItems = session.checklist.filter { it.done }
                for (line in openItems) {
                    ChecklistEditorRow(line = line, onTick = { vm.tickChecklist(cardRow, line.text) })
                }
                if (doneItems.isNotEmpty()) {
                    Text(
                        "Checked (${doneItems.size})",
                        style = MaterialTheme.typography.labelLarge,
                        color = Paper.colors.onTintMuted,
                        modifier = Modifier.padding(top = 8.dp),
                    )
                    for (line in doneItems) {
                        ChecklistEditorRow(line = line, onTick = { vm.tickChecklist(cardRow, line.text) })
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
                        placeholder = { Text("Add item") },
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
                BasicTextField(
                    value = bodyText,
                    onValueChange = { bodyText = it },
                    modifier = Modifier
                        .fillMaxWidth()
                        .onFocusChanged { if (!it.isFocused) flush() },
                    textStyle = PaperReading.body,
                    cursorBrush = SolidColor(Paper.colors.ink),
                    decorationBox = { inner ->
                        Box(Modifier.fillMaxWidth().height(220.dp)) {
                            if (bodyText.isEmpty()) {
                                Text("Note", style = PaperReading.body.copy(color = Paper.colors.onTintMuted))
                            }
                            inner()
                        }
                    },
                )
            }

            // Labels: chips + subtle "+ Label"
            Row(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                for (lbl in session.labels) {
                    Text(
                        "$lbl ×",
                        style = MaterialTheme.typography.labelMedium,
                        color = Paper.colors.ink,
                        modifier = Modifier
                            .clip(RoundedCornerShape(16.dp))
                            .background(Paper.colors.ink.copy(alpha = 0.08f))
                            .clickable { vm.setSessionLabels(session.labels.filter { it != lbl }) }
                            .padding(horizontal = 10.dp, vertical = 4.dp),
                    )
                }
                if (labelOpen) {
                    OutlinedTextField(
                        value = labelDraft,
                        onValueChange = { labelDraft = it },
                        modifier = Modifier
                            .width(140.dp)
                            .focusRequester(labelFocus),
                        placeholder = { Text("Label name") },
                        singleLine = true,
                        textStyle = MaterialTheme.typography.labelLarge,
                    )
                    Text(
                        "Add",
                        color = Paper.colors.accent,
                        style = MaterialTheme.typography.labelLarge,
                        modifier = Modifier
                            .clickable {
                                val v = labelDraft.trim()
                                labelOpen = false
                                if (v.isNotEmpty() && v !in session.labels) {
                                    vm.setSessionLabels(session.labels + v)
                                }
                                labelDraft = ""
                            }
                            .padding(6.dp),
                    )
                } else {
                    Text(
                        "+ Label",
                        style = MaterialTheme.typography.labelLarge,
                        color = Paper.colors.muted,
                        modifier = Modifier
                            .clickable {
                                labelOpen = true
                                labelDraft = ""
                            }
                            .padding(4.dp),
                    )
                }
            }

            if (session.remind.isNotBlank()) {
                Row(
                    Modifier
                        .clip(RoundedCornerShape(16.dp))
                        .background(Paper.colors.surface.copy(alpha = 0.7f))
                        .clickable { remindOpen = true }
                        .padding(horizontal = 10.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(Icons.Outlined.Alarm, null, tint = Paper.colors.accent, modifier = Modifier.size(16.dp))
                    Spacer(Modifier.width(6.dp))
                    Text(session.remind, style = MaterialTheme.typography.labelLarge, color = Paper.colors.ink)
                }
            }
        }

        // Bottom tray: + · colour circle · (archive already in header)
        Row(
            Modifier
                .fillMaxWidth()
                .padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Box {
                IconButton(onClick = { plusOpen = !plusOpen; colorsOpen = false }) {
                    Icon(Icons.Outlined.Add, contentDescription = "Add to this note", tint = Paper.colors.ink)
                }
                DropdownMenu(expanded = plusOpen, onDismissRequest = { plusOpen = false }) {
                    DropdownMenuItem(
                        text = { Text("Checklist") },
                        leadingIcon = { Icon(Icons.Outlined.CheckBox, null) },
                        onClick = {
                            plusOpen = false
                            flush()
                            vm.convertSessionToChecklist()
                        },
                    )
                    DropdownMenuItem(
                        text = { Text("Link") },
                        leadingIcon = { Icon(Icons.Outlined.Link, null) },
                        onClick = {
                            plusOpen = false
                            val clip = clipboard.getText()?.text.orEmpty().trim()
                            val url = if (clip.startsWith("http://") || clip.startsWith("https://")) clip else ""
                            if (url.isEmpty()) {
                                vm.message = "Copy a web address, then choose Link again"
                            } else {
                                flush()
                                vm.setSessionLink(url)
                            }
                        },
                    )
                    DropdownMenuItem(
                        text = { Text("Take photo") },
                        leadingIcon = { Icon(Icons.Outlined.PhotoCamera, null) },
                        onClick = {
                            plusOpen = false
                            flush()
                            onTakePhoto()
                        },
                    )
                    DropdownMenuItem(
                        text = { Text("Record voice") },
                        leadingIcon = { Icon(Icons.Outlined.Mic, null) },
                        onClick = {
                            plusOpen = false
                            flush()
                            recorderOpen = true
                        },
                    )
                    DropdownMenuItem(
                        text = { Text("Add file") },
                        leadingIcon = { Icon(Icons.Outlined.AttachFile, null) },
                        onClick = {
                            plusOpen = false
                            flush()
                            // Photo / recording / anything else is routed by type in attachToCard.
                            onPickAttachment()
                        },
                    )
                }
            }

            Box(
                Modifier
                    .size(28.dp)
                    .clip(CircleShape)
                    .background(Paper.tint(session.color))
                    .border(2.dp, Paper.colors.accent, CircleShape)
                    .clickable {
                        colorsOpen = !colorsOpen
                        plusOpen = false
                    },
            )
            AnimatedVisibility(
                visible = colorsOpen,
                enter = fadeIn() + expandHorizontally(),
                exit = fadeOut() + shrinkHorizontally(),
            ) {
                Row(
                    Modifier.horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    for (c in KeepFormat.COLORS) {
                        if (c == session.color) continue
                        Box(
                            Modifier
                                .size(28.dp)
                                .clip(CircleShape)
                                .background(Paper.tint(c))
                                .border(1.dp, Paper.colors.line, CircleShape)
                                .clickable {
                                    colorsOpen = false
                                    vm.setSessionColor(c)
                                },
                        )
                    }
                }
            }
            Spacer(Modifier.weight(1f))
            if (session.attachments.isNotEmpty()) {
                IconButton(onClick = { attachmentsOpen = true }) {
                    BadgedBox(
                        badge = {
                            Badge(containerColor = Paper.colors.accent) { Text("${session.attachments.size}") }
                        },
                    ) {
                        Icon(Icons.Outlined.AttachFile, contentDescription = "Attachments", tint = Paper.colors.ink)
                    }
                }
            }
        }
    }

    if (attachmentsOpen) {
        AttachmentsSheet(vm, session.attachments) { attachmentsOpen = false }
    }
    if (recorderOpen) {
        VoiceRecorderDialog(
            onEnsureMic = onEnsureMic,
            onDone = { uri ->
                recorderOpen = false
                if (uri != null) vm.attachToCard(uri, "audio/mp4")
            },
        )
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

@Composable
private fun ChecklistEditorRow(line: SatchelViewModel.CheckItem, onTick: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .padding(start = if (line.nested) 12.dp else 0.dp, bottom = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            Modifier
                .size(22.dp)
                .clip(RoundedCornerShape(4.dp))
                .border(2.dp, Paper.colors.ink.copy(alpha = 0.75f), RoundedCornerShape(4.dp))
                .background(if (line.done) Paper.colors.ink.copy(alpha = 0.14f) else Paper.colors.surface.copy(alpha = 0.35f))
                .clickable(onClick = onTick),
            contentAlignment = Alignment.Center,
        ) {
            if (line.done) {
                Icon(Icons.Outlined.Check, null, tint = Paper.colors.ink, modifier = Modifier.size(14.dp))
            }
        }
        Spacer(Modifier.size(10.dp))
        Text(
            line.text,
            style = MaterialTheme.typography.bodyLarge.copy(
                textDecoration = if (line.done) TextDecoration.LineThrough else TextDecoration.None,
                color = if (line.done) Paper.colors.onTintMuted else Paper.colors.ink,
            ),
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
    ModalBottomSheet(shape = SheetShape, onDismissRequest = onDismiss, containerColor = Paper.colors.surface) {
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


@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AttachmentsSheet(vm: SatchelViewModel, items: List<KeepFormat.Attachment>, onClose: () -> Unit) {
    val ctx = androidx.compose.ui.platform.LocalContext.current
    ModalBottomSheet(shape = SheetShape, onDismissRequest = onClose, containerColor = Paper.colors.surface) {
        Column(
            Modifier.padding(horizontal = 20.dp).padding(bottom = 16.dp).navigationBarsPadding(),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Text("Attachments", style = MaterialTheme.typography.titleMedium, color = Paper.colors.ink)
            for (att in items) {
                Row(
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(8.dp))
                        .clickable {
                            val uri = vm.vault.uriFor(att.rel) ?: return@clickable
                            runCatching {
                                ctx.startActivity(
                                    android.content.Intent(android.content.Intent.ACTION_VIEW)
                                        .setDataAndType(uri, ctx.contentResolver.getType(uri) ?: "*/*")
                                        .addFlags(android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION or android.content.Intent.FLAG_ACTIVITY_NEW_TASK),
                                )
                            }
                        }
                        .padding(vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Box(Modifier.size(56.dp).clip(RoundedCornerShape(6.dp)), contentAlignment = Alignment.Center) {
                        when (att.kind) {
                            "photo" -> VaultPhoto(att.rel, vm, Modifier.size(56.dp))
                            "voice" -> Icon(Icons.Outlined.Mic, null, tint = Paper.colors.accent)
                            else -> Icon(Icons.Outlined.AttachFile, null, tint = Paper.colors.accent)
                        }
                    }
                    Text(att.label, style = MaterialTheme.typography.bodyMedium, color = Paper.colors.ink, maxLines = 2)
                }
            }
        }
    }
}

/** Minimal voice recorder: Record → Stop & attach (or Cancel to discard). */
@Composable
private fun VoiceRecorderDialog(onEnsureMic: (() -> Unit) -> Unit, onDone: (Uri?) -> Unit) {
    val ctx = androidx.compose.ui.platform.LocalContext.current
    val recorder = remember { com.rohanw.kulasatchel.capture.LiveCapture.Recorder(ctx) }
    var recording by remember { mutableStateOf(false) }
    var seconds by remember { mutableStateOf(0) }
    androidx.compose.runtime.DisposableEffect(Unit) { onDispose { if (recorder.recording) recorder.stop() } }
    LaunchedEffect(recording) {
        seconds = 0
        while (recording) {
            kotlinx.coroutines.delay(1000)
            seconds++
        }
    }
    androidx.compose.material3.AlertDialog(
        onDismissRequest = {
            if (recorder.recording) recorder.stop()
            onDone(null)
        },
        title = { Text("Record voice") },
        text = {
            Text(
                if (recording) "Recording… %d:%02d".format(seconds / 60, seconds % 60) else "Tap Record to start.",
                color = Paper.colors.ink,
            )
        },
        confirmButton = {
            if (recording) {
                TextButton(onClick = {
                    val uri = recorder.stop()
                    recording = false
                    onDone(uri)
                }) { Text("Stop & attach") }
            } else {
                TextButton(onClick = {
                    onEnsureMic { recording = recorder.start() }
                }) { Text("Record") }
            }
        },
        dismissButton = {
            TextButton(onClick = {
                if (recorder.recording) recorder.stop()
                onDone(null)
            }) { Text("Cancel") }
        },
    )
}
