import {ministryVisitUrl, publishedTimeScope, repeatedNumberNotice} from "./ministry-stop.js";
import {esc, t} from "./common.js";
import {districtNames} from "./collection-days.js";
import {loadPlaceSnapshot, pickupUrl, timetableQualifier} from "./stop-schedules.js";

const methods = {
  "沿線清運(不落地)": "Curbside collection",
  "定點清運": "Fixed-stop collection",
  "沿線清運(未實施垃圾不落地)": "Along-route collection",
  "單一定點清運": "Single collection site",
};
const emptyReasons = {
  empty_publisher_record: ["環境部的這張路線圖未填列路線資料或站點。", "The Ministry diagram has no route details or stops filled in."],
  conflicting_route_name: ["目錄與路線圖所列班次名稱不一致，請比對官方班表。", "The directory and diagram give different run names. Check the official timetable."],
  no_published_stops: ["路線圖未列站點。", "The diagram lists no stops."],
  no_resident_stops: ["路線圖未列家戶收運站點。", "The diagram lists no household pickup stops."],
  restricted_service: ["此路線為特定對象收運。", "This route serves a restricted group."],
  ambiguous_stop_identity: ["站點資料有歧義，請查看環境部原始路線圖。", "Stop references are ambiguous. Check the original Ministry diagram."],
};
const fold = text => text.normalize("NFKC").replaceAll("台", "臺").toLowerCase().trim();
const pageSize = 25;
function cardList(cards, diagram, district, context, repeated) {
  return cards.map(([sequence, address, time, id, info]) => {
    const href = ministryVisitUrl(context.area.id, diagram, id, context.date, context.stream, context.days.join(","), district);
    const qualifier = [publishedTimeScope(info), info?.service_year].filter(Boolean).join(" · ");
    const clock = time && !info?.prefer_local && !info?.variants?.length ? ` <time>${esc(time)}</time>${qualifier ? " · " + esc(qualifier) : ""}` : "";
    const number = repeated ? `<span>${t(`站號 ${sequence}`, `Stop ${sequence}`)} · </span>` : "";
    return `<li${repeated ? "" : ` value="${sequence}"`}>${number}<a data-ministry-visit="${id}" data-diagram="${diagram}" data-district="${esc(district)}" href="${esc(href)}">${esc(address)}</a>${clock}</li>`;
  }).join("");
}

