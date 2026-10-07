package com.rohanw.pdfeditor.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import com.rohanw.pdfeditor.editor.ToolSettings
import com.rohanw.pdfeditor.ui.theme.Desk

/** Rows run light to dark; columns are hues, with greys last. */
private val GRID = listOf(
    listOf("#fecaca", "#fed7aa", "#fef08a", "#d9f99d", "#bbf7d0", "#a5f3fc", "#bfdbfe", "#ddd6fe", "#fbcfe8", "#f3f4f6"),
    listOf("#f87171", "#fb923c", "#facc15", "#a3e635", "#4ade80", "#22d3ee", "#60a5fa", "#a78bfa", "#f472b6", "#9ca3af"),
    listOf("#dc2626", "#ea580c", "#ca8a04", "#65a30d", "#16a34a", "#0891b2", "#2563eb", "#7c3aed", "#db2777", "#4b5563"),
    listOf("#991b1b", "#9a3412", "#854d0e", "#3f6212", "#166534", "#155e75", "#1e3a8a", "#4c1d95", "#9d174d", "#111827"),
)

@Composable
fun ColorPickerDialog(initial: String, title: String, onDismiss: () -> Unit, onPick: (String) -> Unit) {
    var hex by remember { mutableStateOf(initial.lowercase()) }
    val valid = ToolSettings.isColor(hex)
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                GRID.forEach { row ->
                    Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        row.forEach { c ->
                            val selected = hex.equals(c, ignoreCase = true)
                            Box(
                                Modifier.size(28.dp)
                                    .background(AnnotationPainter.color(c, doubleArrayOf(0.0, 0.0, 0.0)), CircleShape)
                                    .border(if (selected) 3.dp else 1.dp, if (selected) MaterialTheme.colorScheme.primary else Desk.colors.divider, CircleShape)
                                    .clickable { hex = c },
                            )
                        }
                    }
                }
                Row(Modifier.padding(top = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Box(
                        Modifier.size(36.dp)
                            .background(if (valid) AnnotationPainter.color(hex, doubleArrayOf(0.0, 0.0, 0.0)) else Color.Transparent, CircleShape)
                            .border(1.dp, Desk.colors.divider, CircleShape),
                    )
                    Spacer(Modifier.width(12.dp))
                    OutlinedTextField(
                        hex,
                        { v -> hex = (if (v.startsWith("#")) v else "#$v").take(7).lowercase() },
                        singleLine = true,
                        isError = !valid,
                        label = { Text("Hex colour") },
                        modifier = Modifier.width(160.dp),
                    )
                }
            }
        },
        confirmButton = { TextButton(onClick = { onPick(hex) }, enabled = valid) { Text("Add") } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}
