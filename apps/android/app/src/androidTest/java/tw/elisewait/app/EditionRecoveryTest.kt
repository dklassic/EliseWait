package tw.elisewait.app

import android.Manifest
import android.app.Activity
import android.app.Instrumentation
import android.content.Context
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.os.Build
import android.os.StatFs
import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import android.util.Log
import android.view.View
import androidx.compose.ui.node.RootForTest
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getAllSemanticsNodes
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.click
import androidx.compose.ui.test.ComposeTimeoutException
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.performTouchInput
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry
import androidx.test.runner.lifecycle.Stage
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiScrollable
import androidx.test.uiautomator.UiSelector
import androidx.test.uiautomator.Condition
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.Until
import androidx.core.net.toUri
import androidx.core.view.allViews
import org.maplibre.android.geometry.LatLng
import org.maplibre.android.maps.MapLibreMap
import org.maplibre.android.maps.MapView
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import tw.elisewait.core.EditionException
import tw.elisewait.core.DestinationKind
import tw.elisewait.core.PublicDestination
import tw.elisewait.core.Release
import tw.elisewait.core.readDestination
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import java.io.File
import java.io.FileOutputStream
import java.nio.file.Files
import java.security.MessageDigest
import java.util.regex.Pattern

private fun capturePublicShare(instrumentation: Instrumentation, share: () -> Unit): PublicDestination {
    var target: Intent? = null
    val monitor = object : Instrumentation.ActivityMonitor() {
        override fun onStartActivity(intent: Intent): Instrumentation.ActivityResult? {
            if (intent.action != Intent.ACTION_CHOOSER) return null
            target = if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
                else {
                    @Suppress("DEPRECATION")
                    intent.getParcelableExtra(Intent.EXTRA_INTENT)
                }
            return Instrumentation.ActivityResult(Activity.RESULT_CANCELED, null)
        }
    }
    instrumentation.addMonitor(monitor)
    try {
        share()
        instrumentation.waitForIdleSync()
        val outgoing = checkNotNull(target)
        assertEquals(Intent.ACTION_SEND, outgoing.action)
        assertEquals("text/plain", outgoing.type)
        return checkNotNull(readDestination(checkNotNull(outgoing.getStringExtra(Intent.EXTRA_TEXT))))
    } finally {
        instrumentation.removeMonitor(monitor)
    }
}

internal fun sorting(app: Context): ByteArray {
    val assets = app.assets
    fun data(path: String) = assets.open("sorting/$path").bufferedReader().use { JSONObject(it.readText()) }
    val overlays = JSONArray(assets.list("sorting/catalogs").orEmpty().sorted().map { data("catalogs/$it") })
    return JSONObject().put("search", data("search.json")).put("guide", data("guide.json"))
        .put("catalogs", overlays).toString().encodeToByteArray()
}

private data class FixtureEdition(val id: String, val manifest: ByteArray, val assets: Map<String, ByteArray>) {
    val url: String get() = "$id/manifest.json"
    fun reference() = JSONObject().put("id", id).put("url", url)
}

private fun fixtureEdition(revision: String, sorting: ByteArray, region: ByteArray, major: Int = 1,
    dependent: Boolean = false, shapes: Map<String, ByteArray> = emptyMap()): FixtureEdition {
    fun sha(bytes: ByteArray): String = MessageDigest.getInstance("SHA-256").digest(bytes)
        .joinToString("") { "%02x".format(it.toInt() and 255) }
    fun descriptor(bytes: ByteArray, vararg dependencies: String): JSONObject {
        val hash = sha(bytes)
        return JSONObject().put("url", "packs/$hash.json").put("bytes", bytes.size)
            .put("sha256", hash).put("dependencies", JSONArray(dependencies.toList()))
    }
    val dependencies = if (dependent) arrayOf("reference", "sorting") else arrayOf("sorting")
    val packs = JSONObject().put("sorting", descriptor(sorting)).put("region-taipei", descriptor(region, *dependencies))
    val assets = mutableMapOf("packs/${sha(sorting)}.json" to sorting, "packs/${sha(region)}.json" to region)
    if (dependent) {
        for ((name, bytes, dependency) in listOf(
            Triple("boundaries", """{"fixture":"boundaries"}""".encodeToByteArray(), "sorting"),
            Triple("reference", """{"fixture":"municipal-reference"}""".encodeToByteArray(), "boundaries"),
        )) {
            val entry = descriptor(bytes, dependency)
            packs.put(name, entry)
            assets[entry.getString("url")] = bytes
        }
    }
    for ((id, bytes) in shapes) {
        val entry = descriptor(bytes, "region-taipei")
        packs.put(id, entry)
        assets[entry.getString("url")] = bytes
    }
    val manifest = JSONObject().put("schema", JSONObject().put("major", major).put("minor", 0))
        .put("source_revision", revision).put("packs", packs)
        .put("reader_capabilities", JSONArray(listOf("sorting-v1", "regions-v1")))
    val id = sha(manifest.toString().encodeToByteArray())
    return FixtureEdition(id, manifest.put("id", id).toString().encodeToByteArray(), assets)
}

internal fun fixtureRelease(storage: File, revision: String, sorting: ByteArray, region: ByteArray, major: Int = 1): Release {
    val edition = fixtureEdition(revision, sorting, region, major)
    return Release.inspect(storage.path, edition.id, edition.manifest)
}

private fun exhaustTestVolume(store: File): File {
    val capacity = StatFs(store.path).totalBytes
    require(capacity in 1..(32L * 1024 * 1024)) { "Use a dedicated fixture volume of at most 32 MiB" }
    val reserve = File(store, "space-reserve")
    val page = ByteArray(4096)
    FileOutputStream(reserve).use { output ->
        repeat((capacity / page.size).toInt() + 1) {
            try {
                check(Os.write(output.fd, page, 0, page.size) > 0)
            } catch (failure: ErrnoException) {
                if (failure.errno != OsConstants.ENOSPC) throw failure
                return reserve
            }
        }
    }
    error("The fixture volume did not return ENOSPC")
}

@RunWith(AndroidJUnit4::class)
class EditionRecoveryTest {
    @Test
    fun updateRegionAndRecoverOffline() {
        val app = InstrumentationRegistry.getInstrumentation().targetContext
        val sorting = sorting(app)
        fun row(time: String) = """
            {"id":"taipei","snapshots":{"schedule":{"catalog":"https://example.invalid",
            "publisher":"Fixture","records":[{"id":"address-only","addr":"上班路一號","time":"$time","service_days":[5]}]}}}
        """.trimIndent().encodeToByteArray()
        val storage = Files.createTempDirectory(app.cacheDir.toPath(), "edition-test-").toFile()
        fun edition(revision: String, region: ByteArray, major: Int = 1) = fixtureRelease(storage, revision, sorting, region, major)
        try {
            val old = edition("old", row("19:30")).use { release ->
                release.installPack("sorting", sorting)
                release.installPack("region-taipei", row("19:30"))
                release.activateForRegion("taipei").close()
                release.id()
            }
            assertThrows(EditionException.IncompatibleData::class.java) { edition("update", row("20:00"), 2) }
            val update = edition("update", row("20:00")).use { candidate ->
                assertThrows(EditionException.DamagedPack::class.java) { candidate.installPack("region-taipei", row("19:30")) }
                Release.active(storage.path).use { assertEquals(old, it.id()) }
                candidate.region("taipei").use {
                    assertEquals("19:30", it.place("schedule", "address-only")?.time)
                    assertNull(it.place("schedule", "address-only")?.point)
                }
                candidate.installPack("region-taipei", row("20:00"))
                candidate.activateForRegion("taipei").close()
                candidate.id()
            }
            Release.active(storage.path).use { reopened ->
                assertEquals(update, reopened.id())
                reopened.region("taipei").use { assertEquals("20:00", it.place("schedule", "address-only")?.time) }
            }
        } finally { storage.deleteRecursively() }
    }

