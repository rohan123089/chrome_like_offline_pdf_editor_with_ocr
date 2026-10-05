package com.rohanw.pdfeditor.editor

import android.content.Context
import com.rohanw.pdfeditor.core.Annotation
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import java.io.File
import java.security.MessageDigest

/**
 * Crash and close protection: unsaved edits per file, in app storage. The base PDF is stored only
 * when a page operation changed it.
 */
class Journal(context: Context) {
    private val dir = File(context.applicationContext.filesDir, "journal").apply { mkdirs() }

    class Entry(val docId: String, val annotations: List<Annotation>, val base: ByteArray?, val savedAt: Long)

    private fun key(uri: String) = MessageDigest.getInstance("SHA-1").digest(uri.toByteArray()).joinToString("") { "%02x".format(it) }

    fun write(uri: String, docId: String, annotations: List<Annotation>, changedBase: ByteArray?) {
        val k = key(uri)
        val json = buildJsonObject {
            put("uri", JsonPrimitive(uri))
            put("docId", JsonPrimitive(docId))
            put("savedAt", JsonPrimitive(System.currentTimeMillis()))
            put("hasBase", JsonPrimitive(changedBase != null))
            put("annotations", JsonArray(annotations.map { it.json }))
        }
        val pdf = File(dir, "$k.pdf")
        if (changedBase != null) atomicWrite(pdf, changedBase) else pdf.delete()
        atomicWrite(File(dir, "$k.json"), json.toString().toByteArray())
    }

    fun read(uri: String): Entry? = runCatching {
        val k = key(uri)
        val f = File(dir, "$k.json").takeIf { it.exists() } ?: return null
        val o = Annotation.JSON.parseToJsonElement(f.readText()).jsonObject
        if (o["uri"]?.jsonPrimitive?.content != uri) return null
        val anns = o["annotations"]!!.jsonArray.mapNotNull { (it as? JsonObject)?.let(::Annotation) }
        val base = if (o["hasBase"]?.jsonPrimitive?.content == "true") File(dir, "$k.pdf").takeIf { it.exists() }?.readBytes() else null
        Entry(o["docId"]?.jsonPrimitive?.content.orEmpty(), anns, base, o["savedAt"]?.jsonPrimitive?.longOrNull ?: 0L)
    }.getOrNull()

    fun clear(uri: String) {
        val k = key(uri)
        File(dir, "$k.json").delete()
        File(dir, "$k.pdf").delete()
    }

    private fun atomicWrite(target: File, bytes: ByteArray) {
        val tmp = File(target.path + ".tmp")
        tmp.writeBytes(bytes)
        if (!tmp.renameTo(target)) {
            target.delete()
            tmp.renameTo(target)
        }
    }
}
