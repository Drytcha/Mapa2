/**
 * Pure geometry and OSRM road-snapping utilities for the Planner Line Route Editor.
 */

import { cumulativeRouteMeters, distanceCoords, pointToSegmentMeters } from "./core/spatial";
import { withRoutingSlot } from "./requests";
import { BUS_ROUTING_URL, ROUTING_PROFILE } from "./services";

export type LatLng = [number, number];

const COORD_PRECISION = 1e6;
const MIN_POINT_SPACING_M = 0.5;
const OSRM_CHUNK_SIZE = 20;

export function roundCoord(point: readonly [number, number]): LatLng {
  return [
    Math.round(point[0] * COORD_PRECISION) / COORD_PRECISION,
    Math.round(point[1] * COORD_PRECISION) / COORD_PRECISION,
  ];
}

export function isValidLatLng(point: unknown): point is LatLng {
  return (
    Array.isArray(point) &&
    point.length >= 2 &&
    typeof point[0] === "number" &&
    typeof point[1] === "number" &&
    Number.isFinite(point[0]) &&
    Number.isFinite(point[1]) &&
    Math.abs(point[0]) <= 90 &&
    Math.abs(point[1]) <= 180
  );
}

/** Filters invalid coordinates, rounds to 6 decimals, and collapses duplicate adjacent points. */
export function sanitizePath(points: readonly (readonly [number, number])[]): LatLng[] {
  const out: LatLng[] = [];
  for (const raw of points) {
    if (!isValidLatLng(raw)) continue;
    const pt = roundCoord(raw);
    const prev = out[out.length - 1];
    if (prev && distanceCoords(prev[0], prev[1], pt[0], pt[1]) < MIN_POINT_SPACING_M) {
      continue;
    }
    out.push(pt);
  }
  return out;
}

/**
 * Check that a polyline visits every routing anchor in the requested order.
 *
 * OSRM snaps input coordinates to roads, so the routing helpers deliberately
 * put the requested coordinates back into the returned path. A saved or an
 * in-flight preview can nevertheless contain an older shape. This small guard
 * lets callers reject that shape instead of drawing markers beside a line which
 * no longer passes through them. A one-metre tolerance covers coordinate
 * rounding without hiding a genuinely missed stop.
 */
export function pathHasOrderedPoints(
  path: readonly (readonly [number, number])[] | undefined,
  anchors: readonly (readonly [number, number])[],
  toleranceMeters = 1,
): boolean {
  if (
    !path ||
    path.length < 2 ||
    anchors.length < 2 ||
    !path.every(isValidLatLng) ||
    !anchors.every(isValidLatLng)
  ) {
    return false;
  }
  const first = anchors[0];
  const last = anchors[anchors.length - 1];
  const pathFirst = path[0];
  const pathLast = path[path.length - 1];
  if (
    distanceCoords(pathFirst[0], pathFirst[1], first[0], first[1]) > toleranceMeters ||
    distanceCoords(pathLast[0], pathLast[1], last[0], last[1]) > toleranceMeters
  ) {
    return false;
  }

  // Greedy matching is sufficient for an ordered subsequence: choosing the
  // earliest matching vertex always leaves the largest possible remainder.
  let cursor = 0;
  for (const anchor of anchors) {
    while (
      cursor < path.length &&
      distanceCoords(path[cursor][0], path[cursor][1], anchor[0], anchor[1]) > toleranceMeters
    ) {
      cursor += 1;
    }
    if (cursor >= path.length) return false;
    // Do not advance here: two identical anchors may share one vertex.
  }
  return true;
}

/**
 * Douglas-Peucker simplification in real meters. Always keeps the first and last vertex.
 * Ideal for turning dense 400-point GTFS shapes into clean, draggable road-corner vertices.
 */
export function simplifyPath(points: readonly LatLng[], toleranceMeters = 8): LatLng[] {
  if (points.length <= 2 || toleranceMeters <= 0) {
    return points.map((pt) => roundCoord(pt));
  }

  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;

  const stack: Array<[number, number]> = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [start, end] = stack.pop()!;
    if (end - start <= 1) continue;
    const a = points[start];
    const b = points[end];
    let maxDist = -1;
    let maxIndex = -1;
    for (let i = start + 1; i < end; i += 1) {
      const { distance } = pointToSegmentMeters(points[i][0], points[i][1], a[0], a[1], b[0], b[1]);
      if (distance > maxDist) {
        maxDist = distance;
        maxIndex = i;
      }
    }
    if (maxDist > toleranceMeters && maxIndex > start && maxIndex < end) {
      keep[maxIndex] = 1;
      stack.push([start, maxIndex], [maxIndex, end]);
    }
  }

  const result: LatLng[] = [];
  for (let i = 0; i < points.length; i += 1) {
    if (keep[i]) result.push(roundCoord(points[i]));
  }
  return result;
}

