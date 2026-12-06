import type { LiveBusVehicle } from "./types";

/** Reproduce the source conversion used before PR #170, without changing measurements. */
export function legacyPositionDelay(
  value: unknown,
  verified: boolean,
): NonNullable<LiveBusVehicle["legacyPositionDelay"]> {
  const number = Number(value ?? 0);
  return {
    seconds: Number.isFinite(number) ? Math.round(number / 1000) : null,
    defaulted: value == null,
    verified,
  };
}

/** Presentation only. Model forecasts must never become measured history or analytics. */
export function busDisplayDelay(
  bus: LiveBusVehicle,
  now = Date.now(),
): {
  seconds: number;
  source: "positions" | "trip-update" | "model" | "gps-proximity" | "legacy-unverified";
} | null {
  const legacy = bus.legacyPositionDelay;
  if (legacy) {
    if (legacy.seconds === null || !Number.isFinite(legacy.seconds)) return null;
    return { seconds: legacy.seconds, source: legacy.verified ? "positions" : "legacy-unverified" };
  }
  if (bus.delayKnown !== false && Number.isFinite(bus.delaySeconds))
    return {
      seconds: bus.delaySeconds,
      source: bus.delaySource === "trip-update" ? "trip-update" : "positions",
    };
  const current = bus.liveGpsProximity;
  if (
    current &&
    Number.isFinite(current.delaySeconds) &&
    current.observedMs === bus.timestamp &&
    current.observedMs >= now - 90_000 &&
    current.observedMs <= now + 30_000
  )
    return { seconds: current.delaySeconds, source: "gps-proximity" };
  const nearby = bus.gpsDutyEstimate?.proximity;
  if (
    nearby &&
    Number.isFinite(nearby.delaySeconds) &&
    Number.isFinite(nearby.observedMs) &&
    nearby.observedMs <= bus.timestamp &&
    nearby.observedMs >= bus.timestamp - 120_000 &&
    nearby.observedMs >= now - 120_000 &&
    nearby.observedMs <= now + 30_000 &&
    bus.timestamp >= now - 90_000 &&
    bus.timestamp <= now + 30_000
  )
    return { seconds: nearby.delaySeconds, source: "gps-proximity" };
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

/** Timetable departure, not confirmation that the vehicle is waiting. */
export function busScheduledDeparture(bus: LiveBusVehicle, now = Date.now()): string | null {
  const departure = bus.modelDeparture;
  if (
    !departure ||
    departure.gpsMs !== bus.timestamp ||
    departure.gpsMs < now - 90_000 ||
    departure.gpsMs > now + 30_000 ||
    !Number.isFinite(departure.atMs) ||
    departure.atMs <= now
  )
    return null;
  return `Odjazd za ${Math.ceil((departure.atMs - now) / 60_000)} min`;
}
