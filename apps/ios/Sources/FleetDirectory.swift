import SwiftUI

func visibleFleetFixes(_ fixes: [TruckFix], area: String, route: String, date: String, stream: String, query: String) -> [TruckFix] {
    fixes.filter { fix in
        let matchesRoute = route.isEmpty || (area == "new-taipei" && fix.route == route && date == SortingStore.taiwanDate()
            && ["","general","garbage"].contains(stream) && SortingStore.taiwanDate(at: Date(timeIntervalSince1970: Double(fix.observedMs) / 1000)) == date)
        return matchesRoute && (query.isEmpty || [fix.plate, fix.route, fix.address].joined(separator: " ").localizedCaseInsensitiveContains(query))
    }
}

struct FleetDirectory: View {
    let fresh: [TruckFix]
    let stale: [TruckFix]
    let language: String
    @Binding var query: String
    let selectedLine: String
    let selectLine: ((String) -> Void)?
    let focus: (TruckFix) -> Void
    @State private var count = 25
    private func t(_ zh: String, _ en: String) -> String { language == "en" ? en : zh }
    var body: some View {
        DisclosureGroup(t("車輛回報", "Vehicle reports") + " · \(fresh.count) / \(fresh.count + stale.count)") {
            TextField(t("車號、地址或路線", "Plate, address or route"), text: $query)
            ForEach(Array((fresh + stale).prefix(count).enumerated()), id: \.offset) { i, fix in
                VStack(alignment: .leading) {
                    if i < fresh.count { Button(fix.plate + " · " + fix.route) { focus(fix) } }
                    else { Text(t("較舊回報", "Older report") + " · " + fix.plate + " · " + fix.route) }
                    if let selectLine, fix.route != selectedLine, fix.route.range(of: #"^[0-9]{6}$"#, options: .regularExpression) != nil {
                        Button(t("查看路線", "Open line") + " " + fix.route) { selectLine(fix.route) }
                    }
                    if !fix.address.isEmpty { WasteText(fix.address) }
                    Text(Date(timeIntervalSince1970: Double(fix.observedMs)/1000), format: .dateTime.year().month().day().hour().minute().timeZone(.identifier(.short)))
                }
            }
            if count < fresh.count + stale.count { Button(t("顯示更多車輛","Show more vehicles")) { count += 25 } }
        }.onChange(of: query) { _, _ in count = 25 }
    }
}
