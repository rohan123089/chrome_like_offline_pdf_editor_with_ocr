package com.rohanw.kulasatchel

import android.app.Application
import android.net.Uri
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.rohanw.kulasatchel.bubble.BubblePrefs
import com.rohanw.kulasatchel.cloud.BackupPrefs
import com.rohanw.kulasatchel.cloud.BackupWorker
import com.rohanw.kulasatchel.cloud.CloudPairing
import com.rohanw.kulasatchel.cloud.FreeUpPolicy
import com.rohanw.kulasatchel.cloud.PhoneStorage
import com.rohanw.kulasatchel.cloud.StorageBreakdown
import com.rohanw.kulasatchel.share.SharePayload
import com.rohanw.kulasatchel.vault.ArticleExtract
import com.rohanw.kulasatchel.vault.ArticleFetcher
import com.rohanw.kulasatchel.vault.CaptureFormat
import com.rohanw.kulasatchel.vault.Frontmatter
import com.rohanw.kulasatchel.vault.KeepFormat
import com.rohanw.kulasatchel.vault.LinkPreview
import com.rohanw.kulasatchel.vault.OfflineQueue
import com.rohanw.kulasatchel.vault.SafeEdit
import com.rohanw.kulasatchel.vault.SavedFormat
import com.rohanw.kulasatchel.vault.TodoFormat
import com.rohanw.kulasatchel.vault.TodoStarsPrefs
import com.rohanw.kulasatchel.vault.VaultAccess
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.time.LocalDate
import java.time.OffsetDateTime

enum class SatchelTab { Keep, Todo, Inbox, Read }

class SatchelViewModel(app: Application) : AndroidViewModel(app) {
    val vault = VaultAccess(app)
    val cloud = CloudPairing(app)
    val backupPrefs = BackupPrefs(app)
    val bubblePrefs = BubblePrefs(app)
    val todoStars = TodoStarsPrefs(app)
    private val queue = OfflineQueue(File(app.filesDir, "outbox"))

    var tab by mutableStateOf(SatchelTab.Keep)
    var message by mutableStateOf<String?>(null)
    var loading by mutableStateOf(false)
    var paneError by mutableStateOf<String?>(null)
    var keepCards by mutableStateOf<List<CardRow>>(emptyList())
    var keepArchived by mutableStateOf<List<CardRow>>(emptyList())
    var todos by mutableStateOf<List<TodoRow>>(emptyList())
    var todoLists by mutableStateOf<List<TodoFormat.ListDef>>(TodoFormat.parseListsNote(""))
    var selectedListId by mutableStateOf("st")
    var inbox by mutableStateOf<List<InboxRow>>(emptyList())
    var saved by mutableStateOf<List<SavedRow>>(emptyList())
    var shareDraft by mutableStateOf<ShareDraft?>(null)
    var plusOpen by mutableStateOf(false)
    var plusKind by mutableStateOf("note")
    var linkPreview by mutableStateOf<LinkPreview.Preview?>(null)
    var settingsOpen by mutableStateOf(false)
    var backupOpen by mutableStateOf(false)
    var storageOpen by mutableStateOf(false)
    var reader by mutableStateOf<ReaderSession?>(null)
    /** When set, CardScreen is shown (board 2). See openCard / closeCard. */
    var openCardRel by mutableStateOf<String?>(null)
    var cardSession by mutableStateOf<CardSession?>(null)
    var storageBreakdown by mutableStateOf<StorageBreakdown?>(null)
    var freeUpCandidates by mutableStateOf<List<FreeUpPolicy.Candidate>>(emptyList())
    var showArchive by mutableStateOf(false)
    /** Revision bump so Compose recomposes when local Top-3 stars change. */
    var starsRevision by mutableStateOf(0)

