// Czas: Europe/Warsaw, formaty pl-PL. W gorących pętlach cache'owany Intl.
const TZ = "Europe/Warsaw";
const fmtTime = new Intl.DateTimeFormat("pl-PL", {
  timeZone: TZ,
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});
const fmtDate = new Intl.DateTimeFormat("pl-PL", {
  timeZone: TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const fmtDateTime = new Intl.DateTimeFormat("pl-PL", {
  timeZone: TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

export function formatClock(ms: number): string {
  return fmtTime.format(new Date(ms));
}
export function formatDate(ms: number): string {
  return fmtDate.format(new Date(ms));
}
export function formatDateTime(ms: number): string {
  return fmtDateTime.format(new Date(ms));
}

/** Data kalendarzowa w Europe/Warsaw jako YYYY-MM-DD (klucz historii). */
export function warsawDateId(ms: number): string {
  const parts = new Intl.DateTimeFormat("sv-SE", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(ms));
  return parts; // sv-SE daje YYYY-MM-DD
}
export function warsawHour(ms: number): number {
  const h = new Intl.DateTimeFormat("pl-PL", {
    timeZone: TZ,
    hour: "2-digit",
    hour12: false,
  }).format(new Date(ms));
  return Number(h) % 24;
}
/** Dzień rozkładowy: przed 03:00 — dzień poprzedni (kursy nocne 25:xx). */
export function serviceDateId(ms: number): string {
  const d = new Date(ms);
  const hour = warsawHour(ms);
  const base = hour < 3 ? ms - 24 * 3600 * 1000 : ms;
  void d;
  return warsawDateId(base);
}
export function parseGtfsTime(s: string): number {
  const m = /^(\d+):(\d{2}):(\d{2})$/.exec(s.trim());
  if (!m) return 0;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}
export function gtfsTimeToMs(serviceDate: string, gtfsSeconds: number): number {
  const [y, mo, d] = serviceDate.split("-").map(Number);
  // Przybliżenie: południe UTC -> korekta strefy przez Intl offset (per-chwila, DST-safe).
  const noonUtc = Date.UTC(y, mo - 1, d, 12, 0, 0);
  const offsetMin = warsawOffsetMinutes(noonUtc);
  return Date.UTC(y, mo - 1, d, 0, 0, 0) - offsetMin * 60000 + gtfsSeconds * 1000;
}
export function warsawOffsetMinutes(ms: number): number {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  const parts = Object.fromEntries(dtf.formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour) % 24,
    Number(parts.minute),
    Number(parts.second),
  );
  return Math.round((asUtc - ms) / 60000);
}
export function formatDelay(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return "brak danych";
  if (seconds === 0) return "0:00";
  const sign = seconds > 0 ? "-" : "+";
  const abs = Math.abs(Math.round(seconds));
  return `${sign}${Math.floor(abs / 60)}:${String(abs % 60).padStart(2, "0")}`;
}
export function delayTone(
  seconds: number | null | undefined,
): "late-high" | "late" | "early-small" | "early-big" | "unknown" {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return "unknown";
  if (seconds > 180) return "late-high";
  if (seconds >= 1) return "late";
  if (seconds >= -60) return "early-small";
  return "early-big";
}
export function delayColor(seconds: number | null | undefined): string {
  switch (delayTone(seconds)) {
    case "late-high":
      return "#dc2626";
    case "late":
      return "#fca5a5";
    case "early-small":
      return "#86efac";
    case "early-big":
      return "#15803d";
    default:
      return "#94a3b8";
  }
}
