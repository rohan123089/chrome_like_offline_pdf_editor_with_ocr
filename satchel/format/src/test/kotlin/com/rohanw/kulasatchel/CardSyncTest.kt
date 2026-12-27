package com.rohanw.kulasatchel

import com.rohanw.kulasatchel.cloud.CardSync
import com.rohanw.kulasatchel.cloud.Keys
import com.rohanw.kulasatchel.cloud.Seal
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CardSyncTest {
    private class Online : CardSync.Blobs {
        val map = HashMap<String, ByteArray>()
        override fun put(id: String, bytes: ByteArray) { require(Regex("^[a-f0-9]{16,80}(\\.[0-9]{1,6})?$").matches(id)); map[id] = bytes }
        override fun getOrNull(id: String) = map[id]
    }

    private class Disk : CardSync.Files {
        val files = HashMap<String, Pair<ByteArray, Long>>()
        val stash = ArrayList<Pair<String, String>>()
        override fun scan() = files.map { (rel, v) -> CardSync.Found(rel, v.second, v.first.size.toLong()) }
        override fun read(rel: String) = files[rel]?.first
        override fun write(rel: String, bytes: ByteArray, mtime: Long): CardSync.Found { files[rel] = bytes to mtime; return CardSync.Found(rel, mtime, bytes.size.toLong()) }
        override fun delete(rel: String) = files.remove(rel) != null
        override fun stash(sub: String, rel: String, bytes: ByteArray, now: Long) { stash += sub to String(bytes) }
        fun put(rel: String, text: String, mtime: Long) { files[rel] = text.toByteArray() to mtime }
        fun text(rel: String) = files[rel]?.first?.let { String(it) }
    }

    private class Dev(val online: Online, val key: ByteArray) {
        val disk = Disk(); val st = CardSync.State()
        fun sync(now: Long) = CardSync.run(disk, online, key, st, now)
    }

    private val key = Keys.deriveAll(ByteArray(32) { 5 }).files

    @Test
    fun cardMadeOnPhoneReachesLaptopAndEditComesBack() {
        val o = Online(); val phone = Dev(o, key); val laptop = Dev(o, key)
        phone.disk.put("Keep/a.md", "one", 1000); phone.sync(2000)
        assertEquals(1, laptop.sync(3000).downloaded); assertEquals("one", laptop.disk.text("Keep/a.md"))
        laptop.disk.put("Keep/a.md", "two", 4000); laptop.sync(5000)
        phone.sync(6000); assertEquals("two", phone.disk.text("Keep/a.md"))
        val again = laptop.sync(7000); assertEquals(0, again.downloaded + again.uploaded + again.conflicts)
    }

    @Test
    fun bothEditNewerWinsAndOtherIsStashed() {
        val o = Online(); val phone = Dev(o, key); val laptop = Dev(o, key)
        phone.disk.put("Keep/a.md", "base", 1000); phone.sync(1500); laptop.sync(1600)
        phone.disk.put("Keep/a.md", "phone edit", 2000); laptop.disk.put("Keep/a.md", "laptop later", 3000)
        phone.sync(3100)
        val r = laptop.sync(3200)
        assertEquals(1, r.conflicts); assertEquals("laptop later", laptop.disk.text("Keep/a.md"))
        assertEquals(listOf("sync-conflicts" to "phone edit"), laptop.disk.stash)
    }

    @Test
    fun deleteMovesToStashNotAway() {
        val o = Online(); val phone = Dev(o, key); val laptop = Dev(o, key)
        phone.disk.put("Inbox/x.md", "bye", 1000); phone.sync(1500); laptop.sync(1600)
        laptop.disk.delete("Inbox/x.md"); laptop.sync(2000)
        assertEquals(1, phone.sync(2100).removed); assertNull(phone.disk.text("Inbox/x.md"))
        assertEquals(listOf("sync-deleted" to "bye"), phone.disk.stash)
    }

    @Test
    fun outOfScopeFilesStayHome() {
        assertTrue(CardSync.inScope("Keep/_attachments/x/sketch.png"))
        assertFalse(CardSync.inScope("Inbox/doc.pdf")); assertFalse(CardSync.inScope("Keep/a.sync-conflict-1.md")); assertFalse(CardSync.inScope("Keep/.h.md"))
    }

    @Test
    fun readsWhatTheLaptopWroteAndAgreesOnIds() {
        val fx = JSONObject(readFixture("contracts/card-sync.json"))
        val files = Keys.deriveAll(Keys.fromRecovery(fx.getString("recovery"))).files
        assertEquals(fx.getString("ledgerId"), CardSync.ledgerId(files, fx.getInt("slot")))
        assertEquals(fx.getString("fileId"), CardSync.fileId(files, fx.getString("sha")))
        val id = fx.getString("fileId")
        assertEquals(fx.getString("fileKeyHex"), CardSync.fileKey(files, id).joinToString("") { "%02x".format(it) })
        val ledger = JSONObject(String(Seal.open(files, java.util.Base64.getDecoder().decode(fx.getString("ledgerBlobB64")), "cardsync-ledger:${fx.getInt("slot")}")))
        assertEquals(fx.getString("sha"), ledger.getJSONObject("files").getJSONObject("Keep/a.md").getString("sha"))
        val text = String(Seal.open(CardSync.fileKey(files, id), java.util.Base64.getDecoder().decode(fx.getString("fileBlobB64")), id))
        assertEquals(fx.getString("text"), text)
    }

    private fun readFixture(path: String): String =
        javaClass.classLoader!!.getResourceAsStream(path)!!.bufferedReader().use { it.readText() }
}
