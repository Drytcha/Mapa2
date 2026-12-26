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

/* -------------------------------------------------------------------------- */
/*  Pomocniki dnia rozkładowego (zamienniki wąskiego API Luxona)              */
/*                                                                            */
/*  Moduły grafa wejściowego i Workera używały Luxona wyłącznie do:           */
/*  formatowania `yyyyMMdd`/`HH:mm` w Europe/Warsaw, początku dnia,           */
/*  przesunięcia o dni oraz parsowania daty `yyyyMMdd`. Wszystko to da się    */
/*  policzyć na cache'owanych formaterach Intl powyżej — bez paczki           */
/*  `luxon` w initial loadzie ani w `gtfsWorker`. Daty z GTFS (roki ~2026)    */
/*  mieszczą się w zakresie Intl; `NaN` zwracamy dla niepoprawnych danych     */
/*  wejściowych tam, gdzie Luxon zwracał `isValid === false`.                */
/* -------------------------------------------------------------------------- */

const pad2 = (value: number): string => String(value).padStart(2, "0");

/** Dzień kalendarzowy w Warszawie jako `YYYYMMDD` (np. `20261127`). */
export function formatWarsawDateId(ms: number): string {
  if (!Number.isFinite(ms)) return "";
  return warsawDayKey(ms).replace(/-/g, "");
}

/**
 * Parsuje `YYYYMMDD` na znacznik początku doby w Warszawie.
 * Zwraca `NaN` dla nieistniejących dat (np. 30 lutego) — odpowiednik
 * `DateTime.fromFormat(...).isValid === false` w Luxonie.
 */
export function parseWarsawDateId(dateId: string): number {
  const match = /^(\d{4})(\d{2})(\d{2})$/.exec(dateId);
  if (!match) return Number.NaN;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return Number.NaN;
  const utc = new Date(Date.UTC(year, month - 1, day));
  if (
    utc.getUTCFullYear() !== year ||
    utc.getUTCMonth() !== month - 1 ||
    utc.getUTCDate() !== day
  ) {
    return Number.NaN;
  }
  return warsawMinutesToMs(`${match[1]}-${match[2]}-${match[3]}`, 0);
}

/** Początek doby w Warszawie zawierającej `ms` (odpowiednik `startOf("day")`). */
export function warsawDayStartMs(ms: number): number {
  if (!Number.isFinite(ms)) return Number.NaN;
  return warsawMinutesToMs(warsawDayKey(ms), 0);
}

/**
 * Przesuwa początek doby o `days` dni kalendarzowych w Warszawie.
 * Zwykłe `+ n*86_400_000` byłoby błędne przy zmianach czasu (doba 23/25 h).
 */
export function shiftWarsawDayStart(dayStartMs: number, days: number): number {
  if (!Number.isFinite(dayStartMs)) return Number.NaN;
  return warsawMinutesToMs(warsawDayKey(dayStartMs), days * 1440);
}

const warsawWeekdayFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: WARSAW_ZONE,
  weekday: "short",
});

const WEEKDAY_BY_SHORT: Record<string, number> = {
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
  Sun: 7,
};

/** Dzień tygodnia w Warszawie w konwencji Luxona: poniedziałek = 1 … niedziela = 7. */
export function warsawWeekday(ms: number): number {
  if (!Number.isFinite(ms)) return Number.NaN;
  return WEEKDAY_BY_SHORT[warsawWeekdayFormatter.format(ms)] ?? Number.NaN;
}

/** Godzina, minuta i dzień tygodnia (1–7) w Warszawie — do profili godzinowych. */
export function warsawHourMinuteWeekday(ms: number): {
  hour: number;
  minute: number;
  weekday: number;
} {
  const parts = warsawPartsFormatter.formatToParts(new Date(ms));
  const pick = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  return { hour: pick("hour"), minute: pick("minute"), weekday: warsawWeekday(ms) };
}

/** Przesunięcie strefy Warszawy jako `+01:00` / `+02:00` (odpowiednik Luxona `ZZ`). */
export function formatWarsawOffset(ms: number): string {
  if (!Number.isFinite(ms)) return "+01:00";
  const offset = warsawOffsetMs(ms);
  const sign = offset < 0 ? "-" : "+";
  const abs = Math.abs(offset);
  return `${sign}${pad2(Math.floor(abs / 3_600_000))}:${pad2(Math.floor((abs % 3_600_000) / 60_000))}`;
}

function warsawYmdParts(ms: number): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
} {
  const parts = warsawPartsFormatter.formatToParts(new Date(ms));
  const pick = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  return {
    year: pick("year"),
    month: pick("month"),
    day: pick("day"),
    hour: pick("hour"),
    minute: pick("minute"),
    second: pick("second"),
  };
}

const warsawMonthDayFormatter = new Intl.DateTimeFormat("pl-PL", {
  timeZone: WARSAW_ZONE,
  day: "numeric",
  month: "short",
});

const warsawWeekdayShortFormatter = new Intl.DateTimeFormat("pl-PL", {
  timeZone: WARSAW_ZONE,
  weekday: "short",
});

const warsawLongDateFormatter = new Intl.DateTimeFormat("pl-PL", {
  timeZone: WARSAW_ZONE,
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
});

