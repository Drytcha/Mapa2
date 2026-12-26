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
 * - kafle mapy (OSM/Esri): cache-first w osobnym, przycinanym cache'u —
 *   powrót do obejrzanego obszaru działa offline i nie pobiera ponownie;
 * - API i reszta cross-origin: bez przechwytywania (krótko żyjące dane,
 *   własna obsługa błędów w aplikacji).
 */

const VERSION = "__SW_VERSION__";
const SHELL_CACHE = `mapplaner-shell-${VERSION}`;
const ASSET_CACHE = `mapplaner-assets-${VERSION}`;
// Precache w dwóch fazach:
// - faza 1 (instalacja): CRITICAL_ASSETS = graf wejścia (entry + jego importy
//   statyczne + CSS), generowane przez Vite. Mały zestaw, żeby instalacja nie
//   ściągała ~3 MB leniwych chunków tuż po `load`;
// - faza 2 (wiadomość PRECACHE_REST od aplikacji, po idle): PRECACHE_ASSETS =
//   pełna lista modułów — wszystko i tak trafia do cache, tylko później.
// eslint-disable-next-line no-undef -- placeholder replaced by Vite during build
const CRITICAL_ASSETS = __CRITICAL_ASSETS__;
// eslint-disable-next-line no-undef -- placeholder replaced by Vite during build
const PRECACHE_ASSETS = __PRECACHE_ASSETS__;
const ASSET_CACHE_PREFIX = "mapplaner-assets-";
const SHELL_CACHE_PREFIX = "mapplaner-shell-";
const KEEP_ASSET_VERSIONS = 3;
// Kafle mapy: adresy deterministyczne (z/x/y), więc cache-first jest bezpieczny.
// Bez przycinania cache urósłby bez końca przy eksploracji mapy.
const TILE_CACHE = "mapplaner-tiles-v1";
const TILE_HOSTS = [/^([a-c]\.)?tile\.openstreetmap\.org$/, /^server\.arcgisonline\.com$/];
const MAX_TILES = 400;

async function pruneTileCache(cache) {
  try {
    const keys = await cache.keys();
    // Cache.keys() zwraca wpisy w kolejności dodawania — usuwamy najstarsze.
    for (let i = 0; i < keys.length - MAX_TILES; i++) await cache.delete(keys[i]);
  } catch {
    // Przycinanie nie może blokować odpowiedzi.
  }
}

function validAsset(response, url) {
  if (!response || !response.ok) return false;
  const type = response.headers.get("content-type") || "";
  if (/\.js$/i.test(url.pathname)) return /(?:java|ecma)script/i.test(type);
  if (/\.css$/i.test(url.pathname)) return /text\/css/i.test(type);
  return !/text\/html/i.test(type);
}

async function findCachedAsset(request) {
  const url = new URL(request.url);
  try {
    const names = (await caches.keys())
      .filter((key) => key.startsWith(ASSET_CACHE_PREFIX))
      .reverse();
    for (const name of names) {
      const cache = await caches.open(name);
      const hit = await cache.match(request);
      if (validAsset(hit, url)) return hit;
      if (hit) await cache.delete(request);
    }
  } catch {
    // Zablokowane cache nie powinno blokować sieci.
  }
  return null;
}

async function precacheList(files, { lowPriority = false } = {}) {
  const cache = await caches.open(ASSET_CACHE);
  let index = 0;
  // Nie rozpoczynamy kilkudziesięciu pobrań równocześnie na telefonie.
  async function fetchNext() {
    while (index < files.length) {
      const file = files[index++];
      const url = new URL(file, self.registration.scope);
      // Faza 2 startuje, gdy strona już stoi — obniżamy priorytet, żeby
      // pobieranie ustępowało miejsca interakcji użytkownika i prefetchowi.
      const request = new Request(url.href, lowPriority ? { priority: "low" } : undefined);
      try {
        const existing = await findCachedAsset(request);
        const response = existing || (await fetch(request));
        if (validAsset(response, url)) await cache.put(request, response.clone());
      } catch {
        // Offline / brak miejsca: instalacja nadal możliwa, a UI pokaże pomoc.
      }
    }
  }
  await Promise.all(Array.from({ length: 4 }, fetchNext));
}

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
      // Faza 1: tylko graf wejścia. Pełna lista czeka na PRECACHE_REST.
      await precacheList(CRITICAL_ASSETS);
      if (!self.registration.active) await self.skipWaiting();
    })(),
  );
});

self.addEventListener("message", (event) => {
  // Faza 2 precache — aplikacja wysyła po requestIdleCallback, gdy strona
  // stoi i nic innego nie konkuruje o pasmo. Idempotentna: powtórka na każdej
  // wizycie pomija już pobrane pliki (findCachedAsset).
  if (event.data && event.data.type === "PRECACHE_REST") {
    event.waitUntil(precacheList(PRECACHE_ASSETS, { lowPriority: true }));
    return;
  }
  if (event.data === "ACTIVATE_UPDATE") event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      const assetKeys = keys.filter(
        (key) => key.startsWith(ASSET_CACHE_PREFIX) && key !== ASSET_CACHE,
      );
      const keep = new Set([...assetKeys.slice(-(KEEP_ASSET_VERSIONS - 1)), ASSET_CACHE]);
      await Promise.all(
        keys
          .filter(
            (key) =>
              (key.startsWith(ASSET_CACHE_PREFIX) && !keep.has(key)) ||
              (key.startsWith(SHELL_CACHE_PREFIX) && key !== SHELL_CACHE),
          )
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
  // Kafle mapy: cache-first (także offline). `<img>` bez CORS daje odpowiedź
  // opaque (status 0) — taką też wolno zapisać; warunek to nie błąd sieci.
  if (TILE_HOSTS.some((host) => host.test(url.hostname))) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(TILE_CACHE);
        const hit = await cache.match(request);
        if (hit) return hit;
        const response = await fetch(request);
        if (response.status === 200 || response.type === "opaque") {
          try {
            await cache.put(request, response.clone());
            await pruneTileCache(cache);
          } catch {
            // Brak miejsca w cache nie może zablokować kafli.
          }
        }
        return response;
      })(),
    );
    return;
  }
  // Cross-origin (API) zostawiamy sieci — decyduje o tym aplikacja.
  if (url.origin !== self.location.origin) return;
  // Rozszerzenia przeglądarki i inne schematy.
  if (url.protocol !== "http:" && url.protocol !== "https:") return;

  if (url.pathname.includes("/assets/")) {
    event.respondWith(
      (async () => {
        const hit = await findCachedAsset(request);
        if (hit) return hit;
        const response = await fetch(request);
        if (!validAsset(response, url)) {
          // SPA fallback nie jest modułem JS/CSS, nawet jeśli zwraca HTTP 200.
          return response.ok ? new Response("Asset unavailable", { status: 404 }) : response;
        }
        try {
          const cache = await caches.open(ASSET_CACHE);
          await cache.put(request, response.clone());
        } catch {
          // Brak miejsca w cache nie może zablokować poprawnej odpowiedzi.
        }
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
