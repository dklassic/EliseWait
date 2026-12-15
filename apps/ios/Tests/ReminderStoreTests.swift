import XCTest
@testable import EliseWait

final class ReminderStoreTests: XCTestCase {
    private func job(revision: Int) -> NativeJob {
        NativeJob(id: "fixture-job", area: "taipei", kind: "stop", stop: "fixture-stop",
                  pickup: 1_797_114_600, minutes: 10, weekly: true, language: "en", revision: revision)
    }

    @MainActor
    func testConfirmedSaveAndCancelDoNotRequireAListRequest() async throws {
        var requests: [String] = []
        var cancelled: [String] = []
        let store = ReminderStore(list: { throw URLError(.notConnectedToInternet) }, save: { _, body in
            requests.append(body["request_id"] as? String ?? "")
            return self.job(revision: 2)
        }, cancel: { cancelled.append($0) })
        for _ in 0..<2 {
            try await store.save(id: "fixture-job", body: ["request_id": "stable-request"])
        }
        XCTAssertEqual(requests, ["stable-request", "stable-request"])
        XCTAssertEqual(store.jobs.map(\.revision), [2])
        try await store.cancel(id: "fixture-job")
        XCTAssertEqual(cancelled, ["fixture-job"])
        XCTAssertTrue(store.jobs.isEmpty)
    }

    @MainActor
    func testReminderConflictRefreshesTheRevisionBeforeEditingAgain() async throws {
        var revision = 1
        let store = ReminderStore(list: { [self.job(revision: revision)] }, save: { _, _ in
            revision = 3
            throw ReminderClient.Failure(code: "reminder_changed")
        }, cancel: { _ in })
        try await store.reload()
        do {
            try await store.save(id: "fixture-job", body: ["revision": 1])
            XCTFail("Expected a revision conflict")
        } catch let error as ReminderClient.Failure {
            XCTAssertEqual(error.code, "reminder_changed")
        }
        XCTAssertEqual(store.jobs.map(\.revision), [3])
    }

    @MainActor
    func testChangedPickupLeavesTheExistingReminderUntouched() async throws {
        let store = ReminderStore(list: { [self.job(revision: 1)] }, save: { _, _ in
            throw ReminderClient.Failure(code: "pickup_changed")
        }, cancel: { _ in })
        try await store.reload()
        do {
            try await store.save(id: "fixture-job", body: ["revision": 1])
            XCTFail("Expected a pickup conflict")
        } catch let error as ReminderClient.Failure {
            XCTAssertEqual(error.code, "pickup_changed")
        }
        XCTAssertEqual(store.jobs.map(\.revision), [1])
    }

    func testSevenDaySchedulingBoundaryAndShortLeads() {
        let now = Date(timeIntervalSince1970: 1_797_114_600)
        XCTAssertEqual(ReminderPolicy.opens(at: now.addingTimeInterval(604800)), now)
        XCTAssertEqual(ReminderPolicy.opens(at: now.addingTimeInterval(604860)), now.addingTimeInterval(60))
        XCTAssertEqual(ReminderPolicy.defaultLead(at: now.addingTimeInterval(600), now: now), 0)
        XCTAssertEqual(ReminderPolicy.defaultLead(at: now.addingTimeInterval(660), now: now), 10)
        XCTAssertEqual(job(revision: 1).alert, now.addingTimeInterval(-600))
    }

    @MainActor
    func testReopeningVisitFindsJobAndDuplicateNeverRequestsPermission() async throws {
        let job = job(revision: 1)
        var calls = 0
        let store = ReminderStore(list: { [job] }, save: { id, body in
            calls += 1
            return NativeJob(id: id, area: job.area, kind: job.kind, stop: job.stop, pickup: job.pickup,
                             minutes: try XCTUnwrap(body["minutes"] as? Int), weekly: job.weekly, language: "en", revision: 1)
        })
        try await store.reload()
        XCTAssertEqual(store.existing(area: job.area, kind: job.kind, stop: job.stop, pickup: job.pickup)?.id, job.id)
        var body: [String: Any] = ["area": job.area, "kind": job.kind, "stop": job.stop, "pickup": job.pickup,
                                    "weekly": job.weekly, "minutes": job.minutes]
        do {
            try await store.save(id: "other", body: body)
            XCTFail("Duplicate accepted")
        } catch let error as ReminderClient.Failure {
            XCTAssertEqual(error.code, "duplicate_reminder")
        }
        XCTAssertEqual(calls, 0)
        body["minutes"] = 5
        let earlier = try await store.save(id: "other", body: body)
        XCTAssertEqual(earlier.minutes, 5)
        XCTAssertEqual(calls, 1)
        XCTAssertEqual(store.jobs.count, 2)
    }

    @MainActor
    func testStaleListReloadsAfterServerReportsDuplicate() async throws {
        let store = ReminderStore(list: { [self.job(revision: 1)] }, save: { _, _ in
            throw ReminderClient.Failure(code: "duplicate_reminder")
        })
        do {
            try await store.save(id: "other", body: [:])
            XCTFail("Expected a duplicate conflict")
        } catch let error as ReminderClient.Failure {
            XCTAssertEqual(error.code, "duplicate_reminder")
        }
        XCTAssertEqual(store.jobs.map(\.id), ["fixture-job"])
    }
}
