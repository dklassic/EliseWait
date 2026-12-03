import { wasteText } from "./waste-types.js";
import { $, areaName, esc, json, local, route, state, t, url } from "./common.js";
import { sourceDates } from "./provenance.js";

const services = new Map();

function introduction(area) {
  return `<p class="bulky-location"><a href="${esc(route("home", {district: state.district}))}">${t("首頁", "Home")}</a> / ${esc(areaName(area))}</p>
    <h1>${wasteText(t("大型廢棄物清運", "Bulky waste pickup"))}</h1>`;
}

function districtPicker(channels, district) {
  const names = new Map();
  for (const entry of channels) {
    if (entry.district) names.set(entry.district, entry.district_en || entry.district);
  }
  if (!names.size) return "";
  const options = [...names].map(([name, en]) => ({
    value: name,
    text: state.lang === "en" && en !== name ? en + " · " + name : name,
  })).sort((a, b) => a.text.localeCompare(b.text, state.lang));
  return `<label class="bulky-picker">${t("收運地區", "Pickup district")}
    <select id="bulky-district"><option value="">${t("選擇鄉鎮市區", "Select a district or township")}</option>
    ${options.map(({ value, text }) => `<option value="${esc(value)}"${value === district ? " selected" : ""}>${esc(text)}</option>`).join("")}</select></label>`;
}

