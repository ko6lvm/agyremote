package org.ko6lvm.agyremote.shared.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import org.jetbrains.compose.resources.Font
import org.ko6lvm.agyremote.shared.resources.Res
import org.ko6lvm.agyremote.shared.resources.google_sans_code_medium
import org.ko6lvm.agyremote.shared.resources.google_sans_code_regular
import org.ko6lvm.agyremote.shared.resources.google_sans_medium
import org.ko6lvm.agyremote.shared.resources.google_sans_regular

enum class ThemeMode(val id: String, val label: String) {
    System("system", "System"),
    Light("light", "Light"),
    Dark("dark", "Dark"),
    ;

    companion object {
        fun fromId(id: String): ThemeMode = entries.firstOrNull { it.id == id } ?: System
    }
}

enum class DensityMode(val id: String, val label: String) {
    Comfortable("comfortable", "Comfortable"),
    Compact("compact", "Compact"),
    ;

    companion object {
        fun fromId(id: String): DensityMode = entries.firstOrNull { it.id == id } ?: Comfortable
    }
}

@Immutable
data class AgyPalette(
    val bgCanvas: Color,
    val bgSidebar: Color,
    val bgSurface: Color,
    val bgSurfaceHover: Color,
    val bgUserBubble: Color,
    val bgCode: Color,
    val bgPopover: Color,
    val bgInput: Color,
    val border: Color,
    val borderSubtle: Color,
    val borderStrong: Color,
    val textPrimary: Color,
    val textSecondary: Color,
    val textMuted: Color,
    val accent: Color,
    val accentHover: Color,
    val green: Color,
    val amber: Color,
    val red: Color,
    val blue: Color,
    val purple: Color,
    val diffAddBg: Color,
    val diffDelBg: Color,
    val usageTintBlue: Color,
    val usageTintGreen: Color,
    val usageTintAmber: Color,
    val usageTintRed: Color,
    val usageTintPurple: Color,
)

// Exact 1:1 color tokens from public/styles.css (warm parchment light / warm charcoal dark)
val AgyLightPalette = AgyPalette(
    bgCanvas = Color(0xFFFAF9F5),
    bgSidebar = Color(0xFFF2EFE7),
    bgSurface = Color(0xFFFFFFFF),
    bgSurfaceHover = Color(0xFFF0EDE4),
    bgUserBubble = Color(0xFFEDEAE0),
    bgCode = Color(0xFFF4F2EB),
    bgPopover = Color(0xFFFFFFFF),
    bgInput = Color(0xFFF7F5EE),
    border = Color(0xFFE3DFD5),
    borderSubtle = Color(0xFFECE9E0),
    borderStrong = Color(0xFFCFC9BC),
    textPrimary = Color(0xFF1A1917),
    textSecondary = Color(0xFF646056),
    textMuted = Color(0xFF8A8579),
    accent = Color(0xFFC96442),
    accentHover = Color(0xFFB45333),
    green = Color(0xFF2C7A4B),
    amber = Color(0xFFA66418),
    red = Color(0xFFB33232),
    blue = Color(0xFF2B6CB0),
    purple = Color(0xFF6D4EB3),
    diffAddBg = Color(0xFFEDF6EF),
    diffDelBg = Color(0xFFFBEEEE),
    usageTintBlue = Color(0xFFEEF4FB),
    usageTintGreen = Color(0xFFEDF6EF),
    usageTintAmber = Color(0xFFFAF2E6),
    usageTintRed = Color(0xFFFBEEEE),
    usageTintPurple = Color(0xFFF2EFFA),
)

