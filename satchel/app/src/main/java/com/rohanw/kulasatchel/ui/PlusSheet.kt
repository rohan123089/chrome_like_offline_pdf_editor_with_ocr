package com.rohanw.kulasatchel.ui

import android.net.Uri
import android.provider.OpenableColumns
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AttachFile
import androidx.compose.material.icons.outlined.CameraAlt
import androidx.compose.material.icons.outlined.CheckBox
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material.icons.outlined.Language
import androidx.compose.material.icons.outlined.Link
import androidx.compose.material.icons.outlined.Mic
import androidx.compose.material.icons.outlined.StickyNote2
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import com.rohanw.kulasatchel.ui.theme.SheetShape
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.rohanw.kulasatchel.SatchelViewModel
import com.rohanw.kulasatchel.capture.LiveCapture
import com.rohanw.kulasatchel.ui.theme.Paper
import com.rohanw.kulasatchel.vault.CaptureFormat

private data class PlusKind(val id: String, val label: String, val icon: ImageVector)

private val PLUS_KINDS = listOf(
    PlusKind("note", "Note", Icons.Outlined.StickyNote2),
    PlusKind("list", "List", Icons.Outlined.CheckBox),
    PlusKind("photo", "Photo", Icons.Outlined.Image),
    PlusKind("voice", "Voice", Icons.Outlined.Mic),
    PlusKind("link", "Link", Icons.Outlined.Link),
    PlusKind("file", "File", Icons.Outlined.AttachFile),
    PlusKind("save-page", "Page", Icons.Outlined.Language),
)

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun PlusSheet(
    vm: SatchelViewModel,
    onPickPhoto: () -> Unit = {},
    onTakePhoto: () -> Unit = {},
    onPickVoice: () -> Unit = {},
    onPickFile: () -> Unit = {},
    pickedUri: Uri? = null,
    pickedMime: String = "",
    onClearPick: () -> Unit = {},
    onLiveAudio: (Uri) -> Unit = {},
    onEnsureMic: (onGranted: () -> Unit) -> Unit = { it() },
) {
    var text by remember(vm.plusOpen) { mutableStateOf("") }
    var why by remember(vm.plusOpen) { mutableStateOf("") }
    var labels by remember(vm.plusOpen) { mutableStateOf("") }
    var dest by remember(vm.plusOpen) { mutableStateOf(vm.plusDest) }
    val context = LocalContext.current
    val recorder = remember { LiveCapture.Recorder(context) }
    var recording by remember { mutableStateOf(false) }
    val pickedName = remember(pickedUri) {
        pickedUri?.let { uri ->
            context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
                ?.use { c ->
                    if (c.moveToFirst()) c.getString(0) else null
                }
                ?: uri.lastPathSegment
        }.orEmpty()
    }
    val isImagePick = pickedMime.startsWith("image/") ||
        pickedName.endsWith(".jpg", true) ||
        pickedName.endsWith(".jpeg", true) ||
        pickedName.endsWith(".png", true) ||
        pickedName.endsWith(".webp", true)

    DisposableEffect(Unit) {
        onDispose { recorder.stop() }
    }

    LaunchedEffect(vm.plusOpen) {
        if (!vm.plusOpen) {
            text = ""
            why = ""
            labels = ""
            dest = vm.plusDest
            vm.linkPreview = null
            recording = false
            recorder.stop()
            onClearPick()
        } else {
            dest = vm.plusDest
        }
    }

    LaunchedEffect(vm.plusKind, text) {
        if (vm.plusKind == "link" || vm.plusKind == "save-page") {
            val url = CaptureFormat.extractUrl(text.trim())
            if (url.isNotEmpty()) vm.fetchLinkPreview(url)
        } else {
            vm.linkPreview = null
        }
    }

    ModalBottomSheet(
            shape = SheetShape,
        onDismissRequest = {
            vm.plusOpen = false
        },
        containerColor = Paper.colors.surface,
    ) {
        Column(
            Modifier
                .padding(horizontal = 20.dp)
                .navigationBarsPadding()
                .verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text("Keep something", style = MaterialTheme.typography.titleMedium, color = Paper.colors.ink)

            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
                modifier = Modifier.fillMaxWidth(),
            ) {
                for (kind in PLUS_KINDS) {
                    val selected = vm.plusKind == kind.id
                    Column(
                        Modifier
                            .clip(RoundedCornerShape(8.dp))
                            .then(
                                if (selected) Modifier.border(2.dp, Paper.colors.accent, RoundedCornerShape(8.dp))
                                else Modifier.border(1.dp, Paper.colors.line, RoundedCornerShape(8.dp)),
                            )
                            .clickable {
                                vm.plusKind = kind.id
                                when (kind.id) {
                                    "photo" -> { /* show camera/library row below */ }
                                    "voice" -> { /* show record/pick row below */ }
                                    "file" -> onPickFile()
                                }
                            }
                            .padding(horizontal = 12.dp, vertical = 10.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        Icon(
                            kind.icon,
                            contentDescription = kind.label,
                            tint = if (selected) Paper.colors.accent else Paper.colors.ink,
                            modifier = Modifier.size(28.dp),
                        )
                        Text(
                            kind.label,
                            style = MaterialTheme.typography.labelMedium,
                            color = if (selected) Paper.colors.accent else Paper.colors.ink,
                        )
                    }
                }
            }

            if (vm.plusKind == "photo") {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                    TextButton(onClick = onTakePhoto, modifier = Modifier.weight(1f)) {
                        Icon(Icons.Outlined.CameraAlt, null, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.size(6.dp))
                        Text("Camera")
                    }
                    TextButton(onClick = onPickPhoto, modifier = Modifier.weight(1f)) {
                        Icon(Icons.Outlined.Image, null, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.size(6.dp))
                        Text("Library")
                    }
                }
            }

            if (vm.plusKind == "voice") {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                    TextButton(
                        onClick = {
                            if (recording) {
                                val uri = recorder.stop()
                                recording = false
                                if (uri != null) onLiveAudio(uri)
                            } else {
                                onEnsureMic {
                                    if (recorder.start()) recording = true
                                    else vm.message = "Could not start the mic"
                                }
                            }
                        },
                        modifier = Modifier.weight(1f),
                    ) {
                        Icon(Icons.Outlined.Mic, null, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.size(6.dp))
                        Text(if (recording) "Stop" else "Record")
                    }
                    TextButton(onClick = onPickVoice, modifier = Modifier.weight(1f)) {
                        Text("Pick audio")
                    }
                }
                if (recording) {
                    Text("Recording… tap Stop when done", style = MaterialTheme.typography.bodySmall, color = Paper.colors.accent)
                }
            }

            OutlinedTextField(
                value = text,
                onValueChange = { text = it },
                label = { Text("Text or link") },
                modifier = Modifier.fillMaxWidth(),
                minLines = 2,
            )

            OutlinedTextField(
                value = why,
                onValueChange = { why = it },
                label = { Text("Why keep this") },
                modifier = Modifier.fillMaxWidth(),
                minLines = 1,
            )

            if (dest == "inbox" || dest == "keep") {
                OutlinedTextField(
                    value = labels,
                    onValueChange = { labels = it },
                    label = { Text("Labels (#tag or commas)") },
                    modifier = Modifier.fillMaxWidth(),
                    minLines = 1,
                )
            }

            Text("Destination", style = MaterialTheme.typography.labelLarge, color = Paper.colors.muted)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                for ((id, label) in listOf("inbox" to "Inbox", "todo" to "To-do", "keep" to "Keep")) {
                    FilterChip(
                        selected = dest == id,
                        onClick = {
                            dest = id
                            vm.plusDest = id
                        },
                        label = { Text(label) },
                    )
                }
            }
            Text(
                when (dest) {
                    "todo" -> "Adds checklist lines (or the title) to your to-do list"
                    "keep" -> "Makes a Keep card on the wall"
                    else -> "Goes to Inbox — sort it later from the Inbox tab"
                },
                style = MaterialTheme.typography.bodySmall,
                color = Paper.colors.muted,
            )

            if ((vm.plusKind == "link" || vm.plusKind == "save-page") && vm.linkPreview != null) {
                val preview = vm.linkPreview!!
                Column(
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(8.dp))
                        .border(1.dp, Paper.colors.line, RoundedCornerShape(8.dp))
                        .padding(12.dp),
                ) {
                    Text(
                        preview.title.ifBlank { "Link" },
                        style = MaterialTheme.typography.titleSmall,
                        color = Paper.colors.ink,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                    if (preview.description.isNotBlank()) {
                        Text(
                            preview.description,
                            style = MaterialTheme.typography.bodySmall,
                            color = Paper.colors.muted,
                            maxLines = 3,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                    if (preview.site.isNotBlank()) {
                        Text(preview.site, style = MaterialTheme.typography.labelMedium, color = Paper.colors.muted)
                    }
                    if (preview.imageUrl.isNotBlank()) {
                        Text("Preview image ready", style = MaterialTheme.typography.labelMedium, color = Paper.colors.accent)
                    }
                }
            }

            if (pickedUri != null) {
                Column(
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(8.dp))
                        .border(1.dp, Paper.colors.line, RoundedCornerShape(8.dp))
                        .padding(12.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    if (isImagePick) {
                        UriThumb(pickedUri, height = 96.dp)
                    }
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Icon(
                            if (isImagePick) Icons.Outlined.Image
                            else if (pickedMime.startsWith("audio/")) Icons.Outlined.Mic
                            else Icons.Outlined.AttachFile,
                            contentDescription = null,
                            tint = Paper.colors.accent,
                            modifier = Modifier.size(28.dp),
                        )
                        Column(Modifier.weight(1f)) {
                            Text(
                                pickedName.ifBlank { "Attachment ready" },
                                style = MaterialTheme.typography.bodyMedium,
                                color = Paper.colors.ink,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis,
                            )
                            Text(
                                if (isImagePick) "Photo attached" else if (pickedMime.startsWith("audio/")) "Voice attached" else "File attached",
                                style = MaterialTheme.typography.labelMedium,
                                color = Paper.colors.muted,
                            )
                        }
                        TextButton(onClick = onClearPick) { Text("Clear") }
                    }
                }
            }

            HorizontalDivider(color = Paper.colors.line)

            val canSave = when (vm.plusKind) {
                "photo", "file", "voice" -> pickedUri != null || recording
                "link", "save-page" -> CaptureFormat.extractUrl(text.trim()).isNotEmpty()
                else -> text.trim().isNotEmpty()
            }

            Row(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                TextButton(
                    onClick = { vm.plusOpen = false },
                    modifier = Modifier.weight(1f),
                ) { Text("Cancel") }
                Button(
                    onClick = {
                        if (!canSave) return@Button
                        val kind = vm.plusKind
                        vm.plusDest = dest
                        if (pickedUri != null) {
                            vm.createFromPlusWithUri(kind, text, pickedUri, pickedMime, why, labels, dest)
                        } else {
                            vm.createFromPlus(kind, text, why, labels, dest)
                        }
                    },
                    enabled = canSave,
                    modifier = Modifier.weight(1f).height(48.dp),
                ) { Text("Keep it") }
            }

            Text(
                "Saved on this phone first. Sync and the online copy catch up when they can.",
                style = MaterialTheme.typography.bodySmall,
                color = Paper.colors.muted,
            )

            Spacer(Modifier.height(16.dp))
        }
    }
}
