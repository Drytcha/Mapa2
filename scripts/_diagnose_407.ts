import { readFile } from "node:fs/promises";
import { DateTime } from "luxon";
import {
  parseArchiveBytesDirect,
  parseShapesBytesDirect,
} from "../src/lib/engine/gtfsArchiveParser";
import {
  estimateDutyFromPositions,
  type PositionEvidence,
} from "../src/lib/engine/gpsDutyMatching";
import { inferTripFromShape } from "../src/lib/engine/shapeTripMatching";
import { distanceCoords } from "../src/lib/core/spatial";
import { parseDutyPair } from "../src/lib/core/text";
import { forecastNextStop } from "../src/lib/routeForecast";
import type { LiveBusVehicle } from "../src/lib/types";

const timestamp = 1796582420000; // recorded 19:40:20 Europe/Warsaw, before screenshot
const day = DateTime.fromMillis(timestamp, { zone: "Europe/Warsaw" }).startOf("day");
const bytes = new Uint8Array(await readFile("src/assets/walbrzych-gtfs.zip"));
const base = await parseArchiveBytesDirect(bytes, "diagnostic", {
  nowMs: timestamp,
  cooperative: false,
});
base.shapesById = await parseShapesBytesDirect(bytes, { cooperative: false });
const response = await fetch(
  `https://mapa2.xdrytcha.workers.dev/api/history/positions?vehicle=407&date=2026-12-06&fromMs=${timestamp - 1800000}&compact=1`,
);
if (!response.ok) throw Error(`history ${response.status}`);
const data = (await response.json()) as { records: PositionEvidence[]; dbConfigured: boolean };
const points = data.records.filter((p) => p.observedMs <= timestamp);
const last = points.at(-1)!;
const bus = {
  vehicleId: "407",
  routeName: "12",
  brigade: "02",
  rawBrigade: "02",
  timestamp,
  lat: last.latitude,
  lon: last.longitude,
  speedKmh: null,
  bearing: null,
  tripId: null,
  headsign: null,
  upcomingStops: [],
  dutyStatus: "unresolved",
} as LiveBusVehicle;
const active = base.serviceIdsByDate.get(Number(day.toFormat("yyyyMMdd"))) ?? new Set();
const candidates = [];
for (const trip of base.rawTrips) {
  const duty = parseDutyPair(trip.kursowkaCode);
  if (
    trip.routeShort !== "12" ||
    duty?.suffix !== "02" ||
    trip.technicalCode ||
    !active.has(trip.serviceId) ||
    timestamp < day.toMillis() + trip.startMinutes * 60000 - 1800000 ||
    timestamp > day.toMillis() + trip.endMinutes * 60000 + 1800000
  )
    continue;
  const stops = [...(base.rawStopTimesByTrip.get(trip.rawTripId) ?? [])].sort(
    (a, b) => a.stopSequence - b.stopSequence,
  );
  let lastMs = -Infinity;
  const hits = [];
  for (const st of stops) {
    const stop = base.stopsById.get(st.stopId);
    if (!stop) continue;
    const planned = day.toMillis() + st.departureMinutes * 60000;
    const choices = points.filter(
      (p) =>
        p.line === "12" &&
        p.brigade === "02" &&
        p.observedMs > lastMs &&
        Math.abs(p.observedMs - planned) <= 480000 &&
        distanceCoords(p.latitude, p.longitude, stop.lat, stop.lon) <= 160,
    );
    if (!choices.length) continue;
    const closest = choices.reduce((a, b) =>
      distanceCoords(a.latitude, a.longitude, stop.lat, stop.lon) <=
      distanceCoords(b.latitude, b.longitude, stop.lat, stop.lon)
        ? a
        : b,
    );
    lastMs = closest.observedMs;
    hits.push({
      name: stop.name,
      at: new Date(lastMs).toISOString(),
      planned: st.departureMinutes,
      distance: Math.round(distanceCoords(closest.latitude, closest.longitude, stop.lat, stop.lon)),
    });
  }
  const path = trip.shapeId ? base.shapesById.get(trip.shapeId) : null;
  const coords = stops.map((s) => base.stopsById.get(s.stopId));
  const geometry =
    path && coords.every(Boolean)
      ? {
          tripId: trip.rawTripId,
          dayStartMs: day.toMillis(),
          estimatedTrip: true,
          path,
          stops: stops.map((s, i) => ({
            sequence: s.stopSequence,
            lat: coords[i]!.lat,
            lon: coords[i]!.lon,
            arrivalMs: day.toMillis() + s.arrivalMinutes * 60000,
            departureMs: day.toMillis() + s.departureMinutes * 60000,
          })),
        }
      : null;
  const forecast =
    geometry &&
    forecastNextStop(
      geometry,
      { lat: bus.lat, lon: bus.lon, timestamp, speedKmh: null, bearing: null },
      timestamp,
    );
  candidates.push({
    duty: trip.kursowkaCode,
    trip: trip.rawTripId,
    start: trip.startMinutes,
    end: trip.endMinutes,
    hits,
    geometryForecast: forecast?.stops[0] ?? null,
  });
}
console.log(
  `::notice title=407 diagnostic::${JSON.stringify({ recordCount: points.length, last, match: estimateDutyFromPositions(base, bus, points, timestamp), shape: inferTripFromShape(base, bus, timestamp), candidates })}`,
);