const warsawWeekdayDateFormatter = new Intl.DateTimeFormat("pl-PL", {
  timeZone: WARSAW_ZONE,
  weekday: "short",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

/** `27 lis` — odpowiednik Luxona `d LLL` w locale `pl`. */
export function formatWarsawMonthDay(ms: number): string {
  if (!Number.isFinite(ms)) return "";
  return warsawMonthDayFormatter.format(ms).replace(/\.?$/, "");
}

/** `pt.` — odpowiednik Luxona `ccc` w locale `pl`. */
export function formatWarsawWeekdayShort(ms: number): string {
  if (!Number.isFinite(ms)) return "";
  return warsawWeekdayShortFormatter.format(ms);
}

/** `piątek, 27 listopada 2026` — odpowiednik Luxona `cccc, d LLLL yyyy` w locale `pl`. */
export function formatWarsawLongDate(ms: number): string {
  if (!Number.isFinite(ms)) return "";
  return warsawLongDateFormatter.format(ms);
}

/** `pt., 27.11.2026` — odpowiednik Luxona `ccc, dd.MM.yyyy` w locale `pl`. */
export function formatWarsawWeekdayDate(ms: number): string {
  if (!Number.isFinite(ms)) return "";
  return warsawWeekdayDateFormatter.format(ms);
}

const warsawStampFormatter = new Intl.DateTimeFormat("pl-PL", {
  timeZone: WARSAW_ZONE,
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** `27.11.2026 14:05` — odpowiednik Luxona `dd.MM.yyyy HH:mm` (bez przecinka z Intl). */
export function formatWarsawStamp(ms: number): string {
  if (!Number.isFinite(ms)) return "";
  return warsawStampFormatter.format(ms).replace(/, /, " ");
}

const warsawLongDayFormatter = new Intl.DateTimeFormat("pl-PL", {
  timeZone: WARSAW_ZONE,
  weekday: "long",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

/** `piątek, 27.11.2026` — odpowiednik Luxona `cccc, dd.MM.yyyy` w locale `pl`. */
export function formatWarsawLongDay(ms: number): string {
  if (!Number.isFinite(ms)) return "";
  return warsawLongDayFormatter.format(ms);
}

const warsawDayMonthFormatter = new Intl.DateTimeFormat("pl-PL", {
  timeZone: WARSAW_ZONE,
  day: "numeric",
  month: "long",
});

/** `27 listopada` — odpowiednik Luxona `d MMMM` w locale `pl`. */
export function formatWarsawDayMonth(ms: number): string {
  if (!Number.isFinite(ms)) return "";
  return warsawDayMonthFormatter.format(ms);
}

/** `27.11.2026 14:05:03 (UTC+01:00)` — odpowiednik Luxona `dd.MM.yyyy HH:mm:ss '(UTC'ZZ')'`. */
export function formatWarsawDateTime(ms: number): string {
  if (!Number.isFinite(ms)) return "";
  const p = warsawYmdParts(ms);
  return `${pad2(p.day)}.${pad2(p.month)}.${p.year} ${pad2(p.hour)}:${pad2(p.minute)}:${pad2(p.second)} (UTC${formatWarsawOffset(ms)})`;
}

/** ISO z przesunięciem Warszawy, bez milisekund: `2026-11-27T14:05:03+01:00`. */
export function formatWarsawIso(ms: number): string {
  if (!Number.isFinite(ms)) return "";
  const p = warsawYmdParts(ms);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}T${pad2(p.hour)}:${pad2(p.minute)}:${pad2(p.second)}${formatWarsawOffset(ms)}`;
}

/** `HH:mm:ss` w Warszawie (dokładność do sekundy, bez strefy). */
export function formatWarsawClockSeconds(ms: number): string {
  if (!Number.isFinite(ms)) return "";
  const p = warsawYmdParts(ms);
  return `${pad2(p.hour)}:${pad2(p.minute)}:${pad2(p.second)}`;
}

/**
 * Wszystkie znaczniki UTC odpowiadające lokalnemu czasowi Warszawy
 * `year-month-day hour:minute` (sekunda = 0), rosnąco.
 *
 * Pusta tablica = godzina nie istnieje (dziura przy zmianie czasu na letni).
 * Dwie wartości = godzina niejednoznaczna (powtórzona przy zmianie na zimowy);
 * wywołujący sam wybiera wcześniejszą/późniejszą — jak dawne
 * `getPossibleOffsets()` z Luxona. Próbkujemy przesunięcia wokół przybliżenia
 * UTC i weryfikujemy każdego kandydata przez parts, więc nie zakładamy
 * konkretnych reguł DST.
 */
export function warsawLocalCandidates(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
): number[] {
  if (
    !Number.isInteger(year) ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59
  ) {
    return [];
  }
  const utcGuess = Date.UTC(year, month - 1, day, hour, minute);
  const probe = new Date(utcGuess);
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return [];
  }
  const offsets = new Set([
    warsawOffsetMs(utcGuess - 12 * 3_600_000),
    warsawOffsetMs(utcGuess),
    warsawOffsetMs(utcGuess + 12 * 3_600_000),
  ]);
  const candidates: number[] = [];
  for (const offset of offsets) {
    const candidate = utcGuess - offset;
    const p = warsawYmdParts(candidate);
    if (
      p.year === year &&
      p.month === month &&
      p.day === day &&
      p.hour === hour &&
      p.minute === minute &&
      p.second === 0 &&
      !candidates.includes(candidate)
    ) {
      candidates.push(candidate);
    }
  }
  return candidates.sort((a, b) => a - b);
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
