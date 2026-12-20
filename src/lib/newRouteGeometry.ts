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
import { routeStops } from "./routePointModel";
import {
  groupSometimesStopBranches,
  mainOffsetRangeForBranch,
  totalVariantLengthMeters,
  trimBranchOverlapWithMain,
  type VariantBranchPath,
  type VariantStopGroup,
} from "./sometimesRouteSegments";

export interface RoutePoint {
  name: string;
  lat: number;
  lon: number;
  stopId?: string | null;
  sometimes?: boolean;
  /** False only for a geometry-only anchor; absent keeps legacy stops compatible. */
  isStop?: boolean;
}

/** A road-routing anchor on the leg after `legIndex`; it is not a bus stop. */
export interface NewRouteViaPoint {
  lat: number;
  lon: number;
  legIndex: number;
}

interface EmbeddedRoutePoints<T extends RoutePoint = RoutePoint> {
  /** Geometry anchors grouped by the real-stop leg after which they occur. */
  byLeg: T[][];
  leading: T[];
  trailing: T[];
}

/**
 * Keeps the position of geometry-only anchors when a legacy/shared array also
 * contains real stops. `legIndex` always refers to real stops, never to the
 * raw array index.
 */
function groupEmbeddedRoutePoints<T extends RoutePoint>(
  points: readonly T[],
  stopCount: number,
): EmbeddedRoutePoints<T> {
  const byLeg = Array.from({ length: Math.max(0, stopCount - 1) }, () => [] as T[]);
  const leading: T[] = [];
  const trailing: T[] = [];
  let stopIndex = -1;
  for (const point of points) {
    if (point.isStop !== false) {
      stopIndex += 1;
      continue;
    }
    if (stopIndex < 0) leading.push(point);
    else if (stopIndex >= stopCount - 1) trailing.push(point);
    else byLeg[stopIndex].push(point);
  }
  return { byLeg, leading, trailing };
}

function sameRouteCoordinate(
  a: { lat: number; lon: number },
  b: { lat: number; lon: number },
): boolean {
  return Math.abs(a.lat - b.lat) < 1e-9 && Math.abs(a.lon - b.lon) < 1e-9;
}

function embeddedViaPoints(groups: EmbeddedRoutePoints): NewRouteViaPoint[] {
  return groups.byLeg.flatMap((anchors, legIndex) =>
    anchors.map((anchor) => ({ lat: anchor.lat, lon: anchor.lon, legIndex })),
  );
}

function mergeRouteViaPoints(
  ...groups: readonly (readonly NewRouteViaPoint[])[]
): NewRouteViaPoint[] {
  const merged: NewRouteViaPoint[] = [];
  for (const group of groups) {
    // Only duplicates across representations are removed. Repeated coordinates
    // within one planner list can be intentional loop anchors and must survive.
    const previousGroups = [...merged];
    for (const via of group) {
      // Do not add this group's earlier entries to `previousGroups`: a loop may
      // deliberately visit the same anchor more than once.
      if (
        previousGroups.some(
          (existing) => existing.legIndex === via.legIndex && sameRouteCoordinate(existing, via),
        )
      ) {
        continue;
      }
      merged.push({ ...via });
    }
  }
  return merged;
}

/**
 * Normalizes the mixed planner representation into the existing new-route
 * draft format: real stops plus edge anchors in `points`, and all internal
 * geometry anchors in `viaPoints`. Edge anchors cannot be represented by a
 * leg-bound via, so they stay in the raw array rather than being lost.
 */
export function normalizeRouteDraftGeometry<T extends RoutePoint>(
  input: readonly T[],
  viaPoints: readonly NewRouteViaPoint[] = [],
): { points: T[]; viaPoints: NewRouteViaPoint[] } {
  const stops = routeStops(input);
  const embedded = groupEmbeddedRoutePoints(input, stops.length);
  const hasEmbeddedAnchors = input.some((point) => point.isStop === false);
  if (!hasEmbeddedAnchors) return { points: [...input], viaPoints: [...viaPoints] };
  return {
    // Keep edge anchors in the raw array because `legIndex` cannot represent
    // them. Internal anchors move to `viaPoints`; interleaving reconstructs the
    // original routing order without counting those anchors as stops.
    points: [...embedded.leading, ...stops, ...embedded.trailing],
    viaPoints: mergeRouteViaPoints(embeddedViaPoints(embedded), viaPoints),
  };
}

/**
 * Inserts non-stop road anchors between the corresponding ordered stops.
 *
 * The input may already contain geometry-only anchors (for example a shared
 * planner `Waypoint[]`). They are preserved and a separately supplied via is
 * not inserted twice when it already names the same coordinate on that leg.
 */
