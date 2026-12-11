// Harmonogram przejazdu (5.7): tryb teraz/przyjazd/odjazd, sygnały, szczyt, bufor.
// Czysta funkcja — bez sieci; testowalna w node.
import type { JourneyTiming, ScheduleSettings } from "../types";
import { gtfsTimeToMs } from "../core/time";

export interface JourneyBase {
  /** Czas przejazdu bez korków i sygnałów [s]. */
  baseSeconds: number;
  /** Liczba sygnalizacji na trasie. */
  signalCount: number;
}

const SLOT_MS = 5 * 60 * 1000; // odstęp 5 min — zaokrąglenie odjazdu wg „earlier/later"

/** Data+godzina w Europe/Warsaw (HH:MM, minutowa precyzja) -> ms. */
export function localDateTimeMs(date: string, time: string): number {
  const [hStr, mStr] = time.split(":");
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return Date.now();
  return gtfsTimeToMs(date, h * 3600 + m * 60);
}

function roundDeparture(ms: number, occurrence: ScheduleSettings["occurrence"]): number {
  if (occurrence === "earlier") return Math.floor(ms / SLOT_MS) * SLOT_MS;
  if (occurrence === "later") return Math.ceil(ms / SLOT_MS) * SLOT_MS;
  return Math.floor(ms / 60000) * 60000;
}

/**
 * Wylicza JourneyTiming:
 * - sygnały: +secondsPerSignal × liczba sygnałów (gdy trafficLightsEnabled)
 * - korekta szczytowa: baseSeconds × peakDelayPercent% (gdy trafficEnabled)
 * - bufor: bufferMinutes doliczony do przyjazdu
 * - occurrence (earlier/later): zaokrąglenie odjazdu do pełnych 5 min w dół/w górę
 */
export function calculateJourney(
  settings: ScheduleSettings,
  base: JourneyBase,
  nowMs: number = Date.now(),
): JourneyTiming {
  const signalSeconds = settings.trafficLightsEnabled
    ? Math.max(0, base.signalCount) * Math.max(0, settings.secondsPerSignal)
    : 0;
  const peakDelaySeconds =
    settings.trafficEnabled && settings.peakDelayPercent > 0
      ? Math.round((Math.max(0, base.baseSeconds) * settings.peakDelayPercent) / 100)
      : 0;
  const travelSeconds = Math.max(0, base.baseSeconds) + peakDelaySeconds + signalSeconds;
  const bufferSeconds = Math.max(0, settings.bufferMinutes) * 60;
  const totalS = travelSeconds + bufferSeconds;

  let departure: number;
  let arrival: number;
  let targetArrival: number | undefined;

  if (settings.mode === "now") {
    departure = nowMs;
    arrival = departure + totalS * 1000;
  } else if (settings.mode === "departure") {
    departure = roundDeparture(localDateTimeMs(settings.date, settings.time), settings.occurrence);
    arrival = departure + totalS * 1000;
  } else {
    targetArrival = localDateTimeMs(settings.date, settings.time);
    departure = roundDeparture(targetArrival - totalS * 1000, settings.occurrence);
    arrival = departure + totalS * 1000;
    // Nie odjeżdżamy w przeszłość — przyjazd przesuwa się za target.
    if (departure < nowMs) {
      departure = nowMs;
      arrival = departure + totalS * 1000;
    }
  }

  return {
    mode: settings.mode,
    zone: "Europe/Warsaw",
    departure,
    arrival,
    targetArrival,
    baseSeconds: Math.max(0, base.baseSeconds),
    signalCount: Math.max(0, base.signalCount),
    signalSeconds,
    travelSeconds,
    delaySeconds: peakDelaySeconds,
    bufferSeconds,
    trafficEnabled: settings.trafficEnabled,
    liveTrafficEnabled: settings.liveTrafficEnabled,
    trafficLightsEnabled: settings.trafficLightsEnabled,
    peakDelayPercent: settings.peakDelayPercent,
  };
}

/** Domyślne ustawienia planera (bezpieczne starty dla UI). */
export function defaultScheduleSettings(nowMs: number = Date.now()): ScheduleSettings {
  const d = new Date(nowMs);
  const date = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Warsaw",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
  const time = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Warsaw",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
  return {
    mode: "now",
    date,
    time,
    trafficEnabled: true,
    peakDelayPercent: 20,
    liveTrafficEnabled: false,
    trafficLightsEnabled: true,
    secondsPerSignal: 90,
    bufferMinutes: 5,
    occurrence: "earlier",
  };
}
