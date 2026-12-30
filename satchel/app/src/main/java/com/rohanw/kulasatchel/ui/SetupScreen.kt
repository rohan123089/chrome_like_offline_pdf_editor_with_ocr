package com.rohanw.kulasatchel.ui

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.DocumentsContract
import android.provider.Settings
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import com.rohanw.kulasatchel.ui.theme.SheetShape
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import com.rohanw.kulasatchel.SatchelViewModel
import com.rohanw.kulasatchel.ui.theme.Paper
import com.rohanw.kulasatchel.ui.theme.PlexMono
import com.rohanw.kulasatchel.vault.CaptureFormat

private const val STEPS = 3
private val ButtonShape = RoundedCornerShape(8.dp)

/**
 * First-run setup, three steps: name this phone, pick the vault, optional extras.
 * Only the vault folder is required. Everything else can be done later from Settings.
 * Motion: transform + opacity only (plan "Motion signature"); reduced motion falls back to a fade.
 */
@Composable
fun SetupScreen(vm: SatchelViewModel, snack: SnackbarHostState, onPickVault: () -> Unit) {
    var step by rememberSaveable { mutableIntStateOf(0) }
    var forward by remember { mutableStateOf(true) }
    val hasVault = remember(vm.vaultTick) { vm.vault.hasVault() }
    val anyPaired = remember(vm.pairTick, vm.backupOpen, vm.livePairOpen) { vm.cloud.isPaired || vm.live.isPaired }

    fun go(to: Int) {
        forward = to > step
        step = to
    }

    BackHandler(enabled = step > 0) { go(step - 1) }

    val ctx = LocalContext.current
    val reduceMotion = remember {
        Settings.Global.getFloat(ctx.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
    }

    Box(
        Modifier
            .fillMaxSize()
            .background(Paper.colors.background)
            .statusBarsPadding()
            .navigationBarsPadding(),
        contentAlignment = Alignment.TopCenter,
    ) {
        Column(
            Modifier
                .widthIn(max = 520.dp)
                .fillMaxSize()
                .padding(horizontal = 24.dp),
        ) {
            Spacer(Modifier.height(20.dp))
            Text(
                "KULA SATCHEL · SETUP",
                style = MaterialTheme.typography.labelMedium,
                color = Paper.colors.muted,
            )
            Spacer(Modifier.height(10.dp))
            StepRule(step)
            Spacer(Modifier.height(6.dp))
            Text(
                "Step ${step + 1} of $STEPS",
                style = MaterialTheme.typography.labelMedium,
                color = Paper.colors.muted,
            )
            Spacer(Modifier.height(20.dp))

            AnimatedContent(
                targetState = step,
                modifier = Modifier.weight(1f).fillMaxWidth(),
                transitionSpec = {
                    if (reduceMotion) {
                        fadeIn(tween(200)) togetherWith fadeOut(tween(120))
                    } else {
                        val dir = if (forward) 1 else -1
                        (slideInHorizontally(tween(280)) { dir * (it / 10) } + fadeIn(tween(200))) togetherWith
                            (slideOutHorizontally(tween(200)) { -dir * (it / 10) } + fadeOut(tween(120)))
                    }
                },
                label = "setup-step",
            ) { s ->
                Column(
                    Modifier
                        .fillMaxSize()
                        .verticalScroll(rememberScrollState()),
                ) {
                    when (s) {
                        0 -> NameStep(vm)
                        1 -> VaultStep(vm, onPickVault)
                        else -> ExtrasStep(vm)
                    }
                    Spacer(Modifier.height(16.dp))
                }
            }

            HorizontalDivider(color = Paper.colors.line)
            Row(
                Modifier
                    .fillMaxWidth()
                    .padding(vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (step > 0) {
                    TextButton(
                        onClick = { go(step - 1) },
                        modifier = Modifier.heightIn(min = 48.dp),
                    ) { Text("Back", color = Paper.colors.ink) }
                }
                Spacer(Modifier.weight(1f))
                val last = step == STEPS - 1
                Button(
                    onClick = {
                        when (step) {
                            0 -> {
                                // Name is saved by NameStep as it is typed; just move on.
                                go(1)
                            }
                            1 -> go(2)
                            else -> vm.finishSetup()
                        }
                    },
                    enabled = step != 1 || hasVault,
                    shape = ButtonShape,
                    colors = ButtonDefaults.buttonColors(
                        containerColor = Paper.colors.accent,
                        contentColor = androidx.compose.ui.graphics.Color.White,
                        disabledContainerColor = Paper.colors.line,
                        disabledContentColor = Paper.colors.muted,
                    ),
                    modifier = Modifier.heightIn(min = 48.dp),
                ) { Text(if (!last) "Next" else if (anyPaired) "Open Satchel" else "Skip and open Satchel") }
            }
        }
        SnackbarHost(
            snack,
            modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = 80.dp),
        )
    }
}

/** Three hairline segments; the active ones fill left to right with a scaleX (transform only). */
@Composable
private fun StepRule(step: Int) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        for (i in 0 until STEPS) {
            val fill by animateFloatAsState(
                targetValue = if (i <= step) 1f else 0f,
                animationSpec = tween(280),
                label = "step-fill-$i",
            )
            Box(
                Modifier
                    .weight(1f)
                    .height(2.dp)
                    .background(Paper.colors.line),
            ) {
                Box(
                    Modifier
                        .fillMaxSize()
                        .graphicsLayer {
                            scaleX = fill
                            transformOrigin = TransformOrigin(0f, 0.5f)
                        }
                        .background(Paper.colors.accent),
                )
            }
        }
    }
}

