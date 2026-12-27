package com.rohanw.kulasatchel.ai

import android.content.Context
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.rohanw.kulasatchel.vault.LinkBacklog
import com.rohanw.kulasatchel.vault.SavedFormat
import com.rohanw.kulasatchel.vault.VaultAccess
import kotlinx.coroutines.delay
import java.time.LocalDate
import java.util.concurrent.TimeUnit

/**
 * Goes back through saved reels, shorts and posts that were never read, a few at a time on Wi-Fi.
 * Signed out always: it sees what anyone without an account would. Two misses in a row end the visit.
 */
class LinkBacklogWorker(app: Context, params: WorkerParameters) : CoroutineWorker(app, params) {
    override suspend fun doWork(): Result {
        val app = applicationContext
        val vault = VaultAccess(app)
        if (!vault.hasVault()) return Result.success()
        val today = LocalDate.now().toString()
        val key = AiPrefs(app).apiKey
        var asked = 0
        var misses = 0

        suspend fun ask(url: String): KeyInfo.Info? {
            if (asked++ > 0) delay(GAP_MS)
            return KeyInfo.extract(app, url, key).also { misses = if (it == null) misses + 1 else 0 }
        }
        fun more() = asked < PER_VISIT && misses < 2

        for (dir in listOf("Inbox", "Keep")) {
            for (file in vault.listMarkdown(dir)) {
                if (!more()) return Result.success()
                val url = LinkBacklog.due(vault.readText(file.rel) ?: continue, today) ?: continue
                val info = ask(url)
                // Read again: the card may have been edited while the post was being fetched.
                val now = vault.readText(file.rel) ?: continue
                if (LinkBacklog.due(now, today) == null) continue
                val next = if (info == null) LinkBacklog.failed(now, today) else LinkBacklog.withInfo(now, info.markdown, info.title, info.labels)
                if (next != now) vault.writeExisting(file.rel, next, reason = "read saved link", before = now)
            }
        }

        val tries = app.getSharedPreferences("satchel_backlog", Context.MODE_PRIVATE)
        for (url in LinkBacklog.unreadLines(vault.readText(LinkBacklog.TO_READ).orEmpty())) {
            if (!more()) return Result.success()
            val (n, day) = tries.getString(url, null)?.split('|') ?: listOf("0", "")
            if (n.toInt() >= LinkBacklog.MAX_TRIES || day == today) continue
            val info = ask(url)
            if (info == null) {
                tries.edit().putString(url, "${n.toInt() + 1}|$today").apply()
                continue
            }
            val (rel, page) = SavedFormat.savedPageNote(info.title, info.markdown, url, "", vault.deviceTag)
            if (!vault.createNew(rel, page, reason = "read saved link")) continue
            val note = vault.readText(LinkBacklog.TO_READ) ?: continue
            LinkBacklog.nameLines(note, url, info.title, info.labels)?.let { vault.writeExisting(LinkBacklog.TO_READ, it, reason = "read saved link", before = note) }
            tries.edit().remove(url).apply()
        }
        return Result.success()
    }

    companion object {
        private const val PER_VISIT = 4
        private const val GAP_MS = 25_000L

        fun schedule(context: Context) {
            // Wi-Fi only: a reel with no caption is downloaded once so its words can be written out.
            val quiet = Constraints.Builder().setRequiredNetworkType(NetworkType.UNMETERED).setRequiresBatteryNotLow(true).build()
            val req = PeriodicWorkRequestBuilder<LinkBacklogWorker>(2, TimeUnit.HOURS).setConstraints(quiet).build()
            WorkManager.getInstance(context).enqueueUniquePeriodicWork("link-backlog", ExistingPeriodicWorkPolicy.KEEP, req)
        }
    }
}