    data class CardRow(
        val rel: String,
        val title: String,
        val color: String,
        val pinned: Boolean,
        val preview: String,
        val kind: String,
        val labels: List<String>,
        val checklist: List<CheckItem>,
        val snapshot: SafeEdit.Snapshot,
        val body: String,
        val url: String = "",
        val site: String = "",
    )
    data class CheckItem(val text: String, val done: Boolean, val nested: Boolean)
    data class TodoRow(
        val noteRel: String,
        val text: String,
        val done: Boolean,
        val title: String,
        val due: String,
        val listId: String,
        val section: TodoFormat.Section,
        val stepsDone: Int,
        val stepsTotal: Int,
        val lineIndex: Int,
        val snapshot: SafeEdit.Snapshot,
    )
    data class InboxRow(val rel: String, val title: String, val preview: String, val kind: String, val source: String, val why: String = "")
    data class SavedRow(val rel: String, val title: String, val isPdf: Boolean, val uri: Uri?)
    data class ShareDraft(
        val text: String,
        val why: String = "",
        val destination: String = "Inbox",
        val mime: String = "text/plain",
        val streamUri: Uri? = null,
    )
    data class ReaderSession(
        val rel: String,
        val title: String,
        val url: String,
        val body: String,
        val fullText: String,
        val snapshot: SafeEdit.Snapshot,
    )
    data class CardSession(
        val rel: String,
        val title: String,
        val body: String,
        val color: String,
        val pinned: Boolean,
        val labels: List<String>,
        val checklist: List<CheckItem>,
        val fullText: String,
        val snapshot: SafeEdit.Snapshot,
    )

    fun refresh() {
        if (!vault.hasVault()) {
            keepCards = emptyList()
            keepArchived = emptyList()
            todos = emptyList()
            inbox = emptyList()
            saved = emptyList()
            paneError = null
            return
        }
        loading = true
        paneError = null
        viewModelScope.launch {
            try {
                withContext(Dispatchers.IO) {
                    flushQueue()
                    val allCards = vault.listMarkdown("Keep").mapNotNull { f ->
                        val text = vault.readText(f.rel) ?: return@mapNotNull null
                        toCardRow(f.rel, f.name, text)
                    }
                    val active = allCards.filter { !KeepFormat.parseCard(it.snapshot.text).archived }
                        .sortedWith(compareByDescending<CardRow> { it.pinned }.thenBy { it.title })
                    val archived = allCards.filter { KeepFormat.parseCard(it.snapshot.text).archived }
                    val listsText = vault.readText(TodoFormat.LISTS_PATH).orEmpty()
                    val lists = TodoFormat.parseListsNote(listsText)
                    val todayStr = TodoFormat.today()
                    val taskRows = mutableListOf<TodoRow>()
                    val notes = vault.listMarkdown("Todo") + inboxTaskNotes()
                    for (f in notes) {
                        if (f.rel == TodoFormat.LISTS_PATH) continue
                        val text = vault.readText(f.rel) ?: continue
                        val snap = SafeEdit.Snapshot(text)
                        for (t in TodoFormat.listTasks(text)) {
                            if (t.done) continue
                            if (t.indent.isNotEmpty()) continue
                            val parsed = TodoFormat.parseTaskText(t.text)
                            val steps = TodoFormat.stepsProgress(text, t.lineIndex)
                            taskRows += TodoRow(
                                noteRel = f.rel,
                                text = t.text,
                                done = false,
                                title = parsed.title.ifBlank { t.text },
                                due = parsed.due,
                                listId = parsed.list,
                                section = TodoFormat.sectionFor(parsed.due, todayStr),
                                stepsDone = steps?.first ?: 0,
                                stepsTotal = steps?.second ?: 0,
                                lineIndex = t.lineIndex,
                                snapshot = snap,
                            )
                        }
                    }
                    val inboxRows = vault.listMarkdown("Inbox").mapNotNull { f ->
                        val text = vault.readText(f.rel) ?: return@mapNotNull null
                        val item = CaptureFormat.parseCaptureItem(text, f.rel)
                        if (item.status == "archived") return@mapNotNull null
                        InboxRow(f.rel, item.title, item.preview, item.kind, item.source, item.why)
                    }
                    val savedRows = listSaved()
                    withContext(Dispatchers.Main) {
                        keepCards = active
                        keepArchived = archived
                        todoLists = lists
                        if (lists.none { it.id == selectedListId }) {
                            selectedListId = lists.firstOrNull()?.id ?: "st"
                        }
                        todos = taskRows
                        inbox = inboxRows
                        saved = savedRows
                        loading = false
                    }
                }
            } catch (e: Exception) {
                loading = false
                paneError = e.message ?: "Could not read the vault"
            }
        }
    }

