import { loadBuiltInData, peekBuiltInData, type OfficialStopRow } from "./builtInData";

export interface OfficialStop {
  id: number;
  name: string;
  symbol: string;
  lat: number;
  lon: number;
  lines: string[];
  zone?: string;
}

/**
 * Migawka przystanków operatora (rozklad.walbrzych.eu).
 *
 * Dane ładują się leniwie — dopiero gdy pierwszy ekran naprawdę ich potrzebuje.
 * Utrzymujemy oba API:
 *  - `loadOfficialStopsAsync()` / `loadOfficialStopsByIdAsync()` dla ścieżek,
 *    które i tak czekają na sieć,
 *  - `loadOfficialStops()` / `OFFICIAL_STOPS_BY_ID` jako synchroniczny
 *    fallback (puste, dopóki migawka nie jest w pamięci).
 */

function normalizeRow(row: OfficialStopRow): OfficialStop {
  return {
    id: Number(row.id),
    name: String(row.name).trim(),
    symbol: String(row.symbol),
    lat: Number(row.lat),
    lon: Number(row.lon),
    lines: Array.isArray(row.lines) ? row.lines : [],
    zone: row.zone,
  };
}

function buildStops(rows: OfficialStopRow[]): OfficialStop[] {
  return rows.map(normalizeRow);
}

let stopsCache: OfficialStop[] | null = null;
let stopsByIdCache: ReadonlyMap<string, OfficialStop> | null = null;

/** Rozpoczyna leniwe wczytywanie migawki przystanków (nie blokuje). */
export function prefetchOfficialStops(): void {
  if (!stopsCache) void loadOfficialStopsAsync();
}

function ensureCaches(stops: OfficialStop[]): OfficialStop[] {
  if (!stopsCache) {
    stopsCache = stops;
    stopsByIdCache = new Map(stops.map((stop) => [String(stop.id), stop]));
  }
  return stopsCache;
}

/** Wczytuje migawkę (raz) i zapisuje ją w pamięci. */
export async function loadOfficialStopsAsync(): Promise<OfficialStop[]> {
  if (stopsCache) return stopsCache;
  try {
    const rows = await loadBuiltInData("officialStops");
    return ensureCaches(buildStops(rows ?? []));
  } catch {
    // Bez migawki aplikacja nadal działa (przystanki z GTFS/Overpass).
    return stopsCache ?? [];
  }
}

export async function loadOfficialStopsByIdAsync(): Promise<
  ReadonlyMap<string, OfficialStop>
> {
  await loadOfficialStopsAsync();
  return stopsByIdCache ?? new Map<string, OfficialStop>();
}

/** Synchroniczny widok: puste, gdy migawka jeszcze się nie wczytała. */
export function loadOfficialStops(): {
  stops: OfficialStop[];
  source: string;
  fetchedAt: string | null;
} {
  const rows = peekBuiltInData<OfficialStopRow[]>("officialStops");
  return {
    stops: stopsCache ?? (rows ? ensureCaches(buildStops(rows)) : []),
    source: "rozklad.walbrzych.eu (migawka lokalna)",
    fetchedAt: null,
  };
}

/** Migawka do wyszukiwania po ID; pusta, dopóki dane się nie wczytają. */
export const OFFICIAL_STOPS_BY_ID: ReadonlyMap<string, OfficialStop> = {
  get size() {
    return stopsByIdCache?.size ?? 0;
  },
  get(key: string) {
    const rows = peekBuiltInData<OfficialStopRow[]>("officialStops");
    if (!stopsByIdCache && rows) ensureCaches(buildStops(rows));
    return stopsByIdCache?.get(key);
  },
  has(key: string) {
    return this.get(key) !== undefined;
  },
  forEach(callbackfn: (value: OfficialStop, key: string) => void) {
    stopsByIdCache?.forEach(callbackfn);
  },
  entries() {
    return (stopsByIdCache ?? new Map<string, OfficialStop>()).entries();
  },
  keys() {
    return (stopsByIdCache ?? new Map<string, OfficialStop>()).keys();
  },
  values() {
    return (stopsByIdCache ?? new Map<string, OfficialStop>()).values();
  },
  [Symbol.iterator]() {
    return (stopsByIdCache ?? new Map<string, OfficialStop>()).entries();
  },
} as ReadonlyMap<string, OfficialStop>;
