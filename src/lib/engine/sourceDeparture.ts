import { distanceCoords } from "../core/spatial";
import { foldStopKey } from "../core/text";
import type { LiveBusVehicle } from "../types";
import type { OfficialStop } from "./officialStops";

/** The source uses zero-based trip stop indices. This is a scheduled time, not an observed departure. */
export function sourceFirstStop(
  bus: LiveBusVehicle,
  stops: readonly Pick<OfficialStop, "name" | "lat" | "lon" | "lines">[],
): { lat: number; lon: number; atMs: number } | null {
  const first = bus.upcomingStops[0];
  const next = bus.upcomingStops[1];
  if (
    !first ||
    !next ||
    first.sequence !== 0 ||
    next.sequence !== 1 ||
    !Number.isFinite(first.scheduledDeparture) ||
    !Number.isFinite(next.scheduledDeparture) ||
    next.scheduledDeparture < first.scheduledDeparture
  )
    return null;
  const name = foldStopKey(first.name);
  const line = bus.routeName.trim().toUpperCase();
  if (!name || !line || !Number.isFinite(bus.lat) || !Number.isFinite(bus.lon)) return null;
  const candidates = stops.filter(
    (stop) =>
      foldStopKey(stop.name) === name &&
      stop.lines.some((l) => l.trim().toUpperCase() === line) &&
      Number.isFinite(stop.lat) &&
      Number.isFinite(stop.lon) &&
      distanceCoords(bus.lat, bus.lon, stop.lat, stop.lon) <= 80,
  );
  if (!candidates.length) return null;
  // Repeated snapshot rows at the same platform are harmless; widely separated
  // platforms with the same name do not identify a unique start location.
  const chosen = candidates[0];
  if (candidates.some((stop) => distanceCoords(chosen.lat, chosen.lon, stop.lat, stop.lon) > 30))
    return null;
  return { lat: chosen.lat, lon: chosen.lon, atMs: first.scheduledDeparture };
}
