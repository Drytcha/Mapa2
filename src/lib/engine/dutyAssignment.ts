import { distancePoints } from "../core/spatial";
import { parseDutyPair } from "../core/text";
import { KNOWN_OPERATIONAL_LINES } from "./brigadeVerification";

export interface ScheduleTrip {
  rawTripId: string;
  routeId: string;
  routeShort: string;
  startMinutes: number;
  endMinutes: number;
  firstStopId: string;
  lastStopId: string;
  /** Only a real GTFS block_id, not the upstream 0/1 direction-like brigade flag. */
  explicitBrigade?: string;
}

export interface DutyObservation {
  tripId: string;
  routeShort: string;
  kursowkaCode: string;
  brigadeNum: string;
}

export interface DutyStop {
  lat: number;
  lon: number;
}

export type TripAssignmentSource = "gtfs" | "live_gps" | "estimated";

export interface AssignedDuty {
  routeId: string;
  routeShort: string;
  brigadeNum: string;
  kursowkaCode: string;
  source: "gtfs" | "live_gps" | "gps_estimated" | "unassigned" | "conflict";
  trips: Array<{ trip: ScheduleTrip; source: TripAssignmentSource }>;
}

const distance = distancePoints;

function verifiedCode(value?: string): string | null {
  if (!value) return null;
  const parsed = parseDutyPair(value);
  if (!parsed || !KNOWN_OPERATIONAL_LINES.has(parsed.line)) return null;
  return `${parsed.line}/${parsed.suffix}`;
}

function explicitCode(route: string, value?: string): string | null {
  const raw = value?.trim().toUpperCase();
  // This feed's brigade column contains only 0/1 flags, not usable duty numbers.
  if (!raw || raw === "0" || raw === "1") return null;
  if (/^[A-Z0-9]+[/:-]\d{1,3}$/.test(raw)) return verifiedCode(raw);
  return /^\d{1,3}$/.test(raw) ? verifiedCode(`${route}/${raw}`) : null;
}

/**
 * Confirmed observations anchor a duty. Remaining trips can be estimated only when
 * both time and terminal continuity fit; all other trips remain visible as unassigned.
 * Each input trip is emitted exactly once. Source-time conflicts are flagged, never hidden.
 */
