package com.rohanw.pdfeditor.syncthing

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.time.Instant

/**
 * Conflict-free per-device registry stored inside the synced vault at `.kula/devices/<safeId>.json`.
 * One file per device ensures offline edits on two devices never create `.sync-conflict-` copies.
 *
 * Schema matches `electron/deviceRegistry.cjs` (`kula-device-v1`).
 */
object DeviceRegistry {
    const val SCHEMA = "kula-device-v1"
    const val REL_DIR = ".kula/devices"

    data class Record(
        val id: String,
        val name: String,
        val kind: String,
        val app: String,
        val platform: String,
        val lastSeen: String,
        val channels: List<String> = emptyList(),
        val syncthingId: String = "",
    )

    fun sanitizeId(raw: String): String =
        raw.trim().replace(Regex("[^A-Za-z0-9_-]"), "_").trim('_').take(64).ifEmpty { "device" }

    fun toJson(record: Record): JSONObject = JSONObject().apply {
        put("schema", SCHEMA)
        put("id", record.id)
        put("name", record.name)
        put("kind", record.kind)
        put("app", record.app)
        put("platform", record.platform)
        put("lastSeen", record.lastSeen)
        put("channels", JSONArray(record.channels))
        if (record.syncthingId.isNotBlank()) put("syncthingId", record.syncthingId)
    }

    fun parse(text: String): Record? = runCatching {
        val obj = JSONObject(text)
        val id = obj.optString("id").trim()
        if (id.isEmpty()) return null
        val ch = mutableListOf<String>()
        val arr = obj.optJSONArray("channels")
        if (arr != null) {
            for (i in 0 until arr.length()) {
                val v = arr.optString(i).trim()
                if (v.isNotEmpty()) ch += v
            }
        }
        Record(
            id = id,
            name = obj.optString("name").ifBlank { id },
            kind = obj.optString("kind").ifBlank { "device" },
            app = obj.optString("app").ifBlank { "kula" },
            platform = obj.optString("platform").ifBlank { "unknown" },
            lastSeen = obj.optString("lastSeen").ifBlank { Instant.EPOCH.toString() },
            channels = ch,
            syncthingId = obj.optString("syncthingId"),
        )
    }.getOrNull()

    fun fileFor(vaultDir: File, id: String): File =
        File(File(vaultDir, REL_DIR), "${sanitizeId(id)}.json")

    fun writeDevice(vaultDir: File, record: Record): Boolean = runCatching {
        val dir = File(vaultDir, REL_DIR)
        if (!dir.isDirectory && !dir.mkdirs()) return false
        val target = fileFor(vaultDir, record.id)
        val tmp = File(dir, ".${target.name}.${System.nanoTime()}.tmp")
        tmp.writeText(toJson(record).toString(2) + "\n", Charsets.UTF_8)
        if (target.exists() && !target.delete()) {
            // Fall back to direct overwrite if delete is blocked on scoped storage.
            target.writeText(tmp.readText(Charsets.UTF_8), Charsets.UTF_8)
            tmp.delete()
            return true
        }
        if (!tmp.renameTo(target)) {
            target.writeText(tmp.readText(Charsets.UTF_8), Charsets.UTF_8)
            tmp.delete()
        }
        true
    }.getOrDefault(false)

    fun readAll(vaultDir: File): List<Record> {
        val dir = File(vaultDir, REL_DIR)
        if (!dir.isDirectory) return emptyList()
        return dir.listFiles { f -> f.isFile && f.name.endsWith(".json") && !f.name.startsWith(".") }
            .orEmpty()
            .mapNotNull { f -> runCatching { parse(f.readText(Charsets.UTF_8)) }.getOrNull() }
            .sortedByDescending { it.lastSeen }
    }
}
