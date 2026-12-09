package org.ko6lvm.agyremote.shared.ui

import androidx.compose.ui.graphics.Color
import org.ko6lvm.agyremote.shared.model.SwarmBoardMessage
import org.ko6lvm.agyremote.shared.model.SwarmMember
import org.ko6lvm.agyremote.shared.model.SwarmStateResponse
import org.ko6lvm.agyremote.shared.ui.theme.AgyPalette
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin

const val SWARM_COLLAPSE_MIN_LINES = 14
const val SWARM_COLLAPSE_MIN_CHARS = 900
const val SWARM_COLLAPSE_PREVIEW_LINES = 10
const val SWARM_COLLAPSE_PREVIEW_CHARS = 600

enum class SwarmColorSlot {
    Coordinator,
    Worker0,
    Worker1,
    Worker2,
    Worker3,
}

data class SwarmCollapseInfo(
    val collapsible: Boolean,
    val lineCount: Int,
    val charCount: Int,
)

data class SwarmGraphNode(
    val name: String,
    val role: String,
    val status: String,
    val wakeMode: String,
    val killed: Boolean,
    val modelLabel: String,
    val workspaceMode: String,
    val conversationId: String,
    val lastReadSeq: Int,
    val totalPostCount: Int,
    val colorSlot: SwarmColorSlot,
    val x: Float,
    val y: Float,
    val w: Float,
    val h: Float,
    val seen: Boolean,
    val postCountUpToSeq: Int,
    val isActiveSender: Boolean,
    val isActiveTarget: Boolean,
)

data class SwarmGraphEdge(
    val key: String,
    val src: String,
    val dst: String,
    val srcColorSlot: SwarmColorSlot,
    val count: Int,
    val briefCount: Int,
    val lastSeq: Int,
    val isActive: Boolean,
    val isBroadcast: Boolean,
    val hasReverse: Boolean,
    val seqs: List<Int>,
)

data class SwarmGraphSnapshot(
    val width: Float,
    val height: Float,
    val isLive: Boolean,
    val latestSeq: Int,
    val effectiveSeq: Int,
    val activeIndex: Int,
    val totalMessages: Int,
    val activeMsg: SwarmBoardMessage?,
    val nodes: List<SwarmGraphNode>,
    val nodeByName: Map<String, SwarmGraphNode>,
    val edges: List<SwarmGraphEdge>,
)

fun swarmAgentColorSlot(name: String, role: String = "worker"): SwarmColorSlot {
    if (role == "coordinator" || name == "coordinator") return SwarmColorSlot.Coordinator
    var h = 0u
    for (ch in name) {
        h = h * 31u + ch.code.toUInt()
    }
    return when ((h % 4u).toInt()) {
        0 -> SwarmColorSlot.Worker0
        1 -> SwarmColorSlot.Worker1
        2 -> SwarmColorSlot.Worker2
        else -> SwarmColorSlot.Worker3
    }
}

fun swarmColorSlotToPalette(slot: SwarmColorSlot, palette: AgyPalette): Color = when (slot) {
    SwarmColorSlot.Coordinator -> palette.accent
    SwarmColorSlot.Worker0 -> palette.green
    SwarmColorSlot.Worker1 -> palette.blue
    SwarmColorSlot.Worker2 -> palette.amber
    SwarmColorSlot.Worker3 -> palette.purple
}

fun getSwarmCollapseInfo(rawText: String): SwarmCollapseInfo {
    val norm = rawText.replace("\r\n", "\n").replace("\r", "\n").trim()
    val lineCount = if (norm.isEmpty()) 0 else norm.split("\n").size
    val charCount = norm.length
    val collapsible = lineCount >= SWARM_COLLAPSE_MIN_LINES || charCount >= SWARM_COLLAPSE_MIN_CHARS
    return SwarmCollapseInfo(collapsible = collapsible, lineCount = lineCount, charCount = charCount)
}