export function interleaveRouteViaPoints(
  input: readonly RoutePoint[],
  viaPoints: readonly NewRouteViaPoint[] = [],
): RoutePoint[] {
  const points = routeStops(input);
  const embedded = groupEmbeddedRoutePoints(input, points.length);
  const ordered: RoutePoint[] = [...embedded.leading];
  let viaNumber = 0;

  for (let stopIndex = 0; stopIndex < points.length; stopIndex += 1) {
    ordered.push(points[stopIndex]);
    if (stopIndex >= points.length - 1) continue;

    const embeddedLegAnchors = [...embedded.byLeg[stopIndex]];
    const legAnchors = [...embeddedLegAnchors];
    for (const via of viaPoints) {
      if (via.legIndex !== stopIndex) continue;
      if (embeddedLegAnchors.some((anchor) => sameRouteCoordinate(anchor, via))) continue;
      legAnchors.push({
        name: `Punkt pośredni ${++viaNumber}`,
        lat: via.lat,
        lon: via.lon,
        isStop: false,
      });
    }
    ordered.push(...legAnchors);
  }
  ordered.push(...embedded.trailing);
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
  const stops = routeStops(points);
  if (stops.length < 2) return true;
  const unique = dedupeRoutePoints(stops);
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
  /** Główna geometria (wyłącznie przystanki stałe, albo pusta gdy `allVariant`). */
  path: [number, number][];
  /** Niezależne, przycięte odgałęzienia dla grup przystanków `sometimes: true`. */
  variantBranches?: VariantBranchPath[];
  /** Prawda, gdy <= 1 przystanków stałych i całość jest rysowana jako wariant. */
  allVariant?: boolean;
  /** `true` = główną trasę (lub całą trasę, gdy brak wariantów) udało się dopasować do ulic. */
  snapped: boolean;
  /** Przystanki w oryginalnej kolejności przejazdu (z flagą `sometimes`). */
  points: RoutePoint[];
  /** Długość główna (lub wariantowa, jeśli `allVariant`). */
  lengthMeters: number;
  /** Długość wyłącznie trasy bazowej (przystanki stałe). */
  mainLengthMeters?: number;
  /** Suma długości widocznych odgałęzień wariantowych. */
  variantLengthMeters?: number;
}

/**
 * Separates leg-bound `viaPoints` between the base fixed-stop route and each
 * variant branch so anchors inside a variant never pull the main line off-course.
 */
export function partitionViaPointsForBranches(
  sourceStops: readonly RoutePoint[],
  fixedStopIndices: readonly number[],
  branches: readonly VariantStopGroup<RoutePoint>[],
  viaPoints: readonly NewRouteViaPoint[],
): { mainViaPoints: NewRouteViaPoint[]; branchViaPoints: Map<string, NewRouteViaPoint[]> } {
  const mainViaPoints: NewRouteViaPoint[] = [];
  const branchViaPoints = new Map<string, NewRouteViaPoint[]>();
  for (const branch of branches) {
    branchViaPoints.set(branch.id, []);
  }
  if (!viaPoints.length) return { mainViaPoints, branchViaPoints };

  for (const via of viaPoints) {
    if (
      !Number.isInteger(via.legIndex) ||
      via.legIndex < 0 ||
      via.legIndex >= sourceStops.length - 1
    ) {
      continue;
    }
    const startStop = sourceStops[via.legIndex];
    const endStop = sourceStops[via.legIndex + 1];
    const touchesVariant = startStop?.sometimes === true || endStop?.sometimes === true;

    if (!touchesVariant) {
      const fixedLeg = fixedStopIndices.indexOf(via.legIndex);
      if (fixedLeg >= 0 && fixedLeg < fixedStopIndices.length - 1) {
        mainViaPoints.push({ ...via, legIndex: fixedLeg });
      }
      continue;
    }

    for (const branch of branches) {
      const localStart = branch.routingStopIndices.indexOf(via.legIndex);
      if (localStart >= 0 && branch.routingStopIndices[localStart + 1] === via.legIndex + 1) {
        branchViaPoints.get(branch.id)?.push({ ...via, legIndex: localStart });
        break;
      }
    }
  }

  return { mainViaPoints, branchViaPoints };
}

function validRoutingCoords(points: readonly RoutePoint[]): RoutePoint[] {
  return points.filter((point) => Number.isFinite(point.lat) && Number.isFinite(point.lon));
}

