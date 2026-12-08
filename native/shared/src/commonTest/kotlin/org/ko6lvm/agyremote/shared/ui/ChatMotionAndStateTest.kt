package org.ko6lvm.agyremote.shared.ui

import org.ko6lvm.agyremote.shared.model.NormalizedBlock
import org.ko6lvm.agyremote.shared.model.TurnMessage
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class ChatMotionAndStateTest {
    @Test
    fun stableMessageKeysStayConstantAcrossStreamingChunksAndDeduplicateBlankIds() {
        val m1 = TurnMessage(id = "msg-1", role = "user", text = "hi")
        val m2Start = TurnMessage(id = "", role = "assistant", timestamp = "2026-12-08T01:00:00Z", text = "Hel")
        val m2Chunk = m2Start.copy(
            text = "Hello world",
            blocks = listOf(NormalizedBlock(type = "prose", markdown = "Hello world")),
        )
        val sw1 = TurnMessage(id = "", role = "provider_switch", fromProvider = "agy", toProvider = "opencode")
        val sw2 = TurnMessage(id = "", role = "provider_switch", fromProvider = "agy", toProvider = "opencode")
        val anon1 = TurnMessage(id = "", role = "assistant", text = "first")
        val anon2 = TurnMessage(id = "", role = "assistant", text = "second")

        val keys1 = computeStableMessageKeys(listOf(m1, m2Start, sw1, sw2, anon1, anon2))
        val keys2 = computeStableMessageKeys(listOf(m1, m2Chunk, sw1, sw2, anon1, anon2))

        assertEquals(keys1, keys2)
        assertEquals(keys1.size, keys1.toSet().size)
        assertEquals("id:msg-1", keys1[0])
        assertEquals("ts:assistant:2026-12-08T01:00:00Z", keys1[1])
        assertTrue(keys1[2] != keys1[3])
    }

    @Test
    fun lazyListDistanceFromBottomUsesTruePixelDistance() {
        assertEquals(0f, computeLazyListDistanceFromBottomPx(0, true, -1, 0, 800, 24))
        assertEquals(0f, computeLazyListDistanceFromBottomPx(5, false, 4, 700, 800, 24))
        assertEquals(Float.MAX_VALUE, computeLazyListDistanceFromBottomPx(5, true, 3, 780, 800, 24))

        // Last item visible: bottom of content = 796 + 24 = 820, viewportEnd = 800 -> 20px from bottom
        val dist20 = computeLazyListDistanceFromBottomPx(
            totalItemsCount = 5,
            canScrollForward = true,
            lastVisibleIndex = 4,
            lastVisibleEndOffset = 796,
            viewportEndOffset = 800,
            afterContentPadding = 24,
        )
        assertEquals(20f, dist20)
        assertTrue(dist20 <= 48f)

        // Last item visible but 120px still below viewport
        val dist120 = computeLazyListDistanceFromBottomPx(
            totalItemsCount = 5,
            canScrollForward = true,
            lastVisibleIndex = 4,
            lastVisibleEndOffset = 896,
            viewportEndOffset = 800,
            afterContentPadding = 24,
        )
        assertEquals(120f, dist120)
        assertFalse(dist120 <= 48f)
    }

    @Test
    fun maxDisclosureScrollDownClampsHeaderAtMinTopMargin() {
        assertEquals(0f, computeMaxDisclosureScrollDownPx(null, 100f, 32f))
        // Header is already 20px from viewport top (< 32px min margin) -> must not scroll down at all
        assertEquals(0f, computeMaxDisclosureScrollDownPx(120f, 100f, 32f))
        // Header is 200px below viewport top with 32px min margin -> at most 168px scroll down
        assertEquals(168f, computeMaxDisclosureScrollDownPx(300f, 100f, 32f))
    }

    @Test
    fun sessionDisclosureCachePersistsPerSessionAndEvictsLru() {
        SessionDisclosureCache.clear()
        val s1 = SessionDisclosureCache.getOrCreate("s1")
        s1["blk-1"] = true
        assertEquals(true, SessionDisclosureCache.getOrCreate("s1")["blk-1"])

        for (i in 2..25) {
            SessionDisclosureCache.getOrCreate("s$i")["k"] = true
        }
        // 24-entry LRU cap should have evicted s1 once 24 newer sessions were created
        assertFalse(SessionDisclosureCache.getOrCreate("s1").containsKey("blk-1"))
        SessionDisclosureCache.clear()
    }
}
