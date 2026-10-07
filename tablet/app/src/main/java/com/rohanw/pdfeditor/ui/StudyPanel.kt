package com.rohanw.pdfeditor.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.PrimaryTabRow
import androidx.compose.material3.Tab
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import com.rohanw.pdfeditor.ai.AiAction
import com.rohanw.pdfeditor.ui.theme.Desk
import com.rohanw.pdfeditor.ai.AiConfig
import com.rohanw.pdfeditor.ai.EnginePref
import com.rohanw.pdfeditor.ai.Ollama
import com.rohanw.pdfeditor.ai.Online
import com.rohanw.pdfeditor.ai.Prompts
import com.rohanw.pdfeditor.editor.EditorViewModel
import com.rohanw.pdfeditor.study.AiScope
import com.rohanw.pdfeditor.study.PageScope
import com.rohanw.pdfeditor.study.StudyDeck
import kotlinx.coroutines.launch

private val TYPE_LABEL = mapOf("short" to "Short answer", "mcq" to "Multiple choice", "truefalse" to "True / false")
private val STATUS_COLOR = mapOf(
    "new" to Color(0xFF9CA3AF),
    "missed" to Color(0xFFDC2626),
    "learning" to Color(0xFFF59E0B),
    "mastered" to Color(0xFF16A34A),
)

/** Right-hand panel: Study (deck practice) and AI tools. */
@Composable
fun StudyPanel(vm: EditorViewModel, onExportMarkdown: () -> Unit, onClose: () -> Unit) {
    var tab by rememberSaveable { mutableIntStateOf(0) }
    var settingsOpen by remember { mutableStateOf(false) }
    val s = vm.study
    val narrowWindow = LocalConfiguration.current.screenWidthDp < 900
    Surface(Modifier.width(if (narrowWindow) 340.dp else 380.dp).fillMaxHeight(), tonalElevation = 1.dp) {
        Column(Modifier.fillMaxSize()) {
            PrimaryTabRow(selectedTabIndex = tab) {
                Tab(tab == 0, onClick = { tab = 0 }, text = { Text("Study") })
                Tab(tab == 1, onClick = { tab = 1 }, text = { Text("AI tools") })
            }
            Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                if (tab == 0) StudyTab(vm, onExportMarkdown) else AiTab(vm)
                HorizontalDivider()
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("Using: ${engineText(s.config)}", style = MaterialTheme.typography.bodySmall, modifier = Modifier.weight(1f))
                    TextButton(onClick = { settingsOpen = true }) { Text("AI settings") }
                }
                TextButton(onClick = onClose) { Text("Close panel") }
            }
        }
    }
    if (settingsOpen) AiSettingsDialog(vm) { settingsOpen = false }
    s.pendingConfirm?.let { c ->
        AlertDialog(
            onDismissRequest = s::dismissConfirm,
            title = { Text(c.title) },
            text = { Text(c.text) },
            confirmButton = { TextButton(onClick = s::confirm) { Text("Continue") } },
            dismissButton = { TextButton(onClick = s::dismissConfirm) { Text("Cancel") } },
        )
    }
}

private fun engineText(c: AiConfig): String = when (c.engine) {
    EnginePref.Basic -> "Quick (offline)"
    EnginePref.Auto -> if (c.ollamaUrl.isBlank()) "Auto → Quick (no Ollama address)" else "Auto (Ollama at ${Ollama.normalizeUrl(c.ollamaUrl)}, else Quick)"
    EnginePref.Ollama -> "Ollama${if (c.ollamaModel.isNotBlank()) " · ${c.ollamaModel}" else ""}"
    EnginePref.Online -> Online.provider(c.onlineProvider).let { p -> "${p.label} · ${c.onlineModel.ifBlank { p.defaultModel }}" }
}

@Composable
private fun Chips(content: @Composable () -> Unit) {
    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) { content() }
}

/* ------------------------------------------------------------------ Study */

