import SwiftUI
import UIKit

@main
struct EliseWaitApp: App {
    @UIApplicationDelegateAdaptor(PushDelegate.self) private var push

    var body: some Scene {
        WindowGroup { EliseWaitRoot() }
    }
}

struct DestinationRequest {
    let target: PublicDestination?
    var tracksPickup = false
    var showsPlacesMap = false
    let delivery = UUID()
}

private struct PresentedService: Identifiable {
    let page: ServicePage
    var bulkyItem: String?
    var id: ServicePage { page }
}

private enum MainTab: Hashable { case home, sorting, places, agenda, more }

// An incoming link gets its own location. Browsing another area must never
// replace the municipality, district or language used by Home on the next launch.
struct VisitLocation: Equatable {
    var area: String
    var district: String
    var village = ""
    var language: String?

    func viewing(_ target: PublicDestination) -> Self {
        Self(area: target.area, district: target.district ?? (target.area == area ? district : ""),
             village: target.village ?? "", language: target.language)
    }
}

private struct EliseWaitRoot: View {
    @State private var tab: MainTab = .home
    @AppStorage("language") private var defaultLanguage = Locale.preferredLanguages.first?.hasPrefix("en") == true ? "en" : "zh-Hant-TW"
    @AppStorage("municipality") private var homeArea = "taipei"
    @AppStorage("district") private var homeDistrict = ""
    @AppStorage("village") private var homeVillage = ""
    @State private var views: [MainTab: VisitLocation] = [:]
    @State private var linkedGuide = false
    private var homeLocation: VisitLocation {
        VisitLocation(area: homeArea, district: homeDistrict, village: homeVillage)
    }
    private var guideLocation: VisitLocation { views[.sorting] ?? homeLocation }
    private var area: String { guideLocation.area }
    private var district: String { guideLocation.district }
    private var village: String { guideLocation.village }
    private var language: String { views[tab]?.language ?? defaultLanguage }
    @State private var guideExpanded = false
    @State private var guideStep: String?
    @State private var release: Release?
    @State private var editionActivation = 0
    @State private var servicePage: PresentedService?
    @State private var destination: DestinationRequest?
    @State private var tag = ""
    @SceneStorage("selected-item") private var item: String?
    @SceneStorage("shared-item-date") private var linkedItemDate: String?
    @SceneStorage("sorting-query") private var query = ""
    @State private var condition: String?
    @State private var edition: Edition?
    @State private var catalog: MunicipalCatalog?
    @State private var streamCategory = ""
    @State private var moreMatches = false
    private var hits: [CatalogRow] {
        let all = catalog?.rows ?? []
        return query.isEmpty || moreMatches ? all : Array(all.prefix(9))
    }
    @State private var guidance: ItemGuidance?
    @State private var resolvedGuidanceKey: [String] = []
    @State private var failed = false
    @Environment(\.dynamicTypeSize) private var textSize
    @FocusState private var searchFocused: Bool

    private func wording(_ zh: String, _ en: String) -> String { language == "en" ? en : zh }
    private func local(_ text: BilingualText) -> String { wording(text.zh, text.en) }
    private var guidanceKey: [String] {
        [item ?? "", area, district, village, condition ?? "", linkedItemDate ?? "", release?.id() ?? ""]
    }

    var body: some View {
        TabView(selection: $tab) {
            serviceRoot(.home, tab: .home)
                .tabItem { Label(wording("首頁", "Home"), systemImage: "house.fill").accessibilityIdentifier("tab-home") }
                .tag(MainTab.home)
            sortingNavigation
                .tabItem { Label(wording("分類", "Guide"), systemImage: "magnifyingglass").accessibilityIdentifier("tab-sorting") }
                .tag(MainTab.sorting)
            serviceRoot(.agenda, tab: .agenda)
                .tabItem { Label(wording("日程", "Agenda"), systemImage: "calendar").accessibilityIdentifier("tab-agenda") }
                .tag(MainTab.agenda)
            serviceRoot(.places, tab: .places)
                .tabItem { Label(wording("地點", "Places"), systemImage: "mappin.and.ellipse").accessibilityIdentifier("tab-places") }
                .tag(MainTab.places)
            more
                .tabItem { Label(wording("更多", "More"), systemImage: "ellipsis.circle").accessibilityIdentifier("tab-more") }
                .tag(MainTab.more)
        }
        .tint(EliseAppearance.accent)
        .task {
            guard edition == nil else { return }
            do {
                guard let directory = Bundle.main.url(forResource: "sorting", withExtension: nil) else {
                    failed = true
                    return
                }
                let state = try await Task.detached(priority: .userInitiated) {
                    try NativePerformance.measure("Sorting Open") {
                        if let active = try? EditionClient.local().active(), let sorting = try? active.sorting() {
                            return (Optional(active), sorting)
                        }
                        return (Optional<Release>.none, try SortingStore.open(at: directory))
                    }
                }.value
                release = state.0
                edition = state.1
                if edition?.municipalities().contains(where: { $0.id == homeArea }) != true { homeArea = "taipei" }
                await refreshSearch(query)
                await refreshGuidance()
            } catch { failed = true }
        }
        .task(id: [query, tag, streamCategory, area, district, village, linkedItemDate ?? "", String(describing: tab), release?.id() ?? ""]) { await refreshSearch(query) }
        .sheet(item: $servicePage) { service in
            if let edition { serviceScreen(service, edition: edition, isModal: true) }
        }
        .task { await ShareRouting.refresh() }
        .onOpenURL { url in open(url.absoluteString) }
        .task {
            for await url in await PushDelegate.shared.destinations() { open(url) }
        }
        .task(id: guidanceKey) {
            await refreshGuidance()
        }
        .onChange(of: defaultLanguage) { _, _ in
            for key in Array(views.keys) { views[key]?.language = nil }
        }
        .onChange(of: item) { _, selected in
            if selected == nil, linkedGuide {
                linkedGuide = false
                views[.sorting] = nil
                linkedItemDate = nil
            }
            if selected != nil { searchFocused = false }
        }
    }

