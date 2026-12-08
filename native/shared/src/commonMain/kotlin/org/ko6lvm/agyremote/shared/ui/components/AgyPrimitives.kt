package org.ko6lvm.agyremote.shared.ui.components

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.ContentTransform
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.EaseOut
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.MutableTransitionState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.PressInteraction
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.ko6lvm.agyremote.shared.ui.theme.LocalAgyFonts
import org.ko6lvm.agyremote.shared.ui.theme.LocalAgyPalette

@Composable
fun AgyAnimatedDisclosure(
    expanded: Boolean,
    modifier: Modifier = Modifier,
    content: @Composable () -> Unit,
) {
    AnimatedVisibility(
        visible = expanded,
        modifier = modifier,
        enter = expandVertically(tween(durationMillis = 220, easing = FastOutSlowInEasing)) +
            fadeIn(tween(durationMillis = 180)),
        exit = shrinkVertically(tween(durationMillis = 200, easing = FastOutSlowInEasing)) +
            fadeOut(tween(durationMillis = 140)),
    ) {
        content()
    }
}

@Composable
fun AgyRotatingChevron(
    expanded: Boolean,
    tint: Color = LocalAgyPalette.current.textMuted,
    size: Dp = 13.dp,
    modifier: Modifier = Modifier,
) {
    val angle by animateFloatAsState(
        targetValue = if (expanded) 90f else 0f,
        animationSpec = tween(durationMillis = 200, easing = FastOutSlowInEasing),
        label = "chevronRotation",
    )
    Icon(
        imageVector = AgyIcons.ChevronRight,
        contentDescription = null,
        tint = tint,
        modifier = modifier
            .size(size)
            .graphicsLayer { rotationZ = angle },
    )
}

private val AgyStandardEasing = CubicBezierEasing(0.2f, 0f, 0f, 1f)

/**
 * Shared view transition matching `.view-enter` / `@keyframes view-rise-in` in public/styles.css
 * (170ms cubic-bezier(.2, 0, 0, 1), 5dp vertical rise, ExitTransition.None to avoid double-composing).
 */
fun agyViewTransitionSpec(
    density: Density,
    skipAnimation: Boolean = false,
): ContentTransform {
    if (skipAnimation) {
        return ContentTransform(
            targetContentEnter = EnterTransition.None,
            initialContentExit = ExitTransition.None,
            sizeTransform = null,
        )
    }
    val offsetPx = with(density) { 5.dp.roundToPx() }
    val enter = fadeIn(tween(durationMillis = 170, easing = AgyStandardEasing)) +
        slideInVertically(tween(durationMillis = 170, easing = AgyStandardEasing)) { offsetPx }
    return ContentTransform(
        targetContentEnter = enter,
        initialContentExit = ExitTransition.None,
        sizeTransform = null,
    )
}

/**
 * Entrance-animated modal/dialog inner container matching `.ui-dialog.settings-dialog[open]`
 * (`130ms` ease-out fade + `4dp` vertical slide + `0.985f -> 1f` scale).
 */
@Composable
fun AnimatedDialogContent(
    modifier: Modifier = Modifier,
    content: @Composable () -> Unit,
) {
    val visibleState = remember { MutableTransitionState(false) }
    LaunchedEffect(Unit) {
        visibleState.targetState = true
    }
    val density = LocalDensity.current
    val slideOffsetPx = with(density) { 4.dp.roundToPx() }
    AnimatedVisibility(
        visibleState = visibleState,
        modifier = modifier,
        enter = fadeIn(tween(durationMillis = 130, easing = EaseOut)) +
            slideInVertically(tween(durationMillis = 130, easing = EaseOut)) { slideOffsetPx } +
            scaleIn(
                initialScale = 0.985f,
                animationSpec = tween(durationMillis = 130, easing = EaseOut),
            ),
        exit = ExitTransition.None,
    ) {
        content()
    }
}

@Composable
fun Modifier.pressSqueeze(
    interactionSource: MutableInteractionSource,
    pressedScale: Float = 0.97f,
    enabled: Boolean = true,
): Modifier {
    val scale = remember(interactionSource) { Animatable(1f) }
    val currentPressedScale by rememberUpdatedState(pressedScale)
    val currentEnabled by rememberUpdatedState(enabled)

    LaunchedEffect(interactionSource) {
        interactionSource.interactions.collect { interaction ->
            when (interaction) {
                is PressInteraction.Press -> {
                    if (currentEnabled) {
                        scale.animateTo(
                            targetValue = currentPressedScale,
                            animationSpec = tween(durationMillis = 75, easing = FastOutSlowInEasing),
                        )
                    }
                }
                is PressInteraction.Release, is PressInteraction.Cancel -> {
                    scale.animateTo(
                        targetValue = 1f,
                        animationSpec = tween(durationMillis = 110, easing = FastOutSlowInEasing),
                    )
                }
            }
        }
    }

    LaunchedEffect(enabled) {
        if (!enabled && scale.value != 1f && !scale.isRunning) {
            scale.animateTo(
                targetValue = 1f,
                animationSpec = tween(durationMillis = 110, easing = FastOutSlowInEasing),
            )
        }
    }

    return this.graphicsLayer {
        val s = scale.value
        scaleX = s
        scaleY = s
    }
}

