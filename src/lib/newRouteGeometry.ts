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
import { distanceCoords, pointToSegmentMeters } from "./core/spatial";
import { pathHasOrderedPoints, routeThroughStopsViaOsrm } from "./routeEditorGeometry";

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

type RoutePath = readonly (readonly [number, number])[];
type RouteCoordinate = { lat: number; lon: number };

interface RouteProjection {
  segment: number;
  t: number;
  progress: number;
  distance: number;
}

/** Project stops onto the road geometry without losing their route order. */
function routeAnchorsOnPath(
  path: RoutePath,
  points: readonly RouteCoordinate[],
): RouteProjection[] | null {
  if (path.length < 2 || points.length < 2) return null;
  const anchors: RouteProjection[] = [];
  let position = 0;
  for (let stopIndex = 0; stopIndex < points.length; stopIndex += 1) {
    const stop = points[stopIndex];
    let best: RouteProjection | null = null;
    const firstSegment = Math.max(0, Math.floor(position));
    for (let segment = firstSegment; segment < path.length - 1; segment += 1) {
      const start = path[segment];
      const end = path[segment + 1];
      const projection = pointToSegmentMeters(
        stop.lat,
        stop.lon,
        start[0],
        start[1],
        end[0],
        end[1],
      );
      const progress = segment + projection.t;
      if (progress + 1e-8 < position) continue;
      if (
        !best ||
        projection.distance < best.distance - 0.01 ||
        (stopIndex === points.length - 1 && Math.abs(projection.distance - best.distance) <= 0.01)
      ) {
        best = { segment, t: projection.t, progress, distance: projection.distance };
      }
    }
    // An unrelated saved shape must not silently assign a new anchor to an
    // arbitrary leg. The straight-line fallback remains available to the UI.
    if (!best || best.distance > 1000) return null;
    anchors.push(best);
    position = best.progress;
  }
  return anchors;
}

function pointAtRouteProgress(path: RoutePath, progress: number): [number, number] {
  const segment = Math.min(path.length - 2, Math.max(0, Math.floor(progress)));
  const t = Math.max(0, Math.min(1, progress - segment));
  const start = path[segment];
  const end = path[segment + 1];
  return [start[0] + (end[0] - start[0]) * t, start[1] + (end[1] - start[1]) * t];
}

interface RouteLegProjection {
  progress: number;
  distance: number;
}

/** Closest point on just one stop-to-stop portion of the road polyline. */
function closestRouteLegProjection(
  path: RoutePath,
  target: { lat: number; lon: number },
  startProgress: number,
  endProgress: number,
): RouteLegProjection {
  if (endProgress < startProgress) {
    return { progress: startProgress, distance: Number.POSITIVE_INFINITY };
  }
  if (startProgress === endProgress && startProgress >= path.length - 1) {
    const end = path[path.length - 1];
    return {
      progress: startProgress,
      distance: distanceCoords(target.lat, target.lon, end[0], end[1]),
    };
  }
  let best: RouteLegProjection = { progress: startProgress, distance: Number.POSITIVE_INFINITY };
  const firstSegment = Math.max(0, Math.floor(startProgress));
  const lastSegment = Math.min(path.length - 2, Math.ceil(endProgress));
  for (let segment = firstSegment; segment <= lastSegment; segment += 1) {
    if (segment + 1 < startProgress || segment > endProgress) continue;
    const start = path[segment];
    const end = path[segment + 1];
    const projection = pointToSegmentMeters(
      target.lat,
      target.lon,
      start[0],
      start[1],
      end[0],
      end[1],
    );
    const progress = segment + projection.t;
    const clamped = Math.max(startProgress, Math.min(endProgress, progress));
    let distance = projection.distance;
    if (Math.abs(clamped - progress) > 1e-8) {
      const point = pointAtRouteProgress(path, clamped);
      distance = distanceCoords(target.lat, target.lon, point[0], point[1]);
    }
    if (distance < best.distance) best = { progress: clamped, distance };
  }
  return best;
}

function distanceToRouteLeg(
  path: RoutePath,
  target: { lat: number; lon: number },
  startProgress: number,
  endProgress: number,
): number {
  return closestRouteLegProjection(path, target, startProgress, endProgress).distance;
}

/**
 * Finds the stop-to-stop leg closest to a map coordinate. When the current
 * road geometry is supplied, projections are ordered along that geometry;
 * straight stop-to-stop lines are only a fallback for a missing/broken shape.
 */
