import assert from "node:assert/strict";
import { createFleetForecastUpdater } from "../src/lib/engine/fleetForecast";
import { buildBusMarker } from "../src/lib/busMarker";
import { busDisplayDelay } from "../src/lib/busDisplayDelay";
import { computeLiveAnalytics } from "../src/lib/analyticsHistoryStore";
import type { LiveBusVehicle } from "../src/lib/types";
import type { ForecastGeometry } from "../src/lib/routeForecast";

const now = Date.now();
const bus: LiveBusVehicle = {
  vehicleId: "317",
  model: null,
  operatorKey: "other",
  operatorName: "",
  operatorSource: "auto",
  routeName: "8",
  routeColor: "#000",
  brigade: "",
  kursowka: "",
  tripId: "trip",
  lat: 50,
  lon: 16.005,
  bearing: null,
  delaySeconds: 0,
  delayKnown: false,
  speedKmh: 12,
  headsign: null,
  timestamp: now,
  upcomingStops: [],
};
const geometry: ForecastGeometry = {
  vehicleId: "317",
  routeName: "8",
  tripId: "trip",
  dayStartMs: now - 3600_000,
  estimatedTrip: false,
  path: [
    [50, 16],
    [50, 16.01],
    [50, 16.02],
  ],
  stops: [
    { sequence: 1, lat: 50, lon: 16, arrivalMs: now - 600_000, departureMs: now - 600_000 },
    { sequence: 2, lat: 50, lon: 16.01, arrivalMs: now - 120_000, departureMs: now - 120_000 },
    { sequence: 3, lat: 50, lon: 16.02, arrivalMs: now + 480_000, departureMs: now + 480_000 },
  ],
};
let calls = 0;
const update = createFleetForecastUpdater(async () => {
  calls++;
  return {
    forecastGeometry: geometry,
    stops: geometry.stops.map((s) => ({
      sequence: s.sequence,
      name: String(s.sequence),
      scheduledArrival: s.arrivalMs,
      scheduledDeparture: s.departureMs,
      passed: false,
      progressUnknown: true,
    })),
  };
});
assert.equal(update([bus], now)[0].modelForecast, undefined, "lookup does not block fleet");
await new Promise((resolve) => setTimeout(resolve, 0));
const predicted = update([bus], now)[0];
assert.equal(calls, 1);
assert.ok(predicted.modelForecast);
assert.equal(predicted.delayKnown, false, "forecast must not become measured delay");
assert.equal(busDisplayDelay(predicted, now)?.source, "model");
const marker = buildBusMarker(predicted, { kursowka: false, vehicleNumber: false }, false);
assert.match(marker.html, /~-/);
assert.doesNotMatch(marker.html, /--delay-bg:#64748b/);
assert.match(marker.tooltip, /Orientacyjnie/);
assert.equal(computeLiveAnalytics([predicted]).rows[0].delayKnown, false);
assert.equal(busDisplayDelay(predicted, now + 90_001), null, "stale prediction disappears");
const actual = {
  ...predicted,
  delayKnown: true,
  delaySource: "positions" as const,
  delaySeconds: -60,
};
assert.equal(busDisplayDelay(actual, now)?.source, "positions");
assert.equal(busDisplayDelay(actual, now)?.seconds, -60);
assert.equal(
  update([{ ...bus, tripId: "different" }], now)[0].modelForecast,
  undefined,
  "never reuse another trip's prediction",
);
assert.equal(update([{ ...bus, timestamp: now - 100_000 }], now)[0].modelForecast, undefined);
console.log("OK: model na markerze, pierwszeństwo źródła, świeżość i wykluczenie z pomiarów");

const dutyUpdate = createFleetForecastUpdater(async () => ({
  forecastGeometry: geometry,
  stops: [],
}));
dutyUpdate([{ ...bus, brigade: "03", rawBrigade: "03" }], now);
await new Promise((resolve) => setTimeout(resolve, 0));
assert.ok(dutyUpdate([{ ...bus, brigade: "03", rawBrigade: "03" }], now)[0].modelForecast);
assert.equal(
  dutyUpdate([{ ...bus, brigade: "04", rawBrigade: "04" }], now)[0].modelForecast,
  undefined,
  "a changed raw duty signal invalidates the previous trip hypothesis",
);
