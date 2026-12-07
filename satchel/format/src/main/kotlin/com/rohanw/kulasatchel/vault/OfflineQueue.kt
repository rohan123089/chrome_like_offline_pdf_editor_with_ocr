package com.rohanw.kulasatchel.vault

import java.io.File
import java.util.UUID

/**
 * Stage Inbox captures on the phone when the vault folder is missing or write fails.
 * Flush writes each item once as a new Inbox file (never edits an existing capture).
 * Pattern from Shelf Outbox; content is plain Markdown, not encrypted hub batches.
 */
class OfflineQueue(private val dir: File) {
    data class Item(
        val id: String,
        val relPath: String,
        val body: String,
        val attachmentName: String? = null,
        val attachmentBytes: ByteArray? = null,
    )

    init {
        dir.mkdirs()
    }

    fun pending(): List<Item> {
        val files = dir.listFiles { f -> f.isFile && f.name.endsWith(".json") }?.sortedBy { it.name }.orEmpty()
        return files.mapNotNull { f ->
            runCatching {
                val lines = f.readText().lines()
                val id = lines.firstOrNull { it.startsWith("id=") }?.removePrefix("id=") ?: return@runCatching null
                val rel = lines.firstOrNull { it.startsWith("rel=") }?.removePrefix("rel=") ?: return@runCatching null
                val att = lines.firstOrNull { it.startsWith("att=") }?.removePrefix("att=")
                val bodyStart = lines.indexOf("---body---")
                if (bodyStart < 0) return@runCatching null
                val body = lines.drop(bodyStart + 1).joinToString("\n")
                val bytes = att?.takeIf { it.isNotEmpty() }?.let { File(dir, it).takeIf { af -> af.isFile }?.readBytes() }
                Item(id, rel, body, att, bytes)
            }.getOrNull()
        }
    }

    fun enqueue(relPath: String, body: String, attachmentName: String? = null, attachmentBytes: ByteArray? = null): Item {
        val id = UUID.randomUUID().toString()
        var attFile: String? = null
        if (attachmentName != null && attachmentBytes != null) {
            attFile = "$id.bin"
            File(dir, attFile).writeBytes(attachmentBytes)
        }
        val meta = buildString {
            appendLine("id=$id")
            appendLine("rel=$relPath")
            appendLine("att=${attFile.orEmpty()}")
            appendLine("---body---")
            append(body)
        }
        File(dir, "$id.json").writeText(meta)
        return Item(id, relPath, body, attFile, attachmentBytes)
    }

    fun remove(id: String) {
        File(dir, "$id.json").delete()
        dir.listFiles { f -> f.name.startsWith(id) }?.forEach { it.delete() }
    }

    /**
     * Write each pending item via [writeOnce]. [writeOnce] must create the file only if absent
     * and return true when durable. Items that succeed are removed so they send once.
     */
    fun flush(writeOnce: (Item) -> Boolean): FlushResult {
        var sent = 0
        var failed = 0
        for (item in pending()) {
            if (writeOnce(item)) {
                remove(item.id)
                sent++
            } else failed++
        }
        return FlushResult(sent, failed)
    }

    data class FlushResult(val sent: Int, val failed: Int)
}
