/** Filtry historii: daty włącznie, godziny od włącznie do z wyłączeniem końca. */
export interface HistoryRange {
  fromDate: string;
  toDate: string;
  fromHour: number;
  toHour: number;
}

export const HISTORY_HOUR_PRESETS = {
  all: { label: "Cały dzień", fromHour: 0, toHour: 24 },
  morning: { label: "Szczyt poranny (06:00–09:00)", fromHour: 6, toHour: 9 },
  daytime: { label: "Dzień (09:00–15:00)", fromHour: 9, toHour: 15 },
  afternoon: { label: "Szczyt popołudniowy (15:00–18:00)", fromHour: 15, toHour: 18 },
  evening: { label: "Wieczór (18:00–24:00)", fromHour: 18, toHour: 24 },
} as const;

export function validHistoryRange(range: HistoryRange, minDate: string, maxDate: string): boolean {
  const validDate = (value: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T12:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
  };
  return (
    validDate(range.fromDate) &&
    validDate(range.toDate) &&
    range.fromDate >= minDate &&
    range.toDate <= maxDate &&
    range.fromDate <= range.toDate &&
    Number.isInteger(range.fromHour) &&
    range.fromHour >= 0 &&
    range.fromHour < 24 &&
    Number.isInteger(range.toHour) &&
    range.toHour > 0 &&
    range.toHour <= 24 &&
    range.fromHour !== range.toHour
  );
}

export function matchesHistoryRange(
  item: { dateId: string; hour: number },
  range: HistoryRange,
): boolean {
  if (
    item.dateId < range.fromDate ||
    item.dateId > range.toDate ||
    !Number.isInteger(item.hour) ||
    item.hour < 0 ||
    item.hour > 23
  )
    return false;
  return range.fromHour < range.toHour
    ? item.hour >= range.fromHour && item.hour < range.toHour
    : item.hour >= range.fromHour || item.hour < range.toHour;
}
