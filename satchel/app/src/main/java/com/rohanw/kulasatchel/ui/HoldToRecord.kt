package com.rohanw.kulasatchel.ui

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.Mic
import androidx.compose.material.icons.outlined.Send
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import com.rohanw.kulasatchel.SatchelViewModel
import com.rohanw.kulasatchel.capture.LiveCapture
import com.rohanw.kulasatchel.ui.theme.Paper
import kotlin.math.roundToInt

enum class HoldPhase { Idle, Holding, Locked }

/** State + recorder for press-and-hold voice capture on the + button (messaging-app style). */
class VoiceHold(private val ctx: Context, private val vm: SatchelViewModel) {
    var phase by mutableStateOf(HoldPhase.Idle)
        private set
    var seconds by mutableIntStateOf(0)
    var cancelling by mutableStateOf(false)
    /** 0..1 progress of the upward swipe toward lock. */
    var lockProgress by mutableFloatStateOf(0f)
    private val recorder = LiveCapture.Recorder(ctx)
    private var startedAt = 0L

    fun elapsedSeconds(): Int = ((android.os.SystemClock.elapsedRealtime() - startedAt) / 1000).toInt()

    fun hasMic() = ContextCompat.checkSelfPermission(ctx, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

    fun begin(): Boolean {
        if (!recorder.start()) {
            vm.message = "Could not start the mic"
            return false
        }
        startedAt = android.os.SystemClock.elapsedRealtime()
        seconds = 0
        cancelling = false
        lockProgress = 0f
        phase = HoldPhase.Holding
        return true
    }

    fun lock() { if (phase == HoldPhase.Holding) phase = HoldPhase.Locked }

    /** Stop recording. [save] false (or a clip under a second) throws the audio away. */
    fun end(save: Boolean) {
        if (phase == HoldPhase.Idle) return
        val tooShort = elapsedSeconds() < 1
        val uri = recorder.stop()
        phase = HoldPhase.Idle
        cancelling = false
        lockProgress = 0f
        when {
            !save -> vm.message = "Recording cancelled"
            tooShort || uri == null -> vm.message = "Too short. Hold the + to record"
            else -> vm.saveVoiceHold(uri)
        }
    }

    fun dispose() { if (phase != HoldPhase.Idle) end(false) }
}

private val Recording = Color(0xFFD93025)

/** The + button: tap opens the sheet; press and hold records; left cancels; up locks. */
@Composable
fun HoldPlusButton(hold: VoiceHold, size: Int, onTap: () -> Unit, onNeedMic: () -> Unit, modifier: Modifier = Modifier) {
    val haptics = LocalHapticFeedback.current
    val density = LocalDensity.current
    val cancelPx = with(density) { 90.dp.toPx() }
    val lockPx = with(density) { 70.dp.toPx() }
    val tap by rememberUpdatedState(onTap)
    val needMic by rememberUpdatedState(onNeedMic)
    val live = hold.phase != HoldPhase.Idle
    Box(
        modifier
            .size(size.dp)
            .clip(RoundedCornerShape(18.dp))
            .background(if (live) Recording else Paper.colors.accent)
            .semantics { contentDescription = "Add. Press and hold to record a voice note" }
            .pointerInput(Unit) {
                awaitEachGesture {
                    val down = awaitFirstDown(requireUnconsumed = false)
                    val lp = viewConfiguration.longPressTimeoutMillis
                    var released = false
                    var moved = false
                    // Wait for a long press; a quick lift is a tap.
                    val timedOut = kotlinx.coroutines.withTimeoutOrNull(lp) {
                        while (true) {
                            val ev = awaitPointerEvent()
                            val c = ev.changes.firstOrNull { it.id == down.id }
                            if (c == null || !c.pressed) { released = true; break }
                            if ((c.position - down.position).getDistance() > viewConfiguration.touchSlop * 2) { moved = true; break }
                        }
                    } == null
                    if (!timedOut) {
                        if (released && !moved) tap()
                        return@awaitEachGesture
                    }
                    if (!hold.hasMic()) { needMic(); return@awaitEachGesture }
                    if (!hold.begin()) return@awaitEachGesture
                    haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                    while (true) {
                        val ev = awaitPointerEvent(PointerEventPass.Main)
                        val c = ev.changes.firstOrNull { it.id == down.id }
                        if (c == null || !c.pressed) { hold.end(save = !hold.cancelling); break }
                        c.consume()
                        val d = c.position - down.position
                        hold.lockProgress = (-d.y / lockPx).coerceIn(0f, 1f)
                        val wasCancelling = hold.cancelling
                        hold.cancelling = -d.x > cancelPx
                        if (hold.cancelling && !wasCancelling) haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                        if (hold.cancelling) { hold.end(save = false); break }
                        if (-d.y > lockPx && !hold.cancelling) {
                            hold.lock()
                            haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                            break
                        }
                    }
                    // Wait out the finger if we cancelled or locked, so the next press starts clean.
                    while (true) {
                        val ev = awaitPointerEvent(PointerEventPass.Main)
                        val c = ev.changes.firstOrNull { it.id == down.id } ?: break
                        if (!c.pressed) break
                        c.consume()
                    }
                }
            },
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            if (live) Icons.Outlined.Mic else Icons.Outlined.Add,
            contentDescription = null,
            tint = MaterialTheme.colorScheme.onPrimary,
            modifier = Modifier.size((size / 2).dp),
        )
    }
}

