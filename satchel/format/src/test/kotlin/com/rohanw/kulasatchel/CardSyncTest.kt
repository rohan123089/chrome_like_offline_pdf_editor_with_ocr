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

    /** Both read the online copy before either writes, as when two people save at once. */
    private fun together(a: Dev, b: Dev, now: Long) {
        val snap = HashMap(a.online.map)
        val puts = LinkedHashMap<String, ByteArray>()
        for (d in listOf(a, b)) {
            val view = object : CardSync.Blobs {
                override fun put(id: String, bytes: ByteArray) { puts[id] = bytes }
                override fun getOrNull(id: String) = snap[id]
            }
            CardSync.run(d.disk, view, d.key, d.st, now)
        }
        a.online.map.putAll(puts)
    }

    @Test
    fun savedAtTheSameMomentCombinesAndSettles() {
        val o = Online(); val phone = Dev(o, key); val laptop = Dev(o, key)
        phone.disk.put("Todo/x.md", "one\n", 1000); phone.sync(1100); laptop.sync(1200); phone.sync(1300)
        phone.disk.put("Todo/x.md", "one\nphone\n", 2000); laptop.disk.put("Todo/x.md", "one\nlaptop\n", 2100)
        for (i in 0..3) together(phone, laptop, 3000L + i)
        assertEquals(phone.disk.text("Todo/x.md"), laptop.disk.text("Todo/x.md"))
        assertEquals(listOf("", "laptop", "one", "phone"), phone.disk.text("Todo/x.md")!!.split("\n").sorted())
        assertTrue(phone.disk.stash.isEmpty() && laptop.disk.stash.isEmpty())
        assertFalse(phone.sync(4000).published)
    }

    @Test
    fun deletedRightAfterMakingStaysDeleted() {
        val o = Online(); val phone = Dev(o, key); val laptop = Dev(o, key)
        phone.disk.put("Keep/a.md", "oops", 1000); phone.sync(1100); laptop.sync(1200)
        phone.disk.delete("Keep/a.md"); phone.sync(1300); phone.sync(1400); laptop.sync(1500); phone.sync(1600)
        assertNull(phone.disk.text("Keep/a.md")); assertNull(laptop.disk.text("Keep/a.md"))
    }

    /** The connection drops at every possible step while the phone has an edit of its own to send. */
    @Test
    fun aRoundCutOffAnywhereNeverSetsAnOfflineEditAside() {
        val rel = "Todo/To-do.md"
        for (cut in 1 until 26) {
            val o = Online(); val phone = Dev(o, key); val laptop = Dev(o, key)
            phone.disk.put(rel, "Old\n", 1000); phone.sync(1100); laptop.sync(1200)
            laptop.disk.put(rel, "Old\nL1\n", 2000); laptop.sync(2100)
            phone.disk.put(rel, "Old\nP1\n", 3000)
            var n = 0
            val shaky = object : CardSync.Blobs {
                override fun put(id: String, bytes: ByteArray) { if (++n >= cut) throw java.io.IOException("no connection"); o.put(id, bytes) }
                override fun getOrNull(id: String): ByteArray? { if (++n >= cut) throw java.io.IOException("no connection"); return o.getOrNull(id) }
            }
            runCatching { CardSync.run(phone.disk, shaky, key, phone.st, 3100) }
            laptop.disk.put(rel, "Old\nL1\nL2\n", 4000); laptop.sync(4100)
            for (i in 0 until 3) { phone.sync(5000L + i * 200); laptop.sync(5100L + i * 200) }
            assertEquals("cut at $cut", listOf("L1", "L2", "Old", "P1"), phone.disk.text(rel)!!.trim().split("\n").sorted())
            assertEquals("cut at $cut, both the same", phone.disk.text(rel), laptop.disk.text(rel))
        }
    }

    @Test
    fun losingTheFolderDoesNotEmptyTheOtherDevice() {
        val o = Online(); val phone = Dev(o, key); val laptop = Dev(o, key)
        for (i in 0 until 20) phone.disk.put("Keep/$i.md", "card $i", 1000L + i)
        phone.sync(2000); laptop.sync(2100)
        phone.disk.files.clear()
        for (t in listOf(3000L, 90_000_000L)) assertTrue(runCatching { phone.sync(t) }.isFailure)
        laptop.sync(90_000_100L); assertEquals(20, laptop.disk.files.size)
    }

    @Test
    fun stateSurvivesSavingWithHistory() {
        val o = Online(); val phone = Dev(o, key)
        phone.disk.put("Keep/a.md", "1", 1000); phone.sync(1100); phone.disk.put("Keep/a.md", "2", 2000); phone.sync(2100)
        val back = CardSync.State.fromJson(phone.st.toJson())
        assertEquals(listOf(Seal.sha256Hex("1".toByteArray())), back.ledger.getValue("Keep/a.md").hist)
    }

    @Test
    fun mergesAndSearchRecordsMatchTheLaptop() {
        val fx = JSONObject(readFixture("contracts/live-sync.json"))
        val cases = fx.getJSONArray("merges")
        for (i in 0 until cases.length()) {
            val c = cases.getJSONObject(i)
            val want = if (c.isNull("out")) null else c.getString("out")
            assertEquals("merge $i", want, com.rohanw.kulasatchel.cloud.Merge3.merge(c.getString("base"), c.getString("a"), c.getString("b")))
        }
        val k = Keys.deriveAll(Keys.fromRecovery(fx.getString("recovery")))
        val n = fx.getJSONObject("note")
        val text = n.getString("text")
        val rec = com.rohanw.kulasatchel.cloud.Readable.build(k.content, k.search, n.getString("rel"), text, n.getLong("mtime"), text.toByteArray().size.toLong())
        val want = fx.getJSONObject("record")
        for (f in want.keys()) assertEquals(f, want.get(f).toString(), rec.get(f).toString())
        val body = java.util.Base64.getDecoder().decode(rec.getString("encBody"))
        assertEquals(text, String(Seal.open(k.content, body, "b:${rec.getString("id")}")))
    }

    private fun readFixture(path: String): String =
        javaClass.classLoader!!.getResourceAsStream(path)!!.bufferedReader().use { it.readText() }
}
