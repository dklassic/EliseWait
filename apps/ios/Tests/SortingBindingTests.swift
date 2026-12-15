import XCTest
@testable import EliseWait

final class SortingBindingTests: XCTestCase {
    func testTaiwanDateChangesAtTaiwanMidnight() throws {
        let utc = ISO8601DateFormatter()
        let before = try XCTUnwrap(utc.date(from: "2026-12-07T15:59:59Z"))
        let midnight = try XCTUnwrap(utc.date(from: "2026-12-07T16:00:00Z"))
        XCTAssertEqual(SortingStore.taiwanDate(at: before), "2026-12-07")
        XCTAssertEqual(SortingStore.taiwanDate(at: midnight), "2026-12-08")
        XCTAssertEqual(SortingStore.taiwanMinute(at: before), 23 * 60 + 59)
        XCTAssertEqual(SortingStore.taiwanMinute(at: midnight), 0)
    }

    func testReleasedCatalogConditionsPhotosAndContacts() throws {
        let directory = try XCTUnwrap(Bundle.main.url(forResource: "sorting", withExtension: nil))
        let edition = try SortingStore.open(at: directory)
        let taipei = Context(area: "new-taipei", date: "2026-12-05", district: nil, village: nil)
        let result = try edition.municipalCatalog(context: taipei, query: "紙尿布", stream: "", tag: "")
        let diaper = try XCTUnwrap(result.rows.first(where: { $0.item.id == "diaper" }))
        let condition = try XCTUnwrap(diaper.condition)
        XCTAssertEqual(try edition.guidance(item: diaper.item.id, context: taipei, condition: condition).handoffs.count, 1)
        XCTAssertTrue(try edition.municipalCatalog(context: taipei, query: "clothing bins near me", stream: "", tag: "").clothing)
        let photos = try edition.photoExamples(context: taipei, item: "ntpc-led-desk-lamp", includeLocal: true)
        XCTAssertTrue(photos.contains(where: { $0.area == "new-taipei" && !$0.photos.isEmpty }))
        XCTAssertTrue(edition.itemSupport(area: "changhua", district: "鹿港鎮", item: "").phones.contains("047773274"))
        let records = try directorySources(data: Data(contentsOf: directory.appendingPathComponent("source-records.json")), area: "taipei", query: "national")
        XCTAssertGreaterThanOrEqual(records.count, 26)
    }

    func testBundledOfflineGuide() throws {
        let directory = try XCTUnwrap(Bundle.main.url(forResource: "sorting", withExtension: nil))
        let edition = try SortingStore.open(at: directory)
        let item = try XCTUnwrap(edition.search(query: "筍殼", limit: 5).first?.item)
        XCTAssertEqual(item.id, "bamboo-shoot-husk")
        XCTAssertEqual(item.name.en, "Bamboo shoot husk")
        for (area, stream) in [("taipei", "food"), ("new-taipei", "general")] {
            let context = Context(area: area, date: "2026-12-04", district: nil, village: nil)
            let branch = try XCTUnwrap(edition.guidance(item: item.id, context: context, condition: nil).handoffs.first)
            XCTAssertEqual(branch.stream, stream)
            XCTAssertFalse(branch.evidenceUrls.isEmpty)
        }
        XCTAssertTrue(edition.search(query: "寶特貧", limit: 5).first?.suggestion == true)
        let context = Context(area: "taipei", date: "2026-12-04", district: nil, village: nil)
        XCTAssertGreaterThan(try edition.guidance(item: "t-shirt", context: context, condition: nil).handoffs.count, 1)
        XCTAssertEqual(try edition.guidance(item: "t-shirt", context: context, condition: "damaged").handoffs.first?.stream, "general")
    }

    func testBundledAgendaPreservesExamplesNoticesAndSourceDates() throws {
        let directory = try XCTUnwrap(Bundle.main.url(forResource: "sorting", withExtension: nil))
        let edition = try SortingStore.open(at: directory)
        let date = "2026-12-10"
        let nangan = try XCTUnwrap(edition.agenda(context: Context(area: "lienchiang", date: date,
                                                                  district: nil, village: nil)).first)
        let notices = nangan.events.filter { $0.district?.en == "Nangan Township" }
        XCTAssertEqual(notices.count, 2)
        XCTAssertTrue(notices.contains { $0.note.en.contains("13:00") })
        let bulletin = try XCTUnwrap(notices.first?.sourceUrl)

        let yilan = try XCTUnwrap(edition.agenda(context: Context(area: "yilan", date: date,
                                                                 district: nil, village: nil)).first)
        XCTAssertTrue(yilan.recyclingGroups.contains { $0.examples?.en.contains("Paper cups") == true })
        let data = try Data(contentsOf: directory.appendingPathComponent("source-records.json"))
        let records = try publishedSourceDetails(data: data, urls: [bulletin] + yilan.evidenceUrls)
        XCTAssertTrue(records.contains { $0.url == bulletin && $0.checked != nil })
        XCTAssertTrue(records.contains { yilan.evidenceUrls.contains($0.url) && $0.adopted != nil })
    }
}
