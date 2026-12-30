package com.rohanw.kulasatchel.vault

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.DocumentsContract
/**
 * Vault folder via SAF (tablet Library pattern). Read Keep/ and Todo/ first; create Inbox files;
 * never runs Syncthing itself.
 */
class VaultAccess(private val app: Context) {
    private val prefs = app.getSharedPreferences("satchel_vault", Context.MODE_PRIVATE)

    var treeUri: Uri?
        get() = prefs.getString(KEY, null)?.let(Uri::parse)
        set(value) {
            prefs.edit().putString(KEY, value?.toString()).apply()
        }

    var deviceTag: String
        get() = CaptureFormat.sanitizeDeviceTag(prefs.getString(DEVICE, "phone") ?: "phone")
        set(value) {
            prefs.edit().putString(DEVICE, CaptureFormat.sanitizeDeviceTag(value)).apply()
        }

    fun rememberTree(uri: Uri) {
        runCatching {
            app.contentResolver.takePersistableUriPermission(
                uri,
                Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION,
            )
        }
        treeUri = uri
    }

    fun clearTree() {
        treeUri?.let { uri ->
            runCatching {
                app.contentResolver.releasePersistableUriPermission(
                    uri,
                    Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION,
                )
            }
        }
        treeUri = null
    }

    fun hasVault(): Boolean = treeUri != null

