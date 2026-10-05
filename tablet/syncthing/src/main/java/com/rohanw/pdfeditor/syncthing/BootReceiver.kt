package com.rohanw.pdfeditor.syncthing

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** Both broadcasts are allowed to start a foreground service from the background on Android 14+. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED ->
                if (Syncthing.isEnabled(context)) Syncthing.start(context)
        }
    }
}
