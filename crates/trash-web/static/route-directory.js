import {ministryVisitUrl} from "./ministry-stop.js";
import {esc, t} from "./common.js";
import {districtNames} from "./collection-days.js";
import {loadPlaceSnapshot, pickupUrl, timetableQualifier} from "./stop-schedules.js";

const methods = {
  "沿線清運(不落地)": "Curbside collection",
  "定點清運": "Fixed-stop collection",
  "沿線清運(未實施垃圾不落地)": "Along-route collection",
  "單一定點清運": "Single collection site",
};
const fold = text => text.normalize("NFKC").replaceAll("台", "臺").toLowerCase().trim();
const pageSize = 25;
function cardList(cards, diagram, district, context) {
  return cards.map(([sequence, address, , id]) => {
    const href = ministryVisitUrl(context.area.id, diagram, id, context.date, context.stream, context.days.join(","), district);
    return `<li value="${sequence}"><a data-ministry-visit="${id}" data-diagram="${diagram}" data-district="${esc(district)}" href="${esc(href)}">${esc(address)}</a></li>`;
  }).join("");
}

async function openLocalVisits(details, sources, context) {
  const body = details.querySelector("div");
  if (!details.open) return;
  if (body.dataset.selection && body.dataset.selection !== JSON.stringify([context.date, context.stream, context.days])) {
    body.replaceChildren();
    delete body.dataset.selection;
  }
  if (body.hasChildNodes()) return;
  body.textContent = t("正在載入站點…", "Loading stops…");
  try {
    const schedule = await loadPlaceSnapshot(context.area.schedule_source);
    const visits = schedule.records.filter(row => row.time_basis !== "superseded" && sources.includes(row.source_url))
      .sort((a, b) => a.sequence - b.sequence);
    const {date, stream, days} = context;
    body.dataset.selection = JSON.stringify([date, stream, days]);
    body.innerHTML = `<p class="meta">${esc(date)}</p><ol>${visits.map(visit =>
      `<li><a href="${esc(pickupUrl(context.area.id, visit, date, stream, days.join(",")))}">${esc(visit.end_time ? visit.time + "–" + visit.end_time : visit.time)} · ${esc(visit.addr)}</a> ${esc(timetableQualifier(visit))}</li>`
    ).join("")}</ol>`;
  } catch {
    body.innerHTML = `<button type="button">${t("重新載入站點", "Retry loading stops")}</button>`;
    body.querySelector("button").onclick = () => { body.replaceChildren(); void openLocalVisits(details, sources, context); };
  }
}