    @Test
    fun editionDownloadFallsBackFromDamagedDataAndStopsOnCancellationOrStorageFailure() = runBlocking {
        val app = InstrumentationRegistry.getInstrumentation().targetContext
        val limited = InstrumentationRegistry.getArguments().getString("eliseUseLimitedStorageVolume") == "true"
        val parent = if (limited) File(app.cacheDir, "elise-limited-volume") else app.cacheDir
        if (limited) require(StatFs(parent.path).totalBytes in 1..(32L * 1024 * 1024))
        val sorting = sorting(app)
        fun row(time: String) = """
            {"id":"taipei","snapshots":{"schedule":{"catalog":"https://example.invalid",
            "publisher":"Fixture","records":[{"id":"address-only","addr":"測試站點","time":"$time","service_days":[5]}]}}}
        """.trimIndent().encodeToByteArray()
        val previous = fixtureEdition("old", sorting, row("19:30"))
        val next = fixtureEdition("next", sorting, row("20:00"))
        val future = fixtureEdition("future", sorting, row("20:30"), major = 2)
        fun pointer(vararg candidates: FixtureEdition) = JSONObject()
            .put("schema", JSONObject().put("major", 1).put("minor", 0))
            .put("editions", JSONArray(candidates.map { edition ->
                edition.reference().apply { if (edition.id == previous.id) put("retained", true) }
            })).toString().encodeToByteArray()
        val assets = (previous.assets + next.assets + future.assets + mapOf(
            "current.json" to pointer(future, next, previous),
            previous.url to previous.manifest, next.url to next.manifest, future.url to future.manifest,
        )).toMutableMap()
        val nextPack = next.assets.entries.first { it.key !in previous.assets }.key
        val futurePack = future.assets.keys.single { it !in previous.assets }
        val store = Files.createTempDirectory(parent.toPath(), "edition-transport-test-").toFile()
        try {
            var interrupt = false
            val requested = mutableSetOf<String>()
            val client = EditionClient(store) { key, limit ->
                requested += key
                if (interrupt && key == nextPack) throw CancellationException("interrupted fixture")
                (assets[key] ?: throw EditionException.MissingData()).also { require(it.size <= limit) }
            }
            suspend fun update(expected: FixtureEdition) {
                val (release, edition) = client.update("taipei")
                release.use { assertEquals(expected.id, it.id()) }
                edition.close()
            }
            assets[next.url] = next.manifest.decodeToString().replace("next", "fake").encodeToByteArray()
            update(previous)
            assets[next.url] = next.manifest
            assets[nextPack] = row("20:01")
            update(previous)
            assets[nextPack] = row("20:00")
            interrupt = true
            try {
                update(next)
                fail("The interrupted candidate must not activate")
            } catch (_: CancellationException) {
                client.active().use { assertEquals(previous.id, it.id()) }
            }
            interrupt = false

            val activeBefore = File(store, "active.json").readBytes()
            suspend fun verifyStorageFailure() {
                requested.clear()
                try {
                    update(next)
                    fail("A candidate with a storage failure must not activate")
                } catch (_: EditionException.StorageUnavailable) {
                    assertFalse(previous.url in requested)
                    assertArrayEquals(activeBefore, File(store, "active.json").readBytes())
                    client.active().use { active ->
                        assertEquals(previous.id, active.id())
                        active.region("taipei").use { directory ->
                            assertEquals("19:30", directory.place("schedule", "address-only")?.time)
                        }
                    }
                }
            }

            if (limited) {
                val packs = File(store, "packs")
                fun filenames(): Set<String> = packs.list()!!.toSet()
                suspend fun verifyFullUpdate(phase: String, expected: Set<String>) {
                    val reserve = exhaustTestVolume(store)
                    try {
                        verifyStorageFailure()
                        assertEquals(expected, filenames())
                        Log.i("EliseEditionFixture", "$phase returned StorageUnavailable after ENOSPC. Retained 19:30.")
                    } finally {
                        assertTrue(reserve.delete())
                    }
                }
                val installed = filenames()
                verifyFullUpdate("Pack write", installed)
                fixtureRelease(store, "next", sorting, row("20:00")).use { candidate ->
                    candidate.installPack("region-taipei", row("20:00"))
                }
                val staged = filenames()
                assertEquals(installed.size + 1, staged.size)
                verifyFullUpdate("Edition activation", staged)
            } else {
                val blockedPack = File(store, nextPack.removeSuffix(".json"))
                assertTrue(blockedPack.mkdir())
                verifyStorageFailure()
                assertTrue(blockedPack.delete())
            }

            update(next)
            client.active().use { active ->
                assertEquals(next.id, active.id())
                active.region("taipei").use { directory ->
                    assertEquals("20:00", directory.place("schedule", "address-only")?.time)
                }
            }
            assertTrue(future.url in requested)
            assertFalse(futurePack in requested)
            assets["current.json"] = pointer(previous, future, next)
            update(previous)
            client.active().use { active ->
                active.region("taipei").use { directory ->
                    assertEquals("19:30", directory.place("schedule", "address-only")?.time)
                }
            }
            if (limited) Log.i("EliseEditionFixture", "Retry adopted 20:00 after releasing space.")

            val graph = fixtureEdition("dependent", sorting, row("20:15"), dependent = true)
            val descriptors = JSONObject(graph.manifest.decodeToString()).getJSONObject("packs")
            fun path(name: String) = descriptors.getJSONObject(name).getString("url")
            val leafPath = path("boundaries")
            val regionPath = path("region-taipei")
            val boundaries = graph.assets.getValue(leafPath)
            val damaged = ByteArray(boundaries.size) { 32 }
            assets.putAll(graph.assets)
            assets[graph.url] = graph.manifest
            assets["current.json"] = pointer(graph, previous)
            assets[leafPath] = damaged
            requested.clear()
            update(previous)
            assertFalse(path("reference") in requested)
            assertFalse(regionPath in requested)

            assets[leafPath] = boundaries
            update(graph)
            client.active().use { active ->
                active.region("taipei").use { directory ->
                    assertEquals("20:15", directory.place("schedule", "address-only")?.time)
                }
            }
            File(store, leafPath.removeSuffix(".json")).writeBytes(damaged)
            requested.clear()
            update(graph)
            assertTrue(leafPath in requested)
            assertFalse(regionPath in requested)
        } finally {
            store.deleteRecursively()
        }
    }