/** Inserts a new vertex along the closest segment of `points`. */
export function insertVertexOnPath(
  points: readonly LatLng[],
  clickPoint: LatLng,
): { nextPoints: LatLng[]; insertedIndex: number } {
  const rounded = roundCoord(clickPoint);
  if (points.length === 0) {
    return { nextPoints: [rounded], insertedIndex: 0 };
  }
  if (points.length === 1) {
    return { nextPoints: [roundCoord(points[0]), rounded], insertedIndex: 1 };
  }

  let bestSeg = 0;
  let bestDist = Number.POSITIVE_INFINITY;
  for (let i = 0; i < points.length - 1; i += 1) {
    const { distance } = pointToSegmentMeters(
      rounded[0],
      rounded[1],
      points[i][0],
      points[i][1],
      points[i + 1][0],
      points[i + 1][1],
    );
    if (distance < bestDist) {
      bestDist = distance;
      bestSeg = i;
    }
  }

  const insertedIndex = bestSeg + 1;
  const nextPoints = [...points.slice(0, insertedIndex), rounded, ...points.slice(insertedIndex)];
  return { nextPoints, insertedIndex };
}

/** Moves a single vertex to `nextCoord`. */
export function moveVertexInPath(
  points: readonly LatLng[],
  index: number,
  nextCoord: LatLng,
): LatLng[] {
  if (index < 0 || index >= points.length) return [...points];
  const next = [...points];
  next[index] = roundCoord(nextCoord);
  return next;
}

/** Removes a vertex at `index`. */
export function removeVertexFromPath(
  points: readonly LatLng[],
  index: number,
  minPoints = 2,
): LatLng[] {
  if (points.length <= minPoints || index < 0 || index >= points.length) {
    return [...points];
  }
  return [...points.slice(0, index), ...points.slice(index + 1)];
}

export interface SelectionBounds {
  south: number;
  west: number;
  north: number;
  east: number;
}

/**
 * Indices that need a visible editor handle. Unlike a display-only overview,
 * the editor must not thin out dense geometry: every in-view vertex remains
 * grabbable. Endpoints and selected vertices stay visible at the edge of the
 * viewport as well, so they cannot be lost while editing.
 */
export function visibleRouteVertexIndices(
  points: readonly LatLng[],
  isInView: (point: LatLng, index: number) => boolean,
  selected: ReadonlySet<number>,
): number[] {
  const last = points.length - 1;
  const indices: number[] = [];
  for (let index = 0; index < points.length; index += 1) {
    if (index === 0 || index === last || selected.has(index) || isInView(points[index], index)) {
      indices.push(index);
    }
  }
  return indices;
}

/** Returns sorted indices of all vertices located inside geographic `bounds`. */
export function findVerticesInBounds(points: readonly LatLng[], bounds: SelectionBounds): number[] {
  const s = Math.min(bounds.south, bounds.north);
  const n = Math.max(bounds.south, bounds.north);
  const w = Math.min(bounds.west, bounds.east);
  const e = Math.max(bounds.west, bounds.east);
  const out: number[] = [];
  for (let i = 0; i < points.length; i += 1) {
    const [lat, lon] = points[i];
    if (lat >= s && lat <= n && lon >= w && lon <= e) {
      out.push(i);
    }
  }
  return out;
}

/**
 * Removes multiple vertex indices at once while preserving at least `minPoints` (default 2).
 * If removing every requested vertex would leave fewer than `minPoints`, endpoints (first/last)
 * are preserved first so the route remains valid.
 */
export function removeVerticesFromPath(
  points: readonly LatLng[],
  indices: Iterable<number>,
  minPoints = 2,
): { nextPoints: LatLng[]; removedCount: number } {
  const toRemove = new Set<number>();
  for (const idx of indices) {
    if (Number.isInteger(idx) && idx >= 0 && idx < points.length) {
      toRemove.add(idx);
    }
  }
  if (toRemove.size === 0 || points.length <= minPoints) {
    return { nextPoints: [...points], removedCount: 0 };
  }

  const maxRemovable = Math.max(0, points.length - minPoints);
  if (toRemove.size > maxRemovable) {
    // Preserve route endpoints first (start, then end), then earliest indices.
    if (toRemove.has(0) && toRemove.size > maxRemovable) {
      toRemove.delete(0);
    }
    if (toRemove.has(points.length - 1) && toRemove.size > maxRemovable) {
      toRemove.delete(points.length - 1);
    }
    if (toRemove.size > maxRemovable) {
      const sorted = [...toRemove].sort((a, b) => a - b);
      let excess = sorted.length - maxRemovable;
      for (let i = 0; i < sorted.length && excess > 0; i += 1) {
        toRemove.delete(sorted[i]);
        excess -= 1;
      }
    }
  }

  const nextPoints: LatLng[] = [];
  for (let i = 0; i < points.length; i += 1) {
    if (!toRemove.has(i)) nextPoints.push(points[i]);
  }
  return {
    nextPoints,
    removedCount: points.length - nextPoints.length,
  };
}