/** Recording bar shown above the bottom bar while recording: timer, slide-to-cancel hint, lock, or Cancel/Send once locked. */
@Composable
fun HoldRecordOverlay(hold: VoiceHold, modifier: Modifier = Modifier) {
    if (hold.phase == HoldPhase.Idle) return
    LaunchedEffect(hold.phase) {
        while (hold.phase != HoldPhase.Idle) {
            hold.seconds = hold.elapsedSeconds()
            if (hold.seconds >= 300) hold.end(save = true) // 5 minute cap
            kotlinx.coroutines.delay(250)
        }
    }
    val time = "%d:%02d".format(hold.seconds / 60, hold.seconds % 60)
    val locked = hold.phase == HoldPhase.Locked
    Surface(
        modifier.fillMaxWidth().padding(horizontal = 12.dp),
        shape = RoundedCornerShape(28.dp),
        color = Paper.colors.surface,
        shadowElevation = 6.dp,
    ) {
        Row(
            Modifier.padding(horizontal = 16.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Box(Modifier.size(10.dp).clip(CircleShape).background(if (hold.cancelling) Paper.colors.muted else Recording))
            Text(time, color = Paper.colors.ink, style = MaterialTheme.typography.titleMedium)
            if (locked) {
                Text("Recording locked", color = Paper.colors.muted, style = MaterialTheme.typography.bodySmall, modifier = Modifier.weight(1f))
                IconButton(onClick = { hold.end(save = false) }) {
                    Icon(Icons.Outlined.Delete, "Cancel recording", tint = Paper.colors.muted)
                }
                IconButton(
                    onClick = { hold.end(save = true) },
                    modifier = Modifier.clip(CircleShape).background(Paper.colors.accent),
                ) {
                    Icon(Icons.Outlined.Send, "Send voice note", tint = MaterialTheme.colorScheme.onPrimary)
                }
            } else {
                Text(
                    if (hold.cancelling) "Release to cancel" else "‹ Slide left to cancel",
                    color = if (hold.cancelling) Recording else Paper.colors.muted,
                    style = MaterialTheme.typography.bodySmall,
                    modifier = Modifier.weight(1f),
                )
                Box(
                    Modifier
                        .offset { IntOffset(0, (-hold.lockProgress * 8f).roundToInt()) }
                        .size(36.dp)
                        .clip(CircleShape)
                        .background(Paper.colors.ink.copy(alpha = 0.06f + 0.12f * hold.lockProgress)),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(Icons.Outlined.Lock, "Swipe up to lock", tint = Paper.colors.ink.copy(alpha = 0.5f + 0.5f * hold.lockProgress), modifier = Modifier.size(18.dp))
                }
            }
        }
    }
}
