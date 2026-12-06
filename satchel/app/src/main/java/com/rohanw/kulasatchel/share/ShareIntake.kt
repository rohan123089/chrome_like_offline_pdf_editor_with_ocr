package com.rohanw.kulasatchel.share

import android.content.Intent
import android.net.Uri

/**
 * Parse a share / send intent into one capture payload (Shelf Incoming pattern).
 * Producers only create; never edit an existing Inbox file.
 */
data class SharePayload(
    val text: String = "",
    val url: String = "",
    val subject: String = "",
    val streamUri: Uri? = null,
    val mime: String = "text/plain",
)

object ShareIntake {
    private val URL_IN_TEXT = Regex("""(?i)https?://[^\s<>"']+""")

    fun fromIntent(intent: Intent?): SharePayload? {
        if (intent == null) return null
        val action = intent.action ?: return null
        if (action != Intent.ACTION_SEND && action != Intent.ACTION_SEND_MULTIPLE) return null
        val mime = intent.type ?: "text/plain"
        val text = intent.getStringExtra(Intent.EXTRA_TEXT).orEmpty()
        val subject = intent.getStringExtra(Intent.EXTRA_SUBJECT).orEmpty()
        val url = URL_IN_TEXT.find(text)?.value.orEmpty()
        val stream = when (action) {
            Intent.ACTION_SEND -> intent.getParcelableExtraCompat(Intent.EXTRA_STREAM)
            Intent.ACTION_SEND_MULTIPLE -> {
                @Suppress("DEPRECATION")
                (intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM))?.firstOrNull()
            }
            else -> null
        }
        if (text.isBlank() && stream == null && subject.isBlank()) return null
        return SharePayload(text = text.ifBlank { subject }, url = url, subject = subject, streamUri = stream, mime = mime)
    }

    @Suppress("DEPRECATION")
    private fun Intent.getParcelableExtraCompat(key: String): Uri? =
        if (android.os.Build.VERSION.SDK_INT >= 33) getParcelableExtra(key, Uri::class.java)
        else getParcelableExtra(key)
}
