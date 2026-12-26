import { formatWarsawDateId, parseWarsawDateId, shiftWarsawDayStart } from "./core/time";
import { foldStopKey, parseDutyPair } from "./core/text";
import type { StopObservation } from "./analyticsHistoryStore";
import type { ParsedArchiveBase } from "./engine/gtfsArchiveParser";

type Base = Pick<
  ParsedArchiveBase,
  "rawTrips" | "rawStopTimesByTrip" | "stopsById" | "serviceIdsByDate"
>;

/** Cross-feed trip identifiers can differ. Require three distinct stop names, exact
 * scheduled times and matching zero-based stop order, with one unique active trip.
 * This identifies a schedule candidate, not an actual departure or confirmed trip. */
export function matchObservedTrip(base: Base, samples: readonly StopObservation[]): string | null {
  if (samples.length < 3) return null;
  const first = samples[0];
  if (!first.tripId || !first.dateId || !first.vehicleId || !first.line) return null;
  if (
    samples.some(
      (s) =>
        s.tripId !== first.tripId ||
        s.dateId !== first.dateId ||
        s.vehicleId !== first.vehicleId ||
        s.line !== first.line,
    )
  )
    return null;
  const reportedBrigades = new Set(samples.map((sample) => sample.brigade?.trim()).filter(Boolean));
  if (reportedBrigades.size > 1) return null;
  const reportedBrigade = [...reportedBrigades][0];
  const dayStartMs = parseWarsawDateId(first.dateId.replace(/-/g, ""));
  if (!Number.isFinite(dayStartMs)) return null;
  const found = new Set<string>();
  for (const serviceDayMs of [dayStartMs, shiftWarsawDayStart(dayStartMs, -1)]) {
    const active = base.serviceIdsByDate.get(Number(formatWarsawDateId(serviceDayMs)));
    if (!active) continue;
    for (const trip of base.rawTrips) {
      if (
        trip.routeShort.trim().toUpperCase() !== first.line.trim().toUpperCase() ||
        !active.has(trip.serviceId)
      )
        continue;
      const duty = parseDutyPair(trip.kursowkaCode || trip.rawBrigade);
      const brigade = reportedBrigade;
      if (duty && brigade && /^\d+$/.test(brigade) && duty.suffix !== brigade.padStart(2, "0"))
        continue;
      const times = base.rawStopTimesByTrip.get(trip.rawTripId) ?? [];
      const matched = new Set<number>();
      for (const sample of samples) {
        if (!Number.isInteger(sample.sequence) || sample.sequence < 0) continue;
        const stop = times[sample.sequence];
        const name = stop && base.stopsById.get(stop.stopId)?.name;
        if (!stop || !name || !Number.isFinite(stop.departureMinutes)) continue;
        if (foldStopKey(name) !== foldStopKey(sample.stopName)) continue;
        if (serviceDayMs + stop.departureMinutes * 60_000 !== sample.scheduledMs) continue;
        matched.add(sample.sequence);
      }
      if (matched.size >= 3) found.add(trip.rawTripId);
    }
  }
  return found.size === 1 ? [...found][0] : null;
}

export function matchObservedTrips(
  base: Base,
  samples: readonly StopObservation[],
): Map<string, string> {
  const groups = new Map<string, StopObservation[]>();
  for (const sample of samples) {
    if (!sample.tripId) continue;
    const key = JSON.stringify([sample.dateId, sample.vehicleId, sample.line, sample.tripId]);
    const group = groups.get(key) ?? [];
    group.push(sample);
    groups.set(key, group);
  }
  const result = new Map<string, string>();
  for (const [key, group] of groups) {
    const matched = matchObservedTrip(base, group);
    if (matched) result.set(key, matched);
  }
  return result;
}

export function observationTripKey(sample: StopObservation): string {
  return JSON.stringify([sample.dateId, sample.vehicleId, sample.line, sample.tripId]);
}
