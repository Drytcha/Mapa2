/** Conservative, uncalibrated route-based forecast. It is not an observed arrival. */
export interface ForecastStop {
  sequence: number;
  lat: number;
  lon: number;
  arrivalMs: number;
  departureMs: number;
}
export interface ForecastGeometry {
  vehicleId?: string;
  routeName?: string;
  tripId: string;
  dayStartMs: number;
  estimatedTrip: boolean;
  path: [number, number][];
  stops: ForecastStop[];
}
export interface ForecastFix {
  lat: number;
  lon: number;
  timestamp: number;
  speedKmh: number | null;
}
export interface ForecastResult {
  tripId: string;
  dayStartMs: number;
  estimatedTrip: boolean;
  calculatedMs: number;
  gpsMs: number;
  positionMeters: number;
  stops: Array<{ sequence: number; predictedArrival: number; predictedDeparture: number }>;
}

type Projection = { along: number; distance: number };
const RAD = Math.PI / 180;
const EARTH = 6_371_000;
const distance = (a: [number, number], b: [number, number]) => {
  const x = (b[1] - a[1]) * RAD * Math.cos(((a[0] + b[0]) / 2) * RAD);
  const y = (b[0] - a[0]) * RAD;
  return Math.hypot(x, y) * EARTH;
};

function projections(point: [number, number], path: [number, number][], lengths: number[]) {
  const result: Projection[] = [];
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i];
    const b = path[i + 1];
    const scale = Math.cos(point[0] * RAD);
    const ax = (a[1] - point[1]) * RAD * scale * EARTH;
    const ay = (a[0] - point[0]) * RAD * EARTH;
    const bx = (b[1] - point[1]) * RAD * scale * EARTH;
    const by = (b[0] - point[0]) * RAD * EARTH;
    const dx = bx - ax,
      dy = by - ay;
    const denom = dx * dx + dy * dy;
    const t = denom ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / denom)) : 0;
    result.push({
      along: lengths[i] + t * (lengths[i + 1] - lengths[i]),
      distance: Math.hypot(ax + t * dx, ay + t * dy),
    });
  }
  return result;
}

/** Reject equally plausible, far-apart points on loops rather than choose randomly. */
function uniqueProjection(candidates: Projection[], maxDistance: number): Projection | null {
  const sorted = candidates
    .filter((p) => p.distance <= maxDistance)
    .sort((a, b) => a.distance - b.distance);
  const best = sorted[0];
  if (!best) return null;
  if (sorted.some((p) => p.distance <= best.distance + 12 && Math.abs(p.along - best.along) > 120))
    return null;
  return best;
}

/**
 * Uses GTFS shape and scheduled segment times; a bounded current GPS speed contributes
 * only to the first segment. A zero/missing speed is not interpreted as permanent stop.
 * Fixed model coefficients are heuristics, not calibrated confidence intervals.
 */
export function forecastRoute(
  geometry: ForecastGeometry,
  fix: ForecastFix,
  nowMs: number,
  onReject?: (reason: string) => void,
): ForecastResult | null {
  const reject = (reason: string): null => {
    onReject?.(reason);
    return null;
  };
  const { path, stops } = geometry;
  if (
    path.length < 2 ||
    stops.length < 2 ||
    path.length > 30_000 ||
    stops.length > 300 ||
    !Number.isFinite(fix.lat) ||
    !Number.isFinite(fix.lon) ||
    !Number.isFinite(fix.timestamp) ||
    fix.timestamp < nowMs - 90_000 ||
    fix.timestamp > nowMs + 30_000
  )
    return reject("input");
  if (path.some(([lat, lon]) => !Number.isFinite(lat) || !Number.isFinite(lon)))
    return reject("invalid_path");
  const lengths = [0];
  for (let i = 1; i < path.length; i++) {
    const d = distance(path[i - 1], path[i]);
    if (d > 2000) return reject("shape_gap"); // unverified gap in route geometry
    lengths.push(lengths[i - 1] + d);
  }
  const projectedStops: Projection[] = [];
  for (const stop of stops) {
    if (
      !Number.isFinite(stop.lat) ||
      !Number.isFinite(stop.lon) ||
      !Number.isFinite(stop.arrivalMs) ||
      !Number.isFinite(stop.departureMs)
    )
      return reject("invalid_stop");
    const point = uniqueProjection(projections([stop.lat, stop.lon], path, lengths), 100);
    if (
      !point ||
      (projectedStops.length && point.along < projectedStops[projectedStops.length - 1].along - 20)
    )
      return reject("stop_projection_or_order");
    projectedStops.push(point);
  }
  if (
    fix.timestamp < stops[0].departureMs - 30 * 60_000 ||
    fix.timestamp > stops[stops.length - 1].arrivalMs + 90 * 60_000
  )
    return reject("trip_time");
  const vehicle = uniqueProjection(projections([fix.lat, fix.lon], path, lengths), 100);
  if (!vehicle) return reject("vehicle_projection");
  const next = projectedStops.findIndex((p, i) => i > 0 && p.along >= vehicle.along - 10);
  if (next < 1 || vehicle.along < projectedStops[0].along - 100) return reject("trip_progress");
  const prev = projectedStops[next - 1];
  const target = projectedStops[next];
  const segment = target.along - prev.along;
  const scheduledRun = stops[next].arrivalMs - stops[next - 1].departureMs;
  if (segment < 25 || scheduledRun < 0 || scheduledRun > 2 * 3600_000) return reject("segment");
  const remaining = Math.max(0, target.along - Math.max(prev.along, vehicle.along));
  const fraction = Math.min(1, remaining / segment);
  let firstMs = scheduledRun * fraction;
  const speed = fix.speedKmh;
  if (speed !== null && Number.isFinite(speed) && speed >= 5 && speed <= 80 && firstMs > 0) {
    const bySpeed = (remaining / (speed / 3.6)) * 1000;
    firstMs = firstMs * 0.7 + Math.max(firstMs * 0.5, Math.min(firstMs * 2, bySpeed)) * 0.3;
  }
  let arrival = fix.timestamp + firstMs;
  const output: ForecastResult["stops"] = [];
  for (let i = next; i < stops.length; i++) {
    if (i > next) {
      const run = stops[i].arrivalMs - stops[i - 1].departureMs;
      if (run < 0 || run > 2 * 3600_000) break;
      arrival = output[output.length - 1].predictedDeparture + run;
    }
    const dwell = stops[i].departureMs - stops[i].arrivalMs;
    if (dwell < 0 || dwell > 2 * 3600_000) break;
    output.push({
      sequence: stops[i].sequence,
      predictedArrival: Math.round(arrival),
      predictedDeparture: Math.round(arrival + dwell),
    });
  }
  return output.length
    ? {
        tripId: geometry.tripId,
        dayStartMs: geometry.dayStartMs,
        estimatedTrip: geometry.estimatedTrip,
        calculatedMs: nowMs,
        gpsMs: fix.timestamp,
        positionMeters: vehicle.along,
        stops: output,
      }
    : null;
}
