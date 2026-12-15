import CoreLocation
import Foundation
import MapKit
import SwiftUI

enum HomeAction { case sorting, places, placesMap, sources, bulky, language }

enum ServicePage: String, Identifiable {
    case home, agenda, places, bulky, sources, data
    var id: String { rawValue }
}

@MainActor
private final class ForegroundLocation: NSObject, ObservableObject, @preconcurrency CLLocationManagerDelegate {
    let manager = CLLocationManager()
    var answer: ((CLLocation?) -> Void)?

    override init() {
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyNearestTenMeters
    }

    func request(_ answer: @escaping (CLLocation?) -> Void) {
        self.answer = answer
        locationManagerDidChangeAuthorization(manager)
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        guard answer != nil else { return }
        switch manager.authorizationStatus {
        case .notDetermined: manager.requestWhenInUseAuthorization()
        case .authorizedAlways, .authorizedWhenInUse: manager.requestLocation()
        default: finish(nil)
        }
    }

    private func finish(_ location: CLLocation?) {
        let callback = answer
        answer = nil
        callback?(location)
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) { finish(locations.last) }
    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) { finish(nil) }
}

struct ServiceScreen: View {
    private enum CoordinateField { case latitude, longitude }
    private struct ReminderPresentation: Identifiable {
        let id = UUID()
        let place: PlaceEntry?
        let date: String
    }

    let page: ServicePage
    let edition: Edition
    var release: Release?
    let editionActivation: Int
    @Binding var area: String
    @Binding var district: String
    let language: String
    let bulkyItem: String?
    var destination: DestinationRequest?
    @State private var handledDelivery: UUID?
    var onDestination: (PublicDestination) -> Void
    var isActive = true
    var showsCloseButton = true
    var onOpenHomeAction: (HomeAction) -> Void = { _ in }
    var onTrackPickup: ((PublicDestination) -> Void)?
    let onUpdate: (Release, Edition) -> Void

    @AppStorage("saved-stops") private var savedRaw = ""
    @AppStorage("saved-stop-names") private var savedNamesData = Data()
    @State private var savedPlaces: [SavedStop: PlaceEntry] = [:]
    @AppStorage("home-latitude") private var savedLat = ""
    @AppStorage("home-longitude") private var savedLon = ""
    @AppStorage("home-municipality") private var savedHomeMunicipality = ""
    @State private var lat = ""
    @State private var lon = ""
    @FocusState private var coordinateField: CoordinateField?
    @State private var agendaFocus: String?
    @State private var agenda: [AgendaDay] = []
    @State private var loadedAgendaKey: [String] = []
    @State private var region: RegionalDirectory?
    @State private var savedOnly = false
    @State private var directoryOrigin: Coordinates?
    @State private var truckQuery = ""
    @State private var truckFocus: TruckFix?
    @State private var pickDirectoryOrigin = false
    @State private var reviewedPickups: [PlaceEntry] = []
    private struct LoadedVisit {
        let key: [String]
        let detail: VisitDetail?
    }
    @State private var loadedVisit: LoadedVisit?
    @State private var directoryTotal = 0
    @State private var nextDirectoryDate: String?
    @State private var directoryPage: PlacePage?
    @State private var loadedDirectoryKey: [String]?
    @State private var loadingMorePlaces = false
    @State private var date = SortingStore.taiwanDate()
    @State private var stream = ""
    @State private var showsMinistry = false
    @State private var showsLocalServices = false
    @State private var ministryStop: String?
    @State private var placesKind = "schedule"
    @State private var binInventory: BinInventory?
    @SceneStorage("service.selectedPlace") private var selectedID: String?
    @State private var routeFilter = ""
    @State private var query = ""
    @State private var error: String?
    private enum HomeSettings: Int, Identifiable {
        case locality, point
        var id: Int { rawValue }
    }
    @State private var homeSettings: HomeSettings?
    @State private var manualCoordinates = false
    @State private var homeDraft = UUID()
    @State private var homeWidth: CGFloat = 0
    @State private var homeRadiusChanged = false
    @State private var activeFilter: PublicDestination?
    @State private var allDates = false
    @State private var showsFilters = false
    @State private var directoryError = false
    @State private var usingToday = true
    @State private var dateInput = ""
    @State private var showDateInput = false
    @State private var materialSummaries: [String: [String]] = [:]
    @State private var labelForFilter: BilingualText?
    @State private var activeSpot: String?
    @State private var reminderFirst = false

    @State private var showsAllPickups = false
    @State private var showsOtherPickups = false
    @State private var nearbyRadius = 100.0
    @State private var nearbySortByDistance = false
    @State private var nearbyShowsPast = true
    @State private var nearbyLimit = 50
    @State private var walkingFix: CLLocation?
    @State private var showsWalkingOptions = false
    @State private var requestingWalkOrigin = false
    @State private var walkingLocationUnavailable = false
    @State private var homeProblem: String?
    @State private var localityProblem: String?
    @ObservedObject private var foregroundAlerts = ForegroundAlerts.shared
    @State private var trackerLead: UInt32 = 5
    @State private var trackerMessage = ""
    @State private var trackableTime: String?
    @State private var trackerAlert = false
    @State private var reminderPresentation: ReminderPresentation?
    @State private var downloading = false
    @State private var downloadedArea: String?
    @State private var allSources = false
    @State private var loadedSources: [PublishedSource] = []
    @State private var daySources: [String: PublishedSource] = [:]
    @State private var usingBundledSourceDates = false
    @State private var bulky: BulkyGuide?
    @State private var bulkyType: String?
    @State private var nearbyResult: NearbyResult?
    @State private var nearbySelection: PickupSelection?
    @State private var laterPickup: (key: [String], day: String, visit: VisitEntry)?
    @State private var homeMinute = SortingStore.taiwanMinute()
    @State private var nearbyRegions: [String: RegionalDirectory] = [:]
    @State private var nearbyRegionEdition: [String] = []
    @State private var missingTimetables: [String] = []
    @State private var loadingTimetables = false
    @State private var nearbyRetry = 0
    @State private var legacyHomeKey: [String] = []
    @State private var computedPreviewKey: [String] = []
    @State private var map = false
    @State private var placesMapMounted = false
    @State private var trackedMapPlace: String?
    @State private var address = ""
    @State private var addressMatches: [AddressMatch] = []
    @State private var homeMap: MapCameraPosition = .region(MKCoordinateRegion(
        center: CLLocationCoordinate2D(latitude: 23.7, longitude: 120.9),
        span: MKCoordinateSpan(latitudeDelta: 3.5, longitudeDelta: 3)))
    @State private var mapBounds: Bounds?
    @State private var mapTilesUnavailable = false
    @State private var visible: [PlaceEntry] = []
    @State private var path: RoutePath?
    @State private var boundaries: BoundaryIndex?
    @State private var fleet = FleetState()
    @State private var citySnapshot: CityFleetSnapshot?
    @State private var cityAssessment: CityFleetAssessment?
    @State private var cityVisitOpenedMs: Int64 = 0
    @State private var observedStop: TruckFix?
    @State private var chiayiObservation: ChiayiObservation?
    @State private var lineObservation: StopLineObservation?
    @State private var assignedObservation: StopLineObservation?
    @StateObject private var connectivity = Connectivity()
    @Environment(\.colorScheme) private var wasteScheme
    @Environment(\.dynamicTypeSize) private var textSize
    @Environment(\.scenePhase) private var scenePhase
    @StateObject private var walkLocation = ForegroundLocation()
    @StateObject private var location = ForegroundLocation()
    @Environment(\.dismiss) private var dismiss

    private func t(_ zh: String, _ en: String) -> String { language == "en" ? en : zh }
    private func local(_ text: BilingualText) -> String { t(text.zh, text.en) }
    private var showsTimetable: Bool { placesKind == "schedule" }
    private var discoveryContext: DirectoryContext {
        let target = activeFilter
        return DirectoryContext(cityName: edition.municipalities().first(where: { $0.id == area })?.name.zh ?? "",
            village: target?.area == area ? (target?.village ?? "") : "",
            days: Data(target?.area == area ? (target?.days ?? "").split(separator: ",").compactMap { UInt8($0) } : []),
            savedOnly: savedOnly, saved: saved.filter { $0.area == area }.map(\.id),
            today: SortingStore.taiwanDate(), minute: UInt16(homeMinute), origin: directoryOrigin)
    }
    private var directoryFilters: [String] {
        [page.rawValue, area, district, release?.id() ?? "", region?.editionId() ?? "",
         query, placesKind, date, stream, routeFilter, String(describing: binInventory),
         String(savedOnly), savedRaw, activeFilter?.days ?? "", activeFilter?.village ?? "", String(allDates),
         String(describing: directoryOrigin)]
    }
    private var directoryKey: [String] {
        directoryFilters + [showsTimetable && !allDates && date == SortingStore.taiwanDate() ? String(homeMinute) : ""]
    }
    private var visitRequestKey: [String] {
        guard page == .places, showsTimetable, let selectedID else { return [] }
        return visitKey(for: selectedID)
    }
    private func visitKey(for id: String) -> [String] {
        [id, area, date, stream, activeFilter?.days ?? "", region?.editionId() ?? ""]
    }
    private var currentDirectoryPage: PlacePage? { loadedDirectoryKey == directoryFilters ? directoryPage : nil }
    private var directory: [PlaceEntry] { currentDirectoryPage?.rows ?? [] }
    private var trackedStop: PublicDestination? {
        guard destination?.tracksPickup == true, let target = destination?.target,
              target.area == area, target.id == selectedID, target.date == date, target.kind == .stop else { return nil }
        return target
    }
    private var placesMapVisible: Bool {
        guard isActive, page == .places, showsTimetable else { return false }
        if let selectedID, trackedMapPlace == area + ":" + selectedID { return date == SortingStore.taiwanDate() }
        guard !allDates && date == SortingStore.taiwanDate() else { return false }
        if !routeFilter.isEmpty && (area != "new-taipei" || date != SortingStore.taiwanDate() || !["", "general", "garbage"].contains(stream)) { return false }
        return map && placesMapMounted
    }
    private var title: String {
        switch page {
        case .home: t("首頁", "Home")
        case .agenda: t("收運日程", "Collection agenda")
        case .places: t("查詢地點", "Find a place")
        case .bulky: t("大型廢棄物", "Bulky waste")
        case .sources: t("資料來源與授權", "Sources & licenses")
        case .data: t("離線資料", "Offline data")
        }
    }
    private var request: Context {
        Context(area: area, date: date, district: district.isEmpty ? nil : district, village: nil)
    }
    private var saved: [SavedStop] {
        savedRaw.split(separator: "\n").compactMap { value in
            let fields = value.split(separator: ":", maxSplits: 1)
            guard fields.count == 2 else { return nil }
            return SavedStop(area: String(fields[0]), id: String(fields[1]))
        }
    }
    private var savedNames: [String: String] {
        (try? JSONDecoder().decode([String: String].self, from: savedNamesData)) ?? [:]
    }
    private var home: Coordinates? {
        guard let lat = Double(savedLat), let lon = Double(savedLon) else { return nil }
        return Coordinates(lat: lat, lon: lon)
    }
    private var draftHome: Coordinates? {
        guard let latitude = Double(lat.trimmingCharacters(in: .whitespacesAndNewlines)),
              let longitude = Double(lon.trimmingCharacters(in: .whitespacesAndNewlines)),
              abs(latitude) <= 90, abs(longitude) <= 180 else { return nil }
        return Coordinates(lat: latitude, lon: longitude)
    }
    private var previewKey: [String] {
        [area, district, release?.id() ?? "", String(editionActivation), date, savedRaw, savedLat, savedLon, savedHomeMunicipality]
    }