function contactLink(entry) {
  let action, target;
  if (entry.kind === "phone") {
    target = esc(entry.target);
    const number = (entry.phone_display || entry.target.slice(4).replace(/^\+886-?/, "0"))
      .replace(/\s*(?:;ext=|分機|轉|#)\s*(?=\d)/i, t(" 分機 ", " ext. "));
    action = t("撥打 ", "Call ") + esc(number);
  } else {
    target = url(entry.target);
    action = {
      online: t("線上申請", "Apply online"),
      in_person: t("臨櫃辦理地點", "Office details"),
      directory: t("官方說明", "Official guidance"),
    }[entry.kind];
  }
  return `<a class="button${entry.kind === "directory" ? "" : " primary"}" href="${target}">${action}</a>`;
}

function contacts(entries) {
  const groups = new Map();
  for (const entry of entries) {
    const key = JSON.stringify([entry.district, entry.kind, local(entry.label), local(entry.detail)]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(entry);
  }
  return [...groups.values()].map((group) => {
    const [entry] = group;
    return `<article class="bulky-contact" data-kind="${esc(entry.kind)}">
      <h3>${wasteText(local(entry.label))}</h3><p>${wasteText(local(entry.detail))}</p>
      ${group.map(contactLink).join(" ")}</article>`;
  }).join("");
}

function guidance(record, scope) {
  const action = record.action_url;
  const link = action?.startsWith("tel:") ? esc(action) : action ? url(action) : "";
  return `<div class="bulky-contact">
    <strong>${wasteText(scope)}</strong><p>${wasteText(local(record.guidance))}</p>
    ${action ? `<a href="${link}">${wasteText(local(record.action_label))}</a>` : ""}
    <details class="bulky-sources"><summary>${t("資料來源", "Source")}</summary>
      <a href="${url(record.source_url)}">${t("官方說明", "Official guidance")}</a>${sourceDates(record.source_url)}</details></div>`;
}

function showItemGuidance(service, area, district) {
  const item = service.item_types?.find((entry) => entry.id === state.category);
  const rules = (service.item_rule || []).filter((r) =>
    r.type === item?.id && (!r.district || !district || r.district === district));
  const localGuidance = rules.map((rule) => {
    let scope = areaName(area);
    if (rule.district) {
      const channel = service.channel.find((entry) => entry.district === rule.district);
      scope = t(rule.district, channel?.district_en || rule.district);
    }
    return guidance(rule, scope);
  });
  if (item?.guidance) localGuidance.push(guidance(item, t("全臺適用", "Across Taiwan")));
  if (item && !localGuidance.length)
    localGuidance.push(`<p class="bulky-note">${t("當地收運規定待確認，請洽清潔隊。", "Local rules unverified. Ask your cleaning team.")}</p>`);
  $("bulky-item-guidance").innerHTML = localGuidance.join("");
  const separate = item?.separate_service === true ||
    rules.some((r) => r.separate_service && (!r.district || r.district === district));
  $("bulky-methods").hidden = separate;
  $("bulky-household-advice").hidden = separate;
  $("bulky-district-field").hidden = item?.separate_service === true;
  const eligibility = $("bulky-eligibility");
  if (eligibility) eligibility.hidden = separate;
}

function itemPicker(service) {
  if (!service.item_types?.length) return "";
  const options = service.item_types.map((item) =>
    `<option value="${esc(item.id)}"${item.id === state.category ? " selected" : ""}>${esc(local(item.name))}</option>`);
  return `<label class="bulky-picker">${t("物品種類", "Item type")}
    <select id="bulky-item-type"><option value="">${t("請選擇", "Select an item")}</option>
      ${options.join("")}</select></label>`;
}

function sourceLinks(service, available) {
  const links = [...new Set([...service.sources, ...available.map(c => c.source_url).filter(Boolean)])];
  return links.map(link => {
    const action = service.channel.find(c => c.target === link);
    const contacts = service.channel.some(c => c.source_url === link && c.kind === "phone");
    const label = action ? local(action.label) : contacts
      ? t("清潔隊聯絡方式", "Cleaning team contacts")
      : t("清運說明", "Pickup guidance");
    return `<li><a href="${url(link)}">${wasteText(label)}</a> · ${esc(new URL(link).hostname)}${sourceDates(link)}</li>`;
  }).join("");
}

function renderService(service, area) {
  const channels = service.channel;
  const district = channels.some((c) => c.district === state.district) ? state.district : "";
  const selected = channels.filter((c) => district && c.district === district);
  const general = channels.filter((c) => !c.district && !c.exclude_districts?.includes(district));
  const available = [...selected, ...general];
  const online = available.filter((c) => c.kind === "online");
  const otherMethods = available.filter((c) => c.kind !== "online" && c.kind !== "directory");
  const directories = available.filter((c) => c.kind === "directory");
  const onlineElsewhere = !district && channels.some((c) => c.district && c.kind === "online");
  let onlineNote = "";
  if (!online.length)
    onlineNote = onlineElsewhere
      ? t("部分地區可線上申請，請選擇收運地區。", "Select a district for local online forms.")
      : t("線上申請管道待確認。", "Online booking unverified.");
  $("bulky-page").innerHTML = `<div class="bulky-heading">${introduction(area)}
    ${service.eligibility ? `<p id="bulky-eligibility">${wasteText(local(service.eligibility))}</p>` : ""}</div>
    <div class="bulky-layout">
      <section class="bulky-contacts" aria-labelledby="bulky-contact-title">
        <h2 id="bulky-contact-title">${t("預約與聯絡方式", "Booking and contacts")}</h2>
        ${itemPicker(service)}
        <div id="bulky-district-field">${districtPicker(channels, district)}</div>
        <div id="bulky-item-guidance" aria-live="polite"></div>
        <div id="bulky-methods" aria-live="polite">
          ${contacts(online)}
          ${contacts(otherMethods)}
          ${onlineNote ? `<p class="bulky-note">${onlineNote}</p>` : ""}
          ${contacts(directories)}
        </div>
      </section>
      <aside class="bulky-instructions" id="bulky-household-advice">
        <section><h2>${t("聯絡前準備", "Before booking")}</h2><p>${wasteText(local(service.prepare))}</p></section>
        <section><h2>${t("交付方式", "Pickup instructions")}</h2><p>${wasteText(local(service.pickup))}</p></section>
        <details class="bulky-sources"><summary>${t("官方依據", "Official sources")}</summary>
        <p>${t("查核日期", "Reviewed")} <time datetime="${esc(service.reviewed)}">${esc(service.reviewed)}</time></p>
        ${service.item_types_reviewed && service.item_types_reviewed !== service.reviewed
          ? `<p>${t("全臺物品指引查核日期", "National item guidance reviewed")} <time>${esc(service.item_types_reviewed)}</time></p>` : ""}
        <ul>${sourceLinks(service, available)}</ul></details>
      </aside>
    </div>`;
  showItemGuidance(service, area, district);
  const picker = $("bulky-district");
  if (picker) picker.onchange = () => {
    state.district = picker.value;
    history.replaceState(null, "", route("bulky", { district: state.district, category: state.category }));
    renderService(service, area);
    $("bulky-district").focus();
  };
  const item = $("bulky-item-type");
  if (item) item.onchange = () => {
    state.category = item.value;
    history.replaceState(null, "", route("bulky", { district, category: state.category }));
    showItemGuidance(service, area, district);
  };
}

export async function showBulky(guide, area) {
  const page = $("bulky-page");
  if (!guide.bulky_areas?.includes(area.id)) {
    page.innerHTML = `${introduction(area)}<p>${t("預約方式待確認。受理品項、費用及交付地點請洽當地清潔隊。", "Booking details unverified. Ask your cleaning team about items, fees and pickup location.")}</p>`;
    return;
  }
  if (!services.has(area.id)) {
    page.innerHTML = `${introduction(area)}<p role="status">${t("載入聯絡方式中…", "Loading contact options…")}</p>`;
    services.set(area.id, json("./data/bulky/" + area.id + ".json"));
  }
  const request = services.get(area.id);
  try {
    const service = await request;
    if (state.view === "bulky" && state.area === area.id) renderService(service, area);
  } catch {
    if (services.get(area.id) === request) services.delete(area.id);
    if (state.view !== "bulky" || state.area !== area.id) return;
    page.innerHTML = `${introduction(area)}<p role="alert">${t("無法載入聯絡資料。", "The contact details could not be loaded.")}</p>
      <button type="button" id="bulky-retry">${t("重試", "Try again")}</button>`;
    $("bulky-retry").onclick = () => showBulky(guide, area);
  }
}
