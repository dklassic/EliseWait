import XCTest
@testable import EliseWait

final class ReminderNavigationTests: XCTestCase {
    func testRegistrationWaitsForThePreviousWriteAndUsesTheLatestAPNsToken() async throws {
        let events = PushEvents()
        let older = await events.received("older", sequence: 1)
        XCTAssertTrue(older)
        let registration = ProviderRegistration()
        let firstStarted = expectation(description: "The older token write is in flight")
        let earlyRead = expectation(description: "The next write cannot read a token while the first is in flight")
        earlyRead.isInverted = true
        let gate = AsyncStream<Void>.makeStream()
        let first = Task {
            try await registration.register(token: { try await events.providerToken() }) { token in
                XCTAssertEqual(token, "older")
                firstStarted.fulfill()
                for await _ in gate.stream { break }
            }
        }
        await fulfillment(of: [firstStarted], timeout: 2)
        let second = Task {
            try await registration.register(token: {
                earlyRead.fulfill()
                return try await events.providerToken()
            }) { token in
                XCTAssertEqual(token, "rotated")
            }
        }
        await fulfillment(of: [earlyRead], timeout: 0.15)
        let rotated = await events.received("rotated", sequence: 3)
        let delayed = await events.received("delayed", sequence: 2)
        XCTAssertTrue(rotated)
        XCTAssertFalse(delayed)
        gate.continuation.finish()
        try await first.value
        try await second.value
    }

    func testColdAndWarmNotificationsIgnorePreviousOccurrences() async throws {
        let suite = "reminder-navigation-test-\(UUID().uuidString)"
        defer { UserDefaults.standard.removePersistentDomain(forName: suite) }
        let events = PushEvents(defaultsSuite: suite)
        let a = "https://elise-wait.chosenconcept.workers.dev/open/taipei/stop/fixture-a?date=2026-12-08&lang=en"
        let b = "https://elise-wait.chosenconcept.workers.dev/open/taipei/facility/fixture-b?date=2026-12-09&lang=zh-Hant-TW"
        let first = "abcd1234-abcd-1234-abcd-abcd12341234:1796729400"
        let second = "abcd1234-abcd-1234-abcd-abcd12341234:1796815800"

        let invalid = await events.navigate("https://example.invalid", occurrence: first)
        XCTAssertFalse(invalid)
        guard await events.navigate(a, occurrence: first) else { return XCTFail("Cold tap was ignored") }
        var destinations = await events.destinations().makeAsyncIterator()
        let cold = await destinations.next()
        XCTAssertEqual(cold, a)

        guard await events.navigate(b, occurrence: second) else { return XCTFail("Warm tap was ignored") }
        let warm = await destinations.next()
        XCTAssertEqual(warm, b)
        let replay = await events.navigate(a, occurrence: first)
        XCTAssertFalse(replay)

        let relaunched = PushEvents(defaultsSuite: suite)
        let replayAfterLaunch = await relaunched.navigate(b, occurrence: second)
        XCTAssertFalse(replayAfterLaunch)
    }
}