    private var serviceContent: some View {
        Group {
            if page == .places {
                directoryScreen
            } else if page == .agenda {
                ReadingPanes {
                    NavigationStack { agendaDates }
                } detail: {
                    NavigationStack { agendaDetail }
                } compact: {
                    NavigationStack { serviceList }
                }
            } else {
                NavigationStack {
                    serviceList
                }
            }
        }
        .sheet(item: $homeSettings, onDismiss: { homeDraft = UUID() }) { settings in
            NavigationStack {
                Form {
                    if settings == .locality {
                        localityControls
                        Section {
                            Button(t("使用目前位置", "Use current location")) { locateCollectionArea() }
                            Button(t("搜尋或在地圖上設定住家位置", "Search or pin your home location")) { startHomeDraft() }
                            if let localityProblem { Text(localityProblem).foregroundStyle(.secondary) }
                        }
                    }
                    else { homePointControls }
                }
                .safeAreaInset(edge: .bottom, spacing: 0) {
                    if settings == .point { homePointActions }
                }
                .navigationTitle(settings == .locality ? t("收運地區", "Collection area") : t("住家位置", "Home location"))
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button(settings == .point ? t("取消", "Cancel") : t("完成", "Done")) {
                            homeDraft = UUID()
                            homeSettings = nil
                        }
                        .accessibilityIdentifier("home-settings-done")
                    }
                }
            }
        }
        .sheet(item: $reminderPresentation) { presentation in
            ReminderPanel(place: presentation.place, date: presentation.date,
                language: language, region: region, release: release, edition: edition) {
                reminderPresentation = nil
                onDestination($0)
                downloadEdition(municipality: $0.area)
            }
        }
    }

    private var serviceLifecycle: some View {
        serviceContent
        .sheet(isPresented: $trackerAlert) {
            NavigationStack {
                ScrollView {
                    WasteText(trackerMessage)
                        .frame(maxWidth: .infinity, alignment: .leading).padding()
                }
                .navigationTitle(t("即將收運", "Pickup approaching"))
                .navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .confirmationAction) { Button(t("完成", "Done")) { trackerAlert = false } } }
            }
            .presentationDetents([.medium, .large])
        }
        .task(id: [String(foregroundAlerts.rows.first?.due ?? 0), String(page == .places && isActive && scenePhase == .active)]) {
            guard page == .places, isActive, scenePhase == .active, let due = foregroundAlerts.rows.first?.due else { return }
            let delay = Double(due) - Date.now.timeIntervalSince1970
            do { if delay > 0 { try await Task.sleep(for: .seconds(delay)) } } catch { return }
            let labels = await foregroundAlerts.dueLabels(release: release)
            if !Task.isCancelled, !labels.isEmpty { trackerMessage = labels.joined(separator: "\n"); trackerAlert = true }
        }
        .task(id: [region?.editionId() ?? "", selectedID ?? "", area, date, placesKind]) {
            trackableTime = nil
            guard page == .places, placesKind == "schedule", let id = selectedID, let region, region.area() == area else { return }
            let day = date
            let call = await Task.detached(priority: .utility) {
                try? region.reminderWeek(kind: "stop", id: id, date: day).first?.calls.first { $0.id == id }?.time
            }.value
            if !Task.isCancelled { trackableTime = call }
        }
        .onAppear {
            updateToday()
            lat = savedLat
            lon = savedLon
        }
        .onChange(of: isActive) { _, active in
            if active { updateToday() }
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { updateToday() }
        }
        .onReceive(NotificationCenter.default.publisher(for: UIApplication.significantTimeChangeNotification)) { _ in updateToday() }
        .task(id: dayCitationURLs + [release?.id() ?? "", String(connectivity.online)]) {
            await loadDaySources()
        }
        .onChange(of: destination?.delivery, initial: true) { _, _ in applyDestination() }
        .onChange(of: activeFilter, initial: true) { _, target in
            labelForFilter = nil
            if let target, let id = target.item {
                let context = Context(area: target.area, date: target.date ?? SortingStore.taiwanDate(),
                                      district: target.district, village: target.village)
                labelForFilter = try? edition.guidance(item: id, context: context, condition: target.condition).item.name
            }
        }
        .onChange(of: area) { _, _ in
            downloadedArea = nil
            error = nil
            region = nil
            mapBounds = nil
            visible = []
        }
    }

    private var serviceData: some View {
        serviceLifecycle
        // The detail's NavigationStack can be replaced while a device is folding.
        // Keep the timetable and its request alive until the stop or filters change.
        .task(id: visitRequestKey) {
            guard page == .places, showsTimetable, let id = selectedID,
                  let region, region.area() == area else { return }
            let key = visitRequestKey
            let day = date, material = stream, days = discoveryContext.days
            let result = await Task.detached {
                region.visitDetail(id: id, date: day, stream: material, days: days)
            }.value
            guard !Task.isCancelled, key == visitRequestKey else { return }
            loadedVisit = LoadedVisit(key: key, detail: result)
        }
        .task(id: previewKey) {
            await load()
        }
        .task(id: nearbyLoadKey) {
            if page == .home, isActive, scenePhase == .active { await loadNearby() }
        }
        .task(id: laterPickupKey) { await loadLaterPickup() }
        .task(id: [.home, .agenda, .places].contains(page) && isActive && scenePhase == .active) {
            guard [.home, .agenda, .places].contains(page), isActive, scenePhase == .active else { return }
            while !Task.isCancelled {
                updateToday()
                let delay = 60 - Date.now.timeIntervalSince1970.truncatingRemainder(dividingBy: 60)
                do { try await Task.sleep(for: .seconds(delay)) } catch { return }
            }
        }
        .task(id: [savedRaw, release?.id() ?? "", String(editionActivation)]) {
            guard page == .home else { return }
            let favorites = saved
            let places = await Task.detached(priority: .utility) { [release] in
                var found: [SavedStop: PlaceEntry] = [:]
                for (city, stops) in Dictionary(grouping: favorites, by: \.area) {
                    guard let directory = try? release?.region(area: city) else { continue }
                    for stop in stops {
                        found[stop] = directory.place(kind: "schedule", id: stop.id)
                    }
                }
                return found
            }.value
            if !Task.isCancelled { savedPlaces = places }
        }
        .task(id: [area, district, region?.editionId() ?? "", bulkyType ?? bulkyItem ?? ""]) {
            guard page == .bulky, let region, region.area() == area else {
                bulky = nil
                return
            }
            let selected = bulkyType ?? bulkyItem
            let district = district
            let result = try? await Task.detached(priority: .userInitiated) {
                try region.bulkyFor(district: district, item: selected)
            }.value
            if !Task.isCancelled { bulky = result }
        }
        .task(id: directoryKey) {
            await reloadDirectory()
        }
        .task(id: [area, String(placesMapVisible), String(connectivity.online), String(scenePhase == .active), region?.editionId() ?? "", region?.area() ?? ""]) {
            fleet = FleetState(status: connectivity.online ? "official" : "offline")
            if placesMapVisible, connectivity.online, scenePhase == .active,
               let region, region.area() == area, let feed = region.fleetFeed() {
                await FleetClient.watch(area: area, feed: feed) { value in fleet = value }
            }
        }
        .task(id: [area, selectedID ?? "", date, stream, String(connectivity.online), String(scenePhase == .active), String(placesMapVisible),
                   region?.editionId() ?? "", region?.area() ?? ""]) {
            citySnapshot = nil
            cityAssessment = nil
            cityVisitOpenedMs = Int64(Date.now.timeIntervalSince1970 * 1000)
            if area == "kaohsiung", placesMapVisible, connectivity.online, scenePhase == .active,
               let region, region.area() == area, let selectedID {
                await FleetClient.cityReports(region: region, id: selectedID, date: date, stream: stream) { citySnapshot = $0 }
            }
        }
        .task(id: [area, selectedID ?? "", date, stream, String(citySnapshot?.receivedMs() ?? 0),
                   String(cityVisitOpenedMs), String(fleet.report?.retrievedMs ?? 0), String(scenePhase == .active),
                   String(placesMapVisible), String(connectivity.online)]) {
            cityAssessment = nil
            guard placesMapVisible, connectivity.online, scenePhase == .active, area == "kaohsiung",
                  let region, let selectedID, let citySnapshot else { return }
            let day = date
            let material = stream
            let reports = fleet.history.filter { $0.retrievedMs >= cityVisitOpenedMs }.map(\.fresh)
            while !Task.isCancelled {
                let now = Int64(Date.now.timeIntervalSince1970 * 1000)
                let assessment = await Task.detached(priority: .utility) {
                    region.cityAssessment(id: selectedID, date: day, stream: material, snapshot: citySnapshot,
                                          reports: reports, now: now)
                }.value
                guard !Task.isCancelled else { return }
                cityAssessment = assessment
                guard assessment != nil else { return }
                do { try await Task.sleep(for: .seconds(15)) } catch { return }
            }
        }
        .task(id: [area, selectedID ?? "", date, stream, String(placesMapVisible), String(connectivity.online),
                   String(scenePhase == .active), region?.editionId() ?? "", region?.area() ?? ""]) {
            lineObservation = nil
            if area == "new-taipei", placesMapVisible, connectivity.online, scenePhase == .active,
               let region, region.area() == area, let selectedID {
                await FleetClient.watchLine(region: region, id: selectedID, date: date, stream: stream) { lineObservation = $0 }
            }
        }
        .task(id: [area, selectedID ?? "", date, stream, String(fleet.report?.retrievedMs ?? 0),
                   String(placesMapVisible), String(connectivity.online), String(scenePhase == .active)]) {
            observedStop = nil
            assignedObservation = nil
            chiayiObservation = nil
            guard placesMapVisible, connectivity.online, scenePhase == .active,
                  let region, let selectedID, let report = fleet.report else { return }
            let day = date
            let material = stream
            if area == "tainan" {
                let history = fleet.history.map(\.fresh)
                while !Task.isCancelled {
                    let now = Int64(Date.now.timeIntervalSince1970 * 1000)
                    let result = await Task.detached(priority: .utility) {
                        region.assignedLineObservation(id: selectedID, date: day, stream: material, reports: history, now: now)
                    }.value
                    guard !Task.isCancelled else { return }
                    assignedObservation = result
                    guard result != nil else { return }
                    do { try await Task.sleep(for: .seconds(15)) } catch { return }
                }
            } else if area == "chiayi-city" {
                let history = fleet.history.map(\.fresh)
                while !Task.isCancelled {
                    let now = Int64(Date.now.timeIntervalSince1970 * 1000)
                    let result = await Task.detached(priority: .utility) {
                        region.chiayiObservation(id: selectedID, date: day, stream: material, reports: history, now: now)
                    }.value
                    guard !Task.isCancelled else { return }
                    chiayiObservation = result
                    guard result != nil else { return }
                    do { try await Task.sleep(for: .seconds(15)) } catch { return }
                }
            } else if area != "new-taipei", area != "kaohsiung" {
                while !Task.isCancelled {
                    let now = Int64(Date.now.timeIntervalSince1970 * 1000)
                    let result = await Task.detached(priority: .utility) {
                        region.observedStop(id: selectedID, date: day, stream: material, fixes: report.fresh, now: now)
                    }.value
                    guard !Task.isCancelled else { return }
                    observedStop = result
                    do { try await Task.sleep(for: .seconds(15)) } catch { return }
                }
            }
        }
    }

    var body: some View {
        serviceData
        .task(id: [routeFilter, date, stream, region?.editionId() ?? "", area]) {
            guard !routeFilter.isEmpty, let region, region.area() == area else { path = nil; return }
            let route = routeFilter
            let day = date
            let stream = stream
            let readShape: @Sendable () throws -> RoutePath = {
                try region.officialRoutePath(route: route, date: day, stream: stream)
            }
            var computed: RoutePath?
            if let asset = region.shapeAsset(route: route, date: day, stream: stream) {
                computed = try? await Task.detached(priority: .userInitiated, operation: readShape).value
                if computed == nil && !Task.isCancelled {
                    try? await EditionClient.local().prepare(region.editionRelease(), id: asset)
                    computed = try? await Task.detached(priority: .userInitiated, operation: readShape).value
                }
            }
            if computed == nil && !Task.isCancelled {
                computed = await Task.detached(priority: .userInitiated) { region.routePath(route: route) }.value
            }
            if !Task.isCancelled { path = computed }
        }
        .task(id: [mapBounds?.south, mapBounds?.north, mapBounds?.west, mapBounds?.east]) { await loadMap() }
    }

    private func applyDestination() {
        guard let destination, destination.delivery != handledDelivery else { return }
        handledDelivery = destination.delivery
        guard page == .places || page == .agenda else { return }
        if page == .places {
            // A handoff owns the filters it specifies. Never inherit a previous search.
            resetDirectory()
            mapBounds = nil
            truckFocus = nil
            showsFilters = false
            allDates = false
            usingToday = destination.target?.date == nil
            activeFilter = destination.target.flatMap {
                ($0.item != nil || $0.days != nil || $0.village != nil) ? $0 : nil
            }
            map = destination.showsPlacesMap
        }
        guard let target = destination.target else {
            changePlaceKind("schedule")
            selectedID = nil
            routeFilter = ""
            query = ""
            date = SortingStore.taiwanDate()
            stream = ""
            if destination.showsPlacesMap { map = true }
            return
        }
        if target.kind == .stop && target.id.hasPrefix("ministry-") {
            date = target.date ?? SortingStore.taiwanDate()
            stream = target.stream ?? ""
            ministryStop = target.id
            showsMinistry = true
            selectedID = nil
            return
        }
        if target.kind == .agenda {
            agendaFocus = target.date ?? SortingStore.taiwanDate()
            return
        }
        date = target.date ?? SortingStore.taiwanDate()
        stream = target.stream == "general" ? "garbage" : target.stream ?? ""
        placesKind = target.kind == .facility ? "facilities" : "schedule"
        if target.kind == .places {
            placesKind = target.id
            query = ""
            if region?.area() != target.area && connectivity.online {
                let selectedArea = target.area
                Task {
                    let installed = await Task.detached { [release] in try? release?.region(area: selectedArea) }.value
                    if installed == nil, area == selectedArea, !downloading { downloadEdition(municipality: selectedArea) }
                }
            }
        }
        if target.kind == .route || target.kind == .places {
            selectedID = nil
        } else {
            selectPlace(target.id)
        }
        routeFilter = target.kind == .route ? target.id : ""
    }

    private var serviceList: some View {
        ScrollViewReader { proxy in
        List {
            if page != .home { localityControls }
            if let error { Text(error).accessibilityAddTraits(.updatesFrequently) }
            downloadConfirmation
            switch page {
            case .home: homeSections { proxy.scrollTo("saved-stop-list-title", anchor: .top) }
            case .agenda: agendaRows(paired: false, proxy: proxy)
            case .bulky: bulkySections
            case .sources: sourceSections
            case .data: editionSection
            case .places: EmptyView()
            }
        }
        .task(id: [agendaFocus ?? "", agenda.first?.date ?? ""]) {
            guard page == .agenda, let agendaFocus, agenda.contains(where: { $0.date == agendaFocus }) else { return }
            await Task.yield()
            proxy.scrollTo(agendaFocus, anchor: .top)
        }
        }
        .scrollContentBackground(.hidden)
        .background(EliseAppearance.paper)
        .listSectionSpacing(page == .home ? .compact : .default)
        .contentMargins(.top, page == .home ? 4 : nil, for: .scrollContent)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width in
            if page == .home { homeWidth = width }
        }
        .navigationDestination(isPresented: $showsAllPickups) { allHomePickups }
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(page == .home || page == .bulky ? .inline : .automatic)
        .toolbar {
            if showsCloseButton { ToolbarItem(placement: .cancellationAction) { close } }
            if page == .bulky { ToolbarItem(placement: .principal) { WasteText(title, stream: "bulky").font(.headline).accessibilityAddTraits(.isHeader) } }
            if page == .home {
                ToolbarItem(placement: .principal) { EliseAppearance.Wordmark() }
                ToolbarItem(placement: .topBarTrailing) {
                    Button(language == "en" ? "繁中" : "English") { onOpenHomeAction(.language) }
                        .accessibilityLabel(language == "en" ? "切換為繁體中文" : "Switch to English")
                        .accessibilityIdentifier("home-language")
                }
            }
        }
    }

    private var focusedDay: AgendaDay? {
        agenda.first { $0.date == agendaFocus } ?? agenda.first
    }

    private var agendaDates: some View {
        ScrollViewReader { proxy in
            List { agendaRows(paired: true, proxy: proxy) }
                .listSectionSpacing(.compact)
                .contentMargins(.top, 8, for: .scrollContent)
                .scrollContentBackground(.hidden)
                .background(EliseAppearance.paper)
                .navigationTitle(title)
                .navigationBarTitleDisplayMode(.inline)
                // Keep the selected day visible on handoff and when a split view reopens.
                // Tapping an ordinary row should leave the rest of the week in place.
                .task(id: [destination?.target?.date ?? "", agenda.first?.date ?? ""]) {
                    await Task.yield()
                    if let selected = focusedDay, selected.date != agenda.first?.date {
                        proxy.scrollTo(selected.date, anchor: .center)
                    }
                }
        }
    }

    @ViewBuilder private func agendaRows(paired: Bool, proxy: ScrollViewProxy) -> some View {
        if let first = agenda.first, let last = agenda.last {
            let months = Array(Set(agenda.map { String($0.date.prefix(7)) })).sorted()
            let selected = focusedDay?.date
            Text(first.date + " – " + last.date + " · " + t("臺灣時間", "Taiwan time"))
                .font(paired ? .subheadline : .body)
            MaterialRowLayout(spacing: 8, rowSpacing: 5) {
                ForEach(months, id: \.self) { month in
                    EliseChoice(option: WasteOption(month, agendaMonth(month)),
                                selected: paired && selected?.hasPrefix(month) == true) {
                        agendaFocus = agenda.first { $0.date.hasPrefix(month) }?.date
                        if let agendaFocus { proxy.scrollTo(agendaFocus, anchor: .top) }
                    }
                }
            }
            .listRowBackground(EliseAppearance.surface)
            ForEach(months, id: \.self) { month in
                Section {
                    ForEach(agenda.filter { $0.date.hasPrefix(month) }, id: \.date) { day in
                        if paired {
                            agendaChoice(day, selected: day.date == selected)
                                .id(day.date)
                        } else {
                            VStack(alignment: .leading) {
                                dayRow(day)
                                agendaActions(day)
                            }
                            .id(day.date)
                            .listRowBackground(day.date == date ? EliseAppearance.tintedSurface : EliseAppearance.surface)
                        }
                    }
                } header: { homeHeader(agendaMonth(month)) }
            }
        }
    }

    private func agendaChoice(_ day: AgendaDay, selected: Bool) -> some View {
        Button { agendaFocus = day.date } label: {
            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    Text(verbatim: SortingStore.shortDay(day.date, language: language)).font(.headline)
                    if day.date == date { Text(t("今天", "Today")).font(.caption.bold()).foregroundStyle(.tint) }
                    Spacer()
                    if selected { Image(systemName: "checkmark").foregroundStyle(.tint).accessibilityHidden(true) }
                }
                daySummary(day).font(.subheadline)
            }
            .frame(minHeight: 44, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .listRowBackground(selected ? EliseAppearance.tintedSurface : EliseAppearance.surface)
        .accessibilityIdentifier("agenda-date-" + day.date)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    private var agendaDetail: some View {
        List {
            localityControls
            if let error { Text(error).accessibilityAddTraits(.updatesFrequently) }
            downloadConfirmation
            if let day = focusedDay {
                Section {
                    dayRow(day, expanded: true)
                    agendaActions(day)
                }
                .id(day.date)
                .listRowBackground(EliseAppearance.surface)
                Section(t("收運詳情", "Collection details")) { dayDetails(day) }
            }
        }
        .scrollContentBackground(.hidden)
        .background(EliseAppearance.paper)
        .contentMargins(.top, 8, for: .scrollContent)
        .listSectionSpacing(.compact)
        .navigationTitle(t("當日收運", "Daily collection"))
        .navigationBarTitleDisplayMode(.inline)
    }

    @ViewBuilder private func agendaActions(_ day: AgendaDay) -> some View {
        Button(t("查詢當日站點", "Check stops for this day")) {
            onDestination(agendaDestination(day.date, kind: .places, id: "schedule"))
        }
        .buttonStyle(.borderless)
        .accessibilityIdentifier("agenda-find-stops-" + day.date)
        if let link = ShareRouting.link(destination: agendaDestination(day.date, kind: .agenda, id: "day")),
           let url = URL(string: link) {
            ShareLink(item: url) { Label(t("分享日期", "Share day"), systemImage: "square.and.arrow.up") }
                .buttonStyle(.borderless)
        }
    }

    private func agendaDestination(_ day: String, kind: DestinationKind, id: String) -> PublicDestination {
        PublicDestination(area: area, kind: kind, id: id, date: day, stream: nil, language: language,
                          district: district.isEmpty ? nil : district)
    }

    private func updateToday() {
        let now = Date.now
        if page == .places {
            homeMinute = SortingStore.taiwanMinute(at: now)
            if usingToday { date = SortingStore.taiwanDate(at: now) }
        }
        if page == .home || page == .agenda { date = SortingStore.taiwanDate(at: now) }
        if page == .home {
            let minute = SortingStore.taiwanMinute(at: now)
            if minute != homeMinute {
                homeMinute = minute
                nearbySelection = currentNearby?.clock.atMinute(minute: UInt16(minute))
            }
        }
    }

    private var close: some View {
        Button {
            dismiss()
        } label: {
            if textSize.isAccessibilitySize {
                Image(systemName: "xmark")
                    .frame(minWidth: 44, minHeight: 44)
                    .contentShape(Rectangle())
            } else {
                Text(t("完成", "Done"))
            }
        }
        .accessibilityLabel(t("完成", "Done"))
    }

    private var localityControls: some View {
        Section {
            WastePicker(title: t("縣市", "Municipality"),
                options: edition.municipalities().map { WasteOption($0.id, local($0.name)) },
                selection: Binding(get: { area }, set: { selected in
                    guard selected != area else { return }
                    if page == .places { resetDirectory() }
                    area = selected
                    selectedID = nil
                    routeFilter = ""
                }))
            .listRowInsets(EdgeInsets(top: 3, leading: 18, bottom: 3, trailing: 18))
            .accessibilityIdentifier("service-municipality")
            .accessibilityValue(edition.municipalities().first { $0.id == area }.map { local($0.name) } ?? area)
            if page != .bulky || bulky?.hideDistrict != true {
                WastePicker(title: t("行政區", "District"),
                    options: [WasteOption("", t("全部", "All"))] + edition.districts(area: area).map { WasteOption($0.id, local($0.name)) },
                    selection: Binding(get: { district }, set: { value in
                        if page == .places && value != district {
                            activeFilter = nil
                            selectedID = nil
                            routeFilter = ""
                        }
                        district = value
                    }))
                .listRowInsets(EdgeInsets(top: 3, leading: 18, bottom: 3, trailing: 18))
                .accessibilityIdentifier("service-district")
                .accessibilityValue(edition.districts(area: area).first { $0.id == district }.map { local($0.name) } ?? t("全部", "All"))
            }
        }
    }

    private var directoryScreen: some View {
        let path = Binding(get: { selectedID.map { [$0] } ?? [] }, set: { selectedID = $0.last })
        return ReadingPanes {
            NavigationStack { directoryList(paired: true) }
        } detail: {
            NavigationStack(path: path) {
                List { matchingPlaces }
                    .contentMargins(.top, 8, for: .scrollContent)
                    .scrollContentBackground(.hidden)
                    .background(EliseAppearance.paper)
                    .navigationTitle(t("查詢結果", "Results"))
                    .navigationBarTitleDisplayMode(.inline)
                    .navigationDestination(for: String.self) { id in
                        detail(id)
                            .contentMargins(.top, 8, for: .scrollContent)
                    }
            }
        } compact: {
            NavigationStack(path: path) {
                directoryList(paired: false)
                    .navigationDestination(for: String.self) { id in detail(id) }
            }
        }
    }

    @ViewBuilder private func pickupLinks(_ actions: [PickupHandoff]) -> some View {
        ForEach(actions, id: \.url) { action in
            VStack(alignment: .leading) {
                sourceLink(action.url, local(action.title))
                if let note = action.note { WasteText(local(note)).font(.footnote) }
            }
        }
    }

    private func directoryList(paired: Bool) -> some View {
        ScrollViewReader { proxy in
        List {
            if region?.area() == area {
                placeTypes
                if region?.hasPlaceDirectory(kind: placesKind) == true {
                    placeSearch(paired: paired)
                }
            }
            localityControls
            if let error { Text(error) }
            downloadConfirmation
            if let cachedRegion = region, cachedRegion.area() == area,
               cachedRegion.hasPlaceDirectory(kind: placesKind) {
                directoryControls
            }
            Button { ministryStop = nil; showsMinistry = true } label: {
                pickupLabel(t("環境部路線班表", "Ministry timetables"), "list.bullet.rectangle")
                    .frame(minHeight: 44, alignment: .leading)
            }
            .accessibilityIdentifier("ministry-directory")
            .sheet(isPresented: $showsMinistry) {
                MinistryRoutes(edition: edition, release: release, region: region, area: area,
                    cityName: edition.municipalities().first(where: { $0.id == area })?.name.zh ?? "",
                    initialStop: ministryStop, initialDistrict: district,
                    itemDays: discoveryContext.days,
                    language: language, date: selectedDay, material: materialSelection) { id in
                    changePlaceKind("schedule")
                    selectedID = id
                }
            }
            disclosureToggle(t("地方清運服務", "Local pickup services"), "building.2", $showsLocalServices,
                             "local-pickup-services")
            if showsLocalServices {
                pickupLinks(edition.pickupServices(area: area, district: district))
            }
            if !paired { matchingPlaces }
        }
        .contentMargins(.top, paired ? 8 : nil, for: .scrollContent)
        .listSectionSpacing(paired ? .compact : .default)
        .onChange(of: map) { _, shown in
            if shown { Task { @MainActor in await Task.yield(); proxy.scrollTo("place-map-control", anchor: .top) } }
        }
        .scrollDismissesKeyboard(.interactively)
        }
        .scrollContentBackground(.hidden)
        .background(EliseAppearance.paper)
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { if showsCloseButton { ToolbarItem(placement: .cancellationAction) { close } } }
    }

    @ViewBuilder private var matchingPlaces: some View {
        if let cachedRegion = region, cachedRegion.area() == area {
            let hasDirectory = cachedRegion.hasPlaceDirectory(kind: placesKind)
            // Keep the count and timestamp together as the result rows grow with Dynamic Type.
            if hasDirectory, currentDirectoryPage != nil {
                VStack(alignment: .leading, spacing: 4) {
                    Text(t("符合地點", "Matching places") + " · " + String(directoryTotal))
                        .font(.footnote)
                    regionalEditionStatus
                }
                .fixedSize(horizontal: false, vertical: true)
            } else {
                regionalEditionStatus
            }
            if hasDirectory { directoryResults } else { placeDirectoryFallback }
        } else {
            Section(t("附近收運地點", "Nearby pickup places")) {
                if let city = edition.municipalities().first(where: { $0.id == area }),
                   let tracker = URL(string: city.trackerUrl), tracker.scheme == "https" {
                    Link(destination: tracker) {
                        Label(t("查看官方清運查詢", "Open the official pickup guide"), systemImage: "arrow.up.right.square")
                    }
                }
                Text(t("下載所選縣市的班表，即可離線搜尋地址、查看路線與收藏站點。",
                       "Download the local timetable to find addresses, browse routes and save stops offline."))
                    .font(.subheadline).foregroundStyle(.secondary)
                downloadEditionButton
            }
        }
    }

    @ViewBuilder private var placeDirectoryFallback: some View {
        if let fallback = edition.placeDirectoryFallback(area: area, kind: placesKind) {
            WasteText(local(fallback.message))
            sourceLink(fallback.url, local(fallback.label))
        }
    }

    private var placeTypes: some View {
        MaterialRowLayout(spacing: 8, rowSpacing: 6) {
            ForEach([
                WasteOption("schedule", t("垃圾車站點", "Pickup stops")),
                WasteOption("facilities", t("定點收運", "Timed drop-offs")),
                WasteOption("bins", t("公共垃圾桶", "Public bins")),
                WasteOption("clothing_bins", t("舊衣回收箱", "Clothing bins"))
            ]) { option in
                EliseChoice(option: option, selected: placesKind == option.id) { changePlaceKind(option.id) }
                    .accessibilityIdentifier("place-type-" + option.id)
            }
        }
        .listRowBackground(EliseAppearance.surface)
    }

    private var selectedDay: Binding<String> {
        Binding(get: { date }, set: { value in
            guard PickupDateField.isValid(value) else { return }
            date = value
            dateInput = value
            usingToday = false
        })
    }

    private var materialSelection: Binding<String> {
        Binding(get: { stream }, set: { value in
            if stream != value {
                stream = value
                activeFilter = nil
            }
        })
    }

    private var filterCount: Int {
        [savedOnly && showsTimetable, !stream.isEmpty && showsTimetable,
         directoryOrigin != nil, !routeFilter.isEmpty, activeFilter != nil, binInventory != nil]
            .filter { $0 }.count
    }

    private func resetDirectory() {
        activeFilter = nil
        query = ""
        truckQuery = ""
        savedOnly = false
        routeFilter = ""
        stream = ""
        directoryOrigin = nil
        pickDirectoryOrigin = false
        binInventory = nil
        selectedID = nil
        showDateInput = false
        visible = []
    }

    private func placeSearch(paired: Bool) -> some View {
        let title = t("搜尋地址或路線", "Search address or route")
        let prompt = paired ? t("地址或路線", "Address or route") : title
        return HStack {
            Image(systemName: "magnifyingglass").foregroundStyle(.secondary).accessibilityHidden(true)
            TextField(textSize.isAccessibilitySize ? t("搜尋", "Search") : prompt, text: Binding(get: { query }, set: {
                if query != $0 { selectedID = nil }
                query = $0
            }))
                .frame(minHeight: 44).submitLabel(.search)
                .accessibilityLabel(title)
                .accessibilityIdentifier("place-query")
            if !query.isEmpty {
                Button { selectedID = nil; query = "" } label: {
                    Image(systemName: "xmark.circle.fill").frame(minWidth: 44, minHeight: 44)
                }.buttonStyle(.borderless).accessibilityLabel(t("清除搜尋", "Clear search"))
            }
        }
    }

    @ViewBuilder private var itemRestriction: some View {
        if let target = activeFilter {
            let labels = language == "en" ? ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
                : ["週一", "週二", "週三", "週四", "週五", "週六", "週日"]
            let days = discoveryContext.days.compactMap { (1...7).contains($0) ? labels[Int($0) - 1] : nil }
            let parts = [labelForFilter.map(local) ?? target.item, target.village, days.joined(separator: " / ")]
                .compactMap { $0 }.filter { !$0.isEmpty }
            Button { activeFilter = nil } label: {
                HStack {
                    WasteText(parts.joined(separator: " · "))
                    Spacer()
                    Image(systemName: "xmark.circle").accessibilityHidden(true)
                }.frame(minHeight: 44).contentShape(Rectangle())
            }
            .accessibilityHint(t("移除物品篩選", "Remove item filter"))
            .accessibilityIdentifier("place-item-filter")
        }
    }

    @ViewBuilder private var directoryControls: some View {
        if showsTimetable {
            if !allDates {
                PickupDateField(value: selectedDay, language: language)
            }
            Button {
                allDates.toggle()
                date = SortingStore.taiwanDate()
                dateInput = date
                usingToday = true
                selectedID = nil
            } label: {
                Text(allDates ? t("今天", "Today") : t("不限日期", "All dates"))
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(minHeight: 44, alignment: .leading)
            }
            .accessibilityValue(allDates ? t("不限日期", "All dates") : date)
            itemRestriction
        }
        if placesKind == "bins" {
            Text(t("行人垃圾桶限收隨身垃圾。家戶垃圾請交垃圾車或限時收受點。",
                   "Street litter only. Take household waste to a truck or timed drop-off."))
            Picker(t("管理單位", "Inventory"), selection: Binding(get: { binInventory }, set: changeBinInventory)) {
                Text(t("全部", "Both inventories")).tag(Optional<BinInventory>.none)
                Text(inventoryLabel(.cityManaged)).tag(Optional(BinInventory.cityManaged))
                Text(inventoryLabel(.venueManaged)).tag(Optional(BinInventory.venueManaged))
            }
            .accessibilityIdentifier("bin-inventory")
            .accessibilityValue(binInventory.map(inventoryLabel) ?? t("全部", "Both inventories"))
        } else if placesKind == "clothing_bins", area == "taipei" {
            Text(t("請投入已洗淨、乾燥且仍可穿著的外衣褲。",
                   "Drop off clean, dry outer clothing that can still be worn."))
        }
        disclosureToggle(t("篩選", "Filters") + (filterCount == 0 ? "" : " · \(filterCount)"),
                         "line.3.horizontal.decrease", $showsFilters, "place-filters")
            .onChange(of: showsFilters) { _, expanded in if !expanded { showDateInput = false } }
        if showsFilters {
            if showsTimetable && !allDates {
                disclosureToggle(t("輸入日期", "Enter a date"), "calendar", $showDateInput, "place-enter-date")
                    .onChange(of: showDateInput) { _, shown in if shown { dateInput = date } }
                if showDateInput {
                    TextField(t("日期（年-月-日）", "Date (YYYY-MM-DD)"), text: $dateInput)
                        .frame(minHeight: 44)
                        .onChange(of: dateInput) { _, value in
                            if PickupDateField.isValid(value) { selectedDay.wrappedValue = value }
                        }
                    if !PickupDateField.isValid(dateInput) {
                        Text(t("請輸入有效日期（年-月-日），目前仍使用 ", "Enter a valid date (YYYY-MM-DD). Still using ") + date)
                            .font(.footnote).accessibilityAddTraits(.updatesFrequently)
                    }
                }
            }
            if placesKind == "schedule" {
                WastePicker(title: t("收運種類", "Collection stream"),
                    options: [WasteOption("", t("全部", "All"))] + ["garbage", "recycling", "food"].map {
                        WasteOption($0, status($0), stream: $0)
                    }, selection: materialSelection)
                .accessibilityIdentifier("place-stream")
                Toggle(t("只看已儲存站點", "Saved stops only"), isOn: $savedOnly)
                    .onChange(of: savedOnly) { _, enabled in
                        if enabled, let selectedID, !saved.contains(where: { $0.area == area && $0.id == selectedID }) {
                            self.selectedID = nil
                        }
                    }
            }
            if ["bins", "clothing_bins", "facilities", "schedule"].contains(placesKind) {
                Button(t("依目前位置排序", "Sort by my location")) {
                    location.request { fix in
                        guard let fix else { error = t("無法取得位置，可在地圖選點。", "Location unavailable. Choose a point on the map."); return }
                        directoryOrigin = Coordinates(lat: fix.coordinate.latitude, lon: fix.coordinate.longitude)
                    }
                }
                Button(pickDirectoryOrigin ? t("取消選點", "Cancel choosing a point") : t("在地圖選擇起點", "Choose a starting point on the map")) {
                    pickDirectoryOrigin.toggle(); if pickDirectoryOrigin { map = true }
                }
                if directoryOrigin != nil { Button(t("清除距離排序", "Clear distance sorting")) { directoryOrigin = nil } }
            }
            if filterCount > 0 { Button(t("清除篩選", "Clear filters")) { resetDirectory() } }
        }
        if showsTimetable {
            if !routeFilter.isEmpty {
                Button(t("清除路線篩選", "Clear route filter")) { routeFilter = "" }
                if let share = ShareRouting.link(destination: PublicDestination(area: area, kind: .route, id: routeFilter,
                    date: allDates ? nil : date, stream: stream.isEmpty ? nil : stream, language: language,
                    district: district.isEmpty ? nil : district)), let url = URL(string: share) {
                    ShareLink(item: url) { Text(t("分享路線", "Share route")) }
                        .accessibilityIdentifier("share-route")
                }
            }
        }
        Button {
            map.toggle()
        } label: {
            pickupLabel(map ? t("隱藏地圖", "Hide map") : t("顯示地圖", "Show map"), "map")
                .frame(minHeight: 44, alignment: .leading)
        }
        .accessibilityIdentifier("places-map-toggle")
        .id("place-map-control")
        if map {
            if mapTilesUnavailable || !connectivity.online {
                Text(t("地圖圖資可能無法載入。你仍可從清單開啟站點。",
                       "Map tiles may be unavailable. You can still open stops from the list."))
                    .font(.footnote)
            }
            let mapArea = area
            PickupMap(entries: mapBounds == nil ? directory : visible, selected: selectedID,
                      initialCenter: directoryOrigin ?? directory.lazy.compactMap(\.point).first ?? visible.lazy.compactMap(\.point).first,
                      path: showsTimetable && !allDates ? path : nil,
                      fixes: showsTimetable && !allDates && date == SortingStore.taiwanDate() ? selectedFleet(fleet.report?.fresh ?? []) : [],
                      onTruck: { truckFocus = $0 }, onBounds: {
                if area == mapArea, map { mapBounds = $0 }
            }, onSelect: selectPlace, onTilesUnavailable: { mapTilesUnavailable = $0 },
                onPick: pickDirectoryOrigin ? { point in directoryOrigin = point; pickDirectoryOrigin = false } : nil,
                origin: directoryOrigin, originLabel: t("起點","Starting point"))
            .frame(height: 320)
            .onAppear { placesMapMounted = true }
            .onDisappear { placesMapMounted = false }
            .accessibilityRepresentation {
                Text(t("收運與回收地圖", "Collection and recycling map"))
                    .accessibilityHint(t("請用清單選擇地點。", "Choose a location from the list."))
            }
            if showsTimetable {
                if allDates || date != SortingStore.taiwanDate() {
                    Text(t("即時位置適用於今天的收運。", "Live positions are available for today’s service."))
                } else if !routeFilter.isEmpty && area == "new-taipei" && !["", "general", "garbage"].contains(stream) {
                    Text(t("此路線的車輛回報僅適用一般垃圾。", "Vehicle reports on this line apply to general waste."))
                } else {
                    switch fleet.status {
                    case "observed": Text(t("已觀測到車輛", "Vehicles observed"))
                    case "unverified": Text(t("目前無已確認的車輛位置", "No confirmed vehicle positions"))
                    case "quota": Text(t("即時服務暫緩", "Live service rate limited"))
                    case "unavailable": Text(t("無法取得即時位置", "Live positions unavailable"))
                    case "offline": Text(t("離線・仍可查看公布班表", "Offline · published timetable available"))
                    default: Text(t("即時位置請見官方查詢", "Open the official tracker for live positions"))
                    }
                }
                if !allDates, date == SortingStore.taiwanDate(), let report = fleet.report {
                    if report.ambiguous > 0 {
                        Text(t("部分回報無法確認車輛身分。", "Some reports could not be assigned to a unique vehicle."))
                    }
                    FleetDirectory(fresh: selectedFleet(report.fresh), stale: selectedFleet(report.stale), language: language, query: $truckQuery,
                                   selectedLine: routeFilter, selectLine: area == "new-taipei" ? selectReportedLine : nil) { truckFocus = $0 }
                    if let plate = truckFocus?.plate, let current = selectedFleet(report.fresh).first(where: { $0.plate == plate }) {
                        VStack(alignment: .leading) {
                            Text([current.plate, current.route].filter { !$0.isEmpty }.joined(separator: " · ")).font(.headline)
                            Text(t("GPS 觀測時間", "GPS observation") + " · " +
                                 Date(timeIntervalSince1970: Double(current.observedMs)/1000).formatted(date: .abbreviated, time: .shortened))
                            if !current.address.isEmpty { WasteText(current.address).font(.subheadline) }
                        }
                        PickupMap(entries: [], selected: nil, initialCenter: current.point, fixes: [current], onBounds: { _ in }, onSelect: { _ in })
                            .id(current.observedMs).frame(height: 240)
                    }
                }
            }
            if showsTimetable, !allDates, let path {
                sourceLink(path.sourceUrl, path.attribution ?? t("站序示意", "Scheduled stop sequence"))
            }
        }
    }

    @ViewBuilder private var directoryResults: some View {
        if showsTimetable && !reviewedPickups.isEmpty {
            DisclosureGroup(t("試辦路線班次", "Reviewed route previews")) {
                ForEach(reviewedPickups, id: \.id) { preview in
                    Button { selectPlace(preview.id) } label: { placeLabel(preview) }
                }
            }
        }
        ForEach(directory, id: \.id) { place in
            NavigationLink(value: place.id) {
                VStack(alignment: .leading, spacing: 5) {
                    placeLabel(place)
                    if showsTimetable, let rows = materialSummaries[place.id], !rows.isEmpty {
                        if allDates {
                            Text(verbatim: SortingStore.shortDay(date, language: language))
                                .font(.caption).foregroundStyle(.secondary)
                        }
                        MaterialChips(streams: rows, label: status).font(.subheadline)
                    }
                }
            }
                .accessibilityIdentifier("place-result-" + place.id)
        }
        if let nextDirectoryDate { Button(t("下一個收運日", "Next collection date") + " · " + nextDirectoryDate) { selectedDay.wrappedValue = nextDirectoryDate } }
        if directoryError {
            Text(t("無法讀取已下載的地點資料。", "Couldn’t read the downloaded directory."))
            downloadEditionButton
        }
        if currentDirectoryPage?.nextOffset != nil {
            Button(t("顯示更多地點", "Show more places"), action: loadMorePlaces)
                .accessibilityIdentifier("places-load-more")
                .disabled(loadingMorePlaces)
        } else if currentDirectoryPage?.rows.isEmpty == true {
            Text(t("查無地點", "No matching places"))
        }
    }

    private func changePlaceKind(_ kind: String) {
        guard kind != placesKind else { return }
        placesKind = kind
        resetDirectory()
        selectedID = nil
        routeFilter = ""
        binInventory = nil
        visible = []
    }

    private func changeBinInventory(_ inventory: BinInventory?) {
        guard inventory != binInventory else { return }
        binInventory = inventory
        selectedID = nil
        visible = []
    }

    private func inventoryLabel(_ inventory: BinInventory) -> String {
        switch inventory {
        case .cityManaged: t("市管行人垃圾桶", "City-managed litter bin")
        case .venueManaged: t("場館行人垃圾桶", "Venue-managed litter bin")
        }
    }

    private func selectReportedLine(_ line: String) {
        resetDirectory()
        allDates = false
        usingToday = true
        district = ""
        date = SortingStore.taiwanDate()
        stream = "garbage"
        routeFilter = line
        truckFocus = nil
    }

    private func selectedFleet(_ fixes: [TruckFix]) -> [TruckFix] {
        visibleFleetFixes(fixes, area: area, route: routeFilter, date: date, stream: stream, query: truckQuery)
    }

    private func selectPlace(_ id: String) {
        selectedID = id
    }

    private func pickupTrackingMap(_ place: PlaceEntry) -> some View {
        let matched = lineObservation?.vehicle ?? cityAssessment?.observation?.vehicle ??
            assignedObservation?.vehicle ?? chiayiObservation?.vehicle ?? observedStop
        let key = place.area + ":" + place.id
        return VStack(alignment: .leading, spacing: 8) {
            PickupMap(entries: [place], selected: place.id, initialCenter: place.point ?? matched?.point,
                      fixes: matched.map { [$0] } ?? [], onBounds: { _ in }, onSelect: { _ in })
                .frame(height: 230)
                .id(key)
                .onAppear { trackedMapPlace = key }
                .onDisappear { if trackedMapPlace == key { trackedMapPlace = nil } }
                .accessibilityRepresentation { Text(t("站點追蹤地圖", "Pickup tracking map")) }
                .accessibilityIdentifier("pickup-tracking-map")
            if !connectivity.online {
                Text(t("離線・仍可查看公布班表", "Offline · published timetable available")).font(.footnote)
            } else if date != SortingStore.taiwanDate() {
                Text(t("即時位置適用於今天的收運。", "Live positions are available for today’s service.")).font(.footnote)
            } else if matched == nil {
                Text(t("尚無此班次的已確認車輛位置。", "Vehicle position for this pickup is unconfirmed.")).font(.footnote)
            }
        }
    }

    // NavigationStack can build the destination before writing its path back.
    // Observe the result here and match it to the displayed stop and filters.
    private struct PlaceDetail<Content: View>: View {
        @Binding var loadedVisit: LoadedVisit?
        let key: [String]
        @ViewBuilder let content: (VisitDetail?) -> Content

        var body: some View {
            content(loadedVisit?.key == key ? loadedVisit?.detail : nil)
        }
    }

    private func detail(_ id: String) -> some View {
        PlaceDetail(loadedVisit: $loadedVisit, key: visitKey(for: id)) { visit in
            detailContent(id, currentVisit: showsTimetable ? visit : nil)
        }
        .navigationBarTitleDisplayMode(.inline)
    }

    @ViewBuilder private func detailContent(_ id: String, currentVisit: VisitDetail?) -> some View {
        let localRegion = region?.area() == area ? region : nil
        if let place = localRegion?.place(kind: placesKind, id: id) {
            List {
                if downloading { ProgressView(t("更新班表中", "Updating timetable")) }
                if let error { Text(error) }
                placeLabel(place, heading: true, showTime: placesKind != "schedule" || currentVisit?.scheduled == true)
                if currentVisit?.scheduled == true || placesKind == "facilities" {
                    Button(t("設定收運提醒", "Set pickup reminder")) {
                        reminderPresentation = ReminderPresentation(place: place,
                            date: date.isEmpty ? SortingStore.taiwanDate() : date)
                    }
                }
                if placesKind == "schedule", let currentVisit {
                    itemRestriction
                    VisitTimetable(visit: currentVisit, selected: id, language: language, date: selectedDay, material: materialSelection, select: selectPlace)
                    if !currentVisit.junctionStreets.isEmpty {
                        NamedJunction(area: area, city: edition.municipalities().first { $0.id == area }?.name.zh ?? "",
                            district: place.district ?? "", streets: currentVisit.junctionStreets, language: language)
                    }
                }
                if placesKind == "schedule", let localRegion {
                    pickupLinks(localRegion.pickupHandoffs(id: id, date: date, stream: stream, today: SortingStore.taiwanDate()))
                }
                if place.point != nil && !showsTimetable {
                    DisclosureGroup(t("在地圖顯示", "Show on map")) {
                        PickupMap(entries: [place], selected: id, initialCenter: place.point, onBounds: { _ in }, onSelect: { _ in })
                            .frame(height: 250)
                    }
                }
                if showsTimetable && (place.point != nil || localRegion?.fleetFeed() != nil) {
                    pickupTrackingMap(place)
                }
                if let note = place.note { WasteText(note) }
                else if placesKind == "facilities" { Text(t("開放時間未確認", "Hours unverified")) }
                if let permit = place.permit, !permit.isEmpty { Text(t("許可證號", "Permit") + " " + permit) }
                if let phone = place.phone, !phone.isEmpty { Text(phone) }
                let city = area == "kaohsiung" && selectedID == id ? cityAssessment : nil
                if let estimate = city?.estimate {
                    Text(t("市府預估", "City estimate") + " · " + estimate.start + "–" + estimate.end)
                    Text(t("擷取時間", "Retrieved") + " · " + Date(timeIntervalSince1970: Double(estimate.retrievedMs) / 1000).formatted(date: .abbreviated, time: .shortened))
                    Text(t("市府未提供預估發布時間或班次日期。", "The city omits the prediction issue time and service date."))
                    if let feed = localRegion?.assessmentFeed() { sourceLink(feed.officialUrl, t("市府預估資料", "City estimate source")) }
                } else if let prediction = city?.prediction {
                    Text(t("歷史模型推估", "Modelled arrival") + " · " + prediction.start + "–" + prediction.end)
                }
                if let note = city?.assignmentNote { Text(local(note)).foregroundStyle(.secondary) }
                if let previous = city?.previousStop { WasteText(t("最近經過", "Last observed stop") + " · " + previous) }
                let routeObservation = area == "new-taipei" ? lineObservation : city?.observation ?? assignedObservation
                if selectedID == id, let vehicle = routeObservation?.vehicle ?? chiayiObservation?.vehicle ?? observedStop {
                    Text(t("已觀測到車輛", "Vehicle observed") + " · " + vehicle.plate)
                    Text(t("GPS 觀測時間","GPS observation") + " · " + Date(timeIntervalSince1970: Double(vehicle.observedMs)/1000).formatted(date: .abbreviated, time: .shortened))
                    if let previous = routeObservation?.previousStop { Text(t("最近經過","Previously observed near") + " · " + previous) }
                    if area == "taichung", let point = place.point {
                        let meters = Int((Double(placeDistance(origin: vehicle.point, destination: point))/10).rounded())*10
                        Text(t("距公布門牌約","Distance from the listed house, approximately") + " " + String(meters) + " m")
                    }
                    if area == "chiayi-city", chiayiObservation?.crossing == .street { Text(t("最近回報路段","Last observed near") + " · " + place.address) }
                    if let report = fleet.report {
                        Text(t("資料擷取時間","Report retrieved") + " · " + Date(timeIntervalSince1970: Double(report.retrievedMs)/1000).formatted(date: .abbreviated, time: .shortened))
                    }
                }
                if selectedID == id, let position = chiayiObservation?.crossing {
                    switch position {
                    case .near: Text(t("接近路口", "Near the crossing"))
                    case .north: Text(t("路口北側", "North of the crossing"))
                    case .south: Text(t("路口南側", "South of the crossing"))
                    case .street: Text(t("在已確認的路段", "On the reviewed street"))
                    }
                    if chiayiObservation?.southbound == true { Text(t("觀測到車輛南向行駛", "Observed moving south")) }
                }
                if selectedID == id, let progress = routeObservation?.progress {
                    Text(progress.passed ? t("車輛已通過此站", "Vehicle has passed this stop")
                         : progress.remaining == 0 ? t("車輛在此站附近", "Vehicle near this stop")
                         : t("車輛距離此站尚有 \(progress.remaining) 站", "Vehicle is \(progress.remaining) stops away"))
                }
                if placesKind == "clothing_bins", place.point == nil {
                    Text(t("位置待確認，僅提供地址", "Address only · map location unverified"))
                } else if let directions = localRegion?.placeDirections(kind: placesKind, id: id,
                    city: edition.municipalities().first { $0.id == place.area }?.name.zh ?? "") {
                    if let note = directions.pointNote { WasteText(local(note)) }
                    if let source = directions.pointSourceUrl, let label = directions.pointSourceLabel {
                        sourceLink(source, local(label))
                    }
                    if let mapURL = walkingURL(directions.destination) {
                        Link(destination: mapURL) { WasteText(local(directions.label)) }
                    }
                }
                if placesKind == "schedule" {
                    let key = [area, date, id].joined(separator: "|")
                    if foregroundAlerts.rows.contains(where: { $0.id == key }) {
                        Button(t("取消前景追蹤提醒", "Cancel foreground tracker alert")) { foregroundAlerts.remove([key]) }
                    } else if currentVisit?.scheduled == true, let time = trackableTime {
                        Picker(t("提前提醒", "Tracker lead time"), selection: $trackerLead) {
                            ForEach([1, 5, 10, 15, 30, 60] as [UInt32], id: \.self) { value in
                                Text(t("\(value) 分鐘", "\(value) min")).tag(value)
                            }
                        }
                        if let due = trackerDue(date: date, time: time, minutes: trackerLead), Double(due) > Date.now.timeIntervalSince1970 {
                            Button(t("開啟前景追蹤提醒", "Set foreground tracker alert")) {
                                foregroundAlerts.save(ForegroundPickup(area: area, stop: id, date: date, time: time, label: place.address, lead: trackerLead))
                            }
                            Text(t("請保持站點頁面開啟。", "Keep Places open for this alert.")).font(.footnote)
                        }
                    }
                    Button(saved.contains(where: { $0.area == area && $0.id == id })
                           ? t("移除收藏", "Remove saved stop") : t("收藏站點", "Save stop")) {
                        toggleSave(area, id, name: place.address)
                    }
                    if let route = place.routeId, !route.isEmpty {
                        Button(t("查看整條路線", "Show this route")) {
                            routeFilter = route
                            query = ""
                            selectedID = nil
                        }
                    }
                }
                if placesKind == "schedule" || placesKind == "facilities",
                   let share = ShareRouting.link(destination: PublicDestination(area: place.area,
                    kind: placesKind == "facilities" ? .facility : .stop, id: id, date: date.isEmpty ? nil : date,
                    stream: stream.isEmpty ? nil : stream, language: language, district: district.isEmpty ? nil : district)),
                   let url = URL(string: share) {
                    ShareLink(item: url) { Text(t("分享地點", "Share place")) }
                }
                WasteText(place.publisher).fixedSize(horizontal: false, vertical: true)
                if let retrieved = place.retrievedAt { Text(t("擷取時間", "Retrieved") + " · " + retrieved) }
                sourceLink(place.sourceUrl, t("公布資料", "Publisher source"))
                if let license = place.licenseUrl { sourceLink(license, t("授權", "License")) }
                if showsTimetable, let tracker = edition.municipalities().first(where: { $0.id == area })?.trackerUrl {
                    sourceLink(tracker, t("官方即時查詢", "Official live lookup"))
                }
            }
            .navigationTitle(textSize.isAccessibilitySize ? "" : place.route ?? place.address)
        } else {
            VStack {
                if showsTimetable { WasteText(savedNames["\(area):\(id)"] ?? id).font(.headline) }
                if localRegion == nil {
                    if showsTimetable {
                        Text(t("下載此縣市的班表以確認站點。", "Download this municipality’s timetable to check this stop."))
                    } else {
                        Text(t("下載此縣市的地點資料以確認此處。", "Download this municipality’s directory to check this place."))
                    }
                    downloadEditionButton
                    if let error { Text(error) }
                } else if localRegion?.hasPlaceDirectory(kind: placesKind) == false {
                    placeDirectoryFallback
                } else if !showsTimetable {
                    Text(t("下載的地點資料未列出此處。", "This place is missing from the downloaded directory."))
                } else if localRegion?.editionId() == release?.id() {
                    Text(t("目前班表已不再列出此站點。", "This stop is no longer listed in the current timetable."))
                } else {
                    Text(t("先前下載的班表未列出此站點。", "This stop is missing from the previously downloaded timetable."))
                }
                if showsTimetable, saved.contains(where: { $0.area == area && $0.id == id }) {
                    Button(t("移除收藏", "Remove saved stop")) { toggleSave(area, id) }
                }
            }.padding()
        }
    }

    private var homeScope: String {
        let city = edition.municipalities().first { $0.id == area }.map { local($0.name) } ?? area
        let neighborhood = edition.districts(area: area).first { $0.id == district }.map { local($0.name) }
        return [city, neighborhood].compactMap { $0 }.joined(separator: " · ")
    }

    private var hasPersonalPickup: Bool { activeHomePoint != nil || preview.first?.saved == true }

    @ViewBuilder private func homeSections(onSaved: @escaping () -> Void) -> some View {
        let today = loadedAgendaKey == [area, district, date] ? agenda.first : nil
        let wide = ReadingColumns(width: homeWidth, type: textSize).leadingWidth != nil
        Section {
            locationAndDate
                .listRowInsets(EdgeInsets())
                .listRowBackground(Color.clear)
            if !connectivity.online {
                Label(t("離線 · 顯示已儲存的資料", "Offline · showing saved data"), systemImage: "wifi.slash")
                    .font(.subheadline)
            }
            if let today, today.status != "scheduled" {
                VStack(alignment: .leading, spacing: 8) {
                    daySummary(today).font(.headline).accessibilityAddTraits(.isHeader)
                    dayDetails(today)
                }.buttonStyle(.borderless)
            }
            if !missingTimetables.isEmpty || currentNearby?.notice.isEmpty == false {
                nearbyCoverage
            }
        }
        if wide {
            HStack(alignment: .top, spacing: 22) {
                VStack(alignment: .leading, spacing: 10) {
                    if !hasPersonalPickup { findHome }
                    homePickupContents(paired: true)
                }.frame(maxWidth: .infinity, alignment: .leading)
                Divider()
                VStack(alignment: .leading, spacing: 10) {
                    if let today, today.status == "scheduled" { homeDayContents(today) }
                    if preview.count > 1 {
                        Divider()
                        otherPickups(preview, paired: true)
                    }
                    Divider()
                    let columns = [GridItem(.adaptive(minimum: 195), spacing: 12, alignment: .leading)]
                    LazyVGrid(columns: columns, alignment: .leading, spacing: 4) {
                        homeUtilities(onSaved: onSaved)
                    }
                }.frame(maxWidth: .infinity, alignment: .leading)
            }
            .buttonStyle(WideHomeButtonStyle())
            .listRowBackground(EliseAppearance.surface)
        } else {
            if !hasPersonalPickup {
                if let today, today.status == "scheduled" { Section { homeDayContents(today) } }
                Section { findHome }.listRowBackground(EliseAppearance.surface)
            }
            Section { homePickupContents(paired: false) }
                .listRowBackground(EliseAppearance.surface)
            if hasPersonalPickup, let today, today.status == "scheduled" {
                Section { homeDayContents(today) }
            }
            Section { homeUtilities(onSaved: onSaved) }.listRowBackground(EliseAppearance.surface)
        }
        savedStopsSection
    }

    private var locationAndDate: some View {
        let layout = textSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 3))
            : AnyLayout(HStackLayout(alignment: .center, spacing: 8))
        return layout {
            Button { homeSettings = .locality } label: {
                HStack(spacing: 5) {
                    Image(systemName: "mappin.and.ellipse").accessibilityHidden(true)
                    Text(homeScope).fontWeight(.semibold).fixedSize(horizontal: false, vertical: true)
                    Image(systemName: "chevron.down").font(.caption.bold()).accessibilityHidden(true)
                }
                .frame(minHeight: 44, alignment: .leading).contentShape(Rectangle())
            }
            .buttonStyle(.borderless)
            .accessibilityHint(t("變更縣市或行政區", "Change municipality or district"))
            .accessibilityIdentifier("home-locality")
            if !textSize.isAccessibilitySize { Spacer(minLength: 0) }
            Text(verbatim: SortingStore.shortDay(date, language: language))
                .font(.subheadline).foregroundStyle(.secondary)
                .fixedSize(horizontal: true, vertical: true).accessibilityIdentifier("home-today")
        }
    }

    @ViewBuilder private func homeDayContents(_ today: AgendaDay) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            homeHeader(hasPersonalPickup ? t("今日收運項目", "Today’s materials") : t("今日收運", "Today’s collection"))
            daySummary(today).font(.body.weight(.medium))
            if let note = today.note ?? today.scope { WasteText(local(note)).font(.subheadline) }
            if let first = today.recyclingGroups.first, let examples = first.examples {
                WasteText(local(examples)).font(.subheadline).foregroundStyle(.secondary)
            }
        }
        if !today.recyclingGroups.isEmpty || !today.events.isEmpty || today.routeBased {
            DisclosureGroup(t("收運與回收詳情", "Collection and recycling details")) {
                dayDetails(today, includeEvidence: false)
            }
        }
        dayEvidence(today)
    }

    private var findHome: some View {
        VStack(alignment: .leading, spacing: 10) {
            homeHeader(t("查詢附近收運時間", "Find your next pickup"))
            Text(t("設定住家可查看附近班次與步行距離，也可以直接依行政區查詢。",
                   "Set a home point for nearby times and walking distances, or browse by district."))
                .font(.subheadline).foregroundStyle(.secondary)
            homePointButton.buttonStyle(EliseActionStyle(primary: true))
            Button { onOpenHomeAction(.places) } label: {
                Label(t("依行政區找站點", "Browse stops by district"), systemImage: "map")
                    .frame(minHeight: 44)
            }.buttonStyle(.borderless).accessibilityIdentifier("home-browse-district")
        }.padding(.vertical, 6)
    }

    @ViewBuilder private func homeUtilities(onSaved: @escaping () -> Void) -> some View {
        Button {
            onDestination(PublicDestination(area: area, kind: .places, id: "facilities", date: nil,
                stream: nil, language: language, district: district.isEmpty ? nil : district))
        } label: { Label(t("限時收受點", "Timed drop-offs"), systemImage: "clock") }
        Button(action: onSaved) { Label(t("收藏站點", "Saved stops"), systemImage: "bookmark") }
            .accessibilityIdentifier("home-saved-stops")
        Button { reminderPresentation = ReminderPresentation(place: nil, date: date) } label: {
            Label(t("收運提醒", "Pickup reminders"), systemImage: "bell")
        }.accessibilityIdentifier("home-reminders")
        if hasPersonalPickup { homePointButton }
        Button { onOpenHomeAction(.bulky) } label: {
            WasteText(t("大型廢棄物", "Bulky waste pickup"), stream: "bulky")
        }.accessibilityIdentifier("home-bulky")
        Button { onOpenHomeAction(.sources) } label: {
            Label(t("資料來源與授權", "Sources & licenses"), systemImage: "doc.text")
        }
    }

    private var savedStopsSection: some View {
        let cities = Dictionary(grouping: saved, by: \.area)
        let names = savedNames
        return Section {
            if cities.isEmpty {
                Text(t("目前沒有已收藏站點。", "No saved stops yet."))
                    .foregroundStyle(.secondary)
            }
            ForEach(cities.keys.sorted(), id: \.self) { city in
                Text(edition.municipalities().first { $0.id == city }.map { local($0.name) } ?? city)
                    .font(.subheadline.bold()).accessibilityAddTraits(.isHeader)
                ForEach(cities[city] ?? [], id: \.self) { stop in
                    let place = nearbyRegions[city]?.place(kind: "schedule", id: stop.id) ?? savedPlaces[stop]
                    let address = (place?.address).flatMap { $0.isEmpty ? nil : $0 } ?? names["\(city):\(stop.id)"] ?? stop.id
                    let details = [place?.district, place?.route, place?.time].compactMap { $0 }.filter { !$0.isEmpty }
                    Button { go(city, stop.id, "schedule") } label: {
                        Label {
                            VStack(alignment: .leading, spacing: 4) {
                                WasteText(address)
                                if !details.isEmpty {
                                    WasteText(details.joined(separator: " · ")).font(.subheadline).foregroundStyle(.secondary)
                                }
                            }
                        } icon: { Image(systemName: "bookmark.fill") }
                    }
                    .accessibilityIdentifier("saved-stop-" + city + "-" + stop.id)
                    .swipeActions {
                        Button(t("移除收藏", "Remove saved stop"), role: .destructive) { toggleSave(city, stop.id) }
                    }
                    .accessibilityAction(named: Text(t("移除收藏", "Remove saved stop"))) { toggleSave(city, stop.id) }
                }
            }
        } header: { homeHeader(t("收藏站點", "Saved stops")).id("saved-stop-list-title") }
    }

    @ViewBuilder private func otherPickups(_ visits: [VisitEntry], paired: Bool) -> some View {
        let showRadius = activeHomePoint != nil && !visits.dropFirst().contains(where: \.saved)
        let title = showRadius
            ? t("其他站點 · \(previewRadius) 公尺內", "Other stops within \(previewRadius) m")
            : t("其他站點", "Other stops")
        disclosureToggle(title, "mappin.and.ellipse", $showsOtherPickups, "home-other-stops")
        if showsOtherPickups {
            ForEach(1..<visits.count, id: \.self) { index in pickupRow(visits[index]) }
        } else if paired {
            ForEach(visits.dropFirst().prefix(2), id: \.self) { visit in
                let place = visit.place
                Button {
                    go(place.area, place.id, place.kind, serviceDate: visit.serviceDate,
                       stream: visit.streams.count == 1 ? visit.streams.first : nil)
                } label: {
                    HStack {
                        VStack(alignment: .leading, spacing: 4) {
                            Text(visitTime(visit)).font(.headline.monospacedDigit())
                            if place.kind != "schedule" {
                                pickupLabel(t("限時收受點", "Timed drop-off"), "building.2")
                            }
                            WasteText(place.address.isEmpty ? place.operator ?? place.route ?? place.id : place.address)
                            if let walk = walkingSummary(visit) { Text(walk).foregroundStyle(.secondary) }
                            if !visit.streams.isEmpty { MaterialChips(streams: visit.streams, label: status).font(.caption) }
                        }
                        .font(.subheadline)
                        .fixedSize(horizontal: false, vertical: true)
                        Spacer()
                        Image(systemName: "chevron.forward").foregroundStyle(.secondary).accessibilityHidden(true)
                    }
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("home-alternative-" + place.id)
            }
        }
    }

    @ViewBuilder private func homePickupContents(paired: Bool) -> some View {
            let visits = preview
            if !visits.isEmpty || laterPickup != nil {
                homeHeader(visits.first?.saved == true ? t("收藏站點的下一班", "Next pickup at a saved stop")
                           : activeHomePoint != nil ? t("住家附近下一班", "Next pickup near home")
                           : district.isEmpty ? t("全市班表示例", "Municipal timetable example") : t("行政區班表示例", "District timetable example"))
            }
            if let first = visits.first {
                pickupRow(first, featured: true)
                    .listRowBackground(EliseAppearance.tintedSurface)
                if !paired, visits.count > 1 { otherPickups(visits, paired: false) }
            }
            if let laterPickup, laterPickup.key == laterPickupKey {
                pickupRow(laterPickup.visit, featured: true, laterDay: laterPickup.day)
                    .listRowBackground(EliseAppearance.tintedSurface)
            }
            if activeHomePoint != nil {
                Button {
                    nearbyRadius = HomeVisitSelection.radius(for: visits)
                    homeRadiusChanged = false
                    nearbySortByDistance = false
                    nearbyShowsPast = true
                    nearbyLimit = 50
                    showsAllPickups = true
                } label: {
                    let radius = HomeVisitSelection.radius(for: visits)
                    Label(radius.isFinite ? t("今日收運 · \(Int(radius)) 公尺內", "Today’s pickups within \(Int(radius)) m")
                          : t("今日全部收運站點", "All pickup stops today"), systemImage: "list.bullet")
                }
                .accessibilityIdentifier("home-all-pickups")
                if !visits.isEmpty { walkingControls }
            } else {
                Button { onOpenHomeAction(.placesMap) } label: {
                    Label(t("查看垃圾車地圖", "View truck map"), systemImage: "map")
                }
            }
            if missingTimetables.isEmpty && currentNearby?.notice.isEmpty != false {
                nearbyCoverage
            }
    }

    private var homePointButton: some View {
        Button { startHomeDraft() } label: {
            Label(home == nil ? t("設定住家位置", "Set home location") : t("變更住家位置", "Change home location"),
                  systemImage: "house")
        }
        .accessibilityIdentifier("home-edit-location")
    }

    private var allHomePickups: some View {
        List {
            Section {
                Picker(t("距住家", "Distance from home"), selection: $nearbyRadius) {
                    ForEach([50, 100, 200, 400, 800], id: \.self) { metres in
                        Text(t("\(metres) 公尺", "\(metres) m")).tag(Double(metres))
                    }
                    Text(t("不限", "Unlimited")).tag(Double.infinity)
                }
                .accessibilityIdentifier("nearby-distance")
                Picker(t("排序方式", "Sort by"), selection: $nearbySortByDistance) {
                    Text(t("收運時間", "Pickup time")).tag(false)
                    Text(t("離家距離", "Distance from home")).tag(true)
                }
                .accessibilityIdentifier("nearby-sort")
                Toggle(t("顯示已結束的班次", "Show past pickups"), isOn: $nearbyShowsPast)
                    .accessibilityIdentifier("nearby-show-past")
                walkingControls
            }
            if let nearby = currentNearby {
                let matches = HomeVisitSelection.matching(nearby.visits, within: nearbyRadius,
                    sortByDistance: nearbySortByDistance, showPast: nearbyShowsPast, minute: homeMinute)
                let featured = preview.first
                let featuredIndex = !homeRadiusChanged ? matches.first { index in
                    nearby.visits[index] == featured
                } : nil
                if let featuredIndex {
                    Section(t("首頁推薦班次", "Featured pickup")) { pickupRow(nearby.visits[featuredIndex]) }
                }
                let distant = nearby.visits.filter {
                    $0.saved && ($0.distanceMetres ?? .infinity) > nearbyRadius
                        && (nearbyShowsPast || Int($0.endMinute ?? $0.startMinute) >= homeMinute)
                }
                if !distant.isEmpty {
                    Section(t("範圍外的收藏站點", "Saved stops outside this distance")) {
                        ForEach(distant, id: \.self) { pickupRow($0) }
                    }
                }
                Section {
                    ForEach(matches.prefix(nearbyLimit).filter { $0 != featuredIndex }, id: \.self) { index in
                        pickupRow(nearby.visits[index])
                    }
                    if matches.isEmpty && nearbyListAvailable {
                        Text(nearbyShowsPast
                             ? t("查無符合的收運班次。", "No pickups match this distance.")
                             : t("此範圍內找不到尚未結束的班次。", "No remaining pickups within this distance."))
                            .foregroundStyle(.secondary)
                        if let distance = nearby.visits.compactMap({ visit -> Double? in
                            guard nearbyShowsPast || Int(visit.endMinute ?? visit.startMinute) >= homeMinute,
                                  let value = visit.distanceMetres, value > nearbyRadius else { return nil }
                            return value
                        }).min() {
                            let next = HomeVisitSelection.radius(covering: distance)
                            Button(next.isFinite ? t("擴大至 \(Int(next)) 公尺", "Expand to \(Int(next)) m")
                                   : t("不限距離", "Show all distances")) { nearbyRadius = next }
                        }
                    }
                    if matches.count > nearbyLimit {
                        Button(t("顯示更多", "Show more")) { nearbyLimit += 50 }
                            .accessibilityIdentifier("nearby-more")
                    }
                }
            }
            Section { nearbyCoverageDetails(full: true) }
        }
        .navigationTitle(t("今日全部收運站點", "All pickup stops today"))
        .navigationBarTitleDisplayMode(.inline)
        .onChange(of: nearbyRadius) { _, _ in nearbyLimit = 50; homeRadiusChanged = true }
        .onChange(of: nearbySortByDistance) { _, _ in nearbyLimit = 50 }
        .onChange(of: nearbyShowsPast) { _, _ in nearbyLimit = 50 }
        .onChange(of: activeHomePoint) { _, point in
            if point == nil { showsAllPickups = false }
        }
    }

    private var freshWalkOrigin: CLLocation? {
        guard let walkingFix, Date.now.timeIntervalSince(walkingFix.timestamp) < 300 else { return nil }
        return walkingFix
    }

    private func disclosureToggle(_ title: String, _ symbol: String, _ expanded: Binding<Bool>,
                                _ identifier: String) -> some View {
        Button { expanded.wrappedValue.toggle() } label: {
            HStack {
                pickupLabel(title, symbol)
                Spacer()
                Image(systemName: expanded.wrappedValue ? "chevron.down" : "chevron.right")
                    .font(.caption.weight(.semibold)).foregroundStyle(.secondary)
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityValue(expanded.wrappedValue ? t("已展開", "Expanded") : t("已收合", "Collapsed"))
        .accessibilityIdentifier(identifier)
    }

    @ViewBuilder private var walkingControls: some View {
        disclosureToggle(t("步行時間估算", "Walking time estimates"), "figure.walk", $showsWalkingOptions, "home-walking-estimates")
        if showsWalkingOptions {
            Text(freshWalkOrigin != nil
                 ? t("從目前位置 · 依直線距離估算", "From current position · straight-line estimate")
                 : t("從住家 · 依直線距離估算", "From home · straight-line estimate"))
                .font(.footnote)
            Button {
                requestingWalkOrigin = true
                walkingLocationUnavailable = false
                walkLocation.request { fix in
                    requestingWalkOrigin = false
                    guard let fix, fix.horizontalAccuracy >= 0, Date.now.timeIntervalSince(fix.timestamp) < 300 else {
                        walkingLocationUnavailable = true
                        return
                    }
                    walkingFix = fix
                }
            } label: {
                Label(t("使用目前位置估算步行時間", "Use current location for walking times"), systemImage: "location")
            }
            .buttonStyle(.borderless)
            .disabled(requestingWalkOrigin)
            .accessibilityIdentifier("home-walking-current")
            if requestingWalkOrigin { ProgressView() }
            if walkingLocationUnavailable {
                Text(t("無法定位。", "Current location unavailable.")).foregroundStyle(.secondary)
            }
            if freshWalkOrigin != nil {
                Button(t("改從住家估算", "Use home for walking times")) {
                    walkingFix = nil
                    walkingLocationUnavailable = false
                }
                .buttonStyle(.borderless)
            }
        }
    }

    private func pickupRow(_ visit: VisitEntry, featured: Bool = false, laterDay: String? = nil) -> some View {
        let place = visit.place
        let stop = place.kind == "schedule"
        let directions = nearbyDirections(for: visit)
        let walkingURL = directions.flatMap { self.walkingURL($0.destination) }
        let singleStream = visit.streams.count == 1 ? visit.streams.first : nil
        let placeName = place.address.isEmpty ? (place.operator ?? place.route ?? place.id) : place.address
        let parts = [place.area != area ? edition.municipalities().first(where: { $0.id == place.area }).map { local($0.name) } : nil,
                     place.district, place.operator ?? place.route].compactMap { $0 }.filter { !$0.isEmpty && !placeName.contains($0) }
        let key = [place.area, place.id, visit.serviceDate, String(visit.startMinute)].joined(separator: ":")
        let primaryReminder = activeSpot == key ? reminderFirst : (laterDay != nil || Int(visit.startMinute) - homeMinute > 30)
        let prominent = featured && hasPersonalPickup
        let openVisit = {
                if stop, laterDay == nil, let onTrackPickup {
                    onTrackPickup(PublicDestination(area: place.area, kind: .stop, id: place.id,
                        date: visit.serviceDate, stream: singleStream, language: language, district: nil))
                } else {
                    go(place.area, place.id, place.kind, serviceDate: visit.serviceDate, stream: singleStream)
                }
        }
        return VStack(alignment: .leading, spacing: 10) {
            Button(action: openVisit) {
                VStack(alignment: .leading, spacing: 5) {
                    if let laterDay {
                        pickupLabel(t("下次收運", "Next scheduled pickup") + " · " + laterDay, "calendar")
                            .font(.subheadline.weight(.medium))
                    }
                    if visit.saved { pickupLabel(t("已收藏站點", "Saved stop"), "bookmark.fill").font(.subheadline.weight(.medium)) }
                    if !stop { pickupLabel(t("限時收受點", "Timed drop-off"), "building.2") }
                    Text(visitTime(visit))
                        .font(prominent ? .largeTitle.bold().monospacedDigit() : .headline.monospacedDigit())
                        .foregroundStyle(.primary)
                    if featured && laterDay == nil {
                        let countdown = HomeVisitSelection.countdown(start: Int(visit.startMinute), minute: homeMinute, language: language)
                        let basis = visit.isDeparture ? t("預定駛離", "Scheduled departure") : t("班表", "Timetable")
                        pickupLabel(basis + " · " + countdown, "clock")
                            .font(.subheadline.weight(.medium)).foregroundStyle(.secondary)
                    }
                    WasteText(placeName).font(.headline).foregroundStyle(.primary)
                    if !parts.isEmpty {
                        WasteText(parts.joined(separator: " · ")).font(.subheadline).foregroundStyle(.secondary)
                    }
                    if let distances = walkingSummary(visit) { Text(distances).font(.subheadline).foregroundStyle(.secondary) }
                    if visit.streams.isEmpty {
                        Text(t("收運類別待確認", "Materials unconfirmed")).font(.subheadline).foregroundStyle(.primary)
                    } else {
                        MaterialChips(streams: visit.streams, label: status).font(.subheadline)
                    }
                    if !prominent {
                        let tracks = stop && laterDay == nil
                        pickupLabel(tracks ? t("追蹤這班收運", "Track this pickup")
                                    : (stop ? t("查看收運詳情", "View pickup details") : t("查看收受點", "View drop-off details")),
                                    tracks ? "location.viewfinder" : "chevron.right")
                            .font(.subheadline.weight(.semibold)).foregroundStyle(.tint).padding(.top, 3)
                    }
                }
                .lineLimit(nil)
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("upcoming-stop-" + place.id)

            if let note = directions?.pointNote {
                WasteText(local(note)).font(.footnote).foregroundStyle(.secondary)
            }
            let actions = textSize >= .xxLarge
                ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8))
                : AnyLayout(HStackLayout(alignment: .center, spacing: 8))
            if prominent {
                if primaryReminder {
                    reminderButton(visit).buttonStyle(EliseActionStyle(primary: true))
                } else if !stop, let walkingURL {
                    directionsLink(walkingURL, place: place).buttonStyle(EliseActionStyle(primary: true))
                } else {
                    Button(action: openVisit) {
                        pickupLabel(stop ? t("追蹤這班收運", "Track this pickup") : t("查看收受點", "View drop-off details"),
                                    "location.viewfinder")
                    }.buttonStyle(EliseActionStyle(primary: true))
                }
                actions {
                    if (stop || primaryReminder), let walkingURL { directionsLink(walkingURL, place: place) }
                    if stop { saveButton(place, name: placeName) }
                    if !primaryReminder && !stop { reminderButton(visit) }
                }
                .buttonStyle(EliseActionStyle(primary: false))
                if primaryReminder || (!stop && walkingURL != nil) {
                    Button(action: openVisit) {
                        pickupLabel(!stop ? t("查看收受點", "View drop-off details")
                            : laterDay == nil ? t("追蹤這班收運", "Track this pickup") : t("查看收運詳情", "View pickup details"),
                            stop ? "location.viewfinder" : "building.2")
                            .frame(minHeight: 44)
                    }.buttonStyle(.borderless)
                } else if stop {
                    reminderButton(visit).buttonStyle(.borderless).frame(minHeight: 44)
                }
            } else {
                if let walkingURL, let directions {
                    Link(destination: walkingURL) {
                        pickupLabel(local(directions.label), "figure.walk")
                            .foregroundStyle(.tint).frame(minHeight: 44, alignment: .leading)
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("home-stop-directions-" + place.id)
                }
                actions {
                    if stop { saveButton(place, name: placeName) }
                    reminderButton(visit)
                }.buttonStyle(HomePickupActionStyle()).font(.subheadline.weight(.medium))
            }
        }
        .padding(.vertical, 5)
        .onChange(of: key, initial: true) { _, newKey in
            // Freeze the choice for this visit while its countdown continues ticking.
            if featured, activeSpot != newKey {
                activeSpot = newKey
                reminderFirst = primaryReminder
            }
        }
    }

    private func directionsLink(_ url: URL, place: PlaceEntry) -> some View {
        Link(destination: url) { pickupLabel(t("步行路線", "Walking directions"), "figure.walk") }
            .accessibilityIdentifier("home-stop-directions-" + place.id)
    }

    private func pickupLabel(_ title: String, _ symbol: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 7) {
            Image(systemName: symbol).accessibilityHidden(true)
            WasteText(title)
                .lineLimit(nil)
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private func saveButton(_ place: PlaceEntry, name: String) -> some View {
            let isSaved = saved.contains { $0.area == place.area && $0.id == place.id }
            return Button { toggleSave(place.area, place.id, name: name) } label: {
                pickupLabel(isSaved ? t("取消收藏", "Unsave stop") : t("收藏站點", "Save stop"),
                            isSaved ? "bookmark.fill" : "bookmark")
            }
            .accessibilityIdentifier("home-stop-save-" + place.id)
    }

    private func reminderButton(_ visit: VisitEntry) -> some View {
        let place = visit.place
        return Button {
            var target = place
            target.time = HomeVisitSelection.clock(visit.startMinute)
            reminderPresentation = ReminderPresentation(place: target, date: visit.serviceDate)
        } label: {
            pickupLabel(t("設定收運提醒", "Set reminder"), "bell")
        }
        .accessibilityIdentifier("home-stop-reminder-" + place.id)
    }

    private func walkingSummary(_ visit: VisitEntry) -> String? {
        guard let distance = visit.distanceMetres, distance.isFinite else { return nil }
        let metres = Int(distance.rounded())
        let fromHome = visit.isHouseReference
            ? t("參考門牌距住家 \(metres) 公尺", "\(metres) m from home to the reference house")
            : t("距住家 \(metres) 公尺", "\(metres) m from home")
        let fix = freshWalkOrigin
        let walkDistance: Double
        if let fix, let point = visit.place.point {
            walkDistance = fix.distance(from: CLLocation(latitude: point.lat, longitude: point.lon))
        } else { walkDistance = distance }
        let minutes = Int(ceil(walkDistance / 80))
        let estimate = fix == nil
            ? t("從住家步行約 \(minutes) 分鐘", "~\(minutes) min walk from home")
            : t("從目前位置步行約 \(minutes) 分鐘", "~\(minutes) min walk from current position")
        return fromHome + " · " + estimate
    }

    private func visitTime(_ visit: VisitEntry) -> String {
        let start = HomeVisitSelection.clock(visit.startMinute)
        guard let end = visit.endMinute, end != visit.startMinute else { return start }
        return start + "–" + HomeVisitSelection.clock(end)
    }

    private func homeHeader(_ text: String) -> some View {
        Text(text).font(.headline).foregroundStyle(.primary).textCase(nil)
            .accessibilityAddTraits(.isHeader)
    }

    @ViewBuilder private var homePointControls: some View {
        Section {
            Button(t("使用目前位置", "Use current location")) {
                let draft = homeDraft
                location.request { fix in
                    guard draft == homeDraft, homeSettings == .point else { return }
                    guard let fix else {
                        homeProblem = t("無法取得位置，請輸入座標或選擇縣市。", "Location unavailable. Enter coordinates or choose a municipality.")
                        return
                    }
                    Task { await useFix(fix) }
                }
            }
        }
        Section(t("搜尋地址", "Search by address")) {
            TextField(t("查詢地址或地標", "Find an address or landmark"), text: $address)
            Button(t("搜尋地址（傳送至 Photon）", "Search address with Photon")) { Task { await addressLookup() } }
            ForEach(Array(addressMatches.prefix(10)), id: \.id) { match in
                Button {
                    homeProblem = nil
                    address = match.title
                    lat = String(match.point.lat)
                    lon = String(match.point.lon)
                    if map { centerHomeMap(on: match.point) }
                    addressMatches = []
                } label: { WasteText(match.title) }
            }
        }
        Section {
            disclosureToggle(t("輸入座標", "Enter coordinates"), "number", $manualCoordinates, "home-coordinate-toggle")
            if manualCoordinates {
                LabeledContent {
                    TextField(t("緯度", "Latitude"), text: $lat)
                        .multilineTextAlignment(.trailing)
                        .keyboardType(.numbersAndPunctuation)
                        .focused($coordinateField, equals: .latitude)
                        .submitLabel(.next)
                        .onSubmit { coordinateField = .longitude }
                } label: { Text(t("緯度", "Latitude")).accessibilityHidden(true) }
                LabeledContent {
                    TextField(t("經度", "Longitude"), text: $lon)
                        .multilineTextAlignment(.trailing)
                        .keyboardType(.numbersAndPunctuation)
                        .focused($coordinateField, equals: .longitude)
                        .submitLabel(.done)
                        .onSubmit { coordinateField = nil }
                } label: { Text(t("經度", "Longitude")).accessibilityHidden(true) }
            }
            Toggle(t("在地圖上選點", "Place a pin"), isOn: $map)
                .onChange(of: map) { _, shown in
                    if shown { centerHomeMap(on: draftHome ?? home) }
                }
            if map {
                if !connectivity.online {
                    Text(t("地圖圖資可能無法載入。你也可以輸入座標。",
                           "Map tiles may be unavailable. You can enter coordinates instead."))
                        .font(.footnote)
                }
                MapReader { reader in
                    Map(position: $homeMap) {
                        if let draftHome {
                            Marker(t("所選位置", "Selected point"),
                                   coordinate: CLLocationCoordinate2D(latitude: draftHome.lat, longitude: draftHome.lon))
                        }
                    }
                    .onTapGesture { point in
                        if let coordinate = reader.convert(point, from: .local) {
                            lat = String(coordinate.latitude)
                            lon = String(coordinate.longitude)
                        }
                    }
                }
                .frame(height: 280)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(t("住家位置地圖", "Home location map"))
                .accessibilityIdentifier("home-location-map")
            }
        }
    }

    private var homePointActions: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let homeProblem {
                Text(homeProblem).font(.footnote).accessibilityAddTraits(.updatesFrequently)
            } else if let draftHome, !manualCoordinates {
                Label(t("所選位置", "Selected point") + " · " + String(format: "%.5f, %.5f", draftHome.lat, draftHome.lon),
                      systemImage: "mappin.and.ellipse")
                    .font(.footnote).accessibilityAddTraits(.updatesFrequently)
            }
            HStack(spacing: 12) {
                Button {
                    coordinateField = nil
                    Task { await saveHome() }
                } label: {
                    Text(t("儲存住家位置", "Save home"))
                        .fontWeight(.semibold)
                        .frame(maxWidth: .infinity, minHeight: 30)
                }
                .buttonStyle(EliseActionStyle(primary: true))
                .accessibilityIdentifier("home-save")
                .disabled(lat.isEmpty || lon.isEmpty)
                if home != nil {
                    Button(role: .destructive) {
                        savedLat = ""; savedLon = ""; savedHomeMunicipality = ""
                        lat = ""; lon = ""; homeProblem = nil
                        homeSettings = nil
                    } label: {
                        Image(systemName: "trash").frame(minWidth: 44, minHeight: 44)
                    }
                    .accessibilityLabel(t("移除住家位置", "Remove home point"))
                }
            }
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 8)
        .background(.bar)
    }

    private var editionSection: some View {
        Section(t("資料版本", "Data edition")) {
            Text(release?.sourceRevision() ?? t("內建離線資料", "Bundled offline data"))
            regionalEditionStatus
            downloadEditionButton
        }
    }

    @ViewBuilder private var regionalEditionStatus: some View {
        if let region, region.area() == area {
            if region.editionId() != release?.id() {
                Text(t("此縣市使用先前下載的版本", "Using the previously downloaded municipality"))
            }
            if let retrieved = region.scheduleRetrievedAt() {
                Text(t("班表擷取時間", "Timetable retrieved") + " · " + retrieved)
                    .fixedSize(horizontal: false, vertical: true)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
        }
    }

    @ViewBuilder private var downloadConfirmation: some View {
        if downloadedArea == area {
            let name = edition.municipalities().first { $0.id == area }.map { local($0.name) } ?? area
            Label(t("\(name)班表已下載，可離線查看。", "The timetable for \(name) is available offline."),
                  systemImage: "checkmark.circle.fill")
                .accessibilityIdentifier("edition-download-success")
        }
    }

    private var downloadEditionButton: some View {
        Group {
            Button(t("更新並下載此縣市", "Update and download this municipality")) { downloadEdition(municipality: area) }
                .disabled(downloading)
                .accessibilityIdentifier("edition-download")
            if downloading { ProgressView(t("下載班表中", "Downloading timetable")) }
        }
    }

    private func downloadEdition(municipality: String) {
        guard !downloading else { return }
        downloading = true
        downloadedArea = nil
        error = nil
        Task {
            defer { downloading = false }
            do {
                if let release { await rememberSavedNames(from: release, stops: saved) }
                let (newRelease, newEdition) = try await EditionClient.local().update(area: municipality)
                error = nil
                onUpdate(newRelease, newEdition)
                if area == municipality { downloadedArea = municipality }
            } catch EditionError.StorageUnavailable {
                guard area == municipality else { return }
                self.error = t("無法儲存下載的資料。請確認儲存空間後再試一次。",
                               "Couldn’t save the download. Check available storage and try again.")
            } catch {
                guard area == municipality else { return }
                self.error = region?.area() == municipality
                    ? t("下載未完成，仍可使用先前的班表。", "Download failed. Your saved timetable is still available.")
                    : t("目前無法下載此縣市資料，請稍後再試。", "This municipality’s download is unavailable. Try again later.")
            }
        }
    }

    private var bulkySections: some View {
        Group {
            if let bulky {
                if !bulky.types.isEmpty {
                    Picker(t("物品種類", "Item type"), selection: Binding(get: { bulky.selectedType ?? "" }, set: { bulkyType = $0 })) {
                        Text(t("請選擇", "Select an item")).tag("")
                        ForEach(bulky.types, id: \.id) { WasteText(local($0.name)).tag($0.id) }
                    }
                    .accessibilityIdentifier("bulky-item-type")
                    .accessibilityValue(bulky.types.first { $0.id == bulky.selectedType }.map { local($0.name) } ?? t("請選擇", "Select an item"))
                }
                if !bulky.separateService {
                    if let eligibility = bulky.eligibility { WasteText(local(eligibility)) }
                    if let prepare = bulky.prepare { WasteText(local(prepare)) }
                    if let pickup = bulky.pickup { WasteText(local(pickup)) }
                    ForEach(bulky.channels.indices, id: \.self) { index in
                        let channel = bulky.channels[index]
                        if let value = channel.url, let url = URL(string: value), ["https", "tel"].contains(url.scheme ?? "") {
                            Link(destination: url) { WasteText(channel.label.map(local) ?? channel.phone ?? channel.kind) }
                            if channel.label != nil, let number = channel.phone { Text(number) }
                            if let detail = channel.detail { WasteText(local(detail)) }
                        }
                    }
                    if !bulky.channels.contains(where: { $0.kind == "online" }) {
                        Text(bulky.districtOnline ? t("部分地區可線上申請，請選擇收運地區。", "Select a district for local online forms.") : t("線上申請管道待確認。", "Online booking unverified."))
                    }
                }
                ForEach(bulky.instructions.indices, id: \.self) { index in
                    let entry = bulky.instructions[index]
                    WasteText(local(entry.label)).font(.headline)
                    WasteText(local(entry.detail))
                    if let action = entry.actionUrl, let label = entry.actionLabel,
                       let url = URL(string: action), ["https", "tel"].contains(url.scheme ?? "") {
                        Link(destination: url) { WasteText(local(label)) }
                    }
                    sourceLink(entry.sourceUrl, t("公布資料", "Publisher source"))
                }
                if bulky.selectedType != nil && bulky.instructions.isEmpty {
                    Text(t("當地收運規定待確認，請洽清潔隊。", "Local rules unverified. Ask your cleaning team."))
                }
                if !bulky.separateService {
                    if let date = bulky.nationalReviewed, date != bulky.reviewed { Text(t("全臺物品指引查核日期", "National item guidance reviewed") + " · " + date) }
                    Text(t("查核日期", "Reviewed") + " · " + bulky.reviewed)
                    ForEach(bulky.sourceUrls, id: \.self) { sourceLink($0, t("公布資料", "Publisher source")) }
                }
                CatalogCitations(release: release, urls: Array(Set(bulky.sourceUrls + bulky.instructions.map(\.sourceUrl))).sorted(), language: language)
            } else { editionSection }
        }
    }

    private var sourceSections: some View {
        Group {
            TextField(t("搜尋來源", "Search sources"), text: $query)
            Toggle(t("全臺", "All Taiwan"), isOn: $allSources)
            if !allSources { Text(t("目前縣市與全國來源", "Selected municipality and national sources")).font(.caption) }
            DisclosureGroup(t("日期說明", "About these dates")) {
                Text(t("來源更新指機關修訂日，指南更新指採用日期，查核指最近核對日期。", "Publisher updated is the agency’s revision date. Guide updated is when EliseWait adopted or changed the information. Guide checked is its latest verification."))
            }
            SourceCredits(edition: edition, language: language) { id in
                onDestination(PublicDestination(area: area, kind: .item, id: id, date: nil, stream: nil, language: language,
                                               district: district.isEmpty ? nil : district))
            }
            Text("\(loadedSources.count) " + t("筆來源", "sources")).accessibilityAddTraits(.isHeader)
            if loadedSources.isEmpty { Text(t("查無符合的來源", "No matching sources")) }
            ForEach(loadedSources, id: \.url) { source in
                VStack(alignment: .leading) {
                    sourceLink(source.url, source.title)
                    if let publisher = source.publisher { WasteText(publisher) }
                    if let checked = source.checked { Text(t("查閱", "Checked") + " · " + checked) }
                    if let updated = source.publisherUpdated { Text(t("來源更新", "Publisher updated") + " · " + updated) }
                    if let adopted = source.adopted { Text(t("指南更新", "Guide updated") + " · " + adopted) }
                    if let first = source.published { Text(t("首次發布", "First published") + " · " + first) }
                    if let date = source.publisherDateChecked, date != source.checked { Text(t("來源日期查核", "Publisher date checked") + " · " + date) }
                    WasteText(source.topics.map { sourceTopic($0, language: language) }.joined(separator: " · ")).font(.caption)
                    ForEach(source.snapshots, id: \.snapshot) { snapshot in
                        if let url = snapshotURL(snapshot.snapshot) {
                            Link(snapshot.area ?? t("檢視匯入檔案", "View imported file"), destination: url)
                            Text([snapshot.releaseYear.map(String.init), snapshot.count.map { "\($0) " + t("筆", "records") }, snapshot.snapshotImported].compactMap { $0 }.joined(separator: " · ")).font(.caption)
                            if let url = snapshot.licenseUrl { sourceLink(url, snapshot.license ?? t("授權", "License")) }
                        }
                    }
                    if let license = source.licenseUrl { sourceLink(license, source.license ?? t("授權", "License")) }
                }
            }
        }
    }

    private func placeLabel(_ place: PlaceEntry, heading: Bool = false, showTime: Bool = true) -> some View {
        VStack(alignment: .leading) {
            WasteText(place.address.isEmpty ? place.id : place.address)
                .font(heading ? .headline : .body)
                .accessibilityAddTraits(heading ? .isHeader : [])
            if let origin = directoryOrigin, let point = place.point {
                Text(String(placeDistance(origin: origin, destination: point)) + " m").font(.footnote)
            }
            let schedule = [showTime ? place.time : nil, showTime ? place.endTime : nil, place.district, place.village, place.route,
                            place.inventory.map(inventoryLabel), place.operator]
                .compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
            if !schedule.isEmpty {
                WasteText(schedule).font(.subheadline)
            }
        }
        .fixedSize(horizontal: false, vertical: true)
    }

    private func dayRow(_ row: AgendaDay, expanded: Bool = false) -> some View {
        let day = try? Date(row.date, strategy: .iso8601.year().month().day())
        let weekday = Date.FormatStyle(locale: Locale(identifier: language), timeZone: .gmt).weekday(.wide)
        return VStack(alignment: .leading, spacing: 7) {
            HStack(alignment: .top, spacing: 10) {
                Text(String(Int(row.date.suffix(2)) ?? 0)).font(.title2.bold())
                    .padding(7)
                    .background(EliseAppearance.tintedSurface, in: RoundedRectangle(cornerRadius: 8))
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(row.date).font(.headline).accessibilityAddTraits(.isHeader)
                    if let day { Text(verbatim: day.formatted(weekday)).font(.subheadline) }
                    if row.date == date { Text(t("今天", "Today")).font(.caption.bold()).foregroundStyle(.tint) }
                }
            }
            daySummary(row).font(.headline)
            if !expanded {
                if row.status != "scheduled" {
                    dayDetails(row)
                } else {
                    DisclosureGroup(t("收運詳情", "Collection details")) { dayDetails(row) }
                }
            }
        }
        .padding(.vertical, 5)
    }

    private func agendaMonth(_ month: String) -> String {
        guard let date = try? Date(month + "-01", strategy: .iso8601.year().month().day()) else { return month }
        return date.formatted(Date.FormatStyle(locale: Locale(identifier: language), timeZone: .gmt).year().month(.wide))
    }

    private var municipalTracker: String? {
        edition.municipalities().first { $0.id == area }?.trackerUrl
    }

    @ViewBuilder private func daySummary(_ day: AgendaDay) -> some View {
        if day.status == "scheduled", !day.streams.isEmpty {
            MaterialChips(streams: day.streams, label: status)
        } else {
            WasteText(dayHeadline(day))
        }
    }

    private func dayHeadline(_ day: AgendaDay) -> String {
        switch day.status {
        case "scheduled":
            return status(day.status)
        case "off":
            return day.routeBased
                ? t("沒有排定沿線收運站點", "No curbside stops scheduled")
                : t("沒有例行沿線收運", "No regular curbside pickup")
        case "special": return t("調整收運", "Special collection schedule")
        case "suspended": return t("暫停沿線收運", "Curbside collection suspended")
        default: return t("收運項目待確認", "Pickup schedule unverified")
        }
    }

    @ViewBuilder private func dayDetails(_ day: AgendaDay, includeEvidence: Bool = true) -> some View {
        if let note = day.note ?? day.scope {
            WasteText(local(note)).font(.subheadline)
        } else if day.routeBased && day.status == "scheduled" {
            Text(t("部分站點收運，請查看站點班表。", "Pickup at some stops. Check your stop’s timetable."))
                .font(.subheadline)
        }
        ForEach(day.recyclingGroups.indices, id: \.self) { index in
            let group = day.recyclingGroups[index]
            VStack(alignment: .leading, spacing: 3) {
                WasteText(local(group.name), stream: "recycling").font(.subheadline.bold())
                if let examples = group.examples { WasteText(local(examples)).font(.subheadline) }
            }
            .accessibilityElement(children: .combine)
        }
        ForEach(day.events.indices, id: \.self) { index in
            let event = day.events[index]
            VStack(alignment: .leading, spacing: 3) {
                if district.isEmpty, let place = event.district { Text(local(place)).font(.subheadline.bold()) }
                WasteText(local(event.note)).font(.subheadline)
                if let url = event.sourceUrl {
                    daySourceLink(url, t("查看公告", "Read notice"))
                        .accessibilityLabel(t("查看公告", "Read notice") + " · " + local(event.note))
                }
            }
        }
        if includeEvidence { dayEvidence(day) }
    }

    private func daySourceLink(_ url: String, _ label: String) -> some View {
        sourceLink(url, label + " ↗")
            .font(.subheadline.weight(.medium))
            .frame(minHeight: 44, alignment: .leading)
    }

    @ViewBuilder private func dayEvidence(_ day: AgendaDay) -> some View {
        let tracker = municipalTracker
        let primary = day.primarySource ?? tracker
        let urgent = ["unknown", "special", "suspended"].contains(day.status)
        let label = day.status == "unknown" ? t("查官方班表", "Official timetable")
            : urgent ? t("市府收運公告", "Official service notice") : t("收運班表", "Collection schedule")
        if urgent, let primary { daySourceLink(primary, label) }
        let sources = [primary].compactMap { $0 } + day.evidenceUrls.filter { $0 != primary }
        let stopLookup = day.routeBased && tracker != primary ? tracker : nil
        let showStopLookup = region?.hasPlaceDirectory(kind: "schedule") == false
        if !sources.isEmpty {
            DisclosureGroup(t("班表來源", "Timetable sources")) {
                ForEach(sources, id: \.self) { url in
                    sourceCitation(url, fallback: url == primary ? label : URL(string: url)?.host ?? label)
                }
                if let stopLookup, !showStopLookup {
                    daySourceLink(stopLookup, t("查官方站點", "Find an official stop"))
                }
            }
            .font(.subheadline)
            // Separate the disclosure from the next action in the two-column Home view.
            .frame(minHeight: 44)
            .accessibilityIdentifier("day-sources-" + day.date)
        }
        if let stopLookup, showStopLookup {
            daySourceLink(stopLookup, t("查官方站點", "Find an official stop"))
        }
    }

    private func sourceCitation(_ url: String, fallback: String) -> some View {
        let record = daySources[url]
        return VStack(alignment: .leading, spacing: 3) {
            daySourceLink(url, record?.title ?? fallback)
            if let record {
                let publisherLabel = switch record.dateBasis {
                case "catalog": t("來源目錄更新", "Publisher catalogue updated")
                case "resource": t("來源檔案更新", "Publisher file updated")
                default: t("來源更新", "Publisher updated")
                }
                let unknown = t("未確認", "Unconfirmed")
                if usingBundledSourceDates { Text(t("內建資料的查核紀錄", "Bundled source record")).bold() }
                Text(publisherLabel + " · " + (record.publisherUpdated ?? unknown))
                Text(t("指南更新", "Guide updated") + " · " + (record.adopted ?? unknown))
                Text(t("指南查核", "Guide checked") + " · " + (record.checked ?? unknown))
            }
        }
        .font(.footnote)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.bottom, 6)
    }

    private var dayCitationURLs: [String] {
        guard isActive, page == .agenda || page == .home,
              loadedAgendaKey == [area, district, date], !agenda.isEmpty else { return [] }
        let days = page == .home ? agenda.prefix(1) : agenda[...]
        var urls = Set(days.flatMap(\.evidenceUrls))
        if page == .home { urls.formUnion(currentNearby?.evidenceUrls ?? []) }
        if let tracker = municipalTracker { urls.insert(tracker) }
        return urls.sorted()
    }

    private func loadDaySources() async {
        let urls = dayCitationURLs
        guard !urls.isEmpty else { daySources = [:]; return }
        if let release {
            if connectivity.online { try? await EditionClient.local().prepare(release, id: "reference") }
            guard !Task.isCancelled else { return }
            if let records = try? await Task.detached(priority: .utility, operation: {
                try release.sourceDetails(urls: urls)
            }).value {
                guard !Task.isCancelled else { return }
                daySources = Dictionary(uniqueKeysWithValues: records.map { ($0.url, $0) })
                usingBundledSourceDates = false
                return
            }
        }
        let records = await Task.detached(priority: .utility) {
            guard let bundle = Bundle.main.url(forResource: "sorting", withExtension: nil),
                  let data = try? Data(contentsOf: bundle.appendingPathComponent("source-records.json"))
            else { return [PublishedSource]() }
            return (try? publishedSourceDetails(data: data, urls: urls)) ?? []
        }.value
        guard !Task.isCancelled else { return }
        daySources = Dictionary(uniqueKeysWithValues: records.map { ($0.url, $0) })
        usingBundledSourceDates = release != nil
    }

    private func status(_ value: String) -> String {
        switch value {
        case "food": t("廚餘", "Food scraps")
        case "garbage", "general": t("一般垃圾", "General waste")
        case "bulky": t("大型廢棄物", "Bulky items")
        case "recycling": t("資源回收", "Recycling")
        case "scheduled": t("有收運", "Collection scheduled")
        case "off": t("無例行收運", "No regular service")
        case "suspended": t("暫停收運", "Collection suspended")
        case "special": t("班次調整", "Special schedule")
        default: t("尚待查證", "Unverified")
        }
    }

    @ViewBuilder private func sourceLink(_ value: String, _ label: String) -> some View {
        if let url = URL(string: value), url.scheme == "https" { Link(destination: url) { WasteText(label) } }
    }

    private func walkingURL(_ destination: String) -> URL? {
        var parts = URLComponents(string: "https://maps.apple.com/")!
        parts.queryItems = [URLQueryItem(name: "daddr", value: destination), URLQueryItem(name: "dirflg", value: "w")]
        return parts.url
    }

    private func toggleSave(_ area: String, _ id: String, name: String? = nil) {
        var stops = Set(saved.map { "\($0.area):\($0.id)" })
        var names = savedNames
        let key = "\(area):\(id)"
        if stops.insert(key).inserted {
            if let name, !name.isEmpty { names[key] = name }
        } else {
            stops.remove(key)
            names.removeValue(forKey: key)
        }
        savedRaw = stops.sorted().joined(separator: "\n")
        savedNamesData = (try? JSONEncoder().encode(names)) ?? Data()
    }

    private func rememberSavedNames(from release: Release, stops: [SavedStop]) async {
        guard !stops.isEmpty else { return }
        let found = await Task.detached(priority: .utility) { release.savedStopNames(saved: stops) }.value
        guard !Task.isCancelled, !found.isEmpty else { return }
        let keys = Set(saved.map { "\($0.area):\($0.id)" })
        let previous = savedNames
        let names = previous.merging(found.filter { keys.contains($0.key) }) { _, current in current }
        if names != previous { savedNamesData = (try? JSONEncoder().encode(names)) ?? Data() }
    }

    private func addressLookup() async {
        let draft = homeDraft
        let query = address
        let city = area
        let preferredDistrict = district
        guard !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
        if boundaries == nil, let folder = Bundle.main.url(forResource: "sorting", withExtension: nil) {
            boundaries = try? await Task.detached(priority: .utility) {
                try BoundaryIndex.open(data: Data(contentsOf: folder.appendingPathComponent("boundaries.json")))
            }.value
        }
        let center = boundaries?.searchCenter(area: city, district: preferredDistrict)
        let names = edition.districts(area: city).map { $0.name.zh }
        async let online = try? AddressLookup.photon(query, language: language, districts: names, center: center)
        let stops = await Task.detached(priority: .userInitiated) { [region] () -> [AddressMatch] in
            guard let region, region.area() == city else { return [] }
            var matches: [AddressMatch] = []
            for district in preferredDistrict.isEmpty ? [""] : [preferredDistrict, ""] {
                for kind in ["schedule", "facilities"] {
                    let filter = PlaceFilter(kind: kind, district: district, query: query,
                        date: nil, stream: "", route: "", bounds: nil, limit: 10, inventory: nil)
                    for place in (try? region.list(filters: filter)) ?? [] {
                        guard let point = place.point else { continue }
                        let street = place.address.isEmpty ? place.operator ?? place.id : place.address
                        let label = [place.district.flatMap { street.contains($0) ? nil : $0 }, street]
                            .compactMap { $0 }.joined(separator: " ")
                        matches.append(AddressMatch(title: label, point: point))
                    }
                }
            }
            return matches
        }.value
        let network = await online
        guard homeDraft == draft, homeSettings == .point, address == query, area == city, district == preferredDistrict else { return }
        var seen = Set<String>()
        addressMatches = (stops + (network ?? [])).filter { seen.insert($0.id).inserted }
        homeProblem = network == nil ? t("地址查詢暫時無法使用，仍可使用離線站點或在地圖選點。", "Address search is unavailable. Use a downloaded stop or choose a point on the map.")
            : addressMatches.isEmpty ? t("找不到地址或站點。", "No matching address or stop.") : nil
    }

    private func startHomeDraft() {
        homeDraft = UUID()
        lat = savedLat
        lon = savedLon
        map = false
        manualCoordinates = false
        homeProblem = nil
        address = ""
        addressMatches = []
        homeSettings = .point
    }

    private func saveHome() async {
        let draft = homeDraft
        let draftLat = lat
        let draftLon = lon
        let latitude = draftLat.trimmingCharacters(in: .whitespacesAndNewlines)
        let longitude = draftLon.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let a = Double(latitude), let b = Double(longitude), abs(a) <= 90, abs(b) <= 180 else {
            homeProblem = t("請檢查緯度和經度。", "Check the latitude and longitude.")
            return
        }
        let local = await lookup(Coordinates(lat: a, lon: b), accuracy: 0, manual: true)
        guard !Task.isCancelled, draft == homeDraft, homeSettings == .point,
              lat == draftLat, lon == draftLon else { return }
        guard let local else {
            homeProblem = t("無法確認此點位於哪個縣市。請調整位置。",
                            "Couldn’t confirm a Taiwan city or county here. Adjust the pin or coordinates.")
            return
        }
        savedLat = latitude
        savedLon = longitude
        savedHomeMunicipality = local.area
        map = false
        area = local.area
        district = local.district
        homeProblem = nil
        homeSettings = nil
    }

    private func centerHomeMap(on point: Coordinates?) {
        homeMap = .region(MKCoordinateRegion(
            center: CLLocationCoordinate2D(latitude: point?.lat ?? 23.7, longitude: point?.lon ?? 120.9),
            span: MKCoordinateSpan(latitudeDelta: point == nil ? 3.5 : 0.035,
                                   longitudeDelta: point == nil ? 3.0 : 0.035)))
    }

    private func locateCollectionArea() {
        localityProblem = nil
        let originalCity = area
        let originalDistrict = district
        location.request { fix in
            Task {
                guard homeSettings == .locality else { return }
                let point = fix.map { Coordinates(lat: $0.coordinate.latitude, lon: $0.coordinate.longitude) }
                var locality: Locality?
                if let point, let fix { locality = await lookup(point, accuracy: fix.horizontalAccuracy, manual: false) }
                guard homeSettings == .locality, area == originalCity, district == originalDistrict else { return }
                if let locality {
                    area = locality.area
                    district = locality.district
                } else {
                    localityProblem = t("無法確認所在地，請手動選擇縣市。", "Location unavailable. Choose your municipality.")
                }
            }
        }
    }

    private func useFix(_ fix: CLLocation) async {
        guard homeSettings == .point else { return }
        let draft = homeDraft
        let point = Coordinates(lat: fix.coordinate.latitude, lon: fix.coordinate.longitude)
        lat = String(point.lat)
        lon = String(point.lon)
        if map { centerHomeMap(on: point) }
        let local = await lookup(point, accuracy: fix.horizontalAccuracy, manual: false)
        guard !Task.isCancelled, homeSettings == .point, draft == homeDraft,
              lat == String(point.lat), lon == String(point.lon) else { return }
        if local != nil {
            homeProblem = nil
        } else {
            homeProblem = t("無法確認行政區，請手動選擇。", "Your locality is uncertain. Choose the municipality manually.")
        }
    }

    private func go(_ city: String, _ id: String, _ kind: String, serviceDate: String? = nil, stream: String? = nil) {
        onDestination(PublicDestination(area: city, kind: kind == "facilities" ? .facility : .stop, id: id,
            date: serviceDate ?? date, stream: stream, language: language, district: nil))
    }

    private func lookup(_ point: Coordinates, accuracy: Double, manual: Bool) async -> Locality? {
        if let active = release {
            do {
                return try await Task.detached(priority: .utility) {
                    try active.locality(point: point, accuracy: accuracy, manual: manual)
                }.value
            } catch { /* Recover with the bundled boundaries when the edition pack is unavailable. */ }
        }
        if let boundaries { return boundaries.locality(point: point, accuracy: accuracy, manual: manual) }
        guard let folder = Bundle.main.url(forResource: "sorting", withExtension: nil) else { return nil }
        let index = try? await Task.detached(priority: .utility) {
            try BoundaryIndex.open(data: Data(contentsOf: folder.appendingPathComponent("boundaries.json")))
        }.value
        boundaries = index
        return index?.locality(point: point, accuracy: accuracy, manual: manual)
    }

    private func load() async {
        let context = request
        let state = await Task.detached(priority: .userInitiated) {
            let agenda = try? edition.agenda(context: context)
            let directory = page == .home ? nil : release.flatMap { current in
                try? NativePerformance.measure("Regional Index") { try current.region(area: context.area) }
            }
            return (agenda, directory)
        }.value
        guard !Task.isCancelled else { return }
        agenda = state.0 ?? []
        loadedAgendaKey = [context.area, context.district ?? "", context.date]
        if page != .home { region = state.1 }
        if page == .home, let release {
            let names = savedNames
            await rememberSavedNames(from: release, stops: saved.filter { names["\($0.area):\($0.id)"] == nil })
        }
    }

    private func filter(_ bounds: Bounds?) -> PlaceFilter {
        PlaceFilter(kind: placesKind, district: district, query: query, date: showsTimetable && !allDates ? date : nil,
                    stream: stream, route: routeFilter, bounds: bounds, limit: bounds == nil ? 20 : 1000,
                    inventory: binInventory)
    }

    private func reloadDirectory() async {
        if page == .sources {
            let input = query, city = allSources ? "" : area, current = release
            let result = await Task.detached(priority: .userInitiated) {
                if let current, let client = try? EditionClient.local() {
                    if let _ = try? await client.prepare(current, id: "reference"),
                       let rows = try? current.sources(area: city, query: input) { return rows }
                }
                guard let bundle = Bundle.main.url(forResource: "sorting", withExtension: nil),
                      let data = try? Data(contentsOf: bundle.appendingPathComponent("source-records.json")) else { return [] as [PublishedSource] }
                return (try? directorySources(data: data, area: city, query: input)) ?? []
            }.value
            if !Task.isCancelled { loadedSources = result }
        }
        guard page == .places, let region, region.area() == area else { return }
        let key = directoryKey
        let context = discoveryContext
        // Retain all loaded pages and the current row identities during a minute refresh.
        var criteria = filter(nil)
        if let currentDirectoryPage {
            criteria.limit = max(criteria.limit, UInt32(clamping: currentDirectoryPage.rows.count))
        }
        let filters = criteria
        let result = try? await Task.detached(priority: .userInitiated) { try region.discover(filters: filters, context: context, offset: 0) }.value
        guard !Task.isCancelled, directoryKey == key else { return }
        directoryPage = result?.page
        directoryError = result == nil
        directoryTotal = Int(result?.total ?? 0)
        nextDirectoryDate = result?.nextDate
        if loadedDirectoryKey != directoryFilters {
            materialSummaries = [:]
            reviewedPickups = []
        }
        loadedDirectoryKey = directoryFilters
        let stopRows = result?.page.rows ?? []
        await summarizeMaterials(stopRows, for: key)
        guard !Task.isCancelled, directoryKey == key else { return }
        if showsTimetable, ["new-taipei","kaohsiung","tainan","chiayi-city"].contains(area), query.isEmpty, !savedOnly {
            var previewFilter = filters
            previewFilter.kind = "reviewed-routes"
            let lookup = previewFilter
            let previews = try? await Task.detached(priority: .utility) { try region.discover(filters: lookup, context: context, offset: 0).page.rows }.value
            guard !Task.isCancelled, directoryKey == key else { return }
            reviewedPickups = previews ?? []
        }
        await loadMap()
    }

    private func summarizeMaterials(_ rows: [PlaceEntry], for key: [String]) async {
        guard showsTimetable, let region, region.area() == area else { return }
        let selected = date, material = stream, days = discoveryContext.days
        let summaries = await Task.detached(priority: .utility) {
            var result: [String: [String]] = [:]
            for row in rows {
                if let visit = region.visitDetail(id: row.id, date: selected, stream: material, days: days), visit.scheduled {
                    result[row.id] = visit.materials
                }
            }
            return result
        }.value
        if !Task.isCancelled && directoryKey == key { materialSummaries.merge(summaries) { _, updated in updated } }
    }

    private func loadMorePlaces() {
        guard !loadingMorePlaces, let region, region.area() == area,
              let current = currentDirectoryPage, let offset = current.nextOffset else { return }
        let key = directoryKey
        let filters = filter(nil), context = discoveryContext
        loadingMorePlaces = true
        Task {
            defer { loadingMorePlaces = false }
            let batch = try? await Task.detached(priority: .userInitiated) {
                try region.discover(filters: filters, context: context, offset: offset).page
            }.value
            guard directoryKey == key, let page = currentDirectoryPage, page.nextOffset == offset, let batch else { return }
            directoryPage = PlacePage(rows: page.rows + batch.rows, nextOffset: batch.nextOffset)
            await summarizeMaterials(batch.rows, for: key)
        }
    }

    private func loadMap() async {
        guard page == .places, let region, let mapBounds else { return }
        let filters = filter(mapBounds), context = discoveryContext
        let result = try? await Task.detached(priority: .userInitiated) {
            try NativePerformance.measure("Visible Places") { try region.discover(filters: filters, context: context, offset: 0).page.rows }
        }.value
        if !Task.isCancelled { visible = result ?? [] }
    }
}

