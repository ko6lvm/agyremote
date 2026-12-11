package org.ko6lvm.agyremote.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class HapticKindTest {
    @Test
    fun roundTripsAllWireKeysUniquely() {
        assertEquals(12, HapticKind.entries.size)
        val seenKeys = mutableSetOf<String>()
        for (kind in HapticKind.entries) {
            assertTrue(kind.wireKey.isNotBlank(), "wireKey should not be blank for $kind")
            assertEquals(kind.wireKey.lowercase(), kind.wireKey)
            assertTrue(seenKeys.add(kind.wireKey), "duplicate wireKey: ${kind.wireKey}")
            assertEquals(kind, HapticKind.fromKey(kind.wireKey))
        }
    }

    @Test
    fun normalizesWhitespaceCaseAndRejectsUnknownKeys() {
        assertEquals(HapticKind.CONFIRM, HapticKind.fromKey("  CONFIRM  "))
        assertEquals(HapticKind.STREAM_TICK, HapticKind.fromKey("Stream_Tick"))
        assertEquals(HapticKind.THRESHOLD_ACTIVATE, HapticKind.fromKey("\tthreshold_activate\n"))

        assertNull(HapticKind.fromKey(null))
        assertNull(HapticKind.fromKey(""))
        assertNull(HapticKind.fromKey("   "))
        assertNull(HapticKind.fromKey("unknown"))
        assertNull(HapticKind.fromKey("vibrate"))
    }
}
