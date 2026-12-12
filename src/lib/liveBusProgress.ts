/**
 * Schemat przystanków — pełny przebieg kursu (przeniesiony ze starej wersji
 * programu `2f961fc`, wzór myBus 3.0): każdy przystanek od początku do
 * końcowego, przebyte zostają na liście (wyszarzone), autobus zaznaczony na
 * osi, obok godzina z rozkładu i prognoza GPS z różnicą.
 */
import {
  DELAY_STYLES,
  WAITING_STYLE,
  delayTone,
  formatDelay,
  formatVehicleNumber,
  type DelayStyle,
  type DelayTone,
} from "./delay";
import type { VehicleTripStop } from "./engine/gtfsStore";
import { formatClock } from "./core/time";

export type TripStopStatus = "passed" | "current" | "next" | "final" | "upcoming";

export interface TripStopRow {
  key: string;
  /** Numer przystanku w kursie (GTFS stop_sequence). */
  sequence: number;
  stopId?: string;
  name: string;
  /** Godzina z rozkładu (ms). */
  plannedMs: number;
  /** Prognoza GPS (ms) — tylko gdy pojazd nadaje opóźnienie. */
  predictedMs: number | null;
  predictionSource?: "model" | "gtfs-rt";
  /** Różnica prognozy do rozkładu (s); null bez GPS. */
  deltaSeconds: number | null;
  status: TripStopStatus;
  tone: DelayTone;
  toneStyle: DelayStyle;
}

export interface TripProgressOptions {
  /** Opóźnienie pojazdu (s) z GPS. */
  delaySeconds?: number;
  /** Czy pojazd w ogóle nadaje GPS (inaczej pokazujemy tylko rozkład). */
  isRealtime?: boolean;
  /** Czy ostatni przystanek jest potwierdzonym końcem kursu. */
  complete?: boolean;
  /** Kurs przewidywany z rozkładu: brak pewnego postępu GPS. */
  estimated?: boolean;
}

/** Indeks przystanku, na którym autobus jest teraz (pierwszy nieprzebyty). */
export function currentStopIndex(stops: readonly VehicleTripStop[]): number {
  const index = stops.findIndex((stop) => !stop.passed);
  return index === -1 ? stops.length - 1 : index;
}

/**
 * Buduje listę przystanków kursu ze statusami. Przebyte przystanki **zostają
 * na liście**, żeby było widać całą trasę — tak jak w myBus 3.0.
 */
export function buildTripProgress(
  stops: readonly VehicleTripStop[],
  options: TripProgressOptions = {},
): TripStopRow[] {
  if (!stops.length) return [];
  const { complete = true, estimated = false } = options;
  const currentIndex = currentStopIndex(stops);
  const lastIndex = stops.length - 1;
  return stops.map((stop, index) => {
    const predictedMs = !stop.passed ? (stop.predictedDeparture ?? null) : null;
    const deltaSeconds =
      predictedMs === null ? null : (predictedMs - stop.scheduledDeparture) / 1000;
    let status: TripStopStatus;
    if (stop.passed) status = "passed";
    else if (complete && index === lastIndex) status = "final";
    else if (!estimated && !stop.progressUnknown && index === currentIndex) status = "current";
    else if (!estimated && !stop.progressUnknown && index === currentIndex + 1) status = "next";
    else status = "upcoming";
    const tone = delayTone(deltaSeconds ?? 0);
    return {
      key: `${stop.sequence}-${stop.name}`,
      sequence: stop.sequence,
      stopId: stop.stopId,
      name: stop.name,
      plannedMs: stop.scheduledDeparture,
      predictedMs,
      predictionSource: stop.predictionSource,
      deltaSeconds,
      status,
      tone,
      toneStyle: DELAY_STYLES[tone],
    };
  });
}

/** Wejście pojazdu potrzebne do scalenia rozkładu z postępem GPS. */
export interface VehicleProgressInput {
  upcomingStops: Array<{
    sequence: number;
    name: string;
    scheduledArrival: number;
    scheduledDeparture: number;
  }>;
  delaySeconds: number;
  delayKnown?: boolean;
}