private struct WideHomeButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .foregroundStyle(.tint)
            .contentShape(Rectangle())
            .opacity(configuration.isPressed ? 0.7 : 1)
    }
}

private struct HomePickupActionStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .foregroundStyle(.primary)
            .padding(.horizontal, 8)
            .padding(.vertical, 5)
            .frame(maxWidth: .infinity, minHeight: 44)
            .background(Color(uiColor: .tertiarySystemFill),
                        in: RoundedRectangle(cornerRadius: 10))
            .opacity(configuration.isPressed ? 0.6 : 1)
    }
}

enum HomeVisitSelection {
    static func radius(covering distance: Double) -> Double {
        [100, 200, 400, 800].first { $0 + 1e-8 >= distance } ?? .infinity
    }

    static func radius(for visits: [VisitEntry]) -> Double {
        radius(covering: visits.filter { !$0.saved }.compactMap(\.distanceMetres).max() ?? 0)
    }

    static func matching(_ visits: [VisitEntry], within radius: Double, sortByDistance: Bool,
                         showPast: Bool, minute: Int) -> [Int] {
        var matches = visits.indices.filter { index in
            let visit = visits[index]
            let distance = visit.distanceMetres ?? .infinity
            return distance <= radius + 1e-8 && (showPast || Int(visit.endMinute ?? visit.startMinute) >= minute)
        }
        if sortByDistance {
            matches.sort {
                let first = visits[$0].distanceMetres ?? .infinity
                let second = visits[$1].distanceMetres ?? .infinity
                return first == second ? $0 < $1 : first < second
            }
        }
        return matches
    }

