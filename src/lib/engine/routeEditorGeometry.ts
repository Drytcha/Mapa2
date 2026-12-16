/**
 * Geometria edytora przebiegów trasy (5.9) — port starego
 * `src/lib/routeEditorGeometry.ts` (c276e5a), dostosowany do obecnego
 * drzewa modułów:
 *  - `pointToSegmentMeters` przeniesiony lokalnie (stary `core/spatial.ts`
 *    już nie istnieje),
 *  - `withRoutingSlot` wg wzoru `createRequestGate(1100)` ze starych
 *    `requests.ts` — kolejka ≥1100 ms między requestami OSRM,
 *  - URL = `ENV.osrmBusUrl` (VITE_OSRM_BUS_URL ‖ VITE_OSRM_URL ‖ demo).
 *
 * Część I (funkcje czyste) i część II (sieć: `routeSegmentViaOsrm`,
 * `routeThroughStopsViaOsrm` — własny AbortController + timeout 12 s).
 */
import { distanceCoords } from "../core/geo";
import { ENV } from "../../config/env";

/** Punkt [lat, lon] — dawne `LatLng` ze starych types.ts. */
type LatLng = [number, number];

const COORD_PRECISION = 1e6;
const MIN_POINT_SPACING_M = 0.5;
const OSRM_CHUNK_SIZE = 20;

const BUS_ROUTING_URL = ENV.osrmBusUrl;

// Lokalny `pointToSegmentMeters` (stary `src/lib/core/spatial.ts`): rzut
// punktu na odcinek w metryce miejskiej (błąd pomijalny w skali miasta).
const LON_METERS_AT_EQUATOR = 111320;
const LAT_METERS_PER_DEG = 110540;
const DEG_TO_RAD = Math.PI / 180;

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

export function pointToSegmentMeters(
  pLat: number,
  pLon: number,
  aLat: number,
  aLon: number,
  bLat: number,
  bLon: number,
): { distance: number; t: number } {
  const lonM = LON_METERS_AT_EQUATOR * Math.cos(pLat * DEG_TO_RAD);
  const latM = LAT_METERS_PER_DEG;
  const ax = (aLon - pLon) * lonM;
  const ay = (aLat - pLat) * latM;
  const bx = (bLon - pLon) * lonM;
  const by = (bLat - pLat) * latM;
  const vx = bx - ax;
  const vy = by - ay;
  const len2 = vx * vx + vy * vy;
  if (len2 <= 1e-6) {
    return { distance: Math.hypot(ax, ay), t: 0 };
  }
  const t = clamp01(-(ax * vx + ay * vy) / len2);
  const px = ax + t * vx;
  const py = ay + t * vy;
  return { distance: Math.hypot(px, py), t };
}

// Kolejka żądań routingowych (port `createRequestGate(1100)`): start zadania
// ≥1100 ms od poprzedniego, z poszanowaniem sygnału abort.
let lastRoutingAt = 0;
const ROUTING_INTERVAL_MS = 1100;

async function withRoutingSlot<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  const wait = Math.max(0, lastRoutingAt + ROUTING_INTERVAL_MS - Date.now());
  if (wait > 0) {
    await new Promise<void>((resolve, reject) => {
      if (signal?.aborted) {
        reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
        return;
      }
      const onAbort = () => {
        clearTimeout(timer);
        reject(signal?.reason ?? new DOMException("Aborted", "AbortError"));
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener("abort", onAbort);
        resolve();
      }, wait);
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }
  if (signal?.aborted) {
    throw signal.reason ?? new DOMException("Aborted", "AbortError");
  }
  lastRoutingAt = Date.now();
  return task();
}

export function roundCoord(p: LatLng): [number, number] {
  return [
    Math.round(p[0] * COORD_PRECISION) / COORD_PRECISION,
    Math.round(p[1] * COORD_PRECISION) / COORD_PRECISION,
  ];
}

export function isValidLatLng(p: LatLng | null | undefined): p is LatLng {
  if (!p || !Array.isArray(p) || p.length < 2) return false;
  const [lat, lon] = p;
  return (
    typeof lat === "number" &&
    typeof lon === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= -90 &&
    lat <= 90 &&
    lon >= -180 &&
    lon <= 180
  );
}

