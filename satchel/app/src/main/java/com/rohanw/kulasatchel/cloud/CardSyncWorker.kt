package com.rohanw.kulasatchel.cloud

import android.content.Context
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.rohanw.kulasatchel.vault.VaultAccess
import com.rohanw.kulasatchel.clipboard.ClipLane
import org.json.JSONArray
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit

/**
 * Keeps Keep, Inbox and Todo the same as the laptop through the online copy, so it works when Syncthing is down.
 * Syncthing keeps doing its job; both end at the same files, so running both is harmless. Any network will do
 * (cards are tiny), unlike the big Wi-Fi-and-charging backup.
 */
class CardSyncWorker(app: Context, params: WorkerParameters) : CoroutineWorker(app, params) {
    override suspend fun doWork(): Result {
        val r = CardSyncRunner.runOnce(applicationContext)
        val n = CardSyncRunner.runNotes(applicationContext)
        return if (r.error != null || n.error != null) Result.retry() else Result.success()
    }

    companion object {
        private const val UNIQUE = "satchel-card-sync"
        private val online = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()

        /** Every 15 minutes in the background (Android's shortest). */
        fun schedule(context: Context) {
            val periodic = PeriodicWorkRequestBuilder<CardSyncWorker>(15, TimeUnit.MINUTES).setConstraints(online).build()
            WorkManager.getInstance(context).enqueueUniquePeriodicWork(UNIQUE, ExistingPeriodicWorkPolicy.KEEP, periodic)
        }

        fun runNow(context: Context) {
            val req = OneTimeWorkRequestBuilder<CardSyncWorker>().setConstraints(online).build()
            WorkManager.getInstance(context).enqueueUniqueWork("$UNIQUE-now", ExistingWorkPolicy.REPLACE, req)
        }
    }
}

/** One round of [CardSync] against this phone's vault folder. Used by the worker and by the app when it opens. */
object CardSyncRunner {
    data class Outcome(val result: CardSync.Result?, val error: String?, val skipped: Boolean = false)

    private const val SETTLE_MS = 700L
    /** Searchable updates cost Cloudflare writes, so live ones have a daily limit (the laptop has its own). */
    private const val LIVE_RECORDS_PER_DAY = 800
    private val soonLane = Executors.newSingleThreadScheduledExecutor()
    private var pending: ScheduledFuture<*>? = null

    /** Set by the open screen: something new arrived in the folder. Called on a background thread. */
    @Volatile var onArrived: (() -> Unit)? = null

    /** Sync shortly; many calls in a row make one round. */
    @Synchronized
    fun soon(context: Context, delayMs: Long = SETTLE_MS) {
        val app = context.applicationContext
        pending?.cancel(false)
        pending = soonLane.schedule({
            val r = runOnce(app).result
            if (r != null && r.downloaded + r.removed + r.conflicts + r.merged > 0) onArrived?.invoke()
        }, delayMs, TimeUnit.MILLISECONDS)
    }

    fun changedHere(context: Context, rel: String) {
        if (CardSync.inScope(rel)) soon(context)
        else if (rel.endsWith(".md", ignoreCase = true) && !rel.startsWith("_") && !rel.startsWith(".")) notesSoon(context)
    }

    // ---- notes in the other folders ----
    private const val NOTES_SETTLE_MS = 4_000L
    private const val NOTES_GAP_MS = 30_000L // looking through every folder takes a moment, so never back to back
    private val notesLane = Executors.newSingleThreadScheduledExecutor()
    private var notesPending: ScheduledFuture<*>? = null
    private val notesLock = Any()
    @Volatile private var notesAt = 0L

    @Synchronized
    fun notesSoon(context: Context) {
        val app = context.applicationContext
        notesPending?.cancel(false)
        val wait = maxOf(NOTES_SETTLE_MS, notesAt + NOTES_GAP_MS - System.currentTimeMillis())
        notesPending = notesLane.schedule({
            val r = runNotes(app).result
            if (r != null && r.downloaded + r.removed + r.conflicts + r.merged > 0) onArrived?.invoke()
        }, wait, TimeUnit.MILLISECONDS)
    }

    /** One round for the notes. Does nothing until a computer signed in to the same account says which folders to share. */
    fun runNotes(context: Context): Outcome = synchronized(notesLock) {
        val pairing = CloudPairing(context)
        val vault = VaultAccess(context)
        if (!pairing.isPaired || !vault.hasVault()) return Outcome(null, null, skipped = true)
        val filesKey = pairing.filesKey() ?: return Outcome(null, null, skipped = true)
        val client = pairing.clientOrNull() ?: return Outcome(null, null, skipped = true)
        // Kept beside the app's files, not in the vault: thousands of notes are too much for preferences. Another account or folder starts clean.
        val id = Seal.sha256Hex((pairing.connectorUrl + "\n" + vault.treeUri).toByteArray()).take(16)
        val store = java.io.File(context.filesDir, "note-sync-$id.json")
        val state = CardSync.State.fromJson(runCatching { store.readText() }.getOrNull())
        try {
            val r = CardSync.runNotes(VaultCardFiles(vault), CloudBlobs(client), filesKey, state)
            if (r.published) ClipLane.nudgeCards()
            Outcome(r, null)
        } catch (e: Exception) {
            Outcome(null, e.message ?: "Note sync failed")
        } finally {
            notesAt = System.currentTimeMillis()
            runCatching {
                val tmp = java.io.File(store.path + ".tmp"); tmp.writeText(state.toJson()); tmp.renameTo(store)
            }
        }
    }

