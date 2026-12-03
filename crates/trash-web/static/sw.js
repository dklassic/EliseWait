const prefix = "tw-waste-" + self.registration.scope + "-";
const cacheName = prefix + "BUILD_VERSION";
const core = ["BUILD_FILES"];
self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(cacheName).then((cache) => cache.addAll(core)));
});
self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith(prefix) && key !== cacheName)
          await caches.delete(key);
      }
      await self.clients.claim();
    })(),
  );
});
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (
    event.request.method !== "GET" ||
    !url.href.startsWith(self.registration.scope)
  )
    return;
  const path = url.pathname.slice(
    new URL(self.registration.scope).pathname.length,
  );
  const appPage = event.request.mode === "navigate" && (path === "" || path === "index.html");
  if (
    !appPage &&
    !core.includes(path) &&
    path !== "location-boundaries.json" &&
    !path.startsWith("data/snapshots/")
  )
    return;
  event.respondWith(
    (async () => {
      const cache = await caches.open(cacheName);
      const key =
        appPage
          ? new URL("index.html", self.registration.scope).href
          : event.request;
      const saved = await cache.match(key);
      if (saved) return saved;
      const response = await fetch(event.request);
      if (response.ok && response.type === "basic")
        await cache.put(key, response.clone());
      return response;
    })(),
  );
});

self.addEventListener("push", event => {
  if (!event.data) return;
  const {spot, pickup, english, tag} = event.data.json();
  const time = new Intl.DateTimeFormat(english ? "en-GB" : "zh-TW", {
    timeZone: "Asia/Taipei", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(pickup * 1000);
  event.waitUntil(self.registration.showNotification(english ? "Pickup reminder" : "收運提醒", {
    body: time + " · " + spot, tag,
  }));
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  event.waitUntil(self.clients.openWindow(self.registration.scope));
});
