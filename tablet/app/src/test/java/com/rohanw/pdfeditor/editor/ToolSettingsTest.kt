package com.rohanw.pdfeditor.editor

import com.rohanw.pdfeditor.ui.toolbar.Dock
import com.rohanw.pdfeditor.ui.toolbar.Placement
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ToolSettingsTest {
    private fun roundTrip(s: ToolSettings) = ToolSettings.fromJson(JSONObject(ToolSettings.toJson(s).toString()))

    @Test fun defaultBarIsDockedLeftAndCentred() {
        val d = ToolSettings()
        assertEquals(Dock.LEFT, d.bar.dock)
        assertEquals(0.5f, d.bar.along, 0f)
        assertTrue(d.bar.vertical)
        assertFalse(d.barCollapsed)
    }

    @Test fun barFieldsRoundTrip() {
        val s = ToolSettings(
            bar = Placement(Dock.FLOAT, along = 0.3f, x = 0.25f, y = 0.75f, vertical = false),
            barCollapsed = true,
            favorites = listOf(PenPreset(false, "#2563eb", 2.0)),
        )
        val back = roundTrip(s)
        assertEquals(s.bar, back.bar)
        assertTrue(back.barCollapsed)
        assertEquals(s.favorites, back.favorites)
    }

    @Test fun dockedOrientationFollowsTheEdge() {
        val back = roundTrip(ToolSettings(bar = Placement(Dock.TOP, along = 0.6f, vertical = true)))
        assertEquals(Dock.TOP, back.bar.dock)
        assertFalse(back.bar.vertical)
    }

    @Test fun badBarValuesAreClampedOrDefaulted() {
        val o = JSONObject()
            .put("barDock", "SIDEWAYS")
            .put("barAlong", 7.5)
            .put("barX", -3.0)
            .put("barY", 2.0)
            .put("barCollapsed", "nope")
        val s = ToolSettings.fromJson(o)
        assertEquals(Dock.LEFT, s.bar.dock)
        assertEquals(1f, s.bar.along, 0f)
        assertEquals(0f, s.bar.x, 0f)
        assertEquals(1f, s.bar.y, 0f)
        assertFalse(s.barCollapsed)
    }

    @Test fun oldSettingsWithoutBarFieldsStillLoad() {
        val s = ToolSettings.fromJson(JSONObject().put("penColor", "#dc2626").put("penWidth", 99.0))
        assertEquals("#dc2626", s.penColor)
        assertEquals(12.0, s.penWidth, 0.0)
        assertEquals(Placement(), s.bar)
    }
}
