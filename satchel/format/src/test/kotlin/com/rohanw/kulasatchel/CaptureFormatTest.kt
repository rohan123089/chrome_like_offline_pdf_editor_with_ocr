package com.rohanw.kulasatchel

import com.rohanw.kulasatchel.vault.CaptureFormat
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.OffsetDateTime
import java.time.ZoneOffset

class CaptureFormatTest {
    @Test
    fun slugAndPathIncludeDeviceTag() {
        val now = OffsetDateTime.of(2026, 12, 5, 10, 31, 0, 0, ZoneOffset.ofHours(-6))
        assertEquals("buy-milk", CaptureFormat.captureSlug("Buy milk\nand eggs"))
        val rel = CaptureFormat.captureRelPath("Meeting notes", "phone", now)
        assertEquals("Inbox/2026-12-05-1031-phone-meeting-notes.md", rel)
        val other = CaptureFormat.captureRelPath("Meeting notes", "tablet", now)
        assertEquals("Inbox/2026-12-05-1031-tablet-meeting-notes.md", other)
        assertTrue(rel != other)
    }

    @Test
    fun twoDevicesSameSecondProduceDifferentFiles() {
        val now = OffsetDateTime.of(2026, 12, 5, 10, 31, 0, 0, ZoneOffset.ofHours(-6))
        val a = CaptureFormat.captureRelPath("same title", "pixel", now)
        val b = CaptureFormat.captureRelPath("same title", "fold", now)
        assertTrue(a != b)
        assertTrue(a.startsWith("Inbox/"))
        assertTrue(b.startsWith("Inbox/"))
    }

    @Test
    fun noteTextMatchesContractFields() {
        val now = OffsetDateTime.of(2026, 12, 5, 10, 31, 0, 0, ZoneOffset.ofHours(-6))
        val text = CaptureFormat.captureNoteText(
            "Hello world",
            source = "satchel",
            kind = "note",
            why = "keep this",
            now = now,
        )
        assertTrue(text.contains("type: capture"))
        assertTrue(text.contains("tags: [type/capture]"))
        assertTrue(text.contains("status: new"))
        assertTrue(text.contains("source: satchel"))
        assertTrue(text.contains("kind: note"))
        assertTrue(text.contains("why:"))
        assertTrue(text.contains("\nHello world\n"))
    }

    @Test
    fun fixtureInboxNoteParses() {
        val raw = readFixture("contracts/inbox-note.md")
        val item = CaptureFormat.parseCaptureItem(raw, "Inbox/2026-12-05-1031-phone-buy-milk.md")
        assertEquals("note", item.kind)
        assertEquals("phone", item.source)
        assertEquals("new", item.status)
        assertEquals("Buy milk before rounds", item.title)
        assertTrue(item.labels.contains("Ideas"))
    }

    @Test
    fun fixtureInboxLinkParses() {
        val raw = readFixture("contracts/inbox-link.md")
        val item = CaptureFormat.parseCaptureItem(raw)
        assertEquals("link", item.kind)
        assertEquals("https://example.org/post", item.url)
        assertEquals("example.org", item.site)
    }

    @Test
    fun guessKind() {
        assertEquals("link", CaptureFormat.guessKind("https://example.com/a"))
        assertEquals("list", CaptureFormat.guessKind("- [ ] one\n- [ ] two"))
        assertEquals("note", CaptureFormat.guessKind("plain text"))
    }

    private fun readFixture(path: String): String {
        val stream = javaClass.classLoader.getResourceAsStream(path)
            ?: error("missing fixture $path")
        return stream.bufferedReader().readText()
    }
}
