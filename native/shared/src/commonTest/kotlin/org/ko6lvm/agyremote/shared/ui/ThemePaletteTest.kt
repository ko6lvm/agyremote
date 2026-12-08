package org.ko6lvm.agyremote.shared.ui

import androidx.compose.ui.graphics.Color
import org.ko6lvm.agyremote.shared.HostStateStorage
import org.ko6lvm.agyremote.shared.model.PersistedAppPreferences
import org.ko6lvm.agyremote.shared.model.PersistedHostState
import org.ko6lvm.agyremote.shared.state.AgyAppStore
import org.ko6lvm.agyremote.shared.ui.theme.AccentPreset
import org.ko6lvm.agyremote.shared.ui.theme.AgyDarkPalette
import org.ko6lvm.agyremote.shared.ui.theme.BackgroundPreset
import org.ko6lvm.agyremote.shared.ui.theme.ThemeMode
import org.ko6lvm.agyremote.shared.ui.theme.contrastingOnColor
import org.ko6lvm.agyremote.shared.ui.theme.normalizeHexColor
import org.ko6lvm.agyremote.shared.ui.theme.resolveAgyPalette
import org.ko6lvm.agyremote.shared.ui.theme.resolveEffectiveDarkTheme
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

private class InMemoryAppearanceStorage(
    initialPrefs: PersistedAppPreferences = PersistedAppPreferences(),
) : HostStateStorage {
    var prefs: PersistedAppPreferences = initialPrefs
    var hostState: PersistedHostState? = null

    override fun loadPreferences(): PersistedAppPreferences = prefs
    override fun savePreferences(prefs: PersistedAppPreferences) {
        this.prefs = prefs
    }

    override fun load(): PersistedHostState? = hostState
    override fun save(state: PersistedHostState) {
        hostState = state
    }

    override fun clear() {
        hostState = null
    }
}

class ThemePaletteTest {
    @Test
    fun normalizesValidHexColorsAndRejectsInvalidInput() {
        assertEquals("#3A7BD5", normalizeHexColor("  #3a7bd5 "))
        assertEquals("#C96442", normalizeHexColor("c96442"))
        assertNull(normalizeHexColor("#fff"))
        assertNull(normalizeHexColor("#zzzzzz"))
        assertNull(normalizeHexColor(""))
    }

    @Test
    fun computesContrastingForegroundAndEffectiveDarkTheme() {
        assertEquals(Color.White, contrastingOnColor(Color(0xFF2B6CB0)))
        assertEquals(Color(0xFF1A1917), contrastingOnColor(Color(0xFFE6E4DE)))

        assertFalse(resolveEffectiveDarkTheme(ThemeMode.Light, systemDark = false, customBackgroundHex = ""))
        assertTrue(resolveEffectiveDarkTheme(ThemeMode.Light, systemDark = false, customBackgroundHex = "#0B0D12"))
        assertFalse(resolveEffectiveDarkTheme(ThemeMode.Dark, systemDark = true, customBackgroundHex = "#FAF9F5"))
    }

    @Test
    fun resolvesPresetsAndDerivesCustomDarkAndLightCanvasSurfaces() {
        val slateDark = resolveAgyPalette(
            darkTheme = true,
            accentPreset = AccentPreset.Blue,
            backgroundPreset = BackgroundPreset.Slate,
        )
        assertEquals(Color(0xFF63A4F5), slateDark.accent)
        assertEquals(Color(0xFF1A1917), slateDark.onAccent)
        assertEquals(Color(0xFF12161E), slateDark.bgCanvas)
        assertEquals(Color(0xFF0D1017), slateDark.bgSidebar)

        val customLight = resolveAgyPalette(
            darkTheme = false,
            customAccentHex = "#E6E4DE",
            customBackgroundHex = "#F4F0E8",
        )
        assertEquals(Color(0xFFE6E4DE), customLight.accent)
        assertEquals(Color(0xFF1A1917), customLight.onAccent)
        assertEquals(Color(0xFFF4F0E8), customLight.bgCanvas)
        assertEquals(Color(0xFF1A1917), customLight.textPrimary)

        val customDark = resolveAgyPalette(
            darkTheme = true,
            customAccentHex = "#2B6CB0",
            customBackgroundHex = "#05070A",
        )
        assertEquals(Color(0xFF2B6CB0), customDark.accent)
        assertEquals(Color.White, customDark.onAccent)
        assertEquals(Color(0xFF05070A), customDark.bgCanvas)
        assertEquals(Color(0xFFECEAE4), customDark.textPrimary)

        val autoDark = resolveAgyPalette(
            darkTheme = false,
            accentPreset = AccentPreset.Blue,
            customBackgroundHex = "#0B0D12",
        )
        assertEquals(Color(0xFF63A4F5), autoDark.accent)
        assertEquals(Color(0xFF1A1917), autoDark.onAccent)
        assertEquals(AgyDarkPalette.diffAddBg, autoDark.diffAddBg)
        assertEquals(Color(0xFFECEAE4), autoDark.textPrimary)
    }

    @Test
    fun storeLoadsPersistsAndClearsAppearanceColorPreferences() {
        val storage = InMemoryAppearanceStorage(
            PersistedAppPreferences(
                accentPreset = "violet",
                customAccentHex = "#123456",
                backgroundPreset = "sepia",
                customBackgroundHex = "#0a0b0c",
            ),
        )
        val store = AgyAppStore(storage = storage)
        assertEquals(AccentPreset.Violet, store.state.value.accentPreset)
        assertEquals("#123456", store.state.value.customAccentHex)
        assertEquals(BackgroundPreset.Sepia, store.state.value.backgroundPreset)
        assertEquals("#0A0B0C", store.state.value.customBackgroundHex)

        // Switching to a preset clears any custom hex override
        store.setAccentPreset(AccentPreset.Emerald)
        store.setBackgroundPreset(BackgroundPreset.Neutral)
        assertEquals("", store.state.value.customAccentHex)
        assertEquals("", store.state.value.customBackgroundHex)
        assertEquals("emerald", storage.prefs.accentPreset)
        assertEquals("neutral", storage.prefs.backgroundPreset)

        // Malformed custom hex is ignored safely; valid hex normalizes and persists
        store.setCustomAccentHex("not-hex")
        assertEquals("", store.state.value.customAccentHex)
        store.setCustomAccentHex("abcdef")
        store.setCustomBackgroundHex("#102030")
        assertEquals("#ABCDEF", store.state.value.customAccentHex)
        assertEquals("#102030", store.state.value.customBackgroundHex)
        assertEquals("#ABCDEF", storage.prefs.customAccentHex)
        assertEquals("#102030", storage.prefs.customBackgroundHex)
    }
}
