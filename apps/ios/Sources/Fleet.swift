import Foundation
import Network
import SwiftUI

@MainActor
final class Connectivity: ObservableObject {
    @Published private(set) var online = false
    private let monitor = NWPathMonitor()

    init() {
        monitor.pathUpdateHandler = { [weak self] path in
            let available = path.status == .satisfied
            DispatchQueue.main.async { self?.online = available }
        }
        monitor.start(queue: DispatchQueue(label: "tw.elisewait.connectivity"))
    }

    deinit { monitor.cancel() }
}

struct NativeCapabilities: Decodable {
    let apns: Bool
    let fcm: Bool
    let fleet: [String]?
    private static let session: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForResource = 12
        return URLSession(configuration: configuration, delegate: NoRedirectHTTPDelegate(), delegateQueue: nil)
    }()

    static func read() async throws -> Self {
        let url = EditionClient.origin.appendingPathComponent("api/native/v1/capabilities")
        let request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 8)
        let (bytes, response) = try await session.bytes(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
        var data = Data()
        for try await byte in bytes {
            guard data.count < 8192 else { throw URLError(.dataLengthExceedsMaximum) }
            data.append(byte)
        }
        return try JSONDecoder().decode(Self.self, from: data)
    }
}

struct FleetState {
    var status = "official"
    var report: FleetReport?
    var history: [FleetReport] = []
}

actor CityReportMemory {
    private var reports: [URL: CityFleetSnapshot] = [:]

    func snapshot(_ url: URL) -> CityFleetSnapshot? { reports[url] }
    func store(_ snapshot: CityFleetSnapshot?, for url: URL) { reports[url] = snapshot }
}

final class NoRedirectHTTPDelegate: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

enum FleetClient {
    private static let cadence = FleetPollGate()
    private static let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        config.httpShouldSetCookies = false
        config.timeoutIntervalForResource = 59
        return URLSession(configuration: config, delegate: NoRedirectHTTPDelegate(), delegateQueue: nil)
    }()
    private static let cityReportMemory = CityReportMemory()

    private static func monotonic() -> UInt64 { DispatchTime.now().uptimeNanoseconds / 1_000_000 }

    private static func reserve(_ url: URL, interval: UInt32) async throws {
        while true {
            try Task.checkCancellation()
            let wait = cadence.reserve(url: url.absoluteString, intervalSeconds: interval, now: monotonic())
            if wait == 0 { return }
            try await Task.sleep(for: .milliseconds(wait))
        }
    }

    private static func finish(_ url: URL, interval: UInt32, accepted: Bool, retry: String?) {
        cadence.finish(url: url.absoluteString, intervalSeconds: interval, monotonic: monotonic(),
                       wall: Int64(Date.now.timeIntervalSince1970 * 1000), accepted: accepted, retryAfter: retry)
    }

    static func authorizedPoll(area: String, url: URL, interval: UInt32,
                               readCapabilities: () async throws -> NativeCapabilities = NativeCapabilities.read,
                               reserveSlot: (URL, UInt32) async throws -> Void = { try await reserve($0, interval: $1) }) async throws -> Bool {
        try await reserveSlot(url, interval)
        try Task.checkCancellation()
        let capabilities = try? await readCapabilities()
        try Task.checkCancellation()
        return capabilities?.fleet?.contains(area) == true
    }

    static func watch(area: String, feed: FleetFeed,
                      readCapabilities: () async throws -> NativeCapabilities = NativeCapabilities.read,
                      update: @escaping (FleetState) -> Void) async {
        guard let url = feed.url.hasPrefix("/api/trucks/")
                ? URL(string: feed.url, relativeTo: EditionClient.origin)?.absoluteURL
                : URL(string: feed.url), url.scheme == "https" else { return }
        var history: [FleetReport] = []
        while !Task.isCancelled {
            do {
                guard try await authorizedPoll(area: area, url: url, interval: feed.interval, readCapabilities: readCapabilities) else {
                    update(FleetState())
                    return
                }
            } catch { return }
            var accepted = false
            var retry: String?
            do {
                let (bytes, response) = try await session.bytes(for: URLRequest(url: url, timeoutInterval: 18))
                try Task.checkCancellation()
                guard let http = response as? HTTPURLResponse, http.url?.host == url.host else { throw URLError(.badServerResponse) }
                if http.statusCode == 429 {
                    retry = http.value(forHTTPHeaderField: "Retry-After") ?? "900"
                    update(FleetState(status: "quota"))
                } else if http.statusCode == 200 {
                    var data = Data()
                    for try await byte in bytes {
                        guard data.count < 4 * 1024 * 1024 else { throw URLError(.dataLengthExceedsMaximum) }
                        data.append(byte)
                    }
                    let retrieved = Int64(Date.now.timeIntervalSince1970 * 1000)
                    let report = try await Task.detached(priority: .utility) {
                        try decodeFleet(feed: feed, data: data, retrievedMs: retrieved)
                    }.value
                    try Task.checkCancellation()
                    accepted = true
                    if ["tainan", "kaohsiung", "chiayi-city"].contains(area) {
                        history = Array(history.suffix(7)) + [report]
                    }
                    update(FleetState(status: report.fresh.isEmpty ? "unverified" : "observed", report: report, history: history))
                } else {
                    retry = http.value(forHTTPHeaderField: "Retry-After")
                    update(FleetState(status: "unavailable"))
                }
            } catch {
                if Task.isCancelled { return }
                update(FleetState(status: "unavailable"))
            }
            if !accepted { history = [] }
            finish(url, interval: feed.interval, accepted: accepted, retry: retry)
        }
    }
}

