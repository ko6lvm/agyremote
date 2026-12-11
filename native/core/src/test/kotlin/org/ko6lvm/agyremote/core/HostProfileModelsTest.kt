package org.ko6lvm.agyremote.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class HostProfileModelsTest {
    @Test
    fun roundTripsShellStateJson() {
        val state = AndroidShellState(
            activeProfileId = "p1",
            profiles = listOf(
                HostProfile(
                    id = "p1",
                    name = "Home Hub",
                    baseUrl = "https://agy.example.com",
                    extraHeaders = mapOf("CF-Access-Client-Id" to "id-1", "Cookie" to "bad"),
                    legacyToken = "tok123",
                    updatedAt = 1700000000000L,
                ),
            ),
            biometricLockEnabled = true,
            backgroundKeepAliveEnabled = false,
        )
        val encoded = HostProfileCodec.encodeShellStateJson(state)
        val decoded = HostProfileCodec.decodeShellStateJson(encoded)
        assertNotNull(decoded)
        assertEquals("p1", decoded.activeProfileId)
        assertEquals(true, decoded.biometricLockEnabled)
        assertEquals(false, decoded.backgroundKeepAliveEnabled)
        assertEquals(1, decoded.profiles.size)
        val p = decoded.profiles.first()
        assertEquals("Home Hub", p.name)
        assertEquals("https://agy.example.com", p.baseUrl)
        assertEquals(mapOf("CF-Access-Client-Id" to "id-1"), p.extraHeaders)
        assertEquals("tok123", p.legacyToken)
    }

    @Test
    fun migratesLegacyV05StateAndPrefsWithoutDuplicateUrls() {
        val legacyState = """
            {
              "baseUrl": "https://agy.example.com/",
              "token": "sid123.999999.sigabc",
              "extraHeaders": {"CF-Access-Client-Id": "cid-from-state"}
            }
        """.trimIndent()
        val legacyPrefs = """
            {
              "activeBaseUrl": "https://agy.example.com",
              "biometricLockEnabled": true,
              "backgroundKeepAliveEnabled": true,
              "profiles": [
                {
                  "id": "legacy-1",
                  "label": "Workstation",
                  "baseUrl": "https://agy.example.com",
                  "token": "older-tok",
                  "extraHeaders": {"CF-Access-Client-Id": "cid-from-prefs"},
                  "lastUsedAt": 12345
                },
                {
                  "id": "legacy-2",
                  "label": "Localhost",
                  "baseUrl": "http://127.0.0.1:5003",
                  "token": "local-tok",
                  "extraHeaders": {},
                  "lastUsedAt": 10000
                }
              ]
            }
        """.trimIndent()

        val migrated = HostProfileCodec.migrateFromLegacyV05State(legacyState, legacyPrefs, nowMillis = 99999L)
        assertNotNull(migrated)
        assertEquals("legacy-1", migrated.activeProfileId)
        assertTrue(migrated.biometricLockEnabled)
        assertTrue(migrated.backgroundKeepAliveEnabled)
        assertEquals(2, migrated.profiles.size)
        val active = migrated.activeProfile()
        assertNotNull(active)
        assertEquals("Workstation", active.name)
        assertEquals("sid123.999999.sigabc", active.legacyToken)
        assertEquals("cid-from-state", active.extraHeaders["CF-Access-Client-Id"])
    }

    @Test
    fun returnsNullWhenLegacyDataIsEmpty() {
        assertNull(HostProfileCodec.migrateFromLegacyV05State(null, null))
        assertNull(HostProfileCodec.decodeShellStateJson(""))
    }
}
