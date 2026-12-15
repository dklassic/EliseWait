package tw.elisewait.app

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import tw.elisewait.core.*

@Composable
internal fun MinistryRoutes(
    edition: Edition, client: EditionClient, release: Release?, region: RegionalDirectory?, area: String, city: String,
    initialDistrict: String, initialStop: String?, itemDays: ByteArray, language: String,
    date: String, material: String, changeDate: (String) -> Unit, changeMaterial: (String) -> Unit,
    open: (String) -> Unit, share: (String) -> Unit, onLocal: (String) -> Unit, close: () -> Unit,
) {
    fun t(zh: String, en: String) = if (language == "en") en else zh
    fun local(value: BilingualText) = t(value.zh, value.en)
    fun streamName(key: String) = when (key) {
        "general" -> t("一般垃圾","General garbage"); "food" -> t("廚餘","Food scraps")
        "recycling" -> t("資源回收","Recycling"); else -> t("全部類型","All materials")
    }
    var directory by remember(area,release) { mutableStateOf<MinistryDirectory?>(null) }
    var query by rememberSaveable { mutableStateOf("") }
    val districtNames = remember(edition, area) { edition.districts(area).associate { it.id to it.name.en } }
    fun districtName(value: String) = if (language == "en") districtNames[value] ?: value else value
    var district by rememberSaveable { mutableStateOf(initialDistrict) }
    var route by remember { mutableStateOf<MinistryRoute?>(null) }
    var stop by rememberSaveable { mutableStateOf(initialStop) }
    var visit by remember { mutableStateOf<MinistryVisit?>(null) }
    var routes by remember { mutableStateOf(emptyList<MinistryRoute>()) }
    var cards by remember { mutableStateOf(emptyList<MinistryCard>()) }
    var offset by remember { mutableIntStateOf(0) }
    var more by remember { mutableStateOf(false) }
    var retry by remember { mutableIntStateOf(0) }
    var failed by remember { mutableStateOf(false) }
    LaunchedEffect(area, release,retry) {
        failed=false
        try { directory=client.ministry(area,release) } catch (cancelled: CancellationException) { throw cancelled }
        catch (_: Exception) { failed=true }
    }
    LaunchedEffect(directory, district, query, route?.id, stop, date, material, offset) {
        val data=directory ?: return@LaunchedEffect
        val selected=stop
        val routeId=route?.id
        val localizedQuery = districtNames.entries.fold(query) { text, (id, english) -> text.replace(english, id, ignoreCase = true) }
        if (selected!=null) {
            visit = withContext(Dispatchers.Default) {
                val candidate = data.visit(selected, date, material, itemDays, false) ?: return@withContext null
                val scope = candidate.route.district
                val changed = region?.serviceChanged(scope, date) ?: run {
                    val context = tw.elisewait.core.Context(area, date, scope, null)
                    val status = runCatching { edition.agenda(context).firstOrNull()?.status }.getOrNull()
                    status in listOf("special", "suspended")
                }
                if (changed) data.visit(selected, date, material, itemDays, true) else candidate
            }
        } else if (routeId!=null) {
            val batch=withContext(Dispatchers.Default) { data.cards(routeId,city,localizedQuery,offset.toUInt()) }
            cards=cards.take(offset)+batch
            more=batch.size==25
        } else {
            val batch=withContext(Dispatchers.Default) { data.routes(district,city,localizedQuery,offset.toUInt()) }
            routes=routes.take(offset)+batch
            more=batch.size==25
        }
    }
    fun back() {
        if (stop!=null) { route=visit?.route; stop=null; query=""; offset=0 }
        else if (route!=null) { route=null; offset=0 }
        else close()
    }
    Dialog(onDismissRequest=::back, properties=DialogProperties(usePlatformDefaultWidth=false)) {
        Surface(Modifier.fillMaxSize()) {
            BackHandler { back() }
            LazyColumn(Modifier.fillMaxSize().safeDrawingPadding(),contentPadding=PaddingValues(16.dp),verticalArrangement=Arrangement.spacedBy(8.dp)) {
                item { Row(modifier=Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceBetween) {
                    Text(t("環境部路線班表","Ministry timetables"),style=MaterialTheme.typography.titleLarge,modifier=Modifier.weight(1f))
                    TextButton(onClick=::back) { Text(if (stop!=null||route!=null)t("返回","Back") else t("關閉","Close")) }
                } }
                if (failed) item { Text(t("無法載入目錄。","The directory could not be loaded.")); TextButton(onClick={ retry++ }) { Text(t("重試","Retry")) } }
                else if (directory==null) item { CircularProgressIndicator() }
                else if (stop!=null) {
                    val entry=visit
                    if (entry==null) item { Text(t("目前目錄未列此站。","This stop is missing from the current directory.")) }
                    else {
                        item {
                            WasteText(entry.card.address,style=MaterialTheme.typography.headlineSmall)
                            WasteText(listOf(districtName(entry.route.district),entry.route.code,entry.route.name).joinToString(" · "))
                            PickupDateField(date, language, changeDate)
                            Choice(t("收運類型","Material"),streamName(material),listOf("","general","food","recycling").map{it to streamName(it)},onPick=changeMaterial)
                            WasteText(local(entry.explanation)); entry.time?.let { Text(it,style=MaterialTheme.typography.titleLarge) }
                        }
                        items(entry.materials,key={it.material}) { m ->
                            WasteText(streamName(m.material),stream=m.material)
                            val names=if(language=="en") listOf("","Mon","Tue","Wed","Thu","Fri","Sat","Sun") else listOf("","一","二","三","四","五","六","日")
                            Text(if(m.days.isEmpty())t("無收運日","No collection days") else m.days.joinToString(" · "){names.getOrElse(it.toInt()){""}})
                            if(m.printedTime.isNotEmpty()) Text(m.printedTime)
                        }
                        items(entry.localIds) { id -> TextButton(onClick={ close(); onLocal(id) }) { Text(t("查看地方班次","Open the local timetable")) } }
                        item {
                            if(entry.route.repeatedNumbers.isNotEmpty()) Text(t("官方路線圖重複使用站號，先後順序待確認。","The diagram repeats stop numbers. Travel order is unconfirmed."))
                            entry.previous?.let { previous -> TextButton(onClick={stop=previous.id}){Text(t("上一個表列站點","Previous listed stop")+" · "+previous.address)} }
                            entry.next?.let { next -> TextButton(onClick={stop=next.id}){Text(t("下一個表列站點","Next listed stop")+" · "+next.address)} }
                            TextButton(onClick={open(entry.route.timetableUrl)}){Text(t("官方班表","Official timetable"))}
                            TextButton(onClick={open(entry.route.diagramUrl)}){Text(t("官方路線圖","Official route diagram"))}
                            entry.cardUrl?.let { url -> TextButton(onClick={open(url)}){ Text(t("官方站點卡","Official stop card")) } }
                            if(entry.checked.isNotBlank()) Text(t("核對日期","Checked")+" · "+entry.checked)
                            publicLink(PublicDestination(area,DestinationKind.STOP,entry.card.id,date,material.ifEmpty{null},language,entry.route.district,days=itemDays.takeIf { it.isNotEmpty() }?.joinToString(",")))?.let { link ->
                                TextButton(onClick={share(link)}) {Text(t("分享站點","Share stop"))}
                            }
                        }
                    }
                } else if (route!=null) {
                    val current=route!!
                    item {
                        WasteText(current.name,style=MaterialTheme.typography.titleLarge)
                        WasteText(listOf(districtName(current.district),current.code,local(current.method)).joinToString(" · "))
                        TextButton(onClick={open(current.timetableUrl)}){Text(t("官方班表","Official timetable"))}
                        TextButton(onClick={open(current.diagramUrl)}){Text(t("官方路線圖","Official route diagram"))}
                        current.note?.let { WasteText(local(it)) }
                        if(current.repeatedNumbers.isNotEmpty()) Text(t("站號重複，請依地址辨識。","Use the address to distinguish repeated stop numbers."))
                    }
                    item { OutlinedTextField(query, { query = it; offset = 0 }, singleLine = true, label = { Text(t("搜尋這條路線的站點", "Search stops on this route")) }) }
                    items(cards,key={it.id}) { card -> TextButton(onClick={stop=card.id}){ WasteText("${card.number} · ${card.address}") } }
                } else {
                    item {
                        val choices=listOf("" to t("全部行政區","All districts"))+directory!!.districts().map{it to districtName(it)}
                        Choice(t("行政區","District"),districtName(district).ifEmpty{choices.first().second},choices){district=it;offset=0}
                        OutlinedTextField(query,{query=it;offset=0},singleLine=true,label={Text(t("站點地址或路線","Stop address or route"))})
                    }
                    if(routes.isEmpty()) item { Text(t("查無符合的路線。","No matching routes.")) }
                    items(routes,key={it.id}){r ->
                        TextButton(onClick={ route=r;offset=0 }) { Column(Modifier.fillMaxWidth()) {
                            WasteText(r.name.ifEmpty{r.code});Text("${districtName(r.district)} · ${r.code} · ${r.count} "+t("站","stops"))
                        } }
                    }
                }
                if (stop==null && more) item {TextButton(onClick={offset+=25}){Text(t("顯示更多","Show more"))}}
            }
        }
    }
}
