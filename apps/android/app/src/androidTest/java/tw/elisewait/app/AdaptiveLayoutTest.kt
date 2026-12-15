package tw.elisewait.app

import android.content.Context
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.UiDevice
import androidx.window.layout.FoldingFeature
import androidx.window.testing.layout.FoldingFeature as testFold
import androidx.window.testing.layout.TestWindowLayoutInfo
import androidx.window.testing.layout.WindowLayoutInfoPublisherRule
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.time.LocalDate
import java.time.ZoneId

@RunWith(AndroidJUnit4::class)
class AdaptiveLayoutTest {
    @get:Rule val compose = createEmptyComposeRule()
    @get:Rule val folds = WindowLayoutInfoPublisherRule()

    @Test fun widthAndTypeSizeLeaveSpaceForBothReaders() {
        val narrow = readingLayout(410.dp, 854.dp, 1f, null)
        assertFalse(narrow.paired)
        val book = readingLayout(765.dp, 955.dp, 1f, null)
        assertTrue(book.paired)
        assertEquals(0.dp, book.rail)
        assertTrue(book.primary(0.46f) >= book.minimum)
        assertFalse(readingLayout(765.dp, 955.dp, 1.5f, null).paired)
        val tablet = readingLayout(1280.dp, 800.dp, 1f, null)
        assertTrue(tablet.rail > 0.dp && tablet.paired)
        assertTrue(tablet.primary(0.53f) >= tablet.minimum)
    }

    @Test fun separatingFeaturesLeaveClearanceAroundTheFold() {
        val hinge = WindowFold(true, 420.dp, 444.dp)
        val two = readingLayout(940.dp, 720.dp, 1f, hinge)
        assertTrue(two.paired)
        assertEquals(0.dp, two.rail)
        assertEquals(hinge.start - 16.dp, 16.dp + two.primary(0.53f))
        assertEquals(hinge.end + 16.dp, 16.dp + two.primary(0.46f) + two.gap)
        val one = readingLayout(940.dp, 720.dp, 1.5f, hinge)
        assertFalse(one.paired)
        assertEquals(hinge.end, one.offsetX)
        assertEquals(496.dp, one.width)
        val tabletop = readingLayout(780.dp, 1100.dp, 1f, WindowFold(false, 520.dp, 540.dp))
        assertEquals(540.dp, tabletop.offsetY)
        assertEquals(560.dp, tabletop.height)
    }

    private fun withTablet(block: (UiDevice, ActivityScenario<MainActivity>) -> Unit) {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val device = UiDevice.getInstance(instrumentation)
        val prefs = instrumentation.targetContext.getSharedPreferences("sorting", Context.MODE_PRIVATE)
        val keys = listOf("language", "municipality", "district", "village")
        val original = keys.associateWith { prefs.getString(it, null) }
        fun override(property: String) = device.executeShellCommand("wm " + property).lineSequence()
            .firstOrNull { it.startsWith("Override") }?.substringAfter(": ")?.trim() ?: "reset"
        val size = override("size")
        val density = override("density")
        try {
            device.executeShellCommand("wm size 2400x1600")
            device.executeShellCommand("wm density 320")
            prefs.edit().putString("language", "en").putString("municipality", "taipei")
                .remove("district").remove("village").commit()
            ActivityScenario.launch(MainActivity::class.java).use {
                awaitTag("navigation-rail")
                block(device, it)
            }
        } finally {
            device.executeShellCommand("wm density " + density)
            device.executeShellCommand("wm size " + size)
            prefs.edit().also { editor -> original.forEach { (k, v) -> editor.putString(k, v) } }.commit()
        }
    }

    private fun awaitTag(tag: String, present: Boolean = true) {
        compose.waitUntil(15_000) {
            compose.onAllNodesWithTag(tag).fetchSemanticsNodes().isNotEmpty() == present
        }
    }

    @Test fun offCenterBookHingeSplitsRenderedPanesAndHidesRail() = withTablet { _, activity ->
        awaitTag("home-materials-pane")
        activity.onActivity { window ->
            val hinge = testFold(window, center = 1030, size = 44,
                state = FoldingFeature.State.FLAT, orientation = FoldingFeature.Orientation.VERTICAL)
            folds.overrideWindowLayoutInfo(TestWindowLayoutInfo(listOf(hinge)))
        }
        awaitTag("navigation-rail", present = false)
        val left = compose.onNodeWithTag("service-list").fetchSemanticsNode().boundsInWindow
        val right = compose.onNodeWithTag("home-materials-pane").fetchSemanticsNode().boundsInWindow
        assertTrue("Primary pane crosses the hinge: " + left, left.right <= 1008 && left.right >= 951)
        assertTrue("Second pane crosses the hinge: " + right, right.left >= 1052 && right.left <= 1109)
        for (tag in listOf("home", "sorting", "agenda", "places", "more")) {
            val tab = compose.onNodeWithTag("tab-" + tag).fetchSemanticsNode().boundsInWindow
            assertTrue(tab.right <= 1008 || tab.left >= 1052)
        }
        folds.overrideWindowLayoutInfo(TestWindowLayoutInfo())
        awaitTag("navigation-rail")
    }

