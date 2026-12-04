import { areaName, esc, route, state, t, today } from "./common.js";
import { loadPlaceSnapshot, pickupUrl, readSavedStops, setStopSaved } from "./stop-schedules.js";

export function renderSavedStops(container, areas) {
  container.innerHTML = `<div class="page-title"><a href="${esc(route("home", {district: state.district}))}">${t("返回首頁", "Back to home")}</a>
    <h1>${t("已收藏站點", "Saved stops")}</h1></div><div class="panel"><div data-list></div><p role="status"></p></div>`;
  const list = container.querySelector("[data-list]");
  const status = container.querySelector("[role=status]");
  let generation = 0;
  async function draw(focusIndex) {
    const request = ++generation;
    const groups = await Promise.all([...readSavedStops()].map(async ([areaId, ids]) => {
      const area = areas.find(area => area.id === areaId);
      const source = area?.schedule_source;
      const snapshot = source && await loadPlaceSnapshot(source).catch(() => null);
      const rows = new Map(snapshot?.records?.filter(row => ids.has(row.id)).map(row => [row.id, row]));
      const items = [...ids].map(id => {
        const row = rows.get(id);
        const name = row?.addr || id;
        const title = row ? `<a href="${esc(pickupUrl(areaId, row, today()))}">${esc(name)}</a>` : esc(name);
        return `<li><div><strong>${title}</strong><p>${esc([row?.district, row?.route, row?.time].filter(Boolean).join(" · "))}</p></div>
          <button data-area="${esc(areaId)}" data-remove="${esc(id)}" aria-label="${esc(t("取消收藏", "Remove saved stop") + " · " + name)}">${t("取消收藏", "Remove saved stop")}</button></li>`;
      });
      return `<section><h2>${esc(area ? areaName(area) : areaId)}</h2><ul>${items.join("")}</ul></section>`;
    }));
    if (request !== generation) return;
    list.innerHTML = groups.join("") || `<p>${t("目前沒有已收藏站點。", "No saved stops yet.")}</p>`;
    if (Number.isInteger(focusIndex)) {
      const buttons = list.querySelectorAll("button");
      (buttons[Math.min(focusIndex, buttons.length - 1)] || container.querySelector("a")).focus();
    }
  }
  function remove(event) {
    const button = event.target.closest("[data-remove]");
    if (!button) return;
    const {area, remove: id} = button.dataset;
    setStopSaved(area, id, false);
    status.textContent = readSavedStops().get(area)?.has(id)
      ? t("無法取消收藏，請再試一次。", "Could not remove this stop. Try again.")
      : t("已取消收藏。", "Saved stop removed.");
    void draw([...list.querySelectorAll("button")].indexOf(button));
  }
  list.addEventListener("click", remove);
  container.addEventListener("refresh", draw);
  void draw();
  return () => {
    generation++;
    list.removeEventListener("click", remove);
    container.removeEventListener("refresh", draw);
  };
}
