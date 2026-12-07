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
import com.rohanw.kulasatchel.cloud.LivePairing
import com.rohanw.kulasatchel.cloud.LiveRoomProbe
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
import com.rohanw.kulasatchel.remind.RemindAlarms
import com.rohanw.kulasatchel.vault.RankFormat
import com.rohanw.kulasatchel.vault.TodoStarsFormat
import com.rohanw.kulasatchel.vault.TodoStarsPrefs
import com.rohanw.kulasatchel.vault.VaultAccess
import com.rohanw.kulasatchel.vault.WallStyleFormat
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.time.OffsetDateTime
import java.util.Locale
import java.util.UUID

enum class SatchelTab { Keep, Todo, Inbox, Read }

/** Counts shown on the setup screen after the vault folder is picked. */
data class VaultCheck(val keep: Int, val todo: Int, val inbox: Int, val saved: Int)

class SatchelViewModel(app: Application) : AndroidViewModel(app) {
    val vault = VaultAccess(app)
    val cloud = CloudPairing(app)
    val live = LivePairing(app)
    val backupPrefs = BackupPrefs(app)
    val bubblePrefs = BubblePrefs(app)
    val setup = com.rohanw.kulasatchel.vault.SetupPrefs(app)
    val todoStars = TodoStarsPrefs(app)
    val clipboardStore = com.rohanw.kulasatchel.clipboard.ClipboardHistoryStore(app)
    private val queue = OfflineQueue(File(app.filesDir, "outbox"))

    fun syncClipboardToVault() {
        viewModelScope.launch(Dispatchers.IO) {
            com.rohanw.kulasatchel.clipboard.ClipboardVaultSync.push(vault, clipboardStore)
        }
    }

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
    /** First run (no vault and setup never finished) opens the setup screen. Existing installs skip it. */
    var setupOpen by mutableStateOf(!setup.done && !vault.hasVault())
    var vaultCheck by mutableStateOf<VaultCheck?>(null)
    /** Bumps when the vault folder changes so screens that read vault.hasVault() recompose. */
    var vaultTick by mutableStateOf(0)
    /** Bumps after a pairing so screens that read cloud.isPaired / live.isPaired recompose. */
    var pairTick by mutableStateOf(0)
    var pairPasteOpen by mutableStateOf(false)
    var backupOpen by mutableStateOf(false)
    var storageOpen by mutableStateOf(false)
    var reader by mutableStateOf<ReaderSession?>(null)
    /** When set, CardScreen is shown (board 2). See openCard / closeCard. */
    var openCardRel by mutableStateOf<String?>(null)
    var cardSession by mutableStateOf<CardSession?>(null)
    var storageBreakdown by mutableStateOf<StorageBreakdown?>(null)
    var freeUpCandidates by mutableStateOf<List<FreeUpPolicy.Candidate>>(emptyList())
    var showArchive by mutableStateOf(false)
    /** Revision bump so Compose recomposes when Top-3 stars change. */
    var starsRevision by mutableStateOf(0)
    /** In-memory star keys for today (vault-backed when possible). */
    var starKeys by mutableStateOf<List<String>>(emptyList())
    /** Backup progress tick so the sheet can recompose while WorkManager runs. */
    var backupProgressTick by mutableStateOf(0)
    var arrangeMode by mutableStateOf(false)
    var wallStyle by mutableStateOf(WallStyleFormat.Style())
    var styleSheetOpen by mutableStateOf(false)
    var liveSession by mutableStateOf<LiveSession?>(null)
    var liveStatus by mutableStateOf("")
    var livePeer by mutableStateOf("")
    var livePairOpen by mutableStateOf(false)

