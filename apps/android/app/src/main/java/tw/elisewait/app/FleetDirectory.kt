package tw.elisewait.app

import androidx.compose.material3.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import tw.elisewait.core.TruckFix
import java.time.Instant
import java.time.ZoneId

internal fun visibleFleetFixes(fixes: List<TruckFix>, area: String, route: String, date: String, stream: String, today: String, query: String): List<TruckFix> =
    fixes.filter { fix ->
        val routeMatches = route.isEmpty() || (area == "new-taipei" && fix.route == route && date == today
            && stream in listOf("", "general","garbage") && Instant.ofEpochMilli(fix.observedMs).atZone(ZoneId.of("Asia/Taipei")).toLocalDate().toString() == date)
        date == today && routeMatches && (query.isEmpty() || listOf(fix.plate,fix.route,fix.address).joinToString(" ").contains(query,ignoreCase=true))
    }

@Composable
internal fun FleetDirectory(fresh: List<TruckFix>, stale: List<TruckFix>, query: String, language: String,
    selectedLine: String, selectLine: ((String) -> Unit)?, changeQuery: (String) -> Unit, focus: (TruckFix) -> Unit) {
    fun t(zh: String,en: String) = if(language=="en")en else zh
    var expanded by rememberSaveable { mutableStateOf(false) }
    var limit by rememberSaveable(query) { mutableIntStateOf(25) }
    TextButton(onClick={expanded=!expanded}){Text(t("車輛回報","Vehicle reports")+" · ${fresh.size} / ${fresh.size + stale.size}")}
    if(expanded) {
        OutlinedTextField(query,changeQuery,singleLine=true,label={Text(t("車號、地址或路線","Plate, address or route"))})
        for((i,fix) in (fresh+stale).take(limit).withIndex()) {
            if(i<fresh.size) TextButton(onClick={expanded = false; focus(fix)}){Text(fix.plate+" · "+fix.route)}
            else Text(t("較舊回報","Older report")+" · "+fix.plate+" · "+fix.route)
            if (selectLine != null && fix.route != selectedLine && Regex("[0-9]{6}").matches(fix.route)) {
                TextButton(onClick = { selectLine(fix.route) }) { Text(t("查看路線", "Open line") + " " + fix.route) }
            }
            if(fix.address.isNotEmpty())WasteText(fix.address)
            Text(Instant.ofEpochMilli(fix.observedMs).atZone(ZoneId.of("Asia/Taipei")).format(java.time.format.DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm z")))
        }
        if(limit<fresh.size+stale.size)TextButton(onClick={limit+=25}){Text(t("顯示更多車輛","Show more vehicles"))}
    }
}


@Composable
internal fun VehicleSummary(fix: TruckFix, language: String, close: () -> Unit) {
    val observed = Instant.ofEpochMilli(fix.observedMs).atZone(ZoneId.of("Asia/Taipei"))
        .format(java.time.format.DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm z"))
    PaperPanel(Modifier.semantics { liveRegion = LiveRegionMode.Polite }) {
        Text(listOf(fix.plate, fix.route).filter { it.isNotBlank() }.joinToString(" · "), style = MaterialTheme.typography.titleMedium)
        Text((if (language == "en") "GPS observation" else "GPS 觀測時間") + " · " + observed)
        if (fix.address.isNotBlank()) WasteText(fix.address)
        TextButton(onClick = close) { Text(if (language == "en") "Close report" else "關閉回報") }
    }
}
