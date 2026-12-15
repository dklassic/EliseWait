package tw.elisewait.app

import android.content.Context
import android.content.Intent
import androidx.activity.compose.setContent
import androidx.compose.runtime.*
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.core.net.toUri
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import tw.elisewait.core.Coordinates
import tw.elisewait.core.TruckFix
import java.time.Instant
import java.time.LocalDateTime
import java.time.ZoneOffset

@RunWith(AndroidJUnit4::class)
class FunctionalDesignTest {
    @get:Rule val compose = createEmptyComposeRule()

    @Test fun radiusCoversFeaturedAndEveryUnsavedPreview() {
        assertEquals(50, previewRadius(listOf(34.0)))
        assertEquals(400, previewRadius(listOf(244.0)))
        assertEquals(800, previewRadius(listOf(244.0, 704.0)))
        assertEquals(0, previewRadius(listOf(1200.0)))
    }

    @Test fun sevenDayWindowAndDefaultLead() {
        val now = 1_800_000_000L
        assertEquals(now, reminderOpens(now + 7 * 86400))
        assertTrue(reminderOpens(now + 7 * 86400 + 60) > now)
        assertEquals("0", defaultLead(now + 60, now))
        assertEquals("4", defaultLead(now + 300, now))
        assertEquals("10", defaultLead(now + 3600, now))
    }

    @Test fun neverUseLiveReportsOnAnotherDate() {
        val today = "2026-12-15"
        val truck = TruckFix("AB-123", "Test route", "", Coordinates(25.01, 121.55),
            Instant.parse("2026-12-15T09:30:00Z").toEpochMilli())
        fun reports(day: String) = visibleFleetFixes(listOf(truck), "taipei", "", day, "", today, "")
        assertTrue(reports("2026-12-16").isEmpty())
        assertTrue(reports("").isEmpty())
        assertEquals(listOf(truck), reports(today))
    }

    @Test fun sharedStopKeepsLanguageAndLocalityOutOfPreferences() {
        val app = InstrumentationRegistry.getInstrumentation().targetContext
        val prefs = app.getSharedPreferences("sorting", Context.MODE_PRIVATE)
        val keys = listOf("language", "municipality", "district", "village", "district-taipei", "district-new-taipei")
        val old = keys.associateWith { prefs.getString(it, null) }
        try {
            prefs.edit().putString("language", "en").putString("municipality", "taipei")
                .putString("district", "信義區").putString("district-taipei", "信義區")
                .putString("village", "西村里").commit()
            val start = keys.associateWith { prefs.getString(it, null) }
            val url = "https://elise-wait.chosenconcept.workers.dev/open/new-taipei/stop/unlisted-fixture?lang=zh-Hant-TW"
            ActivityScenario.launch<MainActivity>(Intent(Intent.ACTION_VIEW, url.toUri(), app, MainActivity::class.java)).use { activity ->
                compose.waitUntil(12_000) { compose.onAllNodesWithText("unlisted-fixture").fetchSemanticsNodes().isNotEmpty() }
                assertEquals(start, keys.associateWith { prefs.getString(it, null) })
                activity.recreate()
                compose.waitUntil(12_000) { compose.onAllNodesWithText("unlisted-fixture").fetchSemanticsNodes().isNotEmpty() }
                compose.onNodeWithTag("tab-home").performClick()
                compose.waitUntil(10_000) { compose.onAllNodesWithText("Taipei City · Xinyi District").fetchSemanticsNodes().isNotEmpty() }
                compose.onNodeWithTag("tab-sorting").performClick()
                compose.onNodeWithText("Municipality · Taipei City").assertExists()
                assertEquals(start, keys.associateWith { prefs.getString(it, null) })
            }
        } finally {
            val editor = prefs.edit()
            old.forEach { (k, v) -> editor.putString(k, v) }
            editor.commit()
        }
    }

    @Test fun existingReminderHasEditAndCancelAndAllowsAnotherLead() {
        val date = LocalDateTime.now(ZoneOffset.ofHours(8)).plusDays(1).withSecond(0).withNano(0)
        val stop = ReminderPickup("taipei", "test", "stop", "First Avenue", date.toLocalTime().toString())
        val job = JSONObject().put("id", "test-job").put("revision", 1).put("area", stop.area)
            .put("kind", stop.kind).put("stop", stop.id).put("pickup", date.toEpochSecond(ZoneOffset.ofHours(8)))
            .put("minutes", 10).put("weekly", false)
        val store = ReminderStore({ listOf(job) }, { _, _ -> error("No duplicate save") }, {})
        ActivityScenario.launch(MainActivity::class.java).use { activity ->
            activity.onActivity { window ->
                window.setContent {
                    EliseTheme {
                        ReminderPanel(ReminderPresentation(date.toLocalDate().toString(), stop), "en", null, null, store, {}, {})
                    }
                }
            }
            compose.waitUntil(10_000) { compose.onAllNodesWithTag("reminder-confirmed").fetchSemanticsNodes().isNotEmpty() }
            compose.onNodeWithText("Save reminder").assertDoesNotExist()
            compose.onNodeWithText("First Avenue").assertExists()
            compose.onNodeWithText("Cancel reminder").assertHasClickAction()
            compose.onNodeWithText("Edit").performClick()
            compose.onNodeWithText("Save reminder").assertIsNotEnabled()
            compose.onNodeWithText("Minutes before pickup").performTextReplacement("5")
            compose.onNodeWithText("Save reminder").assertIsEnabled()
            compose.onNodeWithText("Pickup date (Taiwan)").performTextReplacement(date.plusDays(8).toLocalDate().toString())
            compose.onNodeWithTag("reminder-opens").assertExists()
            compose.onNodeWithText("Save reminder").assertIsNotEnabled()
        }
    }
}
