package com.rohanw.kulasatchel.ai

import android.content.Context
import com.rohanw.kulasatchel.vault.SocialExtract
import com.yausername.youtubedl_android.YoutubeDL
import com.yausername.youtubedl_android.YoutubeDLRequest
import java.io.File
import java.util.UUID

/**
 * yt-dlp running on the phone (open-source, free, uses the phone's own connection).
 * Used when the light page reads can't get a transcript: pulls subtitles, or — with a free
 * Gemini key — downloads the short clip and transcribes what is said.
 */
object YtDlpFetch {
    private var ready = false
    private const val WEEK_MS = 7L * 24 * 60 * 60 * 1000

    private fun ensureReady(ctx: Context): Boolean = synchronized(this) {
        if (ready) return true
        ready = runCatching { YoutubeDL.getInstance().init(ctx.applicationContext) }.isSuccess
        ready
    }

    /** Sites change often; refresh yt-dlp itself at most once a week (needs network, failure is fine). */
    private fun maybeUpdate(ctx: Context) {
        val prefs = ctx.getSharedPreferences("satchel_ytdlp", Context.MODE_PRIVATE)
        val last = prefs.getLong("last_update", 0L)
        if (System.currentTimeMillis() - last < WEEK_MS) return
        runCatching { YoutubeDL.getInstance().updateYoutubeDL(ctx.applicationContext) }
            .onSuccess { prefs.edit().putLong("last_update", System.currentTimeMillis()).apply() }
    }

    /** Blocking; call off the main thread. Null when yt-dlp can't read the link at all. */
    fun read(ctx: Context, url: String, aiKey: String): SocialExtract.Post? {
        if (!ensureReady(ctx)) return null
        maybeUpdate(ctx)
        val dir = File(ctx.cacheDir, "ytdlp").apply { mkdirs() }
        val id = UUID.randomUUID().toString().take(8)
        fun mine(): List<File> = dir.listFiles { f -> f.name.startsWith(id) }?.toList().orEmpty()
        val out = "${dir.absolutePath}/$id.%(ext)s"
        val yt = YoutubeDL.getInstance()
        try {
            val info = runCatching { yt.getInfo(YoutubeDLRequest(url).addOption("--no-playlist")) }.getOrNull()

            // 1) Subtitles / auto-captions (free, tiny).
            runCatching {
                yt.execute(
                    YoutubeDLRequest(url)
                        .addOption("--no-playlist")
                        .addOption("--skip-download")
                        .addOption("--write-subs")
                        .addOption("--write-auto-subs")
                        .addOption("--sub-langs", "en.*,en")
                        .addOption("--sub-format", "vtt")
                        .addOption("-o", out),
                )
            }
            var transcript = mine().filter { it.name.endsWith(".vtt") }.minByOrNull { it.name }
                ?.let { SocialExtract.parseVtt(it.readText()) }.orEmpty()

            // 2) No captions (most reels): download the short clip and let the free Gemini key transcribe it.
            val geminiKey = aiKey.isNotBlank() && !aiKey.startsWith("sk-ant-")
            val seconds = info?.duration ?: 0
            if (transcript.isBlank() && geminiKey && seconds in 1..240) {
                runCatching {
                    yt.execute(
                        YoutubeDLRequest(url)
                            .addOption("--no-playlist")
                            .addOption("-f", "b[ext=mp4]/b")
                            .addOption("--max-filesize", "18M")
                            .addOption("-o", out),
                    )
                }
                val media = mine().firstOrNull { !it.name.endsWith(".vtt") && !it.name.endsWith(".part") }
                if (media != null && media.length() in 1..18_000_000) {
                    transcript = GeminiClient.transcribe(aiKey, media.readBytes(), mimeFor(media)).getOrNull().orEmpty()
                }
            }

            val post = SocialExtract.Post(
                platform = SocialExtract.platformOf(url),
                title = info?.title.orEmpty(),
                author = info?.uploader.orEmpty(),
                description = info?.description.orEmpty(),
                transcript = transcript,
                imageUrl = info?.thumbnail.orEmpty(),
            )
            return post.takeIf { it.title.isNotBlank() || it.description.isNotBlank() || it.transcript.isNotBlank() }
        } finally {
            mine().forEach { runCatching { it.delete() } }
        }
    }

    private fun mimeFor(f: File): String = when (f.extension.lowercase()) {
        "mp4", "m4v" -> "video/mp4"
        "webm" -> "video/webm"
        "m4a", "aac" -> "audio/aac"
        "mp3" -> "audio/mpeg"
        else -> "video/mp4"
    }
}
