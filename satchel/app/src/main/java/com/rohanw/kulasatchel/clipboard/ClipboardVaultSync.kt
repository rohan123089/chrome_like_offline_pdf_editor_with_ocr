package com.rohanw.kulasatchel.clipboard

import com.rohanw.kulasatchel.vault.VaultAccess
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * Bidirectional mirror of the clipboard ring with `.kula/shared-clipboard.md`
 * (same file desktop Live / Syncthing use). Merge by id, newer `t` wins; prune 7 days.
 * Image bytes live under `.kula/clipboard-blobs/`.
 */
object ClipboardVaultSync {
    const val REL = ".kula/shared-clipboard.md"
    const val BLOB_DIR = ".kula/clipboard-blobs"

    /** Pull vault → local, then push local → vault (merge both ways). */
    fun sync(vault: VaultAccess?, store: ClipboardHistoryStore, imageDir: File) {
        val v = vault ?: return
        if (!v.hasVault()) return
        pull(v, store, imageDir)
        push(v, store)
    }

    fun push(vault: VaultAccess?, store: ClipboardHistoryStore) {
        val v = vault ?: return
        if (!v.hasVault()) return
        val items = store.list()
        val arr = JSONArray()
        val patched = ArrayList<ClipItem>(items.size)
        for (it in items) {
            var next = it
            if (it.kind == "image" && it.localPath.isNotBlank()) {
                val file = File(it.localPath)
                if (file.isFile) {
                    val name = file.name.ifBlank { "${it.id}.jpg" }
                    val rel = "$BLOB_DIR/$name"
                    if (v.uriFor(rel) == null) {
                        runCatching { v.writeBytes(rel, file.readBytes()) }
                    }
                    if (it.blobRel != rel || it.imagePlaceholder) {
                        next = it.copy(blobRel = rel, imagePlaceholder = false)
                    }
                }
            }
            patched.add(next)
            arr.put(
                ClipboardHistoryStore.toJson(next).apply {
                    remove("localPath")
                    remove("imagePlaceholder")
                },
            )
        }
        if (patched != items) store.replaceAll(patched)
        val pretty = JSONObject().put("v", 1).put("items", arr).toString(2) + "\n"
        val existing = v.readText(REL)
        if (existing != null) {
            // Merge again against vault before write so a concurrent desktop edit isn't clobbered.
            val remote = parseItems(existing)
            val merged = merge(patched, remote)
            val out = JSONArray()
            for (it in merged) {
                out.put(
                    ClipboardHistoryStore.toJson(it).apply {
                        remove("localPath")
                        remove("imagePlaceholder")
                    },
                )
            }
            val body = JSONObject().put("v", 1).put("items", out).toString(2) + "\n"
            store.replaceAll(merged)
            v.writeExisting(REL, body, reason = "clipboard sync", before = existing)
        } else {
            v.createNew(REL, pretty, reason = "clipboard sync")
        }
    }

    fun pull(vault: VaultAccess, store: ClipboardHistoryStore, imageDir: File) {
        val text = vault.readText(REL) ?: return
        val remote = parseItems(text)
        if (remote.isEmpty()) return
        imageDir.mkdirs()
        val hydrated = remote.map { it ->
            if (it.kind != "image" || it.blobRel.isBlank()) return@map it
            if (it.localPath.isNotBlank() && File(it.localPath).isFile) return@map it
            val bytes = vault.readBytes(it.blobRel) ?: return@map it
            val name = it.blobRel.substringAfterLast('/').ifBlank { "${it.id}.jpg" }
            val dest = File(imageDir, name)
            if (!dest.exists()) dest.writeBytes(bytes)
            it.copy(localPath = dest.absolutePath, imagePlaceholder = false)
        }
        val local = store.list()
        store.replaceAll(merge(local, hydrated))
    }

    fun merge(local: List<ClipItem>, remote: List<ClipItem>): List<ClipItem> {
        val byId = LinkedHashMap<String, ClipItem>()
        for (it in remote + local) {
            if (it.id.isBlank()) continue
            val prev = byId[it.id]
            if (prev == null || it.t >= prev.t) byId[it.id] = it
        }
        val cut = System.currentTimeMillis() - ClipboardHistoryStore.WEEK_MS
        return byId.values
            .filter { it.t >= cut }
            .sortedByDescending { it.t }
    }

    fun parseItems(text: String): List<ClipItem> =
        runCatching {
            val root = JSONObject(text.trim().ifBlank { """{"v":1,"items":[]}""" })
            val arr = root.optJSONArray("items") ?: JSONArray()
            buildList {
                for (i in 0 until arr.length()) {
                    val o = arr.optJSONObject(i) ?: continue
                    add(ClipboardHistoryStore.fromJson(o))
                }
            }
        }.getOrDefault(emptyList())
}
