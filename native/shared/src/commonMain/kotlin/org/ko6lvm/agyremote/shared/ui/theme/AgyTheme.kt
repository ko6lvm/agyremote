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
import kotlin.math.pow
import kotlin.math.roundToInt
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

enum class AccentPreset(val id: String, val label: String) {
    Default("default", "Terracotta"),
    Blue("blue", "Cobalt"),
    Emerald("emerald", "Sage"),
    Violet("violet", "Iris"),
    Rose("rose", "Rose"),
    Amber("amber", "Ochre"),
    Mono("mono", "Monochrome"),
    ;

    companion object {
        fun fromId(id: String): AccentPreset = entries.firstOrNull { it.id == id } ?: Default
    }
}

enum class BackgroundPreset(val id: String, val label: String) {
    Default("default", "Warm"),
    Neutral("neutral", "Pure"),
    Slate("slate", "Slate"),
    Sepia("sepia", "Sepia"),
    ;

    companion object {
        fun fromId(id: String): BackgroundPreset = entries.firstOrNull { it.id == id } ?: Default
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
    val onAccent: Color = Color.White,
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
    onAccent = Color.White,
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
    onAccent = Color.White,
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

private val HEX_6_RE = Regex("^[0-9a-fA-F]{6}$")

fun normalizeHexColor(raw: String): String? {
    val cleaned = raw.trim().removePrefix("#")
    if (!HEX_6_RE.matches(cleaned)) return null
    return "#${cleaned.uppercase()}"
}

fun parseHexColor(hex: String): Color? {
    val norm = normalizeHexColor(hex) ?: return null
    val rgb = norm.substring(1).toLongOrNull(16) ?: return null
    return Color((0xFF000000L or rgb).toInt())
}

fun relativeLuminance(color: Color): Double {
    fun linearize(channel: Float): Double {
        val c = channel.toDouble().coerceIn(0.0, 1.0)
        return if (c <= 0.03928) c / 12.92 else ((c + 0.055) / 1.055).pow(2.4)
    }
    return 0.2126 * linearize(color.red) + 0.7152 * linearize(color.green) + 0.0722 * linearize(color.blue)
}

fun contrastingOnColor(bg: Color): Color =
    if (relativeLuminance(bg) > 0.17913) Color(0xFF1A1917) else Color.White

fun isDarkColor(color: Color): Boolean = relativeLuminance(color) < 0.25

private fun mixColors(a: Color, b: Color, ratio: Float): Color {
    val t = ratio.coerceIn(0f, 1f)
    fun ch(x: Float, y: Float): Int = ((x * 255f) + ((y - x) * 255f * t)).roundToInt().coerceIn(0, 255)
    return Color(red = ch(a.red, b.red), green = ch(a.green, b.green), blue = ch(a.blue, b.blue))
}

fun resolveEffectiveDarkTheme(
    themeMode: ThemeMode,
    systemDark: Boolean,
    customBackgroundHex: String = "",
): Boolean {
    parseHexColor(customBackgroundHex)?.let { return isDarkColor(it) }
    return when (themeMode) {
        ThemeMode.System -> systemDark
        ThemeMode.Light -> false
        ThemeMode.Dark -> true
    }
}

fun accentSwatchColor(preset: AccentPreset, darkTheme: Boolean): Color = when (preset) {
    AccentPreset.Default -> if (darkTheme) Color(0xFFD97757) else Color(0xFFC96442)
    AccentPreset.Blue -> if (darkTheme) Color(0xFF63A4F5) else Color(0xFF2B6CB0)
    AccentPreset.Emerald -> if (darkTheme) Color(0xFF5BB981) else Color(0xFF2C7A4B)
    AccentPreset.Violet -> if (darkTheme) Color(0xFFA78BFA) else Color(0xFF6D4EB3)
    AccentPreset.Rose -> if (darkTheme) Color(0xFFE8758E) else Color(0xFFBE3E5B)
    AccentPreset.Amber -> if (darkTheme) Color(0xFFE2A84B) else Color(0xFFA66418)
    AccentPreset.Mono -> if (darkTheme) Color(0xFFE6E4DE) else Color(0xFF2F2E2B)
}

fun backgroundSwatchColor(preset: BackgroundPreset, darkTheme: Boolean): Color = when (preset) {
    BackgroundPreset.Default -> if (darkTheme) Color(0xFF191918) else Color(0xFFFAF9F5)
    BackgroundPreset.Neutral -> if (darkTheme) Color(0xFF0B0B0C) else Color(0xFFFFFFFF)
    BackgroundPreset.Slate -> if (darkTheme) Color(0xFF12161E) else Color(0xFFF6F8FB)
    BackgroundPreset.Sepia -> if (darkTheme) Color(0xFF1B1714) else Color(0xFFF5EFE4)
}

fun resolveAgyPalette(
    darkTheme: Boolean,
    accentPreset: AccentPreset = AccentPreset.Default,
    customAccentHex: String = "",
    backgroundPreset: BackgroundPreset = BackgroundPreset.Default,
    customBackgroundHex: String = "",
): AgyPalette {
    val customBg = parseHexColor(customBackgroundHex)
    val effectiveDark = if (customBg != null) isDarkColor(customBg) else darkTheme
    val base = if (effectiveDark) AgyDarkPalette else AgyLightPalette
    val withBg = if (customBg != null) {
        val lum = relativeLuminance(customBg)
        if (lum < 0.25) {
            base.copy(
                bgCanvas = customBg,
                bgSidebar = if (lum < 0.006) mixColors(customBg, Color.White, 0.03f) else mixColors(customBg, Color.Black, 0.22f),
                bgSurface = mixColors(customBg, Color.White, 0.065f),
                bgSurfaceHover = mixColors(customBg, Color.White, 0.11f),
                bgUserBubble = mixColors(customBg, Color.White, 0.095f),
                bgCode = mixColors(customBg, Color.Black, 0.22f),
                bgPopover = mixColors(customBg, Color.White, 0.085f),
                bgInput = mixColors(customBg, Color.White, 0.03f),
                border = mixColors(customBg, Color.White, 0.14f),
                borderSubtle = mixColors(customBg, Color.White, 0.09f),
                borderStrong = mixColors(customBg, Color.White, 0.23f),
                textPrimary = Color(0xFFECEAE4),
                textSecondary = Color(0xFFA6A39B),
                textMuted = Color(0xFF7D7A72),
            )
        } else {
            base.copy(
                bgCanvas = customBg,
                bgSidebar = mixColors(customBg, Color.Black, 0.045f),
                bgSurface = mixColors(customBg, Color.White, 0.65f),
                bgSurfaceHover = mixColors(customBg, Color.Black, 0.05f),
                bgUserBubble = mixColors(customBg, Color.Black, 0.06f),
                bgCode = mixColors(customBg, Color.Black, 0.035f),
                bgPopover = mixColors(customBg, Color.White, 0.78f),
                bgInput = mixColors(customBg, Color.Black, 0.02f),
                border = mixColors(customBg, Color.Black, 0.11f),
                borderSubtle = mixColors(customBg, Color.Black, 0.065f),
                borderStrong = mixColors(customBg, Color.Black, 0.20f),
                textPrimary = Color(0xFF1A1917),
                textSecondary = Color(0xFF5B5850),
                textMuted = Color(0xFF827E74),
            )
        }
    } else {
        when (backgroundPreset) {
            BackgroundPreset.Default -> base
            BackgroundPreset.Neutral -> if (effectiveDark) {
                base.copy(
                    bgCanvas = Color(0xFF0B0B0C),
                    bgSidebar = Color(0xFF050506),
                    bgSurface = Color(0xFF151517),
                    bgSurfaceHover = Color(0xFF1F1F22),
                    bgUserBubble = Color(0xFF1C1C1F),
                    bgCode = Color(0xFF050506),
                    bgPopover = Color(0xFF18181B),
                    bgInput = Color(0xFF101012),
                    border = Color(0xFF28282B),
                    borderSubtle = Color(0xFF1D1D20),
                    borderStrong = Color(0xFF3B3B40),
                    textPrimary = Color(0xFFF0F0F2),
                    textSecondary = Color(0xFFA0A0A8),
                    textMuted = Color(0xFF73737C),
                )
            } else {
                base.copy(
                    bgCanvas = Color(0xFFFFFFFF),
                    bgSidebar = Color(0xFFF5F5F5),
                    bgSurface = Color(0xFFFFFFFF),
                    bgSurfaceHover = Color(0xFFEFEFEF),
                    bgUserBubble = Color(0xFFEBEBEB),
                    bgCode = Color(0xFFF4F4F4),
                    bgPopover = Color(0xFFFFFFFF),
                    bgInput = Color(0xFFF7F7F7),
                    border = Color(0xFFE2E2E2),
                    borderSubtle = Color(0xFFECECEC),
                    borderStrong = Color(0xFFCCCCCC),
                    textPrimary = Color(0xFF161616),
                    textSecondary = Color(0xFF5C5C5C),
                    textMuted = Color(0xFF858585),
                )
            }
            BackgroundPreset.Slate -> if (effectiveDark) {
                base.copy(
                    bgCanvas = Color(0xFF12161E),
                    bgSidebar = Color(0xFF0D1017),
                    bgSurface = Color(0xFF1B212C),
                    bgSurfaceHover = Color(0xFF242B38),
                    bgUserBubble = Color(0xFF212835),
                    bgCode = Color(0xFF0D1017),
                    bgPopover = Color(0xFF1E2532),
                    bgInput = Color(0xFF151A24),
                    border = Color(0xFF2C3545),
                    borderSubtle = Color(0xFF222A37),
                    borderStrong = Color(0xFF3E4A60),
                    textPrimary = Color(0xFFE8EDF5),
                    textSecondary = Color(0xFF9AA5B8),
                    textMuted = Color(0xFF6F7B90),
                )
            } else {
                base.copy(
                    bgCanvas = Color(0xFFF6F8FB),
                    bgSidebar = Color(0xFFEDF1F7),
                    bgSurface = Color(0xFFFFFFFF),
                    bgSurfaceHover = Color(0xFFE8EDF5),
                    bgUserBubble = Color(0xFFE4EAF3),
                    bgCode = Color(0xFFEEF2F8),
                    bgPopover = Color(0xFFFFFFFF),
                    bgInput = Color(0xFFF1F4F9),
                    border = Color(0xFFD8E0EB),
                    borderSubtle = Color(0xFFE4EAF2),
                    borderStrong = Color(0xFFBECAD9),
                    textPrimary = Color(0xFF171C26),
                    textSecondary = Color(0xFF556070),
                    textMuted = Color(0xFF7C8798),
                )
            }
            BackgroundPreset.Sepia -> if (effectiveDark) {
                base.copy(
                    bgCanvas = Color(0xFF1B1714),
                    bgSidebar = Color(0xFF14110F),
                    bgSurface = Color(0xFF26201B),
                    bgSurfaceHover = Color(0xFF302822),
                    bgUserBubble = Color(0xFF2D2620),
                    bgCode = Color(0xFF14110F),
                    bgPopover = Color(0xFF2A231E),
                    bgInput = Color(0xFF1F1A16),
                    border = Color(0xFF3A312A),
                    borderSubtle = Color(0xFF2D2620),
                    borderStrong = Color(0xFF4E433A),
                    textPrimary = Color(0xFFEFE9E0),
                    textSecondary = Color(0xFFA99F93),
                    textMuted = Color(0xFF7D7368),
                )
            } else {
                base.copy(
                    bgCanvas = Color(0xFFF5EFE4),
                    bgSidebar = Color(0xFFECE3D3),
                    bgSurface = Color(0xFFFCF8F0),
                    bgSurfaceHover = Color(0xFFE8DECB),
                    bgUserBubble = Color(0xFFE6DBC6),
                    bgCode = Color(0xFFEFE6D6),
                    bgPopover = Color(0xFFFCF8F0),
                    bgInput = Color(0xFFF1E9DA),
                    border = Color(0xFFDDD1BE),
                    borderSubtle = Color(0xFFE8DECB),
                    borderStrong = Color(0xFFC7B89F),
                    textPrimary = Color(0xFF211C16),
                    textSecondary = Color(0xFF675D4F),
                    textMuted = Color(0xFF8B806F),
                )
            }
        }
    }

    val customAcc = parseHexColor(customAccentHex)
    return if (customAcc != null) {
        withBg.copy(
            accent = customAcc,
            accentHover = if (effectiveDark) mixColors(customAcc, Color.White, 0.14f) else mixColors(customAcc, Color.Black, 0.14f),
            onAccent = contrastingOnColor(customAcc),
        )
    } else {
        when (accentPreset) {
            AccentPreset.Default -> withBg
            AccentPreset.Blue -> if (effectiveDark) {
                withBg.copy(accent = Color(0xFF63A4F5), accentHover = Color(0xFF7BB4F8), onAccent = Color(0xFF1A1917))
            } else {
                withBg.copy(accent = Color(0xFF2B6CB0), accentHover = Color(0xFF235A94), onAccent = Color.White)
            }
            AccentPreset.Emerald -> if (effectiveDark) {
                withBg.copy(accent = Color(0xFF5BB981), accentHover = Color(0xFF72C895), onAccent = Color(0xFF1A1917))
            } else {
                withBg.copy(accent = Color(0xFF2C7A4B), accentHover = Color(0xFF23643D), onAccent = Color.White)
            }
            AccentPreset.Violet -> if (effectiveDark) {
                withBg.copy(accent = Color(0xFFA78BFA), accentHover = Color(0xFFB9A2FC), onAccent = Color(0xFF1A1917))
            } else {
                withBg.copy(accent = Color(0xFF6D4EB3), accentHover = Color(0xFF5B3E9C), onAccent = Color.White)
            }
            AccentPreset.Rose -> if (effectiveDark) {
                withBg.copy(accent = Color(0xFFE8758E), accentHover = Color(0xFFF08EA3), onAccent = Color(0xFF1A1917))
            } else {
                withBg.copy(accent = Color(0xFFBE3E5B), accentHover = Color(0xFFA3314B), onAccent = Color.White)
            }
            AccentPreset.Amber -> if (effectiveDark) {
                withBg.copy(accent = Color(0xFFE2A84B), accentHover = Color(0xFFEBB866), onAccent = Color(0xFF1A1917))
            } else {
                withBg.copy(accent = Color(0xFFA66418), accentHover = Color(0xFF8C5312), onAccent = Color.White)
            }
            AccentPreset.Mono -> if (effectiveDark) {
                withBg.copy(accent = Color(0xFFE6E4DE), accentHover = Color(0xFFF5F3EE), onAccent = Color(0xFF1A1917))
            } else {
                withBg.copy(accent = Color(0xFF2F2E2B), accentHover = Color(0xFF1A1917), onAccent = Color.White)
            }
        }
    }
}

val LocalAgyPalette = staticCompositionLocalOf { AgyLightPalette }
val LocalAgyFonts = staticCompositionLocalOf { AgyFonts() }
val LocalAgyDensity = staticCompositionLocalOf { DensityMode.Comfortable }

@Composable
fun AgyTheme(
    themeMode: ThemeMode = ThemeMode.System,
    densityMode: DensityMode = DensityMode.Comfortable,
    accentPreset: AccentPreset = AccentPreset.Default,
    customAccentHex: String = "",
    backgroundPreset: BackgroundPreset = BackgroundPreset.Default,
    customBackgroundHex: String = "",
    content: @Composable () -> Unit,
) {
    val systemDark = isSystemInDarkTheme()
    val darkTheme = resolveEffectiveDarkTheme(
        themeMode = themeMode,
        systemDark = systemDark,
        customBackgroundHex = customBackgroundHex,
    )
    val palette = resolveAgyPalette(
        darkTheme = darkTheme,
        accentPreset = accentPreset,
        customAccentHex = customAccentHex,
        backgroundPreset = backgroundPreset,
        customBackgroundHex = customBackgroundHex,
    )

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
            onPrimary = palette.onAccent,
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
            onPrimary = palette.onAccent,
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
