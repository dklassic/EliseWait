import Foundation

struct EditionClient {
    static let origin: URL = {
        if let value = Bundle.main.object(forInfoDictionaryKey: "EliseAPIOrigin") as? String,
           let url = URL(string: value), url.scheme == "https", url.host != nil { return url }
        return URL(string: "https://elise-wait.chosenconcept.workers.dev")!
    }()
    let directory: URL
    private let download: @Sendable (String, Int) async throws -> Data

    init(directory: URL) {
        self.init(directory: directory) { key, limit in
            try await Self.downloadAsset(key, limit)
        }
    }

    init(directory: URL, download: @escaping @Sendable (String, Int) async throws -> Data) {
        self.directory = directory
        self.download = download
    }

    private static let bundledCatalog: URL? = {
        guard let bundled = Bundle.main.url(forResource: "sorting", withExtension: nil),
              let data = try? Data(contentsOf: bundled.appendingPathComponent("legacy-catalog.json")),
              let support = try? FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
        else { return nil }
        let store = support.appendingPathComponent("Editions", isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: store, withIntermediateDirectories: true)
            let url = store.appendingPathComponent("legacy-catalog.json")
            try data.write(to: url, options: .atomic)
            let assets = bundled.appendingPathComponent("pickup-compat", isDirectory: true)
            let destination = store.appendingPathComponent("pickup-compat", isDirectory: true)
            try FileManager.default.createDirectory(at: destination, withIntermediateDirectories: true)
            for file in (try? FileManager.default.contentsOfDirectory(at: assets, includingPropertiesForKeys: nil)) ?? [] where file.pathExtension == "json" {
                try Data(contentsOf: file).write(to: destination.appendingPathComponent(file.lastPathComponent), options: .atomic)
            }
            return url
        } catch { return nil }
    }()

    static func local() throws -> EditionClient {
        _ = bundledCatalog
        let support = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                                    appropriateFor: nil, create: true)
        return EditionClient(directory: support.appendingPathComponent("Editions", isDirectory: true))
    }

    func active() throws -> Release {
        try Release.active(store: directory.path)
    }

    func update(area: String) async throws -> (Release, Edition) {
        let data = try await download("current.json", 131072)
        var lastFailure: Error = EditionError.IncompatibleData
        for reference in try editionReferences(data: data) {
            do {
                let manifest = try await download(reference.url, 131072)
                let candidate = try Release.inspect(store: directory.path, expected: reference.id, data: manifest)
                try await prepare(candidate, ids: ["sorting", "region-\(area)"])
                try Task.checkCancellation()
                let edition = try await Task.detached(priority: .userInitiated) {
                    try candidate.activateForRegion(area: area)
                }.value
                return (candidate, edition)
            } catch EditionError.StorageUnavailable {
                throw EditionError.StorageUnavailable
            } catch {
                try Task.checkCancellation()
                lastFailure = error
            }
        }
        throw lastFailure
    }

    func prepare(_ release: Release, id: String) async throws {
        try await prepare(release, ids: [id])
    }

    private func prepare(_ release: Release, ids: [String]) async throws {
        // Release.inspect validates the graph before an edition can be prepared.
        var checked = Set<String>()
        func install(_ id: String) async throws {
            try Task.checkCancellation()
            guard checked.insert(id).inserted else { return }
            guard let descriptor = release.pack(id: id) else { throw EditionError.MissingData }
            for dependency in descriptor.dependencies { try await install(dependency) }
            if await Task.detached(priority: .utility, operation: { release.hasPack(id: id) }).value { return }
            let data = try await download(descriptor.url, Int(descriptor.bytes))
            try Task.checkCancellation()
            try await Task.detached(priority: .userInitiated) { try release.installPack(id: id, data: data) }.value
        }
        for id in ids { try await install(id) }
    }

    func ministry(area: String, release: Release?) async throws -> MinistryDirectory {
        guard area.range(of: #"^[a-z][a-z-]{0,40}$"#, options: .regularExpression) != nil else {
            throw EditionError.InvalidContext
        }
        if let release, release.pack(id: "ministry-\(area)") != nil {
            try await prepare(release, id: "ministry-\(area)")
            return try await Task.detached { try release.ministryDirectory(area: area) }.value
        }
        // Editions published before the directory pack use the same public compact snapshot.
        let cache = directory.appendingPathComponent("ministry-\(area)-\(release?.id() ?? "web").json")
        let cached = try? Data(contentsOf: cache)
        if let cached, let modified = try? cache.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate,
           Date.now.timeIntervalSince(modified) < 86400,
           let directory = try? await Task.detached(operation: { try MinistryDirectory.open(data: cached) }).value {
            return directory
        }
        do {
            let url = Self.origin.appendingPathComponent("data/snapshots/ministry-routes-\(area).json")
            let bytes = try await Self.fetch(url, 25 * 1024 * 1024)
            let result = try await Task.detached { try MinistryDirectory.open(data: bytes) }.value
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            try bytes.write(to: cache, options: .atomic)
            return result
        } catch {
            try Task.checkCancellation()
            if let cached { return try await Task.detached { try MinistryDirectory.open(data: cached) }.value }
            throw error
        }
    }

    private static func downloadAsset(_ key: String, _ limit: Int) async throws -> Data {
        let url = Self.origin.appendingPathComponent("editions").appendingPathComponent(key)
        return try await fetch(url, limit)
    }

    private static func fetch(_ url: URL, _ limit: Int) async throws -> Data {
        let (bytes, response) = try await URLSession.shared.bytes(for: URLRequest(url: url, timeoutInterval: 25))
        guard let http = response as? HTTPURLResponse, http.statusCode == 200,
              http.url?.scheme == "https", http.url?.host == Self.origin.host,
              http.expectedContentLength <= Int64(limit) else { throw EditionError.DamagedPack }
        var data = Data()
        if http.expectedContentLength > 0 { data.reserveCapacity(Int(http.expectedContentLength)) }
        for try await byte in bytes {
            guard data.count < limit else { throw EditionError.DamagedPack }
            data.append(byte)
        }
        return data
    }
}
