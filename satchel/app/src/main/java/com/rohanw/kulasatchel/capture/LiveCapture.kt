package com.rohanw.kulasatchel.capture

import android.content.Context
import android.media.MediaRecorder
import android.net.Uri
import android.os.Build
import androidx.core.content.FileProvider
import java.io.File

/** Cache files for TakePicture / MediaRecorder → then copied into the vault on Keep it. */
object LiveCapture {
    fun photoUri(context: Context): Uri {
        val dir = File(context.cacheDir, "capture").also { it.mkdirs() }
        val file = File(dir, "photo-${System.currentTimeMillis()}.jpg")
        return FileProvider.getUriForFile(context, "${context.packageName}.files", file)
    }

    fun audioFile(context: Context): File {
        val dir = File(context.cacheDir, "capture").also { it.mkdirs() }
        return File(dir, "voice-${System.currentTimeMillis()}.m4a")
    }

    fun audioUri(context: Context, file: File): Uri =
        FileProvider.getUriForFile(context, "${context.packageName}.files", file)

    class Recorder(private val context: Context) {
        private var recorder: MediaRecorder? = null
        private var file: File? = null
        var recording: Boolean = false
            private set

        fun start(): Boolean {
            stop()
            val out = audioFile(context)
            file = out
            val r = if (Build.VERSION.SDK_INT >= 31) MediaRecorder(context) else @Suppress("DEPRECATION") MediaRecorder()
            return try {
                r.setAudioSource(MediaRecorder.AudioSource.MIC)
                r.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
                r.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
                r.setOutputFile(out.absolutePath)
                r.prepare()
                r.start()
                recorder = r
                recording = true
                true
            } catch (_: Exception) {
                runCatching { r.release() }
                recording = false
                false
            }
        }

        fun stop(): Uri? {
            val r = recorder ?: return null
            val out = file
            return try {
                r.stop()
                r.release()
                recording = false
                recorder = null
                out?.let { audioUri(context, it) }
            } catch (_: Exception) {
                runCatching { r.release() }
                recording = false
                recorder = null
                null
            }
        }
    }
}
