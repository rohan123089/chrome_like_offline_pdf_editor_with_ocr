package com.rohanw.pdfeditor.syncthing

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Same sample as tests/phone-pairing-tests.mjs and Satchel's PairingScanTest. */
class PairingHintTest {
    private val dev = "MFZWI3D-BONSGYC-YLTMRWG-C43ENR5-QXGZDMM-FZWI3DP-BONSGYY-LTMRWAD"
    private val cloud = "kula-cloud-v1\nKULA-AAAA-BBBB\nhttps://vault.example.workers.dev\ningest-token"
    private val live = "kula-live-v1\nws-id\nkey-b64\nhttps://relay.example.dev\nrelay-token\nLaptop"
    private val sync = "kula-sync-v1\n$dev\norganized\nRohan PC"

    private fun ok(raw: String) = (PairingHint.parse(raw) as PairingHint.Result.Ok).hint

    @Test fun readsSyncBlockOutOfFullCode() {
        val h = ok("kula-phone-v2\n$cloud\n~~~\n$live\n~~~\n$sync")
        assertEquals(PairingHint.Hint(dev, "organized", "Rohan PC"), h)
    }

    @Test fun syncBlockFirstOrAlone() {
        assertEquals(dev, ok("kula-phone-v2\n$sync\n~~~\n$cloud").deviceId)
        assertEquals("Rohan PC", ok(sync).name)
    }

    @Test fun toleratesCrlf() {
        assertEquals(dev, ok("kula-phone-v2\r\n$cloud\r\n~~~\r\n$sync".replace("\n", "\r\n")).deviceId)
    }

    @Test fun bareDeviceIdStillWorks() {
        assertEquals(dev, ok(dev.lowercase()).deviceId)
    }

    @Test fun codeWithoutSyncPartExplainsWhy() {
        val r = PairingHint.parse("kula-phone-v1\n$cloud\n~~~\n$live") as PairingHint.Result.Bad
        assertTrue(r.reason.contains("file sync", ignoreCase = true))
    }

    @Test fun rejectsGarbageAndNewerVersions() {
        assertTrue(PairingHint.parse("hello") is PairingHint.Result.Bad)
        assertTrue(PairingHint.parse("") is PairingHint.Result.Bad)
        assertTrue(PairingHint.parse("kula-phone-v9\n$sync") is PairingHint.Result.Bad)
        assertTrue(PairingHint.parse("kula-sync-v1\nnot-an-id") is PairingHint.Result.Bad)
    }
}
