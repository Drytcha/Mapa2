import assert from "node:assert/strict";
import { simulationLeg } from "../src/lib/courseSimulation";
import type { CourseNavRoute } from "../src/lib/courseNavigation";
import { mergePositions } from "../src/lib/fleetFreshness";
import type { LiveBusVehicle } from "../src/lib/types";
const route = {
  totalMeters: 1100,
  stops: [
    { alongMeters: 0, departureMs: 10000 },
    { alongMeters: 1000, arrivalMs: 110000 },
    { alongMeters: 1100 },
  ],
} as CourseNavRoute;
assert.deepEqual(simulationLeg(route, 0, "schedule"), { end: 1000, mps: 10 });
assert.equal(simulationLeg(route, 1000, "stops").end, 1100);
assert.equal(simulationLeg(route, 1000, "schedule").mps, 9.5);
const bus = { vehicleId: "A", timestamp: 100000, lat: 50, lon: 16 } as LiveBusVehicle;
assert.deepEqual(mergePositions([bus], [{ ...bus, timestamp: 90000 }], 110000), [bus]);
assert.deepEqual(mergePositions([bus], [], 280000), []);
assert.deepEqual(mergePositions([], [bus, bus], 279999), [bus]);
console.log("OK: symulacja, deduplikacja i ważność GPS");
