import { areaName, esc, icon, state, t } from "./common.js";

export function showLocationPicker(container, {
  areas, districtsFor, locate, initialArea = "", initialDistrict = "", onSelect, onCancel, onChoosePoint,
}) {
  container.innerHTML = `<form class="location-picker" id="location-form" aria-labelledby="location-title">
    <h1 id="location-title" tabindex="-1">${t("選擇所在地", "Choose your location")}</h1>
    <button id="location-locate" type="button">${icon("locate")} ${t("使用目前位置", "Use my location")}</button>
    ${onChoosePoint ? `<button id="location-home-point" type="button">${icon("pin")} ${t("搜尋或在地圖上設定住家位置", "Search or pin your home location")}</button>` : ""}
    <p id="location-status" role="status" aria-atomic="true"></p>
    <div class="location-fields">
      <label for="location-area">${t("縣市", "City or county")}
        <select id="location-area" required><option value="">${t("選擇縣市", "Select a city or county")}</option>
        ${areas.map(area => `<option value="${esc(area.id)}">${esc(areaName(area))}</option>`).join("")}</select></label>
      <label for="location-district">${t("鄉鎮市區（選填）", "District or township (optional)")}
        <select id="location-district"></select></label>
    </div>
    <div class="location-actions">
      <button id="location-confirm" class="primary" type="submit">${t("儲存地點", "Save location")} ${icon("arrow")}</button>
      ${onCancel ? `<button id="location-cancel" type="button">${t("取消", "Cancel")}</button>` : ""}
    </div></form>`;

  const form = container.querySelector("form");
  const areaInput = form.querySelector("#location-area");
  const districtInput = form.querySelector("#location-district");
  const geoButton = form.querySelector("#location-locate");
  const confirm = form.querySelector("#location-confirm");
  const status = form.querySelector("#location-status");
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  let revision = 0, lastFix;

  function updateDistricts(selected = "") {
    const names = areaInput.value ? districtsFor(areaInput.value) : {};
    const all = new Option(t("全部地區", "All districts"), "");
    const labels = Object.entries(names).map(([name, english]) => {
      const label = state.lang === "en" && english && english !== name ? english + " · " + name : name;
      return new Option(label, name);
    }).sort((a, b) => a.text.localeCompare(b.text, state.lang));
    districtInput.replaceChildren(all, ...labels);
    districtInput.value = Object.hasOwn(names, selected) ? selected : "";
    districtInput.disabled = !labels.length;
    confirm.disabled = !areaInput.value;
  }

  areaInput.value = initialArea;
  updateDistricts(initialDistrict);

  function clearLookup() {
    revision++;
    lastFix = undefined;
    geoButton.disabled = false;
    status.textContent = "";
  }
  areaInput.addEventListener("change", () => {
    clearLookup();
    updateDistricts(initialArea ? "" : initialDistrict);
  }, options);
  districtInput.addEventListener("change", clearLookup, options);

  geoButton.addEventListener("click", async () => {
    const request = ++revision;
    lastFix = undefined;
    if (!navigator.geolocation) {
      status.textContent = t("無法使用定位，請選擇縣市。", "Location is unavailable. Choose a city or county.");
      return;
    }
    geoButton.disabled = true;
    status.textContent = t("定位中…", "Finding your location…");
    try {
      const { coords } = await new Promise((resolve, reject) =>
        navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 12000, maximumAge: 60000 }));
      if (request !== revision) return;
      const result = await locate(coords.latitude, coords.longitude, coords.accuracy);
      if (request !== revision) return;
      if (!result || !areas.some(area => area.id === result.area)) {
        status.textContent = t("無法確認所在縣市，請手動選擇。", "Couldn’t identify a city or county here. Choose one below.");
        return;
      }
      lastFix = {lat: coords.latitude, lon: coords.longitude, accuracy: coords.accuracy};
      areaInput.value = result.area;
      updateDistricts(result.district);
      const place = [areaInput.selectedOptions[0].text, districtInput.value && districtInput.selectedOptions[0].text]
        .filter(Boolean).join(t(" ", ", "));
      status.textContent = t(`定位結果：${place}。請確認。`, `Found ${place}. Confirm below.`);
    } catch (error) {
      if (request !== revision) return;
      status.textContent = error?.code === 1
        ? t("未取得定位權限，請手動選擇縣市。", "Location access was denied. Choose a city or county.")
        : t("定位失敗，請重試或手動選擇。", "Couldn’t get your location. Try again or choose it below.");
    } finally {
      if (request === revision) geoButton.disabled = false;
    }
  }, options);

  if (onChoosePoint) form.querySelector("#location-home-point").addEventListener("click", () => {
    onChoosePoint({ area: areaInput.value, district: districtInput.value, point: lastFix });
  }, options);

  form.addEventListener("submit", event => {
    event.preventDefault();
    if (!areaInput.value) return;
    clearLookup();
    onSelect({ area: areaInput.value, district: districtInput.value });
  }, options);
  if (onCancel) form.querySelector("#location-cancel").addEventListener("click", () => {
    clearLookup();
    onCancel();
  }, options);
  return () => {
    revision++;
    listeners.abort();
  };
}
