import type { HistoricalTripRecord } from "./analyticsHistoryStore";

/** GPS-only samples with no route information should not look like completed trips. */
export function hasHistoryTripText(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const text = value.trim();
  return text.length > 0 && !/^(?:[-–—]+|brak danych|nieznany|nieznana)$/i.test(text);
}

export function hasHistoryTripDetails(
  trip: Pick<HistoricalTripRecord, "destination" | "firstStop" | "lastStop">,
): boolean {
  return [trip.destination, trip.firstStop, trip.lastStop].some(hasHistoryTripText);
}
