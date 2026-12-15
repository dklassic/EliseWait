package tw.elisewait.app

import android.content.Context
import android.content.SharedPreferences
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import org.json.JSONArray
import tw.elisewait.core.trackerDue

internal data class ForegroundPickup(val area: String, val stop: String, val date: String, val time: String, val label: String, val minutes: Int) {
    val key get() = listOf(area, date, stop)
    val due get() = trackerDue(date, time, minutes.toUInt()) ?: 0L
}

internal class ForegroundAlerts(private val preferences: SharedPreferences) {
    private val name = "foreground-pickups"
    fun read(): List<ForegroundPickup> = runCatching {
        val rows = JSONArray(preferences.getString(name, "[]"))
        (0 until rows.length()).map { i ->
            val row = rows.getJSONArray(i)
            ForegroundPickup(row.getString(0), row.getString(1), row.getString(2), row.getString(3), row.getString(4), row.getInt(5))
        }.sortedBy { it.due }
    }.getOrDefault(emptyList())
    fun change(remove: List<ForegroundPickup>, add: ForegroundPickup? = null) {
        val output = JSONArray()
        for (row in (read() - remove.toSet()).filter { it.key != add?.key } + listOfNotNull(add)) {
            output.put(JSONArray(listOf(row.area, row.stop, row.date, row.time, row.label, row.minutes)))
        }
        preferences.edit().putString(name, output.toString()).apply()
    }
    @Composable fun entries(): List<ForegroundPickup> {
        var rows by remember { mutableStateOf(read()) }
        DisposableEffect(this) {
            val listener = SharedPreferences.OnSharedPreferenceChangeListener { _, key -> if (key == name) rows = read() }
            preferences.registerOnSharedPreferenceChangeListener(listener)
            onDispose { preferences.unregisterOnSharedPreferenceChangeListener(listener) }
        }
        return rows
    }
}

@Composable
internal fun ForegroundAlertList(language: String) {
    val context = LocalContext.current
    val alerts = remember { ForegroundAlerts(context.getSharedPreferences("sorting", Context.MODE_PRIVATE)) }
    val rows = alerts.entries()
    if (rows.isNotEmpty()) Column {
        Text(if (language == "en") "Foreground tracker alerts" else "前景追蹤提醒", style = MaterialTheme.typography.titleMedium)
        for (row in rows) {
            WasteText(row.label)
            Text(listOf(row.date, row.time, if (language == "en") "${row.minutes} min before" else "提前 ${row.minutes} 分鐘").joinToString(" · "))
            TextButton(onClick = { alerts.change(listOf(row)) }) { Text(if (language == "en") "Cancel tracker alert" else "取消前景追蹤提醒") }
        }
    }
}
