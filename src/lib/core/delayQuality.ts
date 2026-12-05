/** Zero without a direction or upcoming stops can be a source placeholder, not evidence of punctuality. */
export function hasUsableDelay(sample: {
  delay?: unknown;
  headsign?: string | null;
  upcomingStops?: readonly unknown[] | null;
}): boolean {
  if (typeof sample.delay !== "number" || !Number.isFinite(sample.delay)) return false;
  return (
    sample.delay !== 0 || Boolean(sample.headsign?.trim()) || Boolean(sample.upcomingStops?.length)
  );
}
