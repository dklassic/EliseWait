package tw.elisewait.app

import android.content.Context
import tw.elisewait.core.Edition
import tw.elisewait.core.EditionException
import android.util.AtomicFile
import tw.elisewait.core.MinistryDirectory
import tw.elisewait.core.Release
import tw.elisewait.core.editionReferences
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.io.File
import java.net.URL
import javax.net.ssl.HttpsURLConnection
import kotlin.coroutines.coroutineContext

internal val APP_ORIGIN = BuildConfig.API_ORIGIN.trimEnd('/')

private val compatibilityLock = Any()
private var preparedCatalogStore: String? = null

internal class EditionClient(
    private val store: File,
    private val download: suspend (String, Int) -> ByteArray,
) {
    constructor(context: Context) : this(File(context.noBackupFilesDir, "editions"), ::downloadEditionAsset) {
        bundledPickups = {
            val folder = File(store, "pickup-compat")
            folder.mkdirs()
            for (name in context.assets.list("sorting/pickup-compat").orEmpty()) {
                val file = AtomicFile(File(folder, name))
                val output = file.startWrite()
                try {
                    context.assets.open("sorting/pickup-compat/$name").use { it.copyTo(output) }
                    file.finishWrite(output)
                } catch (failure: java.io.IOException) { file.failWrite(output); throw failure }
            }
        }
        bundledCatalog = { context.assets.open("sorting/legacy-catalog.json").use { it.readBytes() } }
    }
    private var bundledPickups: (() -> Unit)? = null
    private var bundledCatalog: (() -> ByteArray)? = null

    private fun prepareLegacyCatalog() {
        val read = bundledCatalog ?: return
        synchronized(compatibilityLock) {
            if (preparedCatalogStore == store.absolutePath) return
            try {
                val data = read()
                store.mkdirs()
                val target = AtomicFile(File(store, "legacy-catalog.json"))
                val output = target.startWrite()
                try { output.write(data); target.finishWrite(output) } catch (e: java.io.IOException) { target.failWrite(output); throw e }
                bundledPickups?.invoke()
                preparedCatalogStore = store.absolutePath
            } catch (_: java.io.IOException) { }
        }
    }


    suspend fun ministry(area: String, release: Release?): MinistryDirectory = withContext(Dispatchers.IO) {
        require(area.matches(Regex("[a-z][a-z-]{0,40}")))
        if (release?.pack("ministry-$area") != null) {
            prepare(release, "ministry-$area")
            return@withContext release.ministryDirectory(area)
        }
        val file = File(store, "ministry-$area-${release?.id() ?: "web"}.json")
        val cache = AtomicFile(file)
        val cached = try { cache.readFully() } catch (_: java.io.IOException) { null }
        if (cached != null && System.currentTimeMillis() - file.lastModified() < 86_400_000L) {
            try { return@withContext MinistryDirectory.open(cached) } catch (_: EditionException) { }
        }
        try {
            val bytes = fetchAsset("$APP_ORIGIN/data/snapshots/ministry-routes-$area.json", 25 * 1024 * 1024)
            val directory = MinistryDirectory.open(bytes)
            store.mkdirs()
            val output = cache.startWrite()
            try { output.write(bytes); cache.finishWrite(output) } catch (failure: Exception) {
                cache.failWrite(output)
                throw failure
            }
            directory
        } catch (cancelled: CancellationException) { throw cancelled }
          catch (failure: Exception) { if (cached != null) MinistryDirectory.open(cached) else throw failure }
    }

    fun active(): Release {
        prepareLegacyCatalog()
        return Release.active(store.absolutePath)
    }

    suspend fun update(area: String): Pair<Release, Edition> = withContext(Dispatchers.IO) {
        prepareLegacyCatalog()
        val data = download("current.json", 131072)
        var lastFailure: Exception = EditionException.IncompatibleData()
        for (reference in editionReferences(data)) {
            try {
                val manifest = download(reference.url, 131072)
                val release = Release.inspect(store.absolutePath, reference.id, manifest)
                try {
                    prepare(release, listOf("sorting", "region-$area"))
                    ensureActive()
                    return@withContext release to release.activateForRegion(area)
                } catch (failure: Exception) {
                    release.close()
                    throw failure
                }
            } catch (failure: CancellationException) {
                throw failure
            } catch (failure: EditionException.StorageUnavailable) {
                throw failure
            } catch (failure: Exception) {
                lastFailure = failure
            }
        }
        throw lastFailure
    }

    suspend fun prepare(release: Release, id: String) = prepare(release, listOf(id))

    private suspend fun prepare(release: Release, ids: List<String>) = withContext(Dispatchers.IO) {
        // Release.inspect validates the graph before an edition can be prepared.
        val checked = mutableSetOf<String>()
        suspend fun install(id: String) {
            coroutineContext.ensureActive()
            if (!checked.add(id)) return
            val pack = release.pack(id) ?: throw EditionException.MissingData()
            for (dependency in pack.dependencies) install(dependency)
            if (release.hasPack(id)) return
            val data = download(pack.url, pack.bytes.toInt())
            coroutineContext.ensureActive()
            release.installPack(id, data)
        }
        for (id in ids) install(id)
    }
}

private suspend fun downloadEditionAsset(key: String, limit: Int): ByteArray =
    fetchAsset("$APP_ORIGIN/editions/$key", limit)

private suspend fun fetchAsset(address: String, limit: Int): ByteArray {
    val connection = URL(address).openConnection() as HttpsURLConnection
    return try {
        connection.instanceFollowRedirects = false
        connection.connectTimeout = 15000
        connection.readTimeout = 25000
        if (connection.responseCode != 200 || connection.contentLengthLong > limit) throw EditionException.DamagedPack()
        connection.inputStream.use { input ->
            val output = ByteArrayOutputStream()
            val buffer = ByteArray(32 * 1024)
            while (true) {
                coroutineContext.ensureActive()
                val count = input.read(buffer)
                if (count < 0) break
                if (count > limit - output.size()) throw EditionException.DamagedPack()
                output.write(buffer, 0, count)
            }
            output.toByteArray()
        }
    } finally { connection.disconnect() }
}
