package com.rohanw.kulasatchel.clipboard

import android.content.Context
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.View
import android.widget.HorizontalScrollView
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * Cute non-focus clipboard overlay: recent chips on top, scrollable week below.
 * Visual mock — tap copies text to system clipboard / toasts for images.
 */
object ClipboardSheet {
    private const val CREAM = 0xFFFFF8F0.toInt()
    private const val PAPER = 0xFFF7F3EB.toInt()
    private const val INK = 0xFF1A1714.toInt()
    private const val MUTED = 0xFF6B645C.toInt()
    private const val TERRACOTTA = 0xFFC8441B.toInt()
    private const val CHIP = 0xFFFFF4E6.toInt()
    private const val LINE = 0xFFE8E0D4.toInt()

    data class Actions(
        val onPasteOrCopy: (ClipItem) -> Unit,
        val onCopyOnly: (ClipItem) -> Unit,
        val onKeepCapture: (ClipItem) -> Unit,
        val onDelete: (ClipItem) -> Unit,
        val onDone: () -> Unit,
        val onOpenCapture: () -> Unit,
    )

    fun build(ctx: Context, clips: List<ClipItem>, actions: Actions): View {
        val density = ctx.resources.displayMetrics.density
        val dp: (Int) -> Int = { v -> (v * density).toInt() }

        val root = LinearLayout(ctx).apply {
            orientation = LinearLayout.VERTICAL
            background = roundRect(CREAM, dp(24))
            setPadding(dp(14), dp(12), dp(14), dp(14))
            elevation = 12f * density
        }

        // Header
        val header = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, 0, 0, dp(10))
        }
        header.addView(
            TextView(ctx).apply {
                text = "Clipboard"
                textSize = 17f
                setTextColor(INK)
                typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            },
        )
        header.addView(pillButton(ctx, dp, "Capture", muted = true) { actions.onOpenCapture() })
        header.addView(
            TextView(ctx).apply {
                text = "Done"
                textSize = 14f
                setTextColor(TERRACOTTA)
                setPadding(dp(12), dp(6), dp(4), dp(6))
                setOnClickListener { actions.onDone() }
            },
        )
        root.addView(header)

        if (clips.isEmpty()) {
            root.addView(
                TextView(ctx).apply {
                    text = "Nothing here yet — copy something and it’ll show up."
                    setTextColor(MUTED)
                    textSize = 13f
                    setPadding(0, dp(20), 0, dp(20))
                },
            )
            return root
        }

        val recent = clips.take(8)
        val rest = clips.drop(8)

        root.addView(
            TextView(ctx).apply {
                text = "Just now"
                textSize = 11f
                setTextColor(MUTED)
                setPadding(0, 0, 0, dp(6))
            },
        )

        val chipRow = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        for (clip in recent) {
            chipRow.addView(recentChip(ctx, dp, clip) { actions.onPasteOrCopy(clip) })
        }
        root.addView(
            HorizontalScrollView(ctx).apply {
                isHorizontalScrollBarEnabled = false
                overScrollMode = View.OVER_SCROLL_IF_CONTENT_SCROLLS
                addView(chipRow)
            },
        )

        root.addView(
            View(ctx).apply {
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    dp(1),
                ).also { it.topMargin = dp(12); it.bottomMargin = dp(8) }
                setBackgroundColor(LINE)
            },
        )

        root.addView(
            TextView(ctx).apply {
                text = "This week"
                textSize = 11f
                setTextColor(MUTED)
                setPadding(0, 0, 0, dp(6))
            },
        )

        val listCol = LinearLayout(ctx).apply { orientation = LinearLayout.VERTICAL }
        val weekItems = if (rest.isEmpty()) clips else rest
        for (clip in weekItems) {
            listCol.addView(weekRow(ctx, dp, clip, actions))
        }

        val maxListH = dp(220)
        root.addView(
            ScrollView(ctx).apply {
                isVerticalScrollBarEnabled = false
                overScrollMode = View.OVER_SCROLL_IF_CONTENT_SCROLLS
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    maxListH,
                )
                addView(listCol)
            },
        )

        return root
    }

    private fun recentChip(ctx: Context, dp: (Int) -> Int, clip: ClipItem, onTap: () -> Unit): View {
        val wrap = LinearLayout(ctx).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            background = roundRect(CHIP, dp(18))
            setPadding(dp(10), dp(10), dp(10), dp(10))
            layoutParams = LinearLayout.LayoutParams(dp(88), LinearLayout.LayoutParams.WRAP_CONTENT).also {
                it.marginEnd = dp(8)
            }
            minimumHeight = dp(88)
            setOnClickListener { onTap() }
        }
        if (clip.kind == "image" || clip.imagePlaceholder) {
            val thumb = ImageView(ctx).apply {
                scaleType = ImageView.ScaleType.CENTER_CROP
                background = GradientDrawable().apply {
                    shape = GradientDrawable.OVAL
                    setColor(0xFFE8D5C4.toInt())
                }
                clipToOutline = true
                outlineProvider = android.view.ViewOutlineProvider.BACKGROUND
                layoutParams = LinearLayout.LayoutParams(dp(44), dp(44)).also {
                    it.gravity = Gravity.CENTER_HORIZONTAL
                    it.bottomMargin = dp(6)
                }
                val bmp = ClipboardImages.loadBitmap(clip.localPath, maxEdge = 128)
                if (bmp != null) setImageBitmap(bmp)
            }
            wrap.addView(thumb)
            wrap.addView(
                TextView(ctx).apply {
                    text = "Photo"
                    textSize = 11f
                    setTextColor(MUTED)
                    gravity = Gravity.CENTER
                },
            )
        } else {
            wrap.addView(
                TextView(ctx).apply {
                    text = peek(clip.text, 42)
                    textSize = 12f
                    setTextColor(INK)
                    maxLines = 3
                    gravity = Gravity.CENTER
                },
            )
        }
        return wrap
    }

    private fun weekRow(ctx: Context, dp: (Int) -> Int, clip: ClipItem, actions: Actions): View {
        val row = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = roundRect(PAPER, dp(16))
            setPadding(dp(10), dp(10), dp(8), dp(10))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ).also { it.bottomMargin = dp(8) }
            setOnClickListener { actions.onPasteOrCopy(clip) }
        }

        if (clip.kind == "image" || clip.imagePlaceholder) {
            row.addView(
                ImageView(ctx).apply {
                    scaleType = ImageView.ScaleType.CENTER_CROP
                    background = GradientDrawable().apply {
                        shape = GradientDrawable.OVAL
                        setColor(0xFFE8D5C4.toInt())
                    }
                    clipToOutline = true
                    outlineProvider = android.view.ViewOutlineProvider.BACKGROUND
                    layoutParams = LinearLayout.LayoutParams(dp(36), dp(36)).also { it.marginEnd = dp(10) }
                    val bmp = ClipboardImages.loadBitmap(clip.localPath, maxEdge = 96)
                    if (bmp != null) setImageBitmap(bmp)
                },
            )
            row.addView(
                TextView(ctx).apply {
                    text = "Photo · ${clip.device}"
                    textSize = 13f
                    setTextColor(INK)
                    layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
                },
            )
        } else {
            row.addView(
                TextView(ctx).apply {
                    text = peek(clip.text, 90)
                    textSize = 13f
                    setTextColor(INK)
                    maxLines = 2
                    layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
                },
            )
        }

        val more = TextView(ctx).apply {
            text = "···"
            textSize = 16f
            setTextColor(MUTED)
            setPadding(dp(10), dp(4), dp(4), dp(4))
        }
        more.setOnClickListener { showOverflow(ctx, more, clip, actions) }
        row.addView(more)
        return row
    }

    private fun showOverflow(ctx: Context, anchor: View, clip: ClipItem, actions: Actions) {
        android.widget.PopupMenu(ctx, anchor).apply {
            menu.add(0, 1, 0, "Copy only")
            menu.add(0, 2, 1, "Keep in Capture")
            menu.add(0, 3, 2, "Delete")
            setOnMenuItemClickListener { item ->
                when (item.itemId) {
                    1 -> actions.onCopyOnly(clip)
                    2 -> actions.onKeepCapture(clip)
                    3 -> actions.onDelete(clip)
                }
                true
            }
            show()
        }
    }

    private fun pillButton(ctx: Context, dp: (Int) -> Int, label: String, muted: Boolean = false, onClick: () -> Unit): TextView {
        return TextView(ctx).apply {
            text = label
            textSize = 12f
            setTextColor(if (muted) MUTED else TERRACOTTA)
            background = roundRect(CHIP, dp(14))
            setPadding(dp(10), dp(5), dp(10), dp(5))
            setOnClickListener { onClick() }
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ).also { it.marginEnd = dp(6) }
        }
    }

    private fun roundRect(color: Int, radius: Int) = GradientDrawable().apply {
        shape = GradientDrawable.RECTANGLE
        setColor(color)
        cornerRadius = radius.toFloat()
    }

    private fun peek(text: String, max: Int): String {
        val t = text.trim()
        if (t.length <= max) return t
        return t.take(max - 1).trimEnd() + "…"
    }
}
