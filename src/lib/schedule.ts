import {
  formatWarsawClock,
  formatWarsawClockSeconds,
  formatWarsawDateTime,
  formatWarsawIso,
  formatWarsawWeekdayDate,
  parseWarsawDateId,
  warsawHourMinuteWeekday,
  warsawLocalCandidates,
  warsawWeekday,
} from "./core/time";
import type { JourneyTiming, ProfileMetrics, ScheduleSettings } from "./types";

import { SCHEDULE_ZONE } from "./scheduleSettings";

// Ustawienia startowe mieszkają w `scheduleSettings.ts` (lekki moduł entry);
// tu zostają dla zgodności importów paneli leniwych.
export { SCHEDULE_STORAGE_KEY, SCHEDULE_ZONE } from "./scheduleSettings";
export { defaultSchedule, restoreSchedule, scheduleSummaryLines } from "./scheduleSettings";
const QUARTER_MS = 15 * 60 * 1000;
const MAX_BASE_SECONDS = 31 * 24 * 3600;

const WEEKDAY_PRESSURE = [
  0, 0, 0, 0, 0, 0, 0.25, 0.8, 1, 0.6, 0.3, 0.25, 0.3, 0.35, 0.45, 0.85, 1, 0.9, 0.6, 0.3, 0.15,
  0.05, 0, 0, 0,
];
const WEEKEND_PRESSURE = [
  0, 0, 0, 0, 0, 0, 0, 0, 0.1, 0.2, 0.25, 0.35, 0.4, 0.35, 0.3, 0.3, 0.3, 0.25, 0.2, 0.1, 0.05, 0,
  0, 0, 0,
];

export interface ParsedScheduleTime {
  timestamp?: number;
  error?: string;
  ambiguous: boolean;
}

export interface ScheduleEvaluation extends ParsedScheduleTime {
  timing?: JourneyTiming;
}

export interface ScheduleContext {
  signalCount?: number;
  liveDelayPercent?: number;
}

// `defaultSchedule`, `restoreSchedule` i `scheduleSummaryLines` są teraz
// w `scheduleSettings.ts` (re-eksportowane na górze pliku).

export function parseScheduleTime(
  settings: ScheduleSettings,
  now = Date.now(),
): ParsedScheduleTime {
  if (settings.mode === "now") {
    return { timestamp: Math.floor(now / 1000) * 1000, ambiguous: false };
  }
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(settings.date) ||
    !/^([01]\d|2[0-3]):[0-5]\d$/.test(settings.time)
  ) {
    return { error: "Podaj pełną datę i godzinę przejazdu.", ambiguous: false };
  }
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(settings.date);
  const timeMatch = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(settings.time);
  const year = dateMatch ? Number(dateMatch[1]) : Number.NaN;
  // Daty nieistniejące (np. 30 lutego) i lata spoza zakresu mają ten sam
  // komunikat co dawne `!parsed.isValid` z Luxona; godzina w dziurze DST
  // (data prawdziwa, kandydatów brak) — osobny komunikat poniżej.
  if (
    !dateMatch ||
    !timeMatch ||
    !Number.isFinite(parseWarsawDateId(settings.date.replace(/-/g, ""))) ||
    year < 2000 ||
    year > 2100
  ) {
    return { error: "Podaj poprawną datę z zakresu 2000-2100.", ambiguous: false };
  }
  const possible = warsawLocalCandidates(
    year,
    Number(dateMatch[2]),
    Number(dateMatch[3]),
    Number(timeMatch[1]),
    Number(timeMatch[2]),
  );
  if (!possible.length) {
    return {
      error: "Ta godzina nie istnieje w Polsce z powodu zmiany czasu. Wybierz inną godzinę.",
      ambiguous: false,
    };
  }
  const choice = settings.occurrence === "later" ? possible[possible.length - 1] : possible[0];
  return { timestamp: choice, ambiguous: possible.length > 1 };
}

function pressureAt(timestamp: number): number {
  const { hour, minute, weekday } = warsawHourMinuteWeekday(timestamp);
  const profile = weekday >= 6 ? WEEKEND_PRESSURE : WEEKDAY_PRESSURE;
  const ratio = minute / 60;
  return profile[hour] * (1 - ratio) + profile[hour + 1] * ratio;
}

export function trafficFactorAt(timestamp: number, peakDelayPercent: number): number {
  const bin = Math.floor(timestamp / QUARTER_MS) * QUARTER_MS;
  return 1 + (pressureAt(bin) * peakDelayPercent) / 100;
}

export function trafficDayProfile(date: string) {
  const dayStart = parseWarsawDateId(date.replace(/-/g, ""));
  const weekend = Number.isFinite(dayStart) && warsawWeekday(dayStart) >= 6;
  return { weekend, hours: (weekend ? WEEKEND_PRESSURE : WEEKDAY_PRESSURE).slice(0, 24) };
}

function shiftTravel(
  baseWithSignalsSeconds: number,
  anchor: number,
  direction: 1 | -1,
  settings: { trafficEnabled: boolean; peakDelayPercent: number },
): number {
  if (!settings.trafficEnabled || settings.peakDelayPercent <= 0 || baseWithSignalsSeconds <= 0) {
    return anchor + direction * baseWithSignalsSeconds * 1000;
  }
  let remaining = baseWithSignalsSeconds;
  let cursor = anchor;
  let iterations = 0;
  while (remaining > 1e-8) {
    if (++iterations > 6200) throw new Error("Trasa przekracza zakres planowania czasu.");
    const sample = direction === 1 ? cursor : cursor - 1;
    const bin = Math.floor(sample / QUARTER_MS) * QUARTER_MS;
    const boundary = direction === 1 ? bin + QUARTER_MS : bin;
    const factor = trafficFactorAt(sample, settings.peakDelayPercent);
    const availableSeconds = Math.abs(boundary - cursor) / 1000;
    const work = availableSeconds / factor;
    if (remaining <= work + 1e-8) {
      cursor += direction * remaining * factor * 1000;
      break;
    }
    remaining -= work;
    cursor = boundary;
  }
  return direction === 1
    ? Math.ceil((cursor - 0.001) / 1000) * 1000
    : Math.floor((cursor + 0.001) / 1000) * 1000;
}

