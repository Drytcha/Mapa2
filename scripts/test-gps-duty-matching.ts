import assert from "node:assert/strict";
import { DateTime } from "luxon";
import { estimateDutyFromPositions } from "../src/lib/engine/gpsDutyMatching";
import type { ParsedArchiveBase } from "../src/lib/engine/gtfsArchiveParser";
import type { LiveBusVehicle } from "../src/lib/types";

const day = DateTime.fromISO("2026-12-05T00:00:00", { zone: "Europe/Warsaw" }).toMillis();
const now = day + (10 * 60 + 23) * 60_000;
const bus = {
  vehicleId: "352",
  routeName: "8",
  brigade: "04",
  rawBrigade: "04",
  timestamp: now,
} as LiveBusVehicle;
const stop = (id: string, lat: number, lon: number) => ({ id, name: id, lat, lon });
const stops = [
  stop("s1", 50.79955, 16.25146),
  stop("s2", 50.78737, 16.2783),
  stop("s3", 50.78594, 16.27996),
  stop("x1", 50.81, 16.29),
  stop("x2", 50.82, 16.3),
  stop("x3", 50.83, 16.31),
];
const trip = (id: string, code: string) => ({
  rawTripId: id,
  kursowkaCode: code,
  routeShort: "8",
  serviceId: "388_SO",
  startMinutes: 610,
  endMinutes: 654,
  headsign: "Lubiechów",
  lastStopName: "Lubiechów",
});
const times = (id: string, names: string[]) =>
  names.map((stopId, i) => ({
    tripId: id,
    stopId,
    stopSequence: i + 1,
    departureMinutes: [610, 619, 620][i],
  }));
const base = {
  rawTrips: [trip("right", "18/04"), trip("wrong", "8/04")],
  stopsById: new Map(stops.map((s) => [s.id, s])),
  rawStopTimesByTrip: new Map([
    ["right", times("right", ["s1", "s2", "s3"])],
    ["wrong", times("wrong", ["x1", "x2", "x3"])],
  ]),
  serviceIdsByDate: new Map([[20261205, new Set(["388_SO"])]]),
} as unknown as ParsedArchiveBase;
const samples = [
  { observedMs: day + 611 * 60000, latitude: 50.79955, longitude: 16.25146 },
  { observedMs: day + 621 * 60000, latitude: 50.78737, longitude: 16.2783 },
  { observedMs: day + 622 * 60000, latitude: 50.78594, longitude: 16.27996 },
].map((p) => ({ ...p, line: "8", brigade: "04" }));
const match = estimateDutyFromPositions(base, bus, samples, now);
assert.equal(match?.code, "18/04", "brygada z GTFS nie jest numerem aktualnej linii");
assert.equal(match?.tripId, "right");
assert.equal(match?.matchedStops, 3);
assert.equal(match?.proximity?.stopName, "s3");
assert.equal(match?.proximity?.delaySeconds, 120);
assert.equal(
  estimateDutyFromPositions(base, { ...bus, timestamp: now + 180_000 }, samples, now + 180_000)
    ?.proximity,
  undefined,
  "old proximity is not shown as current",
);
const overlapping = {
  ...base,
  stopsById: new Map([
    ...base.stopsById,
    ["s2", { ...stops[1], lat: stops[2].lat, lon: stops[2].lon }],
  ]),
};
assert.equal(
  estimateDutyFromPositions(overlapping, bus, samples, now)?.proximity,
  undefined,
  "nearby ambiguous stops are not assigned",
);
assert.equal(
  estimateDutyFromPositions(base, { ...bus, brigade: "03", rawBrigade: "03" }, samples, now),
  null,
);
assert.equal(estimateDutyFromPositions(base, bus, samples.slice(1), now), null);
assert.equal(estimateDutyFromPositions(base, bus, samples, now + 200_000), null);
const ambiguous = {
  ...base,
  rawStopTimesByTrip: new Map([
    ["right", times("right", ["s1", "s2", "s3"])],
    ["wrong", times("wrong", ["s1", "s2", "s3"])],
  ]),
};
assert.equal(
  estimateDutyFromPositions(ambiguous, bus, samples, now),
  null,
  "równy wynik nie rozstrzyga brygady",
);
assert.equal(
  estimateDutyFromPositions(
    { ...base, serviceIdsByDate: new Map([[20261205, new Set(["388_RS"])]]) },
    bus,
    samples,
    now,
  ),
  null,
);
console.log("OK: przypuszczalna brygada z kolejnych próbek GPS, rozkładu sobotniego i block_id");

// History lookups advance without waiting for another fleet poll and remain bounded.
const { createGpsDutyUpdater } = await import("../src/lib/engine/gpsDutyEstimates");
const liveNow = Date.now();
let liveFleet = Array.from({ length: 9 }, (_, i) => ({
  ...bus,
  vehicleId: String(i),
  timestamp: liveNow,
  brigade: "04",
  rawBrigade: "04",
  tripId: null,
  headsign: null,
  upcomingStops: [],
}));
let active = 0;
let peak = 0;
let completed = 0;
const update = createGpsDutyUpdater(
  async (vehicle) => {
    active++;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, 1));
    active--;
    completed++;
    return {
      code: `${vehicle.vehicleId}/04`,
      tripId: `t${vehicle.vehicleId}`,
      dayStartMs: day,
      destination: "Cel",
      matchedStops: 4,
      latestMs: liveNow,
    };
  },
  () => {
    liveFleet = update(liveFleet);
  },
);
liveFleet = update(liveFleet);
await new Promise((resolve) => setTimeout(resolve, 80));
assert.equal(completed, 9, "history queue fills freed slots without waiting for a GPS poll");
assert.ok(peak <= 4);
assert.equal(liveFleet.filter((v) => v.gpsDutyEstimate).length, 9);
const changed = update([{ ...liveFleet[0], routeName: "different" }]);
assert.equal(changed[0].gpsDutyEstimate, null, "old evidence is removed when identity changes");