    fun runOnce(context: Context): Outcome = synchronized(roundLock) { round(context) }
    private val roundLock = Any()

    private fun round(context: Context): Outcome {
        val pairing = CloudPairing(context)
        val vault = VaultAccess(context)
        if (!pairing.isPaired || !vault.hasVault()) return Outcome(null, null, skipped = true)
        val filesKey = pairing.filesKey() ?: return Outcome(null, null, skipped = true)
        val client = pairing.clientOrNull() ?: return Outcome(null, null, skipped = true)
        val prefs = context.getSharedPreferences("satchel_card_sync", Context.MODE_PRIVATE)
        val state = CardSync.State.fromJson(prefs.getString("state", null))
        return try {
            val res = CardSync.run(VaultCardFiles(vault), CloudBlobs(client), filesKey, state)
            prefs.edit().putString("state", state.toJson()).putLong("last_ok", System.currentTimeMillis()).remove("error").apply()
            if (res.published) ClipLane.nudgeCards()
            runCatching { pushSearchable(context, pairing, client, vault, res) } // the laptop's backup covers a miss
            Outcome(res, null)
        } catch (e: Exception) {
            // keep what was learned even when the round stopped half way
            prefs.edit().putString("state", state.toJson()).putString("error", e.message.orEmpty()).apply()
            Outcome(null, e.message ?: "Card sync failed")
        }
    }

    /** Lets Claude find what was just written here even with the laptop off, in the folders the laptop opened to it. */
    private fun pushSearchable(context: Context, pairing: CloudPairing, client: CloudClient, vault: VaultAccess, res: CardSync.Result) {
        fun ok(rel: String) = rel.endsWith(".md", ignoreCase = true) && rel.substringBefore('/') in res.readable
        val changed = res.changed.filter(::ok)
        val gone = res.gone.filter(::ok)
        if (changed.isEmpty() && gone.isEmpty()) return
        val content = pairing.contentKey() ?: return
        val search = pairing.searchKey() ?: return
        val prefs = context.getSharedPreferences("satchel_card_sync", Context.MODE_PRIVATE)
        val day = System.currentTimeMillis() / 86_400_000L
        val used = if (prefs.getLong("live_day", 0L) == day) prefs.getInt("live_count", 0) else 0
        if (used + changed.size + gone.size > LIVE_RECORDS_PER_DAY) return
        prefs.edit().putLong("live_day", day).putInt("live_count", used + changed.size + gone.size).apply()
        val drop = JSONArray(gone.map { Readable.recordId(search, it) })
        if (changed.isEmpty()) client.pushRecords(JSONArray(), drop)
        changed.chunked(6).forEachIndexed { i, part ->
            val records = JSONArray()
            for (rel in part) {
                val bytes = vault.readBytes(rel) ?: continue
                records.put(Readable.build(content, search, rel, String(bytes, Charsets.UTF_8), System.currentTimeMillis(), bytes.size.toLong()))
            }
            client.pushRecords(records, if (i == 0) drop else JSONArray())
        }
    }
}

private class CloudBlobs(private val c: CloudClient) : CardSync.Blobs {
    override fun put(id: String, bytes: ByteArray) = c.putBlob(id, bytes)
    override fun getOrNull(id: String): ByteArray? = c.getBlobOrNull(id)
}

private class VaultCardFiles(private val vault: VaultAccess) : CardSync.Files {
    override fun scan() = vault.scanTree(CardSync.ROOTS).map { CardSync.Found(it.rel, it.mtime, it.size) }
    override fun scanIn(folders: List<String>) =
        vault.scanTree(folders, skipPrivate = true).filter { it.rel.endsWith(".md", ignoreCase = true) }.map { CardSync.Found(it.rel, it.mtime, it.size) }
    override fun read(rel: String) = vault.readBytes(rel)
    override fun write(rel: String, bytes: ByteArray, mtime: Long): CardSync.Found? =
        vault.overwriteBytes(rel, bytes)?.let { CardSync.Found(rel, it.mtime, it.size) }
    override fun delete(rel: String) = vault.delete(rel, reason = null)
    override fun stash(sub: String, rel: String, bytes: ByteArray, now: Long) {
        val stamp = java.time.Instant.ofEpochMilli(now).toString().replace(":", "-").replace(".", "-")
        vault.writeBytes("_Quarantine/$sub/${stamp}__${rel.replace("/", "__")}", bytes)
    }
}
