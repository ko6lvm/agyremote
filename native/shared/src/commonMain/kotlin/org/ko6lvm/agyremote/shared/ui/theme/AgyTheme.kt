package org.ko6lvm.agyremote.shared.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color

@Immutable
data class AgyPalette(
    val bgCanvas: Color,
    val bgSidebar: Color,
    val bgSurface: Color,
    val bgSurfaceHover: Color,
    val bgUserBubble: Color,
    val bgCode: Color,
    val bgInput: Color,
    val border: Color,
    val borderSubtle: Color,
    val textPrimary: Color,
    val textSecondary: Color,
    val textMuted: Color,
    val accent: Color,
    val green: Color,
    val amber: Color,
    val red: Color,
    val blue: Color,
    val diffAddBg: Color,
    val diffDelBg: Color,
)

// Colors match public/styles.css warm parchment (light) and warm charcoal (dark) tokens
val AgyLightPalette = AgyPalette(
    bgCanvas = Color(0xFFFAF9F5),
    bgSidebar = Color(0xFFF2EFE7),
    bgSurface = Color(0xFFFFFFFF),
    bgSurfaceHover = Color(0xFFF0EDE4),
    bgUserBubble = Color(0xFFEDEAE0),
    bgCode = Color(0xFFF4F2EB),
    bgInput = Color(0xFFF7F5EE),
    border = Color(0xFFE3DFD5),
    borderSubtle = Color(0xFFECE9E0),
    textPrimary = Color(0xFF1A1917),
    textSecondary = Color(0xFF646056),
    textMuted = Color(0xFF8A8579),
    accent = Color(0xFFC96442),
    green = Color(0xFF2C7A4B),
    amber = Color(0xFFA66418),
    red = Color(0xFFB33232),
    blue = Color(0xFF2B6CB0),
    diffAddBg = Color(0xFFEDF6EF),
    diffDelBg = Color(0xFFFBEEEE),
)

val AgyDarkPalette = AgyPalette(
    bgCanvas = Color(0xFF191918),
    bgSidebar = Color(0xFF141413),
    bgSurface = Color(0xFF242321),
    bgSurfaceHover = Color(0xFF2D2C29),
    bgUserBubble = Color(0xFF2B2A27),
    bgCode = Color(0xFF141413),
    bgInput = Color(0xFF1D1C1A),
    border = Color(0xFF353430),
    borderSubtle = Color(0xFF2A2926),
    textPrimary = Color(0xFFECEAE4),
    textSecondary = Color(0xFFA39F96),
    textMuted = Color(0xFF77736B),
    accent = Color(0xFFD97757),
    green = Color(0xFF6BC48C),
    amber = Color(0xFFE6B35A),
    red = Color(0xFFEE7C73),
    blue = Color(0xFF7CB4F5),
    diffAddBg = Color(0xFF1A2920),
    diffDelBg = Color(0xFF2C1C1C),
)

val LocalAgyPalette = staticCompositionLocalOf { AgyLightPalette }

@Composable
fun AgyTheme(
    darkTheme: Boolean = isSystemInDarkTheme(),
    content: @Composable () -> Unit,
) {
    val palette = if (darkTheme) AgyDarkPalette else AgyLightPalette
    val colorScheme = if (darkTheme) {
        darkColorScheme(
            primary = palette.accent,
            background = palette.bgCanvas,
            surface = palette.bgSurface,
            surfaceVariant = palette.bgSidebar,
            onPrimary = Color.White,
            onBackground = palette.textPrimary,
            onSurface = palette.textPrimary,
            onSurfaceVariant = palette.textSecondary,
            outline = palette.border,
            error = palette.red,
        )
    } else {
        lightColorScheme(
            primary = palette.accent,
            background = palette.bgCanvas,
            surface = palette.bgSurface,
            surfaceVariant = palette.bgSidebar,
            onPrimary = Color.White,
            onBackground = palette.textPrimary,
            onSurface = palette.textPrimary,
            onSurfaceVariant = palette.textSecondary,
            outline = palette.border,
            error = palette.red,
        )
    }

    CompositionLocalProvider(LocalAgyPalette provides palette) {
        MaterialTheme(
            colorScheme = colorScheme,
            content = content,
        )
    }
}
