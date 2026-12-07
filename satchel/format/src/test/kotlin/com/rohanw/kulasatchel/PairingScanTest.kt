package com.rohanw.kulasatchel

import com.rohanw.kulasatchel.cloud.PairingScan
import com.rohanw.kulasatchel.cloud.PairingScan.Kind
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Same sample as tests/phone-pairing-tests.mjs on the laptop side. */
class PairingScanTest {
    private val cloud = listOf("kula-cloud-v1", "KULA-AAAA-BBBB", "https://vault.example.workers.dev", "ingest-token").joinToString("\n")
    private val live = listOf("kula-live-v1", "ws-id", "key-b64", "https://relay.example.dev", "relay-token", "Laptop").joinToString("\n")

    private fun ok(raw: String) = (PairingScan.parse(raw) as PairingScan.Result.Ok).parts

    @Test
    fun phoneCodeGivesBothBlocksUnchanged() {
        val parts = ok("kula-phone-v1\n$cloud\n~~~\n$live")
        assertEquals(listOf(Kind.Cloud, Kind.Live), parts.map { it.kind })
        assertEquals(cloud, parts[0].text)
        assertEquals(live, parts[1].text)
    }

    @Test
    fun singleCodesStillWork() {
        assertEquals(listOf(Kind.Cloud), ok(cloud).map { it.kind })
        assertEquals(listOf(Kind.Live), ok(live).map { it.kind })
    }

    @Test
    fun phoneCodeWithOnlyOneBlock() {
        assertEquals(listOf(Kind.Live), ok("kula-phone-v1\n$live").map { it.kind })
        assertEquals(listOf(Kind.Cloud), ok("kula-phone-v1\n$cloud").map { it.kind })
    }

    @Test
    fun crlfAndBlankLinesAreFine() {
        val messy = "kula-phone-v1\r\n\r\n" + cloud.replace("\n", "\r\n") + "\r\n~~~\r\n" + live.replace("\n", "\r\n") + "\r\n"
        val parts = ok(messy)
        assertEquals(cloud, parts[0].text)
        assertEquals(live, parts[1].text)
    }

    @Test
    fun wrongOrUnknownThingsSayWhy() {
        assertTrue(PairingScan.parse("") is PairingScan.Result.Bad)
        assertTrue(PairingScan.parse(null) is PairingScan.Result.Bad)
        assertTrue(PairingScan.parse("https://example.com/menu") is PairingScan.Result.Bad)
        val future = PairingScan.parse("kula-phone-v3\n$cloud") as PairingScan.Result.Bad
        assertTrue(future.reason.contains("Update Satchel"))
        val futureBlock = PairingScan.parse("kula-live-v2\nws\nkey") as PairingScan.Result.Bad
        assertTrue(futureBlock.reason.contains("Unknown code version"))
    }

    @Test
    fun v2CodeCarriesTheSyncBlockToo() {
        val dev = "MFZWI3D-BONSGYC-YLTMRWG-C43ENR5-QXGZDMM-FZWI3DP-BONSGYY-LTMRWAD"
        val sync = listOf("kula-sync-v1", dev, "organized", "Rohan PC").joinToString("\n")
        val parts = ok("kula-phone-v2\n$cloud\n~~~\n$live\n~~~\n$sync")
        assertEquals(listOf(Kind.Cloud, Kind.Live, Kind.Sync), parts.map { it.kind })
        val hint = PairingScan.syncHint(parts[2].text)!!
        assertEquals(dev, hint.deviceId)
        assertEquals("organized", hint.folderId)
        assertEquals("Rohan PC", hint.name)
        assertEquals(null, PairingScan.syncHint("kula-sync-v1\nnot-an-id"))
    }

    @Test
    fun twoOfTheSameKindIsRejected() {
        val r = PairingScan.parse("kula-phone-v1\n$cloud\n~~~\n$cloud") as PairingScan.Result.Bad
        assertTrue(r.reason.contains("two online-copy"))
    }
}
