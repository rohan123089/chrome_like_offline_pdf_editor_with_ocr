package com.rohanw.kulasatchel.ime

import android.content.BroadcastReceiver
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.BitmapFactory
import android.inputmethodservice.InputMethodService
import android.net.Uri
import android.os.Build
import android.util.Base64
import android.view.View
import android.view.inputmethod.EditorInfo
import android.widget.Button
import android.widget.GridLayout
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import com.rohanw.kulasatchel.clipboard.ClipChannel
import com.rohanw.kulasatchel.clipboard.ClipItem
import com.rohanw.kulasatchel.clipboard.ClipSyncPrefs
import com.rohanw.kulasatchel.cloud.LivePairing
import com.rohanw.kulasatchel.clipboard.ClipboardHistoryStore
import com.rohanw.kulasatchel.clipboard.ClipboardImages
import java.util.UUID

/**
 * Default-IME license to hear every system copy (Chrome, Photos, …) plus a small keyboard
 * and recent-clip strip for one-tap insert.
 */
class SatchelClipboardImeService : InputMethodService() {
    private lateinit var store: ClipboardHistoryStore
    private var clipboard: ClipboardManager? = null
    private var strip: LinearLayout? = null
    private lateinit var syncPrefs: ClipSyncPrefs
    private var channel: ClipChannel? = null

    /** Ignore the clipboard change we just caused by applying another device's copy. */
    @Volatile private var suppressUntil = 0L

    private val clipListener = ClipboardManager.OnPrimaryClipChangedListener { ingestPrimaryClip() }

