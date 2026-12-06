package com.rohanw.kulasatchel.cloud

import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.BatteryManager
import android.provider.MediaStore
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import com.rohanw.kulasatchel.vault.VaultAccess
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/** Uploads vault + optional media categories when Wi‑Fi + charging (or force). */
class BackupWorker(app: Context, params: WorkerParameters) : CoroutineWorker(app, params) {
    override suspend fun doWork(): Result {
        val force = inputData.getBoolean(KEY_FORCE, false)
        val pairing = CloudPairing(applicationContext)
        val prefs = BackupPrefs(applicationContext)
        if (!pairing.isPaired) {
            prefs.lastStatus = "Online copy not set up"
            return Result.success()
        }
        val wifi = onWifi(applicationContext)
        val charging = isCharging(applicationContext)
        if (!BackupGate.mayUpload(wifi, charging, force)) {
            prefs.lastStatus = BackupGate.reasonBlocked(wifi, charging)
            return Result.retry()
        }
        val filesKey = pairing.filesKey() ?: run {
            prefs.lastStatus = "Online copy not set up"
            return Result.success()
        }
        val client = pairing.clientOrNull() ?: run {
            prefs.lastStatus = "Reconnect — connector missing"
            return Result.failure()
        }
        return try {
            prefs.progressRunning = true
            prefs.lastStatus = "Backing up…"
            val sealedMan = runCatching { client.getManifestFile() }.getOrNull()
            val manifest = CloudFiles.openManifest(filesKey, sealedMan)
            val entries = manifest.optJSONObject("entries") ?: JSONObject().also { manifest.put("entries", it) }
            var uploaded = 0L
            val vault = VaultAccess(applicationContext)
            val jobs = mutableListOf<Pair<String, () -> ByteArray?>>()
            if (prefs.includeVault && vault.hasVault()) {
                for (folder in listOf("Inbox", "Keep", "Todo", "Saved")) {
                    for (f in vault.listMarkdown(folder)) {
                        jobs += f.rel to {
                            applicationContext.contentResolver.openInputStream(f.uri)?.use { it.readBytes() }
                        }
                    }
                }
            }
            if (prefs.includeScreenshots) {
                for ((name, uri) in screenshotsQuery()) {
                    jobs += "Screenshots/$name" to {
                        applicationContext.contentResolver.openInputStream(uri)?.use { it.readBytes() }
                    }
                }
            }
            if (prefs.includeCamera) {
                for ((name, uri) in cameraQuery()) {
                    jobs += "Camera/$name" to {
                        applicationContext.contentResolver.openInputStream(uri)?.use { it.readBytes() }
                    }
                }
            }
            prefs.progressTotal = jobs.size.coerceAtLeast(1)
            prefs.progressDone = 0
            setProgress(workDataOf(KEY_DONE to 0, KEY_TOTAL to prefs.progressTotal))
            for ((i, job) in jobs.withIndex()) {
                val (rel, loader) = job
                val bytes = loader()
                if (bytes != null) {
                    uploaded += uploadBytes(client, filesKey, entries, rel, bytes)
                }
                prefs.progressDone = i + 1
                prefs.lastStatus = "Backing up ${i + 1} of ${jobs.size}"
                setProgress(workDataOf(KEY_DONE to (i + 1), KEY_TOTAL to jobs.size))
            }
            client.putManifestFile(CloudFiles.sealManifest(filesKey, manifest))
            prefs.lastBytes = uploaded
            prefs.lastStatus = if (uploaded == 0L) "Up to date" else "Backed up ${uploaded / 1024} KB"
            prefs.overQuota = false
            prefs.clearProgress()
            Result.success()
        } catch (e: Exception) {
            prefs.clearProgress()
            val msg = e.message.orEmpty()
            if (msg.contains("413") || msg.contains("quota", ignoreCase = true)) {
                prefs.overQuota = true
                prefs.lastStatus = "Photos may be over the free tier — pause Camera for now"
            } else {
                prefs.lastStatus = "Backup failed — reconnect if this keeps happening"
            }
            Result.retry()
        }
    }

