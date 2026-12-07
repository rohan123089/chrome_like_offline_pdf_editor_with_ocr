package com.rohanw.kulasatchel.cloud

/** Pure gates for phone backup (Wi‑Fi + charging). */
object BackupGate {
    fun mayUpload(wifi: Boolean, charging: Boolean, force: Boolean = false): Boolean =
        force || (wifi && charging)

    fun reasonBlocked(wifi: Boolean, charging: Boolean): String = when {
        !wifi && !charging -> "Waiting for Wi‑Fi and charging"
        !wifi -> "Waiting for Wi‑Fi"
        !charging -> "Waiting until the phone is charging"
        else -> ""
    }
}
