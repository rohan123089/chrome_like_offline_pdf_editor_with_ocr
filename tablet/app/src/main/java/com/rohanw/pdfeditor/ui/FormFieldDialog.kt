package com.rohanw.pdfeditor.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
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
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.unit.dp
import com.rohanw.pdfeditor.editor.EditorViewModel
import com.rohanw.pdfeditor.pdf.FieldKind

/** Edits one text or choice field of the PDF's own form. */
@Composable
fun FormFieldDialog(field: EditorViewModel.FieldView, onDismiss: () -> Unit, onSet: (String) -> Unit) {
    val w = field.widget
    var text by remember(w.name) { mutableStateOf(w.value) }
    val focus = remember { FocusRequester() }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(w.label) },
        text = {
            Column(Modifier.heightIn(max = 460.dp).verticalScroll(rememberScrollState())) {
                if (w.kind == FieldKind.Choice) {
                    w.options.forEachIndexed { i, opt ->
                        val label = w.optionLabels.getOrNull(i)?.takeIf { it.isNotBlank() } ?: opt
                        Row(
                            Modifier.fillMaxWidth().clickable { text = opt }.padding(vertical = 2.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            RadioButton(selected = text == opt, onClick = { text = opt })
                            Text(label)
                        }
                    }
                }
                if (w.kind == FieldKind.Text || w.editable) {
                    OutlinedTextField(
                        text,
                        { v -> text = if (w.maxLen > 0) v.take(w.maxLen) else v },
                        singleLine = !w.multiline,
                        minLines = if (w.multiline) 4 else 1,
                        label = if (w.kind == FieldKind.Choice) ({ Text("Or type a value") }) else null,
                        supportingText = if (w.maxLen > 0) ({ Text("${text.length} / ${w.maxLen}") }) else null,
                        modifier = Modifier.fillMaxWidth().focusRequester(focus),
                    )
                    LaunchedEffect(Unit) { if (w.kind == FieldKind.Text) runCatching { focus.requestFocus() } }
                }
            }
        },
        confirmButton = { TextButton(onClick = { onSet(text) }) { Text("Done") } },
        dismissButton = {
            Row {
                if (w.value.isNotEmpty()) TextButton(onClick = { onSet("") }) { Text("Clear") }
                TextButton(onClick = onDismiss) { Text("Cancel") }
            }
        },
    )
}
