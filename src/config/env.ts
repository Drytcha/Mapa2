/**
 * Jedno źródło prawdy dla konfiguracji wbudowanej w build.
 *
 * Aplikacja jest statyczną stroną na GitHub Pages (bez backendu), ale kod
 * historycznie czytał `process.env.NEXT_PUBLIC_*`. Vite nie definiuje
 * `process`, więc Rollup zamieniał te odczyty na puste obiekty i wszystkie
 * ustawienia po cichu wpadały w fallbacki (np. `STATIC_PAGES` było zawsze
 * `false`, przez co traveler bez serwera uderzał w nieistniejące `/api/...`).
 *
 * Tutaj tłumaczymy zmienne Vite (`VITE_*`, które realnie trafiają do bundla)
 * na jedną, typowaną konfigurację. Wartości `NEXT_PUBLIC_*` i `process.env`
 * są nadal honorowane w środowisku Node (skrypty `tsx`, CI), ale nigdy nie
 * trafiają do bundla przeglądarki — tam liczą się wyłącznie `VITE_*`.
 */

type EnvRecord = Record<string, string | undefined>;

function readViteEnv(): EnvRecord {
  // Vite podmienia WYŁĄCZNIE dosłowne wyrażenie `import.meta.env` (i
  // `import.meta.env.KLUCZ`) — w buildzie i w dev. Każda forma pośrednia
  // (`const meta = import.meta; meta.env`, rzutowanie `(import.meta as X).env`)
  // zostaje w bundlu, a przeglądarka nie definiuje `import.meta.env`, więc
  // CAŁA konfiguracja `VITE_*` znikała i wszystko spadało na wartości domyślne
  // (m.in. `STATIC_PAGES` było `false` na GitHub Pages, a aplikacja wołała
  // nieistniejące `/api/transit/*`). Dlatego poniżej musi zostać gołe
  // `import.meta.env` — bez aliasu i bez rzutowania przed `.env`.
  try {
    const env = import.meta.env as unknown as EnvRecord;
    if (env && Object.keys(env).length > 0) return env;
  } catch {
    /* brak import.meta.env — środowisko Node (skrypty tsx, CI) */
  }
  return {};
}

function readNodeEnv(): EnvRecord {
  try {
    return (typeof process !== "undefined" ? process.env : {}) ?? {};
  } catch {
    return {};
  }
}

const viteEnv = readViteEnv();
const nodeEnv = readNodeEnv();
const isBrowserBuild = Object.keys(viteEnv).length > 0;

function pick(primary: string, legacy?: string): string | undefined {
  const value =
    viteEnv[primary] ?? (isBrowserBuild ? undefined : legacy ? nodeEnv[legacy] : undefined);
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

/** Bazowy katalog aplikacji; Vite liczy `BASE_URL` sam (np. `/Mapa2/`). */
export const BASE_PATH = (viteEnv.BASE_URL ?? "/").replace(/\/+$/, "") || "";

const staticPagesFlag = pick("VITE_STATIC_PAGES", "NEXT_PUBLIC_STATIC_EXPORT");

/**
 * Aplikacja działa jako statyczna strona: nie ma `/api/transit/*` ani
 * `/api/traveler/*`. Domyślnie `true`; wyłączyć można tylko jawnie (`"0"`).
 */
export const STATIC_PAGES =
  staticPagesFlag !== undefined ? staticPagesFlag !== "0" : isBrowserBuild;

/** OSRM do liczenia tras samochodem autobusowym. */
export const OSRM_URL =
  pick("VITE_OSRM_URL", "NEXT_PUBLIC_OSRM_URL") || "https://router.project-osrm.org";
export const OSRM_PROFILE =
  (pick("VITE_OSRM_PROFILE", "NEXT_PUBLIC_OSRM_PROFILE") || "driving").replace(
    /[^a-z0-9_-]/gi,
    "",
  ) || "driving";
export const OSRM_BUS_URL = pick("VITE_OSRM_BUS_URL", "NEXT_PUBLIC_OSRM_BUS_URL") || OSRM_URL;

/** OSRM z profilem pieszym (FOSSGIS hostuje osobny serwer `routed-foot`). */
export const WALKING_OSRM_URL =
  pick("VITE_WALKING_OSRM_URL", "NEXT_PUBLIC_WALKING_OSRM_URL") ||
  "https://routing.openstreetmap.de/routed-foot";

/** Nominatim (geokodowanie). Publiczna instancja ma limit 1 zapytania/s. */
export const NOMINATIM_URL =
  pick("VITE_NOMINATIM_URL", "NEXT_PUBLIC_NOMINATIM_URL") || "https://nominatim.openstreetmap.org";

/** Overpass API (przystanki, sygnalizacja). */
export const OVERPASS_URL =
  pick("VITE_OVERPASS_URL", "NEXT_PUBLIC_OVERPASS_URL") ||
  "https://overpass-api.de/api/interpreter";

/** Endpoint serwera proxy GTFS — używany tylko, gdy `STATIC_PAGES` jest wyłączone. */
export const OFFICIAL_GTFS_PROXY_ENDPOINT = "/api/transit/gtfs";

/**
 * Adres API wspólnej historii kursów (Cloudflare Worker + D1, `worker/index.ts`).
 *
 * Dozwolone wartości:
 * - `"self"` — API jest na tym samym originie (wdrożenie aplikacji na Workers),
 * - `"off"` — brak wspólnej historii, zostaje lokalny IndexedDB,
 * - `https://…` — API na innym originie (frontend na GitHub Pages + Worker);
 *   build dopisze ten host do `connect-src` w CSP
 *   (`scripts/vite-plugin-history-csp.ts`), inaczej przeglądarka zablokuje fetch,
 * - puste (domyślnie) — `self`, gdy build ma backend, a `off` dla buildów
 *   statycznych: na GitHub Pages `/api/history/*` nie istnieje i relative fetch
 *   kończył się 404 przy każdym otwarciu analityki.
 */
export const HISTORY_API_URL = pick("VITE_HISTORY_API_URL") || "";

/** Publiczny identyfikator klienta API Gateway, nie sekret ani autoryzacja użytkownika. */
export const HISTORY_API_GATEWAY_KEY = pick("VITE_HISTORY_API_GATEWAY_KEY") || "";

/** Alternatywne URL-e pliku z edycjami tras linii (publikowane przez Planistę). */
export const ROUTE_OVERRIDES_URL = pick("VITE_ROUTE_OVERRIDES_URL");

/** Nazwa produktu widoczna w nagłówkach i nazwach plików PDF/CSV. */
export const APP_NAME_ENV = pick("VITE_APP_NAME", "NEXT_PUBLIC_APP_NAME");
