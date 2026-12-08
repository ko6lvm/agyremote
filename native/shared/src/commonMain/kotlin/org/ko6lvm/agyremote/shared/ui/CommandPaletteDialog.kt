package org.ko6lvm.agyremote.shared.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import org.ko6lvm.agyremote.shared.ui.components.AgyIconButton
import org.ko6lvm.agyremote.shared.ui.components.AgyIcons
import org.ko6lvm.agyremote.shared.ui.components.AgySearchInput
import org.ko6lvm.agyremote.shared.ui.components.AnimatedDialogContent
import org.ko6lvm.agyremote.shared.ui.theme.LocalAgyFonts
import org.ko6lvm.agyremote.shared.ui.theme.LocalAgyPalette

data class CommandPaletteItem(
    val id: String,
    val title: String,
    val subtitle: String,
    val category: String,
    val shortcut: String = "",
    val onExecute: () -> Unit,
)

fun filterCommandPaletteItems(
    query: String,
    items: List<CommandPaletteItem>,
): List<CommandPaletteItem> {
    val q = query.trim().lowercase()
    if (q.isEmpty()) return items

    fun fuzzyGapScore(haystack: String, needle: String): Int {
        var ni = 0
        var firstHit = -1
        var lastHit = -1
        for (hi in haystack.indices) {
            if (haystack[hi] == needle[ni]) {
                if (firstHit == -1) firstHit = hi
                lastHit = hi
                ni += 1
                if (ni == needle.length) {
                    val spread = (lastHit - firstHit + 1) - needle.length
                    return (30 - spread).coerceAtLeast(1)
                }
            }
        }
        return 0
    }

    val scored = ArrayList<Triple<Int, Int, CommandPaletteItem>>()
    items.forEachIndexed { idx, item ->
        val t = item.title.lowercase()
        val s = item.subtitle.lowercase()
        val c = item.category.lowercase()
        val score = when {
            t.startsWith(q) -> 120
            t.contains(" $q") || t.contains("/$q") || t.contains("-$q") || t.contains("_$q") -> 95
            t.contains(q) -> 75
            c.startsWith(q) || s.startsWith(q) -> 60
            s.contains(q) || c.contains(q) -> 45
            else -> fuzzyGapScore("$t $s", q)
        }
        if (score > 0) {
            scored.add(Triple(score, idx, item))
        }
    }
    scored.sortWith(compareByDescending<Triple<Int, Int, CommandPaletteItem>> { it.first }.thenBy { it.second })
    return scored.map { it.third }
}

@Composable
fun CommandPaletteDialog(
    items: List<CommandPaletteItem>,
    onDismiss: () -> Unit,
) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    var query by remember { mutableStateOf("") }
    var selectedIdx by remember { mutableIntStateOf(0) }
    val filtered = remember(query, items) { filterCommandPaletteItems(query, items) }
    val listState = rememberLazyListState()
    val focusRequester = remember { FocusRequester() }

    LaunchedEffect(Unit) {
        runCatching { focusRequester.requestFocus() }
    }
    LaunchedEffect(filtered.size) {
        selectedIdx = 0
    }
    LaunchedEffect(selectedIdx, filtered.size) {
        if (filtered.isNotEmpty() && selectedIdx in filtered.indices) {
            listState.animateScrollToItem(selectedIdx)
        }
    }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        AnimatedDialogContent {
            Surface(
                color = palette.bgPopover,
                shape = RoundedCornerShape(14.dp),
                border = BorderStroke(1.dp, palette.border),
                modifier = Modifier
                    .padding(horizontal = 16.dp, vertical = 24.dp)
                    .widthIn(max = 560.dp)
                    .fillMaxWidth()
                    .heightIn(max = 460.dp)
                    .onPreviewKeyEvent { evt ->
                        if (evt.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
                        when (evt.key) {
                            Key.Escape -> {
                                onDismiss()
                                true
                            }
                            Key.DirectionDown -> {
                                if (filtered.isNotEmpty()) {
                                    selectedIdx = (selectedIdx + 1) % filtered.size
                                }
                                true
                            }
                            Key.DirectionUp -> {
                                if (filtered.isNotEmpty()) {
                                    selectedIdx = if (selectedIdx <= 0) filtered.lastIndex else selectedIdx - 1
                                }
                                true
                            }
                            Key.Enter, Key.NumPadEnter -> {
                                val chosen = filtered.getOrNull(selectedIdx)
                                if (chosen != null) {
                                    onDismiss()
                                    chosen.onExecute()
                                    true
                                } else false
                            }
                            else -> false
                        }
                    },
            ) {
                Column(modifier = Modifier.fillMaxWidth()) {
                    Row(
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        AgySearchInput(
                            value = query,
                            onValueChange = { query = it },
                            placeholder = "Jump to chat, project, device, view, or action...",
                            modifier = Modifier.weight(1f).focusRequester(focusRequester),
                        )
                        AgyIconButton(
                            icon = AgyIcons.Close,
                            contentDescription = "Close command palette",
                            size = 30.dp,
                            iconSize = 15.dp,
                            onClick = onDismiss,
                        )
                    }
                    HorizontalDivider(color = palette.borderSubtle)

                    if (filtered.isEmpty()) {
                        Box(
                            modifier = Modifier.fillMaxWidth().padding(24.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text(
                                text = "No matching commands",
                                fontSize = 13.sp,
                                color = palette.textMuted,
                            )
                        }
                    } else {
                        LazyColumn(
                            state = listState,
                            modifier = Modifier.fillMaxWidth().weight(1f, fill = false).padding(vertical = 6.dp, horizontal = 8.dp),
                            verticalArrangement = Arrangement.spacedBy(3.dp),
                        ) {
                            itemsIndexed(filtered, key = { _, item -> item.id }) { idx, item ->
                                val isSelected = idx == selectedIdx
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clip(RoundedCornerShape(8.dp))
                                        .background(if (isSelected) palette.bgSurfaceHover else Color.Transparent)
                                        .clickable {
                                            onDismiss()
                                            item.onExecute()
                                        }
                                        .padding(horizontal = 10.dp, vertical = 8.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    Surface(
                                        color = palette.bgSidebar,
                                        shape = RoundedCornerShape(5.dp),
                                        border = BorderStroke(1.dp, palette.borderSubtle),
                                    ) {
                                        Text(
                                            text = item.category,
                                            fontSize = 10.5.sp,
                                            color = palette.textMuted,
                                            modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
                                        )
                                    }
                                    Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                                        Text(
                                            text = item.title,
                                            fontSize = 13.sp,
                                            fontWeight = FontWeight.Medium,
                                            color = palette.textPrimary,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                        )
                                        if (item.subtitle.isNotBlank()) {
                                            Text(
                                                text = item.subtitle,
                                                fontSize = 11.5.sp,
                                                color = palette.textMuted,
                                                maxLines = 1,
                                                overflow = TextOverflow.Ellipsis,
                                            )
                                        }
                                    }
                                    if (item.shortcut.isNotBlank()) {
                                        Surface(
                                            color = palette.bgSurface,
                                            shape = RoundedCornerShape(5.dp),
                                            border = BorderStroke(1.dp, palette.borderSubtle),
                                        ) {
                                            Text(
                                                text = item.shortcut,
                                                fontSize = 10.5.sp,
                                                fontFamily = fonts.mono,
                                                color = palette.textSecondary,
                                                modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
