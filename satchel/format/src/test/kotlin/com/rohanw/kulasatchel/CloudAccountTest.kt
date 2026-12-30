package com.rohanw.kulasatchel

import com.rohanw.kulasatchel.cloud.CardSync
import com.rohanw.kulasatchel.cloud.CloudAccount
import com.rohanw.kulasatchel.cloud.CloudflareSignIn
import com.rohanw.kulasatchel.cloud.PairingScan
import com.rohanw.kulasatchel.cloud.Seal
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.HttpURLConnection
import java.net.InetSocketAddress
import java.net.URI
import java.net.URLDecoder
import kotlin.concurrent.thread

/** The fixture is made by the desktop code (tests/cloud-account-tests.cjs checks it there), so both sides open the same note. */
class CloudAccountTest {
    private val fx = JSONObject(javaClass.getResource("/contracts/cloud-account.json")!!.readText())

    @Test
    fun opensTheNoteTheComputerLocked() {
        val text = CloudAccount.unlock(fx.getString("note"), fx.getString("password"))
        assertEquals(fx.getString("pairing"), text)
        val parts = (PairingScan.parse(text) as PairingScan.Result.Ok).parts
        assertEquals(listOf(PairingScan.Kind.Cloud), parts.map { it.kind })
        assertTrue(runCatching { CloudAccount.unlock(fx.getString("note"), "nope") }.exceptionOrNull()!!.message!!.contains("isn't your Kula password"))
    }

    @Test
    fun sameNotesInScopeAsTheComputer() {
        val folders = fx.getJSONArray("folders").let { a -> (0 until a.length()).map { a.getString(it) } }
        val want = fx.getJSONObject("scope")
        for (p in want.keys()) assertEquals(p, want.getBoolean(p), CardSync.noteInScope(p, folders))
    }

    private fun hit(url: String): Int = (URI(url).toURL().openConnection() as HttpURLConnection).responseCode

    @Test
    fun signsInAndFindsTheNote() {
        val seen = java.util.concurrent.ConcurrentHashMap<String, String>()
        val srv = com.sun.net.httpserver.HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        srv.createContext("/") { x ->
            val body = x.requestBody.readBytes().decodeToString()
            val path = x.requestURI.path
            seen[path] = body
            val out = when {
                path == "/token" -> """{"access_token":"pass-1"}"""
                path == "/revoke" -> "{}"
                x.requestHeaders.getFirst("Authorization") != "Bearer pass-1" -> "{}"
                path == "/api/accounts" -> """{"result":[{"id":"a1","name":"Sam"}]}"""
                path.endsWith("/namespaces") -> """{"result":[{"id":"k1","title":"OTHER"},{"id":"k2","title":"KULA_ACCOUNT"}]}"""
                path.endsWith("/k2/values/account") -> fx.getString("note")
                else -> "{}"
            }.toByteArray()
            x.sendResponseHeaders(200, out.size.toLong()); x.responseBody.use { it.write(out) }
        }
        srv.start()
        try {
            val base = "http://127.0.0.1:${srv.address.port}"
            val s = CloudflareSignIn("abc", 47897, "$base/token", "$base/revoke", "$base/api")
            var asked = ""
            s.signIn(10_000) { url ->
                asked = url
                val state = URLDecoder.decode(url.substringAfter("state=").substringBefore('&'), "UTF-8")
                thread { assertEquals(404, hit("http://127.0.0.1:47897/kula?code=evil&state=wrong")); hit("http://127.0.0.1:47897/kula?code=good&state=$state") }
            }
            val sent = seen.getValue("/token").split("&").associate { it.substringBefore('=') to URLDecoder.decode(it.substringAfter('='), "UTF-8") }
            assertEquals("good", sent["code"]); assertEquals("http://127.0.0.1:47897/kula", sent["redirect_uri"])
            val hash = java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(Seal.sha256(sent.getValue("code_verifier").toByteArray()))
            assertTrue(asked.contains("code_challenge=$hash&code_challenge_method=S256"))
            assertEquals("Sam", s.accounts().single().name)
            assertEquals(fx.getString("note"), s.readNote("a1"))
            s.close(); assertTrue(seen.getValue("/revoke").contains("token=pass-1"))
        } finally { srv.stop(0) }
    }

