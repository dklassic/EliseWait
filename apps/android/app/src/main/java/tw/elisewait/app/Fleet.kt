package tw.elisewait.app

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.SystemClock
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import java.net.URL
import javax.net.ssl.HttpsURLConnection
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject
import tw.elisewait.core.FleetFeed
import tw.elisewait.core.FleetReport
import tw.elisewait.core.FleetPollGate
import tw.elisewait.core.CityFleetSnapshot
import tw.elisewait.core.decodeCityFleet
import tw.elisewait.core.decodeFleet

internal data class FleetState(
    val status: String,
    val report: FleetReport? = null,
    val history: List<FleetReport> = emptyList()
)

private val fleetPollGate by lazy { FleetPollGate() }
private val cityReportMemory = mutableMapOf<String, CityFleetSnapshot>()

private suspend fun reserveFleetPoll(url: String, interval: UInt) {
    while (true) {
        currentCoroutineContext().ensureActive()
        val wait = fleetPollGate.reserve(url, interval, SystemClock.elapsedRealtime().toULong())
        if (wait == 0UL) return
        delay(wait.toLong())
    }
}

internal suspend fun authorizedFleetPoll(url: String, interval: UInt,
    reserveSlot: suspend (String, UInt) -> Unit = ::reserveFleetPoll, permitted: suspend () -> Boolean): Boolean {
    reserveSlot(url, interval)
    currentCoroutineContext().ensureActive()
    val allowed = optional { permitted() } == true
    currentCoroutineContext().ensureActive()
    return allowed
}

private fun finishFleetPoll(url: String, interval: UInt, accepted: Boolean, response: FeedResponse?) {
    fleetPollGate.finish(url, interval, SystemClock.elapsedRealtime().toULong(),
        System.currentTimeMillis(), accepted, response?.retryAfter)
}

@Composable
internal fun rememberFleet(area: String, feed: FleetFeed?, visible: Boolean): FleetState {
    return rememberFleetPolling(area, feed, visible, rememberOnline())
}

@Composable
internal fun rememberOnline(): Boolean {
    val context = LocalContext.current
    val manager = remember { context.getSystemService(ConnectivityManager::class.java) }
    var online by remember { mutableStateOf(false) }
    DisposableEffect(manager) {
        fun update() {
            online = manager.getNetworkCapabilities(manager.activeNetwork)
                ?.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) == true
        }
        val listener = object : ConnectivityManager.NetworkCallback() {
            override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) { update() }
            override fun onLost(network: Network) { update() }
        }
        update()
        manager.registerDefaultNetworkCallback(listener)
        onDispose { manager.unregisterNetworkCallback(listener) }
    }
    return online
}

internal interface FleetTransport {
    suspend fun permitted(area: String): Boolean
    suspend fun read(url: String): FeedResponse?
}

private object PublisherFleetTransport : FleetTransport {
    override suspend fun permitted(area: String): Boolean {
        val allowed = nativeCapabilities().optJSONArray("fleet") ?: return false
        return (0 until allowed.length()).any { allowed.optString(it) == area }
    }

    override suspend fun read(url: String): FeedResponse? = readFeed(url, 4 * 1024 * 1024)
}

@Composable
internal fun rememberFleetPolling(area: String, feed: FleetFeed?, visible: Boolean, online: Boolean,
                                  transport: FleetTransport = PublisherFleetTransport): FleetState {
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    var state by remember(area) { mutableStateOf(FleetState("official")) }
    LaunchedEffect(area, visible, online, feed, lifecycle, transport) {
        if (!visible || !online || feed == null) {
            state = FleetState(if (online) "official" else "offline")
            return@LaunchedEffect
        }
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            var history = emptyList<FleetReport>()
            try {
                while (true) {
                    val url = if (feed.url.startsWith("/api/trucks/")) "$APP_ORIGIN${feed.url}" else feed.url
                    if (!authorizedFleetPoll(url, feed.interval) { transport.permitted(area) }) return@repeatOnLifecycle
                    val response = optional { transport.read(url) }
                    val data = response?.bytes?.let {
                        optional { withContext(Dispatchers.Default) { decodeFleet(feed, it, System.currentTimeMillis()) } }
                    }
                    history = if (data != null && area in setOf("tainan", "kaohsiung", "chiayi-city")) history.takeLast(7) + data else emptyList()
                    state = when {
                        data != null -> FleetState(if (data.fresh.isEmpty()) "unverified" else "observed", data, history)
                        response?.status == 429 -> FleetState("quota")
                        else -> FleetState("unavailable")
                    }
                    finishFleetPoll(url, feed.interval, data != null, response)
                }
            } finally {
                state = FleetState("official")
            }
        }
    }
    return if (online) state else FleetState("offline")
}

internal suspend fun nativeCapabilities(): JSONObject = withContext(Dispatchers.IO) {
    val connection = URL("$APP_ORIGIN/api/native/v1/capabilities").openConnection() as HttpsURLConnection
    try {
        connection.connectTimeout = 8000
        connection.readTimeout = 8000
        connection.instanceFollowRedirects = false
        connection.useCaches = false
        require(connection.responseCode == 200)
        val bytes = connection.inputStream.use { it.readNBytesCompat(8193) }
        require(bytes.size <= 8192)
        JSONObject(bytes.decodeToString())
    } finally { connection.disconnect() }
}

internal fun java.io.InputStream.readNBytesCompat(limit: Int): ByteArray {
    val buffer = ByteArray(minOf(8192, limit))
    val result = java.io.ByteArrayOutputStream()
    while (result.size() < limit) {
        val count = read(buffer, 0, minOf(buffer.size, limit - result.size()))
        if (count < 0) break
        result.write(buffer, 0, count)
    }
    return result.toByteArray()
}

