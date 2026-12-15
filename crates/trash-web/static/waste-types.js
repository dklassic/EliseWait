import { esc, icon, streamName, t } from "./common.js";

export const materialOrder = ["garbage", "recycling", "food"];

// Keep the municipality's wording, including when a sentence names several streams.
const terms = {
  general: /不可回收(?:物品|物)?|一般垃圾|普通垃圾|\b(?:general|ordinary|residual|non-recyclable) (?:waste|garbage|trash|refuse)\b/gi,
  recycling: /資源回收(?:物|類)?|資源垃圾|可回收物|回收物|回收分類|\b(?:recycling|recyclables|recyclable materials)\b/gi,
  food: /(?:生熟|生|熟|養豬|堆肥)?廚餘|厨餘|\b(?:food|kitchen) (?:scraps?|waste)\b/gi,
  bulky: /(?:大型|巨大)(?:廢棄物|垃圾)|\bbulky (?:waste|items?|pickup|collection|refuse)\b/gi,
};
const mentions = new RegExp(Object.values(terms).map(pattern => "(" + pattern.source + ")").join("|"), "gi");
const keys = Object.keys(terms);

export function wasteLabel(key, text = streamName(key === "garbage" ? "general" : key)) {
  if (key === "garbage") key = "general";
  if (!Object.hasOwn(terms, key)) return esc(text);
  return `<span class="waste-type" data-waste-type="${key}">${icon(key)}${esc(text)}</span>`;
}

export function wasteText(value) {
  const text = String(value ?? "");
  let html = "", start = 0;
  for (const match of text.matchAll(mentions)) {
    html += esc(text.slice(start, match.index));
    html += wasteLabel(keys[match.slice(1).findIndex(Boolean)], match[0]);
    start = match.index + match[0].length;
  }
  return html + esc(text.slice(start));
}

export function pickupServiceLabel(key) {
  const services = {
    general: ["垃圾車", "Garbage truck"],
    recycling: ["資源回收車", "Recycling truck"],
    food: ["廚餘收集桶", "Food-scrap collection"],
  };
  return wasteLabel(key, t(...services[key]));
}
