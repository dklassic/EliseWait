import { districtNames } from "./location-districts.js";

export function districtsForArea(area) {
  return Object.hasOwn(districtNames, area) ? districtNames[area] : {};
}

// Coordinates are snapped integer lon/lat pairs with signed, variable-length deltas.
function decodeRing(encoded) {
  const points = [];
  let current = 0, bits = 0;
  for (const character of encoded) {
    const group = character.charCodeAt(0) - 63;
    current |= (group & 31) << bits;
    if (group >= 32) {
      bits += 5;
    } else {
      const delta = (current >>> 1) ^ -(current & 1);
      points.push((points.at(-2) || 0) + delta);
      current = 0;
      bits = 0;
    }
  }
  return points;
}

// A polygon starts with its bounds, then the exterior ring and any holes.
// Each ring contributes to the odd/even crossing count. Edges within the
// device accuracy plus generalization margin are explicitly ambiguous.
function polygonHit(polygon, point) {
  const [west, south, east, north] = polygon;
  const { x, y, lonMetres, latMetres, radius } = point;
  if ((west - x) * lonMetres > radius || (x - east) * lonMetres > radius ||
      (south - y) * latMetres > radius || (y - north) * latMetres > radius) return "outside";

  let inside = false;
  for (const encoded of polygon.slice(4)) {
    const ring = decodeRing(encoded);
    let ax = (ring.at(-2) - x) * lonMetres, ay = (ring.at(-1) - y) * latMetres;
    for (let i = 0; i < ring.length; i += 2) {
      const bx = (ring[i] - x) * lonMetres, by = (ring[i + 1] - y) * latMetres;
      const dx = bx - ax, dy = by - ay;
      const lengthSquared = dx * dx + dy * dy;
      const along = lengthSquared ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lengthSquared)) : 0;
      const nearX = ax + along * dx, nearY = ay + along * dy;
      if (nearX * nearX + nearY * nearY <= radius * radius) return "near";
      if ((ay > 0) !== (by > 0) && ax - ay * dx / dy > 0) inside = !inside;
      ax = bx;
      ay = by;
    }
  }
  return inside ? "inside" : "outside";
}

function certainRegion(regions, point) {
  let found = null;
  for (const [name, polygons] of Object.entries(regions)) {
    let status = "outside";
    for (const polygon of polygons) {
      const hit = polygonHit(polygon, point);
      if (hit === "inside") { status = hit; break; }
      if (hit === "near") status = hit;
    }
    if (status === "near" || (found && status === "inside")) return null;
    if (status === "inside") found = name;
  }
  return found;
}

export function resolvePosition(boundaries, latitude, longitude, accuracyMeters = 0) {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) ||
      Math.abs(latitude) > 90 || Math.abs(longitude) > 180 ||
      !Number.isFinite(accuracyMeters) || accuracyMeters < 0) return null;
  // This conservative lower bound on metres per degree also covers the small
  // datum difference between a browser fix and the TWD97 longitude/latitude data.
  const latMetres = 110000 / boundaries.scale;
  const point = {
    x: longitude * boundaries.scale, y: latitude * boundaries.scale,
    lonMetres: latMetres * Math.cos(latitude * Math.PI / 180), latMetres,
    radius: accuracyMeters + boundaries.margin_m,
  };
  const area = certainRegion(boundaries.counties, point);
  if (!area) return null;
  return {area, district: certainRegion(boundaries.districts[area], point) || ""};
}

let boundaryRequest, sharedIndex, sharedFactory;
export function useSharedBoundaries(factory) {
  sharedFactory = factory;
}
function loadBoundaries() {
  if (!boundaryRequest) {
    boundaryRequest = fetch(new URL("./location-boundaries.json", import.meta.url))
      .then(response => {
        if (!response.ok) throw new Error("Township boundaries unavailable");
        return response.json().then(boundaries => {
          if (sharedFactory) sharedIndex = sharedFactory(JSON.stringify(boundaries));
          return boundaries;
        });
      })
      .catch(error => { boundaryRequest = undefined; throw error; });
  }
  return boundaryRequest;
}

export async function lookupPosition(latitude, longitude, accuracyMeters = 0) {
  const boundaries = await loadBoundaries();
  return sharedIndex ? JSON.parse(sharedIndex.lookup(latitude, longitude, accuracyMeters, false))
    : resolvePosition(boundaries, latitude, longitude, accuracyMeters);
}

// A manually confirmed pin can be on a residential street inside the GPS uncertainty margin.
export function resolveHomePosition(boundaries, latitude, longitude) {
  return resolvePosition({...boundaries, margin_m: 0}, latitude, longitude);
}

export async function lookupHomePosition(latitude, longitude) {
  const boundaries = await loadBoundaries();
  return sharedIndex ? JSON.parse(sharedIndex.lookup(latitude, longitude, 0, true))
    : resolveHomePosition(boundaries, latitude, longitude);
}

// Start on the largest local landmass so disjoint offshore polygons do not zoom the whole map out.
export async function locationBounds(area, district) {
  if (!area) return null;
  const boundaries = await loadBoundaries();
  const polygons = boundaries.districts[area]?.[district] || boundaries.counties[area];
  if (!polygons?.length) return null;
  const size = ([west, south, east, north]) => (east - west) * (north - south);
  const [west, south, east, north] = polygons.reduce((a, b) => size(a) >= size(b) ? a : b);
  const scale = boundaries.scale;
  return [[south / scale, west / scale], [north / scale, east / scale]];
}
