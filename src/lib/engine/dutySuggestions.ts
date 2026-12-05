import { distanceCoords } from "@/lib/core/spatial";
import type { BrigadeItem, BrigadeStop, BrigadeTripView } from "./brigades";

export interface DutyConnection {
  neighbor: BrigadeTripView;
  gapMs: number;
  from: BrigadeStop;
  to: BrigadeStop;
  sameStop: boolean;
  distanceMeters: number | null;
}
export interface DutySuggestion {
  duty: BrigadeItem;
  before: DutyConnection | null;
  after: DutyConnection | null;
}

function connection(
  neighbor: BrigadeTripView,
  gapMs: number,
  from: BrigadeStop,
  to: BrigadeStop,
): DutyConnection {
  const sameStop = Boolean(from.id && to.id && from.id === to.id);
  const coordinates = [from.lat, from.lon, to.lat, to.lon];
  const distanceMeters = coordinates.every((v) => typeof v === "number" && Number.isFinite(v))
    ? distanceCoords(from.lat!, from.lon!, to.lat!, to.lon!)
    : null;
  return { neighbor, gapMs, from, to, sameStop, distanceMeters };
}

/** Only shows non-overlapping windows; this is not proof of the actual duty. */
export function suggestDutyWindows(
  trip: BrigadeTripView,
  duties: readonly BrigadeItem[],
): DutySuggestion[] {
  if (!Number.isFinite(trip.startMs) || !Number.isFinite(trip.endMs) || trip.startMs >= trip.endMs)
    return [];
  const suggestions: DutySuggestion[] = [];
  for (const duty of duties) {
    if (
      duty.unassigned ||
      !duty.trips.length ||
      duty.trips.some(
        (t) =>
          !Number.isFinite(t.startMs) ||
          !Number.isFinite(t.endMs) ||
          t.endMs <= t.startMs ||
          t.id === trip.id ||
          (t.startMs < trip.endMs && trip.startMs < t.endMs),
      )
    )
      continue;
    const before = duty.trips
      .filter((t) => t.endMs <= trip.startMs)
      .sort((a, b) => b.endMs - a.endMs || a.id.localeCompare(b.id))[0];
    const after = duty.trips
      .filter((t) => t.startMs >= trip.endMs)
      .sort((a, b) => a.startMs - b.startMs || a.id.localeCompare(b.id))[0];
    if (!before && !after) continue;
    suggestions.push({
      duty,
      before: before
        ? connection(before, trip.startMs - before.endMs, before.lastStop, trip.firstStop)
        : null,
      after: after
        ? connection(after, after.startMs - trip.endMs, trip.lastStop, after.firstStop)
        : null,
    });
  }
  const sides = (s: DutySuggestion) => Number(Boolean(s.before)) + Number(Boolean(s.after));
  const same = (s: DutySuggestion) =>
    Number(s.before?.sameStop ?? false) + Number(s.after?.sameStop ?? false);
  const gaps = (s: DutySuggestion) => (s.before?.gapMs ?? 0) + (s.after?.gapMs ?? 0);
  return suggestions.sort(
    (a, b) =>
      sides(b) - sides(a) ||
      same(b) - same(a) ||
      gaps(a) - gaps(b) ||
      a.duty.number.localeCompare(b.duty.number, "pl", { numeric: true }),
  );
}
