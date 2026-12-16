import { HISTORY_HOUR_PRESETS, validHistoryRange } from "./historyRange";
import {
  formatLocalDateId,
  shiftDateIdDays,
  MAX_HISTORY_DAYS,
  HISTORY_DAY_PRESETS,
  type HistoryDayPreset,
} from "./analyticsHistoryStore";

const KEY = "mapa2.analytics.preferences.v1";
type Preset = keyof typeof HISTORY_HOUR_PRESETS | "custom";
export interface AnalyticsPreferences {
  tab: "live" | "history";
  daysRange: HistoryDayPreset | null;
  fromDate: string;
  toDate: string;
  fromHour: number;
  toHour: number;
  hourPreset: Preset;
  selectedLine: string;
  selectedHistoryVehicle: string;
  selectedHour: number | null;
}

export function readAnalyticsPreferences(
  storage: Pick<Storage, "getItem"> | null,
  now = Date.now(),
): AnalyticsPreferences | null {
  try {
    const raw: unknown = JSON.parse(storage?.getItem(KEY) ?? "null");
    if (!raw || typeof raw !== "object") return null;
    const value = raw as AnalyticsPreferences;
    const today = formatLocalDateId(now);
    if (value.tab !== "live" && value.tab !== "history") return null;
    if (
      value.daysRange !== null &&
      !(HISTORY_DAY_PRESETS as readonly number[]).includes(value.daysRange)
    )
      return null;
    const fromDate = value.daysRange ? shiftDateIdDays(today, 1 - value.daysRange) : value.fromDate;
    const toDate = value.daysRange ? today : value.toDate;
    if (
      !validHistoryRange(
        { fromDate, toDate, fromHour: value.fromHour, toHour: value.toHour },
        shiftDateIdDays(today, 1 - MAX_HISTORY_DAYS),
        today,
      )
    )
      return null;
    if (
      value.hourPreset !== "custom" &&
      !Object.prototype.hasOwnProperty.call(HISTORY_HOUR_PRESETS, value.hourPreset)
    )
      return null;
    if (
      typeof value.selectedLine !== "string" ||
      value.selectedLine.length > 80 ||
      typeof value.selectedHistoryVehicle !== "string" ||
      value.selectedHistoryVehicle.length > 80
    )
      return null;
    if (
      value.selectedHour !== null &&
      (!Number.isInteger(value.selectedHour) || value.selectedHour < 0 || value.selectedHour > 23)
    )
      return null;
    return { ...value, fromDate, toDate };
  } catch {
    return null;
  }
}

export function saveAnalyticsPreferences(
  storage: Pick<Storage, "setItem"> | null,
  preferences: AnalyticsPreferences,
): void {
  try {
    storage?.setItem(KEY, JSON.stringify(preferences));
  } catch {
    /* storage may be unavailable */
  }
}

export function analyticsStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}
