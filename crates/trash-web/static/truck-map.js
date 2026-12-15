import { esc, icon, t } from "./common.js";
import { houseReferenceNote } from "./stop-schedules.js";

export function createPickupMap(element) {
  const map = L.map(element, {scrollWheelZoom: false, preferCanvas: true});
  if (navigator.onLine) L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
  }).addTo(map);
  return map;
}

export function markPickupJunction(map, point, label) {
  const center = [point.lat, point.lon];
  map.getContainer().hidden = false;
  map.invalidateSize();
  const marker = L.circleMarker(center, {radius:8, weight:3, color:"#68428c", fillColor:"#e5cdf8", fillOpacity:1})
    .addTo(map).bindTooltip(esc(label));
  map.setView(center, 17, {animate:false});
  return marker;
}

const size = { vehicle: 30, stop: 16 };
function markerIcon(kind) {
  return L.divIcon({
    className: "tracker-marker tracker-" + kind,
    iconSize: [size[kind], size[kind]],
    popupAnchor: [0, -size[kind] / 2],
    html: kind === "vehicle" ? icon("truck") : "",
  });
}
function clusterIcon(kind, cluster) {
  const count = cluster.getChildCount();
  const label =
    kind === "vehicle" ? t("輛垃圾車", "vehicles") : t("個站點", "stops");
  return L.divIcon({
    className: "tracker-cluster cluster-" + kind,
    iconSize: [40, 40],
    html: `<span data-cluster-kind="${kind}" data-count="${count}" aria-label="${count} ${label}" title="${count} ${label}">${count.toLocaleString()}</span>`,
  });
}
// Cache the Leaflet markers by source ID so a poll or timetable tick leaves an open popup in place.
function trackedLayer(map, kind, popup) {
  const markers = new Map();
  const group = L.markerClusterGroup({
    maxClusterRadius: kind === "vehicle" ? 36 : 48,
    showCoverageOnHover: false,
    animate: false,
    spiderfyOnMaxZoom: true,
    iconCreateFunction: (c) => clusterIcon(kind, c),
  }).addTo(map);
  const glyph = markerIcon(kind);
  function update(records) {
    const wanted = new Set();
    const add = [];
    for (const record of records) {
      if (!Number.isFinite(record.lat) || !Number.isFinite(record.lon))
        continue;
      wanted.add(record.id);
      const existing = markers.get(record.id);
      if (existing) {
        const old = existing.options.record;
        if (old !== record) {
          existing.options.record = record;
          if (old.lat !== record.lat || old.lon !== record.lon)
            existing.setLatLng([record.lat, record.lon]);
          if (existing.isPopupOpen()) existing.getPopup().update();
        }
        continue;
      }
      const marker = L.marker([record.lat, record.lon], {
        icon: glyph,
        record,
        title: kind === "vehicle" ? record.id : [record.addr, houseReferenceNote(record)].filter(Boolean).join(" · "),
        riseOnHover: true,
      });
      marker.on("add", () => {
        const el = marker.getElement();
        el.dataset[kind === "vehicle" ? "vehicleId" : "stopId"] = record.id;
        el.setAttribute("aria-label", marker.options.title);
      });
      marker.bindPopup(() => popup(marker.options.record, kind), {
        maxWidth: 285,
        minWidth: 180,
      });
      markers.set(record.id, marker);
      add.push(marker);
    }
    const remove = [];
    for (const [id, marker] of markers) {
      if (!wanted.has(id)) {
        remove.push(marker);
        markers.delete(id);
      }
    }
    if (remove.length) group.removeLayers(remove);
    if (add.length) group.addLayers(add);
  }
  function open(id) {
    const marker = markers.get(id);
    if (marker) group.zoomToShowLayer(marker, () => marker.openPopup());
  }
  // Several visits can share coordinates. Finish zooming before expanding
  // an overlapping cluster, since the zoom-end event collapses it again.
  function locate(id) {
    const marker = markers.get(id);
    if (!marker) return;
    map.setView(marker.getLatLng(), Math.max(16, map.getZoom()), {animate: false});
    if (!map.hasLayer(marker)) {
      map.setView(marker.getLatLng(), map.getMaxZoom(), {animate: false});
      const cluster = group.getVisibleParent(marker);
      if (cluster && cluster !== marker) cluster.spiderfy();
    }
    marker.openPopup();
  }
  function fit(maxZoom = 15) {
    const bounds = group.getBounds();
    if (bounds.isValid())
      map.fitBounds(bounds, { padding: [30, 30], maxZoom, animate: false });
  }
  function selected() {
    for (const [id, marker] of markers) if (marker.isPopupOpen()) return id;
  }
  return { update, open, locate, fit, selected };
}

export { trackedLayer };
