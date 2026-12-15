package tw.elisewait.app

import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.repeatOnLifecycle
import androidx.window.layout.FoldingFeature
import androidx.window.layout.WindowInfoTracker

internal data class WindowFold(val vertical: Boolean, val start: Dp, val end: Dp)

internal data class ReadingLayout(
    val width: Dp,
    val height: Dp,
    val offsetX: Dp,
    val offsetY: Dp,
    val rail: Dp,
    val minimum: Dp,
    val fold: WindowFold?,
) {
    val content = width - rail
    val gap = if (fold == null) 24.dp else fold.end - fold.start + 32.dp
    val paired = content >= minimum * 2 + gap + 32.dp
    val single = minOf(712.dp, if (fold != null) fold.start else content)
    val pairWidth = if (fold == null) minOf(content, maxOf(1400.dp, minimum * 2 + gap + 32.dp)) else content

    // Both views use the same outer margins. A book hinge fixes the split independently of the ratio.
    fun primary(ratio: Float): Dp {
        if (!paired) return single - 32.dp
        if (fold != null) return fold.start - 32.dp
        val usable = pairWidth - 32.dp - gap
        return (usable * ratio).coerceIn(minimum, usable - minimum)
    }
}

internal fun readingLayout(width: Dp, height: Dp, fontScale: Float, feature: WindowFold?): ReadingLayout {
    val scale = maxOf(1f, fontScale)
    val minimum = 328.dp * scale
    var usable = width
    var availableHeight = height
    var x = 0.dp
    var y = 0.dp
    var hinge: WindowFold? = null
    if (feature != null) {
        val span = if (feature.vertical) width else height
        val before = feature.start.coerceIn(0.dp, span)
        val after = (span - feature.end).coerceIn(0.dp, span)
        if (before < span && after < span) {
            if (feature.vertical && minOf(before, after) >= minimum + 32.dp) {
                hinge = feature
            } else if (feature.vertical) {
                usable = maxOf(before, after)
                if (after > before) x = span - after
            } else {
                // Keep lists and controls wholly on one display in a tabletop posture.
                availableHeight = maxOf(before, after)
                if (after > before) y = span - after
            }
        }
    }
    val rail = if (hinge == null && usable >= 880.dp * scale && availableHeight >= 450.dp * scale)
        96.dp * scale else 0.dp
    return ReadingLayout(usable, availableHeight, x, y, rail, minimum, hinge)
}

internal val LocalReadingLayout = staticCompositionLocalOf<ReadingLayout> { error("Missing app layout") }

@Composable
private fun currentFold(): WindowFold? {
    val activity = LocalActivity.current ?: return null
    val feature by produceState<FoldingFeature?>(null, activity) {
        (activity as? androidx.lifecycle.LifecycleOwner)?.lifecycle?.repeatOnLifecycle(Lifecycle.State.STARTED) {
            WindowInfoTracker.getOrCreate(activity).windowLayoutInfo(activity).collect { info ->
                value = info.displayFeatures.filterIsInstance<FoldingFeature>().firstOrNull {
                    it.isSeparating || it.occlusionType == FoldingFeature.OcclusionType.FULL
                }
            }
        }
    }
    val fold = feature ?: return null
    val bounds = fold.bounds
    val density = LocalDensity.current
    val safe = WindowInsets.safeDrawing
    return with(density) {
        if (fold.orientation == FoldingFeature.Orientation.VERTICAL) {
            val left = safe.getLeft(density, LocalLayoutDirection.current)
            WindowFold(true, (bounds.left - left).toDp(), (bounds.right - left).toDp())
        } else {
            val top = safe.getTop(density)
            WindowFold(false, (bounds.top - top).toDp(), (bounds.bottom - top).toDp())
        }
    }
}

