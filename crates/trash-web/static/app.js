import { indexObjects, formMaterials, materialFilter } from "./item-objects.js";
import { wasteText, wasteLabel } from "./waste-types.js";
import init, { Dictionary, resolve_rules } from "./pkg/trash_web.js";
import {
  $,
  zh,
  state,
  t,
  local,
  areaName,
  streams,
  esc,
  url,
  readRoute,
  route,
  readLocal,
  saveLocal,
  icon,
  today,
  offsetDate,
  json,
} from "./common.js";
import { showHomePointPicker } from "./home-point-picker.js";
import { findHomeLocations, savedHomePoint, storeHomePoint } from "./home-location.js";
import { showLocationPicker } from "./location-picker.js";
import { districtsForArea, locationBounds, lookupHomePosition, lookupPosition } from "./location-boundaries.js";
import { districtNames } from "./collection-days.js";
import { renderHome } from "./home.js";
import { renderSavedStops } from "./saved-stops.js";
import { renderReminderList } from "./reminder-list.js";
import { refreshSavedStopButtons } from "./home-nearby.js";
import { setSourceRecords, showSourceDirectory, sourceDates } from "./provenance.js";
import { availableItemVariants, matchedItemTags, municipalRules, unanimousDisposal } from "./guide-rules.js";
import { clothingBinLink, isClothingBinQuery, sortingGuide, tagLinks, wearableClothingRule } from "./sorting-guide.js";
import { renderSchedule } from "./schedule.js";
import { showBulky } from "./bulky.js";
import { itemDisposalLabel, itemPickupPlan, itemPickupSummary, pickupService } from "./item-days.js";
import { showPlaces, stopPlaces } from "./places.js";
import { showStopPreview } from "./stop-preview.js";

let guide,
  sharedMap,
  membersByName,
  objectByForm,
  objectsByName,
  dictionary,
  items,
  itemMap,
  showAll = false,
  composing = false;
const change = (view, values = {}) => {
  location.hash = route(view, values);
};
const routeFields = [
  "query", "item", "object", "material", "step", "category", "tag", "condition", "date", "stream", "days", "district", "village", "stop", "line", "seq", "at", "addr",
];
function context() {
  if (state.view === "home") return { district: state.district, pickups: readRoute().params.get("pickups") };
  if (["reminders", "saved-stops"].includes(state.view)) return { district: state.district };
  if (state.view === "bulky") return { district: state.district, category: state.category };
  if (state.view === "clothing-bins") return { district: state.district, query: state.query };
  if (state.view === "schedule") return { district: state.district, date: state.date };
  const params = Object.fromEntries(routeFields.map(key => [key, state[key]]));
  // Ordinary searches follow Taiwan's current date, including after a link is reopened.
  if (state.view === "guide" && state.date === today() &&
      readRoute().params.get("date") !== state.date)
    delete params.date;
  return params;
}
const city = () => guide.areas.find((a) => a.id === state.area);
const views = {
  home: ["首頁", "Home", "home"],
  guide: ["分類查詢", "Disposal guide", "guide"],
  schedule: ["收運日程", "Agenda", "calendar"],
  trucks: ["垃圾車", "Truck tracker", "truck"],
  bins: ["公共垃圾桶", "Public bins", "bin"],
  "clothing-bins": ["舊衣回收箱", "Clothing bins", "clothing"],
};
function updateLocationLink() {
  const {params} = readRoute();
  params.set("area", state.area);
  params.set("lang", state.lang);
  if (state.district || params.has("district")) params.set("district", state.district);
  params.set("location", "choose");
  $("area").href = "#" + state.view + "?" + params;
}
function renderHeader() {
  const district = t(state.district, districtsForArea(state.area)[state.district] || state.district);
  const municipality = areaName(city());
  $("area-place").textContent = district || municipality;
  $("area-city").textContent = district ? municipality : "";
  $("area").setAttribute("aria-label", t(
    `變更地點，${municipality}${district}`,
    `Change location, ${[district, municipality].filter(Boolean).join(", ")}`,
  ));
  updateLocationLink();
  $("brand").href = route("home", {district: state.district});
  $("navigation").innerHTML = Object.entries(views)
    .map(
      ([v, [z, e, i]]) =>
        `<a class="${v === state.view ? "active" : ""}" ${v === state.view ? 'aria-current="page"' : ""} href="${esc(route(v, {district: state.district}))}">${icon(i)} ${t(z, e)}</a>`,
    )
    .join("");
}
function searchChanged() {
  state.query = $("query").value.trim();
  state.item = "";
  state.object = "";
  state.material = "";
  state.condition = "";
  state.category = "";
  state.tag = "";
  state.step = "";
  showAll = false;
  history.replaceState(null, "", route("guide", context()));
  updateLocationLink();
  renderGuide();
}
let disposePicker;
let pickerDraft;
let pinContext;
let sessionArea = "";
const areaExists = id => guide.areas.some(area => area.id === id);

function savedArea() {
  const area = readLocal("area", sessionArea);
  if (!areaExists(area)) return "";
  // Earlier releases also wrote Taipei on a visitor’s first automatic render.
  const district = readLocal("home-district-" + area, "");
  return area !== "taipei" || readLocal("area-confirmed", false) === true || sessionArea === area ||
    Object.hasOwn(districtsForArea(area), district) ? area : "";
}

function chooseArea(area, district) {
  sessionArea = area;
  saveLocal("area", area);
  saveLocal("area-confirmed", true);
  saveLocal("home-district-" + area, district);
}

function showPicker(params) {
  const area = state.area;
  const editing = !!area;
  const draft = pickerDraft;
  pickerDraft = undefined;
  function finish(selection) {
    chooseArea(selection.area, selection.district);
    const next = new URLSearchParams(params);
    next.delete("location");
    next.set("area", selection.area);
    next.set("lang", state.lang);
    if (selection.district) next.set("district", selection.district);
    else next.delete("district");
    const changedArea = editing && area !== selection.area;
    const returnView = changedArea && state.view === "trucks" && state.item ? "guide" : state.view;
    if (changedArea) for (const key of ["condition", "step", "days", "stream"]) next.delete(key);
    if (changedArea || selection.district !== state.district)
      for (const key of ["stop", "line", "seq", "at", "addr"]) next.delete(key);
    if (changedArea || selection.district !== state.district) next.delete("village");
    history.replaceState(null, "", "#" + returnView + "?" + next);
    applyRoute();
    $("content").focus();
  }
  if (params.get("location") === "pin") {
    const target = guide.areas.find(a => a.id === (pinContext?.area || area));
    const district = pinContext?.district ?? state.district;
    const saved = savedHomePoint(target?.id);
    const previous = new URLSearchParams(params);
    if (pinContext?.fromPicker) previous.set("location", "choose");
    else previous.delete("location");
    const close = () => {
      if (pinContext?.fromPicker) pickerDraft = { area: pinContext.area, district: pinContext.district };
      history.replaceState(null, "", "#" + state.view + "?" + previous);
      applyRoute();
      ($("location-home-point") || $("home-point-open") || $("content")).focus();
    };
    $("location-page").innerHTML = '<section id="home-point-editor"></section>';
    disposePicker = showHomePointPicker($("home-point-editor"), {
      initialPoint: pinContext?.point || saved,
      initialText: draft?.coordinateText, initialQuery: draft?.addressQuery,
      locate: lookupHomePosition, initialBounds: locationBounds(target?.id, district).catch(() => null),
      searchAddress: (query, bounds, signal) => findHomeLocations(target, district, query, bounds, signal),
      onSave: point => {
        storeHomePoint(point);
        finish(point);
        if (state.view === "home") $("home-nearby-heading")?.focus();
      },
      onCancel: close,
      onRemove: saved ? () => { storeHomePoint(null); close(); } : undefined,
    });
    $("home-point-title").focus();
    return;
  }
  disposePicker = showLocationPicker($("location-page"), {
    areas: guide.areas, districtsFor: districtsForArea, locate: lookupPosition,
    initialArea: draft?.area ?? area, initialDistrict: draft?.area ? draft.district : state.district,
    onSelect: finish,
    onChoosePoint: selection => {
      pinContext = { ...selection, fromPicker: true };
      const next = new URLSearchParams(params);
      next.set("location", "pin");
      history.pushState(null, "", "#" + state.view + "?" + next);
      applyRoute();
    },
    onCancel: editing ? () => {
      const previous = new URLSearchParams(params);
      previous.delete("location");
      history.replaceState(null, "", "#" + state.view + "?" + previous);
      applyRoute();
      $("area").focus();
    } : undefined,
  });
  $("location-title").focus();
}