    static func clock(_ minute: UInt16) -> String {
        String(format: "%02d:%02d", Int(minute) / 60, Int(minute) % 60)
    }

    static func countdown(start: Int, minute: Int, language: String) -> String {
        let remaining = start - minute
        guard remaining > 0 else { return language == "en" ? "Within the scheduled window" : "目前為班表時段" }
        let hours = remaining / 60, minutes = remaining % 60
        if hours > 0 {
            return language == "en" ? "in \(hours) h \(minutes) min" : "還有 \(hours) 小時 \(minutes) 分鐘"
        }
        return language == "en" ? "in \(minutes) min" : "還有 \(minutes) 分鐘"
    }
}

private extension ServiceScreen {
    var nearbyLoadKey: [String] {
        guard page == .home else { return [] }
        return previewKey + [String(isActive), String(scenePhase == .active), String(connectivity.online), String(nearbyRetry)]
    }

    var currentNearby: NearbyResult? { computedPreviewKey == previewKey ? nearbyResult : nil }
    var preview: [VisitEntry] {
        guard let currentNearby else { return [] }
        return (nearbySelection?.indexes ?? currentNearby.previewIndexes).map { currentNearby.visits[Int($0)] }
    }
    var previewRadius: UInt32 { nearbySelection?.radius ?? currentNearby?.previewRadius ?? 50 }

