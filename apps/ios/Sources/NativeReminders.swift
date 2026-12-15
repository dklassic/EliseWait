import Foundation
import Security
import SwiftUI
import UIKit
import UserNotifications

private struct InstallationIdentity: Codable {
    let id: String
    let credential: String

    static func current(create: Bool) throws -> InstallationIdentity? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "tw.elisewait.native-reminders",
            kSecAttrAccount as String: "installation",
        ]
        var value: CFTypeRef?
        var read = query
        read[kSecReturnData as String] = true
        let status = SecItemCopyMatching(read as CFDictionary, &value)
        if status == errSecSuccess, let data = value as? Data {
            return try JSONDecoder().decode(Self.self, from: data)
        }
        guard status == errSecItemNotFound else { throw ReminderClient.Failure(code: "credential_unavailable") }
        guard create else { return nil }
        var bytes = [UInt8](repeating: 0, count: 32)
        guard SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) == errSecSuccess else {
            throw ReminderClient.Failure(code: "credential_unavailable")
        }
        let identity = InstallationIdentity(id: UUID().uuidString.lowercased(), credential: bytes.map { String(format: "%02x", $0) }.joined())
        var insert = query
        insert[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        insert[kSecValueData as String] = try JSONEncoder().encode(identity)
        let write = SecItemAdd(insert as CFDictionary, nil)
        if write == errSecDuplicateItem { return try current(create: false) }
        guard write == errSecSuccess else { throw ReminderClient.Failure(code: "credential_unavailable") }
        return identity
    }
}

final class PushDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    static let shared = PushEvents()
    @MainActor private static var tokenSequence: UInt64 = 0

    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        // Refresh on launch for installations that have previously opted in.
        Task {
            if (try? InstallationIdentity.current(create: false)) != nil,
               await UNUserNotificationCenter.current().notificationSettings().authorizationStatus == .authorized {
                application.registerForRemoteNotifications()
            }
        }
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken data: Data) {
        let token = data.map { String(format: "%02x", $0) }.joined()
        Self.tokenSequence += 1
        let sequence = Self.tokenSequence
        Task {
            guard await Self.shared.received(token, sequence: sequence) else { return }
            if let identity = try? InstallationIdentity.current(create: false) {
                try? await ReminderClient.register(identity)
            }
        }
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        Task { await Self.shared.failed() }
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner, .sound]
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        let data = response.notification.request.content.userInfo
        guard let url = data["url"] as? String else { return }
        await Self.shared.navigate(url, occurrence: data["occurrence"] as? String)
    }
}

actor PushEvents {
    private let defaults: UserDefaults
    private var token: String?
    private var tokenSequence: UInt64 = 0
    private var tokenFailed = false
    private var pendingDestination: String?
    private var streams: [UUID: AsyncStream<String>.Continuation] = [:]

    init(defaultsSuite: String? = nil) {
        defaults = defaultsSuite.flatMap(UserDefaults.init(suiteName:)) ?? .standard
    }

    func received(_ value: String, sequence: UInt64) -> Bool {
        guard sequence > tokenSequence else { return false }
        tokenSequence = sequence
        token = value
        tokenFailed = false
        return true
    }
    func failed() { tokenFailed = true }
    func resetFailure() { tokenFailed = false }

    func providerToken() async throws -> String {
        for _ in 0..<60 {
            if let token { return token }
            if tokenFailed { throw ReminderClient.Failure(code: "transport_unavailable") }
            try await Task.sleep(for: .milliseconds(250))
        }
        throw ReminderClient.Failure(code: "transport_unavailable")
    }

    func destinations() -> AsyncStream<String> {
        let id = UUID()
        let (stream, continuation) = AsyncStream.makeStream(of: String.self)
        streams[id] = continuation
        if let pendingDestination {
            continuation.yield(pendingDestination)
            self.pendingDestination = nil
        }
        continuation.onTermination = { _ in Task { await self.remove(id) } }
        return stream
    }

    private func remove(_ id: UUID) { streams.removeValue(forKey: id) }

    @discardableResult
    func navigate(_ url: String, occurrence: String?) -> Bool {
        guard let target = readDestination(url: url), target.kind == .stop || target.kind == .facility else {
            return false
        }
        if let occurrence {
            let key = "opened-reminder-occurrences"
            guard let history = recordReminderOccurrence(
                occurrence: occurrence, history: defaults.stringArray(forKey: key) ?? []
            ) else { return false }
            defaults.set(history, forKey: key)
        }
        if streams.isEmpty { pendingDestination = url }
        else { for sink in streams.values { sink.yield(url) } }
        return true
    }
}

