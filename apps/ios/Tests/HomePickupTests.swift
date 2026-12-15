import SwiftUI
import XCTest
@testable import EliseWait

final class HomePickupTests: XCTestCase {
    func testReadingColumnsFollowWindowWidthAndTypeSize() {
        // A folded phone or a compact iPad window should keep the push navigation.
        XCTAssertNil(ReadingColumns(width: 466, type: .large).leadingWidth)
        XCTAssertNil(ReadingColumns(width: 649, type: .large).leadingWidth)
        XCTAssertEqual(ReadingColumns(width: 669, type: .large).leadingWidth, 300)
        XCTAssertEqual(ReadingColumns(width: 834, type: .large).leadingWidth, 350)
        XCTAssertEqual(ReadingColumns(width: 1210, type: .large).leadingWidth, 460)
        XCTAssertNil(ReadingColumns(width: 669, type: .xLarge).leadingWidth)
        XCTAssertNil(ReadingColumns(width: 834, type: .xxLarge).leadingWidth)
        XCTAssertNotNil(ReadingColumns(width: 1210, type: .xxxLarge).leadingWidth)
        XCTAssertNil(ReadingColumns(width: 1210, type: .accessibility1).leadingWidth)
        XCTAssertNil(ReadingColumns(width: 1366, type: .accessibility5).leadingWidth)
    }

    private func visit(_ id: String, at start: UInt16, until end: UInt16? = nil,
                       distance: Double?) -> VisitEntry {
        let place = PlaceEntry(id: id, area: "taipei", kind: "schedule", address: id,
                               district: nil, village: nil, route: nil, routeId: nil, sequence: nil,
                               time: nil, endTime: nil, point: nil, operator: nil, permit: nil, phone: nil,
                               note: nil, publisher: "", sourceUrl: "", retrievedAt: nil, licenseUrl: nil,
                               inventory: nil)
        return VisitEntry(place: place, saved: false, serviceDate: "2026-12-08",
                          startMinute: start, endMinute: end, distanceMetres: distance,
                          isDeparture: false, isHouseReference: false, streams: ["garbage"])
    }

    func testFullListRadiusPastWindowsAndDistanceSorting() {
        let visits = [
            visit("ended", at: 50, distance: 15),
            visit("window", at: 55, until: 60, distance: 100),
            visit("farther", at: 61, distance: 101),
            visit("nearer", at: 63, distance: 80),
            visit("same-distance-later", at: 70, distance: 80),
            visit("address-only", at: 79, distance: nil),
        ]
        XCTAssertEqual(HomeVisitSelection.matching(visits, within: 100, sortByDistance: false,
                                                   showPast: false, minute: 60), [1, 3, 4])
        XCTAssertEqual(HomeVisitSelection.matching(visits, within: 100, sortByDistance: true,
                                                   showPast: false, minute: 60), [3, 4, 1])
        XCTAssertEqual(HomeVisitSelection.matching(visits, within: .infinity, sortByDistance: true,
                                                   showPast: true, minute: 61), [0, 3, 4, 1, 2, 5])
        XCTAssertEqual(HomeVisitSelection.matching(visits, within: 100, sortByDistance: false,
                                                   showPast: false, minute: 61), [3, 4])
    }

    func testFeaturedCountdownUsesTheTimetableMinute() {
        XCTAssertEqual(HomeVisitSelection.countdown(start: 190, minute: 120, language: "en"), "in 1 h 10 min")
        XCTAssertEqual(HomeVisitSelection.countdown(start: 121, minute: 120, language: "en"), "in 1 min")
        XCTAssertEqual(HomeVisitSelection.countdown(start: 120, minute: 120, language: "en"),
                       "Within the scheduled window")
        XCTAssertEqual(HomeVisitSelection.countdown(start: 116, minute: 120, language: "zh-Hant-TW"), "目前為班表時段")
        XCTAssertEqual(HomeVisitSelection.clock(1440), "24:00")
    }

    func testNearbyRadiusKeepsLocalPreviewButNotDistantSavedStops() {
        let close = visit("close", at: 200, distance: 85)
        let local = visit("local", at: 210, distance: 244)
        var saved = visit("saved", at: 205, distance: 2000)
        saved.saved = true
        XCTAssertEqual(HomeVisitSelection.radius(for: [close]), 100)
        XCTAssertEqual(HomeVisitSelection.radius(for: [close, local, saved]), 400)
        XCTAssertEqual(HomeVisitSelection.radius(for: [local, visit("edge", at: 220, distance: 800)]), 800)
        XCTAssertEqual(HomeVisitSelection.radius(covering: 801), .infinity)
    }

    @MainActor
    func testPickerRejectsImpossibleAndPartialCivilDates() {
        XCTAssertFalse(PickupDateField.isValid("2026-02-29"))
        XCTAssertFalse(PickupDateField.isValid("2026-12-"))
        XCTAssertFalse(PickupDateField.isValid("2026-13-15"))
        XCTAssertTrue(PickupDateField.isValid("2028-02-29"))
    }
}
