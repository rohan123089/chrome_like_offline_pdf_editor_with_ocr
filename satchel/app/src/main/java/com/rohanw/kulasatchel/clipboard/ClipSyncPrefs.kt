package com.rohanw.kulasatchel.clipboard

import android.content.Context

/** Per-device switches for the clipboard channel (the other device has its own). */
class ClipSyncPrefs(app: Context) {
    private val p = app.getSharedPreferences("clip_sync", Context.MODE_PRIVATE)

    /** Send/receive clipboard copies at all. */
    var enabled: Boolean
        get() = p.getBoolean("enabled", true)
        set(v) { p.edit().putBoolean("enabled", v).apply() }

    /** Put copies from other devices straight onto this phone's clipboard. */
    var autoApply: Boolean
        get() = p.getBoolean("autoApply", true)
        set(v) { p.edit().putBoolean("autoApply", v).apply() }
}
