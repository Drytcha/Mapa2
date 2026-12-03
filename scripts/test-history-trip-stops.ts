import assert from "node:assert/strict";
import { DateTime } from "luxon";
import { buildSyntheticGtfs } from "./lib/syntheticGtfs";
import { parseArchiveBytesDirect } from "../src/lib/engine/gtfsArchiveParser";
import { matchHistoricalScheduledStops } from "../src/lib/historyTripStops";
import type { HistoricalTripRecord } from "../src/lib/analyticsHistoryStore";

const base = await parseArchiveBytesDirect(
  buildSyntheticGtfs({
    routes: 2,
    stops: 10,
    tripsPerService: 4,
    stopsPerTrip: 3,
    shapes: 2,
    pointsPerShape: 3,
  }).zip,
  "test",
  { cooperative: false },
);
const date = 20261202;
const trip = base.rawTrips.find((t) => base.serviceIdsByDate.get(date)?.has(t.serviceId))!;
assert.ok(trip);
const start =
  DateTime.fromFormat(String(date), "yyyyLLdd", { zone: "Europe/Warsaw" })
    .startOf("day")
    .toMillis() +
  trip.startMinutes * 60_000;
const row: HistoricalTripRecord = {
  id: `2026-12-02|404|${trip.rawTripId}`,
  dateId: "2026-12-02",
  hour: 10,
  vehicleId: "404",
  line: trip.routeShort,
  brigade: "2/01",
  destination: "B",
  firstStop: "A",
  lastStop: "B",
  scheduledStartMs: null,
  actualStartMs: null,
  scheduledEndMs: null,
  actualEndMs: null,
  firstDelayMin: 0,
  lastDelayMin: 0,
  maxDelayMin: 0,
  firstSeenMs: start,
  lastSeenMs: start,
};
const stops = matchHistoricalScheduledStops(row, base);
assert.ok(stops && stops.length === 3);
assert.deepEqual(
  stops.map((s) => s.sequence),
  [...stops.map((s) => s.sequence)].sort((a, b) => a - b),
);
assert.equal(matchHistoricalScheduledStops({ ...row, line: "NIE TA LINIA" }, base), null);
assert.equal(
  matchHistoricalScheduledStops({ ...row, id: "2026-12-02|404|X_dest_123" }, base),
  null,
);
assert.equal(
  matchHistoricalScheduledStops({ ...row, firstSeenMs: start + 5 * 86400000 }, base),
  null,
);
assert.equal(
  matchHistoricalScheduledStops(
    { ...row, dateId: "2027-01-01", id: `2027-01-01|404|${trip.rawTripId}` },
    base,
  ),
  null,
);
console.log("OK: przystanki historii tylko po potwierdzonym dopasowaniu GTFS");

const { observationsForBrigadeTrip } = await import("../src/lib/brigadeObservations");
const planned = {
  id: trip.rawTripId,
  lineId: trip.routeShort,
  destination: trip.headsign,
  length: 0,
  startMs: start,
  endMs: start + (trip.endMinutes - trip.startMinutes) * 60_000,
  firstStop: { id: trip.firstStopId, name: trip.firstStopName },
  lastStop: { id: trip.lastStopId, name: trip.lastStopName },
};
const dutyBase = { ...base, rawTripsById: new Map(base.rawTripsById) };
dutyBase.rawTripsById.set(trip.rawTripId, { ...trip, kursowkaCode: "8/02" });
const row2 = { ...row, id: `2026-12-02|777|${trip.rawTripId}`, vehicleId: "777", lastDelayMin: -3 };
assert.deepEqual(
  observationsForBrigadeTrip(planned, [row, row2], dutyBase, "8-02").map((r) => r.vehicleId),
  ["404", "777"],
);
assert.equal(
  observationsForBrigadeTrip(
    planned,
    [{ ...row, id: `2026-12-02|404|${trip.routeShort}_dest_123` }],
    dutyBase,
    "8-02",
  ).length,
  0,
);
assert.equal(
  observationsForBrigadeTrip(planned, [{ ...row, line: "inna" }], dutyBase, "8-02").length,
  0,
);
assert.equal(
  observationsForBrigadeTrip(
    planned,
    [{ ...row, firstSeenMs: start + 86400000, lastSeenMs: start + 86400000 }],
    dutyBase,
    "8-02",
  ).length,
  0,
);
assert.equal(
  observationsForBrigadeTrip(
    { ...planned, startMs: start + 86400000, endMs: planned.endMs + 86400000 },
    [row],
    dutyBase,
    "8-02",
  ).length,
  0,
);
assert.equal(
  observationsForBrigadeTrip(
    { ...planned, endMs: planned.endMs + 10 * 60000 },
    [row],
    dutyBase,
    "8-02",
  ).length,
  0,
);
assert.equal(
  observationsForBrigadeTrip(planned, [{ ...row, lastSeenMs: start - 1 }], dutyBase, "8-02").length,
  0,
);
assert.equal(
  observationsForBrigadeTrip(planned, [row], dutyBase, "8-03").length,
  0,
  "innej brygadzie nie przypisujemy wozu",
);
const noDutyBase = { ...base, rawTripsById: new Map(base.rawTripsById) };
noDutyBase.rawTripsById.set(trip.rawTripId, { ...trip, kursowkaCode: "" });
assert.equal(
  observationsForBrigadeTrip(planned, [row], noDutyBase, "8-02").length,
  0,
  "sam numer z GPS nie potwierdza brygady",
);
console.log(
  "OK: obserwacje przypisywane tylko do tego kursu, dnia, linii i czasu GTFS; możliwa zmiana wozu",
);
