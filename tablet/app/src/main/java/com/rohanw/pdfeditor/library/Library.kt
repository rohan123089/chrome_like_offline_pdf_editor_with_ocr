package com.rohanw.pdfeditor.library

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.provider.DocumentsContract
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import java.io.File
import java.security.MessageDigest

@Serializable
data class RecentFile(
    val uri: String,
    val name: String,
    val openedAt: Long,
    val pages: Int = 0,
    val sizeBytes: Long = 0,
    val note: String = "",
)

/** Recent files and their first-page thumbnails, kept in app storage. Port of the home/ library basics. */
class Library(context: Context) {
    private val app = context.applicationContext
    private val prefs = app.getSharedPreferences("library", Context.MODE_PRIVATE)
    private val json = Json { ignoreUnknownKeys = true }
    private val thumbDir = File(app.filesDir, "thumbs").apply { mkdirs() }

    fun recents(): List<RecentFile> = runCatching {
        json.decodeFromString(ListSerializer(RecentFile.serializer()), prefs.getString(KEY, "[]") ?: "[]")
    }.getOrDefault(emptyList()).sortedByDescending { it.openedAt }

    private fun store(list: List<RecentFile>) {
        prefs.edit().putString(KEY, json.encodeToString(ListSerializer(RecentFile.serializer()), list.take(MAX))).apply()
    }

    fun touch(uri: Uri, name: String, pages: Int, sizeBytes: Long) {
        val key = uri.toString()
        val old = recents().firstOrNull { it.uri == key }
        val entry = RecentFile(key, name, System.currentTimeMillis(), pages, sizeBytes, old?.note.orEmpty())
        store(listOf(entry) + recents().filter { it.uri != key })
    }

    fun remove(uri: String) {
        store(recents().filter { it.uri != uri })
        thumbFile(uri).delete()
    }

    fun setNote(uri: String, note: String) {
        store(recents().map { if (it.uri == uri) it.copy(note = note) else it })
    }

    fun noteFor(uri: Uri): String = recents().firstOrNull { it.uri == uri.toString() }?.note.orEmpty()

    private fun thumbFile(uri: String): File {
        val hash = MessageDigest.getInstance("SHA-1").digest(uri.toByteArray()).joinToString("") { "%02x".format(it) }
        return File(thumbDir, "$hash.png")
    }

    fun saveThumb(uri: Uri, bmp: Bitmap) {
        runCatching { thumbFile(uri.toString()).outputStream().use { bmp.compress(Bitmap.CompressFormat.PNG, 90, it) } }
    }

    fun thumb(uri: String): Bitmap? = thumbFile(uri).takeIf { it.exists() }?.let { BitmapFactory.decodeFile(it.path) }

    /* ------------------------------------------------------------ folders */

    fun folders(): List<LibraryFolder> = runCatching {
        json.decodeFromString(ListSerializer(LibraryFolder.serializer()), prefs.getString(FOLDERS, "[]") ?: "[]")
    }.getOrDefault(emptyList())

