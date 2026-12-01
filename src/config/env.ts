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
  // `import.meta.env` jest statycznie zastępowane przez Vite. W Node (testy,
  // skrypty `tsx`) obiekt istnieje, ale bywa pusty — wtedy czyta process.env.
  try {
    const meta = import.meta as unknown as { env?: EnvRecord };
    if (meta.env && Object.keys(meta.env).length > 0) return meta.env;
  } catch {
    /* brak import.meta.env — środowisko Node */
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

/** Alternatywne URL-e pliku z edycjami tras linii (publikowane przez Planistę). */
export const ROUTE_OVERRIDES_URL = pick("VITE_ROUTE_OVERRIDES_URL");

/** Nazwa produktu widoczna w nagłówkach i nazwach plików PDF/CSV. */
export const APP_NAME_ENV = pick("VITE_APP_NAME", "NEXT_PUBLIC_APP_NAME");