    private fun toCardRow(rel: String, name: String, text: String): CardRow {
        val card = KeepFormat.parseCard(text)
        val checklist = checklistItems(card.body)
        val preview = card.body.lines()
            .map { it.trim() }
            .filter { it.isNotEmpty() && !it.startsWith("#") && !it.startsWith("- [") }
            .drop(1)
            .joinToString(" ")
            .take(120)
        val url = card.props["url"].orEmpty().trim().trim('"')
        val site = card.props["site"].orEmpty().trim().trim('"').ifBlank { hostnameOf(url) }
        return CardRow(
            rel = rel,
            title = card.title.ifBlank { name },
            color = card.color,
            pinned = card.pinned,
            preview = preview,
            kind = card.kind,
            labels = card.labels,
            checklist = checklist,
            snapshot = SafeEdit.Snapshot(text),
            body = card.body,
            url = url,
            site = site,
        )
    }

    private fun hostnameOf(url: String): String {
        if (url.isBlank()) return ""
        return runCatching {
            val u = java.net.URI(url)
            (u.host ?: "").removePrefix("www.")
        }.getOrDefault("")
    }

    private fun checklistItems(body: String): List<CheckItem> {
        val out = mutableListOf<CheckItem>()
        val open = Regex("""^(\s*)- \[ \] (.*)$""")
        val closed = Regex("""^(\s*)- \[[xX]\] (.*)$""")
        for (line in body.replace("\r\n", "\n").lines()) {
            open.matchEntire(line)?.let {
                out += CheckItem(it.groupValues[2], false, it.groupValues[1].length >= 2)
            }
            closed.matchEntire(line)?.let {
                out += CheckItem(it.groupValues[2], true, it.groupValues[1].length >= 2)
            }
        }
        return out.take(8)
    }

    private fun inboxTaskNotes(): List<VaultAccess.VaultFile> =
        vault.listMarkdown("Inbox").filter { f ->
            val text = vault.readText(f.rel) ?: return@filter false
            val item = CaptureFormat.parseCaptureItem(text, f.rel)
            item.kind == "task" || item.kind == "list" || TodoFormat.listTasks(text).isNotEmpty()
        }

    private fun listSaved(): List<SavedRow> {
        return vault.listMarkdown("Saved").map {
            val text = vault.readText(it.rel)
            val title = text?.let(SavedFormat::parseTitle) ?: it.name.removeSuffix(".md")
            SavedRow(it.rel, title, false, it.uri)
        }
    }

    fun onVaultPicked(uri: Uri) {
        vault.rememberTree(uri)
        refresh()
    }

    fun openShare(payload: SharePayload) {
        shareDraft = ShareDraft(
            text = payload.text.ifBlank { payload.url },
            mime = payload.mime,
            streamUri = payload.streamUri,
        )
    }

    fun openBubbleAction(action: String, text: String) {
        when (action) {
            "link" -> {
                if (text.isNotEmpty()) {
                    shareDraft = ShareDraft(text = text, destination = "Inbox")
                } else {
                    plusOpen = true
                }
            }
            else -> plusOpen = true
        }
    }

    fun dismissShare() {
        shareDraft = null
    }

