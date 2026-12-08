package com.rohanw.kulasatchel.ui

import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AttachFile
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material.icons.outlined.Link
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import com.rohanw.kulasatchel.ui.theme.SheetShape
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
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
import com.rohanw.kulasatchel.vault.CaptureFormat

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ShareSheet(vm: SatchelViewModel, draft: SatchelViewModel.ShareDraft) {
    var text by remember(draft.text) { mutableStateOf(draft.text) }
    var why by remember(draft.why) { mutableStateOf(draft.why) }
    var labels by remember { mutableStateOf("") }
    var dest by remember(draft.destination) { mutableStateOf(draft.destination) }
    var saveVideo by remember { mutableStateOf(false) }
    val isVideo = draft.mime.startsWith("video/")
    val isImage = draft.mime.startsWith("image/")
    val hasStream = draft.streamUri != null
    val linkUrl = CaptureFormat.extractUrl(text.trim())

    val title = if (hasStream || isImage) "Keep this" else "Keep something"
    val canSave = hasStream || text.trim().isNotEmpty()

    ModalBottomSheet(shape = SheetShape, onDismissRequest = { vm.dismissShare() }, containerColor = Paper.colors.surface) {
        Column(
            Modifier
                .padding(horizontal = 20.dp)
                .navigationBarsPadding(),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text(title, style = MaterialTheme.typography.titleMedium, color = Paper.colors.ink)

            if (hasStream || linkUrl.isNotEmpty()) {
                Column(
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(8.dp))
                        .border(1.dp, Paper.colors.line, RoundedCornerShape(8.dp))
                        .padding(12.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    when {
                        isImage && draft.streamUri != null -> UriThumb(draft.streamUri, height = 120.dp)
                        hasStream -> Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            Icon(
                                if (isVideo) Icons.Outlined.Image else Icons.Outlined.AttachFile,
                                contentDescription = null,
                                tint = Paper.colors.muted,
                            )
                            Text(
                                draft.mime.ifBlank { "Shared file" },
                                style = MaterialTheme.typography.bodyMedium,
                                color = Paper.colors.ink,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                        else -> Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            Icon(Icons.Outlined.Link, contentDescription = null, tint = Paper.colors.muted)
                            Text(
                                linkUrl,
                                style = MaterialTheme.typography.bodyMedium,
                                color = Paper.colors.ink,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                }
            }

            OutlinedTextField(
                value = text,
                onValueChange = { text = it },
                label = { Text("Capture") },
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

            if (dest.equals("Inbox", true) || dest.equals("Keep", true)) {
                OutlinedTextField(
                    value = labels,
                    onValueChange = { labels = it },
                    label = { Text("Labels (#tag or commas)") },
                    modifier = Modifier.fillMaxWidth(),
                    minLines = 1,
                )
            }

            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                for ((id, label) in listOf(
                    "Inbox" to "Inbox",
                    "To-do" to "To-do",
                    "Keep" to "Keep",
                    "Saved" to "Save page",
                )) {
                    FilterChip(
                        selected = dest.equals(id, ignoreCase = true),
                        onClick = { dest = id },
                        label = { Text(label) },
                    )
                }
            }

            if (isVideo) {
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                    Column(Modifier.weight(1f)) {
                        Text("Save video file", style = MaterialTheme.typography.labelLarge)
                        Text(
                            "Off by default — keeps the link/caption only. Large, and often against the source app’s rules.",
                            style = MaterialTheme.typography.bodySmall,
                            color = Paper.colors.muted,
                        )
                    }
                    Switch(checked = saveVideo, onCheckedChange = { saveVideo = it })
                }
            }

            Text(
                when {
                    dest.equals("Saved", ignoreCase = true) -> "Fetches the article for offline reading"
                    dest.equals("Keep", ignoreCase = true) -> "Makes a Keep card on the wall"
                    dest.equals("To-do", ignoreCase = true) -> "Adds checklist lines (or the title) to your to-do list"
                    else -> "Goes to Inbox — sort it later from the Inbox tab"
                },
                style = MaterialTheme.typography.bodySmall,
                color = Paper.colors.muted,
            )

            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), modifier = Modifier.fillMaxWidth()) {
                TextButton(onClick = { vm.dismissShare() }, modifier = Modifier.weight(1f)) {
                    Text("Cancel")
                }
                Button(
                    onClick = {
                        if (!canSave) return@Button
                        vm.shareDraft = draft.copy(text = text, why = why, destination = dest)
                        vm.saveShare(why, saveVideo = saveVideo, labelsRaw = labels)
                    },
                    enabled = canSave,
                    modifier = Modifier.weight(1f).height(48.dp),
                ) { Text("Keep") }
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
