package com.rohanw.kulasatchel

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.material3.windowsizeclass.ExperimentalMaterial3WindowSizeClassApi
import androidx.compose.material3.windowsizeclass.calculateWindowSizeClass
import com.rohanw.kulasatchel.bubble.CaptureBubbleService
import com.rohanw.kulasatchel.share.ShareIntake
import com.rohanw.kulasatchel.ui.SatchelScaffold
import com.rohanw.kulasatchel.ui.theme.PaperInkTheme

class MainActivity : ComponentActivity() {
    private val vm: SatchelViewModel by viewModels()

    @OptIn(ExperimentalMaterial3WindowSizeClassApi::class)
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        handleIntent(intent)
        setContent {
            PaperInkTheme {
                val windowSize = calculateWindowSizeClass(this)
                SatchelScaffold(vm, windowSize)
            }
        }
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