actor ProviderRegistration {
    private var latestWrite: Task<Void, Never>?

    func register(token: @escaping @Sendable () async throws -> String,
                  write: @escaping @Sendable (String) async throws -> Void) async throws {
        let previous = latestWrite
        let pending = Task {
            await previous?.value
            let current = try await token()
            try await write(current)
        }
        // Once a write starts, wait for it before registering a later token.
        latestWrite = Task { _ = await pending.result }
        try await pending.value
        try Task.checkCancellation()
    }
}

struct NativeJob: Codable, Identifiable {
    let id: String
    let area: String
    let kind: String
    let stop: String
    let pickup: Int64
    let minutes: Int
    let weekly: Bool
    let language: String
    let revision: Int

    var alert: Date { Date(timeIntervalSince1970: Double(pickup - Int64(minutes * 60))) }

    func matches(area: String, kind: String, stop: String, pickup: Int64) -> Bool {
        self.area == area && self.kind == kind && self.stop == stop && self.pickup == pickup
    }
}

enum ReminderPolicy {
    static func opens(at pickup: Date) -> Date { pickup.addingTimeInterval(-7 * 86400) }

    static func defaultLead(at pickup: Date, now: Date) -> Int {
        pickup.timeIntervalSince(now) > 10 * 60 ? 10 : 0
    }
}

enum ReminderClient {
    struct Failure: Error { let code: String }

    private static let session = URLSession(configuration: .ephemeral,
                                            delegate: NoRedirectHTTPDelegate(), delegateQueue: nil)
    private static let registration = ProviderRegistration()

    static func authorize() async throws {
        let center = UNUserNotificationCenter.current()
        if await center.notificationSettings().authorizationStatus == .denied {
            throw Failure(code: "permission_denied")
        }
        let capabilities = try await NativeCapabilities.read()
        guard capabilities.apns else { throw Failure(code: "transport_unavailable") }
        let allowed = try await center.requestAuthorization(options: [.alert, .sound])
        guard allowed else { throw Failure(code: "permission_denied") }
        await PushDelegate.shared.resetFailure()
        await MainActor.run { UIApplication.shared.registerForRemoteNotifications() }
        _ = try await PushDelegate.shared.providerToken()
        guard let identity = try InstallationIdentity.current(create: true) else { throw Failure(code: "credential_unavailable") }
        try await register(identity)
    }

    fileprivate static func register(_ identity: InstallationIdentity) async throws {
        try await registration.register(token: { try await PushDelegate.shared.providerToken() }) { token in
            _ = try await request(identity, method: "PUT", tail: "", body: ["platform": "apns", "token": token])
        }
    }

    static func list() async throws -> [NativeJob] {
        struct Response: Decodable { let reminders: [NativeJob] }
        guard let identity = try InstallationIdentity.current(create: false) else { return [] }
        let data = try await request(identity, method: "GET", tail: "/reminders")
        return try JSONDecoder().decode(Response.self, from: data).reminders
    }

    static func save(id: String, body: [String: Any]) async throws -> NativeJob {
        try await authorize()
        guard let identity = try InstallationIdentity.current(create: false) else { throw Failure(code: "credential_unavailable") }
        let data = try await request(identity, method: "PUT", tail: "/reminders/\(id)", body: body)
        return try JSONDecoder().decode(NativeJob.self, from: data)
    }

    static func cancel(id: String) async throws {
        guard let identity = try InstallationIdentity.current(create: false) else { throw Failure(code: "credential_unavailable") }
        _ = try await request(identity, method: "DELETE", tail: "/reminders/\(id)")
    }

    private static func request(_ identity: InstallationIdentity, method: String, tail: String,
                                body: [String: Any]? = nil) async throws -> Data {
        let url = EditionClient.origin.appendingPathComponent("api/native/v1/installations/\(identity.id)\(tail)")
        var request = URLRequest(url: url, timeoutInterval: 15)
        request.httpMethod = method
        request.setValue("Bearer \(identity.credential)", forHTTPHeaderField: "Authorization")
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        let (data, raw) = try await session.data(for: request)
        guard let response = raw as? HTTPURLResponse, response.url == url else { throw URLError(.badServerResponse) }
        guard (200..<300).contains(response.statusCode) else {
            let failure = (try? JSONSerialization.jsonObject(with: data)) as? [String: String]
            throw Failure(code: failure?["error"] ?? "request_failed")
        }
        return data
    }
}

