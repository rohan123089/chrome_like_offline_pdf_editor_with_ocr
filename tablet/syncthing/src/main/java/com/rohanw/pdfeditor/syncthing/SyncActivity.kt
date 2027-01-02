package com.rohanw.pdfeditor.syncthing

import android.Manifest
import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.graphics.Typeface
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning
import org.json.JSONObject
import java.io.File
import java.util.concurrent.Executors
import kotlin.math.roundToInt

/** Turn sync on, grant permissions, accept the PC and its folders. */
class SyncActivity : Activity() {
    companion object {
        const val EXTRA_PAIR_DEVICE_ID = "com.rohanw.syncthing.PAIR_DEVICE_ID"
        const val EXTRA_PAIR_FOLDER_ID = "com.rohanw.syncthing.PAIR_FOLDER_ID"
        const val EXTRA_PAIR_NAME = "com.rohanw.syncthing.PAIR_NAME"
    }

    private val worker = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())
    private var loading = false
    private var autoAccepting = ""
    @Volatile private var pairDeviceId: String = ""
    @Volatile private var pairName: String = ""

    private lateinit var status: TextView
    private lateinit var toggle: Button
    private lateinit var deviceId: TextView
    private lateinit var permissions: LinearLayout
    private lateinit var requests: LinearLayout
    private lateinit var folders: LinearLayout
    private lateinit var devices: LinearLayout

    private val tick = object : Runnable {
        override fun run() {
            refresh()
            main.postDelayed(this, 2_000)
        }
    }

    private class FolderRow(val label: String, val path: String, val summary: String)

    private class DeviceRow(val id: String, val name: String, val connected: Boolean, val detail: String = "")

    private class Snapshot(
        val pendingDevices: List<SyncthingApi.PendingDevice>,
        val pendingFolders: List<Pair<SyncthingApi.PendingFolder, String>>,
        val folders: List<FolderRow>,
        val devices: List<DeviceRow>,
    )

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val pad = dp(16)
        val column = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(pad, pad, pad, pad)
        }
        val scroll = ScrollView(this).apply { addView(column) }
        ViewCompat.setOnApplyWindowInsetsListener(scroll) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }
        setContentView(scroll)
        readPairIntent(intent)

        column.addView(heading("${Syncthing.appLabel(this)} Sync", 22f))
        status = text("")
        column.addView(status)
        toggle = button("") { onToggle() }
        column.addView(toggle)

        column.addView(heading("Pair with the PC"))
        column.addView(text("On the PC: Settings, Sync & devices, Pair a device, Show QR code. Scan it here."))
        column.addView(button("Scan the PC's QR code") { scanPc() })

        column.addView(heading("This device's ID"))
        deviceId = text("").apply {
            setTextIsSelectable(true)
            typeface = Typeface.MONOSPACE
        }
        column.addView(deviceId)
        column.addView(button("Copy ID") { copyId() })

        column.addView(heading("Permissions"))
        permissions = section().also(column::addView)
        column.addView(heading("Waiting for you"))
        requests = section().also(column::addView)
        column.addView(heading("Folders"))
        folders = section().also(column::addView)
        column.addView(heading("Devices"))
        devices = section().also(column::addView)

        column.addView(
            text(
                "After you scan, the PC asks you to accept this device (Settings, Files). Then the vault " +
                    "folder arrives here by itself. Syncthing ${Syncthing.VERSION}.",
            ).apply { alpha = 0.7f },
        )
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        readPairIntent(intent)
    }

    private fun readPairIntent(intent: Intent?) {
        val id = intent?.getStringExtra(EXTRA_PAIR_DEVICE_ID)?.trim().orEmpty()
        if (id.isNotEmpty()) {
            pairDeviceId = id
            pairName = intent?.getStringExtra(EXTRA_PAIR_NAME)?.trim().orEmpty().ifEmpty { Syncthing.shortId(id) }
        }
    }

    override fun onResume() {
        super.onResume()
        val state = Syncthing.state.value
        if (Syncthing.isEnabled(this) && state == EngineState.Stopped) Syncthing.start(this)
        main.post(tick)
    }

    override fun onPause() {
        main.removeCallbacks(tick)
        super.onPause()
    }

    override fun onDestroy() {
        worker.shutdownNow()
        super.onDestroy()
    }

    private fun onToggle() {
        if (Syncthing.isEnabled(this)) {
            Syncthing.disable(this)
        } else {
            if (!Syncthing.canNotify(this) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
            }
            Syncthing.enable(this)
        }
        refresh()
    }

    private fun refresh() {
        val state = Syncthing.state.value
        val enabled = Syncthing.isEnabled(this)
        status.text = when (state) {
            is EngineState.Running -> "On. Syncs with paired devices whenever both are on the same network."
            is EngineState.Failed -> state.message
            EngineState.Starting -> "Starting..."
            EngineState.Stopped -> if (enabled) "Starting..." else "Off."
        }
        toggle.text = if (enabled) "Turn sync off" else "Turn sync on"
        deviceId.text = (state as? EngineState.Running)?.deviceId ?: "Shown once sync is on."
        renderPermissions()

        if (state !is EngineState.Running) {
            for (s in listOf(requests, folders, devices)) fill(s, "off") { s.addView(muted("Turn sync on to see this.")) }
            return
        }
        if (loading) return
        loading = true
        worker.execute {
            val snapshot = runCatching { loadSnapshot(state.deviceId) }
            main.post {
                loading = false
                if (!isDestroyed) snapshot.onSuccess(::render)
            }
        }
    }

    private fun renderPermissions() {
        val notify = Syncthing.canNotify(this)
        val files = Syncthing.hasAllFilesAccess(this)
        val battery = Syncthing.isBatteryExempt(this)
        fill(permissions, "$notify$files$battery") {
            permissionRow("Notifications (shows that sync is running)", notify) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
                }
            }
            permissionRow("All files access (saves synced folders on this device)", files) {
                val intent = Syncthing.allFilesAccessIntent(this)
                if (intent != null) {
                    startActivity(intent)
                } else {
                    requestPermissions(arrayOf(Manifest.permission.WRITE_EXTERNAL_STORAGE), 2)
                }
            }
            permissionRow("Run in the background (no battery limits)", battery) {
                startActivity(Syncthing.batteryExemptionIntent(this))
            }
        }
    }

    private fun permissionRow(label: String, granted: Boolean, request: () -> Unit) {
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        row.addView(text(label), LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        row.addView(if (granted) muted("Allowed") else button("Allow", request))
        permissions.addView(row)
    }

    private fun loadSnapshot(myId: String): Snapshot {
        val api = Syncthing.api(this)
        val names = HashMap<String, String>()
        val connections = api.connections()
        val configured = api.devices()
        val configuredFolders = api.folders()
        val registryByShortId = HashMap<String, DeviceRegistry.Record>()
        for (i in 0 until configuredFolders.length()) {
            val path = configuredFolders.getJSONObject(i).optString("path")
            if (path.isNotBlank()) {
                val dir = File(path)
                if (dir.isDirectory) {
                    DeviceRegistry.readAll(dir).forEach { rec ->
                        val short = Syncthing.shortId(rec.syncthingId.ifEmpty { rec.id })
                        val prev = registryByShortId[short]
                        if (prev == null || rec.lastSeen > prev.lastSeen) registryByShortId[short] = rec
                    }
                    runCatching { Syncthing.announceDevice(this, dir, myId) }
                }
            }
        }
        val deviceRows = (0 until configured.length()).map(configured::getJSONObject)
            .filter { it.getString("deviceID") != myId }
            .map { d ->
                val id = d.getString("deviceID")
                val reg = registryByShortId[Syncthing.shortId(id)]
                val name = d.optString("name").ifEmpty { reg?.name ?: Syncthing.shortId(id) }
                names[id] = name
                val detail = listOfNotNull(
                    reg?.app?.takeIf { it.isNotBlank() },
                    reg?.kind?.takeIf { it.isNotBlank() },
                ).joinToString(" · ")
                DeviceRow(id, name, connections.optJSONObject(id)?.optBoolean("connected") == true, detail)
            }
        val folderRows = (0 until configuredFolders.length()).map(configuredFolders::getJSONObject).map { f ->
            val id = f.getString("id")
            val st = runCatching { api.folderStatus(id) }.getOrNull()
            FolderRow(f.optString("label").ifEmpty { id }, f.optString("path"), describe(f, st))
        }
        val pendingFolders = api.pendingFolders().map { it to (names[it.offeredBy] ?: Syncthing.shortId(it.offeredBy)) }
        return Snapshot(api.pendingDevices(), pendingFolders, folderRows, deviceRows)
    }

    private fun describe(folder: JSONObject, status: JSONObject?): String {
        if (folder.optBoolean("paused")) return "Paused"
        if (status == null) return "Status unknown"
        val files = status.optLong("globalFiles")
        val needFiles = status.optLong("needFiles")
        val pullErrors = status.optLong("pullErrors")
        val base = when (val state = status.optString("state")) {
            "error" -> "Error: ${status.optString("error").ifEmpty { "see Syncthing log" }}"
            "scanning", "scan-waiting" -> "Checking files..."
            "syncing", "sync-preparing", "sync-waiting" -> {
                val total = status.optLong("globalBytes")
                val need = status.optLong("needBytes")
                val pct = if (total > 0) ((total - need) * 100 / total) else 0
                "Syncing, $pct% ($needFiles files left)"
            }
            "idle" -> if (needFiles == 0L) "Up to date, $files files" else "$needFiles files waiting for a device"
            else -> state
        }
        return if (pullErrors > 0) "$base. $pullErrors files couldn't sync." else base
    }

    private fun render(s: Snapshot) {
        autoAcceptPairedFolder(s)
        val pairedIds = s.devices.map { it.id }.toSet()
        val showPairOffer = pairDeviceId.isNotEmpty() && pairDeviceId !in pairedIds
        val requestKey = (if (showPairOffer) "pair:$pairDeviceId|" else "") +
            s.pendingDevices.joinToString { it.id } + "|" +
            s.pendingFolders.joinToString { it.first.id + it.first.offeredBy }
        fill(requests, requestKey) {
            if (!showPairOffer && s.pendingDevices.isEmpty() && s.pendingFolders.isEmpty()) requests.addView(muted("Nothing right now."))
            if (showPairOffer) {
                val id = pairDeviceId
                val name = pairName.ifEmpty { Syncthing.shortId(id) }
                requests.addView(text("Scanned pairing code: add \"$name\" (${Syncthing.shortId(id)})?"))
                requests.addView(
                    buttons(
                        "Add device" to {
                            act {
                                it.acceptDevice(id, name)
                                pairDeviceId = ""
                                pairName = ""
                            }
                        },
                        "Dismiss" to {
                            pairDeviceId = ""
                            pairName = ""
                            refresh()
                        },
                    ),
                )
            }
            for (d in s.pendingDevices) {
                val name = d.name.ifEmpty { "A device" }
                requests.addView(text("$name (${Syncthing.shortId(d.id)}) wants to pair with this device."))
                requests.addView(
                    buttons(
                        "Accept" to { act { it.acceptDevice(d.id, d.name.ifEmpty { Syncthing.shortId(d.id) }) } },
                        "Ignore" to { act { it.dismissDevice(d.id) } },
                    ),
                )
            }
            for ((f, from) in s.pendingFolders) {
                val target = File(Syncthing.syncRoot(), safeName(f.label))
                requests.addView(text("$from shares \"${f.label}\". It will be saved in ${target.path}."))
                requests.addView(
                    buttons(
                        "Accept" to { acceptFolder(f, target) },
                        "Ignore" to { act { it.dismissFolder(f.id, f.offeredBy) } },
                    ),
                )
            }
        }
        val folderKey = s.folders.joinToString { it.label + it.summary }
        fill(folders, folderKey) {
            if (s.folders.isEmpty()) folders.addView(muted("No folders yet."))
            for (f in s.folders) {
                folders.addView(text(f.label).apply { setTypeface(typeface, Typeface.BOLD) })
                folders.addView(muted("${f.summary}\n${f.path}"))
            }
        }
        val deviceKey = s.devices.joinToString { it.id + it.name + it.connected + it.detail }
        fill(devices, deviceKey) {
            if (s.devices.isEmpty()) devices.addView(muted("Not paired with anything yet."))
            for (d in s.devices) {
                val suffix = if (d.detail.isNotEmpty()) " (${d.detail})" else ""
                devices.addView(text("${d.name}$suffix: ${if (d.connected) "connected" else "not connected"}"))
            }
        }
    }

    /** Scan the PC's one pairing QR: add the PC as a device and remember which folder to accept from it. */
    private fun scanPc() {
        if (!Syncthing.isEnabled(this)) {
            Toast.makeText(this, "Turn sync on first.", Toast.LENGTH_LONG).show()
            return
        }
        val options = GmsBarcodeScannerOptions.Builder().setBarcodeFormats(Barcode.FORMAT_QR_CODE).enableAutoZoom().build()
        runCatching {
            GmsBarcodeScanning.getClient(this, options).startScan()
                .addOnSuccessListener { applyPairing(it.rawValue) }
                .addOnFailureListener { Toast.makeText(this, "QR scanning isn't available on this tablet.", Toast.LENGTH_LONG).show() }
        }.onFailure { Toast.makeText(this, "QR scanning isn't available on this tablet.", Toast.LENGTH_LONG).show() }
    }

    private fun applyPairing(raw: String?) {
        when (val r = PairingHint.parse(raw)) {
            is PairingHint.Result.Bad -> Toast.makeText(this, r.reason, Toast.LENGTH_LONG).show()
            is PairingHint.Result.Ok -> {
                val hint = r.hint
                Syncthing.setPairedHint(this, hint.deviceId, hint.folderId)
                act { api ->
                    val known = (0 until api.devices().length()).map { api.devices().getJSONObject(it).getString("deviceID") }
                    if (hint.deviceId !in known) api.acceptDevice(hint.deviceId, hint.name)
                    runCatching { api.dismissDevice(hint.deviceId) }
                }
                Toast.makeText(this, "Paired with ${hint.name}. Accept this tablet on the PC.", Toast.LENGTH_LONG).show()
            }
        }
    }

    /** Folder the scanned PC offers: accept it without a tap, once all-files access is allowed. */
    private fun autoAcceptPairedFolder(s: Snapshot) {
        val (device, folderId) = Syncthing.pairedHint(this) ?: return
        val offer = s.pendingFolders.firstOrNull { it.first.offeredBy == device && it.first.id == folderId }?.first ?: return
        if (!Syncthing.hasAllFilesAccess(this) || autoAccepting == offer.id) return
        autoAccepting = offer.id
        acceptFolder(offer, File(Syncthing.syncRoot(), safeName(offer.label)))
    }

    private fun acceptFolder(folder: SyncthingApi.PendingFolder, target: File) {
        if (!Syncthing.hasAllFilesAccess(this)) {
            Toast.makeText(this, "Allow all files access first (under Permissions).", Toast.LENGTH_LONG).show()
            return
        }
        act {
            target.mkdirs()
            it.acceptFolder(folder.id, folder.label, target.absolutePath, folder.offeredBy)
        }
    }

    private fun act(action: (SyncthingApi) -> Unit) {
        worker.execute {
            val result = runCatching { action(Syncthing.api(this)) }
            main.post {
                result.onFailure { Toast.makeText(this, it.message ?: "That didn't work.", Toast.LENGTH_LONG).show() }
                refresh()
            }
        }
    }

    private fun copyId() {
        val id = (Syncthing.state.value as? EngineState.Running)?.deviceId ?: return
        val clipboard = getSystemService(CLIPBOARD_SERVICE) as ClipboardManager
        clipboard.setPrimaryClip(ClipData.newPlainText("Device ID", id))
        Toast.makeText(this, "Copied", Toast.LENGTH_SHORT).show()
    }

    /** Rebuilds [section] only when [key] changes, so the 2 s refresh doesn't flicker or eat taps. */
    private fun fill(section: LinearLayout, key: String, build: () -> Unit) {
        if (section.tag == key) return
        section.tag = key
        section.removeAllViews()
        build()
    }

    private fun safeName(label: String) =
        label.replace(Regex("""[\\/:*?"<>|]"""), "_").trim().trim('.').ifEmpty { "Folder" }

    private fun dp(v: Int) = (v * resources.displayMetrics.density).roundToInt()

    private fun section() = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }

    private fun text(s: String, size: Float = 15f) = TextView(this).apply {
        text = s
        textSize = size
        setPadding(0, dp(4), 0, dp(4))
    }

    private fun muted(s: String) = text(s, 14f).apply { alpha = 0.7f }

    private fun heading(s: String, size: Float = 17f) = text(s, size).apply {
        setTypeface(typeface, Typeface.BOLD)
        setPadding(0, dp(20), 0, dp(4))
    }

    private fun button(label: String, onClick: () -> Unit) = Button(this).apply {
        text = label
        isAllCaps = false
        setOnClickListener { onClick() }
    }

    private fun buttons(vararg actions: Pair<String, () -> Unit>): View = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        for ((label, onClick) in actions) addView(button(label, onClick))
    }
}
