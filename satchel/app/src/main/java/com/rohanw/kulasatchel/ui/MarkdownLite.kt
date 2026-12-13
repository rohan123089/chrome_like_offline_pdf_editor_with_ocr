package com.rohanw.kulasatchel.ui

import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.OffsetMapping
import androidx.compose.ui.text.input.TransformedText
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.sp

/**
 * Shows "## Heading" lines as bold larger text and **bold** as bold while the note stays plain markdown.
 * Styling only (no characters added or removed), so cursor offsets are unchanged and editing stays safe.
 */
object MarkdownLiteTransformation : VisualTransformation {
    override fun filter(text: AnnotatedString): TransformedText {
        val src = text.text
        val styled = buildAnnotatedString {
            append(text)
            var pos = 0
            for (line in src.split('\n')) {
                val h = Regex("^(#{1,3})\\s").find(line)
                if (h != null) {
                    val size = when (h.groupValues[1].length) { 1 -> 24.sp; 2 -> 20.sp; else -> 18.sp }
                    addStyle(SpanStyle(fontWeight = FontWeight.Bold, fontSize = size), pos, pos + line.length)
                }
                pos += line.length + 1
            }
            for (m in Regex("\\*\\*(.+?)\\*\\*").findAll(src)) {
                addStyle(SpanStyle(fontWeight = FontWeight.Bold), m.range.first, m.range.last + 1)
            }
        }
        return TransformedText(styled, OffsetMapping.Identity)
    }
}