@Composable
private fun StepTitle(text: String) {
    Text(
        text,
        style = MaterialTheme.typography.titleLarge,
        color = Paper.colors.ink,
        modifier = Modifier.semantics { heading() },
    )
}

@Composable
private fun StepBody(text: String) {
    Text(
        text,
        style = MaterialTheme.typography.bodyLarge,
        color = Paper.colors.muted,
        modifier = Modifier.padding(top = 8.dp),
    )
}

// ---- Step 1: name this phone ------------------------------------------------------------

@Composable
private fun NameStep(vm: SatchelViewModel) {
    var tag by remember { mutableStateOf(vm.vault.deviceTag) }
    val suggestion = remember {
        CaptureFormat.sanitizeDeviceTag(Build.MODEL.orEmpty()).takeIf { it.isNotBlank() && it != "phone" }
    }

    StepTitle("Name this phone")
    StepBody(
        "Satchel puts this short name in every Inbox file it creates, so your phone, " +
            "tablet and laptop never overwrite each other.",
    )
    Spacer(Modifier.height(20.dp))
    OutlinedTextField(
        value = tag,
        onValueChange = {
            tag = it
            vm.vault.deviceTag = it
        },
        label = { Text("Short name") },
        singleLine = true,
        modifier = Modifier.fillMaxWidth(),
    )
    Spacer(Modifier.height(12.dp))
    val options = listOfNotNull("phone", "tablet", suggestion).distinct()
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        for (o in options) {
            val selected = CaptureFormat.sanitizeDeviceTag(tag) == o
            Text(
                o,
                style = MaterialTheme.typography.bodyMedium,
                fontFamily = PlexMono,
                color = if (selected) Paper.colors.ink else Paper.colors.muted,
                modifier = Modifier
                    .clip(RoundedCornerShape(8.dp))
                    .border(
                        if (selected) 2.dp else 1.dp,
                        if (selected) Paper.colors.accent else Paper.colors.line,
                        RoundedCornerShape(8.dp),
                    )
                    .clickable {
                        tag = o
                        vm.vault.deviceTag = o
                    }
                    .heightIn(min = 40.dp)
                    .padding(horizontal = 14.dp, vertical = 9.dp),
            )
        }
    }
    Spacer(Modifier.height(16.dp))
    Text(
        "Saved as “${CaptureFormat.sanitizeDeviceTag(tag)}”. Change it any time in Settings.",
        style = MaterialTheme.typography.bodySmall,
        color = Paper.colors.muted,
    )
}

