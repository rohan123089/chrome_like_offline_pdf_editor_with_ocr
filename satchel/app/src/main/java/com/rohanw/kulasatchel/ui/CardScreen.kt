package com.rohanw.kulasatchel.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.lazy.items
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.PictureAsPdf
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material.icons.outlined.Pause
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
import androidx.compose.foundation.layout.heightIn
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
    var bodyField by remember(session.rel) {
        mutableStateOf(TextFieldValue(KeepFormat.editableBody(KeepFormat.parseCard(session.fullText))))
    }
    val bodyText = bodyField.text
    var linkPickerOpen by remember { mutableStateOf(false) }
    // Index just after a typed "[[" that opened the picker (-1 = insert at the cursor).
    var linkAt by remember { mutableStateOf(-1) }
    var menuOpen by remember { mutableStateOf(false) }
    var plusOpen by remember { mutableStateOf(false) }
    var remindOpen by remember { mutableStateOf(false) }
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
        bodyField = TextFieldValue(KeepFormat.editableBody(KeepFormat.parseCard(session.fullText)))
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
                .padding(start = 16.dp, top = 16.dp, end = 16.dp, bottom = 120.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            if (session.linkedPath.isNotBlank()) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Outlined.Link, null, tint = Paper.colors.muted, modifier = Modifier.size(16.dp))
                    Spacer(Modifier.width(6.dp))
                    Text("Linked page", style = MaterialTheme.typography.labelLarge, color = Paper.colors.muted)
                }
            }

            NoteAttachments(vm, session, urlsInBody = KeepFormat.urlsIn(bodyText))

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
                    value = bodyField,
                    onValueChange = { nv ->
                        val typedLinkOpen = nv.text.length == bodyField.text.length + 1 &&
                            nv.selection.collapsed && nv.selection.start >= 2 &&
                            nv.text.substring(nv.selection.start - 2, nv.selection.start) == "[["
                        bodyField = nv
                        if (typedLinkOpen) {
                            linkAt = nv.selection.start
                            linkPickerOpen = true
                        }
                    },
                    modifier = Modifier
                        .fillMaxWidth()
                        .onFocusChanged { if (!it.isFocused) flush() },
                    textStyle = PaperReading.body,
                    visualTransformation = MarkdownLiteTransformation,
                    cursorBrush = SolidColor(Paper.colors.ink),
                    decorationBox = { inner ->
                        Box(Modifier.fillMaxWidth().heightIn(min = 220.dp)) {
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
                    if (session.url.isNotBlank() || KeepFormat.urlsIn(bodyText).isNotEmpty()) {
                        DropdownMenuItem(
                            text = { Text("Pull key info from link") },
                            leadingIcon = { Icon(Icons.Outlined.Link, null) },
                            onClick = {
                                plusOpen = false
                                flush()
                                vm.pullKeyInfoForCard()
                            },
                        )
                    }
                    DropdownMenuItem(
                        text = { Text("Link vault file") },
                        leadingIcon = { Icon(Icons.Outlined.Description, null) },
                        onClick = {
                            plusOpen = false
                            linkAt = -1
                            linkPickerOpen = true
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
        }
    }

    if (linkPickerOpen) {
        VaultLinkPicker(
            vm = vm,
            onDismiss = { linkPickerOpen = false },
            onPick = { target ->
                val t = bodyField.text
                val sel = bodyField.selection.start.coerceIn(0, t.length)
                val link = "[[$target]]"
                val next = if (linkAt >= 2 && linkAt <= t.length && t.substring(linkAt - 2, linkAt) == "[[") {
                    // Replace the typed "[[" so we don't end up with "[[[[x]]".
                    val before = t.substring(0, linkAt - 2)
                    TextFieldValue(before + link + t.substring(linkAt), androidx.compose.ui.text.TextRange(before.length + link.length))
                } else {
                    TextFieldValue(t.substring(0, sel) + link + t.substring(sel), androidx.compose.ui.text.TextRange(sel + link.length))
                }
                bodyField = next
                linkPickerOpen = false
            },
        )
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


// ---------------------------------------------------------------------------------------------
// Attachments shown at the top of a note: photos stacked, voice with a player, files and links
// as small tappable previews.
// ---------------------------------------------------------------------------------------------

private fun openUri(ctx: android.content.Context, uri: Uri, mime: String? = null) {
    runCatching {
        ctx.startActivity(
            android.content.Intent(android.content.Intent.ACTION_VIEW)
                .setDataAndType(uri, mime ?: ctx.contentResolver.getType(uri) ?: "*/*")
                .addFlags(
                    android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION or android.content.Intent.FLAG_ACTIVITY_NEW_TASK,
                ),
        )
    }
}

private fun openWeb(ctx: android.content.Context, url: String) {
    runCatching {
        ctx.startActivity(
            android.content.Intent(android.content.Intent.ACTION_VIEW, Uri.parse(url))
                .addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK),
        )
    }
}

@Composable
private fun NoteAttachments(vm: SatchelViewModel, session: SatchelViewModel.CardSession, urlsInBody: List<String>) {
    val ctx = androidx.compose.ui.platform.LocalContext.current
    val atts = remember(session.fullText, session.kind, session.image) {
        KeepFormat.embedsOf(session.fullText).filterNot { session.kind == "link" && it.rel == session.image }
    }
    val photos = atts.filter { it.kind == "photo" }
    val voices = atts.filter { it.kind == "voice" }
    val files = atts.filter { it.kind == "file" }
    val links = remember(session.url, urlsInBody) {
        (listOf(session.url) + urlsInBody).filter { it.isNotBlank() }.distinct()
    }
    if (photos.isEmpty() && voices.isEmpty() && files.isEmpty() && links.isEmpty()) return

    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        for (att in photos) {
            VaultPhoto(
                att.rel, vm,
                Modifier
                    .clip(RoundedCornerShape(8.dp))
                    .clickable { vm.vault.uriFor(att.rel)?.let { openUri(ctx, it) } },
            )
        }
        for (att in voices) VoicePlayer(att, vm)
        for (att in files) FilePreview(att, vm)
        for (url in links) {
            LinkPreview(
                url = url,
                imageRel = if (url == session.url && session.kind == "link") session.image else "",
                vm = vm,
            )
        }
    }
}

@Composable
private fun PreviewShell(modifier: Modifier = Modifier, onClick: (() -> Unit)? = null, content: @Composable androidx.compose.foundation.layout.RowScope.() -> Unit) {
    Row(
        modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(8.dp))
            .background(Paper.colors.surface.copy(alpha = 0.75f))
            .border(1.dp, Paper.colors.line.copy(alpha = 0.6f), RoundedCornerShape(8.dp))
            .then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier)
            .padding(8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) { content() }
}

