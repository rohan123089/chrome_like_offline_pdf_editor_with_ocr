package com.rohanw.kulasatchel.ui

import android.content.Intent
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.rohanw.kulasatchel.SatchelViewModel
import com.rohanw.kulasatchel.ui.theme.Paper

/** Saved list — tap opens in-app reader or external PDF viewer. */
@Composable
fun ReadScreen(vm: SatchelViewModel) {
    val ctx = LocalContext.current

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
}