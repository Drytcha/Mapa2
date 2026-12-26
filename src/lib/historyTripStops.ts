import { formatWarsawDateId, parseWarsawDateId, shiftWarsawDayStart } from "./core/time";
import type { HistoricalTripRecord } from "./analyticsHistoryStore";
import type { ParsedArchiveBase } from "./engine/gtfsArchiveParser";

export interface HistoricalScheduledStop {
  id: string;
  name: string;
  departureMs: number;
  sequence: number;
  latitude?: number;
  longitude?: number;
}
/** Plan jednego kursu: przystanki z rozkładu i godzina startu tego dnia. */
function scheduleOfTrip(
  base: ParsedArchiveBase,
  tripId: string,
  dayMs: number,
): HistoricalScheduledStop[] | null {
  const result = (base.rawStopTimesByTrip.get(tripId) ?? []).map((st) => ({
    id: st.stopId,
    name: base.stopsById.get(st.stopId)?.name ?? base.stopNamesById.get(st.stopId) ?? st.stopId,
    departureMs: dayMs + st.departureMinutes * 60_000,
    sequence: st.stopSequence,
    latitude: base.stopsById.get(st.stopId)?.lat,
    longitude: base.stopsById.get(st.stopId)?.lon,
  }));
  return result.length ? result : null;
}

/** Dopasowanie tylko po identyfikatorze kursu, linii, dacie i czasie; nigdy po samym kierunku. */
export function matchHistoricalScheduledStops(
  record: HistoricalTripRecord,
  base: ParsedArchiveBase,
): HistoricalScheduledStop[] | null {
  const prefix = `${record.dateId}|${record.vehicleId}|`;
  if (!record.id.startsWith(prefix) || !Number.isFinite(record.firstSeenMs)) return null;
  const key = record.id.slice(prefix.length);
  const trip = base.rawTripsById.get(key);
  if (!trip || trip.routeShort.trim().toUpperCase() !== record.line.trim().toUpperCase())
    return null;
  const observationDayMs = parseWarsawDateId(record.dateId.replace(/-/g, ""));
  if (!Number.isFinite(observationDayMs)) return null;
  for (const dayStartMs of [observationDayMs, shiftWarsawDayStart(observationDayMs, -1)]) {
    if (!base.serviceIdsByDate.get(Number(formatWarsawDateId(dayStartMs)))?.has(trip.serviceId))
      continue;
    const start = dayStartMs + trip.startMinutes * 60_000;
    const end = dayStartMs + trip.endMinutes * 60_000;
    if (record.firstSeenMs < start - 30 * 60_000 || record.firstSeenMs > end + 30 * 60_000)
      continue;
    return scheduleOfTrip(base, key, dayStartMs);
  }
  return null;
}

/**
 * Dopasowanie kursu, którego źródło **nie podaje numeru** — przypadek linii 30.
 *
 * W D1 kurs linii 30 ma identyfikator zbudowany przez `buildTripKey()`:
 * `30_<kierunek>_<slot>`, gdzie slot to 45-minutowe okno czasu. Numeru kursu
 * z rozkładu nie ma nigdzie w danych, więc `matchHistoricalScheduledStops()`
 * nigdy go nie dopasuje i karta kursu zostawała bez listy przystanków.
 *
 * Wybieramy kurs rozkładowy po trzech warunkach, każdy sprawdzalny:
 *  1. ta sama linia i ten sam dzień obsługi (dzień obserwacji lub dzień −1 dla
 *     kursów po północy),
 *  2. pierwszy widziany przystanek kursu pada w promieniu `MAX_FIRST_STOP_KM`
 *     od miejsca, gdzie wóz pojawił się po raz pierwszy — kierunek i początek
 *     trasy muszą się zgadzać (bez tego „w którą stronę" byłoby zgadywaniem),
 *  3. godzinę startu rozkładu potwierdza czas pierwszej obserwacji
 *     (± `MAX_START_SHIFT_MS`), a przy kilku kandydatach wygrywa najbliższy.
 *
 * Gdy kandydatów jest więcej niż jeden w granicy remisu, zwracamy `null` —
 * wolimy brak dopasowania niż pokazanie planu innego kursu.
 */
export function matchHistoricalScheduledStopsByLine(
  record: HistoricalTripRecord,
  base: ParsedArchiveBase,
  origin: { lat: number; lon: number } | null,
): HistoricalScheduledStop[] | null {
  if (!Number.isFinite(record.firstSeenMs)) return null;
  const line = record.line.trim().toUpperCase();
  if (!line) return null;
  const observationDayMs = parseWarsawDateId(record.dateId.replace(/-/g, ""));
  if (!Number.isFinite(observationDayMs)) return null;
  const MAX_FIRST_STOP_KM = 0.6;
  const MAX_START_SHIFT_MS = 25 * 60_000;

  let best: { score: number; tripId: string; dayMs: number } | null = null;
  let tie = false;
  for (const dayStartMs of [observationDayMs, shiftWarsawDayStart(observationDayMs, -1)]) {
    const serviceIds = base.serviceIdsByDate.get(Number(formatWarsawDateId(dayStartMs)));
    if (!serviceIds?.size) continue;
    for (const trip of base.rawTrips) {
      if (trip.routeShort.trim().toUpperCase() !== line) continue;
      if (!serviceIds.has(trip.serviceId)) continue;
      const startMs = dayStartMs + trip.startMinutes * 60_000;
      const shift = record.firstSeenMs - startMs;
      if (Math.abs(shift) > MAX_START_SHIFT_MS) continue;
      // Kierunek: początek trasy musi być tam, gdzie wóz pojawił się pierwszy raz.
      let originPenalty = 0;
      if (origin) {
        const first = base.stopsById.get(trip.firstStopId);
        if (!first) continue;
        const km = distanceKm(origin.lat, origin.lon, first.lat, first.lon);
        if (km > MAX_FIRST_STOP_KM) continue;
        originPenalty = km;
      }
      // Ten sam kurs może wystąpić dwa razy (dzień i dzień −1) — liczy się czas.
      const score = Math.abs(shift) / 60_000 + originPenalty * 10;
      if (!best || score < best.score - 0.5) {
        best = { score, tripId: trip.rawTripId, dayMs: dayStartMs };
        tie = false;
      } else if (Math.abs(score - best.score) <= 0.5) {
        tie = true;
      }
    }
  }
  if (!best || tie) return null;
  return scheduleOfTrip(base, best.tripId, best.dayMs);
}

function distanceKm(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const radians = Math.PI / 180;
  const dLat = (aLat - bLat) * radians;
  const dLon = (aLon - bLon) * radians;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(aLat * radians) * Math.cos(bLat * radians) * Math.sin(dLon / 2) ** 2;
  return 12_742 * Math.asin(Math.min(1, Math.sqrt(h)));
}
