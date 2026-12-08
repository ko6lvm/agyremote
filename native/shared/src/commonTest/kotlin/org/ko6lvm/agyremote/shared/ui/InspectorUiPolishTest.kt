package org.ko6lvm.agyremote.shared.ui

import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.ui.unit.Density
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotEquals
import kotlin.test.assertNull

class InspectorUiPolishTest {

    @Test
    fun inspectorTabSlideSpecProducesDirectionalSlideTransitions() {
        val density = Density(density = 2f)

        val forwardSpec = inspectorTabSlideSpec(density = density, forward = true)
        assertNotEquals(EnterTransition.None, forwardSpec.targetContentEnter)
        assertNotEquals(ExitTransition.None, forwardSpec.initialContentExit)
        assertNull(forwardSpec.sizeTransform)

        val backwardSpec = inspectorTabSlideSpec(density = density, forward = false)
        assertNotEquals(EnterTransition.None, backwardSpec.targetContentEnter)
        assertNotEquals(ExitTransition.None, backwardSpec.initialContentExit)
        assertNotEquals(forwardSpec.targetContentEnter, backwardSpec.targetContentEnter)
        assertNotEquals(forwardSpec.initialContentExit, backwardSpec.initialContentExit)
    }

    @Test
    fun inspectorQuotaCopyAvoidsLegacySlashQuotaCommandText() {
        val idleCopy = inspectorSyncQuotaButtonText(syncing = false)
        val syncingCopy = inspectorSyncQuotaButtonText(syncing = true)
        val expiredPrompt = inspectorExpiredQuotaPrompt()

        assertEquals("Sync quota", idleCopy)
        assertEquals("Syncing...", syncingCopy)
        assertEquals("Sync quota to refresh", expiredPrompt)
        assertFalse(idleCopy.contains("/quota"))
        assertFalse(expiredPrompt.contains("/quota"))
    }
}
