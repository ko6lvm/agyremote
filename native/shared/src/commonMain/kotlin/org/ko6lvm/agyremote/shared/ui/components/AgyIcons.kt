package org.ko6lvm.agyremote.shared.ui.components

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathFillType
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathBuilder
import androidx.compose.ui.graphics.vector.path
import androidx.compose.ui.unit.dp

/**
 * 1:1 Lucide-style 2dp stroke vector icon set matching public/index.html SVGs.
 * Built directly with ImageVector.Builder so APK size stays tiny with zero material-icons bloat.
 */
object AgyIcons {
    private fun strokeIcon(
        name: String,
        strokeWidth: Float = 2f,
        block: PathBuilder.() -> Unit,
    ): ImageVector = ImageVector.Builder(
        name = name,
        defaultWidth = 24.dp,
        defaultHeight = 24.dp,
        viewportWidth = 24f,
        viewportHeight = 24f,
    ).apply {
        path(
            fill = null,
            stroke = SolidColor(Color.Black),
            strokeLineWidth = strokeWidth,
            strokeLineCap = StrokeCap.Round,
            strokeLineJoin = StrokeJoin.Round,
            pathFillType = PathFillType.NonZero,
            pathBuilder = block,
        )
    }.build()

    private fun filledIcon(
        name: String,
        block: PathBuilder.() -> Unit,
    ): ImageVector = ImageVector.Builder(
        name = name,
        defaultWidth = 24.dp,
        defaultHeight = 24.dp,
        viewportWidth = 24f,
        viewportHeight = 24f,
    ).apply {
        path(
            fill = SolidColor(Color.Black),
            pathBuilder = block,
        )
    }.build()

    val BrandSparkle: ImageVector by lazy {
        strokeIcon("BrandSparkle") {
            moveTo(12f, 3f)
            lineTo(13.9f, 8.8f)
            lineTo(20f, 10.7f)
            lineTo(13.9f, 12.6f)
            lineTo(12f, 18.5f)
            lineTo(10.1f, 12.6f)
            lineTo(4f, 10.7f)
            lineTo(10.1f, 8.8f)
            close()
        }
    }

    val SidebarPanel: ImageVector by lazy {
        strokeIcon("SidebarPanel") {
            moveTo(5f, 3f); lineTo(19f, 3f); quadTo(21f, 3f, 21f, 5f)
            lineTo(21f, 19f); quadTo(21f, 21f, 19f, 21f)
            lineTo(5f, 21f); quadTo(3f, 21f, 3f, 19f)
            lineTo(3f, 5f); quadTo(3f, 3f, 5f, 3f); close()
            moveTo(9f, 3f); lineTo(9f, 21f)
        }
    }

    val WorkspacePanel: ImageVector by lazy {
        strokeIcon("WorkspacePanel") {
            moveTo(5f, 3f); lineTo(19f, 3f); quadTo(21f, 3f, 21f, 5f)
            lineTo(21f, 19f); quadTo(21f, 21f, 19f, 21f)
            lineTo(5f, 21f); quadTo(3f, 21f, 3f, 19f)
            lineTo(3f, 5f); quadTo(3f, 3f, 5f, 3f); close()
            moveTo(15f, 3f); lineTo(15f, 21f)
        }
    }

    val Close: ImageVector by lazy {
        strokeIcon("Close") {
            moveTo(18f, 6f); lineTo(6f, 18f)
            moveTo(6f, 6f); lineTo(18f, 18f)
        }
    }

    val Plus: ImageVector by lazy {
        strokeIcon("Plus") {
            moveTo(12f, 5f); lineTo(12f, 19f)
            moveTo(5f, 12f); lineTo(19f, 12f)
        }
    }

    val Folder: ImageVector by lazy {
        strokeIcon("Folder") {
            moveTo(3f, 7f); quadTo(3f, 5f, 5f, 5f)
            lineTo(9f, 5f); lineTo(11f, 7f); lineTo(19f, 7f)
            quadTo(21f, 7f, 21f, 9f); lineTo(21f, 17f)
            quadTo(21f, 19f, 19f, 19f); lineTo(5f, 19f)
            quadTo(3f, 19f, 3f, 17f); close()
        }
    }