@Composable
private fun StudyTab(vm: EditorViewModel, onExportMarkdown: () -> Unit) {
    val s = vm.study
    @Suppress("UNUSED_VARIABLE") val v = s.version
    val deck = s.deck
    if (deck == null) {
        Text("Open a lecture PDF to study it.")
        return
    }
    val st = StudyDeck.stats(deck)
    Text(deck.title, style = MaterialTheme.typography.titleMedium)
    ProgressBar(st.mastered, st.learning, st.missed, st.new)
    Text("Due today ${st.due} · Mastered ${st.mastered} · Learning ${st.learning} · Missed ${st.missed} · New ${st.new}", style = MaterialTheme.typography.bodySmall)
    val covered = if (deck.covered.isNotEmpty()) "p. ${StudyDeck.formatPageRanges(deck.covered)}${if (deck.pageCount > 0) " of ${deck.pageCount}" else ""}" else "none yet"
    Text("Pages covered: $covered", style = MaterialTheme.typography.bodySmall)

    Chips {
        StudyDeck.Mode.entries.forEach { m ->
            val n = when (m) { StudyDeck.Mode.Due -> st.due; StudyDeck.Mode.Missed -> st.missed; StudyDeck.Mode.New -> st.new; StudyDeck.Mode.All -> st.total }
            FilterChip(selected = s.mode == m, onClick = { s.changeMode(m) }, label = { Text("${m.label} $n") })
        }
    }

    Card {
        val q = s.current
        when {
            q != null -> QuestionCard(vm)
            s.roundAnswered > 0 -> {
                Text("${s.roundAnswered} answered, ${s.roundRight} right${if (st.due > 0) "; ${st.due} coming back today" else ""}.")
                OutlinedButton(onClick = s::againRound) { Text("Go again") }
            }
            else -> Text(
                when (s.mode) {
                    StudyDeck.Mode.Due -> "Nothing is due right now."
                    StudyDeck.Mode.Missed -> "No missed questions. Nice."
                    StudyDeck.Mode.New -> "No new questions. Generate some below."
                    StudyDeck.Mode.All -> "No questions yet. Generate some below."
                },
            )
        }
    }

    GenerateSection(vm)

    QuestionList(vm)

    if (deck.questions.isNotEmpty()) {
        OutlinedButton(onClick = onExportMarkdown) { Text("Save ${s.studyFileName()}…") }
        Text(
            "The deck is kept on this tablet and goes into the PDF when you save it, so the desktop app picks it up.",
            style = MaterialTheme.typography.bodySmall,
        )
    }
}

@Composable
private fun Card(content: @Composable () -> Unit) {
    Column(
        Modifier.fillMaxWidth().border(1.dp, MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(12.dp)).padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) { content() }
}

@Composable
private fun ProgressBar(mastered: Int, learning: Int, missed: Int, new: Int) {
    val total = mastered + learning + missed + new
    Row(Modifier.fillMaxWidth().height(8.dp).background(Desk.colors.surface, RoundedCornerShape(4.dp))) {
        if (total == 0) return@Row
        listOf(mastered to "mastered", learning to "learning", missed to "missed", new to "new").forEach { (n, k) ->
            if (n > 0) Box(Modifier.weight(n.toFloat()).fillMaxHeight().background(STATUS_COLOR.getValue(k)))
        }
    }
}

