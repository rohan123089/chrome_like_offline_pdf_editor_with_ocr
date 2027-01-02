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
import com.rohanw.kulasatchel.vault.SocialExtract
import com.rohanw.kulasatchel.vault.ArticleFetcher
import com.rohanw.kulasatchel.vault.CaptureFormat
import com.rohanw.kulasatchel.vault.Frontmatter
import com.rohanw.kulasatchel.vault.InboxActions
import com.rohanw.kulasatchel.vault.KeepFormat
import com.rohanw.kulasatchel.vault.LinkPreview
import com.rohanw.kulasatchel.vault.OfflineQueue
import com.rohanw.kulasatchel.vault.Routing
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
enum class ReadMode { Saved, Vault }

/** Counts shown on the setup screen after the vault folder is picked. */
data class VaultCheck(val keep: Int, val todo: Int, val inbox: Int, val saved: Int)

class SatchelViewModel(app: Application) : AndroidViewModel(app) {
    val vault = VaultAccess(app)
    val cloud = CloudPairing(app)
    val live = LivePairing(app)
    val backupPrefs = BackupPrefs(app)
    val bubblePrefs = BubblePrefs(app)
    val ai = com.rohanw.kulasatchel.ai.AiPrefs(app)
    val setup = com.rohanw.kulasatchel.vault.SetupPrefs(app)
    val todoStars = TodoStarsPrefs(app)
    val clipboardStore = com.rohanw.kulasatchel.clipboard.ClipboardHistoryStore(app)
    private val queue = OfflineQueue(File(app.filesDir, "outbox"))

    var tab by mutableStateOf(SatchelTab.Keep)
    var message by mutableStateOf<String?>(null)
    var loading by mutableStateOf(false)
    var paneError by mutableStateOf<String?>(null)
    var keepCards by mutableStateOf<List<CardRow>>(emptyList())
    var keepArchived by mutableStateOf<List<CardRow>>(emptyList())
    var keepTrashed by mutableStateOf<List<CardRow>>(emptyList())
    var todos by mutableStateOf<List<TodoRow>>(emptyList())
    var todoLists by mutableStateOf<List<TodoFormat.ListDef>>(TodoFormat.parseListsNote(""))
    var selectedListId by mutableStateOf("st")
    var inbox by mutableStateOf<List<InboxRow>>(emptyList())
    /** Destination notes (`Destinations/`), starters included until their note exists. */
    var destinations by mutableStateOf(Routing.merge(emptyList()))
    private var filingRules: List<Routing.FilingRule> = emptyList()
    private var routeNoteRels: List<String> = emptyList()
    private var routeFolderRels: List<String> = emptyList()

    /** One Inbox action's undo: what it changed, in order. Undo plays it backwards. */
    private sealed class UndoStep {
        data class Edit(val rel: String, val before: String, val after: String) : UndoStep()
        data class Move(val from: String, val to: String) : UndoStep()
        data class Create(val rel: String) : UndoStep()
        data class Remove(val rel: String, val text: String) : UndoStep()
    }
    private class UndoRecord(val label: String, val steps: List<UndoStep>)
    private var pendingUndo: UndoRecord? = null
    private var activeSteps: MutableList<UndoStep>? = null
    /** True while the last Inbox action can still be undone (the snackbar then offers Undo). */
    var undoAvailable by mutableStateOf(false)
        private set
    private var undoOffered = false

    /** Asked once by the snackbar for the message it is about to show: does that message get an Undo button? */
    fun takeUndoOffer(): Boolean {
        val offered = undoOffered && pendingUndo != null
        undoOffered = false
        return offered
    }

    /** Run one Inbox action and remember how to take it back. A failed action leaves nothing to undo. */
    private fun <T> withUndo(label: String, worked: (T) -> Boolean, block: () -> T): T {
        val steps = mutableListOf<UndoStep>()
        activeSteps = steps
        val result = try { block() } finally { activeSteps = null }
        val record = if (worked(result) && steps.isNotEmpty()) UndoRecord(label, steps) else null
        pendingUndo = record
        undoAvailable = record != null
        undoOffered = record != null
        return result
    }

    private fun tracedWrite(rel: String, text: String, reason: String, before: String): Boolean {
        val ok = vault.writeExisting(rel, text, reason = reason, before = before)
        if (ok) activeSteps?.add(UndoStep.Edit(rel, before, text))
        return ok
    }

    private fun tracedMove(rel: String, destDir: String, reason: String): String? {
        val to = vault.moveTo(rel, destDir, reason = reason)
        if (to != null) activeSteps?.add(UndoStep.Move(rel, to))
        return to
    }

    private fun tracedCreate(rel: String, text: String, reason: String): Boolean {
        val ok = vault.createNew(rel, text, reason = reason)
        if (ok) activeSteps?.add(UndoStep.Create(rel))
        return ok
    }

    /** Take back the last Inbox action: its edits, moves and new files, newest first. Nothing is deleted. */
    fun undoLastInbox() {
        val rec = pendingUndo ?: return
        pendingUndo = null
        undoAvailable = false
        viewModelScope.launch {
            val ok = withContext(Dispatchers.IO) {
                val why = "undo ${rec.label}"
                var all = true
                for (step in rec.steps.asReversed()) {
                    val done = when (step) {
                        is UndoStep.Edit -> {
                            val cur = vault.readText(step.rel)
                            cur == step.after && vault.writeExisting(step.rel, step.before, reason = why, before = cur)
                        }
                        is UndoStep.Move -> vault.moveTo(step.to, step.from.substringBeforeLast('/', ""), reason = why) != null
                        is UndoStep.Create -> vault.moveTo(step.rel, "_Quarantine/Undo", reason = why) != null
                        is UndoStep.Remove -> vault.createNew(step.rel, step.text, reason = why)
                    }
                    if (!done) all = false
                }
                all
            }
            message = if (ok) "Undone: ${rec.label}" else "Undone as far as possible: ${rec.label}"
            refresh()
        }
    }
    var saved by mutableStateOf<List<SavedRow>>(emptyList())
    var readMode by mutableStateOf(ReadMode.Saved)
    var vaultBrowserPath by mutableStateOf("")
    var vaultEntries by mutableStateOf<List<VaultAccess.VaultEntry>>(emptyList())
    var vaultLoading by mutableStateOf(false)
    var conflicts by mutableStateOf<List<VaultAccess.ConflictEntry>>(emptyList())
    var conflictsOpen by mutableStateOf(false)
    var shareDraft by mutableStateOf<ShareDraft?>(null)
    var plusOpen by mutableStateOf(false)
    var plusKind by mutableStateOf("note")
    /** Add destination: inbox | todo | keep (matches desktop quickCapture DESTS). */
    var plusDest by mutableStateOf("inbox")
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
    data class InboxRow(
        val rel: String,
        val title: String,
        val preview: String,
        val kind: String,
        val source: String,
        val why: String = "",
        val labels: List<String> = emptyList(),
        val body: String = "",
        val image: String = "",
        val snapshot: SafeEdit.Snapshot = SafeEdit.Snapshot(""),
    )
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