export function sanitizePath(points: LatLng[]): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const point of points) {
    if (!isValidLatLng(point)) continue;
    const rounded = roundCoord(point);
    const prev = out[out.length - 1];
    if (prev && distanceCoords(prev[0], prev[1], rounded[0], rounded[1]) < MIN_POINT_SPACING_M) {
      continue;
    }
    out.push(rounded);
  }
  return out;
}

export function simplifyPath(points: LatLng[], toleranceM = 8): Array<[number, number]> {
  if (points.length <= 2) return sanitizePath(points);
  const clean = sanitizePath(points);
  if (clean.length <= 2) return clean;
  const keep = new Uint8Array(clean.length);
  keep[0] = 1;
  keep[clean.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, clean.length - 1]];
  while (stack.length) {
    const [start, end] = stack.pop() as [number, number];
    if (end <= start + 1) continue;
    const a = clean[start];
    const b = clean[end];
    let maxDist = -1;
    let maxIdx = -1;
    for (let i = start + 1; i < end; i++) {
      const c = clean[i];
      const { distance } = pointToSegmentMeters(c[0], c[1], a[0], a[1], b[0], b[1]);
      if (distance > maxDist) {
        maxDist = distance;
        maxIdx = i;
      }
    }
    if (maxIdx > 0 && maxDist > toleranceM) {
      keep[maxIdx] = 1;
      stack.push([start, maxIdx], [maxIdx, end]);
    }
  }
  const out: Array<[number, number]> = [];
  for (let i = 0; i < clean.length; i++) if (keep[i]) out.push(clean[i]);
  return out;
}

export function insertVertexOnPath(
  points: Array<[number, number]>,
  click: LatLng,
): { path: Array<[number, number]>; index: number } {
  if (points.length < 2) return { path: sanitizePath([...points, click]), index: 0 };
  const [lat, lon] = roundCoord(click);
  let bestSegment = 0;
  let bestDistance = Number.POSITIVE_INFINITY;
  let bestT = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const { distance, t } = pointToSegmentMeters(lat, lon, a[0], a[1], b[0], b[1]);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestSegment = i;
      bestT = t;
    }
  }
  const insertIndex = bestT > 0.5 ? bestSegment + 2 : bestSegment + 1;
  const next = points.slice();
  next.splice(insertIndex, 0, [lat, lon]);
  return { path: sanitizePath(next), index: insertIndex };
}

export function moveVertexInPath(
  points: Array<[number, number]>,
  index: number,
  next: LatLng,
): Array<[number, number]> {
  if (index < 0 || index >= points.length) return sanitizePath(points);
  const copy = points.slice();
  copy[index] = roundCoord(next);
  return sanitizePath(copy);
}

export function removeVertexFromPath(
  points: Array<[number, number]>,
  index: number,
  minPoints = 2,
): Array<[number, number]> {
  if (points.length <= minPoints) return sanitizePath(points);
  if (index < 0 || index >= points.length) return sanitizePath(points);
  const copy = points.slice();
  copy.splice(index, 1);
  return sanitizePath(copy);
}

export function nearestVertexOnPath(
  points: Array<[number, number]>,
  click: LatLng,
  radiusM = 18,
): number | null {
  if (!points.length) return null;
  const [lat, lon] = roundCoord(click);
  let best: number | null = null;
  let bestDistance = radiusM;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const distance = distanceCoords(lat, lon, p[0], p[1]);
    if (distance <= bestDistance) {
      bestDistance = distance;
      best = i;
    }
  }
  return best;
}

export function replacePathSegment(
  points: Array<[number, number]>,
  startIndex: number,
  endIndex: number,
  replacement: LatLng[],
): Array<[number, number]> {
  if (points.length < 2) return sanitizePath(points);
  const start = Math.max(0, Math.min(startIndex, endIndex));
  const end = Math.min(points.length - 1, Math.max(startIndex, endIndex));
  const before = points.slice(0, start);
  const after = points.slice(end + 1);
  const middle = sanitizePath(replacement);
  if (!middle.length) return sanitizePath(points);
  const merged = sanitizePath([...before, ...middle, ...after]);
  return merged.length >= 2 ? merged : sanitizePath(points);
}