    fun saveShare(why: String) {
        val draft = shareDraft ?: return
        viewModelScope.launch {
            val dest = draft.destination
            val ok = withContext(Dispatchers.IO) {
                if (dest.equals("Saved", ignoreCase = true)) {
                    savePageFromLink(draft.text, why)
                } else {
                    createCapture(draft.text, why, draft.streamUri, draft.mime)
                }
            }
            shareDraft = null
            message = when {
                ok && dest.equals("Saved", ignoreCase = true) -> "Saved for offline reading"
                ok -> "Kept in Inbox"
                else -> "Saved offline — will send when the vault is ready"
            }
            refresh()
        }
    }

    fun createFromPlus(kind: String, text: String, why: String = "") {
        plusOpen = false
        viewModelScope.launch {
            val ok = withContext(Dispatchers.IO) {
                when (kind) {
                    "save-page", "saved", "page" -> savePageFromLink(text, why)
                    "list" -> createCapture(text.ifBlank { "- [ ] " }, why, null, "text/plain", preferredKind = "list")
                    "link" -> createCapture(text, why, null, "text/plain", preferredKind = "link")
                    else -> createCapture(text, why, null, "text/plain", preferredKind = kind)
                }
            }
            message = if (ok) "Added" else "Queued offline"
            refresh()
        }
    }

    fun createFromPlusWithUri(kind: String, text: String, uri: Uri?, mime: String, why: String = "") {
        plusOpen = false
        viewModelScope.launch {
            val ok = withContext(Dispatchers.IO) {
                createCapture(text, why, uri, mime, preferredKind = kind)
            }
            message = if (ok) "Added" else "Queued offline"
            refresh()
        }
    }

    fun fetchLinkPreview(url: String) {
        viewModelScope.launch {
            linkPreview = withContext(Dispatchers.IO) {
                val u = CaptureFormat.extractUrl(url.trim()).ifEmpty { url.trim() }
                if (u.isEmpty()) null else LinkPreview.fetch(u) { }
            }
        }
    }

    fun addTodo(title: String, whenText: String, listId: String) {
        viewModelScope.launch {
            val ok = withContext(Dispatchers.IO) {
                val todayStr = TodoFormat.today()
                val due = TodoFormat.parseWhen(whenText, todayStr)
                val line = try {
                    TodoFormat.newTaskLine(title, due, listId)
                } catch (e: IllegalArgumentException) {
                    message = e.message
                    return@withContext false
                }
                val rel = TodoFormat.NEW_TODO_PATH
                val existing = vault.readText(rel)
                if (existing == null) {
                    val body = "---\ntype: todo\n---\n\n$line\n"
                    vault.createNew(rel, body, reason = "add to-do")
                } else {
                    val next = if (existing.endsWith("\n")) existing + line + "\n" else existing + "\n" + line + "\n"
                    vault.writeExisting(rel, next, reason = "add to-do", before = existing)
                }
            }
            if (ok) message = "Added"
            refresh()
        }
    }

    fun openCard(rel: String) {
        openCardRel = rel
        viewModelScope.launch {
            val text = withContext(Dispatchers.IO) { vault.readText(rel) } ?: return@launch
            val card = KeepFormat.parseCard(text)
            cardSession = CardSession(
                rel = rel,
                title = card.title,
                body = card.body,
                color = card.color,
                pinned = card.pinned,
                labels = card.labels,
                checklist = checklistItems(card.body),
                fullText = text,
                snapshot = SafeEdit.Snapshot(text),
            )
        }
    }

    fun closeCard() {
        openCardRel = null
        cardSession = null
        refresh()
    }

    fun saveCard(title: String, body: String) {
        val session = cardSession ?: return
        viewModelScope.launch {
            val result = withContext(Dispatchers.IO) {
                val current = vault.readText(session.rel) ?: return@withContext SafeEdit.Result.ChangedOnOtherDevice
                val applied = SafeEdit.apply(session.snapshot, current) { text ->
                    KeepFormat.withMarkdownBody(text, body.ifBlank { title })
                }
                when (applied) {
                    is SafeEdit.Result.Written -> {
                        if (vault.writeExisting(session.rel, applied.text, reason = "edit card", before = current)) applied
                        else SafeEdit.Result.ChangedOnOtherDevice
                    }
                    else -> applied
                }
            }
            when (result) {
                is SafeEdit.Result.Written -> openCard(session.rel)
                SafeEdit.Result.ChangedOnOtherDevice -> message = "Changed on another device"
                SafeEdit.Result.TransformMissed -> message = "Could not save"
            }
        }
    }

