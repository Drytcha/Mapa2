import { describeDelay } from "./delay";
import { scheduledArrivalDelay } from "./displayDelay";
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

export type BusDisplayDelay = NonNullable<ReturnType<typeof busDisplayDelay>>;

/** Presentation only. Model forecasts must never become measured history or analytics. */
export function busDisplayDelay(
  bus: LiveBusVehicle,
  now = Date.now(),
): {
  seconds: number;
  source:
    | "positions"
    | "trip-update"
    | "model"
    | "gps-proximity"
    | "schedule-arrival"
    | "legacy-unverified";
  /** Wypełnione tylko dla `schedule-arrival`: z którego przystanku i kiedy. */
  schedule?: ReturnType<typeof scheduledArrivalDelay>;
} | null {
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
  // Rozkład następnego przystanku: ostatnia deska ratunku, żeby UI nie pisało
  // „brak danych”, gdy źródło nie podało opóźnienia, ale znamy plan.
  const schedule = scheduledArrivalDelay(bus);
  if (schedule)
    return {
      seconds: schedule.seconds,
      source: "schedule-arrival",
      schedule,
    };
  const legacy = bus.legacyPositionDelay;
  if (legacy && legacy.seconds !== null && Number.isFinite(legacy.seconds))
    return { seconds: legacy.seconds, source: "legacy-unverified" };
  return null;
}

/**
 * Podpis opóźnienia w karcie/znaczniku autobusu — jedno źródło dla wszystkich
 * widoków. Kolejność źródeł bez zmian (patrz `busDisplayDelay`); zmieniony jest
 * wyłącznie tekst: faktycznie wskazujemy źródło i pomiar, bez „szacunku”
 * i „prognozy”.
 */
export function busDelayCaption(
  bus: LiveBusVehicle,
  display: NonNullable<ReturnType<typeof busDisplayDelay>>,
): string {
  if (display.source === "schedule-arrival") {
    const schedule = display.schedule;
    const where = schedule?.stopName ? ` (${schedule.stopName})` : "";
    if (schedule?.awaitingDeparture)
      return `Jeszcze nie odjechał — plan za ${Math.max(
        1,
        Math.ceil((schedule.scheduledMs - bus.timestamp) / 60_000),
      )} min${where}`;
    if (schedule) return `Z rozkładu${where}: ${describeDelay(display.seconds)} (co najmniej)`;
    return `Z rozkładu: ${describeDelay(display.seconds)}`;
  }
  const prefix =
    display.source === "legacy-unverified"
      ? bus.legacyPositionDelay?.defaulted
        ? "Zero domyślne — brak danych ze źródła: "
        : "Niepotwierdzona wartość źródła GPS: "
      : display.source === "gps-proximity"
        ? "GPS przy przystanku: "
        : display.source === "model"
          ? "Następny przystanek: "
          : display.source === "trip-update"
            ? "GTFS-RT: "
            : "";
  return `${prefix}${describeDelay(display.seconds)}`;
}

/**
 * Krótki podpis opóźnienia dla tabel i kafelków: „plan za 8 min” zamiast
 * „brak danych”, gdy wóz nie odjechał jeszcze z pętli.
 */
export function busDelayShortLabel(bus: LiveBusVehicle, display: BusDisplayDelay): string {
  const schedule = display.source === "schedule-arrival" ? display.schedule : undefined;
  if (schedule?.awaitingDeparture)
    return `plan za ${Math.max(1, Math.ceil((schedule.scheduledMs - bus.timestamp) / 60_000))} min`;
  return describeDelay(display.seconds);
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
