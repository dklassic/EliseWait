import { esc, local, t } from "./common.js";

function binDetails(row) {
  const permit = row.permit && t(`許可證號 ${row.permit}`, `Permit ${row.permit}`);
  const details = [permit, row.operator, row.phone].filter(Boolean).join(" · ");
  return `<strong>${esc(row.addr)}</strong>
    <p>${esc([row.district, row.village].filter(Boolean).join(" · "))}</p>
    ${details ? `<p>${esc(details)}</p>` : ""}
    ${row.note ? `<p>${esc(local(row.note))}</p>` : ""}`;
}

export function clothingBinListRow(row, meters, directions, hasMap) {
  const mapped = Number.isFinite(row.lat) && Number.isFinite(row.lon);
  const distance = meters === null ? "" : meters >= 1000 ? (meters / 1000).toFixed(1) + " km" : meters + " m";
  const status = distance ? t(`直線距離 ${distance}`, `${distance} straight-line distance`)
    : mapped ? "" : t("位置待確認，僅提供地址", "Address only · map location unverified");
  const actions = mapped ? `<div class="actions">${hasMap ? `<button data-map-bin="${esc(row.id)}">${t("在地圖上顯示", "Show on map")}</button>` : ""}${directions(row)}</div>` : "";
  return `<article class="place-row" data-bin-id="${esc(row.id)}"><div>${binDetails(row)}${status ? `<p>${status}</p>` : ""}</div>${actions}</article>`;
}

export function clothingBinMarkers(map, directions) {
  const group = L.featureGroup().addTo(map);
  const markers = new Map();
  function update(rows) {
    const visible = new Set();
    for (const row of rows) {
      if (!Number.isFinite(row.lat) || !Number.isFinite(row.lon)) continue;
      visible.add(row.id);
      if (markers.has(row.id)) continue;
      const marker = L.circleMarker([row.lat, row.lon], {
        radius: 6, color: "#fff", weight: 2, fillColor: "#1a6349", fillOpacity: 1, bubblingMouseEvents: false,
      }).bindPopup(() => {
        const content = document.createElement("div");
        content.innerHTML = `${binDetails(row)}${directions(row)}`;
        return content;
      }).addTo(group);
      markers.set(row.id, marker);
    }
    for (const [id, marker] of markers) {
      if (visible.has(id)) continue;
      group.removeLayer(marker);
      markers.delete(id);
    }
  }
  function open(id) {
    const marker = markers.get(id);
    if (!marker) return;
    map.setView(marker.getLatLng(), Math.max(16, map.getZoom()), {animate: false});
    marker.openPopup();
  }
  function fit() {
    const bounds = group.getBounds();
    if (bounds.isValid()) map.fitBounds(bounds, {padding: [24, 24], maxZoom: 16, animate: false});
  }
  function selected() {
    for (const [id, marker] of markers) if (marker.isPopupOpen()) return id;
  }
  return {update, open, fit, selected, restore: id => markers.get(id)?.openPopup()};
}
