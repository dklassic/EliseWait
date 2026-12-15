package tw.elisewait.app

import androidx.test.ext.junit.runners.AndroidJUnit4
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.IOException

@RunWith(AndroidJUnit4::class)
class ReminderStoreTest {
    private fun job(revision: Int) = JSONObject().put("id", "fixture-job").put("revision", revision)

    @Test
    fun registrationUsesTheLatestFcmTokenAfterThePreviousWriteFinishes() = runBlocking {
        val registration = ProviderRegistration()
        val finishFirst = CompletableDeferred<Unit>()
        val calls = mutableListOf<String>()
        var currentToken = "older"
        val first = async(start = CoroutineStart.UNDISPATCHED) {
            runCatching {
                registration.register({ currentToken }) { token ->
                    calls.add(token)
                    finishFirst.await()
                    throw IOException("Fixture write failed")
                }
            }
        }
        val second = async(start = CoroutineStart.UNDISPATCHED) {
            registration.register({ currentToken }) { token -> calls.add(token) }
        }
        assertEquals(listOf("older"), calls)
        assertFalse(second.isCompleted)
        currentToken = "rotated"
        finishFirst.complete(Unit)
        assertTrue(first.await().isFailure)
        second.await()
        assertEquals(listOf("older", "rotated"), calls)
    }

    @Test
    fun confirmedSaveAndCancelDoNotRequireAListRequest() = runBlocking {
        val requests = mutableListOf<String>()
        val cancelled = mutableListOf<String>()
        val store = ReminderStore(
            list = { throw IOException("Offline") },
            saveJob = { _, body -> requests.add(body.getString("request_id")); job(2) },
            cancelJob = { cancelled.add(it) },
        )
        repeat(2) { store.save("fixture-job", JSONObject().put("request_id", "stable-request")) }
        assertEquals(listOf("stable-request", "stable-request"), requests)
        assertEquals(listOf(2), store.jobs.map { it.getInt("revision") })
        store.cancel("fixture-job")
        assertEquals(listOf("fixture-job"), cancelled)
        assertTrue(store.jobs.isEmpty())
    }

    @Test
    fun reminderConflictRefreshesTheRevisionBeforeEditingAgain() = runBlocking {
        var revision = 1
        val store = ReminderStore(
            list = { listOf(job(revision)) },
            saveJob = { _, _ -> revision = 3; throw ReminderFailure("reminder_changed") },
            cancelJob = { },
        )
        store.reload()
        val failure = runCatching { store.save("fixture-job", JSONObject().put("revision", 1)) }.exceptionOrNull()
        assertEquals("reminder_changed", (failure as? ReminderFailure)?.code)
        assertEquals(listOf(3), store.jobs.map { it.getInt("revision") })
    }

    @Test
    fun changedPickupLeavesTheExistingReminderUntouched() = runBlocking {
        val store = ReminderStore(
            list = { listOf(job(1)) },
            saveJob = { _, _ -> throw ReminderFailure("pickup_changed") },
            cancelJob = { },
        )
        store.reload()
        val failure = runCatching { store.save("fixture-job", JSONObject().put("revision", 1)) }.exceptionOrNull()
        assertEquals("pickup_changed", (failure as? ReminderFailure)?.code)
        assertEquals(listOf(1), store.jobs.map { it.getInt("revision") })
    }
}
