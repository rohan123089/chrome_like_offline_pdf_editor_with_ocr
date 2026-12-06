package com.rohanw.kulasatchel.cloud

import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.net.InetSocketAddress
import java.net.Socket
import java.net.URI
import java.nio.charset.StandardCharsets
import java.security.SecureRandom
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLSocket
import org.json.JSONObject

/**
 * Short WebSocket peer probe against the Sync Kit relay (same `ready` peers signal desktop uses).
 * Avoids auto-joining on a leftover ydoc snapshot when nobody is Live.
 */
object LiveRoomProbe {
    fun peerCount(wsUrl: String, timeoutMs: Int = 2500): Int {
        if (wsUrl.isBlank()) return 0
        return runCatching {
            val uri = URI(wsUrl)
            val host = uri.host ?: return 0
            val secure = uri.scheme.equals("wss", ignoreCase = true)
            val port = when {
                uri.port > 0 -> uri.port
                secure -> 443
                else -> 80
            }
            val path = buildString {
                append(if (uri.rawPath.isNullOrBlank()) "/" else uri.rawPath)
                if (!uri.rawQuery.isNullOrBlank()) append("?").append(uri.rawQuery)
            }
            val keyBytes = ByteArray(16).also { SecureRandom().nextBytes(it) }
            val keyB64 = java.util.Base64.getEncoder().encodeToString(keyBytes)
            val socket: Socket = if (secure) {
                val ctx = SSLContext.getInstance("TLS")
                ctx.init(null, null, SecureRandom())
                ctx.socketFactory.createSocket() as SSLSocket
            } else {
                Socket()
            }
            socket.soTimeout = timeoutMs
            socket.connect(InetSocketAddress(host, port), timeoutMs)
            if (socket is SSLSocket) socket.startHandshake()
            val out = BufferedOutputStream(socket.getOutputStream())
            val req = buildString {
                append("GET ").append(path).append(" HTTP/1.1\r\n")
                append("Host: ").append(host).append("\r\n")
                append("Upgrade: websocket\r\n")
                append("Connection: Upgrade\r\n")
                append("Sec-WebSocket-Key: ").append(keyB64).append("\r\n")
                append("Sec-WebSocket-Version: 13\r\n")
                append("\r\n")
            }
            out.write(req.toByteArray(StandardCharsets.UTF_8))
            out.flush()
            val input = BufferedInputStream(socket.getInputStream())
            val headerBlock = readHttpHeaders(input, timeoutMs) ?: run {
                socket.close()
                return@runCatching 0
            }
            if (!headerBlock.headers.contains("101")) {
                socket.close()
                return@runCatching 0
            }
            // Bytes already read past the header belong to the first WS frame(s).
            val prefetch = java.io.ByteArrayInputStream(headerBlock.rest)
            val merged = java.io.SequenceInputStream(prefetch, input)
            val mergedBuf = BufferedInputStream(merged)
            val deadline = System.currentTimeMillis() + timeoutMs
            while (System.currentTimeMillis() < deadline) {
                val payload = readWsTextFrame(mergedBuf) ?: continue
                val peers = parseReadyPeers(payload)
                if (peers != null) {
                    socket.close()
                    return@runCatching peers
                }
            }
            socket.close()
            0
        }.getOrDefault(0)
    }

    private data class HeaderBlock(val headers: String, val rest: ByteArray)

    private fun parseReadyPeers(payload: String): Int? {
        return runCatching {
            val obj = JSONObject(payload)
            if (obj.optString("t") == "ready") obj.optInt("peers", 0) else null
        }.getOrNull()
    }

    private fun readHttpHeaders(input: BufferedInputStream, timeoutMs: Int): HeaderBlock? {
        val raw = ArrayList<Byte>()
        val buf = ByteArray(4096)
        val deadline = System.currentTimeMillis() + timeoutMs
        fun asLatin1() = String(raw.toByteArray(), StandardCharsets.ISO_8859_1)
        while (System.currentTimeMillis() < deadline) {
            if (asLatin1().contains("\r\n\r\n")) break
            if (input.available() <= 0) {
                Thread.sleep(15)
                continue
            }
            val n = input.read(buf, 0, buf.size)
            if (n <= 0) break
            for (i in 0 until n) raw.add(buf[i])
        }
        val text = asLatin1()
        val split = text.indexOf("\r\n\r\n")
        if (split < 0) return null
        val restStart = split + 4
        val rest = raw.subList(restStart, raw.size).toByteArray()
        return HeaderBlock(text.substring(0, restStart), rest)
    }

    /** Reads one unmasked text frame from the server (relay → client). */
    private fun readWsTextFrame(input: BufferedInputStream): String? {
        if (input.available() < 2) {
            Thread.sleep(20)
            if (input.available() < 2) return null
        }
        val b0 = input.read()
        val b1 = input.read()
        if (b0 < 0 || b1 < 0) return null
        val opcode = b0 and 0x0f
        var len = b1 and 0x7f
        if (len == 126) {
            val hi = input.read()
            val lo = input.read()
            if (hi < 0 || lo < 0) return null
            len = (hi shl 8) or lo
        } else if (len == 127) {
            // Too large for a ready ping — skip.
            repeat(8) { if (input.read() < 0) return null }
            return null
        }
        val data = ByteArray(len)
        var off = 0
        while (off < len) {
            val n = input.read(data, off, len - off)
            if (n <= 0) return null
            off += n
        }
        if (opcode != 0x1) return null // text only
        return String(data, StandardCharsets.UTF_8)
    }
}