fun buildSwarmPreviewMarkdown(rawText: String): String {
    val norm = rawText.replace("\r\n", "\n").replace("\r", "\n").trim()
    if (norm.isEmpty()) return ""
    val lines = norm.split("\n")
    var preview = lines.take(SWARM_COLLAPSE_PREVIEW_LINES).joinToString("\n")
    var truncated = lines.size > SWARM_COLLAPSE_PREVIEW_LINES
    if (preview.length > SWARM_COLLAPSE_PREVIEW_CHARS) {
        var cut = preview.substring(0, SWARM_COLLAPSE_PREVIEW_CHARS)
        val lastBreak = max(cut.lastIndexOf('\n'), cut.lastIndexOf(' '))
        if (lastBreak > (SWARM_COLLAPSE_PREVIEW_CHARS * 0.6).toInt()) {
            cut = cut.substring(0, lastBreak)
        }
        preview = cut.trimEnd()
        truncated = true
    }
    val fenceRe = Regex("^\\s*(```+|~~~+)(.*)$")
    var openFence: String? = null
    for (ln in preview.split("\n")) {
        val tln = ln.trim()
        if (openFence == null) {
            val m = fenceRe.find(tln) ?: continue
            val marker = m.groupValues[1]
            val rest = m.groupValues[2]
            if (marker[0] == '`' && '`' in rest) continue
            openFence = marker
        } else if (tln.length >= openFence.length && tln.all { it == openFence[0] }) {
            openFence = null
        }
    }
    if (openFence != null) {
        return "$preview\n$openFence"
    }
    return if (truncated) "$preview…" else preview
}

private val SWARM_SHORT_TIME_RE = Regex("\\b(\\d{2}:\\d{2}(?::\\d{2})?)\\b")

fun formatSwarmShortTime(timeStr: String): String {
    val trimmed = timeStr.trim()
    if (trimmed.isEmpty()) return ""
    return SWARM_SHORT_TIME_RE.find(trimmed)?.groupValues?.getOrNull(1) ?: trimmed
}

fun stepSwarmSeq(messages: List<SwarmBoardMessage>, currentPlaybackSeq: Int?, delta: Int): Int? {
    val sorted = messages.sortedBy { it.seq }
    if (sorted.isEmpty()) return null
    val lastIdx = sorted.lastIndex
    val curIdx = if (currentPlaybackSeq == null) {
        lastIdx
    } else {
        val found = sorted.indexOfFirst { it.seq >= currentPlaybackSeq }
        if (found < 0) lastIdx else found
    }
    val nextIdx = (curIdx + delta).coerceIn(0, lastIdx)
    return if (nextIdx >= lastIdx && delta > 0) null else sorted[nextIdx].seq
}

private data class MutableGraphNode(
    val name: String,
    val role: String,
    val status: String,
    val wakeMode: String,
    val killed: Boolean,
    val modelLabel: String,
    val workspaceMode: String,
    val conversationId: String,
    val lastReadSeq: Int,
    val totalPostCount: Int,
    val colorSlot: SwarmColorSlot,
    val x: Float,
    val y: Float,
    val w: Float,
    val h: Float,
    var seen: Boolean,
    var postCountUpToSeq: Int = 0,
    var isActiveSender: Boolean = false,
    var isActiveTarget: Boolean = false,
)

private data class MutableGraphEdge(
    val key: String,
    val src: String,
    val dst: String,
    val srcColorSlot: SwarmColorSlot,
    var count: Int = 0,
    var briefCount: Int = 0,
    var lastSeq: Int = 0,
    var isActive: Boolean = false,
    var isBroadcast: Boolean = false,
    val seqs: MutableList<Int> = mutableListOf(),
)

