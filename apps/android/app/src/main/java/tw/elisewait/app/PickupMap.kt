package tw.elisewait.app

import android.os.Bundle
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.compose.LocalLifecycleOwner
import org.maplibre.android.MapLibre
import org.maplibre.android.camera.CameraPosition
import org.maplibre.android.camera.CameraUpdateFactory
import org.maplibre.android.geometry.LatLng
import org.maplibre.android.maps.MapView
import org.maplibre.android.maps.MapLibreMap
import org.maplibre.android.maps.Style
import org.maplibre.android.style.expressions.Expression.*
import org.maplibre.android.style.layers.CircleLayer
import org.maplibre.android.style.layers.LineLayer
import org.maplibre.android.style.layers.PropertyFactory.*
import org.maplibre.android.style.sources.GeoJsonOptions
import org.maplibre.android.style.sources.GeoJsonSource
import org.maplibre.android.tile.TileOperation
import org.maplibre.geojson.Feature
import org.maplibre.geojson.FeatureCollection
import org.maplibre.geojson.Point
import org.maplibre.geojson.LineString
import tw.elisewait.core.Bounds
import tw.elisewait.core.Coordinates
import tw.elisewait.core.PlaceEntry
import tw.elisewait.core.TruckFix
import tw.elisewait.core.RoutePath

private const val VEHICLES = "elise-vehicle-fixes"
private const val SOURCE = "elise-pickups"
private const val PINS = "elise-stop-pins"
private const val CLUSTERS = "elise-stop-clusters"
private const val STREET_STYLE = "asset://osm-streets.json"
private val mapHttpClient by lazy {
    okhttp3.OkHttpClient.Builder().addNetworkInterceptor { chain ->
        val request = chain.request()
        val identified = if (request.url.host == "tile.openstreetmap.org") request.newBuilder()
            .header("User-Agent", "EliseWait/${BuildConfig.VERSION_NAME} (+https://github.com/dklassic/EliseWait)").build()
        else request
        chain.proceed(identified)
    }.build()
}

private const val BLANK_STYLE = """{"version":8,"sources":{},"layers":[{"id":"background","type":"background","paint":{"background-color":"#edf2ec"}}]}"""

