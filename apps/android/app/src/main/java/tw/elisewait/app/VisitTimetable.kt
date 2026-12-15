package tw.elisewait.app

import androidx.compose.foundation.layout.Column
import androidx.compose.ui.Modifier
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import tw.elisewait.core.VisitDetail

@Composable
internal fun VisitTimetable(visit: VisitDetail, id: String, date: String, material: String, language: String,
    changeDate: (String) -> Unit, changeMaterial: (String) -> Unit, select: (String) -> Unit, open: (String) -> Unit) {
    fun t(zh: String,en: String) = if(language=="en")en else zh
    fun name(key: String)=when(key) {
        "general","garbage" -> t("一般垃圾","General waste")
        "food" -> t("廚餘","Food scraps"); "recycling" -> t("資源回收","Recycling")
        else -> t("全部類型","All materials")
    }
    var expanded by rememberSaveable(id) { mutableStateOf(false) }
    var limit by rememberSaveable(id) { mutableIntStateOf(20) }
    Column {
        PickupDateField(date, language, changeDate)
        Choice(t("收運類型","Material"),name(material),listOf("","garbage","recycling","food").map{it to name(it)},onPick=changeMaterial)
        WasteText(t(visit.note.zh,visit.note.en))
        if (visit.scheduled && visit.materials.isNotEmpty()) MaterialChips(visit.materials, ::name)
        visit.source?.let { url -> TextButton(onClick={open(url)}) {Text(t("收運日依據","Service-day source"))} }
        if(visit.ordered) {
            TextButton(onClick={expanded=!expanded}) { Text(t("班次站序","Stops on this run")+" · "+visit.stops.size) }
            if(expanded) {
                if(!visit.complete)Text(t("此處只列已公布的站點。","Only the published portion of this route is available."))
                for(stop in visit.stops.take(limit)) TextButton(onClick={select(stop.id)}) {
                    Text((if(stop.id==id)"✓ " else "")+listOfNotNull(stop.sequence?.toString(),stop.time,stop.address).joinToString(" · "))
                }
                if(visit.stops.size>limit)TextButton(onClick={limit+=20}){Text(t("顯示更多站點","Show more stops"))}
            }
        }
    }
}

@Composable
internal fun PickupDateField(date: String, language: String, changeDate: (String) -> Unit,
    modifier: Modifier = Modifier, label: String? = null) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val current = runCatching { java.time.LocalDate.parse(date) }.getOrElse { java.time.LocalDate.now(java.time.ZoneId.of("Asia/Taipei")) }
    TextButton(modifier = modifier, onClick = {
        android.app.DatePickerDialog(context, { _, year, month, day ->
            changeDate(java.time.LocalDate.of(year, month + 1, day).toString())
        }, current.year, current.monthValue - 1, current.dayOfMonth).show()
    }) { Text(label ?: ((if (language == "en") "Collection date" else "收運日期") + " · " + current)) }
}
