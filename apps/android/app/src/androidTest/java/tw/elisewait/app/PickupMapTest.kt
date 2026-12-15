package tw.elisewait.app

import android.view.View
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.click
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import androidx.core.view.allViews
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.maplibre.android.geometry.LatLng
import org.maplibre.android.maps.MapLibreMap
import org.maplibre.android.maps.MapView
import tw.elisewait.core.Coordinates
import tw.elisewait.core.PlaceEntry
import tw.elisewait.core.TruckFix

@RunWith(AndroidJUnit4::class)
class PickupMapTest {
    @get:Rule val compose = createEmptyComposeRule()

    @Test
    fun missingStyleKeepsCachedStopSelectable() {
        val tapPoint = Coordinates(25.033964, 121.564472)
        val stop = PlaceEntry(
            id = "fixture-stop", area = "taipei", kind = "schedule", address = "Fixture Lane 81",
            district = null, village = null, route = null, routeId = null, sequence = null,
            time = "19:30", endTime = null, point = tapPoint, operator = null, permit = null, phone = null, note = null,
            publisher = "Fixture", sourceUrl = "https://example.invalid", retrievedAt = null, licenseUrl = null, inventory = null,
        )
        val truck = TruckFix("AB-123", "Test route", "", tapPoint, System.currentTimeMillis())
        ActivityScenario.launch(MainActivity::class.java).use { activity ->
            activity.onActivity {
                it.setContent {
                    var selected by remember { mutableStateOf<String?>(null) }
                    Column {
                        PickupMap(
                            listOf(stop), Modifier.fillMaxWidth().height(240.dp).testTag("pickup-map"),
                            onBounds = {}, onSelect = { id -> selected = id }, language = "en",
                            styleUrl = "asset://fixture-missing-style.json",
                            fixes = if (selected == null) emptyList() else listOf(truck),
                            onVehicle = { plate -> selected = plate },
                        )
                        if (selected == stop.id) Text(stop.address + " · " + stop.time)
                        if (selected == truck.plate) VehicleSummary(truck, "en") { selected = null }
                    }
                }
            }
            var nativeMap: MapLibreMap? = null
            compose.waitUntil(5_000) {
                compose.onAllNodesWithTag("pickup-map").fetchSemanticsNodes().isNotEmpty()
            }
            activity.onActivity { window ->
                window.findViewById<View>(android.R.id.content).allViews
                    .filterIsInstance<MapView>().single().getMapAsync { nativeMap = it }
            }
            compose.waitUntil(15_000) {
                compose.runOnUiThread {
                    nativeMap?.let { map ->
                        val point = map.projection.toScreenLocation(LatLng(tapPoint.lat, tapPoint.lon))
                        map.style?.uri == "" &&
                            map.queryRenderedFeatures(point, "elise-stop-pins").any { it.id() == stop.id }
                    } == true
                }
            }
            val notice = "Map tiles may be unavailable. You can still open stops from the list."
            compose.waitUntil(5_000) { compose.onAllNodesWithText(notice).fetchSemanticsNodes().isNotEmpty() }
            compose.onNodeWithTag("pickup-map").performTouchInput { click(center) }
            compose.waitUntil(5_000) {
                compose.onAllNodesWithText("Fixture Lane 81 · 19:30").fetchSemanticsNodes().isNotEmpty()
            }
            compose.waitUntil(5_000) {
                compose.runOnUiThread {
                    nativeMap?.let { map ->
                        val point = map.projection.toScreenLocation(LatLng(tapPoint.lat, tapPoint.lon))
                        map.queryRenderedFeatures(point, "elise-vehicle-fixes").any { it.id() == truck.plate }
                    } == true
                }
            }
            compose.onNodeWithTag("pickup-map").performTouchInput { click(center) }
            compose.waitUntil(5_000) {
                compose.onAllNodesWithText("AB-123 · Test route").fetchSemanticsNodes().isNotEmpty() &&
                    compose.onAllNodesWithText("GPS observation", substring = true).fetchSemanticsNodes().isNotEmpty()
            }
        }
    }
}
