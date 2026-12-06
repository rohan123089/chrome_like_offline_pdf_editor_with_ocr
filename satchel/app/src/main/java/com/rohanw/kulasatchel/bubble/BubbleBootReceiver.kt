package com.rohanw.kulasatchel.bubble

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.provider.Settings

/** Only restarts the overlay when the setting is on (never auto-enables). */
class BubbleBootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action != Intent.ACTION_BOOT_COMPLETED) return
        if (!BubblePrefs(context).enabled) return
        if (!Settings.canDrawOverlays(context)) return
        CaptureBubbleService.start(context)
    }
}
