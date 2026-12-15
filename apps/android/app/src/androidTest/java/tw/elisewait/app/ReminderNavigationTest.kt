package tw.elisewait.app

import android.content.Context
import android.content.Intent
import androidx.core.net.toUri
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.Until
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class ReminderNavigationTest {
    @Test
    fun reminderTapsDeduplicateWhilePublicLinksCanReopenTheStop() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val app = instrumentation.targetContext
        val device = UiDevice.getInstance(instrumentation)
        val history = app.getSharedPreferences("reminder-navigation", Context.MODE_PRIVATE)
        val key = "opened-reminder-occurrences"
        val oldHistory = history.getString(key, null)
        history.edit().remove(key).commit()
        val sorting = app.getSharedPreferences("sorting", Context.MODE_PRIVATE)
        val keys = listOf("municipality", "district", "village", "language")
        val settings = keys.associateWith { sorting.getString(it, null) }

        val first = "abcd1234-abcd-1234-abcd-abcd12341234:1796729400"
        val second = "abcd1234-abcd-1234-abcd-abcd12341234:1796815800"
        val a = "reminder-navigation-a"
        val b = "reminder-navigation-b"
        fun link(id: String) =
            "https://elise-wait.chosenconcept.workers.dev/open/taipei/stop/$id?date=2026-12-08&lang=en"
        fun notification(id: String, occurrence: String) =
            Intent(Intent.ACTION_MAIN, null, app, MainActivity::class.java)
                .putExtra("url", link(id)).putExtra("occurrence", occurrence)
        fun show(id: String) = device.wait(Until.hasObject(By.text(id)), 10000)
        fun deliver(activity: ActivityScenario<MainActivity>, intent: Intent) {
            activity.onActivity { it.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)) }
        }

        try {
            ActivityScenario.launch<MainActivity>(notification(a, first)).use { activity ->
                assertTrue(show(a))
                activity.recreate()
                assertTrue(show(a))
                pickupReminderTap(app, link(b), second).send()
                assertTrue(show(b))
                deliver(activity, notification(a, first))
                assertFalse(device.wait(Until.hasObject(By.text(a)), 1500))
                assertTrue(show(b))

                val publicLink = Intent(Intent.ACTION_VIEW, link(a).toUri(), app, MainActivity::class.java)
                    .putExtra("occurrence", first)
                deliver(activity, publicLink)
                assertTrue(show(a))
                device.pressBack()
                assertTrue(device.wait(Until.gone(By.text(a)), 5000))
                deliver(activity, publicLink)
                assertTrue(show(a))
            }
            ActivityScenario.launch<MainActivity>(notification(b, second)).use {
                assertTrue(device.wait(Until.hasObject(By.res("home-overview")), 10000))
                assertFalse(device.hasObject(By.text(b)))
            }
            assertEquals("$first\n$second", history.getString(key, null))
        } finally {
            val editor = history.edit()
            if (oldHistory == null) editor.remove(key) else editor.putString(key, oldHistory)
            editor.commit()
            val sortingEditor = sorting.edit()
            for ((name, value) in settings) {
                if (value == null) sortingEditor.remove(name) else sortingEditor.putString(name, value)
            }
            sortingEditor.commit()
        }
    }
}
