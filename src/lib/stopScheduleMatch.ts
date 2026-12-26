import {
  formatWarsawDateId,
  parseWarsawDateId,
  shiftWarsawDayStart,
  warsawDayStartMs,
} from "./core/time";
import { matchObservedTrips, observationTripKey } from "./observedTripMatch";
import { foldStopKey } from "./core/text";
import type { ParsedArchiveBase } from "./engine/gtfsArchiveParser";
import type { StopObservation } from "./analyticsHistoryStore";

type Base = Pick<
  ParsedArchiveBase,
  "rawTrips" | "rawStopTimesByTrip" | "stopsById" | "serviceIdsByDate"
>;
export interface StopScheduleMatch {
  stopId: string;
  tripIds: string[];
  method: "gtfs-rt" | "schedule";
}
/** Exact scheduled timestamp, active service and line/name. Midnight and GTFS >24h handled.
 * Multiple courses can identify a stop, but are never presented as a single confirmed trip. */
export function matchStopSchedules(
  base: Base,
  samples: readonly StopObservation[],
): Array<StopScheduleMatch | null> {
  const index = new Map<string, Array<{ stopId: string; tripId: string }>>();
  const dates = new Set<string>();
  for (const sample of samples) {
    if (!Number.isFinite(sample.scheduledMs)) continue;
    const dayStartMs = warsawDayStartMs(sample.scheduledMs);
    if (!Number.isFinite(dayStartMs)) continue;
    dates.add(formatWarsawDateId(dayStartMs));
    dates.add(formatWarsawDateId(shiftWarsawDayStart(dayStartMs, -1)));
  }
  const lines = new Set(samples.map((s) => s.line.trim().toUpperCase()));
  for (const date of dates) {
    const dayStartMs = warsawDayStartMs(parseWarsawDateId(date));
    const active = base.serviceIdsByDate.get(Number(formatWarsawDateId(dayStartMs)));
    if (!active) continue;
    for (const trip of base.rawTrips) {
      const line = trip.routeShort.trim().toUpperCase();
      if (!lines.has(line) || !active.has(trip.serviceId)) continue;
      for (const stop of base.rawStopTimesByTrip.get(trip.rawTripId) ?? []) {
        const name = base.stopsById.get(stop.stopId)?.name;
        if (!name || !Number.isFinite(stop.departureMinutes)) continue;
        const scheduled = dayStartMs + stop.departureMinutes * 60_000;
        const key = JSON.stringify([line, foldStopKey(name), scheduled]);
        const list = index.get(key) ?? [];
        list.push({ stopId: stop.stopId, tripId: trip.rawTripId });
        index.set(key, list);
      }
    }
  }
  const mappedTrips = matchObservedTrips(base, samples);
  return samples.map((sample) => {
    const key = JSON.stringify([
      sample.line.trim().toUpperCase(),
      foldStopKey(sample.stopName),
      sample.scheduledMs,
    ]);
    let candidates = index.get(key) ?? [];
    const mapped = mappedTrips.get(observationTripKey(sample));
    if (sample.tripId)
      candidates = candidates.filter((candidate) => candidate.tripId === (mapped ?? sample.tripId));
    const stopIds = [...new Set(candidates.map((candidate) => candidate.stopId))];
    if (stopIds.length !== 1) return null;
    return {
      stopId: stopIds[0],
      tripIds: [...new Set(candidates.map((candidate) => candidate.tripId))],
      method: sample.tripId && !mapped ? ("gtfs-rt" as const) : ("schedule" as const),
    };
  });
}