async function routeSequenceWithFallback(
  routingPoints: readonly RoutePoint[],
  signal?: AbortSignal,
  continueStraight = true,
): Promise<{ path: [number, number][]; snapped: boolean }> {
  const cleanPoints = validRoutingCoords(routingPoints);
  if (cleanPoints.length < 2) {
    return {
      path: cleanPoints.map((point): [number, number] => [point.lat, point.lon]),
      snapped: false,
    };
  }
  const straight = cleanPoints.map((point): [number, number] => [point.lat, point.lon]);
  const hasGeometryAnchors = cleanPoints.some((point) => point.isStop === false);
  try {
    const result = await routeThroughStopsViaOsrm(
      cleanPoints.map(({ lat, lon }) => ({ lat, lon })),
      signal,
      undefined,
      { continueStraight: continueStraight && !hasGeometryAnchors },
    );
    const clean =
      result.path.length >= 2 &&
      (!hasGeometryAnchors || pathHasOrderedPoints(result.path, straight))
        ? result.path
        : straight;
    const snapped =
      clean !== straight && result.totalChunks > 0 && result.snappedChunks === result.totalChunks;
    return { path: clean, snapped };
  } catch {
    return { path: straight, snapped: false };
  }
}

/**
 * Buduje geometrię trasy. Gdy żadnego przystanku nie oznaczono jako `sometimes`,
 * zwraca pojedynczą linię jak dotychczas. Gdy występują przystanki wariantowe,
 * rozdziela routing na trasę główną (wyłącznie przystanki stałe) i osobne,
 * przycięte do punktów rozjazdu odgałęzienia wariantowe.
 */
