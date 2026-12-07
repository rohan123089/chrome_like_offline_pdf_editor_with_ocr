package com.rohanw.kulasatchel.clipboard

import com.rohanw.kulasatchel.vault.VaultAccess
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * Mirror the ring into `.kula/shared-clipboard.md` and copy image bytes into
 * `.kula/clipboard-blobs/` so Syncthing / desktop Live can show real thumbs.
 */
object ClipboardVaultSync {
    const val REL = ".kula/shared-clipboard.md"
    const val BLOB_DIR = ".kula/clipboard-blobs"

    fun push(vault: VaultAccess?, store: ClipboardHistoryStore) {
        val v = vault ?: return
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
        if (!v.writeExisting(REL, pretty, reason = "clipboard sync")) {
            v.createNew(REL, pretty, reason = "clipboard sync")
        }
    }
}
