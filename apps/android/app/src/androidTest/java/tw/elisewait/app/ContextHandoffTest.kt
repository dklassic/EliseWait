package tw.elisewait.app

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.UiScrollable
import androidx.test.uiautomator.UiSelector
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.Until
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.time.LocalDate
import java.time.ZoneId

@RunWith(AndroidJUnit4::class)
class ContextHandoffTest {
    @Test fun addressTermsKeepLocalHouseNumber() {
        assertEquals("臺北市 信義區 松仁路 123", addressTerms("１１０臺北市信義區松仁路１２３號", listOf("信義區")))
    }

    @Test fun sharedAgendaDayOpensItsPickupDirectory() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val context = instrumentation.targetContext
        val preferences = context.getSharedPreferences("sorting", Context.MODE_PRIVATE)
        val previous = listOf("language", "municipality", "district", "village", "district-taipei")
            .associateWith { preferences.getString(it, null) }
        val date = LocalDate.now(ZoneId.of("Asia/Taipei")).plusDays(10).toString()
        val url = Uri.parse("https://elise-wait.chosenconcept.workers.dev/open/taipei/agenda/day?date=$date&lang=en")
        try {
            val device = UiDevice.getInstance(instrumentation)
            ActivityScenario.launch<MainActivity>(Intent(Intent.ACTION_VIEW, url, context, MainActivity::class.java)).use {
                assertTrue("selected day is visible", device.wait(Until.hasObject(By.text(date)), 20000))
                val button = "agenda-stops-" + date
                if (!device.hasObject(By.res(button))) {
                    UiScrollable(UiSelector().scrollable(true)).scrollIntoView(UiSelector().resourceId(button))
                }
                val check = device.wait(Until.findObject(By.res(button)), 12000)
                assertNotNull(check)
                check.click()
                assertTrue("Places is open", device.wait(Until.hasObject(By.textStartsWith("Municipality ·")), 10000))
                val dateFilter = UiSelector().text("Selected day · " + date)
                val list = UiScrollable(UiSelector().scrollable(true))
                assertTrue("date filter matches shared day", device.hasObject(By.text("Selected day · " + date)) || list.scrollIntoView(dateFilter))
            }
        } finally {
            val editor = preferences.edit()
            previous.forEach { (key, value) -> if (value == null) editor.remove(key) else editor.putString(key, value) }
            editor.commit()
        }
    }
}
