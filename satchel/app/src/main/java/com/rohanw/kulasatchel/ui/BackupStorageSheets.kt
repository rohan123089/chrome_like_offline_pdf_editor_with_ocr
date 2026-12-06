package com.rohanw.kulasatchel.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.rohanw.kulasatchel.SatchelViewModel
import com.rohanw.kulasatchel.cloud.PhoneStorage
import com.rohanw.kulasatchel.ui.theme.Paper

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BackupSheet(vm: SatchelViewModel, onClose: () -> Unit) {
    val recovery = remember { mutableStateOf("") }
    val url = remember { mutableStateOf(vm.cloud.connectorUrl) }
    val token = remember { mutableStateOf(vm.cloud.connectorToken) }
    val shots = remember { mutableStateOf(vm.backupPrefs.includeScreenshots) }
    val camera = remember { mutableStateOf(vm.backupPrefs.includeCamera) }
    val docs = remember { mutableStateOf(vm.backupPrefs.includeDocuments) }

    ModalBottomSheet(onDismissRequest = onClose, containerColor = Paper.colors.surface) {
        Column(
            Modifier
                .padding(20.dp)
                .verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Text("Keep this phone safe", style = MaterialTheme.typography.titleLarge, color = Paper.colors.ink)
            Text(
                "Pick what gets copied to your online copy. It is locked before it leaves the phone, and copies happen on Wi‑Fi while charging.",
                style = MaterialTheme.typography.bodyMedium,
                color = Paper.colors.muted,
            )
            Text(
                if (vm.cloud.isPaired) {
                    val status = vm.backupPrefs.lastStatus
                    if (status.isNotBlank()) "Paired · $status" else "Paired"
                } else "Online copy not set up",
                style = MaterialTheme.typography.bodySmall,
                color = Paper.colors.muted,
            )
            if (vm.cloud.isPaired &&
                vm.backupPrefs.lastStatus.isNotBlank() &&
                vm.backupPrefs.lastStatus != "Online copy not set up"
            ) {
                LinearProgressIndicator(
                    progress = { 0.35f },
                    modifier = Modifier.fillMaxWidth().height(6.dp),
                    color = Paper.colors.accent,
                    trackColor = Paper.colors.line,
                )
            }
            OutlinedTextField(
                value = recovery.value,
                onValueChange = { recovery.value = it },
                label = { Text("Recovery key or QR paste") },
                modifier = Modifier.fillMaxWidth(),
                minLines = 2,
            )
            OutlinedTextField(
                value = url.value,
                onValueChange = { url.value = it },
                label = { Text("Connector URL") },
                modifier = Modifier.fillMaxWidth(),
                singleLine = true,
            )
            OutlinedTextField(
                value = token.value,
                onValueChange = { token.value = it },
                label = { Text("Connector passphrase") },
                modifier = Modifier.fillMaxWidth(),
                singleLine = true,
            )
            Button(
                onClick = {
                    vm.pairCloud(recovery.value, url.value, token.value)
                },
                modifier = Modifier.fillMaxWidth().height(48.dp),
            ) { Text("Pair this phone") }
            Text("Always includes vault Inbox, Keep, Todo, Saved when linked.", style = MaterialTheme.typography.bodySmall, color = Paper.colors.muted)
            Row(verticalAlignment = Alignment.CenterVertically) {
                Checkbox(checked = shots.value, onCheckedChange = {
                    shots.value = it
                    vm.backupPrefs.includeScreenshots = it
                })
                Text("Screenshots album")
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Checkbox(checked = camera.value, onCheckedChange = {
                    camera.value = it
                    vm.backupPrefs.includeCamera = it
                })
                Text("Camera (large — warn about 10 GB free tier)")
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Checkbox(checked = docs.value, onCheckedChange = {
                    docs.value = it
                    vm.backupPrefs.includeDocuments = it
                })
                Text("Documents / Downloads (pick later)")
            }
            if (vm.backupPrefs.overQuota) {
                Text(
                    "Photos may be over the free tier. Turn Camera off until you free space online.",
                    color = Paper.colors.accent,
                    style = MaterialTheme.typography.bodyMedium,
                )
            }
            Button(
                onClick = { vm.backupNow() },
                modifier = Modifier.fillMaxWidth().height(48.dp),
            ) { Text("Back up now") }
            Text("Automatic uploads wait for Wi‑Fi while charging.", style = MaterialTheme.typography.bodySmall, color = Paper.colors.muted)
            Spacer(Modifier.height(24.dp))
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun StorageSheet(vm: SatchelViewModel, onClose: () -> Unit) {
    val breakdown = remember { mutableStateOf(vm.storageBreakdown) }
    val freeList = remember { mutableStateOf(vm.freeUpCandidates) }
    val confirm = remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { vm.refreshStorage() }

    ModalBottomSheet(onDismissRequest = onClose, containerColor = Paper.colors.surface) {
        Column(
            Modifier
                .padding(20.dp)
                .verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text("On this phone", style = MaterialTheme.typography.titleLarge, color = Paper.colors.ink)
            val b = breakdown.value ?: vm.storageBreakdown
            if (b != null) {
                Text("Free ${PhoneStorage.formatBytes(b.freeBytes)} of ${PhoneStorage.formatBytes(b.totalBytes)}", color = Paper.colors.muted)
                Text("Vault ${PhoneStorage.formatBytes(b.vaultBytes)}")
                Text("Photos ${PhoneStorage.formatBytes(b.photosBytes)}")
                Text("Screenshots ${PhoneStorage.formatBytes(b.screenshotsBytes)}")
                Text("Videos ${PhoneStorage.formatBytes(b.videosBytes)}")
                Text("Apps — Not touched", color = Paper.colors.muted)
                Spacer(Modifier.height(8.dp))
                b.statusByFolder.forEach { (k, v) ->
                    Text("$k · $v", style = MaterialTheme.typography.bodySmall)
                }
            } else {
                Text("Measuring…", color = Paper.colors.muted)
            }
            Spacer(Modifier.height(8.dp))
            if (!confirm.value) {
                Button(
                    onClick = {
                        vm.prepareFreeUp()
                        freeList.value = vm.freeUpCandidates
                        confirm.value = true
                    },
                    modifier = Modifier.fillMaxWidth().height(48.dp),
                    enabled = vm.cloud.isPaired,
                ) { Text("Free up space") }
                if (!vm.cloud.isPaired) {
                    Text("Pair the online copy first. Satchel only deletes what is already trusted online.", color = Paper.colors.muted, style = MaterialTheme.typography.bodySmall)
                }
            } else {
                Text("See what will be removed", style = MaterialTheme.typography.titleSmall)
                val list = freeList.value
                if (list.isEmpty()) {
                    Text("Nothing safe to free yet (needs online copy + older than this week for notes).", color = Paper.colors.muted)
                } else {
                    list.take(30).forEach {
                        Text("${it.rel} · ${PhoneStorage.formatBytes(it.size)}", style = MaterialTheme.typography.bodySmall)
                    }
                    Button(
                        onClick = {
                            vm.confirmFreeUp()
                            confirm.value = false
                            onClose()
                        },
                        modifier = Modifier.fillMaxWidth().height(48.dp),
                    ) { Text("Remove ${list.size} local copies") }
                }
                TextButton(onClick = { confirm.value = false }) { Text("Cancel") }
            }
            Spacer(Modifier.height(24.dp))
        }
    }
}