export function snapEndsToStops(
  points: Array<[number, number]>,
  firstStop: { lat: number; lon: number } | null,
  lastStop: { lat: number; lon: number } | null,
): Array<[number, number]> {
  if (points.length < 2) return sanitizePath(points);
  const out = points.slice();
  const snapPoint = (pt: { lat: number; lon: number } | null, atStart: boolean): void => {
    if (!pt) return;
    const target = roundCoord([pt.lat, pt.lon]);
    const anchor = atStart ? out[0] : out[out.length - 1];
    const distance = distanceCoords(anchor[0], anchor[1], target[0], target[1]);
    if (distance > 15) {
      if (atStart) out.unshift(target);
      else out.push(target);
    } else {
      if (atStart) out[0] = target;
      else out[out.length - 1] = target;
    }
  };
  snapPoint(firstStop, true);
  snapPoint(lastStop, false);
  return sanitizePath(out);
}

/** Port `routeSegmentViaOsrm` (stary routeEditorGeometry.ts). */
export async function routeSegmentViaOsrm(
  waypoints: LatLng[],
  signal?: AbortSignal,
): Promise<{ path: Array<[number, number]>; snapped: boolean }> {
  const clean = sanitizePath(waypoints);
  if (clean.length < 2) return { path: clean, snapped: false };
  try {
    return await withRoutingSlot(async () => {
      const controller = new AbortController();
      const onAbort = () => controller.abort();
      if (signal?.aborted) controller.abort();
      else signal?.addEventListener("abort", onAbort, { once: true });
      const timeout = setTimeout(() => controller.abort(), 12_000);
      try {
        const coords = clean.map((p) => `${p[1]},${p[0]}`).join(";");
        const url =
          `${BUS_ROUTING_URL}/route/v1/driving/${coords}` +
          `?overview=full&geometries=geojson&continue_straight=true`;
        const response = await fetch(url, { signal: controller.signal });
        if (!response.ok) throw new Error(`OSRM HTTP ${response.status}`);
        const payload = (await response.json()) as {
          code?: string;
          routes?: Array<{ geometry?: { coordinates?: Array<[number, number]> } }>;
        };
        if (payload.code !== "Ok") throw new Error(`OSRM code ${payload.code ?? "?"}`);
        const coordinates = payload.routes?.[0]?.geometry?.coordinates;
        if (!coordinates || coordinates.length < 2) throw new Error("OSRM: brak geometrii");
        const path = sanitizePath(coordinates.map(([lon, lat]) => [lat, lon] as [number, number]));
        return { path: path.length >= 2 ? path : clean, snapped: true };
      } finally {
        clearTimeout(timeout);
        signal?.removeEventListener("abort", onAbort);
      }
    }, signal);
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    // Brak sieci / inny błąd — zwróć ścieżkę wejściową (bez dopasowania).
    return { path: clean, snapped: false };
  }
}

/** Port `routeThroughStopsViaOsrm` — trasa po drogach przez przystanki, chunkami. */
export async function routeThroughStopsViaOsrm(
  stops: Array<{ lat: number; lon: number }>,
  signal?: AbortSignal,
  onProgress?: (done: number, total: number) => void,
): Promise<{
  path: Array<[number, number]>;
  snappedChunks: number;
  totalChunks: number;
}> {
  const clean = sanitizePath(stops.map((s) => [s.lat, s.lon] as [number, number]));
  if (clean.length < 2) {
    return { path: clean, snappedChunks: 0, totalChunks: 0 };
  }
  const coords = clean;
  const merged: Array<[number, number]> = [coords[0]];
  let snappedChunks = 0;
  let totalChunks = 0;
  for (let i = 0; i + 1 < coords.length; i += OSRM_CHUNK_SIZE - 1) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const chunk = coords.slice(i, i + OSRM_CHUNK_SIZE);
    if (chunk.length < 2) break;
    totalChunks += 1;
    const { path, snapped } = await routeSegmentViaOsrm(chunk, signal);
    if (path.length >= 2) {
      merged.push(...path.slice(1));
      if (snapped) snappedChunks += 1;
    } else {
      merged.push(...chunk.slice(1));
    }
    onProgress?.(totalChunks, Math.ceil((coords.length - 1) / (OSRM_CHUNK_SIZE - 1)));
  }
  const sanitized = sanitizePath(merged);
  return { path: sanitized.length >= 2 ? sanitized : coords, snappedChunks, totalChunks };
}
