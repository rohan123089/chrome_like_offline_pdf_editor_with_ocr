package com.rohanw.pdfeditor.ui.toolbar

enum class Dock { LEFT, RIGHT, TOP, BOTTOM, FLOAT }

/**
 * Where the floating tool bar sits, stored as fractions so it survives rotation and the page area
 * changing size. Docked: [along] is the bar's centre along that edge (0..1). Floating: [x]/[y] are
 * the top-left corner as a fraction of the free space (area minus bar), so 0..1 always stays on screen.
 */
data class Placement(
    val dock: Dock = Dock.LEFT,
    val along: Float = 0.5f,
    val x: Float = 0f,
    val y: Float = 0f,
    val vertical: Boolean = true,
) {
    fun sanitized() = copy(
        along = along.clean(0.5f),
        x = x.clean(0f),
        y = y.clean(0f),
        vertical = when (dock) {
            Dock.LEFT, Dock.RIGHT -> true
            Dock.TOP, Dock.BOTTOM -> false
            Dock.FLOAT -> vertical
        },
    )

    private fun Float.clean(fallback: Float) = if (isNaN()) fallback else coerceIn(0f, 1f)
}

data class BarOffset(val x: Float, val y: Float)

object BarPlacement {

    /**
     * The bar was released with its top-left at ([dropX], [dropY]) px while [barW]×[barH] px in its
     * current orientation. Within [threshold] px of an edge (or past it) it docks to the nearest edge;
     * otherwise it floats there, keeping its orientation.
     */
    fun snap(
        dropX: Float, dropY: Float,
        barW: Float, barH: Float,
        areaW: Float, areaH: Float,
        threshold: Float,
        vertical: Boolean,
    ): Placement {
        val gaps = listOf(
            Dock.LEFT to dropX,
            Dock.RIGHT to areaW - (dropX + barW),
            Dock.TOP to dropY,
            Dock.BOTTOM to areaH - (dropY + barH),
        )
        val (edge, gap) = gaps.minBy { it.second }
        if (gap <= threshold) {
            val along = when (edge) {
                Dock.LEFT, Dock.RIGHT -> fraction(dropY + barH / 2, areaH)
                else -> fraction(dropX + barW / 2, areaW)
            }
            return Placement(dock = edge, along = along).sanitized()
        }
        return Placement(
            dock = Dock.FLOAT,
            x = fraction(dropX, areaW - barW),
            y = fraction(dropY, areaH - barH),
            vertical = vertical,
        ).sanitized()
    }

    /** Top-left in px for [p] with the bar measuring [barW]×[barH] px, kept [margin] px inside the area. */
    fun resolve(p: Placement, barW: Float, barH: Float, areaW: Float, areaH: Float, margin: Float): BarOffset {
        val s = p.sanitized()
        return when (s.dock) {
            Dock.LEFT -> BarOffset(margin, centred(s.along, barH, areaH, margin))
            Dock.RIGHT -> BarOffset(areaW - barW - margin, centred(s.along, barH, areaH, margin))
            Dock.TOP -> BarOffset(centred(s.along, barW, areaW, margin), margin)
            Dock.BOTTOM -> BarOffset(centred(s.along, barW, areaW, margin), areaH - barH - margin)
            Dock.FLOAT -> BarOffset(
                (s.x * (areaW - barW)).coerceIn(0f, (areaW - barW).coerceAtLeast(0f)),
                (s.y * (areaH - barH)).coerceIn(0f, (areaH - barH).coerceAtLeast(0f)),
            )
        }.let { BarOffset(it.x.coerceAtLeast(0f), it.y.coerceAtLeast(0f)) }
    }

    /** Longest the bar may be along its main axis: the docked edge (or floating span) minus margins. */
    fun maxLength(p: Placement, areaW: Float, areaH: Float, margin: Float): Float {
        val s = p.sanitized()
        val edge = if (s.vertical) areaH else areaW
        return (edge - 2 * margin).coerceAtLeast(0f)
    }

    private fun centred(along: Float, size: Float, span: Float, margin: Float): Float {
        val lo = margin
        val hi = span - size - margin
        if (hi <= lo) return lo
        return (along * span - size / 2).coerceIn(lo, hi)
    }

    private fun fraction(value: Float, span: Float): Float =
        if (span <= 0f) 0f else (value / span).coerceIn(0f, 1f)
}
