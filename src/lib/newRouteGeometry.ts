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
import { pointToSegmentMeters } from "./core/spatial";
import { routeThroughStopsViaOsrm } from "./routeEditorGeometry";

export interface RoutePoint {
  name: string;
  lat: number;
  lon: number;
  stopId?: string | null;
}

/** A road-routing anchor on the leg after `legIndex`; it is not a bus stop. */
export interface NewRouteViaPoint {
  lat: number;
  lon: number;
  legIndex: number;
}

/** Inserts non-stop road anchors between the corresponding ordered stops. */
export function interleaveRouteViaPoints(
  points: readonly RoutePoint[],
  viaPoints: readonly NewRouteViaPoint[] = [],
): RoutePoint[] {
  const ordered: RoutePoint[] = [];
  let viaNumber = 0;
  for (let index = 0; index < points.length; index += 1) {
    ordered.push(points[index]);
    if (index >= points.length - 1) continue;
    for (const via of viaPoints) {
      if (via.legIndex !== index) continue;
      ordered.push({
        name: `Punkt pośredni ${++viaNumber}`,
        lat: via.lat,
        lon: via.lon,
      });
    }
  }
  return ordered;
}

/** Finds the stop-to-stop leg closest to a map coordinate. */
export function nearestRouteLegIndex(
  points: readonly RoutePoint[],
  target: { lat: number; lon: number },
): { legIndex: number; distanceMeters: number } {
  let legIndex = -1;
  let distanceMeters = Number.POSITIVE_INFINITY;
  for (let index = 0; index < points.length - 1; index += 1) {
    const start = points[index];
    const end = points[index + 1];
    const distance = pointToSegmentMeters(
      target.lat,
      target.lon,
      start.lat,
      start.lon,
      end.lat,
      end.lon,
    ).distance;
    if (distance < distanceMeters) {
      legIndex = index;
      distanceMeters = distance;
    }
  }
  return { legIndex, distanceMeters };
}

function occurrenceIndex<T>(items: readonly T[], target: T, occurrence: number): number {
  let seen = 0;
  for (let index = 0; index < items.length; index += 1) {
    if (items[index] !== target) continue;
    if (seen === occurrence) return index;
    seen += 1;
  }
  return -1;
}

/**
 * Keeps via anchors attached to the same stop leg when the stop list is edited.
 * If a leg is split or reordered, the closest resulting leg is chosen instead
 * of leaving a via point attached to an unrelated numeric index.
 */
export function remapRouteViaPoints(
  previousStops: readonly RoutePoint[],
  nextStops: readonly RoutePoint[],
  viaPoints: readonly NewRouteViaPoint[] = [],
): NewRouteViaPoint[] {
  if (nextStops.length < 2) return [];
  return viaPoints.flatMap((via) => {
    if (
      !Number.isInteger(via.legIndex) ||
      via.legIndex < 0 ||
      via.legIndex >= previousStops.length - 1
    )
      return [];
    const previousStart = previousStops[via.legIndex];
    const previousEnd = previousStops[via.legIndex + 1];
    const startOccurrence = previousStops
      .slice(0, via.legIndex)
      .filter((point) => point === previousStart).length;
    const endOccurrence = previousStops
      .slice(0, via.legIndex + 1)
      .filter((point) => point === previousEnd).length;
    const startIndex = occurrenceIndex(nextStops, previousStart, startOccurrence);
    const endIndex = occurrenceIndex(nextStops, previousEnd, endOccurrence);
    const candidateLegs =
      startIndex >= 0 && endIndex > startIndex
        ? Array.from({ length: endIndex - startIndex }, (_, offset) => startIndex + offset)
        : Array.from({ length: nextStops.length - 1 }, (_, index) => index);
    let nearest = candidateLegs[0] ?? 0;
    let nearestDistance = Number.POSITIVE_INFINITY;
    for (const index of candidateLegs) {
      const start = nextStops[index];
      const end = nextStops[index + 1];
      const distance = pointToSegmentMeters(
        via.lat,
        via.lon,
        start.lat,
        start.lon,
        end.lat,
        end.lon,
      ).distance;
      if (distance < nearestDistance) {
        nearest = index;
        nearestDistance = distance;
      }
    }
    return [{ ...via, legIndex: nearest }];
  });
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
 * Buduje linię przez przystanki i opcjonalne punkty pośrednie OSRM. Długie
 * trasy są dzielone na fragmenty, a nieudany fragment zostaje linią prostą.
 */
export async function buildRouteBetweenPoints(
  input: readonly RoutePoint[],
  signal?: AbortSignal,
  viaPoints: readonly NewRouteViaPoint[] = [],
): Promise<BuiltRoute> {
  const points = dedupeRoutePoints(input);
  // Keep the source indices intact for leg-bound vias; duplicate stops are
  // sanitized by the OSRM routing helper after their anchors have been placed.
  if (points.length < 2) {
    const straightStops = points.map((point): [number, number] => [point.lat, point.lon]);
    return { path: straightStops, snapped: false, points, lengthMeters: 0 };
  }
  const routingViaPoints =
    points.length === input.length ? viaPoints : remapRouteViaPoints(input, points, viaPoints);
  const routingPoints = interleaveRouteViaPoints(points, routingViaPoints);
  const straight = routingPoints.map((point): [number, number] => [point.lat, point.lon]);
  try {
    const result = await routeThroughStopsViaOsrm(
      routingPoints.map(({ lat, lon }) => ({ lat, lon })),
      signal,
    );
    const clean = result.path.length >= 2 ? result.path : straight;
    const snapped = result.totalChunks > 0 && result.snappedChunks === result.totalChunks;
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