@Composable
internal fun rememberCityReport(region: tw.elisewait.core.RegionalDirectory?, id: String?, date: String,
                              stream: String, visible: Boolean): CityFleetSnapshot? {
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    var snapshot by remember(region, id, date, stream, visible) { mutableStateOf<CityFleetSnapshot?>(null) }
    LaunchedEffect(region, id, date, stream, visible) {
        if (region == null || id == null || !visible) return@LaunchedEffect
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            val feed = region.assessmentFeed() ?: return@repeatOnLifecycle
            if (optional { PublisherFleetTransport.permitted("kaohsiung-estimates") } != true) {
                cityReportMemory.remove(feed.url)
                return@repeatOnLifecycle
            }
            try {
                snapshot = cityReportMemory[feed.url]
                while (true) {
                    val now = System.currentTimeMillis()
                    val active = withContext(Dispatchers.Default) {
                        region.cityEstimateActive(id, date, stream, now)
                    }
                    if (!active) {
                        snapshot = null
                        delay(15000)
                        continue
                    }
                    if (!authorizedFleetPoll(feed.url, feed.interval) { PublisherFleetTransport.permitted("kaohsiung-estimates") }) {
                        cityReportMemory.remove(feed.url)
                        return@repeatOnLifecycle
                    }
                    val started = System.currentTimeMillis()
                    if (!withContext(Dispatchers.Default) { region.cityEstimateActive(id, date, stream, started) }) continue
                    val response = optional { readFeed(feed.url, 10 * 1024 * 1024) }
                    val decoded = response?.bytes?.let { bytes ->
                        val received = System.currentTimeMillis()
                        withContext(Dispatchers.Default) {
                            decodeCityFleet(bytes, started, received, response.date, response.age)
                        }
                    }
                    finishFleetPoll(feed.url, feed.interval, decoded != null, response)
                    if (decoded == null) cityReportMemory.remove(feed.url) else cityReportMemory[feed.url] = decoded
                    snapshot = decoded
                }
            } finally {
                snapshot = null
            }
        }
    }
    return snapshot
}

internal data class FeedResponse(
    val status: Int,
    val bytes: ByteArray?,
    val retryAfter: String?,
    val date: String? = null,
    val age: String? = null
)

private suspend fun readFeed(url: String, limit: Int): FeedResponse? = withTimeoutOrNull(59_000) {
    withContext(Dispatchers.IO) {
        kotlinx.coroutines.suspendCancellableCoroutine { continuation ->
            var connection: HttpsURLConnection? = null
            try {
                val open = URL(url).openConnection() as HttpsURLConnection
                connection = open
                continuation.invokeOnCancellation { open.disconnect() }
                if (!continuation.isActive) return@suspendCancellableCoroutine
                open.connectTimeout = 8000
                open.readTimeout = 20000
                open.instanceFollowRedirects = false
                open.useCaches = false
                val status = open.responseCode
                val value = if (status == 200) {
                    val bytes = open.inputStream.use { it.readNBytesCompat(limit + 1) }
                    require(bytes.size <= limit)
                    FeedResponse(status, bytes, null, open.getHeaderField("Date"), open.getHeaderField("Age"))
                } else {
                    val retry = open.getHeaderField("Retry-After") ?: if (status == 429) "900" else null
                    FeedResponse(status, null, retry)
                }
                continuation.resumeWith(Result.success(value))
            } catch (failure: Exception) {
                if (continuation.isActive) continuation.resumeWith(Result.failure(failure))
            } finally {
                connection?.disconnect()
            }
        }
    }
}

@Composable
internal fun rememberLine(region: tw.elisewait.core.RegionalDirectory?, id: String?, date: String,
                          stream: String, visible: Boolean): tw.elisewait.core.StopLineObservation? {
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    var observation by remember(region, id, date, stream, visible) {
        mutableStateOf<tw.elisewait.core.StopLineObservation?>(null)
    }
    LaunchedEffect(region, id, date, stream, visible) {
        if (region == null || id == null || !visible) return@LaunchedEffect
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            try {
                while (true) {
                    val route = withContext(Dispatchers.Default) {
                        region.reviewedLine(id, date, stream, System.currentTimeMillis())
                    }
                    if (route == null) {
                        observation = null
                        delay(15000)
                        continue
                    }
                    val url = "$APP_ORIGIN/api/trucks/new-taipei/$route"
                    if (!authorizedFleetPoll(url, 300u) { PublisherFleetTransport.permitted("new-taipei") }) return@repeatOnLifecycle
                    val requested = System.currentTimeMillis()
                    if (withContext(Dispatchers.Default) { region.reviewedLine(id, date, stream, requested) } != route) continue
                    val response = optional { readFeed(url, 128 * 1024) }
                    finishFleetPoll(url, 300u, response?.bytes != null, response)
                    val interval = 300_000L
                    val received = SystemClock.elapsedRealtime()
                    while (SystemClock.elapsedRealtime() - received < interval) {
                        observation = response?.bytes?.let { bytes ->
                            withContext(Dispatchers.Default) {
                                region.lineObservation(id, date, stream, bytes, System.currentTimeMillis())
                            }
                        }
                        val remaining = interval - (SystemClock.elapsedRealtime() - received)
                        delay(if (observation == null) remaining else minOf(15000, remaining))
                    }
                }
            } finally {
                observation = null
            }
        }
    }
    return observation
}
