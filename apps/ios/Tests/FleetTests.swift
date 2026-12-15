import XCTest
@testable import EliseWait

final class FleetTests: XCTestCase {
    func testAuthorizationUsesTheDecisionAfterThePollSlot() async throws {
        let url = URL(string: "https://example.invalid/estimates")!
        var allowed = ["kaohsiung", "kaohsiung-estimates"]
        var events: [String] = []
        let permitted = try await FleetClient.authorizedPoll(area: "kaohsiung-estimates", url: url, interval: 300,
            readCapabilities: {
                events.append("capabilities")
                return NativeCapabilities(apns: true, fcm: true, fleet: allowed)
            }, reserveSlot: { requestedURL, interval in
                XCTAssertEqual(requestedURL, url)
                XCTAssertEqual(interval, 300)
                events.append("slot")
                allowed.removeAll { $0 == "kaohsiung-estimates" }
            })
        XCTAssertFalse(permitted)
        XCTAssertEqual(events, ["slot", "capabilities"])
        let positionsAllowed = try await FleetClient.authorizedPoll(area: "kaohsiung", url: url, interval: 300,
            readCapabilities: { NativeCapabilities(apns: true, fcm: true, fleet: allowed) }, reserveSlot: { _, _ in })
        XCTAssertTrue(positionsAllowed)
    }

    @MainActor
    func testCancelledCapabilityReadDoesNotPublishAnUpdate() async {
        let started = expectation(description: "Read capabilities")
        let feed = FleetFeed(adapter: "tainan_positions", url: "https://example.invalid/fleet", interval: 60,
                             officialUrl: "https://example.invalid/")
        let task = Task {
            await FleetClient.watch(area: "tainan", feed: feed, readCapabilities: {
                started.fulfill()
                try await Task.sleep(for: .seconds(60))
                throw CancellationError()
            }) { _ in XCTFail("A cancelled watcher published a fleet update") }
        }
        await fulfillment(of: [started], timeout: 2)
        task.cancel()
        await task.value
    }
}