@MainActor
final class ReminderStore: ObservableObject {
    @Published private(set) var jobs: [NativeJob] = []
    private let list: () async throws -> [NativeJob]
    private let saveJob: (String, [String: Any]) async throws -> NativeJob
    private let cancelJob: (String) async throws -> Void

    init(
        list: @escaping () async throws -> [NativeJob] = ReminderClient.list,
        save: @escaping (String, [String: Any]) async throws -> NativeJob = ReminderClient.save,
        cancel: @escaping (String) async throws -> Void = ReminderClient.cancel
    ) {
        self.list = list
        saveJob = save
        cancelJob = cancel
    }

    func reload() async throws { jobs = try await list() }

    func existing(area: String, kind: String, stop: String, pickup: Int64,
                  minutes: Int? = nil, weekly: Bool? = nil, except: String? = nil) -> NativeJob? {
        jobs.first {
            $0.id != except && $0.matches(area: area, kind: kind, stop: stop, pickup: pickup)
                && (minutes == nil || $0.minutes == minutes) && (weekly == nil || $0.weekly == weekly)
        }
    }

    @discardableResult
    func save(id: String, body: [String: Any]) async throws -> NativeJob {
        if let area = body["area"] as? String, let kind = body["kind"] as? String,
           let stop = body["stop"] as? String, let pickup = body["pickup"] as? Int64,
           let minutes = body["minutes"] as? Int, let weekly = body["weekly"] as? Bool,
           existing(area: area, kind: kind, stop: stop, pickup: pickup, minutes: minutes, weekly: weekly, except: id) != nil {
            throw ReminderClient.Failure(code: "duplicate_reminder")
        }
        do {
            let saved = try await saveJob(id, body)
            guard saved.id == id else { throw ReminderClient.Failure(code: "invalid_response") }
            if let index = jobs.firstIndex(where: { $0.id == saved.id }) {
                jobs[index] = saved
            } else {
                jobs.append(saved)
            }
            return saved
        } catch let failure as ReminderClient.Failure where failure.code == "duplicate_reminder" {
            try? await reload()
            throw failure
        } catch let failure as ReminderClient.Failure where failure.code == "reminder_changed" {
            jobs.removeAll { $0.id == id }
            try? await reload()
            try Task.checkCancellation()
            throw failure
        }
    }

    func cancel(id: String) async throws {
        try await cancelJob(id)
        jobs.removeAll { $0.id == id }
    }
}

struct ReminderPanel: View {
    let place: PlaceEntry?
    let date: String
    let language: String
    let region: RegionalDirectory?
    let release: Release?
    let edition: Edition
    var onReviewPickup: (PublicDestination) -> Void

    private struct WeekRequest: Equatable {
        let kind: String
        let area: String
        let id: String
        let day: String
        let region: ObjectIdentifier?
        let release: ObjectIdentifier?
    }

    @StateObject private var store = ReminderStore()
    @AppStorage("saved-stop-names") private var savedNamesData = Data()
    @State private var addresses: [String: String] = [:]
    @State private var confirmed: NativeJob?
    @State private var edit: NativeJob?
    @State private var jobID = UUID().uuidString.lowercased()
    @State private var requestID = UUID().uuidString.lowercased()
    @State private var busy = true
    @State private var day = ""
    @State private var time = ""
    @State private var minutes = "10"
    @State private var weekly = false
    @State private var error: String?
    @State private var pickupToReview: PublicDestination?
    @State private var weekStart = ""
    @State private var chosenStop: String?
    @State private var schedule: (request: WeekRequest, days: [ReminderDay]?)?
    @State private var weekExpanded = false
    @State private var currentTime = Date.now
    @Environment(\.dismiss) private var dismiss

    private func t(_ zh: String, _ en: String) -> String { language == "en" ? en : zh }
    private var request: WeekRequest? {
        guard let area = edit?.area ?? place?.area, let id = edit?.stop ?? place?.id, !weekStart.isEmpty else { return nil }
        return WeekRequest(kind: edit?.kind ?? (place?.kind == "facilities" ? "facility" : "stop"),
            area: area, id: id, day: weekStart, region: region.map(ObjectIdentifier.init), release: release.map(ObjectIdentifier.init))
    }

