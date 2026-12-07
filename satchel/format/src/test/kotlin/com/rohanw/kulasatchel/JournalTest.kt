package com.rohanw.kulasatchel

import com.rohanw.kulasatchel.vault.Journal
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant

class JournalTest {
    @Test
    fun prepareCreateEntryHasActorSatchelAndBlob() {
        val prep = Journal.prepare(
            Journal.Entry(
                path = "Inbox/2026-12-06-1200-note-phone.md",
                op = "create",
                reason = "share keep",
                before = null,
                after = "hello",
                created = true,
                device = "pixel 7",
                batchId = "aabbccddee00",
                ts = Instant.parse("2026-12-06T18:00:00Z"),
            ),
        )
        assertEquals(".journal/pixel_7/2026-12-06.jsonl", prep.dayRel)
        assertTrue(prep.jsonLine.contains("\"actor\":\"satchel\""))
        assertTrue(prep.jsonLine.contains("\"op\":\"create\""))
        assertTrue(prep.jsonLine.contains("\"reason\":\"share keep\""))
        assertTrue(prep.jsonLine.contains("\"created\":true"))
        assertEquals(1, prep.blobRels.size)
        assertTrue(prep.blobRels[0].first.startsWith(".journal/blobs/"))
        assertEquals(Journal.sha256Hex("hello"), prep.blobRels[0].first.substringAfterLast('/'))
    }

    @Test
    fun prepareEditStoresBeforeAndAfterBlobs() {
        val prep = Journal.prepare(
            Journal.Entry(
                path = "Keep/card.md",
                op = "edit",
                reason = "pin card",
                before = "old",
                after = "new",
                device = "phone",
                batchId = "112233445566",
                ts = Instant.parse("2026-12-06T18:00:00Z"),
            ),
        )
        assertEquals(2, prep.blobRels.size)
        assertTrue(prep.jsonLine.contains("\"before_sha1\":\"${Journal.sha1Hex("old")}\""))
        assertTrue(prep.jsonLine.contains("\"after_sha1\":\"${Journal.sha1Hex("new")}\""))
    }

    @Test
    fun deviceFolderSanitizes() {
        assertEquals("pixel_7", Journal.deviceFolder("pixel 7"))
        assertEquals("phone", Journal.deviceFolder("!!!"))
    }
}