/** Finds the nearest vertex index on `points` to `target`. */
export function nearestVertexOnPath(
  points: readonly LatLng[],
  target: LatLng,
): { index: number; distanceMeters: number } {
  let bestIndex = -1;
  let bestDist = Number.POSITIVE_INFINITY;
  for (let i = 0; i < points.length; i += 1) {
    const d = distanceCoords(points[i][0], points[i][1], target[0], target[1]);
    if (d < bestDist) {
      bestDist = d;
      bestIndex = i;
    }
  }
  return { index: bestIndex, distanceMeters: bestDist };
}

/**
 * Replaces the sub-path between indices `startIdx` and `endIdx` (inclusive) with `replacement`.
 * If `startIdx > endIdx`, the replacement is reversed automatically so route orientation stays intact.
 */
export function replacePathSegment(
  points: readonly LatLng[],
  startIdx: number,
  endIdx: number,
  replacement: readonly LatLng[],
): LatLng[] {
  if (
    startIdx < 0 ||
    endIdx < 0 ||
    startIdx >= points.length ||
    endIdx >= points.length ||
    startIdx === endIdx
  ) {
    return [...points];
  }
  const reversed = startIdx > endIdx;
  const lo = reversed ? endIdx : startIdx;
  const hi = reversed ? startIdx : endIdx;
  const middle = reversed ? [...replacement].reverse() : [...replacement];
  const merged = [
    ...points.slice(0, lo),
    ...(middle.length > 0 ? middle : [points[lo], points[hi]]),
    ...points.slice(hi + 1),
  ];
  return sanitizePath(merged);
}

/** Snaps the first and last vertex of `points` to the first and last stop coordinates. */
export function snapEndsToStops(
  points: readonly LatLng[],
  firstStop: { lat: number; lon: number } | null,
  lastStop: { lat: number; lon: number } | null,
): LatLng[] {
  if (points.length < 2) return [...points];
  const next = points.map((pt) => roundCoord(pt));
  if (firstStop && Number.isFinite(firstStop.lat) && Number.isFinite(firstStop.lon)) {
    const start: LatLng = roundCoord([firstStop.lat, firstStop.lon]);
    if (distanceCoords(next[0][0], next[0][1], start[0], start[1]) > 15) {
      next.unshift(start);
    } else {
      next[0] = start;
    }
  }
  if (lastStop && Number.isFinite(lastStop.lat) && Number.isFinite(lastStop.lon)) {
    const end: LatLng = roundCoord([lastStop.lat, lastStop.lon]);
    const tail = next[next.length - 1];
    if (distanceCoords(tail[0], tail[1], end[0], end[1]) > 15) {
      next.push(end);
    } else {
      next[next.length - 1] = end;
    }
  }
  return sanitizePath(next);
}

interface OsrmGeometry {
  coordinates?: unknown;
}

interface OsrmStep {
  geometry?: OsrmGeometry;
  distance?: number;
}

interface OsrmRouteJson {
  code?: string;
  routes?: Array<{
    distance?: number;
    geometry?: OsrmGeometry;
    /** OSRM returns one leg per pair of requested waypoints. */
    legs?: Array<{
      geometry?: OsrmGeometry;
      steps?: OsrmStep[];
    }>;
  }>;
  /** Snapped input locations and their distance from the requested points. */
  waypoints?: Array<{ distance?: number; location?: [number, number] }>;
}

const MAX_OSRM_WAYPOINT_GAP_METERS = 150;
const OSRM_RETRY_RADIUS_METERS = 1000;
const OSRM_TIMEOUT_MS = 12_000;

export interface OsrmRoutingOptions {
  /** Force straight continuation at waypoints (the historical editor default). */
  continueStraight?: boolean;
}

/** Convert GeoJSON [lon, lat] coordinates to the application's [lat, lon] order. */
function osrmPath(value: unknown): LatLng[] {
  if (!Array.isArray(value)) return [];
  const coordinates: LatLng[] = [];
  for (const entry of value) {
    if (
      !Array.isArray(entry) ||
      entry.length < 2 ||
      typeof entry[0] !== "number" ||
      typeof entry[1] !== "number" ||
      !Number.isFinite(entry[0]) ||
      !Number.isFinite(entry[1]) ||
      Math.abs(entry[1]) > 90 ||
      Math.abs(entry[0]) > 180
    ) {
      // Do not silently bridge across a malformed GeoJSON coordinate.
      return [];
    }
    coordinates.push([entry[1], entry[0]]);
  }
  return sanitizePath(coordinates);
}

function osrmGeometryPath(geometry: OsrmGeometry | undefined): LatLng[] {
  return osrmPath(geometry?.coordinates);
}

