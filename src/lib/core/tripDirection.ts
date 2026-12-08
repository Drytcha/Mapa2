/**
 * Kierunek kursu, gdy źródło GPS milczy.
 *
 * Linia 30 (Wałbrzych – Świebodzice, od 1.12.2026) jedzie w `positions` z
 * `headsign: null` i `upcomingStops: []` — źródło nie publikuje ani kierunku,
 * ani rozkładu kursu. Bez tych pól rekord historii miał `destination`, `firstStop`
 * i `lastStop` równe `"—"`, więc filtr `hasHistoryTripDetails()` w panelu
 * „Historia kursów" odrzucał **każdy** kurs linii 30, mimo że wpisy powstawały
 * w D1. Dodatkowo bez `headsign` klucz kursu spadał do `30_dest_<slot>` i zmieniał
 * się przy zmianie slotu, więc jeden przejazd rozpadał się na kilka rekordów.
 *
 * Ten moduł wylicza kierunek z tego, co źródło jednak podaje: z przystanków
 * obsługiwanych przez linię i z bieżącej pozycji autobusu. Końce relacji to
 * skrajne przystanki wzdłuż głównej osi trasy (PCA) — nie dwa przystanki
 * najdalsze od średniej, bo linia 30 ma dwa skupiska przystanków (Wałbrzych
 * i Świebodzice) i taka miara wskazywałaby dwa przystanki obok siebie.
 */

export interface DirectionStop {
  name: string;
  lat: number;
  lon: number;
}

export interface TripEnds {
  /** Koniec relacji, w stronę którego jedzie wóz (to trafia do `destination`). */
  terminus: string;
  /** Przeciwny koniec — początek kursu, gdy źródło nie podaje przystanków. */
  origin: string;
}

/** Pozycja dalej niż to od każdego przystanku linii nie daje podstaw do kierunku. */
const STOP_MATCH_M = 1_500;
/** Dwa wpisy bliższe niż to opisują ten sam przystanek (perony, warianty nazwy). */
const SAME_STOP_M = 250;
const METERS_PER_DEGREE = 111_320;

function metersBetween(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const r = Math.PI / 180;
  const h =
    Math.sin(((bLat - aLat) * r) / 2) ** 2 +
    Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(((bLon - aLon) * r) / 2) ** 2;
  return 12_742_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function distanceToNearestStop(
  position: { lat: number; lon: number },
  stops: readonly DirectionStop[],
): number | null {
  let best: number | null = null;
  for (const stop of stops) {
    if (!Number.isFinite(stop.lat) || !Number.isFinite(stop.lon)) continue;
    const meters = metersBetween(position.lat, position.lon, stop.lat, stop.lon);
    if (best === null || meters < best) best = meters;
  }
  return best;
}

interface Axis {
  centerLat: number;
  centerLon: number;
  axisX: number;
  axisY: number;
}

/** Główna oś trasy: pierwsza składowa PCA przystanków danej linii. */
function routeAxis(stops: readonly DirectionStop[]): Axis | null {
  if (stops.length < 2) return null;
  const centerLat = stops.reduce((sum, s) => sum + s.lat, 0) / stops.length;
  const centerLon = stops.reduce((sum, s) => sum + s.lon, 0) / stops.length;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const stop of stops) {
    const x = (stop.lon - centerLon) * METERS_PER_DEGREE * Math.cos((centerLat * Math.PI) / 180);
    const y = (stop.lat - centerLat) * METERS_PER_DEGREE;
    sxx += x * x;
    syy += y * y;
    sxy += x * y;
  }
  if (sxx + syy === 0) return null;
  const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  return { centerLat, centerLon, axisX: Math.cos(angle), axisY: Math.sin(angle) };
}

function projectOnAxis(position: { lat: number; lon: number }, axis: Axis): number {
  const x =
    (position.lon - axis.centerLon) *
    METERS_PER_DEGREE *
    Math.cos((axis.centerLat * Math.PI) / 180);
  const y = (position.lat - axis.centerLat) * METERS_PER_DEGREE;
  return x * axis.axisX + y * axis.axisY;
}

function validStops(stops: readonly DirectionStop[]): DirectionStop[] {
  // Ta sama nazwa na dwóch peronach to jeden przystanek, nie dwa różne końce.
  const unique = new Map<string, DirectionStop>();
  for (const stop of stops) {
    if (!Number.isFinite(stop.lat) || !Number.isFinite(stop.lon) || !stop.name.trim()) continue;
    if (!unique.has(stop.name)) unique.set(stop.name, stop);
  }
  return [...unique.values()];
}

/**
 * Oba końce relacji: skrajne przystanki wzdłuż głównej osi trasy.
 * Zwraca `null`, gdy linia ma mniej niż dwa różne przystanki.
 */
export function relationEnds(
  stops: readonly DirectionStop[],
): [DirectionStop, DirectionStop] | null {
  const valid = validStops(stops);
  const axis = routeAxis(valid);
  if (!axis) return null;
  const ranked = valid
    .map((stop) => ({ stop, t: projectOnAxis(stop, axis) }))
    .sort((a, b) => a.t - b.t);
  const low = ranked[0].stop;
  const high = ranked[ranked.length - 1].stop;
  if (metersBetween(low.lat, low.lon, high.lat, high.lon) < SAME_STOP_M) return null;
  return [low, high];
}

/**
 * Kierunek kursu z pozycji: koniec relacji, do którego wóz realnie jedzie.
 * `null`, gdy wóz stoi poza przystankami linii (zajezdnia, objazd) albo linia
 * nie ma w bazie dwóch różnych krańcówek.
 */
export function inferTripEnds(
  position: { lat: number; lon: number },
  stops: readonly DirectionStop[],
): TripEnds | null {
  const valid = validStops(stops);
  const ends = relationEnds(valid);
  const axis = routeAxis(valid);
  if (!ends || !axis) return null;
  const nearest = distanceToNearestStop(position, valid);
  if (nearest === null || nearest > STOP_MATCH_M) return null;
  const [low, high] = ends;
  const t = projectOnAxis(position, axis);
  const middle = (projectOnAxis(low, axis) + projectOnAxis(high, axis)) / 2;
  // Wóz po stronie dolnego końca jedzie do górnego (i odwrotnie).
  if (t <= middle) return { terminus: high.name, origin: low.name };
  return { terminus: low.name, origin: high.name };
}