// ---- Step 2: vault folder ---------------------------------------------------------------

@Composable
private fun VaultStep(vm: SatchelViewModel, onPickVault: () -> Unit) {
    val hasVault = remember(vm.vaultTick) { vm.vault.hasVault() }
    LaunchedEffect(hasVault) { if (hasVault) vm.checkVault() }

    StepTitle("Pick your vault")
    StepBody(
        "Choose the Organized vault folder on this device (synced by Satchel's built-in Syncthing, or another app). " +
            "Satchel only reads and writes plain files there.",
    )
    Spacer(Modifier.height(20.dp))

    if (!hasVault) {
        Button(
            onClick = onPickVault,
            shape = ButtonShape,
            colors = ButtonDefaults.buttonColors(
                containerColor = Paper.colors.accent,
                contentColor = androidx.compose.ui.graphics.Color.White,
            ),
            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
        ) { Text("Choose folder") }
        Spacer(Modifier.height(12.dp))
        Text(
            "Android will ask you to allow access to that one folder. Satchel does not need access to anything else.",
            style = MaterialTheme.typography.bodySmall,
            color = Paper.colors.muted,
        )
        return
    }

    Text("FOLDER", style = MaterialTheme.typography.labelMedium, color = Paper.colors.muted)
    Spacer(Modifier.height(4.dp))
    Text(
        folderLabel(vm.vault.treeUri),
        style = MaterialTheme.typography.bodyMedium,
        fontFamily = PlexMono,
        color = Paper.colors.ink,
    )
    Spacer(Modifier.height(16.dp))
    Text("WHAT SATCHEL FOUND", style = MaterialTheme.typography.labelMedium, color = Paper.colors.muted)
    HorizontalDivider(color = Paper.colors.line, modifier = Modifier.padding(top = 6.dp))

    val check = vm.vaultCheck
    if (check == null) {
        Text(
            "Looking…",
            style = MaterialTheme.typography.bodyMedium,
            color = Paper.colors.muted,
            modifier = Modifier.padding(vertical = 14.dp),
        )
    } else {
        FoundRow("Keep", check.keep, "cards")
        FoundRow("Todo", check.todo, "files")
        FoundRow("Inbox", check.inbox, "captures")
        FoundRow("Saved", check.saved, "pages")
        if (check.keep + check.todo + check.inbox + check.saved == 0) {
            Spacer(Modifier.height(12.dp))
            Text(
                "Nothing yet. If Syncthing has not finished on this phone, that is normal: " +
                    "Satchel creates these folders as you use it. If this is the wrong folder, choose again.",
                style = MaterialTheme.typography.bodySmall,
                color = Paper.colors.muted,
            )
        }
    }
    Spacer(Modifier.height(12.dp))
    OutlinedButton(
        onClick = onPickVault,
        shape = ButtonShape,
        modifier = Modifier.heightIn(min = 48.dp),
    ) { Text("Choose a different folder", color = Paper.colors.ink) }
}

@Composable
private fun FoundRow(name: String, count: Int, noun: String) {
    Column {
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = 44.dp)
                .padding(vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                name,
                style = MaterialTheme.typography.bodyMedium,
                fontFamily = PlexMono,
                color = Paper.colors.ink,
                modifier = Modifier.weight(1f),
            )
            Text(
                if (count == 0) "none yet" else "$count $noun",
                style = MaterialTheme.typography.bodyMedium,
                color = if (count == 0) Paper.colors.muted else Paper.colors.ink,
                textAlign = TextAlign.End,
            )
        }
        HorizontalDivider(color = Paper.colors.line)
    }
}

private fun folderLabel(uri: Uri?): String {
    if (uri == null) return ""
    return runCatching { DocumentsContract.getTreeDocumentId(uri) }.getOrNull()
        ?.replace(":", " / ")
        ?: uri.lastPathSegment.orEmpty()
}

// ---- Step 3: connect to the laptop (QR) + optional extras -------------------------------

