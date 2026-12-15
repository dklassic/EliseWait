package tw.elisewait.app

import android.Manifest
import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONObject
import tw.elisewait.core.readDestination
import java.net.URL
import java.security.KeyStore
import java.security.SecureRandom
import java.util.UUID
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import javax.net.ssl.HttpsURLConnection

class EliseApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        val language = getSharedPreferences("sorting", MODE_PRIVATE).getString("language", "zh-Hant-TW")
        val title = if (language == "en") "Pickup reminders" else "收運提醒"
        getSystemService(NotificationManager::class.java).createNotificationChannel(NotificationChannel(
            "pickups", title, NotificationManager.IMPORTANCE_HIGH
        ))
        if (listOf(BuildConfig.FIREBASE_APP_ID, BuildConfig.FIREBASE_PROJECT_ID,
                BuildConfig.FIREBASE_SENDER_ID, BuildConfig.FIREBASE_API_KEY).all { it.isNotBlank() }) {
            FirebaseApp.initializeApp(this, FirebaseOptions.Builder()
                .setApplicationId(BuildConfig.FIREBASE_APP_ID)
                .setProjectId(BuildConfig.FIREBASE_PROJECT_ID)
                .setGcmSenderId(BuildConfig.FIREBASE_SENDER_ID)
                .setApiKey(BuildConfig.FIREBASE_API_KEY).build())
        }
    }
}

class PickupMessaging : FirebaseMessagingService() {
    override fun onNewToken(token: String) {
        // Token refresh uses the existing installation credential. Devices
        // that have never enabled reminders have no registration to refresh.
        val client = ReminderClient(this)
        runCatching { runBlocking { client.refreshExisting() } }
    }

    override fun onMessageReceived(message: RemoteMessage) {
        val link = message.data["url"] ?: return
        if (readDestination(link) == null) return
        val occurrence = message.data["occurrence"] ?: return
        val notification = message.notification ?: return
        if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(this,
                Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
        val builder = NotificationCompat.Builder(this, "pickups")
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentTitle(notification.title)
            .setContentText(notification.body)
            .setContentIntent(pickupReminderTap(this, link, occurrence))
            .setAutoCancel(true)
        NotificationManagerCompat.from(this).notify(occurrence, 0, builder.build())
    }
}

internal fun pickupReminderTap(context: Context, link: String, occurrence: String): PendingIntent {
    val intent = Intent(context, MainActivity::class.java).apply {
        action = OPEN_PICKUP_REMINDER
        data = android.net.Uri.Builder().scheme("elisewait-reminder").authority("pickup").appendPath(occurrence).build()
        putExtra("url", link)
        putExtra("occurrence", occurrence)
    }
    return PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
}

internal data class Installation(val id: String, val credential: String)
internal class ReminderFailure(val code: String) : Exception(code)

internal class ProviderRegistration {
    private val mutex = Mutex()

    suspend fun register(token: suspend () -> String, write: suspend (String) -> Unit) = mutex.withLock {
        write(token())
    }
}

internal class ReminderClient(private val context: Context) {
    private val prefs = context.getSharedPreferences("native-push", Context.MODE_PRIVATE)
    private val alias = "tw.elisewait.reminder-installation"
    private val root = "$APP_ORIGIN/api/native/v1/installations"

    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        return (store.getKey(alias, null) as? SecretKey) ?: KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
            init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
            generateKey()
        }
    }

    fun installation(create: Boolean): Installation? = synchronized(lock) {
        val previous = prefs.getString("sealed-installation", null)
        if (previous != null) {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            val bytes = Base64.decode(previous, Base64.NO_WRAP)
            cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, bytes, 0, 12))
            val data = JSONObject(cipher.doFinal(bytes, 12, bytes.size - 12).decodeToString())
            return Installation(data.getString("id"), data.getString("credential"))
        }
        if (!create) return null
        val credential = ByteArray(32).apply { SecureRandom().nextBytes(this) }.joinToString("") {
            "%02x".format(it.toInt() and 255)
        }
        val installation = Installation(UUID.randomUUID().toString(), credential)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key())
        val data = JSONObject().put("id", installation.id).put("credential", credential).toString().encodeToByteArray()
        check(prefs.edit().putString("sealed-installation",
            Base64.encodeToString(cipher.iv + cipher.doFinal(data), Base64.NO_WRAP)).commit())
        installation
    }

    suspend fun refreshExisting() = withContext(Dispatchers.IO) {
        val installation = installation(false) ?: return@withContext
        register(installation)
    }

    private suspend fun register(installation: Installation) = registration.register(token = {
        com.google.android.gms.tasks.Tasks.await(FirebaseMessaging.getInstance().token, 12, java.util.concurrent.TimeUnit.SECONDS)
    }) { token -> request(installation, "PUT", "", JSONObject().put("platform", "fcm").put("token", token)) }

    suspend fun enabled(): Boolean = FirebaseApp.getApps(context).isNotEmpty() && nativeCapabilities().optBoolean("fcm")

    private suspend fun register(): Installation = withContext(Dispatchers.IO) {
        if (!enabled()) throw ReminderFailure("transport_unavailable")
        val installation = installation(true)!!
        register(installation)
        installation
    }

    suspend fun list(): List<JSONObject> = withContext(Dispatchers.IO) {
        val installation = installation(false) ?: return@withContext emptyList()
        val response = request(installation, "GET", "/reminders")
        val entries = response.optJSONArray("reminders") ?: return@withContext emptyList()
        (0 until entries.length()).map { entries.getJSONObject(it) }
    }

    suspend fun save(id: String, body: JSONObject) = withContext(Dispatchers.IO) {
        val installation = register()
        request(installation, "PUT", "/reminders/$id", body)
    }

    suspend fun cancel(id: String) = withContext(Dispatchers.IO) {
        val installation = installation(false) ?: throw ReminderFailure("installation_unauthorized")
        request(installation, "DELETE", "/reminders/$id")
        Unit
    }

    private fun request(identity: Installation, method: String, tail: String, body: JSONObject? = null): JSONObject {
        val connection = URL("$root/${identity.id}$tail").openConnection() as HttpsURLConnection
        try {
            connection.requestMethod = method
            connection.instanceFollowRedirects = false
            connection.connectTimeout = 10000
            connection.readTimeout = 15000
            connection.setRequestProperty("Authorization", "Bearer ${identity.credential}")
            if (body != null) {
                connection.doOutput = true
                connection.setRequestProperty("Content-Type", "application/json")
                connection.outputStream.use { it.write(body.toString().encodeToByteArray()) }
            }
            val status = connection.responseCode
            val stream = if (status in 200..299) connection.inputStream else connection.errorStream
            val data = stream?.use { it.readNBytesCompat(64 * 1024) }?.decodeToString().orEmpty()
            val value = runCatching { JSONObject(data) }.getOrElse { JSONObject() }
            if (status !in 200..299) throw ReminderFailure(value.optString("error", "request_failed"))
            return value
        } finally { connection.disconnect() }
    }

    companion object {
        private val lock = Any()
        private val registration = ProviderRegistration()
    }
}
