package tw.elisewait.app

import android.location.Location
import androidx.compose.foundation.clickable
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.LocationOn
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.ui.Alignment
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.Role
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import tw.elisewait.core.*
import java.util.Locale
import kotlin.math.ceil
import kotlin.math.roundToInt

internal fun pickupClock(minute: UShort) = String.format(Locale.ROOT, "%02d:%02d", minute.toInt() / 60, minute.toInt() % 60)

@Composable
internal fun AgendaEvidence(day: AgendaDay, language: String, sources: Map<String, PublishedSource>, tracker: String?, open: (String) -> Unit) {
    fun t(zh: String, en: String) = if (language == "en") en else zh
    fun name(value: BilingualText) = t(value.zh, value.en)
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        (day.note ?: day.scope)?.let { WasteText(name(it)) }
        if (day.routeBased && day.note == null) Text(t("請查看個別站點班表。", "Check the timetable for your stop."))
        day.recyclingGroups.forEach { group ->
            WasteText(name(group.name), stream = "recycling")
            group.examples?.let { WasteText(name(it)) }
        }
        day.events.forEach { event ->
            WasteText(listOfNotNull(event.district?.let(::name), name(event.note)).joinToString(" · "))
            event.sourceUrl?.let { TextButton(onClick = { open(it) }) { Text(t("查看公告", "Read notice")) } }
        }
        val urls = (listOfNotNull(day.primarySource ?: tracker) + day.evidenceUrls).distinct()
        var expanded by rememberSaveable(day.date) { mutableStateOf(false) }
        if (urls.isNotEmpty()) TextButton(onClick = { expanded = !expanded }) { Text(t("班表來源", "Timetable sources")) }
        if (expanded) urls.forEach { url ->
            val source = sources[url]
            TextButton(onClick = { open(url) }) { WasteText(source?.title ?: url) }
            source?.let {
                WasteText(listOfNotNull(it.publisher, it.publisherUpdated?.let { d -> t("來源更新", "Publisher updated") + " · " + d },
                    it.adopted?.let { d -> t("指南更新", "Guide updated") + " · " + d },
                    it.checked?.let { d -> t("指南查核", "Guide checked") + " · " + d }).joinToString("\n"),
                    style = MaterialTheme.typography.bodySmall)
            }
        }
    }
}

internal fun shortDay(day: String, language: String) =
    LocalDate.parse(day).format(DateTimeFormatter.ofPattern(
        if (language == "en") "EEE, MMM d" else "M月d日 EEE", Locale.forLanguageTag(language)))

internal val homeRadii = listOf(50, 100, 200, 400, 800, 0)

// A saved stop is always shown separately, even when outside the local radius.
internal fun previewRadius(metres: List<Double?>): Int {
    val distance = metres.filterNotNull().maxOrNull() ?: return 100
    return homeRadii.first { it == 0 || it + 1e-8 >= distance }
}

