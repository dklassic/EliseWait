package tw.elisewait.app

import android.content.Context
import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.ReportDrawnWhen
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.clickable
import androidx.compose.ui.semantics.Role
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.filled.DateRange
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Clear
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.LocationOn
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.Search
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.core.net.toUri
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import tw.elisewait.core.BilingualText
import tw.elisewait.core.Context as SortingContext
import tw.elisewait.core.Edition
import tw.elisewait.core.MunicipalCatalog
import tw.elisewait.core.ItemGuidance
import tw.elisewait.core.PublicDestination
import tw.elisewait.core.DestinationKind
import tw.elisewait.core.Release
import tw.elisewait.core.publicLink
import tw.elisewait.core.readDestination
import tw.elisewait.core.recordReminderOccurrence
import java.time.LocalDate
import java.time.ZoneId
import java.util.UUID

internal data class DestinationRequest(val target: PublicDestination, val delivery: UUID = UUID.randomUUID(), val showMap: Boolean = false)

internal fun Context.sharePublicLink(link: String) {
    val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, ShareRouting.link(link))
    startActivity(Intent.createChooser(send, null))
}

internal const val OPEN_PICKUP_REMINDER = "tw.elisewait.app.OPEN_PICKUP_REMINDER"
private const val PENDING_DESTINATION = "pending-destination"
private val destinationSaver = listSaver<DestinationRequest?, String>(
    save = { request -> request?.let { listOf(publicLink(it.target).orEmpty(), it.delivery.toString(), it.showMap.toString()) }.orEmpty() },
    restore = { values ->
        values.firstOrNull()?.let(::readDestination)?.let { DestinationRequest(it, UUID.fromString(values[1]), values.getOrNull(2) == "true") }
    },
)

class MainActivity : ComponentActivity() {
    private var destination by mutableStateOf<DestinationRequest?>(null)

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        readDestinationIntent(intent)?.let { destination = it }
    }
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        destination = if (savedInstanceState == null) readDestinationIntent(intent)
            else savedInstanceState.getString(PENDING_DESTINATION)?.let(::readDestination)?.let { DestinationRequest(it) }
        val reportStartup = savedInstanceState == null && destination == null
        setContent {
            EliseTheme {
                Surface(color = MaterialTheme.colorScheme.background) { AppScreen(destination, reportStartup) { destination = null } }
            }
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        destination?.let { outState.putString(PENDING_DESTINATION, publicLink(it.target)) }
        super.onSaveInstanceState(outState)
    }

    private fun readDestinationIntent(intent: Intent): DestinationRequest? {
        val explicitReminder = intent.action == OPEN_PICKUP_REMINDER
        val publicUrl = if (explicitReminder) null else intent.data?.toString()
        val url = publicUrl ?: intent.getStringExtra("url") ?: return null
        val target = readDestination(url) ?: return null
        val occurrence = if (publicUrl == null) intent.getStringExtra("occurrence") else null
        if (explicitReminder && occurrence == null) return null
        if (occurrence != null) {
            if (target.kind != DestinationKind.STOP && target.kind != DestinationKind.FACILITY) return null
            val preferences = getSharedPreferences("reminder-navigation", MODE_PRIVATE)
            val key = "opened-reminder-occurrences"
            val history = preferences.getString(key, "").orEmpty().lineSequence().filter { it.isNotEmpty() }.toList()
            val updated = recordReminderOccurrence(occurrence, history) ?: return null
            preferences.edit().putString(key, updated.joinToString("\n")).apply()
        }
        return DestinationRequest(target)
    }
}

internal fun openBundledEdition(context: Context): Edition {
    val assets = context.assets
    fun load(path: String) = assets.open("sorting/$path").use { it.readBytes() }
    return Edition.open(
        load("search.json"), load("guide.json"),
        assets.list("sorting/catalogs").orEmpty().filter { it.endsWith(".json") }
            .sorted().map { load("catalogs/$it") }
    )
}

internal enum class MainTab(val tag: String, val zh: String, val en: String, val icon: ImageVector) {
    HOME("home", "首頁", "Home", Icons.Filled.Home),
    SORTING("sorting", "分類", "Guide", Icons.Filled.Search),
    AGENDA("agenda", "日程", "Agenda", Icons.Filled.DateRange),
    PLACES("places", "地點", "Places", Icons.Filled.LocationOn),
    MORE("more", "更多", "More", Icons.Filled.MoreVert),
}