let disposeView;
function applyRoute(event) {
  if (event?.type === "hashchange" && event.newURL !== location.href) return;
  const {path, params} = readRoute();
  const editingPin = params.get("location") === "pin";
  if (!editingPin) pinContext = undefined;
  const previousArea = state.area,
    previousView = state.view,
    previousStop = state.stop,
    previousItem = state.item;
  const area = params.has("area") ? params.get("area") : savedArea();
  state.area = areaExists(area) ? area : "";
  state.lang =
    (params.get("lang") ||
      readLocal("lang", navigator.language?.startsWith("en") ? "en" : zh)) ===
    "en"
      ? "en"
      : zh;
  state.view = ["sources", "bulky", "reminders", "saved-stops", "install"].includes(path) || Object.hasOwn(views, path) ? path : "home";
  if (["home", "reminders", "saved-stops", "install"].includes(state.view) && !state.area) state.area = savedArea() || "taipei";
  for (const key of routeFields) state[key] = params.get(key) || "";
  if (!state.material && Object.hasOwn(guide.materials, state.tag)) {
    state.material = state.tag;
    state.tag = "";
    params.set("material", state.material);
    params.delete("tag");
    history.replaceState(null, "", "#" + path + "?" + params);
  }
  const redirect = guide.item_redirects?.[state.item];
  if (typeof redirect === "string") {
    state.item = redirect;
    params.set("item", redirect);
    history.replaceState(null, "", "#" + path + "?" + params);
  }
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(state.date) ||
    !Number.isFinite(Date.parse(state.date)) ||
    new Date(state.date).toISOString().slice(0, 10) !== state.date
  )
    state.date = today();
  if (state.view === "home") state.date = today();
  if (state.area) {
    const districts = districtsForArea(state.area);
    const timetableNames = districtNames(guide.calendars[state.area], guide.daily_routes?.[state.area]);
    const requested = params.get("district") ?? readLocal("home-district-" + state.area, "");
    state.district = Object.hasOwn(districts, requested) ? requested :
      [...Object.entries(districts), ...Object.entries(timetableNames)].find(([, name]) => typeof requested === "string" &&
        name.toLowerCase() === requested.toLowerCase())?.[0] || "";
  }
  if (previousArea !== state.area) showAll = false;
  if (!state.district) state.village = "";
  saveLocal("lang", state.lang);
  if (disposePicker) {
    disposePicker();
    disposePicker = undefined;
    $("location-page").replaceChildren();
  }
  stopPlaces();
  disposeView?.();
  disposeView = undefined;
  clearTimeout(midnightTimer);
  const picking = editingPin || !state.area || params.get("location") === "choose";
  $("location-page").hidden = !picking;
  $("schedule-page").hidden = picking || state.view !== "schedule";
  $("home-page").hidden = picking || state.view !== "home";
  $("saved-stops-page").hidden = picking || state.view !== "saved-stops";
  $("reminders-page").hidden = picking || state.view !== "reminders";
  $("bulky-page").hidden = picking || state.view !== "bulky";
  $("guide").hidden = picking || state.view !== "guide";
  $("places").hidden = picking || !["bins", "clothing-bins", "trucks"].includes(state.view);
  $("install-page").hidden = picking || state.view !== "install";
  $("credits").hidden = picking || state.view !== "sources";
  $("area").hidden = picking;
  $("navigation").hidden = picking;
  $("credit-link").closest("footer").hidden = picking;
  document.documentElement.lang = state.lang;
  const pageName = editingPin ? t("住家位置", "Home location") : picking ? t("選擇所在地", "Choose your location")
    : state.view === "install" ? t("加入手機主畫面", "Add to your home screen")
    : state.view === "sources" ? t("資料來源與授權", "Sources & licenses")
    : state.view === "bulky" ? t("大型廢棄物", "Bulky waste pickup")
    : state.view === "saved-stops" ? t("已收藏站點", "Saved stops")
    : state.view === "reminders" ? t("收運提醒", "Pickup reminders")
    : state.view === "trucks" && state.stop ? t("收運班次", "Pickup preview")
    : t(...views[state.view]);
  document.title = [pageName, state.area && areaName(city()), t("愛麗絲，小等一下！", "Elise, Wait!")].filter(Boolean).join(" · ");
  $("language").textContent = t("English", "繁中");
  $("skip").textContent = t("跳至內容", "Skip to content");
  if (picking) {
    $("brand").href = route("home", {district: state.district});
    showPicker(params);
    return;
  }
  $("navigation").setAttribute("aria-label", t("服務", "Services"));
  $("install-link").textContent = t("加入手機主畫面", "Add to your home screen");
  $("install-link").href = route("install", {district: state.district});
  $("credit-link").textContent = t("資料來源與授權", "Sources & licenses");
  $("credit-link").href = route("sources", {district: state.district});
  $("repository-link").textContent = t("GitHub 原始碼", "GitHub repository");
  $("repository-link").href = "https://github.com/" + (guide.repository || "dklassic/EliseWait");
  if (["home", "guide", "schedule"].includes(state.view)) showDatedView();
  else if (state.view === "saved-stops") disposeView = renderSavedStops($("saved-stops-page"), guide.areas);
  else if (state.view === "reminders") disposeView = renderReminderList($("reminders-page"), guide.areas);
  else if (state.view === "bulky") showBulky(guide, city());
  else if (state.view === "install") renderInstallGuide(pageName);
  else if (state.view === "sources") renderCredits();
  else if (state.view === "trucks" && state.stop) disposeView = showStopPreview($("places"), guide, city(), {...state});
  else showPlaces(guide, city());
  renderHeader();
  if (previousView !== state.view || (state.view === "trucks" && state.stop)) window.scrollTo(0, 0);
  if (event?.type === "hashchange") {
    if (state.view === "guide" && state.item !== previousItem && previousView === "guide") {
      const target = state.item ? $("answer").querySelector("h2") :
        $("guide").querySelector(`[data-item="${CSS.escape(previousItem)}"]`);
      (target || $("query")).focus();
    } else if (state.view !== previousView || (state.view === "trucks" && previousStop !== state.stop))
      $("content").focus({preventScroll: true});
  }
}
let midnightTimer, renderedToday;
function showDatedView() {
  const date = today();
  if (state.view === "home") {
    state.date = date;
    renderHome(guide, city(), date);
  } else if (state.view === "schedule") {
    renderSchedule(guide, city());
  } else {
    // A shared item link may intentionally refer to a specific service date.
    if (!readRoute().params.has("date"))
      state.date = date;
    renderGuide();
  }
  renderedToday = date;
  clearTimeout(midnightTimer);
  const midnight = Date.parse(offsetDate(date, 1) + "T00:00:00+08:00");
  midnightTimer = setTimeout(showDatedView, Math.max(1, midnight - Date.now() + 50));
}
function checkServiceDate() {
  if (!disposePicker && !document.hidden && state.view === "reminders")
    $("reminders-page").dispatchEvent(new Event("refresh"));
  if (!disposePicker && !document.hidden && ["home", "guide", "schedule"].includes(state.view) && today() !== renderedToday)
    showDatedView();
}
// Only the pickup service and its local weekdays determine whether a published
// revision interrupts a projected date. New wording or a new citation can keep the same schedule.
function pickupSchedule(rule) {
  const service = pickupService(rule);
  return service && JSON.stringify([service, rule.district || "", rule.village || "", [...(rule.days || [])].sort()]);
}

function catalogSource(row) {
  return row.catalog_evidence || (row.catalog ? row : undefined);
}

function exactCatalogPickup(item, candidates) {
  if (!candidates.some(row => row.condition?.startsWith("source-")) ||
      !candidates.every(row => !row.condition || catalogSource(row) && row.condition.startsWith("source-")))
    return;
  const [first] = candidates;
  const schedule = pickupSchedule(first);
  if (!schedule || !candidates.every(row => row.stream === first.stream && pickupSchedule(row) === schedule)) return;
  const exact = candidates.filter(row => catalogSource(row)?.source_name === item.names[zh]);
  if (exact.length === 1) return exact[0];
}

function guidePickupLookup(file) {
  const byItem = new Map();
  for (const row of file?.rule || []) {
    if (!byItem.has(row.item)) byItem.set(row.item, []);
    byItem.get(row.item).push(row);
  }
  const cache = new Map();
  return (item, condition = state.item === item.id ? state.condition : "") => {
    const key = item.id + "|" + condition;
    if (cache.has(key)) return cache.get(key);
    const rows = byItem.get(item.id) || [];
    const input = rows.length && JSON.stringify({ ...file, rule: rows });
    const resolve = date => {
      const candidates = input ? JSON.parse(resolve_rules(input, state.area,
        item.id, date, state.district, state.village, condition)) : [];
      const preferred = !condition && exactCatalogPickup(item, candidates);
      return { candidates, records: preferred ? [preferred] : candidates, condition: preferred?.condition || condition };
    };
    const resolved = resolve(state.date);
    const { candidates, records } = resolved;
    const schedule = records.length === 1 && pickupSchedule(records[0]);
    const futureDates = rows.filter(row => (!row.district || !state.district || row.district === state.district) &&
      (!row.village || !state.village || row.village === state.village) &&
      (!row.condition || !condition || row.condition === condition))
      .map(row => row.effective_from).filter(date => date > state.date);
    const nextRuleChange = [...new Set(futureDates)].sort().find(date => {
      if (!schedule) return true;
      const future = resolve(date);
      return future.records.length !== 1 || (future.records[0].condition && !future.condition) ||
        pickupSchedule(future.records[0]) !== schedule;
    });
    const plan = itemPickupPlan(records, {
      date: state.date, calendar: guide.calendars[state.area], routes: guide.daily_routes?.[state.area],
      district: state.district, village: state.village, condition: resolved.condition, nextRuleChange,
    });
    const result = { candidates, records, plan };
    cache.set(key, result);
    return result;
  };
}
function typeChoices(item, records, pickup) {
  return availableItemVariants(guide.item_variants?.[item.id], records,
    id => pickup(itemMap.get(id), "").records);
}
function chooseTypeLabel() {
  return t("選擇材質或種類", "Choose the material or type");
}
const cleaningTeamDirectory = "https://data.moenv.gov.tw/dataset/detail/WR_S_04";

