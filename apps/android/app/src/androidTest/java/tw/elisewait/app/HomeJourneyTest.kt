package tw.elisewait.app

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.view.View
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.click
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.performTouchInput
import androidx.core.content.ContextCompat
import androidx.core.view.allViews
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.Until
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.maplibre.android.geometry.LatLng
import org.maplibre.android.maps.MapLibreMap
import org.maplibre.android.maps.MapView
import java.time.Instant
import java.time.ZoneId
import java.util.TimeZone
import java.util.regex.Pattern

@RunWith(AndroidJUnit4::class)
class HomeJourneyTest {
    @get:Rule val compose = createEmptyComposeRule()

    @Test
    fun ordinaryLaunchOpensHomeAndOffersAPersistentWayBack() {
        ActivityScenario.launch(MainActivity::class.java).use {
            compose.waitUntil(15_000) { compose.onAllNodes(hasTestTag("home-overview")).fetchSemanticsNodes().isNotEmpty() }
            compose.onNodeWithTag("sorting-search").assertDoesNotExist()
            clickHomeControl("home-sorting")
            val list = compose.onNodeWithTag("sorting-list")
            list.performScrollToNode(hasTestTag("sorting-search"))
            compose.onNodeWithTag("sorting-search").assertIsDisplayed()
            compose.onNodeWithTag("tab-home").performClick()
            // Home restores the scroll position of the Sorting guide link.
            compose.onNodeWithTag("service-list").performScrollToNode(hasTestTag("home-overview"))
            compose.onNodeWithTag("home-overview").assertIsDisplayed()
            compose.onNodeWithTag("tab-more").performClick()
        }
        ActivityScenario.launch(MainActivity::class.java).use {
            compose.waitUntil(15_000) { compose.onAllNodes(hasTestTag("home-overview")).fetchSemanticsNodes().isNotEmpty() }
            compose.onNodeWithTag("home-overview").assertIsDisplayed()
        }
    }

    @Test
    fun agendaStartsOnTaiwanDateOutsideTaiwan() {
        val app = InstrumentationRegistry.getInstrumentation().targetContext
        val preferences = app.getSharedPreferences("sorting", Context.MODE_PRIVATE)
        val saved = listOf("language", "municipality", "district", "village")
            .associateWith { preferences.getString(it, null) }
        val now = Instant.now()
        val taiwanDate = now.atZone(ZoneId.of("Asia/Taipei")).toLocalDate().toString()
        val originalZone = TimeZone.getDefault()
        val otherZone = listOf("Etc/GMT+12", "Pacific/Kiritimati").map(ZoneId::of)
            .first { now.atZone(it).toLocalDate().toString() != taiwanDate }
        val deviceDate = now.atZone(otherZone).toLocalDate().toString()
        try {
            TimeZone.setDefault(TimeZone.getTimeZone(otherZone))
            assertEquals(otherZone, ZoneId.systemDefault())
            for (language in listOf("en", "zh-Hant-TW")) {
                preferences.edit().putString("language", language).putString("municipality", "taipei")
                    .remove("district").remove("village").commit()
                ActivityScenario.launch(MainActivity::class.java).use {
                    compose.onNodeWithTag("tab-agenda").performClick()
                    val visibleDays = compose.onAllNodes(hasText(taiwanDate) or hasText(deviceDate))
                    compose.waitUntil(10_000) { visibleDays.fetchSemanticsNodes().isNotEmpty() }
                    visibleDays[0].assertTextEquals(taiwanDate)
                }
            }
        } finally {
            TimeZone.setDefault(originalZone)
            val editor = preferences.edit()
            for ((key, value) in saved) editor.putString(key, value)
            editor.commit()
        }
    }

