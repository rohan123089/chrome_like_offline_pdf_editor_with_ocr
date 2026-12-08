package com.rohanw.kulasatchel

import com.rohanw.kulasatchel.vault.KeepFormat
import com.rohanw.kulasatchel.vault.TodoStarsFormat
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class KeepPartialGapsTest {
    @Test
    fun remindRoundTrip() {
        val base = """
            ---
            type: keep-card
            keep: true
            kind: note
            color: plain
            ---

            Title

            Body
        """.trimIndent()
        val with = KeepFormat.withRemind(base, "Fri Dec 4 · 7:30 AM")
        assertTrue(with.contains("remind:"))
        assertEquals("Fri Dec 4 · 7:30 AM", KeepFormat.parseCard(with).props["remind"])
        val cleared = KeepFormat.withRemind(with, "")
        assertTrue(cleared.contains("remind:"))
    }

    @Test
    fun attachmentsFromFmAndWiki() {
        val text = """
            ---
            type: keep-card
            kind: note
            image: Keep/_attachments/a/photo.jpg
            file: Keep/_attachments/a/schedule.pdf
            ---

            Note

            ![[Keep/_attachments/a/extra.png]]
            [[Keep/_attachments/a/intake.md]]
        """.trimIndent()
        val atts = KeepFormat.attachmentsOf(text)
        assertTrue(atts.any { it.kind == "photo" && it.rel.contains("photo.jpg") })
        assertTrue(atts.any { it.kind == "file" && it.rel.contains("schedule.pdf") })
        assertTrue(atts.any { it.rel.contains("extra.png") })
        assertTrue(atts.any { it.rel.contains("intake.md") })
    }

    @Test
    fun linkedCrumb() {
        val card = KeepFormat.parseCard(
            """
            ---
            type: keep-card
            keep: true
            linked: true
            path: Medical School/Renal/Nephrotic.md
            ---

            Nephrotic vs nephritic
            """.trimIndent(),
        )
        val path = KeepFormat.linkedPathOf(card)
        assertEquals("Medical School/Renal/Nephrotic.md", path)
        assertTrue(KeepFormat.crumbOf(path).contains("Renal"))
        assertTrue(KeepFormat.crumbOf(path).contains("Nephrotic"))
    }

    @Test
    fun rankBetweenAndWallStyle() {
        val mid = com.rohanw.kulasatchel.vault.RankFormat.rankBetween("a0", "a2")
        assertTrue(mid > "a0" && mid < "a2")
        val style = com.rohanw.kulasatchel.vault.WallStyleFormat.parse(
            "---\ntype: keep-page\nbackground: dots\nsize: large\n---\n",
        )
        assertEquals("dots", style.background)
        assertEquals("large", style.size)
        val text = com.rohanw.kulasatchel.vault.WallStyleFormat.serialize("", style)
        assertTrue(text.contains("background: dots"))
        val withRank = KeepFormat.withRank(
            "---\ntype: keep-card\n---\n\nHi\n",
            mid,
        )
        assertTrue(KeepFormat.parseCard(withRank).rank.isNotEmpty())
    }

    @Test
    fun remindWithIso() {
        val base = "---\ntype: keep-card\nkind: note\n---\n\nTitle\n"
        val with = KeepFormat.withRemind(base, "Fri Dec 4 · 9:00 AM", "2026-12-04T09:00:00-06:00")
        assertEquals("Fri Dec 4 · 9:00 AM", KeepFormat.parseCard(with).props["remind"])
        assertTrue(KeepFormat.parseCard(with).props["remind_at"].orEmpty().contains("2026-12-04"))
    }

    @Test
    fun newCardAndAsChecklist() {
        val fresh = KeepFormat.newCardText(kind = "note", body = "Groceries\n\nmilk\neggs\n", created = "2026-12-06T19:00:00")
        assertEquals("note", KeepFormat.parseCard(fresh).kind)
        assertTrue(fresh.contains("type: keep-card"))
        assertTrue(fresh.contains("source: satchel"))
        val list = KeepFormat.asChecklist(fresh)
        assertEquals("list", KeepFormat.parseCard(list).kind)
        val items = KeepFormat.checklistPreview(list)
        assertTrue(items.any { it.text == "milk" })
        assertTrue(items.any { it.text == "eggs" })
    }

    @Test
    fun todoStarsVaultFormat() {
        val empty = TodoStarsFormat.parse("", "2026-12-06")
        assertEquals(emptyList<String>(), empty.keys)
        val toggled = TodoStarsFormat.toggle("", "Todo/a.md|buy milk", "2026-12-06")
        assertTrue(toggled.starred)
        assertEquals(1, toggled.keys.size)
        val again = TodoStarsFormat.toggle(toggled.text, "Todo/a.md|buy milk", "2026-12-06")
        assertFalse(again.starred)
        assertTrue(again.keys.isEmpty())
        val full = TodoStarsFormat.toggle(
            TodoStarsFormat.serialize("2026-12-06", listOf("a", "b", "c")),
            "d",
            "2026-12-06",
        )
        assertTrue(full.full)
    }

    @Test
    fun embedsAreHiddenFromEditorButKeptOnSave() {
        val text = """
            ---
            type: keep-card
            kind: note
            image: Keep/_attachments/a/image.jpg
            ---

            Trip

            Packing list [[Medical School/Renal]]

            ![[Keep/_attachments/b/image.png]]
        """.trimIndent()
        val card = KeepFormat.parseCard(text)
        assertEquals("Trip", card.title)
        val editable = KeepFormat.editableBody(card)
        assertEquals("Packing list [[Medical School/Renal]]", editable)
        val saved = KeepFormat.withEmbedsKept(card.body, KeepFormat.composeBody("Trip", "Packing list edited"))
        assertTrue(saved.contains("![[Keep/_attachments/b/image.png]]"))
        val atts = KeepFormat.embedsOf(text)
        assertEquals(2, atts.size)
        assertTrue(atts.none { it.rel.contains("Renal") })
    }

    @Test
    fun embedOnlyBodyHasNoEmbedTitle() {
        val card = KeepFormat.parseCard("---\nkind: note\n---\n\n![[Keep/_attachments/x/image.png]]\n")
        assertEquals("", card.title)
        assertEquals("", KeepFormat.editableBody(card))
    }
}
