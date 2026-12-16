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

export interface StopRouteChoice {
  /** `key` wariantu GTFS, `all` = wszystkie warianty linii. */
  key: string;
  /** Etykieta chipa: kierunek z GTFS (np. „7 → Podzamcze przez Piaskową Górę”). */
  label: string;
  /** Ostatni przystanek wariantu — tym różnią się kierunki tej samej linii. */
  terminus: string;
  /** Pierwszy przystanek wariantu. */
  origin: string;
  /** Kierunek z GTFS (`trip_headsign`), gdy źródło go podaje. */
  headsign: string;
  trips: number;
}

/**
 * Lista tras linii do wyboru w panelu: każdy wariant GTFS osobno, od najczęstszego.
 *
 * Warianty z tym samym kierunkiem różnią się przebiegiem (np. „via Sokołowskiego”),
 * więc dostają rozróżnienie w etykiecie — inaczej użytkownik nie wie, którą trasę
 * wybiera. „Wszystkie trasy” zostaje jako pierwsza opcja poza tą listą.
 */
export function buildStopRouteChoices(
  variants: readonly StopRouteVariant[],
  line: string,
): StopRouteChoice[] {
  const sorted = [...variants].sort(
    (a, b) => b.tripIds.length - a.tripIds.length || a.key.localeCompare(b.key),
  );
  const choices = sorted.map((variant) => {
    const terminus = variant.stops[variant.stops.length - 1]?.name ?? variant.headsign;
    const headsign = variant.headsign.trim();
    return {
      key: variant.key,
      label: `${line} → ${headsign || terminus}`,
      terminus,
      origin: variant.stops[0]?.name ?? "",
      headsign,
      trips: variant.tripIds.length,
      ids: variant.stops.map((stop) => stop.id),
    };
  });
  // Ten sam kierunek i etykieta = różne warianty tej samej trasy. Rozróżniamy je
  // pierwszym przystankiem, którego nie ma w najczęstszym wariancie.
  const seen = new Map<string, (typeof choices)[number]>();
  return choices.map(({ ids: _ids, ...choice }) => {
    const reference = seen.get(choice.label);
    if (!reference) {
      seen.set(choice.label, { ...choice, ids: _ids });
      return choice;
    }
    const extra = _ids.find((id) => !reference.ids.includes(id));
    const extraName = sorted
      .flatMap((variant) => variant.stops)
      .find((stop) => stop.id === extra)?.name;
    return extraName ? { ...choice, label: `${choice.label} (przez ${extraName})` } : choice;
  });
}

/**
 * Zawęża warianty do wybranej trasy. `all` i nieznany klucz zostawiają wszystkie —
 * lepiej pokazać więcej niż ukryć przystanki przez nieaktualny wybór.
 */
export function filterStopRouteVariants(
  variants: readonly StopRouteVariant[],
  _choices: readonly StopRouteChoice[],
  choiceKey: string,
): StopRouteVariant[] {
  if (choiceKey === "all") return [...variants];
  const selected = variants.filter((variant) => variant.key === choiceKey);
  return selected.length ? selected : [...variants];
}

/** Wszystkie przystanki linii, bez duplikowania numeru. Kolejność jest orientacyjna,
 * bo przeciwne kierunki i warianty nie tworzą jednej trasy. */
export function buildAllStopRouteRows(
  variants: readonly StopRouteVariant[],
  observations: readonly StopObservation[],
  matchedStopIds: readonly (string | null)[] = [],
) {
  // Liczymy zaplanowane trip_id w danym kierunku, nie obserwacje GPS ani dni kursowania.
  // Przystanek jest główny, jeśli występuje w co najmniej połowie kursów któregokolwiek kierunku.
  const totals = new Map<number, number>();
  const stopCounts = new Map<number, Map<string, number>>();
  for (const variant of variants) {
    const weight = variant.tripIds.length;
    totals.set(variant.directionId, (totals.get(variant.directionId) ?? 0) + weight);
    const counts = stopCounts.get(variant.directionId) ?? new Map<string, number>();
    for (const id of new Set(variant.stops.map((stop) => stop.id)))
      counts.set(id, (counts.get(id) ?? 0) + weight);
    stopCounts.set(variant.directionId, counts);
  }
  const mainStops = new Set<string>();
  for (const [direction, counts] of stopCounts)
    for (const [id, count] of counts)
      if (count > 0 && count * 2 >= (totals.get(direction) ?? Infinity)) mainStops.add(id);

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
  for (const variant of variants) {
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