    @Test
    fun coldEnglishItemLinkOpensNativeCard() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val app = instrumentation.targetContext
        val link = "https://elise-wait.chosenconcept.workers.dev/open/taipei/item/bamboo-shoot-husk?date=2026-12-04&lang=en"
        app.startActivity(Intent(Intent.ACTION_VIEW, link.toUri(), app, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK))
        val device = UiDevice.getInstance(instrumentation)
        fun click(label: String) {
            repeat(4) {
                val node = device.wait(Until.findObject(By.text(label)), 5000)
                if (node != null) try {
                    node.click()
                    return
                } catch (_: androidx.test.uiautomator.StaleObjectException) { }
            }
            throw AssertionError("Could not click $label")
        }
        assertTrue(device.wait(Until.hasObject(By.text("Bamboo shoot husk")), 15000))
        assertTrue(device.wait(Until.hasObject(By.text("Food scraps")), 5000))
        assertTrue(device.hasObject(By.text("Guidance date · 2026-12-04")))
        val shared = capturePublicShare(instrumentation) { click("Share sorting guidance") }
        assertEquals(PublicDestination("taipei", DestinationKind.ITEM, "bamboo-shoot-husk", "2026-12-04", null, "en", null), shared)
        val queryField = By.clazz("android.widget.EditText")
        if (!device.hasObject(queryField)) click("Back to search")
        val entry = device.wait(Until.findObject(queryField), 5000)
        assertNotNull(entry)
        entry.text = "筍殼"
        click("Bamboo shoot husk")
        assertTrue(device.wait(Until.hasObject(By.text("Food scraps")), 5000))
        assertFalse(device.hasObject(By.text("Guidance date · 2026-12-04")))
        click("Municipality · Taipei City")
        click("New Taipei City")
        assertTrue(device.wait(Until.hasObject(By.text("General waste")), 5000))
    }

    @Test
    fun addressOnlyFavoriteSurvivesWarmLinkRecreationAndRetirement() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val app = instrumentation.targetContext
        val device = UiDevice.getInstance(instrumentation)
        val storage = File(app.noBackupFilesDir, "editions")
        val pointer = File(storage, "active.json")
        val previous = pointer.takeIf(File::isFile)?.readBytes()
        val marker = File(storage, "region-taipei.json")
        val previousRegion = marker.takeIf(File::isFile)?.readBytes()
        val preferences = app.getSharedPreferences("sorting", Context.MODE_PRIVATE)
        val settings = preferences.all.toMap()
        val sorting = sorting(app)
        val region = """
            {"id":"taipei","snapshots":{"schedule":{"catalog":"https://example.invalid",
            "publisher":"Fixture","records":[
                {"id":"warm-address-only","addr":"Warm link test address","time":"19:30","service_days":[5]},
                {"id":"another-stop","addr":"Another test address","time":"20:00","service_days":[5]}
            ]}}}
        """.trimIndent().encodeToByteArray()
        val pickupFriday = java.time.LocalDate.now(java.time.ZoneId.of("Asia/Taipei"))
            .with(java.time.temporal.TemporalAdjusters.next(java.time.DayOfWeek.FRIDAY))
        val href = "https://elise-wait.chosenconcept.workers.dev/open/taipei/stop/warm-address-only?date=$pickupFriday&lang=en"
        fun link() = Intent(Intent.ACTION_VIEW, href.toUri(), app, MainActivity::class.java)
        fun has(text: String) = device.wait(Until.hasObject(By.text(text)), 10000)
        fun click(text: String) {
            repeat(4) {
                val node = device.wait(Until.findObject(By.text(text)), 5000)
                if (node != null) try {
                    node.click()
                    return
                } catch (_: androidx.test.uiautomator.StaleObjectException) { }
            }
            throw AssertionError("Could not click $text")
        }
        try {
            fixtureRelease(storage, "warm-link-test", sorting, region).use { release ->
                release.installPack("sorting", sorting)
                release.installPack("region-taipei", region)
                release.activateForRegion("taipei").close()
            }
            ActivityScenario.launch<MainActivity>(link()).use { activity ->
                assertTrue(has("Warm link test address"))
                assertTrue(has("Save stop"))
                click("Back")
                assertTrue(device.wait(Until.gone(By.text("Save stop")), 10000))
                activity.onActivity { it.startActivity(link().addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)) }
                assertTrue(has("Save stop"))
                click("Save stop")
                assertTrue(has("Remove saved stop"))
                activity.recreate()
                assertTrue(has("Warm link test address"))
                assertTrue(has("Remove saved stop"))
                val needsPermission = Build.VERSION.SDK_INT >= 33 &&
                    app.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_DENIED
                if (needsPermission || BuildConfig.FIREBASE_APP_ID.isBlank()) {
                    click("Set pickup reminder")
                    assertTrue(has("Pickup reminders"))
                    val save = UiSelector().text("Save reminder").enabled(true)
                    val form = UiScrollable(UiSelector().scrollable(true)).setAsVerticalList()
                    if (!device.wait(Until.hasObject(By.text("Save reminder").enabled(true)), 2_000)) {
                        assertTrue("The verified future pickup enables Save reminder", form.scrollIntoView(save))
                    }
                    click("Save reminder")
                    if (needsPermission) {
                        val deny = device.wait(Until.findObject(By.res(Pattern.compile(".+:id/permission_deny.*button"))), 2_000)
                            ?: device.findObject(By.text(Pattern.compile("(?i)(don.t allow|deny|keep blocking|不允許|拒絕)")))
                        if (deny != null) deny.click()
                        else if (device.currentPackageName?.endsWith("permissioncontroller") == true) device.pressBack()
                        assertTrue(has("Allow notifications in system settings."))
                    } else {
                        assertTrue(has("Push is unavailable on this deployment."))
                    }
                    assertFalse(device.hasObject(By.text("Unable to sync reminders.")))
                }
            }
            val manifest = JSONObject(region.decodeToString())
            manifest.getJSONObject("snapshots").getJSONObject("schedule").getJSONArray("records").remove(0)
            val withoutStop = manifest.toString().encodeToByteArray()
            // Data can change without a new source revision.
            fixtureRelease(storage, "warm-link-test", sorting, withoutStop).use { release ->
                release.installPack("sorting", sorting)
                release.installPack("region-taipei", withoutStop)
                release.activateForRegion("taipei").close()
            }
            ActivityScenario.launch<MainActivity>(link()).use {
                assertTrue(has("This stop is no longer listed in the current timetable."))
                assertTrue(has("Warm link test address"))
                assertFalse(device.hasObject(By.text("Set pickup reminder")))
                click("Remove saved stop")
                assertTrue(device.wait(Until.gone(By.text("Remove saved stop")), 10000))
                assertFalse(preferences.getStringSet("saved-stops", emptySet()).orEmpty().contains("taipei:warm-address-only"))
            }
        } finally {
            if (previous == null) pointer.delete() else pointer.writeBytes(previous)
            if (previousRegion == null) marker.delete() else marker.writeBytes(previousRegion)
            val editor = preferences.edit()
            for (key in listOf("municipality", "district", "village", "language", "saved-stop-names")) {
                val value = settings[key] as? String
                if (value == null) editor.remove(key) else editor.putString(key, value)
            }
            @Suppress("UNCHECKED_CAST")
            val saved = settings["saved-stops"] as? Set<String>
            if (saved == null) editor.remove("saved-stops") else editor.putStringSet("saved-stops", saved)
            editor.commit()
        }
    }

}

@RunWith(AndroidJUnit4::class)
class PlacesAccessibilityTest {
    @get:Rule val compose = createEmptyComposeRule()

