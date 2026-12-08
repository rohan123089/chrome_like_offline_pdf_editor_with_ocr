package com.rohanw.kulasatchel.share

import android.os.Bundle
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.viewModels
import com.rohanw.kulasatchel.SatchelViewModel

/**
 * The Android share target. No screen: it saves the shared link / photo / text straight into Satchel
 * (auto-sorted), shows a one-line toast and closes, so you stay in the app you shared from.
 */
class ShareReceiverActivity : ComponentActivity() {
    private val vm: SatchelViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val payload = ShareIntake.fromIntent(intent)
        if (payload == null) {
            finish()
            return
        }
        vm.quickShare(payload) { msg ->
            Toast.makeText(applicationContext, msg, Toast.LENGTH_SHORT).show()
            finish()
        }
    }
}
