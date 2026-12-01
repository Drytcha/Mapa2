/**
 * Service Worker — szablon wstawiany do builda przez `serviceWorkerPlugin`
 * (patrz `vite.config.ts`). `__SW_VERSION__` jest podmieniane na skrót nazw
 * plików z `dist/assets`, więc **każde wdrożenie** unieważnia stare cache
 * automatycznie; nie trzeba ręcznie podbijać numeru wersji.
 *
 * Strategie:
 * - nawigacja (HTML): network-first z awaryjnym cache — nowe wdrożenie
 *   widoczne od razu, ale offline nadal działa;
 * - `/assets/*` (nazwy z hashem): cache-first — te pliki nigdy się nie zmieniają;
 * - API i wszystko cross-origin: bez przechwytywania (krótko żyjące dane,
 *   własna obsługa błędów w aplikacji, a kafle mapy mają swoje cache HTTP).
 */

const VERSION = "__SW_VERSION__";
const SHELL_CACHE = `mapplaner-shell-${VERSION}`;
const ASSET_CACHE = `mapplaner-assets-${VERSION}`;

/** Powłoka offline. Ścieżki względne → działają też pod /Mapa2/ na Pages. */
const SHELL_URLS = [".", "manifest.webmanifest", "icon.svg"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      // `addAll` przerywa całość przy pierwszym błędzie — dodajemy pojedynczo,
      // żeby brak jednej ikony nie blokował instalacji.
      await Promise.all(
        SHELL_URLS.map(async (url) => {
          try {
            await cache.add(new Request(url, { cache: "reload" }));
          } catch {
            /* plik opcjonalny */
          }
        }),
      );
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key !== SHELL_CACHE && key !== ASSET_CACHE)
          .map((key) => caches.delete(key)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  // Cross-origin (API, kafle mapy) zostawiamy sieci — decyduje o tym aplikacja.
  if (url.origin !== self.location.origin) return;
  // Rozszerzenia przeglądarki i inne schematy.
  if (url.protocol !== "http:" && url.protocol !== "https:") return;

  if (url.pathname.includes("/assets/")) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(ASSET_CACHE);
        const hit = await cache.match(request);
        if (hit) return hit;
        const response = await fetch(request);
        if (response.ok) await cache.put(request, response.clone());
        return response;
      })(),
    );
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(
      (async () => {
        const cache = await caches.open(SHELL_CACHE);
        try {
          const response = await fetch(request);
          if (response.ok) await cache.put(request, response.clone());
          return response;
        } catch {
          return (
            (await cache.match(request)) ??
            (await cache.match(".")) ??
            (await cache.match("index.html")) ??
            Response.error()
          );
        }
      })(),
    );
  }
});
