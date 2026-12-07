package com.rohanw.kulasatchel.clipboard

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.UUID

/**
 * Local 7-day clipboard ring. Live sync hooks call [replaceAll] / [snapshotJson].
 */
class ClipboardHistoryStore(app: Context) {
    private val file = File(app.filesDir, "clipboard-history.json")
    private val lock = Any()

    fun list(): List<ClipItem> = synchronized(lock) {
        prune(load()).also { save(it) }
    }

    fun upsert(item: ClipItem): List<ClipItem> = synchronized(lock) {
        val now = System.currentTimeMillis()
        val entry = item.copy(
            id = item.id.ifBlank { UUID.randomUUID().toString() },
            t = if (item.t > 0) item.t else now,
        )
        val cur = prune(load()).toMutableList()
        if (entry.kind == "text") {
            val text = entry.text.trim()
            if (text.isEmpty()) return cur
            val dup = cur.any {
                it.kind == "text" && it.text == text && kotlin.math.abs(it.t - entry.t) < 5_000
            }
            if (dup) return cur
            cur.add(0, entry.copy(text = text))
        } else {
            // Dedupe images by content hash when present.
            if (entry.hash.isNotBlank()) {
                val dup = cur.any {
                    it.kind == "image" && it.hash == entry.hash && kotlin.math.abs(it.t - entry.t) < 5_000
                }
                if (dup) return cur
                cur.removeAll { it.hash == entry.hash && it.hash.isNotBlank() }
            } else {
                cur.removeAll { it.id == entry.id }
            }
            cur.add(0, entry)
        }
        val next = prune(cur)
        save(next)
        next
    }

    fun remove(id: String): List<ClipItem> = synchronized(lock) {
        val next = prune(load().filter { it.id != id })
        save(next)
        next
    }

    fun replaceAll(items: List<ClipItem>): List<ClipItem> = synchronized(lock) {
        val next = prune(items)
        save(next)
        next
    }

    fun snapshotJson(): String = synchronized(lock) {
        val arr = JSONArray()
        for (it in prune(load())) {
            arr.put(toJson(it))
        }
        JSONObject().put("v", 1).put("items", arr).toString()
    }

    private fun load(): List<ClipItem> {
        if (!file.exists()) return emptyList()
        return runCatching {
            val root = JSONObject(file.readText())
            val arr = root.optJSONArray("items") ?: JSONArray()
            buildList {
                for (i in 0 until arr.length()) {
                    val o = arr.optJSONObject(i) ?: continue
                    add(fromJson(o))
                }
            }
        }.getOrDefault(emptyList())
    }

    private fun save(items: List<ClipItem>) {
        val arr = JSONArray()
        for (it in items) arr.put(toJson(it))
        file.writeText(JSONObject().put("v", 1).put("items", arr).toString())
    }

    private fun prune(items: List<ClipItem>): List<ClipItem> {
        val cut = System.currentTimeMillis() - WEEK_MS
        return items
            .filter { it.id.isNotBlank() && it.t >= cut }
            .distinctBy { it.id }
            .sortedByDescending { it.t }
    }

    companion object {
        const val WEEK_MS = 7L * 24 * 60 * 60 * 1000

        fun toJson(it: ClipItem): JSONObject =
            JSONObject()
                .put("id", it.id)
                .put("t", it.t)
                .put("kind", it.kind)
                .put("text", it.text)
                .put("device", it.device)
                .put("imagePlaceholder", it.imagePlaceholder)
                .put("localPath", it.localPath)
                .put("blobRel", it.blobRel)
                .put("mime", it.mime)
                .put("hash", it.hash)
                .put("w", it.w)
                .put("h", it.h)

        fun fromJson(o: JSONObject): ClipItem =
            ClipItem(
                id = o.optString("id"),
                t = o.optLong("t"),
                kind = o.optString("kind", "text"),
                text = o.optString("text"),
                device = o.optString("device", "phone"),
                imagePlaceholder = o.optBoolean("imagePlaceholder"),
                localPath = o.optString("localPath"),
                blobRel = o.optString("blobRel"),
                mime = o.optString("mime"),
                hash = o.optString("hash"),
                w = o.optInt("w"),
                h = o.optInt("h"),
            )
    }
}