    @Test
    fun missingDirectoryOffersOfficialSource() {
        val app = InstrumentationRegistry.getInstrumentation().targetContext
        val storage = File(app.noBackupFilesDir, "editions")
        val markers = listOf("active.json", "region-taipei.json")
            .map { File(storage, it) }.associateWith { file -> file.takeIf(File::isFile)?.readBytes() }
        val preferences = app.getSharedPreferences("sorting", Context.MODE_PRIVATE)
        val saved = listOf("language", "municipality", "district", "village")
            .associateWith { preferences.getString(it, null) }
        val sorting = sorting(app)
        val region = """
            {"id":"taipei","snapshots":{"schedule":{"catalog":"https://example.invalid","publisher":"Fixture","records":[
                {"id":"fallback-stop","route_id":"fixture-route","addr":"Cached stop","time":"19:30","service_days":[5]}
            ]}}}
        """.trimIndent().encodeToByteArray()
        try {
            fixtureRelease(storage, "places-fallback-test", sorting, region).use { release ->
                release.installPack("sorting", sorting)
                release.installPack("region-taipei", region)
                release.activateForRegion("taipei").close()
            }
            for (language in listOf("en", "zh-Hant-TW")) {
                fun t(en: String, zh: String) = if (language == "en") en else zh
                val href = "https://elise-wait.chosenconcept.workers.dev/open/taipei/route/fixture-route?date=2026-12-04&lang=$language"
                val intent = Intent(Intent.ACTION_VIEW, href.toUri(), app, MainActivity::class.java)
                ActivityScenario.launch<MainActivity>(intent).use {
                    val list = compose.onNodeWithTag("service-list")
                    fun chooseType(type: String) {
                        val tag = "place-type-" + type
                        list.performScrollToNode(hasTestTag(tag))
                        compose.onNodeWithTag(tag).performClick()
                    }
                    compose.waitUntil(15_000) {
                        compose.onAllNodes(hasTestTag("place-type-schedule")).fetchSemanticsNodes().isNotEmpty()
                    }
                    chooseType("bins")
                    val waste = t("Local waste service", "當地清運服務")
                    list.performScrollToNode(hasText(waste))
                    compose.onNodeWithText(waste).assertHasClickAction()
                    compose.onNodeWithText(t("Local bin inventory unverified.", "當地垃圾桶清冊待確認。")).assertIsDisplayed()
                    chooseType("clothing_bins")
                    val recycling = t("Local clothing recycling information", "地方政府舊衣回收資訊")
                    list.performScrollToNode(hasText(recycling))
                    compose.onNodeWithText(recycling).assertHasClickAction()
                    compose.onNodeWithText(t("Show map", "顯示地圖")).assertDoesNotExist()
                    chooseType("schedule")
                    compose.waitUntil(10_000) {
                        runCatching { list.performScrollToNode(hasTestTag("place-result-fallback-stop")) }.isSuccess
                    }
                    compose.onNodeWithTag("place-result-fallback-stop").assertHasClickAction()
                }
                val facility = "https://elise-wait.chosenconcept.workers.dev/open/taipei/facility/unlisted-facility?lang=$language"
                val link = Intent(Intent.ACTION_VIEW, facility.toUri(), app, MainActivity::class.java)
                ActivityScenario.launch<MainActivity>(link).use {
                    val message = t("The timed drop-off directory is unavailable here.", "尚未收錄此地區的定點收運資料。")
                    compose.waitUntil(15_000) {
                        compose.onAllNodesWithText(message).fetchSemanticsNodes().isNotEmpty()
                    }
                    val source = t("Local waste service", "當地清運服務")
                    compose.onNodeWithTag("place-detail-list").performScrollToNode(hasText(source))
                    compose.onNodeWithText(source).assertHasClickAction()
                }
            }
        } finally {
            for ((file, bytes) in markers) {
                if (bytes == null) file.delete() else file.writeBytes(bytes)
            }
            val editor = preferences.edit()
            for ((key, value) in saved) editor.putString(key, value)
            editor.commit()
        }
    }

    @Test
    fun returningFromTrackingKeepsTheFeaturedStopAndItsDistance() {
        val app = InstrumentationRegistry.getInstrumentation().targetContext
        val storage = File(app.noBackupFilesDir, "editions")
        val markers = listOf("active.json", "region-taipei.json")
            .map { File(storage, it) }.associateWith { file -> file.takeIf(File::isFile)?.readBytes() }
        val prefs = app.getSharedPreferences("sorting", Context.MODE_PRIVATE)
        val setup = mapOf("language" to "en", "municipality" to "taipei", "district" to "信義區",
            "district-taipei" to "信義區", "home-lat" to "25.033964", "home-lon" to "121.564472",
            "home-municipality" to "taipei")
        val original = setup.keys.associateWith { prefs.getString(it, null) }
        val sortPack = sorting(app)
        val region = """
            {"id":"taipei","snapshots":{"schedule":{"catalog":"https://example.invalid/timetable","publisher":"Fixture","records":[
              {"id":"only-stop","addr":"Fixture Lane 81","time":"23:59","district":"信義區",
               "lat":25.03616,"lon":121.564472,"days":{"garbage":[1,2,3,4,5,6,7]}}
            ]}}}
        """.trimIndent().encodeToByteArray()
        try {
            fixtureRelease(storage, "tracking-distance-test", sortPack, region).use { release ->
                release.installPack("sorting", sortPack)
                release.installPack("region-taipei", region)
                release.activateForRegion("taipei").close()
            }
            prefs.edit().also { edit -> setup.forEach { (key, value) -> edit.putString(key, value) } }.commit()
            ActivityScenario.launch(MainActivity::class.java).use {
                val list = compose.onNodeWithTag("service-list")
                fun awaitFeatured() {
                    compose.waitUntil(12_000) {
                        compose.onAllNodesWithText("Fixture Lane 81").fetchSemanticsNodes().isNotEmpty()
                    }
                    compose.onNodeWithText("Taipei City · Xinyi District").assertIsDisplayed()
                }
                awaitFeatured()
                list.performScrollToNode(hasText("Track this pickup"))
                compose.onNodeWithText("Track this pickup").performClick()
                compose.waitUntil(10_000) {
                    compose.onAllNodes(hasText("Fixture Lane 81") and hasAnyAncestor(hasTestTag("place-detail-list")))
                        .fetchSemanticsNodes().isNotEmpty()
                }
                compose.onNodeWithTag("tab-home").performClick()
                awaitFeatured()
                assertEquals(setup, setup.keys.associateWith { prefs.getString(it, null) })
                list.performScrollToNode(hasTestTag("home-visits"))
                compose.onNodeWithTag("home-visits").assertTextEquals("Today’s pickups within 400 m").performClick()
                compose.onNodeWithText("Distance from home · 400 m").assertExists()
                compose.onNodeWithText("Pickup shown on Home").assertExists()
                list.performScrollToNode(hasText("Fixture Lane 81"))
                compose.onNodeWithText("Fixture Lane 81").assertIsDisplayed()
            }
        } finally {
            prefs.edit().also { edit -> original.forEach { (key, value) -> edit.putString(key, value) } }.commit()
            for ((file, bytes) in markers) {
                if (bytes == null) file.delete() else file.writeBytes(bytes)
            }
        }
    }

