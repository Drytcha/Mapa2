import { DateTime } from "luxon";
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
  const observationDay = DateTime.fromISO(record.dateId, { zone: "Europe/Warsaw" }).startOf("day");
  if (!observationDay.isValid) return null;
  for (const day of [observationDay, observationDay.minus({ days: 1 })]) {
    if (!base.serviceIdsByDate.get(Number(day.toFormat("yyyyLLdd")))?.has(trip.serviceId)) continue;
    const start = day.toMillis() + trip.startMinutes * 60_000;
    const end = day.toMillis() + trip.endMinutes * 60_000;
    if (record.firstSeenMs < start - 30 * 60_000 || record.firstSeenMs > end + 30 * 60_000)
      continue;
    const result = (base.rawStopTimesByTrip.get(key) ?? []).map((st) => ({
      id: st.stopId,
      name: base.stopsById.get(st.stopId)?.name ?? base.stopNamesById.get(st.stopId) ?? st.stopId,
      departureMs: day.toMillis() + st.departureMinutes * 60_000,
      sequence: st.stopSequence,
      latitude: base.stopsById.get(st.stopId)?.lat,
      longitude: base.stopsById.get(st.stopId)?.lon,
    }));
    return result.length ? result : null;
  }
  return null;
}