@Composable
private fun VoicePlayer(att: KeepFormat.Attachment, vm: SatchelViewModel) {
    val ctx = androidx.compose.ui.platform.LocalContext.current
    val player by androidx.compose.runtime.produceState<android.media.MediaPlayer?>(null, att.rel) {
        value = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
            val uri = vm.vault.uriFor(att.rel) ?: return@withContext null
            runCatching {
                android.media.MediaPlayer().apply {
                    setDataSource(ctx, uri)
                    prepare()
                }
            }.getOrNull()
        }
    }
    var playing by remember(att.rel) { mutableStateOf(false) }
    var pos by remember(att.rel) { mutableStateOf(0) }
    val duration = player?.duration ?: 0
    androidx.compose.runtime.DisposableEffect(player) {
        val mp = player
        mp?.setOnCompletionListener { playing = false; pos = 0 }
        onDispose { runCatching { mp?.release() } }
    }
    LaunchedEffect(playing, player) {
        while (playing) {
            pos = runCatching { player?.currentPosition ?: 0 }.getOrDefault(0)
            kotlinx.coroutines.delay(200)
        }
    }
    fun fmt(ms: Int) = "%d:%02d".format(ms / 60000, (ms / 1000) % 60)
    PreviewShell {
        IconButton(
            onClick = {
                val mp = player ?: return@IconButton
                if (playing) { mp.pause(); playing = false } else { mp.start(); playing = true }
            },
            enabled = player != null,
            modifier = Modifier.size(40.dp).clip(CircleShape).background(Paper.colors.accent),
        ) {
            Icon(
                if (playing) Icons.Outlined.Pause else Icons.Outlined.PlayArrow,
                contentDescription = if (playing) "Pause" else "Play",
                tint = Paper.colors.background,
            )
        }
        Column(Modifier.weight(1f)) {
            androidx.compose.material3.Slider(
                value = if (duration > 0) pos.toFloat() / duration else 0f,
                onValueChange = { f ->
                    pos = (f * duration).toInt()
                    runCatching { player?.seekTo(pos) }
                },
                enabled = player != null && duration > 0,
            )
            Text(
                if (player == null) "Recording" else "${fmt(pos)} / ${fmt(duration)}",
                style = MaterialTheme.typography.labelMedium,
                color = Paper.colors.muted,
            )
        }
    }
}

