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