    private fun uploadBytes(
        client: CloudClient,
        filesKey: ByteArray,
        entries: JSONObject,
        rel: String,
        bytes: ByteArray,
    ): Long {
        val sha = Seal.sha256Hex(bytes)
        val id = CloudFiles.fileIdFor(filesKey, sha)
        val existing = entries.optJSONObject(rel)
        if (existing != null && existing.optString("sha") == sha) return 0L
        for ((name, sealed) in CloudFiles.sealChunks(filesKey, id, bytes)) {
            client.putBlob(name, sealed)
        }
        entries.put(
            rel,
            JSONObject()
                .put("id", id)
                .put("sha", sha)
                .put("size", bytes.size)
                .put("chunks", CloudFiles.chunkCount(bytes.size.toLong())),
        )
        return bytes.size.toLong()
    }

    private fun uploadMediaBucket(
        client: CloudClient,
        filesKey: ByteArray,
        entries: JSONObject,
        folder: String,
        uris: List<Pair<String, android.net.Uri>>,
    ): Long {
        var n = 0L
        for ((name, uri) in uris.take(40)) {
            val bytes = applicationContext.contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: continue
            n += uploadBytes(client, filesKey, entries, "$folder/$name", bytes)
        }
        return n
    }

    private fun screenshotsQuery(): List<Pair<String, android.net.Uri>> {
        val out = mutableListOf<Pair<String, android.net.Uri>>()
        val projection = arrayOf(MediaStore.Images.Media._ID, MediaStore.Images.Media.DISPLAY_NAME)
        val sel = "${MediaStore.Images.Media.RELATIVE_PATH} LIKE ?"
        applicationContext.contentResolver.query(
            MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
            projection,
            sel,
            arrayOf("%Screenshot%"),
            "${MediaStore.Images.Media.DATE_ADDED} DESC",
        )?.use { c ->
            val idI = c.getColumnIndexOrThrow(MediaStore.Images.Media._ID)
            val nameI = c.getColumnIndexOrThrow(MediaStore.Images.Media.DISPLAY_NAME)
            while (c.moveToNext() && out.size < 40) {
                val id = c.getLong(idI)
                val name = c.getString(nameI) ?: "shot-$id.jpg"
                val uri = android.content.ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, id)
                out += name to uri
            }
        }
        return out
    }

    private fun cameraQuery(): List<Pair<String, android.net.Uri>> {
        val out = mutableListOf<Pair<String, android.net.Uri>>()
        val projection = arrayOf(MediaStore.Images.Media._ID, MediaStore.Images.Media.DISPLAY_NAME)
        val sel = "${MediaStore.Images.Media.RELATIVE_PATH} LIKE ?"
        applicationContext.contentResolver.query(
            MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
            projection,
            sel,
            arrayOf("%DCIM%"),
            "${MediaStore.Images.Media.DATE_ADDED} DESC",
        )?.use { c ->
            val idI = c.getColumnIndexOrThrow(MediaStore.Images.Media._ID)
            val nameI = c.getColumnIndexOrThrow(MediaStore.Images.Media.DISPLAY_NAME)
            while (c.moveToNext() && out.size < 20) {
                val id = c.getLong(idI)
                val name = c.getString(nameI) ?: "cam-$id.jpg"
                val uri = android.content.ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, id)
                out += name to uri
            }
        }
        return out
    }

    companion object {
        const val UNIQUE = "satchel-cloud-backup"
        const val KEY_FORCE = "force"
        const val KEY_DONE = "done"
        const val KEY_TOTAL = "total"

        fun schedule(context: Context) {
            val periodic = PeriodicWorkRequestBuilder<BackupWorker>(12, TimeUnit.HOURS).build()
            WorkManager.getInstance(context).enqueueUniquePeriodicWork(
                UNIQUE,
                ExistingPeriodicWorkPolicy.KEEP,
                periodic,
            )
        }

        fun runNow(context: Context, force: Boolean = true) {
            val req = OneTimeWorkRequestBuilder<BackupWorker>()
                .setInputData(workDataOf(KEY_FORCE to force))
                .build()
            WorkManager.getInstance(context).enqueueUniqueWork(
                "$UNIQUE-now",
                ExistingWorkPolicy.REPLACE,
                req,
            )
        }

        fun onWifi(ctx: Context): Boolean {
            val cm = ctx.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
            val net = cm.activeNetwork ?: return false
            val caps = cm.getNetworkCapabilities(net) ?: return false
            return caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
        }

        fun isCharging(ctx: Context): Boolean {
            val intent = ctx.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
            val status = intent?.getIntExtra(BatteryManager.EXTRA_STATUS, -1) ?: return false
            return status == BatteryManager.BATTERY_STATUS_CHARGING ||
                status == BatteryManager.BATTERY_STATUS_FULL
        }
    }
}
