package com.rohanw.kulasatchel

import com.rohanw.kulasatchel.vault.CaptureFormat
import com.rohanw.kulasatchel.vault.InboxActions
import com.rohanw.kulasatchel.vault.KeepFormat
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class InboxActionsTest {
    @Test
    fun todoLinesFromChecklistAndLabels() {
        val note = CaptureFormat.captureNoteText(
            body = "- [ ] Buy milk\n- [ ] Eggs\n",
            kind = "list",
            labels = listOf("errands"),
        )
        val lines = InboxActions.todoLinesFor(note, "Inbox/2026-12-07-phone-cap.md", listId = "st")
        assertEquals(2, lines.size)
        assertTrue(lines[0].contains("Buy milk"))
        assertTrue(lines[0].contains("[list:: st]"))
        assertTrue(lines[0].contains("#errands") || lines[1].contains("#errands"))
        assertTrue(lines[0].contains("[[Inbox/2026-12-07-phone-cap]]"))
    }

    @Test
    fun parseLabelsField() {
        assertEquals(listOf("a", "b", "c"), InboxActions.parseLabelsField("#a, b  #c"))
    }

    @Test
    fun trashFlagRoundTrip() {
        val card = KeepFormat.newCardText(kind = "note", body = "Hello")
        val trashed = KeepFormat.withTrashed(card, true)
        assertTrue(KeepFormat.parseCard(trashed).trashed)
        val restored = KeepFormat.withTrashed(trashed, false)
        assertEquals(false, KeepFormat.parseCard(restored).trashed)
    }
}
