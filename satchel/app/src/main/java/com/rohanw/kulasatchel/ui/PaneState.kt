package com.rohanw.kulasatchel.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.rohanw.kulasatchel.ui.theme.Paper

@Composable
fun PaneState(
    loading: Boolean,
    empty: Boolean,
    emptyText: String,
    error: String? = null,
    loadingText: String = "Loading…",
    emptySupporting: String? = null,
    emptyActionLabel: String? = null,
    onEmptyAction: (() -> Unit)? = null,
    onRetry: (() -> Unit)? = null,
    /** When true and we already have content, keep showing it while loading. */
    hasContent: Boolean = false,
    content: @Composable () -> Unit,
) {
    when {
        error != null && !hasContent -> Box(Modifier.fillMaxSize().padding(24.dp), contentAlignment = Alignment.Center) {
            Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(
                    "Couldn’t load this",
                    style = MaterialTheme.typography.titleSmall,
                    color = Paper.colors.ink,
                    textAlign = TextAlign.Center,
                )
                Text(
                    "Check the vault folder and try again.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = Paper.colors.muted,
                    textAlign = TextAlign.Center,
                )
                if (onRetry != null) {
                    Button(onClick = onRetry) { Text("Retry") }
                }
            }
        }
        loading && !hasContent -> Box(Modifier.fillMaxSize().padding(24.dp), contentAlignment = Alignment.Center) {
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                CircularProgressIndicator(color = Paper.colors.ink.copy(alpha = 0.55f))
                Text(
                    loadingText,
                    style = MaterialTheme.typography.bodyMedium,
                    color = Paper.colors.muted,
                    modifier = Modifier.padding(top = 16.dp),
                )
            }
        }
        empty && !loading -> Box(Modifier.fillMaxSize().padding(24.dp), contentAlignment = Alignment.Center) {
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                Text(
                    emptyText,
                    style = MaterialTheme.typography.titleSmall,
                    color = Paper.colors.ink,
                    textAlign = TextAlign.Center,
                )
                if (!emptySupporting.isNullOrBlank()) {
                    Spacer(Modifier.height(8.dp))
                    Text(
                        emptySupporting,
                        style = MaterialTheme.typography.bodyMedium,
                        color = Paper.colors.muted,
                        textAlign = TextAlign.Center,
                    )
                }
                if (emptyActionLabel != null && onEmptyAction != null) {
                    Spacer(Modifier.height(16.dp))
                    TextButton(onClick = onEmptyAction) { Text(emptyActionLabel) }
                }
            }
        }
        else -> content()
    }
}
