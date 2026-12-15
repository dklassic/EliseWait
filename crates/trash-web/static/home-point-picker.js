import { esc, icon, t } from "./common.js";

// Accept coordinates copied from a map, including full-width digits and commas.
function readPoint(value) {
  const pieces = value.normalize("NFKC").trim().split(/\s*,\s*|\s+/);
  if (pieces.length !== 2 || !pieces.every(part => /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(part))) return null;
  const [lat, lon] = pieces.map(Number);
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? {lat, lon} : null;
}

export function showHomePointPicker(container, {
  initialPoint, initialText, initialQuery = "", initialBounds,
  locate, searchAddress, onSave, onCancel, onRemove,
}) {
  container.innerHTML = `<section class="home-point-picker" aria-labelledby="home-point-title">
    <h2 id="home-point-title" tabindex="-1">${t("住家位置", "Home location")}</h2>
    <form id="home-point-search-form" role="search">
      <label for="home-point-address">${t("地址、地標或收運站點", "Address, landmark, or collection stop")}</label>
      <div class="home-point-controls">
        <input type="search" id="home-point-address" enterkeyhint="search" autocomplete="off" aria-controls="home-point-results" required>
        <button type="submit" id="home-point-search">${icon("search")} ${t("搜尋", "Search")}</button></div>
      <p class="home-point-hint">${t("搜尋時會將關鍵字傳送至 Photon。", "Search sends your text to Photon.")} <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a></p>
      <ul id="home-point-results"></ul>
    </form>
    <p id="home-point-status" role="status" aria-atomic="true" tabindex="-1"></p>
    <form id="home-point-form" aria-labelledby="home-point-title" novalidate>
    <button id="home-point-gps" type="button">${icon("locate")} ${t("使用目前位置", "Use my location")}</button>
    <details id="home-point-manual">
      <summary>${t("手動輸入座標", "Enter coordinates manually")}</summary>
      <label for="home-point-input">${t("緯度，經度", "Latitude, longitude")}</label>
      <input id="home-point-input" type="text" aria-describedby="home-point-status" placeholder="25.03396, 121.56447" autocomplete="off" spellcheck="false" required>
    </details>
    <div class="home-point-canvas">
    <p class="home-point-hint" id="home-point-map-hint">${t("點選住家位置，或拖曳地圖或圖釘微調。", "Tap your home or drag the map or pin to adjust.")}</p>
    <div id="home-point-map" aria-label="${t("住家位置地圖", "Home location map")}"></div>
    </div>
    <div id="home-point-unavailable" hidden>
      <p role="status">${t("無法顯示地圖。仍可使用目前位置、搜尋已下載的站點或輸入座標。", "Map unavailable. Use your location, search downloaded stops or enter coordinates.")}</p>
      <button id="home-point-retry" type="button">${t("重試載入地圖", "Retry map")}</button>
    </div>
    <p class="home-point-storage">${t("住家座標儲存在此裝置。", "Home coordinates are saved on this device.")}</p>
    <div class="home-point-actions">
      <button type="submit" id="home-point-save" class="primary">${t("儲存住家", "Save home")}</button>
      ${onCancel ? `<button type="button" id="home-point-cancel">${t("取消", "Cancel")}</button>` : ""}
      ${onRemove ? `<button type="button" id="home-point-remove">${t("移除住家位置", "Remove home location")}</button>` : ""}
    </div></form></section>`;

  const find = id => container.querySelector("#home-point-" + id);
  const form = find("form"), input = find("input"), gps = find("gps"), save = find("save");
  const status = find("status"), search = find("search"), address = find("address"), results = find("results");
  const manual = find("manual"), mapPanel = find("map"), unavailable = find("unavailable");
  const listeners = new AbortController();
  const options = {signal: listeners.signal};
  let version = 0, map, marker, radius, searchRequest, tiles;
  function edit() {
    version++;
    searchRequest?.abort();
    searchRequest = undefined;
    results.replaceChildren();
    input.removeAttribute("aria-invalid");
    gps.disabled = false;
    save.disabled = false;
    search.disabled = false;
    status.textContent = "";
  }
  function pin(point) {
    if (!map) return;
    const coords = [point.lat, point.lon];
    if (marker) {
      marker.setLatLng(coords);
      radius.setLatLng(coords);
      return;
    }
    const label = t("住家位置", "Home location");
    radius = L.circle(coords, {radius: 50, interactive: false, color: "#155d44", weight: 1, fillOpacity: 0.09}).addTo(map);
    marker = L.marker(coords, {draggable: true, title: label, alt: label,
      icon: L.divIcon({className: "home-point-marker", html: icon("pin"), iconSize: [32, 36], iconAnchor: [16, 33]})}).addTo(map);
    marker.on("dragstart", edit);
    marker.on("drag", () => radius.setLatLng(marker.getLatLng()));
    marker.on("dragend", () => {
      const {lat, lng} = marker.getLatLng();
      selectPoint({lat, lon: lng}, map.getZoom());
    });
  }
  function clearPin() {
    if (!marker) return;
    marker.remove();
    radius.remove();
    marker = radius = undefined;
  }
  function selectPoint(point, zoom, coordinateText) {
    edit();
    address.value = "";
    input.value = coordinateText ?? point.lat.toFixed(7) + ", " + point.lon.toFixed(7);
    pin(point);
    if (map && zoom !== undefined) map.setView([point.lat, point.lon], zoom, {animate: false});
    const metres = Math.ceil(point.accuracy);
    if (metres > 50) status.textContent = t(`定位誤差約 ${metres} 公尺，請確認圖釘位置。`, `Accuracy about ${metres} m. Check the pin.`);
  }
  const draftPoint = typeof initialText === "string" ? readPoint(initialText) : initialPoint;
  function showMap(visible) {
    mapPanel.hidden = find("map-hint").hidden = !visible;
    unavailable.hidden = visible;
    find("retry").hidden = !globalThis.L || !navigator.onLine;
  }
  function retryMap() {
    if (!map || !navigator.onLine) return;
    showMap(true);
    map.invalidateSize({pan: false});
    const point = readPoint(input.value);
    if (point) map.setView([point.lat, point.lon], 17, {animate: false});
    if (map.hasLayer(tiles)) tiles.redraw();
    else tiles.addTo(map);
  }
  if (globalThis.L) {
    map = L.map(mapPanel, {scrollWheelZoom: false, inertia: false, maxZoom: 19, zoomControl: false}).setView([23.7, 120.96], 7);
    L.control.zoom({zoomInTitle: t("放大", "Zoom in"), zoomOutTitle: t("縮小", "Zoom out")}).addTo(map);
    tiles = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {maxZoom: 19,
      attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>'});
    tiles.on("load", () => {
      if (!mapPanel.querySelector(".leaflet-tile-loaded")) showMap(false);
    });
    if (navigator.onLine) tiles.addTo(map);
    else showMap(false);
    window.addEventListener("offline", () => showMap(false), options);
    window.addEventListener("online", retryMap, options);
    find("retry").addEventListener("click", retryMap, options);
    map.on("click", ({latlng}) => selectPoint({lat: latlng.lat, lon: latlng.lng}, Math.max(map.getZoom(), 16)));
    map.on("dragstart", edit);
    map.on("drag", () => {
      const {lat, lng} = map.getCenter();
      pin({lat, lon: lng});
    });
    map.on("dragend", () => {
      const {lat, lng} = map.getCenter();
      selectPoint({lat, lon: lng});
    });
  } else {
    showMap(false);
  }
  if (draftPoint) selectPoint(draftPoint, 17, draftPoint.lat + ", " + draftPoint.lon);
  if (typeof initialText === "string") input.value = initialText;
  address.value = initialQuery;
  save.disabled = !!initialQuery.trim() && !draftPoint;
  if (initialText && !draftPoint) manual.open = true;
  let areaBounds;
  const initialVersion = version;
  initialBounds.then(bounds => {
    areaBounds = bounds;
    if (map && bounds && !draftPoint && version === initialVersion)
      map.fitBounds(bounds, {padding: [12, 12], maxZoom: 15, animate: false});
  });

  input.addEventListener("input", () => {
    edit();
    address.value = "";
    if (!readPoint(input.value)) clearPin();
  }, options);
  input.addEventListener("change", () => {
    const point = readPoint(input.value);
    if (point) selectPoint(point, 17, input.value);
  }, options);
  gps.addEventListener("click", async () => {
    edit();
    const started = version;
    gps.disabled = true;
    save.disabled = true;
    status.textContent = t("定位中…", "Finding your location…");
    try {
      if (!navigator.geolocation) throw Error("No geolocation");
      const {coords} = await new Promise((resolve, reject) => navigator.geolocation.getCurrentPosition(resolve, reject,
        {enableHighAccuracy: true, timeout: 15000, maximumAge: 0}));
      if (version !== started) return;
      selectPoint({lat: coords.latitude, lon: coords.longitude, accuracy: coords.accuracy}, 17);
      if (mapPanel.hidden) manual.open = true;
      if (!status.textContent) status.textContent = t("已定位，請確認後儲存。", "Location found. Check it before saving.");
    } catch (error) {
      if (started !== version) return;
      gps.disabled = false;
      save.disabled = !!address.value.trim() && !readPoint(input.value);
      status.textContent = error?.code === 1
        ? t("未取得定位權限。請搜尋地址或輸入座標。", "Location access was denied. Search an address or enter coordinates.")
        : t("無法取得位置。請搜尋地址或輸入座標。", "Location unavailable. Search an address or enter coordinates.");
    }
  }, options);

  let matches = [];
  address.addEventListener("input", () => {
    edit();
    // A new query is not a confirmed point. Never save the old pin under it.
    save.disabled = !!address.value.trim();
    input.value = "";
    clearPin();
  }, options);
  find("search-form").addEventListener("submit", async event => {
    event.preventDefault();
    edit();
    const query = address.value.trim();
    if (!query) { address.focus(); return; }
    const started = version;
    searchRequest = new AbortController();
    search.disabled = true;
    save.disabled = true;
    status.textContent = t("搜尋中…", "Searching…");
    try {
      const found = await searchAddress(query, areaBounds, searchRequest.signal);
      if (version !== started) return;
      matches = found.matches;
      results.innerHTML = matches.map((row, i) => `<li><button type="button" data-match="${i}">${esc(row.label)}${row.collectionStop
        ? ` <small>· ${t("收運站點", "Collection stop")}</small>` : ""}</button></li>`).join("");
      if (found.onlineUnavailable) {
        status.textContent = t("暫時無法連線搜尋。請從收運站點中選擇。", "Online search is unavailable. Choose a matching collection stop.");
      } else {
        status.textContent = matches.length ? t("請選擇符合的位置。", "Choose a matching location.")
          : t("查無相符地點。請試試街道名稱或附近地標。", "No locations found. Try a street name or nearby landmark.");
      }
      if (document.activeElement === address || document.activeElement === document.body)
        (results.querySelector("button") || address).focus();
    } catch {
      if (version === started)
        status.textContent = t("暫時無法連線搜尋。請重試，或手動輸入座標。", "Online search is unavailable. Try again or enter coordinates.");
    } finally {
      if (version === started) {
        searchRequest = undefined;
        search.disabled = false;
      }
    }
  }, options);
  results.addEventListener("click", event => {
    const button = event.target.closest("button[data-match]");
    if (!button) return;
    const match = matches[Number(button.dataset.match)];
    selectPoint(match, 18);
    address.value = match.label;
    status.textContent = t("請確認位置，再儲存住家位置。", "Check the location, then save it as your home.");
    status.focus();
  }, options);

  function invalidPoint(message) {
    manual.open = true;
    input.setAttribute("aria-invalid", "true");
    status.textContent = message;
    input.focus();
  }
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (save.disabled) return;
    edit();
    const point = readPoint(input.value);
    if (!point) {
      invalidPoint(t("請輸入緯度和經度，例如 25.03396, 121.56447。", "Enter latitude and longitude, for example 25.03396, 121.56447."));
      return;
    }
    const started = version;
    save.disabled = true;
    status.textContent = t("確認位置中…", "Checking location…");
    try {
      const place = await locate(point.lat, point.lon);
      if (started !== version) return;
      if (!place?.area) {
        invalidPoint(t("無法確認此點位於哪個縣市。請調整位置。", "Couldn’t confirm a Taiwan city or county here. Adjust the pin or coordinates."));
        return;
      }
      await onSave({...point, area: place.area, district: place.district || ""});
    } catch {
      if (version === started) status.textContent = t("無法確認位置，請重試。", "Couldn’t verify this location. Try again.");
    } finally {
      if (version === started) save.disabled = false;
    }
  }, options);
  if (onCancel) find("cancel").addEventListener("click", () => { edit(); onCancel(); }, options);
  if (onRemove) find("remove").addEventListener("click", () => { edit(); onRemove(); }, options);
  return () => {
    version++;
    searchRequest?.abort();
    listeners.abort();
    map?.remove();
  };
}
