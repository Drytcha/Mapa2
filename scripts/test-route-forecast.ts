import assert from "node:assert/strict";
import { forecastRoute, forecastNextStop, type ForecastGeometry } from "../src/lib/routeForecast";
import {
  applyRtStopPredictions,
  buildTripProgress,
  describeForecastDelta,
} from "../src/lib/liveBusProgress";
const now = Date.UTC(2026, 11, 6, 10);
const geometry: ForecastGeometry = {
  tripId: "trip",
  dayStartMs: now - 10 * 3600_000,
  estimatedTrip: false,
  path: [
    [50, 16],
    [50, 16.01],
    [50, 16.02],
  ],
  stops: [
    { sequence: 1, lat: 50, lon: 16, arrivalMs: now - 600_000, departureMs: now - 600_000 },
    { sequence: 2, lat: 50, lon: 16.01, arrivalMs: now + 600_000, departureMs: now + 660_000 },
    { sequence: 3, lat: 50, lon: 16.02, arrivalMs: now + 1260_000, departureMs: now + 1260_000 },
  ],
};
const fix = { lat: 50, lon: 16.005, timestamp: now, speedKmh: 0 };
const result = forecastRoute(geometry, fix, now)!;
assert.ok(result);
assert.equal(result.stops[0].sequence, 2);
assert.ok(Math.abs(result.stops[0].predictedArrival - (now + 600_000)) < 1000);
assert.equal(result.stops[0].predictedDeparture - result.stops[0].predictedArrival, 60_000);
assert.equal(result.stops[1].predictedArrival - result.stops[0].predictedDeparture, 600_000);
assert.equal(forecastRoute(geometry, { ...fix, timestamp: now - 91_000 }, now), null);
assert.equal(forecastRoute(geometry, { ...fix, lat: 50.01 }, now), null);
assert.equal(forecastRoute(geometry, { ...fix, timestamp: now + 31_000 }, now), null);
const faster = forecastRoute(geometry, { ...fix, speedKmh: 50 }, now)!;
assert.ok(faster.stops[0].predictedArrival < result.stops[0].predictedArrival);
// A stop or a vehicle at a repeated stretch cannot be assigned arbitrarily to a loop.
const loop: ForecastGeometry = {
  ...geometry,
  path: [
    [50, 16],
    [50, 16.01],
    [50.005, 16.01],
    [50.005, 16],
    [50, 16],
    [50, 16.01],
    [50, 16.02],
  ],
};
assert.equal(forecastRoute(loop, fix, now), null);
assert.equal(
  forecastRoute(
    {
      ...geometry,
      path: [
        [50, 16],
        [50, 16.1],
      ],
    },
    fix,
    now,
  ),
  null,
);
const stop = {
  sequence: 2,
  name: "B",
  stopId: "b",
  scheduledArrival: now,
  scheduledDeparture: now,
  passed: false,
  predictedDeparture: now + 120_000,
  predictionSource: "model" as const,
};
const updated = applyRtStopPredictions(
  [stop],
  [
    {
      sequence: 2,
      stopId: "b",
      arrivalTimeMs: null,
      departureTimeMs: now + 60_000,
      arrivalDelaySeconds: null,
      departureDelaySeconds: null,
      relationship: 0,
    },
  ],
  now,
  now,
);
assert.equal(buildTripProgress(updated)[0].predictionSource, "gtfs-rt");
assert.equal(buildTripProgress(updated)[0].predictedMs, now + 60_000);
assert.equal(buildTripProgress([stop], { estimated: true })[0].predictionSource, "model");
console.log("OK: prognoza po geometrii GTFS, jakość GPS, pętle, postoje i pierwszeństwo GTFS-RT");

assert.equal(describeForecastDelta(30), "punktualnie");
assert.equal(describeForecastDelta(31), "1 min opóźnienia");
assert.equal(describeForecastDelta(90), "1 min opóźnienia");
assert.equal(describeForecastDelta(-110), "2 min wcześniej");

// Shared segment occurs twice, but the ordered stops C and D disambiguate the course.
const shared: ForecastGeometry = {
  ...geometry,
  path: [
    [50, 16],
    [50, 16.01],
    [50.005, 16.01],
    [50.005, 16.02],
    [50, 16.01],
    [50, 16.02],
  ],
  stops: [
    { sequence: 1, lat: 50, lon: 16, arrivalMs: now - 600_000, departureMs: now - 600_000 },
    { sequence: 2, lat: 50, lon: 16.01, arrivalMs: now - 300_000, departureMs: now - 300_000 },
    { sequence: 3, lat: 50.005, lon: 16.01, arrivalMs: now + 60_000, departureMs: now + 60_000 },
    { sequence: 4, lat: 50.005, lon: 16.02, arrivalMs: now + 300_000, departureMs: now + 300_000 },
    { sequence: 5, lat: 50, lon: 16.02, arrivalMs: now + 600_000, departureMs: now + 600_000 },
  ],
};
assert.equal(
  forecastRoute(shared, { ...fix, lat: 50.005, lon: 16.015 }, now)?.stops[0].sequence,
  4,
);

// Direction is used only when the vehicle is moving; stale bearing at standstill is ignored.
assert.ok(forecastRoute(geometry, { ...fix, bearing: 90, speedKmh: 15 }, now));
assert.equal(forecastRoute(geometry, { ...fix, bearing: 270, speedKmh: 15 }, now), null);
assert.ok(forecastRoute(geometry, { ...fix, bearing: 270, speedKmh: 0 }, now));

// A distant invalid stop must not suppress a uniquely located current segment.
const partial = {
  ...geometry,
  stops: [
    ...geometry.stops,
    { sequence: 4, lat: 50.03, lon: 16.02, arrivalMs: now + 1800_000, departureMs: now + 1800_000 },
  ],
};
assert.equal(forecastRoute(partial, fix, now), null);
assert.equal(forecastNextStop(partial, fix, now)?.stops[0].sequence, 2);
assert.equal(forecastNextStop(partial, { ...fix, timestamp: now - 91_000 }, now), null);
// A nearby ambiguous loop must not be resolved by the fallback.
assert.equal(
  forecastNextStop({ ...loop, stops: [...loop.stops, partial.stops[3]] }, fix, now),
  null,
);
