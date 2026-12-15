import MapKit
import XCTest
@testable import EliseWait

final class PickupMapTests: XCTestCase {
    @MainActor
    func testInitialCenterWorksWithoutVisiblePinsAndKeepsUserPans() {
        let point = Coordinates(lat: 26.157, lon: 119.95)
        let view = PickupMap(entries: [], selected: nil, initialCenter: point,
                             onBounds: { _ in }, onSelect: { _ in })
        let coordinator = view.makeCoordinator()
        let map = MKMapView(frame: CGRect(x: 0, y: 0, width: 320, height: 320))
        coordinator.centerIfNeeded(map)
        XCTAssertEqual(map.centerCoordinate.latitude, point.lat, accuracy: 0.001)
        XCTAssertEqual(map.centerCoordinate.longitude, point.lon, accuracy: 0.001)

        let panned = CLLocationCoordinate2D(latitude: 26.2, longitude: 120.0)
        map.setCenter(panned, animated: false)
        coordinator.centerIfNeeded(map)
        XCTAssertEqual(map.centerCoordinate.latitude, panned.latitude, accuracy: 0.001)
        XCTAssertEqual(map.centerCoordinate.longitude, panned.longitude, accuracy: 0.001)
    }

    @MainActor
    func testTileRenderingReportsFailureAndRecovery() async {
        let failed = expectation(description: "Unavailable tiles")
        let recovered = expectation(description: "Tiles rendered again")
        let view = PickupMap(entries: [], selected: nil, onBounds: { _ in }, onSelect: { _ in },
                             onTilesUnavailable: { unavailable in
            if unavailable { failed.fulfill() } else { recovered.fulfill() }
        })
        let coordinator = view.makeCoordinator()
        let map = MKMapView()
        coordinator.mapViewDidFinishRenderingMap(map, fullyRendered: false)
        coordinator.mapViewDidFinishRenderingMap(map, fullyRendered: true)
        await fulfillment(of: [failed, recovered], timeout: 2, enforceOrder: true)
    }
}
