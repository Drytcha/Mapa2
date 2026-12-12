// Analizy historii kursów — czysta logika (bez UI), w duchu starego historyInsights,
// przystosowana do aktualnego modelu HistoryRecord (maxDelayMin, hour, dateId...).
export interface HistoryInsightRecord {
  dateId?: string;
  hour?: number;
  line?: string;
  brigade?: string;
  vehicleId?: string;
  destination?: string;
  maxDelayMin?: number | null;
  firstSeenMs?: number;
  lastSeenMs?: number;
}

/** Godzina wpisu: z pola hour lub ze znacznika czasu (fallback). */
export function recordHour(r: HistoryInsightRecord): number | null {
  if (typeof r.hour === "number" && r.hour >= 0 && r.hour <= 23) return r.hour;
  const ms = r.lastSeenMs ?? r.firstSeenMs;
  if (typeof ms === "number" && Number.isFinite(ms)) return new Date(ms).getHours();
  return null;
}

/** Zakres godzin (włącznie oba końce); from > to = zakres przechodzący przez północ. */
export function hourInRange(hour: number, from: number, to: number): boolean {
  if (from <= to) return hour >= from && hour <= to;
  return hour >= from || hour <= to;
}

export interface DelaySummary {
  count: number;
  withDelay: number;
  onTimePct: number;
  average: number;
  p90: number;
}

/** Podsumowanie opóźnień (jak stary summarizeDelay: na czas = ≤3 min). */
export function summarizeDelays(records: readonly HistoryInsightRecord[]): DelaySummary {
  const delays = records
    .map((r) => r.maxDelayMin)
    .filter((d): d is number => typeof d === "number" && Number.isFinite(d))
    .sort((a, b) => a - b);
  if (!delays.length) {
    return { count: records.length, withDelay: 0, onTimePct: 0, average: 0, p90: 0 };
  }
  const sum = delays.reduce((a, b) => a + b, 0);
  return {
    count: records.length,
    withDelay: delays.length,
    onTimePct: Math.round((100 * delays.filter((d) => d <= 3).length) / delays.length),
    average: Math.round((10 * sum) / delays.length) / 10,
    p90: Math.max(0, delays[Math.ceil(delays.length * 0.9) - 1]),
  };
}

export interface DayStat {
  date: string;
  count: number;
  avgDelay: number | null;
}

/** Statystyki per dzień (rosnąco po dacie). */
export function groupByDay(records: readonly HistoryInsightRecord[]): DayStat[] {
  const byDay = new Map<string, HistoryInsightRecord[]>();
  for (const r of records) {
    if (!r.dateId) continue;
    const arr = byDay.get(r.dateId) ?? [];
    arr.push(r);
    byDay.set(r.dateId, arr);
  }
  return [...byDay.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, items]) => {
      const delays = items
        .map((r) => r.maxDelayMin)
        .filter((d): d is number => typeof d === "number" && Number.isFinite(d));
      return {
        date,
        count: items.length,
        avgDelay: delays.length
          ? Math.round((10 * delays.reduce((a, b) => a + b, 0)) / delays.length) / 10
          : null,
      };
    });
}

/** Liczba wpisów na każdą godzinę (0–23). */
export function groupByHour(records: readonly HistoryInsightRecord[]): number[] {
  const hours = Array.from({ length: 24 }, () => 0);
  for (const r of records) {
    const h = recordHour(r);
    if (h !== null) hours[h]++;
  }
  return hours;
}

export interface HeatCell {
  avgDelay: number;
  count: number;
}

/** Mapa cieplna: data → godzina → średnie opóźnienie. */
export function heatmapCells(
  records: readonly HistoryInsightRecord[],
): Map<string, Map<number, HeatCell>> {
  const days = new Map<string, Map<number, { total: number; count: number }>>();
  for (const r of records) {
    if (!r.dateId || typeof r.maxDelayMin !== "number" || !Number.isFinite(r.maxDelayMin)) continue;
    const h = recordHour(r);
    if (h === null) continue;
    const hours = days.get(r.dateId) ?? new Map();
    const cell = hours.get(h) ?? { total: 0, count: 0 };
    cell.total += r.maxDelayMin;
    cell.count++;
    hours.set(h, cell);
    days.set(r.dateId, hours);
  }
  const out = new Map<string, Map<number, HeatCell>>();
  for (const [date, hours] of days) {
    const row = new Map<number, HeatCell>();
    for (const [h, c] of hours) row.set(h, { avgDelay: c.total / c.count, count: c.count });
    out.set(date, row);
  }
  return out;
}

export type DelayTone = "none" | "good" | "ok" | "warn" | "bad";

/** Ton kolorystyczny średniego opóźnienia (min). */
export function delayTone(avg: number | null): DelayTone {
  if (avg === null || !Number.isFinite(avg)) return "none";
  if (avg <= 0) return "good";
  if (avg <= 3) return "ok";
  if (avg <= 10) return "warn";
  return "bad";
}

export const TONE_BG: Record<DelayTone, string> = {
  none: "bg-white/5",
  good: "bg-emerald-500/75",
  ok: "bg-amber-500/70",
  warn: "bg-orange-500/75",
  bad: "bg-red-500/75",
};

/** Identyfikator daty (YYYY-MM-DD) dla momentu. */
export function dateIdOf(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Zbiór dat z ostatnich `days` dni (dziś włącznie). */
export function recentDayIds(days: number): Set<string> {
  const out = new Set<string>();
  const now = Date.now();
  for (let i = 0; i < days; i++) out.add(dateIdOf(now - i * 86400000));
  return out;
}
