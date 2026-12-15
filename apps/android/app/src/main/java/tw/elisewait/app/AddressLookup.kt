package tw.elisewait.app

import android.net.Uri
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import tw.elisewait.core.Coordinates
import java.net.URL
import java.text.Normalizer
import javax.net.ssl.HttpsURLConnection

internal data class AddressMatch(val title: String, val point: Coordinates)

internal fun addressTerms(input: String, districts: List<String>): String {
    val query = Normalizer.normalize(input, Normalizer.Form.NFKC).trim()
    if (!Regex("""[路街道段巷弄]$|\d號$""").containsMatchIn(query)) return query
    var rest = query.replaceFirst(Regex("""^\d{3}(?:\d{2,3})?\s*(?=\p{IsHan}{2}[縣市])"""), "")
    val city = Regex("""^\p{IsHan}{2}[縣市]""").find(rest)?.value.orEmpty()
    rest = rest.removePrefix(city).trimStart()
    val district = districts.firstOrNull { rest.startsWith(it) }.orEmpty()
    val street = rest.removePrefix(district).replace(Regex("""(\d+(?:[-之]\d+)?)號$"""), " $1")
    return listOf(city, district, street).filter(String::isNotBlank).joinToString(" ")
}

internal suspend fun photonLookup(query: String, language: String, districts: List<String>, center: Coordinates?): List<AddressMatch> = withContext(Dispatchers.IO) {
    if (query.isBlank()) return@withContext emptyList()
    val uri = Uri.parse("https://photon.komoot.io/api/").buildUpon().appendQueryParameter("q", addressTerms(query, districts))
        .appendQueryParameter("limit", "8").appendQueryParameter("countrycode", "TW").appendQueryParameter("lang", if (language == "en") "en" else "default")
    center?.let { uri.appendQueryParameter("lat", it.lat.toString()).appendQueryParameter("lon", it.lon.toString()) }
    val connection = URL(uri.build().toString()).openConnection() as HttpsURLConnection
    try {
        connection.instanceFollowRedirects = false
        connection.connectTimeout = 8000
        connection.readTimeout = 8000
        require(connection.responseCode == 200)
        val json = JSONObject(connection.inputStream.use { it.readNBytesCompat(256 * 1024) }.decodeToString())
        val features = json.getJSONArray("features")
        (0 until features.length()).mapNotNull { index ->
            val feature = features.getJSONObject(index)
            val geometry = feature.optJSONObject("geometry") ?: return@mapNotNull null
            if (geometry.optString("type") != "Point") return@mapNotNull null
            val point = geometry.optJSONArray("coordinates") ?: return@mapNotNull null
            val lat = point.optDouble(1)
            val lon = point.optDouble(0)
            val p = feature.optJSONObject("properties") ?: return@mapNotNull null
            if (lat !in -90.0..90.0 || lon !in -180.0..180.0 || !p.optString("countrycode").equals("TW", true)) return@mapNotNull null
            var street = p.optString("street")
            val number = p.optString("housenumber")
            if (number.isNotBlank()) {
                val han = Regex("""\p{IsHan}""").containsMatchIn(street + p.optString("district") + p.optString("locality"))
                street = if (han) street + number + (if (number.contains("號")) "" else "號") else "$number $street".trim()
            }
            if (street.isBlank() && p.optString("name").isBlank()) return@mapNotNull null
            val label = (listOf(p.optString("name"), street) + listOf("locality", "district", "city", "county", "state").map(p::optString))
                .filter(String::isNotBlank).distinct().joinToString(" · ")
            AddressMatch(label, Coordinates(lat, lon))
        }
    } finally { connection.disconnect() }
}
