/** One-shot aggregate diagnostics; does not write history or publish individual vehicle data. */
import { readFile } from "node:fs/promises";
import { DateTime } from "luxon";
import {
  parseArchiveBytesDirect,
  parseShapesBytesDirect,
} from "../src/lib/engine/gtfsArchiveParser";
import { decodeGtfsRtEvidence, isCurrentRtEvidence } from "../src/lib/core/rtEvidence";
import { hasUsableDelay } from "../src/lib/core/delayQuality";
import { inferTripFromShape } from "../src/lib/engine/shapeTripMatching";
import type { LiveBusVehicle } from "../src/lib/types";

const bytes = new Uint8Array(await readFile(process.argv[2] ?? "src/assets/walbrzych-gtfs.zip"));
const now = Date.now();
const base = await parseArchiveBytesDirect(bytes, "diagnostic", { nowMs: now, cooperative: false });
base.shapesById = await parseShapesBytesDirect(bytes, { cooperative: false });
const root = "https://api.zbiorkom.live/api6-open/walbrzych";
const [positionsRes, rtRes] = await Promise.all([
  fetch(`${root}/positions/16.00,50.55,16.60,50.95`),
  fetch(`${root}/gtfsRealtime/default/vehiclePositions,tripUpdates`),
]);
if (!positionsRes.ok || !rtRes.ok)
  throw new Error(`upstream HTTP ${positionsRes.status}/${rtRes.status}`);
const payload = (await positionsRes.json()) as {
  positions: Array<{
    vehicle: { id: string };
    routeName: string;
    brigade?: string;
    location: [number, number];
    timestamp: number;
    delay?: number;
    headsign?: string | null;
    upcomingStops?: LiveBusVehicle["upcomingStops"];
  }>;
};
const evidence = decodeGtfsRtEvidence(new Uint8Array(await rtRes.arrayBuffer()));
const counts: Record<string, number> = {};
const inc = (key: string) => {
  counts[key] = (counts[key] ?? 0) + 1;
};
for (const pos of payload.positions) {
  inc("total");
  const sample = { ...pos, delay: pos.delay, upcomingStops: pos.upcomingStops ?? [] };
  if (hasUsableDelay(sample)) inc("sourceDelay");
  const rt = evidence.get(String(pos.vehicle.id));
  if (isCurrentRtEvidence(rt, pos, now)) {
    inc("freshRtTrip");
    if (base.rawTripsById.has(rt!.tripId)) inc("rtTripInStatic");
  }
  const suffix = String(pos.brigade ?? "");
  if (/^\d{1,3}$/.test(suffix)) inc("numericSuffix");
  const bus = {
    vehicleId: String(pos.vehicle.id),
    routeName: pos.routeName,
    brigade: suffix,
    rawBrigade: suffix,
    timestamp: pos.timestamp,
    lon: pos.location[0],
    lat: pos.location[1],
    speedKmh: null,
    tripId: null,
    headsign: pos.headsign ?? null,
    upcomingStops: [],
    dutyStatus: "unresolved",
  } as LiveBusVehicle;
  if (inferTripFromShape(base, bus, now)) inc("uniqueShapeTrip");
}
const date = Number(DateTime.fromMillis(now, { zone: "Europe/Warsaw" }).toFormat("yyyyMMdd"));
console.log(
  "::notice title=Fleet coverage::",
  JSON.stringify({
    counts,
    gtfs: {
      feedStart: base.feedStartDate,
      feedEnd: base.feedEndDate,
      trips: base.rawTrips.length,
      shapes: base.shapesById.size,
      activeServices: base.serviceIdsByDate.get(date)?.size ?? 0,
      tripsWithShape: base.rawTrips.filter((t) => t.shapeId && base.shapesById.has(t.shapeId))
        .length,
    },
  }),
);
