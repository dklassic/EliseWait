package tw.elisewait.app

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.DateRange
import androidx.compose.material.icons.filled.LocationOn
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.Star
import androidx.compose.ui.graphics.Color
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.core.net.toUri
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.delay
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import com.google.android.gms.tasks.CancellationTokenSource
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import tw.elisewait.core.*
import tw.elisewait.core.Context as SortingContext
import kotlinx.coroutines.ensureActive
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale

internal enum class ServicePage { HOME, AGENDA, PLACES, BULKY, SOURCES, DATA }

internal fun ServicePage.title(language: String): String {
    val label = when (this) {
        ServicePage.HOME -> "首頁" to "Home"
        ServicePage.AGENDA -> "收運日程" to "Collection agenda"
        ServicePage.PLACES -> "查詢地點" to "Find a place"
        ServicePage.BULKY -> "大型廢棄物" to "Bulky waste"
        ServicePage.SOURCES -> "資料來源與授權" to "Sources & licenses"
        ServicePage.DATA -> "離線資料" to "Offline data"
    }
    return if (language == "en") label.second else label.first
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun Services(
    page: ServicePage,
    edition: Edition,
    release: Release?,
    area: String,
    district: String,
    language: String,
    bulkyItem: String?,
    destinationRequest: DestinationRequest?,
    onArea: (String) -> Unit,
    onDistrict: (String) -> Unit,
    onHomeSave: (String, String, Coordinates?) -> Unit,
    onUpdate: (Release, Edition) -> Unit,
    onDestination: (PublicDestination) -> Unit,
    showBack: Boolean,
    onSort: () -> Unit,
    onPlaces: () -> Unit,
    onSources: () -> Unit,
    onMap: () -> Unit,
    onTrack: (PublicDestination) -> Unit,
    onBulky: () -> Unit,
    close: () -> Unit,
) {
    val context = LocalContext.current
    val focus = LocalFocusManager.current
    val client = remember { EditionClient(context) }
    val scope = rememberCoroutineScope()
    val preferences = remember { context.getSharedPreferences("sorting", Context.MODE_PRIVATE) }
    var saved by remember { mutableStateOf(preferences.getStringSet("saved-stops", emptySet()).orEmpty().toSet()) }
    var savedNames by remember {
        val names = runCatching { JSONObject(preferences.getString("saved-stop-names", "{}") ?: "{}") }
            .getOrElse { JSONObject() }
        mutableStateOf(names.keys().asSequence().associateWith { names.optString(it) })
    }
    var homeLat by remember { mutableStateOf(preferences.getString("home-lat", "").orEmpty()) }
    var homeLon by remember { mutableStateOf(preferences.getString("home-lon", "").orEmpty()) }
    var homeMunicipality by remember { mutableStateOf(preferences.getString("home-municipality", "").orEmpty()) }
    var draftArea by rememberSaveable { mutableStateOf(area) }
    var draftDistrict by rememberSaveable { mutableStateOf(district) }
    var showCoordinates by rememberSaveable { mutableStateOf(false) }
    var draftGeneration by rememberSaveable { mutableIntStateOf(0) }
    val draftDistricts = remember(edition, draftArea) { edition.districts(draftArea) }
    val online = rememberOnline()
    var lat by rememberSaveable { mutableStateOf(homeLat) }
    var lon by rememberSaveable { mutableStateOf(homeLon) }
    val cities = remember(edition) { edition.municipalities() }
    val districts = remember(edition, area) { edition.districts(area) }
    val taiwanZone = remember { ZoneId.of("Asia/Taipei") }
    var clock by remember { mutableStateOf(java.time.ZonedDateTime.now(taiwanZone)) }
    val today = clock.toLocalDate().toString()
    val minute = clock.hour * 60 + clock.minute
    val destination = destinationRequest?.target
    val layout = LocalReadingLayout.current
    val wideAgenda = page == ServicePage.AGENDA && layout.paired
    var agendaDate by rememberSaveable(area, district, today) { mutableStateOf(destination?.date ?: today) }
    var agendaJump by rememberSaveable { mutableStateOf<String?>(null) }
    var previousWideAgenda by rememberSaveable { mutableStateOf(wideAgenda) }
    val linkedStream = destination?.stream.let { if (it == "general") "garbage" else it.orEmpty() }
    var appliedDelivery by rememberSaveable { mutableStateOf<String?>(null) }
    // Null follows today. Empty means All dates in the list only.
    var dayFilter by rememberSaveable { mutableStateOf(destination?.date) }
    var detailDay by rememberSaveable { mutableStateOf<String?>(null) }
    val listDay = dayFilter ?: today
    var stream by rememberSaveable { mutableStateOf(linkedStream) }
    var showMinistry by rememberSaveable { mutableStateOf(false) }
    var ministryStop by rememberSaveable { mutableStateOf<String?>(null) }
    var kind by rememberSaveable { mutableStateOf(if (destination?.kind == DestinationKind.FACILITY) "facilities" else "schedule") }
    var binInventory by rememberSaveable { mutableStateOf<BinInventory?>(null) }
    var selected by rememberSaveable { mutableStateOf(destination?.takeIf { it.kind == DestinationKind.STOP || it.kind == DestinationKind.FACILITY }?.id) }
    val date = if (selected != null) detailDay ?: listDay.ifEmpty { today } else listDay
    val serviceList = rememberLazyListState()
    val selectedPlaceList = key(selected) { rememberLazyListState() }
    var route by rememberSaveable { mutableStateOf(destination?.takeIf { it.kind == DestinationKind.ROUTE }?.id.orEmpty()) }
    var query by rememberSaveable { mutableStateOf("") }
    var address by rememberSaveable { mutableStateOf("") }
    var addressMatches by remember { mutableStateOf<List<AddressMatch>>(emptyList()) }
    var homeSetup by rememberSaveable { mutableStateOf(false) }
    var homeSaved by rememberSaveable { mutableStateOf(false) }
    var showTimetable by rememberSaveable(area) { mutableStateOf(false) }
    var showOtherPickups by rememberSaveable(area, today) { mutableStateOf(false) }
    var map by rememberSaveable { mutableStateOf(false) }
    var homeMapCenter by remember { mutableStateOf<Coordinates?>(null) }
    var mapComposed by remember { mutableStateOf(false) }
    var bounds by remember { mutableStateOf<Bounds?>(null) }
    var region by remember { mutableStateOf<RegionalDirectory?>(null) }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(context, lifecycle) {
        fun refreshTime() { clock = java.time.ZonedDateTime.now(taiwanZone).withSecond(0).withNano(0) }
        val receiver = object : android.content.BroadcastReceiver() {
            override fun onReceive(context: Context, intent: Intent) = refreshTime()
        }
        val filter = android.content.IntentFilter().apply {
            addAction(Intent.ACTION_TIME_TICK)
            addAction(Intent.ACTION_TIME_CHANGED)
            addAction(Intent.ACTION_TIMEZONE_CHANGED)
        }
        ContextCompat.registerReceiver(context, receiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED)
        val observer = androidx.lifecycle.LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) refreshTime()
        }
        lifecycle.addObserver(observer)
        onDispose { context.unregisterReceiver(receiver); lifecycle.removeObserver(observer) }
    }
    val foregroundAlerts = remember(preferences) { ForegroundAlerts(preferences) }
    val watches = foregroundAlerts.entries()
    var trackerLead by rememberSaveable { mutableIntStateOf(5) }
    var trackerMessage by remember { mutableStateOf("") }
    val trackableTime by produceState<String?>(null, region, selected, area, date, kind) {
        value = null
        val id = selected
        val current = region
        if (page == ServicePage.PLACES && kind == "schedule" && id != null && current?.area() == area) {
            value = withContext(Dispatchers.Default) { optional { current.reminderWeek("stop", id, date).firstOrNull()?.calls?.firstOrNull { it.id == id }?.time } }
        }
    }
    var trackerAlert by remember { mutableStateOf(false) }
    var path by remember { mutableStateOf<RoutePath?>(null) }
    var savedOnly by rememberSaveable(area) { mutableStateOf(false) }
    var directoryOrigin by remember(area) { mutableStateOf<Coordinates?>(null) }
    var truckQuery by rememberSaveable(area,route) { mutableStateOf("") }
    var truckFocus by rememberSaveable(area, route) { mutableStateOf<String?>(null) }
    fun selectedFleet(fixes: List<TruckFix>) = visibleFleetFixes(fixes,area,route,listDay,stream,today,truckQuery)
    var pickDirectoryOrigin by remember(area) { mutableStateOf(false) }
    var reviewedPickups by remember(area, kind) { mutableStateOf(emptyList<PlaceEntry>()) }
    var directoryTotal by remember { mutableIntStateOf(0) }
    var nextDirectoryDate by remember { mutableStateOf<String?>(null) }
    val directoryMinute = minute
    var filtersExpanded by rememberSaveable { mutableStateOf(false) }
    var itemId by rememberSaveable { mutableStateOf<String?>(null) }
    var itemDays by rememberSaveable { mutableStateOf("") }
    var itemVillage by rememberSaveable { mutableStateOf("") }
    var itemCondition by rememberSaveable { mutableStateOf<String?>(null) }
    val itemName by produceState<BilingualText?>(null, edition, itemId, area, district, itemVillage, itemCondition, listDay) {
        value = null
        val id = itemId ?: return@produceState
        value = withContext(Dispatchers.Default) { optional {
            edition.guidance(id, SortingContext(area, listDay.ifBlank { today }, district.ifBlank { null },
                itemVillage.ifBlank { null }), itemCondition).item.name
        } }
    }
    fun clearItemFilter() {
        itemId = null
        itemDays = ""
        itemVillage = ""
        itemCondition = null
    }
    fun changeStream(value: String, fromDetail: Boolean = false) {
        if (value != stream) {
            if (!fromDetail) selected = null
            clearItemFilter()
            stream = value
        }
    }
    fun chooseDay(day: String?) {
        selected = null
        detailDay = null
        dayFilter = day
        truckFocus = null
    }
    val directoryContext = remember(area, cities, kind, itemDays, itemVillage, savedOnly, saved, today, directoryMinute, directoryOrigin) {
        val schedule = kind == "schedule"
        DirectoryContext(cities.firstOrNull { it.id == area }?.name?.zh.orEmpty(),
            if (schedule) itemVillage else "",
            if (schedule) itemDays.split(",").mapNotNull { it.toByteOrNull() }.toByteArray() else byteArrayOf(),
            schedule && savedOnly, saved.filter { it.startsWith("$area:") }.map { it.substringAfter(':') },
            today, directoryMinute.toUShort(), directoryOrigin)
    }
    val placeFilter = PlaceFilter(kind, district, query, listDay.takeIf { kind == "schedule" && it.isNotEmpty() },
        if (kind == "schedule") stream else "", route, null, 20u, binInventory)
    var directoryFailed by remember(placeFilter, directoryContext) { mutableStateOf(false) }
    var placePage by remember(page, release, region, area, placeFilter, directoryContext) { mutableStateOf<PlacePage?>(null) }
    var loadingMorePlaces by remember(page, release, region, area, placeFilter, directoryContext) { mutableStateOf(false) }
    val places = placePage?.rows.orEmpty()
    var visible by remember { mutableStateOf<List<PlaceEntry>>(emptyList()) }
    var agenda by remember(edition, area, district, today) { mutableStateOf<List<AgendaDay>?>(null) }
    var allSources by rememberSaveable { mutableStateOf(false) }
    var sources by remember { mutableStateOf<List<PublishedSource>>(emptyList()) }
    var bulky by remember(area) { mutableStateOf<BulkyGuide?>(null) }
    var bulkyType by rememberSaveable(bulkyItem) { mutableStateOf<String?>(null) }
    var nearby by remember(release, area, district, today, homeLat, homeLon, homeMunicipality, saved) { mutableStateOf<NearbyResult?>(null) }
    var nearbyHomeOrigin by remember(release, area, homeLat, homeLon, homeMunicipality) { mutableStateOf<Coordinates?>(null) }
    var homeDirectories by remember(release, area) { mutableStateOf(emptyMap<String, RegionalDirectory>()) }
    var missingRegions by remember(release, area) { mutableStateOf(emptyList<String>()) }
    var expandVisits by rememberSaveable(area) { mutableStateOf(false) }
    val hasLocalHome = homeLat.isNotBlank() && homeLon.isNotBlank() && (homeMunicipality.isEmpty() || homeMunicipality == area)
    var radius by rememberSaveable(area, hasLocalHome) { mutableIntStateOf(if (hasLocalHome) 100 else 0) }
    var past by rememberSaveable { mutableStateOf(false) }
    var byDistance by rememberSaveable { mutableStateOf(false) }
    var visitLimit by rememberSaveable(radius, past, byDistance) { mutableIntStateOf(50) }
    var walkingOrigin by remember { mutableStateOf<Coordinates?>(null) }
    var walkingExpiry by remember { mutableLongStateOf(0L) }
    var locationUse by rememberSaveable { mutableStateOf("home") }
    var retryHome by remember { mutableIntStateOf(0) }
    fun pickupPreview(result: NearbyResult?) = result?.let {
        it.clock.atMinute(minute.toUShort()).indexes.map { index -> it.visits[index.toInt()] }
    }.orEmpty()
    val looksAhead = nearby?.coverage == PickupCoverage.COVERED && pickupPreview(nearby).isEmpty()
    var laterPickup by remember(nearby, homeDirectories, looksAhead, today) { mutableStateOf<Pair<String, VisitEntry>?>(null) }
    var reminder by rememberSaveable(stateSaver = reminderPresentationSaver) { mutableStateOf<ReminderPresentation?>(null) }
    var downloading by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var homeProblem by remember { mutableStateOf<String?>(null) }
    val showsTimetable = kind == "schedule"
    var trackMapComposed by remember { mutableStateOf(false) }
    val scopedFleetAllowed = listDay == today && (route.isEmpty() || area == "new-taipei" && stream in listOf("", "general", "garbage"))
    val mapVisible = page == ServicePage.PLACES && showsTimetable && (map && mapComposed && scopedFleetAllowed || trackMapComposed && date == today)
    val fleetRegion = remember(region, area) { region?.takeIf { it.area() == area } }
    val fleet = rememberFleet(area, remember(fleetRegion) { fleetRegion?.fleetFeed() }, mapVisible)
    val cityVisible = area == "kaohsiung" && mapVisible && fleet.status != "offline"
    val citySnapshot = rememberCityReport(fleetRegion, selected, date, stream, cityVisible)
    val cityVisitOpened = remember(region, selected, date, stream, cityVisible) { System.currentTimeMillis() }
    var cityAssessment by remember(region, selected, date, stream, cityVisible) {
        mutableStateOf<tw.elisewait.core.CityFleetAssessment?>(null)
    }
    LaunchedEffect(region, selected, date, stream, citySnapshot, cityVisible, fleet.report) {
        cityAssessment = null
        val directory = region ?: return@LaunchedEffect
        val stop = selected ?: return@LaunchedEffect
        val snapshot = citySnapshot ?: return@LaunchedEffect
        if (!cityVisible) return@LaunchedEffect
        val reports = fleet.history.filter { it.retrievedMs >= cityVisitOpened }.map { it.fresh }
        while (true) {
            cityAssessment = withContext(Dispatchers.Default) {
                directory.cityAssessment(stop, date, stream, snapshot, reports, System.currentTimeMillis())
            }
            if (cityAssessment == null) break
            kotlinx.coroutines.delay(15000)
        }
    }
    val relayObservation = rememberLine(fleetRegion, selected, date, stream,
        area == "new-taipei" && mapVisible && fleet.status != "offline")
    var assignedObservation by remember { mutableStateOf<tw.elisewait.core.StopLineObservation?>(null) }
    var observedStop by remember { mutableStateOf<TruckFix?>(null) }
    var chiayiObservation by remember { mutableStateOf<tw.elisewait.core.ChiayiObservation?>(null) }
    LaunchedEffect(region, selected, date, stream, fleet.report, mapVisible, area) {
        assignedObservation = null
        observedStop = null
        chiayiObservation = null
        val visit = selected ?: return@LaunchedEffect
        val directory = region ?: return@LaunchedEffect
        val report = fleet.report ?: return@LaunchedEffect
        if (!mapVisible || area == "new-taipei" || area == "kaohsiung") return@LaunchedEffect
        while (true) {
            val now = System.currentTimeMillis()
            if (area == "tainan") {
                assignedObservation = withContext(Dispatchers.Default) {
                    directory.assignedLineObservation(visit, date, stream, fleet.history.map { it.fresh }, now)
                }
                if (assignedObservation == null) break
            } else if (area == "chiayi-city") {
                chiayiObservation = withContext(Dispatchers.Default) {
                    directory.chiayiObservation(visit, date, stream, fleet.history.map { it.fresh }, now)
                }
                if (chiayiObservation == null) break
            } else {
                observedStop = withContext(Dispatchers.Default) {
                    directory.observedStop(visit, date, stream, report.fresh, now)
                }
            }
            kotlinx.coroutines.delay(15000)
        }
    }
    val lineObservation = when (area) {
        "new-taipei" -> relayObservation
        "kaohsiung" -> cityAssessment?.observation
        else -> assignedObservation
    }
    val token = remember { CancellationTokenSource() }
    DisposableEffect(Unit) { onDispose { token.cancel() } }

    fun t(zh: String, en: String) = if (language == "en") en else zh
    fun local(text: BilingualText) = t(text.zh, text.en)
    fun inventoryLabel(inventory: BinInventory) = when (inventory) {
        BinInventory.CITY_MANAGED -> t("市管行人垃圾桶", "City-managed litter bin")
        BinInventory.VENUE_MANAGED -> t("場館行人垃圾桶", "Venue-managed litter bin")
    }
    fun savedReferences() = saved.sorted().mapNotNull {
        val parts = it.split(":", limit = 2)
        if (parts.size == 2) SavedStop(parts[0], parts[1]) else null
    }
    suspend fun rememberSavedNames(current: Release, stops: List<SavedStop>) {
        if (stops.isEmpty()) return
        val found = withContext(Dispatchers.Default) { current.savedStopNames(stops) }
        val names = savedNames + found.filterKeys { it in saved }
        if (names != savedNames) {
            savedNames = names
            preferences.edit().putString("saved-stop-names", JSONObject(names).toString()).apply()
        }
    }
    fun update(municipality: String = area) {
        if (downloading) return
        downloading = true
        scope.launch {
            try {
                if (release != null) rememberSavedNames(release, savedReferences())
                val (newRelease, newEdition) = client.update(municipality)
                error = null
                onUpdate(newRelease, newEdition)
            } catch (failure: Exception) {
                if (failure is CancellationException) throw failure
                error = if (failure is EditionException.StorageUnavailable) {
                    t("無法儲存下載的資料。請確認儲存空間後再試一次。",
                        "Couldn’t save the download. Check available storage and try again.")
                } else if (region?.area() == municipality) {
                    t("下載未完成，仍可使用先前的班表。", "Download failed. Your saved timetable is still available.")
                } else {
                    t("目前無法下載此縣市資料，請稍後再試。", "This municipality’s download is unavailable. Try again later.")
                }
            } finally { downloading = false }
        }
    }

    suspend fun lookup(point: Coordinates, accuracy: Double, manual: Boolean): Locality? =
        optional { withContext(Dispatchers.Default) {
            if (release != null) {
                try {
                    return@withContext release.locality(point, accuracy, manual)
                } catch (_: EditionException) {
                    // Recover with the bundled boundaries when the edition pack is unavailable.
                }
            }
            BoundaryIndex.open(context.assets.open("sorting/boundaries.json").use { it.readBytes() })
                .use { it.locality(point, accuracy, manual) }
        } }

    fun applyLocality(locality: Locality) {
        draftArea = locality.area
        draftDistrict = locality.district
        homeProblem = null
    }
    fun go(city: String, id: String, kind: String, visitDate: String = today) {
        onDestination(PublicDestination(city, if (kind == "facilities") DestinationKind.FACILITY else DestinationKind.STOP,
            id, visitDate, null, language, null))
    }
    fun closeEditor() {
        draftGeneration++
        homeSetup = false
        map = false
        addressMatches = emptyList()
        homeProblem = null
        focus.clearFocus()
        scope.launch { serviceList.scrollToItem(0) }
    }
    fun editHome() {
        draftGeneration++
        draftArea = area
        draftDistrict = district
        lat = homeLat
        lon = homeLon
        address = ""
        homeMapCenter = null
        homeSetup = true
        showCoordinates = false
        scope.launch { serviceList.scrollToItem(0) }
    }
    fun useLocation() {
        val generation = draftGeneration
        val permission = ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION)
        if (permission != PackageManager.PERMISSION_GRANTED) {
            homeProblem = t("位置權限未開啟，請輸入座標或選擇縣市。",
                "Location permission is off. Enter coordinates or choose a municipality.")
            return
        }
        LocationServices.getFusedLocationProviderClient(context)
            .getCurrentLocation(Priority.PRIORITY_BALANCED_POWER_ACCURACY, token.token)
            .addOnSuccessListener { fix ->
                if (draftGeneration != generation) return@addOnSuccessListener
                if (fix == null) homeProblem = t("無法取得位置", "Location unavailable")
                else if (locationUse == "directory") {
                    directoryOrigin = Coordinates(fix.latitude, fix.longitude)
                    homeProblem = null
                } else if (locationUse == "walking") {
                    if (System.currentTimeMillis() - fix.time < 300_000L && fix.accuracy >= 0) {
                        walkingOrigin = Coordinates(fix.latitude, fix.longitude)
                        walkingExpiry = fix.time + 300_000L
                        homeProblem = null
                    } else homeProblem = t("目前位置已過期", "Current position expired")
                } else if (locationUse == "area") {
                    scope.launch {
                        val found = lookup(Coordinates(fix.latitude, fix.longitude), fix.accuracy.toDouble(), false)
                        if (generation != draftGeneration) return@launch
                        if (found != null) applyLocality(found)
                        else homeProblem = t("無法確認行政區，請手動選擇。", "Your locality is uncertain. Choose the municipality manually.")
                    }
                } else {
                    val latitude = fix.latitude.toString()
                    val longitude = fix.longitude.toString()
                    lat = latitude
                    lon = longitude
                    homeMapCenter = Coordinates(fix.latitude, fix.longitude)
                    scope.launch {
                        val locality = lookup(Coordinates(fix.latitude, fix.longitude), fix.accuracy.toDouble(), false)
                        if (generation != draftGeneration || lat != latitude || lon != longitude) return@launch
                        if (locality != null) applyLocality(locality)
                        else homeProblem = t("無法確認行政區，請手動選擇。", "Your locality is uncertain. Choose the municipality manually.")
                    }
                }
            }
            .addOnFailureListener { if (generation == draftGeneration) homeProblem = t("無法取得位置", "Location unavailable") }
    }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { useLocation() }

    fun toggleSave(city: String, id: String, name: String? = null) {
        val key = "$city:$id"
        if (key in saved) {
            saved = saved - key
            savedNames = savedNames - key
        } else {
            saved = saved + key
            if (!name.isNullOrEmpty()) savedNames = savedNames + (key to name)
        }
        preferences.edit().putStringSet("saved-stops", saved)
            .putString("saved-stop-names", JSONObject(savedNames).toString()).apply()
    }
    fun point(a: String, b: String): Coordinates? {
        val latitude = a.toDoubleOrNull() ?: return null
        val longitude = b.toDoubleOrNull() ?: return null
        return if (latitude in -90.0..90.0 && longitude in -180.0..180.0) Coordinates(latitude, longitude) else null
    }
    fun commitHome(city: String, locality: String, home: Coordinates?) {
        homeLat = home?.lat?.toString().orEmpty()
        homeLon = home?.lon?.toString().orEmpty()
        homeMunicipality = if (home != null) city else ""
        onHomeSave(city, locality, home)
        expandVisits = false
        showOtherPickups = false
        closeEditor()
    }
    fun saveHome(a: String, b: String) {
        val generation = draftGeneration
        if (a.isBlank() && b.isBlank()) {
            commitHome(draftArea, draftDistrict, null)
            return
        }
        val latitude = a.trim()
        val longitude = b.trim()
        val home = point(latitude, longitude)
        if (home == null) {
            homeProblem = t("請檢查緯度和經度。", "Check the latitude and longitude.")
            return
        }
        scope.launch(Dispatchers.Main.immediate) {
            val locality = lookup(home, 0.0, true)
            if (generation != draftGeneration || lat != a || lon != b) return@launch
            if (locality == null) {
                homeProblem = t("無法確認此點位於哪個縣市。請調整位置。",
                    "Couldn’t confirm a Taiwan city or county here. Adjust the pin or coordinates.")
                return@launch
            }
            commitHome(locality.area, locality.district, home)
        }
    }
    fun open(url: String) {
        val uri = url.toUri()
        if (uri.scheme in setOf("https", "tel", "geo")) {
            val action = if (uri.scheme == "tel") Intent.ACTION_DIAL else Intent.ACTION_VIEW
            runCatching { context.startActivity(Intent(action, uri)) }
        }
    }
    fun status(value: String) = when (value) {
        "food" -> t("廚餘", "Food scraps")
        "garbage", "general" -> t("一般垃圾", "General waste")
        "bulky" -> t("大型廢棄物", "Bulky items")
        "recycling" -> t("資源回收", "Recycling")
        "scheduled" -> t("依班表收運", "Scheduled collection")
        "off" -> t("無例行收運", "No regular service")
        "suspended" -> t("暫停收運", "Collection suspended")
        "special" -> t("班次調整", "Special schedule")
        else -> t("尚待查證", "Unverified")
    }

    LaunchedEffect(destinationRequest) {
        val delivery = destinationRequest?.delivery?.toString()
        if (destination != null && delivery != appliedDelivery) {
            appliedDelivery = delivery
            if (destination.kind == DestinationKind.AGENDA) {
                agendaDate = destination.date ?: today
                agendaJump = agendaDate
            }
            query = ""
            savedOnly = false
            directoryOrigin = null
            pickDirectoryOrigin = false
            filtersExpanded = false
            binInventory = null
            map = destinationRequest.showMap && destination.kind == DestinationKind.PLACES
            bounds = null
            visible = emptyList()
            truckQuery = ""
            truckFocus = null
            showMinistry = false
            itemId = destination.item
            itemDays = destination.days.orEmpty()
            itemVillage = destination.village.orEmpty()
            itemCondition = destination.condition
            if (destination.kind == DestinationKind.PLACES && optional { withContext(Dispatchers.Default) { release?.region(destination.area) } } == null) update(destination.area)
            selected = destination.takeIf { it.kind == DestinationKind.STOP || it.kind == DestinationKind.FACILITY }?.id
            route = destination.takeIf { it.kind == DestinationKind.ROUTE }?.id.orEmpty()
            kind = when (destination.kind) { DestinationKind.FACILITY -> "facilities"; DestinationKind.PLACES -> destination.id; else -> "schedule" }
            dayFilter = destination.date
            detailDay = null
            stream = linkedStream
            if (selected == null && page == ServicePage.PLACES) serviceList.requestScrollToItem(0)
        }
    }
    LaunchedEffect(edition, release, area, district, page, today) {
        val current = release
        val request = SortingContext(area, today, district.ifEmpty { null }, null)
        agenda = optional { withContext(Dispatchers.Default) { edition.agenda(request) } }.orEmpty()
        region = current?.let { installed ->
            optional {
                withContext(Dispatchers.Default) { traceSection("EliseWait.regionIndex") { installed.region(area) } }
            }
        }
    }
    LaunchedEffect(page, region, area, district, bulkyType, bulkyItem) {
        if (page != ServicePage.BULKY) return@LaunchedEffect
        val directory = region?.takeIf { it.area() == area }
        val item = bulkyType ?: bulkyItem
        bulky = optional { withContext(Dispatchers.Default) { directory?.bulkyFor(district, item) } }
    }
    LaunchedEffect(page, release, area, district, today, homeLat, homeLon, homeMunicipality, saved, retryHome) {
        if (page != ServicePage.HOME) return@LaunchedEffect
        if (release == null) { update(); return@LaunchedEffect }
        val home = point(homeLat, homeLon)
        val municipality = homeMunicipality.ifEmpty { home?.let { lookup(it, 0.0, true)?.area }.orEmpty() }
        val origin = home.takeIf { municipality == area }
        val stops = savedReferences()
        rememberSavedNames(release, stops.filter { "${it.area}:${it.id}" !in savedNames })
        val request = NearbyRequest(SortingContext(area, today, district.ifEmpty { null }, null),
            minute.toUShort(), origin, Double.POSITIVE_INFINITY, stops)
        val required = withContext(Dispatchers.Default) { release.nearbyRegionIds(area, origin, stops) }
        suspend fun refresh() {
            val found = withContext(Dispatchers.Default) { release.nearbyRegions(area, origin, stops) }
            homeDirectories = found.associateBy { it.area() }
            missingRegions = required - homeDirectories.keys
            region = found.firstOrNull { it.area() == area }
            nearbyHomeOrigin = origin
            nearby = optional { withContext(Dispatchers.Default) { tw.elisewait.core.nearby(found, request) } }
        }
        refresh()
        if (missingRegions.isNotEmpty()) {
            for (city in missingRegions) optional { client.prepare(release, "region-" + city) }
            refresh()
        }
    }
    LaunchedEffect(page, nearby, homeDirectories, looksAhead, today) {
        if (page != ServicePage.HOME || !looksAhead) return@LaunchedEffect
        val directories = homeDirectories.values.toList()
        val stops = savedReferences()
        val origin = nearbyHomeOrigin
        laterPickup = optional {
            withContext(Dispatchers.Default) {
                val start = LocalDate.parse(today)
                for (offset in 1L..7L) {
                    kotlinx.coroutines.currentCoroutineContext().ensureActive()
                    val day = start.plusDays(offset).toString()
                    val query = NearbyRequest(SortingContext(area, day, district.ifEmpty { null }, null),
                        0u, origin, Double.POSITIVE_INFINITY, stops)
                    val result = tw.elisewait.core.nearby(directories, query)
                    val localVisit: (VisitEntry) -> Boolean = {
                        it.place.area == area && (district.isEmpty() || it.place.district == district)
                    }
                    val preferred = result.previewIndexes.asSequence().map { result.visits[it.toInt()] }.firstOrNull(localVisit)
                    val visit = preferred ?: result.visits.firstOrNull(localVisit)
                    if (visit != null) return@withContext day to visit
                }
                null
            }
        }
    }
    LaunchedEffect(page, release, region, area, placeFilter, directoryContext) {
        val current = region?.takeIf { it.area() == area } ?: return@LaunchedEffect
        if (page != ServicePage.PLACES) return@LaunchedEffect
        val found = optional { withContext(Dispatchers.Default) { current.discover(placeFilter, directoryContext, 0u) } }
        directoryFailed = found == null
        placePage = found?.page
        directoryTotal = found?.total?.toInt() ?: 0
        nextDirectoryDate = found?.nextDate
        reviewedPickups = if (kind == "schedule" && area in listOf("new-taipei","kaohsiung","tainan","chiayi-city") && query.isEmpty() && !savedOnly)
            optional { withContext(Dispatchers.Default) { current.discover(placeFilter.copy(kind="reviewed-routes"),directoryContext,0u).page.rows } }.orEmpty()
        else emptyList()
    }
    fun loadMorePlaces() {
        val current = region?.takeIf { it.area() == area } ?: return
        val loaded = placePage ?: return
        val offset = loaded.nextOffset ?: return
        if (loadingMorePlaces) return
        loadingMorePlaces = true
        scope.launch {
            try {
                val batch = optional { withContext(Dispatchers.Default) { current.discover(placeFilter, directoryContext, offset).page } }
                if (batch != null) placePage = PlacePage(loaded.rows + batch.rows, batch.nextOffset)
            } finally {
                loadingMorePlaces = false
            }
        }
    }
    LaunchedEffect(region, area, route, date, stream) {
        val current = region?.takeIf { it.area() == area }
        if (route.isEmpty() || current == null) { path = null; return@LaunchedEffect }
        path = optional {
            val asset = current.shapeAsset(route, date, stream) ?: return@optional null
            val cached = optional { withContext(Dispatchers.Default) { current.officialRoutePath(route, date, stream) } }
            cached ?: run {
                current.editionRelease().use { client.prepare(it, asset) }
                withContext(Dispatchers.Default) { current.officialRoutePath(route, date, stream) }
            }
        } ?: withContext(Dispatchers.Default) { current.routePath(route) }
    }
    LaunchedEffect(watches, lifecycle, page, release) {
        if (page != ServicePage.PLACES || watches.isEmpty()) return@LaunchedEffect
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            val wait = watches.first().due * 1000L - System.currentTimeMillis()
            if (wait > 0) delay(wait)
            val now = System.currentTimeMillis() / 1000L
            val ready = watches.filter { it.due <= now }
            val labels = withContext(Dispatchers.Default) {
                ready.filter { watch -> watch.due + 60 >= now && optional {
                    release?.region(watch.area)?.reminderWeek("stop", watch.stop, watch.date)?.firstOrNull()?.calls
                        ?.any { it.id == watch.stop && it.time == watch.time }
                } == true }.map { it.label + " · " + it.time }
            }
            foregroundAlerts.change(ready)
            if (labels.isNotEmpty()) { trackerMessage = labels.joinToString("\n"); trackerAlert = true }
        }
    }
    LaunchedEffect(page, region, placeFilter, bounds, directoryContext) {
        val current = region ?: return@LaunchedEffect
        val viewport = bounds ?: return@LaunchedEffect
        if (page != ServicePage.PLACES) return@LaunchedEffect
        val filter = placeFilter.copy(bounds = viewport, limit = 1000u)
        visible = optional {
            withContext(Dispatchers.Default) { traceSection("EliseWait.visiblePlaces") { current.discover(filter, directoryContext, 0u).page.rows } }
        }.orEmpty()
    }
    LaunchedEffect(release, area, query, allSources, page) {
        if (page != ServicePage.SOURCES) return@LaunchedEffect
        val scope = if (allSources) "" else area
        sources = withContext(Dispatchers.IO) {
            val current = release
            val downloaded = if (current != null) optional { client.prepare(current, "reference"); current.sources(scope, query) } else null
            downloaded ?: optional { context.assets.open("sorting/source-records.json").use {
                tw.elisewait.core.directorySources(it.readBytes(), scope, query)
            } }.orEmpty()
        }

    }

    val municipalRegion = region?.takeIf { it.area() == area }
    val timetableRetrievedAt = remember(municipalRegion) { municipalRegion?.scheduleRetrievedAt() }
    fun LazyListScope.regionalEditionStatus() {
        val previous = municipalRegion != null && municipalRegion.editionId() != release?.id()
        if (previous || timetableRetrievedAt != null) item {
            if (previous) Text(t("此縣市使用先前下載的版本", "Using the previously downloaded municipality"))
            if (timetableRetrievedAt != null) Text(
                t("班表擷取時間", "Timetable retrieved") + " · " + timetableRetrievedAt,
                style = MaterialTheme.typography.bodySmall,
            )
        }
    }

    fun LazyListScope.downloadRow() {
        item {
            Text(release?.sourceRevision() ?: t("內建離線資料", "Bundled offline data"))
        }
        regionalEditionStatus()
        item {
            TextButton(onClick = { update() }, enabled = !downloading) { Text(t("更新並下載此縣市", "Update and download this municipality")) }
            if (downloading) CircularProgressIndicator()
        }
    }
    val calendarSources by produceState(emptyMap<String, PublishedSource>(), page, agenda, area, release, nearby?.evidenceUrls) {
        if (page != ServicePage.AGENDA && page != ServicePage.HOME) return@produceState
        val urls = (if (page == ServicePage.HOME) agenda.orEmpty().take(1) else agenda.orEmpty())
            .flatMap { it.evidenceUrls + listOfNotNull(it.primarySource) }.plus(if (page == ServicePage.HOME) nearby?.evidenceUrls.orEmpty() else emptyList()).distinct()
        if (urls.isNotEmpty()) value = withContext(Dispatchers.IO) {
            optional { release?.sourceDetails(urls) } ?: optional {
                publishedSourceDetails(context.assets.open("sorting/source-records.json").use { it.readBytes() }, urls)
            }.orEmpty()
        }.associateBy { it.url }
    }
    val trackerUrl = cities.firstOrNull { it.id == area }?.trackerUrl
    fun dateTarget(day: String, kind: DestinationKind, id: String) =
        PublicDestination(area, kind, id, day, null, language, district.ifBlank { null })
    fun LazyListScope.day(row: AgendaDay, detail: Boolean = false) {
        item(key = "day-" + row.date) {
            PaperPanel {
                val civilDay = LocalDate.parse(row.date)
                val locale = Locale.forLanguageTag(language)
                val isToday = row.date == today
                val weekday = civilDay.dayOfWeek.getDisplayName(java.time.format.TextStyle.FULL, locale)
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Surface(shape = MaterialTheme.shapes.small, color = if (isToday) MaterialTheme.colorScheme.primaryContainer
                        else MaterialTheme.colorScheme.surfaceContainerLow) {
                        Column(Modifier.padding(horizontal = 10.dp, vertical = 6.dp)) {
                            Text(civilDay.dayOfMonth.toString(), style = MaterialTheme.typography.titleLarge)
                            if (isToday) Text(t("今天", "Today"), style = MaterialTheme.typography.labelSmall)
                        }
                    }
                    Column(Modifier.weight(1f)) {
                        Text(row.date, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium)
                        Text(weekday, style = MaterialTheme.typography.bodySmall)
                        WasteText(status(row.status), style = MaterialTheme.typography.bodyMedium)
                    }
                }
                if (row.streams.isNotEmpty()) MaterialChips(row.streams, ::status)
                var evidence by rememberSaveable(row.date) { mutableStateOf(detail || row.status in listOf("special", "suspended", "unknown")) }
                if (!evidence && row.recyclingGroups.isNotEmpty()) {
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                        row.recyclingGroups.forEach { group ->
                            WasteText(local(group.name), stream = "recycling", style = MaterialTheme.typography.bodySmall)
                        }
                    }
                }
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    TextButton(modifier = Modifier.testTag("agenda-stops-" + row.date),
                        onClick = { onDestination(dateTarget(row.date, DestinationKind.PLACES, "schedule")) }) {
                        Text(t("查詢當日站點", "Check stops for this day"))
                    }
                    TextButton(onClick = { evidence = !evidence }) {
                        Text(if (evidence) t("收合收運詳情", "Hide collection details") else t("收運詳情", "Collection details"))
                    }
                    publicLink(dateTarget(row.date, DestinationKind.AGENDA, "day"))?.let { link ->
                        TextButton(onClick = { context.sharePublicLink(link) }) { Text(t("分享日期", "Share day")) }
                    }
                    if (evidence) Column(Modifier.fillMaxWidth()) { AgendaEvidence(row, language, calendarSources, trackerUrl, ::open) }
                }
            }
        }
    }
    @Composable
    fun homeDailySummary() {
        val title = t("今日收運", "Today’s collection")
        if (agenda == null) LinearProgressIndicator(Modifier.fillMaxWidth())
        else DailyMaterials(agenda?.firstOrNull(), language, title, ::status, calendarSources, trackerUrl, ::open)
    }
    @Composable
    fun homeVisit(visit: VisitEntry, upcoming: String? = null, featured: Boolean = false) {
        val place = visit.place
        val directions = remember(homeDirectories, place.id, place.area) {
            homeDirectories[place.area]?.placeDirections(place.kind, place.id, cities.firstOrNull { it.id == place.area }?.name?.zh.orEmpty())
        }
        HomeVisit(visit, minute, today, language, "${place.area}:${place.id}" in saved, directions,
            walkingOrigin.takeIf { clock.toInstant().toEpochMilli() < walkingExpiry }, upcoming, featured, hasLocalHome,
            onOpen = {
                val target = PublicDestination(place.area, if (place.kind == "schedule") DestinationKind.STOP else DestinationKind.FACILITY,
                    place.id, visit.serviceDate, visit.streams.singleOrNull(), language, place.district)
                if (place.kind == "schedule" && visit.serviceDate == today) onTrack(target) else onDestination(target)
            },
            onWalk = { target -> open("https://www.google.com/maps/dir/?api=1&travelmode=walking&destination=" + android.net.Uri.encode(target)) },
            onSave = { toggleSave(place.area, place.id, place.address) },
            onRemind = { reminder = ReminderPresentation(visit.serviceDate, ReminderPickup(place).copy(time = pickupClock(visit.startMinute))) })
    }
    val months = remember(agenda) { agenda.orEmpty().groupBy { it.date.take(7) } }
    val calendarKeys = remember(months) {
        buildList {
            add("service-title")
            add("service-locality")
            add("agenda-navigation")
            months.forEach { (month, days) ->
                add("month-" + month)
                days.forEach { add("day-" + it.date) }
            }
        }
    }
    suspend fun focusAgendaDay(value: String) {
        val key = "day-" + value
        val index = calendarKeys.indexOf(key)
        if (index < 0) return
        // Agenda rows arrive after the first layout. Allow the measurement that
        // published them (including any fold in progress) to finish before jumping.
        snapshotFlow { serviceList.layoutInfo.totalItemsCount }.first { it == calendarKeys.size }
        withFrameNanos { }
        serviceList.scrollToItem(index)
    }
    val activeDay = agenda?.firstOrNull { it.date == agendaDate } ?: agenda?.firstOrNull()
    val agendaDetails = key(activeDay?.date) { rememberLazyListState() }
    val toolsList = rememberLazyListState()
    val summaryList = rememberLazyListState()
    val requestedDay = agendaJump
    LaunchedEffect(calendarKeys, requestedDay, wideAgenda) {
        // Use the calendar snapshot that built these keys. A freshly loaded
        // agenda can already be nonempty before its rows have been composed.
        if (page != ServicePage.AGENDA || months.isEmpty()) return@LaunchedEffect
        val jump = requestedDay ?: agendaDate.takeIf { previousWideAgenda && !wideAgenda }
        if (jump != null) focusAgendaDay(jump)
        previousWideAgenda = wideAgenda
        if (agendaJump == requestedDay) agendaJump = null
    }
    @Composable
    fun directoryFallback() {
        edition.placeDirectoryFallback(area, kind)?.let { fallback ->
            WasteText(local(fallback.message))
            TextButton(onClick = { open(fallback.url) }) { WasteText(local(fallback.label)) }
        }
    }
    fun LazyListScope.detail(id: String) {
        val localRegion = region?.takeIf { it.area() == area }
        val place = localRegion?.place(kind, id)
        if (place == null) item {
            if (showsTimetable) WasteText(savedNames["$area:$id"] ?: id, style = MaterialTheme.typography.titleMedium)
            when {
                localRegion == null -> {
                    if (showsTimetable) {
                        Text(t("下載此縣市的班表以確認站點。", "Download this municipality’s timetable to check this stop."))
                    } else {
                        Text(t("下載此縣市的地點資料以確認此處。", "Download this municipality’s directory to check this place."))
                    }
                    TextButton(onClick = { update() }, enabled = !downloading) {
                        Text(t("更新並下載此縣市", "Update and download this municipality"))
                    }
                }
                !localRegion.hasPlaceDirectory(kind) -> directoryFallback()
                !showsTimetable -> Text(t("下載的地點資料未列出此處。", "This place is missing from the downloaded directory."))
                localRegion.editionId() == release?.id() ->
                    Text(t("目前班表已不再列出此站點。", "This stop is no longer listed in the current timetable."))
                else -> Text(t("先前下載的班表未列出此站點。", "This stop is missing from the previously downloaded timetable."))
            }
            if (showsTimetable && "$area:$id" in saved) TextButton(onClick = { toggleSave(area, id) }) {
                Text(t("移除收藏", "Remove saved stop"))
            }
        }
        else item {
            var detailVisit by remember(localRegion,id,date,stream,directoryContext.days) { mutableStateOf<VisitDetail?>(null) }
            LaunchedEffect(localRegion,id,date,stream,directoryContext.days) {
                if (kind == "schedule") detailVisit = withContext(Dispatchers.Default) {
                    localRegion?.visitDetail(id,date,stream,directoryContext.days)
                }
            }
            PlaceLabel(place, place.inventory?.let(::inventoryLabel), kind != "schedule" || detailVisit?.scheduled == true)
            detailVisit?.let { VisitTimetable(it, id, date, stream, language, { detailDay = it },
                { changeStream(it, fromDetail = true) }, { selected = it }, ::open) }
            if (kind == "schedule" || kind == "facilities") {
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    if (kind == "schedule") FilledTonalButton(onClick = { toggleSave(area, id, place.address) }) {
                        Text(if ("$area:$id" in saved) t("移除收藏", "Remove saved stop") else t("收藏站點", "Save stop"))
                    }
                    if (kind == "facilities" || detailVisit?.scheduled == true) OutlinedButton(onClick = { reminder = ReminderPresentation(date.ifEmpty { today }, ReminderPickup(place)) }) {
                        Text(t("設定收運提醒", "Set pickup reminder"))
                    }
                }
            }
            if (kind == "schedule" && (place.point != null || localRegion?.fleetFeed() != null)) {
                DisposableEffect(place.area, id) { trackMapComposed = true; onDispose { trackMapComposed = false } }
                val vehicle = if (date == today) lineObservation?.vehicle ?: cityAssessment?.observation?.vehicle
                    ?: assignedObservation?.vehicle ?: chiayiObservation?.vehicle ?: observedStop else null
                var showReport by rememberSaveable(id, date) { mutableStateOf(false) }
                PickupMap(listOf(place), Modifier.fillMaxWidth().height(220.dp).testTag("tracked-stop-map"), {}, {},
                    fixes = listOfNotNull(vehicle), onVehicle = { showReport = true }, language = language,
                    initialCenter = place.point ?: vehicle?.point)
                if (showReport && vehicle != null) VehicleSummary(vehicle, language) { showReport = false }
                if (date != today) Text(t("此日只顯示班表，無即時位置。", "Timetable only. Live positions are for today."))
                else if (vehicle == null) Text(t("目前尚無此班次的即時車輛回報。", "No current vehicle report for this pickup."))
            }
            detailVisit?.junctionStreets?.takeIf { it.isNotEmpty() }?.let { streets ->
                NamedJunction(area,cities.firstOrNull { it.id == area }?.name?.zh.orEmpty(),place.district.orEmpty(),streets,language,::open)
            }
            if(kind == "schedule") for(action in localRegion?.pickupHandoffs(id,date,stream,today).orEmpty()) {
                TextButton(onClick={open(action.url)}){WasteText(local(action.title))}
                action.note?.let { WasteText(local(it)) }
            }
            if (place.point != null && kind != "schedule") {
                var show by rememberSaveable(id) { mutableStateOf(false) }
                TextButton(onClick={show=!show}) {Text(if(show)t("隱藏地圖","Hide map")else t("在地圖顯示","Show on map"))}
                if(show) PickupMap(listOf(place),Modifier.fillMaxWidth().height(250.dp),onBounds={},onSelect={},language=language,initialCenter=place.point)
            }
            val note = place.note
            if (note != null) WasteText(note)
            else if (kind == "facilities") Text(t("開放時間未確認", "Hours unverified"))
            place.permit?.takeIf(String::isNotEmpty)?.let { Text(t("許可證號", "Permit") + " " + it) }
            place.phone?.takeIf(String::isNotEmpty)?.let { Text(it) }
            cityAssessment?.takeIf { area == "kaohsiung" && selected == id }?.let { city ->
                val estimate = city.estimate
                val prediction = city.prediction
                if (estimate != null) {
                    Text(t("市府預估", "City estimate") + " · ${estimate.start}–${estimate.end}")
                    Text(t("擷取時間", "Retrieved") + " · " + java.time.Instant.ofEpochMilli(estimate.retrievedMs).atZone(ZoneId.of("Asia/Taipei")).toLocalDateTime())
                    Text(t("市府未提供預估發布時間或班次日期。", "The city omits the prediction issue time and service date."))
                    localRegion?.assessmentFeed()?.let { feed -> TextButton(onClick = { open(feed.officialUrl) }) { Text(t("市府預估資料", "City estimate source")) } }
                } else if (prediction != null) {
                    Text(t("歷史模型推估", "Modelled arrival") + " · ${prediction.start}–${prediction.end}")
                }
                city.assignmentNote?.let { Text(local(it)) }
                city.previousStop?.let { WasteText(t("最近經過", "Last observed stop") + " · " + it) }
            }
            (lineObservation?.vehicle ?: chiayiObservation?.vehicle ?: observedStop)?.takeIf { selected == id }?.let { fix ->
                Text(t("已觀測到車輛", "Vehicle observed") + " · " + fix.plate)
                Text(t("GPS 觀測時間","GPS observation") + " · " + java.time.Instant.ofEpochMilli(fix.observedMs).atZone(ZoneId.of("Asia/Taipei")).toLocalDateTime())
                assignedObservation?.previousStop?.let { Text(t("最近經過","Previously observed near") + " · " + it) }
                if(area=="taichung")place.point?.let { point ->
                    val meters=Math.round(placeDistance(fix.point,point).toDouble()/10)*10
                    Text(t("距公布門牌約","Distance from the listed house, approximately") + " " + meters + " m")
                }
                if(area=="chiayi-city" && chiayiObservation?.crossing==CrossingPosition.STREET)Text(t("最近回報路段","Last observed near") + " · " + place.address)
                fleet.report?.let { report -> Text(t("資料擷取時間","Report retrieved") + " · " + java.time.Instant.ofEpochMilli(report.retrievedMs).atZone(ZoneId.of("Asia/Taipei")).toLocalDateTime()) }

            }
            chiayiObservation?.takeIf { area == "chiayi-city" && selected == id }?.let { sighting ->
                sighting.crossing?.let { crossing ->
                    Text(when (crossing) {
                        tw.elisewait.core.CrossingPosition.NEAR -> t("接近路口", "Near the crossing")
                        tw.elisewait.core.CrossingPosition.NORTH -> t("路口北側", "North of the crossing")
                        tw.elisewait.core.CrossingPosition.SOUTH -> t("路口南側", "South of the crossing")
                        tw.elisewait.core.CrossingPosition.STREET -> t("在已確認的路段", "On the reviewed street")
                    })
                }
                if (sighting.southbound) Text(t("觀測到車輛南向行駛", "Observed moving south"))
            }
            lineObservation?.progress?.takeIf { selected == id }?.let { progress ->
                Text(when {
                    progress.passed -> t("車輛已通過此站", "Vehicle has passed this stop")
                    progress.remaining == 0u -> t("車輛在此站附近", "Vehicle near this stop")
                    else -> t("車輛距離此站尚有 ${progress.remaining} 站", "Vehicle is ${progress.remaining} stops away")
                })
            }
            if (kind == "clothing_bins" && place.point == null) {
                Text(t("位置待確認，僅提供地址", "Address only · map location unverified"))
            } else {
                val city = edition.municipalities().firstOrNull { it.id == place.area }?.name?.zh.orEmpty()
                localRegion?.placeDirections(kind, id, city)?.let { directions ->
                    directions.pointNote?.let { WasteText(local(it)) }
                    val label = directions.pointSourceLabel
                    val source = directions.pointSourceUrl
                    if (label != null && source != null) {
                        TextButton(onClick = { open(source) }) { WasteText(local(label)) }
                    }
                    val target = android.net.Uri.encode(directions.destination)
                    TextButton(onClick = { open("https://www.google.com/maps/dir/?api=1&travelmode=walking&destination=$target") }) {
                        WasteText(local(directions.label))
                    }
                }
            }
            if (kind == "schedule") {
                val existing = watches.firstOrNull { it.key == listOf(area, date, id) }
                if (existing != null) TextButton(onClick = { foregroundAlerts.change(listOf(existing)) }) {
                    Text(t("取消前景追蹤提醒", "Cancel foreground tracker alert"))
                } else trackableTime?.let { time ->
                    Choice(t("提前提醒", "Tracker lead time"), "$trackerLead min", listOf(1,5,10,15,30,60).map { it.toString() to "$it min" }) { trackerLead = it.toInt() }
                    val watch = ForegroundPickup(area, id, date, time, place.address, trackerLead)
                    if (watch.due > System.currentTimeMillis() / 1000L) {
                        TextButton(onClick = { foregroundAlerts.change(emptyList(), watch) }) { Text(t("開啟前景追蹤提醒", "Set foreground tracker alert")) }
                        Text(t("請保持站點頁面開啟。", "Keep Places open for this alert."))
                    }
                }
                place.routeId?.let { value -> TextButton(onClick = { route = value; selected = null }) { Text(t("查看整條路線", "Show this route")) } }
            }
            val share = if (kind in listOf("schedule", "facilities")) publicLink(PublicDestination(
                area, if (kind == "facilities") DestinationKind.FACILITY else DestinationKind.STOP, id,
                date.ifEmpty { null }, stream.ifEmpty { null }, language, district.ifEmpty { null }
            )) else null
            if (share != null) TextButton(onClick = {
                context.sharePublicLink(share)
            }) { Text(t("分享地點", "Share place")) }
            WasteText(place.publisher)
            place.retrievedAt?.let { Text(t("擷取時間", "Retrieved") + " · " + it) }
            TextButton(onClick = { open(place.sourceUrl) }) { Text(t("公布資料", "Publisher source")) }
            place.licenseUrl?.let { url -> TextButton(onClick = { open(url) }) { Text(t("授權", "License")) } }
            if (showsTimetable) {
                edition.municipalities().firstOrNull { it.id == area }?.let { municipality ->
                    TextButton(onClick = { open(municipality.trackerUrl) }) { Text(t("官方即時查詢", "Official live lookup")) }
                }
            }
        }
    }

    fun selectPlace(id: String) {
        detailDay = listDay.ifEmpty { today }
        focus.clearFocus()
        selected = id
    }

    @Composable
    fun localityControls() {
        Choice(t("縣市", "Municipality"), cities.find { it.id == area }?.let { local(it.name) } ?: area,
            cities.map { it.id to local(it.name) }) { selected = null; route = ""; clearItemFilter(); onArea(it) }
        if (page != ServicePage.BULKY || bulky?.hideDistrict != true) {
            Choice(t("行政區", "District"), districts.find { it.id == district }?.let { local(it.name) } ?: t("全部", "All"),
                listOf("" to t("全部", "All")) + districts.map { it.id to local(it.name) }) { selected = null; itemVillage = ""; onDistrict(it) }
        }
    }

    LaunchedEffect(destinationRequest?.delivery) {
        val target = destinationRequest?.target
        if (target?.kind == DestinationKind.STOP && target.id.startsWith("ministry-")) {
            selected = null
            ministryStop = target.id
            showMinistry = true
        }
    }
    if (showMinistry) MinistryRoutes(edition, client, release, municipalRegion, area,
        cities.firstOrNull { it.id == area }?.name?.zh.orEmpty(), district, ministryStop,
        directoryContext.days,
        language, date.ifBlank { today }, stream, { chooseDay(it) }, { changeStream(it) }, ::open, context::sharePublicLink,
        { kind = "schedule"; selectPlace(it) }, { showMinistry = false })

    fun LazyListScope.placeFilters() {
        item(key = "place-filters") {
            if (showsTimetable) {
                val streams = listOf("" to t("全部", "All"), "garbage" to status("garbage"),
                    "recycling" to status("recycling"), "food" to status("food"))
                Choice(t("收運種類", "Collection stream"), streams.find { it.first == stream }?.second ?: stream, streams) {
                    changeStream(it)
                }
                Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).toggleable(savedOnly, role = Role.Checkbox,
                    onValueChange = { selected = null; savedOnly = it }).testTag("places-saved-only"),
                    verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(checked = savedOnly, onCheckedChange = null)
                    Text(t("只看已儲存站點", "Saved stops only"))
                }
            }
            if (kind == "bins") {
                val both = t("全部", "Both inventories")
                val inventories = listOf("" to both) + BinInventory.entries.map { it.name to inventoryLabel(it) }
                Choice(t("管理單位", "Inventory"), binInventory?.let(::inventoryLabel) ?: both, inventories) { value ->
                    binInventory = BinInventory.entries.firstOrNull { it.name == value }
                    selected = null
                    visible = emptyList()
                }
            }
            TextButton(onClick = { locationUse = "directory"; permission.launch(arrayOf(Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.ACCESS_FINE_LOCATION)) }) {
                Text(t("依目前位置排序","Sort by my location"))
            }
            TextButton(onClick = { pickDirectoryOrigin = !pickDirectoryOrigin; if (pickDirectoryOrigin) map = true }) {
                Text(if (pickDirectoryOrigin) t("取消選點","Cancel choosing a point") else t("在地圖選擇起點","Choose a starting point on the map"))
            }
            if (directoryOrigin != null) TextButton(onClick = { directoryOrigin = null }) { Text(t("清除距離排序","Clear distance sorting")) }
            homeProblem?.takeIf { locationUse == "directory" }?.let { Text(it) }
        }
    }
    fun LazyListScope.directoryMap(large: Boolean = false) {
        item(key = "directory-map") {
            DisposableEffect(Unit) {
                mapComposed = true
                onDispose { mapComposed = false }
            }
            if (showsTimetable) {
                val state = if (listDay != today)
                    t("即時位置適用於今天的收運。","Live positions are available for today's service.")
                else if (route.isNotEmpty() && area == "new-taipei" && stream !in listOf("","general","garbage"))
                    t("此路線的車輛回報僅適用一般垃圾。","Vehicle reports on this line apply to general waste.")
                else when (fleet.status) {
                    "observed" -> t("已觀測到車輛", "Vehicles observed")
                    "unverified" -> t("目前無已確認的車輛位置", "No confirmed vehicle positions")
                    "quota" -> t("即時服務暫緩", "Live service rate limited")
                    "unavailable" -> t("無法取得即時位置", "Live positions unavailable")
                    "offline" -> t("離線・仍可查看公布班表", "Offline · published timetable available")
                    else -> t("即時位置請見官方查詢", "Open the official tracker for live positions")
                }
                Text(state)
                fleet.report?.takeIf { scopedFleetAllowed }?.let { report ->
                    if (report.ambiguous > 0u) Text(t("部分回報無法確認車輛身分。", "Some reports could not be assigned to a unique vehicle."))
                    val selectLine: ((String) -> Unit)? = if (area == "new-taipei") { value ->
                        onDistrict("")
                        truckQuery = ""
                        query = ""
                        chooseDay(null)
                        changeStream("garbage")
                        route = value
                        truckFocus = null
                    } else null
                    FleetDirectory(selectedFleet(report.fresh), selectedFleet(report.stale), truckQuery, language, route, selectLine, { truckQuery = it }, { truckFocus = it.plate })
                    selectedFleet(report.fresh).firstOrNull { it.plate == truckFocus }?.let { current ->
                        VehicleSummary(current, language) { truckFocus = null }
                    }
                }
            }
            // Seed the camera from the directory before filtering pins to its viewport.
            PickupMap(if (bounds == null) places else visible, Modifier.fillMaxWidth().height(if (large) 380.dp else 320.dp).testTag("places-map"),
                onBounds = { bounds = it }, onSelect = ::selectPlace, path = path.takeIf { showsTimetable },
                onPin = if (pickDirectoryOrigin) { p -> directoryOrigin = p; pickDirectoryOrigin = false } else null, pin = directoryOrigin,
                fixes = if (showsTimetable && scopedFleetAllowed) selectedFleet(fleet.report?.fresh.orEmpty()) else emptyList(),
                onVehicle = { truckFocus = it }, focusedPlate = truckFocus, language = language,
                initialCenter = directoryOrigin ?: places.firstNotNullOfOrNull { it.point } ?: visible.firstNotNullOfOrNull { it.point })
            path?.takeIf { showsTimetable }?.let { line ->
                TextButton(onClick = { open(line.sourceUrl) }) {
                    Text(line.attribution ?: t("站序示意", "Scheduled stop sequence"))
                }
            }
        }
    }
    fun LazyListScope.placeServices() {
        if (municipalRegion != null) regionalEditionStatus()
        item {
            var showServices by rememberSaveable(area,district) { mutableStateOf(false) }
            TextButton(onClick={showServices=!showServices}) {Text(t("地方清運服務","Local pickup services"))}
            if(showServices) for (action in edition.pickupServices(area,district)) {
                TextButton(onClick={open(action.url)}) {WasteText(local(action.title))}
                action.note?.let {WasteText(local(it))}
            }
        }
        item { TextButton(onClick = { ministryStop = null; showMinistry = true }) {
            Text(t("環境部路線班表", "Ministry timetables"))
        } }
    }
    val selectedId = selected
    val wide = page == ServicePage.PLACES && layout.paired && (selectedId != null || municipalRegion != null)
    val wideHome = page == ServicePage.HOME && !homeSetup && layout.paired
    val paired = wideHome || wideAgenda || wide
    val primaryWidth = when {
        wideHome -> layout.primary(0.53f)
        paired -> layout.primary(0.46f)
        else -> layout.single - 32.dp
    }
    Box(Modifier.width(if (paired) layout.pairWidth else layout.single).fillMaxHeight().padding(horizontal = 16.dp)) {
        val compactDetail = selectedId?.takeIf { !wide && page == ServicePage.PLACES }
        BackHandler(enabled = selected != null || (page == ServicePage.HOME && homeSetup)) {
            if (selected != null) selected = null else closeEditor()
        }
        Row(Modifier.fillMaxSize()) {
            LazyColumn(
                Modifier.width(primaryWidth).fillMaxHeight().testTag(if (compactDetail == null) "service-list" else "place-detail-list"),
                state = if (compactDetail != null) selectedPlaceList else serviceList,
                contentPadding = PaddingValues(vertical = 14.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                item(key = "service-title") {
                    if (showBack || compactDetail != null) {
                        TextButton(onClick = { if (selected != null) selected = null else close() }) { Text(t("返回", "Back")) }
                    }
                    if (page != ServicePage.HOME && compactDetail == null) WasteText(page.title(language),
                        Modifier.semantics { heading() }, style = MaterialTheme.typography.headlineMedium)
                    error?.let { Text(it) }
                    if (downloading && page == ServicePage.PLACES && selected != null) CircularProgressIndicator()
                }
                if (compactDetail != null) detail(compactDetail)
                else {
                    if (page != ServicePage.HOME) item(key = "service-locality") { FlowRow { localityControls() } }
                    when (page) {
                        ServicePage.DATA -> downloadRow()
                        ServicePage.AGENDA -> {
                            item(key = "agenda-navigation") {
                                Text(listOfNotNull(agenda?.firstOrNull()?.date, agenda?.lastOrNull()?.date).joinToString(" – ") + " · " + t("臺灣時間", "Taiwan time"))
                                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                    months.forEach { (month, days) ->
                                        AssistChip(onClick = {
                                            agendaDate = days.first().date
                                            agendaJump = agendaDate
                                        },
                                            label = { Text(agendaMonth(month, language)) })
                                    }
                                }
                            }
                            months.forEach { (month, days) ->
                                item(key = "month-" + month) {
                                    Surface(Modifier.fillMaxWidth(), color = MaterialTheme.colorScheme.surfaceContainer,
                                        shape = MaterialTheme.shapes.small) {
                                        Text(agendaMonth(month, language), Modifier.padding(12.dp).semantics { heading() },
                                            style = MaterialTheme.typography.titleLarge)
                                    }
                                }
                                days.forEach { row ->
                                    if (wideAgenda) item(key = "day-" + row.date) {
                                        CollectionDayRow(row, language, ::status, activeDay?.date == row.date) {
                                            agendaDate = row.date
                                        }
                                    } else day(row)
                                }
                            }
                        }
                        ServicePage.HOME -> if (homeSetup) {
                            item(key = "home-location-control") {
                                Text(t("住家位置", "Home location"), Modifier.semantics { heading() }, style = MaterialTheme.typography.headlineMedium)
                                TextButton(onClick = ::closeEditor, modifier = Modifier.testTag("home-location-cancel")) {
                                    Text(t("取消", "Cancel"))
                                }
                                Choice(t("縣市", "Municipality"), cities.find { it.id == draftArea }?.let { local(it.name) } ?: draftArea,
                                    cities.map { it.id to local(it.name) }) {
                                    if (it != draftArea) {
                                        draftArea = it
                                        draftDistrict = preferences.getString("district-$it", "").orEmpty()
                                        addressMatches = emptyList()
                                    }
                                }
                                Choice(t("行政區", "District"), draftDistricts.find { it.id == draftDistrict }?.let { local(it.name) } ?: t("全部", "All"),
                                    listOf("" to t("全部", "All")) + draftDistricts.map { it.id to local(it.name) }) { draftDistrict = it }
                                Text(t("可只選行政區。儲存定位點時，行政區以該點為準。",
                                    "Choose a district without GPS, or set a pin to use its district."),
                                    style = MaterialTheme.typography.bodySmall)
                            }
                            item {
                                OutlinedTextField(address, { address = it; addressMatches = emptyList() }, Modifier.fillMaxWidth(),
                                    label = { Text(t("查詢地址或地標", "Find an address or landmark")) }, singleLine = true)
                                TextButton(onClick = {
                                    val input = address
                                    val generation = draftGeneration
                                    val lookupArea = draftArea
                                    scope.launch {
                                        if (input.isBlank()) return@launch
                                        val local = withContext(Dispatchers.Default) {
                                            listOf(draftDistrict, "").distinct().flatMap { locality ->
                                                listOf("schedule", "facilities").flatMap { type ->
                                                    optional { (if (lookupArea == area) region else release?.region(lookupArea))?.list(PlaceFilter(type, locality, input, null, "", "", null, 10u, null)) }.orEmpty()
                                                }
                                            }.mapNotNull { row -> row.point?.let { AddressMatch(row.address.ifBlank { row.operator ?: row.id }, it) } }
                                        }
                                        val center = withContext(Dispatchers.IO) { optional {
                                            BoundaryIndex.open(context.assets.open("sorting/boundaries.json").use { it.readBytes() })
                                                .use { it.searchCenter(lookupArea, draftDistrict) }
                                        } }
                                        val network = optional { photonLookup(input, language, draftDistricts.map { it.name.zh }, center) }
                                        if (generation == draftGeneration && input == address && lookupArea == draftArea) {
                                            addressMatches = (local + network.orEmpty()).distinctBy { it.point }
                                            homeProblem = when {
                                                network == null -> t("地址查詢暫時無法使用，仍可使用離線站點或在地圖選點。", "Address search is unavailable. Use a downloaded stop or choose a point on the map.")
                                                addressMatches.isEmpty() -> t("找不到地址或站點。", "No matching address or stop.")
                                                else -> null
                                            }
                                        }
                                    }
                                }) { Text(t("搜尋地址（傳送至 Photon）", "Search address with Photon")) }
                                for (match in addressMatches.take(10)) TextButton(onClick = {
                                    lat = match.point.lat.toString()
                                    lon = match.point.lon.toString()
                                    homeMapCenter = match.point
                                    map = true
                                    addressMatches = emptyList()
                                }) { WasteText(match.title) }
                                TextButton(onClick = {
                                    if (!map) homeMapCenter = point(lat.trim(), lon.trim())
                                    map = !map
                                }) { Text(t("在地圖上選點", "Place a pin")) }
                            }
                            if (map) item {
                                PickupMap(emptyList(), Modifier.fillMaxWidth().height(280.dp).testTag("home-location-map"), {}, {},
                                    onPin = { position -> lat = position.lat.toString(); lon = position.lon.toString() },
                                    pin = point(lat.trim(), lon.trim()), language = language,
                                    initialCenter = homeMapCenter ?: point(homeLat, homeLon))
                            }
                            item {
                                TextButton(onClick = { locationUse = "home"; permission.launch(arrayOf(Manifest.permission.ACCESS_COARSE_LOCATION,
                                    Manifest.permission.ACCESS_FINE_LOCATION)) }) { Text(t("使用目前位置", "Use current location")) }
                                TextButton(onClick = { locationUse = "area"; permission.launch(arrayOf(Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.ACCESS_FINE_LOCATION)) }) {
                                    Text(t("只更新所在行政區", "Use current municipality and district"))
                                }
                                TextButton(onClick = { showCoordinates = !showCoordinates }, modifier = Modifier.testTag("home-coordinates")) {
                                    Text(if (showCoordinates) t("收合座標", "Hide coordinates") else t("輸入座標", "Enter coordinates"))
                                }
                                if (showCoordinates) {
                                    OutlinedTextField(lat, { lat = it }, Modifier.fillMaxWidth().testTag("home-latitude"),
                                        label = { Text(t("緯度", "Latitude")) }, singleLine = true)
                                    OutlinedTextField(lon, { lon = it }, Modifier.fillMaxWidth().testTag("home-longitude"),
                                        label = { Text(t("經度", "Longitude")) }, singleLine = true)
                                }
                                if (lat.isNotBlank() || lon.isNotBlank()) {
                                    Text(t("已選定位點", "Selected point") + " · " + lat + ", " + lon, style = MaterialTheme.typography.bodySmall)
                                    TextButton(onClick = {
                                        lat = ""; lon = ""; homeProblem = null; homeMapCenter = null
                                    }) { Text(t("移除住家位置", "Remove home point")) }
                                } else if (homeLat.isNotBlank()) Text(t("儲存後將移除定位點。", "Saving will remove the home point."))
                                homeProblem?.let { Text(it, Modifier.semantics { liveRegion = LiveRegionMode.Polite }) }
                                Button(onClick = { saveHome(lat, lon) }, shape = MaterialTheme.shapes.small,
                                    modifier = Modifier.fillMaxWidth().testTag("home-save")) {
                                    Text(t("儲存住家位置", "Save home"))
                                }
                            }
                        } else {
                            val day = agenda?.firstOrNull()
                            val locality = listOfNotNull(cities.find { it.id == area }?.let { local(it.name) } ?: area,
                                districts.find { it.id == district }?.let { local(it.name) }).joinToString(" · ")
                            val general = !hasLocalHome && saved.isEmpty()
                            val changed = day == null || day.status != "scheduled" || day.events.isNotEmpty()
                            // Read the preview from the same nearby snapshot as the list and its distance control.
                            val preview = pickupPreview(nearby)
                            val localRadius = if (hasLocalHome)
                                previewRadius(preview.filterNot { it.saved }.map { it.distanceMetres }) else 0
                            val featured = preview.firstOrNull() ?: laterPickup?.second
                            val coverage = nearby?.coverage
                            item(key = "home-overview") {
                                FlowRow(modifier = Modifier.fillMaxWidth().testTag("home-overview"),
                                    horizontalArrangement = Arrangement.SpaceBetween) {
                                    TextButton(onClick = ::editHome, modifier = Modifier.testTag("home-location-toggle"),
                                        contentPadding = PaddingValues(horizontal = 0.dp)) {
                                        Icon(Icons.Filled.LocationOn, null, Modifier.size(19.dp))
                                        Spacer(Modifier.width(5.dp))
                                        Text(locality, style = MaterialTheme.typography.titleMedium)
                                    }
                                    Text(shortDay(today, language), Modifier.heightIn(min = 48.dp).wrapContentHeight(),
                                        style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                }
                                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                                if (!online) {
                                    val cached = homeDirectories[area] ?: municipalRegion
                                    Text(if (cached != null) t("離線 · 已下載班表", "Offline · downloaded timetable") +
                                        cached.scheduleRetrievedAt()?.let { " · " + it.take(10) }.orEmpty()
                                        else t("離線 · 使用內建資料", "Offline · bundled data"),
                                        Modifier.padding(top = 8.dp), style = MaterialTheme.typography.bodyMedium)
                                }
                                if (missingRegions.isNotEmpty()) {
                                    Text(t("尚未下載的縣市", "Timetables still needed") + " · " + missingRegions.joinToString { id ->
                                        cities.find { it.id == id }?.let { local(it.name) } ?: id
                                    })
                                    TextButton(onClick = { retryHome++ }) { Text(t("重試", "Retry")) }
                                }
                                nearby?.notice.orEmpty().forEach { WasteText(local(it)) }
                                if (coverage != null && (nearby?.uncertain == true || coverage != PickupCoverage.COVERED)) {
                                    Text(when (coverage) {
                                        PickupCoverage.ADDRESS_ONLY -> t("只有地址，尚無可定位站點", "Published addresses have no verified map points")
                                        PickupCoverage.UNPUBLISHED -> t("此地尚無公布班表", "No published timetable for this area")
                                        PickupCoverage.MISSING_REGION -> t("此地班表尚未下載", "Local timetable not downloaded")
                                        else -> t("未確認班次或開放時間的站點未列入。", "Stops without confirmed pickup times or drop-off hours are omitted.")
                                    })
                                }
                                if (!online || changed || error != null || nearby?.uncertain == true ||
                                    (coverage != null && coverage != PickupCoverage.COVERED))
                                    trackerUrl?.let { url -> TextButton(onClick = { open(url) }) { Text(t("官方班表", "Official timetable")) } }
                            }
                            if (changed || (general && !wideHome)) item(key = "home-materials") { homeDailySummary() }
                            if (general) item(key = "home-setup") {
                                Text(t("查詢下次收運", "Find your next pickup"), Modifier.semantics { heading() },
                                    style = MaterialTheme.typography.titleLarge)
                                Text(t("設定住家位置可查看附近班次和步行時間，也可以直接依行政區查詢。",
                                    "Set a home point for nearby times and walking distances. You can also browse by district."),
                                    Modifier.padding(vertical = 8.dp), style = MaterialTheme.typography.bodyMedium)
                                Button(onClick = ::editHome, shape = MaterialTheme.shapes.small,
                                    modifier = Modifier.fillMaxWidth().testTag("home-location-link")) {
                                    Icon(Icons.Filled.LocationOn, null, Modifier.size(18.dp))
                                    Spacer(Modifier.width(6.dp))
                                    Text(t("設定住家位置", "Set home location"))
                                }
                                HomeLink(t("依行政區找站點", "Browse stops by district")) {
                                    onDestination(dateTarget(today, DestinationKind.PLACES, "schedule"))
                                }
                                HomeLink(t("限時收受點", "Timed drop-offs")) {
                                    onDestination(dateTarget(today, DestinationKind.PLACES, "facilities"))
                                }
                            }
                            if (downloading || (nearby == null && release != null && error == null && missingRegions.isEmpty())) item {
                                LinearProgressIndicator(Modifier.fillMaxWidth())
                            }
                            if (looksAhead && nearby?.uncertain == false && nearby?.notice.isNullOrEmpty() && missingRegions.isEmpty()) item {
                                Text(t("今日已公布的班表查無後續收運。", "No further pickups on today’s published timetables."))
                            }
                            if (!general && !expandVisits && featured != null) item(key = "featured") {
                                homeVisit(visit = featured, upcoming = laterPickup?.first, featured = true)
                            }
                            if (!general && !expandVisits && preview.size > 1) {
                                item {
                                    HomeLink(if (showOtherPickups) t("收合其他站點", "Hide other stops") else t("其他站點", "Other stops")) {
                                        showOtherPickups = !showOtherPickups
                                    }
                                }
                                if (showOtherPickups) items(preview.drop(1)) { homeVisit(it) }
                            }
                            if (nearby?.visits?.isNotEmpty() == true || expandVisits) {
                                item(key = "visits-control") {
                                    val range = if (localRadius == 0) "" else t(" · $localRadius 公尺內", " within $localRadius m")
                                    val label = if (expandVisits) t("收合全部班次", "Close pickup list")
                                        else if (hasLocalHome) t("今日收運班次", "Today’s pickups") + range
                                        else t("查看區域班次", "View pickups in this area")
                                    HomeLink(label, Modifier.testTag("home-visits")) {
                                        if (!expandVisits) { radius = localRadius; past = false; byDistance = false; visitLimit = 50 }
                                        expandVisits = !expandVisits
                                    }
                                    if (expandVisits) {
                                        val distances = homeRadii.map { it.toString() to (if (it == 0) t("不限", "Unlimited") else "$it m") }
                                        if (hasLocalHome) Choice(t("距住家", "Distance from home"), distances.first { it.first == radius.toString() }.second,
                                            distances) { radius = it.toInt() }
                                        if (hasLocalHome) Choice(t("排序方式", "Sort by"), if (byDistance) t("距離", "Distance") else t("時間", "Time"),
                                            listOf("time" to t("時間", "Time"), "distance" to t("距離", "Distance"))) { byDistance = it == "distance" }
                                        Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).toggleable(past, role = Role.Checkbox, onValueChange = { past = it }),
                                            verticalAlignment = Alignment.CenterVertically) {
                                            Checkbox(past, null)
                                            Text(t("顯示已結束的班次", "Show past pickups"))
                                        }
                                    }
                                }
                            }
                            if (expandVisits) {
                                val visits = nearby?.visits.orEmpty().filter {
                                    past || it.serviceDate > today || (it.endMinute ?: it.startMinute).toInt() >= minute
                                }
                                val savedVisits = visits.filter { it.saved }
                                val unsaved = visits.filterNot { it.saved }
                                val inRange = unsaved.filter { radius == 0 || (it.distanceMetres ?: Double.POSITIVE_INFINITY) <= radius + 1e-8 }
                                val localVisits = if (byDistance) inRange.sortedBy { it.distanceMetres ?: Double.POSITIVE_INFINITY } else inRange
                                val first = featured?.takeIf { it in localVisits }
                                if (savedVisits.isNotEmpty()) {
                                    item { Text(t("收藏站點", "Saved stops"), style = MaterialTheme.typography.titleMedium) }
                                    items(savedVisits) { homeVisit(it) }
                                }
                                if (first != null) item {
                                    Text(t("首頁顯示的班次", "Pickup shown on Home"),
                                        style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary)
                                    homeVisit(first)
                                }
                                val others = if (first == null) localVisits else localVisits - first
                                items(others.take(visitLimit)) { homeVisit(it) }
                                if (others.size > visitLimit) item { TextButton(onClick = { visitLimit += 50 }) { Text(t("顯示更多", "Show more")) } }
                                if (localVisits.isEmpty() && (unsaved.isNotEmpty() || savedVisits.isEmpty())) item {
                                    Text(t("此範圍內查無符合的班次。", "No pickups match this distance and time."))
                                    if (radius > 0 && unsaved.isNotEmpty()) {
                                        val closest = unsaved.mapNotNull { it.distanceMetres }.minOrNull()
                                        val next = closest?.let { previewRadius(listOf(it)) } ?: 0
                                        TextButton(onClick = { radius = next }) {
                                            Text(if (next == 0) t("不限距離", "Show all distances") else t("擴大至 $next 公尺", "Expand to $next m"))
                                        }
                                    }
                                }
                            }
                            if (!general && !changed && !wideHome) item(key = "home-materials") { homeDailySummary() }
                            item {
                                HomeLink(if (homeSaved) t("收合收藏", "Hide saved stops") else t("收藏站點", "Saved stops")) { homeSaved = !homeSaved }
                            }
                            if (homeSaved) {
                                if (saved.isEmpty()) item { Text(t("目前沒有收藏站點。", "No saved stops yet.")) }
                                items(savedReferences(), key = { "${it.area}:${it.id}" }) { stop ->
                                    val key = "${stop.area}:${stop.id}"
                                    TextButton(onClick = { go(stop.area, stop.id, "schedule") }) {
                                        WasteText(homeDirectories[stop.area]?.place("schedule", stop.id)?.address?.ifEmpty { null } ?: savedNames[key] ?: key)
                                    }
                                    TextButton(onClick = { toggleSave(stop.area, stop.id) }) { Text(t("移除收藏", "Remove saved stop")) }
                                }
                            }
                            item {
                                HomeLink(t("收運提醒", "Pickup reminders")) { reminder = ReminderPresentation(today) }
                                if (!general) HomeLink(if (hasLocalHome) t("變更住家位置", "Change home location") else t("設定住家位置", "Set home location"),
                                    Modifier.testTag("home-location-link"), ::editHome)
                                HomeLink(t("大型廢棄物", "Bulky waste pickup"), onClick = onBulky)
                                HomeLink(t("查看垃圾車地圖", "View truck map"), onClick = onMap)
                                if (featured != null) HomeLink(t("從目前位置估算步行時間", "Estimate walking time from here")) {
                                    locationUse = "walking"
                                    permission.launch(arrayOf(Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.ACCESS_FINE_LOCATION))
                                }
                                homeProblem?.takeIf { locationUse == "walking" }?.let { Text(it) }
                                HomeLink(t("垃圾分類指南", "Sorting guide"), Modifier.testTag("home-sorting"), onSort)
                                HomeLink(t("站點與回收箱查詢", "Find stops & bins"), Modifier.testTag("home-places"), onPlaces)
                                HomeLink(t("班表與資料來源", "Timetable and sources")) { showTimetable = !showTimetable }
                                if (showTimetable) {
                                    nearby?.let { result ->
                                        for (url in (result.noticeUrls + result.evidenceUrls).distinct()) {
                                            TextButton(onClick = { open(url) }) { WasteText(calendarSources[url]?.title
                                                ?: (t("官方班表", "Official timetable") + " · " + (url.toUri().host ?: url))) }
                                        }
                                    }
                                    HomeLink(t("資料來源", "Sources"), onClick = onSources)
                                }
                            }
                            if (municipalRegion == null && !downloading) {
                                item { Text(t("下載此縣市班表，即可在離線時查看站點與時間。", "Download the local timetable to see stops and pickup times offline.")) }
                                downloadRow()
                            } else if (showTimetable) regionalEditionStatus()
                        }
                        ServicePage.PLACES -> {
                            if (municipalRegion == null) {
                                if (destination?.kind == DestinationKind.PLACES && listDay.isNotEmpty()) item {
                                    Text(t("所選日期", "Selected day") + " · " + listDay)
                                }
                                item { Text(t("下載此縣市班表，就能查詢地址、路線與收藏站點。",
                                    "Download the local timetable to find addresses, browse routes and save stops offline.")) }
                                downloadRow()
                                cities.find { it.id == area }?.trackerUrl?.let { url ->
                                    item { TextButton(onClick = { open(url) }) { Text(t("官方即時查詢", "Official live lookup")) } }
                                }
                            } else {
                                item(key = "place-types") {
                                    val choices = listOf("schedule" to t("垃圾車站點", "Pickup stops"), "facilities" to t("定點收運", "Timed drop-offs"),
                                        "bins" to t("公共垃圾桶", "Public bins"), "clothing_bins" to t("舊衣回收箱", "Clothing bins"))
                                    FlowRow(Modifier.selectableGroup(), horizontalArrangement = Arrangement.spacedBy(8.dp),
                                        verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                        choices.forEach { (type, label) ->
                                            val current = type == kind
                                            val colors = MaterialTheme.colorScheme
                                            Surface(
                                                shape = MaterialTheme.shapes.small, color = if (current) colors.primary else colors.surface,
                                                contentColor = if (current) colors.onPrimary else colors.onSurface,
                                                border = BorderStroke(1.dp, if (current) colors.primary else colors.outlineVariant),
                                            ) {
                                                Text(label, Modifier.testTag("place-type-" + type).selectable(current, role = Role.Tab) {
                                                    if (type != kind) {
                                                        clearItemFilter()
                                                        stream = ""
                                                        savedOnly = false
                                                        query = ""
                                                        kind = type
                                                        selected = null
                                                        route = ""
                                                        binInventory = null
                                                        visible = emptyList()
                                                    }
                                                }.heightIn(min = 48.dp).wrapContentHeight(Alignment.CenterVertically)
                                                    .padding(horizontal = 10.dp, vertical = 5.dp), style = MaterialTheme.typography.labelLarge)
                                            }
                                        }
                                    }
                                }
                                if (municipalRegion.hasPlaceDirectory(kind)) {
                                    item(key = "place-search") {
                                        OutlinedTextField(
                                            query, { selected = null; query = it }, Modifier.fillMaxWidth().testTag("places-search"), singleLine = true,
                                            label = { Text(t("搜尋地址或路線", "Search address or route")) },
                                            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                                            keyboardActions = KeyboardActions(onSearch = { focus.clearFocus() }),
                                        )
                                        if (showsTimetable) {
                                            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                                val dateTitle = if (listDay.isEmpty()) t("不限日期", "All dates")
                                                    else t("所選日期", "Selected day") + " · " + listDay
                                                PickupDateField(listDay, language, { chooseDay(it) }, Modifier.testTag("places-date"), dateTitle)
                                                TextButton(onClick = { chooseDay(if (listDay == today) "" else null) }) {
                                                    Text(if (listDay != today) t("今天", "Today") else t("不限日期", "All dates"))
                                                }
                                            }
                                            if (itemId != null || itemDays.isNotEmpty() || itemVillage.isNotBlank()) {
                                                val days = directoryContext.days.joinToString(" / ") { weekdayName(it, language) }
                                                val label = listOfNotNull(itemName?.let(::local) ?: itemId,
                                                    days.ifBlank { null }, itemVillage.ifBlank { null }).joinToString(" · ")
                                                OutlinedButton(onClick = { selected = null; clearItemFilter() },
                                                    shape = MaterialTheme.shapes.small, modifier = Modifier.testTag("clear-item")) {
                                                    WasteText(label + " · " + t("清除", "Clear"))
                                                }
                                            }
                                            if (route.isNotEmpty()) TextButton(onClick = { route = ""; selected = null }) {
                                                Text(t("清除路線篩選", "Clear route filter"))
                                            }
                                        }
                                        if (kind == "bins") Text(t("行人垃圾桶限收隨身垃圾。家戶垃圾請交垃圾車或限時收受點。",
                                            "Street litter only. Take household waste to a truck or timed drop-off."), style = MaterialTheme.typography.bodySmall)
                                        if (kind == "clothing_bins" && area == "taipei") Text(t("請投入已洗淨、乾燥且仍可穿著的外衣褲。",
                                            "Drop off clean, dry outer clothing that can still be worn."), style = MaterialTheme.typography.bodySmall)
                                        val active = listOfNotNull(stream.ifBlank { null }?.let(::status),
                                            if (savedOnly) t("只看已儲存站點", "Saved stops only") else null,
                                            binInventory?.let(::inventoryLabel),
                                            if (directoryOrigin != null) t("依距離排序", "By distance") else null)
                                        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                            OutlinedButton(onClick = { map = !map; if (!map) pickDirectoryOrigin = false },
                                                shape = MaterialTheme.shapes.small) {
                                                Icon(Icons.Filled.LocationOn, null, Modifier.size(16.dp))
                                                Spacer(Modifier.width(6.dp))
                                                Text(if (map) t("隱藏地圖", "Hide map") else t("顯示地圖", "Show map"))
                                            }
                                            if (!wide || selectedId != null) OutlinedButton(onClick = {
                                                if (wide) selected = null else filtersExpanded = !filtersExpanded
                                            }, modifier = Modifier.testTag("places-filters"), shape = MaterialTheme.shapes.small) {
                                                Text((if (!wide && filtersExpanded) t("收合篩選", "Hide filters") else t("篩選", "Filters")) +
                                                    if (active.isEmpty()) "" else " (${active.size})")
                                            }
                                        }
                                        if ((wide || !filtersExpanded) && active.isNotEmpty()) Text(active.joinToString(" · "), style = MaterialTheme.typography.bodySmall)
                                        if (route.isNotEmpty()) {
                                            val share = publicLink(PublicDestination(area, DestinationKind.ROUTE, route,
                                                listDay.ifEmpty { null }, stream.ifEmpty { null }, language, district.ifEmpty { null }))
                                            if (share != null) TextButton(onClick = { context.sharePublicLink(share) }) {
                                                Text(t("分享路線", "Share route"))
                                            }
                                        }
                                    }
                                    if (!wide && filtersExpanded) placeFilters()
                                    if (map && (!wide || selectedId != null)) directoryMap()
                                    if (directoryFailed) item {
                                        Text(t("地點資料無法讀取，請更新班表。", "Couldn’t read the directory. Update the timetable."))
                                        TextButton(onClick = { update() }, enabled = !downloading) { Text(t("更新", "Update")) }
                                    } else if (placePage == null) item { LinearProgressIndicator(Modifier.fillMaxWidth()) }
                                    if (kind=="schedule" && reviewedPickups.isNotEmpty()) item {
                                        var expanded by rememberSaveable(area,date,stream,district) { mutableStateOf(false) }
                                        TextButton(onClick={expanded=!expanded}) { Text(t("試辦路線班次","Reviewed route previews")) }
                                        if (expanded) for (preview in reviewedPickups) TextButton(onClick={selectPlace(preview.id)}) { PlaceLabel(preview) }
                                    }
                                    items(places, key = { it.id }) { row ->
                                        val materials by produceState(emptyList<String>(), row.id, listDay, stream, itemDays, municipalRegion) {
                                            value = if (!showsTimetable || listDay.isBlank()) emptyList() else withContext(Dispatchers.Default) {
                                                municipalRegion.visitDetail(row.id, listDay, stream, directoryContext.days)?.materials.orEmpty()
                                            }
                                        }
                                        val active = selectedId == row.id
                                        ListItem(
                                            colors = ListItemDefaults.colors(containerColor = if (active) MaterialTheme.colorScheme.primaryContainer
                                                else MaterialTheme.colorScheme.surface),
                                            headlineContent = { PlaceLabel(row, row.inventory?.let(::inventoryLabel)) },
                                            supportingContent = {
                                                Column {
                                                    if (materials.isNotEmpty()) MaterialChips(materials, ::status, style = MaterialTheme.typography.labelMedium)
                                                    directoryOrigin?.let { origin -> row.point?.let { point -> Text("${placeDistance(origin,point)} m") } }
                                                }
                                            },
                                            modifier = Modifier.testTag("place-result-" + row.id)
                                                .semantics { this.selected = active }
                                                .clickable(role = Role.Button) { selectPlace(row.id) },
                                        )
                                    }
                                    if (placePage != null) item { Text(t("符合地點","Matching places") + " · " + directoryTotal) }
                                    nextDirectoryDate?.let { next -> item { TextButton(onClick = { chooseDay(next) }) { Text(t("下一個收運日","Next collection date") + " · " + next) } } }
                                    if (placePage?.nextOffset != null) item {
                                        TextButton(
                                            onClick = ::loadMorePlaces,
                                            enabled = !loadingMorePlaces,
                                            modifier = Modifier.testTag("places-load-more"),
                                        ) { Text(t("顯示更多地點", "Show more places")) }
                                    } else if (placePage?.rows?.isEmpty() == true) item {
                                        Text(t("查無地點", "No matching places"))
                                    }
                                } else {
                                    item { directoryFallback() }
                                }
                            }
                            if (!wide) placeServices()
                        }
                        ServicePage.BULKY -> {
                            val guide = bulky
                            if (guide == null) downloadRow() else {
                                if (guide.types.isNotEmpty()) item {
                                    val select = t("請選擇", "Select an item")
                                    val selectedType = guide.types.find { it.id == guide.selectedType }
                                    Choice(t("物品種類", "Item type"), selectedType?.let { local(it.name) } ?: select,
                                        listOf("" to select) + guide.types.map { it.id to local(it.name) }) { bulkyType = it }
                                }
                                items(guide.instructions) { instruction ->
                                    WasteText(local(instruction.label), style = MaterialTheme.typography.titleMedium)
                                    WasteText(local(instruction.detail))
                                    val action = instruction.actionUrl
                                    val label = instruction.actionLabel
                                    if (action != null && label != null) {
                                        TextButton(onClick = { open(action) }) { WasteText(local(label)) }
                                    }
                                    TextButton(onClick = { open(instruction.sourceUrl) }) { Text(t("公布資料", "Publisher source")) }
                                }
                                if (guide.selectedType != null && guide.instructions.isEmpty()) item {
                                    Text(t("當地收運規定待確認，請洽清潔隊。", "Local rules unverified. Ask your cleaning team."))
                                }
                                if (!guide.separateService) {
                                    guide.eligibility?.let { item { WasteText(local(it)) } }
                                    items(guide.channels) { channel ->
                                        channel.url?.let { url ->
                                            TextButton(onClick = { open(url) }) { WasteText(channel.label?.let(::local) ?: channel.phone ?: channel.kind) }
                                        }
                                        if (channel.label != null) channel.phone?.let { Text(it) }
                                        channel.detail?.let { WasteText(local(it)) }
                                    }
                                    guide.prepare?.let { item { WasteText(local(it)) } }
                                    guide.pickup?.let { item { WasteText(local(it)) } }
                                    item {
                                        if (guide.channels.none { it.kind == "online" }) {
                                            Text(if (guide.districtOnline) t("部分地區可線上申請，請選擇收運地區。", "Select a district for local online forms.") else t("線上申請管道待確認。", "Online booking unverified."))
                                        }
                                        guide.nationalReviewed?.takeIf { it != guide.reviewed }?.let { Text(t("全臺物品指引查核日期", "National item guidance reviewed") + " · " + it) }
                                        Text(t("查核日期", "Reviewed") + " · " + guide.reviewed)
                                    }
                                    items(guide.sourceUrls) { url ->
                                        TextButton(onClick = { open(url) }) { Text(t("公布資料", "Publisher source")) }
                                    }
                                }
                                item { CatalogCitations(release, (guide.sourceUrls + guide.instructions.map { it.sourceUrl }).distinct(), language, ::open) }
                            }
                        }
                        ServicePage.SOURCES -> {
                            item {
                                OutlinedTextField(query, { query = it }, label = { Text(t("搜尋來源", "Search sources")) })
                                Choice(t("地區", "Scope"), if (allSources) t("全臺", "All Taiwan") else t("目前縣市與全國", "Selected municipality and national sources"),
                                    listOf("area" to t("目前縣市與全國", "Selected municipality and national sources"), "all" to t("全臺", "All Taiwan"))) { allSources = it == "all" }
                                Text(t("來源更新指機關修訂日，指南更新指採用日期，查核指最近核對日期。", "Publisher updated is the agency’s revision date. Guide updated is when EliseWait adopted or changed the information. Guide checked is its latest verification."), style = MaterialTheme.typography.bodySmall)
                                SourceCredits(edition, language, ::open) { id -> onDestination(PublicDestination(area, DestinationKind.ITEM, id, null, null, language, district.ifEmpty { null })) }
                                Text(sources.size.toString() + " " + t("筆來源", "sources"))
                                if (sources.isEmpty()) Text(t("查無符合的來源","No matching sources"))
                            }
                            items(sources, key = { it.url }) { source ->
                                TextButton(onClick = { open(source.url) }) { WasteText(source.title) }
                                source.publisher?.let { WasteText(it) }
                                source.checked?.let { Text(t("查閱", "Checked") + " · " + it) }
                                source.publisherUpdated?.let { Text(t("來源更新", "Publisher updated") + " · " + it) }
                                source.adopted?.let { Text(t("指南更新", "Guide updated") + " · " + it) }
                                source.published?.let { Text(t("首次發布", "First published") + " · " + it) }
                                source.publisherDateChecked?.takeIf { it != source.checked }?.let { Text(t("來源日期查核", "Publisher date checked") + " · " + it) }
                                WasteText(source.topics.joinToString(" · ") { sourceTopic(it, language) }, style=MaterialTheme.typography.bodySmall)
                                source.snapshots.forEach { snapshot ->
                                    val url=snapshotURL(snapshot.snapshot)
                                    if (url != null) TextButton(onClick={open(url)}) { Text(snapshot.area ?: t("檢視匯入檔案", "View imported file")) }
                                    Text(listOfNotNull(snapshot.releaseYear?.toString(), snapshot.count?.let { it.toString() + " " + t("筆", "records") }, snapshot.snapshotImported).joinToString(" · "))
                                    snapshot.licenseUrl?.let { lic -> TextButton(onClick={open(lic)}) { Text(snapshot.license ?: t("授權", "License")) } }
                                }
                                source.licenseUrl?.let { url -> TextButton(onClick = { open(url) }) { WasteText(source.license ?: t("授權", "License")) } }
                            }
                        }
                    }
                }
            }
            if (paired) PaneGap(layout)
            val pane = Modifier.weight(1f).fillMaxHeight()
            val padding = PaddingValues(vertical = 16.dp)
            if (wideHome) LazyColumn(pane.testTag("home-materials-pane"), state = summaryList,
                contentPadding = padding, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                val days = agenda.orEmpty()
                if (days.firstOrNull()?.let { it.status == "scheduled" && it.events.isEmpty() } == true) {
                    item(key = "summary") { PaperPanel { homeDailySummary() } }
                }
                if (days.size > 1) {
                    item {
                        Text(t("接下來的收運日程", "Upcoming days"), Modifier.padding(top = 8.dp).semantics { heading() },
                            style = MaterialTheme.typography.titleLarge)
                    }
                    items(days.drop(1).take(5), key = { it.date }) { row ->
                        CollectionDayRow(row, language, ::status, false) {
                            onDestination(dateTarget(row.date, DestinationKind.AGENDA, "day"))
                        }
                    }
                }
            }
            if (wideAgenda) LazyColumn(pane.testTag("agenda-detail-list"), state = agendaDetails,
                contentPadding = padding, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                activeDay?.let { day(it, detail = true) }
            }
            if (wide && selectedId == null) LazyColumn(pane.testTag("place-tools-list"), state = toolsList,
                contentPadding = padding, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                if (map && municipalRegion?.hasPlaceDirectory(kind) == true) directoryMap(large = true)
                if (municipalRegion?.hasPlaceDirectory(kind) == true) {
                    item {
                        Text(t("篩選", "Filters"), Modifier.semantics { heading() }, style = MaterialTheme.typography.headlineSmall)
                    }
                    placeFilters()
                    item { HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant) }
                }
                placeServices()
            }
            if (wide && selectedId != null) LazyColumn(pane.testTag("place-detail-list"), state = selectedPlaceList,
                contentPadding = padding, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                item(key = "service-title") {
                    TextButton(onClick = { selected = null }, modifier = Modifier.testTag("place-close-detail")) {
                        Text(t("關閉地點詳情", "Close details"))
                    }
                }
                detail(selectedId)
            }
        }
    }
    if (trackerAlert) AlertDialog(onDismissRequest = { trackerAlert = false },
        title = { Text(t("即將收運", "Pickup approaching")) },
        text = { WasteText(trackerMessage) },
        confirmButton = { TextButton(onClick = { trackerAlert = false }) { Text(t("完成", "Done")) } })
    reminder?.let { presentation ->
        // The panes can change before the sheet reopens. Keep its draft's saved keys independent.
        key("pickup-reminder") {
            ReminderPanel(presentation, language, region, release,
                onReviewPickup = { reminder = null; onDestination(it); update(it.area) },
                close = { reminder = null })
        }
    }

}

@Composable
private fun PlaceLabel(place: PlaceEntry, inventory: String? = null, showTime: Boolean = true) {
    Column {
        WasteText(place.address.ifEmpty { place.id })
        val time = if (showTime) listOfNotNull(place.time, place.endTime).filter(String::isNotEmpty).distinct().joinToString("–") else null
        val details = listOfNotNull(time, place.district, place.village, place.route, inventory, place.operator)
            .filter(String::isNotEmpty).joinToString(" · ")
        if (details.isNotEmpty()) WasteText(details, style = MaterialTheme.typography.bodySmall)
    }
}

internal suspend fun <T> optional(block: suspend () -> T): T? = try { block() } catch (failure: Exception) {
    if (failure is CancellationException) throw failure
    null
}


private fun agendaMonth(month: String, language: String): String =
    java.time.YearMonth.parse(month).format(DateTimeFormatter.ofPattern(
        if (language == "en") "MMMM yyyy" else "yyyy年M月", Locale.forLanguageTag(language)))
