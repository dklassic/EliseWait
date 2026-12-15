import SwiftUI

struct MinistryRoutes: View {
    let edition: Edition
    let release: Release?
    let region: RegionalDirectory?
    let area: String
    let cityName: String
    let initialStop: String?
    let initialDistrict: String
    let itemDays: Data
    let language: String
    @Binding var date: String
    @Binding var material: String
    let onLocalStop: (String) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var directory: MinistryDirectory?
    @State private var query = ""
    @State private var district = ""
    @State private var districtNames: [String: String] = [:]
    @State private var routes: [MinistryRoute] = []
    @State private var cards: [MinistryCard] = []
    @State private var route: MinistryRoute?
    @State private var stop: String?
    @State private var visit: MinistryVisit?
    @State private var retry = 0
    @State private var failed = false
    @State private var limit = 25
    @State private var hasMore = false

    private func t(_ zh: String, _ en: String) -> String { language == "en" ? en : zh }
    private func local(_ value: BilingualText) -> String { t(value.zh, value.en) }
    private func districtName(_ value: String) -> String {
        language == "en" ? districtNames[value] ?? value : value
    }
    private var localizedQuery: String {
        districtNames.reduce(query) { result, district in
            result.replacingOccurrences(of: district.value, with: district.key, options: .caseInsensitive)
        }
    }
    private func link(_ value: String, _ label: String) -> some View {
        Group { if let url = URL(string: value), url.scheme == "https" { Link(label, destination: url) } }
    }

