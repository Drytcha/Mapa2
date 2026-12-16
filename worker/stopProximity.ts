import officialStops from "../src/data/walbrzych-official-stops.json";
import { foldStopKey } from "../src/lib/core/text";
import type { RtEvidence } from "../src/lib/core/rtEvidence";

type Stop = (typeof officialStops)[number];
const byName = new Map<string, Stop[]>();
for (const stop of officialStops) {
  const key = foldStopKey(stop.name);
  const group = byName.get(key) ?? [];
  group.push(stop);
  byName.set(key, group);
}

/** Store an actual GPS fix near the feed's next stop, not an arrival or departure. */
export function captureStopProximity(
  position: {
    routeName?: string;
    timestamp?: number;
    location?: [number, number];
    upcomingStops?: Array<{
      name?: string;
      sequence?: number;
      scheduledDeparture?: number;
      scheduledArrival?: number;
    }>;
  },
  rt: RtEvidence | undefined,
  now: number,
) {
  const time = position.timestamp;
  const next = position.upcomingStops?.[0];
  const scheduledMs = next?.scheduledDeparture ?? next?.scheduledArrival;
  const [lon, lat] = position.location ?? [];
  const line = position.routeName?.trim().toUpperCase();
  if (
    !rt?.tripId ||
    typeof rt.sourceMs !== "number" ||
    !Number.isFinite(rt.sourceMs) ||
    typeof time !== "number" ||
    !Number.isFinite(time) ||
    time < now - 120_000 ||
    time > now + 30_000 ||
    Math.abs(rt.sourceMs - time) > 120_000 ||
    !line ||
    !next?.name ||
    !Number.isInteger(next.sequence) ||
    typeof scheduledMs !== "number" ||
    !Number.isFinite(scheduledMs) ||
    Math.abs(scheduledMs - time) > 30 * 60_000 ||
    typeof lat !== "number" ||
    typeof lon !== "number" ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lon)
  )
    return null;
  const candidates = (byName.get(foldStopKey(next.name)) ?? []).filter((stop) => {
    if (!stop.lines.some((value) => value.trim().toUpperCase() === line)) return false;
    const r = Math.PI / 180;
    const h =
      Math.sin(((lat - stop.lat) * r) / 2) ** 2 +
      Math.cos(lat * r) * Math.cos(stop.lat * r) * Math.sin(((lon - stop.lon) * r) / 2) ** 2;
    return 12_742_000 * Math.asin(Math.min(1, Math.sqrt(h))) <= 25;
  });
  if (candidates.length !== 1) return null;
  const stop = candidates[0];
  return {
    kind: "gps_near_stop" as const,
    stopId: stop.id,
    stopName: stop.name,
    stopLatitude: stop.lat,
    stopLongitude: stop.lon,
    sequence: next.sequence,
    scheduledMs,
    observedMs: time,
    tripId: rt.tripId,
    source: "official-stop-snapshot" as const,
  };
}
