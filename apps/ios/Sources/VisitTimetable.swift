import SwiftUI

struct VisitTimetable: View {
    let visit: VisitDetail
    let selected: String
    let language: String
    @Binding var date: String
    @Binding var material: String
    let select: (String) -> Void
    @State private var limit = 20
    private func t(_ zh: String, _ en: String) -> String { language == "en" ? en : zh }
    var body: some View {
        Section {
            PickupDateField(value: $date, language: language)
            WastePicker(title: t("收運類型", "Material"),
                options: [WasteOption("", t("全部類型", "All materials")),
                    WasteOption("garbage", t("一般垃圾", "General waste"), stream: "garbage"),
                    WasteOption("recycling", t("資源回收", "Recycling"), stream: "recycling"),
                    WasteOption("food", t("廚餘", "Food scraps"), stream: "food")],
                selection: $material)
            WasteText(t(visit.note.zh, visit.note.en))
            if visit.scheduled {
                if visit.materials.isEmpty {
                    Text(t("收運類別待確認", "Materials unconfirmed")).font(.subheadline).foregroundStyle(.secondary)
                } else {
                    MaterialChips(streams: visit.materials) { WasteKind(stream: $0)?.label(language: language) ?? $0 }
                }
            }
            if let url = visit.source.flatMap(URL.init(string:)), url.scheme == "https" { Link(t("收運日依據","Service-day source"), destination: url) }
            if visit.ordered {
                DisclosureGroup(t("班次站序", "Stops on this run") + " · " + String(visit.stops.count)) {
                    if !visit.complete { Text(t("此處只列已公布的站點。","Only the published portion of this route is available.")) }
                    ForEach(visit.stops.prefix(limit), id: \.id) { stop in
                        Button { select(stop.id) } label: {
                            Label([stop.sequence.map(String.init), stop.time, stop.address].compactMap { $0 }.joined(separator: " · "),
                                  systemImage: stop.id == selected ? "checkmark.circle.fill" : "mappin")
                        }
                    }
                    if visit.stops.count > limit { Button(t("顯示更多站點", "Show more stops")) { limit += 20 } }
                }
            }
        }
    }
}


struct PickupDateField: View {
    @Binding var value: String
    let language: String
    @Environment(\.dynamicTypeSize) private var textSize
    private static let day: DateFormatter = {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: "Asia/Taipei")
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter
    }()
    static func isValid(_ value: String) -> Bool {
        guard value.count == 10, let parsed = day.date(from: value) else { return false }
        return day.string(from: parsed) == value
    }

    var body: some View {
        let title = language == "en" ? "Collection date" : "收運日期"
        let row = textSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 6))
            : AnyLayout(HStackLayout())
        row {
            Text(title).fixedSize(horizontal: false, vertical: true).accessibilityHidden(true)
            if !textSize.isAccessibilitySize { Spacer(minLength: 4) }
            DatePicker(title, selection: Binding(get: { Self.day.date(from: value) ?? Date() },
                                                   set: { value = Self.day.string(from: $0) }),
                       displayedComponents: .date)
                .labelsHidden()
                .accessibilityLabel(title)
                .environment(\.timeZone, Self.day.timeZone)
        }
    }
}
