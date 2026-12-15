package tw.elisewait.app

import androidx.compose.foundation.background
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.Alignment
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.text.InlineTextContent
import androidx.compose.foundation.text.appendInlineContent
import androidx.compose.material3.Icon
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.text
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.Placeholder
import androidx.compose.ui.text.PlaceholderVerticalAlign
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.em

internal enum class WasteKind(
    val icon: Int, val lightInk: Color, val lightSurface: Color, val darkInk: Color, val darkSurface: Color,
    private val zh: String, private val en: String,
) {
    GENERAL(R.drawable.waste_general, Color(0xFF3D5C62), Color(0xFFE5E9ED), Color(0xFFC1DAE0), Color(0xFF22353A), "一般垃圾", "General waste"),
    RECYCLING(R.drawable.waste_recycling, Color(0xFF306241), Color(0xFFE1ECD6), Color(0xFFC0DEB8), Color(0xFF233A2B), "資源回收", "Recycling"),
    FOOD(R.drawable.waste_food, Color(0xFF824719), Color(0xFFF6E4C4), Color(0xFFF4CF9D), Color(0xFF432D1C), "廚餘", "Food scraps"),
    BULKY(R.drawable.waste_bulky, Color(0xFF694674), Color(0xFFECE3EE), Color(0xFFDEC2E5), Color(0xFF392C40), "大型廢棄物", "Bulky items");

    fun label(language: String) = if (language == "en") en else zh

    companion object {
        fun fromStream(stream: String): WasteKind? = if (stream == "garbage") GENERAL else entries.find { it.name.lowercase() == stream }
    }
}

internal data class WasteRun(val text: String, val kind: WasteKind?) {
    companion object {
        // Match the web's ASCII word boundaries in mixed Chinese/English material names.
        private val mentions = listOf(
            """(不可回收(?:物品|物)?|一般垃圾|普通垃圾|(?<![A-Za-z0-9_])(?:general|ordinary|residual|non-recyclable) (?:waste|garbage|trash|refuse)(?![A-Za-z0-9_]))""",
            """(資源回收(?:物|類)?|資源垃圾|可回收物|回收物|回收分類|(?<![A-Za-z0-9_])(?:recycling|recyclables|recyclable materials)(?![A-Za-z0-9_]))""",
            """((?:生熟|生|熟|養豬|堆肥)?廚餘|厨餘|(?<![A-Za-z0-9_])(?:food|kitchen) (?:scraps?|waste)(?![A-Za-z0-9_]))""",
            """((?:大型|巨大)(?:廢棄物|垃圾)|(?<![A-Za-z0-9_])bulky (?:waste|items?|pickup|collection|refuse)(?![A-Za-z0-9_]))""",
        ).joinToString("|").toRegex(RegexOption.IGNORE_CASE)

        fun parse(text: String, stream: String? = null): List<WasteRun> {
            if (stream != null) return listOf(WasteRun(text, WasteKind.fromStream(stream)))
            return buildList {
                var start = 0
                for (match in mentions.findAll(text)) {
                    if (match.range.first > start) add(WasteRun(text.substring(start, match.range.first), null))
                    val group = (1 until match.groups.size).first { match.groups[it] != null }
                    add(WasteRun(match.value, WasteKind.entries[group - 1]))
                    start = match.range.last + 1
                }
                if (start < text.length) add(WasteRun(text.substring(start), null))
            }
        }
    }
}

@Composable
internal fun WasteText(
    text: String, modifier: Modifier = Modifier, stream: String? = null,
    style: TextStyle = LocalTextStyle.current, color: Color = Color.Unspecified,
) {
    val runs = remember(text, stream) { WasteRun.parse(text, stream) }
    if (runs.none { it.kind != null }) {
        Text(text, modifier, style = style, color = color)
        return
    }
    val dark = isSystemInDarkTheme()
    val inline = remember(dark) {
        WasteKind.entries.associate { kind ->
            val ink = if (dark) kind.darkInk else kind.lightInk
            val surface = if (dark) kind.darkSurface else kind.lightSurface
            kind.name to InlineTextContent(Placeholder(1.17.em, 1.em, PlaceholderVerticalAlign.TextCenter)) {
                Icon(painterResource(kind.icon), contentDescription = null, Modifier.fillMaxSize().background(surface), tint = ink)
            }
        }
    }
    val marked = remember(runs, dark) {
        buildAnnotatedString {
            for ((label, kind) in runs) {
                if (kind == null) append(label) else {
                    appendInlineContent(kind.name)
                    // Do not strand an inline icon at the end of the previous line.
                    append('\u2060')
                    withStyle(SpanStyle(color = if (dark) kind.darkInk else kind.lightInk,
                        background = if (dark) kind.darkSurface else kind.lightSurface)) { append(label) }
                }
            }
        }
    }
    Text(marked, modifier.clearAndSetSemantics { this.text = AnnotatedString(text) },
        style = style, color = color, inlineContent = inline)
}


@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun MaterialChips(
    streams: List<String>, label: (String) -> String, modifier: Modifier = Modifier,
    style: TextStyle = LocalTextStyle.current,
) {
    val dark = isSystemInDarkTheme()
    val iconSize = with(LocalDensity.current) {
        val fontSize = if (style.fontSize == TextUnit.Unspecified) 16.sp else style.fontSize
        fontSize.toDp() * 0.9f
    }
    val ordered = streams.distinct().sortedBy { WasteKind.fromStream(it)?.ordinal ?: Int.MAX_VALUE }
    val spoken = ordered.joinToString(" · ", transform = label)
    FlowRow(modifier.clearAndSetSemantics { text = AnnotatedString(spoken) },
        horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        for (stream in ordered) {
            val kind = WasteKind.fromStream(stream)
            if (kind == null) Text(label(stream), style = style) else {
                val ink = if (dark) kind.darkInk else kind.lightInk
                val surface = if (dark) kind.darkSurface else kind.lightSurface
                Row(Modifier.background(surface, RoundedCornerShape(4.dp)).padding(horizontal = 5.dp, vertical = 2.dp),
                    horizontalArrangement = Arrangement.spacedBy(3.dp), verticalAlignment = Alignment.CenterVertically) {
                    Icon(painterResource(kind.icon), contentDescription = null, Modifier.size(iconSize), tint = ink)
                    Text(label(stream), style = style, color = ink)
                }
            }
        }
    }
}