function recyclingHelpline() {
  const help = guide.sorting_help;
  return `<p><a href="tel:${esc(help.phone.replaceAll("-", ""))}">${wasteText(t("資源回收諮詢專線", "Recycling helpline"))} · ${esc(help.phone)}</a>
    <a class="meta" href="${url(help.source_url)}">${t("專線來源", "Helpline source")}</a></p>`;
}
function sortingContact() {
  const teams = guide.cleaning_teams?.[state.area];
  const phones = teams?.[state.district] || [];
  let contact;
  if (phones.length) {
    const district = t(state.district, districtsForArea(state.area)[state.district] || state.district);
    const numbers = phones.map(phone =>
      `<a href="tel:+886${esc(phone.slice(1))}">${esc(phone)}</a>`).join(" / ");
    contact = `<p>${esc(district)}${t("清潔隊", " cleaning team")} · ${numbers}</p>`;
  } else {
    contact = teams && !state.district
      ? `<p><a href="${esc(route("guide", {...context(), location: "choose"}))}">${t("選擇鄉鎮市區以查詢清潔隊電話", "Choose a district or township for the local cleaning team’s number")}</a></p>` : "";
    contact += recyclingHelpline();
  }
  return `<div class="sorting-contact">${contact}<details class="item-sources"><summary>${t("聯絡資料來源", "Contact sources")}</summary>
    <p><a href="${url(cleaningTeamDirectory)}">${t("全國各縣市清潔隊通訊錄", "Cleaning team directory")}</a>${sourceDates(cleaningTeamDirectory)}</p></details></div>`;
}
function listItem(item, pickup, condition, names = item.names) {
  const result = pickup(item, condition);
  const label = typeChoices(item, result.records, pickup).length
    ? icon("guide") + " " + chooseTypeLabel() : itemDisposalLabel(result);
  return `<button class="item" data-item="${esc(item.id)}"${condition ? ` data-item-condition="${esc(condition)}"` : ""}>
    <strong>${esc(local(names))}</strong> ${local(names) !== local(item.names) ? `<small>${esc(local(item.names))}</small> ` : ""}<small>${label}</small></button>`;
}
function helpLink() {
  return (
    city().guide_url ||
    city().lookup_url ||
    city().authority_url ||
    city().tracker_url
  );
}
const cityCatalogs = new Map();
let activeGuide, activeCatalog;

const noLocalCatalog = {rules: [], groups: new Map()};
function catalogEntry(area) {
  if (!cityCatalogs.has(area.id)) {
    const entry = {};
    cityCatalogs.set(area.id, entry);
    entry.ready = json("./" + area.item_catalog).then(data => {
      if (data.area !== area.id) throw Error("Wrong municipal catalog");
      entry.catalog = {rules: data.evidence, groups: new Map((data.local_groups || []).map(item => [item.id, item]))};
    }).catch(() => { entry.failed = true; }).finally(() => {
      if (!disposePicker && state.view === "guide" && state.area === area.id) renderGuide();
    });
  }
  return cityCatalogs.get(area.id);
}
function selectedCatalog(area) {
  if (!area.item_catalog) return noLocalCatalog;
  const entry = catalogEntry(area);
  return entry.failed ? noLocalCatalog : entry.catalog;
}
function browseTagUrl(tag) {
  return route("guide", { ...context(), object: "", tag, query: "", item: "", condition: "", step: "" });
}
function renderTags(kind, slugs) {
  return tagLinks(kind, slugs, guide.tags, key => Object.hasOwn(guide.materials, key)
    ? route("guide", {...context(), item: "", object: "", query: "", step: "", condition: "", material: key})
    : browseTagUrl(key));
}
function groupNameKey(name) {
  return name.normalize("NFKC").toLowerCase().replace(/\s+/gu, "");
}
function instructionRank(records) {
  let rank = 2;
  for (const row of records) {
    if (row.stream === "check" && row.action_kind === "consult" && !row.published_handoff &&
        !row.official_status && !row.catalog_evidence?.published_handoff && !row.catalog_evidence?.official_status) continue;
    if (specificItemRule(row) && row.catalog_relation !== "evidence-only") return 0;
    rank = 1;
  }
  return rank;
}

function searchItems(query, pickup) {
  const limit = 100;
  if (!query) return [];
  const members = membersByName.get(groupNameKey(query));
  if (members) return [...members].slice(0, limit).map(id => ({id, suggestion: false}));
  const hits = JSON.parse(dictionary.find(query, limit));
  // Preserve match strength and spelling suggestions while promoting local guidance within a tier.
  return hits.map(hit => ({
    hit, rank: hit.suggestion ? 0 : instructionRank(pickup(itemMap.get(hit.id)).records),
  })).sort((a, b) => a.hit.match_rank - b.hit.match_rank || a.rank - b.rank).map(entry => entry.hit);
}
function objectUrl(id) {
  return route("guide", {...context(), object: id, item: "", step: "", condition: "", query: "", material: ""});
}

function objectLink(id) {
  const object = guide.objects[id];
  return `<a class="light-link" data-object="${esc(id)}" href="${esc(objectUrl(id))}">${esc(local(object.names))} · ${t("查看材質與種類", "View materials and types")}</a>`;
}

function renderObject(object, pickup) {
  const forms = object.forms.map(id => itemMap.get(id));
  const materialIds = new Map(forms.map(item => [item.id, formMaterials(item, guide.form_properties, guide.material_parents)]));
  const available = new Set([...materialIds.values()].flat());
  const labels = {...guide.materials};
  if (available.size && [...materialIds.values()].some(values => !values.length)) {
    available.add("unspecified");
    labels.unspecified = {en: "Material unspecified", "zh-Hant-TW": "未註明材質"};
  }
  const matches = forms.filter(item => {
    const values = materialIds.get(item.id);
    return !state.material || (state.material === "unspecified" ? !values.length : values.includes(state.material));
  });
  matches.sort((a, b) => instructionRank(pickup(a).records) - instructionRank(pickup(b).records)
    || local(a.names).localeCompare(local(b.names), state.lang));
  const filter = available.size || state.material ? materialFilter("object-material", state.material, available, labels, state.lang) : "";
  $("answer").innerHTML = `<article class="detail"><div class="row"><span class="smallcap">${esc(areaName(city()))}</span>
    <button data-close="1" aria-label="${t("關閉詳情", "Close details")}">×</button></div><h2 tabindex="-1">${esc(local(object.names))}</h2>
    ${filter}${matches.length ? `<div class="item-grid">${matches.map(item => listItem(item, pickup)).join("")}</div>`
      : `<p>${t("此材質沒有對應的品項。", "No form is listed for this material.")}</p>`}</article>`;
}

