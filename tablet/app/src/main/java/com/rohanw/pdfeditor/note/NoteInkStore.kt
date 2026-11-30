package com.rohanw.pdfeditor.note

import android.content.Context
import com.rohanw.pdfeditor.core.Annotation
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import java.io.File
import java.security.MessageDigest

/**
 * App-local ink for a note. Never written into the `.md` file.
 * Files live under `filesDir/note-ink/<sha1(noteKey)>.json`.
 */
class NoteInkStore(context: Context) {
    private val root = File(context.applicationContext.filesDir, "note-ink").apply { mkdirs() }

    data class Doc(
        val noteKey: String,
        val inkVisible: Boolean = true,
        val items: List<Annotation> = emptyList(),
    )

    fun load(noteKey: String): Doc {
        val f = fileFor(noteKey)
        if (!f.isFile) return Doc(noteKey)
        return runCatching {
            val o = Annotation.JSON.parseToJsonElement(f.readText()).jsonObject
            val items = (o["items"] as? JsonArray)?.mapNotNull { el ->
                (el as? JsonObject)?.let { Annotation(it) }
            }.orEmpty()
            Doc(
                noteKey = o["noteKey"]?.jsonPrimitive?.content ?: noteKey,
                inkVisible = o["inkVisible"]?.jsonPrimitive?.booleanOrNull ?: true,
                items = items,
            )
        }.getOrDefault(Doc(noteKey))
    }

    fun save(doc: Doc) {
        val f = fileFor(doc.noteKey)
        val tmp = File(f.parentFile, "${f.name}.tmp")
        val json = buildJsonObject {
            put("version", 1)
            put("noteKey", doc.noteKey)
            put("inkVisible", doc.inkVisible)
            put("items", JsonArray(doc.items.map { it.json }))
        }.toString()
        tmp.writeText(json)
        if (!tmp.renameTo(f)) {
            f.delete()
            tmp.renameTo(f)
        }
    }

    private fun fileFor(noteKey: String): File {
        val hash = MessageDigest.getInstance("SHA-1").digest(noteKey.toByteArray())
            .joinToString("") { "%02x".format(it) }
        return File(root, "$hash.json")
    }
}