    fun archiveCard(rel: String) {
        viewModelScope.launch {
            withContext(Dispatchers.IO) {
                val current = vault.readText(rel) ?: return@withContext
                val next = Frontmatter.setFields(current, mapOf("archived" to "true"))
                vault.writeExisting(rel, next, reason = "archive card", before = current)
            }
            openCardRel = null
            cardSession = null
            message = "Archived"
            refresh()
        }
    }

    private fun savePageFromLink(text: String, why: String): Boolean {
        val url = CaptureFormat.extractUrl(text.trim()).ifEmpty {
            CaptureFormat.extractUrl(text.lineSequence().map { it.trim() }.firstOrNull { CaptureFormat.extractUrl(it).isNotEmpty() }.orEmpty())
        }
        if (url.isEmpty()) {
            return createCapture(text, why, null, "text/plain", preferredKind = "link")
        }
        val html = ArticleFetcher.fetchHtml(url)
        val article = if (html != null) ArticleExtract.fromHtml(html, url) else null
        val now = OffsetDateTime.now()
        val title = article?.title.orEmpty().ifBlank { url }
        val body = when {
            article != null && !article.thin -> article.markdown
            article != null -> article.markdown + "\n\n(Short extract — open the original if needed.)\n"
            else -> "Saved link (could not fetch the page offline).\n\n$url\n"
        }
        val (rel, note) = SavedFormat.savedPageNote(
            title = title,
            body = if (why.isNotBlank()) "$body\n\n> why: $why\n" else body,
            url = url,
            site = article?.site.orEmpty(),
            deviceTag = vault.deviceTag,
            now = now,
        )
        if (!vault.hasVault()) {
            queue.enqueue(rel, note)
            return false
        }
        if (vault.createNew(rel, note, reason = "save page")) {
            flushQueue()
            return true
        }
        queue.enqueue(rel, note)
        return false
    }

    private fun createCapture(
        text: String,
        why: String,
        stream: Uri?,
        mime: String,
        preferredKind: String? = null,
    ): Boolean {
        val kind = preferredKind ?: when {
            mime.startsWith("image/") || stream != null && mime.startsWith("image/") -> "photo"
            CaptureFormat.extractUrl(text).isNotEmpty() || CaptureFormat.guessKind(text) == "link" -> "link"
            CaptureFormat.guessKind(text) == "list" -> "list"
            mime.startsWith("audio/") -> "voice"
            stream != null -> "file"
            else -> "note"
        }
        val url = CaptureFormat.extractUrl(text)
        val preview = if (kind == "link" && url.isNotEmpty()) {
            LinkPreview.fetch(url) { }?.let {
                mapOf("title" to it.title, "description" to it.description, "site" to it.site)
            }.orEmpty()
        } else emptyMap()
        val body = CaptureFormat.addBody(text.ifBlank { url.ifBlank { "shared file" } }, why, kind)
        val now = OffsetDateTime.now()
        val note = CaptureFormat.captureNoteText(
            body = body,
            source = "satchel",
            kind = kind,
            url = url,
            why = why,
            preview = preview,
            now = now,
        )
        val rel = CaptureFormat.captureRelPath(body.ifBlank { url }, vault.deviceTag, now)
        if (!vault.hasVault()) {
            queue.enqueue(rel, note)
            return false
        }
        if (vault.createNew(rel, note, reason = "capture $kind")) {
            flushQueue()
            return true
        }
        queue.enqueue(rel, note)
        return false
    }

