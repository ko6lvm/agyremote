package org.ko6lvm.agyremote.shared.ui

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class CommandPaletteTest {
    private val sampleItems = listOf(
        CommandPaletteItem(
            id = "sub",
            title = "Open Settings",
            subtitle = "Adjust preferences and appearance",
            category = "Actions",
            onExecute = {},
        ),
        CommandPaletteItem(
            id = "cat",
            title = "New conversation",
            subtitle = "Create a new chat session",
            category = "Swarm",
            onExecute = {},
        ),
        CommandPaletteItem(
            id = "boundary",
            title = "Open Swarm board",
            subtitle = "Inspect multi-agent team",
            category = "Inspector",
            onExecute = {},
        ),
        CommandPaletteItem(
            id = "prefix",
            title = "Swarm roster graph",
            subtitle = "View active agents",
            category = "Inspector",
            onExecute = {},
        ),
        CommandPaletteItem(
            id = "mid-title",
            title = "Unswarmed note",
            subtitle = "Regular note",
            category = "Chats",
            onExecute = {},
        ),
    )

    @Test
    fun emptyOrBlankQueryReturnsAllItemsInOriginalOrder() {
        assertEquals(sampleItems.map { it.id }, filterCommandPaletteItems("", sampleItems).map { it.id })
        assertEquals(sampleItems.map { it.id }, filterCommandPaletteItems("   ", sampleItems).map { it.id })
    }

    @Test
    fun ranksPrefixWordBoundarySubstringAndCategoryCaseInsensitively() {
        val ranked = filterCommandPaletteItems("  SWARM ", sampleItems).map { it.id }
        assertEquals(listOf("prefix", "boundary", "mid-title", "cat"), ranked)
    }

    @Test
    fun matchesFuzzySubsequenceAndReturnsEmptyWhenUnmatched() {
        val items = listOf(
            CommandPaletteItem(
                id = "insp-term",
                title = "Inspector: Terminal",
                subtitle = "Switch workspace inspector",
                category = "Inspector",
                onExecute = {},
            ),
            CommandPaletteItem(
                id = "theme-dark",
                title = "Theme: Dark",
                subtitle = "Switch appearance",
                category = "Theme",
                onExecute = {},
            ),
        )
        val fuzzy = filterCommandPaletteItems("interm", items).map { it.id }
        assertEquals(listOf("insp-term"), fuzzy)

        val none = filterCommandPaletteItems("zzzzqqq", items)
        assertTrue(none.isEmpty())
    }
}
