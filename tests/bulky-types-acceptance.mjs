const get = (id) => document.getElementById(id);
const pane = () => get("bulky-item-guidance");
const note = () => pane()?.innerText || "";

async function waitFor(check, label) {
  const deadline = performance.now() + 8000;
  while (!check()) {
    if (performance.now() > deadline) throw Error("Missing " + label + " on " + location.hash);
    await new Promise((done) => setTimeout(done, 20));
  }
}

function choose(id, value) {
  const field = get(id);
  field.value = value;
  field.dispatchEvent(new Event("change", { bubbles: true }));
}

async function audit() {
  await waitFor(() => note().includes("three or more"), "Taipei suitcase threshold");
  choose("bulky-item-type", "motor-vehicles");
  await waitFor(() => pane().querySelector('a[href^="https://recyclecar.moenv.gov.tw"]') &&
    get("bulky-methods").hidden && get("bulky-household-advice").hidden, "dedicated vehicle service");
  get("language").click();
  await waitFor(() => note().includes("車籍報廢") && get("bulky-item-type").value === "motor-vehicles",
    "vehicle category after language switch");

  location.hash = "bulky?area=pingtung&lang=en&category=mattress&district=" + encodeURIComponent("屏東市");
  await waitFor(() => note().includes("pocket springs"), "Pingtung City mattress fee distinctions");
  choose("bulky-district", "潮州鎮");
  await waitFor(() => note().includes("bed frame") && !note().includes("pocket springs") &&
    !get("bulky-methods").hidden, "township filtering and household booking");

  location.hash = "bulky?area=keelung&lang=en&category=appliances";
  await waitFor(() => pane()?.querySelector('a[href="tel:+886224654142"]') && get("bulky-methods").hidden,
    "Keelung appliance hotline");
  choose("bulky-item-type", "furniture");
  await waitFor(() => !get("bulky-methods").hidden && !get("bulky-household-advice").hidden,
    "restored furniture booking");
  return { passed: true };
}

try {
  await fetch("/__result", { method: "POST", body: JSON.stringify(await audit()) });
} catch (error) {
  await fetch("/__result", { method: "POST", body: JSON.stringify({ error: error.stack || error.message }) });
}
