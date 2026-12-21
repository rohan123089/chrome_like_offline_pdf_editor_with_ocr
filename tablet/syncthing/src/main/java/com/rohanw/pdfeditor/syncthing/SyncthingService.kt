package com.rohanw.pdfeditor.syncthing

import android.annotation.SuppressLint
import android.app.Notification
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.Uri
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import androidx.core.app.NotificationChannelCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.ServiceCompat
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/**
 * Runs `libsyncthingnative.so serve` as a child process and restarts it if it exits. The binary
 * runs from nativeLibraryDir (app data dirs aren't executable on Android 10+), which is why the
 * app module packages native libs uncompressed.
 */
class SyncthingService : Service() {
    companion object {
        const val ACTION_STOP = "com.rohanw.pdfeditor.syncthing.STOP"
        private const val CHANNEL_ID = "sync"
        private const val NOTIFICATION_ID = 8384
        private const val TAG = "SyncthingService"
        /** Syncthing's exit code when it asks to be restarted (config change, API restart). */
        private const val EXIT_RESTART = 3
    }

    private val main = Handler(Looper.getMainLooper())

    @Volatile private var stopping = false

    @Volatile private var process: Process? = null
    private var supervisor: Thread? = null
    private var multicastLock: WifiManager.MulticastLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            Syncthing.setEnabled(this, false)
            shutDown()
            return START_NOT_STICKY
        }
        // startForegroundService() callers need startForeground() within seconds, even to stop.
        if (!goForeground()) {
            stopSelf()
            return START_NOT_STICKY
        }
        if (!Syncthing.isEnabled(this)) {
            shutDown()
            return START_NOT_STICKY
        }
        if (supervisor?.isAlive != true) {
            stopping = false
            acquireMulticast()
            supervisor = thread(name = "syncthing-supervisor") { supervise() }
        }
        return START_STICKY
    }

    override fun onDestroy() {
        stopping = true
        process?.destroy()
        releaseMulticast()
        super.onDestroy()
    }

    private fun supervise() {
        var backoffMs = 2_000L
        while (!stopping) {
            val binary = Syncthing.binary(this)
            if (!binary.isFile) {
                fail("Sync isn't available for this tablet's processor (${Build.SUPPORTED_ABIS.firstOrNull()}).")
                return
            }
            val api = Syncthing.api(this)
            if (Syncthing.otherEngineRunning(this)) {
                fail("Sync is already running in another Kula app on this device. Use one sync engine per device so the same folder isn't synced twice.")
                return
            }
            if (api.healthy()) {
                if (!api.ownsEngine()) {
                    fail("Another Syncthing app is running on this device. Close or uninstall it, then turn sync on again.")
                    return
                }
                // Left over from an earlier run of this app; restart it so this thread owns the process.
                runCatching { api.shutdown() }
                waitUntil(10_000) { !api.healthy() }
            }

            setState(EngineState.Starting)
            val startedAt = SystemClock.elapsedRealtime()
            val proc = try {
                launch(binary)
            } catch (e: IOException) {
                fail("Couldn't start sync: ${e.message}")
                return
            }
            process = proc
            thread(name = "syncthing-ready") { whenReady(proc, api) }
            val code = try {
                proc.waitFor()
            } catch (e: InterruptedException) {
                proc.destroy()
                return
            }
            process = null
            if (stopping) return

            Log.w(TAG, "Syncthing exited with code $code")
            if (code == EXIT_RESTART) {
                backoffMs = 2_000L
                continue
            }
            if (SystemClock.elapsedRealtime() - startedAt > 60_000) backoffMs = 2_000L
            setState(EngineState.Failed("Sync stopped unexpectedly (code $code). Restarting..."))
            SystemClock.sleep(backoffMs)
            backoffMs = (backoffMs * 2).coerceAtMost(60_000L)
        }
    }

    private fun launch(binary: File): Process {
        val home = Syncthing.home(this).apply { mkdirs() }
        val command = listOf(
            binary.absolutePath,
            "serve",
            "--home=${home.absolutePath}",
            "--no-browser",
            "--no-restart",
            "--no-upgrade",
            "--gui-address=${Syncthing.guiAddress(this)}",
            "--gui-apikey=${Syncthing.apiKey(this)}",
            "--log-file=${File(home, "syncthing.log").absolutePath}",
            "--log-max-size=2000000",
            "--log-max-old-files=2",
        )
        val builder = ProcessBuilder(command).directory(home)
        builder.environment().apply {
            put("HOME", home.absolutePath)
            put("TMPDIR", cacheDir.absolutePath)
            put("STVERSIONEXTRA", Syncthing.appLabel(this@SyncthingService))
        }
        builder.redirectOutput(File("/dev/null"))
        // Logs go to syncthing.log; stderr only carries crashes.
        builder.redirectError(File(home, "stderr.log"))
        return builder.start()
    }

    private fun whenReady(proc: Process, api: SyncthingApi) {
        waitUntil(60_000) { stopping || !proc.isAlive || api.healthy() }
        if (stopping || !proc.isAlive || !api.healthy()) return
        runCatching { configure(api) }.onFailure { Log.w(TAG, "Couldn't apply settings", it) }
        val id = runCatching { api.myId() }.getOrNull() ?: return
        runCatching {
            val folders = api.folders()
            for (i in 0 until folders.length()) {
                val path = folders.getJSONObject(i).optString("path")
                if (path.isNotBlank()) {
                    val dir = File(path)
                    if (dir.isDirectory) Syncthing.announceDevice(this, dir, id)
                }
            }
        }
        if (process === proc) setState(EngineState.Running(id))
    }

    /** Idempotent, so it runs on every start rather than tracking a first run. */
    private fun configure(api: SyncthingApi) {
        val options = api.getObject("/rest/config/options")
        if (options.optInt("urAccepted") != -1 || options.optInt("autoUpgradeIntervalH") != 0) {
            api.patch("/rest/config/options", JSONObject().put("urAccepted", -1).put("autoUpgradeIntervalH", 0))
        }
        val gui = api.getObject("/rest/config/gui")
        if (gui.optString("user") != "ope" || gui.optString("password").isEmpty()) {
            api.patch("/rest/config/gui", JSONObject().put("user", "ope").put("password", Syncthing.guiPassword(this)))
        }
        val selfPath = "/rest/config/devices/${Uri.encode(api.myId())}"
        val name = api.getObject(selfPath).optString("name")
        if (name.isEmpty() || name == "localhost") {
            api.patch(selfPath, JSONObject().put("name", Syncthing.deviceName()))
        }
    }

    private fun shutDown() {
        stopping = true
        thread(name = "syncthing-stop") {
            val proc = process
            if (proc != null) {
                runCatching { Syncthing.api(this).shutdown() }
                if (!proc.waitFor(10, TimeUnit.SECONDS)) proc.destroyForcibly()
            }
            supervisor?.join(5_000)
            main.post {
                Syncthing.mutableState.value = EngineState.Stopped
                releaseMulticast()
                ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
                stopSelf()
            }
        }
    }

    /** Stays enabled so the next app launch retries; the notification is left up to explain why. */
    private fun fail(message: String) {
        setState(EngineState.Failed(message))
        stopping = true
        main.post {
            releaseMulticast()
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_DETACH)
            stopSelf()
        }
    }

    private fun goForeground(): Boolean {
        NotificationManagerCompat.from(this).createNotificationChannel(
            NotificationChannelCompat.Builder(CHANNEL_ID, NotificationManagerCompat.IMPORTANCE_LOW)
                .setName("Sync")
                .build(),
        )
        return try {
            val notification = notification(Syncthing.state.value)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
            true
        } catch (e: Exception) {
            Log.w(TAG, "Android refused to start the sync service", e)
            Syncthing.mutableState.value = EngineState.Failed("Android blocked sync from starting in the background. Open ${Syncthing.appLabel(this)} Sync to start it.")
            false
        }
    }

    @SuppressLint("MissingPermission")
    private fun setState(state: EngineState) {
        Syncthing.mutableState.value = state
        if (stopping || !Syncthing.canNotify(this)) return
        runCatching { NotificationManagerCompat.from(this).notify(NOTIFICATION_ID, notification(state)) }
    }

    private fun notification(state: EngineState): Notification {
        val open = PendingIntent.getActivity(
            this,
            0,
            Intent(this, SyncActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val stop = PendingIntent.getService(
            this,
            1,
            Intent(this, SyncthingService::class.java).setAction(ACTION_STOP),
            PendingIntent.FLAG_IMMUTABLE,
        )
        val text = when (state) {
            is EngineState.Running -> "On. This device is ${Syncthing.shortId(state.deviceId)}."
            is EngineState.Failed -> state.message
            else -> "Starting..."
        }
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_notify_sync)
            .setContentTitle("${Syncthing.appLabel(this)} sync")
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setOngoing(state !is EngineState.Failed)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setContentIntent(open)
            .addAction(0, "Turn off", stop)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .build()
    }

    private fun acquireMulticast() {
        if (multicastLock?.isHeld == true) return
        val wifi = applicationContext.getSystemService(WIFI_SERVICE) as? WifiManager ?: return
        multicastLock = wifi.createMulticastLock("syncthing-discovery").apply {
            setReferenceCounted(false)
            acquire()
        }
    }

    private fun releaseMulticast() {
        multicastLock?.takeIf { it.isHeld }?.release()
        multicastLock = null
    }

    private inline fun waitUntil(timeoutMs: Long, condition: () -> Boolean): Boolean {
        val end = SystemClock.elapsedRealtime() + timeoutMs
        while (SystemClock.elapsedRealtime() < end) {
            if (condition()) return true
            SystemClock.sleep(500)
        }
        return condition()
    }
}