export async function buildRouteBetweenPoints(
  input: readonly RoutePoint[],
  signal?: AbortSignal,
  viaPoints: readonly NewRouteViaPoint[] = [],
  path?: RoutePath,
  preserveViaOrder = false,
): Promise<BuiltRoute> {
  const sourcePoints = routeStops(input);
  const embedded = groupEmbeddedRoutePoints(input, sourcePoints.length);
  const points = dedupeRoutePoints(sourcePoints);
  const embeddedVias = embeddedViaPoints(embedded);
  const combinedViaPoints = mergeRouteViaPoints(embeddedVias, viaPoints);

  if (points.length < 2) {
    const straightStops = interleaveRouteViaPoints(input, viaPoints).map(
      (point): [number, number] => [point.lat, point.lon],
    );
    const len = routeLengthMeters(straightStops);
    return {
      path: straightStops,
      variantBranches: [],
      snapped: false,
      points,
      lengthMeters: len,
      mainLengthMeters: len,
      variantLengthMeters: 0,
    };
  }

  const hasSometimes = sourcePoints.some((point) => point.sometimes === true);
  if (!hasSometimes) {
    const remappedViaPoints =
      points.length === sourcePoints.length
        ? combinedViaPoints
        : remapRouteViaPoints(sourcePoints, points, combinedViaPoints);
    const routingViaPoints = orderRouteViaPoints(
      points,
      mergeRouteViaPoints(remappedViaPoints),
      path,
      preserveViaOrder,
    );
    const routingPoints = [
      ...embedded.leading,
      ...interleaveRouteViaPoints(points, routingViaPoints),
      ...embedded.trailing,
    ];
    const straight = routingPoints.map((point): [number, number] => [point.lat, point.lon]);
    const hasGeometryAnchors = routingPoints.some((point) => point.isStop === false);
    try {
      const result = await routeThroughStopsViaOsrm(
        routingPoints.map(({ lat, lon }) => ({ lat, lon })),
        signal,
        undefined,
        { continueStraight: !hasGeometryAnchors },
      );
      const requireOrderedAnchors = preserveViaOrder || hasGeometryAnchors;
      const clean =
        result.path.length >= 2 &&
        (!requireOrderedAnchors || pathHasOrderedPoints(result.path, straight))
          ? result.path
          : straight;
      const snapped =
        clean !== straight && result.totalChunks > 0 && result.snappedChunks === result.totalChunks;
      const lengthMeters = routeLengthMeters(clean);
      return {
        path: clean,
        variantBranches: [],
        snapped,
        points,
        lengthMeters,
        mainLengthMeters: lengthMeters,
        variantLengthMeters: 0,
      };
    } catch {
      const lengthMeters = routeLengthMeters(straight);
      return {
        path: straight,
        variantBranches: [],
        snapped: false,
        points,
        lengthMeters,
        mainLengthMeters: lengthMeters,
        variantLengthMeters: 0,
      };
    }
  }

  // Two-layer mode: route fixed stops independently from variant stop groups.
  const grouped = groupSometimesStopBranches(sourcePoints);
  const { mainViaPoints, branchViaPoints } = partitionViaPointsForBranches(
    sourcePoints,
    grouped.fixedStopIndices,
    grouped.branches,
    combinedViaPoints,
  );

  // Leading/trailing geometry anchors belong to the main route only when their
  // adjacent endpoint is a fixed stop; otherwise attach them to the edge variant.
  const leadingOnMain = sourcePoints[0]?.sometimes !== true ? embedded.leading : [];
  const trailingOnMain =
    sourcePoints[sourcePoints.length - 1]?.sometimes !== true ? embedded.trailing : [];

  let mainPath: [number, number][] = [];
  let mainSnapped = false;
  if (!grouped.allVariant && grouped.fixedStops.length >= 2) {
    const fixedDeduped = dedupeRoutePoints(grouped.fixedStops);
    const remappedMainVias =
      fixedDeduped.length === grouped.fixedStops.length
        ? mainViaPoints
        : remapRouteViaPoints(grouped.fixedStops, fixedDeduped, mainViaPoints);
    const orderedMainVias = orderRouteViaPoints(
      fixedDeduped,
      remappedMainVias,
      path,
      preserveViaOrder,
    );
    const mainRoutingPoints = [
      ...leadingOnMain,
      ...interleaveRouteViaPoints(fixedDeduped, orderedMainVias),
      ...trailingOnMain,
    ];
    const mainResult = await routeSequenceWithFallback(mainRoutingPoints, signal, true);
    mainPath = mainResult.path;
    mainSnapped = mainResult.snapped;
  }

  // Route each variant branch independently (U-turns allowed for dead-end pockets).
  const variantBranches: VariantBranchPath[] = [];
  for (const branch of grouped.branches) {
    const branchVias = branchViaPoints.get(branch.id) ?? [];
    const leadingOnBranch =
      branch.startStopIndex === 0 && sourcePoints[0]?.sometimes === true ? embedded.leading : [];
    const trailingOnBranch =
      branch.endStopIndex === sourcePoints.length - 1 &&
      sourcePoints[sourcePoints.length - 1]?.sometimes === true
        ? embedded.trailing
        : [];
    const branchRoutingPoints = [
      ...leadingOnBranch,
      ...interleaveRouteViaPoints(branch.routingStops, branchVias),
      ...trailingOnBranch,
    ];
    const branchResult = await routeSequenceWithFallback(branchRoutingPoints, signal, false);
    const rawBranchPath = branchResult.path;

    if (grouped.allVariant || mainPath.length < 2) {
      variantBranches.push({
        id: branch.id,
        startStopIndex: branch.startStopIndex,
        endStopIndex: branch.endStopIndex,
        prevFixedStopIndex: branch.prevFixedStopIndex,
        nextFixedStopIndex: branch.nextFixedStopIndex,
        path: rawBranchPath,
        rawPath: rawBranchPath,
        snapped: branchResult.snapped,
        overlapsMainOnly: rawBranchPath.length < 2,
      });
      continue;
    }

    const searchRangeOffsets = mainOffsetRangeForBranch(
      mainPath,
      grouped.fixedStops,
      grouped.fixedStopIndices,
      branch,
    );
    const trimmed = trimBranchOverlapWithMain(rawBranchPath, mainPath, {
      hasStartAnchor: branch.prevFixedStopIndex !== null,
      hasEndAnchor: branch.nextFixedStopIndex !== null,
      searchRangeOffsets,
    });

    variantBranches.push({
      id: branch.id,
      startStopIndex: branch.startStopIndex,
      endStopIndex: branch.endStopIndex,
      prevFixedStopIndex: branch.prevFixedStopIndex,
      nextFixedStopIndex: branch.nextFixedStopIndex,
      path: trimmed.path,
      rawPath: rawBranchPath,
      splitPoint: trimmed.splitPoint,
      mergePoint: trimmed.mergePoint,
      snapped: branchResult.snapped,
      overlapsMainOnly: trimmed.overlapsMainOnly,
      collapsedOutAndBack: trimmed.collapsedOutAndBack,
    });
  }

  const mainLengthMeters = routeLengthMeters(mainPath);
  const variantLengthMeters = totalVariantLengthMeters(variantBranches);
  const allVariant = grouped.allVariant || mainPath.length < 2;
  return {
    path: mainPath,
    variantBranches,
    allVariant,
    snapped: allVariant
      ? variantBranches.length > 0 && variantBranches.every((branch) => branch.snapped)
      : mainSnapped,
    points,
    lengthMeters: allVariant ? variantLengthMeters : mainLengthMeters,
    mainLengthMeters,
    variantLengthMeters,
  };
}

/** Skrót do etykiety: pierwszy i ostatni przystanek trasy. */
export function routeEndpointsLabel(points: readonly RoutePoint[]): string {
  const deduped = dedupeRoutePoints(routeStops(points));
  if (deduped.length === 0) return "";
  if (deduped.length === 1) return deduped[0].name;
  return `${deduped[0].name} → ${deduped[deduped.length - 1].name}`;
}