val AgyDarkPalette = AgyPalette(
    bgCanvas = Color(0xFF191918),
    bgSidebar = Color(0xFF141413),
    bgSurface = Color(0xFF242321),
    bgSurfaceHover = Color(0xFF2D2C29),
    bgUserBubble = Color(0xFF2B2A27),
    bgCode = Color(0xFF141413),
    bgPopover = Color(0xFF282724),
    bgInput = Color(0xFF1D1C1A),
    border = Color(0xFF353430),
    borderSubtle = Color(0xFF2A2926),
    borderStrong = Color(0xFF484640),
    textPrimary = Color(0xFFECEAE4),
    textSecondary = Color(0xFFA39F96),
    textMuted = Color(0xFF77736B),
    accent = Color(0xFFD97757),
    accentHover = Color(0xFFE48667),
    green = Color(0xFF6BC48C),
    amber = Color(0xFFE6B35A),
    red = Color(0xFFEE7C73),
    blue = Color(0xFF7CB4F5),
    purple = Color(0xFFB39DDB),
    diffAddBg = Color(0xFF1A2920),
    diffDelBg = Color(0xFF2C1C1C),
    usageTintBlue = Color(0xFF1B2838),
    usageTintGreen = Color(0xFF192920),
    usageTintAmber = Color(0xFF2D2416),
    usageTintRed = Color(0xFF301C1C),
    usageTintPurple = Color(0xFF241E33),
)

@Immutable
data class AgyFonts(
    val sans: FontFamily = FontFamily.SansSerif,
    val mono: FontFamily = FontFamily.Monospace,
)

val LocalAgyPalette = staticCompositionLocalOf { AgyLightPalette }
val LocalAgyFonts = staticCompositionLocalOf { AgyFonts() }
val LocalAgyDensity = staticCompositionLocalOf { DensityMode.Comfortable }

@Composable
fun AgyTheme(
    themeMode: ThemeMode = ThemeMode.System,
    densityMode: DensityMode = DensityMode.Comfortable,
    content: @Composable () -> Unit,
) {
    val systemDark = isSystemInDarkTheme()
    val darkTheme = when (themeMode) {
        ThemeMode.System -> systemDark
        ThemeMode.Light -> false
        ThemeMode.Dark -> true
    }
    val palette = if (darkTheme) AgyDarkPalette else AgyLightPalette

    val googleSans = FontFamily(
        Font(Res.font.google_sans_regular, FontWeight.Normal),
        Font(Res.font.google_sans_medium, FontWeight.Medium),
    )
    val googleSansCode = FontFamily(
        Font(Res.font.google_sans_code_regular, FontWeight.Normal),
        Font(Res.font.google_sans_code_medium, FontWeight.Medium),
    )
    val fonts = AgyFonts(sans = googleSans, mono = googleSansCode)

    val typography = Typography(
        displaySmall = TextStyle(fontFamily = googleSans, fontWeight = FontWeight.Medium, fontSize = 24.sp),
        headlineSmall = TextStyle(fontFamily = googleSans, fontWeight = FontWeight.Medium, fontSize = 20.sp),
        titleLarge = TextStyle(fontFamily = googleSans, fontWeight = FontWeight.Medium, fontSize = 18.sp),
        titleMedium = TextStyle(fontFamily = googleSans, fontWeight = FontWeight.Medium, fontSize = 15.sp),
        titleSmall = TextStyle(fontFamily = googleSans, fontWeight = FontWeight.Medium, fontSize = 13.5.sp),
        bodyLarge = TextStyle(fontFamily = googleSans, fontWeight = FontWeight.Normal, fontSize = 15.sp, lineHeight = 22.5.sp),
        bodyMedium = TextStyle(fontFamily = googleSans, fontWeight = FontWeight.Normal, fontSize = 14.sp, lineHeight = 21.sp),
        bodySmall = TextStyle(fontFamily = googleSans, fontWeight = FontWeight.Normal, fontSize = 12.5.sp, lineHeight = 18.sp),
        labelLarge = TextStyle(fontFamily = googleSans, fontWeight = FontWeight.Medium, fontSize = 13.sp),
        labelMedium = TextStyle(fontFamily = googleSans, fontWeight = FontWeight.Medium, fontSize = 12.sp),
        labelSmall = TextStyle(fontFamily = googleSans, fontWeight = FontWeight.Normal, fontSize = 11.sp),
    )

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

    CompositionLocalProvider(
        LocalAgyPalette provides palette,
        LocalAgyFonts provides fonts,
        LocalAgyDensity provides densityMode,
    ) {
        MaterialTheme(
            colorScheme = colorScheme,
            typography = typography,
            content = content,
        )
    }
}