@Composable
@OptIn(ExperimentalLayoutApi::class, ExperimentalComposeUiApi::class)
private fun AppScreen(link: DestinationRequest?, reportStartup: Boolean, consumed: () -> Unit) {
    val context = LocalContext.current
    val focus = LocalFocusManager.current
    val searchList = rememberLazyListState()
    val preferences = remember { context.getSharedPreferences("sorting", Context.MODE_PRIVATE) }
    fun preferredLanguage() = preferences.getString("language", null)
        ?: if (java.util.Locale.getDefault().language == "en") "en" else "zh-Hant-TW"
    fun preferredArea() = preferences.getString("municipality", null) ?: "taipei"
    // The visible destination may be shared, or may belong to a different town.
    // Persist only explicit preference changes. Retain the viewed context across rotation.
    var language by rememberSaveable { mutableStateOf(preferredLanguage()) }
    var area by rememberSaveable { mutableStateOf(preferredArea()) }
    var district by rememberSaveable { mutableStateOf(preferences.getString("district", "").orEmpty()) }
    var village by rememberSaveable { mutableStateOf(preferences.getString("village", "").orEmpty()) }
    var guideExpanded by rememberSaveable { mutableStateOf(false) }
    var guideStep by rememberSaveable { mutableStateOf<String?>(null) }
    var release by remember { mutableStateOf<Release?>(null) }
    var tab by rememberSaveable { mutableStateOf(MainTab.HOME) }
    val tabState = rememberSaveableStateHolder()
    var page by rememberSaveable { mutableStateOf<ServicePage?>(null) }
    var bulkyItem by rememberSaveable { mutableStateOf<String?>(null) }
    var publicDestination by rememberSaveable(stateSaver = destinationSaver) { mutableStateOf<DestinationRequest?>(null) }
    var tag by rememberSaveable { mutableStateOf("") }
    var edition by remember { mutableStateOf<Edition?>(null) }
    var failed by remember { mutableStateOf(false) }
    var query by rememberSaveable { mutableStateOf("") }
    var item by rememberSaveable { mutableStateOf<String?>(null) }
    var linkedItemDate by rememberSaveable { mutableStateOf<String?>(null) }
    var condition by rememberSaveable { mutableStateOf<String?>(null) }
    var catalog by remember { mutableStateOf<MunicipalCatalog?>(null) }
    var streamCategory by rememberSaveable { mutableStateOf("") }
    var moreMatches by rememberSaveable(query) { mutableStateOf(false) }
    val hits = catalog?.rows.orEmpty().let { if (query.isEmpty() || moreMatches) it else it.take(9) }
    var guidance by remember { mutableStateOf<ItemGuidance?>(null) }
    var itemUnavailable by remember { mutableStateOf(false) }

    if (reportStartup) {
        ReportDrawnWhen { edition != null || failed }
    }

    fun wording(zh: String, en: String) = if (language == "en") en else zh
    fun local(text: BilingualText) = wording(text.zh, text.en)
    fun selectItem(id: String?, linkDate: String? = null) {
        if (id != null) focus.clearFocus()
        item = id
        linkedItemDate = linkDate
        condition = null
    }
    fun openSource(url: String) {
        val uri = url.toUri()
        if (uri.scheme == "https" || uri.scheme == "tel") {
            val intent = Intent(if (uri.scheme == "tel") Intent.ACTION_DIAL else Intent.ACTION_VIEW, uri)
            try { context.startActivity(intent) } catch (_: android.content.ActivityNotFoundException) { }
        }
    }

    LaunchedEffect(Unit) {
        try {
            val state = withContext(Dispatchers.IO) {
                val client = EditionClient(context)
                val current = optional { client.active() }
                val sorting = current?.let { optional { it.sorting() } }
                if (sorting != null) current to sorting else null to openBundledEdition(context)
            }
            release = state.first
            edition = state.second
        } catch (error: Exception) {
            if (error is kotlinx.coroutines.CancellationException) throw error
            failed = true
        }
    }
    fun chooseArea(value: String) {
        if (area != value) {
            district = preferences.getString("district-$value", "").orEmpty()
            village = ""
            guideStep = null
            condition = null
            area = value
        }
    }
    fun chooseDistrict(value: String) {
        if (district != value) village = ""
        district = value
    }
    fun restoreHome() {
        chooseArea(preferredArea())
        chooseDistrict(preferences.getString("district", "").orEmpty())
        village = preferences.getString("village", "").orEmpty()
        language = preferredLanguage()
    }
    fun saveHome(city: String, locality: String, point: tw.elisewait.core.Coordinates?) {
        val editor = preferences.edit()
            .putString("municipality", city).putString("district", locality)
            .putString("district-$city", locality)
        if (preferredArea() != city || preferences.getString("district", null) != locality) editor.remove("village")
        if (point == null) editor.remove("home-lat").remove("home-lon").remove("home-municipality")
        else editor.putString("home-lat", point.lat.toString()).putString("home-lon", point.lon.toString())
            .putString("home-municipality", city)
        editor.apply()
        restoreHome()
        tabState.removeState(ServicePage.PLACES.name)
    }
    fun openTab(next: MainTab) {
        focus.clearFocus()
        page = null
        bulkyItem = null
        publicDestination = null
        if (next == MainTab.HOME || next == MainTab.SORTING) {
            restoreHome()
            if (linkedItemDate != null || next == MainTab.HOME) selectItem(null)
        }
        tab = next
    }
    fun openDestination(target: PublicDestination) {
        val next = when (target.kind) {
            DestinationKind.ITEM -> MainTab.SORTING
            DestinationKind.AGENDA -> MainTab.AGENDA
            else -> MainTab.PLACES
        }
        openTab(next)
        chooseArea(target.area)
        chooseDistrict(target.district.orEmpty())
        target.language?.let { language = it }
        village = target.village.orEmpty()
        if (next == MainTab.SORTING) {
            selectItem(target.id, target.date)
            condition = target.condition
        } else publicDestination = DestinationRequest(target)
    }
    LaunchedEffect(Unit) { ShareRouting.refresh() }
    LaunchedEffect(link) {
        val target = link?.target ?: return@LaunchedEffect
        openDestination(target)
        consumed()
    }
    val sortingContext = SortingContext(area, linkedItemDate ?: LocalDate.now(ZoneId.of("Asia/Taipei")).toString(),
        district.ifEmpty { null }, village.ifEmpty { null })
    fun openPickup(service: String?, date: String?, days: ByteArray = byteArrayOf(), itemID: String? = null, locality: String? = null) {
        val agenda = edition?.itemSupport(area, district, itemID.orEmpty())?.hasSchedule == false
        openDestination(PublicDestination(area, if (agenda) DestinationKind.AGENDA else DestinationKind.PLACES,
            if (agenda) "day" else "schedule", date ?: sortingContext.date, service, language, locality ?: sortingContext.district,
            item = itemID, condition = if (itemID == null) null else condition, village = sortingContext.village,
            days = days.takeIf { it.isNotEmpty() }?.joinToString(",")))
    }
    fun openClothing() = openDestination(PublicDestination(area, DestinationKind.PLACES, "clothing_bins",
        null, null, language, sortingContext.district, village = sortingContext.village))
    LaunchedEffect(edition, tab, query, tag, streamCategory, area, district, village, linkedItemDate) {
        val current = edition ?: return@LaunchedEffect
        if (tab != MainTab.SORTING) return@LaunchedEffect
        catalog = withContext(Dispatchers.Default) {
            optional { current.municipalCatalog(sortingContext, query, streamCategory, tag) }
        }
    }
    LaunchedEffect(edition, item, area, district, village, condition, linkedItemDate) {
        val current = edition ?: return@LaunchedEffect
        val selected = item ?: return@LaunchedEffect
        val request = SortingContext(area, linkedItemDate ?: LocalDate.now(ZoneId.of("Asia/Taipei")).toString(),
            district.ifEmpty { null }, village.ifEmpty { null })
        guidance = null
        itemUnavailable = false
        try {
            guidance = withContext(Dispatchers.Default) { current.guidance(selected, request, condition) }
        } catch (error: tw.elisewait.core.EditionException) {
            itemUnavailable = true
        }
    }
    val municipalities = remember(edition) { edition?.municipalities().orEmpty() }
    val currentEdition = edition
    val currentPage = page ?: when (tab) {
        MainTab.AGENDA -> ServicePage.AGENDA
        MainTab.HOME -> ServicePage.HOME
        MainTab.PLACES -> ServicePage.PLACES
        else -> null
    }
    fun goBack() {
        if (page != null) page = null else openTab(MainTab.HOME)
    }
    BackHandler(enabled = page != null || tab != MainTab.HOME) { goBack() }
    val detailList = key(item) { rememberLazyListState() }
    val browseList = key(guideStep) { rememberLazyListState() }
    Box(Modifier.fillMaxSize().semantics { testTagsAsResourceId = true }) {
        EliseWindow(language, tab, ::openTab, switchLanguage = {
            language = if (language == "en") "zh-Hant-TW" else "en"
            preferences.edit().putString("language", language).apply()
        }) {
            val layout = LocalReadingLayout.current
            if (currentPage != null) {
                if (currentEdition == null) {
                    if (failed) Text(wording("離線分類資料遺失或版本不相容。", "Offline sorting data is missing or incompatible."),
                        Modifier.padding(20.dp))
                    else CircularProgressIndicator(Modifier.align(Alignment.Center))
                } else tabState.SaveableStateProvider(currentPage.name) {
                    Services(currentPage, currentEdition, release, area, district, language, bulkyItem, publicDestination,
                        ::chooseArea, ::chooseDistrict, ::saveHome, { newRelease, newEdition -> release = newRelease; edition = newEdition },
                        ::openDestination, showBack = page != null, onSort = {
                            openTab(MainTab.SORTING)
                            selectItem(null)
                        }, onPlaces = {
                            tabState.removeState(ServicePage.PLACES.name)
                            openTab(MainTab.PLACES)
                        }, onSources = { page = ServicePage.SOURCES },
                        onMap = {
                            openTab(MainTab.PLACES)
                            publicDestination = DestinationRequest(PublicDestination(area, DestinationKind.PLACES, "schedule", null, null, language, district.ifBlank { null }), showMap = true)
                        }, onTrack = { target ->
                            openDestination(target)
                            publicDestination = DestinationRequest(target, showMap = true)
                        }, onBulky = { page = ServicePage.BULKY },
                        close = ::goBack)
                }
            } else if (tab == MainTab.MORE) {
                LazyColumn(Modifier.width(layout.single), contentPadding = PaddingValues(20.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    item { Text(wording("更多", "More"), Modifier.semantics { heading() },
                        style = MaterialTheme.typography.headlineMedium) }
                    item {
                        Choice(wording("語言", "Language"), wording("繁體中文", "English"),
                            listOf("zh-Hant-TW" to "繁體中文", "en" to "English")) {
                            language = it
                            preferences.edit().putString("language", it).apply()
                        }
                    }
                    items(listOf(ServicePage.AGENDA, ServicePage.BULKY, ServicePage.DATA, ServicePage.SOURCES)) { service ->
                        OutlinedButton(onClick = { bulkyItem = null; page = service }, modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(16.dp)) { WasteText(service.title(language), Modifier.padding(6.dp)) }
                    }
                }
            } else {
                val wide = layout.paired
                fun LazyListScope.itemTypes(currentEdition: Edition) {
                    val choices = currentEdition.guideChoices(area)
                    choices.firstOrNull { it.id == guideStep }?.let { choice -> item {
                        TextButton(onClick = { guideStep = choice.parent }) { Text(wording("上一層", "Previous category")) }
                        WasteText(local(choice.label), style = MaterialTheme.typography.titleMedium)
                        choice.stream?.let { WasteText(streamLabel(it, language), stream = it) }
                        if (choice.action == "trucks") {
                            TextButton(onClick = {
                                if (currentEdition.itemSupport(area, district, "").hasSchedule) openPickup(choice.service, null, locality = choice.actionDistrict)
                                else municipalities.firstOrNull { it.id == area }?.trackerUrl?.let(::openSource)
                            }) { Text(wording("查收運站點", "Find a collection stop")) }
                        }
                        if (choice.action == "bulky") TextButton(onClick = {
                            choice.actionDistrict?.let(::chooseDistrict); bulkyItem = null; page = ServicePage.BULKY
                        }) { WasteText(wording("預約大型廢棄物", "Arrange bulky pickup")) }
                        if (choice.wearable) TextButton(onClick = ::openClothing) { Text(wording("查找附近的舊衣回收箱", "Find nearby clothing bins")) }
                        choice.tags.distinct().forEach { id ->
                            currentEdition.tags().firstOrNull { it.id == id }?.let { entry ->
                                TextButton(onClick = { tag = id; query = ""; guideExpanded = false; guideStep = null }) { WasteText(local(entry.label)) }
                            }
                        }
                        choice.guidance?.let { WasteText(local(it)) }
                        TextButton(onClick = { openSource(choice.sourceUrl) }) { Text(wording("官方分類依據", "Municipal guidance")) }
                    } }
                    items(choices.filter { it.parent == guideStep }, key = { "guide-" + it.id }) { choice ->
                        HomeLink(local(choice.label), Modifier.testTag("guide-category-" + choice.id)) {
                            guideExpanded = true
                            guideStep = choice.id
                        }
                    }
                    item { SortingHelp(currentEdition, area, district, language, ::openSource, ::chooseDistrict) }
                }
                BackHandler(item != null || (wide && guideStep != null)) {
                    if (item != null) selectItem(null) else guideStep = null
                }
                Row(Modifier.width(if (wide) layout.pairWidth else layout.single).fillMaxHeight().padding(horizontal = 16.dp)) {
                    if (wide || item == null) {
                        LazyColumn(
                            Modifier.width(layout.primary(0.45f)).fillMaxHeight().testTag("sorting-list"),
                            state = searchList,
                            contentPadding = PaddingValues(vertical = 16.dp),
                        ) {
                            item {
                                Text(wording("垃圾分類指南", "Sorting guide"), Modifier.semantics { heading() },
                                    style = MaterialTheme.typography.headlineMedium)
                                if (municipalities.isNotEmpty()) {
                                    Choice(wording("縣市", "Municipality"),
                                        municipalities.find { it.id == area }?.let { local(it.name) } ?: area,
                                        municipalities.map { it.id to local(it.name) }, onPick = ::chooseArea)
                                }
                            }
                            when {
                                failed -> item {
                                    Text(wording("離線分類資料遺失或版本不相容。", "Offline sorting data is missing or incompatible."))
                                }
                                currentEdition == null -> item { CircularProgressIndicator() }
                                else -> {
                                    item {
                                        OutlinedTextField(
                                            query, { selectItem(null); query = it }, Modifier.fillMaxWidth().testTag("sorting-search"), singleLine = true,
                                            shape = MaterialTheme.shapes.small,
                                            colors = OutlinedTextFieldDefaults.colors(
                                                focusedContainerColor = MaterialTheme.colorScheme.surface,
                                                unfocusedContainerColor = MaterialTheme.colorScheme.surface,
                                            ),
                                            label = { Text(wording("搜尋物品", "Search items")) },
                                            leadingIcon = { Icon(Icons.Filled.Search, contentDescription = null) },
                                            trailingIcon = if (query.isEmpty()) null else ({
                                                IconButton(onClick = { selectItem(null); query = "" }) {
                                                    Icon(Icons.Filled.Clear, contentDescription = wording("清除搜尋", "Clear search"))
                                                }
                                            }),
                                            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                                            keyboardActions = KeyboardActions(onSearch = { focus.clearFocus() }),
                                        )
                                        if (query.isEmpty()) {
                                            val counts = catalog?.counts.orEmpty()
                                            Text(wording("依分類瀏覽", "Browse by category"), Modifier.semantics { heading() }
                                                .padding(top = 14.dp), style = MaterialTheme.typography.titleLarge)
                                            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                                FilterChip(selected = streamCategory == "all",
                                                    onClick = { selectItem(null); streamCategory = if (streamCategory == "all") "" else "all" },
                                                    label = { Text(wording("全部物品", "All items") + " (" + (catalog?.total ?: 0u) + ")") })
                                                counts.forEach { count ->
                                                    FilterChip(selected = streamCategory == count.stream,
                                                        onClick = { selectItem(null); streamCategory = if (streamCategory == count.stream) "" else count.stream },
                                                        label = { WasteText(streamLabel(count.stream, language) + " (" + count.count + ")", stream = count.stream) })
                                                }
                                            }
                                            val tags = catalog?.tags.orEmpty()
                                            Choice(wording("依標籤篩選", "Filter by tag"),
                                                tags.find { it.id == tag }?.let { local(it.label) } ?: wording("全部", "All"),
                                                listOf("" to wording("全部", "All")) + tags.map { it.id to local(it.label) }) { selectItem(null); tag = it }
                                        }
                                    }
                                    if (catalog?.clothing == true) item {
                                        TextButton(onClick = ::openClothing) { Text(wording("查找附近的舊衣回收箱", "Find nearby clothing bins")) }
                                    }
                                    item {
                                        municipalities.firstOrNull { it.id == area }?.let { city ->
                                            TextButton(onClick = { openSource(city.guidanceUrl) }) { Text(wording("縣市官方分類查詢", "Municipal sorting directory")) }
                                        }
                                        catalog?.lookupUrl?.let { url -> TextButton(onClick = { openSource(url) }) { Text(wording("竹縣回收凍好查（LINE）", "Hsinchu County item lookup on LINE")) } }
                                    }
                                    if (query.isEmpty() && tag.isNotEmpty()) {
                                        val choices = currentEdition.guideChoices(area)
                                        items(choices.filter { catalog?.choices?.contains(it.id) == true }) { choice ->
                                            TextButton(onClick = { guideStep = choice.id; guideExpanded = true }) { WasteText(local(choice.label)) }
                                        }
                                    }
                                    items(hits, key = { it.item.id }) { hit ->
                                        val active = item == hit.item.id
                                        ListItem(modifier = Modifier.fillMaxWidth().testTag("sorting-result-" + hit.item.id)
                                            .semantics { selected = active }
                                            .clickable(role = Role.Button) { selectItem(hit.item.id); condition = hit.condition },
                                            colors = ListItemDefaults.colors(containerColor = if (active) MaterialTheme.colorScheme.primaryContainer
                                                else MaterialTheme.colorScheme.surface),
                                            headlineContent = { WasteText(local(hit.item.name), style = MaterialTheme.typography.titleMedium) },
                                            supportingContent = {
                                                Column {
                                                    if (hit.suggestion) Text(wording("相似品名", "Suggestion"))
                                                    if (hit.chooseCondition) Text(wording("選擇材質或狀況", "Choose condition or material"))
                                                    else if (hit.officialStatus != null) Text(publishedStatus(hit.officialStatus!!, language) + hit.officialCategory?.let { " · " + local(it) }.orEmpty())
                                                    else if (hit.streams.isNotEmpty()) MaterialChips(hit.streams, { streamLabel(it, language) })
                                                }
                                            })
                                    }
                                    if (query.isNotEmpty() && !moreMatches && catalog?.rows.orEmpty().size > hits.size) item {
                                        TextButton(onClick = { moreMatches = true }) { Text(wording("更多結果", "More matches")) }
                                    }
                                    if (query.isEmpty() && tag.isEmpty() && streamCategory.isEmpty() && !guideExpanded) item {
                                        Column {
                                            Text(wording("試試搜尋", "Try a search"), Modifier.padding(top = 8.dp),
                                                style = MaterialTheme.typography.titleSmall)
                                            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                                for (example in listOf(wording("寶特瓶", "PET bottle"), wording("筍殼", "Bamboo shoot husk"),
                                                    wording("沙發", "Sofa"))) {
                                                    SuggestionChip(onClick = { selectItem(null); query = example }, label = { Text(example) })
                                                }
                                            }
                                        }
                                    }
                                    if (hits.isEmpty() && query.isNotBlank()) item { Text(wording("查無此物品", "No matching item")) }
                                    if (!wide) item {
                                        TextButton(
                                            onClick = { guideExpanded = !guideExpanded },
                                            modifier = Modifier.semantics {
                                                stateDescription = if (guideExpanded) wording("已展開", "Expanded") else wording("已收合", "Collapsed")
                                            },
                                        ) { Text(wording("依特徵判斷", "Sort by item type")) }
                                    }
                                    if (!wide && (guideExpanded || catalog?.needsGuide == true)) itemTypes(currentEdition)
                                }
                            }
                        }
                    }
                    if (wide) PaneGap(layout)
                    if (wide || item != null) {
                        LazyColumn(Modifier.weight(1f).fillMaxHeight().testTag("sorting-detail-list"),
                            state = if (item == null) browseList else detailList,
                            contentPadding = PaddingValues(vertical = 16.dp),
                            verticalArrangement = Arrangement.spacedBy(if (item == null) 4.dp else 10.dp)) {
                            if (item != null) item(key = "guide-back") {
                                TextButton(onClick = { selectItem(null) }, modifier = Modifier.testTag("guide-close-item")) {
                                    Text(if (wide) wording("返回物品分類", "Back to item types") else wording("返回搜尋", "Back to search"))
                                }
                                if (!wide) Choice(wording("縣市", "Municipality"), municipalities.find { it.id == area }?.let { local(it.name) } ?: area,
                                    municipalities.map { it.id to local(it.name) }, onPick = ::chooseArea)
                            }
                            val detail = guidance
                            when {
                                item == null -> {
                                    item {
                                        Text(wording("依特徵判斷", "Sort by item type"),
                                            Modifier.semantics { heading() }.testTag("guide-type-title"),
                                            style = MaterialTheme.typography.headlineSmall)
                                    }
                                    if (currentEdition != null) itemTypes(currentEdition)
                                }
                                itemUnavailable -> item {
                                    Text(wording("查無此物品", "No matching item"))
                                    municipalities.firstOrNull { it.id == area }?.let { city ->
                                        TextButton(onClick = { openSource(catalog?.lookupUrl ?: city.guidanceUrl) }) { Text(wording("查閱當地官方分類指引", "Open the local sorting guide")) }
                                    }
                                    TextButton(onClick = { selectItem(null); query = "" }) { Text(wording("搜尋共用詞庫", "Search all items")) }
                                }
                                detail == null -> item { CircularProgressIndicator() }
                                else -> {
                                    item { WasteText(local(detail.item.name), style = MaterialTheme.typography.headlineMedium) }
                                    item { WasteText(if (language == "en") detail.item.name.zh else detail.item.name.en) }
                                    val support = currentEdition?.itemSupport(area, district, detail.item.id)
                                    linkedItemDate?.let { date -> item { Text(wording("指引日期", "Guidance date") + " · " + date) } }
                                    val share = publicLink(PublicDestination(area, DestinationKind.ITEM, detail.item.id,
                                        linkedItemDate, null, language, district.ifEmpty { null }, condition = condition, village = village.ifEmpty { null }))
                                    if (detail.pickup.kind == "location" && currentEdition != null) item {
                                        val districts = currentEdition.districts(area)
                                        Choice(wording("行政區", "District"), districts.find { it.id == district }?.let { local(it.name) }
                                            ?: wording("全部", "All"),
                                            listOf("" to wording("全部", "All")) + districts.map { it.id to local(it.name) }, onPick = ::chooseDistrict)
                                        if (detail.pickup.subdivision == "village") {
                                            Choice(wording("村里", "Village"), village, detail.handoffs.mapNotNull { it.village }.distinct().sorted().map { it to it }) { value ->
                                                village = value
                                            }
                                        }
                                    } else if (detail.selectedCondition == null && detail.handoffs.any { it.condition != null }) {
                                        item { Text(wording("選擇物品狀況", "Choose the item’s condition")) }
                                        items(detail.handoffs.filter { it.conditionName != null }) { branch ->
                                            TextButton(onClick = { condition = branch.condition }) {
                                                Column { WasteText(local(branch.conditionName!!))
                                                    ConditionSummary(currentEdition, sortingContext, detail.item.id, branch.condition.orEmpty(), language)
                                                }
                                            }
                                        }
                                        if (currentEdition != null) item { SortingHelp(currentEdition, area, district, language, ::openSource, ::chooseDistrict) }
                                    } else if (detail.pickup.kind == "ambiguous") {
                                        item { Text(wording("此情況有多筆不同的指引，請向主管單位確認。", "Several rules apply. Check the official guidance.")) }
                                        items(detail.handoffs.flatMap { it.evidenceUrls }.distinct()) { url ->
                                            TextButton(onClick = { openSource(url) }) { Text(wording("官方依據", "Official guidance")) }
                                        }
                                    } else {
                                        items(detail.handoffs) { branch ->
                                            val status = branch.officialStatus
                                            if (status != null) Text(publishedStatus(status, language) + branch.officialCategory?.let { " · " + local(it) }.orEmpty(), style = MaterialTheme.typography.titleMedium)
                                            else {
                                                WasteText(streamLabel(branch.stream, language), stream = branch.stream, style = MaterialTheme.typography.titleMedium)
                                                branch.officialCategory?.let { Text(local(it)) }
                                            }
                                            WasteText(local(branch.instructions))
                                            branch.evidence.mapNotNull { it.detail?.let(::local) }.distinct()
                                                .filter { it != local(branch.instructions) }.forEach {
                                                    WasteText(it, style = MaterialTheme.typography.bodyMedium)
                                                }
                                            detail.pickup.notice?.let { WasteText(local(it), style = MaterialTheme.typography.bodyMedium) }
                                            if (branch.action == "booking" && branch.stream == "bulky") {
                                                Button(onClick = { bulkyItem = detail.item.id; page = ServicePage.BULKY },
                                                    modifier = Modifier.fillMaxWidth(), shape = MaterialTheme.shapes.small) {
                                                    WasteText(wording("查看大型廢棄物預約方式", "See bulky waste pickup options"))
                                                }
                                            }
                                            branch.service?.let { service ->
                                                val next = detail.pickup.nextDate
                                                val days = branch.allowedDays
                                                if (detail.pickup.days.isNotEmpty()) Text(detail.pickup.days.joinToString(" · ") {
                                                    weekdayName(it, language)
                                                }, style = MaterialTheme.typography.bodyMedium)
                                                if (next != null) {
                                                    Button(onClick = { openPickup(service, next, days, detail.item.id) },
                                                        modifier = Modifier.fillMaxWidth().testTag("item-next-pickup"),
                                                        shape = MaterialTheme.shapes.small) {
                                                        Text(wording("查看收運班次", "See pickups for") + " " + shortDay(next, language))
                                                    }
                                                }
                                                TextButton(onClick = { openPickup(service, sortingContext.date, days, detail.item.id) }) {
                                                    Text(if (next == null) wording("查詢當地班表", "Check local timetable")
                                                        else wording("查看其他日期", "Check a different day"))
                                                }
                                            }
                                            if (share != null && branch == detail.handoffs.first()) TextButton(onClick = { context.sharePublicLink(share) }) {
                                                Text(wording("分享分類指引", "Share sorting guidance"))
                                            }
                                            branch.citedName?.let { WasteText(wording("市府品名", "Municipal entry") + " · " + it) }
                                            branch.evidence.forEach { entry ->
                                                if (entry.languageNote && language == "en") Text("Publisher’s original guidance is in Chinese.")
                                                if (entry.label.isNotEmpty()) TextButton(onClick = { openSource(entry.url) }) { WasteText(entry.label) }
                                            }
                                            (branch.tags + detail.matchedTags).distinct().forEach { id ->
                                                currentEdition?.tags()?.firstOrNull { it.id == id }?.let { label ->
                                                    TextButton(onClick = { selectItem(null); query = ""; tag = id }) { WasteText(local(label.label)) }
                                                }
                                            }
                                            if (branch.action != "components" && !(branch.action == "booking" && branch.stream == "bulky")) {
                                                TextButton(onClick = { openSource(branch.actionUrl) }) { Text(handoffAction(branch.action, language)) }
                                            }
                                            if (support?.wearable == true && branch.condition == "wearable" && branch.stream == "recycling") {
                                                TextButton(onClick = ::openClothing) { Text(wording("查找附近的舊衣回收箱", "Find nearby clothing bins")) }
                                            }
                                            if (branch.photos.isNotEmpty()) {
                                                val city = currentEdition?.municipalities()?.firstOrNull { it.id == area }?.let { local(it.name) } ?: area
                                                MunicipalPhotos(branch.photos, local(detail.item.name), city, language, ::openSource)
                                            }
                                            for (source in branch.evidenceUrls) {
                                                TextButton(onClick = { openSource(source) }) { Text(wording("官方分類依據", "Municipal guidance")) }
                                            }
                                        }
                                        if (currentEdition != null && (detail.handoffs.isEmpty() || detail.handoffs.any { it.stream == "check" || it.basis == "local-confirmation" })) item {
                                            SortingHelp(currentEdition, area, district, language, ::openSource, ::chooseDistrict)
                                            TextButton(onClick = { selectItem(null); guideExpanded = true; guideStep = null }) { Text(wording("依特徵判斷", "Sort by item type")) }
                                        }
                                        if (detail.handoffs.isEmpty()) item {
                                            Text(wording("此地尚無專屬指引。", "Local item guidance unavailable."))
                                        }
                                        if (condition != null) item {
                                            TextButton(onClick = { condition = null }) { Text(wording("變更物品狀況", "Change condition")) }
                                        }
                                    }
                                    if (share != null && detail.handoffs.none { it.service != null } &&
                                        (detail.pickup.kind in setOf("location", "condition", "ambiguous") || detail.handoffs.isEmpty())) item {
                                        TextButton(onClick = { context.sharePublicLink(share) }) {
                                            Text(wording("分享分類指引", "Share sorting guidance"))
                                        }
                                    }
                                    if (detail.pickup.kind !in setOf("location", "condition", "ambiguous")) item {
                                        Text(pickupDescription(detail.pickup, language))
                                        if (detail.handoffs.isEmpty()) detail.pickup.notice?.let { WasteText(local(it)) }
                                        if (currentEdition != null && (detail.pickup.notice != null || detail.pickup.routeBased)) {
                                            CatalogDayContext(currentEdition, sortingContext, detail.pickup, language, ::openSource)
                                        }
                                        detail.pickup.sourceUrl?.let { url -> TextButton(onClick = { openSource(url) }) { Text(wording("收運日資料來源", "Pickup schedule source")) } }
                                    }
                                    items(detail.pickup.steps) { step ->
                                        Text((listOf(handoffAction(step.kind, language)) + step.days.map { weekdayName(it, language) } + listOfNotNull(step.nextDate)).joinToString(" · "))
                                        step.service?.let { service -> TextButton(onClick = {
                                            openPickup(service, step.nextDate, (detail.handoffs.firstOrNull()?.allowedDays ?: byteArrayOf()), detail.item.id)
                                        }) { Text(wording("查收運班次", "Find eligible pickups")) } }
                                        val target = step.actionUrl
                                        if (target != null) TextButton(onClick = { openSource(target) }) { WasteText(local(step.label)) }
                                        else WasteText(local(step.label))
                                    }
                                    if (currentEdition != null) item {
                                        ItemComparison(currentEdition, sortingContext, detail, condition, language, ::openSource) { city ->
                                            openDestination(PublicDestination(city, DestinationKind.ITEM, detail.item.id, sortingContext.date, null, language,
                                                null, condition = condition?.takeUnless { it == "other-condition" || it.startsWith("source-") }))
                                        }
                                    }
                                    item { CatalogCitations(release, (detail.handoffs.flatMap { it.evidenceUrls } + listOfNotNull(detail.pickup.sourceUrl)).distinct(), language, ::openSource) }
                                    support?.editUrl?.let { url -> item {
                                        TextButton(onClick = { openSource(url) }) { Text(wording("改善這筆資料", "Edit this item")) }
                                    } }
                                    items(detail.relatedItems) { related ->
                                        TextButton(onClick = { selectItem(related.id, linkedItemDate) }) { WasteText(local(related.name)) }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
internal fun Choice(label: String, current: String, choices: List<Pair<String, String>>, enabled: Boolean = true,
    choiceEnabled: (String) -> Boolean = { true }, onPick: (String) -> Unit) {
    var expanded by remember { mutableStateOf(false) }
    Box {
        TextButton(enabled = enabled, onClick = { expanded = true }) { WasteText(if (current.isEmpty()) label else "$label · $current") }
        DropdownMenu(expanded, onDismissRequest = { expanded = false }) {
            for ((value, name) in choices) DropdownMenuItem(text = { WasteText(name) }, enabled = choiceEnabled(value), onClick = {
                expanded = false
                onPick(value)
            })
        }
    }
}

internal fun streamLabel(stream: String, language: String): String {
    val label = when (stream) {
        "food" -> "廚餘" to "Food scraps"
        "general" -> "一般垃圾" to "General waste"
        "recycling" -> "資源回收" to "Recycling"
        "bulky" -> "大型廢棄物" to "Bulky waste"
        "special" -> "專用回收管道" to "Special collection"
        else -> "向當地清潔隊確認" to "Confirm with the municipality"
    }
    return if (language == "en") label.second else label.first
}