    @Test fun homeAndAgendaKeepTheChosenDayWhenFoldedAndReopened() = withTablet { device, activity ->
        val today = LocalDate.now(ZoneId.of("Asia/Taipei"))
        val first = today.plusDays(2).toString()
        val second = today.plusDays(5).toString()
        awaitTag("collection-day-" + first)
        compose.onNodeWithTag("collection-day-" + first).performClick()
        awaitTag("agenda-stops-" + first)
        compose.onNodeWithTag("collection-day-" + first).assertIsSelected()
        val agenda = compose.onNodeWithTag("service-list")
        agenda.performScrollToNode(hasTestTag("collection-day-" + second))
        compose.onNodeWithTag("collection-day-" + second).performClick().assertIsSelected()
        compose.onNodeWithTag("agenda-stops-" + second).assertIsDisplayed()
        device.executeShellCommand("wm size 900x1700")
        awaitTag("navigation-rail", present = false)
        awaitTag("agenda-detail-list", present = false)
        awaitTag("agenda-stops-" + second)
        compose.onNodeWithTag("agenda-stops-" + second).assertIsDisplayed()
        device.executeShellCommand("wm size 1600x1900")
        awaitTag("agenda-detail-list")
        awaitTag("agenda-stops-" + second)
        activity.recreate()
        awaitTag("agenda-stops-" + second)
        compose.onNodeWithTag("agenda-stops-" + second).assertIsDisplayed()
    }

    @Test fun guideKeepsSearchAndSelectionThroughResizing() = withTablet { device, activity ->
        compose.onNodeWithTag("tab-sorting").performClick()
        awaitTag("guide-type-title")
        // The types pane can appear before the offline edition populates search.
        awaitTag("sorting-search")
        val result = "sorting-result-bamboo-shoot-husk"
        compose.onNodeWithTag("sorting-search").performTextReplacement("筍殼")
        compose.onNodeWithTag("sorting-search").performImeAction()
        awaitTag(result)
        compose.onNodeWithTag(result).performClick().assertIsSelected()
        compose.waitUntil(12_000) { compose.onAllNodes(hasText("Food scraps") and
            hasAnyAncestor(hasTestTag("sorting-detail-list"))).fetchSemanticsNodes().isNotEmpty() }
        device.executeShellCommand("wm size 900x1700")
        awaitTag("sorting-list", present = false)
        awaitTag("guide-close-item")
        compose.waitUntil(12_000) { compose.onNodeWithText("Bamboo shoot husk").isDisplayed() }
        activity.recreate()
        awaitTag("guide-close-item")
        device.executeShellCommand("wm size 1600x1900")
        awaitTag(result)
        compose.onNodeWithTag(result).assertIsSelected()
        compose.onNodeWithTag("sorting-search").assertTextContains("筍殼")
        compose.onNodeWithTag("guide-close-item").performClick()
        awaitTag("guide-type-title")
        compose.onNodeWithTag("sorting-search").assertTextContains("筍殼")
    }

    @Test fun placesRetainsQueryMaterialAndStopAcrossFolding() {
        val app = InstrumentationRegistry.getInstrumentation().targetContext
        val storage = File(app.noBackupFilesDir, "editions")
        val markers = listOf("active.json", "region-taipei.json")
            .map { File(storage, it) }.associateWith { file -> file.takeIf(File::isFile)?.readBytes() }
        val sortPack = sorting(app)
        val region = """
            {"id":"taipei","snapshots":{"schedule":{"catalog":"https://example.invalid/timetable","publisher":"Fixture","records":[
              {"id":"sample-stop","addr":"Fixture Lane 81","time":"23:59","days":{"garbage":[1,2,3,4,5,6,7]}}
            ]}}}
        """.trimIndent().encodeToByteArray()
        try {
            fixtureRelease(storage, "folding-test", sortPack, region).use { release ->
                release.installPack("sorting", sortPack)
                release.installPack("region-taipei", region)
                release.activateForRegion("taipei").close()
            }
            withTablet { device, activity ->
                compose.onNodeWithTag("tab-places").performClick()
                awaitTag("place-tools-list")
                compose.onNodeWithText("Collection stream · All").performClick()
                compose.onNode(hasText("General waste") and hasAnyAncestor(isPopup())).performClick()
                compose.onNodeWithTag("places-search").performTextReplacement("Fixture")
                compose.onNodeWithTag("places-search").performImeAction()
                val result = "place-result-sample-stop"
                awaitTag(result)
                compose.onNodeWithTag(result).performClick()
                awaitTag("place-close-detail")
                awaitTag(result)
                compose.onNodeWithTag(result).assertIsSelected()
                device.executeShellCommand("wm size 900x1700")
                awaitTag("navigation-rail", present = false)
                awaitTag("service-list", present = false)
                compose.onNodeWithTag("tab-places").assertIsSelected()
                compose.waitUntil(12_000) { compose.onNodeWithText("Fixture Lane 81").isDisplayed() }
                device.executeShellCommand("wm size 1600x2100")
                awaitTag("place-close-detail")
                awaitTag(result)
                compose.onNodeWithTag(result).assertIsSelected()
                compose.onNodeWithTag("places-search").assertTextContains("Fixture")
                device.executeShellCommand("wm size 2400x1600")
                awaitTag("navigation-rail")
                activity.recreate()
                awaitTag(result)
                compose.onNodeWithTag(result).assertIsSelected()
                compose.onNodeWithTag("place-close-detail").performClick()
                awaitTag("place-tools-list")
                compose.onNodeWithText("Collection stream · General waste").assertIsDisplayed()
                compose.onNodeWithTag("places-search").assertTextContains("Fixture")
            }
        } finally {
            for ((file, bytes) in markers) {
                if (bytes == null) file.delete() else file.writeBytes(bytes)
            }
        }
    }
}