    fun addFolder(tree: Uri) {
        val key = tree.toString()
        if (folders().any { it.uri == key }) return
        val name = runCatching {
            val doc = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree))
            app.contentResolver.query(doc, arrayOf(DocumentsContract.Document.COLUMN_DISPLAY_NAME), null, null, null)?.use { c ->
                if (c.moveToFirst()) c.getString(0) else null
            }
        }.getOrNull() ?: tree.lastPathSegment?.substringAfterLast(':') ?: "Folder"
        val list = folders() + LibraryFolder(key, name)
        prefs.edit().putString(FOLDERS, json.encodeToString(ListSerializer(LibraryFolder.serializer()), list)).apply()
    }

    fun removeFolder(uri: String) {
        val list = folders().filter { it.uri != uri }
        prefs.edit().putString(FOLDERS, json.encodeToString(ListSerializer(LibraryFolder.serializer()), list)).apply()
        runCatching {
            app.contentResolver.releasePersistableUriPermission(
                Uri.parse(uri), Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION,
            )
        }
    }

    /**
     * Folder tree under [tree]: each node has immediate subfolders and library docs
     * (PDFs + `.md` / `.txt`). Nested folders stay as folders so Home can browse them
     * like the desktop. [FolderNode.pdfCount] is the deep count of those docs.
     */
    suspend fun scanTree(tree: Uri, rootName: String, maxDepth: Int = 8, maxFiles: Int = 3000): FolderNode =
        withContext(Dispatchers.IO) {
            val resolver = app.contentResolver
            val cols = arrayOf(
                DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                DocumentsContract.Document.COLUMN_MIME_TYPE,
                DocumentsContract.Document.COLUMN_SIZE,
                DocumentsContract.Document.COLUMN_LAST_MODIFIED,
            )
            var fileBudget = maxFiles
            fun walk(docId: String, name: String, rel: String, depth: Int): FolderNode {
                val dirs = ArrayList<FolderNode>()
                val files = ArrayList<FolderFile>()
                if (depth > maxDepth || fileBudget <= 0) {
                    return FolderNode(name, rel, dirs, files, pdfCount = 0)
                }
                val children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, docId)
                val subdirs = ArrayList<Triple<String, String, String>>() // id, name, rel
                runCatching {
                    resolver.query(children, cols, null, null, null)?.use { c ->
                        while (c.moveToNext() && fileBudget > 0) {
                            val id = c.getString(0) ?: continue
                            val childName = c.getString(1) ?: continue
                            val mime = c.getString(2).orEmpty()
                            if (childName.startsWith(".") || childName == ".stfolder" || childName == ".stversions") continue
                            val childRel = if (rel.isEmpty()) childName else "$rel/$childName"
                            if (mime == DocumentsContract.Document.MIME_TYPE_DIR) {
                                if (shouldSkipDir(childName)) continue
                                subdirs += Triple(id, childName, childRel)
                            } else if (isLibraryDoc(mime, childName)) {
                                val uri = DocumentsContract.buildDocumentUriUsingTree(tree, id)
                                files += FolderFile(
                                    uri.toString(), childName, rel,
                                    if (c.isNull(3)) 0 else c.getLong(3),
                                    if (c.isNull(4)) 0 else c.getLong(4),
                                )
                                fileBudget -= 1
                            }
                        }
                    }
                }
                subdirs.sortBy { it.second.lowercase() }
                for ((id, childName, childRel) in subdirs) {
                    dirs += walk(id, childName, childRel, depth + 1)
                }
                files.sortBy { it.name.lowercase() }
                val deep = files.size + dirs.sumOf { it.pdfCount }
                return FolderNode(name, rel, dirs, files, pdfCount = deep)
            }
            runCatching {
                walk(DocumentsContract.getTreeDocumentId(tree), rootName, "", 0)
            }.getOrElse { FolderNode(rootName, "", emptyList(), emptyList(), 0) }
        }

    /** Flat PDF list (all nested files). Used for search indexing. */
    suspend fun listPdfs(tree: Uri, maxDepth: Int = 8, maxFiles: Int = 3000): List<FolderFile> =
        listAllDocs(tree, maxDepth, maxFiles).filter { it.name.endsWith(".pdf", ignoreCase = true) }

    /** Flat PDF + Markdown/text notes under a library tree (for open + wikilink resolve). */
    suspend fun listAllDocs(tree: Uri, maxDepth: Int = 8, maxFiles: Int = 3000): List<FolderFile> {
        val name = runCatching {
            val doc = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree))
            app.contentResolver.query(doc, arrayOf(DocumentsContract.Document.COLUMN_DISPLAY_NAME), null, null, null)?.use { c ->
                if (c.moveToFirst()) c.getString(0) else null
            }
        }.getOrNull() ?: "Folder"
        return scanTree(tree, name, maxDepth, maxFiles).allFiles()
    }

    companion object {
        private const val KEY = "recents"
        private const val FOLDERS = "folders"
        private const val MAX = 200

        private fun shouldSkipDir(name: String): Boolean =
            name.equals("node_modules", true) ||
                name.equals("dist", true) ||
                name.equals(".git", true) ||
                name.equals(".stfolder", true) ||
                name.equals(".stversions", true)

        /** PDFs and Markdown/text notes shown in Home. [FolderNode.pdfCount] counts these. */
        fun isLibraryDoc(mime: String, name: String): Boolean {
            if (mime == "application/pdf" || name.endsWith(".pdf", ignoreCase = true)) return true
            if (name.endsWith(".md", true) || name.endsWith(".markdown", true) || name.endsWith(".txt", true)) return true
            return mime == "text/markdown" || mime == "text/x-markdown" || mime == "text/plain"
        }
    }
}

@Serializable
data class LibraryFolder(val uri: String, val name: String)

data class FolderFile(val uri: String, val name: String, val path: String, val sizeBytes: Long, val modified: Long)

/** One folder in a scanned tree (desktop homeModel scan shape). */
data class FolderNode(
    val name: String,
    val rel: String,
    val dirs: List<FolderNode>,
    val files: List<FolderFile>,
    val pdfCount: Int,
) {
    fun child(rel: String): FolderNode? {
        if (rel.isEmpty()) return this
        val parts = rel.split('/')
        var cur: FolderNode = this
        for (p in parts) {
            cur = cur.dirs.firstOrNull { it.name == p } ?: return null
        }
        return cur
    }

    fun allFiles(): List<FolderFile> {
        val out = ArrayList<FolderFile>()
        fun walk(n: FolderNode) {
            out += n.files
            n.dirs.forEach(::walk)
        }
        walk(this)
        return out
    }

    /** Folders at any depth whose name matches [q] (for search). */
    fun matchingDirs(q: String): List<FolderNode> {
        if (q.isBlank()) return emptyList()
        val out = ArrayList<FolderNode>()
        fun walk(n: FolderNode) {
            n.dirs.forEach { d ->
                if (d.name.contains(q, ignoreCase = true)) out += d
                walk(d)
            }
        }
        walk(this)
        return out
    }
}
