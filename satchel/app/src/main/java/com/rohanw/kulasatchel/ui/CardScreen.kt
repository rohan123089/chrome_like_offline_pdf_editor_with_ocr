package com.rohanw.kulasatchel.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ArrowBack
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.PushPin
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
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

@Composable
fun CardScreen(vm: SatchelViewModel) {
    val session = vm.cardSession ?: return
    var title by remember(session.rel) { mutableStateOf(session.title) }
    var bodyText by remember(session.rel) { mutableStateOf(KeepFormat.bodyWithoutTitle(KeepFormat.parseCard(session.fullText))) }
    var menuOpen by remember { mutableStateOf(false) }

    LaunchedEffect(session.title, session.body) {
        title = session.title
        bodyText = KeepFormat.bodyWithoutTitle(KeepFormat.parseCard(session.fullText))
    }

    val status = remember(session.fullText) {
        KeepFormat.parseCard(session.fullText).props["status"].orEmpty()
    }
    val kind = remember(session.fullText) { KeepFormat.parseCard(session.fullText).kind }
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
}