    @Test
    fun datedItemFiltersAndAllDatesSurviveNavigation() {
        val app = InstrumentationRegistry.getInstrumentation().targetContext
        val storage = File(app.noBackupFilesDir, "editions")
        val markers = listOf("active.json", "region-taipei.json")
            .map { File(storage, it) }.associateWith { file -> file.takeIf(File::isFile)?.readBytes() }
        val sortPack = sorting(app)
        val region = """
            {"id":"taipei","snapshots":{"schedule":{"catalog":"https://example.invalid/timetable","publisher":"Fixture","records":[
              {"id":"test-id","addr":"Fixture Lane 81","time":"23:59","days":{"garbage":[1,2,3,4,5,6,7],"recycling":[1,5]}}
            ]}}}
        """.trimIndent().encodeToByteArray()
        try {
            fixtureRelease(storage, "places-filter-test", sortPack, region).use { release ->
                release.installPack("sorting", sortPack)
                release.installPack("region-taipei", region)
                release.activateForRegion("taipei").close()
            }
            val href = "https://elise-wait.chosenconcept.workers.dev/open/taipei/item/newspaper?date=2026-12-15&lang=en"
            val intent = Intent(Intent.ACTION_VIEW, href.toUri(), app, MainActivity::class.java)
            ActivityScenario.launch<MainActivity>(intent).use { activity ->
                compose.waitUntil(15_000) { compose.onAllNodes(hasTestTag("item-next-pickup")).fetchSemanticsNodes().isNotEmpty() }
                compose.onNodeWithTag("item-next-pickup").assertTextEquals("See pickups for Fri, Dec 18").performClick()
                val list = compose.onNodeWithTag("service-list")
                compose.waitUntil(12_000) { compose.onAllNodes(hasTestTag("clear-item")).fetchSemanticsNodes().isNotEmpty() }
                compose.onNodeWithTag("places-date").assertTextEquals("Selected day · 2026-12-18")
                list.performScrollToNode(hasTestTag("places-filters"))
                compose.onNodeWithTag("places-filters").performClick()
                val label = "Collection stream · Recycling"
                list.performScrollToNode(hasText(label))
                compose.onNodeWithText(label).performClick()
                compose.onNodeWithText("General waste").performClick()
                list.performScrollToNode(hasTestTag("places-date"))
                compose.onNodeWithTag("clear-item").assertDoesNotExist()
                compose.onNodeWithText("Today").performClick()
                compose.onNodeWithText("All dates").performClick()
                val result = "place-result-test-id"
                compose.waitUntil(10_000) {
                    runCatching { list.performScrollToNode(hasTestTag(result)) }.isSuccess
                }
                compose.onNodeWithTag(result).performClick()
                val today = java.time.LocalDate.now(java.time.ZoneId.of("Asia/Taipei"))
                compose.waitUntil(10_000) {
                    compose.onAllNodesWithText("Collection date · $today").fetchSemanticsNodes().isNotEmpty()
                }
                compose.onNode(hasText("23:59") and hasAnyAncestor(hasTestTag("place-detail-list"))).assertIsDisplayed()
                activity.onActivity { it.onBackPressedDispatcher.onBackPressed() }
                list.performScrollToNode(hasTestTag("places-date"))
                compose.onNodeWithTag("places-date").assertTextEquals("All dates")
                list.performScrollToNode(hasTestTag("places-saved-only"))
                compose.onNodeWithTag("places-saved-only").performClick().assertIsOn()
                compose.onNodeWithTag("tab-agenda").performClick()
                val link = "agenda-stops-$today"
                compose.waitUntil(10_000) { compose.onAllNodes(hasTestTag(link)).fetchSemanticsNodes().isNotEmpty() }
                compose.onNodeWithTag(link).performClick()
                compose.waitUntil(10_000) { compose.onAllNodes(hasTestTag("places-date")).fetchSemanticsNodes().isNotEmpty() }
                compose.onNodeWithTag("places-date").assertTextEquals("Selected day · $today")
                compose.waitUntil(10_000) {
                    runCatching { list.performScrollToNode(hasTestTag(result)) }.isSuccess
                }
                compose.onNodeWithTag(result).assertIsDisplayed()
            }
        } finally {
            for ((file, bytes) in markers) {
                if (bytes == null) file.delete() else file.writeBytes(bytes)
            }
        }
    }