    @ViewBuilder private func serviceRoot(_ page: ServicePage, tab pageTab: MainTab) -> some View {
        if let edition {
            serviceScreen(PresentedService(page: page), edition: edition, isActive: tab == pageTab && servicePage == nil)
        } else if failed {
            ContentUnavailableView(wording("無法開啟離線資料", "Offline data unavailable"), systemImage: "externaldrive.badge.exclamationmark")
        } else {
            ProgressView(wording("載入離線資料", "Opening offline data"))
        }
    }

    private func serviceScreen(_ service: PresentedService, edition: Edition, isModal: Bool = false, isActive: Bool = true) -> some View {
        let scope: MainTab = switch service.page {
        case .home: .home
        case .agenda: .agenda
        case .places: .places
        default: .more
        }
        let location = selection(for: scope)
        return ServiceScreen(page: service.page, edition: edition, release: release, editionActivation: editionActivation,
                      area: location.area, district: location.district,
                      language: location.wrappedValue.language ?? defaultLanguage, bulkyItem: service.bulkyItem, destination: ((service.page == .agenda) == (destination?.target?.kind == .agenda) && [.places, .agenda].contains(service.page)) ? destination : nil,
                      onDestination: { target in
                          if target.kind == .item, let link = publicLink(destination: target) { open(link) }
                          else { showPlace(target) }
                      },
                      isActive: isActive, showsCloseButton: isModal,
                      onOpenHomeAction: { action in
                          switch action {
                          case .sorting: selectItem(nil); tab = .sorting
                          case .places, .placesMap:
                              views[.places] = nil
                              destination = DestinationRequest(target: nil, showsPlacesMap: action == .placesMap)
                              tab = .places
                          case .bulky, .sources:
                              views[.more] = nil
                              servicePage = PresentedService(page: action == .bulky ? .bulky : .sources)
                          case .language: defaultLanguage = defaultLanguage == "en" ? "zh-Hant-TW" : "en"
                          }
                      }, onTrackPickup: { showPlace($0, tracksPickup: true) }) { updated, sorting in
            release = updated
            self.edition = sorting
            editionActivation += 1
        }
    }

    private func showPlace(_ target: PublicDestination, tracksPickup: Bool = false) {
        servicePage = nil
        let scope: MainTab = target.kind == .agenda ? .agenda : .places
        var visit = homeLocation.viewing(target)
        if visit.language == defaultLanguage { visit.language = nil }
        views[scope] = visit
        destination = DestinationRequest(target: target, tracksPickup: tracksPickup)
        tab = scope
    }

    private var more: some View {
        NavigationStack {
            List {
                Section(wording("偏好設定", "Preferences")) {
                    Picker(selection: $defaultLanguage) {
                        Text("繁體中文").tag("zh-Hant-TW")
                        Text("English").tag("en")
                    } label: {
                        Label(wording("語言", "Language"), systemImage: "globe")
                    }
                    .accessibilityIdentifier("sorting-language")
                }
                Section(wording("清運服務", "Collection services")) {
                    serviceLink(.bulky, wording("大型廢棄物", "Bulky waste"), icon: "sofa")
                }
                Section(wording("資料", "Data")) {
                    serviceLink(.data, wording("離線資料", "Offline data"), icon: "arrow.down.circle")
                    serviceLink(.sources, wording("資料來源與授權", "Sources & licenses"), icon: "doc.text")
                }
            }
            .navigationTitle(wording("更多", "More"))
        }
    }

