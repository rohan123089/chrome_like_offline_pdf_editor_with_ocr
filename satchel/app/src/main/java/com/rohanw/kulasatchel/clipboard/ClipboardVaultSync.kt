package com.rohanw.kulasatchel.clipboard

import com.rohanw.kulasatchel.vault.VaultAccess

/**
 * Best-effort mirror of the ring into `.kula/shared-clipboard.md` so Syncthing
 * can move history when Live WebView clipboard mode isn’t up yet.
 */
object ClipboardVaultSync {
    const val REL = ".kula/shared-clipboard.md"

    fun push(vault: VaultAccess?, store: ClipboardHistoryStore) {
        val v = vault ?: return
        val json = store.snapshotJson()
        val pretty = runCatching {
            val o = org.json.JSONObject(json)
            o.toString(2) + "\n"
        }.getOrDefault(json)
        if (!v.writeExisting(REL, pretty, reason = "clipboard sync")) {
            v.createNew(REL, pretty, reason = "clipboard sync")
        }
    }
}
