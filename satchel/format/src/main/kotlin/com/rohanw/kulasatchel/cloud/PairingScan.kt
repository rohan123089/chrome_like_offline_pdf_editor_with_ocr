package com.rohanw.kulasatchel.cloud

/**
 * Reads what a QR scan (or a paste) from the laptop contains.
 *
 * Three shapes, all plain lines (laptop side: `js/phonePairing.js`):
 *  - `kula-phone-v1` header, then a `kula-cloud-v1` block and/or a `kula-live-v1` block separated by a `~~~` line
 *  - a single `kula-cloud-v1` block (online copy only)
 *  - a single `kula-live-v1` block (live editing only)
 *
 * Pure Kotlin so the shapes are tested on the JVM; applying a part stays in the app (EncryptedSharedPreferences).
 */
object PairingScan {
    const val PHONE_VERSION = "kula-phone-v1"
    const val SEPARATOR = "~~~"

    enum class Kind { Cloud, Live }

    /** One block, ready for CloudPairing.pairFromPayload / LivePairing.pairFromPayload. */
    data class Part(val kind: Kind, val text: String)

    sealed class Result {
        data class Ok(val parts: List<Part>) : Result()
        data class Bad(val reason: String) : Result()
    }

    fun parse(raw: String?): Result {
        val lines = raw.orEmpty().lines().map { it.trim() }.filter { it.isNotEmpty() }.toMutableList()
        if (lines.isEmpty()) return Result.Bad("That code is empty.")

        val first = lines[0].lowercase()
        if (first == PHONE_VERSION) {
            lines.removeAt(0)
        } else if (first.startsWith("kula-phone-v")) {
            return Result.Bad("Unknown phone code version \"${lines[0]}\". Update Satchel, or use the same version on both.")
        }

        val parts = mutableListOf<Part>()
        var chunk = mutableListOf<String>()
        var failure: String? = null

        fun flush() {
            if (chunk.isEmpty() || failure != null) {
                chunk = mutableListOf()
                return
            }
            val head = chunk[0].lowercase()
            val kind = when {
                head == "kula-cloud-v1" -> Kind.Cloud
                head == "kula-live-v1" -> Kind.Live
                head.startsWith("kula-cloud-v") || head.startsWith("kula-live-v") ->
                    { failure = "Unknown code version \"${chunk[0]}\". Update Satchel or Kula."; null }
                else -> { failure = "That isn't a Kula pairing code."; null }
            }
            if (kind != null) {
                if (parts.any { it.kind == kind }) {
                    failure = "That code has two ${if (kind == Kind.Cloud) "online-copy" else "live-editing"} blocks."
                } else {
                    parts += Part(kind, chunk.joinToString("\n"))
                }
            }
            chunk = mutableListOf()
        }

        for (line in lines) {
            if (line == SEPARATOR) flush() else chunk += line
        }
        flush()

        failure?.let { return Result.Bad(it) }
        if (parts.isEmpty()) return Result.Bad("That isn't a Kula pairing code.")
        return Result.Ok(parts)
    }
}
