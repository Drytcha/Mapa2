import type { LiveBusVehicle } from "./types";

/** Presentation only. Model forecasts must never become measured history or analytics. */
export function busDisplayDelay(
  bus: LiveBusVehicle,
  now = Date.now(),
): { seconds: number; source: "positions" | "trip-update" | "model" } | null {
  if (bus.delayKnown !== false && Number.isFinite(bus.delaySeconds))
    return {
      seconds: bus.delaySeconds,
      source: bus.delaySource === "trip-update" ? "trip-update" : "positions",
    };
  const model = bus.modelForecast;
  if (
    model &&
    Number.isFinite(model.delaySeconds) &&
    Number.isFinite(model.gpsMs) &&
    model.gpsMs >= now - 90_000 &&
    model.gpsMs <= now + 30_000 &&
    model.gpsMs === bus.timestamp
  )
    return { seconds: model.delaySeconds, source: "model" };
  return null;
}
