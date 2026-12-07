package com.rohanw.kulasatchel.cloud

/**
 * Only free local copies that are already trusted online (fileId or sha in sealed manifest)
 * and older than "this week" for notes.
 */
object FreeUpPolicy {
    private const val WEEK_MS = 7L * 24 * 60 * 60 * 1000

    data class Candidate(
        val rel: String,
        val fileId: String,
        val sha: String,
        val mtimeMs: Long,
        val size: Long,
        val isNote: Boolean,
    )

    fun canFree(
        candidate: Candidate,
        onlineIds: Set<String>,
        nowMs: Long = System.currentTimeMillis(),
    ): Boolean {
        val trusted = (candidate.fileId.isNotEmpty() && candidate.fileId in onlineIds) ||
            (candidate.sha.isNotEmpty() && candidate.sha in onlineIds)
        if (!trusted) return false
        if (candidate.isNote && nowMs - candidate.mtimeMs < WEEK_MS) return false
        return true
    }

    fun filter(
        candidates: List<Candidate>,
        onlineIds: Set<String>,
        nowMs: Long = System.currentTimeMillis(),
    ): List<Candidate> = candidates.filter { canFree(it, onlineIds, nowMs) }
}