function renderGuide() {
  const focusStep = document.activeElement?.closest("[data-sort-step]");
  const focusTag = document.activeElement?.closest("[data-tag], #browse-tag");
  $("guide-title").textContent = t("物品分類", "Sort an item");
  $("query").disabled = false;
  if ($("query").value !== state.query) $("query").value = state.query;
  $("query").placeholder = t("品名、注音、台語或客語拼音", "Item name, Zhuyin, Taiwanese or Hakka spelling");
  $("query").setAttribute("aria-label", t("搜尋物品", "Search for an item"));
  $("submit").textContent = t("查詢", "Search");
  const catalog = selectedCatalog(city());
  if (!catalog) {
    $("query").disabled = true;
    $("matches").textContent = t("載入地方分類資料中…", "Loading the municipal item guide…");
    for (const pane of ["answer", "browse", "sort-steps"]) $(pane).replaceChildren();
    return;
  }
  if (activeGuide?.file.area !== state.area || activeCatalog !== catalog) {
    itemMap = catalog.groups.size ? new Map([...sharedMap, ...catalog.groups]) : sharedMap;
    activeGuide = cityCatalogs.get(state.area)?.failed
      ? {file: {area: state.area, rule: []}, choices: new Map()}
      : municipalRules(guide, city(), catalog.rules);
    activeCatalog = catalog;
  }
  const incomplete = cityCatalogs.get(state.area)?.failed
    ? `<p role="status">${t("地方目錄暫時無法載入，目前顯示共用詞庫。", "The municipal catalog is unavailable. Showing shared items.")} <button class="light-link" data-retry-catalog="1">${t("重試", "Retry")}</button></p>` : "";
  if (state.item && !itemMap.has(state.item)) {
    $("answer").innerHTML = `<article class="detail"><h2 tabindex="-1">${t("查無此物品", "No matching item")}</h2>
      <p><a href="${url(city().item_lookup_url || helpLink())}">${t("查閱當地官方分類指引", "Open the local sorting guide")}</a></p>
      <p><a href="${esc(route("guide", {...context(), item: "", query: "", condition: ""}))}">${t("搜尋共用詞庫", "Search all items")}</a></p></article>`;
    $("matches").innerHTML = incomplete;
    for (const pane of ["browse", "sort-steps"]) $(pane).replaceChildren();
    return;
  }
  const file = activeGuide.file;
  const pickup = guidePickupLookup(file);
  if (state.object && !state.item && !state.step) {
    $("matches").innerHTML = incomplete;
    for (const pane of ["browse", "sort-steps"]) $(pane).replaceChildren();
    const object = Object.hasOwn(guide.objects, state.object) && guide.objects[state.object];
    if (object) renderObject(object, pickup);
    else $("answer").innerHTML = `<p>${t("查無此物品", "No matching item")}</p>`;
    return;
  }
  const hits = searchItems(state.query, pickup);
  const results = showAll ? hits : hits.slice(0, 9);
  const selected = itemMap.get(state.item);
  const clothesSearch = !selected && isClothingBinQuery(state.query);
  const objectHits = objectsByName.get(groupNameKey(state.query)) || [];
  const noMatch = Boolean(state.query && !objectHits.length && !results.length && !selected && !clothesSearch);
  const noLocalRule = selected && !pickup(selected).records.length;
  const allSuggestions = results.length > 0 && results.every(hit => hit.suggestion);
  const withoutLocalResult = results.length > 0 && results.every(hit => !pickup(itemMap.get(hit.id)).records.length);
  const automaticGuide = selected ? noLocalRule : !clothesSearch && (noMatch || allSuggestions || withoutLocalResult);
  const showSteps = state.step || automaticGuide;
  const stepUrl = step => route("guide", {...context(), category: state.tag ? state.category : "", step});
  const start = `<a class="sort-start" data-sort-step="start" href="${esc(stepUrl("start"))}">${t("依特徵判斷", "Sort by item type")}</a>`;
  const resultTitle = noMatch ? t("查無此物品", "No matching item")
    : allSuggestions && !clothesSearch ? t("你想找的是？", "Did you mean…") : t("搜尋結果", "Matches");
  let matches = "";
  if (state.query && !state.step) {
    const typedName = state.query.normalize("NFKC").toLowerCase();
    const cards = results.map(hit => {
      const item = itemMap.get(hit.id);
      // A full publisher name can identify which variant the resident already chose.
      const exactRows = pickup(item).candidates.filter(row => catalogSource(row) && row.condition &&
        [catalogSource(row).source_name, row.condition_names?.en].some(label => label?.normalize("NFKC").toLowerCase() === typedName));
      const condition = exactRows.length === 1 ? exactRows[0].condition : undefined;
      return listItem(item, pickup, condition);
    }).join("");
    const shortcut = clothesSearch ? clothingBinLink() : "";
    const grid = shortcut + objectHits.map(id => `<p>${objectLink(id)}</p>`).join("") + (cards ? `<div class="item-grid">${cards}</div>` : "");
    const more = hits.length > results.length
      ? `<button class="light-link" data-more="1">${t("更多結果", "More matches")}</button>` : "";
    matches = selected && cards
      ? `<details class="match-chooser"${showAll ? " open" : ""}><summary>${t("其他搜尋結果", "Search matches")}</summary>${grid}${more}</details>`
      : `<div class="section-line"><h2>${resultTitle}</h2><button class="light-link" data-clear="1">${t("清除", "Clear")}</button></div>${grid}${more}${showSteps ? "" : start}`;
  }
  const lookup = city().item_lookup_url;
  const official = lookup && !selected && !state.step
    ? `<p><a class="light-link" href="${url(lookup)}">${t("竹縣回收凍好查（LINE）", "Hsinchu County item lookup on LINE")} ↗</a></p>` : "";
  $("matches").innerHTML = incomplete + matches + official;
  renderAnswer(pickup);
  $("sort-steps").innerHTML = showSteps
    ? sortingGuide(city(), guide.sorting_guides[state.area], stepUrl, helpLink(), guide.sorting_help,
      state.step && !noMatch && !noLocalRule ? stepUrl("") : "", renderTags)
    : "";
  if (focusStep) ($("sort-question") || $("query")).focus();
  if (state.query || showSteps || selected) {
    $("browse").innerHTML = "";
    return;
  }
  renderBrowse(pickup, start, stepUrl);
  if (focusTag) ($("browse-results") || $("browse-tag"))?.focus();
}

function renderBrowse(pickup, start, stepUrl) {
  const category = state.category === "all" ? "" : state.category;
  const availableTags = new Set();
  const availableMaterials = new Set();
  const streamCounts = new Map(Object.keys(streams).map(key => [key, new Set()]));
  const matches = [];
  const matchingObjects = new Set();
  for (const item of items) {
    const records = pickup(item).records;
    const itemStreams = new Set(records.map(row => row.stream));
    const tags = new Set([...(item.tags || []), ...(item.materials || [])]);
    for (const row of records) {
      if (!row.guide_choice) for (const tag of row.tags || []) tags.add(tag);
    }
    const inCategory = !category || itemStreams.has(category);
    const materials = formMaterials(item, guide.form_properties, guide.material_parents);
    if (inCategory && (!state.tag || tags.has(state.tag))) for (const material of materials) availableMaterials.add(material);
    if (state.material && !materials.includes(state.material)) continue;
    if (inCategory) for (const tag of tags) if (!Object.hasOwn(guide.materials, tag)) availableTags.add(tag);
    if (state.tag && !tags.has(state.tag)) continue;
    const object = objectByForm.get(item.id);
    matchingObjects.add(object);
    for (const stream of itemStreams) streamCounts.get(stream).add(object);
    if (inCategory && (state.category || state.tag || state.material)) matches.push({item, rank: instructionRank(records.filter(row => !category || row.stream === category))});
  }
  const related = [];
  for (const choice of guide.sorting_guides[state.area]) {
    if (state.district && choice.district && choice.district !== state.district) continue;
    if (category && choice.stream !== category) continue;
    const topics = [...(choice.tags || []), ...(choice.match_tags || []), ...(choice.match_materials || [])];
    for (const topic of topics) if (!Object.hasOwn(guide.materials, topic)) availableTags.add(topic);
    if (state.tag && topics.includes(state.tag)) related.push(choice);
  }
  if (state.tag) availableTags.add(state.tag);
  const sortedTags = [...availableTags].filter(tag => local(guide.tags?.[tag]))
    .sort((a, b) => local(guide.tags[a]).localeCompare(local(guide.tags[b]), state.lang));
  const tagFilter = sortedTags.length || state.tag ? `<div class="browse-tag-filter"><label for="browse-tag">${t("依標籤篩選", "Filter by tag")}</label>
    <select id="browse-tag"><option value="">${t("所有標籤", "All tags")}</option>${state.tag && !sortedTags.includes(state.tag) ? `<option selected value="${esc(state.tag)}">${t("無此標籤", "Unknown tag")}</option>` : ""}
    ${sortedTags.map(tag => `<option value="${esc(tag)}"${tag === state.tag ? " selected" : ""}>${esc(local(guide.tags[tag]))}</option>`).join("")}</select>
    ${state.tag ? `<a class="light-link" data-tag="" href="${esc(browseTagUrl(""))}">${t("清除標籤", "Clear tag")}</a>` : ""}</div>` : "";
  const categories = [...streamCounts].map(([key, ids]) => [key, ids.size]).filter(([key, count]) => count || key === category);
  const otherHandoffs = activeCatalog?.rules?.some(rule => rule.stream === "check" && rule.official_status)
    ? t("其他交付方式或待確認物品", "Other handoffs or items to confirm") : undefined;
  matches.sort((a, b) => a.rank - b.rank || local(a.item.names).localeCompare(local(b.item.names), state.lang));
  const byObject = new Map();
  const bestRank = new Map();
  for (const {item, rank} of matches) {
    const object = objectByForm.get(item.id);
    if (!byObject.has(object)) {
      byObject.set(object, []);
      bestRank.set(object, rank);
    }
    byObject.get(object).push(item);
  }
  const sortedObjects = [...byObject].sort(([a], [b]) => bestRank.get(a) - bestRank.get(b)
    || local(guide.objects[a].names).localeCompare(local(guide.objects[b].names), state.lang));
  const cards = sortedObjects.map(([id, forms]) => {
    const object = guide.objects[id];
    if (object.forms.length === 1) return listItem(forms[0], pickup, undefined, object.names);
    return `<details class="object-group"><summary>${esc(local(object.names))} <small>${t(`${forms.length} 種`, `${forms.length} ${forms.length === 1 ? "form" : "forms"}`)}</small></summary>
      ${objectLink(id)}<div class="item-grid">${forms.map(item => listItem(item, pickup)).join("")}</div></details>`;
  });
  const materialSelect = materialFilter("browse-material", state.material, availableMaterials, guide.materials, state.lang);
  $("browse").innerHTML =
    `<div class="section-line"><h2>${t("依分類瀏覽", "Browse by category")}</h2><button class="light-link" data-category="all">${t("全部物品", "All items")} (${matchingObjects.size})</button></div>` +
    `<div class="browse-actions">${start}<a href="${url(helpLink())}">${t("縣市官方分類查詢", "Municipal sorting directory")} ↗</a></div>` + materialSelect + tagFilter + (categories.length
      ? `<div class="cards">${categories.map(([key, count]) => `<button class="tile" data-category="${key}" aria-pressed="${state.category === key}"><span class="tile-top"><strong>${wasteLabel(key, key === "check" ? otherHandoffs : undefined)}${state.tag ? ` (${count})` : ""}</strong>${icon("next")}</span></button>`).join("")}</div>`
      : "") +
    (state.category || state.tag || state.material
      ? `<h3 id="browse-results" tabindex="-1">${t(`符合的物品（${byObject.size}）`, `Matching items (${byObject.size})`)}</h3><div class="item-grid">${cards.join("")}</div>`
      : "") +
    (related.length ? `<details class="tag-related"><summary>${t("相關地方指引", "Related local guide entries")} (${related.length})</summary>
      <ul>${related.map(choice => `<li><a data-sort-step="${esc(choice.id)}" href="${esc(stepUrl(choice.id))}">${wasteText(local(choice.label))}</a></li>`).join("")}</ul></details>` : "");
}
function ruleVerdict(rule) {
  // An exclusion can be filed under "plastics" or "used clothing". A
  // directory heading alone cannot tell residents to use that stream.
  if (rule.catalog_relation === "evidence-only" && !rule.guide_choice && !rule.official_status)
    return wasteLabel(rule.stream);
  if (!rule.official_status && !rule.official_category) return wasteLabel(rule.stream);
  const statuses = { "可回收": "Recyclable", "不可回收": "Non-recyclable" };
  const status = t(rule.official_status, statuses[rule.official_status] || rule.official_status);
  const category = t(rule.official_category, rule.official_category_en || rule.official_category);
  return `<span data-official-status="${esc(rule.official_status)}">${esc([status, category].filter(Boolean).join(" · "))}</span>`;
}

