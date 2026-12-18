package com.rohanw.pdfeditor.syncthing

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.PowerManager
import android.provider.Settings
import androidx.core.content.ContextCompat
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.io.File
import java.security.SecureRandom

sealed interface EngineState {
    data object Stopped : EngineState
    data object Starting : EngineState
    data class Running(val deviceId: String) : EngineState
    data class Failed(val message: String) : EngineState
}

/**
 * The tablet's one Syncthing engine (Shared-Sync-Engine.md: one engine per device). It runs in
 * [SyncthingService] and is driven over its REST API on [GUI_ADDRESS] with this app's key.
 */
object Syncthing {
    const val VERSION = "v2.1.5"
    const val GUI_ADDRESS = "127.0.0.1:8384"
    private const val BINARY = "libsyncthingnative.so"
    private const val PREFS = "syncthing"

    internal val mutableState = MutableStateFlow<EngineState>(EngineState.Stopped)
    val state: StateFlow<EngineState> = mutableState.asStateFlow()

    fun binary(context: Context) = File(context.applicationInfo.nativeLibraryDir, BINARY)

    fun home(context: Context) = File(context.filesDir, "syncthing")

    /** Default parent for folders accepted from the PC. */
    fun syncRoot(): File = File(Environment.getExternalStorageDirectory(), "Sync")

    fun isEnabled(context: Context) = prefs(context).getBoolean("enabled", false)

    fun enable(context: Context) {
        setEnabled(context, true)
        start(context)
    }

    fun disable(context: Context) {
        setEnabled(context, false)
        runCatching {
            context.startService(Intent(context, SyncthingService::class.java).setAction(SyncthingService.ACTION_STOP))
        }
    }

    internal fun start(context: Context) {
        runCatching {
            ContextCompat.startForegroundService(context, Intent(context, SyncthingService::class.java))
        }
    }

    internal fun setEnabled(context: Context, enabled: Boolean) {
        prefs(context).edit().putBoolean("enabled", enabled).apply()
    }

    fun api(context: Context) = SyncthingApi("http://$GUI_ADDRESS", apiKey(context))

    @Synchronized
    fun apiKey(context: Context) = secret(context, "apiKey")

    /** The web GUI gets a password nobody sees, so other apps on the tablet can't use it. */
    @Synchronized
    internal fun guiPassword(context: Context) = secret(context, "guiPassword")

    fun deviceName(): String {
        val model = Build.MODEL.orEmpty()
        val maker = Build.MANUFACTURER.orEmpty().replaceFirstChar { it.uppercase() }
        return if (model.startsWith(maker, ignoreCase = true)) model else "$maker $model".trim()
    }

    fun hasAllFilesAccess(context: Context): Boolean =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            Environment.isExternalStorageManager()
        } else {
            ContextCompat.checkSelfPermission(context, Manifest.permission.WRITE_EXTERNAL_STORAGE) ==
                PackageManager.PERMISSION_GRANTED
        }

    fun allFilesAccessIntent(context: Context): Intent? =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:${context.packageName}"))
        } else {
            null
        }

    fun isBatteryExempt(context: Context): Boolean {
        val power = context.getSystemService(Context.POWER_SERVICE) as PowerManager
        return power.isIgnoringBatteryOptimizations(context.packageName)
    }

    @android.annotation.SuppressLint("BatteryLife")
    fun batteryExemptionIntent(context: Context) =
        Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:${context.packageName}"))

    fun canNotify(context: Context): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) ==
            PackageManager.PERMISSION_GRANTED

    /** The PC the QR paired with: its folder is accepted automatically when the PC offers it. */
    fun setPairedHint(context: Context, deviceId: String, folderId: String) {
        prefs(context).edit().putString("pairedDevice", deviceId).putString("pairedFolder", folderId).apply()
    }

    /** (device id, folder id) from the last QR scan, or null. */
    fun pairedHint(context: Context): Pair<String, String>? {
        val p = prefs(context)
        val d = p.getString("pairedDevice", null) ?: return null
        return d to (p.getString("pairedFolder", null) ?: "organized")
    }

    fun shortId(deviceId: String) = deviceId.take(7)

    private fun prefs(context: Context) =
        context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    private fun secret(context: Context, name: String): String {
        val prefs = prefs(context)
        prefs.getString(name, null)?.let { return it }
        val alphabet = "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"
        val random = SecureRandom()
        val value = String(CharArray(32) { alphabet[random.nextInt(alphabet.length)] })
        prefs.edit().putString(name, value).commit()
        return value
    }
}