/**
 * Join independent OSRM legs/steps without losing the first point of a leg.
 * A road-snapped endpoint is not necessarily identical to the requested stop;
 * keeping both points preserves a continuous, honest connector in that case.
 */
function joinOsrmPaths(paths: readonly (readonly LatLng[])[]): LatLng[] {
  const merged: LatLng[] = [];
  for (const path of paths) {
    if (path.length === 0) continue;
    if (merged.length === 0) {
      merged.push(...path);
      continue;
    }
    const previous = merged[merged.length - 1];
    const first = path[0];
    const skipDuplicate =
      distanceCoords(previous[0], previous[1], first[0], first[1]) < MIN_POINT_SPACING_M ? 1 : 0;
    merged.push(...path.slice(skipDuplicate));
  }
  return sanitizePath(merged);
}

/** Add the requested stop coordinates around a road-snapped leg. */
function anchorRoadLeg(path: readonly LatLng[], start: LatLng, end: LatLng): LatLng[] | null {
  if (path.length < 2) return null;
  // OSRM normally starts and ends a leg on the road, not at the input stop.
  // Keep both points: the short connector is honest and the stop remains on
  // the rendered route instead of disappearing beside it.
  return joinOsrmPaths([[start], path, [end]]);
}

function pathMatchesWaypointEnds(
  path: readonly LatLng[],
  start: LatLng,
  end: LatLng,
  maxGapMeters: number,
): boolean {
  if (path.length < 2) return false;
  const first = path[0];
  const last = path[path.length - 1];
  return (
    distanceCoords(first[0], first[1], start[0], start[1]) <= maxGapMeters &&
    distanceCoords(last[0], last[1], end[0], end[1]) <= maxGapMeters
  );
}

function validSnapMetadata(
  snappedWaypoints: readonly { distance?: number }[] | undefined,
  waypointCount: number,
  maxGapMeters: number,
): boolean {
  if (!snappedWaypoints) return true;
  return (
    snappedWaypoints.length === waypointCount &&
    snappedWaypoints.every(
      (waypoint) =>
        typeof waypoint.distance !== "number" ||
        (Number.isFinite(waypoint.distance) &&
          waypoint.distance >= 0 &&
          waypoint.distance <= maxGapMeters),
    )
  );
}

/**
 * Prefer OSRM's own leg/step geometries. Besides being more accurate, this
 * avoids guessing where an intermediate stop occurred on a looping polyline.
 * Every requested waypoint is retained as an explicit anchor, including when
 * OSRM snapped it to a different point on the road.
 */
function osrmRoutePath(
  route: NonNullable<OsrmRouteJson["routes"]>[number],
  waypoints: readonly LatLng[],
  snappedWaypoints: readonly { distance?: number }[] | undefined,
  maxSnapDistance: number,
): LatLng[] | null {
  if (!validSnapMetadata(snappedWaypoints, waypoints.length, maxSnapDistance)) return null;
  const expectedLegs = waypoints.length - 1;
  if (Array.isArray(route.legs) && route.legs.length === expectedLegs) {
    const legs: LatLng[][] = [];
    let complete = true;
    for (let index = 0; index < route.legs.length; index += 1) {
      const leg = route.legs[index];
      const start = waypoints[index];
      const end = waypoints[index + 1];
      const parsedSteps = (leg.steps ?? []).map((step) => osrmGeometryPath(step.geometry));
      const stepsComplete = parsedSteps.every(
        (path, stepIndex) => path.length >= 2 || leg.steps?.[stepIndex]?.distance === 0,
      );
      const stepPath =
        parsedSteps.length > 0 && stepsComplete
          ? joinOsrmPaths(parsedSteps.filter((path) => path.length >= 2))
          : null;
      const candidates = [stepPath, osrmGeometryPath(leg.geometry)];
      let anchoredLeg: LatLng[] | null = null;
      for (const candidate of candidates) {
        if (!candidate || !pathMatchesWaypointEnds(candidate, start, end, maxSnapDistance))
          continue;
        anchoredLeg = anchorRoadLeg(candidate, start, end);
        if (anchoredLeg && anchoredLeg.length >= 2) break;
      }
      if (!anchoredLeg || anchoredLeg.length < 2) {
        complete = false;
        break;
      }
      legs.push(anchoredLeg);
    }
    if (complete) {
      const path = joinOsrmPaths(legs);
      if (path.length >= 2) return path;
    }
  }

  const overall = osrmGeometryPath(route.geometry);
  if (overall.length < 2) return null;
  // The overall geometry is only a legacy fallback. Use the same radius as
  // the request so a wider-radius retry cannot silently drop a waypoint.
  return anchorPathAtWaypoints(overall, waypoints, maxSnapDistance);
}

