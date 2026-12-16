import assert from "node:assert/strict";
import {
  mergeFallbackBrigades,
  type BrigadeItem,
  type BrigadeTripView,
} from "../src/lib/engine/brigades";
import { summariseBrigade } from "../src/lib/brigadeMetrics";
const trip = (id: string, lineId: string, length: number, startMs: number): BrigadeTripView => ({
  id,
  lineId,
  length,
  startMs,
  endMs: startMs + 600_000,
  destination: "B",
  firstStop: { id: "a", name: "A" },
  lastStop: { id: "b", name: "B" },
});
const item = (number: string, trips: BrigadeTripView[]): BrigadeItem => ({
  number,
  blockId: `20261202_${number}`,
  primaryLine: "2",
  operatorKey: "ska",
  operatorLabel: "ŚKA",
  operatorName: "ŚKA",
  serviceIds: [],
  times: trips.map((t) => [t.startMs, t.endMs]),
  tripCount: trips.length,
  workSpans: [],
  lineIds: ["2"],
  source: "gtfs",
  unassigned: false,
  trips,
  metrics: summariseBrigade(trips),
});
const a = trip("a", "2", 10000, 1000000),
  b = trip("b", "18", 5000, 2000000);
const items = [item("2-05", [a])];
mergeFallbackBrigades(items, [item("2/05", [a, b])]);
assert.equal(items.length, 1);
assert.deepEqual(
  items[0].trips.map((t) => t.id),
  ["a", "b"],
);
assert.equal(items[0].tripCount, 2);
assert.deepEqual(items[0].lineIds, ["2", "18"]);
assert.equal(items[0].metrics.totalMeters, 15000);
console.log("OK: rozkładowe i potwierdzone kursy jednej brygady są scalone");
