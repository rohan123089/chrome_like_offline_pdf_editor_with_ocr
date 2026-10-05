package com.rohanw.pdfeditor.syncthing

import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

/** Blocking REST client for the local engine. Call off the main thread. */
class SyncthingApi(private val baseUrl: String, private val apiKey: String) {
    class HttpError(val status: Int, message: String) : IOException(message)

    data class PendingDevice(val id: String, val name: String, val address: String)

    data class PendingFolder(val id: String, val label: String, val offeredBy: String)

    fun request(method: String, path: String, body: Any? = null, timeoutMs: Int = 15_000): String {
        require(path.startsWith("/rest/")) { "Only /rest/ routes are allowed: $path" }
        val conn = URL(baseUrl + path).openConnection() as HttpURLConnection
        try {
            conn.requestMethod = method
            conn.connectTimeout = 3_000
            conn.readTimeout = timeoutMs
            conn.useCaches = false
            conn.setRequestProperty("X-API-Key", apiKey)
            if (body != null) {
                conn.doOutput = true
                conn.setRequestProperty("Content-Type", "application/json")
                conn.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            }
            val status = conn.responseCode
            val stream = if (status < 400) conn.inputStream else conn.errorStream
            val text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
            if (status >= 400) throw HttpError(status, "$method $path failed ($status): ${text.trim().take(200)}")
            return text
        } finally {
            conn.disconnect()
        }
    }

    fun getObject(path: String) = JSONObject(request("GET", path))

    fun getArray(path: String) = JSONArray(request("GET", path))

    fun healthy(): Boolean = try {
        JSONObject(request("GET", "/rest/noauth/health", timeoutMs = 2_000)).optString("status") == "OK"
    } catch (e: Exception) {
        false
    }

    /** True when the engine on the port accepts this app's key, i.e. this app started it. */
    fun ownsEngine(): Boolean = try {
        request("GET", "/rest/system/ping", timeoutMs = 2_000)
        true
    } catch (e: Exception) {
        false
    }

    fun myId(): String = getObject("/rest/system/status").getString("myID")

    /** GET, overlay [changes], PUT back. HttpURLConnection can't send PATCH. */
    fun patch(path: String, changes: JSONObject) {
        val current = getObject(path)
        for (key in changes.keys()) current.put(key, changes.get(key))
        request("PUT", path, current)
    }

    fun shutdown() {
        request("POST", "/rest/system/shutdown")
    }

    fun devices(): JSONArray = getArray("/rest/config/devices")

    fun folders(): JSONArray = getArray("/rest/config/folders")

    fun folderStatus(id: String) = getObject("/rest/db/status?folder=${enc(id)}")

    fun connections(): JSONObject = getObject("/rest/system/connections").optJSONObject("connections") ?: JSONObject()

    fun pendingDevices(): List<PendingDevice> {
        val pending = getObject("/rest/cluster/pending/devices")
        return pending.keys().asSequence().map { id ->
            val d = pending.getJSONObject(id)
            PendingDevice(id, d.optString("name"), d.optString("address"))
        }.toList()
    }

    fun pendingFolders(): List<PendingFolder> {
        val pending = getObject("/rest/cluster/pending/folders")
        val out = mutableListOf<PendingFolder>()
        for (id in pending.keys()) {
            val offeredBy = pending.getJSONObject(id).optJSONObject("offeredBy") ?: continue
            for (device in offeredBy.keys()) {
                val label = offeredBy.getJSONObject(device).optString("label").ifEmpty { id }
                out += PendingFolder(id, label, device)
            }
        }
        return out
    }

    fun acceptDevice(id: String, name: String) {
        val device = getObject("/rest/config/defaults/device")
        device.put("deviceID", id)
        device.put("name", name)
        request("PUT", "/rest/config/devices/${enc(id)}", device)
    }

    fun dismissDevice(id: String) {
        request("DELETE", "/rest/cluster/pending/devices?device=${enc(id)}")
    }

    fun acceptFolder(id: String, label: String, path: String, sharedWith: String) {
        val folder = getObject("/rest/config/defaults/folder")
        folder.put("id", id)
        folder.put("label", label)
        folder.put("path", path)
        folder.put("type", "sendreceive")
        // Android storage has no Unix permission bits to keep in sync.
        folder.put("ignorePerms", true)
        folder.put("devices", JSONArray().put(JSONObject().put("deviceID", sharedWith)))
        request("PUT", "/rest/config/folders/${enc(id)}", folder)
    }

    fun dismissFolder(id: String, offeredBy: String) {
        request("DELETE", "/rest/cluster/pending/folders?folder=${enc(id)}&device=${enc(offeredBy)}")
    }

    private fun enc(s: String) = URLEncoder.encode(s, "UTF-8").replace("+", "%20")
}
