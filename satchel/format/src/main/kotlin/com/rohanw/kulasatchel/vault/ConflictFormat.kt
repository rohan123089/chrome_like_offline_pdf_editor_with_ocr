package com.rohanw.kulasatchel.vault

/**
 * Parses Syncthing conflict filenames of the form:
 * `<stem>.sync-conflict-YYYYMMDD-HHMMSS-<DEV>.<ext>` (or without `<ext>`).
 * Pure Kotlin so JVM unit tests can assert every edge case.
 */
object ConflictFormat {
    private val CONFLICT_REGEX = Regex(
        """^(.*)\.sync-conflict-(\d{8})-(\d{6})-([A-Za-z0-9]+)(\.[^./\\]+)?$""",
    )

    data class Info(
        val conflictName: String,
        val originalName: String,
        val dateStamp: String,
        val timeStamp: String,
        val deviceHint: String,
    )

    fun isConflictFile(name: String): Boolean = name.contains(".sync-conflict-")

    fun parse(name: String): Info? {
        val m = CONFLICT_REGEX.matchEntire(name) ?: return null
        val stem = m.groupValues[1]
        val date = m.groupValues[2]
        val time = m.groupValues[3]
        val dev = m.groupValues[4]
        val ext = m.groupValues[5]
        if (stem.isEmpty()) return null
        return Info(
            conflictName = name,
            originalName = "$stem$ext",
            dateStamp = "${date.substring(0, 4)}-${date.substring(4, 6)}-${date.substring(6, 8)}",
            timeStamp = "${time.substring(0, 2)}:${time.substring(2, 4)}:${time.substring(4, 6)}",
            deviceHint = dev,
        )
    }

    fun originalNameOf(conflictName: String): String? = parse(conflictName)?.originalName

    fun extractDeviceHint(conflictName: String): String? = parse(conflictName)?.deviceHint

    fun extractTimestamp(conflictName: String): String? = parse(conflictName)?.let { "${it.dateStamp} ${it.timeStamp}" }

    /** Clean filename when keeping both versions side by side. */
    fun keepBothName(conflictName: String): String {
        val info = parse(conflictName) ?: return conflictName.replace(".sync-conflict-", "-conflict-")
        val dot = info.originalName.lastIndexOf('.')
        return if (dot > 0) {
            val stem = info.originalName.substring(0, dot)
            val ext = info.originalName.substring(dot)
            "$stem (from ${info.deviceHint})$ext"
        } else {
            "${info.originalName} (from ${info.deviceHint})"
        }
    }
}