    val FolderPlus: ImageVector by lazy {
        strokeIcon("FolderPlus") {
            moveTo(3f, 7f); quadTo(3f, 5f, 5f, 5f)
            lineTo(9f, 5f); lineTo(11f, 7f); lineTo(19f, 7f)
            quadTo(21f, 7f, 21f, 9f); lineTo(21f, 17f)
            quadTo(21f, 19f, 19f, 19f); lineTo(5f, 19f)
            quadTo(3f, 19f, 3f, 17f); close()
            moveTo(12f, 10.5f); lineTo(12f, 15.5f)
            moveTo(9.5f, 13f); lineTo(14.5f, 13f)
        }
    }

    val Search: ImageVector by lazy {
        strokeIcon("Search") {
            moveTo(11f, 3f)
            arcTo(8f, 8f, 0f, true, false, 11f, 19f)
            arcTo(8f, 8f, 0f, true, false, 11f, 3f)
            moveTo(21f, 21f); lineTo(16.7f, 16.7f)
        }
    }

    val ChevronDown: ImageVector by lazy {
        strokeIcon("ChevronDown") {
            moveTo(6f, 9f); lineTo(12f, 15f); lineTo(18f, 9f)
        }
    }

    val ChevronRight: ImageVector by lazy {
        strokeIcon("ChevronRight") {
            moveTo(9f, 6f); lineTo(15f, 12f); lineTo(9f, 18f)
        }
    }

    val ChevronLeft: ImageVector by lazy {
        strokeIcon("ChevronLeft") {
            moveTo(15f, 18f); lineTo(9f, 12f); lineTo(15f, 6f)
        }
    }

    val ArrowUp: ImageVector by lazy {
        strokeIcon("ArrowUp", strokeWidth = 2.2f) {
            moveTo(12f, 19f); lineTo(12f, 5f)
            moveTo(5f, 12f); lineTo(12f, 5f); lineTo(19f, 12f)
        }
    }

    val ArrowDown: ImageVector by lazy {
        strokeIcon("ArrowDown") {
            moveTo(12f, 5f); lineTo(12f, 19f)
            moveTo(5f, 12f); lineTo(12f, 19f); lineTo(19f, 12f)
        }
    }

    val StopSquare: ImageVector by lazy {
        filledIcon("StopSquare") {
            moveTo(7.5f, 6f); lineTo(16.5f, 6f); quadTo(18f, 6f, 18f, 7.5f)
            lineTo(18f, 16.5f); quadTo(18f, 18f, 16.5f, 18f)
            lineTo(7.5f, 18f); quadTo(6f, 18f, 6f, 16.5f)
            lineTo(6f, 7.5f); quadTo(6f, 6f, 7.5f, 6f); close()
        }
    }

    val MoreHorizontal: ImageVector by lazy {
        filledIcon("MoreHorizontal") {
            moveTo(5f, 10.75f); arcTo(1.25f, 1.25f, 0f, true, false, 5f, 13.25f); arcTo(1.25f, 1.25f, 0f, true, false, 5f, 10.75f)
            moveTo(12f, 10.75f); arcTo(1.25f, 1.25f, 0f, true, false, 12f, 13.25f); arcTo(1.25f, 1.25f, 0f, true, false, 12f, 10.75f)
            moveTo(19f, 10.75f); arcTo(1.25f, 1.25f, 0f, true, false, 19f, 13.25f); arcTo(1.25f, 1.25f, 0f, true, false, 19f, 10.75f)
        }
    }

    val Pencil: ImageVector by lazy {
        strokeIcon("Pencil") {
            moveTo(12f, 20f); lineTo(21f, 20f)
            moveTo(16.5f, 3.5f); lineTo(20.5f, 7.5f); lineTo(8f, 20f); lineTo(4f, 20f); lineTo(4f, 16f); close()
        }
    }

