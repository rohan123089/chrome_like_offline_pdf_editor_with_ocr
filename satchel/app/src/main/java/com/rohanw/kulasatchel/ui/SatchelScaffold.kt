package com.rohanw.kulasatchel.ui

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.ContentTransform
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.CheckBox
import androidx.compose.material.icons.outlined.FolderOpen
import androidx.compose.material.icons.outlined.Inbox
import androidx.compose.material.icons.outlined.MenuBook
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.StickyNote2
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.VerticalDivider
import androidx.compose.material3.windowsizeclass.WindowSizeClass
import androidx.compose.material3.windowsizeclass.WindowWidthSizeClass
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import com.rohanw.kulasatchel.SatchelTab
import com.rohanw.kulasatchel.SatchelViewModel
import com.rohanw.kulasatchel.bubble.CaptureBubbleService
import com.rohanw.kulasatchel.capture.LiveCapture
import com.rohanw.kulasatchel.ui.theme.Paper

/** Where CI publishes the signed APK (same page the first install came from). */
private const val RELEASE_PAGE =
    "https://github.com/rohan123089/chrome_like_offline_pdf_editor_with_ocr/releases/tag/satchel-latest"

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SatchelScaffold(vm: SatchelViewModel, windowSize: WindowSizeClass) {
    val snack = remember { SnackbarHostState() }
    LaunchedEffect(vm.message) {
        val m = vm.message ?: return@LaunchedEffect
        val canUndo = vm.takeUndoOffer()
        val result = snack.showSnackbar(
            m,
            actionLabel = if (canUndo) "Undo" else null,
            duration = if (canUndo) SnackbarDuration.Long else SnackbarDuration.Short,
        )
        vm.message = null
        if (canUndo && result == SnackbarResult.ActionPerformed) vm.undoLastInbox()
    }
    LaunchedEffect(vm.vault.hasVault()) { if (vm.vault.hasVault()) vm.refresh() }

    val pickVault = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri ->
        if (uri != null) vm.onVaultPicked(uri)
    }

    val ctx = LocalContext.current
    val plusPickUri = remember { mutableStateOf<Uri?>(null) }
    val plusPickMime = remember { mutableStateOf("") }
    val pendingCameraUri = remember { mutableStateOf<Uri?>(null) }

    val pickPhoto = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri != null) {
            plusPickUri.value = uri
            plusPickMime.value = "image/*"
        }
    }
    val pickVoice = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri != null) {
            plusPickUri.value = uri
            plusPickMime.value = "audio/*"
        }
    }
    val pickFile = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri != null) {
            plusPickUri.value = uri
            plusPickMime.value = "*/*"
        }
    }
    val takePicture = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { ok ->
        val uri = pendingCameraUri.value
        if (ok && uri != null) {
            plusPickUri.value = uri
            plusPickMime.value = "image/jpeg"
            vm.plusKind = "photo"
        }
        pendingCameraUri.value = null
    }
    val requestCamera = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) {
            val uri = LiveCapture.photoUri(ctx)
            pendingCameraUri.value = uri
            takePicture.launch(uri)
        } else {
            vm.message = "Camera permission needed"
        }
    }
    val pendingMicAction = remember { mutableStateOf<(() -> Unit)?>(null) }
    val requestMic = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        val action = pendingMicAction.value
        pendingMicAction.value = null
        if (granted) action?.invoke()
        else vm.message = "Mic permission needed to record"
    }
    val pickCardAttach = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri != null) {
            val mime = ctx.contentResolver.getType(uri).orEmpty().ifBlank { "*/*" }
            vm.attachToCard(uri, mime)
        }
    }

    val pendingCardCameraUri = remember { mutableStateOf<Uri?>(null) }
    val takeCardPicture = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { ok ->
        val uri = pendingCardCameraUri.value
        pendingCardCameraUri.value = null
        if (ok && uri != null) vm.attachToCard(uri, "image/jpeg")
    }
    val requestCardCamera = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) {
            val uri = LiveCapture.photoUri(ctx)
            pendingCardCameraUri.value = uri
            takeCardPicture.launch(uri)
        } else {
            vm.message = "Camera permission needed"
        }
    }
    fun launchCardCamera() {
        if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            val uri = LiveCapture.photoUri(ctx)
            pendingCardCameraUri.value = uri
            takeCardPicture.launch(uri)
        } else {
            requestCardCamera.launch(Manifest.permission.CAMERA)
        }
    }
    fun ensureMic(then: () -> Unit) {
        if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
            then()
        } else {
            pendingMicAction.value = then
            requestMic.launch(Manifest.permission.RECORD_AUDIO)
        }
    }

    fun launchCamera() {
        when {
            ContextCompat.checkSelfPermission(ctx, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED -> {
                val uri = LiveCapture.photoUri(ctx)
                pendingCameraUri.value = uri
                takePicture.launch(uri)
            }
            else -> requestCamera.launch(Manifest.permission.CAMERA)
        }
    }

    val voiceHold = remember { VoiceHold(ctx, vm) }
    androidx.compose.runtime.DisposableEffect(Unit) { onDispose { voiceHold.dispose() } }
    val needMicForHold = {
        ensureMic { vm.message = "Mic allowed. Press and hold + to record" }
    }
    val compact = windowSize.widthSizeClass == WindowWidthSizeClass.Compact
    // Setup / live replace the home screen; card + reader slide OVER it so the Keep wall
    // (scroll, filters) stays composed underneath and nothing flashes on open/close.
    val baseLayer = when {
        vm.setupOpen -> "setup"
        vm.liveSession != null -> "live"
        else -> "home"
    }
    val overlay = when {
        baseLayer != "home" -> "none"
        vm.reader != null -> "reader"
        vm.cardSession != null -> "card"
        else -> "none"
    }
    val layerMs = motionDurationMs(240)
    val overlayMs = motionDurationMs(260)

    Box(Modifier.fillMaxSize().background(Paper.colors.background)) {
        AnimatedContent(
            targetState = baseLayer,
            transitionSpec = {
                fadeIn(animationSpec = androidx.compose.animation.core.tween(layerMs)) togetherWith
                    fadeOut(animationSpec = androidx.compose.animation.core.tween(layerMs))
            },
            label = "satchel-layer",
        ) { which ->
            when (which) {
                "setup" -> SetupScreen(vm, snack, onPickVault = { pickVault.launch(null) })
                "live" -> LiveHostScreen(vm)
                else -> {
                    Scaffold(
                        snackbarHost = { SnackbarHost(snack) },
                        containerColor = Paper.colors.background,
                        bottomBar = { if (compact) BottomBar(vm, voiceHold, needMicForHold) },
                    ) { padding ->
                        Column(
                            Modifier
                                .padding(padding)
                                .fillMaxSize()
                                .navigationBarsPadding(),
                        ) {
                            SlimChrome(
                                vm = vm,
                                onSettings = { vm.settingsOpen = true },
                            )
                            if (!vm.vault.hasVault()) {
                                EmptyVault(onPick = { pickVault.launch(null) })
                            } else if (compact) {
                                Box(Modifier.weight(1f).fillMaxWidth()) { TabBody(vm) }
                            } else {
                                Row(Modifier.weight(1f).fillMaxWidth()) {
                                    SideRail(vm, voiceHold, needMicForHold, Modifier.width(88.dp).fillMaxHeight())
                                    VerticalDivider(color = Paper.colors.line)
                                    Box(Modifier.weight(1f).fillMaxHeight()) {
                                        when (vm.tab) {
                                            SatchelTab.Keep, SatchelTab.Todo -> {
                                                Row(Modifier.fillMaxSize()) {
                                                    Box(Modifier.weight(1f)) { KeepWall(vm) }
                                                    VerticalDivider(color = Paper.colors.line)
                                                    Box(Modifier.weight(1f)) { TodoScreen(vm) }
                                                }
                                            }
                                            else -> TabBody(vm)
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        AnimatedContent(
            targetState = overlay,
            transitionSpec = {
                val slide = androidx.compose.animation.core.tween<androidx.compose.ui.unit.IntOffset>(overlayMs)
                val fade = androidx.compose.animation.core.tween<Float>(overlayMs)
                if (targetState != "none") {
                    // Opening: new screen rises in over the (untouched) home screen.
                    ContentTransform(
                        targetContentEnter = slideInVertically(slide) { it / 6 } + fadeIn(fade),
                        initialContentExit = ExitTransition.None,
                        targetContentZIndex = 1f,
                        sizeTransform = null,
                    )
                } else {
                    // Closing: the card sinks away; home is already fully drawn beneath it.
                    ContentTransform(
                        targetContentEnter = EnterTransition.None,
                        initialContentExit = slideOutVertically(slide) { it / 6 } + fadeOut(fade),
                        targetContentZIndex = 0f,
                        sizeTransform = null,
                    )
                }
            },
            label = "satchel-overlay",
        ) { which ->
            when (which) {
                "reader" -> Box(Modifier.fillMaxSize().swallowTouches()) { ReaderScreen(vm) }
                "card" -> Box(Modifier.fillMaxSize().swallowTouches()) {
                    CardScreen(
                        vm,
                        onPickAttachment = { pickCardAttach.launch("*/*") },
                        onTakePhoto = { launchCardCamera() },
                        onEnsureMic = { then -> ensureMic(then) },
                    )
                }
                else -> Box(Modifier)
            }
        }
        HoldRecordOverlay(
            voiceHold,
            Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(bottom = 96.dp),
        )
    }

    if (vm.plusOpen) {
        PlusSheet(
            vm = vm,
            onPickPhoto = { pickPhoto.launch("image/*") },
            onTakePhoto = { launchCamera() },
            onPickVoice = { pickVoice.launch("audio/*") },
            onPickFile = { pickFile.launch("*/*") },
            pickedUri = plusPickUri.value,
            pickedMime = plusPickMime.value,
            onClearPick = {
                plusPickUri.value = null
                plusPickMime.value = ""
            },
            onLiveAudio = { uri ->
                plusPickUri.value = uri
                plusPickMime.value = "audio/mp4"
                vm.plusKind = "voice"
            },
            onEnsureMic = { then ->
                if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                    then()
                } else {
                    pendingMicAction.value = then
                    requestMic.launch(Manifest.permission.RECORD_AUDIO)
                }
            },
        )
    }
    vm.shareDraft?.let { draft -> ShareSheet(vm, draft) }
    if (vm.settingsOpen) SettingsDialog(vm) { vm.settingsOpen = false }
    if (vm.backupOpen) BackupSheet(vm) { vm.backupOpen = false }
    if (vm.storageOpen) StorageSheet(vm) { vm.storageOpen = false }
    if (vm.livePairOpen) LivePairSheet(vm) { vm.livePairOpen = false }
    if (vm.pairPasteOpen) PairPasteSheet(vm) { vm.pairPasteOpen = false }
    if (vm.accountStep != null) AccountSheet(vm)
    if (vm.conflictsOpen) ConflictsSheet(vm) { vm.conflictsOpen = false }
}

@Composable
private fun SlimChrome(
    vm: SatchelViewModel,
    onSettings: () -> Unit,
) {
    // Keep owns its chrome (take-a-note / search). Other tabs get a real title row.
    val title = when {
        !vm.vault.hasVault() -> "Kula Satchel"
        vm.tab == SatchelTab.Keep -> null
        vm.tab == SatchelTab.Todo -> "To-do"
        vm.tab == SatchelTab.Inbox -> "Inbox"
        vm.tab == SatchelTab.Read -> "Read"
        else -> "Kula Satchel"
    }
    if (title == null) return
    Row(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 8.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f).padding(start = 8.dp)) {
            Text(title, style = MaterialTheme.typography.titleMedium, color = Paper.colors.ink)
            if (!vm.vault.hasVault()) {
                Text("Pick your vault folder", style = MaterialTheme.typography.bodySmall, color = Paper.colors.muted)
            }
        }
        IconButton(onClick = onSettings, modifier = Modifier.size(48.dp).semantics { contentDescription = "Settings" }) {
            Icon(Icons.Outlined.Settings, contentDescription = "Settings", tint = Paper.colors.ink)
        }
    }
}

@Composable
private fun EmptyVault(onPick: () -> Unit) {
    Column(
        Modifier.fillMaxSize().padding(32.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text("Choose the vault folder", style = MaterialTheme.typography.titleMedium)
        Spacer(Modifier.height(8.dp))
        Text(
            "Same Organized folder Syncthing already syncs. Satchel only reads and writes files there.",
            style = MaterialTheme.typography.bodyMedium,
            color = Paper.colors.muted,
        )
        Spacer(Modifier.height(20.dp))
        Button(onClick = onPick) { Text("Pick folder") }
    }
}

@Composable
private fun TabBody(vm: SatchelViewModel) {
    val tabMs = motionDurationMs(200)
    AnimatedContent(
        targetState = vm.tab,
        transitionSpec = {
            val enter = fadeIn(animationSpec = androidx.compose.animation.core.tween(tabMs)) +
                slideInHorizontally(animationSpec = androidx.compose.animation.core.tween(tabMs)) { it / 24 }
            val exit = fadeOut(animationSpec = androidx.compose.animation.core.tween(tabMs)) +
                slideOutHorizontally(animationSpec = androidx.compose.animation.core.tween(tabMs)) { -it / 24 }
            enter togetherWith exit
        },
        label = "satchel-tab",
        modifier = Modifier.fillMaxSize(),
    ) { tab ->
        when (tab) {
            SatchelTab.Keep -> KeepWall(vm)
            SatchelTab.Todo -> TodoScreen(vm)
            SatchelTab.Inbox -> InboxScreen(vm)
            SatchelTab.Read -> ReadScreen(vm)
        }
    }
}

/** Mockup board chrome: ~84dp bar, raised 56dp + with 18dp corners. */
@Composable
private fun BottomBar(vm: SatchelViewModel, hold: VoiceHold, onNeedMic: () -> Unit) {
    Box(
        Modifier
            .fillMaxWidth()
            .background(Paper.colors.surface)
            .border(1.dp, Paper.colors.line)
            .navigationBarsPadding()
            .height(84.dp),
    ) {
        Row(
            Modifier
                .fillMaxSize()
                .padding(horizontal = 6.dp)
                .padding(bottom = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceEvenly,
        ) {
            NavItem("Keep", Icons.Outlined.StickyNote2, vm.tab == SatchelTab.Keep) { vm.tab = SatchelTab.Keep }
            NavItem("To-do", Icons.Outlined.CheckBox, vm.tab == SatchelTab.Todo) { vm.tab = SatchelTab.Todo }
            Box(Modifier.width(76.dp), contentAlignment = Alignment.Center) {
                HoldPlusButton(hold, 56, onTap = { vm.plusOpen = true }, onNeedMic = onNeedMic)
            }
            NavItem("Inbox", Icons.Outlined.Inbox, vm.tab == SatchelTab.Inbox) { vm.tab = SatchelTab.Inbox }
            NavItem("Read", Icons.Outlined.MenuBook, vm.tab == SatchelTab.Read) { vm.tab = SatchelTab.Read }
        }
    }
}

@Composable
private fun SideRail(vm: SatchelViewModel, hold: VoiceHold, onNeedMic: () -> Unit, modifier: Modifier) {
    Column(modifier.background(Paper.colors.surface).padding(8.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        RailItem("Keep", Icons.Outlined.StickyNote2, vm.tab == SatchelTab.Keep) { vm.tab = SatchelTab.Keep }
        RailItem("To-do", Icons.Outlined.CheckBox, vm.tab == SatchelTab.Todo) { vm.tab = SatchelTab.Todo }
        Spacer(Modifier.height(8.dp))
        HoldPlusButton(hold, 48, onTap = { vm.plusOpen = true }, onNeedMic = onNeedMic)
        Spacer(Modifier.height(8.dp))
        RailItem("Inbox", Icons.Outlined.Inbox, vm.tab == SatchelTab.Inbox) { vm.tab = SatchelTab.Inbox }
        RailItem("Read", Icons.Outlined.MenuBook, vm.tab == SatchelTab.Read) { vm.tab = SatchelTab.Read }
    }
}

@Composable
private fun NavItem(label: String, icon: ImageVector, selected: Boolean, onClick: () -> Unit) {
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val tint = when {
        selected -> Paper.colors.ink
        pressed -> Paper.colors.ink.copy(alpha = 0.9f)
        else -> Paper.colors.ink.copy(alpha = 0.65f)
    }
    Column(
        Modifier
            .clip(RoundedCornerShape(12.dp))
            .clickable(interactionSource = interaction, indication = null, onClick = onClick)
            .padding(horizontal = 6.dp, vertical = 4.dp)
            .semantics { contentDescription = label },
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Box(
            Modifier
                .clip(RoundedCornerShape(14.dp))
                .background(if (selected) Paper.colors.ink.copy(alpha = 0.08f) else androidx.compose.ui.graphics.Color.Transparent)
                .padding(horizontal = 14.dp, vertical = 6.dp),
            contentAlignment = Alignment.Center,
        ) {
            Icon(icon, label, tint = tint, modifier = Modifier.size(24.dp))
        }
        Text(label, style = MaterialTheme.typography.labelMedium, color = tint)
        Box(
            Modifier
                .width(18.dp)
                .height(3.dp)
                .clip(RoundedCornerShape(2.dp))
                .background(if (selected) Paper.colors.accent else androidx.compose.ui.graphics.Color.Transparent),
        )
    }
}

@Composable
private fun RailItem(label: String, icon: ImageVector, selected: Boolean, onClick: () -> Unit) {
    Column(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(if (selected) Paper.colors.ink.copy(alpha = 0.08f) else androidx.compose.ui.graphics.Color.Transparent)
            .then(if (selected) Modifier.border(1.dp, Paper.colors.line, RoundedCornerShape(12.dp)) else Modifier)
            .clickable(onClick = onClick)
            .padding(10.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Icon(icon, label, tint = if (selected) Paper.colors.ink else Paper.colors.muted)
        Text(label, style = MaterialTheme.typography.labelMedium, color = Paper.colors.ink)
    }
}

@Composable
private fun SettingsDialog(vm: SatchelViewModel, onClose: () -> Unit) {
    val tag = remember { androidx.compose.runtime.mutableStateOf(vm.vault.deviceTag) }
    val bubble = remember { androidx.compose.runtime.mutableStateOf(vm.bubblePrefs.enabled) }
    val ctx = LocalContext.current
    AlertDialog(
        onDismissRequest = onClose,
        shape = RoundedCornerShape(24.dp),
        containerColor = Paper.colors.surface,
        title = { Text("Settings") },
        text = {
            Column(
                Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Text("This phone’s short name", style = MaterialTheme.typography.labelLarge)
                Text(
                    "Put in each Inbox filename so two phones never overwrite each other. Example: phone, pixel, tablet.",
                    style = MaterialTheme.typography.bodySmall,
                    color = Paper.colors.muted,
                )
                OutlinedTextField(value = tag.value, onValueChange = { tag.value = it }, singleLine = true)
                HorizontalDivider(color = Paper.colors.line)
                TextButton(onClick = {
                    onClose()
                    vm.openSetup()
                }) {
                    Icon(Icons.Outlined.FolderOpen, null, tint = Paper.colors.ink, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(8.dp))
                    Text("Vault folder / run setup")
                }
                HorizontalDivider(color = Paper.colors.line)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text("Clipboard bubble", style = MaterialTheme.typography.labelLarge)
                        Text(
                            "Floating orb over other apps — tap for recent clips. Needs draw-over-apps. Off by default.",
                            style = MaterialTheme.typography.bodySmall,
                            color = Paper.colors.muted,
                        )
                    }
                    Switch(
                        checked = bubble.value,
                        onCheckedChange = { on ->
                            if (on) {
                                if (!Settings.canDrawOverlays(ctx)) {
                                    val intent = Intent(
                                        Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                                        Uri.parse("package:${ctx.packageName}"),
                                    )
                                    runCatching { ctx.startActivity(intent) }
                                    vm.message = "Allow draw over other apps, then turn the bubble on again"
                                    return@Switch
                                }
                                if (Build.VERSION.SDK_INT >= 33) {
                                    // Notification permission when FGS starts.
                                }
                                vm.bubblePrefs.enabled = true
                                bubble.value = true
                                CaptureBubbleService.start(ctx)
                            } else {
                                vm.bubblePrefs.enabled = false
                                bubble.value = false
                                CaptureBubbleService.stop(ctx)
                            }
                        },
                    )
                }
                HorizontalDivider(color = Paper.colors.line)
                val aiKey = remember { androidx.compose.runtime.mutableStateOf(vm.ai.apiKey) }
                Text("AI key (free)", style = MaterialTheme.typography.labelLarge)
                Text(
                    "Pulls the recipe, places or a summary out of saved YouTube / Instagram / TikTok / X links. Free: get a Gemini key at aistudio.google.com/apikey (no card). A Claude key (sk-ant-…) also works but is paid. Stays on this phone; Google’s free tier may use what you send to improve its products.",
                    style = MaterialTheme.typography.bodySmall,
                    color = Paper.colors.muted,
                )
                OutlinedTextField(
                    value = aiKey.value,
                    onValueChange = { aiKey.value = it; vm.ai.apiKey = it },
                    singleLine = true,
                    placeholder = { Text("Gemini or Claude key") },
                    visualTransformation = androidx.compose.ui.text.input.PasswordVisualTransformation(),
                )
                HorizontalDivider(color = Paper.colors.line)
                TextButton(onClick = {
                    runCatching {
                        ctx.startActivity(Intent(Settings.ACTION_INPUT_METHOD_SETTINGS))
                    }
                    vm.message =
                        "Turn on Satchel clipboard keyboard and set it as default — needed so copies from Chrome and Photos are saved."
                }) { Text("Clipboard keyboard (system settings)") }
                HorizontalDivider(color = Paper.colors.line)
                val scanQr = rememberPairScanner(vm)
                TextButton(onClick = scanQr) { Text("Scan QR from laptop") }
                TextButton(onClick = { vm.openSetup() }) { Text("Run setup again") }
                HorizontalDivider(color = Paper.colors.line)
                val version = remember {
                    runCatching { ctx.packageManager.getPackageInfo(ctx.packageName, 0).versionName }.getOrNull().orEmpty()
                }
                Text("Version $version", style = MaterialTheme.typography.labelLarge)
                Text(
                    "Updating keeps everything: install the new file over this app, never uninstall first.",
                    style = MaterialTheme.typography.bodySmall,
                    color = Paper.colors.muted,
                )
                TextButton(onClick = {
                    runCatching {
                        ctx.startActivity(
                            Intent(Intent.ACTION_VIEW, Uri.parse(RELEASE_PAGE)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                        )
                    }
                }) { Text("Get the latest version") }
                TextButton(onClick = {
                    onClose()
                    vm.backupOpen = true
                }) { Text("Keep this phone safe") }
                TextButton(onClick = {
                    onClose()
                    vm.storageOpen = true
                }) { Text("On this phone") }
                TextButton(onClick = {
                    onClose()
                    vm.openSync()
                }) { Text("Sync & devices (built-in Syncthing)") }
                if (vm.conflicts.isNotEmpty()) {
                    TextButton(onClick = {
                        onClose()
                        vm.conflictsOpen = true
                    }) { Text("Review ${vm.conflicts.size} sync conflict${if (vm.conflicts.size == 1) "" else "s"}") }
                }
                TextButton(onClick = {
                    onClose()
                    vm.livePairOpen = true
                }) {
                    Text(if (vm.live.isPaired) "Live editing (paired)" else "Pair for live editing")
                }
            }
        },
        confirmButton = {
            TextButton(onClick = {
                vm.vault.deviceTag = tag.value
                onClose()
            }) { Text("Save") }
        },
        dismissButton = { TextButton(onClick = onClose) { Text("Close") } },
    )
}

/** Stops taps on an overlay screen from falling through to the home screen beneath it. */
@Composable
private fun Modifier.swallowTouches(): Modifier =
    clickable(
        interactionSource = remember { MutableInteractionSource() },
        indication = null,
        onClick = {},
    )
