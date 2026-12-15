// Historia wykonanych kursów — Worker /api/history/trips (D1: trip_observations).
// Rekordy powstają po stronie Workera z pozycji GPS: linia, planowany start,
// pierwszy/ostatni przystanek. Tu: pobranie, wybór ostatniego dnia z danymi
// oraz dopasowanie rekordów do kursów rozkładu (brygady) — wykonane vs brakujące.
import { ENV } from "../../config/env";
import { fetchWithRetry } from "../core/fetchRetry";
import { getDutyDetail } from "./dutyRoster";
import type { BrigadeTripView, GtfsMemoryStore } from "../types";

export interface ExecutedTripRecord {
  dateId: string;
  line: string;
  firstStop: string;
  lastStop: string;
  scheduledStartMs: number;
  scheduledEndMs: number;
}

export interface ExecutedDayTrips {
  /** Ostatni dzień (data ID) mający rekordy w historii. */
  dateId: string;
  records: ExecutedTripRecord[];
}

/** Rekord bez dopasowania do rozkładu — do listy „niewykonane”. */
export interface MissingCourseView {
  trip: BrigadeTripView;
  firstStop: string;
  lastStop: string;
}

export interface ExecutedCourseView {
  trip: BrigadeTripView;
  record: ExecutedTripRecord;
}

export interface DutyExecutionSplit {
  executed: ExecutedCourseView[];
  missing: MissingCourseView[];
}

/** Tolerancja dopasowania planowanego startu rekordu do startu kursu z GTFS. */
export const EXECUTED_MATCH_TOLERANCE_MS = 10 * 60 * 1000;

function apiBase(base: string): string {
  const b = (base ?? "").trim();
  // „self" (build Cloudflare) = ten sam origin — bez prefiksu ścieżki.
  if (!b || b === "self" || b === "'self'") return "";
  return b.replace(/\/+$/, "");
}

export function tripHistoryUrl(base: string = ENV.historyApiUrl): string {
  return `${apiBase(base)}/api/history/trips?days=30&limit=20000`;
}

/** Parser payloadu /api/history/trips — ostatni dzień z rekordami (max date_id). */
export function parseTripHistory(payload: unknown): ExecutedDayTrips | null {
  if (!payload || typeof payload !== "object") return null;
  const rows = (payload as { records?: unknown }).records;
  if (!Array.isArray(rows)) return null;
  const out: ExecutedTripRecord[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const r = row as Record<string, unknown>;
    const dateId = String(r.date_id ?? "");
    const line = String(r.line ?? "").trim();
    const scheduledStartMs = Number(r.scheduled_start_ms);
    const scheduledEndMs = Number(r.scheduled_end_ms);
    if (!dateId || !line || !Number.isFinite(scheduledStartMs)) continue;
    out.push({
      dateId,
      line,
      firstStop: String(r.first_stop ?? ""),
      lastStop: String(r.last_stop ?? ""),
      scheduledStartMs,
      scheduledEndMs: Number.isFinite(scheduledEndMs) ? scheduledEndMs : scheduledStartMs,
    });
  }
  if (out.length === 0) return null;
  let dateId = out[0].dateId;
  for (const r of out) if (r.dateId > dateId) dateId = r.dateId;
  return { dateId, records: out.filter((r) => r.dateId === dateId) };
}

export async function fetchExecutedTrips(): Promise<ExecutedDayTrips | null> {
  try {
    const res = await fetchWithRetry(
      tripHistoryUrl(),
      { headers: { Accept: "application/json" } },
      { attempts: 2, timeoutMs: 8000 },
    );
    if (!res.ok) return null;
    return parseTripHistory(await res.json());
  } catch {
    return null;
  }
}

interface TripEnds {
  first: string;
  last: string;
}

function tripEnds(store: GtfsMemoryStore, tripId: string): TripEnds {
  const sts = store.stopTimes.get(tripId);
  if (!sts || sts.length === 0) return { first: "", last: "" };
  return {
    first: store.stops.get(sts[0].stopId)?.stopName ?? "",
    last: store.stops.get(sts[sts.length - 1].stopId)?.stopName ?? "",
  };
}