@Composable
private fun QuestionCard(vm: EditorViewModel) {
    val s = vm.study
    val q = s.current ?: return
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text("${q.id.uppercase()} · ${StudyDeck.orderLabel(q.order)} · ${TYPE_LABEL[q.type] ?: "Question"}", style = MaterialTheme.typography.labelMedium, modifier = Modifier.weight(1f))
        q.sourcePage?.let { p -> TextButton(onClick = { vm.goToPage(p) }) { Text("p. $p") } }
    }
    Text(q.prompt, style = MaterialTheme.typography.bodyLarge)
    if (q.choices.isNotEmpty()) {
        q.choices.forEachIndexed { i, c ->
            val letter = StudyDeck.LETTERS[i].toString()
            val bg = when {
                !s.graded -> Color.Transparent
                letter == q.correct -> Color(0x3316A34A)
                letter == s.chosen -> Color(0x33DC2626)
                else -> Color.Transparent
            }
            Row(
                Modifier.fillMaxWidth().border(1.dp, MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(8.dp)).background(bg, RoundedCornerShape(8.dp))
                    .clickable(enabled = !s.graded) { s.choose(letter) }.padding(10.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Text(if (q.type == "truefalse") (if (i == 0) "T" else "F") else letter, fontWeight = FontWeight.Bold)
                Text(c)
            }
        }
    }
    val auto = q.choices.isNotEmpty()
    if (s.revealed) {
        Text("Answer: ${q.answer.ifEmpty { "(none given)" }}", fontWeight = FontWeight.Medium)
        if (q.sourceText.isNotEmpty()) Text("“${q.sourceText}”${q.sourcePage?.let { " (p. $it)" } ?: ""}", style = MaterialTheme.typography.bodySmall)
        if (q.related.isNotEmpty()) Text("See: ${q.related.joinToString(", ") { it.label }}", style = MaterialTheme.typography.bodySmall)
    }
    if (s.feedback.isNotEmpty()) Text(s.feedback, color = MaterialTheme.colorScheme.primary)
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        if (!auto && !s.revealed) Button(onClick = s::showAnswer) { Text("Show answer") }
        if (!auto && s.revealed && !s.graded) {
            OutlinedButton(onClick = { s.record(false) }) { Text("Missed it") }
            Button(onClick = { s.record(true) }) { Text("Got it") }
        }
        if (s.graded) Button(onClick = s::next) { Text("Next") }
        if (!s.graded && (auto || !s.revealed)) TextButton(onClick = s::next) { Text("Skip") }
    }
    var confirmRemove by remember(q.id) { mutableStateOf(false) }
    TextButton(onClick = { confirmRemove = true }) { Text("Remove this question") }
    if (confirmRemove) {
        AlertDialog(
            onDismissRequest = { confirmRemove = false },
            title = { Text("Remove ${q.id.uppercase()}?") },
            text = { Text("It's taken out of this lecture's study deck.") },
            confirmButton = { TextButton(onClick = { confirmRemove = false; s.removeCurrent() }) { Text("Remove") } },
            dismissButton = { TextButton(onClick = { confirmRemove = false }) { Text("Cancel") } },
        )
    }
}

@Composable
private fun GenerateSection(vm: EditorViewModel) {
    val s = vm.study
    val deck = s.deck ?: return
    var kind by rememberSaveable { mutableStateOf(if (deck.covered.isNotEmpty() && StudyDeck.uncoveredPages(deck).isNotEmpty()) PageScope.Uncovered else PageScope.All) }
    var range by rememberSaveable { mutableStateOf("") }
    var order by rememberSaveable { mutableIntStateOf(1) }
    var count by rememberSaveable { mutableIntStateOf(8) }
    Text("Generate questions", style = MaterialTheme.typography.titleSmall)
    Chips { PageScope.entries.forEach { k -> FilterChip(selected = kind == k, onClick = { kind = k }, label = { Text(k.label) }) } }
    if (kind == PageScope.Range) OutlinedTextField(range, { range = it }, singleLine = true, label = { Text("Pages, e.g. 3-7, 10") })
    Chips { (1..3).forEach { o -> FilterChip(selected = order == o, onClick = { order = o }, label = { Text(StudyDeck.orderLabel(o)) }) } }
    Chips { listOf(5, 8, 12, 20).forEach { n -> FilterChip(selected = count == n, onClick = { count = n }, label = { Text("$n") }) } }
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        if (s.generating) OutlinedButton(onClick = s::stop) { Text("Stop") }
        else Button(onClick = { s.generate(kind, range, order, count) }) { Text("Generate") }
    }
    if (s.genMessage.isNotEmpty()) Text(s.genMessage, style = MaterialTheme.typography.bodySmall)
}

