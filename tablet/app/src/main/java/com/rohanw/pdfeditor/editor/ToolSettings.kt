package com.rohanw.pdfeditor.editor

import android.content.Context
import com.rohanw.pdfeditor.ui.toolbar.Dock
import com.rohanw.pdfeditor.ui.toolbar.Placement
import org.json.JSONArray
import org.json.JSONObject

/** A saved pen: tap it to switch to that tool, colour and width. */
data class PenPreset(val highlighter: Boolean, val color: String, val width: Double)

/** Everything about the drawing tools that should survive closing the app. */
data class ToolSettings(
    val tool: Tool = Tool.Pen,
    val penColor: String = "#111827",
    val highlighterColor: String = "#fff200",
    val penWidth: Double = 2.0,
    val highlighterWidth: Double = 14.0,
    val eraserRadius: Double = 8.0,
    val eraserMode: EraserMode = EraserMode.Stroke,
    val highlightSnapToText: Boolean = true,
    val fingerDraws: Boolean = false,
    val penPalette: List<String> = DEFAULT_PEN_PALETTE,
    val highlighterPalette: List<String> = DEFAULT_HIGHLIGHTER_PALETTE,
    val favorites: List<PenPreset> = emptyList(),
    val bar: Placement = Placement(),
    val barCollapsed: Boolean = false,
) {
    companion object {
        val DEFAULT_PEN_PALETTE = listOf("#111827", "#2563eb", "#dc2626", "#16a34a", "#9333ea", "#f59e0b")
        val DEFAULT_HIGHLIGHTER_PALETTE = listOf("#fff200", "#a3e635", "#67e8f9", "#f9a8d4", "#fdba74")
        const val MAX_PALETTE = 16
        const val MAX_FAVORITES = 12
        const val ERASER_MIN = 2.0
        const val ERASER_MAX = 40.0

        /** Tools worth reopening on next launch; the rest fall back to the pen. */
        private val RESTORABLE = setOf(Tool.Hand, Tool.Select, Tool.Lasso, Tool.Pen, Tool.Highlighter, Tool.Eraser, Tool.Shape)

        private const val PREFS = "tools"
        private const val KEY = "settings"

        fun load(context: Context): ToolSettings {
            val raw = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null) ?: return ToolSettings()
            return runCatching { fromJson(JSONObject(raw)) }.getOrDefault(ToolSettings())
        }

        fun save(context: Context, s: ToolSettings) {
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, toJson(s).toString()).apply()
        }

        internal fun toJson(s: ToolSettings) = JSONObject().apply {
            put("tool", s.tool.name)
            put("penColor", s.penColor)
            put("highlighterColor", s.highlighterColor)
            put("penWidth", s.penWidth)
            put("highlighterWidth", s.highlighterWidth)
            put("eraserRadius", s.eraserRadius)
            put("eraserMode", s.eraserMode.name)
            put("highlightSnapToText", s.highlightSnapToText)
            put("fingerDraws", s.fingerDraws)
            put("penPalette", JSONArray(s.penPalette))
            put("highlighterPalette", JSONArray(s.highlighterPalette))
            put("favorites", JSONArray(s.favorites.map {
                JSONObject().put("highlighter", it.highlighter).put("color", it.color).put("width", it.width)
            }))
            put("barDock", s.bar.dock.name)
            put("barAlong", s.bar.along.toDouble())
            put("barX", s.bar.x.toDouble())
            put("barY", s.bar.y.toDouble())
            put("barVertical", s.bar.vertical)
            put("barCollapsed", s.barCollapsed)
        }

        internal fun fromJson(o: JSONObject): ToolSettings {
            val d = ToolSettings()
            fun strings(key: String, fallback: List<String>): List<String> {
                val arr = o.optJSONArray(key) ?: return fallback
                return (0 until arr.length()).mapNotNull { arr.optString(it).takeIf(::isColor) }.distinct().take(MAX_PALETTE)
            }
            val favs = o.optJSONArray("favorites")?.let { arr ->
                (0 until arr.length()).mapNotNull { i ->
                    val f = arr.optJSONObject(i) ?: return@mapNotNull null
                    val color = f.optString("color").takeIf(::isColor) ?: return@mapNotNull null
                    PenPreset(f.optBoolean("highlighter"), color, f.optDouble("width", 2.0).coerceIn(0.5, 40.0))
                }
            } ?: emptyList()
            val tool = runCatching { Tool.valueOf(o.optString("tool")) }.getOrNull()?.takeIf { it in RESTORABLE } ?: d.tool
            val bar = Placement(
                dock = runCatching { Dock.valueOf(o.optString("barDock")) }.getOrDefault(d.bar.dock),
                along = o.optDouble("barAlong", d.bar.along.toDouble()).toFloat(),
                x = o.optDouble("barX", d.bar.x.toDouble()).toFloat(),
                y = o.optDouble("barY", d.bar.y.toDouble()).toFloat(),
                vertical = o.optBoolean("barVertical", d.bar.vertical),
            ).sanitized()
            return ToolSettings(
                tool = tool,
                penColor = o.optString("penColor").takeIf(::isColor) ?: d.penColor,
                highlighterColor = o.optString("highlighterColor").takeIf(::isColor) ?: d.highlighterColor,
                penWidth = o.optDouble("penWidth", d.penWidth).coerceIn(0.5, 12.0),
                highlighterWidth = o.optDouble("highlighterWidth", d.highlighterWidth).coerceIn(4.0, 40.0),
                eraserRadius = o.optDouble("eraserRadius", d.eraserRadius).coerceIn(ERASER_MIN, ERASER_MAX),
                eraserMode = runCatching { EraserMode.valueOf(o.optString("eraserMode")) }.getOrDefault(d.eraserMode),
                highlightSnapToText = o.optBoolean("highlightSnapToText", d.highlightSnapToText),
                fingerDraws = o.optBoolean("fingerDraws", d.fingerDraws),
                penPalette = strings("penPalette", d.penPalette),
                highlighterPalette = strings("highlighterPalette", d.highlighterPalette),
                favorites = favs.distinct().take(MAX_FAVORITES),
                bar = bar,
                barCollapsed = o.optBoolean("barCollapsed", d.barCollapsed),
            )
        }

        fun isColor(s: String) = Regex("^#[0-9a-fA-F]{6}$").matches(s)
    }
}
