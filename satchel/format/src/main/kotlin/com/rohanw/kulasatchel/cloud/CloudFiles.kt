package com.rohanw.kulasatchel.cloud

import org.json.JSONObject

/** Chunked sealed files + manifest. Matches electron/cloudVault/files.cjs. */
object CloudFiles {
    const val CHUNK = 8 * 1024 * 1024

    fun fileIdFor(filesKey: ByteArray, shaHex: String): String {
        val hmac = Seal.hmacSha256(filesKey, ("id:$shaHex").toByteArray(Charsets.UTF_8))
        return hmac.joinToString("") { "%02x".format(it) }.take(32)
    }

    fun chunkKey(filesKey: ByteArray, fileId: String): ByteArray =
        Seal.hkdfSha256(filesKey, "kula-chunk".toByteArray(Charsets.UTF_8), fileId.toByteArray(Charsets.UTF_8), 32)

    fun chunkCount(size: Long): Int = maxOf(1, ((size + CHUNK - 1) / CHUNK).toInt())

    fun sealChunks(filesKey: ByteArray, fileId: String, data: ByteArray): List<Pair<String, ByteArray>> {
        val key = chunkKey(filesKey, fileId)
        val n = chunkCount(data.size.toLong())
        return (0 until n).map { i ->
            val start = i * CHUNK
            val end = minOf(data.size, start + CHUNK)
            val slice = data.copyOfRange(start, end)
            "$fileId.$i" to Seal.seal(key, slice, "$fileId.$i")
        }
    }

    fun openManifest(filesKey: ByteArray, sealed: ByteArray?): JSONObject {
        if (sealed == null) return JSONObject().put("v", 1).put("entries", JSONObject())
        val plain = Seal.open(filesKey, sealed, "manifest")
        return JSONObject(String(plain, Charsets.UTF_8))
    }

    fun sealManifest(filesKey: ByteArray, manifest: JSONObject): ByteArray {
        manifest.put("updated", System.currentTimeMillis())
        return Seal.seal(filesKey, manifest.toString().toByteArray(Charsets.UTF_8), "manifest")
    }

    data class FolderGroup(val folder: String, val files: Int, val bytes: Long)

    fun breakdown(manifest: JSONObject): List<FolderGroup> {
        val entries = manifest.optJSONObject("entries") ?: return emptyList()
        val by = linkedMapOf<String, FolderGroup>()
        val keys = entries.keys()
        while (keys.hasNext()) {
            val rel = keys.next()
            val e = entries.getJSONObject(rel)
            val top = if (rel.contains("/")) rel.substringBefore("/") else "(top level)"
            val g = by.getOrPut(top) { FolderGroup(top, 0, 0) }
            by[top] = g.copy(files = g.files + 1, bytes = g.bytes + e.optLong("size"))
        }
        return by.values.sortedByDescending { it.bytes }
    }

    fun entryIds(manifest: JSONObject): Set<String> {
        val entries = manifest.optJSONObject("entries") ?: return emptySet()
        val out = mutableSetOf<String>()
        val keys = entries.keys()
        while (keys.hasNext()) {
            val e = entries.getJSONObject(keys.next())
            e.optString("id").takeIf { it.isNotEmpty() }?.let { out += it }
            e.optString("sha").takeIf { it.isNotEmpty() }?.let { out += it }
        }
        return out
    }
}