function stopList(repeated = false) {
  const list = repeated ? "<ul data-stop-list></ul>" : "<ol data-stop-list></ol>";
  return `${list}<span class="meta" data-stop-count role="status"></span>
    <button type="button" data-more-stops hidden>${t("顯示更多站點", "Show more stops")}</button>`;
}
function appendStops(scope, rows, renderPage, focusNew = false) {
  const list = scope.querySelector("[data-stop-list]"), start = list.children.length;
  list.insertAdjacentHTML("beforeend", renderPage(rows.slice(start, start + pageSize)));
  const count = list.children.length;
  scope.querySelector("[data-stop-count]").textContent = rows.length <= pageSize ? "" :
    t(`已顯示 ${count} / ${rows.length} 個站點`, `Showing ${count} of ${rows.length} stops`);
  scope.querySelector("[data-more-stops]").hidden = count >= rows.length;
  if (focusNew) list.children[start]?.querySelector("a")?.focus();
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
    body.innerHTML = `<p class="meta">${esc(date)}</p>${stopList()}`;
    const renderPage = page => page.map(visit =>
      `<li${Number.isInteger(visit.sequence) ? ` value="${visit.sequence}"` : ""}><a href="${esc(pickupUrl(context.area.id, visit, date, stream, days.join(",")))}">${esc(visit.end_time ? visit.time + "–" + visit.end_time : visit.time)} · ${esc(visit.addr)}</a> ${esc(timetableQualifier(visit))}</li>`
    ).join("");
    appendStops(body, visits, renderPage);
    body.querySelector("[data-more-stops]").onclick = () => appendStops(body, visits, renderPage, true);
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
    <label>${t("搜尋站名、地址、路線、編號或行政區", "Search by stop address, route, code or district")}<input type="search" data-directory-query></label></div>
    <p class="meta">${t("時間取自官方路線圖或路線班表。請開啟站點確認各類垃圾的收運日。", "Times come from the official route diagram or timetable. Open a stop to check material-specific collection days.")}</p>
    <p class="meta" data-directory-count role="status"></p><ul data-directory-list></ul>
    <button type="button" data-directory-more hidden>${t("顯示更多路線", "Show more routes")}</button>`;
  const district = container.querySelector("select"), query = container.querySelector("input");
  const count = container.querySelector("[data-directory-count]"), list = container.querySelector("ul");
  const more = container.querySelector("button");
  const cityName = fold(context.area.name_zh);
  const indexed = rows.map(row => ({
    row, districtName: fold(row[0]),
    routeText: fold([row[0], label(row[0]), row[1], methods[row[1]] || "", row[2], row[3]].join(" ")),
    addresses: row[6]?.map(card => fold(card[1])),
  }));
  const cardMatches = new Map();
  let matches = [], displayed = 0;

  function showStops(details, focusNew = false) {
    const {id, district} = details.dataset;
    appendStops(details, cardMatches.get(id), page => cardList(page, id, district, context, details.hasAttribute("data-repeated")), focusNew);
  }
  function showNext(focusNew = false) {
    const page = matches.slice(displayed, displayed + pageSize);
    list.insertAdjacentHTML("beforeend", page.map(({row, stopQuery}) => {
      const [group, method, code, name, id, sources, , , reason] = row;
      const href = "https://hwms.moenv.gov.tw/dispPageBox/trans.aspx?ddsPageID=LINEINFO&amp;dbid=" + encodeURIComponent(id);
      const local = sources ? `<details data-local-route="${esc(id)}"><summary>${t("在本站預覽站點", "Preview stops in this app")}</summary><div></div></details>` : "";
      const picker = "https://hwms.moenv.gov.tw/dispPageBox/route/routeCP.aspx?ddsPageID=LINEPIC&amp;dbid=" + id;
      const cards = cardMatches.get(id);
      const stopLinks = cards?.length ? `<details data-ministry-cards ${row[10] ? "data-repeated" : ""} data-id="${id}" data-district="${esc(group)}" ${stopQuery ? "open" : ""}>
        <summary>${stopQuery ? t(`相符站點（${cards.length}）`, `Matching stops (${cards.length})`) :
          row[9] ? t(`班表站點（${cards.length}）`, `Timetable stops (${cards.length})`) : t(`路線圖站點（${cards.length}）`, `Stops on the route diagram (${cards.length})`)}</summary>
        ${row[10] ? `<p class="meta" data-repeated-numbers>${esc(repeatedNumberNotice(row[10]))}</p>` : ""}${stopList(!!row[10])}</details>` :
        Object.hasOwn(emptyReasons, reason) ? `<span data-diagram-status>${t(...emptyReasons[reason])}</span> <a href="${picker}">${t("環境部路線圖", "Ministry route diagram")} ↗</a>` :
        `<a href="${picker}">${t("在環境部路線圖選擇站點", "Choose a stop on the Ministry route diagram")} ↗</a>`;
      return `<li><a href="${href}">${esc(name || code)}</a> · ${esc([label(group), ...(name ? [code] : []), t(method, methods[method] || method)].join(" · "))}${local}<div>${stopLinks}</div></li>`;
    }).join(""));
    const firstNew = list.children[displayed];
    displayed += page.length;
    count.textContent = matches.length ? t(`已顯示 ${displayed} / ${matches.length} 筆官方路線`, `Showing ${displayed} of ${matches.length} official route entries`)
      : t("找不到相符的官方路線。", "No matching official routes.");
    more.hidden = displayed >= matches.length;
    if (focusNew) firstNew?.querySelector("a")?.focus();
  }
  function filter() {
    const words = fold(query.value).split(/\s+/).filter(Boolean);
    matches = [];
    cardMatches.clear();
    for (const {row, districtName, routeText, addresses} of indexed) {
      if (district?.value && row[0] !== district.value) continue;
      // A pasted Taiwan address may put the city and district directly before the street.
      const stopWords = words.map(word => {
        const local = word.startsWith(cityName) ? word.slice(cityName.length) : word;
        return local.startsWith(districtName) ? local.slice(districtName.length) : local;
      }).filter(word => word && !routeText.includes(word));
      const cards = stopWords.length ? row[6]?.filter((_, i) => stopWords.every(word => addresses[i].includes(word))) : row[6];
      if (stopWords.length && !cards?.length) continue;
      if (cards?.length) cardMatches.set(row[4], cards);
      matches.push({row, stopQuery: stopWords.length > 0});
    }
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
    const details = event.target;
    if (details.open && details.hasAttribute("data-ministry-cards") && !details.querySelector("[data-stop-list]").children.length) showStops(details);
    const id = details.dataset.localRoute;
    if (localRoutes.has(id)) void openLocalVisits(event.target, localRoutes.get(id), context);
  }, true);
  list.addEventListener("click", event => {
    const group = event.target.closest("[data-ministry-cards]");
    if (group && event.target.matches("[data-more-stops]")) showStops(group, true);
  });
  if (district) district.onchange = filter;
  query.oninput = filter;
  more.onclick = () => showNext(true);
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