    private fun flushQueue() {
        if (!vault.hasVault()) return
        queue.flush { item ->
            if (vault.uriFor(item.relPath) != null) {
                true
            } else vault.createNew(item.relPath, item.body, reason = "offline queue flush")
        }
    }

    fun openReader(row: SavedRow) {
        viewModelScope.launch {
            val text = withContext(Dispatchers.IO) { vault.readText(row.rel) } ?: return@launch
            val (_, body) = Frontmatter.split(text)
            reader = ReaderSession(
                rel = row.rel,
                title = SavedFormat.parseTitle(text),
                url = SavedFormat.parseUrl(text),
                body = body.trim(),
                fullText = text,
                snapshot = SafeEdit.Snapshot(text),
            )
        }
    }

    fun closeReader() {
        reader = null
        refresh()
    }

    fun readerHighlight(selection: String) {
        val session = reader ?: return
        editReader(session, "reader highlight") { SavedFormat.highlight(it, selection) }
    }

    fun readerNote(note: String) {
        val session = reader ?: return
        editReader(session, "reader note") { SavedFormat.appendNote(it, note, CaptureFormat.localCreatedIso()) }
    }

    fun readerDone() {
        val session = reader ?: return
        editReader(session, "reader done") { SavedFormat.markDone(it) }
    }

    fun readerArchive() {
        val session = reader ?: return
        viewModelScope.launch {
            withContext(Dispatchers.IO) { vault.archiveSaved(session.rel) }
            reader = null
            message = "Archived"
            refresh()
        }
    }

    private fun editReader(session: ReaderSession, reason: String, transform: (String) -> String?) {
        viewModelScope.launch {
            val result = withContext(Dispatchers.IO) {
                val current = vault.readText(session.rel) ?: return@withContext SafeEdit.Result.ChangedOnOtherDevice
                val applied = SafeEdit.apply(session.snapshot, current, transform)
                when (applied) {
                    is SafeEdit.Result.Written -> {
                        if (vault.writeExisting(session.rel, applied.text, reason = reason, before = current)) applied
                        else SafeEdit.Result.ChangedOnOtherDevice
                    }
                    else -> applied
                }
            }
            when (result) {
                is SafeEdit.Result.Written -> {
                    val (_, body) = Frontmatter.split(result.text)
                    reader = session.copy(
                        body = body.trim(),
                        fullText = result.text,
                        snapshot = SafeEdit.Snapshot(result.text),
                        title = SavedFormat.parseTitle(result.text),
                    )
                }
                SafeEdit.Result.ChangedOnOtherDevice -> message = "Changed on another device"
                SafeEdit.Result.TransformMissed -> message = "Could not apply that edit"
            }
        }
    }

    fun tickTodo(row: TodoRow) {
        viewModelScope.launch {
            val result = withContext(Dispatchers.IO) {
                val current = vault.readText(row.noteRel) ?: return@withContext SafeEdit.Result.ChangedOnOtherDevice
                val applied = SafeEdit.apply(row.snapshot, current) { text ->
                    TodoFormat.tickByText(text, row.text)
                }
                when (applied) {
                    is SafeEdit.Result.Written -> {
                        if (vault.writeExisting(row.noteRel, applied.text, reason = "tick to-do", before = current)) applied
                        else SafeEdit.Result.ChangedOnOtherDevice
                    }
                    else -> applied
                }
            }
            message = when (result) {
                is SafeEdit.Result.Written -> "Ticked"
                SafeEdit.Result.ChangedOnOtherDevice -> "Changed on another device"
                SafeEdit.Result.TransformMissed -> "Could not find that to-do"
            }
            refresh()
        }
    }

