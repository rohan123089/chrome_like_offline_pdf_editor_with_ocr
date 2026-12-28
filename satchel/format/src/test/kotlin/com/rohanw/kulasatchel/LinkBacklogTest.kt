package com.rohanw.kulasatchel

import com.rohanw.kulasatchel.vault.LinkBacklog
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LinkBacklogTest {
    private val reel = "https://www.instagram.com/reel/AbC/?igsh=x"
    private val day = "2026-12-27"
    private fun card(extra: String = "", body: String = reel) = "---\ntype: capture\nstatus: new\nkind: link\nurl: \"$reel\"\n${extra}privacy: open\n---\n\n$body\n"

    @Test fun onlyUnreadPostsAreDue() {
        assertEquals(reel, LinkBacklog.due(card(), day))
        assertEquals(reel, LinkBacklog.due("---\nkind: note\n---\n\nfor sunday $reel\n", day))
        assertNull(LinkBacklog.due(card(body = "$reel\n\n## Summary\n\nDal."), day))
        assertNull(LinkBacklog.due(card("archived: true\n"), day))
        assertNull(LinkBacklog.due(card("labels: [let-go]\n"), day))
        assertNull(LinkBacklog.due(card().replace("privacy: open", "privacy: private"), day))
        assertNull(LinkBacklog.due("---\nkind: link\n---\n\nhttps://example.com/a\n", day))
    }

    @Test fun aMissIsTriedOnLaterDaysThenLeft() {
        var text = card()
        for (d in 1..LinkBacklog.MAX_TRIES) {
            assertEquals(reel, LinkBacklog.due(text, "2026-12-0$d"))
            text = LinkBacklog.failed(text, "2026-12-0$d")
            assertNull(LinkBacklog.due(text, "2026-12-0$d"))
        }
        assertNull(LinkBacklog.due(text, "2026-12-20"))
        assertTrue(text.endsWith("\n$reel\n"))
    }

    @Test fun whatWasFoundGoesUnderTheirWords() {
        val md = "chef · [Open on Instagram]($reel)\n\n## Summary\n\nDal."
        val bare = LinkBacklog.withInfo(card("labels: [instagram]\n"), md, "Easy dal", listOf("instagram", "recipe"))
        assertTrue(bare.contains("labels: [instagram, recipe]"))
        assertTrue(bare.endsWith("Easy dal\n\n$md\n"))
        val worded = LinkBacklog.withInfo(card(body = "For Sunday\n\n$reel"), md, "Easy dal", emptyList())
        assertTrue(worded.contains("For Sunday\n\n$reel\n\n$md"))
        assertEquals(worded, LinkBacklog.withInfo(worded, md, "Easy dal", emptyList()))
        assertNull(LinkBacklog.due(worded, day))
    }

    @Test fun placesOpenInMaps() {
        val md = "## Summary\n\n- **Bold** word\n\n## Places\n\n- **Kasama** (Chicago) — croissant\n- **Café Ba-Ba-Reeba!** — tapas\n\n## Key points\n\n- **Book** early"
        val out = LinkBacklog.withMaps(md)
        assertTrue(out.contains("- [**Kasama**](https://www.google.com/maps/search/?api=1&query=Kasama+Chicago) (Chicago) — croissant"))
        assertTrue(out.contains("query=Caf%C3%A9+Ba-Ba-Reeba%21) — tapas"))
        assertTrue(out.contains("- **Bold** word") && out.contains("- **Book** early"))
        assertEquals(out, LinkBacklog.withMaps(out))
    }

    @Test fun toReadLinesGetNamedOnceAndKeepAPersonsChoice() {
        val note = "- [ ] [instagram.com/reel/AbC/?igsh=x]($reel) ➕ 2026-12-01\n- [ ] [Mine]($reel) ➕ 2026-12-01\n- [x] [instagram.com/reel/AbC]($reel)\n- [ ] [example.com](https://example.com)\n"
        assertEquals(listOf(reel), LinkBacklog.unreadLines(note))
        val out = LinkBacklog.nameLines(note, reel, "Dal [easy]", listOf("instagram", "recipe"))!!
        assertEquals(note.replace("[instagram.com/reel/AbC/?igsh=x]($reel) ➕", "[Dal (easy)]($reel) #recipe ➕"), out)
        assertEquals(emptyList<String>(), LinkBacklog.unreadLines(out))
        val sorted = "- [ ] [instagram.com/reel/AbC/?igsh=x]($reel) #study ➕ 2026-12-01"
        assertEquals("- [ ] [Dal]($reel) #study ➕ 2026-12-01", LinkBacklog.nameLines(sorted, reel, "Dal", listOf("recipe")))
        assertNull(LinkBacklog.nameLines(note, "https://x.com/a", "x", emptyList()))
    }
}