    data class LiveSession(
        val rel: String,
        val fileId: String,
        val kind: String,
        val seedText: String,
        val seedInk: String,
        val workspaceId: String,
        val keyB64: String,
        val relayUrl: String,
        val relayToken: String = "",
        val relayWsUrl: String = "",
        val deviceLabel: String,
    )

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
        val image: String = "",
        val file: String = "",
        val audio: String = "",
        val mime: String = "",
        val sizeLabel: String = "",
        val duration: String = "",
        val remind: String = "",
        val remindAt: String = "",
        val rank: String = "",
        val linkedPath: String = "",
        val attachments: List<KeepFormat.Attachment> = emptyList(),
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
        val remind: String = "",
        val attachments: List<KeepFormat.Attachment> = emptyList(),
        val linkedPath: String = "",
        val kind: String = "note",
        val image: String = "",
        val url: String = "",
        val site: String = "",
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
                        .sortedWith(
                            compareByDescending<CardRow> { it.pinned }
                                .thenBy { it.rank.isEmpty() } // unranked first (new Keep style)
                                .thenComparator { a, b -> RankFormat.compare(a.rank, b.rank) }
                                .thenByDescending { it.title },
                        )
                    val archived = allCards.filter { KeepFormat.parseCard(it.snapshot.text).archived }
                    val wallText = vault.readText(WallStyleFormat.PATH).orEmpty()
                    val style = WallStyleFormat.parse(wallText)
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
                    val starsText = vault.readText(TodoStarsFormat.PATH).orEmpty()
                    val todayStrStars = TodoFormat.today()
                    val vaultStars = TodoStarsFormat.parse(starsText, todayStrStars).keys
                    // Migrate phone-local prefs once into the vault file when vault has none yet.
                    val localStars = todoStars.keysForToday(todayStrStars)
                    val mergedStars = when {
                        vaultStars.isNotEmpty() -> vaultStars
                        localStars.isNotEmpty() -> {
                            val body = TodoStarsFormat.serialize(todayStrStars, localStars)
                            if (vault.uriFor(TodoStarsFormat.PATH) == null) {
                                vault.createNew(TodoStarsFormat.PATH, body, reason = "migrate stars")
                            } else {
                                vault.writeExisting(TodoStarsFormat.PATH, body, reason = "migrate stars")
                            }
                            localStars
                        }
                        else -> emptyList()
                    }
                    withContext(Dispatchers.Main) {
                        keepCards = active
                        keepArchived = archived
                        wallStyle = style
                        todoLists = lists
                        if (lists.none { it.id == selectedListId }) {
                            selectedListId = lists.firstOrNull()?.id ?: "st"
                        }
                        todos = taskRows
                        inbox = inboxRows
                        saved = savedRows
                        starKeys = mergedStars
                        loading = false
                        rescheduleReminders(active)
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
        val image = card.props["image"].orEmpty().trim().trim('"')
        val file = card.props["file"].orEmpty().trim().trim('"')
        val audio = card.props["audio"].orEmpty().trim().trim('"')
        val mime = card.props["mime"].orEmpty().trim().trim('"')
        val sizeLabel = card.props["size"].orEmpty().trim().trim('"')
        val duration = card.props["duration"].orEmpty().trim().trim('"')
        val remind = card.props["remind"].orEmpty().trim().trim('"')
        val remindAt = card.props["remind_at"].orEmpty().trim().trim('"')
        val linkedPath = KeepFormat.linkedPathOf(card)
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
            image = image,
            file = file,
            audio = audio,
            mime = mime,
            sizeLabel = sizeLabel,
            duration = duration,
            remind = remind,
            remindAt = remindAt,
            rank = card.rank,
            linkedPath = linkedPath,
            attachments = KeepFormat.attachmentsOf(text),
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
        vaultTick++
        vaultCheck = null
        refresh()
        if (setupOpen) checkVault()
    }

    /** Counts what is in the picked folder so setup can say "found 42 cards" (or "nothing yet"). */
    fun checkVault() {
        if (!vault.hasVault()) return
        viewModelScope.launch {
            vaultCheck = withContext(Dispatchers.IO) {
                VaultCheck(
                    keep = vault.listMarkdown("Keep").size,
                    todo = vault.listMarkdown("Todo").size,
                    inbox = vault.listMarkdown("Inbox").size,
                    saved = vault.listMarkdown("Saved").size,
                )
            }
        }
    }

