package com.rohanw.kulasatchel.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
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
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.rohanw.kulasatchel.SatchelViewModel
import com.rohanw.kulasatchel.ui.theme.Paper
import com.rohanw.kulasatchel.ui.theme.PlexMono
import com.rohanw.kulasatchel.ui.theme.SheetShape
import com.rohanw.kulasatchel.vault.VaultAccess
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** Subtle banner shown only when Syncthing left `*.sync-conflict-*` files in the vault. */
@Composable
fun ConflictsBanner(count: Int, onOpen: () -> Unit) {
    if (count <= 0) return
    Row(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 12.dp, vertical = 6.dp)
            .clip(RoundedCornerShape(10.dp))
            .background(Paper.colors.surface)
            .border(1.dp, Paper.colors.accent, RoundedCornerShape(10.dp))
            .clickable(onClick = onOpen)
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.Outlined.WarningAmber, contentDescription = null, tint = Paper.colors.accent, modifier = Modifier.size(18.dp))
        Spacer(Modifier.width(8.dp))
        Text(
            if (count == 1) "1 sync conflict needs a look" else "$count sync conflicts need a look",
            style = MaterialTheme.typography.bodyMedium,
            color = Paper.colors.ink,
            modifier = Modifier.weight(1f),
        )
        Text("Review", style = MaterialTheme.typography.labelLarge, color = Paper.colors.accent)
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ConflictsSheet(vm: SatchelViewModel, onClose: () -> Unit) {
    ModalBottomSheet(shape = SheetShape, onDismissRequest = onClose, containerColor = Paper.colors.surface) {
        Column(
            Modifier
                .fillMaxWidth()
                .padding(horizontal = 20.dp, vertical = 8.dp)
                .verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text("Sync conflicts", style = MaterialTheme.typography.titleLarge, color = Paper.colors.ink)
            Text(
                "Two devices edited these files while offline. Discarded copies are moved to _Quarantine/Conflicts/ — nothing is deleted.",
                style = MaterialTheme.typography.bodySmall,
                color = Paper.colors.muted,
            )
            if (vm.conflicts.isEmpty()) {
                Text("All clear.", style = MaterialTheme.typography.bodyMedium, color = Paper.colors.muted)
            }
            for (c in vm.conflicts) {
                ConflictCard(vm, c)
                HorizontalDivider(color = Paper.colors.line)
            }
            Spacer(Modifier.height(20.dp))
        }
    }
}

@Composable
private fun ConflictCard(vm: SatchelViewModel, c: VaultAccess.ConflictEntry) {
    val isMd = c.originalRel.endsWith(".md", ignoreCase = true) || c.originalRel.endsWith(".txt", ignoreCase = true)
    var minePreview by remember(c.conflictRel) { mutableStateOf("") }
    var otherPreview by remember(c.conflictRel) { mutableStateOf("") }
    LaunchedEffect(c.conflictRel) {
        if (isMd) {
            withContext(Dispatchers.IO) {
                minePreview = vm.vault.readText(c.originalRel).orEmpty().take(240)
                otherPreview = vm.vault.readText(c.conflictRel).orEmpty().take(240)
            }
        }
    }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(c.originalRel, style = MaterialTheme.typography.titleSmall, color = Paper.colors.ink, maxLines = 2, overflow = TextOverflow.Ellipsis)
        val meta = listOfNotNull(
            c.deviceHint.takeIf { it.isNotBlank() }?.let { "from $it" },
            c.timestamp.takeIf { it.isNotBlank() },
        ).joinToString(" · ")
        if (meta.isNotEmpty()) {
            Text(meta, style = MaterialTheme.typography.labelMedium, fontFamily = PlexMono, color = Paper.colors.muted)
        }
        if (isMd && (minePreview.isNotBlank() || otherPreview.isNotBlank())) {
            Text("Mine: ${minePreview.replace('\n', ' ')}", style = MaterialTheme.typography.bodySmall, color = Paper.colors.muted, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Text("Other: ${otherPreview.replace('\n', ' ')}", style = MaterialTheme.typography.bodySmall, color = Paper.colors.muted, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedButton(onClick = { vm.resolveConflictKeepMine(c) }) { Text("Keep mine") }
            OutlinedButton(onClick = { vm.resolveConflictUseOther(c) }) { Text("Use other") }
            TextButton(onClick = { vm.resolveConflictKeepBoth(c) }) { Text("Keep both") }
        }
    }
}
