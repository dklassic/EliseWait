const kinds = new Map([["item", "item"], ["stop", "stop"], ["facility", "facility"], ["route", "line"]]);
const places = new Map([["schedule", "trucks"], ["facilities", "trucks"], ["clothing_bins", "clothing-bins"], ["bins", "bins"]]);

export function webDestination(request) {
  const url = new URL(request.url);
  const fields = url.pathname.split("/");
  const [, , area, kind, token] = fields;
  if (fields.length !== 5 || !/^[a-z-]{1,32}$/.test(area)) return null;
  let id;
  try { id = decodeURIComponent(token); } catch { return null; }
  if (!id || id.length > 160 || /[/\\?#\p{Cc}]/u.test(id) || id === "." || id === "..") return null;
  const view = kind === "places" ? places.get(id) : kind === "agenda" && id === "day" ? "schedule"
    : kinds.has(kind) ? (kind === "item" ? "guide" : "trucks") : null;
  if (!view) return null;
  const params = new URLSearchParams({area});
  if (kinds.has(kind)) params.set(kinds.get(kind), id);
  for (const key of ["date", "stream", "lang", "district", "item", "condition", "village", "days"]) {
    if (kind === "item" && key === "item") continue;
    const value = url.searchParams.get(key);
    if (value && value.length <= 160 && !/\p{Cc}/u.test(value)) {
      params.set(key, key === "stream" && value === "garbage" ? "general" : value);
    }
  }
  return new URL(`/#${view}?${params}`, url.origin).href;
}