/**
 * Scala pełny rozkład kursu (GTFS) z postępem GPS pojazdu: przystanki przed
 * pierwszym nadchodzącym są przebyte, dla nieprzebytych liczymy prognozę
 * modelową (rozkład + opóźnienie). Bez kotwicy GPS postęp jest nieznany —
 * wtedy pokazujemy sam rozkład bez markera autobusu.
 */
export function mergeVehicleProgress(
  tripStops: readonly VehicleTripStop[],
  vehicle: VehicleProgressInput,
): VehicleTripStop[] {
  const upcoming = vehicle.upcomingStops;
  const anchorSeq = upcoming.length ? Math.min(...upcoming.map((s) => s.sequence)) : null;
  const hasGps = anchorSeq !== null;
  return tripStops.map((stop) => {
    const passed = hasGps && stop.sequence < anchorSeq!;
    // Prognoza tylko z kotwicą GPS — bez niej pokazujemy sam rozkład
    // (stara wersja nigdy nie zmyślała postępu).
    const predicted =
      hasGps && !passed && vehicle.delayKnown
        ? stop.scheduledDeparture + Math.round(vehicle.delaySeconds * 1000)
        : null;
    return {
      ...stop,
      passed,
      progressUnknown: !hasGps,
      predictedDeparture: predicted,
      predictionSource: predicted !== null ? ("model" as const) : undefined,
    };
  });
}

/** Czy autobus stoi na przystanku początkowym i czeka na odjazd. */
export function waitingForDeparture(
  stops: readonly VehicleTripStop[],
  options: TripProgressOptions & { nowMs?: number } = {},
): { waiting: boolean; atMs: number; label: string } {
  const first = stops[0];
  if (!first) return { waiting: false, atMs: 0, label: "" };
  const { delaySeconds = 0, isRealtime = false, nowMs = Date.now() } = options;
  const departureMs = first.scheduledDeparture + (isRealtime ? delaySeconds * 1000 : 0);
  const waiting = currentStopIndex(stops) === 0 && nowMs < departureMs;
  return {
    waiting,
    atMs: departureMs,
    label: waiting ? `Czeka na odjazd o ${formatClock(departureMs)}` : "",
  };
}

/** Compact direction without seconds; exactly30 seconds counts as punctual. */
export function describeForecastDelta(seconds: number | null): string {
  if (seconds === null || Math.abs(seconds) <= 30) return "punktualnie";
  const minutes = Math.ceil((Math.abs(seconds) - 30) / 60);
  return seconds > 0 ? `${minutes} min opóźnienia` : `${minutes} min wcześniej`;
}

/** „planowo”, „+0:30”, „-2:10” — minus = za rozkładem. */
export function describeStopDelta(deltaSeconds: number | null): string {
  if (deltaSeconds === null || Math.abs(deltaSeconds) < 30) return "planowo";
  return formatDelay(deltaSeconds);
}

/** Krótki opis pojazdu do nagłówka karty: „Pojazd #1”. */
export function vehicleChipLabel(vehicleId: string | null | undefined): string {
  const number = formatVehicleNumber(vehicleId);
  return number ? `Pojazd ${number}` : "Pojazd";
}

/** Kolory punktualności z legendą — łącznie ze stanem „czeka na odjazd”. */
export const TRIP_LEGEND: Array<{ label: string; style: DelayStyle }> = [
  { label: DELAY_STYLES["early-small"].label, style: DELAY_STYLES["early-small"] },
  { label: DELAY_STYLES.late.label, style: DELAY_STYLES.late },
  { label: DELAY_STYLES["late-high"].label, style: DELAY_STYLES["late-high"] },
  { label: DELAY_STYLES["early-big"].label, style: DELAY_STYLES["early-big"] },
  { label: WAITING_STYLE.label, style: WAITING_STYLE },
];