    private var days: [ReminderDay]? { schedule?.request == request ? schedule?.days : nil }
    private var selectedDay: ReminderDay? { days?.first { $0.date == day } }
    private var selectedCall: ReminderCall? {
        selectedDay?.calls.first { $0.time == time && $0.id == (chosenStop ?? request?.id) }
    }
    private var loadingSchedule: Bool { request != nil && schedule?.request != request }
    private var pickup: Date? {
        guard let pickup = taiwan.date(from: day + " " + time),
              taiwan.string(from: pickup) == day + " " + time else { return nil }
        return pickup
    }

    private var opens: Date? {
        guard let pickup, ReminderPolicy.opens(at: pickup) > currentTime else { return nil }
        return ReminderPolicy.opens(at: pickup)
    }

    private func match(exact: Bool) -> NativeJob? {
        guard let request, let pickup else { return nil }
        return store.existing(area: request.area, kind: request.kind, stop: chosenStop ?? request.id,
            pickup: Int64(pickup.timeIntervalSince1970), minutes: exact ? Int(minutes) : nil,
            weekly: exact ? weekly : nil, except: edit?.id)
    }

    private var due: Date? {
        guard let lead = Int(minutes), (0..<10080).contains(lead), let pickup else { return nil }
        return pickup.addingTimeInterval(Double(-lead * 60))
    }

