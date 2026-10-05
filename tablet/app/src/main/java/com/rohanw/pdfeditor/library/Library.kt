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

    /** PDFs under [tree], subfolders included, newest first. */
    suspend fun listPdfs(tree: Uri, maxDepth: Int = 6, maxFiles: Int = 3000): List<FolderFile> = withContext(Dispatchers.IO) {
        val out = ArrayList<FolderFile>()
        val resolver = app.contentResolver
        val cols = arrayOf(
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE,
            DocumentsContract.Document.COLUMN_SIZE,
            DocumentsContract.Document.COLUMN_LAST_MODIFIED,
        )
        fun walk(docId: String, path: String, depth: Int) {
            if (depth > maxDepth || out.size >= maxFiles) return
            val children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, docId)
            val subdirs = ArrayList<Pair<String, String>>()
            runCatching {
                resolver.query(children, cols, null, null, null)?.use { c ->
                    while (c.moveToNext() && out.size < maxFiles) {
                        val id = c.getString(0) ?: continue
                        val name = c.getString(1) ?: continue
                        val mime = c.getString(2).orEmpty()
                        if (name.startsWith(".")) continue
                        if (mime == DocumentsContract.Document.MIME_TYPE_DIR) {
                            subdirs += id to (if (path.isEmpty()) name else "$path/$name")
                        } else if (mime == "application/pdf" || name.endsWith(".pdf", ignoreCase = true)) {
                            val uri = DocumentsContract.buildDocumentUriUsingTree(tree, id)
                            out += FolderFile(uri.toString(), name, path, if (c.isNull(3)) 0 else c.getLong(3), if (c.isNull(4)) 0 else c.getLong(4))
                        }
                    }
                }
            }
            for ((id, p) in subdirs) walk(id, p, depth + 1)
        }
        runCatching { walk(DocumentsContract.getTreeDocumentId(tree), "", 0) }
        out.sortedByDescending { it.modified }
    }

    companion object {
        private const val KEY = "recents"
        private const val FOLDERS = "folders"
        private const val MAX = 200
    }
}

@Serializable
data class LibraryFolder(val uri: String, val name: String)

data class FolderFile(val uri: String, val name: String, val path: String, val sizeBytes: Long, val modified: Long)
