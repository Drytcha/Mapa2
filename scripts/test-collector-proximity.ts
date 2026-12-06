import assert from "node:assert/strict";
import { captureStopProximity } from "../worker/stopProximity";
import type { RtEvidence } from "../src/lib/core/rtEvidence";

const now = 1_800_000_000_000;
const rt: RtEvidence = {
  tripId: "trip",
  tripUpdateBase64: null,
  sourceMs: now,
  updateMs: null,
  reportedDelaySeconds: null,
  routeId: "",
  startDate: "",
  relationship: 0,
};
const pos = {
  routeName: "10",
  timestamp: now,
  location: [16.28453, 50.76508] as [number, number],
  upcomingStops: [
    { name: "Mickiewicza - Plac Tuwima", sequence: 2, scheduledDeparture: now + 60_000 },
  ],
};
const result = captureStopProximity(pos, rt, now);
assert.equal(result?.stopId, 2);
assert.equal(result?.observedMs, now);
assert.equal(result?.kind, "gps_near_stop");
assert.equal(captureStopProximity({ ...pos, location: [16.3, 50.77] }, rt, now), null);
assert.equal(captureStopProximity({ ...pos, routeName: "wrong" }, rt, now), null);
assert.equal(captureStopProximity({ ...pos, timestamp: now - 121_000 }, rt, now), null);
assert.equal(captureStopProximity(pos, { ...rt, sourceMs: now - 121_000 }, now), null);
assert.equal(
  captureStopProximity(
    { ...pos, upcomingStops: [{ ...pos.upcomingStops[0], scheduledDeparture: now + 31 * 60_000 }] },
    rt,
    now,
  ),
  null,
);
assert.equal(captureStopProximity(pos, undefined, now), null);
console.log("OK: zapis obserwacji w pobliżu następnego przystanku bez uznawania jej za odjazd");
