const check = (ok, message) => { if (!ok) throw Error(message); };
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(ready, message) {
  const end = performance.now() + 8000;
  while (!ready()) {
    if (performance.now() > end) throw Error(message);
    await pause(30);
  }
}
async function audit() {
  const frame = document.createElement("iframe");
  frame.style.cssText = "display:block;border:0;width:390px;height:844px";
  frame.src = "/index.html#guide?area=taipei&lang=en";
  document.body.prepend(frame);
  const win = frame.contentWindow;
  const q = selector => frame.contentDocument.querySelector(selector);
  const rect = selector => q(selector).getBoundingClientRect();
  const fits = () => check(q("html").scrollWidth <= win.innerWidth + 1, "page overflow at " + win.innerWidth + win.location.hash);
  const paired = (first, second) => {
    const a = rect(first), b = rect(second);
    check(a.width && b.width && a.right <= b.left && a.top < b.bottom && b.top < a.bottom,
      first + " and " + second + " do not share a row at " + win.innerWidth);
    fits();
  };
  async function resize(width, height) {
    frame.style.width = width + "px";
    frame.style.height = height + "px";
    await until(() => win.innerWidth === width, "resize");
    await new Promise(resolve => win.requestAnimationFrame(() => win.requestAnimationFrame(resolve)));
    fits();
  }
  await until(() => q("#browse [data-category]"), "guide ready");
  check(!q("#sort-question"), "mobile guide must start with lookup");
  await resize(720, 780);
  paired(".guide-browser", "#sort-steps");
  const input = q("#query");
  input.value = "newspaper";
  input.dispatchEvent(new win.Event("input", {bubbles:true}));
  const first = q("#matches [data-item=newspaper]");
  check(first && q(".sort-choices a"), "exact lookup needs matches and the alternate guide");
  first.click();
  await until(() => q("#answer h2"), "first answer");
  paired("#matches", "#answer");
  check(q('#matches [aria-current="true"]').dataset.item === "newspaper", "selection missing");
  const next = q("#matches [data-item]:not([aria-current])");
  next.click();
  await until(() => q("#matches [aria-current]")?.dataset.item === next.dataset.item, "change answer in place");
  const answer = q("#answer h2");
  const disclosure = q("#answer details");
  disclosure.open = true;
  q("#matches [data-item=newspaper]").focus();
  await resize(390, 844);
  check(q("#matches .match-chooser") && q("#answer h2") === answer && disclosure.open, "fold reset answer");
  check(q("#matches .match-chooser").open && frame.contentDocument.activeElement.dataset.item === "newspaper",
    "keyboard focus lost inside folded results");
  await resize(1366, 768);
  paired("#matches", "#answer");
  check(q("#answer h2") === answer && disclosure.open && input.value === "newspaper", "lost open answer");
  q("#matches [data-clear]").click();
  q("#browse [data-category=recycling]").click();
  await until(() => q("#browse [data-item]"), "category");
  q("#browse [data-item]").click();
  await until(() => q("#answer h2") && q("#browse [aria-current]"), "retain category on selection");
  check(q('#browse [data-category=recycling][aria-pressed=true]'), "lost category");
  q("#language").click();
  await until(() => q("html").lang === "zh-Hant-TW" && q("#browse [aria-current]"), "localized category");
  await resize(820, 1040);
  paired("#browse", "#answer");
  q("html").style.fontSize = "200%";
  await until(() => !q("#browse [data-item]"), "large text should give the answer its own row");
  check(rect("#answer").width > 700 && rect("#answer").top >= rect(".guide-browser").bottom,
    "the answer is cramped at 200% text");
  fits();
  q("html").style.fontSize = "";
  await until(() => q("#browse [aria-current]"), "reopen the category after restoring text size");
  win.location.hash = "trucks?area=taipei&lang=en&date=2099-01-05";
  await until(() => q("#listing [data-map-place]"), "dated stop results");
  paired("#place-map", "#stop-list-details");
  check(q("#stop-list-details").open, "wide timetable defaults closed");
  const visit = q("#listing [data-map-place]").closest("details");
  visit.open = true;
  await resize(390, 844);
  check(visit.open && q("#stop-list-details").open, "fold closed active stop");
  await resize(720, 780);
  paired("#place-map", "#stop-list-details");
  const id = visit.dataset.visitId;
  const date = q("#date").value;
  check(date === "2099-01-05", "fold lost date");
  visit.querySelector("[data-map-place]").click();
  check(frame.contentDocument.activeElement === q("#place-map"), "map action lost keyboard focus");
  const popup = "#place-map .leaflet-popup [data-track-pickup]";
  await until(() => q(popup)?.hash.includes(id), "show the chosen visit on the map");
  await pause(400); // Wait for the cluster zoom and popup pan to finish.
  check(q(popup)?.hash.includes(id), "popup disappeared after zoom");
  check(q("#date").value === date && visit.open, "lost date or visit");
  visit.querySelector("[data-track-pickup]").click();
  await until(() => q(".pickup-map.leaflet-container"), "pickup preview map");
  paired(".pickup-info", ".pickup-map");
  await resize(1366, 768);
  paired(".pickup-info", ".pickup-map");
  win.location.hash = "bins?area=taipei&lang=en";
  await until(() => q("#place-query") && q("#bin-kind") && q("#listing [data-map-place]"), "public bins");
  paired("#place-map", "#listing");
  const bin = q("#listing [data-map-place]");
  const address = bin.closest("article").querySelector("strong").textContent;
  bin.click();
  await until(() => q("#place-map .leaflet-popup")?.textContent.includes(address), "bin address in popup");
  win.localStorage.setItem("tw-guide-home-point", JSON.stringify({area:"taipei", district:"信義區", lat:25.033964, lon:121.564472}));
  win.location.hash = "home?area=taipei&lang=zh-Hant-TW&district=信義區";
  await until(() => q(".home-upcoming a") && q("#nearby-next"), "upcoming collection");
  await resize(720, 780);
  paired(".home-overview > :first-child", ".home-overview > :last-child");
  const tomorrow = q(".home-upcoming a");
  const params = new URLSearchParams(tomorrow.hash.split("?")[1]);
  check(params.get("district") === "信義區" && params.get("date") === tomorrow.querySelector("time").dateTime, "date or district lost");
  await resize(390, 844);
  check(!tomorrow.getClientRects().length && rect("#home-today").width > 320, "compact home did not stack");
  return {languages: ["en", q("html").lang]};
}
try {
  await fetch("/__result", {method:"POST", body:JSON.stringify(await audit())});
} catch (error) {
  await fetch("/__result", {method:"POST", body:JSON.stringify({error:error.stack})});
}