async function requestOsrmJson(url: string, signal?: AbortSignal): Promise<OsrmRouteJson | null> {
  return withRoutingSlot(async () => {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const controller = new AbortController();
    let timedOut = false;
    const abort = () => controller.abort();
    signal?.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, OSRM_TIMEOUT_MS);
    try {
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) return null;
      const data = (await response.json()) as OsrmRouteJson;
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      return data;
    } catch (error) {
      const aborted = error instanceof DOMException && error.name === "AbortError";
      if (!timedOut && (signal?.aborted || aborted)) throw error;
      return null;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    }
  }, signal);
}

/** Put every requested waypoint on the returned road geometry, in route order. */
function anchorPathAtWaypoints(
  path: readonly LatLng[],
  waypoints: readonly LatLng[],
  maxGapMeters = MAX_OSRM_WAYPOINT_GAP_METERS,
): LatLng[] | null {
  if (path.length < 2 || waypoints.length < 2) return null;

  const firstGap = distanceCoords(path[0][0], path[0][1], waypoints[0][0], waypoints[0][1]);
  const last = path[path.length - 1];
  const lastWaypoint = waypoints[waypoints.length - 1];
  const lastGap = distanceCoords(last[0], last[1], lastWaypoint[0], lastWaypoint[1]);
  if (firstGap > maxGapMeters || lastGap > maxGapMeters) {
    return null;
  }

  const anchors: Array<{ segment: number; t: number; point: LatLng; waypoint: LatLng }> = [];
  let minimumProgress = 0;
  for (let waypointIndex = 1; waypointIndex < waypoints.length - 1; waypointIndex += 1) {
    const waypoint = waypoints[waypointIndex];
    let best: { segment: number; t: number; progress: number; distance: number } | null = null;
    for (let segment = Math.floor(minimumProgress); segment < path.length - 1; segment += 1) {
      const start = path[segment];
      const end = path[segment + 1];
      const projection = pointToSegmentMeters(
        waypoint[0],
        waypoint[1],
        start[0],
        start[1],
        end[0],
        end[1],
      );
      const progress = segment + projection.t;
      if (progress + 1e-8 < minimumProgress) continue;
      if (!best || projection.distance < best.distance) {
        best = { segment, t: projection.t, progress, distance: projection.distance };
      }
    }
    if (!best || best.distance > maxGapMeters) return null;
    const start = path[best.segment];
    const end = path[best.segment + 1];
    anchors.push({
      segment: best.segment,
      t: best.t,
      point: [start[0] + (end[0] - start[0]) * best.t, start[1] + (end[1] - start[1]) * best.t],
      waypoint,
    });
    minimumProgress = best.progress;
  }

  const result: LatLng[] = [roundCoord(waypoints[0])];
  const append = (point: LatLng) => {
    const rounded = roundCoord(point);
    const previous = result[result.length - 1];
    if (!previous || distanceCoords(previous[0], previous[1], rounded[0], rounded[1]) >= 0.5) {
      result.push(rounded);
    }
  };
  const appendWaypoint = (point: LatLng) => {
    const rounded = roundCoord(point);
    const previous = result[result.length - 1];
    if (previous && distanceCoords(previous[0], previous[1], rounded[0], rounded[1]) < 0.5) {
      result[result.length - 1] = rounded;
    } else {
      result.push(rounded);
    }
  };

  append(path[0]);
  let anchorIndex = 0;
  for (let segment = 0; segment < path.length - 1; segment += 1) {
    while (anchors[anchorIndex]?.segment === segment) {
      const anchor = anchors[anchorIndex++];
      append(anchor.point);
      appendWaypoint(anchor.waypoint);
      append(anchor.point);
    }
    append(path[segment + 1]);
  }
  appendWaypoint(lastWaypoint);
  return result.length >= 2 ? result : null;
}

/**
 * Routes an ordered list of waypoints along real streets via OSRM.
 *
 * The first request uses a conservative snap radius. If OSRM cannot snap one
 * of the stops, a single wider-radius retry often fixes the request without
 * turning the whole route into a straight line. Every failure still returns a
 * usable straight fallback; callers can therefore render and save a draft.
 */