    var laterPickupKey: [String] {
        guard page == .home, isActive, scenePhase == .active, currentNearby?.coverage == .covered,
              preview.isEmpty else { return [] }
        return previewKey + nearbyRegions.keys.sorted()
    }

    func loadLaterPickup() async {
        laterPickup = nil
        let key = laterPickupKey
        let now = Date.now
        guard !key.isEmpty, request.date == SortingStore.taiwanDate(at: now) else { return }
        let sources = nearbyRegions.keys.sorted().compactMap { nearbyRegions[$0] }
        let query = NearbyRequest(context: request, nowMinute: 0, home: activeHomePoint, radius: .infinity, saved: saved)
        let lookup = Task.detached(priority: .utility) { () -> (day: String, visit: VisitEntry)? in
            var query = query
            for offset in 1...7 {
                guard !Task.isCancelled else { return nil }
                let day = SortingStore.taiwanDate(at: now.addingTimeInterval(Double(offset) * 86_400))
                query.context.date = day
                guard let result = try? nearby(regions: sources, request: query) else { continue }
                let localVisit: (VisitEntry) -> Bool = { visit in
                    visit.place.area == query.context.area &&
                        (query.context.district == nil || visit.place.district == query.context.district)
                }
                let preferred = result.previewIndexes.lazy.map { result.visits[Int($0)] }.first(where: localVisit)
                if let visit = preferred ?? result.visits.first(where: localVisit) { return (day, visit) }
            }
            return nil
        }
        let result = await withTaskCancellationHandler(operation: { await lookup.value }, onCancel: { lookup.cancel() })
        guard !Task.isCancelled, key == laterPickupKey else { return }
        laterPickup = result.map { (key, $0.day, $0.visit) }
    }

