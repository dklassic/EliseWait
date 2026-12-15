package tw.elisewait.app

import androidx.test.uiautomator.By
import androidx.test.uiautomator.StaleObjectException
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.Until
import java.util.regex.Pattern

internal fun UiDevice.denyPermissionIfPrompted() {
    val system = Pattern.compile(""".+\.(permissioncontroller|packageinstaller)""")
    val dialog = By.pkg(system)
    // Android can return a prior denial without showing another prompt.
    if (!wait(Until.hasObject(dialog), 6_000)) return

    val deny = By.pkg(system).res(Pattern.compile(".+:id/permission_deny.*button")).enabled(true)
    val label = By.pkg(system).text(Pattern.compile("(?i)(don.t allow|deny|keep blocking|不允許|拒絕)")).enabled(true)
    repeat(3) {
        try {
            (wait(Until.findObject(deny), 2_000) ?: findObject(label))?.click()
        } catch (_: StaleObjectException) {
            // The controller may replace the button while laying out the dialog.
        }
        if (wait(Until.gone(dialog), 1_500)) return
    }
    throw AssertionError("System permission dialog remained open after denying permission")
}
