import type { LiveBusVehicle } from "./types";
import { formatWarsawClock, formatWarsawShortDate, readStorageJson, writeStorageJson } from "./core/time";

/** Pojedyncze „widzenie” autobusu: kiedy nadawał GPS i na jakiej linii jechał. */
export interface FavoriteBusSighting {
  at: number;
  line: string;
  operatorName: string;
}

export interface FavoriteBusItem {
  vehicleId: string;
  routeName: string;
  operatorName: string;
  lat: number;
  lon: number;
  lastSeen: number;
  /** Ostatnie zapisy GPS wozu — najnowsze na końcu, maksymalnie `MAX_SIGHTINGS`. */
  sightings?: FavoriteBusSighting[];
}

export interface FavoriteLineItem {
  shortName: string;
  longName: string;
  color: string;
  textColor?: string;
}

/** Ile pojedynczych zapisów trzymamy na jeden ulubiony autobus. */
export const MAX_SIGHTINGS = 24;
/** Dwa zapisy bliżej siebie niż 60 s to ten sam „kontakt” — nie mnożymy wpisów. */
export const SIGHTING_MIN_GAP_MS = 60_000;

const FAVORITE_BUSES_KEY = "mapplaner.favorite-buses.v1";
const FAVORITE_LINES_KEY = "mapplaner.favorite-lines.v1";

export function favoriteBusFromLive(bus: LiveBusVehicle): FavoriteBusItem {
  return {
    vehicleId: bus.vehicleId,
    routeName: bus.routeName,
    operatorName: bus.operatorName,
    lat: bus.lat,
    lon: bus.lon,
    lastSeen: bus.timestamp,
    sightings: [],
  };
}

function normalizeSightings(value: unknown): FavoriteBusSighting[] {
  if (!Array.isArray(value)) return [];
  const seen: FavoriteBusSighting[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const item = entry as Partial<FavoriteBusSighting>;
    if (!Number.isFinite(item.at) || typeof item.line !== "string") continue;
    seen.push({
      at: item.at as number,
      line: item.line,
      operatorName: typeof item.operatorName === "string" ? item.operatorName : "",
    });
  }
  return seen.sort((a, b) => a.at - b.at).slice(-MAX_SIGHTINGS);
}

export function loadFavoriteBuses(): FavoriteBusItem[] {
  const value = readStorageJson<unknown>(FAVORITE_BUSES_KEY);
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is FavoriteBusItem => {
    if (!entry || typeof entry !== "object") return false;
    const item = entry as Partial<FavoriteBusItem>;
    return typeof item.vehicleId === "string" &&
      typeof item.routeName === "string" &&
      typeof item.operatorName === "string" &&
      Number.isFinite(item.lat) &&
      Number.isFinite(item.lon) &&
      Number.isFinite(item.lastSeen);
  }).map((item) => ({ ...item, sightings: normalizeSightings(item.sightings) })).slice(0, 100);
}

export function saveFavoriteBuses(items: FavoriteBusItem[]): boolean {
  return writeStorageJson(
    FAVORITE_BUSES_KEY,
    items.slice(-100).map((item) => ({ ...item, sightings: normalizeSightings(item.sightings) })),
  );
}

/**
 * Dopisuje do ulubionych autobusów świeże zapisy GPS (kiedy i na jakiej linii).
 * Zwraca `null`, gdy nic się nie zmieniło — wtedy nie ma po co zapisywać
 * localStorage ani przerenderowywać listy.
 */