export function assignDuties(
  input: ScheduleTrip[],
  stops: Map<string, DutyStop>,
  observations: DutyObservation[],
): AssignedDuty[] {
  if (!input.length) return [];
  const { routeId, routeShort } = input[0];
  const trips = [...input].sort(
    (a, b) => a.startMinutes - b.startMinutes || a.rawTripId.localeCompare(b.rawTripId),
  );
  const observed = new Map(
    observations
      .filter((o) => o.routeShort.toUpperCase() === routeShort.toUpperCase())
      .map((o) => [o.tripId, o]),
  );
  const blocks = new Map<string, AssignedDuty>();
  const unassigned: AssignedDuty["trips"] = [];
  const codeFor = (trip: ScheduleTrip) =>
    verifiedCode(observed.get(trip.rawTripId)?.kursowkaCode) ??
    explicitCode(routeShort, trip.explicitBrigade);
  const create = (code: string): AssignedDuty => ({
    routeId,
    routeShort,
    brigadeNum: code.split("/")[1],
    kursowkaCode: code,
    source: "gtfs",
    trips: [],
  });

  // Seed confirmed/declared duties before considering any estimated connection.
  for (const trip of trips) {
    const code = codeFor(trip);
    if (!code) continue;
    const block = blocks.get(code) ?? create(code);
    const source: TripAssignmentSource = verifiedCode(observed.get(trip.rawTripId)?.kursowkaCode)
      ? "live_gps"
      : "gtfs";
    block.trips.push({ trip, source });
    blocks.set(code, block);
  }

  for (const trip of trips) {
    if (codeFor(trip)) continue;
    let best: AssignedDuty | null = null;
    let bestScore = Infinity;
    for (const block of blocks.values()) {
      const ordered = [...block.trips].sort((a, b) => a.trip.startMinutes - b.trip.startMinutes);
      if (
        ordered.some(
          ({ trip: assigned }) =>
            assigned.startMinutes < trip.endMinutes && trip.startMinutes < assigned.endMinutes,
        )
      ) {
        continue;
      }
      const prev = ordered.filter(({ trip: t }) => t.endMinutes <= trip.startMinutes).at(-1)?.trip;
      const next = ordered.find(({ trip: t }) => t.startMinutes >= trip.endMinutes)?.trip;
      if (!prev && !next) continue;
      const beforeGap = prev ? trip.startMinutes - prev.endMinutes : Infinity;
      const afterGap = next ? next.startMinutes - trip.endMinutes : Infinity;
      const beforeDistance = prev
        ? distance(stops.get(prev.lastStopId), stops.get(trip.firstStopId))
        : Infinity;
      const afterDistance = next
        ? distance(stops.get(trip.lastStopId), stops.get(next.firstStopId))
        : Infinity;
      const connects = (gap: number, metres: number) =>
        gap >= 2 && gap <= 90 && metres <= 8000 && (metres <= 2500 || gap >= 15);
      if (
        (prev && !connects(beforeGap, beforeDistance)) ||
        (next && !connects(afterGap, afterDistance))
      ) {
        continue;
      }
      const score =
        (prev ? beforeGap + beforeDistance / 100 : 0) + (next ? afterGap + afterDistance / 100 : 0);
      if (score < bestScore) {
        best = block;
        bestScore = score;
      }
    }
    if (best) best.trips.push({ trip, source: "estimated" });
    else unassigned.push({ trip, source: "estimated" });
  }

  const result = [...blocks.values()].filter((block) => block.trips.length > 0);
  for (const block of result) {
    block.trips.sort((a, b) => a.trip.startMinutes - b.trip.startMinutes);
    const confirmed = block.trips.filter((t) => t.source === "live_gps").length;
    const estimated = block.trips.some((t) => t.source === "estimated");
    const conflict = block.trips.some(
      ({ trip }, index) => index > 0 && trip.startMinutes < block.trips[index - 1].trip.endMinutes,
    );
    block.source = conflict
      ? "conflict"
      : confirmed
        ? estimated
          ? "gps_estimated"
          : "live_gps"
        : "gtfs";
  }
  result.sort((a, b) => a.brigadeNum.localeCompare(b.brigadeNum, "pl", { numeric: true }));
  if (unassigned.length) {
    unassigned.sort((a, b) => a.trip.startMinutes - b.trip.startMinutes);
    result.push({
      routeId,
      routeShort,
      brigadeNum: "?",
      kursowkaCode: `${routeShort.toUpperCase()}/?`,
      source: "unassigned",
      trips: unassigned,
    });
  }
  return result;
}
/**
 * Accept a candidate only if it is the unique best choice for both the bus and
 * the duty. A bus that loses its best choice must not silently receive its
 * second-best duty merely because that duty happens to be free. Close scores
 * are also ambiguous: small changes in data must not flip the assignment.
 */
export function unambiguousDutyAssignments<T>(
  pairs: T[],
  busKey: (pair: T) => string,
  dutyKey: (pair: T) => string,
  score: (pair: T) => number,
): T[] {
  const minimumMargin = 15;
  const best = (items: T[]): T | null => {
    let runnerUp = -Infinity;
    let winner: T | null = null;
    let bestScore = -Infinity;
    let tied = false;
    for (const item of items) {
      const value = score(item);
      if (value > bestScore) {
        runnerUp = bestScore;
        winner = item;
        bestScore = value;
        tied = false;
      } else {
        runnerUp = Math.max(runnerUp, value);
        if (value === bestScore) tied = true;
      }
    }
    return tied || bestScore - runnerUp < minimumMargin ? null : winner;
  };
  const buses = new Map<string, T[]>();
  const duties = new Map<string, T[]>();
  for (const pair of pairs) {
    const b = busKey(pair);
    const d = dutyKey(pair);
    buses.set(b, [...(buses.get(b) ?? []), pair]);
    duties.set(d, [...(duties.get(d) ?? []), pair]);
  }
  const result: T[] = [];
  for (const candidates of buses.values()) {
    const candidate = best(candidates);
    if (candidate && best(duties.get(dutyKey(candidate)) ?? []) === candidate) {
      result.push(candidate);
    }
  }
  return result;
}