/**
 * Borderless 32dp icon button matching `.icon-btn` in public/styles.css.
 */
@Composable
fun AgyIconButton(
    icon: ImageVector,
    contentDescription: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    size: Dp = 32.dp,
    iconSize: Dp = 17.dp,
    tint: Color = LocalAgyPalette.current.textSecondary,
    active: Boolean = false,
    bordered: Boolean = false,
    enabled: Boolean = true,
) {
    val palette = LocalAgyPalette.current
    val interactionSource = remember { MutableInteractionSource() }
    val bg = if (active) palette.bgSurfaceHover else Color.Transparent
    val borderMod = if (bordered) Modifier.border(1.dp, palette.border, RoundedCornerShape(9.dp)) else Modifier
    Box(
        modifier = modifier
            .pressSqueeze(interactionSource = interactionSource, pressedScale = 0.94f, enabled = enabled)
            .size(size)
            .clip(RoundedCornerShape(8.dp))
            .background(bg)
            .then(borderMod)
            .clickable(
                interactionSource = interactionSource,
                indication = LocalIndication.current,
                enabled = enabled,
                onClick = onClick,
            )
            .alpha(if (enabled) 1f else 0.45f),
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            imageVector = icon,
            contentDescription = contentDescription,
            tint = if (active) palette.textPrimary else tint,
            modifier = Modifier.size(iconSize),
        )
    }
}

/**
 * Flat rounded surface button matching `.new-chat-btn` / `.secondary-btn` in public/styles.css.
 */
