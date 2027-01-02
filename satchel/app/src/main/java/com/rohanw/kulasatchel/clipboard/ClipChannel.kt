package com.rohanw.kulasatchel.clipboard

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.os.Handler
import android.os.Looper
import android.util.Base64
import com.rohanw.kulasatchel.cloud.LivePairing
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.security.SecureRandom
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * Constant clipboard lane to the other devices — independent of vault sync.
 * Wire format matches electron/clipChannel.cjs (see header there):
 *   WS  /v1/workspaces/:id/ydocs/clip-ring/ws        {"t":"clip","nonceB64","cipherB64"}
 *   GET/PUT /v1/workspaces/:id/ydocs/clip-ring-snap  encrypted last-N catch-up
 *   GET/PUT /v1/workspaces/:id/blobs/clip-<hash>     encrypted JPEG
 * Boxes are AES-256-GCM, base64url without padding, cipher = ciphertext || 16-byte tag.
 * Reuses the Live pairing (workspace id, key, relay) — nothing new to set up.
 */
class ClipChannel(
    private val ctx: Context,
    private val store: ClipboardHistoryStore,
    private val live: LivePairing,
    /** Another device says Keep, Inbox, Todo or Read changed. Also called on every (re)connect, to catch up. */
    private val onCards: () -> Unit = {},
    /** Called on a worker thread for every clip that just arrived live (not catch-up). */
    private val onRemote: (ClipItem) -> Unit,
) {
    private val main = Handler(Looper.getMainLooper())
    private val io = Executors.newSingleThreadExecutor()
    private val http = OkHttpClient.Builder()
        .pingInterval(25, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .build()
    private var ws: WebSocket? = null
    private var closed = true
    private var backoffMs = 1_000L
    private var snapPending = false
    private val outbox = ArrayDeque<JSONObject>()

    @Volatile var status: String = "off"
        private set

    private val netCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            // Back on a network (wifi↔mobile, wake from doze): reconnect now, don't wait out the backoff.
            if (!closed && ws == null) main.post { reconnect() }
        }
    }

    fun start() {
        if (!closed) return
        closed = false
        runCatching {
            (ctx.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager)
                .registerDefaultNetworkCallback(netCallback)
        }
        connect()
    }

    fun stop() {
        closed = true
        runCatching {
            (ctx.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager)
                .unregisterNetworkCallback(netCallback)
        }
        main.removeCallbacksAndMessages(null)
        ws?.cancel()
        ws = null
        status = "off"
    }

    fun reconnect() {
        if (closed) return
        main.removeCallbacksAndMessages(null)
        ws?.cancel()
        ws = null
        backoffMs = 1_000L
        connect()
    }

    /** Publish a copy made on this phone. For photos pass the saved JPEG bytes. */
    fun publish(item: ClipItem, jpeg: ByteArray? = null) {
        if (!live.isPaired) return
        io.execute {
            runCatching {
                if (item.kind == "image" && jpeg != null) putBlob(blobId(item), jpeg)
                val wire = toWire(item)
                if (!send(wire)) synchronized(outbox) { outbox.addLast(wire) }
                scheduleSnapshot()
            }.onFailure { synchronized(outbox) { outbox.addLast(toWire(item)) } }
        }
    }

    /** Pass on that a clip was deleted here ([ClipboardHistoryStore.remove] already ran). */
    fun publishRemoval(id: String) {
        if (!live.isPaired || id.isBlank()) return
        io.execute {
            val wire = JSONObject().put("id", id).put("t", System.currentTimeMillis()).put("kind", "text").put("text", "").put("device", "phone").put("gone", 1)
            runCatching { if (!send(wire)) synchronized(outbox) { outbox.addLast(wire) } }
            scheduleSnapshot()
        }
    }

    /** Same message as nudgeCards() in electron/clipChannel.cjs: says that cards changed, not which. */
    fun nudgeCards() {
        if (!live.isPaired) return
        io.execute {
            runCatching {
                val s = ws ?: return@runCatching
                val b = box(JSONObject().put("cards", 1).put("at", System.currentTimeMillis()).toString().toByteArray())
                s.send(JSONObject().put("t", "cards").put("nonceB64", b.getString("nonceB64")).put("cipherB64", b.getString("cipherB64")).toString())
            }
        }
    }

    // ---- connection -------------------------------------------------------------------------

    private fun connect() {
        if (closed) return
        if (!live.isPaired || live.relayUrl.isBlank()) {
            status = "off"
            retryLater(30_000L)
            return
        }
        status = "connecting"
        val req = Request.Builder().url(wsUrl()).build()
        ws = http.newWebSocket(req, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                backoffMs = 1_000L
                status = "live"
                onCards()
                io.execute {
                    pullSnapshot()
                    flushOutbox()
                    scheduleSnapshot()
                    Thread.sleep(2_500)
                    if (!closed && ws === webSocket) pullSnapshot() // peer may have written just after we joined
                }
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                io.execute {
                    runCatching {
                        val m = JSONObject(text)
                        if (m.optString("t") == "cards") {
                            if (JSONObject(String(decrypt(m.getString("nonceB64"), m.getString("cipherB64")))).optInt("cards") == 1) onCards()
                            return@runCatching
                        }
                        if (m.optString("t") != "clip") return@runCatching
                        ingest(JSONObject(String(decrypt(m.getString("nonceB64"), m.getString("cipherB64")))), announce = true)
                    }
                }
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) = dropped(webSocket)
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = dropped(webSocket)
        })
    }

    private fun dropped(sock: WebSocket) {
        if (ws !== sock) return
        ws = null
        status = "offline"
        retryLater(backoffMs)
        backoffMs = (backoffMs * 2).coerceAtMost(30_000L)
    }

    private fun retryLater(ms: Long) {
        if (closed) return
        main.postDelayed({ connect() }, ms)
    }

    private fun wsUrl(): String {
        val base = live.relayUrl.trimEnd('/')
        val ws = if (base.startsWith("https")) "wss" + base.removePrefix("https") else "ws" + base.removePrefix("http")
        val tok = live.relayToken
        return "$ws/v1/workspaces/${enc(live.workspaceId)}/ydocs/$ROOM/ws" + if (tok.isNotBlank()) "?token=${enc(tok)}" else ""
    }

    // ---- ingest / snapshot ------------------------------------------------------------------

    private fun ingest(o: JSONObject, announce: Boolean) {
        val id = o.optString("id")
        if (id.isBlank() || store.isGone(id)) return
        if (o.optInt("gone") == 1) {
            store.remove(id)
            announceHistory()
            return
        }
        if (store.list().any { it.id == id }) return
        val t = o.optLong("t")
        if (t < System.currentTimeMillis() - ClipboardHistoryStore.WEEK_MS) return
        val kind = if (o.optString("kind") == "image") "image" else "text"
        var item = ClipItem(
            id = id,
            t = if (t > 0) t else System.currentTimeMillis(),
            kind = kind,
            text = if (kind == "text") o.optString("text") else "",
            device = o.optString("device", "computer"),
            mime = o.optString("mime"),
            hash = o.optString("hash"),
            w = o.optInt("w"),
            h = o.optInt("h"),
        )
        if (kind == "text" && item.text.isBlank()) return
        if (kind == "image") {
            val blob = o.optString("blobId")
            if (!BLOB_OK.matches(blob)) return
            val bytes = getBlob(blob) ?: return
            val dest = File(ClipboardImages.dir(ctx), "$id.jpg")
            dest.writeBytes(bytes)
            item = item.copy(localPath = dest.absolutePath, mime = "image/jpeg")
        }
        store.upsert(item)
        announceHistory()
        if (announce) onRemote(item)
    }

    private fun announceHistory() = ctx.sendBroadcast(
        android.content.Intent(com.rohanw.kulasatchel.ime.SatchelClipboardImeService.ACTION_HISTORY_CHANGED)
            .setPackage(ctx.packageName),
    )

    private fun pullSnapshot() {
        runCatching {
            val body = httpGet(ydocUrl(SNAP)) ?: return
            val doc = JSONObject(String(decrypt(body.getString("nonceB64"), body.getString("cipherB64"))))
            val cut = System.currentTimeMillis() - ClipboardHistoryStore.WEEK_MS
            var dropped = false
            doc.optJSONObject("gone")?.let { g ->
                for (id in g.keys()) if (g.optLong(id) >= cut && !store.isGone(id)) { store.remove(id, g.optLong(id)); dropped = true }
            }
            if (dropped) announceHistory()
            val arr = doc.optJSONArray("items") ?: return
            val list = (0 until arr.length()).mapNotNull { arr.optJSONObject(it) }.sortedBy { it.optLong("t") }
            for (o in list) ingest(o, announce = false) // catch-up never auto-overwrites the live clipboard
        }
    }

    private fun scheduleSnapshot() {
        if (snapPending) return
        snapPending = true
        main.postDelayed({
            snapPending = false
            io.execute { runCatching { pushSnapshot() } }
        }, 200)
    }

    private fun pushSnapshot() {
        val byId = LinkedHashMap<String, JSONObject>()
        val gone = HashMap<String, Long>()
        runCatching {
            val prev = httpGet(ydocUrl(SNAP))
            if (prev != null) {
                val doc = JSONObject(String(decrypt(prev.getString("nonceB64"), prev.getString("cipherB64"))))
                doc.optJSONObject("gone")?.let { g -> for (id in g.keys()) gone[id] = g.optLong(id) }
                val arr = doc.optJSONArray("items")
                if (arr != null) for (i in 0 until arr.length()) arr.optJSONObject(i)?.let { byId[it.optString("id")] = it }
            }
        }
        for (it in store.list()) byId[it.id] = toWire(it)
        val cut = System.currentTimeMillis() - ClipboardHistoryStore.WEEK_MS
        gone.putAll(store.goneList())
        gone.values.removeAll { it < cut }
        val merged = byId.values.filter { it.optLong("t") >= cut && it.optString("id") !in gone }.sortedByDescending { it.optLong("t") }.take(SNAP_MAX)
        val doc = JSONObject().put("v", 1).put("items", JSONArray(merged)).put("gone", JSONObject(gone as Map<*, *>))
        httpPut(ydocUrl(SNAP), box(doc.toString().toByteArray()))
    }

    private fun flushOutbox() {
        while (true) {
            val wire = synchronized(outbox) { outbox.firstOrNull() } ?: return
            val blob = wire.optString("blobId")
            if (blob.isNotBlank()) {
                val id = wire.optString("id")
                val f = File(ClipboardImages.dir(ctx), "$id.jpg").takeIf { it.isFile }
                    ?: store.list().firstOrNull { it.id == id }?.localPath?.let { File(it) }?.takeIf { it.isFile }
                if (f != null) runCatching { putBlob(blob, f.readBytes()) }.onFailure { return }
            }
            if (!send(wire)) return
            synchronized(outbox) { outbox.removeFirstOrNull() }
        }
    }

    // ---- wire helpers -----------------------------------------------------------------------

    private fun blobId(it: ClipItem) = "clip-" + it.hash.ifBlank { it.id.removePrefix("img-") }

    private fun toWire(it: ClipItem): JSONObject =
        JSONObject()
            .put("id", it.id)
            .put("t", it.t)
            .put("kind", it.kind)
            .put("text", if (it.kind == "text") it.text else "")
            .put("device", it.device)
            .apply {
                if (it.kind == "image") {
                    put("blobId", blobId(it)); put("mime", "image/jpeg"); put("w", it.w); put("h", it.h)
                    if (it.hash.isNotBlank()) put("hash", it.hash)
                }
            }

    private fun send(wire: JSONObject): Boolean {
        val s = ws ?: return false
        val b = box(wire.toString().toByteArray())
        return s.send(JSONObject().put("t", "clip").put("nonceB64", b.getString("nonceB64")).put("cipherB64", b.getString("cipherB64")).toString())
    }

    private fun key() = SecretKeySpec(Base64.decode(live.keyB64, B64), "AES")

    private fun box(plain: ByteArray): JSONObject {
        val nonce = ByteArray(12).also { SecureRandom().nextBytes(it) }
        val c = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key(), GCMParameterSpec(128, nonce)) }
        return JSONObject()
            .put("nonceB64", Base64.encodeToString(nonce, B64))
            .put("cipherB64", Base64.encodeToString(c.doFinal(plain), B64))
    }

    private fun decrypt(nonceB64: String, cipherB64: String): ByteArray {
        val c = Cipher.getInstance("AES/GCM/NoPadding").apply {
            init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, Base64.decode(nonceB64, B64)))
        }
        return c.doFinal(Base64.decode(cipherB64, B64))
    }

    private fun ydocUrl(id: String) = "${live.relayUrl.trimEnd('/')}/v1/workspaces/${enc(live.workspaceId)}/ydocs/$id"
    private fun blobUrl(id: String) = "${live.relayUrl.trimEnd('/')}/v1/workspaces/${enc(live.workspaceId)}/blobs/${enc(id)}"

    private fun putBlob(id: String, bytes: ByteArray) = httpPut(blobUrl(id), box(bytes))
    private fun getBlob(id: String): ByteArray? =
        httpGet(blobUrl(id))?.let { decrypt(it.getString("nonceB64"), it.getString("cipherB64")) }

    private fun req(url: String) = Request.Builder().url(url).apply {
        if (live.relayToken.isNotBlank()) header("Authorization", "Bearer ${live.relayToken}")
    }

    private fun httpGet(url: String): JSONObject? =
        http.newCall(req(url).get().build()).execute().use { r ->
            if (r.code == 404) null else if (!r.isSuccessful) error("relay ${r.code}") else JSONObject(r.body!!.string())
        }

    private fun httpPut(url: String, body: JSONObject) {
        http.newCall(req(url).put(body.toString().toRequestBody("application/json".toMediaType())).build()).execute().use { r ->
            if (!r.isSuccessful) error("relay ${r.code}")
        }
    }

    private fun enc(s: String) = java.net.URLEncoder.encode(s, "UTF-8")

    companion object {
        private const val ROOM = "clip-ring"
        private const val SNAP = "clip-ring-snap"
        private const val SNAP_MAX = 40
        private val B64 = Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING
        private val BLOB_OK = Regex("^[a-zA-Z0-9_-]{4,80}$")
    }
}