@Composable
private fun QuestionList(vm: EditorViewModel) {
    val s = vm.study
    val deck = s.deck ?: return
    var filter by rememberSaveable { mutableStateOf("all") }
    Text("Questions (${deck.questions.size})", style = MaterialTheme.typography.titleSmall)
    Chips {
        listOf("all", "new", "missed", "learning", "mastered").forEach { f ->
            FilterChip(selected = filter == f, onClick = { filter = f }, label = { Text(f.replaceFirstChar { it.uppercase() }) })
        }
    }
    val list = deck.questions.filter { filter == "all" || StudyDeck.statusOf(it) == filter }
    if (list.isEmpty()) Text(if (deck.questions.isEmpty()) "No questions yet." else "None with this status.", style = MaterialTheme.typography.bodySmall)
    list.forEach { q ->
        Row(
            Modifier.fillMaxWidth().clickable { s.practice(q.id) }
                .background(if (s.current?.id == q.id) MaterialTheme.colorScheme.secondaryContainer else Color.Transparent, RoundedCornerShape(6.dp))
                .padding(vertical = 6.dp, horizontal = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Box(Modifier.size(10.dp).background(STATUS_COLOR.getValue(StudyDeck.statusOf(q)), CircleShape))
            Text("${q.id.uppercase()}${q.sourcePage?.let { " · p. $it" } ?: ""}", style = MaterialTheme.typography.labelSmall)
            Text(q.prompt, maxLines = 2, style = MaterialTheme.typography.bodySmall)
        }
    }
}

/* ------------------------------------------------------------------ AI tools */

@Composable
private fun AiTab(vm: EditorViewModel) {
    val s = vm.study
    val context = LocalContext.current
    var aiScope by rememberSaveable { mutableStateOf(AiScope.Document) }
    var range by rememberSaveable { mutableStateOf("") }
    var question by rememberSaveable { mutableStateOf("") }
    var lang by rememberSaveable { mutableStateOf("es") }
    var order by rememberSaveable { mutableIntStateOf(1) }
    var count by rememberSaveable { mutableIntStateOf(5) }
    val selection = vm.selectedText().takeIf { it.isNotBlank() }

    fun run(action: AiAction) = s.runAi(action, aiScope, range, selection, question, lang, order, count)

    Text("Use", style = MaterialTheme.typography.titleSmall)
    Chips { AiScope.entries.forEach { k -> FilterChip(selected = aiScope == k, onClick = { aiScope = k }, label = { Text(k.label) }) } }
    if (aiScope == AiScope.Range) OutlinedTextField(range, { range = it }, singleLine = true, label = { Text("Pages, e.g. 3-7, 10") })
    if (aiScope == AiScope.Selection && selection == null) Text("Long-press text in the PDF to select it first.", style = MaterialTheme.typography.bodySmall)

    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Button(onClick = { run(AiAction.Summarize) }, enabled = !s.aiBusy) { Text("Summarize") }
        Button(onClick = { run(AiAction.Explain) }, enabled = !s.aiBusy) { Text("Explain") }
    }
    Chips {
        Prompts.LANGUAGE_NAMES.forEach { (code, name) -> FilterChip(selected = lang == code, onClick = { lang = code }, label = { Text(name) }) }
    }
    OutlinedButton(onClick = { run(AiAction.Translate) }, enabled = !s.aiBusy) { Text("Translate selection") }
    OutlinedTextField(question, { question = it }, label = { Text("Ask about the document") }, modifier = Modifier.fillMaxWidth())
    OutlinedButton(onClick = { run(AiAction.Ask) }, enabled = !s.aiBusy) { Text("Ask") }
    Chips {
        (1..3).forEach { o -> FilterChip(selected = order == o, onClick = { order = o }, label = { Text(StudyDeck.orderLabel(o)) }) }
        listOf(3, 5, 8, 12).forEach { n -> FilterChip(selected = count == n, onClick = { count = n }, label = { Text("$n") }) }
    }
    OutlinedButton(onClick = { run(AiAction.Questions) }, enabled = !s.aiBusy) { Text("Write questions") }

    if (s.aiBusy) OutlinedButton(onClick = s::stop) { Text("Stop") }
    if (s.aiStatus.isNotEmpty()) Text(s.aiStatus, style = MaterialTheme.typography.bodySmall)
    if (s.aiOutput.isNotEmpty()) {
        Surface(color = MaterialTheme.colorScheme.surfaceVariant, shape = RoundedCornerShape(8.dp)) {
            SelectionContainer { Text(s.aiOutput, Modifier.fillMaxWidth().padding(10.dp)) }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            TextButton(onClick = {
                val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                cm.setPrimaryClip(ClipData.newPlainText("AI output", s.aiOutput))
            }) { Text("Copy") }
            if (s.lastQuestions != null) Button(onClick = { s.importLast() }) { Text("Study these") }
        }
    }
}

/* ------------------------------------------------------------------ settings */

