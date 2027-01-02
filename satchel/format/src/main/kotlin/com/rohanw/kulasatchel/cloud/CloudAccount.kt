package com.rohanw.kulasatchel.cloud

import org.json.JSONObject
import java.text.Normalizer
import java.util.Base64
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/** Opens the locked note in the person's Cloudflare account. Same format as electron/cloudVault/account.cjs. */
object CloudAccount {
    const val STORE = "KULA_ACCOUNT"
    const val KEY = "account"
    private const val AAD = "kula-account/v1"

    /** PBKDF2-HMAC-SHA256, 32 bytes. Written out because Android versions differ in how they turn a password's letters into bytes. */
    fun kek(password: String, salt: ByteArray, iter: Int): ByteArray {
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(Normalizer.normalize(password, Normalizer.Form.NFC).toByteArray(Charsets.UTF_8), "HmacSHA256"))
        var u = mac.doFinal(salt + byteArrayOf(0, 0, 0, 1))
        val out = u.copyOf()
        for (i in 1 until iter) {
            u = mac.doFinal(u)
            for (j in out.indices) out[j] = (out[j].toInt() xor u[j].toInt()).toByte()
        }
        return out
    }

    /** The pairing text inside, ready for PairingScan. Throws with words a person can act on. */
    fun unlock(note: String, password: String): String {
        val j = runCatching { JSONObject(note) }.getOrNull()
        require(j != null) { "Your account's saved details look damaged. Connect it again from your computer." }
        require(j.optInt("v") == 1 && j.optString("kdf") == "pbkdf2-sha256") { "Your account was set up by a newer Kula. Update this app first." }
        val iter = j.optInt("iter")
        require(iter in 100_000..5_000_000) { "Your account's saved details look damaged. Connect it again from your computer." }
        require(password.isNotEmpty()) { "Type your Kula password." }
        val key = kek(password, Base64.getDecoder().decode(j.getString("salt")), iter)
        val text = runCatching { Seal.open(key, Base64.getDecoder().decode(j.getString("box")), AAD) }.getOrNull()
        require(text != null) { "That isn't your Kula password. Try again." }
        return String(text, Charsets.UTF_8)
    }
}