    @Test
    fun locationDenialAndHomePointValidation() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val app = instrumentation.targetContext
        val device = UiDevice.getInstance(instrumentation)
        val preferences = app.getSharedPreferences("sorting", Context.MODE_PRIVATE)
        val keys = listOf("language", "municipality", "district", "village", "home-lat", "home-lon", "home-municipality")
        val previous = keys.associateWith { preferences.getString(it, null) }
        assertEquals(PackageManager.PERMISSION_DENIED,
            ContextCompat.checkSelfPermission(app, Manifest.permission.ACCESS_COARSE_LOCATION))
        preferences.edit().putString("language", "en").putString("municipality", "taipei")
            .remove("district").remove("village").remove("home-lat").remove("home-lon").remove("home-municipality").commit()
        try {
            ActivityScenario.launch(MainActivity::class.java).use {
                clickHomeControl("home-location-toggle")
                clickHome("Use current location")
                val deny = By.res(Pattern.compile(".+:id/permission_deny.*button"))
                device.wait(Until.findObject(deny), 4000)?.click()
                val denied = "Location permission is off. Enter coordinates or choose a municipality."
                awaitHome(denied)

                clickHome("Municipality · Taipei City")
                compose.onNodeWithText("New Taipei City").performClick()
                awaitHome("Municipality · New Taipei City")
                assertEquals("taipei", preferences.getString("municipality", null))
                clickHomeControl("home-location-cancel")
                clickHomeControl("home-location-toggle")
                awaitHome("Municipality · Taipei City")
                clickHome("Municipality · Taipei City")
                compose.onNodeWithText("New Taipei City").performClick()
                clickHomeControl("home-save")
                compose.waitUntil(10_000) { preferences.getString("municipality", null) == "new-taipei" }
                clickHomeControl("home-location-toggle")
                clickHomeControl("home-coordinates")

                setPoint("25.033964", "121.564472")
                clickHomeControl("home-save")
                compose.waitUntil(10_000) {
                    compose.onAllNodes(hasText("Taipei City · Xinyi District")).fetchSemanticsNodes().isNotEmpty()
                }
                assertEquals("25.033964", preferences.getString("home-lat", null))
                clickHomeControl("home-location-toggle")
                clickHomeControl("home-coordinates")
                awaitHome("Remove home point")
                compose.onNodeWithText(denied).assertDoesNotExist()

                setPoint("0", "0")
                clickHomeControl("home-save")
                awaitHome("Couldn’t confirm a Taiwan city or county here. Adjust the pin or coordinates.")
                assertEquals("25.033964", preferences.getString("home-lat", null))
                assertEquals("121.564472", preferences.getString("home-lon", null))
                assertEquals("taipei", preferences.getString("home-municipality", null))
            }
            ActivityScenario.launch(MainActivity::class.java).use { activity ->
                clickHomeControl("home-location-toggle")
                clickHomeControl("home-coordinates")
                coordinate("home-latitude").assertTextEquals("Latitude", "25.033964")
                coordinate("home-longitude").assertTextEquals("Longitude", "121.564472")
                assertEquals("taipei", preferences.getString("municipality", null))
                assertEquals("信義區", preferences.getString("district", null))
                clickHome("Municipality · Taipei City")
                compose.onNodeWithText("New Taipei City").performClick()
                awaitHome("Municipality · New Taipei City")
                assertEquals("taipei", preferences.getString("home-municipality", null))

                clickHome("Place a pin")
                val map = hasTestTag("home-location-map")
                compose.onNodeWithTag("service-list").performScrollToNode(map)
                var nativeMap: MapLibreMap? = null
                activity.onActivity { window ->
                    window.findViewById<View>(android.R.id.content).allViews.filterIsInstance<MapView>()
                        .single().getMapAsync { nativeMap = it }
                }
                val savedPoint = LatLng(25.033964, 121.564472)
                fun markerAtSavedPoint() = compose.runOnUiThread {
                    nativeMap?.let { view ->
                        view.queryRenderedFeatures(view.projection.toScreenLocation(savedPoint), "elise-stop-pins").isNotEmpty()
                    } == true
                }
                compose.waitUntil(10_000) { markerAtSavedPoint() && compose.runOnUiThread { (nativeMap?.cameraPosition?.zoom ?: 0.0) >= 13 } }
                compose.onNodeWithTag("home-location-map").performTouchInput {
                    click(Offset(width * 0.64f, height * 0.46f))
                }
                compose.waitUntil(10_000) { !markerAtSavedPoint() }
                val longitude = coordinate("home-longitude")
                    .fetchSemanticsNode().config[SemanticsProperties.EditableText].text
                assertNotEquals("121.564472", longitude)
                assertTrue(longitude.toDouble() in 121.54..121.59)
                assertEquals("121.564472", preferences.getString("home-lon", null))
                clickHomeControl("home-save")
                compose.waitUntil(10_000) { preferences.getString("home-lon", null) == longitude }
                assertEquals("taipei", preferences.getString("home-municipality", null))
            }
        } finally {
            val editor = preferences.edit()
            for ((key, value) in previous) {
                if (value == null) editor.remove(key) else editor.putString(key, value)
            }
            editor.commit()
        }
    }

    private fun clickHomeControl(id: String) {
        compose.waitUntil(15_000) {
            runCatching { compose.onNodeWithTag("service-list").performScrollToNode(hasTestTag(id)) }.isSuccess
        }
        compose.onNodeWithTag(id).performClick()
    }

    private fun awaitHome(label: String) {
        compose.waitUntil(10_000) {
            runCatching { compose.onNodeWithTag("service-list").performScrollToNode(hasText(label)) }.isSuccess
        }
    }

    private fun clickHome(label: String) {
        awaitHome(label)
        compose.onNodeWithText(label).performClick()
    }

    private fun coordinate(id: String) =
        compose.onNodeWithTag("service-list").performScrollToNode(hasTestTag(id)).let { compose.onNodeWithTag(id) }

    private fun setPoint(latitude: String, longitude: String) {
        coordinate("home-latitude").performTextReplacement(latitude)
        coordinate("home-longitude").performTextReplacement(longitude)
    }
}