    // ---- notes ----
    private class Online : CardSync.Blobs { val map = HashMap<String, ByteArray>(); override fun put(id: String, bytes: ByteArray) { map[id] = bytes }; override fun getOrNull(id: String) = map[id] }
    private class Disk : CardSync.Files {
        val files = HashMap<String, Pair<ByteArray, Long>>(); val stash = ArrayList<String>()
        override fun scan() = files.map { (rel, v) -> CardSync.Found(rel, v.second, v.first.size.toLong()) }
        override fun read(rel: String) = files[rel]?.first
        override fun write(rel: String, bytes: ByteArray, mtime: Long): CardSync.Found { files[rel] = bytes to mtime; return CardSync.Found(rel, mtime, bytes.size.toLong()) }
        override fun delete(rel: String) = files.remove(rel) != null
        override fun stash(sub: String, rel: String, bytes: ByteArray, now: Long) { stash += rel }
        fun put(rel: String, text: String, at: Long) { files[rel] = text.toByteArray() to at }
        fun text(rel: String) = files[rel]?.first?.decodeToString()
    }
    private val key = ByteArray(32) { 3 }
    /** What a computer publishes: its notes and the folders it shares. */
    private fun computer(o: Online, folders: List<String>, notes: Map<String, String>, at: Long, gone: Set<String> = emptySet()) {
        val files = JSONObject()
        for ((rel, text) in notes) {
            val sha = Seal.sha256Hex(text.toByteArray()); val id = CardSync.fileId(key, sha)
            o.put(id, Seal.seal(CardSync.fileKey(key, id), text.toByteArray(), id))
            files.put(rel, JSONObject().put("sha", sha).put("mtime", at).put("size", text.length).apply { if (rel in gone) put("gone", true) })
        }
        val body = JSONObject().put("uuid", "pc").put("updated", at).put("files", files).put("folders", org.json.JSONArray(folders)).toString()
        o.put(CardSync.ledgerId(key, 0, "notesync-ledger"), Seal.seal(key, body.toByteArray(), "notesync-ledger:0"))
    }

    @Test
    fun phoneFollowsTheComputersFoldersAndSendsBack() {
        val o = Online(); val d = Disk(); val st = CardSync.State()
        d.put("Mine/a.md", "phone only", 100)
        assertTrue(CardSync.runNotes(d, o, key, st, 1000).waiting); assertEquals(0, o.map.size)
        computer(o, listOf("School"), mapOf("School/n.md" to "one", "Sneaky/x.md" to "no"), 2000)
        d.put("School/p.md", "from phone", 1500)
        val r = CardSync.runNotes(d, o, key, st, 3000)
        assertEquals("one", d.text("School/n.md")); assertNull(d.text("Sneaky/x.md")); assertEquals(setOf("School/n.md", "School/p.md"), r.changed.toSet())
        assertEquals("phone only", d.text("Mine/a.md"))
    }

    @Test
    fun unsharingAFolderKeepsThePhonesNotes() {
        val o = Online(); val d = Disk(); val st = CardSync.State()
        computer(o, listOf("A", "B"), mapOf("A/1.md" to "1", "B/2.md" to "2"), 2000); CardSync.runNotes(d, o, key, st, 3000)
        computer(o, listOf("A"), mapOf("A/1.md" to "1"), 4000); CardSync.runNotes(d, o, key, st, 5000)
        assertEquals("2", d.text("B/2.md")); assertTrue(d.stash.isEmpty()); assertTrue(st.ledger.keys == setOf("A/1.md"))
    }

    @Test
    fun deletedOnTheComputerGoesToQuarantine() {
        val o = Online(); val d = Disk(); val st = CardSync.State()
        computer(o, listOf("A"), mapOf("A/1.md" to "1"), 2000); CardSync.runNotes(d, o, key, st, 3000)
        computer(o, listOf("A"), mapOf("A/1.md" to "1"), 4000, gone = setOf("A/1.md")); CardSync.runNotes(d, o, key, st, 5000)
        assertNull(d.text("A/1.md")); assertEquals(listOf("A/1.md"), d.stash)
    }
}