@Composable
fun AiSettingsDialog(vm: EditorViewModel, onDismiss: () -> Unit) {
    val s = vm.study
    var c by remember { mutableStateOf(s.config) }
    var ollamaInfo by remember { mutableStateOf("") }
    var models by remember { mutableStateOf<List<String>>(emptyList()) }
    var keyInfo by remember { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("AI settings") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("Engine", style = MaterialTheme.typography.titleSmall)
                Chips { EnginePref.entries.forEach { e -> FilterChip(selected = c.engine == e, onClick = { c = c.copy(engine = e) }, label = { Text(e.label) }) } }
                Text(
                    when (c.engine) {
                        EnginePref.Basic -> "Quick runs on this tablet with no model: key sentences, keyword questions and passage search."
                        EnginePref.Auto -> "Uses Ollama on your PC when it's reachable, otherwise Quick. Never sends text online."
                        EnginePref.Ollama -> "Runs a model on your PC over Wi-Fi. Falls back to Quick if the PC isn't reachable."
                        EnginePref.Online -> "Sends the text you choose to an online provider with your own key."
                    },
                    style = MaterialTheme.typography.bodySmall,
                )
                if (c.engine == EnginePref.Auto || c.engine == EnginePref.Ollama) {
                    HorizontalDivider()
                    Text("Ollama on your PC", style = MaterialTheme.typography.titleSmall)
                    OutlinedTextField(c.ollamaUrl, { c = c.copy(ollamaUrl = it) }, singleLine = true, label = { Text("Address, e.g. http://192.168.1.20:11434") })
                    Text(
                        "On the PC, Ollama must listen on the network: set OLLAMA_HOST=0.0.0.0 and allow port 11434 through the firewall.",
                        style = MaterialTheme.typography.bodySmall,
                    )
                    OutlinedButton(onClick = {
                        ollamaInfo = "Checking…"
                        scope.launch {
                            val found = Ollama.detect(c.ollamaUrl, 4000)
                            models = found.models.map { it.name }
                            ollamaInfo = if (!found.reachable) "Not reachable: ${found.error ?: "no answer"}"
                            else if (models.isEmpty()) "Reachable, but no models are downloaded."
                            else "Reachable. ${models.size} model(s)."
                        }
                    }) { Text("Test address") }
                    if (ollamaInfo.isNotEmpty()) Text(ollamaInfo, style = MaterialTheme.typography.bodySmall)
                    if (models.isNotEmpty()) {
                        Chips { models.forEach { m -> FilterChip(selected = c.ollamaModel == m, onClick = { c = c.copy(ollamaModel = m) }, label = { Text(m) }) } }
                    }
                    Chips {
                        listOf(2048, 4096, 8192, 16384).forEach { n ->
                            FilterChip(selected = c.ollamaContext == n, onClick = { c = c.copy(ollamaContext = n) }, label = { Text("${n / 1024}k context") })
                        }
                    }
                }
                if (c.engine == EnginePref.Online) {
                    HorizontalDivider()
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("Allow online AI", modifier = Modifier.weight(1f))
                        Switch(checked = c.onlineAllowed, onCheckedChange = { c = c.copy(onlineAllowed = it) })
                    }
                    Chips { Online.PROVIDERS.forEach { p -> FilterChip(selected = c.onlineProvider == p.id, onClick = { c = c.copy(onlineProvider = p.id, onlineModel = "") }, label = { Text(p.label) }) } }
                    val p = Online.provider(c.onlineProvider)
                    Text(p.keyHint + (p.keyUrl?.let { " ($it)" } ?: ""), style = MaterialTheme.typography.bodySmall)
                    p.freeTierWarning?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error) }
                    if (p.id == "custom") OutlinedTextField(c.customUrl, { c = c.copy(customUrl = it) }, singleLine = true, label = { Text("Endpoint URL") })
                    OutlinedTextField(c.onlineModel, { c = c.copy(onlineModel = it) }, singleLine = true, label = { Text("Model (blank = ${p.defaultModel})") })
                    OutlinedTextField(
                        c.keyFor(p.id), { c = c.copy(keys = c.keys + (p.id to it.trim())) },
                        singleLine = true, visualTransformation = PasswordVisualTransformation(),
                        label = { Text(if (p.id == "custom") "Bearer token (optional)" else "API key") },
                    )
                    OutlinedButton(onClick = {
                        keyInfo = "Testing…"
                        scope.launch { keyInfo = Online.testKey(p.id, c.onlineModel, c).second }
                    }) { Text("Test key") }
                    if (keyInfo.isNotEmpty()) Text(keyInfo, style = MaterialTheme.typography.bodySmall)
                }
                Spacer(Modifier.height(4.dp))
            }
        },
        confirmButton = { TextButton(onClick = { s.updateConfig(c); onDismiss() }) { Text("Save") } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}