    var activeHomePoint: Coordinates? {
        guard savedHomeMunicipality == area || (savedHomeMunicipality.isEmpty && legacyHomeKey == [savedLat, savedLon, area])
        else { return nil }
        return home
    }

    var nearbyListAvailable: Bool {
        guard let currentNearby else { return false }
        return currentNearby.coverage == .covered || !currentNearby.visits.isEmpty
    }

    func nearbyDirections(for visit: VisitEntry) -> PlaceDirections? {
        guard let directory = nearbyRegions[visit.place.area] else { return nil }
        let city = edition.municipalities().first { $0.id == visit.place.area }?.name.zh ?? ""
        return directory.placeDirections(kind: visit.place.kind, id: visit.place.id, city: city)
    }

    func loadNearby() async {
        let key = previewKey
        if computedPreviewKey == key && currentNearby != nil && missingTimetables.isEmpty {
            loadingTimetables = false
            return
        }
        let context = request
        let online = connectivity.online
        let stops = saved
        loadingTimetables = true
        defer { if !Task.isCancelled && key == previewKey { loadingTimetables = false } }

        if savedHomeMunicipality.isEmpty, let point = home {
            let municipality = await lookup(point, accuracy: 0, manual: true)?.area
            guard !Task.isCancelled, key == previewKey else { return }
            legacyHomeKey = [savedLat, savedLon, municipality ?? ""]
        }
        guard let release else {
            if online, let client = try? EditionClient.local() {
                do {
                    let (newRelease, edition) = try await client.update(area: context.area)
                    guard !Task.isCancelled, key == previewKey else { return }
                    onUpdate(newRelease, edition)
                    return
                } catch { /* Show the municipal lookup and retry below. */ }
            }
            guard !Task.isCancelled, key == previewKey else { return }
            nearbyRegions = [:]
            nearbyResult = nil
            nearbySelection = nil
            missingTimetables = [context.area]
            computedPreviewKey = key
            return
        }
        let point = activeHomePoint
        let ids = release.nearbyRegionIds(area: context.area, home: point, saved: stops)
        let editionKey = [release.id(), String(editionActivation)]
        let cached = nearbyRegionEdition == editionKey ? nearbyRegions : [:]
        var directories = await Task.detached(priority: .userInitiated) {
            var found = [String: RegionalDirectory]()
            for id in ids {
                if Task.isCancelled { break }
                found[id] = cached[id] ?? (try? release.region(area: id))
            }
            return found
        }.value
        guard !Task.isCancelled, key == previewKey else { return }
        var missing = ids.filter { directories[$0] == nil }
        if !ids.contains(context.area) { missing.append(context.area) }
        let query = NearbyRequest(context: context, nowMinute: UInt16(homeMinute), home: point, radius: .infinity, saved: stops)

        func show(_ available: [String: RegionalDirectory], missing: [String]) async {
            let sources = available.keys.sorted().compactMap { available[$0] }
            let result = try? await Task.detached(priority: .userInitiated) {
                try nearby(regions: sources, request: query)
            }.value
            guard !Task.isCancelled, key == previewKey else { return }
            nearbyRegions = available
            nearbyRegionEdition = editionKey
            region = available[context.area]
            missingTimetables = result == nil && missing.isEmpty ? [context.area] : missing
            nearbyResult = result
            nearbySelection = result?.clock.atMinute(minute: UInt16(homeMinute))
            computedPreviewKey = key
        }

        if !directories.isEmpty || !online || missing.isEmpty {
            await show(directories, missing: missing)
        }
        guard !Task.isCancelled, key == previewKey, online, !missing.isEmpty else { return }
        // Existing regional editions stay usable while the missing timetables download.
        if let client = try? EditionClient.local() {
            for id in missing {
                guard !Task.isCancelled, key == previewKey else { return }
                do {
                    try await client.prepare(release, id: "region-" + id)
                    directories[id] = try await Task.detached(priority: .userInitiated) { try release.openRegion(area: id) }.value
                    try? await Task.detached(priority: .utility) { try release.keepRegion(area: id) }.value
                } catch {
                    guard !Task.isCancelled, key == previewKey else { return }
                    // A prior edition can still have cached regions after its other packs have left the server.
                    if id == context.area, let updated = try? await client.update(area: id) {
                        guard !Task.isCancelled, key == previewKey else { return }
                        onUpdate(updated.0, updated.1)
                        return
                    }
                }
            }
        }
        guard !Task.isCancelled, key == previewKey else { return }
        if missing.contains(context.area), directories[context.area] != nil, let sorting = try? await Task.detached(priority: .utility, operation: { try release.sorting() }).value {
            guard !Task.isCancelled, key == previewKey else { return }
            onUpdate(release, sorting)
        } else {
            await show(directories, missing: missing.filter { directories[$0] == nil })
        }
    }