    val Archive: ImageVector by lazy {
        strokeIcon("Archive") {
            moveTo(21f, 8f); lineTo(21f, 21f); lineTo(3f, 21f); lineTo(3f, 8f)
            moveTo(1f, 3f); lineTo(23f, 3f); lineTo(23f, 8f); lineTo(1f, 8f); close()
            moveTo(10f, 12f); lineTo(14f, 12f)
        }
    }

    val Trash: ImageVector by lazy {
        strokeIcon("Trash") {
            moveTo(3f, 6f); lineTo(21f, 6f)
            moveTo(8f, 6f); lineTo(8f, 4f); lineTo(16f, 4f); lineTo(16f, 6f)
            moveTo(19f, 6f); lineTo(18f, 20f); lineTo(6f, 20f); lineTo(5f, 6f)
            moveTo(10f, 11f); lineTo(10f, 16f)
            moveTo(14f, 11f); lineTo(14f, 16f)
        }
    }

    val BarChart: ImageVector by lazy {
        strokeIcon("BarChart") {
            moveTo(18f, 20f); lineTo(18f, 10f)
            moveTo(12f, 20f); lineTo(12f, 4f)
            moveTo(6f, 20f); lineTo(6f, 14f)
        }
    }

    val Settings: ImageVector by lazy {
        strokeIcon("Settings") {
            moveTo(12f, 9f); arcTo(3f, 3f, 0f, true, false, 12f, 15f); arcTo(3f, 3f, 0f, true, false, 12f, 9f)
            moveTo(12f, 2f); lineTo(12f, 5f)
            moveTo(12f, 19f); lineTo(12f, 22f)
            moveTo(4.93f, 4.93f); lineTo(7.05f, 7.05f)
            moveTo(16.95f, 16.95f); lineTo(19.07f, 19.07f)
            moveTo(2f, 12f); lineTo(5f, 12f)
            moveTo(19f, 12f); lineTo(22f, 12f)
            moveTo(4.93f, 19.07f); lineTo(7.05f, 16.95f)
            moveTo(16.95f, 7.05f); lineTo(19.07f, 4.93f)
        }
    }

    val LogOut: ImageVector by lazy {
        strokeIcon("LogOut") {
            moveTo(9f, 21f); lineTo(5f, 21f); quadTo(3f, 21f, 3f, 19f)
            lineTo(3f, 5f); quadTo(3f, 3f, 5f, 3f); lineTo(9f, 3f)
            moveTo(16f, 17f); lineTo(21f, 12f); lineTo(16f, 7f)
            moveTo(21f, 12f); lineTo(9f, 12f)
        }
    }

    val Copy: ImageVector by lazy {
        strokeIcon("Copy") {
            moveTo(9f, 9f); lineTo(19f, 9f); quadTo(21f, 9f, 21f, 11f)
            lineTo(21f, 19f); quadTo(21f, 21f, 19f, 21f)
            lineTo(11f, 21f); quadTo(9f, 21f, 9f, 19f); close()
            moveTo(5f, 15f); lineTo(4f, 15f); quadTo(3f, 15f, 3f, 14f)
            lineTo(3f, 5f); quadTo(3f, 3f, 5f, 3f)
            lineTo(14f, 3f); quadTo(15f, 3f, 15f, 4f); lineTo(15f, 5f)
        }
    }

    val Check: ImageVector by lazy {
        strokeIcon("Check") {
            moveTo(20f, 6f); lineTo(9f, 17f); lineTo(4f, 12f)
        }
    }

    val Refresh: ImageVector by lazy {
        strokeIcon("Refresh") {
            moveTo(21f, 12f)
            arcTo(9f, 9f, 0f, true, true, 18.36f, 5.64f)
            lineTo(21f, 8f)
            moveTo(21f, 3f); lineTo(21f, 8f); lineTo(16f, 8f)
        }
    }