function pickupLinks(item, service, days, plan) {
  if (!service) return "";
  if (!city().schedule) return plan.kind === "scheduled"
    ? `<a class="button" href="${esc(route("schedule", { district: state.district, date: plan.next || state.date }))}">${icon("calendar")}${t("查看當地班表", "Local schedule")}</a>` : "";
  const trucks = date => esc(route("trucks", { stream: service, days: days?.join(","), date, item: item.id,
    condition: state.condition, district: state.district, village: state.village }));
  const selected = `<a class="button primary" href="${trucks(state.date)}">${icon("truck")}${t("查收運班次", "Find eligible pickups")}</a>`;
  return plan.next && plan.next !== state.date
    ? selected + `<a class="button" href="${trucks(plan.next)}">${t("查看", "See stops for")} ${esc(plan.next)}${t(" 的班次", "")}</a>` : selected;
}

function handoffSteps(item, steps, days) {
  return `<ol class="handoff-steps">${steps.map(step => {
    const link = step.action_url
      ? `<a href="${url(step.action_url)}">${t("官方交付指引", "Official handover guidance")} ↗</a>` : "";
    return `<li><strong>${wasteText(local(step.label))}</strong><p class="item-pickup" data-pickup-kind="${esc(step.plan.kind)}">${itemPickupSummary(step.plan)}</p>
        ${pickupLinks(item, pickupService(step), days, step.plan)} ${link}</li>`;
  }).join("")}</ol>`;
}

function referencePhotos(item, rule, area) {
  if (!rule.photos?.length) return "";
  const sourceName = rule.source_name || item.names[zh];
  const name = state.lang === "en" && item.names.en !== sourceName ? `${item.names.en} (${sourceName})` : sourceName;
  return `<section class="reference-photos" data-photo-area="${esc(area.id)}" aria-label="${t("市府參考照片", "City reference photos")}">${rule.photos.map((photo, index) => {
    const number = rule.photos.length > 1 ? " " + (index + 1) : "";
    const label = (photo.source_page ? t("查看官方圖文指引", "View the illustrated municipal guide")
      : t("查看市府參考照片", "Open city reference photo")) + number;
    const alt = t(`${name}的市府參考照片`, `City reference photo of ${name}`) + number;
    const inline = photo.thumbnail || (photo.inline && photo.url);
    const thumbnail = inline ? `<img src="${esc(inline)}" loading="lazy" decoding="async" alt="${esc(alt)}">` : "";
    return `<figure>${thumbnail}<figcaption>${esc(sourceName)} · <a href="${url(photo.url)}" aria-label="${esc(label + " · " + name)}">${esc(label)} ↗</a></figcaption></figure>`;
  }).join("")}<small>${esc(area.id === "new-taipei" ? t("照片由新北市政府環境保護局提供", "Photos from the New Taipei City Environmental Protection Department")
    : t(area.name_zh + "環保局圖文資料", "Reference images from " + area.name_en + " environmental authorities"))}</small></section>`;
}