    @ViewBuilder var nearbyCoverage: some View { nearbyCoverageDetails(full: false) }

    @ViewBuilder func nearbyCoverageDetails(full: Bool) -> some View {
        let result = currentNearby
        let ready = computedPreviewKey == previewKey
        if !ready || loadingTimetables {
            ProgressView(t("查詢收運班次中", "Checking pickup timetables"))
                .accessibilityIdentifier("home-pickups-loading")
        }
        if ready {
            if let result {
                if result.coverage == .unpublished {
                    Text(t("本站尚無此縣市的站點班表。", "A pickup timetable for this municipality is unavailable here."))
                    officialPickupLookup
                } else if result.coverage == .addressOnly {
                    Text(t("部分站點僅提供地址，請依站名查詢。", "Some stops have addresses only. Search the local timetable by stop name."))
                    Button(t("查看當地站點", "Browse local stops")) { onOpenHomeAction(.places) }
                    officialPickupLookup
                }
                if result.uncertain {
                    Text(t("部分站點的當日時間待確認。", "Times are unconfirmed at some sites."))
                    officialPickupLookup
                }
                ForEach(result.notice.indices, id: \.self) { index in
                    sourceLink(result.noticeUrls[index], local(result.notice[index]))
                }
                if !full && preview.isEmpty && result.coverage == .covered
                    && !result.uncertain && result.notice.isEmpty && missingTimetables.isEmpty {
                    Text(t("今日已公布的班表查無後續收運。", "No further pickups on today’s published timetables."))
                        .accessibilityIdentifier("home-pickups-ended")
                }
                if !result.evidenceUrls.isEmpty {
                    DisclosureGroup(t("政府資料", "Government sources")) {
                        ForEach(result.evidenceUrls, id: \.self) { url in
                            sourceCitation(url, fallback: URL(string: url)?.host ?? t("官方班表", "Official timetable"))
                        }
                    }
                }
            }
            if !missingTimetables.isEmpty && !loadingTimetables {
                let names = edition.municipalities().filter { missingTimetables.contains($0.id) }.map { local($0.name) }
                Text(connectivity.online
                     ? t("無法載入部分班表：", "Couldn’t load the timetable for ") + names.joined(separator: "、")
                     : t("目前離線，尚未下載的班表：", "Offline. Timetables still needed for ") + names.joined(separator: "、"))
                    .accessibilityIdentifier("home-pickups-unavailable")
                if connectivity.online {
                    Button(t("重試下載班表", "Retry timetable download")) { nearbyRetry += 1 }
                        .accessibilityIdentifier("home-pickups-retry")
                }
                officialPickupLookup
            }
        }
    }

    @ViewBuilder var officialPickupLookup: some View {
        if let city = edition.municipalities().first(where: { $0.id == area }) {
            sourceLink(city.trackerUrl, t("官方清運查詢", "Official collection lookup"))
        }
    }
}
