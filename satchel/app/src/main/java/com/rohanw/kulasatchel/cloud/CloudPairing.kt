package com.rohanw.kulasatchel.cloud

import android.content.Context
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import com.rohanw.kulasatchel.cloud.Keys as CloudKeys
import android.util.Base64

/**
 * Stores derived cloud keys + Worker connector in EncryptedSharedPreferences (never in the vault).
 */
class CloudPairing(app: Context) {
    private val prefs = EncryptedSharedPreferences.create(
        app,
        "satchel_cloud_pair",
        MasterKey.Builder(app).setKeyScheme(MasterKey.KeyScheme.AES256_GCM).build(),
        EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
        EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
    )

    val isPaired: Boolean
        get() = prefs.contains(KEY_FILES) && !prefs.getString(KEY_BASE, null).isNullOrBlank()

    var connectorUrl: String
        get() = prefs.getString(KEY_BASE, "").orEmpty()
        set(value) { prefs.edit().putString(KEY_BASE, value.trim()).apply() }

    var connectorToken: String
        get() = prefs.getString(KEY_TOKEN, "").orEmpty()
        set(value) { prefs.edit().putString(KEY_TOKEN, value.trim()).apply() }

    fun pairFromRecovery(recoveryKey: String) {
        val master = CloudKeys.fromRecovery(recoveryKey)
        val bundle = CloudKeys.deriveAll(master)
        prefs.edit()
            .putString(KEY_FILES, b64(bundle.files))
            .putString(KEY_CONTENT, b64(bundle.content))
            .putString(KEY_SEARCH, b64(bundle.search))
            .apply()
    }

    /** QR / paste payload: lines `kula-cloud-v1`, recovery, base URL, ingest token. */
    fun pairFromPayload(payload: String) {
        val lines = payload.lines().map { it.trim() }.filter { it.isNotEmpty() }
        require(lines.isNotEmpty()) { "Empty pairing payload" }
        val first = lines[0]
        val start = when {
            first.equals("kula-cloud-v1", ignoreCase = true) -> 1
            first.startsWith("kula-cloud-v", ignoreCase = true) ->
                throw IllegalArgumentException("Unknown pairing version \"$first\". Update Satchel or use a kula-cloud-v1 code.")
            else -> 0
        }
        require(lines.size - start >= 1) { "Need a recovery key" }
        pairFromRecovery(lines[start])
        if (lines.size - start >= 2) connectorUrl = lines[start + 1]
        if (lines.size - start >= 3) connectorToken = lines[start + 2]
    }

    /** Keys for the searchable copy (what Claude can read). */
    fun contentKey(): ByteArray? = prefs.getString(KEY_CONTENT, null)?.let { Base64.decode(it, Base64.DEFAULT) }
    fun searchKey(): ByteArray? = prefs.getString(KEY_SEARCH, null)?.let { Base64.decode(it, Base64.DEFAULT) }

    fun filesKey(): ByteArray? = prefs.getString(KEY_FILES, null)?.let { Base64.decode(it, Base64.DEFAULT) }

    fun clear() {
        prefs.edit().clear().apply()
    }

    fun clientOrNull(): CloudClient? {
        val url = connectorUrl
        val token = connectorToken
        if (url.isBlank() || token.isBlank()) return null
        return runCatching { CloudClient(url, token) }.getOrNull()
    }

    private fun b64(bytes: ByteArray) = Base64.encodeToString(bytes, Base64.NO_WRAP)

    companion object {
        private const val KEY_FILES = "files_key"
        private const val KEY_CONTENT = "content_key"
        private const val KEY_SEARCH = "search_key"
        private const val KEY_BASE = "connector_url"
        private const val KEY_TOKEN = "connector_token"
    }
}
