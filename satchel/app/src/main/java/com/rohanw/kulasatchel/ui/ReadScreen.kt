package com.rohanw.kulasatchel.ui

import android.content.Intent
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ArrowBack
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.InsertDriveFile
import androidx.compose.material.icons.outlined.PictureAsPdf
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.rohanw.kulasatchel.ReadMode
import com.rohanw.kulasatchel.SatchelViewModel
import com.rohanw.kulasatchel.cloud.PhoneStorage
import com.rohanw.kulasatchel.ui.theme.Paper
import com.rohanw.kulasatchel.ui.theme.PlexMono

/** Saved list + lightweight Vault folder browser under the single Read tab. */
@Composable
fun ReadScreen(vm: SatchelViewModel) {
    val ctx = LocalContext.current
    Column(Modifier.fillMaxSize()) {
        ConflictsBanner(vm.conflicts.size) { vm.conflictsOpen = true }
        Row(
            Modifier
                .fillMaxWidth()
                .padding(horizontal = 12.dp, vertical = 6.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            FilterChip(
                selected = vm.readMode == ReadMode.Saved,
                onClick = { vm.setReadTabMode(ReadMode.Saved) },
                label = { Text("Saved") },
            )
            FilterChip(
                selected = vm.readMode == ReadMode.Vault,
                onClick = { vm.setReadTabMode(ReadMode.Vault) },
                label = { Text("Vault") },
            )
        }

        if (vm.readMode == ReadMode.Saved) {
            PaneState(
                loading = vm.loading,
                empty = vm.saved.isEmpty(),
                emptyText = "Nothing in Saved/ yet",
                emptySupporting = "Save a page from + or Share to read offline.",
                error = vm.paneError,
                onRetry = { vm.refresh() },
                hasContent = vm.saved.isNotEmpty(),
            ) {
                LazyColumn(
                    Modifier
                        .fillMaxSize()
                        .padding(horizontal = 12.dp, vertical = 4.dp),
                ) {
                    items(vm.saved, key = { it.rel }) { row ->
                        Column(
                            Modifier
                                .fillMaxWidth()
                                .clickable {
                                    if (row.isPdf) {
                                        val uri = row.uri ?: return@clickable
                                        val intent = Intent(Intent.ACTION_VIEW)
                                            .setDataAndType(uri, "application/pdf")
                                            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                                        runCatching { ctx.startActivity(intent) }
                                    } else {
                                        vm.openReader(row)
                                    }
                                }
                                .padding(vertical = 14.dp, horizontal = 4.dp),
                        ) {
                            Text(
                                row.title,
                                style = MaterialTheme.typography.bodyLarge,
                                color = Paper.colors.ink,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis,
                            )
                            if (row.isPdf) {
                                Text(
                                    "PDF",
                                    style = MaterialTheme.typography.labelMedium,
                                    color = Paper.colors.muted,
                                )
                            }
                        }
                        HorizontalDivider(color = Paper.colors.line)
                    }
                }
            }
        } else {
            VaultBrowser(vm)
        }
    }
}

@Composable
private fun VaultBrowser(vm: SatchelViewModel) {
    val ctx = LocalContext.current
    Column(Modifier.fillMaxSize()) {
        Row(
            Modifier
                .fillMaxWidth()
                .padding(horizontal = 8.dp, vertical = 2.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (vm.vaultBrowserPath.isNotEmpty()) {
                IconButton(onClick = { vm.vaultNavigateUp() }) {
                    Icon(Icons.Outlined.ArrowBack, contentDescription = "Up", tint = Paper.colors.ink)
                }
            } else {
                Spacer(Modifier.width(8.dp))
            }
            Text(
                if (vm.vaultBrowserPath.isEmpty()) "Vault" else "Vault / ${vm.vaultBrowserPath.replace("/", " / ")}",
                style = MaterialTheme.typography.labelLarge,
                fontFamily = PlexMono,
                color = Paper.colors.muted,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
        }
        HorizontalDivider(color = Paper.colors.line)
        PaneState(
            loading = vm.vaultLoading,
            empty = vm.vaultEntries.isEmpty(),
            emptyText = "Empty folder",
            emptySupporting = "Files synced to this folder will appear here.",
            error = null,
            onRetry = { vm.loadVaultDir(vm.vaultBrowserPath) },
            hasContent = vm.vaultEntries.isNotEmpty(),
        ) {
            LazyColumn(
                Modifier
                    .fillMaxSize()
                    .padding(horizontal = 12.dp),
            ) {
                items(vm.vaultEntries, key = { it.rel }) { entry ->
                    val isPdf = entry.name.endsWith(".pdf", ignoreCase = true)
                    val isMd = entry.name.endsWith(".md", ignoreCase = true) || entry.name.endsWith(".txt", ignoreCase = true)
                    val icon = when {
                        entry.isDir -> Icons.Outlined.Folder
                        isPdf -> Icons.Outlined.PictureAsPdf
                        isMd -> Icons.Outlined.Description
                        else -> Icons.Outlined.InsertDriveFile
                    }
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .clickable {
                                if (entry.isDir) {
                                    vm.loadVaultDir(entry.rel)
                                } else if (isMd) {
                                    vm.openVaultMarkdown(entry)
                                } else {
                                    val mime = entry.mime.ifBlank { if (isPdf) "application/pdf" else "*/*" }
                                    val intent = Intent(Intent.ACTION_VIEW)
                                        .setDataAndType(entry.uri, mime)
                                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                                    runCatching { ctx.startActivity(intent) }
                                        .onFailure { vm.message = "No app found to open ${entry.name}" }
                                }
                            }
                            .padding(vertical = 12.dp, horizontal = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon(
                            icon,
                            contentDescription = null,
                            tint = if (entry.isDir) Paper.colors.accent else Paper.colors.muted,
                            modifier = Modifier.size(22.dp),
                        )
                        Spacer(Modifier.width(12.dp))
                        Column(Modifier.weight(1f)) {
                            Text(
                                entry.name,
                                style = MaterialTheme.typography.bodyLarge,
                                color = Paper.colors.ink,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                            if (!entry.isDir && entry.size > 0L) {
                                Text(
                                    PhoneStorage.formatBytes(entry.size),
                                    style = MaterialTheme.typography.labelMedium,
                                    color = Paper.colors.muted,
                                )
                            }
                        }
                    }
                    HorizontalDivider(color = Paper.colors.line)
                }
            }
        }
    }
}