@Composable
internal fun EliseWindow(language: String, tab: MainTab, openTab: (MainTab) -> Unit,
                         switchLanguage: () -> Unit, content: @Composable () -> Unit) {
    val fold = currentFold()
    // Opening search must not move the navigation or change the pane split.
    val frame = WindowInsets.systemBars.union(WindowInsets.displayCutout)
    BoxWithConstraints(Modifier.fillMaxSize().windowInsetsPadding(frame)) {
        val layout = readingLayout(maxWidth, maxHeight, LocalDensity.current.fontScale, fold)
        CompositionLocalProvider(LocalReadingLayout provides layout) {
            Row(Modifier.offset(layout.offsetX, layout.offsetY).width(layout.width).height(layout.height)) {
                if (layout.rail > 0.dp) {
                    NavigationRail(layout.rail, language, tab, openTab, switchLanguage)
                }
                Column(Modifier.weight(1f).fillMaxHeight().imePadding()) {
                    if (layout.rail == 0.dp) EliseBrand(language, onHome = { openTab(MainTab.HOME) }, onLanguage = switchLanguage)
                    Box(Modifier.weight(1f).fillMaxWidth().clipToBounds(),
                        contentAlignment = if (layout.fold == null) Alignment.TopCenter else Alignment.TopStart) {
                        content()
                    }
                    if (layout.rail == 0.dp) EliseNavigation {
                        @Composable
                        fun RowScope.tabs(entries: List<MainTab>) {
                            entries.forEach { entry ->
                                EliseTab(if (language == "en") entry.en else entry.zh, entry.icon, tab == entry,
                                    Modifier.testTag("tab-" + entry.tag)) { openTab(entry) }
                            }
                        }
                        if (layout.fold == null) tabs(MainTab.entries) else {
                            Row(Modifier.width(layout.fold.start)) { tabs(MainTab.entries.take(3)) }
                            Spacer(Modifier.width(layout.fold.end - layout.fold.start))
                            Row(Modifier.weight(1f)) { tabs(MainTab.entries.drop(3)) }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun NavigationRail(width: Dp, language: String, tab: MainTab, openTab: (MainTab) -> Unit,
                           switchLanguage: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Surface(Modifier.width(width).fillMaxHeight().imePadding().testTag("navigation-rail"), color = colors.surface) {
        Row {
            Column(Modifier.weight(1f).fillMaxHeight().verticalScroll(rememberScrollState())
                .padding(horizontal = 8.dp, vertical = 18.dp),
                verticalArrangement = Arrangement.spacedBy(20.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Surface(shape = MaterialTheme.shapes.small, color = colors.primary) {
                        Icon(painterResource(R.drawable.waste_recycling), null, Modifier.size(36.dp).padding(6.dp))
                    }
                    Text(if (language == "en") "Elise, Wait!" else "愛麗絲，\n小等一下！",
                        style = MaterialTheme.typography.labelMedium, textAlign = TextAlign.Center)
                }
                Column(Modifier.selectableGroup(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    MainTab.entries.forEach { entry ->
                        val selected = entry == tab
                        Surface(shape = MaterialTheme.shapes.medium,
                            color = if (selected) colors.primaryContainer else colors.surface,
                            contentColor = if (selected) colors.primary else colors.onSurfaceVariant) {
                            Column(Modifier.fillMaxWidth().testTag("tab-" + entry.tag)
                                .selectable(selected, role = Role.Tab) { openTab(entry) }.padding(vertical = 10.dp),
                                horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                Icon(entry.icon, null)
                                Text(if (language == "en") entry.en else entry.zh, style = MaterialTheme.typography.labelMedium)
                            }
                        }
                    }
                }
                OutlinedButton(onClick = switchLanguage, Modifier.testTag("switch-language"),
                    shape = MaterialTheme.shapes.small, contentPadding = PaddingValues(6.dp)) {
                    Text(if (language == "en") "繁中" else "English")
                }
            }
            VerticalDivider(color = colors.outlineVariant)
        }
    }
}

@Composable
internal fun PaneGap(layout: ReadingLayout) {
    Box(Modifier.width(layout.gap).fillMaxHeight(), contentAlignment = Alignment.Center) {
        if (layout.fold == null) VerticalDivider(color = MaterialTheme.colorScheme.outlineVariant)
    }
}
