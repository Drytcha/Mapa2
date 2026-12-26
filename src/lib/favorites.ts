import type { LiveBusVehicle } from "./types";
import {
  formatWarsawClock,
  formatWarsawShortDate,
  readStorageJson,
  warsawDayKey,
  writeStorageJson,
} from "./core/time";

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
  /** Czy powiadamiać (toast + powiadomienie przeglądarki), gdy ten autobus pojawi się na mapie. */
  notifyOnActive?: boolean;
  /** Ostatnie zapisy GPS wozu — najnowsze na końcu, maksymalnie `MAX_SIGHTINGS`. */
  sightings?: FavoriteBusSighting[];
}

export interface FavoriteLineItem {
  shortName: string;
  longName: string;
  color: string;
  textColor?: string;
}

/**
 * Ile pojedynczych zapisów trzymamy na jeden ulubiony autobus.
 * Historia ma pokazywać **zmiany linii w ciągu dnia** (np. 5 do 16:00, potem 18),
 * więc zapas musi starczyć na kilka godzin jazdy: przy 15-minutowym odstępie to
 * ok. 6 dni po ~8 godzin albo 2 dni po 24 h.
 */
export const MAX_SIGHTINGS = 320;
/**
 * Minimalny odstęp między wpisami. Zmiana linii i tak jest zapisywana od razu;
 * ten odstęp ogranicza tylko „te sama linia” — im krótszy, tym dokładniejsza
 * godzina zakończenia okresu (i tym więcej wpisów w localStorage).
 */
export const SIGHTING_MIN_GAP_MS = 5 * 60_000;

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
  return value
    .filter((entry): entry is FavoriteBusItem => {
      if (!entry || typeof entry !== "object") return false;
      const item = entry as Partial<FavoriteBusItem>;
      return (
        typeof item.vehicleId === "string" &&
        typeof item.routeName === "string" &&
        typeof item.operatorName === "string" &&
        Number.isFinite(item.lat) &&
        Number.isFinite(item.lon) &&
        Number.isFinite(item.lastSeen)
      );
    })
    .map((item) => ({
      ...item,
      notifyOnActive: Boolean(item.notifyOnActive),
      sightings: normalizeSightings(item.sightings),
    }))
    .slice(0, 100);
}

export function saveFavoriteBuses(items: FavoriteBusItem[]): boolean {
  return writeStorageJson(
    FAVORITE_BUSES_KEY,
    items.slice(-100).map((item) => ({
      ...item,
      notifyOnActive: item.notifyOnActive ? true : undefined,
      sightings: normalizeSightings(item.sightings),
    })),
  );
}

/** Włącza lub wyłącza powiadomienie o pojawieniu się autobusu na mapie. */
export function toggleFavoriteBusNotify(
  favorites: FavoriteBusItem[],
  vehicleId: string,
  notify?: boolean,
): FavoriteBusItem[] {
  return favorites.map((item) => {
    if (item.vehicleId !== vehicleId) return item;
    const nextNotify = typeof notify === "boolean" ? notify : !item.notifyOnActive;
    return { ...item, notifyOnActive: nextNotify ? true : undefined };
  });
}

/** Dodaje ręcznie wpisany numer taborowy do obserwowanych z włączonym powiadomieniem. */
export function addCustomFavoriteBus(
  favorites: FavoriteBusItem[],
  vehicleId: string,
  notifyOnActive = true,
): FavoriteBusItem[] {
  const trimmed = vehicleId.trim();
  if (!trimmed) return favorites;
  const existing = favorites.find((b) => b.vehicleId === trimmed);
  if (existing) {
    return favorites.map((b) => (b.vehicleId === trimmed ? { ...b, notifyOnActive: true } : b));
  }
  return [
    ...favorites,
    {
      vehicleId: trimmed,
      routeName: "",
      operatorName: "",
      lat: 0,
      lon: 0,
      lastSeen: 0,
      notifyOnActive,
      sightings: [],
    },
  ].slice(-100);
}

