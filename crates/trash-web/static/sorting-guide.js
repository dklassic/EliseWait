import { wasteText } from "./waste-types.js";
import {areaName, esc, icon, local, route, state, t, url} from "./common.js";
import {sourceDates} from "./provenance.js";

const tagLabels = {
  item: ["物品標籤", "Item tags"],
  material: ["材質", "Materials"],
  rule: ["規則主題", "Rule topics"],
  guide: ["指引主題", "Guide topics"],
  matched: ["判定依據的標籤", "Tags used for this verdict"],
  shared: ["共同特徵", "Shared characteristics"],
  selector: ["適用的物品標籤", "Applies to items tagged"],
};

export function tagLinks(kind, slugs, registry, href) {
  const links = [...new Set(slugs)].filter(slug => local(registry?.[slug])).map(slug =>
    `<a class="tag-link" data-tag="${esc(slug)}" href="${esc(href(slug))}">${wasteText(local(registry[slug]))}</a>`);
  return links.length
    ? `<div class="tag-line" data-tags="${kind}"><span>${t(...tagLabels[kind])}</span>${links.join("")}</div>` : "";
}

export function isClothingBinQuery(query) {
  const term = query.normalize("NFKC").trim().toLowerCase().replace(/[\s-]+/g, " ");
  const chinese = term.replaceAll(" ", "").replace(/^附近的?/, "");
  if (/^(?:[舊旧]衣(?:服|物)?|衣物)(?:回收|捐贈)?(?:箱|桶|筒)?$/.test(chinese)) return true;
  const english = term.replace(/^nearby /, "").replace(/ (?:near me|nearby)$/, "");
  const clothing = english.match(/^(?:(?:old|used) )?(?:clothes|clothing)\b(.*)$/);
  if (!clothing) return false;
  const service = clothing[1].trim();
  return !service || /^(?:donation|collection|recycling)$/.test(service) ||
    /^(?:(?:donation|collection|recycling) )?(?:bins?|banks?|box(?:es)?|drop offs?)$/.test(service);
}

export function wearableClothingRule(rule, tags) {
  return rule?.condition === "wearable" && rule.stream === "recycling" && tags?.includes("wearable-clothes");
}

export function clothingBinLink() {
  const href = route("clothing-bins", {district: state.district});
  return `<a class="button" href="${esc(href)}">${icon("clothing")}${t("查找附近的舊衣回收箱", "Find nearby clothing bins")}</a>`;
}

// Choices are scoped to the current municipality. The search term never selects a branch.
export function sortingGuide(area, choices, stepUrl, localGuide, help, returnUrl, renderTags) {
  const current = choices.find(choice => choice.id === state.step);
  const children = choices.filter(choice => choice.parent === current?.id);
  const back = current ? stepUrl(current.parent || "start") : returnUrl;
  const source = current?.source_url;
  const action = current?.action;
  let nextPage = "";
  if (action === "bulky") {
    nextPage = esc(route("bulky", {district: current.action_district || state.district}));
  } else if (action === "trucks") {
    nextPage = area.schedule ? esc(route("trucks", {district: state.district, date: state.date,
      stream: current.pickup_stream})) : url(area.tracker_url);
  }
  return `<div class="sort-panel">
    <div class="row"><span class="smallcap">${esc(areaName(area))}</span>
      ${back ? `<a class="sort-back" data-sort-step href="${esc(back)}">${t("上一步", "Back")}</a>` : ""}</div>
    <h2 tabindex="-1" id="sort-question">${current ? wasteText(local(current.label)) : t("這是什麼類型的物品？", "What kind of item is it?")}</h2>
    ${current?.guidance ? `<p class="sort-guidance">${wasteText(local(current.guidance))}</p>` : ""}
    ${current ? renderTags("selector", [...(current.match_tags || []), ...(current.match_materials || [])]) + renderTags("guide", current.tags?.filter(tag => !current.match_tags?.includes(tag) && !current.match_materials?.includes(tag))) : ""}
    ${children.length ? `<ul class="sort-choices">${children.map(choice => `<li><a data-sort-step="${esc(choice.id)}" href="${esc(stepUrl(choice.id))}">${wasteText(local(choice.label))}</a></li>`).join("")}</ul>` : ""}
    ${nextPage ? `<a class="button primary" href="${nextPage}">${action === "bulky" ? wasteText(t("預約大型廢棄物", "Arrange bulky pickup")) : t("查收運站點", "Find a collection stop")}</a>` : ""}
    ${wearableClothingRule(current, current?.match_tags) ? clothingBinLink() : ""}
    <div class="sort-support">
      ${source && current.guidance ? `<details><summary>${t("資料來源", "Source")}</summary><a href="${url(source)}">${t("官方分類依據", "Official sorting rule")}</a>${sourceDates(source)}</details>` : ""}
      <details class="sort-help"><summary>${t("都不符合？", "None of these fit?")}</summary>
        <p><a href="${url(localGuide)}">${esc(areaName(area))} · ${t("官方分類查詢", "Official sorting guide")}</a></p>
        <p>${wasteText(t("全國資源回收專線", "Taiwan recycling helpline"))} <a href="tel:${esc(help.phone.replaceAll("-", ""))}">${esc(help.phone)}</a></p>
        <a href="${url(help.source_url)}">${t("專線來源", "Helpline source")}</a>${sourceDates(help.source_url)}
      </details>
    </div></div>`;
}
