package tw.elisewait.app

import android.Manifest
import android.app.NotificationManager
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import tw.elisewait.core.DestinationKind
import tw.elisewait.core.PlaceEntry
import tw.elisewait.core.PublicDestination
import tw.elisewait.core.RegionalDirectory
import tw.elisewait.core.ReminderDay
import tw.elisewait.core.Release
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter
import java.time.format.TextStyle
import java.util.Locale
import java.time.ZoneOffset
import java.util.UUID

internal data class ReminderPickup(val area: String, val id: String, val kind: String, val address: String, val time: String) {
    constructor(place: PlaceEntry) : this(place.area, place.id, if (place.kind == "facilities") "facility" else "stop",
        place.address, place.time.orEmpty())
}

internal data class ReminderPresentation(val date: String, val pickup: ReminderPickup? = null)

internal val reminderPresentationSaver = listSaver<ReminderPresentation?, String>(
    save = { presentation ->
        if (presentation == null) emptyList()
        else listOf(presentation.date) + presentation.pickup?.let { listOf(it.area, it.id, it.kind, it.address, it.time) }.orEmpty()
    },
    restore = { values ->
        values.firstOrNull()?.let { date ->
            ReminderPresentation(date, if (values.size == 6) ReminderPickup(values[1], values[2], values[3], values[4], values[5]) else null)
        }
    },
)

private const val WEEK_SECONDS = 7 * 24 * 60 * 60L
private val taiwanOffset = ZoneOffset.ofHours(8)
internal fun reminderOpens(pickup: Long) = pickup - WEEK_SECONDS
internal fun defaultLead(pickup: Long?, now: Long): String =
    if (pickup == null || pickup <= now) "10" else ((pickup - now - 1) / 60).coerceIn(0L, 10L).toString()

private fun pickupTime(day: String, time: String): Long? = runCatching {
    if (!Regex("""\d{2}:\d{2}""").matches(time)) return null
    LocalDateTime.parse("${day}T$time").toEpochSecond(taiwanOffset)
}.getOrNull()

internal fun JSONObject.sameVisit(area: String?, kind: String, stop: String?, pickup: Long?) =
    optString("area") == area && optString("kind") == kind && optString("stop") == stop && optLong("pickup") == pickup

internal fun JSONObject.sameSettings(minutes: Int?, weekly: Boolean) =
    optInt("minutes") == minutes && optBoolean("weekly") == weekly

