/**
 * Geometria trasy z listy przystanków.
 *
 * Trasa w planerze to **przystanki**, nie dowolne punkty, więc trzeba je
 * najpierw uporządkować (kolejność kliknięć bywa przypadkowa), a dopiero
 * potem prowadzić po ulicach. OSRM bywa niedostępny (CSP, offline, limit
 * zapytań), więc wynik zawsze jest poprawną, ciągłą linią: najpierw próba
 * dopasowania do ulic, w ostateczności odcinki proste między przystankami.
 * Trasa „prawie po ulicach” jest lepsza niż brak podglądu.
 */
import { routeSegmentViaOsrm } from "./routeEditorGeometry";

export interface RoutePoint {
  name: string;
  lat: number;
  lon: number;
  stopId?: string | null;
}

export function distanceMeters(
  a: { lat: number; lon: number },
  b: { lat: number; lon: number },
): number {
  const R = 6_371_000;
  const toRad = (value: number) => (value * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Kolejność przystanków z kliknięć.
 *
 * Dwa kolejne kliknięcia w ten sam przystanek to pomyłka, a nie zawracanie na trasie —
 * drugi odrzucamy. Gdy planista klika „grupami”, kolejność kliknięć jest już
 * sensowna, więc jej nie zgadujemy: sortowanie po współrzędnych potrafi
 * odwrócić pętlę (np. trasa przez centrum i z powrotem).
 */
export function dedupeRoutePoints(points: readonly RoutePoint[]): RoutePoint[] {
  let previous: string | undefined;
  const result: RoutePoint[] = [];
  for (const point of points) {
    const key =
      point.stopId?.trim() || `${point.name}@${point.lat.toFixed(5)},${point.lon.toFixed(5)}`;
    if (previous === key) continue;
    previous = key;
    result.push(point);
  }
  return result;
}

/** Czy kolejne przystanki są tak blisko, że trasa nie ma sensu (ten sam przystanek)? */
export function isDegenerateRoute(points: readonly RoutePoint[]): boolean {
  if (points.length < 2) return true;
  const unique = dedupeRoutePoints(points);
  if (unique.length < 2) return true;
  return distanceMeters(unique[0], unique[unique.length - 1]) < 30 && unique.length === 2;
}

export function routeLengthMeters(points: readonly (readonly [number, number])[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    total += distanceMeters(
      { lat: points[i - 1][0], lon: points[i - 1][1] },
      { lat: points[i][0], lon: points[i][1] },
    );
  }
  return total;
}

export function formatRouteLength(meters: number): string {
  if (!Number.isFinite(meters) || meters <= 0) return "—";
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1).replace(".", ",")} km`;
}

export interface BuiltRoute {
  /** Ciągła linia do narysowania na mapie (lat, lon). */
  path: [number, number][];
  /** `true` = udało się poprowadzić trasę po ulicach (OSRM). */
  snapped: boolean;
  /** Przystanki w kolejności przejazdu. */
  points: RoutePoint[];
  lengthMeters: number;
}

/**
 * Buduje linię trasy. OSRM wołamy raz dla całej listy przystanków; gdy się nie
 * uda, zostają odcinki proste. Timeout i przerwanie są obsługiwane wyżej
 * (`routeSegmentViaOsrm`), więc tutaj nie ma własnego `AbortController`.
 */
export async function buildRouteBetweenPoints(
  input: readonly RoutePoint[],
  signal?: AbortSignal,
): Promise<BuiltRoute> {
  const points = dedupeRoutePoints(input);
  const straight = points.map((point): [number, number] => [point.lat, point.lon]);
  if (points.length < 2) {
    return { path: straight, snapped: false, points, lengthMeters: 0 };
  }
  try {
    const { path, snapped } = await routeSegmentViaOsrm(straight, signal);
    const clean = path.length >= 2 ? path : straight;
    return {
      path: clean,
      snapped,
      points,
      lengthMeters: routeLengthMeters(clean),
    };
  } catch {
    return { path: straight, snapped: false, points, lengthMeters: routeLengthMeters(straight) };
  }
}

/** Skrót do etykiety: pierwszy i ostatni przystanek trasy. */
export function routeEndpointsLabel(points: readonly RoutePoint[]): string {
  const deduped = dedupeRoutePoints(points);
  if (deduped.length === 0) return "";
  if (deduped.length === 1) return deduped[0].name;
  return `${deduped[0].name} → ${deduped[deduped.length - 1].name}`;
}
