import assert from "node:assert/strict";
import { createFleetForecastUpdater } from "../src/lib/engine/fleetForecast";
import { buildBusMarker } from "../src/lib/busMarker";
import { busDisplayDelay, busScheduledDeparture } from "../src/lib/busDisplayDelay";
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
assert.doesNotMatch(marker.html, /~-/);
assert.doesNotMatch(marker.html, /--delay-bg:#64748b/);
assert.match(marker.tooltip, /Prognoza następnego przystanku/);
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

// Completion drives the next batch immediately, without waiting for a GPS poll.
let fleet = Array.from({ length: 9 }, (_, i) => ({ ...bus, vehicleId: String(i) }));
let running = 0;
let peak = 0;
let completed = 0;
const pump = createFleetForecastUpdater(
  async () => {
    running++;
    peak = Math.max(peak, running);
    await new Promise((resolve) => setTimeout(resolve, 1));
    running--;
    completed++;
    return { forecastGeometry: geometry, stops: [] };
  },
  () => {
    fleet = pump(fleet);
  },
);
fleet = pump(fleet);
await new Promise((resolve) => setTimeout(resolve, 50));
assert.equal(completed, 9, "all vehicles are processed without another fleet refresh");
assert.ok(peak <= 4, "concurrency remains bounded");
assert.equal(fleet.filter((v) => v.modelForecast).length, 9);
const changed = pump([{ ...fleet[0], rawBrigade: "changed" }]);
assert.equal(changed[0].modelForecast, null, "a changed identity clears an old prediction");

let stored: string | null = null;
const storage = {
  getItem: () => stored,
  setItem: (_key: string, value: string) => {
    stored = value;
  },
};
const lookupTrip = async () => ({
  forecastGeometry: geometry,
  stops: geometry.stops.map((s) => ({
    sequence: s.sequence,
    name: String(s.sequence),
    scheduledArrival: s.arrivalMs,
    scheduledDeparture: s.departureMs,
    passed: false,
    progressUnknown: true,
  })),
});
const beforeReload = createFleetForecastUpdater(lookupTrip, undefined, () => storage);
beforeReload([bus]);
await new Promise((resolve) => setTimeout(resolve, 550));
assert.ok(stored, "successful matches are persisted");
let reloadCalls = 0;
const afterReload = createFleetForecastUpdater(
  async () => {
    reloadCalls++;
    return lookupTrip();
  },
  undefined,
  () => storage,
);
assert.ok(
  afterReload([bus])[0].modelForecast,
  "fresh match is usable on first update after reload",
);
assert.equal(reloadCalls, 0);
const changedAfterReload = createFleetForecastUpdater(lookupTrip, undefined, () => storage);
assert.equal(changedAfterReload([{ ...bus, rawBrigade: "different" }])[0].modelForecast, undefined);
const staleAfterReload = createFleetForecastUpdater(lookupTrip, undefined, () => storage);
assert.equal(
  staleAfterReload([bus], Date.now() + 61_000)[0].modelForecast,
  undefined,
  "expired match is not restored",
);
stored = "{invalid";
const badStorage = createFleetForecastUpdater(lookupTrip, undefined, () => storage);
assert.doesNotThrow(() => badStorage([bus]), "corrupt storage does not break fleet");

let directionCalls = 0;
const directionUpdate = createFleetForecastUpdater(async () => {
  directionCalls++;
  return { forecastGeometry: null, stops: [] };
});
directionUpdate([{ ...bus, speedKmh: null, bearing: 90 }], now);
await new Promise((resolve) => setTimeout(resolve, 0));
directionUpdate([{ ...bus, timestamp: now + 1000, speedKmh: 15, bearing: 90 }], now + 1000);
await new Promise((resolve) => setTimeout(resolve, 0));
assert.equal(
  directionCalls,
  2,
  "a new reliable moving direction retries a failed match immediately",
);
directionUpdate([{ ...bus, timestamp: now + 2000, speedKmh: 15, bearing: 95 }], now + 2000);
assert.equal(directionCalls, 2, "similar direction remains rate limited");

const startNow = Date.now();
const startBus = { ...bus, timestamp: startNow, lat: 50, lon: 16, speedKmh: 0 };
const startGeometry = {
  ...geometry,
  stops: geometry.stops.map((s, i) => ({
    ...s,
    arrivalMs: startNow + (i * 5 + 10) * 60_000,
    departureMs: startNow + (i * 5 + 10) * 60_000,
  })),
};
const startUpdate = createFleetForecastUpdater(async () => ({
  forecastGeometry: startGeometry,
  stops: [],
}));
startUpdate([startBus], startNow);
await new Promise((resolve) => setTimeout(resolve, 0));
const atStart = startUpdate([startBus], startNow)[0];
assert.equal(atStart.modelDeparture?.atMs, startNow + 600_000);
assert.equal(atStart.modelForecast, null, "scheduled departure is not an early-running delay");
const startMarker = buildBusMarker(atStart, { kursowka: false, vehicleNumber: false }, false);
assert.match(startMarker.html, /Odjazd za 10 min/);
assert.match(startMarker.html, /--delay-bg:#1d4ed8/);
assert.match(
  buildBusMarker(bus, { kursowka: false, vehicleNumber: false }, false).html,
  /--delay-bg:#64748b/,
  "unknown remains gray",
);
assert.match(startMarker.tooltip, /Planowy odjazd za 10 min/);
const movingStart = startUpdate(
  [{ ...startBus, speedKmh: 20, timestamp: startNow + 1000 }],
  startNow + 1000,
)[0];
assert.equal(movingStart.modelDeparture, null, "a moving vehicle is not presented as waiting");
assert.equal(busScheduledDeparture(atStart, startNow + 91_000), null, "stale GPS is not used");
const nextMinute = startUpdate(
  [{ ...startBus, timestamp: startNow + 61_000 }],
  startNow + 61_000,
)[0];
// Cached matching expires after a minute and is deliberately revalidated.
assert.equal(nextMinute.modelDeparture, undefined);
const earlySourceUpdate = createFleetForecastUpdater(async () => ({
  forecastGeometry: startGeometry,
  stops: [],
}));
const earlySource = {
  ...startBus,
  delayKnown: true,
  delaySeconds: -1740,
  delaySource: "positions" as const,
};
earlySourceUpdate([earlySource], startNow);
await new Promise((resolve) => setTimeout(resolve, 0));
assert.ok(
  earlySourceUpdate([earlySource], startNow)[0].modelDeparture,
  "near a future first stop the timetable also takes precedence in display over a source early value",
);

// Vehicle 21: source exposes zero-based first stop even when no full trip can be matched.
const { sourceFirstStop } = await import("../src/lib/engine/sourceDeparture");
const { readFile } = await import("node:fs/promises");
const official = JSON.parse(
  await readFile("src/data/walbrzych-official-stops.json", "utf8"),
) as Array<{
  name: string;
  lat: number;
  lon: number;
  lines: string[];
}>;
const sourceNow = Date.now();
const sourceBus: LiveBusVehicle = {
  ...bus,
  vehicleId: "21",
  routeName: "9",
  brigade: "01",
  tripId: null,
  lat: 50.81526,
  lon: 16.30216,
  timestamp: sourceNow,
  speedKmh: 0,
  upcomingStops: [
    {
      sequence: 0,
      name: "Stacyjna -Dw.Szczawienko",
      scheduledArrival: sourceNow + 900_000,
      scheduledDeparture: sourceNow + 900_000,
    },
    {
      sequence: 1,
      name: "Wrocławska -Długa",
      scheduledArrival: sourceNow + 1080_000,
      scheduledDeparture: sourceNow + 1080_000,
    },
  ],
};
const sourceStart = sourceFirstStop(sourceBus, official);
assert.ok(sourceStart, "zero-based source first stop near official platform matches screenshot");
assert.equal(sourceFirstStop({ ...sourceBus, lat: 50.82 }, official), null, "far from start stop");
assert.equal(sourceFirstStop({ ...sourceBus, routeName: "999" }, official), null, "wrong line");
assert.equal(
  sourceFirstStop(
    {
      ...sourceBus,
      upcomingStops: [{ ...sourceBus.upcomingStops[0], sequence: 1 }, sourceBus.upcomingStops[1]],
    },
    official,
  ),
  null,
);
const sourceUpdate = createFleetForecastUpdater(async () => ({
  forecastGeometry: null,
  stops: [],
  sourceStart,
}));
sourceUpdate([sourceBus], sourceNow);
await new Promise((resolve) => setTimeout(resolve, 0));
const fromSource = sourceUpdate([sourceBus], sourceNow)[0];
assert.equal(busScheduledDeparture(fromSource, sourceNow), "Odjazd za 15 min");
assert.match(
  buildBusMarker(fromSource, { kursowka: false, vehicleNumber: false }, false).html,
  /--delay-bg:#1d4ed8/,
);
assert.equal(
  sourceUpdate([{ ...sourceBus, timestamp: sourceNow + 1000, speedKmh: 20 }], sourceNow + 1000)[0]
    .modelDeparture,
  undefined,
);
assert.equal(
  sourceUpdate([{ ...sourceBus, timestamp: sourceNow - 100_000 }], sourceNow)[0].modelDeparture,
  undefined,
);

// Recent GPS proximity is explicitly an estimate, never an observed analytics delay.
const proxNow = Date.now();
const proxBus: LiveBusVehicle = {
  ...bus,
  timestamp: proxNow,
  gpsDutyEstimate: {
    code: "8/01",
    tripId: "trip",
    dayStartMs: proxNow - 3600_000,
    destination: "Cel",
    matchedStops: 5,
    latestMs: proxNow - 10_000,
    proximity: { stopName: "Przystanek", observedMs: proxNow - 60_000, delaySeconds: 180 },
  },
};
assert.equal(busDisplayDelay(proxBus, proxNow)?.source, "gps-proximity");
assert.match(
  buildBusMarker(proxBus, { kursowka: false, vehicleNumber: false }, false).tooltip,
  /Szacunek z GPS przy przystanku \(nie odjazd\)/,
);
assert.equal(computeLiveAnalytics([proxBus]).rows[0].delayKnown, false);
assert.equal(busDisplayDelay(proxBus, proxNow + 120_001), null, "stale proximity disappears");
assert.equal(
  busDisplayDelay(
    { ...proxBus, delayKnown: true, delaySeconds: 42, delaySource: "positions" },
    proxNow,
  )?.seconds,
  42,
  "source takes precedence",
);

// A fresh live fix can estimate deviation at a uniquely nearby stop even
// before the minute collector produces a new history record.
const { liveStopDeviation } = await import("../src/lib/engine/liveStopDeviation");
const liveAt = Date.now();
const liveGeometry: ForecastGeometry = {
  ...geometry,
  stops: [
    { sequence: 1, lat: 50, lon: 16, arrivalMs: liveAt - 600_000, departureMs: liveAt - 600_000 },
    {
      sequence: 2,
      lat: 50,
      lon: 16.01,
      arrivalMs: liveAt - 120_000,
      departureMs: liveAt - 120_000,
    },
    {
      sequence: 3,
      lat: 50,
      lon: 16.02,
      arrivalMs: liveAt + 600_000,
      departureMs: liveAt + 600_000,
    },
  ],
};
const liveBus: LiveBusVehicle = { ...bus, timestamp: liveAt, lat: 50, lon: 16.01 };
assert.equal(liveStopDeviation(liveBus, liveGeometry, liveAt)?.delaySeconds, 120);
assert.equal(liveStopDeviation({ ...liveBus, lat: 50.01 }, liveGeometry, liveAt), null);
assert.equal(
  liveStopDeviation({ ...liveBus, timestamp: liveAt - 91_000 }, liveGeometry, liveAt),
  null,
);
const ambiguousStops = {
  ...liveGeometry,
  stops: [...liveGeometry.stops, { ...liveGeometry.stops[1], sequence: 4 }],
};
assert.equal(liveStopDeviation(liveBus, ambiguousStops, liveAt), null);
const futureFirst = {
  ...liveGeometry,
  stops: [
    { ...liveGeometry.stops[1], arrivalMs: liveAt + 120_000, departureMs: liveAt + 120_000 },
    liveGeometry.stops[2],
  ],
};
assert.equal(
  liveStopDeviation(liveBus, futureFirst, liveAt),
  null,
  "future starting stop is not treated as an early departure",
);
const liveUpdater = createFleetForecastUpdater(async () => ({
  forecastGeometry: liveGeometry,
  stops: [],
}));
liveUpdater([liveBus], liveAt);
await new Promise((resolve) => setTimeout(resolve, 0));
const liveResult = liveUpdater([liveBus], liveAt)[0];
assert.equal(busDisplayDelay(liveResult, liveAt)?.source, "model");
assert.equal(
  busDisplayDelay({ ...liveResult, modelForecast: null }, liveAt)?.source,
  "gps-proximity",
);
assert.equal(busDisplayDelay({ ...liveResult, modelForecast: null }, liveAt)?.seconds, 120);
assert.equal(computeLiveAnalytics([liveResult]).rows[0].delayKnown, false);
assert.equal(
  busDisplayDelay({ ...liveResult, delayKnown: true, delaySeconds: 20 }, liveAt)?.seconds,
  20,
);

// PR #169 presentation: source milliseconds converted to seconds; absent data
// becomes a display-only zero, while analytics still know it is not a measurement.
const { legacyPositionDelay } = await import("../src/lib/busDisplayDelay");
assert.deepEqual(legacyPositionDelay(undefined, false), {
  seconds: 0,
  defaulted: true,
  verified: false,
});
assert.deepEqual(legacyPositionDelay(0, false), { seconds: 0, defaulted: false, verified: false });
assert.equal(legacyPositionDelay(150_000, true).seconds, 150);
assert.equal(legacyPositionDelay(-90_000, true).seconds, -90);
assert.equal(legacyPositionDelay("bad", false).seconds, null);
const legacyMissing: LiveBusVehicle = {
  ...predicted,
  legacyPositionDelay: legacyPositionDelay(undefined, false),
};
assert.equal(
  busDisplayDelay(legacyMissing, now)?.source,
  "model",
  "model forecast wins over placeholder zero",
);
assert.equal(busDisplayDelay(legacyMissing, now)?.seconds, predicted.modelForecast?.delaySeconds);
assert.match(
  buildBusMarker(legacyMissing, { kursowka: false, vehicleNumber: false }, false).tooltip,
  /Prognoza następnego przystanku/,
);
const noForecast = { ...legacyMissing, modelForecast: null };
assert.equal(busDisplayDelay(noForecast, now)?.seconds, 0);
assert.equal(busDisplayDelay(noForecast, now)?.source, "legacy-unverified");
const legacyMarker = buildBusMarker(noForecast, { kursowka: false, vehicleNumber: false }, false);
assert.match(legacyMarker.tooltip, /Zero domyślne — brak danych ze źródła/);
assert.match(legacyMarker.html, /Niepotwierdzona wartość/);
assert.equal(computeLiveAnalytics([legacyMissing]).rows[0].delayKnown, false);
const zeroSource = { ...noForecast, legacyPositionDelay: legacyPositionDelay(0, false) };
assert.match(
  buildBusMarker(zeroSource, { kursowka: false, vehicleNumber: false }, false).tooltip,
  /Niepotwierdzona wartość źródła GPS/,
);
assert.equal(
  busDisplayDelay(
    {
      ...legacyMissing,
      legacyPositionDelay: legacyPositionDelay(-120_000, true),
      delayKnown: true,
      delaySeconds: -120,
    },
    now,
  )?.seconds,
  -120,
);

// The fleet path publishes the same next-stop model even when the live feed
// includes an unverified zero. Keep the prediction out of measured analytics.
const legacyFleetBus = { ...bus, legacyPositionDelay: legacyPositionDelay(0, false) };
const legacyUpdater = createFleetForecastUpdater(async () => ({
  forecastGeometry: geometry,
  stops: [],
}));
legacyUpdater([legacyFleetBus], now);
await new Promise((resolve) => setTimeout(resolve, 0));
const legacyFleetResult = legacyUpdater([legacyFleetBus], now)[0];
assert.equal(busDisplayDelay(legacyFleetResult, now)?.source, "model");
assert.equal(computeLiveAnalytics([legacyFleetResult]).rows[0].delayKnown, false);
assert.equal(
  busDisplayDelay(
    { ...legacyFleetResult, delayKnown: true, delaySource: "trip-update", delaySeconds: 42 },
    now,
  )?.seconds,
  42,
  "fresh RT takes precedence",
);
assert.equal(
  busDisplayDelay(
    {
      ...legacyFleetResult,
      modelForecast: { ...legacyFleetResult.modelForecast!, gpsMs: now - 91_000 },
    },
    now,
  )?.source,
  "legacy-unverified",
  "stale forecast does not override the fallback",
);

// #302: a source zero was previously considered usable and prevented the
// first-stop departure lookup, even with the vehicle by the scheduled start.
const start302: LiveBusVehicle = {
  ...sourceBus,
  vehicleId: "302",
  routeName: "2",
  brigade: "04",
  rawBrigade: "04",
  lat: 50.80189,
  lon: 16.27953,
  delayKnown: true,
  delaySeconds: 0,
  delaySource: "positions",
  upcomingStops: [
    {
      sequence: 0,
      name: "Sokołowskiego - Szpital",
      scheduledArrival: sourceNow + 240_000,
      scheduledDeparture: sourceNow + 240_000,
    },
    {
      sequence: 1,
      name: "Broniewskiego - Wyszyńskiego",
      scheduledArrival: sourceNow + 300_000,
      scheduledDeparture: sourceNow + 300_000,
    },
  ],
};
assert.ok(sourceFirstStop(start302, official), "#302 is near the official starting stop");
const update302 = createFleetForecastUpdater(async (b) => ({
  forecastGeometry: null,
  stops: [],
  sourceStart: sourceFirstStop(b, official),
}));
update302([start302], sourceNow);
await new Promise((resolve) => setTimeout(resolve, 0));
const result302 = update302([start302], sourceNow)[0];
assert.equal(busScheduledDeparture(result302, sourceNow), "Odjazd za 4 min");
assert.match(
  buildBusMarker(result302, { kursowka: false, vehicleNumber: false }, false).html,
  /--delay-bg:#1d4ed8/,
);
assert.equal(
  busScheduledDeparture(
    update302([{ ...start302, lat: start302.lat + 0.01 }], sourceNow)[0],
    sourceNow,
  ),
  null,
  "away from first stop",
);

// #3: card-only layover must also reach the fleet marker, but an old or moved
// fix must never keep showing a previously computed terminal departure.
const layoverBus: LiveBusVehicle = {
  ...bus,
  vehicleId: "3",
  tripId: null,
  routeName: "5",
  dutyStatus: "confirmed",
  dutyCode: "5/01",
  lat: 50.79976,
  lon: 16.25149,
  speedKmh: 0,
  timestamp: sourceNow,
};
const layoverUpdate = createFleetForecastUpdater(async () => ({
  forecastGeometry: null,
  stops: [],
  scheduledLayover: { atMs: sourceNow + 900_000 },
}));
layoverUpdate([layoverBus], sourceNow);
await new Promise((resolve) => setTimeout(resolve, 0));
const layoverResult = layoverUpdate([layoverBus], sourceNow)[0];
assert.equal(busScheduledDeparture(layoverResult, sourceNow), "Odjazd za 15 min");
assert.match(
  buildBusMarker(layoverResult, { kursowka: false, vehicleNumber: false }, false).html,
  /--delay-bg:#1d4ed8/,
);
assert.equal(
  busScheduledDeparture(
    layoverUpdate([{ ...layoverBus, lat: layoverBus.lat + 0.01 }], sourceNow)[0],
    sourceNow,
  ),
  null,
);
assert.equal(
  busScheduledDeparture(layoverUpdate([{ ...layoverBus, speedKmh: 20 }], sourceNow)[0], sourceNow),
  null,
);
assert.equal(
  busScheduledDeparture(
    layoverUpdate([{ ...layoverBus, timestamp: sourceNow - 100_000 }], sourceNow)[0],
    sourceNow,
  ),
  null,
);
