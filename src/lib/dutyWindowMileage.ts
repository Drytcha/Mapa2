import { DateTime } from "luxon";
import { distanceCoords } from "./core/spatial";
import { WARSAW_ZONE } from "./core/time";
import { isTechnicalLine } from "./brigadeMetrics";
import type { BrigadeTripView } from "./engine/brigades";
import type { TripProgressProfile } from "./engine/gtfsStore";

const MIN_DEADHEAD_STRAIGHT_M = 350;
const ROAD_DETOUR_FACTOR = 1.28;

export interface DutyTripWindowSlice {
  tripId: string;
  lineId: string;
  destination: string;
  tripStartMs: number;
  tripEndMs: number;
  overlapStartMs: number;
  overlapEndMs: number;
  fullMeters: number;
  drivenMeters: number;
  fraction: number;
  isPartial: boolean;
  isTechnical: boolean;
  fromStopName: string;
  toStopName: string;
}

export interface DutyWindowMileageResult {
  fromClock: string;
  toClock: string;
  fromMs: number;
  toMs: number;
  crossesMidnight: boolean;
  windowMinutes: number;
  drivingMinutes: number;
  revenueMeters: number;
  technicalMeters: number;
  deadheadMeters: number;
  totalMeters: number;
  totalWithDeadheadMeters: number;
  fullTripCount: number;
  partialTripCount: number;
  trips: DutyTripWindowSlice[];
}

/**
 * Parsuje godzinę `HH:mm` (lub `H:mm` / `25:30` dla kursów nocnych) na liczbę minut od 00:00.
 */
export function parseDutyWindowClock(value: string): number | null {
  const trimmed = value.trim();
  const match = /^(\d{1,2}):(\d{2})$/.exec(trimmed);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes)) return null;
  if (hours < 0 || hours > 36 || minutes < 0 || minutes > 59) return null;
  return hours * 60 + minutes;
}

export function formatMinutesAsClock(totalMinutes: number): string {
  const safe = Math.max(0, Math.round(totalMinutes));
  const hours = Math.floor(safe / 60);
  const mins = safe % 60;
  return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
}

/**
 * Wyznacza znaczniki czasu `[fromMs, toMs]` dla wybranego dnia rozkładowego `dateId` (`YYYYMMDD`).
 * Doba komunikacyjna zaczyna się ok. 03:00–04:00, a zjazdy po północy zapisywane są w GTFS jako > 24:00:
 *  - jeśli brygada zaczyna pracę rano, a użytkownik wpisze np. `00:30` jako koniec (lub start nocnego kursu),
 *    oraz `toMin < fromMin`, traktujemy koniec przedziału jako przejście przez północ (+24 h).
 *  - jeśli cała brygada ma kursy po północy (np. 24:15) i okno `00:10–01:00` leży poniżej 03:30,
 *    dopasowujemy je do nocnej części tej doby komunikacyjnej, o ile brygada nie ma kursów między 00:00 a 03:30 rano.
 */
export function resolveDutyWindowTimestamps(
  dateId: string,
  fromClock: string,
  toClock: string,
  trips: readonly Pick<BrigadeTripView, "startMs" | "endMs">[] = [],
): { fromMs: number; toMs: number; crossesMidnight: boolean } | null {
  const fromMinRaw = parseDutyWindowClock(fromClock);
  const toMinRaw = parseDutyWindowClock(toClock);
  if (fromMinRaw === null || toMinRaw === null) return null;

  const day = DateTime.fromFormat(dateId, "yyyyLLdd", { zone: WARSAW_ZONE });
  const dayStartMs = (
    day.isValid ? day.startOf("day") : DateTime.now().setZone(WARSAW_ZONE).startOf("day")
  ).toMillis();

  let fromMin = fromMinRaw;
  let toMin = toMinRaw;
  let crossesMidnight = false;

  // Jeżeli obie godziny są między 00:00 a 03:29 (np. 00:15 -> 01:10), a kursówka nie jeździ przed 03:30 rano,
  // za to ma kursy po północy (>= 24:00 tej doby komunikacyjnej), przesuwamy okno na noc doby komunikacyjnej (+1440 min).
  if (fromMin < 210 && toMin < 210 && fromMin <= toMin && trips.length > 0) {
    const earliestMin = Math.min(...trips.map((t) => (t.startMs - dayStartMs) / 60_000));
    const latestMin = Math.max(...trips.map((t) => (t.endMs - dayStartMs) / 60_000));
    if (earliestMin >= 210 && latestMin >= 1440) {
      fromMin += 1440;
      toMin += 1440;
      crossesMidnight = true;
    }
  }

  if (toMin < fromMin) {
    toMin += 1440;
    crossesMidnight = true;
  }

  return {
    fromMs: dayStartMs + fromMin * 60_000,
    toMs: dayStartMs + toMin * 60_000,
    crossesMidnight,
  };
}

