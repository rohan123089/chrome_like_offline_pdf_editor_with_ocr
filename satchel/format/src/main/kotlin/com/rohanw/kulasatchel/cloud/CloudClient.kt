package com.rohanw.kulasatchel.cloud

import java.net.HttpURLConnection
import java.net.URI

/** Talks to kula-mcp ingest routes — same as electron/cloudVault/client.cjs. */
class CloudClient(private val baseUrl: String, private val token: String) {
    private val base = baseUrl.trimEnd('/')

    init {
        require(base.startsWith("http://") || base.startsWith("https://")) { "No cloud address set yet." }
    }

    fun status(): String = getText("status")
    fun usage(): String = getText("usage")

    fun getManifestFile(): ByteArray? {
        val conn = request("GET", "manifest-file")
        return when (conn.responseCode) {
            404 -> null
            in 200..299 -> conn.inputStream.readBytes()
            else -> error("GET manifest -> ${conn.responseCode}")
        }
    }

    fun putManifestFile(buf: ByteArray) {
        val code = putBytes("manifest-file", buf)
        require(code in 200..299) { "PUT manifest -> $code" }
    }

    fun putBlob(id: String, buf: ByteArray) {
        val code = putBytes("blob/$id", buf)
        require(code in 200..299) { "PUT blob $id -> $code" }
    }

    fun getBlob(id: String): ByteArray {
        val conn = request("GET", "blob/$id")
        require(conn.responseCode in 200..299) { "GET blob $id -> ${conn.responseCode}" }
        return conn.inputStream.readBytes()
    }

    /** Like [getBlob], but a blob that is not there is null instead of an error. */
    fun getBlobOrNull(id: String): ByteArray? {
        val conn = request("GET", "blob/$id")
        if (conn.responseCode == 404) return null
        require(conn.responseCode in 200..299) { "GET blob $id -> ${conn.responseCode}" }
        return conn.inputStream.readBytes()
    }

    private fun getText(route: String): String {
        val conn = request("GET", route)
        require(conn.responseCode in 200..299) { "GET $route -> ${conn.responseCode}" }
        return conn.inputStream.bufferedReader().readText()
    }

    private fun putBytes(route: String, buf: ByteArray): Int {
        val conn = request("PUT", route)
        conn.doOutput = true
        conn.setRequestProperty("Content-Type", "application/octet-stream")
        conn.outputStream.use { it.write(buf) }
        return conn.responseCode
    }

    private fun request(method: String, route: String): HttpURLConnection {
        val url = URI("$base/ingest/$route").toURL()
        return (url.openConnection() as HttpURLConnection).apply {
            requestMethod = method
            connectTimeout = 90_000
            readTimeout = 240_000
            setRequestProperty("Authorization", "Bearer $token")
        }
    }
}
