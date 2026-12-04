import { foldStopKey } from "./core/text";
import type { ParsedArchiveBase } from "./engine/gtfsArchiveParser";
import type { StopObservation } from "./analyticsHistoryStore";

export type StopRouteBase = Pick<
  ParsedArchiveBase,
  "rawTrips" | "rawStopTimesByTrip" | "stopsById"
>;
export interface StopRouteVariant {
  key: string;
  line: string;
  headsign: string;
  first: string;
  stops: Array<{ id: string; name: string }>;
  tripIds: string[];
}
export interface StopRouteRow {
  id: string;
  name: string;
  sequence: number;
  hours: Map<number, { count: number; sum: number }>;
}

/** Lista według rzeczywistych wariantów GTFS, nie skleja różnych kolejności w jedną trasę. */
export function buildStopRouteVariants(base: StopRouteBase, line: string): StopRouteVariant[] {
  const variants = new Map<string, StopRouteVariant>();
  for (const trip of base.rawTrips) {
    if (trip.routeShort.trim().toUpperCase() !== line.trim().toUpperCase()) continue;
    const times = base.rawStopTimesByTrip.get(trip.rawTripId) ?? [];
    const stops = times
      .map((t) => base.stopsById.get(t.stopId))
      .filter((s) => s !== undefined)
      .map((s) => ({ id: s.id, name: s.name }));
    if (!stops.length || stops.length !== times.length) continue;
    const key = JSON.stringify([trip.routeShort, trip.headsign, stops.map((s) => s.id)]);
    const existing = variants.get(key);
    if (existing) existing.tripIds.push(trip.rawTripId);
    else
      variants.set(key, {
        key,
        line: trip.routeShort,
        headsign: trip.headsign,
        first: stops[0].name,
        stops,
        tripIds: [trip.rawTripId],
      });
  }
  return [...variants.values()].sort(
    (a, b) =>
      b.tripIds.length - a.tripIds.length ||
      b.stops.length - a.stops.length ||
      a.key.localeCompare(b.key),
  );
}

/** Wszystkie przystanki linii, bez duplikowania numeru. Kolejność jest orientacyjna,
 * bo przeciwne kierunki i warianty nie tworzą jednej trasy. */
export function buildAllStopRouteRows(
  variants: readonly StopRouteVariant[],
  observations: readonly StopObservation[],
  matchedStopIds: readonly (string | null)[] = [],
) {
  const rowsById = new Map<string, StopRouteRow>();
  const idsByDirectionAndName = new Map<string, Set<string>>();
  for (const variant of variants)
    for (const stop of variant.stops) {
      if (!rowsById.has(stop.id))
        rowsById.set(stop.id, { ...stop, sequence: rowsById.size, hours: new Map() });
      const key = JSON.stringify([foldStopKey(variant.headsign), foldStopKey(stop.name)]);
      const ids = idsByDirectionAndName.get(key) ?? new Set<string>();
      ids.add(stop.id);
      idsByDirectionAndName.set(key, ids);
    }
  let unassigned = 0;
  for (const [index, sample] of observations.entries()) {
    if (
      !Number.isFinite(sample.delayMin) ||
      !Number.isInteger(sample.hour) ||
      sample.hour < 0 ||
      sample.hour > 23
    )
      continue;
    const matched = matchedStopIds[index];
    if (matched && rowsById.has(matched)) {
      const row = rowsById.get(matched)!;
      const cell = row.hours.get(sample.hour) ?? { count: 0, sum: 0 };
      cell.count++;
      cell.sum += sample.delayMin;
      row.hours.set(sample.hour, cell);
      continue;
    }
    const key = JSON.stringify([foldStopKey(sample.destination), foldStopKey(sample.stopName)]);
    const ids = sample.destination ? idsByDirectionAndName.get(key) : undefined;
    if (!ids || ids.size !== 1) {
      unassigned++;
      continue;
    }
    const row = rowsById.get([...ids][0]);
    if (!row) {
      unassigned++;
      continue;
    }
    const cell = row.hours.get(sample.hour) ?? { count: 0, sum: 0 };
    cell.count++;
    cell.sum += sample.delayMin;
    row.hours.set(sample.hour, cell);
  }
  return { rows: [...rowsById.values()], unassigned };
}