    val FileText: ImageVector by lazy {
        strokeIcon("FileText") {
            moveTo(14f, 2f); lineTo(6f, 2f); quadTo(4f, 2f, 4f, 4f)
            lineTo(4f, 20f); quadTo(4f, 22f, 6f, 22f)
            lineTo(18f, 22f); quadTo(20f, 22f, 20f, 20f); lineTo(20f, 8f); close()
            moveTo(14f, 2f); lineTo(14f, 8f); lineTo(20f, 8f)
            moveTo(8f, 13f); lineTo(16f, 13f)
            moveTo(8f, 17f); lineTo(16f, 17f)
        }
    }

    val Image: ImageVector by lazy {
        strokeIcon("Image") {
            moveTo(5f, 3f); lineTo(19f, 3f); quadTo(21f, 3f, 21f, 5f)
            lineTo(21f, 19f); quadTo(21f, 21f, 19f, 21f)
            lineTo(5f, 21f); quadTo(3f, 21f, 3f, 19f)
            lineTo(3f, 5f); quadTo(3f, 3f, 5f, 3f); close()
            moveTo(9f, 7.5f); arcTo(1.5f, 1.5f, 0f, true, false, 9f, 10.5f); arcTo(1.5f, 1.5f, 0f, true, false, 9f, 7.5f)
            moveTo(21f, 15f); lineTo(16f, 10f); lineTo(5f, 21f)
        }
    }

    val Terminal: ImageVector by lazy {
        strokeIcon("Terminal") {
            moveTo(4f, 17f); lineTo(10f, 11f); lineTo(4f, 5f)
            moveTo(12f, 19f); lineTo(20f, 19f)
        }
    }

    val GitBranch: ImageVector by lazy {
        strokeIcon("GitBranch") {
            moveTo(6f, 3f); lineTo(6f, 15f)
            moveTo(18f, 6f); arcTo(3f, 3f, 0f, true, false, 18f, 12f); arcTo(3f, 3f, 0f, true, false, 18f, 6f)
            moveTo(6f, 15f); arcTo(3f, 3f, 0f, true, false, 6f, 21f); arcTo(3f, 3f, 0f, true, false, 6f, 15f)
            moveTo(18f, 12f); quadTo(18f, 18f, 9f, 18f)
        }
    }

    val Globe: ImageVector by lazy {
        strokeIcon("Globe") {
            moveTo(12f, 2f); arcTo(10f, 10f, 0f, true, false, 12f, 22f); arcTo(10f, 10f, 0f, true, false, 12f, 2f)
            moveTo(2f, 12f); lineTo(22f, 12f)
            moveTo(12f, 2f); quadTo(16f, 12f, 12f, 22f)
            moveTo(12f, 2f); quadTo(8f, 12f, 12f, 22f)
        }
    }

    val ExternalLink: ImageVector by lazy {
        strokeIcon("ExternalLink") {
            moveTo(15f, 3f); lineTo(21f, 3f); lineTo(21f, 9f)
            moveTo(10f, 14f); lineTo(21f, 3f)
            moveTo(18f, 13f); lineTo(18f, 19f); quadTo(18f, 21f, 16f, 21f)
            lineTo(5f, 21f); quadTo(3f, 21f, 3f, 19f)
            lineTo(3f, 8f); quadTo(3f, 6f, 5f, 6f); lineTo(11f, 6f)
        }
    }

    val Star: ImageVector by lazy {
        strokeIcon("Star") {
            moveTo(12f, 2f); lineTo(15.09f, 8.26f); lineTo(22f, 9.27f)
            lineTo(17f, 14.14f); lineTo(18.18f, 21.02f); lineTo(12f, 17.77f)
            lineTo(5.82f, 21.02f); lineTo(7f, 14.14f); lineTo(2f, 9.27f)
            lineTo(8.91f, 8.26f); close()
        }
    }

    val StarFilled: ImageVector by lazy {
        filledIcon("StarFilled") {
            moveTo(12f, 2f); lineTo(15.09f, 8.26f); lineTo(22f, 9.27f)
            lineTo(17f, 14.14f); lineTo(18.18f, 21.02f); lineTo(12f, 17.77f)
            lineTo(5.82f, 21.02f); lineTo(7f, 14.14f); lineTo(2f, 9.27f)
            lineTo(8.91f, 8.26f); close()
        }
    }

