// Only forms have disposal outcomes. An object is an independently named collection of forms.
import {esc, local, t} from "./common.js";

export function indexObjects(objects) {
  const byForm = new Map();
  for (const [id, object] of Object.entries(objects)) {
    for (const form of object.forms) byForm.set(form, id);
  }
  return byForm;
}

export function formMaterials(item, properties, parents = {}) {
  const components = Object.values(properties[item.id]?.components || {}).flat();
  const materials = new Set([...(item.materials || []), ...components]);
  for (const id of materials) if (parents[id]) materials.add(parents[id]);
  return [...materials];
}

export function materialFilter(id, selected, options, labels, lang) {
  const sorted = [...options].sort((a, b) => local(labels[a]).localeCompare(local(labels[b]), lang));
  if (selected && !options.has(selected)) sorted.unshift(selected);
  return `<div class="browse-tag-filter"><label for="${id}">${t("材質", "Material")}</label>
    <select id="${id}"><option value="">${t("所有材質", "All materials")}</option>${sorted.map(key =>
      `<option value="${esc(key)}"${selected === key ? " selected" : ""}>${esc(local(labels[key]) || key)}</option>`).join("")}</select></div>`;
}
