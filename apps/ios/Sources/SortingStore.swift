import Foundation

enum SortingStore {
    static func open(at directory: URL) throws -> Edition {
        let contents = try FileManager.default.contentsOfDirectory(
            at: directory.appendingPathComponent("catalogs"), includingPropertiesForKeys: nil
        )
        return try Edition.open(
            search: Data(contentsOf: directory.appendingPathComponent("search.json")),
            guide: Data(contentsOf: directory.appendingPathComponent("guide.json")),
            catalogs: contents.filter { $0.pathExtension == "json" }.sorted {
                $0.lastPathComponent < $1.lastPathComponent
            }.map { try Data(contentsOf: $0) }
        )
    }

    static func taiwanMinute(at now: Date = .now) -> Int {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Asia/Taipei")!
        let time = calendar.dateComponents([.hour, .minute], from: now)
        return time.hour! * 60 + time.minute!
    }

    static func shortDay(_ day: String, language: String) -> String {
        guard let value = try? Date(day, strategy: .iso8601.year().month().day()) else { return day }
        let style = Date.FormatStyle(locale: Locale(identifier: language), timeZone: .gmt)
            .weekday(.abbreviated).month(.abbreviated).day()
        return value.formatted(style)
    }

    static func taiwanDate(at now: Date = .now) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Asia/Taipei")!
        let parts = calendar.dateComponents([.year, .month, .day], from: now)
        return String(format: "%04d-%02d-%02d", parts.year!, parts.month!, parts.day!)
    }
}