interface MatchEntry {
  duty: string;
  trip: BrigadeTripView;
  ends: TripEnds;
}

function nearestRecord(
  entries: MatchEntry[],
  records: ExecutedTripRecord[],
  claimed: Set<number>,
  strict: boolean,
): Array<[number, number]> {
  // Zwraca pary [entryIndex, recordIndex] — jeden rekord = jeden kurs (po kolei).
  const pairs: Array<[number, number]> = [];
  for (let ei = 0; ei < entries.length; ei++) {
    const e = entries[ei];
    let best = -1;
    let bestDelta = Infinity;
    for (let ri = 0; ri < records.length; ri++) {
      if (claimed.has(ri)) continue;
      const rec = records[ri];
      if (rec.line !== e.trip.line) continue;
      const delta = Math.abs(rec.scheduledStartMs - e.trip.startMs);
      if (delta > EXECUTED_MATCH_TOLERANCE_MS) continue;
      if (strict) {
        if (e.ends.first && rec.firstStop !== e.ends.first) continue;
        if (e.ends.last && rec.lastStop !== e.ends.last) continue;
      }
      if (delta < bestDelta) {
        bestDelta = delta;
        best = ri;
      }
    }
    if (best >= 0) {
      claimed.add(best);
      pairs.push([ei, best]);
    }
  }
  return pairs;
}

/**
 * Dopasowanie rekordów wykonanych do kursów wszystkich brygad naraz
 * (jeden rekord może przypaść tylko jednemu kursowi).
 * Dwa przebiegi: najpierw ścisły (linia + przystanki + czas), potem luźny
 * (linia + czas) — na wypadek zmienionych nazw przystanków w rozkładzie.
 */
export function splitExecutedGlobally(
  duties: string[],
  entriesByDuty: Map<string, MatchEntry[]>,
  records: ExecutedTripRecord[],
): Map<string, DutyExecutionSplit> {
  const splits = new Map<string, DutyExecutionSplit>();
  for (const duty of duties) splits.set(duty, { executed: [], missing: [] });
  const all: MatchEntry[] = [];
  for (const duty of duties) for (const e of entriesByDuty.get(duty) ?? []) all.push(e);

  const claimed = new Set<number>();
  const matchedEntry = new Map<number, number>(); // entry (index w all) → record index
  for (const [ei, ri] of nearestRecord(all, records, claimed, true)) matchedEntry.set(ei, ri);
  for (const [ei, ri] of nearestRecord(all, records, claimed, false)) matchedEntry.set(ei, ri);

  for (let ei = 0; ei < all.length; ei++) {
    const e = all[ei];
    const split = splits.get(e.duty);
    if (!split) continue;
    const ri = matchedEntry.get(ei);
    if (ri !== undefined) split.executed.push({ trip: e.trip, record: records[ri] });
    else split.missing.push({ trip: e.trip, firstStop: e.ends.first, lastStop: e.ends.last });
  }
  for (const duty of duties) {
    const s = splits.get(duty);
    s?.executed.sort((a, b) => a.trip.startMs - b.trip.startMs);
    s?.missing.sort((a, b) => a.trip.startMs - b.trip.startMs);
  }
  return splits;
}

/** Buduje podziały „wykonane/niewykonane" dla zapisanych brygad danego dnia. */
export function buildDutyExecutionSplits(
  store: GtfsMemoryStore,
  serviceDate: string,
  duties: string[],
  records: ExecutedTripRecord[],
): Map<string, DutyExecutionSplit> {
  const entriesByDuty = new Map<string, MatchEntry[]>();
  for (const duty of duties) {
    const detail = getDutyDetail(store, serviceDate, duty);
    if (!detail) continue;
    entriesByDuty.set(
      duty,
      detail.trips.map((trip) => ({ duty, trip, ends: tripEnds(store, trip.tripId) })),
    );
  }
  return splitExecutedGlobally(duties, entriesByDuty, records);
}