    private val insertReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action != ACTION_INSERT) return
            val text = intent.getStringExtra(EXTRA_TEXT).orEmpty()
            val imageB64 = intent.getStringExtra(EXTRA_IMAGE_B64).orEmpty()
            when {
                text.isNotBlank() -> insertText(text)
                imageB64.isNotBlank() -> insertImageB64(imageB64)
            }
        }
    }

    override fun onCreate() {
        super.onCreate()
        store = ClipboardHistoryStore(applicationContext)
        clipboard = getSystemService(CLIPBOARD_SERVICE) as ClipboardManager
        clipboard?.addPrimaryClipChangedListener(clipListener)
        syncPrefs = ClipSyncPrefs(applicationContext)
        if (syncPrefs.enabled) {
            channel = ClipChannel(applicationContext, store, LivePairing(applicationContext)) { item ->
                if (syncPrefs.autoApply) android.os.Handler(mainLooper).post { applyRemote(item) }
            }.also { it.start() }
        }
        val filter = IntentFilter(ACTION_INSERT)
        if (Build.VERSION.SDK_INT >= 33) {
            registerReceiver(insertReceiver, filter, RECEIVER_NOT_EXPORTED)
        } else {
            @Suppress("UnspecifiedRegisterReceiverFlag")
            registerReceiver(insertReceiver, filter)
        }
    }

    override fun onDestroy() {
        clipboard?.removePrimaryClipChangedListener(clipListener)
        channel?.stop()
        runCatching { unregisterReceiver(insertReceiver) }
        super.onDestroy()
    }

    override fun onCreateInputView(): View {
        val density = resources.displayMetrics.density
        val dp: (Int) -> Int = { v -> (v * density).toInt() }

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(0xFFF7F3EB.toInt())
            setPadding(dp(8), dp(8), dp(8), dp(8))
        }

        root.addView(
            TextView(this).apply {
                text = "Satchel clipboard"
                setTextColor(0xFF6B645C.toInt())
                textSize = 11f
                setPadding(dp(4), 0, 0, dp(4))
            },
        )

        val chipRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        strip = chipRow
        refreshStrip()
        root.addView(
            HorizontalScrollView(this).apply {
                isHorizontalScrollBarEnabled = false
                addView(chipRow)
            },
        )

        val keys = GridLayout(this).apply {
            columnCount = 10
            setPadding(0, dp(8), 0, 0)
        }
        val rows = listOf(
            "qwertyuiop",
            "asdfghjkl",
            "zxcvbnm",
        )
        for (row in rows) {
            for (ch in row) {
                keys.addView(keyButton(ch.toString(), dp) { insertText(ch.toString()) })
            }
        }
        keys.addView(keyButton("space", dp, wide = true) { insertText(" ") })
        keys.addView(keyButton("⌫", dp) { deleteBehind() })
        keys.addView(keyButton("done", dp) { requestHideSelf(0) })
        root.addView(keys)
        return root
    }

    override fun onStartInputView(info: EditorInfo?, restarting: Boolean) {
        super.onStartInputView(info, restarting)
        refreshStrip()
    }

    private fun refreshStrip() {
        val row = strip ?: return
        row.removeAllViews()
        val density = resources.displayMetrics.density
        fun dp(v: Int) = (v * density).toInt()
        val clips = store.list().take(8)
        if (clips.isEmpty()) {
            row.addView(
                TextView(this).apply {
                    text = "Copy something — it’ll show up here"
                    setTextColor(0xFF6B645C.toInt())
                    textSize = 12f
                    setPadding(dp(8), dp(10), dp(8), dp(10))
                },
            )
            return
        }
        for (clip in clips) {
            row.addView(
                Button(this).apply {
                    text = if (clip.kind == "image") "Photo" else clip.text.take(28).ifBlank { "…" }
                    textSize = 11f
                    setOnClickListener { insertClip(clip) }
                    minimumWidth = dp(72)
                },
            )
        }
    }

    private fun keyButton(label: String, dp: (Int) -> Int, wide: Boolean = false, onClick: () -> Unit): Button {
        return Button(this).apply {
            text = label
            textSize = 14f
            setOnClickListener { onClick() }
            layoutParams = GridLayout.LayoutParams().apply {
                width = if (wide) dp(96) else dp(34)
                height = dp(44)
                setMargins(dp(2), dp(2), dp(2), dp(2))
            }
        }
    }

    private fun applyRemote(item: ClipItem) {
        val cm = clipboard ?: return
        suppressUntil = System.currentTimeMillis() + 1_500
        if (item.kind == "text") {
            cm.setPrimaryClip(ClipData.newPlainText("kula-clipboard", item.text))
            return
        }
        val file = java.io.File(item.localPath).takeIf { it.isFile } ?: return
        val uri = androidx.core.content.FileProvider.getUriForFile(this, "$packageName.files", file)
        cm.setPrimaryClip(ClipData.newUri(contentResolver, "kula-clipboard", uri))
    }

    private fun ingestPrimaryClip() {
        if (System.currentTimeMillis() < suppressUntil) return
        val cm = clipboard ?: return
        val clip = cm.primaryClip ?: return
        if (clip.itemCount < 1) return
        val desc = cm.primaryClipDescription
        if (desc?.extras?.getBoolean("android.content.extra.IS_SENSITIVE") == true) return
        if (Build.VERSION.SDK_INT >= 24 && desc?.hasMimeType("text/password") == true) return

        val item = clip.getItemAt(0)
        // Prefer image (screenshots / Photos share) over any accompanying label text.
        if (isImageClip(desc, item)) {
            val uri = item.uri ?: findImageUri(clip)
            val saved = uri?.let { ClipboardImages.saveFromUri(this, it) }
            if (saved != null) {
                val photo = ClipItem(
                    id = saved.id,
                    t = System.currentTimeMillis(),
                    kind = "image",
                    text = "",
                    device = "phone",
                    imagePlaceholder = false,
                    localPath = saved.path,
                    mime = saved.mime,
                    hash = saved.hash,
                    w = saved.w,
                    h = saved.h,
                )
                store.upsert(photo)
                channel?.publish(photo, runCatching { java.io.File(saved.path).readBytes() }.getOrNull())
                refreshStrip()
                notifyHistoryChanged()
                return
            }
        }

        val text = item.coerceToText(this)?.toString()?.trim().orEmpty()
        if (text.isNotEmpty()) {
            val note = ClipItem(
                id = UUID.randomUUID().toString(),
                t = System.currentTimeMillis(),
                kind = "text",
                text = text,
                device = "phone",
            )
            store.upsert(note)
            channel?.publish(note)
            refreshStrip()
            notifyHistoryChanged()
        }
    }

    private fun isImageClip(desc: android.content.ClipDescription?, item: ClipData.Item): Boolean {
        if (desc?.hasMimeType("image/*") == true) return true
        val uri = item.uri ?: return false
        val type = runCatching { contentResolver.getType(uri) }.getOrNull().orEmpty()
        if (type.startsWith("image/")) return true
        return looksLikeImage(uri)
    }

    private fun findImageUri(clip: ClipData): Uri? {
        for (i in 0 until clip.itemCount) {
            val u = clip.getItemAt(i).uri ?: continue
            val type = runCatching { contentResolver.getType(u) }.getOrNull().orEmpty()
            if (type.startsWith("image/") || looksLikeImage(u)) return u
        }
        return null
    }

    private fun notifyHistoryChanged() {
        sendBroadcast(
            Intent(ACTION_HISTORY_CHANGED).setPackage(packageName),
        )
    }

    private fun looksLikeImage(uri: Uri): Boolean {
        val s = uri.toString().lowercase()
        return s.contains("image") || s.endsWith(".jpg") || s.endsWith(".jpeg") || s.endsWith(".png") || s.endsWith(".webp")
    }

    private fun insertClip(clip: ClipItem) {
        if (clip.kind == "text") {
            insertText(clip.text)
            return
        }
        val path = clip.localPath
        if (path.isBlank()) {
            Toast.makeText(this, "Photo not saved yet", Toast.LENGTH_SHORT).show()
            return
        }
        val file = java.io.File(path)
        if (!file.isFile) {
            Toast.makeText(this, "Photo file missing", Toast.LENGTH_SHORT).show()
            return
        }
        val uri = androidx.core.content.FileProvider.getUriForFile(
            this,
            "$packageName.files",
            file,
        )
        val cm = clipboard ?: return
        cm.setPrimaryClip(ClipData.newUri(contentResolver, "kula-clipboard", uri))
        Toast.makeText(this, "Image on clipboard — long-press to paste", Toast.LENGTH_SHORT).show()
    }

    private fun insertText(text: String) {
        val ic = currentInputConnection ?: return
        ic.beginBatchEdit()
        ic.commitText(text, 1)
        ic.endBatchEdit()
    }

    private fun insertImageB64(b64: String) {
        val ic = currentInputConnection ?: return
        val bytes = runCatching { Base64.decode(b64, Base64.DEFAULT) }.getOrNull() ?: return
        // Best-effort: many fields only accept text; still put on system clipboard.
        val bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
        if (bmp != null) {
            val cm = clipboard ?: return
            // Without a content URI provider, fall back to marking text.
            cm.setPrimaryClip(ClipData.newPlainText("kula-image", "[image]"))
            Toast.makeText(this, "Image on clipboard — long-press to paste", Toast.LENGTH_SHORT).show()
        }
        ic.commitText("", 1)
    }

    private fun deleteBehind() {
        currentInputConnection?.deleteSurroundingText(1, 0)
    }

    companion object {
        const val ACTION_INSERT = "com.rohanw.kulasatchel.ime.INSERT"
        const val ACTION_HISTORY_CHANGED = "com.rohanw.kulasatchel.clipboard.HISTORY"
        const val EXTRA_TEXT = "text"
        const val EXTRA_IMAGE_B64 = "image_b64"

        fun requestInsert(ctx: Context, text: String = "", imageB64: String = "") {
            ctx.sendBroadcast(
                Intent(ACTION_INSERT).setPackage(ctx.packageName).apply {
                    if (text.isNotEmpty()) putExtra(EXTRA_TEXT, text)
                    if (imageB64.isNotEmpty()) putExtra(EXTRA_IMAGE_B64, imageB64)
                },
            )
        }
    }
}