async function fillPhotoExamples(panel, item, areas) {
  const date = state.date;
  const sections = await Promise.all(areas.map(async area => {
    const entry = catalogEntry(area);
    await entry.ready;
    if (!panel.isConnected || entry.failed) return "";
    const seen = new Set();
    const groups = [];
    for (const row of entry.catalog.rules) {
      if (row.item !== item.id || !row.photos || row.effective_from > date || (row.effective_to && row.effective_to < date)) continue;
      const photos = row.photos.filter(photo => {
        const key = JSON.stringify([row.source_name, photo.url]);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      if (photos.length) groups.push(referencePhotos(item, {...row, photos}, area));
    }
    return groups.join("");
  }));
  if (panel.isConnected) panel.innerHTML = sections.join("");
}

function specificItemRule(row) {
  return catalogSource(row) || row.item_evidence || !row.guide_choice ||
    (row.listed && !row.guide_choice.startsWith("national-"));
}

async function otherMunicipalRules(item, area, named, date, condition) {
  let catalog = noLocalCatalog;
  if (named) {
    const entry = catalogEntry(area);
    await entry.ready;
    if (entry.failed) return null;
    catalog = entry.catalog;
  }
  const { file } = municipalRules(guide, area, catalog.rules, item.id);
  return JSON.parse(resolve_rules(JSON.stringify(file), area.id, item.id, date, "", "", condition));
}

async function fillMunicipalComparison(panel, item, areas, condition, rulesFor) {
  const date = state.date;
  const entries = await Promise.all(areas.map(async area => {
    const rows = await rulesFor(area);
    if (!panel.isConnected) return "";
    if (!rows) return `<li>${esc(areaName(area))} · ${t("地方目錄暫時無法載入", "Municipal catalog unavailable")}</li>`;
    const specific = rows.filter(specificItemRule);
    if (!specific.length) return "";
    const labels = [...new Set(specific.map(row => {
      const source = catalogSource(row);
      return ruleVerdict(row.catalog_relation === "agreement" && (source?.official_status || source?.official_category) ? source : row);
    }))].join(" / ");
    const detailUrl = route("guide", { area: area.id, item: item.id, district: "", condition, date });
    const varies = rows.length > 1 || specific.some(row => row.district || row.village || row.condition);
    const detail = varies
      ? `<a href="${esc(detailUrl)}">${t("查看適用地區與條件", "See applicable locations and conditions")}</a>`
      : `${wasteText(local(specific[0].instructions))} <a href="${url(specific[0].source_url)}">${t("官方依據", "Official guidance")}</a>`;
    return `<li><strong>${esc(areaName(area))}</strong> · ${labels}<br>${detail}</li>`;
  }));
  if (!panel.isConnected) return;
  panel.querySelector("div").innerHTML = entries.some(Boolean)
    ? `<p>${t("以下為其他縣市的品項指引，交付前請確認所在地的規定。", "These examples use other municipalities’ item guidance. Check your local guidance before disposal.")}</p><ul>${entries.join("")}</ul>`
    : t("此日期與條件沒有其他縣市的品項指引。", "No other municipal item rules apply for this date and condition.");
}

function renderAnswer(pickup) {
  const item = itemMap.get(state.item);
  if (!item) {
    $("answer").innerHTML = "";
    return;
  }
  const { records, plan } = pickup(item);
  const r = records.length === 1 ? records[0] : null;
  const askOnly = r?.guide_choice === "local-confirmation" && !r.catalog_evidence && !r.item_evidence;
  const bulkyType = guide.bulky_item_types?.[state.area]?.[item.id];
  const bulkyUrl = guide.bulky_areas.includes(state.area)
    ? esc(route("bulky", { district: state.district, category: bulkyType }))
    : null;
  const pickupLine = `<p class="item-pickup" data-pickup-kind="${esc(plan.kind)}">${icon("calendar")} ${itemPickupSummary(plan)}</p>`;
  let verdict = "";
  let content = "";
  if (plan.kind === "location") {
    const subdivision = plan.subdivision;
    const label =
      subdivision === "district"
        ? t("鄉鎮市區", "District or township")
        : t("村里", "Village");
    const examples = [
      ...new Set(records.map((row) => row[subdivision]).filter(Boolean)),
    ];
    const labels = subdivision === "district" ? {
      ...districtNames(guide.calendars[state.area], guide.daily_routes?.[state.area]),
      ...districtsForArea(state.area),
    } : {};
    const names = [...new Set([...Object.keys(labels), ...examples])];
    const options = names.map(name => ({ name, label: state.lang === "en" ? labels[name] || name : name }))
      .sort((a, b) => a.label.localeCompare(b.label, state.lang));
    content = `<form id="subdivision-form" data-key="${subdivision}" class="filters"><label>${label}
        <select name="location" required><option value="">${t("請選擇", "Choose…")}</option>
        ${options.map(({ name, label }) => `<option value="${esc(name)}">${esc(label)}</option>`).join("")}</select></label>
        <button type="submit">${t("查詢當地規則", "Check local rule")}</button></form>`;
  } else if (plan.kind === "condition") {
    const choices = new Map(
      records
        .filter((row) => row.condition)
        .map((row) => [row.condition, local(row.condition_names)]),
    );
    if (records.some(catalogSource) && records.some(row => !row.condition) && !choices.has("other-condition"))
      choices.set("other-condition", t("其他狀況或材質", "Other condition or material"));
    content =
      `<p>${t("請選擇物品狀況", "Choose the item’s condition")}</p><div class="actions">` +
      [...choices]
        .map(
          ([key, label]) =>
            `<button data-condition="${esc(key)}">${esc(label || key)}<br><small>${itemPickupSummary(pickup(item, key).plan)}</small></button>`,
        )
        .join("") +
      `</div><p><a href="${url(helpLink())}">${t("無法判斷？查閱縣市官方指引", "Unsure which applies? Check the municipal guide")}</a></p>`;
  } else if (records.length > 1) {
    content =
      `<p>${t("此情況有多筆不同的指引，請向主管單位確認。", "Several rules apply. Check the official guidance.")}</p>` +
      [...new Set(records.map((row) => row.source_url))]
        .map(
          (source) =>
            `<a class="button" href="${url(source)}">${t("官方依據", "Official guidance")} ↗</a>${sourceDates(source)}`,
        )
        .join(" ");
  } else if (askOnly) {
    content = `<p><span class="badge">${t("當地分類待確認", "Local sorting rule unconfirmed")}</span></p>
      <p class="disposal-instruction">${wasteText(local(r.instructions))}</p>${sortingContact()}
      <p><a href="${url(r.source_url)}">${esc(areaName(city()))} · ${t("當地分類指引", "Local sorting guide")}</a></p>`;
  } else if (r) {
    const source = r.catalog_evidence || r;
    const choice = activeGuide.choices.get(r.guide_choice);
    const national = r.guide_choice?.startsWith("national-");
    const confirm = r.guide_choice === "local-confirmation";
    const basis = source.scope_source_item ? t("依市府品項適用範圍判定", "Covered by the municipal entry for this type of item")
      : confirm ? t("請向當地清潔隊確認", "Confirm with the local cleaning team")
      : national ? t("依全國指引或回收方案", "From nationwide guidance")
      : !choice && r.catalog_relation === "evidence-only" ? t("地方品項說明", "From the municipal item guidance")
      : !choice ? t("當地品項規則", "Local item rule")
      : r.listed ? t("地方資料明列", "Listed by the local authority")
      : t("依當地分類指引判定", "Inferred from the local guide");
    let reason = esc(basis);
    if (choice && !confirm) {
      const steps = [local(choice.label)];
      let parent = activeGuide.choices.get(choice.parent);
      while (parent) {
        steps.unshift(local(parent.label));
        parent = activeGuide.choices.get(parent.parent);
      }
      const entry = national ? wasteText(local(choice.label))
        : `<a data-sort-step="${esc(choice.id)}" href="${esc(route("guide", { ...context(), step: choice.id }))}">${wasteText(steps.join(" › "))}</a>`;
      reason += t(` · 「${wasteText(local(item.names))}」符合「${entry}」。`, ` · ${wasteText(local(item.names))} falls under “${entry}”.`);
    }
    verdict = `<p><span class="badge">${ruleVerdict(r.catalog_relation === "agreement" && (source.official_status || source.official_category) ? source : r)}</span></p><p class="disposal-instruction">${wasteText(local(r.instructions))}</p>`;
    content = `<p class="verdict-basis">${reason}</p>`;
    const prior = r.item_evidence;
    if (prior && ![local(r.instructions), local(source.instructions)].includes(local(prior.instructions)))
      content += `<p class="catalog-instructions"><strong>${t("地方品項說明", "Local item instructions")}</strong> · ${wasteText(local(prior.instructions))}</p>`;
    if (r.catalog_evidence && local(source.instructions) !== local(r.instructions))
      content += `<p class="catalog-instructions"><strong>${t("市府交付說明", "Municipal handling instructions")}</strong> · ${wasteText(local(source.instructions))}</p>`;
    if (state.lang === "en" && source.source_language_note)
      content += `<p class="source-instructions" lang="zh-Hant-TW">${wasteText(source.instructions[zh])}</p>`;
    if (source.source_name && source.source_name !== item.names[zh]) {
      const label = source.scope_source_kind === "guide" ? t("地方分類指引", "Municipal sorting guide")
        : source.scope_source_kind === "authored" ? t("地方規則品項", "Local rule for") : t("市府品名", "City entry");
      content += `<p>${label} · <span lang="zh-Hant-TW">${esc(source.source_name)}</span></p>`;
    }
    if (plan.steps) content += handoffSteps(item, plan.steps, r.days);
    const localGuide = helpLink();
    const consultUrl = r.action_kind === "consult" && r.action_url !== r.source_url && r.action_url !== localGuide
      ? r.action_url : undefined;
    const evidenceLinks = [...(r.source_links || [])];
    if (prior) evidenceLinks.push(...(prior.source_links || []),
      {url: prior.source_url, label: t("地方品項依據", "Local item guidance")});
    if (r.catalog_evidence) {
      evidenceLinks.push(...(source.source_links || []),
        {url: source.source_url, label: t("市府物品目錄", "Municipal item directory")});
      if (source.action_kind !== "pickup" && source.action_url !== source.source_url && source.action_url !== r.action_url)
        evidenceLinks.push({url: source.action_url, label: t("市府提供的交付管道", "Handoff service listed by the municipality")});
    }
    const sourceLinks = [...new Map(evidenceLinks.map(link => [link.url, link])).values()]
      .filter(link => link.url !== consultUrl && link.url !== r.source_url);
    if (sourceLinks.length) content += `<ul class="source-links">${sourceLinks.map(link =>
      `<li><a href="${url(link.url)}">${esc(link.label)} ↗</a></li>`).join("")}</ul>`;
    const matched = matchedItemTags(item, r, choice);
    const shared = choice && !r.listed && !matched.length ? (choice.tags || []).filter(tag => (item.tags?.includes(tag) || item.materials?.includes(tag))) : [];
    content += renderTags("matched", matched) + renderTags("shared", shared);
    content += choice ? renderTags("guide", choice.tags?.filter(tag => !matched.includes(tag) && !shared.includes(tag))) : renderTags("rule", r.tags);
    if ((national || r.action_kind === "consult") && localGuide !== r.source_url && !sourceLinks.some(link => link.url === localGuide))
      content += `<p><a href="${url(localGuide)}">${esc(areaName(city()))} · ${t("當地分類指引", "Local sorting guide")}</a></p>`;
    if (r.stream === "check" && !r.official_status && !r.official_category) content += recyclingHelpline();
    if (plan.notice) content += `<p class="notice">${wasteText(local(plan.notice.note))} <a href="${url(plan.notice.source)}">${t("官方調整公告", "Official schedule notice")} ↗</a>${sourceDates(plan.notice.source)}</p>`;
    if (plan.serviceScope) content += `<p>${wasteText(local(plan.serviceScope))}</p>`;
    content += `<div class="actions">`;
    if (wearableClothingRule(r, item.tags)) content += clothingBinLink();
    content += pickupLinks(item, pickupService(r), r.days, plan);
    if (consultUrl) {
      const publishedLabel = r.source_links?.find(link => link.url === consultUrl)?.label;
      const label = t(publishedLabel || "查詢交付單位", "Find the handoff service");
      content += `<a class="button" href="${url(consultUrl)}">${esc(label)} ↗</a>`;
    } else if (r.action_kind === "booking" && r.stream === "bulky" && bulkyUrl)
      content += `<a class="button primary" href="${bulkyUrl}">${wasteText(t("查看大型廢棄物預約方式", "See bulky waste pickup options"))}</a>`;
    else if (!["consult", "components"].includes(r.action_kind))
      content += `<a class="button" href="${url(r.action_url)}">${r.action_kind === "booking" ? t("預約清運 ↗", "Book collection ↗") : r.action_kind === "dropoff" ? t("官方交付指引 ↗", "Official handover guidance ↗") : t("官方清運服務 ↗", "City collection service ↗")}</a>`;
    content += `</div>
        <details class="item-sources"><summary>${t("資料來源", "Sources")}</summary><p class="source-line"><a href="${url(r.source_url)}">${national ? t("全國指引或回收方案來源", "Nationwide guidance or take-back program") : t("官方分類依據", "Municipal guidance")}</a>${sourceDates(r.source_url)}
        ${plan.source && plan.source !== r.source_url ? `<a href="${url(plan.source)}">${t("收運日資料來源", "Pickup schedule source")}</a>${sourceDates(plan.source)}` : ""}</p></details>`;
    content += referencePhotos(item, source, city());
  } else {
    content = `<p>${t("此地尚無這項物品的專屬指引。", "Local item rule unavailable.")}</p>`;
    if (bulkyType && bulkyUrl)
      content += `<p><a class="button" href="${bulkyUrl}">${t("查看當地大型物品處理方式", "Check local bulky-item options")}</a></p>`;
  }
  if (!askOnly) content = verdict ? verdict + pickupLine + content : content + pickupLine;
  const members = guide.item_members?.[item.id];
  const choices = members || typeChoices(item, records, pickup);
  if (choices.length) {
    const links = choices.map(id => {
      const name = local(itemMap.get(id).names);
      const label = !members && id === "plastic-drink-cup"
        ? t("外帶塑膠飲料杯", "Plastic takeaway drink cup") : name;
      const href = route("guide", {...context(), item: id, query: name, condition: "", step: "", tag: "", category: ""});
      return `<li><a href="${esc(href)}">${wasteText(label)}</a></li>`;
    });
    const label = members ? t("選擇個別物品", "Choose an individual item") : chooseTypeLabel();
    if (!members)
      content = `<details><summary>${t("其他材質或無法辨識？", "Another material or unsure?")}</summary>${content}</details>`;
    else if (r?.guide_choice === "local-confirmation" && !r.catalog_evidence) content = "";
    content = `<nav class="${members ? "group-members" : "item-variants"}" aria-label="${label}"><strong>${label}</strong><ul>${links.join("")}</ul></nav>` + content;
  }
  const suggest = (askOnly || !records.length) && !cityCatalogs.get(state.area)?.failed && !members;
  if (suggest) content = '<div class="municipal-suggestion" aria-live="polite"></div>' + content;
  const photoAreaIds = guide.item_photo_areas[item.id] || [];
  const photoAreas = guide.areas.filter(area => photoAreaIds.includes(area.id) &&
    (area.id !== state.area || !r));
  if (photoAreas.length) content += '<div class="item-photo-examples"></div>';
  const namedAreas = guide.named_item_areas[item.id] || [];
  const comparisonAreas = guide.areas.filter(area => area.id !== state.area && namedAreas.includes(area.id));
  if (comparisonAreas.length)
    content += `<details class="item-sources municipal-comparison"><summary>${t("其他縣市如何分類這項物品", "How other municipalities sort this item")}</summary><div aria-live="polite">${t("載入中…", "Loading…")}</div></details>`;
  const objectId = objectByForm.get(item.id);
  if (objectId && guide.objects[objectId].forms.length > 1) content += `<p>${objectLink(objectId)}</p>`;
  const parts = guide.form_properties[item.id]?.components || {};
  content += renderTags("material", item.materials);
  for (const [part, materialIds] of Object.entries(parts))
    content += `<p>${esc(local(guide.component_labels[part]))} · ${materialIds.map(id => esc(local(guide.materials[id]))).join(" / ")}</p>`;
  content += renderTags("item", item.tags);
  const sourcePath = "data/items/" + encodeURIComponent(item.id) + ".toml";
  const editUrl = guide.repository
    ? "https://github.com/" + guide.repository + "/edit/HEAD/" + sourcePath
    : "./" + sourcePath;
  if (guide.authored_item_ids.includes(item.id))
    content += `<a class="meta" href="${esc(editUrl)}">${guide.repository ? t("改善這筆資料", "Edit this item") : t("查看詞條原始資料", "View dictionary entry")}</a>`;
  $("answer").innerHTML =
    `<article class="detail"><div class="row"><span class="smallcap">${icon("pin")} ${esc(areaName(city()))}</span><button data-close="1" aria-label="${t("關閉詳情", "Close details")}">×</button></div><h2 tabindex="-1">${wasteText(local(item.names))}</h2><small>${wasteText(item.names[t("en", zh)])}</small>${content}</article>`;
  const comparison = $("answer").querySelector(".municipal-comparison");
  // Source record IDs and residual choices are specific to the selected catalog.
  const condition = state.condition === "other-condition" || state.condition.startsWith("source-") ? "" : state.condition;
  const date = state.date;
  const otherRules = new Map();
  const rulesFor = area => {
    if (!otherRules.has(area.id))
      otherRules.set(area.id, otherMunicipalRules(item, area, namedAreas.includes(area.id), date, condition));
    return otherRules.get(area.id);
  };
  comparison?.addEventListener("toggle", () => fillMunicipalComparison(comparison, item, comparisonAreas, condition, rulesFor), { once: true });
  if (suggest) {
    const panel = $("answer").querySelector(".municipal-suggestion");
    Promise.all(guide.areas.filter(area => area.id !== state.area).map(rulesFor)).then(groups => {
      if (!panel.isConnected) return;
      const result = unanimousDisposal(groups);
      if (!result) {
        panel.remove();
        return;
      }
      panel.innerHTML = `<p><strong>${t("建議分類", "Suggested sorting")} · ${wasteLabel(result.stream)}</strong><br>${t(
        `其他有適用指引的 ${result.count} 個縣市均採此分類。交付前請向當地清潔隊確認。`,
        `All ${result.count} other municipalities with applicable guidance agree. Confirm with your local cleaning team before disposal.`)}</p>`;
    });
  }
  const article = $("answer").firstElementChild;
  article.addEventListener("error", event => {
    if (event.target.matches(".reference-photos img")) event.target.hidden = true;
  }, true);
  const examples = article.querySelector(".item-photo-examples");
  if (examples) fillPhotoExamples(examples, item, photoAreas);
}
function regionalDirectory(key, language) {
  const members = items.filter(item => Object.keys(item[key] || {}).length)
    .sort((a, b) => local(a.names).localeCompare(local(b.names), state.lang));
  const rows = members.map(item => {
    const names = Object.entries(item[key]).map(([headword, readings]) =>
      `<strong lang="${key === "hakka" ? "hak" : "nan"}">${esc(headword)}</strong> ${readings.map(esc).join(" / ")}`);
    return `<li><a href="${esc(route("guide", {item: item.id, query: local(item.names), district: state.district}))}">${wasteText(local(item.names))}</a> · ${names.join(" · ")}</li>`;
  });
  return `<details class="item-sources" data-regional-list="${key}"><summary>${language} (${members.length})</summary><ul>${rows.join("")}</ul></details>`;
}

function renderInstallGuide(title) {
  const home = esc(route("home", {district: state.district}));
  $("install-page").innerHTML = `
    <h1 class="page-title">${title}</h1>
    <p>${t("加入後，點一下手機主畫面上的圖示，就能開啟「愛麗絲，小等一下！」。", "Once added, tap the Elise, Wait! icon on your home screen to open the app.")}</p>
    <section class="panel">
      <h2>iPhone · Safari</h2>
      <ol>
        <li>${t(`用 Safari 開啟<a href="${home}">愛麗絲，小等一下！首頁</a>。`, `Open the <a href="${home}">Elise, Wait! home page</a> in Safari.`)}</li>
        <li>${t("點選「分享」（方框加向上箭頭）。如果工具列沒有這個按鈕，請從選單中選擇「分享」。", "Tap Share (the square with an upward arrow). If it’s hidden, open the toolbar menu and choose Share.")}</li>
        <li>${t("向下捲動並選擇「加入主畫面」。若有「以網頁 App 打開」選項，請將它開啟。", "Scroll down and choose Add to Home Screen. Enable Open as Web App if it appears.")}</li>
        <li>${t("點選「新增」。", "Tap Add.")}</li>
      </ol>
    </section>
    <section class="panel">
      <h2>Android · Chrome</h2>
      <ol>
        <li>${t(`用 Chrome 開啟<a href="${home}">愛麗絲，小等一下！首頁</a>。`, `Open the <a href="${home}">Elise, Wait! home page</a> in Chrome.`)}</li>
        <li>${t("點選網址列旁的「更多」選單（⋮），然後選擇「加到主畫面」或「安裝並建立捷徑」。", "Tap the three-dot menu (⋮) beside the address bar and choose Add to Home screen or Install and create shortcut.")}</li>
        <li>${t("點選「安裝」。如果畫面顯示「建立捷徑」，請選擇該項目，再點選「新增」。", "Choose Install. If Chrome offers Create shortcut instead, select it and tap Add.")}</li>
      </ol>
    </section>`;
}

function renderCredits() {
  $("credits").innerHTML = `<h1>${t("資料來源與授權", "Sources & licenses")}</h1>
    <section id="source-directory"></section>
    <article class="credit"><h3>${t("清潔隊聯絡電話", "Local cleaning team phone numbers")}</h3>
      <p>${t("環境部資源循環署", "Resource Circulation Administration, Ministry of Environment")} · 2026-11</p>
      <a href="${url(cleaningTeamDirectory)}">${t("全國各縣市清潔隊資料", "Nationwide cleaning team directory")}</a> · <a href="https://data.gov.tw/license">OGDL 1.0</a></article>
      <article class="credit"><h3>${t("注音資料", "Zhuyin readings")}</h3>數位發展部，CNS11643中文標準交換碼全字庫網站 · <a href="https://www.cns11643.gov.tw/">CNS11643 · 2026-10/11</a> · <a href="https://www.cns11643.gov.tw/pageView.jsp?ID=59&SN=&lang=en">OGDL 1.0</a></article>
      <article class="credit"><h3>${t("台語與客語讀音", "Taiwanese and Hakka readings")}</h3>
      <p>${t("教育部", "Ministry of Education")} · <a href="https://sutian.moe.edu.tw/zh-hant/siongkuantsuguan/">臺灣台語常用詞辭典</a> · <a href="https://hakkadict.moe.edu.tw/resource_download/">臺灣客語辭典</a> · <a href="https://creativecommons.org/licenses/by-nd/3.0/tw/">CC BY-ND 3.0 TW</a></p>
      <p><a href="https://github.com/${esc(guide.repository || "dklassic/EliseWait")}/blob/HEAD/docs/item-search.md#regional-vocabulary-survey">${t("品項詞彙調查與來源", "Item vocabulary survey and sources")}</a></p>
      <p>${t("客家委員會", "Hakka Affairs Council")} · <a href="https://elearning.hakka.gov.tw/hakka/files/downloads/508.pdf#page=177">${t("四縣腔基本詞彙（蘋果）", "Basic Sixian Hakka vocabulary (apple)")}</a></p>
      <p>${t("以字音推測的搜尋結果也參考教育部的", "Character-based search suggestions also use the Ministry’s")} <a href="https://hakkadict.moe.edu.tw/name_search/">${t("客語姓名查詢", "Hakka character readings")}</a>${t("。", ".")}</p>
      ${regionalDirectory("taiwanese", t("已核對台語讀音的品項", "Items with verified Taiwanese readings"))}
      ${regionalDirectory("hakka", t("已核對客語讀音的品項", "Items with verified Hakka readings"))}</article>
      <article class="credit"><h3>${t("地圖", "Maps")}</h3><a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a> · <a href="./vendor/LICENSE">Leaflet 1.9.4 · BSD-2-Clause</a> · <a href="./vendor/markercluster/LICENSE">Leaflet.markercluster 1.5.3 · MIT</a></article>`;
  showSourceDirectory($("source-directory"), guide.areas);
}
async function boot() {
  await init();
  const [data, index] = await Promise.all([
    json("./data/guide.json"),
    json("./data/search.json"),
  ]);
  guide = data;
  guide.tags = {...guide.tags, ...guide.materials};
  setSourceRecords(data.source_records);
  items = index.items;
  sharedMap = new Map([...items, ...guide.source_groups].map(item => [item.id, item]));
  objectByForm = indexObjects(guide.objects);
  objectsByName = new Map();
  for (const [id, object] of Object.entries(guide.objects)) {
    if (object.forms.length === 1 && Object.entries(object.names).every(([lang, name]) => sharedMap.get(object.forms[0]).names[lang] === name)) continue;
    const chooserNames = sharedMap.get(object.chooser)?.names || {};
    for (const name of new Set([...Object.values(object.names), ...Object.values(chooserNames)])) {
      const key = groupNameKey(name);
      if (!objectsByName.has(key)) objectsByName.set(key, []);
      objectsByName.get(key).push(id);
    }
  }
  membersByName = new Map();
  for (const [group, members] of Object.entries(guide.item_members)) {
    for (const name of Object.values(sharedMap.get(group).names)) {
      const key = groupNameKey(name);
      if (!membersByName.has(key)) membersByName.set(key, new Set());
      for (const member of members) membersByName.get(key).add(member);
    }
  }
  dictionary = new Dictionary(JSON.stringify(index));
  document
    .querySelectorAll("[data-icon]")
    .forEach((e) => (e.innerHTML = icon(e.dataset.icon)));
  $("language").onclick = () => {
    state.lang = t("en", zh);
    if (disposePicker) {
      pickerDraft = $("home-point-input") ? {coordinateText: $("home-point-input").value, addressQuery: $("home-point-address").value}
        : { area: $("location-area").value, district: $("location-district").value };
      const {params} = readRoute();
      params.set("lang", state.lang);
      history.replaceState(null, "", "#" + state.view + "?" + params);
      applyRoute();
      $("language").focus();
      return;
    }
    change(state.view, context());
  };
  $("query").addEventListener("compositionstart", () => {
    composing = true;
  });
  $("query").addEventListener("compositionend", () => {
    composing = false;
    searchChanged();
  });
  $("query").oninput = (e) => {
    if (!composing && !e.isComposing) searchChanged();
  };
  $("search-form").onsubmit = (e) => {
    e.preventDefault();
    if (!composing) {
      searchChanged();
      $("matches").scrollIntoView({ block: "nearest" });
    }
  };
  $("answer").onsubmit = (event) => {
    const form = event.target;
    if (form.id !== "subdivision-form") return;
    event.preventDefault();
    const value = new FormData(form).get("location")?.trim();
    if (value) change("guide", { ...context(), [form.dataset.key]: value });
  };
  $("answer").onchange = (event) => {
    if (event.target.id === "object-material") change("guide", {...context(), material: event.target.value});
  };
  $("browse").onchange = (event) => {
    if (event.target.id === "browse-material") change("guide", {...context(), material: event.target.value});
    if (event.target.id === "browse-tag") location.hash = browseTagUrl(event.target.value);
  };
  $("guide").onclick = (e) => {
    const node = e.target.closest("button");
    if (!node) return;
    const d = node.dataset;
    if (d.retryCatalog) {
      cityCatalogs.delete(state.area);
      renderGuide();
      return;
    }
    if (d.clear) {
      $("query").value = "";
      searchChanged();
      $("query").focus();
    }
    if (d.item) {
      change("guide", { ...context(), item: d.item, condition: d.itemCondition || "", step: "" });
    }
    if (d.condition) change("guide", { ...context(), condition: d.condition });
    if (d.close) change("guide", { ...context(), item: "", object: state.item ? state.object : "", condition: "", step: "" });
    if (d.more) {
      const shown = $("matches").querySelectorAll("[data-item]").length;
      showAll = true;
      renderGuide();
      $("matches").querySelectorAll("[data-item]")[shown]?.focus();
    }
    if (d.category)
      change("guide", {
        ...context(),
        category: state.category === d.category ? "" : d.category,
        item: "",
        query: "",
        condition: "",
      });
  };
  $("schedule-page").addEventListener("change", renderHeader);
  $("bulky-page").addEventListener("change", renderHeader);
  $("places").addEventListener("clothing-filters-changed", renderHeader);
  $("skip").onclick = (event) => {
    event.preventDefault();
    $("content").focus();
  };
  window.addEventListener("storage", event => {
    if (state.view === "reminders" && !disposePicker && ["tw-guide-pickup-push", "tw-guide-reminders", null].includes(event.key))
      $("reminders-page").dispatchEvent(new Event("refresh"));
    if (state.view === "saved-stops" && !disposePicker && ["tw-guide-stops", null].includes(event.key))
      $("saved-stops-page").dispatchEvent(new Event("refresh"));
    if (state.view !== "home" || disposePicker) return;
    if (event.key === "tw-guide-stops" && $("nearby-back")) {
      refreshSavedStopButtons($("home-nearby-results"));
    } else if (event.key === "tw-guide-home-point" || event.key === "tw-guide-stops" || event.key === null) {
      showDatedView();
    }
  });
  document.addEventListener("visibilitychange", checkServiceDate);
  window.addEventListener("pageshow", checkServiceDate);
  window.addEventListener("hashchange", applyRoute);
  applyRoute();
  if ("serviceWorker" in navigator)
    navigator.serviceWorker.register("./sw.js").catch(() => {});
}
boot().catch((err) => {
  let problem = document.createElement("p");
  problem.className = "error";
  problem.setAttribute("role", "alert");
  problem.textContent =
    "指南載入失敗，請重新整理。 Unable to load the guide. Please reload. " +
    err.message;
  document.body.prepend(problem);
});