/**
 * Wylicza dystans (w metrach) oraz najbliższą nazwę przystanku na osi kursu w chwili `timestampMs`.
 */
function interpolateAtTimestamp(
  trip: BrigadeTripView,
  profile: TripProgressProfile | undefined,
  timestampMs: number,
  side: "start" | "end",
): { meters: number; stopName: string } {
  const totalMeters = Math.max(
    0,
    profile && profile.totalMeters > 0 ? profile.totalMeters : trip.length,
  );
  if (timestampMs <= trip.startMs) {
    return { meters: 0, stopName: trip.firstStop.name };
  }
  if (timestampMs >= trip.endMs) {
    return { meters: totalMeters, stopName: trip.lastStop.name };
  }

  if (profile && profile.stops.length >= 2 && totalMeters > 0) {
    const stops = profile.stops;
    if (timestampMs <= stops[0].departureMs) {
      return { meters: 0, stopName: stops[0].name };
    }
    const lastStop = stops[stops.length - 1];
    if (timestampMs >= lastStop.arrivalMs) {
      return { meters: totalMeters, stopName: lastStop.name };
    }

    for (let i = 0; i < stops.length; i += 1) {
      const curr = stops[i];
      // Postój na przystanku pośrednim
      if (timestampMs >= curr.arrivalMs && timestampMs <= curr.departureMs) {
        return { meters: curr.cumulativeMeters, stopName: curr.name };
      }
      if (i < stops.length - 1) {
        const next = stops[i + 1];
        const segStart = curr.departureMs;
        const segEnd = Math.max(segStart, next.arrivalMs);
        if (timestampMs >= segStart && timestampMs <= segEnd) {
          const span = segEnd - segStart;
          const ratio = span > 0 ? (timestampMs - segStart) / span : 1;
          const meters =
            curr.cumulativeMeters +
            (next.cumulativeMeters - curr.cumulativeMeters) * Math.min(1, Math.max(0, ratio));
          const stopName =
            ratio <= 0.15
              ? curr.name
              : ratio >= 0.85
                ? next.name
                : side === "start"
                  ? `między ${curr.name} a ${next.name}`
                  : `między ${curr.name} a ${next.name}`;
          return { meters, stopName };
        }
      }
    }
  }

  // Fallback liniowy po czasie całego kursu
  const duration = Math.max(1, trip.endMs - trip.startMs);
  const ratio = Math.min(1, Math.max(0, (timestampMs - trip.startMs) / duration));
  const meters = totalMeters * ratio;
  const stopName =
    ratio <= 0.02
      ? trip.firstStop.name
      : ratio >= 0.98
        ? trip.lastStop.name
        : `w trasie (${Math.round(ratio * 100)}% kursu)`;
  return { meters, stopName };
}

/**
 * Oblicza przejechane kilometry (liniowe, techniczne i szacowane przejazdy między krańcami)
 * dla danej kursówki w wybranym przedziale godzin `fromClock` → `toClock`.
 */
