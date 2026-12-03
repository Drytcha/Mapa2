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

/** Źródło GPS nie podaje numeru przystanku ani tripId. Bezpiecznie przypisujemy
 * obserwację tylko wtedy, gdy nazwa występuje pod jednym ID we wszystkich wariantach
 * linii o tym samym kierunku; przy nieznanym kierunku lub pętli nie zgadujemy. */
export function buildStopRouteRows(
  variant: StopRouteVariant,
  variants: readonly StopRouteVariant[],
  observations: readonly StopObservation[],
) {
  const rows: StopRouteRow[] = variant.stops.map((stop, i) => ({
    ...stop,
    sequence: i,
    hours: new Map(),
  }));
  const directional = variants.filter(
    (v) => v.line === variant.line && foldStopKey(v.headsign) === foldStopKey(variant.headsign),
  );
  const idsByName = new Map<string, Set<string>>();
  for (const v of directional)
    for (const stop of v.stops) {
      const key = foldStopKey(stop.name);
      const ids = idsByName.get(key) ?? new Set<string>();
      ids.add(stop.id);
      idsByName.set(key, ids);
    }
  let unassigned = 0;
  for (const sample of observations) {
    if (
      sample.line !== variant.line ||
      !sample.destination ||
      foldStopKey(sample.destination) !== foldStopKey(variant.headsign) ||
      !Number.isFinite(sample.delayMin) ||
      !Number.isInteger(sample.hour) ||
      sample.hour < 0 ||
      sample.hour > 23
    )
      continue;
    const name = foldStopKey(sample.stopName);
    const ids = idsByName.get(name);
    const matches = rows.filter((r) => foldStopKey(r.name) === name);
    if (ids?.size !== 1 || matches.length !== 1) {
      unassigned++;
      continue;
    }
    const cell = matches[0].hours.get(sample.hour) ?? { count: 0, sum: 0 };
    cell.count++;
    cell.sum += sample.delayMin;
    matches[0].hours.set(sample.hour, cell);
  }
  return { rows, unassigned };
}