    @Test
    fun cachedPlaceCanBeOpenedFromListAfterReturningFromDetail() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val app = instrumentation.targetContext
        val storage = File(app.noBackupFilesDir, "editions")
        val markers = listOf("active.json", "region-taipei.json")
            .map { File(storage, it) }.associateWith { file -> file.takeIf(File::isFile)?.readBytes() }
        val preferences = app.getSharedPreferences("sorting", Context.MODE_PRIVATE)
        val keys = listOf("language", "municipality", "district", "village")
        val previous = keys.associateWith { preferences.getString(it, null) }
        val sorting = sorting(app)
        val extraBins = (1..19).joinToString(",") { index ->
            """{"id":"fixture-extra-bin-$index","kind":"city_bin","addr":"More Bin Fixture Lane $index"}"""
        }
        val geometry = """{"geometry":{"type":"MultiLineString","coordinates":[[[121.564472,25.033964],[121.568,25.034]]]}}"""
            .encodeToByteArray()
        val geometryId = "street-shape-fixture"
        val region = """
            {"id":"taipei","calendar":{"facility_hours":{"source_url":"https://example.invalid/facilities/hours",
                "effective_from":"2026-01-01","rule":[{"operators":["Fixturedepot"],"note":"Fixture hours 06:00–23:00",
                "streams":["garbage"],"period":[{"days":[5],"windows":["06:00–12:00","18:00–23:00"]}]}]}},
            "snapshots":{"schedule":{"catalog":"https://example.invalid","publisher":"Fixture",
                "retrieved_at":"2026-12-04T17:00:00+08:00","street_shapes":[{
                "asset":"$geometryId","route":"fixture-route","stream":"garbage","run":"","weekdays":[1,2,3,4,5,6,7],
                "valid_from":"2026-01-01","valid_through":"2099-12-31","source_url":"https://example.invalid/official-route",
                "license_url":"https://example.invalid/license","attribution":"Official fixture geometry"}],"records":[
                {"id":"accessibility-address","addr":"Fixture Lane 81","time":"19:30","route_id":"fixture-route","service_days":[1,2,3,4,5,6,7]},
                {"id":"accessibility-next","addr":"Fixture Lane 82 opposite","time":"19:35","service_days":[1,2,3,4,5,6,7],
                 "district":"信義區","lat":25.033964,"lon":121.564472,"point_basis":"house_number",
                 "point_source_url":"https://example.invalid/address-source",
                 "house_reference":{"address":"Fixture Lane 82","pickup_side":"opposite"}},
                {"id":"accessibility-end","addr":"Fixture Lane 83","time":"19:40","service_days":[1,2,3,4,5,6,7]}
            ]},
            "facilities":{"catalog":"https://example.invalid/facilities","publisher":"Fixture","records":[
                {"id":"fixture-facility","kind":"timed_facility","addr":"Drop-off Fixture Lane","operator":"Fixture depot","phone":"02-1234-5678",
                 "note":"Fixture hours 06:00–23:00"}
            ]},
            "bins":{"catalog":"https://example.invalid/bins","publisher":"Fixture","records":[
                {"id":"fixture-bin","kind":"city_bin","addr":"Public Bin Fixture Lane","operator":"Fixture cleanup team"},
                $extraBins,
                {"id":"fixture-venue-bin","kind":"venue_bin","addr":"Venue Bin Fixture Lane","operator":"Fixture venue"}
            ]},
            "clothing_bins":{"catalog":"https://example.invalid/clothing","publisher":"Fixture","records":[
                {"id":"fixture-clothing","addr":"Clothing Fixture Lane","permit":"FIX-8"}
            ]}}}
        """.trimIndent().encodeToByteArray()
        val requireSinglePane = InstrumentationRegistry.getArguments().getString("eliseRequireSinglePane") == "true"
        try {
            val cached = fixtureEdition("accessibility-places-test", sorting, region, shapes = mapOf(geometryId to geometry))
            Release.inspect(storage.path, cached.id, cached.manifest).use { release ->
                release.installPack("sorting", sorting)
                release.installPack("region-taipei", region)
                release.installPack(geometryId, geometry)
                release.activateForRegion("taipei").close()
            }
            val pendingRegion = region.decodeToString().replace("2026-12-04T17:00:00+08:00", "2026-12-05T17:00:00+08:00")
                .encodeToByteArray()
            fixtureRelease(storage, "accessibility-new-edition", sorting, pendingRegion).use { release ->
                release.installPack("sorting", sorting)
                release.activate().close()
            }
            for ((language, labels) in listOf(
                "en" to listOf("Save stop", "Timetable retrieved", "Using the previously downloaded municipality"),
                "zh-Hant-TW" to listOf("收藏站點", "班表擷取時間", "此縣市使用先前下載的版本"),
            )) {
                val (save, retrievedLabel, fallbackLabel) = labels
                val href = "https://elise-wait.chosenconcept.workers.dev/open/taipei/stop/accessibility-address?date=2026-12-04&lang=$language"
                val intent = Intent(Intent.ACTION_VIEW, href.toUri(), app, MainActivity::class.java)
                ActivityScenario.launch<MainActivity>(intent).use { activity ->
                    val title = "Fixture Lane 81"
                    compose.waitUntil(15_000) { compose.onAllNodesWithText(title).fetchSemanticsNodes().isNotEmpty() }
                    if (requireSinglePane) compose.onNodeWithTag("place-type-schedule").assertDoesNotExist()
                    activity.onActivity { it.onBackPressedDispatcher.onBackPressed() }
                    val list = compose.onNodeWithTag("service-list")
                    val timestamp = "$retrievedLabel · 2026-12-04T17:00:00+08:00"
                    list.performScrollToNode(hasText(timestamp))
                    compose.onNodeWithText(timestamp).assertIsDisplayed()
                    compose.onNodeWithText(fallbackLabel).assertIsDisplayed()
                    fun t(en: String, zh: String) = if (language == "en") en else zh
                    val detail = hasTestTag("place-detail-list")
                    val reference = "place-result-accessibility-next"
                    list.performScrollToNode(hasTestTag(reference))
                    compose.onNodeWithTag(reference).performClick()
                    val note = t("The pin marks the reference house at Fixture Lane 82. The pickup is across the street from it.",
                        "圖釘標示參考門牌「Fixture Lane 82」，收運點在該門牌正對面。")
                    compose.onNode(detail).performScrollToNode(hasText(note))
                    compose.onNodeWithText(note).assertIsDisplayed()
                    for (label in listOf(t("Walking directions to the printed location", "依班表地點查詢步行路線"),
                        t("Address source", "門牌資料"))) {
                        compose.onNode(detail).performScrollToNode(hasText(label))
                        compose.onNodeWithText(label).assertHasClickAction()
                    }
                    activity.onActivity { it.onBackPressedDispatcher.onBackPressed() }

                    list.performScrollToNode(hasTestTag("place-type-schedule"))
                    val result = "place-result-accessibility-address"
                    list.performScrollToNode(hasTestTag(result))
                    compose.onNodeWithTag(result).assertHasClickAction().performClick()
                    compose.onNode(hasText("19:30") and hasAnyAncestor(detail)).assertIsDisplayed()
                    compose.onNode(detail).performScrollToNode(hasText(save))
                    compose.onNodeWithText(save).assertHasClickAction()
                    val route = t("Show this route", "查看整條路線")
                    compose.onNode(detail).performScrollToNode(hasText(route))
                    compose.onNodeWithText(route).performClick()
                    list.performScrollToNode(hasText(t("Clear route filter", "清除路線篩選")))
                    val filters = "places-filters"
                    list.performScrollToNode(hasTestTag(filters))
                    compose.onNodeWithTag(filters).performClick()
                    if (!requireSinglePane) {
                        val stream = t("Collection stream · All", "收運種類 · 全部")
                        list.performScrollToNode(hasText(stream))
                        compose.onNodeWithText(stream).performClick()
                        compose.onNodeWithText(t("General waste", "一般垃圾")).performClick()
                        val shareRoute = t("Share route", "分享路線")
                        list.performScrollToNode(hasText(shareRoute))
                        val shared = capturePublicShare(instrumentation) { compose.onNodeWithText(shareRoute).performClick() }
                        assertEquals(PublicDestination("taipei", DestinationKind.ROUTE, "fixture-route",
                            "2026-12-04", "garbage", language, null), shared)
                        val showMap = t("Show map", "顯示地圖")
                        list.performScrollToNode(hasText(showMap))
                        compose.onNodeWithText(showMap).performClick()
                        compose.waitUntil(10_000) {
                            runCatching { list.performScrollToNode(hasText("Official fixture geometry")) }.isSuccess
                        }
                        compose.onNodeWithText("Official fixture geometry").assertIsDisplayed()
                        val hideMap = t("Hide map", "隱藏地圖")
                        list.performScrollToNode(hasText(hideMap))
                        compose.onNodeWithText(hideMap).performClick()
                    }
                    val cityInventory = t("City-managed litter bin", "市管行人垃圾桶")
                    for ((kind, id, expected) in listOf(
                        Triple("bins", "fixture-bin", "$cityInventory · Fixture cleanup team"),
                        Triple("facilities", "fixture-facility", "02-1234-5678"),
                        Triple("clothing_bins", "fixture-clothing", t("Permit FIX-8", "許可證號 FIX-8")),
                    )) {
                        val type = "place-type-" + kind
                        list.performScrollToNode(hasTestTag(type))
                        compose.onNodeWithTag(type).performClick()
                        val tag = "place-result-$id"
                        fun revealResult(result: String) {
                            compose.waitUntil(10_000) {
                                runCatching { list.performScrollToNode(hasTestTag(result)) }.isSuccess
                            }
                        }
                        if (id == "fixture-bin") {
                            val venueInventory = t("Venue-managed litter bin", "場館行人垃圾桶")
                            val both = t("Both inventories", "全部")
                            val venueTag = "place-result-fixture-venue-bin"
                            var current = both
                            for (next in listOf(venueInventory, cityInventory, both)) {
                                val choice = t("Inventory", "管理單位") + " · " + current
                                list.performScrollToNode(hasText(choice))
                                compose.onNodeWithText(choice).performClick()
                                compose.onNodeWithText(next).performClick()
                                when (next) {
                                    venueInventory -> {
                                        revealResult(venueTag)
                                        compose.onNodeWithTag(tag).assertDoesNotExist()
                                    }
                                    cityInventory -> {
                                        revealResult(tag)
                                        compose.onNodeWithTag(venueTag).assertDoesNotExist()
                                    }
                                    else -> {
                                        compose.onNodeWithTag(venueTag).assertDoesNotExist()
                                        val more = "places-load-more"
                                        revealResult(more)
                                        compose.onNodeWithTag(more).performClick()
                                        revealResult(venueTag)
                                        compose.onNodeWithTag(more).assertDoesNotExist()
                                        revealResult(tag)
                                    }
                                }
                                current = next
                            }
                        }
                        revealResult(tag)
                        compose.onNodeWithTag(tag).performClick()
                        compose.onNode(detail).performScrollToNode(hasText(expected))
                        compose.onNode(hasText(expected) and hasAnyAncestor(detail)).assertIsDisplayed()
                        if (id == "fixture-facility") {
                            val reminder = t("Set pickup reminder", "設定收運提醒")
                            val opening = t("Opening time", "開放時間")
                            val saveReminder = compose.onNodeWithText(t("Save reminder", "儲存提醒"))
                            compose.onNode(detail).performScrollToNode(hasText(reminder))
                            compose.onNodeWithText(reminder).performClick()
                            val dateField = compose.onNodeWithText(t("Pickup date (Taiwan)", "收運日期（台灣）"))
                            val now = java.time.ZonedDateTime.now(java.time.ZoneId.of("Asia/Taipei"))
                            val nextFriday = if (now.dayOfWeek == java.time.DayOfWeek.FRIDAY && now.hour < 18)
                                now.toLocalDate() else now.toLocalDate()
                                .with(java.time.temporal.TemporalAdjusters.next(java.time.DayOfWeek.FRIDAY))
                            dateField.performTextReplacement(nextFriday.plusDays(1).toString())
                            val noHours = t("No verified opening times on this date.", "這天沒有已確認的開放時段。")
                            compose.waitUntil(5_000) { compose.onAllNodesWithText(noHours).fetchSemanticsNodes().isNotEmpty() }
                            saveReminder.assertIsNotEnabled()
                            dateField.performTextReplacement(nextFriday.toString())
                            compose.waitUntil(5_000) { compose.onAllNodesWithText(opening).fetchSemanticsNodes().isNotEmpty() }
                            saveReminder.assertIsNotEnabled()
                            compose.onNodeWithText(opening).performClick()
                            compose.onNodeWithText("06:00").assertIsDisplayed()
                            compose.onNodeWithText("18:00").performClick()
                            compose.onNodeWithText("$opening · 18:00").assertIsDisplayed()
                            saveReminder.assertIsEnabled()
                            val leadLabel = t("Minutes before pickup", "提前分鐘")
                            val weekly = compose.onNodeWithText(t("Repeat weekly", "每週重複"))
                            compose.onNodeWithText(leadLabel).performTextReplacement("17")
                            weekly.performClick().assertIsOn()
                            activity.recreate()
                            compose.waitUntil(15_000) {
                                compose.onAllNodesWithText("$opening · 18:00").fetchSemanticsNodes().isNotEmpty()
                            }
                            dateField.assertTextEquals(t("Pickup date (Taiwan)", "收運日期（台灣）"), nextFriday.toString())
                            compose.onNodeWithText(leadLabel).assertTextEquals(leadLabel, "17")
                            weekly.assertIsOn()
                            saveReminder.assertIsEnabled()
                            val device = UiDevice.getInstance(instrumentation)
                            device.pressBack()
                            if (compose.onAllNodesWithText("$opening · 18:00").fetchSemanticsNodes().isNotEmpty()) device.pressBack()
                            compose.waitUntil(5_000) { compose.onAllNodesWithText("$opening · 18:00").fetchSemanticsNodes().isEmpty() }
                        }
                        if (id == "fixture-clothing") {
                            val unverified = t("Address only · map location unverified", "位置待確認，僅提供地址")
                            compose.onNode(detail).performScrollToNode(hasText(unverified))
                            compose.onNodeWithText(unverified).assertIsDisplayed()
                        }
                        activity.onActivity { it.onBackPressedDispatcher.onBackPressed() }
                    }
                }
            }
        } finally {
            for ((file, bytes) in markers) {
                if (bytes == null) file.delete() else file.writeBytes(bytes)
            }
            val editor = preferences.edit()
            for ((key, value) in previous) {
                if (value == null) editor.remove(key) else editor.putString(key, value)
            }
            editor.commit()
        }
    }
}