export async function routeSegmentViaOsrm(
  waypoints: readonly LatLng[],
  signal?: AbortSignal,
  options: OsrmRoutingOptions = {},
): Promise<{ path: LatLng[]; snapped: boolean }> {
  const clean = sanitizePath(waypoints);
  if (clean.length < 2) return { path: clean, snapped: false };

  const coordsStr = clean.map(([lat, lon]) => `${lon.toFixed(6)},${lat.toFixed(6)}`).join(";");
  const attempt = async (
    radius: number,
  ): Promise<{ data: OsrmRouteJson | null; path: LatLng[] | null }> => {
    const radiuses = clean.map(() => radius).join(";");
    // steps=true gives us one geometry per leg. It is intentional: using the
    // overall polyline plus geometric guesswork breaks on loops and repeated
    // streets. Older servers simply omit these optional leg geometries.
    const continueStraight = options.continueStraight ?? true;
    const url = `${BUS_ROUTING_URL}/route/v1/${ROUTING_PROFILE}/${coordsStr}?overview=full&geometries=geojson&steps=true&alternatives=false&continue_straight=${continueStraight}&radiuses=${radiuses}`;
    const data = await requestOsrmJson(url, signal);
    if (!data || data.code !== "Ok") return { data, path: null };
    const route = data.routes?.[0];
    return {
      data,
      path: route ? osrmRoutePath(route, clean, data.waypoints, radius) : null,
    };
  };

  try {
    let result = await attempt(MAX_OSRM_WAYPOINT_GAP_METERS);
    const retryable =
      result.data &&
      (result.data.code === "Ok" || ["NoRoute", "NoSegment"].includes(result.data.code ?? ""));
    if (!result.path && retryable) {
      result = await attempt(OSRM_RETRY_RADIUS_METERS);
    }
    if (result.path && result.path.length >= 2) {
      return { path: result.path, snapped: true };
    }
  } catch (error) {
    if (
      signal?.aborted ||
      (error instanceof Error && error.name === "AbortError") ||
      (error instanceof DOMException && error.name === "AbortError")
    ) {
      throw error;
    }
  }
  return { path: clean, snapped: false };
}

/**
 * Builds a complete road-snapped polyline through all stops of a variant in chunks.
 * Guarantees a continuous polyline even if an individual chunk cannot be routed by OSRM.
 */
export async function routeThroughStopsViaOsrm(
  stops: ReadonlyArray<{ lat: number; lon: number }>,
  signal?: AbortSignal,
  onProgress?: (done: number, total: number) => void,
  options: OsrmRoutingOptions = {},
): Promise<{ path: LatLng[]; snappedChunks: number; totalChunks: number }> {
  const coords = sanitizePath(stops.map((s) => [s.lat, s.lon] as LatLng));
  if (coords.length < 2) {
    return { path: coords, snappedChunks: 0, totalChunks: 0 };
  }

  const chunks: LatLng[][] = [];
  for (let i = 0; i < coords.length - 1; i += OSRM_CHUNK_SIZE - 1) {
    const slice = coords.slice(i, Math.min(coords.length, i + OSRM_CHUNK_SIZE));
    if (slice.length >= 2) chunks.push(slice);
  }

  const merged: LatLng[] = [];
  let snappedChunks = 0;
  for (let c = 0; c < chunks.length; c += 1) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const { path, snapped } = await routeSegmentViaOsrm(chunks[c], signal, options);
    if (snapped) snappedChunks += 1;
    // Do not blindly remove path[0]: after road snapping it can differ from
    // the previous chunk's final point. Keeping both preserves continuity.
    const combined = joinOsrmPaths([merged, path]);
    merged.length = 0;
    merged.push(...combined);
    onProgress?.(c + 1, chunks.length);
  }

  return {
    path: sanitizePath(merged),
    snappedChunks,
    totalChunks: chunks.length,
  };
}

interface ProjectionCandidate {
  alongM: number;
  perpM: number;
}

const CLUSTER_GAP_M = 220;
const MAX_CANDIDATES_PER_STOP = 6;

function findProjectionCandidates(
  path: readonly LatLng[],
  cumDist: readonly number[],
  stop: { lat: number; lon: number },
): ProjectionCandidate[] {
  const clusters: ProjectionCandidate[] = [];
  let globalBest: ProjectionCandidate = { alongM: 0, perpM: Number.POSITIVE_INFINITY };

  for (let i = 0; i < path.length - 1; i += 1) {
    const a = path[i];
    const b = path[i + 1];
    const segLen = cumDist[i + 1] - cumDist[i];
    const { distance, t } = pointToSegmentMeters(stop.lat, stop.lon, a[0], a[1], b[0], b[1]);
    const alongM = cumDist[i] + segLen * t;

    if (distance < globalBest.perpM) {
      globalBest = { alongM, perpM: distance };
    }

    if (distance <= 650) {
      const last = clusters[clusters.length - 1];
      if (last && alongM - last.alongM <= CLUSTER_GAP_M) {
        if (distance < last.perpM) {
          clusters[clusters.length - 1] = { alongM, perpM: distance };
        }
      } else {
        clusters.push({ alongM, perpM: distance });
      }
    }
  }

  if (!clusters.length) return [globalBest];
  if (clusters.length <= MAX_CANDIDATES_PER_STOP) return clusters;
  return clusters
    .sort((a, b) => a.perpM - b.perpM)
    .slice(0, MAX_CANDIDATES_PER_STOP)
    .sort((a, b) => a.alongM - b.alongM);
}

export interface CorridorMatchResult {
  matched: boolean;
  score: number;
  startAlongM: number;
  endAlongM: number;
  coveredStops: number;
  totalStops: number;
  avgErrorMeters: number;
  maxErrorMeters: number;
}