@Composable
internal fun HomeLink(label: String, modifier: Modifier = Modifier, onClick: () -> Unit) {
    Row(modifier.fillMaxWidth().clickable(role = Role.Button, onClick = onClick)
        .heightIn(min = 48.dp).padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        WasteText(label, Modifier.weight(1f), style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.primary)
        Icon(Icons.AutoMirrored.Filled.ArrowForward, null, Modifier.size(18.dp), tint = MaterialTheme.colorScheme.primary)
    }
    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun DailyMaterials(day: AgendaDay?, language: String, title: String, status: (String) -> String,
    sources: Map<String, PublishedSource>, tracker: String?, open: (String) -> Unit) {
    fun t(zh: String, en: String) = if (language == "en") en else zh
    val changed = day?.status != "scheduled"
    var expanded by rememberSaveable(day?.date) { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(7.dp)) {
        Text(title, Modifier.semantics { heading() }, style = MaterialTheme.typography.headlineSmall)
        if (day == null) {
            Text(t("今日班表待確認", "Today’s schedule is unverified"))
        } else {
            if (changed) Text(status(day.status), style = MaterialTheme.typography.titleLarge)
            if (day.streams.isNotEmpty()) MaterialChips(day.streams, status)
            if (!changed && !expanded) {
                val groups = day.recyclingGroups.map { t(it.name.zh, it.name.en) }
                if (groups.isNotEmpty()) WasteText(groups.joinToString(" · "), style = MaterialTheme.typography.bodyMedium)
                if (day.routeBased) Text(t("依站點班表為準。", "Check the timetable for your stop."))
            }
            if (changed || expanded || day.events.isNotEmpty()) {
                AgendaEvidence(day, language, sources, tracker, open)
            }
            if (!changed && day.events.isEmpty()) HomeLink(
                if (expanded) t("收合收運詳情", "Hide collection details")
                else t("今日收運詳情與來源", "Collection details and sources")) { expanded = !expanded }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun HomeVisit(visit: VisitEntry, minute: Int, today: String, language: String, saved: Boolean,
                       directions: PlaceDirections?, walkingOrigin: Coordinates?, laterDay: String?, featured: Boolean,
                       nearHome: Boolean, onOpen: () -> Unit, onWalk: (String) -> Unit,
                       onSave: () -> Unit, onRemind: () -> Unit) {
    fun t(zh: String, en: String) = if (language == "en") en else zh
    fun local(value: BilingualText) = t(value.zh, value.en)
    val place = visit.place
    val dropOff = place.kind == "facilities"
    val delta = visit.startMinute.toInt() - minute
    val end = (visit.endMinute ?: visit.startMinute).toInt()
    val future = visit.serviceDate > today
    val scheduled = visit.serviceDate == today && minute <= end
    val time = pickupClock(visit.startMinute) + (visit.endMinute?.takeIf { it != visit.startMinute }?.let { "–" + pickupClock(it) } ?: "")
    val status = when {
        laterDay != null || visit.serviceDate != today -> shortDay(laterDay ?: visit.serviceDate, language)
        !scheduled -> t("已結束", "Finished")
        delta <= 0 -> t("班表時段內", "Scheduled now")
        delta >= 60 -> t("表定還有 ${delta / 60} 小時 ${delta % 60} 分鐘", "Scheduled in ${delta / 60} h ${delta % 60} min")
        else -> t("表定還有 $delta 分鐘", "Scheduled in $delta min")
    }
    val heading = when {
        dropOff -> t("限時收受點", "Timed drop-off")
        saved -> t("收藏站點", "Saved stop")
        nearHome -> t("住家附近下次收運", "Next pickup near home")
        else -> t("區域收運站點", "Pickup in this area")
    }
    var expanded by rememberSaveable(visit.serviceDate, place.area, place.id, time) { mutableStateOf(false) }
    val actionsVisible = featured || expanded
    val colors = MaterialTheme.colorScheme
    val showTimeFirst = if (featured) Modifier else Modifier.clickable(role = Role.Button,
        onClickLabel = if (expanded) t("收合詳情", "Hide details") else t("顯示詳情", "Show details")) { expanded = !expanded }
    Column(Modifier.fillMaxWidth().then(showTimeFirst).padding(vertical = 6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (featured || saved || dropOff) Text(heading, Modifier.semantics { heading() },
            style = MaterialTheme.typography.titleMedium, color = colors.primary)
        Text(time, style = if (featured) MaterialTheme.typography.headlineLarge else MaterialTheme.typography.titleMedium)
        val basis = when {
            visit.isHouseReference -> t("表定參考住址時間", "Published reference-house time")
            visit.isDeparture -> t("表定發車時間", "Scheduled departure")
            else -> null
        }
        Text(listOfNotNull(status, basis).joinToString(" · "), style = MaterialTheme.typography.bodyMedium, color = colors.onSurfaceVariant)
        WasteText(place.address.ifBlank { place.operator ?: place.id },
            style = if (featured) MaterialTheme.typography.titleLarge else MaterialTheme.typography.bodyLarge)
        val walking = if (walkingOrigin != null && place.point != null) {
            val point = place.point!!
            val metres = FloatArray(1)
            Location.distanceBetween(walkingOrigin.lat, walkingOrigin.lon, point.lat, point.lon, metres)
            val minutes = ceil(metres[0] / 80.0).toInt().coerceAtLeast(1)
            t("距目前位置步行約 $minutes 分鐘（直線距離）", "~$minutes min walk from here (straight-line distance)")
        } else visit.distanceMetres?.let {
            val minutes = ceil(it / 80.0).toInt().coerceAtLeast(1)
            t("距住家 ${it.roundToInt()} 公尺 · 步行約 $minutes 分鐘", "${it.roundToInt()} m from home · ~$minutes min walk")
        }
        walking?.let { Text(it, color = colors.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium) }
        if (visit.streams.isEmpty()) Text(t("收運類別待確認", "Materials unconfirmed"))
        else MaterialChips(visit.streams, { stream -> WasteKind.fromStream(stream)?.label(language) ?: stream })
        if (actionsVisible) {
            directions?.pointNote?.let { WasteText(local(it)) }
            // Keep the primary action in place as the minute clock advances during a visit.
            val early = remember(visit.serviceDate, place.id, time, scheduled) { future || delta > 30 }
            val walkFirst = !early && dropOff && directions != null
            val track = when {
                dropOff -> t("查看收受點", "View drop-off details")
                !scheduled -> t("查看收運詳情", "View pickup details")
                else -> t("追蹤這班收運", "Track this pickup")
            }
            val remind = t("設定提醒", "Set reminder")
            val primary = when {
                early -> onRemind
                walkFirst -> { { onWalk(directions!!.destination) } }
                else -> onOpen
            }
            Button(onClick = primary, modifier = Modifier.fillMaxWidth().testTag("pickup-primary"),
                shape = MaterialTheme.shapes.small) {
                Icon(if (early) Icons.Filled.Notifications else Icons.Filled.LocationOn, null, Modifier.size(20.dp))
                Spacer(Modifier.width(6.dp))
                Text(if (early) remind else if (walkFirst) local(directions!!.label) else track)
            }
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (directions != null && !walkFirst) TextButton(onClick = { onWalk(directions.destination) }) { WasteText(local(directions.label)) }
                if (!dropOff) TextButton(onClick = onSave) { Text(if (saved) t("移除收藏", "Remove saved stop") else t("收藏站點", "Save stop")) }
                if (!early) TextButton(onClick = onRemind) { Text(remind) }
            }
            if (early || walkFirst) HomeLink(track, Modifier.testTag("pickup-open")) { onOpen() }
            val context = listOfNotNull(place.district, place.route, place.operator).distinct().joinToString(" · ")
            if (context.isNotEmpty()) WasteText(context, style = MaterialTheme.typography.bodySmall)
        } else Text(t("查看詳情", "Show details"), color = colors.primary, style = MaterialTheme.typography.labelMedium)
        if (!featured) HorizontalDivider(color = colors.outlineVariant)
    }
}

/** A single accessible target for selecting a civil day or opening it from Home. */
@Composable
internal fun CollectionDayRow(day: AgendaDay, language: String, status: (String) -> String,
                              active: Boolean, onClick: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    Surface(color = if (active) colors.primaryContainer else colors.surface, shape = MaterialTheme.shapes.small) {
        Column(Modifier.fillMaxWidth().testTag("collection-day-" + day.date)
            .semantics { selected = active }.clickable(role = Role.Button, onClick = onClick)
            .heightIn(min = 52.dp).padding(horizontal = 14.dp, vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(shortDay(day.date, language), style = MaterialTheme.typography.titleMedium)
                    if (day.status != "scheduled" || day.streams.isEmpty() || day.events.isNotEmpty()) {
                        Text(status(day.status), style = MaterialTheme.typography.bodyMedium)
                    }
                }
                Icon(Icons.AutoMirrored.Filled.ArrowForward, null, Modifier.size(18.dp), tint = colors.primary)
            }
            if (day.streams.isNotEmpty()) MaterialChips(day.streams, status, style = MaterialTheme.typography.labelMedium)
        }
    }
}
