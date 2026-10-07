package com.rohanw.pdfeditor.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.rohanw.pdfeditor.convert.Conversion
import com.rohanw.pdfeditor.ui.theme.Desk
import com.rohanw.pdfeditor.editor.EditorViewModel

/** Conversions that make a new PDF; needs the Activity's pickers. */
class ConvertActions(
    val imagesToPdf: (Conversion.PageFit) -> Unit,
    val markdownToPdf: () -> Unit,
    val htmlToPdf: () -> Unit,
)

@Composable
fun CreatePdfDialog(actions: ConvertActions, onDismiss: () -> Unit) {
    var fit by remember { mutableStateOf(Conversion.PageFit.Original) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Create a PDF") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text("From images (sorted by file name, one page each)", style = MaterialTheme.typography.titleSmall)
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Conversion.PageFit.entries.forEach { f ->
                        FilterChip(selected = fit == f, onClick = { fit = f }, label = { Text(f.label) })
                    }
                }
                OutlinedButton(onClick = { onDismiss(); actions.imagesToPdf(fit) }, modifier = Modifier.fillMaxWidth()) { Text("Choose images…") }
                HorizontalDivider()
                OutlinedButton(onClick = { onDismiss(); actions.markdownToPdf() }, modifier = Modifier.fillMaxWidth()) { Text("From a Markdown file…") }
                OutlinedButton(onClick = { onDismiss(); actions.htmlToPdf() }, modifier = Modifier.fillMaxWidth()) { Text("From an HTML file (print to PDF)…") }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text("Close") } },
    )
}

@Composable
fun ExportImagesDialog(pageCount: Int, onDismiss: () -> Unit, onConfirm: (spec: String, jpeg: Boolean, scale: Float) -> Unit) {
    var spec by remember { mutableStateOf("") }
    var jpeg by remember { mutableStateOf(false) }
    var scale by remember { mutableFloatStateOf(2f) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Save pages as images") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedTextField(
                    spec, { spec = it },
                    singleLine = true,
                    label = { Text("Pages (blank = all $pageCount)") },
                    placeholder = { Text("1-3, 5, 8-") },
                )
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    FilterChip(selected = !jpeg, onClick = { jpeg = false }, label = { Text("PNG") })
                    FilterChip(selected = jpeg, onClick = { jpeg = true }, label = { Text("JPEG") })
                }
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    listOf(1f to "72 dpi", 2f to "144 dpi", 3f to "216 dpi", 4f to "288 dpi").forEach { (s, label) ->
                        FilterChip(selected = scale == s, onClick = { scale = s }, label = { Text(label) })
                    }
                }
                Text("You'll pick a folder next.", style = MaterialTheme.typography.bodySmall)
            }
        },
        confirmButton = { TextButton(onClick = { onDismiss(); onConfirm(spec, jpeg, scale) }) { Text("Choose folder…") } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

@Composable
fun ConvertingLine(vm: EditorViewModel) {
    val label = vm.converting ?: return
    Text(
        label,
        style = MaterialTheme.typography.bodySmall,
        modifier = Modifier.padding(horizontal = 16.dp, vertical = 2.dp),
    )
}

@Composable
fun CompareDialog(result: Conversion.CompareResult, onDismiss: () -> Unit) {
    var onlyDiffs by remember { mutableStateOf(true) }
    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Surface(Modifier.fillMaxSize().padding(24.dp), shape = MaterialTheme.shapes.large) {
            Column(Modifier.fillMaxSize()) {
                Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 8.dp, top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text("Compare", style = MaterialTheme.typography.titleLarge, modifier = Modifier.weight(1f))
                    IconButton(onClick = onDismiss) { Icon(Icons.Outlined.Close, "Close") }
                }
                Text(result.summary, Modifier.padding(horizontal = 20.dp), style = MaterialTheme.typography.bodyMedium)
                Text(
                    "Red marks pixels that differ between this document (with your annotations) and the other PDF.",
                    Modifier.padding(horizontal = 20.dp, vertical = 4.dp),
                    style = MaterialTheme.typography.bodySmall,
                )
                Row(Modifier.padding(horizontal = 20.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    FilterChip(selected = onlyDiffs, onClick = { onlyDiffs = true }, label = { Text("Pages with changes") })
                    FilterChip(selected = !onlyDiffs, onClick = { onlyDiffs = false }, label = { Text("All pages") })
                }
                val shown = if (onlyDiffs) result.pages.filter { it.changedPct > 1.0 || it.missing != null } else result.pages
                if (shown.isEmpty()) {
                    Text("No visible differences.", Modifier.padding(20.dp))
                }
                LazyColumn(
                    Modifier.fillMaxSize().background(Desk.colors.workspace),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    items(shown, key = { it.page }) { p ->
                        Column(Modifier.padding(vertical = 8.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                            val label = when {
                                p.missing == "A" -> "Page ${p.page}: only in the other PDF"
                                p.missing == "B" -> "Page ${p.page}: only in this document"
                                else -> "Page ${p.page}: ${p.changedPct}% changed" + if (p.sizeMismatch) " (page sizes differ)" else ""
                            }
                            Text(label, style = MaterialTheme.typography.labelLarge)
                            p.diff?.let { bmp ->
                                Image(
                                    bmp.asImageBitmap(), label,
                                    Modifier.widthIn(max = 520.dp).fillMaxWidth().padding(top = 4.dp).background(Color.White),
                                    contentScale = ContentScale.FillWidth,
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}
