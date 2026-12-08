package org.ko6lvm.agyremote.shared.ui

import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.ui.unit.Density
import org.ko6lvm.agyremote.shared.ui.components.agyViewTransitionSpec
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotEquals
import kotlin.test.assertNull

class ShellPrimitivesAndFooterTest {

    @Test
    fun viewTransitionSpecUsesEntranceOnlyAndHonorsPredictiveBackSkip() {
        val density = Density(density = 2f)

        val animated = agyViewTransitionSpec(density = density, skipAnimation = false)
        assertNotEquals(EnterTransition.None, animated.targetContentEnter)
        assertEquals(ExitTransition.None, animated.initialContentExit)
        assertNull(animated.sizeTransform)

        val skipped = agyViewTransitionSpec(density = density, skipAnimation = true)
        assertEquals(EnterTransition.None, skipped.targetContentEnter)
        assertEquals(ExitTransition.None, skipped.initialContentExit)
        assertNull(skipped.sizeTransform)
    }
}