function showRoutes(container, rows, names, context) {
  const currentDistrict = context.district;
  const groups = [...new Set(rows.map(row => row[0]))].sort((a, b) => a.localeCompare(b, "zh-TW"));
  const translated = new Map(Object.entries(names).map(([zh, en]) => [fold(zh), en]));
  const label = group => t(group, translated.get(fold(group)) ||
    (group === context.area.name_zh + "環保局" ? context.area.name_en + " Environmental Protection Bureau" : group));
  // Two city bureaus publish a city-level index with no district assignments.
  const cityIndex = groups.length === 1 && groups[0].endsWith("環保局");
  const selected = groups.find(group => fold(group) === fold(currentDistrict)) || currentDistrict;
  if (selected && !cityIndex && !groups.includes(selected)) groups.push(selected);
  const options = groups.map(group => `<option value="${esc(group)}"${group === selected ? " selected" : ""}>${esc(label(group))}</option>`);
  container.innerHTML = `<div class="filters">
    ${cityIndex ? "" : `<label>${t("行政區", "District")}<select data-directory-district><option value="">${t("全部行政區", "All districts")}</option>${options.join("")}</select></label>`}
    <label>${t("搜尋路線、編號、鄉鎮市區或已收錄的站名", "Search by route, code, district or indexed stop")}<input type="search" data-directory-query></label></div>
    <p class="meta" data-directory-count role="status"></p><ul data-directory-list></ul>
    <button type="button" data-directory-more hidden>${t("顯示更多路線", "Show more routes")}</button>`;
  const district = container.querySelector("select"), query = container.querySelector("input");
  const count = container.querySelector("[data-directory-count]"), list = container.querySelector("ul");
  const more = container.querySelector("button");
  let matches = [], displayed = 0;

  function showNext() {
    const page = matches.slice(displayed, displayed + pageSize);
    list.insertAdjacentHTML("beforeend", page.map(([group, method, code, name, id, sources, cards]) => {
      const href = "https://hwms.moenv.gov.tw/dispPageBox/trans.aspx?ddsPageID=LINEINFO&amp;dbid=" + encodeURIComponent(id);
      const local = sources ? `<details data-local-route="${esc(id)}"><summary>${t("在本站預覽站點", "Preview stops in this app")}</summary><div></div></details>` : "";
      const picker = "https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?ddsPageID=LINEPIC&amp;dbid=" + id;
      const terms = fold(query.value).split(/\s+/).filter(Boolean);
      const routeText = fold([group, label(group), method, code, name].join(" "));
      const stopTerms = terms.filter(word => !routeText.includes(word));
      const selected = stopTerms.length && cards ? cards.filter(card => stopTerms.every(word => fold(card[1]).includes(word))) : cards;
      const stopLinks = cards?.length ? `<details data-ministry-cards ${stopTerms.length ? "open" : ""}><summary>${t("依站點查官方分類班表", "Official times by stop and material")}</summary><ol>${cardList(selected, id, group, context)}</ol></details>` :
        `<a href="${picker}">${t("在環境部路線圖選擇站點", "Choose a stop on the Ministry route diagram")} ↗</a>`;
      return `<li><a href="${href}">${esc(name || code)}</a> · ${esc([label(group), ...(name ? [code] : []), t(method, methods[method] || method)].join(" · "))}${local}<div>${stopLinks}</div></li>`;
    }).join(""));
    displayed += page.length;
    count.textContent = matches.length ? t(`已顯示 ${displayed} / ${matches.length} 筆官方路線`, `Showing ${displayed} of ${matches.length} official route entries`)
      : t("找不到相符的官方路線。", "No matching official routes.");
    more.hidden = displayed >= matches.length;
  }
  function filter() {
    const words = fold(query.value).split(/\s+/).filter(Boolean);
    matches = rows.filter(([group, method, code, name, , , cards]) => {
      if (district?.value && group !== district.value) return false;
      const text = fold([group, label(group), method, code, name].join(" "));
      const stopWords = words.filter(word => !text.includes(word));
      return !stopWords.length || cards?.some(card => stopWords.every(word => fold(card[1]).includes(word)));
    });
    displayed = 0;
    list.replaceChildren();
    showNext();
  }
  const localRoutes = new Map(rows.filter(row => row[5]).map(row => [row[4], row[5]]));
  context.refreshDirectoryVisits = () => {
    const current = JSON.stringify([context.date, context.stream, context.days]);
    for (const link of list.querySelectorAll("a[data-ministry-visit]")) {
      const {diagram, ministryVisit, district} = link.dataset;
      link.href = ministryVisitUrl(context.area.id, diagram, ministryVisit, context.date, context.stream, context.days.join(","), district);
    }
    for (const item of list.querySelectorAll("[data-local-route][open]")) {
      if (item.querySelector("div").dataset.selection !== current) {
        void openLocalVisits(item, localRoutes.get(item.dataset.localRoute), context);
      }
    }
  };
  list.addEventListener("toggle", event => {
    const id = event.target.dataset.localRoute;
    if (localRoutes.has(id)) void openLocalVisits(event.target, localRoutes.get(id), context);
  }, true);
  if (district) district.onchange = filter;
  query.oninput = filter;
  more.onclick = showNext;
  filter();
}

export function bindRouteDirectory(panel, context) {
  const {guide, area} = context;
  const details = panel.querySelector("[data-route-directory]");
  if (!details) return;
  const controls = details.querySelector("[data-directory-controls]");
  async function open() {
    if (!details.open || controls.hasChildNodes()) return;
    controls.textContent = t("正在載入官方路線…", "Loading official routes…");
    try {
      const rows = await loadPlaceSnapshot("ministry-routes-" + area.id);
      if (!details.isConnected) return;
      showRoutes(controls, rows, districtNames(guide.calendars[area.id], guide.daily_routes?.[area.id]), context);
    } catch {
      controls.innerHTML = `<p role="status">${t("無法載入路線目錄。", "The route directory could not be loaded.")}</p><button type="button">${t("重試", "Retry")}</button>`;
      controls.querySelector("button").onclick = () => { controls.replaceChildren(); void open(); };
    }
  }
  details.addEventListener("toggle", open);
}
