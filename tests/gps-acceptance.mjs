// Exercises the built map and list with deterministic municipal responses, without contacting a publisher.
const realFetch = window.fetch.bind(window);
const require = (value, message) => { if (!value) throw Error(message); };
const get = id => document.getElementById(id);
async function waitFor(check, label) {
  const end = performance.now() + 7000;
  while (!check()) {
    if (performance.now() >= end) throw Error("Timed out waiting for " + label + ". " + (get("live-box")?.textContent || location.hash));
    await new Promise(done => setTimeout(done, 10));
  }
}

async function audit() {
  await waitFor(() => get("query") && !get("query").disabled, "application startup");
  let now = Date.parse("2026-12-03T04:00:00Z");
  Date.now = () => now;
  const requests = [];
  window.fetch = (input, options) => {
    const url = new URL(input, location);
    if (url.origin === location.origin && url.pathname === "/api/trucks/new-taipei/fleet")
      return Promise.resolve(Response.json({source:"new-taipei-truck-positions",vehicles:[]}));
    if (url.origin === location.origin) return realFetch(input, options);
    const reply = Promise.withResolvers();
    requests.push({host: url.hostname, options, reply});
    return reply.promise;
  };
  const hide = hidden => {
    Object.defineProperty(document, "hidden", {value: hidden, configurable: true});
    document.dispatchEvent(new Event("visibilitychange"));
  };
  const advance = ms => {
    now += ms;
    window.dispatchEvent(new Event("online"));
  };
  const supply = (i, payload) => requests[i].reply.resolve(Response.json(payload));
  const text = () => get("live-box")?.textContent || "";
  const markers = () => [...get("place-map").querySelectorAll("[data-vehicle-id]")];
  const mappedVehicles = () => markers().length + [...get("place-map").querySelectorAll('[data-cluster-kind="vehicle"]')]
    .reduce((count, cluster) => count + Number(cluster.dataset.count), 0);
  const filterVehicles = value => {
    const input = get("live-filter");
    input.value = value;
    input.dispatchEvent(new Event("input", {bubbles: true}));
  };
  location.hash = "trucks?area=taichung&lang=en";
  await waitFor(() => requests.length === 1, "Taichung foreground request");
  hide(true);
  require(requests[0].options.signal.aborted, "Hidden document did not cancel the first request");
  hide(false);
  require(text().includes("Updates paused"), "View reported loading after abort");
  advance(599999);
  require(requests.length === 1, "Issued a second request before the ten-minute deadline");
  advance(1);
  await waitFor(() => requests.length === 2, "Taichung resumed request");
  const fleet = Array.from({length: 31}, (_, i) => {
    const number = String(i + 1).padStart(2, "0");
    return {car: "TRK-" + number, lineid: "Route-" + number, location: "測試路 " + number,
      X: (120.63 + (i % 6) * 0.01).toFixed(2), Y: (24.10 + Math.floor(i / 6) * 0.01).toFixed(2), time: "20261203T121000"};
  });
  supply(1, [...fleet,
    {car: "OLD", lineid: "OldRoute", location: "測試街", X: "120.65", Y: "24.10", time: "20261203T113000"}
  ]);
  await waitFor(() => get("place-map") && mappedVehicles() === fleet.length, "all fresh vehicles on the map");
  const roster = get("vehicle-list-details");
  require(roster && !roster.open, "The optional vehicle list should start collapsed");
  require(get("place-map").getBoundingClientRect().bottom <= roster.getBoundingClientRect().top + 1,
    "Vehicle list is above the map");
  roster.querySelector("summary").click();
  require(get("live-list").querySelectorAll("[data-gps]").length === 25 && get("more-trucks"), "Expected one page in the vehicle list");
  get("more-trucks").click();
  require(get("live-list").textContent.includes("Stale GPS fix") && get("live-list").textContent.includes("Recent GPS fix"), "Missing timestamp labels");
  require(!get("live-list").querySelector('[data-gps="OLD"]'), "Stale vehicle allowed a map action");
  require(mappedVehicles() === fleet.length, "Opening another list page changed the mapped fleet");
  get("vehicle-list-details").querySelector("summary").click();
  filterVehicles("TRK-31");
  await waitFor(() => mappedVehicles() === 1 && markers()[0]?.dataset.vehicleId === "TRK-31", "31st vehicle after filtering");
  markers()[0].dispatchEvent(new MouseEvent("click", {bubbles: true}));
  await waitFor(() => {
    const popup = get("place-map").querySelector(".leaflet-popup-content")?.textContent || "";
    return ["TRK-31", "Route-31", "12:10"].every(value => popup.includes(value));
  }, "vehicle popup with plate, route and Taiwan observation time");
  filterVehicles("OLD");
  await waitFor(() => mappedVehicles() === 0, "historical position omitted from the map");
  filterVehicles("");
  await waitFor(() => mappedVehicles() === fleet.length, "restored vehicle map");
  supply(0, []); // Canceled client resolves after its replacement.
  await new Promise(done => setTimeout(done, 0));
  require(mappedVehicles() === fleet.length, "Late completion overwrote the current view");
  location.hash = "trucks?area=kaohsiung&lang=en";
  await waitFor(() => requests.length === 3, "Kaohsiung request");
  supply(2, {success: true, errorCode: 0, data: []});
  await waitFor(() => text().includes("No reporting vehicles"), "valid empty response");
  require(get("place-map")?.getBoundingClientRect().height > 0 && !mappedVehicles(), "Valid empty report removed the map");
  advance(60000);
  await waitFor(() => requests.length === 4, "Kaohsiung next update");
  supply(3, {success: false, errorCode: 1, data: []});
  await waitFor(() => text().includes("Live feed temporarily unavailable"), "publisher error");
  require(!text().includes("No reporting vehicles"), "Application error was interpreted as an empty result");
  location.hash = "trucks?area=new-taipei&lang=en";
  await waitFor(() => text().includes("No reporting vehicles") && get("live-box")?.querySelector("a")?.textContent.includes("Official tracker") && get("listing")?.querySelector("h3"), "New Taipei empty fleet, schedule and tracker");
  require(requests.length === 4, "The citywide relay attempted a direct cross-origin request");
  return {hosts: requests.map(r => r.host)};
}

try {
  await realFetch("/__result", {method: "POST", body: JSON.stringify(await audit())});
} catch (error) {
  await realFetch("/__result", {method: "POST", body: JSON.stringify({error: error.stack || error.message})});
}