/** Prosi o zgodę na powiadomienia w przeglądarce (Web Notifications API). */
export async function requestBusNotificationPermission(): Promise<
  NotificationPermission | "unsupported"
> {
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
  if (Notification.permission === "default") {
    try {
      return await Notification.requestPermission();
    } catch {
      return Notification.permission;
    }
  }
  return Notification.permission;
}

/** Wysyła powiadomienie w tle (bez dźwięku — silent: true). */
export function sendBusNotification(title: string, body: string): boolean {
  if (typeof window === "undefined" || !("Notification" in window)) return false;
  if (Notification.permission !== "granted") return false;
  try {
    new Notification(title, {
      body,
      icon: "/icons/icon-192.png",
      silent: true,
    });
    return true;
  } catch {
    return false;
  }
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
  /**
   * Faza próbkowania (0…`SIGHTING_MIN_GAP_MS`). Dzięki temu kolejne kontakty
   * rozkładają się po całym oknie, a nie „przyklejają” do pełnych minut od
   * pierwszego zapisu — godzina zmiany linii jest dokładniejsza.
   */
  phaseMs = 0,
): FavoriteBusItem[] | null {
  if (!favorites.length || !vehicles.length) return null;
  const byId = new Map(vehicles.map((vehicle) => [vehicle.vehicleId, vehicle]));
  let changed = false;

  const next = favorites.map((favorite) => {
    const live = byId.get(favorite.vehicleId);
    if (!live) return favorite;
    // Bez normalizacji przy każdym odczycie: sortowanie i przycinanie kopii
    // na każdą pozycję GPS (co ~10 s) to niepotrzebna praca. Wpisy i tak
    // dopisujemy chronologicznie, a porządek ustala `loadFavoriteBuses`.
    const sights = favorite.sightings ?? [];
    const last = sights.at(-1);
    const line = String(live.routeName ?? "").trim();
    const fresh = !last || nowMs - last.at >= SIGHTING_MIN_GAP_MS + phaseMs;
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

/** Jeden nieprzerwany okres jazdy wozu na jednej linii, w jednym dniu. */
export interface SightingLinePeriod {
  /** `YYYY-MM-DD` w strefie warszawskiej — okresy nigdy nie mieszają dni. */
  day: string;
  line: string;
  startMs: number;
  endMs: number;
  /** Ile kontaktów GPS potwierdziło ten okres — im więcej, tym pewniejszy. */
  count: number;
}

/** Dwie linie z rzędu traktujemy jako zmianę dopiero po tylu minutach ciszy. */
export const LINE_GAP_MINUTES = 2;

/**
 * Grupuje dziennik GPS w okresy „ta sama linia bez przerwy”.
 *
 * `recordFavoriteBusSightings` zapisuje wpis tylko przy świeżym kontakcie
 * (≥ `SIGHTING_MIN_GAP_MS`), więc rzeczywisty koniec jazdy linią wypada
 * pomiędzy ostatnim a następnym wpisem. Dlatego koniec okresu rozciągamy do
 * następnego zapisu: dzięki temu „linia 5 od 5:30 do 16:00, potem 18” nie
 * gubi ostatnich minut i nie robi sztucznej przerwy między liniami.
 *
 * Jeden dzień to jedna oś czasu — zmiana linii po północy startuje nowy okres
 * (i nie rozciąga poprzedniego w nieskończoność).
 */
export function sightingLinePeriods(
  sightings: FavoriteBusSighting[] | undefined,
): SightingLinePeriod[] {
  if (!sightings?.length) return [];
  const sorted = [...sightings]
    .filter((sighting) => Number.isFinite(sighting.at) && sighting.at > 0)
    .sort((a, b) => a.at - b.at);
  const periods: SightingLinePeriod[] = [];
  for (const sighting of sorted) {
    const day = warsawDayKey(sighting.at);
    const line = sighting.line.trim();
    // Wpis „bez linii” nie przerywa okresu: wóz mógł po prostu nie mieć linii
    // w jednym sygnale GPS. Aktualizujemy wtedy tylko koniec okresu.
    if (!line) {
      const open = periods.at(-1);
      if (open && open.day === day) open.endMs = Math.max(open.endMs, sighting.at);
      continue;
    }
    const open = periods.at(-1);
    if (open && open.day === day && open.line === line) {
      open.endMs = Math.max(open.endMs, sighting.at);
      open.count += 1;
      continue;
    }
    // Nowa linia w tym samym dniu: poprzedni okres kończymy na tym zapisie.
    if (open && open.day === day) open.endMs = Math.max(open.endMs, sighting.at);
    periods.push({ day, line, startMs: sighting.at, endMs: sighting.at, count: 1 });
  }
  return periods;
}

/** Czy w dzienniku wóz naprawdę zmienił linię (a nie tylko potwierdzał jedną). */
export function hasLineChanges(sightings: FavoriteBusSighting[] | undefined): boolean {
  return new Set(sightingLinePeriods(sightings).map((period) => period.line)).size > 1;
}

/** Minuty od północy w strefie warszawskiej (0–1439). */
function minuteOfDay(ms: number): number {
  const clock = formatWarsawClock(ms);
  if (clock === "—") return 0;
  const [hours, minutes] = clock.split(":").map(Number);
  return hours * 60 + minutes;
}

const clockLabel = (minutes: number) =>
  `${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(minutes % 60).padStart(
    2,
    "0",
  )}`;

/**
 * Jedno zdanie do panelu ulubionych:
 * - jedna linia → „Linia 5 · 05:30–16:00”,
 * - zmiana linii → „Linia 5 od 05:30 do 16:00, potem linia 18 od 16:00”,
 *   (ostatni okres nie ma godziny końca — wóz nadal na niej jedzie),
 * - kilka dni → „2 dni · linia 5, 18”.
 */
export function describeLinePeriods(sightings: FavoriteBusSighting[] | undefined): string {
  const periods = sightingLinePeriods(sightings);
  if (!periods.length) return "brak zapisanych linii";
  const lines = [...new Set(periods.map((period) => period.line))];
  const days = new Set(periods.map((period) => period.day));

  if (days.size > 1) {
    return `${days.size} ${days.size === 1 ? "dzień" : "dni"} · linia ${lines.join(", ")}`;
  }
  if (lines.length === 1) {
    return `Linia ${periods[0].line} · ${clockLabel(minuteOfDay(periods[0].startMs))}–${clockLabel(
      minuteOfDay(periods.at(-1)!.endMs),
    )}`;
  }
  return periods
    .map((period, index) => {
      const from = clockLabel(minuteOfDay(period.startMs));
      const isLast = index === periods.length - 1;
      const to = isLast ? null : clockLabel(minuteOfDay(period.endMs));
      if (index === 0) {
        return to ? `Linia ${period.line} od ${from} do ${to}` : `Linia ${period.line} od ${from}`;
      }
      const prefix = index === 1 ? "potem" : "następnie";
      return to
        ? `${prefix} linia ${period.line} od ${from} do ${to}`
        : `${prefix} linia ${period.line} od ${from}`;
    })
    .join(", ");
}

export function loadFavoriteLines(): FavoriteLineItem[] {
  const value = readStorageJson<unknown>(FAVORITE_LINES_KEY);
  if (!Array.isArray(value)) return [];
  return value
    .filter((entry): entry is FavoriteLineItem => {
      if (!entry || typeof entry !== "object") return false;
      const item = entry as Partial<FavoriteLineItem>;
      return (
        typeof item.shortName === "string" &&
        typeof item.longName === "string" &&
        typeof item.color === "string"
      );
    })
    .slice(0, 100);
}

export function saveFavoriteLines(items: FavoriteLineItem[]): boolean {
  return writeStorageJson(FAVORITE_LINES_KEY, items.slice(-100));
}