@RunWith(AndroidJUnit4::class)
class PlacesWindowTest {
    @get:Rule val compose = createEmptyComposeRule()

    @Test
    fun mapSelectionSurvivesRotationResizeAndActivityRestoration() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val app = instrumentation.targetContext
        val device = UiDevice.getInstance(instrumentation)
        val previousSize = Regex("Override size: (\\d+x\\d+)").find(device.executeShellCommand("wm size"))?.groupValues?.get(1)
        val previousDensity = Regex("Override density: (\\d+)").find(device.executeShellCommand("wm density"))?.groupValues?.get(1)
        val storage = File(app.noBackupFilesDir, "editions")
        val markers = listOf("active.json", "region-taipei.json")
            .map { File(storage, it) }.associateWith { file -> file.takeIf(File::isFile)?.readBytes() }
        val preferences = app.getSharedPreferences("sorting", Context.MODE_PRIVATE)
        val keys = listOf("language", "municipality", "district", "village")
        val previous = keys.associateWith { preferences.getString(it, null) }
        val sorting = sorting(app)
        val region = """
            {"id":"taipei","snapshots":{"schedule":{"catalog":"https://example.invalid/timetable","publisher":"Fixture","records":[
              {"id":"launch-stop","addr":"Link fixture stop","time":"19:30","service_days":[1,2,3,4,5,6,7]},
              {"id":"map-stop","addr":"Map fixture stop","time":"20:15","lat":25.033964,"lon":121.564472,"service_days":[1,2,3,4,5,6,7]}
            ]}}}
        """.trimIndent().encodeToByteArray()
        val href = "https://elise-wait.chosenconcept.workers.dev/open/taipei/stop/launch-stop?date=2026-12-04&lang=en"
        val intent = Intent(Intent.ACTION_VIEW, href.toUri(), app, MainActivity::class.java)
        val detail = hasTestTag("place-detail-list")
        val list = hasTestTag("service-list")
        fun awaitCompactDetail(address: String) {
            compose.waitUntil(15_000) {
                compose.onAllNodes(hasText(address) and hasAnyAncestor(detail)).fetchSemanticsNodes().isNotEmpty() &&
                    compose.onAllNodes(list).fetchSemanticsNodes().isEmpty()
            }
        }
        // Poll the currently resumed window without Espresso retaining a root across recreation.
        fun awaitWindow(message: String, check: (List<SemanticsNode>) -> Boolean) {
            var observed = "No resumed activity"
            val ready = Condition { _: UiDevice ->
                // Let recomposition and any lazy-list scroll finish before reading the new tree.
                compose.mainClock.advanceTimeBy(400)
                var matched = false
                instrumentation.runOnMainSync {
                    val window = ActivityLifecycleMonitorRegistry.getInstance().getActivitiesInStage(Stage.RESUMED)
                        .filterIsInstance<MainActivity>().singleOrNull() ?: return@runOnMainSync
                    val nodes = window.findViewById<View>(android.R.id.content).allViews.filterIsInstance<RootForTest>()
                        .flatMap { it.semanticsOwner.getAllSemanticsNodes(false) }.toList()
                    observed = "${window.resources.configuration.screenWidthDp} dp: " +
                        nodes.mapNotNull { node ->
                            node.config.getOrNull(SemanticsProperties.TestTag)
                                ?: node.config.getOrNull(SemanticsProperties.Text)?.joinToString()
                        }.joinToString()
                    matched = check(nodes)
                }
                matched
            }
            val matched = device.wait(ready, 15_000)
            assertTrue("$message. Observed $observed", matched)
        }
        fun SemanticsNode.tag() = config.getOrNull(SemanticsProperties.TestTag)
        fun List<SemanticsNode>.hasTextValue(text: String, pane: String) = any { node ->
            val matches = node.config.getOrNull(SemanticsProperties.Text)?.any { it.text == text } == true ||
                node.config.getOrNull(SemanticsProperties.EditableText)?.text == text
            matches && generateSequence(node.parent) { it.parent }.any { it.tag() == pane }
        }
        try {
            device.executeShellCommand("wm size 1080x2400")
            device.executeShellCommand("wm density 420")
            fixtureRelease(storage, "places-window-test", sorting, region).use { release ->
                release.installPack("sorting", sorting)
                release.installPack("region-taipei", region)
                release.activateForRegion("taipei").close()
            }
            ActivityScenario.launch<MainActivity>(intent).use { activity ->
                activity.onActivity { it.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_PORTRAIT }
                awaitCompactDetail("Link fixture stop")
                device.executeShellCommand("input keyevent KEYCODE_BACK")
                compose.waitUntil(10_000) { compose.onAllNodes(list).fetchSemanticsNodes().isNotEmpty() }
                compose.onNode(list).performScrollToNode(hasTestTag("place-result-map-stop"))
                compose.onNode(list).performScrollToNode(hasText("Show map"))
                compose.onNodeWithText("Show map").performClick()
                val mapTag = "places-map"
                compose.onNode(list).performScrollToNode(hasTestTag(mapTag))
                var nativeMap: MapLibreMap? = null
                activity.onActivity { window ->
                    window.findViewById<View>(android.R.id.content).allViews.filterIsInstance<MapView>()
                        .single().getMapAsync { nativeMap = it }
                }
                var mapState = "Waiting for MapLibre"
                try {
                    compose.waitUntil(15_000) {
                        compose.runOnUiThread {
                            nativeMap?.let { map ->
                                val pin = map.projection.toScreenLocation(LatLng(25.033964, 121.564472))
                                val pins = map.queryRenderedFeatures(pin, "elise-stop-pins")
                                mapState = "Camera ${map.cameraPosition}; fixture position $pin, pins ${pins.map { it.id() }}"
                                pins.any { it.id() == "map-stop" }
                            } == true
                        }
                    }
                } catch (failure: ComposeTimeoutException) {
                    throw AssertionError(mapState, failure)
                }
                compose.onNodeWithTag(mapTag).performTouchInput { click(center) }
                awaitCompactDetail("Map fixture stop")
                compose.onNodeWithTag(mapTag).assertDoesNotExist()

                activity.onActivity { it.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE }
                awaitWindow("The rotated window should keep the map and selected stop") { nodes ->
                    val leftPane = nodes.firstOrNull { it.tag() == "service-list" }
                    val mapVisible = nodes.any { it.tag() == mapTag && !it.boundsInWindow.isEmpty }
                    if (leftPane != null && !mapVisible) {
                        leftPane.config.getOrNull(SemanticsActions.ScrollBy)?.action?.invoke(0f, leftPane.size.height * 0.65f)
                    }
                    leftPane != null && mapVisible && nodes.hasTextValue("Map fixture stop", "place-detail-list")
                }
                val compactSelection: (List<SemanticsNode>) -> Boolean = { nodes ->
                    nodes.none { it.tag() == "service-list" } &&
                        nodes.any { it.tag() == "place-detail-list" } &&
                        nodes.hasTextValue("Map fixture stop", "place-detail-list")
                }
                device.executeShellCommand("wm density 640")
                awaitWindow("The narrow window should keep the selected stop", compactSelection)
                activity.recreate()
                awaitWindow("Recreating the activity should keep the selected stop", compactSelection)
                device.executeShellCommand("input keyevent KEYCODE_BACK")
                awaitWindow("Back should restore the original Places date filter") { nodes ->
                    val placesList = nodes.firstOrNull { it.tag() == "service-list" }
                    val dateVisible = nodes.hasTextValue("Selected day · 2026-12-04", "service-list")
                    if (placesList != null && !dateVisible) {
                        placesList.config.getOrNull(SemanticsActions.ScrollBy)?.action?.invoke(0f, -placesList.size.height * 0.65f)
                    }
                    placesList != null && dateVisible && nodes.none { it.tag() == "place-detail-list" }
                }
            }
        } finally {
            device.executeShellCommand("wm density ${previousDensity ?: "reset"}")
            device.executeShellCommand("wm size ${previousSize ?: "reset"}")
            for ((file, bytes) in markers) {
                if (bytes == null) file.delete() else file.writeBytes(bytes)
            }
            val editor = preferences.edit()
            for ((key, value) in previous) {
                if (value == null) editor.remove(key) else editor.putString(key, value)
            }
            editor.commit()
        }
    }
}

