import Foundation

@MainActor
enum ShareRouting {
    private static var available = false
    private static let probe = "https://elise-wait.chosenconcept.workers.dev/open/taipei/item/bamboo-shoot-husk"

    static func refresh() async {
        let session = URLSession(configuration: .ephemeral, delegate: NoRedirectHTTPDelegate(), delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }
        guard let url = URL(string: probe), let expected = browserFallback(url: probe),
              let (_, response) = try? await session.data(for: URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 6)),
              let http = response as? HTTPURLResponse else { return }
        available = (300..<400).contains(http.statusCode)
            && http.value(forHTTPHeaderField: "Location").flatMap { URL(string: $0, relativeTo: url)?.absoluteURL.absoluteString } == expected
    }

    static func link(destination: PublicDestination) -> String? {
        guard let url = publicLink(destination: destination) else { return nil }
        return available ? url : browserFallback(url: url)
    }
}
