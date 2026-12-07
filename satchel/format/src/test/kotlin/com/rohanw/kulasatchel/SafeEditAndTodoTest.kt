package com.rohanw.kulasatchel

import com.rohanw.kulasatchel.vault.KeepFormat
import com.rohanw.kulasatchel.vault.OfflineQueue
import com.rohanw.kulasatchel.vault.SafeEdit
import com.rohanw.kulasatchel.vault.TodoFormat
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.time.LocalDate

class SafeEditAndTodoTest {
    @Test
    fun tickWhenUnchanged() {
        val note = readFixture("contracts/todo-note.md")
        val snap = SafeEdit.Snapshot(note)
        val result = SafeEdit.apply(snap, note) { TodoFormat.tickByText(it, "Email Dr. Sackett 📅 2026-12-05 ⏫ #research [list:: st] [at:: 09:00]", LocalDate.of(2026, 12, 5)) }
        assertTrue(result is SafeEdit.Result.Written)
        val written = (result as SafeEdit.Result.Written).text
        assertTrue(written.contains("- [x] Email Dr. Sackett"))
        assertTrue(written.contains("✅ 2026-12-05"))
    }

    @Test
    fun changedOnOtherDeviceWhenLineGone() {
        val original = "- [ ] Buy milk\n- [ ] Other\n"
        val snap = SafeEdit.Snapshot(original)
        val current = "- [ ] Other\n" // another device removed the line
        val result = SafeEdit.apply(snap, current) { TodoFormat.tickByText(it, "Buy milk") }
        assertEquals(SafeEdit.Result.ChangedOnOtherDevice, result)
    }

    @Test
    fun reapplyWhenFileChangedButLineStillThere() {
        val original = "# A\n\n- [ ] Buy milk\n"
        val snap = SafeEdit.Snapshot(original)
        val current = "# A\n\nextra from phone\n\n- [ ] Buy milk\n"
        val result = SafeEdit.apply(snap, current) { TodoFormat.tickByText(it, "Buy milk", LocalDate.of(2026, 12, 5)) }
        assertTrue(result is SafeEdit.Result.Written)
        assertTrue((result as SafeEdit.Result.Written).text.contains("- [x] Buy milk"))
    }

    @Test
    fun keepFixtureAndChecklistTick() {
        val card = readFixture("contracts/keep-card.md")
        val parsed = KeepFormat.parseCard(card)
        assertEquals("sky", parsed.color)
        assertEquals("a0", parsed.rank)
        assertEquals("First line is the title.", parsed.title)
        val ticked = KeepFormat.tickChecklistItem(card, "checklist items are ordinary Markdown checkboxes")
        assertTrue(ticked!!.contains("- [x] checklist items are ordinary Markdown checkboxes"))
    }

    @Test
    fun appendChecklistItem() {
        val card = readFixture("contracts/keep-card.md")
        val next = KeepFormat.appendChecklistItem(card, "new nested-looking item")
        assertTrue(next.contains("- [ ] new nested-looking item"))
        assertTrue(KeepFormat.checklistPreview(next).any { it.text == "new nested-looking item" && !it.done })
    }

    @Test
    fun listsFixture() {
        val lists = TodoFormat.parseListsNote(readFixture("contracts/todo-lists.md"))
        assertEquals(listOf("st", "lt", "id"), lists.map { it.id })
        assertEquals(listOf("Short term", "Long term", "Ideas"), lists.map { it.name })
    }

    @Test
    fun offlineQueueSendsOnce() {
        val dir = File.createTempFile("satchel-q", null).apply { delete(); mkdirs() }
        val q = OfflineQueue(dir)
        q.enqueue("Inbox/a.md", "one")
        q.enqueue("Inbox/b.md", "two")
        val seen = mutableListOf<String>()
        val first = q.flush { item ->
            seen += item.relPath
            true
        }
        assertEquals(2, first.sent)
        assertTrue(q.pending().isEmpty())
        val second = q.flush { error("should not run") }
        assertEquals(0, second.sent)
        assertEquals(setOf("Inbox/a.md", "Inbox/b.md"), seen.toSet())
        dir.deleteRecursively()
    }

    private fun readFixture(path: String): String {
        val stream = javaClass.classLoader.getResourceAsStream(path)
            ?: error("missing fixture $path")
        return stream.bufferedReader().readText()
    }
}
