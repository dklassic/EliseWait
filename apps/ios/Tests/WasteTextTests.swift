import SwiftUI
import XCTest
@testable import EliseWait

final class WasteTextTests: XCTestCase {
    func testSpokenCollectionDaysPreserveTheRestOfTheInstructions() {
        let source = "其他類(Others)-每周1.2.4.5.6交由清潔隊回收車\n堆肥"
        XCTAssertEqual(WasteText.spokenLabel(source), "其他類(Others)-每週一、週二、週四、週五、週六交由清潔隊回收車\n堆肥")
        XCTAssertEqual(WasteText.spokenLabel("每周1.5交給回收車"), "每週一、週五交給回收車")
        XCTAssertEqual(WasteText.spokenLabel("每週1.5公斤"), "每週1.5公斤")
    }

    func testMixedSentencePreservesSpokenTextAndNegation() {
        let sentence = "不可回收物、資源回收物；養豬廚餘Kitchen scraps與BULKY PICKUP。垃圾車 prerecycling"
        let runs = WasteRun.parse(sentence)
        XCTAssertEqual(runs.map(\.text).joined(), sentence)
        XCTAssertEqual(runs.compactMap(\.kind), [.general, .recycling, .food, .food, .bulky])
        XCTAssertEqual(runs.first?.text, "不可回收物")
        XCTAssertEqual(runs.last?.kind, nil)
    }

    func testTypedServiceAndMunicipalStatus() {
        XCTAssertEqual(WasteRun.parse("Garbage truck", stream: "garbage").first?.kind, .general)
        XCTAssertEqual(WasteRun.parse("Paper and glass", stream: "recycling").first?.kind, .recycling)
        XCTAssertNil(WasteRun.parse("不可回收", stream: "check").first?.kind)
        for kind in WasteKind.allCases { XCTAssertNotNil(UIImage(named: "waste-" + kind.rawValue)) }
    }
}