@Composable
private fun ExtrasStep(vm: SatchelViewModel) {
    val ctx = LocalContext.current
    fun notificationsAllowed() =
        Build.VERSION.SDK_INT < 33 ||
            ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) ==
            PackageManager.PERMISSION_GRANTED

    var notifOk by remember { mutableStateOf(notificationsAllowed()) }
    val askNotif = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        notifOk = granted
        if (!granted) vm.message = "Reminders will not show until notifications are allowed"
    }
    // Pairing happens in sheets and from the scanner; re-read the state when either changes.
    val cloudPaired = remember(vm.pairTick, vm.backupOpen) { vm.cloud.isPaired }
    val livePaired = remember(vm.pairTick, vm.livePairOpen) { vm.live.isPaired }

    if (com.rohanw.kulasatchel.cloud.CloudflareSignIn.available) {
        StepTitle("Sign in")
        StepBody("Use the same Cloudflare account as Kula on your computer. Your notes then stay the same on both, even when the computer is off.")
        Spacer(Modifier.height(16.dp))
        CloudflareButton(vm, if (cloudPaired) "Sign in again" else "Sign in with Cloudflare")
        Spacer(Modifier.height(20.dp))
    }
    StepTitle(if (com.rohanw.kulasatchel.cloud.CloudflareSignIn.available) "Or scan a code" else "Connect to your laptop")
    StepBody(
        "On the laptop, open Kula → Settings → Sync & devices → “Pair a device” → " +
            "Show QR code. One scan sets up live editing, the online copy, and Satchel's built-in file sync.",
    )
    Spacer(Modifier.height(16.dp))
    val scanQr = rememberPairScanner(vm)
    Button(
        onClick = scanQr,
        shape = ButtonShape,
        colors = ButtonDefaults.buttonColors(
            containerColor = Paper.colors.accent,
            contentColor = androidx.compose.ui.graphics.Color.White,
        ),
        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
    ) { Text(if (cloudPaired || livePaired) "Scan again" else "Scan QR code") }
    TextButton(
        onClick = { vm.pairPasteOpen = true },
        modifier = Modifier.heightIn(min = 48.dp),
    ) { Text("Paste the code instead", color = Paper.colors.ink) }

    Spacer(Modifier.height(8.dp))
    HorizontalDivider(color = Paper.colors.line)
    val syncState by com.rohanw.pdfeditor.syncthing.Syncthing.state.collectAsState()
    val syncStatus = when (syncState) {
        is com.rohanw.pdfeditor.syncthing.EngineState.Running -> "Running"
        com.rohanw.pdfeditor.syncthing.EngineState.Starting -> "Starting"
        is com.rohanw.pdfeditor.syncthing.EngineState.Failed -> "Stopped"
        com.rohanw.pdfeditor.syncthing.EngineState.Stopped -> "Off"
    }
    StatusRow(
        title = "File sync (built-in Syncthing)",
        status = syncStatus,
        action = "Open",
        onAction = { vm.openSync() },
    )
    StatusRow(
        title = "Online copy",
        status = if (cloudPaired) "Paired" else "Not set up",
        action = if (cloudPaired) "Manage" else null,
        onAction = { vm.backupOpen = true },
    )
    StatusRow(
        title = "Live editing",
        status = if (livePaired) "Paired" else "Not paired",
        action = if (livePaired) "Manage" else null,
        onAction = { vm.livePairOpen = true },
    )

    Spacer(Modifier.height(20.dp))
    Text("ALSO OPTIONAL", style = MaterialTheme.typography.labelMedium, color = Paper.colors.muted)
    HorizontalDivider(color = Paper.colors.line, modifier = Modifier.padding(top = 6.dp))
    ExtraRow(
        title = "Reminders",
        detail = "Notifications for Keep card reminders.",
        status = if (notifOk) "Allowed" else "Not allowed",
        action = if (notifOk) null else "Allow",
        onAction = { askNotif.launch(Manifest.permission.POST_NOTIFICATIONS) },
    )
    ExtraRow(
        title = "Clipboard keyboard",
        detail = "With it, copies from any app go to your computer right away. Without it, they go the next time you open Satchel.",
        status = "In system settings",
        action = "Open",
        onAction = {
            runCatching { ctx.startActivity(Intent(Settings.ACTION_INPUT_METHOD_SETTINGS)) }
        },
    )
    val clipPrefs = remember { com.rohanw.kulasatchel.clipboard.ClipSyncPrefs(ctx.applicationContext) }
    var clipAuto by remember { mutableStateOf(clipPrefs.autoApply) }
    ExtraRow(
        title = "Auto-paste from your computer",
        detail = "Things you copy on your computer land on this phone's clipboard right away. Off keeps them in history only.",
        status = if (clipAuto) "On" else "Off",
        action = if (clipAuto) "Turn off" else "Turn on",
        onAction = {
            clipAuto = !clipAuto
            clipPrefs.autoApply = clipAuto
        },
    )
    Spacer(Modifier.height(14.dp))
    Text(
        "You can skip all of this. Everything here is also in Settings, and the floating capture bubble stays off until you turn it on there.",
        style = MaterialTheme.typography.bodySmall,
        color = Paper.colors.muted,
    )
}

