/* Service worker Mapa2 — powłoka offline (M10).
   Strategia: nawigacje network-first (z kopią), assety z /assets/ cache-first,
   zewnętrzne (live/GTFS/OSRM/kafle) zawsze przez sieć — SW nie rusza. */
const CACHE = "mapa2-shell-v1";
const SHELL = ["./", "./manifest.webmanifest", "./theme-boot.js"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // live/GTFS/OSRM/kafle: tylko sieć

  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          void caches.open(CACHE).then((cache) => cache.put("./", copy));
          return res;
        })
        .catch(() => caches.match("./")),
    );
    return;
  }

  const isStaticAsset =
    url.pathname.startsWith("/assets/") ||
    /\.(?:js|css|woff2?|png|jpg|svg|webmanifest)$/.test(url.pathname);
  if (isStaticAsset) {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok) {
              const copy = res.clone();
              void caches.open(CACHE).then((cache) => cache.put(req, copy));
            }
            return res;
          }),
      ),
    );
    return;
  }

  // pozostałe GET (np. paczka GTFS): sieć z zapasem z kopii
  event.respondWith(
    fetch(req).catch(() => caches.match(req).then((hit) => hit || Response.error())),
  );
});
