package tw.elisewait.app

import androidx.activity.compose.setContent
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.mutableStateOf
import androidx.lifecycle.Lifecycle
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import tw.elisewait.core.FleetFeed

@RunWith(AndroidJUnit4::class)
class FleetLifecycleTest {
    @Test
    fun authorizationUsesTheDecisionAfterThePollSlot() = runBlocking {
        val url = "https://fixture.invalid/estimates"
        val allowed = mutableSetOf("kaohsiung", "kaohsiung-estimates")
        val events = mutableListOf<String>()
        val estimatesAllowed = authorizedFleetPoll(url, 300u, reserveSlot = { requestedUrl, interval ->
            assertEquals(url, requestedUrl)
            assertEquals(300u, interval)
            events.add("slot")
            allowed.remove("kaohsiung-estimates")
        }) {
            events.add("capabilities")
            "kaohsiung-estimates" in allowed
        }
        assertFalse(estimatesAllowed)
        assertEquals(listOf("slot", "capabilities"), events)
        assertTrue(authorizedFleetPoll(url, 300u, reserveSlot = { _, _ -> }) { "kaohsiung" in allowed })
    }

    @Test
    fun hidingMapAndBackgroundingCancelLiveRequests() = runBlocking {
        val visible = mutableStateOf(true)
        val online = mutableStateOf(true)
        fun feed(path: String) = FleetFeed("tainan_positions", "https://fixture.invalid/$path", 60u,
            "https://fixture.invalid/")
        val selected = mutableStateOf(feed("visible"))
        val reads = AtomicInteger()
        val started = Channel<String>(Channel.UNLIMITED)
        val cancelled = Channel<String>(Channel.UNLIMITED)
        val transport = object : FleetTransport {
            override suspend fun permitted(area: String) = area == "tainan"

            override suspend fun read(url: String): FeedResponse? {
                reads.incrementAndGet()
                started.send(url)
                try {
                    awaitCancellation()
                } finally {
                    cancelled.trySend(url)
                }
            }
        }
        ActivityScenario.launch(MainActivity::class.java).use { activity ->
            activity.onActivity {
                it.setContent { rememberFleetPolling("tainan", selected.value, visible.value, online.value, transport) }
            }
            assertEquals(selected.value.url, withTimeout(5_000) { started.receive() })
            activity.onActivity { visible.value = false }
            assertEquals(selected.value.url, withTimeout(5_000) { cancelled.receive() })

            activity.onActivity { selected.value = feed("background") }
            assertEquals(1, reads.get())
            activity.onActivity { visible.value = true }
            assertEquals(selected.value.url, withTimeout(5_000) { started.receive() })
            activity.moveToState(Lifecycle.State.CREATED)
            assertEquals(selected.value.url, withTimeout(5_000) { cancelled.receive() })

            activity.onActivity { selected.value = feed("connectivity") }
            assertEquals(2, reads.get())
            activity.moveToState(Lifecycle.State.RESUMED)
            assertEquals(selected.value.url, withTimeout(5_000) { started.receive() })
            activity.onActivity { online.value = false }
            assertEquals(selected.value.url, withTimeout(5_000) { cancelled.receive() })
            assertEquals(3, reads.get())
        }
    }

    @Test
    fun quotaTimeoutAndEmptyServiceKeepTheOfficialTimetableFallback() = runBlocking {
        fun feed(path: String) = FleetFeed("tainan_positions", "https://fixture.invalid/$path", 60u,
            "https://fixture.invalid/")
        val selected = mutableStateOf(feed("quota"))
        val updates = Channel<String>(Channel.UNLIMITED)
        val transport = object : FleetTransport {
            override suspend fun permitted(area: String) = true

            override suspend fun read(url: String): FeedResponse? = when (url.substringAfterLast('/')) {
                "quota" -> FeedResponse(429, null, "900")
                "timeout" -> null
                "empty" -> FeedResponse(200, """{"success":true,"data":[]}""".encodeToByteArray(), null)
                else -> error("Unexpected fixture URL")
            }
        }
        suspend fun awaitStatus(expected: String) {
            withTimeout(5_000) {
                while (updates.receive() != expected) { /* Wait for this response to render. */ }
            }
        }
        ActivityScenario.launch(MainActivity::class.java).use { activity ->
            activity.onActivity {
                it.setContent {
                    val state = rememberFleetPolling("tainan", selected.value, true, true, transport)
                    SideEffect { updates.trySend(state.status) }
                }
            }
            awaitStatus("quota")
            activity.onActivity { selected.value = feed("timeout") }
            awaitStatus("unavailable")
            activity.onActivity { selected.value = feed("empty") }
            awaitStatus("unverified")
        }
    }

}
