import assert from "node:assert/strict";
import { matchStopProximity } from "../src/lib/stopProximity";
import type { HistoricalScheduledStop } from "../src/lib/historyTripStops";
import type { VehiclePositionObservation } from "../src/lib/analyticsHistoryStore";

const now = 1_800_000_000_000;
const identity = { tripId: "trip", vehicleId: "16", line: "5", dateId: "2027-01-15" };
const stop: HistoricalScheduledStop = {
  id: "s",
  name: "Przystanek",
  sequence: 1,
  departureMs: now,
  latitude: 50.77,
  longitude: 16.28,
};
const position: VehiclePositionObservation = {
  ...identity,
  observedMs: now + 120_000,
  latitude: 50.77,
  longitude: 16.28,
  brigade: null,
  delayMs: null,
  rawJson: JSON.stringify({
    _gtfsRtEvidence: { tripId: "trip", sourceMs: now + 120_000, capturedMs: now + 121_000 },
  }),
};
const match = (p = position, stops = [stop]) => matchStopProximity(stops, [p], identity);
assert.equal(match().get(0)?.observedMs, now + 120_000);
assert.equal(match({ ...position, latitude: 50.771 }).size, 0);
assert.equal(match({ ...position, tripId: "other" }).size, 0);
assert.equal(match({ ...position, vehicleId: "other" }).size, 0);
assert.equal(match({ ...position, line: "8" }).size, 0);
assert.equal(match({ ...position, rawJson: "{}" }).size, 0);
assert.equal(match({ ...position, rawJson: "invalid" }).size, 0);
assert.equal(
  match({
    ...position,
    rawJson: JSON.stringify({
      _gtfsRtEvidence: { tripId: "trip", sourceMs: now + 120_000, capturedMs: now + 400_000 },
    }),
  }).size,
  0,
);
assert.equal(match(position, [stop, { ...stop, id: "other" }]).size, 0);
assert.equal(match(position, [{ ...stop, departureMs: now - 31 * 60_000 }]).size, 0);
assert.equal(match(position, [{ ...stop, latitude: undefined }]).size, 0);
console.log("OK: GPS przy przystanku nie jest mylony z potwierdzonym odjazdem");