internal class ReminderStore(
    private val list: suspend () -> List<JSONObject>,
    private val saveJob: suspend (String, JSONObject) -> JSONObject,
    private val cancelJob: suspend (String) -> Unit,
) {
    var jobs by mutableStateOf<List<JSONObject>>(emptyList())
        private set

    suspend fun reload() { jobs = list() }

    suspend fun save(id: String, body: JSONObject) {
        try {
            val saved = saveJob(id, body)
            if (saved.getString("id") != id) throw ReminderFailure("invalid_response")
            jobs = if (jobs.any { it.getString("id") == id }) {
                jobs.map { if (it.getString("id") == id) saved else it }
            } else jobs + saved
        } catch (failure: ReminderFailure) {
            if (failure.code == "duplicate_reminder") optional { reload() }
            if (failure.code == "reminder_changed") {
                jobs = jobs.filterNot { it.getString("id") == id }
                optional { reload() }
            }
            throw failure
        }
    }

    suspend fun cancel(id: String) {
        cancelJob(id)
        jobs = jobs.filterNot { it.getString("id") == id }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ReminderPanel(presentation: ReminderPresentation, language: String,
    region: RegionalDirectory?, release: Release?, reminderStore: ReminderStore? = null,
    onReviewPickup: (PublicDestination) -> Unit, close: () -> Unit) {
    val context = LocalContext.current
    val (date, pickup) = presentation
    val store = reminderStore ?: remember {
        val client = ReminderClient(context)
        ReminderStore(client::list, client::save, client::cancel)
    }
    val scope = rememberCoroutineScope()
    var confirmedId by rememberSaveable { mutableStateOf<String?>(null) }
    var confirmedAddress by rememberSaveable { mutableStateOf<String?>(null) }
    var addingAnother by rememberSaveable { mutableStateOf(false) }
    var edited by rememberSaveable { mutableStateOf<String?>(null) }
    var jobId by rememberSaveable { mutableStateOf(UUID.randomUUID().toString()) }
    var requestId by rememberSaveable { mutableStateOf(UUID.randomUUID().toString()) }
    var day by rememberSaveable { mutableStateOf(date) }
    var time by rememberSaveable { mutableStateOf(pickup?.time.orEmpty()) }
    var lead by rememberSaveable { mutableStateOf(defaultLead(pickupTime(day, time), Instant.now().epochSecond)) }
    var manualLead by rememberSaveable { mutableStateOf(false) }
    var weekly by rememberSaveable { mutableStateOf(false) }
    var permissionRequest by rememberSaveable { mutableStateOf<String?>(null) }
    var approvedRequest by rememberSaveable { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(true) }
    var message by remember { mutableStateOf<String?>(null) }
    var pickupToReview by remember { mutableStateOf<PublicDestination?>(null) }
    val old = remember(edited) { edited?.let(::JSONObject) }
    val kind = old?.getString("kind") ?: pickup?.kind ?: "stop"
    val area = old?.getString("area") ?: pickup?.area
    val stop = old?.getString("stop") ?: pickup?.id
    var weekStart by rememberSaveable { mutableStateOf(date) }
    var weekExpanded by rememberSaveable { mutableStateOf(false) }
    var chosenStop by rememberSaveable { mutableStateOf<String?>(null) }
    var days by remember(area, stop, weekStart, kind, region, release) { mutableStateOf<List<ReminderDay>?>(null) }
    var checkingTimes by remember(area, stop, weekStart, kind, region, release) { mutableStateOf(area != null && stop != null) }
    val selectedDay = days?.find { it.date == day }
    val selectedCall = selectedDay?.calls?.find { it.id == (chosenStop ?: stop) && it.time == time }
    val taiwan = taiwanOffset
    val pickupEpoch = remember(day, time) { pickupTime(day, time) }
    val minutes = lead.toIntOrNull()?.takeIf { it in 0 until 10080 }
    val due = if (pickupEpoch != null && minutes != null) pickupEpoch - 60L * minutes else null
    val confirmed = store.jobs.firstOrNull { it.getString("id") == confirmedId }
    val matching = store.jobs.filter { it.sameVisit(area, kind, chosenStop ?: stop, pickupEpoch) }
    val duplicate = matching.firstOrNull { it.sameSettings(minutes, weekly) }
    fun stamp(epoch: Long) = LocalDateTime.ofEpochSecond(epoch, 0, taiwan)
        .format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm"))
    val currentTime by produceState(initialValue = Instant.now().epochSecond) {
        while (true) {
            value = Instant.now().epochSecond
            delay(60_000L - System.currentTimeMillis() % 60_000L)
        }
    }
    val opensAt = pickupEpoch?.let(::reminderOpens)?.takeIf { it > currentTime }
    val canSave = !checkingTimes && (days == null || selectedCall != null) && due != null &&
        due > currentTime && opensAt == null && duplicate == null && confirmed == null
    LaunchedEffect(pickupEpoch) {
        if (!manualLead && edited == null && pickupEpoch != null) lead = defaultLead(pickupEpoch, currentTime)
    }
    fun t(zh: String, en: String) = if (language == "en") en else zh
    fun setDay(value: String) {
        day = value
        val entered = runCatching { LocalDate.parse(value) }.getOrNull() ?: return
        val start = runCatching { LocalDate.parse(weekStart) }.getOrNull()
        if (start == null || entered < start || entered >= start.plusDays(7)) weekStart = value
    }
    fun resetDraft() {
        edited = null
        chosenStop = null
        weekStart = date
        day = date
        time = pickup?.time.orEmpty()
        manualLead = false
        lead = defaultLead(pickupTime(day, time), currentTime)
        weekly = false
        jobId = UUID.randomUUID().toString()
        requestId = UUID.randomUUID().toString()
    }
    fun loadJob(job: JSONObject, another: Boolean = false) {
        confirmedId = null
        addingAnother = another
        edited = if (another) null else job.toString()
        pickupToReview = null
        message = null
        jobId = UUID.randomUUID().toString()
        requestId = UUID.randomUUID().toString()
        chosenStop = job.getString("stop")
        val scheduled = LocalDateTime.ofEpochSecond(job.getLong("pickup"), 0, taiwan)
        setDay(scheduled.toLocalDate().toString())
        time = scheduled.toLocalTime().toString()
        manualLead = true
        lead = if (another) "" else job.getInt("minutes").toString()
        weekly = job.getBoolean("weekly")
    }
    fun action(block: suspend () -> Unit) {
        if (busy) return
        busy = true
        pickupToReview = null
        scope.launch {
            try {
                block()
                message = null
            } catch (failure: Exception) {
                if (failure is CancellationException) throw failure
                message = when ((failure as? ReminderFailure)?.code) {
                    "duplicate_reminder" -> {
                        val existing = store.jobs.firstOrNull {
                            it.sameVisit(area, kind, chosenStop ?: stop, pickupEpoch) && it.sameSettings(minutes, weekly)
                        }
                        confirmedId = existing?.optString("id")
                        t("此提醒已設定。", "This reminder is already set.")
                    }
                    "pickup_changed" -> t("這班收運已變更，請更新班表。", "This pickup has changed. Update the timetable and choose another visit.")
                    "transport_unavailable" -> t("此環境尚未啟用推播。", "Push is unavailable on this deployment.")
                    "reminder_time_passed" -> t("提醒時間已過，請另選日期或提前時間。", "The reminder time has passed. Choose a later pickup or shorter lead time.")
                    "reminder_changed" -> {
                        resetDraft()
                        t("提醒已變更，請從清單重新選擇編輯。", "The reminder has changed. Select it again to edit the current version.")
                    }
                    "invalid_form", "invalid_reminder" -> t("請確認日期、時間和提前分鐘。", "Check the pickup date, time and minutes before pickup.")
                    else -> t("無法同步提醒。", "Unable to sync reminders.")
                }
            } finally { busy = false }
        }
    }
    fun save() = action {
        val now = Instant.now().epochSecond
        if (area == null || stop == null || !canSave || pickupEpoch == null || minutes == null ||
            reminderOpens(pickupEpoch) > now || (due ?: Long.MIN_VALUE) <= now) {
            throw ReminderFailure("invalid_form")
        }
        val id = old?.getString("id") ?: jobId
        val body = JSONObject().put("request_id", requestId).put("area", area).put("kind", kind)
            .put("stop", chosenStop ?: stop).put("pickup", pickupEpoch)
            .put("minutes", minutes).put("weekly", weekly).put("language", language)
        old?.let { body.put("revision", it.getInt("revision")) }
        try {
            store.save(id, body)
        } catch (failure: ReminderFailure) {
            if (failure.code == "pickup_changed") {
                pickupToReview = PublicDestination(area, if (kind == "facility") DestinationKind.FACILITY else DestinationKind.STOP,
                    chosenStop ?: stop, day, null, language, null)
            }
            throw failure
        }
        confirmedAddress = selectedCall?.address ?: pickup?.address
        confirmedId = id
        addingAnother = false
    }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) approvedRequest = permissionRequest
        else message = t("請在系統設定允許通知。", "Allow notifications in system settings.")
        permissionRequest = null
    }
    LaunchedEffect(approvedRequest, busy, checkingTimes, requestId) {
        val approved = approvedRequest ?: return@LaunchedEffect
        if (!busy && !checkingTimes) {
            approvedRequest = null
            if (approved == requestId) save()
        }
    }
    LaunchedEffect(Unit) {
        try {
            store.reload()
            if (edited == null && !addingAnother && confirmedId == null && pickup != null) {
                confirmedId = store.jobs.firstOrNull {
                    it.sameVisit(pickup.area, pickup.kind, pickup.id, pickupTime(date, pickup.time))
                }?.getString("id")
            }
        } catch (failure: Exception) {
            if (failure is CancellationException) throw failure
            message = t("無法載入提醒。", "Unable to load reminders.")
        } finally { busy = false }
    }
    LaunchedEffect(area, stop, weekStart, kind, region, release) {
        if (area != null && stop != null) {
            val start = weekStart
            days = optional { withContext(Dispatchers.Default) {
                if (region?.area() == area) region.reminderWeek(kind, stop, start)
                else release?.region(area)?.use { it.reminderWeek(kind, stop, start) }
            } }
        }
        checkingTimes = false
    }

    val formScroll = rememberScrollState()
    LaunchedEffect(message, pickupToReview, confirmedId, edited) {
        if (message != null || pickupToReview != null || confirmedId != null || edited != null) formScroll.scrollTo(0)
    }
    ModalBottomSheet(onDismissRequest = close, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.fillMaxWidth().verticalScroll(formScroll).padding(horizontal = 24.dp, vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(t("收運提醒", "Pickup reminders"), style = MaterialTheme.typography.headlineSmall)
            message?.let { Text(it) }
            pickupToReview?.let { pickup ->
                TextButton(onClick = { onReviewPickup(pickup) }) { Text(t("更新並查看收運班表", "Update and review pickup timetable")) }
            }
            if (confirmed != null) {
                val dueAt = confirmed.getLong("pickup") - 60L * confirmed.getInt("minutes")
                PaperPanel(Modifier.testTag("reminder-confirmed").semantics { liveRegion = LiveRegionMode.Polite }) {
                    Text(t("已設定提醒", "Reminder set"), style = MaterialTheme.typography.titleMedium)
                    WasteText(confirmedAddress ?: pickup?.address ?: confirmed.getString("stop"))
                    Text(t("下次提醒", "Next reminder") + " · " + stamp(dueAt) + t("（台灣時間）", " (Taiwan time)"))
                    Text((if (confirmed.getBoolean("weekly")) t("每週重複", "Weekly") else t("單次", "One time")) +
                        " · " + t("提前 ${confirmed.getInt("minutes")} 分鐘", "${confirmed.getInt("minutes")} min before"))
                    TextButton(enabled = !busy, onClick = { loadJob(confirmed) }) { Text(t("編輯", "Edit")) }
                    TextButton(enabled = !busy, onClick = { action {
                        store.cancel(confirmed.getString("id"))
                        confirmedId = null
                        confirmedAddress = null
                        resetDraft()
                    } }) { Text(t("取消提醒", "Cancel reminder")) }
                    if (pickup != null && pickup.area == confirmed.getString("area") && pickup.kind == confirmed.getString("kind")) {
                        TextButton(enabled = !busy, onClick = { loadJob(confirmed, another = true) }) {
                            Text(t("另外設定提醒時間", "Add a different reminder"))
                        }
                    }
                    Button(onClick = close) { Text(t("完成", "Done")) }
                }
            } else if (pickup != null || old != null) {
                val target = selectedCall?.address ?: old?.getString("stop") ?: pickup?.address
                target?.let { WasteText(it) }
                OutlinedTextField(day, { setDay(it); requestId = UUID.randomUUID().toString() }, enabled = !busy,
                    label = { Text(t("收運日期（台灣）", "Pickup date (Taiwan)")) }, singleLine = true)
                if (checkingTimes) CircularProgressIndicator()
                if (days != null) {
                    TextButton(onClick = { weekExpanded = !weekExpanded }) { Text(t("七日班表", "Seven-day timetable")) }
                    if (weekExpanded) for (entry in days.orEmpty()) {
                        val available = entry.calls.filter {
                            LocalDateTime.parse(entry.date + "T" + it.time).toEpochSecond(taiwan) > currentTime
                        }
                        val dateLabel = LocalDate.parse(entry.date).dayOfWeek.getDisplayName(TextStyle.SHORT, Locale.forLanguageTag(language))
                        TextButton(enabled = available.isNotEmpty(), onClick = {
                            setDay(entry.date)
                            chosenStop = available.first().id
                            time = available.first().time
                            weekExpanded = false
                            requestId = UUID.randomUUID().toString()
                        }) {
                            Column {
                                Text(entry.date + " · " + dateLabel)
                                when {
                                    entry.calls.isEmpty() && entry.uncertain -> Text(t("班次待確認", "Pickup unconfirmed"))
                                    entry.calls.isEmpty() -> Text(t("無排定收運", "No scheduled pickup"))
                                    available.isEmpty() -> Text(t("班次已過", "Pickups have passed"))
                                    else -> ReminderMaterials(entry.calls.flatMap { it.streams }, language)
                                }
                            }
                        }
                    }
                }
                if (selectedDay != null) {
                    val calls = selectedDay.calls
                    if (calls.isEmpty()) {
                        Text(when {
                            selectedDay.uncertain -> t("班次待確認", "Pickup unconfirmed")
                            kind == "facility" -> t("這天沒有已確認的開放時段。", "No verified opening times on this date.")
                            else -> t("無排定收運", "No scheduled pickup")
                        })
                    } else {
                        fun callLabel(index: Int): String {
                            val call = calls[index]
                            val sameTime = calls.count { it.time == call.time } > 1
                            return if (sameTime) call.time + " · " + call.route.ifEmpty { call.address } else call.time
                        }
                        val selectedIndex = calls.indexOfFirst { it.id == (chosenStop ?: stop) && it.time == time }
                        Choice(if (kind == "facility") t("開放時間", "Opening time") else t("收運時間", "Pickup time"),
                            if (selectedIndex >= 0) callLabel(selectedIndex) else "",
                            calls.indices.map { it.toString() to callLabel(it) }, enabled = !busy,
                            choiceEnabled = { index -> LocalDateTime.parse(day + "T" + calls[index.toInt()].time).toEpochSecond(taiwan) > currentTime }) { value ->
                            val call = calls[value.toInt()]
                            chosenStop = call.id
                            time = call.time
                            requestId = UUID.randomUUID().toString()
                        }
                        selectedCall?.let { ReminderMaterials(it.streams, language) }
                    }
                } else if (!checkingTimes) {
                    if (runCatching { LocalDate.parse(day) }.isFailure) {
                        Text(t("請輸入有效日期（年-月-日）", "Enter a valid date (YYYY-MM-DD)."))
                    } else Text(t("目前無法從本機班表確認班次。", "This timetable is unavailable on this device."))
                    OutlinedTextField(time, { time = it; requestId = UUID.randomUUID().toString() }, enabled = !busy,
                        label = { Text(t("收運時間（時:分）", "Pickup time (HH:mm)")) }, singleLine = true)
                }
                OutlinedTextField(lead, { manualLead = true; lead = it; requestId = UUID.randomUUID().toString() }, enabled = !busy,
                    label = { Text(t("提前分鐘", "Minutes before pickup")) }, singleLine = true)
                Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).toggleable(weekly, enabled = !busy, role = Role.Checkbox) {
                    weekly = it
                    requestId = UUID.randomUUID().toString()
                }, verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(weekly, onCheckedChange = null, enabled = !busy)
                    Text(t("每週重複", "Repeat weekly"))
                }
                if (minutes == null) Text(t("請輸入 0 到 10079 的整數。", "Enter 0 to 10079 whole minutes."))
                if (duplicate != null) {
                    Text(t("此提醒已設定。", "This reminder is already set."))
                    TextButton(onClick = { confirmedId = duplicate.getString("id"); confirmedAddress = selectedCall?.address }) {
                        Text(t("查看提醒", "View reminder"))
                    }
                }
                if (opensAt != null) {
                    Text(t("可提前七天設定提醒，開放時間：", "Reminders open seven days before pickup. Available from ") +
                        stamp(opensAt) + t("（台灣時間）", " (Taiwan time)"), Modifier.testTag("reminder-opens"))
                } else if (due != null) {
                    val stamp = stamp(due)
                    Text((if (weekly) t("下次提醒", "Next reminder") else t("提醒時間", "Reminder time")) + " · " + stamp + t("（台灣時間）", " (Taiwan time)"))
                    if (due <= currentTime) Text(t("提醒時間已過。", "The reminder time has passed."))
                }
                Button(enabled = !busy && canSave && permissionRequest == null, onClick = {
                    val manager = context.getSystemService(NotificationManager::class.java)
                    if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(context,
                            Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                        permissionRequest = requestId
                        permission.launch(Manifest.permission.POST_NOTIFICATIONS)
                    } else if (!manager.areNotificationsEnabled()) {
                        message = t("請在系統設定允許通知。", "Allow notifications in system settings.")
                    } else save()
                }) { Text(t("儲存提醒", "Save reminder")) }
            }
            ForegroundAlertList(language)
            TextButton(onClick = {
                context.startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName))
            }) { Text(t("通知設定", "Notification settings")) }
            for ((city, jobs) in store.jobs.filterNot { it.getString("id") == confirmedId }.groupBy { it.getString("area") }.toSortedMap()) {
                Text(t("已設定提醒", "Scheduled reminders") + " · " + city, style = MaterialTheme.typography.titleMedium)
                for (job in jobs.sortedBy { it.getLong("pickup") }) {
                    val pickup = LocalDateTime.ofEpochSecond(job.getLong("pickup"), 0, ZoneOffset.ofHours(8))
                    val display = remember(city, job, region) {
                        val directory = if (job.getString("kind") == "facility") "facilities" else "schedule"
                        region?.takeIf { it.area() == city }?.place(directory, job.getString("stop"))?.address
                    }
                    WasteText(display?.takeIf { it.isNotEmpty() } ?: job.getString("stop"))
                    Text(pickup.toString().replace('T', ' ') + t("（台灣時間）", " (Taiwan time)"))
                    val minutes = job.getInt("minutes")
                    Text((if (job.getBoolean("weekly")) t("每週重複", "Weekly") else t("單次", "One time")) +
                        " · " + t("提前 ${minutes} 分鐘", "$minutes min before") + " · " + t("手機通知", "Device notification"))
                    Row {
                        TextButton(enabled = !busy, onClick = {
                            loadJob(job)
                        }) { Text(t("編輯", "Edit")) }
                        TextButton(enabled = !busy, onClick = { action { store.cancel(job.getString("id")) } }) {
                            Text(t("取消提醒", "Cancel reminder"))
                        }
                    }
                }
            }
            if (busy) CircularProgressIndicator()
        }
    }
}


@Composable
private fun ReminderMaterials(streams: List<String>, language: String) {
    val available = streams.mapNotNull { WasteKind.fromStream(it) }.toSet()
    val ordered = WasteKind.entries.filter(available::contains).map { it.name.lowercase() }
    if (ordered.isEmpty()) Text(if (language == "en") "Materials unconfirmed" else "收運類別待確認")
    else MaterialChips(ordered, { WasteKind.fromStream(it)?.label(language) ?: it })
}
