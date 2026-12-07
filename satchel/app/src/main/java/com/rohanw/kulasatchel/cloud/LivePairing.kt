package com.rohanw.kulasatchel.cloud

import android.content.Context
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey

/**
 * Own-device Live (`kula-live-v1`) — separate from online-copy `kula-cloud-v1`.
 * Stores Sync Kit personal workspace id + key + relay in EncryptedSharedPreferences.
 */
class LivePairing(app: Context) {
    private val prefs = EncryptedSharedPreferences.create(
        app,
        "satchel_live_pair",
        MasterKey.Builder(app).setKeyScheme(MasterKey.KeyScheme.AES256_GCM).build(),
        EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
        EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
    )

    val isPaired: Boolean
        get() = !prefs.getString(KEY_ID, null).isNullOrBlank() &&
            !prefs.getString(KEY_B64, null).isNullOrBlank()

    var workspaceId: String
        get() = prefs.getString(KEY_ID, "").orEmpty()
        set(v) { prefs.edit().putString(KEY_ID, v.trim()).apply() }

    var keyB64: String
        get() = prefs.getString(KEY_B64, "").orEmpty()
        set(v) { prefs.edit().putString(KEY_B64, v.trim()).apply() }

    var relayUrl: String
        get() = prefs.getString(KEY_RELAY, "").orEmpty()
        set(v) { prefs.edit().putString(KEY_RELAY, v.trim().trimEnd('/')).apply() }

    var relayToken: String
        get() = prefs.getString(KEY_TOKEN, "").orEmpty()
        set(v) { prefs.edit().putString(KEY_TOKEN, v.trim()).apply() }

    var deviceLabel: String
        get() = prefs.getString(KEY_LABEL, "Phone").orEmpty().ifBlank { "Phone" }
        set(v) { prefs.edit().putString(KEY_LABEL, v.trim().ifBlank { "Phone" }).apply() }

    fun pairFromPayload(payload: String) {
        val lines = payload.lines().map { it.trim() }.filter { it.isNotEmpty() }
        require(lines.isNotEmpty()) { "Empty Live pairing payload" }
        val first = lines[0]
        require(first.equals("kula-live-v1", ignoreCase = true)) {
            if (first.startsWith("kula-live-v", ignoreCase = true)) {
                "Unknown Live pairing version \"$first\". Update Satchel or use kula-live-v1."
            } else if (first.startsWith("kula-cloud-v", ignoreCase = true)) {
                "That is an online-copy code (kula-cloud). Scan the one code from Settings → Sync & devices instead."
            } else {
                "Need a kula-live-v1 pairing code."
            }
        }
        require(lines.size >= 3) { "Live pairing needs workspace id and key." }
        workspaceId = lines[1]
        keyB64 = lines[2]
        if (lines.size >= 4) relayUrl = lines[3]
        if (lines.size >= 5) relayToken = lines[4]
        if (lines.size >= 6) deviceLabel = lines[5]
    }

    fun clear() {
        prefs.edit().clear().apply()
    }

    fun sessionBundle(relPath: String, fileId: String, kind: String = "note"): Map<String, String> = mapOf(
        "workspaceId" to workspaceId,
        "remoteWorkspaceId" to workspaceId,
        "fileId" to fileId,
        "relPath" to relPath,
        "kind" to kind,
        "keyB64" to keyB64,
        "relayUrl" to relayUrl,
        "relayToken" to relayToken,
        "displayName" to deviceLabel,
        "collabMode" to "personal",
    )

    companion object {
        private const val KEY_ID = "live_workspace_id"
        private const val KEY_B64 = "live_key_b64"
        private const val KEY_RELAY = "live_relay_url"
        private const val KEY_TOKEN = "live_relay_token"
        private const val KEY_LABEL = "live_device_label"
    }
}
