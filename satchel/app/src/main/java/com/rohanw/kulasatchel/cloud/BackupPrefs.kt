package com.rohanw.kulasatchel.cloud

import android.content.Context

/** Backup category toggles + last status (plain prefs; secrets stay in CloudPairing). */
class BackupPrefs(app: Context) {
    private val prefs = app.getSharedPreferences("satchel_backup", Context.MODE_PRIVATE)

    var includeVault: Boolean
        get() = prefs.getBoolean("vault", true)
        set(v) { prefs.edit().putBoolean("vault", v).apply() }

    var includeScreenshots: Boolean
        get() = prefs.getBoolean("screenshots", true)
        set(v) { prefs.edit().putBoolean("screenshots", v).apply() }

    var includeCamera: Boolean
        get() = prefs.getBoolean("camera", false)
        set(v) { prefs.edit().putBoolean("camera", v).apply() }

    var includeDocuments: Boolean
        get() = prefs.getBoolean("documents", false)
        set(v) { prefs.edit().putBoolean("documents", v).apply() }

    var documentsTree: String?
        get() = prefs.getString("documents_tree", null)
        set(v) { prefs.edit().putString("documents_tree", v).apply() }

    var lastStatus: String
        get() = prefs.getString("last_status", "Online copy not set up").orEmpty()
        set(v) { prefs.edit().putString("last_status", v).apply() }

    var lastBytes: Long
        get() = prefs.getLong("last_bytes", 0L)
        set(v) { prefs.edit().putLong("last_bytes", v).apply() }

    var overQuota: Boolean
        get() = prefs.getBoolean("over_quota", false)
        set(v) { prefs.edit().putBoolean("over_quota", v).apply() }
}
