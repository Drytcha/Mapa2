/**
 * Shared Europe/Warsaw clock formatting and safe browser localStorage helpers.
 * Uses cached Intl.DateTimeFormat instances instead of allocating DateTime objects
 * inside hot timetable / UI loops.
 */

export const WARSAW_ZONE = "Europe/Warsaw";

const warsawClockFormatter = new Intl.DateTimeFormat("pl-PL", {
  timeZone: WARSAW_ZONE,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

const warsawDayLabelFormatter = new Intl.DateTimeFormat("pl-PL", {
  timeZone: WARSAW_ZONE,
  weekday: "short",
  day: "2-digit",
  month: "2-digit",
});

/** Formats epoch milliseconds as `HH:mm` in `Europe/Warsaw`, or `"—"` if invalid. */
export function formatWarsawClock(ms: number | null | undefined): string {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) return "—";
  return warsawClockFormatter.format(ms);
}

/** Formats epoch milliseconds as Polish short weekday + `dd.MM` in `Europe/Warsaw`. */
export function formatWarsawShortDate(ms: number): string {
  return warsawDayLabelFormatter.format(ms);
}

const warsawMonthDayKeyFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: WARSAW_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const WARSAW_LOCAL_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Kalendarzowy dzień w `Europe/Warsaw` jako `YYYY-MM-DD` (np. `2026-11-27`).
 * Używane do grupowania zapisów „jeden dzień = jedna oś czasu” bez zależności
 * od strefy czasowej urządzenia.
 */
export function warsawDayKey(ms: number): string {
  if (!Number.isFinite(ms)) return "";
  return warsawMonthDayKeyFormatter.format(ms);
}

/** `YYYY-MM-DD` + minuty od północy (mogą wyjść poza 0–1439) → znacznik czasu. */
export function warsawMinutesToMs(dayKey: string, minutes: number): number {
  const match = WARSAW_LOCAL_DATE.exec(dayKey);
  if (!match) return Number.NaN;
  const midnight = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  // Przesunięcie strefy liczymy dla konkretnej chwili, więc zmiana czasu (CET/CEST)
  // nie przesuwa wyliczonych godzin o godzinę.
  const probe = midnight + minutes * 60_000;
  // Dwie iteracje: pierwsza poprawka trafia w strefę letnią/zimową, druga
  // wyrównuje przypadek zmiany czasu tuż przy północy.
  const first = warsawOffsetMs(probe);
  return probe - warsawOffsetMs(probe - first);
}

const warsawPartsFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: WARSAW_ZONE,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

function warsawOffsetMs(ms: number): number {
  const parts = warsawPartsFormatter.formatToParts(new Date(ms));
  const pick = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  const localAsUtc = Date.UTC(
    pick("year"),
    pick("month") - 1,
    pick("day"),
    pick("hour"),
    pick("minute"),
    pick("second"),
  );
  return localAsUtc - Math.floor(ms / 1000) * 1000;
}

/** Formats integer minutes from midnight (including >= 1440 after-midnight GTFS times) as `HH:mm`. */
export function minutesToClock(totalMinutes: number): string {
  const wrapped = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const hh = String(Math.floor(wrapped / 60)).padStart(2, "0");
  const mm = String(wrapped % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

export function readStorageText(key: string): string | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeStorageText(key: string, value: string): boolean {
  try {
    if (typeof localStorage === "undefined") return false;
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function readStorageJson<T = unknown>(key: string): T | null {
  const raw = readStorageText(key);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function writeStorageJson(key: string, value: unknown): boolean {
  try {
    return writeStorageText(key, JSON.stringify(value));
  } catch {
    return false;
  }
}
