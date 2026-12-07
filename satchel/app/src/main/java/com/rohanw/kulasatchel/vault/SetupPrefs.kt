package com.rohanw.kulasatchel.vault

import android.content.Context

/** First-run setup flag. Plain prefs: nothing secret here (pairing secrets stay in CloudPairing / LivePairing). */
class SetupPrefs(app: Context) {
    private val prefs = app.getSharedPreferences("satchel_setup", Context.MODE_PRIVATE)

    var done: Boolean
        get() = prefs.getBoolean(KEY_DONE, false)
        set(value) { prefs.edit().putBoolean(KEY_DONE, value).apply() }

    companion object {
        private const val KEY_DONE = "done"
    }
}
