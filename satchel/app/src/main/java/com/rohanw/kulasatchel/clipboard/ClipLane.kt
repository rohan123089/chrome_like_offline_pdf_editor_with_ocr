package com.rohanw.kulasatchel.clipboard

import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import com.rohanw.kulasatchel.cloud.CardSyncRunner
import com.rohanw.kulasatchel.cloud.LivePairing
import com.rohanw.kulasatchel.ime.SatchelClipboardImeService
import java.io.File
import java.util.UUID

/**
 * The phone's one live connection to the other devices. It carries clipboard copies and the "cards changed" signal.
 * It is open while anything holds it: the Satchel screen, the floating bubble, or the clipboard keyboard.
 *
 * What Android allows: any app may put something ON the clipboard, so copies from the laptop arrive whenever the lane is
 * open. Reading the clipboard is only allowed for the default keyboard, or for the app on screen. So copies made in
 * other apps are sent right away with the clipboard keyboard, and otherwise the next time Satchel is opened.
 */
object ClipLane {
    /** Marks what we put on the clipboard ourselves, so it is not sent back as a new copy. */
    private const val FROM_OTHER = "kula-other-device"
    private const val PREFS = "clip_lane"

    private val holders = HashSet<String>()
    private val main = Handler(Looper.getMainLooper())
    private var channel: ClipChannel? = null

    @Synchronized
    fun hold(context: Context, who: String) {
        val app = context.applicationContext
        holders += who
        if (channel != null || !ClipSyncPrefs(app).enabled) return
        channel = ClipChannel(
            app, ClipboardHistoryStore(app), LivePairing(app),
            onCards = { CardSyncRunner.soon(app, 0); CardSyncRunner.notesSoon(app) },
        ) { item -> if (ClipSyncPrefs(app).autoApply) main.post { apply(app, item) } }
            .also { it.start() }
    }

    @Synchronized
    fun release(who: String) {
        holders -= who
        if (holders.isNotEmpty()) return
        channel?.stop()
        channel = null
    }

    @Synchronized
    private fun current(): ClipChannel? = channel

    /** After pairing with a new code. */
    fun reconnect() { current()?.reconnect() }

    /** Tell the other devices to fetch Keep, Inbox, Todo and Read now. */
    fun nudgeCards() { current()?.nudgeCards() }

    /** Delete a clip here and on the other devices. */
    fun remove(context: Context, id: String): List<ClipItem> {
        val left = ClipboardHistoryStore(context.applicationContext).remove(id)
        current()?.publishRemoval(id)
        return left
    }

    private fun apply(app: Context, item: ClipItem) {
        val cm = app.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        runCatching {
            if (item.kind == "text") {
                cm.setPrimaryClip(ClipData.newPlainText(FROM_OTHER, item.text))
            } else {
                val file = File(item.localPath).takeIf { it.isFile } ?: return
                val uri = androidx.core.content.FileProvider.getUriForFile(app, "${app.packageName}.files", file)
                cm.setPrimaryClip(ClipData.newUri(app.contentResolver, FROM_OTHER, uri))
            }
        }
    }

    /**
     * Save and send what is on the clipboard now, if it is new. Called by the keyboard on every copy and by the Satchel
     * screen when it comes to the front. Returns true when something new was saved.
     */
    fun capture(context: Context): Boolean {
        val app = context.applicationContext
        val cm = app.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        val desc = cm.primaryClipDescription ?: return false
        if (desc.label?.toString() == FROM_OTHER) return false
        if (desc.extras?.getBoolean("android.content.extra.IS_SENSITIVE") == true) return false
        if (desc.hasMimeType("text/password")) return false
        // The same copy is seen again each time Satchel opens: its timestamp tells it apart from a new one.
        val prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val stamp = desc.timestamp
        if (stamp > 0 && prefs.getLong("last", 0L) == stamp) return false
        val clip = cm.primaryClip ?: return false
        if (clip.itemCount < 1) return false
        prefs.edit().putLong("last", stamp).apply()

        val store = ClipboardHistoryStore(app)
        val now = System.currentTimeMillis()
        // Prefer the picture (screenshots, Photos) over any label text that came with it.
        val image = imageUri(app, desc, clip)?.let { ClipboardImages.saveFromUri(app, it) }
        if (image != null) {
            val photo = ClipItem(
                // A fresh id each time: a photo deleted from history and copied again must not count as deleted.
                id = "${image.id}-$now", t = now, kind = "image", device = "phone",
                localPath = image.path, mime = image.mime, hash = image.hash, w = image.w, h = image.h,
            )
            store.upsert(photo)
            current()?.publish(photo, runCatching { File(image.path).readBytes() }.getOrNull())
        } else {
            val text = clip.getItemAt(0).coerceToText(app)?.toString()?.trim().orEmpty()
            if (text.isEmpty()) return false
            val note = ClipItem(id = UUID.randomUUID().toString(), t = now, kind = "text", text = text, device = "phone")
            store.upsert(note)
            current()?.publish(note)
        }
        app.sendBroadcast(Intent(SatchelClipboardImeService.ACTION_HISTORY_CHANGED).setPackage(app.packageName))
        return true
    }

    private fun imageUri(app: Context, desc: ClipDescription, clip: ClipData): Uri? {
        for (i in 0 until clip.itemCount) {
            val u = clip.getItemAt(i).uri ?: continue
            val type = runCatching { app.contentResolver.getType(u) }.getOrNull().orEmpty()
            val s = u.toString().lowercase()
            if (type.startsWith("image/") || desc.hasMimeType("image/*") || s.contains("image") ||
                s.endsWith(".jpg") || s.endsWith(".jpeg") || s.endsWith(".png") || s.endsWith(".webp")
            ) return u
        }
        return null
    }
}
