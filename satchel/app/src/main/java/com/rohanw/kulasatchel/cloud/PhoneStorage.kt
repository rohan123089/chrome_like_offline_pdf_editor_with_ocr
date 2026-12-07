package com.rohanw.kulasatchel.cloud

import android.content.Context
import android.os.Environment
import android.os.StatFs
import android.provider.MediaStore
import com.rohanw.kulasatchel.vault.VaultAccess

data class StorageBreakdown(
    val vaultBytes: Long,
    val photosBytes: Long,
    val screenshotsBytes: Long,
    val videosBytes: Long,
    val freeBytes: Long,
    val totalBytes: Long,
    val statusByFolder: Map<String, String>,
    val onlineReady: Boolean,
)

object PhoneStorage {
    fun measure(ctx: Context, pairing: CloudPairing, vault: VaultAccess): StorageBreakdown {
        val vaultBytes = if (vault.hasVault()) {
            listOf("Inbox", "Keep", "Todo", "Saved").sumOf { dir ->
                vault.listMarkdown(dir).sumOf { f ->
                    runCatching {
                        ctx.contentResolver.openAssetFileDescriptor(f.uri, "r")?.use { it.length } ?: 0L
                    }.getOrDefault(0L)
                }
            }
        } else 0L

        val photos = mediaBytes(ctx, MediaStore.Images.Media.EXTERNAL_CONTENT_URI, "%DCIM%")
        val shots = mediaBytes(ctx, MediaStore.Images.Media.EXTERNAL_CONTENT_URI, "%Screenshot%")
        val videos = mediaBytes(ctx, MediaStore.Video.Media.EXTERNAL_CONTENT_URI, null)

        val stat = runCatching {
            StatFs(Environment.getDataDirectory().path)
        }.getOrNull()
        val free = stat?.availableBytes ?: 0L
        val total = stat?.totalBytes ?: 0L

        val status = linkedMapOf(
            "Vault notes" to if (vault.hasVault()) "On this phone" else "Not linked",
            "Photos" to "On this phone",
            "Screenshots" to "On this phone",
            "Videos" to "On this phone",
            "Apps" to "Not touched",
        )
        var onlineReady = false
        if (pairing.isPaired) {
            val key = pairing.filesKey()
            val client = pairing.clientOrNull()
            if (key != null && client != null) {
                runCatching {
                    val sealed = client.getManifestFile()
                    val man = CloudFiles.openManifest(key, sealed)
                    onlineReady = true
                    for (g in CloudFiles.breakdown(man)) {
                        status[g.folder] = "Also online · ${g.files} files"
                    }
                }
            } else {
                status["Online copy"] = "Reconnect"
            }
        } else {
            status["Online copy"] = "Not set up"
        }

        return StorageBreakdown(
            vaultBytes = vaultBytes,
            photosBytes = photos,
            screenshotsBytes = shots,
            videosBytes = videos,
            freeBytes = free,
            totalBytes = total,
            statusByFolder = status,
            onlineReady = onlineReady,
        )
    }

    fun onlineIds(pairing: CloudPairing): Set<String> {
        val key = pairing.filesKey() ?: return emptySet()
        val client = pairing.clientOrNull() ?: return emptySet()
        return runCatching {
            CloudFiles.entryIds(CloudFiles.openManifest(key, client.getManifestFile()))
        }.getOrDefault(emptySet())
    }

    fun localVaultCandidates(ctx: Context, vault: VaultAccess): List<FreeUpPolicy.Candidate> {
        if (!vault.hasVault()) return emptyList()
        val out = mutableListOf<FreeUpPolicy.Candidate>()
        for (folder in listOf("Inbox", "Keep", "Todo", "Saved")) {
            for (f in vault.listMarkdown(folder)) {
                val bytes = ctx.contentResolver.openInputStream(f.uri)?.use { it.readBytes() } ?: continue
                val sha = Seal.sha256Hex(bytes)
                out += FreeUpPolicy.Candidate(
                    rel = f.rel,
                    fileId = "",
                    sha = sha,
                    mtimeMs = f.mtime,
                    size = bytes.size.toLong(),
                    isNote = true,
                )
            }
        }
        return out
    }

    private fun mediaBytes(ctx: Context, uri: android.net.Uri, pathLike: String?): Long {
        var sum = 0L
        val projection = arrayOf(MediaStore.MediaColumns.SIZE)
        val sel = pathLike?.let { "${MediaStore.MediaColumns.RELATIVE_PATH} LIKE ?" }
        val args = pathLike?.let { arrayOf(it) }
        ctx.contentResolver.query(uri, projection, sel, args, null)?.use { c ->
            val sizeI = c.getColumnIndexOrThrow(MediaStore.MediaColumns.SIZE)
            while (c.moveToNext()) sum += c.getLong(sizeI)
        }
        return sum
    }

    fun formatBytes(n: Long): String = when {
        n >= 1_000_000_000 -> "%.1f GB".format(n / 1_000_000_000.0)
        n >= 1_000_000 -> "%.1f MB".format(n / 1_000_000.0)
        n >= 1_000 -> "%.0f KB".format(n / 1_000.0)
        else -> "$n B"
    }
}
