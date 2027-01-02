package com.rohanw.pdfeditor.syncthing

/**
 * Reads the one pairing QR the PC shows (Settings -> Sync & devices -> Pair a device). Same text
 * Satchel scans (`js/phonePairing.js`): an optional `kula-phone-v1` / `kula-phone-v2` header, then blocks
 * separated by `~~~`. This tablet only uses the `kula-sync-v1` block (the PC's Syncthing device id, folder id
 * and name); the online copy and Live blocks are for phones and are ignored here.
 */
object PairingHint {
    data class Hint(val deviceId: String, val folderId: String, val name: String)

    sealed class Result {
        data class Ok(val hint: Hint) : Result()
        data class Bad(val reason: String) : Result()
    }

    private val deviceIdPattern = Regex("^([A-Z2-7]{7}-){7}[A-Z2-7]{7}$")

    fun parse(raw: String?): Result {
        val lines = raw.orEmpty().lines().map { it.trim() }.filter { it.isNotEmpty() }
        if (lines.isEmpty()) return Result.Bad("That code is empty.")
        val first = lines[0].lowercase()
        if (first.startsWith("kula-phone-v") && first != "kula-phone-v1" && first != "kula-phone-v2") {
            return Result.Bad("This code is from a newer Kula. Update the tablet app.")
        }
        // Find the kula-sync-v1 block: its header line up to the next separator.
        val start = lines.indexOfFirst { it.equals("kula-sync-v1", ignoreCase = true) }
        if (start < 0) {
            return if (first.startsWith("kula-")) {
                Result.Bad("This code has no file-sync part. Turn on file sync on the PC first (Settings, Files), then show the code again.")
            } else if (deviceIdPattern.matches(lines[0].uppercase())) {
                // A bare Syncthing device id (the old per-PC QR) still works.
                Result.Ok(Hint(lines[0].uppercase(), "organized", "PC"))
            } else {
                Result.Bad("That isn't a Kula pairing code.")
            }
        }
        val block = lines.drop(start + 1).takeWhile { it != "~~~" }
        val id = block.getOrNull(0)?.uppercase().orEmpty()
        if (!deviceIdPattern.matches(id)) return Result.Bad("The file-sync part of that code is damaged. Show a fresh code on the PC.")
        return Result.Ok(Hint(id, block.getOrNull(1) ?: "organized", block.getOrNull(2) ?: "PC"))
    }
}
