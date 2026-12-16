import { distanceCoords } from "../core/spatial";
import type { ForecastGeometry } from "../routeForecast";
import type { LiveBusVehicle } from "../types";

/** Approximate deviation at a uniquely nearby stop; a fix is not an observed departure. */
export function liveStopDeviation(
  bus: LiveBusVehicle,
  geometry: ForecastGeometry,
  now = Date.now(),
): LiveBusVehicle["liveGpsProximity"] {
  if (
    !Number.isFinite(bus.timestamp) ||
    bus.timestamp < now - 90_000 ||
    bus.timestamp > now + 30_000 ||
    !Number.isFinite(bus.lat) ||
    !Number.isFinite(bus.lon)
  )
    return null;
  const candidates = geometry.stops
    .flatMap((stop, index) => {
      if (
        !Number.isFinite(stop.lat) ||
        !Number.isFinite(stop.lon) ||
        !Number.isFinite(stop.arrivalMs) ||
        !Number.isFinite(stop.departureMs) ||
        Math.abs(bus.timestamp - stop.departureMs) > 8 * 60_000 ||
        (index === 0 && bus.timestamp < stop.departureMs) ||
        stop.departureMs - stop.arrivalMs > 60_000 ||
        stop.departureMs < stop.arrivalMs
      )
        return [];
      const distance = distanceCoords(bus.lat, bus.lon, stop.lat, stop.lon);
      return distance <= 50 ? [{ stop, distance }] : [];
    })
    .sort((a, b) => a.distance - b.distance);
  if (!candidates.length || (candidates[1] && candidates[1].distance - candidates[0].distance < 20))
    return null;
  return {
    observedMs: bus.timestamp,
    delaySeconds: Math.round((bus.timestamp - candidates[0].stop.departureMs) / 1000),
    stopSequence: candidates[0].stop.sequence,
  };
}
