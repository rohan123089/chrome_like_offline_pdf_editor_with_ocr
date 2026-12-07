package com.rohanw.kulasatchel.clipboard

/**
 * Clip row + sample data for the bubble sheet until Live history is fully wired.
 * Real images set [localPath] / [blobRel]; [imagePlaceholder] is only for mock chips.
 */
data class ClipItem(
    val id: String,
    val t: Long,
    val kind: String, // "text" | "image"
    val text: String = "",
    val device: String = "phone",
    /** True when this row is a mock image chip with no real bitmap yet. */
    val imagePlaceholder: Boolean = false,
    /** Absolute path under app filesDir/clipboard-images/. */
    val localPath: String = "",
    /** Vault-relative path under .kula/clipboard-blobs/ when synced. */
    val blobRel: String = "",
    val mime: String = "",
    val hash: String = "",
    val w: Int = 0,
    val h: Int = 0,
)

object MockClips {
    fun week(): List<ClipItem> {
        val now = System.currentTimeMillis()
        val hour = 3_600_000L
        val day = 24 * hour
        return listOf(
            ClipItem("m1", now - 2 * 60_000, "text", "podocyte foot process effacement", "phone"),
            ClipItem("m2", now - 18 * 60_000, "image", "", "laptop", imagePlaceholder = true),
            ClipItem("m3", now - hour, "text", "https://pubmed.ncbi.nlm.nih.gov/example", "laptop"),
            ClipItem("m4", now - 3 * hour, "text", "Remember: ACE inhibitors ↑ creatinine transiently — recheck in a week", "phone"),
            ClipItem("m5", now - 8 * hour, "image", "", "phone", imagePlaceholder = true),
            ClipItem("m6", now - day, "text", "Meeting notes: ask about clerkship schedule", "laptop"),
            ClipItem("m7", now - day - 4 * hour, "text", "Type IV hypersensitivity — delayed, T-cell mediated", "phone"),
            ClipItem("m8", now - 2 * day, "text", "grocery: oat milk, eggs, spinach", "phone"),
            ClipItem("m9", now - 3 * day, "image", "", "laptop", imagePlaceholder = true),
            ClipItem("m10", now - 4 * day, "text", "claude.ai connector passphrase is in the password manager", "laptop"),
            ClipItem("m11", now - 5 * day, "text", "Board sketch: nephron → glomerulus → bowman", "phone"),
            ClipItem("m12", now - 6 * day, "text", "https://kula.app/docs/shared-clipboard", "laptop"),
        )
    }
}