export function calculateJourney(
  baseDuration: number,
  settings: ScheduleSettings,
  now = Date.now(),
  context: ScheduleContext = {},
): ScheduleEvaluation {
  const parsed = parseScheduleTime(settings, now);
  if (parsed.error || parsed.timestamp === undefined) return parsed;
  if (!Number.isFinite(baseDuration) || baseDuration < 0 || baseDuration > MAX_BASE_SECONDS) {
    return {
      ...parsed,
      error: "Planowanie obsługuje do 31 dni bazowego czasu jazdy. Sprawdź trasę i prędkość.",
    };
  }
  if (
    !Number.isFinite(settings.peakDelayPercent) ||
    settings.peakDelayPercent < 0 ||
    settings.peakDelayPercent > 100
  ) {
    return { ...parsed, error: "Wydłużenie w szczycie musi wynosić od 0 do 100%." };
  }
  if (
    settings.mode === "arrival" &&
    (!Number.isFinite(settings.bufferMinutes) ||
      settings.bufferMinutes < 0 ||
      settings.bufferMinutes > 120)
  ) {
    return { ...parsed, error: "Zapas czasu musi wynosić od 0 do 120 minut." };
  }

  const baseSeconds = Math.round(baseDuration);
  const signalCount = Math.max(0, Math.round(context.signalCount ?? 0));
  const signalSeconds =
    settings.trafficLightsEnabled && baseSeconds > 0
      ? Math.round(signalCount * Math.max(0, settings.secondsPerSignal))
      : 0;

  const effectivePeakPercent = settings.trafficEnabled
    ? settings.liveTrafficEnabled && typeof context.liveDelayPercent === "number"
      ? Math.min(
          100,
          Math.round(
            Math.max(
              settings.peakDelayPercent * 0.75 + context.liveDelayPercent * 0.4,
              context.liveDelayPercent,
            ),
          ),
        )
      : settings.peakDelayPercent
    : settings.liveTrafficEnabled && typeof context.liveDelayPercent === "number"
      ? context.liveDelayPercent
      : 0;

  const trafficActive =
    settings.trafficEnabled || (settings.liveTrafficEnabled && effectivePeakPercent > 0);
  const bufferSeconds = settings.mode === "arrival" ? Math.round(settings.bufferMinutes * 60) : 0;

  try {
    const coreDuration = baseSeconds + signalSeconds;
    const departure =
      settings.mode === "arrival"
        ? shiftTravel(coreDuration, parsed.timestamp - bufferSeconds * 1000, -1, {
            trafficEnabled: trafficActive,
            peakDelayPercent: effectivePeakPercent,
          })
        : parsed.timestamp;
    const arrival = shiftTravel(coreDuration, departure, 1, {
      trafficEnabled: trafficActive,
      peakDelayPercent: effectivePeakPercent,
    });
    const travelSeconds = Math.round((arrival - departure) / 1000);
    const delaySeconds = Math.max(0, travelSeconds - baseSeconds - signalSeconds);
    return {
      ...parsed,
      timing: {
        mode: settings.mode,
        zone: SCHEDULE_ZONE,
        departure,
        arrival,
        targetArrival: settings.mode === "arrival" ? parsed.timestamp : undefined,
        baseSeconds,
        signalCount,
        signalSeconds,
        travelSeconds,
        delaySeconds,
        bufferSeconds,
        trafficEnabled: trafficActive,
        liveTrafficEnabled: settings.liveTrafficEnabled,
        trafficLightsEnabled: settings.trafficLightsEnabled,
        peakDelayPercent: effectivePeakPercent,
      },
    };
  } catch (error) {
    return {
      ...parsed,
      error: error instanceof Error ? error.message : "Nie udało się wyliczyć godzin.",
    };
  }
}

export function withJourney(
  metric: ProfileMetrics,
  evaluation: ScheduleEvaluation,
): ProfileMetrics {
  return {
    ...metric,
    duration: evaluation.timing?.travelSeconds ?? metric.duration,
    journey: evaluation.timing,
  };
}

export function elapsedAtProgress(timing: JourneyTiming, progress: number): number {
  const fraction = Math.min(1, Math.max(0, progress));
  if (fraction === 0) return 0;
  if (fraction === 1) return timing.travelSeconds;
  const baseWithSignals = Math.round((timing.baseSeconds + timing.signalSeconds) * fraction);
  const reached = shiftTravel(baseWithSignals, timing.departure, 1, timing);
  return Math.min(
    timing.travelSeconds,
    Math.max(0, Math.round((reached - timing.departure) / 1000)),
  );
}

export function journeyClock(timestamp: number, seconds = true): string {
  return seconds ? formatWarsawClockSeconds(timestamp) : formatWarsawClock(timestamp);
}

export function journeyDate(timestamp: number): string {
  return formatWarsawWeekdayDate(timestamp);
}

export function journeyDateTime(timestamp: number): string {
  return formatWarsawDateTime(timestamp);
}

export function journeyIso(timestamp: number): string {
  return formatWarsawIso(timestamp);
}

// `scheduleSummaryLines` jest teraz w `scheduleSettings.ts`.
