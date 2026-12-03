import { state } from "./common.js";
import { districtNames } from "./location-districts.js";

const districts = [...new Set(Object.values(districtNames).flatMap(Object.keys))];

// Photon recognizes the parts of a Taiwanese postal address as separate terms.
function searchTerms(query) {
  let text = query.normalize("NFKC").trim();
  if (!/[路街道段巷弄]$|\d號$/.test(text)) return text;
  text = text.replace(/^\d{3}(?:\d{2,3})?\s*(?=\p{Script=Han}{2}[縣市])/u, "");
  const city = text.match(/^\p{Script=Han}{2}[縣市]/u)?.[0] || "";
  const afterCity = text.slice(city.length).trimStart();
  const district = districts.find(name => afterCity.startsWith(name)) || "";
  const street = afterCity.slice(district.length).replace(/(\d+(?:[-之]\d+)?)號$/, " $1").trim();
  return [city, district, street].filter(Boolean).join(" ");
}

function placeResult(feature) {
  const {geometry, properties} = feature || {};
  if (geometry?.type !== "Point" || !Array.isArray(geometry.coordinates) ||
      typeof properties?.countrycode !== "string" || properties.countrycode.toUpperCase() !== "TW") return null;
  const [lon, lat] = geometry.coordinates;
  if (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lon) || Math.abs(lon) > 180) return null;

  const {name, street, housenumber, locality, district, city, county, state: region} = properties;
  let address = street || "";
  if (typeof housenumber === "string" && housenumber) {
    const chineseAddress = /\p{Script=Han}/u.test(street || locality || district || "");
    address = chineseAddress
      ? address + housenumber + (housenumber.includes("號") ? "" : "號") : (housenumber + " " + address).trim();
  }
  if (!name && !address) return null;
  const parts = [name, address, locality, district, city, county, region].filter(part => typeof part === "string" && part.trim());
  const label = [...new Set(parts)].join(" · ");
  return label ? {label, lat, lon} : null;
}

export async function searchTaiwanPlaces(query, bounds, signal) {
  const terms = searchTerms(query);
  if (!terms) return [];
  const timeout = AbortSignal.timeout(6000);
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const url = new URL("https://photon.komoot.io/api/");
  url.search = new URLSearchParams({q: terms, countrycode: "TW", limit: "8", lang: state.lang === "en" ? "en" : "default"});
  if (bounds) {
    // Rank results near the municipality or district center, independent of the home pin.
    const [[south, west], [north, east]] = bounds;
    url.searchParams.set("lat", (south + north) / 2);
    url.searchParams.set("lon", (west + east) / 2);
  }
  const response = await fetch(url, {signal: requestSignal, credentials: "omit", referrerPolicy: "no-referrer"});
  if (!response.ok) throw new Error("Place search unavailable");
  const data = await response.json();
  if (!Array.isArray(data?.features)) throw new Error("Invalid place search response");
  return data.features.map(placeResult).filter(Boolean);
}
