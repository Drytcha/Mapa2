/** Zero without a direction or upcoming stops can be a source placeholder, not evidence of punctuality. */
export function hasUsableDelay(sample: {
  delay?: unknown;
  headsign?: string | null;
  upcomingStops?: readonly { scheduledDeparture?: number; scheduledArrival?: number }[] | null;
  timestamp?: number;
}): boolean {
  if (
    typeof sample.delay !== "number" ||
    !Number.isFinite(sample.delay) ||
    Math.abs(sample.delay) > 10_800_000
  )
    return false;
  if (sample.delay !== 0) return true;
  const stop = sample.upcomingStops?.[0];
  const planned = stop?.scheduledDeparture ?? stop?.scheduledArrival;
  // A direction and a departure far in the future can describe a vehicle waiting at a depot.
  // The source often reports zero in that state; it is not evidence of punctuality.
  return (
    Boolean(sample.headsign?.trim()) &&
    typeof planned === "number" &&
    Number.isFinite(planned) &&
    typeof sample.timestamp === "number" &&
    Number.isFinite(sample.timestamp) &&
    planned >= sample.timestamp - 120_000 &&
    planned <= sample.timestamp + 300_000
  );
}

/**
 * Czy opóźnienie nadaje się do statystyk (średnie, punktualność, wykresy).
 *
 * `hasUsableDelay()` zostaje strażnikiem wiarygodności pojedynczego pomiaru.
 * Rekord historii kursu ma jednak zapisywać **fakt przejazdu** także wtedy, gdy
 * źródło nie podaje opóźnienia: linia 30 jeździ z `delay: 0`, `headsign: null`
 * i pustymi `upcomingStops`, więc dla niej każde zero jest nieodróżnialne od
 * zaślepki. Zapisujemy wtedy `delay_min = NULL` — kurs jest widoczny w historii,
 * ale nie udaje pomiaru punktualności i nie psuje średnich.
 */
export function statisticsDelay(usable: boolean, delayMin: number | null): number | null {
  if (!usable || delayMin === null || !Number.isFinite(delayMin)) return null;
  return delayMin;
}
