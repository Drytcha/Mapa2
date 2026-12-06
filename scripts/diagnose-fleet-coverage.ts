import { liveStopDeviation } from "../src/lib/engine/liveStopDeviation";
import { distanceCoords } from "../src/lib/core/spatial";
import { parseDutyPair } from "../src/lib/core/text";
import { forecastRoute } from "../src/lib/routeForecast";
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
    bearing?: number;
    location: [number, number];
    timestamp: number;
    delay?: number;
    headsign?: string | null;
    upcomingStops?: LiveBusVehicle["upcomingStops"];
  }>;
};
const evidence = decodeGtfsRtEvidence(new Uint8Array(await rtRes.arrayBuffer()));
const dateISO = DateTime.fromMillis(now, { zone: "Europe/Warsaw" }).toISODate()!;
const speedByVehicle = new Map<string, number>();
await Promise.all(
  payload.positions.slice(0, 40).map(async (pos) => {
    try {
      const params = new URLSearchParams({
        vehicle: String(pos.vehicle.id),
        date: dateISO,
        fromMs: String(Math.max(0, pos.timestamp - 180_000)),
        compact: "1",
      });
      const response = await fetch(
        `https://mapa2.xdrytcha.workers.dev/api/history/positions?${params}`,
        { signal: AbortSignal.timeout(8000) },
      );
      if (!response.ok) return;
      const body = (await response.json()) as {
        records?: Array<{ observedMs: number; latitude: number; longitude: number }>;
      };
      const previous = (body.records ?? [])
        .filter(
          (r) => r.observedMs < pos.timestamp - 4000 && r.observedMs >= pos.timestamp - 180_000,
        )
        .at(-1);
      if (!previous) return;
      const speed =
        (distanceCoords(previous.latitude, previous.longitude, pos.location[1], pos.location[0]) /
          ((pos.timestamp - previous.observedMs) / 1000)) *
        3.6;
      if (Number.isFinite(speed) && speed <= 90) speedByVehicle.set(String(pos.vehicle.id), speed);
    } catch {
      /* Aggregate diagnostic only, history may be unavailable. */
    }
  }),
);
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
  const estimate = inferTripFromShape(base, bus, now);
  if (estimate) {
    const trip = base.rawTripsById.get(estimate.tripId);
    const times = base.rawStopTimesByTrip.get(estimate.tripId) ?? [];
    const coords = times.map((s) => base.stopsById.get(s.stopId));
    const shape = trip?.shapeId ? base.shapesById.get(trip.shapeId) : undefined;
    if (shape && coords.every(Boolean)) {
      const geometry = {
        tripId: estimate.tripId,
        dayStartMs: estimate.dayStartMs,
        estimatedTrip: true,
        path: shape,
        stops: times.map((s, i) => ({
          sequence: s.stopSequence,
          lat: coords[i]!.lat,
          lon: coords[i]!.lon,
          arrivalMs: estimate.dayStartMs + s.arrivalMinutes * 60_000,
          departureMs: estimate.dayStartMs + s.departureMinutes * 60_000,
        })),
      };
      if (liveStopDeviation(bus, geometry, now)) inc("liveProximityUniqueShape");
    }
  }
  const measuredSpeed = speedByVehicle.get(String(pos.vehicle.id));
  if (measuredSpeed !== undefined) {
    inc("historySpeedAvailable");
    if (measuredSpeed >= 8) inc("historySpeedMoving");
    if (
      inferTripFromShape(
        base,
        { ...bus, bearing: pos.bearing ?? null, speedKmh: measuredSpeed },
        now,
      )
    )
      inc("uniqueWithHistorySpeed");
  }
  if (inferTripFromShape(base, { ...bus, bearing: pos.bearing ?? null, speedKmh: 15 }, now))
    inc("uniqueWithMovingBearingScenario");
  const ref = DateTime.fromMillis(now, { zone: "Europe/Warsaw" });
  let viable = 0,
    candidates = 0;
  const reasons = new Set<string>();
  for (const day of [ref.startOf("day"), ref.minus({ days: 1 }).startOf("day")]) {
    const start = day.toMillis();
    const services = base.serviceIdsByDate.get(Number(day.toFormat("yyyyMMdd")));
    for (const trip of base.rawTrips) {
      const duty = parseDutyPair(trip.kursowkaCode);
      if (
        !duty ||
        duty.suffix !== suffix.padStart(2, "0") ||
        trip.routeShort !== pos.routeName ||
        !services?.has(trip.serviceId) ||
        trip.technicalCode ||
        !trip.shapeId ||
        pos.timestamp < start + trip.startMinutes * 60_000 - 30 * 60_000 ||
        pos.timestamp > start + trip.endMinutes * 60_000 + 30 * 60_000
      )
        continue;
      candidates++;
      const path = base.shapesById.get(trip.shapeId);
      const times = base.rawStopTimesByTrip.get(trip.rawTripId) ?? [];
      const coords = times.map((s) => base.stopsById.get(s.stopId));
      if (!path || !coords.every(Boolean)) {
        reasons.add("missing_data");
        continue;
      }
      const result = forecastRoute(
        {
          tripId: trip.rawTripId,
          dayStartMs: start,
          estimatedTrip: true,
          path,
          stops: times.map((s, i) => ({
            sequence: s.stopSequence,
            lat: coords[i]!.lat,
            lon: coords[i]!.lon,
            arrivalMs: start + s.arrivalMinutes * 60_000,
            departureMs: start + s.departureMinutes * 60_000,
          })),
        },
        { lat: bus.lat, lon: bus.lon, timestamp: bus.timestamp, speedKmh: null },
        now,
        (reason) => reasons.add(reason),
      );
      if (result) viable++;
    }
  }
  inc(
    candidates === 0
      ? "noCandidate"
      : viable === 0
        ? "noProjection"
        : viable === 1
          ? "oneCandidate"
          : "multipleCandidates",
  );
  if (viable === 0) for (const reason of reasons) inc(`reject_${reason}`);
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
