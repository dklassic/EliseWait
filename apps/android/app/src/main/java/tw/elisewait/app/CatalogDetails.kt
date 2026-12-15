package tw.elisewait.app

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import tw.elisewait.core.*

internal fun publishedStatus(status: String, language: String) = if (language == "en")
    mapOf("可回收" to "Recyclable", "不可回收" to "Non-recyclable")[status] ?: status else status

internal fun handoffAction(action: String, language: String): String {
    val names = when (action) {
        "booking" -> "預約清運" to "Book collection"
        "dropoff" -> "官方交付指引" to "Official handover guidance"
        "consult" -> "查詢交付單位" to "Find the handoff service"
        "components" -> "分開交付" to "Separate the components"
        "stop" -> "確認站點班次" to "Check the schedule for your stop"
        "unknown" -> "收運日待確認" to "Pickup day unverified"
        "scheduled" -> "收運日" to "Collection days"
        "condition" -> "選擇物品狀況" to "Choose the item condition"
        "location" -> "選擇所在地" to "Choose your locality"
        else -> "官方清運服務" to "City collection service"
    }
    return if (language == "en") names.second else names.first
}

internal fun weekdayName(day: Byte, language: String) =
    (if (language == "en") listOf("Mon","Tue","Wed","Thu","Fri","Sat","Sun")
    else listOf("週一","週二","週三","週四","週五","週六","週日")).getOrNull(day.toInt()-1).orEmpty()

internal fun pickupDescription(plan: PickupPlan, language: String): String = when {
    plan.partial -> if (language == "en") "Only published pickup days are shown." else "僅列出已公布收運日。"
    plan.routeBased -> if (language == "en") "Collection varies by stop or route." else "各站點或路線的班次不同。"
    else -> handoffAction(plan.kind, language)
}

@Composable internal fun ConditionSummary(edition: Edition?, context: Context, item: String, condition: String, language: String) {
    val plan by produceState<PickupPlan?>(null, edition, context, item, condition) {
        value = withContext(Dispatchers.Default) { optional { edition?.guidance(item, context, condition)?.pickup } }
    }
    plan?.let { Text((listOf(pickupDescription(it,language)) + it.days.map { day -> weekdayName(day, language) } +
        listOfNotNull(it.nextDate)).joinToString(" · "), style = MaterialTheme.typography.bodySmall) }
}

@Composable internal fun SortingHelp(edition: Edition, area: String, district: String, language: String,
                                      open: (String) -> Unit, chooseDistrict: (String) -> Unit) {
    var expanded by rememberSaveable(area, district) { mutableStateOf(false) }
    fun t(zh: String, en: String) = if (language == "en") en else zh
    Column {
        TextButton(onClick = { expanded = !expanded }) { Text(t("都不符合？聯絡分類單位", "None of these fit? Get sorting help")) }
        if (expanded) {
            val support = edition.itemSupport(area, district, "")
            edition.municipalities().find { it.id == area }?.let { city ->
                TextButton(onClick = { open(city.guidanceUrl) }) { Text(t("縣市官方分類查詢", "Municipal sorting directory")) }
            }
            support.phones.forEach { number ->
                TextButton(onClick = { open("tel:" + if (number.startsWith("0")) "+886" + number.drop(1) else number) }) { Text(district + " · " + number) }
            }
            if (support.phones.isEmpty()) {
                if (support.districtAvailable && district.isEmpty()) {
                    Choice(t("選擇地區以查詢清潔隊", "Choose a district for the cleaning team"), "",
                        edition.districts(area).map { it.id to t(it.name.zh, it.name.en) }, onPick = chooseDistrict)
                }
                support.hotline?.let { number -> TextButton(onClick = { open("tel:" + number) }) {
                    WasteText(t("全國資源回收專線", "Taiwan recycling helpline") + " · " + number)
                } }
                support.hotlineUrl?.let { url -> TextButton(onClick = { open(url) }) { Text(t("專線來源", "Helpline source")) } }
            }
            TextButton(onClick = { open(support.directoryUrl) }) { Text(t("清潔隊通訊錄", "Cleaning team directory")) }
        }
    }
}

