import SwiftUI

struct ForegroundPickup: Codable, Identifiable, Hashable {
    let area, stop, date, time, label: String
    let lead: UInt32
    var id: String { [area, date, stop].joined(separator: "|") }
    var due: Int64? { trackerDue(date: date, time: time, minutes: lead) }
}

@MainActor
final class ForegroundAlerts: ObservableObject {
    static let shared = ForegroundAlerts()
    private static let key = "foreground-pickups"
    @Published private(set) var rows: [ForegroundPickup]
    private init() {
        rows = UserDefaults.standard.data(forKey: Self.key).flatMap { try? JSONDecoder().decode([ForegroundPickup].self, from: $0) } ?? []
    }
    func remove(_ ids: Set<String>) {
        set(rows.filter { !ids.contains($0.id) })
    }
    func save(_ row: ForegroundPickup) {
        set(rows.filter { $0.id != row.id } + [row])
    }
    private func set(_ values: [ForegroundPickup]) {
        rows = values.sorted { ($0.due ?? 0) < ($1.due ?? 0) }
        UserDefaults.standard.set(try? JSONEncoder().encode(rows), forKey: Self.key)
    }

    func dueLabels(release: Release?) async -> [String] {
        let now = Int64(Date.now.timeIntervalSince1970)
        let ready = rows.filter { ($0.due ?? 0) <= now }
        var labels: [String] = []
        for row in ready where now <= (row.due ?? 0) + 60 {
            let valid = await Task.detached {
                guard let region = try? release?.region(area: row.area),
                      let day = try? region.reminderWeek(kind: "stop", id: row.stop, date: row.date).first else { return false }
                return day.calls.contains { $0.id == row.stop && $0.time == row.time }
            }.value
            if valid { labels.append(row.label + " · " + row.time) }
        }
        if !Task.isCancelled { remove(Set(ready.filter { rows.contains($0) }.map(\.id))) }
        return labels
    }
}

struct ForegroundAlertList: View {
    @ObservedObject private var alerts = ForegroundAlerts.shared
    let language: String
    var body: some View {
        if !alerts.rows.isEmpty {
            Section(language == "en" ? "Foreground tracker alerts" : "前景追蹤提醒") {
                ForEach(alerts.rows) { row in
                    VStack(alignment: .leading, spacing: 4) {
                        WasteText(row.label).bold()
                        Text([row.date, row.time, language == "en" ? "\(row.lead) min before" : "提前 \(row.lead) 分鐘"].joined(separator: " · "))
                        Button(language == "en" ? "Cancel tracker alert" : "取消前景追蹤提醒", role: .destructive) { alerts.remove([row.id]) }
                    }
                }
            }
        }
    }
}
