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
  directionId: number;
  first: string;
  stops: Array<{ id: string; name: string }>;
  tripIds: string[];
}
export interface StopRouteRow {
  id: string;
  name: string;
  sequence: number;
  isMain: boolean;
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
    const key = JSON.stringify([
      trip.routeShort,
      trip.directionId,
      trip.headsign,
      stops.map((s) => s.id),
    ]);
    const existing = variants.get(key);
    if (existing) existing.tripIds.push(trip.rawTripId);
    else
      variants.set(key, {
        key,
        line: trip.routeShort,
        headsign: trip.headsign,
        directionId: trip.directionId,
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
  // Preferujemy kompletny rzeczywisty wariant obejmujący najczęstsze przystanki.
  // Za przystanek pojawiający się w mniej niż połowie kursów wynik maleje,
  // więc wydłużony, rzadki wariant nie zastąpi głównego przebiegu.
  const totalTrips = variants.reduce((sum, variant) => sum + variant.tripIds.length, 0);
  const frequency = new Map<string, number>();
  for (const variant of variants)
    for (const id of new Set(variant.stops.map((stop) => stop.id)))
      frequency.set(id, (frequency.get(id) ?? 0) + variant.tripIds.length);
  const score = (variant: StopRouteVariant) =>
    [...new Set(variant.stops.map((stop) => stop.id))].reduce(
      (sum, id) => sum + 2 * (frequency.get(id) ?? 0) - totalTrips,
      0,
    );
  const orderedVariants = [...variants].sort(
    (a, b) =>
      score(b) - score(a) ||
      b.tripIds.length - a.tripIds.length ||
      b.stops.length - a.stops.length ||
      a.key.localeCompare(b.key),
  );
  const mainStops = new Set(orderedVariants[0]?.stops.map((stop) => stop.id) ?? []);

  const rowsById = new Map<string, StopRouteRow>();
  const idsByDirectionAndName = new Map<string, Set<string>>();
  for (const variant of variants)
    for (const stop of variant.stops) {
      if (!rowsById.has(stop.id))
        rowsById.set(stop.id, {
          ...stop,
          sequence: rowsById.size,
          isMain: mainStops.has(stop.id),
          hours: new Map(),
        });
      const key = JSON.stringify([foldStopKey(variant.headsign), foldStopKey(stop.name)]);
      const ids = idsByDirectionAndName.get(key) ?? new Set<string>();
      ids.add(stop.id);
      idsByDirectionAndName.set(key, ids);
    }
  // Wstawiaj dodatkowe przystanki między znane sąsiadujące punkty wariantu,
  // o ile nie przeczy to już ustalonej kolejności. Inne pozostają na końcu.
  const orderedIds: string[] = [];
  for (const variant of orderedVariants) {
    const ids = [...new Set(variant.stops.map((stop) => stop.id))];
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];
      if (orderedIds.includes(id)) continue;
      const before = ids
        .slice(0, i)
        .reverse()
        .find((candidate) => orderedIds.includes(candidate));
      const after = ids.slice(i + 1).find((candidate) => orderedIds.includes(candidate));
      const beforeIndex = before === undefined ? -1 : orderedIds.indexOf(before);
      const afterIndex = after === undefined ? -1 : orderedIds.indexOf(after);
      if (beforeIndex >= 0 && afterIndex > beforeIndex) orderedIds.splice(afterIndex, 0, id);
      else if (beforeIndex < 0 && afterIndex >= 0) orderedIds.splice(afterIndex, 0, id);
      else if (beforeIndex >= 0 && afterIndex < 0) orderedIds.splice(beforeIndex + 1, 0, id);
      else orderedIds.push(id);
    }
  }
  orderedIds.forEach((id, index) => {
    rowsById.get(id)!.sequence = index;
  });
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
  return { rows: orderedIds.map((id) => rowsById.get(id)!), unassigned };
}
