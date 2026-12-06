import { DateTime } from "luxon";
import { fullDutyCode } from "../core/dutyCode";
import { distanceCoords, pointToSegmentMeters } from "../core/spatial";
import type { LiveBusVehicle } from "../types";
import type { ParsedArchiveBase, RawTripDetail } from "./gtfsArchiveParser";

/** A geometrical interpolation, not a recorded arrival or an authoritative feed delay. */
export interface PositionDelayEstimate {
  delaySeconds: number;
  timestamp: number;
  tripId: string;
  destination: string;
}

type Base = Pick<
  ParsedArchiveBase,
  "rawTrips" | "rawStopTimesByTrip" | "stopsById" | "serviceIdsByDate"
>;
const indexes = new WeakMap<Base, Map<string, RawTripDetail[]>>();
const MAX_SEGMENT_M = 2_000;
const MAX_DISTANCE_M = 80;
const MAX_OFFSET_MS = 15 * 60_000;

function indexTrips(base: Base): Map<string, RawTripDetail[]> {
  const cached = indexes.get(base);
  if (cached) return cached;
  const index = new Map<string, RawTripDetail[]>();
  for (const trip of base.rawTrips) {
    const duty = fullDutyCode(trip.kursowkaCode);
    if (!duty || trip.technicalCode) continue;
    const key = `${duty}|${trip.routeShort.trim().toUpperCase()}`;
    const list = index.get(key) ?? [];
    list.push(trip);
    index.set(key, list);
  }
  indexes.set(base, index);
  return index;
}

/**
 * Only estimates uniquely matched runs using confirmed full duty, active service,
 * fresh coordinates and proximity to the ordered stop-to-stop corridor. Lines
 * between stops are a simplification: results remain estimates, not evidence.
 * Nearby competing trips or repeated sections with different times are rejected.
 */
export function estimatePositionDelay(
  base: Base,
  bus: LiveBusVehicle,
  now = Date.now(),
): PositionDelayEstimate | null {
  if (bus.delayKnown !== false || bus.dutyStatus !== "confirmed") return null;
  const duty = fullDutyCode(bus.dutyCode);
  if (
    !duty ||
    !bus.routeName.trim() ||
    !Number.isFinite(bus.lat) ||
    !Number.isFinite(bus.lon) ||
    !Number.isFinite(bus.timestamp) ||
    bus.timestamp > now + 30_000 ||
    now - bus.timestamp > 90_000
  )
    return null;
  const trips = indexTrips(base).get(`${duty}|${bus.routeName.trim().toUpperCase()}`) ?? [];
  const ref = DateTime.fromMillis(bus.timestamp, { zone: "Europe/Warsaw" });
  const candidates: Array<PositionDelayEstimate & { distance: number; plannedMs: number }> = [];
  for (const day of [ref.startOf("day"), ref.minus({ days: 1 }).startOf("day")]) {
    const services = base.serviceIdsByDate.get(Number(day.toFormat("yyyyMMdd")));
    if (!services?.size) continue;
    const dayStart = day.toMillis();
    for (const trip of trips) {
      if (!services.has(trip.serviceId)) continue;
      if (
        bus.timestamp < dayStart + trip.startMinutes * 60_000 - MAX_OFFSET_MS ||
        bus.timestamp > dayStart + trip.endMinutes * 60_000 + MAX_OFFSET_MS
      )
        continue;
      const stops = base.rawStopTimesByTrip.get(trip.rawTripId) ?? [];
      for (let i = 0; i + 1 < stops.length; i++) {
        const a = stops[i],
          b = stops[i + 1];
        const start = base.stopsById.get(a.stopId),
          end = base.stopsById.get(b.stopId);
        if (
          !start ||
          !end ||
          !Number.isFinite(start.lat) ||
          !Number.isFinite(start.lon) ||
          !Number.isFinite(end.lat) ||
          !Number.isFinite(end.lon)
        )
          continue;
        const length = distanceCoords(start.lat, start.lon, end.lat, end.lon);
        if (length < 30 || length > MAX_SEGMENT_M || b.arrivalMinutes <= a.departureMinutes)
          continue;
        const projection = pointToSegmentMeters(
          bus.lat,
          bus.lon,
          start.lat,
          start.lon,
          end.lat,
          end.lon,
        );
        if (projection.distance > MAX_DISTANCE_M) continue;
        // Do not extrapolate a moving vehicle beyond an endpoint.
        if ((projection.t === 0 || projection.t === 1) && projection.distance > 30) continue;
        const minute = a.departureMinutes + projection.t * (b.arrivalMinutes - a.departureMinutes);
        const plannedMs = dayStart + minute * 60_000;
        const delta = bus.timestamp - plannedMs;
        if (Math.abs(delta) > MAX_OFFSET_MS) continue;
        candidates.push({
          tripId: trip.rawTripId,
          destination: trip.lastStopName || trip.headsign,
          timestamp: bus.timestamp,
          plannedMs,
          distance: projection.distance,
          delaySeconds: Math.round(delta / 1000),
        });
      }
    }
  }
  candidates.sort((a, b) => a.distance - b.distance);
  const best = candidates[0];
  if (!best) return null;
  // A competing section/trip nearly as close can indicate a loop, opposite
  // direction or a different scheduled run. Do not turn a guess into a fact.
  if (
    candidates.some(
      (other) =>
        other !== best &&
        other.distance <= best.distance + 25 &&
        (other.tripId !== best.tripId || Math.abs(other.plannedMs - best.plannedMs) > 120_000),
    )
  )
    return null;
  return {
    delaySeconds: best.delaySeconds,
    timestamp: best.timestamp,
    tripId: best.tripId,
    destination: best.destination,
  };
}
