import SwiftUI
import MapKit

struct NamedJunction: View {
    let area: String
    let city: String
    let district: String
    let streets: [String]
    let language: String
    @State private var attempt = 0
    @State private var running = false
    @State private var failed = false
    @State private var point: Coordinates?
    private func t(_ zh: String, _ en: String) -> String { language == "en" ? en : zh }
    var body: some View {
        VStack(alignment: .leading) {
            Button(t("查詢路口位置", "Locate the named intersection")) { attempt += 1 }.disabled(running)
            if running { ProgressView() }
            if failed { Text(t("無法查詢路口，可重試。", "The intersection lookup failed. Try again.")) }
            else if let point {
                Text(streets.joined(separator: " × "))
                if let url = URL(string: "https://maps.apple.com/?daddr=\(point.lat),\(point.lon)&dirflg=w") {
                    Link(t("步行至路口", "Walk to the intersection"), destination: url)
                }
                let location = CLLocationCoordinate2D(latitude: point.lat, longitude: point.lon)
                Map(initialPosition: .region(MKCoordinateRegion(center: location, span: MKCoordinateSpan(latitudeDelta: 0.009, longitudeDelta: 0.009)))) {
                    Marker(streets.joined(separator: " × "), coordinate: location)
                }.frame(height: 220)
                Link(t("國土測繪中心路口資料", "NLSC intersection data"), destination: URL(string: "https://data.gov.tw/dataset/167920")!)
            } else if !running && attempt > 0 { Text(t("無法確認唯一的路口位置。", "A unique intersection could not be confirmed.")) }
        }
        .task(id: [String(attempt),area,district] + streets) {
            point = nil; failed = false
            guard attempt > 0 else { return }
            running = true
            defer { if !Task.isCancelled { running = false } }
            do {
                guard let folder = Bundle.main.url(forResource: "sorting", withExtension: nil) else { throw EditionError.MissingData }
                let boundaries = try await Task.detached { try BoundaryIndex.open(data: Data(contentsOf: folder.appendingPathComponent("boundaries.json"))) }.value
                let resolver = try JunctionLookup.start(area: area, city: city, district: district, streets: streets)
                let session = URLSession(configuration: .ephemeral)
                defer { session.invalidateAndCancel() }
                while let address = resolver.nextUrl(), let url = URL(string: address) {
                    try Task.checkCancellation()
                    let (bytes,response) = try await session.bytes(for: URLRequest(url: url,timeoutInterval: 10))
                    guard let http = response as? HTTPURLResponse, http.statusCode == 200, http.url?.host == "api.nlsc.gov.tw",
                          http.url?.scheme == "https", http.expectedContentLength <= 2_097_152 else { throw EditionError.IncompatibleData }
                    var xml = Data()
                    for try await byte in bytes { guard xml.count < 2_097_152 else { throw EditionError.IncompatibleData }; xml.append(byte) }
                    try resolver.accept(bytes: xml, boundaries: boundaries)
                }
                try Task.checkCancellation()
                point = resolver.point()
            } catch { if !Task.isCancelled { failed = true } }
        }
    }
}