export function recordFavoriteBusSightings(
  favorites: FavoriteBusItem[],
  vehicles: LiveBusVehicle[],
  nowMs = Date.now(),
): FavoriteBusItem[] | null {
  if (!favorites.length || !vehicles.length) return null;
  const byId = new Map(vehicles.map((vehicle) => [vehicle.vehicleId, vehicle]));
  let changed = false;

  const next = favorites.map((favorite) => {
    const live = byId.get(favorite.vehicleId);
    if (!live) return favorite;
    const sights = normalizeSightings(favorite.sightings);
    const last = sights.at(-1);
    const line = String(live.routeName ?? "").trim();
    const fresh = !last || nowMs - last.at >= SIGHTING_MIN_GAP_MS;
    // Nowy wpis tylko przy świeżym kontakcie albo zmianie linii — zwykłe
    // odświeżenie pozycji co 10 s aktualizuje wyłącznie współrzędne.
    const newEntry = fresh || (last?.line ?? "") !== line;

    const merged = newEntry
      ? [...sights, { at: nowMs, line, operatorName: live.operatorName }]
      : sights;

    const nextRoute = line || favorite.routeName;
    // Bez znacznika czasu z GPS zostaje poprzedni — nie nadpisujemy go „0”.
    const nextLastSeen = live.timestamp || favorite.lastSeen;
    if (
      !newEntry &&
      favorite.lat === live.lat &&
      favorite.lon === live.lon &&
      favorite.routeName === nextRoute &&
      favorite.operatorName === live.operatorName &&
      favorite.lastSeen === nextLastSeen
    ) {
      return favorite;
    }

    changed = true;
    return {
      ...favorite,
      routeName: nextRoute,
      operatorName: live.operatorName || favorite.operatorName,
      lat: live.lat,
      lon: live.lon,
      lastSeen: nextLastSeen,
      sightings: merged.slice(-MAX_SIGHTINGS),
    };
  });

  return changed ? next : null;
}

/** Czytelny opis ostatniego kontaktu: data, godzina i linia. */
export function describeSighting(
  sighting: FavoriteBusSighting | undefined,
  nowMs = Date.now(),
): string {
  if (!sighting) return "brak zapisanych sygnałów";
  const when = `${formatWarsawShortDate(sighting.at)}, ${formatWarsawClock(sighting.at)}`;
  const line = sighting.line ? `linia ${sighting.line}` : "bez linii";
  return `${when} · ${line}${describeAge(sighting.at, nowMs)}`;
}

/** „2 min temu” / „3 godz. temu” / „5 dni temu” — bez zewnętrznych bibliotek. */
export function describeAge(at: number, nowMs = Date.now()): string {
  if (!Number.isFinite(at) || at <= 0) return "";
  const diff = Math.max(0, nowMs - at);
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return " · teraz";
  if (minutes < 60) return ` · ${minutes} min temu`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return ` · ${hours} godz. temu`;
  const days = Math.floor(hours / 24);
  return ` · ${days} ${days === 1 ? "dzień" : "dni"} temu`;
}

/** Linie, na których wóz był widziany, od najczęstszej — do podsumowania w panelu. */
export function sightingLines(sightings: FavoriteBusSighting[] | undefined): string[] {
  if (!sightings?.length) return [];
  const stats = new Map<string, { count: number; lastAt: number }>();
  for (const sighting of sightings) {
    const line = sighting.line.trim();
    if (!line) continue;
    const current = stats.get(line);
    stats.set(line, {
      count: (current?.count ?? 0) + 1,
      lastAt: Math.max(current?.lastAt ?? 0, sighting.at),
    });
  }
  // Najczęstsza linia pierwsza; przy remisie wygrywa ta widziana ostatnio.
  return [...stats.entries()]
    .sort((a, b) => b[1].count - a[1].count || b[1].lastAt - a[1].lastAt)
    .map(([line]) => line);
}

export function loadFavoriteLines(): FavoriteLineItem[] {
  const value = readStorageJson<unknown>(FAVORITE_LINES_KEY);
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is FavoriteLineItem => {
    if (!entry || typeof entry !== "object") return false;
    const item = entry as Partial<FavoriteLineItem>;
    return typeof item.shortName === "string" &&
      typeof item.longName === "string" &&
      typeof item.color === "string";
  }).slice(0, 100);
}

export function saveFavoriteLines(items: FavoriteLineItem[]): boolean {
  return writeStorageJson(FAVORITE_LINES_KEY, items.slice(-100));
}
