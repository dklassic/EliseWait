// A resident can look up a printed junction without changing the scheduled stop or its live matcher.
import {esc, t, url} from "./common.js";
import {lookupPosition} from "./location-boundaries.js";

const host = "https://api.nlsc.gov.tw/";
const catalog = "https://data.gov.tw/dataset/167920";
const name = value => (value || "").normalize("NFKC").trim().replaceAll("台", "臺");
const road = /^[\p{Script=Han}0-9]{1,16}?(?:大道|路|街)(?:[一二三四五六七八九十0-9]+段)?(?:[0-9]+巷)?(?:[0-9]+弄)?$/u;
const sections = ["", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];
const roadName = value => name(value).replace(/([0-9]+)段/g, (section, digit) => sections[Number(digit)] ? sections[Number(digit)] + "段" : section);
const routeInstructions = /號|對面|右轉|左轉|轉進|回轉|沿線|沿路|經過|旁邊|[路街巷弄段口0-9][至到往]/u;
const junctionEnd = /(?:交叉路口|交叉口|交會處|十字路口|口)$/u;

// Only complete road pairs and the mouth of an explicitly numbered lane have a precise lookup.
export function junctionStreets(stop, areaId) {
  if (Number.isFinite(stop.lat) || Number.isFinite(stop.lon) || !stop.addr || stop.time_basis === "superseded" ||
      ["segment", "locality"].includes(stop.visit_kind)) return null;
  if (!stop.district && !["hsinchu-city", "chiayi-city"].includes(areaId)) return null;
  const address = roadName(stop.addr).replaceAll(/\s+/g, "");
  if (routeInstructions.test(address) || !junctionEnd.test(address)) return null;
  const pair = address.replace(junctionEnd, "");
  const parts = pair.split(/[與及、/&]/u);
  if (parts.length === 2) {
    // "中山路與民生街路口" uses an extra 路 before 口.
    if (/(?:街|路|巷|弄|段)路$/.test(parts[1])) parts[1] = parts[1].slice(0, -1);
    return parts.every(s => road.test(s)) && parts[0] !== parts[1] ? parts : null;
  }
  if (parts.length !== 1) return null;
  const options = [];
  for (let i = 1; i < pair.length; i++) {
    const first = pair.slice(0, i), second = pair.slice(i);
    if (road.test(first) && road.test(second) && first !== second) options.push([first, second]);
  }
  if (options.length === 1) return options[0];
  const lane = pair.match(/^(.*?)([0-9]+[巷弄])$/u);
  return !options.length && lane && road.test(lane[1]) && road.test(pair) ? [lane[1], pair] : null;
}

export function ministryJunction(area, district, card) {
  const info = card[4];
  if (info?.local || info?.variants || info?.prefer_local) return null;
  const cityIndex = ["hsinchu-city", "chiayi-city"].includes(area.id) && name(district) === name(area.name_zh) + "環保局";
  const stop = {addr:card[1], district:cityIndex ? "" : district};
  const streets = junctionStreets(stop, area.id);
  return streets ? {district:stop.district, streets} : null;
}

async function records(path, root, tag, signal) {
  const response = await fetch(host + path, {credentials:"omit", referrerPolicy:"no-referrer", signal});
  if (!response.ok) throw Error("Junction service unavailable");
  const xml = new DOMParser().parseFromString(await response.text(), "application/xml");
  if (xml.documentElement.tagName !== root) throw Error("Unexpected junction response");
  return [...xml.documentElement.children].map(el => {
    if (el.tagName !== tag) throw Error("Unexpected junction record");
    return Object.fromEntries([...el.children].map(field => [field.tagName, field.textContent.trim()]));
  });
}

async function resolveJunction(area, district, streets, signal) {
  const counties = await records("other/ListCounty", "countyItems", "countyItem", signal);
  const found = counties.filter(row => name(row.countyname) === name(area.name_zh));
  if (found.length !== 1 || !/^[A-Z]$/.test(found[0].countycode)) return null;
  const county = found[0].countycode;
  const towns = await records("other/ListTown1/" + county, "townItems", "townItem", signal);
  const selected = district ? towns.filter(town => name(town.townname) === name(district)) : towns;
  if (!selected.length || (district ? selected.length !== 1 : selected.length > 3)) return null;
  const points = new Map();
  for (const town of selected) {
    if (!/^[A-Z][0-9]{2}$/.test(town.towncode01)) return null;
    const matches = [];
    for (const [first, second] of [streets, [streets[1], streets[0]]]) {
      const path = "idc/ListRoadCross/" + county + "/" + town.towncode01 + "/" + encodeURIComponent(first);
      const list = await records(path, "crossRoads", "crossRoad", signal);
      const side = new Set();
      for (const row of list.filter(r => roadName(r.name) === second)) {
        const lon = Number(row.x), lat = Number(row.y);
        if (!row.x || !row.y || !Number.isFinite(lon) || !Number.isFinite(lat) ||
            lon < 116 || lon > 124 || lat < 20 || lat > 27) return null;
        const at = await lookupPosition(lat, lon);
        if (at?.area !== area.id || at.district !== name(town.townname)) return null;
        const key = lon + "," + lat;
        side.add(key);
        points.set(key, {lat, lon, district:at.district});
      }
      matches.push(side);
    }
    if (matches[0].size !== matches[1].size || [...matches[0]].some(key => !matches[1].has(key))) return null;
  }
  return points.size === 1 ? [...points.values()][0] : null;
}

export const junctionControl = () => `<div data-junction-lookup><button type="button">${t("查詢路口位置", "Locate the named intersection")}</button>
  <p class="meta" role="status"></p></div>`;

export function bindJunctionLookup(panel, area, stop, streets, mark) {
  const section = panel.querySelector("[data-junction-lookup]");
  if (!section) return;
  const button = section.querySelector("button"), status = section.querySelector('[role="status"]');
  let inactive = false, pending;
  button.onclick = async () => {
    const request = new AbortController();
    pending = request;
    const timeout = setTimeout(() => request.abort(), 15000);
    button.disabled = true;
    status.textContent = t("正在查詢國土測繪中心路口資料…", "Looking up the intersection with the National Land Surveying and Mapping Center…");
    try {
      const point = await resolveJunction(area, stop.district, streets, request.signal);
      if (inactive) return;
      if (request.signal.aborted) throw Error("Timed out");
      if (!point) {
        status.textContent = t("無法確認單一路口位置，請依班表地址候車。", "A unique intersection could not be confirmed. Use the published stop address.");
        button.hidden = true;
        return;
      }
      const label = streets.join(t("與", " × "));
      mark(point, label);
      const directions = "https://www.google.com/maps/dir/?api=1&travelmode=walking&destination=" + point.lat + "," + point.lon;
      status.innerHTML = esc(t(`${label}的路口參考位置。候車位置請依班表所列路側。`,
        `Intersection reference for ${label}. Use the published stop description for the pickup side.`)) +
        ` <a href="${url(directions)}">${t("步行至路口", "Walk to the intersection")} ↗</a> · <a href="${url(catalog)}">${t("內政部國土測繪中心", "National Land Surveying and Mapping Center")}</a>`;
      button.hidden = true;
    } catch {
      if (inactive) return;
      status.textContent = t("暫時無法查詢路口位置。", "The intersection lookup is temporarily unavailable.");
      button.disabled = false;
    } finally {
      clearTimeout(timeout);
    }
  };
  return () => { inactive = true; pending?.abort(); };
}
