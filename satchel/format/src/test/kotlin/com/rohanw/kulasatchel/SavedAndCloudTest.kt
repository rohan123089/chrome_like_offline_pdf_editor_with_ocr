package com.rohanw.kulasatchel

import com.rohanw.kulasatchel.cloud.BackupGate
import com.rohanw.kulasatchel.cloud.CloudFiles
import com.rohanw.kulasatchel.cloud.FreeUpPolicy
import com.rohanw.kulasatchel.cloud.Keys
import com.rohanw.kulasatchel.cloud.Seal
import com.rohanw.kulasatchel.vault.ArticleExtract
import com.rohanw.kulasatchel.vault.SavedFormat
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.OffsetDateTime
import java.time.ZoneOffset

class SavedAndCloudTest {
    @Test
    fun savedFixtureHighlightAndArchivePath() {
        val raw = readFixture("contracts/saved-page.md")
        val needle = "foot processes of podocytes"
        val highlighted = SavedFormat.highlight(raw, needle)!!
        assertTrue(highlighted.contains("==$needle=="))
        val noted = SavedFormat.appendNote(highlighted, "slit diaphragm", "2026-12-05T11:00:00-06:00")
        assertTrue(noted.contains("> (2026-12-05T11:00:00-06:00) slit diaphragm"))
        val done = SavedFormat.markDone(noted)
        assertTrue(done.contains("status: done"))
        assertEquals("How podocytes keep protein out of the urine", SavedFormat.parseTitle(raw))
        assertTrue(SavedFormat.parseUrl(raw).contains("journal.example.org"))
    }

    @Test
    fun articleExtractFromSampleHtml() {
        val html = readFixture("contracts/article-sample.html")
        val article = ArticleExtract.fromHtml(html, "https://journal.example.org/podocytes")
        assertEquals("Podocyte biology: a review", article.title)
        assertEquals("journal.example.org", article.site)
        assertTrue(article.markdown.contains("slit diaphragm"))
        assertFalse(article.thin)
    }

    @Test
    fun savedPageNoteDeviceTagged() {
        val now = OffsetDateTime.of(2026, 12, 5, 11, 0, 0, 0, ZoneOffset.ofHours(-6))
        val (rel, note) = SavedFormat.savedPageNote(
            title = "Podocyte biology",
            body = "Body here",
            url = "https://example.org/a",
            site = "example.org",
            deviceTag = "pixel",
            now = now,
        )
        assertEquals("Saved/2026-12-05-1100-pixel-podocyte-biology.md", rel)
        assertTrue(note.contains("type: saved-page"))
        assertTrue(note.contains("status: new"))
    }

    @Test
    fun sealOpenRoundTripWithAad() {
        val key = ByteArray(32) { it.toByte() }
        val sealed = Seal.seal(key, "hello vault".toByteArray(Charsets.UTF_8), "b:test")
        val plain = Seal.open(key, sealed, "b:test")
        assertEquals("hello vault", String(plain, Charsets.UTF_8))
    }

    @Test
    fun recoveryKeyRoundTrip() {
        val master = Keys.newMaster()
        val recovery = Keys.toRecovery(master)
        assertTrue(recovery.startsWith("KULA-"))
        assertTrue(Keys.fromRecovery(recovery).contentEquals(master))
    }

    @Test
    fun chunkNamingMatchesEightMegChunks() {
        val files = Keys.deriveAll(Keys.newMaster()).files
        val data = ByteArray(CloudFiles.CHUNK * 2 + 50) { 7 }
        val sha = Seal.sha256Hex(data)
        val id = CloudFiles.fileIdFor(files, sha)
        val chunks = CloudFiles.sealChunks(files, id, data)
        assertEquals(3, chunks.size)
        assertEquals("$id.0", chunks[0].first)
        assertEquals("$id.2", chunks[2].first)
        val key = CloudFiles.chunkKey(files, id)
        val rejoined = chunks.mapIndexed { i, pair ->
            Seal.open(key, pair.second, "$id.$i")
        }.fold(ByteArray(0)) { a, b -> a + b }
        assertTrue(rejoined.contentEquals(data))
    }

    @Test
    fun manifestSealOpen() {
        val files = Keys.deriveAll(Keys.newMaster()).files
        val man = JSONObject().put("v", 1).put("entries", JSONObject().put("Inbox/a.md", JSONObject().put("id", "abc").put("sha", "dead").put("size", 3)))
        val sealed = CloudFiles.sealManifest(files, man)
        val opened = CloudFiles.openManifest(files, sealed)
        assertEquals(1, opened.getInt("v"))
        assertTrue(opened.getJSONObject("entries").has("Inbox/a.md"))
        assertEquals(1, CloudFiles.breakdown(opened).size)
    }

    @Test
    fun backupGateWifiCharging() {
        assertTrue(BackupGate.mayUpload(wifi = true, charging = true))
        assertFalse(BackupGate.mayUpload(wifi = true, charging = false))
        assertTrue(BackupGate.mayUpload(wifi = false, charging = false, force = true))
        assertEquals("Waiting for Wi‑Fi", BackupGate.reasonBlocked(wifi = false, charging = true))
    }

    @Test
    fun freeUpOnlyTrustedAndOlderNotes() {
        val now = 1_000_000_000_000L
        val week = 7L * 24 * 60 * 60 * 1000
        val online = setOf("id1", "sha-ok")
        assertTrue(
            FreeUpPolicy.canFree(
                FreeUpPolicy.Candidate("Saved/a.md", "id1", "", now - week - 1, 10, true),
                online,
                now,
            ),
        )
        assertFalse(
            FreeUpPolicy.canFree(
                FreeUpPolicy.Candidate("Saved/b.md", "id1", "", now - 1000, 10, true),
                online,
                now,
            ),
        )
        assertFalse(
            FreeUpPolicy.canFree(
                FreeUpPolicy.Candidate("Saved/c.md", "missing", "nope", now - week * 2, 10, true),
                online,
                now,
            ),
        )
        assertTrue(
            FreeUpPolicy.canFree(
                FreeUpPolicy.Candidate("Screenshots/x.jpg", "", "sha-ok", now, 10, false),
                online,
                now,
            ),
        )
    }

    private fun readFixture(path: String): String {
        val stream = javaClass.classLoader.getResourceAsStream(path)
            ?: error("missing fixture $path")
        return stream.bufferedReader().use { it.readText() }
    }
}
