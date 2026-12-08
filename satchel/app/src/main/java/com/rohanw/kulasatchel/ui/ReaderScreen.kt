package com.rohanw.kulasatchel.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ArrowBack
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.rohanw.kulasatchel.SatchelViewModel
import com.rohanw.kulasatchel.ui.theme.Paper

@Composable
fun ReaderScreen(vm: SatchelViewModel) {
    var lastSession by remember { mutableStateOf(vm.reader) }
    vm.reader?.let { lastSession = it }
    val session = vm.reader ?: lastSession ?: return
    val uriHandler = LocalUriHandler.current
    val sizeSp = remember { mutableFloatStateOf(18f) }
    val highlightNeedle = remember { mutableStateOf("") }
    val noteText = remember { mutableStateOf("") }

    BackHandler(enabled = vm.reader != null) { vm.closeReader() }

    Column(
        Modifier
            .fillMaxSize()
            .background(Paper.colors.background)
            .statusBarsPadding()
            .navigationBarsPadding(),
    ) {
        Row(
            Modifier
                .fillMaxWidth()
                .padding(horizontal = 8.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            IconButton(
                onClick = { vm.closeReader() },
                modifier = Modifier.semantics { contentDescription = "Back" },
            ) {
                Icon(Icons.Outlined.ArrowBack, contentDescription = "Back", tint = Paper.colors.ink)
            }
            Text(
                session.title,
                style = MaterialTheme.typography.titleMedium,
                color = Paper.colors.ink,
                modifier = Modifier.weight(1f),
            )
            TextButton(onClick = { sizeSp.floatValue = (sizeSp.floatValue - 2f).coerceAtLeast(14f) }) {
                Text("A−", color = Paper.colors.ink)
            }
            TextButton(onClick = { sizeSp.floatValue = (sizeSp.floatValue + 2f).coerceAtMost(28f) }) {
                Text("Aa", color = Paper.colors.ink)
            }
            if (session.url.isNotEmpty()) {
                TextButton(onClick = {
                    runCatching { uriHandler.openUri(session.url) }
                }) { Text("Open", color = Paper.colors.accent) }
            }
        }
        Column(
            Modifier
                .weight(1f)
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp, vertical = 12.dp),
        ) {
            for (block in renderBlocks(session.body)) {
                when (block) {
                    is MdBlock.Heading -> Text(
                        block.text,
                        style = MaterialTheme.typography.headlineSmall,
                        color = Paper.colors.ink,
                        modifier = Modifier.padding(bottom = 12.dp),
                    )
                    is MdBlock.Quote -> Text(
                        block.text,
                        style = MaterialTheme.typography.bodyLarge,
                        color = Paper.colors.muted,
                        modifier = Modifier
                            .fillMaxWidth()
                            .border(1.dp, Paper.colors.line, RoundedCornerShape(4.dp))
                            .padding(12.dp)
                            .padding(bottom = 8.dp),
                        fontSize = sizeSp.floatValue.sp,
                    )
                    is MdBlock.Para -> Text(
                        block.text,
                        style = MaterialTheme.typography.bodyLarge,
                        color = Paper.colors.ink,
                        fontSize = sizeSp.floatValue.sp,
                        lineHeight = (sizeSp.floatValue * 1.45f).sp,
                        modifier = Modifier.padding(bottom = 14.dp),
                    )
                }
            }
        }
        Column(
            Modifier
                .fillMaxWidth()
                .background(Paper.colors.surface)
                .border(1.dp, Paper.colors.line)
                .padding(horizontal = 16.dp, vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            OutlinedTextField(
                value = highlightNeedle.value,
                onValueChange = { highlightNeedle.value = it },
                label = { Text("Text to highlight") },
                modifier = Modifier.fillMaxWidth(),
                singleLine = true,
            )
            OutlinedTextField(
                value = noteText.value,
                onValueChange = { noteText.value = it },
                label = { Text("Note") },
                modifier = Modifier.fillMaxWidth(),
            )
            Row(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.fillMaxWidth(),
            ) {
                TextButton(onClick = {
                    vm.readerHighlight(highlightNeedle.value)
                    highlightNeedle.value = ""
                }) { Text("Highlight") }
                TextButton(onClick = {
                    vm.readerNote(noteText.value)
                    noteText.value = ""
                }) { Text("Note") }
                Spacer(Modifier.weight(1f))
                TextButton(onClick = { vm.readerDone() }) { Text("Done") }
                TextButton(onClick = { vm.readerArchive() }) { Text("Archive") }
            }
        }
    }
}

private sealed class MdBlock {
    data class Heading(val text: String) : MdBlock()
    data class Para(val text: String) : MdBlock()
    data class Quote(val text: String) : MdBlock()
}

private fun renderBlocks(body: String): List<MdBlock> {
    val out = mutableListOf<MdBlock>()
    val buf = StringBuilder()
    fun flushPara() {
        val t = buf.toString().trim()
        if (t.isNotEmpty()) out += MdBlock.Para(t)
        buf.clear()
    }
    for (raw in body.lineSequence()) {
        val line = raw.trimEnd()
        when {
            line.startsWith("# ") -> {
                flushPara()
                out += MdBlock.Heading(line.removePrefix("# ").trim())
            }
            line.startsWith("> ") || line == ">" -> {
                flushPara()
                out += MdBlock.Quote(line.removePrefix(">").trim())
            }
            line.isBlank() -> flushPara()
            else -> {
                if (buf.isNotEmpty()) buf.append(' ')
                buf.append(line.trim())
            }
        }
    }
    flushPara()
    return out
}