    private var taiwan: DateFormatter {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: "Asia/Taipei")
        formatter.dateFormat = "yyyy-MM-dd HH:mm"
        return formatter
    }

    var body: some View {
        NavigationStack {
            Form {
                if let error { Text(error) }
                if let pickupToReview {
                    Button(t("更新並查看收運班表", "Update and review pickup timetable")) { onReviewPickup(pickupToReview) }
                }
                if let confirmed {
                    Section {
                        Label(t("已設定提醒", "Reminder set"), systemImage: "checkmark.circle.fill")
                            .font(.headline).accessibilityIdentifier("reminder-confirmed")
                        jobRow(confirmed)
                        if place != nil {
                            Button(t("另設提醒時間", "Add a different reminder time")) {
                                self.confirmed = nil
                                resetDraft()
                            }.disabled(busy)
                        }
                    }
                } else if place != nil || edit != nil {
                    Section {
                        if let target = selectedCall?.address ?? edit.map(display) ?? place?.address { WasteText(target).font(.headline) }
                        PickupDateField(value: $day, language: language)
                        if loadingSchedule { ProgressView() }
                        if let days {
                            Button {
                                weekExpanded.toggle()
                            } label: {
                                HStack {
                                    Text(t("七日班表", "Seven-day timetable"))
                                    Spacer()
                                    Image(systemName: weekExpanded ? "chevron.up" : "chevron.down")
                                        .font(.caption).accessibilityHidden(true)
                                }.contentShape(Rectangle())
                            }
                            .accessibilityIdentifier("reminder-week")
                            .accessibilityValue(weekExpanded ? t("已展開", "Expanded") : t("已收合", "Collapsed"))
                            if weekExpanded {
                                ForEach(days, id: \.date) { entry in
                                    let calls = entry.calls.filter { (taiwan.date(from: entry.date + " " + $0.time) ?? .distantPast) > currentTime }
                                    Button {
                                        day = entry.date
                                        if let call = calls.first { chosenStop = call.id; time = call.time }
                                        weekExpanded = false
                                    } label: {
                                        VStack(alignment: .leading) {
                                            Text(dayTitle(entry.date)).font(.subheadline.bold())
                                            if entry.calls.isEmpty {
                                                Text(entry.uncertain ? t("班次待確認", "Pickup unconfirmed") : t("無排定收運", "No scheduled pickup"))
                                            } else if calls.isEmpty { Text(t("班次已過", "Pickups have passed")) }
                                            else { materialSummary(entry.calls.flatMap(\.streams)) }
                                        }
                                    }.disabled(calls.isEmpty).accessibilityIdentifier("reminder-day-" + entry.date)
                                }
                            }
                        }
                        if let selectedDay {
                            if selectedDay.calls.isEmpty {
                                Text(selectedDay.uncertain ? t("班次待確認", "Pickup unconfirmed") : request?.kind == "facility"
                                     ? t("這天沒有已確認的開放時段。", "No verified opening times on this date.") : t("無排定收運", "No scheduled pickup"))
                            } else {
                                callPicker(selectedDay.calls)
                                if let selectedCall { materialSummary(selectedCall.streams) }
                            }
                        } else if !loadingSchedule {
                            Text(t("目前無法從本機班表確認班次。", "This timetable is unavailable on this device.")).font(.footnote)
                            LabeledContent {
                                TextField(t("收運時間（時:分）", "Pickup time (HH:mm)"), text: $time)
                                    .multilineTextAlignment(.trailing)
                            } label: { Text(t("收運時間（時:分）", "Pickup time (HH:mm)")).accessibilityHidden(true) }
                        }
                        LabeledContent {
                            TextField(t("提前分鐘", "Minutes before pickup"), text: $minutes)
                                .keyboardType(.numberPad)
                                .multilineTextAlignment(.trailing)
                                .frame(minWidth: 65, minHeight: 44)
                        } label: { Text(t("提前分鐘", "Minutes before pickup")).accessibilityHidden(true) }
                        Toggle(t("每週重複", "Repeat weekly"), isOn: $weekly)
                        if let opens {
                            Text(t("可設定提醒時間", "Scheduling opens") + " · " + taiwan.string(from: opens)
                                 + t("（台灣時間）", " (Taiwan time)"))
                                .accessibilityIdentifier("reminder-opens")
                        } else if let due {
                            Text((weekly ? t("下次提醒", "Next reminder") : t("提醒時間", "Reminder time"))
                                + " · " + taiwan.string(from: due) + t("（台灣時間）", " (Taiwan time)"))
                            if due <= currentTime { Text(t("提醒時間已過。", "The reminder time has passed.")) }
                        } else if pickup != nil {
                            Text(t("請輸入 0 至 10079 分鐘。", "Enter 0 to 10,079 minutes."))
                        }
                        if let existing = match(exact: true), due != nil {
                            Button(t("此提醒已設定，查看提醒", "Already set · View reminder")) {
                                confirmed = existing
                                resetDraft()
                            }
                        } else {
                            Button(t("儲存提醒", "Save reminder")) { run(save) }
                                .buttonStyle(EliseActionStyle(primary: true))
                                .disabled(loadingSchedule || (days != nil && selectedCall == nil)
                                          || opens != nil || (due ?? .distantPast) <= currentTime)
                        }
                        if edit != nil {
                            Button(t("取消編輯", "Cancel edit")) {
                                confirmed = edit
                                resetDraft()
                            }
                        }
                    }.disabled(busy)
                }
                ForegroundAlertList(language: language)
                if let settings = URL(string: UIApplication.openNotificationSettingsURLString) {
                    Link(t("通知設定", "Notification settings"), destination: settings)
                }
                let otherJobs = store.jobs.filter { $0.id != confirmed?.id && $0.id != edit?.id }
                ForEach(Set(otherJobs.map(\.area)).sorted(), id: \.self) { area in
                    let city = edition.municipalities().first { $0.id == area }.map { t($0.name.zh, $0.name.en) }
                    Section(t("已設定提醒", "Scheduled reminders") + " · " + (city ?? area)) {
                        ForEach(otherJobs.filter { $0.area == area }.sorted { $0.pickup < $1.pickup }) { job in
                            jobRow(job)
                        }
                    }
                }
                if busy { ProgressView() }
            }
            .navigationTitle(t("收運提醒", "Pickup reminders"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button(t("完成", "Done")) { dismiss() } } }
        }
        .task {
            defer { busy = false }
            resetDraft()
            do {
                try await store.reload()
                confirmed = match(exact: false)
            }
            catch { if !Task.isCancelled { self.error = t("無法載入提醒。", "Unable to load reminders.") } }
        }
        .task {
            while !Task.isCancelled {
                currentTime = .now
                let seconds = 60 - currentTime.timeIntervalSince1970.truncatingRemainder(dividingBy: 60)
                do { try await Task.sleep(for: .seconds(seconds)) } catch { return }
            }
        }
        .task(id: store.jobs.map { "\($0.id):\($0.revision)" }) {
            let names = await Task.detached(priority: .utility) { [region, release, jobs = store.jobs] in
                var names: [String: String] = [:]
                for (area, entries) in Dictionary(grouping: jobs, by: \.area) {
                    let directory = region?.area() == area ? region : try? release?.region(area: area)
                    for job in entries {
                        let place = directory?.place(kind: job.kind == "facility" ? "facilities" : "schedule", id: job.stop)
                        if let name = place?.address, !name.isEmpty { names[job.id] = name }
                    }
                }
                return names
            }.value
            if !Task.isCancelled { addresses = names }
        }
        .task(id: request) { [request] in
            guard let request else { return }
            let result = await Task.detached(priority: .userInitiated) { [region, release] in
                let directory = region?.area() == request.area ? region : try? release?.region(area: request.area)
                return try? directory?.reminderWeek(kind: request.kind, id: request.id, date: request.day)
            }.value
            guard !Task.isCancelled else { return }
            schedule = (request, result)
        }
        .onChange(of: day) { _, value in
            guard let stamp = taiwan.date(from: value + " 00:00"), taiwan.string(from: stamp) == value + " 00:00" else { return }
            if let start = taiwan.date(from: weekStart + " 00:00"), (0..<(7 * 86400)).contains(Int(stamp.timeIntervalSince(start))) { return }
            weekStart = value
        }
        .onChange(of: chosenStop) { _, _ in requestID = UUID().uuidString.lowercased() }
        .onChange(of: [day, time, minutes, String(weekly)]) { _, _ in requestID = UUID().uuidString.lowercased() }
    }

    private func display(_ job: NativeJob) -> String {
        if place?.area == job.area, place?.id == job.stop, let name = place?.address, !name.isEmpty { return name }
        if let name = addresses[job.id] { return name }
        let saved = try? JSONDecoder().decode([String: String].self, from: savedNamesData)
        return saved?["\(job.area):\(job.stop)"] ?? job.stop
    }

    private func jobRow(_ job: NativeJob) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            WasteText(display(job)).font(.headline)
            Text(t("下次提醒", "Next alert") + " · " + taiwan.string(from: job.alert) + t("（台灣時間）", " (Taiwan time)"))
            Text((job.weekly ? t("每週重複", "Weekly") : t("單次", "One time")) + " · "
                 + t("提前 \(job.minutes) 分鐘", "\(job.minutes) min before") + " · " + t("手機通知", "Device notification"))
                .font(.subheadline).foregroundStyle(.secondary)
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 24) { jobActions(job) }.fixedSize()
                VStack(alignment: .leading) { jobActions(job) }
            }
        }.buttonStyle(.borderless).disabled(busy)
    }

    @ViewBuilder private func jobActions(_ job: NativeJob) -> some View {
        Button { load(job) } label: { Text(t("編輯", "Edit")).frame(minWidth: 44, minHeight: 44) }
        Button(role: .destructive) {
            run {
                try await store.cancel(id: job.id)
                if confirmed?.id == job.id { confirmed = nil }
            }
        } label: { Text(t("取消提醒", "Cancel reminder")).frame(minHeight: 44) }
    }

    private func dayTitle(_ date: String) -> String {
        guard let stamp = taiwan.date(from: date + " 00:00") else { return date }
        let weekday = DateFormatter()
        weekday.locale = Locale(identifier: language); weekday.timeZone = taiwan.timeZone; weekday.dateFormat = "EEE"
        return date + " · " + weekday.string(from: stamp)
    }

    @ViewBuilder private func materialSummary(_ streams: [String]) -> some View {
        let available = Set(streams.compactMap { WasteKind(stream: $0) })
        let ordered = WasteKind.allCases.filter(available.contains).map(\.rawValue)
        if ordered.isEmpty {
            Text(t("收運類別待確認", "Materials unconfirmed"))
        } else {
            MaterialChips(streams: ordered) { WasteKind(stream: $0)?.label(language: language) ?? $0 }
        }
    }

    private func callPicker(_ calls: [ReminderCall]) -> some View {
        let prompt = t("選擇時間", "Select a time")
        let selected = calls.firstIndex { $0.id == (chosenStop ?? request?.id) && $0.time == time }
        let selection = Binding<String>(get: { selected.map(String.init) ?? "" }, set: { value in
            guard let index = Int(value), calls.indices.contains(index) else { return }
            chosenStop = calls[index].id; time = calls[index].time
        })
        let options = calls.indices.map { index in
            let call = calls[index]
            let sameTime = calls.filter { $0.time == call.time }.count > 1
            let future = (taiwan.date(from: day + " " + call.time) ?? .distantPast) > currentTime
            return WasteOption(String(index), call.time + (sameTime ? " · " + (call.route.isEmpty ? call.address : call.route) : ""),
                              enabled: future)
        }
        return WastePicker(title: request?.kind == "facility" ? t("開放時間", "Opening time") : t("收運時間", "Pickup time"),
            options: (selected == nil ? [WasteOption("", prompt)] : []) + options, selection: selection)
            .accessibilityIdentifier(request?.kind == "facility" ? "facility-opening-time" : "reminder-call")
            .accessibilityValue(selectedCall?.time ?? prompt)
    }

    private func run(_ action: @escaping () async throws -> Void) {
        guard !busy else { return }
        busy = true
        pickupToReview = nil
        Task {
            defer { busy = false }
            do { try await action(); error = nil }
            catch {
                switch (error as? ReminderClient.Failure)?.code {
                case "permission_denied": self.error = t("請在系統設定允許通知。", "Allow notifications in system settings.")
                case "pickup_changed": self.error = t("這班收運已變更，請更新班表。", "This pickup has changed. Update the timetable and choose another visit.")
                case "transport_unavailable": self.error = t("此環境尚未啟用推播。", "Push is unavailable on this deployment.")
                case "reminder_time_passed": self.error = t("提醒時間已過，請另選日期或提前時間。", "The reminder time has passed. Choose a later pickup or shorter lead time.")
                case "duplicate_reminder":
                    if let existing = match(exact: true) {
                        confirmed = existing
                        resetDraft()
                    }
                    self.error = t("此提醒已設定。", "This reminder is already set.")
                case "reminder_changed":
                    resetDraft()
                    self.error = t("提醒已變更，請從清單重新選擇編輯。", "The reminder has changed. Select it again to edit the current version.")
                case "invalid_form", "invalid_reminder": self.error = t("請確認日期、時間和提前分鐘。", "Check the pickup date, time and minutes before pickup.")
                default: self.error = t("無法同步提醒。", "Unable to sync reminders.")
                }
            }
        }
    }

    private func save() async throws {
        let entered = day + " " + time
        guard let pickup = taiwan.date(from: entered), taiwan.string(from: pickup) == entered,
              let lead = Int(minutes), (0..<10080).contains(lead), let area = edit?.area ?? place?.area, let stop = chosenStop ?? edit?.stop ?? place?.id, (due ?? .distantPast) > Date.now,
              ReminderPolicy.opens(at: pickup) <= Date.now, !loadingSchedule, days == nil || selectedCall != nil else {
            throw ReminderClient.Failure(code: "invalid_form")
        }
        let kind = edit?.kind ?? (place?.kind == "facilities" ? "facility" : "stop")
        var body: [String: Any] = [
            "request_id": requestID, "area": area, "kind": kind, "stop": stop, "minutes": lead,
            "pickup": Int64(pickup.timeIntervalSince1970), "weekly": weekly, "language": language,
        ]
        if let edit { body["revision"] = edit.revision }
        let id = edit?.id ?? jobID
        do {
            confirmed = try await store.save(id: id, body: body)
        } catch let failure as ReminderClient.Failure where failure.code == "pickup_changed" {
            pickupToReview = PublicDestination(area: area, kind: kind == "facility" ? .facility : .stop,
                id: stop, date: day, stream: nil, language: language, district: nil)
            throw failure
        }
        resetDraft()
    }

    private func resetDraft() {
        edit = nil
        chosenStop = nil
        weekStart = date
        day = date
        time = place?.time ?? ""
        minutes = pickup.map { String(ReminderPolicy.defaultLead(at: $0, now: .now)) } ?? "10"
        weekly = false
        jobID = UUID().uuidString.lowercased()
        requestID = UUID().uuidString.lowercased()
    }

    private func load(_ job: NativeJob) {
        pickupToReview = nil
        confirmed = nil
        edit = job
        chosenStop = job.stop
        let civil = taiwan.string(from: Date(timeIntervalSince1970: Double(job.pickup))).split(separator: " ")
        day = String(civil[0])
        time = String(civil[1])
        minutes = String(job.minutes)
        weekly = job.weekly
        requestID = UUID().uuidString.lowercased()
    }
}
