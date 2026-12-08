package com.rohanw.kulasatchel.ui

import android.provider.Settings
import androidx.compose.animation.core.FiniteAnimationSpec
import androidx.compose.animation.core.tween
import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.IntOffset

/** System animator duration scale; 0 means the user wants reduced motion. */
@Composable
fun animatorScale(): Float = Settings.Global.getFloat(
    LocalContext.current.contentResolver,
    Settings.Global.ANIMATOR_DURATION_SCALE,
    1f,
)

@Composable
fun motionDurationMs(normal: Int = 220): Int {
    val scale = animatorScale()
    return if (scale == 0f) 0 else normal
}

@Composable
fun <T> satchelTween(durationMs: Int = 220): FiniteAnimationSpec<T> =
    tween(durationMillis = motionDurationMs(durationMs))

@Composable
fun satchelOffsetTween(durationMs: Int = 220): FiniteAnimationSpec<IntOffset> =
    tween(durationMillis = motionDurationMs(durationMs))
