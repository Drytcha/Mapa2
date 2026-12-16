import type { HistoricalTripRecord } from "./analyticsHistoryStore";
import type { BrigadeTripView } from "./engine/brigades";
import type { ParsedArchiveBase } from "./engine/gtfsArchiveParser";
import { matchHistoricalScheduledStops } from "./historyTripStops";
import { formatDutyCode } from "./core/text";

/** Tylko dokładny identyfikator kursu i zgodna linia/czas. Nigdy sam numer brygady z GPS. */
export function observationsForBrigadeTrip(
  trip: BrigadeTripView,
  records: readonly HistoricalTripRecord[],
  base: ParsedArchiveBase,
  duty: string,
): HistoricalTripRecord[] {
  if (!trip.id || !Number.isFinite(trip.startMs) || !Number.isFinite(trip.endMs)) return [];
  const gtfsTrip = base.rawTripsById.get(trip.id);
  if (
    !duty ||
    !gtfsTrip?.kursowkaCode ||
    formatDutyCode(duty, "-") !== formatDutyCode(gtfsTrip.kursowkaCode, "-")
  )
    return [];
  const margin = 30 * 60_000;
  return records
    .filter((r) => {
      const prefix = `${r.dateId}|${r.vehicleId}|`;
      const sameRecord =
        Boolean(r.vehicleId) &&
        r.id === `${prefix}${trip.id}` &&
        r.line.trim().toUpperCase() === trip.lineId.trim().toUpperCase() &&
        Number.isFinite(r.firstSeenMs) &&
        Number.isFinite(r.lastSeenMs) &&
        r.lastSeenMs >= r.firstSeenMs &&
        r.firstSeenMs <= trip.endMs + margin &&
        r.lastSeenMs >= trip.startMs - margin;
      if (!sameRecord) return false;
      const stops = matchHistoricalScheduledStops(r, base);
      if (!stops) return false;
      return (
        Math.abs(stops[0].departureMs - trip.startMs) <= 60_000 &&
        Math.abs(
          trip.endMs - trip.startMs - (gtfsTrip.endMinutes - gtfsTrip.startMinutes) * 60_000,
        ) <= 60_000
      );
    })
    .sort((a, b) => a.firstSeenMs - b.firstSeenMs || a.vehicleId.localeCompare(b.vehicleId));
}