    fun finishSetup() {
        setup.done = true
        setupOpen = false
        refresh()
    }

    fun openSetup() {
        vaultCheck = null
        settingsOpen = false
        setupOpen = true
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

    /** New Keep card on the wall, then open it (Enter / tap Take a note). */
    fun createKeepNoteAndOpen(body: String = "") {
        viewModelScope.launch {
            val rel = withContext(Dispatchers.IO) {
                if (!vault.hasVault()) return@withContext null
                val ranks = vault.listMarkdown("Keep").mapNotNull { vault.readText(it.rel)?.let { t -> KeepFormat.parseCard(t).rank } }
                val rank = nextRank(ranks)
                val now = OffsetDateTime.now()
                val stamp = CaptureFormat.captureStamp(now)
                val slug = CaptureFormat.captureSlug(body.ifBlank { "note" }, 24)
                var name = "$stamp-$slug"
                var n = 2
                while (vault.readText("Keep/$name.md") != null) {
                    name = "$stamp-$slug-$n"
                    n++
                }
                val relPath = "Keep/$name.md"
                val text = KeepFormat.newCardText(
                    kind = "note",
                    body = body,
                    rank = rank,
                    created = CaptureFormat.localCreatedIso(now),
                )
                if (vault.createNew(relPath, text, reason = "new keep note")) relPath else null
            }
            if (rel == null) {
                message = "Could not make a note"
                return@launch
            }
            refresh()
            openCard(rel)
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
                remind = card.props["remind"].orEmpty().trim().trim('"'),
                attachments = KeepFormat.attachmentsOf(text),
                linkedPath = KeepFormat.linkedPathOf(card),
                kind = card.kind,
                image = card.props["image"].orEmpty().trim().trim('"'),
                url = card.props["url"].orEmpty().trim().trim('"'),
                site = card.props["site"].orEmpty().trim().trim('"').ifBlank {
                    hostnameOf(card.props["url"].orEmpty().trim().trim('"'))
                },
            )
            // Auto-join when laptop is already Live (WS peers > 0). Ydoc alone is not enough —
            // leftover snapshots must not force Live.
            if (live.isPaired && live.relayUrl.isNotBlank()) {
                val fileId = UUID.nameUUIDFromBytes(rel.toByteArray()).toString()
                val peers = withContext(Dispatchers.IO) {
                    LiveRoomProbe.peerCount(liveWsUrl(fileId))
                }
                if (peers > 0) {
                    liveSession = buildLiveSession(rel, "note", text, "[]")
                    liveStatus = "catching-up"
                    cardSession = null
                    openCardRel = null
                    message = "Joining live with laptop…"
                }
            }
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
        saveVideo: Boolean = false,
    ): Boolean {
        val kind = preferredKind ?: when {
            mime.startsWith("image/") || (stream != null && mime.startsWith("image/")) -> "photo"
            mime.startsWith("video/") && !saveVideo ->
                if (CaptureFormat.extractUrl(text).isNotEmpty()) "link" else "note"
            CaptureFormat.extractUrl(text).isNotEmpty() || CaptureFormat.guessKind(text) == "link" -> "link"
            CaptureFormat.guessKind(text) == "list" -> "list"
            mime.startsWith("audio/") -> "voice"
            stream != null -> "file"
            else -> "note"
        }
        val url = CaptureFormat.extractUrl(text)
        val previewMap = mutableMapOf<String, String>()
        if (kind == "link" && url.isNotEmpty()) {
            LinkPreview.fetch(url) { }?.let {
                if (it.title.isNotBlank()) previewMap["title"] = it.title
                if (it.description.isNotBlank()) previewMap["description"] = it.description
                if (it.site.isNotBlank()) previewMap["site"] = it.site
                if (it.imageUrl.isNotBlank()) previewMap["imageUrl"] = it.imageUrl
            }
        }
        val body = CaptureFormat.addBody(text.ifBlank { url.ifBlank { "shared file" } }, why, kind)
        val now = OffsetDateTime.now()
        val rel = CaptureFormat.captureRelPath(body.ifBlank { url }, vault.deviceTag, now)
        val attachId = CaptureFormat.captureSlug(body.ifBlank { url }).ifBlank { "cap" } + "-" +
            UUID.randomUUID().toString().take(8)
        val extraFields = mutableMapOf<String, String>()
        var pendingAttName: String? = null
        var pendingAttBytes: ByteArray? = null

        fun storeAttachment(bytes: ByteArray, fileName: String, field: String): String? {
            val attRel = "Inbox/_attachments/$attachId/$fileName"
            extraFields[field] = CaptureFormat.yamlValue(attRel)
            if (!vault.hasVault()) {
                pendingAttName = fileName
                pendingAttBytes = bytes
                return attRel
            }
            return if (vault.writeBytes(attRel, bytes)) attRel else null
        }

        if (stream != null && (kind == "photo" || kind == "voice" || kind == "file" || (mime.startsWith("video/") && saveVideo))) {
            val bytes = runCatching {
                getApplication<Application>().contentResolver.openInputStream(stream)?.use { it.readBytes() }
            }.getOrNull()
            if (bytes != null) {
                val ext = extensionFor(mime, stream)
                val field = when (kind) {
                    "photo" -> "image"
                    "voice" -> "audio"
                    else -> "file"
                }
                storeAttachment(bytes, "$field$ext", field)
                if (mime.isNotBlank()) extraFields["mime"] = CaptureFormat.yamlValue(mime)
                if (bytes.isNotEmpty()) extraFields["size"] = CaptureFormat.yamlValue(formatSize(bytes.size.toLong()))
            }
        }

        previewMap.remove("imageUrl")?.let { imageUrl ->
            val imgBytes = LinkPreview.downloadBytes(imageUrl) { }
            if (imgBytes != null) {
                val ext = when {
                    imageUrl.contains(".png", true) -> ".png"
                    imageUrl.contains(".webp", true) -> ".webp"
                    else -> ".jpg"
                }
                storeAttachment(imgBytes, "preview$ext", "image")
            }
        }

        var note = CaptureFormat.captureNoteText(
            body = body,
            source = "satchel",
            kind = kind,
            url = url,
            why = why,
            preview = previewMap.filterKeys { it != "imageUrl" },
            now = now,
        )
        if (extraFields.isNotEmpty()) {
            note = Frontmatter.setFields(note, extraFields)
        }
        if (!vault.hasVault()) {
            queue.enqueue(rel, note, pendingAttName, pendingAttBytes)
            return false
        }
        if (vault.createNew(rel, note, reason = "capture $kind")) {
            flushQueue()
            return true
        }
        queue.enqueue(rel, note, pendingAttName, pendingAttBytes)
        return false
    }

    private fun extensionFor(mime: String, uri: Uri): String {
        val fromMime = when {
            mime.startsWith("image/jpeg") || mime == "image/jpg" -> ".jpg"
            mime.startsWith("image/png") -> ".png"
            mime.startsWith("image/webp") -> ".webp"
            mime.startsWith("audio/mp4") || mime.startsWith("audio/m4a") -> ".m4a"
            mime.startsWith("audio/mpeg") -> ".mp3"
            mime.startsWith("audio/") -> ".m4a"
            mime.startsWith("video/") -> ".mp4"
            mime == "application/pdf" -> ".pdf"
            else -> ""
        }
        if (fromMime.isNotEmpty()) return fromMime
        val name = uri.lastPathSegment.orEmpty()
        val dot = name.lastIndexOf('.')
        return if (dot >= 0) name.substring(dot).lowercase(Locale.ROOT) else ".bin"
    }

    private fun formatSize(n: Long): String = when {
        n < 1024 -> "$n B"
        n < 1024 * 1024 -> "${n / 1024} KB"
        else -> String.format(Locale.US, "%.1f MB", n / (1024.0 * 1024.0))
    }

    private fun flushQueue() {
        if (!vault.hasVault()) return
        queue.flush { item ->
            if (vault.uriFor(item.relPath) != null) {
                true
            } else {
                val created = vault.createNew(item.relPath, item.body, reason = "offline queue flush")
                val attachment = item.attachmentBytes
                if (created && attachment != null && item.attachmentName != null) {
                    val (fm, _) = Frontmatter.split(item.body)
                    val attRel = fm["image"] ?: fm["audio"] ?: fm["file"]
                    if (!attRel.isNullOrBlank()) {
                        vault.writeBytes(attRel.trim().trim('"'), attachment)
                    }
                }
                created
            }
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

    fun isTodoStarred(row: TodoRow): Boolean = todoStarKey(row) in starKeys

    fun toggleTodoStar(row: TodoRow) {
        viewModelScope.launch {
            val key = todoStarKey(row)
            val todayStr = TodoFormat.today()
            val result = withContext(Dispatchers.IO) {
                val existing = vault.readText(TodoStarsFormat.PATH).orEmpty()
                val toggled = TodoStarsFormat.toggle(existing, key, todayStr)
                if (toggled.full) return@withContext toggled
                if (vault.uriFor(TodoStarsFormat.PATH) == null) {
                    vault.createNew(TodoStarsFormat.PATH, toggled.text, reason = "star to-do")
                } else {
                    vault.writeExisting(TodoStarsFormat.PATH, toggled.text, reason = "star to-do", before = existing)
                }
                // Mirror into local prefs so offline UI stays consistent if vault write lags.
                todoStars.toggle(key, todayStr)
                toggled
            }
            starKeys = result.keys
            starsRevision++
            if (result.full) message = "Top 3 already full for today"
        }
    }

    fun setCardRemind(remind: String, remindAtIso: String = "") {
        val session = cardSession ?: return
        val app = getApplication<Application>()
        editCard(
            CardRow(
                session.rel, session.title, session.color, session.pinned, "", session.kind,
                session.labels, session.checklist, session.snapshot, session.body,
            ),
            "set reminder",
        ) { KeepFormat.withRemind(it, remind, remindAtIso) }
        if (remind.isBlank() || remindAtIso.isBlank()) {
            RemindAlarms.cancel(app, session.rel)
        } else {
            RemindAlarms.schedule(app, session.rel, session.title, remindAtIso, remind)
            message = "Reminder set — will notify on this phone"
        }
        openCard(session.rel)
    }

    fun saveWallStyle(style: WallStyleFormat.Style, quiet: Boolean = false) {
        viewModelScope.launch {
            withContext(Dispatchers.IO) {
                val prev = vault.readText(WallStyleFormat.PATH).orEmpty()
                val next = WallStyleFormat.serialize(prev, style)
                if (vault.uriFor(WallStyleFormat.PATH) == null) {
                    vault.createNew(WallStyleFormat.PATH, next, reason = "wall style")
                } else {
                    vault.writeExisting(WallStyleFormat.PATH, next, reason = "wall style", before = prev)
                }
            }
            wallStyle = style
            styleSheetOpen = false
            if (!quiet) message = "Wall style saved"
        }
    }

    fun setWallBackground(background: String) {
        if (background !in WallStyleFormat.BACKGROUNDS) return
        if (wallStyle.background == background) return
        saveWallStyle(wallStyle.copy(background = background), quiet = true)
    }

    fun nudgeWallSize(dir: Int) {
        val i = WallStyleFormat.SIZES.indexOf(wallStyle.size).let { if (it < 0) 1 else it }
        val next = WallStyleFormat.SIZES.getOrNull((i + dir).coerceIn(0, WallStyleFormat.SIZES.lastIndex)) ?: return
        if (next == wallStyle.size) return
        saveWallStyle(wallStyle.copy(size = next), quiet = true)
        message = when (next) {
            "compact" -> "Smaller cards"
            "large" -> "Larger cards"
            else -> "Medium cards"
        }
    }

    fun setSessionLabels(labels: List<String>) {
        val session = cardSession ?: return
        editCard(
            CardRow(session.rel, session.title, session.color, session.pinned, "", session.kind, session.labels, session.checklist, session.snapshot, session.body),
            "card labels",
        ) { KeepFormat.withLabels(it, labels) }
        openCard(session.rel)
    }

    fun convertSessionToChecklist() {
        val session = cardSession ?: return
        editCard(
            CardRow(session.rel, session.title, session.color, session.pinned, "", session.kind, session.labels, session.checklist, session.snapshot, session.body),
            "make checklist",
        ) { KeepFormat.asChecklist(it) }
        openCard(session.rel)
        message = "Checklist ready"
    }

    fun setSessionLink(url: String) {
        val session = cardSession ?: return
        val clean = url.trim()
        if (clean.isEmpty()) return
        editCard(
            CardRow(session.rel, session.title, session.color, session.pinned, "", session.kind, session.labels, session.checklist, session.snapshot, session.body),
            "add link",
        ) {
            Frontmatter.setFields(
                KeepFormat.withKind(it, "link"),
                mapOf(
                    "url" to CaptureFormat.yamlValue(clean),
                    "site" to CaptureFormat.yamlValue(hostnameOf(clean)),
                ),
            )
        }
        openCard(session.rel)
        message = "Link added"
    }

    /** Move card one slot in the active Keep list (arrange mode). Writes only that card's rank. */
    fun moveCard(rel: String, direction: Int) {
        val list = keepCards.toMutableList()
        val i = list.indexOfFirst { it.rel == rel }
        if (i < 0) return
        val j = i + direction
        if (j !in list.indices) return
        val moved = list.removeAt(i)
        list.add(j, moved)
        val prevRank = list.getOrNull(j - 1)?.rank?.takeIf { it.isNotEmpty() }
        val nextRank = list.getOrNull(j + 1)?.rank?.takeIf { it.isNotEmpty() }
        val newRank = RankFormat.rankBetween(prevRank, nextRank)
        viewModelScope.launch {
            withContext(Dispatchers.IO) {
                val current = vault.readText(rel) ?: return@withContext
                val next = KeepFormat.withRank(current, newRank)
                vault.writeExisting(rel, next, reason = "arrange card", before = current)
            }
            refresh()
        }
    }

    private fun rescheduleReminders(cards: List<CardRow>) {
        val app = getApplication<Application>()
        val prefs = app.getSharedPreferences("satchel_remind", android.content.Context.MODE_PRIVATE)
        val need = prefs.getBoolean("reschedule_needed", true)
        if (!need && cards.none { it.remindAt.isNotBlank() }) return
        for (c in cards) {
            if (c.remindAt.isBlank()) continue
            RemindAlarms.schedule(app, c.rel, c.title, c.remindAt, c.remind)
        }
        prefs.edit().putBoolean("reschedule_needed", false).apply()
    }

    fun attachToCard(uri: Uri, mime: String) {
        val session = cardSession ?: return
        viewModelScope.launch {
            val ok = withContext(Dispatchers.IO) {
                val bytes = getApplication<Application>().contentResolver.openInputStream(uri)?.use { it.readBytes() }
                    ?: return@withContext false
                val id = UUID.randomUUID().toString().take(8)
                val ext = extensionFor(mime, uri)
                val field = when {
                    mime.startsWith("image/") -> "image"
                    mime.startsWith("audio/") -> "audio"
                    else -> "file"
                }
                val attRel = "Keep/_attachments/$id/$field$ext"
                if (!vault.writeBytes(attRel, bytes)) return@withContext false
                val current = vault.readText(session.rel) ?: return@withContext false
                val fields = mutableMapOf(field to CaptureFormat.yamlValue(attRel))
                if (mime.isNotBlank()) fields["mime"] = CaptureFormat.yamlValue(mime)
                fields["size"] = CaptureFormat.yamlValue(formatSize(bytes.size.toLong()))
                val next = Frontmatter.setFields(current, fields)
                vault.writeExisting(session.rel, next, reason = "attach file", before = current)
            }
            if (ok) openCard(session.rel) else message = "Could not attach"
        }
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

    /**
     * One scan (or paste) from the laptop: online copy and/or live editing, whichever the code carries.
     * Parsing lives in the format module (PairingScan, tested on the JVM); this only applies the parts.
     */
    fun pairFromScan(raw: String) {
        when (val r = com.rohanw.kulasatchel.cloud.PairingScan.parse(raw)) {
            is com.rohanw.kulasatchel.cloud.PairingScan.Result.Bad -> message = r.reason
            is com.rohanw.kulasatchel.cloud.PairingScan.Result.Ok -> viewModelScope.launch {
                val done = mutableListOf<String>()
                val failed = mutableListOf<String>()
                withContext(Dispatchers.IO) {
                    for (part in r.parts) {
                        val label = when (part.kind) {
                            com.rohanw.kulasatchel.cloud.PairingScan.Kind.Cloud -> "online copy"
                            com.rohanw.kulasatchel.cloud.PairingScan.Kind.Live -> "live editing"
                            com.rohanw.kulasatchel.cloud.PairingScan.Kind.Sync -> "file sync"
                        }
                        runCatching {
                            if (part.kind == com.rohanw.kulasatchel.cloud.PairingScan.Kind.Sync) {
                                applySyncHint(part.text)
                            } else if (part.kind == com.rohanw.kulasatchel.cloud.PairingScan.Kind.Cloud) {
                                cloud.pairFromPayload(part.text)
                                backupPrefs.lastStatus =
                                    if (cloud.isPaired) "Paired — waiting for Wi‑Fi and charging" else "Online copy not set up"
                                BackupWorker.schedule(getApplication())
                            } else {
                                live.pairFromPayload(part.text)
                            }
                        }.onSuccess { done += label }
                            .onFailure { failed += "$label: ${it.message ?: "couldn't pair"}" }
                    }
                }
                pairTick++
                val syncNote = if ("file sync" in done) " In Syncthing: Add device, paste the copied ID, then accept the “organized” folder." else ""
                message = when {
                    failed.isEmpty() -> "Paired: " + done.joinToString(" and ") + "." + syncNote
                    done.isEmpty() -> failed.first()
                    else -> "Paired " + done.joinToString(" and ") + ". " + failed.first()
                }
            }
        }
    }

    /**
     * File sync stays in the separate Syncthing app. The code only carries the laptop's device id, so we
     * copy it and open Syncthing: the user taps "Add device" and pastes. Then accepts the "organized" folder.
     */
    private fun applySyncHint(text: String) {
        val hint = com.rohanw.kulasatchel.cloud.PairingScan.syncHint(text)
            ?: throw IllegalArgumentException("That file-sync part has no valid Syncthing ID.")
        val app = getApplication<Application>()
        app.getSharedPreferences("satchel_sync_hint", android.content.Context.MODE_PRIVATE).edit()
            .putString("device_id", hint.deviceId).putString("folder_id", hint.folderId).putString("name", hint.name).apply()
        val cm = app.getSystemService(android.content.Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager
        cm.setPrimaryClip(android.content.ClipData.newPlainText("Syncthing device ID", hint.deviceId))
        val pm = app.packageManager
        val launch = listOf("com.github.catfriend1.syncthingandroid", "com.nutomic.syncthingandroid")
            .firstNotNullOfOrNull { pm.getLaunchIntentForPackage(it) }
        launch?.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)?.let { app.startActivity(it) }
    }

    fun pairLive(payload: String) {
        viewModelScope.launch {
            val err = withContext(Dispatchers.IO) {
                runCatching { live.pairFromPayload(payload) }.exceptionOrNull()?.message
            }
            message = err ?: "Paired for live editing"
        }
    }

    private fun liveWsUrl(fileId: String): String {
        val base = live.relayUrl.trim().trimEnd('/')
        if (base.isEmpty() || live.workspaceId.isBlank()) return ""
        val wsBase = when {
            base.startsWith("https://") -> "wss://" + base.removePrefix("https://")
            base.startsWith("http://") -> "ws://" + base.removePrefix("http://")
            else -> return ""
        }
        val token = live.relayToken
        val q = if (token.isNotBlank()) "?token=${java.net.URLEncoder.encode(token, "UTF-8")}" else ""
        return "$wsBase/v1/workspaces/${live.workspaceId}/ydocs/$fileId/ws$q"
    }

    private fun buildLiveSession(
        rel: String,
        kind: String,
        seedText: String,
        seedInk: String,
    ): LiveSession {
        val fileId =
            if (kind == "pdf") "pdf:" + UUID.nameUUIDFromBytes(rel.toByteArray()).toString()
            else UUID.nameUUIDFromBytes(rel.toByteArray()).toString()
        return LiveSession(
            rel = rel,
            fileId = fileId,
            kind = kind,
            seedText = seedText,
            seedInk = seedInk,
            workspaceId = live.workspaceId,
            keyB64 = live.keyB64,
            relayUrl = live.relayUrl,
            relayToken = live.relayToken,
            relayWsUrl = liveWsUrl(fileId),
            deviceLabel = live.deviceLabel,
        )
    }

    fun openLiveForCard() {
        val session = cardSession ?: return
        if (!live.isPaired) {
            livePairOpen = true
            message = "Pair for live editing first (Settings)"
            return
        }
        liveSession = buildLiveSession(session.rel, "note", session.fullText, "[]")
        liveStatus = "catching-up"
        livePeer = ""
        cardSession = null
        openCardRel = null
    }

    fun openLiveForPdf(rel: String, seedInk: String = "[]") {
        if (!live.isPaired) {
            livePairOpen = true
            message = "Pair for live editing first (Settings)"
            return
        }
        liveSession = buildLiveSession(rel, "pdf", "", seedInk)
        liveStatus = "catching-up"
        livePeer = ""
    }

    fun persistLiveYdoc(updateB64: String) {
        val session = liveSession ?: return
        viewModelScope.launch {
            withContext(Dispatchers.IO) {
                val rel = ".kula/collab-docs/${session.fileId.replace(Regex("[^a-zA-Z0-9._-]+"), "_")}.yjs.b64"
                val before = vault.readText(rel)
                if (before != null) vault.writeExisting(rel, updateB64, reason = "live ydoc", before = before)
                else vault.createNew(rel, updateB64, reason = "live ydoc")
            }
        }
    }

    fun flushLiveText(text: String) {
        val session = liveSession ?: return
        viewModelScope.launch {
            withContext(Dispatchers.IO) {
                val before = vault.readText(session.rel)
                if (before != null) vault.writeExisting(session.rel, text, reason = "live flush", before = before)
                else vault.createNew(session.rel, text, reason = "live flush")
            }
            liveStatus = "synced"
            message = "Live flush saved"
            refresh()
        }
    }

    fun flushLiveInk(json: String) {
        val session = liveSession ?: return
        viewModelScope.launch {
            withContext(Dispatchers.IO) {
                val inkRel = session.rel.replace(Regex("\\.pdf$", RegexOption.IGNORE_CASE), "") + ".live-ink.json"
                val before = vault.readText(inkRel)
                if (before != null) vault.writeExisting(inkRel, json, reason = "live ink flush", before = before)
                else vault.createNew(inkRel, json, reason = "live ink flush")
            }
            liveStatus = "synced"
            message = "Ink flush saved"
        }
    }

    fun closeLive() {
        liveSession = null
        liveStatus = ""
        livePeer = ""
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
        viewModelScope.launch {
            repeat(120) {
                delay(500)
                backupProgressTick++
                if (!backupPrefs.progressRunning && backupPrefs.lastStatus != "Backing up…") return@launch
            }
        }
    }

    fun saveShare(why: String, saveVideo: Boolean = false) {
        val draft = shareDraft ?: return
        viewModelScope.launch {
            val dest = draft.destination
            val ok = withContext(Dispatchers.IO) {
                if (dest.equals("Saved", ignoreCase = true)) {
                    savePageFromLink(draft.text, why)
                } else {
                    createCapture(draft.text, why, draft.streamUri, draft.mime, saveVideo = saveVideo)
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

    private fun nextRank(existing: List<String>): String = RankFormat.nextAfter(existing)
}
