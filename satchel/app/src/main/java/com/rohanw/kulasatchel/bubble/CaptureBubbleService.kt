package com.rohanw.kulasatchel.bubble

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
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
import androidx.core.app.NotificationCompat
import com.rohanw.kulasatchel.MainActivity
import com.rohanw.kulasatchel.R
import com.rohanw.kulasatchel.vault.CaptureFormat

/**
 * Floating + overlay (board 9). Foreground service + SYSTEM_ALERT_WINDOW.
 * Off unless Settings enables it; does not auto-start on boot unless enabled.
 */
class CaptureBubbleService : Service() {
    private var wm: WindowManager? = null
    private var bubble: View? = null
    private var expanded: View? = null
    private var params: WindowManager.LayoutParams? = null
    private var clipboardBanner: View? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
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
            ACTION_CHECK_CLIP -> checkClipboard()
            ACTION_EXPAND -> showExpanded()
        }
        return START_STICKY
    }

    override fun onDestroy() {
        removeAll()
        super.onDestroy()
    }

    private fun showCollapsed() {
        removeOverlay(expanded)
        expanded = null
        if (bubble != null) return
        val size = dp(56)
        val circle = GradientDrawable().apply {
            shape = GradientDrawable.OVAL
            setColor(0xFFC8441B.toInt())
        }
        val label = TextView(this).apply {
            text = "+"
            textSize = 24f
            setTextColor(0xFFFFF4E6.toInt())
            gravity = Gravity.CENTER
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }
        val btn = FrameLayout(this).apply {
            background = circle
            contentDescription = "Capture"
            addView(
                label,
                FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    Gravity.CENTER,
                ),
            )
            setOnClickListener { showExpanded() }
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

    private fun showExpanded() {
        removeOverlay(bubble)
        bubble = null
        if (expanded != null) return
        val col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(12), dp(12), dp(12), dp(12))
            setBackgroundColor(0xFFF7F3EB.toInt())
        }
        col.addView(TextView(this).apply {
            text = "Capture"
            textSize = 16f
            setTextColor(0xFF1A1714.toInt())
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
            text = "Check clipboard"
            setOnClickListener { checkClipboard() }
        })
        col.addView(TextView(this).apply {
            text = "Drag here to hide"
            setTextColor(0xFF6B645C.toInt())
            setPadding(0, dp(8), 0, 0)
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
        checkClipboard()
    }

    private fun checkClipboard() {
        val cm = getSystemService(CLIPBOARD_SERVICE) as ClipboardManager
        val text = cm.primaryClip?.getItemAt(0)?.coerceToText(this)?.toString()?.trim().orEmpty()
        val url = CaptureFormat.extractUrl(text)
        if (url.isEmpty()) {
            removeOverlay(clipboardBanner)
            clipboardBanner = null
            return
        }
        if (clipboardBanner != null) return
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(12), dp(10), dp(12), dp(10))
            setBackgroundColor(0xFFFFF8F0.toInt())
        }
        row.addView(TextView(this).apply {
            this.text = "Link on your clipboard"
            setTextColor(0xFF1A1714.toInt())
        })
        row.addView(TextView(this).apply {
            this.text = url.take(80)
            setTextColor(0xFF6B645C.toInt())
            textSize = 12f
        })
        val actions = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        actions.addView(Button(this).apply {
            setText("Keep it")
            setOnClickListener {
                openCapture(ACTION_LINK, url)
                removeOverlay(clipboardBanner)
                clipboardBanner = null
            }
        })
        actions.addView(Button(this).apply {
            setText("Not this")
            setOnClickListener {
                removeOverlay(clipboardBanner)
                clipboardBanner = null
            }
        })
        row.addView(actions)
        val lp = baseParams().apply {
            width = dp(280)
            height = WindowManager.LayoutParams.WRAP_CONTENT
            gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
            y = dp(48)
        }
        clipboardBanner = row
        runCatching { wm?.addView(row, lp) }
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
        return View.OnTouchListener { v, e ->
            val lp = params ?: return@OnTouchListener false
            when (e.action) {
                MotionEvent.ACTION_DOWN -> {
                    downX = e.rawX
                    downY = e.rawY
                    startX = lp.x
                    startY = lp.y
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    lp.x = startX - (e.rawX - downX).toInt()
                    lp.y = startY + (e.rawY - downY).toInt()
                    wm?.updateViewLayout(v, lp)
                    true
                }
                MotionEvent.ACTION_UP -> {
                    if (lp.y > resources.displayMetrics.heightPixels * 0.75) {
                        BubblePrefs(this).enabled = false
                        stopSelf()
                    } else if (kotlin.math.abs(e.rawX - downX) < 8 && kotlin.math.abs(e.rawY - downY) < 8) {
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
        removeOverlay(bubble)
        removeOverlay(expanded)
        removeOverlay(clipboardBanner)
        bubble = null
        expanded = null
        clipboardBanner = null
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
            Intent(this, CaptureBubbleService::class.java).setAction(ACTION_CHECK_CLIP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        return NotificationCompat.Builder(this, CHANNEL)
            .setContentTitle("Satchel capture is on")
            .setContentText("Tap to open · clipboard check available")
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
        const val ACTION_CHECK_CLIP = "com.rohanw.kulasatchel.bubble.CLIP"
        const val ACTION_EXPAND = "com.rohanw.kulasatchel.bubble.EXPAND"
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
