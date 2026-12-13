package com.rohanw.kulasatchel.ai

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import com.rohanw.kulasatchel.vault.KeepFormat
import com.rohanw.kulasatchel.vault.SocialExtract
import com.rohanw.kulasatchel.vault.VaultAccess
import java.util.concurrent.TimeUnit

/** Reads a YouTube / Instagram / TikTok / X link and turns it into description + recipe / places / summary. */
object KeyInfo {
    data class Info(val markdown: String, val labels: List<String>, val title: String, val aiError: String? = null)

    fun platformLabel(platform: String): String = when (platform) {
        "youtube" -> "youtube"
        "instagram" -> "instagram"
        "tiktok" -> "tiktok"
        "x" -> "x"
        else -> ""
    }

    /** Auto-sort labels: the source, plus recipe / places when the model found them. */
    fun labelsFrom(markdown: String, platform: String): List<String> {
        val out = mutableListOf<String>()
        platformLabel(platform).takeIf { it.isNotEmpty() }?.let { out += it }
        if (Regex("(?im)^#{1,3}\\s*recipe").containsMatchIn(markdown)) out += "recipe"
        if (Regex("(?im)^#{1,3}\\s*places").containsMatchIn(markdown)) out += "places"
        return out
    }

    /** Blocking; call off the main thread. Null when the link isn't one of those sites or nothing could be read. */
    fun extract(ctx: Context, url: String, aiKey: String): Info? {
        val platform = SocialExtract.platformOf(url)
        if (platform == "other") return null
        var post = runCatching { SocialExtract.fetch(url) }.getOrNull()
        // Light read missed the spoken words (or the page entirely): let yt-dlp on the phone try.
        val geminiKey = aiKey.isNotBlank() && !aiKey.startsWith("sk-ant-")
        val needHeavy = post == null || (post.transcript.isBlank() && (geminiKey || post.platform == "youtube"))
        if (needHeavy) {
            val heavy = runCatching { YtDlpFetch.read(ctx, url, aiKey) }.getOrNull()
            if (heavy != null) {
                val light = post
                post = if (light == null) heavy else light.copy(
                    title = light.title.ifBlank { heavy.title },
                    author = light.author.ifBlank { heavy.author },
                    description = light.description.ifBlank { heavy.description },
                    transcript = heavy.transcript.ifBlank { light.transcript },
                    imageUrl = light.imageUrl.ifBlank { heavy.imageUrl },
                )
            }
        }
        val p = post ?: return null
        if (p.title.isBlank() && p.description.isBlank() && p.transcript.isBlank()) return null

        var err: String? = null
        if (aiKey.isNotBlank()) {
            val r = AiClient.complete(aiKey, SocialExtract.SYSTEM_PROMPT, SocialExtract.userPrompt(p))
            val md = r.getOrNull()?.trim().orEmpty()
            if (md.isNotEmpty()) return Info(withSource(md, p, url), labelsFrom(md, platform), SocialExtract.cleanTitle(p))
            err = r.exceptionOrNull()?.message
        }
        if (p.description.isBlank()) return null
        val md = withSource("## Description\n\n${p.description.trim()}", p, url)
        return Info(md, labelsFrom(md, platform), SocialExtract.cleanTitle(p), err)
    }

    private fun platformName(p: String) = when (p) {
        "youtube" -> "YouTube"
        "instagram" -> "Instagram"
        "tiktok" -> "TikTok"
        "x" -> "X"
        else -> p
    }

    /** Source line so the note says who posted it and links back to the original. */
    private fun withSource(md: String, p: SocialExtract.Post, url: String): String {
        val by = if (p.author.isNotBlank()) "${p.author} \u00B7 " else ""
        return "$by[Open on ${platformName(p.platform)}]($url)\n\n$md"
    }
}

/**
 * Runs after a share is saved: appends the key info to the saved note, swaps a bare-URL title for the
 * real one, and adds auto labels. WorkManager so it still finishes after the share screen is gone.
 */
class KeyInfoWorker(app: Context, params: WorkerParameters) : CoroutineWorker(app, params) {
    override suspend fun doWork(): Result {
        val rel = inputData.getString(KEY_REL) ?: return Result.failure()
        val url = inputData.getString(KEY_URL) ?: return Result.failure()
        val app = applicationContext
        val vault = VaultAccess(app)
        if (!vault.hasVault()) return Result.success()
        val info = KeyInfo.extract(app, url, AiPrefs(app).apiKey)
            ?: return if (runAttemptCount < 2) Result.retry() else Result.success()
        val current = vault.readText(rel) ?: return Result.success()
        if (current.contains(info.markdown.take(60))) return Result.success()

        val card = KeepFormat.parseCard(current)
        val rest = card.body.lines().dropWhile { it.isBlank() }.drop(1).joinToString("\n").trim()
        val titleIsUrl = card.title.startsWith("http", ignoreCase = true) ||
            Regex(""".+ on (Instagram|TikTok|X|Twitter):.*""").matches(card.title)
        val titleLine = if (titleIsUrl && info.title.isNotBlank()) info.title else null
        val body = buildString {
            if (titleLine != null) {
                append(titleLine)
                if (rest.isNotEmpty() && rest != card.title) append("\n\n").append(rest)
            } else {
                append(card.body.trimEnd())
            }
            append("\n\n").append(info.markdown)
        }
        var next = KeepFormat.withMarkdownBody(current, body)
        val labels = (card.labels + info.labels).distinct()
        if (labels != card.labels) next = KeepFormat.withLabels(next, labels)
        vault.writeExisting(rel, next, reason = "key info", before = current)
        return Result.success()
    }

    companion object {
        private const val KEY_REL = "rel"
        private const val KEY_URL = "url"

        fun enqueue(ctx: Context, rel: String, url: String) {
            val req = OneTimeWorkRequestBuilder<KeyInfoWorker>()
                .setInputData(workDataOf(KEY_REL to rel, KEY_URL to url))
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
                .build()
            WorkManager.getInstance(ctx.applicationContext).enqueue(req)
        }
    }
}
