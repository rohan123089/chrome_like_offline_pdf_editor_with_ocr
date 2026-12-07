package com.rohanw.kulasatchel.bubble

import android.content.Context

class BubblePrefs(app: Context) {
    private val prefs = app.getSharedPreferences("satchel_bubble", Context.MODE_PRIVATE)

    /** Off by default per plan. */
    var enabled: Boolean
        get() = prefs.getBoolean(KEY, false)
        set(value) { prefs.edit().putBoolean(KEY, value).apply() }

    companion object {
        private const val KEY = "capture_bubble"
    }
}
