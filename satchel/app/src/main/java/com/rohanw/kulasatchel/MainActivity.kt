package com.rohanw.kulasatchel

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.material3.windowsizeclass.ExperimentalMaterial3WindowSizeClassApi
import androidx.compose.material3.windowsizeclass.calculateWindowSizeClass
import com.rohanw.kulasatchel.bubble.CaptureBubbleService
import com.rohanw.kulasatchel.ime.SatchelClipboardImeService
import com.rohanw.kulasatchel.share.ShareIntake
import com.rohanw.kulasatchel.ui.SatchelScaffold
import com.rohanw.kulasatchel.ui.theme.PaperInkTheme

class MainActivity : ComponentActivity() {
    private val vm: SatchelViewModel by viewModels()

    private val clipboardHistoryReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            // History now rides the clipboard channel, not the vault; the ring reads the store directly.
            if (intent?.action == SatchelClipboardImeService.ACTION_HISTORY_CHANGED) Unit
        }
    }

    @OptIn(ExperimentalMaterial3WindowSizeClassApi::class)
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val filter = IntentFilter(SatchelClipboardImeService.ACTION_HISTORY_CHANGED)
        if (Build.VERSION.SDK_INT >= 33) {
            registerReceiver(clipboardHistoryReceiver, filter, RECEIVER_NOT_EXPORTED)
        } else {
            @Suppress("UnspecifiedRegisterReceiverFlag")
            registerReceiver(clipboardHistoryReceiver, filter)
        }
        handleIntent(intent)
        setContent {
            PaperInkTheme {
                val windowSize = calculateWindowSizeClass(this)
                SatchelScaffold(vm, windowSize)
            }
        }
    }

    override fun onResume() {
        super.onResume()
        // Share saves and background key-info fills happen outside this screen.
        if (vm.vault.hasVault()) {
            vm.refresh()
            vm.syncCardsOnline() // catch up through the online copy, in case Syncthing is down
            com.rohanw.kulasatchel.cloud.CardSyncWorker.schedule(this)
            com.rohanw.kulasatchel.ai.LinkBacklogWorker.schedule(this)
        }
    }

    override fun onStart() {
        super.onStart()
        com.rohanw.kulasatchel.clipboard.ClipLane.hold(this, "screen")
        com.rohanw.kulasatchel.cloud.CardSyncRunner.onArrived = { runOnUiThread { vm.refresh() } }
    }

    override fun onStop() {
        com.rohanw.kulasatchel.cloud.CardSyncRunner.onArrived = null
        com.rohanw.kulasatchel.clipboard.ClipLane.release("screen")
        super.onStop()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        // Android lets the app on screen read the clipboard: pick up what was copied elsewhere since last time.
        if (hasFocus) Thread { runCatching { com.rohanw.kulasatchel.clipboard.ClipLane.capture(applicationContext) } }.start()
    }

    override fun onDestroy() {
        runCatching { unregisterReceiver(clipboardHistoryReceiver) }
        super.onDestroy()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIntent(intent)
    }

    private fun handleIntent(intent: Intent?) {
        if (intent == null) return
        val bubbleAction = intent.getStringExtra(CaptureBubbleService.EXTRA_BUBBLE_ACTION)
        if (bubbleAction != null) {
            val text = intent.getStringExtra(CaptureBubbleService.EXTRA_BUBBLE_TEXT).orEmpty()
            vm.openBubbleAction(bubbleAction, text)
            intent.removeExtra(CaptureBubbleService.EXTRA_BUBBLE_ACTION)
            intent.removeExtra(CaptureBubbleService.EXTRA_BUBBLE_TEXT)
            return
        }
        val payload = ShareIntake.fromIntent(intent) ?: return
        vm.openShare(payload)
    }
}