export function nearestRouteLegIndex(
  points: readonly RouteCoordinate[],
  target: { lat: number; lon: number },
  path?: RoutePath,
): { legIndex: number; distanceMeters: number } {
  if (path && path.length >= 2) {
    const anchors = routeAnchorsOnPath(path, points);
    if (anchors) {
      let legIndex = -1;
      let distanceMeters = Number.POSITIVE_INFINITY;
      for (let index = 0; index < points.length - 1; index += 1) {
        const distance = distanceToRouteLeg(
          path,
          target,
          anchors[index].progress,
          anchors[index + 1].progress,
        );
        if (distance < distanceMeters) {
          legIndex = index;
          distanceMeters = distance;
        }
      }
      if (legIndex >= 0 && Number.isFinite(distanceMeters)) return { legIndex, distanceMeters };
    }
  }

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

/**
 * Keep anchors grouped by stop leg. By default their order within a leg follows
 * the existing road shape; `preserveOrder` keeps the planner's click order.
 * The latter is important when several manually selected points are added one
 * after another, including points clicked in the opposite geometric direction.
 */
export function orderRouteViaPoints(
  points: readonly RouteCoordinate[],
  viaPoints: readonly NewRouteViaPoint[],
  path?: RoutePath,
  preserveOrder = false,
): NewRouteViaPoint[] {
  if (viaPoints.length < 2) return [...viaPoints];
  if (preserveOrder) {
    return viaPoints
      .map((via, index) => ({ via, index }))
      .sort((a, b) => a.via.legIndex - b.via.legIndex || a.index - b.index)
      .map(({ via }) => via);
  }
  if (!path || path.length < 2) return [...viaPoints];
  const anchors = routeAnchorsOnPath(path, points);
  if (!anchors) return [...viaPoints];
  return viaPoints
    .map((via, index) => {
      if (
        !Number.isInteger(via.legIndex) ||
        via.legIndex < 0 ||
        via.legIndex >= points.length - 1
      ) {
        return { via, index, progress: Number.POSITIVE_INFINITY };
      }
      const projection = closestRouteLegProjection(
        path,
        via,
        anchors[via.legIndex].progress,
        anchors[via.legIndex + 1].progress,
      );
      return { via, index, progress: projection.progress };
    })
    .sort((a, b) => a.via.legIndex - b.via.legIndex || a.progress - b.progress || a.index - b.index)
    .map(({ via }) => via);
}

/** Reverse stop legs and the order of anchors within each leg. */
export function reverseRouteViaPoints(
  points: readonly RouteCoordinate[],
  viaPoints: readonly NewRouteViaPoint[],
): NewRouteViaPoint[] {
  if (points.length < 2) return [];
  const lastLeg = points.length - 2;
  return viaPoints
    .map((via, index) => ({
      via: { ...via, legIndex: lastLeg - via.legIndex },
      index,
    }))
    .filter(
      ({ via }) => Number.isInteger(via.legIndex) && via.legIndex >= 0 && via.legIndex <= lastLeg,
    )
    .sort((a, b) => a.via.legIndex - b.via.legIndex || b.index - a.index)
    .map(({ via }) => via);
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
  path?: RoutePath,
  preserveViaOrder = false,
): Promise<BuiltRoute> {
  const points = dedupeRoutePoints(input);
  // Keep the source indices intact for leg-bound vias; duplicate stops are
  // sanitized by the OSRM routing helper after their anchors have been placed.
  if (points.length < 2) {
    const straightStops = points.map((point): [number, number] => [point.lat, point.lon]);
    return { path: straightStops, snapped: false, points, lengthMeters: 0 };
  }
  const routingViaPoints = orderRouteViaPoints(
    points,
    points.length === input.length ? viaPoints : remapRouteViaPoints(input, points, viaPoints),
    path,
    preserveViaOrder,
  );
  const routingPoints = interleaveRouteViaPoints(points, routingViaPoints);
  const straight = routingPoints.map((point): [number, number] => [point.lat, point.lon]);
  try {
    const result = await routeThroughStopsViaOsrm(
      routingPoints.map(({ lat, lon }) => ({ lat, lon })),
      signal,
      undefined,
      // A bus loop may need a U-turn at a via anchor. Other editors keep the
      // historical straight-continuation default through routeSegmentViaOsrm.
      { continueStraight: routingViaPoints.length === 0 },
    );
    const requireOrderedAnchors = preserveViaOrder || routingViaPoints.length > 0;
    const clean =
      result.path.length >= 2 &&
      (!requireOrderedAnchors || pathHasOrderedPoints(result.path, straight))
        ? result.path
        : straight;
    const snapped =
      clean !== straight && result.totalChunks > 0 && result.snappedChunks === result.totalChunks;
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
