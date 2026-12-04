import { wasteText } from "./waste-types.js";
import {areaName, esc, state, t, url} from "./common.js";

let records = {};
export function setSourceRecords(value = {}) {
  records = value;
}

function timestamp(label, kind, date) {
  const value = date
    ? `<time datetime="${esc(date)}">${esc(date)}</time>`
    : t("未確認", "Unconfirmed");
  return `<span data-source-date="${kind}">${label} ${value}</span>`;
}

export function sourceTitle(address) {
  return records[address]?.title || t("官方班表", "Official timetable");
}

export function sourceDates(address) {
  const r = records[address];
  if (!r) return "";
  const publisherDate = r.date_basis === "catalog" ? t("來源目錄更新", "Publisher catalogue updated")
    : r.date_basis === "resource" ? t("來源檔案更新", "Publisher file updated")
    : t("來源更新", "Publisher updated");
  return `<span class="source-dates">${[
    timestamp(publisherDate, "publisher_updated", r.publisher_updated),
    timestamp(t("指南更新", "Guide updated"), "app_updated", r.app_updated),
    timestamp(t("指南查核", "Guide checked"), "app_checked", r.app_checked),
  ].join("")}</span>`;
}

export function showSourceDirectory(container, areas) {
  const localArea = areas.find(area => area.id === state.area);
  const topics = {
    rules: t("分類標準", "Sorting rules"), calendars: t("收運時程", "Collection schedules"),
    bulky: t("大型廢棄物", "Bulky waste"), dataset: t("資料集", "Datasets"),
    directory: t("地方服務", "Local services"),
  };
  container.innerHTML = `<h2>${t("資料來源與查核紀錄", "Sources and verification dates")}</h2>
    <details><summary>${t("日期說明", "About these dates")}</summary><p>${t("來源更新指機關修訂日。指南更新指本站採用或修改資料的日期，指南查核指最近核對日期。", "Publisher updated records a source revision. Guide updated records when we added or changed the information. Guide checked records our latest verification.")}</p></details>
    <div class="filters"><label>${t("查詢來源", "Find a source")} <input id="source-query" type="search" /></label>
    <label>${t("地區", "Area")} <select id="source-scope"><option value="area">${esc(areaName(localArea))} + ${t("全國", "national")}</option><option value="all">${t("全臺", "All Taiwan")}</option></select></label></div>
    <p id="source-count" role="status"></p><ul class="source-records"></ul>`;
  const scope = container.querySelector("#source-scope");
  const query = container.querySelector("#source-query");
  const listing = container.querySelector("ul");
  const names = new Map(areas.map(area => [area.id, areaName(area)]));
  names.set("national", t("全國", "national"));
  function snapshotLink(entry, shared) {
    const area = areas.find(a => a.name_zh === entry.area);
    const label = shared && area ? areaName(area) : t("檢視匯入檔案", "View imported file");
    return `<small><a href="./data/snapshots/${encodeURIComponent(entry.snapshot)}">${esc(label)}</a> ·
      ${esc(entry.release_year)} · ${entry.count} ${t("筆", "records")} · <a href="${url(entry.license_url)}">${esc(entry.license)}</a> ·
      ${timestamp(t("本站匯入", "Snapshot imported"), "snapshot_imported", entry.snapshot_imported)}</small>`;
  }
  function draw() {
    const term = query.value.trim().toLocaleLowerCase();
    const results = Object.entries(records).filter(([address, r]) => {
      const local = r.areas.includes(state.area) || r.areas.includes("national");
      return (scope.value === "all" || local) &&
        [address, r.title, r.publisher, ...r.areas.map(a => names.get(a)), ...r.topics.map(k => topics[k])]
          .join(" ").toLocaleLowerCase().includes(term);
    }).sort((a, b) => Number(b[1].topics.includes("rules")) - Number(a[1].topics.includes("rules"))
      || a[1].title.localeCompare(b[1].title, state.lang));
    container.querySelector("#source-count").textContent = results.length + t(" 筆來源", " sources");
    listing.innerHTML = results.map(([address, r]) => `<li><a href="${url(address)}">${wasteText(r.title)}</a>
      <small>${wasteText([r.publisher || new URL(address).hostname, ...r.topics.map(k => topics[k])].join(" · "))}</small>
      ${sourceDates(address)}
      ${r.publisher_published || r.publisher_publication_month ? `<small>${timestamp(t("首次發布", "First published"), "publisher_published", r.publisher_published || r.publisher_publication_month)}</small>` : ""}
      ${r.license_url && !r.snapshot ? `<small>${r.layer ? esc(r.layer) + " · " : ""}<a href="${url(r.license_url)}">${esc(r.license)}</a></small>` : ""}
      ${r.snapshot ? snapshotLink(r, false) : ""}
      ${r.snapshots ? `<details><summary>${t("各地區匯入檔案", "Imported files by area")}</summary>${r.snapshots.map(entry => snapshotLink(entry, true)).join("")}</details>` : ""}
      ${r.publisher_date_checked && r.publisher_date_checked !== r.app_checked ? `<small>${timestamp(t("來源日期查核", "Publisher date checked"), "publisher_date_checked", r.publisher_date_checked)}</small>` : ""}</li>`).join("");
  }
  scope.onchange = draw;
  query.oninput = draw;
  draw();
}
