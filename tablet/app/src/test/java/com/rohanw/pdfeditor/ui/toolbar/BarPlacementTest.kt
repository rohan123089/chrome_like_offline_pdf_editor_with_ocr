package com.rohanw.pdfeditor.ui.toolbar

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BarPlacementTest {
    private val areaW = 1200f
    private val areaH = 800f
    private val threshold = 56f
    private val margin = 12f
    private val eps = 0.001f

    private fun snap(x: Float, y: Float, w: Float = 52f, h: Float = 400f, vertical: Boolean = true) =
        BarPlacement.snap(x, y, w, h, areaW, areaH, threshold, vertical)

    @Test fun docksLeftWhenReleasedNearTheLeftEdge() {
        val p = snap(30f, 200f)
        assertEquals(Dock.LEFT, p.dock)
        assertTrue(p.vertical)
        assertEquals((200f + 200f) / areaH, p.along, eps)
    }

    @Test fun docksRightAndStaysVertical() {
        val p = snap(areaW - 52f - 20f, 100f, vertical = false)
        assertEquals(Dock.RIGHT, p.dock)
        assertTrue(p.vertical)
    }

    @Test fun docksTopAndBottomHorizontally() {
        val top = snap(500f, 10f, w = 400f, h = 52f)
        assertEquals(Dock.TOP, top.dock)
        assertFalse(top.vertical)
        assertEquals((500f + 200f) / areaW, top.along, eps)

        val bottom = snap(300f, areaH - 52f - 40f, w = 400f, h = 52f)
        assertEquals(Dock.BOTTOM, bottom.dock)
        assertFalse(bottom.vertical)
    }

    @Test fun floatsInTheMiddleAndKeepsItsOrientation() {
        val p = snap(500f, 200f, w = 400f, h = 52f, vertical = false)
        assertEquals(Dock.FLOAT, p.dock)
        assertFalse(p.vertical)
        assertEquals(500f / (areaW - 400f), p.x, eps)
        assertEquals(200f / (areaH - 52f), p.y, eps)

        val o = BarPlacement.resolve(p, 400f, 52f, areaW, areaH, margin)
        assertEquals(500f, o.x, 0.5f)
        assertEquals(200f, o.y, 0.5f)
    }

    @Test fun dropOffScreenDocksToThatEdge() {
        assertEquals(Dock.LEFT, snap(-300f, 300f).dock)
        assertEquals(Dock.BOTTOM, snap(600f, areaH + 50f, w = 400f, h = 52f).dock)
    }

    @Test fun floatingFractionsAreClampedOnScreen() {
        val p = BarPlacement.snap(-500f, 5000f, 52f, 400f, areaW, areaH, threshold = -10_000f, vertical = true)
        assertEquals(Dock.FLOAT, p.dock)
        assertEquals(0f, p.x, eps)
        assertEquals(1f, p.y, eps)
        val o = BarPlacement.resolve(p, 52f, 400f, areaW, areaH, margin)
        assertEquals(0f, o.x, eps)
        assertEquals(areaH - 400f, o.y, eps)
    }

    @Test fun dockedBarIsKeptInsideTheMarginsNearCorners() {
        val o = BarPlacement.resolve(Placement(Dock.LEFT, along = 0f), 52f, 400f, areaW, areaH, margin)
        assertEquals(margin, o.x, eps)
        assertEquals(margin, o.y, eps)
        val end = BarPlacement.resolve(Placement(Dock.RIGHT, along = 1f), 52f, 400f, areaW, areaH, margin)
        assertEquals(areaW - 52f - margin, end.x, eps)
        assertEquals(areaH - 400f - margin, end.y, eps)
    }

    @Test fun reclampsWhenTheAreaShrinksOrRotates() {
        val p = Placement(Dock.RIGHT, along = 0.5f)
        val wide = BarPlacement.resolve(p, 52f, 400f, 1200f, 800f, margin)
        assertEquals(1200f - 52f - margin, wide.x, eps)
        assertEquals(200f, wide.y, eps)
        // Study panel opens: page area narrows, bar follows the right edge.
        val narrow = BarPlacement.resolve(p, 52f, 400f, 860f, 800f, margin)
        assertEquals(860f - 52f - margin, narrow.x, eps)
        // Rotated to portrait: still centred on the same edge.
        val tall = BarPlacement.resolve(p, 52f, 400f, 800f, 1200f, margin)
        assertEquals(400f, tall.y, eps)

        val floating = Placement(Dock.FLOAT, x = 1f, y = 1f, vertical = false)
        val small = BarPlacement.resolve(floating, 400f, 52f, 600f, 500f, margin)
        assertEquals(200f, small.x, eps)
        assertEquals(448f, small.y, eps)
    }

    @Test fun barLongerThanTheEdgeStartsAtTheMargin() {
        val o = BarPlacement.resolve(Placement(Dock.LEFT, along = 0.9f), 52f, 900f, areaW, areaH, margin)
        assertEquals(margin, o.y, eps)
        assertEquals(areaH - 2 * margin, BarPlacement.maxLength(Placement(Dock.LEFT), areaW, areaH, margin), eps)
        assertEquals(areaW - 2 * margin, BarPlacement.maxLength(Placement(Dock.TOP), areaW, areaH, margin), eps)
    }

    @Test fun restoresFromStoredFractions() {
        val stored = Placement(Dock.BOTTOM, along = 0.25f, x = 3f, y = Float.NaN, vertical = true).sanitized()
        assertFalse(stored.vertical)
        assertEquals(1f, stored.x, eps)
        assertEquals(0f, stored.y, eps)
        val o = BarPlacement.resolve(stored, 400f, 52f, areaW, areaH, margin)
        assertEquals(areaH - 52f - margin, o.y, eps)
        assertEquals(0.25f * areaW - 200f, o.x, eps)
    }
}