@Composable
internal fun PickupMap(
    entries: List<PlaceEntry>,
    modifier: Modifier,
    onBounds: (Bounds) -> Unit,
    onSelect: (String) -> Unit,
    onPin: ((Coordinates) -> Unit)? = null,
    path: RoutePath? = null,
    fixes: List<TruckFix> = emptyList(),
    onVehicle: ((String) -> Unit)? = null,
    focusedPlate: String? = null,
    pin: Coordinates? = null,
    language: String,
    styleUrl: String = BuildConfig.MAP_STYLE_URL.ifEmpty { STREET_STYLE },
    initialCenter: Coordinates? = entries.firstNotNullOfOrNull { it.point },
) {
    val context = LocalContext.current
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val mapView = remember(context) {
        MapLibre.getInstance(context)
        org.maplibre.android.module.http.HttpRequestUtil.setOkHttpClient(mapHttpClient)
        MapView(context).also { it.onCreate(Bundle()) }
    }
    var currentMap by remember { mutableStateOf<MapLibreMap?>(null) }
    var source by remember { mutableStateOf<GeoJsonSource?>(null) }
    var routeSource by remember { mutableStateOf<GeoJsonSource?>(null) }
    var truckSource by remember { mutableStateOf<GeoJsonSource?>(null) }
    var centered by remember { mutableStateOf(false) }
    var usingFallback by remember { mutableStateOf(styleUrl.isEmpty()) }
    var tileError by remember { mutableStateOf(false) }
    val online = rememberOnline()
    val notice = when {
        !usingFallback && !tileError && online -> null
        onPin != null && language == "en" -> "Map tiles may be unavailable. You can enter coordinates instead."
        onPin != null -> "地圖圖資可能無法載入。你也可以輸入座標。"
        language == "en" -> "Map tiles may be unavailable. You can still open stops from the list."
        else -> "地圖圖資可能無法載入。你仍可從清單開啟站點。"
    }
    val boundsCallback by rememberUpdatedState(onBounds)
    val selectCallback by rememberUpdatedState(onSelect)
    val pinCallback by rememberUpdatedState(onPin)
    val vehicleCallback by rememberUpdatedState(onVehicle)
    DisposableEffect(mapView, lifecycle) {
        val observer = object : DefaultLifecycleObserver {
            override fun onStart(owner: LifecycleOwner) { mapView.onStart() }
            override fun onResume(owner: LifecycleOwner) { mapView.onResume() }
            override fun onPause(owner: LifecycleOwner) { mapView.onPause() }
            override fun onStop(owner: LifecycleOwner) { mapView.onStop() }
        }
        lifecycle.addObserver(observer)
        onDispose {
            lifecycle.removeObserver(observer)
            if (lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) mapView.onPause()
            if (lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) mapView.onStop()
            mapView.onDestroy()
        }
    }
    val uriHandler = androidx.compose.ui.platform.LocalUriHandler.current
    Column {
        if (styleUrl == STREET_STYLE) {
            androidx.compose.material3.TextButton(onClick = { uriHandler.openUri("https://www.openstreetmap.org/copyright") }) {
                Text("© OpenStreetMap contributors", style = MaterialTheme.typography.labelSmall)
            }
        }
        notice?.let {
            Text(it, Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                style = MaterialTheme.typography.bodySmall)
        }
        AndroidView(factory = {
            mapView.apply {
                getMapAsync { map ->
                    map.setPrefetchZoomDelta(0)
                    currentMap = map
                    map.cameraPosition = CameraPosition.Builder().target(LatLng(23.7, 120.9)).zoom(6.4).build()
                    val setLayers: (Style) -> Unit = { style ->
                        val featureSource = GeoJsonSource(SOURCE, FeatureCollection.fromFeatures(emptyList()),
                            GeoJsonOptions().withCluster(true).withClusterRadius(40).withClusterMaxZoom(15))
                        style.addSource(featureSource)
                        val routes = GeoJsonSource("elise-route", FeatureCollection.fromFeatures(emptyList()))
                        style.addSource(routes)
                        style.addLayer(LineLayer("elise-published-route", "elise-route")
                            .withFilter(eq(get("official"), literal(true))).withProperties(lineColor("#126344"), lineWidth(3f)))
                        style.addLayer(LineLayer("elise-scheduled-route", "elise-route")
                            .withFilter(eq(get("official"), literal(false))).withProperties(lineColor("#126344"), lineWidth(3f),
                                lineDasharray(arrayOf(2f, 2f))))
                        routeSource = routes
                        val trucks = GeoJsonSource("elise-vehicles", FeatureCollection.fromFeatures(emptyList()))
                        style.addSource(trucks)
                        style.addLayer(CircleLayer(PINS, SOURCE).withFilter(not(has("point_count"))).withProperties(
                            circleColor("#126344"), circleRadius(7f), circleStrokeColor("#ffffff"), circleStrokeWidth(2f)
                        ))
                        style.addLayer(CircleLayer(CLUSTERS, SOURCE).withFilter(has("point_count")).withProperties(
                            circleColor("#126344"), circleRadius(13f), circleStrokeColor("#ffffff"), circleStrokeWidth(2f)
                        ))
                        style.addLayer(CircleLayer(VEHICLES, "elise-vehicles").withProperties(
                            circleColor("#AD5113"), circleRadius(8f), circleStrokeColor("#ffffff"), circleStrokeWidth(2f)
                        ))
                        truckSource = trucks
                        source = featureSource
                    }
                    if (styleUrl.isEmpty()) map.setStyle(Style.Builder().fromJson(BLANK_STYLE), setLayers)
                    else {
                        addOnDidFailLoadingMapListener {
                            if (source == null && !usingFallback) {
                                usingFallback = true
                                map.setStyle(Style.Builder().fromJson(BLANK_STYLE), setLayers)
                            }
                        }
                        addOnTileActionListener { operation, _, _, _, _, _, _ ->
                            if (operation == TileOperation.Error) tileError = true
                        }
                        addOnDidFinishRenderingMapListener { fullyRendered ->
                            if (fullyRendered) tileError = false
                        }
                        map.setStyle(Style.Builder().fromUri(styleUrl), setLayers)
                    }
                    map.addOnCameraIdleListener {
                        val box = map.projection.visibleRegion.latLngBounds
                        boundsCallback(Bounds(box.latitudeSouth, box.longitudeWest, box.latitudeNorth, box.longitudeEast))
                    }
                    map.addOnMapClickListener { point ->
                        pinCallback?.let { pick ->
                            pick(Coordinates(point.latitude, point.longitude))
                            return@addOnMapClickListener true
                        }
                        val screen = map.projection.toScreenLocation(point)
                        vehicleCallback?.let { chooseVehicle ->
                            val vehicle = map.queryRenderedFeatures(screen, VEHICLES).firstOrNull()?.id()
                            if (vehicle != null) {
                                chooseVehicle(vehicle)
                                return@addOnMapClickListener true
                            }
                        }
                        val pick = map.queryRenderedFeatures(screen, PINS, CLUSTERS).firstOrNull()
                        val id = pick?.id()
                        if (id != null && !pick.hasProperty("point_count")) selectCallback(id)
                        else if (pick != null) map.animateCamera(CameraUpdateFactory.newLatLngZoom(point, map.cameraPosition.zoom + 2))
                        true
                    }
                }
            }
        }, modifier = modifier)
    }
    LaunchedEffect(pin, currentMap, source) {
        val point = pin ?: return@LaunchedEffect
        if (source != null) currentMap?.moveCamera(CameraUpdateFactory.newLatLngZoom(LatLng(point.lat, point.lon), 14.0))
    }
    LaunchedEffect(path, routeSource) {
        val lines = path?.segments.orEmpty().map { segment ->
            Feature.fromGeometry(LineString.fromLngLats(segment.map { Point.fromLngLat(it.lon, it.lat) })).apply {
                addBooleanProperty("official", path?.official == true)
            }
        }
        routeSource?.setGeoJson(FeatureCollection.fromFeatures(lines))
    }
    // A report refresh should not interrupt someone who has already panned the map.
    LaunchedEffect(focusedPlate, currentMap, truckSource) {
        if (focusedPlate == null || truckSource == null) return@LaunchedEffect
        val point = fixes.firstOrNull { it.plate == focusedPlate }?.point ?: return@LaunchedEffect
        currentMap?.moveCamera(CameraUpdateFactory.newLatLngZoom(LatLng(point.lat, point.lon), 14.0))
    }
    LaunchedEffect(fixes, truckSource) {
        val points = fixes.map { fix -> Feature.fromGeometry(Point.fromLngLat(fix.point.lon, fix.point.lat), null, fix.plate) }
        truckSource?.setGeoJson(FeatureCollection.fromFeatures(points))
    }
    LaunchedEffect(entries, source, pin) {
        val points = entries.mapNotNull { row ->
            row.point?.let { Feature.fromGeometry(Point.fromLngLat(it.lon, it.lat), null, row.id) }
        }
        source?.setGeoJson(FeatureCollection.fromFeatures(points +
            listOfNotNull(pin?.let { Feature.fromGeometry(Point.fromLngLat(it.lon, it.lat)) })))
    }
    val routeCenter = initialCenter ?: path?.segments?.firstOrNull()?.firstOrNull()
    LaunchedEffect(routeCenter, currentMap, source, onPin != null) {
        val map = currentMap ?: return@LaunchedEffect
        if (source == null || (centered && onPin == null)) return@LaunchedEffect
        val center = routeCenter ?: return@LaunchedEffect
        centered = true
        map.moveCamera(CameraUpdateFactory.newLatLngZoom(LatLng(center.lat, center.lon), 13.0))
    }
}
