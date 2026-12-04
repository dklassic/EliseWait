const prefix = "tw-waste-" + self.registration.scope + "-";
const cacheName = prefix + "BUILD_VERSION";
const core = ["BUILD_FILES"];
self.addEventListener("install", (event) => {
  // Cloudflare redirects index.html to the directory. Navigations need a
  // cached response that hasn't already followed that redirect.
  const urls = core.map((path) =>
    path === "index.html" ? self.registration.scope : path,
  );
  event.waitUntil(caches.open(cacheName).then((cache) => cache.addAll(urls)));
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
  const appPage = event.request.mode === "navigate"
    ? path === "" || path === "index.html"
    : path === "index.html" && !url.search;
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
      const key = appPage ? self.registration.scope : event.request;
      const saved = await cache.match(key);
      if (saved) return saved;
      const response = await fetch(event.request);
      if (response.ok && response.type === "basic" && !(appPage && response.redirected))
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
