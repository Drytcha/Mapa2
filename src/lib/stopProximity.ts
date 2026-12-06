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

/** Only a uniquely matched trip and a uniquely nearby stop are usable. No interpolation. */
export function matchStopProximity(
  stops: readonly HistoricalScheduledStop[],
  positions: readonly VehiclePositionObservation[],
  identity: { tripId: string; vehicleId: string; line: string; dateId: string },
): Map<number, StopProximity> {
  const matches = new Map<number, StopProximity>();
  if (!identity.tripId || !identity.vehicleId || !identity.line) return matches;
  for (const position of positions) {
    if (
      position.tripId !== identity.tripId ||
      position.vehicleId !== identity.vehicleId ||
      position.dateId !== identity.dateId ||
      position.line.trim().toUpperCase() !== identity.line.trim().toUpperCase() ||
      !Number.isFinite(position.observedMs) ||
      !Number.isFinite(position.latitude) ||
      !Number.isFinite(position.longitude)
    )
      continue;
    // Older trip assignments did not exclude propagated or ambiguous trips.
    // Only use samples carrying the newer, contemporaneous assignment evidence.
    try {
      const evidence = JSON.parse(position.rawJson)._gtfsRtEvidence as {
        capturedMs?: unknown;
        sourceMs?: unknown;
        tripId?: unknown;
      } | null;
      if (
        !evidence ||
        evidence.tripId !== identity.tripId ||
        typeof evidence.sourceMs !== "number" ||
        !Number.isFinite(evidence.sourceMs) ||
        Math.abs(evidence.sourceMs - position.observedMs) > 120_000 ||
        typeof evidence.capturedMs !== "number" ||
        !Number.isFinite(evidence.capturedMs) ||
        evidence.capturedMs - position.observedMs > 120_000 ||
        evidence.capturedMs - position.observedMs < -30_000
      )
        continue;
    } catch {
      continue;
    }
    const nearby: Array<{ index: number; distance: number }> = [];
    stops.forEach((stop, index) => {
      if (
        typeof stop.latitude !== "number" ||
        typeof stop.longitude !== "number" ||
        !Number.isFinite(stop.latitude) ||
        !Number.isFinite(stop.longitude) ||
        Math.abs(position.observedMs - stop.departureMs) > 30 * 60_000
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
