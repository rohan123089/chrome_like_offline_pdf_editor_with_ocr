package com.rohanw.kulasatchel.cloud

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Calm Ports writes to the same folder and says so here, so its memos and ticks go out at once.
 * Open to other apps on purpose: all anyone can do with it is make Satchel check its own folder.
 */
class CardsChangedReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action == ACTION) CardSyncWorker.runNow(context.applicationContext)
    }

    companion object {
        const val ACTION = "com.rohanw.kulasatchel.CARDS_CHANGED"
    }
}
