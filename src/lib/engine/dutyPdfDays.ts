export type TimetableDayKind = "weekday" | "saturday" | "sunday" | "tradingSunday";
export interface TimetableDayChoice {
  dateId: string;
  serviceIds: string[];
}
export type TimetableDayChoices = Record<TimetableDayKind, TimetableDayChoice[]>;

/** loadBrigades builds internal IDs as date + duty number (or unassigned).
 * When changing PDF date, retain the duty identity, not yesterday's block ID. */
export function timetableBlockForDate(
  item: { blockId: string; number: string; unassigned: boolean },
  viewDate: string,
  pdfDate: string,
): string {
  return pdfDate === viewDate
    ? item.blockId
    : `${pdfDate}_${item.unassigned ? "unassigned" : item.number}`;
}

/** List actual calendar dates, never combine services from different dates.
 * R&G's RS/SO/NS/NH identify the service pattern, including holiday exceptions
 * and trading Sundays (NH), which run different trips on several lines.
 * For other feeds without such codes, use the actual calendar weekday. */
export function timetableDayChoices(
  dates: Map<number, Set<string>>,
  from: number,
  to: number,
): TimetableDayChoices {
  const result: TimetableDayChoices = { weekday: [], saturday: [], sunday: [], tradingSunday: [] };
  for (const [date, services] of dates) {
    if (!services.size || (from > 0 && date < from) || (to > 0 && date > to)) continue;
    const dateId = String(date);
    const dayMs = utcDateIdToMs(dateId);
    if (!Number.isFinite(dayMs) || msToUtcDateId(dayMs) !== dateId) continue;
    const kinds = new Set<TimetableDayKind>();
    for (const service of services) {
      if (/_RS$/i.test(service)) kinds.add("weekday");
      else if (/_SO$/i.test(service)) kinds.add("saturday");
      else if (/_NH$/i.test(service)) kinds.add("tradingSunday");
      else if (/_NS$/i.test(service)) kinds.add("sunday");
    }
    if (!kinds.size) {
      const dow = new Date(dayMs).getUTCDay();
      kinds.add(dow === 6 ? "saturday" : dow === 0 ? "sunday" : "weekday");
    }
    const choice = { dateId, serviceIds: [...services].sort() };
    for (const kind of kinds) result[kind].push(choice);
  }
  for (const choices of Object.values(result))
    choices.sort((a, b) => a.dateId.localeCompare(b.dateId));
  return result;
}

function utcDateIdToMs(dateId: string): number {
  if (!/^\d{8}$/.test(dateId)) return Number.NaN;
  const y = Number(dateId.slice(0, 4));
  const m = Number(dateId.slice(4, 6));
  const d = Number(dateId.slice(6, 8));
  const ms = Date.UTC(y, m - 1, d);
  const check = new Date(ms);
  return check.getUTCFullYear() === y && check.getUTCMonth() === m - 1 && check.getUTCDate() === d
    ? ms
    : Number.NaN;
}

function msToUtcDateId(ms: number): string {
  const d = new Date(ms);
  const pad = (v: number) => String(v).padStart(2, "0");
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`;
}

/** Prefer the closest actual date, resolving equal distances towards the future. */
export function closestTimetableDate(choices: TimetableDayChoice[], selectedDate: string): string {
  const selectedMs = utcDateIdToMs(selectedDate);
  if (!Number.isFinite(selectedMs)) return choices[0]?.dateId ?? "";
  return (
    [...choices].sort((a, b) => {
      const aMs = utcDateIdToMs(a.dateId);
      const bMs = utcDateIdToMs(b.dateId);
      return Math.abs(aMs - selectedMs) - Math.abs(bMs - selectedMs) || bMs - aMs;
    })[0]?.dateId ?? ""
  );
}