    fun tickChecklist(card: CardRow, itemText: String) {
        val wantDone = card.checklist.find { it.text == itemText.trim() }?.done?.not() ?: true
        viewModelScope.launch {
            val result = withContext(Dispatchers.IO) {
                val current = vault.readText(card.rel) ?: return@withContext SafeEdit.Result.ChangedOnOtherDevice
                val applied = SafeEdit.apply(card.snapshot, current) {
                    KeepFormat.tickChecklistItem(it, itemText, done = wantDone)
                }
                when (applied) {
                    is SafeEdit.Result.Written -> {
                        if (vault.writeExisting(card.rel, applied.text, reason = "tick checklist", before = current)) applied
                        else SafeEdit.Result.ChangedOnOtherDevice
                    }
                    else -> applied
                }
            }
            if (result is SafeEdit.Result.ChangedOnOtherDevice) message = "Changed on another device"
            refresh()
            cardSession?.let { if (it.rel == card.rel) openCard(card.rel) }
        }
    }

    fun addChecklistItem(itemText: String) {
        val session = cardSession ?: return
        val item = itemText.trim()
        if (item.isEmpty()) return
        viewModelScope.launch {
            val result = withContext(Dispatchers.IO) {
                val current = vault.readText(session.rel) ?: return@withContext SafeEdit.Result.ChangedOnOtherDevice
                val applied = SafeEdit.apply(session.snapshot, current) {
                    KeepFormat.appendChecklistItem(it, item)
                }
                when (applied) {
                    is SafeEdit.Result.Written -> {
                        if (vault.writeExisting(session.rel, applied.text, reason = "add checklist item", before = current)) applied
                        else SafeEdit.Result.ChangedOnOtherDevice
                    }
                    else -> applied
                }
            }
            when (result) {
                is SafeEdit.Result.Written -> openCard(session.rel)
                SafeEdit.Result.ChangedOnOtherDevice -> message = "Changed on another device"
                SafeEdit.Result.TransformMissed -> message = "Could not add item"
            }
        }
    }

    fun todoStarKey(row: TodoRow): String = todoStars.starKey(row.noteRel, row.title)

    fun isTodoStarred(row: TodoRow): Boolean = todoStars.isStarred(todoStarKey(row))

    fun toggleTodoStar(row: TodoRow) {
        val result = todoStars.toggle(todoStarKey(row))
        starsRevision++
        if (result.full) message = "Top 3 already full for today"
    }

    fun setCardColor(row: CardRow, color: String) {
        editCard(row, "card color") { KeepFormat.withColor(it, color) }
    }

    fun setCardPinned(row: CardRow, pinned: Boolean) {
        editCard(row, "pin card") { KeepFormat.withPinned(it, pinned) }
    }

    fun setSessionColor(color: String) {
        val session = cardSession ?: return
        editCard(
            CardRow(session.rel, session.title, session.color, session.pinned, "", "note", session.labels, session.checklist, session.snapshot, session.body),
            "card color",
        ) { KeepFormat.withColor(it, color) }
        openCard(session.rel)
    }

    fun setSessionPinned(pinned: Boolean) {
        val session = cardSession ?: return
        editCard(
            CardRow(session.rel, session.title, session.color, session.pinned, "", "note", session.labels, session.checklist, session.snapshot, session.body),
            "pin card",
        ) { KeepFormat.withPinned(it, pinned) }
        openCard(session.rel)
    }

    private fun editCard(row: CardRow, reason: String, transform: (String) -> String?) {
        viewModelScope.launch {
            val result = withContext(Dispatchers.IO) {
                val current = vault.readText(row.rel) ?: return@withContext SafeEdit.Result.ChangedOnOtherDevice
                val applied = SafeEdit.apply(row.snapshot, current, transform)
                when (applied) {
                    is SafeEdit.Result.Written -> {
                        if (vault.writeExisting(row.rel, applied.text, reason = reason, before = current)) applied
                        else SafeEdit.Result.ChangedOnOtherDevice
                    }
                    else -> applied
                }
            }
            when (result) {
                is SafeEdit.Result.Written -> {
                    cardSession?.takeIf { it.rel == row.rel }?.let { s ->
                        val card = KeepFormat.parseCard(result.text)
                        cardSession = s.copy(
                            title = card.title,
                            body = card.body,
                            color = card.color,
                            pinned = card.pinned,
                            labels = card.labels,
                            checklist = checklistItems(card.body),
                            fullText = result.text,
                            snapshot = SafeEdit.Snapshot(result.text),
                        )
                    }
                }
                SafeEdit.Result.ChangedOnOtherDevice -> message = "Changed on another device"
                SafeEdit.Result.TransformMissed -> message = "Could not apply that edit"
            }
            refresh()
        }
    }