    var body: some View {
        NavigationStack {
            List {
                if failed {
                    Text(t("無法載入環境部目錄。", "The Ministry directory could not be loaded."))
                    Button(t("重試", "Retry")) { retry += 1 }
                } else if directory == nil { ProgressView() }
                else if let stop {
                    Button(t("返回路線", "Back to route")) {
                        route = visit?.route
                        self.stop = nil
                        query = ""
                        limit = 25
                    }
                    if let visit {
                        WasteText(visit.card.address).font(.title2.bold()).accessibilityIdentifier("ministry-card-address")
                        WasteText([districtName(visit.route.district), visit.route.code, visit.route.name].joined(separator: " · "))
                        if !visit.junctionStreets.isEmpty {
                            NamedJunction(area: area, city: cityName, district: visit.route.district == cityName + "環保局" ? "" : visit.route.district,
                                streets: visit.junctionStreets, language: language)
                        }
                        visitControls
                        WasteText(local(visit.explanation))
                        if let time = visit.time { Text(time).font(.title3.monospacedDigit()) }
                        ForEach(visit.materials, id: \.material) { entry in
                            VStack(alignment: .leading) {
                                WasteText(streamName(entry.material), stream: entry.material)
                                Text(entry.days.isEmpty ? t("無收運日", "No collection days") : entry.days.map(dayName).joined(separator: " · "))
                                if !entry.printedTime.isEmpty { Text(entry.printedTime) }
                            }
                        }
                        if !visit.route.repeatedNumbers.isEmpty { Text(t("官方路線圖重複使用站號，先後順序待確認。", "The diagram repeats stop numbers. Travel order is unconfirmed.")) }
                        ForEach(visit.localIds, id: \.self) { id in Button(t("查看地方班次", "Open the local timetable")) { dismiss(); onLocalStop(id) } }
                        if let previous = visit.previous { Button(t("上一個表列站點","Previous listed stop") + " · " + previous.address) { self.stop = previous.id } }
                        if let next = visit.next { Button(t("下一個表列站點","Next listed stop") + " · " + next.address) { self.stop = next.id } }
                        link(visit.route.timetableUrl, t("官方班表", "Official timetable"))
                        link(visit.route.diagramUrl, t("官方路線圖", "Official route diagram"))
                        if let url = visit.cardUrl { link(url, t("官方站點卡", "Official stop card")) }
                        if !visit.checked.isEmpty { Text(t("核對日期", "Checked") + " · " + visit.checked) }
                        if let raw = ShareRouting.link(destination: PublicDestination(area: area, kind: .stop, id: stop, date: date, stream: material.isEmpty ? nil : material, language: language, district: visit.route.district, days: itemDays.isEmpty ? nil : itemDays.map { String($0) }.joined(separator: ","))), let url = URL(string: raw) {
                            ShareLink(item: url) { Text(t("分享站點", "Share stop")) }
                        }
                    } else { Text(t("目前目錄未列此站。", "This stop is missing from the current directory.")) }
                } else if let route {
                    Button(t("返回路線目錄", "Back to directory")) { self.route = nil; limit = 25 }
                    WasteText(route.name).font(.headline)
                    WasteText([districtName(route.district),route.code,local(route.method)].joined(separator: " · "))
                    link(route.timetableUrl, t("官方班表", "Official timetable"))
                    link(route.diagramUrl, t("官方路線圖", "Official route diagram"))
                    if let note = route.note { WasteText(local(note)) }
                    if !route.repeatedNumbers.isEmpty { Text(t("站號重複，請依地址辨識。", "Use the address to distinguish repeated stop numbers.")) }
                    TextField(t("搜尋這條路線的站點", "Search stops on this route"), text: $query)
                    ForEach(cards, id: \.id) { card in
                        Button { stop = card.id } label: { WasteText("\(card.number) · \(card.address)") }
                            .accessibilityIdentifier("ministry-card-" + card.id)
                    }
                    more
                } else {
                    Picker(t("行政區", "District"), selection: $district) {
                        Text(t("全部", "All districts")).tag("")
                        ForEach(directory?.districts() ?? [], id: \.self) { Text(districtName($0)).tag($0) }
                    }
                    TextField(t("站點地址或路線", "Stop address or route"), text: $query).accessibilityIdentifier("ministry-query")
                    if routes.isEmpty { Text(t("查無符合的路線。", "No matching routes.")) }
                    ForEach(routes, id: \.id) { row in
                        Button { route = row; limit = 25 } label: {
                            VStack(alignment: .leading) {
                                WasteText(row.name.isEmpty ? row.code : row.name)
                                Text("\(districtName(row.district)) · \(row.code) · \(row.count) " + t("站", "stops")).font(.caption)
                            }
                        }.accessibilityIdentifier("ministry-route-" + row.id)
                    }
                    more
                }
            }
            .navigationTitle(t("環境部路線班表", "Ministry timetables"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button(t("關閉", "Close")) { dismiss() } } }
        }
        .task(id: "\(area)|\(release?.id() ?? "")|\(retry)") {
            failed = false
            districtNames = Dictionary(uniqueKeysWithValues: edition.districts(area: area).map { ($0.id, $0.name.en) })
            district = initialDistrict
            stop = initialStop
            do { directory = try await EditionClient.local().ministry(area: area, release: release) }
            catch { if !Task.isCancelled { failed = true } }
        }
        .onChange(of: query) { _, _ in limit = 25 }
        .onChange(of: district) { _, _ in limit = 25 }
        .task(id: [directory == nil ? "0" : "1", query, district, route?.id ?? "", stop ?? "", date, material, String(limit)]) {
            guard let directory else { return }
            if let stop {
                guard let candidate = directory.visit(id: stop, date: date, material: material, itemDays: itemDays, holiday: false) else {
                    visit = nil
                    return
                }
                let scope = candidate.route.district
                let changed: Bool
                if let region {
                    changed = region.serviceChanged(district: scope, date: date)
                } else {
                    let context = Context(area: area, date: date, district: scope, village: nil)
                    let status = try? edition.agenda(context: context).first?.status
                    changed = ["special", "suspended"].contains(status ?? "")
                }
                visit = changed ? directory.visit(id: stop, date: date, material: material, itemDays: itemDays, holiday: true) : candidate
            } else {
                let offset = UInt32(max(0, limit - 25)), input = localizedQuery, selectedDistrict = district
                if let id = route?.id {
                    let batch = await Task.detached { directory.cards(routeId: id, cityName: cityName, query: input, offset: offset) }.value
                    guard !Task.isCancelled else { return }; cards = Array(cards.prefix(Int(offset))) + batch; hasMore = batch.count == 25
                } else {
                    let batch = await Task.detached { directory.routes(district: selectedDistrict, cityName: cityName, query: input, offset: offset) }.value
                    guard !Task.isCancelled else { return }; routes = Array(routes.prefix(Int(offset))) + batch; hasMore = batch.count == 25
                }
            }
        }
    }

    @ViewBuilder private var more: some View {
        if hasMore { Button(t("顯示更多", "Show more")) { limit += 25 } }
    }

    @ViewBuilder private var visitControls: some View {
        PickupDateField(value: $date, language: language)
        WastePicker(title: t("收運類型", "Material"),
            options: ["", "general", "food", "recycling"].map { WasteOption($0, streamName($0), stream: $0) },
            selection: $material)
    }
    private func streamName(_ key: String) -> String {
        switch key { case "general": t("一般垃圾","General garbage"); case "food": t("廚餘","Food scraps"); case "recycling": t("資源回收","Recycling"); default: t("全部類型","All materials") }
    }
    private func dayName(_ day: UInt8) -> String {
        let names = language == "en" ? ["","Mon","Tue","Wed","Thu","Fri","Sat","Sun"] : ["","一","二","三","四","五","六","日"]
        return Int(day) < names.count ? names[Int(day)] : ""
    }
}
