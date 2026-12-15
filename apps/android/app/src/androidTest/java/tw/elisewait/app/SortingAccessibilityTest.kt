package tw.elisewait.app

import android.content.Context
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.isDisplayed
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class SortingAccessibilityTest {
    @get:Rule val compose = createEmptyComposeRule()

    @Test
    fun searchAndVerdictRemainReachableAfterKeyboardSearch() {
        val app = InstrumentationRegistry.getInstrumentation().targetContext
        val preferences = app.getSharedPreferences("sorting", Context.MODE_PRIVATE)
        val keys = listOf("language", "municipality", "district", "village")
        val previous = keys.associateWith { preferences.getString(it, null) }
        try {
            for ((language, verdict) in listOf("en" to "Food scraps", "zh-Hant-TW" to "廚餘")) {
                preferences.edit().putString("language", language).putString("municipality", "taipei")
                    .remove("district").remove("village").commit()
                ActivityScenario.launch(MainActivity::class.java).use {
                    compose.onNodeWithTag("tab-sorting").performClick()
                    val search = reveal("sorting-search")
                    search.performClick()
                    search.performTextInput("筍殼")
                    search.performImeAction()
                    reveal("sorting-result-bamboo-shoot-husk").assertHasClickAction().performClick()
                    compose.waitUntil(10_000) {
                        compose.onNodeWithText(verdict).isDisplayed()
                    }
                    compose.onNodeWithText(verdict).assertIsDisplayed()
                }
            }
        } finally {
            val editor = preferences.edit()
            for ((key, value) in previous) {
                if (value == null) editor.remove(key) else editor.putString(key, value)
            }
            editor.commit()
        }
    }

    private fun reveal(tag: String): SemanticsNodeInteraction {
        val list = compose.onNodeWithTag("sorting-list")
        compose.waitUntil(15_000) { runCatching { list.performScrollToNode(hasTestTag(tag)) }.isSuccess }
        return compose.onNodeWithTag(tag).assertIsDisplayed()
    }
}
