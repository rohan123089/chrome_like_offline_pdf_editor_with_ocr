package com.rohanw.kulasatchel.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.rohanw.kulasatchel.ui.theme.Paper

@Composable
fun PaneState(
    loading: Boolean,
    empty: Boolean,
    emptyText: String,
    error: String? = null,
    loadingText: String = "Loading…",
    content: @Composable () -> Unit,
) {
    when {
        loading -> Box(Modifier.fillMaxSize().padding(24.dp), contentAlignment = Alignment.Center) {
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                CircularProgressIndicator(color = Paper.colors.accent)
                Text(
                    loadingText,
                    style = MaterialTheme.typography.bodyLarge,
                    color = Paper.colors.muted,
                    modifier = Modifier.padding(top = 16.dp),
                )
            }
        }
        error != null -> Box(Modifier.fillMaxSize().padding(24.dp), contentAlignment = Alignment.Center) {
            Text(error, style = MaterialTheme.typography.bodyLarge, color = Paper.colors.accent)
        }
        empty -> Box(Modifier.fillMaxSize().padding(24.dp), contentAlignment = Alignment.Center) {
            Text(emptyText, style = MaterialTheme.typography.bodyLarge, color = Paper.colors.muted)
        }
        else -> content()
    }
}