export function calculateDutyWindowMileage(params: {
  dateId: string;
  fromClock: string;
  toClock: string;
  trips: readonly BrigadeTripView[];
  cutoffs?: ReadonlyMap<string, number>;
  excluded?: ReadonlySet<string>;
  profiles?: ReadonlyMap<string, TripProgressProfile>;
}): DutyWindowMileageResult | null {
  const { dateId, fromClock, toClock, trips, profiles } = params;
  const resolved = resolveDutyWindowTimestamps(dateId, fromClock, toClock, trips);
  if (!resolved) return null;

  const { fromMs, toMs, crossesMidnight } = resolved;
  const ordered = [...trips].sort(
    (a, b) => a.startMs - b.startMs || a.endMs - b.endMs || a.id.localeCompare(b.id),
  );

  const slices: DutyTripWindowSlice[] = [];
  let revenueMeters = 0;
  let technicalMeters = 0;
  let drivingMs = 0;
  let fullTripCount = 0;
  let partialTripCount = 0;

  for (const trip of ordered) {
    if (params.excluded?.has(trip.id)) continue;
    if (trip.endMs <= fromMs || trip.startMs >= toMs) continue;
    if (fromMs === toMs) continue;

    const overlapStartMs = Math.max(fromMs, trip.startMs);
    const cutoff = params.cutoffs?.get(trip.id);
    const terminal =
      cutoff == null ? undefined : profiles?.get(trip.id)?.stops.find((s) => s.sequence === cutoff);
    const overlapEndMs = Math.min(toMs, trip.endMs, terminal?.arrivalMs ?? Infinity);
    if (overlapEndMs <= overlapStartMs) continue;

    const profile = profiles?.get(trip.id);
    const fullMeters = Math.max(
      0,
      profile && profile.totalMeters > 0 ? profile.totalMeters : trip.length,
    );

    const isFull = !terminal && overlapStartMs <= trip.startMs && overlapEndMs >= trip.endMs;
    let drivenMeters = fullMeters;
    let fromStopName = trip.firstStop.name;
    let toStopName = trip.lastStop.name;

    if (!isFull) {
      const atStart = interpolateAtTimestamp(trip, profile, overlapStartMs, "start");
      const atEnd = interpolateAtTimestamp(trip, profile, overlapEndMs, "end");
      const reached = terminal && overlapEndMs === terminal.arrivalMs;
      drivenMeters = Math.max(
        0,
        Math.round((reached ? terminal.cumulativeMeters : atEnd.meters) - atStart.meters),
      );
      fromStopName = atStart.stopName;
      toStopName = reached ? terminal.name : atEnd.stopName;
    }

    const technical = isTechnicalLine(trip.lineId.trim().toUpperCase());
    if (technical) {
      technicalMeters += drivenMeters;
    } else {
      revenueMeters += drivenMeters;
    }

    drivingMs += overlapEndMs - overlapStartMs;
    if (isFull) fullTripCount += 1;
    else partialTripCount += 1;

    slices.push({
      tripId: trip.id,
      lineId: trip.lineId,
      destination: trip.destination,
      tripStartMs: trip.startMs,
      tripEndMs: trip.endMs,
      overlapStartMs,
      overlapEndMs,
      fullMeters,
      drivenMeters,
      fraction: fullMeters > 0 ? Math.min(1, drivenMeters / fullMeters) : isFull ? 1 : 0,
      isPartial: !isFull,
      isTechnical: technical,
      fromStopName,
      toStopName,
    });
  }

  // Szacowane przejazdy techniczne przy zmianie krańca pomiędzy kolejnymi kursami wewnątrz okna
  let deadheadMeters = 0;
  for (let i = 1; i < ordered.length; i += 1) {
    const prev = ordered[i - 1];
    const curr = ordered[i];
    if (params.cutoffs?.has(prev.id)) continue;
    if (params.excluded?.has(prev.id) || params.excluded?.has(curr.id)) continue;
    if (prev.endMs < fromMs || curr.startMs > toMs) continue;
    const a = prev.lastStop;
    const b = curr.firstStop;
    if (
      a &&
      b &&
      a.id !== b.id &&
      typeof a.lat === "number" &&
      typeof a.lon === "number" &&
      typeof b.lat === "number" &&
      typeof b.lon === "number"
    ) {
      const straight = distanceCoords(a.lat, a.lon, b.lat, b.lon);
      const sameTerminalName =
        a.name &&
        b.name &&
        a.name.split("-")[0].trim().toLowerCase() === b.name.split("-")[0].trim().toLowerCase() &&
        straight < 1_400;
      if (straight >= MIN_DEADHEAD_STRAIGHT_M && !sameTerminalName) {
        const gapStart = prev.endMs;
        const gapEnd = Math.max(prev.endMs, curr.startMs);
        const overlapStart = Math.max(fromMs, gapStart);
        const overlapEnd = Math.min(toMs, gapEnd);
        const gapSpan = gapEnd - gapStart;
        const ratio =
          gapSpan > 0
            ? Math.min(1, Math.max(0, (overlapEnd - overlapStart) / gapSpan))
            : overlapStart <= gapStart && toMs >= gapEnd
              ? 1
              : 0;
        if (ratio > 0) {
          deadheadMeters += Math.round(straight * ROAD_DETOUR_FACTOR * ratio);
        }
      }
    }
  }

  const totalMeters = revenueMeters + technicalMeters;
  return {
    fromClock,
    toClock,
    fromMs,
    toMs,
    crossesMidnight,
    windowMinutes: Math.max(0, Math.round((toMs - fromMs) / 60_000)),
    drivingMinutes: Math.max(0, Math.round(drivingMs / 60_000)),
    revenueMeters,
    technicalMeters,
    deadheadMeters,
    totalMeters,
    totalWithDeadheadMeters: totalMeters + deadheadMeters,
    fullTripCount,
    partialTripCount,
    trips: slices,
  };
}
