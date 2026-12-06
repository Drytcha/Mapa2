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
  bearing?: number | null;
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

type Projection = { along: number; distance: number; bearing: number };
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
      bearing: ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360,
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

/** Match the complete ordered stop sequence to a shared or looping shape.
 * Keep the two best distinct assignments: an ambiguous loop is not resolved
 * merely by choosing whichever shape vertex happens to appear first. */
function projectOrderedStops(
  stops: ForecastStop[],
  path: [number, number][],
  lengths: number[],
): Projection[] | null {
  type State = { point: Projection; score: number; previous: State | null };
  const distinct = (left: State, right: State): boolean => {
    let a: State | null = left,
      b: State | null = right;
    while (a && b) {
      if (Math.abs(a.point.along - b.point.along) > 120) return true;
      a = a.previous;
      b = b.previous;
    }
    return false;
  };
  let states: State[] = [];
  for (const stop of stops) {
    const nearby = projections([stop.lat, stop.lon], path, lengths)
      .filter((p) => p.distance <= 100)
      .sort((a, b) => a.distance - b.distance);
    if (!nearby.length) return null;
    const threshold = Math.min(100, nearby[0].distance + 20);
    const choices: Projection[] = [];
    for (const point of nearby) {
      if (point.distance > threshold) break;
      if (!choices.some((p) => Math.abs(p.along - point.along) < 60)) choices.push(point);
      if (choices.length >= 16) return null; // Too many plausible places to resolve safely.
    }
    const next: State[] = [];
    for (const point of choices) {
      if (!states.length) {
        next.push({ point, score: point.distance, previous: null });
        continue;
      }
      const preceding = states
        .filter((state) => state.point.along <= point.along + 20)
        .sort((a, b) => a.score - b.score);
      // Preserve different possible pasts even if they meet at the same point.
      const first = preceding[0];
      const alternative = first && preceding.find((state) => distinct(first, state));
      for (const prior of [first, alternative])
        if (prior) next.push({ point, score: prior.score + point.distance, previous: prior });
    }
    if (!next.length) return null;
    states = next;
  }
  states.sort((a, b) => a.score - b.score);
  const unpack = (state: State): Projection[] => {
    const result: Projection[] = [];
    for (let cursor: State | null = state; cursor; cursor = cursor.previous)
      result.push(cursor.point);
    return result.reverse();
  };
  const best = unpack(states[0]);
  for (const alternative of states.slice(1)) {
    if (alternative.score > states[0].score + 15) break;
    const points = unpack(alternative);
    if (points.some((point, i) => Math.abs(point.along - best[i].along) > 120)) return null;
  }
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
  for (const stop of stops) {
    if (
      !Number.isFinite(stop.lat) ||
      !Number.isFinite(stop.lon) ||
      !Number.isFinite(stop.arrivalMs) ||
      !Number.isFinite(stop.departureMs)
    )
      return reject("invalid_stop");
  }
  const projectedStops = projectOrderedStops(stops, path, lengths);
  if (!projectedStops) return reject("stop_projection_or_order");
  if (
    fix.timestamp < stops[0].departureMs - 30 * 60_000 ||
    fix.timestamp > stops[stops.length - 1].arrivalMs + 90 * 60_000
  )
    return reject("trip_time");
  const firstAlong = projectedStops[0].along;
  const lastAlong = projectedStops[projectedStops.length - 1].along;
  let vehicleCandidates = projections([fix.lat, fix.lon], path, lengths).filter(
    (p) => p.along >= firstAlong - 100 && p.along <= lastAlong + 25,
  );
  const closestDistance = Math.min(...vehicleCandidates.map((p) => p.distance));
  // Bearing is useful only while moving; at standstill feeds often retain an old direction.
  if (
    typeof fix.bearing === "number" &&
    Number.isFinite(fix.bearing) &&
    typeof fix.speedKmh === "number" &&
    fix.speedKmh >= 8 &&
    fix.speedKmh <= 80
  ) {
    const direction = ((fix.bearing % 360) + 360) % 360;
    vehicleCandidates = vehicleCandidates.filter(
      (p) =>
        p.distance <= closestDistance + 20 &&
        Math.abs(((p.bearing - direction + 540) % 360) - 180) <= 85,
    );
  }
  const vehicle = uniqueProjection(vehicleCandidates, 100);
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

/**
 * Fleet needs only the next stop. If an unrelated stop cannot be projected on
 * a shared shape, try adjacent stop pairs on the same full shape. Each pair
 * still passes the normal loop/direction checks; multiple plausible pairs are
 * rejected rather than guessed. This does not establish the trip identity.
 */
export function forecastNextStop(
  geometry: ForecastGeometry,
  fix: ForecastFix,
  nowMs: number,
): ForecastResult | null {
  let reason = "";
  const complete = forecastRoute(geometry, fix, nowMs, (value) => {
    reason = value;
  });
  if (complete || reason !== "stop_projection_or_order") return complete;
  const stops = geometry.stops;
  if (
    stops.length < 3 ||
    fix.timestamp < stops[0].departureMs - 30 * 60_000 ||
    fix.timestamp > stops[stops.length - 1].arrivalMs + 90 * 60_000
  )
    return null;
  const nearby: number[] = [];
  for (let i = 0; i < stops.length - 1; i++) {
    if (
      Math.min(
        distance([fix.lat, fix.lon], [stops[i].lat, stops[i].lon]),
        distance([fix.lat, fix.lon], [stops[i + 1].lat, stops[i + 1].lon]),
      ) <= 1200
    )
      nearby.push(i);
  }
  if (nearby.length > 16) return null;
  let found: ForecastResult | null = null;
  for (const i of nearby) {
    const candidate = forecastRoute({ ...geometry, stops: stops.slice(i, i + 2) }, fix, nowMs);
    if (!candidate) continue;
    if (found) return null;
    found = candidate;
  }
  return found;
}