@Composable
private fun FilePreview(att: KeepFormat.Attachment, vm: SatchelViewModel) {
    val ctx = androidx.compose.ui.platform.LocalContext.current
    val isPdf = att.rel.endsWith(".pdf", true)
    val isMd = att.rel.endsWith(".md", true)
    val thumb by androidx.compose.runtime.produceState<android.graphics.Bitmap?>(null, att.rel) {
        value = if (!isPdf) null else kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
            runCatching {
                val uri = vm.vault.uriFor(att.rel) ?: return@runCatching null
                ctx.contentResolver.openFileDescriptor(uri, "r")?.use { fd ->
                    android.graphics.pdf.PdfRenderer(fd).use { r ->
                        if (r.pageCount == 0) return@use null
                        r.openPage(0).use { page ->
                            val w = 240
                            val h = (w * page.height.toFloat() / page.width).toInt().coerceAtLeast(1)
                            val bmp = android.graphics.Bitmap.createBitmap(w, h, android.graphics.Bitmap.Config.ARGB_8888)
                            bmp.eraseColor(android.graphics.Color.WHITE)
                            page.render(bmp, null, null, android.graphics.pdf.PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                            bmp
                        }
                    }
                }
            }.getOrNull()
        }
    }
    val snippet by androidx.compose.runtime.produceState("", att.rel) {
        value = if (!isMd) "" else kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
            vm.vault.readText(att.rel)?.let { KeepFormat.editableBody(KeepFormat.parseCard(it)).ifBlank { KeepFormat.parseCard(it).title } }
                .orEmpty().take(140)
        }
    }
    PreviewShell(onClick = { vm.vault.uriFor(att.rel)?.let { openUri(ctx, it) } }) {
        val t = thumb
        if (t != null) {
            androidx.compose.foundation.Image(
                bitmap = t.asImageBitmap(),
                contentDescription = null,
                modifier = Modifier.size(width = 48.dp, height = 62.dp).clip(RoundedCornerShape(4.dp)),
                contentScale = androidx.compose.ui.layout.ContentScale.Crop,
                alignment = Alignment.TopCenter,
            )
        } else {
            Icon(
                if (isPdf) Icons.Outlined.PictureAsPdf else Icons.Outlined.Description,
                null,
                tint = Paper.colors.accent,
                modifier = Modifier.size(40.dp),
            )
        }
        Column(Modifier.weight(1f)) {
            Text(att.label, style = MaterialTheme.typography.bodyMedium, color = Paper.colors.ink, maxLines = 1)
            val sub = snippet.ifBlank { att.label.substringAfterLast('.', "file").uppercase() + " file" }
            Text(sub, style = MaterialTheme.typography.bodySmall, color = Paper.colors.muted, maxLines = 2)
        }
    }
}

/** Page images already fetched this run (null = page has none), so reopening a note doesn't refetch. */
private val linkImageCache = java.util.concurrent.ConcurrentHashMap<String, android.graphics.Bitmap>()
private val linkNoImage = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()

