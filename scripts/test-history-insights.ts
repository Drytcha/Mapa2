import assert from "node:assert/strict";
import { findOfflineVehicles, filterHistory, summarizeDelay } from "../src/lib/historyInsights";
import type { HistoricalTripRecord } from "../src/lib/analyticsHistoryStore";
const record = (
  vehicleId: string,
  line: string,
  lastSeenMs: number,
  delay: number,
  dateId = "2026-12-02",
  hour = 10,
): HistoricalTripRecord => ({
  id: `${vehicleId}-${lastSeenMs}`,
  dateId,
  hour,
  line,
  brigade: "—",
  vehicleId,
  destination: "Rynek",
  firstStop: "A",
  lastStop: "B",
  scheduledStartMs: null,
  actualStartMs: null,
  scheduledEndMs: null,
  actualEndMs: null,
  firstDelayMin: delay,
  lastDelayMin: delay,
  maxDelayMin: delay,
  firstSeenMs: lastSeenMs,
  lastSeenMs,
});
const rows = [
  record("404", "2", 1, -2),
  record("404", "18", 3, 3),
  record("405", "5", 2, 7),
  record("406", "S1", 4, 0),
  record("407", "2", 5, 0, "2026-11-01"),
];
assert.deepEqual(
  findOfflineVehicles(rows, new Set(["405"]), "#40", false).map((r) => [r.vehicleId, r.line]),
  [
    ["407", "2"],
    ["404", "18"],
  ],
);
assert.deepEqual(findOfflineVehicles(rows, new Set(), "406", false), []);
assert.equal(findOfflineVehicles(rows, new Set(), "406", true).length, 1);
assert.deepEqual(findOfflineVehicles(rows, new Set(), "", true), []);
const filtered = filterHistory(rows, 7, "all", "daytime", new Date(2026, 11, 2, 12).getTime());
assert.equal(filtered.length, 4);
assert.equal(
  filterHistory(rows, 7, "18", "evening", new Date(2026, 11, 2, 12).getTime()).length,
  0,
);
assert.deepEqual(summarizeDelay([rows[0], rows[1], rows[2]]), {
  count: 3,
  onTime: 33,
  average: 2.7,
  p90: 7,
});
assert.deepEqual(summarizeDelay([]), { count: 0, onTime: 0, average: 0, p90: 0 });
console.log("OK: historia wozów offline i statystyki GPS");

// Stare rekordy dają tylko rzeczywiste pierwsze/ostatnie próbki, bez dopisywania godzin pośrednich.
const { mergeHourlyObservations } = await import("../src/lib/historyInsights");
const first = Date.parse("2026-12-03T06:59:00+01:00");
const last = Date.parse("2026-12-03T09:01:00+01:00");
const legacy = {
  ...record("10", "5", last, 4, "2026-12-03", 6),
  firstSeenMs: first,
  firstDelayMin: 1,
};
const result = mergeHourlyObservations([legacy], []);
assert.deepEqual(
  result.map((sample) => [sample.hour, sample.delayMin]),
  [
    [6, 1],
    [9, 4],
  ],
);
assert.equal(
  mergeHourlyObservations(
    [legacy],
    [
      {
        dateId: "2026-12-03",
        hour: 7,
        line: "5",
        vehicleId: "10",
        delayMin: 2,
        observedMs: first + 120_000,
      },
    ],
  ).length,
  3,
);
