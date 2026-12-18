import {
  formatLocalDateId,
  matchesTimeOfDay,
  shiftDateIdDays,
  type HistoricalTripRecord,
  type HourlyObservation,
  type TimeOfDayFilter,
} from "./analyticsHistoryStore";
import { foldPolish, isPlannerOnlyLine } from "./core/text";

/**
 * Godzinowe pomiary mogą istnieć niezależnie od podsumowań kursów. Nie ukrywaj
 * wykresów w takim zakresie: HistoryCharts potrafi pokazać same obserwacje godzinowe.
 */
export function hasHistoryChartData(
  records: readonly HistoricalTripRecord[],
  hourly: readonly HourlyObservation[],
): boolean {
  return records.length > 0 || hourly.length > 0;
}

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

export function summarizeDelay(records: readonly { lastDelayMin: number | null }[]) {
  const delays = records
    .map((r) => r.lastDelayMin)
    .filter((delay): delay is number => typeof delay === "number" && Number.isFinite(delay))
    .sort((a, b) => a - b);
  if (!delays.length) return { count: 0, onTime: 0, average: 0, p90: 0 };
  return {
    count: delays.length,
    onTime: Math.round((100 * delays.filter((d) => d >= -1 && d <= 3).length) / delays.length),
    average: Math.round((10 * delays.reduce((a, b) => a + b, 0)) / delays.length) / 10,
    p90: Math.max(0, delays[Math.ceil(delays.length * 0.9) - 1]),
  };
}

/** Odtwarzamy wyłącznie znane punkty pierwszej/ostatniej obserwacji, bez interpolacji. */
export function mergeHourlyObservations(
  records: readonly HistoricalTripRecord[],
  hourly: readonly HourlyObservation[],
): HourlyObservation[] {
  const samples = new Map<string, HourlyObservation>();
  const parts = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Warsaw",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  });
  const put = (sample: HourlyObservation) => {
    if (!Number.isFinite(sample.observedMs) || !Number.isFinite(sample.delayMin)) return;
    const key = JSON.stringify([sample.dateId, sample.hour, sample.line, sample.vehicleId]);
    if (!samples.has(key) || samples.get(key)!.observedMs < sample.observedMs)
      samples.set(key, sample);
  };
  for (const record of records) {
    const samples: Array<[number, number | null]> = [
      [record.firstSeenMs, record.firstDelayMin],
      [record.lastSeenMs, record.lastDelayMin],
    ];
    for (const [ms, delay] of samples) {
      // Kurs bez pomiaru nie tworzy punktu na wykresie godzinowym.
      if (!Number.isFinite(ms) || delay == null || !Number.isFinite(delay) || ms <= 0) continue;
      const values = parts.formatToParts(new Date(ms));
      const get = (type: string) => values.find((value) => value.type === type)?.value ?? "";
      const dateId = `${get("year")}-${get("month")}-${get("day")}`;
      if (dateId !== record.dateId) continue;
      put({
        dateId,
        hour: Number(get("hour")),
        line: record.line,
        vehicleId: record.vehicleId,
        delayMin: delay,
        observedMs: ms,
      });
    }
  }
  for (const sample of hourly) put(sample);
  return [...samples.values()];
}

/** Udziały ostatnich zapisanych opóźnień; dodatnie wartości oznaczają opóźnienie. */
export function historyDelayDistribution(records: readonly { lastDelayMin: number | null }[]) {
  const buckets = { early: 0, onTime: 0, smallDelay: 0, late4to9: 0, late10to14: 0, late15plus: 0 };
  for (const { lastDelayMin: delay } of records) {
    // Kurs bez wiarygodnego pomiaru (np. linia 30) nie jest ani punktualny, ani spóźniony.
    if (delay == null || !Number.isFinite(delay)) continue;
    if (delay <= -2) buckets.early++;
    else if (delay <= 0) buckets.onTime++;
    else if (delay <= 3) buckets.smallDelay++;
    else if (delay <= 9) buckets.late4to9++;
    else if (delay <= 14) buckets.late10to14++;
    else buckets.late15plus++;
  }
  return buckets;
}

/** Ten sam filtr pojazdu dla zapisów kursów i próbek godzinowych. */
export function filterHistoryVehicle<T extends { vehicleId: string }>(
  records: readonly T[],
  vehicleId: string,
): T[] {
  return vehicleId ? records.filter((record) => record.vehicleId === vehicleId) : [...records];
}