/**
 * Aligns an ordered sequence of trip stops monotonically along a master direction corridor.
 * Automatically distinguishes forward ("tam") vs reverse ("z powrotem") trips and detects
 * whether a shortened trip is covered by the corridor vs a divergent branch.
 */
export function matchStopsToCorridor(
  corridor: readonly LatLng[],
  stops: ReadonlyArray<{ lat: number; lon: number }>,
): CorridorMatchResult {
  const empty: CorridorMatchResult = {
    matched: false,
    score: -Infinity,
    startAlongM: 0,
    endAlongM: 0,
    coveredStops: 0,
    totalStops: stops.length,
    avgErrorMeters: Infinity,
    maxErrorMeters: Infinity,
  };
  if (corridor.length < 2 || stops.length < 2) return empty;

  const cumDist = cumulativeRouteMeters(corridor);
  const totalCorridorM = cumDist[cumDist.length - 1] ?? 0;
  if (!(totalCorridorM > 20)) return empty;

  const candidates = stops.map((stop) => findProjectionCandidates(corridor, cumDist, stop));
  const m = stops.length;

  // Dynamic programming to pick non-decreasing projections minimizing perpendicular error.
  const dp: number[][] = candidates.map((list) => new Array<number>(list.length).fill(Infinity));
  const prevIdx: number[][] = candidates.map((list) => new Array<number>(list.length).fill(-1));

  for (let c = 0; c < candidates[0].length; c += 1) {
    dp[0][c] = candidates[0][c].perpM;
  }

  for (let k = 1; k < m; k += 1) {
    const prevList = candidates[k - 1];
    const currList = candidates[k];
    for (let c = 0; c < currList.length; c += 1) {
      const curr = currList[c];
      let bestCost = Infinity;
      let bestP = 0;
      for (let p = 0; p < prevList.length; p += 1) {
        const delta = curr.alongM - prevList[p].alongM;
        const stepPenalty =
          delta >= -40 ? (delta < 0 ? Math.abs(delta) * 0.5 : 0) : 12_000 + Math.abs(delta) * 5;
        const cost = dp[k - 1][p] + curr.perpM + stepPenalty;
        if (cost < bestCost) {
          bestCost = cost;
          bestP = p;
        }
      }
      dp[k][c] = bestCost;
      prevIdx[k][c] = bestP;
    }
  }

  let endC = 0;
  for (let c = 1; c < dp[m - 1].length; c += 1) {
    if (dp[m - 1][c] < dp[m - 1][endC]) endC = c;
  }

  const chosen = new Array<ProjectionCandidate>(m);
  let cur = endC;
  for (let k = m - 1; k >= 0; k -= 1) {
    chosen[k] = candidates[k][cur];
    cur = prevIdx[k][cur];
    if (cur < 0) cur = 0;
  }

  const startAlongM = chosen[0].alongM;
  const endAlongM = chosen[m - 1].alongM;
  const forwardSpan = endAlongM - startAlongM;

  let stopChainM = 0;
  for (let k = 0; k < m - 1; k += 1) {
    stopChainM += distanceCoords(stops[k].lat, stops[k].lon, stops[k + 1].lat, stops[k + 1].lon);
  }

  let sumErr = 0;
  let maxErr = 0;
  let coveredStops = 0;
  let forwardSteps = 0;
  for (let k = 0; k < m; k += 1) {
    const err = chosen[k].perpM;
    sumErr += err;
    if (err > maxErr) maxErr = err;
    if (err <= 320) coveredStops += 1;
    if (k > 0 && chosen[k].alongM >= chosen[k - 1].alongM - 40) {
      forwardSteps += 1;
    }
  }

  const avgErrorMeters = sumErr / m;
  const coveredRatio = coveredStops / m;
  const forwardStepRatio = forwardSteps / (m - 1);
  const endpointsOk = chosen[0].perpM <= 380 && chosen[m - 1].perpM <= 380;
  const spanOk = forwardSpan > 40 && (stopChainM <= 200 || forwardSpan >= stopChainM * 0.45);

  const matched =
    endpointsOk && spanOk && forwardStepRatio >= 0.85 && coveredRatio >= 0.85 && maxErr <= 550;

  const score = matched
    ? forwardStepRatio * 1000 + coveredRatio * 500 - avgErrorMeters * 2 - maxErr * 0.5
    : -Infinity;

  return {
    matched,
    score,
    startAlongM,
    endAlongM,
    coveredStops,
    totalStops: m,
    avgErrorMeters,
    maxErrorMeters: maxErr,
  };
}

