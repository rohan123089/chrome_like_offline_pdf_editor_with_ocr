package com.rohanw.kulasatchel.clipboard

/**
 * One clip in the history. Images set [localPath] / [blobRel].
 */
data class ClipItem(
    val id: String,
    val t: Long,
    val kind: String, // "text" | "image"
    val text: String = "",
    val device: String = "phone",
    /** True when there is no bitmap for this row yet. */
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
