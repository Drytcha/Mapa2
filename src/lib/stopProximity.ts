import type { VehiclePositionObservation } from "./analyticsHistoryStore";
import type { HistoricalScheduledStop } from "./historyTripStops";

/** A GPS sample near a scheduled stop, not proof of arrival or departure. */
export interface StopProximity {
  observedMs: number;
  distanceMeters: number;
}

function distanceMeters(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const radians = Math.PI / 180;
  const dLat = (aLat - bLat) * radians;
  const dLon = (aLon - bLon) * radians;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(aLat * radians) * Math.cos(bLat * radians) * Math.sin(dLon / 2) ** 2;
  return 12_742_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Dowód z GTFS-RT: przypisanie kursu musiało powstać w tym samym momencie co
 * pozycja. Starsze przypisania nie odsiewały kursów „propagowanych”, więc bez
 * tego warunku do kursu mogłyby trafić próbki z innego przejazdu.
 */
function hasRtEvidence(position: VehiclePositionObservation, tripId: string): boolean {
  try {
    const evidence = JSON.parse(position.rawJson)._gtfsRtEvidence as {
      capturedMs?: unknown;
      sourceMs?: unknown;
      tripId?: unknown;
    } | null;
    return Boolean(
      evidence &&
      evidence.tripId === tripId &&
      typeof evidence.sourceMs === "number" &&
      Number.isFinite(evidence.sourceMs) &&
      Math.abs(evidence.sourceMs - position.observedMs) <= 120_000 &&
      typeof evidence.capturedMs === "number" &&
      Number.isFinite(evidence.capturedMs) &&
      evidence.capturedMs - position.observedMs <= 120_000 &&
      evidence.capturedMs - position.observedMs >= -30_000,
    );
  } catch {
    return false;
  }
}

/**
 * Samo zbliżenie do przystanku to jeszcze nie przejazd — musi być wiarygodne
 * czasowo wobec planu. Ten limit jest szeroki (plan bywa stary), ale odcina
 * przypadkowe kółka wozu po mieście wiele godzin od kursu.
 */
const MAX_SCHEDULE_SHIFT_MS = 30 * 60_000;

/**
 * Czy pozycję wolno przypisać do tego kursu.
 *
 * Dwa źródła prawdy:
 *  1. **Kurs z feedu.** Gdy pozycja ma `tripId`, wymagamy tej samej wartości oraz
 *     dowodu z GTFS-RT (`_gtfsRtEvidence`). Najostrzejsza reguła — dawniej tylko
 *     ona istniała i to ona wykluczała wozy, których GTFS-RT nie zna.
 *  2. **Sama linia + czas wobec planu.** Linia 30 (Mercedesy eCitaro fuel cell)
 *     nie ma w źródle ani numeru kursu, ani listy przystanków: pozycja to
 *     `tripId: null`, `upcomingStops: []`. Wymaganie `tripId` odrzucało wtedy
 *     **wszystkie** pozycje, więc os czasu nie miała ani jednego punktu.
 *     W tym trybie zostaje dowód słabszy, ale nadal sprawdzalny: ten sam wóz,
 *     ten sam dzień, ta sama linia i zbliżenie w granicach planu kursu.
 *
 * Nie interpolujemy niczego w obu trybach — punkt pojawia się tylko wtedy, gdy
 * GPS naprawdę był ≤ 25 m od przystanku.
 */
export function matchStopProximity(
  stops: readonly HistoricalScheduledStop[],
  positions: readonly VehiclePositionObservation[],
  identity: { tripId: string; vehicleId: string; line: string; dateId: string },
): Map<number, StopProximity> {
  const matches = new Map<number, StopProximity>();
  if (!identity.vehicleId || !identity.line || stops.length === 0) return matches;
  const lane = identity.line.trim().toUpperCase();
  const plannedFromMs = Math.min(...stops.map((stop) => stop.departureMs));
  const plannedToMs = Math.max(...stops.map((stop) => stop.departureMs));
  for (const position of positions) {
    if (
      position.vehicleId !== identity.vehicleId ||
      position.dateId !== identity.dateId ||
      position.line.trim().toUpperCase() !== lane ||
      !Number.isFinite(position.observedMs) ||
      !Number.isFinite(position.latitude) ||
      !Number.isFinite(position.longitude)
    )
      continue;
    if (position.tripId) {
      // Kurs z feedu: pełny dowód wymagany, łącznie z GTFS-RT.
      if (position.tripId !== identity.tripId) continue;
      if (!hasRtEvidence(position, identity.tripId)) continue;
    } else {
      // Brak kursu w źródle: linia + dzień + okno planu, bez zgadywania kursu.
      if (!identity.tripId) continue;
      if (
        position.observedMs < plannedFromMs - MAX_SCHEDULE_SHIFT_MS ||
        position.observedMs > plannedToMs + MAX_SCHEDULE_SHIFT_MS
      )
        continue;
    }

    const nearby: Array<{ index: number; distance: number }> = [];
    stops.forEach((stop, index) => {
      if (
        typeof stop.latitude !== "number" ||
        typeof stop.longitude !== "number" ||
        !Number.isFinite(stop.latitude) ||
        !Number.isFinite(stop.longitude) ||
        Math.abs(position.observedMs - stop.departureMs) > MAX_SCHEDULE_SHIFT_MS
      )
        return;
      const distance = distanceMeters(
        position.latitude,
        position.longitude,
        stop.latitude,
        stop.longitude,
      );
      if (distance <= 25) nearby.push({ index, distance });
    });
    if (nearby.length !== 1) continue;
    const { index, distance } = nearby[0];
    const previous = matches.get(index);
    // Keep the closest actual sample, not the time closest to the timetable.
    if (
      !previous ||
      distance < previous.distanceMeters ||
      (distance === previous.distanceMeters && position.observedMs < previous.observedMs)
    ) {
      matches.set(index, { observedMs: position.observedMs, distanceMeters: distance });
    }
  }
  return matches;
}
