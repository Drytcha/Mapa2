/** Kolory wartości opóźnienia: liczby ujemne oznaczają jazdę przed czasem. */
export function delayTone(minutes: number | null): string {
  if (minutes == null || !Number.isFinite(minutes)) return "text-mute";
  if (minutes < 0) return "text-green-800 dark:text-green-400";
  if (minutes === 0) return "text-emerald-700 dark:text-emerald-300";
  if (minutes <= 3) return "text-amber-700 dark:text-amber-400";
  if (minutes <= 9) return "text-orange-700 dark:text-orange-400";
  return "text-red-700 dark:text-red-400";
}