    /** Pulls and pushes cards through the online copy (works when Syncthing is down), then reloads the screen. */
    fun syncCardsOnline() {
        if (!vault.hasVault()) return
        viewModelScope.launch {
            val r = withContext(Dispatchers.IO) { com.rohanw.kulasatchel.cloud.CardSyncRunner.runOnce(getApplication()) }
            val g = r.result
            if (g != null && (g.downloaded > 0 || g.removed > 0 || g.conflicts > 0)) refresh()
            com.rohanw.kulasatchel.cloud.CardSyncRunner.notesSoon(getApplication())
        }
    }

    fun refresh() {
        if (!vault.hasVault()) {
            keepCards = emptyList()
            keepArchived = emptyList()
            keepTrashed = emptyList()
            todos = emptyList()
            inbox = emptyList()
            saved = emptyList()
            vaultEntries = emptyList()
            conflicts = emptyList()
            paneError = null
            return
        }
        val hadContent = keepCards.isNotEmpty() || todos.isNotEmpty() || inbox.isNotEmpty() || saved.isNotEmpty()
        if (!hadContent) loading = true
        paneError = null
        viewModelScope.launch {
            try {
                withContext(Dispatchers.IO) {
                    flushQueue()
                    val allCards = vault.listMarkdown("Keep").mapNotNull { f ->
                        val text = vault.readText(f.rel) ?: return@mapNotNull null
                        toCardRow(f.rel, f.name, text)
                    }
                    val parsed = allCards.map { it to KeepFormat.parseCard(it.snapshot.text) }
                    val active = parsed.filter { !it.second.archived && !it.second.trashed }.map { it.first }
                        .sortedWith(
                            compareByDescending<CardRow> { it.pinned }
                                .thenBy { it.rank.isEmpty() } // unranked first (new Keep style)
                                .thenComparator { a, b -> RankFormat.compare(a.rank, b.rank) }
                                .thenByDescending { it.title },
                        )
                    val archived = parsed.filter { it.second.archived && !it.second.trashed }.map { it.first }
                    val trashed = parsed.filter { it.second.trashed }.map { it.first }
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
                        // Sent on already: Kula leaves a sorted card here too, and Calm Ports keeps it as the record of a memo.
                        if (item.status == "archived" || item.status == "routed") return@mapNotNull null
                        InboxRow(
                            rel = f.rel,
                            title = item.title,
                            preview = item.preview,
                            kind = item.kind,
                            source = item.source,
                            why = item.why,
                            labels = item.labels,
                            body = item.body,
                            image = item.image.trim().trim('"'),
                            snapshot = SafeEdit.Snapshot(text),
                        )
                    }
                    val destSaved = vault.listMarkdown(Routing.DEST_DIR).mapNotNull { f ->
                        vault.readText(f.rel)?.let { Routing.parseDestination(f.rel, it) }
                    }
                    val rulesRead = vault.listMarkdown(Routing.FILING_DIR).mapNotNull { f ->
                        vault.readText(f.rel)?.let { Routing.parseFilingRule(f.rel, it) }
                    }
                    val skipTop = setOf("Inbox", "Keep", "Sorted", "Saved", "Rules", "Destinations", "Todo", "_Quarantine")
                    val linkable = vault.listLinkable(1500).map { it.rel }.filter { r ->
                        r.endsWith(".md", true) && r.substringBefore('/') !in skipTop && r.split('/').none { it.startsWith(".") || it.startsWith("_") }
                    }
                    val folders = linkable.map { it.substringBeforeLast('/', "") }.filter { it.isNotEmpty() }.distinct()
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
                    val foundConflicts = vault.listConflicts()
                    val browserItems = if (readMode == ReadMode.Vault) vault.listDirectory(vaultBrowserPath) else vaultEntries
                    withContext(Dispatchers.Main) {
                        keepCards = active
                        keepArchived = archived
                        keepTrashed = trashed
                        wallStyle = style
                        todoLists = lists
                        if (lists.none { it.id == selectedListId }) {
                            selectedListId = lists.firstOrNull()?.id ?: "st"
                        }
                        todos = taskRows
                        inbox = inboxRows
                        destinations = Routing.merge(destSaved)
                        filingRules = rulesRead
                        routeNoteRels = linkable
                        routeFolderRels = folders
                        saved = savedRows
                        conflicts = foundConflicts
                        if (readMode == ReadMode.Vault) vaultEntries = browserItems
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
            .filter { it.isNotEmpty() && !it.startsWith("#") && !it.startsWith("- [") && !it.startsWith("![[") }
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

    fun createFromPlus(kind: String, text: String, why: String = "", labelsRaw: String = "", dest: String = plusDest) {
        plusOpen = false
        val labels = InboxActions.parseLabelsField(labelsRaw)
        viewModelScope.launch {
            val msg = withContext(Dispatchers.IO) {
                when (kind) {
                    "save-page", "saved", "page" ->
                        if (savePageFromLink(text, why)) "Saved for offline reading" else "Queued offline"
                    else -> {
                        val preferred = when (kind) {
                            "list" -> "list"
                            "link" -> "link"
                            else -> kind
                        }
                        val body = if (kind == "list" && text.isBlank()) "- [ ] " else text
                        routeNewCapture(body, why, null, "text/plain", preferred, labels, dest)
                    }
                }
            }
            message = msg
            refresh()
        }
    }

    /** New Keep card on the wall, then open it (Enter / tap Take a note / kind icons). */
    fun createKeepNoteAndOpen(body: String = "", kind: String = "note") {
        viewModelScope.launch {
            val k = if (kind in listOf("note", "list", "link", "photo", "file", "voice")) kind else "note"
            val seedBody = when {
                body.isNotBlank() -> body
                k == "list" -> "- [ ] "
                else -> ""
            }
            val rel = withContext(Dispatchers.IO) {
                if (!vault.hasVault()) return@withContext null
                val ranks = vault.listMarkdown("Keep").mapNotNull { vault.readText(it.rel)?.let { t -> KeepFormat.parseCard(t).rank } }
                val rank = nextRank(ranks)
                val now = OffsetDateTime.now()
                val stamp = CaptureFormat.captureStamp(now)
                val slug = CaptureFormat.captureSlug(seedBody.ifBlank { k }, 24)
                var name = "$stamp-$slug"
                var n = 2
                while (vault.readText("Keep/$name.md") != null) {
                    name = "$stamp-$slug-$n"
                    n++
                }
                val relPath = "Keep/$name.md"
                var text = KeepFormat.newCardText(
                    kind = k,
                    body = seedBody,
                    rank = rank,
                    created = CaptureFormat.localCreatedIso(now),
                )
                if (k == "list") text = KeepFormat.asChecklist(text)
                if (vault.createNew(relPath, text, reason = "new keep $k")) relPath else null
            }
            if (rel == null) {
                message = "Could not make a note"
                return@launch
            }
            refresh()
            openCard(rel)
        }
    }

    fun createFromPlusWithUri(
        kind: String,
        text: String,
        uri: Uri?,
        mime: String,
        why: String = "",
        labelsRaw: String = "",
        dest: String = plusDest,
    ) {
        plusOpen = false
        val labels = InboxActions.parseLabelsField(labelsRaw)
        viewModelScope.launch {
            val msg = withContext(Dispatchers.IO) {
                routeNewCapture(text, why, uri, mime, kind, labels, dest)
            }
            message = msg
            refresh()
        }
    }

    /**
     * Hold-to-record on the + button: save the clip as a voice capture and put the spoken words in its text.
     * Transcription uses the Gemini key when one is set (Claude keys cannot take audio); with no key or no
     * network the audio is still saved, with a "Voice note" title and no text.
     */
    fun saveVoiceHold(uri: Uri) {
        message = "Saving voice note…"
        viewModelScope.launch {
            val msg = withContext(Dispatchers.IO) {
                val key = ai.apiKey
                val transcript = if (key.isNotBlank() && !key.startsWith("sk-ant-")) {
                    runCatching {
                        val bytes = getApplication<Application>().contentResolver.openInputStream(uri)?.use { it.readBytes() }
                        if (bytes == null) "" else com.rohanw.kulasatchel.ai.GeminiClient.transcribe(key, bytes, "audio/mp4").getOrNull().orEmpty()
                    }.getOrDefault("").trim()
                } else ""
                val saved = routeNewCapture(
                    transcript.ifBlank { "Voice note" }, "", uri, "audio/mp4", "voice", emptyList(), "inbox",
                )
                if (transcript.isNotBlank()) "$saved (transcribed)"
                else if (key.isBlank() || key.startsWith("sk-ant-")) "$saved (add a Gemini key in Settings to transcribe)"
                else "$saved (could not transcribe)"
            }
            message = msg
            refresh()
        }
    }

    /**
     * Write an Inbox capture, then optionally route to Keep or To-do (desktop sendOn).
     * Always creates the Inbox file first so the routing trail has a source.
     */
    private fun routeNewCapture(
        text: String,
        why: String,
        stream: Uri?,
        mime: String,
        preferredKind: String?,
        labels: List<String>,
        dest: String,
        fetchPreview: Boolean = true,
    ): String {
        val created = createCapture(
            text, why, stream, mime,
            preferredKind = preferredKind,
            labels = labels,
            returnRel = true,
            fetchPreview = fetchPreview,
        )
        if (created == null) return "Queued offline"
        val d = dest.lowercase(Locale.ROOT)
        var finalRel: String? = null
        val msg = when {
            d == "keep" -> {
                if (routeCaptureToKeep(created)) {
                    finalRel = "Keep/${created.substringAfterLast('/')}"
                    "Kept as a card"
                } else {
                    finalRel = created
                    "In Inbox (Keep failed)"
                }
            }
            d == "todo" || d == "to-do" -> {
                val listId = selectedListId.ifBlank { todoLists.firstOrNull()?.id ?: "st" }
                val n = routeCaptureToTodo(created, labels, listId)
                if (n > 0) "$n to-do${if (n == 1) "" else "s"} added" else "In Inbox (to-do failed)"
            }
            else -> {
                finalRel = created
                "Kept in Inbox"
            }
        }
        // Reels / shorts / posts: fill in description, recipe, places, title and labels after the save.
        val url = CaptureFormat.extractUrl(text)
        val rel = finalRel
        if (rel != null && url.isNotEmpty() && SocialExtract.platformOf(url) != "other") {
            com.rohanw.kulasatchel.ai.KeyInfoWorker.enqueue(getApplication(), rel, url)
        }
        return msg
    }

    /**
     * Share with zero extra steps: everything lands in Inbox (you decide later: keep, read later, file, to-do).
     * Reels / shorts are read in the background (description, recipe, places) and labelled by source.
     */
    fun quickShare(payload: com.rohanw.kulasatchel.share.SharePayload, onDone: (String) -> Unit) {
        viewModelScope.launch {
            val msg = withContext(Dispatchers.IO) {
                val text = payload.text.ifBlank { payload.url }
                val url = CaptureFormat.extractUrl(text)
                val platform = if (url.isNotEmpty()) SocialExtract.platformOf(url) else ""
                val auto = com.rohanw.kulasatchel.ai.KeyInfo.platformLabel(platform)
                val result = routeNewCapture(
                    text, "", payload.streamUri, payload.mime,
                    preferredKind = null,
                    labels = if (auto.isNotEmpty()) listOf(auto) else emptyList(),
                    dest = "inbox",
                    // Social links are read by the background job; ordinary pages get their preview now.
                    fetchPreview = platform == "other",
                )
                if (result.startsWith("Queued")) "Saved offline — Satchel will finish when the vault is ready"
                else "Saved to Satchel Inbox"
            }
            onDone(msg)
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

    /**
     * Description + (with an API key) recipe / places / summary for a YouTube, Instagram, TikTok or X link.
     * Blocking: call off the main thread. Null when the link isn't one of those or nothing could be read.
     */
    private fun extractKeyInfo(url: String): String? {
        val info = com.rohanw.kulasatchel.ai.KeyInfo.extract(getApplication(), url, ai.apiKey) ?: return null
        info.aiError?.let { message = it }
        return info.markdown
    }

    /** "Pull key info" on a note that has a link: appends the result to the note. */
    fun pullKeyInfoForCard() {
        val session = cardSession ?: return
        val url = session.url.ifBlank { KeepFormat.urlsIn(session.fullText).firstOrNull().orEmpty() }
        if (url.isBlank()) { message = "No link in this note"; return }
        if (SocialExtract.platformOf(url) == "other") {
            message = "Works for YouTube, Instagram, TikTok and X links"
            return
        }
        message = "Reading the page…"
        viewModelScope.launch {
            val info = withContext(Dispatchers.IO) { extractKeyInfo(url) }
            if (info == null) { message = "Couldn't read that page (Instagram and X often block this)"; return@launch }
            val ok = withContext(Dispatchers.IO) {
                val current = vault.readText(session.rel) ?: return@withContext false
                val body = KeepFormat.parseCard(current).body.trimEnd()
                val next = KeepFormat.withMarkdownBody(current, body + "\n\n" + info)
                vault.writeExisting(session.rel, next, reason = "key info", before = current)
            }
            if (ok) {
                message = if (ai.configured) "Key info added" else "Description added — add a free Gemini key in Settings for recipes and places"
                openCard(session.rel)
            } else message = "Could not save"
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

    /**
     * Back from a card: close immediately (smooth), write in the background, then refresh the wall.
     * Must NOT call openCard() afterwards — that was re-opening the card right after "back".
     */
    fun saveAndCloseCard(title: String, body: String) {
        val session = cardSession ?: return
        openCardRel = null
        cardSession = null
        viewModelScope.launch {
            val result = withContext(Dispatchers.IO) {
                val current = vault.readText(session.rel) ?: return@withContext null
                val applied = SafeEdit.apply(session.snapshot, current) { text ->
                    KeepFormat.withMarkdownBody(text, KeepFormat.withEmbedsKept(KeepFormat.parseCard(text).body, body.ifBlank { title }))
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
                SafeEdit.Result.ChangedOnOtherDevice -> message = "Changed on another device"
                SafeEdit.Result.TransformMissed -> message = "Could not save"
                else -> Unit
            }
            refresh()
        }
    }

    fun saveCard(title: String, body: String) {
        val session = cardSession ?: return
        viewModelScope.launch {
            val result = withContext(Dispatchers.IO) {
                val current = vault.readText(session.rel) ?: return@withContext SafeEdit.Result.ChangedOnOtherDevice
                val applied = SafeEdit.apply(session.snapshot, current) { text ->
                    KeepFormat.withMarkdownBody(text, KeepFormat.withEmbedsKept(KeepFormat.parseCard(text).body, body.ifBlank { title }))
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
                is SafeEdit.Result.Written -> if (cardSession?.rel == session.rel) openCard(session.rel)
                SafeEdit.Result.ChangedOnOtherDevice -> message = "Changed on another device"
                SafeEdit.Result.TransformMissed -> message = "Could not save"
            }
        }
    }

    fun archiveCard(rel: String) {
        viewModelScope.launch {
            withContext(Dispatchers.IO) {
                val current = vault.readText(rel) ?: return@withContext
                val next = Frontmatter.setFields(current, mapOf("archived" to "true", "trashed" to "false"))
                vault.writeExisting(rel, next, reason = "archive card", before = current)
            }
            openCardRel = null
            cardSession = null
            message = "Archived"
            refresh()
        }
    }

    fun trashCard(rel: String) {
        viewModelScope.launch {
            withContext(Dispatchers.IO) {
                val current = vault.readText(rel) ?: return@withContext
                val next = KeepFormat.withTrashed(current, true)
                vault.writeExisting(rel, next, reason = "trash card", before = current)
            }
            openCardRel = null
            cardSession = null
            message = "Moved to Trash"
            refresh()
        }
    }

    fun restoreFromTrash(rel: String) {
        viewModelScope.launch {
            withContext(Dispatchers.IO) {
                val current = vault.readText(rel) ?: return@withContext
                val next = KeepFormat.withTrashed(current, false)
                vault.writeExisting(rel, next, reason = "restore from trash", before = current)
            }
            message = "Restored"
            refresh()
        }
    }

    private fun savePageFromLink(text: String, why: String): Boolean {
        val url = CaptureFormat.extractUrl(text.trim()).ifEmpty {
            CaptureFormat.extractUrl(text.lineSequence().map { it.trim() }.firstOrNull { CaptureFormat.extractUrl(it).isNotEmpty() }.orEmpty())
        }
        if (url.isEmpty()) {
            return createCaptureOk(text, why, null, "text/plain", preferredKind = "link")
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

    /**
     * @param returnRel when true, returns the Inbox rel on success (or null if queued/failed);
     *   when false, returns "ok" / null for boolean-style callers via [createCaptureOk].
     */
    private fun createCapture(
        text: String,
        why: String,
        stream: Uri?,
        mime: String,
        preferredKind: String? = null,
        saveVideo: Boolean = false,
        labels: List<String> = emptyList(),
        returnRel: Boolean = false,
        fetchPreview: Boolean = true,
    ): String? {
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
        if (kind == "link" && url.isNotEmpty() && fetchPreview) {
            LinkPreview.fetch(url) { }?.let {
                if (it.title.isNotBlank()) previewMap["title"] = it.title
                if (it.description.isNotBlank()) previewMap["description"] = it.description
                if (it.site.isNotBlank()) previewMap["site"] = it.site
                if (it.imageUrl.isNotBlank()) previewMap["imageUrl"] = it.imageUrl
            }
        }
        val body = CaptureFormat.addBody(text.ifBlank { url.ifBlank { "shared file" } }, why, kind)
        val noteBody = body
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
            body = noteBody,
            source = "satchel",
            kind = kind,
            url = url,
            why = why,
            labels = labels,
            preview = previewMap.filterKeys { it != "imageUrl" },
            now = now,
        )
        if (extraFields.isNotEmpty()) {
            note = Frontmatter.setFields(note, extraFields)
        }
        if (!vault.hasVault()) {
            queue.enqueue(rel, note, pendingAttName, pendingAttBytes)
            return null
        }
        if (vault.createNew(rel, note, reason = "capture $kind")) {
            flushQueue()
            return if (returnRel) rel else "ok"
        }
        queue.enqueue(rel, note, pendingAttName, pendingAttBytes)
        return null
    }

    private fun createCaptureOk(
        text: String,
        why: String,
        stream: Uri?,
        mime: String,
        preferredKind: String? = null,
        saveVideo: Boolean = false,
        labels: List<String> = emptyList(),
    ): Boolean = createCapture(text, why, stream, mime, preferredKind, saveVideo, labels, returnRel = false) != null

    /** Move an Inbox capture onto the Keep wall (same as Keep it). */
    private fun routeCaptureToKeep(rel: String): Boolean {
        val text = vault.readText(rel) ?: return false
        val ranks = vault.listMarkdown("Keep").mapNotNull { vault.readText(it.rel)?.let { t -> KeepFormat.parseCard(t).rank } }
        val rank = nextRank(ranks)
        val now = CaptureFormat.localCreatedIso()
        val card = KeepFormat.keepCardFromCapture(text, rank, now)
        val name = rel.substringAfterLast('/')
        val dest = "Keep/$name"
        // Rewrite attachment paths Inbox/ → Keep/ when present
        val rewritten = card.replace("Inbox/_attachments/", "Keep/_attachments/")
        if (!tracedCreate(dest, rewritten, "keep it")) return false
        // Best-effort copy of attachment bytes
        val item = CaptureFormat.parseCaptureItem(text, rel)
        for (field in listOf(item.image, item.let { Frontmatter.split(text).first["audio"].orEmpty() }, Frontmatter.split(text).first["file"].orEmpty())) {
            val from = field.trim().trim('"')
            if (from.startsWith("Inbox/_attachments/")) {
                val to = from.replaceFirst("Inbox/_attachments/", "Keep/_attachments/")
                vault.readBytes(from)?.let { vault.writeBytes(to, it) }
            }
        }
        if (vault.delete(rel, reason = "keep it move")) activeSteps?.add(UndoStep.Remove(rel, text))
        return true
    }

    /** Capture folder for items already turned into to-dos or note sections: out of the Inbox, still linked. */
    private val sortedDir = "Sorted"

    /** Trail the capture, move it to Sorted/, and return its new rel (null if anything failed; nothing is left half-done). */
    private fun sortCapture(rel: String, text: String, to: String, kind: String, reason: String): String? {
        val now = CaptureFormat.localCreatedIso()
        val next = Frontmatter.setFields(
            Frontmatter.appendRouted(text, InboxActions.routedEntry(to, kind, nowIso = now)),
            mapOf("status" to "routed"),
        )
        if (!tracedWrite(rel, next, "$reason trail", text)) return null
        val moved = tracedMove(rel, sortedDir, reason)
        if (moved == null) {
            vault.writeExisting(rel, text, reason = "$reason (put back)", before = next)
            activeSteps?.removeLastOrNull()
        }
        return moved
    }

    /** Append to-do lines from a capture, then move the capture out of the Inbox into Sorted/ with its routed trail. */
    private fun routeCaptureToTodo(
        rel: String,
        extraLabels: List<String> = emptyList(),
        listId: String = selectedListId.ifBlank { todoLists.firstOrNull()?.id ?: "st" },
    ): Int {
        val text = vault.readText(rel) ?: return 0
        if (InboxActions.todoLinesFor(text, rel, listId = listId, labels = extraLabels).isEmpty()) return 0
        val noteRel = TodoFormat.NEW_TODO_PATH
        val moved = sortCapture(rel, text, noteRel, "task", "make to-dos") ?: return 0
        // The link back points at where the capture lives now.
        val lines = InboxActions.todoLinesFor(text, moved, listId = listId, labels = extraLabels)
        val existing = vault.readText(noteRel)
        val block = lines.joinToString("\n")
        val ok = if (existing == null) {
            tracedCreate(noteRel, "---\ntype: todo\n---\n\n$block\n", "make to-dos")
        } else {
            tracedWrite(noteRel, InboxActions.appendBlock(existing, block), "make to-dos", existing)
        }
        if (!ok) {
            vault.moveTo(moved, "Inbox", reason = "make to-dos (put back)")
            return 0
        }
        return lines.size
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

    fun setReadTabMode(mode: ReadMode) {
        readMode = mode
        if (mode == ReadMode.Vault) loadVaultDir(vaultBrowserPath)
    }

    fun loadVaultDir(relDir: String) {
        if (!vault.hasVault()) {
            vaultEntries = emptyList()
            return
        }
        vaultBrowserPath = relDir
        vaultLoading = true
        viewModelScope.launch {
            val items = withContext(Dispatchers.IO) { vault.listDirectory(relDir) }
            vaultEntries = items
            vaultLoading = false
        }
    }

    fun vaultNavigateUp() {
        val parent = vaultBrowserPath.substringBeforeLast('/', "")
        loadVaultDir(parent)
    }

    fun openVaultMarkdown(entry: VaultAccess.VaultEntry) {
        viewModelScope.launch {
            val text = withContext(Dispatchers.IO) { vault.readText(entry.rel) } ?: return@launch
            val (_, body) = Frontmatter.split(text)
            val title = runCatching { SavedFormat.parseTitle(text) }.getOrNull()
                ?.takeIf { it.isNotBlank() } ?: entry.name.removeSuffix(".md").removeSuffix(".txt")
            val url = runCatching { SavedFormat.parseUrl(text) }.getOrNull().orEmpty()
            reader = ReaderSession(
                rel = entry.rel,
                title = title,
                url = url,
                body = body.trim(),
                fullText = text,
                snapshot = SafeEdit.Snapshot(text),
            )
        }
    }

    fun resolveConflictKeepMine(entry: VaultAccess.ConflictEntry) {
        viewModelScope.launch {
            val ok = withContext(Dispatchers.IO) { vault.keepMineConflict(entry.conflictRel) }
            message = if (ok) "Kept yours (other moved to _Quarantine/Conflicts)" else "Could not move conflict copy"
            refresh()
        }
    }

    fun resolveConflictUseOther(entry: VaultAccess.ConflictEntry) {
        viewModelScope.launch {
            val ok = withContext(Dispatchers.IO) { vault.useOtherConflict(entry.originalRel, entry.conflictRel) }
            message = if (ok) "Switched to other version (yours moved to _Quarantine/Conflicts)" else "Could not replace file"
            refresh()
        }
    }

    fun resolveConflictKeepBoth(entry: VaultAccess.ConflictEntry) {
        viewModelScope.launch {
            val path = withContext(Dispatchers.IO) { vault.keepBothConflict(entry.conflictRel) }
            message = if (path != null) "Kept both as ${path.substringAfterLast('/')}" else "Could not rename conflict copy"
            refresh()
        }
    }

    fun openSync(deviceId: String = "", folderId: String = "", name: String = "") {
        val app = getApplication<Application>()
        val intent = android.content.Intent(app, com.rohanw.pdfeditor.syncthing.SyncActivity::class.java).apply {
            addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
            if (deviceId.isNotBlank()) putExtra(com.rohanw.pdfeditor.syncthing.SyncActivity.EXTRA_PAIR_DEVICE_ID, deviceId)
            if (folderId.isNotBlank()) putExtra(com.rohanw.pdfeditor.syncthing.SyncActivity.EXTRA_PAIR_FOLDER_ID, folderId)
            if (name.isNotBlank()) putExtra(com.rohanw.pdfeditor.syncthing.SyncActivity.EXTRA_PAIR_NAME, name)
        }
        app.startActivity(intent)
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

    fun setTodoDue(row: TodoRow, whenText: String) {
        viewModelScope.launch {
            val todayStr = TodoFormat.today()
            val due = TodoFormat.parseWhen(whenText, todayStr)
            val result = withContext(Dispatchers.IO) {
                val current = vault.readText(row.noteRel) ?: return@withContext SafeEdit.Result.ChangedOnOtherDevice
                val applied = SafeEdit.apply(row.snapshot, current) { text ->
                    TodoFormat.setDueByText(text, row.text, due)
                }
                when (applied) {
                    is SafeEdit.Result.Written -> {
                        if (vault.writeExisting(row.noteRel, applied.text, reason = "set to-do day", before = current)) applied
                        else SafeEdit.Result.ChangedOnOtherDevice
                    }
                    else -> applied
                }
            }
            message = when (result) {
                is SafeEdit.Result.Written -> if (due.isEmpty()) "Day cleared" else "Day set"
                SafeEdit.Result.ChangedOnOtherDevice -> "Changed on another device"
                SafeEdit.Result.TransformMissed -> "Could not change the day"
            }
            refresh()
        }
    }

    fun tickTodoStep(row: TodoRow, stepTitle: String) {
        viewModelScope.launch {
            val result = withContext(Dispatchers.IO) {
                val current = vault.readText(row.noteRel) ?: return@withContext SafeEdit.Result.ChangedOnOtherDevice
                val applied = SafeEdit.apply(row.snapshot, current) { text ->
                    TodoFormat.tickStepByText(text, row.text, stepTitle)
                }
                when (applied) {
                    is SafeEdit.Result.Written -> {
                        if (vault.writeExisting(row.noteRel, applied.text, reason = "tick step", before = current)) applied
                        else SafeEdit.Result.ChangedOnOtherDevice
                    }
                    else -> applied
                }
            }
            message = when (result) {
                is SafeEdit.Result.Written -> "Step done"
                SafeEdit.Result.ChangedOnOtherDevice -> "Changed on another device"
                SafeEdit.Result.TransformMissed -> "Could not tick that step"
            }
            refresh()
        }
    }

    fun stepsFor(row: TodoRow): List<TodoFormat.TaskLine> {
        val text = row.snapshot.text
        return TodoFormat.listSteps(text, row.lineIndex)
    }

    fun saveTodoLists(state: TodoFormat.ListsState) {
        viewModelScope.launch {
            val ok = withContext(Dispatchers.IO) {
                val existing = vault.readText(TodoFormat.LISTS_PATH).orEmpty()
                val next = TodoFormat.serializeListsNote(state, existing)
                if (vault.uriFor(TodoFormat.LISTS_PATH) == null) {
                    vault.createNew(TodoFormat.LISTS_PATH, next, reason = "save lists")
                } else {
                    vault.writeExisting(TodoFormat.LISTS_PATH, next, reason = "save lists", before = existing)
                }
            }
            message = if (ok) "Lists saved" else "Could not save lists"
            refresh()
        }
    }

    fun addTodoList(name: String, color: String = "plain") {
        val clean = name.replace(Regex("""\s+"""), " ").trim().take(60)
        if (clean.isEmpty()) {
            message = "Give the list a name"
            return
        }
        if (todoLists.any { it.name.equals(clean, ignoreCase = true) }) {
            message = "You already have a list with that name"
            return
        }
        val id = TodoFormat.makeListId(clean, todoLists.map { it.id })
        val state = TodoFormat.ListsState(
            defaultList = selectedListId.ifBlank { todoLists.firstOrNull()?.id ?: id },
            lists = todoLists + TodoFormat.ListDef(id, clean, color),
        )
        saveTodoLists(state)
        selectedListId = id
    }

    fun renameTodoList(id: String, name: String) {
        val clean = name.replace(Regex("""\s+"""), " ").trim().take(60)
        if (clean.isEmpty()) {
            message = "Give the list a name"
            return
        }
        if (todoLists.any { it.id != id && it.name.equals(clean, ignoreCase = true) }) {
            message = "You already have a list with that name"
            return
        }
        val state = TodoFormat.ListsState(
            defaultList = selectedListId,
            lists = todoLists.map { if (it.id == id) it.copy(name = clean) else it },
        )
        saveTodoLists(state)
    }

    fun recolorTodoList(id: String, color: String) {
        val state = TodoFormat.ListsState(
            defaultList = selectedListId,
            lists = todoLists.map { if (it.id == id) it.copy(color = color) else it },
        )
        saveTodoLists(state)
    }

    fun setDefaultTodoList(id: String) {
        if (todoLists.none { it.id == id }) return
        selectedListId = id
        saveTodoLists(TodoFormat.ListsState(defaultList = id, lists = todoLists))
    }

    fun removeTodoList(id: String, moveTo: String = "") {
        if (todoLists.size <= 1) {
            message = "Keep at least one list"
            return
        }
        val lists = todoLists.filter { it.id != id }
        val defaultList = if (selectedListId == id) (moveTo.ifBlank { lists.first().id }) else selectedListId
        saveTodoLists(TodoFormat.ListsState(defaultList = defaultList, lists = lists))
        selectedListId = defaultList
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

    fun nudgeWallSize(dir: Int, quiet: Boolean = false) {
        val i = WallStyleFormat.SIZES.indexOf(wallStyle.size).let { if (it < 0) 1 else it }
        val next = WallStyleFormat.SIZES.getOrNull((i + dir).coerceIn(0, WallStyleFormat.SIZES.lastIndex)) ?: return
        if (next == wallStyle.size) return
        saveWallStyle(wallStyle.copy(size = next), quiet = true)
        if (!quiet) {
            message = when (next) {
                "compact" -> "Smaller cards"
                "large" -> "Larger cards"
                else -> "Medium cards"
            }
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

    /** Move card one slot in the active Keep list. Writes only that card's rank. */
    fun moveCard(rel: String, direction: Int) {
        val i = keepCards.indexOfFirst { it.rel == rel }
        if (i < 0) return
        moveCardToIndex(rel, (i + direction).coerceIn(0, keepCards.lastIndex))
    }

    private val rankWriteMutex = kotlinx.coroutines.sync.Mutex()

    /** Place card at target index in the active Keep list (long-press reorder). */
    fun moveCardToIndex(rel: String, targetIndex: Int) {
        val list = keepCards.toMutableList()
        val i = list.indexOfFirst { it.rel == rel }
        if (i < 0) return
        val movedPinned = list[i].pinned
        val groupFirst = list.indexOfFirst { it.pinned == movedPinned }.coerceAtLeast(0)
        val groupLast = list.indexOfLast { it.pinned == movedPinned }.coerceAtLeast(groupFirst)
        val j = targetIndex.coerceIn(groupFirst, groupLast)
        if (i == j) return
        val moved = list.removeAt(i)
        list.add(j, moved)
        // Make the rank order match the new order for this card's pin group. Cards with no rank
        // (or a rank that clashes) get one; cards already in order are left alone.
        val group = list.indices.filter { list[it].pinned == moved.pinned }
        val updates = mutableMapOf<String, String>()
        var prev: String? = null
        for ((gi, idx) in group.withIndex()) {
            val c = list[idx]
            val ok = c.rank.isNotEmpty() && (prev == null || RankFormat.compare(c.rank, prev) > 0)
            // The card being moved always gets a fresh rank between its new neighbours.
            val keep = ok && c.rel != rel
            if (keep) {
                prev = c.rank
            } else {
                var upper: String? = null
                for (k in gi + 1 until group.size) {
                    val r = list[group[k]].rank
                    if (r.isNotEmpty() && (prev == null || RankFormat.compare(r, prev) > 0)) { upper = r; break }
                }
                val nr = RankFormat.rankBetween(prev, upper)
                updates[c.rel] = nr
                prev = nr
            }
        }
        keepCards = list.map { c -> updates[c.rel]?.let { c.copy(rank = it) } ?: c }
        viewModelScope.launch {
            rankWriteMutex.lock()
            try {
                withContext(Dispatchers.IO) {
                    for ((r, nr) in updates) {
                        val current = vault.readText(r) ?: continue
                        vault.writeExisting(r, KeepFormat.withRank(current, nr), reason = "arrange card", before = current)
                    }
                }
            } finally {
                rankWriteMutex.unlock()
            }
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
                val card = KeepFormat.parseCard(current)
                val next = if (card.props[field].orEmpty().isBlank()) {
                    // First of its kind: store in the card's own field (image / audio / file).
                    val fields = mutableMapOf(field to CaptureFormat.yamlValue(attRel))
                    if (mime.isNotBlank()) fields["mime"] = CaptureFormat.yamlValue(mime)
                    fields["size"] = CaptureFormat.yamlValue(formatSize(bytes.size.toLong()))
                    Frontmatter.setFields(current, fields)
                } else {
                    // Already has one: embed as a wiki link so earlier attachments aren't replaced.
                    val body = card.body.trimEnd()
                    KeepFormat.withMarkdownBody(current, (if (body.isEmpty()) "" else body + "\n\n") + "![[$attRel]]")
                }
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
            val ok = withContext(Dispatchers.IO) { withUndo("Kept it", { it }) { routeCaptureToKeep(row.rel) } }
            message = if (ok) "Kept it" else "Could not Keep it"
            refresh()
        }
    }

    /** Inbox link -> Saved/ (article text for offline reading); the Inbox item is marked routed. */
    fun readLaterInbox(row: InboxRow) {
        pendingUndo = null
        undoAvailable = false
        viewModelScope.launch {
            val ok = withContext(Dispatchers.IO) {
                val text = vault.readText(row.rel) ?: return@withContext false
                val url = CaptureFormat.extractUrl(Frontmatter.split(text).first["url"].orEmpty())
                    .ifEmpty { CaptureFormat.extractUrl(text) }
                if (url.isEmpty()) return@withContext false
                savePageFromLink(url, "")
                val now = CaptureFormat.localCreatedIso()
                val next = Frontmatter.setFields(
                    Frontmatter.appendRouted(text, InboxActions.routedEntry("Saved", "read-later", nowIso = now)),
                    mapOf("status" to "archived"), // leaves the Inbox list; the trail stays in the file
                )
                vault.writeExisting(row.rel, next, reason = "read later trail", before = text)
            }
            message = if (ok) "Saved to Read" else "No link to save"
            refresh()
        }
    }

    fun throwInbox(row: InboxRow) {
        viewModelScope.launch {
            withContext(Dispatchers.IO) {
                withUndo("Thrown away", { it != null }) {
                    val text = vault.readText(row.rel)
                    if (text != null) {
                        val now = CaptureFormat.localCreatedIso()
                        val next = Frontmatter.setFields(
                            Frontmatter.appendRouted(text, InboxActions.routedEntry("Quarantine", "discard", nowIso = now)),
                            mapOf("status" to "archived"),
                        )
                        tracedWrite(row.rel, next, "throw away trail", text)
                    }
                    tracedMove(row.rel, "_Quarantine/Inbox", "throw away")
                }
            }
            message = "Thrown away (kept 30 days)"
            refresh()
        }
    }

    /** Make to-dos from an Inbox capture into the selected / default list. */
    fun makeTodosInbox(row: InboxRow, listId: String = selectedListId) {
        val lid = listId.ifBlank { selectedListId.ifBlank { "st" } }
        viewModelScope.launch {
            val n = withContext(Dispatchers.IO) { withUndo("To-dos added", { it > 0 }) { routeCaptureToTodo(row.rel, row.labels, lid) } }
            message = if (n > 0) "$n to-do${if (n == 1) "" else "s"} added" else "Could not make to-dos"
            refresh()
        }
    }

    /** File the capture into another vault folder (trail + move). */
    fun fileInbox(row: InboxRow, destDirRel: String) {
        val destDir = destDirRel.trim().trim('/')
        if (destDir.isEmpty() || destDir.equals("Inbox", true)) {
            message = "Pick a folder other than Inbox"
            return
        }
        viewModelScope.launch {
            val ok = withContext(Dispatchers.IO) {
                withUndo("Filed in $destDir", { it }) {
                    val text = vault.readText(row.rel) ?: return@withUndo false
                    val now = CaptureFormat.localCreatedIso()
                    val next = Frontmatter.setFields(
                        Frontmatter.appendRouted(text, InboxActions.routedEntry(destDir, "file", nowIso = now)),
                        mapOf("status" to "routed"),
                    )
                    if (!tracedWrite(row.rel, next, "file in folder trail", text)) return@withUndo false
                    tracedMove(row.rel, destDir, "file in folder") != null
                }
            }
            message = if (ok) "Filed in $destDir" else "Could not file it"
            refresh()
        }
    }

    /** Up to three places this capture could go, each with a reason (built-in rules plus your approved filing rules). */
    fun suggestionsFor(row: InboxRow): List<Routing.Suggestion> =
        Routing.suggest(CaptureFormat.parseCaptureItem(row.snapshot.text, row.rel), destinations, routeNoteRels, routeFolderRels, filingRules)

    /** Send a capture to a destination note (made on first use): trail, out of the Inbox, then the entry with a link back. */
    fun sendToDestination(row: InboxRow, dest: Routing.Destination) {
        viewModelScope.launch {
            val ok = withContext(Dispatchers.IO) {
                withUndo("Sent to ${dest.name}", { it }) {
                    val capture = vault.readText(row.rel) ?: return@withUndo false
                    val today = TodoFormat.today()
                    val existing = vault.readText(dest.rel)
                    val before = existing ?: Routing.destinationNoteText(dest, today)
                    val moved = sortCapture(row.rel, capture, dest.name, dest.asKind, "send to ${dest.name}") ?: return@withUndo false
                    val entry = Routing.entryTextFor(dest, capture, moved, today)
                    val after = if (dest.entry == "append-section") InboxActions.appendBlock(before, entry) else before.trimEnd() + "\n" + entry + "\n"
                    val wrote = if (existing == null) {
                        tracedCreate(dest.rel, after, "send to ${dest.name}")
                    } else {
                        tracedWrite(dest.rel, after, "send to ${dest.name}", existing)
                    }
                    if (!wrote) vault.moveTo(moved, "Inbox", reason = "send to ${dest.name} (put back)")
                    wrote
                }
            }
            message = if (ok) "Sent to ${dest.name}" else "Could not send it there"
            refresh()
        }
    }

    /** Append the capture as a section into an existing note. */
    fun addToNoteInbox(row: InboxRow, noteRel: String) {
        val target = noteRel.trim().replace('\\', '/')
        if (!target.endsWith(".md", ignoreCase = true)) {
            message = "Pick a note ending in .md"
            return
        }
        viewModelScope.launch {
            val ok = withContext(Dispatchers.IO) {
                withUndo("Added to note", { it }) {
                    val capture = vault.readText(row.rel) ?: return@withUndo false
                    val before = vault.readText(target) ?: return@withUndo false
                    val moved = sortCapture(row.rel, capture, target, "note", "add to note") ?: return@withUndo false
                    val block = InboxActions.captureBlock(capture, moved)
                    val after = InboxActions.appendBlock(before, block)
                    if (!tracedWrite(target, after, "add to note", before)) {
                        vault.moveTo(moved, "Inbox", reason = "add to note (put back)")
                        return@withUndo false
                    }
                    true
                }
            }
            message = if (ok) "Added to ${target.removeSuffix(".md")}" else "Could not add to that note"
            refresh()
        }
    }

    // ---- Sign in with Cloudflare ----
    /** What the account sheet shows; null = closed. */
    sealed class AccountStep {
        data object Browser : AccountStep()
        data class Pick(val accounts: List<com.rohanw.kulasatchel.cloud.CloudflareSignIn.Account>) : AccountStep()
        data class Password(val name: String, val busy: Boolean = false, val error: String? = null) : AccountStep()
        data class Failed(val why: String) : AccountStep()
    }
    var accountStep by mutableStateOf<AccountStep?>(null)
    private var accountJob: kotlinx.coroutines.Job? = null
    private var accountFlow: com.rohanw.kulasatchel.cloud.CloudflareSignIn? = null
    private var accountNote: String? = null

    /** [open] shows Cloudflare's page in the browser. */
    fun signInCloudflare(open: (String) -> Unit) {
        closeAccount()
        val flow = com.rohanw.kulasatchel.cloud.CloudflareSignIn()
        accountFlow = flow
        accountStep = AccountStep.Browser
        accountJob = viewModelScope.launch {
            val r = withContext(Dispatchers.IO) { runCatching { flow.signIn { url -> viewModelScope.launch { open(url) } }; flow.accounts() } }
            if (accountFlow !== flow) return@launch
            r.onSuccess { list ->
                when (list.size) {
                    0 -> failAccount("That sign-in can't see a Cloudflare account. Try again, and choose your account on Cloudflare's page.")
                    1 -> pickAccount(list[0])
                    else -> accountStep = AccountStep.Pick(list)
                }
            }.onFailure { failAccount(it.message ?: "Couldn't sign in. Try again.") }
        }
    }

    fun pickAccount(a: com.rohanw.kulasatchel.cloud.CloudflareSignIn.Account) {
        val flow = accountFlow ?: return
        accountJob = viewModelScope.launch {
            val r = withContext(Dispatchers.IO) { runCatching { flow.readNote(a.id) }.also { flow.close() } }
            if (accountFlow !== flow) return@launch
            r.onSuccess { note ->
                if (note == null) failAccount("This Cloudflare account has no Kula in it yet. On your computer, open Kula, Settings, Online copy, and press Sign in with Cloudflare. Then sign in here.")
                else { accountNote = note; accountStep = AccountStep.Password(a.name) }
            }.onFailure { failAccount(it.message ?: "Couldn't read your account. Try again.") }
        }
    }

    fun finishAccount(password: String) {
        val step = accountStep as? AccountStep.Password ?: return
        val note = accountNote ?: return
        accountStep = step.copy(busy = true, error = null)
        viewModelScope.launch {
            val r = withContext(Dispatchers.Default) { runCatching { com.rohanw.kulasatchel.cloud.CloudAccount.unlock(note, password) } }
            if (accountStep !is AccountStep.Password) return@launch
            r.onSuccess { text ->
                closeAccount()
                pairFromScan(text)
                com.rohanw.kulasatchel.cloud.CardSyncWorker.runNow(getApplication())
            }.onFailure { accountStep = step.copy(busy = false, error = it.message) }
        }
    }

    private fun failAccount(why: String) { accountStep = AccountStep.Failed(why) }

    fun closeAccount() {
        val flow = accountFlow
        accountFlow = null; accountNote = null; accountStep = null
        accountJob?.cancel(); accountJob = null
        if (flow != null) Thread { flow.close() }.start()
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
                                BackupWorker.schedule(getApplication()); com.rohanw.kulasatchel.cloud.CardSyncWorker.schedule(getApplication())
                            } else {
                                live.pairFromPayload(part.text)
                            }
                        }.onSuccess { done += label }
                            .onFailure { failed += "$label: ${it.message ?: "couldn't pair"}" }
                    }
                }
                pairTick++
                com.rohanw.kulasatchel.clipboard.ClipLane.reconnect()
                val syncNote = if ("file sync" in done) " Tap Add device in Satchel Sync to finish connecting your vault." else ""
                message = when {
                    failed.isEmpty() -> "Paired: " + done.joinToString(" and ") + "." + syncNote
                    done.isEmpty() -> failed.first()
                    else -> "Paired " + done.joinToString(" and ") + ". " + failed.first()
                }
            }
        }
    }

    /**
     * File sync now uses Satchel's embedded Syncthing engine (shared `:syncthing` module).
     * Save the hint and open SyncActivity with the laptop's device ID pre-filled for one-tap Add device.
     */
    private fun applySyncHint(text: String) {
        val hint = com.rohanw.kulasatchel.cloud.PairingScan.syncHint(text)
            ?: throw IllegalArgumentException("That file-sync part has no valid Syncthing ID.")
        val app = getApplication<Application>()
        app.getSharedPreferences("satchel_sync_hint", android.content.Context.MODE_PRIVATE).edit()
            .putString("device_id", hint.deviceId).putString("folder_id", hint.folderId).putString("name", hint.name).apply()
        val cm = app.getSystemService(android.content.Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager
        cm.setPrimaryClip(android.content.ClipData.newPlainText("Syncthing device ID", hint.deviceId))
        openSync(hint.deviceId, hint.folderId, hint.name)
    }

    fun pairLive(payload: String) {
        viewModelScope.launch {
            val err = withContext(Dispatchers.IO) {
                runCatching { live.pairFromPayload(payload) }.exceptionOrNull()?.message
            }
            if (err == null) com.rohanw.kulasatchel.clipboard.ClipLane.reconnect()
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
                    BackupWorker.schedule(getApplication()); com.rohanw.kulasatchel.cloud.CardSyncWorker.schedule(getApplication())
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

    fun saveShare(why: String, saveVideo: Boolean = false, labelsRaw: String = "") {
        val draft = shareDraft ?: return
        val labels = InboxActions.parseLabelsField(labelsRaw)
        viewModelScope.launch {
            val dest = draft.destination
            val msg = withContext(Dispatchers.IO) {
                when {
                    dest.equals("Saved", ignoreCase = true) ->
                        if (savePageFromLink(draft.text, why)) "Saved for offline reading"
                        else "Saved offline — will send when the vault is ready"
                    dest.equals("Keep", ignoreCase = true) ||
                        dest.equals("To-do", ignoreCase = true) ||
                        dest.equals("Todo", ignoreCase = true) ||
                        dest.equals("Inbox", ignoreCase = true) ->
                        routeNewCapture(
                            draft.text, why, draft.streamUri, draft.mime,
                            preferredKind = null, labels = labels,
                            dest = when {
                                dest.equals("Keep", true) -> "keep"
                                dest.equals("To-do", true) || dest.equals("Todo", true) -> "todo"
                                else -> "inbox"
                            },
                        )
                    else -> routeNewCapture(
                        draft.text, why, draft.streamUri, draft.mime,
                        preferredKind = null, labels = labels, dest = "inbox",
                    )
                }
            }
            shareDraft = null
            message = msg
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
