package com.rohanw.kulasatchel.cloud

import org.json.JSONArray
import org.json.JSONObject
import java.text.Normalizer
import java.util.Base64
import java.util.Locale

/**
 * The searchable record of one note, so Claude can find something written on the phone while the laptop is off.
 * Same record as electron/cloudVault/readable.cjs (shared fixture: contracts/live-sync.json): the words are keyed
 * hashes and the text is sealed, so the online copy stores nothing readable.
 */
object Readable {
    private const val BODY_MAX = 1_500_000
    private val WORD = Regex("[\\p{L}\\p{N}]+")
    private val ACCENTS = Regex("[\\u0300-\\u036f]")
    private val ES = Regex("(ss|x|z|ch|sh)es$")

    fun stem(w: String): String = when {
        w.length > 5 && w.endsWith("ing") -> w.dropLast(3)
        w.length > 4 && w.endsWith("ies") -> w.dropLast(3) + "y"
        w.length > 4 && ES.containsMatchIn(w) -> w.dropLast(2)
        w.length > 4 && w.endsWith("ed") -> w.dropLast(2)
        w.length > 3 && w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us") && !w.endsWith("is") -> w.dropLast(1)
        else -> w
    }

    fun tokenize(text: String): List<String> {
        val norm = ACCENTS.replace(Normalizer.normalize(text.lowercase(Locale.ROOT), Normalizer.Form.NFKD), "")
        val out = LinkedHashSet<String>()
        for (m in WORD.findAll(norm)) if (m.value.length in 2..40) out += stem(m.value)
        return out.toList()
    }

    private fun hm(key: ByteArray, msg: String, bytes: Int): String =
        Seal.hmacSha256(key, msg.toByteArray(Charsets.UTF_8)).take(bytes).joinToString("") { "%02x".format(it) }

    fun normPath(p: String) = p.replace('\\', '/').trimStart('/')
    fun recordId(search: ByteArray, rel: String) = hm(search, "f:" + normPath(rel).lowercase(Locale.ROOT), 16)

    fun build(content: ByteArray, search: ByteArray, rel: String, text: String, mtime: Long, size: Long): JSONObject {
        val norm = normPath(rel)
        val id = recordId(search, rel)
        val truncated = text.length > BODY_MAX
        val body = if (truncated) text.take(BODY_MAX) else text
        val bodyHash = Seal.sha256Hex(body.toByteArray(Charsets.UTF_8) + norm.toByteArray(Charsets.UTF_8))
        val parts = norm.lowercase(Locale.ROOT).split("/").dropLast(1)
        val dirs = parts.indices.map { hm(search, "d:" + parts.take(it + 1).joinToString("/"), 8) }
        val b64 = Base64.getEncoder()
        return JSONObject()
            .put("id", id).put("kind", "md").put("mtime", mtime).put("size", size)
            .put("hash", hm(search, "c:$bodyHash", 16))
            .put("truncated", if (truncated) 1 else 0)
            .put("encPath", b64.encodeToString(Seal.seal(content, norm.toByteArray(Charsets.UTF_8), "p:$id")))
            .put("encBody", b64.encodeToString(Seal.seal(content, body.toByteArray(Charsets.UTF_8), "b:$id")))
            .put("toks", tokenize(body).joinToString(" ") { hm(search, "w:$it", 8) })
            .put("ptoks", tokenize(norm.replace(Regex("[/._-]+"), " ")).joinToString(" ") { hm(search, "w:$it", 8) })
            .put("dirs", JSONArray(dirs))
    }
}