function pointAtDistance(
  path: readonly LatLng[],
  cumDist: readonly number[],
  targetM: number,
): { point: LatLng; segIndex: number } {
  const total = cumDist[cumDist.length - 1] ?? 0;
  const clamped = Math.max(0, Math.min(total, targetM));
  for (let i = 0; i < cumDist.length - 1; i += 1) {
    if (clamped <= cumDist[i + 1] || i === cumDist.length - 2) {
      const segLen = cumDist[i + 1] - cumDist[i];
      const ratio = segLen > 1e-6 ? (clamped - cumDist[i]) / segLen : 0;
      const lat = path[i][0] + (path[i + 1][0] - path[i][0]) * ratio;
      const lon = path[i][1] + (path[i + 1][1] - path[i][1]) * ratio;
      return { point: roundCoord([lat, lon]), segIndex: i };
    }
  }
  return { point: roundCoord(path[path.length - 1]), segIndex: path.length - 2 };
}

/** Extracts the exact sub-polyline between `startM` and `endM` meters along `path`. */
export function slicePolylineByDistance(
  path: readonly LatLng[],
  startM: number,
  endM: number,
): LatLng[] {
  if (path.length < 2 || endM <= startM) return [];
  const cumDist = cumulativeRouteMeters(path);
  const start = pointAtDistance(path, cumDist, startM);
  const end = pointAtDistance(path, cumDist, endM);
  const out: LatLng[] = [start.point];
  for (let i = start.segIndex + 1; i <= end.segIndex; i += 1) {
    out.push(roundCoord(path[i]));
  }
  out.push(end.point);
  return sanitizePath(out);
}

/**
 * Slices a master direction corridor cleanly for a specific trip's stops (handles full
 * and shortened courses alike, connecting first/last stop cleanly without overshooting).
 */
export function sliceCorridorForTrip(
  corridor: readonly LatLng[],
  stops: ReadonlyArray<{ lat: number; lon: number }>,
): { match: CorridorMatchResult; path: LatLng[] | null } {
  const match = matchStopsToCorridor(corridor, stops);
  if (!match.matched) return { match, path: null };

  const sliced = slicePolylineByDistance(corridor, match.startAlongM, match.endAlongM);
  if (sliced.length < 2) return { match, path: null };

  const first = stops[0];
  const last = stops[stops.length - 1];
  const out = [...sliced];
  const firstGap = distanceCoords(out[0][0], out[0][1], first.lat, first.lon);
  if (firstGap > 18 && firstGap <= 380) {
    out.unshift(roundCoord([first.lat, first.lon]));
  }
  const tail = out[out.length - 1];
  const lastGap = distanceCoords(tail[0], tail[1], last.lat, last.lon);
  if (lastGap > 18 && lastGap <= 380) {
    out.push(roundCoord([last.lat, last.lon]));
  }
  return { match, path: sanitizePath(out) };
}

/**
 * Builds an opposite-direction path starting from the other direction's fixed corridor.
 * With `snapToRoads=true`, routes the reversed anchors through OSRM so one-way streets
 * and roundabouts follow the legal return direction automatically.
 */
export async function buildOppositeDirectionPath(
  sourcePath: readonly LatLng[],
  targetStops: ReadonlyArray<{ lat: number; lon: number }>,
  snapToRoads: boolean,
  signal?: AbortSignal,
): Promise<{ path: LatLng[]; snapped: boolean }> {
  const reversed = sanitizePath([...sourcePath].reverse());
  if (reversed.length < 2) {
    return { path: [], snapped: false };
  }

  const firstStop = targetStops[0] ?? null;
  const lastStop = targetStops.length >= 2 ? targetStops[targetStops.length - 1] : null;

  if (!snapToRoads) {
    return {
      path: snapEndsToStops(reversed, firstStop, lastStop),
      snapped: false,
    };
  }

  // Sample clean anchors ~every 450 m along the reversed corridor (max ~18 anchors)
  // so OSRM follows the exact streets fixed in the other direction while obeying one-way lanes.
  const cum = cumulativeRouteMeters(reversed);
  const total = cum[cum.length - 1] ?? 0;
  const anchors: Array<{ lat: number; lon: number }> = [];
  if (firstStop) anchors.push({ lat: firstStop.lat, lon: firstStop.lon });
  const stepM = Math.max(350, total / 16);
  let nextM = firstStop ? stepM : 0;
  while (nextM < total - 180) {
    const { point } = pointAtDistance(reversed, cum, nextM);
    anchors.push({ lat: point[0], lon: point[1] });
    nextM += stepM;
  }
  if (lastStop) {
    anchors.push({ lat: lastStop.lat, lon: lastStop.lon });
  } else {
    const tail = reversed[reversed.length - 1];
    anchors.push({ lat: tail[0], lon: tail[1] });
  }

  const { path, snappedChunks } = await routeThroughStopsViaOsrm(anchors, signal);
  if (path.length >= 2 && snappedChunks > 0) {
    return { path: snapEndsToStops(path, firstStop, lastStop), snapped: true };
  }
  return { path: snapEndsToStops(reversed, firstStop, lastStop), snapped: false };
}
