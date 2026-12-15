package tw.elisewait.app

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class WasteTextTest {
    @Test fun bilingualMaterialsKeepWordingAndOfficialStatus() {
        val sentence = "不可回收物、資源回收物；養豬廚餘Kitchen scraps與BULKY PICKUP。垃圾車 prerecycling"
        val runs = WasteRun.parse(sentence)
        assertEquals(sentence, runs.joinToString("") { it.text })
        assertEquals(listOf(WasteKind.GENERAL, WasteKind.RECYCLING, WasteKind.FOOD, WasteKind.FOOD, WasteKind.BULKY),
            runs.mapNotNull { it.kind })
        assertEquals("不可回收物", runs.first().text)
        assertNull(runs.last().kind)
        assertEquals(WasteKind.GENERAL, WasteRun.parse("Garbage truck", "garbage").single().kind)
        assertEquals(WasteKind.RECYCLING, WasteRun.parse("Paper and glass", "recycling").single().kind)
        assertNull(WasteRun.parse("不可回收", "check").single().kind)
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        for (kind in WasteKind.entries) assertNotNull(context.getDrawable(kind.icon))
    }
}
