package tw.elisewait.app

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import tw.elisewait.core.browserFallback
import java.net.URI
import java.net.URL
import javax.net.ssl.HttpsURLConnection

internal object ShareRouting {
    private const val probe = "https://elise-wait.chosenconcept.workers.dev/open/taipei/item/bamboo-shoot-husk"
    @Volatile private var available = false
    fun link(value: String): String = if (available) value else browserFallback(value) ?: value
    suspend fun refresh() = withContext(Dispatchers.IO) {
        val connection = URL(probe).openConnection() as HttpsURLConnection
        try {
            connection.instanceFollowRedirects = false
            connection.connectTimeout = 6000
            connection.readTimeout = 6000
            val status = connection.responseCode
            available = status in 300..399 && connection.getHeaderField("Location")?.let { URI(probe).resolve(it).toString() } == browserFallback(probe)
        } catch (_: java.io.IOException) {
            available = false
        } finally { connection.disconnect() }
    }
}
