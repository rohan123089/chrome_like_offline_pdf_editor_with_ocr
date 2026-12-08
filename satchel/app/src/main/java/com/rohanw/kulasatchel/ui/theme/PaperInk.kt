package com.rohanw.kulasatchel.ui.theme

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
import com.rohanw.kulasatchel.R

/** Paper & Ink tokens from Kula-Implementation-Plan (lock 26). Hex only in this theme file. */
@Immutable
data class PaperColors(
    val background: Color,
    val surface: Color,
    val ink: Color,
    val muted: Color,
    /** Secondary text on Keep card tints (readable on butter/blush/etc.). */
    val onTintMuted: Color,
    val line: Color,
    val accent: Color,
    val dark: Boolean,
)

val PaperLight = PaperColors(
    background = Color(0xFFF6F1E7),
    surface = Color(0xFFFBF8F1),
    ink = Color(0xFF1F1B16),
    muted = Color(0xFF6B6358),
    onTintMuted = Color(0xFF4A433A),
    line = Color(0xFFDDD5C6),
    accent = Color(0xFFC8441B),
    dark = false,
)

val PaperDark = PaperColors(
    background = Color(0xFF17140F),
    surface = Color(0xFF211D17),
    ink = Color(0xFFF1EADB),
    muted = Color(0xFFA89F8F),
    onTintMuted = Color(0xFFC9C0B0),
    line = Color(0xFF38332B),
    accent = Color(0xFFE8643A),
    dark = true,
)

val KeepTintsLight = mapOf(
    "butter" to Color(0xFFF3E7B8),
    "blush" to Color(0xFFF2D5CC),
    "sage" to Color(0xFFD7E3CB),
    "sky" to Color(0xFFD3E1EA),
    "lilac" to Color(0xFFE1D9EA),
    "teal" to Color(0xFFCDE3DF),
    "rose" to Color(0xFFF0CFD8),
    "plain" to PaperLight.surface,
)

val KeepTintsDark = mapOf(
    "butter" to Color(0xFF3A3321),
    "blush" to Color(0xFF3B2A26),
    "sage" to Color(0xFF2B3326),
    "sky" to Color(0xFF26323A),
    "lilac" to Color(0xFF302B3A),
    "teal" to Color(0xFF243533),
    "rose" to Color(0xFF3A262D),
    "plain" to PaperDark.surface,
)

val LocalPaper = staticCompositionLocalOf { PaperLight }

object Paper {
    val colors: PaperColors
        @Composable @ReadOnlyComposable get() = LocalPaper.current

    @Composable
    fun tint(name: String): Color {
        val map = if (colors.dark) KeepTintsDark else KeepTintsLight
        return map[name] ?: colors.surface
    }
}

private fun plexSans(weight: Int) =
    Font(
        R.font.ibm_plex_sans,
        FontWeight(weight),
        variationSettings = FontVariation.Settings(FontVariation.weight(weight)),
    )

private fun newsreader(weight: Int) =
    Font(
        R.font.newsreader,
        FontWeight(weight),
        variationSettings = FontVariation.Settings(
            FontVariation.weight(weight),
            FontVariation.Setting("opsz", 16f),
        ),
    )

val PlexSans = FontFamily(plexSans(400), plexSans(500), plexSans(600), plexSans(700))
val Newsreader = FontFamily(newsreader(400), newsreader(600), newsreader(700))
val PlexMono = FontFamily(
    Font(R.font.ibm_plex_mono, FontWeight.Normal),
    Font(R.font.ibm_plex_mono_bold, FontWeight.Bold),
)

/** Bottom sheets: Material's default (extraLarge) is 999dp here, which bent them into an arch. */
val SheetShape = RoundedCornerShape(topStart = 20.dp, topEnd = 20.dp)

/** Fully rounded chips; cards stay 8dp. */
private val PaperShapes = Shapes(
    extraSmall = RoundedCornerShape(4.dp),
    small = RoundedCornerShape(8.dp),
    medium = RoundedCornerShape(8.dp),
    large = RoundedCornerShape(8.dp),
    extraLarge = RoundedCornerShape(999.dp),
)

private fun paperTypography(): Typography {
    val base = Typography()
    fun TextStyle.ui(size: Int, weight: FontWeight = FontWeight.Normal) =
        copy(fontFamily = PlexSans, fontWeight = weight, fontSize = size.sp, lineHeight = (size * 1.5f).sp)

    fun TextStyle.reading(size: Int, weight: FontWeight = FontWeight.Normal) =
        copy(fontFamily = Newsreader, fontWeight = weight, fontSize = size.sp, lineHeight = (size * 1.5f).sp)

    return Typography(
        // UI chrome uses Plex; note/reader bodies opt into Newsreader via PaperReading.
        bodyLarge = base.bodyLarge.ui(16),
        bodyMedium = base.bodyMedium.ui(14),
        bodySmall = base.bodySmall.ui(12),
        titleLarge = base.titleLarge.ui(28, FontWeight.SemiBold),
        titleMedium = base.titleMedium.ui(20, FontWeight.SemiBold),
        titleSmall = base.titleSmall.ui(16, FontWeight.Medium),
        labelLarge = base.labelLarge.ui(12, FontWeight.Medium).copy(letterSpacing = 0.6.sp),
        labelMedium = base.labelMedium.ui(12, FontWeight.Medium).copy(letterSpacing = 0.6.sp),
        headlineSmall = base.headlineSmall.reading(22, FontWeight.SemiBold),
    )
}

/** Newsreader styles for note title/body and Reader. */
object PaperReading {
    val title: TextStyle
        @Composable get() = TextStyle(
            fontFamily = Newsreader,
            fontWeight = FontWeight.SemiBold,
            fontSize = 22.sp,
            lineHeight = 28.sp,
            color = Paper.colors.ink,
        )
    val body: TextStyle
        @Composable get() = TextStyle(
            fontFamily = Newsreader,
            fontWeight = FontWeight.Normal,
            fontSize = 16.sp,
            lineHeight = 24.sp,
            color = Paper.colors.ink,
        )
}

@Composable
fun PaperInkTheme(dark: Boolean = isSystemInDarkTheme(), content: @Composable () -> Unit) {
    val paper = if (dark) PaperDark else PaperLight
    val scheme = if (dark) {
        darkColorScheme(
            primary = paper.accent,
            onPrimary = Color.White,
            background = paper.background,
            onBackground = paper.ink,
            surface = paper.surface,
            onSurface = paper.ink,
            onSurfaceVariant = paper.muted,
            outline = paper.line,
        )
    } else {
        lightColorScheme(
            primary = paper.accent,
            onPrimary = Color.White,
            background = paper.background,
            onBackground = paper.ink,
            surface = paper.surface,
            onSurface = paper.ink,
            onSurfaceVariant = paper.muted,
            outline = paper.line,
        )
    }
    CompositionLocalProvider(LocalPaper provides paper) {
        MaterialTheme(colorScheme = scheme, typography = paperTypography(), shapes = PaperShapes, content = content)
    }
}
