package tw.elisewait.app

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import tw.elisewait.core.Context

@RunWith(AndroidJUnit4::class)
class SortingBindingTest {
    @Test
    fun releasedCatalogConditionsPhotosAndContacts() {
        val app = InstrumentationRegistry.getInstrumentation().targetContext
        openBundledEdition(app).use { edition ->
            val context = Context("new-taipei", "2026-12-05", null, null)
            val diaper = edition.municipalCatalog(context, "紙尿布", "", "").rows.single { it.item.id == "diaper" }
            assertNotNull(diaper.condition)
            assertEquals(1, edition.guidance(diaper.item.id, context, diaper.condition).handoffs.size)
            assertTrue(edition.municipalCatalog(context, "clothing bins near me", "", "").clothing)
            assertTrue(edition.photoExamples(context, "ntpc-led-desk-lamp", true).any { it.area == "new-taipei" && it.photos.isNotEmpty() })
            assertTrue(edition.itemSupport("changhua", "鹿港鎮", "").phones.contains("047773274"))
            val records = app.assets.open("sorting/source-records.json").use { tw.elisewait.core.directorySources(it.readBytes(), "taipei", "national") }
            assertTrue(records.size >= 26)
        }
    }

    @Test
    fun bundledOfflineGuide() {
        openBundledEdition(InstrumentationRegistry.getInstrumentation().targetContext).use { edition ->
            val item = edition.search("筍殼", 5u).first().item
            assertEquals("bamboo-shoot-husk", item.id)
            assertEquals("Bamboo shoot husk", item.name.en)
            for ((area, stream) in listOf("taipei" to "food", "new-taipei" to "general")) {
                val branch = edition.guidance(item.id, Context(area, "2026-12-04", null, null), null).handoffs.single()
                assertEquals(stream, branch.stream)
                assertTrue(branch.evidenceUrls.first().startsWith("https://"))
            }
            assertTrue(edition.search("寶特貧", 5u).first().suggestion)
            val clothing = Context("taipei", "2026-12-04", null, null)
            assertTrue(edition.guidance("t-shirt", clothing, null).handoffs.size > 1)
            assertEquals("general", edition.guidance("t-shirt", clothing, "damaged").handoffs.single().stream)
        }
    }
}