@Composable
private fun StatusRow(title: String, status: String, action: String?, onAction: () -> Unit) {
    Column {
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = 52.dp)
                .padding(vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f)) {
                Text(title, style = MaterialTheme.typography.titleSmall, color = Paper.colors.ink)
                Text(
                    status.uppercase(),
                    style = MaterialTheme.typography.labelMedium,
                    color = Paper.colors.muted,
                )
            }
            if (action != null) {
                TextButton(onClick = onAction, modifier = Modifier.heightIn(min = 48.dp)) {
                    Text(action, color = Paper.colors.ink)
                }
            }
        }
        HorizontalDivider(color = Paper.colors.line)
    }
}

/** Fallback when scanning isn't possible: paste the text the laptop's "Copy pairing text" gives. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PairPasteSheet(vm: SatchelViewModel, onClose: () -> Unit) {
    var text by remember { mutableStateOf("") }
    ModalBottomSheet(shape = SheetShape, onDismissRequest = onClose, containerColor = Paper.colors.surface) {
        Column(
            Modifier
                .padding(20.dp)
                .verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Text("Paste the pairing code", style = MaterialTheme.typography.titleLarge, color = Paper.colors.ink)
            Text(
                "From the laptop: Settings → Sync & devices → Pair a device → Copy pairing text. " +
                    "The one-scan code, the online-copy code and the live-editing code all work here.",
                style = MaterialTheme.typography.bodyMedium,
                color = Paper.colors.muted,
            )
            OutlinedTextField(
                value = text,
                onValueChange = { text = it },
                label = { Text("Pairing text") },
                modifier = Modifier.fillMaxWidth(),
                minLines = 4,
            )
            Button(
                onClick = {
                    vm.pairFromScan(text)
                    onClose()
                },
                enabled = text.isNotBlank(),
                shape = ButtonShape,
                colors = ButtonDefaults.buttonColors(
                    containerColor = Paper.colors.accent,
                    contentColor = androidx.compose.ui.graphics.Color.White,
                ),
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
            ) { Text("Pair") }
            Spacer(Modifier.height(24.dp))
        }
    }
}

@Composable
private fun ExtraRow(
    title: String,
    detail: String,
    status: String,
    action: String?,
    onAction: () -> Unit,
) {
    Column {
        Row(
            Modifier
                .fillMaxWidth()
                .padding(vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f)) {
                Text(title, style = MaterialTheme.typography.titleSmall, color = Paper.colors.ink)
                Text(
                    detail,
                    style = MaterialTheme.typography.bodySmall,
                    color = Paper.colors.muted,
                    modifier = Modifier.padding(top = 2.dp),
                )
                Text(
                    status.uppercase(),
                    style = MaterialTheme.typography.labelMedium,
                    color = Paper.colors.muted,
                    modifier = Modifier.padding(top = 6.dp),
                )
            }
            if (action != null) {
                TextButton(onClick = onAction, modifier = Modifier.heightIn(min = 48.dp)) {
                    Text(action, color = Paper.colors.ink)
                }
            }
        }
        HorizontalDivider(color = Paper.colors.line)
    }
}