/** The page itself: its preview image, full width, tap to open. No address or title text. */
@Composable
private fun LinkPreview(url: String, imageRel: String, vm: SatchelViewModel) {
    val ctx = androidx.compose.ui.platform.LocalContext.current
    val fetched by androidx.compose.runtime.produceState<android.graphics.Bitmap?>(linkImageCache[url], url, imageRel) {
        if (imageRel.isNotBlank() || value != null || url in linkNoImage) return@produceState
        value = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
            val img = com.rohanw.kulasatchel.vault.LinkPreview.fetch(url)?.imageUrl.orEmpty()
            val bytes = if (img.isBlank()) null else com.rohanw.kulasatchel.vault.LinkPreview.downloadBytes(img)
            val bmp = bytes?.let { android.graphics.BitmapFactory.decodeByteArray(it, 0, it.size) }
            if (bmp != null) linkImageCache[url] = bmp else linkNoImage.add(url)
            bmp
        }
    }
    val shape = RoundedCornerShape(8.dp)
    val open = { openWeb(ctx, url) }
    when {
        imageRel.isNotBlank() -> VaultPhoto(imageRel, vm, Modifier.clip(shape).clickable(onClick = open))
        fetched != null -> {
            val bmp = fetched!!
            androidx.compose.foundation.Image(
                bitmap = bmp.asImageBitmap(),
                contentDescription = "Open link",
                modifier = Modifier
                    .fillMaxWidth()
                    .aspectRatio((bmp.width.toFloat() / bmp.height).coerceIn(1.2f, 2.0f))
                    .clip(shape)
                    .clickable(onClick = open),
                contentScale = androidx.compose.ui.layout.ContentScale.Crop,
            )
        }
        else -> Box(
            Modifier
                .fillMaxWidth()
                .height(88.dp)
                .clip(shape)
                .background(Paper.colors.surface.copy(alpha = 0.75f))
                .border(1.dp, Paper.colors.line.copy(alpha = 0.6f), shape)
                .clickable(onClick = open),
            contentAlignment = Alignment.Center,
        ) {
            Icon(Icons.Outlined.Link, contentDescription = "Open link", tint = Paper.colors.muted, modifier = Modifier.size(32.dp))
        }
    }
}

/** Search the whole vault and insert `[[Folder/Note]]` as plain text. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun VaultLinkPicker(vm: SatchelViewModel, onDismiss: () -> Unit, onPick: (String) -> Unit) {
    var query by remember { mutableStateOf("") }
    val files by androidx.compose.runtime.produceState<List<com.rohanw.kulasatchel.vault.VaultAccess.VaultFile>?>(null) {
        value = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { vm.vault.listLinkable() }
    }
    val shown = remember(files, query) {
        val q = query.trim().lowercase()
        (files ?: emptyList()).filter { q.isEmpty() || it.rel.lowercase().contains(q) }.take(60)
    }
    ModalBottomSheet(shape = SheetShape, onDismissRequest = onDismiss, containerColor = Paper.colors.surface) {
        Column(Modifier.padding(horizontal = 20.dp).navigationBarsPadding(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("Link a vault file", style = MaterialTheme.typography.titleMedium, color = Paper.colors.ink)
            OutlinedTextField(
                value = query,
                onValueChange = { query = it },
                modifier = Modifier.fillMaxWidth(),
                placeholder = { Text("Search notes and PDFs") },
                singleLine = true,
            )
            when {
                files == null -> Text("Loading…", color = Paper.colors.muted, style = MaterialTheme.typography.bodyMedium)
                shown.isEmpty() -> Text("No matches", color = Paper.colors.muted, style = MaterialTheme.typography.bodyMedium)
                else -> androidx.compose.foundation.lazy.LazyColumn(Modifier.height(360.dp)) {
                    items(shown.size) { i ->
                        val f = shown[i]
                        val target = if (f.rel.endsWith(".md", true)) f.rel.dropLast(3) else f.rel
                        Column(
                            Modifier
                                .fillMaxWidth()
                                .clickable { onPick(target) }
                                .padding(vertical = 8.dp),
                        ) {
                            Text(f.name.removeSuffix(".md"), style = MaterialTheme.typography.bodyMedium, color = Paper.colors.ink, maxLines = 1)
                            if (f.rel.contains('/')) {
                                Text(
                                    f.rel.substringBeforeLast('/'),
                                    style = MaterialTheme.typography.labelMedium,
                                    color = Paper.colors.muted,
                                    maxLines = 1,
                                )
                            }
                        }
                    }
                }
            }
            Spacer(Modifier.height(12.dp))
        }
    }
}