    private func serviceLink(_ page: ServicePage, _ title: String, icon: String) -> some View {
        Button {
            views[.more] = nil
            servicePage = PresentedService(page: page)
        } label: {
            HStack {
                if page == .bulky { WasteText(title, stream: "bulky") } else { Label(title, systemImage: icon) }
                Spacer()
                Image(systemName: "chevron.forward").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary)
            }
            .contentShape(Rectangle())
        }
        .disabled(edition == nil)
    }

    private var sortingNavigation: some View {
        let path = Binding(get: { item.map { [$0] } ?? [] }, set: { selectItem($0.last) })
        return ReadingPanes {
            NavigationStack { sortingList(paired: true).navigationBarTitleDisplayMode(.inline) }
        } detail: {
            NavigationStack(path: path) {
                guideExplorer
                    .navigationDestination(for: String.self) { _ in selectedItem(paired: true) }
            }
        } compact: {
            NavigationStack(path: path) {
                sortingList(paired: false)
                    .navigationDestination(for: String.self) { _ in selectedItem(paired: false) }
            }
        }
    }

    private var guideExplorer: some View {
        List {
            if let edition {
                Section(wording("試試搜尋", "Try a search")) { searchExamples }
                Section(wording("依特徵判斷", "Sort by item type")) {
                    guideChoices(edition.guideChoices(area: area))
                }
                if let city = edition.municipalities().first(where: { $0.id == area }) {
                    external(city.guidanceUrl, wording("縣市官方分類查詢", "Municipal sorting directory"))
                }
            }
        }
        .navigationTitle(wording("瀏覽分類", "Browse the guide"))
        .navigationBarTitleDisplayMode(.inline)
        .listSectionSpacing(.compact)
        .contentMargins(.top, 8, for: .scrollContent)
        .scrollContentBackground(.hidden)
        .background(EliseAppearance.paper)
    }

    @ViewBuilder private var searchExamples: some View {
        exampleSearch(wording("寶特瓶", "PET bottle"), icon: "waterbottle")
        exampleSearch(wording("筍殼", "Bamboo shoot husk"), icon: "leaf")
        exampleSearch(wording("沙發", "Sofa"), icon: "sofa")
    }

    private func sortingList(paired: Bool) -> some View {
        List {
            if failed {
                ContentUnavailableView(wording("無法開啟分類資料", "Sorting guide unavailable"),
                                       systemImage: "exclamationmark.triangle",
                                       description: Text(wording("離線分類資料遺失或版本不相容。",
                                                                 "Offline sorting data is missing or incompatible.")))
            } else if let edition {
                Section {
                    HStack(spacing: 12) {
                        Image(systemName: "magnifyingglass")
                            .font(.title3.weight(.semibold))
                            .foregroundStyle(.tint)
                            .accessibilityHidden(true)
                        let searchTitle = wording("搜尋物品", "Search items")
                        TextField(textSize.isAccessibilitySize ? wording("搜尋", "Search") : searchTitle, text: $query)
                            .accessibilityLabel(searchTitle)
                            .focused($searchFocused)
                            .submitLabel(.search)
                            .onSubmit { searchFocused = false }
                            .frame(minHeight: 48)
                            .accessibilityIdentifier("sorting-query")
                        if !query.isEmpty {
                            Button {
                                query = ""
                                searchFocused = true
                            } label: {
                                Image(systemName: "xmark.circle.fill")
                                    .foregroundStyle(.secondary)
                                    .frame(minWidth: 44, minHeight: 44)
                            }
                            .buttonStyle(.borderless)
                            .accessibilityLabel(wording("清除搜尋", "Clear search"))
                        }
                    }
                    municipalityPicker(edition)
                } footer: {
                    if query.isEmpty {
                        Text(wording("可輸入品名、注音、台語或客語拼音。",
                                     "Search by item name, Zhuyin, or Taiwanese or Hakka spelling."))
                    }
                }

                if query.isEmpty {
                    Section(paired ? wording("依收運類別", "By collection type") : wording("瀏覽分類", "Browse the guide")) {
                        MaterialRowLayout(spacing: 8, rowSpacing: 6) {
                            let options = [WasteOption("all", wording("全部物品", "All items") + " (\(catalog?.total ?? 0))")]
                                + (catalog?.counts ?? []).map { count in
                                    WasteOption(count.stream, disposal(count.stream) + " (\(count.count))", stream: count.stream)
                                }
                            ForEach(options) { option in
                                EliseChoice(option: option, selected: streamCategory == option.id) {
                                    streamCategory = streamCategory == option.id ? "" : option.id
                                }
                            }
                        }
                        .listRowBackground(EliseAppearance.surface)
                        if !paired, let city = edition.municipalities().first(where: { $0.id == area }) {
                            external(city.guidanceUrl, wording("縣市官方分類查詢", "Municipal sorting directory"))
                        }
                        WastePicker(title: wording("類別", "Category"), options: [
                            WasteOption("", wording("選擇類別", "Choose a category"))
                        ] + (catalog?.tags ?? []).map { WasteOption($0.id, local($0.label)) }, selection: $tag)
                        ForEach(catalog?.choices ?? [], id: \.self) { id in
                            if let choice = edition.guideChoices(area: area).first(where: { $0.id == id }) {
                                Button {
                                    guideStep = id
                                    guideExpanded = true
                                    if paired { selectItem(nil) }
                                } label: { WasteText(local(choice.label)) }
                            }
                        }
                    }
                }
                if catalog?.clothing == true { clothingButton }
                if let lookup = catalog?.lookupUrl { external(lookup, wording("竹縣回收凍好查（LINE）", "Hsinchu County item lookup on LINE")) }
                if !paired {
                    Section {
                        guideToggle
                        if guideExpanded || catalog?.needsGuide == true { guideChoices(edition.guideChoices(area: area)) }
                    }
                }
                if !hits.isEmpty {
                    Section(query.isEmpty ? wording("分類物品", "Items in this category")
                                          : wording("搜尋結果", "Search results")) {
                        ForEach(hits, id: \.item.id) { hit in
                            sortingResult(hit, paired: paired)
                        }
                        if !query.isEmpty && !moreMatches && (catalog?.rows.count ?? 0) > hits.count {
                            Button(wording("更多結果", "More matches")) { moreMatches = true }
                        }
                    }
                } else if !query.isEmpty {
                    ContentUnavailableView(wording("查無此物品", "No matching item"), systemImage: "magnifyingglass",
                        description: Text(wording("試試較短的品名或其他拼法。", "Try a shorter name or another spelling.")))
                } else if !paired && tag.isEmpty && !guideExpanded {
                    Section(wording("試試搜尋", "Try a search")) {
                        searchExamples
                    }
                }
            } else {
                ProgressView(wording("載入分類資料", "Loading the sorting guide"))
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .background(EliseAppearance.paper)
        .scrollDismissesKeyboard(.interactively)
        .contentMargins(.top, paired ? 8 : nil, for: .scrollContent)
        .navigationTitle(wording("垃圾分類指南", "Sorting guide"))
        .onChange(of: [query, tag, streamCategory]) { _, _ in
            if paired, item != nil { selectItem(nil) }
        }
    }

    @ViewBuilder private func sortingResult(_ hit: CatalogRow, paired: Bool) -> some View {
        let label = VStack(alignment: .leading, spacing: 4) {
            WasteText(local(hit.item.name)).font(.body.weight(.medium))
            if hit.chooseCondition { Text(wording("選擇材質或狀況", "Choose condition or material")) }
            else if let status = hit.officialStatus {
                Text(publishedStatus(status, language: language) + (hit.officialCategory.map { " · " + local($0) } ?? "")).font(.caption)
            } else if !hit.streams.isEmpty { MaterialChips(streams: hit.streams, label: disposal).font(.caption) }
            if hit.suggestion {
                Text(wording("相似品名", "Suggestion"))
                    .font(.subheadline).foregroundStyle(.secondary)
            }
        }
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        .contentShape(Rectangle())
        if paired {
            Button { selectItem(hit.item.id) } label: { label }
                .buttonStyle(.plain)
                .accessibilityIdentifier("sorting-result-" + hit.item.id)
                .accessibilityAddTraits(item == hit.item.id ? .isSelected : [])
                .listRowBackground(item == hit.item.id ? EliseAppearance.tintedSurface : EliseAppearance.surface)
        } else {
            NavigationLink(value: hit.item.id) { label }
                .accessibilityIdentifier("sorting-result-" + hit.item.id)
        }
    }

    private func exampleSearch(_ term: String, icon: String) -> some View {
        Button {
            query = term
            searchFocused = false
        } label: {
            HStack {
                Label(term, systemImage: icon)
                Spacer()
                Image(systemName: "arrow.up.left").font(.caption).accessibilityHidden(true)
            }
            .frame(minHeight: 40)
            .contentShape(Rectangle())
        }
    }

    private func selection(for scope: MainTab) -> Binding<VisitLocation> {
        Binding(get: { views[scope] ?? homeLocation }, set: { value in
            let previous = views[scope] ?? homeLocation
            var next = value
            if previous.area != next.area {
                next.district = UserDefaults.standard.string(forKey: "district-" + next.area) ?? ""
                guideStep = nil
            }
            if previous.area != next.area || previous.district != next.district {
                next.village = ""
                if scope == .sorting || scope == .home { condition = nil }
            }
            if scope == .home {
                let defaults = UserDefaults.standard
                if previous.area != next.area { defaults.set(previous.district, forKey: "district-" + previous.area) }
                homeArea = next.area
                homeDistrict = next.district
                homeVillage = next.village
                defaults.set(next.district, forKey: "district-" + next.area)
                views.removeAll()
                destination = DestinationRequest(target: nil)
            } else {
                views[scope] = next
            }
        })
    }

    private var areaSelection: Binding<String> { selection(for: .sorting).area }
    private var districtSelection: Binding<String> { selection(for: .sorting).district }

    private func municipalityPicker(_ edition: Edition, inDetail: Bool = false) -> some View {
        WastePicker(title: wording("縣市", "Municipality"),
                    options: edition.municipalities().map { WasteOption($0.id, local($0.name)) },
                    selection: areaSelection)
        .accessibilityIdentifier(inDetail ? "sorting-detail-municipality" : "sorting-municipality")
    }

    @ViewBuilder private func selectedItem(paired: Bool) -> some View {
        if item == nil {
            ContentUnavailableView(wording("選擇物品", "Choose an item"), systemImage: "magnifyingglass",
                description: Text(wording("搜尋物品，查看所在地的分類與收運方式。",
                                          "Search for an item to see how it is collected in your municipality.")))
        } else if resolvedGuidanceKey == guidanceKey {
            if let guidance {
                details(guidance, paired: paired)
            } else {
                ContentUnavailableView {
                    Label(wording("查無此物品", "No matching item"), systemImage: "magnifyingglass")
                } description: {
                    Text(wording("目前的物品目錄找不到這個連結。", "This linked item could not be found in the current catalog."))
                } actions: {
                    if let city = edition?.municipalities().first(where: { $0.id == area }) {
                        external(catalog?.lookupUrl ?? city.guidanceUrl, wording("查閱當地官方分類指引", "Open the local sorting guide"))
                    }
                    Button(wording("搜尋共用詞庫", "Search all items")) { selectItem(nil); query = ""; searchFocused = true }
                }
            }
        } else {
            ProgressView(wording("載入指引", "Loading guidance"))
        }
    }

    private func open(_ url: String) {
        guard let link = readDestination(url: url) else { return }
        if link.kind == .item {
            views[.sorting] = homeLocation.viewing(link)
            linkedGuide = true
            item = link.id
            condition = link.condition
            linkedItemDate = link.date
            servicePage = nil
            tab = .sorting
        } else { showPlace(link) }
    }

    private func selectItem(_ id: String?) {
        item = id
        condition = catalog?.rows.first(where: { $0.item.id == id })?.condition
        linkedItemDate = nil
    }

    private var sortingContext: Context {
        Context(area: area, date: linkedItemDate ?? SortingStore.taiwanDate(), district: district.isEmpty ? nil : district,
                village: village.isEmpty ? nil : village)
    }

    private func refreshSearch(_ input: String) async {
        guard let edition, tab == .sorting else { return }
        let category = streamCategory, selectedTag = tag, context = sortingContext
        let result = await Task.detached(priority: .userInitiated) {
            try? edition.municipalCatalog(context: context, query: input, stream: category, tag: selectedTag)
        }.value
        guard !Task.isCancelled, input == query, category == streamCategory, selectedTag == tag else { return }
        moreMatches = false
        catalog = result
    }

    @ViewBuilder private func external(_ address: String?, _ title: String) -> some View {
        if let address, let url = URL(string: address), ["https", "tel"].contains(url.scheme ?? "") {
            Link(destination: url) { WasteText(title) }
        }
    }

    private func openPickup(_ service: String?, date: String?, days: Data = Data(), itemID: String? = nil, locality: String? = nil) {
        let support = edition?.itemSupport(area: area, district: district, item: itemID ?? "")
        let agenda = support?.hasSchedule == false
        showPlace(PublicDestination(area: area, kind: agenda ? .agenda : .places, id: agenda ? "day" : "schedule",
            date: date ?? sortingContext.date, stream: service, language: language, district: locality ?? sortingContext.district,
            item: itemID, condition: itemID == nil ? nil : condition, village: sortingContext.village,
            days: days.isEmpty ? nil : days.map(String.init).joined(separator: ",")))
    }

    private var clothingButton: some View {
        Button(wording("查找附近的舊衣回收箱", "Find nearby clothing bins")) {
            showPlace(PublicDestination(area: area, kind: .places, id: "clothing_bins", date: nil, stream: nil, language: language,
                district: sortingContext.district, village: sortingContext.village))
        }
    }

    @ViewBuilder private func sortingHelp(_ edition: Edition, id: String) -> some View {
        let support = edition.itemSupport(area: area, district: district, item: id)
        if let city = edition.municipalities().first(where: { $0.id == area }) {
            external(city.guidanceUrl, wording("縣市官方分類查詢", "Municipal sorting directory"))
        }
        ForEach(support.phones, id: \.self) { phone in external("tel:" + (phone.hasPrefix("0") ? "+886" + String(phone.dropFirst()) : phone), district + " · " + phone) }
        if support.phones.isEmpty {
            if support.districtAvailable && district.isEmpty {
                Picker(wording("選擇地區以查詢清潔隊", "Choose a district for the cleaning team"), selection: districtSelection) {
                    Text(wording("選擇地區", "Select a district")).tag("")
                    ForEach(edition.districts(area: area), id: \.id) { Text(local($0.name)).tag($0.id) }
                }
            }
            if let phone = support.hotline { external("tel:" + phone, wording("全國資源回收專線", "Taiwan recycling helpline") + " · " + phone) }
            external(support.hotlineUrl, wording("專線來源", "Helpline source"))
        }
        external(support.directoryUrl, wording("清潔隊通訊錄", "Cleaning team directory"))
    }

    private func refreshGuidance() async {
        guard let edition, let item else {
            guidance = nil
            return
        }
        let linkDate = linkedItemDate
        let key = guidanceKey
        let context = Context(area: area, date: linkDate ?? SortingStore.taiwanDate(),
            district: district.isEmpty ? nil : district, village: village.isEmpty ? nil : village)
        let selection = condition
        let result = await Task.detached(priority: .userInitiated) {
            try? edition.guidance(item: item, context: context, condition: selection)
        }.value
        guard !Task.isCancelled, guidanceKey == key else { return }
        guidance = result
        resolvedGuidanceKey = key
    }

    private func tagLabel(_ id: String) -> String? {
        guard let edition, let match = edition.tags().first(where: { $0.id == id }) else { return nil }
        return local(match.label)
    }

    private func additionalPreparation(_ branch: Handoff) -> [String] {
        var used = Set([local(branch.instructions).trimmingCharacters(in: .whitespacesAndNewlines)])
        return branch.evidence.compactMap { entry in
            guard let detail = entry.detail else { return nil }
            let instruction = local(detail).trimmingCharacters(in: .whitespacesAndNewlines)
            guard !instruction.isEmpty, used.insert(instruction).inserted else { return nil }
            return instruction
        }
    }

    @ViewBuilder private func handoffSection(_ branch: Handoff, detail: ItemGuidance, support: ItemSupport?) -> some View {
    Section {
        VStack(alignment: .leading, spacing: 8) {
            if let status = branch.officialStatus {
                Text(publishedStatus(status, language: language) + (branch.officialCategory.map { " · " + local($0) } ?? ""))
                    .font(.title3.bold()).accessibilityAddTraits(.isHeader)
            } else {
                WasteText(disposal(branch.stream), stream: branch.stream).font(.title3.bold()).accessibilityAddTraits(.isHeader)
                if let category = branch.officialCategory, local(category) != disposal(branch.stream) {
                    Text(local(category)).font(.subheadline).foregroundStyle(.secondary)
                }
            }
            WasteText(local(branch.instructions)).padding(.top, 2)
            ForEach(additionalPreparation(branch), id: \.self) { instruction in
                WasteText(instruction).font(.subheadline)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.vertical, 6)
        if let notice = detail.pickup.notice { WasteText(local(notice)).font(.subheadline.weight(.medium)) }
        if branch.action == "booking" && branch.stream == "bulky" {
            Button {
                views[.more] = guideLocation
                servicePage = PresentedService(page: .bulky, bulkyItem: detail.item.id)
            } label: {
                Text(wording("查看大型廢棄物預約方式", "See bulky waste pickup options"))
            }.buttonStyle(EliseActionStyle(primary: true))
        } else if let service = branch.service {
            let pickup = detail.pickup
            if !pickup.days.isEmpty { Label(weekdays(pickup.days), systemImage: "calendar").font(.subheadline) }
            if let next = pickup.nextDate, support?.hasSchedule != false {
                Button {
                    openPickup(service, date: next, days: branch.allowedDays, itemID: detail.item.id)
                } label: {
                    Text(wording("查看收運班次 · ", "See pickups for ") + SortingStore.shortDay(next, language: language))
                }
                .buttonStyle(EliseActionStyle(primary: true))
                .accessibilityIdentifier("item-next-pickup")
                Button(wording("查看其他日期", "Check a different day")) {
                    openPickup(service, date: sortingContext.date, days: branch.allowedDays, itemID: detail.item.id)
                }
                .accessibilityIdentifier("item-check-date")
            } else {
                Button(wording("查看當地班表", "Local schedule")) {
                    openPickup(service, date: pickup.nextDate, days: branch.allowedDays, itemID: detail.item.id)
                }
            }
        }
        if branch.action != "components" && !(branch.action == "booking" && branch.stream == "bulky") {
            external(branch.actionUrl, handoffAction(branch.action, language: language))
        }
        if support?.wearable == true && branch.condition == "wearable" && branch.stream == "recycling" { clothingButton }
        if let first = branch.evidenceUrls.first {
            external(first, wording("官方分類依據", "Municipal guidance"))
        }
        if let name = branch.citedName { WasteText(wording("市府品名", "Municipal entry") + " · " + name) }
        ForEach(branch.evidence.indices, id: \.self) { index in
            let evidence = branch.evidence[index]
            if evidence.languageNote && language == "en" { Text("Publisher’s original guidance is in Chinese.").font(.caption) }
            if !evidence.label.isEmpty, !branch.evidenceUrls.contains(evidence.url) { external(evidence.url, evidence.label) }
        }
        ForEach(Array(Set(branch.tags + detail.matchedTags)).sorted(), id: \.self) { id in
            if let name = tagLabel(id) {
                Button { selectItem(nil); query = ""; tag = id } label: { WasteText(name) }
            }
        }
        if !branch.photos.isEmpty {
            let city = edition?.municipalities().first { $0.id == area }.map { local($0.name) } ?? area
            MunicipalPhotos(photos: branch.photos, itemName: local(detail.item.name), city: city, language: language)
        }
        ForEach(Array(branch.evidenceUrls.dropFirst()), id: \.self) { source in
            if let url = URL(string: source), url.scheme == "https" {
                Link(wording("官方分類依據", "Municipal guidance"), destination: url)
            }
        }
    }
    }

    private func details(_ detail: ItemGuidance, paired: Bool) -> some View {
        let itemTitle = local(detail.item.name)
        let hasMaterial = WasteRun.parse(itemTitle).contains { $0.kind != nil }
        return List {
            if hasMaterial {
                WasteText(itemTitle).font(.title2.bold()).fixedSize(horizontal: false, vertical: true).accessibilityAddTraits(.isHeader)
            } else if textSize.isAccessibilitySize {
                ItemDetailHeading(title: itemTitle)
            }
            if !paired, let edition { municipalityPicker(edition, inDetail: true) }
            if let linkedItemDate { Text(wording("指引日期", "Guidance date") + " · " + linkedItemDate) }
            WasteText(language == "en" ? detail.item.name.zh : detail.item.name.en).font(.subheadline).foregroundStyle(.secondary)
            let support = edition?.itemSupport(area: area, district: district, item: detail.item.id)
            let options = detail.handoffs.compactMap(\.condition)
            if detail.pickup.kind == "location", let edition {
                Section(wording("選擇所在地", "Choose your locality")) {
                    Picker(wording("行政區", "District"), selection: districtSelection) {
                        Text(wording("全部", "All")).tag("")
                        ForEach(edition.districts(area: area), id: \.id) { Text(local($0.name)).tag($0.id) }
                    }
                    if detail.pickup.subdivision == "village" {
                        Picker(wording("村里", "Village"), selection: selection(for: .sorting).village) {
                            Text(wording("選擇村里", "Choose a village")).tag("")
                            ForEach(Array(Set(detail.handoffs.compactMap(\.village))).sorted(), id: \.self) { Text($0).tag($0) }
                        }
                    }
                }
            } else if detail.selectedCondition == nil && !options.isEmpty {
                Section(wording("選擇物品狀況", "Choose the item’s condition")) {
                    ForEach(detail.handoffs.indices, id: \.self) { index in
                        let branch = detail.handoffs[index]
                        if let id = branch.condition, let name = branch.conditionName {
                            Button { condition = id } label: {
                                VStack(alignment: .leading) { WasteText(local(name)); ConditionSummary(edition: edition, context: sortingContext, item: detail.item.id, condition: id, language: language) }
                            }
                        }
                    }
                }
                if let edition { sortingHelp(edition, id: detail.item.id) }
            } else if detail.pickup.kind == "ambiguous" {
                Text(wording("此情況有多筆不同的指引，請向主管單位確認。", "Several rules apply. Check the official guidance."))
                ForEach(Array(Set(detail.handoffs.flatMap(\.evidenceUrls))).sorted(), id: \.self) { external($0, wording("官方依據", "Official guidance")) }
            } else {
                ForEach(detail.handoffs.indices, id: \.self) { index in
                    let branch = detail.handoffs[index]
                    handoffSection(branch, detail: detail, support: support)
                }
                if let edition, detail.handoffs.isEmpty || detail.handoffs.contains(where: { $0.stream == "check" || $0.basis == "local-confirmation" }) {
                    sortingHelp(edition, id: detail.item.id)
                    if detail.handoffs.isEmpty || detail.handoffs.contains(where: { $0.basis == "local-confirmation" }) { guideChoices(edition.guideChoices(area: area)) }
                }
                if detail.handoffs.isEmpty {
                    Text(wording("此地尚無專屬指引。", "Local item guidance unavailable."))
                }
                if condition != nil {
                    Button(wording("變更物品狀況", "Change condition")) { condition = nil }
                }
            }
            let pickup = detail.pickup
            if !pickup.days.isEmpty || pickup.nextDate != nil || pickup.notice != nil
                || !["location", "condition", "ambiguous"].contains(pickup.kind) {
                Section(wording("收運方式", "Pickup")) {
                    if let date = pickup.nextDate {
                        Label(wording("下個已確認的收運日", "Next confirmed pickup") + " · " + date,
                              systemImage: "calendar")
                            .font(.body.weight(.semibold))
                    }
                    if !pickup.days.isEmpty && !detail.handoffs.contains(where: { $0.service != nil }) { Text(weekdays(pickup.days)) }
                    if detail.handoffs.isEmpty, let notice = pickup.notice { WasteText(local(notice)) }
                    if let edition, pickup.notice != nil || pickup.routeBased {
                        CatalogDayContext(edition: edition, context: sortingContext, plan: pickup, language: language)
                    }
                    Text(pickupDescription(pickup, language: language)).font(.subheadline)
                    external(pickup.sourceUrl, wording("收運日資料來源", "Pickup schedule source"))
                    if pickup.kind == "booking" && detail.handoffs.first?.stream == "bulky"
                        && detail.handoffs.first?.action != "booking" {
                        Button(wording("查看大型廢棄物預約方式", "See bulky waste pickup options")) {
                            views[.more] = guideLocation
                            servicePage = PresentedService(page: .bulky, bulkyItem: detail.item.id)
                        }
                    }
                    ForEach(pickup.steps.indices, id: \.self) { index in
                        let step = pickup.steps[index]
                        Text(handoffAction(step.kind, language: language) + " " + weekdays(step.days) + " " + (step.nextDate ?? "")).font(.caption)
                        if let service = step.service {
                            Button {
                                openPickup(service, date: step.nextDate, days: detail.handoffs.first?.allowedDays ?? Data(), itemID: detail.item.id)
                            } label: {
                                if let date = step.nextDate {
                                    Text(wording("查看收運班次 · ", "See pickups for ") + SortingStore.shortDay(date, language: language))
                                } else {
                                    Text(wording("查看當地班表", "Local schedule"))
                                }
                            }
                        }
                        if let value = step.actionUrl, let url = URL(string: value), url.scheme == "https" {
                            Link(destination: url) { WasteText(local(step.label)) }
                        } else {
                            WasteText(local(step.label))
                        }
                    }
                }
            }
            if let edition {
                ItemComparison(edition: edition, context: sortingContext, detail: detail, condition: condition, language: language, onSelect: { city in
                    let date = sortingContext.date, selected = condition
                    areaSelection.wrappedValue = city; linkedItemDate = date
                    condition = selected?.hasPrefix("source-") == true || selected == "other-condition" ? nil : selected
                })
            }
            CatalogCitations(release: release, urls: Array(Set(detail.handoffs.flatMap(\.evidenceUrls) + [detail.pickup.sourceUrl].compactMap { $0 })).sorted(), language: language)
            external(support?.editUrl, wording("改善這筆資料", "Edit this item"))
            if !detail.relatedItems.isEmpty {
                Section(wording("選擇材質或種類", "Choose the material or type")) {
                    ForEach(detail.relatedItems, id: \.id) { label in
                        Button { item = label.id; condition = nil } label: { WasteText(local(label.name)) }
                    }
                }
            }
        }
        .listStyle(.insetGrouped)
        .contentMargins(.top, paired ? 8 : nil, for: .scrollContent)
        .navigationTitle(textSize.isAccessibilitySize || hasMaterial ? "" : itemTitle)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if guidanceKey == resolvedGuidanceKey,
               let share = ShareRouting.link(destination: PublicDestination(area: area, kind: .item, id: detail.item.id,
                    date: linkedItemDate, stream: nil, language: language,
                    district: district.isEmpty ? nil : district, condition: condition, village: village.isEmpty ? nil : village)), let url = URL(string: share) {
                ToolbarItem(placement: .primaryAction) {
                    ShareLink(item: url) {
                        Label(wording("分享分類指引", "Share sorting guidance"), systemImage: "square.and.arrow.up")
                    }
                    .accessibilityIdentifier("share-item-guidance")
                }
            }
        }
    }

    @ViewBuilder private func guideChoices(_ choices: [GuideChoice]) -> some View {
        if let active = choices.first(where: { $0.id == guideStep }) {
            Button(wording("上一層", "Previous category")) { guideStep = active.parent }
            WasteText(local(active.label)).font(.headline)
            if let stream = active.stream { WasteText(disposal(stream), stream: stream) }
            if active.action == "trucks" {
                if edition?.itemSupport(area: area, district: district, item: "").hasSchedule == false {
                    external(edition?.municipalities().first(where: { $0.id == area })?.trackerUrl, wording("查收運站點", "Find a collection stop"))
                } else { Button(wording("查收運站點", "Find a collection stop")) { openPickup(active.service, date: nil, locality: active.actionDistrict) } }
            }
            if active.action == "bulky" {
                Button {
                    if let d = active.actionDistrict { districtSelection.wrappedValue = d }
                    servicePage = PresentedService(page: .bulky)
                } label: { WasteText(wording("預約大型廢棄物", "Arrange bulky pickup")) }
            }
            if active.wearable { clothingButton }
            ForEach(Array(Set(active.tags)).sorted(), id: \.self) { id in
                if let label = edition?.tags().first(where: { $0.id == id }) {
                    Button { tag = id; query = ""; guideExpanded = false; guideStep = nil } label: { WasteText(local(label.label)) }
                }
            }
            if let help = active.guidance { WasteText(local(help)) }
            if let url = URL(string: active.sourceUrl), url.scheme == "https" {
                Link(wording("官方分類依據", "Municipal guidance"), destination: url)
            }
        }
        if let edition {
            DisclosureGroup(wording("都不符合？", "None of these fit?")) { sortingHelp(edition, id: "") }
        }
        ForEach(choices.filter { $0.parent == guideStep }, id: \.id) { choice in
            Button { guideStep = choice.id } label: { WasteText(local(choice.label)) }
        }
    }

    private func weekdays(_ days: Data) -> String {
        let names = language == "en" ? ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
            : ["週一", "週二", "週三", "週四", "週五", "週六", "週日"]
        return days.compactMap { (1...7).contains($0) ? names[Int($0) - 1] : nil }
            .joined(separator: wording("、", ", "))
    }

    private var guideToggle: some View {
        Button {
            guideExpanded.toggle()
        } label: {
            HStack {
                Label(wording("依特徵判斷", "Sort by item type"), systemImage: "list.bullet.indent")
                    .foregroundStyle(.primary)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer()
                Image(systemName: guideExpanded ? "chevron.down" : "chevron.forward")
                    .accessibilityHidden(true)
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .accessibilityValue(guideExpanded ? wording("已展開", "Expanded") : wording("已收合", "Collapsed"))
    }

    private func disposal(_ stream: String) -> String {
        switch stream {
        case "food": wording("廚餘", "Food scraps")
        case "general": wording("一般垃圾", "General waste")
        case "recycling": wording("資源回收", "Recycling")
        case "bulky": wording("大型廢棄物", "Bulky waste")
        case "special": wording("專用回收管道", "Special collection")
        default: wording("向當地清潔隊確認", "Confirm with the municipality")
        }
    }
}

private struct ItemDetailHeading: UIViewRepresentable {
    let title: String

    func makeUIView(context: UIViewRepresentableContext<Self>) -> UILabel {
        let label = UILabel()
        label.numberOfLines = 0
        label.textColor = .label
        label.font = UIFontMetrics(forTextStyle: .title2).scaledFont(for: .boldSystemFont(ofSize: 22))
        label.adjustsFontForContentSizeCategory = true
        label.accessibilityTraits = [.staticText, .header]
        return label
    }

    func updateUIView(_ label: UILabel, context: UIViewRepresentableContext<Self>) {
        label.text = title
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView label: UILabel, context: UIViewRepresentableContext<Self>) -> CGSize? {
        guard let width = proposal.width, width.isFinite else { return nil }
        let size = label.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude))
        return CGSize(width: width, height: ceil(size.height))
    }
}
