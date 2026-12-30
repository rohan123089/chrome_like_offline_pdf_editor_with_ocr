package com.rohanw.kulasatchel.cloud

import org.json.JSONArray
import org.json.JSONObject
import java.io.Closeable
import java.io.IOException
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.ServerSocket
import java.net.SocketTimeoutException
import java.net.URI
import java.net.URLDecoder
import java.net.URLEncoder
import java.security.SecureRandom
import java.util.Base64

/**
 * "Sign in with Cloudflare" on the phone, only to find the account a computer already set up: it asks to read, never to change.
 * Cloudflare's page opens in the browser and comes back to this app through an address only this phone can reach.
 * Same settings as electron/cloudVault/signin.json (tests/cloud-account-tests.cjs checks). The pass stays in memory and is handed back by [close].
 */
class CloudflareSignIn(
    private val clientId: String = CLIENT_ID,
    private val port: Int = PORT,
    private val tokenUrl: String = "https://dash.cloudflare.com/oauth2/token",
    private val revokeUrl: String = "https://dash.cloudflare.com/oauth2/revoke",
    private val api: String = "https://api.cloudflare.com/client/v4",
) : Closeable {
    data class Account(val id: String, val name: String)

    @Volatile private var token: String? = null
    @Volatile private var server: ServerSocket? = null
    @Volatile private var closed = false

    private val redirect = "http://127.0.0.1:$port$PATH"

    fun authorizeUrl(state: String, verifier: String): String = "$AUTHORIZE?" + form(
        "response_type" to "code", "client_id" to clientId, "redirect_uri" to redirect, "scope" to SCOPES.joinToString(" "),
        "state" to state, "code_challenge" to b64(Seal.sha256(verifier.toByteArray())), "code_challenge_method" to "S256",
    )

    /** Blocks until the person has signed in. Not for the main thread. */
    fun signIn(timeoutMs: Int = 5 * 60_000, open: (String) -> Unit) {
        val state = random(24); val verifier = random(48)
        val code = waitForCode(state, timeoutMs) { open(authorizeUrl(state, verifier)) }
        val body = form("grant_type" to "authorization_code", "code" to code, "redirect_uri" to redirect, "client_id" to clientId, "code_verifier" to verifier)
        val (status, text) = post(tokenUrl, body)
        val j = runCatching { JSONObject(text) }.getOrNull()
        val pass = j?.optString("access_token").orEmpty()
        check(status in 200..299 && pass.isNotEmpty()) { "Cloudflare didn't finish the sign-in (${(j?.optString("error_description").orEmpty()).ifEmpty { "$status" }.take(160)}). Try again." }
        token = pass
        if (closed) close()
    }

    private fun waitForCode(state: String, timeoutMs: Int, ready: () -> Unit): String {
        val s = try { ServerSocket(port, 5, InetAddress.getByName("127.0.0.1")) }
        catch (e: IOException) { throw IllegalStateException("Another sign-in is still open. Close it, then try again.") }
        server = s
        s.use {
            ready()
            val until = System.currentTimeMillis() + timeoutMs
            while (true) {
                val left = until - System.currentTimeMillis()
                check(left > 0) { "Nobody finished signing in, so this stopped waiting. Press Sign in to try again." }
                s.soTimeout = left.toInt()
                val c = try { s.accept() } catch (e: SocketTimeoutException) { continue }
                catch (e: IOException) { throw IllegalStateException("Sign-in cancelled.") }
                var code: String? = null; var refused: String? = null
                runCatching {
                    c.use {
                        c.soTimeout = 5_000
                        val r = c.getInputStream().bufferedReader()
                        val line = r.readLine().orEmpty()
                        var n = 0; while (n++ < 100 && !r.readLine().isNullOrEmpty()) { /* headers */ }
                        val target = line.split(" ").getOrNull(1).orEmpty()
                        val q = query(target.substringAfter('?', ""))
                        val mine = line.startsWith("GET ") && target.substringBefore('?') == PATH && q["state"] == state
                        if (mine) { code = q["code"]?.takeIf { it.isNotEmpty() }; if (code == null) refused = q["error"].orEmpty().ifEmpty { "no code" } }
                        val (title, more) = when {
                            code != null -> "You're signed in" to "Go back to the app to finish."
                            refused != null -> "Not signed in" to "Go back to the app to try again."
                            else -> "Nothing here" to "Go back to the app."
                        }
                        val html = "<!doctype html><meta charset=utf-8><meta name=viewport content=\"width=device-width,initial-scale=1\"><title>Kula</title><body style=\"font:18px/1.5 Georgia,serif;background:#faf7f0;color:#26231e;padding:20vh 2rem\"><h1 style=\"font-size:1.5rem;margin:0\">$title</h1><p>$more</p>".toByteArray()
                        c.getOutputStream().apply {
                            write("HTTP/1.1 ${if (mine) "200 OK" else "404 Not Found"}\r\nContent-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nContent-Length: ${html.size}\r\nConnection: close\r\n\r\n".toByteArray())
                            write(html); flush()
                        }
                    }
                }
                code?.let { return it }
                refused?.let { throw IllegalStateException(if (it == "access_denied") "You pressed Cancel on Cloudflare's page, so nothing was connected." else "Cloudflare didn't sign you in ($it).") }
            }
        }
    }

    fun accounts(): List<Account> = pages("/accounts").map { Account(it.getString("id"), it.optString("name")) }

    /** The locked note, or null if no computer has connected this account yet. */
    fun readNote(account: String): String? {
        val store = pages("/accounts/$account/storage/kv/namespaces").firstOrNull { it.optString("title") == CloudAccount.STORE } ?: return null
        val (status, text) = get("/accounts/$account/storage/kv/namespaces/${store.getString("id")}/values/${CloudAccount.KEY}")
        if (status == 404) return null
        check(status in 200..299) { "Couldn't read your account from Cloudflare ($status). Try again." }
        return text
    }

    private fun pages(path: String): List<JSONObject> {
        val out = mutableListOf<JSONObject>()
        for (page in 1..20) {
            val (status, text) = get("$path?per_page=50&page=$page")
            check(status in 200..299) { "Cloudflare said no ($status). Sign in again." }
            val a = JSONObject(text).optJSONArray("result") ?: JSONArray()
            for (i in 0 until a.length()) out += a.getJSONObject(i)
            if (a.length() < 50) break
        }
        return out
    }

    /** Stops waiting and hands the pass back to Cloudflare. */
    override fun close() {
        closed = true
        runCatching { server?.close() }
        val t = token ?: return
        token = null
        runCatching { post(revokeUrl, form("token" to t, "client_id" to clientId)) }
    }

    private fun get(path: String): Pair<Int, String> {
        val pass = checkNotNull(token) { "That sign-in ran out. Press Sign in again." }
        return call(api + path) { setRequestProperty("Authorization", "Bearer $pass") }
    }

    private fun post(url: String, body: String) = call(url) {
        requestMethod = "POST"; doOutput = true
        setRequestProperty("Content-Type", "application/x-www-form-urlencoded"); setRequestProperty("Accept", "application/json")
        outputStream.use { it.write(body.toByteArray()) }
    }

    private fun call(url: String, setup: HttpURLConnection.() -> Unit): Pair<Int, String> = try {
        val c = URI(url).toURL().openConnection() as HttpURLConnection
        c.connectTimeout = 30_000; c.readTimeout = 60_000
        c.setup()
        val code = c.responseCode
        code to ((if (code in 200..299) c.inputStream else c.errorStream)?.bufferedReader()?.use { it.readText() }.orEmpty())
    } catch (e: IOException) { throw IllegalStateException("Couldn't reach Cloudflare. Check your internet and try again.") }

    private fun form(vararg p: Pair<String, String>) = p.joinToString("&") { (k, v) -> "$k=" + URLEncoder.encode(v, "UTF-8") }
    private fun query(q: String) = q.split("&").filter { '=' in it }.associate { it.substringBefore('=') to runCatching { URLDecoder.decode(it.substringAfter('='), "UTF-8") }.getOrDefault("") }
    private fun random(n: Int) = b64(ByteArray(n).also { SecureRandom().nextBytes(it) })
    private fun b64(b: ByteArray) = Base64.getUrlEncoder().withoutPadding().encodeToString(b)

    companion object {
        const val CLIENT_ID = ""
        const val PORT = 47821
        const val PATH = "/kula"
        const val AUTHORIZE = "https://dash.cloudflare.com/oauth2/auth"
        val SCOPES = listOf("account-settings.read", "workers-kv-storage.read")
        /** Off until the app is registered with Cloudflare (docs/cloudflare-account.md). */
        val available get() = CLIENT_ID.isNotEmpty()
    }
}
