package com.rohanw.kulasatchel.bubble

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.IBinder
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.core.app.NotificationCompat
import com.rohanw.kulasatchel.MainActivity
import com.rohanw.kulasatchel.R
import com.rohanw.kulasatchel.clipboard.ClipItem
import com.rohanw.kulasatchel.clipboard.ClipboardHistoryStore
import com.rohanw.kulasatchel.clipboard.ClipboardRing
import com.rohanw.kulasatchel.clipboard.MockClips
import com.rohanw.kulasatchel.ime.SatchelClipboardImeService

/**
 * Floating orb + cute clipboard sheet (board 9).
 * Overlay is FLAG_NOT_FOCUSABLE so the page underneath keeps focus.
 * Mock clips until Live history + IME insert are wired.
 */
class CaptureBubbleService : Service() {
    private var wm: WindowManager? = null
    private var bubble: View? = null
    private var expanded: View? = null
    private var clipboardSheet: View? = null
    private var wheel: ClipboardRing.WheelView? = null
    private var scrim: View? = null
    private var params: WindowManager.LayoutParams? = null
    private lateinit var history: ClipboardHistoryStore

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        history = ClipboardHistoryStore(applicationContext)
        // Seed mock once so the sheet isn’t empty before the first real copy.
        if (history.list().isEmpty()) {
            history.replaceAll(MockClips.week())
        }
        ensureChannel()
        startForeground(NOTIF_ID, buildNotification())
        wm = getSystemService(WINDOW_SERVICE) as WindowManager
        showCollapsed()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_EXPAND -> showClipboardSheet()
            ACTION_CAPTURE_MENU -> showCaptureMenu()
        }
        return START_STICKY
    }

    override fun onDestroy() {
        removeAll()
        super.onDestroy()
    }

    private fun showCollapsed() {
        hideClipboardSheet()
        removeOverlay(expanded)
        expanded = null
        if (bubble != null) return
        val size = dp(56)
        val circle = GradientDrawable().apply {
            shape = GradientDrawable.OVAL
            setColor(0xFFC8441B.toInt())
        }
        val label = TextView(this).apply {
            text = "⎘"
            textSize = 22f
            setTextColor(0xFFFFF4E6.toInt())
            gravity = Gravity.CENTER
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }
        val btn = FrameLayout(this).apply {
            background = circle
            contentDescription = "Clipboard"
            addView(
                label,
                FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    Gravity.CENTER,
                ),
            )
            setOnClickListener { showClipboardSheet() }
            setOnLongClickListener {
                showCaptureMenu()
                true
            }
            setOnTouchListener(dragToHide())
        }
        val lp = baseParams().apply {
            width = size
            height = size
            gravity = Gravity.TOP or Gravity.END
            x = dp(12)
            y = dp(120)
        }
        params = lp
        bubble = btn
        runCatching { wm?.addView(btn, lp) }
    }

    private fun showClipboardSheet() {
        if (clipboardSheet != null) return
        removeOverlay(expanded)
        expanded = null

        // Transparent dismiss layer — no dim; page stays fully visible.
        val scrimView = View(this).apply {
            setBackgroundColor(0x00000000)
            setOnClickListener { hideClipboardSheet() }
        }
        val scrimLp = WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.MATCH_PARENT,
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)
                WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
            else
                @Suppress("DEPRECATION") WindowManager.LayoutParams.TYPE_PHONE,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT,
        )
        scrim = scrimView
        runCatching { wm?.addView(scrimView, scrimLp) }

        // Full-screen wheel; hub = orb center. Page underneath stays readable (no dim).
        val dm = resources.displayMetrics
        val screenW = dm.widthPixels
        val screenH = dm.heightPixels
        val hub = orbCenterOnScreen()
        val ring = ClipboardRing.build(
            this,
            history.list(),
            screenW,
            screenH,
            hub.first,
            hub.second,
            ClipboardRing.Actions(
                onPasteOrCopy = { clip -> pasteOrCopy(clip); hideClipboardSheet() },
                onCopyOnly = { clip -> copyToSystem(clip); toast("Copied") },
                onKeepCapture = { clip ->
                    if (clip.kind == "text" && clip.text.startsWith("http")) {
                        openCapture(ACTION_LINK, clip.text)
                    } else if (clip.kind == "text" && clip.text.isNotBlank()) {
                        openCapture(ACTION_NOTE, clip.text)
                    } else {
                        openCapture(ACTION_NOTE, clip.text)
                    }
                    toast("Opening Capture…")
                    hideClipboardSheet()
                },
                onDelete = { clip ->
                    history.remove(clip.id)
                    wheel?.replaceClips(history.list())
                        ?: run {
                            hideClipboardSheet()
                            showClipboardSheet()
                        }
                },
            ),
        )
        wheel = ring

        val ringLp = WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.MATCH_PARENT,
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)
                WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
            else
                @Suppress("DEPRECATION") WindowManager.LayoutParams.TYPE_PHONE,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = 0
            y = 0
        }
        clipboardSheet = ring
        runCatching { wm?.addView(ring, ringLp) }
        // Keep the orb above the full-screen wheel so it stays the visible hub + drag target.
        bringBubbleToFront()
    }

    private fun bringBubbleToFront() {
        val b = bubble ?: return
        val lp = params ?: return
        runCatching { wm?.removeView(b) }
        runCatching { wm?.addView(b, lp) }
    }

    private fun hideClipboardSheet() {
        removeOverlay(clipboardSheet)
        removeOverlay(scrim)
        clipboardSheet = null
        wheel = null
        scrim = null
    }

    /** Orb center in screen / full-overlay coordinates (TOP|END WindowManager params). */
    private fun orbCenterOnScreen(): Pair<Float, Float> {
        val lp = params
        val orbSize = dp(56).toFloat()
        val dm = resources.displayMetrics
        val xFromEnd = (lp?.x ?: dp(12)).toFloat()
        val yFromTop = (lp?.y ?: dp(120)).toFloat()
        val cx = dm.widthPixels - xFromEnd - orbSize / 2f
        val cy = yFromTop + orbSize / 2f
        return cx to cy
    }

    private fun syncWheelHub() {
        val w = wheel ?: return
        val (cx, cy) = orbCenterOnScreen()
        w.setHub(cx, cy)
    }

    private fun showCaptureMenu() {
        hideClipboardSheet()
        removeOverlay(bubble)
        bubble = null
        if (expanded != null) return
        val col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(12), dp(12), dp(12), dp(12))
            background = GradientDrawable().apply {
                setColor(0xFFF7F3EB.toInt())
                cornerRadius = dp(20).toFloat()
            }
        }
        col.addView(TextView(this).apply {
            text = "Capture"
            textSize = 16f
            setTextColor(0xFF1A1714.toInt())
            setPadding(0, 0, 0, dp(8))
        })
        for ((action, label) in listOf(
            ACTION_NOTE to "Note",
            ACTION_VOICE to "Voice",
            ACTION_PHOTO to "Photo",
            ACTION_LINK to "Link",
            ACTION_SNIP to "Snip",
        )) {
            col.addView(Button(this).apply {
                text = label
                setOnClickListener {
                    openCapture(action)
                    showCollapsed()
                }
            })
        }
        col.addView(Button(this).apply {
            text = "Clipboard"
            setOnClickListener {
                showCollapsed()
                showClipboardSheet()
            }
        })
        col.addView(Button(this).apply {
            text = "Collapse"
            setOnClickListener { showCollapsed() }
        })
        val lp = baseParams().apply {
            width = dp(200)
            height = WindowManager.LayoutParams.WRAP_CONTENT
            gravity = Gravity.TOP or Gravity.END
            x = dp(12)
            y = dp(100)
        }
        expanded = col
        runCatching { wm?.addView(col, lp) }
    }

    private fun pasteOrCopy(clip: ClipItem) {
        if (clip.kind == "text" && clip.text.isNotBlank()) {
            SatchelClipboardImeService.requestInsert(this, text = clip.text)
            copyToSystem(clip)
            toast("Pasted")
            return
        }
        copyToSystem(clip)
        toast("Copied — long-press to paste")
    }

    private fun copyToSystem(clip: ClipItem) {
        val cm = getSystemService(CLIPBOARD_SERVICE) as ClipboardManager
        if (clip.kind == "text" && clip.text.isNotBlank()) {
            cm.setPrimaryClip(ClipData.newPlainText("kula-clipboard", clip.text))
            return
        }
        val path = clip.localPath
        if (path.isNotBlank()) {
            val file = java.io.File(path)
            if (file.isFile) {
                val uri = androidx.core.content.FileProvider.getUriForFile(
                    this,
                    "$packageName.files",
                    file,
                )
                cm.setPrimaryClip(ClipData.newUri(contentResolver, "kula-clipboard", uri))
                return
            }
        }
        cm.setPrimaryClip(ClipData.newPlainText("kula-clipboard", "[photo clip ${clip.id}]"))
    }

    private fun toast(msg: String) {
        Toast.makeText(this, msg, Toast.LENGTH_SHORT).show()
    }

    private fun openCapture(action: String, text: String = "") {
        val i = Intent(this, MainActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            putExtra(EXTRA_BUBBLE_ACTION, action)
            if (text.isNotEmpty()) putExtra(EXTRA_BUBBLE_TEXT, text)
        }
        startActivity(i)
    }

    private fun dragToHide(): View.OnTouchListener {
        var downX = 0f
        var downY = 0f
        var startX = 0
        var startY = 0
        var moved = false
        return View.OnTouchListener { v, e ->
            val lp = params ?: return@OnTouchListener false
            when (e.action) {
                MotionEvent.ACTION_DOWN -> {
                    downX = e.rawX
                    downY = e.rawY
                    startX = lp.x
                    startY = lp.y
                    moved = false
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = e.rawX - downX
                    val dy = e.rawY - downY
                    if (kotlin.math.abs(dx) > 8 || kotlin.math.abs(dy) > 8) moved = true
                    lp.x = startX - dx.toInt()
                    lp.y = startY + dy.toInt()
                    wm?.updateViewLayout(v, lp)
                    // Wheel stays centered on the movable orb
                    syncWheelHub()
                    true
                }
                MotionEvent.ACTION_UP -> {
                    if (lp.y > resources.displayMetrics.heightPixels * 0.75) {
                        BubblePrefs(this).enabled = false
                        stopSelf()
                    } else if (!moved) {
                        v.performClick()
                    }
                    true
                }
                else -> false
            }
        }
    }

    private fun baseParams() = WindowManager.LayoutParams(
        WindowManager.LayoutParams.WRAP_CONTENT,
        WindowManager.LayoutParams.WRAP_CONTENT,
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        else
            @Suppress("DEPRECATION") WindowManager.LayoutParams.TYPE_PHONE,
        WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
        PixelFormat.TRANSLUCENT,
    )

    private fun removeAll() {
        hideClipboardSheet()
        removeOverlay(bubble)
        removeOverlay(expanded)
        bubble = null
        expanded = null
    }

    private fun removeOverlay(v: View?) {
        if (v != null) runCatching { wm?.removeView(v) }
    }

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    private fun ensureChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL, "Capture bubble", NotificationManager.IMPORTANCE_LOW),
        )
    }

    private fun buildNotification(): Notification {
        val open = PendingIntent.getActivity(
            this, 0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val clip = PendingIntent.getService(
            this, 1,
            Intent(this, CaptureBubbleService::class.java).setAction(ACTION_EXPAND),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        return NotificationCompat.Builder(this, CHANNEL)
            .setContentTitle("Satchel clipboard is on")
            .setContentText("Tap the bubble for recent clips")
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentIntent(open)
            .addAction(0, "Clipboard", clip)
            .setOngoing(true)
            .build()
    }

    companion object {
        const val CHANNEL = "satchel_capture"
        const val NOTIF_ID = 42
        const val ACTION_STOP = "com.rohanw.kulasatchel.bubble.STOP"
        const val ACTION_EXPAND = "com.rohanw.kulasatchel.bubble.EXPAND"
        const val ACTION_CAPTURE_MENU = "com.rohanw.kulasatchel.bubble.CAPTURE"
        const val ACTION_NOTE = "note"
        const val ACTION_VOICE = "voice"
        const val ACTION_PHOTO = "photo"
        const val ACTION_LINK = "link"
        const val ACTION_SNIP = "snip"
        const val EXTRA_BUBBLE_ACTION = "bubble_action"
        const val EXTRA_BUBBLE_TEXT = "bubble_text"

        fun start(ctx: Context) {
            val i = Intent(ctx, CaptureBubbleService::class.java)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) ctx.startForegroundService(i)
            else ctx.startService(i)
        }

        fun stop(ctx: Context) {
            ctx.startService(Intent(ctx, CaptureBubbleService::class.java).setAction(ACTION_STOP))
            ctx.stopService(Intent(ctx, CaptureBubbleService::class.java))
        }
    }
}
