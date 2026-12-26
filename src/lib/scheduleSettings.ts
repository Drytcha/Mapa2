/**
 * Ustawienia harmonogramu planera — lekka część modułu `schedule.ts`.
 *
 * Ten moduł jest celowo **poza** `schedule.ts`: `MapPlanerApp` i
 * `lastRoute` potrzebują na starcie tylko domyślnych ustawień, ich
 * przywracania z storage i linii podsumowania — bez całej maszynerii
 * liczenia czasu jazdy (presja godzinowa, przesunięcia DST). Dzięki temu
 * statyczny import w entry nie ciągnie `schedule.ts` do chunku startowego
 * (patrz reguła `cards-support` w `vite.config.ts`).
 */

import { formatWarsawClock, formatWarsawDateTime, warsawDayKey, WARSAW_ZONE } from "./core/time";
import type { JourneyTiming, ScheduleSettings } from "./types";

export const SCHEDULE_ZONE = WARSAW_ZONE;
export const SCHEDULE_STORAGE_KEY = "mapplaner.schedule.v2";

export function defaultSchedule(now = Date.now()): ScheduleSettings {
  const local = now + 3_600_000;
  return {
    mode: "now",
    date: warsawDayKey(local),
    time: formatWarsawClock(local),
    trafficEnabled: true,
    peakDelayPercent: 35,
    liveTrafficEnabled: true,
    trafficLightsEnabled: true,
    secondsPerSignal: 22,
    bufferMinutes: 0,
    occurrence: "earlier",
  };
}

export function restoreSchedule(value: unknown, now = Date.now()): ScheduleSettings {
  const defaults = defaultSchedule(now);
  if (!value || typeof value !== "object") return defaults;
  const stored = value as Partial<ScheduleSettings>;
  return {
    mode: stored.mode === "arrival" || stored.mode === "departure" ? stored.mode : "now",
    date: typeof stored.date === "string" ? stored.date : defaults.date,
    time: typeof stored.time === "string" ? stored.time : defaults.time,
    trafficEnabled:
      typeof stored.trafficEnabled === "boolean" ? stored.trafficEnabled : defaults.trafficEnabled,
    peakDelayPercent:
      typeof stored.peakDelayPercent === "number" && Number.isFinite(stored.peakDelayPercent)
        ? Math.min(100, Math.max(0, stored.peakDelayPercent))
        : defaults.peakDelayPercent,
    liveTrafficEnabled:
      typeof stored.liveTrafficEnabled === "boolean"
        ? stored.liveTrafficEnabled
        : defaults.liveTrafficEnabled,
    trafficLightsEnabled:
      typeof stored.trafficLightsEnabled === "boolean"
        ? stored.trafficLightsEnabled
        : defaults.trafficLightsEnabled,
    secondsPerSignal:
      typeof stored.secondsPerSignal === "number" && Number.isFinite(stored.secondsPerSignal)
        ? Math.min(90, Math.max(0, Math.round(stored.secondsPerSignal)))
        : defaults.secondsPerSignal,
    bufferMinutes:
      typeof stored.bufferMinutes === "number" && Number.isFinite(stored.bufferMinutes)
        ? Math.min(120, Math.max(0, stored.bufferMinutes))
        : 0,
    occurrence: stored.occurrence === "later" ? "later" : "earlier",
  };
}

export function scheduleSummaryLines(timing: JourneyTiming): string[] {
  return [
    `Wyjazd: ${formatWarsawDateTime(timing.departure)}`,
    `Przyjazd: ${formatWarsawDateTime(timing.arrival)}`,
    ...(timing.targetArrival !== undefined
      ? [
          `Termin na mecie: ${formatWarsawDateTime(timing.targetArrival)}; zapas: ${timing.bufferSeconds / 60} min`,
        ]
      : []),
    timing.trafficLightsEnabled
      ? `Sygnalizacja świetlna: ${timing.signalCount} skrzyżowań (+${timing.signalSeconds} s).`
      : "Sygnalizacja świetlna: nie uwzględniono.",
    timing.trafficEnabled
      ? `Korki (${timing.liveTrafficEnabled ? "GPS + profil szczytu" : "model godzinowy"}): +${timing.peakDelayPercent}% maks.; dodatkowy czas: ${timing.delaySeconds} s.`
      : "Korki: nie uwzględniono.",
    `Strefa: ${SCHEDULE_ZONE}.`,
  ];
}
