package com.rohanw.pdfeditor.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.rohanw.pdfeditor.R

/**
 * The desktop app's design tokens (theme.css), so both apps look the same.
 * Names follow the CSS variables; keep the values in step with theme.css.
 */
@Immutable
data class DeskColors(
    val bg: Color,
    val surface: Color,
    val panel: Color,
    val workspace: Color,
    val neutral300: Color,
    val neutral400: Color,
    val text: Color,
    val muted: Color,
    val divider: Color,
    val accent: Color,
    val accent100: Color,
    val accent200: Color,
    val accent300: Color,
    val accent600: Color,
    val accent700: Color,
    val accent800: Color,
    val sage: Color,
    val sage100: Color,
    val sage300: Color,
    val sage600: Color,
    val danger: Color,
    val dark: Boolean,
)

val LightDesk = DeskColors(
    bg = Color(0xFFF5EAD8),
    surface = Color(0xFFEBDDC5),
    panel = Color(0xFFF9F4ED),
    workspace = Color(0xFFEEE7DB),
    neutral300 = Color(0xFFDCD3C4),
    neutral400 = Color(0xFFC0B6A5),
    text = Color(0xFF201E1D),
    muted = Color(0xFF82796A),
    divider = Color(0x29201E1D),
    accent = Color(0xFFC67139),
    accent100 = Color(0xFFFFF2EB),
    accent200 = Color(0xFFFFE1D0),
    accent300 = Color(0xFFFFC6A5),
    accent600 = Color(0xFFB2622D),
    accent700 = Color(0xFF8C491A),
    accent800 = Color(0xFF643312),
    sage = Color(0xFF7A8A5E),
    sage100 = Color(0xFFF0FAE1),
    sage300 = Color(0xFFCCDBB2),
    sage600 = Color(0xFF728157),
    danger = Color(0xFFB42318),
    dark = false,
)

val DarkDesk = LightDesk.copy(
    bg = Color(0xFF2E2B25),
    surface = Color(0xFF3A362F),
    panel = Color(0xFF3A362F),
    workspace = Color(0xFF474238),
    neutral300 = Color(0xFF645C50),
    text = Color(0xFFF5EAD8),
    muted = Color(0xFFC0B6A5),
    divider = Color(0x2EF5EAD8),
    // color-mix(accent 22%, bg): what the desktop uses for "current" fills in dark mode.
    accent100 = Color(0xFF503A29),
    accent200 = Color(0xFF643312),
    accent700 = Color(0xFFF6A06B),
    accent800 = Color(0xFFF5EAD8),
    sage100 = Color(0xFF3A362F),
    sage600 = Color(0xFFCCDBB2),
    dark = true,
)

val LocalDesk = staticCompositionLocalOf { LightDesk }

/** `Desk.colors.accent` etc. inside composables. */
object Desk {
    val colors: DeskColors
        @Composable @ReadOnlyComposable get() = LocalDesk.current
}

private fun figtree(weight: Int) =
    Font(R.font.figtree, FontWeight(weight), variationSettings = FontVariation.Settings(FontVariation.weight(weight)))

val Figtree = FontFamily(figtree(400), figtree(500), figtree(600), figtree(700))
val Caprasimo = FontFamily(Font(R.font.caprasimo, FontWeight.Normal))

private fun deskTypography(): Typography {
    val base = Typography()
    fun TextStyle.body(weight: FontWeight? = null) = copy(fontFamily = Figtree, fontWeight = weight ?: fontWeight)
    fun TextStyle.heading() = copy(fontFamily = Caprasimo, fontWeight = FontWeight.Normal, letterSpacing = (-0.2).sp)
    return Typography(
        displayLarge = base.displayLarge.heading(),
        displayMedium = base.displayMedium.heading(),
        displaySmall = base.displaySmall.heading(),
        headlineLarge = base.headlineLarge.heading(),
        headlineMedium = base.headlineMedium.heading(),
        headlineSmall = base.headlineSmall.heading(),
        titleLarge = base.titleLarge.heading(),
        titleMedium = base.titleMedium.body(FontWeight.SemiBold),
        titleSmall = base.titleSmall.body(FontWeight.SemiBold),
        bodyLarge = base.bodyLarge.body(),
        bodyMedium = base.bodyMedium.body(),
        bodySmall = base.bodySmall.body(),
        labelLarge = base.labelLarge.body(FontWeight.SemiBold),
        labelMedium = base.labelMedium.body(FontWeight.SemiBold),
        labelSmall = base.labelSmall.body(FontWeight.SemiBold),
    )
}

private val DeskShapes = Shapes(
    extraSmall = RoundedCornerShape(10.dp),
    small = RoundedCornerShape(12.dp),
    medium = RoundedCornerShape(16.dp),
    large = RoundedCornerShape(28.dp),
    extraLarge = RoundedCornerShape(28.dp),
)

private fun schemeFor(d: DeskColors) = if (d.dark) {
    darkColorScheme(
        primary = d.accent, onPrimary = d.bg,
        primaryContainer = d.accent100, onPrimaryContainer = d.accent800,
        secondary = d.sage, onSecondary = d.bg,
        secondaryContainer = d.surface, onSecondaryContainer = d.text,
        tertiary = d.sage, onTertiary = d.bg,
        background = d.bg, onBackground = d.text,
        surface = d.bg, onSurface = d.text,
        surfaceVariant = d.surface, onSurfaceVariant = d.muted,
        surfaceTint = d.bg,
        surfaceContainerLowest = d.bg, surfaceContainerLow = d.panel, surfaceContainer = d.panel,
        surfaceContainerHigh = d.panel, surfaceContainerHighest = d.workspace,
        surfaceBright = d.panel, surfaceDim = d.bg,
        inverseSurface = d.text, inverseOnSurface = d.bg, inversePrimary = d.accent600,
        outline = d.neutral300, outlineVariant = d.divider,
        error = Color(0xFFFCA5A5), onError = d.bg,
        scrim = Color.Black,
    )
} else {
    lightColorScheme(
        primary = d.accent, onPrimary = d.bg,
        primaryContainer = d.accent100, onPrimaryContainer = d.accent800,
        secondary = d.sage, onSecondary = d.bg,
        secondaryContainer = d.surface, onSecondaryContainer = d.text,
        tertiary = d.sage, onTertiary = d.bg,
        background = d.bg, onBackground = d.text,
        surface = d.bg, onSurface = d.text,
        surfaceVariant = d.surface, onSurfaceVariant = d.muted,
        surfaceTint = d.bg,
        surfaceContainerLowest = Color.White, surfaceContainerLow = d.panel, surfaceContainer = d.panel,
        surfaceContainerHigh = d.panel, surfaceContainerHighest = d.surface,
        surfaceBright = d.panel, surfaceDim = d.workspace,
        inverseSurface = Color(0xFF2E2B25), inverseOnSurface = d.bg, inversePrimary = Color(0xFFF6A06B),
        outline = d.neutral400, outlineVariant = d.neutral300,
        error = d.danger, onError = Color.White,
        scrim = Color.Black,
    )
}

/** Desktop look: cream and terracotta, Figtree/Caprasimo, pill buttons. Follows the system dark mode. */
@Composable
fun DeskTheme(dark: Boolean = isSystemInDarkTheme(), content: @Composable () -> Unit) {
    val desk = if (dark) DarkDesk else LightDesk
    CompositionLocalProvider(LocalDesk provides desk) {
        MaterialTheme(colorScheme = schemeFor(desk), typography = deskTypography(), shapes = DeskShapes, content = content)
    }
}