@Composable internal fun ItemComparison(edition: Edition, context: Context, detail: ItemGuidance, condition: String?,
                                        language: String, open: (String) -> Unit, select: (String) -> Unit) {
    fun t(zh: String, en: String) = if (language == "en") en else zh
    fun local(label: BilingualText) = t(label.zh, label.en)
    var expanded by rememberSaveable(context.area, detail.item.id) { mutableStateOf(false) }
    val suggest = detail.handoffs.all { it.basis == "local-confirmation" }
    val photoExamples by produceState<List<MunicipalPhotoExamples>>(emptyList(), edition, context.area, context.date, detail.item.id, detail.handoffs.size) {
        value = withContext(Dispatchers.Default) { optional { edition.photoExamples(context, detail.item.id, detail.handoffs.size != 1) }.orEmpty() }
    }
    val comparison by produceState<Comparison?>(null, edition, context.area, context.date, detail.item.id, condition, expanded || suggest) {
        value = if (expanded || suggest) withContext(Dispatchers.Default) { optional { edition.compareItem(context, detail.item.id, condition) } } else null
    }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (suggest) comparison?.let { result ->
            result.consensus?.let { stream ->
                Text(t("其他有指引的縣市均採此分類。交付前請洽當地清潔隊。", "Other municipalities with guidance agree. Confirm with your local cleaning team before disposal.") + " (" + result.count + ")")
                WasteText(streamLabel(stream,language), stream=stream)
            }
        }
        photoExamples.forEach { example ->
            Text(t("物品辨識參考 · ", "Identification example · ") + local(example.name), style = MaterialTheme.typography.titleMedium)
            MunicipalPhotos(example.photos, local(detail.item.name), local(example.name), language, open)
        }
        TextButton(onClick = { expanded = !expanded }) { Text(t("其他縣市如何分類這項物品", "How other municipalities sort this item")) }
        if (expanded) {
            val result = comparison
            if (result == null) CircularProgressIndicator()
            else if (result.examples.isEmpty()) Text(t("其他縣市尚無此品項的指引。", "No other municipal item guidance is available."))
            else result.examples.forEach { city ->
                Text(local(city.name), style = MaterialTheme.typography.titleMedium)
                city.handoffs.forEach { row ->
                    row.officialStatus?.let { Text(publishedStatus(it,language) + (row.officialCategory?.let { cat -> " · " + local(cat) }.orEmpty())) }
                        ?: WasteText(streamLabel(row.stream,language), stream=row.stream)
                    WasteText(local(row.instructions))
                    row.evidenceUrls.firstOrNull()?.let { url -> TextButton(onClick = {open(url)}) { Text(t("官方依據","Official guidance")) } }
                }
                TextButton(onClick = { select(city.area) }) { Text(t("查看適用地區與條件","See applicable locations and conditions")) }
            }
        }
    }
}

internal fun sourceTopic(topic: String, language: String): String {
    val pair = when (topic) {
        "rules" -> "分類標準" to "Sorting rules"
        "calendars" -> "收運時程" to "Collection schedules"
        "bulky" -> "大型廢棄物" to "Bulky waste"
        "dataset" -> "資料集" to "Datasets"
        "directory" -> "地方服務" to "Local services"
        else -> return topic
    }
    return if (language == "en") pair.second else pair.first
}

internal fun snapshotURL(filename: String) = if (filename.matches(Regex("[A-Za-z0-9_-]+[.]json")))
    "https://elise-wait.chosenconcept.workers.dev/data/snapshots/" + filename else null

@Composable internal fun SourceCredits(edition: Edition, language: String, open: (String) -> Unit, select: (String) -> Unit) {
    fun t(zh: String,en: String) = if (language == "en") en else zh
    val context = androidx.compose.ui.platform.LocalContext.current
    var expanded by rememberSaveable { mutableStateOf(false) }
    var readingLanguage by rememberSaveable { mutableStateOf("") }
    val credits by produceState<List<List<String>>>(emptyList(), expanded) {
        if (expanded) value = withContext(Dispatchers.IO) {
            optional { context.assets.open("sorting/credits.json").bufferedReader().use { reader ->
                val json = org.json.JSONArray(reader.readText())
                (0 until json.length()).map { i -> val row = json.getJSONArray(i); (0..2).map { row.getString(it) } }
            } }.orEmpty()
        }
    }
    val readings = remember(edition,readingLanguage) { edition.regionalReadings(readingLanguage) }
    Column {
        TextButton(onClick={expanded = !expanded}) { Text(t("資料授權與讀音來源","Data licenses and reading sources")) }
        if (expanded) {
            credits.forEach { row -> TextButton(onClick={open(row[2])}) { WasteText(t(row[0],row[1])) } }
            Choice(t("已核對的讀音","Verified readings"), when(readingLanguage) {
                "hakka" -> t("客語","Hakka"); "taiwanese" -> t("台語","Taiwanese"); else -> t("選擇語言","Choose a language")
            }, listOf("" to t("選擇語言","Choose a language"),"taiwanese" to t("台語","Taiwanese"),"hakka" to t("客語","Hakka"))) { readingLanguage=it }
            if (readingLanguage.isNotEmpty()) Text(readings.size.toString() + " " + t("個品項","items"))
            readings.forEach { row -> TextButton(onClick={select(row.item.id)}) {
                Column { WasteText(t(row.item.name.zh,row.item.name.en)); Text(row.readings, style=MaterialTheme.typography.bodySmall) }
            } }
        }
    }
}