    val Users: ImageVector by lazy {
        strokeIcon("Users") {
            moveTo(9f, 7f); arcTo(3f, 3f, 0f, true, false, 9f, 13f); arcTo(3f, 3f, 0f, true, false, 9f, 7f)
            moveTo(3f, 20f); quadTo(3f, 16f, 9f, 16f); quadTo(15f, 16f, 15f, 20f)
            moveTo(16f, 7f); arcTo(2.5f, 2.5f, 0f, true, true, 16f, 12f)
            moveTo(21f, 20f); quadTo(21f, 16.5f, 17f, 16f)
        }
    }

    val Cpu: ImageVector by lazy {
        strokeIcon("Cpu") {
            moveTo(6f, 6f); lineTo(18f, 6f); lineTo(18f, 18f); lineTo(6f, 18f); close()
            moveTo(9f, 9f); lineTo(15f, 9f); lineTo(15f, 15f); lineTo(9f, 15f); close()
            moveTo(9f, 2f); lineTo(9f, 6f); moveTo(15f, 2f); lineTo(15f, 6f)
            moveTo(9f, 18f); lineTo(9f, 22f); moveTo(15f, 18f); lineTo(15f, 22f)
            moveTo(2f, 9f); lineTo(6f, 9f); moveTo(2f, 15f); lineTo(6f, 15f)
            moveTo(18f, 9f); lineTo(22f, 9f); moveTo(18f, 15f); lineTo(22f, 15f)
        }
    }

    val Download: ImageVector by lazy {
        strokeIcon("Download") {
            moveTo(21f, 15f); lineTo(21f, 19f); quadTo(21f, 21f, 19f, 21f)
            lineTo(5f, 21f); quadTo(3f, 21f, 3f, 19f); lineTo(3f, 15f)
            moveTo(7f, 10f); lineTo(12f, 15f); lineTo(17f, 10f)
            moveTo(12f, 15f); lineTo(12f, 3f)
        }
    }

    /** Exact #brand-gemini four-pointed filled sparkle from public/index.html. */
    val GeminiSparkle: ImageVector by lazy {
        filledIcon("GeminiSparkle") {
            moveTo(12f, 2f)
            curveTo(12f, 7.5f, 16.5f, 12f, 22f, 12f)
            curveTo(16.5f, 12f, 12f, 16.5f, 12f, 22f)
            curveTo(12f, 16.5f, 7.5f, 12f, 2f, 12f)
            curveTo(7.5f, 12f, 12f, 7.5f, 12f, 2f)
            close()
        }
    }

    /** Exact #brand-claude center hub + 10 radial spokes from public/index.html. */
    val ClaudeStarburst: ImageVector by lazy {
        ImageVector.Builder(
            name = "ClaudeStarburst",
            defaultWidth = 24.dp,
            defaultHeight = 24.dp,
            viewportWidth = 24f,
            viewportHeight = 24f,
        ).apply {
            path(fill = SolidColor(Color.Black)) {
                moveTo(14.2f, 12f)
                arcTo(2.2f, 2.2f, 0f, true, true, 9.8f, 12f)
                arcTo(2.2f, 2.2f, 0f, true, true, 14.2f, 12f)
                close()
            }
            path(
                fill = null,
                stroke = SolidColor(Color.Black),
                strokeLineWidth = 2f,
                strokeLineCap = StrokeCap.Round,
                strokeLineJoin = StrokeJoin.Round,
            ) {
                moveTo(14.2f, 12.5f); lineTo(21.8f, 14.1f)
                moveTo(13.5f, 13.6f); lineTo(17.9f, 18.5f)
                moveTo(12.2f, 14.2f); lineTo(13f, 21.9f)
                moveTo(10.9f, 13.9f); lineTo(7.7f, 19.4f)
                moveTo(10f, 12.9f); lineTo(2.9f, 16.1f)
                moveTo(9.8f, 11.5f); lineTo(3.4f, 10.2f)
                moveTo(10.5f, 10.4f); lineTo(5.3f, 4.6f)
                moveTo(11.8f, 9.8f); lineTo(11.1f, 3.4f)
                moveTo(13.1f, 10.1f); lineTo(17f, 3.3f)
                moveTo(14f, 11.1f); lineTo(20f, 8.4f)
            }
        }.build()
    }

