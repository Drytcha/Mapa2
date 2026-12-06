import assert from "node:assert/strict";
import { inferTripFromShape } from "../src/lib/engine/shapeTripMatching";
import type { ParsedArchiveBase, RawTripDetail } from "../src/lib/engine/gtfsArchiveParser";
import type { LiveBusVehicle } from "../src/lib/types";
const now = Date.parse("2026-12-06T09:10:00Z"); // 10:10 Europe/Warsaw
const trip = {
  rawTripId: "t1",
  routeShort: "8",
  serviceId: "sun",
  kursowkaCode: "18/03",
  shapeId: "s",
  startMinutes: 600,
  endMinutes: 620,
  technicalCode: undefined,
} as RawTripDetail;
const records = [
  { tripId: "t1", stopId: "a", stopSequence: 1, arrivalMinutes: 600, departureMinutes: 600 },
  { tripId: "t1", stopId: "b", stopSequence: 2, arrivalMinutes: 610, departureMinutes: 610 },
  { tripId: "t1", stopId: "c", stopSequence: 3, arrivalMinutes: 620, departureMinutes: 620 },
];
const base = {
  rawTrips: [trip],
  serviceIdsByDate: new Map([[20261206, new Set(["sun"])]]),
  shapesById: new Map([
    [
      "s",
      [
        [50, 16],
        [50, 16.01],
        [50, 16.02],
      ],
    ],
  ]),
  rawStopTimesByTrip: new Map([["t1", records]]),
  stopsById: new Map([
    ["a", { lat: 50, lon: 16 }],
    ["b", { lat: 50, lon: 16.01 }],
    ["c", { lat: 50, lon: 16.02 }],
  ]),
} as unknown as ParsedArchiveBase;
const bus = {
  vehicleId: "317",
  routeName: "8",
  brigade: "03",
  rawBrigade: "03",
  tripId: null,
  upcomingStops: [],
  timestamp: now,
  lat: 50,
  lon: 16.005,
  speedKmh: 20,
  dutyStatus: "unresolved",
} as LiveBusVehicle;
assert.equal(inferTripFromShape(base, bus, now)?.tripId, "t1");
assert.equal(bus.dutyCode, undefined, "raw suffix must not be promoted to a full duty");
assert.equal(inferTripFromShape(base, { ...bus, routeName: "5" }, now), null);
assert.equal(inferTripFromShape(base, { ...bus, lat: 51 }, now), null);
assert.equal(inferTripFromShape(base, bus, now + 91_000), null);
assert.equal(
  inferTripFromShape(base, { ...bus, dutyStatus: "confirmed", dutyCode: "8/03" }, now),
  null,
);
const other = { ...trip, rawTripId: "t2", kursowkaCode: "8/03" };
const ambiguous = {
  ...base,
  rawTrips: [trip, other],
  rawStopTimesByTrip: new Map([
    ["t1", records],
    ["t2", records],
  ]),
};
assert.equal(
  inferTripFromShape(ambiguous, bus, now),
  null,
  "multiple plausible duties must remain unknown",
);
assert.equal(
  inferTripFromShape(ambiguous, { ...bus, dutyStatus: "confirmed", dutyCode: "18/03" }, now)
    ?.tripId,
  "t1",
);
assert.equal(
  inferTripFromShape(
    ambiguous,
    { ...bus, rawBrigade: "", brigade: "", dutyStatus: "confirmed", dutyCode: "18/03" },
    now,
  )?.tripId,
  "t1",
  "confirmed full duty works without an independent raw suffix",
);
assert.equal(
  inferTripFromShape(
    ambiguous,
    { ...bus, rawBrigade: "8/03", brigade: "8/03", dutyStatus: "confirmed", dutyCode: "18/03" },
    now,
  )?.tripId,
  "t1",
  "verified duty is used even when the feed encodes a full code",
);
assert.equal(
  inferTripFromShape(
    base,
    { ...bus, rawBrigade: "", brigade: "", dutyStatus: "unresolved", dutyCode: "18/03" },
    now,
  ),
  null,
  "unverified codes do not select a course",
);
console.log("OK: jednoznaczna hipoteza kursu z kształtu, bez nadawania brygady");
