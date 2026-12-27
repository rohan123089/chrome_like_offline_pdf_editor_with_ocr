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
import java.util.concurrent.TimeUnit

/**
 * Keeps Keep, Inbox and Todo the same as the laptop through the online copy, so it works when Syncthing is down.
 * Syncthing keeps doing its job; both end at the same files, so running both is harmless. Any network will do
 * (cards are tiny), unlike the big Wi-Fi-and-charging backup.
 */
class CardSyncWorker(app: Context, params: WorkerParameters) : CoroutineWorker(app, params) {
    override suspend fun doWork(): Result {
        val r = CardSyncRunner.runOnce(applicationContext)
        return if (r.error != null) Result.retry() else Result.success()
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

    @Synchronized
    fun runOnce(context: Context): Outcome {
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
            Outcome(res, null)
        } catch (e: Exception) {
            // keep what was learned even when the round stopped half way
            prefs.edit().putString("state", state.toJson()).putString("error", e.message.orEmpty()).apply()
            Outcome(null, e.message ?: "Card sync failed")
        }
    }
}

private class CloudBlobs(private val c: CloudClient) : CardSync.Blobs {
    override fun put(id: String, bytes: ByteArray) = c.putBlob(id, bytes)
    override fun getOrNull(id: String): ByteArray? = c.getBlobOrNull(id)
}

private class VaultCardFiles(private val vault: VaultAccess) : CardSync.Files {
    override fun scan() = vault.scanTree(CardSync.ROOTS).map { CardSync.Found(it.rel, it.mtime, it.size) }
    override fun read(rel: String) = vault.readBytes(rel)
    override fun write(rel: String, bytes: ByteArray, mtime: Long): CardSync.Found? =
        vault.overwriteBytes(rel, bytes)?.let { CardSync.Found(rel, it.mtime, it.size) }
    override fun delete(rel: String) = vault.delete(rel, reason = null)
    override fun stash(sub: String, rel: String, bytes: ByteArray, now: Long) {
        val stamp = java.time.Instant.ofEpochMilli(now).toString().replace(":", "-").replace(".", "-")
        vault.writeBytes("_Quarantine/$sub/${stamp}__${rel.replace("/", "__")}", bytes)
    }
}