    val AgyRemoteSparkle: ImageVector
        get() = BrandSparkle

    val MoreVertical: ImageVector by lazy {
        filledIcon("MoreVertical") {
            moveTo(10.75f, 5f); arcTo(1.25f, 1.25f, 0f, true, false, 13.25f, 5f); arcTo(1.25f, 1.25f, 0f, true, false, 10.75f, 5f)
            moveTo(10.75f, 12f); arcTo(1.25f, 1.25f, 0f, true, false, 13.25f, 12f); arcTo(1.25f, 1.25f, 0f, true, false, 10.75f, 12f)
            moveTo(10.75f, 19f); arcTo(1.25f, 1.25f, 0f, true, false, 13.25f, 19f); arcTo(1.25f, 1.25f, 0f, true, false, 10.75f, 19f)
        }
    }

    val Tune: ImageVector by lazy {
        strokeIcon("Tune") {
            moveTo(4f, 6f); lineTo(20f, 6f)
            moveTo(4f, 12f); lineTo(20f, 12f)
            moveTo(4f, 18f); lineTo(20f, 18f)
            moveTo(9f, 4f); lineTo(9f, 8f)
            moveTo(15f, 10f); lineTo(15f, 14f)
            moveTo(11f, 16f); lineTo(11f, 20f)
        }
    }

    val Shield: ImageVector by lazy {
        strokeIcon("Shield") {
            moveTo(12f, 22f)
            curveTo(17f, 19.5f, 20f, 15.5f, 20f, 10f)
            lineTo(20f, 5f); lineTo(12f, 2f); lineTo(4f, 5f); lineTo(4f, 10f)
            curveTo(4f, 15.5f, 7f, 19.5f, 12f, 22f)
            close()
        }
    }

    val Bolt: ImageVector by lazy {
        strokeIcon("Bolt") {
            moveTo(13f, 2f); lineTo(4f, 14f); lineTo(11.5f, 14f)
            lineTo(11f, 22f); lineTo(20f, 10f); lineTo(12.5f, 10f); close()
        }
    }

    val Database: ImageVector by lazy {
        strokeIcon("Database") {
            moveTo(5f, 6f); arcTo(7f, 3f, 0f, true, false, 19f, 6f); arcTo(7f, 3f, 0f, true, false, 5f, 6f)
            moveTo(5f, 6f); lineTo(5f, 18f)
            arcTo(7f, 3f, 0f, false, false, 19f, 18f)
            lineTo(19f, 6f)
            moveTo(5f, 12f); arcTo(7f, 3f, 0f, false, false, 19f, 12f)
        }
    }

    val Devices: ImageVector by lazy {
        strokeIcon("Devices") {
            moveTo(3f, 16f); lineTo(3f, 7f); quadTo(3f, 5f, 5f, 5f); lineTo(16f, 5f)
            moveTo(2f, 17f); lineTo(12f, 17f)
            moveTo(14f, 9f); lineTo(20f, 9f); quadTo(21f, 9f, 21f, 10f)
            lineTo(21f, 19f); quadTo(21f, 20f, 20f, 20f)
            lineTo(14f, 20f); quadTo(13f, 20f, 13f, 19f)
            lineTo(13f, 10f); quadTo(13f, 9f, 14f, 9f); close()
        }
    }