extension FleetClient {
    static func cityReports(region: RegionalDirectory, id: String, date: String, stream: String,
                          update: @escaping (CityFleetSnapshot?) -> Void) async {
        guard let feed = region.assessmentFeed(), let url = URL(string: feed.url), url.scheme == "https" else { return }
        let capabilities = try? await NativeCapabilities.read()
        guard !Task.isCancelled else { return }
        guard capabilities?.fleet?.contains("kaohsiung-estimates") == true else {
            await cityReportMemory.store(nil, for: url)
            if !Task.isCancelled { update(nil) }
            return
        }
        update(await cityReportMemory.snapshot(url))
        while !Task.isCancelled {
            let now = Int64(Date.now.timeIntervalSince1970 * 1000)
            let active = await Task.detached(priority: .utility) {
                region.cityEstimateActive(id: id, date: date, stream: stream, now: now)
            }.value
            guard !Task.isCancelled else { return }
            guard active else {
                update(nil)
                do { try await Task.sleep(for: .seconds(15)) } catch { return }
                continue
            }
            do {
                guard try await authorizedPoll(area: "kaohsiung-estimates", url: url, interval: feed.interval) else {
                    await cityReportMemory.store(nil, for: url)
                    if !Task.isCancelled { update(nil) }
                    return
                }
            } catch { return }
            let started = Int64(Date.now.timeIntervalSince1970 * 1000)
            guard region.cityEstimateActive(id: id, date: date, stream: stream, now: started) else { continue }
            var snapshot: CityFleetSnapshot?
            var retry: String?
            do {
                let (bytes, response) = try await session.bytes(for: URLRequest(url: url, timeoutInterval: 20))
                guard let http = response as? HTTPURLResponse, http.url?.host == url.host else { throw URLError(.badServerResponse) }
                if http.statusCode != 200 {
                    retry = http.value(forHTTPHeaderField: "Retry-After") ?? (http.statusCode == 429 ? "900" : nil)
                } else {
                    var data = Data()
                    for try await byte in bytes {
                        guard data.count < 10 * 1024 * 1024 else { throw URLError(.dataLengthExceedsMaximum) }
                        data.append(byte)
                    }
                    let received = Int64(Date.now.timeIntervalSince1970 * 1000)
                    let payload = data
                    let dateHeader = http.value(forHTTPHeaderField: "Date")
                    let ageHeader = http.value(forHTTPHeaderField: "Age")
                    snapshot = await Task.detached(priority: .utility) {
                        decodeCityFleet(data: payload, started: started, received: received,
                                        responseDate: dateHeader, responseAge: ageHeader)
                    }.value
                }
            } catch {
                if Task.isCancelled { return }
            }
            guard !Task.isCancelled else { return }
            finish(url, interval: feed.interval, accepted: snapshot != nil, retry: retry)
            await cityReportMemory.store(snapshot, for: url)
            guard !Task.isCancelled else { return }
            update(snapshot)
        }
    }
}

extension FleetClient {
    static func watchLine(region: RegionalDirectory, id: String, date: String, stream: String,
                          update: @escaping (StopLineObservation?) -> Void) async {
        while !Task.isCancelled {
            let now = Int64(Date.now.timeIntervalSince1970 * 1000)
            let route = await Task.detached(priority: .utility) {
                region.reviewedLine(id: id, date: date, stream: stream, now: now)
            }.value
            guard !Task.isCancelled else { return }
            guard let route else {
                update(nil)
                do { try await Task.sleep(for: .seconds(15)) } catch { return }
                continue
            }
            let url = EditionClient.origin.appendingPathComponent("api/trucks/new-taipei").appendingPathComponent(route)
            do {
                guard try await authorizedPoll(area: "new-taipei", url: url, interval: 300) else {
                    update(nil)
                    return
                }
            } catch { return }
            let requested = Int64(Date.now.timeIntervalSince1970 * 1000)
            guard region.reviewedLine(id: id, date: date, stream: stream, now: requested) == route else { continue }
            var retry: String?
            var report: Data?
            do {
                let (bytes, response) = try await session.bytes(for: URLRequest(url: url, timeoutInterval: 18))
                if let http = response as? HTTPURLResponse, http.url == url {
                    if http.statusCode != 200 {
                        retry = http.value(forHTTPHeaderField: "Retry-After") ?? (http.statusCode == 429 ? "900" : nil)
                    } else {
                        var data = Data()
                        for try await byte in bytes {
                            guard data.count < 128 * 1024 else { throw URLError(.dataLengthExceedsMaximum) }
                            data.append(byte)
                        }
                        report = data
                    }
                }
            } catch {
                if Task.isCancelled { return }
            }
            guard !Task.isCancelled else { return }
            finish(url, interval: 300, accepted: report != nil, retry: retry)
            let received = ContinuousClock.now
            let interval = Duration.seconds(300)
            while !Task.isCancelled, received.duration(to: .now) < interval {
                let time = Int64(Date.now.timeIntervalSince1970 * 1000)
                let value = if let report {
                    await Task.detached(priority: .utility) {
                        region.lineObservation(id: id, date: date, stream: stream, data: report, now: time)
                    }.value
                } else { nil as StopLineObservation? }
                guard !Task.isCancelled else { return }
                update(value)
                do { try await Task.sleep(for: value == nil
                    ? interval - received.duration(to: .now) : .seconds(15)) } catch { return }
            }
        }
    }
}
