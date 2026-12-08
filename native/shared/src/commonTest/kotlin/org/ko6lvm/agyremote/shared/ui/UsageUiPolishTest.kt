package org.ko6lvm.agyremote.shared.ui

import org.ko6lvm.agyremote.shared.model.ProjectInfo
import org.ko6lvm.agyremote.shared.model.UsageChatRow
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class UsageUiPolishTest {
    @Test
    fun presetWindowsAndPoolOptionsMatchWebMaterialOne() {
        assertEquals(listOf("30m", "1h", "5h", "24h", "7d"), USAGE_PRESET_WINDOWS)
        assertEquals(
            listOf(
                "all" to "All",
                "gemini" to "Gemini",
                "claude" to "Claude",
                "monitors" to "Safety Monitors",
                "untagged" to "Untagged",
            ),
            USAGE_POOL_OPTIONS,
        )
        assertEquals("Pool: All", formatPoolFilterLabel("all"))
        assertEquals("Pool: Safety Monitors", formatPoolFilterLabel("monitors"))
        assertEquals("Pool: Untagged", formatPoolFilterLabel("untagged"))
    }

    @Test
    fun projectFilterOptionsDeduplicateHideRetiredAndIncludeUnassigned() {
        val projects = listOf(
            ProjectInfo(id = "p1", name = "agyremote"),
            ProjectInfo(id = "p2", name = "retired-proj", hidden = true),
            ProjectInfo(id = "p3", name = "merged-proj", mergedIntoId = "p1"),
        )
        val chats = listOf(
            UsageChatRow(cid = "c1", projectName = "agyremote"),
            UsageChatRow(cid = "c2", projectName = "mobile-app"),
        )
        val options = buildProjectFilterOptions(projects, chats, selectedProject = "all")
        assertEquals(
            listOf(
                "all" to "All",
                "agyremote" to "agyremote",
                "mobile-app" to "mobile-app",
                "__none__" to "Unassigned / none",
            ),
            options,
        )
        assertEquals("Project: All", formatProjectFilterLabel("all"))
        assertEquals("Project: Unassigned", formatProjectFilterLabel("__none__"))
        assertEquals("Project: agyremote", formatProjectFilterLabel("agyremote"))
    }

    @Test
    fun quotaRefreshCopyHasNoStaleSlashQuota() {
        val expired = formatQuotaRefreshText(
            windowExpired = true,
            windowActive = false,
            monitorCalls = 0,
            burnLabel = "$1.00 / hr",
        )
        assertEquals("Sync quota to refresh", expired)
        assertFalse(expired.contains("/quota"))

        assertEquals(
            "Idle",
            formatQuotaRefreshText(
                windowExpired = false,
                windowActive = false,
                monitorCalls = 3,
                burnLabel = "$1.00 / hr",
            ),
        )
        assertEquals(
            "$2.50 · Mon 4",
            formatQuotaRefreshText(
                windowExpired = false,
                windowActive = true,
                monitorCalls = 4,
                burnLabel = "$2.50",
            ),
        )
    }

    @Test
    fun apiPathReflectsActiveFilters() {
        val path = buildUsageApiPath(
            window = "7d",
            until = "2026-12-08T00:00:00Z",
            group = "flat",
            pool = "untagged",
            project = "__none__",
            device = "node-1",
            searchQuery = "  quota  ",
            sortBy = "tokens",
            sortDir = "asc",
        )
        assertTrue(path.startsWith("/api/usage?"))
        assertTrue("since=7d" in path)
        assertTrue("until=2026-12-08T00:00:00Z" in path)
        assertTrue("group=flat" in path)
        assertTrue("pool=untagged" in path)
        assertTrue("project=__none__" in path)
        assertTrue("device=node-1" in path)
        assertTrue("q=quota" in path)
        assertTrue("sort=tokens" in path)
        assertTrue("dir=asc" in path)
    }
}