    val Lock: ImageVector by lazy {
        strokeIcon("Lock") {
            moveTo(5f, 11f); lineTo(19f, 11f); quadTo(20f, 11f, 20f, 12f)
            lineTo(20f, 20f); quadTo(20f, 21f, 19f, 21f)
            lineTo(5f, 21f); quadTo(4f, 21f, 4f, 20f)
            lineTo(4f, 12f); quadTo(4f, 11f, 5f, 11f); close()
            moveTo(8f, 11f); lineTo(8f, 7f)
            arcTo(4f, 4f, 0f, true, true, 16f, 7f)
            lineTo(16f, 11f)
        }
    }

    val Laptop: ImageVector by lazy {
        strokeIcon("Laptop") {
            moveTo(4f, 16f); lineTo(4f, 7f); quadTo(4f, 5f, 6f, 5f)
            lineTo(18f, 5f); quadTo(20f, 5f, 20f, 7f); lineTo(20f, 16f)
            moveTo(2f, 18f); lineTo(22f, 18f)
        }
    }

    val Desktop: ImageVector by lazy {
        strokeIcon("Desktop") {
            moveTo(4f, 4f); lineTo(20f, 4f); quadTo(21f, 4f, 21f, 5f)
            lineTo(21f, 15f); quadTo(21f, 16f, 20f, 16f)
            lineTo(4f, 16f); quadTo(3f, 16f, 3f, 15f)
            lineTo(3f, 5f); quadTo(3f, 4f, 4f, 4f); close()
            moveTo(8f, 20f); lineTo(16f, 20f)
            moveTo(12f, 16f); lineTo(12f, 20f)
        }
    }

    val Fork: ImageVector by lazy {
        strokeIcon("Fork") {
            moveTo(6f, 3f); arcTo(2.5f, 2.5f, 0f, true, false, 6f, 8f); arcTo(2.5f, 2.5f, 0f, true, false, 6f, 3f)
            moveTo(18f, 3f); arcTo(2.5f, 2.5f, 0f, true, false, 18f, 8f); arcTo(2.5f, 2.5f, 0f, true, false, 18f, 3f)
            moveTo(12f, 16f); arcTo(2.5f, 2.5f, 0f, true, false, 12f, 21f); arcTo(2.5f, 2.5f, 0f, true, false, 12f, 16f)
            moveTo(6f, 8f); lineTo(6f, 10f); quadTo(6f, 12f, 12f, 12f)
            moveTo(18f, 8f); lineTo(18f, 10f); quadTo(18f, 12f, 12f, 12f)
            moveTo(12f, 12f); lineTo(12f, 16f)
        }
    }

    val Merge: ImageVector by lazy {
        strokeIcon("Merge") {
            moveTo(6f, 4f); lineTo(12f, 11f); lineTo(18f, 4f)
            moveTo(12f, 11f); lineTo(12f, 20f)
            moveTo(8f, 17f); lineTo(12f, 20f); lineTo(16f, 17f)
        }
    }

    val FolderMove: ImageVector by lazy {
        strokeIcon("FolderMove") {
            moveTo(3f, 7f); quadTo(3f, 5f, 5f, 5f)
            lineTo(9f, 5f); lineTo(11f, 7f); lineTo(19f, 7f)
            quadTo(21f, 7f, 21f, 9f); lineTo(21f, 17f)
            quadTo(21f, 19f, 19f, 19f); lineTo(5f, 19f)
            quadTo(3f, 19f, 3f, 17f); close()
            moveTo(9f, 13f); lineTo(15f, 13f)
            moveTo(12.5f, 10.5f); lineTo(15f, 13f); lineTo(12.5f, 15.5f)
        }
    }

    val WifiOff: ImageVector by lazy {
        strokeIcon("WifiOff") {
            moveTo(2f, 2f); lineTo(22f, 22f)
            moveTo(8.5f, 16.5f); quadTo(12f, 14f, 15.5f, 16.5f)
            moveTo(5f, 12.5f); quadTo(8f, 10f, 11f, 10.2f)
            moveTo(15.5f, 10.8f); quadTo(17.5f, 11.4f, 19f, 12.5f)
            moveTo(12f, 20f); lineTo(12.01f, 20f)
        }
    }
}
