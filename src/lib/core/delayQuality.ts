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
