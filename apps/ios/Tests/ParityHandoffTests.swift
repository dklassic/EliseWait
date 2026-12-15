import XCTest
@testable import EliseWait

final class ParityHandoffTests: XCTestCase {
    func testLinkContextCannotChangeHomeOrLeakDistrictAcrossCities() {
        let home = VisitLocation(area: "taipei", district: "信義區", village: "西村里", language: "en")
        var target = PublicDestination(area: "taipei", kind: .stop, id: "pickup", date: nil,
                                       stream: nil, language: "zh-Hant-TW", district: nil)
        XCTAssertEqual(home.viewing(target).district, home.district)
        target.area = "new-taipei"
        XCTAssertEqual(home.viewing(target), VisitLocation(area: "new-taipei", district: "", language: "zh-Hant-TW"))
        XCTAssertEqual(home, VisitLocation(area: "taipei", district: "信義區", village: "西村里", language: "en"))
    }

    func testAddressNormalizationPreservesHouseNumber() {
        XCTAssertEqual(AddressLookup.searchTerms("１１０臺北市信義區松仁路１２３號", districts: ["信義區"]), "臺北市 信義區 松仁路 123")
        XCTAssertEqual(AddressLookup.searchTerms("Taipei 101", districts: []), "Taipei 101")
    }

    func testSortingAndAgendaLinksKeepLocalContext() throws {
        let target = PublicDestination(area: "changhua", kind: .places, id: "schedule", date: "2026-12-12", stream: "recycling",
            language: "en", district: "鹿港鎮", item: "bulb", condition: "used", village: "順興里", days: "2,4")
        let result = try XCTUnwrap(readDestination(url: XCTUnwrap(publicLink(destination: target))))
        XCTAssertEqual(result, target)
        XCTAssertEqual(readDestination(url: "https://elise-wait.chosenconcept.workers.dev/open/taipei/agenda/day?date=2026-12-13")?.kind, .agenda)
    }
}

extension ParityHandoffTests {
    func testOldDeploymentShareFallback() {
        XCTAssertEqual(browserFallback(url: "https://elise-wait.chosenconcept.workers.dev/open/taipei/agenda/day?date=2026-12-10"),
                       "https://elise-wait.chosenconcept.workers.dev/#schedule?area=taipei&date=2026-12-10")
    }
}