    fun listMarkdown(relDir: String): List<VaultFile> {
        val tree = treeUri ?: return emptyList()
        val dir = findChild(tree, relDir) ?: return emptyList()
        val children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, DocumentsContract.getDocumentId(dir))
        val out = mutableListOf<VaultFile>()
        app.contentResolver.query(
            children,
            arrayOf(
                DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                DocumentsContract.Document.COLUMN_LAST_MODIFIED,
                DocumentsContract.Document.COLUMN_MIME_TYPE,
            ),
            null, null, null,
        )?.use { c ->
            val idI = c.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_DOCUMENT_ID)
            val nameI = c.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_DISPLAY_NAME)
            val modI = c.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_LAST_MODIFIED)
            val mimeI = c.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_MIME_TYPE)
            while (c.moveToNext()) {
                val name = c.getString(nameI) ?: continue
                if (name.startsWith(".") || name == ".stfolder" || name == ".stversions") continue
                if (name.contains(".sync-conflict-")) continue
                val mime = c.getString(mimeI).orEmpty()
                if (mime == DocumentsContract.Document.MIME_TYPE_DIR) continue
                if (!name.endsWith(".md", ignoreCase = true)) continue
                val docUri = DocumentsContract.buildDocumentUriUsingTree(tree, c.getString(idI))
                out += VaultFile("$relDir/$name", name, c.getLong(modI), docUri)
            }
        }
        return out.sortedByDescending { it.mtime }
    }

    /** Notes and PDFs anywhere in the vault, for the `[[` link picker. Skips hidden and attachment folders. */
    fun listLinkable(limit: Int = 4000): List<VaultFile> {
        val tree = treeUri ?: return emptyList()
        val out = mutableListOf<VaultFile>()
        val queue = ArrayDeque<Pair<String, String>>() // rel dir, document id
        queue.add("" to DocumentsContract.getTreeDocumentId(tree))
        while (queue.isNotEmpty() && out.size < limit) {
            val (dirRel, docId) = queue.removeFirst()
            val children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, docId)
            app.contentResolver.query(
                children,
                arrayOf(
                    DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                    DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                    DocumentsContract.Document.COLUMN_LAST_MODIFIED,
                    DocumentsContract.Document.COLUMN_MIME_TYPE,
                ),
                null, null, null,
            )?.use { c ->
                while (c.moveToNext() && out.size < limit) {
                    val name = c.getString(1) ?: continue
                    if (name.startsWith(".") || name.startsWith("_") || name.contains(".sync-conflict-")) continue
                    val id = c.getString(0)
                    val rel = if (dirRel.isEmpty()) name else "$dirRel/$name"
                    if (c.getString(3) == DocumentsContract.Document.MIME_TYPE_DIR) {
                        queue.add(rel to id)
                    } else if (name.endsWith(".md", true) || name.endsWith(".pdf", true)) {
                        out += VaultFile(rel, name, c.getLong(2), DocumentsContract.buildDocumentUriUsingTree(tree, id))
                    }
                }
            }
        }
        return out.sortedByDescending { it.mtime }
    }

    fun readText(rel: String): String? {
        val uri = uriFor(rel) ?: return null
        return app.contentResolver.openInputStream(uri)?.bufferedReader()?.use { it.readText() }
    }

    fun fingerprint(rel: String): SafeEdit.Snapshot? {
        val text = readText(rel) ?: return null
        return SafeEdit.Snapshot(text)
    }

    /** Create only — refuses if the file already exists. Journals when [reason] is non-null. */
    fun createNew(rel: String, text: String, reason: String? = "create"): Boolean {
        if (uriFor(rel) != null) return false
        val tree = treeUri ?: return false
        val parts = rel.split('/').filter { it.isNotEmpty() }
        if (parts.isEmpty()) return false
        val fileName = parts.last()
        val parentRel = parts.dropLast(1).joinToString("/")
        val parent = ensureDir(tree, parentRel) ?: return false
        val created = DocumentsContract.createDocument(
            app.contentResolver,
            parent,
            "text/markdown",
            fileName,
        ) ?: return false
        app.contentResolver.openOutputStream(created, "w")?.use { it.write(text.toByteArray(Charsets.UTF_8)) }
            ?: return false
        wrote(rel)
        if (reason != null) {
            recordJournal(
                Journal.Entry(
                    path = rel,
                    op = "create",
                    reason = reason,
                    before = null,
                    after = text,
                    created = true,
                    device = deviceTag,
                ),
            )
        }
        return true
    }

    fun writeExisting(rel: String, text: String, reason: String? = "edit", before: String? = null): Boolean {
        val prev = before ?: readText(rel)
        val uri = uriFor(rel) ?: return false
        app.contentResolver.openOutputStream(uri, "wt")?.use { it.write(text.toByteArray(Charsets.UTF_8)) }
            ?: return false
        wrote(rel)
        if (reason != null) {
            recordJournal(
                Journal.Entry(
                    path = rel,
                    op = "edit",
                    reason = reason,
                    before = prev,
                    after = text,
                    created = false,
                    device = deviceTag,
                ),
            )
        }
        return true
    }

    fun moveTo(rel: String, destDir: String, reason: String = "move"): String? {
        val text = readText(rel) ?: return null
        val name = rel.substringAfterLast('/')
        val dest = "$destDir/$name"
        val wrote = if (createNew(dest, text, reason = null)) {
            dest
        } else {
            val stem = name.removeSuffix(".md")
            val alt = "$destDir/$stem-from-inbox.md"
            if (!createNew(alt, text, reason = null)) return null
            alt
        }
        delete(rel, reason = null)
        recordJournal(
            Journal.Entry(
                path = wrote,
                op = "create",
                reason = reason,
                before = null,
                after = text,
                created = true,
                device = deviceTag,
            ),
        )
        recordJournal(
            Journal.Entry(
                path = rel,
                op = "edit",
                reason = reason,
                before = text,
                after = "",
                removed = true,
                device = deviceTag,
            ),
        )
        return wrote
    }

    fun quarantine(rel: String): String? {
        val destDir = "_Quarantine/Inbox"
        return moveTo(rel, destDir, reason = "throw away")
    }

    /** Saved archive — create-only destination (same pattern as Inbox quarantine). */
    fun archiveSaved(rel: String): String? = moveTo(rel, "Saved/_archive", reason = "archive saved page")

    /** Append one journal line + blobs. Never throws; history must not block the save. */
    fun recordJournal(entry: Journal.Entry): Boolean = runCatching {
        val prepared = Journal.prepare(entry)
        for ((blobRel, bytes) in prepared.blobRels) {
            if (uriFor(blobRel) != null) continue
            writeBytesCreate(blobRel, bytes) || return@runCatching false
        }
        appendText(prepared.dayRel, prepared.jsonLine + "\n")
    }.getOrDefault(false)

    /** Create a binary file under the vault (attachments). No-ops if the path already exists. */
    fun writeBytes(rel: String, bytes: ByteArray): Boolean = writeBytesCreate(rel, bytes).also { if (it) wrote(rel) }

    /** A card changed on this phone: send it to the other devices shortly. */
    private fun wrote(rel: String) = com.rohanw.kulasatchel.cloud.CardSyncRunner.changedHere(app, rel)

    fun readBytes(rel: String): ByteArray? {
        val uri = uriFor(rel) ?: return null
        return app.contentResolver.openInputStream(uri)?.use { it.readBytes() }
    }

    private fun writeBytesCreate(rel: String, bytes: ByteArray): Boolean {
        if (uriFor(rel) != null) return true
        val tree = treeUri ?: return false
        val parts = rel.split('/').filter { it.isNotEmpty() }
        if (parts.isEmpty()) return false
        val fileName = parts.last()
        val parentRel = parts.dropLast(1).joinToString("/")
        val parent = ensureDir(tree, parentRel) ?: return false
        val created = DocumentsContract.createDocument(
            app.contentResolver,
            parent,
            "application/octet-stream",
            fileName,
        ) ?: return false
        app.contentResolver.openOutputStream(created, "w")?.use { it.write(bytes) } ?: return false
        return true
    }

    private fun appendText(rel: String, chunk: String): Boolean {
        val existing = uriFor(rel)
        if (existing != null) {
            val prev = app.contentResolver.openInputStream(existing)?.bufferedReader()?.use { it.readText() }.orEmpty()
            app.contentResolver.openOutputStream(existing, "wt")?.use {
                it.write((prev + chunk).toByteArray(Charsets.UTF_8))
            } ?: return false
            return true
        }
        return writeBytesCreate(rel, chunk.toByteArray(Charsets.UTF_8))
    }

    fun walkSizes(relDir: String): Long {
        val tree = treeUri ?: return 0L
        val dir = findChild(tree, relDir) ?: return 0L
        return walkDirBytes(tree, dir)
    }

    private fun walkDirBytes(tree: Uri, dir: Uri): Long {
        var sum = 0L
        val children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, DocumentsContract.getDocumentId(dir))
        app.contentResolver.query(
            children,
            arrayOf(
                DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                DocumentsContract.Document.COLUMN_MIME_TYPE,
                DocumentsContract.Document.COLUMN_SIZE,
            ),
            null, null, null,
        )?.use { c ->
            val idI = c.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_DOCUMENT_ID)
            val nameI = c.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_DISPLAY_NAME)
            val mimeI = c.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_MIME_TYPE)
            val sizeI = c.getColumnIndex(DocumentsContract.Document.COLUMN_SIZE)
            while (c.moveToNext()) {
                val name = c.getString(nameI) ?: continue
                if (name.startsWith(".") || name == ".stfolder" || name == ".stversions") continue
                val mime = c.getString(mimeI).orEmpty()
                val child = DocumentsContract.buildDocumentUriUsingTree(tree, c.getString(idI))
                if (mime == DocumentsContract.Document.MIME_TYPE_DIR) {
                    sum += walkDirBytes(tree, child)
                } else {
                    sum += if (sizeI >= 0) c.getLong(sizeI) else 0L
                }
            }
        }
        return sum
    }

    /** Every file under [roots] (folders searched down), with size and modified time. Used by card sync; skips dot and ~ names. */
    /** [skipPrivate]: leave out any folder that holds a `.kula-private` file. */
    fun scanTree(roots: List<String>, skipPrivate: Boolean = false): List<VaultFile> {
        val tree = treeUri ?: return emptyList()
        val out = mutableListOf<VaultFile>()
        fun walk(dir: Uri, rel: String) {
            val children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, DocumentsContract.getDocumentId(dir))
            val subdirs = mutableListOf<Pair<Uri, String>>()
            val here = mutableListOf<VaultFile>()
            var private = false
            app.contentResolver.query(
                children,
                arrayOf(
                    DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                    DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                    DocumentsContract.Document.COLUMN_MIME_TYPE,
                    DocumentsContract.Document.COLUMN_LAST_MODIFIED,
                    DocumentsContract.Document.COLUMN_SIZE,
                ),
                null, null, null,
            )?.use { c ->
                val idI = c.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_DOCUMENT_ID)
                val nameI = c.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_DISPLAY_NAME)
                val mimeI = c.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_MIME_TYPE)
                val modI = c.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_LAST_MODIFIED)
                val sizeI = c.getColumnIndex(DocumentsContract.Document.COLUMN_SIZE)
                while (c.moveToNext()) {
                    val name = c.getString(nameI) ?: continue
                    if (name == ".kula-private") private = true
                    if (name.startsWith(".") || name.startsWith("~")) continue
                    val uri = DocumentsContract.buildDocumentUriUsingTree(tree, c.getString(idI))
                    if (c.getString(mimeI) == DocumentsContract.Document.MIME_TYPE_DIR) subdirs += uri to "$rel/$name"
                    else here += VaultFile("$rel/$name", name, c.getLong(modI), uri, if (sizeI >= 0) c.getLong(sizeI) else 0L)
                }
            }
            if (private && skipPrivate) return
            out += here
            for ((u, r) in subdirs) walk(u, r)
        }
        for (root in roots) findChild(tree, root)?.let { walk(it, root) }
        return out
    }

    /** Whole-file write for sync: replaces an existing file's bytes or creates it. No History entry (the other device already has it). */
    fun overwriteBytes(rel: String, bytes: ByteArray): VaultFile? {
        val existing = uriFor(rel)
        if (existing != null) {
            app.contentResolver.openOutputStream(existing, "wt")?.use { it.write(bytes) } ?: return null
        } else if (!writeBytesCreate(rel, bytes)) return null
        return statOf(rel)
    }

    fun statOf(rel: String): VaultFile? {
        val uri = uriFor(rel) ?: return null
        app.contentResolver.query(
            uri,
            arrayOf(DocumentsContract.Document.COLUMN_LAST_MODIFIED, DocumentsContract.Document.COLUMN_SIZE),
            null, null, null,
        )?.use { c -> if (c.moveToFirst()) return VaultFile(rel, rel.substringAfterLast('/'), c.getLong(0), uri, c.getLong(1)) }
        return null
    }

    fun delete(rel: String, reason: String? = "delete"): Boolean {
        val prev = if (reason != null) readText(rel) else null
        val uri = uriFor(rel) ?: return false
        val ok = DocumentsContract.deleteDocument(app.contentResolver, uri)
        if (ok) wrote(rel)
        if (ok && reason != null && prev != null) {
            recordJournal(
                Journal.Entry(
                    path = rel,
                    op = "edit",
                    reason = reason,
                    before = prev,
                    after = "",
                    removed = true,
                    device = deviceTag,
                ),
            )
        }
        return ok
    }

    fun uriFor(rel: String): Uri? {
        val tree = treeUri ?: return null
        return findChild(tree, rel)
    }

    private fun ensureDir(tree: Uri, rel: String): Uri? {
        if (rel.isEmpty()) {
            return DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree))
        }
        var parent = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree))
        for (part in rel.split('/').filter { it.isNotEmpty() }) {
            val existing = childNamed(tree, parent, part)
            parent = if (existing != null) existing
            else DocumentsContract.createDocument(
                app.contentResolver,
                parent,
                DocumentsContract.Document.MIME_TYPE_DIR,
                part,
            ) ?: return null
        }
        return parent
    }

    private fun findChild(tree: Uri, rel: String): Uri? {
        var parent = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree))
        for (part in rel.split('/').filter { it.isNotEmpty() }) {
            parent = childNamed(tree, parent, part) ?: return null
        }
        return parent
    }

    private fun childNamed(tree: Uri, parent: Uri, name: String): Uri? {
        val children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, DocumentsContract.getDocumentId(parent))
        app.contentResolver.query(
            children,
            arrayOf(DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME),
            null, null, null,
        )?.use { c ->
            val idI = c.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_DOCUMENT_ID)
            val nameI = c.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_DISPLAY_NAME)
            while (c.moveToNext()) {
                if (c.getString(nameI) == name) {
                    return DocumentsContract.buildDocumentUriUsingTree(tree, c.getString(idI))
                }
            }
        }
        return null
    }

    /** Single-level folder listing for the lightweight Vault browser. */
    fun listDirectory(relDir: String): List<VaultEntry> {
        val tree = treeUri ?: return emptyList()
        val dir = if (relDir.isEmpty()) {
            DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree))
        } else {
            findChild(tree, relDir) ?: return emptyList()
        }
        val children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, DocumentsContract.getDocumentId(dir))
        val out = mutableListOf<VaultEntry>()
        app.contentResolver.query(
            children,
            arrayOf(
                DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                DocumentsContract.Document.COLUMN_LAST_MODIFIED,
                DocumentsContract.Document.COLUMN_MIME_TYPE,
                DocumentsContract.Document.COLUMN_SIZE,
            ),
            null, null, null,
        )?.use { c ->
            val idI = c.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_DOCUMENT_ID)
            val nameI = c.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_DISPLAY_NAME)
            val modI = c.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_LAST_MODIFIED)
            val mimeI = c.getColumnIndexOrThrow(DocumentsContract.Document.COLUMN_MIME_TYPE)
            val sizeI = c.getColumnIndex(DocumentsContract.Document.COLUMN_SIZE)
            while (c.moveToNext()) {
                val name = c.getString(nameI) ?: continue
                if (name.startsWith(".") || name == ".stfolder" || name == ".stversions") continue
                if (ConflictFormat.isConflictFile(name)) continue
                val mime = c.getString(mimeI).orEmpty()
                val isDir = mime == DocumentsContract.Document.MIME_TYPE_DIR
                val rel = if (relDir.isEmpty()) name else "$relDir/$name"
                val docUri = DocumentsContract.buildDocumentUriUsingTree(tree, c.getString(idI))
                val size = if (!isDir && sizeI >= 0) c.getLong(sizeI) else 0L
                out += VaultEntry(rel, name, isDir, c.getLong(modI), size, mime, docUri)
            }
        }
        return out.sortedWith(compareByDescending<VaultEntry> { it.isDir }.thenBy { it.name.lowercase() })
    }

    /** Walk vault for Syncthing `*.sync-conflict-*` copies so they are surfaced, never silently hidden. */
    fun listConflicts(limit: Int = 200): List<ConflictEntry> {
        val tree = treeUri ?: return emptyList()
        val out = mutableListOf<ConflictEntry>()
        val queue = ArrayDeque<Pair<String, String>>()
        queue.add("" to DocumentsContract.getTreeDocumentId(tree))
        while (queue.isNotEmpty() && out.size < limit) {
            val (dirRel, docId) = queue.removeFirst()
            val children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, docId)
            app.contentResolver.query(
                children,
                arrayOf(
                    DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                    DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                    DocumentsContract.Document.COLUMN_LAST_MODIFIED,
                    DocumentsContract.Document.COLUMN_MIME_TYPE,
                ),
                null, null, null,
            )?.use { c ->
                while (c.moveToNext() && out.size < limit) {
                    val name = c.getString(1) ?: continue
                    if (name == ".stfolder" || name == ".stversions" || name == ".journal" || name == ".obsidian" || name == "_Quarantine") continue
                    if (name.startsWith(".")) continue
                    val id = c.getString(0)
                    val rel = if (dirRel.isEmpty()) name else "$dirRel/$name"
                    val isDir = c.getString(3) == DocumentsContract.Document.MIME_TYPE_DIR
                    if (isDir) {
                        queue.add(rel to id)
                    } else if (ConflictFormat.isConflictFile(name)) {
                        val origName = ConflictFormat.originalNameOf(name) ?: name
                        val origRel = if (dirRel.isEmpty()) origName else "$dirRel/$origName"
                        out += ConflictEntry(
                            conflictRel = rel,
                            originalRel = origRel,
                            name = name,
                            deviceHint = ConflictFormat.extractDeviceHint(name).orEmpty(),
                            timestamp = ConflictFormat.extractTimestamp(name).orEmpty(),
                            mtime = c.getLong(2),
                            conflictUri = DocumentsContract.buildDocumentUriUsingTree(tree, id),
                        )
                    }
                }
            }
        }
        return out.sortedByDescending { it.mtime }
    }

    /** Move a binary or text file into `destDir` without deleting data (used for conflict quarantine). */
    fun moveAnyTo(rel: String, destDir: String, targetName: String? = null): String? {
        val bytes = readBytes(rel) ?: return null
        val name = targetName ?: rel.substringAfterLast('/')
        val dest = "$destDir/$name"
        val finalDest = if (uriFor(dest) == null) dest else "$destDir/${System.currentTimeMillis()}-$name"
        if (!writeBytesCreate(finalDest, bytes)) return null
        delete(rel, reason = null)
        return finalDest
    }

    /** Conflict action: Keep current file, move conflict copy into `_Quarantine/Conflicts/`. */
    fun keepMineConflict(conflictRel: String): Boolean =
        moveAnyTo(conflictRel, "_Quarantine/Conflicts") != null

    /** Conflict action: Move current file into `_Quarantine/Conflicts/`, promote conflict copy into original path. */
    fun useOtherConflict(originalRel: String, conflictRel: String): Boolean {
        val conflictBytes = readBytes(conflictRel) ?: return false
        if (uriFor(originalRel) != null) {
            moveAnyTo(originalRel, "_Quarantine/Conflicts") ?: return false
        }
        if (!writeBytesCreate(originalRel, conflictBytes)) return false
        delete(conflictRel, reason = null)
        return true
    }

    /** Conflict action: Keep both files by giving the conflict copy a clean readable name in the same folder. */
    fun keepBothConflict(conflictRel: String): String? {
        val dir = conflictRel.substringBeforeLast('/', "")
        val name = conflictRel.substringAfterLast('/')
        val cleanName = ConflictFormat.keepBothName(name)
        return moveAnyTo(conflictRel, dir, targetName = cleanName)
    }

    data class VaultFile(val rel: String, val name: String, val mtime: Long, val uri: Uri, val size: Long = 0L)
    data class VaultEntry(
        val rel: String,
        val name: String,
        val isDir: Boolean,
        val mtime: Long,
        val size: Long,
        val mime: String,
        val uri: Uri,
    )
    data class ConflictEntry(
        val conflictRel: String,
        val originalRel: String,
        val name: String,
        val deviceHint: String,
        val timestamp: String,
        val mtime: Long,
        val conflictUri: Uri,
    )

    companion object {
        private const val KEY = "tree_uri"
        private const val DEVICE = "device_tag"
    }
}