@Composable
fun AgySurfaceButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
    selected: Boolean = false,
    enabled: Boolean = true,
    accentFill: Boolean = false,
    dangerOutline: Boolean = false,
) {
    val palette = LocalAgyPalette.current
    val bg = when {
        accentFill -> palette.accent
        selected -> palette.bgSurfaceHover
        else -> palette.bgSurface
    }
    val borderColor = when {
        accentFill -> palette.accent
        dangerOutline -> palette.red
        selected -> palette.borderStrong
        else -> palette.border
    }
    val fg = when {
        accentFill -> palette.onAccent
        dangerOutline -> palette.red
        else -> palette.textPrimary
    }

    val interactionSource = remember { MutableInteractionSource() }
    Surface(
        color = bg,
        shape = RoundedCornerShape(10.dp),
        border = BorderStroke(1.dp, borderColor),
        modifier = modifier
            .pressSqueeze(interactionSource = interactionSource, pressedScale = 0.97f, enabled = enabled)
            .clip(RoundedCornerShape(10.dp))
            .clickable(
                interactionSource = interactionSource,
                indication = LocalIndication.current,
                enabled = enabled,
                onClick = onClick,
            )
            .alpha(if (enabled) 1f else 0.48f),
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 9.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            if (icon != null) {
                Icon(
                    imageVector = icon,
                    contentDescription = null,
                    tint = fg,
                    modifier = Modifier.size(15.dp),
                )
            }
            Text(
                text = text,
                fontSize = 13.5.sp,
                fontWeight = FontWeight.Medium,
                color = fg,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/**
 * Compact pill dropdown trigger matching `.composer-pill-btn` & `.dropdown-trigger`.
 */
@Composable
fun AgyPillTrigger(
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    leadingIcon: ImageVector? = null,
    leadingIconTint: Color? = null,
    showChevron: Boolean = true,
    active: Boolean = false,
    fillWidth: Boolean = false,
    enabled: Boolean = true,
    height: Dp = 30.dp,
) {
    val palette = LocalAgyPalette.current
    val interactionSource = remember { MutableInteractionSource() }
    Surface(
        color = if (active) palette.bgSurfaceHover else Color.Transparent,
        shape = RoundedCornerShape(9.dp),
        border = BorderStroke(1.dp, if (active) palette.border else palette.borderSubtle),
        modifier = modifier
            .pressSqueeze(interactionSource = interactionSource, pressedScale = 0.97f, enabled = enabled)
            .height(height)
            .then(if (fillWidth) Modifier.fillMaxWidth() else Modifier)
            .clip(RoundedCornerShape(9.dp))
            .clickable(
                interactionSource = interactionSource,
                indication = LocalIndication.current,
                enabled = enabled,
                onClick = onClick,
            )
            .alpha(if (enabled) 1f else 0.48f),
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            if (leadingIcon != null) {
                Icon(
                    imageVector = leadingIcon,
                    contentDescription = null,
                    tint = leadingIconTint ?: palette.textSecondary,
                    modifier = Modifier.size(14.dp),
                )
            }
            Text(
                text = label,
                fontSize = 12.5.sp,
                fontWeight = FontWeight.Medium,
                color = if (active) palette.textPrimary else palette.textSecondary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = if (fillWidth) Modifier.weight(1f) else Modifier,
            )
            if (showChevron) {
                Icon(
                    imageVector = AgyIcons.ChevronDown,
                    contentDescription = null,
                    tint = palette.textMuted,
                    modifier = Modifier.size(12.dp),
                )
            }
        }
    }
}

/**
 * Compact flat search input matching `.search-box` in public/styles.css.
 */
@Composable
fun AgySearchInput(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    modifier: Modifier = Modifier,
) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    Row(
        modifier = modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(9.dp))
            .background(palette.bgInput)
            .border(1.dp, palette.borderSubtle, RoundedCornerShape(9.dp))
            .padding(horizontal = 10.dp, vertical = 7.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Icon(
            imageVector = AgyIcons.Search,
            contentDescription = null,
            tint = palette.textMuted,
            modifier = Modifier.size(14.dp),
        )
        Box(modifier = Modifier.weight(1f)) {
            if (value.isEmpty()) {
                Text(
                    text = placeholder,
                    fontSize = 13.sp,
                    color = palette.textMuted,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            BasicTextField(
                value = value,
                onValueChange = onValueChange,
                singleLine = true,
                textStyle = TextStyle(
                    fontFamily = fonts.sans,
                    fontSize = 13.sp,
                    color = palette.textPrimary,
                ),
                cursorBrush = SolidColor(palette.accent),
                modifier = Modifier.fillMaxWidth(),
            )
        }
        if (value.isNotEmpty()) {
            Icon(
                imageVector = AgyIcons.Close,
                contentDescription = "Clear search",
                tint = palette.textMuted,
                modifier = Modifier
                    .size(13.dp)
                    .clickable { onValueChange("") },
            )
        }
    }
}

/**
 * Compact borderless text field matching AgyRemote's flat inputs (forms/settings/login).
 */
@Composable
fun AgyFlatInput(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    modifier: Modifier = Modifier,
    singleLine: Boolean = true,
    enabled: Boolean = true,
    mono: Boolean = false,
    visualTransformation: androidx.compose.ui.text.input.VisualTransformation =
        androidx.compose.ui.text.input.VisualTransformation.None,
) {
    val palette = LocalAgyPalette.current
    val fonts = LocalAgyFonts.current
    Box(
        modifier = modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(9.dp))
            .background(palette.bgInput)
            .border(1.dp, palette.border, RoundedCornerShape(9.dp))
            .padding(horizontal = 12.dp, vertical = 10.dp),
    ) {
        if (value.isEmpty()) {
            Text(
                text = placeholder,
                fontSize = 13.5.sp,
                fontFamily = if (mono) fonts.mono else fonts.sans,
                color = palette.textMuted,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        BasicTextField(
            value = value,
            onValueChange = onValueChange,
            enabled = enabled,
            singleLine = singleLine,
            visualTransformation = visualTransformation,
            textStyle = TextStyle(
                fontFamily = if (mono) fonts.mono else fonts.sans,
                fontSize = 13.5.sp,
                color = palette.textPrimary,
            ),
            cursorBrush = SolidColor(palette.accent),
            modifier = Modifier.fillMaxWidth(),
        )
    }
}

/**
 * Segmented control matching `.sidebar-provider-filter` and compact pill tab groups in public/styles.css.
 */
@Composable
fun <T> AgySegmentedControl(
    options: List<Pair<T, String>>,
    selected: T,
    onSelect: (T) -> Unit,
    modifier: Modifier = Modifier,
    fillWidth: Boolean = true,
    isOptionEnabled: (T) -> Boolean = { true },
) {
    val palette = LocalAgyPalette.current
    Row(
        modifier = modifier
            .then(if (fillWidth) Modifier.fillMaxWidth() else Modifier)
            .clip(RoundedCornerShape(9.dp))
            .background(palette.bgInput)
            .border(1.dp, palette.borderSubtle, RoundedCornerShape(9.dp))
            .padding(2.dp),
        horizontalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        options.forEach { (item, label) ->
            val active = item == selected
            val optEnabled = isOptionEnabled(item)
            Box(
                modifier = Modifier
                    .then(if (fillWidth) Modifier.weight(1f) else Modifier)
                    .clip(RoundedCornerShape(7.dp))
                    .background(if (active) palette.bgSurface else Color.Transparent)
                    .then(
                        if (active) Modifier.border(1.dp, palette.border, RoundedCornerShape(7.dp))
                        else Modifier,
                    )
                    .alpha(if (optEnabled) 1f else 0.42f)
                    .clickable(enabled = optEnabled) { onSelect(item) }
                    .padding(vertical = 5.dp, horizontal = if (fillWidth) 4.dp else 10.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = label,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Medium,
                    color = if (active) palette.textPrimary else palette.textSecondary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

/**
 * Terracotta rounded-square Send button matching `.send-btn` in public/styles.css.
 */
@Composable
fun AgySendButton(
    onClick: () -> Unit,
    enabled: Boolean,
    isQueue: Boolean = false,
    modifier: Modifier = Modifier,
) {
    val palette = LocalAgyPalette.current
    val interactionSource = remember { MutableInteractionSource() }
    val bg = if (isQueue) palette.textPrimary else palette.accent
    Box(
        modifier = modifier
            .pressSqueeze(interactionSource = interactionSource, pressedScale = 0.92f, enabled = enabled)
            .size(32.dp)
            .clip(RoundedCornerShape(10.dp))
            .background(bg)
            .alpha(if (enabled) 1f else 0.42f)
            .clickable(
                interactionSource = interactionSource,
                indication = LocalIndication.current,
                enabled = enabled,
                onClick = onClick,
            ),
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            imageVector = AgyIcons.ArrowUp,
            contentDescription = if (isQueue) "Queue message" else "Send message",
            tint = if (isQueue) palette.bgSurface else palette.onAccent,
            modifier = Modifier.size(16.dp),
        )
    }
}

/**
 * Stop button matching `.stop-btn` in public/styles.css.
 */
@Composable
fun AgyStopButton(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
) {
    val palette = LocalAgyPalette.current
    val interactionSource = remember { MutableInteractionSource() }
    Box(
        modifier = modifier
            .pressSqueeze(interactionSource = interactionSource, pressedScale = 0.92f, enabled = enabled)
            .size(32.dp)
            .clip(RoundedCornerShape(10.dp))
            .background(palette.bgSurface)
            .border(1.dp, palette.red, RoundedCornerShape(10.dp))
            .alpha(if (enabled) 1f else 0.42f)
            .clickable(
                interactionSource = interactionSource,
                indication = LocalIndication.current,
                enabled = enabled,
                onClick = onClick,
            ),
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            imageVector = AgyIcons.StopSquare,
            contentDescription = "Cancel current turn",
            tint = palette.red,
            modifier = Modifier.size(14.dp),
        )
    }
}

/**
 * Floating circular scroll-to-bottom button matching `.scroll-bottom-btn` (34dp circle).
 */
@Composable
fun AgyScrollBottomFab(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val palette = LocalAgyPalette.current
    Box(
        modifier = modifier
            .shadow(4.dp, CircleShape)
            .size(34.dp)
            .clip(CircleShape)
            .background(palette.bgSurface)
            .border(1.dp, palette.border, CircleShape)
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            imageVector = AgyIcons.ArrowDown,
            contentDescription = "Scroll to bottom",
            tint = palette.textSecondary,
            modifier = Modifier.size(16.dp),
        )
    }
}

/**
 * Subtle sidebar footer button matching `.footer-btn` in public/styles.css.
 */
@Composable
fun AgyFooterButton(
    icon: ImageVector,
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    active: Boolean = false,
) {
    val palette = LocalAgyPalette.current
    val interactionSource = remember { MutableInteractionSource() }
    val borderColor = if (active) palette.border else palette.borderSubtle
    Row(
        modifier = modifier
            .pressSqueeze(interactionSource = interactionSource, pressedScale = 0.97f)
            .clip(RoundedCornerShape(8.dp))
            .background(if (active) palette.bgSurface else Color.Transparent)
            .border(1.dp, borderColor, RoundedCornerShape(8.dp))
            .clickable(
                interactionSource = interactionSource,
                indication = LocalIndication.current,
                onClick = onClick,
            )
            .padding(horizontal = 8.dp, vertical = 7.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally),
    ) {
        Icon(
            imageVector = icon,
            contentDescription = null,
            tint = if (active) palette.textPrimary else palette.textSecondary,
            modifier = Modifier.size(14.dp),
        )
        Text(
            text = label,
            fontSize = 12.5.sp,
            fontWeight = FontWeight.Medium,
            color = if (active) palette.textPrimary else palette.textSecondary,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}
