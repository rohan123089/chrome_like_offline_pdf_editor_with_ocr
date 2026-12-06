package com.rohanw.kulasatchel.vault

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/**
 * Local Top-3 stars for today (same key shape as desktop `kula.todo.stars.v1`).
 * Phone-only SharedPreferences — does not sync with desktop localStorage.
 */
class TodoStarsPrefs(context: Context) {
    private val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun starKey(noteRel: String, title: String): String =
        "$noteRel|${title.trim().lowercase()}"

    fun keysForToday(todayStr: String = TodoFormat.today()): List<String> {
        val raw = prefs.getString(KEY, null) ?: return emptyList()
        return runCatching {
            val obj = JSONObject(raw)
            if (obj.optString("date") != todayStr) emptyList()
            else {
                val arr = obj.optJSONArray("keys") ?: JSONArray()
                buildList {
                    for (i in 0 until minOf(arr.length(), MAX_STARS)) {
                        val k = arr.optString(i)
                        if (k.isNotBlank()) add(k)
                    }
                }
            }
        }.getOrDefault(emptyList())
    }

    /** @return true if the key is now starred; false if unstarred or cap reached without change. */
    fun toggle(key: String, todayStr: String = TodoFormat.today()): ToggleResult {
        val cur = keysForToday(todayStr).toMutableList()
        if (key in cur) {
            cur.remove(key)
            save(todayStr, cur)
            return ToggleResult(starred = false, keys = cur, full = false)
        }
        if (cur.size >= MAX_STARS) {
            return ToggleResult(starred = false, keys = cur, full = true)
        }
        cur += key
        save(todayStr, cur)
        return ToggleResult(starred = true, keys = cur, full = false)
    }

    fun isStarred(key: String, todayStr: String = TodoFormat.today()): Boolean =
        key in keysForToday(todayStr)

    private fun save(todayStr: String, keys: List<String>) {
        val arr = JSONArray()
        keys.take(MAX_STARS).forEach { arr.put(it) }
        prefs.edit()
            .putString(KEY, JSONObject().put("date", todayStr).put("keys", arr).toString())
            .apply()
    }

    data class ToggleResult(val starred: Boolean, val keys: List<String>, val full: Boolean)

    companion object {
        const val MAX_STARS = 3
        private const val PREFS = "kula_todo_stars"
        private const val KEY = "kula.todo.stars.v1"
    }
}
