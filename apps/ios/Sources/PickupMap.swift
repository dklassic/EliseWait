import MapKit
import SwiftUI

struct PickupMap: UIViewRepresentable {
    let entries: [PlaceEntry]
    let selected: String?
    var initialCenter: Coordinates?
    var path: RoutePath?
    var fixes: [TruckFix] = []
    var onTruck: ((TruckFix) -> Void)?
    let onBounds: (Bounds) -> Void
    let onSelect: (String) -> Void
    var onTilesUnavailable: (Bool) -> Void = { _ in }

    var onPick: ((Coordinates) -> Void)?
    var origin: Coordinates?
    var originLabel = ""

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: UIViewRepresentableContext<PickupMap>) -> MKMapView {
        let map = MKMapView()
        map.delegate = context.coordinator
        let tap = UITapGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.pickPoint(_:)))
        tap.cancelsTouchesInView = false
        map.addGestureRecognizer(tap)
        // Places exposes selectable stops in the adjacent accessible list.
        map.accessibilityElementsHidden = true
        map.register(MKMarkerAnnotationView.self, forAnnotationViewWithReuseIdentifier: "pickup")
        map.pointOfInterestFilter = .excludingAll
        map.setRegion(MKCoordinateRegion(center: CLLocationCoordinate2D(latitude: 23.7, longitude: 120.9),
                                         span: MKCoordinateSpan(latitudeDelta: 3.5, longitudeDelta: 3)), animated: false)
        return map
    }

    func updateUIView(_ map: MKMapView, context: UIViewRepresentableContext<PickupMap>) {
        let coordinator = context.coordinator
        let changedPath = coordinator.parent.path != path
        coordinator.parent = self
        if changedPath || (map.overlays.isEmpty && path != nil) {
            map.removeOverlays(map.overlays)
            if let path {
                for segment in path.segments {
                    let coordinates = segment.map { CLLocationCoordinate2D(latitude: $0.lat, longitude: $0.lon) }
                    let line = MKPolyline(coordinates: coordinates, count: coordinates.count)
                    map.addOverlay(line)
                }
            }
        }
        let existing = Dictionary(uniqueKeysWithValues: map.annotations.compactMap { $0 as? Pin }.map { ($0.id, $0) })
        let requested = Set(entries.map(\.id) + fixes.map { "truck:" + $0.plate } + (origin == nil ? [] : ["origin:"]))
        map.removeAnnotations(existing.filter { !requested.contains($0.key) }.map(\.value))
        var pins = entries.compactMap { place -> Pin? in
            guard existing[place.id] == nil, let point = place.point else { return nil }
            return Pin(id: place.id, coordinate: CLLocationCoordinate2D(latitude: point.lat, longitude: point.lon),
                       title: place.address)
        }
        if let origin {
            let coordinate = CLLocationCoordinate2D(latitude: origin.lat, longitude: origin.lon)
            let old = existing["origin:"]
            if old?.coordinate.latitude != origin.lat || old?.coordinate.longitude != origin.lon {
                if let old { map.removeAnnotation(old) }
                pins.append(Pin(id: "origin:", coordinate: coordinate, title: originLabel))
                map.setCenter(coordinate, animated: false)
            }
        }
        for fix in fixes {
            let id = "truck:" + fix.plate
            let coordinate = CLLocationCoordinate2D(latitude: fix.point.lat, longitude: fix.point.lon)
            if let old = existing[id] {
                if old.coordinate.latitude == coordinate.latitude && old.coordinate.longitude == coordinate.longitude { continue }
                map.removeAnnotation(old)
            }
            pins.append(Pin(id: id, coordinate: coordinate, title: fix.plate))
        }
        map.addAnnotations(pins)
        coordinator.centerIfNeeded(map)
        for case let pin as Pin in map.selectedAnnotations where pin.id != selected {
            map.deselectAnnotation(pin, animated: false)
        }
        if let selected, let pin = existing[selected] ?? pins.first(where: { $0.id == selected }),
           !map.selectedAnnotations.contains(where: { $0 === pin }) {
            map.selectAnnotation(pin, animated: true)
        }
    }

    final class Pin: NSObject, MKAnnotation {
        let id: String
        let coordinate: CLLocationCoordinate2D
        let title: String?

        init(id: String, coordinate: CLLocationCoordinate2D, title: String) {
            self.id = id
            self.coordinate = coordinate
            self.title = title
        }
    }

    final class Coordinator: NSObject, MKMapViewDelegate {
        var parent: PickupMap
        private var centered = false
        init(_ parent: PickupMap) { self.parent = parent }

        @objc func pickPoint(_ tap: UITapGestureRecognizer) {
            guard let onPick = parent.onPick, let map = tap.view as? MKMapView else { return }
            let point = map.convert(tap.location(in: map), toCoordinateFrom: map)
            onPick(Coordinates(lat: point.latitude, lon: point.longitude))
        }

        func centerIfNeeded(_ map: MKMapView) {
            guard !centered, let point = parent.initialCenter ?? parent.path?.segments.first?.first else { return }
            centered = true
            let center = CLLocationCoordinate2D(latitude: point.lat, longitude: point.lon)
            map.setRegion(MKCoordinateRegion(center: center,
                span: MKCoordinateSpan(latitudeDelta: 0.04, longitudeDelta: 0.04)), animated: false)
        }

        func mapView(_ mapView: MKMapView, viewFor annotation: MKAnnotation) -> MKAnnotationView? {
            guard let pin = annotation as? Pin else { return nil }
            let view = mapView.dequeueReusableAnnotationView(withIdentifier: "pickup", for: annotation) as! MKMarkerAnnotationView
            let truck = pin.id.hasPrefix("truck:")
            view.clusteringIdentifier = truck || pin.id == "origin:" ? nil : "collection"
            view.markerTintColor = pin.id == "origin:" ? .systemBlue : truck ? .systemOrange : .systemGreen
            view.glyphImage = UIImage(systemName: pin.id == "origin:" ? "location.fill" : truck ? "truck.box" : "mappin")
            view.canShowCallout = true
            return view
        }

        func mapView(_ mapView: MKMapView, didSelect annotation: MKAnnotation) {
            if let pin = annotation as? Pin, pin.id.hasPrefix("truck:"),
               let fix = parent.fixes.first(where: { "truck:" + $0.plate == pin.id }) {
                parent.onTruck?(fix)
            }
            if let pin = annotation as? Pin, !pin.id.hasPrefix("truck:"), pin.id != "origin:", pin.id != parent.selected {
                parent.onSelect(pin.id)
            }
            if let cluster = annotation as? MKClusterAnnotation {
                mapView.showAnnotations(cluster.memberAnnotations, animated: true)
            }
        }

        func mapView(_ mapView: MKMapView, rendererFor overlay: MKOverlay) -> MKOverlayRenderer {
            guard let line = overlay as? MKPolyline else { return MKOverlayRenderer(overlay: overlay) }
            let renderer = MKPolylineRenderer(polyline: line)
            renderer.strokeColor = .systemGreen
            renderer.lineWidth = 3
            if parent.path?.official != true { renderer.lineDashPattern = [6, 5] }
            return renderer
        }

        func mapView(_ mapView: MKMapView, regionDidChangeAnimated animated: Bool) {
            let box = mapView.region
            let lat = box.span.latitudeDelta / 2
            let lon = box.span.longitudeDelta / 2
            let visible = Bounds(south: box.center.latitude - lat, west: box.center.longitude - lon,
                                 north: box.center.latitude + lat, east: box.center.longitude + lon)
            DispatchQueue.main.async { self.parent.onBounds(visible) }
        }

        func mapViewDidFinishRenderingMap(_ mapView: MKMapView, fullyRendered: Bool) {
            DispatchQueue.main.async { self.parent.onTilesUnavailable(!fullyRendered) }
        }
    }
}
