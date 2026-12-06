import assert from "node:assert/strict";
import { DateTime } from "luxon";
import { estimatePositionDelay } from "../src/lib/engine/positionDelayEstimate";
import { buildBusMarker } from "../src/lib/busMarker";
import type {
  ParsedArchiveBase,
  RawTripDetail,
  GtfsStopRecord,
  GtfsStopTimeRecord,
} from "../src/lib/engine/gtfsArchiveParser";
import type { LiveBusVehicle } from "../src/lib/types";

const day = DateTime.fromISO("2026-12-06T00:00:00", { zone: "Europe/Warsaw" }).toMillis();
const trip = {
  rawTripId: "trip",
  routeShort: "9",
  kursowkaCode: "9/01",
  serviceId: "sun",
  startMinutes: 600,
  endMinutes: 610,
  lastStopName: "Koniec",
  headsign: "Koniec",
} as RawTripDetail;
const stops = [
  { tripId: "trip", stopId: "a", stopSequence: 1, arrivalMinutes: 600, departureMinutes: 600 },
  { tripId: "trip", stopId: "b", stopSequence: 2, arrivalMinutes: 610, departureMinutes: 610 },
] as GtfsStopTimeRecord[];
const base = {
  rawTrips: [trip],
  rawStopTimesByTrip: new Map([["trip", stops]]),
  stopsById: new Map([
    ["a", { lat: 50.78, lon: 16.28 }],
    ["b", { lat: 50.788, lon: 16.28 }],
  ]) as Map<string, GtfsStopRecord>,
  serviceIdsByDate: new Map([[20261206, new Set(["sun"])]]),
} as ParsedArchiveBase;
const bus = {
  vehicleId: "42",
  routeName: "9",
  routeColor: "#123456",
  dutyStatus: "confirmed",
  dutyCode: "9/01",
  kursowka: "9/01",
  lat: 50.784,
  lon: 16.28,
  timestamp: day + 610 * 60_000,
  bearing: 0,
  delayKnown: false,
  delaySeconds: 0,
  speedKmh: 20,
  headsign: null,
  upcomingStops: [],
} as LiveBusVehicle;
const late = estimatePositionDelay(base, bus, bus.timestamp);
assert.ok(late);
assert.ok(Math.abs(late.delaySeconds - 300) <= 1);
assert.equal(late.destination, "Koniec");
const earlyBus = { ...bus, timestamp: day + 602 * 60_000 };
const early = estimatePositionDelay(base, earlyBus, earlyBus.timestamp);
assert.ok(early && Math.abs(early.delaySeconds + 180) <= 1);
assert.equal(
  estimatePositionDelay(base, { ...bus, dutyStatus: "unresolved" }, bus.timestamp),
  null,
);
assert.equal(estimatePositionDelay(base, { ...bus, dutyCode: "01" }, bus.timestamp), null);
assert.equal(estimatePositionDelay(base, { ...bus, delayKnown: true }, bus.timestamp), null);
assert.equal(estimatePositionDelay(base, bus, bus.timestamp + 91_000), null);
assert.equal(estimatePositionDelay(base, { ...bus, lon: 16.3 }, bus.timestamp), null);
const second = { ...trip, rawTripId: "trip-2" };
const ambiguous = {
  ...base,
  rawTrips: [trip, second],
  rawStopTimesByTrip: new Map([
    ["trip", stops],
    ["trip-2", stops],
  ]),
};
assert.equal(
  estimatePositionDelay(ambiguous, bus, bus.timestamp),
  null,
  "dwa kursy nie są zgadywane",
);
const noService = { ...base, serviceIdsByDate: new Map([[20261206, new Set(["weekday"])]]) };
assert.equal(estimatePositionDelay(noService, bus, bus.timestamp), null);
const marker = buildBusMarker(
  bus,
  { kursowka: true, vehicleNumber: true, estimatedDelaySeconds: late.delaySeconds },
  false,
);
assert.match(marker.html, /~-5:00/);
assert.match(marker.tooltip, /Szacunkowo z pozycji i rozkładu/);
assert.match(
  buildBusMarker(bus, { kursowka: false, vehicleNumber: false }, false).html,
  /Opóźnienie —/,
);
console.log(
  "OK: szacunek pozycji względem rozkładu, brak fałszywych dopasowań i oznaczenie na markerze",
);