@Composable
internal fun MunicipalPhotos(photos: List<ReferencePhoto>, itemName: String, city: String, language: String, open: (String) -> Unit) {
    if (photos.isEmpty()) return
    photos.forEachIndexed { index, photo ->
        val original = photo.publisherName?.takeIf { it.isNotBlank() }
        val name = if (original != null && original != itemName) "$itemName ($original)" else itemName
        val number = if (photos.size > 1) " " + (index + 1) else ""
        val alt = if (language == "en") "Municipal reference photo of $name$number" else "${name}的市府參考照片$number"
        photo.inlineUrl?.takeIf { it.startsWith("https://") }?.let { url ->
            coil.compose.AsyncImage(model = url, contentDescription = alt,
                modifier = Modifier.fillMaxWidth().heightIn(max = 240.dp))
        }
        val action = (if (photo.sourcePage) {
            if (language == "en") "View the illustrated municipal guide" else "查看官方圖文指引"
        } else {
            if (language == "en") "Open city reference photo" else "查看市府參考照片"
        }) + number
        TextButton(onClick = { open(photo.photoUrl) }) { WasteText(name + " · " + action) }
    }
    WasteText(if (language == "en") "Reference images from $city environmental authorities" else "${city}環保單位圖文資料",
        style = MaterialTheme.typography.bodySmall)
}

@Composable internal fun CatalogCitations(release: Release?, urls: List<String>, language: String, open: (String) -> Unit) {
    if (urls.isEmpty()) return
    val context = androidx.compose.ui.platform.LocalContext.current
    var shown by rememberSaveable(urls) { mutableStateOf(false) }
    fun t(zh: String,en: String) = if (language == "en") en else zh
    val sources by produceState<List<PublishedSource>>(emptyList(), shown, release, urls) {
        if (shown) value=withContext(Dispatchers.IO) {
            optional { release?.sourceDetails(urls) } ?: optional { context.assets.open("sorting/source-records.json").use {
                publishedSourceDetails(it.readBytes(), urls)
            } }.orEmpty()
        }
    }
    Column {
        TextButton(onClick={shown = !shown}) { Text(t("資料來源與查核日期","Sources and verification dates")) }
        if (shown) urls.forEach { url ->
            val source=sources.firstOrNull { it.url == url }
            TextButton(onClick={open(url)}) { WasteText(source?.title ?: android.net.Uri.parse(url).host ?: url) }
            source?.checked?.let { Text(t("指南查核","Guide checked") + " · " + it) }
            source?.adopted?.let { Text(t("指南更新","Guide updated") + " · " + it) }
            source?.publisherUpdated?.let { Text(t("來源更新","Publisher updated") + " · " + it) }
        }
    }
}

@Composable internal fun CatalogDayContext(edition: Edition, context: Context, plan: PickupPlan,
                                            language: String, open: (String) -> Unit) {
    val day by produceState<AgendaDay?>(null, edition, context) {
        value = withContext(Dispatchers.Default) { optional { edition.agenda(context).firstOrNull() } }
    }
    if (plan.routeBased) day?.scope?.let { WasteText(if (language == "en") it.en else it.zh) }
    if (plan.notice != null) day?.primarySource?.let { url ->
        TextButton(onClick = { open(url) }) { Text(if (language == "en") "Official schedule notice" else "官方調整公告") }
    }
}
