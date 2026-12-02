import {
  formatLocalDateId,
  matchesTimeOfDay,
  shiftDateIdDays,
  type HistoricalTripRecord,
  type TimeOfDayFilter,
} from "./analyticsHistoryStore";
import { foldPolish, isPlannerOnlyLine } from "./core/text";

/** Ostatnia obserwacja danego wozu; pojazdy widoczne teraz nie są oznaczane jako offline. */
export function findOfflineVehicles(
  records: readonly HistoricalTripRecord[],
  liveIds: ReadonlySet<string>,
  query: string,
  isPlanner: boolean,
): HistoricalTripRecord[] {
  const term = foldPolish(query.trim().replace(/^#+/, ""));
  if (!term) return [];
  const latest = new Map<string, HistoricalTripRecord>();
  for (const record of records) {
    if (!record.vehicleId || liveIds.has(record.vehicleId)) continue;
    const previous = latest.get(record.vehicleId);
    if (!previous || record.lastSeenMs > previous.lastSeenMs) latest.set(record.vehicleId, record);
  }
  return [...latest.values()]
    .filter(
      (r) => (isPlanner || !isPlannerOnlyLine(r.line)) && foldPolish(r.vehicleId).includes(term),
    )
    .sort((a, b) => b.lastSeenMs - a.lastSeenMs);
}

export function filterHistory(
  records: readonly HistoricalTripRecord[],
  days: number,
  line: string,
  time: TimeOfDayFilter,
  now = Date.now(),
): HistoricalTripRecord[] {
  const end = formatLocalDateId(now);
  const start = shiftDateIdDays(end, -(days - 1));
  return records.filter(
    (r) =>
      r.dateId >= start &&
      r.dateId <= end &&
      (line === "all" || r.line === line) &&
      matchesTimeOfDay(r.hour, time),
  );
}

export function summarizeDelay(records: readonly HistoricalTripRecord[]) {
  const delays = records
    .map((r) => r.lastDelayMin)
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  if (!delays.length) return { count: 0, onTime: 0, average: 0, p90: 0 };
  return {
    count: delays.length,
    onTime: Math.round((100 * delays.filter((d) => d >= -1 && d <= 3).length) / delays.length),
    average: Math.round((10 * delays.reduce((a, b) => a + b, 0)) / delays.length) / 10,
    p90: Math.max(0, delays[Math.ceil(delays.length * 0.9) - 1]),
  };
}
