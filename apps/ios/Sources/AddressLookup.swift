import Foundation

struct AddressMatch: Identifiable {
    let title: String
    let point: Coordinates
    var id: String { "\(point.lat),\(point.lon)" }
}

enum AddressLookup {
    static func searchTerms(_ input: String, districts: [String]) -> String {
        let query = input.precomposedStringWithCompatibilityMapping.trimmingCharacters(in: .whitespacesAndNewlines)
        guard query.range(of: #"[路街道段巷弄]$|\d號$"#, options: .regularExpression) != nil else { return query }
        var text = query.replacingOccurrences(of: #"^\d{3}(?:\d{2,3})?\s*(?=\p{Han}{2}[縣市])"#, with: "", options: .regularExpression)
        let city = text.range(of: #"^\p{Han}{2}[縣市]"#, options: .regularExpression).map { String(text[$0]) } ?? ""
        text = String(text.dropFirst(city.count)).trimmingCharacters(in: .whitespaces)
        let district = districts.first(where: { text.hasPrefix($0) }) ?? ""
        let street = String(text.dropFirst(district.count)).replacingOccurrences(of: #"(\d+(?:[-之]\d+)?)號$"#, with: " $1", options: .regularExpression)
        return [city, district, street].filter { !$0.isEmpty }.joined(separator: " ")
    }

    static func photon(_ query: String, language: String, districts: [String], center: Coordinates?) async throws -> [AddressMatch] {
        struct Response: Decodable {
            struct Feature: Decodable {
                struct Geometry: Decodable { let type: String; let coordinates: [Double] }
                let geometry: Geometry
                let properties: [String: AnyProperty]
            }
            let features: [Feature]
        }
        var url = URLComponents(string: "https://photon.komoot.io/api/")!
        let text = searchTerms(query, districts: districts)
        guard !text.isEmpty else { return [] }
        url.queryItems = [URLQueryItem(name: "q", value: text), URLQueryItem(name: "limit", value: "8"),
                          URLQueryItem(name: "countrycode", value: "TW"), URLQueryItem(name: "lang", value: language == "en" ? "en" : "default")]
        if let center { url.queryItems?.append(contentsOf: [URLQueryItem(name: "lat", value: String(center.lat)), URLQueryItem(name: "lon", value: String(center.lon))]) }
        let (data, response) = try await URLSession.shared.data(for: URLRequest(url: url.url!, timeoutInterval: 8))
        guard let http = response as? HTTPURLResponse, http.statusCode == 200, http.url?.host == "photon.komoot.io" else { throw URLError(.badServerResponse) }
        return try JSONDecoder().decode(Response.self, from: data).features.compactMap { feature in
            let values = feature.geometry.coordinates
            let p = feature.properties.compactMapValues(\.text)
            guard feature.geometry.type == "Point", p["countrycode"]?.uppercased() == "TW", values.count == 2,
                  abs(values[0]) <= 180, abs(values[1]) <= 90 else { return nil }
            var street = p["street"] ?? ""
            if let number = p["housenumber"], !number.isEmpty {
                let han = [street, p["district"] ?? "", p["locality"] ?? ""].joined().range(of: #"\p{Han}"#, options: .regularExpression) != nil
                street = han ? street + number + (number.contains("號") ? "" : "號") : number + " " + street
            }
            guard !street.isEmpty || p["name"]?.isEmpty == false else { return nil }
            var used = Set<String>()
            let labels = [p["name"], street, p["locality"], p["district"], p["city"], p["county"], p["state"]].compactMap { $0 }.filter { !$0.isEmpty && used.insert($0).inserted }
            return AddressMatch(title: labels.joined(separator: " · "), point: Coordinates(lat: values[1], lon: values[0]))
        }
    }

    private struct AnyProperty: Decodable {
        let text: String?
        init(from decoder: Decoder) throws { text = try? decoder.singleValueContainer().decode(String.self) }
    }
}
