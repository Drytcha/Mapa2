import { hasUsableDelay } from "../src/lib/core/delayQuality";
import { isExcludedHistoryRoute } from "../src/lib/core/historyRoutes";

/** Próbka opóźnienia pojazdu, gdy źródło wskazuje następny przystanek.
 * To NIE jest potwierdzony przyjazd. Nazwa w źródle nie zawiera ID słupka. */
export function stopObservationCandidate(
  pos: {
    vehicle?: { id?: string | number };
    routeName?: string;
    timestamp?: number;
    delay?: number;
    headsign?: string | null;
    upcomingStops?: Array<{
      sequence?: number;
      name?: string;
      scheduledDeparture?: number;
      scheduledArrival?: number;
    }>;
  },
  now: number,
) {
  const vehicleId = String(pos.vehicle?.id ?? "").trim();
  const line = String(pos.routeName ?? "").trim();
  const stop = pos.upcomingStops?.[0];
  const stopName = typeof stop?.name === "string" ? stop.name.trim() : "";
  const scheduledMs = stop?.scheduledDeparture ?? stop?.scheduledArrival;
  const observedMs = pos.timestamp;
  const delayMs = pos.delay;
  if (
    !vehicleId ||
    !line ||
    !hasUsableDelay(pos) ||
    isExcludedHistoryRoute(line) ||
    !stopName ||
    stopName.length > 200 ||
    !Number.isInteger(stop?.sequence) ||
    stop!.sequence! < 0 ||
    typeof scheduledMs !== "number" ||
    !Number.isFinite(scheduledMs) ||
    scheduledMs <= 0 ||
    typeof observedMs !== "number" ||
    !Number.isFinite(observedMs) ||
    observedMs < now - 120_000 ||
    observedMs > now + 30_000 ||
    typeof delayMs !== "number" ||
    !Number.isFinite(delayMs) ||
    Math.abs(delayMs) > 3 * 60 * 60_000
  )
    return null;
  // Blisko szacowanej godziny (plan + bieżące opóźnienie), niekoniecznie blisko fizycznie.
  if (Math.abs(observedMs - (scheduledMs + delayMs)) > 5 * 60_000) return null;
  return {
    vehicleId,
    line,
    stopName,
    sequence: stop!.sequence!,
    scheduledMs,
    observedMs,
    delayMin: Math.round(Math.round(delayMs / 1000) / 60),
    destination: (pos.headsign ?? "").trim().slice(0, 200),
  };
}