@RunWith(AndroidJUnit4::class)
class BulkyBookingTest {
    @get:Rule val compose = createEmptyComposeRule()

    @Test
    fun sofaBookingKeepsItemAndDistrictInBothLocales() {
        val app = InstrumentationRegistry.getInstrumentation().targetContext
        val storage = File(app.noBackupFilesDir, "editions")
        val markers = listOf("active.json", "region-taipei.json")
            .map { File(storage, it) }.associateWith { file -> file.takeIf(File::isFile)?.readBytes() }
        val preferences = app.getSharedPreferences("sorting", Context.MODE_PRIVATE)
        val keys = listOf("language", "municipality", "district", "village")
        val previous = keys.associateWith { preferences.getString(it, null) }
        val sorting = sorting(app)
        val region = """
            {"id":"taipei","snapshots":{},"bulky":{"reviewed":"2026-12-03","sources":[],
            "channel":[{"kind":"phone","district":"萬華區","target":"tel:+886223022988",
                "label":{"zh-Hant-TW":"萬華區清潔隊","en":"Wanhua district cleaning team"}}],
            "item_types":[{"id":"furniture","dictionary_items":["sofa"],
                "name":{"zh-Hant-TW":"沙發、櫥櫃、桌椅","en":"Sofas, cabinets, tables and chairs"}}]}}
        """.trimIndent().encodeToByteArray()
        try {
            fixtureRelease(storage, "sofa-booking-test", sorting, region).use { release ->
                release.installPack("sorting", sorting)
                release.installPack("region-taipei", region)
                release.activateForRegion("taipei").close()
            }
            for ((language, labels) in listOf(
                "en" to listOf("See bulky waste pickup options", "Item type · Sofas, cabinets, tables and chairs", "Wanhua district cleaning team"),
                "zh-Hant-TW" to listOf("查看大型廢棄物預約方式", "物品種類 · 沙發、櫥櫃、桌椅", "萬華區清潔隊"),
            )) {
                val (booking, type, team) = labels
                preferences.edit().putString("language", language).putString("municipality", "taipei")
                    .putString("district", "萬華區").remove("village").commit()
                ActivityScenario.launch(MainActivity::class.java).use {
                    compose.onNodeWithTag("tab-sorting").performClick()
                    val list = compose.onNodeWithTag("sorting-list")
                    val search = "sorting-search"
                    val sofa = "sorting-result-sofa"
                    compose.waitUntil(15_000) { runCatching { list.performScrollToNode(hasTestTag(search)) }.isSuccess }
                    compose.onNodeWithTag(search).performClick().performTextInput("sofa")
                    compose.onNodeWithTag(search).performImeAction()
                    compose.waitUntil(10_000) { runCatching { list.performScrollToNode(hasTestTag(sofa)) }.isSuccess }
                    compose.onNodeWithTag(sofa).performClick()
                    val detail = compose.onNodeWithTag("sorting-detail-list")
                    compose.waitUntil(10_000) { runCatching { detail.performScrollToNode(hasText(booking)) }.isSuccess }
                    compose.onNodeWithText(booking).performClick()
                    val services = compose.onNodeWithTag("service-list")
                    compose.waitUntil(10_000) { runCatching { services.performScrollToNode(hasText(type)) }.isSuccess }
                    compose.onNodeWithText(type).assertIsDisplayed()
                    services.performScrollToNode(hasText(team))
                    compose.onNodeWithText(team).assertHasClickAction().assertIsDisplayed()
                }
            }
        } finally {
            for ((file, bytes) in markers) {
                if (bytes == null) file.delete() else file.writeBytes(bytes)
            }
            val editor = preferences.edit()
            for ((key, value) in previous) {
                if (value == null) editor.remove(key) else editor.putString(key, value)
            }
            editor.commit()
        }
    }
}