fun buildSwarmGraphSnapshot(
    swarm: SwarmStateResponse,
    maxSeq: Int? = null,
): SwarmGraphSnapshot {
    val width = 460f
    val height = 280f
    val cx = width / 2f
    val cy = height / 2f

    val allMessages = swarm.messages.sortedBy { it.seq }
    val latestSeq = allMessages.lastOrNull()?.seq ?: 0
    val isLive = maxSeq == null

    var activeIndex = -1
    var effectiveSeq = 0
    if (allMessages.isNotEmpty()) {
        if (isLive) {
            activeIndex = allMessages.lastIndex
            effectiveSeq = latestSeq
        } else {
            for (i in allMessages.indices) {
                if (allMessages[i].seq <= maxSeq) activeIndex = i
            }
            if (activeIndex >= 0) effectiveSeq = allMessages[activeIndex].seq
        }
    }
    val activeMsg = if (activeIndex >= 0) allMessages[activeIndex] else null
    val visibleMessages = if (activeIndex >= 0) allMessages.subList(0, activeIndex + 1) else emptyList()

    val memberOrder = mutableListOf<SwarmMember>()
    val seenNames = mutableSetOf<String>()
    for (m in swarm.members) {
        if (m.name.isBlank() || !seenNames.add(m.name)) continue
        memberOrder.add(m)
    }
    for (msg in allMessages) {
        if (msg.agent.isBlank() || !seenNames.add(msg.agent)) continue
        memberOrder.add(
            SwarmMember(
                name = msg.agent,
                role = msg.role.ifBlank { if (msg.agent == "coordinator") "coordinator" else "worker" },
                modelLabel = msg.modelLabel,
                status = "stopped",
            ),
        )
    }

    val coordMember = memberOrder.firstOrNull { it.role == "coordinator" || it.name == "coordinator" }
    val workerMembers = memberOrder.filter { it !== coordMember }
    val nodeH = 28f
    fun calcNodeW(name: String): Float {
        val dispLen = min(name.length, 14) + 1
        return max(92f, min(138f, (42f + dispLen * 6.5f).roundToInt().toFloat()))
    }

    val mutableNodes = mutableListOf<MutableGraphNode>()
    val nodeMap = LinkedHashMap<String, MutableGraphNode>()
    fun pushNode(m: SwarmMember, x: Float, y: Float) {
        val role = m.role.ifBlank { if (m.name == "coordinator") "coordinator" else "worker" }
        val node = MutableGraphNode(
            name = m.name,
            role = role,
            status = m.status.ifBlank { "stopped" },
            wakeMode = m.wakeMode,
            killed = m.killed || m.status == "killed",
            modelLabel = m.modelLabel,
            workspaceMode = m.workspaceMode.ifBlank { "inherit" },
            conversationId = m.conversationId,
            lastReadSeq = m.lastReadSeq,
            totalPostCount = m.postCount,
            colorSlot = swarmAgentColorSlot(m.name, role),
            x = (x * 10f).roundToInt() / 10f,
            y = (y * 10f).roundToInt() / 10f,
            w = calcNodeW(m.name),
            h = nodeH,
            seen = isLive || role == "coordinator" || m.name == "coordinator",
        )
        mutableNodes.add(node)
        nodeMap[node.name] = node
    }

    when (memberOrder.size) {
        0 -> Unit
        1 -> pushNode(memberOrder[0], cx, cy)
        2 -> {
            val first = coordMember ?: memberOrder[0]
            val second = memberOrder.first { it !== first }
            pushNode(first, 120f, cy)
            pushNode(second, 340f, cy)
        }
        else -> {
            val rx = 156f
            val ry = 98f
            if (coordMember != null) {
                pushNode(coordMember, cx, cy)
                workerMembers.forEachIndexed { idx, m ->
                    val angle = -PI / 2.0 + (idx * PI * 2.0) / workerMembers.size
                    pushNode(m, (cx + rx * cos(angle)).toFloat(), (cy + ry * sin(angle)).toFloat())
                }
            } else {
                memberOrder.forEachIndexed { idx, m ->
                    val angle = -PI / 2.0 + (idx * PI * 2.0) / memberOrder.size
                    pushNode(m, (cx + rx * cos(angle)).toFloat(), (cy + ry * sin(angle)).toFloat())
                }
            }
        }
    }

    val edgeMap = LinkedHashMap<String, MutableGraphEdge>()
    for (msg in visibleMessages) {
        val srcNode = nodeMap[msg.agent] ?: continue
        srcNode.seen = true
        srcNode.postCountUpToSeq += 1
        val isStepActive = activeMsg != null && msg.seq == activeMsg.seq
        if (isStepActive) srcNode.isActiveSender = true

        val directTargets = LinkedHashSet<String>()
        var hasAllBroadcast = false
        for (raw in msg.mentions) {
            val t = raw.trim()
            if (t.isEmpty()) continue
            if (t == "all") {
                hasAllBroadcast = true
            } else if (t != msg.agent && nodeMap.containsKey(t)) {
                directTargets.add(t)
            }
        }

        val resolvedTargets = mutableListOf<Pair<String, Boolean>>()
        for (t in directTargets) {
            resolvedTargets.add(t to false)
        }
        if (hasAllBroadcast) {
            for (n in mutableNodes) {
                if (n.name != msg.agent && n.name !in directTargets) {
                    resolvedTargets.add(n.name to true)
                }
            }
        }

        for ((dstName, broadcast) in resolvedTargets) {
            val dstNode = nodeMap[dstName] ?: continue
            if (!broadcast) dstNode.seen = true
            if (isStepActive) dstNode.isActiveTarget = true

            val key = "${msg.agent}->$dstName"
            val edge = edgeMap.getOrPut(key) {
                MutableGraphEdge(
                    key = key,
                    src = msg.agent,
                    dst = dstName,
                    srcColorSlot = srcNode.colorSlot,
                    isBroadcast = broadcast,
                )
            }
            edge.count += 1
            if (msg.kind == "brief") edge.briefCount += 1
            edge.lastSeq = msg.seq
            if (!broadcast) edge.isBroadcast = false
            if (isStepActive) {
                edge.isActive = true
                edge.isBroadcast = broadcast
            }
            edge.seqs.add(msg.seq)
        }
    }

    val finalNodes = mutableNodes.map { n ->
        SwarmGraphNode(
            name = n.name,
            role = n.role,
            status = n.status,
            wakeMode = n.wakeMode,
            killed = n.killed,
            modelLabel = n.modelLabel,
            workspaceMode = n.workspaceMode,
            conversationId = n.conversationId,
            lastReadSeq = n.lastReadSeq,
            totalPostCount = n.totalPostCount,
            colorSlot = n.colorSlot,
            x = n.x,
            y = n.y,
            w = n.w,
            h = n.h,
            seen = n.seen,
            postCountUpToSeq = n.postCountUpToSeq,
            isActiveSender = n.isActiveSender,
            isActiveTarget = n.isActiveTarget,
        )
    }
    val finalNodeMap = finalNodes.associateBy { it.name }
    val finalEdges = edgeMap.values.map { e ->
        SwarmGraphEdge(
            key = e.key,
            src = e.src,
            dst = e.dst,
            srcColorSlot = e.srcColorSlot,
            count = e.count,
            briefCount = e.briefCount,
            lastSeq = e.lastSeq,
            isActive = e.isActive,
            isBroadcast = e.isBroadcast,
            hasReverse = edgeMap.containsKey("${e.dst}->${e.src}"),
            seqs = e.seqs.toList(),
        )
    }.sortedBy { if (it.isActive) 1 else 0 }

    return SwarmGraphSnapshot(
        width = width,
        height = height,
        isLive = isLive,
        latestSeq = latestSeq,
        effectiveSeq = effectiveSeq,
        activeIndex = activeIndex,
        totalMessages = allMessages.size,
        activeMsg = activeMsg,
        nodes = finalNodes,
        nodeByName = finalNodeMap,
        edges = finalEdges,
    )
}

internal fun clipPointToSwarmNode(
    node: SwarmGraphNode,
    targetX: Float,
    targetY: Float,
    pad: Float = 4f,
): Pair<Float, Float> {
    val dx = targetX - node.x
    val dy = targetY - node.y
    val hw = node.w / 2f + pad
    val hh = node.h / 2f + pad
    if (abs(dx) < 0.001f && abs(dy) < 0.001f) return node.x to node.y
    val sx = if (abs(dx) > 0.001f) hw / abs(dx) else Float.POSITIVE_INFINITY
    val sy = if (abs(dy) > 0.001f) hh / abs(dy) else Float.POSITIVE_INFINITY
    val t = min(min(sx, sy), 1f)
    return (node.x + dx * t) to (node.y + dy * t)
}