    fun keepInbox(row: InboxRow) {
        viewModelScope.launch {
            withContext(Dispatchers.IO) {
                val text = vault.readText(row.rel) ?: return@withContext
                val ranks = vault.listMarkdown("Keep").mapNotNull { vault.readText(it.rel)?.let { t -> KeepFormat.parseCard(t).rank } }
                val rank = nextRank(ranks)
                val now = CaptureFormat.localCreatedIso()
                val card = KeepFormat.keepCardFromCapture(text, rank, now)
                val name = row.rel.substringAfterLast('/')
                val dest = "Keep/$name"
                if (vault.createNew(dest, card, reason = "keep it")) {
                    vault.delete(row.rel, reason = "keep it move")
                }
            }
            refresh()
        }
    }

    fun throwInbox(row: InboxRow) {
        viewModelScope.launch {
            withContext(Dispatchers.IO) { vault.quarantine(row.rel) }
            refresh()
        }
    }

    fun pairCloud(recoveryOrPayload: String, url: String, token: String) {
        viewModelScope.launch {
            val err = withContext(Dispatchers.IO) {
                runCatching {
                    if (recoveryOrPayload.contains('\n') || recoveryOrPayload.startsWith("kula-cloud", ignoreCase = true)) {
                        cloud.pairFromPayload(recoveryOrPayload)
                    } else {
                        cloud.pairFromRecovery(recoveryOrPayload.trim())
                    }
                    if (url.isNotBlank()) cloud.connectorUrl = url
                    if (token.isNotBlank()) cloud.connectorToken = token
                    backupPrefs.lastStatus = if (cloud.isPaired) "Paired — waiting for Wi‑Fi and charging" else "Online copy not set up"
                    BackupWorker.schedule(getApplication())
                    null
                }.exceptionOrNull()?.message
            }
            message = err ?: "Phone paired to online copy"
        }
    }

    fun backupNow() {
        BackupWorker.runNow(getApplication(), force = true)
        message = "Backup started"
    }

    fun refreshStorage() {
        viewModelScope.launch {
            storageBreakdown = withContext(Dispatchers.IO) {
                PhoneStorage.measure(getApplication(), cloud, vault)
            }
        }
    }

    fun prepareFreeUp() {
        viewModelScope.launch {
            freeUpCandidates = withContext(Dispatchers.IO) {
                val ids = PhoneStorage.onlineIds(cloud)
                FreeUpPolicy.filter(PhoneStorage.localVaultCandidates(getApplication(), vault), ids)
            }
        }
    }

    fun confirmFreeUp() {
        val list = freeUpCandidates
        viewModelScope.launch {
            withContext(Dispatchers.IO) {
                for (c in list) vault.delete(c.rel, reason = "free up local copy")
            }
            freeUpCandidates = emptyList()
            message = "Freed ${list.size} local copies already online"
            refreshStorage()
            refresh()
        }
    }

    fun todoSummary(): Triple<Int, Int, Int> {
        val overdue = todos.count { it.section == TodoFormat.Section.Overdue }
        val today = todos.count { it.section == TodoFormat.Section.Today }
        val week = todos.count { it.section == TodoFormat.Section.Soon || it.section == TodoFormat.Section.Today }
        return Triple(overdue, today, week)
    }

    private fun nextRank(existing: List<String>): String {
        if (existing.isEmpty()) return "a0"
        val last = existing.filter { it.isNotEmpty() }.maxOrNull() ?: "a0"
        return last + "0"
    }
}
